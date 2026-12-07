package com.example.ui.components

import com.example.R

import com.example.AppStrings

import android.Manifest
import android.content.ContentUris
import android.content.Context
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.drawable.ColorDrawable
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.os.Build
import android.provider.MediaStore
import android.view.Gravity
import android.view.Window
import android.view.WindowManager
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.PhotoLibrary
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.DialogWindowProvider
import androidx.core.content.ContextCompat
import coil.compose.AsyncImage
import com.example.ui.components.hig.HigButton
import com.example.ui.components.hig.HigButtonSize
import com.example.ui.components.hig.HigButtonVariant
import com.example.ui.components.hig.HigEmptyState
import com.example.ui.components.hig.HigIconButton
import com.example.ui.theme.HigShapes
import java.util.Locale
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

private const val MAX_ALBUM_ITEMS = 300

private data class AlbumItem(
    val uri: Uri,
    val isVideo: Boolean,
    val durationMs: Long,
    val dateAdded: Long,
)

@Composable
fun AlbumPickerDialog(
    onDismiss: () -> Unit,
    onSend: (List<Uri>) -> Unit,
) {
    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(
            usePlatformDefaultWidth = false,
            decorFitsSystemWindows = false,
        ),
    ) {
        val view = LocalView.current
        val dialogWindow = remember(view) { (view.parent as? DialogWindowProvider)?.window }
        val backgroundColor = MaterialTheme.colorScheme.surface.toArgb()
        SideEffect { dialogWindow?.prepareAlbumPickerWindow(backgroundColor) }
        AlbumPickerScreen(onDismiss = onDismiss, onSend = onSend)
    }
}

@Composable
private fun AlbumPickerScreen(
    onDismiss: () -> Unit,
    onSend: (List<Uri>) -> Unit,
) {
    val context = LocalContext.current
    val permissions = remember { requiredMediaPermissions() }
    var hasPermission by remember {
        mutableStateOf(
            permissions.all {
                ContextCompat.checkSelfPermission(context, it) == PackageManager.PERMISSION_GRANTED
            },
        )
    }
    var permissionRequested by remember { mutableStateOf(false) }
    val permissionLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestMultiplePermissions(),
    ) { result ->
        hasPermission = permissions.all { result[it] == true }
    }

    LaunchedEffect(Unit) {
        if (!hasPermission && !permissionRequested) {
            permissionRequested = true
            permissionLauncher.launch(permissions)
        }
    }

    var items by remember { mutableStateOf<List<AlbumItem>>(emptyList()) }
    LaunchedEffect(hasPermission) {
        if (hasPermission) {
            items = loadAlbumItems(context)
        }
    }

    val selected = remember { mutableStateListOf<AlbumItem>() }
    var originalQuality by remember { mutableStateOf(false) }
    var previewIndex by remember { mutableStateOf<Int?>(null) }

    // Dialog 内拿到的系统栏安全区在部分机型为 0，这里用宿主 Activity 的 inset 兜底，
    // 保证顶部标题和底部操作条都不会被系统栏挤出屏幕。
    val density = LocalDensity.current
    val activityInsets = rememberActivitySystemBarInsets()
    val topInset: Dp = maxOf(
        with(density) { WindowInsets.safeDrawing.getTop(density).toDp() },
        activityInsets.first,
    )
    val bottomInset: Dp = maxOf(
        with(density) { WindowInsets.safeDrawing.getBottom(density).toDp() },
        activityInsets.second,
    )

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.surface),
    ) {
        AlbumHeader(onDismiss = onDismiss, topInset = topInset)
        HorizontalDivider(thickness = 0.5.dp, color = MaterialTheme.colorScheme.outline)

        Box(
            modifier = Modifier
                .weight(1f)
                .fillMaxWidth(),
        ) {
            when {
                !hasPermission -> {
                    Column(
                        modifier = Modifier.align(Alignment.Center),
                        horizontalAlignment = Alignment.CenterHorizontally,
                    ) {
                        HigEmptyState(
                            icon = Icons.Outlined.PhotoLibrary,
                            title = AppStrings.get(R.string.error_need_album_permission),
                            description = AppStrings.get(R.string.hint_permission_to_browse),
                            action = {
                                HigButton(
                                    text = AppStrings.get(R.string.action_grant_permission),
                                    onClick = { permissionLauncher.launch(permissions) },
                                    variant = HigButtonVariant.Primary,
                                    size = HigButtonSize.Default,
                                )
                            },
                        )
                    }
                }

                items.isEmpty() -> {
                    HigEmptyState(
                        icon = Icons.Outlined.PhotoLibrary,
                        title = AppStrings.get(R.string.empty_no_photos_videos),
                        description = AppStrings.get(R.string.empty_album),
                        modifier = Modifier.align(Alignment.Center),
                    )
                }

                else -> {
                    LazyVerticalGrid(
                        columns = GridCells.Fixed(4),
                        modifier = Modifier.fillMaxSize(),
                        contentPadding = PaddingValues(2.dp),
                        horizontalArrangement = Arrangement.spacedBy(2.dp),
                        verticalArrangement = Arrangement.spacedBy(2.dp),
                    ) {
                        items(items, key = { it.uri.toString() }) { item ->
                            AlbumCell(
                                item = item,
                                selectionIndex = selected.indexOf(item),
                                onClick = {
                                    if (selected.contains(item)) {
                                        selected.remove(item)
                                    } else {
                                        selected.add(item)
                                    }
                                },
                            )
                        }
                    }
                }
            }
        }

        AlbumBottomBar(
            selectedCount = selected.size,
            originalQuality = originalQuality,
            bottomInset = bottomInset,
            onToggleOriginal = { originalQuality = !originalQuality },
            onPreview = {
                if (selected.isNotEmpty()) {
                    previewIndex = 0
                }
            },
            onSend = {
                if (selected.isNotEmpty()) {
                    onSend(selected.map { it.uri })
                }
            },
        )
    }

    previewIndex?.let { index ->
        AlbumPreviewDialog(
            items = selected.toList(),
            initialIndex = index,
            onDismiss = { previewIndex = null },
        )
    }
}

