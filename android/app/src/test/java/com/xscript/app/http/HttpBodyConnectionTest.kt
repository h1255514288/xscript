package com.xscript.app.http

import fi.iki.elonen.NanoHTTPD
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.BufferedInputStream
import java.io.ByteArrayInputStream
import java.io.IOException
import java.net.Socket

/** Exercise NanoHTTPD.execute/send on real sockets, including its keep-alive override. */
class HttpBodyConnectionTest {
    private class TestServer : NanoHTTPD("127.0.0.1", 0) {
        var consumedBodies = 0

        override fun serve(session: IHTTPSession): Response {
            val connection = HttpBodyConnection(session.headers, session.inputStream)
            val response = when (session.uri) {
                "/consume" -> {
                    val input = connection.inputStream
                    val bytes = ByteArray(session.headers["content-length"]!!.toInt())
                    var count = 0
                    while (count < bytes.size) {
                        val n = input.read(bytes, count, bytes.size - count)
                        if (n < 0) throw IOException("truncated")
                        count += n
                    }
                    check(String(bytes, Charsets.UTF_8) == "{}")
                    consumedBodies++
                    newFixedLengthResponse(Response.Status.OK, "text/plain", "consumed")
                }
                "/partial" -> {
                    try {
                        connection.inputStream.read()
                        throw IOException("spool failed")
                    } catch (_: IOException) {
                        newFixedLengthResponse(Response.Status.BAD_REQUEST, "text/plain", "body read failed")
                    }
                }
                "/pair", "/screen/stream" -> newFixedLengthResponse(Response.Status.OK, "text/plain", "early route")
                "/status" -> newFixedLengthResponse(Response.Status.OK, "text/plain", "ready")
                else -> newFixedLengthResponse(Response.Status.lookup(session.uri.substringAfterLast('/').toInt()), "text/plain", "rejected")
            }
            return connection.finish(response)
        }
    }

    private class Client(port: Int) : AutoCloseable {
        private val socket = Socket("127.0.0.1", port).apply { soTimeout = 3000 }
        val input = BufferedInputStream(socket.getInputStream())

        fun send(request: String) {
            socket.getOutputStream().write(request.toByteArray(Charsets.UTF_8))
            socket.getOutputStream().flush()
        }

        fun response(): Pair<Int, Map<String, String>> {
            fun line(): String {
                val bytes = ArrayList<Byte>()
                while (true) {
                    val next = input.read()
                    check(next >= 0) { "unexpected EOF reading HTTP headers" }
                    if (next == 10) break
                    check(bytes.size < 8192) { "oversized header" }
                    if (next != 13) bytes.add(next.toByte())
                }
                return bytes.toByteArray().toString(Charsets.US_ASCII)
            }
            val status = line().split(' ')[1].toInt()
            val headers = LinkedHashMap<String, String>()
            while (true) {
                val text = line()
                if (text.isEmpty()) break
                headers[text.substringBefore(':').lowercase()] = text.substringAfter(':').trim()
            }
            repeat(headers["content-length"]!!.toInt()) { check(input.read() >= 0) { "truncated response" } }
            return status to headers
        }

        override fun close() = socket.close()
    }

    private fun withServer(test: (TestServer) -> Unit) {
        val server = TestServer()
        server.start(NanoHTTPD.SOCKET_READ_TIMEOUT, true)
        try {
            test(server)
        } finally {
            server.stop()
        }
    }

    private fun assertUnconsumedCloses(method: String, path: String, status: Int, declared: Long = 2) = withServer { server ->
        Client(server.listeningPort).use { client ->
            // Pipelining proves the unread '{}' cannot be parsed as a new '{}GET' method.
            client.send("$method $path HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Length: $declared\r\n\r\n{}" +
                "GET /status HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n")
            val response = client.response()
            assertEquals(status, response.first)
            assertEquals("close", response.second["connection"])
            assertEquals("rejected request must terminate before another request is parsed", -1, client.input.read())
        }
        Client(server.listeningPort).use { client ->
            client.send("GET /status HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n")
            assertEquals(200, client.response().first)
        }
    }

    @Test
    fun rejectedBodiesCloseForAuthenticationHostOriginThrottleSizeAndPairingType() {
        // All early exits in DeviceHttpServer pass through the same body connection wrapper.
        for (status in listOf(401, 403, 429, 413, 415, 303)) {
            assertUnconsumedCloses("POST", "/reject/$status", status)
        }
    }

    @Test
    fun getPairAndStreamWithBodiesAlsoClose() {
        for (path in listOf("/pair", "/screen/stream")) assertUnconsumedCloses("GET", path, 200)
        assertUnconsumedCloses("GET", "/reject/303", 303)
    }

    @Test
    fun oversizeBodyIsRejectedWithoutWaitingForOrDrainingItsContents() {
        assertUnconsumedCloses("POST", "/reject/413", 413, 201L * 1024 * 1024)
    }

    @Test
    fun partialReadFailureClosesBeforeTheRemainingBodyIsParsed() {
        assertUnconsumedCloses("POST", "/partial", 400)
    }

    @Test
    fun fullyConsumedBodyKeepsTheConnectionReusable() = withServer { server ->
        Client(server.listeningPort).use { client ->
            client.send("POST /consume HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Length: 2\r\n\r\n{}" +
                "GET /status HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n")
            val first = client.response()
            assertEquals(200, first.first)
            assertEquals("keep-alive", first.second["connection"])
            assertEquals(200, client.response().first)
            assertEquals(1, server.consumedBodies)
        }
    }

    @Test
    fun rejectionWithoutABodyKeepsTheConnectionReusable() = withServer { server ->
        Client(server.listeningPort).use { client ->
            client.send("GET /reject/401 HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n" +
                "GET /status HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n")
            assertEquals(401, client.response().first)
            assertEquals(200, client.response().first)
        }
    }

    @Test
    fun unknownOrInvalidFramingCannotKeepAConnectionAlive() {
        for (headers in listOf(mapOf("transfer-encoding" to "chunked"),
            mapOf("content-length" to "bad"), mapOf("content-length" to "-1"))) {
            val response = HttpBodyConnection(headers, ByteArrayInputStream(ByteArray(0))).finish(
                NanoHTTPD.newFixedLengthResponse("rejected"),
            )
            assertTrue(response.isCloseConnection)
        }
        val empty = HttpBodyConnection(mapOf("content-length" to "0"), ByteArrayInputStream(ByteArray(0)))
            .finish(NanoHTTPD.newFixedLengthResponse("ok"))
        assertFalse(empty.isCloseConnection)
    }
}
