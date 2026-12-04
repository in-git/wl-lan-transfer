package com.example.ui.chat

import android.net.Uri
import android.widget.MediaController
import android.widget.Toast
import android.widget.VideoView
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.rememberTransformableState
import androidx.compose.foundation.gestures.transformable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.Send
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Download
import androidx.compose.material.icons.outlined.SaveAlt
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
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
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import coil.compose.AsyncImage
import com.example.ui.theme.HigShapes
import java.io.File

/**
 * 图片预览（macOS HIG 风格）：
 * 上方为图片（可双指缩放），下方为磨砂操作条 —— 下载 / 保存到相册 / 转发 / 关闭。
 */
@Composable
internal fun ImagePreviewDialog(
    model: Any,
    onSave: () -> Unit,
    onDownload: () -> Unit,
    onForward: () -> Unit,
    onDismiss: () -> Unit,
) {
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
                .background(Color.Black.copy(alpha = 0.9f)),
            contentAlignment = Alignment.Center,
        ) {
            ZoomableImage(
                model = model,
                modifier = Modifier
                    .fillMaxSize()
                    .safeDrawingPadding()
                    .padding(top = 56.dp, bottom = 96.dp, start = 8.dp, end = 8.dp),
            )

            Row(
                modifier = Modifier
                    .align(Alignment.TopEnd)
                    .statusBarsPadding()
                    .padding(16.dp),
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                IconButton(
                    onClick = onDismiss,
                    modifier = Modifier
                        .clip(CircleShape)
                        .background(Color.White.copy(alpha = 0.12f))
                        .border(1.dp, Color.White.copy(alpha = 0.16f), CircleShape)
                        .testTag("close_image_preview"),
                ) {
                    Icon(Icons.Outlined.Close, contentDescription = "关闭预览", tint = Color.White)
                }
            }

            PreviewActionBar(
                onSave = onSave,
                onDownload = onDownload,
                onForward = onForward,
                modifier = Modifier.align(Alignment.BottomCenter),
            )
        }
    }
}

/** 预览底部操作条：磨砂深色圆角条，图标 + 13px 文字。 */
@Composable
private fun PreviewActionBar(
    onSave: () -> Unit,
    onDownload: () -> Unit,
    onForward: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(
        modifier = modifier
            .fillMaxWidth()
            .navigationBarsPadding()
            .padding(horizontal = 20.dp, vertical = 12.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Row(
            modifier = Modifier
                .clip(HigShapes.xlarge)
                .background(Color.White.copy(alpha = 0.12f))
                .border(1.dp, Color.White.copy(alpha = 0.16f), HigShapes.xlarge)
                .padding(horizontal = 6.dp, vertical = 6.dp),
            horizontalArrangement = Arrangement.spacedBy(4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            PreviewActionButton(
                icon = Icons.Outlined.Download,
                label = "下载",
                onClick = onDownload,
                testTag = "download_image",
            )
            PreviewActionButton(
                icon = Icons.Outlined.SaveAlt,
                label = "存到相册",
                onClick = onSave,
                testTag = "save_image_to_gallery",
            )
            PreviewActionButton(
                icon = Icons.AutoMirrored.Outlined.Send,
                label = "转发",
                onClick = onForward,
                testTag = "forward_image",
            )
        }
    }
}

@Composable
private fun PreviewActionButton(
    icon: androidx.compose.ui.graphics.vector.ImageVector,
    label: String,
    onClick: () -> Unit,
    testTag: String,
) {
    Column(
        modifier = Modifier
            .clip(HigShapes.large)
            .clickable(onClick = onClick)
            .padding(horizontal = 14.dp, vertical = 8.dp)
            .testTag(testTag),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Icon(
            imageVector = icon,
            contentDescription = label,
            tint = Color.White,
            modifier = Modifier.size(20.dp),
        )
        Spacer(Modifier.height(4.dp))
        Text(
            text = label,
            fontSize = 12.sp,
            fontWeight = FontWeight.Medium,
            color = Color.White.copy(alpha = 0.92f),
            maxLines = 1,
        )
    }
}

@Composable
internal fun ZoomableImage(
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

@Composable
internal fun PreviewCloseButton(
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

@Composable
internal fun VideoPreviewDialog(
    model: Any,
    onDismiss: () -> Unit,
) {
    val context = LocalContext.current
    val videoView = remember(model) { VideoView(context) }

    DisposableEffect(videoView) {
        onDispose {
            videoView.stopPlayback()
        }
    }

    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false),
    ) {
        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(Color.Black),
            contentAlignment = Alignment.Center,
        ) {
            AndroidView(
                factory = {
                    videoView.apply {
                        val mediaController = MediaController(context)
                        setMediaController(mediaController)
                        mediaController.setAnchorView(videoView)
                        setOnPreparedListener {
                            videoView.start()
                            mediaController.show()
                        }
                        setOnErrorListener { _, _, _ ->
                            Toast.makeText(context, "视频无法播放", Toast.LENGTH_SHORT).show()
                            onDismiss()
                            true
                        }
                        when (model) {
                            is Uri -> setVideoURI(model)
                            is File -> setVideoPath(model.absolutePath)
                        }
                    }
                },
                modifier = Modifier.fillMaxSize(),
            )
            PreviewCloseButton(
                onClick = onDismiss,
                modifier = Modifier.align(Alignment.TopEnd),
            )
        }
    }
}
