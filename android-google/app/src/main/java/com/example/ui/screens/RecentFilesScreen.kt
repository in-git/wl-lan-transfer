package com.example.ui.screens

import top.yukonga.miuix.kmp.theme.MiuixTheme

import com.example.R

import com.example.AppStrings

import android.Manifest
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.widget.MediaController
import android.widget.Toast
import android.widget.VideoView
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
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
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.automirrored.outlined.InsertDriveFile
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Folder
import androidx.compose.material.icons.outlined.Bookmark
import androidx.compose.material.icons.outlined.BookmarkBorder
import androidx.compose.material.icons.outlined.ContentCopy
import androidx.compose.material.icons.outlined.DeleteOutline
import androidx.compose.material.icons.outlined.Description
import androidx.compose.material.icons.outlined.FileDownload
import androidx.compose.material.icons.outlined.FolderOpen
import androidx.compose.material.icons.outlined.Image
import androidx.compose.material.icons.outlined.IosShare
import androidx.compose.material.icons.outlined.KeyboardArrowRight
import androidx.compose.material.icons.outlined.OpenInNew
import androidx.compose.material.icons.outlined.SaveAlt
import androidx.compose.material.icons.outlined.Videocam
import top.yukonga.miuix.kmp.basic.HorizontalDivider
import top.yukonga.miuix.kmp.basic.Icon
import top.yukonga.miuix.kmp.basic.IconButton
import top.yukonga.miuix.kmp.basic.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.DpOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import coil.compose.AsyncImage
import com.example.data.local.MessageEntity
import com.example.data.model.TransferStatus
import com.example.ui.LanViewModel
import com.example.ui.chat.copyMessageToClipboard
import com.example.ui.chat.pressPosition
import com.example.ui.chat.secondaryClick
import com.example.ui.chat.shareMessage
import com.example.ui.chat.toMenuOffset
import com.example.ui.components.HigContextMenu
import com.example.ui.components.HigContextMenuItem
import com.example.ui.components.HigTabBar
import com.example.ui.components.ImageGalleryPreviewDialog
import com.example.ui.components.fileKindColor
import com.example.ui.components.fileKindIcon
import com.example.ui.components.fileKindOf
import com.example.ui.components.hig.HigEmptyState
import com.example.ui.components.hig.HigIconButton
import com.example.ui.theme.BorderColor
import com.example.ui.theme.DangerRed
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
fun RecentFilesScreen(
    viewModel: LanViewModel,
) {
    val context = LocalContext.current
    val recentFiles by viewModel.recentFiles.collectAsStateWithLifecycle()
    val timeFormat = remember { SimpleDateFormat("yyyy/MM/dd HH:mm", Locale.getDefault()) }
    var selectedCategory by rememberSaveable { mutableStateOf(FileCategory.ALL) }
    var previewImageIndex by remember { mutableStateOf(-1) }
    var previewVideo by remember { mutableStateOf<Uri?>(null) }
    val scope = rememberCoroutineScope()

    val saveImageToGallery: (MessageEntity) -> Unit = { message ->
        scope.launch {
            val saved = withContext(Dispatchers.IO) {
                FileHelper.saveImageToGallery(context, message.localPath, message.fileName)
            }
            Toast.makeText(
                context,
                if (saved) AppStrings.get(R.string.status_saved_to_gallery) else AppStrings.get(R.string.status_save_failed),
                Toast.LENGTH_SHORT,
            ).show()
        }
    }
    val downloadImage: (MessageEntity) -> Unit = { message ->
        scope.launch {
            val saved = withContext(Dispatchers.IO) {
                FileHelper.saveFileToDownloads(context, message.localPath, message.fileName)
            }
            Toast.makeText(
                context,
                if (saved) AppStrings.get(R.string.status_saved_to_downloads) else AppStrings.get(R.string.status_save_failed),
                Toast.LENGTH_SHORT,
            ).show()
        }
    }
    var pendingGallerySave by remember { mutableStateOf<MessageEntity?>(null) }
    val writeStoragePermissionLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestPermission(),
    ) { granted ->
        val message = pendingGallerySave
        pendingGallerySave = null
        if (granted && message != null) {
            saveImageToGallery(message)
        } else if (!granted) {
            Toast.makeText(context, AppStrings.get(R.string.error_need_storage_permission), Toast.LENGTH_SHORT).show()
        }
    }
    val requestSaveImage: (MessageEntity) -> Unit = { message ->
        val needPermission = Build.VERSION.SDK_INT <= Build.VERSION_CODES.P &&
            ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.WRITE_EXTERNAL_STORAGE,
            ) != PackageManager.PERMISSION_GRANTED
        if (needPermission) {
            pendingGallerySave = message
            writeStoragePermissionLauncher.launch(Manifest.permission.WRITE_EXTERNAL_STORAGE)
        } else {
            saveImageToGallery(message)
        }
    }

    val categoryCounts = remember(recentFiles) {
        recentFiles.groupingBy {
            FileHelper.fileCategory(it.messageType, it.mimeType, it.fileName)
        }.eachCount()
    }
    val visibleFiles = remember(recentFiles, selectedCategory) {
        if (selectedCategory == FileCategory.ALL) {
            recentFiles
        } else {
            recentFiles.filter {
                FileHelper.fileCategory(it.messageType, it.mimeType, it.fileName) == selectedCategory
            }
        }
    }
    // 当前列表中的全部图片，预览时支持左右滑动切换
    val previewImages = remember(visibleFiles) {
        visibleFiles.filter {
            FileHelper.fileCategory(it.messageType, it.mimeType, it.fileName) == FileCategory.IMAGE
        }.mapNotNull { message ->
            FileHelper.localFileUri(context, message.localPath)?.let { message to it }
        }
    }

    // 同一批次的多个文件聚合为一条记录，分页按聚合后的条目计数
    val entries = remember(visibleFiles) { buildRecentEntries(visibleFiles) }
    var visibleCount by rememberSaveable { mutableStateOf(RecentPageSize) }
    val pagedEntries = remember(entries, visibleCount) { entries.take(visibleCount) }
    val listState = rememberLazyListState()
    var openedBatchKey by rememberSaveable { mutableStateOf<String?>(null) }
    val openedBatch = entries.firstOrNull { it.key == openedBatchKey } as? RecentEntry.Batch

    val openRecentFile: (MessageEntity) -> Unit = { message ->
        val category = FileHelper.fileCategory(message.messageType, message.mimeType, message.fileName)
        when (category) {
            FileCategory.IMAGE, FileCategory.VIDEO -> {
                val uri = FileHelper.localFileUri(context, message.localPath)
                if (uri == null) {
                    Toast.makeText(context, AppStrings.get(R.string.status_file_unavailable_moved), Toast.LENGTH_SHORT).show()
                } else if (category == FileCategory.IMAGE) {
                    val index = previewImages.indexOfFirst { it.first.messageId == message.messageId }
                    if (index >= 0) previewImageIndex = index
                } else {
                    previewVideo = uri
                }
            }

            else -> {
                val opened = FileHelper.openLocalFile(
                    context = context,
                    filePath = message.localPath,
                    mimeType = message.mimeType,
                )
                if (!opened) {
                    Toast.makeText(context, AppStrings.get(R.string.status_cannot_preview), Toast.LENGTH_SHORT).show()
                }
            }
        }
    }

    LaunchedEffect(selectedCategory) {
        listState.scrollToItem(0)
    }

    // 触底自动加载下一页
    LaunchedEffect(listState, entries.size) {
        snapshotFlow {
            val layout = listState.layoutInfo
            (layout.visibleItemsInfo.lastOrNull()?.index ?: -1) to layout.totalItemsCount
        }.collect { (lastVisible, loaded) ->
            if (loaded > 0 && lastVisible >= loaded - 2 && loaded < entries.size) {
                visibleCount = minOf(loaded + RecentPageSize, entries.size)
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
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(start = 24.dp, end = 20.dp, top = 14.dp, bottom = 12.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    text = AppStrings.get(R.string.label_recent),
                    style = MiuixTheme.textStyles.title3.copy(
                        fontSize = 30.sp,
                        fontWeight = FontWeight.Bold,
                    ),
                    color = MiuixTheme.colorScheme.onBackground,
                    modifier = Modifier.weight(1f),
                )
                if (recentFiles.isNotEmpty()) {
                    Text(
                        text = AppStrings.get(R.string.label_item_count, recentFiles.size),
                        style = MiuixTheme.textStyles.footnote1,
                        color = MiuixTheme.colorScheme.onSurfaceVariantSummary,
                    )
                }
            }
            Column(
                modifier = Modifier
                    .weight(1f)
                    .fillMaxWidth()
                    .padding(start = 20.dp, end = 20.dp, bottom = 12.dp),
            ) {
                val categories = remember { FileCategory.values().toList() }
                HigTabBar(
                    tabs = categories.map { category ->
                        val count = if (category == FileCategory.ALL) {
                            recentFiles.size
                        } else {
                            categoryCounts[category] ?: 0
                        }
                        "${category.label} $count"
                    },
                    selectedIndex = categories.indexOf(selectedCategory),
                    onSelect = { index ->
                        selectedCategory = categories[index]
                        visibleCount = RecentPageSize
                    },
                    evenlyDistributed = false,
                    contentPadding = PaddingValues(vertical = 4.dp),
                    tabTestTag = { index -> "recent_filter_${categories[index].name}" },
                )
                Spacer(Modifier.height(12.dp))

                if (visibleFiles.isEmpty()) {
                    Box(
                        modifier = Modifier
                            .weight(1f)
                            .fillMaxWidth(),
                        contentAlignment = Alignment.Center,
                    ) {
                        HigEmptyState(
                            icon = Icons.Outlined.FolderOpen,
                            title = if (recentFiles.isEmpty()) AppStrings.get(R.string.empty_no_recent_files) else AppStrings.get(R.string.empty_no_category_files),
                            description = AppStrings.get(R.string.empty_no_file_history),
                        )
                    }
                } else {
                    LazyColumn(
                        state = listState,
                        modifier = Modifier
                            .weight(1f)
                            .fillMaxWidth(),
                        contentPadding = PaddingValues(top = 2.dp, bottom = 28.dp),
                        verticalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        itemsIndexed(pagedEntries, key = { _, entry -> entry.key }) { _, entry ->
                            when (entry) {
                                is RecentEntry.Single -> {
                                    val message = entry.message
                                    val category = FileHelper.fileCategory(
                                        message.messageType,
                                        message.mimeType,
                                        message.fileName,
                                    )
                                    RecentFileRow(
                                        message = message,
                                        timeText = timeFormat.format(Date(message.timestamp)),
                                        onClick = { openRecentFile(message) },
                                        onShare = { shareMessage(context, message) },
                                        onSaveToDownloads = { downloadImage(message) },
                                        onSaveToGallery = if (category == FileCategory.IMAGE) {
                                            { requestSaveImage(message) }
                                        } else {
                                            null
                                        },
                                        onDelete = { viewModel.deleteMessage(message) },
                                        onToggleImportant = { viewModel.toggleMessageImportant(message) },
                                    )
                                }

                                is RecentEntry.Batch -> RecentBatchRow(
                                    batch = entry,
                                    timeText = timeFormat.format(Date(entry.latestTimestamp)),
                                    onClick = { openedBatchKey = entry.key },
                                )
                            }
                        }
                    }
                }
            }
        }
    }

    if (previewImageIndex >= 0 && previewImages.isNotEmpty()) {
        ImageGalleryPreviewDialog(
            models = previewImages.map { it.second },
            initialIndex = previewImageIndex.coerceIn(0, previewImages.lastIndex),
            onDismiss = { previewImageIndex = -1 },
            onDownload = { downloadImage(previewImages[it].first) },
            onSaveToGallery = { requestSaveImage(previewImages[it].first) },
            onShare = { shareMessage(context, previewImages[it].first) },
        )
    }
    previewVideo?.let { uri ->
        RecentVideoPreviewDialog(uri = uri, onDismiss = { previewVideo = null })
    }
    openedBatch?.let { batch ->
        RecentBatchDialog(
            batch = batch,
            onDismiss = { openedBatchKey = null },
            onFileClick = openRecentFile,
        )
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun RecentFileRow(
    message: MessageEntity,
    timeText: String,
    onClick: () -> Unit,
    onShare: () -> Unit,
    onSaveToDownloads: () -> Unit,
    onSaveToGallery: (() -> Unit)?,
    onDelete: () -> Unit,
    onToggleImportant: () -> Unit,
) {
    val context = LocalContext.current
    val isIncoming = message.direction == "INCOMING"
    val category = FileHelper.fileCategory(message.messageType, message.mimeType, message.fileName)
    val completed = message.transferStatus == "COMPLETED"
    val statusText = recentStatusText(message)
    var menuExpanded by remember { mutableStateOf(false) }
    var menuOffset by remember { mutableStateOf(DpOffset.Zero) }
    val density = LocalDensity.current

    val menuItems = buildList {
        if (completed) {
            add(HigContextMenuItem(Icons.Outlined.OpenInNew, AppStrings.get(R.string.action_open), onClick = onClick))
        }
        add(HigContextMenuItem(Icons.Outlined.IosShare, AppStrings.get(R.string.action_share), onClick = onShare))
        add(HigContextMenuItem(Icons.Outlined.FileDownload, AppStrings.get(R.string.action_save_to_downloads), onClick = onSaveToDownloads))
        if (onSaveToGallery != null) {
            add(HigContextMenuItem(Icons.Outlined.SaveAlt, AppStrings.get(R.string.action_save_to_gallery), onClick = onSaveToGallery))
        }
        add(
            HigContextMenuItem(
                icon = Icons.Outlined.ContentCopy,
                label = AppStrings.get(R.string.action_copy),
                onClick = { copyMessageToClipboard(context, message) },
            ),
        )
        add(
            HigContextMenuItem(
                icon = if (message.isImportant) Icons.Outlined.Bookmark else Icons.Outlined.BookmarkBorder,
                label = if (message.isImportant) AppStrings.get(R.string.action_unmark_important) else AppStrings.get(R.string.label_important),
                onClick = onToggleImportant,
                accentColor = if (message.isImportant) WarningAmber else null,
            ),
        )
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

    Box {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RecentCardShape)
                .background(MiuixTheme.colorScheme.surface)
                .pressPosition { menuOffset = with(density) { toMenuOffset(it) } }
                .combinedClickable(
                    onClick = onClick,
                    onLongClick = { menuExpanded = true },
                )
                .secondaryClick {
                    menuOffset = with(density) { toMenuOffset(it) }
                    menuExpanded = true
                }
                .padding(horizontal = 14.dp, vertical = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            val imageUri = if (category == FileCategory.IMAGE) {
                FileHelper.localFileUri(context, message.localPath)
            } else {
                null
            }
            if (imageUri != null) {
                AsyncImage(
                    model = imageUri,
                    contentDescription = null,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier
                        .size(42.dp)
                        .clip(RecentIconShape)
                        .border(0.5.dp, BorderColor, RecentIconShape),
                )
            } else {
                val kind = fileKindOf(message.mimeType, message.fileName)
                Box(
                    modifier = Modifier
                        .size(42.dp)
                        .clip(RecentIconShape)
                        .background(MiuixTheme.colorScheme.surfaceVariant),
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(
                        imageVector = fileKindIcon(kind),
                        contentDescription = null,
                        tint = fileKindColor(kind),
                        modifier = Modifier.size(24.dp),
                    )
                }
            }
            Spacer(Modifier.width(12.dp))
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = message.fileName.ifBlank { AppStrings.get(R.string.label_untitled_file) },
                    fontSize = 15.5.sp,
                    color = MiuixTheme.colorScheme.onSurface,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                Spacer(Modifier.height(4.dp))
                val metaColor = MiuixTheme.colorScheme.onSurfaceVariantSummary
                Text(
                    text = buildAnnotatedString {
                        append(timeText)
                        append(" · ")
                        append(FileHelper.formatFileSize(message.fileSizeBytes))
                        append(" · ")
                        withStyle(SpanStyle(color = recentStatusColor(message, metaColor))) {
                            append(statusText)
                        }
                    },
                    fontSize = 13.sp,
                    lineHeight = 18.sp,
                    color = metaColor,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            Spacer(Modifier.width(10.dp))
            DirectionTag(isIncoming = isIncoming)
        }
        HigContextMenu(
            expanded = menuExpanded,
            onDismiss = { menuExpanded = false },
            items = menuItems,
            offset = menuOffset,
        )
    }
}

@Composable
private fun RecentVideoPreviewDialog(
    uri: Uri,
    onDismiss: () -> Unit,
) {
    val context = LocalContext.current
    val videoView = remember(uri) { VideoView(context) }

    DisposableEffect(videoView) {
        onDispose { videoView.stopPlayback() }
    }

    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false),
    ) {
        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(Color.Black),
            contentAlignment = Alignment.Center,
        ) {
            androidx.compose.ui.viewinterop.AndroidView(
                factory = {
                    videoView.apply {
                        val mediaController = MediaController(context)
                        setMediaController(mediaController)
                        mediaController.setAnchorView(videoView)
                        setOnPreparedListener {
                            start()
                            mediaController.show()
                        }
                        setOnErrorListener { _, _, _ ->
                            Toast.makeText(context, AppStrings.get(R.string.status_video_unplayable), Toast.LENGTH_SHORT).show()
                            onDismiss()
                            true
                        }
                        setVideoURI(uri)
                    }
                },
                modifier = Modifier.fillMaxSize(),
            )
            RecentPreviewCloseButton(
                onClick = onDismiss,
                modifier = Modifier.align(Alignment.TopEnd),
            )
        }
    }
}

