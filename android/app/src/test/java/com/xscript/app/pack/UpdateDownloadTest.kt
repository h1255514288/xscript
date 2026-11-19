package com.xscript.app.pack

import org.junit.Assert.*
import org.junit.Test
import java.io.IOException
import com.sun.net.httpserver.HttpServer
import java.net.InetSocketAddress
import java.net.URL

class UpdateDownloadTest {
    private val server = "https://updates.example.test"
    private val objectUrl = "https://cdn.example.test/releases/2.zip?Signature=synthetic"
    private val local = "$server/pub/bundle/ch_test/2.zip"
    private val bytes = "signed project bundle".toByteArray()
    private val info = UpdateManifest.Info("demo", "2.0.0", 2, UpdateManifest.sha256(bytes), bytes.size.toLong())

    @Test
    fun validObjectNeedsNoFallback() {
        val calls = ArrayList<String>()
        val result = UpdateDownload.fetch(server, objectUrl, "ch_test", info) { url, limit ->
            calls.add(url)
            assertEquals(info.size, limit)
            bytes
        }
        assertArrayEquals(bytes, result)
        assertEquals(listOf(objectUrl), calls)
    }

    @Test
    fun unavailableObjectFallsBackToOriginalServer() {
        val calls = ArrayList<String>()
        val result = UpdateDownload.fetch(server, objectUrl, "ch_test", info) { url, _ ->
            calls.add(url)
            if (url == objectUrl) throw IOException("expired signed URL")
            bytes
        }
        assertArrayEquals(bytes, result)
        assertEquals(listOf(objectUrl, local), calls)
    }

    @Test
    fun truncatedObjectFallsBackWithoutRelaxingSize() {
        val calls = ArrayList<String>()
        val result = UpdateDownload.fetch(server, objectUrl, "ch_test", info) { url, _ ->
            calls.add(url)
            if (url == objectUrl) bytes.copyOf(bytes.size - 1) else bytes
        }
        assertArrayEquals(bytes, result)
        assertEquals(listOf(objectUrl, local), calls)
    }

    @Test
    fun corruptObjectFallsBackWithoutRelaxingDigest() {
        val calls = ArrayList<String>()
        val result = UpdateDownload.fetch(server, objectUrl, "ch_test", info) { url, _ ->
            calls.add(url)
            if (url == objectUrl) ByteArray(bytes.size) else bytes
        }
        assertArrayEquals(bytes, result)
        assertEquals(listOf(objectUrl, local), calls)
    }

    @Test
    fun invalidBothCandidatesFailAfterTwoAttemptsWithoutLeakingUrl() {
        val calls = ArrayList<String>()
        try {
            UpdateDownload.fetch(server, objectUrl, "ch_test", info) { url, _ ->
                calls.add(url)
                if (url == objectUrl) throw IOException("AccessKey=synthetic-secret $objectUrl")
                ByteArray(bytes.size)
            }
            fail("a corrupt local copy must never be installed")
        } catch (error: IOException) {
            assertFalse(error.toString().contains("synthetic-secret"))
            assertFalse(error.toString().contains("Signature="))
            assertNull(error.cause)
        }
        assertEquals(listOf(objectUrl, local), calls)
    }

    @Test
    fun localPrimaryOnlyRetriesThroughDirectSource() {
        val calls = ArrayList<String>()
        try {
            UpdateDownload.fetch(server, "/pub/bundle/ch_test/2.zip", "ch_test", info) { url, _ ->
                calls.add(url)
                throw IOException("offline")
            }
            fail("missing local copy must fail")
        } catch (_: IOException) { }
        assertEquals(listOf(local, "$local?source=true"), calls)
    }

    @Test
    fun unexpectedRelativeOrNonHttpUrlUsesOnlyDerivedLocalEndpoint() {
        for (untrusted in listOf("//evil.example.test/private", "/pub/bundle/ch_other/99.zip", "file:///private", "https://user:secret@cdn.example.test/file")) {
            val calls = ArrayList<String>()
            assertArrayEquals(bytes, UpdateDownload.fetch(server, untrusted, "ch_test", info) { url, _ -> calls.add(url); bytes })
            assertEquals(listOf(local), calls)
        }
    }

