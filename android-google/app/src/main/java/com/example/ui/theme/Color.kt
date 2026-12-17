package com.example.ui.theme

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

// ─── Apple HIG 语义色（与桌面端 styles.css / macos-hig-design 设计令牌对齐） ───

// 浅色主题
val HigLightBackground = Color(0xFFF8F8F8)      // 内容层背景
val HigLightCard = Color(0xFFFFFFFF)            // 卡片 / 面板
val HigLightPopover = Color(0xF0FFFFFF)         // 弹层 rgba(255,255,255,.94)
val HigLightSecondary = Color(0xFFF2F2F7)       // 次级填充
val HigLightMuted = Color(0xFFF8F8F8)           // 弱化背景
val HigLightMutedForeground = Color(0xFF6E6E73) // 弱化文字
val HigLightForeground = Color(0xFF1D1D1F)      // 主文字
val HigLightAccent = Color(0xFFE8F1FF)          // 主色浅底
val HigLightAccentForeground = Color(0xFF0066D6) // 主色文字
val HigLightBorder = Color(0x0F000000)          // border rgba(0,0,0,.06)
val HigLightInput = Color(0x1A000000)           // input rgba(0,0,0,.1)
val HigLightSidebar = Color(0xFFF8F8F8)
val HigLightSidebarAccent = Color(0x0E000000)   // rgba(0,0,0,.055)
val HigLightSidebarBorder = Color(0x14000000)

// 深色主题
val HigDarkBackground = Color(0xFF1C1C1E)
val HigDarkCard = Color(0xFF242426)
val HigDarkPopover = Color(0xF226262A)          // rgba(38,38,42,.95)
val HigDarkSecondary = Color(0xFF2C2C2E)
val HigDarkMuted = Color(0xFF2C2C2E)
val HigDarkMutedForeground = Color(0xFF98989D)
val HigDarkForeground = Color(0xFFF5F5F7)
val HigDarkAccent = Color(0x2E0A84FF)           // rgba(10,132,255,.18)
val HigDarkAccentForeground = Color(0xFF64B5FF)
val HigDarkBorder = Color(0x1AFFFFFF)           // border rgba(255,255,255,.1)
val HigDarkInput = Color(0x1FFFFFFF)            // input rgba(255,255,255,.12)
val HigDarkSidebar = Color(0xFF222224)
val HigDarkSidebarAccent = Color(0x14FFFFFF)    // rgba(255,255,255,.08)
val HigDarkSidebarBorder = Color(0x1AFFFFFF)

// 兼容旧命名（逐步迁移，勿在新代码中使用）
val HigLightSurface = HigLightCard
val HigLightSurfaceVariant = HigLightSecondary
val HigLightFill = Color(0x0A000000)            // rgba(0,0,0,.04)
val HigLightFillStrong = Color(0x14000000)
val HigLightSeparator = HigLightBorder
val HigLightGlass = Color(0xB8FFFFFF)
val HigLightLabel = HigLightForeground
val HigLightLabel2 = Color(0xFF48484A)
val HigLightLabel3 = HigLightMutedForeground

val HigDarkSurface = HigDarkCard
val HigDarkSurfaceVariant = HigDarkSecondary
val HigDarkFill = Color(0x0FFFFFFF)
val HigDarkFillStrong = Color(0x19FFFFFF)
val HigDarkSeparator = HigDarkBorder
val HigDarkGlass = Color(0xC71C1C1E)
val HigDarkLabel = HigDarkForeground
val HigDarkLabel2 = Color(0xFFB0B0B6)
val HigDarkLabel3 = HigDarkMutedForeground

// 主色 / 强调色
val HigAccentLight = Color(0xFF007AFF)
val HigAccentDark = Color(0xFF0A84FF)

// 边框：随主题切换（修复此前硬编码浅灰在暗色下过亮的问题）
val BorderColor: Color
    @Composable get() = if (isSystemInDarkTheme()) HigDarkBorder else HigLightBorder

val ChatBackgroundColor: Color
    @Composable get() = if (isSystemInDarkTheme()) HigDarkBackground else Color(0xFFF8F8F8)

val ChatInputBarColor: Color
    @Composable get() = if (isSystemInDarkTheme()) HigDarkCard else Color(0xFFFFFFFF)

val ChatFileCardColor: Color
    @Composable get() = if (isSystemInDarkTheme()) HigDarkCard else Color.White

// 语义色
val HigOnlineGreen = Color(0xFF34C759)
val HigOfflineGray = Color(0xFF8E8E93)

// QQ 联系人风格设备页
val QqHeaderBackground: Color
    @Composable get() = if (isSystemInDarkTheme()) Color(0xFF1D2127) else Color(0xFFF0F5FF)
