package com.example.ui.theme

import androidx.compose.material3.Typography
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp
import com.example.R

// Apple HIG 字体栈 — 与桌面端 styles.css 对齐
// 标题: Plus Jakarta Sans (已有 ttf)
// 正文: Plus Jakarta Sans Regular (PPA Sans 本身是优秀 UI 字体，正文可用)
// 等宽: JetBrains Mono (已有 ttf，用于设备码/版本号)

private val PlusJakarta = Font(
    resId = R.font.plus_jakarta_sans,
    weight = FontWeight.Normal,
)

private val PlusJakartaMedium = Font(
    resId = R.font.plus_jakarta_sans,
    weight = FontWeight.Medium,
)

private val PlusJakartaSemibold = Font(
    resId = R.font.plus_jakarta_sans,
    weight = FontWeight.SemiBold,
)

private val PlusJakartaBold = Font(
    resId = R.font.plus_jakarta_sans,
    weight = FontWeight.Bold,
)

private val JetBrainsMono = Font(
    resId = R.font.jetbrains_mono,
    weight = FontWeight.Normal,
)

val HigHeadline = FontFamily(PlusJakartaSemibold, PlusJakarta)
val HigBody = FontFamily(PlusJakarta, PlusJakartaMedium)
val HigMono = FontFamily(JetBrainsMono)

val Typography = Typography(
    headlineLarge = TextStyle(
        fontFamily = HigHeadline,
        fontWeight = FontWeight.SemiBold,
        fontSize = 32.sp,
        lineHeight = 40.sp,
        letterSpacing = 0.sp,
    ),
    headlineMedium = TextStyle(
        fontFamily = HigHeadline,
        fontWeight = FontWeight.SemiBold,
        fontSize = 28.sp,
        lineHeight = 36.sp,
        letterSpacing = 0.sp,
    ),
    headlineSmall = TextStyle(
        fontFamily = HigHeadline,
        fontWeight = FontWeight.SemiBold,
        fontSize = 24.sp,
        lineHeight = 32.sp,
        letterSpacing = 0.sp,
    ),
    titleLarge = TextStyle(
        fontFamily = HigHeadline,
        fontWeight = FontWeight.SemiBold,
        fontSize = 20.sp,
        lineHeight = 28.sp,
        letterSpacing = -0.1.sp,
    ),
    titleMedium = TextStyle(
        fontFamily = HigBody,
        fontWeight = FontWeight.Medium,
        fontSize = 17.sp,
        lineHeight = 24.sp,
        letterSpacing = -0.1.sp,
    ),
    titleSmall = TextStyle(
        fontFamily = HigBody,
        fontWeight = FontWeight.Medium,
        fontSize = 15.sp,
        lineHeight = 20.sp,
        letterSpacing = 0.sp,
    ),
    bodyLarge = TextStyle(
        fontFamily = HigBody,
        fontWeight = FontWeight.Normal,
        fontSize = 16.sp,
        lineHeight = 24.sp,
        letterSpacing = -0.2.sp,
    ),
    bodyMedium = TextStyle(
        fontFamily = HigBody,
        fontWeight = FontWeight.Normal,
        fontSize = 14.sp,
        lineHeight = 20.sp,
        letterSpacing = 0.sp,
    ),
    bodySmall = TextStyle(
        fontFamily = HigBody,
        fontWeight = FontWeight.Normal,
        fontSize = 12.sp,
        lineHeight = 16.sp,
        letterSpacing = 0.sp,
    ),
    labelLarge = TextStyle(
        fontFamily = HigBody,
        fontWeight = FontWeight.Medium,
        fontSize = 14.sp,
        lineHeight = 20.sp,
        letterSpacing = 0.sp,
    ),
    labelMedium = TextStyle(
        fontFamily = HigBody,
        fontWeight = FontWeight.Medium,
        fontSize = 12.sp,
        lineHeight = 16.sp,
        letterSpacing = 0.sp,
    ),
    labelSmall = TextStyle(
        fontFamily = HigBody,
        fontWeight = FontWeight.Medium,
        fontSize = 11.sp,
        lineHeight = 16.sp,
        letterSpacing = 0.3.sp,
    ),
)