@Composable
private fun RecentPreviewCloseButton(
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    IconButton(
        onClick = onClick,
        modifier = modifier
            .statusBarsPadding()
            .padding(16.dp)
            .clip(CircleShape)
            .background(Color.Black.copy(alpha = 0.5f)),
    ) {
        Icon(Icons.Filled.Close, contentDescription = AppStrings.get(R.string.action_close_preview), tint = Color.White)
    }
}

private const val RecentPageSize = 20

private val RecentFolderYellow = Color(0xFFFFC53D)

private val RecentCardShape = RoundedCornerShape(16.dp)
private val RecentIconShape = RoundedCornerShape(11.dp)

@Composable
private fun DirectionTag(isIncoming: Boolean) {
    Text(
        text = if (isIncoming) {
            AppStrings.get(R.string.action_receive)
        } else {
            AppStrings.get(R.string.action_send)
        },
        fontSize = 12.sp,
        color = MiuixTheme.colorScheme.onSurfaceVariantSummary,
        modifier = Modifier
            .clip(RoundedCornerShape(6.dp))
            .background(MiuixTheme.colorScheme.surfaceVariant)
            .padding(horizontal = 7.dp, vertical = 3.dp),
    )
}

@Composable
private fun recentStatusColor(message: MessageEntity, fallback: Color): Color = when (message.transferStatus) {
    TransferStatus.FAILED.name -> DangerRed
    TransferStatus.SENDING.name, TransferStatus.PENDING.name, TransferStatus.RECEIVING.name ->
        MiuixTheme.colorScheme.primary
    else -> fallback
}

