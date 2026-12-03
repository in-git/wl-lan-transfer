package com.example.ui.screens

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.widget.Toast
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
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
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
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
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ContentCopy
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.SystemUpdate
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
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
import com.example.BuildConfig
import com.example.R
import com.example.data.local.PeerEntity
import com.example.network.NetworkUtils
import com.example.ui.LanViewModel
import com.example.ui.PeerFilter
import com.example.ui.UpdateUiState
import com.example.ui.components.HigAlertDialog
import com.example.ui.components.QqAvatar
import com.example.update.AppUpdateInfo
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
) {
    val context = LocalContext.current
    val profile by viewModel.profile.collectAsStateWithLifecycle()
    val allPeers by viewModel.allPeers.collectAsStateWithLifecycle()
    val filteredPeers by viewModel.filteredPeers.collectAsStateWithLifecycle()
    val currentFilter by viewModel.peerFilter.collectAsStateWithLifecycle()
    val isServiceRunning by viewModel.isServiceRunning.collectAsStateWithLifecycle()
    val localIps by viewModel.localIps.collectAsStateWithLifecycle()
    val updateState by viewModel.updateState.collectAsStateWithLifecycle()

    var showEditNicknameDialog by rememberSaveable { mutableStateOf(false) }

    val installPermissionLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.StartActivityForResult(),
    ) {
        if (viewModel.canRequestPackageInstalls()) {
            viewModel.createInstallIntent()?.let { intent ->
                runCatching { context.startActivity(intent) }
            }
        } else {
            Toast.makeText(context, "请允许安装未知应用后再试", Toast.LENGTH_SHORT).show()
        }
    }
    val launchInstaller = {
        if (viewModel.canRequestPackageInstalls()) {
            viewModel.createInstallIntent()?.let { intent ->
                runCatching { context.startActivity(intent) }.onFailure {
                    Toast.makeText(context, "无法打开系统安装器", Toast.LENGTH_SHORT).show()
                }
            }
        } else {
            runCatching { installPermissionLauncher.launch(viewModel.createInstallPermissionIntent()) }
                .onFailure { Toast.makeText(context, "无法打开安装权限设置", Toast.LENGTH_SHORT).show() }
        }
        Unit
    }

    LaunchedEffect(allPeers) {
        viewModel.checkForUpdates(automatic = true)
    }

    val onlineCount = remember(allPeers) { allPeers.count { it.isOnline } }
    val desktopCount = remember(allPeers) {
        allPeers.count {
            it.platform.contains("win", true) || it.platform.contains("desktop", true) || it.platform.contains("pc", true)
        }
    }
    val androidCount = remember(allPeers) {
        allPeers.count { it.platform.contains("android", true) }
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
                // 顶部标题区：系统背景、细分隔线，避免渐变堆砌
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(MaterialTheme.colorScheme.surface)
                        .statusBarsPadding()
                        .padding(horizontal = 16.dp, vertical = 12.dp),
                ) {
                    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            QqAvatar(
                                nickname = profile.nickname,
                                seedKey = profile.deviceCode,
                                platform = "android",
                                isOnline = isServiceRunning,
                                size = 48.dp,
                                colorIndexOverride = profile.avatarColorIndex,
                                modifier = Modifier
                                    .clickable { showEditNicknameDialog = true }
                                    .testTag("my_avatar_button"),
                            )
                            Spacer(Modifier.width(12.dp))
                            Column(modifier = Modifier.weight(1f)) {
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    modifier = Modifier.clickable { showEditNicknameDialog = true },
                                ) {
                                    Text(
                                        text = profile.nickname.ifBlank { "未命名设备" },
                                        style = MaterialTheme.typography.titleLarge,
                                        color = MaterialTheme.colorScheme.onSurface,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis,
                                    )
                                    Spacer(Modifier.width(4.dp))
                                    Icon(
                                        imageVector = Icons.Filled.Edit,
                                        contentDescription = "修改昵称",
                                        tint = MaterialTheme.colorScheme.onSurfaceVariant,
                                        modifier = Modifier.size(16.dp),
                                    )
                                }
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
                                        style = MaterialTheme.typography.labelSmall,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    )
                                }
                            }
                            IconButton(
                                onClick = { viewModel.checkForUpdates() },
                                enabled = updateState !is UpdateUiState.Downloading,
                                modifier = Modifier.testTag("check_update_button"),
                            ) {
                                Icon(
                                    imageVector = Icons.Filled.SystemUpdate,
                                    contentDescription = "检查更新",
                                    tint = if (updateState is UpdateUiState.Available || updateState is UpdateUiState.ReadyToInstall) {
                                        MaterialTheme.colorScheme.primary
                                    } else {
                                        MaterialTheme.colorScheme.onSurfaceVariant
                                    },
                                )
                            }
                        }
                    }
                }

                // 分段筛选
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(MaterialTheme.colorScheme.surface)
                        .padding(horizontal = 16.dp, vertical = 12.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Surface(
                        color = MaterialTheme.colorScheme.surfaceVariant,
                        shape = HigShapes.control,
                        modifier = Modifier
                            .fillMaxWidth()
                            .horizontalScroll(rememberScrollState()),
                    ) {
                        Row(modifier = Modifier.padding(2.dp)) {
                            PeerFilterChip(
                                selected = currentFilter == PeerFilter.ALL,
                                label = "全部 (${allPeers.size})",
                                onClick = { viewModel.updateFilter(PeerFilter.ALL) },
                            )
                            PeerFilterChip(
                                selected = currentFilter == PeerFilter.ONLINE_ONLY,
                                label = "在线 ($onlineCount)",
                                onClick = { viewModel.updateFilter(PeerFilter.ONLINE_ONLY) },
                            )
                            PeerFilterChip(
                                selected = currentFilter == PeerFilter.DESKTOP_ONLY,
                                label = "Windows ($desktopCount)",
                                onClick = { viewModel.updateFilter(PeerFilter.DESKTOP_ONLY) },
                            )
                            PeerFilterChip(
                                selected = currentFilter == PeerFilter.ANDROID_ONLY,
                                label = "手机端 ($androidCount)",
                                onClick = { viewModel.updateFilter(PeerFilter.ANDROID_ONLY) },
                            )
                        }
                    }
                }

                // Peer List or Empty State
                if (filteredPeers.isEmpty()) {
                    EmptyDiscoveryState(
                        modifier = Modifier
                            .weight(1f)
                            .fillMaxWidth()
                            .windowInsetsPadding(WindowInsets.navigationBars),
                    )
                } else {
                    LazyColumn(
                        modifier = Modifier
                            .weight(1f)
                            .fillMaxWidth(),
                        contentPadding = PaddingValues(
                            start = 12.dp,
                            end = 12.dp,
                            top = 10.dp,
                            bottom = 24.dp,
                        ),
                        verticalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        itemsIndexed(filteredPeers, key = { _, peer -> peer.deviceCode }) { index, peer ->
                            Column {
                                QqPeerCard(
                                    peer = peer,
                                    onClick = { onPeerClick(peer) },
                                )
                                if (index < filteredPeers.lastIndex) {
                                    HorizontalDivider(
                                        modifier = Modifier.padding(start = 68.dp, end = 12.dp),
                                        thickness = 0.5.dp,
                                        color = MaterialTheme.colorScheme.outline.copy(alpha = 0.35f),
                                    )
                                }
                            }
                        }
                        item {
                            Spacer(Modifier.windowInsetsPadding(WindowInsets.navigationBars))
                        }
                    }
                }
            }
        }
    }

    if (showEditNicknameDialog) {
        EditNicknameDialog(
            currentNickname = profile.nickname,
            onDismiss = { showEditNicknameDialog = false },
            onConfirm = { newName ->
                viewModel.updateNickname(newName)
                showEditNicknameDialog = false
            },
        )
    }

    UpdateDialog(
        state = updateState,
        onDismiss = viewModel::dismissUpdate,
        onDownload = viewModel::downloadUpdate,
        onCancelDownload = viewModel::cancelDownload,
        onInstall = launchInstaller,
    )
}

