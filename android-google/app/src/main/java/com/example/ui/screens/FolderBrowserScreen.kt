package com.example.ui.screens

import android.net.Uri
import android.os.Build
import android.widget.Toast
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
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
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.InsertDriveFile
import androidx.compose.material.icons.automirrored.outlined.KeyboardArrowRight
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.Android
import androidx.compose.material.icons.outlined.CheckCircle
import androidx.compose.material.icons.outlined.Description
import androidx.compose.material.icons.outlined.Folder
import androidx.compose.material.icons.outlined.FolderOpen
import androidx.compose.material.icons.outlined.FolderZip
import androidx.compose.material.icons.outlined.Image
import androidx.compose.material.icons.outlined.RadioButtonUnchecked
import androidx.compose.material.icons.outlined.Videocam
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.example.data.model.RemoteEntry
import com.example.ui.LanViewModel
import com.example.ui.components.hig.HigButton
import com.example.ui.components.hig.HigEmptyState
import com.example.ui.components.hig.HigIconButton
import com.example.ui.components.hig.HigToolbar
import com.example.util.AccessEntryNotFoundException
import com.example.util.AccessPathDeniedException
import com.example.util.FileCategory
import com.example.util.FileHelper
import com.example.util.SafAccessHelper
import com.example.util.SafRootStore
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

private data class Crumb(val name: String, val path: String)

