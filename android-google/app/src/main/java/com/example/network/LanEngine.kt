package com.example.network

import android.content.Context
import android.media.RingtoneManager
import android.net.Uri
import com.example.data.local.AppDatabase
import com.example.data.local.MessageEntity
import com.example.data.local.PeerEntity
import com.example.data.model.MessageType
import com.example.data.model.TransferConstants
import com.example.data.prefs.UserPreferencesRepository
import com.example.data.prefs.UserProfile
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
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

    private val httpServer = LanHttpServer(
        context = appContext,
        peerDao = peerDao,
        messageDao = messageDao,
        profileProvider = { currentProfile },
        activeChatPeerProvider = { _activeChatPeerCode.value },
        onIncomingAlert = { peer, preview ->
            _incomingAlerts.tryEmit(IncomingNotificationEvent(peer, preview))
        },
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
    )

    init {
        engineScope.launch {
            prefs.ensureDeviceCodeInitialized()
            prefs.userProfileFlow.collect { profile ->
                currentProfile = profile
                _profileFlow.value = profile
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
}
