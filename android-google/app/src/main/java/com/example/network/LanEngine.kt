package com.example.network

import com.example.R

import com.example.AppStrings

import android.content.Context
import android.media.RingtoneManager
import android.net.ConnectivityManager
import android.net.Network
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import com.example.data.local.AppDatabase
import com.example.data.local.MessageEntity
import com.example.data.local.OrderedMessage
import com.example.data.local.PeerEntity
import com.example.data.model.AccessEndedPayload
import com.example.data.model.AccessRequestCancelPayload
import com.example.data.model.AccessRequestPayload
import com.example.data.model.AccessRespondPayload
import com.example.data.model.AccessRevokePayload
import com.example.data.model.MessageDirection
import com.example.data.model.MessageType
import com.example.data.model.OutgoingBatch
import com.example.data.model.RemoteEntry
import com.example.data.model.RemoteListing
import com.example.data.model.TransferConstants
import com.example.data.model.TrustCancelPayload
import com.example.data.model.TrustRequestPayload
import com.example.data.model.TrustRespondPayload
import com.example.data.model.TrustRevokePayload
import com.example.data.model.TrustedPeerRecord
import com.example.data.model.TransferStatus
import com.example.data.prefs.UserPreferencesRepository
import com.example.data.prefs.UserProfile
import com.example.util.AccessRootsHelper
import com.example.util.AccessWriteResult
import com.example.util.FileHelper
import com.example.util.RemoteImportKind
import com.example.util.SafAccessHelper
import java.io.File
import java.security.SecureRandom
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

private const val KEY_PENDING_REVOCATIONS = "pending_codes"
private const val REMOTE_IMPORT_TOAST_DEBOUNCE_MS = 600L
private const val REMOTE_IMPORT_TOAST_MERGE_THRESHOLD = 3

data class IncomingNotificationEvent(
    val peer: PeerEntity,
    val preview: String,
)

/** 对方撤回消息时在聊天流中居中展示的提示 */
data class RecallNotice(
    val id: String,
    val text: String,
    val timestamp: Long,
)

/** 收到的绝对信任配对请求 */
data class IncomingTrustRequest(
    val requestId: String,
    val code: String,
    val fromDeviceCode: String,
    val fromName: String,
    val fromIp: String,
    val fromPort: Int,
    val receivedAt: Long,
)

enum class AbsoluteTrustStatus { WAITING, SUCCESS, FAILED }

enum class RemoteAccessStatus { REQUESTING, GRANTED, DENIED, REVOKED, FAILED }

/** 控制方本机维护的远程访问状态 */
data class RemoteAccessState(
    val peerId: String,
    val peerName: String,
    val status: RemoteAccessStatus,
    val roots: List<String> = emptyList(),
    val message: String? = null,
)

private data class PendingAccessRequest(
    val requestId: String,
    val peerDeviceCode: String,
    val peerName: String,
    val peerIp: String,
    val peerPort: Int,
)

/** 收到的远程访问申请 */
data class IncomingAccessRequest(
    val requestId: String,
    val fromDeviceCode: String,
    val fromName: String,
    val fromIp: String,
    val fromPort: Int,
    val receivedAt: Long,
)

/** 共享方保存的授权 */
private data class AccessGrant(
    val token: String,
    val roots: List<String>,
    val fromIp: String,
    val fromPort: Int,
)

private data class RemoteImportCounts(
    val files: Int = 0,
    val images: Int = 0,
    val videos: Int = 0,
    val audios: Int = 0,
    val documents: Int = 0,
) {
    fun plus(kind: RemoteImportKind): RemoteImportCounts = when (kind) {
        RemoteImportKind.FILE -> copy(files = files + 1)
        RemoteImportKind.IMAGE -> copy(images = images + 1)
        RemoteImportKind.VIDEO -> copy(videos = videos + 1)
        RemoteImportKind.AUDIO -> copy(audios = audios + 1)
        RemoteImportKind.DOCUMENT -> copy(documents = documents + 1)
    }
}

private data class RemoteImportSessionState(
    val messageId: String,
    val createdAt: Long,
    val counts: RemoteImportCounts,
)

private data class PendingImportToast(
    val folderLabel: String,
    val kind: RemoteImportKind,
)

/** 本机发起的绝对信任配对状态 */
data class AbsoluteTrustState(
    val requestId: String,
    val code: String,
    val peerDeviceCode: String,
    val peerName: String,
    val status: AbsoluteTrustStatus,
    val message: String? = null,
)

class LanEngine(context: Context) {

