package com.example.ui.chat

import com.example.R

import com.example.AppStrings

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
    completedIncomingText: String = AppStrings.get(R.string.hint_tap_to_open),
) {
    // 已发送完成的提示不再展示。
    if (isOutgoing && message.transferStatus == TransferStatus.COMPLETED.name) return

    val pct = transferPercent(message)

    val (statusText, statusColor, icon) = when (message.transferStatus) {
        TransferStatus.SENDING.name -> Triple(
            if (message.chunkCount > 1) {
                AppStrings.get(R.string.status_sending_detail, pct, message.completedChunks, message.chunkCount)
            } else {
                AppStrings.get(R.string.status_sending_progress_long, pct)
            },
            MaterialTheme.colorScheme.primary,
            null,
        )
        TransferStatus.RECEIVING.name -> Triple(
            if (message.chunkCount > 1) {
                AppStrings.get(R.string.status_receiving_detail, pct, message.completedChunks, message.chunkCount)
            } else {
                AppStrings.get(R.string.status_receiving_progress_long, pct)
            },
            HigAccentLight,
            null,
        )
        TransferStatus.PAUSED.name -> Triple(
            AppStrings.get(
                R.string.status_error_progress,
                message.errorMessage ?: AppStrings.get(R.string.status_transfer_interrupted),
                pct,
            ),
            WarningAmber,
            Icons.Filled.PauseCircleFilled,
        )
        TransferStatus.COMPLETED.name -> Triple(
            if (isOutgoing) AppStrings.get(R.string.status_sent) else completedIncomingText,
            OnlineGreen,
            Icons.Filled.CheckCircle,
        )
        TransferStatus.FAILED.name -> Triple(
            message.errorMessage ?: AppStrings.get(R.string.status_transfer_failed),
            DangerRed,
            Icons.Filled.ErrorOutline,
        )
        else -> Triple(AppStrings.get(R.string.status_waiting), MaterialTheme.colorScheme.onSurfaceVariant, null)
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
