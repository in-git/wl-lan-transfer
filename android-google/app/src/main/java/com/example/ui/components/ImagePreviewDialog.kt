package com.example.ui.components

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import android.graphics.drawable.ColorDrawable
import android.os.Build
import android.view.Gravity
import android.view.Window
import android.view.WindowManager
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.rememberTransformableState
import androidx.compose.foundation.gestures.transformable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.Send
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Download
import androidx.compose.material.icons.outlined.SaveAlt
import androidx.compose.material.icons.outlined.Share
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.DialogWindowProvider
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import coil.compose.AsyncImage
import com.example.ui.theme.HigShapes

/**
 * 通用图片预览弹层（macOS HIG 风格）。
 *
 * 整屏黑色背景 + 顶部关闭按钮 + 中部可缩放图片 + 底部操作条。
 * 弹层强制铺满整屏并自行处理系统栏安全区，底部操作条不会被导航栏挤出屏幕。
 * 所有操作均为可选：传入对应回调即显示按钮，全部为 null 时只展示图片与关闭按钮。
 *
 * @param model Coil 支持的图片模型（Uri / File / String 等）。
 * @param onDismiss 关闭回调。
 * @param onDownload 下载到系统下载目录。
 * @param onSaveToGallery 保存到系统相册。
 * @param onForward 转发到其他设备。
 * @param onShare 调起系统分享。
 */
@Composable
fun ImagePreviewDialog(
    model: Any,
    onDismiss: () -> Unit,
    onDownload: (() -> Unit)? = null,
    onSaveToGallery: (() -> Unit)? = null,
    onForward: (() -> Unit)? = null,
    onShare: (() -> Unit)? = null,
) {
    val actions = buildList {
        onDownload?.let { add(PreviewAction(Icons.Outlined.Download, "下载", "download_image", it)) }
        onSaveToGallery?.let {
            add(PreviewAction(Icons.Outlined.SaveAlt, "存相册", "save_image_to_gallery", it))
        }
        onForward?.let { add(PreviewAction(Icons.AutoMirrored.Outlined.Send, "转发", "forward_image", it)) }
        onShare?.let { add(PreviewAction(Icons.Outlined.Share, "分享", "share_image", it)) }
    }

    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(
            // 让 DialogLayout 按真实窗口尺寸测量，再用 Window 配置铺满全屏，
            // 避免窗口尺寸与内容尺寸不一致导致底部被裁到屏幕外。
            usePlatformDefaultWidth = true,
            decorFitsSystemWindows = false,
        ),
    ) {
        val view = LocalView.current
        val dialogWindow = remember(view) { (view.parent as? DialogWindowProvider)?.window }
        SideEffect { dialogWindow?.prepareFullScreenPreview() }

        val density = LocalDensity.current
        val activityInsets = rememberActivitySystemBarInsets()
        val topInset = maxOf(
            with(density) { WindowInsets.safeDrawing.getTop(density).toDp() },
            activityInsets.first,
        )
        val bottomInset = maxOf(
            with(density) { WindowInsets.safeDrawing.getBottom(density).toDp() },
            activityInsets.second,
        )

        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(Color.Black.copy(alpha = 0.94f)),
        ) {
            Column(modifier = Modifier.fillMaxSize()) {
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(top = topInset)
                        .height(52.dp)
                        .padding(horizontal = 12.dp),
                ) {
                    PreviewCloseButton(
                        onClick = onDismiss,
                        modifier = Modifier
                            .align(Alignment.CenterEnd)
                            .testTag("close_image_preview"),
                    )
                }

                ZoomableImage(
                    model = model,
                    modifier = Modifier
                        .fillMaxWidth()
                        .weight(1f)
                        .padding(horizontal = 8.dp, vertical = 4.dp),
                )

                if (actions.isNotEmpty()) {
                    PreviewActionBar(
                        actions = actions,
                        modifier = Modifier.padding(bottom = bottomInset),
                    )
                }
            }
        }
    }
}

private data class PreviewAction(
    val icon: ImageVector,
    val label: String,
    val testTag: String,
    val onClick: () -> Unit,
)

/**
 * 底部迷你操作条：居中的磨砂胶囊，操作项等分宽度，
 * 图标与文字尺寸收紧，无论操作数量多少都不会横向溢出屏幕。
 */
