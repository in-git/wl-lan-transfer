package com.example.network

import com.example.R

import com.example.AppStrings

import android.content.Context
import android.net.Uri
import android.util.Base64
import com.example.data.local.MessageDao
import com.example.data.local.MessageEntity
import com.example.data.local.PeerDao
import com.example.data.local.PeerEntity
import com.example.data.model.AccessEndedPayload
import com.example.data.model.AccessRequestCancelPayload
import com.example.data.model.AccessRequestPayload
import com.example.data.model.AccessRespondPayload
import com.example.data.model.AccessRevokePayload
import com.example.data.model.BatchActionPayload
import com.example.data.model.MessageActionPayload
import com.example.data.model.MessageDirection
import com.example.data.model.MessageType
import com.example.data.model.LanUploadMeta
import com.example.data.model.OutgoingBatch
import com.example.data.model.RemoteEntry
import com.example.data.model.RemoteListing
import com.example.data.model.TextMessagePayload
import com.example.data.model.TrustCancelPayload
import com.example.data.model.TrustRequestPayload
import com.example.data.model.TrustRespondPayload
import com.example.data.model.TrustRevokePayload
import com.example.data.model.TransferControlPayload
import com.example.data.model.TransferConstants
import com.example.data.model.TransferStatus
import com.example.data.prefs.UserProfile
import com.example.util.FileHelper
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import okio.BufferedSink
import java.io.File
import java.io.FileInputStream
import java.io.IOException
import java.net.URLEncoder
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit

/** 控制方保存的远程访问会话 */
data class RemoteAccessSession(
    val token: String,
    val roots: List<String>,
    val peerIp: String,
    val peerPort: Int,
)

/** 对方撤销授权或 token 失效 */
class RemoteAccessRevokedException : Exception(AppStrings.get(R.string.error_access_revoked))