@Composable
private fun batchStatusColor(files: List<MessageEntity>, fallback: Color): Color {
    val statuses = files.map { it.transferStatus }
    return when {
        statuses.all { it == TransferStatus.COMPLETED.name } -> fallback
        statuses.any { it == TransferStatus.FAILED.name } -> DangerRed
        statuses.any {
            it == TransferStatus.RECEIVING.name ||
                it == TransferStatus.SENDING.name ||
                it == TransferStatus.PENDING.name
        } -> MiuixTheme.colorScheme.primary
        else -> fallback
    }
}

/** 「最近」列表中的一条记录：单个文件，或同一批次的多个文件。 */
private sealed interface RecentEntry {
    val key: String
    val latestTimestamp: Long
    val files: List<MessageEntity>

    data class Single(val message: MessageEntity) : RecentEntry {
        override val key: String get() = message.messageId
        override val latestTimestamp: Long get() = message.timestamp
        override val files: List<MessageEntity> get() = listOf(message)
    }

    data class Batch(
        val batchId: String,
        val name: String,
        val items: List<MessageEntity>,
    ) : RecentEntry {
        override val key: String get() = "batch_$batchId"
        override val latestTimestamp: Long get() = items.maxOf { it.timestamp }
        override val files: List<MessageEntity> get() = items
    }
}

