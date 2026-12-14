package com.example.ui.chat

import androidx.compose.ui.state.ToggleableState

import top.yukonga.miuix.kmp.theme.MiuixTheme

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.width
import top.yukonga.miuix.kmp.basic.Checkbox
import top.yukonga.miuix.kmp.basic.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.example.AppStrings
import com.example.R
import com.example.data.local.MessageEntity
import com.example.ui.components.HigAlertDialog
import com.example.util.FileHelper

/**
 * 删除消息确认框：文件消息可勾选同时删除本机副本。
 * 仅应用私有目录内的副本会被删除，用户相册/外部原文件不会被动到。
 */
@Composable
internal fun DeleteMessageDialog(
    message: MessageEntity,
    onDismiss: () -> Unit,
    onConfirm: (deleteFile: Boolean) -> Unit,
) {
    DeleteMessagesDialog(
        messages = listOf(message),
        onDismiss = onDismiss,
        onConfirm = onConfirm,
    )
}

@Composable
internal fun DeleteMessagesDialog(
    messages: List<MessageEntity>,
    onDismiss: () -> Unit,
    onConfirm: (deleteFiles: Boolean) -> Unit,
) {
    val context = LocalContext.current
    val hasLocalCopy = remember(messages) {
        messages.any { FileHelper.isManagedLocalFile(context, it.localPath) }
    }
    var deleteFile by remember(messages) { mutableStateOf(hasLocalCopy) }

    HigAlertDialog(
        title = AppStrings.get(R.string.dialog_delete_message),
        onDismiss = onDismiss,
        confirmText = AppStrings.get(R.string.action_delete),
        onConfirm = { onConfirm(hasLocalCopy && deleteFile) },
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
                if (hasLocalCopy) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clickable { deleteFile = !deleteFile },
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
Checkbox(
                            state = if (deleteFile) ToggleableState.On else ToggleableState.Off,
                            onClick = { deleteFile = !deleteFile },
                        )
                        Spacer(Modifier.width(6.dp))
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = AppStrings.get(R.string.label_delete_file_too),
                                style = MiuixTheme.textStyles.body2,
                                color = MiuixTheme.colorScheme.onSurface,
                            )
                            val fileName = messages.firstOrNull()?.fileName.orEmpty()
                            if (fileName.isNotBlank()) {
                                Text(
                                    text = if (messages.size > 1) {
                                        AppStrings.get(R.string.label_files_count, messages.size)
                                    } else {
                                        fileName
                                    },
                                    style = MiuixTheme.textStyles.footnote2,
                                    color = MiuixTheme.colorScheme.onSurfaceVariantSummary,
                                    maxLines = 1,
                                )
                            }
                        }
                    }
                }
            }
        },
    )
}
