package com.lanlink.android.ui.chat

import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.AttachFile
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.lanlink.android.data.ChatMessage
import com.lanlink.android.data.Peer
import com.lanlink.android.data.formatSize
import com.lanlink.android.ui.components.Avatar
import com.lanlink.android.ui.theme.*
import kotlinx.coroutines.launch

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ChatScreen(
    peer: Peer,
    messages: List<ChatMessage>,
    selfNickname: String,
    onBack: () -> Unit,
    onSendText: (String) -> Unit,
    onSendFile: (List<Uri>) -> Unit
) {
    val ctx = LocalContext.current
    var text by remember { mutableStateOf("") }
    val listState = rememberLazyListState()
    val scope = rememberCoroutineScope()

    LaunchedEffect(messages.size) {
        if (messages.isNotEmpty()) listState.animateScrollToItem(messages.size - 1)
    }

    val filePicker = rememberLauncherForActivityResult(
        ActivityResultContracts.OpenMultipleDocuments()
    ) { uris -> if (uris.isNotEmpty()) onSendFile(uris.toList()) }

    Scaffold(
        topBar = {
            TopAppBar(
                title = {
                    Column {
                        Text(peer.nickname, color = Color.White)
                        Text("${peer.ip}:${peer.port}", color = Color.White.copy(0.75f),
                            style = MaterialTheme.typography.labelSmall)
                    }
                },
                navigationIcon = {
                    IconButton(onClick = onBack) {
                        Icon(Icons.AutoMirrored.Filled.ArrowBack, "返回", tint = Color.White)
                    }
                },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = QqBlue)
            )
        },
        containerColor = QqBgGray,
        bottomBar = {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(Color.White)
                    .padding(8.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                IconButton(onClick = { filePicker.launch(arrayOf("*/*")) }) {
                    Icon(Icons.Default.AttachFile, "发送文件", tint = QqBlue)
                }
                OutlinedTextField(
                    value = text, onValueChange = { text = it },
                    modifier = Modifier.weight(1f).padding(horizontal = 4.dp),
                    singleLine = false, maxLines = 4,
                    placeholder = { Text("输入消息") },
                    shape = RoundedCornerShape(20.dp),
                    colors = OutlinedTextFieldDefaults.colors(
                        focusedBorderColor = QqBlue, unfocusedBorderColor = QqDivider
                    )
                )
                Button(
                    onClick = {
                        val t = text.trim()
                        if (t.isNotEmpty()) { onSendText(t); text = "" }
                    },
                    enabled = text.isNotBlank(),
                    colors = ButtonDefaults.buttonColors(containerColor = QqBlueDark)
                ) { Text("发送") }
            }
        }
    ) { pad ->
        LazyColumn(
            state = listState,
            modifier = Modifier
                .padding(pad)
                .fillMaxSize()
                .padding(horizontal = 12.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
            contentPadding = PaddingValues(vertical = 12.dp)
        ) {
            items(messages, key = { it.id }) { msg ->
                MessageBubble(msg, selfNickname = selfNickname)
            }
        }
    }
}

@Composable
private fun MessageBubble(msg: ChatMessage, selfNickname: String) {
    val isOut = msg.direction == "out"
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = if (isOut) Arrangement.End else Arrangement.Start
    ) {
        if (!isOut) { Avatar(text = msg.peerName, size = 36); Spacer(Modifier.width(8.dp)) }
        Column(horizontalAlignment = if (isOut) Alignment.End else Alignment.Start) {
            if (!isOut) {
                Text(msg.peerName, color = QqTextGray,
                    style = MaterialTheme.typography.labelSmall)
            }
            when (msg.kind) {
                "text" -> TextBubble(text = msg.text.orEmpty(), isOut = isOut)
                "file" -> FileBubble(msg = msg, isOut = isOut)
            }
            Text(
                text = msg.status,
                color = when (msg.status) {
                    "failed" -> QqRed
                    else -> QqTextGray
                },
                style = MaterialTheme.typography.labelSmall,
                modifier = Modifier.padding(top = 2.dp)
            )
        }
        if (isOut) { Spacer(Modifier.width(8.dp)); Avatar(text = selfNickname, size = 36, backgroundColor = QqBlueGreenSafe) }
    }
}

@Composable
private fun TextBubble(text: String, isOut: Boolean) {
    val bg = if (isOut) QqBlue else Color.White
    val fg = if (isOut) Color.White else QqTextDark
    val shape = RoundedCornerShape(
        topStart = 4.dp, topEnd = 16.dp,
        bottomStart = 16.dp, bottomEnd = 4.dp
    )
    Box(
        modifier = Modifier
            .clip(shape)
            .background(bg)
            .padding(12.dp, 8.dp)
    ) {
        Text(text = text, color = fg, style = MaterialTheme.typography.bodyMedium)
    }
}

@Composable
private fun FileBubble(msg: ChatMessage, isOut: Boolean) {
    val bg = if (isOut) QqBlue else Color.White
    val shape = RoundedCornerShape(
        topStart = 4.dp, topEnd = 16.dp, bottomStart = 16.dp, bottomEnd = 4.dp
    )
    Column(
        modifier = Modifier
            .clip(shape)
            .background(bg)
            .padding(12.dp)
            .widthIn(max = 260.dp)
    ) {
        Text(
            text = msg.fileName ?: "未命名文件",
            color = if (isOut) Color.White else QqTextDark,
            maxLines = 1, overflow = TextOverflow.Ellipsis,
            style = MaterialTheme.typography.bodyMedium
        )
        Spacer(Modifier.height(4.dp))
        Text(
            text = buildString {
                msg.fileSize?.let { append(formatSize(it)) }
                val transferred = msg.fileSize
                val size = msg.fileSize ?: 0
                if (size > 0 && msg.status != "done") {
                    val pct = ((transferred ?: 0) * 100 / size).toInt().coerceIn(0, 100)
                    append("  $pct%")
                }
            },
            color = if (isOut) Color.White.copy(0.8f) else QqTextGray,
            style = MaterialTheme.typography.labelMedium
        )
        if (msg.status == "receiving" || msg.status == "sending") {
            Spacer(Modifier.height(6.dp))
            val total = msg.fileSize ?: 1L
            val pct = ((msg.fileSize ?: 0) * 100 / total).toInt().coerceIn(0, 100)
            LinearProgressIndicator(
                progress = { (pct / 100f).coerceIn(0f, 1f) },
                modifier = Modifier.fillMaxWidth().height(4.dp).clip(RoundedCornerShape(2.dp)),
                color = Color.White.copy(0.5f),
                trackColor = Color.White.copy(0.2f),
            )
        }
    }
}

private val QqBlueGreenSafe = Color(0xFF5FB24F) // QQ 风格绿
