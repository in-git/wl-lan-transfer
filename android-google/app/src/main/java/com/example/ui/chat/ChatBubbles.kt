package com.example.ui.chat

import top.yukonga.miuix.kmp.theme.MiuixTheme

import com.example.R

import com.example.AppStrings

import android.graphics.Bitmap
import android.media.MediaMetadataRetriever
import android.net.Uri
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.RotateRight
import androidx.compose.material.icons.filled.Star
import androidx.compose.material.icons.filled.Stop
import androidx.compose.material.icons.outlined.Bookmark
import androidx.compose.material.icons.outlined.BookmarkBorder
import androidx.compose.material.icons.outlined.DeleteOutline
import androidx.compose.material.icons.outlined.FolderOpen
import androidx.compose.material.icons.outlined.IosShare
import androidx.compose.material.icons.outlined.Link
import androidx.compose.material.icons.outlined.Pause
import androidx.compose.material.icons.outlined.PhotoLibrary
import androidx.compose.material.icons.outlined.PlayArrow
import androidx.compose.material.icons.outlined.Videocam
import top.yukonga.miuix.kmp.basic.CircularProgressIndicator
import top.yukonga.miuix.kmp.basic.Icon
import top.yukonga.miuix.kmp.basic.Surface
import top.yukonga.miuix.kmp.basic.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.DpOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.platform.testTag
import coil.compose.AsyncImage
import coil.request.ImageRequest
import com.example.data.local.MessageEntity
import com.example.data.local.PeerEntity
import com.example.data.model.MessageDirection
import com.example.data.model.MessageType
import com.example.data.model.TransferStatus
import com.example.network.LinkPreview
import com.example.network.LinkPreviewRepository
import com.example.ui.components.QqAvatar
import com.example.ui.components.fileKindColor
import com.example.ui.components.fileKindIcon
import com.example.ui.components.fileKindOf
import com.example.ui.theme.BorderColor
import com.example.ui.theme.ChatFileCardColor
import com.example.ui.theme.DangerRed
import com.example.ui.theme.HigShapes
import com.example.ui.theme.QqTabIndicator
import com.example.util.FileHelper
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.Headers
import java.io.File
import java.util.Locale

@Composable
internal fun messageBubbleColor(isOutgoing: Boolean, isImportant: Boolean): Color =
    if (isOutgoing) QqTabIndicator else ChatFileCardColor

@Composable
internal fun messageTextColor(isOutgoing: Boolean, isImportant: Boolean): Color =
    if (isOutgoing) Color.White else MiuixTheme.colorScheme.onSurface

/**
 * 传输进度条（macOS HIG 风格）：2~4dp 圆角细条 + 纯色填充。
 * 自绘实现，不使用 Material3 LinearProgressIndicator，避免轨道末端出现停止圆点。
 */
@Composable
internal fun TransferProgressBar(
    progress: Float,
    modifier: Modifier = Modifier,
) {
    val colors = MiuixTheme.colorScheme
    Box(
        modifier = modifier
            .clip(CircleShape)
            .background(colors.surfaceVariant),
    ) {
        Box(
            modifier = Modifier
                .fillMaxWidth(progress.coerceIn(0f, 1f))
                .fillMaxHeight()
                .clip(CircleShape)
                .background(colors.primary),
        )
    }
}

