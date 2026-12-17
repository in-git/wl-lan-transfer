package com.example.ui.components

import top.yukonga.miuix.kmp.theme.MiuixTheme

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.absoluteOffset
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import top.yukonga.miuix.kmp.overlay.OverlayListPopup
import top.yukonga.miuix.kmp.basic.HorizontalDivider
import top.yukonga.miuix.kmp.basic.PopupPositionProvider
import top.yukonga.miuix.kmp.basic.Icon
import top.yukonga.miuix.kmp.basic.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.DpOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.ui.theme.BorderColor

/** 通用右键 / 长按菜单项。 */
data class HigContextMenuItem(
    val icon: ImageVector,
    val label: String,
    val onClick: () -> Unit,
    val destructive: Boolean = false,
    val accentColor: Color? = null,
    val dividerBefore: Boolean = false,
)

/**
 * 全局统一的长按 / 右键菜单：
 * 18dp 圆角浮层 + 白色卡片 + 细边框。
 */
@Composable
fun HigContextMenu(
    expanded: Boolean,
    onDismiss: () -> Unit,
    items: List<HigContextMenuItem>,
    offset: DpOffset = DpOffset.Zero,
    modifier: Modifier = Modifier,
    alignment: PopupPositionProvider.Align = PopupPositionProvider.Align.Start,
) {
    Box(
        modifier = modifier
            .absoluteOffset(x = offset.x, y = offset.y)
            .size(0.dp),
    ) {
        OverlayListPopup(
            show = expanded,
            alignment = alignment,
            onDismissRequest = onDismiss,
        ) {
            Column(
                modifier = Modifier
                    .widthIn(min = 180.dp, max = 220.dp)
                    .clip(RoundedCornerShape(18.dp))
                    .background(MiuixTheme.colorScheme.surface)
            ) {
                items.forEachIndexed { index, item ->
                    if (item.dividerBefore && index > 0) {
                        HorizontalDivider(
                            modifier = Modifier.padding(horizontal = 16.dp),
                            thickness = 0.5.dp,
                            color = BorderColor,
                        )
                    }
                    val labelColor = when {
                        item.destructive -> MiuixTheme.colorScheme.error
                        item.accentColor != null -> item.accentColor
                        else -> MiuixTheme.colorScheme.onSurface
                    }
                    val iconColor = when {
                        item.destructive -> MiuixTheme.colorScheme.error
                        item.accentColor != null -> item.accentColor
                        else -> MiuixTheme.colorScheme.onSurfaceVariantSummary
                    }
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(18.dp))
                            .clickable(role = Role.Button) {
                                onDismiss()
                                item.onClick()
                            }
                            .padding(horizontal = 16.dp, vertical = 12.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        Icon(
                            imageVector = item.icon,
                            contentDescription = null,
                            tint = iconColor,
                            modifier = Modifier.size(20.dp),
                        )
                        Text(
                            text = item.label,
                            fontSize = 14.5.sp,
                            color = labelColor,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                }
            }
        }
    }
}