@Composable
private fun UpdateDialog(
    state: UpdateUiState,
    onDismiss: () -> Unit,
    onDownload: (AppUpdateInfo) -> Unit,
    onCancelDownload: () -> Unit,
    onInstall: () -> Unit,
) {
    when (state) {
        UpdateUiState.Idle -> Unit
        is UpdateUiState.Checking -> {
            if (!state.silent) {
                HigAlertDialog(
                    title = "检查更新",
                    onDismiss = onDismiss,
                    confirmText = "正在检查…",
                    confirmEnabled = false,
                    onConfirm = {},
                    dismissText = null,
                    content = {
                        Text(
                            text = "正在从局域网 PC 获取版本信息",
                            style = MaterialTheme.typography.bodyMedium,
                        )
                    },
                )
            }
        }
        is UpdateUiState.Available -> {
            HigAlertDialog(
                title = "发现新版本 ${state.info.manifest.versionName}",
                onDismiss = onDismiss,
                confirmText = "下载并安装",
                onConfirm = { onDownload(state.info) },
                content = { UpdateReleaseNotes(state.info) },
            )
        }
        is UpdateUiState.Downloading -> {
            val cancel = {
                onCancelDownload()
                onDismiss()
            }
            HigAlertDialog(
                title = "下载版本 ${state.info.manifest.versionName}",
                onDismiss = cancel,
                confirmText = "取消下载",
                onConfirm = cancel,
                dismissText = null,
                content = {
                    Column(
                        modifier = Modifier.fillMaxWidth(),
                        verticalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        state.progress?.let { progress ->
                            LinearProgressIndicator(
                                progress = { progress / 100f },
                                modifier = Modifier.fillMaxWidth(),
                            )
                            Text(
                                text = "已下载 $progress%",
                                style = MaterialTheme.typography.bodyMedium,
                            )
                        } ?: run {
                            LinearProgressIndicator(modifier = Modifier.fillMaxWidth())
                            Text(
                                text = "正在下载更新包…",
                                style = MaterialTheme.typography.bodyMedium,
                            )
                        }
                    }
                },
            )
        }
        is UpdateUiState.ReadyToInstall -> {
            HigAlertDialog(
                title = "更新包已就绪",
                onDismiss = onDismiss,
                confirmText = "立即安装",
                onConfirm = onInstall,
                content = {
                    Text(
                        text = "版本 ${state.info.manifest.versionName} 已下载并校验完成。安装过程中请按系统提示操作。",
                        style = MaterialTheme.typography.bodyMedium,
                    )
                },
            )
        }
        UpdateUiState.UpToDate -> {
            HigAlertDialog(
                title = "已是最新版本",
                onDismiss = onDismiss,
                confirmText = "知道了",
                onConfirm = onDismiss,
                dismissText = null,
                content = {
                    Text(
                        text = "当前版本 ${BuildConfig.VERSION_NAME}，无需更新。",
                        style = MaterialTheme.typography.bodyMedium,
                    )
                },
            )
        }
        is UpdateUiState.Error -> {
            HigAlertDialog(
                title = if (state.info == null) "检查更新失败" else "下载更新失败",
                onDismiss = onDismiss,
                confirmText = if (state.info == null) "知道了" else "重试",
                onConfirm = {
                    val info = state.info
                    if (info == null) onDismiss() else onDownload(info)
                },
                dismissText = if (state.info == null) null else "取消",
                content = {
                    Text(
                        text = state.message,
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.error,
                    )
                },
            )
        }
    }
}

