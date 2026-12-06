package com.example.ui.screens

import android.widget.Toast
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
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
import androidx.compose.material.icons.outlined.Folder
import androidx.compose.material.icons.outlined.KeyboardArrowRight
import androidx.compose.material.icons.outlined.KeyboardArrowUp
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
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.example.data.model.RemoteEntry
import com.example.network.RemoteAccessStatus
import com.example.ui.LanViewModel
import com.example.ui.components.fileKindColor
import com.example.ui.components.fileKindIcon
import com.example.ui.components.fileKindOf
import com.example.ui.components.hig.HigButton
import com.example.ui.components.hig.HigButtonVariant
import com.example.ui.components.hig.HigEmptyState
import com.example.ui.components.hig.HigToolbar
import com.example.ui.theme.HigShapes
import com.example.util.FileHelper
import java.util.Locale
import kotlinx.coroutines.launch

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
        mutableStateOf(listOf(RemotePathNode("远程文件", "")))
    }
    var entries by remember(peerDeviceCode) { mutableStateOf<List<RemoteEntry>>(emptyList()) }
    var loading by remember(peerDeviceCode) { mutableStateOf(false) }
    var error by remember(peerDeviceCode) { mutableStateOf<String?>(null) }
    var downloads by remember(peerDeviceCode) {
        mutableStateOf<Map<String, Pair<Long, Long>>>(emptyMap())
    }
    val currentPath = pathStack.last().path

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
            .onFailure { error = it.message ?: "读取目录失败" }
        loading = false
    }

    val goUp = { if (pathStack.size > 1) pathStack = pathStack.dropLast(1) }
    BackHandler { if (pathStack.size > 1) goUp() else onBack() }

    fun startDownload(entry: RemoteEntry) {
        if (downloads.containsKey(entry.path)) return
        downloads = downloads + (entry.path to (0L to entry.size))
        scope.launch {
            val result = viewModel.downloadRemoteAccessFile(peerDeviceCode, entry) { done, total ->
                downloads = downloads + (entry.path to (done to total))
            }
            downloads = downloads - entry.path
            result.onSuccess { file ->
                Toast.makeText(
                    context,
                    "已保存到 ${file.parentFile?.name ?: "下载"}/${file.name}",
                    Toast.LENGTH_SHORT,
                ).show()
            }.onFailure { failure ->
                Toast.makeText(context, failure.message ?: "下载失败", Toast.LENGTH_SHORT).show()
            }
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
                    subtitle = peer?.nickname?.takeIf { it.isNotBlank() },
                    onBack = { if (pathStack.size > 1) goUp() else onBack() },
                )
                when (status) {
                    null, RemoteAccessStatus.REQUESTING -> WaitingContent(
                        onCancel = onBack,
                    )

                    RemoteAccessStatus.DENIED,
                    RemoteAccessStatus.FAILED,
                    RemoteAccessStatus.REVOKED,
                    -> ErrorContent(
                        message = access?.message ?: "远程访问不可用",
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
                                    text = "返回上一级",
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
                                    startDownload(entry)
                                }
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
            text = "等待对方授权…",
            style = MaterialTheme.typography.titleMedium,
            color = MaterialTheme.colorScheme.onSurface,
        )
        Spacer(Modifier.height(6.dp))
        Text(
            text = "对方确认共享文件夹后即可浏览和下载",
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        Spacer(Modifier.height(20.dp))
        HigButton(
            text = "取消",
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
        description = "需要对方重新授权后才能继续访问",
        modifier = Modifier.fillMaxSize(),
        action = {
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                HigButton(
                    text = "返回",
                    onClick = onBack,
                    variant = HigButtonVariant.Secondary,
                )
                HigButton(text = "重试", onClick = onRetry)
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
            title = "读取目录失败",
            description = error,
            modifier = Modifier.fillMaxSize(),
        )

        entries.isEmpty() -> HigEmptyState(
            icon = Icons.Outlined.Folder,
            title = "文件夹为空",
            description = "这里还没有可浏览的内容",
            modifier = Modifier.fillMaxSize(),
        )

        else -> LazyColumn(
            modifier = Modifier.fillMaxSize(),
            contentPadding = PaddingValues(horizontal = 16.dp, vertical = 12.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            items(entries, key = { it.path }) { entry ->
                RemoteEntryRow(
                    entry = entry,
                    progress = downloads[entry.path],
                    onClick = { onEntryClick(entry) },
                )
            }
        }
    }
}

@Composable
private fun RemoteEntryRow(
    entry: RemoteEntry,
    progress: Pair<Long, Long>?,
    onClick: () -> Unit,
) {
    val kind = fileKindOf("", entry.name)
    Surface(
        shape = HigShapes.medium,
        color = MaterialTheme.colorScheme.surface,
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
        modifier = Modifier
            .fillMaxWidth()
            .clip(HigShapes.medium)
            .clickable(onClick = onClick),
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 14.dp, vertical = 12.dp),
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
                modifier = Modifier.size(24.dp),
            )
            Spacer(Modifier.width(12.dp))
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = entry.name,
                    style = MaterialTheme.typography.bodyLarge,
                    color = MaterialTheme.colorScheme.onSurface,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                Spacer(Modifier.height(2.dp))
                Text(
                    text = when {
                        entry.isDir -> "文件夹"
                        progress != null -> progressText(progress)
                        else -> FileHelper.formatFileSize(entry.size)
                    },
                    style = MaterialTheme.typography.labelMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                if (!entry.isDir && progress != null) {
                    Spacer(Modifier.height(6.dp))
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
                Text(
                    text = "下载",
                    style = MaterialTheme.typography.labelMedium,
                    color = MaterialTheme.colorScheme.primary,
                )
            }
        }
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
        "下载中 · ${FileHelper.formatFileSize(done)}"
    }
}
