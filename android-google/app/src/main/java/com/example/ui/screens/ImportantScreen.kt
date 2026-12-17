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
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.horizontalScroll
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
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.Forward
import androidx.compose.material.icons.automirrored.outlined.InsertDriveFile
import androidx.compose.material.icons.filled.Bookmark
import androidx.compose.material.icons.outlined.BookmarkBorder
import androidx.compose.material.icons.outlined.ChatBubbleOutline
import androidx.compose.material.icons.outlined.ContentCopy
import androidx.compose.material.icons.outlined.Description
import androidx.compose.material.icons.outlined.FolderOpen
import androidx.compose.material.icons.outlined.Image
import androidx.compose.material.icons.outlined.IosShare
import androidx.compose.material.icons.outlined.MoreVert
import androidx.compose.material.icons.outlined.Videocam
import androidx.compose.ui.unit.DpOffset
import top.yukonga.miuix.kmp.basic.CircularProgressIndicator
import top.yukonga.miuix.kmp.basic.Icon
import top.yukonga.miuix.kmp.basic.IconButton
import top.yukonga.miuix.kmp.basic.PopupPositionProvider
import top.yukonga.miuix.kmp.basic.Surface
import top.yukonga.miuix.kmp.basic.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import coil.compose.AsyncImage
import com.example.data.local.MessageEntity
import com.example.data.model.MessageType
import com.example.data.model.TransferStatus
import com.example.ui.LanViewModel
import com.example.ui.chat.ForwardTargetDialog
import com.example.ui.chat.shareMessage
import com.example.ui.components.HigContextMenu
import com.example.ui.components.HigContextMenuItem
import com.example.ui.components.RichHtmlMessageView
import com.example.ui.components.resolvedDisplayName
import com.example.ui.components.hig.HigEmptyState
import com.example.ui.components.hig.HigIconButton
import com.example.ui.components.hig.HigSearchField
import com.example.ui.components.hig.HigToolbar
import com.example.ui.components.isRichTextMessage
import com.example.ui.components.loadRichHtmlMessage
import com.example.ui.theme.BorderColor
import com.example.ui.theme.HigShapes
import com.example.ui.theme.WarningAmber
import com.example.util.ApkInstallResult
import com.example.util.FileCategory
import com.example.util.FileHelper
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

private enum class FavoriteFilter { ALL, IMAGE, VIDEO, FILE, TEXT }

