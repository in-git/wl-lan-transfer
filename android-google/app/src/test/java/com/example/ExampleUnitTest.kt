package com.example

import com.example.data.model.DiscoveryPacket
import com.example.data.model.TextMessagePayload
import com.example.data.model.TransferConstants
import com.example.util.FileHelper
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import kotlin.io.path.createTempDirectory

class ExampleUnitTest {

    private val json = Json {
        ignoreUnknownKeys = true
        encodeDefaults = true
    }

    @Test
    fun `duplicate file names append incremental sequence numbers`() {
        val tempDir: File = createTempDirectory("landrop_unique_test").toFile()
        try {
            val first = FileHelper.allocateUniqueFile(tempDir, "report.pdf")
            val second = FileHelper.allocateUniqueFile(tempDir, "report.pdf")
            val third = FileHelper.allocateUniqueFile(tempDir, "report.pdf")
            val noExt1 = FileHelper.allocateUniqueFile(tempDir, "README")
            val noExt2 = FileHelper.allocateUniqueFile(tempDir, "README")

            assertEquals("report.pdf", first.name)
            assertEquals("report (1).pdf", second.name)
            assertEquals("report (2).pdf", third.name)
            assertEquals("README", noExt1.name)
            assertEquals("README (1)", noExt2.name)
            assertTrue(first.exists() && second.exists() && third.exists())
        } finally {
            tempDir.deleteRecursively()
        }
    }

    @Test
    fun `verify discovery and transfer protocol constants`() {
        assertEquals(100L * 1024L * 1024L, TransferConstants.WHOLE_UPLOAD_THRESHOLD_BYTES)
        assertEquals(8L * 1024L * 1024L, TransferConstants.CHUNK_SIZE_BYTES)
        assertEquals(2_000L, TransferConstants.HEARTBEAT_INTERVAL_MS)
        assertEquals(12_000L, TransferConstants.PEER_OFFLINE_TIMEOUT_MS)
    }

    @Test
    fun `verify file size formatting`() {
        assertEquals("512 B", FileHelper.formatFileSize(512L))
        assertEquals("2.0 KB", FileHelper.formatFileSize(2048L))
        assertEquals("100.00 MB", FileHelper.formatFileSize(100L * 1024L * 1024L))
    }

    @Test
    fun `verify discovery packet and text payload serialization round trip`() {
        val pkt = DiscoveryPacket(
            deviceCode = "849201357",
            nickname = "Windows-PC",
            platform = "windows",
            port = 18888,
        )
        val encoded = json.encodeToString(DiscoveryPacket.serializer(), pkt)
        val decoded = json.decodeFromString(DiscoveryPacket.serializer(), encoded)
        assertEquals(pkt, decoded)

        val msg = TextMessagePayload(
            messageId = "msg-1",
            senderCode = "849201357",
            senderName = "Windows-PC",
            senderPlatform = "windows",
            content = "你好 Android!",
            timestamp = 1700000000000L,
        )
        val msgEncoded = json.encodeToString(TextMessagePayload.serializer(), msg)
        val msgDecoded = json.decodeFromString(TextMessagePayload.serializer(), msgEncoded)
        assertEquals(msg, msgDecoded)
    }
}