val QqTabIndicator = Color(0xFF12B7F5)
val QqOnlineDot = Color(0xFF2ED3A3)
val HigDangerRed = Color(0xFFFF3B30)
val HigWarningOrange = Color(0xFFFF9500)
val HigSuccessGreen = HigOnlineGreen
val HigPurple = Color(0xFFAF52DE)
val HigIndigo = Color(0xFF5856D6)
val HigPink = Color(0xFFFF2D55)
val HigBrown = Color(0xFFA2845E)

// ─── 兼容 alias：原 QQ/微信变量 → HIG 色 ──────────────────────────────
val WeChatGreen = HigAccentLight
val WeChatMessageGreen = HigAccentLight
val QqPrimary = HigAccentLight
val QqPrimaryDark = HigAccentDark
val QqCyan = HigAccentLight
val QqSkySoft = HigLightAccent
val QqSkyContainer = Color(0xFFD6E7FF)

// 兼容：旧背景/文字命名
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

// ─── 开屏 / 首次引导 ─────────────────────────────────────────────
val BrandGradientStart = Color(0xFF0A84FF)
val BrandGradientEnd = Color(0xFF0066D6)

val SplashBackgroundTop: Color
    @Composable get() = if (isSystemInDarkTheme()) Color(0xFF0F1A2B) else Color(0xFFF8FBFF)
val SplashBackgroundBottom: Color
    @Composable get() = if (isSystemInDarkTheme()) Color(0xFF0B0E13) else Color(0xFFEEF5FF)
val SplashGlow: Color
    @Composable get() = if (isSystemInDarkTheme()) Color(0x380A84FF) else Color(0x290A84FF)
val SplashRingColor: Color
    @Composable get() = if (isSystemInDarkTheme()) Color(0x3364B5FF) else Color(0x290A84FF)
val SplashTileBorder: Color
    @Composable get() = if (isSystemInDarkTheme()) Color(0x24FFFFFF) else Color(0xB3FFFFFF)
val SplashLoaderTrack: Color
    @Composable get() = if (isSystemInDarkTheme()) Color(0x1AFFFFFF) else Color(0x0F000000)
val SplashLoaderFill: Color
    @Composable get() = if (isSystemInDarkTheme()) Color(0xFF64B5FF) else Color(0xFF007AFF)

val OnboardingBackgroundTop: Color
    @Composable get() = if (isSystemInDarkTheme()) Color(0xFF0F1A2B) else Color(0xFFEAF3FF)
val OnboardingBackground: Color
    @Composable get() = if (isSystemInDarkTheme()) Color(0xFF0E1116) else Color(0xFFF5F5F7)
val OnboardingSurface: Color
    @Composable get() = if (isSystemInDarkTheme()) Color(0xFF1C1F26) else Color(0xFFFFFFFF)
val OnboardingInk: Color
    @Composable get() = if (isSystemInDarkTheme()) Color(0xFFF5F5F7) else Color(0xFF1D1D1F)
val OnboardingInk2: Color
    @Composable get() = if (isSystemInDarkTheme()) Color(0xFFD1D1D6) else Color(0xFF48484A)
val OnboardingMuted: Color
    @Composable get() = if (isSystemInDarkTheme()) Color(0xFF98989D) else Color(0xFF6E6E73)
val OnboardingMuted2: Color
    @Composable get() = Color(0xFF8E8E93)
val OnboardingFill: Color
    @Composable get() = if (isSystemInDarkTheme()) Color(0xFF262A33) else Color(0xFFF2F2F7)
val OnboardingBorder: Color
    @Composable get() = if (isSystemInDarkTheme()) Color(0x14FFFFFF) else Color(0x0F000000)
val OnboardingBlue: Color
    @Composable get() = if (isSystemInDarkTheme()) Color(0xFF0A84FF) else Color(0xFF007AFF)
val OnboardingBlueInk: Color
    @Composable get() = if (isSystemInDarkTheme()) Color(0xFF64B5FF) else Color(0xFF007AFF)
val OnboardingBlueSoft: Color
    @Composable get() = if (isSystemInDarkTheme()) Color(0x2E0A84FF) else Color(0xFFE8F1FF)
val OnboardingBlueBorder: Color
    @Composable get() = if (isSystemInDarkTheme()) Color(0x730A84FF) else Color(0x59007AFF)
val OnboardingGlass: Color
    @Composable get() = if (isSystemInDarkTheme()) Color(0xD61C1F26) else Color(0xDBFFFFFF)
val OnboardingGlassBorder: Color
    @Composable get() = if (isSystemInDarkTheme()) Color(0x14FFFFFF) else Color(0xB3FFFFFF)
val OnboardingFocusGlow: Color
    @Composable get() = if (isSystemInDarkTheme()) Color(0x2E0A84FF) else Color(0x1F007AFF)
val OnboardingButtonShadow: Color
    @Composable get() = if (isSystemInDarkTheme()) Color(0x570A84FF) else Color(0x47007AFF)
