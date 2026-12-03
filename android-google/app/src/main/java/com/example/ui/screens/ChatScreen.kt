package com.example.ui.screens

import android.Manifest
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.widget.MediaController
import android.widget.Toast
import android.widget.VideoView
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.InsertDriveFile
import androidx.compose.material.icons.filled.CameraAlt
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.ErrorOutline
import androidx.compose.material.icons.filled.FolderOpen
import androidx.compose.material.icons.filled.Menu
import androidx.compose.material.icons.filled.PhotoLibrary
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Videocam
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import coil.compose.AsyncImage
import com.example.data.local.MessageEntity
import com.example.data.local.PeerEntity
import com.example.data.model.MessageDirection
import com.example.data.model.MessageType
import com.example.data.model.TransferStatus
import com.example.network.NetworkUtils
import com.example.ui.LanViewModel
import com.example.ui.components.CompactTextField
import com.example.ui.components.HigAlertDialog
import com.example.ui.components.QqAvatar
import com.example.ui.theme.DangerRed
import com.example.ui.theme.EnterpriseBlue
import com.example.ui.theme.HigShapes
import com.example.ui.theme.MonoFamily
import com.example.ui.theme.OnlineGreen
import com.example.ui.theme.QqCyan
import com.example.util.FileHelper
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

