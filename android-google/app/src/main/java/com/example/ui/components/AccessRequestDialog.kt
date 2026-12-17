package com.example.ui.components

import top.yukonga.miuix.kmp.theme.MiuixTheme

import com.example.R

import com.example.AppStrings

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.StatFs
import android.app.usage.StorageStatsManager
import android.os.storage.StorageManager
import android.provider.Settings
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.KeyboardArrowRight
import androidx.compose.material.icons.filled.Android
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.outlined.Apps
import androidx.compose.material.icons.outlined.Description
import androidx.compose.material.icons.outlined.FolderZip
import androidx.compose.material.icons.outlined.GraphicEq
import androidx.compose.material.icons.outlined.Image
import androidx.compose.material.icons.outlined.Storage
import top.yukonga.miuix.kmp.basic.HorizontalDivider
import top.yukonga.miuix.kmp.basic.Icon
import top.yukonga.miuix.kmp.basic.Surface
import top.yukonga.miuix.kmp.basic.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.core.content.ContextCompat
import com.example.network.IncomingAccessRequest
import com.example.ui.components.hig.HigAvatar
import com.example.ui.theme.BorderColor
import com.example.ui.theme.HigShapes
import com.example.util.AccessRootsHelper
import com.example.util.FileHelper
import com.example.util.MediaCategory
import com.example.util.MediaCategorySummary
import com.example.util.MediaLibraryRepository
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext

/** 访问请求未处理时的自动拒绝倒计时（秒） */
private const val REQUEST_TIMEOUT_SECONDS = 30

private data class StorageInfo(val totalBytes: Long, val freeBytes: Long)

