package com.example.ui.screens

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.widget.Toast
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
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
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.ChevronRight
import androidx.compose.material.icons.filled.ContentCopy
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
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.example.BuildConfig
import com.example.R
import com.example.network.NetworkUtils
import com.example.ui.LanViewModel
import com.example.ui.UpdateUiState
import com.example.ui.components.HigAlertDialog
import com.example.ui.components.QqAvatar
import com.example.ui.theme.BorderColor
import com.example.ui.theme.HigShapes
import com.example.update.AppUpdateInfo

@Composable
fun SettingsScreen(
    viewModel: LanViewModel,
    onBack: () -> Unit,
    embedded: Boolean = false,
) {
    val context = LocalContext.current
    val profile by viewModel.profile.collectAsStateWithLifecycle()
    val allPeers by viewModel.allPeers.collectAsStateWithLifecycle()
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
                    .fillMaxSize()
                    .then(if (embedded) Modifier.statusBarsPadding() else Modifier),
            ) {
                if (!embedded) {
                    Surface(color = MaterialTheme.colorScheme.surface) {
                        Box(
                            modifier = Modifier
                                .fillMaxWidth()
                                .statusBarsPadding()
                                .padding(horizontal = 8.dp, vertical = 8.dp),
                        ) {
                            IconButton(
                                onClick = onBack,
                                modifier = Modifier
                                    .align(Alignment.CenterStart)
                                    .testTag("settings_back_button"),
                            ) {
                                Icon(
                                    imageVector = Icons.AutoMirrored.Filled.ArrowBack,
                                    contentDescription = "返回",
                                    tint = MaterialTheme.colorScheme.onSurface,
                                )
                            }
                            Text(
                                text = "设置",
                                style = MaterialTheme.typography.titleMedium,
                                color = MaterialTheme.colorScheme.onSurface,
                                modifier = Modifier.align(Alignment.Center),
                            )
                        }
                    }
                    HorizontalDivider(
                        thickness = 0.5.dp,
                        color = BorderColor,
                    )
                }

                Column(
                    modifier = Modifier
                        .weight(1f)
                        .fillMaxWidth()
                        .verticalScroll(rememberScrollState())
                        .padding(vertical = 8.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    SettingsSectionTitle("我的设备")
                    Surface(
                        color = MaterialTheme.colorScheme.surface,
                        shape = androidx.compose.ui.graphics.RectangleShape,
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clickable { showEditNicknameDialog = true }
                                .padding(16.dp)
                                .testTag("edit_profile_button"),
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
                                )
                                Spacer(Modifier.height(2.dp))
                                Text(
                                    text = "修改设备昵称",
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                            }
                            Icon(
                                imageVector = Icons.Filled.ChevronRight,
                                contentDescription = "修改设备昵称",
                                tint = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                    }

                    Surface(
                        color = MaterialTheme.colorScheme.surface,
                        shape = androidx.compose.ui.graphics.RectangleShape,
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Column {
                            SettingsInfoRow(
                                label = "设备码",
                                value = NetworkUtils.formatDeviceCode(profile.deviceCode),
                                onClick = {
                                    val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                                    clipboard.setPrimaryClip(
                                        ClipData.newPlainText(
                                            "device_code",
                                            NetworkUtils.formatDeviceCode(profile.deviceCode),
                                        ),
                                    )
                                    Toast.makeText(context, "设备码已复制", Toast.LENGTH_SHORT).show()
                                },
                                trailingIcon = true,
                            )
                            SettingsDivider()
                            SettingsInfoRow(
                                label = "局域网 IP",
                                value = localIps.firstOrNull() ?: "无局域网 IP",
                            )
                            SettingsDivider()
                            SettingsInfoRow(
                                label = "传输服务",
                                value = if (isServiceRunning) "运行中" else "未运行",
                            )
                        }
                    }

                    SettingsSectionTitle("消息")
                    Surface(
                        color = MaterialTheme.colorScheme.surface,
                        shape = androidx.compose.ui.graphics.RectangleShape,
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Column {
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(16.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(
                                        text = "允许通知",
                                        style = MaterialTheme.typography.bodyLarge,
                                        color = MaterialTheme.colorScheme.onSurface,
                                    )
                                    Spacer(Modifier.height(2.dp))
                                    Text(
                                        text = "关闭后新消息不再出现在通知栏",
                                        style = MaterialTheme.typography.bodySmall,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    )
                                }
                                Spacer(Modifier.width(12.dp))
                                Switch(
                                    checked = profile.notificationsEnabled,
                                    onCheckedChange = viewModel::setNotificationsEnabled,
                                    modifier = Modifier.testTag("notifications_switch"),
                                )
                            }
                            SettingsDivider()
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(16.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(
                                        text = "接收消息提示音",
                                        style = MaterialTheme.typography.bodyLarge,
                                        color = MaterialTheme.colorScheme.onSurface,
                                    )
                                    Spacer(Modifier.height(2.dp))
                                    Text(
                                        text = "收到新消息或文件时播放系统提示音",
                                        style = MaterialTheme.typography.bodySmall,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    )
                                }
                                Spacer(Modifier.width(12.dp))
                                Switch(
                                    checked = profile.messageSoundEnabled,
                                    onCheckedChange = viewModel::setMessageSoundEnabled,
                                    modifier = Modifier.testTag("message_sound_switch"),
                                )
                            }
                        }
                    }

                    SettingsSectionTitle("应用")
                    Surface(
                        color = MaterialTheme.colorScheme.surface,
                        shape = androidx.compose.ui.graphics.RectangleShape,
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Column {
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(16.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(
                                        text = "后台运行",
                                        style = MaterialTheme.typography.bodyLarge,
                                        color = MaterialTheme.colorScheme.onSurface,
                                    )
                                    Spacer(Modifier.height(2.dp))
                                    Text(
                                        text = "保持局域网发现与文件接收在后台持续运行",
                                        style = MaterialTheme.typography.bodySmall,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    )
                                }
                                Spacer(Modifier.width(12.dp))
                                Switch(
                                    checked = profile.backgroundServiceEnabled,
                                    onCheckedChange = viewModel::setBackgroundServiceEnabled,
                                    modifier = Modifier.testTag("background_service_switch"),
                                )
                            }
                            SettingsDivider()
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clickable(enabled = updateState !is UpdateUiState.Downloading) {
                                        viewModel.checkForUpdates()
                                    }
                                    .padding(16.dp)
                                    .testTag("check_update_button"),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Icon(
                                    imageVector = Icons.Filled.SystemUpdate,
                                    contentDescription = "检查更新",
                                    tint = MaterialTheme.colorScheme.primary,
                                    modifier = Modifier.size(22.dp),
                                )
                                Spacer(Modifier.width(12.dp))
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(
                                        text = "检查更新",
                                        style = MaterialTheme.typography.bodyLarge,
                                        color = MaterialTheme.colorScheme.onSurface,
                                    )
                                    Spacer(Modifier.height(2.dp))
                                    Text(
                                        text = updateStatusText(updateState),
                                        style = MaterialTheme.typography.bodySmall,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    )
                                }
                                Icon(
                                    imageVector = Icons.Filled.ChevronRight,
                                    contentDescription = null,
                                    tint = MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                            }
                            SettingsDivider()
                            SettingsInfoRow(
                                label = "应用名称",
                                value = stringResource(R.string.app_name),
                            )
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
private fun SettingsSectionTitle(text: String) {
    Text(
        text = text,
        style = MaterialTheme.typography.titleSmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = Modifier.padding(start = 16.dp, top = 4.dp),
    )
}

@Composable
private fun SettingsInfoRow(
    label: String,
    value: String,
    onClick: (() -> Unit)? = null,
    trailingIcon: Boolean = false,
) {
    val clickModifier = if (onClick == null) Modifier else Modifier.clickable(onClick = onClick)
    Row(
        modifier = clickModifier
            .fillMaxWidth()
            .padding(16.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(modifier = Modifier.weight(1f)) {
            Text(
                text = label,
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            Spacer(Modifier.height(2.dp))
            Text(
                text = value,
                style = MaterialTheme.typography.bodyLarge,
                color = MaterialTheme.colorScheme.onSurface,
            )
        }
        if (trailingIcon) {
            Icon(
                imageVector = Icons.Filled.ContentCopy,
                contentDescription = "复制$label",
                tint = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.size(18.dp),
            )
        }
    }
}

@Composable
private fun SettingsDivider() {
    HorizontalDivider(
        modifier = Modifier.padding(start = 16.dp),
        thickness = 0.5.dp,
        color = BorderColor,
    )
}

private fun updateStatusText(state: UpdateUiState): String = when (state) {
    UpdateUiState.Idle -> "检查是否有新版本"
    is UpdateUiState.Checking -> "正在检查更新…"
    is UpdateUiState.Available -> "发现新版本 ${state.info.manifest.versionName}"
    is UpdateUiState.Downloading -> state.progress?.let { "正在下载 $it%" } ?: "正在下载更新包…"
    is UpdateUiState.ReadyToInstall -> "版本 ${state.info.manifest.versionName} 已就绪"
    UpdateUiState.UpToDate -> "已是最新版本"
    is UpdateUiState.Error -> state.message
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
                        text = "已是最新版本，无需更新。",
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
