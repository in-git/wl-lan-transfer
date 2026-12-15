package com.example.ui.screens

import top.yukonga.miuix.kmp.theme.MiuixTheme

import com.example.R

import com.example.AppStrings

import android.net.Uri
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import top.yukonga.miuix.kmp.basic.Surface
import top.yukonga.miuix.kmp.basic.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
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
    val peerAliases by viewModel.peerAliases.collectAsStateWithLifecycle()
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
        Surface(
            color = MiuixTheme.colorScheme.background,
            modifier = Modifier.fillMaxSize(),
        ) {
            Column(
                modifier = Modifier
                    .fillMaxSize()
                    .statusBarsPadding(),
            ) {
                Text(
                    text = AppStrings.get(R.string.label_share_to_device),
                    style = MiuixTheme.textStyles.title4.copy(
                        fontWeight = FontWeight.SemiBold,
                    ),
                    color = MiuixTheme.colorScheme.onSurface,
                    modifier = Modifier.padding(top = 16.dp, start = 16.dp, end = 16.dp),
                )
                Text(
                    text = content.summary(),
                    style = MiuixTheme.textStyles.footnote1,
                    color = MiuixTheme.colorScheme.onSurfaceVariantSummary,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.padding(top = 6.dp, start = 16.dp, end = 16.dp),
                )
                DeviceList(
                    peers = peers,
                    style = DeviceListStyle.Contact,
                    onPeerClick = { peer -> sendTo(peer) },
                    modifier = Modifier
                        .padding(top = 12.dp)
                        .weight(1f),
                    emptyText = AppStrings.get(R.string.empty_no_lan_devices),
                    peerAliases = peerAliases,
                )
                HigButton(
                    text = AppStrings.get(R.string.action_cancel),
                    onClick = onDismiss,
                    variant = HigButtonVariant.Secondary,
                    modifier = Modifier
                        .padding(top = 12.dp, bottom = 16.dp, start = 16.dp, end = 16.dp)
                        .fillMaxWidth(),
                )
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
