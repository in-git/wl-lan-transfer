package com.example.ui.screens

import top.yukonga.miuix.kmp.theme.MiuixTheme

import com.example.R

import com.example.AppStrings

import android.content.Intent
import android.graphics.Bitmap
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.widget.Toast
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.Image
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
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
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.Folder
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.outlined.ArrowDropDown
import androidx.compose.material.icons.outlined.ArrowDownward
import androidx.compose.material.icons.outlined.ArrowUpward
import androidx.compose.material.icons.outlined.CheckBox
import androidx.compose.material.icons.outlined.Computer
import androidx.compose.material.icons.outlined.Download
import androidx.compose.material.icons.outlined.Folder
import androidx.compose.material.icons.outlined.GridView
import androidx.compose.material.icons.outlined.IosShare
import androidx.compose.material.icons.outlined.KeyboardArrowRight
import androidx.compose.material.icons.outlined.LinkOff
import androidx.compose.material.icons.outlined.RadioButtonUnchecked
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material.icons.outlined.SaveAlt
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material.icons.outlined.SelectAll
import androidx.compose.material.icons.outlined.Shield
import androidx.compose.material.icons.outlined.Smartphone
import androidx.compose.material.icons.outlined.Sort
import androidx.compose.material.icons.outlined.ViewList
import coil.compose.AsyncImage
import top.yukonga.miuix.kmp.basic.Checkbox
import top.yukonga.miuix.kmp.basic.CircularProgressIndicator
import top.yukonga.miuix.kmp.basic.HorizontalDivider
import top.yukonga.miuix.kmp.basic.Icon
import top.yukonga.miuix.kmp.basic.LinearProgressIndicator
import top.yukonga.miuix.kmp.basic.PopupPositionProvider
import top.yukonga.miuix.kmp.basic.Scaffold
import top.yukonga.miuix.kmp.basic.Surface
import top.yukonga.miuix.kmp.basic.Text
import top.yukonga.miuix.kmp.overlay.OverlayDialog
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
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.state.ToggleableState
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.DpOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.example.data.model.RemoteEntry
import com.example.network.RemoteAccessStatus
import com.example.ui.LanViewModel
import com.example.ui.chat.pressPosition
import com.example.ui.chat.secondaryClick
import com.example.ui.chat.toMenuOffset
import com.example.ui.components.FileKind
import com.example.ui.components.HigContextMenu
import com.example.ui.components.HigContextMenuItem
import com.example.ui.components.fileKindColor
import com.example.ui.components.fileKindIcon
import com.example.ui.components.fileKindOf
import com.example.ui.components.isAndroidPlatform
import com.example.ui.components.hig.HigButton
import com.example.ui.components.hig.HigButtonVariant
import com.example.ui.components.hig.HigEmptyState
import com.example.ui.components.hig.HigIconButton
import com.example.ui.components.hig.HigSearchField
import com.example.ui.theme.BorderColor
import com.example.ui.theme.ChatFileCardColor
import com.example.ui.theme.HigOfflineGray
import com.example.ui.theme.HigOnlineGreen
import com.example.ui.theme.HigShapes
import com.example.util.AccessRootsHelper
import com.example.util.FileHelper
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

private data class RemotePathNode(val name: String, val path: String)

private data class MigrateItem(val entry: RemoteEntry, val subDir: String)

private enum class SortField { SYSTEM, NAME, DATE, SIZE, TYPE }

private enum class RemoteViewMode { LIST, GRID }

private val FolderYellow = Color(0xFFFFC53D)

private val RemoteTimeFormat = SimpleDateFormat("yyyy/MM/dd HH:mm", Locale.getDefault())

private val GridDateFormat = SimpleDateFormat("yyyy/MM/dd", Locale.getDefault())

