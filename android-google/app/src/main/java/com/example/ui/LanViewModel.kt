package com.example.ui

import com.example.R

import com.example.AppStrings

import android.app.Application
import android.content.Intent
import android.net.Uri
import android.os.Process
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.example.LanDropApplication
import com.example.data.local.MessageEntity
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
import com.example.update.AppUpdateInfo
import com.example.update.AppUpdateManager
import java.io.File
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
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

enum class PeerFilter {
    ALL,
    ONLINE_ONLY,
    DESKTOP_ONLY,
    ANDROID_ONLY,
}

sealed interface UpdateUiState {
    data object Idle : UpdateUiState
    data class Checking(val silent: Boolean) : UpdateUiState
    data class Available(val info: AppUpdateInfo) : UpdateUiState
    data class Downloading(val info: AppUpdateInfo, val progress: Int?) : UpdateUiState
    data class ReadyToInstall(val info: AppUpdateInfo, val file: File) : UpdateUiState
    data object UpToDate : UpdateUiState
    data class Error(val message: String, val info: AppUpdateInfo? = null) : UpdateUiState
}

class LanViewModel(application: Application) : AndroidViewModel(application) {

    private val app = application as LanDropApplication
    private val engine = app.lanEngine
    private val updateManager = AppUpdateManager(application)
    private var updateCheckJob: Job? = null
    private var downloadJob: Job? = null
    private val automaticCheckedSources = mutableSetOf<String>()

    private val _updateState = MutableStateFlow<UpdateUiState>(UpdateUiState.Idle)
    val updateState: StateFlow<UpdateUiState> = _updateState.asStateFlow()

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

    fun checkForUpdates(automatic: Boolean = false) {
        if (_updateState.value is UpdateUiState.Downloading) return
        val checking = _updateState.value as? UpdateUiState.Checking
        if (checking != null) {
            if (automatic || !checking.silent) return
            updateCheckJob?.cancel()
        }

        val peers = allPeers.value
            .filter { it.isOnline && isDesktopPlatform(it.platform) }
            .distinctBy { "${it.ipAddress}:${it.httpPort}" }
        if (peers.isEmpty()) {
            if (!automatic) {
                _updateState.value = UpdateUiState.Error(AppStrings.get(R.string.error_no_online_pc))
            }
            return
        }
        val candidates = if (automatic) {
            peers.filter { sourceKey(it) !in automaticCheckedSources }
        } else {
            peers
        }
        if (candidates.isEmpty()) return
        if (automatic) candidates.forEach { automaticCheckedSources.add(sourceKey(it)) }

        updateCheckJob?.cancel()
        updateCheckJob = viewModelScope.launch {
            _updateState.value = UpdateUiState.Checking(silent = automatic)
            var found: AppUpdateInfo? = null
            var sawManifest = false
            var missingManifest = false
            var lastError: Exception? = null

            for (peer in candidates) {
                try {
                    val manifestUrl = "http://${peer.ipAddress}:${peer.httpPort}/api/share/android-update.json"
                    val info = updateManager.checkForUpdates(manifestUrl)
                    if (info != null) {
                        found = info
                        break
                    }
                    sawManifest = true
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    // 404 表示这台 PC 没有更新清单，继续检查下一台
                    if (e.message?.contains("404") == true) missingManifest = true else lastError = e
                }
            }

            _updateState.value = when {
                found != null -> UpdateUiState.Available(found)
                automatic -> UpdateUiState.Idle
                sawManifest -> UpdateUiState.UpToDate
                missingManifest && lastError == null -> UpdateUiState.Error(
                    AppStrings.get(R.string.error_no_update_from_pc),
                )
                else -> {
                    UpdateUiState.Error(AppStrings.get(R.string.status_check_update_failed))
                }
            }
        }
    }

    private fun sourceKey(peer: PeerEntity): String =
        "${peer.deviceCode}:${peer.ipAddress}:${peer.httpPort}"

    fun downloadUpdate(info: AppUpdateInfo) {
        if (_updateState.value is UpdateUiState.Downloading) return
        downloadJob?.cancel()
        downloadJob = viewModelScope.launch {
            _updateState.value = UpdateUiState.Downloading(info, progress = 0)
            try {
                val file = updateManager.download(info) { downloaded, total ->
                    val current = _updateState.value as? UpdateUiState.Downloading ?: return@download
                    val progress = if (total > 0) {
                        (downloaded * 100 / total).toInt().coerceIn(0, 100)
                    } else {
                        null
                    }
                    if (current.progress != progress) {
                        _updateState.value = current.copy(progress = progress)
                    }
                }
                updateManager.validateApk(file, info)
                _updateState.value = UpdateUiState.ReadyToInstall(info, file)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                _updateState.value = UpdateUiState.Error(
                    message = AppStrings.get(R.string.status_download_update_failed),
                    info = info,
                )
            }
        }
    }

    fun cancelDownload() {
        val current = _updateState.value as? UpdateUiState.Downloading ?: return
        downloadJob?.cancel()
        _updateState.value = UpdateUiState.Available(current.info)
    }

    fun dismissUpdate() {
        when (_updateState.value) {
            is UpdateUiState.Checking -> {
                updateCheckJob?.cancel()
                _updateState.value = UpdateUiState.Idle
            }
            is UpdateUiState.Downloading -> cancelDownload()
            else -> _updateState.value = UpdateUiState.Idle
        }
    }

    fun canRequestPackageInstalls(): Boolean = updateManager.canRequestPackageInstalls()

    fun createInstallIntent(): Intent? {
        val current = _updateState.value as? UpdateUiState.ReadyToInstall ?: return null
        return updateManager.createInstallIntent(current.file)
    }

    fun createInstallPermissionIntent(): Intent = updateManager.createInstallPermissionIntent()

    private fun isDesktopPlatform(platform: String): Boolean =
        platform.contains("win", ignoreCase = true) ||
            platform.contains("desktop", ignoreCase = true) ||
            platform.contains("pc", ignoreCase = true)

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

    fun observeMessages(deviceCode: String): Flow<List<MessageEntity>> =
        engine.observeMessages(deviceCode)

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

    fun pauseTransfer(message: MessageEntity) {
        engine.pauseTransfer(message)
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

    fun clearChat(peerDeviceCode: String, deleteFiles: Boolean = false) {
        engine.clearChat(peerDeviceCode, deleteFiles)
    }

    /** 删除设备，可选同时清空该设备的全部聊天记录与对应文件。 */
    fun deletePeer(peer: PeerEntity, deleteMessages: Boolean, deleteFiles: Boolean = false) {
        engine.deletePeer(peer.deviceCode, deleteMessages, deleteFiles)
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