@Composable
private fun AlbumHeader(
    onDismiss: () -> Unit,
    topInset: Dp,
) {
    Box(
        modifier = Modifier
            .fillMaxWidth()
            .padding(top = topInset)
            .height(48.dp),
    ) {
        HigIconButton(
            icon = Icons.Outlined.Close,
            contentDescription = AppStrings.get(R.string.action_close),
            onClick = onDismiss,
            tint = MaterialTheme.colorScheme.onSurface,
            containerSize = 32.dp,
            iconSize = 20.dp,
            modifier = Modifier.align(Alignment.CenterStart),
        )
        Text(
            text = AppStrings.get(R.string.label_recent_items),
            style = MaterialTheme.typography.titleMedium.copy(
                fontWeight = FontWeight.SemiBold,
            ),
            color = MaterialTheme.colorScheme.onSurface,
            modifier = Modifier.align(Alignment.Center),
        )
    }
}

@Composable
private fun AlbumCell(
    item: AlbumItem,
    selectionIndex: Int,
    onClick: () -> Unit,
) {
    Box(
        modifier = Modifier
            .aspectRatio(1f)
            .clip(HigShapes.xsmall)
            .background(MaterialTheme.colorScheme.surfaceVariant)
            .clickable(onClick = onClick),
    ) {
        if (item.isVideo) {
            AlbumVideoThumbnail(uri = item.uri)
        } else {
            AsyncImage(
                model = item.uri,
                contentDescription = null,
                contentScale = ContentScale.Crop,
                modifier = Modifier.fillMaxSize(),
            )
        }

        if (item.isVideo) {
            Text(
                text = formatDuration(item.durationMs),
                color = Color.White,
                fontSize = 10.sp,
                modifier = Modifier
                    .align(Alignment.BottomStart)
                    .padding(start = 4.dp, bottom = 4.dp),
            )
        }

        Box(
            modifier = Modifier
                .align(Alignment.BottomEnd)
                .padding(6.dp)
                .size(22.dp)
                .clip(CircleShape)
                .background(
                    if (selectionIndex >= 0) MaterialTheme.colorScheme.primary else Color.Black.copy(alpha = 0.18f),
                )
                .border(
                    width = 1.5.dp,
                    color = if (selectionIndex >= 0) MaterialTheme.colorScheme.primary else Color.White,
                    shape = CircleShape,
                ),
            contentAlignment = Alignment.Center,
        ) {
            if (selectionIndex >= 0) {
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

@Composable
private fun AlbumVideoThumbnail(uri: Uri) {
    val context = LocalContext.current
    val bitmap by produceState<Bitmap?>(initialValue = null, uri) {
        value = withContext(Dispatchers.IO) {
            val retriever = MediaMetadataRetriever()
            try {
                retriever.setDataSource(context, uri)
                retriever.getFrameAtTime(0L, MediaMetadataRetriever.OPTION_CLOSEST_SYNC)
            } catch (_: Exception) {
                null
            } finally {
                retriever.release()
            }
        }
    }

    Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
        bitmap?.let {
            Image(
                bitmap = it.asImageBitmap(),
                contentDescription = null,
                contentScale = ContentScale.Crop,
                modifier = Modifier.fillMaxSize(),
            )
        }
        Box(
            modifier = Modifier
                .size(28.dp)
                .clip(CircleShape)
                .background(Color.Black.copy(alpha = 0.35f)),
            contentAlignment = Alignment.Center,
        ) {
            Icon(
                imageVector = Icons.Filled.PlayArrow,
                contentDescription = AppStrings.get(R.string.label_videos),
                tint = Color.White,
                modifier = Modifier.size(18.dp),
            )
        }
    }
}

@Composable
private fun AlbumBottomBar(
    selectedCount: Int,
    originalQuality: Boolean,
    bottomInset: Dp,
    onToggleOriginal: () -> Unit,
    onPreview: () -> Unit,
    onSend: () -> Unit,
) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .background(MaterialTheme.colorScheme.surface)
            .padding(bottom = bottomInset),
    ) {
        HorizontalDivider(thickness = 0.5.dp, color = MaterialTheme.colorScheme.outline)
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .height(56.dp)
                .padding(horizontal = 16.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                text = AppStrings.get(R.string.action_preview),
                style = MaterialTheme.typography.bodyMedium,
                color = if (selectedCount > 0) {
                    MaterialTheme.colorScheme.primary
                } else {
                    MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.5f)
                },
                modifier = Modifier
                    .clip(HigShapes.small)
                    .clickable(enabled = selectedCount > 0, onClick = onPreview)
                    .padding(horizontal = 4.dp, vertical = 8.dp),
            )
            Spacer(Modifier.weight(1f))
            Row(
                modifier = Modifier
                    .clip(HigShapes.small)
                    .clickable(onClick = onToggleOriginal)
                    .padding(4.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(
                    modifier = Modifier
                        .size(20.dp)
                        .clip(CircleShape)
                        .background(if (originalQuality) MaterialTheme.colorScheme.primary else Color.Transparent)
                        .border(
                            width = 1.dp,
                            color = if (originalQuality) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.outline,
                            shape = CircleShape,
                        ),
                    contentAlignment = Alignment.Center,
                ) {
                    if (originalQuality) {
                        Icon(
                            imageVector = Icons.Filled.Check,
                            contentDescription = null,
                            tint = Color.White,
                            modifier = Modifier.size(14.dp),
                        )
                    }
                }
                Spacer(Modifier.width(6.dp))
                Text(
                    text = AppStrings.get(R.string.label_original),
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurface,
                )
            }
            Spacer(Modifier.width(16.dp))
            HigButton(
                text = if (selectedCount > 0) AppStrings.get(R.string.action_send_count, selectedCount) else AppStrings.get(R.string.action_send),
                onClick = onSend,
                variant = if (selectedCount > 0) {
                    HigButtonVariant.Primary
                } else {
                    HigButtonVariant.Secondary
                },
                size = HigButtonSize.Sm,
                enabled = selectedCount > 0,
            )
        }
    }
}

