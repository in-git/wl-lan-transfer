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
import com.example.data.model.ApiAckResponse
import com.example.data.model.AccessEndedPayload
import com.example.data.model.AccessRequestCancelPayload
import com.example.data.model.AccessRequestPayload
import com.example.data.model.AccessRespondPayload
import com.example.data.model.AccessRevokePayload
import com.example.data.model.DesktopTextPayload
import com.example.data.model.MessageActionPayload
import com.example.data.model.MessageDirection
import com.example.data.model.MessageType
import com.example.data.model.PeerInfoResponse
import com.example.data.model.RemoteListing
import com.example.data.model.TextMessagePayload
import com.example.data.model.TransferConstants
import com.example.data.model.TransferStatus
import com.example.data.model.TrustCancelPayload
import com.example.data.model.TrustRequestPayload
import com.example.data.model.TrustRespondPayload
import com.example.data.model.TrustRevokePayload
import com.example.data.prefs.UserProfile
import com.example.util.AccessEntryNotFoundException
import com.example.util.AccessPathDeniedException
import com.example.util.AccessRootsHelper
import com.example.util.AccessWriteResult
import com.example.util.FileHelper
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import java.io.BufferedInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.InputStream
import java.io.OutputStream
import java.net.InetSocketAddress
import java.net.ServerSocket
import java.net.Socket
import java.net.URLDecoder
import java.security.MessageDigest
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

/** 远程访问授权信息：token 对应的对端设备与授权目录 */
data class AccessGrantInfo(
    val peerDeviceCode: String,
    val roots: List<String>,
)

