package com.xscript.app.permission

/** Settings destinations and bounded fallbacks, independent of Android so failed launches can be tested on the JVM. */
object SettingsRoutes {
    enum class Target(val label: String) {
        ACCESSIBILITY("无障碍权限"),
        NOTIFICATION_LISTENER("通知使用权"),
        USAGE_ACCESS("使用情况访问权限"),
        OVERLAY("悬浮窗权限"),
        WRITE_SETTINGS("修改系统设置权限"),
        ALL_FILES("文件访问权限"),
        INSTALL_PACKAGES("安装未知应用权限"),
        BATTERY("后台运行"),
        EXACT_ALARM("精确闹钟权限"),
        DEVELOPMENT("开发者选项"),
        APP_DETAILS("应用详情"),
        SYSTEM("系统设置"),
    }

    data class Page(val target: Target, val appSpecific: Boolean = false)

    fun candidates(target: Target, sdk: Int): List<Page> {
        if (target == Target.SYSTEM) return listOf(Page(Target.SYSTEM))
        val permissionPages = when (target) {
            Target.ALL_FILES -> if (sdk >= 30) listOf(Page(target, true), Page(target)) else emptyList()
            Target.EXACT_ALARM -> if (sdk >= 31) listOf(Page(target, true)) else emptyList()
            Target.OVERLAY, Target.WRITE_SETTINGS, Target.INSTALL_PACKAGES, Target.BATTERY ->
                listOf(Page(target, true), Page(target))
            Target.APP_DETAILS -> listOf(Page(target, true))
            else -> listOf(Page(target))
        }
        return (permissionPages + Page(Target.APP_DETAILS, true) + Page(Target.SYSTEM)).distinct()
    }

    /** false means no handler; a security denial also tries the next page. Opening a page does not grant permission. */
    fun open(target: Target, sdk: Int, start: (Page) -> Boolean): Page? {
        for (page in candidates(target, sdk)) {
            val opened = try { start(page) } catch (_: SecurityException) { false }
            if (opened) return page
        }
        return null
    }
}
