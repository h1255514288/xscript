package com.xscript.app.permission

/** Shared-storage read/write access: runtime grants through Android 10, all-files access from Android 11. */
object StoragePolicy {
    const val READ = "android.permission.READ_EXTERNAL_STORAGE"
    const val WRITE = "android.permission.WRITE_EXTERNAL_STORAGE"

    enum class Request { NONE, RUNTIME, APP_DETAILS, ALL_FILES }

    fun runtimePermissions(sdk: Int): List<String> = if (sdk < 30) listOf(READ, WRITE) else emptyList()

    fun granted(sdk: Int, runtimeGrants: Set<String>, allFiles: Boolean): Boolean =
        if (sdk >= 30) allFiles else runtimePermissions(sdk).all { it in runtimeGrants }

    /** A denied permission is permanent only after a previous request and with no rationale offered by Android. */
    fun request(sdk: Int, granted: Boolean, requestedBefore: Boolean, canAskAgain: Boolean): Request = when {
        granted -> Request.NONE
        sdk >= 30 -> Request.ALL_FILES
        requestedBefore && !canAskAgain -> Request.APP_DETAILS
        else -> Request.RUNTIME
    }
}