@Composable
fun ChatScreen(
    peerDeviceCode: String,
    viewModel: LanViewModel,
    onBack: () -> Unit,
) {
    val context = LocalContext.current
    val focusManager = LocalFocusManager.current
    val keyboardController = LocalSoftwareKeyboardController.current
    val peer by viewModel.observePeer(peerDeviceCode).collectAsStateWithLifecycle(initialValue = null)
    val profile by viewModel.profile.collectAsStateWithLifecycle()
    val messages by viewModel.observeMessages(peerDeviceCode).collectAsStateWithLifecycle(initialValue = emptyList())

    var inputText by rememberSaveable { mutableStateOf("") }
    var showPeerInfoDialog by rememberSaveable { mutableStateOf(false) }
    var previewImageModel by remember { mutableStateOf<Any?>(null) }
    var previewVideoModel by remember { mutableStateOf<Any?>(null) }
    var pendingCameraUri by remember { mutableStateOf<Uri?>(null) }
    var pendingCameraFile by remember { mutableStateOf<File?>(null) }

    val listState = rememberLazyListState()

    DisposableEffect(peerDeviceCode) {
        viewModel.setActiveChatPeer(peerDeviceCode)
        onDispose {
            viewModel.setActiveChatPeer(null)
        }
    }

    LaunchedEffect(messages.size) {
        if (messages.isNotEmpty()) {
            listState.animateScrollToItem(messages.size - 1)
        }
    }

    val photoPickerLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.PickMultipleVisualMedia(maxItems = 20),
    ) { uris ->
        val targetPeer = peer ?: return@rememberLauncherForActivityResult
        if (uris.isNotEmpty()) {
            viewModel.sendUris(targetPeer, uris)
        }
    }

    val filePickerLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.OpenMultipleDocuments(),
    ) { uris ->
        val targetPeer = peer ?: return@rememberLauncherForActivityResult
        if (uris.isNotEmpty()) {
            viewModel.sendUris(targetPeer, uris)
        }
    }

    val takePictureLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.TakePicture(),
    ) { success ->
        val targetPeer = peer
        val uri = pendingCameraUri
        val file = pendingCameraFile
        if (success && targetPeer != null && uri != null) {
            val overrides = if (file != null) mapOf(uri to file.absolutePath) else emptyMap()
            viewModel.sendUris(targetPeer, listOf(uri), overrides)
        }
        pendingCameraUri = null
        pendingCameraFile = null
    }

    val cameraPermissionLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestPermission(),
    ) { granted ->
        if (granted) {
            val (uri, file) = FileHelper.createCameraTempUri(context)
            pendingCameraUri = uri
            pendingCameraFile = file
            takePictureLauncher.launch(uri)
        } else {
            Toast.makeText(context, "需要相机权限才能拍照发送图片", Toast.LENGTH_SHORT).show()
        }
    }

    Scaffold(
        containerColor = MaterialTheme.colorScheme.background,
        contentWindowInsets = WindowInsets(0, 0, 0, 0),
    ) { _ ->
        Box(
            modifier = Modifier.fillMaxSize(),
            contentAlignment = Alignment.TopCenter,
        ) {
            Column(
                modifier = Modifier
                    .widthIn(max = 680.dp)
                    .fillMaxSize()
                    .imePadding(),
            ) {
                Surface(
                    color = MaterialTheme.colorScheme.surface,
                    shadowElevation = 0.dp,
                ) {
                    Column {
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .statusBarsPadding()
                                .padding(horizontal = 4.dp, vertical = 6.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            IconButton(
                                onClick = onBack,
                                modifier = Modifier.testTag("chat_back_button"),
                            ) {
                                Icon(
                                    imageVector = Icons.AutoMirrored.Filled.ArrowBack,
                                    contentDescription = "返回",
                                    tint = MaterialTheme.colorScheme.onSurface,
                                )
                            }

                            Column(
                                modifier = Modifier
                                    .weight(1f)
                                    .padding(start = 4.dp),
                            ) {
                                Text(
                                    text = peer?.nickname ?: "设备 ${NetworkUtils.formatDeviceCode(peerDeviceCode)}",
                                    style = MaterialTheme.typography.titleMedium,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                )
                                Text(
                                    text = if (peer?.isOnline == true) {
                                        "在线 · ${peer?.ipAddress}"
                                    } else {
                                        "离线 · ${peer?.ipAddress ?: "等待心跳"}"
                                    },
                                    style = MaterialTheme.typography.labelSmall,
                                    color = if (peer?.isOnline == true) {
                                        OnlineGreen
                                    } else {
                                        MaterialTheme.colorScheme.onSurfaceVariant
                                    },
                                )
                            }

                            IconButton(onClick = { showPeerInfoDialog = true }) {
                                Icon(
                                    imageVector = Icons.Filled.Menu,
                                    contentDescription = "设备与保存目录详情",
                                    tint = MaterialTheme.colorScheme.onSurface,
                                )
                            }
                        }
                        Box(
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(1.dp)
                                .background(MaterialTheme.colorScheme.outline.copy(alpha = 0.24f)),
                        )
                    }
                }

                LazyColumn(
                    state = listState,
                    modifier = Modifier
                        .weight(1f)
                        .fillMaxWidth()
                        .pointerInput(Unit) {
                            detectTapGestures {
                                focusManager.clearFocus()
                                keyboardController?.hide()
                            }
                        },
                    contentPadding = PaddingValues(horizontal = 12.dp, vertical = 10.dp),
                    verticalArrangement = Arrangement.spacedBy(14.dp),
                ) {
                    itemsIndexed(messages, key = { _, message -> message.messageId }) { index, msg ->
                        Column {
                            val previousTimestamp = messages.getOrNull(index - 1)?.timestamp
                            if (previousTimestamp == null || msg.timestamp - previousTimestamp >= 5 * 60 * 1000L) {
                                ChatTimeHeader(timestamp = msg.timestamp)
                            }
                            MessageRow(
                                message = msg,
                                peer = peer,
                                ownNickname = profile.nickname,
                                onImageClick = { model -> previewImageModel = model },
                                onVideoClick = { model -> previewVideoModel = model },
                                onFileClick = { fileMsg ->
                                    if (fileMsg.localPath.isNotBlank() &&
                                        fileMsg.transferStatus == TransferStatus.COMPLETED.name
                                    ) {
                                        val opened = FileHelper.openLocalFile(
                                            context = context,
                                            filePath = fileMsg.localPath,
                                            mimeType = fileMsg.mimeType,
                                        )
                                        if (!opened) {
                                            Toast.makeText(
                                                context,
                                                "文件已保存在下载目录：${fileMsg.localPath}",
                                                Toast.LENGTH_LONG,
                                            ).show()
                                        }
                                    }
                                },
                            )
                        }
                    }
                }

                Surface(
                    color = MaterialTheme.colorScheme.surface,
                    shadowElevation = 0.dp,
                ) {
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .navigationBarsPadding(),
                    ) {
                        Box(
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(1.dp)
                                .background(MaterialTheme.colorScheme.outline.copy(alpha = 0.24f)),
                        )
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(horizontal = 12.dp, vertical = 8.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            CompactTextField(
                                value = inputText,
                                onValueChange = { inputText = it },
                                placeholder = "输入消息…",
                                modifier = Modifier
                                    .weight(1f)
                                    .testTag("chat_message_input"),
                            )

                            Spacer(Modifier.width(10.dp))

                            val canSend = inputText.isNotBlank() && peer != null
                            Button(
                                onClick = {
                                    val target = peer ?: return@Button
                                    val content = inputText
                                    inputText = ""
                                    viewModel.sendText(target, content)
                                },
                                enabled = canSend,
                                shape = HigShapes.control,
                                contentPadding = PaddingValues(0.dp),
                                colors = ButtonDefaults.buttonColors(
                                    containerColor = EnterpriseBlue,
                                    disabledContainerColor = MaterialTheme.colorScheme.surfaceVariant,
                                ),
                                modifier = Modifier
                                    .width(64.dp)
                                    .height(40.dp)
                                    .testTag("send_text_button"),
                            ) {
                                Text(
                                    text = "发送",
                                    style = MaterialTheme.typography.labelLarge,
                                    fontWeight = FontWeight.Medium,
                                )
                            }
                        }

                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(horizontal = 20.dp, vertical = 4.dp),
                            horizontalArrangement = Arrangement.SpaceEvenly,
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            AttachOptionButton(
                                icon = Icons.Filled.PhotoLibrary,
                                label = "相册",
                                testTag = "pick_photos_button",
                                onClick = {
                                    photoPickerLauncher.launch(
                                        PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageAndVideo),
                                    )
                                },
                            )
                            AttachOptionButton(
                                icon = Icons.Filled.CameraAlt,
                                label = "拍照",
                                testTag = "take_photo_button",
                                onClick = {
                                    val hasPermission = ContextCompat.checkSelfPermission(
                                        context,
                                        Manifest.permission.CAMERA,
                                    ) == PackageManager.PERMISSION_GRANTED
                                    if (hasPermission) {
                                        val (uri, file) = FileHelper.createCameraTempUri(context)
                                        pendingCameraUri = uri
                                        pendingCameraFile = file
                                        takePictureLauncher.launch(uri)
                                    } else {
                                        cameraPermissionLauncher.launch(Manifest.permission.CAMERA)
                                    }
                                },
                            )
                            AttachOptionButton(
                                icon = Icons.AutoMirrored.Filled.InsertDriveFile,
                                label = "文件",
                                testTag = "pick_files_button",
                                onClick = {
                                    filePickerLauncher.launch(arrayOf("*/*"))
                                },
                            )
                        }
                    }
                }
            }
        }
    }

    if (showPeerInfoDialog) {
        val downloadsDir = FileHelper.getAppDownloadsDir(context).absolutePath
        HigAlertDialog(
            title = peer?.nickname ?: "设备信息",
            onDismiss = { showPeerInfoDialog = false },
            confirmText = "关闭",
            dismissText = null,
            onConfirm = { showPeerInfoDialog = false },
            content = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("设备码：${NetworkUtils.formatDeviceCode(peer?.deviceCode ?: peerDeviceCode)}", style = MaterialTheme.typography.bodyMedium)
                    Text("IP 地址：${peer?.ipAddress ?: "未知"}:${peer?.httpPort ?: 18888}", style = MaterialTheme.typography.bodyMedium)
                    Text("平台：${peer?.platform ?: "unknown"}", style = MaterialTheme.typography.bodyMedium)
                    Text(
                        text = "接收文件保存目录：\n$downloadsDir",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            },
        )
    }

    previewImageModel?.let { model ->
        Dialog(
            onDismissRequest = { previewImageModel = null },
            properties = DialogProperties(usePlatformDefaultWidth = false),
        ) {
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .background(Color.Black.copy(alpha = 0.94f))
                    .clickable { previewImageModel = null },
                contentAlignment = Alignment.Center,
            ) {
                AsyncImage(
                    model = model,
                    contentDescription = "图片大图预览",
                    modifier = Modifier.fillMaxSize(),
                    contentScale = ContentScale.Fit,
                )
                PreviewCloseButton(
                    onClick = { previewImageModel = null },
                    modifier = Modifier.align(Alignment.TopEnd),
                )
            }
        }
    }

    previewVideoModel?.let { model ->
        VideoPreviewDialog(
            model = model,
            onDismiss = { previewVideoModel = null },
        )
    }
}

