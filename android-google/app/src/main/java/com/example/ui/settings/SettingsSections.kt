package com.example.ui.settings

import com.example.AppLocale

import com.example.R

import com.example.AppStrings

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.widget.Toast
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.BatterySaver
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material.icons.outlined.ContentCopy
import androidx.compose.material.icons.outlined.RestartAlt
import androidx.compose.material.icons.outlined.SystemUpdate
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import com.example.data.prefs.UserProfile
import com.example.network.NetworkUtils
import com.example.ui.components.hig.HigAvatar
import com.example.ui.components.hig.HigInsetDivider
import com.example.ui.components.hig.HigListRow
import com.example.ui.components.hig.HigListSection
import com.example.ui.components.hig.HigSectionLabel
import com.example.ui.components.hig.HigSwitchRow
import com.example.ui.components.hig.HigValueRow

@Composable
internal fun MyDeviceSection(
    profile: UserProfile,
    isServiceRunning: Boolean,
    localIps: List<String>,
    onEditNickname: () -> Unit,
) {
    val context = LocalContext.current
    HigSectionLabel(AppStrings.get(R.string.label_my_device))
    HigListSection {
        HigListRow(
            title = profile.nickname.ifBlank { AppStrings.get(R.string.label_unnamed_device) },
            onClick = onEditNickname,
            leading = {
                HigAvatar(
                    nickname = profile.nickname,
                    platform = "android",
                    isOnline = isServiceRunning,
                    size = 40.dp,
                )
            },
            showChevron = true,
            modifier = Modifier.testTag("edit_profile_button"),
        )
    }

    Spacer(Modifier.size(12.dp))
    HigListSection {
        HigValueRow(
            label = AppStrings.get(R.string.label_device_code),
            value = NetworkUtils.formatDeviceCode(profile.deviceCode),
            mono = true,
            onClick = { copyDeviceCode(context, profile.deviceCode) },
            trailing = {
                Icon(
                    imageVector = Icons.Outlined.ContentCopy,
                    contentDescription = AppStrings.get(R.string.action_copy_device_code),
                    tint = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.size(16.dp),
                )
            },
        )
        HigInsetDivider()
        HigValueRow(
            label = AppStrings.get(R.string.label_lan_ip),
            value = localIps.firstOrNull() ?: AppStrings.get(R.string.label_no_lan_ip),
            mono = true,
        )
    }
}

@Composable
internal fun MessageSection(
    profile: UserProfile,
    onNotificationsChange: (Boolean) -> Unit,
    onMessageSoundChange: (Boolean) -> Unit,
    onClearMessages: () -> Unit,
) {
    HigSectionLabel(AppStrings.get(R.string.label_messages))
    HigListSection {
        HigSwitchRow(
            title = AppStrings.get(R.string.label_allow_notifications),
            checked = profile.notificationsEnabled,
            onCheckedChange = onNotificationsChange,
            testTag = "notifications_switch",
        )
        HigInsetDivider()
        HigSwitchRow(
            title = AppStrings.get(R.string.label_message_sound),
            checked = profile.messageSoundEnabled,
            onCheckedChange = onMessageSoundChange,
            testTag = "message_sound_switch",
        )
        HigInsetDivider()
        ClearMessagesRow(onClick = onClearMessages)
    }
}

