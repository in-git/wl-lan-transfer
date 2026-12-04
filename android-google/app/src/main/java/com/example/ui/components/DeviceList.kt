package com.example.ui.components

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Computer
import androidx.compose.material.icons.outlined.Devices
import androidx.compose.material.icons.outlined.Smartphone
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.data.local.PeerEntity
import com.example.ui.components.hig.HigAvatar
import com.example.ui.components.hig.HigEmptyState
import com.example.ui.components.hig.HigUnreadBadge
import com.example.ui.theme.HigMono
import com.example.ui.theme.HigShapes
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale

enum class DeviceListStyle {
    Conversation,
    Contact,
}

fun PeerEntity.isDesktopPlatform(): Boolean =
    platform.contains("win", true) ||
        platform.contains("desktop", true) ||
        platform.contains("pc", true)

fun PeerEntity.isAndroidPlatform(): Boolean =
    platform.contains("android", true)

@Composable
fun DeviceList(
    peers: List<PeerEntity>,
    style: DeviceListStyle,
    onPeerClick: (PeerEntity) -> Unit,
    modifier: Modifier = Modifier,
    emptyText: String = "暂无设备",
) {
    if (peers.isEmpty()) {
        Box(
            modifier = modifier.fillMaxWidth(),
            contentAlignment = Alignment.Center,
        ) {
            HigEmptyState(
                icon = Icons.Outlined.Devices,
                title = emptyText,
                description = "确保设备连接在同一局域网内",
            )
        }
        return
    }

    LazyColumn(
        modifier = modifier.fillMaxWidth(),
        contentPadding = PaddingValues(horizontal = 16.dp, vertical = 12.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        itemsIndexed(peers, key = { _, peer -> peer.deviceCode }) { _, peer ->
            when (style) {
                DeviceListStyle.Conversation -> ConversationRow(
                    peer = peer,
                    onClick = { onPeerClick(peer) },
                )

                DeviceListStyle.Contact -> ContactRow(
                    peer = peer,
                    onClick = { onPeerClick(peer) },
                )
            }
        }
    }
}

@Composable
private fun PeerCard(
    onClick: () -> Unit,
    isOnline: Boolean,
    modifier: Modifier = Modifier,
    content: @Composable () -> Unit,
) {
    Surface(
        onClick = onClick,
        shape = HigShapes.large,
        color = if (isOnline) {
            MaterialTheme.colorScheme.surface
        } else {
            MaterialTheme.colorScheme.surfaceVariant
        },
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
        modifier = modifier.fillMaxWidth(),
    ) {
        content()
    }
}

@Composable
private fun ConversationRow(
    peer: PeerEntity,
    onClick: () -> Unit,
) {
    val platform = when {
        peer.platform.contains("win", true) || peer.platform.contains("desktop", true) -> "Windows"
        peer.platform.contains("android", true) -> "Android"
        else -> peer.platform.ifBlank { "设备" }
    }
    val preview = peer.lastMessagePreview.takeIf { it.isNotBlank() }
        ?.replace("\n", " ")
        ?: "$platform · ${peer.ipAddress}"
    val timestamp = if (peer.lastMessageTime > 0L) peer.lastMessageTime else peer.lastSeenAt
    val nameColor = if (peer.isOnline) {
        MaterialTheme.colorScheme.onSurface
    } else {
        MaterialTheme.colorScheme.onSurfaceVariant
    }
    val secondaryColor = if (peer.isOnline) {
        MaterialTheme.colorScheme.onSurfaceVariant
    } else {
        MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.7f)
    }

    PeerCard(
        onClick = onClick,
        isOnline = peer.isOnline,
        modifier = Modifier.testTag("peer_card_${peer.deviceCode}"),
    ) {
        Row(
            modifier = Modifier
                .padding(horizontal = 14.dp, vertical = 12.dp)
                .heightIn(min = 56.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            HigAvatar(
                nickname = peer.nickname,
                platform = peer.platform,
                isOnline = peer.isOnline,
                size = 44.dp,
                muted = !peer.isOnline,
            )
            Spacer(Modifier.width(12.dp))
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = peer.nickname.ifBlank { "未命名设备" },
                    style = MaterialTheme.typography.titleSmall,
                    fontWeight = FontWeight.Medium,
                    color = nameColor,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                Spacer(Modifier.height(3.dp))
                Text(
                    text = preview,
                    style = MaterialTheme.typography.bodyMedium.copy(fontSize = 13.sp),
                    color = secondaryColor,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            Spacer(Modifier.width(8.dp))
            Column(
                horizontalAlignment = Alignment.End,
                verticalArrangement = Arrangement.spacedBy(5.dp),
            ) {
                if (timestamp > 0L) {
                    Text(
                        text = formatConversationTime(timestamp),
                        style = MaterialTheme.typography.labelSmall.copy(fontFamily = HigMono),
                        color = MaterialTheme.colorScheme.onSurfaceVariant.copy(
                            alpha = if (peer.isOnline) 0.8f else 0.6f,
                        ),
                    )
                }
                if (peer.unreadCount > 0) {
                    HigUnreadBadge(count = peer.unreadCount)
                }
            }
        }
    }
}

@Composable
private fun ContactRow(
    peer: PeerEntity,
    onClick: () -> Unit,
) {
    val isDesktop = peer.isDesktopPlatform()
    val platformLabel = if (isDesktop) "Windows" else "安卓"
    val nameColor = if (peer.isOnline) {
        MaterialTheme.colorScheme.onSurface
    } else {
        MaterialTheme.colorScheme.onSurfaceVariant
    }
    val secondaryColor = if (peer.isOnline) {
        MaterialTheme.colorScheme.onSurfaceVariant
    } else {
        MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.7f)
    }

    PeerCard(onClick = onClick, isOnline = peer.isOnline) {
        Row(
            modifier = Modifier
                .padding(horizontal = 14.dp, vertical = 12.dp)
                .heightIn(min = 56.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            HigAvatar(
                nickname = peer.nickname,
                platform = peer.platform,
                isOnline = peer.isOnline,
                size = 44.dp,
                muted = !peer.isOnline,
            )
            Spacer(Modifier.width(12.dp))
            Column(modifier = Modifier.weight(1f)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        text = peer.nickname.ifBlank { "未命名设备" },
                        style = MaterialTheme.typography.titleSmall,
                        fontWeight = FontWeight.Medium,
                        color = nameColor,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.testTag("peer_name_${peer.deviceCode}"),
                    )
                    Spacer(Modifier.width(6.dp))
                    Icon(
                        imageVector = if (isDesktop) Icons.Outlined.Computer else Icons.Outlined.Smartphone,
                        contentDescription = platformLabel,
                        tint = secondaryColor,
                        modifier = Modifier.size(13.dp),
                    )
                }
                Spacer(Modifier.height(3.dp))
                Text(
                    text = peer.ipAddress.ifBlank { "未知地址" },
                    style = MaterialTheme.typography.bodyMedium.copy(fontSize = 13.sp),
                    color = secondaryColor,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.testTag("peer_ip_${peer.deviceCode}"),
                )
            }
        }
    }
}

private fun formatConversationTime(timestamp: Long): String {
    val now = Calendar.getInstance()
    val value = Calendar.getInstance().apply { timeInMillis = timestamp }
    return when {
        now.get(Calendar.YEAR) == value.get(Calendar.YEAR) &&
            now.get(Calendar.DAY_OF_YEAR) == value.get(Calendar.DAY_OF_YEAR) -> {
            SimpleDateFormat("HH:mm", Locale.getDefault()).format(Date(timestamp))
        }
        (now.clone() as Calendar).apply { add(Calendar.DAY_OF_YEAR, -1) }.let { yesterday ->
            yesterday.get(Calendar.YEAR) == value.get(Calendar.YEAR) &&
                yesterday.get(Calendar.DAY_OF_YEAR) == value.get(Calendar.DAY_OF_YEAR)
        } -> "昨天"
        now.get(Calendar.YEAR) == value.get(Calendar.YEAR) -> {
            SimpleDateFormat("M月d日", Locale.getDefault()).format(Date(timestamp))
        }
        else -> SimpleDateFormat("yyyy/M/d", Locale.getDefault()).format(Date(timestamp))
    }
}
