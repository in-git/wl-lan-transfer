package com.example.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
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
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Apps
import androidx.compose.material.icons.outlined.Description
import androidx.compose.material.icons.outlined.Download
import androidx.compose.material.icons.outlined.FolderOpen
import androidx.compose.material.icons.outlined.Image
import androidx.compose.material.icons.outlined.PhotoLibrary
import androidx.compose.material.icons.outlined.Videocam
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
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.example.ui.components.hig.HigListRow
import com.example.ui.components.hig.HigListSection
import com.example.ui.components.hig.HigSectionLabel
import com.example.ui.components.hig.HigToolbar
import com.example.ui.theme.HigShapes
import com.example.util.MediaCategory
import com.example.util.MediaCategorySummary
import com.example.util.MediaLibraryRepository
import com.example.util.SafRootStore

@Composable
fun ExportCenterScreen(
    onBack: () -> Unit,
    onOpenMedia: (MediaCategory?) -> Unit,
    onOpenFolder: (Boolean) -> Unit,
    onOpenAppData: () -> Unit,
) {
    val context = LocalContext.current
    val hasMediaPermission = MediaLibraryRepository.hasPermission(context)
    val folderCount = SafRootStore.load(context).size
    var summary by remember { mutableStateOf<Map<MediaCategory, MediaCategorySummary>>(emptyMap()) }

    LaunchedEffect(hasMediaPermission) {
        summary = if (hasMediaPermission) {
            MediaLibraryRepository.loadSummary(context)
        } else {
            emptyMap()
        }
    }

    val mediaTotal = listOf(
        MediaCategory.IMAGE,
        MediaCategory.VIDEO,
        MediaCategory.AUDIO,
        MediaCategory.DOCUMENT,
        MediaCategory.APK,
        MediaCategory.ARCHIVE,
    ).sumOf { summary[it]?.count ?: 0 }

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
                HigToolbar(title = "导出中心", onBack = onBack)

                Column(
                    modifier = Modifier
                        .weight(1f)
                        .fillMaxWidth()
                        .verticalScroll(rememberScrollState())
                        .padding(horizontal = 16.dp)
                        .padding(bottom = 24.dp),
                ) {
                    Spacer(Modifier.height(12.dp))
                    CapabilityCard(
                        folderCount = folderCount,
                        hasMediaPermission = hasMediaPermission,
                    )

                    Spacer(Modifier.height(16.dp))
                    HigSectionLabel("导出方式")
                    HigListSection {
                        HigListRow(
                            title = "媒体库",
                            subtitle = if (hasMediaPermission) {
                                "系统图片、视频、文档共 $mediaTotal 项"
                            } else {
                                "授权后浏览照片、视频、音频与文档"
                            },
                            onClick = { onOpenMedia(null) },
                            leading = {
                                EntryIcon(Icons.Outlined.PhotoLibrary)
                            },
                            showChevron = true,
                        )
                        HigListRow(
                            title = "文件夹",
                            subtitle = if (folderCount > 0) {
                                "已授权 $folderCount 个文件夹，可浏览导出"
                            } else {
                                "选择任意目录，浏览并导出其中的文件"
                            },
                            onClick = { onOpenFolder(false) },
                            leading = {
                                EntryIcon(Icons.Outlined.FolderOpen)
                            },
                            showChevron = true,
                        )
                        HigListRow(
                            title = "应用数据",
                            subtitle = "微信、QQ 等聊天文件，需要官方迁移",
                            onClick = onOpenAppData,
                            leading = {
                                EntryIcon(Icons.Outlined.Apps)
                            },
                            showChevron = true,
                        )
                    }

                    Spacer(Modifier.height(16.dp))
                    HigSectionLabel("快捷入口")
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .horizontalScroll(rememberScrollState()),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        QuickChip("最近照片", Icons.Outlined.Image) { onOpenMedia(MediaCategory.IMAGE) }
                        QuickChip("最近视频", Icons.Outlined.Videocam) { onOpenMedia(MediaCategory.VIDEO) }
                        QuickChip("下载目录", Icons.Outlined.Download) { onOpenFolder(true) }
                        QuickChip("全部文档", Icons.Outlined.Description) { onOpenMedia(MediaCategory.DOCUMENT) }
                    }

                    Spacer(Modifier.height(16.dp))
                    Surface(
                        shape = HigShapes.large,
                        color = MaterialTheme.colorScheme.surfaceVariant,
                    ) {
                        Text(
                            text = "媒体库读取系统已索引的照片、视频和下载文件；应用私有目录中的内容请通过文件夹浏览或应用官方迁移获取。",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            modifier = Modifier.padding(14.dp),
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun CapabilityCard(
    folderCount: Int,
    hasMediaPermission: Boolean,
) {
    Surface(
        shape = HigShapes.large,
        color = MaterialTheme.colorScheme.surface,
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(vertical = 14.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            CapabilityCell(
                title = "基础",
                value = if (hasMediaPermission) "可用" else "待授权",
                modifier = Modifier.weight(1f),
            )
            CapabilitySeparator()
            CapabilityCell(
                title = "完整",
                value = if (folderCount > 0) "已授权" else "待选择",
                modifier = Modifier.weight(1f),
            )
            CapabilitySeparator()
            CapabilityCell(
                title = "高级",
                value = "需迁移",
                modifier = Modifier.weight(1f),
            )
        }
    }
}

@Composable
private fun CapabilityCell(
    title: String,
    value: String,
    modifier: Modifier = Modifier,
) {
    Column(
        modifier = modifier,
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Text(
            text = title,
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        Spacer(Modifier.height(3.dp))
        Text(
            text = value,
            style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.SemiBold),
            color = MaterialTheme.colorScheme.onSurface,
        )
    }
}

@Composable
private fun CapabilitySeparator() {
    Box(
        modifier = Modifier
            .width(0.5.dp)
            .height(30.dp)
            .background(MaterialTheme.colorScheme.outline),
    )
}

@Composable
private fun EntryIcon(icon: ImageVector) {
    Box(
        modifier = Modifier
            .size(34.dp)
            .background(MaterialTheme.colorScheme.primary.copy(alpha = 0.12f), CircleShape),
        contentAlignment = Alignment.Center,
    ) {
        Icon(
            imageVector = icon,
            contentDescription = null,
            tint = MaterialTheme.colorScheme.primary,
            modifier = Modifier.size(18.dp),
        )
    }
}

@Composable
private fun QuickChip(
    label: String,
    icon: ImageVector,
    onClick: () -> Unit,
) {
    Surface(
        onClick = onClick,
        shape = CircleShape,
        color = MaterialTheme.colorScheme.surfaceVariant,
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Icon(
                imageVector = icon,
                contentDescription = null,
                tint = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.size(15.dp),
            )
            Text(
                text = label,
                style = MaterialTheme.typography.labelMedium,
                color = MaterialTheme.colorScheme.onSurface,
            )
        }
    }
}
