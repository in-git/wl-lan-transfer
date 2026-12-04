package com.example.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Computer
import androidx.compose.material.icons.filled.Smartphone
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.data.local.PeerEntity
import com.example.ui.theme.HigDangerRed as DangerRed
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
            Text(
                text = emptyText,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                fontSize = 14.sp,
            )
        }
        return
    }

    LazyColumn(
        modifier = modifier
            .fillMaxWidth()
            .background(MaterialTheme.colorScheme.background),
    ) {
        itemsIndexed(peers, key = { _, peer -> peer.deviceCode }) { index, peer ->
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
            if (index < peers.lastIndex) {
                HorizontalDivider(
                    modifier = Modifier.padding(
                        start = if (style == DeviceListStyle.Conversation) 76.dp else 68.dp,
                    ),
                    thickness = 0.5.dp,
                    color = MaterialTheme.colorScheme.outline.copy(alpha = 0.35f),
                )
            }
        }
    }
}

@Composable
private fun deviceRowColor(isOnline: Boolean): Color =
    if (isOnline) MaterialTheme.colorScheme.surface else MaterialTheme.colorScheme.background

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

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .height(76.dp)
            .background(deviceRowColor(peer.isOnline))
            .clickable(onClick = onClick)
            .padding(start = 16.dp, end = 14.dp)
            .testTag("peer_card_${peer.deviceCode}"),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box {
            QqAvatar(
                nickname = peer.nickname,
                platform = peer.platform,
                isOnline = peer.isOnline,
                size = 48.dp,
                showStatusDot = false,
            )
            if (peer.unreadCount > 0) {
                Box(
                    modifier = Modifier
                        .align(Alignment.TopEnd)
                        .offset(x = 7.dp, y = (-5).dp)
                        .widthIn(min = 17.dp)
                        .height(17.dp)
                        .background(DangerRed, CircleShape)
                        .padding(horizontal = 4.dp),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(
                        text = if (peer.unreadCount > 99) "99+" else peer.unreadCount.toString(),
                        color = Color.White,
                        fontSize = 10.sp,
                        lineHeight = 10.sp,
                    )
                }
            }
        }
        Spacer(Modifier.width(12.dp))
        Column(
            modifier = Modifier
                .weight(1f)
                .fillMaxHeight()
                .padding(vertical = 13.dp),
        ) {
            Text(
                text = peer.nickname.ifBlank { "未命名设备" },
                color = MaterialTheme.colorScheme.onSurface,
                style = MaterialTheme.typography.titleMedium,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Spacer(Modifier.height(5.dp))
            Text(
                text = preview,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                fontSize = 13.sp,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
        if (timestamp > 0L) {
            Box(
                modifier = Modifier
                    .fillMaxHeight()
                    .padding(start = 8.dp, top = 15.dp),
            ) {
                Text(
                    text = formatConversationTime(timestamp),
                    color = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.6f),
                    style = MaterialTheme.typography.labelSmall,
                )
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
    val platformIcon = if (isDesktop) Icons.Filled.Computer else Icons.Filled.Smartphone
    val platformLabel = if (isDesktop) "Windows" else "安卓"

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .background(deviceRowColor(peer.isOnline))
            .clickable(onClick = onClick)
            .padding(horizontal = 12.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        QqAvatar(
            nickname = peer.nickname,
            platform = peer.platform,
            isOnline = peer.isOnline,
            showStatusDot = false,
            size = 44.dp,
        )
        Spacer(Modifier.width(12.dp))
        Column(modifier = Modifier.weight(1f)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(
                    imageVector = platformIcon,
                    contentDescription = platformLabel,
                    tint = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.size(15.dp),
                )
                Spacer(Modifier.width(5.dp))
                Text(
                    text = peer.nickname.ifBlank { "未命名设备" },
                    color = MaterialTheme.colorScheme.onSurface,
                    style = MaterialTheme.typography.titleMedium,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.testTag("peer_name_${peer.deviceCode}"),
                )
            }
            Spacer(Modifier.height(4.dp))
            Text(
                text = peer.ipAddress.ifBlank { "未知地址" },
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                fontSize = 13.sp,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.testTag("peer_ip_${peer.deviceCode}"),
            )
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
