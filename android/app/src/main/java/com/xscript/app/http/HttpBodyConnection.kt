package com.xscript.app.http

import fi.iki.elonen.NanoHTTPD
import java.io.InputStream

/** Keep a connection reusable only after this request's declared body has been consumed. */
internal class HttpBodyConnection(headers: Map<String, String>, input: InputStream) {
    private val length = headers["content-length"]?.toLongOrNull() ?: 0L
    private val unknownFraming = !headers["transfer-encoding"].isNullOrBlank() ||
        (headers.containsKey("content-length") && (headers["content-length"]?.toLongOrNull() == null || length < 0L))
    private var consumed = 0L

    val inputStream = object : InputStream() {
        override fun read(): Int = input.read().also { if (it >= 0) consumed++ }

        override fun read(buffer: ByteArray, offset: Int, count: Int): Int =
            input.read(buffer, offset, count).also { if (it > 0) consumed += it }

        override fun available(): Int = input.available()
    }

    fun finish(response: NanoHTTPD.Response): NanoHTTPD.Response = response.apply {
        if (unknownFraming || consumed < length) {
            // NanoHTTPD.execute overwrites setKeepAlive(false). This header also makes it
            // stop reading this socket, so an unread body cannot become the next method.
            closeConnection(true)
        }
    }
}
