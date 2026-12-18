package com.example.ui.components

import top.yukonga.miuix.kmp.theme.MiuixTheme

import com.example.R

import com.example.AppStrings

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Stop
import androidx.compose.material.icons.outlined.Computer
import androidx.compose.material.icons.outlined.DeleteOutline
import androidx.compose.material.icons.outlined.Devices
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material.icons.outlined.FolderOpen
import androidx.compose.material.icons.outlined.GppGood
import androidx.compose.material.icons.outlined.Info
import androidx.compose.material.icons.outlined.Shield
import androidx.compose.material.icons.outlined.Smartphone
import androidx.compose.material.icons.outlined.VerifiedUser
import top.yukonga.miuix.kmp.overlay.OverlayDialog
import top.yukonga.miuix.kmp.basic.Card
import top.yukonga.miuix.kmp.basic.Checkbox
import top.yukonga.miuix.kmp.basic.Icon
import top.yukonga.miuix.kmp.basic.Surface
import top.yukonga.miuix.kmp.basic.Text
import top.yukonga.miuix.kmp.basic.Button
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.ColorMatrix
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.state.ToggleableState
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.DpOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.data.local.PeerEntity
import com.example.data.model.TrustedPeerRecord
import com.example.network.NetworkUtils
import com.example.ui.chat.pressPosition
import com.example.ui.chat.toMenuOffset
import com.example.ui.components.hig.HigAvatar
import com.example.ui.components.hig.HigEmptyState
import com.example.ui.components.hig.HigTextField
import com.example.ui.components.hig.HigUnreadBadge
import com.example.ui.theme.BorderColor
import com.example.ui.theme.HigMono
import com.example.ui.theme.HigOnlineGreen

enum class DeviceListStyle {
    Conversation,
    Contact,
}

fun PeerEntity.isDesktopPlatform(): Boolean =
    platform.contains("win", true) ||
        platform.contains("desktop", true) ||
        platform.contains("pc", true)

fun PeerEntity.isAndroidPlatform(): Boolean =
    platform.contains("android", true)

