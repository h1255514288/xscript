package com.xscript.app.pack

import java.io.ByteArrayOutputStream
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.net.URI

/** A CDN is optional transport. Every candidate must match the already verified manifest. */
object UpdateDownload {
    const val MAX_BYTES = 64L * 1024 * 1024

    /** Derive the fallback from the configured server and verified channel/code, never reply.fallback_url. */
    fun localUrl(server: String, channel: String, code: Int): String {
        val base = URI(server.trimEnd('/'))
        require(base.scheme in listOf("http", "https") && !base.host.isNullOrEmpty() &&
            base.rawUserInfo == null && base.rawQuery == null && base.rawFragment == null) { "bad update server" }
        require(channel.matches(Regex("[A-Za-z0-9_-]+")) && code > 0) { "bad update identity" }
        return "$base/pub/bundle/$channel/$code.zip"
    }

    private fun primaryUrl(server: String, value: String, local: String): String? {
        val path = value.trim()
        if (path == local.removePrefix(server.trimEnd('/'))) return local
        val uri = try { URI(path) } catch (_: Exception) { return null }
        return path.takeIf {
            uri.scheme in listOf("http", "https") && !uri.host.isNullOrEmpty() &&
                uri.rawUserInfo == null && uri.rawFragment == null
        }
    }

    /** Try the advertised object once, then the original backend once; keep the same digest and size. */
    fun fetch(
        server: String,
        primary: String,
        channel: String,
        info: UpdateManifest.Info,
        get: (String, Long) -> ByteArray,
    ): ByteArray {
        require(info.size in 1..MAX_BYTES) { "invalid bundle size" }
        val local = localUrl(server, channel, info.code)
        val advertised = primaryUrl(server, primary, local)
        val candidates = if (advertised != null && advertised != local) listOf(advertised, local)
            else listOf(local, "$local?source=true")
        for (candidate in candidates) {
            try {
                val zip = get(candidate, info.size)
                require(zip.size.toLong() == info.size) { "bundle size mismatch" }
                require(UpdateManifest.sha256(zip) == info.sha256) { "bundle checksum mismatch" }
                return zip
            } catch (_: Exception) {
                // Keep SDK/transport details (including signed object URLs) out of persistent app errors.
            }
        }
        throw IOException("热更新下载失败，未取得通过完整性校验的更新包，请稍后重试")
    }

    internal fun redirect(current: URL, location: String): URL {
        require(location.isNotBlank()) { "missing download redirect" }
        val next = URL(current, location)
        require(next.protocol == "https" || next.protocol == "http") { "unexpected download protocol" }
        require(current.protocol != "https" || next.protocol == "https") { "insecure download redirect" }
        require(next.userInfo == null) { "unexpected download credentials" }
        return next
    }

    fun get(address: String, limit: Long): ByteArray {
        var url = URL(address)
        require(url.protocol == "http" || url.protocol == "https") { "unexpected download protocol" }
        for (hop in 0..5) {
            val conn = url.openConnection() as HttpURLConnection
            try {
                conn.instanceFollowRedirects = false
                conn.connectTimeout = 10_000
                conn.readTimeout = 60_000
                conn.useCaches = false
                conn.setRequestProperty("Cache-Control", "no-cache")
                val status = conn.responseCode
                if (status in listOf(301, 302, 303, 307, 308)) {
                    require(hop < 5) { "too many download redirects" }
                    url = redirect(url, conn.getHeaderField("Location") ?: "")
                    continue
                }
                require(status == 200) { "HTTP $status" }
                require(conn.contentLengthLong <= limit) { "response too large" }
                val out = ByteArrayOutputStream()
                conn.inputStream.use { input ->
                    val buf = ByteArray(64 * 1024)
                    while (true) {
                        val n = input.read(buf)
                        if (n < 0) break
                        require(out.size().toLong() + n <= limit) { "response too large" }
                        out.write(buf, 0, n)
                    }
                }
                return out.toByteArray()
            } finally {
                conn.disconnect()
            }
        }
        error("too many download redirects")
    }
}
