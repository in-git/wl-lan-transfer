package com.example.ui.theme

import android.os.Build
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.dynamicDarkColorScheme
import androidx.compose.material3.dynamicLightColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp

private val HigDarkColorScheme = darkColorScheme(
    primary = HigAccentDark,
    onPrimary = Color.White,
    primaryContainer = HigDarkSurfaceVariant,
    onPrimaryContainer = HigDarkLabel,
    secondary = HigAccentDark,
    onSecondary = Color.White,
    secondaryContainer = HigDarkSurfaceVariant,
    onSecondaryContainer = HigDarkLabel,
    tertiary = HigWarningOrange,
    background = HigDarkBackground,
    onBackground = HigDarkLabel,
    surface = HigDarkSurface,
    onSurface = HigDarkLabel,
    surfaceVariant = HigDarkSurfaceVariant,
    onSurfaceVariant = HigDarkLabel2,
    surfaceContainerLow = HigDarkSurface,
    surfaceContainer = HigDarkSurfaceVariant,
    surfaceContainerHigh = HigDarkSurfaceVariant,
    surfaceContainerHighest = HigDarkFillStrong,
    outline = HigDarkSeparator,
    outlineVariant = HigDarkSeparator,
    error = HigDangerRed,
    onError = Color.White,
    errorContainer = Color(0xFF400000),
)

private val HigLightColorScheme = lightColorScheme(
    primary = HigAccentLight,
    onPrimary = Color.White,
    primaryContainer = QqSkyContainer,
    onPrimaryContainer = HigAccentLight,
    secondary = HigAccentLight,
    onSecondary = Color.White,
    secondaryContainer = QqSkySoft,
    onSecondaryContainer = HigAccentLight,
    tertiary = HigWarningOrange,
    background = HigLightBackground,
    onBackground = HigLightLabel,
    surface = HigLightSurface,
    onSurface = HigLightLabel,
    surfaceVariant = HigLightSurfaceVariant,
    onSurfaceVariant = HigLightLabel2,
    surfaceContainerLow = HigLightSurface,
    surfaceContainer = HigLightSurfaceVariant,
    surfaceContainerHigh = HigLightFillStrong,
    surfaceContainerHighest = HigLightFillStrong,
    outline = HigLightSeparator,
    outlineVariant = HigLightSeparator,
    error = HigDangerRed,
    onError = Color.White,
    errorContainer = Color(0xFFFFDAD6),
)

// Apple HIG 圆角等级 — 与桌面端 styles.css 对齐
object HigShapes {
    val xsmall = RoundedCornerShape(6.dp)   // 紧凑按钮、徽章
    val small = RoundedCornerShape(8.dp)     // 输入框、小卡片
    val medium = RoundedCornerShape(10.dp)   // 设备头像、filter chip
    val large = RoundedCornerShape(14.dp)    // 列表卡片
    val xlarge = RoundedCornerShape(18.dp)   // 对话框、面板

    // 兼容旧名
    val control = small
    val card = medium
    val dialog = xlarge
}

@Composable
fun LanDropTheme(
    darkTheme: Boolean = isSystemInDarkTheme(),
    dynamicColor: Boolean = false,
    content: @Composable () -> Unit,
) {
    val colorScheme = when {
        dynamicColor && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S -> {
            val context = LocalContext.current
            if (darkTheme) dynamicDarkColorScheme(context) else dynamicLightColorScheme(context)
        }
        darkTheme -> HigDarkColorScheme
        else -> HigLightColorScheme
    }

    MaterialTheme(
        colorScheme = colorScheme,
        typography = Typography,
        content = content,
    )
}
