package com.example.ui.screens

import android.Manifest
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.os.Build
import android.widget.MediaController
import android.widget.Toast
import android.widget.VideoView
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.rememberTransformableState
import androidx.compose.foundation.gestures.transformable
import androidx.compose.foundation.interaction.MutableInteractionSource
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
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.Backspace
import androidx.compose.material.icons.automirrored.outlined.InsertDriveFile
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.ErrorOutline
import androidx.compose.material.icons.filled.PauseCircleFilled
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.outlined.AddCircleOutline
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Download
import androidx.compose.material.icons.outlined.EmojiEmotions
import androidx.compose.material.icons.outlined.Folder
import androidx.compose.material.icons.outlined.Keyboard
import androidx.compose.material.icons.outlined.KeyboardArrowDown
import androidx.compose.material.icons.outlined.PhotoCamera
import androidx.compose.material.icons.outlined.PhotoLibrary
import androidx.compose.material.icons.outlined.Videocam
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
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
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.pointer.PointerEventType
import androidx.compose.ui.input.pointer.isSecondaryPressed
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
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
import com.example.ui.components.AlbumPickerDialog
import com.example.ui.components.FileKind
import com.example.ui.components.QqAvatar
import com.example.ui.components.fileKindColor
import com.example.ui.components.fileKindIcon
import com.example.ui.components.fileKindOf
import com.example.ui.components.hig.HigButton
import com.example.ui.components.hig.HigButtonSize
import com.example.ui.components.hig.HigButtonVariant
import com.example.ui.components.hig.HigIconButton
import com.example.ui.components.hig.HigToolbar
import com.example.ui.theme.DangerRed
import com.example.ui.theme.HigAccentLight
import com.example.ui.theme.HigOnlineGreen as OnlineGreen
import com.example.ui.theme.HigShapes
import com.example.ui.theme.WarningAmber
import com.example.util.ApkInstallResult
import com.example.util.FileHelper
import java.io.File
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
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
    var showAttachmentPanel by rememberSaveable { mutableStateOf(false) }
    var showEmojiPanel by rememberSaveable { mutableStateOf(false) }
    var showAlbumPicker by rememberSaveable { mutableStateOf(false) }
    var previewImage by remember { mutableStateOf<Pair<Any, MessageEntity>?>(null) }
    var previewVideoModel by remember { mutableStateOf<Any?>(null) }
    var pendingCameraUri by remember { mutableStateOf<Uri?>(null) }
    var pendingCameraFile by remember { mutableStateOf<File?>(null) }
    var openedFileGroup by remember { mutableStateOf<List<MessageEntity>?>(null) }
    var pendingSaveMessage by remember { mutableStateOf<MessageEntity?>(null) }
    val scope = rememberCoroutineScope()

    val displayItems = remember(messages) { buildChatDisplayItems(messages) }

    val listState = rememberLazyListState()
    val inputFocusRequester = remember { FocusRequester() }

    DisposableEffect(peerDeviceCode) {
        viewModel.setActiveChatPeer(peerDeviceCode)
        onDispose {
            viewModel.setActiveChatPeer(null)
        }
    }

    LaunchedEffect(displayItems.size) {
        if (displayItems.isNotEmpty()) {
            listState.animateScrollToItem(displayItems.size - 1)
        }
    }

    val showScrollToLatest by remember {
        derivedStateOf {
            val lastVisible = listState.layoutInfo.visibleItemsInfo.lastOrNull()?.index ?: -1
            val total = listState.layoutInfo.totalItemsCount
            total > 0 && lastVisible < total - 2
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

    val saveImageToGallery: (MessageEntity) -> Unit = { message ->
        scope.launch {
            val saved = withContext(Dispatchers.IO) {
                FileHelper.saveImageToGallery(context, message.localPath, message.fileName)
            }
            Toast.makeText(
                context,
                if (saved) "已保存到相册" else "保存失败，请稍后重试",
                Toast.LENGTH_SHORT,
            ).show()
        }
    }

    val writeStoragePermissionLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestPermission(),
    ) { granted ->
        val message = pendingSaveMessage
        pendingSaveMessage = null
        if (granted && message != null) {
            saveImageToGallery(message)
        } else if (!granted) {
            Toast.makeText(context, "需要存储权限才能保存图片", Toast.LENGTH_SHORT).show()
        }
    }

    val requestSaveImage: (MessageEntity) -> Unit = { message ->
        val needPermission = Build.VERSION.SDK_INT <= Build.VERSION_CODES.P &&
            ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.WRITE_EXTERNAL_STORAGE,
            ) != PackageManager.PERMISSION_GRANTED
        if (needPermission) {
            pendingSaveMessage = message
            writeStoragePermissionLauncher.launch(Manifest.permission.WRITE_EXTERNAL_STORAGE)
        } else {
            saveImageToGallery(message)
        }
    }

    val sendCurrentText = {
        val target = peer
        if (target != null && inputText.isNotBlank()) {
            val content = inputText
            inputText = ""
            viewModel.sendText(target, content)
        }
    }

    val openFile = { fileMsg: MessageEntity ->
        if (fileMsg.localPath.isNotBlank() &&
            fileMsg.transferStatus == TransferStatus.COMPLETED.name
        ) {
            if (FileHelper.isApk(fileMsg.mimeType, fileMsg.fileName)) {
                when (FileHelper.installApk(context, fileMsg.localPath)) {
                    ApkInstallResult.STARTED -> Unit
                    ApkInstallResult.NEED_PERMISSION -> Toast.makeText(
                        context,
                        "请允许安装未知应用后重新点击安装",
                        Toast.LENGTH_LONG,
                    ).show()
                    ApkInstallResult.FAILED -> Toast.makeText(
                        context,
                        "安装包不可用：${fileMsg.localPath}",
                        Toast.LENGTH_LONG,
                    ).show()
                }
            } else {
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
                HigToolbar(
                    title = peer?.nickname ?: "设备 ${NetworkUtils.formatDeviceCode(peerDeviceCode)}",
                    subtitle = peer?.let { "${it.ipAddress}:${it.httpPort}" },
                    onBack = onBack,
                    backButtonModifier = Modifier.testTag("chat_back_button"),
                )

                Box(
                    modifier = Modifier
                        .weight(1f)
                        .fillMaxWidth(),
                ) {
                LazyColumn(
                    state = listState,
                    modifier = Modifier
                        .fillMaxSize()
                        .pointerInput(Unit) {
                            detectTapGestures {
                                showAttachmentPanel = false
                                showEmojiPanel = false
                                focusManager.clearFocus()
                                keyboardController?.hide()
                            }
                        },
                    contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    itemsIndexed(displayItems, key = { _, item -> item.key }) { index, item ->
                        Column {
                            val previousTimestamp = displayItems.getOrNull(index - 1)?.lastTimestamp
                            if (previousTimestamp == null ||
                                item.timestamp - previousTimestamp >= 5 * 60 * 1000L
                            ) {
                                ChatTimeHeader(timestamp = item.timestamp)
                            }
                            when (item) {
                                is ChatDisplayItem.Single -> MessageRow(
                                    message = item.message,
                                    peer = peer,
                                    ownNickname = profile.nickname,
                                    onImageClick = { model -> previewImage = model to item.message },
                                    onVideoClick = { model -> previewVideoModel = model },
                                    onFileClick = openFile,
                                    onRecallMessage = { message ->
                                        viewModel.deleteMessage(message)
                                        Toast.makeText(context, "已撤回", Toast.LENGTH_SHORT).show()
                                    },
                                    onDeleteMessage = { message ->
                                        viewModel.deleteMessage(message)
                                        Toast.makeText(context, "已删除", Toast.LENGTH_SHORT).show()
                                    },
                                    onToggleImportant = { message ->
                                        viewModel.toggleMessageImportant(message)
                                    },
                                )

                                is ChatDisplayItem.Files -> FileGroupRow(
                                    messages = item.messages,
                                    peer = peer,
                                    peerNickname = peer?.nickname?.takeIf { it.isNotBlank() } ?: "设备",
                                    onClick = { openedFileGroup = item.messages },
                                )
                            }
                        }
                    }
                }

                if (showScrollToLatest) {
                    Surface(
                        onClick = {
                            scope.launch {
                                if (displayItems.isNotEmpty()) {
                                    listState.animateScrollToItem(displayItems.size - 1)
                                }
                            }
                        },
                        shape = CircleShape,
                        color = MaterialTheme.colorScheme.surface,
                        border = androidx.compose.foundation.BorderStroke(
                            1.dp,
                            MaterialTheme.colorScheme.outline,
                        ),
                        shadowElevation = 2.dp,
                        modifier = Modifier
                            .align(Alignment.BottomEnd)
                            .padding(end = 16.dp, bottom = 12.dp)
                            .testTag("scroll_to_latest_button"),
                    ) {
                        Icon(
                            imageVector = Icons.Outlined.KeyboardArrowDown,
                            contentDescription = "回到最新消息",
                            tint = MaterialTheme.colorScheme.primary,
                            modifier = Modifier
                                .padding(10.dp)
                                .size(22.dp),
                        )
                    }
                }
                }

                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(MaterialTheme.colorScheme.surface)
                        .navigationBarsPadding(),
                ) {
                    HorizontalDivider(thickness = 0.5.dp, color = MaterialTheme.colorScheme.outline)
                    val canSend = inputText.isNotBlank() && peer != null
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(60.dp)
                            .padding(horizontal = 8.dp, vertical = 8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        HigIconButton(
                            icon = if (showEmojiPanel) {
                                Icons.Outlined.Keyboard
                            } else {
                                Icons.Outlined.EmojiEmotions
                            },
                            contentDescription = if (showEmojiPanel) "键盘" else "表情",
                            onClick = {
                                if (showEmojiPanel) {
                                    showEmojiPanel = false
                                    inputFocusRequester.requestFocus()
                                    keyboardController?.show()
                                } else {
                                    showEmojiPanel = true
                                    showAttachmentPanel = false
                                    focusManager.clearFocus()
                                    keyboardController?.hide()
                                }
                            },
                            containerSize = 36.dp,
                            iconSize = 22.dp,
                            tint = MaterialTheme.colorScheme.onSurfaceVariant,
                            modifier = Modifier.testTag("emoji_toggle_button"),
                        )

                        BasicTextField(
                            value = inputText,
                            onValueChange = {
                                inputText = it
                                if (it.isNotEmpty()) showAttachmentPanel = false
                            },
                            singleLine = true,
                            textStyle = MaterialTheme.typography.bodyLarge,
                            cursorBrush = SolidColor(MaterialTheme.colorScheme.primary),
                            modifier = Modifier
                                .weight(1f)
                                .focusRequester(inputFocusRequester)
                                .onFocusChanged {
                                    if (it.isFocused) showEmojiPanel = false
                                }
                                .height(40.dp)
                                .clip(HigShapes.small)
                                .background(MaterialTheme.colorScheme.surfaceVariant)
                                .border(1.dp, MaterialTheme.colorScheme.outline, HigShapes.small)
                                .padding(horizontal = 12.dp)
                                .testTag("chat_message_input"),
                            decorationBox = { innerTextField ->
                                Box(
                                    modifier = Modifier.fillMaxSize(),
                                    contentAlignment = Alignment.CenterStart,
                                ) {
                                    if (inputText.isEmpty()) {
                                        Text(
                                            text = "发消息",
                                            style = MaterialTheme.typography.bodyLarge,
                                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                                        )
                                    }
                                    innerTextField()
                                }
                            },
                        )

                        Spacer(Modifier.width(8.dp))

                        if (canSend) {
                            HigButton(
                                text = "发送",
                                onClick = sendCurrentText,
                                variant = HigButtonVariant.Primary,
                                size = HigButtonSize.Sm,
                                modifier = Modifier.testTag("send_text_button"),
                            )
                        } else {
                            HigIconButton(
                                icon = Icons.Outlined.AddCircleOutline,
                                contentDescription = "更多功能",
                                onClick = {
                                    showAttachmentPanel = !showAttachmentPanel
                                    if (showAttachmentPanel) {
                                        showEmojiPanel = false
                                        focusManager.clearFocus()
                                        keyboardController?.hide()
                                    }
                                },
                                containerSize = 36.dp,
                                iconSize = 24.dp,
                                tint = MaterialTheme.colorScheme.onSurfaceVariant,
                                modifier = Modifier.testTag("chat_more_button"),
                            )
                        }
                    }

                    if (showEmojiPanel) {
                        HorizontalDivider(thickness = 0.5.dp, color = MaterialTheme.colorScheme.outline)
                        EmojiPanel(
                            onEmoji = { inputText += it },
                            onDelete = {
                                if (inputText.isNotEmpty()) {
                                    inputText = inputText.substring(
                                        0,
                                        inputText.offsetByCodePoints(inputText.length, -1),
                                    )
                                }
                            },
                        )
                    }

                    if (showAttachmentPanel) {
                        HorizontalDivider(thickness = 0.5.dp, color = MaterialTheme.colorScheme.outline)
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(horizontal = 20.dp, vertical = 18.dp),
                            horizontalArrangement = Arrangement.spacedBy(16.dp),
                            verticalAlignment = Alignment.Top,
                        ) {
                            AttachOptionButton(
                                icon = Icons.Outlined.PhotoLibrary,
                                label = "相册",
                                testTag = "pick_photos_button",
                                onClick = {
                                    showAttachmentPanel = false
                                    showAlbumPicker = true
                                },
                            )
                            AttachOptionButton(
                                icon = Icons.Outlined.PhotoCamera,
                                label = "拍照",
                                testTag = "take_photo_button",
                                onClick = {
                                    showAttachmentPanel = false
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
                                icon = Icons.AutoMirrored.Outlined.InsertDriveFile,
                                label = "文件",
                                testTag = "pick_files_button",
                                onClick = {
                                    showAttachmentPanel = false
                                    filePickerLauncher.launch(arrayOf("*/*"))
                                },
                            )
                        }
                    }
                }
            }
        }
    }

    if (showAlbumPicker) {
        AlbumPickerDialog(
            onDismiss = { showAlbumPicker = false },
            onSend = { uris ->
                showAlbumPicker = false
                peer?.let { target -> viewModel.sendUris(target, uris) }
            },
        )
    }

    openedFileGroup?.let { files ->
        FileGroupDialog(
            files = files,
            onDismiss = { openedFileGroup = null },
            onFileClick = openFile,
            onToggleImportant = { message ->
                viewModel.toggleMessageImportant(message)
                openedFileGroup = openedFileGroup?.map {
                    if (it.messageId == message.messageId) {
                        it.copy(isImportant = !it.isImportant)
                    } else {
                        it
                    }
                }
            },
            onDelete = { message ->
                viewModel.deleteMessage(message)
                openedFileGroup = openedFileGroup?.filterNot { it.messageId == message.messageId }
                Toast.makeText(context, "已删除", Toast.LENGTH_SHORT).show()
            },
        )
    }

    previewImage?.let { (model, message) ->
        ImagePreviewDialog(
            model = model,
            onSave = { requestSaveImage(message) },
            onDismiss = { previewImage = null },
        )
    }

    previewVideoModel?.let { model ->
        VideoPreviewDialog(
            model = model,
            onDismiss = { previewVideoModel = null },
        )
    }
}

