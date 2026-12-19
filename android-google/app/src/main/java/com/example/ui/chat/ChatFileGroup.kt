package com.example.ui.chat

import top.yukonga.miuix.kmp.theme.MiuixTheme

import com.example.R

import com.example.AppStrings

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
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
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Bookmark
import androidx.compose.material.icons.outlined.BookmarkBorder
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.DeleteOutline
import androidx.compose.material.icons.outlined.ErrorOutline
import androidx.compose.material.icons.outlined.IosShare
import top.yukonga.miuix.kmp.basic.HorizontalDivider
import top.yukonga.miuix.kmp.basic.Icon
import top.yukonga.miuix.kmp.basic.Surface
import top.yukonga.miuix.kmp.basic.VerticalScrollBar
import top.yukonga.miuix.kmp.basic.rememberScrollBarAdapter
import top.yukonga.miuix.kmp.interfaces.ExperimentalScrollBarApi
import top.yukonga.miuix.kmp.basic.Text
import androidx.compose.runtime.Composable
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
import androidx.compose.ui.unit.sp
import top.yukonga.miuix.kmp.overlay.OverlayDialog
import com.example.data.local.MessageEntity
import com.example.data.local.PeerEntity
import com.example.data.model.MessageDirection
import com.example.data.model.TransferStatus
import com.example.ui.components.QqAvatar
import com.example.ui.components.fileKindColor
import com.example.ui.components.fileKindIcon
import com.example.ui.components.fileKindOf
import com.example.ui.components.hig.HigIconButton
import com.example.ui.theme.BorderColor
import com.example.ui.theme.ChatFileCardColor
import com.example.ui.theme.DangerRed
import com.example.ui.theme.HigShapes
import com.example.util.FileHelper

private val FileGridCellSize = 88.dp
private val FileGridGap = 6.dp
private const val FileGridMaxCells = 9

