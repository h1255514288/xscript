package com.xscript.app.permission

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import com.xscript.app.ui.UiKit
import com.xscript.app.permission.SettingsRoutes.Target

/** Launch public Android settings pages, preserving the caller's normal onResume / result handling. */
object SettingsNavigator {
    fun open(context: Context, target: Target): Boolean {
        val opened = SettingsRoutes.open(target, Build.VERSION.SDK_INT) { page ->
            val intent = intent(context, page)
            if (context !is Activity) intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            try {
                context.startActivity(intent)
                true
            } catch (_: ActivityNotFoundException) {
                false
            }
            // SecurityException is handled by SettingsRoutes, which advances to the next page.
        }
        if (opened == null) {
            val app = context.applicationContext
            val show = Runnable {
                UiKit.toast(app, "无法打开设置页，请手动打开系统设置并查找「${target.label}」", long = true)
            }
            if (Looper.myLooper() == Looper.getMainLooper()) show.run()
            else Handler(Looper.getMainLooper()).post(show)
        }
        return opened != null
    }

    private fun intent(context: Context, page: SettingsRoutes.Page): Intent {
        val action = when (page.target) {
            Target.ACCESSIBILITY -> Settings.ACTION_ACCESSIBILITY_SETTINGS
            Target.NOTIFICATION_LISTENER -> Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS
            Target.USAGE_ACCESS -> Settings.ACTION_USAGE_ACCESS_SETTINGS
            Target.OVERLAY -> Settings.ACTION_MANAGE_OVERLAY_PERMISSION
            Target.WRITE_SETTINGS -> Settings.ACTION_MANAGE_WRITE_SETTINGS
            Target.ALL_FILES -> if (Build.VERSION.SDK_INT >= 30) {
                if (page.appSpecific) Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION
                else Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION
            } else Settings.ACTION_SETTINGS
            Target.INSTALL_PACKAGES -> Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES
            Target.BATTERY -> if (page.appSpecific) Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS
                else Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS
            Target.EXACT_ALARM -> if (Build.VERSION.SDK_INT >= 31) Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM
                else Settings.ACTION_SETTINGS
            Target.DEVELOPMENT -> Settings.ACTION_APPLICATION_DEVELOPMENT_SETTINGS
            Target.APP_DETAILS -> Settings.ACTION_APPLICATION_DETAILS_SETTINGS
            Target.SYSTEM -> Settings.ACTION_SETTINGS
        }
        return Intent(action).apply {
            if (page.appSpecific) data = Uri.parse("package:" + context.packageName)
        }
    }
}