class LanHttpServer(
    private val context: Context,
    private val peerDao: PeerDao,
    private val messageDao: MessageDao,
    private val profileProvider: () -> UserProfile,
    private val activeChatPeerProvider: () -> String?,
    private val onIncomingAlert: (peer: PeerEntity, preview: String) -> Unit,
    private val onPeerRecall: (peerDeviceCode: String, text: String) -> Unit = { _, _ -> },
    private val onOutgoingTransferControl: (String, String, Boolean) -> Unit = { _, _, _ -> },
    private val onTrustRequest: suspend (TrustRequestPayload, String) -> Unit = { _, _ -> },
    private val onTrustRespond: suspend (TrustRespondPayload) -> Unit = {},
    private val onTrustCancel: suspend (TrustCancelPayload) -> Unit = {},
    private val onTrustRevoke: suspend (TrustRevokePayload) -> Unit = {},
    private val onAccessRespond: suspend (AccessRespondPayload) -> Unit = {},
    private val onAccessRequest: suspend (AccessRequestPayload, String) -> Unit = { _, _ -> },
    private val onAccessRequestCancel: suspend (AccessRequestCancelPayload) -> Unit = {},
    private val onAccessRevoke: suspend (AccessRevokePayload) -> Unit = {},
    private val onAccessEnded: suspend (AccessEndedPayload) -> Unit = {},
    private val onAccessUploadCompleted: suspend (
        token: String,
        peerDeviceCode: String,
        result: AccessWriteResult,
    ) -> Unit = { _, _, _ -> },
    private val accessGrantProvider: (String) -> AccessGrantInfo? = { null },
) {
    private val json = Json {
        ignoreUnknownKeys = true
        encodeDefaults = true
    }

    private data class IncomingBatch(
        val batchId: String = "",
        val batchName: String = "",
        val batchTotal: Int = 0,
        val relPath: String = "",
    )

    private data class ChunkSession(
        val messageId: String,
        val peerCode: String,
        val fileName: String,
        val totalSize: Long,
        val totalChunks: Int,
        val mimeType: String,
        val tempDir: File,
        val batchId: String = "",
        val batchName: String = "",
        val batchTotal: Int = 0,
        val relPath: String = "",
        val mutex: Mutex = Mutex(),
        val receivedChunks: MutableSet<Int> = mutableSetOf(),
        val chunkSizes: ConcurrentHashMap<Int, Long> = ConcurrentHashMap(),
        @Volatile var lastChunkAt: Long = System.currentTimeMillis(),
        @Volatile var interrupted: Boolean = false,
        /** 对端通过 WebSocket 通知的发送方暂停，与本地中断分开，避免被在途分片自动恢复。 */
        @Volatile var senderPaused: Boolean = false,
        @Volatile var cancelled: Boolean = false,
    )

    private val chunkSessions = ConcurrentHashMap<String, ChunkSession>()
    private val cancelledUploads = ConcurrentHashMap<String, Boolean>()

    fun setReceivePaused(messageId: String, paused: Boolean) {
        chunkSessions[messageId]?.interrupted = paused
    }

    fun cancelTransfer(messageId: String) {
        cancelledUploads[messageId] = true
        chunkSessions[messageId]?.cancelled = true
    }

    fun isTransferCancelled(messageId: String): Boolean =
        cancelledUploads[messageId] == true || chunkSessions[messageId]?.cancelled == true

    fun clearTransferCancelled(messageId: String) {
        cancelledUploads.remove(messageId)
    }

    /** 清空断点续传会话；会先把仍在接收的任务标记为中断。 */
    fun clearChunkSessions() {
        chunkSessions.values.forEach { markChunkSessionInterrupted(it) }
        chunkSessions.clear()
        cancelledUploads.clear()
    }

    private var serverSocket: ServerSocket? = null
    private var acceptJob: Job? = null
    private var watchdogJob: Job? = null
    private var serverScope: CoroutineScope? = null
    @Volatile
    var boundPort: Int = TransferConstants.HTTP_SERVER_PORT
        private set

    fun start(scope: CoroutineScope): Int {
        stop()
        val socket = bindAvailableSocket() ?: return TransferConstants.HTTP_SERVER_PORT
        serverSocket = socket
        boundPort = socket.localPort
        serverScope = scope
        watchdogJob = scope.launch(Dispatchers.IO) {
            while (isActive) {
                delay(5_000L)
                val now = System.currentTimeMillis()
                chunkSessions.values.forEach { session ->
                    if (!session.interrupted && !session.senderPaused && now - session.lastChunkAt > 15_000L) {
                        markChunkSessionInterrupted(session)
                    }
                }
            }
        }

        acceptJob = scope.launch(Dispatchers.IO) {
            while (isActive && !socket.isClosed) {
                try {
                    val client = socket.accept()
                    launch(Dispatchers.IO) {
                        handleClient(client)
                    }
                } catch (_: Exception) {
                    if (socket.isClosed) break
                }
            }
        }
        return boundPort
    }

    fun stop() {
        acceptJob?.cancel()
        acceptJob = null
        watchdogJob?.cancel()
        watchdogJob = null
        chunkSessions.values.forEach { markChunkSessionInterrupted(it) }
        try {
            serverSocket?.close()
        } catch (_: Exception) {
        }
        serverSocket = null
        serverScope = null
    }

    private fun markChunkSessionInterrupted(session: ChunkSession) {
        if (session.interrupted) return
        session.interrupted = true
        serverScope?.launch(Dispatchers.IO) {
            val received = session.chunkSizes.values.sum()
            messageDao.finishTransfer(
                messageId = session.messageId,
                status = TransferStatus.PAUSED.name,
                bytesTransferred = received,
                completedChunks = session.receivedChunks.size,
                errorMessage = AppStrings.get(R.string.status_transfer_interrupted),
            )
        }
    }

    private fun bindAvailableSocket(): ServerSocket? {
        for (port in TransferConstants.HTTP_SERVER_PORT..(TransferConstants.HTTP_SERVER_PORT + 10)) {
            try {
                return ServerSocket().apply {
                    reuseAddress = true
                    bind(InetSocketAddress(port))
                }
            } catch (_: Exception) {
            }
        }
        return try {
            ServerSocket(0)
        } catch (_: Exception) {
            null
        }
    }

    private suspend fun handleClient(socket: Socket) {
        socket.use { sock ->
            sock.soTimeout = 60_000
            val input = BufferedInputStream(sock.getInputStream(), TransferConstants.IO_BUFFER_SIZE)
            val output = sock.getOutputStream()
            val remoteIp = sock.inetAddress?.hostAddress ?: "0.0.0.0"

            val headerBlock = readHeaderBlock(input) ?: return
            val lines = headerBlock.split("\r\n")
            if (lines.isEmpty()) return

            val requestParts = lines[0].split(" ")
            if (requestParts.size < 2) {
                sendJson(output, 400, ApiAckResponse(false, "Bad request"))
                return
            }
            val method = requestParts[0].uppercase()
            val rawPath = requestParts[1]
            val path = rawPath.substringBefore("?")
            val query = parseQuery(rawPath)

            val headers = HashMap<String, String>()
            for (i in 1 until lines.size) {
                val idx = lines[i].indexOf(':')
                if (idx > 0) {
                    val key = lines[i].substring(0, idx).trim().lowercase()
                    val value = lines[i].substring(idx + 1).trim()
                    headers[key] = value
                }
            }

            if (headers["expect"]?.equals("100-continue", ignoreCase = true) == true) {
                output.write("HTTP/1.1 100 Continue\r\n\r\n".toByteArray(Charsets.US_ASCII))
                output.flush()
            }

            when {
                method == "GET" && path == "/api/socket" &&
                    headers["upgrade"]?.equals("websocket", ignoreCase = true) == true -> {
                    sock.soTimeout = 0
                    handleWebSocket(input, output, headers)
                }

                method == "GET" && path == "/api/info" -> {
                    val profile = profileProvider()
                    val resp = PeerInfoResponse(
                        deviceCode = profile.deviceCode,
                        nickname = profile.nickname.ifBlank { AppStrings.get(R.string.label_android_device) },
                        platform = "android",
                        port = boundPort,
                    )
                    sendJsonRaw(output, 200, json.encodeToString(PeerInfoResponse.serializer(), resp))
                }

                method == "POST" && path == "/api/message" -> {
                    handleIncomingMessage(input, output, headers, remoteIp)
                }

                method == "POST" && path == "/api/message/remove" -> {
                    handleMessageRemove(input, output, headers, remoteIp)
                }

                method == "POST" && path == "/api/message/remove-batch" -> {
                    handleMessageRemoveBatch(input, output, headers)
                }

                method == "POST" && path == "/api/upload" -> {
                    handleIncomingWholeUpload(input, output, headers, remoteIp)
                }

                method == "POST" && path == "/api/upload/chunk" -> {
                    handleIncomingChunkUpload(input, output, headers, remoteIp)
                }

                method == "POST" && (path == "/api/upload/cancel" ||
                    path == "/api/upload/pause" || path == "/api/upload/retry") -> {
                    handleTransferControl(input, output, headers, path)
                }

                method == "POST" && (path == "/api/batch/pause" ||
                    path == "/api/batch/cancel" || path == "/api/batch/retry") -> {
                    handleBatchControl(input, output, headers, path)
                }

                method == "POST" && path == "/api/batch/retrying" -> {
                    handleBatchRetrying(input, output, headers)
                }

                method == "POST" && path == "/api/upload/init" -> {
                    handleUploadInit(input, output, headers, remoteIp)
                }

                method == "POST" && path == "/api/upload/complete" -> {
                    handleUploadComplete(input, output, headers)
                }

                method == "POST" && path == "/api/upload/abort" -> {
                    discardRequestBody(input, headers)
                    val uploadId = decodeHeader(headers["x-lan-upload-id"] ?: headers["x-file-id"])
                    if (uploadId.isNotBlank() && headers["x-lan-reason"] == "interrupted") {
                        chunkSessions[uploadId]?.interrupted = true
                    }
                    sendJson(output, 200, ApiAckResponse(true, "ok"))
                }

                method == "POST" && path == "/api/trust/request" -> {
                    val payload = readTrustJsonBody(input, headers)?.let { raw ->
                        runCatching {
                            json.decodeFromString(TrustRequestPayload.serializer(), raw)
                        }.getOrNull()
                    }
                    if (payload == null || payload.from.isBlank() || payload.requestId.isBlank()) {
                        sendJson(output, 400, ApiAckResponse(false, "Invalid trust request"))
                    } else {
                        onTrustRequest(payload, remoteIp)
                        sendJson(output, 200, ApiAckResponse(true, "ok"))
                    }
                }

                method == "POST" && path == "/api/trust/respond" -> {
                    val payload = readTrustJsonBody(input, headers)?.let { raw ->
                        runCatching {
                            json.decodeFromString(TrustRespondPayload.serializer(), raw)
                        }.getOrNull()
                    }
                    if (payload == null || payload.from.isBlank() || payload.requestId.isBlank()) {
                        sendJson(output, 400, ApiAckResponse(false, "Invalid trust respond"))
                    } else {
                        onTrustRespond(payload)
                        sendJson(output, 200, ApiAckResponse(true, "ok"))
                    }
                }

                method == "POST" && path == "/api/trust/cancel" -> {
                    val payload = readTrustJsonBody(input, headers)?.let { raw ->
                        runCatching {
                            json.decodeFromString(TrustCancelPayload.serializer(), raw)
                        }.getOrNull()
                    }
                    if (payload == null) {
                        sendJson(output, 400, ApiAckResponse(false, "Invalid trust cancel"))
                    } else {
                        onTrustCancel(payload)
                        sendJson(output, 200, ApiAckResponse(true, "ok"))
                    }
                }

                method == "POST" && path == "/api/trust/revoke" -> {
                    val payload = readTrustJsonBody(input, headers)?.let { raw ->
                        runCatching {
                            json.decodeFromString(TrustRevokePayload.serializer(), raw)
                        }.getOrNull()
                    }
                    if (payload == null || payload.from.isBlank()) {
                        sendJson(output, 400, ApiAckResponse(false, "Invalid trust revoke"))
                    } else {
                        onTrustRevoke(payload)
                        sendJson(output, 200, ApiAckResponse(true, "ok"))
                    }
                }

                method == "POST" && path == "/api/access/respond" -> {
                    val payload = readTrustJsonBody(input, headers)?.let { raw ->
                        runCatching {
                            json.decodeFromString(AccessRespondPayload.serializer(), raw)
                        }.getOrNull()
                    }
                    if (payload == null || payload.from.isBlank() || payload.requestId.isBlank()) {
                        sendJson(output, 400, ApiAckResponse(false, "Invalid access respond"))
                    } else {
                        onAccessRespond(payload)
                        sendJson(output, 200, ApiAckResponse(true, "ok"))
                    }
                }

                method == "POST" && path == "/api/access/request" -> {
                    val payload = readTrustJsonBody(input, headers)?.let { raw ->
                        runCatching {
                            json.decodeFromString(AccessRequestPayload.serializer(), raw)
                        }.getOrNull()
                    }
                    if (payload == null || payload.from.isBlank() || payload.requestId.isBlank()) {
                        sendJson(output, 400, ApiAckResponse(false, "Invalid access request"))
                    } else {
                        onAccessRequest(payload, remoteIp)
                        sendJson(output, 200, ApiAckResponse(true, "ok"))
                    }
                }

                method == "POST" && path == "/api/access/request-cancel" -> {
                    val payload = readTrustJsonBody(input, headers)?.let { raw ->
                        runCatching {
                            json.decodeFromString(AccessRequestCancelPayload.serializer(), raw)
                        }.getOrNull()
                    }
                    if (payload == null || payload.requestId.isBlank()) {
                        sendJson(output, 400, ApiAckResponse(false, "Invalid access request cancel"))
                    } else {
                        onAccessRequestCancel(payload)
                        sendJson(output, 200, ApiAckResponse(true, "ok"))
                    }
                }

                method == "POST" && path == "/api/access/revoke" -> {
                    val payload = readTrustJsonBody(input, headers)?.let { raw ->
                        runCatching {
                            json.decodeFromString(AccessRevokePayload.serializer(), raw)
                        }.getOrNull()
                    }
                    if (payload == null || payload.from.isBlank()) {
                        sendJson(output, 400, ApiAckResponse(false, "Invalid access revoke"))
                    } else {
                        onAccessRevoke(payload)
                        sendJson(output, 200, ApiAckResponse(true, "ok"))
                    }
                }

                method == "POST" && path == "/api/access/ended" -> {
                    val payload = readTrustJsonBody(input, headers)?.let { raw ->
                        runCatching {
                            json.decodeFromString(AccessEndedPayload.serializer(), raw)
                        }.getOrNull()
                    }
                    if (payload == null || payload.from.isBlank()) {
                        sendJson(output, 400, ApiAckResponse(false, "Invalid access ended"))
                    } else {
                        onAccessEnded(payload)
                        sendJson(output, 200, ApiAckResponse(true, "ok"))
                    }
                }

                method == "GET" && path == "/api/access/list" -> {
                    handleAccessList(output, query)
                }

                method == "GET" && path == "/api/access/download" -> {
                    handleAccessDownload(output, query)
                }

                method == "POST" && path == "/api/access/upload" -> {
                    handleAccessUpload(input, output, query, headers)
                }

                else -> {
                    sendJson(output, 404, ApiAckResponse(false, "Not found"))
                }
            }
        }
    }

    private suspend fun handleIncomingMessage(
        input: BufferedInputStream,
        output: OutputStream,
        headers: Map<String, String>,
        remoteIp: String,
    ) {
        val contentLength = headers["content-length"]?.toLongOrNull() ?: 0L
        if (contentLength <= 0L || contentLength > 2_000_000L) {
            sendJson(output, 400, ApiAckResponse(false, "Invalid content length"))
            return
        }
        val bodyBytes = readExactBytes(input, contentLength.toInt())
        val bodyStr = String(bodyBytes, Charsets.UTF_8)
        val payload = try {
            parseIncomingText(bodyStr, remoteIp)
        } catch (e: Exception) {
            sendJson(output, 400, ApiAckResponse(false, "Invalid JSON"))
            return
        }

        val peer = ensurePeerRecord(
            senderCode = payload.senderCode,
            senderName = payload.senderName,
            senderPlatform = payload.senderPlatform,
            remoteIp = remoteIp,
        )

        val msgId = payload.messageId.ifBlank { UUID.randomUUID().toString() }
        val message = MessageEntity(
            messageId = msgId,
            peerDeviceCode = peer.deviceCode,
            direction = MessageDirection.INCOMING.name,
            messageType = MessageType.TEXT.name,
            textContent = payload.content,
            transferStatus = TransferStatus.COMPLETED.name,
            // 排序以本机接收时刻为准，避免对端时钟偏差影响本地顺序
            timestamp = System.currentTimeMillis(),
            senderName = payload.senderName,
        )
        messageDao.upsertMessage(message)

        val isViewing = activeChatPeerProvider() == peer.deviceCode
        val preview = payload.content.replace("\n", " ").take(60)
        peerDao.updateLastMessage(
            deviceCode = peer.deviceCode,
            preview = preview,
            timestamp = message.timestamp,
            incrementUnread = !isViewing,
        )
        onIncomingAlert(peer, preview)

        sendJson(output, 200, ApiAckResponse(true, "Received"))
    }

    private suspend fun handleMessageRemove(
        input: BufferedInputStream,
        output: OutputStream,
        headers: Map<String, String>,
        remoteIp: String,
    ) {
        val contentLength = headers["content-length"]?.toLongOrNull() ?: 0L
        if (contentLength <= 0L || contentLength > 1_000_000L) {
            sendJson(output, 400, ApiAckResponse(false, "Invalid content length"))
            return
        }
        val bodyBytes = readExactBytes(input, contentLength.toInt())
        val action = try {
            json.decodeFromString(
                MessageActionPayload.serializer(),
                String(bodyBytes, Charsets.UTF_8),
            )
        } catch (_: Exception) {
            sendJson(output, 400, ApiAckResponse(false, "Invalid JSON"))
            return
        }
        val peer = ensurePeerRecord(
            senderCode = action.from.ifBlank { "ip_$remoteIp" },
            senderName = action.fromName.ifBlank { remoteIp },
            senderPlatform = action.platform.ifBlank { "desktop" },
            remoteIp = remoteIp,
        )
        if (action.id.isNotBlank()) {
            val removed = messageDao.getMessage(action.id)
            val noticePeer = removed?.peerDeviceCode?.takeIf { it.isNotBlank() } ?: peer.deviceCode
            messageDao.deleteMessage(action.id)
            onPeerRecall(noticePeer, AppStrings.get(R.string.status_peer_recall_notice))
            val last = messageDao.getLastMessageForPeer(peer.deviceCode)
            if (last != null) {
                peerDao.updateLastMessage(peer.deviceCode, messagePreviewText(last), last.timestamp, false)
            } else {
                peerDao.updateLastMessage(peer.deviceCode, "", 0L, false)
            }
        }
        sendJson(output, 200, ApiAckResponse(true, "ok"))
    }

    private suspend fun handleMessageRemoveBatch(
        input: BufferedInputStream,
        output: OutputStream,
        headers: Map<String, String>,
    ) {
        val raw = readTrustJsonBody(input, headers)
        val obj = raw?.let { runCatching { json.parseToJsonElement(it).jsonObject }.getOrNull() }
        val batchId = obj?.stringField("batchId", "batch_id").orEmpty()
        if (batchId.isBlank()) {
            sendJson(output, 400, ApiAckResponse(false, "Invalid batch id"))
            return
        }
        val first = messageDao.getMessagesByBatch(batchId).firstOrNull()
        messageDao.deleteMessagesByBatch(batchId)
        if (first != null) {
            onPeerRecall(
                first.peerDeviceCode,
                AppStrings.get(R.string.status_peer_recall_batch_notice),
            )
        }
        sendJson(output, 200, ApiAckResponse(true, "ok"))
    }

    private suspend fun handleTransferControl(
        input: BufferedInputStream,
        output: OutputStream,
        headers: Map<String, String>,
        path: String,
    ) {
        val raw = readTrustJsonBody(input, headers)
        val obj = raw?.let { runCatching { json.parseToJsonElement(it).jsonObject }.getOrNull() }
        val id = obj?.stringField("id").orEmpty()
        if (id.isBlank()) {
            sendJson(output, 400, ApiAckResponse(false, "Invalid transfer action"))
            return
        }
        val message = messageDao.getMessage(id)
        when (path) {
            "/api/upload/cancel" -> {
                onOutgoingTransferControl(id, "cancel", true)
                messageDao.finishTransfer(
                    messageId = id,
                    status = TransferStatus.FAILED.name,
                    bytesTransferred = message?.bytesTransferred ?: 0L,
                    completedChunks = message?.completedChunks ?: 0,
                    errorMessage = AppStrings.get(R.string.status_transfer_interrupted),
                )
                chunkSessions.remove(id)?.tempDir?.deleteRecursively()
            }
            "/api/upload/pause" -> {
                val paused = obj?.booleanField("paused") ?: true
                if (message?.direction == MessageDirection.OUTGOING.name) {
                    onOutgoingTransferControl(id, "pause", paused)
                }
                chunkSessions[id]?.interrupted = paused
                messageDao.finishTransfer(
                    messageId = id,
                    status = when {
                        paused -> TransferStatus.PAUSED.name
                        message?.direction == MessageDirection.OUTGOING.name -> TransferStatus.SENDING.name
                        else -> TransferStatus.RECEIVING.name
                    },
                    bytesTransferred = message?.bytesTransferred ?: 0L,
                    completedChunks = message?.completedChunks ?: 0,
                )
            }
            "/api/upload/retry" -> {
                messageDao.updateTransferProgress(
                    messageId = id,
                    bytesTransferred = 0L,
                    status = TransferStatus.PENDING.name,
                    completedChunks = 0,
                )
            }
        }
        sendJson(output, 200, ApiAckResponse(true, "ok"))
    }

    private suspend fun handleBatchControl(
        input: BufferedInputStream,
        output: OutputStream,
        headers: Map<String, String>,
        path: String,
    ) {
        val raw = readTrustJsonBody(input, headers)
        val obj = raw?.let { runCatching { json.parseToJsonElement(it).jsonObject }.getOrNull() }
        val batchId = obj?.stringField("batchId", "batch_id").orEmpty()
        if (batchId.isBlank()) {
            sendJson(output, 400, ApiAckResponse(false, "Invalid batch id"))
            return
        }
        val paused = obj?.booleanField("paused") ?: true
        val status = when (path) {
            "/api/batch/pause" -> if (paused) TransferStatus.PAUSED.name else TransferStatus.RECEIVING.name
            "/api/batch/cancel" -> TransferStatus.FAILED.name
            "/api/batch/retry" -> TransferStatus.PENDING.name
            else -> {
                sendJson(output, 400, ApiAckResponse(false, "Unknown batch action"))
                return
            }
        }
        messageDao.setBatchTransferStatus(batchId, status)
        sendJson(output, 200, ApiAckResponse(true, "ok"))
    }

    /** 对端通知批次进入 / 退出重传：只重置接收侧失败文件，让卡片重新回到待接收状态。 */
    private suspend fun handleBatchRetrying(
        input: BufferedInputStream,
        output: OutputStream,
        headers: Map<String, String>,
    ) {
        val raw = readTrustJsonBody(input, headers)
        val obj = raw?.let { runCatching { json.parseToJsonElement(it).jsonObject }.getOrNull() }
        val batchId = obj?.stringField("batchId", "batch_id").orEmpty()
        if (batchId.isBlank()) {
            sendJson(output, 400, ApiAckResponse(false, "Invalid batch id"))
            return
        }
        val retrying = obj?.booleanField("retrying") ?: false
        if (retrying) {
            messageDao.resetFailedIncomingBatchForRetry(batchId)
        }
        sendJson(output, 200, ApiAckResponse(true, "ok"))
    }

    private suspend fun handleUploadInit(
        input: BufferedInputStream,
        output: OutputStream,
        headers: Map<String, String>,
        remoteIp: String,
    ) {
        val raw = readTrustJsonBody(input, headers)
        val obj = raw?.let { runCatching { json.parseToJsonElement(it).jsonObject }.getOrNull() }
        if (obj == null) {
            sendJson(output, 400, ApiAckResponse(false, "Invalid init payload"))
            return
        }
        val id = obj.stringField("id").orEmpty()
        val size = obj.longField("size") ?: 0L
        val totalChunks = if (size > 0L) {
            (size + TransferConstants.CHUNK_SIZE_BYTES - 1) / TransferConstants.CHUNK_SIZE_BYTES
        } else {
            0L
        }
        if (id.isBlank() || totalChunks <= 0L) {
            sendJson(output, 400, ApiAckResponse(false, "Invalid init payload"))
            return
        }
        val fileName = obj.stringField("fileName").orEmpty().ifBlank { "file_$id" }
        val batch = IncomingBatch(
            batchId = obj.stringField("batchId").orEmpty(),
            batchName = obj.stringField("batchName").orEmpty(),
            batchTotal = obj.longField("batchTotal")?.toInt() ?: 0,
            relPath = obj.stringField("relPath").orEmpty(),
        )
        val peer = ensurePeerRecord(
            senderCode = obj.stringField("from").orEmpty().ifBlank { "ip_$remoteIp" },
            senderName = obj.stringField("fromName").orEmpty().ifBlank { remoteIp },
            senderPlatform = "windows",
            remoteIp = remoteIp,
        )
        val session = chunkSessions.computeIfAbsent(id) {
            val tempDir = FileHelper.getChunkTempDir(context, id)
            val restored = ChunkSession(
                messageId = id,
                peerCode = peer.deviceCode,
                fileName = FileHelper.sanitizeFileName(fileName),
                totalSize = size,
                totalChunks = totalChunks.toInt(),
                mimeType = FileHelper.guessMimeType(fileName),
                tempDir = tempDir,
                batchId = batch.batchId,
                batchName = batch.batchName,
                batchTotal = batch.batchTotal,
                relPath = batch.relPath,
            )
            tempDir.listFiles { file -> file.name.endsWith(".part") }?.forEach { part ->
                val idx = part.name.removeSuffix(".part").toIntOrNull() ?: return@forEach
                if (idx < 0 || idx >= restored.totalChunks) return@forEach
                val offset = idx.toLong() * TransferConstants.CHUNK_SIZE_BYTES
                val expected = minOf(TransferConstants.CHUNK_SIZE_BYTES, restored.totalSize - offset)
                if (part.length() == expected) {
                    restored.receivedChunks.add(idx)
                    restored.chunkSizes[idx] = part.length()
                }
            }
            restored
        }
        var received = 0L
        var expectedIndex = 0
        while (expectedIndex < session.totalChunks && session.receivedChunks.contains(expectedIndex)) {
            received += session.chunkSizes[expectedIndex] ?: 0L
            expectedIndex++
        }
        val complete = session.receivedChunks.size >= session.totalChunks ||
            messageDao.getMessage(id)?.transferStatus == TransferStatus.COMPLETED.name
        sendJsonRaw(
            output,
            200,
            "{\"ok\":true,\"received\":$received,\"expectedIndex\":$expectedIndex," +
                "\"complete\":$complete,\"size\":${session.totalSize}}",
        )
    }

    private suspend fun handleUploadComplete(
        input: BufferedInputStream,
        output: OutputStream,
        headers: Map<String, String>,
    ) {
        discardRequestBody(input, headers)
        val id = decodeHeader(headers["x-lan-upload-id"] ?: headers["x-file-id"])
        if (id.isBlank()) {
            sendJson(output, 400, ApiAckResponse(false, "Missing upload id"))
            return
        }
        val session = chunkSessions[id]
        if (session == null) {
            val saved = messageDao.getMessage(id)?.localPath
            val body = if (saved.isNullOrBlank()) {
                "{\"ok\":true}"
            } else {
                "{\"ok\":true,\"path\":\"${jsonEscape(saved)}\"}"
            }
            sendJsonRaw(output, 200, body)
            return
        }
        if (session.receivedChunks.size < session.totalChunks) {
            sendJson(output, 200, ApiAckResponse(true, "Pending"))
            return
        }
        val peer = peerDao.getPeer(session.peerCode)
        if (peer == null) {
            sendJson(output, 200, ApiAckResponse(true, "ok"))
            return
        }
        val file = finalizeChunkSession(session, peer)
        val body = if (file != null) {
            "{\"ok\":true,\"path\":\"${jsonEscape(file.absolutePath)}\"}"
        } else {
            "{\"ok\":true}"
        }
        sendJsonRaw(output, 200, body)
    }

    private suspend fun finalizeChunkSession(
        session: ChunkSession,
        peer: PeerEntity,
    ): File? {
        val downloadsDir = FileHelper.getDeviceDownloadsDir(context, peer.nickname, peer.deviceCode)
        val finalFile = FileHelper.allocateUniqueFile(downloadsDir, session.fileName)
        FileOutputStream(finalFile).use { out ->
            for (idx in 0 until session.totalChunks) {
                val part = File(session.tempDir, "$idx.part")
                FileInputStream(part).use { fis ->
                    val mergeBuf = ByteArray(TransferConstants.IO_BUFFER_SIZE)
                    while (true) {
                        val read = fis.read(mergeBuf)
                        if (read == -1) break
                        out.write(mergeBuf, 0, read)
                    }
                }
            }
            out.flush()
        }
        session.tempDir.deleteRecursively()
        chunkSessions.remove(session.messageId)
        messageDao.finishTransfer(
            messageId = session.messageId,
            status = TransferStatus.COMPLETED.name,
            bytesTransferred = finalFile.length(),
            completedChunks = session.totalChunks,
            localPath = finalFile.absolutePath,
            fileName = finalFile.name,
        )
        val isViewing = activeChatPeerProvider() == peer.deviceCode
        val preview = when {
            FileHelper.isImageMimeOrExt(session.mimeType, session.fileName) ->
                AppStrings.get(R.string.preview_image, finalFile.name)
            FileHelper.isVideoMimeOrExt(session.mimeType, session.fileName) ->
                AppStrings.get(R.string.preview_video, finalFile.name)
            else -> AppStrings.get(R.string.preview_file, finalFile.name)
        }
        peerDao.updateLastMessage(peer.deviceCode, preview, System.currentTimeMillis(), !isViewing)
        onIncomingAlert(peer, preview)
        return finalFile
    }

    private fun messagePreviewText(message: MessageEntity): String = when (message.messageType) {
        MessageType.TEXT.name -> message.textContent.replace("\n", " ").take(60)
        MessageType.REMOTE_IMPORT.name -> message.textContent.replace("\n", " ").take(60)
        MessageType.SHARE_ENDED.name -> message.textContent.replace("\n", " ").take(60)
        MessageType.IMAGE.name -> AppStrings.get(R.string.preview_image, message.fileName).take(60)
        MessageType.VIDEO.name -> AppStrings.get(R.string.preview_video, message.fileName).take(60)
        else -> AppStrings.get(R.string.preview_file, message.fileName).take(60)
    }

    private suspend fun handleIncomingWholeUpload(
        input: BufferedInputStream,
        output: OutputStream,
        headers: Map<String, String>,
        remoteIp: String,
    ) {
        val contentLength = headers["content-length"]?.toLongOrNull() ?: -1L
        if (contentLength < 0L) {
            sendJson(output, 411, ApiAckResponse(false, "Content-Length required"))
            return
        }

        val contentType = headers["content-type"].orEmpty()
        val isMultipart = contentType.contains("multipart/form-data", ignoreCase = true)

        val senderCode = decodeHeader(headers["x-sender-code"]).ifBlank { "ip_$remoteIp" }
        val senderName = decodeHeader(headers["x-sender-name"]).ifBlank { remoteIp }
        val senderPlatform = decodeHeader(headers["x-sender-platform"]).ifBlank { "desktop" }
        val messageId = decodeHeader(headers["x-message-id"]).ifBlank { UUID.randomUUID().toString() }

        val peer = ensurePeerRecord(senderCode, senderName, senderPlatform, remoteIp)
        val downloadsDir = FileHelper.getDeviceDownloadsDir(context, peer.nickname, peer.deviceCode)

        if (isMultipart) {
            val boundary = extractBoundary(contentType)
            if (boundary == null) {
                sendJson(output, 400, ApiAckResponse(false, "Missing multipart boundary"))
                return
            }
            val parsed = streamMultipartFile(
                input = input,
                contentLength = contentLength,
                boundary = boundary,
                fallbackName = decodeHeader(headers["x-file-name"]).ifBlank { "file_${System.currentTimeMillis()}" },
                peer = peer,
                messageId = messageId,
                downloadsDir = downloadsDir,
                declaredMime = decodeHeader(headers["x-mime-type"]),
                batch = parseIncomingBatch(headers),
            )
            if (parsed != null) {
                sendJson(output, 200, ApiAckResponse(true, "Uploaded", savedFileName = parsed.name))
            } else {
                sendJson(output, 400, ApiAckResponse(false, "Multipart parse failed"))
            }
            return
        }

        val rawName = decodeHeader(headers["x-file-name"]).ifBlank { "file_${System.currentTimeMillis()}" }
        val declaredSize = headers["x-file-size"]?.toLongOrNull() ?: contentLength
        val mimeType = decodeHeader(headers["x-mime-type"]).ifBlank { FileHelper.guessMimeType(rawName) }
        val isImage = FileHelper.isImageMimeOrExt(mimeType, rawName)
        val isVideo = FileHelper.isVideoMimeOrExt(mimeType, rawName)
        val targetFile = FileHelper.allocateUniqueFile(downloadsDir, rawName)
        val now = System.currentTimeMillis()

        val batch = parseIncomingBatch(headers)
        val initialMsg = MessageEntity(
            messageId = messageId,
            peerDeviceCode = peer.deviceCode,
            direction = MessageDirection.INCOMING.name,
            messageType = when {
                isImage -> MessageType.IMAGE.name
                isVideo -> MessageType.VIDEO.name
                else -> MessageType.FILE.name
            },
            fileName = targetFile.name,
            fileSizeBytes = declaredSize,
            bytesTransferred = 0L,
            mimeType = mimeType,
            localPath = targetFile.absolutePath,
            transferStatus = TransferStatus.RECEIVING.name,
            chunkCount = 1,
            completedChunks = 0,
            timestamp = now,
            batchId = batch.batchId,
            batchName = batch.batchName,
            batchTotal = batch.batchTotal,
            relPath = batch.relPath,
            senderName = peer.nickname,
        )
        messageDao.upsertMessage(initialMsg)

        var totalRead = 0L
        try {
            var remaining = contentLength
            var lastNotifyTime = 0L
            val buf = ByteArray(TransferConstants.IO_BUFFER_SIZE)
            FileOutputStream(targetFile).use { fos ->
                while (remaining > 0L) {
                    if (isTransferCancelled(messageId)) {
                        sendJson(output, 409, ApiAckResponse(false, "Transfer cancelled"))
                        return
                    }
                    val toRead = minOf(buf.size.toLong(), remaining).toInt()
                    val read = input.read(buf, 0, toRead)
                    if (read == -1) break
                    fos.write(buf, 0, read)
                    remaining -= read
                    totalRead += read
                    val tick = System.currentTimeMillis()
                    if (tick - lastNotifyTime >= 200L || remaining == 0L) {
                        lastNotifyTime = tick
                        messageDao.updateTransferProgress(
                            messageId = messageId,
                            bytesTransferred = totalRead,
                            status = TransferStatus.RECEIVING.name,
                            completedChunks = if (remaining == 0L) 1 else 0,
                        )
                    }
                }
                fos.flush()
            }

            if (remaining > 0L) {
                messageDao.finishTransfer(
                    messageId = messageId,
                    status = TransferStatus.PAUSED.name,
                    bytesTransferred = totalRead,
                    completedChunks = 0,
                    errorMessage = AppStrings.get(R.string.status_transfer_interrupted),
                )
                sendJson(output, 400, ApiAckResponse(false, "Incomplete stream"))
                return
            }

            messageDao.finishTransfer(
                messageId = messageId,
                status = TransferStatus.COMPLETED.name,
                bytesTransferred = totalRead,
                completedChunks = 1,
                localPath = targetFile.absolutePath,
                fileName = targetFile.name,
            )

            val isViewing = activeChatPeerProvider() == peer.deviceCode
            val preview = when {
                isImage -> AppStrings.get(R.string.preview_image, targetFile.name)
                isVideo -> AppStrings.get(R.string.preview_video, targetFile.name)
                else -> AppStrings.get(R.string.preview_file, targetFile.name)
            }
            peerDao.updateLastMessage(peer.deviceCode, preview, now, !isViewing)
            onIncomingAlert(peer, preview)

            sendJson(output, 200, ApiAckResponse(true, "Uploaded", savedFileName = targetFile.name))
        } catch (e: Exception) {
            messageDao.finishTransfer(
                messageId = messageId,
                status = TransferStatus.PAUSED.name,
                bytesTransferred = totalRead,
                completedChunks = 0,
                errorMessage = AppStrings.get(R.string.status_transfer_interrupted),
            )
            sendJson(output, 500, ApiAckResponse(false, e.message ?: "Write error"))
        }
    }

    private suspend fun handleIncomingChunkUpload(
        input: BufferedInputStream,
        output: OutputStream,
        headers: Map<String, String>,
        remoteIp: String,
    ) {
        val contentLength = headers["content-length"]?.toLongOrNull() ?: -1L
        if (contentLength < 0L) {
            sendJson(output, 411, ApiAckResponse(false, "Content-Length required"))
            return
        }

        val fileId = decodeHeader(headers["x-file-id"]).ifBlank {
            sendJson(output, 400, ApiAckResponse(false, "X-File-Id required"))
            return
        }
        val rawFileName = decodeHeader(headers["x-file-name"]).ifBlank { "file_$fileId" }
        val totalSize = headers["x-total-size"]?.toLongOrNull() ?: 0L
        val chunkIndex = headers["x-chunk-index"]?.toIntOrNull() ?: 0
        val totalChunks = headers["x-total-chunks"]?.toIntOrNull() ?: 1
        val mimeType = decodeHeader(headers["x-mime-type"]).ifBlank { FileHelper.guessMimeType(rawFileName) }
        val senderCode = decodeHeader(headers["x-sender-code"]).ifBlank { "ip_$remoteIp" }
        val senderName = decodeHeader(headers["x-sender-name"]).ifBlank { remoteIp }
        val senderPlatform = decodeHeader(headers["x-sender-platform"]).ifBlank { "desktop" }
        val messageId = decodeHeader(headers["x-message-id"]).ifBlank { fileId }

        val peer = ensurePeerRecord(senderCode, senderName, senderPlatform, remoteIp)
        val isImage = FileHelper.isImageMimeOrExt(mimeType, rawFileName)
        val isVideo = FileHelper.isVideoMimeOrExt(mimeType, rawFileName)

        val batch = parseIncomingBatch(headers)
        val session = chunkSessions.computeIfAbsent(fileId) {
            val tempDir = FileHelper.getChunkTempDir(context, fileId)
            val restored = ChunkSession(
                messageId = messageId,
                peerCode = peer.deviceCode,
                fileName = FileHelper.sanitizeFileName(rawFileName),
                totalSize = totalSize,
                totalChunks = totalChunks,
                mimeType = mimeType,
                tempDir = tempDir,
                batchId = batch.batchId,
                batchName = batch.batchName,
                batchTotal = batch.batchTotal,
                relPath = batch.relPath,
            )
            // 重建会话：重启后直接复用 cache/chunk_tmp 下已完整落盘的分片。
            tempDir.listFiles { file -> file.name.endsWith(".part") }?.forEach { part ->
                val idx = part.name.removeSuffix(".part").toIntOrNull() ?: return@forEach
                if (idx < 0 || idx >= totalChunks) return@forEach
                val offset = idx.toLong() * TransferConstants.CHUNK_SIZE_BYTES
                val expected = minOf(TransferConstants.CHUNK_SIZE_BYTES, totalSize - offset)
                if (part.length() == expected) {
                    restored.receivedChunks.add(idx)
                    restored.chunkSizes[idx] = part.length()
                }
            }
            restored
        }

        val now = System.currentTimeMillis()
        val existingMessage = messageDao.getMessage(session.messageId)
        if (existingMessage == null) {
            messageDao.upsertMessage(
                MessageEntity(
                    messageId = session.messageId,
                    peerDeviceCode = peer.deviceCode,
                    direction = MessageDirection.INCOMING.name,
                    messageType = when {
                        isImage -> MessageType.IMAGE.name
                        isVideo -> MessageType.VIDEO.name
                        else -> MessageType.FILE.name
                    },
                    fileName = session.fileName,
                    fileSizeBytes = session.totalSize,
                    bytesTransferred = session.chunkSizes.values.sum(),
                    mimeType = session.mimeType,
                    transferStatus = TransferStatus.RECEIVING.name,
                    chunkCount = session.totalChunks,
                    completedChunks = session.receivedChunks.size,
                    timestamp = now,
                    batchId = session.batchId,
                    batchName = session.batchName,
                    batchTotal = session.batchTotal,
                    relPath = session.relPath,
                    senderName = peer.nickname,
                ),
            )
        }

        session.lastChunkAt = now
        if (session.interrupted) {
            session.interrupted = false
            messageDao.updateTransferProgress(
                messageId = session.messageId,
                bytesTransferred = session.chunkSizes.values.sum(),
                status = TransferStatus.RECEIVING.name,
                completedChunks = session.receivedChunks.size,
            )
        }

        val partFile = File(session.tempDir, "$chunkIndex.part")
        var remaining = contentLength
        var chunkRead = 0L
        var lastTick = 0L
        val buf = ByteArray(TransferConstants.IO_BUFFER_SIZE)

        try {
            FileOutputStream(partFile).use { fos ->
                while (remaining > 0L) {
                    if (session.cancelled) {
                        sendJson(output, 409, ApiAckResponse(false, "Transfer cancelled"))
                        return
                    }
                    val toRead = minOf(buf.size.toLong(), remaining).toInt()
                    val read = input.read(buf, 0, toRead)
                    if (read == -1) break
                    fos.write(buf, 0, read)
                    remaining -= read
                    chunkRead += read
                    session.chunkSizes[chunkIndex] = chunkRead

                    val tick = System.currentTimeMillis()
                    if (tick - lastTick >= 200L) {
                        lastTick = tick
                        val totalReceived = session.chunkSizes.values.sum()
                        messageDao.updateTransferProgress(
                            messageId = session.messageId,
                            bytesTransferred = totalReceived,
                            status = TransferStatus.RECEIVING.name,
                            completedChunks = session.receivedChunks.size,
                        )
                    }
                }
                fos.flush()
            }

            if (remaining > 0L) {
                session.chunkSizes[chunkIndex] = chunkRead
                messageDao.finishTransfer(
                    messageId = session.messageId,
                    status = TransferStatus.PAUSED.name,
                    bytesTransferred = session.chunkSizes.values.sum(),
                    completedChunks = session.receivedChunks.size,
                    errorMessage = AppStrings.get(R.string.status_transfer_interrupted),
                )
                sendJson(output, 400, ApiAckResponse(false, "Incomplete chunk"))
                return
            }

            var assembledFile: File? = null
            session.mutex.withLock {
                session.receivedChunks.add(chunkIndex)
                session.chunkSizes[chunkIndex] = chunkRead
                session.lastChunkAt = System.currentTimeMillis()
                val totalReceived = session.chunkSizes.values.sum()

                if (session.receivedChunks.size >= session.totalChunks) {
                    // 与 /api/upload/complete 共用同一收尾逻辑，保证两端完成语义一致
                    assembledFile = finalizeChunkSession(session, peer)
                } else {
                    messageDao.updateTransferProgress(
                        messageId = session.messageId,
                        bytesTransferred = totalReceived,
                        status = TransferStatus.RECEIVING.name,
                        completedChunks = session.receivedChunks.size,
                    )
                }
            }

            sendJson(
                output,
                200,
                ApiAckResponse(
                    ok = true,
                    message = if (assembledFile != null) "Assembled" else "Chunk received",
                    savedFileName = assembledFile?.name,
                ),
            )
        } catch (e: Exception) {
            messageDao.finishTransfer(
                messageId = session.messageId,
                status = TransferStatus.PAUSED.name,
                bytesTransferred = session.chunkSizes.values.sum(),
                completedChunks = session.receivedChunks.size,
                errorMessage = AppStrings.get(R.string.status_transfer_interrupted),
            )
            sendJson(output, 500, ApiAckResponse(false, e.message ?: "Chunk error"))
        }
    }

    private suspend fun streamMultipartFile(
        input: BufferedInputStream,
        contentLength: Long,
        boundary: String,
        fallbackName: String,
        peer: PeerEntity,
        messageId: String,
        downloadsDir: File,
        declaredMime: String,
        batch: IncomingBatch = IncomingBatch(),
    ): File? {
        // Read multipart body safely for files up to 100MB without loading entire body in RAM
        val bodyBytes = if (contentLength <= TransferConstants.WHOLE_UPLOAD_THRESHOLD_BYTES + 1_048_576L) {
            // Stream parse multipart boundary
            val boundaryBytes = "--$boundary".toByteArray(Charsets.ISO_8859_1)
            val endBoundaryBytes = "\r\n--$boundary".toByteArray(Charsets.ISO_8859_1)
            val allBytes = readExactBytes(input, contentLength.toInt())
            val firstBoundaryIdx = indexOf(allBytes, boundaryBytes, 0)
            if (firstBoundaryIdx < 0) return null

            var cursor = firstBoundaryIdx + boundaryBytes.size
            while (cursor < allBytes.size) {
                if (cursor + 1 < allBytes.size && allBytes[cursor] == '-'.code.toByte() && allBytes[cursor + 1] == '-'.code.toByte()) {
                    break
                }
                if (cursor + 1 < allBytes.size && allBytes[cursor] == '\r'.code.toByte() && allBytes[cursor + 1] == '\n'.code.toByte()) {
                    cursor += 2
                }
                val headerEnd = indexOf(allBytes, "\r\n\r\n".toByteArray(Charsets.ISO_8859_1), cursor)
                if (headerEnd < 0) break
                val partHeaders = String(allBytes, cursor, headerEnd - cursor, Charsets.UTF_8)
                val dataStart = headerEnd + 4
                val nextBoundary = indexOf(allBytes, endBoundaryBytes, dataStart)
                val dataEnd = if (nextBoundary >= 0) nextBoundary else allBytes.size

                if (partHeaders.contains("filename=", ignoreCase = true)) {
                    val fileNameMatch = Regex("filename=\"([^\"]+)\"").find(partHeaders)
                    val fileName = fileNameMatch?.groupValues?.getOrNull(1) ?: fallbackName
                    val target = FileHelper.allocateUniqueFile(downloadsDir, fileName)
                    val mime = declaredMime.ifBlank { FileHelper.guessMimeType(target.name) }
                    val isImage = FileHelper.isImageMimeOrExt(mime, target.name)
                    val isVideo = FileHelper.isVideoMimeOrExt(mime, target.name)
                    val fileSize = (dataEnd - dataStart).toLong().coerceAtLeast(0L)
                    val now = System.currentTimeMillis()

                    FileOutputStream(target).use { fos ->
                        fos.write(allBytes, dataStart, dataEnd - dataStart)
                    }

                    messageDao.upsertMessage(
                        MessageEntity(
                            messageId = messageId,
                            peerDeviceCode = peer.deviceCode,
                            direction = MessageDirection.INCOMING.name,
                            messageType = when {
                                isImage -> MessageType.IMAGE.name
                                isVideo -> MessageType.VIDEO.name
                                else -> MessageType.FILE.name
                            },
                            fileName = target.name,
                            fileSizeBytes = fileSize,
                            bytesTransferred = fileSize,
                            mimeType = mime,
                            localPath = target.absolutePath,
                            transferStatus = TransferStatus.COMPLETED.name,
                            chunkCount = 1,
                            completedChunks = 1,
                            timestamp = now,
                            batchId = batch.batchId,
                            batchName = batch.batchName,
                            batchTotal = batch.batchTotal,
                            relPath = batch.relPath,
                            senderName = peer.nickname,
                        ),
                    )
                    val isViewing = activeChatPeerProvider() == peer.deviceCode
                    val preview = when {
                        isImage -> AppStrings.get(R.string.preview_image, target.name)
                        isVideo -> AppStrings.get(R.string.preview_video, target.name)
                        else -> AppStrings.get(R.string.preview_file, target.name)
                    }
                    peerDao.updateLastMessage(peer.deviceCode, preview, now, !isViewing)
                    onIncomingAlert(peer, preview)
                    return target
                }
                cursor = if (nextBoundary >= 0) nextBoundary + 2 else allBytes.size
            }
            return null
        } else {
            null
        }
        return bodyBytes
    }

    private fun indexOf(haystack: ByteArray, needle: ByteArray, fromIndex: Int): Int {
        if (needle.isEmpty() || fromIndex < 0) return -1
        outer@ for (i in fromIndex..(haystack.size - needle.size)) {
            for (j in needle.indices) {
                if (haystack[i + j] != needle[j]) continue@outer
            }
            return i
        }
        return -1
    }

    private fun extractBoundary(contentType: String): String? {
        val match = Regex("boundary=([^;\\s]+)", RegexOption.IGNORE_CASE).find(contentType)
        return match?.groupValues?.getOrNull(1)?.trim('"')
    }

    private fun parseIncomingText(raw: String, remoteIp: String): TextMessagePayload {
        val obj = json.parseToJsonElement(raw).jsonObject
        if (!obj.containsKey("content") && !obj.containsKey("messageId")) {
            val desktop = json.decodeFromString(DesktopTextPayload.serializer(), raw)
            if (desktop.text.isBlank()) error("empty text")
            return TextMessagePayload(
                messageId = desktop.id.ifBlank { UUID.randomUUID().toString() },
                senderCode = desktop.from.ifBlank { "ip_$remoteIp" },
                senderName = desktop.fromName.ifBlank { remoteIp },
                senderPlatform = "desktop",
                content = desktop.text,
                timestamp = desktop.ts,
                fromIp = desktop.fromIp.ifBlank { remoteIp },
            )
        }
        return json.decodeFromString(TextMessagePayload.serializer(), raw)
    }

    private suspend fun ensurePeerRecord(
        senderCode: String,
        senderName: String,
        senderPlatform: String,
        remoteIp: String,
    ): PeerEntity {
        val existing = peerDao.getPeer(senderCode) ?: peerDao.getPeerByIp(remoteIp)
        val now = System.currentTimeMillis()
        val defaultPort = if (senderPlatform.contains("android", ignoreCase = true)) {
            TransferConstants.HTTP_SERVER_PORT
        } else {
            TransferConstants.DESKTOP_HTTP_PORT
        }
        val peer = PeerEntity(
            deviceCode = existing?.deviceCode?.takeIf { senderCode.startsWith("ip_") } ?: senderCode,
            nickname = senderName.ifBlank { existing?.nickname ?: remoteIp },
            ipAddress = remoteIp,
            httpPort = existing?.httpPort ?: defaultPort,
            platform = senderPlatform.ifBlank { existing?.platform ?: "desktop" },
            lastSeenAt = now,
            isOnline = true,
            unreadCount = existing?.unreadCount ?: 0,
            lastMessagePreview = existing?.lastMessagePreview ?: "",
            lastMessageTime = existing?.lastMessageTime ?: 0L,
        )
        peerDao.upsertPeer(peer)
        return peer
    }

    private fun readHeaderBlock(input: InputStream): String? {
        val baos = ByteArrayOutputStream(1024)
        var state = 0
        while (true) {
            val b = input.read()
            if (b == -1) return null
            baos.write(b)
            when {
                state == 0 && b == '\r'.code -> state = 1
                state == 1 && b == '\n'.code -> state = 2
                state == 2 && b == '\r'.code -> state = 3
                state == 3 && b == '\n'.code -> {
                    val bytes = baos.toByteArray()
                    return String(bytes, 0, bytes.size - 4, Charsets.UTF_8)
                }
                b == '\r'.code -> state = 1
                else -> state = 0
            }
            if (baos.size() > 64 * 1024) return null
        }
    }

    private suspend fun readTrustJsonBody(
        input: InputStream,
        headers: Map<String, String>,
    ): String? = withContext(Dispatchers.IO) {
        val length = headers["content-length"]?.toLongOrNull() ?: return@withContext null
        if (length <= 0L || length > 64 * 1024L) return@withContext null
        runCatching {
            String(readExactBytes(input, length.toInt()), Charsets.UTF_8)
        }.getOrNull()
    }

    private suspend fun discardRequestBody(input: InputStream, headers: Map<String, String>) {
        withContext(Dispatchers.IO) {
            val length = headers["content-length"]?.toLongOrNull() ?: 0L
            if (length > 0 && length <= Int.MAX_VALUE) {
                runCatching { readExactBytes(input, length.toInt()) }
            }
        }
    }

    private fun readExactBytes(input: InputStream, length: Int): ByteArray {
        val data = ByteArray(length)
        var offset = 0
        while (offset < length) {
            val read = input.read(data, offset, length - offset)
            if (read == -1) break
            offset += read
        }
        return if (offset == length) data else data.copyOf(offset)
    }

    private fun decodeHeader(value: String?): String {
        if (value.isNullOrBlank()) return ""
        return try {
            URLDecoder.decode(value, "UTF-8")
        } catch (_: Exception) {
            value
        }
    }

    private suspend fun handleAccessList(output: OutputStream, query: Map<String, String>) {
        val grant = accessGrantProvider(query["token"].orEmpty())
        if (grant == null) {
            sendJson(output, 403, ApiAckResponse(false, "授权已失效"))
            return
        }
        try {
            val listing = AccessRootsHelper.list(context, grant.roots, query["path"].orEmpty())
            sendJsonRaw(output, 200, json.encodeToString(RemoteListing.serializer(), listing))
        } catch (_: AccessPathDeniedException) {
            sendJson(output, 403, ApiAckResponse(false, AppStrings.get(R.string.error_path_not_authorized)))
        } catch (_: AccessEntryNotFoundException) {
            sendJson(output, 404, ApiAckResponse(false, AppStrings.get(R.string.error_file_not_found)))
        } catch (_: Exception) {
            sendJson(output, 500, ApiAckResponse(false, AppStrings.get(R.string.status_read_directory_failed)))
        }
    }

    private fun handleAccessDownload(output: OutputStream, query: Map<String, String>) {
        val grant = accessGrantProvider(query["token"].orEmpty())
        if (grant == null) {
            sendJson(output, 403, ApiAckResponse(false, "授权已失效"))
            return
        }
        val file = try {
            AccessRootsHelper.openFile(
                context,
                grant.roots,
                query["path"].orEmpty(),
                query["name"]?.takeIf { it.isNotEmpty() },
                query["size"]?.toLongOrNull()?.takeIf { it >= 0L },
            )
        } catch (_: AccessPathDeniedException) {
            sendJson(output, 403, ApiAckResponse(false, AppStrings.get(R.string.error_path_not_authorized)))
            return
        } catch (_: AccessEntryNotFoundException) {
            sendJson(output, 404, ApiAckResponse(false, AppStrings.get(R.string.error_file_not_found)))
            return
        } catch (_: Exception) {
            sendJson(output, 500, ApiAckResponse(false, "读取文件失败"))
            return
        }
        sendFileStream(output, file)
    }

    private suspend fun handleAccessUpload(
        input: BufferedInputStream,
        output: OutputStream,
        query: Map<String, String>,
        headers: Map<String, String>,
    ) {
        val token = query["token"].orEmpty()
        val grant = accessGrantProvider(token)
        if (grant == null) {
            sendJson(output, 403, ApiAckResponse(false, "授权已失效"))
            return
        }
        val contentLength = headers["content-length"]?.toLongOrNull()
        if (contentLength == null || contentLength < 0L) {
            sendJson(output, 411, ApiAckResponse(false, "Content-Length required"))
            return
        }
        val name = decodeHeader(headers["x-file-name"]).ifBlank { "file_${System.currentTimeMillis()}" }
        val mime = decodeHeader(headers["x-mime-type"]).ifBlank { FileHelper.guessMimeType(name) }
        val targetPath = query["path"].orEmpty()
        try {
            val result = AccessRootsHelper.writeFile(
                context,
                grant.roots,
                targetPath,
                name,
                mime,
                LimitedInputStream(input, contentLength),
            )
            onAccessUploadCompleted(
                token,
                grant.peerDeviceCode,
                result,
            )
            sendJson(output, 200, ApiAckResponse(true, "Uploaded", savedFileName = name))
        } catch (_: AccessPathDeniedException) {
            sendJson(output, 403, ApiAckResponse(false, AppStrings.get(R.string.error_path_not_authorized)))
        } catch (_: AccessEntryNotFoundException) {
            sendJson(output, 404, ApiAckResponse(false, AppStrings.get(R.string.error_file_not_found)))
        } catch (_: Exception) {
            sendJson(output, 500, ApiAckResponse(false, "写入文件失败"))
        }
    }

    private class LimitedInputStream(
        private val source: InputStream,
        private var remaining: Long,
    ) : InputStream() {
        override fun read(): Int {
            if (remaining <= 0L) return -1
            val value = source.read()
            if (value >= 0) remaining--
            return value
        }

        override fun read(buffer: ByteArray, offset: Int, length: Int): Int {
            if (remaining <= 0L) return -1
            val count = source.read(buffer, offset, minOf(length.toLong(), remaining).toInt())
            if (count > 0) remaining -= count
            return count
        }
    }

    private fun sendFileStream(output: OutputStream, file: AccessRootsHelper.AccessFile) {
        val safeName = file.name.map { ch ->
            if (ch.code in 32..126 && ch != '"' && ch != '\\') ch else '_'
        }.joinToString("")
        val header = buildString {
            append("HTTP/1.1 200 OK\r\n")
            append("Content-Type: application/octet-stream\r\n")
            append("Content-Disposition: attachment; filename=\"$safeName\"\r\n")
            file.length?.takeIf { it >= 0L }?.let { append("Content-Length: $it\r\n") }
            append("Connection: close\r\n\r\n")
        }
        output.write(header.toByteArray(Charsets.US_ASCII))
        output.flush()
        runCatching {
            file.stream.use { input ->
                val buffer = ByteArray(TransferConstants.IO_BUFFER_SIZE)
                while (true) {
                    val read = input.read(buffer)
                    if (read == -1) break
                    output.write(buffer, 0, read)
                }
                output.flush()
            }
        }
    }

    private fun JsonObject.stringField(vararg names: String): String? {
        for (name in names) {
            val value = this[name] as? JsonPrimitive ?: continue
            if (value.isString && value.content.isNotBlank()) return value.content
        }
        return null
    }

    private fun JsonObject.longField(name: String): Long? =
        (this[name] as? JsonPrimitive)?.content?.toLongOrNull()

    private fun JsonObject.booleanField(name: String): Boolean? =
        when ((this[name] as? JsonPrimitive)?.content) {
            "true" -> true
            "false" -> false
            else -> null
        }

    private fun jsonEscape(value: String): String =
        value.replace("\\", "\\\\").replace("\"", "\\\"")

    /** 与桌面端 parse_meta 对齐：优先 x-lan-meta(Base64 JSON)，否则用明文批次头兜底。 */
    private fun parseIncomingBatch(headers: Map<String, String>): IncomingBatch {
        val encoded = headers["x-lan-meta"]
        if (!encoded.isNullOrBlank()) {
            val parsed = runCatching {
                val bytes = Base64.decode(encoded, Base64.NO_WRAP)
                json.parseToJsonElement(String(bytes, Charsets.UTF_8)).jsonObject
            }.getOrNull()
            if (parsed != null) {
                return IncomingBatch(
                    batchId = parsed.stringField("batchId").orEmpty(),
                    batchName = parsed.stringField("batchName").orEmpty(),
                    batchTotal = parsed.longField("batchTotal")?.toInt() ?: 0,
                    relPath = parsed.stringField("relPath").orEmpty(),
                )
            }
        }
        return IncomingBatch(
            batchId = decodeHeader(headers["x-batch-id"]),
            batchName = decodeHeader(headers["x-batch-name"]),
            batchTotal = headers["x-batch-total"]?.toIntOrNull() ?: 0,
            relPath = decodeHeader(headers["x-rel-path"]),
        )
    }

    private fun parseQuery(rawPath: String): Map<String, String> {
        val raw = rawPath.substringAfter('?', "")
        if (raw.isBlank()) return emptyMap()
        val result = HashMap<String, String>()
        raw.split('&').forEach { pair ->
            val separator = pair.indexOf('=')
            if (separator > 0) {
                val key = decodeHeader(pair.substring(0, separator))
                val value = decodeHeader(pair.substring(separator + 1))
                result[key] = value
            }
        }
        return result
    }

    private fun sendJson(output: OutputStream, statusCode: Int, ack: ApiAckResponse) {
        sendJsonRaw(output, statusCode, json.encodeToString(ApiAckResponse.serializer(), ack))
    }

    private fun sendJsonRaw(output: OutputStream, statusCode: Int, jsonBody: String) {
        val bytes = jsonBody.toByteArray(Charsets.UTF_8)
        val statusText = when (statusCode) {
            200 -> "OK"
            400 -> "Bad Request"
            403 -> "Forbidden"
            404 -> "Not Found"
            411 -> "Length Required"
            else -> "Internal Server Error"
        }
        val headers = buildString {
            append("HTTP/1.1 $statusCode $statusText\r\n")
            append("Content-Type: application/json; charset=utf-8\r\n")
            append("Content-Length: ${bytes.size}\r\n")
            append("Connection: close\r\n\r\n")
        }
        output.write(headers.toByteArray(Charsets.US_ASCII))
        output.write(bytes)
        output.flush()
    }

    // ---------------------------------------------------------------- WebSocket 传输控制

    private data class WsFrame(val opcode: Int, val payload: ByteArray)

    /**
     * 传输控制 WebSocket：桌面端把在途文件的暂停 / 继续 / 取消实时推过来。
     * 该连接会一直保持到对端关闭；接收端据此冻结分片会话，避免只能靠看门狗超时感知。
     */
    private suspend fun handleWebSocket(
        input: BufferedInputStream,
        output: OutputStream,
        headers: Map<String, String>,
    ) {
        val key = headers["sec-websocket-key"]?.trim().orEmpty()
        if (key.isBlank()) {
            sendJson(output, 400, ApiAckResponse(false, "Missing websocket key"))
            return
        }
        val accept = try {
            val digest = MessageDigest.getInstance("SHA-1")
                .digest((key + WS_GUID).toByteArray(Charsets.US_ASCII))
            Base64.encodeToString(digest, Base64.NO_WRAP)
        } catch (_: Exception) {
            sendJson(output, 500, ApiAckResponse(false, "WebSocket handshake failed"))
            return
        }
        val handshake = buildString {
            append("HTTP/1.1 101 Switching Protocols\r\n")
            append("Upgrade: websocket\r\n")
            append("Connection: Upgrade\r\n")
            append("Sec-WebSocket-Accept: $accept\r\n")
            append("\r\n")
        }.toByteArray(Charsets.US_ASCII)
        output.write(handshake)
        output.flush()

        // 长连接期间不按普通 HTTP 的 60s soTimeout 断开；靠对端心跳与 EOF 退出。
        while (true) {
            val frame = runCatching { readWsFrame(input) }.getOrNull() ?: break
            when (frame.opcode) {
                WS_OP_TEXT -> applyWsControl(String(frame.payload, Charsets.UTF_8))
                WS_OP_PING -> writeWsFrame(output, WS_OP_PONG, frame.payload)
                WS_OP_PONG -> Unit
                WS_OP_CLOSE -> {
                    runCatching { writeWsFrame(output, WS_OP_CLOSE, frame.payload) }
                    break
                }
                else -> Unit
            }
        }
    }

    /** 解析客户端帧：桌面端发出的帧都带 mask，需要按 RFC6455 解码。 */
    private fun readWsFrame(input: InputStream): WsFrame? {
        val first = input.read()
        if (first < 0) return null
        val second = input.read()
        if (second < 0) return null
        val opcode = first and 0x0F
        val masked = (second and 0x80) != 0
        var length = second and 0x7F
        if (length == 126) {
            val ext = readExactBytes(input, 2)
            if (ext.size < 2) return null
            length = ((ext[0].toInt() and 0xFF) shl 8) or (ext[1].toInt() and 0xFF)
        } else if (length == 127) {
            val ext = readExactBytes(input, 8)
            if (ext.size < 8) return null
            // 只取低 32 位，控制消息远小于该上限
            length = 0
            for (i in 4 until 8) length = (length shl 8) or (ext[i].toInt() and 0xFF)
        }
        if (length < 0 || length > 1024 * 1024) return null
        val mask = if (masked) readExactBytes(input, 4) else null
        if (masked && (mask == null || mask.size < 4)) return null
        val payload = readExactBytes(input, length)
        if (payload.size < length) return null
        if (mask != null) {
            for (i in payload.indices) {
                payload[i] = (payload[i].toInt() xor (mask[i % 4].toInt() and 0xFF)).toByte()
            }
        }
        return WsFrame(opcode, payload)
    }

    /** 服务端帧不带 mask。 */
    private fun writeWsFrame(output: OutputStream, opcode: Int, payload: ByteArray) {
        val length = payload.size
        val header: ByteArray
        when {
            length < 126 -> {
                header = ByteArray(2)
                header[1] = length.toByte()
            }
            length <= 0xFFFF -> {
                header = ByteArray(4)
                header[1] = 126.toByte()
                header[2] = (length ushr 8).toByte()
                header[3] = length.toByte()
            }
            else -> {
                header = ByteArray(10)
                header[1] = 127.toByte()
                for (i in 0 until 8) {
                    header[2 + i] = (length.toLong() ushr (56 - 8 * i)).toByte()
                }
            }
        }
        header[0] = (0x80 or opcode).toByte()
        output.write(header)
        output.write(payload)
        output.flush()
    }

    /** 处理桌面端推送的 transfer-control：pause / resume / cancel，目标是接收中的文件。 */
    private suspend fun applyWsControl(text: String) {
        val obj = runCatching { json.parseToJsonElement(text).jsonObject }.getOrNull() ?: return
        if (obj.stringField("type") != "transfer-control") return
        val action = obj.stringField("action").orEmpty()
        val id = obj.stringField("id").orEmpty()
        if (id.isBlank()) return
        val message = messageDao.getMessage(id) ?: return
        when (action) {
            "pause" -> {
                chunkSessions[id]?.senderPaused = true
                if (message.direction == MessageDirection.INCOMING.name &&
                    message.transferStatus == TransferStatus.RECEIVING.name
                ) {
                    messageDao.finishTransfer(
                        messageId = id,
                        status = TransferStatus.PAUSED.name,
                        bytesTransferred = message.bytesTransferred,
                        completedChunks = message.completedChunks,
                    )
                }
            }
            "resume" -> {
                val session = chunkSessions[id]
                if (session != null) session.senderPaused = false
                if (message.direction == MessageDirection.INCOMING.name &&
                    message.transferStatus == TransferStatus.PAUSED.name &&
                    session?.interrupted != true
                ) {
                    messageDao.finishTransfer(
                        messageId = id,
                        status = TransferStatus.RECEIVING.name,
                        bytesTransferred = message.bytesTransferred,
                        completedChunks = message.completedChunks,
                    )
                }
            }
            "cancel" -> {
                cancelledUploads[id] = true
                val session = chunkSessions.remove(id)
                session?.let {
                    it.cancelled = true
                    it.tempDir.deleteRecursively()
                }
                if (message.direction == MessageDirection.INCOMING.name) {
                    messageDao.deleteMessage(id)
                }
            }
        }
    }

    companion object {
        private const val WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
        private const val WS_OP_TEXT = 0x1
        private const val WS_OP_CLOSE = 0x8
        private const val WS_OP_PING = 0x9
        private const val WS_OP_PONG = 0xA
    }
}
