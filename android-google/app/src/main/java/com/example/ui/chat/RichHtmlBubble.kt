package com.example.ui.chat

import android.graphics.Color as AndroidColor
import android.view.ViewGroup
import android.webkit.WebView
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.DpOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import com.example.data.local.MessageEntity
import com.example.data.model.TransferStatus
import com.example.ui.theme.HigShapes
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File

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
    var html by remember(message.messageId, message.localPath, message.textContent) {
        mutableStateOf<String?>(null)
    }
    var menuExpanded by remember { mutableStateOf(false) }
    var menuOffset by remember { mutableStateOf(DpOffset.Zero) }
    val density = LocalDensity.current

    LaunchedEffect(message.messageId, message.localPath, message.textContent) {
        html = withContext(Dispatchers.IO) {
            runCatching {
                when {
                    message.localPath.isNotBlank() && File(message.localPath).exists() ->
                        File(message.localPath).readText(Charsets.UTF_8)
                    isRichHtmlText(message.textContent) -> message.textContent
                    else -> null
                }
            }.getOrNull()
        }
    }

    Box {
        Surface(
            shape = HigShapes.large,
            color = if (message.isImportant) {
                messageBubbleColor(isOutgoing, true)
            } else {
                MaterialTheme.colorScheme.surface
            },
            shadowElevation = 0.dp,
            border = androidx.compose.foundation.BorderStroke(
                1.dp,
                MaterialTheme.colorScheme.outline,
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
            val content = html
            if (content == null) {
                TransferStatusRow(message = message, isOutgoing = isOutgoing)
            } else {
                AndroidView(
                    factory = { context ->
                        WebView(context).apply {
                            settings.javaScriptEnabled = false
                            settings.domStorageEnabled = false
                            settings.loadWithOverviewMode = true
                            settings.useWideViewPort = true
                            setBackgroundColor(AndroidColor.TRANSPARENT)
                            isVerticalScrollBarEnabled = false
                            isHorizontalScrollBarEnabled = false
                            layoutParams = ViewGroup.LayoutParams(
                                ViewGroup.LayoutParams.MATCH_PARENT,
                                ViewGroup.LayoutParams.WRAP_CONTENT,
                            )
                            isLongClickable = true
                            setOnLongClickListener {
                                menuExpanded = true
                                true
                            }
                        }
                    },
                    update = { webView ->
                        webView.loadDataWithBaseURL(null, content, "text/html", "utf-8", null)
                    },
                    modifier = Modifier
                        .heightIn(min = 56.dp, max = 320.dp)
                        .padding(12.dp),
                )
            }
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
