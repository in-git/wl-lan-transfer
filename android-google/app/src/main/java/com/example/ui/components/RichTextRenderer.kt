package com.example.ui.components

import android.graphics.Color as AndroidColor
import android.view.ViewGroup
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import top.yukonga.miuix.kmp.theme.MiuixTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import com.example.data.local.MessageEntity
import com.example.ui.chat.findLinks
import com.example.ui.chat.normalizeLink
import com.example.ui.chat.openExternalLink
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import java.util.Locale

private const val RICH_MARKER = "data-lanlink-rich=\"1\""
private val HtmlTagRegex = Regex("""<!--[\s\S]*?-->|<![^>]*>|</?[a-zA-Z][^>]*>""")
private val HtmlTagNameRegex = Regex("""^<\s*(/?)\s*([a-zA-Z][a-zA-Z0-9:-]*)""")
private val HtmlHeadEndRegex = Regex("""</head\s*>""", RegexOption.IGNORE_CASE)

/** 判断一段文本是否为富文本（带 lanlink 富文本标记）。 */
fun isRichHtmlTextContent(text: String): Boolean =
    text.contains(RICH_MARKER, ignoreCase = true)

/** 判断一条消息是否为富文本消息（HTML 内容），聊天页与重要页共用。 */
fun isRichTextMessage(message: MessageEntity): Boolean {
    val name = message.fileName.trim().lowercase()
    val fileIsHtml = name.endsWith(".html") || name.endsWith(".htm") ||
        message.mimeType.equals("text/html", ignoreCase = true)
    return isRichHtmlTextContent(message.textContent) ||
        (fileIsHtml && message.localPath.isNotBlank())
}

/** 读取富文本消息对应的 HTML 字符串（本地文件优先，其次内联文本）。 */
suspend fun loadRichHtmlMessage(message: MessageEntity): String? =
    withContext(Dispatchers.IO) {
        runCatching {
            when {
                message.localPath.isNotBlank() && File(message.localPath).exists() ->
                    File(message.localPath).readText(Charsets.UTF_8)
                isRichHtmlTextContent(message.textContent) -> message.textContent
                else -> null
            }
        }.getOrNull()
    }

/**
 * 将一段 HTML 字符串渲染为内嵌 WebView，自动将纯文本链接转为可点击链接并高亮。
 * 聊天气泡与重要预览共用。
 *
 * @param onLongPress 非空时，WebView 的长按会回调该函数（用于聊天气泡呼出菜单）；
 * 为空时保留 WebView 原生的长按选择文字能力。
 */
@Composable
fun RichHtmlView(
    html: String,
    modifier: Modifier = Modifier,
    maxHeight: Dp = 320.dp,
    onLongPress: (() -> Unit)? = null,
) {
    val linkColor = MiuixTheme.colorScheme.primary
    val linkColorHex = remember(linkColor) {
        String.format(Locale.US, "#%06X", 0xFFFFFF and linkColor.toArgb())
    }
    val renderedHtml = remember(html, linkColorHex) {
        decorateRichHtml(html, linkColorHex)
    }
    AndroidView(
        modifier = modifier
            .fillMaxWidth()
            .heightIn(min = 56.dp, max = maxHeight),
        factory = { context ->
            WebView(context).apply {
                settings.javaScriptEnabled = false
                settings.domStorageEnabled = false
                settings.loadWithOverviewMode = true
                settings.useWideViewPort = true
                setBackgroundColor(AndroidColor.TRANSPARENT)
                isVerticalScrollBarEnabled = onLongPress == null
                isHorizontalScrollBarEnabled = false
                layoutParams = ViewGroup.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT,
                )
                if (onLongPress != null) {
                    isLongClickable = true
                    setOnLongClickListener {
                        onLongPress()
                        true
                    }
                }
                webViewClient = object : WebViewClient() {
                    override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                        val url = request?.url?.toString() ?: return false
                        val isExternalLink = url.startsWith("http://", ignoreCase = true) ||
                            url.startsWith("https://", ignoreCase = true) ||
                            url.startsWith("mailto:", ignoreCase = true) ||
                            url.startsWith("tel:", ignoreCase = true)
                        if (!isExternalLink) return false
                        view?.context?.let { openExternalLink(it, url) }
                        return true
                    }
                }
                tag = renderedHtml
                loadDataWithBaseURL(null, renderedHtml, "text/html", "UTF-8", null)
            }
        },
        update = { webView ->
            if (webView.tag != renderedHtml) {
                webView.tag = renderedHtml
                webView.loadDataWithBaseURL(null, renderedHtml, "text/html", "UTF-8", null)
            }
        },
    )
}