@Composable
internal fun MessageRow(
    message: MessageEntity,
    peer: PeerEntity?,
    ownNickname: String,
    peerAliases: Map<String, String> = emptyMap(),
    onImageClick: (Any) -> Unit,
    onVideoClick: (Any) -> Unit,
    onFileClick: (MessageEntity) -> Unit,
    onRecallMessage: (MessageEntity) -> Unit,
    onDeleteMessage: (MessageEntity) -> Unit,
    onToggleImportant: (MessageEntity) -> Unit,
    onForwardMessage: (MessageEntity) -> Unit,
    onRetrySend: (MessageEntity) -> Unit,
    onSetTransferPaused: (MessageEntity, Boolean) -> Unit,
    onCancelTransfer: (MessageEntity) -> Unit,
) {
    val isOutgoing = message.direction == MessageDirection.OUTGOING.name
    // 别名 > 接收时固化的昵称 > 当前设备昵称 > 兜底，避免对方改名后历史消息跟着变
    val alias = peer?.deviceCode?.let { peerAliases[it] }?.takeIf { it.isNotBlank() }
    val peerNickname = alias
        ?: message.senderName.takeIf { it.isNotBlank() }
        ?: peer?.nickname?.takeIf { it.isNotBlank() }
        ?: AppStrings.get(R.string.label_device)
    val avatarSize = 36.dp

    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = if (isOutgoing) Arrangement.End else Arrangement.Start,
        verticalAlignment = Alignment.Top,
    ) {
        if (!isOutgoing) {
            QqAvatar(
                nickname = peerNickname,
                platform = peer?.platform ?: "android",
                isOnline = peer?.isOnline == true,
                size = avatarSize,
                showStatusDot = false,
            )
            Spacer(Modifier.width(8.dp))
        }

        Column(
            horizontalAlignment = if (isOutgoing) Alignment.End else Alignment.Start,
            modifier = Modifier.widthIn(max = 300.dp),
        ) {
            if (!isOutgoing) {
                Text(
                    text = peerNickname,
                    style = MiuixTheme.textStyles.footnote2.copy(fontSize = 12.5.sp, lineHeight = 17.sp),
                    color = MiuixTheme.colorScheme.onSurface,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.padding(start = 2.dp, bottom = 5.dp),
                )
            }
            val isVideo = message.messageType == MessageType.VIDEO.name ||
                FileHelper.isVideoMimeOrExt(message.mimeType, message.fileName)
            val isImage = message.messageType == MessageType.IMAGE.name ||
                FileHelper.isImageMimeOrExt(message.mimeType, message.fileName)
            val isRichHtml = isRichHtmlBubbleMessage(message)
            when {
                message.messageType == MessageType.REMOTE_IMPORT.name -> {
                    RemoteImportBubble(
                        message = message,
                        isOutgoing = isOutgoing,
                    )
                }
                isRichHtml -> {
                    RichHtmlBubble(
                        message = message,
                        isOutgoing = isOutgoing,
                        onToggleImportant = { onToggleImportant(message) },
                        onDelete = { onDeleteMessage(message) },
                        onForward = { onForwardMessage(message) },
                        onRecall = if (isOutgoing) {
                            { onRecallMessage(message) }
                        } else {
                            null
                        },
                    )
                }
                message.messageType == MessageType.TEXT.name -> {
                    TextBubble(
                        message = message,
                        isOutgoing = isOutgoing,
                        onRecall = { onRecallMessage(message) },
                        onDelete = { onDeleteMessage(message) },
                        onToggleImportant = { onToggleImportant(message) },
                        onForward = { onForwardMessage(message) },
                    )
                }
                isVideo -> {
                    VideoBubble(
                        message = message,
                        isOutgoing = isOutgoing,
                        onClick = onVideoClick,
                        onToggleImportant = { onToggleImportant(message) },
                        onDelete = { onDeleteMessage(message) },
                        onForward = { onForwardMessage(message) },
                        onRecall = if (isOutgoing) {
                            { onRecallMessage(message) }
                        } else {
                            null
                        },
                    )
                }
                isImage -> {
                    ImageBubble(
                        message = message,
                        isOutgoing = isOutgoing,
                        onClick = onImageClick,
                        onToggleImportant = { onToggleImportant(message) },
                        onDelete = { onDeleteMessage(message) },
                        onForward = { onForwardMessage(message) },
                        onRecall = if (isOutgoing) {
                            { onRecallMessage(message) }
                        } else {
                            null
                        },
                    )
                }
                else -> {
                    FileBubble(
                        message = message,
                        isOutgoing = isOutgoing,
                        onClick = { onFileClick(message) },
                        onToggleImportant = { onToggleImportant(message) },
                        onDelete = { onDeleteMessage(message) },
                        onForward = { onForwardMessage(message) },
                        onRecall = if (isOutgoing) {
                            { onRecallMessage(message) }
                        } else {
                            null
                        },
                        onRetry = { onRetrySend(message) },
                        onSetPaused = { paused -> onSetTransferPaused(message, paused) },
                        onCancel = { onCancelTransfer(message) },
                    )
                }
            }

            if (isOutgoing && message.messageType == MessageType.TEXT.name &&
                (message.transferStatus == TransferStatus.SENDING.name || message.transferStatus == TransferStatus.FAILED.name)
            ) {
                Text(
                    text = if (message.transferStatus == TransferStatus.FAILED.name) AppStrings.get(R.string.status_send_failed) else AppStrings.get(R.string.status_sending),
                    style = MiuixTheme.textStyles.footnote2.copy(fontSize = 12.sp, lineHeight = 16.sp),
                    color = if (message.transferStatus == TransferStatus.FAILED.name) {
                        DangerRed
                    } else {
                        MiuixTheme.colorScheme.onSurfaceVariantSummary
                    },
                    modifier = Modifier.padding(top = 4.dp, end = 4.dp),
                )
            }
        }

        if (isOutgoing) {
            Spacer(Modifier.width(8.dp))
            QqAvatar(
                nickname = ownNickname.ifBlank { AppStrings.get(R.string.label_me) },
                platform = "android",
                isOnline = true,
                size = avatarSize,
                showStatusDot = false,
                isSelf = true,
            )
        }
    }
}

