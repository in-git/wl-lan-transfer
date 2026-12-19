package com.example.ui.chat

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.widget.Toast
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.PointerEventType
import androidx.compose.ui.input.pointer.isSecondaryPressed
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.LinkInteractionListener
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.DpOffset
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.dp
import com.example.AppStrings
import com.example.R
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

/** 将文本中的链接渲染为高亮可点击的 AnnotatedString。 */
internal fun buildLinkedText(
    text: String,
    linkColor: Color,
    onOpenLink: ((String) -> Unit)? = null,
): AnnotatedString {
    val linkStyle = TextLinkStyles(
        style = SpanStyle(
            color = linkColor,
            textDecoration = TextDecoration.Underline,
        ),
    )
    val builder = AnnotatedString.Builder(text)
    var cursor = 0
    findLinks(text).forEach { link ->
        val start = text.indexOf(link, cursor)
        if (start < 0) return@forEach
        val end = start + link.length
        cursor = end
        val url = normalizeLink(link)
        builder.addLink(
            LinkAnnotation.Url(
                url = url,
                styles = linkStyle,
                linkInteractionListener = onOpenLink?.let { open ->
                    LinkInteractionListener { open(url) }
                },
            ),
            start,
            end,
        )
    }
    return builder.toAnnotatedString()
}

/** 用系统浏览器或其他可处理的应用打开链接，失败时给出提示。 */
internal fun openExternalLink(context: Context, url: String): Boolean {
    val normalized = normalizeLink(url)
    val opened = runCatching {
        context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(normalized)))
    }.isSuccess
    if (!opened) {
        Toast.makeText(context, AppStrings.get(R.string.status_cannot_open_link), Toast.LENGTH_SHORT).show()
    }
    return opened
}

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