private fun decorateRichHtml(html: String, linkColorHex: String): String {
    val linkified = linkifyHtmlText(html)
    val linkStyle = "<style>a,a:visited{color:$linkColorHex !important;" +
        "text-decoration:underline !important;word-break:break-all;}</style>"
    val headEnd = HtmlHeadEndRegex.find(linkified)
    return if (headEnd != null) {
        linkified.replaceRange(headEnd.range.first, headEnd.range.first, linkStyle)
    } else {
        linkStyle + linkified
    }
}

/** 将富文本纯文本节点中的网址包成链接，跳过已有链接、脚本与样式内容。 */
private fun linkifyHtmlText(html: String): String {
    if (!html.contains("http://", ignoreCase = true) &&
        !html.contains("https://", ignoreCase = true) &&
        !html.contains("www.", ignoreCase = true)
    ) {
        return html
    }
    val out = StringBuilder(html.length + 64)
    var anchorDepth = 0
    var skipDepth = 0
    var lastIndex = 0

    fun appendTextSegment(segment: String) {
        if (segment.isEmpty()) return
        if (anchorDepth > 0 || skipDepth > 0) {
            out.append(segment)
            return
        }
        var cursor = 0
        findLinks(segment).forEach { link ->
            val start = segment.indexOf(link, cursor)
            if (start < 0) return@forEach
            val end = start + link.length
            out.append(segment, cursor, start)
            out.append("<a href=\"").append(normalizeLink(link)).append("\">")
            out.append(segment, start, end)
            out.append("</a>")
            cursor = end
        }
        out.append(segment, cursor, segment.length)
    }

    HtmlTagRegex.findAll(html).forEach { match ->
        appendTextSegment(html.substring(lastIndex, match.range.first))
        val tag = match.value
        out.append(tag)
        lastIndex = match.range.last + 1
        if (tag.startsWith("<!--") || tag.startsWith("<!")) return@forEach
        val header = HtmlTagNameRegex.find(tag) ?: return@forEach
        val closing = header.groupValues[1].isNotEmpty()
        val name = header.groupValues[2].lowercase()
        val selfClosing = tag.endsWith("/>")
        if (selfClosing) return@forEach
        if (skipDepth > 0) {
            if ((name == "script" || name == "style") && closing) {
                skipDepth = (skipDepth - 1).coerceAtLeast(0)
            }
            return@forEach
        }
        when (name) {
            "a" -> anchorDepth = (anchorDepth + if (closing) -1 else 1).coerceAtLeast(0)
            "script", "style" -> if (!closing) skipDepth += 1
        }
    }
    appendTextSegment(html.substring(lastIndex))
    return out.toString()
}

/**
 * 根据消息加载并渲染富文本内容；加载完成前显示 [placeholder]，
 * 非富文本或无内容时不渲染 WebView。
 */
@Composable
fun RichHtmlMessageView(
    message: MessageEntity,
    modifier: Modifier = Modifier,
    maxHeight: Dp = 320.dp,
    onLongPress: (() -> Unit)? = null,
    placeholder: @Composable (() -> Unit)? = null,
) {
    var html by remember(message.messageId, message.localPath, message.textContent) {
        mutableStateOf<String?>(null)
    }
    LaunchedEffect(message.messageId, message.localPath, message.textContent) {
        if (isRichTextMessage(message)) {
            html = loadRichHtmlMessage(message)
        }
    }
    val loaded = html
    if (loaded != null) {
        RichHtmlView(
            html = loaded,
            modifier = modifier,
            maxHeight = maxHeight,
            onLongPress = onLongPress,
        )
    } else {
        val ph = placeholder
        if (ph != null) {
            ph()
        } else {
            Box(modifier = modifier.fillMaxWidth().heightIn(min = 56.dp))
        }
    }
}
