package com.example.ui.screens

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.widget.Toast
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ChevronRight
import androidx.compose.material.icons.filled.ContentCopy
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.example.R
import com.example.data.local.PeerEntity
import com.example.network.NetworkUtils
import com.example.ui.LanViewModel
import com.example.ui.components.CompactTextField
import com.example.ui.components.QqAvatar
import com.example.ui.theme.DangerRed
import com.example.ui.theme.HigShapes
import com.example.ui.theme.OfflineSlate
import com.example.ui.theme.OnlineGreen
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

@Composable
fun HomeScreen(
    viewModel: LanViewModel,
    onPeerClick: (PeerEntity) -> Unit,
    onSettingsClick: () -> Unit,
) {
    val context = LocalContext.current
    val profile by viewModel.profile.collectAsStateWithLifecycle()
    val allPeers by viewModel.allPeers.collectAsStateWithLifecycle()
    val isServiceRunning by viewModel.isServiceRunning.collectAsStateWithLifecycle()
    val localIps by viewModel.localIps.collectAsStateWithLifecycle()
    var searchText by rememberSaveable { mutableStateOf("") }

    val visiblePeers = remember(allPeers, searchText) {
        if (searchText.isBlank()) {
            allPeers
        } else {
            allPeers.filter { peer ->
                peer.nickname.contains(searchText, true) ||
                    peer.ipAddress.contains(searchText, true) ||
                    NetworkUtils.formatDeviceCode(peer.deviceCode).contains(searchText, true)
            }
        }
    }

    Scaffold(
        containerColor = MaterialTheme.colorScheme.background,
        contentWindowInsets = WindowInsets(0, 0, 0, 0),
    ) { _ ->
        Box(
            modifier = Modifier.fillMaxSize(),
            contentAlignment = Alignment.TopCenter,
        ) {
            Column(
                modifier = Modifier
                    .widthIn(max = 680.dp)
                    .fillMaxSize(),
            ) {
                // 顶部个人卡片：整卡进入设置，设备码仍可单独复制
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(MaterialTheme.colorScheme.surface)
                        .statusBarsPadding()
                        .padding(horizontal = 16.dp, vertical = 12.dp),
                ) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(HigShapes.card)
                            .clickable(onClick = onSettingsClick)
                            .testTag("profile_settings_card"),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        QqAvatar(
                            nickname = profile.nickname,
                            platform = "android",
                            isOnline = isServiceRunning,
                            size = 48.dp,
                        )
                        Spacer(Modifier.width(12.dp))
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = profile.nickname.ifBlank { "未命名设备" },
                                style = MaterialTheme.typography.titleMedium,
                                color = MaterialTheme.colorScheme.onSurface,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                            Spacer(Modifier.height(4.dp))
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                            ) {
                                Surface(
                                    color = MaterialTheme.colorScheme.surfaceVariant,
                                    shape = HigShapes.control,
                                    modifier = Modifier
                                        .clickable {
                                            val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                                            clipboard.setPrimaryClip(ClipData.newPlainText("device_code", NetworkUtils.formatDeviceCode(profile.deviceCode)))
                                            Toast.makeText(context, "已复制设备码 ${NetworkUtils.formatDeviceCode(profile.deviceCode)}", Toast.LENGTH_SHORT).show()
                                        }
                                        .testTag("copy_device_code_pill"),
                                ) {
                                    Row(
                                        modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
                                        verticalAlignment = Alignment.CenterVertically,
                                    ) {
                                        Text(
                                            text = "码 ${NetworkUtils.formatDeviceCode(profile.deviceCode)}",
                                            style = MaterialTheme.typography.labelSmall,
                                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                                        )
                                        Spacer(Modifier.width(4.dp))
                                        Icon(
                                            imageVector = Icons.Filled.ContentCopy,
                                            contentDescription = "复制设备码",
                                            tint = MaterialTheme.colorScheme.onSurfaceVariant,
                                            modifier = Modifier.size(12.dp),
                                        )
                                    }
                                }
                                Text(
                                    text = localIps.firstOrNull() ?: "无局域网 IP",
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                            }
                        }
                        Icon(
                            imageVector = Icons.Filled.ChevronRight,
                            contentDescription = "进入设置",
                            tint = MaterialTheme.colorScheme.onSurfaceVariant,
                            modifier = Modifier.size(20.dp),
                        )
                    }
                }

                // 40dp 紧凑搜索框
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(MaterialTheme.colorScheme.surface)
                        .padding(horizontal = 16.dp, vertical = 8.dp),
                ) {
                    CompactTextField(
                        value = searchText,
                        onValueChange = { searchText = it },
                        placeholder = "搜索",
                        leadingIcon = {
                            Icon(
                                imageVector = Icons.Filled.Search,
                                contentDescription = "搜索设备",
                                tint = MaterialTheme.colorScheme.onSurfaceVariant,
                                modifier = Modifier.size(18.dp),
                            )
                        },
                        modifier = Modifier
                            .fillMaxWidth()
                            .testTag("device_search_input"),
                    )
                }

                // Peer List or Empty State
                if (visiblePeers.isEmpty()) {
                    EmptyDiscoveryState(
                        modifier = Modifier
                            .weight(1f)
                            .fillMaxWidth(),
                    )
                } else {
                    LazyColumn(
                        modifier = Modifier
                            .weight(1f)
                            .fillMaxWidth(),
                        contentPadding = PaddingValues(
                            start = 12.dp,
                            end = 12.dp,
                            top = 4.dp,
                            bottom = 12.dp,
                        ),
                        verticalArrangement = Arrangement.spacedBy(0.dp),
                    ) {
                        itemsIndexed(visiblePeers, key = { _, peer -> peer.deviceCode }) { index, peer ->
                            Column {
                                QqPeerCard(
                                    peer = peer,
                                    onClick = { onPeerClick(peer) },
                                )
                                if (index < visiblePeers.lastIndex) {
                                    HorizontalDivider(
                                        modifier = Modifier.padding(start = 68.dp, end = 12.dp),
                                        thickness = 0.5.dp,
                                        color = MaterialTheme.colorScheme.outline.copy(alpha = 0.35f),
                                    )
                                }
                            }
                        }
                    }
                }
            }
        }
    }

}

