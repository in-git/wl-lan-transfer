package com.example.ui.screens

import android.net.Uri
import android.widget.Toast
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Android
import androidx.compose.material.icons.outlined.Audiotrack
import androidx.compose.material.icons.outlined.CheckCircle
import androidx.compose.material.icons.outlined.Description
import androidx.compose.material.icons.outlined.FolderZip
import androidx.compose.material.icons.outlined.Image
import androidx.compose.material.icons.outlined.PhotoLibrary
import androidx.compose.material.icons.outlined.RadioButtonUnchecked
import androidx.compose.material.icons.outlined.Videocam
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import coil.compose.AsyncImage
import com.example.ui.LanViewModel
import com.example.ui.components.ImagePreviewDialog
import com.example.ui.components.hig.HigButton
import com.example.ui.components.hig.HigEmptyState
import com.example.ui.components.hig.HigToolbar
import com.example.ui.theme.HigShapes
import com.example.util.FileHelper
import com.example.util.MediaCategory
import com.example.util.MediaCategorySummary
import com.example.util.MediaItem
import com.example.util.MediaLibraryRepository

private val browseCategories = listOf(
    MediaCategory.IMAGE,
    MediaCategory.VIDEO,
    MediaCategory.AUDIO,
    MediaCategory.DOCUMENT,
    MediaCategory.APK,
    MediaCategory.ARCHIVE,
)

@Composable
fun MediaLibraryScreen(
    viewModel: LanViewModel,
    initialCategory: MediaCategory?,
    onBack: () -> Unit,
) {
    val context = LocalContext.current
    var hasPermission by remember { mutableStateOf(MediaLibraryRepository.hasPermission(context)) }
    var selectedCategoryName by rememberSaveable {
        mutableStateOf((initialCategory ?: MediaCategory.ALL).name)
    }
    val selectedCategory = MediaCategory.valueOf(selectedCategoryName)
    var summary by remember { mutableStateOf<Map<MediaCategory, MediaCategorySummary>>(emptyMap()) }
    var mediaItems by remember { mutableStateOf<List<MediaItem>>(emptyList()) }
    var loading by remember { mutableStateOf(false) }
    var selected by remember { mutableStateOf<Set<Uri>>(emptySet()) }
    var preview by remember { mutableStateOf<MediaItem?>(null) }
    var showExport by remember { mutableStateOf(false) }

    val permissionLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions(),
    ) {
        hasPermission = MediaLibraryRepository.hasPermission(context)
        if (!hasPermission) {
            Toast.makeText(context, "未获得媒体访问权限", Toast.LENGTH_SHORT).show()
        }
    }

    LaunchedEffect(hasPermission) {
        summary = if (hasPermission) {
            MediaLibraryRepository.loadSummary(context)
        } else {
            emptyMap()
        }
    }

    LaunchedEffect(selectedCategoryName, hasPermission) {
        if (selectedCategory == MediaCategory.ALL) {
            mediaItems = emptyList()
            loading = false
        } else if (hasPermission) {
            loading = true
            mediaItems = MediaLibraryRepository.load(context, selectedCategory)
            loading = false
        }
    }

    BackHandler(enabled = selected.isNotEmpty()) {
        selected = emptySet()
    }

    val switchCategory: (MediaCategory) -> Unit = { category ->
        selectedCategoryName = category.name
        selected = emptySet()
    }

    val toggleSelection: (MediaItem) -> Unit = { item ->
        selected = if (item.uri in selected) selected - item.uri else selected + item.uri
    }

    Scaffold(
        containerColor = MaterialTheme.colorScheme.background,
        contentWindowInsets = WindowInsets(0, 0, 0, 0),
        bottomBar = {
            if (selected.isNotEmpty()) {
                ExportSelectionBar(
                    count = selected.size,
                    totalSize = mediaItems.filter { it.uri in selected }.sumOf { it.sizeBytes },
                    onExport = { showExport = true },
                    onClear = { selected = emptySet() },
                )
            }
        },
    ) { _ ->
        Box(
            modifier = Modifier.fillMaxSize(),
            contentAlignment = Alignment.TopCenter,
        ) {
            Column(
                modifier = Modifier
                    .widthIn(max = 680.dp)
                    .fillMaxSize(),
            ) {
                HigToolbar(
                    title = "媒体库",
                    subtitle = if (selectedCategory == MediaCategory.ALL) {
                        "选择要导出的类型"
                    } else {
                        selectedCategory.label
                    },
                    onBack = onBack,
                )

                if (!hasPermission) {
                    HigEmptyState(
                        icon = Icons.Outlined.PhotoLibrary,
                        title = "需要媒体访问权限",
                        description = "授权后即可浏览并导出系统相册、视频、音频和文档。",
                        action = {
                            HigButton(
                                text = "允许访问",
                                onClick = {
                                    permissionLauncher.launch(MediaLibraryRepository.requiredPermissions())
                                },
                            )
                        },
                    )
                } else {
                    CategoryChips(selected = selectedCategory, onSelect = switchCategory)

                    when {
                        selectedCategory == MediaCategory.ALL -> {
                            CategoryGrid(
                                summary = summary,
                                onOpen = switchCategory,
                                modifier = Modifier.weight(1f),
                            )
                        }

                        loading -> {
                            Box(
                                modifier = Modifier
                                    .weight(1f)
                                    .fillMaxWidth(),
                                contentAlignment = Alignment.Center,
                            ) {
                                CircularProgressIndicator(color = MaterialTheme.colorScheme.primary)
                            }
                        }

                        mediaItems.isEmpty() -> {
                            HigEmptyState(
                                icon = categoryIcon(selectedCategory),
                                title = "暂无${selectedCategory.label}",
                                description = "系统媒体库中还没有找到可导出的文件。",
                            )
                        }

                        else -> {
                            MediaList(
                                category = selectedCategory,
                                mediaItems = mediaItems,
                                selected = selected,
                                onToggle = toggleSelection,
                                onClick = { item ->
                                    if (selected.isNotEmpty()) {
                                        toggleSelection(item)
                                    } else if (selectedCategory == MediaCategory.IMAGE) {
                                        preview = item
                                    } else if (!FileHelper.openLocalFile(context, item.uri.toString(), item.mimeType)) {
                                        Toast.makeText(context, "无法打开该文件", Toast.LENGTH_SHORT).show()
                                    }
                                },
                                modifier = Modifier.weight(1f),
                            )
                        }
                    }
                }
            }
        }
    }

    preview?.let { item ->
        ImagePreviewDialog(
            model = item.uri,
            onDismiss = { preview = null },
        )
    }

    if (showExport) {
        ExportActionDialog(
            items = mediaItems.filter { it.uri in selected }.map { it.toExportItem() },
            viewModel = viewModel,
            onDismiss = {
                showExport = false
                selected = emptySet()
            },
        )
    }
}

