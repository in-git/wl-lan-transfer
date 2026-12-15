package com.example.ui.settings

import top.yukonga.miuix.kmp.theme.MiuixTheme

import com.example.AppLocale

import com.example.R

import com.example.AppStrings

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.widget.Toast
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.KeyboardArrowRight
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material.icons.outlined.ContentCopy
import androidx.compose.material.icons.outlined.DeleteSweep
import androidx.compose.material.icons.outlined.Fingerprint
import androidx.compose.material.icons.outlined.Language
import androidx.compose.material.icons.outlined.Notifications
import androidx.compose.material.icons.outlined.PowerSettingsNew
import androidx.compose.material.icons.outlined.RestartAlt
import androidx.compose.material.icons.outlined.Translate
import androidx.compose.material.icons.outlined.VolumeUp
import androidx.compose.material.icons.outlined.Wifi
import top.yukonga.miuix.kmp.basic.Icon
import top.yukonga.miuix.kmp.basic.Switch
import top.yukonga.miuix.kmp.basic.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.data.prefs.UserProfile
import com.example.network.NetworkUtils
import com.example.ui.components.hig.HigAvatar
import com.example.ui.components.hig.HigInsetDivider

/** 系统设置风格的功能图标底色 */
private val SettingsIconTint = Color(0xFFE8A33D)

/**
 * 设置页正文：分组卡片 + 图标行，参照系统设置排版。
 * query 非空时按行标题过滤，全部未命中时展示空结果提示。
 */
