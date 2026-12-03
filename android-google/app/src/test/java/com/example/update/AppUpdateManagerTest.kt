package com.example.update

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class AppUpdateManagerTest {
    @Test
    fun comparesVersionCodesNumerically() {
        assertFalse(isUpdateAvailable(remoteVersionCode = 8, currentVersionCode = 9))
        assertFalse(isUpdateAvailable(remoteVersionCode = 9, currentVersionCode = 9))
        assertTrue(isUpdateAvailable(remoteVersionCode = 10, currentVersionCode = 9))
    }

    @Test
    fun resolvesRelativeApkUrlAgainstManifest() {
        assertEquals(
            "http://192.168.1.10:47811/api/share/android-latest.apk",
            resolveApkDownloadUrl(
                "http://192.168.1.10:47811/api/share/android-update.json",
                "android-latest.apk",
            ),
        )
    }

    @Test
    fun rejectsNonHttpApkUrl() {
        assertThrows(IllegalArgumentException::class.java) {
            resolveApkDownloadUrl(
                "http://192.168.1.10:47811/api/share/android-update.json",
                "file:///tmp/update.apk",
            )
        }
    }
}
