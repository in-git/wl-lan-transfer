package com.example.ui.components

import top.yukonga.miuix.kmp.theme.MiuixTheme

import com.example.R

import com.example.AppStrings

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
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
import androidx.compose.foundation.lazy.items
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
import androidx.compose.material.icons.outlined.KeyboardArrowDown
import androidx.compose.material.icons.outlined.Shield
import androidx.compose.material.icons.outlined.Smartphone
import androidx.compose.material.icons.outlined.VerifiedUser
import top.yukonga.miuix.kmp.overlay.OverlayDialog
import top.yukonga.miuix.kmp.basic.Card
import top.yukonga.miuix.kmp.basic.Checkbox
import top.yukonga.miuix.kmp.basic.Icon
import top.yukonga.miuix.kmp.basic.Surface
import top.yukonga.miuix.kmp.basic.TextField
import top.yukonga.miuix.kmp.basic.Text
import top.yukonga.miuix.kmp.basic.Button
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.state.ToggleableState
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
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
import com.example.ui.components.hig.HigUnreadBadge
import com.example.ui.theme.BorderColor
import com.example.ui.theme.HigMono
import com.example.ui.theme.HigShapes
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale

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
    // 注意：会话列表（Conversation）不能在 peers 为空时提前返回空状态，
    // 信任设备 / 陌生设备两个分组必须始终显示，此逻辑禁止改动。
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
    val sections = remember(peers, trustLevels) {
        fun levelOf(peer: PeerEntity) = trustLevels[peer.deviceCode] ?: 0
        // 注意：信任设备 / 陌生设备两个分组必须始终存在并显示，
        // 即使分组内设备数量为 0 也不能过滤或隐藏，此逻辑禁止改动。
        listOf(
            // 绝对信任设备单独成组，置于信任设备之上；信任设备只保留普通信任，避免重复显示
            AppStrings.get(R.string.label_full_trust) to peers.filter { levelOf(it) >= 2 },
            AppStrings.get(R.string.label_trusted_devices) to peers.filter { levelOf(it) == 1 },
            AppStrings.get(R.string.label_stranger_devices) to peers.filter { levelOf(it) == 0 },
        ).map { (title, list) -> title to list.sortedByDescending { it.isOnline } }
    }
    var collapsed by remember { mutableStateOf(emptySet<String>()) }

    LazyColumn(
        modifier = modifier.fillMaxWidth(),
        contentPadding = PaddingValues(horizontal = 16.dp, vertical = 12.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        sections.forEach { (title, list) ->
            val expanded = title !in collapsed
            item(key = "section_$title") {
                SectionHeader(
                    title = title,
                    count = list.size,
                    expanded = expanded,
                    onToggle = {
                        collapsed = if (expanded) collapsed + title else collapsed - title
                    },
                )
            }
            if (expanded) {
                if (list.isEmpty()) {
                    item(key = "empty_$title") {
                        Text(
                            text = AppStrings.get(R.string.empty_no_devices),
                            style = MiuixTheme.textStyles.footnote1,
                            color = MiuixTheme.colorScheme.onSurfaceVariantSummary,
                            textAlign = TextAlign.Center,
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(horizontal = 4.dp, vertical = 8.dp),
                        )
                    }
                } else {
                    items(list, key = { it.deviceCode }) { peer ->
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
}

@Composable
private fun SectionHeader(
    title: String,
    count: Int,
    expanded: Boolean,
    onToggle: () -> Unit,
) {
    val rotation by animateFloatAsState(
        targetValue = if (expanded) 0f else -90f,
        label = "sectionChevron",
    )
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(HigShapes.small)
            .clickable(onClick = onToggle)
            .padding(horizontal = 4.dp, vertical = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(
            imageVector = Icons.Outlined.KeyboardArrowDown,
            contentDescription = null,
            tint = MiuixTheme.colorScheme.onSurfaceVariantSummary,
            modifier = Modifier
                .size(18.dp)
                .rotate(rotation),
        )
        Spacer(Modifier.width(4.dp))
        Text(
            text = title,
            style = MiuixTheme.textStyles.body1,
            fontWeight = FontWeight.SemiBold,
            color = MiuixTheme.colorScheme.onSurfaceVariantSummary,
        )
        Spacer(Modifier.width(6.dp))
        Text(
            text = count.toString(),
            style = MiuixTheme.textStyles.footnote1,
            color = MiuixTheme.colorScheme.onSurfaceVariantSummary.copy(alpha = 0.7f),
        )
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
            .border(1.dp, BorderColor, RoundedCornerShape(16.dp))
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
    val preview = peer.lastMessagePreview.takeIf { it.isNotBlank() }
        ?.replace("\n", " ")
    val timestamp = if (peer.lastMessageTime > 0L) peer.lastMessageTime else peer.lastSeenAt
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

    PeerCard(
        onClick = onClick,
        onLongClick = if (menuItems.isNotEmpty()) ({ menuExpanded = true }) else null,
        modifier = Modifier
            .testTag("peer_card_${peer.deviceCode}")
            .pressPosition { menuOffset = with(density) { toMenuOffset(it) } },
    ) {
        Box {
            Row(
                modifier = Modifier
                    .padding(horizontal = 14.dp, vertical = 12.dp)
                    .heightIn(min = 46.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box {
                    HigAvatar(
                        nickname = displayName,
                        platform = peer.platform,
                        isOnline = peer.isOnline,
                        size = 44.dp,
                        muted = !peer.isOnline,
                    )
                    if (peer.unreadCount > 0) {
                        HigUnreadBadge(
                            count = peer.unreadCount,
                            size = 19.dp,
                            modifier = Modifier
                                .align(Alignment.TopEnd)
                                .offset(x = 5.dp, y = (-5).dp),
                        )
                    }
                }
                Spacer(Modifier.width(12.dp))
                Column(modifier = Modifier.weight(1f)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(
                            text = displayName.ifBlank { AppStrings.get(R.string.label_unnamed_device) },
                            style = MiuixTheme.textStyles.headline2,
                            fontWeight = FontWeight.Medium,
                            color = nameColor,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.weight(1f, fill = false),
                        )
                    }
                    Spacer(Modifier.height(3.dp))
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        if (preview != null) {
                            DeviceInfoIcon(
                                tint = secondaryColor,
                                onClick = { infoDialogVisible = true },
                                modifier = Modifier.testTag("peer_device_info_${peer.deviceCode}"),
                            )
                            Spacer(Modifier.width(4.dp))
                            Text(
                                text = preview,
                                style = MiuixTheme.textStyles.body2.copy(fontSize = 13.sp),
                                color = secondaryColor,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                                modifier = Modifier.weight(1f),
                            )
                        } else {
                            Text(
                                text = platform,
                                style = MiuixTheme.textStyles.body2.copy(fontSize = 13.sp),
                                color = secondaryColor,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                                modifier = Modifier.weight(1f),
                            )
                            Spacer(Modifier.width(4.dp))
                            DeviceInfoIcon(
                                tint = secondaryColor,
                                onClick = { infoDialogVisible = true },
                                modifier = Modifier.testTag("peer_device_info_${peer.deviceCode}"),
                            )
                        }
                    }
                }
                Spacer(Modifier.width(8.dp))
                Column(
                    horizontalAlignment = Alignment.End,
                    verticalArrangement = Arrangement.spacedBy(5.dp),
                    modifier = if (trustLevel > 0) Modifier.padding(top = 18.dp) else Modifier,
                ) {
                    // 正在被控制时右侧以终止按钮替代时间；未读数显示在头像上
                    val showStopControl = isControlled && onEndSharedAccess != null
                    if (!showStopControl && timestamp > 0L) {
                        Text(
                            text = formatConversationTime(timestamp),
                            style = MiuixTheme.textStyles.footnote2.copy(fontFamily = HigMono),
                            color = MiuixTheme.colorScheme.onSurfaceVariantSummary.copy(
                                alpha = if (peer.isOnline) 0.8f else 0.6f,
                            ),
                        )
                    }
                    if (showStopControl) {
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
            }
            // 信任徽标置于卡片右上角；普通信任 1 个盾，完全信任 2 个盾
            TrustBadge(
                level = trustLevel,
                modifier = Modifier
                    .align(Alignment.TopEnd)
                    .padding(top = 8.dp, end = 10.dp),
            )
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
private fun DeviceInfoIcon(
    tint: Color,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Box(
        modifier = modifier
            .size(20.dp)
            .clip(CircleShape)
            .clickable(onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        Icon(
            imageVector = Icons.Outlined.Info,
            contentDescription = AppStrings.get(R.string.action_device_info),
            tint = tint,
            modifier = Modifier.size(16.dp),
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
        TextField(
            value = text,
            onValueChange = { text = it },
            label = AppStrings.get(R.string.hint_input_alias),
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
private fun TrustBadge(level: Int, modifier: Modifier = Modifier) {
    if (level <= 0) return
    Row(
        modifier = modifier.testTag(if (level >= 2) "trust_badge_absolute" else "trust_badge_normal"),
        horizontalArrangement = Arrangement.spacedBy(2.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(
            painter = painterResource(R.drawable.ic_shield_filled),
            contentDescription = if (level >= 2) AppStrings.get(R.string.label_full_trust) else AppStrings.get(R.string.label_normal_trust),
            tint = MiuixTheme.colorScheme.primary,
            modifier = Modifier.size(14.dp),
        )
        if (level >= 2) {
            Icon(
                painter = painterResource(R.drawable.ic_shield_filled),
                contentDescription = null,
                tint = MiuixTheme.colorScheme.primary,
                modifier = Modifier.size(14.dp),
            )
        }
    }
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
                muted = !peer.isOnline,
            )
            Spacer(Modifier.width(12.dp))
            Column(modifier = Modifier.weight(1f)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        text = displayName,
                        style = MiuixTheme.textStyles.headline2,
                        fontWeight = FontWeight.Medium,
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
                    style = MiuixTheme.textStyles.body2.copy(fontSize = 13.sp),
                    color = secondaryColor,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.testTag("peer_ip_${peer.deviceCode}"),
                )
            }
        }
    }
}

private fun formatConversationTime(timestamp: Long): String {
    val now = Calendar.getInstance()
    val value = Calendar.getInstance().apply { timeInMillis = timestamp }
    return when {
        now.get(Calendar.YEAR) == value.get(Calendar.YEAR) &&
            now.get(Calendar.DAY_OF_YEAR) == value.get(Calendar.DAY_OF_YEAR) -> {
            SimpleDateFormat("HH:mm", Locale.getDefault()).format(Date(timestamp))
        }
        (now.clone() as Calendar).apply { add(Calendar.DAY_OF_YEAR, -1) }.let { yesterday ->
            yesterday.get(Calendar.YEAR) == value.get(Calendar.YEAR) &&
                yesterday.get(Calendar.DAY_OF_YEAR) == value.get(Calendar.DAY_OF_YEAR)
        } -> AppStrings.get(R.string.label_yesterday)
        now.get(Calendar.YEAR) == value.get(Calendar.YEAR) -> {
            SimpleDateFormat(AppStrings.get(R.string.date_pattern), Locale.getDefault()).format(Date(timestamp))
        }
        else -> SimpleDateFormat("yyyy/M/d", Locale.getDefault()).format(Date(timestamp))
    }
}
