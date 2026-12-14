package com.example.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.absoluteOffset
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.DpOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.ui.theme.HigShapes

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
 * 微信风格的通用右键 / 长按菜单：
 * 圆角浮层 + 细边框 + 18dp 图标 + 14sp 文字，危险项使用红色，可用 [HigContextMenuItem.dividerBefore] 分组。
 */
@Composable
fun HigContextMenu(
    expanded: Boolean,
    onDismiss: () -> Unit,
    items: List<HigContextMenuItem>,
    offset: DpOffset = DpOffset.Zero,
) {
    // 以触点位置作为菜单锚点，避免菜单从整块内容的底边再叠加触点偏移，导致 Y 轴离触点过远
    Box(
        modifier = Modifier
            .absoluteOffset(x = offset.x, y = offset.y)
            .size(0.dp),
    ) {
        DropdownMenu(
            expanded = expanded,
            onDismissRequest = onDismiss,
            modifier = Modifier
                .width(200.dp)
                .background(Color.Transparent),
            shape = HigShapes.medium,
            containerColor = MaterialTheme.colorScheme.surface,
            shadowElevation = 10.dp,
            border = androidx.compose.foundation.BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
            offset = DpOffset.Zero,
        ) {
            items.forEach { item ->
                if (item.dividerBefore) {
                    HorizontalDivider(
                        modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
                        thickness = 0.5.dp,
                        color = MaterialTheme.colorScheme.outline,
                    )
                }
                val labelColor = when {
                    item.destructive -> MaterialTheme.colorScheme.error
                    item.accentColor != null -> item.accentColor
                    else -> MaterialTheme.colorScheme.onSurface
                }
                val iconColor = when {
                    item.destructive -> MaterialTheme.colorScheme.error
                    item.accentColor != null -> item.accentColor
                    else -> MaterialTheme.colorScheme.onSurfaceVariant
                }
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clickable(role = Role.Button) {
                            onDismiss()
                            item.onClick()
                        }
                        .padding(horizontal = 14.dp, vertical = 9.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    Icon(
                        imageVector = item.icon,
                        contentDescription = null,
                        tint = iconColor,
                        modifier = Modifier.size(18.dp),
                    )
                    Text(
                        text = item.label,
                        fontSize = 14.sp,
                        color = labelColor,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
        }
    }
}
