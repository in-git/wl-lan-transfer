package com.example.ui.screens

import top.yukonga.miuix.kmp.theme.MiuixTheme

import com.example.R

import com.example.AppStrings

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Search
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.example.data.local.PeerEntity
import com.example.ui.LanViewModel
import com.example.ui.components.DeviceList
import com.example.ui.components.DeviceListStyle
import com.example.ui.components.hig.HigAvatar
import com.example.ui.components.hig.HigIconButton
import com.example.ui.components.hig.HigSearchField
import com.example.ui.theme.QqHeaderBackground
import top.yukonga.miuix.kmp.basic.Text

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
    val isServiceRunning by viewModel.isServiceRunning.collectAsStateWithLifecycle()
    val sharedAccessPeers by viewModel.sharedAccessPeers.collectAsStateWithLifecycle()
    var searchActive by rememberSaveable { mutableStateOf(false) }
    var query by rememberSaveable { mutableStateOf("") }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(MiuixTheme.colorScheme.background),
        contentAlignment = Alignment.TopCenter,
    ) {
        Column(
            modifier = Modifier.fillMaxSize(),
        ) {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(QqHeaderBackground)
                    .statusBarsPadding(),
            ) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(64.dp)
                        .padding(horizontal = 16.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    if (searchActive) {
                        HigSearchField(
                            value = query,
                            onValueChange = { query = it },
                            placeholder = AppStrings.get(R.string.hint_search_devices),
                            modifier = Modifier.weight(1f),
                        )
                        Spacer(Modifier.width(6.dp))
                        Text(
                            text = AppStrings.get(R.string.action_cancel),
                            fontSize = 15.sp,
                            color = MiuixTheme.colorScheme.primary,
                            modifier = Modifier
                                .clip(RoundedCornerShape(8.dp))
                                .clickable {
                                    query = ""
                                    searchActive = false
                                }
                                .padding(horizontal = 6.dp, vertical = 8.dp),
                        )
                    } else {
                        HigAvatar(
                            nickname = profile.nickname,
                            platform = "android",
                            isOnline = isServiceRunning,
                            size = 40.dp,
                        )
                        Spacer(Modifier.width(12.dp))
                        Text(
                            text = profile.nickname.ifBlank {
                                AppStrings.get(R.string.label_unnamed_device)
                            },
                            style = MiuixTheme.textStyles.title4.copy(
                                fontWeight = FontWeight.SemiBold,
                                fontSize = 17.sp,
                            ),
                            color = MiuixTheme.colorScheme.onSurface,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.weight(1f, fill = false),
                        )
                        Spacer(Modifier.width(8.dp))
                        Spacer(Modifier.weight(1f))
                        HigIconButton(
                            icon = Icons.Outlined.Search,
                            contentDescription = AppStrings.get(R.string.hint_search_devices),
                            onClick = { searchActive = true },
                            tint = MiuixTheme.colorScheme.onSurface,
                        )
                    }
                }
            }

            DeviceList(
                peers = allPeers,
                style = DeviceListStyle.Conversation,
                onPeerClick = onPeerClick,
                query = query,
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
