package com.example.ui.settings

import com.example.R

import com.example.AppStrings

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.size
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowForward
import androidx.compose.material.icons.outlined.Shuffle
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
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
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.example.BuildConfig
import com.example.ui.UpdateUiState
import com.example.ui.components.HigAlertDialog
import com.example.ui.components.hig.HigTextField
import com.example.update.AppUpdateInfo
import com.example.util.randomNickname
import kotlinx.coroutines.delay

@Composable
internal fun EditNicknameDialog(
    currentNickname: String,
    onDismiss: () -> Unit,
    onConfirm: (String) -> Unit,
) {
    var text by rememberSaveable { mutableStateOf(currentNickname.ifBlank { randomNickname() }) }
    HigAlertDialog(
        title = AppStrings.get(R.string.dialog_edit_nickname),
        onDismiss = onDismiss,
        confirmText = AppStrings.get(R.string.action_save),
        confirmEnabled = text.isNotBlank(),
        onConfirm = { onConfirm(text.trim()) },
        content = {
            HigTextField(
                value = text,
                onValueChange = { text = it.take(24) },
                placeholder = AppStrings.get(R.string.hint_device_nickname),
                trailing = {
                    IconButton(
                        onClick = { text = randomNickname(text) },
                        modifier = Modifier.testTag("edit_nickname_random_button"),
                    ) {
                        Icon(
                            imageVector = Icons.Outlined.Shuffle,
                            contentDescription = AppStrings.get(R.string.action_random_name),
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
internal fun ClearAllMessagesDialog(
    onDismiss: () -> Unit,
    onConfirm: (deleteFiles: Boolean) -> Unit,
) {
    var deleteFiles by rememberSaveable { mutableStateOf(true) }
    var remaining by remember { mutableStateOf(3) }

    LaunchedEffect(Unit) {
        for (seconds in 2 downTo 0) {
            delay(1000)
            remaining = seconds
        }
    }

    HigAlertDialog(
        title = AppStrings.get(R.string.label_clear_all_messages),
        onDismiss = onDismiss,
        confirmText = AppStrings.get(R.string.action_clear),
        confirmEnabled = remaining == 0,
        onConfirm = { onConfirm(deleteFiles) },
        dismissText = AppStrings.get(R.string.action_cancel),
        content = {
            Column(
                modifier = Modifier.fillMaxWidth(),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Text(
                    text = AppStrings.get(R.string.dialog_delete_irreversible),
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clickable { deleteFiles = !deleteFiles },
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Checkbox(
                        checked = deleteFiles,
                        onCheckedChange = { deleteFiles = it },
                    )
                    Text(
                        text = AppStrings.get(R.string.label_clear_files_too),
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurface,
                    )
                }
                if (remaining > 0) {
                    Text(
                        text = AppStrings.get(R.string.status_clear_countdown, remaining),
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }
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
        is UpdateUiState.Checking -> AppStrings.get(R.string.action_check_updates)
        is UpdateUiState.Available -> AppStrings.get(R.string.update_found, state.info.manifest.versionName)
        is UpdateUiState.Downloading -> AppStrings.get(R.string.update_downloading_version, state.info.manifest.versionName)
        is UpdateUiState.ReadyToInstall -> AppStrings.get(R.string.status_update_ready)
        UpdateUiState.UpToDate -> AppStrings.get(R.string.status_up_to_date)
        is UpdateUiState.Error ->
            if (state.info == null) AppStrings.get(R.string.status_check_update_failed) else AppStrings.get(R.string.status_download_update_failed)
        UpdateUiState.Idle -> return
    }
    val confirmText = when (state) {
        is UpdateUiState.Checking -> AppStrings.get(R.string.status_checking)
        is UpdateUiState.Available -> AppStrings.get(R.string.action_download_install)
        is UpdateUiState.Downloading -> AppStrings.get(R.string.action_cancel_download)
        is UpdateUiState.ReadyToInstall -> AppStrings.get(R.string.action_install_now)
        UpdateUiState.UpToDate -> AppStrings.get(R.string.action_got_it)
        is UpdateUiState.Error -> if (state.info == null) AppStrings.get(R.string.action_got_it) else AppStrings.get(R.string.action_retry)
        UpdateUiState.Idle -> ""
    }
    val dismissText = when (state) {
        is UpdateUiState.Checking -> AppStrings.get(R.string.action_cancel)
        is UpdateUiState.Available -> AppStrings.get(R.string.action_later)
        is UpdateUiState.Downloading -> null
        is UpdateUiState.ReadyToInstall -> AppStrings.get(R.string.action_later)
        UpdateUiState.UpToDate -> null
        is UpdateUiState.Error -> if (state.info == null) null else AppStrings.get(R.string.action_cancel)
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
                    AppStrings.get(R.string.status_downloaded_installable),
                )
                UpdateUiState.UpToDate -> UpdateBody(
                    AppStrings.get(R.string.status_up_to_date),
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
            text = AppStrings.get(R.string.status_fetching_version),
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
            UpdateBody(AppStrings.get(R.string.status_downloading_update))
        } else {
            LinearProgressIndicator(
                progress = { progress / 100f },
                modifier = Modifier.fillMaxWidth(),
                gapSize = 0.dp,
                drawStopIndicator = {},
            )
            UpdateBody(AppStrings.get(R.string.status_downloaded_progress, progress))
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
        val notes = info.manifest.releaseNotes.ifEmpty { listOf(AppStrings.get(R.string.update_notes_default)) }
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
