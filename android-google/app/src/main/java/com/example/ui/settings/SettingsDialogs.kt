package com.example.ui.settings

import androidx.compose.ui.state.ToggleableState

import top.yukonga.miuix.kmp.theme.MiuixTheme

import com.example.R

import com.example.AppStrings

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Shuffle
import top.yukonga.miuix.kmp.basic.Checkbox
import top.yukonga.miuix.kmp.basic.Icon
import top.yukonga.miuix.kmp.basic.Text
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
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import com.example.ui.components.HigAlertDialog
import com.example.ui.components.hig.HigTextField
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
                    Box(
                        modifier = Modifier
                            .size(32.dp)
                            .clip(CircleShape)
                            .clickable { text = randomNickname(text) }
                            .testTag("edit_nickname_random_button"),
                        contentAlignment = Alignment.Center,
                    ) {
                        Icon(
                            imageVector = Icons.Outlined.Shuffle,
                            contentDescription = AppStrings.get(R.string.action_random_name),
                            tint = MiuixTheme.colorScheme.onSurfaceVariantSummary,
                            modifier = Modifier.size(18.dp),
                        )
                    }
                },
                modifier = Modifier.fillMaxWidth(),
            )
        },
    )
}

@Composable
internal fun ClearCacheDialog(
    onDismiss: () -> Unit,
    onConfirm: () -> Unit,
) {
    HigAlertDialog(
        title = AppStrings.get(R.string.label_clear_cache),
        onDismiss = onDismiss,
        confirmText = AppStrings.get(R.string.action_clear),
        onConfirm = onConfirm,
        dismissText = AppStrings.get(R.string.action_cancel),
        content = {
            Text(
                text = AppStrings.get(R.string.dialog_clear_cache_message),
                style = MiuixTheme.textStyles.body2,
                color = MiuixTheme.colorScheme.onSurfaceVariantSummary,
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
                    style = MiuixTheme.textStyles.body2,
                    color = MiuixTheme.colorScheme.onSurfaceVariantSummary,
                )
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clickable { deleteFiles = !deleteFiles },
                    verticalAlignment = Alignment.CenterVertically,
                ) {
Checkbox(
                        state = if (deleteFiles) ToggleableState.On else ToggleableState.Off,
                        onClick = { deleteFiles = !deleteFiles },
                    )
                    Text(
                        text = AppStrings.get(R.string.label_clear_files_too),
                        style = MiuixTheme.textStyles.body2,
                        color = MiuixTheme.colorScheme.onSurface,
                    )
                }
                if (remaining > 0) {
                    Text(
                        text = AppStrings.get(R.string.status_clear_countdown, remaining),
                        style = MiuixTheme.textStyles.footnote2,
                        color = MiuixTheme.colorScheme.onSurfaceVariantSummary,
                    )
                }
            }
        },
    )
}