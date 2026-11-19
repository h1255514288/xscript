package com.xscript.app.permission

import android.app.Activity
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.os.Environment

/** Android reads for the shared policy used by the home screen, project guide and script requests. */
object StorageAccess {
    fun granted(context: Context): Boolean = if (Build.VERSION.SDK_INT >= 30) {
        Environment.isExternalStorageManager()
    } else {
        StoragePolicy.granted(Build.VERSION.SDK_INT, runtimeGrants(context), allFiles = false)
    }

    fun nextRequest(activity: Activity): StoragePolicy.Request {
        val sdk = Build.VERSION.SDK_INT
        val missing = StoragePolicy.runtimePermissions(sdk).filterNot { has(activity, it) }
        return StoragePolicy.request(sdk, granted(activity),
            preferences(activity).getBoolean(REQUESTED, false),
            missing.all { activity.shouldShowRequestPermissionRationale(it) })
    }

    fun markRequested(context: Context) {
        preferences(context).edit().putBoolean(REQUESTED, true).apply()
    }

    fun permissions(): Array<String> = StoragePolicy.runtimePermissions(Build.VERSION.SDK_INT).toTypedArray()

    private fun runtimeGrants(context: Context): Set<String> =
        StoragePolicy.runtimePermissions(Build.VERSION.SDK_INT).filter { has(context, it) }.toSet()

    private fun has(context: Context, permission: String): Boolean =
        context.checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED

    private fun preferences(context: Context) = context.getSharedPreferences("xscript_storage", Context.MODE_PRIVATE)
    private const val REQUESTED = "legacy_requested"
}
