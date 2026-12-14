package com.example.ui.screens

import top.yukonga.miuix.kmp.theme.MiuixTheme

import com.example.R

import com.example.AppStrings

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.media.MediaMetadataRetriever
import android.text.Html
import android.widget.Toast
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.InsertDriveFile
import androidx.compose.material.icons.filled.Bookmark
import androidx.compose.material.icons.outlined.BookmarkBorder
import androidx.compose.material.icons.outlined.ChatBubbleOutline
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Description
import androidx.compose.material.icons.outlined.FolderOpen
import androidx.compose.material.icons.outlined.Image
import androidx.compose.material.icons.outlined.Videocam
import top.yukonga.miuix.kmp.basic.Icon
import top.yukonga.miuix.kmp.basic.IconButton
import top.yukonga.miuix.kmp.basic.Surface
import top.yukonga.miuix.kmp.basic.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import coil.compose.AsyncImage
import com.example.data.local.MessageEntity
import com.example.data.model.MessageType
import com.example.data.model.TransferStatus
import com.example.ui.LanViewModel
import com.example.ui.components.HigAlertDialog
import com.example.ui.components.RichHtmlMessageView
import com.example.ui.components.hig.HigEmptyState
import com.example.ui.components.isRichTextMessage
import com.example.ui.components.loadRichHtmlMessage
import com.example.ui.components.hig.HigLargeTitle
import com.example.ui.theme.HigShapes
import com.example.ui.theme.WarningAmber
import com.example.util.FileCategory
import com.example.util.FileHelper
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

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
    var previewRichMessage by remember { mutableStateOf<MessageEntity?>(null) }
    val scope = rememberCoroutineScope()

    val openMessage: (MessageEntity) -> Unit = { message ->
        if (message.messageType == MessageType.TEXT.name) {
            if (isRichTextMessage(message)) {
                previewRichMessage = message
            } else {
                previewText = message.textContent
            }
        } else if (message.transferStatus != TransferStatus.COMPLETED.name) {
            Toast.makeText(context, AppStrings.get(R.string.status_file_incomplete), Toast.LENGTH_SHORT).show()
        } else {
            val opened = FileHelper.openLocalFile(
                context = context,
                filePath = message.localPath,
                mimeType = message.mimeType,
            )
            if (!opened) {
                Toast.makeText(context, AppStrings.get(R.string.status_cannot_open_file), Toast.LENGTH_SHORT).show()
            }
        }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(MiuixTheme.colorScheme.background),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Column(
            modifier = Modifier
                .widthIn(max = 680.dp)
                .fillMaxSize()
                .background(MiuixTheme.colorScheme.background)
                .statusBarsPadding(),
        ) {
            HigLargeTitle(title = AppStrings.get(R.string.label_important))

            if (importantMessages.isEmpty()) {
                Box(
                    modifier = Modifier
                        .weight(1f)
                        .fillMaxWidth(),
                    contentAlignment = Alignment.Center,
                ) {
                    HigEmptyState(
                        icon = Icons.Outlined.BookmarkBorder,
                        title = AppStrings.get(R.string.empty_no_important),
                        description = AppStrings.get(R.string.hint_long_press_important),
                    )
                }
            } else {
                LazyColumn(
                    modifier = Modifier
                        .weight(1f)
                        .fillMaxWidth(),
                    contentPadding = PaddingValues(horizontal = 16.dp, vertical = 12.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    itemsIndexed(
                        importantMessages,
                        key = { _, message -> message.messageId },
                    ) { index, message ->
                        ImportantRow(
                            message = message,
                            peerName = peerNames[message.peerDeviceCode].orEmpty(),
                            timeText = timeFormat.format(Date(message.timestamp)),
                            onClick = { openMessage(message) },
                            onUnstar = { viewModel.toggleMessageImportant(message) },
                        )
                    }
                }
            }
        }
    }

    previewText?.let { text ->
        ImportantTextPreviewDialog(
            text = text,
            onDismiss = { previewText = null },
            onLongPress = { copyPlainText(context, text) },
        )
    }

    previewRichMessage?.let { message ->
        HigAlertDialog(
            title = AppStrings.get(R.string.label_rich_text_message),
            onDismiss = { previewRichMessage = null },
            confirmText = AppStrings.get(R.string.action_got_it),
            onConfirm = { previewRichMessage = null },
            dismissText = null,
            content = {
                RichHtmlMessageView(
                    message = message,
                    modifier = Modifier.fillMaxWidth(),
                    maxHeight = 380.dp,
                    onLongPress = {
                        scope.launch { copyRichText(context, message) }
                    },
                )
            },
        )
    }
}