/** 共享方处理桌面端的远程文件访问申请 */
@Composable
fun AccessRequestDialog(
    request: IncomingAccessRequest,
    onSubmit: (
        requestId: String,
        approved: Boolean,
        roots: List<String>,
        onResult: (String?) -> Unit,
    ) -> Unit,
) {
    val context = LocalContext.current
    var roots by remember(request.requestId) { mutableStateOf<List<String>>(emptyList()) }
    var selectedMedia by remember(request.requestId) { mutableStateOf<Set<String>>(emptySet()) }
    var pendingMediaRoot by remember(request.requestId) { mutableStateOf<String?>(null) }
    var error by remember(request.requestId) { mutableStateOf<String?>(null) }
    var submitting by remember(request.requestId) { mutableStateOf(false) }
    var allowed by remember(request.requestId) { mutableStateOf(false) }
    var remaining by remember(request.requestId) { mutableStateOf(REQUEST_TIMEOUT_SECONDS) }
    var summary by remember(request.requestId) {
        mutableStateOf<Map<MediaCategory, MediaCategorySummary>>(emptyMap())
    }
    var appCount by remember(request.requestId) { mutableStateOf(0) }
    var storage by remember(request.requestId) { mutableStateOf<StorageInfo?>(null) }
    val name = request.fromName.ifBlank { AppStrings.get(R.string.label_other_device) }

    LaunchedEffect(request.requestId) {
        summary = MediaLibraryRepository.loadSummary(context)
        val (apps, info) = withContext(Dispatchers.IO) {
            val count = runCatching {
                context.packageManager.getInstalledApplications(PackageManager.GET_META_DATA).size
            }.getOrDefault(0)
            val info = runCatching {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    val storageManager = context.getSystemService(StorageManager::class.java)
                    val statsManager = context.getSystemService(StorageStatsManager::class.java)
                    val uuid = storageManager.getUuidForPath(Environment.getExternalStorageDirectory())
                    StorageInfo(
                        totalBytes = statsManager.getTotalBytes(uuid),
                        freeBytes = statsManager.getFreeBytes(uuid),
                    )
                } else {
                    val stat = StatFs(Environment.getExternalStorageDirectory().path)
                    StorageInfo(totalBytes = stat.totalBytes, freeBytes = stat.availableBytes)
                }
            }.getOrNull()
            count to info
        }
        appCount = apps
        storage = info
    }

    val mediaPermissionLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestMultiplePermissions(),
    ) {
        val root = pendingMediaRoot
        pendingMediaRoot = null
        val option = mediaShareOptions.firstOrNull { it.root == root }
        val category = option?.category
        if (option != null && category != null) {
            if (MediaLibraryRepository.hasPermissionFor(context, category)) {
                selectedMedia = selectedMedia + option.root
                error = null
            } else {
                error = AppStrings.get(R.string.error_no_media_permission)
            }
        }
    }

    fun hasAllFilesAccess(): Boolean =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            Environment.isExternalStorageManager()
        } else {
            ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.READ_EXTERNAL_STORAGE,
            ) == PackageManager.PERMISSION_GRANTED
        }

    val allFilesSettingsLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.StartActivityForResult(),
    ) {
        if (hasAllFilesAccess()) {
            selectedMedia = selectedMedia + AccessRootsHelper.ALL_FILES
            error = null
        } else {
            error = AppStrings.get(R.string.error_no_file_permission)
        }
    }

    val legacyStorageLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestPermission(),
    ) { granted ->
        if (granted) {
            selectedMedia = selectedMedia + AccessRootsHelper.ALL_FILES
            error = null
        } else {
            error = AppStrings.get(R.string.error_no_storage_permission)
        }
    }

    fun toggleAllFiles() {
        if (submitting) return
        if (AccessRootsHelper.ALL_FILES in selectedMedia) {
            selectedMedia = selectedMedia - AccessRootsHelper.ALL_FILES
            return
        }
        if (hasAllFilesAccess()) {
            selectedMedia = selectedMedia + AccessRootsHelper.ALL_FILES
            error = null
            return
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            val appIntent = Intent(
                Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION,
                Uri.parse("package:${context.packageName}"),
            )
            val launched = runCatching { allFilesSettingsLauncher.launch(appIntent) }.isSuccess
            if (!launched) {
                val fallback = runCatching {
                    allFilesSettingsLauncher.launch(
                        Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION),
                    )
                }.isSuccess
                if (!fallback) error = AppStrings.get(R.string.error_cannot_open_settings)
            }
        } else {
            legacyStorageLauncher.launch(Manifest.permission.READ_EXTERNAL_STORAGE)
        }
    }

    fun toggleApps() {
        if (submitting) return
        if (AccessRootsHelper.APPS in selectedMedia) {
            selectedMedia = selectedMedia - AccessRootsHelper.APPS
        } else {
            selectedMedia = selectedMedia + AccessRootsHelper.APPS
            error = null
        }
    }

    fun toggleMedia(option: MediaShareOption) {
        if (submitting) return
        if (option.root in selectedMedia) {
            selectedMedia = selectedMedia - option.root
            return
        }
        val category = option.category
        if (category == null) {
            selectedMedia = selectedMedia + option.root
            error = null
            return
        }
        val permissions = MediaLibraryRepository.permissionsFor(category)
        if (permissions.isEmpty() || MediaLibraryRepository.hasPermissionFor(context, category)) {
            selectedMedia = selectedMedia + option.root
            error = null
        } else {
            pendingMediaRoot = option.root
            mediaPermissionLauncher.launch(permissions)
        }
    }

    fun submit(approved: Boolean) {
        if (submitting) return
        submitting = true
        error = null
        val sharedRoots = roots + selectedMedia.toList()
        onSubmit(request.requestId, approved, if (approved) sharedRoots else emptyList()) { message ->
            submitting = false
            if (message != null) error = message
        }
    }

    BackHandler(enabled = allowed && !submitting) { allowed = false }

    // 未处理的请求 30 秒后自动拒绝；点击允许后停止倒计时
    LaunchedEffect(request.requestId, allowed) {
        if (allowed) return@LaunchedEffect
        remaining = REQUEST_TIMEOUT_SECONDS
        while (remaining > 0 && !submitting) {
            delay(1_000L)
            if (submitting) break
            remaining -= 1
        }
        if (!allowed && !submitting) submit(false)
    }

    val hasSelection = roots.isNotEmpty() || selectedMedia.isNotEmpty()
    // Android 10 的分区存储无法通过「全部文件」访问共享目录，仅保留媒体分类方式
    val allFilesSupported = Build.VERSION.SDK_INT != Build.VERSION_CODES.Q
    val summaryText = buildString {
        if (selectedMedia.isNotEmpty()) append(AppStrings.get(R.string.label_count_items, selectedMedia.size))
        if (roots.isNotEmpty()) {
            if (isNotEmpty()) append(" · ")
            append(AppStrings.get(R.string.label_count_folders, roots.size))
        }
        if (isNotEmpty()) insert(0, AppStrings.get(R.string.label_selected_prefix))
    }

    if (!allowed) {
        AccessRequestPromptDialog(
            name = name,
            fromIp = request.fromIp,
            remaining = remaining,
            submitting = submitting,
            error = error,
            onAllow = {
                if (!submitting) {
                    allowed = true
                    error = null
                }
            },
            onDecline = { submit(false) },
        )
        return
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(MiuixTheme.colorScheme.background)
            .safeDrawingPadding(),
        contentAlignment = Alignment.TopCenter,
    ) {
        Column(
            modifier = Modifier
                .widthIn(max = 680.dp)
                .fillMaxSize(),
        ) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(start = 16.dp, end = 16.dp, top = 10.dp, bottom = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                HigAvatar(
                    nickname = name,
                    platform = "desktop",
                    isOnline = true,
                    size = 30.dp,
                    showStatusDot = false,
                )
                Spacer(Modifier.width(10.dp))
                Text(
                    text = AppStrings.get(R.string.label_shared_content),
                    fontSize = 18.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = MiuixTheme.colorScheme.onSurface,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }

            Column(
                modifier = Modifier
                    .weight(1f)
                    .verticalScroll(rememberScrollState())
                    .padding(horizontal = 16.dp),
            ) {
                // 对方设备信息卡片
                Surface(
                    shape = RoundedCornerShape(16.dp),
                    color = MiuixTheme.colorScheme.surface,
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(16.dp),
                    ) {
                        Text(
                            text = AppStrings.get(R.string.label_other_device),
                            fontSize = 13.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = MiuixTheme.colorScheme.onSurfaceVariantSummary,
                        )
                        Spacer(Modifier.height(10.dp))
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            HigAvatar(
                                nickname = name,
                                platform = "desktop",
                                isOnline = true,
                                size = 40.dp,
                                showStatusDot = false,
                            )
                            Spacer(Modifier.width(12.dp))
                            Column(modifier = Modifier.weight(1f)) {
                                Text(
                                    text = name,
                                    fontSize = 16.sp,
                                    fontWeight = FontWeight.SemiBold,
                                    color = MiuixTheme.colorScheme.onSurface,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                )
                                if (request.fromIp.isNotBlank()) {
                                    Spacer(Modifier.height(2.dp))
                                    Text(
                                        text = request.fromIp,
                                        fontSize = 12.5.sp,
                                        color = MiuixTheme.colorScheme.onSurfaceVariantSummary,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis,
                                    )
                                }
                            }
                        }
                        Spacer(Modifier.height(10.dp))
                        Text(
                            text = AppStrings.get(R.string.hint_read_only),
                            fontSize = 13.sp,
                            color = MiuixTheme.colorScheme.onSurfaceVariantSummary,
                        )
                    }
                }

                Spacer(Modifier.height(12.dp))

                // 文件分类卡片
                Surface(
                    shape = RoundedCornerShape(16.dp),
                    color = MiuixTheme.colorScheme.surface,
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 4.dp, vertical = 8.dp),
                    ) {
                        mediaShareOptions.chunked(4).forEach { row ->
                            Row(modifier = Modifier.fillMaxWidth()) {
                                row.forEach { option ->
                                    MediaShareTile(
                                        option = option,
                                        count = summary[option.category]?.count ?: 0,
                                        selected = option.root in selectedMedia,
                                        enabled = !submitting,
                                        onClick = { toggleMedia(option) },
                                        modifier = Modifier.weight(1f),
                                    )
                                }
                                repeat(4 - row.size) {
                                    Spacer(Modifier.weight(1f))
                                }
                            }
                        }
                    }
                }

                Spacer(Modifier.height(12.dp))

                // 存储位置卡片
                Surface(
                    shape = RoundedCornerShape(16.dp),
                    color = MiuixTheme.colorScheme.surface,
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Column(modifier = Modifier.fillMaxWidth()) {
                        Text(
                            text = AppStrings.get(R.string.label_storage_locations),
                            fontSize = 13.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = MiuixTheme.colorScheme.onSurfaceVariantSummary,
                            modifier = Modifier.padding(start = 16.dp, end = 16.dp, top = 14.dp, bottom = 4.dp),
                        )
                        if (allFilesSupported) {
                            StorageLocationRow(
                                icon = Icons.Outlined.Storage,
                                title = AppStrings.get(R.string.label_phone_storage),
                                detail = storage?.let {
                                    AppStrings.get(
                                        R.string.hint_storage_available_total,
                                        FileHelper.formatFileSize(it.freeBytes),
                                        FileHelper.formatFileSize(it.totalBytes),
                                    )
                                },
                                selected = AccessRootsHelper.ALL_FILES in selectedMedia,
                                enabled = !submitting,
                                onClick = { toggleAllFiles() },
                            )
                            HorizontalDivider(
                                modifier = Modifier.padding(start = 52.dp, end = 16.dp),
                                thickness = 0.5.dp,
                                color = BorderColor,
                            )
                        }
                        StorageLocationRow(
                            icon = Icons.Outlined.Apps,
                            title = AppStrings.get(R.string.label_app_info),
                            detail = if (appCount > 0) {
                                AppStrings.get(R.string.label_count_items, appCount)
                            } else {
                                null
                            },
                            selected = AccessRootsHelper.APPS in selectedMedia,
                            enabled = !submitting,
                            onClick = { toggleApps() },
                        )
                    }
                }

                if (error != null) {
                    Spacer(Modifier.height(8.dp))
                    Text(
                        text = error.orEmpty(),
                        style = MiuixTheme.textStyles.footnote1,
                        color = MiuixTheme.colorScheme.error,
                        textAlign = TextAlign.Center,
                        modifier = Modifier.fillMaxWidth(),
                    )
                }

                Spacer(Modifier.height(16.dp))
            }

            HorizontalDivider(thickness = 0.5.dp, color = MiuixTheme.colorScheme.dividerLine)
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(MiuixTheme.colorScheme.surface)
                    .padding(horizontal = 16.dp, vertical = 10.dp),
            ) {
                if (hasSelection) {
                    Text(
                        text = summaryText,
                        style = MiuixTheme.textStyles.footnote1,
                        color = MiuixTheme.colorScheme.onSurface,
                        textAlign = TextAlign.Center,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    Spacer(Modifier.height(8.dp))
                }
                val confirmEnabled = hasSelection && !submitting
                Surface(
                    onClick = { submit(true) },
                    enabled = confirmEnabled,
                    shape = RoundedCornerShape(14.dp),
                    color = if (confirmEnabled) {
                        MiuixTheme.colorScheme.primary
                    } else {
                        MiuixTheme.colorScheme.surfaceVariant
                    },
                    contentColor = if (confirmEnabled) {
                        MiuixTheme.colorScheme.onPrimary
                    } else {
                        MiuixTheme.colorScheme.onSurfaceVariantSummary
                    },
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(48.dp),
                ) {
                    Box(
                        modifier = Modifier.fillMaxSize(),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(
                            text = if (submitting) {
                                AppStrings.get(R.string.status_processing)
                            } else {
                                AppStrings.get(R.string.action_allow)
                            },
                            style = MiuixTheme.textStyles.body2,
                            fontWeight = FontWeight.Medium,
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun AccessRequestPromptDialog(
    name: String,
    fromIp: String,
    remaining: Int,
    submitting: Boolean,
    error: String?,
    onAllow: () -> Unit,
    onDecline: () -> Unit,
) {
    Dialog(onDismissRequest = { if (!submitting) onDecline() }) {
        Surface(
            shape = RoundedCornerShape(22.dp),
            color = MiuixTheme.colorScheme.surface,
            modifier = Modifier.fillMaxWidth(),
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 20.dp, vertical = 22.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                HigAvatar(
                    nickname = name,
                    platform = "desktop",
                    isOnline = true,
                    size = 56.dp,
                    showStatusDot = false,
                )
                Spacer(Modifier.height(12.dp))
                Text(
                    text = AppStrings.get(R.string.hint_access_request_title),
                    fontSize = 17.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = MiuixTheme.colorScheme.onSurface,
                    textAlign = TextAlign.Center,
                )
                Spacer(Modifier.height(4.dp))
                Text(
                    text = if (fromIp.isBlank()) name else "$name · $fromIp",
                    fontSize = 13.sp,
                    color = MiuixTheme.colorScheme.onSurfaceVariantSummary,
                    textAlign = TextAlign.Center,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                Spacer(Modifier.height(10.dp))
                Text(
                    text = AppStrings.get(R.string.hint_read_only),
                    fontSize = 13.sp,
                    color = MiuixTheme.colorScheme.onSurfaceVariantSummary,
                    textAlign = TextAlign.Center,
                )
                if (error != null) {
                    Spacer(Modifier.height(8.dp))
                    Text(
                        text = error,
                        style = MiuixTheme.textStyles.footnote1,
                        color = MiuixTheme.colorScheme.error,
                        textAlign = TextAlign.Center,
                    )
                }
                Spacer(Modifier.height(20.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    Surface(
                        onClick = onDecline,
                        enabled = !submitting,
                        shape = RoundedCornerShape(14.dp),
                        color = MiuixTheme.colorScheme.surfaceVariant,
                        contentColor = MiuixTheme.colorScheme.onSurface,
                        modifier = Modifier
                            .weight(1f)
                            .height(46.dp),
                    ) {
                        Box(
                            modifier = Modifier.fillMaxSize(),
                            contentAlignment = Alignment.Center,
                        ) {
                            Text(
                                text = AppStrings.get(
                                    R.string.action_decline_with_countdown,
                                    remaining,
                                ),
                                style = MiuixTheme.textStyles.body2,
                                maxLines = 1,
                            )
                        }
                    }
                    Surface(
                        onClick = onAllow,
                        enabled = !submitting,
                        shape = RoundedCornerShape(14.dp),
                        color = MiuixTheme.colorScheme.primary,
                        contentColor = MiuixTheme.colorScheme.onPrimary,
                        modifier = Modifier
                            .weight(1f)
                            .height(46.dp),
                    ) {
                        Box(
                            modifier = Modifier.fillMaxSize(),
                            contentAlignment = Alignment.Center,
                        ) {
                            Text(
                                text = AppStrings.get(R.string.action_allow),
                                style = MiuixTheme.textStyles.body2,
                                fontWeight = FontWeight.Medium,
                            )
                        }
                    }
                }
            }
        }
    }
}

private data class MediaShareOption(
    val label: String,
    val root: String,
    val category: MediaCategory?,
    val icon: ImageVector,
    val tint: Color,
)

private val mediaShareOptions = listOf(
    MediaShareOption(AppStrings.get(R.string.label_photos), AccessRootsHelper.MEDIA_IMAGES, MediaCategory.IMAGE, Icons.Outlined.Image, Color(0xFF3EA6FF)),
    MediaShareOption(AppStrings.get(R.string.label_videos), AccessRootsHelper.MEDIA_VIDEOS, MediaCategory.VIDEO, Icons.Filled.PlayArrow, Color(0xFFFF5B6E)),
    MediaShareOption(AppStrings.get(R.string.label_audio), AccessRootsHelper.MEDIA_AUDIO, MediaCategory.AUDIO, Icons.Outlined.GraphicEq, Color(0xFF3A3A3C)),
    MediaShareOption(AppStrings.get(R.string.label_documents), AccessRootsHelper.MEDIA_DOCUMENTS, MediaCategory.DOCUMENT, Icons.Outlined.Description, Color(0xFFFFAD2E)),
    MediaShareOption(AppStrings.get(R.string.label_apk), AccessRootsHelper.MEDIA_APK, MediaCategory.APK, Icons.Filled.Android, Color(0xFF32C85A)),
    MediaShareOption(AppStrings.get(R.string.label_archives), AccessRootsHelper.MEDIA_ARCHIVES, MediaCategory.ARCHIVE, Icons.Outlined.FolderZip, Color(0xFFFFC02E)),
)

@Composable
private fun MediaShareTile(
    option: MediaShareOption,
    count: Int,
    selected: Boolean,
    enabled: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(
        modifier = modifier
            .clip(HigShapes.medium)
            .clickable(enabled = enabled, onClick = onClick)
            .padding(vertical = 10.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Box {
            Box(
                modifier = Modifier
                    .size(46.dp)
                    .clip(RoundedCornerShape(14.dp))
                    .background(option.tint),
                contentAlignment = Alignment.Center,
            ) {
                Icon(
                    imageVector = option.icon,
                    contentDescription = null,
                    tint = Color.White,
                    modifier = Modifier.size(24.dp),
                )
            }
            if (selected) {
                Box(
                    modifier = Modifier
                        .align(Alignment.TopEnd)
                        .offset(x = 4.dp, y = (-4).dp)
                        .size(18.dp)
                        .clip(CircleShape)
                        .background(MiuixTheme.colorScheme.primary)
                        .border(1.5.dp, MiuixTheme.colorScheme.surface, CircleShape),
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(
                        imageVector = Icons.Filled.Check,
                        contentDescription = null,
                        tint = Color.White,
                        modifier = Modifier.size(12.dp),
                    )
                }
            }
        }
        Spacer(Modifier.height(8.dp))
        Text(
            text = option.label,
            fontSize = 13.sp,
            fontWeight = if (selected) FontWeight.Medium else FontWeight.Normal,
            color = if (selected) {
                MiuixTheme.colorScheme.primary
            } else {
                MiuixTheme.colorScheme.onSurface
            },
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
        Spacer(Modifier.height(2.dp))
        Text(
            text = AppStrings.get(R.string.label_count_items, count),
            fontSize = 11.5.sp,
            color = MiuixTheme.colorScheme.onSurfaceVariantSummary,
            maxLines = 1,
        )
    }
}

@Composable
private fun StorageLocationRow(
    icon: ImageVector,
    title: String,
    detail: String?,
    selected: Boolean,
    enabled: Boolean,
    onClick: () -> Unit,
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clickable(enabled = enabled, onClick = onClick)
            .padding(horizontal = 16.dp, vertical = 14.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(
            imageVector = icon,
            contentDescription = null,
            tint = MiuixTheme.colorScheme.onSurface,
            modifier = Modifier.size(22.dp),
        )
        Spacer(Modifier.width(14.dp))
        Text(
            text = title,
            fontSize = 15.5.sp,
            color = if (selected) MiuixTheme.colorScheme.primary else MiuixTheme.colorScheme.onSurface,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f),
        )
        if (detail != null) {
            Text(
                text = detail,
                fontSize = 12.5.sp,
                color = MiuixTheme.colorScheme.onSurfaceVariantSummary,
                maxLines = 1,
            )
            Spacer(Modifier.width(6.dp))
        }
        Icon(
            imageVector = if (selected) Icons.Filled.CheckCircle else Icons.AutoMirrored.Outlined.KeyboardArrowRight,
            contentDescription = null,
            tint = if (selected) {
                MiuixTheme.colorScheme.primary
            } else {
                MiuixTheme.colorScheme.onSurfaceVariantSummary
            },
            modifier = Modifier.size(20.dp),
        )
    }
}
