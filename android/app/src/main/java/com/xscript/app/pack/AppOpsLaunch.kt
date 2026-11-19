package com.xscript.app.pack

/** Launching another app can be unavailable or denied by device policy; neither means an update was installed. */
internal object AppOpsLaunch {
    fun install(allowed: Boolean, openSettings: () -> Boolean, openInstaller: () -> Boolean): String? {
        if (!allowed) {
            return if (tryOpen(openSettings)) "请先允许本应用安装未知应用，然后再点「下载并安装」"
            else "无法打开安装权限设置，请在系统设置中允许本应用安装未知应用，然后重试"
        }
        return if (tryOpen(openInstaller)) null
        else "无法打开系统安装器，请检查设备是否允许安装应用后重试"
    }

    fun external(openBrowser: () -> Boolean): String? =
        if (tryOpen(openBrowser)) null else "无法打开下载页，请安装或启用浏览器，并检查设备是否允许打开外部链接"

    private fun tryOpen(open: () -> Boolean): Boolean = try {
        open()
    } catch (_: SecurityException) {
        false
    }
}
