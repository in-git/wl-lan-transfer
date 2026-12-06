package com.example.ui.screens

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
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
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
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.InsertDriveFile
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.outlined.Bookmark
import androidx.compose.material.icons.outlined.BookmarkBorder
import androidx.compose.material.icons.outlined.ContentCopy
import androidx.compose.material.icons.outlined.DeleteOutline
import androidx.compose.material.icons.outlined.Description
import androidx.compose.material.icons.outlined.FileDownload
import androidx.compose.material.icons.outlined.FolderOpen
import androidx.compose.material.icons.outlined.Image
import androidx.compose.material.icons.outlined.IosShare
import androidx.compose.material.icons.outlined.OpenInNew
import androidx.compose.material.icons.outlined.SaveAlt
import androidx.compose.material.icons.outlined.Videocam
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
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
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.DpOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import coil.compose.AsyncImage
import com.example.data.local.MessageEntity
import com.example.ui.LanViewModel
import com.example.ui.chat.copyMessageToClipboard
import com.example.ui.chat.pressPosition
import com.example.ui.chat.secondaryClick
import com.example.ui.chat.shareMessage
import com.example.ui.chat.toMenuOffset
import com.example.ui.components.HigContextMenu
import com.example.ui.components.HigContextMenuItem
import com.example.ui.components.ImagePreviewDialog
import com.example.ui.components.hig.HigEmptyState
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
fun RecentFilesScreen(
    viewModel: LanViewModel,
) {
    val context = LocalContext.current
    val recentFiles by viewModel.recentFiles.collectAsStateWithLifecycle()
    val timeFormat = remember { SimpleDateFormat("MM-dd HH:mm", Locale.getDefault()) }
    var selectedCategory by rememberSaveable { mutableStateOf(FileCategory.ALL) }
    var previewImage by remember { mutableStateOf<MessageEntity?>(null) }
    var previewVideo by remember { mutableStateOf<Uri?>(null) }
    val scope = rememberCoroutineScope()

    val saveImageToGallery: (MessageEntity) -> Unit = { message ->
        scope.launch {
            val saved = withContext(Dispatchers.IO) {
                FileHelper.saveImageToGallery(context, message.localPath, message.fileName)
            }
            Toast.makeText(
                context,
                if (saved) "已保存到相册" else "保存失败，请稍后重试",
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
                if (saved) "已保存到下载目录" else "保存失败，请稍后重试",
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
            Toast.makeText(context, "需要存储权限才能保存到相册", Toast.LENGTH_SHORT).show()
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
                .background(MaterialTheme.colorScheme.background)
                .statusBarsPadding(),
        ) {
            HigLargeTitle(title = "最近")
            LazyRow(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 16.dp, vertical = 10.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                items(FileCategory.values().toList(), key = { it.name }) { category ->
                    val count = if (category == FileCategory.ALL) {
                        recentFiles.size
                    } else {
                        categoryCounts[category] ?: 0
                    }
                    val selected = selectedCategory == category
                    Surface(
                        onClick = { selectedCategory = category },
                        shape = HigShapes.xsmall,
                        color = if (selected) {
                            MaterialTheme.colorScheme.primary.copy(alpha = 0.12f)
                        } else {
                            MaterialTheme.colorScheme.surfaceVariant
                        },
                        modifier = Modifier.testTag("recent_filter_${category.name}"),
                    ) {
                        Text(
                            text = "${category.label} $count",
                            style = MaterialTheme.typography.labelMedium,
                            color = if (selected) {
                                MaterialTheme.colorScheme.primary
                            } else {
                                MaterialTheme.colorScheme.onSurfaceVariant
                            },
                            modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp),
                        )
                    }
                }
            }

            if (visibleFiles.isEmpty()) {
                Box(
                    modifier = Modifier
                        .weight(1f)
                        .fillMaxWidth(),
                    contentAlignment = Alignment.Center,
                ) {
                    HigEmptyState(
                        icon = Icons.Outlined.FolderOpen,
                        title = if (recentFiles.isEmpty()) "暂无最近文件" else "该分类暂无文件",
                        description = "接收或发送的文件会在这里列出",
                    )
                }
            } else {
                LazyColumn(
                    modifier = Modifier
                        .weight(1f)
                        .fillMaxWidth(),
                    contentPadding = PaddingValues(horizontal = 16.dp, vertical = 4.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    itemsIndexed(visibleFiles, key = { _, message -> message.messageId }) { index, message ->
                        val category = FileHelper.fileCategory(
                            message.messageType,
                            message.mimeType,
                            message.fileName,
                        )
                        RecentFileRow(
                            message = message,
                            timeText = timeFormat.format(Date(message.timestamp)),
                            onClick = {
                                when (category) {
                                    FileCategory.IMAGE, FileCategory.VIDEO -> {
                                        val uri = FileHelper.localFileUri(context, message.localPath)
                                        if (uri == null) {
                                            Toast.makeText(context, "文件不可用或已被移动", Toast.LENGTH_SHORT).show()
                                        } else if (category == FileCategory.IMAGE) {
                                            previewImage = message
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
                                            Toast.makeText(context, "没有找到可用的预览程序", Toast.LENGTH_SHORT).show()
                                        }
                                    }
                                }
                            },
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
                }
            }
        }
    }

    previewImage?.let { message ->
        val imageUri = FileHelper.localFileUri(context, message.localPath)
        if (imageUri != null) {
            ImagePreviewDialog(
                model = imageUri,
                onDismiss = { previewImage = null },
                onDownload = { downloadImage(message) },
                onSaveToGallery = { requestSaveImage(message) },
                onShare = { shareMessage(context, message) },
            )
        }
    }
    previewVideo?.let { uri ->
        RecentVideoPreviewDialog(uri = uri, onDismiss = { previewVideo = null })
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
    val accent = category == FileCategory.IMAGE || category == FileCategory.VIDEO
    val completed = message.transferStatus == "COMPLETED"
    val statusText = when (message.transferStatus) {
        "COMPLETED" -> "已完成"
        "FAILED" -> "失败"
        "SENDING", "PENDING" -> "发送中"
        "RECEIVING" -> "接收中"
        else -> message.transferStatus
    }
    var menuExpanded by remember { mutableStateOf(false) }
    var menuOffset by remember { mutableStateOf(DpOffset.Zero) }
    val density = LocalDensity.current

    val menuItems = buildList {
        if (completed) {
            add(HigContextMenuItem(Icons.Outlined.OpenInNew, "打开", onClick = onClick))
        }
        add(HigContextMenuItem(Icons.Outlined.IosShare, "分享", onClick = onShare))
        add(HigContextMenuItem(Icons.Outlined.FileDownload, "保存到下载", onClick = onSaveToDownloads))
        if (onSaveToGallery != null) {
            add(HigContextMenuItem(Icons.Outlined.SaveAlt, "保存到相册", onClick = onSaveToGallery))
        }
        add(
            HigContextMenuItem(
                icon = Icons.Outlined.ContentCopy,
                label = "复制",
                onClick = { copyMessageToClipboard(context, message) },
            ),
        )
        add(
            HigContextMenuItem(
                icon = if (message.isImportant) Icons.Outlined.Bookmark else Icons.Outlined.BookmarkBorder,
                label = if (message.isImportant) "取消重要" else "重要",
                onClick = onToggleImportant,
                accentColor = if (message.isImportant) WarningAmber else null,
            ),
        )
        add(
            HigContextMenuItem(
                icon = Icons.Outlined.DeleteOutline,
                label = "删除",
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
                .clip(HigShapes.large)
                .background(MaterialTheme.colorScheme.surface)
                .border(1.dp, MaterialTheme.colorScheme.outline, HigShapes.large)
                .pressPosition { menuOffset = with(density) { toMenuOffset(it) } }
                .combinedClickable(
                    onClick = onClick,
                    onLongClick = { menuExpanded = true },
                )
                .secondaryClick {
                    menuOffset = with(density) { toMenuOffset(it) }
                    menuExpanded = true
                }
                .padding(horizontal = 12.dp, vertical = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Surface(
                color = if (accent) {
                    MaterialTheme.colorScheme.primary.copy(alpha = 0.12f)
                } else {
                    MaterialTheme.colorScheme.surfaceVariant
                },
                shape = HigShapes.medium,
                modifier = Modifier.size(40.dp),
            ) {
                Box(contentAlignment = Alignment.Center) {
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
                                .size(40.dp)
                                .clip(HigShapes.medium),
                        )
                    } else {
                        Icon(
                            imageVector = when (category) {
                                FileCategory.IMAGE -> Icons.Outlined.Image
                                FileCategory.VIDEO -> Icons.Outlined.Videocam
                                FileCategory.DOCUMENT -> Icons.Outlined.Description
                                FileCategory.ARCHIVE -> Icons.Outlined.FolderOpen
                                else -> Icons.AutoMirrored.Outlined.InsertDriveFile
                            },
                            contentDescription = null,
                            tint = if (accent) {
                                MaterialTheme.colorScheme.primary
                            } else {
                                MaterialTheme.colorScheme.onSurfaceVariant
                            },
                            modifier = Modifier.size(20.dp),
                        )
                    }
                }
            }
            Spacer(Modifier.width(12.dp))
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = message.fileName.ifBlank { "未命名文件" },
                    style = MaterialTheme.typography.titleSmall,
                    color = MaterialTheme.colorScheme.onSurface,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                Spacer(Modifier.height(2.dp))
                Text(
                    text = "${category.label} · ${FileHelper.formatFileSize(message.fileSizeBytes)} · $statusText",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            Spacer(Modifier.width(8.dp))
            Column(horizontalAlignment = Alignment.End) {
                Text(
                    text = timeText,
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                Spacer(Modifier.height(4.dp))
                Surface(
                    color = MaterialTheme.colorScheme.surfaceVariant,
                    shape = HigShapes.xsmall,
                ) {
                    Text(
                        text = if (isIncoming) "接收" else "发送",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp),
                    )
                }
            }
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
                            Toast.makeText(context, "视频无法播放", Toast.LENGTH_SHORT).show()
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
        Icon(Icons.Filled.Close, contentDescription = "关闭预览", tint = Color.White)
    }
}
