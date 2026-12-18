package com.example.ui

import android.app.Application
import android.content.Intent
import android.net.Uri
import android.os.Process
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.example.LanDropApplication
import com.example.data.local.MessageEntity
import com.example.data.local.OrderedMessage
import com.example.data.local.PeerEntity
import com.example.data.model.RemoteEntry
import com.example.data.model.RemoteListing
import com.example.data.model.TrustedPeerRecord
import com.example.data.prefs.UserProfile
import com.example.network.AbsoluteTrustState
import com.example.network.IncomingAccessRequest
import com.example.network.IncomingTrustRequest
import com.example.network.RemoteAccessState
import com.example.service.LanForegroundService
import java.io.File
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

enum class PeerFilter {
    ALL,
    ONLINE_ONLY,
    DESKTOP_ONLY,
    ANDROID_ONLY,
}

class LanViewModel(application: Application) : AndroidViewModel(application) {

    private val app = application as LanDropApplication
    private val engine = app.lanEngine

    val profile: StateFlow<UserProfile> = engine.profileFlow
    val isServiceRunning: StateFlow<Boolean> = engine.isRunning
    val localIps: StateFlow<List<String>> = engine.localIps
    val trustedPeers: StateFlow<List<TrustedPeerRecord>> = engine.trustedPeers
    val peerAliases: StateFlow<Map<String, String>> = engine.peerAliases
    val incomingTrustRequest: StateFlow<IncomingTrustRequest?> = engine.incomingTrustRequest
    val absoluteTrustState: StateFlow<AbsoluteTrustState?> = engine.absoluteTrustState
    val remoteAccess: StateFlow<Map<String, RemoteAccessState>> = engine.remoteAccess
    val incomingAccessRequest: StateFlow<IncomingAccessRequest?> = engine.incomingAccessRequest
    val sharedAccessPeers: StateFlow<Set<String>> = engine.sharedAccessPeers
    val sharedAccessAlerts: SharedFlow<String> = engine.sharedAccessAlerts
    val recallNotices: StateFlow<Map<String, List<com.example.network.RecallNotice>>> = engine.recallNotices

    private val _peerFilter = MutableStateFlow(PeerFilter.ALL)
    val peerFilter: StateFlow<PeerFilter> = _peerFilter.asStateFlow()

    val allPeers: StateFlow<List<PeerEntity>> = engine.observePeers().stateIn(
        scope = viewModelScope,
        started = SharingStarted.WhileSubscribed(5000),
        initialValue = emptyList(),
    )

    val recentFiles: StateFlow<List<MessageEntity>> = engine.observeRecentFiles().stateIn(
        scope = viewModelScope,
        started = SharingStarted.WhileSubscribed(5000),
        initialValue = emptyList(),
    )

    val importantMessages: StateFlow<List<MessageEntity>> = engine.observeImportantMessages().stateIn(
        scope = viewModelScope,
        started = SharingStarted.WhileSubscribed(5000),
        initialValue = emptyList(),
    )

    val filteredPeers: StateFlow<List<PeerEntity>> = combine(
        allPeers,
        _peerFilter,
    ) { peers, filter ->
        peers.filter { peer ->
            when (filter) {
                PeerFilter.ALL -> true
                PeerFilter.ONLINE_ONLY -> peer.isOnline
                PeerFilter.DESKTOP_ONLY -> peer.platform.contains("win", ignoreCase = true) ||
                    peer.platform.contains("desktop", ignoreCase = true) ||
                    peer.platform.contains("pc", ignoreCase = true)
                PeerFilter.ANDROID_ONLY -> peer.platform.contains("android", ignoreCase = true)
            }
        }
    }.stateIn(
        scope = viewModelScope,
        started = SharingStarted.WhileSubscribed(5000),
        initialValue = emptyList(),
    )

    fun updateFilter(filter: PeerFilter) {
        _peerFilter.value = filter
    }

    fun completeOnboarding(nickname: String) {
        viewModelScope.launch {
            engine.completeOnboarding(nickname)
            LanForegroundService.start(app)
        }
    }