private fun buildRecentEntries(files: List<MessageEntity>): List<RecentEntry> {
    val entries = ArrayList<RecentEntry>()
    val batches = LinkedHashMap<String, MutableList<MessageEntity>>()
    files.forEach { message ->
        if (message.batchId.isNotBlank()) {
            batches.getOrPut(message.batchId) { mutableListOf() }.add(message)
        } else {
            entries.add(RecentEntry.Single(message))
        }
    }
    batches.forEach { (batchId, items) ->
        entries.add(
            RecentEntry.Batch(
                batchId = batchId,
                name = items.firstOrNull { it.batchName.isNotBlank() }?.batchName.orEmpty(),
                items = items,
            ),
        )
    }
    // 文件夹（批次）排在最前，其余按时间倒序
    return entries.sortedWith(
        compareByDescending<RecentEntry> { it is RecentEntry.Batch }
            .thenByDescending { it.latestTimestamp },
    )
}

private fun recentStatusText(message: MessageEntity): String = when (message.transferStatus) {
    TransferStatus.COMPLETED.name -> AppStrings.get(R.string.status_completed)
    TransferStatus.FAILED.name -> AppStrings.get(R.string.status_failed)
    TransferStatus.SENDING.name, TransferStatus.PENDING.name -> AppStrings.get(R.string.status_sending)
    TransferStatus.RECEIVING.name -> AppStrings.get(R.string.status_receiving)
    else -> message.transferStatus
}