@Composable
private fun QqPeerCard(
    peer: PeerEntity,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val isDesktop = peer.platform.contains("win", true) ||
        peer.platform.contains("desktop", true) ||
        peer.platform.contains("pc", true)
    val timeFormat = remember { SimpleDateFormat("HH:mm", Locale.getDefault()) }
    val enterProgress = remember { Animatable(0f) }
    LaunchedEffect(Unit) {
        enterProgress.animateTo(1f, animationSpec = spring(stiffness = 300f, dampingRatio = 0.6f))
    }

    Row(
        modifier = modifier
            .fillMaxWidth()
            .height(72.dp)
            .clickable(onClick = onClick)
            .graphicsLayer {
                alpha = enterProgress.value
                translationY = (1f - enterProgress.value) * 8f
            }
            .testTag("peer_card_${peer.deviceCode}"),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Spacer(Modifier.width(12.dp))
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
                Text(
                    text = peer.nickname.ifBlank { "未命名设备" },
                    style = MaterialTheme.typography.bodyLarge,
                    fontWeight = FontWeight.Medium,
                    color = MaterialTheme.colorScheme.onSurface,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f, fill = false),
                )
                Spacer(Modifier.width(8.dp))
                Surface(
                    color = MaterialTheme.colorScheme.primaryContainer,
                    shape = HigShapes.control,
                ) {
                    Text(
                        text = if (isDesktop) "Windows" else "Android",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.primary,
                        modifier = Modifier.padding(horizontal = 8.dp, vertical = 2.dp),
                    )
                }
            }
            Spacer(Modifier.height(2.dp))
            Text(
                text = "码 ${NetworkUtils.formatDeviceCode(peer.deviceCode)} · ${peer.ipAddress}",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            if (peer.lastMessagePreview.isNotBlank()) {
                Text(
                    text = peer.lastMessagePreview.replace("\n", " "),
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.8f),
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }

        Spacer(Modifier.width(8.dp))
        Column(horizontalAlignment = Alignment.End) {
            val displayTime = if (peer.lastMessageTime > 0L) peer.lastMessageTime else peer.lastSeenAt
            Text(
                text = timeFormat.format(Date(displayTime)),
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            Spacer(Modifier.height(4.dp))
            Row(verticalAlignment = Alignment.CenterVertically) {
                if (peer.isOnline) {
                    Box(
                        modifier = Modifier
                            .size(6.dp)
                            .clip(CircleShape)
                            .background(OnlineGreen),
                    )
                    Spacer(Modifier.width(4.dp))
                    Text(
                        text = stringResource(R.string.status_online),
                        style = MaterialTheme.typography.labelSmall,
                        color = OnlineGreen,
                    )
                } else {
                    Text(
                        text = stringResource(R.string.status_offline),
                        style = MaterialTheme.typography.labelSmall,
                        color = OfflineSlate,
                    )
                }
                if (peer.unreadCount > 0) {
                    Spacer(Modifier.width(8.dp))
                    Box(
                        modifier = Modifier
                            .size(20.dp)
                            .clip(CircleShape)
                            .background(DangerRed),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(
                            text = if (peer.unreadCount > 99) "99+" else peer.unreadCount.toString(),
                            color = Color.White,
                            fontSize = 11.sp,
                            fontWeight = FontWeight.Bold,
                        )
                    }
                }
            }
        }
        Spacer(Modifier.width(12.dp))
    }
}

