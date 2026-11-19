package com.xscript.app.pack

import android.content.Context
import android.os.SystemClock
import com.xscript.app.BuildConfig
import com.xscript.app.license.LicenseToken
import com.xscript.app.project.ProjectStore
import com.xscript.app.runtime.LogBuffer
import com.xscript.app.runtime.ScriptSupervisor
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.net.HttpURLConnection
import java.net.URL
import kotlin.concurrent.thread

/**
 * 热更新 for packaged apps: fetch the newest published version of the bundled 小程序 from
 * the 管理后台 (`/pub/update`), check the signed manifest and the zip's sha256, and swap the
 * project in. Checks at app start and 30 minutes after a completed check; a busy script
 * defers an attempt for a short retry. Rolling back on the server rolls devices back too.
 */
object UpdateChecker {
    private const val PREFS = "xscript_update"
    private var scheduler: UpdateSchedule? = null

    fun enabled(): Boolean =
        PackInstaller.isPacked() && BuildConfig.UPDATE_SERVER.isNotEmpty() && BuildConfig.UPDATE_CHANNEL.isNotEmpty() &&
            BuildConfig.UPDATE_PUBKEY.isNotEmpty()

    private fun prefs(context: Context) = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    @Synchronized
    private fun schedule(context: Context): UpdateSchedule = scheduler ?: run {
        val p = prefs(context)
        UpdateSchedule(
            clock = SystemClock::elapsedRealtime,
            initialDelayMs = UpdateSchedule.initialDelay(
                p.getLong("checked", 0L), System.currentTimeMillis(), !p.getString("error", "").isNullOrEmpty(),
            ),
        ).also { scheduler = it }
    }

    /** Version code of the installed project (bundled one until the first update). */
    fun installedCode(context: Context): Int = prefs(context).getInt("code", BuildConfig.PACK_SCRIPT_CODE)

    fun status(context: Context): JSONObject = JSONObject()
        .put("enabled", enabled())
        .put("code", installedCode(context))
        .put("version", prefs(context).getString("version", "") ?: "")
        .put("checked", prefs(context).getLong("checked", 0L))
        .put("error", prefs(context).getString("error", "") ?: "")

    /** Called when the bundled project is (re)installed from the APK, e.g. after an app update. */
    @Synchronized
    fun resetToBundled(context: Context) {
        prefs(context).edit().clear().apply()
        scheduler?.resetDeadline()
    }

    private var timer: java.util.concurrent.ScheduledExecutorService? = null

    /** Main process: poll the monotonic check deadline while the app is alive. */
    @Synchronized
    fun start(context: Context) {
        if (!enabled() || timer != null) return
        val app = context.applicationContext
        timer = java.util.concurrent.Executors.newSingleThreadScheduledExecutor().apply {
            scheduleWithFixedDelay({ checkAsync(app) }, 5_000L, UpdateSchedule.TICK_MS, java.util.concurrent.TimeUnit.MILLISECONDS)
        }
    }

    fun checkAsync(context: Context, force: Boolean = false) {
        if (!enabled()) return
        val app = context.applicationContext
        val p = prefs(app)
        val schedule = schedule(app)
        if (!schedule.begin(force)) return
        val recordFailure: (Throwable) -> Unit = { failure ->
            p.edit().putLong("checked", System.currentTimeMillis()).putString("error", failure.message ?: failure.toString()).apply()
        }
        try {
            thread(name = "xscript-update") {
                var message: String? = null
                schedule.execute(
                    check = {
                        when (val result = check(app)) {
                            CheckResult.Deferred -> UpdateSchedule.Outcome.Deferred
                            is CheckResult.Checked -> {
                                message = result.message
                                UpdateSchedule.Outcome.Checked
                            }
                        }
                    },
                    recordChecked = {
                        p.edit().putLong("checked", System.currentTimeMillis()).putString("error", "").apply()
                        message?.let { LogBuffer.append(app, "stdout", "xscript: $it\n") }
                    },
                    recordFailure = recordFailure,
                )
            }
        } catch (failure: Throwable) {
            // Thread creation/start can fail before execute gets a chance to release the reservation.
            schedule.execute({ throw failure }, {}, recordFailure)
        }
    }

    private sealed class CheckResult {
        object Deferred : CheckResult()
        data class Checked(val message: String? = null) : CheckResult()
    }

    /** One blocking attempt; a busy script is neither a completed check nor a failure. */
    private fun check(context: Context): CheckResult {
        val project = PackInstaller.project
        if (ScriptSupervisor.isBusy(context)) return CheckResult.Deferred
        val server = BuildConfig.UPDATE_SERVER.trimEnd('/')
        val code = installedCode(context)
        val url = "$server/pub/update?channel=${enc(BuildConfig.UPDATE_CHANNEL)}&code=$code"
        val reply = JSONObject(String(get(url, 1024 * 1024), Charsets.UTF_8))
        if (!reply.optBoolean("update")) return CheckResult.Checked()
        val key = LicenseToken.publicKey(BuildConfig.UPDATE_PUBKEY) ?: error("bad update key")
        val info = UpdateManifest.verify(key, reply.optString("manifest"), BuildConfig.UPDATE_CHANNEL, project)
            ?: error("update manifest signature invalid")
        if (info.code == code) return CheckResult.Checked()
        // fallback_url is only a compatibility hint for other clients. Derive our fallback from the
        // verified identity and the original configured backend, without trusting unsigned URLs.
        val zip = UpdateDownload.fetch(server, reply.optString("url"), BuildConfig.UPDATE_CHANNEL, info, ::get)
        if (ScriptSupervisor.isBusy(context)) return CheckResult.Deferred
        ProjectStore(context).importZip(project, ByteArrayInputStream(zip), replace = true)
        prefs(context).edit().putInt("code", info.code).putString("version", info.version).apply()
        return CheckResult.Checked("热更新 $project → ${info.version}（${if (info.code < code) "回滚" else "更新"}）")
    }

    private fun enc(s: String) = java.net.URLEncoder.encode(s, "UTF-8")

    private fun get(url: String, limit: Long): ByteArray {
        val conn = URL(url).openConnection() as HttpURLConnection
        try {
            conn.connectTimeout = 10_000
            conn.readTimeout = 60_000
            conn.useCaches = false
            conn.setRequestProperty("Cache-Control", "no-cache")
            val codeHttp = conn.responseCode
            require(codeHttp == 200) { "HTTP $codeHttp" }
            val out = ByteArrayOutputStream()
            conn.inputStream.use { input ->
                val buf = ByteArray(64 * 1024)
                while (true) {
                    val n = input.read(buf)
                    if (n < 0) break
                    out.write(buf, 0, n)
                    require(out.size() <= limit) { "response too large" }
                }
            }
            return out.toByteArray()
        } finally {
            conn.disconnect()
        }
    }
}
