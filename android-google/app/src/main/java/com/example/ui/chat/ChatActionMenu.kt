package com.example.ui.chat

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.widget.Toast
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.unit.DpOffset
import com.example.data.local.MessageEntity
import com.example.data.model.MessageType
import com.example.ui.theme.HigShapes
import com.example.util.FileHelper

@Composable
internal fun MessageActionMenu(
    expanded: Boolean,
    message: MessageEntity,
    offset: DpOffset = DpOffset.Zero,
    onDismiss: () -> Unit,
    onToggleImportant: () -> Unit,
    onDelete: () -> Unit,
    onRecall: (() -> Unit)? = null,
) {
    val context = androidx.compose.ui.platform.LocalContext.current
    val menuTextStyle = MaterialTheme.typography.bodyMedium
    DropdownMenu(
        expanded = expanded,
        onDismissRequest = onDismiss,
        shape = HigShapes.medium,
        offset = offset,
    ) {
        DropdownMenuItem(
            text = { Text("复制", style = menuTextStyle) },
            onClick = {
                onDismiss()
                copyMessageToClipboard(context, message)
            },
        )
        DropdownMenuItem(
            text = { Text("分享", style = menuTextStyle) },
            onClick = {
                onDismiss()
                shareMessage(context, message)
            },
        )
        DropdownMenuItem(
            text = { Text(if (message.isImportant) "取消重要" else "重要", style = menuTextStyle) },
            onClick = {
                onDismiss()
                onToggleImportant()
            },
        )
        if (onRecall != null) {
            DropdownMenuItem(
                text = { Text("撤回", style = menuTextStyle) },
                onClick = {
                    onDismiss()
                    onRecall()
                },
            )
        }
        DropdownMenuItem(
            text = {
                Text(
                    "删除",
                    style = menuTextStyle,
                    color = MaterialTheme.colorScheme.error,
                )
            },
            onClick = {
                onDismiss()
                onDelete()
            },
        )
    }
}

internal fun copyMessageToClipboard(context: Context, message: MessageEntity) {
    val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
    val clip = if (message.messageType == MessageType.TEXT.name) {
        ClipData.newPlainText("消息", message.textContent)
    } else {
        val uri = FileHelper.localFileUri(context, message.localPath)
        if (uri != null) {
            ClipData.newUri(context.contentResolver, message.fileName.ifBlank { "文件" }, uri)
        } else {
            ClipData.newPlainText("文件路径", message.localPath)
        }
    }
    clipboard.setPrimaryClip(clip)
    Toast.makeText(context, "已复制", Toast.LENGTH_SHORT).show()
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
            Toast.makeText(context, "文件不可用，无法分享", Toast.LENGTH_SHORT).show()
            return
        }
        Intent(Intent.ACTION_SEND).apply {
            type = message.mimeType.ifBlank { "*/*" }
            putExtra(Intent.EXTRA_SUBJECT, message.fileName.ifBlank { "文件" })
            putExtra(Intent.EXTRA_STREAM, uri)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
    }
    runCatching {
        context.startActivity(
            Intent.createChooser(intent, "分享").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        )
    }.onFailure {
        Toast.makeText(context, "无法分享", Toast.LENGTH_SHORT).show()
    }
}