@Composable
private fun UpdateReleaseNotes(info: AppUpdateInfo) {
    Column(
        modifier = Modifier.fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Text(
            text = "当前 ${BuildConfig.VERSION_NAME} → 新版 ${info.manifest.versionName}",
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        val notes = info.manifest.releaseNotes.ifEmpty { listOf("修复已知问题并提升传输稳定性。") }
        notes.take(6).forEach { note ->
            Text(
                text = "• $note",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}

@Composable
private fun PeerFilterChip(
    selected: Boolean,
    label: String,
    onClick: () -> Unit,
) {
    Surface(
        shape = HigShapes.control,
        color = if (selected) MaterialTheme.colorScheme.surface else Color.Transparent,
        shadowElevation = if (selected) 1.dp else 0.dp,
        modifier = Modifier.clickable(onClick = onClick),
    ) {
        Text(
            text = label,
            style = MaterialTheme.typography.labelMedium,
            color = if (selected) {
                MaterialTheme.colorScheme.onSurface
            } else {
                MaterialTheme.colorScheme.onSurfaceVariant
            },
            modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp),
        )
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
            .height(76.dp)
            .clip(HigShapes.card)
            .background(MaterialTheme.colorScheme.surface)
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
            seedKey = peer.deviceCode,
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

@Composable
private fun EditNicknameDialog(
    currentNickname: String,
    onDismiss: () -> Unit,
    onConfirm: (String) -> Unit,
) {
    var text by rememberSaveable { mutableStateOf(currentNickname) }
    HigAlertDialog(
        title = "修改我的设备昵称",
        onDismiss = onDismiss,
        confirmText = "保存",
        confirmEnabled = text.isNotBlank(),
        onConfirm = { onConfirm(text.trim()) },
        content = {
            OutlinedTextField(
                value = text,
                onValueChange = { text = it.take(24) },
                label = { Text("设备昵称") },
                singleLine = true,
                shape = HigShapes.control,
                colors = OutlinedTextFieldDefaults.colors(
                    focusedContainerColor = MaterialTheme.colorScheme.surfaceVariant,
                    unfocusedContainerColor = MaterialTheme.colorScheme.surfaceVariant,
                    focusedBorderColor = Color.Transparent,
                    unfocusedBorderColor = Color.Transparent,
                ),
                modifier = Modifier.fillMaxWidth(),
            )
        },
    )
}

