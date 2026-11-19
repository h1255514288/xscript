package com.xscript.app.pack

import java.util.concurrent.atomic.AtomicBoolean

/** Scheduling policy kept free of Android so its deadlines can be exercised with a fake clock. */
internal class UpdateSchedule(
    private val clock: () -> Long,
    initialDelayMs: Long = 0L,
) {
    enum class Outcome { Deferred, Checked }

    private val busy = AtomicBoolean(false)
    @Volatile private var nextCheckAt = clock() + initialDelayMs.coerceIn(0L, INTERVAL_MS)

    fun begin(force: Boolean = false): Boolean {
        if (!busy.compareAndSet(false, true)) return false
        if (!force && clock() < nextCheckAt) {
            busy.set(false)
            return false
        }
        return true
    }

    fun execute(check: () -> Outcome, recordChecked: () -> Unit, recordFailure: (Throwable) -> Unit) {
        var delay = RETRY_MS
        try {
            when (check()) {
                Outcome.Deferred -> delay = TICK_MS
                Outcome.Checked -> {
                    recordChecked()
                    delay = INTERVAL_MS
                }
            }
        } catch (failure: Throwable) {
            recordFailure(failure)
        } finally {
            nextCheckAt = clock() + delay
            busy.set(false)
        }
    }

    fun resetDeadline() { nextCheckAt = clock() }

    companion object {
        const val INTERVAL_MS = 30 * 60_000L
        const val TICK_MS = 30_000L
        const val RETRY_MS = 60_000L

        fun initialDelay(checkedAt: Long, wallNow: Long, hasError: Boolean): Long {
            if (checkedAt <= 0) return 0L
            val delay = if (hasError) RETRY_MS else INTERVAL_MS
            return (delay - (wallNow - checkedAt)).coerceIn(0L, delay)
        }
    }
}