@Composable
fun FolderBrowserScreen(
    viewModel: LanViewModel,
    pickDownloads: Boolean,
    onBack: () -> Unit,
) {
    val context = LocalContext.current
    var roots by remember { mutableStateOf(SafRootStore.load(context)) }
    var crumbs by remember { mutableStateOf(listOf(Crumb("文件夹", ""))) }
    var entries by remember { mutableStateOf<List<RemoteEntry>>(emptyList()) }
    var loading by remember { mutableStateOf(false) }
    var errorMessage by remember { mutableStateOf<String?>(null) }
    var selected by remember { mutableStateOf<Set<String>>(emptySet()) }
    var showExport by remember { mutableStateOf(false) }

    val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocumentTree()) { uri ->
        if (uri != null) {
            SafAccessHelper.takePersistablePermission(context, uri)
            SafRootStore.add(context, uri)
            roots = SafRootStore.load(context)
            crumbs = listOf(Crumb("文件夹", ""))
            selected = emptySet()
        }
    }
    val launchPicker: () -> Unit = {
        val initial = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Uri.parse("content://com.android.externalstorage.documents/document/primary%3ADownload")
        } else {
            null
        }
        runCatching { picker.launch(if (pickDownloads) initial else null) }
            .onFailure { Toast.makeText(context, "无法打开文件夹选择器", Toast.LENGTH_SHORT).show() }
    }

    var autoPickDone by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(pickDownloads) {
        if (pickDownloads && !autoPickDone) {
            autoPickDone = true
            launchPicker()
        }
    }

    val currentPath = crumbs.last().path

    LaunchedEffect(currentPath, roots) {
        if (roots.isEmpty()) {
            entries = emptyList()
            loading = false
            errorMessage = null
            return@LaunchedEffect
        }
        loading = true
        errorMessage = null
        runCatching {
            withContext(Dispatchers.IO) {
                SafAccessHelper.list(context, roots, currentPath)
            }
        }.onSuccess { listing ->
            entries = listing.entries
        }.onFailure { throwable ->
            entries = emptyList()
            errorMessage = when (throwable) {
                is AccessPathDeniedException -> "授权已失效，请重新选择文件夹"
                is AccessEntryNotFoundException -> "文件夹不存在或已被移动"
                else -> "无法读取该文件夹"
            }
        }
        loading = false
    }

    BackHandler(enabled = selected.isNotEmpty() || crumbs.size > 1) {
        if (selected.isNotEmpty()) {
            selected = emptySet()
        } else {
            crumbs = crumbs.dropLast(1)
        }
    }

    val toggle: (RemoteEntry) -> Unit = { entry ->
        if (!entry.isDir) {
            selected = if (entry.path in selected) selected - entry.path else selected + entry.path
        }
    }

    val selectedEntries = entries.filter { !it.isDir && it.path in selected }
    val selectedSize = selectedEntries.sumOf { it.size }

    Scaffold(
        containerColor = MaterialTheme.colorScheme.background,
        contentWindowInsets = WindowInsets(0, 0, 0, 0),
        bottomBar = {
            if (selected.isNotEmpty()) {
                ExportSelectionBar(
                    count = selected.size,
                    totalSize = selectedSize,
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
                    title = "文件夹",
                    subtitle = crumbs.lastOrNull()?.name?.takeIf { crumb ->
                        crumb != crumbs.firstOrNull()?.name
                    },
                    onBack = {
                        if (selected.isNotEmpty()) {
                            selected = emptySet()
                        } else if (crumbs.size > 1) {
                            crumbs = crumbs.dropLast(1)
                        } else {
                            onBack()
                        }
                    },
                    trailing = {
                        HigIconButton(
                            icon = Icons.Outlined.Add,
                            contentDescription = "选择文件夹",
                            onClick = launchPicker,
                        )
                    },
                )

                if (roots.isNotEmpty()) {
                    BreadcrumbRow(
                        crumbs = crumbs,
                        onSelect = { index ->
                            crumbs = crumbs.take(index + 1)
                            selected = emptySet()
                        },
                    )
                }

                when {
                    roots.isEmpty() -> {
                        HigEmptyState(
                            icon = Icons.Outlined.FolderOpen,
                            title = "选择要浏览的文件夹",
                            description = "授权任意目录后即可浏览并导出其中的文件，无需复制到应用内。",
                            action = {
                                HigButton(text = "选择文件夹", onClick = launchPicker)
                            },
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

                    errorMessage != null -> {
                        HigEmptyState(
                            icon = Icons.Outlined.FolderOpen,
                            title = "无法访问",
                            description = errorMessage,
                            action = {
                                HigButton(text = "重新选择文件夹", onClick = launchPicker)
                            },
                        )
                    }

                    entries.isEmpty() -> {
                        HigEmptyState(
                            icon = Icons.Outlined.FolderOpen,
                            title = "文件夹为空",
                            description = "这里还没有可以导出的文件。",
                        )
                    }

                    else -> {
                        FolderList(
                            entries = entries,
                            selected = selected,
                            selectionMode = selected.isNotEmpty(),
                            onClick = { entry ->
                                if (entry.isDir) {
                                    crumbs = crumbs + Crumb(entry.name, entry.path)
                                    selected = emptySet()
                                } else {
                                    toggle(entry)
                                }
                            },
                            onLongClick = toggle,
                            modifier = Modifier.weight(1f),
                        )
                    }
                }
            }
        }
    }

    if (showExport) {
        ExportActionDialog(
            items = selectedEntries.map { entry ->
                ExportItem(
                    uri = Uri.parse(entry.path),
                    displayName = entry.name,
                    mimeType = FileHelper.guessMimeType(entry.name),
                    sizeBytes = entry.size,
                )
            },
            viewModel = viewModel,
            onDismiss = {
                showExport = false
                selected = emptySet()
            },
        )
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun BreadcrumbRow(
    crumbs: List<Crumb>,
    onSelect: (Int) -> Unit,
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .horizontalScroll(rememberScrollState())
            .padding(horizontal = 16.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        crumbs.forEachIndexed { index, crumb ->
            if (index > 0) {
                Icon(
                    imageVector = Icons.AutoMirrored.Outlined.KeyboardArrowRight,
                    contentDescription = null,
                    tint = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.size(16.dp),
                )
            }
            val isLast = index == crumbs.lastIndex
            Text(
                text = crumb.name,
                style = MaterialTheme.typography.labelMedium,
                color = if (isLast) {
                    MaterialTheme.colorScheme.onSurface
                } else {
                    MaterialTheme.colorScheme.primary
                },
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier
                    .combinedClickable(onClick = { onSelect(index) }, onLongClick = null)
                    .padding(horizontal = 4.dp, vertical = 4.dp),
            )
        }
    }
}

@Composable
private fun FolderList(
    entries: List<RemoteEntry>,
    selected: Set<String>,
    selectionMode: Boolean,
    onClick: (RemoteEntry) -> Unit,
    onLongClick: (RemoteEntry) -> Unit,
    modifier: Modifier = Modifier,
) {
    LazyColumn(
        modifier = modifier.fillMaxWidth(),
        contentPadding = PaddingValues(bottom = 24.dp),
    ) {
        items(entries, key = { it.path }) { entry ->
            FolderRow(
                entry = entry,
                isSelected = entry.path in selected,
                selectionMode = selectionMode,
                onClick = { onClick(entry) },
                onLongClick = { onLongClick(entry) },
            )
        }
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun FolderRow(
    entry: RemoteEntry,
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
            .padding(horizontal = 16.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(
            modifier = Modifier
                .size(38.dp)
                .background(MaterialTheme.colorScheme.surfaceVariant, MaterialTheme.shapes.small),
            contentAlignment = Alignment.Center,
        ) {
            Icon(
                imageVector = if (entry.isDir) Icons.Outlined.Folder else fileIcon(entry.name),
                contentDescription = null,
                tint = if (entry.isDir) {
                    MaterialTheme.colorScheme.primary
                } else {
                    MaterialTheme.colorScheme.onSurfaceVariant
                },
                modifier = Modifier.size(20.dp),
            )
        }
        Spacer(Modifier.width(12.dp))
        Column(modifier = Modifier.weight(1f)) {
            Text(
                text = entry.name,
                style = MaterialTheme.typography.titleSmall,
                color = MaterialTheme.colorScheme.onSurface,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Spacer(Modifier.height(2.dp))
            Text(
                text = if (entry.isDir) "文件夹" else FileHelper.formatFileSize(entry.size),
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        if (entry.isDir) {
            Icon(
                imageVector = Icons.AutoMirrored.Outlined.KeyboardArrowRight,
                contentDescription = null,
                tint = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.size(18.dp),
            )
        } else if (selectionMode) {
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

private fun fileIcon(name: String): ImageVector {
    val mime = FileHelper.guessMimeType(name)
    if (FileHelper.isApk(mime, name)) return Icons.Outlined.Android
    return when (FileHelper.fileCategory("", mime, name)) {
        FileCategory.IMAGE -> Icons.Outlined.Image
        FileCategory.VIDEO -> Icons.Outlined.Videocam
        FileCategory.DOCUMENT -> Icons.Outlined.Description
        FileCategory.ARCHIVE -> Icons.Outlined.FolderZip
        else -> Icons.AutoMirrored.Outlined.InsertDriveFile
    }
}
