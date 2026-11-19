package com.xscript.app.permission

import android.content.ActivityNotFoundException
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import androidx.activity.ComponentActivity
import androidx.activity.result.contract.ActivityResultContracts

/** Not exported: only this app can launch a permission request. Android presents the grant UI. */
class PermissionActivity : ComponentActivity() {
    private var completed = false
    private val handler = Handler(Looper.getMainLooper())
    private val timeout = Runnable { complete(PermissionKeys.TIMEOUT) }
    private var deadline = 0L
    private val permissions = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { result ->
        if (!completed) {
            val granted = result.isNotEmpty() && PermissionApi.has(intent.getStringExtra("key").orEmpty())
            complete(if (granted) PermissionKeys.GRANTED else PermissionKeys.DENIED)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val key = intent.getStringExtra("key").orEmpty()
        val reply = intent.getStringExtra("reply").orEmpty()
        if (key.isEmpty() || !reply.startsWith(packageName + ".PERMISSION_RESULT.")) {
            completed = true
            finish()
            return
        }
        deadline = savedInstanceState?.getLong("deadline")
            ?: (SystemClock.elapsedRealtime() + intent.getLongExtra("timeout_ms", 60_000).coerceIn(1, 600_000))
        handler.postDelayed(timeout, (deadline - SystemClock.elapsedRealtime()).coerceAtLeast(0))
        if (savedInstanceState == null) {
            if (PermissionApi.has(key)) complete(PermissionKeys.GRANTED)
            else if (key == "manage_storage" && Build.VERSION.SDK_INT < 30 &&
                StorageAccess.nextRequest(this) == StoragePolicy.Request.APP_DETAILS) {
                val opened = SettingsNavigator.open(this, SettingsRoutes.Target.APP_DETAILS)
                complete(if (opened) PermissionKeys.DENIED else PermissionKeys.UNSUPPORTED)
            } else {
                try {
                    if (key == "manage_storage" && Build.VERSION.SDK_INT < 30) StorageAccess.markRequested(this)
                    permissions.launch(PermissionKeys.runtimeBatch(key, Build.VERSION.SDK_INT))
                } catch (_: ActivityNotFoundException) {
                    complete(PermissionKeys.UNSUPPORTED)
                } catch (_: SecurityException) {
                    complete(PermissionKeys.DENIED)
                }
            }
        }
    }

    private fun complete(code: Int) {
        if (completed) return
        completed = true
        val reply = intent.getStringExtra("reply") ?: return finish()
        sendBroadcast(Intent(reply).setPackage(packageName).putExtra("result", code))
        finish()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        outState.putLong("deadline", deadline)
        super.onSaveInstanceState(outState)
    }

    override fun onDestroy() {
        handler.removeCallbacks(timeout)
        if (!completed && !isChangingConfigurations) complete(PermissionKeys.DENIED)
        super.onDestroy()
    }
}