@Composable
private fun ChatTimeHeader(timestamp: Long) {
    val timeFormat = remember { SimpleDateFormat("HH:mm", Locale.getDefault()) }
    Text(
        text = timeFormat.format(Date(timestamp)),
        style = MaterialTheme.typography.labelSmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = Modifier
            .fillMaxWidth()
            .padding(vertical = 6.dp),
        textAlign = TextAlign.Center,
    )
}

@Composable
private fun PreviewCloseButton(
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
        Icon(Icons.Filled.Close, contentDescription = "关闭预览", tint = Color.White)
    }
}

@Composable
private fun VideoPreviewDialog(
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

@Composable
private fun AttachOptionButton(
    icon: ImageVector,
    label: String,
    testTag: String,
    onClick: () -> Unit,
) {
    Column(
        horizontalAlignment = Alignment.CenterHorizontally,
        modifier = Modifier
            .clip(HigShapes.control)
            .clickable(onClick = onClick)
            .padding(horizontal = 24.dp, vertical = 6.dp)
            .testTag(testTag),
    ) {
        Icon(
            imageVector = icon,
            contentDescription = label,
            tint = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.size(26.dp),
        )
        Spacer(Modifier.height(2.dp))
        Text(
            text = label,
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}

@Composable
private fun MessageRow(
    message: MessageEntity,
    peer: PeerEntity?,
    ownNickname: String,
    onImageClick: (Any) -> Unit,
    onVideoClick: (Any) -> Unit,
    onFileClick: (MessageEntity) -> Unit,
) {
    val isOutgoing = message.direction == MessageDirection.OUTGOING.name
    val peerNickname = peer?.nickname?.takeIf { it.isNotBlank() } ?: "设备"

    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = if (isOutgoing) Arrangement.End else Arrangement.Start,
        verticalAlignment = Alignment.Top,
    ) {
        if (!isOutgoing) {
            QqAvatar(
                nickname = peerNickname,
                platform = peer?.platform ?: "android",
                isOnline = peer?.isOnline == true,
                size = 40.dp,
                showStatusDot = false,
            )
            Spacer(Modifier.width(8.dp))
        }

        Column(
            horizontalAlignment = if (isOutgoing) Alignment.End else Alignment.Start,
            modifier = Modifier.widthIn(max = 288.dp),
        ) {
            Text(
                text = if (isOutgoing) ownNickname.ifBlank { "我" } else peerNickname,
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.padding(horizontal = 4.dp),
            )
            Spacer(Modifier.height(4.dp))

            val isVideo = message.messageType == MessageType.VIDEO.name ||
                FileHelper.isVideoMimeOrExt(message.mimeType, message.fileName)
            val isImage = message.messageType == MessageType.IMAGE.name ||
                FileHelper.isImageMimeOrExt(message.mimeType, message.fileName)
            when {
                message.messageType == MessageType.TEXT.name -> {
                    TextBubble(message = message, isOutgoing = isOutgoing)
                }
                isVideo -> {
                    VideoBubble(
                        message = message,
                        isOutgoing = isOutgoing,
                        onClick = onVideoClick,
                    )
                }
                isImage -> {
                    ImageBubble(
                        message = message,
                        isOutgoing = isOutgoing,
                        onClick = onImageClick,
                    )
                }
                else -> {
                    FileBubble(
                        message = message,
                        isOutgoing = isOutgoing,
                        onClick = { onFileClick(message) },
                    )
                }
            }

            if (isOutgoing && message.messageType == MessageType.TEXT.name &&
                (message.transferStatus == TransferStatus.SENDING.name || message.transferStatus == TransferStatus.FAILED.name)
            ) {
                Text(
                    text = if (message.transferStatus == TransferStatus.FAILED.name) "发送失败" else "发送中",
                    style = MaterialTheme.typography.labelSmall,
                    color = if (message.transferStatus == TransferStatus.FAILED.name) {
                        DangerRed
                    } else {
                        MaterialTheme.colorScheme.onSurfaceVariant
                    },
                    modifier = Modifier.padding(top = 4.dp, end = 4.dp),
                )
            }
        }

        if (isOutgoing) {
            Spacer(Modifier.width(8.dp))
            QqAvatar(
                nickname = ownNickname.ifBlank { "我" },
                platform = "android",
                isOnline = true,
                size = 40.dp,
                showStatusDot = false,
            )
        }
    }
}

@Composable
private fun TextBubble(
    message: MessageEntity,
    isOutgoing: Boolean,
) {
    val shape = if (isOutgoing) {
        RoundedCornerShape(topStart = 16.dp, topEnd = 5.dp, bottomStart = 16.dp, bottomEnd = 16.dp)
    } else {
        RoundedCornerShape(topStart = 5.dp, topEnd = 16.dp, bottomStart = 16.dp, bottomEnd = 16.dp)
    }
    Surface(
        shape = shape,
        color = if (isOutgoing) EnterpriseBlue else MaterialTheme.colorScheme.surface,
        shadowElevation = 0.dp,
    ) {
        Text(
            text = message.textContent,
            style = MaterialTheme.typography.bodyLarge,
            color = if (isOutgoing) Color.White else MaterialTheme.colorScheme.onSurface,
            modifier = Modifier.padding(horizontal = 14.dp, vertical = 10.dp),
        )
    }
}

private fun messageLocalModel(message: MessageEntity): Any? {
    return when {
        message.localPath.startsWith("content://") -> Uri.parse(message.localPath)
        message.localPath.isNotBlank() && File(message.localPath).exists() -> File(message.localPath)
        else -> null
    }
}

private fun canPreviewMedia(message: MessageEntity, isOutgoing: Boolean, model: Any?): Boolean {
    return model != null && (isOutgoing || message.transferStatus == TransferStatus.COMPLETED.name)
}

@Composable
private fun ImageBubble(
    message: MessageEntity,
    isOutgoing: Boolean,
    onClick: (Any) -> Unit,
) {
    val model: Any? = remember(message.localPath) { messageLocalModel(message) }
    val canPreview = canPreviewMedia(message, isOutgoing, model)
    val inProgress = message.transferStatus == TransferStatus.SENDING.name ||
        message.transferStatus == TransferStatus.RECEIVING.name
    val progress = if (message.fileSizeBytes > 0L) {
        (message.bytesTransferred.toFloat() / message.fileSizeBytes.toFloat()).coerceIn(0f, 1f)
    } else 0f

    Surface(
        shape = HigShapes.card,
        color = MaterialTheme.colorScheme.surface,
        shadowElevation = 0.dp,
        modifier = Modifier
            .clip(HigShapes.card)
            .border(1.dp, MaterialTheme.colorScheme.outline.copy(alpha = 0.16f), HigShapes.card)
            .clickable(enabled = canPreview) { model?.let(onClick) },
    ) {
        Column(modifier = Modifier.width(224.dp)) {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(168.dp)
                    .background(MaterialTheme.colorScheme.surfaceVariant),
                contentAlignment = Alignment.Center,
            ) {
                if (canPreview) {
                    AsyncImage(
                        model = model,
                        contentDescription = message.fileName,
                        modifier = Modifier.fillMaxSize(),
                        contentScale = ContentScale.Crop,
                    )
                } else {
                    Icon(
                        imageVector = Icons.Filled.PhotoLibrary,
                        contentDescription = null,
                        tint = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.size(36.dp),
                    )
                }

                Surface(
                    color = Color.Black.copy(alpha = 0.58f),
                    shape = HigShapes.control,
                    modifier = Modifier
                        .align(Alignment.BottomEnd)
                        .padding(8.dp),
                ) {
                    Text(
                        text = FileHelper.formatFileSize(message.fileSizeBytes),
                        style = MaterialTheme.typography.labelSmall,
                        color = Color.White,
                        modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
                    )
                }
            }

            Column(
                modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                TransferStatusRow(
                    message = message,
                    isOutgoing = isOutgoing,
                    completedIncomingText = "点击预览",
                )
                if (inProgress) {
                    LinearProgressIndicator(
                        progress = { progress },
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(4.dp)
                            .clip(HigShapes.control),
                    )
                }
            }
        }
    }
}

@Composable
private fun VideoBubble(
    message: MessageEntity,
    isOutgoing: Boolean,
    onClick: (Any) -> Unit,
) {
    val context = LocalContext.current
    val model: Any? = remember(message.localPath) { messageLocalModel(message) }
    val canPreview = canPreviewMedia(message, isOutgoing, model)
    var thumbnail by remember(model) { mutableStateOf<Bitmap?>(null) }
    val inProgress = message.transferStatus == TransferStatus.SENDING.name ||
        message.transferStatus == TransferStatus.RECEIVING.name
    val progress = if (message.fileSizeBytes > 0L) {
        (message.bytesTransferred.toFloat() / message.fileSizeBytes.toFloat()).coerceIn(0f, 1f)
    } else 0f

    LaunchedEffect(model, canPreview) {
        thumbnail = null
        if (!canPreview || model == null) return@LaunchedEffect
        thumbnail = withContext(Dispatchers.IO) {
            val retriever = MediaMetadataRetriever()
            try {
                when (model) {
                    is Uri -> retriever.setDataSource(context, model)
                    is File -> retriever.setDataSource(model.absolutePath)
                }
                retriever.getFrameAtTime(0L, MediaMetadataRetriever.OPTION_CLOSEST_SYNC)
            } catch (_: Exception) {
                null
            } finally {
                retriever.release()
            }
        }
    }

    Surface(
        shape = HigShapes.card,
        color = MaterialTheme.colorScheme.surface,
        shadowElevation = 0.dp,
        modifier = Modifier
            .clip(HigShapes.card)
            .border(1.dp, MaterialTheme.colorScheme.outline.copy(alpha = 0.16f), HigShapes.card)
            .clickable(enabled = canPreview) { model?.let(onClick) }
            .testTag("video_bubble_${message.messageId}"),
    ) {
        Column(modifier = Modifier.width(224.dp)) {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(168.dp)
                    .background(MaterialTheme.colorScheme.surfaceVariant),
                contentAlignment = Alignment.Center,
            ) {
                thumbnail?.let { bitmap ->
                    Image(
                        bitmap = bitmap.asImageBitmap(),
                        contentDescription = message.fileName,
                        modifier = Modifier.fillMaxSize(),
                        contentScale = ContentScale.Crop,
                    )
                }
                if (thumbnail == null) {
                    Icon(
                        imageVector = Icons.Filled.Videocam,
                        contentDescription = null,
                        tint = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.size(40.dp),
                    )
                }
                Box(
                    modifier = Modifier
                        .size(48.dp)
                        .clip(CircleShape)
                        .background(Color.Black.copy(alpha = 0.58f)),
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(
                        imageVector = Icons.Filled.PlayArrow,
                        contentDescription = "播放视频",
                        tint = Color.White,
                        modifier = Modifier.size(32.dp),
                    )
                }
                Surface(
                    color = Color.Black.copy(alpha = 0.58f),
                    shape = HigShapes.control,
                    modifier = Modifier
                        .align(Alignment.BottomEnd)
                        .padding(8.dp),
                ) {
                    Text(
                        text = FileHelper.formatFileSize(message.fileSizeBytes),
                        style = MaterialTheme.typography.labelSmall,
                        color = Color.White,
                        modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
                    )
                }
            }

            Column(
                modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                TransferStatusRow(
                    message = message,
                    isOutgoing = isOutgoing,
                    completedIncomingText = "点击播放",
                )
                if (inProgress) {
                    LinearProgressIndicator(
                        progress = { progress },
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(4.dp)
                            .clip(HigShapes.control),
                    )
                }
            }
        }
    }
}

