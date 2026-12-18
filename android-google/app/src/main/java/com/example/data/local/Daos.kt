package com.example.data.local

import androidx.room.Dao
import androidx.room.Embedded
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.Query
import androidx.room.Upsert
import kotlinx.coroutines.flow.Flow

@Dao
interface PeerDao {
    @Query(
        """
        SELECT * FROM peers
        ORDER BY isOnline DESC,
                 CASE WHEN lastMessageTime > 0 THEN 0 ELSE 1 END ASC,
                 lastMessageTime DESC,
                 deviceCode ASC
        """
    )
    fun observeAllPeers(): Flow<List<PeerEntity>>

    @Query("SELECT * FROM peers WHERE deviceCode = :deviceCode LIMIT 1")
    fun observePeer(deviceCode: String): Flow<PeerEntity?>

    @Query("SELECT * FROM peers WHERE deviceCode = :deviceCode LIMIT 1")
    suspend fun getPeer(deviceCode: String): PeerEntity?

    @Query("SELECT * FROM peers WHERE ipAddress = :ipAddress LIMIT 1")
    suspend fun getPeerByIp(ipAddress: String): PeerEntity?

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertPeer(peer: PeerEntity)

    @Query(
        """
        UPDATE peers
        SET isOnline = 0
        WHERE isOnline = 1 AND lastSeenAt < :cutoffTime
        """
    )
    suspend fun markStalePeersOffline(cutoffTime: Long)

    @Query("UPDATE peers SET isOnline = 0")
    suspend fun markAllOffline()

    @Query("UPDATE peers SET unreadCount = 0 WHERE deviceCode = :deviceCode")
    suspend fun clearUnreadCount(deviceCode: String)

    @Query(
        """
        UPDATE peers
        SET lastMessagePreview = :preview,
            lastMessageTime = :timestamp,
            unreadCount = CASE WHEN :incrementUnread THEN unreadCount + 1 ELSE unreadCount END
        WHERE deviceCode = :deviceCode
        """
    )
    suspend fun updateLastMessage(
        deviceCode: String,
        preview: String,
        timestamp: Long,
        incrementUnread: Boolean,
    )

    @Query("UPDATE peers SET lastMessagePreview = '', lastMessageTime = 0, unreadCount = 0")
    suspend fun resetAllPeersLastMessage()

    @Query("DELETE FROM peers")
    suspend fun clearAllPeers()

    @Query("DELETE FROM peers WHERE deviceCode = :deviceCode")
    suspend fun deletePeer(deviceCode: String)
}

data class OrderedMessage(
    val rowId: Long,
    @Embedded val message: MessageEntity,
)

@Dao
interface MessageDao {
    @Query(
        """
        SELECT rowid AS rowId, * FROM messages
        WHERE peerDeviceCode = :peerDeviceCode
          AND (timestamp > :afterTimestamp
               OR (timestamp = :afterTimestamp AND rowid >= :afterRowId))
        ORDER BY timestamp ASC, rowid ASC
        """
    )
    fun observeMessagesFromCursor(
        peerDeviceCode: String,
        afterTimestamp: Long,
        afterRowId: Long,
    ): Flow<List<OrderedMessage>>

    @Query(
        """
        SELECT * FROM (
            SELECT rowid AS rowId, * FROM messages
            WHERE peerDeviceCode = :peerDeviceCode
            ORDER BY timestamp DESC, rowid DESC
            LIMIT :limit
        )
        ORDER BY timestamp ASC, rowId ASC
        """
    )
    suspend fun getLatestMessagesPage(peerDeviceCode: String, limit: Int): List<OrderedMessage>

    @Query(
        """
        SELECT rowid AS rowId, * FROM messages
        WHERE peerDeviceCode = :peerDeviceCode
          AND (timestamp < :beforeTimestamp
               OR (timestamp = :beforeTimestamp AND rowid < :beforeRowId))
        ORDER BY timestamp DESC, rowid DESC
        LIMIT :limit
        """
    )
    suspend fun getMessagesBefore(
        peerDeviceCode: String,
        beforeTimestamp: Long,
        beforeRowId: Long,
        limit: Int,
    ): List<OrderedMessage>

    @Query("SELECT * FROM messages WHERE messageId = :messageId LIMIT 1")
    fun observeMessage(messageId: String): Flow<MessageEntity?>

    @Query("SELECT * FROM messages WHERE messageId = :messageId LIMIT 1")
    suspend fun getMessage(messageId: String): MessageEntity?

