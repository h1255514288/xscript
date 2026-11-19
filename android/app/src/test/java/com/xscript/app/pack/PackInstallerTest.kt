package com.xscript.app.pack

import org.junit.Assert.*
import org.junit.Test
import java.io.File
import java.io.IOException
import java.nio.file.Files

class PackInstallerTest {
    private fun withProject(test: (File) -> Unit) {
        val root = Files.createTempDirectory("packed-project").toFile()
        try {
            val target = File(root, "demo").apply { mkdirs() }
            File(target, "__init__.py").writeText("OLD = 1\n")
            File(target, "res/state.txt").apply { parentFile.mkdirs(); writeText("keep") }
            test(target)
        } finally {
            root.deleteRecursively()
        }
    }

    private fun assertOld(target: File) {
        assertEquals("OLD = 1\n", File(target, "__init__.py").readText())
        assertEquals("keep", File(target, "res/state.txt").readText())
        assertEquals(listOf("demo"), target.parentFile!!.list()!!.toList())
    }

    @Test
    fun interruptedAssetCopyKeepsThePreviousProject() = withProject { target ->
        assertThrows(IOException::class.java) {
            installBundledProject(target) { staging ->
                staging.mkdirs()
                File(staging, "__init__.py").writeText("PARTIAL")
                throw IOException("asset read failed")
            }
        }
        assertOld(target)
    }

    @Test
    fun invalidBundledProjectKeepsThePreviousProject() = withProject { target ->
        assertThrows(IllegalArgumentException::class.java) {
            installBundledProject(target) { staging ->
                staging.mkdirs()
                File(staging, "resource.txt").writeText("no entry")
            }
        }
        assertOld(target)
    }

    @Test
    fun failedDirectorySwitchRestoresThePreviousProjectAndAllowsRetry() = withProject { target ->
        for (throws in listOf(false, true)) {
            val error = assertThrows(IOException::class.java) {
                installBundledProject(target, rename = { from, to ->
                    if (from.name.startsWith(".pack-") && !from.name.startsWith(".pack-backup-")) {
                        if (throws) throw IOException("storage unavailable")
                        false
                    } else from.renameTo(to)
                }) { staging ->
                    staging.mkdirs()
                    File(staging, "__init__.py").writeText("NEW = 2\n")
                }
            }
            assertTrue(error.message!!.contains("restored"))
            assertOld(target)
        }
        installBundledProject(target) { staging ->
            staging.mkdirs()
            File(staging, "__init__.pyc").writeBytes(byteArrayOf(1, 2, 3))
            File(staging, "res").mkdirs()
            File(staging, "res/new.txt").writeText("new resource")
        }
        assertArrayEquals(byteArrayOf(1, 2, 3), File(target, "__init__.pyc").readBytes())
        assertEquals("new resource", File(target, "res/new.txt").readText())
        assertFalse(File(target, "__init__.py").exists())
        assertFalse(File(target, "res/state.txt").exists())
        assertEquals(listOf("demo"), target.parentFile!!.list()!!.toList())
    }
}
