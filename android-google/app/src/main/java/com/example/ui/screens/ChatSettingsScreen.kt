package com.example.ui.screens

import androidx.compose.ui.state.ToggleableState

import top.yukonga.miuix.kmp.theme.MiuixTheme

import com.example.R

import com.example.AppStrings

import android.widget.Toast
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.DeleteOutline
import androidx.compose.material.icons.outlined.FolderOpen
import androidx.compose.material.icons.outlined.Security
import top.yukonga.miuix.kmp.basic.Checkbox
import top.yukonga.miuix.kmp.basic.Scaffold
import top.yukonga.miuix.kmp.basic.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.example.ui.LanViewModel
import com.example.ui.components.HigAlertDialog
import com.example.ui.components.TrustLevelDialog
import com.example.ui.components.resolvedDisplayName
import com.example.ui.components.trustLevelName
import com.example.network.NetworkUtils
import com.example.ui.components.hig.HigToolbar
import com.example.ui.settings.SettingsCard
import com.example.ui.settings.SettingsRow

@Composable
fun ChatSettingsScreen(
    peerDeviceCode: String,
    viewModel: LanViewModel,
    onBack: () -> Unit,
    onOpenRemoteAccess: () -> Unit = {},
) {
    val context = LocalContext.current
    val peer by viewModel.observePeer(peerDeviceCode).collectAsStateWithLifecycle(initialValue = null)
    val peerAliases by viewModel.peerAliases.collectAsStateWithLifecycle()
    val peerName = peer?.resolvedDisplayName(
        peerAliases,
        AppStrings.get(R.string.label_device_with_code, NetworkUtils.formatDeviceCode(peerDeviceCode)),
    ) ?: AppStrings.get(R.string.label_device_with_code, NetworkUtils.formatDeviceCode(peerDeviceCode))
    var showClearConfirm by rememberSaveable { mutableStateOf(false) }
    var clearFilesToo by rememberSaveable { mutableStateOf(false) }
    var showTrustDialog by rememberSaveable { mutableStateOf(false) }
    val trustedPeers by viewModel.trustedPeers.collectAsStateWithLifecycle()
    val trustLevel = trustedPeers.firstOrNull { it.deviceCode == peerDeviceCode }?.level ?: 0

    Scaffold(
        containerColor = MiuixTheme.colorScheme.background,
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
                    title = AppStrings.get(R.string.label_chat_settings),
                    onBack = onBack,
                )
                Column(
                    modifier = Modifier
                        .weight(1f)
                        .fillMaxWidth()
                        .verticalScroll(rememberScrollState())
                        .padding(horizontal = 20.dp)
                        .padding(bottom = 28.dp),
                ) {
                    SettingsCard {
                        SettingsRow(
                            title = AppStrings.get(R.string.label_device_trust),
                            icon = Icons.Outlined.Security,
                            value = trustLevelName(trustLevel),
                            showChevron = true,
                            onClick = { showTrustDialog = true },
                        )
                    }
                    if (trustLevel >= 2 && peer?.isOnline == true) {
                        SettingsCard {
                            SettingsRow(
                                title = AppStrings.get(R.string.label_remote_files),
                                icon = Icons.Outlined.FolderOpen,
                                showChevron = true,
                                onClick = onOpenRemoteAccess,
                            )
                        }
                    }
                    SettingsCard {
                        SettingsRow(
                            title = AppStrings.get(R.string.label_clear_chat),
                            icon = Icons.Outlined.DeleteOutline,
                            destructive = true,
                            showChevron = true,
                            onClick = { showClearConfirm = true },
                        )
                    }
                }
            }
        }
    }

    if (showTrustDialog) {
        TrustLevelDialog(
            peerName = peerName,
            currentLevel = trustLevel,
            canPair = peer?.isOnline == true,
            onDismiss = { showTrustDialog = false },
            onSelectNormal = { peer?.let { viewModel.setTrustLevel(it, 1) } },
            onSelectAbsolute = { peer?.let { viewModel.startAbsoluteTrust(it) } },
            onRemove = { peer?.let { viewModel.setTrustLevel(it, 0) } },
        )
    }

    if (showClearConfirm) {
        HigAlertDialog(
            title = AppStrings.get(R.string.label_clear_chat),
            onDismiss = { showClearConfirm = false },
            confirmText = AppStrings.get(R.string.action_clear),
            onConfirm = {
                showClearConfirm = false
                viewModel.clearChat(peerDeviceCode, clearFilesToo)
                Toast.makeText(context, AppStrings.get(R.string.status_chat_cleared), Toast.LENGTH_SHORT).show()
                onBack()
            },
            dismissText = AppStrings.get(R.string.action_cancel),
            content = {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text(
                        text = AppStrings.get(R.string.dialog_delete_irreversible),
                        style = MiuixTheme.textStyles.body2,
                        color = MiuixTheme.colorScheme.onSurfaceVariantSummary,
                    )
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clickable { clearFilesToo = !clearFilesToo },
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Checkbox(
                            state = if (clearFilesToo) ToggleableState.On else ToggleableState.Off,
                            onClick = { clearFilesToo = !clearFilesToo },
                        )
                        Spacer(Modifier.size(6.dp))
                        Text(
                            text = AppStrings.get(R.string.label_delete_peer_files_too),
                            style = MiuixTheme.textStyles.body2,
                            color = MiuixTheme.colorScheme.onSurface,
                        )
                    }
                }
            },
        )
    }
}