@Composable
private fun PreviewActionBar(
    actions: List<PreviewAction>,
    modifier: Modifier = Modifier,
) {
    Box(
        modifier = modifier
            .fillMaxWidth()
            .padding(horizontal = 32.dp, vertical = 8.dp),
        contentAlignment = Alignment.Center,
    ) {
        Row(
            modifier = Modifier
                .widthIn(max = 340.dp)
                .fillMaxWidth()
                .clip(HigShapes.xlarge)
                .background(Color.White.copy(alpha = 0.10f))
                .border(1.dp, Color.White.copy(alpha = 0.16f), HigShapes.xlarge)
                .padding(horizontal = 3.dp, vertical = 3.dp),
            horizontalArrangement = Arrangement.spacedBy(1.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            actions.forEach { action ->
                Column(
                    modifier = Modifier
                        .weight(1f)
                        .clip(HigShapes.large)
                        .clickable(onClick = action.onClick)
                        .padding(vertical = 6.dp)
                        .testTag(action.testTag),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(2.dp),
                ) {
                    Icon(
                        imageVector = action.icon,
                        contentDescription = action.label,
                        tint = Color.White,
                        modifier = Modifier.size(15.dp),
                    )
                    Text(
                        text = action.label,
                        fontSize = 10.sp,
                        fontWeight = FontWeight.Medium,
                        color = Color.White.copy(alpha = 0.9f),
                        maxLines = 1,
                        softWrap = false,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
        }
    }
}

/** 支持双指缩放与拖动的图片。 */
@Composable
fun ZoomableImage(
    model: Any,
    modifier: Modifier = Modifier,
) {
    var scale by remember { mutableFloatStateOf(1f) }
    var offset by remember { mutableStateOf(Offset.Zero) }
    val transformState = rememberTransformableState { zoomChange, panChange, _ ->
        val nextScale = (scale * zoomChange).coerceIn(1f, 5f)
        scale = nextScale
        offset = if (nextScale > 1f) offset + panChange else Offset.Zero
    }

    AsyncImage(
        model = model,
        contentDescription = "图片大图预览",
        modifier = modifier
            .graphicsLayer {
                scaleX = scale
                scaleY = scale
                translationX = offset.x
                translationY = offset.y
            }
            .transformable(transformState),
        contentScale = ContentScale.Fit,
    )
}

/**
 * 预览层右上角的圆形关闭按钮。
 * 系统栏安全区由调用方统一处理，这里只负责按钮本身的外观。
 */
@Composable
fun PreviewCloseButton(
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    IconButton(
        onClick = onClick,
        modifier = modifier
            .clip(CircleShape)
            .background(Color.Black.copy(alpha = 0.5f)),
    ) {
        Icon(Icons.Outlined.Close, contentDescription = "关闭预览", tint = Color.White)
    }
}

/**
 * 把预览弹窗的 Window 配置为真正的全屏窗口：
 * 贴住屏幕左上角、铺满显示区域并且不参与系统栏内边距分配，
 * 避免弹窗被系统按“浮动窗口”居中/裁剪导致底部操作条落到屏幕外。
 */
private fun Window.prepareFullScreenPreview() {
    setBackgroundDrawable(ColorDrawable(android.graphics.Color.BLACK))
    setGravity(Gravity.TOP or Gravity.START)
    setLayout(
        WindowManager.LayoutParams.MATCH_PARENT,
        WindowManager.LayoutParams.MATCH_PARENT,
    )
    attributes = attributes.apply {
        dimAmount = 0f
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            layoutInDisplayCutoutMode =
                WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            // 窗口不因系统栏而收缩，安全区交给 Compose 侧处理。
            fitInsetsTypes = 0
        }
    }
}

/**
 * 读取宿主 Activity 窗口的系统栏安全区。
 *
 * Dialog 拥有独立的 Window，个别机型/系统版本上 Dialog 内拿到的
 * navigationBars inset 会是 0，导致底部内容被导航栏盖住。
 * 这里同时读取 Activity 窗口的 inset 作为兜底，保证底部操作条始终可见。
 */
@Composable
internal fun rememberActivitySystemBarInsets(): Pair<Dp, Dp> {
    val context = LocalContext.current
    val density = LocalDensity.current
    return remember(context, density) {
        val decorView = context.findActivity()?.window?.decorView
        val insets = decorView?.let { ViewCompat.getRootWindowInsets(it) }
        if (insets == null) {
            0.dp to 0.dp
        } else {
            val bars = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout(),
            )
            with(density) { bars.top.toDp() to bars.bottom.toDp() }
        }
    }
}

internal fun Context.findActivity(): Activity? {
    var context: Context? = this
    while (context is ContextWrapper) {
        if (context is Activity) return context
        context = context.baseContext
    }
    return null
}
