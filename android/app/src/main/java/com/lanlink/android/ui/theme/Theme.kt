package com.lanlink.android.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

private val LightColors = lightColorScheme(
    primary = QqBlue,
    onPrimary = QqWhite,
    secondary = QqBlueDark,
    background = QqBgGray,
    surface = QqWhite,
    onSurface = QqTextDark
)

@Composable
fun LanLinkTheme(content: @Composable () -> Unit) {
    MaterialTheme(colorScheme = LightColors, content = content)
}