@Composable
fun RemoteAccessScreen(
    peerDeviceCode: String,
    viewModel: LanViewModel,
    onBack: () -> Unit,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val peer by viewModel.observePeer(peerDeviceCode).collectAsStateWithLifecycle(initialValue = null)
    val peerAliases by viewModel.peerAliases.collectAsStateWithLifecycle()
    val peerDisplayName = peer?.let { current ->
        peerAliases[current.deviceCode]?.takeIf { it.isNotBlank() }
            ?: current.nickname.takeIf { it.isNotBlank() }
            ?: AppStrings.get(R.string.label_unnamed_device)
    } ?: AppStrings.get(R.string.label_unnamed_device)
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
    var thumbnails by remember(peerDeviceCode) {
        mutableStateOf<Map<String, Any>>(emptyMap())
    }
    var selectedPaths by remember(peerDeviceCode) { mutableStateOf<Set<String>>(emptySet()) }
    var migrating by remember(peerDeviceCode) { mutableStateOf(false) }
    var migrateStatus by remember(peerDeviceCode) { mutableStateOf("") }
    var importPickerVisible by remember(peerDeviceCode) { mutableStateOf(false) }
    var importTargetPath by remember(peerDeviceCode) { mutableStateOf<String?>(null) }
    var importing by remember(peerDeviceCode) { mutableStateOf(false) }
    var importStatus by remember(peerDeviceCode) { mutableStateOf("") }
    var sortField by remember(peerDeviceCode) { mutableStateOf(SortField.DATE) }
    var sortAsc by remember(peerDeviceCode) { mutableStateOf(false) }
    var viewMode by remember(peerDeviceCode) { mutableStateOf(RemoteViewMode.LIST) }
    var query by remember(peerDeviceCode) { mutableStateOf("") }
    var searchActive by remember(peerDeviceCode) { mutableStateOf(false) }
    var reloadTick by remember(peerDeviceCode) { mutableStateOf(0) }
    var sortMenu by remember { mutableStateOf(false) }
    var orderMenu by remember { mutableStateOf(false) }
    val currentPath = pathStack.last().path
    val galleryStyle = peer?.isAndroidPlatform() == true &&
        (currentPath.startsWith(AccessRootsHelper.MEDIA_IMAGES) ||
            currentPath.startsWith(AccessRootsHelper.MEDIA_VIDEOS))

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

    LaunchedEffect(status, currentPath, reloadTick) {
        if (status != RemoteAccessStatus.GRANTED) return@LaunchedEffect
        loading = true
        error = null
        entries = emptyList()
        selectedPaths = emptySet()
        viewModel.listRemoteAccess(peerDeviceCode, currentPath)
            .onSuccess { entries = it.entries }
            .onFailure { error = it.message ?: AppStrings.get(R.string.status_read_directory_failed) }
        loading = false
    }

    LaunchedEffect(currentPath) {
        viewMode = if (galleryStyle) RemoteViewMode.GRID else RemoteViewMode.LIST
    }

    val visibleEntries = remember(entries, sortField, sortAsc, query) {
        val filtered = if (query.isBlank()) {
            entries
        } else {
            entries.filter { it.name.contains(query.trim(), ignoreCase = true) }
        }
        sortRemoteEntries(filtered, sortField, sortAsc)
    }
    val selectedFiles = visibleEntries.filter { !it.isDir && it.path in selectedPaths }
    val selectedFolders = visibleEntries.filter { it.isDir && it.path in selectedPaths }
    val importFolderPath = selectedFolders.firstOrNull()?.path ?: currentPath
    val canImport = importFolderPath.isNotBlank()
    val allSelected = visibleEntries.isNotEmpty() && visibleEntries.all { it.path in selectedPaths }

    val goUp = { if (pathStack.size > 1) pathStack = pathStack.dropLast(1) }
    val exitSelection = { selectedPaths = emptySet() }
    val handleBack = {
        when {
            selectedPaths.isNotEmpty() -> exitSelection()
            searchActive -> {
                searchActive = false
                query = ""
            }
            pathStack.size > 1 -> goUp()
            else -> onBack()
        }
    }
    BackHandler { handleBack() }

    fun toggleSelection(entry: RemoteEntry) {
        selectedPaths = if (entry.path in selectedPaths) {
            selectedPaths - entry.path
        } else {
            selectedPaths + entry.path
        }
    }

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
        withRemoteFile(entry, preview = false, fallback = AppStrings.get(R.string.status_download_failed)) {
            Toast.makeText(
                context,
                AppStrings.get(R.string.status_saved),
                Toast.LENGTH_SHORT,
            ).show()
        }
    }

    fun downloadSelected() {
        if (downloads.isNotEmpty() || selectedFiles.isEmpty()) return
        scope.launch {
            var done = 0
            var failed = 0
            selectedFiles.forEach { entry ->
                downloads = downloads + (entry.path to (0L to entry.size))
                val result = viewModel.downloadRemoteAccessFile(
                    peerDeviceCode = peerDeviceCode,
                    entry = entry,
                    onProgress = { current, total ->
                        downloads = downloads + (entry.path to (current to total))
                    },
                    preview = false,
                )
                downloads = downloads - entry.path
                if (result.isSuccess) done++ else failed++
            }
            exitSelection()
            Toast.makeText(
                context,
                AppStrings.get(R.string.status_downloaded, done, failed),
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

    fun loadThumbnail(entry: RemoteEntry) {
        if (thumbnails.containsKey(entry.path) || downloads.containsKey(entry.path)) return
        downloads = downloads + (entry.path to (0L to entry.size))
        scope.launch {
            val result = viewModel.downloadRemoteAccessFile(
                peerDeviceCode = peerDeviceCode,
                entry = entry,
                onProgress = { done, total ->
                    downloads = downloads + (entry.path to (done to total))
                },
                preview = true,
            )
            downloads = downloads - entry.path
            result.onSuccess { file ->
                val thumb = if (FileHelper.isVideoMimeOrExt("", entry.name)) {
                    withContext(Dispatchers.IO) {
                        val retriever = MediaMetadataRetriever()
                        try {
                            retriever.setDataSource(file.absolutePath)
                            retriever.getFrameAtTime(0L, MediaMetadataRetriever.OPTION_CLOSEST_SYNC)
                        } catch (_: Exception) {
                            null
                        } finally {
                            retriever.release()
                        }
                    } ?: file
                } else {
                    file
                }
                thumbnails = thumbnails + (entry.path to thumb)
            }
        }
    }

    suspend fun collectMigrateItems(
        path: String,
        relDir: String,
        out: MutableList<MigrateItem>,
    ) {
        val listing = viewModel.listRemoteAccess(peerDeviceCode, path).getOrNull() ?: return
        listing.entries.forEach { entry ->
            if (entry.isDir) {
                val childDir = if (relDir.isBlank()) entry.name else "$relDir/${entry.name}"
                collectMigrateItems(entry.path, childDir, out)
            } else {
                out += MigrateItem(entry, relDir)
            }
        }
    }

    suspend fun collectMigrationItems(): List<MigrateItem> {
        val out = mutableListOf<MigrateItem>()
        for (entry in entries) {
            if (entry.path !in selectedPaths) continue
            if (entry.isDir) {
                collectMigrateItems(entry.path, entry.name, out)
            } else {
                out += MigrateItem(entry, "")
            }
        }
        return out
    }

    suspend fun performMigration(items: List<MigrateItem>, treeUri: Uri) {
        if (migrating || items.isEmpty()) return
        runCatching {
            context.contentResolver.takePersistableUriPermission(
                treeUri,
                Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION,
            )
        }
        migrating = true
        var migrated = 0
        var failed = 0
        items.forEachIndexed { index, item ->
            migrateStatus = AppStrings.get(R.string.status_migrating, index + 1, items.size)
            val result = viewModel.downloadRemoteAccessFile(
                peerDeviceCode = peerDeviceCode,
                entry = item.entry,
                onProgress = { _, _ -> },
                preview = false,
            )
            val saved = result.fold(
                onSuccess = { file ->
                    val relative = if (item.subDir.isBlank()) {
                        item.entry.name
                    } else {
                        "${item.subDir}/${item.entry.name}"
                    }
                    val ok = withContext(Dispatchers.IO) {
                        FileHelper.writeFileToTree(
                            context,
                            treeUri,
                            relative,
                            file,
                            FileHelper.guessMimeType(item.entry.name),
                        )
                    }
                    file.delete()
                    ok
                },
                onFailure = { false },
            )
            if (saved) migrated++ else failed++
        }
        migrating = false
        migrateStatus = ""
        exitSelection()
        Toast.makeText(
            context,
            AppStrings.get(R.string.status_migrated, migrated, failed),
            Toast.LENGTH_SHORT,
        ).show()
    }

    var migrateTargetUri by remember(peerDeviceCode) { mutableStateOf<Uri?>(null) }
    val migrateDirLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.OpenDocumentTree(),
    ) { uri -> migrateTargetUri = uri }

    LaunchedEffect(migrateTargetUri) {
        val treeUri = migrateTargetUri ?: return@LaunchedEffect
        migrateTargetUri = null
        val items = collectMigrationItems()
        if (items.isEmpty()) {
            Toast.makeText(
                context,
                AppStrings.get(R.string.status_no_files),
                Toast.LENGTH_SHORT,
            ).show()
            return@LaunchedEffect
        }
        performMigration(items, treeUri)
    }

    val sortItems = listOf(
        SortField.SYSTEM,
        SortField.NAME,
        SortField.DATE,
        SortField.SIZE,
        SortField.TYPE,
    ).map { field ->
        HigContextMenuItem(
            icon = Icons.Outlined.Sort,
            label = sortFieldLabel(field),
            onClick = { sortField = field },
            accentColor = if (field == sortField) MiuixTheme.colorScheme.primary else null,
        )
    }
    val orderItems = listOf(true, false).map { asc ->
        HigContextMenuItem(
            icon = if (asc) Icons.Outlined.ArrowUpward else Icons.Outlined.ArrowDownward,
            label = sortOrderLabel(sortField, asc),
            onClick = { sortAsc = asc },
            accentColor = if (asc == sortAsc) MiuixTheme.colorScheme.primary else null,
        )
    }

    Scaffold(
        containerColor = MiuixTheme.colorScheme.background,
        contentWindowInsets = WindowInsets(0, 0, 0, 0),
    ) { _ ->
        val isWaiting = status == null || status == RemoteAccessStatus.REQUESTING
        Box(
            modifier = Modifier.fillMaxSize(),
            contentAlignment = Alignment.TopCenter,
        ) {
            if (isWaiting) {
                RemoteShareWaitingScreen(
                    onCancel = {
                        Toast.makeText(
                            context,
                            AppStrings.get(R.string.status_access_request_cancelled),
                            Toast.LENGTH_SHORT,
                        ).show()
                        onBack()
                    },
                    modifier = Modifier.widthIn(max = 680.dp),
                )
            } else {
            Column(
                modifier = Modifier
                    .widthIn(max = 680.dp)
                    .fillMaxSize(),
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
                        onClick = handleBack,
                        tint = MiuixTheme.colorScheme.onBackground,
                        iconSize = 22.dp,
                    )
                    Text(
                        text = if (selectedPaths.isNotEmpty()) {
                            AppStrings.get(R.string.label_selected_count, selectedPaths.size)
                        } else {
                            pathStack.last().name
                        },
                        style = MiuixTheme.textStyles.body2,
                        color = MiuixTheme.colorScheme.onBackground,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier
                            .weight(1f)
                            .padding(start = 4.dp),
                    )
                    if (status == RemoteAccessStatus.GRANTED) {
                        HigIconButton(
                            icon = Icons.Outlined.LinkOff,
                            contentDescription = AppStrings.get(R.string.action_disconnect),
                            onClick = onBack,
                            tint = MiuixTheme.colorScheme.error,
                        )
                    }
                }

                when (status) {
                    null, RemoteAccessStatus.REQUESTING -> Unit

                    RemoteAccessStatus.DENIED,
                    RemoteAccessStatus.FAILED,
                    RemoteAccessStatus.REVOKED,
                    -> ErrorContent(
                        message = access?.message ?: AppStrings.get(R.string.status_remote_unavailable),
                        onRetry = { peer?.let { viewModel.startRemoteAccess(it) } },
                        onBack = onBack,
                    )

                    RemoteAccessStatus.GRANTED -> Column(modifier = Modifier.fillMaxSize()) {
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(start = 10.dp, end = 6.dp, top = 2.dp, bottom = 2.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Box {
                                SortChip(
                                    text = sortFieldLabel(sortField),
                                    onClick = { sortMenu = true },
                                )
                                HigContextMenu(
                                    expanded = sortMenu,
                                    onDismiss = { sortMenu = false },
                                    items = sortItems,
                                    modifier = Modifier.padding(top = 28.dp),
                                )
                            }
                            Spacer(Modifier.width(4.dp))
                            Box {
                                SortChip(
                                    text = sortOrderLabel(sortField, sortAsc),
                                    onClick = { orderMenu = true },
                                )
                                HigContextMenu(
                                    expanded = orderMenu,
                                    onDismiss = { orderMenu = false },
                                    items = orderItems,
                                    modifier = Modifier.padding(top = 28.dp),
                                )
                            }
                            Spacer(Modifier.weight(1f))
                            HigIconButton(
                                icon = if (viewMode == RemoteViewMode.LIST) {
                                    Icons.Outlined.GridView
                                } else {
                                    Icons.Outlined.ViewList
                                },
                                contentDescription = AppStrings.get(R.string.action_toggle_view),
                                onClick = {
                                    viewMode = if (viewMode == RemoteViewMode.LIST) {
                                        RemoteViewMode.GRID
                                    } else {
                                        RemoteViewMode.LIST
                                    }
                                },
                                tint = MiuixTheme.colorScheme.onSurfaceVariantSummary,
                                iconSize = 20.dp,
                                modifier = Modifier.testTag("remote_view_toggle"),
                            )
                        }
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(horizontal = 10.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            RemoteActionButton(
                                icon = Icons.Outlined.Search,
                                label = AppStrings.get(R.string.action_search),
                                tint = if (searchActive) {
                                    MiuixTheme.colorScheme.primary
                                } else {
                                    MiuixTheme.colorScheme.onSurface
                                },
                                onClick = {
                                    searchActive = !searchActive
                                    if (!searchActive) query = ""
                                },
                                modifier = Modifier.weight(1f),
                            )
                            RemoteActionButton(
                                icon = if (allSelected) {
                                    Icons.Outlined.CheckBox
                                } else {
                                    Icons.Outlined.SelectAll
                                },
                                label = AppStrings.get(
                                    if (allSelected) {
                                        R.string.action_invert_selection
                                    } else {
                                        R.string.action_select_all
                                    },
                                ),
                                tint = if (allSelected) {
                                    MiuixTheme.colorScheme.primary
                                } else {
                                    MiuixTheme.colorScheme.onSurface
                                },
                                onClick = {
                                    selectedPaths = if (allSelected) {
                                        visibleEntries
                                            .filterNot { it.path in selectedPaths }
                                            .map { it.path }
                                            .toSet()
                                    } else {
                                        visibleEntries.map { it.path }.toSet()
                                    }
                                },
                                modifier = Modifier.weight(1f),
                            )
                            RemoteActionButton(
                                icon = Icons.Outlined.Refresh,
                                label = AppStrings.get(R.string.action_refresh),
                                onClick = { reloadTick++ },
                                modifier = Modifier.weight(1f),
                            )
                            RemoteActionButton(
                                icon = Icons.Outlined.SaveAlt,
                                label = AppStrings.get(R.string.action_migrate_short),
                                enabled = selectedPaths.isNotEmpty() && !migrating,
                                onClick = { migrateDirLauncher.launch(null) },
                                modifier = Modifier.weight(1f),
                            )
                            RemoteActionButton(
                                icon = Icons.Outlined.ArrowUpward,
                                label = AppStrings.get(R.string.action_migrate_in),
                                enabled = canImport && !migrating && !importing,
                                onClick = {
                                    if (canImport) {
                                        importTargetPath = importFolderPath
                                        importPickerVisible = true
                                    }
                                },
                                modifier = Modifier.weight(1f),
                            )
                        }
                        if (searchActive) {
                            HigSearchField(
                                value = query,
                                onValueChange = { query = it },
                                placeholder = AppStrings.get(R.string.hint_search_files),
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(horizontal = 16.dp, vertical = 6.dp),
                            )
                        }
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .horizontalScroll(rememberScrollState())
                                .padding(horizontal = 16.dp, vertical = 2.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            pathStack.forEachIndexed { index, node ->
                                if (index > 0) {
                                    Text(
                                        text = " / ",
                                        style = MiuixTheme.textStyles.footnote2,
                                        color = MiuixTheme.colorScheme.onSurfaceVariantSummary,
                                    )
                                }
                                val isCurrent = index == pathStack.lastIndex
                                Text(
                                    text = node.name,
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
                                            pathStack = pathStack.take(index + 1)
                                        }
                                        .padding(horizontal = 2.dp, vertical = 2.dp),
                                )
                            }
                        }
                        HorizontalDivider(
                            thickness = 0.5.dp,
                            color = BorderColor,
                        )
                        ListingContent(
                            entries = visibleEntries,
                            loading = loading,
                            error = error,
                            downloads = downloads,
                            viewMode = viewMode,
                            searching = query.isNotBlank(),
                            selectedPaths = selectedPaths,
                            thumbnails = thumbnails,
                            onLoadThumbnail = { entry -> loadThumbnail(entry) },
                            onEntryClick = { entry ->
                                if (entry.isDir) {
                                    pathStack =
                                        pathStack + RemotePathNode(entry.name, entry.path)
                                } else {
                                    openRemoteFile(entry)
                                }
                            },
                            onToggleSelect = { entry -> toggleSelection(entry) },
                            onDownload = { entry -> startDownload(entry) },
                            onShare = { entry -> shareRemoteFile(entry) },
                            onSaveAs = { entry ->
                                saveAsEntry = entry
                                saveAsLauncher.launch(entry.name)
                            },
                            modifier = Modifier.weight(1f),
                        )
                        if (selectedPaths.isNotEmpty()) {
                            Surface(color = MiuixTheme.colorScheme.surface) {
                                Column {
                                    HorizontalDivider(
                                        thickness = 0.5.dp,
                                        color = BorderColor,
                                    )
                                    Row(
                                        modifier = Modifier
                                            .fillMaxWidth()
                                            .navigationBarsPadding()
                                            .padding(horizontal = 16.dp, vertical = 10.dp),
                                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                                    ) {
                                        SelectionAction(
                                            text = AppStrings.get(R.string.action_download),
                                            enabled = selectedFiles.isNotEmpty() && downloads.isEmpty(),
                                            primary = false,
                                            onClick = { downloadSelected() },
                                            modifier = Modifier.weight(1f),
                                        )
                                    }
                                }
                            }
                        }
                    }
                }
            }
            }
        }
    }

    if (migrating) {
        OverlayDialog(
            show = true,
            title = AppStrings.get(R.string.action_migrate_short),
            onDismissRequest = {},
        ) {
            Text(
                text = migrateStatus,
                style = MiuixTheme.textStyles.body2,
                color = MiuixTheme.colorScheme.onSurfaceVariantSummary,
            )
        }
    }

    if (importing) {
        OverlayDialog(
            show = true,
            title = AppStrings.get(R.string.action_migrate_in),
            onDismissRequest = {},
        ) {
            Text(
                text = importStatus,
                style = MiuixTheme.textStyles.body2,
                color = MiuixTheme.colorScheme.onSurfaceVariantSummary,
            )
        }
    }

    if (importPickerVisible) {
        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(MiuixTheme.colorScheme.background),
        ) {
            LocalFilePickerScreen(
                peerDeviceCode = peerDeviceCode,
                viewModel = viewModel,
                onBack = {
                    importPickerVisible = false
                    importTargetPath = null
                },
                onSent = {
                    importPickerVisible = false
                    importTargetPath = null
                },
                importMode = true,
                onImport = { uris ->
                    importing = true
                    importStatus = AppStrings.get(R.string.status_importing, 0, uris.size)
                    val targetPath = importTargetPath ?: currentPath
                    scope.launch {
                        var success = 0
                        var failed = 0
                        uris.forEachIndexed { index, uri ->
                            val result = viewModel.importRemoteAccessFile(
                                peerDeviceCode,
                                targetPath,
                                uri,
                            ) { _, _ -> }
                            if (result.isSuccess) success++ else failed++
                            importStatus = AppStrings.get(R.string.status_importing, index + 1, uris.size)
                        }
                        importing = false
                        Toast.makeText(
                            context,
                            AppStrings.get(R.string.status_imported, success, failed),
                            Toast.LENGTH_SHORT,
                        ).show()
                    }
                },
            )
        }
    }
}