class LanTransferClient(
    private val context: Context,
    private val peerDao: PeerDao,
    private val messageDao: MessageDao,
    private val profileProvider: () -> UserProfile,
    private val httpPortProvider: () -> Int = { TransferConstants.HTTP_SERVER_PORT },
) {
    private val json = Json {
        ignoreUnknownKeys = true
        encodeDefaults = true
    }

    private val client = OkHttpClient.Builder()
        .connectTimeout(10, TimeUnit.SECONDS)
        .writeTimeout(5, TimeUnit.MINUTES)
        .readTimeout(2, TimeUnit.MINUTES)
        .build()

    // 远程访问下载不限制读超时，避免大文件被截断
    private val downloadClient = client.newBuilder()
        .readTimeout(0, TimeUnit.MILLISECONDS)
        .build()

    private val remoteSessions = ConcurrentHashMap<String, RemoteAccessSession>()

    /** 正在重试的消息，避免重复点击并发上传同一条消息。 */
    private val resending = ConcurrentHashMap<String, Boolean>()

    /** 正在补发离线消息的设备，避免上线事件重复触发并发补发。 */
    private val flushingTexts = ConcurrentHashMap.newKeySet<String>()

    /** 用户主动暂停 / 取消的消息；上传线程检测到后立即中止当前请求。 */
    private val pausedTransfers = ConcurrentHashMap<String, Boolean>()
    private val cancelledTransfers = ConcurrentHashMap<String, Boolean>()

    fun pauseTransfer(messageId: String) {
        if (messageId.isNotBlank()) pausedTransfers[messageId] = true
    }

    fun resumeTransfer(messageId: String) {
        pausedTransfers.remove(messageId)
    }

    fun cancelTransfer(messageId: String) {
        if (messageId.isNotBlank()) {
            cancelledTransfers[messageId] = true
            pausedTransfers.remove(messageId)
        }
    }

    private fun transferInterruptedException(messageId: String): IOException =
        IOException(if (isCancelled(messageId)) "Transfer cancelled" else "Transfer paused")

    private fun ensureTransferActive(messageId: String) {
        if (isPaused(messageId) || isCancelled(messageId)) throw transferInterruptedException(messageId)
    }

    fun clearCancelled(messageId: String) {
        cancelledTransfers.remove(messageId)
    }

    private fun isPaused(messageId: String): Boolean = pausedTransfers.containsKey(messageId)

    private fun isCancelled(messageId: String): Boolean = cancelledTransfers.containsKey(messageId)

    suspend fun controlTransfer(
        peer: PeerEntity,
        messageId: String,
        action: String,
        paused: Boolean = true,
    ): Result<Unit> = withContext(Dispatchers.IO) {
        val path = when (action) {
            "pause", "cancel", "retry" -> "/api/upload/$action"
            else -> return@withContext Result.failure(IllegalArgumentException("Unknown transfer action"))
        }
        val payload = TransferControlPayload(
            id = messageId,
            from = profileProvider().deviceCode,
            paused = paused,
        )
        try {
            val body = json.encodeToString(TransferControlPayload.serializer(), payload)
                .toRequestBody("application/json; charset=utf-8".toMediaType())
            val request = Request.Builder()
                .url("http://${peer.ipAddress}:${peer.httpPort}$path")
                .post(body)
                .build()
            client.newCall(request).execute().use { response ->
                if (response.isSuccessful) Result.success(Unit)
                else Result.failure(IllegalStateException("HTTP ${response.code}"))
            }
        } catch (e: Exception) {
            Result.failure(e)
        }
    }

    suspend fun sendTextMessage(peer: PeerEntity, content: String): Result<Unit> = withContext(Dispatchers.IO) {
        val msgId = UUID.randomUUID().toString()
        val now = System.currentTimeMillis()
        val message = MessageEntity(
            messageId = msgId,
            peerDeviceCode = peer.deviceCode,
            direction = MessageDirection.OUTGOING.name,
            messageType = MessageType.TEXT.name,
            textContent = content,
            transferStatus = TransferStatus.SENDING.name,
            timestamp = now,
        )
        messageDao.upsertMessage(message)
        peerDao.updateLastMessage(peer.deviceCode, content.replace("\n", " ").take(60), now, false)
        deliverText(peer, message)
    }

    /** 把一条已落库的文本发到对端；失败标记为 PENDING，等对方上线后补发。 */
    private suspend fun deliverText(peer: PeerEntity, message: MessageEntity): Result<Unit> {
        val profile = profileProvider()
        val payload = TextMessagePayload(
            messageId = message.messageId,
            senderCode = profile.deviceCode,
            senderName = profile.nickname.ifBlank { "Android" },
            senderPlatform = "android",
            content = message.textContent,
            timestamp = message.timestamp,
            fromIp = NetworkUtils.getLocalIpv4Addresses().firstOrNull().orEmpty(),
        )
        return try {
            val body = json.encodeToString(TextMessagePayload.serializer(), payload)
                .toRequestBody("application/json; charset=utf-8".toMediaType())
            val request = Request.Builder()
                .url("http://${peer.ipAddress}:${peer.httpPort}/api/message")
                .post(body)
                .build()
            client.newCall(request).execute().use { response ->
                if (response.isSuccessful) {
                    messageDao.finishTransfer(
                        messageId = message.messageId,
                        status = TransferStatus.COMPLETED.name,
                        bytesTransferred = 0L,
                        completedChunks = 1,
                    )
                    Result.success(Unit)
                } else {
                    val detail = response.body?.string().orEmpty().trim()
                    val err = if (detail.isEmpty()) {
                        "HTTP ${response.code}"
                    } else {
                        "HTTP ${response.code}: ${detail.take(300)}"
                    }
                    messageDao.finishTransfer(
                        message.messageId,
                        TransferStatus.PENDING.name,
                        0L,
                        0,
                        errorMessage = AppStrings.get(R.string.status_transfer_interrupted),
                    )
                    Result.failure(IllegalStateException(err))
                }
            }
        } catch (e: Exception) {
            messageDao.finishTransfer(
                message.messageId,
                TransferStatus.PENDING.name,
                0L,
                0,
                errorMessage = AppStrings.get(R.string.status_transfer_interrupted),
            )
            Result.failure(e)
        }
    }

    /**
     * 对方上线后按发送顺序补发离线期间未送达的文本。
     * 复用原 messageId，接收端按 id 去重，补发不会重复显示。
     */
    suspend fun flushPendingTexts(peer: PeerEntity) = withContext(Dispatchers.IO) {
        if (!flushingTexts.add(peer.deviceCode)) return@withContext
        try {
            for (message in messageDao.getPendingTexts(peer.deviceCode)) {
                messageDao.finishTransfer(
                    message.messageId,
                    TransferStatus.SENDING.name,
                    0L,
                    0,
                    errorMessage = null,
                )
                if (deliverText(peer, message.copy(transferStatus = TransferStatus.SENDING.name)).isFailure) {
                    break
                }
            }
        } finally {
            flushingTexts.remove(peer.deviceCode)
        }
    }

    /**
     * 转发一条已有消息到目标设备：文本直接重发，文件复用本地副本再上传。
     */
    suspend fun forwardMessage(peer: PeerEntity, message: MessageEntity): Result<Unit> =
        withContext(Dispatchers.IO) {
            if (message.messageType == MessageType.TEXT.name) {
                return@withContext sendTextMessage(peer, message.textContent)
            }
            val uri = FileHelper.localFileUri(context, message.localPath)
                ?: return@withContext Result.failure(
                    IllegalStateException(AppStrings.get(R.string.error_file_not_found)),
                )
            sendUriFile(peer, uri)
        }

    /**
     * 撤回一条已发送的消息：通知对端删除对应消息，与桌面端 /api/message/remove 协议一致。
     */
    suspend fun recallMessage(peer: PeerEntity, messageId: String): Result<Unit> =
        withContext(Dispatchers.IO) {
            val profile = profileProvider()
            val payload = MessageActionPayload(
                id = messageId,
                from = profile.deviceCode,
                fromName = profile.nickname.ifBlank { "Android" },
                fromIp = NetworkUtils.getLocalIpv4Addresses().firstOrNull().orEmpty(),
                ts = System.currentTimeMillis(),
                platform = "android",
            )
            try {
                val body = json.encodeToString(MessageActionPayload.serializer(), payload)
                    .toRequestBody("application/json; charset=utf-8".toMediaType())
                val request = Request.Builder()
                    .url("http://${peer.ipAddress}:${peer.httpPort}/api/message/remove")
                    .post(body)
                    .build()
                client.newCall(request).execute().use { response ->
                    if (response.isSuccessful) {
                        Result.success(Unit)
                    } else {
                        Result.failure(IllegalStateException("HTTP ${response.code}"))
                    }
                }
            } catch (e: Exception) {
                Result.failure(e)
            }
        }

    /** 整批撤回：通知对端按 batchId 一次性删除，与桌面端 /api/message/remove-batch 对齐。 */
    suspend fun recallBatch(peer: PeerEntity, batchId: String): Result<Unit> =
        withContext(Dispatchers.IO) {
            if (batchId.isBlank()) {
                return@withContext Result.failure(IllegalArgumentException("batchId is blank"))
            }
            val profile = profileProvider()
            val payload = BatchActionPayload(
                batchId = batchId,
                from = profile.deviceCode,
                fromName = profile.nickname.ifBlank { "Android" },
                fromIp = NetworkUtils.getLocalIpv4Addresses().firstOrNull().orEmpty(),
                ts = System.currentTimeMillis(),
            )
            postBatchAction(peer, "/api/message/remove-batch", payload)
        }

    /** 批量控制：pause / cancel / retry，与桌面端 batch 控制路由对齐。 */
    suspend fun batchControl(
        peer: PeerEntity,
        batchId: String,
        action: String,
        paused: Boolean = true,
    ): Result<Unit> = withContext(Dispatchers.IO) {
        if (batchId.isBlank()) {
            return@withContext Result.failure(IllegalArgumentException("batchId is blank"))
        }
        val path = when (action) {
            "pause", "cancel", "retry" -> "/api/batch/$action"
            else -> return@withContext Result.failure(IllegalArgumentException("Unknown batch action"))
        }
        val profile = profileProvider()
        val payload = BatchActionPayload(
            batchId = batchId,
            from = profile.deviceCode,
            paused = paused,
        )
        postBatchAction(peer, path, payload)
    }

    private suspend fun postBatchAction(
        peer: PeerEntity,
        path: String,
        payload: BatchActionPayload,
    ): Result<Unit> = withContext(Dispatchers.IO) {
        try {
            val body = json.encodeToString(BatchActionPayload.serializer(), payload)
                .toRequestBody("application/json; charset=utf-8".toMediaType())
            val request = Request.Builder()
                .url("http://${peer.ipAddress}:${peer.httpPort}$path")
                .post(body)
                .build()
            client.newCall(request).execute().use { response ->
                if (response.isSuccessful) Result.success(Unit)
                else Result.failure(IllegalStateException("HTTP ${response.code}"))
            }
        } catch (e: Exception) {
            Result.failure(e)
        }
    }

    /** 发起绝对信任配对：把本机生成的 4 位验证码发给对方确认 */
    suspend fun sendTrustRequest(peer: PeerEntity, requestId: String, code: String): Result<Unit> =
        withContext(Dispatchers.IO) {
            val profile = profileProvider()
            val payload = TrustRequestPayload(
                requestId = requestId,
                code = code,
                from = profile.deviceCode,
                fromName = profile.nickname.ifBlank { "Android" },
                fromIp = NetworkUtils.getLocalIpv4Addresses().firstOrNull().orEmpty(),
                fromPort = httpPortProvider(),
                ts = System.currentTimeMillis(),
            )
            postTrustJson(
                "http://${peer.ipAddress}:${peer.httpPort}/api/trust/request",
                json.encodeToString(TrustRequestPayload.serializer(), payload),
            )
        }

    /** 被请求方确认/拒绝配对 */
    suspend fun sendTrustRespond(peer: PeerEntity, requestId: String, approved: Boolean): Result<Unit> =
        withContext(Dispatchers.IO) {
            val profile = profileProvider()
            val payload = TrustRespondPayload(
                requestId = requestId,
                approved = approved,
                from = profile.deviceCode,
                fromName = profile.nickname.ifBlank { "Android" },
                fromIp = NetworkUtils.getLocalIpv4Addresses().firstOrNull().orEmpty(),
                ts = System.currentTimeMillis(),
            )
            postTrustJson(
                "http://${peer.ipAddress}:${peer.httpPort}/api/trust/respond",
                json.encodeToString(TrustRespondPayload.serializer(), payload),
            )
        }

    /** 发起方取消配对 */
    suspend fun cancelTrustRequest(peer: PeerEntity, requestId: String): Result<Unit> =
        withContext(Dispatchers.IO) {
            val profile = profileProvider()
            val payload = TrustCancelPayload(
                requestId = requestId,
                from = profile.deviceCode,
            )
            postTrustJson(
                "http://${peer.ipAddress}:${peer.httpPort}/api/trust/cancel",
                json.encodeToString(TrustCancelPayload.serializer(), payload),
            )
        }

    /** 取消信任后同步通知对方，无需对方确认 */
    suspend fun revokeTrust(peer: PeerEntity): Result<Unit> =
        withContext(Dispatchers.IO) {
            val profile = profileProvider()
            val payload = TrustRevokePayload(
                from = profile.deviceCode,
                fromName = profile.nickname.ifBlank { "Android" },
                ts = System.currentTimeMillis(),
            )
            postTrustJson(
                "http://${peer.ipAddress}:${peer.httpPort}/api/trust/revoke",
                json.encodeToString(TrustRevokePayload.serializer(), payload),
            )
        }

    /** 发起远程文件访问申请，结果通过 /api/access/respond 回传 */
    suspend fun requestRemoteAccess(peer: PeerEntity, requestId: String): Result<Unit> =
        withContext(Dispatchers.IO) {
            val profile = profileProvider()
            val payload = AccessRequestPayload(
                requestId = requestId,
                from = profile.deviceCode,
                fromName = profile.nickname.ifBlank { "Android" },
                fromIp = NetworkUtils.getLocalIpv4Addresses().firstOrNull().orEmpty(),
                fromPort = httpPortProvider(),
                ts = System.currentTimeMillis(),
            )
            postTrustJson(
                "http://${peer.ipAddress}:${peer.httpPort}/api/access/request",
                json.encodeToString(AccessRequestPayload.serializer(), payload),
            )
        }

    /** 发起方取消尚未处理的访问申请 */
    suspend fun cancelRemoteAccessRequest(
        peerIp: String,
        peerPort: Int,
        requestId: String,
        from: String,
    ): Result<Unit> = withContext(Dispatchers.IO) {
        val payload = AccessRequestCancelPayload(requestId = requestId, from = from)
        postTrustJson(
            "http://$peerIp:$peerPort/api/access/request-cancel",
            json.encodeToString(AccessRequestCancelPayload.serializer(), payload),
        )
    }

    /** 共享方返回授权结果 */
    suspend fun sendAccessRespond(
        peerIp: String,
        peerPort: Int,
        payload: AccessRespondPayload,
    ): Result<Unit> = withContext(Dispatchers.IO) {
        postTrustJson(
            "http://$peerIp:$peerPort/api/access/respond",
            json.encodeToString(AccessRespondPayload.serializer(), payload),
        )
    }

    fun bindRemoteSession(peerDeviceCode: String, session: RemoteAccessSession) {
        remoteSessions[peerDeviceCode] = session
    }

    fun remoteSession(peerDeviceCode: String): RemoteAccessSession? = remoteSessions[peerDeviceCode]

    fun clearRemoteSession(peerDeviceCode: String) {
        remoteSessions.remove(peerDeviceCode)
    }

    fun clearAllRemoteSessions() {
        remoteSessions.clear()
    }

    /** 结束远程访问会话并通知共享方删除授权 */
    suspend fun revokeRemoteAccess(session: RemoteAccessSession, from: String): Result<Unit> =
        withContext(Dispatchers.IO) {
            val payload = AccessRevokePayload(from = from, token = session.token)
            postTrustJson(
                "http://${session.peerIp}:${session.peerPort}/api/access/revoke",
                json.encodeToString(AccessRevokePayload.serializer(), payload),
            )
        }

    /** 共享方主动断开，通知控制方关闭浏览会话 */
    suspend fun sendAccessEnded(
        peerIp: String,
        peerPort: Int,
        payload: AccessEndedPayload,
    ): Result<Unit> = withContext(Dispatchers.IO) {
        postTrustJson(
            "http://$peerIp:$peerPort/api/access/ended",
            json.encodeToString(AccessEndedPayload.serializer(), payload),
        )
    }

    suspend fun fetchRemoteListing(
        session: RemoteAccessSession,
        path: String,
    ): Result<RemoteListing> = withContext(Dispatchers.IO) {
        try {
            val url = "http://${session.peerIp}:${session.peerPort}/api/access/list".toHttpUrl()
                .newBuilder()
                .addQueryParameter("token", session.token)
                .addQueryParameter("path", path)
                .build()
            val request = Request.Builder().url(url).get().build()
            client.newCall(request).execute().use { response ->
                when {
                    response.code == 403 -> Result.failure(RemoteAccessRevokedException())
                    !response.isSuccessful -> Result.failure(
                        IllegalStateException(AppStrings.get(R.string.status_read_directory_failed)),
                    )
                    else -> {
                        val raw = response.body?.string().orEmpty()
                        Result.success(json.decodeFromString(RemoteListing.serializer(), raw))
                    }
                }
            }
        } catch (e: Exception) {
            Result.failure(e)
        }
    }

    suspend fun downloadRemoteFile(
        session: RemoteAccessSession,
        entry: RemoteEntry,
        onProgress: (downloaded: Long, total: Long) -> Unit,
        targetDir: File? = null,
    ): Result<File> = withContext(Dispatchers.IO) {
        try {
            val url = "http://${session.peerIp}:${session.peerPort}/api/access/download".toHttpUrl()
                .newBuilder()
                .addQueryParameter("token", session.token)
                .addQueryParameter("path", entry.path)
                .build()
            val request = Request.Builder().url(url).get().build()
            downloadClient.newCall(request).execute().use { response ->
                when {
                    response.code == 403 -> return@use Result.failure(RemoteAccessRevokedException())
                    !response.isSuccessful -> return@use Result.failure(
                        IllegalStateException(AppStrings.get(R.string.status_download_failed)),
                    )
                }
                val body = response.body ?: return@use Result.failure(
                    IllegalStateException(AppStrings.get(R.string.status_download_failed)),
                )
                val total = body.contentLength().takeIf { it > 0L } ?: entry.size
                val target = FileHelper.allocateUniqueFile(
                    targetDir ?: FileHelper.getAppDownloadsDir(context),
                    entry.name.ifBlank { "remote-file" },
                )
                body.byteStream().use { input ->
                    target.outputStream().use { output ->
                        val buffer = ByteArray(TransferConstants.IO_BUFFER_SIZE)
                        var downloaded = 0L
                        var lastTick = 0L
                        while (true) {
                            val read = input.read(buffer)
                            if (read == -1) break
                            output.write(buffer, 0, read)
                            downloaded += read
                            val now = System.currentTimeMillis()
                            if (now - lastTick >= 150L) {
                                lastTick = now
                                onProgress(downloaded, total)
                            }
                        }
                        output.flush()
                        onProgress(downloaded, total)
                    }
                }
                Result.success(target)
            }
        } catch (e: Exception) {
            Result.failure(e)
        }
    }

    /** 把本机文件直接写入远程访问授权的目录，不产生聊天消息 */
    suspend fun uploadAccessFile(
        session: RemoteAccessSession,
        targetPath: String,
        uri: Uri,
        fileName: String,
        fileSize: Long,
        mimeType: String,
        onProgress: (sent: Long, total: Long) -> Unit,
    ): Result<Unit> = withContext(Dispatchers.IO) {
        try {
            val url = "http://${session.peerIp}:${session.peerPort}/api/access/upload".toHttpUrl()
                .newBuilder()
                .addQueryParameter("token", session.token)
                .addQueryParameter("path", targetPath)
                .build()
            val body = object : RequestBody() {
                override fun contentType() = "application/octet-stream".toMediaType()
                override fun contentLength(): Long = fileSize

                override fun writeTo(sink: BufferedSink) {
                    val input = context.contentResolver.openInputStream(uri)
                        ?: throw IllegalStateException(AppStrings.get(R.string.status_cannot_read_source))
                    input.use { stream ->
                        val buffer = ByteArray(TransferConstants.IO_BUFFER_SIZE)
                        var sent = 0L
                        var lastTick = 0L
                        while (true) {
                            val read = stream.read(buffer)
                            if (read == -1) break
                            sink.write(buffer, 0, read)
                            sent += read
                            val now = System.currentTimeMillis()
                            if (now - lastTick >= 150L || sent >= fileSize) {
                                lastTick = now
                                onProgress(sent, fileSize)
                            }
                        }
                        sink.flush()
                    }
                }
            }
            val request = Request.Builder()
                .url(url)
                .header("X-File-Name", encodeHeader(fileName))
                .header("X-File-Size", fileSize.toString())
                .header("X-Mime-Type", encodeHeader(mimeType))
                .post(body)
                .build()
            client.newCall(request).execute().use { response ->
                when {
                    response.code == 403 -> Result.failure(RemoteAccessRevokedException())
                    !response.isSuccessful -> Result.failure(
                        IllegalStateException("HTTP ${response.code}"),
                    )
                    else -> {
                        onProgress(fileSize, fileSize)
                        Result.success(Unit)
                    }
                }
            }
        } catch (e: Exception) {
            Result.failure(e)
        }
    }

    private fun postTrustJson(url: String, bodyJson: String): Result<Unit> = try {
        val body = bodyJson.toRequestBody("application/json; charset=utf-8".toMediaType())
        val request = Request.Builder().url(url).post(body).build()
        client.newCall(request).execute().use { response ->
            if (response.isSuccessful) {
                Result.success(Unit)
            } else {
                Result.failure(IllegalStateException("HTTP ${response.code}"))
            }
        }
    } catch (e: Exception) {
        Result.failure(e)
    }

    suspend fun sendUriFile(
        peer: PeerEntity,
        uri: Uri,
        overrideLocalPath: String? = null,
        batch: OutgoingBatch? = null,
    ): Result<Unit> = withContext(Dispatchers.IO) {
            val meta = FileHelper.queryUriMeta(context.contentResolver, uri)
            val isImage = FileHelper.isImageMimeOrExt(meta.mimeType, meta.displayName)
            val isVideo = FileHelper.isVideoMimeOrExt(meta.mimeType, meta.displayName)
            val msgId = UUID.randomUUID().toString()
            val now = System.currentTimeMillis()

            // Determine exact size (if ContentResolver couldn't report it, copy to cache first)
            var resolvedSize = meta.sizeBytes
            var workingFile: File? = overrideLocalPath?.let { File(it) }?.takeIf { it.exists() }
            if (resolvedSize <= 0L && workingFile == null) {
                val tempCopy = File(context.cacheDir, "outgoing_${msgId}_${meta.displayName}")
                context.contentResolver.openInputStream(uri)?.use { input ->
                    tempCopy.outputStream().use { output ->
                        input.copyTo(output, TransferConstants.IO_BUFFER_SIZE)
                    }
                }
                if (tempCopy.exists()) {
                    workingFile = tempCopy
                    resolvedSize = tempCopy.length()
                }
            } else if (workingFile != null && resolvedSize <= 0L) {
                resolvedSize = workingFile.length()
            }

            val isChunked = resolvedSize > TransferConstants.WHOLE_UPLOAD_THRESHOLD_BYTES
            val totalChunks = if (isChunked) {
                ((resolvedSize + TransferConstants.CHUNK_SIZE_BYTES - 1L) / TransferConstants.CHUNK_SIZE_BYTES).toInt()
            } else {
                1
            }

            val message = MessageEntity(
                messageId = msgId,
                peerDeviceCode = peer.deviceCode,
                direction = MessageDirection.OUTGOING.name,
                messageType = when {
                    isImage -> MessageType.IMAGE.name
                    isVideo -> MessageType.VIDEO.name
                    else -> MessageType.FILE.name
                },
                fileName = meta.displayName,
                fileSizeBytes = resolvedSize,
                bytesTransferred = 0L,
                mimeType = meta.mimeType,
                localPath = workingFile?.absolutePath ?: uri.toString(),
                transferStatus = TransferStatus.SENDING.name,
                chunkCount = totalChunks,
                completedChunks = 0,
                timestamp = now,
                batchId = batch?.batchId.orEmpty(),
                batchName = batch?.batchName.orEmpty(),
                batchTotal = batch?.batchTotal ?: 0,
                relPath = batch?.relPath.orEmpty(),
            )
            messageDao.upsertMessage(message)

            val preview = when {
                isImage -> AppStrings.get(R.string.preview_image, meta.displayName)
                isVideo -> AppStrings.get(R.string.preview_video, meta.displayName)
                else -> AppStrings.get(R.string.preview_file, meta.displayName)
            }
            peerDao.updateLastMessage(peer.deviceCode, preview, now, false)

            return@withContext try {
                if (!isChunked) {
                    uploadWholeFile(
                        peer = peer,
                        messageId = msgId,
                        fileName = meta.displayName,
                        fileSize = resolvedSize,
                        mimeType = meta.mimeType,
                        uri = uri,
                        localFile = workingFile,
                        batch = batch,
                    )
                } else {
                    uploadChunkedFile(
                        peer = peer,
                        messageId = msgId,
                        fileName = meta.displayName,
                        fileSize = resolvedSize,
                        totalChunks = totalChunks,
                        mimeType = meta.mimeType,
                        uri = uri,
                        localFile = workingFile,
                        batch = batch,
                    )
                }
            } catch (e: Exception) {
                val current = runCatching { messageDao.getMessage(msgId) }.getOrNull()
                val paused = isPaused(msgId)
                messageDao.finishTransfer(
                    messageId = msgId,
                    status = TransferStatus.PAUSED.name,
                    bytesTransferred = current?.bytesTransferred ?: 0L,
                    completedChunks = current?.completedChunks ?: 0,
                    errorMessage = AppStrings.get(
                        if (paused) R.string.status_transfer_paused else R.string.status_transfer_interrupted,
                    ),
                )
                Result.failure(e)
            } finally {
                pausedTransfers.remove(msgId)
                cancelledTransfers.remove(msgId)
            }
        }

    /**
     * 重试一条中断的出站文件消息：沿用原 messageId，
     * 接收端可复用 cache/chunk_tmp 下已完整落盘的分片。
     */
    suspend fun resendFile(peer: PeerEntity, message: MessageEntity): Result<Unit> =
        withContext(Dispatchers.IO) {
            if (resending.putIfAbsent(message.messageId, true) != null) {
                return@withContext Result.failure(IllegalStateException("Transfer already running"))
            }
            pausedTransfers.remove(message.messageId)
            clearCancelled(message.messageId)
            try {
                val localPath = message.localPath
                val localFile = if (localPath.startsWith("content://")) {
                    null
                } else {
                    File(localPath).takeIf { it.isFile }
                }
                val missingSource = localFile == null && !localPath.startsWith("content://")
                val fileSize = localFile?.length()?.takeIf { it > 0L } ?: message.fileSizeBytes
                if (missingSource || fileSize <= 0L) {
                    val error = AppStrings.get(R.string.status_cannot_read_source)
                    messageDao.finishTransfer(
                        messageId = message.messageId,
                        status = TransferStatus.PAUSED.name,
                        bytesTransferred = message.bytesTransferred,
                        completedChunks = message.completedChunks,
                        errorMessage = error,
                    )
                    return@withContext Result.failure(IllegalStateException(error))
                }

                val sourceUri = localFile?.let { Uri.fromFile(it) } ?: Uri.parse(localPath)
                val fileName = message.fileName.ifBlank { "file" }
                val mimeType = message.mimeType.ifBlank { FileHelper.guessMimeType(fileName) }
                val batch = message.batchId.takeIf { it.isNotBlank() }?.let {
                    OutgoingBatch(
                        batchId = it,
                        batchName = message.batchName,
                        batchTotal = message.batchTotal,
                        relPath = message.relPath,
                    )
                }
                val chunked = fileSize > TransferConstants.WHOLE_UPLOAD_THRESHOLD_BYTES
                val totalChunks = if (chunked) {
                    ((fileSize + TransferConstants.CHUNK_SIZE_BYTES - 1L) / TransferConstants.CHUNK_SIZE_BYTES).toInt()
                } else {
                    1
                }
                val startChunk = if (chunked && localFile != null) {
                    // content:// 源不保证可定位，只能从头重发，避免把错误分片写给接收端。
                    message.completedChunks.coerceIn(0, (totalChunks - 1).coerceAtLeast(0))
                } else {
                    0
                }

                messageDao.finishTransfer(
                    messageId = message.messageId,
                    status = TransferStatus.SENDING.name,
                    bytesTransferred = startChunk.toLong() * TransferConstants.CHUNK_SIZE_BYTES,
                    completedChunks = startChunk,
                    errorMessage = null,
                )

                try {
                    if (chunked) {
                        var result = uploadChunkedFile(
                            peer = peer,
                            messageId = message.messageId,
                            fileName = fileName,
                            fileSize = fileSize,
                            totalChunks = totalChunks,
                            mimeType = mimeType,
                            uri = sourceUri,
                            localFile = localFile,
                            startChunk = startChunk,
                            batch = batch,
                        )
                        // 续传位置与接收端分片不一致时，回退到从头重发一次。
                        if (result.isFailure && startChunk > 0 && !isPaused(message.messageId)) {
                            messageDao.finishTransfer(
                                messageId = message.messageId,
                                status = TransferStatus.SENDING.name,
                                bytesTransferred = 0L,
                                completedChunks = 0,
                                errorMessage = null,
                            )
                            result = uploadChunkedFile(
                                peer = peer,
                                messageId = message.messageId,
                                fileName = fileName,
                                fileSize = fileSize,
                                totalChunks = totalChunks,
                                mimeType = mimeType,
                                uri = sourceUri,
                                localFile = localFile,
                                startChunk = 0,
                                batch = batch,
                            )
                        }
                        result
                    } else {
                        uploadWholeFile(
                            peer = peer,
                            messageId = message.messageId,
                            fileName = fileName,
                            fileSize = fileSize,
                            mimeType = mimeType,
                            uri = sourceUri,
                            localFile = localFile,
                            batch = batch,
                        )
                    }
                } catch (e: Exception) {
                    val current = runCatching { messageDao.getMessage(message.messageId) }.getOrNull()
                    val paused = isPaused(message.messageId)
                    messageDao.finishTransfer(
                        messageId = message.messageId,
                        status = TransferStatus.PAUSED.name,
                        bytesTransferred = current?.bytesTransferred ?: 0L,
                        completedChunks = current?.completedChunks ?: 0,
                        errorMessage = AppStrings.get(
                            if (paused) R.string.status_transfer_paused else R.string.status_transfer_interrupted,
                        ),
                    )
                    Result.failure(e)
                }
            } finally {
                resending.remove(message.messageId)
                pausedTransfers.remove(message.messageId)
                cancelledTransfers.remove(message.messageId)
            }
        }

    private suspend fun uploadWholeFile(
        peer: PeerEntity,
        messageId: String,
        fileName: String,
        fileSize: Long,
        mimeType: String,
        uri: Uri,
        localFile: File?,
        batch: OutgoingBatch? = null,
    ): Result<Unit> {
        val profile = profileProvider()
        val mediaType = "application/octet-stream".toMediaType()
        var lastTick = 0L
        val ts = System.currentTimeMillis()
        val lanMeta = LanUploadMeta(
            id = messageId,
            fileName = fileName,
            size = fileSize,
            from = profile.deviceCode,
            fromName = profile.nickname.ifBlank { "Android" },
            ts = ts,
            batchId = batch?.batchId?.takeIf { it.isNotBlank() },
            batchName = batch?.batchName?.takeIf { it.isNotBlank() },
            batchTotal = batch?.batchTotal?.takeIf { it > 0 },
            relPath = batch?.relPath?.takeIf { it.isNotBlank() },
        )
        val metaHeader = Base64.encodeToString(
            json.encodeToString(LanUploadMeta.serializer(), lanMeta).toByteArray(Charsets.UTF_8),
            Base64.NO_WRAP,
        )

        val requestBody = object : RequestBody() {
            override fun contentType() = mediaType
            override fun contentLength(): Long = fileSize

            override fun writeTo(sink: BufferedSink) {
                val stream = localFile?.let { FileInputStream(it) }
                    ?: context.contentResolver.openInputStream(uri)
                    ?: throw IllegalStateException(AppStrings.get(R.string.status_cannot_read_source))

                stream.use { input ->
                    val buf = ByteArray(TransferConstants.IO_BUFFER_SIZE)
                    var sent = 0L
                    while (true) {
                        ensureTransferActive(messageId)
                        val read = input.read(buf)
                        if (read == -1) break
                        sink.write(buf, 0, read)
                        sent += read
                        val tick = System.currentTimeMillis()
                        if (tick - lastTick >= 150L || sent >= fileSize) {
                            lastTick = tick
                            kotlinx.coroutines.runBlocking {
                                messageDao.updateTransferProgress(
                                    messageId = messageId,
                                    bytesTransferred = sent,
                                    status = TransferStatus.SENDING.name,
                                    completedChunks = 0,
                                )
                            }
                        }
                    }
                    sink.flush()
                }
            }
        }

        val request = Request.Builder()
            .url("http://${peer.ipAddress}:${peer.httpPort}/api/upload")
            .header("X-File-Id", messageId)
            .header("X-Message-Id", messageId)
            .header("X-File-Name", encodeHeader(fileName))
            .header("X-File-Size", fileSize.toString())
            .header("X-Mime-Type", encodeHeader(mimeType))
            .header("X-Sender-Code", encodeHeader(profile.deviceCode))
            .header("X-Sender-Name", encodeHeader(profile.nickname.ifBlank { "Android" }))
            .header("X-Sender-Platform", "android")
            .header("X-Timestamp", ts.toString())
            // PC 的 parse_meta 优先解析 x-lan-meta；明文批次头作为兜底
            .header("x-lan-meta", metaHeader)
            .header("X-Batch-Id", batch?.batchId.orEmpty())
            .header("X-Batch-Name", encodeHeader(batch?.batchName.orEmpty()))
            .header("X-Batch-Total", (batch?.batchTotal ?: 0).toString())
            .header("X-Rel-Path", encodeHeader(batch?.relPath.orEmpty()))
            .post(requestBody)
            .build()

        return client.newCall(request).execute().use { response ->
            if (response.isSuccessful) {
                messageDao.finishTransfer(
                    messageId = messageId,
                    status = TransferStatus.COMPLETED.name,
                    bytesTransferred = fileSize,
                    completedChunks = 1,
                )
                Result.success(Unit)
            } else {
                val err = "HTTP ${response.code}"
                val sent = runCatching { messageDao.getMessage(messageId)?.bytesTransferred ?: 0L }.getOrDefault(0L)
                messageDao.finishTransfer(messageId, TransferStatus.PAUSED.name, sent, 0, errorMessage = AppStrings.get(R.string.status_transfer_interrupted))
                Result.failure(IllegalStateException(err))
            }
        }
    }

    private suspend fun uploadChunkedFile(
        peer: PeerEntity,
        messageId: String,
        fileName: String,
        fileSize: Long,
        totalChunks: Int,
        mimeType: String,
        uri: Uri,
        localFile: File?,
        startChunk: Int = 0,
        batch: OutgoingBatch? = null,
    ): Result<Unit> {
        val profile = profileProvider()
        val fileId = messageId
        val chunkSize = TransferConstants.CHUNK_SIZE_BYTES
        val mediaType = "application/octet-stream".toMediaType()
        val ts = System.currentTimeMillis()
        val lanMeta = LanUploadMeta(
            id = messageId,
            fileName = fileName,
            size = fileSize,
            from = profile.deviceCode,
            fromName = profile.nickname.ifBlank { "Android" },
            ts = ts,
            batchId = batch?.batchId?.takeIf { it.isNotBlank() },
            batchName = batch?.batchName?.takeIf { it.isNotBlank() },
            batchTotal = batch?.batchTotal?.takeIf { it > 0 },
            relPath = batch?.relPath?.takeIf { it.isNotBlank() },
        )
        val metaHeader = Base64.encodeToString(
            json.encodeToString(LanUploadMeta.serializer(), lanMeta).toByteArray(Charsets.UTF_8),
            Base64.NO_WRAP,
        )

        // Ensure we have a seekable source or sequential stream
        val pfd = if (localFile == null) context.contentResolver.openFileDescriptor(uri, "r") else null
        val fis = localFile?.let { FileInputStream(it) } ?: pfd?.let { FileInputStream(it.fileDescriptor) }
        val sequentialStream = if (fis == null) context.contentResolver.openInputStream(uri) else null

        try {
            var totalSentBeforeChunk = startChunk.toLong() * chunkSize
            for (chunkIndex in startChunk until totalChunks) {
                ensureTransferActive(messageId)
                val offset = chunkIndex.toLong() * chunkSize
                val currentChunkLen = minOf(chunkSize, fileSize - offset)

                // Read current chunk into an 8MB max buffer only if sequential non-seekable; if seekable, stream directly via FileChannel!
                val fallbackBytes: ByteArray? = if (fis == null && sequentialStream != null) {
                    val arr = ByteArray(currentChunkLen.toInt())
                    var readTotal = 0
                    while (readTotal < arr.size) {
                        ensureTransferActive(messageId)
                        val r = sequentialStream.read(arr, readTotal, arr.size - readTotal)
                        if (r == -1) break
                        readTotal += r
                    }
                    if (readTotal == arr.size) arr else arr.copyOf(readTotal)
                } else {
                    null
                }

                var attempt = 0
                var chunkOk = false
                var lastErr: Exception? = null

                while (attempt < 3 && !chunkOk) {
                    ensureTransferActive(messageId)
                    attempt++
                    try {
                        var lastTick = 0L
                        val body = object : RequestBody() {
                            override fun contentType() = mediaType
                            override fun contentLength(): Long = fallbackBytes?.size?.toLong() ?: currentChunkLen

                            override fun writeTo(sink: BufferedSink) {
                                if (fallbackBytes != null) {
                                    var pos = 0
                                    while (pos < fallbackBytes.size) {
                                        ensureTransferActive(messageId)
                                        val step = minOf(TransferConstants.IO_BUFFER_SIZE, fallbackBytes.size - pos)
                                        sink.write(fallbackBytes, pos, step)
                                        pos += step
                                        val tick = System.currentTimeMillis()
                                        if (tick - lastTick >= 150L || pos == fallbackBytes.size) {
                                            lastTick = tick
                                            kotlinx.coroutines.runBlocking {
                                                messageDao.updateTransferProgress(
                                                    messageId = messageId,
                                                    bytesTransferred = totalSentBeforeChunk + pos,
                                                    status = TransferStatus.SENDING.name,
                                                    completedChunks = chunkIndex,
                                                )
                                            }
                                        }
                                    }
                                } else if (fis != null) {
                                    val channel = fis.channel
                                    channel.position(offset)
                                    val buf = ByteArray(TransferConstants.IO_BUFFER_SIZE)
                                    val bb = java.nio.ByteBuffer.wrap(buf)
                                    var chunkSent = 0L
                                    while (chunkSent < currentChunkLen) {
                                        ensureTransferActive(messageId)
                                        bb.clear()
                                        val maxToRead = minOf(buf.size.toLong(), currentChunkLen - chunkSent).toInt()
                                        bb.limit(maxToRead)
                                        val read = channel.read(bb)
                                        if (read <= 0) break
                                        sink.write(buf, 0, read)
                                        chunkSent += read
                                        val tick = System.currentTimeMillis()
                                        if (tick - lastTick >= 150L || chunkSent >= currentChunkLen) {
                                            lastTick = tick
                                            kotlinx.coroutines.runBlocking {
                                                messageDao.updateTransferProgress(
                                                    messageId = messageId,
                                                    bytesTransferred = totalSentBeforeChunk + chunkSent,
                                                    status = TransferStatus.SENDING.name,
                                                    completedChunks = chunkIndex,
                                                )
                                            }
                                        }
                                    }
                                }
                                sink.flush()
                            }
                        }

                        val request = Request.Builder()
                            .url("http://${peer.ipAddress}:${peer.httpPort}/api/upload/chunk")
                            .header("X-File-Id", fileId)
                            .header("X-Message-Id", messageId)
                            .header("X-File-Name", encodeHeader(fileName))
                            .header("X-Total-Size", fileSize.toString())
                            .header("X-Chunk-Index", chunkIndex.toString())
                            .header("X-Total-Chunks", totalChunks.toString())
                            .header("X-Chunk-Size", currentChunkLen.toString())
                            .header("X-Mime-Type", encodeHeader(mimeType))
                            .header("X-Sender-Code", encodeHeader(profile.deviceCode))
                            .header("X-Sender-Name", encodeHeader(profile.nickname.ifBlank { "Android" }))
                            .header("X-Sender-Platform", "android")
                            .header("X-Timestamp", ts.toString())
                            // 首片建会话时 PC 用 parse_meta 读取，补 x-lan-meta 保留 batch/relPath
                            .header("x-lan-meta", metaHeader)
                            .header("X-Batch-Id", batch?.batchId.orEmpty())
                            .header("X-Batch-Name", encodeHeader(batch?.batchName.orEmpty()))
                            .header("X-Batch-Total", (batch?.batchTotal ?: 0).toString())
                            .header("X-Rel-Path", encodeHeader(batch?.relPath.orEmpty()))
                            .post(body)
                            .build()

                        client.newCall(request).execute().use { resp ->
                            if (resp.isSuccessful) {
                                chunkOk = true
                            } else {
                                lastErr = IllegalStateException(AppStrings.get(R.string.error_chunk_failed_http, chunkIndex + 1, resp.code))
                            }
                        }
                    } catch (e: Exception) {
                        if (isPaused(messageId)) throw e
                        lastErr = e
                    }
                }

                if (!chunkOk) {
                    messageDao.finishTransfer(
                        messageId = messageId,
                        status = TransferStatus.PAUSED.name,
                        bytesTransferred = totalSentBeforeChunk,
                        completedChunks = chunkIndex,
                        errorMessage = AppStrings.get(R.string.status_transfer_interrupted),
                    )
                    return Result.failure(lastErr ?: IllegalStateException(AppStrings.get(R.string.status_chunk_send_failed)))
                }

                totalSentBeforeChunk += currentChunkLen
                messageDao.updateTransferProgress(
                    messageId = messageId,
                    bytesTransferred = totalSentBeforeChunk,
                    status = TransferStatus.SENDING.name,
                    completedChunks = chunkIndex + 1,
                )
            }

            ensureTransferActive(messageId)

            messageDao.finishTransfer(
                messageId = messageId,
                status = TransferStatus.COMPLETED.name,
                bytesTransferred = fileSize,
                completedChunks = totalChunks,
            )
            return Result.success(Unit)
        } finally {
            try { fis?.close() } catch (_: Exception) {}
            try { pfd?.close() } catch (_: Exception) {}
            try { sequentialStream?.close() } catch (_: Exception) {}
        }
    }

    private fun encodeHeader(value: String): String {
        return try {
            URLEncoder.encode(value, "UTF-8").replace("+", "%20")
        } catch (_: Exception) {
            value
        }
    }
}