@Composable
private fun EmptyDiscoveryState(
    modifier: Modifier = Modifier,
) {
    Column(
        modifier = modifier.padding(24.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        ScanningRadarIcon()
        Spacer(Modifier.height(16.dp))
        Text(
            text = "暂无设备",
            style = MaterialTheme.typography.titleMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}

@Composable
private fun ScanningRadarIcon(
    modifier: Modifier = Modifier,
    iconSize: Dp = 160.dp,
) {
    val transition = rememberInfiniteTransition(label = "radar")
    val rotation by transition.animateFloat(
        initialValue = 0f,
        targetValue = 360f,
        animationSpec = infiniteRepeatable(
            animation = tween(durationMillis = 2400, easing = LinearEasing),
        ),
        label = "radar_rotation",
    )
    val pulse by transition.animateFloat(
        initialValue = 0f,
        targetValue = 1f,
        animationSpec = infiniteRepeatable(
            animation = tween(durationMillis = 2400, easing = FastOutSlowInEasing),
        ),
        label = "radar_pulse",
    )
    val primary = MaterialTheme.colorScheme.primary
    val ringColor = primary.copy(alpha = 0.18f)

    Canvas(modifier = modifier.size(iconSize)) {
        val radius = size.minDimension / 2f
        val radarCenter = center

        // 同心扫描圈
        for (i in 1..3) {
            drawCircle(
                color = ringColor,
                radius = radius * i / 3f,
                center = radarCenter,
                style = Stroke(width = 2f),
            )
        }

        // 旋转扫描扇形
        rotate(degrees = rotation, pivot = radarCenter) {
            drawArc(
                brush = Brush.sweepGradient(
                    colors = listOf(Color.Transparent, primary.copy(alpha = 0.45f)),
                    center = radarCenter,
                ),
                startAngle = 0f,
                sweepAngle = 90f,
                useCenter = true,
            )
        }

        // 中心点
        drawCircle(color = primary, radius = 6f, center = radarCenter)

        // 扩散脉冲
        drawCircle(
            color = primary.copy(alpha = (1f - pulse) * 0.35f),
            radius = radius * pulse,
            center = radarCenter,
            style = Stroke(width = 3f),
        )
    }
}

