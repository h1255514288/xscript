package com.xscript.app.permission

import com.xscript.app.permission.SettingsRoutes.Page
import com.xscript.app.permission.SettingsRoutes.Target
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class SettingsRoutesTest {
    @Test fun openingTheAppPermissionPageStopsBeforeAnyFallback() {
        val attempts = mutableListOf<Page>()
        val opened = SettingsRoutes.open(Target.OVERLAY, 34) { attempts += it; true }
        assertEquals(Page(Target.OVERLAY, true), opened)
        assertEquals(listOf(opened), attempts)
    }

    @Test fun missingAppPermissionPageOpensTheGeneralPermissionList() {
        val attempts = mutableListOf<Page>()
        val opened = SettingsRoutes.open(Target.ALL_FILES, 30) {
            attempts += it
            !it.appSpecific
        }
        assertEquals(Page(Target.ALL_FILES), opened)
        assertEquals(listOf(Page(Target.ALL_FILES, true), Page(Target.ALL_FILES)), attempts)
    }

    @Test fun securityDenialsFallBackToApplicationDetails() {
        val attempts = mutableListOf<Page>()
        val opened = SettingsRoutes.open(Target.BATTERY, 34) {
            attempts += it
            if (it.target == Target.BATTERY) throw SecurityException("settings page denied")
            true
        }
        assertEquals(Page(Target.APP_DETAILS, true), opened)
        assertEquals(listOf(Page(Target.BATTERY, true), Page(Target.BATTERY), Page(Target.APP_DETAILS, true)), attempts)
    }

    @Test fun missingPermissionAndAppPagesFallBackToSystemSettings() {
        val opened = SettingsRoutes.open(Target.NOTIFICATION_LISTENER, 26) { it.target == Target.SYSTEM }
        assertEquals(Page(Target.SYSTEM), opened)
    }

    @Test fun allMissingOrDeniedPagesFinishWithoutRetrying() {
        val attempts = mutableListOf<Page>()
        val opened = SettingsRoutes.open(Target.INSTALL_PACKAGES, 34) {
            attempts += it
            if (it.appSpecific) throw SecurityException("denied")
            false
        }
        assertNull(opened)
        assertEquals(SettingsRoutes.candidates(Target.INSTALL_PACKAGES, 34), attempts)
        assertEquals(4, attempts.size)
    }

    @Test fun oldAndroidVersionsAvoidSettingsActionsThatDoNotExistYet() {
        val generic = listOf(Page(Target.APP_DETAILS, true), Page(Target.SYSTEM))
        assertEquals(generic, SettingsRoutes.candidates(Target.ALL_FILES, 29))
        assertEquals(generic, SettingsRoutes.candidates(Target.EXACT_ALARM, 30))
        assertEquals(Page(Target.ALL_FILES, true), SettingsRoutes.candidates(Target.ALL_FILES, 30).first())
        assertEquals(Page(Target.EXACT_ALARM, true), SettingsRoutes.candidates(Target.EXACT_ALARM, 31).first())
    }

    @Test fun everyRouteIsFiniteUniqueAndEndsAtSystemSettings() {
        for (target in Target.entries) {
            val pages = SettingsRoutes.candidates(target, 34)
            assertEquals(pages.size, pages.distinct().size)
            assertTrue(pages.size in 1..4)
            assertEquals(Page(Target.SYSTEM), pages.last())
        }
    }

    @Test(expected = IllegalStateException::class)
    fun unexpectedProgrammingErrorsAreNotHiddenAsMissingSettings() {
        SettingsRoutes.open(Target.OVERLAY, 34) { throw IllegalStateException("unexpected failure") }
    }
}
