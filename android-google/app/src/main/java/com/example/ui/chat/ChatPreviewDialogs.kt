package com.example.ui.chat

import com.example.R

import com.example.AppStrings

import android.net.Uri
import android.widget.MediaController
import android.widget.Toast
import android.widget.VideoView
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.example.ui.components.PreviewCloseButton
import java.io.File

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
                            Toast.makeText(context, AppStrings.get(R.string.status_video_unplayable), Toast.LENGTH_SHORT).show()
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
                modifier = Modifier
                    .align(Alignment.TopEnd)
                    .padding(12.dp),
            )
        }
    }
}