@Composable
private fun ImportantTextPreviewDialog(
    text: String,
    onDismiss: () -> Unit,
    onLongPress: () -> Unit,
) {
    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false),
    ) {
        Box(
            modifier = Modifier
                .fillMaxSize()
                .padding(24.dp),
            contentAlignment = Alignment.Center,
        ) {
            Surface(
                shape = HigShapes.dialog,
                color = MiuixTheme.colorScheme.surface,
                border = BorderStroke(1.dp, MiuixTheme.colorScheme.outline),
                modifier = Modifier
                    .fillMaxWidth()
                    .widthIn(max = 420.dp),
            ) {
                Column(modifier = Modifier.padding(16.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(
                            text = AppStrings.get(R.string.label_important_messages),
                            style = MiuixTheme.textStyles.title4.copy(
                                fontWeight = FontWeight.SemiBold,
                            ),
                            color = MiuixTheme.colorScheme.onSurface,
                            modifier = Modifier.weight(1f),
                        )
                        IconButton(onClick = onDismiss) {
                            Icon(
                                imageVector = Icons.Outlined.Close,
                                contentDescription = AppStrings.get(R.string.action_close),
                                tint = MiuixTheme.colorScheme.onSurfaceVariantSummary,
                            )
                        }
                    }
                    Spacer(Modifier.height(8.dp))
                    ScrollableTextBody(
                        text = text,
                        onLongPress = onLongPress,
                        modifier = Modifier
                            .fillMaxWidth()
                            .heightIn(max = 380.dp),
                    )
                }
            }
        }
    }
}

