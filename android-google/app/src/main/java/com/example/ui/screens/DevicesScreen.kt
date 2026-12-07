package com.example.ui.screens

import com.example.R

import com.example.AppStrings

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.example.data.local.PeerEntity
import com.example.ui.LanViewModel
import com.example.ui.components.DeviceList
import com.example.ui.components.DeviceListStyle
import com.example.ui.components.hig.HigLargeTitle
import com.example.ui.components.hig.HigSegmentedControl
import com.example.ui.components.isAndroidPlatform
import com.example.ui.components.isDesktopPlatform

private val platformFilters = listOf(AppStrings.get(R.string.label_all), AppStrings.get(R.string.label_android), "Windows")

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
            HigLargeTitle(title = AppStrings.get(R.string.label_devices))

            HigSegmentedControl(
                options = platformFilters,
                selectedIndex = filterIndex,
                onSelect = { filterIndex = it },
                testTagPrefix = "device_filter",
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 16.dp, vertical = 10.dp),
            )

            DeviceList(
                peers = peers,
                style = DeviceListStyle.Contact,
                onPeerClick = onPeerClick,
                modifier = Modifier.weight(1f),
                emptyText = when (filterIndex) {
                    1 -> AppStrings.get(R.string.empty_no_android_devices)
                    2 -> AppStrings.get(R.string.empty_no_windows_devices)
                    else -> AppStrings.get(R.string.empty_no_lan_devices)
                },
            )
        }
    }
}
