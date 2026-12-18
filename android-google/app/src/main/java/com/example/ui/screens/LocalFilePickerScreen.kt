package com.example.ui.screens

import top.yukonga.miuix.kmp.theme.MiuixTheme

import com.example.AppStrings
import com.example.R

import android.Manifest
import android.content.ContentUris
import android.content.Context
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.MediaStore
import android.widget.Toast
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items as gridItems
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.outlined.Search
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
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.state.ToggleableState
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import coil.compose.AsyncImage
import com.example.ui.LanViewModel
import com.example.ui.components.AlbumVideoThumbnail
import com.example.ui.components.FileKind
import com.example.ui.components.fileKindColor
import com.example.ui.components.fileKindIcon
import com.example.ui.components.fileKindOf
import com.example.ui.components.formatDuration
import com.example.ui.components.hig.HigButton
import com.example.ui.components.hig.HigButtonSize
import com.example.ui.components.hig.HigIconButton
import com.example.ui.components.hig.HigSearchField
import com.example.ui.components.hig.HigToolbar
import com.example.ui.settings.SettingsCard
import com.example.ui.theme.BorderColor
import com.example.ui.theme.HigShapes
import com.example.ui.theme.QqHeaderBackground
import com.example.util.FileHelper
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import top.yukonga.miuix.kmp.basic.Checkbox
import top.yukonga.miuix.kmp.basic.CircularProgressIndicator
import top.yukonga.miuix.kmp.basic.HorizontalDivider
import top.yukonga.miuix.kmp.basic.Icon
import top.yukonga.miuix.kmp.basic.Surface
import top.yukonga.miuix.kmp.basic.Text

private enum class LocalCategory {
    ALL,
    PHOTO,
    VIDEO,
    AUDIO,
    DOCUMENT,
    APK,
}

private data class LocalFileItem(
    val uri: Uri,
    val name: String,
    val size: Long,
    val mime: String,
    val date: Long,
    val kind: FileKind,
    val durationMs: Long = 0L,
)

private val LocalTimeFormat = SimpleDateFormat("yyyy/MM/dd", Locale.getDefault())

private fun requiredFilePermissions(): Array<String> =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        arrayOf(
            Manifest.permission.READ_MEDIA_IMAGES,
            Manifest.permission.READ_MEDIA_VIDEO,
            Manifest.permission.READ_MEDIA_AUDIO,
        )
    } else {
        arrayOf(Manifest.permission.READ_EXTERNAL_STORAGE)
    }

private fun hasFilePermission(context: Context): Boolean =
    requiredFilePermissions().all {
        ContextCompat.checkSelfPermission(context, it) == PackageManager.PERMISSION_GRANTED
    }

private fun loadLocalFiles(context: Context, category: LocalCategory): List<LocalFileItem> {
    val collection = when (category) {
        LocalCategory.ALL, LocalCategory.DOCUMENT, LocalCategory.APK ->
            MediaStore.Files.getContentUri("external")
        LocalCategory.PHOTO -> MediaStore.Images.Media.EXTERNAL_CONTENT_URI
        LocalCategory.VIDEO -> MediaStore.Video.Media.EXTERNAL_CONTENT_URI
        LocalCategory.AUDIO -> MediaStore.Audio.Media.EXTERNAL_CONTENT_URI
    }
    val projection = mutableListOf(
        MediaStore.MediaColumns._ID,
        MediaStore.MediaColumns.DISPLAY_NAME,
        MediaStore.MediaColumns.SIZE,
        MediaStore.MediaColumns.MIME_TYPE,
        MediaStore.MediaColumns.DATE_MODIFIED,
    )
    if (category == LocalCategory.VIDEO) {
        projection.add(MediaStore.Video.Media.DURATION)
    }
    val result = linkedMapOf<String, LocalFileItem>()
    try {
        context.contentResolver.query(
            collection,
            projection.toTypedArray(),
            null,
            null,
            "${MediaStore.MediaColumns.DATE_MODIFIED} DESC",
        )?.use { cursor ->
            val idIndex = cursor.getColumnIndex(MediaStore.MediaColumns._ID)
            val nameIndex = cursor.getColumnIndex(MediaStore.MediaColumns.DISPLAY_NAME)
            val sizeIndex = cursor.getColumnIndex(MediaStore.MediaColumns.SIZE)
            val mimeIndex = cursor.getColumnIndex(MediaStore.MediaColumns.MIME_TYPE)
            val dateIndex = cursor.getColumnIndex(MediaStore.MediaColumns.DATE_MODIFIED)
            val durationIndex = cursor.getColumnIndex(MediaStore.Video.Media.DURATION)
            if (idIndex < 0 || nameIndex < 0) return@use
            while (cursor.moveToNext()) {
                val name = cursor.getString(nameIndex).orEmpty()
                if (name.isBlank()) continue
                val mime = if (mimeIndex >= 0) cursor.getString(mimeIndex).orEmpty() else ""
                val kind = fileKindOf(mime, name)
                val accepted = when (category) {
                    LocalCategory.ALL -> true
                    LocalCategory.PHOTO -> mime.startsWith("image/") || kind == FileKind.Image
                    LocalCategory.VIDEO -> mime.startsWith("video/") || kind == FileKind.Video
                    LocalCategory.AUDIO -> mime.startsWith("audio/") || kind == FileKind.Audio
                    LocalCategory.APK -> kind == FileKind.Apk || name.endsWith(".apk", true)
                    LocalCategory.DOCUMENT -> kind !in setOf(
                        FileKind.Image,
                        FileKind.Video,
                        FileKind.Audio,
                        FileKind.Apk,
                    )
                }
                if (!accepted) continue
                val id = cursor.getLong(idIndex)
                val uri = ContentUris.withAppendedId(collection, id)
                val size = if (sizeIndex >= 0 && !cursor.isNull(sizeIndex)) {
                    cursor.getLong(sizeIndex)
                } else {
                    0L
                }
                val date = if (dateIndex >= 0 && !cursor.isNull(dateIndex)) {
                    cursor.getLong(dateIndex)
                } else {
                    0L
                }
                val duration = if (durationIndex >= 0 && !cursor.isNull(durationIndex)) {
                    cursor.getLong(durationIndex)
                } else {
                    0L
                }
                result.putIfAbsent(uri.toString(), LocalFileItem(uri, name, size, mime, date, kind, duration))
            }
        }
    } catch (_: SecurityException) {
        return emptyList()
    }
    return result.values.toList()
}

