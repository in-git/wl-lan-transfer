package com.example.ui.components

import top.yukonga.miuix.kmp.theme.MiuixTheme
import com.example.ui.theme.BorderColor

import com.example.R

import com.example.AppStrings

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.Chat
import androidx.compose.material.icons.outlined.History
import androidx.compose.material.icons.outlined.Settings
import androidx.compose.material.icons.outlined.Star
import top.yukonga.miuix.kmp.basic.HorizontalDivider
import top.yukonga.miuix.kmp.basic.Icon
import top.yukonga.miuix.kmp.basic.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.example.ui.components.hig.HigUnreadBadge

enum class MainTab(val labelRes: Int, val icon: ImageVector) {
    MESSAGES(R.string.tab_chats, Icons.AutoMirrored.Outlined.Chat),
    IMPORTANT(R.string.label_important, Icons.Outlined.Star),
    RECENT(R.string.label_recent, Icons.Outlined.History),
    SETTINGS(R.string.label_settings, Icons.Outlined.Settings),
}

@Composable
fun MainBottomBar(
    selected: MainTab,
    onSelect: (MainTab) -> Unit,
    unreadCount: Int = 0,
) {
    val colors = MiuixTheme.colorScheme
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .background(colors.surface.copy(alpha = 0.94f))
            .navigationBarsPadding(),
    ) {
        HorizontalDivider(thickness = 0.5.dp, color = BorderColor)
        Row(modifier = Modifier.fillMaxWidth().height(56.dp)) {
            MainTab.entries.forEach { tab ->
                val isSelected = selected == tab
                val itemColor = if (isSelected) colors.primary else colors.onSurfaceVariantSummary
                val label = AppStrings.get(tab.labelRes)
                Column(
                    modifier = Modifier
                        .weight(1f)
                        .fillMaxHeight()
                        .clickable(role = Role.Tab) { onSelect(tab) }
                        .padding(top = 8.dp, bottom = 6.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    Box {
                        Icon(
                            imageVector = tab.icon,
                            contentDescription = label,
                            tint = itemColor,
                            modifier = Modifier.size(24.dp),
                        )
                        if (tab == MainTab.MESSAGES && unreadCount > 0) {
                            HigUnreadBadge(
                                count = unreadCount,
                                modifier = Modifier
                                    .align(Alignment.TopEnd)
                                    .offset(x = 10.dp, y = (-6).dp),
                            )
                        }
                    }
                    Spacer(Modifier.height(4.dp))
                    Text(
                        text = label,
                        style = MiuixTheme.textStyles.footnote2,
                        color = itemColor,
                        fontWeight = if (isSelected) FontWeight.Medium else FontWeight.Normal,
                    )
                }
            }
        }
    }
}
