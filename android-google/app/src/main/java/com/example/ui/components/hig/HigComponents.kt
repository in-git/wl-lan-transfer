package com.example.ui.components.hig

import top.yukonga.miuix.kmp.theme.MiuixTheme

import com.example.R

import com.example.AppStrings

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.automirrored.outlined.KeyboardArrowRight
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Computer
import androidx.compose.material.icons.outlined.Person
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material.icons.outlined.Smartphone
import top.yukonga.miuix.kmp.basic.HorizontalDivider
import top.yukonga.miuix.kmp.basic.Icon
import top.yukonga.miuix.kmp.basic.Surface
import top.yukonga.miuix.kmp.basic.Switch
import top.yukonga.miuix.kmp.basic.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.ui.theme.BorderColor
import com.example.ui.theme.HigMono
import com.example.ui.theme.HigShapes

// ─── Toolbar ──────────────────────────────────────────────

@Composable
fun HigToolbar(
    title: String,
    modifier: Modifier = Modifier,
    onBack: (() -> Unit)? = null,
    backButtonModifier: Modifier = Modifier,
    leading: (@Composable () -> Unit)? = null,
    trailing: @Composable RowScope.() -> Unit = {},
) {
    Column(
        modifier = modifier
            .fillMaxWidth()
            .background(MiuixTheme.colorScheme.background.copy(alpha = 0.94f)),
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .statusBarsPadding()
                .height(48.dp)
                .padding(horizontal = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (onBack != null) {
                HigIconButton(
                    icon = Icons.AutoMirrored.Outlined.ArrowBack,
                    contentDescription = AppStrings.get(R.string.action_back),
                    onClick = onBack,
                    modifier = backButtonModifier,
                )
                Spacer(Modifier.width(4.dp))
            }
            leading?.invoke()
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = title,
                    style = MiuixTheme.textStyles.body2,
                    color = MiuixTheme.colorScheme.onBackground,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(4.dp),
                content = trailing,
            )
        }
        HorizontalDivider(thickness = 0.5.dp, color = BorderColor)
    }
}

// ─── Large Title ──────────────────────────────────────────

