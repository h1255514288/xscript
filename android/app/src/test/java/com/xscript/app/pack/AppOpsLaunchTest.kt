package com.xscript.app.pack

import org.junit.Assert.*
import org.junit.Test

class AppOpsLaunchTest {
    @Test fun missingInstallPermissionOnlyOpensSettings() {
        var settingsOpened = 0
        val problem = AppOpsLaunch.install(false, { settingsOpened++; true }, { error("must not open installer") })
        assertEquals(1, settingsOpened)
        assertTrue(problem!!.contains("请先允许"))
    }

    @Test fun missingSettingsHandlerIsAnActionableProblem() {
        val problem = AppOpsLaunch.install(false, { false }, { error("must not open installer") })
        assertTrue(problem!!.contains("无法打开安装权限设置"))
    }

    @Test fun deniedSettingsDoesNotTryTheInstaller() {
        val problem = AppOpsLaunch.install(false, { throw SecurityException("device policy") }, { error("must not open installer") })
        assertTrue(problem!!.contains("系统设置"))
    }

    @Test fun installerOpenedDoesNotRequestSettings() {
        var opened = 0
        assertNull(AppOpsLaunch.install(true, { error("already allowed") }, { opened++; true }))
        assertEquals(1, opened)
    }

    @Test fun unavailableOrDeniedInstallerIsNotSuccess() {
        for (installer in listOf<() -> Boolean>({ false }, { throw SecurityException("device policy") })) {
            val problem = AppOpsLaunch.install(true, { error("already allowed") }, installer)
            assertTrue(problem!!.contains("无法打开系统安装器"))
        }
    }

    @Test fun externalBrowserSuccessIsReported() {
        assertNull(AppOpsLaunch.external { true })
    }

    @Test fun unavailableOrDeniedBrowserIsAnActionableProblem() {
        for (browser in listOf<() -> Boolean>({ false }, { throw SecurityException("device policy") })) {
            assertTrue(AppOpsLaunch.external(browser)!!.contains("浏览器"))
        }
    }

    @Test(expected = IllegalStateException::class)
    fun programmingErrorsAreNotDisguisedAsMissingApps() {
        AppOpsLaunch.external { error("programming error") }
    }
}
