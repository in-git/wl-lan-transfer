package com.example.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Shield
import androidx.compose.material.icons.outlined.Warning
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.example.network.AbsoluteTrustState
import com.example.network.AbsoluteTrustStatus
import com.example.network.IncomingTrustRequest
import com.example.ui.components.hig.HigAvatar
import com.example.ui.theme.HigMono
import com.example.ui.theme.HigShapes
import kotlinx.coroutines.delay

/** 设备信任级别选择 */
@Composable
fun TrustLevelDialog(
    peerName: String,
    currentLevel: Int,
    canPair: Boolean,
    onDismiss: () -> Unit,
    onSelectNormal: () -> Unit,
    onSelectAbsolute: () -> Unit,
    onRemove: () -> Unit,
) {
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("设备信任") },
        text = {
            Column {
                Text(
                    text = "「$peerName」当前为${trustLevelName(currentLevel)}",
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                Spacer(Modifier.height(12.dp))
                TrustOptionRow(
                    title = "普通信任",
                    subtitle = "发送文件时无需确认",
                    selected = currentLevel == 1,
                    onClick = {
                        onSelectNormal()
                        onDismiss()
                    },
                )
                TrustOptionRow(
                    title = "绝对信任",
                    subtitle = if (canPair) {
                        "需对方输入 4 位验证码确认"
                    } else {
                        "对方离线，暂时无法配对"
                    },
                    selected = currentLevel == 2,
                    enabled = canPair,
                    onClick = {
                        onSelectAbsolute()
                        onDismiss()
                    },
                )
                if (currentLevel > 0) {
                    Spacer(Modifier.height(4.dp))
                    Text(
                        text = "取消信任",
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.error,
                        modifier = Modifier
                            .fillMaxWidth()
                            .clickable {
                                onRemove()
                                onDismiss()
                            }
                            .padding(vertical = 10.dp),
                    )
                }
            }
        },
        confirmButton = {
            TextButton(onClick = onDismiss) { Text("关闭") }
        },
    )
}