    /** 离线期间发送失败、等待对方上线后补发的文本消息 */
    @Query(
        """
        SELECT * FROM messages
        WHERE peerDeviceCode = :peerDeviceCode
          AND direction = 'OUTGOING'
          AND messageType = 'TEXT'
          AND transferStatus IN ('PENDING', 'PAUSED')
        ORDER BY timestamp ASC, rowid ASC
        """
    )
    suspend fun getPendingTexts(peerDeviceCode: String): List<MessageEntity>

    @Query("SELECT * FROM messages WHERE peerDeviceCode = :peerDeviceCode ORDER BY timestamp DESC LIMIT 1")
    suspend fun getLastMessageForPeer(peerDeviceCode: String): MessageEntity?

    @Query("DELETE FROM messages WHERE messageId = :messageId")
    suspend fun deleteMessage(messageId: String)

    @Query("DELETE FROM messages")
    suspend fun clearAllMessages()

    @Query("UPDATE messages SET isImportant = :important WHERE messageId = :messageId")
    suspend fun setMessageImportant(messageId: String, important: Boolean)

    @Query(
        """
        SELECT * FROM messages
        WHERE messageType IN ('IMAGE', 'VIDEO', 'FILE')
        ORDER BY timestamp DESC
        LIMIT 200
        """
    )
    fun observeRecentFiles(): Flow<List<MessageEntity>>

    @Query("SELECT * FROM messages WHERE isImportant = 1 ORDER BY timestamp DESC")
    fun observeImportantMessages(): Flow<List<MessageEntity>>

    @Query("SELECT * FROM messages WHERE messageType IN ('IMAGE', 'VIDEO', 'FILE')")
    suspend fun getAllFileMessages(): List<MessageEntity>

    @Query("SELECT * FROM messages WHERE peerDeviceCode = :peerDeviceCode AND messageType IN ('IMAGE', 'VIDEO', 'FILE')")
    suspend fun getFileMessagesForPeer(peerDeviceCode: String): List<MessageEntity>

    /** 统计除指定设备外是否还有其他消息引用同一文件，用于删除前的安全检查。 */
    @Query(
        "SELECT COUNT(*) FROM messages WHERE localPath = :localPath " +
            "AND peerDeviceCode != :excludePeerCode AND messageType IN ('IMAGE', 'VIDEO', 'FILE')"
    )
    suspend fun countOtherReferencesToPath(localPath: String, excludePeerCode: String): Int

    @Upsert
    suspend fun upsertMessage(message: MessageEntity)

    @Query(
        """
        UPDATE messages
        SET bytesTransferred = :bytesTransferred,
            transferStatus = CASE
                WHEN transferStatus = 'PAUSED' AND :status = 'RECEIVING' THEN 'PAUSED'
                ELSE :status
            END,
            completedChunks = :completedChunks
        WHERE messageId = :messageId AND transferStatus != 'CANCELLED'
        """
    )
    suspend fun updateTransferProgress(
        messageId: String,
        bytesTransferred: Long,
        status: String,
        completedChunks: Int,
    )

    @Query(
        """
        UPDATE messages
        SET transferStatus = :status,
            bytesTransferred = :bytesTransferred,
            completedChunks = :completedChunks,
            localPath = COALESCE(:localPath, localPath),
            fileName = COALESCE(:fileName, fileName),
            errorMessage = :errorMessage
        WHERE messageId = :messageId
          AND (transferStatus != 'CANCELLED' OR :status = 'CANCELLED')
        """
    )
    suspend fun finishTransfer(
        messageId: String,
        status: String,
        bytesTransferred: Long,
        completedChunks: Int,
        localPath: String? = null,
        fileName: String? = null,
        errorMessage: String? = null,
    )

    @Query("DELETE FROM messages WHERE peerDeviceCode = :peerDeviceCode")
    suspend fun clearChat(peerDeviceCode: String)

    @Query("SELECT * FROM messages WHERE batchId = :batchId LIMIT 1")
    suspend fun getMessagesByBatch(batchId: String): List<MessageEntity>

    @Query("DELETE FROM messages WHERE batchId = :batchId")
    suspend fun deleteMessagesByBatch(batchId: String)

    @Query("UPDATE messages SET transferStatus = :status WHERE batchId = :batchId")
    suspend fun setBatchTransferStatus(batchId: String, status: String)

    /** 对端开始重传本批次：把接收侧失败/暂停的文件回到待接收，避免卡片停在失败态。 */
    @Query(
        """
        UPDATE messages
        SET transferStatus = 'PENDING', errorMessage = NULL
        WHERE batchId = :batchId AND direction = 'INCOMING'
          AND transferStatus IN ('FAILED', 'PAUSED')
        """
    )
    suspend fun resetFailedIncomingBatchForRetry(batchId: String)
}
