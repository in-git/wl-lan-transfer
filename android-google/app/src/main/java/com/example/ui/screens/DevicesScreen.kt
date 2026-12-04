package com.example.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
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
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.example.data.local.PeerEntity
import com.example.ui.LanViewModel
import com.example.ui.components.DeviceList
import com.example.ui.components.DeviceListStyle
import com.example.ui.components.WeChatTopBar
import com.example.ui.components.isAndroidPlatform
import com.example.ui.components.isDesktopPlatform
import com.example.ui.theme.HigShapes

private val platformFilters = listOf("全部", "安卓", "Windows")

@Composable
fun DevicesScreen(
    viewModel: LanViewModel,
    onPeerClick: (PeerEntity) -> Unit,
) {
    val allPeers by viewModel.allPeers.collectAsStateWithLifecycle()
    var filterIndex by rememberSaveable { mutableStateOf(0) }

    val peers = remember(allPeers, filterIndex) {
        when (filterIndex) {
            1 -> allPeers.filter { it.isAndroidPlatform() }
            2 -> allPeers.filter { it.isDesktopPlatform() }
            else -> allPeers
        }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Column(
            modifier = Modifier
                .widthIn(max = 680.dp)
                .fillMaxSize()
                .background(MaterialTheme.colorScheme.background),
        ) {
            WeChatTopBar(title = "通讯录")

            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 12.dp, vertical = 8.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                platformFilters.forEachIndexed { index, label ->
                    val selected = index == filterIndex
                    Box(
                        modifier = Modifier
                            .clip(HigShapes.small)
                            .background(
                                if (selected) MaterialTheme.colorScheme.primary
                                else MaterialTheme.colorScheme.surfaceVariant,
                            )
                            .clickable { filterIndex = index }
                            .padding(horizontal = 14.dp, vertical = 6.dp)
                            .testTag("device_filter_$index"),
                    ) {
                        Text(
                            text = label,
                            color = if (selected) Color.White else MaterialTheme.colorScheme.onSurface,
                            fontSize = 14.sp,
                        )
                    }
                }
            }

            DeviceList(
                peers = peers,
                style = DeviceListStyle.Contact,
                onPeerClick = onPeerClick,
                modifier = Modifier.weight(1f),
                emptyText = when (filterIndex) {
                    1 -> "暂无安卓设备"
                    2 -> "暂无 Windows 设备"
                    else -> "暂无局域网设备"
                },
            )
        }
    }
}