@Composable
private fun TrustOptionRow(
    title: String,
    subtitle: String,
    selected: Boolean,
    enabled: Boolean = true,
    onClick: () -> Unit,
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .then(if (enabled) Modifier.clickable(onClick = onClick) else Modifier)
            .padding(vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(modifier = Modifier.weight(1f)) {
            Text(
                text = title,
                style = MaterialTheme.typography.bodyMedium,
                fontWeight = FontWeight.Medium,
                color = if (enabled) {
                    MaterialTheme.colorScheme.onSurface
                } else {
                    MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.5f)
                },
            )
            Text(
                text = subtitle,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        if (selected) {
            Icon(
                imageVector = Icons.Outlined.Check,
                contentDescription = null,
                tint = MaterialTheme.colorScheme.primary,
                modifier = Modifier.size(18.dp),
            )
        }
    }
}

/** 收到绝对信任请求：提示文件访问风险并输入对方设备上显示的验证码 */
@Composable
fun IncomingTrustDialog(
    request: IncomingTrustRequest,
    onSubmit: (code: String, accept: Boolean, onResult: (String?) -> Unit) -> Unit,
) {
    var code by remember { mutableStateOf("") }
    var error by remember { mutableStateOf<String?>(null) }
    var submitting by remember { mutableStateOf(false) }
    val focusRequester = remember { FocusRequester() }
    val name = request.fromName.ifBlank { "对方设备" }

    LaunchedEffect(request.requestId) {
        code = ""
        error = null
        submitting = false
        focusRequester.requestFocus()
    }

    fun submit(accept: Boolean) {
        if (submitting) return
        submitting = true
        error = null
        onSubmit(code, accept) { message ->
            submitting = false
            if (message != null) error = message
        }
    }

    Dialog(
        onDismissRequest = { submit(false) },
        properties = DialogProperties(usePlatformDefaultWidth = false),
    ) {
        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(Color.Black.copy(alpha = 0.32f))
                .padding(24.dp),
            contentAlignment = Alignment.Center,
        ) {
            Surface(
                shape = HigShapes.dialog,
                color = MaterialTheme.colorScheme.surface,
                modifier = Modifier
                    .widthIn(max = 360.dp)
                    .fillMaxWidth(),
            ) {
                Column(modifier = Modifier.padding(20.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Box(
                            modifier = Modifier
                                .size(36.dp)
                                .clip(RoundedCornerShape(999.dp))
                                .background(MaterialTheme.colorScheme.primary.copy(alpha = 0.12f)),
                            contentAlignment = Alignment.Center,
                        ) {
                            Icon(
                                imageVector = Icons.Outlined.Shield,
                                contentDescription = null,
                                tint = MaterialTheme.colorScheme.primary,
                                modifier = Modifier.size(18.dp),
                            )
                        }
                        Spacer(Modifier.width(12.dp))
                        Text(
                            text = "绝对信任请求",
                            style = MaterialTheme.typography.titleMedium,
                            fontWeight = FontWeight.SemiBold,
                            modifier = Modifier.weight(1f),
                        )
                        Icon(
                            imageVector = Icons.Outlined.Close,
                            contentDescription = "拒绝",
                            tint = MaterialTheme.colorScheme.onSurfaceVariant,
                            modifier = Modifier
                                .size(18.dp)
                                .clickable(enabled = !submitting) { submit(false) },
                        )
                    }

                    Spacer(Modifier.height(12.dp))
                    TrustSteps(active = 2)

                    Spacer(Modifier.height(16.dp))
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(HigShapes.small)
                            .background(MaterialTheme.colorScheme.surfaceVariant)
                            .padding(12.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        HigAvatar(
                            nickname = name,
                            platform = "desktop",
                            isOnline = true,
                            size = 40.dp,
                            showStatusDot = false,
                        )
                        Spacer(Modifier.width(12.dp))
                        Column {
                            Text(
                                text = name,
                                style = MaterialTheme.typography.bodyMedium,
                                fontWeight = FontWeight.Medium,
                            )
                            Text(
                                text = "局域网设备 · ${request.fromIp.ifBlank { "未知地址" }}",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                    }

                    Spacer(Modifier.height(16.dp))
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .border(
                                width = 1.dp,
                                color = MaterialTheme.colorScheme.error,
                                shape = HigShapes.small,
                            )
                            .padding(12.dp),
                    ) {
                        Icon(
                            imageVector = Icons.Outlined.Warning,
                            contentDescription = null,
                            tint = MaterialTheme.colorScheme.error,
                            modifier = Modifier.size(18.dp),
                        )
                        Spacer(Modifier.width(8.dp))
                        Column {
                            Text(
                                text = "将能读取您设备上所有的文件",
                                style = MaterialTheme.typography.bodyMedium,
                                fontWeight = FontWeight.SemiBold,
                            )
                            Spacer(Modifier.height(4.dp))
                            Text(
                                text = "建立绝对信任后，「$name」无需确认即可访问本机的相册、文档等全部文件。请仅在完全信任该设备时继续。",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                    }

                    Spacer(Modifier.height(20.dp))
                    Text(
                        text = "输入对方设备上显示的 4 位验证码",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    Spacer(Modifier.height(8.dp))
                    TrustCodeInput(
                        code = code,
                        onCodeChange = { value ->
                            code = value.filter { it.isDigit() }.take(4)
                            error = null
                        },
                        focusRequester = focusRequester,
                    )
                    if (error != null) {
                        Spacer(Modifier.height(8.dp))
                        Text(
                            text = error.orEmpty(),
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.error,
                            textAlign = TextAlign.Center,
                            modifier = Modifier.fillMaxWidth(),
                        )
                    }

                    Spacer(Modifier.height(20.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Surface(
                            onClick = { submit(false) },
                            enabled = !submitting,
                            shape = HigShapes.small,
                            color = MaterialTheme.colorScheme.surfaceVariant,
                            contentColor = MaterialTheme.colorScheme.onSurface,
                            modifier = Modifier
                                .weight(1f)
                                .height(40.dp),
                        ) {
                            Box(contentAlignment = Alignment.Center) {
                                Text("拒绝", style = MaterialTheme.typography.bodyMedium)
                            }
                        }
                        val confirmEnabled = code.length == 4 && !submitting
                        Surface(
                            onClick = { submit(true) },
                            enabled = confirmEnabled,
                            shape = HigShapes.small,
                            color = if (confirmEnabled) {
                                MaterialTheme.colorScheme.primary
                            } else {
                                MaterialTheme.colorScheme.surfaceVariant
                            },
                            contentColor = if (confirmEnabled) {
                                MaterialTheme.colorScheme.onPrimary
                            } else {
                                MaterialTheme.colorScheme.onSurfaceVariant
                            },
                            modifier = Modifier
                                .weight(1f)
                                .height(40.dp),
                        ) {
                            Box(contentAlignment = Alignment.Center) {
                                Text(
                                    text = "确认信任",
                                    style = MaterialTheme.typography.bodyMedium,
                                    fontWeight = FontWeight.Medium,
                                )
                            }
                        }
                    }

                    Spacer(Modifier.height(12.dp))
                    Text(
                        text = "验证码需与对方设备上显示的保持一致",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        textAlign = TextAlign.Center,
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
            }
        }
    }
}

/** 4 位验证码输入：数字居中显示，透明输入框覆盖在 4 个格子上 */
@Composable
private fun TrustCodeInput(
    code: String,
    onCodeChange: (String) -> Unit,
    focusRequester: FocusRequester,
) {
    val colors = MaterialTheme.colorScheme
    Box(modifier = Modifier.fillMaxWidth()) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            repeat(4) { index ->
                val active = index == code.length.coerceAtMost(3)
                Box(
                    modifier = Modifier
                        .weight(1f)
                        .height(48.dp)
                        .clip(HigShapes.small)
                        .background(colors.surfaceVariant)
                        .border(
                            width = 1.dp,
                            color = if (active) colors.primary else colors.outline,
                            shape = HigShapes.small,
                        ),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(
                        text = code.getOrNull(index)?.toString().orEmpty(),
                        style = MaterialTheme.typography.titleMedium,
                        fontFamily = HigMono,
                        textAlign = TextAlign.Center,
                        color = colors.onSurface,
                    )
                }
            }
        }
        BasicTextField(
            value = code,
            onValueChange = onCodeChange,
            singleLine = true,
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.NumberPassword),
            cursorBrush = SolidColor(Color.Transparent),
            textStyle = TextStyle(color = Color.Transparent),
            modifier = Modifier
                .matchParentSize()
                .focusRequester(focusRequester),
            decorationBox = { innerTextField ->
                Box(modifier = Modifier.fillMaxSize()) { innerTextField() }
            },
        )
    }
}

@Composable
private fun TrustSteps(active: Int) {
    Row(
        horizontalArrangement = Arrangement.spacedBy(6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        listOf("发起", "验证", "完成").forEachIndexed { index, label ->
            val step = index + 1
            val isActive = step == active
            val isDone = step < active
            Box(
                modifier = Modifier
                    .clip(RoundedCornerShape(999.dp))
                    .background(
                        if (isActive) MaterialTheme.colorScheme.primaryContainer
                        else Color.Transparent
                    )
                    .border(
                        1.dp,
                        if (isActive) MaterialTheme.colorScheme.primary
                        else MaterialTheme.colorScheme.outlineVariant,
                        RoundedCornerShape(999.dp),
                    )
                    .padding(horizontal = 10.dp, vertical = 4.dp),
            ) {
                Text(
                    text = label,
                    style = MaterialTheme.typography.labelSmall,
                    color = when {
                        isActive -> MaterialTheme.colorScheme.primary
                        isDone -> MaterialTheme.colorScheme.onSurface
                        else -> MaterialTheme.colorScheme.onSurfaceVariant
                    },
                )
            }
        }
    }
}

@Composable
private fun TrustProgress(fraction: Float, color: Color) {
    Box(
        modifier = Modifier
            .fillMaxWidth()
            .height(4.dp)
            .clip(RoundedCornerShape(999.dp))
            .background(MaterialTheme.colorScheme.surfaceVariant),
    ) {
        Box(
            modifier = Modifier
                .fillMaxWidth(fraction.coerceIn(0f, 1f))
                .height(4.dp)
                .clip(RoundedCornerShape(999.dp))
                .background(color),
        )
    }
}

/** 本机发起的绝对信任配对：展示验证码并等待对方确认 */
@Composable
fun AbsoluteTrustDialog(
    state: AbsoluteTrustState,
    onCancel: () -> Unit,
    onClose: () -> Unit,
    onRemoveTrust: (() -> Unit)? = null,
) {
    if (state.status == AbsoluteTrustStatus.SUCCESS) {
        TrustSuccessDialog(
            peerName = state.peerName,
            onDone = onClose,
            onRemoveTrust = onRemoveTrust,
        )
        return
    }
    val waiting = state.status == AbsoluteTrustStatus.WAITING
    val clipboard = LocalClipboardManager.current
    var copied by remember { mutableStateOf(false) }

    LaunchedEffect(state.requestId) { copied = false }
    LaunchedEffect(copied) {
        if (copied) {
            delay(1500)
            copied = false
        }
    }

    AlertDialog(
        onDismissRequest = { if (waiting) onCancel() else onClose() },
        title = { Text("绝对信任配对") },
        text = {
            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                TrustSteps(active = 2)
                Spacer(Modifier.height(16.dp))
                Text(
                    text = if (waiting) {
                        "请让「${state.peerName}」在设备上输入以下验证码"
                    } else {
                        "未能与「${state.peerName}」建立绝对信任"
                    },
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    textAlign = TextAlign.Center,
                )
                if (waiting) {
                    Spacer(Modifier.height(12.dp))
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(12.dp))
                            .background(MaterialTheme.colorScheme.surface)
                            .border(
                                1.dp,
                                MaterialTheme.colorScheme.outlineVariant,
                                RoundedCornerShape(12.dp),
                            )
                            .padding(vertical = 12.dp),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(
                            text = state.code,
                            style = MaterialTheme.typography.headlineMedium,
                            fontWeight = FontWeight.SemiBold,
                            letterSpacing = 6.sp,
                            color = MaterialTheme.colorScheme.primary,
                        )
                    }
                    Spacer(Modifier.height(12.dp))
                    TrustProgress(
                        fraction = 0.38f,
                        color = MaterialTheme.colorScheme.primary,
                    )
                    Spacer(Modifier.height(8.dp))
                }
                Text(
                    text = if (waiting) "等待对方确认…" else state.message ?: "配对失败",
                    style = MaterialTheme.typography.bodySmall,
                    color = if (waiting) {
                        MaterialTheme.colorScheme.onSurfaceVariant
                    } else {
                        MaterialTheme.colorScheme.error
                    },
                    textAlign = TextAlign.Center,
                )
            }
        },
        confirmButton = {
            if (waiting) {
                TextButton(
                    onClick = {
                        clipboard.setText(AnnotatedString(state.code))
                        copied = true
                    },
                ) { Text(if (copied) "已复制" else "复制验证码") }
            } else {
                TextButton(onClick = onClose) { Text("关闭") }
            }
        },
        dismissButton = {
            if (waiting) {
                TextButton(onClick = onCancel) { Text("取消") }
            }
        },
    )
}

/** 配对成功的极简结果页 */
@Composable
private fun TrustSuccessDialog(
    peerName: String,
    onDone: () -> Unit,
    onRemoveTrust: (() -> Unit)?,
) {
    Dialog(
        onDismissRequest = onDone,
        properties = DialogProperties(usePlatformDefaultWidth = false),
    ) {
        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(Color.Black.copy(alpha = 0.32f))
                .padding(24.dp),
            contentAlignment = Alignment.Center,
        ) {
            Surface(
                shape = HigShapes.dialog,
                color = MaterialTheme.colorScheme.surface,
                modifier = Modifier
                    .widthIn(max = 340.dp)
                    .fillMaxWidth(),
            ) {
                Column(
                    modifier = Modifier.padding(24.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    Box(
                        modifier = Modifier.size(96.dp),
                        contentAlignment = Alignment.Center,
                    ) {
                        Box(
                            modifier = Modifier
                                .size(96.dp)
                                .border(
                                    1.dp,
                                    MaterialTheme.colorScheme.primary.copy(alpha = 0.25f),
                                    RoundedCornerShape(999.dp),
                                ),
                        )
                        Box(
                            modifier = Modifier
                                .size(74.dp)
                                .border(
                                    1.dp,
                                    MaterialTheme.colorScheme.primary.copy(alpha = 0.5f),
                                    RoundedCornerShape(999.dp),
                                ),
                        )
                        Box(
                            modifier = Modifier
                                .size(52.dp)
                                .clip(RoundedCornerShape(999.dp))
                                .background(MaterialTheme.colorScheme.primary.copy(alpha = 0.12f))
                                .border(
                                    1.dp,
                                    MaterialTheme.colorScheme.primary,
                                    RoundedCornerShape(999.dp),
                                ),
                            contentAlignment = Alignment.Center,
                        ) {
                            Icon(
                                imageVector = Icons.Outlined.Check,
                                contentDescription = null,
                                tint = MaterialTheme.colorScheme.primary,
                                modifier = Modifier.size(26.dp),
                            )
                        }
                    }

                    Spacer(Modifier.height(16.dp))
                    Text(
                        text = "配对成功",
                        style = MaterialTheme.typography.titleLarge,
                        fontWeight = FontWeight.SemiBold,
                        color = MaterialTheme.colorScheme.onSurface,
                    )
                    Spacer(Modifier.height(8.dp))
                    Text(
                        text = "已与「$peerName」建立绝对信任",
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        textAlign = TextAlign.Center,
                    )
                    Spacer(Modifier.height(4.dp))
                    Text(
                        text = "现在可访问对方共享的文件",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        textAlign = TextAlign.Center,
                    )

                    Spacer(Modifier.height(20.dp))
                    Surface(
                        onClick = onDone,
                        shape = HigShapes.small,
                        color = MaterialTheme.colorScheme.primary,
                        contentColor = MaterialTheme.colorScheme.onPrimary,
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(44.dp),
                    ) {
                        Box(contentAlignment = Alignment.Center) {
                            Text(
                                text = "完成",
                                style = MaterialTheme.typography.bodyMedium,
                                fontWeight = FontWeight.Medium,
                            )
                        }
                    }

                    onRemoveTrust?.let { remove ->
                        Spacer(Modifier.height(12.dp))
                        Text(
                            text = "取消信任",
                            style = MaterialTheme.typography.labelMedium,
                            color = MaterialTheme.colorScheme.error,
                            modifier = Modifier
                                .clickable {
                                    remove()
                                    onDone()
                                }
                                .padding(vertical = 8.dp),
                        )
                    }
                }
            }
        }
    }
}

fun trustLevelName(level: Int): String = when (level) {
    2 -> "绝对信任"
    1 -> "普通信任"
    else -> "陌生设备"
}
