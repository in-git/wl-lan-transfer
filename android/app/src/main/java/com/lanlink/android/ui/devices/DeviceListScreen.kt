package com.lanlink.android.ui.devices

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.lanlink.android.data.Peer
import com.lanlink.android.ui.components.Avatar
import com.lanlink.android.ui.theme.*

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun DeviceListScreen(
    peers: List<Peer>,
    selfId: String,
    selfPort: Int,
    selfNickname: String,
    onSelect: (Peer) -> Unit
) {
    Scaffold(
        topBar = {
            TopAppBar(
                title = {
                    Text(
                        text = "文龙局域网传输",
                        color = Color.White,
                        maxLines = 1, overflow = TextOverflow.Ellipsis
                    )
                },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = QqBlue)
            )
        },
        containerColor = QqBgGray
    ) { pad ->
        Column(modifier = Modifier.padding(pad).fillMaxSize()) {
            // 自己信息
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(Color.White)
                    .padding(16.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Avatar(text = selfNickname, size = 56)
                Spacer(Modifier.width(12.dp))
                Column {
                    Text(text = "$selfNickname (本机)", style = MaterialTheme.typography.titleMedium)
                    Text(text = "端口 $selfPort", color = QqTextGray, style = MaterialTheme.typography.bodySmall)
                }
            }
            HorizontalDivider(color = QqDivider)

            Text(
                text = if (peers.isEmpty()) "正在发现设备..." else "附近设备 (${peers.size})",
                modifier = Modifier.padding(16.dp, 12.dp, 16.dp, 6.dp),
                color = QqTextGray, style = MaterialTheme.typography.labelMedium
            )

            LazyColumn(modifier = Modifier.fillMaxSize()) {
                items(peers, key = { it.id }) { peer ->
                    DeviceRow(peer = peer, onClick = { onSelect(peer) })
                }
            }
        }
    }
}

@Composable
private fun DeviceRow(peer: Peer, onClick: () -> Unit) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clickable(onClick = onClick)
            .background(Color.White)
            .padding(16.dp, 12.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Avatar(text = peer.nickname, size = 48)
        Spacer(Modifier.width(12.dp))
        Column(Modifier.fillMaxWidth()) {
            Text(
                text = peer.nickname,
                style = MaterialTheme.typography.titleSmall,
                maxLines = 1, overflow = TextOverflow.Ellipsis
            )
            Text(
                text = "${peer.ip}:${peer.port}",
                color = QqTextGray,
                style = MaterialTheme.typography.bodySmall
            )
        }
    }
    HorizontalDivider(color = QqDivider, thickness = 0.5.dp)
}