    private val appContext = context.applicationContext
    private val database = AppDatabase.getInstance(appContext)
    val peerDao = database.peerDao()
    val messageDao = database.messageDao()
    val prefs = UserPreferencesRepository(appContext)
    private val incomingRingtone by lazy {
        RingtoneManager.getRingtone(
            appContext,
            RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION),
        )
    }

    private val engineScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    @Volatile
    private var currentProfile = UserProfile(
        deviceCode = "",
        nickname = "",
        isOnboarded = false,
        avatarColorIndex = 0,
        messageSoundEnabled = true,
        backgroundServiceEnabled = true,
        notificationsEnabled = true,
    )

    private val _profileFlow = MutableStateFlow(currentProfile)
    val profileFlow: StateFlow<UserProfile> = _profileFlow.asStateFlow()

    private val _activeChatPeerCode = MutableStateFlow<String?>(null)
    val activeChatPeerCode: StateFlow<String?> = _activeChatPeerCode.asStateFlow()

    private val _isRunning = MutableStateFlow(false)
    val isRunning: StateFlow<Boolean> = _isRunning.asStateFlow()

    private val _localIps = MutableStateFlow<List<String>>(emptyList())
    val localIps: StateFlow<List<String>> = _localIps.asStateFlow()

    private val _boundHttpPort = MutableStateFlow(TransferConstants.HTTP_SERVER_PORT)
    val boundHttpPort: StateFlow<Int> = _boundHttpPort.asStateFlow()

    private val _incomingAlerts = MutableSharedFlow<IncomingNotificationEvent>(extraBufferCapacity = 16)
    val incomingAlerts: SharedFlow<IncomingNotificationEvent> = _incomingAlerts.asSharedFlow()

    private val _recallNotices = MutableStateFlow<Map<String, List<RecallNotice>>>(emptyMap())
    val recallNotices: StateFlow<Map<String, List<RecallNotice>>> = _recallNotices.asStateFlow()

    /** 聊天流中追加一条对方撤回提示，按设备归集并限量保留 */
    fun pushRecallNotice(peerDeviceCode: String, text: String) {
        val notice = RecallNotice(
            id = "notice-${UUID.randomUUID()}",
            text = text,
            timestamp = System.currentTimeMillis(),
        )
        _recallNotices.value = _recallNotices.value.toMutableMap().apply {
            this[peerDeviceCode] = (this[peerDeviceCode].orEmpty() + notice).takeLast(50)
        }
    }

    fun clearRecallNotices(peerDeviceCode: String) {
        _recallNotices.value = _recallNotices.value.toMutableMap().apply { remove(peerDeviceCode) }
    }

    private val _trustedPeers = MutableStateFlow<List<TrustedPeerRecord>>(emptyList())
    val trustedPeers: StateFlow<List<TrustedPeerRecord>> = _trustedPeers.asStateFlow()

    private val _peerAliases = MutableStateFlow<Map<String, String>>(emptyMap())
    val peerAliases: StateFlow<Map<String, String>> = _peerAliases.asStateFlow()

    private val _incomingTrustRequest = MutableStateFlow<IncomingTrustRequest?>(null)
    val incomingTrustRequest: StateFlow<IncomingTrustRequest?> = _incomingTrustRequest.asStateFlow()

    private val _absoluteTrustState = MutableStateFlow<AbsoluteTrustState?>(null)
    val absoluteTrustState: StateFlow<AbsoluteTrustState?> = _absoluteTrustState.asStateFlow()

    private val _remoteAccess = MutableStateFlow<Map<String, RemoteAccessState>>(emptyMap())
    val remoteAccess: StateFlow<Map<String, RemoteAccessState>> = _remoteAccess.asStateFlow()

    private val _incomingAccessRequest = MutableStateFlow<IncomingAccessRequest?>(null)
    val incomingAccessRequest: StateFlow<IncomingAccessRequest?> = _incomingAccessRequest.asStateFlow()

    private val _sharedAccessPeers = MutableStateFlow<Set<String>>(emptySet())
    val sharedAccessPeers: StateFlow<Set<String>> = _sharedAccessPeers.asStateFlow()

    private val _sharedAccessAlerts = MutableSharedFlow<String>(extraBufferCapacity = 8)
    val sharedAccessAlerts: SharedFlow<String> = _sharedAccessAlerts.asSharedFlow()

    private val pendingAccessRequests = ConcurrentHashMap<String, PendingAccessRequest>()
    private val incomingAccessRequests = ConcurrentHashMap<String, IncomingAccessRequest>()
    private val accessGrants = ConcurrentHashMap<String, AccessGrant>()
    private val remoteImportSessions = ConcurrentHashMap<String, RemoteImportSessionState>()
    private val remoteImportMutex = Mutex()
    private val importToastLock = Any()
    private val pendingImportToasts = ArrayList<PendingImportToast>()
    private var importToastJob: Job? = null

    private var absoluteTrustJob: Job? = null

    private val revokePrefs by lazy {
        appContext.getSharedPreferences("trust_revoke_pending", Context.MODE_PRIVATE)
    }

    private val httpServer = LanHttpServer(
        context = appContext,
        peerDao = peerDao,
        messageDao = messageDao,
        profileProvider = { currentProfile },
        activeChatPeerProvider = { _activeChatPeerCode.value },
        onIncomingAlert = { peer, preview ->
            _incomingAlerts.tryEmit(IncomingNotificationEvent(peer, preview))
        },
        onPeerRecall = { peerDeviceCode, text -> pushRecallNotice(peerDeviceCode, text) },
        onOutgoingTransferControl = { messageId, action, paused ->
            when (action) {
                "pause" -> if (paused) {
                    transferClient.pauseTransfer(messageId)
                } else {
                    transferClient.resumeTransfer(messageId)
                    engineScope.launch {
                        messageDao.getMessage(messageId)?.let { retrySendFile(it) }
                    }
                }
                "cancel" -> transferClient.cancelTransfer(messageId)
            }
        },
        onTrustRequest = { payload, remoteIp -> handleTrustRequestPayload(payload, remoteIp) },
        onTrustRespond = { payload -> handleTrustRespondPayload(payload) },
        onTrustCancel = { payload -> handleTrustCancelPayload(payload) },
        onTrustRevoke = { payload -> handleTrustRevokePayload(payload) },
        onAccessRespond = { payload -> handleAccessRespondPayload(payload) },
        onAccessRequest = { payload, remoteIp -> handleAccessRequestPayload(payload, remoteIp) },
        onAccessRequestCancel = { payload -> handleAccessRequestCancelPayload(payload) },
        onAccessRevoke = { payload -> handleAccessRevokePayload(payload) },
        onAccessEnded = { payload -> handleAccessEndedPayload(payload) },
        onAccessUploadCompleted = { token, peerDeviceCode, result ->
            handleAccessUploadCompleted(token, peerDeviceCode, result)
        },
        accessGrantProvider = { token -> accessGrantInfo(token) },
    )

    private val discoveryManager = LanDiscoveryManager(
        context = appContext,
        peerDao = peerDao,
        profileProvider = { currentProfile },
        httpPortProvider = { _boundHttpPort.value },
        onLocalIpsUpdated = { ips -> _localIps.value = ips },
    )

    private val connectivityManager by lazy {
        appContext.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
    }
    private var networkCallback: ConnectivityManager.NetworkCallback? = null
    private var networkRebindJob: Job? = null
    @Volatile
    private var lastNetwork: Network? = null

    val transferClient = LanTransferClient(
        context = appContext,
        peerDao = peerDao,
        messageDao = messageDao,
        profileProvider = { currentProfile },
        httpPortProvider = { _boundHttpPort.value },
    )

    init {
        engineScope.launch {
            prefs.ensureDeviceCodeInitialized()
            prefs.userProfileFlow.collect { profile ->
                currentProfile = profile
                _profileFlow.value = profile
            }
        }
        engineScope.launch {
            prefs.trustedPeersFlow.collect { list -> _trustedPeers.value = list }
        }
        engineScope.launch {
            prefs.peerAliasesFlow.collect { aliases -> _peerAliases.value = aliases }
        }
        engineScope.launch {
            val onlineCodes = mutableSetOf<String>()
            peerDao.observeAllPeers().collect { peers ->
                val nowOnline = peers.asSequence()
                    .filter { it.isOnline }
                    .map { it.deviceCode }
                    .toSet()
                val newlyOnline = nowOnline - onlineCodes
                onlineCodes.clear()
                onlineCodes.addAll(nowOnline)
                newlyOnline.forEach { deviceCode ->
                    if (deviceCode in pendingRevocations()) {
                        engineScope.launch { runCatching { sendRevocationIfPossible(deviceCode) } }
                    }
                    // 对方重新上线后补发离线期间未送达的文本
                    engineScope.launch {
                        val peer = peerDao.getPeer(deviceCode) ?: return@launch
                        runCatching { transferClient.flushPendingTexts(peer) }
                    }
                }
                val offlineCodes = peers.asSequence()
                    .filterNot { it.isOnline }
                    .map { it.deviceCode }
                    .toSet()
                val staleShared = accessGrants.keys.filter { it in offlineCodes }
                if (staleShared.isNotEmpty()) {
                    val removedGrants = staleShared.mapNotNull { code ->
                        accessGrants.remove(code)?.let { code to it }
                    }
                    removedGrants.forEach { (code, grant) ->
                        finishRemoteImportSession(grant.token)
                        recordShareEndedNotice(code)
                    }
                    publishSharedAccessPeers()
                    staleShared.forEach { code ->
                        val name = peers.firstOrNull { it.deviceCode == code }?.nickname
                        _sharedAccessAlerts.tryEmit(
                            AppStrings.get(
                                R.string.status_shared_access_peer_offline,
                                name?.takeIf { it.isNotBlank() }
                                    ?: AppStrings.get(R.string.label_other_device),
                            ),
                        )
                    }
                }
                if (offlineCodes.isNotEmpty()) {
                    val staleRequestIds = incomingAccessRequests
                        .filterValues { it.fromDeviceCode in offlineCodes }
                        .keys
                    if (staleRequestIds.isNotEmpty()) {
                        staleRequestIds.forEach { incomingAccessRequests.remove(it) }
                        if (_incomingAccessRequest.value?.fromDeviceCode in offlineCodes) {
                            _incomingAccessRequest.value = null
                        }
                    }
                }
                offlineCodes.forEach { deviceCode ->
                    if (_remoteAccess.value.containsKey(deviceCode)) {
                        val wasGranted =
                            _remoteAccess.value[deviceCode]?.status == RemoteAccessStatus.GRANTED ||
                                transferClient.remoteSession(deviceCode) != null
                        transferClient.clearRemoteSession(deviceCode)
                        _remoteAccess.value = _remoteAccess.value - deviceCode
                        if (wasGranted) recordShareEndedNotice(deviceCode)
                    }
                }
            }
        }
        _localIps.value = NetworkUtils.getLocalIpv4Addresses()
    }

    @Synchronized
    fun startNetworking() {
        if (_isRunning.value) return
        val port = httpServer.start(engineScope)
        _boundHttpPort.value = port
        discoveryManager.start(engineScope)
        _localIps.value = NetworkUtils.getLocalIpv4Addresses()
        _isRunning.value = true
        registerNetworkCallback()
    }

    @Synchronized
    fun stopNetworking() {
        if (!_isRunning.value) return
        unregisterNetworkCallback()
        discoveryManager.stop()
        httpServer.stop()
        pendingAccessRequests.clear()
        incomingAccessRequests.clear()
        accessGrants.values.forEach { finishRemoteImportSession(it.token) }
        accessGrants.clear()
        publishSharedAccessPeers()
        _incomingAccessRequest.value = null
        transferClient.clearAllRemoteSessions()
        _remoteAccess.value = emptyMap()
        _isRunning.value = false
        engineScope.launch {
            peerDao.markAllOffline()
        }
    }

    private fun registerNetworkCallback() {
        if (networkCallback != null) return
        val manager = connectivityManager ?: return
        val callback = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) {
                val previous = lastNetwork
                lastNetwork = network
                if (previous != null && previous != network) {
                    scheduleNetworkRebind()
                }
            }

            override fun onLost(network: Network) {
                if (lastNetwork == network) {
                    lastNetwork = null
                    scheduleNetworkRebind()
                }
            }
        }
        networkCallback = callback
        runCatching {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                manager.registerDefaultNetworkCallback(callback, Handler(Looper.getMainLooper()))
            } else {
                manager.registerDefaultNetworkCallback(callback)
            }
        }
    }

    private fun unregisterNetworkCallback() {
        networkRebindJob?.cancel()
        networkRebindJob = null
        networkCallback?.let { callback ->
            runCatching { connectivityManager?.unregisterNetworkCallback(callback) }
        }
        networkCallback = null
        lastNetwork = null
    }

    /** 切换 Wi-Fi 或断网重连后重建监听端口与 UDP 发现，避免旧 Socket 失效导致收不到消息 */
    private fun scheduleNetworkRebind() {
        networkRebindJob?.cancel()
        networkRebindJob = engineScope.launch {
            delay(1200)
            synchronized(this@LanEngine) {
                if (!_isRunning.value) return@launch
                discoveryManager.stop()
                httpServer.stop()
                _boundHttpPort.value = httpServer.start(engineScope)
                discoveryManager.start(engineScope)
                _localIps.value = NetworkUtils.getLocalIpv4Addresses()
            }
        }
    }

    @Synchronized
    fun playIncomingSound() {
        if (!currentProfile.messageSoundEnabled) return
        try {
            incomingRingtone?.let { ringtone ->
                if (ringtone.isPlaying) ringtone.stop()
                ringtone.play()
            }
        } catch (_: Exception) {
        }
    }

    fun setActiveChatPeer(deviceCode: String?) {
        _activeChatPeerCode.value = deviceCode
        if (deviceCode != null) {
            engineScope.launch {
                if (_activeChatPeerCode.value == deviceCode) {
                    peerDao.clearUnreadCount(deviceCode)
                }
            }
        }
    }

    fun observePeers(): Flow<List<PeerEntity>> = peerDao.observeAllPeers()

    fun observePeer(deviceCode: String): Flow<PeerEntity?> = peerDao.observePeer(deviceCode)

    fun observeMessagesFromCursor(
        deviceCode: String,
        afterTimestamp: Long,
        afterRowId: Long,
    ): Flow<List<OrderedMessage>> =
        messageDao.observeMessagesFromCursor(deviceCode, afterTimestamp, afterRowId)

    suspend fun getLatestMessagesPage(deviceCode: String, limit: Int): List<OrderedMessage> =
        messageDao.getLatestMessagesPage(deviceCode, limit)

    suspend fun getMessagesBefore(
        deviceCode: String,
        beforeTimestamp: Long,
        beforeRowId: Long,
        limit: Int,
    ): List<OrderedMessage> =
        messageDao.getMessagesBefore(deviceCode, beforeTimestamp, beforeRowId, limit)

    fun observeRecentFiles(): Flow<List<MessageEntity>> = messageDao.observeRecentFiles()

    fun observeMessage(messageId: String): Flow<MessageEntity?> =
        messageDao.observeMessage(messageId)

    fun observeImportantMessages(): Flow<List<MessageEntity>> =
        messageDao.observeImportantMessages()

    fun sendText(peer: PeerEntity, content: String) {
        val trimmed = content.trim()
        if (trimmed.isEmpty()) return
        engineScope.launch {
            transferClient.sendTextMessage(peer, trimmed)
        }
    }

    fun sendUris(peer: PeerEntity, uris: List<Uri>, overrideLocalPaths: Map<Uri, String> = emptyMap()) {
        if (uris.isEmpty()) return
        // 与桌面端 BATCH_FILE_COUNT_THRESHOLD = 5 保持一致：超过 5 个文件才归为一批
        val batch = if (uris.size > 5) {
            val folderName = overrideLocalPaths.values.firstOrNull()
                ?.let { File(it).parentFile?.name }
                ?.takeIf { it.isNotBlank() && it != "/" }
            OutgoingBatch(
                batchId = UUID.randomUUID().toString(),
                batchName = folderName ?: "Batch_${System.currentTimeMillis().toString(36).takeLast(6)}",
                batchTotal = uris.size,
            )
        } else {
            null
        }
        engineScope.launch {
            for (uri in uris) {
                transferClient.sendUriFile(peer, uri, overrideLocalPaths[uri], batch)
            }
        }
    }

    fun retrySendFile(message: MessageEntity) {
        if (message.direction != MessageDirection.OUTGOING.name) return
        engineScope.launch {
            val peer = peerDao.getPeer(message.peerDeviceCode) ?: return@launch
            transferClient.resendFile(peer, message)
        }
    }

    fun forwardMessage(peer: PeerEntity, message: MessageEntity) {
        engineScope.launch {
            transferClient.forwardMessage(peer, message)
        }
    }

    fun deleteMessage(peerDeviceCode: String, messageId: String, deleteFile: Boolean = false) {
        engineScope.launch {
            val message = if (deleteFile) messageDao.getMessage(messageId) else null
            messageDao.deleteMessage(messageId)
            refreshPeerLastMessage(peerDeviceCode)
            if (deleteFile && message != null) {
                FileHelper.deleteManagedLocalFile(appContext, message.localPath)
            }
        }
    }

    fun setTransferPaused(message: MessageEntity, paused: Boolean) {
        if (message.messageType == MessageType.TEXT.name) return
        engineScope.launch {
            val peer = peerDao.getPeer(message.peerDeviceCode)
            if (message.direction == MessageDirection.INCOMING.name) {
                if (peer == null) return@launch
                val result = transferClient.controlTransfer(peer, message.messageId, "pause", paused)
                if (result.isFailure) return@launch
                httpServer.setReceivePaused(message.messageId, paused)
            } else if (paused) {
                transferClient.pauseTransfer(message.messageId)
            } else {
                transferClient.resumeTransfer(message.messageId)
            }
            val current = messageDao.getMessage(message.messageId) ?: return@launch
            if (current.transferStatus != TransferStatus.SENDING.name &&
                current.transferStatus != TransferStatus.RECEIVING.name &&
                current.transferStatus != TransferStatus.PAUSED.name
            ) {
                return@launch
            }
            messageDao.finishTransfer(
                messageId = message.messageId,
                status = when {
                    paused -> TransferStatus.PAUSED.name
                    message.direction == MessageDirection.OUTGOING.name -> TransferStatus.SENDING.name
                    else -> TransferStatus.RECEIVING.name
                },
                bytesTransferred = current.bytesTransferred,
                completedChunks = current.completedChunks,
                errorMessage = if (paused) AppStrings.get(R.string.status_transfer_paused) else null,
            )
        }
    }

    fun cancelTransfer(message: MessageEntity) {
        if (message.messageType == MessageType.TEXT.name) return
        transferClient.cancelTransfer(message.messageId)
        httpServer.cancelTransfer(message.messageId)
        engineScope.launch {
            peerDao.getPeer(message.peerDeviceCode)?.let { peer ->
                runCatching { transferClient.controlTransfer(peer, message.messageId, "cancel") }
            }
            val current = messageDao.getMessage(message.messageId) ?: return@launch
            messageDao.finishTransfer(
                messageId = message.messageId,
                status = TransferStatus.CANCELLED.name,
                bytesTransferred = current.bytesTransferred,
                completedChunks = current.completedChunks,
                errorMessage = AppStrings.get(R.string.status_transfer_cancelled),
            )
        }
    }

    /** 撤回消息：先通知对端删除，再清理本地记录。 */
    fun recallMessage(peerDeviceCode: String, messageId: String) {
        engineScope.launch {
            runCatching {
                peerDao.getPeer(peerDeviceCode)?.let { peer ->
                    transferClient.recallMessage(peer, messageId)
                }
            }
            messageDao.deleteMessage(messageId)
            refreshPeerLastMessage(peerDeviceCode)
        }
    }

    /** 整批撤回：通知对端按 batchId 删除，并清理本地同批次消息。 */
    fun recallBatch(peerDeviceCode: String, batchId: String) {
        if (batchId.isBlank()) return
        engineScope.launch {
            runCatching {
                peerDao.getPeer(peerDeviceCode)?.let { peer ->
                    transferClient.recallBatch(peer, batchId)
                }
            }
            messageDao.deleteMessagesByBatch(batchId)
            refreshPeerLastMessage(peerDeviceCode)
        }
    }

    /** 批量暂停 / 取消 / 重试，与桌面端 batch 控制路由语义一致。 */
    fun batchControl(
        peerDeviceCode: String,
        batchId: String,
        action: String,
        paused: Boolean = true,
    ) {
        if (batchId.isBlank()) return
        engineScope.launch {
            val peer = peerDao.getPeer(peerDeviceCode) ?: return@launch
            runCatching { transferClient.batchControl(peer, batchId, action, paused) }
            val status = when (action) {
                "pause" -> if (paused) TransferStatus.PAUSED.name else TransferStatus.RECEIVING.name
                "cancel" -> TransferStatus.FAILED.name
                "retry" -> TransferStatus.PENDING.name
                else -> return@launch
            }
            messageDao.setBatchTransferStatus(batchId, status)
        }
    }

    /** 清空全部消息（所有会话），并重置各会话的最后一条消息预览。 */
    fun clearAllMessages(deleteFiles: Boolean = false) {
        engineScope.launch {
            val files = if (deleteFiles) messageDao.getAllFileMessages() else emptyList()
            messageDao.clearAllMessages()
            peerDao.resetAllPeersLastMessage()
            _recallNotices.value = emptyMap()
            files.forEach { message ->
                FileHelper.deleteManagedLocalFile(appContext, message.localPath)
            }
        }
    }

    /**
     * 清理断点续传与传输临时文件，不删除最近文件。
     * 被消息引用的本地文件一律保留，避免清空缓存后文件记录变成空壳。
     */
    suspend fun clearTransferCache(): Boolean {
        httpServer.clearChunkSessions()
        val protectedPaths = runCatching { messageDao.getAllFileMessages() }
            .getOrDefault(emptyList())
            .mapNotNull { message -> message.localPath.takeIf { it.isNotBlank() } }
            .mapNotNull { path ->
                val raw = Uri.parse(path).path ?: path
                runCatching { File(raw).canonicalPath }.getOrNull()
            }
            .toSet()

        val cacheDir = appContext.cacheDir
        val targets = mutableListOf<File>()
        File(cacheDir, "chunk_tmp").let { if (it.exists()) targets += it }
        File(cacheDir, "outgoing_apps").let { if (it.exists()) targets += it }
        cacheDir.listFiles { file -> file.isFile && file.name.startsWith("outgoing_") }
            ?.let { targets += it }

        var allDeleted = true
        targets.forEach { target ->
            if (!deleteCacheEntry(target, protectedPaths)) allDeleted = false
        }
        return allDeleted
    }

    private fun deleteCacheEntry(file: File, protectedPaths: Set<String>): Boolean {
        val canonical = runCatching { file.canonicalPath }.getOrNull()
        if (canonical != null && canonical in protectedPaths) return true
        if (file.isDirectory) {
            var ok = true
            file.listFiles()?.forEach { child ->
                if (!deleteCacheEntry(child, protectedPaths)) ok = false
            }
            if (!ok) return false
            return file.listFiles().isNullOrEmpty() && file.delete()
        }
        return !file.exists() || runCatching { file.delete() }.getOrDefault(false)
    }

    /** 清除本机全部应用数据（消息、设备、信任关系、设置），用于重置应用。 */
    suspend fun resetAllData() {
        runCatching { messageDao.clearAllMessages() }
        runCatching { peerDao.clearAllPeers() }
        runCatching { prefs.clearAll() }
        listOf("trust_revoke_pending", "saf_roots", "app_settings").forEach { name ->
            appContext.getSharedPreferences(name, Context.MODE_PRIVATE).edit().clear().commit()
        }
    }

    /** 恢复旧设备码；广播与 HTTP 身份由 profileProvider 读取，下一次广播即生效。 */
    suspend fun restoreDeviceCode(deviceCode: String): Boolean {
        val normalized = deviceCode.trim().filter { it.isDigit() }
        if (normalized.length != 9) return false
        val profile = runCatching { prefs.restoreDeviceCode(normalized) }.getOrNull() ?: return false
        currentProfile = profile
        _profileFlow.value = profile
        return true
    }

    /**
     * 删除某设备会话对应的文件副本：只删应用私有目录内的文件，跳过仍被其他设备会话引用的路径，
     * 并在清空后移除变空的设备专属文件夹。接收根目录本身永不删除。
     */
    private suspend fun deleteFilesForPeer(peerDeviceCode: String) {
        val fileMessages = messageDao.getFileMessagesForPeer(peerDeviceCode)
        // 先暂停该设备进行中的发送，避免文件删掉后又被上传线程写回
        fileMessages.forEach { message ->
            if (message.direction == MessageDirection.OUTGOING.name &&
                message.transferStatus == TransferStatus.SENDING.name
            ) {
                transferClient.pauseTransfer(message.messageId)
            }
        }
        val affectedDirs = mutableSetOf<File>()
        fileMessages.forEach { message ->
            val path = message.localPath
            if (path.isBlank() || path.startsWith("content://", ignoreCase = true)) return@forEach
            if (messageDao.countOtherReferencesToPath(path, peerDeviceCode) > 0) return@forEach
            val dir = runCatching { File(path).parentFile }.getOrNull()
            if (FileHelper.deleteManagedLocalFile(appContext, path) && dir != null) {
                affectedDirs += dir
            }
        }
        affectedDirs.forEach { dir -> FileHelper.deleteEmptyDeviceDir(appContext, dir) }
    }

    /** 清空指定会话的消息，并重置该设备的消息预览；可选同时删除该设备对应的文件副本。 */
    fun clearChat(peerDeviceCode: String, deleteFiles: Boolean = false) {
        engineScope.launch {
            if (deleteFiles) deleteFilesForPeer(peerDeviceCode)
            messageDao.clearChat(peerDeviceCode)
            clearRecallNotices(peerDeviceCode)
            refreshPeerLastMessage(peerDeviceCode)
        }
    }

    /** 删除设备记录，可选同时清空该设备的聊天记录与对应文件。 */
    fun deletePeer(deviceCode: String, deleteMessages: Boolean, deleteFiles: Boolean = false) {
        engineScope.launch {
            if (deleteMessages) {
                if (deleteFiles) deleteFilesForPeer(deviceCode)
                messageDao.clearChat(deviceCode)
                clearRecallNotices(deviceCode)
            }
            peerDao.deletePeer(deviceCode)
            // 设备删除后清除别名，避免重新发现时旧别名静默恢复
            prefs.setPeerAlias(deviceCode, "")
        }
    }

    private suspend fun refreshPeerLastMessage(peerDeviceCode: String) {
        val last = messageDao.getLastMessageForPeer(peerDeviceCode)
        if (last != null) {
            peerDao.updateLastMessage(peerDeviceCode, messagePreview(last), last.timestamp, false)
        } else {
            peerDao.updateLastMessage(peerDeviceCode, "", 0L, false)
        }
    }

    fun setMessageImportant(messageId: String, important: Boolean) {
        engineScope.launch {
            messageDao.setMessageImportant(messageId, important)
        }
    }

    private fun messagePreview(message: MessageEntity): String = when (message.messageType) {
        MessageType.TEXT.name -> message.textContent.replace("\n", " ").take(60)
        MessageType.REMOTE_IMPORT.name -> message.textContent.replace("\n", " ").take(60)
        MessageType.SHARE_ENDED.name -> message.textContent.replace("\n", " ").take(60)
        MessageType.IMAGE.name -> AppStrings.get(R.string.preview_image, message.fileName).take(60)
        MessageType.VIDEO.name -> AppStrings.get(R.string.preview_video, message.fileName).take(60)
        else -> AppStrings.get(R.string.preview_file, message.fileName).take(60)
    }

    suspend fun probePeerByIp(ip: String, port: Int = TransferConstants.HTTP_SERVER_PORT): Result<PeerEntity> {
        return discoveryManager.probePeerByIp(ip, port)
    }

    suspend fun completeOnboarding(nickname: String) {
        prefs.completeOnboarding(nickname)
    }

    suspend fun updateNickname(nickname: String) {
        prefs.updateNickname(nickname)
    }

    suspend fun updateMessageSoundEnabled(enabled: Boolean) {
        prefs.updateMessageSoundEnabled(enabled)
    }

    suspend fun updateBackgroundServiceEnabled(enabled: Boolean) {
        prefs.updateBackgroundServiceEnabled(enabled)
    }

    suspend fun updateNotificationsEnabled(enabled: Boolean) {
        prefs.updateNotificationsEnabled(enabled)
    }

    fun setPeerAlias(deviceCode: String, alias: String) {
        engineScope.launch { prefs.setPeerAlias(deviceCode, alias) }
    }

    fun setTrustLevel(deviceCode: String, nickname: String, level: Int) {
        engineScope.launch {
            val previous = _trustedPeers.value.firstOrNull { it.deviceCode == deviceCode }?.level ?: 0
            prefs.setTrustLevel(deviceCode, nickname, level)
            if (level == 0 && previous > 0) {
                revokeRemoteAccessFor(deviceCode, AppStrings.get(R.string.status_trust_revoked))
                markPendingRevocation(deviceCode)
                if (peerDao.getPeer(deviceCode)?.isOnline == true) {
                    var attempts = 3
                    while (attempts > 0) {
                        if (sendRevocationIfPossible(deviceCode)) break
                        attempts--
                        if (attempts > 0) delay(3_000L)
                    }
                }
            }
        }
    }

    /** 取消信任后通知在线设备；失败时保留待同步记录，等设备下次上线再发 */
    private suspend fun sendRevocationIfPossible(deviceCode: String): Boolean {
        val peer = peerDao.getPeer(deviceCode) ?: return false
        if (!peer.isOnline || peer.ipAddress.isBlank()) return false
        val success = transferClient.revokeTrust(peer).isSuccess
        if (success) clearPendingRevocation(deviceCode)
        return success
    }

    private fun pendingRevocations(): Set<String> =
        revokePrefs.getStringSet(KEY_PENDING_REVOCATIONS, emptySet()).orEmpty()

    private fun markPendingRevocation(deviceCode: String) {
        val pending = pendingRevocations().toMutableSet().apply { add(deviceCode) }
        revokePrefs.edit().putStringSet(KEY_PENDING_REVOCATIONS, pending).apply()
    }

    private fun clearPendingRevocation(deviceCode: String) {
        val pending = pendingRevocations().toMutableSet().apply { remove(deviceCode) }
        revokePrefs.edit().putStringSet(KEY_PENDING_REVOCATIONS, pending).apply()
    }

    /** 取消信任后同时终止远程访问，避免旧授权继续可用 */
    private suspend fun revokeRemoteAccessFor(deviceCode: String, reason: String) {
        val removedGrant = accessGrants.remove(deviceCode)
        removedGrant?.let { finishRemoteImportSession(it.token) }
        publishSharedAccessPeers()
        var hadRemoteSession = false
        transferClient.remoteSession(deviceCode)?.let { session ->
            hadRemoteSession = true
            transferClient.revokeRemoteAccess(session, currentProfile.deviceCode)
            transferClient.clearRemoteSession(deviceCode)
        }
        if (_remoteAccess.value.containsKey(deviceCode)) {
            if (_remoteAccess.value[deviceCode]?.status == RemoteAccessStatus.GRANTED) {
                hadRemoteSession = true
            }
            updateRemoteAccessState(deviceCode, RemoteAccessStatus.REVOKED, message = reason)
        }
        if (removedGrant != null || hadRemoteSession) {
            recordShareEndedNotice(deviceCode)
        }
    }

    /** 向在线设备发起绝对信任配对 */
    fun startAbsoluteTrust(peer: PeerEntity) {
        if (!peer.isOnline) return
        absoluteTrustJob?.cancel()
        val code = (1000 + SecureRandom().nextInt(9000)).toString()
        val requestId = UUID.randomUUID().toString()
        _absoluteTrustState.value = AbsoluteTrustState(
            requestId = requestId,
            code = code,
            peerDeviceCode = peer.deviceCode,
            peerName = peer.nickname,
            status = AbsoluteTrustStatus.WAITING,
        )
        absoluteTrustJob = engineScope.launch {
            val sent = transferClient.sendTrustRequest(peer, requestId, code)
            if (sent.isFailure) {
                val current = _absoluteTrustState.value
                if (current?.requestId == requestId &&
                    current.status == AbsoluteTrustStatus.WAITING
                ) {
                    _absoluteTrustState.value = current.copy(
                        status = AbsoluteTrustStatus.FAILED,
                        message = AppStrings.get(R.string.error_cannot_connect_peer),
                    )
                }
                return@launch
            }
            delay(120_000L)
            val current = _absoluteTrustState.value
            if (current?.requestId == requestId && current.status == AbsoluteTrustStatus.WAITING) {
                _absoluteTrustState.value = current.copy(
                    status = AbsoluteTrustStatus.FAILED,
                    message = AppStrings.get(R.string.error_timeout_retry),
                )
                transferClient.cancelTrustRequest(peer, requestId)
            }
        }
    }

    /** 取消本机发起的配对请求 */
    fun cancelAbsoluteTrust() {
        val current = _absoluteTrustState.value ?: return
        absoluteTrustJob?.cancel()
        absoluteTrustJob = null
        _absoluteTrustState.value = null
        if (current.status == AbsoluteTrustStatus.WAITING) {
            engineScope.launch {
                peerDao.getPeer(current.peerDeviceCode)?.let { peer ->
                    transferClient.cancelTrustRequest(peer, current.requestId)
                }
            }
        }
    }

    /** 关闭配对结果弹窗 */
    fun dismissAbsoluteTrust() {
        absoluteTrustJob?.cancel()
        absoluteTrustJob = null
        _absoluteTrustState.value = null
    }

    /** 被请求方输入验证码：匹配后建立双向绝对信任 */
    suspend fun respondTrustRequest(
        requestId: String,
        inputCode: String,
        accept: Boolean,
    ): String? {
        val pending = _incomingTrustRequest.value ?: return AppStrings.get(R.string.error_pairing_expired)
        if (pending.requestId != requestId) return AppStrings.get(R.string.error_pairing_expired)
        if (accept && pending.code != inputCode.trim()) return AppStrings.get(R.string.error_invalid_code)

        if (pending.fromPort > 0) {
            val target = PeerEntity(
                deviceCode = pending.fromDeviceCode,
                nickname = pending.fromName,
                ipAddress = pending.fromIp,
                httpPort = pending.fromPort,
                platform = "desktop",
                lastSeenAt = System.currentTimeMillis(),
                isOnline = true,
            )
            val result = transferClient.sendTrustRespond(target, requestId, accept)
            if (accept && result.isFailure) return AppStrings.get(R.string.error_cannot_notify_peer)
        } else if (accept) {
            return AppStrings.get(R.string.error_peer_address_unknown)
        }

        _incomingTrustRequest.value = null
        if (accept) {
            prefs.setTrustLevel(pending.fromDeviceCode, pending.fromName, 2)
        }
        return null
    }

    private suspend fun handleTrustRequestPayload(payload: TrustRequestPayload, remoteIp: String) {
        val now = System.currentTimeMillis()
        val existing = peerDao.getPeer(payload.from)
        val name = payload.fromName.ifBlank { existing?.nickname ?: remoteIp }
        val ip = payload.fromIp.ifBlank { remoteIp }
        peerDao.upsertPeer(
            PeerEntity(
                deviceCode = payload.from,
                nickname = name,
                ipAddress = ip,
                httpPort = payload.fromPort.takeIf { it > 0 }
                    ?: existing?.httpPort
                    ?: TransferConstants.DESKTOP_HTTP_PORT,
                platform = existing?.platform ?: "desktop",
                lastSeenAt = now,
                isOnline = true,
                unreadCount = existing?.unreadCount ?: 0,
                lastMessagePreview = existing?.lastMessagePreview ?: "",
                lastMessageTime = existing?.lastMessageTime ?: 0L,
            ),
        )
        _incomingTrustRequest.value = IncomingTrustRequest(
            requestId = payload.requestId,
            code = payload.code,
            fromDeviceCode = payload.from,
            fromName = name,
            fromIp = ip,
            fromPort = payload.fromPort,
            receivedAt = now,
        )
    }

    private suspend fun handleTrustRespondPayload(payload: TrustRespondPayload) {
        val current = _absoluteTrustState.value ?: return
        if (current.requestId != payload.requestId) return
        // 发起方始终按本机发起时记录的对端设备码落到绝对信任，避免因响应包设备码不一致而漏设
        val peerCode = current.peerDeviceCode.ifBlank { payload.from }
        if (peerCode.isBlank()) return
        absoluteTrustJob?.cancel()
        absoluteTrustJob = null
        if (payload.approved) {
            prefs.setTrustLevel(
                peerCode,
                payload.fromName.ifBlank { current.peerName },
                2,
            )
            _absoluteTrustState.value = current.copy(status = AbsoluteTrustStatus.SUCCESS)
        } else {
            _absoluteTrustState.value = current.copy(
                status = AbsoluteTrustStatus.FAILED,
                message = AppStrings.get(R.string.error_pairing_rejected),
            )
        }
    }

    private suspend fun handleTrustCancelPayload(payload: TrustCancelPayload) {
        val current = _incomingTrustRequest.value ?: return
        if (current.requestId == payload.requestId &&
            current.fromDeviceCode == payload.from
        ) {
            _incomingTrustRequest.value = null
        }
    }

    /** 对方取消信任：本机同步取消，不需要确认 */
    private suspend fun handleTrustRevokePayload(payload: TrustRevokePayload) {
        if (payload.from.isBlank()) return
        prefs.setTrustLevel(payload.from, payload.fromName, 0)
        clearPendingRevocation(payload.from)
        revokeRemoteAccessFor(payload.from, AppStrings.get(R.string.error_trust_cancelled_peer))
        if (_incomingTrustRequest.value?.fromDeviceCode == payload.from) {
            _incomingTrustRequest.value = null
        }
        val absolute = _absoluteTrustState.value
        if (absolute != null && absolute.peerDeviceCode == payload.from) {
            absoluteTrustJob?.cancel()
            absoluteTrustJob = null
            _absoluteTrustState.value = null
        }
    }

    private fun updateRemoteAccess(state: RemoteAccessState) {
        _remoteAccess.value = _remoteAccess.value + (state.peerId to state)
    }

    private fun updateRemoteAccessState(
        peerId: String,
        status: RemoteAccessStatus,
        roots: List<String> = emptyList(),
        message: String? = null,
    ) {
        val name = _remoteAccess.value[peerId]?.peerName.orEmpty()
        updateRemoteAccess(RemoteAccessState(peerId, name, status, roots, message))
    }

    /** 发起远程文件访问申请；授权结果通过 remoteAccess 状态返回。 */
    fun startRemoteAccess(peer: PeerEntity) {
        if (!peer.isOnline) return
        val current = _remoteAccess.value[peer.deviceCode]
        if (current?.status == RemoteAccessStatus.REQUESTING ||
            current?.status == RemoteAccessStatus.GRANTED
        ) {
            return
        }

        val requestId = UUID.randomUUID().toString()
        pendingAccessRequests[requestId] = PendingAccessRequest(
            requestId = requestId,
            peerDeviceCode = peer.deviceCode,
            peerName = peer.nickname,
            peerIp = peer.ipAddress,
            peerPort = peer.httpPort,
        )
        updateRemoteAccess(
            RemoteAccessState(
                peerId = peer.deviceCode,
                peerName = peer.nickname,
                status = RemoteAccessStatus.REQUESTING,
            ),
        )

        engineScope.launch {
            val sent = transferClient.requestRemoteAccess(peer, requestId)
            if (sent.isFailure) {
                pendingAccessRequests.remove(requestId)
                updateRemoteAccessState(
                    peer.deviceCode,
                    RemoteAccessStatus.FAILED,
                    message = AppStrings.get(R.string.error_cannot_connect_peer),
                )
                return@launch
            }
            delay(30_000L)
            if (pendingAccessRequests.remove(requestId) != null) {
                updateRemoteAccessState(
                    peer.deviceCode,
                    RemoteAccessStatus.FAILED,
                    message = AppStrings.get(R.string.error_authorization_timeout),
                )
            }
        }
    }

    fun stopRemoteAccess(peerDeviceCode: String) {
        val session = transferClient.remoteSession(peerDeviceCode)
        val cancelledRequests = pendingAccessRequests.values
            .filter { it.peerDeviceCode == peerDeviceCode }
        pendingAccessRequests.keys.toList().forEach { key ->
            if (pendingAccessRequests[key]?.peerDeviceCode == peerDeviceCode) {
                pendingAccessRequests.remove(key)
            }
        }
        transferClient.clearRemoteSession(peerDeviceCode)
        _remoteAccess.value = _remoteAccess.value - peerDeviceCode
        if (session != null) {
            recordShareEndedNotice(peerDeviceCode)
            engineScope.launch {
                transferClient.revokeRemoteAccess(session, currentProfile.deviceCode)
            }
        }
        cancelledRequests.forEach { pending ->
            engineScope.launch {
                transferClient.cancelRemoteAccessRequest(
                    peerIp = pending.peerIp,
                    peerPort = pending.peerPort,
                    requestId = pending.requestId,
                    from = currentProfile.deviceCode,
                )
            }
        }
    }

    suspend fun listRemoteAccess(peerDeviceCode: String, path: String): Result<RemoteListing> {
        val session = transferClient.remoteSession(peerDeviceCode)
            ?: return Result.failure(IllegalStateException(AppStrings.get(R.string.error_remote_not_authorized)))
        val result = transferClient.fetchRemoteListing(session, path)
        handleRemoteAccessFailure(peerDeviceCode, result)
        return result
    }

    suspend fun downloadRemoteAccessFile(
        peerDeviceCode: String,
        entry: RemoteEntry,
        onProgress: (downloaded: Long, total: Long) -> Unit,
        preview: Boolean = false,
    ): Result<File> {
        val session = transferClient.remoteSession(peerDeviceCode)
            ?: return Result.failure(IllegalStateException(AppStrings.get(R.string.error_remote_not_authorized)))
        val targetDir = if (preview) {
            File(appContext.cacheDir, "remote_preview").apply { mkdirs() }
        } else {
            null
        }
        val result = transferClient.downloadRemoteFile(session, entry, onProgress, targetDir)
        handleRemoteAccessFailure(peerDeviceCode, result)
        return result
    }

    suspend fun importRemoteAccessFile(
        peerDeviceCode: String,
        targetPath: String,
        uri: Uri,
        onProgress: (sent: Long, total: Long) -> Unit,
    ): Result<Unit> {
        val session = transferClient.remoteSession(peerDeviceCode)
            ?: return Result.failure(IllegalStateException(AppStrings.get(R.string.error_remote_not_authorized)))
        val meta = FileHelper.queryUriMeta(appContext.contentResolver, uri)
        val result = transferClient.uploadAccessFile(
            session,
            targetPath,
            uri,
            meta.displayName,
            meta.sizeBytes,
            meta.mimeType,
            onProgress,
        )
        handleRemoteAccessFailure(peerDeviceCode, result)
        return result
    }

    private fun handleRemoteAccessFailure(peerDeviceCode: String, result: Result<*>) {
        if (result.exceptionOrNull() is RemoteAccessRevokedException) {
            val hadSession = transferClient.remoteSession(peerDeviceCode) != null ||
                _remoteAccess.value[peerDeviceCode]?.status == RemoteAccessStatus.GRANTED
            transferClient.clearRemoteSession(peerDeviceCode)
            updateRemoteAccessState(
                peerDeviceCode,
                RemoteAccessStatus.REVOKED,
                message = AppStrings.get(R.string.error_access_revoked),
            )
            if (hadSession) recordShareEndedNotice(peerDeviceCode)
        }
    }

    private suspend fun handleAccessRespondPayload(payload: AccessRespondPayload) {
        val pending = pendingAccessRequests.remove(payload.requestId) ?: return
        if (pending.peerDeviceCode != payload.from) return

        if (!payload.approved) {
            updateRemoteAccessState(
                pending.peerDeviceCode,
                RemoteAccessStatus.DENIED,
                message = AppStrings.get(R.string.error_access_denied),
            )
            return
        }
        if (payload.token.isBlank() || payload.roots.isEmpty()) {
            updateRemoteAccessState(
                pending.peerDeviceCode,
                RemoteAccessStatus.DENIED,
                message = AppStrings.get(R.string.error_incomplete_authorization),
            )
            return
        }

        transferClient.bindRemoteSession(
            pending.peerDeviceCode,
            RemoteAccessSession(
                token = payload.token,
                roots = payload.roots,
                peerIp = pending.peerIp,
                peerPort = pending.peerPort,
            ),
        )
        updateRemoteAccessState(
            pending.peerDeviceCode,
            RemoteAccessStatus.GRANTED,
            roots = payload.roots,
        )
    }

    private suspend fun handleAccessRequestPayload(payload: AccessRequestPayload, remoteIp: String) {
        val now = System.currentTimeMillis()
        incomingAccessRequests.keys.toList().forEach { key ->
            val item = incomingAccessRequests[key] ?: return@forEach
            if (now - item.receivedAt > 300_000L || item.fromDeviceCode == payload.from) {
                incomingAccessRequests.remove(key)
            }
        }

        val existing = peerDao.getPeer(payload.from)
        val name = payload.fromName.ifBlank { existing?.nickname ?: remoteIp }
        val ip = payload.fromIp.ifBlank { remoteIp }
        peerDao.upsertPeer(
            PeerEntity(
                deviceCode = payload.from,
                nickname = name,
                ipAddress = ip,
                httpPort = payload.fromPort.takeIf { it > 0 }
                    ?: existing?.httpPort
                    ?: TransferConstants.DESKTOP_HTTP_PORT,
                platform = existing?.platform ?: "desktop",
                lastSeenAt = now,
                isOnline = true,
                unreadCount = existing?.unreadCount ?: 0,
                lastMessagePreview = existing?.lastMessagePreview ?: "",
                lastMessageTime = existing?.lastMessageTime ?: 0L,
            ),
        )

        val request = IncomingAccessRequest(
            requestId = payload.requestId,
            fromDeviceCode = payload.from,
            fromName = name,
            fromIp = ip,
            fromPort = payload.fromPort.takeIf { it > 0 }
                ?: existing?.httpPort
                ?: TransferConstants.DESKTOP_HTTP_PORT,
            receivedAt = now,
        )
        incomingAccessRequests[request.requestId] = request
        _incomingAccessRequest.value = request
    }

    /** 控制方取消了尚未授权的访问申请：立即关闭本机访问请求弹窗 */
    private fun handleAccessRequestCancelPayload(payload: AccessRequestCancelPayload) {
        if (payload.requestId.isBlank()) return
        incomingAccessRequests.remove(payload.requestId)
        val current = _incomingAccessRequest.value ?: return
        if (current.requestId == payload.requestId ||
            (payload.from.isNotBlank() && current.fromDeviceCode == payload.from)
        ) {
            _incomingAccessRequest.value = null
        }
    }

    /** 共享方处理访问申请；返回 null 表示成功，否则为错误提示 */
    suspend fun respondAccessRequest(
        requestId: String,
        approved: Boolean,
        roots: List<String>,
    ): String? {
        val pending = incomingAccessRequests[requestId] ?: return AppStrings.get(R.string.error_access_request_expired)
        if (pending.fromPort <= 0) return AppStrings.get(R.string.error_peer_address_unknown)

        val normalizedRoots = if (approved) {
            roots.map { it.trim() }
                .filter { isAllowedAccessRoot(it) }
                .distinct()
        } else {
            emptyList()
        }
        if (approved && normalizedRoots.isEmpty()) return AppStrings.get(R.string.error_select_shared_content)

        val profile = currentProfile
        val token = if (approved) UUID.randomUUID().toString() else ""
        val payload = AccessRespondPayload(
            requestId = requestId,
            approved = approved,
            from = profile.deviceCode,
            fromName = profile.nickname.ifBlank { "Android" },
            fromIp = NetworkUtils.getLocalIpv4Addresses().firstOrNull().orEmpty(),
            token = token,
            roots = normalizedRoots,
            ts = System.currentTimeMillis(),
        )
        val sent = transferClient.sendAccessRespond(pending.fromIp, pending.fromPort, payload)
        if (sent.isFailure) return AppStrings.get(R.string.error_cannot_notify_peer)

        incomingAccessRequests.remove(requestId)
        if (_incomingAccessRequest.value?.requestId == requestId) {
            _incomingAccessRequest.value = null
        }
        if (approved) {
            accessGrants.put(
                pending.fromDeviceCode,
                AccessGrant(
                    token = token,
                    roots = normalizedRoots,
                    fromIp = pending.fromIp,
                    fromPort = pending.fromPort,
                ),
            )?.let { finishRemoteImportSession(it.token) }
        } else {
            accessGrants.remove(pending.fromDeviceCode)?.let { finishRemoteImportSession(it.token) }
        }
        publishSharedAccessPeers()
        return null
    }

    private fun handleAccessRevokePayload(payload: AccessRevokePayload) {
        val grant = accessGrants[payload.from] ?: return
        if (payload.token.isBlank() || grant.token == payload.token) {
            accessGrants.remove(payload.from)
            finishRemoteImportSession(grant.token)
            publishSharedAccessPeers()
            recordShareEndedNotice(payload.from)
        }
    }

    /** 共享方主动停止共享：控制方立即结束会话 */
    private fun handleAccessEndedPayload(payload: AccessEndedPayload) {
        if (!_remoteAccess.value.containsKey(payload.from)) return
        val session = transferClient.remoteSession(payload.from) ?: return
        if (payload.token.isNotBlank() && session.token != payload.token) return
        transferClient.clearRemoteSession(payload.from)
        updateRemoteAccessState(
            payload.from,
            RemoteAccessStatus.REVOKED,
            message = AppStrings.get(R.string.error_access_revoked),
        )
        recordShareEndedNotice(payload.from)
    }

    /** 共享方主动断开控制方的远程访问 */
    suspend fun endSharedAccess(peerDeviceCode: String) {
        val grant = accessGrants.remove(peerDeviceCode) ?: return
        finishRemoteImportSession(grant.token)
        publishSharedAccessPeers()
        recordShareEndedNotice(peerDeviceCode)
        val peer = peerDao.getPeer(peerDeviceCode)
        val peerIp = grant.fromIp.ifBlank { peer?.ipAddress ?: "" }
        val peerPort = if (grant.fromPort > 0) grant.fromPort else (peer?.httpPort ?: 0)
        if (peerIp.isBlank() || peerPort <= 0) return
        transferClient.sendAccessEnded(
            peerIp = peerIp,
            peerPort = peerPort,
            payload = AccessEndedPayload(
                from = currentProfile.deviceCode,
                token = grant.token,
            ),
        )
    }

    private fun publishSharedAccessPeers() {
        _sharedAccessPeers.value = accessGrants.keys.toSet()
    }

    /** 共享结束：在对方聊天流中插入一条居中标签消息 */
    private fun recordShareEndedNotice(peerDeviceCode: String) {
        if (peerDeviceCode.isBlank()) return
        engineScope.launch {
            val now = System.currentTimeMillis()
            val last = messageDao.getLastMessageForPeer(peerDeviceCode)
            if (last != null &&
                last.messageType == MessageType.SHARE_ENDED.name &&
                now - last.timestamp < 1000L
            ) {
                return@launch
            }
            val peer = peerDao.getPeer(peerDeviceCode)
            val text = AppStrings.get(R.string.status_share_ended)
            messageDao.upsertMessage(
                MessageEntity(
                    messageId = UUID.randomUUID().toString(),
                    peerDeviceCode = peerDeviceCode,
                    direction = MessageDirection.INCOMING.name,
                    messageType = MessageType.SHARE_ENDED.name,
                    textContent = text,
                    transferStatus = TransferStatus.COMPLETED.name,
                    timestamp = now,
                    senderName = peer?.nickname.orEmpty(),
                ),
            )
            peerDao.updateLastMessage(peerDeviceCode, text, now, false)
        }
    }

    private fun accessGrantInfo(token: String): AccessGrantInfo? {
        if (token.isBlank()) return null
        val entry = accessGrants.entries.firstOrNull { it.value.token == token } ?: return null
        return AccessGrantInfo(
            peerDeviceCode = entry.key,
            roots = entry.value.roots,
        )
    }

    /** 控制方通过远程访问向本机迁入文件完成后：聚合聊天卡片并排队 toast */
    private suspend fun handleAccessUploadCompleted(
        token: String,
        peerDeviceCode: String,
        result: AccessWriteResult,
    ) {
        remoteImportMutex.withLock {
            val now = System.currentTimeMillis()
            val peer = peerDao.getPeer(peerDeviceCode)
            val existingSession = remoteImportSessions[token]
            val counts = existingSession?.counts?.plus(result.kind)
                ?: RemoteImportCounts().plus(result.kind)
            val summary = formatRemoteImportSummary(counts)
            val messageId = existingSession?.messageId ?: UUID.randomUUID().toString()
            val createdAt = existingSession?.createdAt ?: now
            val existingMessage = messageDao.getMessage(messageId)
            val message = (existingMessage ?: MessageEntity(
                messageId = messageId,
                peerDeviceCode = peerDeviceCode,
                direction = MessageDirection.INCOMING.name,
                messageType = MessageType.REMOTE_IMPORT.name,
                textContent = summary,
                transferStatus = TransferStatus.COMPLETED.name,
                timestamp = createdAt,
                senderName = peer?.nickname.orEmpty(),
            )).copy(
                textContent = summary,
                transferStatus = TransferStatus.COMPLETED.name,
            )
            messageDao.upsertMessage(message)
            remoteImportSessions[token] = RemoteImportSessionState(
                messageId = messageId,
                createdAt = createdAt,
                counts = counts,
            )
            val isViewing = _activeChatPeerCode.value == peerDeviceCode
            peerDao.updateLastMessage(
                deviceCode = peerDeviceCode,
                preview = summary.take(60),
                timestamp = now,
                incrementUnread = existingSession == null && !isViewing,
            )
            enqueueRemoteImportToast(
                PendingImportToast(
                    folderLabel = result.folderLabel,
                    kind = result.kind,
                ),
            )
        }
    }

    private fun formatRemoteImportSummary(counts: RemoteImportCounts): String =
        AppStrings.get(
            R.string.remote_import_summary,
            formatImportParts(counts),
        )

    private fun formatImportParts(counts: RemoteImportCounts): String {
        val parts = buildList {
            if (counts.files > 0) add(AppStrings.get(R.string.remote_import_count_file, counts.files))
            if (counts.images > 0) add(AppStrings.get(R.string.remote_import_count_image, counts.images))
            if (counts.videos > 0) add(AppStrings.get(R.string.remote_import_count_video, counts.videos))
            if (counts.audios > 0) add(AppStrings.get(R.string.remote_import_count_audio, counts.audios))
            if (counts.documents > 0) {
                add(AppStrings.get(R.string.remote_import_count_document, counts.documents))
            }
        }
        return parts.joinToString(AppStrings.get(R.string.remote_import_separator))
    }

    private fun enqueueRemoteImportToast(entry: PendingImportToast) {
        synchronized(importToastLock) {
            pendingImportToasts += entry
            importToastJob?.cancel()
            importToastJob = engineScope.launch {
                delay(REMOTE_IMPORT_TOAST_DEBOUNCE_MS)
                flushPendingImportToasts(fromScheduledJob = true)
            }
        }
    }

    private fun flushPendingImportToasts(fromScheduledJob: Boolean = false) {
        val batch = synchronized(importToastLock) {
            if (pendingImportToasts.isEmpty()) return
            val copy = pendingImportToasts.toList()
            pendingImportToasts.clear()
            if (!fromScheduledJob) {
                importToastJob?.cancel()
            }
            importToastJob = null
            copy
        }
        val visualCount = batch.count {
            it.kind == RemoteImportKind.FILE ||
                it.kind == RemoteImportKind.IMAGE ||
                it.kind == RemoteImportKind.VIDEO
        }
        if (visualCount >= REMOTE_IMPORT_TOAST_MERGE_THRESHOLD) {
            _sharedAccessAlerts.tryEmit(
                AppStrings.get(R.string.toast_remote_import_merged, batch.size),
            )
            return
        }
        batch.groupBy { it.folderLabel }.forEach { (folderLabel, items) ->
            val counts = items.fold(RemoteImportCounts()) { acc, item -> acc.plus(item.kind) }
            _sharedAccessAlerts.tryEmit(
                AppStrings.get(
                    R.string.toast_remote_import_folder,
                    folderLabel,
                    formatImportParts(counts),
                ),
            )
        }
    }

    /** 本次远程访问结束：停止更新当前卡片，后续会话将生成新的迁入消息 */
    private fun finishRemoteImportSession(token: String) {
        if (token.isBlank()) return
        remoteImportSessions.remove(token)
        flushPendingImportToasts()
    }

    private fun isAllowedAccessRoot(root: String): Boolean =
        AccessRootsHelper.isMediaRoot(root) ||
            AccessRootsHelper.isAppRoot(root) ||
            AccessRootsHelper.isAllFilesRoot(root) ||
            runCatching { SafAccessHelper.isLocalTree(Uri.parse(root)) }.getOrDefault(false)
}
