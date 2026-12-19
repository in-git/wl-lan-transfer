package com.example.ui.screens

import top.yukonga.miuix.kmp.theme.MiuixTheme

import com.example.R

import com.example.AppStrings

import android.Manifest
import android.content.pm.PackageManager
import android.net.Uri
import android.widget.Toast
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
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
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.filled.Stop
import androidx.compose.material.icons.outlined.KeyboardArrowDown
import androidx.compose.material.icons.outlined.Menu
import androidx.compose.material.icons.outlined.NotificationsNone
import top.yukonga.miuix.kmp.basic.HorizontalDivider
import top.yukonga.miuix.kmp.basic.Icon
import top.yukonga.miuix.kmp.basic.Scaffold
import top.yukonga.miuix.kmp.basic.Surface
import top.yukonga.miuix.kmp.basic.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import top.yukonga.miuix.kmp.basic.CircularProgressIndicator
import com.example.data.local.MessageEntity
import com.example.data.local.OrderedMessage
import com.example.data.local.PeerEntity
import com.example.data.model.MessageDirection
import com.example.data.model.MessageType
import com.example.data.model.TransferStatus
import com.example.network.NetworkUtils
import com.example.ui.LanViewModel
import com.example.ui.chat.ChatDisplayItem
import com.example.ui.chat.ChatInputBar
import com.example.ui.chat.ChatRecallNotice
import com.example.ui.chat.ChatSystemLabel
import com.example.ui.chat.ChatTimeHeader
import com.example.ui.chat.DeleteMessageDialog
import com.example.ui.chat.DeleteMessagesDialog
import com.example.ui.chat.FileGroupDialog
import com.example.ui.chat.FileGroupRow
import com.example.ui.chat.ForwardTargetDialog
import com.example.ui.chat.ImageGroupRow
import com.example.ui.chat.MessageRow
import com.example.ui.chat.VideoPreviewDialog
import com.example.ui.chat.buildChatDisplayItems
import com.example.ui.chat.canPreviewMedia
import com.example.ui.chat.isChatImageMessage
import com.example.ui.chat.messageLocalModel
import com.example.ui.chat.shareMessage
import com.example.ui.chat.shareMessages
import com.example.ui.components.AlbumPickerDialog
import com.example.ui.components.AppPickerDialog
import com.example.ui.components.ImageGalleryPreviewDialog
import com.example.ui.components.resolvedDisplayName
import com.example.ui.components.hig.HigIconButton
import com.example.ui.theme.BorderColor
import com.example.ui.theme.HigOnlineGreen
import com.example.ui.theme.ChatBackgroundColor
import com.example.util.ApkInstallResult
import com.example.util.FileHelper
import java.io.File
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