@Composable
private fun AlbumPreviewDialog(
    items: List<AlbumItem>,
    initialIndex: Int,
    onDismiss: () -> Unit,
) {
    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(
            usePlatformDefaultWidth = false,
            decorFitsSystemWindows = false,
        ),
    ) {
        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(Color.Black),
        ) {
            val pagerState = rememberPagerState(initialPage = initialIndex) { items.size }
            HorizontalPager(
                state = pagerState,
                modifier = Modifier.fillMaxSize(),
            ) { page ->
                val item = items[page]
                if (item.isVideo) {
                    AlbumVideoThumbnail(uri = item.uri)
                } else {
                    AsyncImage(
                        model = item.uri,
                        contentDescription = null,
                        contentScale = ContentScale.Fit,
                        modifier = Modifier.fillMaxSize(),
                    )
                }
            }
            Text(
                text = "${pagerState.currentPage + 1}/${items.size}",
                color = Color.White,
                fontSize = 15.sp,
                modifier = Modifier
                    .align(Alignment.TopCenter)
                    .statusBarsPadding()
                    .padding(top = 14.dp),
            )
            IconButton(
                onClick = onDismiss,
                modifier = Modifier
                    .align(Alignment.TopEnd)
                    .statusBarsPadding()
                    .padding(6.dp),
            ) {
                Icon(
                    imageVector = Icons.Outlined.Close,
                    contentDescription = AppStrings.get(R.string.action_close_preview),
                    tint = Color.White,
                    modifier = Modifier.size(26.dp),
                )
            }
        }
    }
}

