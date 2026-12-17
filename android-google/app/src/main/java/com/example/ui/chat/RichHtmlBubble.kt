package com.example.ui.chat

import top.yukonga.miuix.kmp.theme.MiuixTheme

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import top.yukonga.miuix.kmp.basic.Surface
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.DpOffset
import androidx.compose.ui.unit.dp
import com.example.data.local.MessageEntity
import com.example.data.model.TransferStatus
import com.example.ui.components.RichHtmlMessageView
import com.example.ui.theme.BorderColor
import com.example.ui.theme.HigShapes

@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun RichHtmlBubble(
    message: MessageEntity,
    isOutgoing: Boolean,
    onToggleImportant: () -> Unit,
    onDelete: () -> Unit,
    onForward: () -> Unit,
    onRecall: (() -> Unit)? = null,
) {
    val completed = message.transferStatus == TransferStatus.COMPLETED.name
    var menuExpanded by remember { mutableStateOf(false) }
    var menuOffset by remember { mutableStateOf(DpOffset.Zero) }
    val density = LocalDensity.current

    Box {
        Surface(
            shape = HigShapes.large,
            color = if (message.isImportant) {
                messageBubbleColor(isOutgoing, true)
            } else {
                MiuixTheme.colorScheme.surface
            },
            shadowElevation = 0.dp,
            border = androidx.compose.foundation.BorderStroke(
                0.5.dp,
                BorderColor,
            ),
            modifier = Modifier
                .widthIn(max = 280.dp)
                .clip(HigShapes.large)
                .pressPosition { menuOffset = with(density) { toMenuOffset(it) } }
                .combinedClickable(
                    onClick = {},
                    onLongClick = { menuExpanded = true },
                )
                .secondaryClick {
                    menuOffset = with(density) { toMenuOffset(it) }
                    menuExpanded = true
                },
        ) {
            RichHtmlMessageView(
                message = message,
                modifier = Modifier.padding(12.dp),
                maxHeight = 320.dp,
                onLongPress = { menuExpanded = true },
                placeholder = { TransferStatusRow(message = message, isOutgoing = isOutgoing) },
            )
        }
        MessageActionMenu(
            expanded = menuExpanded,
            message = message,
            offset = menuOffset,
            onDismiss = { menuExpanded = false },
            onToggleImportant = onToggleImportant,
            onDelete = onDelete,
            onForward = onForward,
            onRecall = onRecall,
        )
    }

    if (!completed && isOutgoing) {
        TransferStatusRow(message = message, isOutgoing = isOutgoing)
    }
}
