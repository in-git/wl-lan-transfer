package com.example.ui.chat

import top.yukonga.miuix.kmp.theme.MiuixTheme

import com.example.R

import com.example.AppStrings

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
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import top.yukonga.miuix.kmp.basic.HorizontalDivider
import top.yukonga.miuix.kmp.basic.Icon
import top.yukonga.miuix.kmp.basic.Surface
import top.yukonga.miuix.kmp.basic.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.example.data.local.PeerEntity
import com.example.ui.components.resolvedDisplayName
import com.example.ui.components.hig.HigAvatar
import com.example.ui.components.hig.HigSearchField
import com.example.ui.theme.BorderColor
import com.example.ui.theme.HigOnlineGreen
import com.example.ui.theme.HigShapes

/**
 * 转发目标选择弹层：全屏页面，顶部取消/标题、搜索框、设备列表多选、底部确定。
 */
@Composable
internal fun ForwardTargetDialog(
    peers: List<PeerEntity>,
    onDismiss: () -> Unit,
    onConfirm: (List<PeerEntity>) -> Unit,
    peerAliases: Map<String, String> = emptyMap(),
) {
    var query by remember { mutableStateOf("") }
    var selectedCodes by remember { mutableStateOf(setOf<String>()) }
    val unnamed = AppStrings.get(R.string.label_unnamed_device)
    val keyword = query.trim()

    val targets = remember(peers, peerAliases, keyword, unnamed) {
        peers
            .filter { peer ->
                val name = peer.resolvedDisplayName(peerAliases, unnamed)
                keyword.isEmpty() ||
                    name.contains(keyword, ignoreCase = true) ||
                    peer.nickname.contains(keyword, ignoreCase = true) ||
                    peer.ipAddress.contains(keyword, ignoreCase = true)
            }
            .sortedWith(
                compareByDescending<PeerEntity> { it.isOnline }
                    .thenBy { it.resolvedDisplayName(peerAliases, unnamed).lowercase() },
            )
    }

    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false),
    ) {
        Surface(
            color = MiuixTheme.colorScheme.surface,
            modifier = Modifier.fillMaxSize(),
        ) {
            Column(
                modifier = Modifier
                    .fillMaxSize()
                    .statusBarsPadding(),
            ) {
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(52.dp)
                        .padding(horizontal = 8.dp),
                ) {
                    Text(
                        text = AppStrings.get(R.string.action_cancel),
                        style = MiuixTheme.textStyles.body1,
                        color = MiuixTheme.colorScheme.onSurface,
                        modifier = Modifier
                            .align(Alignment.CenterStart)
                            .clip(HigShapes.small)
                            .clickable(role = Role.Button, onClick = onDismiss)
                            .padding(horizontal = 8.dp, vertical = 8.dp),
                    )
                    Text(
                        text = AppStrings.get(R.string.label_select_receiver),
                        style = MiuixTheme.textStyles.body2,
                        color = MiuixTheme.colorScheme.onSurface,
                        modifier = Modifier.align(Alignment.Center),
                    )
                }

                HigSearchField(
                    value = query,
                    onValueChange = { query = it },
                    placeholder = AppStrings.get(R.string.hint_search_devices),
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 16.dp),
                )

                if (targets.isEmpty()) {
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .weight(1f),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(
                            text = AppStrings.get(R.string.empty_no_forward_targets),
                            style = MiuixTheme.textStyles.body2,
                            color = MiuixTheme.colorScheme.onSurfaceVariantSummary,
                        )
                    }
                } else {
                    LazyColumn(
                        modifier = Modifier
                            .fillMaxWidth()
                            .weight(1f)
                            .padding(top = 8.dp),
                    ) {
                        items(targets, key = { it.deviceCode }) { peer ->
                            ForwardDeviceRow(
                                peer = peer,
                                nickname = peer.resolvedDisplayName(peerAliases, unnamed),
                                selected = peer.deviceCode in selectedCodes,
                                onToggle = {
                                    selectedCodes = if (peer.deviceCode in selectedCodes) {
                                        selectedCodes - peer.deviceCode
                                    } else {
                                        selectedCodes + peer.deviceCode
                                    }
                                },
                            )
                        }
                    }
                }

                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(MiuixTheme.colorScheme.surface)
                        .navigationBarsPadding(),
                ) {
                    HorizontalDivider(thickness = 0.5.dp, color = BorderColor)
                    val confirmEnabled = selectedCodes.isNotEmpty()
                    Surface(
                        onClick = {
                            val selected = peers.filter { it.deviceCode in selectedCodes }
                            onDismiss()
                            onConfirm(selected)
                        },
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
                            .padding(horizontal = 16.dp, vertical = 12.dp)
                            .height(48.dp),
                    ) {
                        Box(
                            modifier = Modifier.fillMaxSize(),
                            contentAlignment = Alignment.Center,
                        ) {
                            Text(
                                text = AppStrings.get(R.string.action_confirm),
                                style = MiuixTheme.textStyles.body2,
                                fontWeight = FontWeight.Normal,
                            )
                        }
                    }
                }
            }
        }
    }
}

