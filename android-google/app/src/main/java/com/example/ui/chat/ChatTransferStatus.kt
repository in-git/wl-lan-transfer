package com.example.ui.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.ErrorOutline
import androidx.compose.material.icons.filled.PauseCircleFilled
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.example.data.local.MessageEntity
import com.example.data.model.TransferStatus
import com.example.ui.theme.DangerRed
import com.example.ui.theme.HigAccentLight
import com.example.ui.theme.WarningAmber
import com.example.ui.theme.HigOnlineGreen as OnlineGreen
import com.example.util.FileHelper

@Composable
internal fun TransferStatusRow(
    message: MessageEntity,
    isOutgoing: Boolean,
    completedIncomingText: String = "点击打开",
) {
    // 已发送完成的提示不再展示。
    if (isOutgoing && message.transferStatus == TransferStatus.COMPLETED.name) return

    val pct = transferPercent(message)

    val (statusText, statusColor, icon) = when (message.transferStatus) {
        TransferStatus.SENDING.name -> Triple(
            if (message.chunkCount > 1) {
                "正在发送 · $pct% (${message.completedChunks}/${message.chunkCount}片)"
            } else {
                "正在发送 · $pct%"
            },
            MaterialTheme.colorScheme.primary,
            null,
        )
        TransferStatus.RECEIVING.name -> Triple(
            if (message.chunkCount > 1) {
                "正在接收 · $pct% (${message.completedChunks}/${message.chunkCount}片)"
            } else {
                "正在接收 · $pct%"
            },
            HigAccentLight,
            null,
        )
        TransferStatus.PAUSED.name -> Triple(
            "${message.errorMessage ?: "传输中断"} · $pct%",
            WarningAmber,
            Icons.Filled.PauseCircleFilled,
        )
        TransferStatus.COMPLETED.name -> Triple(
            if (isOutgoing) "已发送" else completedIncomingText,
            OnlineGreen,
            Icons.Filled.CheckCircle,
        )
        TransferStatus.FAILED.name -> Triple(
            message.errorMessage ?: "传输失败",
            DangerRed,
            Icons.Filled.ErrorOutline,
        )
        else -> Triple("等待中", MaterialTheme.colorScheme.onSurfaceVariant, null)
    }

    Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween,
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier.weight(1f),
        ) {
            if (icon != null) {
                Icon(
                    imageVector = icon,
                    contentDescription = null,
                    tint = statusColor,
                    modifier = Modifier.size(16.dp),
                )
                Spacer(Modifier.width(4.dp))
            }
            Text(
                text = statusText,
                style = MaterialTheme.typography.labelSmall,
                color = statusColor,
                fontWeight = FontWeight.Medium,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }

        if (message.transferStatus == TransferStatus.SENDING.name ||
            message.transferStatus == TransferStatus.RECEIVING.name ||
            message.transferStatus == TransferStatus.PAUSED.name
        ) {
            Text(
                text = "${FileHelper.formatFileSize(message.bytesTransferred)}/${FileHelper.formatFileSize(message.fileSizeBytes)}",
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}