@Composable
fun DeviceList(
    peers: List<PeerEntity>,
    style: DeviceListStyle,
    onPeerClick: (PeerEntity) -> Unit,
    modifier: Modifier = Modifier,
    query: String = "",
    emptyText: String = AppStrings.get(R.string.empty_no_devices),
    trustedPeers: List<TrustedPeerRecord> = emptyList(),
    onSetTrust: ((PeerEntity, Int) -> Unit)? = null,
    onStartAbsoluteTrust: ((PeerEntity) -> Unit)? = null,
    onOpenRemoteAccess: ((PeerEntity) -> Unit)? = null,
    controlledPeerCodes: Set<String> = emptySet(),
    onEndSharedAccess: ((PeerEntity) -> Unit)? = null,
    peerAliases: Map<String, String> = emptyMap(),
    onSetAlias: ((PeerEntity, String) -> Unit)? = null,
    onDeletePeer: ((PeerEntity, Boolean, Boolean) -> Unit)? = null,
) {
    // 设备页的三类信任 tab 始终展示，peers 为空时也要保留 tab 结构
    if (peers.isEmpty() && style != DeviceListStyle.Conversation) {
        Box(
            modifier = modifier.fillMaxSize(),
            contentAlignment = Alignment.Center,
        ) {
            HigEmptyState(
                icon = Icons.Outlined.Devices,
                title = emptyText,
                description = AppStrings.get(R.string.hint_connect_same_lan),
            )
        }
        return
    }

    when (style) {
        DeviceListStyle.Conversation -> ConversationSections(
            peers = peers,
            trustedPeers = trustedPeers,
            query = query,
            onPeerClick = onPeerClick,
            onSetTrust = onSetTrust,
            onStartAbsoluteTrust = onStartAbsoluteTrust,
            onOpenRemoteAccess = onOpenRemoteAccess,
            controlledPeerCodes = controlledPeerCodes,
            onEndSharedAccess = onEndSharedAccess,
            peerAliases = peerAliases,
            onSetAlias = onSetAlias,
            onDeletePeer = onDeletePeer,
            modifier = modifier,
        )

        DeviceListStyle.Contact -> LazyColumn(
            modifier = modifier.fillMaxWidth(),
            contentPadding = PaddingValues(horizontal = 16.dp, vertical = 12.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            itemsIndexed(peers, key = { _, peer -> peer.deviceCode }) { _, peer ->
                ContactRow(
                    peer = peer,
                    alias = peerAliases[peer.deviceCode],
                    onClick = { onPeerClick(peer) },
                )
            }
        }
    }
}

@Composable
private fun ConversationSections(
    peers: List<PeerEntity>,
    trustedPeers: List<TrustedPeerRecord>,
    query: String,
    onPeerClick: (PeerEntity) -> Unit,
    onSetTrust: ((PeerEntity, Int) -> Unit)?,
    onStartAbsoluteTrust: ((PeerEntity) -> Unit)?,
    onOpenRemoteAccess: ((PeerEntity) -> Unit)?,
    controlledPeerCodes: Set<String>,
    onEndSharedAccess: ((PeerEntity) -> Unit)?,
    peerAliases: Map<String, String>,
    onSetAlias: ((PeerEntity, String) -> Unit)?,
    onDeletePeer: ((PeerEntity, Boolean, Boolean) -> Unit)?,
    modifier: Modifier = Modifier,
) {
    val trustLevels = remember(trustedPeers) {
        trustedPeers.associate { it.deviceCode to it.level }
    }
    var selectedLevel by rememberSaveable { mutableStateOf(-1) }
    val keyword = query.trim()
    val visiblePeers = remember(peers, trustLevels, peerAliases, keyword, selectedLevel) {
        peers
            .filter { peer ->
                val level = trustLevels[peer.deviceCode] ?: 0
                when (selectedLevel) {
                    -1 -> true
                    2 -> level >= 2
                    else -> level == selectedLevel
                }
            }
            .filter { peer ->
                keyword.isEmpty() ||
                    peer.nickname.contains(keyword, ignoreCase = true) ||
                    peer.ipAddress.contains(keyword, ignoreCase = true) ||
                    peerAliases[peer.deviceCode].orEmpty().contains(keyword, ignoreCase = true)
            }
            .sortedWith(
                compareByDescending<PeerEntity> { it.isOnline }
                    .thenBy { (peerAliases[it.deviceCode] ?: it.nickname).lowercase() },
            )
    }

    Column(
        modifier = modifier
            .fillMaxSize()
            .background(MiuixTheme.colorScheme.background),
    ) {
        TrustDeviceTabs(
            selectedLevel = selectedLevel,
            onSelect = { selectedLevel = it },
        )
        LazyColumn(
            modifier = Modifier
                .fillMaxWidth()
                .weight(1f),
            contentPadding = PaddingValues(horizontal = 20.dp, vertical = 12.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            if (visiblePeers.isEmpty()) {
                item(key = "empty_devices") {
                    Text(
                        text = AppStrings.get(R.string.empty_no_devices),
                        style = MiuixTheme.textStyles.footnote1,
                        color = MiuixTheme.colorScheme.onSurfaceVariantSummary,
                        textAlign = TextAlign.Center,
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(top = 56.dp),
                    )
                }
            } else {
                itemsIndexed(visiblePeers, key = { _, peer -> peer.deviceCode }) { _, peer ->
                    ConversationRow(
                        peer = peer,
                        trustLevel = trustLevels[peer.deviceCode] ?: 0,
                        isControlled = peer.deviceCode in controlledPeerCodes,
                        onClick = { onPeerClick(peer) },
                        onSetTrust = onSetTrust,
                        onStartAbsoluteTrust = onStartAbsoluteTrust,
                        onOpenRemoteAccess = onOpenRemoteAccess,
                        onEndSharedAccess = onEndSharedAccess?.let { callback ->
                            { callback(peer) }
                        },
                        alias = peerAliases[peer.deviceCode],
                        onSetAlias = onSetAlias,
                        onDeletePeer = onDeletePeer,
                    )
                }
            }
        }
    }
}

@Composable
private fun TrustDeviceTabs(
    selectedLevel: Int,
    onSelect: (Int) -> Unit,
) {
    val tabs = listOf(
        TrustTab(-1, R.drawable.all_devices, R.string.label_all_devices),
        TrustTab(2, R.drawable.full_trust, R.string.label_full_trust),
        TrustTab(1, R.drawable.basic_trust, R.string.label_trusted_devices),
        TrustTab(0, R.drawable.unknown_device, R.string.label_stranger_devices),
    )
    val grayFilter = ColorFilter.colorMatrix(ColorMatrix().apply { setToSaturation(0f) })
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 12.dp, vertical = 8.dp),
        horizontalArrangement = Arrangement.SpaceEvenly,
    ) {
        tabs.forEach { tab ->
            val selected = tab.level == selectedLevel
            Column(
                modifier = Modifier
                    .weight(1f)
                    .clip(RoundedCornerShape(12.dp))
                    .clickable { onSelect(tab.level) }
                    .padding(vertical = 6.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                Image(
                    painter = painterResource(tab.imageRes),
                    contentDescription = null,
                    modifier = Modifier
                        .size(46.dp)
                        .alpha(if (selected) 1f else 0.55f),
                    colorFilter = if (selected) null else grayFilter,
                )
                Spacer(Modifier.height(6.dp))
                Text(
                    text = AppStrings.get(tab.labelRes),
                    fontSize = 12.5.sp,
                    fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal,
                    color = if (selected) {
                        MiuixTheme.colorScheme.onSurface
                    } else {
                        MiuixTheme.colorScheme.onSurfaceVariantSummary
                    },
                    maxLines = 1,
                )
            }
        }
    }
}

private data class TrustTab(
    val level: Int,
    val imageRes: Int,
    val labelRes: Int,
)

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun ConversationSurfaceRow(
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    onLongClick: (() -> Unit)? = null,
    content: @Composable () -> Unit,
) {
    Column(
        modifier = modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(16.dp))
            .background(MiuixTheme.colorScheme.surface)
            .combinedClickable(onClick = onClick, onLongClick = onLongClick)
            .padding(horizontal = 14.dp, vertical = 12.dp),
    ) {
        content()
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun PeerCard(
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    onLongClick: (() -> Unit)? = null,
    content: @Composable () -> Unit,
) {
    Card(
        modifier = modifier
            .fillMaxWidth()
            .border(0.5.dp, BorderColor, RoundedCornerShape(16.dp))
            .combinedClickable(onClick = onClick, onLongClick = onLongClick),
    ) {
        content()
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun ConversationRow(
    peer: PeerEntity,
    trustLevel: Int,
    isControlled: Boolean,
    onClick: () -> Unit,
    onSetTrust: ((PeerEntity, Int) -> Unit)?,
    onStartAbsoluteTrust: ((PeerEntity) -> Unit)?,
    onOpenRemoteAccess: ((PeerEntity) -> Unit)?,
    onEndSharedAccess: (() -> Unit)?,
    alias: String?,
    onSetAlias: ((PeerEntity, String) -> Unit)?,
    onDeletePeer: ((PeerEntity, Boolean, Boolean) -> Unit)?,
) {
    val platform = when {
        peer.platform.contains("win", true) || peer.platform.contains("desktop", true) -> "Windows"
        peer.platform.contains("android", true) -> "Android"
        else -> peer.platform.ifBlank { AppStrings.get(R.string.label_device) }
    }
    val nameColor = if (peer.isOnline) {
        MiuixTheme.colorScheme.onSurface
    } else {
        MiuixTheme.colorScheme.onSurfaceVariantSummary
    }
    val secondaryColor = if (peer.isOnline) {
        MiuixTheme.colorScheme.onSurfaceVariantSummary
    } else {
        MiuixTheme.colorScheme.onSurfaceVariantSummary.copy(alpha = 0.7f)
    }
    var menuExpanded by remember { mutableStateOf(false) }
    var infoDialogVisible by remember { mutableStateOf(false) }
    var aliasDialogVisible by remember { mutableStateOf(false) }
    var deleteDialogVisible by remember { mutableStateOf(false) }
    val displayName = alias?.takeIf { it.isNotBlank() } ?: peer.nickname
    // 菜单位置必须跟随用户长按的坐标，禁止修改此逻辑
    var menuOffset by remember { mutableStateOf(DpOffset.Zero) }
    val density = LocalDensity.current

    val menuItems = buildList {
        add(
            HigContextMenuItem(
                icon = Icons.Outlined.Info,
                label = AppStrings.get(R.string.action_device_info),
                onClick = { infoDialogVisible = true },
            ),
        )
        if (onSetAlias != null) {
            add(
                HigContextMenuItem(
                    icon = Icons.Outlined.Edit,
                    label = AppStrings.get(R.string.action_set_alias),
                    onClick = { aliasDialogVisible = true },
                ),
            )
        }
        if (peer.isOnline && trustLevel < 2 && onStartAbsoluteTrust != null) {
            add(
                HigContextMenuItem(
                    icon = Icons.Outlined.GppGood,
                    label = AppStrings.get(R.string.label_full_trust),
                    onClick = { onStartAbsoluteTrust(peer) },
                ),
            )
        }
        if (trustLevel >= 2 && peer.isOnline && onOpenRemoteAccess != null) {
            add(
                HigContextMenuItem(
                    icon = Icons.Outlined.FolderOpen,
                    label = AppStrings.get(R.string.label_remote_files),
                    onClick = { onOpenRemoteAccess(peer) },
                ),
            )
        }
        onSetTrust?.let { setTrust ->
            if (trustLevel != 1) {
                add(
                    HigContextMenuItem(
                        icon = Icons.Outlined.VerifiedUser,
                        label = AppStrings.get(R.string.action_set_normal_trust),
                        onClick = { setTrust(peer, 1) },
                    ),
                )
            }
            if (trustLevel > 0) {
                add(
                    HigContextMenuItem(
                        icon = Icons.Outlined.Shield,
                        label = AppStrings.get(R.string.action_remove_trust),
                        destructive = true,
                        onClick = { setTrust(peer, 0) },
                    ),
                )
            }
        }
        // 离线设备才能删除，在线设备删除后也会被重新发现
        if (!peer.isOnline && onDeletePeer != null) {
            add(
                HigContextMenuItem(
                    icon = Icons.Outlined.DeleteOutline,
                    label = AppStrings.get(R.string.action_delete_device),
                    destructive = true,
                    dividerBefore = true,
                    onClick = { deleteDialogVisible = true },
                ),
            )
        }
    }

    ConversationSurfaceRow(
        onClick = onClick,
        onLongClick = if (menuItems.isNotEmpty()) ({ menuExpanded = true }) else null,
        modifier = Modifier
            .testTag("peer_card_${peer.deviceCode}")
            .pressPosition { menuOffset = with(density) { toMenuOffset(it) } },
    ) {
        Box {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(
                    modifier = Modifier
                        .clickable(onClick = { infoDialogVisible = true })
                        .testTag("peer_device_info_${peer.deviceCode}"),
                ) {
                    Box(
                        modifier = Modifier
                            .size(42.dp)
                            .clip(RoundedCornerShape(11.dp))
                            .background(MiuixTheme.colorScheme.surfaceVariant)
                            .border(0.5.dp, BorderColor, RoundedCornerShape(11.dp)),
                        contentAlignment = Alignment.Center,
                    ) {
                        Icon(
                            imageVector = if (peer.isDesktopPlatform()) {
                                Icons.Outlined.Computer
                            } else {
                                Icons.Outlined.Smartphone
                            },
                            contentDescription = null,
                            tint = if (peer.isOnline) {
                                MiuixTheme.colorScheme.primary
                            } else {
                                MiuixTheme.colorScheme.onSurfaceVariantSummary
                            },
                            modifier = Modifier.size(24.dp),
                        )
                    }
                    if (peer.unreadCount > 0) {
                        HigUnreadBadge(
                            count = peer.unreadCount,
                            size = 18.dp,
                            modifier = Modifier
                                .align(Alignment.TopEnd)
                                .offset(x = 5.dp, y = (-5).dp),
                        )
                    }
                }
                Spacer(Modifier.width(12.dp))
                Column(
                    modifier = Modifier.weight(1f),
                    verticalArrangement = Arrangement.spacedBy(3.dp),
                ) {
                    Text(
                        text = displayName.ifBlank { AppStrings.get(R.string.label_unnamed_device) },
                        fontSize = 15.5.sp,
                        fontWeight = FontWeight.Normal,
                        color = nameColor,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Box(
                            modifier = Modifier
                                .size(8.dp)
                                .clip(CircleShape)
                                .background(
                                    if (peer.isOnline) {
                                        HigOnlineGreen
                                    } else {
                                        secondaryColor.copy(alpha = 0.4f)
                                    },
                                ),
                        )
                        Spacer(Modifier.width(6.dp))
                        val statusColor = if (peer.isOnline) HigOnlineGreen else secondaryColor
                        Text(
                            text = buildAnnotatedString {
                                withStyle(
                                    SpanStyle(
                                        fontWeight = FontWeight.Normal,
                                        color = statusColor,
                                    ),
                                ) {
                                    append(
                                        AppStrings.get(
                                            if (peer.isOnline) R.string.status_online else R.string.status_offline,
                                        ),
                                    )
                                }
                                if (peer.ipAddress.isNotBlank()) {
                                    withStyle(
                                        SpanStyle(
                                            fontWeight = FontWeight.Normal,
                                            color = secondaryColor,
                                        ),
                                    ) {
                                        append(" · ")
                                        append(peer.ipAddress)
                                    }
                                }
                            },
                            fontSize = 13.sp,
                            color = secondaryColor,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                }
                if (isControlled && onEndSharedAccess != null) {
                    Spacer(Modifier.width(8.dp))
                    Surface(
                        onClick = onEndSharedAccess,
                        shape = CircleShape,
                        color = MiuixTheme.colorScheme.error.copy(alpha = 0.12f),
                        contentColor = MiuixTheme.colorScheme.error,
                        modifier = Modifier.size(20.dp),
                    ) {
                        Box(
                            modifier = Modifier.fillMaxSize(),
                            contentAlignment = Alignment.Center,
                        ) {
                            Icon(
                                imageVector = Icons.Filled.Stop,
                                contentDescription = AppStrings.get(R.string.action_stop_control),
                                modifier = Modifier.size(12.dp),
                            )
                        }
                    }
                }
            }
            if (menuItems.isNotEmpty()) {
                HigContextMenu(
                    expanded = menuExpanded,
                    onDismiss = { menuExpanded = false },
                    offset = menuOffset,
                    items = menuItems,
                )
            }
        }
    }

    if (infoDialogVisible) {
        DeviceInfoDialog(
            peer = peer,
            displayName = displayName.ifBlank { AppStrings.get(R.string.label_unnamed_device) },
            platformLabel = platform,
            onDismiss = { infoDialogVisible = false },
        )
    }

    if (aliasDialogVisible && onSetAlias != null) {
        AliasDialog(
            currentAlias = alias.orEmpty(),
            onDismiss = { aliasDialogVisible = false },
            onConfirm = { aliasDialogVisible = false; onSetAlias(peer, it) },
        )
    }

    if (deleteDialogVisible && onDeletePeer != null) {
        DeletePeerDialog(
            name = displayName.ifBlank { AppStrings.get(R.string.label_unnamed_device) },
            onDismiss = { deleteDialogVisible = false },
            onConfirm = { deleteMessages, deleteFiles ->
                deleteDialogVisible = false
                // 删除已信任设备时同时解除信任，避免设备重新出现后又回到信任分组
                if (trustLevel > 0) onSetTrust?.invoke(peer, 0)
                onDeletePeer(peer, deleteMessages, deleteFiles)
            },
        )
    }
}

@Composable
private fun DeviceInfoDialog(
    peer: PeerEntity,
    displayName: String,
    platformLabel: String,
    onDismiss: () -> Unit,
) {
    HigAlertDialog(
        title = AppStrings.get(R.string.action_device_info),
        onDismiss = onDismiss,
        confirmText = AppStrings.get(R.string.action_close),
        onConfirm = onDismiss,
        dismissText = null,
        content = {
            Column(
                modifier = Modifier.fillMaxWidth(),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                DeviceInfoRow(
                    label = AppStrings.get(R.string.label_device_name),
                    value = displayName,
                )
                DeviceInfoRow(
                    label = AppStrings.get(R.string.label_lan_ip),
                    value = peer.ipAddress.ifBlank { AppStrings.get(R.string.label_unknown_address) },
                    mono = true,
                )
                DeviceInfoRow(
                    label = AppStrings.get(R.string.label_device_code),
                    value = NetworkUtils.formatDeviceCode(peer.deviceCode),
                    mono = true,
                )
                DeviceInfoRow(
                    label = AppStrings.get(R.string.label_device_type),
                    value = platformLabel,
                )
                DeviceInfoRow(
                    label = AppStrings.get(R.string.label_status),
                    value = AppStrings.get(if (peer.isOnline) R.string.status_online else R.string.status_offline),
                )
                DeviceInfoRow(
                    label = AppStrings.get(R.string.label_service_port),
                    value = if (peer.httpPort > 0) {
                        peer.httpPort.toString()
                    } else {
                        AppStrings.get(R.string.label_unknown)
                    },
                    mono = true,
                )
            }
        },
    )
}

@Composable
private fun DeviceInfoRow(
    label: String,
    value: String,
    mono: Boolean = false,
) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.Top,
    ) {
        Text(
            text = label,
            style = MiuixTheme.textStyles.footnote1,
            color = MiuixTheme.colorScheme.onSurfaceVariantSummary,
            modifier = Modifier.weight(1f),
        )
        Spacer(Modifier.width(12.dp))
        Text(
            text = value,
            style = if (mono) {
                MiuixTheme.textStyles.body2.copy(fontFamily = HigMono)
            } else {
                MiuixTheme.textStyles.body2
            },
            color = MiuixTheme.colorScheme.onSurface,
            textAlign = TextAlign.End,
            maxLines = 2,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1.4f),
        )
    }
}

@Composable
private fun AliasDialog(
    currentAlias: String,
    onDismiss: () -> Unit,
    onConfirm: (String) -> Unit,
) {
    var text by remember(currentAlias) { mutableStateOf(currentAlias) }
    OverlayDialog(
        show = true,
        title = AppStrings.get(R.string.action_set_alias),
        onDismissRequest = onDismiss,
    ) {
        HigTextField(
            value = text,
            onValueChange = { text = it },
            placeholder = AppStrings.get(R.string.hint_input_alias),
            singleLine = true,
            modifier = Modifier.fillMaxWidth(),
        )
        Spacer(Modifier.height(16.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Button(onClick = onDismiss, modifier = Modifier.weight(1f)) {
                Text(AppStrings.get(R.string.action_cancel))
            }
            Button(onClick = { onConfirm(text) }, modifier = Modifier.weight(1f)) {
                Text(AppStrings.get(R.string.action_save))
            }
        }
    }
}

/** 删除设备确认框：可选是否同时清空该设备的全部聊天记录及其文件。 */
@Composable
private fun DeletePeerDialog(
    name: String,
    onDismiss: () -> Unit,
    onConfirm: (deleteMessages: Boolean, deleteFiles: Boolean) -> Unit,
) {
    var deleteMessages by remember { mutableStateOf(true) }
    var deleteFiles by remember { mutableStateOf(true) }
    HigAlertDialog(
        title = AppStrings.get(R.string.dialog_delete_device),
        onDismiss = onDismiss,
        confirmText = AppStrings.get(R.string.action_delete),
        onConfirm = { onConfirm(deleteMessages, deleteFiles && deleteMessages) },
        content = {
            Column(
                modifier = Modifier.fillMaxWidth(),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Text(
                    text = AppStrings.get(R.string.dialog_delete_device_desc, name),
                    style = MiuixTheme.textStyles.body2,
                    color = MiuixTheme.colorScheme.onSurfaceVariantSummary,
                )
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clickable { deleteMessages = !deleteMessages },
                    verticalAlignment = Alignment.CenterVertically,
                ) {
Checkbox(
                        state = if (deleteMessages) ToggleableState.On else ToggleableState.Off,
                        onClick = { deleteMessages = !deleteMessages },
                    )
                    Spacer(Modifier.width(6.dp))
                    Text(
                        text = AppStrings.get(R.string.label_delete_chat_history_too),
                        style = MiuixTheme.textStyles.body2,
                        color = MiuixTheme.colorScheme.onSurface,
                    )
                }
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clickable(enabled = deleteMessages) { deleteFiles = !deleteFiles },
                    verticalAlignment = Alignment.CenterVertically,
                ) {
Checkbox(
                        state = if (deleteFiles && deleteMessages) ToggleableState.On else ToggleableState.Off,
                        onClick = { deleteFiles = !deleteFiles },
                        enabled = deleteMessages,
                    )
                    Spacer(Modifier.width(6.dp))
                    Text(
                        text = AppStrings.get(R.string.label_delete_peer_files_too),
                        style = MiuixTheme.textStyles.body2,
                        color = if (deleteMessages) {
                            MiuixTheme.colorScheme.onSurface
                        } else {
                            MiuixTheme.colorScheme.onSurfaceVariantSummary
                        },
                    )
                }
            }
        },
    )
}

@Composable
private fun ContactRow(
    peer: PeerEntity,
    alias: String?,
    onClick: () -> Unit,
) {
    val displayName = alias?.takeIf { it.isNotBlank() }
        ?: peer.nickname.takeIf { it.isNotBlank() }
        ?: AppStrings.get(R.string.label_unnamed_device)
    val isDesktop = peer.isDesktopPlatform()
    val platformLabel = if (isDesktop) "Windows" else AppStrings.get(R.string.label_android)
    val nameColor = if (peer.isOnline) {
        MiuixTheme.colorScheme.onSurface
    } else {
        MiuixTheme.colorScheme.onSurfaceVariantSummary
    }
    val secondaryColor = if (peer.isOnline) {
        MiuixTheme.colorScheme.onSurfaceVariantSummary
    } else {
        MiuixTheme.colorScheme.onSurfaceVariantSummary.copy(alpha = 0.7f)
    }

    PeerCard(onClick = onClick) {
        Row(
            modifier = Modifier
                .padding(horizontal = 14.dp, vertical = 12.dp)
                .heightIn(min = 56.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            HigAvatar(
                nickname = displayName,
                platform = peer.platform,
                isOnline = peer.isOnline,
                size = 44.dp,
                showStatusDot = false,
                muted = !peer.isOnline,
            )
            Spacer(Modifier.width(12.dp))
            Column(modifier = Modifier.weight(1f)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        text = displayName,
                        style = MiuixTheme.textStyles.headline2,
                        fontWeight = FontWeight.Normal,
                        color = nameColor,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.testTag("peer_name_${peer.deviceCode}"),
                    )
                    Spacer(Modifier.width(6.dp))
                    Icon(
                        imageVector = if (isDesktop) Icons.Outlined.Computer else Icons.Outlined.Smartphone,
                        contentDescription = platformLabel,
                        tint = secondaryColor,
                        modifier = Modifier.size(13.dp),
                    )
                }
                Spacer(Modifier.height(3.dp))
                Text(
                    text = peer.ipAddress.ifBlank { AppStrings.get(R.string.label_unknown_address) },
                    style = MiuixTheme.textStyles.body2,
                    color = secondaryColor,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.testTag("peer_ip_${peer.deviceCode}"),
                )
            }
        }
    }
}
