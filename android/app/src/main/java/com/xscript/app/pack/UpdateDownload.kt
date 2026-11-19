package com.xscript.app.pack

import java.io.IOException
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
        val candidates = listOfNotNull(primaryUrl(server, primary, local), local).distinct()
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
}
