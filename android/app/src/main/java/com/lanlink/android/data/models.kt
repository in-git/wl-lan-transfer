package com.lanlink.android.data

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

object Proto {
    const val APP_TAG = "lanlink"
    const val UDP_PORT = 47810
    const val HTTP_PORT_BASE = 47811
    const val HTTP_PORT_MAX = HTTP_PORT_BASE + 30
    const val SINGLE_UPLOAD_LIMIT = 100L * 1024 * 1024
    const val CHUNK_SIZE = 8 * 1024 * 1024
    const val PEER_TIMEOUT_MS = 12_000L
    const val BROADCAST_INTERVAL_MS = 2_000L
    const val CLEANUP_INTERVAL_MS = 3_000L
}

@Serializable
data class Peer(
    val id: String,
    val nickname: String,
    val ip: String,
    val port: Int,
    val lastSeen: Long
)

@Serializable
data class Announce(
    val app: String = Proto.APP_TAG,
    val v: Int = 1,
    val id: String,
    val nickname: String,
    val ip: String,
    val port: Int,
    val ts: Long
)

@Serializable
data class ChatMessage(
    val id: String,
    val peerId: String,
    val peerName: String,
    val direction: String, // "in" | "out"
    val kind: String,      // "text" | "file"
    val text: String? = null,
    val fileName: String? = null,
    val fileSize: Long? = null,
    val filePath: String? = null,
    val status: String,    // "sending" | "receiving" | "done" | "failed"
    val ts: Long
)

@Serializable
data class IncomingText(
    val id: String = "",
    val from: String,
    val fromName: String,
    val fromIp: String,
    val text: String,
    val ts: Long = 0
)

@Serializable
data class UploadMeta(
    val id: String,
    val fileName: String,
    val size: Long,
    val from: String,
    val fromName: String,
    val fromIp: String,
    val ts: Long
)

@Serializable
data class TransferEvent(
    val id: String,
    val peerId: String,
    val direction: String,
    val fileName: String,
    val size: Long,
    val transferred: Long,
    val status: String
)

@Serializable
data class SendRequest(
    val to: String,
    val text: String? = null,
    val path: String? = null
)