@Composable
fun LocalFilePickerScreen(
    peerDeviceCode: String,
    viewModel: LanViewModel,
    onBack: () -> Unit,
    onSent: () -> Unit,
    importMode: Boolean = false,
    onImport: (List<Uri>) -> Unit = {},
) {
    val context = LocalContext.current
    val peer by viewModel.observePeer(peerDeviceCode).collectAsStateWithLifecycle(initialValue = null)
    var category by remember {
        mutableStateOf(if (importMode) LocalCategory.PHOTO else LocalCategory.ALL)
    }
    var query by rememberSaveable { mutableStateOf("") }
    var searchActive by rememberSaveable { mutableStateOf(false) }
    var items by remember { mutableStateOf<List<LocalFileItem>>(emptyList()) }
    var loading by remember { mutableStateOf(true) }
    var selected by remember { mutableStateOf<Set<String>>(emptySet()) }
    var hasPermission by remember { mutableStateOf(hasFilePermission(context)) }

    val permissionLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestMultiplePermissions(),
    ) { result -> hasPermission = result.values.all { it } }

    LaunchedEffect(hasPermission, category) {
        selected = emptySet()
        if (!hasPermission) {
            permissionLauncher.launch(requiredFilePermissions())
            return@LaunchedEffect
        }
        loading = true
        items = withContext(Dispatchers.IO) { loadLocalFiles(context, category) }
        loading = false
    }

    val visibleItems = remember(items, query) {
        if (query.isBlank()) {
            items
        } else {
            items.filter { it.name.contains(query.trim(), ignoreCase = true) }
        }
    }
    val selectedItems = visibleItems.filter { it.uri.toString() in selected }
    val gridMode = category == LocalCategory.PHOTO || category == LocalCategory.VIDEO
    val toggleItem: (LocalFileItem) -> Unit = { item ->
        val key = item.uri.toString()
        selected = if (key in selected) selected - key else selected + key
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(MiuixTheme.colorScheme.background),
    ) {
        if (searchActive) {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(QqHeaderBackground)
                    .statusBarsPadding(),
            ) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(64.dp)
                        .padding(horizontal = 16.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    HigSearchField(
                        value = query,
                        onValueChange = { query = it },
                        placeholder = AppStrings.get(R.string.hint_search_files),
                        modifier = Modifier.weight(1f),
                    )
                    Spacer(Modifier.width(6.dp))
                    Text(
                        text = AppStrings.get(R.string.action_cancel),
                        fontSize = 15.5.sp,
                        color = MiuixTheme.colorScheme.primary,
                        modifier = Modifier
                            .clip(RoundedCornerShape(8.dp))
                            .clickable {
                                query = ""
                                searchActive = false
                            }
                            .padding(horizontal = 6.dp, vertical = 8.dp),
                    )
                }
            }
        } else {
            HigToolbar(
                title = AppStrings.get(R.string.label_local_files),
                onBack = onBack,
                trailing = {
                    HigIconButton(
                        icon = Icons.Outlined.Search,
                        contentDescription = AppStrings.get(R.string.hint_search_files),
                        onClick = { searchActive = true },
                        tint = MiuixTheme.colorScheme.onSurface,
                    )
                },
            )
        }

        Column(
            modifier = Modifier
                .weight(1f)
                .fillMaxWidth()
                .padding(horizontal = 20.dp),
        ) {
            SettingsCard {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(vertical = 4.dp),
                ) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .horizontalScroll(rememberScrollState())
                            .padding(horizontal = 12.dp, vertical = 6.dp),
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        LocalCategory.values().forEach { value ->
                            LocalCategoryChip(
                                text = when (value) {
                                    LocalCategory.ALL -> AppStrings.get(R.string.label_all)
                                    LocalCategory.PHOTO -> AppStrings.get(R.string.label_photos)
                                    LocalCategory.VIDEO -> AppStrings.get(R.string.label_videos)
                                    LocalCategory.AUDIO -> AppStrings.get(R.string.label_audio)
                                    LocalCategory.DOCUMENT -> AppStrings.get(R.string.label_documents)
                                    LocalCategory.APK -> AppStrings.get(R.string.label_apk)
                                },
                                selected = category == value,
                                onClick = { category = value },
                            )
                        }
                    }
                }
            }
            Spacer(Modifier.height(12.dp))

            when {
                !hasPermission -> Box(
                    modifier = Modifier
                        .weight(1f)
                        .fillMaxWidth(),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(
                        text = AppStrings.get(R.string.error_no_file_permission),
                        style = MiuixTheme.textStyles.body2,
                        color = MiuixTheme.colorScheme.onSurfaceVariantSummary,
                    )
                }

                loading -> Box(
                    modifier = Modifier
                        .weight(1f)
                        .fillMaxWidth(),
                    contentAlignment = Alignment.Center,
                ) {
                    Column(horizontalAlignment = Alignment.CenterHorizontally) {
                        CircularProgressIndicator()
                        Spacer(Modifier.size(10.dp))
                        Text(
                            text = AppStrings.get(R.string.status_loading),
                            style = MiuixTheme.textStyles.footnote1,
                            color = MiuixTheme.colorScheme.onSurfaceVariantSummary,
                        )
                    }
                }

                visibleItems.isEmpty() -> Box(
                    modifier = Modifier
                        .weight(1f)
                        .fillMaxWidth(),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(
                        text = AppStrings.get(R.string.empty_no_match),
                        style = MiuixTheme.textStyles.body2,
                        color = MiuixTheme.colorScheme.onSurfaceVariantSummary,
                    )
                }

                gridMode -> LazyVerticalGrid(
                    columns = GridCells.Fixed(4),
                    modifier = Modifier
                        .weight(1f)
                        .fillMaxWidth(),
                    contentPadding = PaddingValues(top = 14.dp, bottom = 28.dp),
                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                    verticalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    gridItems(visibleItems, key = { it.uri.toString() }) { item ->
                        LocalMediaCell(
                            item = item,
                            selected = item.uri.toString() in selected,
                            onClick = { toggleItem(item) },
                        )
                    }
                }

                else -> Surface(
                    shape = RoundedCornerShape(16.dp),
                    color = MiuixTheme.colorScheme.surface,
                    modifier = Modifier
                        .weight(1f)
                        .fillMaxWidth(),
                ) {
                    LazyColumn(
                        modifier = Modifier.fillMaxWidth(),
                        contentPadding = PaddingValues(bottom = 12.dp),
                    ) {
                        itemsIndexed(visibleItems, key = { _, item -> item.uri.toString() }) { index, item ->
                            LocalFileRow(
                                item = item,
                                selected = item.uri.toString() in selected,
                                onToggle = { toggleItem(item) },
                            )
                            if (index != visibleItems.lastIndex) {
                                HorizontalDivider(
                                    modifier = Modifier.padding(start = 72.dp),
                                    thickness = 0.5.dp,
                                    color = BorderColor,
                                )
                            }
                        }
                    }
                }
            }
        }

        HorizontalDivider(thickness = 0.5.dp, color = BorderColor)
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 20.dp, vertical = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                text = AppStrings.get(R.string.label_selected_count, selectedItems.size),
                style = MiuixTheme.textStyles.footnote1,
                color = MiuixTheme.colorScheme.onSurfaceVariantSummary,
                modifier = Modifier.weight(1f),
            )
            HigButton(
                text = AppStrings.get(
                    if (importMode) R.string.action_import_confirm else R.string.action_send,
                ),
                onClick = {
                    val target = peer
                    if (target == null || selectedItems.isEmpty()) return@HigButton
                    val uris = selectedItems.map { it.uri }
                    if (importMode) {
                        onImport(uris)
                    } else {
                        viewModel.sendUris(target, uris)
                    }
                    onSent()
                },
                enabled = peer != null && selectedItems.isNotEmpty(),
                size = HigButtonSize.Default,
            )
        }
    }
}

