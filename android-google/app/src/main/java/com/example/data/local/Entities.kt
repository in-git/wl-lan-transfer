package com.example.data.local

import androidx.room.Entity
import androidx.room.Index
import androidx.room.PrimaryKey

@Entity(tableName = "peers")
data class PeerEntity(
    @PrimaryKey val deviceCode: String,
    val nickname: String,
    val ipAddress: String,
    val httpPort: Int,
    val platform: String,
    val lastSeenAt: Long,
    val isOnline: Boolean,
    val unreadCount: Int = 0,
    val lastMessagePreview: String = "",
    val lastMessageTime: Long = 0L,
)

@Entity(
    tableName = "messages",
    indices = [Index(value = ["peerDeviceCode", "timestamp"])],
)
data class MessageEntity(
    @PrimaryKey val messageId: String,
    val peerDeviceCode: String,
    val direction: String, // OUTGOING | INCOMING
    val messageType: String, // TEXT | IMAGE | VIDEO | FILE
    val textContent: String = "",
    val fileName: String = "",
    val fileSizeBytes: Long = 0L,
    val bytesTransferred: Long = 0L,
    val mimeType: String = "",
    val localPath: String = "",
    val transferStatus: String, // PENDING | SENDING | RECEIVING | COMPLETED | FAILED
    val chunkCount: Int = 1,
    val completedChunks: Int = 0,
    val errorMessage: String? = null,
    val timestamp: Long = System.currentTimeMillis(),
    val isImportant: Boolean = false,
    val batchId: String = "",
    val batchName: String = "",
    val batchTotal: Int = 0,
    val relPath: String = "",
    /** 接收时固化的对端昵称；为空时回退到当前设备名，避免对方改名后历史消息漂移 */
    val senderName: String = "",
)