private fun batchStatusText(files: List<MessageEntity>): String {
    val statuses = files.map { it.transferStatus }
    return when {
        statuses.all { it == TransferStatus.COMPLETED.name } -> AppStrings.get(R.string.status_completed)
        statuses.any { it == TransferStatus.FAILED.name } -> AppStrings.get(R.string.status_failed)
        statuses.any { it == TransferStatus.RECEIVING.name } -> AppStrings.get(R.string.status_receiving)
        statuses.any { it == TransferStatus.SENDING.name } -> AppStrings.get(R.string.status_sending)
        else -> AppStrings.get(R.string.status_waiting)
    }
}

private fun categoryIcon(category: FileCategory): ImageVector = when (category) {
    FileCategory.IMAGE -> Icons.Outlined.Image
    FileCategory.VIDEO -> Icons.Outlined.Videocam
    FileCategory.DOCUMENT -> Icons.Outlined.Description
    FileCategory.ARCHIVE -> Icons.Outlined.FolderOpen
    else -> Icons.AutoMirrored.Outlined.InsertDriveFile
}

/** 批次记录行：展示批次名、文件数、总大小与整体状态，点击打开树形详情。 */
@Composable
private fun RecentBatchRow(
    batch: RecentEntry.Batch,
    timeText: String,
    onClick: () -> Unit,
) {
    val files = batch.files
    val totalSize = remember(files) { files.sumOf { it.fileSizeBytes } }
    val isIncoming = files.firstOrNull()?.direction == "INCOMING"

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RecentCardShape)
            .background(MiuixTheme.colorScheme.surface)
            .clickable(onClick = onClick)
            .padding(horizontal = 14.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(
            modifier = Modifier
                .size(42.dp)
                .clip(RecentIconShape)
                .background(RecentFolderYellow.copy(alpha = 0.18f)),
            contentAlignment = Alignment.Center,
        ) {
            Icon(
                imageVector = Icons.Filled.Folder,
                contentDescription = null,
                tint = RecentFolderYellow,
                modifier = Modifier.size(24.dp),
            )
        }
        Spacer(Modifier.width(12.dp))
        Column(modifier = Modifier.weight(1f)) {
            Text(
                text = batch.name.ifBlank { AppStrings.get(R.string.label_batch_files) },
                fontSize = 15.5.sp,
                color = MiuixTheme.colorScheme.onSurface,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Spacer(Modifier.height(4.dp))
            val metaColor = MiuixTheme.colorScheme.onSurfaceVariantSummary
            val statusColor = batchStatusColor(files, metaColor)
            Text(
                text = buildAnnotatedString {
                    append(timeText)
                    append(" · ")
                    append(AppStrings.get(R.string.label_file_count_total, files.size, FileHelper.formatFileSize(totalSize)))
                    append(" · ")
                    withStyle(SpanStyle(color = statusColor)) {
                        append(batchStatusText(files))
                    }
                },
                fontSize = 13.sp,
                lineHeight = 18.sp,
                color = metaColor,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
        Spacer(Modifier.width(10.dp))
        DirectionTag(isIncoming = isIncoming)
        Spacer(Modifier.width(2.dp))
        Icon(
            imageVector = Icons.Outlined.KeyboardArrowRight,
            contentDescription = null,
            tint = MiuixTheme.colorScheme.onSurfaceVariantSummary,
            modifier = Modifier.size(18.dp),
        )
    }
}

/** 批次模态框内的树节点：文件夹节点 children 非空，文件节点携带消息。 */
private class BatchTreeNode(
    val name: String,
    val path: String,
    val message: MessageEntity? = null,
) {
    val children = mutableListOf<BatchTreeNode>()
}

private fun buildBatchTree(files: List<MessageEntity>): List<BatchTreeNode> {
    val root = BatchTreeNode(name = "", path = "")
    files.forEach { message ->
        val segments = message.relPath.ifBlank { message.fileName }
            .replace('\\', '/')
            .split('/')
            .filter { it.isNotBlank() }
            .ifEmpty { listOf(message.fileName.ifBlank { AppStrings.get(R.string.label_unknown_file) }) }
        var parent = root
        segments.forEachIndexed { index, segment ->
            if (index == segments.lastIndex) {
                parent.children.add(
                    BatchTreeNode(
                        name = segment,
                        path = "${parent.path}/$segment#${message.messageId}",
                        message = message,
                    ),
                )
            } else {
                val folder = parent.children.firstOrNull { it.message == null && it.name == segment }
                    ?: BatchTreeNode(name = segment, path = "${parent.path}/$segment")
                        .also { parent.children.add(it) }
                parent = folder
            }
        }
    }
    sortBatchTree(root.children)
    return root.children
}

/** 按经典 Windows 规则排序：文件夹在前、文件在后，同类按名称自然排序。 */
private fun sortBatchTree(nodes: MutableList<BatchTreeNode>) {
    nodes.sortWith { a, b ->
        val aIsFile = a.message != null
        val bIsFile = b.message != null
        if (aIsFile != bIsFile) {
            if (aIsFile) 1 else -1
        } else {
            naturalCompare(a.name, b.name)
        }
    }
    nodes.forEach { node ->
        if (node.message == null) sortBatchTree(node.children)
    }
}

/** 忽略大小写的自然比较：数字段按数值大小比较，例如 file2 < file10。 */
private fun naturalCompare(a: String, b: String): Int {
    var i = 0
    var j = 0
    while (i < a.length && j < b.length) {
        val ca = a[i]
        val cb = b[j]
        if (ca.isDigit() && cb.isDigit()) {
            var endA = i
            while (endA < a.length && a[endA].isDigit()) endA++
            var endB = j
            while (endB < b.length && b[endB].isDigit()) endB++
            val digitsA = a.substring(i, endA).trimStart('0')
            val digitsB = b.substring(j, endB).trimStart('0')
            val cmp = when {
                digitsA.length != digitsB.length -> digitsA.length - digitsB.length
                else -> digitsA.compareTo(digitsB)
            }
            if (cmp != 0) return cmp
            i = endA
            j = endB
        } else {
            val cmp = ca.lowercaseChar().compareTo(cb.lowercaseChar())
            if (cmp != 0) return cmp
            i++
            j++
        }
    }
    return (a.length - i) - (b.length - j)
}

private fun countTreeFiles(node: BatchTreeNode): Int =
    if (node.message != null) 1 else node.children.sumOf { countTreeFiles(it) }

/** 批量文件夹页面：按相对路径逐级浏览，样式与共享文件页面保持一致。 */
@Composable
private fun RecentBatchDialog(
    batch: RecentEntry.Batch,
    onDismiss: () -> Unit,
    onFileClick: (MessageEntity) -> Unit,
) {
    val files = batch.files
    val tree = remember(files) { buildBatchTree(files) }
    val rootName = batch.name.ifBlank { AppStrings.get(R.string.label_batch_files) }
    var folderStack by remember(tree) { mutableStateOf(listOf<BatchTreeNode>()) }
    val currentNodes = folderStack.lastOrNull()?.children ?: tree
    val goBack = {
        if (folderStack.isNotEmpty()) {
            folderStack = folderStack.dropLast(1)
        } else {
            onDismiss()
        }
    }

    Dialog(
        onDismissRequest = goBack,
        properties = DialogProperties(usePlatformDefaultWidth = false),
    ) {
        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(MiuixTheme.colorScheme.background),
            contentAlignment = Alignment.TopCenter,
        ) {
            Column(
                modifier = Modifier
                    .widthIn(max = 680.dp)
                    .fillMaxSize()
                    .background(MiuixTheme.colorScheme.background),
            ) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .statusBarsPadding()
                        .height(52.dp)
                        .padding(horizontal = 4.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    HigIconButton(
                        icon = Icons.AutoMirrored.Outlined.ArrowBack,
                        contentDescription = AppStrings.get(R.string.action_back),
                        onClick = goBack,
                        tint = MiuixTheme.colorScheme.onBackground,
                        iconSize = 22.dp,
                    )
                    Text(
                        text = folderStack.lastOrNull()?.name ?: rootName,
                        style = MiuixTheme.textStyles.body2,
                        color = MiuixTheme.colorScheme.onBackground,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier
                            .weight(1f)
                            .padding(start = 4.dp),
                    )
                }
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .horizontalScroll(rememberScrollState())
                        .padding(horizontal = 16.dp, vertical = 2.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    val crumbs = listOf(rootName) + folderStack.map { it.name }
                    crumbs.forEachIndexed { index, name ->
                        if (index > 0) {
                            Text(
                                text = " / ",
                                style = MiuixTheme.textStyles.footnote2,
                                color = MiuixTheme.colorScheme.onSurfaceVariantSummary,
                            )
                        }
                        val isCurrent = index == crumbs.lastIndex
                        Text(
                            text = name,
                            style = MiuixTheme.textStyles.footnote2,
                            color = if (isCurrent) {
                                MiuixTheme.colorScheme.onSurfaceVariantSummary
                            } else {
                                MiuixTheme.colorScheme.primary
                            },
                            maxLines = 1,
                            modifier = Modifier
                                .clip(HigShapes.xsmall)
                                .clickable(enabled = !isCurrent) {
                                    folderStack = folderStack.take(index)
                                }
                                .padding(horizontal = 2.dp, vertical = 2.dp),
                        )
                    }
                }
                HorizontalDivider(
                    thickness = 0.5.dp,
                    color = BorderColor,
                )
                LazyColumn(
                    modifier = Modifier
                        .weight(1f)
                        .fillMaxWidth(),
                    contentPadding = PaddingValues(bottom = 28.dp),
                ) {
                    itemsIndexed(currentNodes, key = { _, node -> node.path }) { index, node ->
                        BatchFolderRow(
                            node = node,
                            onFolderClick = { folderStack = folderStack + node },
                            onFileClick = onFileClick,
                        )
                        if (index != currentNodes.lastIndex) {
                            HorizontalDivider(
                                modifier = Modifier.padding(start = 16.dp),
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

@Composable
private fun BatchFolderRow(
    node: BatchTreeNode,
    onFolderClick: () -> Unit,
    onFileClick: (MessageEntity) -> Unit,
) {
    val message = node.message
    if (message == null) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .clickable(onClick = onFolderClick)
                .heightIn(min = 64.dp)
                .padding(horizontal = 16.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Box(
                modifier = Modifier
                    .size(42.dp)
                    .clip(RecentIconShape)
                    .background(RecentFolderYellow.copy(alpha = 0.18f)),
                contentAlignment = Alignment.Center,
            ) {
                Icon(
                    imageVector = Icons.Filled.Folder,
                    contentDescription = null,
                    tint = RecentFolderYellow,
                    modifier = Modifier.size(24.dp),
                )
            }
            Spacer(Modifier.width(12.dp))
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = node.name,
                    fontSize = 15.5.sp,
                    color = MiuixTheme.colorScheme.onSurface,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                Spacer(Modifier.height(3.dp))
                Text(
                    text = AppStrings.get(R.string.label_folder),
                    fontSize = 13.sp,
                    lineHeight = 18.sp,
                    color = MiuixTheme.colorScheme.onSurfaceVariantSummary,
                    maxLines = 1,
                )
            }
            Spacer(Modifier.width(8.dp))
            Text(
                text = AppStrings.get(R.string.label_item_count, countTreeFiles(node)),
                fontSize = 13.sp,
                color = MiuixTheme.colorScheme.onSurfaceVariantSummary,
                maxLines = 1,
            )
            Spacer(Modifier.width(2.dp))
            Icon(
                imageVector = Icons.Outlined.KeyboardArrowRight,
                contentDescription = null,
                tint = MiuixTheme.colorScheme.onSurfaceVariantSummary,
                modifier = Modifier.size(18.dp),
            )
        }
    } else {
        val kind = fileKindOf(message.mimeType, message.fileName)
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .clickable { onFileClick(message) }
                .heightIn(min = 64.dp)
                .padding(horizontal = 16.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Box(
                modifier = Modifier
                    .size(42.dp)
                    .clip(RecentIconShape)
                    .background(MiuixTheme.colorScheme.surfaceVariant),
                contentAlignment = Alignment.Center,
            ) {
                Icon(
                    imageVector = fileKindIcon(kind),
                    contentDescription = null,
                    tint = fileKindColor(kind),
                    modifier = Modifier.size(24.dp),
                )
            }
            Spacer(Modifier.width(12.dp))
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = node.name,
                    fontSize = 15.5.sp,
                    color = MiuixTheme.colorScheme.onSurface,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                Spacer(Modifier.height(3.dp))
                val metaColor = MiuixTheme.colorScheme.onSurfaceVariantSummary
                Text(
                    text = buildAnnotatedString {
                        append(FileHelper.formatFileSize(message.fileSizeBytes))
                        append(" · ")
                        withStyle(SpanStyle(color = recentStatusColor(message, metaColor))) {
                            append(recentStatusText(message))
                        }
                    },
                    fontSize = 13.sp,
                    lineHeight = 18.sp,
                    color = metaColor,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
    }
}