@Composable
private fun LocalCategoryChip(
    text: String,
    selected: Boolean,
    onClick: () -> Unit,
) {
    Text(
        text = text,
        fontSize = 15.5.sp,
        fontWeight = FontWeight.Normal,
        color = if (selected) {
            MiuixTheme.colorScheme.onPrimary
        } else {
            MiuixTheme.colorScheme.onSurfaceVariantSummary
        },
        modifier = Modifier
            .clip(RoundedCornerShape(10.dp))
            .background(
                if (selected) {
                    MiuixTheme.colorScheme.primary
                } else {
                    MiuixTheme.colorScheme.surfaceVariant
                },
            )
            .clickable(onClick = onClick)
            .padding(horizontal = 12.dp, vertical = 7.dp),
    )
}

@Composable
private fun LocalFileRow(
    item: LocalFileItem,
    selected: Boolean,
    onToggle: () -> Unit,
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clickable(onClick = onToggle)
            .heightIn(min = 58.dp)
            .padding(horizontal = 16.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(
            modifier = Modifier.size(40.dp),
            contentAlignment = Alignment.Center,
        ) {
            if (item.kind == FileKind.Image || item.kind == FileKind.Video) {
                AsyncImage(
                    model = item.uri,
                    contentDescription = null,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier
                        .size(38.dp)
                        .clip(HigShapes.xsmall)
                        .border(0.5.dp, BorderColor, HigShapes.xsmall),
                )
            } else {
                Icon(
                    imageVector = fileKindIcon(item.kind),
                    contentDescription = null,
                    tint = fileKindColor(item.kind),
                    modifier = Modifier.size(28.dp),
                )
            }
        }
        Spacer(Modifier.width(14.dp))
        val timeText = if (item.date > 0) {
            LocalTimeFormat.format(Date(item.date * 1000))
        } else {
            AppStrings.get(R.string.label_unknown)
        }
        Column(modifier = Modifier.weight(1f)) {
            Text(
                text = item.name,
                fontSize = 15.5.sp,
                color = MiuixTheme.colorScheme.onSurface,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Spacer(Modifier.height(2.dp))
            Text(
                text = "${FileHelper.formatFileSize(item.size)} · $timeText",
                fontSize = 15.5.sp,
                color = MiuixTheme.colorScheme.onSurfaceVariantSummary,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
        Spacer(Modifier.width(8.dp))
        Checkbox(
            state = if (selected) ToggleableState.On else ToggleableState.Off,
            onClick = onToggle,
        )
    }
}

@Composable
private fun LocalMediaCell(
    item: LocalFileItem,
    selected: Boolean,
    onClick: () -> Unit,
) {
    Box(
        modifier = Modifier
            .aspectRatio(1f)
            .clip(HigShapes.xsmall)
            .background(MiuixTheme.colorScheme.surfaceVariant)
            .clickable(onClick = onClick),
    ) {
        if (item.kind == FileKind.Video) {
            AlbumVideoThumbnail(uri = item.uri)
            Text(
                text = formatDuration(item.durationMs),
                color = Color.White,
                fontSize = 15.5.sp,
                modifier = Modifier
                    .align(Alignment.BottomStart)
                    .padding(start = 4.dp, bottom = 4.dp),
            )
        } else {
            AsyncImage(
                model = item.uri,
                contentDescription = null,
                contentScale = ContentScale.Crop,
                modifier = Modifier.fillMaxSize(),
            )
        }
        Box(
            modifier = Modifier
                .align(Alignment.BottomEnd)
                .padding(6.dp)
                .size(22.dp)
                .clip(CircleShape)
                .background(
                    if (selected) {
                        MiuixTheme.colorScheme.primary
                    } else {
                        Color.Black.copy(alpha = 0.18f)
                    },
                )
                .border(
                    width = 1.5.dp,
                    color = if (selected) MiuixTheme.colorScheme.primary else Color.White,
                    shape = CircleShape,
                ),
            contentAlignment = Alignment.Center,
        ) {
            if (selected) {
                Icon(
                    imageVector = Icons.Filled.Check,
                    contentDescription = AppStrings.get(R.string.label_selected),
                    tint = Color.White,
                    modifier = Modifier.size(14.dp),
                )
            }
        }
    }
}
