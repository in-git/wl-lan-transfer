package com.example.ui.chat

import top.yukonga.miuix.kmp.theme.MiuixTheme

import com.example.R

import com.example.AppStrings

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.widget.Toast
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.Forward
import androidx.compose.material.icons.automirrored.outlined.Undo
import androidx.compose.material.icons.outlined.Bookmark
import androidx.compose.material.icons.outlined.BookmarkBorder
import androidx.compose.material.icons.outlined.ContentCopy
import androidx.compose.material.icons.outlined.DeleteOutline
import androidx.compose.material.icons.outlined.IosShare
import top.yukonga.miuix.kmp.basic.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.DpOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.data.local.MessageEntity
import com.example.data.model.MessageType
import com.example.ui.components.HigContextMenu
import com.example.ui.components.HigContextMenuItem
import com.example.ui.components.HigAlertDialog
import com.example.ui.components.hig.HigIconButton
import com.example.ui.theme.DangerRed
import com.example.ui.theme.HigShapes
import com.example.util.FileHelper

/**
 * 消息右键 / 长按菜单，基于通用 [HigContextMenu] 组装常用消息操作。
 */
@Composable
internal fun MessageActionMenu(
    expanded: Boolean,
    message: MessageEntity,
    offset: DpOffset = DpOffset.Zero,
    onDismiss: () -> Unit,
    onToggleImportant: () -> Unit,
    onDelete: () -> Unit,
    onForward: (() -> Unit)? = null,
    onRecall: (() -> Unit)? = null,
) {
    val context = androidx.compose.ui.platform.LocalContext.current
    val items = buildList {
        add(
            HigContextMenuItem(
                icon = Icons.Outlined.ContentCopy,
                label = AppStrings.get(R.string.action_copy),
                onClick = { copyMessageToClipboard(context, message) },
            ),
        )
        if (onForward != null) {
            add(
                HigContextMenuItem(
                    icon = Icons.AutoMirrored.Outlined.Forward,
                    label = AppStrings.get(R.string.action_forward),
                    onClick = onForward,
                ),
            )
        }
        add(
            HigContextMenuItem(
                icon = Icons.Outlined.IosShare,
                label = AppStrings.get(R.string.action_share),
                onClick = { shareMessage(context, message) },
            ),
        )
        add(
            HigContextMenuItem(
                icon = if (message.isImportant) Icons.Outlined.Bookmark else Icons.Outlined.BookmarkBorder,
                label = if (message.isImportant) AppStrings.get(R.string.action_unmark_important) else AppStrings.get(R.string.label_important),
                onClick = onToggleImportant,
                accentColor = if (message.isImportant) {
                    com.example.ui.theme.WarningAmber
                } else {
                    null
                },
            ),
        )
        if (onRecall != null) {
            add(
                HigContextMenuItem(
                    icon = Icons.AutoMirrored.Outlined.Undo,
                    label = AppStrings.get(R.string.action_recall),
                    onClick = onRecall,
                ),
            )
        }
        add(
            HigContextMenuItem(
                icon = Icons.Outlined.DeleteOutline,
                label = AppStrings.get(R.string.action_delete),
                onClick = onDelete,
                destructive = true,
                dividerBefore = true,
            ),
        )
    }

    HigContextMenu(
        expanded = expanded,
        onDismiss = onDismiss,
        items = items,
        offset = offset,
    )
}

@Composable
internal fun CancelTransferDialog(
    isOutgoing: Boolean,
    onDismiss: () -> Unit,
    onConfirm: () -> Unit,
) {
    HigAlertDialog(
        title = AppStrings.get(if (isOutgoing) R.string.dialog_cancel_send_title else R.string.dialog_cancel_receive_title),
        onDismiss = onDismiss,
        confirmText = AppStrings.get(R.string.action_cancel_transfer_confirm),
        onConfirm = onConfirm,
        dismissText = AppStrings.get(R.string.action_cancel),
        content = {
            Text(
                text = AppStrings.get(if (isOutgoing) R.string.dialog_cancel_send_message else R.string.dialog_cancel_receive_message),
                style = MiuixTheme.textStyles.body2,
                color = MiuixTheme.colorScheme.onSurfaceVariantSummary,
            )
        },
    )
}

internal data class ChatIconAction(
    val icon: androidx.compose.ui.graphics.vector.ImageVector,
    val label: String,
    val onClick: () -> Unit,
    val destructive: Boolean = false,
)

