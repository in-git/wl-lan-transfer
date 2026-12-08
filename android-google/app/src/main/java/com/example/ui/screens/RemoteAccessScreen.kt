package com.example.ui.screens

import com.example.R

import com.example.AppStrings

import android.content.Intent
import android.net.Uri
import android.widget.Toast
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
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
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Download
import androidx.compose.material.icons.outlined.Folder
import androidx.compose.material.icons.outlined.Home
import androidx.compose.material.icons.outlined.IosShare
import androidx.compose.material.icons.outlined.KeyboardArrowRight
import androidx.compose.material.icons.outlined.KeyboardArrowUp
import androidx.compose.material.icons.outlined.SaveAlt
import androidx.compose.material.icons.outlined.Shield
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.DpOffset
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.example.data.model.RemoteEntry
import com.example.network.RemoteAccessStatus
import com.example.ui.LanViewModel
import com.example.ui.chat.pressPosition
import com.example.ui.chat.secondaryClick
import com.example.ui.chat.toMenuOffset
import com.example.ui.components.HigContextMenu
import com.example.ui.components.HigContextMenuItem
import com.example.ui.components.fileKindColor
import com.example.ui.components.fileKindIcon
import com.example.ui.components.fileKindOf
import com.example.ui.components.hig.HigButton
import com.example.ui.components.hig.HigButtonVariant
import com.example.ui.components.hig.HigEmptyState
import com.example.ui.components.hig.HigIconButton
import com.example.ui.components.hig.HigToolbar
import com.example.ui.theme.HigShapes
import com.example.util.FileHelper
import java.io.File
import java.util.Locale
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

private data class RemotePathNode(val name: String, val path: String)

