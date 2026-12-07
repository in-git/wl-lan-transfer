package com.example.ui.settings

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
import androidx.compose.material.icons.outlined.ContentCopy
import androidx.compose.material.icons.outlined.Download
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
import com.example.ui.theme.HigMono

@Composable
internal fun MyDeviceSection(
    profile: UserProfile,
    isServiceRunning: Boolean,
    localIps: List<String>,
    onEditNickname: () -> Unit,
) {
    val context = LocalContext.current
    HigSectionLabel("我的设备")
    HigListSection {
        HigListRow(
            title = profile.nickname.ifBlank { "未命名设备" },
            subtitle = "修改设备昵称",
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
            label = "设备码",
            value = NetworkUtils.formatDeviceCode(profile.deviceCode),
            mono = true,
            onClick = { copyDeviceCode(context, profile.deviceCode) },
            trailing = {
                Icon(
                    imageVector = Icons.Outlined.ContentCopy,
                    contentDescription = "复制设备码",
                    tint = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.size(16.dp),
                )
            },
        )
        HigInsetDivider()
        HigValueRow(
            label = "局域网 IP",
            value = localIps.firstOrNull() ?: "无局域网 IP",
            mono = true,
        )
    }
}

@Composable
internal fun ExportSection(onClick: () -> Unit) {
    HigSectionLabel("导出")
    HigListSection {
        HigListRow(
            title = "导出中心",
            subtitle = "媒体库、文件夹与应用数据",
            onClick = onClick,
            leading = {
                Icon(
                    imageVector = Icons.Outlined.Download,
                    contentDescription = null,
                    tint = MaterialTheme.colorScheme.primary,
                    modifier = Modifier.size(20.dp),
                )
            },
            showChevron = true,
            modifier = Modifier.testTag("export_center_button"),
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
    HigSectionLabel("消息")
    HigListSection {
        HigSwitchRow(
            title = "允许通知",
            subtitle = "关闭后新消息不再出现在通知栏",
            checked = profile.notificationsEnabled,
            onCheckedChange = onNotificationsChange,
            testTag = "notifications_switch",
        )
        HigInsetDivider()
        HigSwitchRow(
            title = "接收消息提示音",
            subtitle = "收到新消息或文件时播放系统提示音",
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
                text = "清空全部消息",
                style = MaterialTheme.typography.titleSmall,
                color = MaterialTheme.colorScheme.error,
            )
            Spacer(Modifier.size(2.dp))
            Text(
                text = "删除所有会话的聊天记录，操作不可恢复",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}

@Composable
internal fun AppSection(
    profile: UserProfile,
    updateStatus: String,
    onCheckUpdate: () -> Unit,
    onBackgroundServiceChange: (Boolean) -> Unit,
) {
    HigSectionLabel("应用")
    HigListSection {
        HigSwitchRow(
            title = "后台运行",
            subtitle = "保持局域网发现与文件接收在后台持续运行",
            checked = profile.backgroundServiceEnabled,
            onCheckedChange = onBackgroundServiceChange,
            testTag = "background_service_switch",
        )
        HigInsetDivider()
        HigListRow(
            title = "检查更新",
            subtitle = updateStatus,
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
    }
}

@Composable
internal fun FilingSection() {
    HigSectionLabel("备案信息")
    HigListSection {
        FilingRow(label = "备案号", value = "湘ICP备2025104168号-2")
        HigInsetDivider()
        FilingRow(label = "公安备案", value = "粤公网安备44011202003613号")
    }
}

@Composable
private fun FilingRow(label: String, value: String) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 14.dp, vertical = 10.dp),
    ) {
        Text(
            text = label,
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        Spacer(Modifier.size(2.dp))
        Text(
            text = value,
            style = MaterialTheme.typography.bodyMedium.copy(fontFamily = HigMono),
            color = MaterialTheme.colorScheme.onSurface,
        )
    }
}

private fun copyDeviceCode(context: Context, deviceCode: String) {
    val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
    clipboard.setPrimaryClip(
        ClipData.newPlainText("device_code", NetworkUtils.formatDeviceCode(deviceCode)),
    )
    Toast.makeText(context, "设备码已复制", Toast.LENGTH_SHORT).show()
}