@Composable
private fun messageBubbleColor(isOutgoing: Boolean, isImportant: Boolean): Color =
    if (isImportant) {
        WarningAmber.copy(alpha = 0.16f)
    } else if (isOutgoing) {
        MaterialTheme.colorScheme.primary
    } else {
        MaterialTheme.colorScheme.surface
    }

@Composable
private fun messageTextColor(isOutgoing: Boolean, isImportant: Boolean): Color =
    if (isImportant) {
        MaterialTheme.colorScheme.onSurface
    } else if (isOutgoing) {
        MaterialTheme.colorScheme.onPrimary
    } else {
        MaterialTheme.colorScheme.onSurface
    }

@Composable
private fun ChatTimeHeader(timestamp: Long) {
    val now = Calendar.getInstance()
    val value = Calendar.getInstance().apply { timeInMillis = timestamp }
    val time = SimpleDateFormat("HH:mm", Locale.getDefault()).format(Date(timestamp))
    val text = when {
        now.get(Calendar.YEAR) == value.get(Calendar.YEAR) &&
            now.get(Calendar.DAY_OF_YEAR) == value.get(Calendar.DAY_OF_YEAR) -> time
        (now.clone() as Calendar).apply { add(Calendar.DAY_OF_YEAR, -1) }.let { yesterday ->
            yesterday.get(Calendar.YEAR) == value.get(Calendar.YEAR) &&
                yesterday.get(Calendar.DAY_OF_YEAR) == value.get(Calendar.DAY_OF_YEAR)
        } -> "昨天 $time"
        else -> SimpleDateFormat("M月d日 HH:mm", Locale.getDefault()).format(Date(timestamp))
    }
    Text(
        text = text,
        style = MaterialTheme.typography.labelSmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = Modifier
            .fillMaxWidth()
            .padding(vertical = 8.dp),
        textAlign = TextAlign.Center,
    )
}

