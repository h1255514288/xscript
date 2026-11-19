package com.xscript.app.capture

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class ProjectionFramesTest {
    private val portrait = ProjectionFrames.Size(1080, 2400, 420)
    private val landscape = ProjectionFrames.Size(2400, 1080, 420)
    private class Buffer(val name: String, val events: MutableList<String>) : AutoCloseable {
        var closes = 0
        override fun close() { closes++; events += "close:$name" }
    }

    @Test fun rotationAttachesNewBufferBeforeDiscardingFrameAndClosingOldBuffer() {
        val events = mutableListOf<String>()
        val old = Buffer("old", events)
        val fresh = Buffer("new", events)
        val frames = ProjectionFrames(portrait, old,
            create = { size -> assertEquals(landscape, size); events += "create"; fresh },
            attach = { size, buffer -> assertEquals(landscape, size); assertSame(fresh, buffer); events += "attach" },
            discardFrame = { events += "discard" },
        )
        assertTrue(frames.resize(landscape))
        assertSame(fresh, frames.current)
        assertEquals(landscape, frames.size)
        assertEquals(listOf("create", "attach", "discard", "close:old"), events)
        assertEquals(0, fresh.closes)
    }

    @Test fun repeatedDimensionsDoNotRecreateBuffers() {
        val events = mutableListOf<String>()
        val frames = ProjectionFrames(portrait, Buffer("old", events),
            create = { Buffer("new", events).also { events += "create" } },
            attach = { _, _ -> events += "attach" }, discardFrame = { events += "discard" },
        )
        assertFalse(frames.resize(portrait))
        assertTrue(frames.resize(landscape))
        assertFalse(frames.resize(landscape))
        assertEquals(1, events.count { it == "create" })
        assertEquals(1, events.count { it == "attach" })
    }

    @Test fun densityChangesAlsoResizeTheDisplay() {
        val events = mutableListOf<String>()
        var attached: ProjectionFrames.Size? = null
        val frames = ProjectionFrames(portrait, Buffer("old", events),
            create = { Buffer("new", events) }, attach = { size, _ -> attached = size }, discardFrame = {},
        )
        val denser = portrait.copy(densityDpi = 560)
        assertTrue(frames.resize(denser))
        assertEquals(denser, attached)
    }

    @Test fun failedAllocationClearsCachedFrameAndClosesTheSession() {
        val events = mutableListOf<String>()
        val old = Buffer("old", events)
        val frames = ProjectionFrames(portrait, old,
            create = { throw IllegalStateException("no buffer") }, attach = { _, _ -> error("must not attach") },
            discardFrame = { events += "discard" },
        )
        assertThrows(IllegalStateException::class.java) { frames.resize(landscape) }
        assertNull(frames.current)
        assertEquals(listOf("discard", "close:old"), events)
        assertEquals(1, old.closes)
        assertFalse(frames.resize(landscape))
    }

    @Test fun partiallyFailedDisplaySwitchClosesBothBuffersAndCannotReturnOldFrames() {
        val events = mutableListOf<String>()
        val old = Buffer("old", events)
        val fresh = Buffer("new", events)
        val frames = ProjectionFrames(portrait, old,
            create = { fresh }, attach = { _, _ -> throw SecurityException("recording revoked") },
            discardFrame = { events += "discard" },
        )
        assertThrows(SecurityException::class.java) { frames.resize(landscape) }
        assertNull(frames.current)
        assertEquals(1, fresh.closes)
        assertEquals(1, old.closes)
        assertTrue(events.contains("discard"))
        frames.close()
        assertEquals(1, old.closes)
    }

    @Test fun closedSessionIgnoresDelayedResizeWithoutTouchingTheNewSession() {
        val events = mutableListOf<String>()
        val old = Buffer("old", events)
        fun frames(buffer: Buffer) = ProjectionFrames(portrait, buffer,
            create = { error("closed session must not allocate") }, attach = { _, _ -> error("must not attach") },
            discardFrame = { events += "discard" },
        )
        val stopped = frames(old)
        stopped.close()
        stopped.close()
        val newer = Buffer("new session", events)
        val active = frames(newer)
        assertFalse(stopped.resize(landscape))
        assertSame(newer, active.current)
        assertEquals(0, newer.closes)
        assertEquals(1, old.closes)
        assertEquals(1, events.count { it == "discard" })
    }

    @Test(expected = IllegalArgumentException::class)
    fun rejectsInvalidDimensions() {
        ProjectionFrames.Size(0, 2400, 420)
    }

    @Test fun cacheCleanupFailureStillClosesOldAndReplacementBuffers() {
        val events = mutableListOf<String>()
        val old = Buffer("old", events)
        val fresh = Buffer("new", events)
        val frames = ProjectionFrames(portrait, old,
            create = { fresh }, attach = { _, _ -> }, discardFrame = { throw IllegalStateException("cache cleanup") },
        )
        assertThrows(IllegalStateException::class.java) { frames.resize(landscape) }
        assertNull(frames.current)
        assertEquals(1, fresh.closes)
        assertEquals(1, old.closes)
        frames.close()
        assertEquals(1, old.closes)
    }
}
