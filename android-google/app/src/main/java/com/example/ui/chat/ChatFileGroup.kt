package com.example.ui.chat

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Folder
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.DpOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.example.data.local.MessageEntity
import com.example.data.local.PeerEntity
import com.example.data.model.TransferStatus
import com.example.ui.components.FileKind
import com.example.ui.components.QqAvatar
import com.example.ui.components.fileKindColor
import com.example.ui.components.fileKindIcon
import com.example.ui.components.fileKindOf
import com.example.ui.components.hig.HigIconButton
import com.example.ui.theme.DangerRed
import com.example.ui.theme.HigShapes
import com.example.ui.theme.WarningAmber
import com.example.util.FileHelper
import kotlinx.coroutines.delay

@Composable
internal fun FileGroupRow(
    messages: List<MessageEntity>,
    peer: PeerEntity?,
    peerNickname: String,
    onClick: () -> Unit,
) {
    val totalSize = remember(messages) { messages.sumOf { it.fileSizeBytes } }
    val anyImportant = remember(messages) { messages.any { it.isImportant } }
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.Start,
        verticalAlignment = Alignment.Top,
    ) {
        QqAvatar(
            nickname = peerNickname,
            platform = peer?.platform ?: "android",
            isOnline = peer?.isOnline == true,
            size = 36.dp,
            showStatusDot = false,
        )
        Spacer(Modifier.width(8.dp))
        Column(horizontalAlignment = Alignment.Start) {
            Text(
                text = peerNickname,
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.padding(start = 2.dp, bottom = 5.dp),
            )
            Surface(
                shape = HigShapes.large,
                color = if (anyImportant) {
                    WarningAmber.copy(alpha = 0.16f)
                } else {
                    MaterialTheme.colorScheme.surface
                },
                shadowElevation = 0.dp,
                border = androidx.compose.foundation.BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
                modifier = Modifier
                    .width(ChatFileCardWidth)
                    .clip(HigShapes.large)
                    .clickable(onClick = onClick)
                    .testTag("file_group_${messages.first().messageId}"),
            ) {
                Row(
                    modifier = Modifier.padding(12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Box(
                        modifier = Modifier
                            .size(40.dp)
                            .clip(HigShapes.medium)
                            .background(fileKindColor(FileKind.Archive).copy(alpha = 0.12f)),
                        contentAlignment = Alignment.Center,
                    ) {
                        Icon(
                            imageVector = Icons.Outlined.Folder,
                            contentDescription = null,
                            tint = fileKindColor(FileKind.Archive),
                            modifier = Modifier.size(22.dp),
                        )
                    }
                    Spacer(Modifier.width(10.dp))
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = "${messages.size} 个文件",
                            style = MaterialTheme.typography.titleSmall,
                            color = MaterialTheme.colorScheme.onSurface,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                        Spacer(Modifier.height(2.dp))
                        Text(
                            text = "${FileHelper.formatFileSize(totalSize)} · 点击查看",
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                }
            }
        }
    }
}

@Composable
internal fun FileGroupDialog(
    files: List<MessageEntity>,
    onDismiss: () -> Unit,
    onFileClick: (MessageEntity) -> Unit,
    onToggleImportant: (MessageEntity) -> Unit,
    onDelete: (MessageEntity) -> Unit,
    onForward: ((MessageEntity) -> Unit)? = null,
) {
    var loadedCount by remember(files) {
        mutableStateOf(minOf(FileGroupPageSize, files.size))
    }
    var loadingMore by remember(files) { mutableStateOf(false) }

    val startIndex = (files.size - loadedCount).coerceAtLeast(0)
    val visibleFiles = files.subList(startIndex, files.size)
    val hasMore = startIndex > 0
    val listState = rememberLazyListState()

    LaunchedEffect(files) {
        val lastIndex = visibleFiles.size - 1 + if (hasMore) 1 else 0
        if (lastIndex >= 0) {
            listState.scrollToItem(lastIndex)
        }
    }

    LaunchedEffect(loadingMore) {
        if (loadingMore) {
            delay(200)
            loadedCount = minOf(loadedCount + FileGroupPageSize, files.size)
            loadingMore = false
        }
    }

    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false),
    ) {
        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(Color.Black.copy(alpha = 0.32f))
                .clickable(
                    interactionSource = remember { MutableInteractionSource() },
                    indication = null,
                    onClick = onDismiss,
                ),
            contentAlignment = Alignment.Center,
        ) {
            Surface(
                shape = HigShapes.dialog,
                color = MaterialTheme.colorScheme.surface,
                shadowElevation = 0.dp,
                modifier = Modifier
                    .fillMaxWidth(0.92f)
                    .widthIn(max = 420.dp)
                    .clip(HigShapes.dialog)
                    .clickable(
                        interactionSource = remember { MutableInteractionSource() },
                        indication = null,
                    ) {},
            ) {
                Column {
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(48.dp),
                    ) {
                        Text(
                            text = "文件 (${files.size})",
                            style = MaterialTheme.typography.titleMedium.copy(
                                fontWeight = FontWeight.SemiBold,
                            ),
                            color = MaterialTheme.colorScheme.onSurface,
                            modifier = Modifier.align(Alignment.Center),
                        )
                        HigIconButton(
                            icon = Icons.Outlined.Close,
                            contentDescription = "关闭",
                            onClick = onDismiss,
                            tint = MaterialTheme.colorScheme.onSurfaceVariant,
                            modifier = Modifier
                                .align(Alignment.CenterEnd)
                                .padding(end = 8.dp),
                        )
                    }
                    HorizontalDivider(thickness = 0.5.dp, color = MaterialTheme.colorScheme.outline)
                    LazyColumn(
                        state = listState,
                        modifier = Modifier
                            .fillMaxWidth()
                            .heightIn(max = 420.dp),
                    ) {
                        if (hasMore) {
                            item(key = "load_more") {
                                Box(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .height(46.dp)
                                        .clickable(enabled = !loadingMore) { loadingMore = true }
                                        .testTag("file_group_load_more"),
                                    contentAlignment = Alignment.Center,
                                ) {
                                    Text(
                                        text = if (loadingMore) {
                                            "加载中…"
                                        } else {
                                            "加载更多（剩余 ${files.size - loadedCount} 个）"
                                        },
                                        style = MaterialTheme.typography.bodyMedium,
                                        color = MaterialTheme.colorScheme.primary,
                                    )
                                }
                            }
                        }
                        itemsIndexed(visibleFiles, key = { _, message -> message.messageId }) { index, message ->
                            FileDialogRow(
                                message = message,
                                onClick = { onFileClick(message) },
                                onToggleImportant = { onToggleImportant(message) },
                                onDelete = { onDelete(message) },
                                onForward = onForward?.let { forward -> { forward(message) } },
                            )
                            if (index < visibleFiles.lastIndex) {
                                HorizontalDivider(
                                    modifier = Modifier.padding(start = 68.dp),
                                    thickness = 0.5.dp,
                                    color = MaterialTheme.colorScheme.outline,
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun FileDialogRow(
    message: MessageEntity,
    onClick: () -> Unit,
    onToggleImportant: () -> Unit,
    onDelete: () -> Unit,
    onForward: (() -> Unit)? = null,
) {
    val kind = remember(message.mimeType, message.fileName) {
        fileKindOf(message.mimeType, message.fileName)
    }
    val completed = message.transferStatus == TransferStatus.COMPLETED.name
    val pct = transferPercent(message)
    var menuExpanded by remember { mutableStateOf(false) }
    var menuOffset by remember { mutableStateOf(DpOffset.Zero) }
    val density = LocalDensity.current

    Box {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .pressPosition { menuOffset = with(density) { toMenuOffset(it) } }
                .combinedClickable(
                    onClick = { if (completed) onClick() },
                    onLongClick = { menuExpanded = true },
                )
                .secondaryClick {
                    menuOffset = with(density) { toMenuOffset(it) }
                    menuExpanded = true
                }
                .background(if (message.isImportant) WarningAmber.copy(alpha = 0.16f) else Color.Transparent)
                .padding(horizontal = 16.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Box(
                modifier = Modifier
                    .size(40.dp)
                    .clip(HigShapes.medium)
                    .background(fileKindColor(kind).copy(alpha = 0.12f)),
                contentAlignment = Alignment.Center,
            ) {
                Icon(
                    imageVector = fileKindIcon(kind),
                    contentDescription = null,
                    tint = fileKindColor(kind),
                    modifier = Modifier.size(22.dp),
                )
            }
            Spacer(Modifier.width(12.dp))
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = message.fileName.ifBlank { "未知文件" },
                    style = MaterialTheme.typography.titleSmall,
                    color = MaterialTheme.colorScheme.onSurface,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
                Spacer(Modifier.height(3.dp))
                Text(
                    text = when (message.transferStatus) {
                        TransferStatus.SENDING.name -> "发送中 · $pct%"
                        TransferStatus.RECEIVING.name -> "接收中 · $pct%"
                        TransferStatus.COMPLETED.name -> FileHelper.formatFileSize(message.fileSizeBytes)
                        TransferStatus.FAILED.name -> message.errorMessage ?: "传输失败"
                        else -> "等待中"
                    },
                    color = if (message.transferStatus == TransferStatus.FAILED.name) {
                        DangerRed
                    } else {
                        MaterialTheme.colorScheme.onSurfaceVariant
                    },
                    style = MaterialTheme.typography.bodySmall,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
        MessageActionMenu(
            expanded = menuExpanded,
            message = message,
            offset = menuOffset,
            onDismiss = { menuExpanded = false },
            onToggleImportant = onToggleImportant,
            onDelete = onDelete,
            onForward = onForward,
        )
    }
}