@Composable
private fun FileBubble(
    message: MessageEntity,
    isOutgoing: Boolean,
    onClick: () -> Unit,
) {
    val inProgress = message.transferStatus == TransferStatus.SENDING.name ||
        message.transferStatus == TransferStatus.RECEIVING.name
    val progress = if (message.fileSizeBytes > 0L) {
        (message.bytesTransferred.toFloat() / message.fileSizeBytes.toFloat()).coerceIn(0f, 1f)
    } else 0f

    Surface(
        shape = HigShapes.card,
        color = MaterialTheme.colorScheme.surface,
        shadowElevation = 0.dp,
        modifier = Modifier
            .width(264.dp)
            .clip(HigShapes.card)
            .border(1.dp, MaterialTheme.colorScheme.outline.copy(alpha = 0.16f), HigShapes.card)
            .clickable(enabled = message.transferStatus == TransferStatus.COMPLETED.name, onClick = onClick)
            .testTag("file_bubble_${message.messageId}"),
    ) {
        Column(
            modifier = Modifier.padding(12.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Box(
                    modifier = Modifier
                        .size(48.dp)
                        .clip(HigShapes.control)
                        .background(MaterialTheme.colorScheme.primary.copy(alpha = 0.10f)),
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(
                        imageVector = if (message.transferStatus == TransferStatus.COMPLETED.name && !isOutgoing) {
                            Icons.Filled.FolderOpen
                        } else {
                            Icons.AutoMirrored.Filled.InsertDriveFile
                        },
                        contentDescription = null,
                        tint = MaterialTheme.colorScheme.primary,
                    )
                }
                Spacer(Modifier.width(10.dp))
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = message.fileName.ifBlank { "未知文件" },
                        style = MaterialTheme.typography.titleMedium,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                    )
                    Spacer(Modifier.height(2.dp))
                    val sizeText = FileHelper.formatFileSize(message.fileSizeBytes)
                    val chunkTag = if (message.chunkCount > 1) " · ${message.chunkCount}片" else ""
                    Text(
                        text = "$sizeText$chunkTag",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }

            if (inProgress) {
                LinearProgressIndicator(
                    progress = { progress },
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(4.dp)
                        .clip(HigShapes.control),
                )
            }

            TransferStatusRow(message = message, isOutgoing = isOutgoing)
        }
    }
}

