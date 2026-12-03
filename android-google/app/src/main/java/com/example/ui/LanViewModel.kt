package com.example.ui

import android.app.Application
import android.net.Uri
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.example.LanDropApplication
import com.example.data.local.MessageEntity
import com.example.data.local.PeerEntity
import com.example.data.prefs.UserProfile
import com.example.service.LanForegroundService
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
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

class LanViewModel(application: Application) : AndroidViewModel(application) {

    private val app = application as LanDropApplication
    private val engine = app.lanEngine

    val profile: StateFlow<UserProfile> = engine.profileFlow
    val isServiceRunning: StateFlow<Boolean> = engine.isRunning
    val localIps: StateFlow<List<String>> = engine.localIps

    private val _searchQuery = MutableStateFlow("")
    val searchQuery: StateFlow<String> = _searchQuery.asStateFlow()

    private val _peerFilter = MutableStateFlow(PeerFilter.ALL)
    val peerFilter: StateFlow<PeerFilter> = _peerFilter.asStateFlow()

    val allPeers: StateFlow<List<PeerEntity>> = engine.observePeers().stateIn(
        scope = viewModelScope,
        started = SharingStarted.WhileSubscribed(5000),
        initialValue = emptyList(),
    )

    val filteredPeers: StateFlow<List<PeerEntity>> = combine(
        allPeers,
        _searchQuery,
        _peerFilter,
    ) { peers, query, filter ->
        val q = query.trim().lowercase()
        peers.filter { peer ->
            val matchesFilter = when (filter) {
                PeerFilter.ALL -> true
                PeerFilter.ONLINE_ONLY -> peer.isOnline
                PeerFilter.DESKTOP_ONLY -> peer.platform.contains("win", ignoreCase = true) ||
                    peer.platform.contains("desktop", ignoreCase = true) ||
                    peer.platform.contains("pc", ignoreCase = true)
                PeerFilter.ANDROID_ONLY -> peer.platform.contains("android", ignoreCase = true)
            }
            val matchesQuery = q.isEmpty() ||
                peer.nickname.lowercase().contains(q) ||
                peer.ipAddress.lowercase().contains(q) ||
                peer.deviceCode.lowercase().contains(q)
            matchesFilter && matchesQuery
        }
    }.stateIn(
        scope = viewModelScope,
        started = SharingStarted.WhileSubscribed(5000),
        initialValue = emptyList(),
    )

    fun updateSearchQuery(query: String) {
        _searchQuery.value = query
    }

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

    fun ensureServiceRunningIfOnboarded() {
        if (profile.value.isOnboarded && !isServiceRunning.value) {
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

    fun sendUris(peer: PeerEntity, uris: List<Uri>, overrideLocalPaths: Map<Uri, String> = emptyMap()) {
        engine.sendUris(peer, uris, overrideLocalPaths)
    }
}
