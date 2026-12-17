package com.example.ui.chat

import top.yukonga.miuix.kmp.theme.MiuixTheme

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
import top.yukonga.miuix.kmp.basic.Icon
import top.yukonga.miuix.kmp.basic.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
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
    compactReceiving: Boolean = false,
    trailingStatus: String? = null,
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
            MiuixTheme.colorScheme.primary,
            null,
        )
        TransferStatus.RECEIVING.name -> Triple(
            when {
                compactReceiving && message.chunkCount > 1 ->
                    AppStrings.get(
                        R.string.status_receiving_compact_detail,
                        pct,
                        message.completedChunks,
                        message.chunkCount,
                    )
                compactReceiving -> AppStrings.get(R.string.status_receiving_compact, pct)
                message.chunkCount > 1 ->
                    AppStrings.get(R.string.status_receiving_detail, pct, message.completedChunks, message.chunkCount)
                else -> AppStrings.get(R.string.status_receiving_progress_long, pct)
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
        TransferStatus.CANCELLED.name -> Triple(
            AppStrings.get(R.string.status_transfer_cancelled),
            MiuixTheme.colorScheme.onSurfaceVariantSummary,
            Icons.Filled.PauseCircleFilled,
        )
        else -> Triple(AppStrings.get(R.string.status_waiting), MiuixTheme.colorScheme.onSurfaceVariantSummary, null)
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
                style = MiuixTheme.textStyles.footnote2.copy(fontSize = 12.sp, lineHeight = 16.sp),
                color = statusColor,
                fontWeight = FontWeight.Normal,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }

        if (message.transferStatus == TransferStatus.SENDING.name ||
            message.transferStatus == TransferStatus.RECEIVING.name ||
            message.transferStatus == TransferStatus.PAUSED.name
        ) {
            Text(
                text = trailingStatus?.takeIf { it.isNotBlank() }
                    ?: "${FileHelper.formatFileSize(message.bytesTransferred)}/${FileHelper.formatFileSize(message.fileSizeBytes)}",
                style = MiuixTheme.textStyles.footnote2.copy(fontSize = 12.sp, lineHeight = 16.sp),
                color = MiuixTheme.colorScheme.onSurfaceVariantSummary,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

@Composable
internal fun rememberTransferSpeedText(message: MessageEntity): String {
    var stats by remember(message.messageId) { mutableStateOf("") }
    LaunchedEffect(message.messageId, message.bytesTransferred) {
        val now = System.currentTimeMillis()
        val transferred = message.bytesTransferred
        val previous = transferSamples[message.messageId]
        if (previous != null && now > previous.time && transferred >= previous.bytes) {
            val elapsedSeconds = (now - previous.time) / 1000.0
            if (elapsedSeconds >= 0.4) {
                val speed = ((transferred - previous.bytes) / elapsedSeconds).toLong()
                val remaining = (message.fileSizeBytes - transferred).coerceAtLeast(0L)
                val eta = if (speed > 0L && remaining > 0L) formatEta(remaining / speed) else null
                stats = buildList {
                    add("${FileHelper.formatFileSize(speed)}/s")
                    if (eta != null) add(eta)
                }.joinToString(" · ")
            }
        }
        transferSamples[message.messageId] = TransferSample(transferred, now)
    }
    return stats
}

private data class TransferSample(val bytes: Long, val time: Long)

private val transferSamples = mutableMapOf<String, TransferSample>()

private fun formatEta(seconds: Long): String = when {
    seconds < 60 -> AppStrings.get(R.string.status_eta_seconds, seconds.coerceAtLeast(1))
    seconds < 3600 -> AppStrings.get(R.string.status_eta_minutes, (seconds + 59) / 60)
    seconds < 86400 -> AppStrings.get(R.string.status_eta_hours, (seconds + 3599) / 3600)
    else -> AppStrings.get(R.string.status_eta_days, (seconds + 86399) / 86400)
}