    fun updateNickname(nickname: String) {
        viewModelScope.launch {
            engine.updateNickname(nickname)
        }
    }

    fun setMessageSoundEnabled(enabled: Boolean) {
        viewModelScope.launch {
            engine.updateMessageSoundEnabled(enabled)
        }
    }

    fun setNotificationsEnabled(enabled: Boolean) {
        viewModelScope.launch {
            engine.updateNotificationsEnabled(enabled)
        }
    }

    fun setBackgroundServiceEnabled(enabled: Boolean) {
        viewModelScope.launch {
            engine.updateBackgroundServiceEnabled(enabled)
            if (enabled) {
                LanForegroundService.start(app)
            } else {
                LanForegroundService.stop(app)
            }
        }
    }

    fun ensureServiceRunningIfOnboarded() {
        if (profile.value.isOnboarded &&
            profile.value.backgroundServiceEnabled &&
            !isServiceRunning.value
        ) {
            LanForegroundService.start(app)
        }
    }

    fun setActiveChatPeer(deviceCode: String?) {
        engine.setActiveChatPeer(deviceCode)
    }

    fun observePeer(deviceCode: String): Flow<PeerEntity?> = engine.observePeer(deviceCode)

    fun observeMessagesFromCursor(
        deviceCode: String,
        afterTimestamp: Long,
        afterRowId: Long,
    ): Flow<List<OrderedMessage>> =
        engine.observeMessagesFromCursor(deviceCode, afterTimestamp, afterRowId)

    suspend fun getLatestMessagesPage(deviceCode: String, limit: Int): List<OrderedMessage> =
        engine.getLatestMessagesPage(deviceCode, limit)

    suspend fun getMessagesBefore(
        deviceCode: String,
        beforeTimestamp: Long,
        beforeRowId: Long,
        limit: Int,
    ): List<OrderedMessage> =
        engine.getMessagesBefore(deviceCode, beforeTimestamp, beforeRowId, limit)

    fun observeMessage(messageId: String): Flow<MessageEntity?> = engine.observeMessage(messageId)

    fun sendText(peer: PeerEntity, content: String) {
        engine.sendText(peer, content)
    }

    fun setTrustLevel(peer: PeerEntity, level: Int) {
        engine.setTrustLevel(peer.deviceCode, peer.nickname, level)
    }

    fun setPeerAlias(deviceCode: String, alias: String) {
        engine.setPeerAlias(deviceCode, alias)
    }

    fun setTrustLevel(deviceCode: String, nickname: String, level: Int) {
        engine.setTrustLevel(deviceCode, nickname, level)
    }

    fun startAbsoluteTrust(peer: PeerEntity) {
        engine.startAbsoluteTrust(peer)
    }

    fun startRemoteAccess(peer: PeerEntity) {
        engine.startRemoteAccess(peer)
    }

    fun stopRemoteAccess(peerDeviceCode: String) {
        engine.stopRemoteAccess(peerDeviceCode)
    }

    suspend fun listRemoteAccess(peerDeviceCode: String, path: String): Result<RemoteListing> =
        engine.listRemoteAccess(peerDeviceCode, path)

    suspend fun downloadRemoteAccessFile(
        peerDeviceCode: String,
        entry: RemoteEntry,
        onProgress: (Long, Long) -> Unit,
        preview: Boolean = false,
    ): Result<File> =
        engine.downloadRemoteAccessFile(peerDeviceCode, entry, onProgress, preview)

    suspend fun importRemoteAccessFile(
        peerDeviceCode: String,
        targetPath: String,
        uri: Uri,
        onProgress: (sent: Long, total: Long) -> Unit,
    ): Result<Unit> = engine.importRemoteAccessFile(peerDeviceCode, targetPath, uri, onProgress)

    fun endSharedAccess(peerDeviceCode: String) {
        viewModelScope.launch { engine.endSharedAccess(peerDeviceCode) }
    }

