package com.example.ui.components

import top.yukonga.miuix.kmp.theme.MiuixTheme

import com.example.R

import com.example.AppStrings

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Shield
import androidx.compose.material.icons.outlined.Warning
import top.yukonga.miuix.kmp.overlay.OverlayDialog
import top.yukonga.miuix.kmp.basic.Icon
import top.yukonga.miuix.kmp.basic.Surface
import top.yukonga.miuix.kmp.basic.Text
import top.yukonga.miuix.kmp.basic.Button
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
import com.example.ui.theme.BorderColor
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
    OverlayDialog(
        show = true,
        title = AppStrings.get(R.string.label_device_trust),
        onDismissRequest = onDismiss,
    ) {
        Column {
            Text(
                text = AppStrings.get(R.string.label_current_trust_status, peerName, trustLevelName(currentLevel)),
                style = MiuixTheme.textStyles.body2,
                color = MiuixTheme.colorScheme.onSurfaceVariantSummary,
            )
            Spacer(Modifier.height(12.dp))
            TrustOptionRow(
                title = AppStrings.get(R.string.label_normal_trust),
                selected = currentLevel == 1,
                onClick = {
                    onSelectNormal()
                    onDismiss()
                },
            )
            TrustOptionRow(
                title = AppStrings.get(R.string.label_full_trust),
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
                    text = AppStrings.get(R.string.action_remove_trust),
                    style = MiuixTheme.textStyles.body2,
                    color = MiuixTheme.colorScheme.error,
                    modifier = Modifier
                        .fillMaxWidth()
                        .clickable {
                            onRemove()
                            onDismiss()
                        }
                        .padding(vertical = 10.dp),
                )
            }
            Spacer(Modifier.height(12.dp))
            Button(onClick = onDismiss, modifier = Modifier.fillMaxWidth()) {
                Text(AppStrings.get(R.string.action_close))
            }
        }
    }
}

