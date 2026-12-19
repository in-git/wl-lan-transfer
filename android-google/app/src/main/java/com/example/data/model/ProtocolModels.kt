package com.example.data.model

import kotlinx.serialization.Serializable

object TransferConstants {
    const val UDP_DISCOVERY_PORT = 18889
    const val HTTP_SERVER_PORT = 18888
    const val DESKTOP_UDP_DISCOVERY_PORT = 47810
    const val DESKTOP_HTTP_PORT = 47811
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
    VIDEO,
    FILE,
    REMOTE_IMPORT,
    SHARE_ENDED,
}

enum class TransferStatus {
    PENDING,
    SENDING,
    RECEIVING,
    PAUSED,
    COMPLETED,
    FAILED,
    CANCELLED,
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
data class DesktopDiscoveryPacket(
    val app: String = "lanlink",
    val v: Int = 1,
    val id: String,
    val nickname: String,
    val ip: String = "",
    val port: Int = TransferConstants.DESKTOP_HTTP_PORT,
    val ts: Long = 0,
    val platform: String = "android",
)

@Serializable
data class PeerInfoResponse(
    val deviceCode: String,
    val nickname: String,
    val platform: String,
    val port: Int,
)

@Serializable
data class DesktopTextPayload(
    val id: String = "",
    val from: String = "",
    val fromName: String = "",
    val fromIp: String = "",
    val text: String = "",
    val ts: Long = 0L,
)

@Serializable
data class TextMessagePayload(
    val messageId: String = "",
    val senderCode: String = "",
    val senderName: String = "",
    val senderPlatform: String = "android",
    val content: String = "",
    val timestamp: Long = 0L,
    val fromIp: String = "",
)

@Serializable
data class ApiAckResponse(
    val ok: Boolean,
    val message: String = "",
    val savedFileName: String? = null,
)

/** 绝对信任配对请求：发起方 → 被请求方 */
@Serializable
data class TrustRequestPayload(
    val requestId: String = "",
    val code: String = "",
    val from: String = "",
    val fromName: String = "",
    val fromIp: String = "",
    val fromPort: Int = 0,
    val ts: Long = 0L,
)

/** 绝对信任配对结果：被请求方 → 发起方 */
@Serializable
data class TrustRespondPayload(
    val requestId: String = "",
    val approved: Boolean = false,
    val from: String = "",
    val fromName: String = "",
    val fromIp: String = "",
    val ts: Long = 0L,
)

/** 发起方取消配对 */
@Serializable
data class TrustCancelPayload(
    val requestId: String = "",
    val from: String = "",
)

/** 取消信任通知：一方取消后同步给另一方，无需对方确认 */
@Serializable
data class TrustRevokePayload(
    val from: String = "",
    val fromName: String = "",
    val ts: Long = 0L,
)

/** 信任设备记录：level 0 陌生 / 1 普通信任 / 2 绝对信任 */
@Serializable
data class TrustedPeerRecord(
    val deviceCode: String = "",
    val nickname: String = "",
    val level: Int = 1,
)

/** 远程访问申请：控制方 → 共享方 */
@Serializable
data class AccessRequestPayload(
    val requestId: String = "",
    val from: String = "",
    val fromName: String = "",
    val fromIp: String = "",
    val fromPort: Int = 0,
    val ts: Long = 0L,
)

/** 控制方取消尚未授权的远程访问申请：控制方 → 共享方 */
@Serializable
data class AccessRequestCancelPayload(
    val requestId: String = "",
    val from: String = "",
)

/** 远程访问授权结果：共享方 → 控制方 */
@Serializable
data class AccessRespondPayload(
    val requestId: String = "",
    val approved: Boolean = false,
    val from: String = "",
    val fromName: String = "",
    val fromIp: String = "",
    val token: String = "",
    val roots: List<String> = emptyList(),
    val ts: Long = 0L,
)

/** 控制方结束远程访问 */
@Serializable
data class AccessRevokePayload(
    val from: String = "",
    val token: String = "",
)

/** 共享方主动断开远程访问：共享方 → 控制方 */
@Serializable
data class AccessEndedPayload(
    val from: String = "",
    val token: String = "",
)

/** 远程目录项 */
@Serializable
data class RemoteEntry(
    val name: String = "",
    val path: String = "",
    val isDir: Boolean = false,
    val size: Long = 0L,
    /** 修改时间（毫秒时间戳），旧版本对端可能不返回 */
    val modified: Long = 0L,
    /** 目录内项目数，-1 表示未知 */
    val childCount: Int = -1,
    /** 直接子文件夹数，-1 表示未知 */
    val subDirCount: Int = -1,
)

/** 远程目录浏览结果 */
@Serializable
data class RemoteListing(
    val path: String = "",
    val entries: List<RemoteEntry> = emptyList(),
)

/**
 * 消息撤回/删除动作，与桌面端 MessageAction 协议一致：
 * POST /api/message/remove，接收方按 id 删除本地对应消息。
 */
@Serializable
data class MessageActionPayload(
    val id: String = "",
    val from: String = "",
    // 与桌面端 MessageAction 的 camelCase 字段对齐（rename_all = "camelCase"）
    val fromName: String = "",
    val fromIp: String = "",
    val ts: Long = 0L,
    val platform: String = "",
)

/** 一次多选发送的批次信息，字段与桌面端 UploadMeta 的 batch* 一致。 */
@Serializable
data class OutgoingBatch(
    val batchId: String = "",
    val batchName: String = "",
    val batchTotal: Int = 0,
    val relPath: String = "",
)

/**
 * 与桌面端 UploadMeta JSON 对齐，序列化后放入 x-lan-meta 头。
 * 字段名保持 camelCase，桌面端 #[serde(rename_all = "camelCase")] 直接匹配。
 */
/** 批量撤回 / 批量控制载荷，字段与桌面端 BatchRemoveAction、BatchControl 对齐。 */
@Serializable
data class BatchActionPayload(
    val batchId: String = "",
    val from: String = "",
    val fromName: String = "",
    val fromIp: String = "",
    val ts: Long = 0L,
    val paused: Boolean = true,
)

@Serializable
data class TransferControlPayload(
    val id: String = "",
    val from: String = "",
    val paused: Boolean = true,
)

@Serializable
data class LanUploadMeta(
    val id: String = "",
    val fileName: String = "",
    val size: Long = 0L,
    val from: String = "",
    val fromName: String = "",
    val fromIp: String = "",
    val ts: Long = 0L,
    val batchId: String? = null,
    val batchName: String? = null,
    val batchTotal: Int? = null,
    val relPath: String? = null,
)