@Composable
private fun ClearMessagesRow(onClick: () -> Unit) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = 56.dp)
            .clickable(role = Role.Button, onClick = onClick)
            .padding(horizontal = 14.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(modifier = Modifier.weight(1f)) {
            Text(
                text = AppStrings.get(R.string.label_clear_all_messages),
                style = MaterialTheme.typography.titleSmall,
                color = MaterialTheme.colorScheme.error,
            )
            Spacer(Modifier.size(2.dp))
            Text(
                text = AppStrings.get(R.string.dialog_delete_irreversible),
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}

@Composable
internal fun LanguageSection(
    language: String,
    onLanguageChange: (String) -> Unit,
) {
    HigSectionLabel(AppStrings.get(R.string.label_language))
    HigListSection {
        LanguageRow(
            title = AppStrings.get(R.string.language_english),
            selected = language == AppLocale.ENGLISH,
            onClick = { onLanguageChange(AppLocale.ENGLISH) },
        )
        HigInsetDivider()
        LanguageRow(
            title = AppStrings.get(R.string.language_chinese),
            selected = language == AppLocale.CHINESE,
            onClick = { onLanguageChange(AppLocale.CHINESE) },
        )
    }
}

@Composable
private fun LanguageRow(
    title: String,
    selected: Boolean,
    onClick: () -> Unit,
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = 56.dp)
            .clickable(role = Role.Button, onClick = onClick)
            .padding(horizontal = 14.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            text = title,
            style = MaterialTheme.typography.titleSmall,
            color = MaterialTheme.colorScheme.onSurface,
            modifier = Modifier.weight(1f),
        )
        if (selected) {
            Icon(
                imageVector = Icons.Outlined.Check,
                contentDescription = null,
                tint = MaterialTheme.colorScheme.primary,
                modifier = Modifier.size(18.dp),
            )
        }
    }
}

@Composable
internal fun AppSection(
    profile: UserProfile,
    onCheckUpdate: () -> Unit,
    onBackgroundServiceChange: (Boolean) -> Unit,
    onIgnoreBatteryOptimization: () -> Unit,
    onResetApp: () -> Unit,
) {
    HigSectionLabel(AppStrings.get(R.string.label_apps))
    HigListSection {
        HigSwitchRow(
            title = AppStrings.get(R.string.label_background_running),
            checked = profile.backgroundServiceEnabled,
            onCheckedChange = onBackgroundServiceChange,
            testTag = "background_service_switch",
        )
        HigInsetDivider()
        HigListRow(
            title = AppStrings.get(R.string.action_ignore_battery_optimization),
            onClick = onIgnoreBatteryOptimization,
            leading = {
                Icon(
                    imageVector = Icons.Outlined.BatterySaver,
                    contentDescription = null,
                    tint = MaterialTheme.colorScheme.primary,
                    modifier = Modifier.size(20.dp),
                )
            },
            showChevron = true,
        )
        HigInsetDivider()
        HigListRow(
            title = AppStrings.get(R.string.action_check_updates),
            onClick = onCheckUpdate,
            leading = {
                Icon(
                    imageVector = Icons.Outlined.SystemUpdate,
                    contentDescription = null,
                    tint = MaterialTheme.colorScheme.primary,
                    modifier = Modifier.size(20.dp),
                )
            },
            showChevron = true,
            modifier = Modifier.testTag("check_update_button"),
        )
        HigInsetDivider()
        ResetAppRow(onClick = onResetApp)
    }
}

@Composable
private fun ResetAppRow(onClick: () -> Unit) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = 56.dp)
            .clickable(role = Role.Button, onClick = onClick)
            .padding(horizontal = 14.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(
            imageVector = Icons.Outlined.RestartAlt,
            contentDescription = null,
            tint = MaterialTheme.colorScheme.error,
            modifier = Modifier.size(20.dp),
        )
        Spacer(Modifier.size(12.dp))
        Text(
            text = AppStrings.get(R.string.label_reset_app),
            style = MaterialTheme.typography.titleSmall,
            color = MaterialTheme.colorScheme.error,
            modifier = Modifier.weight(1f),
        )
    }
}

private fun copyDeviceCode(context: Context, deviceCode: String) {
    val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
    clipboard.setPrimaryClip(
        ClipData.newPlainText("device_code", NetworkUtils.formatDeviceCode(deviceCode)),
    )
    Toast.makeText(context, AppStrings.get(R.string.status_device_code_copied), Toast.LENGTH_SHORT).show()
}