/** 设备列表风格的多选行：头像 + 设备名 + 在线状态/IP + 勾选圆点。 */
@Composable
private fun ForwardDeviceRow(
    peer: PeerEntity,
    nickname: String,
    selected: Boolean,
    onToggle: () -> Unit,
) {
    val nameColor = if (peer.isOnline) {
        MiuixTheme.colorScheme.onSurface
    } else {
        MiuixTheme.colorScheme.onSurfaceVariantSummary
    }
    val secondaryColor = if (peer.isOnline) {
        MiuixTheme.colorScheme.onSurfaceVariantSummary
    } else {
        MiuixTheme.colorScheme.onSurfaceVariantSummary.copy(alpha = 0.7f)
    }

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .background(MiuixTheme.colorScheme.surface)
            .clickable(role = Role.Checkbox, onClick = onToggle)
            .heightIn(min = 56.dp)
            .padding(horizontal = 16.dp, vertical = 7.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        HigAvatar(
            nickname = nickname,
            platform = peer.platform,
            isOnline = peer.isOnline,
            size = 40.dp,
            showStatusDot = false,
            muted = !peer.isOnline,
        )
        Spacer(Modifier.width(12.dp))
        Column(
            modifier = Modifier.weight(1f),
            verticalArrangement = Arrangement.spacedBy(3.dp),
        ) {
            Text(
                text = nickname,
                fontSize = 15.5.sp,
                fontWeight = FontWeight.SemiBold,
                color = nameColor,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Row(verticalAlignment = Alignment.CenterVertically) {
                Box(
                    modifier = Modifier
                        .size(8.dp)
                        .clip(CircleShape)
                        .background(
                            if (peer.isOnline) HigOnlineGreen else secondaryColor.copy(alpha = 0.4f),
                        ),
                )
                Spacer(Modifier.width(6.dp))
                val statusColor = if (peer.isOnline) HigOnlineGreen else secondaryColor
                Text(
                    text = buildAnnotatedString {
                        withStyle(
                            SpanStyle(
                                fontWeight = if (peer.isOnline) FontWeight.SemiBold else FontWeight.Normal,
                                color = statusColor,
                            ),
                        ) {
                            append(
                                AppStrings.get(
                                    if (peer.isOnline) R.string.status_online else R.string.status_offline,
                                ),
                            )
                        }
                        if (peer.ipAddress.isNotBlank()) {
                            withStyle(
                                SpanStyle(
                                    fontWeight = FontWeight.Normal,
                                    color = secondaryColor,
                                ),
                            ) {
                                append(" · ")
                                append(peer.ipAddress)
                            }
                        }
                    },
                    fontSize = 15.5.sp,
                    color = secondaryColor,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
        Spacer(Modifier.width(8.dp))
        Box(
            modifier = Modifier
                .size(22.dp)
                .clip(CircleShape)
                .background(
                    if (selected) MiuixTheme.colorScheme.primary else MiuixTheme.colorScheme.surface,
                )
                .border(
                    width = 1.5.dp,
                    color = if (selected) {
                        MiuixTheme.colorScheme.primary
                    } else {
                        MiuixTheme.colorScheme.onSurfaceVariantSummary.copy(alpha = 0.45f)
                    },
                    shape = CircleShape,
                ),
            contentAlignment = Alignment.Center,
        ) {
            if (selected) {
                Icon(
                    imageVector = Icons.Filled.Check,
                    contentDescription = AppStrings.get(R.string.label_selected),
                    tint = MiuixTheme.colorScheme.onPrimary,
                    modifier = Modifier.size(14.dp),
                )
            }
        }
    }
}
