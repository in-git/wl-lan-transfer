package com.example

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import com.example.data.model.TransferConstants
import com.example.util.FileHelper
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.io.File

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class ExampleRobolectricTest {

    @Test
    fun `read string from context`() {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val appName = context.getString(R.string.app_name)
        assertEquals("文龙局域快传App", appName)
    }

    @Test
    fun `duplicate file names append incremental sequence numbers`() {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val tempDir = File(context.cacheDir, "test_unique_${System.currentTimeMillis()}").apply { mkdirs() }
        try {
            val first = FileHelper.allocateUniqueFile(tempDir, "report.pdf")
            val second = FileHelper.allocateUniqueFile(tempDir, "report.pdf")
            val third = FileHelper.allocateUniqueFile(tempDir, "report.pdf")

            assertEquals("report.pdf", first.name)
            assertEquals("report (1).pdf", second.name)
            assertEquals("report (2).pdf", third.name)
            assertTrue(first.exists() && second.exists() && third.exists())
        } finally {
            tempDir.deleteRecursively()
        }
    }

    @Test
    fun `verify chunk threshold and max chunk size constants`() {
        assertEquals(100L * 1024L * 1024L, TransferConstants.WHOLE_UPLOAD_THRESHOLD_BYTES)
        assertEquals(8L * 1024L * 1024L, TransferConstants.CHUNK_SIZE_BYTES)
        assertEquals(2_000L, TransferConstants.HEARTBEAT_INTERVAL_MS)
        assertEquals(12_000L, TransferConstants.PEER_OFFLINE_TIMEOUT_MS)
    }
}