@Composable
private fun TransferStatusRow(
    message: MessageEntity,
    isOutgoing: Boolean,
    completedIncomingText: String = "点击打开",
) {
    val pct = if (message.fileSizeBytes > 0L) {
        ((message.bytesTransferred * 100L) / message.fileSizeBytes).toInt().coerceIn(0, 100)
    } else 0

    val (statusText, statusColor, icon) = when (message.transferStatus) {
        TransferStatus.SENDING.name -> Triple(
            if (message.chunkCount > 1) {
                "正在发送 · $pct% (${message.completedChunks}/${message.chunkCount}片)"
            } else {
                "正在发送 · $pct%"
            },
            MaterialTheme.colorScheme.primary,
            null,
        )
        TransferStatus.RECEIVING.name -> Triple(
            if (message.chunkCount > 1) {
                "正在接收 · $pct% (${message.completedChunks}/${message.chunkCount}片)"
            } else {
                "正在接收 · $pct%"
            },
            QqCyan,
            null,
        )
        TransferStatus.COMPLETED.name -> Triple(
            if (isOutgoing) "已发送" else completedIncomingText,
            OnlineGreen,
            Icons.Filled.CheckCircle,
        )
        TransferStatus.FAILED.name -> Triple(
            message.errorMessage ?: "传输失败",
            DangerRed,
            Icons.Filled.ErrorOutline,
        )
        else -> Triple("等待中", MaterialTheme.colorScheme.onSurfaceVariant, null)
    }

    Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween,
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier.weight(1f),
        ) {
            if (icon != null) {
                Icon(
                    imageVector = icon,
                    contentDescription = null,
                    tint = statusColor,
                    modifier = Modifier.size(16.dp),
                )
                Spacer(Modifier.width(4.dp))
            }
            Text(
                text = statusText,
                style = MaterialTheme.typography.labelSmall.copy(fontFamily = MonoFamily),
                color = statusColor,
                fontWeight = FontWeight.Medium,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }

        if (message.transferStatus == TransferStatus.SENDING.name ||
            message.transferStatus == TransferStatus.RECEIVING.name
        ) {
            Text(
                text = "${FileHelper.formatFileSize(message.bytesTransferred)}/${FileHelper.formatFileSize(message.fileSizeBytes)}",
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}