@Composable
private fun TrustOptionRow(
    title: String,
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
                style = MiuixTheme.textStyles.body2,
                fontWeight = FontWeight.Medium,
                color = if (enabled) {
                    MiuixTheme.colorScheme.onSurface
                } else {
                    MiuixTheme.colorScheme.onSurfaceVariantSummary.copy(alpha = 0.5f)
                },
            )
        }
        if (selected) {
            Icon(
                imageVector = Icons.Outlined.Check,
                contentDescription = null,
                tint = MiuixTheme.colorScheme.primary,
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
    val name = request.fromName.ifBlank { AppStrings.get(R.string.label_other_device) }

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
        BoxWithConstraints(
            modifier = Modifier
                .fillMaxSize()
                .background(Color.Black.copy(alpha = 0.32f))
                .padding(24.dp)
                .imePadding(),
            contentAlignment = Alignment.Center,
        ) {
            Surface(
                shape = HigShapes.dialog,
                color = MiuixTheme.colorScheme.surface,
                modifier = Modifier
                    .widthIn(max = 360.dp)
                    .fillMaxWidth()
                    .heightIn(max = maxHeight),
            ) {
                Column(
                    modifier = Modifier
                        .verticalScroll(rememberScrollState())
                        .padding(20.dp),
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Box(
                            modifier = Modifier
                                .size(36.dp)
                                .clip(RoundedCornerShape(999.dp))
                                .background(MiuixTheme.colorScheme.primary.copy(alpha = 0.12f)),
                            contentAlignment = Alignment.Center,
                        ) {
                            Icon(
                                imageVector = Icons.Outlined.Shield,
                                contentDescription = null,
                                tint = MiuixTheme.colorScheme.primary,
                                modifier = Modifier.size(18.dp),
                            )
                        }
                        Spacer(Modifier.width(12.dp))
                        Text(
                            text = AppStrings.get(R.string.label_full_trust_request),
                            style = MiuixTheme.textStyles.title4,
                            fontWeight = FontWeight.SemiBold,
                            modifier = Modifier.weight(1f),
                        )
                        Icon(
                            imageVector = Icons.Outlined.Close,
                            contentDescription = AppStrings.get(R.string.action_decline),
                            tint = MiuixTheme.colorScheme.onSurfaceVariantSummary,
                            modifier = Modifier
                                .size(18.dp)
                                .clickable(enabled = !submitting) { submit(false) },
                        )
                    }

                    Spacer(Modifier.height(16.dp))
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(HigShapes.small)
                            .background(MiuixTheme.colorScheme.surfaceVariant)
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
                                style = MiuixTheme.textStyles.body2,
                                fontWeight = FontWeight.Medium,
                            )
                            Text(
                                text = AppStrings.get(
                                    R.string.label_lan_device_with_ip,
                                    request.fromIp.ifBlank { AppStrings.get(R.string.label_unknown_address) },
                                ),
                                style = MiuixTheme.textStyles.footnote1,
                                color = MiuixTheme.colorScheme.onSurfaceVariantSummary,
                            )
                        }
                    }

                    Spacer(Modifier.height(16.dp))
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .border(
                                width = 1.dp,
                                color = MiuixTheme.colorScheme.error,
                                shape = HigShapes.small,
                            )
                            .padding(12.dp),
                    ) {
                        Icon(
                            imageVector = Icons.Outlined.Warning,
                            contentDescription = null,
                            tint = MiuixTheme.colorScheme.error,
                            modifier = Modifier.size(18.dp),
                        )
                        Spacer(Modifier.width(8.dp))
                        Column {
                            Text(
                                text = AppStrings.get(R.string.hint_can_read_all_files),
                                style = MiuixTheme.textStyles.body2,
                                fontWeight = FontWeight.SemiBold,
                            )
                            Spacer(Modifier.height(4.dp))
                            Text(
                                text = AppStrings.get(R.string.hint_will_access_all_files),
                                style = MiuixTheme.textStyles.footnote1,
                                color = MiuixTheme.colorScheme.onSurfaceVariantSummary,
                            )
                        }
                    }

                    Spacer(Modifier.height(20.dp))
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
                            style = MiuixTheme.textStyles.footnote1,
                            color = MiuixTheme.colorScheme.error,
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
                            color = MiuixTheme.colorScheme.surfaceVariant,
                            contentColor = MiuixTheme.colorScheme.onSurface,
                            modifier = Modifier
                                .weight(1f)
                                .height(40.dp),
                        ) {
                            Box(contentAlignment = Alignment.Center) {
                                Text(AppStrings.get(R.string.action_decline), style = MiuixTheme.textStyles.body2)
                            }
                        }
                        val confirmEnabled = code.length == 4 && !submitting
                        Surface(
                            onClick = { submit(true) },
                            enabled = confirmEnabled,
                            shape = HigShapes.small,
                            color = if (confirmEnabled) {
                                MiuixTheme.colorScheme.primary
                            } else {
                                MiuixTheme.colorScheme.surfaceVariant
                            },
                            contentColor = if (confirmEnabled) {
                                MiuixTheme.colorScheme.onPrimary
                            } else {
                                MiuixTheme.colorScheme.onSurfaceVariantSummary
                            },
                            modifier = Modifier
                                .weight(1f)
                                .height(40.dp),
                        ) {
                            Box(contentAlignment = Alignment.Center) {
                                Text(
                                    text = AppStrings.get(R.string.action_confirm_trust),
                                    style = MiuixTheme.textStyles.body2,
                                    fontWeight = FontWeight.Medium,
                                )
                            }
                        }
                    }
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
    val colors = MiuixTheme.colorScheme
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
                            color = if (active) colors.primary else BorderColor,
                            shape = HigShapes.small,
                        ),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(
                        text = code.getOrNull(index)?.toString().orEmpty(),
                        style = MiuixTheme.textStyles.title4,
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
private fun TrustProgress(fraction: Float, color: Color) {
    Box(
        modifier = Modifier
            .fillMaxWidth()
            .height(4.dp)
            .clip(RoundedCornerShape(999.dp))
            .background(MiuixTheme.colorScheme.surfaceVariant),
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

    OverlayDialog(
        show = true,
        title = AppStrings.get(R.string.label_full_trust_pairing),
        onDismissRequest = { if (waiting) onCancel() else onClose() },
    ) {
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            Text(
                text = if (waiting) {
                    AppStrings.get(R.string.hint_ask_peer_enter_code)
                } else {
                    AppStrings.get(R.string.status_pairing_failed)
                },
                style = MiuixTheme.textStyles.body2,
                color = MiuixTheme.colorScheme.onSurfaceVariantSummary,
                textAlign = TextAlign.Center,
            )
            if (waiting) {
                Spacer(Modifier.height(12.dp))
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(12.dp))
                        .background(MiuixTheme.colorScheme.surface)
                        .border(
                            1.dp,
                            MiuixTheme.colorScheme.dividerLine,
                            RoundedCornerShape(12.dp),
                        )
                        .padding(vertical = 12.dp),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(
                        text = state.code,
                        style = MiuixTheme.textStyles.title2,
                        fontWeight = FontWeight.SemiBold,
                        letterSpacing = 6.sp,
                        color = MiuixTheme.colorScheme.primary,
                    )
                }
                Spacer(Modifier.height(12.dp))
                TrustProgress(
                    fraction = 0.38f,
                    color = MiuixTheme.colorScheme.primary,
                )
                Spacer(Modifier.height(8.dp))
            }
            Text(
                text = if (waiting) AppStrings.get(R.string.status_waiting_peer_confirm) else state.message ?: AppStrings.get(R.string.status_pairing_failed),
                style = MiuixTheme.textStyles.footnote1,
                color = if (waiting) {
                    MiuixTheme.colorScheme.onSurfaceVariantSummary
                } else {
                    MiuixTheme.colorScheme.error
                },
                textAlign = TextAlign.Center,
            )
            Spacer(Modifier.height(16.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                if (waiting) {
                    Button(
                        onClick = onCancel,
                        modifier = Modifier.weight(1f),
                    ) { Text(AppStrings.get(R.string.action_cancel)) }
                    Button(
                        onClick = {
                            clipboard.setText(AnnotatedString(state.code))
                            copied = true
                        },
                        modifier = Modifier.weight(1f),
                    ) { Text(if (copied) AppStrings.get(R.string.status_copied) else AppStrings.get(R.string.action_copy_verification_code)) }
                } else {
                    Button(onClick = onClose, modifier = Modifier.fillMaxWidth()) {
                        Text(AppStrings.get(R.string.action_close))
                    }
                }
            }
        }
    }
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
                color = MiuixTheme.colorScheme.surface,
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
                                    MiuixTheme.colorScheme.primary.copy(alpha = 0.25f),
                                    RoundedCornerShape(999.dp),
                                ),
                        )
                        Box(
                            modifier = Modifier
                                .size(74.dp)
                                .border(
                                    1.dp,
                                    MiuixTheme.colorScheme.primary.copy(alpha = 0.5f),
                                    RoundedCornerShape(999.dp),
                                ),
                        )
                        Box(
                            modifier = Modifier
                                .size(52.dp)
                                .clip(RoundedCornerShape(999.dp))
                                .background(MiuixTheme.colorScheme.primary.copy(alpha = 0.12f))
                                .border(
                                    1.dp,
                                    MiuixTheme.colorScheme.primary,
                                    RoundedCornerShape(999.dp),
                                ),
                            contentAlignment = Alignment.Center,
                        ) {
                            Icon(
                                imageVector = Icons.Outlined.Check,
                                contentDescription = null,
                                tint = MiuixTheme.colorScheme.primary,
                                modifier = Modifier.size(26.dp),
                            )
                        }
                    }

                    Spacer(Modifier.height(16.dp))
                    Text(
                        text = AppStrings.get(R.string.status_pairing_success),
                        style = MiuixTheme.textStyles.title3,
                        fontWeight = FontWeight.SemiBold,
                        color = MiuixTheme.colorScheme.onSurface,
                    )
                    Spacer(Modifier.height(8.dp))
                    Text(
                        text = AppStrings.get(R.string.status_trust_established),
                        style = MiuixTheme.textStyles.body2,
                        color = MiuixTheme.colorScheme.onSurfaceVariantSummary,
                        textAlign = TextAlign.Center,
                    )
                    Spacer(Modifier.height(4.dp))
                    Text(
                        text = AppStrings.get(R.string.status_can_access_shared_files),
                        style = MiuixTheme.textStyles.footnote1,
                        color = MiuixTheme.colorScheme.onSurfaceVariantSummary,
                        textAlign = TextAlign.Center,
                    )

                    Spacer(Modifier.height(20.dp))
                    Surface(
                        onClick = onDone,
                        shape = HigShapes.small,
                        color = MiuixTheme.colorScheme.primary,
                        contentColor = MiuixTheme.colorScheme.onPrimary,
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(44.dp),
                    ) {
                        Box(contentAlignment = Alignment.Center) {
                            Text(
                                text = AppStrings.get(R.string.action_done),
                                style = MiuixTheme.textStyles.body2,
                                fontWeight = FontWeight.Medium,
                            )
                        }
                    }

                    onRemoveTrust?.let { remove ->
                        Spacer(Modifier.height(12.dp))
                        Text(
                            text = AppStrings.get(R.string.action_remove_trust),
                            style = MiuixTheme.textStyles.footnote1,
                            color = MiuixTheme.colorScheme.error,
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
    2 -> AppStrings.get(R.string.label_full_trust)
    1 -> AppStrings.get(R.string.label_normal_trust)
    else -> AppStrings.get(R.string.label_unknown_device)
}
