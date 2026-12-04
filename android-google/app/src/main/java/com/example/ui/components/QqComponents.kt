package com.example.ui.components

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.spring
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Computer
import androidx.compose.material.icons.filled.Smartphone
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.example.ui.theme.WeChatGreen
import com.example.ui.theme.HigShapes
import com.example.ui.theme.OfflineSlate
import com.example.ui.theme.OnlineGreen

@Composable
fun WeChatTopBar(
    title: String,
    modifier: Modifier = Modifier,
    onBack: (() -> Unit)? = null,
    backButtonModifier: Modifier = Modifier,
    actions: @Composable RowScope.() -> Unit = {},
) {
    Box(
        modifier = modifier
            .fillMaxWidth()
            .background(MaterialTheme.colorScheme.background)
            .statusBarsPadding()
            .height(52.dp),
    ) {
        if (onBack != null) {
            IconButton(
                onClick = onBack,
                modifier = backButtonModifier.align(Alignment.CenterStart),
            ) {
                Icon(
                    imageVector = Icons.AutoMirrored.Filled.ArrowBack,
                    contentDescription = "返回",
                    tint = MaterialTheme.colorScheme.onSurface,
                    modifier = Modifier.size(24.dp),
                )
            }
        }
        Text(
            text = title,
            fontSize = 17.sp,
            fontWeight = FontWeight.Normal,
            color = MaterialTheme.colorScheme.onSurface,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier
                .align(if (onBack == null) Alignment.Center else Alignment.CenterStart)
                .padding(
                    start = if (onBack == null) 88.dp else 50.dp,
                    end = if (onBack == null) 88.dp else 104.dp,
                ),
        )
        Row(
            modifier = Modifier.align(Alignment.CenterEnd),
            verticalAlignment = Alignment.CenterVertically,
            content = actions,
        )
    }
}

@Composable
fun QqAvatar(
    nickname: String,
    platform: String,
    isOnline: Boolean,
    size: Dp = 50.dp,
    showStatusDot: Boolean = true,
    modifier: Modifier = Modifier,
) {
    val isDesktop = platform.contains("win", ignoreCase = true) ||
        platform.contains("desktop", ignoreCase = true) ||
        platform.contains("pc", ignoreCase = true)
    val isAndroid = platform.contains("android", ignoreCase = true)

    Box(modifier = modifier.size(size)) {
        Box(
            modifier = Modifier
                .matchParentSize()
                .clip(RoundedCornerShape(4.dp))
                .background(if (isOnline) WeChatGreen else OfflineSlate),
            contentAlignment = Alignment.Center,
        ) {
            val initial = nickname.trim().firstOrNull()?.uppercaseChar()?.toString()
            if (isDesktop) {
                Icon(
                    imageVector = Icons.Filled.Computer,
                    contentDescription = "桌面设备头像",
                    tint = Color.White,
                    modifier = Modifier.size(size * 0.52f),
                )
            } else if (isAndroid) {
                Icon(
                    imageVector = Icons.Filled.Smartphone,
                    contentDescription = "安卓设备头像",
                    tint = Color.White,
                    modifier = Modifier.size(size * 0.52f),
                )
            } else if (!initial.isNullOrBlank()) {
                Text(
                    text = initial,
                    color = Color.White,
                    fontWeight = FontWeight.Bold,
                    fontSize = (size.value * 0.4f).sp,
                )
            } else {
                Icon(
                    imageVector = Icons.Filled.Smartphone,
                    contentDescription = "设备头像",
                    tint = Color.White,
                    modifier = Modifier.size(size * 0.52f),
                )
            }
        }

        if (showStatusDot) {
            val dotSize = (size * 0.28f).coerceAtLeast(12.dp).coerceAtMost(16.dp)
            Box(
                modifier = Modifier
                    .align(Alignment.BottomEnd)
                    .offset(x = 2.dp, y = 2.dp)
                    .size(dotSize)
                    .clip(CircleShape)
                    .background(if (isOnline) OnlineGreen else OfflineSlate)
                    .border(2.dp, MaterialTheme.colorScheme.surface, CircleShape),
            )
        }
    }
}

@Composable
fun CompactTextField(
    value: String,
    onValueChange: (String) -> Unit,
    placeholder: String,
    modifier: Modifier = Modifier,
    leadingIcon: (@Composable () -> Unit)? = null,
) {
    BasicTextField(
        value = value,
        onValueChange = onValueChange,
        singleLine = true,
        textStyle = MaterialTheme.typography.bodyMedium.copy(
            color = MaterialTheme.colorScheme.onSurface,
        ),
        cursorBrush = SolidColor(MaterialTheme.colorScheme.primary),
        modifier = modifier
            .height(38.dp)
            .clip(RoundedCornerShape(4.dp))
            .background(MaterialTheme.colorScheme.surface)
            .padding(horizontal = 12.dp),
        decorationBox = { innerTextField ->
            Row(
                modifier = Modifier.fillMaxSize(),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                leadingIcon?.let { icon ->
                    icon()
                    Spacer(Modifier.width(8.dp))
                }
                Box(modifier = Modifier.weight(1f)) {
                    if (value.isEmpty()) {
                        Text(
                            text = placeholder,
                            style = MaterialTheme.typography.bodyMedium,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            maxLines = 1,
                        )
                    }
                    innerTextField()
                }
            }
        },
    )
}

@Composable
fun HigAlertDialog(
    title: String,
    onDismiss: () -> Unit,
    confirmText: String,
    onConfirm: () -> Unit,
    confirmEnabled: Boolean = true,
    dismissText: String? = "取消",
    content: @Composable () -> Unit,
) {
    val interactionSource = remember { MutableInteractionSource() }
    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false),
    ) {
        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(Color.Black.copy(alpha = 0.4f))
                .clickable(onClick = onDismiss),
            contentAlignment = Alignment.Center,
        ) {
            AnimatedVisibility(
                visible = true,
                enter = fadeIn(animationSpec = spring(stiffness = 300f, dampingRatio = 0.6f)) +
                    scaleIn(initialScale = 0.94f, animationSpec = spring(stiffness = 300f, dampingRatio = 0.6f)),
                exit = fadeOut(animationSpec = spring(stiffness = 300f, dampingRatio = 0.6f)) +
                    scaleOut(animationSpec = spring(stiffness = 300f, dampingRatio = 0.6f)),
            ) {
                Surface(
                    shape = HigShapes.dialog,
                    color = MaterialTheme.colorScheme.surface,
                    shadowElevation = 0.dp,
                    modifier = Modifier
                        .padding(24.dp)
                        .widthIn(max = 320.dp)
                        .clickable(interactionSource = interactionSource, indication = null) {},
                ) {
                    Column(
                        modifier = Modifier.padding(24.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(16.dp),
                    ) {
                        Text(
                            text = title,
                            style = MaterialTheme.typography.titleMedium,
                            textAlign = TextAlign.Center,
                        )
                        content()
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            if (dismissText != null) {
                                TextButton(
                                    onClick = onDismiss,
                                    modifier = Modifier.weight(1f),
                                    shape = HigShapes.control,
                                ) {
                                    Text(dismissText)
                                }
                            }
                            Button(
                                onClick = onConfirm,
                                enabled = confirmEnabled,
                                modifier = Modifier.weight(1f),
                                shape = HigShapes.control,
                                colors = ButtonDefaults.buttonColors(
                                    containerColor = MaterialTheme.colorScheme.primary,
                                ),
                            ) {
                                Text(confirmText)
                            }
                        }
                    }
                }
            }
        }
    }
}
