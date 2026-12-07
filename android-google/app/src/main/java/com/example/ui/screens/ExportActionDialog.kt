package com.example.ui.screens

import com.example.R

import com.example.AppStrings

import android.content.Context
import android.net.Uri
import android.widget.Toast
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.KeyboardArrowLeft
import androidx.compose.material.icons.automirrored.outlined.Send
import androidx.compose.material.icons.outlined.Download
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.example.ui.LanViewModel
import com.example.ui.components.DeviceList
import com.example.ui.components.DeviceListStyle
import com.example.ui.components.hig.HigButton
import com.example.ui.components.hig.HigButtonSize
import com.example.ui.components.hig.HigButtonVariant
import com.example.ui.theme.HigShapes
import com.example.util.FileHelper
import com.example.util.MediaItem
import java.io.File
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

data class ExportItem(
    val uri: Uri,
    val displayName: String,
    val mimeType: String,
    val sizeBytes: Long,
    val localPath: String? = null,
)

fun MediaItem.toExportItem(): ExportItem = ExportItem(
    uri = uri,
    displayName = displayName,
    mimeType = mimeType,
    sizeBytes = sizeBytes,
)

private enum class ExportStage { MENU, DEVICE, SAVING }

@Composable
fun ExportActionDialog(
    items: List<ExportItem>,
    viewModel: LanViewModel,
    onDismiss: () -> Unit,
) {
    if (items.isEmpty()) return
    val context = LocalContext.current
    val peers by viewModel.allPeers.collectAsStateWithLifecycle()
    var stage by remember { mutableStateOf(ExportStage.MENU) }
    var savedCount by remember { mutableStateOf(0) }
    var totalCount by remember { mutableStateOf(items.size) }
    val totalSize = remember(items) { items.sumOf { it.sizeBytes } }

    LaunchedEffect(stage) {
        if (stage != ExportStage.SAVING) return@LaunchedEffect
        val pair = saveItemsToLocal(context, items)
        savedCount = pair.first
        totalCount = pair.second
        val message = if (savedCount == totalCount) {
            AppStrings.get(R.string.status_saved)
        } else {
            AppStrings.get(R.string.status_partial_save_failed)
        }
        Toast.makeText(context, message, Toast.LENGTH_LONG).show()
        onDismiss()
    }

    Dialog(
        onDismissRequest = { if (stage != ExportStage.SAVING) onDismiss() },
        properties = DialogProperties(usePlatformDefaultWidth = false),
    ) {
        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(Color.Black.copy(alpha = 0.32f))
                .clickable(enabled = stage != ExportStage.SAVING, onClick = onDismiss),
            contentAlignment = Alignment.Center,
        ) {
            Surface(
                shape = HigShapes.dialog,
                color = MaterialTheme.colorScheme.surface,
                modifier = Modifier
                    .padding(24.dp)
                    .widthIn(max = 420.dp)
                    .fillMaxWidth()
                    .clickable(enabled = false) {},
            ) {
                Column(modifier = Modifier.padding(20.dp)) {
                    when (stage) {
                        ExportStage.MENU -> MenuContent(
                            itemCount = items.size,
                            totalSize = totalSize,
                            onSend = { stage = ExportStage.DEVICE },
                            onSave = { stage = ExportStage.SAVING },
                            onCancel = onDismiss,
                        )

                        ExportStage.DEVICE -> DeviceContent(
                            peers = peers,
                            onBack = { stage = ExportStage.MENU },
                            onPick = { peer ->
                                viewModel.sendUris(
                                    peer = peer,
                                    uris = items.map { it.uri },
                                    overrideLocalPaths = items.mapNotNull { item ->
                                        item.localPath?.takeIf { it.isNotBlank() }?.let { item.uri to it }
                                    }.toMap(),
                                )
                                Toast.makeText(
                                    context,
                                    AppStrings.get(R.string.status_added_to_queue),
                                    Toast.LENGTH_SHORT,
                                ).show()
                                onDismiss()
                            },
                            onCancel = onDismiss,
                        )

                        ExportStage.SAVING -> SavingContent(itemCount = items.size)
                    }
                }
            }
        }
    }
}

