package com.xscript.app.pack

import org.junit.Assert.*
import org.junit.Test
import java.io.IOException
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import kotlin.concurrent.thread

class UpdateScheduleTest {
    private var now = 0L
    private fun schedule(delay: Long = 0L) = UpdateSchedule({ now }, delay)
    private fun complete(schedule: UpdateSchedule) = schedule.execute({ UpdateSchedule.Outcome.Checked }, {}, { throw it })

    @Test
    fun runningProjectDefersWithoutClaimingSuccessOrClearingLastError() {
        val schedule = schedule()
        var checkedAt = 123L
        var error = "last download failed"
        assertTrue(schedule.begin())
        schedule.execute({ UpdateSchedule.Outcome.Deferred }, { checkedAt = now; error = "" }, { fail("defer is not a failure") })
        assertEquals(123L, checkedAt)
        assertEquals("last download failed", error)
        now = 29_999L
        assertFalse(schedule.begin())
        now = 30_000L
        assertTrue("idle projects are checked soon after a deferred attempt", schedule.begin())
    }

    @Test
    fun networkTimeDoesNotMakeTheNextPeriodicCheckWaitAnotherThirtyMinutes() {
        val schedule = schedule()
        assertTrue(schedule.begin())
        // The scheduled callback returns immediately while network work takes twelve seconds.
        now = 12_000L
        complete(schedule)
        val finishedAt = now
        now = 0L
        var admitted = false
        repeat(130) {
            if (!admitted) {
                now += UpdateSchedule.TICK_MS
                admitted = schedule.begin()
            }
        }
        assertTrue(admitted)
        assertTrue("network work must not add another 30-minute tick", now <= finishedAt + UpdateSchedule.INTERVAL_MS + 30_000L)
    }

    @Test
    fun completedChecksWaitUntilTheCompletionDeadline() {
        val schedule = schedule()
        assertTrue(schedule.begin())
        now = 5_000L
        complete(schedule)
        now += UpdateSchedule.INTERVAL_MS - 1L
        assertFalse(schedule.begin())
        now += 1L
        assertTrue(schedule.begin())
    }

    @Test
    fun aFailedAttemptHasABoundedRetryDelayAndReleasesItsReservation() {
        val schedule = schedule()
        var failures = 0
        assertTrue(schedule.begin())
        schedule.execute({ throw IOException("offline") }, { fail("failure must not record success") }, { failures++ })
        assertEquals(1, failures)
        now = UpdateSchedule.RETRY_MS - 1L
        assertFalse(schedule.begin())
        now += 1L
        assertTrue("failure retry should not wait a full success interval", schedule.begin())
        complete(schedule)
    }

    @Test
    fun forcedChecksBypassDeadlineButNeverAnInFlightAttempt() {
        val schedule = schedule(UpdateSchedule.INTERVAL_MS)
        assertFalse(schedule.begin())
        assertTrue(schedule.begin(force = true))
        assertFalse(schedule.begin(force = true))
        complete(schedule)
        assertFalse(schedule.begin())
        assertTrue(schedule.begin(force = true))
    }

    @Test
    fun concurrentCallersOnlyAdmitOneWorker() {
        val schedule = schedule()
        val ready = CountDownLatch(32)
        val start = CountDownLatch(1)
        val admitted = AtomicInteger()
        val workers = (1..32).map {
            thread {
                ready.countDown()
                check(start.await(5, TimeUnit.SECONDS))
                if (schedule.begin(force = true)) admitted.incrementAndGet()
            }
        }
        assertTrue(ready.await(5, TimeUnit.SECONDS))
        start.countDown()
        workers.forEach { it.join(5_000L) }
        assertTrue(workers.none { it.isAlive })
        assertEquals(1, admitted.get())
        complete(schedule)
        assertTrue(schedule.begin(force = true))
    }

    @Test
    fun persistenceFailureStillReleasesInFlightAttempt() {
        val schedule = schedule()
        assertTrue(schedule.begin())
        try {
            schedule.execute({ throw IOException("network") }, {}, { throw IllegalStateException("preferences") })
            fail("persistence error should propagate")
        } catch (_: IllegalStateException) { }
        assertTrue(schedule.begin(force = true))
    }

    @Test
    fun resetMakesTheNextIdleAttemptDueWithoutAllowingASecondWorker() {
        val schedule = schedule(UpdateSchedule.INTERVAL_MS)
        schedule.resetDeadline()
        assertTrue(schedule.begin())
        schedule.resetDeadline()
        assertFalse(schedule.begin(force = true))
    }

    @Test
    fun restoredDeadlineUsesLastResultAndBoundsWallClockChanges() {
        assertEquals(0L, UpdateSchedule.initialDelay(0L, 100_000L, false))
        assertEquals(20_000L, UpdateSchedule.initialDelay(100_000L, 140_000L, true))
        assertEquals(UpdateSchedule.INTERVAL_MS - 40_000L, UpdateSchedule.initialDelay(100_000L, 140_000L, false))
        assertEquals(0L, UpdateSchedule.initialDelay(1L, 9_000_000L, false))
        assertEquals(UpdateSchedule.INTERVAL_MS, UpdateSchedule.initialDelay(100_000L, 90_000L, false))
    }
}
