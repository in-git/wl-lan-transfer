package com.example.ui.screens

import android.widget.Toast
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.example.ui.LanViewModel
import com.example.ui.UpdateUiState
import com.example.ui.components.HigAlertDialog
import com.example.ui.components.hig.HigLargeTitle
import com.example.ui.components.hig.HigToolbar
import com.example.ui.settings.AppSection
import com.example.ui.settings.EditNicknameDialog
import com.example.ui.settings.ExportSection
import com.example.ui.settings.FilingSection
import com.example.ui.settings.MessageSection
import com.example.ui.settings.MyDeviceSection
import com.example.ui.settings.UpdateDialog

@Composable
fun SettingsScreen(
    viewModel: LanViewModel,
    onBack: () -> Unit,
    embedded: Boolean = false,
    onOpenExportCenter: () -> Unit = {},
) {
    val context = LocalContext.current
    val profile by viewModel.profile.collectAsStateWithLifecycle()
    val allPeers by viewModel.allPeers.collectAsStateWithLifecycle()
    val isServiceRunning by viewModel.isServiceRunning.collectAsStateWithLifecycle()
    val localIps by viewModel.localIps.collectAsStateWithLifecycle()
    val updateState by viewModel.updateState.collectAsStateWithLifecycle()
    var showEditNicknameDialog by rememberSaveable { mutableStateOf(false) }
    var showClearConfirm by rememberSaveable { mutableStateOf(false) }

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
                if (embedded) {
                    HigLargeTitle(title = "设置")
                } else {
                    HigToolbar(
                        title = "设置",
                        onBack = onBack,
                        backButtonModifier = Modifier.testTag("settings_back_button"),
                    )
                }

                Column(
                    modifier = Modifier
                        .weight(1f)
                        .fillMaxWidth()
                        .verticalScroll(rememberScrollState())
                        .padding(horizontal = 16.dp)
                        .padding(bottom = 24.dp),
                    verticalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    Spacer(Modifier.size(8.dp))

                    MyDeviceSection(
                        profile = profile,
                        isServiceRunning = isServiceRunning,
                        localIps = localIps,
                        onEditNickname = { showEditNicknameDialog = true },
                    )

                    Spacer(Modifier.size(12.dp))
                    ExportSection(onClick = onOpenExportCenter)

                    Spacer(Modifier.size(12.dp))
                    MessageSection(
                        profile = profile,
                        onNotificationsChange = viewModel::setNotificationsEnabled,
                        onMessageSoundChange = viewModel::setMessageSoundEnabled,
                        onClearMessages = { showClearConfirm = true },
                    )

                    Spacer(Modifier.size(12.dp))
                    AppSection(
                        profile = profile,
                        updateStatus = updateStatusText(updateState),
                        onCheckUpdate = { viewModel.checkForUpdates() },
                        onBackgroundServiceChange = viewModel::setBackgroundServiceEnabled,
                    )

                    Spacer(Modifier.size(12.dp))
                    FilingSection()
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

    if (showClearConfirm) {
        HigAlertDialog(
            title = "清空全部消息",
            onDismiss = { showClearConfirm = false },
            confirmText = "清空",
            onConfirm = {
                showClearConfirm = false
                viewModel.clearAllMessages()
                Toast.makeText(context, "已清空全部消息", Toast.LENGTH_SHORT).show()
            },
            dismissText = "取消",
            content = {
                Text(
                    text = "确定要删除所有会话的聊天记录吗？此操作不可恢复。",
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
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

private fun updateStatusText(state: UpdateUiState): String = when (state) {
    UpdateUiState.Idle -> "检查是否有新版本"
    is UpdateUiState.Checking -> "正在检查更新…"
    is UpdateUiState.Available -> "发现新版本 ${state.info.manifest.versionName}"
    is UpdateUiState.Downloading -> state.progress?.let { "正在下载 $it%" } ?: "正在下载更新包…"
    is UpdateUiState.ReadyToInstall -> "版本 ${state.info.manifest.versionName} 已就绪"
    UpdateUiState.UpToDate -> "已是最新版本"
    is UpdateUiState.Error -> state.message
}
