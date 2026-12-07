package com.example.ui.chat

import com.example.R

import com.example.AppStrings

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.widget.Toast
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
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
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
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
    val intent = if (message.messageType == MessageType.TEXT.name) {
        Intent(Intent.ACTION_SEND).apply {
            type = "text/plain"
            putExtra(Intent.EXTRA_TEXT, message.textContent)
        }
    } else {
        val uri = FileHelper.localFileUri(context, message.localPath)
        if (uri == null) {
            Toast.makeText(context, AppStrings.get(R.string.status_file_unavailable_share), Toast.LENGTH_SHORT).show()
            return
        }
        Intent(Intent.ACTION_SEND).apply {
            type = message.mimeType.ifBlank { "*/*" }
            putExtra(Intent.EXTRA_SUBJECT, message.fileName.ifBlank { AppStrings.get(R.string.label_file) })
            putExtra(Intent.EXTRA_STREAM, uri)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
    }
    runCatching {
        context.startActivity(
            Intent.createChooser(intent, AppStrings.get(R.string.action_share)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        )
    }.onFailure {
        Toast.makeText(context, "无法分享", Toast.LENGTH_SHORT).show()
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
                            MaterialTheme.colorScheme.primary.copy(alpha = 0.12f)
                        } else {
                            MaterialTheme.colorScheme.surfaceVariant
                        },
                        shape = HigShapes.medium,
                    ),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    text = nickname.trim().firstOrNull()?.uppercaseChar()?.toString() ?: "设",
                    fontSize = 13.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = if (isOnline) {
                        MaterialTheme.colorScheme.primary
                    } else {
                        MaterialTheme.colorScheme.onSurfaceVariant
                    },
                )
            }
            Spacer(Modifier.width(10.dp))
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = nickname.ifBlank { AppStrings.get(R.string.label_unnamed_device) },
                    fontSize = 13.sp,
                    fontWeight = FontWeight.Medium,
                    color = MaterialTheme.colorScheme.onSurface,
                    maxLines = 1,
                )
                Text(
                    text = if (isOnline) platform.ifBlank { "在线" } else "离线",
                    fontSize = 11.sp,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 1,
                )
            }
        }
    }
}