@Composable
fun ImportantScreen(
    viewModel: LanViewModel,
    onOpenText: (String) -> Unit = {},
) {
    val context = LocalContext.current
    val importantMessages by viewModel.importantMessages.collectAsStateWithLifecycle()
    val peers by viewModel.allPeers.collectAsStateWithLifecycle()
    val peerAliases by viewModel.peerAliases.collectAsStateWithLifecycle()
    val peerNames = remember(peers, peerAliases) {
        peers.associate { peer ->
            peer.deviceCode to peer.resolvedDisplayName(
                peerAliases,
                AppStrings.get(R.string.label_unnamed_device),
            )
        }
    }
    val timeFormat = remember { SimpleDateFormat("MM-dd HH:mm", Locale.getDefault()) }
    var query by rememberSaveable { mutableStateOf("") }
    var selectedFilter by rememberSaveable { mutableStateOf(FavoriteFilter.ALL) }

    val filteredMessages = remember(importantMessages, query, selectedFilter, peerNames) {
        val keyword = query.trim()
        importantMessages.filter { message ->
            val isText = message.messageType == MessageType.TEXT.name
            val category = FileHelper.fileCategory(message.messageType, message.mimeType, message.fileName)
            val matchesFilter = when (selectedFilter) {
                FavoriteFilter.ALL -> true
                FavoriteFilter.IMAGE -> !isText && category == FileCategory.IMAGE
                FavoriteFilter.VIDEO -> !isText && category == FileCategory.VIDEO
                FavoriteFilter.FILE -> !isText
                FavoriteFilter.TEXT -> isText
            }
            if (!matchesFilter) return@filter false
            if (keyword.isEmpty()) return@filter true
            val title = when {
                isText -> message.textContent
                else -> message.fileName
            }
            val peerName = peerNames[message.peerDeviceCode].orEmpty()
            title.contains(keyword, ignoreCase = true) || peerName.contains(keyword, ignoreCase = true)
        }
    }

    val openMessage: (MessageEntity) -> Unit = { message ->
        if (message.messageType == MessageType.TEXT.name) {
            onOpenText(message.messageId)
        } else if (message.localPath.isBlank() || FileHelper.localFileUri(context, message.localPath) == null) {
            Toast.makeText(context, AppStrings.get(R.string.status_file_unavailable_moved), Toast.LENGTH_SHORT).show()
        } else if (message.transferStatus != TransferStatus.COMPLETED.name) {
            Toast.makeText(context, AppStrings.get(R.string.status_file_incomplete), Toast.LENGTH_SHORT).show()
        } else if (FileHelper.isApk(message.mimeType, message.fileName)) {
            when (FileHelper.installApk(context, message.localPath)) {
                ApkInstallResult.STARTED -> Unit
                ApkInstallResult.NEED_PERMISSION -> Toast.makeText(
                    context,
                    AppStrings.get(R.string.error_allow_install_app),
                    Toast.LENGTH_LONG,
                ).show()
                ApkInstallResult.FAILED -> Toast.makeText(
                    context,
                    AppStrings.get(R.string.status_apk_unavailable),
                    Toast.LENGTH_LONG,
                ).show()
            }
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
            Text(
                text = AppStrings.get(R.string.label_important),
                style = MiuixTheme.textStyles.title3.copy(
                    fontSize = 30.sp,
                    fontWeight = FontWeight.Bold,
                ),
                color = MiuixTheme.colorScheme.onBackground,
                modifier = Modifier.padding(start = 24.dp, end = 20.dp, top = 14.dp, bottom = 12.dp),
            )

            HigSearchField(
                value = query,
                onValueChange = { query = it },
                placeholder = AppStrings.get(R.string.hint_search_favorites),
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 20.dp),
            )

            FavoriteFilterRow(
                selected = selectedFilter,
                onSelect = { selectedFilter = it },
            )

            when {
                importantMessages.isEmpty() -> Box(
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

                filteredMessages.isEmpty() -> Box(
                    modifier = Modifier
                        .weight(1f)
                        .fillMaxWidth(),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(
                        text = AppStrings.get(R.string.empty_no_matching_favorites),
                        style = MiuixTheme.textStyles.body2,
                        color = MiuixTheme.colorScheme.onSurfaceVariantSummary,
                    )
                }

                else -> LazyColumn(
                    modifier = Modifier
                        .weight(1f)
                        .fillMaxWidth()
                        .padding(horizontal = 20.dp),
                    contentPadding = PaddingValues(top = 4.dp, bottom = 28.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    itemsIndexed(
                        filteredMessages,
                        key = { _, message -> message.messageId },
                    ) { _, message ->
                        FavoriteCard(
                            message = message,
                            peerName = peerNames[message.peerDeviceCode].orEmpty(),
                            timeText = timeFormat.format(Date(message.timestamp)),
                            onClick = { openMessage(message) },
                            onUnfavorite = { viewModel.toggleMessageImportant(message) },
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun FavoriteFilterRow(
    selected: FavoriteFilter,
    onSelect: (FavoriteFilter) -> Unit,
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .horizontalScroll(rememberScrollState())
            .padding(horizontal = 20.dp, vertical = 4.dp),
        horizontalArrangement = Arrangement.spacedBy(24.dp),
    ) {
        FavoriteFilter.values().forEach { filter ->
            val isSelected = filter == selected
            Column(
                modifier = Modifier
                    .clip(RoundedCornerShape(8.dp))
                    .clickable { onSelect(filter) }
                    .padding(top = 10.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                Text(
                    text = when (filter) {
                        FavoriteFilter.ALL -> AppStrings.get(R.string.label_all)
                        FavoriteFilter.IMAGE -> AppStrings.get(R.string.label_photos)
                        FavoriteFilter.VIDEO -> AppStrings.get(R.string.label_videos)
                        FavoriteFilter.FILE -> AppStrings.get(R.string.label_file)
                        FavoriteFilter.TEXT -> AppStrings.get(R.string.label_favorites_text)
                    },
                    fontSize = 15.sp,
                    fontWeight = if (isSelected) FontWeight.SemiBold else FontWeight.Normal,
                    color = if (isSelected) {
                        MiuixTheme.colorScheme.onSurface
                    } else {
                        MiuixTheme.colorScheme.onSurfaceVariantSummary
                    },
                )
                Spacer(Modifier.height(6.dp))
                Box(
                    modifier = Modifier
                        .width(20.dp)
                        .height(2.5.dp)
                        .clip(RoundedCornerShape(2.dp))
                        .background(
                            if (isSelected) {
                                MiuixTheme.colorScheme.primary
                            } else {
                                Color.Transparent
                            },
                        ),
                )
            }
        }
    }
    Spacer(Modifier.height(6.dp))
}

@Composable
fun ImportantTextScreen(
    messageId: String,
    viewModel: LanViewModel,
    onBack: () -> Unit,
) {
    val context = LocalContext.current
    val message by viewModel.observeMessage(messageId)
        .collectAsStateWithLifecycle(initialValue = null)
    val peers by viewModel.allPeers.collectAsStateWithLifecycle()
    val allPeers = peers
    val peerAliases by viewModel.peerAliases.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()
    var menuExpanded by remember { mutableStateOf(false) }
    var showForward by remember { mutableStateOf(false) }
    val current = message
    val isRich = current?.let { isRichTextMessage(it) } == true

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(MiuixTheme.colorScheme.background),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Column(
            modifier = Modifier
                .widthIn(max = 680.dp)
                .fillMaxSize(),
        ) {
            HigToolbar(
                title = when {
                    current == null -> AppStrings.get(R.string.label_text_message)
                    current.fileName.isNotBlank() -> current.fileName
                    isRich -> AppStrings.get(R.string.label_rich_text_message)
                    else -> AppStrings.get(R.string.label_text_message)
                },
                onBack = onBack,
                trailing = {
                    Box {
                        HigIconButton(
                            icon = Icons.Outlined.MoreVert,
                            contentDescription = AppStrings.get(R.string.action_more),
                            onClick = { menuExpanded = true },
                            tint = MiuixTheme.colorScheme.onSurfaceVariantSummary,
                        )
                        HigContextMenu(
                            expanded = menuExpanded,
                            onDismiss = { menuExpanded = false },
                            offset = DpOffset.Zero,
                            modifier = Modifier.align(Alignment.TopEnd),
                            alignment = PopupPositionProvider.Align.End,
                            items = buildList {
                                add(
                                    HigContextMenuItem(
                                        icon = Icons.Outlined.ContentCopy,
                                        label = AppStrings.get(R.string.action_copy),
                                        onClick = {
                                            current?.let { active ->
                                                if (isRich) {
                                                    scope.launch { copyRichText(context, active) }
                                                } else {
                                                    copyPlainText(context, active.textContent)
                                                }
                                            }
                                        },
                                    ),
                                )
                                add(
                                    HigContextMenuItem(
                                        icon = Icons.AutoMirrored.Outlined.Forward,
                                        label = AppStrings.get(R.string.action_forward),
                                        onClick = { showForward = true },
                                    ),
                                )
                                current?.let { active ->
                                    add(
                                        HigContextMenuItem(
                                            icon = Icons.Outlined.IosShare,
                                            label = AppStrings.get(R.string.action_share),
                                            onClick = { shareMessage(context, active) },
                                        ),
                                    )
                                    add(
                                        HigContextMenuItem(
                                            icon = Icons.Filled.Bookmark,
                                            label = AppStrings.get(R.string.action_unmark_important),
                                            onClick = {
                                                viewModel.toggleMessageImportant(active)
                                                onBack()
                                            },
                                            accentColor = WarningAmber,
                                        ),
                                    )
                                }
                            },
                        )
                    }
                },
            )

            if (current == null) {
                Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                    CircularProgressIndicator()
                }
            } else if (isRich) {
                RichHtmlMessageView(
                    message = current,
                    modifier = Modifier
                        .fillMaxWidth()
                        .weight(1f)
                        .padding(horizontal = 20.dp, vertical = 18.dp),
                    maxHeight = Int.MAX_VALUE.dp,
                    onLongPress = {
                        scope.launch { copyRichText(context, current) }
                    },
                )
            } else {
                ScrollableTextBody(
                    text = current.textContent,
                    onLongPress = { copyPlainText(context, current.textContent) },
                    modifier = Modifier
                        .fillMaxWidth()
                        .weight(1f)
                        .padding(horizontal = 20.dp, vertical = 18.dp),
                )
            }
        }
    }

    if (showForward && current != null) {
        ForwardTargetDialog(
            peers = allPeers,
            peerAliases = peerAliases,
            onDismiss = { showForward = false },
            onSelect = { target ->
                viewModel.forwardMessage(target, current)
                showForward = false
                Toast.makeText(
                    context,
                    AppStrings.get(R.string.status_forwarded),
                    Toast.LENGTH_SHORT,
                ).show()
            },
        )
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

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun FavoriteCard(
    message: MessageEntity,
    peerName: String,
    timeText: String,
    onClick: () -> Unit,
    onUnfavorite: () -> Unit,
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
    val meta = buildList {
        if (!isText) add(FileHelper.formatFileSize(message.fileSizeBytes))
        add(timeText)
        add(peerName.ifBlank { AppStrings.get(R.string.label_device) })
    }.joinToString(" · ")

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(16.dp))
            .background(MiuixTheme.colorScheme.surface)
            .combinedClickable(
                onClick = onClick,
                onLongClick = {
                    onUnfavorite()
                    Toast.makeText(
                        context,
                        AppStrings.get(R.string.status_favorite_removed),
                        Toast.LENGTH_SHORT,
                    ).show()
                },
            )
            .padding(horizontal = 16.dp, vertical = 14.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(modifier = Modifier.weight(1f)) {
            Text(
                text = title,
                fontSize = 16.sp,
                fontWeight = FontWeight.Medium,
                color = MiuixTheme.colorScheme.onSurface,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
            Spacer(Modifier.height(6.dp))
            Text(
                text = meta,
                fontSize = 12.5.sp,
                color = MiuixTheme.colorScheme.onSurfaceVariantSummary,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
        if (showCover) {
            Spacer(Modifier.width(12.dp))
            Box(
                modifier = Modifier
                    .size(56.dp)
                    .clip(RoundedCornerShape(10.dp))
                    .background(MiuixTheme.colorScheme.surfaceVariant),
                contentAlignment = Alignment.Center,
            ) {
                if (category == FileCategory.IMAGE) {
                    val imageUri = FileHelper.localFileUri(context, message.localPath)
                    if (imageUri != null) {
                        AsyncImage(
                            model = imageUri,
                            contentDescription = null,
                            contentScale = ContentScale.Crop,
                            modifier = Modifier.fillMaxSize(),
                        )
                    } else {
                        CoverPlaceholder(Icons.Outlined.Image)
                    }
                } else {
                    VideoFrameCover(
                        path = message.localPath,
                        modifier = Modifier.fillMaxSize(),
                    )
                }
            }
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