@Composable
private fun CategoryChips(
    selected: MediaCategory,
    onSelect: (MediaCategory) -> Unit,
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .horizontalScroll(rememberScrollState())
            .padding(horizontal = 16.dp, vertical = 8.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        (listOf(MediaCategory.ALL) + browseCategories).forEach { category ->
            val isSelected = category == selected
            Surface(
                onClick = { onSelect(category) },
                shape = CircleShape,
                color = if (isSelected) {
                    MaterialTheme.colorScheme.primary
                } else {
                    MaterialTheme.colorScheme.surfaceVariant
                },
            ) {
                Text(
                    text = category.label,
                    style = MaterialTheme.typography.labelMedium,
                    color = if (isSelected) {
                        MaterialTheme.colorScheme.onPrimary
                    } else {
                        MaterialTheme.colorScheme.onSurface
                    },
                    modifier = Modifier.padding(horizontal = 13.dp, vertical = 7.dp),
                )
            }
        }
    }
}

@Composable
private fun CategoryGrid(
    summary: Map<MediaCategory, MediaCategorySummary>,
    onOpen: (MediaCategory) -> Unit,
    modifier: Modifier = Modifier,
) {
    LazyVerticalGrid(
        columns = GridCells.Fixed(2),
        modifier = modifier.fillMaxWidth(),
        contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 4.dp, bottom = 24.dp),
        horizontalArrangement = Arrangement.spacedBy(10.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        items(browseCategories, key = { it.name }) { category ->
            CategoryCard(
                category = category,
                summary = summary[category],
                onClick = { onOpen(category) },
            )
        }
    }
}