    fun respondAccessRequest(
        requestId: String,
        approved: Boolean,
        roots: List<String>,
        onResult: (String?) -> Unit,
    ) {
        viewModelScope.launch {
            onResult(engine.respondAccessRequest(requestId, approved, roots))
        }
    }

    fun cancelAbsoluteTrust() {
        engine.cancelAbsoluteTrust()
    }

    fun dismissAbsoluteTrust() {
        engine.dismissAbsoluteTrust()
    }

    fun respondTrustRequest(
        requestId: String,
        code: String,
        accept: Boolean,
        onResult: (Boolean, String?) -> Unit,
    ) {
        viewModelScope.launch {
            val error = engine.respondTrustRequest(requestId, code, accept)
            onResult(error == null, error)
        }
    }

    fun sendUris(peer: PeerEntity, uris: List<Uri>, overrideLocalPaths: Map<Uri, String> = emptyMap()) {
        engine.sendUris(peer, uris, overrideLocalPaths)
    }

    fun forwardMessage(peer: PeerEntity, message: MessageEntity) {
        engine.forwardMessage(peer, message)
    }

    fun retrySendFile(message: MessageEntity) {
        engine.retrySendFile(message)
    }

    fun deleteMessage(message: MessageEntity, deleteFile: Boolean = false) {
        engine.deleteMessage(message.peerDeviceCode, message.messageId, deleteFile)
    }

    fun setTransferPaused(message: MessageEntity, paused: Boolean) {
        engine.setTransferPaused(message, paused)
    }

    fun cancelTransfer(message: MessageEntity) {
        engine.cancelTransfer(message)
    }

    fun setMessagesImportant(messages: List<MessageEntity>, important: Boolean) {
        messages.forEach { engine.setMessageImportant(it.messageId, important) }
    }

    fun deleteMessages(messages: List<MessageEntity>, deleteFiles: Boolean = false) {
        messages.forEach { deleteMessage(it, deleteFiles) }
    }

    fun recallMessage(message: MessageEntity) {
        engine.recallMessage(message.peerDeviceCode, message.messageId)
    }

    fun recallBatch(message: MessageEntity) {
        engine.recallBatch(message.peerDeviceCode, message.batchId)
    }

    fun batchControl(message: MessageEntity, action: String, paused: Boolean = true) {
        engine.batchControl(message.peerDeviceCode, message.batchId, action, paused)
    }

    fun clearAllMessages(deleteFiles: Boolean = false) {
        engine.clearAllMessages(deleteFiles)
    }

    /** 清理断点续传缓存，不影响最近文件。 */
    fun clearCache(onResult: (Boolean) -> Unit) {
        viewModelScope.launch {
            val ok = withContext(Dispatchers.IO) {
                runCatching { engine.clearTransferCache() }.getOrDefault(false)
            }
            onResult(ok)
        }
    }

    fun clearChat(peerDeviceCode: String, deleteFiles: Boolean = false) {
        engine.clearChat(peerDeviceCode, deleteFiles)
    }

    /** 删除设备，可选同时清空该设备的全部聊天记录与对应文件。 */
    fun deletePeer(peer: PeerEntity, deleteMessages: Boolean, deleteFiles: Boolean = false) {
        engine.deletePeer(peer.deviceCode, deleteMessages, deleteFiles)
    }

    /** 恢复旧设备码，供重装后重新被已配对设备识别。 */
    fun restoreDeviceCode(deviceCode: String, onResult: (Boolean) -> Unit) {
        viewModelScope.launch {
            onResult(engine.restoreDeviceCode(deviceCode))
        }
    }

    /** 清除全部本地数据并重启应用，回到初始引导状态 */
    fun resetApplication() {
        viewModelScope.launch {
            LanForegroundService.stop(app)
            runCatching { engine.resetAllData() }
            delay(300)
            app.packageManager.getLaunchIntentForPackage(app.packageName)?.let { launchIntent ->
                launchIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)
                app.startActivity(launchIntent)
            }
            Process.killProcess(Process.myPid())
        }
    }

    fun toggleMessageImportant(message: MessageEntity) {
        engine.setMessageImportant(message.messageId, !message.isImportant)
    }
}
