package com.example.ui.screens

import android.widget.Toast
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.InsertDriveFile
import androidx.compose.material.icons.filled.Description
import androidx.compose.material.icons.filled.FolderOpen
import androidx.compose.material.icons.filled.Image
import androidx.compose.material.icons.filled.Star
import androidx.compose.material.icons.filled.Videocam
import androidx.compose.material.icons.outlined.ChatBubbleOutline
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.example.data.local.MessageEntity
import com.example.data.model.MessageType
import com.example.data.model.TransferStatus
import com.example.ui.LanViewModel
import com.example.ui.components.HigAlertDialog
import com.example.ui.components.WeChatTopBar
import com.example.ui.theme.BorderColor
import com.example.ui.theme.HigShapes
import com.example.ui.theme.WarningAmber
import com.example.util.FileCategory
import com.example.util.FileHelper
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

@Composable
fun ImportantScreen(
    viewModel: LanViewModel,
) {
    val context = LocalContext.current
    val importantMessages by viewModel.importantMessages.collectAsStateWithLifecycle()
    val peers by viewModel.allPeers.collectAsStateWithLifecycle()
    val peerNames = remember(peers) { peers.associate { it.deviceCode to it.nickname } }
    val timeFormat = remember { SimpleDateFormat("MM-dd HH:mm", Locale.getDefault()) }
    var previewText by remember { mutableStateOf<String?>(null) }

    val openMessage: (MessageEntity) -> Unit = { message ->
        if (message.messageType == MessageType.TEXT.name) {
            previewText = message.textContent
        } else if (message.transferStatus != TransferStatus.COMPLETED.name) {
            Toast.makeText(context, "文件尚未接收完成", Toast.LENGTH_SHORT).show()
        } else {
            val opened = FileHelper.openLocalFile(
                context = context,
                filePath = message.localPath,
                mimeType = message.mimeType,
            )
            if (!opened) {
                Toast.makeText(context, "无法打开该文件", Toast.LENGTH_SHORT).show()
            }
        }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Column(
            modifier = Modifier
                .widthIn(max = 680.dp)
                .fillMaxSize()
                .background(MaterialTheme.colorScheme.background),
        ) {
            WeChatTopBar(title = "重要")

            if (importantMessages.isEmpty()) {
                Box(
                    modifier = Modifier
                        .weight(1f)
                        .fillMaxWidth(),
                    contentAlignment = Alignment.Center,
                ) {
                    Column(horizontalAlignment = Alignment.CenterHorizontally) {
                        Icon(
                            imageVector = Icons.Filled.Star,
                            contentDescription = null,
                            tint = MaterialTheme.colorScheme.onSurfaceVariant,
                            modifier = Modifier.size(42.dp),
                        )
                        Spacer(Modifier.height(12.dp))
                        Text(
                            text = "暂无重要内容",
                            style = MaterialTheme.typography.bodyLarge,
                            color = MaterialTheme.colorScheme.onSurface,
                        )
                        Spacer(Modifier.height(6.dp))
                        Text(
                            text = "长按聊天消息并点击「星标」即可添加",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                }
            } else {
                LazyColumn(
                    modifier = Modifier
                        .weight(1f)
                        .fillMaxWidth()
                        .background(MaterialTheme.colorScheme.surface),
                    contentPadding = PaddingValues(0.dp),
                ) {
                    itemsIndexed(
                        importantMessages,
                        key = { _, message -> message.messageId },
                    ) { index, message ->
                        Column {
                            ImportantRow(
                                message = message,
                                peerName = peerNames[message.peerDeviceCode].orEmpty(),
                                timeText = timeFormat.format(Date(message.timestamp)),
                                onClick = { openMessage(message) },
                                onUnstar = { viewModel.toggleMessageImportant(message) },
                            )
                            if (index < importantMessages.lastIndex) {
                                HorizontalDivider(
                                    modifier = Modifier.padding(start = 68.dp),
                                    thickness = 0.5.dp,
                                    color = BorderColor,
                                )
                            }
                        }
                    }
                }
            }
        }
    }

    previewText?.let { text ->
        HigAlertDialog(
            title = "重要消息",
            onDismiss = { previewText = null },
            confirmText = "知道了",
            onConfirm = { previewText = null },
            dismissText = null,
            content = {
                Text(
                    text = text,
                    style = MaterialTheme.typography.bodyMedium,
                )
            },
        )
    }
}

@Composable
private fun ImportantRow(
    message: MessageEntity,
    peerName: String,
    timeText: String,
    onClick: () -> Unit,
    onUnstar: () -> Unit,
) {
    val isText = message.messageType == MessageType.TEXT.name
    val category = FileHelper.fileCategory(message.messageType, message.mimeType, message.fileName)
    val title = if (isText) message.textContent else message.fileName.ifBlank { "未命名文件" }
    val meta = if (isText) {
        listOf("文字消息", timeText, peerName.ifBlank { "设备" })
            .filter { it.isNotBlank() }
            .joinToString(" · ")
    } else {
        listOf(
            category.label,
            FileHelper.formatFileSize(message.fileSizeBytes),
            timeText,
            peerName.ifBlank { "设备" },
        ).joinToString(" · ")
    }

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .background(MaterialTheme.colorScheme.surface)
            .clickable(onClick = onClick)
            .padding(horizontal = 12.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Surface(
            color = MaterialTheme.colorScheme.surfaceVariant,
            shape = HigShapes.control,
            modifier = Modifier.size(44.dp),
        ) {
            Box(contentAlignment = Alignment.Center) {
                Icon(
                    imageVector = if (isText) {
                        Icons.Outlined.ChatBubbleOutline
                    } else {
                        when (category) {
                            FileCategory.IMAGE -> Icons.Filled.Image
                            FileCategory.VIDEO -> Icons.Filled.Videocam
                            FileCategory.DOCUMENT -> Icons.Filled.Description
                            FileCategory.ARCHIVE -> Icons.Filled.FolderOpen
                            else -> Icons.AutoMirrored.Filled.InsertDriveFile
                        }
                    },
                    contentDescription = null,
                    tint = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.size(22.dp),
                )
            }
        }
        Spacer(Modifier.width(12.dp))
        Column(modifier = Modifier.weight(1f)) {
            Text(
                text = title,
                style = MaterialTheme.typography.bodyLarge,
                fontWeight = FontWeight.Medium,
                color = MaterialTheme.colorScheme.onSurface,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
            Spacer(Modifier.height(3.dp))
            Text(
                text = meta,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
        IconButton(onClick = onUnstar) {
            Icon(
                imageVector = Icons.Filled.Star,
                contentDescription = "取消星标",
                tint = WarningAmber,
            )
        }
    }
}
