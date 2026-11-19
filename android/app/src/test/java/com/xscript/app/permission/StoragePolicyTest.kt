package com.xscript.app.permission

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import javax.xml.parsers.DocumentBuilderFactory

class StoragePolicyTest {
    @Test fun legacyFileAccessRequiresBothReadAndWriteEvenIfOnlyOneWasGranted() {
        for (sdk in listOf(26, 29)) {
            assertFalse(StoragePolicy.granted(sdk, emptySet(), allFiles = false))
            assertFalse(StoragePolicy.granted(sdk, setOf(StoragePolicy.READ), allFiles = false))
            assertFalse(StoragePolicy.granted(sdk, setOf(StoragePolicy.WRITE), allFiles = false))
            assertTrue(StoragePolicy.granted(sdk, setOf(StoragePolicy.READ, StoragePolicy.WRITE), allFiles = false))
            // A modern permission snapshot cannot override the missing legacy grants.
            assertFalse(StoragePolicy.granted(sdk, emptySet(), allFiles = true))
        }
    }

    @Test fun modernAndroidUsesAllFilesAccessWithoutRequestingLegacyPermissions() {
        for (sdk in listOf(30, 33)) {
            assertTrue(StoragePolicy.runtimePermissions(sdk).isEmpty())
            assertTrue(StoragePolicy.granted(sdk, emptySet(), allFiles = true))
            assertFalse(StoragePolicy.granted(sdk, setOf(StoragePolicy.READ, StoragePolicy.WRITE), allFiles = false))
            assertEquals(StoragePolicy.Request.ALL_FILES,
                StoragePolicy.request(sdk, granted = false, requestedBefore = true, canAskAgain = false))
        }
    }

    @Test fun legacyFirstRequestAndOrdinaryDenialCanShowTheRuntimeDialog() {
        for (sdk in listOf(26, 29)) {
            assertEquals(StoragePolicy.Request.RUNTIME,
                StoragePolicy.request(sdk, granted = false, requestedBefore = false, canAskAgain = false))
            assertEquals(StoragePolicy.Request.RUNTIME,
                StoragePolicy.request(sdk, granted = false, requestedBefore = true, canAskAgain = true))
        }
    }

    @Test fun permanentLegacyDenialUsesAppDetailsAndGrantedAccessDoesNotRequestAgain() {
        for (sdk in listOf(26, 29)) {
            assertEquals(StoragePolicy.Request.APP_DETAILS,
                StoragePolicy.request(sdk, granted = false, requestedBefore = true, canAskAgain = false))
        }
        for (sdk in listOf(26, 29, 30, 33)) {
            assertEquals(StoragePolicy.Request.NONE,
                StoragePolicy.request(sdk, granted = true, requestedBefore = true, canAskAgain = false))
        }
    }

    @Test fun scriptManageStorageRequestsBothLegacyGrantsAndStorageAliasStaysReadOnly() {
        for (sdk in listOf(26, 29)) {
            assertArrayEquals(arrayOf(StoragePolicy.READ, StoragePolicy.WRITE), PermissionKeys.runtimeBatch("manage_storage", sdk))
        }
        for (sdk in listOf(30, 33)) {
            assertArrayEquals(emptyArray<String>(), PermissionKeys.runtimeBatch("manage_storage", sdk))
        }
        assertEquals(StoragePolicy.READ, PermissionKeys.normalize("storage"))
        assertArrayEquals(arrayOf(StoragePolicy.READ), PermissionKeys.runtimeBatch(PermissionKeys.normalize("storage"), 26))
    }

    @Test fun manifestAllowsLegacyWritesOnlyThroughAndroid10AndKeepsLegacyStorageEnabled() {
        val module = generateSequence(File("").absoluteFile) { it.parentFile }
            .first { File(it, "build.gradle.kts").isFile && File(it, "src/main/AndroidManifest.xml").isFile }
        val xml = DocumentBuilderFactory.newInstance().apply { isNamespaceAware = true }
            .newDocumentBuilder().parse(File(module, "src/main/AndroidManifest.xml"))
        val android = "http://schemas.android.com/apk/res/android"
        val permissions = xml.getElementsByTagName("uses-permission")
        val write = (0 until permissions.length).map { permissions.item(it) as org.w3c.dom.Element }
            .single { it.getAttributeNS(android, "name") == StoragePolicy.WRITE }
        assertEquals("29", write.getAttributeNS(android, "maxSdkVersion"))
        val application = xml.getElementsByTagName("application").item(0) as org.w3c.dom.Element
        assertEquals("true", application.getAttributeNS(android, "requestLegacyExternalStorage"))
    }
}