/** 带细滚动条的长文本区域，长按复制全文。 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun ScrollableTextBody(
    text: String,
    onLongPress: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val scrollState = rememberScrollState()
    var trackHeightPx by remember { mutableStateOf(0) }
    val interactionSource = remember { MutableInteractionSource() }

    Box(
        modifier = modifier
            .onSizeChanged { trackHeightPx = it.height }
            .combinedClickable(
                interactionSource = interactionSource,
                indication = null,
                onClick = {},
                onLongClick = onLongPress,
            ),
    ) {
        Text(
            text = text,
            style = MiuixTheme.textStyles.body2,
            color = MiuixTheme.colorScheme.onSurface,
            modifier = Modifier
                .fillMaxWidth()
                .verticalScroll(scrollState)
                .padding(end = 14.dp),
        )
        if (scrollState.maxValue > 0 && trackHeightPx > 0) {
            val viewport = scrollState.viewportSize.toFloat()
            val total = viewport + scrollState.maxValue.toFloat()
            val thumbFraction = (viewport / total).coerceIn(0.08f, 1f)
            val progress = scrollState.value.toFloat() / scrollState.maxValue.toFloat()
            val offsetPx = (trackHeightPx * (1f - thumbFraction) * progress).toInt()
            Box(
                modifier = Modifier
                    .align(Alignment.TopEnd)
                    .width(3.dp)
                    .fillMaxHeight(thumbFraction)
                    .offset { IntOffset(0, offsetPx) }
                    .clip(CircleShape)
                    .background(MiuixTheme.colorScheme.onSurfaceVariantSummary.copy(alpha = 0.45f)),
            )
        }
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
    val isRich = isText && isRichTextMessage(message)
    val category = FileHelper.fileCategory(message.messageType, message.mimeType, message.fileName)
    val context = LocalContext.current
    val completed = message.transferStatus == TransferStatus.COMPLETED.name
    val showCover = completed && (category == FileCategory.IMAGE || category == FileCategory.VIDEO)
    val title = when {
        isRich -> AppStrings.get(R.string.label_rich_text_message)
        isText -> message.textContent
        else -> message.fileName.ifBlank { AppStrings.get(R.string.label_untitled_file) }
    }
    val meta = if (isText) {
        listOf(if (isRich) AppStrings.get(R.string.label_rich_text) else AppStrings.get(R.string.label_text_message), timeText, peerName.ifBlank { AppStrings.get(R.string.label_device) })
            .filter { it.isNotBlank() }
            .joinToString(" · ")
    } else {
        listOf(
            category.label,
            FileHelper.formatFileSize(message.fileSizeBytes),
            timeText,
            peerName.ifBlank { AppStrings.get(R.string.label_device) },
        ).joinToString(" · ")
    }

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(HigShapes.large)
            .background(MiuixTheme.colorScheme.surface)
            .border(1.dp, MiuixTheme.colorScheme.outline, HigShapes.large)
            .clickable(onClick = onClick)
            .padding(horizontal = 12.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Surface(
            color = MiuixTheme.colorScheme.surfaceVariant,
            shape = HigShapes.medium,
            modifier = Modifier.size(40.dp),
        ) {
            Box(contentAlignment = Alignment.Center) {
                if (showCover) {
                    // 图片、视频直接展示封面
                    if (category == FileCategory.IMAGE) {
                        val imageUri = FileHelper.localFileUri(context, message.localPath)
                        if (imageUri != null) {
                            AsyncImage(
                                model = imageUri,
                                contentDescription = null,
                                contentScale = ContentScale.Crop,
                                modifier = Modifier
                                    .size(40.dp)
                                    .clip(HigShapes.medium),
                            )
                        } else {
                            CoverPlaceholder(Icons.Outlined.Image)
                        }
                    } else {
                        VideoFrameCover(
                            path = message.localPath,
                            modifier = Modifier
                                .size(40.dp)
                                .clip(HigShapes.medium),
                        )
                    }
                } else {
                    Icon(
                        imageVector = if (isText) {
                            if (isRich) Icons.Outlined.Description else Icons.Outlined.ChatBubbleOutline
                        } else {
                            when (category) {
                                FileCategory.IMAGE -> Icons.Outlined.Image
                                FileCategory.VIDEO -> Icons.Outlined.Videocam
                                FileCategory.DOCUMENT -> Icons.Outlined.Description
                                FileCategory.ARCHIVE -> Icons.Outlined.FolderOpen
                                else -> Icons.AutoMirrored.Outlined.InsertDriveFile
                            }
                        },
                        contentDescription = null,
                        tint = MiuixTheme.colorScheme.onSurfaceVariantSummary,
                        modifier = Modifier.size(20.dp),
                    )
                }
            }
        }
        Spacer(Modifier.width(12.dp))
        Column(modifier = Modifier.weight(1f)) {
            Text(
                text = title,
                style = MiuixTheme.textStyles.headline2,
                color = MiuixTheme.colorScheme.onSurface,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
            Spacer(Modifier.height(3.dp))
            Text(
                text = meta,
                style = MiuixTheme.textStyles.footnote1,
                color = MiuixTheme.colorScheme.onSurfaceVariantSummary,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
        IconButton(onClick = onUnstar) {
            Icon(
                imageVector = Icons.Filled.Bookmark,
                contentDescription = AppStrings.get(R.string.action_unmark_important),
                tint = WarningAmber,
            )
        }
    }
}

@Composable
private fun CoverPlaceholder(icon: androidx.compose.ui.graphics.vector.ImageVector) {
    Icon(
        imageVector = icon,
        contentDescription = null,
        tint = MiuixTheme.colorScheme.onSurfaceVariantSummary,
        modifier = Modifier.size(20.dp),
    )
}

/** 视频封面：取视频首帧渲染，取帧失败时回退为图标 */
@Composable
private fun VideoFrameCover(
    path: String,
    modifier: Modifier = Modifier,
) {
    var frame by remember(path) { mutableStateOf<ImageBitmap?>(null) }
    LaunchedEffect(path) {
        frame = withContext(Dispatchers.IO) {
            runCatching {
                val retriever = MediaMetadataRetriever()
                try {
                    retriever.setDataSource(path)
                    retriever.getFrameAtTime(0, MediaMetadataRetriever.OPTION_CLOSEST_SYNC)
                        ?.asImageBitmap()
                } finally {
                    retriever.release()
                }
            }.getOrNull()
        }
    }
    val bitmap = frame
    if (bitmap != null) {
        Image(
            bitmap = bitmap,
            contentDescription = null,
            contentScale = ContentScale.Crop,
            modifier = modifier,
        )
    } else {
        CoverPlaceholder(Icons.Outlined.Videocam)
    }
}

private fun copyPlainText(context: Context, text: String) {
    val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
    clipboard.setPrimaryClip(ClipData.newPlainText(AppStrings.get(R.string.label_messages), text))
    Toast.makeText(context, AppStrings.get(R.string.status_copied), Toast.LENGTH_SHORT).show()
}

/** 富文本同时写入纯文本与 HTML 剪贴板，粘贴到支持富文本的应用时保留格式。 */
private suspend fun copyRichText(context: Context, message: MessageEntity) {
    val html = loadRichHtmlMessage(message) ?: message.textContent
    val plain = withContext(Dispatchers.Default) {
        Html.fromHtml(html, Html.FROM_HTML_MODE_COMPACT).toString().trim()
    }
    val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
    clipboard.setPrimaryClip(
        ClipData.newHtmlText(
            AppStrings.get(R.string.label_rich_text_message),
            plain,
            html,
        ),
    )
    Toast.makeText(context, AppStrings.get(R.string.status_copied), Toast.LENGTH_SHORT).show()
}
