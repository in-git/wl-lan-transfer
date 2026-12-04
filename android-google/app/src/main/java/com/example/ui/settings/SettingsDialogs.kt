package com.example.ui.settings

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.size
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowForward
import androidx.compose.material.icons.outlined.Shuffle
import androidx.compose.material3.CircularProgressIndicator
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
import androidx.compose.ui.Alignment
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
    // 检查、结果、下载与安装共用同一个弹窗，避免连续弹出多个框。
    if (state is UpdateUiState.Idle) return
    if (state is UpdateUiState.Checking && state.silent) return

    val title = when (state) {
        is UpdateUiState.Checking -> "检查更新"
        is UpdateUiState.Available -> "发现新版本 ${state.info.manifest.versionName}"
        is UpdateUiState.Downloading -> "正在下载 ${state.info.manifest.versionName}"
        is UpdateUiState.ReadyToInstall -> "更新包已就绪"
        UpdateUiState.UpToDate -> "已是最新版本"
        is UpdateUiState.Error ->
            if (state.info == null) "检查更新失败" else "下载更新失败"
        UpdateUiState.Idle -> return
    }
    val confirmText = when (state) {
        is UpdateUiState.Checking -> "正在检查…"
        is UpdateUiState.Available -> "下载并安装"
        is UpdateUiState.Downloading -> "取消下载"
        is UpdateUiState.ReadyToInstall -> "立即安装"
        UpdateUiState.UpToDate -> "知道了"
        is UpdateUiState.Error -> if (state.info == null) "知道了" else "重试"
        UpdateUiState.Idle -> ""
    }
    val dismissText = when (state) {
        is UpdateUiState.Checking -> "取消"
        is UpdateUiState.Available -> "稍后"
        is UpdateUiState.Downloading -> null
        is UpdateUiState.ReadyToInstall -> "稍后"
        UpdateUiState.UpToDate -> null
        is UpdateUiState.Error -> if (state.info == null) null else "取消"
        UpdateUiState.Idle -> null
    }
    val confirm: () -> Unit = when (state) {
        is UpdateUiState.Checking -> ({})
        is UpdateUiState.Available -> ({ onDownload(state.info) })
        is UpdateUiState.Downloading -> ({ onCancelDownload(); onDismiss() })
        is UpdateUiState.ReadyToInstall -> ({ onInstall() })
        UpdateUiState.UpToDate -> ({ onDismiss() })
        is UpdateUiState.Error -> {
            val info = state.info
            if (info == null) ({ onDismiss() }) else ({ onDownload(info) })
        }
        UpdateUiState.Idle -> ({})
    }
    val dismiss: () -> Unit = {
        if (state is UpdateUiState.Downloading) onCancelDownload()
        onDismiss()
    }

    HigAlertDialog(
        title = title,
        onDismiss = dismiss,
        confirmText = confirmText,
        confirmEnabled = state !is UpdateUiState.Checking,
        onConfirm = confirm,
        dismissText = dismissText,
        content = {
            when (state) {
                is UpdateUiState.Checking -> UpdateCheckingContent()
                is UpdateUiState.Available -> UpdateReleaseNotes(state.info)
                is UpdateUiState.Downloading -> UpdateDownloadContent(state.progress)
                is UpdateUiState.ReadyToInstall -> UpdateBody(
                    "版本 ${state.info.manifest.versionName} 已下载并校验完成，安装时请按系统提示操作。",
                )
                UpdateUiState.UpToDate -> UpdateBody(
                    "当前版本 v${BuildConfig.VERSION_NAME} 已是最新，无需更新。",
                )
                is UpdateUiState.Error -> UpdateBody(state.message, isError = true)
                UpdateUiState.Idle -> Unit
            }
        },
    )
}

@Composable
private fun UpdateCheckingContent() {
    Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        CircularProgressIndicator(
            modifier = Modifier.size(18.dp),
            strokeWidth = 2.dp,
            color = MaterialTheme.colorScheme.primary,
        )
        Text(
            text = "正在获取版本信息…",
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}

@Composable
private fun UpdateDownloadContent(progress: Int?) {
    Column(
        modifier = Modifier.fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        if (progress == null) {
            LinearProgressIndicator(
                modifier = Modifier.fillMaxWidth(),
                gapSize = 0.dp,
            )
            UpdateBody("正在下载更新包…")
        } else {
            LinearProgressIndicator(
                progress = { progress / 100f },
                modifier = Modifier.fillMaxWidth(),
                gapSize = 0.dp,
                drawStopIndicator = {},
            )
            UpdateBody("已下载 $progress%")
        }
    }
}

@Composable
private fun UpdateBody(text: String, isError: Boolean = false) {
    Text(
        text = text,
        style = MaterialTheme.typography.bodyMedium,
        color = if (isError) {
            MaterialTheme.colorScheme.error
        } else {
            MaterialTheme.colorScheme.onSurfaceVariant
        },
    )
}

@Composable
private fun UpdateReleaseNotes(info: AppUpdateInfo) {
    Column(
        modifier = Modifier.fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Text(
                text = "v${BuildConfig.VERSION_NAME}",
                style = MaterialTheme.typography.labelMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            Icon(
                imageVector = Icons.AutoMirrored.Outlined.ArrowForward,
                contentDescription = null,
                tint = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.size(14.dp),
            )
            Text(
                text = "v${info.manifest.versionName}",
                style = MaterialTheme.typography.labelMedium.copy(fontWeight = FontWeight.SemiBold),
                color = MaterialTheme.colorScheme.primary,
            )
        }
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
