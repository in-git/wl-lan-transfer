package com.example.ui.components

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.Settings
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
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
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.Apps
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Description
import androidx.compose.material.icons.outlined.Folder
import androidx.compose.material.icons.outlined.FolderOpen
import androidx.compose.material.icons.outlined.Image
import androidx.compose.material.icons.outlined.Videocam
import androidx.compose.material.icons.outlined.Warning
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import com.example.network.IncomingAccessRequest
import com.example.ui.components.hig.HigAvatar
import com.example.ui.theme.HigShapes
import com.example.util.AccessRootsHelper
import com.example.util.MediaCategory
import com.example.util.MediaLibraryRepository
import com.example.util.SafAccessHelper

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
    val name = request.fromName.ifBlank { "对方设备" }

    val picker = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.OpenDocumentTree(),
    ) { uri ->
        if (uri != null) {
            if (SafAccessHelper.takePersistablePermission(context, uri)) {
                roots = (roots + uri.toString()).distinct()
                error = null
            } else {
                error = "无法获取该文件夹的长期访问权限"
            }
        }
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
                error = "未获得媒体访问权限"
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
            error = "未获得全部文件访问权限"
        }
    }

    val legacyStorageLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestPermission(),
    ) { granted ->
        if (granted) {
            selectedMedia = selectedMedia + AccessRootsHelper.ALL_FILES
            error = null
        } else {
            error = "未获得存储访问权限"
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
                if (!fallback) error = "无法打开全部文件访问设置"
            }
        } else {
            legacyStorageLauncher.launch(Manifest.permission.READ_EXTERNAL_STORAGE)
        }
    }

    fun toggleMedia(option: MediaShareOption) {
        if (submitting) return
        if (option.root == AccessRootsHelper.ALL_FILES) {
            toggleAllFiles()
            return
        }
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

    BackHandler(enabled = !submitting) { submit(false) }

    val hasSelection = roots.isNotEmpty() || selectedMedia.isNotEmpty()
    // Android 10 的分区存储无法通过「全部文件」访问共享目录，仅保留 SAF 方式
    val shareOptions = remember {
        if (Build.VERSION.SDK_INT == Build.VERSION_CODES.Q) {
            mediaShareOptions.filter { it.root != AccessRootsHelper.ALL_FILES }
        } else {
            mediaShareOptions
        }
    }
    val summary = buildString {
        if (selectedMedia.isNotEmpty()) append("${selectedMedia.size} 项")
        if (roots.isNotEmpty()) {
            if (isNotEmpty()) append(" · ")
            append("${roots.size} 个文件夹")
        }
        if (isNotEmpty()) insert(0, "已选 ")
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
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
                    .padding(horizontal = 16.dp, vertical = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(
                    modifier = Modifier
                        .size(40.dp)
                        .clickable(enabled = !submitting) { submit(false) },
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(
                        imageVector = Icons.Outlined.Close,
                        contentDescription = "拒绝",
                        tint = MaterialTheme.colorScheme.onSurface,
                        modifier = Modifier.size(24.dp),
                    )
                }
                Spacer(Modifier.width(4.dp))
                Text(
                    text = "访问请求",
                    style = MaterialTheme.typography.titleLarge,
                    fontWeight = FontWeight.SemiBold,
                    textAlign = TextAlign.Center,
                    modifier = Modifier.weight(1f),
                )
                Spacer(Modifier.width(44.dp))
            }

            Column(
                modifier = Modifier
                    .weight(1f)
                    .verticalScroll(rememberScrollState())
                    .padding(horizontal = 16.dp),
            ) {
                Spacer(Modifier.height(4.dp))
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(HigShapes.small)
                        .background(MaterialTheme.colorScheme.surfaceVariant)
                        .padding(horizontal = 12.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    HigAvatar(
                        nickname = name,
                        platform = "desktop",
                        isOnline = true,
                        size = 32.dp,
                        showStatusDot = false,
                    )
                    Spacer(Modifier.width(8.dp))
                    Text(
                        text = if (request.fromIp.isBlank()) {
                            name
                        } else {
                            "$name · ${request.fromIp}"
                        },
                        style = MaterialTheme.typography.bodyMedium,
                        fontWeight = FontWeight.Medium,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f),
                    )
                }

                Spacer(Modifier.height(8.dp))
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .border(
                            width = 1.dp,
                            color = MaterialTheme.colorScheme.tertiary.copy(alpha = 0.55f),
                            shape = HigShapes.small,
                        )
                        .padding(horizontal = 12.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(
                        imageVector = Icons.Outlined.Warning,
                        contentDescription = null,
                        tint = MaterialTheme.colorScheme.tertiary,
                        modifier = Modifier.size(16.dp),
                    )
                    Spacer(Modifier.width(6.dp))
                    Text(
                        text = "对方将能看到你共享的内容，但不能修改。",
                        style = MaterialTheme.typography.bodySmall,
                        fontWeight = FontWeight.Medium,
                    )
                }

                Spacer(Modifier.height(12.dp))
                Text(
                    text = "共享内容",
                    style = MaterialTheme.typography.titleSmall,
                    fontWeight = FontWeight.SemiBold,
                )
                Spacer(Modifier.height(8.dp))
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    shareOptions.chunked(3).forEach { row ->
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            row.forEach { option ->
                                MediaShareTile(
                                    option = option,
                                    selected = option.root in selectedMedia,
                                    enabled = !submitting,
                                    onClick = { toggleMedia(option) },
                                    modifier = Modifier.weight(1f),
                                )
                            }
                            repeat(3 - row.size) {
                                Spacer(Modifier.weight(1f))
                            }
                        }
                    }
                }

                Spacer(Modifier.height(12.dp))
                Text(
                    text = "文件夹",
                    style = MaterialTheme.typography.titleSmall,
                    fontWeight = FontWeight.SemiBold,
                )
                Spacer(Modifier.height(8.dp))
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    roots.forEach { root ->
                        val folderName = remember(root) {
                            SafAccessHelper.displayName(context, Uri.parse(root))
                        }
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(HigShapes.small)
                                .background(MaterialTheme.colorScheme.surfaceVariant)
                                .padding(horizontal = 12.dp, vertical = 8.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Icon(
                                imageVector = Icons.Outlined.Folder,
                                contentDescription = null,
                                tint = MaterialTheme.colorScheme.primary,
                                modifier = Modifier.size(20.dp),
                            )
                            Spacer(Modifier.width(8.dp))
                            Text(
                                text = folderName,
                                style = MaterialTheme.typography.bodyMedium,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                                modifier = Modifier.weight(1f),
                            )
                            Box(
                                modifier = Modifier
                                    .size(32.dp)
                                    .clickable(enabled = !submitting) {
                                        roots = roots - root
                                    },
                                contentAlignment = Alignment.Center,
                            ) {
                                Icon(
                                    imageVector = Icons.Outlined.Close,
                                    contentDescription = "移除",
                                    tint = MaterialTheme.colorScheme.onSurfaceVariant,
                                    modifier = Modifier.size(16.dp),
                                )
                            }
                        }
                    }
                    Surface(
                        onClick = { picker.launch(null) },
                        enabled = !submitting,
                        shape = HigShapes.small,
                        color = MaterialTheme.colorScheme.surface,
                        border = BorderStroke(
                            1.dp,
                            MaterialTheme.colorScheme.outline,
                        ),
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(48.dp),
                    ) {
                        Row(
                            modifier = Modifier
                                .fillMaxSize()
                                .padding(horizontal = 12.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Icon(
                                imageVector = Icons.Outlined.Add,
                                contentDescription = null,
                                tint = MaterialTheme.colorScheme.primary,
                                modifier = Modifier.size(20.dp),
                            )
                            Spacer(Modifier.width(8.dp))
                            Text(
                                text = "添加文件夹",
                                style = MaterialTheme.typography.bodyMedium,
                                color = MaterialTheme.colorScheme.primary,
                            )
                        }
                    }
                }

                if (error != null) {
                    Spacer(Modifier.height(12.dp))
                    Text(
                        text = error.orEmpty(),
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.error,
                        textAlign = TextAlign.Center,
                        modifier = Modifier.fillMaxWidth(),
                    )
                }

                Spacer(Modifier.height(16.dp))
            }

            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(1.dp)
                    .background(MaterialTheme.colorScheme.outlineVariant),
            )
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 16.dp, vertical = 10.dp),
            ) {
                if (hasSelection) {
                    Text(
                        text = summary,
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurface,
                        textAlign = TextAlign.Center,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    Spacer(Modifier.height(8.dp))
                }
                Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    Surface(
                        onClick = { submit(false) },
                        enabled = !submitting,
                        shape = HigShapes.small,
                        color = MaterialTheme.colorScheme.surfaceVariant,
                        contentColor = MaterialTheme.colorScheme.onSurface,
                        modifier = Modifier
                            .weight(1f)
                            .height(48.dp),
                    ) {
                        Box(
                            modifier = Modifier.fillMaxSize(),
                            contentAlignment = Alignment.Center,
                        ) {
                            Text("拒绝", style = MaterialTheme.typography.bodyMedium)
                        }
                    }
                    val confirmEnabled = hasSelection && !submitting
                    Surface(
                        onClick = { submit(true) },
                        enabled = confirmEnabled,
                        shape = HigShapes.small,
                        color = if (confirmEnabled) {
                            MaterialTheme.colorScheme.primary
                        } else {
                            MaterialTheme.colorScheme.surfaceVariant
                        },
                        contentColor = if (confirmEnabled) {
                            MaterialTheme.colorScheme.onPrimary
                        } else {
                            MaterialTheme.colorScheme.onSurfaceVariant
                        },
                        modifier = Modifier
                            .weight(1f)
                            .height(48.dp),
                    ) {
                        Box(
                            modifier = Modifier.fillMaxSize(),
                            contentAlignment = Alignment.Center,
                        ) {
                            Text(
                                text = if (submitting) "处理中…" else "允许访问",
                                style = MaterialTheme.typography.bodyMedium,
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
)

private val mediaShareOptions = listOf(
    MediaShareOption("全部文件", AccessRootsHelper.ALL_FILES, null, Icons.Outlined.FolderOpen),
    MediaShareOption("图片", AccessRootsHelper.MEDIA_IMAGES, MediaCategory.IMAGE, Icons.Outlined.Image),
    MediaShareOption("视频", AccessRootsHelper.MEDIA_VIDEOS, MediaCategory.VIDEO, Icons.Outlined.Videocam),
    MediaShareOption("文档", AccessRootsHelper.MEDIA_DOCUMENTS, MediaCategory.DOCUMENT, Icons.Outlined.Description),
    MediaShareOption("应用信息", AccessRootsHelper.APPS, null, Icons.Outlined.Apps),
)

@Composable
private fun MediaShareTile(
    option: MediaShareOption,
    selected: Boolean,
    enabled: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Surface(
        onClick = onClick,
        enabled = enabled,
        shape = HigShapes.small,
        color = if (selected) {
            MaterialTheme.colorScheme.surface
        } else {
            MaterialTheme.colorScheme.surfaceVariant
        },
        border = BorderStroke(
            1.dp,
            if (selected) {
                MaterialTheme.colorScheme.primary
            } else {
                MaterialTheme.colorScheme.outline
            },
        ),
        modifier = modifier.height(68.dp),
    ) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(horizontal = 8.dp),
            verticalArrangement = Arrangement.Center,
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Icon(
                imageVector = option.icon,
                contentDescription = null,
                tint = if (selected) {
                    MaterialTheme.colorScheme.primary
                } else {
                    MaterialTheme.colorScheme.onSurfaceVariant
                },
                modifier = Modifier.size(20.dp),
            )
            Spacer(Modifier.height(6.dp))
            Text(
                text = option.label,
                style = MaterialTheme.typography.bodyMedium,
                color = if (selected) {
                    MaterialTheme.colorScheme.primary
                } else {
                    MaterialTheme.colorScheme.onSurface
                },
            )
        }
    }
}
