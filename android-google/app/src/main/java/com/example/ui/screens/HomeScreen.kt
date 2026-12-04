package com.example.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.example.data.local.PeerEntity
import com.example.network.NetworkUtils
import com.example.ui.LanViewModel
import com.example.ui.components.CompactTextField
import com.example.ui.components.DeviceList
import com.example.ui.components.DeviceListStyle
import com.example.ui.components.WeChatTopBar

@Composable
fun HomeScreen(
    viewModel: LanViewModel,
    onPeerClick: (PeerEntity) -> Unit,
) {
    val allPeers by viewModel.allPeers.collectAsStateWithLifecycle()
    var searchText by rememberSaveable { mutableStateOf("") }
    var isSearching by rememberSaveable { mutableStateOf(false) }

    val visiblePeers = remember(allPeers, searchText, isSearching) {
        if (!isSearching || searchText.isBlank()) {
            allPeers
        } else {
            allPeers.filter { peer ->
                peer.nickname.contains(searchText, true) ||
                    peer.ipAddress.contains(searchText, true) ||
                    NetworkUtils.formatDeviceCode(peer.deviceCode).contains(searchText, true)
            }
        }
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background),
        contentAlignment = Alignment.TopCenter,
    ) {
        Column(modifier = Modifier.widthIn(max = 680.dp).fillMaxSize()) {
            if (isSearching) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .statusBarsPadding()
                        .height(56.dp)
                        .padding(end = 12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    IconButton(onClick = {
                        isSearching = false
                        searchText = ""
                    }) {
                        Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "返回")
                    }
                    CompactTextField(
                        value = searchText,
                        onValueChange = { searchText = it },
                        placeholder = "搜索",
                        leadingIcon = {
                            Icon(
                                imageVector = Icons.Filled.Search,
                                contentDescription = null,
                                tint = MaterialTheme.colorScheme.onSurfaceVariant,
                                modifier = Modifier.size(18.dp),
                            )
                        },
                        modifier = Modifier
                            .weight(1f)
                            .testTag("device_search_input"),
                    )
                    Text(
                        text = "取消",
                        color = MaterialTheme.colorScheme.primary,
                        fontSize = 15.sp,
                        modifier = Modifier
                            .clickable {
                                isSearching = false
                                searchText = ""
                            }
                            .padding(start = 12.dp),
                    )
                }
            } else {
                WeChatTopBar(
                    title = "微信",
                    actions = {
                        IconButton(
                            onClick = { isSearching = true },
                            modifier = Modifier.testTag("open_device_search"),
                        ) {
                            Icon(
                                imageVector = Icons.Filled.Search,
                                contentDescription = "搜索",
                                tint = Color(0xFF191919),
                                modifier = Modifier.size(25.dp),
                            )
                        }
                    },
                )
            }

            DeviceList(
                peers = visiblePeers,
                style = DeviceListStyle.Conversation,
                onPeerClick = onPeerClick,
                modifier = Modifier.weight(1f),
                emptyText = if (searchText.isBlank()) "暂无会话，可在通讯录中选择设备" else "未找到相关设备",
            )
        }
    }
}