/**
 * 聊天流中的文件宫格气泡：3 列排列，超过 9 个时前 8 个正常展示，
 * 第 9 格显示「+N」，点击打开全部文件模态框。
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun FileGroupRow(
    messages: List<MessageEntity>,
    peer: PeerEntity?,
    peerNickname: String,
    onFileClick: (MessageEntity) -> Unit,
    onOpenAll: () -> Unit,
    onToggleImportant: (MessageEntity) -> Unit,
    onDelete: (MessageEntity) -> Unit,
    onForward: (MessageEntity) -> Unit,
    onToggleAllImportant: (Boolean) -> Unit,
    onShareAll: () -> Unit,
    onDeleteAll: () -> Unit,
    onRecall: ((MessageEntity) -> Unit)? = null,
) {
    val totalSize = remember(messages) { messages.sumOf { it.fileSizeBytes } }
    val isOutgoing = messages.firstOrNull()?.direction == MessageDirection.OUTGOING.name
    val overflow = messages.size > FileGridMaxCells
    val shownCount = if (overflow) FileGridMaxCells - 1 else messages.size
    val slots: List<MessageEntity?> = remember(messages) {
        if (messages.size > FileGridMaxCells) {
            messages.take(FileGridMaxCells - 1) + listOf(null)
        } else {
            messages.toList()
        }
    }
    val overflowCount = messages.size - shownCount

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
                style = MiuixTheme.textStyles.footnote2.copy(fontSize = 12.5.sp, lineHeight = 17.sp),
                color = MiuixTheme.colorScheme.onSurface,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.padding(start = 2.dp, bottom = 5.dp),
            )
            val batch = messages.firstOrNull()?.takeIf { first ->
                first.batchId.isNotBlank() && messages.all { it.batchId == first.batchId }
            }
            if (batch != null && batch.batchName.isNotBlank()) {
                Text(
                    text = "${batch.batchName} · ${messages.size}/${batch.batchTotal}",
                    style = MiuixTheme.textStyles.footnote2.copy(fontSize = 12.5.sp, lineHeight = 17.sp),
                    color = MiuixTheme.colorScheme.primary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.padding(start = 2.dp, bottom = 5.dp),
                )
            }
            Surface(
                shape = HigShapes.large,
                color = ChatFileCardColor,
                shadowElevation = 0.dp,
                border = androidx.compose.foundation.BorderStroke(
                    0.5.dp,
                    BorderColor,
                ),
                modifier = Modifier
                    .clip(HigShapes.large)
                    .testTag("file_group_${messages.first().messageId}"),
            ) {
                Column(
                    modifier = Modifier.padding(8.dp),
                    verticalArrangement = Arrangement.spacedBy(FileGridGap),
                ) {
                    slots.chunked(3).forEach { rowItems ->
                        Row(horizontalArrangement = Arrangement.spacedBy(FileGridGap)) {
                            rowItems.forEach { message ->
                                if (message == null) {
                                    FileOverflowCell(
                                        count = overflowCount,
                                        onClick = onOpenAll,
                                    )
                                } else {
                                    FileGridCell(
                                        message = message,
                                        onClick = { onFileClick(message) },
                                        onToggleImportant = { onToggleImportant(message) },
                                        onDelete = { onDelete(message) },
                                        onForward = { onForward(message) },
                                        onRecall = if (isOutgoing) {
                                            onRecall?.let { recall -> { recall(message) } }
                                        } else {
                                            null
                                        },
                                    )
                                }
                            }
                        }
                    }
                }
            }
            Text(
                text = AppStrings.get(R.string.label_file_count_total, messages.size, FileHelper.formatFileSize(totalSize)),
                style = MiuixTheme.textStyles.footnote2.copy(fontSize = 12.sp, lineHeight = 16.sp),
                color = MiuixTheme.colorScheme.onSurfaceVariantSummary,
                modifier = Modifier.padding(start = 2.dp, top = 6.dp),
            )
            val allImportant = messages.isNotEmpty() && messages.all { it.isImportant }
            MessageActionButtonRow(
                actions = listOf(
                    ChatIconAction(
                        icon = if (allImportant) Icons.Outlined.Bookmark else Icons.Outlined.BookmarkBorder,
                        label = AppStrings.get(if (allImportant) R.string.action_unmark_important else R.string.label_important),
                        onClick = { onToggleAllImportant(!allImportant) },
                    ),
                    ChatIconAction(
                        icon = Icons.Outlined.IosShare,
                        label = AppStrings.get(R.string.action_share),
                        onClick = onShareAll,
                    ),
                    ChatIconAction(
                        icon = Icons.Outlined.DeleteOutline,
                        label = AppStrings.get(R.string.action_delete),
                        onClick = onDeleteAll,
                        destructive = true,
                    ),
                ),
                modifier = Modifier.padding(top = 2.dp),
            )
        }
    }
}

/** 宫格单元：类型图标 + 单行文件名，接收中显示细进度条，失败显示红色角标。 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun FileGridCell(
    message: MessageEntity,
    onClick: () -> Unit,
    onToggleImportant: () -> Unit,
    onDelete: () -> Unit,
    onForward: () -> Unit,
    onRecall: (() -> Unit)? = null,
) {
    val kind = remember(message.mimeType, message.fileName) {
        fileKindOf(message.mimeType, message.fileName)
    }
    val completed = message.transferStatus == TransferStatus.COMPLETED.name
    val inProgress = message.transferStatus == TransferStatus.SENDING.name ||
        message.transferStatus == TransferStatus.RECEIVING.name
    val failed = message.transferStatus == TransferStatus.FAILED.name
    val progress = transferProgress(message)
    var menuExpanded by remember { mutableStateOf(false) }
    var menuOffset by remember { mutableStateOf(DpOffset.Zero) }
    val density = LocalDensity.current

    Box {
        Box(
            modifier = Modifier
                .size(FileGridCellSize)
                .clip(HigShapes.medium)
                .background(MiuixTheme.colorScheme.surfaceVariant)
                .pressPosition { menuOffset = with(density) { toMenuOffset(it) } }
                .combinedClickable(
                    onClick = { if (completed) onClick() },
                    onLongClick = { menuExpanded = true },
                )
                .secondaryClick {
                    menuOffset = with(density) { toMenuOffset(it) }
                    menuExpanded = true
                },
        ) {
            Column(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(8.dp),
                verticalArrangement = Arrangement.SpaceBetween,
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                Box(
                    modifier = Modifier
                        .size(30.dp)
                        .clip(HigShapes.small)
                        .background(fileKindColor(kind).copy(alpha = 0.12f)),
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(
                        imageVector = fileKindIcon(kind),
                        contentDescription = null,
                        tint = fileKindColor(kind),
                        modifier = Modifier.size(18.dp),
                    )
                }
                Text(
                    text = message.fileName.ifBlank { AppStrings.get(R.string.label_unknown_file) },
                    fontSize = 12.sp,
                    color = MiuixTheme.colorScheme.onSurface,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            if (inProgress) {
                TransferProgressBar(
                    progress = progress,
                    modifier = Modifier
                        .align(Alignment.BottomCenter)
                        .fillMaxWidth()
                        .height(2.dp),
                )
            }
            if (failed) {
                Icon(
                    imageVector = Icons.Outlined.ErrorOutline,
                    contentDescription = AppStrings.get(R.string.status_transfer_failed),
                    tint = DangerRed,
                    modifier = Modifier
                        .align(Alignment.TopEnd)
                        .padding(4.dp)
                        .size(14.dp),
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
            onRecall = onRecall,
        )
    }
}

/** 第 9 格的「+N」入口。 */
@Composable
private fun FileOverflowCell(
    count: Int,
    onClick: () -> Unit,
) {
    Column(
        modifier = Modifier
            .size(FileGridCellSize)
            .clip(HigShapes.medium)
            .background(MiuixTheme.colorScheme.primary.copy(alpha = 0.12f))
            .border(
                width = 0.5.dp,
                color = MiuixTheme.colorScheme.primary.copy(alpha = 0.4f),
                shape = HigShapes.medium,
            )
            .clickable(onClick = onClick)
            .testTag("file_group_overflow"),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        Text(
            text = "+$count",
            fontSize = 18.sp,
            fontWeight = FontWeight.SemiBold,
            color = MiuixTheme.colorScheme.primary,
        )
        Text(
            text = AppStrings.get(R.string.action_view_all),
            fontSize = 10.5.sp,
            color = MiuixTheme.colorScheme.primary,
            modifier = Modifier.padding(top = 2.dp),
        )
    }
}

