package com.example.ui.theme

import androidx.compose.animation.core.Easing
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.unit.dp
import top.yukonga.miuix.kmp.theme.ColorSchemeMode
import top.yukonga.miuix.kmp.theme.MiuixTheme
import top.yukonga.miuix.kmp.theme.ThemeController

object HigShapes {
    val xsmall = RoundedCornerShape(6.dp)
    val small = RoundedCornerShape(8.dp)
    val medium = RoundedCornerShape(10.dp)
    val large = RoundedCornerShape(14.dp)
    val xlarge = RoundedCornerShape(18.dp)
    val xxlarge = RoundedCornerShape(24.dp)

    val control = small
    val card = medium
    val dialog = xlarge
}

object HigMotion {
    const val FastMs = 100
    const val BaseMs = 150
    const val LayoutMs = 300
    val Standard: Easing = FastOutSlowInEasing
}

@Composable
fun LanDropTheme(content: @Composable () -> Unit) {
    val controller = remember { ThemeController(ColorSchemeMode.System) }
    MiuixTheme(controller = controller, content = content)
}