@Composable
fun RemoteAccessScreen(
    peerDeviceCode: String,
    viewModel: LanViewModel,
    onBack: () -> Unit,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val peer by viewModel.observePeer(peerDeviceCode).collectAsStateWithLifecycle(initialValue = null)
    val accessMap by viewModel.remoteAccess.collectAsStateWithLifecycle()
    val access = accessMap[peerDeviceCode]
    val status = access?.status

    var pathStack by remember(peerDeviceCode) {
        mutableStateOf(listOf(RemotePathNode(AppStrings.get(R.string.label_remote_files), "")))
    }
    var entries by remember(peerDeviceCode) { mutableStateOf<List<RemoteEntry>>(emptyList()) }
    var loading by remember(peerDeviceCode) { mutableStateOf(false) }
    var error by remember(peerDeviceCode) { mutableStateOf<String?>(null) }
    var downloads by remember(peerDeviceCode) {
        mutableStateOf<Map<String, Pair<Long, Long>>>(emptyMap())
    }
    val currentPath = pathStack.last().path

    // 会话建立后出现断线、拒绝、撤销等异常，统一提示并返回聊天
    var hadSession by remember(peerDeviceCode) { mutableStateOf(false) }
    LaunchedEffect(status) {
        when (status) {
            null -> if (hadSession) {
                Toast.makeText(
                    context,
                    AppStrings.get(R.string.status_remote_access_peer_offline),
                    Toast.LENGTH_SHORT,
                ).show()
                onBack()
            }
            RemoteAccessStatus.DENIED,
            RemoteAccessStatus.FAILED,
            RemoteAccessStatus.REVOKED -> {
                Toast.makeText(
                    context,
                    access.message ?: AppStrings.get(R.string.status_remote_unavailable),
                    Toast.LENGTH_SHORT,
                ).show()
                onBack()
            }
            else -> hadSession = true
        }
    }

    LaunchedEffect(peer?.deviceCode) {
        peer?.let { viewModel.startRemoteAccess(it) }
    }

    DisposableEffect(peerDeviceCode) {
        onDispose { viewModel.stopRemoteAccess(peerDeviceCode) }
    }

    LaunchedEffect(status, currentPath) {
        if (status != RemoteAccessStatus.GRANTED) return@LaunchedEffect
        loading = true
        error = null
        entries = emptyList()
        viewModel.listRemoteAccess(peerDeviceCode, currentPath)
            .onSuccess { entries = it.entries }
            .onFailure { error = it.message ?: AppStrings.get(R.string.status_read_directory_failed) }
        loading = false
    }

    val goUp = { if (pathStack.size > 1) pathStack = pathStack.dropLast(1) }
    BackHandler { if (pathStack.size > 1) goUp() else onBack() }

    fun withRemoteFile(
        entry: RemoteEntry,
        preview: Boolean,
        fallback: String,
        onFile: (File) -> Unit,
    ) {
        if (downloads.containsKey(entry.path)) return
        downloads = downloads + (entry.path to (0L to entry.size))
        scope.launch {
            val result = viewModel.downloadRemoteAccessFile(
                peerDeviceCode = peerDeviceCode,
                entry = entry,
                onProgress = { done, total ->
                    downloads = downloads + (entry.path to (done to total))
                },
                preview = preview,
            )
            downloads = downloads - entry.path
            result.onSuccess(onFile).onFailure { failure ->
                Toast.makeText(
                    context,
                    failure.message ?: fallback,
                    Toast.LENGTH_SHORT,
                ).show()
            }
        }
    }

    fun openRemoteFile(entry: RemoteEntry) {
        withRemoteFile(entry, preview = true, fallback = AppStrings.get(R.string.status_preview_failed)) { file ->
            val opened = FileHelper.openLocalFile(
                context,
                file.absolutePath,
                FileHelper.guessMimeType(entry.name),
            )
            if (!opened) {
                Toast.makeText(
                    context,
                    AppStrings.get(R.string.hint_tap_download_to_save),
                    Toast.LENGTH_SHORT,
                ).show()
            }
        }
    }

    fun startDownload(entry: RemoteEntry) {
        withRemoteFile(entry, preview = false, fallback = AppStrings.get(R.string.status_download_failed)) { file ->
            Toast.makeText(
                context,
                AppStrings.get(R.string.status_saved),
                Toast.LENGTH_SHORT,
            ).show()
        }
    }

    fun shareRemoteFile(entry: RemoteEntry) {
        withRemoteFile(entry, preview = true, fallback = AppStrings.get(R.string.status_share_failed)) { file ->
            val uri = FileHelper.localFileUri(context, file.absolutePath)
            if (uri == null) {
                Toast.makeText(context, AppStrings.get(R.string.status_cannot_share_file), Toast.LENGTH_SHORT).show()
                return@withRemoteFile
            }
            val intent = Intent(Intent.ACTION_SEND).apply {
                type = FileHelper.guessMimeType(entry.name)
                putExtra(Intent.EXTRA_STREAM, uri)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            runCatching {
                context.startActivity(Intent.createChooser(intent, AppStrings.get(R.string.action_share_file)))
            }.onFailure {
                Toast.makeText(context, AppStrings.get(R.string.empty_no_shareable_apps), Toast.LENGTH_SHORT).show()
            }
        }
    }

    var saveAsEntry by remember(peerDeviceCode) { mutableStateOf<RemoteEntry?>(null) }

    fun saveRemoteFileAs(entry: RemoteEntry, target: Uri) {
        withRemoteFile(entry, preview = true, fallback = AppStrings.get(R.string.status_save_failed)) { file ->
            scope.launch {
                val saved = withContext(Dispatchers.IO) {
                    runCatching {
                        context.contentResolver.openOutputStream(target)?.use { output ->
                            file.inputStream().use { input -> input.copyTo(output) }
                            true
                        } ?: false
                    }.getOrDefault(false)
                }
                Toast.makeText(
                    context,
                    if (saved) AppStrings.get(R.string.status_saved) else AppStrings.get(R.string.status_save_failed),
                    Toast.LENGTH_SHORT,
                ).show()
            }
        }
    }

    val saveAsLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.CreateDocument("*/*"),
    ) { uri ->
        val entry = saveAsEntry
        saveAsEntry = null
        if (uri != null && entry != null) {
            saveRemoteFileAs(entry, uri)
        }
    }

    Scaffold(
        containerColor = MaterialTheme.colorScheme.background,
        contentWindowInsets = WindowInsets(0, 0, 0, 0),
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
                    title = pathStack.last().name,
                    onBack = { if (pathStack.size > 1) goUp() else onBack() },
                    leading = if (pathStack.size > 1) {
                        {
                            HigIconButton(
                                icon = Icons.Outlined.Home,
                                contentDescription = AppStrings.get(R.string.action_back_to_remote_home),
                                onClick = { pathStack = pathStack.take(1) },
                            )
                        }
                    } else {
                        null
                    },
                )
                when (status) {
                    null, RemoteAccessStatus.REQUESTING -> WaitingContent(
                        onCancel = onBack,
                    )

                    RemoteAccessStatus.DENIED,
                    RemoteAccessStatus.FAILED,
                    RemoteAccessStatus.REVOKED,
                    -> ErrorContent(
                        message = access?.message ?: AppStrings.get(R.string.status_remote_unavailable),
                        onRetry = { peer?.let { viewModel.startRemoteAccess(it) } },
                        onBack = onBack,
                    )

                    RemoteAccessStatus.GRANTED -> Column(modifier = Modifier.fillMaxSize()) {
                        if (pathStack.size > 1) {
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clickable { goUp() }
                                    .padding(horizontal = 16.dp, vertical = 10.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Icon(
                                    imageVector = Icons.Outlined.KeyboardArrowUp,
                                    contentDescription = null,
                                    tint = MaterialTheme.colorScheme.primary,
                                    modifier = Modifier.size(18.dp),
                                )
                                Spacer(Modifier.width(6.dp))
                                Text(
                                    text = AppStrings.get(R.string.action_up_one_level),
                                    style = MaterialTheme.typography.labelLarge,
                                    color = MaterialTheme.colorScheme.primary,
                                )
                            }
                        }
                        ListingContent(
                            entries = entries,
                            loading = loading,
                            error = error,
                            downloads = downloads,
                            onEntryClick = { entry ->
                                if (entry.isDir) {
                                    pathStack = pathStack + RemotePathNode(entry.name, entry.path)
                                } else {
                                    openRemoteFile(entry)
                                }
                            },
                            onDownload = { entry -> startDownload(entry) },
                            onShare = { entry -> shareRemoteFile(entry) },
                            onSaveAs = { entry ->
                                saveAsEntry = entry
                                saveAsLauncher.launch(entry.name)
                            },
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun WaitingContent(onCancel: () -> Unit) {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(32.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        CircularProgressIndicator(color = MaterialTheme.colorScheme.primary)
        Spacer(Modifier.height(16.dp))
        Text(
            text = AppStrings.get(R.string.status_waiting_authorization_ellipsis),
            style = MaterialTheme.typography.titleMedium,
            color = MaterialTheme.colorScheme.onSurface,
        )
        Spacer(Modifier.height(6.dp))
        Text(
            text = AppStrings.get(R.string.status_waiting_authorization),
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        Spacer(Modifier.height(20.dp))
        HigButton(
            text = AppStrings.get(R.string.action_cancel),
            onClick = onCancel,
            variant = HigButtonVariant.Secondary,
        )
    }
}

@Composable
private fun ErrorContent(
    message: String,
    onRetry: () -> Unit,
    onBack: () -> Unit,
) {
    HigEmptyState(
        icon = Icons.Outlined.Shield,
        title = message,
        description = AppStrings.get(R.string.hint_ask_reauthorize),
        modifier = Modifier.fillMaxSize(),
        action = {
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                HigButton(
                    text = AppStrings.get(R.string.action_back),
                    onClick = onBack,
                    variant = HigButtonVariant.Secondary,
                )
                HigButton(text = AppStrings.get(R.string.action_retry), onClick = onRetry)
            }
        },
    )
}

@Composable
private fun ListingContent(
    entries: List<RemoteEntry>,
    loading: Boolean,
    error: String?,
    downloads: Map<String, Pair<Long, Long>>,
    onEntryClick: (RemoteEntry) -> Unit,
    onDownload: (RemoteEntry) -> Unit,
    onShare: (RemoteEntry) -> Unit,
    onSaveAs: (RemoteEntry) -> Unit,
) {
    when {
        loading -> Box(
            modifier = Modifier.fillMaxSize(),
            contentAlignment = Alignment.Center,
        ) {
            CircularProgressIndicator(color = MaterialTheme.colorScheme.primary)
        }

        error != null -> HigEmptyState(
            icon = Icons.Outlined.Shield,
            title = AppStrings.get(R.string.status_read_directory_failed),
            description = error,
            modifier = Modifier.fillMaxSize(),
        )

        entries.isEmpty() -> HigEmptyState(
            icon = Icons.Outlined.Folder,
            title = AppStrings.get(R.string.empty_folder),
            description = AppStrings.get(R.string.empty_no_content),
            modifier = Modifier.fillMaxSize(),
        )

        else -> LazyColumn(
            modifier = Modifier.fillMaxSize(),
            contentPadding = PaddingValues(horizontal = 12.dp, vertical = 6.dp),
            verticalArrangement = Arrangement.spacedBy(2.dp),
        ) {
            items(entries, key = { it.path }) { entry ->
                RemoteEntryRow(
                    entry = entry,
                    progress = downloads[entry.path],
                    onClick = { onEntryClick(entry) },
                    onDownload = { onDownload(entry) },
                    onShare = { onShare(entry) },
                    onSaveAs = { onSaveAs(entry) },
                )
            }
        }
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun RemoteEntryRow(
    entry: RemoteEntry,
    progress: Pair<Long, Long>?,
    onClick: () -> Unit,
    onDownload: () -> Unit,
    onShare: () -> Unit,
    onSaveAs: () -> Unit,
) {
    val kind = fileKindOf("", entry.name)
    var menuExpanded by remember { mutableStateOf(false) }
    var menuOffset by remember { mutableStateOf(DpOffset.Zero) }
    val density = LocalDensity.current
    val onLongClick: (() -> Unit)? = if (entry.isDir) {
        null
    } else {
        { menuExpanded = true }
    }
    val menuItems = listOf(
        HigContextMenuItem(
            icon = Icons.Outlined.IosShare,
            label = AppStrings.get(R.string.action_share),
            onClick = onShare,
        ),
        HigContextMenuItem(
            icon = Icons.Outlined.SaveAlt,
            label = AppStrings.get(R.string.action_save_as),
            onClick = onSaveAs,
        ),
    )
    Box {
        Surface(
            shape = HigShapes.small,
            color = MaterialTheme.colorScheme.surface,
            border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
            modifier = Modifier
                .fillMaxWidth()
                .clip(HigShapes.small)
                .pressPosition { menuOffset = with(density) { toMenuOffset(it) } }
                .secondaryClick {
                    menuOffset = with(density) { toMenuOffset(it) }
                    if (!entry.isDir) menuExpanded = true
                }
                .combinedClickable(
                    enabled = progress == null,
                    onClick = onClick,
                    onLongClick = onLongClick,
                ),
        ) {
            Row(
            modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(
                imageVector = if (entry.isDir) Icons.Outlined.Folder else fileKindIcon(kind),
                contentDescription = null,
                tint = if (entry.isDir) {
                    MaterialTheme.colorScheme.primary
                } else {
                    fileKindColor(kind)
                },
                modifier = Modifier.size(22.dp),
            )
            Spacer(Modifier.width(10.dp))
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = entry.name,
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurface,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                Spacer(Modifier.height(2.dp))
                Text(
                    text = when {
                        entry.isDir -> AppStrings.get(R.string.label_folder)
                        progress != null -> progressText(progress)
                        else -> AppStrings.get(R.string.hint_tap_preview_size, FileHelper.formatFileSize(entry.size))
                    },
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                if (!entry.isDir && progress != null) {
                    Spacer(Modifier.height(4.dp))
                    val total = progress.second
                    val ratio = if (total > 0L) {
                        (progress.first.toFloat() / total).coerceIn(0f, 1f)
                    } else {
                        0f
                    }
                    LinearProgressIndicator(
                        progress = { ratio },
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
            }
            Spacer(Modifier.width(8.dp))
            if (entry.isDir) {
                Icon(
                    imageVector = Icons.Outlined.KeyboardArrowRight,
                    contentDescription = null,
                    tint = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.size(18.dp),
                )
            } else if (progress == null) {
                Row(
                    modifier = Modifier
                        .clip(HigShapes.small)
                        .background(MaterialTheme.colorScheme.primary.copy(alpha = 0.10f))
                        .clickable(onClick = onDownload)
                        .padding(horizontal = 10.dp, vertical = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(
                        imageVector = Icons.Outlined.Download,
                        contentDescription = AppStrings.get(R.string.action_download),
                        tint = MaterialTheme.colorScheme.primary,
                        modifier = Modifier.size(16.dp),
                    )
                    Spacer(Modifier.width(4.dp))
                    Text(
                        text = AppStrings.get(R.string.action_download),
                        style = MaterialTheme.typography.labelMedium,
                        color = MaterialTheme.colorScheme.primary,
                    )
                }
            }
        }
        }
        HigContextMenu(
            expanded = menuExpanded,
            onDismiss = { menuExpanded = false },
            offset = menuOffset,
            items = menuItems,
        )
    }
}

private fun progressText(progress: Pair<Long, Long>): String {
    val done = progress.first
    val total = progress.second
    return if (total > 0L) {
        String.format(
            Locale.US,
            "%d%% · %s",
            (done * 100L / total).toInt(),
            FileHelper.formatFileSize(total),
        )
    } else {
        AppStrings.get(R.string.status_downloading_size, FileHelper.formatFileSize(done))
    }
}