/** 全部文件模态框：纵向列表展示所有文件，点击打开，长按弹出操作菜单。 */
@OptIn(ExperimentalScrollBarApi::class)
@Composable
internal fun FileGroupDialog(
    files: List<MessageEntity>,
    onDismiss: () -> Unit,
    onFileClick: (MessageEntity) -> Unit,
    onToggleImportant: (MessageEntity) -> Unit,
    onDelete: (MessageEntity) -> Unit,
    onForward: ((MessageEntity) -> Unit)? = null,
    onRecall: ((MessageEntity) -> Unit)? = null,
) {
    OverlayDialog(
        show = true,
        title = AppStrings.get(R.string.label_files_count, files.size),
        onDismissRequest = onDismiss,
        maxWidth = 440.dp,
    ) {
        val listState = rememberLazyListState()
        val scrollBarAdapter = rememberScrollBarAdapter(listState)
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .heightIn(max = 420.dp),
        ) {
            LazyColumn(
                state = listState,
                modifier = Modifier.fillMaxWidth(),
                contentPadding = PaddingValues(start = 4.dp, end = 16.dp, top = 4.dp, bottom = 4.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                items(files, key = { it.messageId }) { message ->
                    FileDialogCell(
                        message = message,
                        onClick = { onFileClick(message) },
                        onToggleImportant = { onToggleImportant(message) },
                        onDelete = { onDelete(message) },
                        onForward = onForward?.let { forward -> { forward(message) } },
                        onRecall = onRecall
                            ?.takeIf { message.direction == MessageDirection.OUTGOING.name }
                            ?.let { recall -> { recall(message) } },
                    )
                }
            }
            VerticalScrollBar(
                adapter = scrollBarAdapter,
                modifier = Modifier
                    .matchParentSize()
                    .align(Alignment.CenterEnd),
                trackPadding = PaddingValues(vertical = 4.dp),
            )
        }
    }
}

