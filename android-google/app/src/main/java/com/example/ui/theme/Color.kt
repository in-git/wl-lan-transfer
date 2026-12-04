package com.example.ui.theme

import androidx.compose.ui.graphics.Color

// ─── Apple HIG 语义色（桌面端 styles.css 设计令牌映射） ──────────────────

// 浅色主题
val HigLightBackground = Color(0xFFF5F5F7)      // --sidebar 浅灰背景
val HigLightSurface = Color(0xFFFFFFFF)        // --panel / --system-bg 白
val HigLightSurfaceVariant = Color(0xFFF0F0F2) // 分组卡片、列表项副背景
val HigLightFill = Color(0x0A000000)           // --fill rgba(0,0,0,0.04) ≈ 2%
val HigLightFillStrong = Color(0x14000000)     // --fill-strong rgba(0,0,0,0.08) ≈ 5%
val HigLightSeparator = Color(0x14000000)      // --separator rgba(0,0,0,0.08)
val HigLightGlass = Color(0xB8FFFFFF)          // --glass rgba(255,255,255,0.72)
val HigLightLabel = Color(0xFF1D1D1F)          // --label
val HigLightLabel2 = Color(0xFF48484A)          // --label-2
val HigLightLabel3 = Color(0xFF6E6E73)          // --label-3

// 深色主题
val HigDarkBackground = Color(0xFF1C1C1E)       // --system-bg
val HigDarkSurface = Color(0xFF242426)          // --panel
val HigDarkSurfaceVariant = Color(0xFF2C2C2E)   // 分组卡片
val HigDarkFill = Color(0x0FFFFFFF)             // --fill rgba(255,255,255,0.06) ≈ 4%
val HigDarkFillStrong = Color(0x19FFFFFF)       // --fill-strong ≈ 10%
val HigDarkSeparator = Color(0x1AFFFFFF)        // --separator rgba(255,255,255,0.1)
val HigDarkGlass = Color(0xC71C1C1E)            // --glass rgba(28,28,30,0.78)
val HigDarkLabel = Color(0xFFF5F5F7)            // --label
val HigDarkLabel2 = Color(0xFFB0B0B6)           // --label-2
val HigDarkLabel3 = Color(0xFF98989D)           // --label-3

// 主色 / 强调色
val HigAccentLight = Color(0xFF007AFF)          // --accent 浅
val HigAccentDark = Color(0xFF0A84FF)           // --accent 深

// 边框/分割线统一颜色
val BorderColor = Color(0xFFEEEEEE)

// 功能色
val HigOnlineGreen = Color(0xFF30D158)          // iOS 系统绿
val HigOfflineGray = Color(0xFF8E8E93)          // iOS 中灰
val HigDangerRed = Color(0xFFFF3B30)            // iOS 系统红
val HigWarningOrange = Color(0xFFFF9500)        // iOS 系统橙
val HigSuccessGreen = HigOnlineGreen

// ─── 兼容 alias：原 QQ/微信绿变量 → HIG 蓝 ──────────────────────────────
// 保留旧变量名，默认值指向 HIG 色，这样所有引用处自动迁移
val WeChatGreen = HigAccentLight
val WeChatMessageGreen = HigAccentLight
val QqPrimary = HigAccentLight
val QqPrimaryDark = HigAccentDark
val QqCyan = HigAccentLight
val QqSkySoft = Color(0xFFE8F2FF)               // 浅主题 accent container
val QqSkyContainer = Color(0xFFD6E7FF)

// 兼容：原微信灰背景 → HIG 语义色
val LightBackground = HigLightBackground
val LightSurface = HigLightSurface
val LightSurfaceVariant = HigLightSurfaceVariant
val LightOutline = HigLightSeparator
val LightTextPrimary = HigLightLabel
val LightTextSecondary = HigLightLabel2

val DarkBackground = HigDarkBackground
val DarkSurface = HigDarkSurface
val DarkSurfaceVariant = HigDarkSurfaceVariant
val DarkOutline = HigDarkSeparator
val DarkTextPrimary = HigDarkLabel
val DarkTextSecondary = HigDarkLabel2

val OnlineGreen = HigOnlineGreen
val OfflineSlate = HigOfflineGray
val DangerRed = HigDangerRed
val WarningAmber = HigWarningOrange