@Composable
internal fun SettingsContent(
    profile: UserProfile,
    isServiceRunning: Boolean,
    localIps: List<String>,
    language: String,
    query: String,
    onEditNickname: () -> Unit,
    onNotificationsChange: (Boolean) -> Unit,
    onMessageSoundChange: (Boolean) -> Unit,
    onClearMessages: () -> Unit,
    onLanguageChange: (String) -> Unit,
    onBackgroundServiceChange: (Boolean) -> Unit,
    onResetApp: () -> Unit,
) {
    val context = LocalContext.current
    val keyword = query.trim()
    fun match(vararg values: String) =
        keyword.isEmpty() || values.any { it.contains(keyword, ignoreCase = true) }

    val name = profile.nickname.ifBlank { AppStrings.get(R.string.label_unnamed_device) }
    val serviceStatus = AppStrings.get(
        if (isServiceRunning) R.string.service_running else R.string.service_stopped,
    )
    val deviceCodeLabel = AppStrings.get(R.string.label_device_code)
    val formattedCode = NetworkUtils.formatDeviceCode(profile.deviceCode)
    val lanIpLabel = AppStrings.get(R.string.label_lan_ip)
    val lanIp = localIps.firstOrNull() ?: AppStrings.get(R.string.label_no_lan_ip)

    val showProfile = match(name, AppStrings.get(R.string.label_my_device), serviceStatus)
    val showDeviceCode = match(
        deviceCodeLabel,
        formattedCode,
        profile.deviceCode,
        AppStrings.get(R.string.action_copy_device_code),
    )
    val showLanIp = match(lanIpLabel, lanIp)
    val showNotifications = match(AppStrings.get(R.string.label_allow_notifications))
    val showSound = match(AppStrings.get(R.string.label_message_sound))
    val showClear = match(
        AppStrings.get(R.string.label_clear_all_messages),
        AppStrings.get(R.string.dialog_delete_irreversible),
    )
    val showEnglish = match(
        AppStrings.get(R.string.label_language),
        AppStrings.get(R.string.language_english),
    )
    val showChinese = match(
        AppStrings.get(R.string.label_language),
        AppStrings.get(R.string.language_chinese),
    )
    val showBackground = match(AppStrings.get(R.string.label_background_running))
    val showReset = match(AppStrings.get(R.string.label_reset_app))

    val hasResult = showProfile || showDeviceCode || showLanIp || showNotifications ||
        showSound || showClear || showEnglish || showChinese || showBackground || showReset
    if (!hasResult) {
        Text(
            text = AppStrings.get(R.string.empty_no_matching_settings),
            fontSize = 13.5.sp,
            color = MiuixTheme.colorScheme.onSurfaceVariantSummary,
            textAlign = TextAlign.Center,
            modifier = Modifier
                .fillMaxWidth()
                .padding(top = 48.dp),
        )
        return
    }

    if (showProfile) {
        SettingsCard {
            ProfileRow(
                name = name,
                subtitle = serviceStatus,
                isOnline = isServiceRunning,
                onClick = onEditNickname,
                modifier = Modifier.testTag("edit_profile_button"),
            )
        }
    }

    if (showDeviceCode || showLanIp) {
        SettingsCard {
            if (showDeviceCode) {
                SettingsRow(
                    title = deviceCodeLabel,
                    icon = Icons.Outlined.Fingerprint,
                    value = formattedCode,
                    onClick = { copyDeviceCode(context, profile.deviceCode) },
                    trailing = {
                        Icon(
                            imageVector = Icons.Outlined.ContentCopy,
                            contentDescription = AppStrings.get(R.string.action_copy_device_code),
                            tint = MiuixTheme.colorScheme.onSurfaceVariantSummary,
                            modifier = Modifier.size(16.dp),
                        )
                    },
                )
            }
            if (showDeviceCode && showLanIp) SettingsDivider()
            if (showLanIp) {
                SettingsRow(
                    title = lanIpLabel,
                    icon = Icons.Outlined.Wifi,
                    value = lanIp,
                )
            }
        }
    }

    if (showNotifications || showSound || showClear) {
        SettingsCard {
            if (showNotifications) {
                SettingsSwitchRow(
                    title = AppStrings.get(R.string.label_allow_notifications),
                    icon = Icons.Outlined.Notifications,
                    checked = profile.notificationsEnabled,
                    onCheckedChange = onNotificationsChange,
                    testTag = "notifications_switch",
                )
            }
            if (showNotifications && showSound) SettingsDivider()
            if (showSound) {
                SettingsSwitchRow(
                    title = AppStrings.get(R.string.label_message_sound),
                    icon = Icons.Outlined.VolumeUp,
                    checked = profile.messageSoundEnabled,
                    onCheckedChange = onMessageSoundChange,
                    testTag = "message_sound_switch",
                )
            }
            if ((showNotifications || showSound) && showClear) SettingsDivider()
            if (showClear) {
                SettingsRow(
                    title = AppStrings.get(R.string.label_clear_all_messages),
                    icon = Icons.Outlined.DeleteSweep,
                    destructive = true,
                    onClick = onClearMessages,
                    showChevron = true,
                )
            }
        }
    }

    if (showEnglish || showChinese) {
        SettingsCard {
            if (showEnglish) {
                LanguageRow(
                    title = AppStrings.get(R.string.language_english),
                    icon = Icons.Outlined.Translate,
                    selected = language == AppLocale.ENGLISH,
                    onClick = { onLanguageChange(AppLocale.ENGLISH) },
                )
            }
            if (showEnglish && showChinese) SettingsDivider()
            if (showChinese) {
                LanguageRow(
                    title = AppStrings.get(R.string.language_chinese),
                    icon = Icons.Outlined.Language,
                    selected = language == AppLocale.CHINESE,
                    onClick = { onLanguageChange(AppLocale.CHINESE) },
                )
            }
        }
    }

    if (showBackground || showReset) {
        SettingsCard {
            if (showBackground) {
                SettingsSwitchRow(
                    title = AppStrings.get(R.string.label_background_running),
                    icon = Icons.Outlined.PowerSettingsNew,
                    checked = profile.backgroundServiceEnabled,
                    onCheckedChange = onBackgroundServiceChange,
                    testTag = "background_service_switch",
                )
            }
            if (showBackground && showReset) SettingsDivider()
            if (showReset) {
                SettingsRow(
                    title = AppStrings.get(R.string.label_reset_app),
                    icon = Icons.Outlined.RestartAlt,
                    destructive = true,
                    onClick = onResetApp,
                    showChevron = true,
                )
            }
        }
    }
}

@Composable
private fun SettingsCard(content: @Composable ColumnScope.() -> Unit) {
    Column(
        modifier = Modifier
            .padding(top = 14.dp)
            .fillMaxWidth()
            .clip(RoundedCornerShape(16.dp))
            .background(MiuixTheme.colorScheme.surface),
        content = content,
    )
}

@Composable
private fun SettingsDivider() {
    HigInsetDivider(insetStart = 52.dp)
}

