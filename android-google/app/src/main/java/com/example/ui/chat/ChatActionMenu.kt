package com.example.ui.chat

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
import androidx.compose.material.icons.outlined.ContentCopy
import androidx.compose.material.icons.outlined.DeleteOutline
import androidx.compose.material.icons.outlined.IosShare
import androidx.compose.material.icons.outlined.Star
import androidx.compose.material.icons.outlined.StarBorder
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.DpOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.data.local.MessageEntity
import com.example.data.model.MessageType
import com.example.ui.theme.HigShapes
import com.example.util.FileHelper

/**
 * 消息右键 / 长按菜单（macOS HIG 风格）：
 * 圆角浮层 + 1px 细边框 + 图标 + 13px 文字 + 危险项红色，底部用细分隔线分组。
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
    DropdownMenu(
        expanded = expanded,
        onDismissRequest = onDismiss,
        modifier = Modifier
            .background(Color.Transparent)
            .padding(4.dp),
        shape = HigShapes.medium,
        containerColor = MaterialTheme.colorScheme.surface,
        shadowElevation = 10.dp,
        border = androidx.compose.foundation.BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
        offset = offset,
    ) {
        HigMenuItem(
            icon = Icons.Outlined.ContentCopy,
            label = "复制",
            onClick = {
                onDismiss()
                copyMessageToClipboard(context, message)
            },
        )
        if (onForward != null) {
            HigMenuItem(
                icon = Icons.AutoMirrored.Outlined.Forward,
                label = "转发",
                onClick = {
                    onDismiss()
                    onForward()
                },
            )
        }
        HigMenuItem(
            icon = Icons.Outlined.IosShare,
            label = "分享",
            onClick = {
                onDismiss()
                shareMessage(context, message)
            },
        )
        HigMenuItem(
            icon = if (message.isImportant) Icons.Outlined.Star else Icons.Outlined.StarBorder,
            label = if (message.isImportant) "取消重要" else "重要",
            accent = if (message.isImportant) {
                com.example.ui.theme.WarningAmber
            } else {
                null
            },
            onClick = {
                onDismiss()
                onToggleImportant()
            },
        )
        if (onRecall != null) {
            HigMenuItem(
                icon = Icons.AutoMirrored.Outlined.Undo,
                label = "撤回",
                onClick = {
                    onDismiss()
                    onRecall()
                },
            )
        }
        HorizontalDivider(
            modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
            thickness = 0.5.dp,
            color = MaterialTheme.colorScheme.outline,
        )
        HigMenuItem(
            icon = Icons.Outlined.DeleteOutline,
            label = "删除",
            destructive = true,
            onClick = {
                onDismiss()
                onDelete()
            },
        )
    }
}

/** 菜单项：18px 图标 + 14px 文字，接近微信长按菜单的字号与间距。 */
@Composable
private fun HigMenuItem(
    icon: ImageVector,
    label: String,
    onClick: () -> Unit,
    destructive: Boolean = false,
    accent: Color? = null,
) {
    val labelColor = when {
        destructive -> MaterialTheme.colorScheme.error
        accent != null -> accent
        else -> MaterialTheme.colorScheme.onSurface
    }
    val iconColor = when {
        destructive -> MaterialTheme.colorScheme.error
        accent != null -> accent
        else -> MaterialTheme.colorScheme.onSurfaceVariant
    }
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clickable(role = Role.Button, onClick = onClick)
            .padding(horizontal = 14.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Icon(
            imageVector = icon,
            contentDescription = null,
            tint = iconColor,
            modifier = Modifier.size(18.dp),
        )
        Spacer(Modifier.width(2.dp))
        Text(
            text = label,
            fontSize = 14.sp,
            fontWeight = FontWeight.Normal,
            color = labelColor,
            maxLines = 1,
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
                    text = nickname.ifBlank { "未命名设备" },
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