/** 远程设备向本机迁入文件时的独立统计卡片，同一次远程访问内只更新这一条消息 */
@Composable
internal fun RemoteImportBubble(
    message: MessageEntity,
    isOutgoing: Boolean = false,
) {
    Surface(
        shape = HigShapes.large,
        color = messageBubbleColor(isOutgoing, message.isImportant),
        shadowElevation = 0.dp,
        border = androidx.compose.foundation.BorderStroke(0.5.dp, BorderColor),
        modifier = Modifier.widthIn(max = 280.dp),
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(
                imageVector = Icons.Outlined.FolderOpen,
                contentDescription = null,
                tint = MiuixTheme.colorScheme.primary,
                modifier = Modifier.size(18.dp),
            )
            Spacer(Modifier.width(8.dp))
            Text(
                text = message.textContent,
                style = MiuixTheme.textStyles.body2,
                color = messageTextColor(isOutgoing, message.isImportant),
            )
        }
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun TextBubble(
    message: MessageEntity,
    isOutgoing: Boolean,
    onRecall: () -> Unit,
    onDelete: () -> Unit,
    onToggleImportant: () -> Unit,
    onForward: () -> Unit,
) {
    val context = LocalContext.current
    val linkColor = if (isOutgoing) Color.White else MiuixTheme.colorScheme.primary
    val videoLinks = remember(message.textContent, isOutgoing) {
        if (isOutgoing) {
            emptyList()
        } else {
            findLinks(message.textContent).filter(::isVideoLinkUrl).distinct()
        }
    }

    // 只有拿到标题或封面资源的视频链接才转成媒体卡片；没有资源的链接保留为普通文本。
    // null 表示尚未加载完成，此时先按全部视频链接占位（卡片显示加载态）。
    var videoPreviews by remember(message.messageId) {
        mutableStateOf<Map<String, LinkPreview>?>(null)
    }
    LaunchedEffect(message.textContent, isOutgoing) {
        if (isOutgoing || videoLinks.isEmpty()) {
            videoPreviews = emptyMap()
            return@LaunchedEffect
        }
        val loaded = mutableMapOf<String, LinkPreview>()
        videoLinks.forEach { link ->
            val preview = LinkPreviewRepository.load(context.applicationContext, link)
            if (preview != null && (preview.title.isNotBlank() || !preview.coverUrl.isNullOrBlank())) {
                loaded[link] = preview
            }
        }
        videoPreviews = loaded
    }

    val mediaLinks = remember(videoLinks, videoPreviews) {
        videoPreviews?.let { previews -> videoLinks.filter { it in previews } } ?: videoLinks
    }
    val visibleText = remember(message.textContent, mediaLinks) {
        mediaLinks.fold(message.textContent) { text, link -> removeLinkFromText(text, link) }
    }
    val linkedText = remember(visibleText, linkColor) {
        buildLinkedText(visibleText, linkColor)
    }
    val previewLink = remember(visibleText) { firstPreviewLink(visibleText) }
    val mediaOnly = mediaLinks.isNotEmpty() && visibleText.isBlank()
    val standaloneMediaCard = mediaOnly && !message.isImportant
    var menuExpanded by remember { mutableStateOf(false) }
    var menuOffset by remember { mutableStateOf(DpOffset.Zero) }
    var textExpanded by rememberSaveable(message.messageId) { mutableStateOf(false) }
    var textOverflows by remember(message.messageId) { mutableStateOf(false) }
    val density = LocalDensity.current
    val shape = HigShapes.large
    Box {
        Surface(
            shape = shape,
            color = if (standaloneMediaCard && !message.isImportant) {
                Color.Transparent
            } else {
                messageBubbleColor(isOutgoing, message.isImportant)
            },
            shadowElevation = 0.dp,
            border = if (standaloneMediaCard) {
                null
            } else {
                androidx.compose.foundation.BorderStroke(0.5.dp, BorderColor)
            },
            modifier = Modifier
                .pressPosition { menuOffset = with(density) { toMenuOffset(it) } }
                .combinedClickable(
                    onClick = {},
                    onLongClick = { menuExpanded = true },
                )
                .secondaryClick {
                    menuOffset = with(density) { toMenuOffset(it) }
                    menuExpanded = true
                },
        ) {
            Column(
                modifier = if (standaloneMediaCard) {
                    Modifier
                } else {
                    Modifier.padding(horizontal = 14.dp, vertical = 10.dp)
                },
            ) {
                if (!mediaOnly) {
                    Text(
                        text = linkedText,
                        color = messageTextColor(isOutgoing, message.isImportant),
                        style = MiuixTheme.textStyles.body1,
                        maxLines = if (textExpanded) Int.MAX_VALUE else CollapsedTextMaxLines,
                        overflow = TextOverflow.Ellipsis,
                        onTextLayout = { result ->
                            if (!textExpanded) textOverflows = result.hasVisualOverflow
                        },
                    )
                }
                if (!mediaOnly && !textExpanded && textOverflows) {
                    Text(
                        text = AppStrings.get(R.string.action_show_more),
                        style = MiuixTheme.textStyles.body1,
                        color = linkColor,
                        modifier = Modifier
                            .padding(top = 4.dp)
                            .clip(HigShapes.small)
                            .clickable { textExpanded = true }
                            .padding(vertical = 2.dp, horizontal = 2.dp),
                    )
                }
                mediaLinks.forEach { link ->
                    LinkPreviewCard(
                        link = link,
                        media = true,
                        standalone = mediaOnly,
                        loadedPreview = videoPreviews?.get(link),
                        onLongPress = { menuExpanded = true },
                        onPressPosition = { menuOffset = with(density) { toMenuOffset(it) } },
                        onSecondaryClick = { pos ->
                            menuOffset = with(density) { toMenuOffset(pos) }
                            menuExpanded = true
                        },
                    )
                }
                if (previewLink != null) {
                    LinkPreviewCard(
                        link = previewLink,
                        onLongPress = { menuExpanded = true },
                        onPressPosition = { menuOffset = with(density) { toMenuOffset(it) } },
                        onSecondaryClick = { pos ->
                            menuOffset = with(density) { toMenuOffset(pos) }
                            menuExpanded = true
                        },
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
            onRecall = if (isOutgoing) onRecall else null,
        )
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun LinkPreviewCard(
    link: String,
    media: Boolean = false,
    standalone: Boolean = false,
    loadedPreview: LinkPreview? = null,
    onLongPress: () -> Unit,
    onPressPosition: (Offset) -> Unit,
    onSecondaryClick: (Offset) -> Unit,
) {
    val context = LocalContext.current
    val uriHandler = LocalUriHandler.current
    var preview by remember(link) { mutableStateOf<LinkPreview?>(null) }
    var loading by remember(link) { mutableStateOf(loadedPreview == null) }
    LaunchedEffect(link) {
        if (loadedPreview != null) return@LaunchedEffect
        loading = true
        preview = LinkPreviewRepository.load(context.applicationContext, link)
        loading = false
    }
    val data = loadedPreview ?: preview
    if (data == null) return
    val host = remember(link) {
        runCatching { java.net.URI(normalizeLink(link)).host.orEmpty() }.getOrDefault("")
    }
    val siteName = data?.siteName.orEmpty()
    val title = data?.title?.takeIf { it.isNotBlank() } ?: siteName.ifBlank { host }
    val titleColor = MiuixTheme.colorScheme.onSurface
    val subColor = MiuixTheme.colorScheme.onSurfaceVariantSummary
    val containerColor = MiuixTheme.colorScheme.surfaceVariant.copy(alpha = 0.55f)
    Row(
        modifier = Modifier
            .padding(top = if (standalone) 0.dp else 8.dp)
            .then(
                if (standalone) {
                    Modifier.width(ChatFileCardWidth)
                } else {
                    Modifier.fillMaxWidth()
                },
            )
            .clip(HigShapes.medium)
            .background(containerColor)
            .pressPosition(onPressPosition)
            .combinedClickable(
                onClick = {
                    if (!loading) {
                        runCatching { uriHandler.openUri(data?.url ?: normalizeLink(link)) }
                    }
                },
                onLongClick = onLongPress,
            )
            .secondaryClick(onSecondaryClick)
            .padding(6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(
            modifier = Modifier
                .size(width = 84.dp, height = 56.dp)
                .clip(HigShapes.small)
                .background(subColor.copy(alpha = 0.12f)),
            contentAlignment = Alignment.Center,
        ) {
            val coverUrl = data?.coverUrl
            when {
                loading -> CircularProgressIndicator(
                    modifier = Modifier.size(22.dp),
                    strokeWidth = 2.dp,
                    size = 22.dp,
                )

                coverUrl != null -> AsyncImage(
                    model = ImageRequest.Builder(context)
                        .data(coverUrl)
                        .apply {
                            data.coverReferer?.let {
                                headers(Headers.Builder().set("Referer", it).build())
                            }
                        }
                        .crossfade(true)
                        .build(),
                    contentDescription = null,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.fillMaxSize(),
                )

                else -> Icon(
                    imageVector = if (media) Icons.Outlined.Videocam else Icons.Outlined.Link,
                    contentDescription = null,
                    tint = subColor,
                    modifier = Modifier.size(22.dp),
                )
            }
        }
        Spacer(Modifier.width(8.dp))
        Column(modifier = Modifier.weight(1f)) {
            Text(
                text = title,
                style = MiuixTheme.textStyles.footnote1.copy(fontSize = 14.sp, lineHeight = 19.sp),
                color = titleColor,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
            if (!data?.title.isNullOrBlank() && siteName.isNotBlank()) {
                Spacer(Modifier.height(2.dp))
                Text(
                    text = siteName,
                    style = MiuixTheme.textStyles.footnote2.copy(fontSize = 12.sp, lineHeight = 16.sp),
                    color = subColor,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun ImageBubble(
    message: MessageEntity,
    isOutgoing: Boolean,
    onClick: (Any) -> Unit,
    onToggleImportant: () -> Unit,
    onDelete: () -> Unit,
    onForward: () -> Unit,
    onRecall: (() -> Unit)? = null,
) {
    val model: Any? = remember(message.localPath) { messageLocalModel(message) }
    val canPreview = canPreviewMedia(message, isOutgoing, model)
    val inProgress = message.transferStatus == TransferStatus.SENDING.name ||
        message.transferStatus == TransferStatus.RECEIVING.name
    val failed = message.transferStatus == TransferStatus.FAILED.name
    val progress = transferProgress(message)

    var menuExpanded by remember { mutableStateOf(false) }
    var menuOffset by remember { mutableStateOf(DpOffset.Zero) }
    val density = LocalDensity.current
    var aspectRatio by remember(model) { mutableStateOf<Float?>(null) }
    val displaySize = aspectRatio?.let { ratio ->
        if (ratio >= ChatImageMaxWidth.value / ChatImageMaxHeight.value) {
            androidx.compose.ui.unit.DpSize(ChatImageMaxWidth, ChatImageMaxWidth / ratio)
        } else {
            androidx.compose.ui.unit.DpSize(ChatImageMaxHeight * ratio, ChatImageMaxHeight)
        }
    } ?: ChatImagePlaceholderSize

    Box {
        Column {
            Box(
                modifier = Modifier
                    .width(displaySize.width)
                    .height(displaySize.height)
                    .clip(HigShapes.large)
                    .background(
                        if (canPreview) {
                            Color.Transparent
                        } else {
                            messageBubbleColor(isOutgoing, message.isImportant)
                        },
                    )
                    .border(0.5.dp, BorderColor, HigShapes.large)
                    .pressPosition { menuOffset = with(density) { toMenuOffset(it) } }
                    .combinedClickable(
                        onClick = { if (canPreview) model?.let(onClick) },
                        onLongClick = { menuExpanded = true },
                    )
                    .secondaryClick {
                        menuOffset = with(density) { toMenuOffset(it) }
                        menuExpanded = true
                    },
                contentAlignment = Alignment.Center,
            ) {
                if (canPreview) {
                    AsyncImage(
                        model = model,
                        contentDescription = message.fileName,
                        modifier = Modifier.fillMaxSize(),
                        contentScale = ContentScale.Fit,
                        onSuccess = { state ->
                            val intrinsic = state.painter.intrinsicSize
                            if (intrinsic.width > 0f && intrinsic.height > 0f) {
                                aspectRatio = intrinsic.width / intrinsic.height
                            }
                        },
                    )
                } else {
                    Icon(
                        imageVector = Icons.Outlined.PhotoLibrary,
                        contentDescription = null,
                        tint = if (isOutgoing) {
                            Color.White.copy(alpha = 0.85f)
                        } else {
                            MiuixTheme.colorScheme.onSurfaceVariantSummary
                        },
                        modifier = Modifier.size(36.dp),
                    )
                }
                if (message.isImportant) {
                    ImportantStarBadge(
                        onClick = onToggleImportant,
                        modifier = Modifier
                            .align(Alignment.TopEnd)
                            .padding(6.dp),
                    )
                }
            }
            if (inProgress || failed) {
                Column(
                    modifier = Modifier
                        .padding(top = 4.dp)
                        .width(displaySize.width)
                        .clip(HigShapes.large)
                        .background(messageBubbleColor(isOutgoing, message.isImportant))
                        .padding(horizontal = 10.dp, vertical = 8.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    TransferStatusRow(message = message, isOutgoing = isOutgoing)
                    if (inProgress) {
                        TransferProgressBar(
                            progress = progress,
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(3.dp)
                                .clip(HigShapes.xsmall),
                        )
                    }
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

@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun ImageGroupRow(
    messages: List<MessageEntity>,
    peer: PeerEntity?,
    ownNickname: String,
    peerAliases: Map<String, String> = emptyMap(),
    onImageClick: (Any, MessageEntity) -> Unit,
    onToggleImportant: (MessageEntity) -> Unit,
    onDelete: (MessageEntity) -> Unit,
    onForward: (MessageEntity) -> Unit,
    onRecallMessage: (MessageEntity) -> Unit,
    onToggleAllImportant: (Boolean) -> Unit,
    onShareAll: () -> Unit,
    onDeleteAll: () -> Unit,
) {
    val isOutgoing = messages.first().direction == MessageDirection.OUTGOING.name
    val alias = peer?.deviceCode?.let { peerAliases[it] }?.takeIf { it.isNotBlank() }
    val frozenName = messages.first().senderName.takeIf { it.isNotBlank() }
    val peerNickname = alias ?: frozenName
        ?: peer?.nickname?.takeIf { it.isNotBlank() }
        ?: AppStrings.get(R.string.label_device)
    val avatarSize = 36.dp
    val shown = remember(messages) { messages.take(ChatImageGridMaxCount) }
    val overflowCount = messages.size - shown.size
    var menuExpanded by remember { mutableStateOf(false) }
    var menuMessage by remember { mutableStateOf<MessageEntity?>(null) }
    var menuOffset by remember { mutableStateOf(DpOffset.Zero) }
    val density = LocalDensity.current

    Box {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = if (isOutgoing) Arrangement.End else Arrangement.Start,
            verticalAlignment = Alignment.Top,
        ) {
            if (!isOutgoing) {
                QqAvatar(
                    nickname = peerNickname,
                    platform = peer?.platform ?: "android",
                    isOnline = peer?.isOnline == true,
                    size = avatarSize,
                    showStatusDot = false,
                )
                Spacer(Modifier.width(8.dp))
            }

            Column(
                horizontalAlignment = if (isOutgoing) Alignment.End else Alignment.Start,
                modifier = Modifier.widthIn(max = 300.dp),
            ) {
                if (!isOutgoing) {
                    Text(
                        text = peerNickname,
                        style = MiuixTheme.textStyles.footnote2.copy(fontSize = 12.5.sp, lineHeight = 17.sp),
                        color = MiuixTheme.colorScheme.onSurface,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.padding(start = 2.dp, bottom = 5.dp),
                    )
                }
                Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
                    shown.chunked(3).forEach { rowItems ->
                        Row(
                            horizontalArrangement = Arrangement.spacedBy(3.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            rowItems.forEach { item ->
                                val isLastCell = item == shown.last() && overflowCount > 0
                                ImageGridCell(
                                    message = item,
                                    isOutgoing = isOutgoing,
                                    overflowCount = if (isLastCell) overflowCount else 0,
                                    onClick = {
                                        val model = messageLocalModel(item)
                                        if (canPreviewMedia(item, isOutgoing, model)) {
                                            model?.let { onImageClick(it, item) }
                                        }
                                    },
                                    onPressPosition = { pos ->
                                        menuMessage = item
                                        menuOffset = with(density) { toMenuOffset(pos) }
                                    },
                                    onLongClick = {
                                        menuMessage = item
                                        menuExpanded = true
                                    },
                                    onSecondaryClick = { pos ->
                                        menuMessage = item
                                        menuOffset = with(density) { toMenuOffset(pos) }
                                        menuExpanded = true
                                    },
                                    onToggleImportant = { onToggleImportant(item) },
                                )
                            }
                        }
                    }
                }
                val allImportant = messages.all { it.isImportant }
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
                )
            }

            if (isOutgoing) {
                Spacer(Modifier.width(8.dp))
                QqAvatar(
                    nickname = ownNickname.ifBlank { AppStrings.get(R.string.label_me) },
                    platform = "android",
                    isOnline = true,
                    size = avatarSize,
                    showStatusDot = false,
                    isSelf = true,
                )
            }
        }
        val activeMessage = menuMessage ?: messages.first()
        MessageActionMenu(
            expanded = menuExpanded,
            message = activeMessage,
            offset = menuOffset,
            onDismiss = {
                menuExpanded = false
                menuMessage = null
            },
            onToggleImportant = { onToggleImportant(activeMessage) },
            onDelete = { onDelete(activeMessage) },
            onForward = { onForward(activeMessage) },
            onRecall = if (isOutgoing) {
                { onRecallMessage(activeMessage) }
            } else {
                null
            },
        )
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun ImageGridCell(
    message: MessageEntity,
    isOutgoing: Boolean,
    overflowCount: Int,
    onClick: () -> Unit,
    onPressPosition: (Offset) -> Unit,
    onLongClick: () -> Unit,
    onSecondaryClick: (Offset) -> Unit,
    onToggleImportant: () -> Unit,
) {
    val model: Any? = remember(message.localPath) { messageLocalModel(message) }
    val canPreview = canPreviewMedia(message, isOutgoing, model)
    Box(
        modifier = Modifier
            .size(ChatImageGridCellSize)
            .clip(HigShapes.medium)
            .background(messageBubbleColor(isOutgoing, message.isImportant))
            .border(0.5.dp, BorderColor, HigShapes.medium)
            .pressPosition(onPressPosition)
            .combinedClickable(onClick = onClick, onLongClick = onLongClick)
            .secondaryClick(onSecondaryClick),
        contentAlignment = Alignment.Center,
    ) {
        if (canPreview) {
            AsyncImage(
                model = model,
                contentDescription = message.fileName,
                modifier = Modifier.fillMaxSize(),
                contentScale = ContentScale.Crop,
            )
        } else {
            Icon(
                imageVector = Icons.Outlined.PhotoLibrary,
                contentDescription = null,
                tint = if (isOutgoing) {
                    Color.White.copy(alpha = 0.85f)
                } else {
                    MiuixTheme.colorScheme.onSurfaceVariantSummary
                },
                modifier = Modifier.size(26.dp),
            )
        }
        if (overflowCount > 0) {
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .background(Color.Black.copy(alpha = 0.5f)),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    text = AppStrings.get(R.string.label_overflow_photos, overflowCount),
                    color = Color.White,
                    style = MiuixTheme.textStyles.body2.copy(fontSize = 18.sp, lineHeight = 22.sp),
                )
            }
        }
        if (message.isImportant) {
            ImportantStarBadge(
                onClick = onToggleImportant,
                modifier = Modifier
                    .align(Alignment.TopEnd)
                    .padding(4.dp),
            )
        }
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun VideoBubble(
    message: MessageEntity,
    isOutgoing: Boolean,
    onClick: (Any) -> Unit,
    onToggleImportant: () -> Unit,
    onDelete: () -> Unit,
    onForward: () -> Unit,
    onRecall: (() -> Unit)? = null,
) {
    val context = LocalContext.current
    val model: Any? = remember(message.localPath) { messageLocalModel(message) }
    val canPreview = canPreviewMedia(message, isOutgoing, model)
    var thumbnail by remember(model) { mutableStateOf<Bitmap?>(null) }
    var durationMs by remember(model) { mutableStateOf(0L) }
    var menuExpanded by remember { mutableStateOf(false) }
    var menuOffset by remember { mutableStateOf(DpOffset.Zero) }
    val density = LocalDensity.current
    val inProgress = message.transferStatus == TransferStatus.SENDING.name ||
        message.transferStatus == TransferStatus.RECEIVING.name
    val failed = message.transferStatus == TransferStatus.FAILED.name
    val progress = transferProgress(message)

    LaunchedEffect(model, canPreview) {
        thumbnail = null
        durationMs = 0L
        if (!canPreview || model == null) return@LaunchedEffect
        val loaded = withContext(Dispatchers.IO) {
            val retriever = MediaMetadataRetriever()
            try {
                when (model) {
                    is Uri -> retriever.setDataSource(context, model)
                    is File -> retriever.setDataSource(model.absolutePath)
                }
                val frame = retriever.getFrameAtTime(0L, MediaMetadataRetriever.OPTION_CLOSEST_SYNC)
                val duration = retriever
                    .extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)
                    ?.toLongOrNull() ?: 0L
                frame to duration
            } catch (_: Exception) {
                null
            } finally {
                retriever.release()
            }
        }
        thumbnail = loaded?.first
        durationMs = loaded?.second ?: 0L
    }

    Box {
        Column {
            Box(
                modifier = Modifier
                    .width(ChatVideoBubbleWidth)
                    .height(ChatVideoBubbleHeight)
                    .clip(HigShapes.large)
                    .background(messageBubbleColor(isOutgoing, message.isImportant))
                    .border(0.5.dp, BorderColor, HigShapes.large)
                    .pressPosition { menuOffset = with(density) { toMenuOffset(it) } }
                    .combinedClickable(
                        onClick = { if (canPreview) model?.let(onClick) },
                        onLongClick = { menuExpanded = true },
                    )
                    .secondaryClick {
                        menuOffset = with(density) { toMenuOffset(it) }
                        menuExpanded = true
                    }
                    .testTag("video_bubble_${message.messageId}"),
                contentAlignment = Alignment.Center,
            ) {
                thumbnail?.let { bitmap ->
                    Image(
                        bitmap = bitmap.asImageBitmap(),
                        contentDescription = message.fileName,
                        modifier = Modifier.fillMaxSize(),
                        contentScale = ContentScale.Crop,
                    )
                }
                if (thumbnail == null) {
                    Icon(
                        imageVector = Icons.Outlined.Videocam,
                        contentDescription = null,
                        tint = if (isOutgoing) {
                            Color.White.copy(alpha = 0.85f)
                        } else {
                            MiuixTheme.colorScheme.onSurfaceVariantSummary
                        },
                        modifier = Modifier.size(40.dp),
                    )
                }
                if (durationMs > 0L) {
                    Box(
                        modifier = Modifier
                            .align(Alignment.BottomStart)
                            .padding(8.dp)
                            .clip(HigShapes.xsmall)
                            .background(Color.Black.copy(alpha = 0.42f))
                            .padding(horizontal = 6.dp, vertical = 2.dp),
                    ) {
                        Text(
                            text = formatVideoDuration(durationMs),
                            style = MiuixTheme.textStyles.footnote2.copy(fontSize = 11.5.sp, lineHeight = 15.sp),
                            color = Color.White,
                        )
                    }
                }
                if (message.isImportant) {
                    ImportantStarBadge(
                        onClick = onToggleImportant,
                        modifier = Modifier
                            .align(Alignment.TopEnd)
                            .padding(8.dp),
                    )
                }
            }
            if (inProgress || failed) {
                Column(
                    modifier = Modifier
                        .padding(top = 4.dp)
                        .width(ChatVideoBubbleWidth)
                        .clip(HigShapes.large)
                        .background(messageBubbleColor(isOutgoing, message.isImportant))
                        .padding(horizontal = 10.dp, vertical = 8.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    TransferStatusRow(message = message, isOutgoing = isOutgoing)
                    if (inProgress) {
                        TransferProgressBar(
                            progress = progress,
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(3.dp)
                                .clip(HigShapes.xsmall),
                        )
                    }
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

@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun FileBubble(
    message: MessageEntity,
    isOutgoing: Boolean,
    onClick: () -> Unit,
    onToggleImportant: () -> Unit,
    onDelete: () -> Unit,
    onForward: () -> Unit,
    onRecall: (() -> Unit)? = null,
    onRetry: () -> Unit,
    onSetPaused: (Boolean) -> Unit,
    onCancel: () -> Unit,
) {
    val completed = message.transferStatus == TransferStatus.COMPLETED.name
    val paused = message.transferStatus == TransferStatus.PAUSED.name
    val failed = message.transferStatus == TransferStatus.FAILED.name
    val cancelled = message.transferStatus == TransferStatus.CANCELLED.name
    val inProgress = message.transferStatus == TransferStatus.SENDING.name ||
        message.transferStatus == TransferStatus.RECEIVING.name
    val progress = transferProgress(message)
    val context = LocalContext.current
    var showCancelConfirm by remember { mutableStateOf(false) }
    var menuExpanded by remember { mutableStateOf(false) }
    var menuOffset by remember { mutableStateOf(DpOffset.Zero) }
    val density = LocalDensity.current

    Box {
        Surface(
            shape = HigShapes.large,
            color = messageBubbleColor(isOutgoing, message.isImportant),
            shadowElevation = 0.dp,
            border = androidx.compose.foundation.BorderStroke(0.5.dp, BorderColor),
            modifier = Modifier
                .width(ChatFileCardWidth)
                .clip(HigShapes.large)
                .pressPosition { menuOffset = with(density) { toMenuOffset(it) } }
                .combinedClickable(
                    onClick = { if (completed) onClick() },
                    onLongClick = { menuExpanded = true },
                )
                .secondaryClick {
                    menuOffset = with(density) { toMenuOffset(it) }
                    menuExpanded = true
                }
                .testTag("file_bubble_${message.messageId}"),
        ) {
            Column(
                modifier = Modifier.padding(12.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    val kind = remember(message.mimeType, message.fileName) {
                        fileKindOf(message.mimeType, message.fileName)
                    }
                    val sizeText = FileHelper.formatFileSize(message.fileSizeBytes)
                    val chunkTag = if (message.chunkCount > 1) AppStrings.get(R.string.label_chunk_suffix, message.chunkCount) else ""
                    val metaText = if (completed) {
                        "$sizeText$chunkTag / " + AppStrings.get(
                            if (isOutgoing) R.string.status_sent else R.string.status_received,
                        )
                    } else {
                        "$sizeText$chunkTag"
                    }
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = message.fileName.ifBlank { AppStrings.get(R.string.label_unknown_file) },
                            style = MiuixTheme.textStyles.headline2,
                            color = messageTextColor(isOutgoing, message.isImportant),
                            maxLines = 2,
                            overflow = TextOverflow.Ellipsis,
                        )
                        Spacer(Modifier.height(3.dp))
                        Text(
                            text = metaText,
                            style = MiuixTheme.textStyles.footnote2.copy(fontSize = 12.sp, lineHeight = 16.sp),
                            color = if (isOutgoing) {
                                Color.White.copy(alpha = 0.8f)
                            } else {
                                MiuixTheme.colorScheme.onSurfaceVariantSummary
                            },
                        )
                    }
                    Spacer(Modifier.width(10.dp))
                    Box(
                        modifier = Modifier
                            .size(42.dp)
                            .clip(HigShapes.small)
                            .background(ChatFileCardColor)
                            .border(0.5.dp, BorderColor, HigShapes.small),
                        contentAlignment = Alignment.Center,
                    ) {
                        Icon(
                            imageVector = fileKindIcon(kind),
                            contentDescription = null,
                            tint = fileKindColor(kind),
                            modifier = Modifier.size(20.dp),
                        )
                    }
                }

                if (inProgress) {
                    TransferProgressBar(
                        progress = progress,
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(4.dp)
                            .clip(HigShapes.xsmall),
                    )
                }

                if (!completed) {
                    TransferStatusRow(
                        message = message,
                        isOutgoing = isOutgoing,
                        compactReceiving = true,
                        trailingStatus = if (inProgress) {
                            rememberTransferSpeedText(message)
                        } else {
                            null
                        },
                    )
                }

                // 已完成文件保持卡片整洁，操作走长按菜单；传输中才展示操作按钮
                if (!completed) {
                    val actions = buildList {
                        when {
                            inProgress -> {
                                add(ChatIconAction(Icons.Outlined.Pause, AppStrings.get(R.string.action_pause), { onSetPaused(true) }))
                                add(ChatIconAction(Icons.Filled.Stop, AppStrings.get(R.string.action_cancel), { showCancelConfirm = true }, true))
                            }

                            paused -> {
                                add(ChatIconAction(Icons.Outlined.PlayArrow, AppStrings.get(R.string.action_resume), {
                                    if (isOutgoing) onRetry() else onSetPaused(false)
                                }))
                                add(ChatIconAction(Icons.Filled.Stop, AppStrings.get(R.string.action_cancel), { showCancelConfirm = true }, true))
                            }

                            failed && isOutgoing -> add(ChatIconAction(Icons.AutoMirrored.Outlined.RotateRight, AppStrings.get(R.string.action_retry), onRetry))
                        }
                        if (!cancelled) {
                            add(
                                ChatIconAction(
                                    icon = if (message.isImportant) Icons.Outlined.Bookmark else Icons.Outlined.BookmarkBorder,
                                    label = AppStrings.get(if (message.isImportant) R.string.action_unmark_important else R.string.label_important),
                                    onClick = onToggleImportant,
                                ),
                            )
                            add(ChatIconAction(Icons.Outlined.IosShare, AppStrings.get(R.string.action_share), { shareMessage(context, message) }))
                        }
                        add(ChatIconAction(Icons.Outlined.DeleteOutline, AppStrings.get(R.string.action_delete), onDelete, true))
                    }
                    MessageActionButtonRow(actions = actions)
                }
            }
        }
        if (showCancelConfirm) {
            CancelTransferDialog(
                isOutgoing = isOutgoing,
                onDismiss = { showCancelConfirm = false },
                onConfirm = {
                    showCancelConfirm = false
                    onCancel()
                },
            )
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

@Composable
private fun ImportantStarBadge(
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Box(
        modifier = modifier
            .size(28.dp)
            .clip(CircleShape)
            .background(Color.Black.copy(alpha = 0.35f))
            .clickable(onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        Icon(
            imageVector = Icons.Filled.Star,
            contentDescription = AppStrings.get(R.string.action_unmark_important),
            tint = Color(0xFFFFCC00),
            modifier = Modifier.size(16.dp),
        )
    }
}

private fun formatVideoDuration(durationMs: Long): String {
    val totalSeconds = (durationMs / 1000).coerceAtLeast(0)
    return String.format(Locale.getDefault(), "%02d:%02d", totalSeconds / 60, totalSeconds % 60)
}