@Composable
private fun MenuContent(
    itemCount: Int,
    totalSize: Long,
    onSend: () -> Unit,
    onSave: () -> Unit,
    onCancel: () -> Unit,
) {
    Text(
        text = AppStrings.get(R.string.export_title, itemCount),
        style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.SemiBold),
        color = MaterialTheme.colorScheme.onSurface,
    )
    Text(
        text = AppStrings.get(R.string.label_total_size, FileHelper.formatFileSize(totalSize)),
        style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = Modifier.padding(top = 4.dp),
    )

    Spacer(Modifier.height(16.dp))
    ExportOptionRow(
        icon = Icons.AutoMirrored.Outlined.Send,
        title = AppStrings.get(R.string.action_send_to_lan),
        onClick = onSend,
    )
    Spacer(Modifier.height(8.dp))
    ExportOptionRow(
        icon = Icons.Outlined.Download,
        title = AppStrings.get(R.string.action_save_to_device),
        onClick = onSave,
    )

    HigButton(
        text = AppStrings.get(R.string.action_cancel),
        onClick = onCancel,
        variant = HigButtonVariant.Secondary,
        modifier = Modifier
            .fillMaxWidth()
            .padding(top = 16.dp),
    )
}

@Composable
private fun DeviceContent(
    peers: List<com.example.data.local.PeerEntity>,
    onBack: () -> Unit,
    onPick: (com.example.data.local.PeerEntity) -> Unit,
    onCancel: () -> Unit,
) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Icon(
            imageVector = Icons.AutoMirrored.Outlined.KeyboardArrowLeft,
            contentDescription = AppStrings.get(R.string.action_back),
            tint = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier
                .size(24.dp)
                .clickable(onClick = onBack),
        )
        Spacer(Modifier.width(8.dp))
        Text(
            text = AppStrings.get(R.string.label_select_receiver),
            style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.SemiBold),
            color = MaterialTheme.colorScheme.onSurface,
        )
    }
    DeviceList(
        peers = peers,
        style = DeviceListStyle.Contact,
        onPeerClick = onPick,
        modifier = Modifier
            .padding(top = 12.dp)
            .heightIn(max = 360.dp),
        emptyText = AppStrings.get(R.string.empty_no_lan_devices),
    )
    HigButton(
        text = AppStrings.get(R.string.action_cancel),
        onClick = onCancel,
        variant = HigButtonVariant.Secondary,
        modifier = Modifier
            .fillMaxWidth()
            .padding(top = 12.dp),
    )
}

@Composable
private fun SavingContent(itemCount: Int) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(vertical = 24.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        CircularProgressIndicator(
            color = MaterialTheme.colorScheme.primary,
            modifier = Modifier.size(30.dp),
        )
        Text(
            text = AppStrings.get(R.string.status_saving_files, itemCount),
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}

@Composable
private fun ExportOptionRow(
    icon: ImageVector,
    title: String,
    onClick: () -> Unit,
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clickable(onClick = onClick)
            .background(MaterialTheme.colorScheme.surfaceVariant, HigShapes.small)
            .padding(horizontal = 14.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(
            imageVector = icon,
            contentDescription = null,
            tint = MaterialTheme.colorScheme.primary,
            modifier = Modifier.size(22.dp),
        )
        Spacer(Modifier.width(12.dp))
        Column(modifier = Modifier.weight(1f)) {
            Text(
                text = title,
                style = MaterialTheme.typography.titleSmall,
                color = MaterialTheme.colorScheme.onSurface,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

@Composable
fun ExportSelectionBar(
    count: Int,
    totalSize: Long,
    onExport: () -> Unit,
    onClear: () -> Unit,
) {
    Surface(
        color = MaterialTheme.colorScheme.surface,
        shadowElevation = 8.dp,
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .navigationBarsPadding()
                .padding(horizontal = 16.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = AppStrings.get(R.string.label_selected_items, count),
                    style = MaterialTheme.typography.titleSmall.copy(fontWeight = FontWeight.SemiBold),
                    color = MaterialTheme.colorScheme.onSurface,
                )
                Text(
                    text = FileHelper.formatFileSize(totalSize),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            HigButton(
                text = AppStrings.get(R.string.action_cancel),
                onClick = onClear,
                variant = HigButtonVariant.Ghost,
                size = HigButtonSize.Sm,
            )
            Spacer(Modifier.width(8.dp))
            HigButton(
                text = AppStrings.get(R.string.action_export),
                onClick = onExport,
                size = HigButtonSize.Sm,
            )
        }
    }
}

private suspend fun saveItemsToLocal(
    context: Context,
    items: List<ExportItem>,
): Pair<Int, Int> = withContext(Dispatchers.IO) {
    val dir = FileHelper.getAppDownloadsDir(context)
    var saved = 0
    items.forEach { item ->
        val target = FileHelper.allocateUniqueFile(dir, item.displayName)
        val ok = runCatching {
            val localFile = item.localPath?.let { File(it).takeIf(File::exists) }
            val input = localFile?.inputStream() ?: context.contentResolver.openInputStream(item.uri)
            input?.use { source ->
                target.outputStream().use { output -> source.copyTo(output) }
            } != null
        }.getOrDefault(false)
        if (ok) {
            saved++
        } else {
            target.delete()
        }
    }
    saved to items.size
}
