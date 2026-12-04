package com.example.ui.settings

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Shuffle
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.example.BuildConfig
import com.example.ui.UpdateUiState
import com.example.ui.components.HigAlertDialog
import com.example.ui.components.hig.HigTextField
import com.example.update.AppUpdateInfo
import com.example.util.randomNickname

@Composable
internal fun EditNicknameDialog(
    currentNickname: String,
    onDismiss: () -> Unit,
    onConfirm: (String) -> Unit,
) {
    var text by rememberSaveable { mutableStateOf(currentNickname.ifBlank { randomNickname() }) }
    HigAlertDialog(
        title = "修改我的设备昵称",
        onDismiss = onDismiss,
        confirmText = "保存",
        confirmEnabled = text.isNotBlank(),
        onConfirm = { onConfirm(text.trim()) },
        content = {
            HigTextField(
                value = text,
                onValueChange = { text = it.take(24) },
                placeholder = "设备昵称",
                trailing = {
                    IconButton(
                        onClick = { text = randomNickname(text) },
                        modifier = Modifier.testTag("edit_nickname_random_button"),
                    ) {
                        Icon(
                            imageVector = Icons.Outlined.Shuffle,
                            contentDescription = "换一个随机名字",
                            tint = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                },
                modifier = Modifier.fillMaxWidth(),
            )
        },
    )
}

@Composable
internal fun UpdateDialog(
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
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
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
                                gapSize = 0.dp,
                                drawStopIndicator = {},
                            )
                            Text(
                                text = "已下载 $progress%",
                                style = MaterialTheme.typography.bodyMedium,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        } ?: run {
                            LinearProgressIndicator(
                                modifier = Modifier.fillMaxWidth(),
                                gapSize = 0.dp,
                            )
                            Text(
                                text = "正在下载更新包…",
                                style = MaterialTheme.typography.bodyMedium,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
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
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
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
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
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
            style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.Medium),
            color = MaterialTheme.colorScheme.onSurface,
        )
        val notes = info.manifest.releaseNotes.ifEmpty { listOf("修复已知问题并提升传输稳定性。") }
        notes.take(6).forEach { note ->
            Text(
                text = "• $note",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.fillMaxWidth(),
            )
        }
    }
}
