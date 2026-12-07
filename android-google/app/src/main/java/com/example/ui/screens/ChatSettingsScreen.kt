package com.example.ui.screens

import android.widget.Toast
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.DeleteOutline
import androidx.compose.material.icons.outlined.FolderOpen
import androidx.compose.material.icons.outlined.Security
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.example.ui.LanViewModel
import com.example.ui.components.HigAlertDialog
import com.example.ui.components.TrustLevelDialog
import com.example.ui.components.hig.HigListRow
import com.example.ui.components.hig.HigListSection
import com.example.ui.components.hig.HigSectionLabel
import com.example.ui.components.hig.HigToolbar
import com.example.ui.components.trustLevelName

@Composable
fun ChatSettingsScreen(
    peerDeviceCode: String,
    viewModel: LanViewModel,
    onBack: () -> Unit,
    onOpenRemoteAccess: () -> Unit = {},
) {
    val context = LocalContext.current
    val peer by viewModel.observePeer(peerDeviceCode).collectAsStateWithLifecycle(initialValue = null)
    val peerName = peer?.nickname?.takeIf { it.isNotBlank() } ?: "该设备"
    var showClearConfirm by rememberSaveable { mutableStateOf(false) }
    var showTrustDialog by rememberSaveable { mutableStateOf(false) }
    val trustedPeers by viewModel.trustedPeers.collectAsStateWithLifecycle()
    val trustLevel = trustedPeers.firstOrNull { it.deviceCode == peerDeviceCode }?.level ?: 0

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
                    title = "聊天设置",
                    onBack = onBack,
                )
                Column(
                    modifier = Modifier
                        .weight(1f)
                        .fillMaxWidth()
                        .verticalScroll(rememberScrollState())
                        .padding(horizontal = 16.dp)
                        .padding(bottom = 24.dp),
                ) {
                    Spacer(Modifier.size(8.dp))
                    HigSectionLabel("信任")
                    HigListSection {
                        HigListRow(
                            title = "设备信任",
                            subtitle = trustLevelSubtitle(trustLevel),
                            onClick = { showTrustDialog = true },
                            leading = {
                                Icon(
                                    imageVector = Icons.Outlined.Security,
                                    contentDescription = null,
                                    tint = MaterialTheme.colorScheme.primary,
                                    modifier = Modifier.size(20.dp),
                                )
                            },
                            showChevron = true,
                        )
                    }
                    if (trustLevel >= 2 && peer?.isOnline == true) {
                        Spacer(Modifier.size(16.dp))
                        HigSectionLabel("远程访问")
                        HigListSection {
                            HigListRow(
                                title = "远程文件",
                                subtitle = "浏览并下载对方授权的文件夹，只读访问",
                                onClick = onOpenRemoteAccess,
                                leading = {
                                    Icon(
                                        imageVector = Icons.Outlined.FolderOpen,
                                        contentDescription = null,
                                        tint = MaterialTheme.colorScheme.primary,
                                        modifier = Modifier.size(20.dp),
                                    )
                                },
                                showChevron = true,
                            )
                        }
                    }
                    Spacer(Modifier.size(16.dp))
                    HigSectionLabel("消息")
                    HigListSection {
                        ClearChatRow(
                            subtitle = "删除与 $peerName 的聊天记录，操作不可恢复",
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
            title = "清空聊天记录",
            onDismiss = { showClearConfirm = false },
            confirmText = "清空",
            onConfirm = {
                showClearConfirm = false
                viewModel.clearChat(peerDeviceCode)
                Toast.makeText(context, "已清空聊天记录", Toast.LENGTH_SHORT).show()
                onBack()
            },
            dismissText = "取消",
            content = {
                Text(
                    text = "确定要删除与 $peerName 的全部聊天记录吗？此操作不可恢复。",
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            },
        )
    }
}

private fun trustLevelSubtitle(level: Int): String = when (level) {
    2 -> "${trustLevelName(level)} · 已完成验证码配对"
    1 -> "${trustLevelName(level)} · 发送文件无需确认"
    else -> "${trustLevelName(level)} · 发送文件前需要确认"
}

@Composable
private fun ClearChatRow(
    subtitle: String,
    onClick: () -> Unit,
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = 56.dp)
            .clickable(role = Role.Button, onClick = onClick)
            .padding(horizontal = 14.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(
            imageVector = Icons.Outlined.DeleteOutline,
            contentDescription = null,
            tint = MaterialTheme.colorScheme.error,
            modifier = Modifier.size(20.dp),
        )
        Spacer(Modifier.size(10.dp))
        Column(modifier = Modifier.weight(1f)) {
            Text(
                text = "清空聊天记录",
                style = MaterialTheme.typography.titleSmall,
                color = MaterialTheme.colorScheme.error,
            )
            Spacer(Modifier.size(2.dp))
            Text(
                text = subtitle,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}