/**
 * 把相册弹窗的 Window 配置为真正的全屏窗口：
 * 铺满显示区域且不参与系统栏内边距分配，避免底部操作条被浮动窗口尺寸裁到屏幕外。
 */
private fun Window.prepareAlbumPickerWindow(backgroundColor: Int) {
    setBackgroundDrawable(ColorDrawable(backgroundColor))
    setGravity(Gravity.TOP or Gravity.START)
    setLayout(
        WindowManager.LayoutParams.MATCH_PARENT,
        WindowManager.LayoutParams.MATCH_PARENT,
    )
    attributes = attributes.apply {
        dimAmount = 0f
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            layoutInDisplayCutoutMode =
                WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            fitInsetsTypes = 0
        }
    }
}

private fun requiredMediaPermissions(): Array<String> {
    return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        arrayOf(
            Manifest.permission.READ_MEDIA_IMAGES,
            Manifest.permission.READ_MEDIA_VIDEO,
        )
    } else {
        arrayOf(Manifest.permission.READ_EXTERNAL_STORAGE)
    }
}

private suspend fun loadAlbumItems(context: Context): List<AlbumItem> = withContext(Dispatchers.IO) {
    val resolver = context.contentResolver
    val result = mutableListOf<AlbumItem>()

    runCatching {
        resolver.query(
            MediaStore.Images.Media.EXTERNAL_CONTENT_URI,
            arrayOf(MediaStore.Images.Media._ID, MediaStore.Images.Media.DATE_ADDED),
            null,
            null,
            "${MediaStore.Images.Media.DATE_ADDED} DESC",
        )?.use { cursor ->
            val idIndex = cursor.getColumnIndexOrThrow(MediaStore.Images.Media._ID)
            val dateIndex = cursor.getColumnIndexOrThrow(MediaStore.Images.Media.DATE_ADDED)
            while (cursor.moveToNext() && result.size < MAX_ALBUM_ITEMS) {
                val id = cursor.getLong(idIndex)
                result += AlbumItem(
                    uri = ContentUris.withAppendedId(
                        MediaStore.Images.Media.EXTERNAL_CONTENT_URI,
                        id,
                    ),
                    isVideo = false,
                    durationMs = 0L,
                    dateAdded = cursor.getLong(dateIndex),
                )
            }
        }
    }

    runCatching {
        resolver.query(
            MediaStore.Video.Media.EXTERNAL_CONTENT_URI,
            arrayOf(
                MediaStore.Video.Media._ID,
                MediaStore.Video.Media.DATE_ADDED,
                MediaStore.Video.Media.DURATION,
            ),
            null,
            null,
            "${MediaStore.Video.Media.DATE_ADDED} DESC",
        )?.use { cursor ->
            val idIndex = cursor.getColumnIndexOrThrow(MediaStore.Video.Media._ID)
            val dateIndex = cursor.getColumnIndexOrThrow(MediaStore.Video.Media.DATE_ADDED)
            val durationIndex = cursor.getColumnIndexOrThrow(MediaStore.Video.Media.DURATION)
            while (cursor.moveToNext()) {
                val id = cursor.getLong(idIndex)
                result += AlbumItem(
                    uri = ContentUris.withAppendedId(
                        MediaStore.Video.Media.EXTERNAL_CONTENT_URI,
                        id,
                    ),
                    isVideo = true,
                    durationMs = cursor.getLong(durationIndex),
                    dateAdded = cursor.getLong(dateIndex),
                )
            }
        }
    }

    result.sortedByDescending { it.dateAdded }.take(MAX_ALBUM_ITEMS)
}

private fun formatDuration(durationMs: Long): String {
    val totalSeconds = (durationMs / 1000L).coerceAtLeast(0L)
    val minutes = totalSeconds / 60
    val seconds = totalSeconds % 60
    return String.format(Locale.getDefault(), "%d:%02d", minutes, seconds)
}
