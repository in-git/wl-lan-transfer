package com.example.network

import android.content.Context
import android.media.RingtoneManager
import android.net.Uri
import com.example.data.local.AppDatabase
import com.example.data.local.MessageEntity
import com.example.data.local.PeerEntity
import com.example.data.model.MessageType
import com.example.data.model.TransferConstants
import com.example.data.model.TrustCancelPayload
import com.example.data.model.TrustRequestPayload
import com.example.data.model.TrustRespondPayload
import com.example.data.model.TrustedPeerRecord
import com.example.data.prefs.UserPreferencesRepository
import com.example.data.prefs.UserProfile
import java.security.SecureRandom
import java.util.UUID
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

data class IncomingNotificationEvent(
    val peer: PeerEntity,
    val preview: String,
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

    private val _trustedPeers = MutableStateFlow<List<TrustedPeerRecord>>(emptyList())
    val trustedPeers: StateFlow<List<TrustedPeerRecord>> = _trustedPeers.asStateFlow()

    private val _incomingTrustRequest = MutableStateFlow<IncomingTrustRequest?>(null)
    val incomingTrustRequest: StateFlow<IncomingTrustRequest?> = _incomingTrustRequest.asStateFlow()

    private val _absoluteTrustState = MutableStateFlow<AbsoluteTrustState?>(null)
    val absoluteTrustState: StateFlow<AbsoluteTrustState?> = _absoluteTrustState.asStateFlow()

    private var absoluteTrustJob: Job? = null

    private val httpServer = LanHttpServer(
        context = appContext,
        peerDao = peerDao,
        messageDao = messageDao,
        profileProvider = { currentProfile },
        activeChatPeerProvider = { _activeChatPeerCode.value },
        onIncomingAlert = { peer, preview ->
            _incomingAlerts.tryEmit(IncomingNotificationEvent(peer, preview))
        },
        onTrustRequest = { payload, remoteIp -> handleTrustRequestPayload(payload, remoteIp) },
        onTrustRespond = { payload -> handleTrustRespondPayload(payload) },
        onTrustCancel = { payload -> handleTrustCancelPayload(payload) },
    )

    private val discoveryManager = LanDiscoveryManager(
        context = appContext,
        peerDao = peerDao,
        profileProvider = { currentProfile },
        httpPortProvider = { _boundHttpPort.value },
        onLocalIpsUpdated = { ips -> _localIps.value = ips },
    )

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
    }

    @Synchronized
    fun stopNetworking() {
        if (!_isRunning.value) return
        discoveryManager.stop()
        httpServer.stop()
        _isRunning.value = false
        engineScope.launch {
            peerDao.markAllOffline()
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
                peerDao.clearUnreadCount(deviceCode)
            }
        }
    }

    fun observePeers(): Flow<List<PeerEntity>> = peerDao.observeAllPeers()

    fun observePeer(deviceCode: String): Flow<PeerEntity?> = peerDao.observePeer(deviceCode)

    fun observeMessages(deviceCode: String): Flow<List<MessageEntity>> =
        messageDao.observeMessagesForPeer(deviceCode)

    fun observeRecentFiles(): Flow<List<MessageEntity>> = messageDao.observeRecentFiles()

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
        engineScope.launch {
            for (uri in uris) {
                transferClient.sendUriFile(peer, uri, overrideLocalPaths[uri])
            }
        }
    }

    fun forwardMessage(peer: PeerEntity, message: MessageEntity) {
        engineScope.launch {
            transferClient.forwardMessage(peer, message)
        }
    }

    fun deleteMessage(peerDeviceCode: String, messageId: String) {
        engineScope.launch {
            messageDao.deleteMessage(messageId)
            refreshPeerLastMessage(peerDeviceCode)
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

    /** 清空全部消息（所有会话），并重置各会话的最后一条消息预览。 */
    fun clearAllMessages() {
        engineScope.launch {
            messageDao.clearAllMessages()
            peerDao.resetAllPeersLastMessage()
        }
    }

    /** 清空指定会话的消息，并重置该设备的消息预览。 */
    fun clearChat(peerDeviceCode: String) {
        engineScope.launch {
            messageDao.clearChat(peerDeviceCode)
            refreshPeerLastMessage(peerDeviceCode)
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
        MessageType.IMAGE.name -> "[图片] ${message.fileName}".take(60)
        MessageType.VIDEO.name -> "[视频] ${message.fileName}".take(60)
        else -> "[文件] ${message.fileName}".take(60)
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

    fun setTrustLevel(deviceCode: String, nickname: String, level: Int) {
        engineScope.launch {
            prefs.setTrustLevel(deviceCode, nickname, level)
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
                        message = "无法连接对方设备",
                    )
                }
                return@launch
            }
            delay(120_000L)
            val current = _absoluteTrustState.value
            if (current?.requestId == requestId && current.status == AbsoluteTrustStatus.WAITING) {
                _absoluteTrustState.value = current.copy(
                    status = AbsoluteTrustStatus.FAILED,
                    message = "等待超时，请重新发起",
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
        val pending = _incomingTrustRequest.value ?: return "配对请求已失效"
        if (pending.requestId != requestId) return "配对请求已失效"
        if (accept && pending.code != inputCode.trim()) return "验证码不一致，请重新输入"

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
            if (accept && result.isFailure) return "无法通知对方设备"
        } else if (accept) {
            return "对方设备地址未知，无法建立绝对信任"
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
        if (current.peerDeviceCode != payload.from) return
        absoluteTrustJob?.cancel()
        absoluteTrustJob = null
        if (payload.approved) {
            prefs.setTrustLevel(
                payload.from,
                payload.fromName.ifBlank { current.peerName },
                2,
            )
            _absoluteTrustState.value = current.copy(status = AbsoluteTrustStatus.SUCCESS)
        } else {
            _absoluteTrustState.value = current.copy(
                status = AbsoluteTrustStatus.FAILED,
                message = "对方拒绝了配对请求",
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
}