@Composable
fun ChatScreen(
    peerDeviceCode: String,
    viewModel: LanViewModel,
    onBack: () -> Unit,
    onOpenChatSettings: () -> Unit,
    onOpenRemoteAccess: () -> Unit = {},
    onOpenFilePicker: () -> Unit = {},
) {
    val context = LocalContext.current
    val lifecycleOwner = LocalLifecycleOwner.current
    var chatResumed by remember { mutableStateOf(false) }
    val focusManager = LocalFocusManager.current
    val keyboardController = LocalSoftwareKeyboardController.current
    val peer by viewModel.observePeer(peerDeviceCode).collectAsStateWithLifecycle(initialValue = null)
    val profile by viewModel.profile.collectAsStateWithLifecycle()
    val peerAliases by viewModel.peerAliases.collectAsStateWithLifecycle()
    val allPeers by viewModel.allPeers.collectAsStateWithLifecycle()
    val sharedAccessPeers by viewModel.sharedAccessPeers.collectAsStateWithLifecycle()
    val recallNotices by viewModel.recallNotices.collectAsStateWithLifecycle()
    val peerTitle = peer?.resolvedDisplayName(
        peerAliases,
        AppStrings.get(R.string.label_device_with_code, NetworkUtils.formatDeviceCode(peerDeviceCode)),
    ) ?: AppStrings.get(R.string.label_device_with_code, NetworkUtils.formatDeviceCode(peerDeviceCode))

    var inputText by rememberSaveable { mutableStateOf("") }
    var showEmojiPanel by rememberSaveable { mutableStateOf(false) }
    var showAlbumPicker by rememberSaveable { mutableStateOf(false) }
    var showAppPicker by rememberSaveable { mutableStateOf(false) }
    var previewImages by remember { mutableStateOf<Pair<List<ChatImagePreviewEntry>, Int>?>(null) }
    var previewVideoModel by remember { mutableStateOf<Any?>(null) }
    var pendingCameraUri by remember { mutableStateOf<Uri?>(null) }
    var pendingCameraFile by remember { mutableStateOf<File?>(null) }
    var openedFileGroup by remember { mutableStateOf<List<MessageEntity>?>(null) }
    var pendingDelete by remember { mutableStateOf<MessageEntity?>(null) }
    var pendingDeleteAll by remember { mutableStateOf<List<MessageEntity>?>(null) }
    var pendingSaveMessage by remember { mutableStateOf<MessageEntity?>(null) }
    var forwardSource by remember { mutableStateOf<MessageEntity?>(null) }
    val scope = rememberCoroutineScope()
    val listState = rememberLazyListState()

    var orderedMessages by remember(peerDeviceCode) { mutableStateOf<List<OrderedMessage>>(emptyList()) }
    var loadingInitial by remember(peerDeviceCode) { mutableStateOf(true) }
    var loadingEarlier by remember(peerDeviceCode) { mutableStateOf(false) }
    var hasEarlier by remember(peerDeviceCode) { mutableStateOf(true) }
    var initialized by remember(peerDeviceCode) { mutableStateOf(false) }
    var observationCursor by remember(peerDeviceCode) { mutableStateOf<ChatMessageCursor?>(null) }
    val messages = remember(orderedMessages) { orderedMessages.map { it.message } }

    LaunchedEffect(peerDeviceCode) {
        loadingInitial = true
        val latest = viewModel.getLatestMessagesPage(peerDeviceCode, ChatMessagePageSize)
        orderedMessages = latest
        hasEarlier = latest.size >= ChatMessagePageSize
        observationCursor = latest.firstOrNull()?.let {
            ChatMessageCursor(it.message.timestamp, it.rowId)
        }
        loadingInitial = false
        initialized = true
    }

    LaunchedEffect(peerDeviceCode, observationCursor, initialized) {
        if (!initialized) return@LaunchedEffect
        val cursor = observationCursor
        val after = cursor ?: ChatMessageCursor(Long.MIN_VALUE, 0L)
        viewModel.observeMessagesFromCursor(
            peerDeviceCode,
            afterTimestamp = after.timestamp,
            afterRowId = after.rowId,
        ).collect { visible ->
            orderedMessages = visible
        }
    }

    val loadEarlier: () -> Unit = loadEarlier@{
        val cursor = observationCursor ?: return@loadEarlier
        if (loadingEarlier || !hasEarlier || !initialized) return@loadEarlier
        loadingEarlier = true
        scope.launch {
            try {
                val earlier = viewModel.getMessagesBefore(
                    peerDeviceCode,
                    beforeTimestamp = cursor.timestamp,
                    beforeRowId = cursor.rowId,
                    ChatMessagePageSize,
                ).asReversed()
                if (earlier.isNotEmpty()) {
                    orderedMessages = (earlier + orderedMessages)
                        .distinctBy { it.message.messageId }
                        .sortedWith(compareBy({ it.message.timestamp }, { it.rowId }))
                    val oldest = earlier.first()
                    observationCursor = ChatMessageCursor(oldest.message.timestamp, oldest.rowId)
                    hasEarlier = earlier.size >= ChatMessagePageSize
                } else {
                    hasEarlier = false
                }
            } finally {
                loadingEarlier = false
            }
        }
    }

    val peerRecallNotices = remember(recallNotices, peerDeviceCode) {
        recallNotices[peerDeviceCode].orEmpty()
    }
    val displayItems = remember(messages, peerRecallNotices) {
        buildChatDisplayItems(messages, peerRecallNotices).asReversed()
    }

    // 当前聊天窗口内所有可预览图片，用于左右滑动预览。
    val chatImagePreviews = remember(messages) {
        messages.mapNotNull { message ->
            if (!isChatImageMessage(message)) return@mapNotNull null
            val model = messageLocalModel(message) ?: return@mapNotNull null
            if (!canPreviewMedia(message, message.direction == MessageDirection.OUTGOING.name, model)) {
                return@mapNotNull null
            }
            ChatImagePreviewEntry(model, message)
        }
    }

    val openImagePreview: (Any, MessageEntity) -> Unit = { _, message ->
        val index = chatImagePreviews.indexOfFirst { it.message.messageId == message.messageId }
        if (index >= 0) previewImages = chatImagePreviews to index
    }

    val inputFocusRequester = remember { FocusRequester() }

    val deleteMessageNow: (MessageEntity, Boolean, Boolean) -> Unit = { message, deleteFile, showToast ->
        viewModel.deleteMessage(message, deleteFile)
        openedFileGroup = openedFileGroup?.filterNot { it.messageId == message.messageId }
        if (showToast) {
            Toast.makeText(context, AppStrings.get(R.string.status_deleted), Toast.LENGTH_SHORT).show()
        }
    }
    val requestDeleteMessage: (MessageEntity) -> Unit = { message ->
        val plainText = message.messageType == MessageType.TEXT.name && message.localPath.isBlank()
        if (plainText) {
            deleteMessageNow(message, false, true)
        } else {
            pendingDelete = message
        }
    }
    val recallMessage: (MessageEntity) -> Unit = { message ->
        if (message.batchId.isNotBlank()) {
            viewModel.recallBatch(message)
        } else {
            viewModel.recallMessage(message)
        }
        Toast.makeText(context, AppStrings.get(R.string.status_recalled), Toast.LENGTH_SHORT).show()
    }

    DisposableEffect(lifecycleOwner) {
        val observer = LifecycleEventObserver { _, event ->
            when (event) {
                Lifecycle.Event.ON_RESUME -> chatResumed = true
                Lifecycle.Event.ON_PAUSE -> chatResumed = false
                else -> Unit
            }
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }

    DisposableEffect(Unit) {
        onDispose { viewModel.setActiveChatPeer(null) }
    }

    LaunchedEffect(peerDeviceCode, chatResumed) {
        viewModel.setActiveChatPeer(peerDeviceCode.takeIf { chatResumed })
    }

    val shouldLoadEarlier by remember {
        derivedStateOf {
            val layoutInfo = listState.layoutInfo
            val lastVisible = layoutInfo.visibleItemsInfo.lastOrNull()?.index ?: -1
            val total = layoutInfo.totalItemsCount
            (total == 0 || lastVisible >= total - 3) && hasEarlier &&
                !loadingEarlier && !loadingInitial
        }
    }

    LaunchedEffect(shouldLoadEarlier) {
        if (shouldLoadEarlier) loadEarlier()
    }

    val showScrollToLatest by remember {
        derivedStateOf {
            val firstVisible = listState.layoutInfo.visibleItemsInfo.firstOrNull()?.index ?: -1
            firstVisible > 2
        }
    }

    var initialScrollDone by remember(peerDeviceCode) { mutableStateOf(false) }
    val latestMessageId = messages.lastOrNull()?.messageId
    LaunchedEffect(initialized, latestMessageId) {
        if (!initialized) return@LaunchedEffect
        if (!initialScrollDone) {
            initialScrollDone = true
            listState.scrollToItem(0)
        } else if (listState.firstVisibleItemIndex <= 2) {
            listState.animateScrollToItem(0)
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
            Toast.makeText(context, AppStrings.get(R.string.error_need_camera_permission), Toast.LENGTH_SHORT).show()
        }
    }

    val saveImageToGallery: (MessageEntity) -> Unit = { message ->
        scope.launch {
            val saved = withContext(Dispatchers.IO) {
                FileHelper.saveImageToGallery(context, message.localPath, message.fileName)
            }
            Toast.makeText(
                context,
                if (saved) AppStrings.get(R.string.status_saved_to_gallery) else AppStrings.get(R.string.status_save_failed),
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
            Toast.makeText(context, AppStrings.get(R.string.error_need_storage_permission), Toast.LENGTH_SHORT).show()
        }
    }

    val requestSaveImage: (MessageEntity) -> Unit = { message ->
        val needPermission = android.os.Build.VERSION.SDK_INT <= android.os.Build.VERSION_CODES.P &&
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

    val downloadToDownloads: (MessageEntity) -> Unit = { message ->
        scope.launch {
            val saved = withContext(Dispatchers.IO) {
                FileHelper.saveFileToDownloads(context, message.localPath, message.fileName)
            }
            Toast.makeText(
                context,
                if (saved) AppStrings.get(R.string.status_saved_to_downloads) else AppStrings.get(R.string.status_save_failed),
                Toast.LENGTH_SHORT,
            ).show()
        }
    }

    val forwardMessage = { message: MessageEntity, targets: List<PeerEntity> ->
        targets.forEach { target -> viewModel.forwardMessage(target, message) }
        Toast.makeText(
            context,
            AppStrings.get(R.string.status_forwarded),
            Toast.LENGTH_SHORT,
        ).show()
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
                        AppStrings.get(R.string.error_allow_install_app),
                        Toast.LENGTH_LONG,
                    ).show()
                    ApkInstallResult.FAILED -> Toast.makeText(
                        context,
                        AppStrings.get(R.string.status_apk_unavailable),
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
                        AppStrings.get(R.string.status_saved_to_downloads),
                        Toast.LENGTH_LONG,
                    ).show()
                }
            }
        }
    }

    Scaffold(
        containerColor = ChatBackgroundColor,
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
                ChatTopBar(
                    title = peerTitle,
                    isOnline = peer?.isOnline == true,
                    onBack = onBack,
                    backButtonModifier = Modifier.testTag("chat_back_button"),
                    trailing = {
                        if (peerDeviceCode in sharedAccessPeers) {
                            Surface(
                                onClick = {
                                    viewModel.endSharedAccess(peerDeviceCode)
                                    Toast.makeText(context, AppStrings.get(R.string.status_access_ended), Toast.LENGTH_SHORT).show()
                                },
                                shape = CircleShape,
                                color = MiuixTheme.colorScheme.error.copy(alpha = 0.12f),
                                contentColor = MiuixTheme.colorScheme.error,
                                modifier = Modifier
                                    .size(30.dp)
                                    .testTag("end_shared_access_button"),
                            ) {
                                Box(
                                    modifier = Modifier.fillMaxSize(),
                                    contentAlignment = Alignment.Center,
                                ) {
                                    Icon(
                                        imageVector = Icons.Filled.Stop,
                                        contentDescription = AppStrings.get(R.string.action_end_access),
                                        modifier = Modifier.size(16.dp),
                                    )
                                }
                            }
                        }
                        HigIconButton(
                            icon = Icons.Outlined.Menu,
                            contentDescription = AppStrings.get(R.string.action_more),
                            onClick = onOpenChatSettings,
                            tint = MiuixTheme.colorScheme.onSurface,
                        )
                    },
                )

                Box(
                    modifier = Modifier
                        .weight(1f)
                        .fillMaxWidth(),
                ) {
                LazyColumn(
                    state = listState,
                    reverseLayout = true,
                    modifier = Modifier
                        .fillMaxSize()
                        .pointerInput(Unit) {
                            detectTapGestures {
                                showEmojiPanel = false
                                focusManager.clearFocus()
                                keyboardController?.hide()
                            }
                        },
                    contentPadding = PaddingValues(horizontal = 16.dp, vertical = 8.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    itemsIndexed(displayItems, key = { _, item -> item.key }) { index, item ->
                        Column {
                            val olderTimestamp = displayItems.getOrNull(index + 1)?.lastTimestamp
                            if (olderTimestamp == null ||
                                item.timestamp - olderTimestamp >= 5 * 60 * 1000L
                            ) {
                                ChatTimeHeader(timestamp = item.timestamp)
                            }
                            when (item) {
                                is ChatDisplayItem.Notice -> ChatRecallNotice(text = item.notice.text)

                                is ChatDisplayItem.Single -> if (
                                    item.message.messageType == MessageType.SHARE_ENDED.name
                                ) {
                                    ChatSystemLabel(
                                        text = item.message.textContent.ifBlank {
                                            AppStrings.get(R.string.status_share_ended)
                                        },
                                    )
                                } else MessageRow(
                                    message = item.message,
                                    peer = peer,
                                    ownNickname = profile.nickname,
                                    peerAliases = peerAliases,
                                    onImageClick = { model -> openImagePreview(model, item.message) },
                                    onVideoClick = { model -> previewVideoModel = model },
                                    onFileClick = openFile,
                                    onRecallMessage = recallMessage,
                                    onDeleteMessage = { message ->
                                        requestDeleteMessage(message)
                                    },
                                    onToggleImportant = { message ->
                                        viewModel.toggleMessageImportant(message)
                                    },
                                    onForwardMessage = { message ->
                                        forwardSource = message
                                    },
                                    onRetrySend = { message ->
                                        viewModel.retrySendFile(message)
                                    },
                                    onSetTransferPaused = { message, paused ->
                                        viewModel.setTransferPaused(message, paused)
                                    },
                                    onCancelTransfer = { message ->
                                        viewModel.cancelTransfer(message)
                                    },
                                )

                                is ChatDisplayItem.Files -> FileGroupRow(
                                    messages = item.messages,
                                    peer = peer,
                                    peerNickname = peerTitle,
                                    onFileClick = openFile,
                                    onOpenAll = { openedFileGroup = item.messages },
                                    onToggleImportant = { message ->
                                        viewModel.toggleMessageImportant(message)
                                    },
                                    onDelete = { message ->
                                        requestDeleteMessage(message)
                                    },
                                    onForward = { message ->
                                        forwardSource = message
                                    },
                                    onToggleAllImportant = { important ->
                                        viewModel.setMessagesImportant(item.messages, important)
                                    },
                                    onShareAll = {
                                        shareMessages(context, item.messages)
                                    },
                                    onDeleteAll = {
                                        pendingDeleteAll = item.messages
                                    },
                                    onRecall = recallMessage,
                                )

                                is ChatDisplayItem.Images -> ImageGroupRow(
                                    messages = item.messages,
                                    peer = peer,
                                    ownNickname = profile.nickname,
                                    peerAliases = peerAliases,
                                    onImageClick = { model, message -> openImagePreview(model, message) },
                                    onToggleImportant = { message ->
                                        viewModel.toggleMessageImportant(message)
                                    },
                                    onDelete = { message ->
                                        requestDeleteMessage(message)
                                    },
                                    onForward = { message ->
                                        forwardSource = message
                                    },
                                    onRecallMessage = recallMessage,
                                    onToggleAllImportant = { important ->
                                        viewModel.setMessagesImportant(item.messages, important)
                                    },
                                    onShareAll = {
                                        shareMessages(context, item.messages)
                                    },
                                    onDeleteAll = {
                                        pendingDeleteAll = item.messages
                                    },
                                )
                            }
                        }
                    }
                    if (loadingEarlier) {
                        item(key = "earlier_loading") {
                            Box(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(vertical = 10.dp),
                                contentAlignment = Alignment.Center,
                            ) {
                                CircularProgressIndicator(modifier = Modifier.size(20.dp))
                            }
                        }
                    }
                }

                if (loadingInitial && messages.isEmpty()) {
                    Box(
                        modifier = Modifier.fillMaxSize(),
                        contentAlignment = Alignment.Center,
                    ) {
                        CircularProgressIndicator()
                    }
                }

                if (showScrollToLatest) {
                    Surface(
                        onClick = {
                            scope.launch {
                                listState.animateScrollToItem(0)
                            }
                        },
                        shape = CircleShape,
                        color = MiuixTheme.colorScheme.surface,
                        border = androidx.compose.foundation.BorderStroke(
                            0.5.dp,
                            BorderColor,
                        ),
                        shadowElevation = 2.dp,
                        modifier = Modifier
                            .align(Alignment.BottomEnd)
                            .padding(end = 16.dp, bottom = 12.dp)
                            .testTag("scroll_to_latest_button"),
                    ) {
                        Icon(
                            imageVector = Icons.Outlined.KeyboardArrowDown,
                            contentDescription = AppStrings.get(R.string.action_back_to_latest),
                            tint = MiuixTheme.colorScheme.primary,
                            modifier = Modifier
                                .padding(10.dp)
                                .size(22.dp),
                        )
                    }
                }
                }

                ChatInputBar(
                    inputText = inputText,
                    onInputTextChange = { inputText = it },
                    showEmojiPanel = showEmojiPanel,
                    onToggleEmoji = {
                        if (showEmojiPanel) {
                            showEmojiPanel = false
                            inputFocusRequester.requestFocus()
                            keyboardController?.show()
                        } else {
                            showEmojiPanel = true
                            focusManager.clearFocus()
                            keyboardController?.hide()
                        }
                    },
                    canSend = inputText.isNotBlank() && peer != null,
                    onSend = sendCurrentText,
                    onPickAlbum = { showAlbumPicker = true },
                    onTakePhoto = {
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
                    onPickFile = onOpenFilePicker,
                    onPickApp = { showAppPicker = true },
                    onPickRemote = {
                        val target = peer
                        if (target == null || !target.isOnline) {
                            Toast.makeText(
                                context,
                                AppStrings.get(R.string.error_cannot_connect_peer),
                                Toast.LENGTH_SHORT,
                            ).show()
                        } else {
                            viewModel.startRemoteAccess(target)
                            onOpenRemoteAccess()
                        }
                    },
                    remoteEnabled = true,
                    onEmoji = { inputText += it },
                    onDeleteEmoji = {
                        if (inputText.isNotEmpty()) {
                            inputText = inputText.substring(
                                0,
                                inputText.offsetByCodePoints(inputText.length, -1),
                            )
                        }
                    },
                    inputFocusRequester = inputFocusRequester,
                    onInputFocused = { showEmojiPanel = false },
                )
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

    if (showAppPicker) {
        AppPickerDialog(
            onDismiss = { showAppPicker = false },
            onSend = { uris, overrides ->
                showAppPicker = false
                peer?.let { target -> viewModel.sendUris(target, uris, overrides) }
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
                requestDeleteMessage(message)
            },
            onForward = { message ->
                openedFileGroup = null
                forwardSource = message
            },
            onRecall = { message ->
                recallMessage(message)
                openedFileGroup = openedFileGroup?.filterNot {
                    if (message.batchId.isNotBlank()) {
                        it.batchId == message.batchId
                    } else {
                        it.messageId == message.messageId
                    }
                }
            },
        )
    }

    pendingDelete?.let { message ->
        DeleteMessageDialog(
            message = message,
            onDismiss = { pendingDelete = null },
            onConfirm = { deleteFile ->
                pendingDelete = null
                deleteMessageNow(message, deleteFile, true)
            },
        )
    }

    pendingDeleteAll?.let { messages ->
        DeleteMessagesDialog(
            messages = messages,
            onDismiss = { pendingDeleteAll = null },
            onConfirm = { deleteFiles ->
                messages.forEach { message -> deleteMessageNow(message, deleteFiles, false) }
                Toast.makeText(context, AppStrings.get(R.string.status_deleted), Toast.LENGTH_SHORT).show()
                pendingDeleteAll = null
            },
        )
    }

    previewImages?.let { (entries, initialIndex) ->
        ImageGalleryPreviewDialog(
            models = entries.map { it.model },
            initialIndex = initialIndex,
            onSaveToGallery = { index -> requestSaveImage(entries[index].message) },
            onDownload = { index -> downloadToDownloads(entries[index].message) },
            onForward = { index ->
                previewImages = null
                forwardSource = entries[index].message
            },
            onShare = { index -> shareMessage(context, entries[index].message) },
            onDismiss = { previewImages = null },
        )
    }

    previewVideoModel?.let { model ->
        VideoPreviewDialog(
            model = model,
            onDismiss = { previewVideoModel = null },
        )
    }

    forwardSource?.let { source ->
        ForwardTargetDialog(
            peers = allPeers,
            peerAliases = peerAliases,
            onDismiss = { forwardSource = null },
            onConfirm = { targets -> forwardMessage(source, targets) },
        )
    }
}

private const val ChatMessagePageSize = 40

@Composable
private fun ChatTopBar(
    title: String,
    isOnline: Boolean,
    onBack: () -> Unit,
    backButtonModifier: Modifier = Modifier,
    trailing: @Composable androidx.compose.foundation.layout.RowScope.() -> Unit = {},
) {
    val colors = MiuixTheme.colorScheme
    val statusColor = if (isOnline) HigOnlineGreen else colors.onSurfaceVariantSummary
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .background(ChatBackgroundColor),
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .statusBarsPadding()
                .height(56.dp)
                .padding(horizontal = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            HigIconButton(
                icon = Icons.AutoMirrored.Outlined.ArrowBack,
                contentDescription = AppStrings.get(R.string.action_back),
                onClick = onBack,
                modifier = backButtonModifier,
            )
            Spacer(Modifier.width(2.dp))
            Column(modifier = Modifier.weight(1f)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        text = title,
                        fontSize = 17.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = colors.onBackground,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f, fill = false),
                    )
                    Spacer(Modifier.width(5.dp))
                    Icon(
                        imageVector = Icons.Outlined.NotificationsNone,
                        contentDescription = null,
                        tint = colors.onSurfaceVariantSummary,
                        modifier = Modifier.size(15.dp),
                    )
                }
                Spacer(Modifier.height(2.dp))
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Box(
                        modifier = Modifier
                            .size(6.dp)
                            .clip(CircleShape)
                            .background(statusColor),
                    )
                    Spacer(Modifier.width(4.dp))
                    Text(
                        text = AppStrings.get(if (isOnline) R.string.status_online else R.string.status_offline) +
                            " · " + AppStrings.get(R.string.label_wifi),
                        fontSize = 12.5.sp,
                        fontWeight = FontWeight.Normal,
                        color = statusColor,
                    )
                }
            }
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(4.dp),
                content = trailing,
            )
        }
        HorizontalDivider(thickness = 0.5.dp, color = BorderColor)
    }
}

private data class ChatMessageCursor(
    val timestamp: Long,
    val rowId: Long,
)

private data class ChatImagePreviewEntry(
    val model: Any,
    val message: MessageEntity,
)