/** 模态框内的文件列表行：图标 + 文件名 + 大小/状态。 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun FileDialogCell(
    message: MessageEntity,
    onClick: () -> Unit,
    onToggleImportant: () -> Unit,
    onDelete: () -> Unit,
    onForward: (() -> Unit)?,
    onRecall: (() -> Unit)? = null,
) {
    val kind = remember(message.mimeType, message.fileName) {
        fileKindOf(message.mimeType, message.fileName)
    }
    val completed = message.transferStatus == TransferStatus.COMPLETED.name
    val pct = transferPercent(message)
    val inProgress = message.transferStatus == TransferStatus.SENDING.name ||
        message.transferStatus == TransferStatus.RECEIVING.name
    var menuExpanded by remember { mutableStateOf(false) }
    var menuOffset by remember { mutableStateOf(DpOffset.Zero) }
    val density = LocalDensity.current

    Box {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .clip(HigShapes.medium)
                .background(MiuixTheme.colorScheme.surfaceVariant)
                .pressPosition { menuOffset = with(density) { toMenuOffset(it) } }
                .combinedClickable(
                    onClick = { if (completed) onClick() },
                    onLongClick = { menuExpanded = true },
                )
                .secondaryClick {
                    menuOffset = with(density) { toMenuOffset(it) }
                    menuExpanded = true
                }
                .padding(horizontal = 10.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Box(
                modifier = Modifier
                    .size(36.dp)
                    .clip(HigShapes.small)
                    .background(fileKindColor(kind).copy(alpha = 0.12f)),
                contentAlignment = Alignment.Center,
            ) {
                Icon(
                    imageVector = fileKindIcon(kind),
                    contentDescription = null,
                    tint = fileKindColor(kind),
                    modifier = Modifier.size(20.dp),
                )
            }
            Column(
                modifier = Modifier.weight(1f),
                verticalArrangement = Arrangement.spacedBy(3.dp),
            ) {
                Text(
                    text = message.fileName.ifBlank { AppStrings.get(R.string.label_unknown_file) },
                    fontSize = 15.sp,
                    color = MiuixTheme.colorScheme.onSurface,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                Text(
                    text = when (message.transferStatus) {
                        TransferStatus.SENDING.name -> AppStrings.get(R.string.status_sending_progress, pct)
                        TransferStatus.RECEIVING.name -> AppStrings.get(R.string.status_receiving_progress, pct)
                        TransferStatus.COMPLETED.name -> FileHelper.formatFileSize(message.fileSizeBytes)
                        TransferStatus.FAILED.name -> message.errorMessage ?: AppStrings.get(R.string.status_transfer_failed)
                        else -> AppStrings.get(R.string.status_waiting)
                    },
                    fontSize = 12.5.sp,
                    color = if (message.transferStatus == TransferStatus.FAILED.name) {
                        DangerRed
                    } else {
                        MiuixTheme.colorScheme.onSurfaceVariantSummary
                    },
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                if (inProgress) {
                    TransferProgressBar(
                        progress = transferProgress(message),
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(2.dp),
                    )
                }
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
            onRecall = onRecall,
        )
    }
}
