package com.example.ui.chat

import top.yukonga.miuix.kmp.theme.MiuixTheme

import com.example.R

import com.example.AppStrings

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
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Close
import top.yukonga.miuix.kmp.basic.HorizontalDivider
import top.yukonga.miuix.kmp.basic.Icon
import top.yukonga.miuix.kmp.basic.Surface
import top.yukonga.miuix.kmp.basic.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.example.data.local.PeerEntity
import com.example.ui.components.resolvedDisplayName
import com.example.ui.components.hig.HigIconButton
import com.example.ui.theme.BorderColor
import com.example.ui.theme.HigShapes

/**
 * 转发目标选择弹层（macOS HIG 风格）：毛玻璃浮层 + 圆角面板 + 分组列表行。
 */
@Composable
internal fun ForwardTargetDialog(
    peers: List<PeerEntity>,
    onDismiss: () -> Unit,
    onSelect: (PeerEntity) -> Unit,
    peerAliases: Map<String, String> = emptyMap(),
) {
    val targets = peers

    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false),
    ) {
        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(Color.Black.copy(alpha = 0.32f))
                .clickable(
                    interactionSource = androidx.compose.foundation.interaction.MutableInteractionSource(),
                    indication = null,
                    onClick = onDismiss,
                ),
            contentAlignment = Alignment.Center,
        ) {
            Surface(
                shape = HigShapes.dialog,
                color = MiuixTheme.colorScheme.surface,
                shadowElevation = 0.dp,
                modifier = Modifier
                    .fillMaxWidth(0.92f)
                    .widthIn(max = 420.dp)
                    .clip(HigShapes.dialog)
                    .clickable(
                        interactionSource = androidx.compose.foundation.interaction.MutableInteractionSource(),
                        indication = null,
                    ) {},
            ) {
                Column {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(48.dp)
                            .padding(start = 16.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(
                            text = AppStrings.get(R.string.label_forward_to),
                            style = MiuixTheme.textStyles.title4.copy(
                                fontWeight = FontWeight.SemiBold,
                            ),
                            color = MiuixTheme.colorScheme.onSurface,
                            modifier = Modifier.weight(1f),
                        )
                        HigIconButton(
                            icon = Icons.Outlined.Close,
                            contentDescription = AppStrings.get(R.string.action_close),
                            onClick = onDismiss,
                            modifier = Modifier.padding(end = 8.dp),
                        )
                    }
                    HorizontalDivider(thickness = 0.5.dp, color = BorderColor)
                    if (targets.isEmpty()) {
                        Box(
                            modifier = Modifier
                                .fillMaxWidth()
                                .heightIn(min = 120.dp),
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
                                .heightIn(max = 380.dp),
                        ) {
                            items(targets, key = { it.deviceCode }) { peer ->
                                ForwardTargetRow(
                                    nickname = peer.resolvedDisplayName(
                                        peerAliases,
                                        AppStrings.get(R.string.label_unnamed_device),
                                    ),
                                    platform = peer.platform,
                                    isOnline = peer.isOnline,
                                    onClick = {
                                        onDismiss()
                                        onSelect(peer)
                                    },
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}
