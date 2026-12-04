package com.example.ui.theme

import android.os.Build
import androidx.compose.animation.core.Easing
import androidx.compose.animation.core.FastOutSlowInEasing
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
    primaryContainer = HigDarkAccent,
    onPrimaryContainer = HigDarkAccentForeground,
    inversePrimary = HigAccentLight,
    secondary = HigAccentDark,
    onSecondary = Color.White,
    secondaryContainer = HigDarkSecondary,
    onSecondaryContainer = HigDarkForeground,
    tertiary = HigWarningOrange,
    onTertiary = Color.White,
    background = HigDarkBackground,
    onBackground = HigDarkForeground,
    surface = HigDarkCard,
    onSurface = HigDarkForeground,
    surfaceVariant = HigDarkSecondary,
    onSurfaceVariant = HigDarkMutedForeground,
    surfaceTint = HigAccentDark,
    inverseSurface = HigLightCard,
    inverseOnSurface = HigLightForeground,
    error = HigDangerRed,
    onError = Color.White,
    errorContainer = Color(0xFF3A0A0A),
    onErrorContainer = Color(0xFFFFDAD6),
    outline = HigDarkBorder,
    outlineVariant = HigDarkBorder,
    scrim = Color.Black,
    surfaceBright = HigDarkSecondary,
    surfaceDim = HigDarkBackground,
    surfaceContainerLowest = HigDarkBackground,
    surfaceContainerLow = HigDarkCard,
    surfaceContainer = HigDarkSecondary,
    surfaceContainerHigh = HigDarkSecondary,
    surfaceContainerHighest = HigDarkSecondary,
)

private val HigLightColorScheme = lightColorScheme(
    primary = HigAccentLight,
    onPrimary = Color.White,
    primaryContainer = HigLightAccent,
    onPrimaryContainer = HigLightAccentForeground,
    inversePrimary = HigAccentDark,
    secondary = HigAccentLight,
    onSecondary = Color.White,
    secondaryContainer = HigLightSecondary,
    onSecondaryContainer = HigLightForeground,
    tertiary = HigWarningOrange,
    onTertiary = Color.White,
    background = HigLightBackground,
    onBackground = HigLightForeground,
    surface = HigLightCard,
    onSurface = HigLightForeground,
    surfaceVariant = HigLightSecondary,
    onSurfaceVariant = HigLightMutedForeground,
    surfaceTint = HigAccentLight,
    inverseSurface = HigDarkCard,
    inverseOnSurface = HigDarkForeground,
    error = HigDangerRed,
    onError = Color.White,
    errorContainer = Color(0xFFFFDAD6),
    onErrorContainer = Color(0xFF410002),
    outline = HigLightBorder,
    outlineVariant = HigLightBorder,
    scrim = Color.Black,
    surfaceBright = HigLightCard,
    surfaceDim = HigLightSecondary,
    surfaceContainerLowest = HigLightCard,
    surfaceContainerLow = HigLightCard,
    surfaceContainer = HigLightSecondary,
    surfaceContainerHigh = HigLightSecondary,
    surfaceContainerHighest = HigLightSecondary,
)

// Apple HIG 圆角等级 — 与桌面端 styles.css 对齐
object HigShapes {
    val xsmall = RoundedCornerShape(6.dp)   // 紧凑按钮、徽章
    val small = RoundedCornerShape(8.dp)     // 输入框、小卡片
    val medium = RoundedCornerShape(10.dp)   // 设备头像、filter chip
    val large = RoundedCornerShape(14.dp)    // 列表卡片
    val xlarge = RoundedCornerShape(18.dp)   // 对话框、面板
    val xxlarge = RoundedCornerShape(24.dp)  // 大容器

    // 兼容旧名
    val control = small
    val card = medium
    val dialog = xlarge
}

// 动效令牌：颜色 150ms、布局 300ms、弹层 100ms；不使用夸张弹跳
object HigMotion {
    const val FastMs = 100
    const val BaseMs = 150
    const val LayoutMs = 300
    val Standard: Easing = FastOutSlowInEasing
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
        shapes = MaterialTheme.shapes.copy(
            extraSmall = HigShapes.xsmall,
            small = HigShapes.small,
            medium = HigShapes.medium,
            large = HigShapes.large,
            extraLarge = HigShapes.xlarge,
        ),
        content = content,
    )
}