@Composable
private fun RemoteActionButton(
    icon: ImageVector,
    label: String,
    onClick: () -> Unit,
    tint: Color = MiuixTheme.colorScheme.onSurface,
    enabled: Boolean = true,
    modifier: Modifier = Modifier,
) {
    val contentColor = if (enabled) tint else HigOfflineGray
    Column(
        modifier = modifier
            .clip(HigShapes.medium)
            .clickable(enabled = enabled, onClick = onClick)
            .padding(vertical = 6.dp, horizontal = 2.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Icon(
            imageVector = icon,
            contentDescription = label,
            tint = contentColor,
            modifier = Modifier.size(22.dp),
        )
        Spacer(Modifier.height(3.dp))
        Text(
            text = label,
            fontSize = 15.5.sp,
            color = contentColor,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

@Composable
private fun SortChip(
    text: String,
    onClick: () -> Unit,
) {
    Row(
        modifier = Modifier
            .clip(HigShapes.xsmall)
            .clickable(onClick = onClick)
            .padding(start = 6.dp, end = 2.dp, top = 6.dp, bottom = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            text = text,
            style = MiuixTheme.textStyles.footnote1,
            color = MiuixTheme.colorScheme.onSurfaceVariantSummary,
            maxLines = 1,
        )
        Icon(
            imageVector = Icons.Outlined.ArrowDropDown,
            contentDescription = null,
            tint = MiuixTheme.colorScheme.onSurfaceVariantSummary,
            modifier = Modifier.size(16.dp),
        )
    }
}

@Composable
private fun SelectionAction(
    text: String,
    enabled: Boolean,
    primary: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val colors = MiuixTheme.colorScheme
    Surface(
        onClick = onClick,
        enabled = enabled,
        shape = HigShapes.small,
        color = if (primary) colors.primary else colors.surfaceVariant,
        contentColor = if (primary) colors.onPrimary else colors.onSurface,
        modifier = modifier.height(38.dp),
    ) {
        Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            Text(
                text = text,
                fontSize = 15.5.sp,
                fontWeight = FontWeight.Normal,
                maxLines = 1,
            )
        }
    }
}

private enum class WaitingStepState { DONE, ACTIVE, UPCOMING }

@Composable
private fun WaitingContent(
    peerName: String,
    peerIsAndroid: Boolean,
    peerOnline: Boolean,
    onCancel: () -> Unit,
) {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .navigationBarsPadding()
            .padding(horizontal = 24.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Column(
            modifier = Modifier
                .weight(1f)
                .fillMaxWidth(),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.Center,
        ) {
            WaitingVisual()
            Spacer(Modifier.height(20.dp))
            Text(
                text = AppStrings.get(R.string.status_waiting_authorization_ellipsis),
                fontSize = 17.sp,
                fontWeight = FontWeight.SemiBold,
                color = MiuixTheme.colorScheme.onBackground,
                textAlign = TextAlign.Center,
            )
            Spacer(Modifier.height(14.dp))
            WaitingPeerChip(
                peerName = peerName,
                peerIsAndroid = peerIsAndroid,
                peerOnline = peerOnline,
            )
            Spacer(Modifier.height(26.dp))
            WaitingSteps()
        }
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .height(52.dp)
                .clip(RoundedCornerShape(16.dp))
                .background(ChatFileCardColor.copy(alpha = 0.9f))
                .border(1.dp, BorderColor, RoundedCornerShape(16.dp))
                .clickable(onClick = onCancel),
            contentAlignment = Alignment.Center,
        ) {
            Text(
                text = AppStrings.get(R.string.action_cancel_request),
                fontSize = 15.5.sp,
                fontWeight = FontWeight.Normal,
                color = MiuixTheme.colorScheme.onSurface,
            )
        }
        Spacer(Modifier.height(16.dp))
    }
}

@Composable
private fun WaitingPeerChip(
    peerName: String,
    peerIsAndroid: Boolean,
    peerOnline: Boolean,
) {
    val chipShape = RoundedCornerShape(50)
    Row(
        modifier = Modifier
            .clip(chipShape)
            .background(ChatFileCardColor.copy(alpha = 0.82f))
            .border(0.5.dp, BorderColor, chipShape)
            .padding(start = 10.dp, end = 14.dp, top = 8.dp, bottom = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(
            modifier = Modifier
                .size(26.dp)
                .clip(RoundedCornerShape(9.dp))
                .background(MiuixTheme.colorScheme.primary.copy(alpha = 0.12f)),
            contentAlignment = Alignment.Center,
        ) {
            Icon(
                imageVector = if (peerIsAndroid) Icons.Outlined.Smartphone else Icons.Outlined.Computer,
                contentDescription = null,
                tint = MiuixTheme.colorScheme.primary,
                modifier = Modifier.size(15.dp),
            )
        }
        Spacer(Modifier.width(9.dp))
        Text(
            text = peerName,
            fontSize = 15.5.sp,
            color = MiuixTheme.colorScheme.onSurface,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.widthIn(max = 220.dp),
        )
        Spacer(Modifier.width(8.dp))
        Box(
            modifier = Modifier
                .size(7.dp)
                .clip(CircleShape)
                .background(if (peerOnline) HigOnlineGreen else HigOfflineGray),
        )
    }
}

@Composable
private fun WaitingSteps(modifier: Modifier = Modifier) {
    Row(
        modifier = modifier
            .widthIn(max = 268.dp)
            .fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
    ) {
        WaitingStep(
            label = AppStrings.get(R.string.status_sent),
            state = WaitingStepState.DONE,
            leftLine = false,
            rightLine = true,
        )
        WaitingStep(
            label = AppStrings.get(R.string.label_step_waiting_auth),
            state = WaitingStepState.ACTIVE,
            leftLine = true,
            rightLine = true,
        )
        WaitingStep(
            label = AppStrings.get(R.string.label_step_start_access),
            state = WaitingStepState.UPCOMING,
            leftLine = true,
            rightLine = false,
        )
    }
}

@Composable
private fun RowScope.WaitingStep(
    label: String,
    state: WaitingStepState,
    leftLine: Boolean,
    rightLine: Boolean,
) {
    val colors = MiuixTheme.colorScheme
    val done = state == WaitingStepState.DONE
    val active = state == WaitingStepState.ACTIVE
    val lineDoneColor = colors.primary.copy(alpha = 0.34f)
    val lineIdleColor = BorderColor
    Column(
        modifier = Modifier.weight(1f),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .height(17.dp),
            contentAlignment = Alignment.Center,
        ) {
            if (leftLine) {
                Box(
                    modifier = Modifier
                        .align(Alignment.CenterStart)
                        .fillMaxWidth(0.5f)
                        .height(1.dp)
                        .background(if (done || active) lineDoneColor else lineIdleColor),
                )
            }
            if (rightLine) {
                Box(
                    modifier = Modifier
                        .align(Alignment.CenterEnd)
                        .fillMaxWidth(0.5f)
                        .height(1.dp)
                        .background(if (done) lineDoneColor else lineIdleColor),
                )
            }
            if (active) {
                Box(
                    modifier = Modifier
                        .size(17.dp)
                        .clip(CircleShape)
                        .background(colors.primary.copy(alpha = 0.14f)),
                )
            }
            Box(
                modifier = Modifier
                    .size(9.dp)
                    .clip(CircleShape)
                    .background(if (done || active) colors.primary else colors.surfaceVariant)
                    .border(1.dp, if (done || active) colors.primary else BorderColor, CircleShape),
            )
        }
        Spacer(Modifier.height(1.dp))
        Text(
            text = label,
            fontSize = 13.5.sp,
            fontWeight = if (active) FontWeight.SemiBold else FontWeight.Normal,
            color = when {
                active -> colors.primary
                done -> colors.onSurface
                else -> colors.onSurfaceVariantSummary
            },
            maxLines = 1,
        )
    }
}

@Composable
internal fun WaitingVisual(modifier: Modifier = Modifier) {
    val colors = MiuixTheme.colorScheme
    val transition = rememberInfiniteTransition(label = "waiting_visual")
    val breathe by transition.animateFloat(
        initialValue = 0.97f,
        targetValue = 1.025f,
        animationSpec = infiniteRepeatable(
            animation = tween(durationMillis = 1800, easing = FastOutSlowInEasing),
            repeatMode = RepeatMode.Reverse,
        ),
        label = "ring_breathe",
    )
    val coreScale by transition.animateFloat(
        initialValue = 0.98f,
        targetValue = 1.02f,
        animationSpec = infiniteRepeatable(
            animation = tween(durationMillis = 1400, easing = FastOutSlowInEasing),
            repeatMode = RepeatMode.Reverse,
        ),
        label = "core_breathe",
    )
    val orbit by transition.animateFloat(
        initialValue = 0f,
        targetValue = 360f,
        animationSpec = infiniteRepeatable(
            animation = tween(durationMillis = 12000, easing = LinearEasing),
            repeatMode = RepeatMode.Restart,
        ),
        label = "orbit",
    )
    Box(
        modifier = modifier.size(224.dp),
        contentAlignment = Alignment.Center,
    ) {
        Box(
            modifier = Modifier
                .size(214.dp)
                .graphicsLayer {
                    scaleX = breathe
                    scaleY = breathe
                }
                .clip(CircleShape)
                .border(1.dp, colors.primary.copy(alpha = 0.13f), CircleShape),
        )
        Box(
            modifier = Modifier
                .size(164.dp)
                .graphicsLayer {
                    scaleX = breathe
                    scaleY = breathe
                }
                .clip(CircleShape)
                .background(colors.primary.copy(alpha = 0.035f))
                .border(1.dp, colors.primary.copy(alpha = 0.13f), CircleShape),
        )
        Box(
            modifier = Modifier
                .size(118.dp)
                .clip(CircleShape)
                .background(colors.primary.copy(alpha = 0.06f))
                .border(1.dp, colors.primary.copy(alpha = 0.1f), CircleShape),
        )
        repeat(2) { index ->
            val progress by transition.animateFloat(
                initialValue = 0f,
                targetValue = 1f,
                animationSpec = infiniteRepeatable(
                    animation = tween(
                        durationMillis = 2800,
                        delayMillis = index * 1400,
                        easing = FastOutSlowInEasing,
                    ),
                    repeatMode = RepeatMode.Restart,
                ),
                label = "waiting_pulse_$index",
            )
            Box(
                modifier = Modifier
                    .size(126.dp)
                    .graphicsLayer {
                        val scale = 0.84f + 0.88f * progress
                        scaleX = scale
                        scaleY = scale
                        alpha = (1f - progress) * 0.7f
                    }
                    .clip(CircleShape)
                    .border(1.5.dp, colors.primary.copy(alpha = 0.42f), CircleShape),
            )
        }
        Box(
            modifier = Modifier
                .size(164.dp)
                .graphicsLayer { rotationZ = orbit },
        ) {
            Box(
                modifier = Modifier
                    .align(Alignment.TopCenter)
                    .offset(y = (-3).dp)
                    .size(6.dp)
                    .clip(CircleShape)
                    .background(colors.primary.copy(alpha = 0.5f)),
            )
            Box(
                modifier = Modifier
                    .align(Alignment.TopStart)
                    .offset(x = 18.dp, y = 132.dp)
                    .size(4.dp)
                    .clip(CircleShape)
                    .background(colors.primary.copy(alpha = 0.28f)),
            )
        }
        val coreShape = RoundedCornerShape(21.dp)
        Box(
            modifier = Modifier
                .size(72.dp)
                .graphicsLayer {
                    scaleX = coreScale
                    scaleY = coreScale
                }
                .shadow(
                    elevation = 16.dp,
                    shape = coreShape,
                    ambientColor = colors.primary.copy(alpha = 0.35f),
                    spotColor = colors.primary.copy(alpha = 0.45f),
                )
                .clip(coreShape)
                .background(
                    Brush.linearGradient(
                        listOf(Color(0xFF0A84FF), Color(0xFF007AFF), Color(0xFF0066D6)),
                    ),
                ),
            contentAlignment = Alignment.Center,
        ) {
            Icon(
                imageVector = Icons.Outlined.Smartphone,
                contentDescription = null,
                tint = Color.White,
                modifier = Modifier.size(31.dp),
            )
        }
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
    viewMode: RemoteViewMode,
    searching: Boolean,
    selectedPaths: Set<String>,
    thumbnails: Map<String, Any>,
    onLoadThumbnail: (RemoteEntry) -> Unit,
    onEntryClick: (RemoteEntry) -> Unit,
    onToggleSelect: (RemoteEntry) -> Unit,
    onDownload: (RemoteEntry) -> Unit,
    onShare: (RemoteEntry) -> Unit,
    onSaveAs: (RemoteEntry) -> Unit,
    modifier: Modifier = Modifier,
) {
    when {
        loading -> Box(
            modifier = modifier.fillMaxSize(),
            contentAlignment = Alignment.Center,
        ) {
            CircularProgressIndicator()
        }

        error != null -> HigEmptyState(
            icon = Icons.Outlined.Shield,
            title = AppStrings.get(R.string.status_read_directory_failed),
            description = error,
            modifier = modifier.fillMaxSize(),
        )

        entries.isEmpty() -> HigEmptyState(
            icon = Icons.Outlined.Folder,
            title = AppStrings.get(
                if (searching) R.string.empty_no_match else R.string.empty_folder,
            ),
            description = AppStrings.get(R.string.empty_no_content),
            modifier = modifier.fillMaxSize(),
        )

        viewMode == RemoteViewMode.GRID -> LazyVerticalGrid(
            modifier = modifier.fillMaxSize(),
            columns = GridCells.Fixed(3),
            contentPadding = PaddingValues(horizontal = 12.dp, vertical = 12.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalArrangement = Arrangement.spacedBy(18.dp),
        ) {
            items(entries, key = { it.path }) { entry ->
                GalleryEntryCell(
                    entry = entry,
                    progress = downloads[entry.path],
                    thumbnail = thumbnails[entry.path],
                    selected = entry.path in selectedPaths,
                    onToggleSelect = { onToggleSelect(entry) },
                    onLoadThumbnail = { onLoadThumbnail(entry) },
                    onClick = { onEntryClick(entry) },
                    onDownload = { onDownload(entry) },
                    onShare = { onShare(entry) },
                    onSaveAs = { onSaveAs(entry) },
                )
            }
        }

        else -> LazyColumn(modifier = modifier.fillMaxSize()) {
            itemsIndexed(entries, key = { _, entry -> entry.path }) { index, entry ->
                RemoteEntryRow(
                    entry = entry,
                    progress = downloads[entry.path],
                    selected = entry.path in selectedPaths,
                    onClick = { onEntryClick(entry) },
                    onToggleSelect = { onToggleSelect(entry) },
                    onDownload = { onDownload(entry) },
                    onShare = { onShare(entry) },
                    onSaveAs = { onSaveAs(entry) },
                )
                if (index < entries.lastIndex) {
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

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun GalleryEntryCell(
    entry: RemoteEntry,
    progress: Pair<Long, Long>?,
    thumbnail: Any?,
    selected: Boolean,
    onToggleSelect: () -> Unit,
    onLoadThumbnail: () -> Unit,
    onClick: () -> Unit,
    onDownload: () -> Unit,
    onShare: () -> Unit,
    onSaveAs: () -> Unit,
) {
    val kind = fileKindOf("", entry.name)
    var menuExpanded by remember { mutableStateOf(false) }
    var menuOffset by remember { mutableStateOf(DpOffset.Zero) }
    val density = LocalDensity.current
    val isVideo = kind == FileKind.Video
    val menuItems = listOf(
        HigContextMenuItem(
            icon = Icons.Outlined.Download,
            label = AppStrings.get(R.string.action_download),
            onClick = onDownload,
        ),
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
    LaunchedEffect(entry.path) {
        val printable = kind == FileKind.Image || kind == FileKind.Video
        if (!entry.isDir && printable && thumbnail == null) onLoadThumbnail()
    }
    val dateText = if (entry.modified > 0L) GridDateFormat.format(Date(entry.modified)) else null
    val metaText = when {
        progress != null -> progressText(progress)
        entry.isDir && entry.childCount >= 0 -> AppStrings.get(R.string.label_item_count, entry.childCount)
        entry.isDir -> null
        else -> FileHelper.formatFileSize(entry.size)
    }
    Box {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .clip(HigShapes.medium)
                .pressPosition { menuOffset = with(density) { toMenuOffset(it) } }
                .secondaryClick {
                    menuOffset = with(density) { toMenuOffset(it) }
                    if (!entry.isDir) menuExpanded = true
                }
                .combinedClickable(
                    enabled = progress == null,
                    onClick = onClick,
                    onLongClick = if (entry.isDir) null else { { menuExpanded = true } },
                )
                .padding(vertical = 4.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Box(
                modifier = Modifier.size(84.dp),
                contentAlignment = Alignment.Center,
            ) {
                when {
                    entry.isDir -> FolderGlyph()

                    thumbnail is File -> AsyncImage(
                        model = thumbnail,
                        contentDescription = null,
                        modifier = Modifier
                            .fillMaxSize()
                            .clip(RoundedCornerShape(12.dp)),
                        contentScale = ContentScale.Crop,
                    )

                    thumbnail is Bitmap -> Image(
                        bitmap = thumbnail.asImageBitmap(),
                        contentDescription = null,
                        modifier = Modifier
                            .fillMaxSize()
                            .clip(RoundedCornerShape(12.dp)),
                        contentScale = ContentScale.Crop,
                    )

                    else -> Box(
                        modifier = Modifier
                            .size(68.dp)
                            .clip(RoundedCornerShape(14.dp))
                            .background(MiuixTheme.colorScheme.surfaceVariant),
                        contentAlignment = Alignment.Center,
                    ) {
                        Icon(
                            imageVector = fileKindIcon(kind),
                            contentDescription = null,
                            tint = fileKindColor(kind),
                            modifier = Modifier.size(34.dp),
                        )
                    }
                }
                if (isVideo && thumbnail != null) {
                    Box(
                        modifier = Modifier
                            .size(32.dp)
                            .clip(CircleShape)
                            .background(Color.Black.copy(alpha = 0.35f)),
                        contentAlignment = Alignment.Center,
                    ) {
                        Icon(
                            imageVector = Icons.Filled.PlayArrow,
                            contentDescription = null,
                            tint = Color.White,
                            modifier = Modifier.size(20.dp),
                        )
                    }
                }
                Checkbox(
                    state = if (selected) ToggleableState.On else ToggleableState.Off,
                    onClick = onToggleSelect,
                    enabled = progress == null,
                    modifier = Modifier
                        .align(Alignment.TopStart)
                        .graphicsLayer {
                            scaleX = 0.72f
                            scaleY = 0.72f
                        }
                        .testTag("remote_entry_select"),
                )
            }
            if (progress != null) {
                Spacer(Modifier.height(6.dp))
                LinearProgressIndicator(
                    progress = if (progress.second > 0L) {
                        (progress.first.toFloat() / progress.second).coerceIn(0f, 1f)
                    } else {
                        0f
                    },
                    modifier = Modifier
                        .width(64.dp)
                        .height(3.dp),
                )
            }
            Spacer(Modifier.height(8.dp))
            Text(
                text = entry.name,
                fontSize = 15.sp,
                fontWeight = FontWeight.SemiBold,
                color = if (selected) MiuixTheme.colorScheme.primary else MiuixTheme.colorScheme.onSurface,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                textAlign = TextAlign.Center,
                modifier = Modifier.padding(horizontal = 4.dp),
            )
            if (dateText != null) {
                Spacer(Modifier.height(2.dp))
                Text(
                    text = dateText,
                    fontSize = 12.5.sp,
                    color = MiuixTheme.colorScheme.onSurfaceVariantSummary,
                    maxLines = 1,
                    textAlign = TextAlign.Center,
                )
            }
            if (metaText != null) {
                Spacer(Modifier.height(1.dp))
                Text(
                    text = metaText,
                    fontSize = 12.5.sp,
                    color = MiuixTheme.colorScheme.onSurfaceVariantSummary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    textAlign = TextAlign.Center,
                )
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

@Composable
private fun FolderGlyph(modifier: Modifier = Modifier) {
    Box(modifier = modifier.size(width = 68.dp, height = 54.dp)) {
        Box(
            modifier = Modifier
                .align(Alignment.TopStart)
                .padding(top = 2.dp)
                .size(width = 30.dp, height = 15.dp)
                .clip(RoundedCornerShape(topStart = 5.dp, topEnd = 5.dp))
                .background(Color(0xFFF1B233)),
        )
        Box(
            modifier = Modifier
                .align(Alignment.BottomStart)
                .fillMaxWidth()
                .height(44.dp)
                .clip(RoundedCornerShape(7.dp))
                .background(
                    Brush.verticalGradient(listOf(Color(0xFFFFDB64), Color(0xFFF7BD3D))),
                ),
        )
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun RemoteEntryRow(
    entry: RemoteEntry,
    progress: Pair<Long, Long>?,
    selected: Boolean,
    onClick: () -> Unit,
    onToggleSelect: () -> Unit,
    onDownload: () -> Unit,
    onShare: () -> Unit,
    onSaveAs: () -> Unit,
) {
    val kind = fileKindOf("", entry.name)
    var menuExpanded by remember { mutableStateOf(false) }
    var menuOffset by remember { mutableStateOf(DpOffset.Zero) }
    val density = LocalDensity.current
    val menuItems = listOf(
        HigContextMenuItem(
            icon = Icons.Outlined.Download,
            label = AppStrings.get(R.string.action_download),
            onClick = onDownload,
        ),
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
    val subtitle = when {
        progress != null -> progressText(progress)
        entry.modified > 0L -> RemoteTimeFormat.format(Date(entry.modified))
        entry.isDir -> AppStrings.get(R.string.label_folder)
        else -> FileHelper.formatFileSize(entry.size)
    }
    val trailing = when {
        entry.isDir && entry.childCount >= 0 ->
            AppStrings.get(R.string.label_item_count, entry.childCount)
        entry.isDir -> ""
        else -> FileHelper.formatFileSize(entry.size)
    }
    Box {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .pressPosition { menuOffset = with(density) { toMenuOffset(it) } }
                .secondaryClick {
                    menuOffset = with(density) { toMenuOffset(it) }
                    if (!entry.isDir) menuExpanded = true
                }
                .combinedClickable(
                    enabled = progress == null,
                    onClick = onClick,
                    onLongClick = if (entry.isDir) null else { { menuExpanded = true } },
                )
                .background(
                    if (selected) MiuixTheme.colorScheme.primary.copy(alpha = 0.08f) else Color.Transparent,
                )
                .heightIn(min = 64.dp)
                .padding(horizontal = 16.dp, vertical = 9.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Box(
                modifier = Modifier
                    .size(22.dp)
                    .clip(CircleShape)
                    .clickable { onToggleSelect() }
                    .testTag("remote_entry_select"),
                contentAlignment = Alignment.Center,
            ) {
                Icon(
                    imageVector = if (selected) {
                        Icons.Filled.CheckCircle
                    } else {
                        Icons.Outlined.RadioButtonUnchecked
                    },
                    contentDescription = AppStrings.get(R.string.action_select),
                    tint = if (selected) {
                        MiuixTheme.colorScheme.primary
                    } else {
                        MiuixTheme.colorScheme.outline
                    },
                    modifier = Modifier.size(20.dp),
                )
            }
            Spacer(Modifier.width(12.dp))
            Icon(
                imageVector = if (entry.isDir) Icons.Filled.Folder else fileKindIcon(kind),
                contentDescription = null,
                tint = if (entry.isDir) FolderYellow else fileKindColor(kind),
                modifier = Modifier.size(if (entry.isDir) 38.dp else 28.dp),
            )
            Spacer(Modifier.width(16.dp))
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = entry.name,
                    fontSize = 15.5.sp,
                    color = MiuixTheme.colorScheme.onSurface,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                Spacer(Modifier.height(3.dp))
                Text(
                    text = subtitle,
                    style = MiuixTheme.textStyles.footnote2,
                    color = MiuixTheme.colorScheme.onSurfaceVariantSummary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                if (progress != null) {
                    Spacer(Modifier.height(4.dp))
                    val total = progress.second
                    LinearProgressIndicator(
                        progress = if (total > 0L) {
                            (progress.first.toFloat() / total).coerceIn(0f, 1f)
                        } else {
                            0f
                        },
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
            }
            Spacer(Modifier.width(8.dp))
            if (trailing.isNotBlank()) {
                Text(
                    text = trailing,
                    style = MiuixTheme.textStyles.footnote2,
                    color = MiuixTheme.colorScheme.onSurfaceVariantSummary,
                    maxLines = 1,
                )
            }
            if (entry.isDir) {
                Spacer(Modifier.width(4.dp))
                Icon(
                    imageVector = Icons.Outlined.KeyboardArrowRight,
                    contentDescription = null,
                    tint = MiuixTheme.colorScheme.onSurfaceVariantSummary,
                    modifier = Modifier.size(18.dp),
                )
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

private fun sortRemoteEntries(
    entries: List<RemoteEntry>,
    field: SortField,
    asc: Boolean,
): List<RemoteEntry> {
    if (field == SortField.SYSTEM) return entries
    val base: Comparator<RemoteEntry> = when (field) {
        SortField.NAME -> compareBy(String.CASE_INSENSITIVE_ORDER) { it.name }
        SortField.DATE -> compareBy { it.modified }
        SortField.SIZE -> compareBy { it.size }
        SortField.TYPE -> compareBy(String.CASE_INSENSITIVE_ORDER) {
            it.name.substringAfterLast('.', "")
        }
        SortField.SYSTEM -> compareBy(String.CASE_INSENSITIVE_ORDER) { it.name }
    }
    return entries.sortedWith(
        compareByDescending<RemoteEntry> { it.isDir }.then(if (asc) base else base.reversed()),
    )
}

private fun sortFieldLabel(field: SortField): String = AppStrings.get(
    when (field) {
        SortField.SYSTEM -> R.string.sort_system
        SortField.NAME -> R.string.sort_name
        SortField.DATE -> R.string.sort_date
        SortField.SIZE -> R.string.sort_size
        SortField.TYPE -> R.string.sort_type
    }
)

private fun sortOrderLabel(field: SortField, asc: Boolean): String = AppStrings.get(
    when (field) {
        SortField.SYSTEM, SortField.NAME -> {
            if (asc) R.string.sort_name_asc else R.string.sort_name_desc
        }
        SortField.DATE -> {
            if (asc) R.string.sort_date_asc else R.string.sort_date_desc
        }
        SortField.SIZE -> {
            if (asc) R.string.sort_size_asc else R.string.sort_size_desc
        }
        SortField.TYPE -> {
            if (asc) R.string.sort_type_asc else R.string.sort_type_desc
        }
    }
)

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
