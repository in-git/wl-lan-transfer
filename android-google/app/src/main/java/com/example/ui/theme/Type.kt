package com.example.ui.theme

import androidx.compose.material3.Typography
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp
import com.example.R

// Apple HIG 字体栈
// 标题: Plus Jakarta Sans
// 正文: DM Sans
// 等宽: JetBrains Mono (设备码 / 版本号 / 数字)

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

private val DmSans = Font(
    resId = R.font.dm_sans,
    weight = FontWeight.Normal,
)

private val DmSansMedium = Font(
    resId = R.font.dm_sans,
    weight = FontWeight.Medium,
)

private val DmSansSemibold = Font(
    resId = R.font.dm_sans,
    weight = FontWeight.SemiBold,
)

private val JetBrainsMono = Font(
    resId = R.font.jetbrains_mono,
    weight = FontWeight.Normal,
)

val HigHeadline = FontFamily(PlusJakartaSemibold, PlusJakarta, PlusJakartaMedium, PlusJakartaBold)
val HigBody = FontFamily(DmSans, DmSansMedium, DmSansSemibold)
val HigMono = FontFamily(JetBrainsMono)

// 触摸适配后的字号刻度：11 / 12 / 14 / 15 / 16 / 20 / 22 / 26 / 30
val Typography = Typography(
    headlineLarge = TextStyle(
        fontFamily = HigHeadline,
        fontWeight = FontWeight.SemiBold,
        fontSize = 30.sp,
        lineHeight = 38.sp,
        letterSpacing = (-0.4).sp,
    ),
    headlineMedium = TextStyle(
        fontFamily = HigHeadline,
        fontWeight = FontWeight.SemiBold,
        fontSize = 26.sp,
        lineHeight = 34.sp,
        letterSpacing = (-0.4).sp,
    ),
    headlineSmall = TextStyle(
        fontFamily = HigHeadline,
        fontWeight = FontWeight.SemiBold,
        fontSize = 22.sp,
        lineHeight = 30.sp,
        letterSpacing = (-0.3).sp,
    ),
    titleLarge = TextStyle(
        fontFamily = HigHeadline,
        fontWeight = FontWeight.SemiBold,
        fontSize = 20.sp,
        lineHeight = 26.sp,
        letterSpacing = (-0.2).sp,
    ),
    titleMedium = TextStyle(
        fontFamily = HigBody,
        fontWeight = FontWeight.Medium,
        fontSize = 16.sp,
        lineHeight = 22.sp,
        letterSpacing = (-0.1).sp,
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
        letterSpacing = (-0.1).sp,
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
        lineHeight = 14.sp,
        letterSpacing = 0.2.sp,
    ),
)
