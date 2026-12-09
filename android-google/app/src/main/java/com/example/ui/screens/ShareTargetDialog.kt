package com.example.ui.screens

import com.example.R

import com.example.AppStrings

import android.net.Uri
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.example.data.local.PeerEntity
import com.example.ui.LanViewModel
import com.example.ui.components.DeviceList
import com.example.ui.components.DeviceListStyle
import com.example.ui.components.hig.HigButton
import com.example.ui.components.hig.HigButtonVariant
import com.example.ui.theme.HigShapes

data class SharedFileItem(
    val uri: Uri,
    val localPath: String,
    val displayName: String,
    val sizeBytes: Long,
    val mimeType: String,
)

data class SharedContent(
    val text: String?,
    val files: List<SharedFileItem>,
    /** 直接分享目标带入的会话设备码 */
    val peerCode: String? = null,
)

@Composable
fun ShareTargetDialog(
    content: SharedContent,
    viewModel: LanViewModel,
    onDismiss: () -> Unit,
    onSent: (PeerEntity) -> Unit,
) {
    val peers by viewModel.allPeers.collectAsStateWithLifecycle()
    var autoSent by rememberSaveable(content.peerCode) { mutableStateOf(false) }
    val autoTarget = content.peerCode?.let { code -> peers.firstOrNull { it.deviceCode == code } }

    fun sendTo(peer: PeerEntity) {
        if (!content.text.isNullOrBlank()) {
            viewModel.sendText(peer, content.text)
        }
        if (content.files.isNotEmpty()) {
            viewModel.sendUris(
                peer = peer,
                uris = content.files.map { it.uri },
                overrideLocalPaths = content.files.associate { it.uri to it.localPath },
            )
        }
        onSent(peer)
    }

    LaunchedEffect(autoTarget) {
        if (!autoSent && autoTarget != null) {
            autoSent = true
            sendTo(autoTarget)
        }
    }

    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false),
    ) {
        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(Color.Black.copy(alpha = 0.32f))
                .clickable(onClick = onDismiss),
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
                Column(
                    modifier = Modifier.padding(20.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    Text(
                        text = AppStrings.get(R.string.label_share_to_device),
                        style = MaterialTheme.typography.titleMedium.copy(
                            fontWeight = FontWeight.SemiBold,
                        ),
                        color = MaterialTheme.colorScheme.onSurface,
                    )
                    Text(
                        text = content.summary(),
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.padding(top = 6.dp),
                    )
                    DeviceList(
                        peers = peers,
                        style = DeviceListStyle.Contact,
                        onPeerClick = { peer -> sendTo(peer) },
                        modifier = Modifier
                            .padding(top = 12.dp)
                            .heightIn(max = 380.dp),
                        emptyText = AppStrings.get(R.string.empty_no_lan_devices),
                    )
                    HigButton(
                        text = AppStrings.get(R.string.action_cancel),
                        onClick = onDismiss,
                        variant = HigButtonVariant.Secondary,
                        modifier = Modifier
                            .padding(top = 12.dp)
                            .fillMaxWidth(),
                    )
                }
            }
        }
    }
}

private fun SharedContent.summary(): String {
    if (!text.isNullOrBlank()) {
        val singleLine = text.replace('\n', ' ').trim()
        return if (singleLine.length > 80) AppStrings.get(R.string.share_text_preview_truncated, singleLine.take(80)) else AppStrings.get(R.string.share_text_preview, singleLine)
    }
    if (files.isEmpty()) return AppStrings.get(R.string.status_empty_content)
    if (files.size == 1) return files.first().displayName
    return if (files.size > 2) {
        AppStrings.get(
            R.string.share_files_summary_more,
            files.size,
            files.take(2).joinToString(AppStrings.get(R.string.list_separator)) { it.displayName },
        )
    } else {
        AppStrings.get(
            R.string.share_files_summary,
            files.size,
            files.take(2).joinToString(AppStrings.get(R.string.list_separator)) { it.displayName },
        )
    }
}
