package com.example.ui.components

import android.graphics.Color as AndroidColor
import android.view.ViewGroup
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import com.example.data.local.MessageEntity
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File

private const val RICH_MARKER = "data-lanlink-rich=\"1\""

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
 * 将一段 HTML 字符串渲染为内嵌 WebView。聊天气泡与重要预览共用。
 *
 * @param onLongPress 非空时，WebView 的长按会回调该函数（用于聊天气泡呼出菜单）。
 */
@Composable
fun RichHtmlView(
    html: String,
    modifier: Modifier = Modifier,
    maxHeight: Dp = 320.dp,
    onLongPress: (() -> Unit)? = null,
) {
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
                webViewClient = WebViewClient()
                loadDataWithBaseURL(null, html, "text/html", "UTF-8", null)
            }
        },
        update = { webView ->
            if (webView.tag != html) {
                webView.tag = html
                webView.loadDataWithBaseURL(null, html, "text/html", "UTF-8", null)
            }
        },
    )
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
