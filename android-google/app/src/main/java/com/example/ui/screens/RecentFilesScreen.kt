package com.example.ui.screens

import android.net.Uri
import android.widget.MediaController
import android.widget.Toast
import android.widget.VideoView
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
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
import androidx.compose.material.icons.automirrored.filled.InsertDriveFile
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.ChevronRight
import androidx.compose.material.icons.filled.Description
import androidx.compose.material.icons.filled.FolderOpen
import androidx.compose.material.icons.filled.Image
import androidx.compose.material.icons.filled.Videocam
import androidx.compose.material3.HorizontalDivider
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
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import coil.compose.AsyncImage
import com.example.data.local.MessageEntity
import com.example.ui.LanViewModel
import com.example.ui.components.WeChatTopBar
import com.example.ui.theme.HigShapes
import com.example.util.FileCategory
import com.example.util.FileHelper
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

@Composable
fun RecentFilesScreen(
    viewModel: LanViewModel,
) {
    val context = LocalContext.current
    val recentFiles by viewModel.recentFiles.collectAsStateWithLifecycle()
    val timeFormat = remember { SimpleDateFormat("MM-dd HH:mm", Locale.getDefault()) }
    var selectedCategory by rememberSaveable { mutableStateOf(FileCategory.ALL) }
    var showFiles by rememberSaveable { mutableStateOf(false) }
    var previewImage by remember { mutableStateOf<Uri?>(null) }
    var previewVideo by remember { mutableStateOf<Uri?>(null) }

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

    if (!showFiles) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .background(MaterialTheme.colorScheme.background),
        ) {
            WeChatTopBar(title = "发现")
            Spacer(Modifier.height(8.dp))
            Surface(
                color = MaterialTheme.colorScheme.surface,
                modifier = Modifier.fillMaxWidth(),
            ) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clickable { showFiles = true }
                        .padding(horizontal = 16.dp, vertical = 14.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(
                        imageVector = Icons.Filled.FolderOpen,
                        contentDescription = null,
                        tint = MaterialTheme.colorScheme.primary,
                        modifier = Modifier.size(24.dp),
                    )
                    Spacer(Modifier.width(14.dp))
                    Text(
                        text = "最近文件",
                        color = MaterialTheme.colorScheme.onSurface,
                        style = MaterialTheme.typography.bodyLarge,
                        modifier = Modifier.weight(1f),
                    )
                    if (recentFiles.isNotEmpty()) {
                        Text(
                            text = "${recentFiles.size} 个",
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            style = MaterialTheme.typography.bodySmall,
                        )
                        Spacer(Modifier.width(6.dp))
                    }
                    Icon(
                        imageVector = Icons.Filled.ChevronRight,
                        contentDescription = null,
                        tint = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.size(20.dp),
                    )
                }
            }
        }
        return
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
            WeChatTopBar(title = "最近文件", onBack = { showFiles = false })
            LazyRow(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 8.dp, vertical = 8.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                items(FileCategory.values().toList(), key = { it.name }) { category ->
                    val count = if (category == FileCategory.ALL) {
                        recentFiles.size
                    } else {
                        categoryCounts[category] ?: 0
                    }
                    Column(
                        horizontalAlignment = Alignment.CenterHorizontally,
                        modifier = Modifier
                            .clickable { selectedCategory = category }
                            .padding(horizontal = 12.dp, vertical = 4.dp),
                    ) {
                        Text(
                            text = "${category.label} $count",
                            style = MaterialTheme.typography.bodyMedium,
                            color = if (selectedCategory == category) {
                                MaterialTheme.colorScheme.primary
                            } else {
                                MaterialTheme.colorScheme.onSurfaceVariant
                            },
                        )
                        Spacer(Modifier.height(4.dp))
                        Box(
                            modifier = Modifier
                                .width(24.dp)
                                .height(2.dp)
                                .background(
                                    if (selectedCategory == category) {
                                        MaterialTheme.colorScheme.primary
                                    } else {
                                        Color.Transparent
                                    },
                                ),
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
                    Text(
                        text = if (recentFiles.isEmpty()) "暂无最近文件" else "该分类暂无文件",
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            } else {
                LazyColumn(
                    modifier = Modifier
                        .weight(1f)
                        .fillMaxWidth()
                        .background(MaterialTheme.colorScheme.surface),
                    contentPadding = PaddingValues(0.dp),
                    verticalArrangement = Arrangement.spacedBy(0.dp),
                ) {
                    itemsIndexed(visibleFiles, key = { _, message -> message.messageId }) { index, message ->
                        Column {
                            RecentFileRow(
                                message = message,
                                timeText = timeFormat.format(Date(message.timestamp)),
                                onClick = {
                                    val category = FileHelper.fileCategory(
                                        message.messageType,
                                        message.mimeType,
                                        message.fileName,
                                    )
                                    when (category) {
                                        FileCategory.IMAGE, FileCategory.VIDEO -> {
                                            val uri = FileHelper.localFileUri(context, message.localPath)
                                            if (uri == null) {
                                                Toast.makeText(context, "文件不可用或已被移动", Toast.LENGTH_SHORT).show()
                                            } else if (category == FileCategory.IMAGE) {
                                                previewImage = uri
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
                            )
                            if (index < visibleFiles.lastIndex) {
                                HorizontalDivider(
                                    modifier = Modifier.padding(start = 68.dp),
                                    thickness = 0.5.dp,
                                    color = MaterialTheme.colorScheme.outline.copy(alpha = 0.35f),
                                )
                            }
                        }
                    }
                }
            }
        }
    }

    previewImage?.let { uri ->
        RecentImagePreviewDialog(uri = uri, onDismiss = { previewImage = null })
    }
    previewVideo?.let { uri ->
        RecentVideoPreviewDialog(uri = uri, onDismiss = { previewVideo = null })
    }
}

@Composable
private fun RecentFileRow(
    message: MessageEntity,
    timeText: String,
    onClick: () -> Unit,
) {
    val context = LocalContext.current
    val isIncoming = message.direction == "INCOMING"
    val category = FileHelper.fileCategory(message.messageType, message.mimeType, message.fileName)
    val accent = category == FileCategory.IMAGE || category == FileCategory.VIDEO
    val statusText = when (message.transferStatus) {
        "COMPLETED" -> "已完成"
        "FAILED" -> "失败"
        "SENDING", "PENDING" -> "发送中"
        "RECEIVING" -> "接收中"
        else -> message.transferStatus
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
            color = if (accent) {
                MaterialTheme.colorScheme.primaryContainer
            } else {
                MaterialTheme.colorScheme.surfaceVariant
            },
            shape = HigShapes.control,
            modifier = Modifier.size(44.dp),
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
                            .size(44.dp)
                            .clip(HigShapes.control),
                    )
                } else {
                    Icon(
                        imageVector = when (category) {
                            FileCategory.IMAGE -> Icons.Filled.Image
                            FileCategory.VIDEO -> Icons.Filled.Videocam
                            FileCategory.DOCUMENT -> Icons.Filled.Description
                            FileCategory.ARCHIVE -> Icons.Filled.FolderOpen
                            else -> Icons.AutoMirrored.Filled.InsertDriveFile
                        },
                        contentDescription = null,
                        tint = if (accent) {
                            MaterialTheme.colorScheme.primary
                        } else {
                            MaterialTheme.colorScheme.onSurfaceVariant
                        },
                        modifier = Modifier.size(22.dp),
                    )
                }
            }
        }
        Spacer(Modifier.width(12.dp))
        Column(modifier = Modifier.weight(1f)) {
            Text(
                text = message.fileName.ifBlank { "未命名文件" },
                style = MaterialTheme.typography.bodyLarge,
                fontWeight = FontWeight.Medium,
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
                shape = HigShapes.control,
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
}

@Composable
private fun RecentImagePreviewDialog(
    uri: Uri,
    onDismiss: () -> Unit,
) {
    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false),
    ) {
        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(Color.Black.copy(alpha = 0.94f))
                .clickable { onDismiss() },
            contentAlignment = Alignment.Center,
        ) {
            AsyncImage(
                model = uri,
                contentDescription = "图片大图预览",
                modifier = Modifier.fillMaxSize(),
                contentScale = ContentScale.Fit,
            )
            RecentPreviewCloseButton(
                onClick = onDismiss,
                modifier = Modifier.align(Alignment.TopEnd),
            )
        }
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