@Composable
private fun CategoryCard(
    category: MediaCategory,
    summary: MediaCategorySummary?,
    onClick: () -> Unit,
) {
    Surface(
        onClick = onClick,
        shape = HigShapes.large,
        color = MaterialTheme.colorScheme.surface,
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
    ) {
        Column(modifier = Modifier.padding(14.dp)) {
            Box(
                modifier = Modifier
                    .size(34.dp)
                    .clip(CircleShape)
                    .background(MaterialTheme.colorScheme.primary.copy(alpha = 0.12f)),
                contentAlignment = Alignment.Center,
            ) {
                Icon(
                    imageVector = categoryIcon(category),
                    contentDescription = null,
                    tint = MaterialTheme.colorScheme.primary,
                    modifier = Modifier.size(18.dp),
                )
            }
            Spacer(Modifier.height(10.dp))
            Text(
                text = category.label,
                style = MaterialTheme.typography.titleSmall,
                color = MaterialTheme.colorScheme.onSurface,
            )
            Spacer(Modifier.height(2.dp))
            Text(
                text = if (summary == null) {
                    "统计中…"
                } else {
                    "${summary.count} 项 · ${FileHelper.formatFileSize(summary.totalSize)}"
                },
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

@Composable
private fun MediaList(
    category: MediaCategory,
    mediaItems: List<MediaItem>,
    selected: Set<Uri>,
    onToggle: (MediaItem) -> Unit,
    onClick: (MediaItem) -> Unit,
    modifier: Modifier = Modifier,
) {
    val selectionMode = selected.isNotEmpty()
    LazyColumn(
        modifier = modifier.fillMaxWidth(),
        contentPadding = PaddingValues(bottom = 24.dp),
    ) {
        items(mediaItems, key = { it.uri.toString() }) { item ->
            MediaRow(
                item = item,
                category = category,
                isSelected = item.uri in selected,
                selectionMode = selectionMode,
                onClick = { onClick(item) },
                onLongClick = { onToggle(item) },
            )
        }
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun MediaRow(
    item: MediaItem,
    category: MediaCategory,
    isSelected: Boolean,
    selectionMode: Boolean,
    onClick: () -> Unit,
    onLongClick: () -> Unit,
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .combinedClickable(onClick = onClick, onLongClick = onLongClick)
            .background(
                if (isSelected) MaterialTheme.colorScheme.primary.copy(alpha = 0.08f) else Color.Transparent,
            )
            .padding(horizontal = 16.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(
            modifier = Modifier
                .size(46.dp)
                .clip(RoundedCornerShape(8.dp))
                .background(MaterialTheme.colorScheme.surfaceVariant),
            contentAlignment = Alignment.Center,
        ) {
            if (category == MediaCategory.IMAGE) {
                AsyncImage(
                    model = item.uri,
                    contentDescription = item.displayName,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.fillMaxSize(),
                )
            } else {
                Icon(
                    imageVector = categoryIcon(category),
                    contentDescription = null,
                    tint = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.size(22.dp),
                )
            }
        }
        Spacer(Modifier.width(12.dp))
        Column(modifier = Modifier.weight(1f)) {
            Text(
                text = item.displayName,
                style = MaterialTheme.typography.titleSmall,
                color = MaterialTheme.colorScheme.onSurface,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Spacer(Modifier.height(2.dp))
            Text(
                text = FileHelper.formatFileSize(item.sizeBytes),
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        if (selectionMode) {
            Spacer(Modifier.width(8.dp))
            Icon(
                imageVector = if (isSelected) {
                    Icons.Outlined.CheckCircle
                } else {
                    Icons.Outlined.RadioButtonUnchecked
                },
                contentDescription = null,
                tint = if (isSelected) {
                    MaterialTheme.colorScheme.primary
                } else {
                    MaterialTheme.colorScheme.onSurfaceVariant
                },
                modifier = Modifier.size(22.dp),
            )
        }
    }
}

private fun categoryIcon(category: MediaCategory): ImageVector = when (category) {
    MediaCategory.ALL, MediaCategory.IMAGE -> Icons.Outlined.Image
    MediaCategory.VIDEO -> Icons.Outlined.Videocam
    MediaCategory.AUDIO -> Icons.Outlined.Audiotrack
    MediaCategory.DOCUMENT -> Icons.Outlined.Description
    MediaCategory.APK -> Icons.Outlined.Android
    MediaCategory.ARCHIVE -> Icons.Outlined.FolderZip
}