    @Test
    fun invalidSignedSizeFailsBeforeAnyDownload() {
        for (size in listOf(0L, -1L, UpdateDownload.MAX_BYTES + 1)) {
            val invalid = UpdateManifest.Info("demo", "2.0.0", 2, info.sha256, size)
            try {
                UpdateDownload.fetch(server, objectUrl, "ch_test", invalid) { _, _ -> fail("must not download"); bytes }
                fail("invalid size must be rejected")
            } catch (_: IllegalArgumentException) { }
        }
    }

    @Test
    fun localIdentityCannotEscapeChannelPathOrChangeOriginalOrigin() {
        assertEquals("https://updates.example.test/base/pub/bundle/ch_test/2.zip", UpdateDownload.localUrl("$server/base/", "ch_test", 2))
        for (channel in listOf("../private", "ch_test?url=other", "ch_test/other")) {
            try { UpdateDownload.localUrl(server, channel, 2); fail("bad channel accepted") }
            catch (_: IllegalArgumentException) { }
        }
        for (base in listOf("file:///private", "$server?other=1", "https://user:secret@updates.example.test")) {
            try { UpdateDownload.localUrl(base, "ch_test", 2); fail("bad server accepted") }
            catch (_: IllegalArgumentException) { }
        }
    }

    @Test fun redirectFailureCanFallBackToTheVerifiedOriginWithoutRedirectingAgain() {
        val calls = mutableListOf<String>()
        val result = UpdateDownload.fetch(server, "/pub/bundle/ch_test/2.zip", "ch_test", info) { url, _ ->
            calls.add(url)
            if (url == local) throw IOException("expired redirect")
            bytes
        }
        assertArrayEquals(bytes, result)
        assertEquals(listOf(local, "$local?source=true"), calls)
    }

    private fun rejects(block: () -> Unit) {
        try { block(); fail("must reject") } catch (_: IllegalArgumentException) { }
    }

    @Test fun privateStorageRedirectsAllowHttpsUpgradeAndRejectDowngradeOrOtherProtocols() {
        assertEquals("https://bucket.example.com/object.zip?signature=abc", UpdateDownload.redirect(
            URL("http://backend.example.com/pub/bundle/channel/1.zip"),
            "https://bucket.example.com/object.zip?signature=abc",
        ).toString())
        assertEquals("https://a.example.com/next", UpdateDownload.redirect(URL("https://a.example.com/pub/x"), "/next").toString())
        rejects { UpdateDownload.redirect(URL("https://a.example.com/x"), "http://b.example.com/x") }
        rejects { UpdateDownload.redirect(URL("http://a.example.com/x"), "file:///tmp/x") }
        rejects { UpdateDownload.redirect(URL("http://a.example.com/x"), "https://user:password@a.example.com/x") }
        rejects { UpdateDownload.redirect(URL("http://a.example.com/x"), "") }
    }

    @Test fun followsRedirectsAndStillBoundsTheDownloadedBytes() {
        val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        server.createContext("/bundle") { ex ->
            ex.responseHeaders.add("Location", "/object?signature=abc")
            ex.sendResponseHeaders(302, -1); ex.close()
        }
        server.createContext("/object") { ex ->
            val body = "bundle-content".toByteArray()
            ex.sendResponseHeaders(200, body.size.toLong())
            ex.responseBody.use { it.write(body) }
        }
        server.createContext("/loop") { ex ->
            ex.responseHeaders.add("Location", "/loop")
            ex.sendResponseHeaders(302, -1); ex.close()
        }
        server.start()
        try {
            val base = "http://127.0.0.1:${server.address.port}"
            assertArrayEquals("bundle-content".toByteArray(), UpdateDownload.get("$base/bundle", 100))
            rejects { UpdateDownload.get("$base/bundle", 3) }
            rejects { UpdateDownload.get("$base/loop", 100) }
        } finally { server.stop(0) }
    }
}
