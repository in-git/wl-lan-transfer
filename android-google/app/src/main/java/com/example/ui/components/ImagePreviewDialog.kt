package com.example.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.rememberTransformableState
import androidx.compose.foundation.gestures.transformable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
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
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import coil.compose.AsyncImage
import com.example.ui.theme.HigShapes

/**
 * 通用图片预览弹层（macOS HIG 风格）。
 *
 * 上方为可缩放图片，底部为迷你操作条。所有操作均为可选：
 * 传入对应回调即显示按钮，全部为 null 时只展示图片与关闭按钮。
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
            usePlatformDefaultWidth = false,
            decorFitsSystemWindows = false,
        ),
    ) {
        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(Color.Black.copy(alpha = 0.92f)),
            contentAlignment = Alignment.Center,
        ) {
            ZoomableImage(
                model = model,
                modifier = Modifier
                    .fillMaxSize()
                    .safeDrawingPadding()
                    .padding(top = 56.dp, bottom = 96.dp, start = 8.dp, end = 8.dp),
            )

            PreviewCloseButton(
                onClick = onDismiss,
                modifier = Modifier
                    .align(Alignment.TopEnd)
                    .testTag("close_image_preview"),
            )

            if (actions.isNotEmpty()) {
                PreviewActionBar(
                    actions = actions,
                    modifier = Modifier.align(Alignment.BottomCenter),
                )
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

/** 底部操作条（迷你模式）：单排紧凑胶囊项，图标 + 10px 文字，保证窄屏不溢出。 */
@Composable
private fun PreviewActionBar(
    actions: List<PreviewAction>,
    modifier: Modifier = Modifier,
) {
    Row(
        modifier = modifier
            .padding(horizontal = 12.dp, vertical = 10.dp)
            .navigationBarsPadding()
            .clip(HigShapes.xlarge)
            .background(Color.White.copy(alpha = 0.12f))
            .border(1.dp, Color.White.copy(alpha = 0.16f), HigShapes.xlarge)
            .padding(horizontal = 4.dp, vertical = 4.dp),
        horizontalArrangement = Arrangement.spacedBy(2.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        actions.forEach { action ->
            Row(
                modifier = Modifier
                    .clip(HigShapes.large)
                    .clickable(onClick = action.onClick)
                    .padding(horizontal = 9.dp, vertical = 7.dp)
                    .testTag(action.testTag),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(4.dp),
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
                    color = Color.White.copy(alpha = 0.92f),
                    maxLines = 1,
                )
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

/** 预览层右上角的圆形关闭按钮。 */
@Composable
fun PreviewCloseButton(
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    IconButton(
        onClick = onClick,
        modifier = modifier
            .statusBarsPadding()
            .padding(16.dp)
            .clip(CircleShape)
            .background(Color.Black.copy(alpha = 0.5f)),
    ) {
        Icon(Icons.Outlined.Close, contentDescription = "关闭预览", tint = Color.White)
    }
}
