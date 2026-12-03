package com.lanlink.android.data

import android.content.Context
import android.net.Uri
import android.util.Base64
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.withContext
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.UUID

object JsonCodec {
    val pretty = Json { encodeDefaults = true; ignoreUnknownKeys = true }
    val compact = Json { encodeDefaults = false; ignoreUnknownKeys = true }
}

fun UploadMeta.toBase64(): String {
    val json = JsonCodec.compact.encodeToString(UploadMeta.serializer(), this)
    return Base64.encodeToString(json.toByteArray(), Base64.NO_WRAP)
}

fun String.fromBase64Meta(): UploadMeta? {
    return runCatching {
        val bytes = Base64.decode(this, Base64.NO_WRAP)
        JsonCodec.compact.decodeFromString<UploadMeta>(String(bytes))
    }.getOrNull()
}

class HistoryStore(context: Context) {
    private val dir = File(context.filesDir, "downloads").apply { mkdirs() }

    private val _peers = MutableStateFlow<List<Peer>>(emptyList())
    val peers: StateFlow<List<Peer>> = _peers.asStateFlow()

    private val _messages = MutableStateFlow<Map<String, List<ChatMessage>>>(emptyMap())
    val messages: StateFlow<Map<String, List<ChatMessage>>> = _messages.asStateFlow()

    fun updatePeers(new: Map<String, Peer>) {
        _peers.value = new.values.sortedBy { it.nickname }
    }

    fun upsertMessage(msg: ChatMessage) {
        _messages.value = _messages.value.toMutableMap().apply {
            val prev = getOrDefault(msg.peerId, emptyList()).filter { it.id != msg.id }
            put(msg.peerId, (prev + msg).sortedBy { it.ts })
        }
    }

    fun transferProgress(event: TransferEvent, currentSize: Long) {
        _messages.value = _messages.value.toMutableMap().apply {
            val prev = getOrDefault(event.peerId, emptyList())
            val updated = prev.map { m ->
                if (m.id == event.id) {
                    m.copy(
                        fileSize = maxOf(m.fileSize ?: 0, event.size),
                        status = if (event.transferred >= currentSize && event.status != "failed") "done" else event.status
                    )
                } else m
            }
            put(event.peerId, updated.sortedBy { it.ts })
        }
    }

    fun receiveDir(): File = dir

    fun newMessageId() = UUID.randomUUID().toString()

    suspend fun saveUriAsFile(context: Context, uri: Uri, name: String, size: Long): File {
        val safeName = sanitize(name)
        var target = File(dir, safeName)
        var i = 1
        while (target.exists()) {
            val dot = safeName.lastIndexOf('.')
            target = if (dot > 0) {
                File(dir, "${safeName.substring(0, dot)} ($i)${safeName.substring(dot)}")
            } else {
                File(dir, "$safeName ($i)")
            }
            i++
        }
        withContext(Dispatchers.IO) {
            context.contentResolver.openInputStream(uri)!!.use { input ->
                target.outputStream().use { output -> input.copyTo(output) }
            }
        }
        return target
    }

    private fun sanitize(name: String): String =
        name.replace(Regex("[\\\\/:*?\"<>|]"), "_").trim().trim('.').ifEmpty { "未命名文件" }

    private val timeFmt = SimpleDateFormat("MM-dd HH:mm", Locale.getDefault())
    fun formatTime(ts: Long) = timeFmt.format(Date(ts))
}

fun formatSize(bytes: Long): String = when {
    bytes < 1024 -> "$bytes B"
    bytes < 1024 * 1024 -> "%.1f KB".format(bytes / 1024.0)
    bytes < 1024L * 1024 * 1024 -> "%.1f MB".format(bytes / 1024.0 / 1024.0)
    else -> "%.2f GB".format(bytes / 1024.0 / 1024.0 / 1024.0)
}