@Composable
fun HigLargeTitle(
    title: String,
    modifier: Modifier = Modifier,
    subtitle: String? = null,
    trailing: @Composable RowScope.() -> Unit = {},
) {
    Row(
        modifier = modifier
            .fillMaxWidth()
            .padding(start = 20.dp, end = 20.dp, top = 12.dp, bottom = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(modifier = Modifier.weight(1f)) {
            Text(
                text = title,
                style = MiuixTheme.textStyles.body2,
                color = MiuixTheme.colorScheme.onBackground,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            if (!subtitle.isNullOrBlank()) {
                Text(
                    text = subtitle,
                    style = MiuixTheme.textStyles.body2.copy(fontFamily = HigMono),
                    color = MiuixTheme.colorScheme.onSurfaceVariantSummary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
            content = trailing,
        )
    }
}

// ─── Icon Button ──────────────────────────────────────────

@Composable
fun HigIconButton(
    icon: ImageVector,
    contentDescription: String?,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    tint: Color = MiuixTheme.colorScheme.onSurfaceVariantSummary,
    enabled: Boolean = true,
    containerSize: Dp = 32.dp,
    iconSize: Dp = 20.dp,
    touchTarget: Dp = 44.dp,
) {
    Box(
        modifier = modifier
            .size(maxOf(containerSize, touchTarget))
            .clip(HigShapes.small)
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        Icon(
            imageVector = icon,
            contentDescription = contentDescription,
            tint = if (enabled) tint else tint.copy(alpha = 0.4f),
            modifier = Modifier.size(iconSize),
        )
    }
}

// ─── Button ───────────────────────────────────────────────

enum class HigButtonVariant { Primary, Secondary, Outline, Ghost, Destructive, Link }

enum class HigButtonSize(val height: Dp, val fontSize: Float) {
    Xs(28.dp, 15.5f),
    Sm(32.dp, 15.5f),
    Default(38.dp, 15.5f),
    Lg(44.dp, 15.5f),
}

@Composable
fun HigButton(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    variant: HigButtonVariant = HigButtonVariant.Primary,
    size: HigButtonSize = HigButtonSize.Default,
    enabled: Boolean = true,
    leadingIcon: ImageVector? = null,
) {
    val colors = MiuixTheme.colorScheme
    val container = when (variant) {
        HigButtonVariant.Primary -> colors.primary
        HigButtonVariant.Secondary -> colors.surfaceVariant
        HigButtonVariant.Outline -> colors.background
        HigButtonVariant.Ghost -> Color.Transparent
        HigButtonVariant.Destructive -> colors.error.copy(alpha = 0.1f)
        HigButtonVariant.Link -> Color.Transparent
    }
    val contentColor = when (variant) {
        HigButtonVariant.Primary -> colors.onPrimary
        HigButtonVariant.Secondary -> colors.onSurface
        HigButtonVariant.Outline -> colors.onSurface
        HigButtonVariant.Ghost -> colors.primary
        HigButtonVariant.Destructive -> colors.error
        HigButtonVariant.Link -> colors.primary
    }
    val border = when (variant) {
        HigButtonVariant.Outline -> BorderStroke(0.5.dp, BorderColor)
        else -> null
    }

    Surface(
        onClick = onClick,
        enabled = enabled,
        shape = HigShapes.small,
        color = container,
        contentColor = contentColor,
        border = border,
        modifier = modifier.height(size.height),
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 14.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            if (leadingIcon != null) {
                Icon(
                    imageVector = leadingIcon,
                    contentDescription = null,
                    modifier = Modifier.size(16.dp),
                )
            }
            Text(
                text = text,
                fontSize = size.fontSize.sp,
                fontWeight = FontWeight.Normal,
                maxLines = 1,
            )
        }
    }
}

// ─── Grouped List ─────────────────────────────────────────

@Composable
fun HigSectionLabel(
    text: String,
    modifier: Modifier = Modifier,
) {
    Text(
        text = text,
        style = MiuixTheme.textStyles.body2,
        color = MiuixTheme.colorScheme.onSurfaceVariantSummary,
        modifier = modifier.padding(start = 4.dp, top = 8.dp, bottom = 6.dp),
    )
}

@Composable
fun HigListSection(
    modifier: Modifier = Modifier,
    header: String? = null,
    content: @Composable ColumnScope.() -> Unit,
) {
    Column(modifier = modifier.fillMaxWidth()) {
        if (header != null) {
            HigSectionLabel(text = header)
        }
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .clip(HigShapes.large)
                .background(MiuixTheme.colorScheme.surface)
                .border(0.5.dp, BorderColor, HigShapes.large),
            content = content,
        )
    }
}

@Composable
fun HigListRow(
    title: String,
    modifier: Modifier = Modifier,
    onClick: (() -> Unit)? = null,
    leading: (@Composable () -> Unit)? = null,
    trailing: (@Composable RowScope.() -> Unit)? = null,
    showChevron: Boolean = false,
    minHeight: Dp = 56.dp,
) {
    val rowModifier = modifier
        .fillMaxWidth()
        .heightIn(min = minHeight)
    val clickableModifier = if (onClick != null) {
        rowModifier.clickable(role = Role.Button, onClick = onClick)
    } else {
        rowModifier
    }
    Row(
        modifier = clickableModifier.padding(horizontal = 14.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (leading != null) {
            leading()
            Spacer(Modifier.width(12.dp))
        }
        Column(modifier = Modifier.weight(1f)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    text = title,
                    style = MiuixTheme.textStyles.headline2,
                    color = MiuixTheme.colorScheme.onSurface,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
        if (trailing != null) {
            Spacer(Modifier.width(8.dp))
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                content = trailing,
            )
        }
        if (showChevron) {
            Icon(
                imageVector = Icons.AutoMirrored.Outlined.KeyboardArrowRight,
                contentDescription = null,
                tint = MiuixTheme.colorScheme.onSurfaceVariantSummary.copy(alpha = 0.7f),
                modifier = Modifier
                    .padding(start = 6.dp)
                    .size(16.dp),
            )
        }
    }
}

@Composable
fun HigInsetDivider(
    modifier: Modifier = Modifier,
    insetStart: Dp = 14.dp,
) {
    HorizontalDivider(
        modifier = modifier.padding(start = insetStart),
        thickness = 0.5.dp,
        color = BorderColor,
    )
}

// ─── Avatar / Badge ───────────────────────────────────────

@Composable
fun HigAvatar(
    nickname: String,
    platform: String,
    isOnline: Boolean,
    modifier: Modifier = Modifier,
    size: Dp = 44.dp,
    showStatusDot: Boolean = true,
    muted: Boolean = false,
    isSelf: Boolean = false,
) {
    val colors = MiuixTheme.colorScheme
    val accent = if (muted) com.example.ui.theme.HigOfflineGray else colors.primary
    val isDesktop = platform.contains("win", true) ||
        platform.contains("desktop", true) ||
        platform.contains("pc", true)
    val isAndroid = platform.contains("android", true)
    val initial = nickname.trim().firstOrNull()?.uppercaseChar()?.toString()

    Box(modifier = modifier.size(size)) {
        Box(
            modifier = Modifier
                .matchParentSize()
                .clip(CircleShape)
                .background(if (isSelf) accent else accent.copy(alpha = 0.12f)),
            contentAlignment = Alignment.Center,
        ) {
            when {
                isSelf && !initial.isNullOrBlank() -> Text(
                    text = initial,
                    color = colors.onPrimary,
                    fontWeight = FontWeight.SemiBold,
                    fontSize = (size.value * 0.4f).sp,
                )

                isSelf -> Icon(
                    imageVector = Icons.Outlined.Person,
                    contentDescription = AppStrings.get(R.string.label_me),
                    tint = colors.onPrimary,
                    modifier = Modifier.size(size * 0.48f),
                )

                isDesktop -> Icon(
                    imageVector = Icons.Outlined.Computer,
                    contentDescription = AppStrings.get(R.string.label_desktop_device),
                    tint = accent,
                    modifier = Modifier.size(size * 0.48f),
                )

                isAndroid -> Icon(
                    imageVector = Icons.Outlined.Smartphone,
                    contentDescription = AppStrings.get(R.string.label_android_device),
                    tint = accent,
                    modifier = Modifier.size(size * 0.48f),
                )

                !initial.isNullOrBlank() -> Text(
                    text = initial,
                    color = accent,
                    fontWeight = FontWeight.SemiBold,
                    fontSize = (size.value * 0.36f).sp,
                )

                else -> Icon(
                    imageVector = Icons.Outlined.Smartphone,
                    contentDescription = AppStrings.get(R.string.label_device),
                    tint = accent,
                    modifier = Modifier.size(size * 0.48f),
                )
            }
        }
        if (showStatusDot) {
            val dotSize = (size * 0.28f).coerceAtLeast(10.dp).coerceAtMost(13.dp)
            val dotBorderColor = if (muted) colors.surfaceVariant else colors.surface
            Box(
                modifier = Modifier
                    .align(Alignment.BottomEnd)
                    .offset(x = 2.dp, y = 2.dp)
                    .size(dotSize)
                    .clip(CircleShape)
                    .background(if (isOnline) com.example.ui.theme.HigOnlineGreen else com.example.ui.theme.HigOfflineGray)
                    .border(2.dp, dotBorderColor, CircleShape),
            )
        }
    }
}

@Composable
fun HigUnreadBadge(
    count: Int,
    modifier: Modifier = Modifier,
    size: Dp = 18.dp,
) {
    if (count <= 0) return
    Box(
        modifier = modifier
            .widthIn(min = size)
            .height(size)
            .clip(CircleShape)
            .background(MiuixTheme.colorScheme.error)
            .padding(horizontal = 5.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            text = if (count > 99) "99+" else count.toString(),
            color = MiuixTheme.colorScheme.onError,
            fontSize = 10.sp,
            lineHeight = 10.sp,
            fontWeight = FontWeight.Medium,
            style = MiuixTheme.textStyles.footnote2.copy(fontFamily = HigMono),
        )
    }
}

// ─── Empty State ──────────────────────────────────────────

@Composable
fun HigEmptyState(
    icon: ImageVector,
    title: String,
    modifier: Modifier = Modifier,
    description: String? = null,
    action: (@Composable () -> Unit)? = null,
) {
    Column(
        modifier = modifier
            .fillMaxWidth()
            .padding(horizontal = 24.dp, vertical = 48.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Box(
            modifier = Modifier
                .size(56.dp)
                .clip(HigShapes.large)
                .background(MiuixTheme.colorScheme.surfaceVariant)
                .border(0.5.dp, BorderColor, HigShapes.large),
            contentAlignment = Alignment.Center,
        ) {
            Icon(
                imageVector = icon,
                contentDescription = null,
                tint = MiuixTheme.colorScheme.onSurfaceVariantSummary,
                modifier = Modifier.size(24.dp),
            )
        }
        Spacer(Modifier.height(16.dp))
        Text(
            text = title,
            style = MiuixTheme.textStyles.body2,
            color = MiuixTheme.colorScheme.onBackground,
            textAlign = TextAlign.Center,
        )
        if (description != null) {
            Spacer(Modifier.height(6.dp))
            Text(
                text = description,
                style = MiuixTheme.textStyles.body2,
                color = MiuixTheme.colorScheme.onSurfaceVariantSummary,
                textAlign = TextAlign.Center,
            )
        }
        if (action != null) {
            Spacer(Modifier.height(20.dp))
            action()
        }
    }
}

// ─── Segmented Control ─────────────────────────────────────

@Composable
fun HigSegmentedControl(
    options: List<String>,
    selectedIndex: Int,
    onSelect: (Int) -> Unit,
    modifier: Modifier = Modifier,
    testTagPrefix: String? = null,
) {
    Row(
        modifier = modifier
            .clip(HigShapes.small)
            .background(MiuixTheme.colorScheme.surfaceVariant)
            .padding(2.dp),
        horizontalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        options.forEachIndexed { index, label ->
            val selected = index == selectedIndex
            Box(
                modifier = Modifier
                    .weight(1f)
                    .height(30.dp)
                    .clip(HigShapes.xsmall)
                    .background(
                        if (selected) MiuixTheme.colorScheme.surface else Color.Transparent,
                    )
                    .clickable(role = Role.Tab) { onSelect(index) }
                    .then(
                        if (testTagPrefix != null) {
                            Modifier.testTag("${testTagPrefix}_$index")
                        } else {
                            Modifier
                        },
                    ),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    text = label,
                    fontSize = 15.5.sp,
                    fontWeight = FontWeight.Normal,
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

// ─── Switch Row ────────────────────────────────────────────

@Composable
fun HigSwitchRow(
    title: String,
    checked: Boolean,
    onCheckedChange: (Boolean) -> Unit,
    modifier: Modifier = Modifier,
    testTag: String? = null,
) {
    Row(
        modifier = modifier
            .fillMaxWidth()
            .heightIn(min = 56.dp)
            .padding(horizontal = 14.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(modifier = Modifier.weight(1f)) {
            Text(
                text = title,
                style = MiuixTheme.textStyles.headline2,
                color = MiuixTheme.colorScheme.onSurface,
            )
        }
        Spacer(Modifier.width(12.dp))
        Switch(
            checked = checked,
            onCheckedChange = onCheckedChange,
            modifier = if (testTag != null) Modifier.testTag(testTag) else Modifier,
        )
    }
}

// ─── Value Row ─────────────────────────────────────────────

@Composable
fun HigValueRow(
    label: String,
    value: String,
    modifier: Modifier = Modifier,
    mono: Boolean = false,
    onClick: (() -> Unit)? = null,
    trailing: (@Composable RowScope.() -> Unit)? = null,
) {
    val rowModifier = modifier
        .fillMaxWidth()
        .heightIn(min = 48.dp)
    val clickableModifier = if (onClick != null) {
        rowModifier.clickable(role = Role.Button, onClick = onClick)
    } else {
        rowModifier
    }
    Row(
        modifier = clickableModifier.padding(horizontal = 14.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            text = label,
            style = MiuixTheme.textStyles.body2,
            color = MiuixTheme.colorScheme.onSurfaceVariantSummary,
            modifier = Modifier.weight(1f),
        )
        Spacer(Modifier.width(10.dp))
        Text(
            text = value,
            style = MiuixTheme.textStyles.headline2.copy(
                fontFamily = if (mono) HigMono else null,
            ),
            color = MiuixTheme.colorScheme.onSurface,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
        if (trailing != null) {
            Spacer(Modifier.width(8.dp))
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                content = trailing,
            )
        }
    }
}

// ─── Text Field ────────────────────────────────────────────

@Composable
fun HigTextField(
    value: String,
    onValueChange: (String) -> Unit,
    modifier: Modifier = Modifier,
    placeholder: String = "",
    singleLine: Boolean = true,
    leadingIcon: ImageVector? = null,
    trailing: (@Composable RowScope.() -> Unit)? = null,
    testTag: String? = null,
) {
    val colors = MiuixTheme.colorScheme
    BasicTextField(
        value = value,
        onValueChange = onValueChange,
        singleLine = singleLine,
        textStyle = TextStyle(
            fontSize = 15.5.sp,
            color = colors.onSurface,
        ),
        cursorBrush = SolidColor(colors.primary),
        modifier = modifier.then(if (testTag != null) Modifier.testTag(testTag) else Modifier),
        decorationBox = { innerTextField ->
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(min = 48.dp)
                    .clip(RoundedCornerShape(12.dp))
                    .background(colors.surface)
                    .border(0.5.dp, BorderColor, RoundedCornerShape(12.dp))
                    .padding(
                        start = if (leadingIcon != null) 12.dp else 14.dp,
                        end = if (trailing != null) 4.dp else 14.dp,
                        top = 10.dp,
                        bottom = 10.dp,
                    ),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                if (leadingIcon != null) {
                    Icon(
                        imageVector = leadingIcon,
                        contentDescription = null,
                        tint = colors.onSurfaceVariantSummary,
                        modifier = Modifier.size(18.dp),
                    )
                    Spacer(Modifier.width(8.dp))
                }
                Box(modifier = Modifier.weight(1f)) {
                    if (value.isEmpty()) {
                        Text(
                            text = placeholder,
                            fontSize = 15.5.sp,
                            color = colors.onSurfaceVariantSummary,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                    innerTextField()
                }
                if (trailing != null) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        content = trailing,
                    )
                }
            }
        },
    )
}

// ─── Search Field ──────────────────────────────────────────

@Composable
fun HigSearchField(
    value: String,
    onValueChange: (String) -> Unit,
    placeholder: String,
    modifier: Modifier = Modifier,
) {
    val colors = MiuixTheme.colorScheme
    BasicTextField(
        value = value,
        onValueChange = onValueChange,
        singleLine = true,
        textStyle = TextStyle(
            fontSize = 15.5.sp,
            color = colors.onSurface,
        ),
        cursorBrush = SolidColor(colors.primary),
        modifier = modifier,
        decorationBox = { innerTextField ->
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(min = 40.dp)
                    .clip(RoundedCornerShape(12.dp))
                    .background(colors.surface)
                    .border(0.5.dp, BorderColor, RoundedCornerShape(12.dp))
                    .padding(start = 12.dp, end = 4.dp, top = 8.dp, bottom = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(
                    imageVector = Icons.Outlined.Search,
                    contentDescription = null,
                    tint = colors.onSurfaceVariantSummary,
                    modifier = Modifier.size(18.dp),
                )
                Spacer(Modifier.width(8.dp))
                Box(modifier = Modifier.weight(1f)) {
                    if (value.isEmpty()) {
                        Text(
                            text = placeholder,
                            fontSize = 15.5.sp,
                            color = colors.onSurfaceVariantSummary,
                            maxLines = 1,
                        )
                    }
                    innerTextField()
                }
                if (value.isNotEmpty()) {
                    Box(
                        modifier = Modifier
                            .size(32.dp)
                            .clip(CircleShape)
                            .clickable(role = Role.Button) { onValueChange("") },
                        contentAlignment = Alignment.Center,
                    ) {
                        Icon(
                            imageVector = Icons.Outlined.Close,
                            contentDescription = AppStrings.get(R.string.action_clear),
                            tint = colors.onSurfaceVariantSummary,
                            modifier = Modifier.size(16.dp),
                        )
                    }
                }
            }
        },
    )
}

// ─── Misc ─────────────────────────────────────────────────

@Composable
fun HigCodeChip(
    text: String,
    modifier: Modifier = Modifier,
) {
    Text(
        text = text,
        style = MiuixTheme.textStyles.footnote2.copy(fontFamily = HigMono),
        color = MiuixTheme.colorScheme.onSurfaceVariantSummary,
        modifier = modifier
            .clip(HigShapes.xsmall)
            .background(MiuixTheme.colorScheme.surfaceVariant)
            .padding(horizontal = 8.dp, vertical = 4.dp),
    )
}
