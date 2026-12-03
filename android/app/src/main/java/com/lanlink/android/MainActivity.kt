package com.lanlink.android

import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.OpenableColumns
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.runtime.*
import androidx.compose.ui.graphics.Color
import com.lanlink.android.data.Peer
import com.lanlink.android.net.LanLinkService
import com.lanlink.android.net.TransferHelper
import com.lanlink.android.ui.chat.ChatScreen
import com.lanlink.android.ui.devices.DeviceListScreen
import com.lanlink.android.ui.theme.LanLinkTheme
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import java.io.File
import java.util.UUID

class MainActivity : ComponentActivity() {

    private val permLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { _ -> runCatching { LanLinkService.start(this) } }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // 先同步初始化核心对象，避免 Compose 首帧读到未初始化的 lateinit 崩溃
        LanLinkService.ensureCore(this)
        requestPermissionsIfNeeded()
        runCatching { LanLinkService.start(this) }

        setContent { LanLinkTheme { RootScreen() } }
    }

    private fun requestPermissionsIfNeeded() {
        val perms = mutableListOf<String>()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            perms += android.Manifest.permission.POST_NOTIFICATIONS
            perms += android.Manifest.permission.NEARBY_WIFI_DEVICES
        }
        val needAsk = perms.filter {
            checkSelfPermission(it) != android.content.pm.PackageManager.PERMISSION_GRANTED
        }
        if (needAsk.isNotEmpty()) permLauncher.launch(needAsk.toTypedArray())
    }
}

@Composable
private fun RootScreen() {
    val store = LanLinkService.store
    val transfer = LanLinkService.transfer
    val discovery = LanLinkService.discovery

    val peers by store.peers.collectAsState()
    val messagesMap by store.messages.collectAsState()
    var selectedPeer by remember { mutableStateOf<Peer?>(null) }

    LaunchedEffect(Unit) {
        discovery.nickname = discovery.nickname.ifBlank { "Android_${(10..99).random()}" }
    }

    val scope = rememberCoroutineScope()
    val ctx = androidx.compose.ui.platform.LocalContext.current

    if (selectedPeer == null) {
        DeviceListScreen(
            peers = peers, selfId = discovery.selfId,
            selfPort = transfer.httpPort, selfNickname = discovery.nickname,
            onSelect = { selectedPeer = it }
        )
    } else {
        val peer = selectedPeer!!
        ChatScreen(
            peer = peer,
            messages = messagesMap[peer.id].orEmpty(),
            selfNickname = discovery.nickname,
            onBack = { selectedPeer = null },
            onSendText = { text ->
                scope.launch(Dispatchers.IO) {
                    val r = transfer.sendText(peer, text)
                    if (r.isFailure) scope.launch(Dispatchers.Main) {
                        Toast.makeText(ctx, "发送失败：${r.exceptionOrNull()?.message}", Toast.LENGTH_SHORT).show()
                    }
                }
            },
            onSendFile = { uris ->
                scope.launch(Dispatchers.IO) {
                    for (uri in uris) {
                        runCatching {
                            val (name, size, file) = TransferHelper.prepare(ctx, uri)
                            transfer.sendFile(peer, file, name, size).getOrThrow()
                            file.delete()
                        }.onFailure { e ->
                            scope.launch(Dispatchers.Main) {
                                Toast.makeText(ctx, "发送失败：${e.message}", Toast.LENGTH_SHORT).show()
                            }
                        }
                    }
                }
            }
        )
    }
}
