package com.example.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material3.MaterialTheme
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
import com.example.ui.components.hig.HigSectionLabel

@Composable
fun HomeScreen(
    viewModel: LanViewModel,
    onPeerClick: (PeerEntity) -> Unit,
) {
    val allPeers by viewModel.allPeers.collectAsStateWithLifecycle()
    val profile by viewModel.profile.collectAsStateWithLifecycle()

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background),
        contentAlignment = Alignment.TopCenter,
    ) {
        Column(
            modifier = Modifier
                .widthIn(max = 680.dp)
                .fillMaxSize(),
        ) {
            HigLargeTitle(
                title = "文龙局域网传输",
                subtitle = "局域网直连 · 无需流量",
                trailing = {
                    if (profile.deviceCode.isNotBlank()) {
                        HigCodeChip(text = profile.deviceCode)
                    }
                },
            )

            if (allPeers.isNotEmpty()) {
                HigSectionLabel(
                    text = "会话",
                    modifier = Modifier.padding(horizontal = 20.dp),
                )
            }

            DeviceList(
                peers = allPeers,
                style = DeviceListStyle.Conversation,
                onPeerClick = onPeerClick,
                modifier = Modifier.weight(1f),
                emptyText = "暂无会话",
            )
        }
    }
}