@Composable
private fun ProfileRow(
    name: String,
    subtitle: String,
    isOnline: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Row(
        modifier = modifier
            .fillMaxWidth()
            .clickable(role = Role.Button, onClick = onClick)
            .padding(horizontal = 16.dp, vertical = 14.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        HigAvatar(
            nickname = name,
            platform = "android",
            isOnline = isOnline,
            size = 44.dp,
        )
        Spacer(Modifier.width(14.dp))
        Column(modifier = Modifier.weight(1f)) {
            Text(
                text = name,
                fontSize = 17.sp,
                fontWeight = FontWeight.SemiBold,
                color = MiuixTheme.colorScheme.onSurface,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Spacer(Modifier.size(2.dp))
            Text(
                text = subtitle,
                fontSize = 12.5.sp,
                color = MiuixTheme.colorScheme.onSurfaceVariantSummary,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
        Icon(
            imageVector = Icons.AutoMirrored.Outlined.KeyboardArrowRight,
            contentDescription = null,
            tint = MiuixTheme.colorScheme.onSurfaceVariantSummary.copy(alpha = 0.6f),
            modifier = Modifier.size(18.dp),
        )
    }
}

@Composable
private fun SettingsRow(
    title: String,
    icon: ImageVector,
    modifier: Modifier = Modifier,
    value: String? = null,
    destructive: Boolean = false,
    showChevron: Boolean = false,
    onClick: (() -> Unit)? = null,
    trailing: (@Composable RowScope.() -> Unit)? = null,
) {
    val tint = if (destructive) MiuixTheme.colorScheme.error else SettingsIconTint
    Row(
        modifier = modifier
            .fillMaxWidth()
            .heightIn(min = 58.dp)
            .then(
                if (onClick != null) {
                    Modifier.clickable(role = Role.Button, onClick = onClick)
                } else {
                    Modifier
                },
            )
            .padding(horizontal = 16.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(
            imageVector = icon,
            contentDescription = null,
            tint = tint,
            modifier = Modifier.size(22.dp),
        )
        Spacer(Modifier.width(14.dp))
        Text(
            text = title,
            fontSize = 15.5.sp,
            color = if (destructive) MiuixTheme.colorScheme.error else MiuixTheme.colorScheme.onSurface,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f),
        )
        if (value != null) {
            Spacer(Modifier.width(10.dp))
            Text(
                text = value,
                fontSize = 13.5.sp,
                color = MiuixTheme.colorScheme.onSurfaceVariantSummary,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
        if (trailing != null) {
            Spacer(Modifier.width(8.dp))
            Row(
                verticalAlignment = Alignment.CenterVertically,
                content = trailing,
            )
        }
        if (showChevron) {
            Spacer(Modifier.width(4.dp))
            Icon(
                imageVector = Icons.AutoMirrored.Outlined.KeyboardArrowRight,
                contentDescription = null,
                tint = MiuixTheme.colorScheme.onSurfaceVariantSummary.copy(alpha = 0.6f),
                modifier = Modifier.size(18.dp),
            )
        }
    }
}

@Composable
private fun SettingsSwitchRow(
    title: String,
    icon: ImageVector,
    checked: Boolean,
    onCheckedChange: (Boolean) -> Unit,
    testTag: String,
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = 58.dp)
            .padding(horizontal = 16.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(
            imageVector = icon,
            contentDescription = null,
            tint = SettingsIconTint,
            modifier = Modifier.size(22.dp),
        )
        Spacer(Modifier.width(14.dp))
        Text(
            text = title,
            fontSize = 15.5.sp,
            color = MiuixTheme.colorScheme.onSurface,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f),
        )
        Spacer(Modifier.width(12.dp))
        Switch(
            checked = checked,
            onCheckedChange = onCheckedChange,
            modifier = Modifier.testTag(testTag),
        )
    }
}

@Composable
private fun LanguageRow(
    title: String,
    icon: ImageVector,
    selected: Boolean,
    onClick: () -> Unit,
) {
    val checkSlot: (@Composable RowScope.() -> Unit)? = if (selected) {
        {
            Icon(
                imageVector = Icons.Outlined.Check,
                contentDescription = null,
                tint = MiuixTheme.colorScheme.primary,
                modifier = Modifier.size(18.dp),
            )
        }
    } else {
        null
    }
    SettingsRow(
        title = title,
        icon = icon,
        onClick = onClick,
        trailing = checkSlot,
    )
}

private fun copyDeviceCode(context: Context, deviceCode: String) {
    val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
    clipboard.setPrimaryClip(
        ClipData.newPlainText("device_code", NetworkUtils.formatDeviceCode(deviceCode)),
    )
    Toast.makeText(context, AppStrings.get(R.string.status_device_code_copied), Toast.LENGTH_SHORT).show()
}
