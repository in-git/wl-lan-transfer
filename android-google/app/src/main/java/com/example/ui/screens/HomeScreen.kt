package com.example.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.outlined.AddCircleOutline
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.example.data.local.PeerEntity
import com.example.network.NetworkUtils
import com.example.ui.LanViewModel
import com.example.ui.components.CompactTextField
import com.example.ui.components.QqAvatar
import com.example.ui.components.WeChatTopBar
import com.example.ui.theme.DangerRed
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale

@Composable
fun HomeScreen(
    viewModel: LanViewModel,
    onPeerClick: (PeerEntity) -> Unit,
) {
    val allPeers by viewModel.allPeers.collectAsStateWithLifecycle()
    var searchText by rememberSaveable { mutableStateOf("") }
    var isSearching by rememberSaveable { mutableStateOf(false) }

    val visiblePeers = remember(allPeers, searchText, isSearching) {
        if (!isSearching || searchText.isBlank()) {
            allPeers
        } else {
            allPeers.filter { peer ->
                peer.nickname.contains(searchText, true) ||
                    peer.ipAddress.contains(searchText, true) ||
                    NetworkUtils.formatDeviceCode(peer.deviceCode).contains(searchText, true)
            }
        }
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background),
        contentAlignment = Alignment.TopCenter,
    ) {
        Column(modifier = Modifier.widthIn(max = 680.dp).fillMaxSize()) {
            if (isSearching) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .statusBarsPadding()
                        .height(56.dp)
                        .padding(end = 12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    IconButton(onClick = {
                        isSearching = false
                        searchText = ""
                    }) {
                        Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "返回")
                    }
                    CompactTextField(
                        value = searchText,
                        onValueChange = { searchText = it },
                        placeholder = "搜索",
                        leadingIcon = {
                            Icon(
                                imageVector = Icons.Filled.Search,
                                contentDescription = null,
                                tint = MaterialTheme.colorScheme.onSurfaceVariant,
                                modifier = Modifier.size(18.dp),
                            )
                        },
                        modifier = Modifier
                            .weight(1f)
                            .testTag("device_search_input"),
                    )
                    Text(
                        text = "取消",
                        color = MaterialTheme.colorScheme.primary,
                        fontSize = 15.sp,
                        modifier = Modifier
                            .clickable {
                                isSearching = false
                                searchText = ""
                            }
                            .padding(start = 12.dp),
                    )
                }
            } else {
                WeChatTopBar(
                    title = "微信",
                    actions = {
                        IconButton(
                            onClick = { isSearching = true },
                            modifier = Modifier.testTag("open_device_search"),
                        ) {
                            Icon(
                                imageVector = Icons.Filled.Search,
                                contentDescription = "搜索",
                                tint = Color(0xFF191919),
                                modifier = Modifier.size(25.dp),
                            )
                        }
                        IconButton(onClick = { }) {
                            Icon(
                                imageVector = Icons.Outlined.AddCircleOutline,
                                contentDescription = "更多",
                                tint = Color(0xFF191919),
                                modifier = Modifier.size(26.dp),
                            )
                        }
                    },
                )
            }

            if (visiblePeers.isEmpty()) {
                Box(
                    modifier = Modifier.weight(1f).fillMaxWidth(),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(
                        text = if (searchText.isBlank()) "暂无会话，可在通讯录中选择设备" else "未找到相关设备",
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        fontSize = 14.sp,
                    )
                }
            } else {
                LazyColumn(
                    modifier = Modifier
                        .weight(1f)
                        .fillMaxWidth()
                        .background(MaterialTheme.colorScheme.background),
                ) {
                    itemsIndexed(visiblePeers, key = { _, peer -> peer.deviceCode }) { index, peer ->
                        ConversationRow(peer = peer, onClick = { onPeerClick(peer) })
                        if (index < visiblePeers.lastIndex) {
                            HorizontalDivider(
                                modifier = Modifier.padding(start = 76.dp),
                                thickness = 0.5.dp,
                                color = Color(0xFFD9D9D9),
                            )
                        }
                    }
                }
            }
        }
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

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .height(76.dp)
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
                color = Color(0xFF191919),
                fontSize = 16.sp,
                fontWeight = FontWeight.Normal,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Spacer(Modifier.height(5.dp))
            Text(
                text = preview,
                color = Color(0xFF888888),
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
                    color = Color(0xFFB2B2B2),
                    fontSize = 11.sp,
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
