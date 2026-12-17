package com.example.ui.screens

import top.yukonga.miuix.kmp.theme.MiuixTheme

import com.example.R

import com.example.AppStrings

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.example.data.local.PeerEntity
import com.example.ui.LanViewModel
import com.example.ui.components.DeviceList
import com.example.ui.components.DeviceListStyle
import com.example.ui.components.hig.HigCodeChip
import com.example.ui.components.hig.HigLargeTitle

@Composable
fun HomeScreen(
    viewModel: LanViewModel,
    onPeerClick: (PeerEntity) -> Unit,
    onOpenRemoteAccess: ((PeerEntity) -> Unit)? = null,
) {
    val allPeers by viewModel.allPeers.collectAsStateWithLifecycle()
    val trustedPeers by viewModel.trustedPeers.collectAsStateWithLifecycle()
    val peerAliases by viewModel.peerAliases.collectAsStateWithLifecycle()
    val profile by viewModel.profile.collectAsStateWithLifecycle()
    val localIps by viewModel.localIps.collectAsStateWithLifecycle()
    val sharedAccessPeers by viewModel.sharedAccessPeers.collectAsStateWithLifecycle()

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(MiuixTheme.colorScheme.background),
        contentAlignment = Alignment.TopCenter,
    ) {
        Column(
            modifier = Modifier
                .widthIn(max = 680.dp)
                .fillMaxSize()
                .statusBarsPadding(),
        ) {
            HigLargeTitle(
                title = AppStrings.get(R.string.label_devices),
                subtitle = localIps.firstOrNull() ?: AppStrings.get(R.string.label_no_lan_ip),
                trailing = {
                    if (profile.deviceCode.isNotBlank()) {
                        HigCodeChip(text = profile.deviceCode)
                    }
                },
            )

            DeviceList(
                peers = allPeers,
                style = DeviceListStyle.Conversation,
                onPeerClick = onPeerClick,
                modifier = Modifier.weight(1f),
                emptyText = AppStrings.get(R.string.empty_no_devices),
                trustedPeers = trustedPeers,
                onSetTrust = { peer, level -> viewModel.setTrustLevel(peer, level) },
                onStartAbsoluteTrust = { peer -> viewModel.startAbsoluteTrust(peer) },
                onOpenRemoteAccess = onOpenRemoteAccess,
                controlledPeerCodes = sharedAccessPeers,
                onEndSharedAccess = { peer -> viewModel.endSharedAccess(peer.deviceCode) },
                peerAliases = peerAliases,
                onSetAlias = { peer, alias -> viewModel.setPeerAlias(peer.deviceCode, alias) },
                onDeletePeer = { peer, deleteMessages, deleteFiles ->
                    viewModel.deletePeer(peer, deleteMessages, deleteFiles)
                },
            )
        }
    }
}