@Composable
internal fun MessageActionButtonRow(
    actions: List<ChatIconAction>,
    modifier: Modifier = Modifier,
) {
    Row(
        modifier = modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        actions.forEach { action ->
            HigIconButton(
                icon = action.icon,
                contentDescription = action.label,
                onClick = action.onClick,
                tint = if (action.destructive) DangerRed else MiuixTheme.colorScheme.onSurfaceVariantSummary,
                containerSize = 30.dp,
                iconSize = 18.dp,
                touchTarget = 36.dp,
            )
        }
    }
}

internal fun copyMessageToClipboard(context: Context, message: MessageEntity) {
    val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
    val clip = if (message.messageType == MessageType.TEXT.name) {
        ClipData.newPlainText(AppStrings.get(R.string.label_messages), message.textContent)
    } else {
        val uri = FileHelper.localFileUri(context, message.localPath)
        if (uri != null) {
            ClipData.newUri(context.contentResolver, message.fileName.ifBlank { AppStrings.get(R.string.label_file) }, uri)
        } else {
            ClipData.newPlainText(AppStrings.get(R.string.label_file_path), message.localPath)
        }
    }
    clipboard.setPrimaryClip(clip)
    Toast.makeText(context, AppStrings.get(R.string.status_copied), Toast.LENGTH_SHORT).show()
}

internal fun shareMessage(context: Context, message: MessageEntity) {
    shareMessages(context, listOf(message))
}

internal fun shareMessages(context: Context, messages: List<MessageEntity>) {
    val textMessages = messages.filter { it.messageType == MessageType.TEXT.name }
    val fileUris = messages.mapNotNull { message ->
        if (message.messageType == MessageType.TEXT.name) null else FileHelper.localFileUri(context, message.localPath)
    }
    if (fileUris.isEmpty() && textMessages.isEmpty()) {
        Toast.makeText(context, AppStrings.get(R.string.status_file_unavailable_share), Toast.LENGTH_SHORT).show()
        return
    }
    val intent = when {
        fileUris.isNotEmpty() -> Intent(
            if (fileUris.size > 1 || textMessages.isNotEmpty()) Intent.ACTION_SEND_MULTIPLE else Intent.ACTION_SEND,
        ).apply {
            type = "*/*"
            if (fileUris.size == 1 && textMessages.isEmpty()) {
                putExtra(Intent.EXTRA_STREAM, fileUris.first())
            } else {
                putParcelableArrayListExtra(Intent.EXTRA_STREAM, ArrayList(fileUris))
            }
            if (textMessages.isNotEmpty()) {
                putExtra(Intent.EXTRA_TEXT, textMessages.joinToString("\n") { it.textContent })
            }
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }

        else -> Intent(Intent.ACTION_SEND).apply {
            type = "text/plain"
            putExtra(Intent.EXTRA_TEXT, textMessages.joinToString("\n") { it.textContent })
        }
    }
    runCatching {
        context.startActivity(
            Intent.createChooser(intent, AppStrings.get(R.string.action_share)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        )
    }.onFailure {
        Toast.makeText(context, AppStrings.get(R.string.status_file_unavailable_share), Toast.LENGTH_SHORT).show()
    }
}

/** 转发弹层里用到的目标设备行（HIG 风格列表行）。 */
@Composable
internal fun ForwardTargetRow(
    nickname: String,
    platform: String,
    isOnline: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Box(modifier = modifier.fillMaxWidth()) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .clickable(role = Role.Button, onClick = onClick)
                .padding(horizontal = 14.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Box(
                modifier = Modifier
                    .size(32.dp)
                    .background(
                        color = if (isOnline) {
                            MiuixTheme.colorScheme.primary.copy(alpha = 0.12f)
                        } else {
                            MiuixTheme.colorScheme.surfaceVariant
                        },
                        shape = HigShapes.medium,
                    ),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    text = nickname.trim().firstOrNull()?.uppercaseChar()?.toString()
                        ?: AppStrings.get(R.string.label_device).firstOrNull()?.uppercaseChar()?.toString()
                        ?: "?",
                    fontSize = 13.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = if (isOnline) {
                        MiuixTheme.colorScheme.primary
                    } else {
                        MiuixTheme.colorScheme.onSurfaceVariantSummary
                    },
                )
            }
            Spacer(Modifier.width(10.dp))
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = nickname.ifBlank { AppStrings.get(R.string.label_unnamed_device) },
                    fontSize = 13.sp,
                    fontWeight = FontWeight.Medium,
                    color = MiuixTheme.colorScheme.onSurface,
                    maxLines = 1,
                )
                Text(
                    text = if (isOnline) {
                        platform.ifBlank { AppStrings.get(R.string.status_online) }
                    } else {
                        AppStrings.get(R.string.status_offline)
                    },
                    fontSize = 11.sp,
                    color = MiuixTheme.colorScheme.onSurfaceVariantSummary,
                    maxLines = 1,
                )
            }
        }
    }
}