@Composable
private fun ImagePreviewDialog(
    model: Any,
    onSave: () -> Unit,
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
                .background(Color.Black.copy(alpha = 0.94f))
                .clickable { onDismiss() },
            contentAlignment = Alignment.Center,
        ) {
            ZoomableImage(
                model = model,
                modifier = Modifier
                    .fillMaxSize()
                    .safeDrawingPadding()
                    .padding(8.dp),
            )
            Row(
                modifier = Modifier
                    .align(Alignment.TopEnd)
                    .statusBarsPadding()
                    .padding(16.dp),
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                IconButton(
                    onClick = onSave,
                    modifier = Modifier
                        .clip(CircleShape)
                        .background(Color.Black.copy(alpha = 0.5f))
                        .testTag("save_image_to_gallery"),
                ) {
                    Icon(
                        imageVector = Icons.Outlined.Download,
                        contentDescription = "保存到相册",
                        tint = Color.White,
                    )
                }
                IconButton(
                    onClick = onDismiss,
                    modifier = Modifier
                        .clip(CircleShape)
                        .background(Color.Black.copy(alpha = 0.5f)),
                ) {
                    Icon(Icons.Outlined.Close, contentDescription = "关闭预览", tint = Color.White)
                }
            }
        }
    }
}

@Composable
private fun ZoomableImage(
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
        Icon(Icons.Outlined.Close, contentDescription = "关闭预览", tint = Color.White)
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

private val ChatEmojis = listOf(
    "😀", "😃", "😄", "😁", "😆", "😅", "🤣", "😂",
    "🙂", "🙃", "😉", "😊", "😇", "🥰", "😍", "🤩",
    "😘", "😗", "😚", "😙", "😋", "😛", "😜", "😝",
    "🤗", "🤭", "🤫", "🤔", "😐", "😑", "😶", "😏",
    "😒", "🙄", "😬", "😌", "😔", "😪", "🤤", "😴",
    "😷", "🤒", "🤕", "🤢", "🤮", "🥵", "🥶", "😵",
    "🤯", "🤠", "🥳", "😎", "🤓", "😕", "😟", "🙁",
    "😮", "😯", "😲", "😳", "🥺", "😦", "😧", "😨",
    "😰", "😥", "😢", "😭", "😱", "😖", "😣", "😞",
    "😓", "😩", "😫", "😤", "😡", "😠", "🤬", "😈",
    "👻", "💀", "👍", "👎", "👌", "✌️", "🙏", "👏",
    "💪", "🤝", "❤️", "💔", "🎉", "🔥", "⭐", "✅",
)

@Composable
private fun EmojiPanel(
    onEmoji: (String) -> Unit,
    onDelete: () -> Unit,
) {
    LazyVerticalGrid(
        columns = GridCells.Fixed(8),
        modifier = Modifier
            .fillMaxWidth()
            .height(232.dp)
            .background(MaterialTheme.colorScheme.surface)
            .padding(horizontal = 8.dp, vertical = 8.dp)
            .testTag("emoji_panel"),
        horizontalArrangement = Arrangement.spacedBy(2.dp),
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        items(ChatEmojis.size) { index ->
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(40.dp)
                    .clip(HigShapes.small)
                    .clickable { onEmoji(ChatEmojis[index]) },
                contentAlignment = Alignment.Center,
            ) {
                Text(text = ChatEmojis[index], fontSize = 24.sp)
            }
        }
        item {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(40.dp)
                    .clip(HigShapes.small)
                    .clickable(onClick = onDelete)
                    .testTag("emoji_delete_button"),
                contentAlignment = Alignment.Center,
            ) {
                Icon(
                    imageVector = Icons.AutoMirrored.Outlined.Backspace,
                    contentDescription = "删除",
                    tint = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.size(20.dp),
                )
            }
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
            .clip(HigShapes.medium)
            .clickable(onClick = onClick)
            .testTag(testTag),
    ) {
        Box(
            modifier = Modifier
                .size(56.dp)
                .clip(HigShapes.large)
                .background(MaterialTheme.colorScheme.surfaceVariant)
                .border(1.dp, MaterialTheme.colorScheme.outline, HigShapes.large),
            contentAlignment = Alignment.Center,
        ) {
            Icon(
                imageVector = icon,
                contentDescription = label,
                tint = MaterialTheme.colorScheme.onSurface,
                modifier = Modifier.size(24.dp),
            )
        }
        Spacer(Modifier.height(8.dp))
        Text(
            text = label,
            style = MaterialTheme.typography.labelMedium,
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
    onRecallMessage: (MessageEntity) -> Unit,
    onDeleteMessage: (MessageEntity) -> Unit,
    onToggleImportant: (MessageEntity) -> Unit,
) {
    val isOutgoing = message.direction == MessageDirection.OUTGOING.name
    val peerNickname = peer?.nickname?.takeIf { it.isNotBlank() } ?: "设备"
    val avatarSize = 36.dp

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
                size = avatarSize,
                showStatusDot = false,
            )
            Spacer(Modifier.width(8.dp))
        }

        Column(
            horizontalAlignment = if (isOutgoing) Alignment.End else Alignment.Start,
            modifier = Modifier.widthIn(max = 300.dp),
        ) {
            if (!isOutgoing) {
                Text(
                    text = peerNickname,
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.padding(start = 2.dp, bottom = 5.dp),
                )
            }
            val isVideo = message.messageType == MessageType.VIDEO.name ||
                FileHelper.isVideoMimeOrExt(message.mimeType, message.fileName)
            val isImage = message.messageType == MessageType.IMAGE.name ||
                FileHelper.isImageMimeOrExt(message.mimeType, message.fileName)
            when {
                message.messageType == MessageType.TEXT.name -> {
                    TextBubble(
                        message = message,
                        isOutgoing = isOutgoing,
                        onRecall = { onRecallMessage(message) },
                        onDelete = { onDeleteMessage(message) },
                        onToggleImportant = { onToggleImportant(message) },
                    )
                }
                isVideo -> {
                    VideoBubble(
                        message = message,
                        isOutgoing = isOutgoing,
                        onClick = onVideoClick,
                        onToggleImportant = { onToggleImportant(message) },
                        onDelete = { onDeleteMessage(message) },
                    )
                }
                isImage -> {
                    ImageBubble(
                        message = message,
                        isOutgoing = isOutgoing,
                        onClick = onImageClick,
                        onToggleImportant = { onToggleImportant(message) },
                        onDelete = { onDeleteMessage(message) },
                    )
                }
                else -> {
                    FileBubble(
                        message = message,
                        isOutgoing = isOutgoing,
                        onClick = { onFileClick(message) },
                        onToggleImportant = { onToggleImportant(message) },
                        onDelete = { onDeleteMessage(message) },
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
                size = avatarSize,
                showStatusDot = false,
            )
        }
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun TextBubble(
    message: MessageEntity,
    isOutgoing: Boolean,
    onRecall: () -> Unit,
    onDelete: () -> Unit,
    onToggleImportant: () -> Unit,
) {
    val context = LocalContext.current
    val uriHandler = LocalUriHandler.current
    val link = remember(message.textContent) { textAsLink(message.textContent) }
    var menuExpanded by remember { mutableStateOf(false) }
    val shape = HigShapes.large
    Box {
        Surface(
            shape = shape,
            color = messageBubbleColor(isOutgoing, message.isImportant),
            shadowElevation = 0.dp,
            border = if (isOutgoing || message.isImportant) {
                null
            } else {
                androidx.compose.foundation.BorderStroke(1.dp, MaterialTheme.colorScheme.outline)
            },
            modifier = Modifier
                .combinedClickable(
                    onClick = {
                        if (link != null) {
                            runCatching { uriHandler.openUri(link) }.onFailure {
                                Toast.makeText(context, "无法打开链接", Toast.LENGTH_SHORT).show()
                            }
                        }
                    },
                    onLongClick = { menuExpanded = true },
                )
                .secondaryClick { menuExpanded = true },
        ) {
            Text(
                text = message.textContent,
                color = messageTextColor(isOutgoing, message.isImportant),
                style = MaterialTheme.typography.bodyLarge,
                modifier = Modifier.padding(horizontal = 14.dp, vertical = 10.dp),
            )
        }
        MessageActionMenu(
            expanded = menuExpanded,
            message = message,
            onDismiss = { menuExpanded = false },
            onToggleImportant = onToggleImportant,
            onDelete = onDelete,
            onRecall = if (isOutgoing) onRecall else null,
        )
    }
}

@Composable
private fun MessageActionMenu(
    expanded: Boolean,
    message: MessageEntity,
    onDismiss: () -> Unit,
    onToggleImportant: () -> Unit,
    onDelete: () -> Unit,
    onRecall: (() -> Unit)? = null,
) {
    val context = LocalContext.current
    val menuTextStyle = MaterialTheme.typography.bodyMedium
    DropdownMenu(
        expanded = expanded,
        onDismissRequest = onDismiss,
        shape = HigShapes.medium,
    ) {
        DropdownMenuItem(
            text = { Text("复制", style = menuTextStyle) },
            onClick = {
                onDismiss()
                copyMessageToClipboard(context, message)
            },
        )
        DropdownMenuItem(
            text = { Text("分享", style = menuTextStyle) },
            onClick = {
                onDismiss()
                shareMessage(context, message)
            },
        )
        DropdownMenuItem(
            text = { Text(if (message.isImportant) "取消重要" else "重要", style = menuTextStyle) },
            onClick = {
                onDismiss()
                onToggleImportant()
            },
        )
        if (onRecall != null) {
            DropdownMenuItem(
                text = { Text("撤回", style = menuTextStyle) },
                onClick = {
                    onDismiss()
                    onRecall()
                },
            )
        }
        DropdownMenuItem(
            text = {
                Text(
                    "删除",
                    style = menuTextStyle,
                    color = MaterialTheme.colorScheme.error,
                )
            },
            onClick = {
                onDismiss()
                onDelete()
            },
        )
    }
}

private fun copyMessageToClipboard(context: Context, message: MessageEntity) {
    val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
    val clip = if (message.messageType == MessageType.TEXT.name) {
        ClipData.newPlainText("消息", message.textContent)
    } else {
        val uri = FileHelper.localFileUri(context, message.localPath)
        if (uri != null) {
            ClipData.newUri(context.contentResolver, message.fileName.ifBlank { "文件" }, uri)
        } else {
            ClipData.newPlainText("文件路径", message.localPath)
        }
    }
    clipboard.setPrimaryClip(clip)
    Toast.makeText(context, "已复制", Toast.LENGTH_SHORT).show()
}

private fun shareMessage(context: Context, message: MessageEntity) {
    val intent = if (message.messageType == MessageType.TEXT.name) {
        Intent(Intent.ACTION_SEND).apply {
            type = "text/plain"
            putExtra(Intent.EXTRA_TEXT, message.textContent)
        }
    } else {
        val uri = FileHelper.localFileUri(context, message.localPath)
        if (uri == null) {
            Toast.makeText(context, "文件不可用，无法分享", Toast.LENGTH_SHORT).show()
            return
        }
        Intent(Intent.ACTION_SEND).apply {
            type = message.mimeType.ifBlank { "*/*" }
            putExtra(Intent.EXTRA_SUBJECT, message.fileName.ifBlank { "文件" })
            putExtra(Intent.EXTRA_STREAM, uri)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
    }
    runCatching {
        context.startActivity(
            Intent.createChooser(intent, "分享").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        )
    }.onFailure {
        Toast.makeText(context, "无法分享", Toast.LENGTH_SHORT).show()
    }
}

private val LinkTextRegex = Regex("""^(?:https?://|www\.)\S+$""", RegexOption.IGNORE_CASE)

private fun Modifier.secondaryClick(onSecondaryClick: () -> Unit): Modifier = pointerInput(Unit) {
    awaitPointerEventScope {
        while (true) {
            val event = awaitPointerEvent()
            if (event.type == PointerEventType.Press && event.buttons.isSecondaryPressed) {
                event.changes.forEach { it.consume() }
                onSecondaryClick()
            }
        }
    }
}

private fun textAsLink(text: String): String? {
    val trimmed = text.trim()
    if (!LinkTextRegex.matches(trimmed)) return null
    return if (trimmed.startsWith("www.", ignoreCase = true)) "https://$trimmed" else trimmed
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

private val ChatImageMaxWidth = 216.dp
private val ChatImageMaxHeight = 280.dp
private val ChatImagePlaceholderSize = DpSize(140.dp, 105.dp)
private val ChatFileCardWidth = 248.dp
private val ChatVideoBubbleWidth = 180.dp
private val ChatVideoBubbleHeight = 140.dp

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun ImageBubble(
    message: MessageEntity,
    isOutgoing: Boolean,
    onClick: (Any) -> Unit,
    onToggleImportant: () -> Unit,
    onDelete: () -> Unit,
) {
    val model: Any? = remember(message.localPath) { messageLocalModel(message) }
    val canPreview = canPreviewMedia(message, isOutgoing, model)
    val inProgress = message.transferStatus == TransferStatus.SENDING.name ||
        message.transferStatus == TransferStatus.RECEIVING.name
    val failed = message.transferStatus == TransferStatus.FAILED.name
    val progress = if (message.fileSizeBytes > 0L) {
        (message.bytesTransferred.toFloat() / message.fileSizeBytes.toFloat()).coerceIn(0f, 1f)
    } else 0f

    var menuExpanded by remember { mutableStateOf(false) }
    var aspectRatio by remember(model) { mutableStateOf<Float?>(null) }
    val displaySize = aspectRatio?.let { ratio ->
        if (ratio >= ChatImageMaxWidth.value / ChatImageMaxHeight.value) {
            DpSize(ChatImageMaxWidth, ChatImageMaxWidth / ratio)
        } else {
            DpSize(ChatImageMaxHeight * ratio, ChatImageMaxHeight)
        }
    } ?: ChatImagePlaceholderSize

    Box {
        Column {
            Box(
                modifier = Modifier
                    .width(displaySize.width)
                    .height(displaySize.height)
                    .clip(HigShapes.large)
                    .background(messageBubbleColor(isOutgoing, message.isImportant))
                    .combinedClickable(
                        onClick = { if (canPreview) model?.let(onClick) },
                        onLongClick = { menuExpanded = true },
                    )
                    .secondaryClick { menuExpanded = true },
                contentAlignment = Alignment.Center,
            ) {
                if (canPreview) {
                    AsyncImage(
                        model = model,
                        contentDescription = message.fileName,
                        modifier = Modifier.fillMaxSize(),
                        contentScale = ContentScale.Fit,
                        onSuccess = { state ->
                            val intrinsic = state.painter.intrinsicSize
                            if (intrinsic.width > 0f && intrinsic.height > 0f) {
                                aspectRatio = intrinsic.width / intrinsic.height
                            }
                        },
                    )
                } else {
                    Icon(
                        imageVector = Icons.Outlined.PhotoLibrary,
                        contentDescription = null,
                        tint = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.size(36.dp),
                    )
                }
            }
            if (inProgress || failed) {
                Column(
                    modifier = Modifier
                        .padding(top = 4.dp)
                        .width(displaySize.width)
                        .clip(HigShapes.large)
                        .background(messageBubbleColor(isOutgoing, message.isImportant))
                        .padding(horizontal = 10.dp, vertical = 8.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    TransferStatusRow(message = message, isOutgoing = isOutgoing)
                    if (inProgress) {
                        LinearProgressIndicator(
                            progress = { progress },
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(3.dp)
                                .clip(HigShapes.xsmall),
                        )
                    }
                }
            }
        }
        MessageActionMenu(
            expanded = menuExpanded,
            message = message,
            onDismiss = { menuExpanded = false },
            onToggleImportant = onToggleImportant,
            onDelete = onDelete,
        )
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun VideoBubble(
    message: MessageEntity,
    isOutgoing: Boolean,
    onClick: (Any) -> Unit,
    onToggleImportant: () -> Unit,
    onDelete: () -> Unit,
) {
    val context = LocalContext.current
    val model: Any? = remember(message.localPath) { messageLocalModel(message) }
    val canPreview = canPreviewMedia(message, isOutgoing, model)
    var thumbnail by remember(model) { mutableStateOf<Bitmap?>(null) }
    var menuExpanded by remember { mutableStateOf(false) }
    val inProgress = message.transferStatus == TransferStatus.SENDING.name ||
        message.transferStatus == TransferStatus.RECEIVING.name
    val failed = message.transferStatus == TransferStatus.FAILED.name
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

    Box {
        Column {
            Box(
                modifier = Modifier
                    .width(ChatVideoBubbleWidth)
                    .height(ChatVideoBubbleHeight)
                    .clip(HigShapes.large)
                    .background(messageBubbleColor(isOutgoing, message.isImportant))
                    .combinedClickable(
                        onClick = { if (canPreview) model?.let(onClick) },
                        onLongClick = { menuExpanded = true },
                    )
                    .secondaryClick { menuExpanded = true }
                    .testTag("video_bubble_${message.messageId}"),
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
                        imageVector = Icons.Outlined.Videocam,
                        contentDescription = null,
                        tint = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.size(40.dp),
                    )
                }
                Box(
                    modifier = Modifier
                        .size(44.dp)
                        .clip(CircleShape)
                        .background(Color.Black.copy(alpha = 0.48f)),
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(
                        imageVector = Icons.Filled.PlayArrow,
                        contentDescription = "播放视频",
                        tint = Color.White,
                        modifier = Modifier.size(28.dp),
                    )
                }
            }
            if (inProgress || failed) {
                Column(
                    modifier = Modifier
                        .padding(top = 4.dp)
                        .width(ChatVideoBubbleWidth)
                        .clip(HigShapes.large)
                        .background(messageBubbleColor(isOutgoing, message.isImportant))
                        .padding(horizontal = 10.dp, vertical = 8.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    TransferStatusRow(message = message, isOutgoing = isOutgoing)
                    if (inProgress) {
                        LinearProgressIndicator(
                            progress = { progress },
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(3.dp)
                                .clip(HigShapes.xsmall),
                        )
                    }
                }
            }
        }
        MessageActionMenu(
            expanded = menuExpanded,
            message = message,
            onDismiss = { menuExpanded = false },
            onToggleImportant = onToggleImportant,
            onDelete = onDelete,
        )
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun FileBubble(
    message: MessageEntity,
    isOutgoing: Boolean,
    onClick: () -> Unit,
    onToggleImportant: () -> Unit,
    onDelete: () -> Unit,
) {
    val completed = message.transferStatus == TransferStatus.COMPLETED.name
    val inProgress = message.transferStatus == TransferStatus.SENDING.name ||
        message.transferStatus == TransferStatus.RECEIVING.name
    val progress = if (message.fileSizeBytes > 0L) {
        (message.bytesTransferred.toFloat() / message.fileSizeBytes.toFloat()).coerceIn(0f, 1f)
    } else 0f
    var menuExpanded by remember { mutableStateOf(false) }

    Box {
        Surface(
            shape = HigShapes.large,
            color = if (message.isImportant) {
                messageBubbleColor(isOutgoing, message.isImportant)
            } else {
                MaterialTheme.colorScheme.surface
            },
            shadowElevation = 0.dp,
            border = androidx.compose.foundation.BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
            modifier = Modifier
                .width(ChatFileCardWidth)
                .clip(HigShapes.large)
                .combinedClickable(
                    onClick = { if (completed) onClick() },
                    onLongClick = { menuExpanded = true },
                )
                .secondaryClick { menuExpanded = true }
                .testTag("file_bubble_${message.messageId}"),
        ) {
            Column(
                modifier = Modifier.padding(12.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    val kind = remember(message.mimeType, message.fileName) {
                        fileKindOf(message.mimeType, message.fileName)
                    }
                    Box(
                        modifier = Modifier
                            .size(40.dp)
                            .clip(HigShapes.medium)
                            .background(fileKindColor(kind).copy(alpha = 0.12f)),
                        contentAlignment = Alignment.Center,
                    ) {
                        Icon(
                            imageVector = fileKindIcon(kind),
                            contentDescription = null,
                            tint = fileKindColor(kind),
                            modifier = Modifier.size(22.dp),
                        )
                    }
                    Spacer(Modifier.width(10.dp))
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = message.fileName.ifBlank { "未知文件" },
                            style = MaterialTheme.typography.titleSmall,
                            color = MaterialTheme.colorScheme.onSurface,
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
                            .clip(HigShapes.xsmall),
                    )
                }

                if (!completed) {
                    TransferStatusRow(message = message, isOutgoing = isOutgoing)
                }
            }
        }
        MessageActionMenu(
            expanded = menuExpanded,
            message = message,
            onDismiss = { menuExpanded = false },
            onToggleImportant = onToggleImportant,
            onDelete = onDelete,
        )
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
            HigAccentLight,
            null,
        )
        TransferStatus.PAUSED.name -> Triple(
            "${message.errorMessage ?: "传输中断"} · $pct%",
            WarningAmber,
            Icons.Filled.PauseCircleFilled,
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
                style = MaterialTheme.typography.labelSmall,
                color = statusColor,
                fontWeight = FontWeight.Medium,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }

        if (message.transferStatus == TransferStatus.SENDING.name ||
            message.transferStatus == TransferStatus.RECEIVING.name ||
            message.transferStatus == TransferStatus.PAUSED.name
        ) {
            Text(
                text = "${FileHelper.formatFileSize(message.bytesTransferred)}/${FileHelper.formatFileSize(message.fileSizeBytes)}",
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}

private const val FileGroupPageSize = 10

@Composable
private fun FileGroupRow(
    messages: List<MessageEntity>,
    peer: PeerEntity?,
    peerNickname: String,
    onClick: () -> Unit,
) {
    val totalSize = remember(messages) { messages.sumOf { it.fileSizeBytes } }
    val anyImportant = remember(messages) { messages.any { it.isImportant } }
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.Start,
        verticalAlignment = Alignment.Top,
    ) {
        QqAvatar(
            nickname = peerNickname,
            platform = peer?.platform ?: "android",
            isOnline = peer?.isOnline == true,
            size = 36.dp,
            showStatusDot = false,
        )
        Spacer(Modifier.width(8.dp))
        Column(horizontalAlignment = Alignment.Start) {
            Text(
                text = peerNickname,
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.padding(start = 2.dp, bottom = 5.dp),
            )
            Surface(
                shape = HigShapes.large,
                color = if (anyImportant) {
                    WarningAmber.copy(alpha = 0.16f)
                } else {
                    MaterialTheme.colorScheme.surface
                },
                shadowElevation = 0.dp,
                border = androidx.compose.foundation.BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
                modifier = Modifier
                    .width(ChatFileCardWidth)
                    .clip(HigShapes.large)
                    .clickable(onClick = onClick)
                    .testTag("file_group_${messages.first().messageId}"),
            ) {
                Row(
                    modifier = Modifier.padding(12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Box(
                        modifier = Modifier
                            .size(40.dp)
                            .clip(HigShapes.medium)
                            .background(fileKindColor(FileKind.Archive).copy(alpha = 0.12f)),
                        contentAlignment = Alignment.Center,
                    ) {
                        Icon(
                            imageVector = Icons.Outlined.Folder,
                            contentDescription = null,
                            tint = fileKindColor(FileKind.Archive),
                            modifier = Modifier.size(22.dp),
                        )
                    }
                    Spacer(Modifier.width(10.dp))
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = "${messages.size} 个文件",
                            style = MaterialTheme.typography.titleSmall,
                            color = MaterialTheme.colorScheme.onSurface,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                        Spacer(Modifier.height(2.dp))
                        Text(
                            text = "${FileHelper.formatFileSize(totalSize)} · 点击查看",
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun FileGroupDialog(
    files: List<MessageEntity>,
    onDismiss: () -> Unit,
    onFileClick: (MessageEntity) -> Unit,
    onToggleImportant: (MessageEntity) -> Unit,
    onDelete: (MessageEntity) -> Unit,
) {
    var loadedCount by remember(files) {
        mutableStateOf(minOf(FileGroupPageSize, files.size))
    }
    var loadingMore by remember(files) { mutableStateOf(false) }

    val startIndex = (files.size - loadedCount).coerceAtLeast(0)
    val visibleFiles = files.subList(startIndex, files.size)
    val hasMore = startIndex > 0
    val listState = rememberLazyListState()

    LaunchedEffect(files) {
        val lastIndex = visibleFiles.size - 1 + if (hasMore) 1 else 0
        if (lastIndex >= 0) {
            listState.scrollToItem(lastIndex)
        }
    }

    LaunchedEffect(loadingMore) {
        if (loadingMore) {
            delay(200)
            loadedCount = minOf(loadedCount + FileGroupPageSize, files.size)
            loadingMore = false
        }
    }

    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false),
    ) {
        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(Color.Black.copy(alpha = 0.32f))
                .clickable(
                    interactionSource = remember { MutableInteractionSource() },
                    indication = null,
                    onClick = onDismiss,
                ),
            contentAlignment = Alignment.Center,
        ) {
            Surface(
                shape = HigShapes.dialog,
                color = MaterialTheme.colorScheme.surface,
                shadowElevation = 0.dp,
                modifier = Modifier
                    .fillMaxWidth(0.92f)
                    .widthIn(max = 420.dp)
                    .clip(HigShapes.dialog)
                    .clickable(
                        interactionSource = remember { MutableInteractionSource() },
                        indication = null,
                    ) {},
            ) {
                Column {
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(48.dp),
                    ) {
                        Text(
                            text = "文件 (${files.size})",
                            style = MaterialTheme.typography.titleMedium.copy(
                                fontWeight = FontWeight.SemiBold,
                            ),
                            color = MaterialTheme.colorScheme.onSurface,
                            modifier = Modifier.align(Alignment.Center),
                        )
                        HigIconButton(
                            icon = Icons.Outlined.Close,
                            contentDescription = "关闭",
                            onClick = onDismiss,
                            tint = MaterialTheme.colorScheme.onSurfaceVariant,
                            modifier = Modifier
                                .align(Alignment.CenterEnd)
                                .padding(end = 8.dp),
                        )
                    }
                    HorizontalDivider(thickness = 0.5.dp, color = MaterialTheme.colorScheme.outline)
                    LazyColumn(
                        state = listState,
                        modifier = Modifier
                            .fillMaxWidth()
                            .heightIn(max = 420.dp),
                    ) {
                        if (hasMore) {
                            item(key = "load_more") {
                                Box(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .height(46.dp)
                                        .clickable(enabled = !loadingMore) { loadingMore = true }
                                        .testTag("file_group_load_more"),
                                    contentAlignment = Alignment.Center,
                                ) {
                                    Text(
                                        text = if (loadingMore) {
                                            "加载中…"
                                        } else {
                                            "加载更多（剩余 ${files.size - loadedCount} 个）"
                                        },
                                        style = MaterialTheme.typography.bodyMedium,
                                        color = MaterialTheme.colorScheme.primary,
                                    )
                                }
                            }
                        }
                        itemsIndexed(visibleFiles, key = { _, message -> message.messageId }) { index, message ->
                            FileDialogRow(
                                message = message,
                                onClick = { onFileClick(message) },
                                onToggleImportant = { onToggleImportant(message) },
                                onDelete = { onDelete(message) },
                            )
                            if (index < visibleFiles.lastIndex) {
                                HorizontalDivider(
                                    modifier = Modifier.padding(start = 68.dp),
                                    thickness = 0.5.dp,
                                    color = MaterialTheme.colorScheme.outline,
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun FileDialogRow(
    message: MessageEntity,
    onClick: () -> Unit,
    onToggleImportant: () -> Unit,
    onDelete: () -> Unit,
) {
    val kind = remember(message.mimeType, message.fileName) {
        fileKindOf(message.mimeType, message.fileName)
    }
    val completed = message.transferStatus == TransferStatus.COMPLETED.name
    val pct = if (message.fileSizeBytes > 0L) {
        ((message.bytesTransferred * 100L) / message.fileSizeBytes).toInt().coerceIn(0, 100)
    } else 0
    var menuExpanded by remember { mutableStateOf(false) }

    Box {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .combinedClickable(
                    onClick = { if (completed) onClick() },
                    onLongClick = { menuExpanded = true },
                )
                .secondaryClick { menuExpanded = true }
                .background(if (message.isImportant) WarningAmber.copy(alpha = 0.16f) else Color.Transparent)
                .padding(horizontal = 16.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Box(
                modifier = Modifier
                    .size(40.dp)
                    .clip(HigShapes.medium)
                    .background(fileKindColor(kind).copy(alpha = 0.12f)),
                contentAlignment = Alignment.Center,
            ) {
                Icon(
                    imageVector = fileKindIcon(kind),
                    contentDescription = null,
                    tint = fileKindColor(kind),
                    modifier = Modifier.size(22.dp),
                )
            }
            Spacer(Modifier.width(12.dp))
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = message.fileName.ifBlank { "未知文件" },
                    style = MaterialTheme.typography.titleSmall,
                    color = MaterialTheme.colorScheme.onSurface,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
                Spacer(Modifier.height(3.dp))
                Text(
                    text = when (message.transferStatus) {
                        TransferStatus.SENDING.name -> "发送中 · $pct%"
                        TransferStatus.RECEIVING.name -> "接收中 · $pct%"
                        TransferStatus.COMPLETED.name -> FileHelper.formatFileSize(message.fileSizeBytes)
                        TransferStatus.FAILED.name -> message.errorMessage ?: "传输失败"
                        else -> "等待中"
                    },
                    color = if (message.transferStatus == TransferStatus.FAILED.name) {
                        DangerRed
                    } else {
                        MaterialTheme.colorScheme.onSurfaceVariant
                    },
                    style = MaterialTheme.typography.bodySmall,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
        MessageActionMenu(
            expanded = menuExpanded,
            message = message,
            onDismiss = { menuExpanded = false },
            onToggleImportant = onToggleImportant,
            onDelete = onDelete,
        )
    }
}

private sealed interface ChatDisplayItem {
    val key: String
    val timestamp: Long
    val lastTimestamp: Long

    data class Single(val message: MessageEntity) : ChatDisplayItem {
        override val key: String get() = message.messageId
        override val timestamp: Long get() = message.timestamp
        override val lastTimestamp: Long get() = message.timestamp
    }

    data class Files(val messages: List<MessageEntity>) : ChatDisplayItem {
        override val key: String get() = "files_${messages.first().messageId}"
        override val timestamp: Long get() = messages.first().timestamp
        override val lastTimestamp: Long get() = messages.last().timestamp
    }
}

private fun buildChatDisplayItems(messages: List<MessageEntity>): List<ChatDisplayItem> {
    val items = ArrayList<ChatDisplayItem>()
    var index = 0
    while (index < messages.size) {
        val message = messages[index]
        if (message.direction == MessageDirection.INCOMING.name &&
            message.messageType == MessageType.FILE.name
        ) {
            var end = index
            while (end + 1 < messages.size) {
                val next = messages[end + 1]
                val isNextFile = next.direction == MessageDirection.INCOMING.name &&
                    next.messageType == MessageType.FILE.name
                if (!isNextFile) break
                end++
            }
            if (end > index) {
                items.add(ChatDisplayItem.Files(messages.subList(index, end + 1).toList()))
                index = end + 1
                continue
            }
        }
        items.add(ChatDisplayItem.Single(message))
        index++
    }
    return items
}
