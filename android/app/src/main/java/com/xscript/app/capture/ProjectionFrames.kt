package com.xscript.app.capture

/** Owns the buffers of one recording session. Callers serialize this with frame reads. */
class ProjectionFrames<T : AutoCloseable>(
    initialSize: Size,
    initial: T,
    private val create: (Size) -> T,
    private val attach: (Size, T) -> Unit,
    private val discardFrame: () -> Unit,
) : AutoCloseable {
    data class Size(val width: Int, val height: Int, val densityDpi: Int) {
        init {
            require(width > 0 && height > 0 && densityDpi > 0) { "Recording dimensions and density must be positive" }
        }
    }

    var size: Size = initialSize
        private set
    var current: T? = initial
        private set

    /** A failed resize invalidates the buffers: the display may already have changed size. */
    fun resize(next: Size): Boolean {
        val previous = current ?: return false
        if (size == next) return false
        var replacement: T? = null
        try {
            val fresh = create(next)
            replacement = fresh
            attach(next, fresh)
            discardFrame()
            current = fresh
            size = next
        } catch (e: Exception) {
            if (replacement != null) dispose(replacement)
            try { close() } catch (cleanup: Exception) { e.addSuppressed(cleanup) }
            throw e
        }
        dispose(previous)
        return true
    }

    override fun close() {
        val previous = current ?: return
        current = null
        try { discardFrame() } finally { dispose(previous) }
    }

    private fun dispose(buffer: T) {
        try {
            buffer.close()
        } catch (_: Exception) {
            // Continue releasing the recording even if a device's buffer close fails.
        }
    }
}
