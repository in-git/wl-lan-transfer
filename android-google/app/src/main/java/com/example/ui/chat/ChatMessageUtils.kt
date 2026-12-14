package com.example.ui.chat

import android.net.Uri
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.PointerEventType
import androidx.compose.ui.input.pointer.isSecondaryPressed
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.DpOffset
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.dp
import com.example.data.local.MessageEntity
import com.example.data.model.TransferStatus
import com.example.ui.components.isRichHtmlTextContent
import com.example.ui.components.isRichTextMessage
import java.io.File
import java.net.URI

internal val ChatImageMaxWidth = 216.dp
internal val ChatImageMaxHeight = 280.dp
internal val ChatImagePlaceholderSize = DpSize(140.dp, 105.dp)
internal val ChatImageGridCellSize = 88.dp
internal const val ChatImageGridMaxCount = 9
internal val ChatFileCardWidth = 248.dp
internal val ChatVideoBubbleWidth = 180.dp
internal val ChatVideoBubbleHeight = 140.dp

internal const val CollapsedTextMaxLines = 8

private val LinkRegex = Regex("""(?:https?://|www\.)[^\s<>"'，。；！？）】》]+""", RegexOption.IGNORE_CASE)
private const val LinkTrailingPunctuation = ".,;:!?)]}，。；：！？）】》"

internal fun findLinks(text: String): List<String> =
    LinkRegex.findAll(text)
        .map { it.value.trimEnd { ch -> ch in LinkTrailingPunctuation } }
        .filter { it.length > 4 }
        .toList()

internal fun firstPreviewLink(text: String): String? = findLinks(text).firstOrNull()

internal fun normalizeLink(url: String): String =
    if (url.startsWith("www.", ignoreCase = true)) "https://$url" else url

internal fun isVideoLinkUrl(url: String): Boolean {
    val host = runCatching { URI(normalizeLink(url)).host?.lowercase() }.getOrNull().orEmpty()
    return host == "b23.tv" ||
        host == "bilibili.com" || host.endsWith(".bilibili.com") ||
        host == "bilibili.tv" || host.endsWith(".bilibili.tv") ||
        host == "douyin.com" || host.endsWith(".douyin.com") ||
        host == "iesdouyin.com" || host.endsWith(".iesdouyin.com")
}

internal fun removeLinkFromText(text: String, link: String): String {
    val start = text.indexOf(link)
    if (start < 0) return text
    val end = start + link.length
    val remaining = text.removeRange(start, end)
    if (remaining.all { it.isWhitespace() || it in LinkTrailingPunctuation }) return ""
    val left = text.substring(0, start).trimEnd()
    val right = text.substring(end).trimStart()
    return when {
        left.isEmpty() -> right
        right.isEmpty() -> left
        text[start - 1].isWhitespace() && text[end].isWhitespace() -> "$left $right"
        else -> left + right
    }
}

internal fun Modifier.secondaryClick(onSecondaryClick: (Offset) -> Unit): Modifier = pointerInput(Unit) {
    awaitPointerEventScope {
        while (true) {
            val event = awaitPointerEvent()
            if (event.type == PointerEventType.Press && event.buttons.isSecondaryPressed) {
                val position = event.changes.firstOrNull()?.position ?: Offset.Zero
                event.changes.forEach { it.consume() }
                onSecondaryClick(position)
            }
        }
    }
}

internal fun Modifier.pressPosition(onPress: (Offset) -> Unit): Modifier = pointerInput(Unit) {
    awaitPointerEventScope {
        while (true) {
            val event = awaitPointerEvent(PointerEventPass.Initial)
            if (event.type == PointerEventType.Press) {
                event.changes.firstOrNull()?.let { onPress(it.position) }
            }
        }
    }
}

internal fun Density.toMenuOffset(offset: Offset): DpOffset =
    DpOffset(offset.x.toDp(), offset.y.toDp())

internal fun isRichHtmlText(text: String): Boolean = isRichHtmlTextContent(text)

internal fun isRichHtmlBubbleMessage(message: MessageEntity): Boolean = isRichTextMessage(message)

internal fun messageLocalModel(message: MessageEntity): Any? {
    return when {
        message.localPath.startsWith("content://") -> Uri.parse(message.localPath)
        message.localPath.isNotBlank() && File(message.localPath).exists() -> File(message.localPath)
        else -> null
    }
}

internal fun canPreviewMedia(message: MessageEntity, isOutgoing: Boolean, model: Any?): Boolean {
    return model != null && (isOutgoing || message.transferStatus == TransferStatus.COMPLETED.name)
}

internal fun transferProgress(message: MessageEntity): Float {
    return if (message.fileSizeBytes > 0L) {
        (message.bytesTransferred.toFloat() / message.fileSizeBytes.toFloat()).coerceIn(0f, 1f)
    } else 0f
}

internal fun transferPercent(message: MessageEntity): Int {
    return if (message.fileSizeBytes > 0L) {
        ((message.bytesTransferred * 100L) / message.fileSizeBytes).toInt().coerceIn(0, 100)
    } else 0
}
