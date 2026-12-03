package com.example.data.model

import kotlinx.serialization.Serializable

object TransferConstants {
    const val UDP_DISCOVERY_PORT = 18889
    const val HTTP_SERVER_PORT = 18888
    const val HEARTBEAT_INTERVAL_MS = 2_000L
    const val PEER_OFFLINE_TIMEOUT_MS = 12_000L
    const val WHOLE_UPLOAD_THRESHOLD_BYTES = 100L * 1024L * 1024L // 100 MB
    const val CHUNK_SIZE_BYTES = 8L * 1024L * 1024L // 8 MB max per chunk
    const val IO_BUFFER_SIZE = 64 * 1024 // 64 KB streaming buffer
}

enum class MessageDirection {
    OUTGOING,
    INCOMING,
}

enum class MessageType {
    TEXT,
    IMAGE,
    FILE,
}

enum class TransferStatus {
    PENDING,
    SENDING,
    RECEIVING,
    COMPLETED,
    FAILED,
}

@Serializable
data class DiscoveryPacket(
    val type: String = "lan_chat_heartbeat",
    val deviceCode: String,
    val nickname: String,
    val platform: String = "android",
    val port: Int = TransferConstants.HTTP_SERVER_PORT,
    val version: Int = 1,
)

@Serializable
data class PeerInfoResponse(
    val deviceCode: String,
    val nickname: String,
    val platform: String,
    val port: Int,
)

@Serializable
data class TextMessagePayload(
    val messageId: String,
    val senderCode: String,
    val senderName: String,
    val senderPlatform: String = "android",
    val content: String,
    val timestamp: Long,
)

@Serializable
data class ApiAckResponse(
    val ok: Boolean,
    val message: String = "",
    val savedFileName: String? = null,
)
