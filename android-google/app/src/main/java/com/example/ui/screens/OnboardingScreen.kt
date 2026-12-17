package com.example.ui.screens

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.widget.Toast
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowForward
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material.icons.outlined.ContentCopy
import androidx.compose.material.icons.outlined.Devices
import androidx.compose.material.icons.outlined.Lock
import androidx.compose.material.icons.outlined.Person
import androidx.compose.material.icons.outlined.Shuffle
import androidx.compose.material.icons.outlined.Wifi
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.AppStrings
import com.example.R
import com.example.network.NetworkUtils
import com.example.ui.theme.BrandGradientEnd
import com.example.ui.theme.BrandGradientStart
import com.example.ui.theme.HigMono
import com.example.ui.theme.HigOnlineGreen
import com.example.ui.theme.OnboardingBackground
import com.example.ui.theme.OnboardingBackgroundTop
import com.example.ui.theme.OnboardingBlue
import com.example.ui.theme.OnboardingBlueBorder
import com.example.ui.theme.OnboardingBlueInk
import com.example.ui.theme.OnboardingBlueSoft
import com.example.ui.theme.OnboardingBorder
import com.example.ui.theme.OnboardingButtonShadow
import com.example.ui.theme.OnboardingFill
import com.example.ui.theme.OnboardingFocusGlow
import com.example.ui.theme.OnboardingGlass
import com.example.ui.theme.OnboardingGlassBorder
import com.example.ui.theme.OnboardingInk
import com.example.ui.theme.OnboardingInk2
import com.example.ui.theme.OnboardingMuted
import com.example.ui.theme.OnboardingMuted2
import com.example.ui.theme.OnboardingSurface
import com.example.util.randomNickname
import kotlinx.coroutines.delay
import top.yukonga.miuix.kmp.basic.Icon
import top.yukonga.miuix.kmp.basic.Text
import top.yukonga.miuix.kmp.theme.MiuixTheme

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun OnboardingScreen(
    deviceCode: String,
    onComplete: (String) -> Unit,
) {
    val context = LocalContext.current
    val dark = isSystemInDarkTheme()
    var nickname by rememberSaveable { mutableStateOf(randomNickname()) }
    var showError by rememberSaveable { mutableStateOf(false) }
    var isFocused by remember { mutableStateOf(false) }
    var copied by remember { mutableStateOf(false) }
    var shuffleRotation by remember { mutableStateOf(0f) }
    val shuffleRotationAnimated by animateFloatAsState(
        targetValue = shuffleRotation,
        animationSpec = tween(durationMillis = 250),
        label = "shuffleRotation",
    )
    val scrollState = rememberScrollState()
    val buttonInteraction = remember { MutableInteractionSource() }
    val buttonPressed by buttonInteraction.collectIsPressedAsState()
    val buttonScale by animateFloatAsState(
        targetValue = if (buttonPressed) 0.98f else 1f,
        animationSpec = tween(durationMillis = 100),
        label = "startButtonScale",
    )

    val bgTop = OnboardingBackgroundTop
    val bg = OnboardingBackground
    val surface = OnboardingSurface
    val ink = OnboardingInk
    val ink2 = OnboardingInk2
    val muted = OnboardingMuted
    val muted2 = OnboardingMuted2
    val border = OnboardingBorder
    val blue = OnboardingBlue
    val blueInk = OnboardingBlueInk
    val blueSoft = OnboardingBlueSoft
    val blueBorder = OnboardingBlueBorder
    val fill = OnboardingFill
    val glass = OnboardingGlass
    val glassBorder = OnboardingGlassBorder
    val focusGlow = OnboardingFocusGlow
    val buttonShadow = OnboardingButtonShadow
    val errorColor = MiuixTheme.colorScheme.error

    val quickSuggestions = listOf(
        AppStrings.get(R.string.suggestion_my_phone),
        AppStrings.get(R.string.suggestion_work_phone),
        AppStrings.get(R.string.suggestion_android_tablet),
        AppStrings.get(R.string.suggestion_portable_device),
    )
    val formattedCode = if (deviceCode.isBlank()) {
        AppStrings.get(R.string.status_generating)
    } else {
        NetworkUtils.formatDeviceCode(deviceCode)
    }

    LaunchedEffect(copied) {
        if (copied) {
            delay(1200)
            copied = false
        }
    }
    LaunchedEffect(isFocused) {
        if (isFocused) {
            delay(220)
            scrollState.animateScrollTo(scrollState.maxValue)
        }
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(
                Brush.verticalGradient(
                    colorStops = arrayOf(
                        0f to bgTop,
                        0.32f to bg,
                        1f to bg,
                    ),
                ),
            )
            .safeDrawingPadding()
            .imePadding(),
    ) {
        Column(
            modifier = Modifier
                .align(Alignment.TopCenter)
                .widthIn(max = 560.dp)
                .fillMaxSize()
                .verticalScroll(scrollState)
                .padding(start = 24.dp, end = 24.dp, top = 16.dp, bottom = 150.dp),
        ) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(28.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(
                    modifier = Modifier
                        .size(26.dp)
                        .shadow(
                            elevation = 3.dp,
                            shape = RoundedCornerShape(8.dp),
                            ambientColor = Color(0x470A84FF),
                            spotColor = Color(0x470A84FF),
                        )
                        .clip(RoundedCornerShape(8.dp))
                        .background(Color.White),
                    contentAlignment = Alignment.Center,
                ) {
                    Image(
                        painter = painterResource(id = R.drawable.splash_icon),
                        contentDescription = null,
                        modifier = Modifier
                            .fillMaxSize()
                            .graphicsLayer {
                                scaleX = 1.06f
                                scaleY = 1.06f
                            },
                        contentScale = ContentScale.Crop,
                    )
                }
                Spacer(Modifier.width(8.dp))
                Text(
                    text = AppStrings.get(R.string.app_name),
                    fontSize = 14.sp,
                    fontWeight = FontWeight.Bold,
                    letterSpacing = 0.2.sp,
                    color = ink,
                )
                Spacer(Modifier.weight(1f))
                Row(
                    modifier = Modifier
                        .clip(RoundedCornerShape(50))
                        .background(surface)
                        .border(0.5.dp, border, RoundedCornerShape(50))
                        .padding(horizontal = 9.dp, vertical = 4.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Box(
                        modifier = Modifier
                            .size(6.dp)
                            .clip(CircleShape)
                            .background(HigOnlineGreen),
                    )
                    Spacer(Modifier.width(5.dp))
                    Text(
                        text = AppStrings.get(R.string.onboarding_lan_label),
                        fontSize = 10.5.sp,
                        color = muted,
                    )
                }
            }

            Box(
                modifier = Modifier
                    .padding(top = 16.dp)
                    .fillMaxWidth()
                    .height(176.dp)
                    .shadow(
                        elevation = 1.dp,
                        shape = RoundedCornerShape(24.dp),
                        ambientColor = Color(0x0A141E32),
                        spotColor = Color(0x0A141E32),
                    )
                    .clip(RoundedCornerShape(24.dp))
                    .background(blueSoft)
                    .border(0.5.dp, border, RoundedCornerShape(24.dp)),
            ) {
                Image(
                    painter = painterResource(id = R.drawable.img_welcome_hero),
                    contentDescription = AppStrings.get(R.string.label_onboarding_illustration),
                    modifier = Modifier.fillMaxSize(),
                    contentScale = ContentScale.Crop,
                )
                if (dark) {
                    Box(
                        modifier = Modifier
                            .matchParentSize()
                            .background(Color.Black.copy(alpha = 0.18f)),
                    )
                }
                Box(
                    modifier = Modifier
                        .matchParentSize()
                        .background(
                            Brush.verticalGradient(
                                colorStops = arrayOf(
                                    0f to Color.Transparent,
                                    0.52f to Color.Transparent,
                                    1f to Color(0x29081428),
                                ),
                            ),
                        ),
                )
                Row(
                    modifier = Modifier
                        .align(Alignment.BottomStart)
                        .padding(12.dp)
                        .clip(RoundedCornerShape(50))
                        .background(glass)
                        .border(0.5.dp, glassBorder, RoundedCornerShape(50))
                        .padding(horizontal = 10.dp, vertical = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(
                        imageVector = Icons.Outlined.Wifi,
                        contentDescription = null,
                        tint = ink,
                        modifier = Modifier.size(13.dp),
                    )
                    Spacer(Modifier.width(5.dp))
                    Text(
                        text = AppStrings.get(R.string.onboarding_hero_badge),
                        fontSize = 11.5.sp,
                        fontWeight = FontWeight.Bold,
                        color = ink,
                    )
                }
            }

            Text(
                text = AppStrings.get(R.string.onboarding_welcome_eyebrow),
                fontSize = 12.sp,
                fontWeight = FontWeight.Bold,
                letterSpacing = 1.2.sp,
                color = blueInk,
                modifier = Modifier.padding(top = 20.dp),
            )
            Text(
                text = AppStrings.get(R.string.onboarding_title),
                fontSize = 26.sp,
                fontWeight = FontWeight.Bold,
                lineHeight = 32.sp,
                letterSpacing = (-0.2f).sp,
                color = ink,
                modifier = Modifier.padding(top = 6.dp),
            )
            Text(
                text = AppStrings.get(R.string.onboarding_subtitle),
                fontSize = 13.5.sp,
                lineHeight = 21.sp,
                color = muted,
                modifier = Modifier.padding(top = 6.dp, bottom = 18.dp),
            )

            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .shadow(
                        elevation = 1.dp,
                        shape = RoundedCornerShape(18.dp),
                        ambientColor = Color(0x0A141E32),
                        spotColor = Color(0x0A141E32),
                    )
                    .clip(RoundedCornerShape(18.dp))
                    .background(surface)
                    .border(0.5.dp, border, RoundedCornerShape(18.dp))
                    .padding(horizontal = 16.dp, vertical = 14.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(
                    modifier = Modifier
                        .size(42.dp)
                        .clip(RoundedCornerShape(12.dp))
                        .background(blueSoft),
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(
                        imageVector = Icons.Outlined.Devices,
                        contentDescription = null,
                        tint = blueInk,
                        modifier = Modifier.size(22.dp),
                    )
                }
                Spacer(Modifier.width(12.dp))
                Column(modifier = Modifier.weight(1f)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Box(
                            modifier = Modifier
                                .size(6.dp)
                                .clip(CircleShape)
                                .background(HigOnlineGreen),
                        )
                        Spacer(Modifier.width(6.dp))
                        Text(
                            text = AppStrings.get(R.string.onboarding_device_code_local),
                            fontSize = 11.5.sp,
                            color = muted,
                        )
                    }
                    Spacer(Modifier.height(3.dp))
                    Text(
                        text = formattedCode,
                        style = MiuixTheme.textStyles.title3.copy(
                            fontFamily = HigMono,
                            fontSize = 19.sp,
                            fontWeight = FontWeight.Bold,
                            letterSpacing = 1.5.sp,
                        ),
                        color = ink,
                        maxLines = 1,
                        modifier = Modifier.testTag("onboarding_device_code_text"),
                    )
                }
                Box(
                    modifier = Modifier
                        .size(34.dp)
                        .clip(CircleShape)
                        .background(fill)
                        .clickable(enabled = deviceCode.isNotBlank()) {
                            val clipboard = context.getSystemService(
                                Context.CLIPBOARD_SERVICE,
                            ) as ClipboardManager
                            clipboard.setPrimaryClip(ClipData.newPlainText("device_code", formattedCode))
                            copied = true
                            Toast.makeText(
                                context,
                                AppStrings.get(R.string.status_device_code_copied),
                                Toast.LENGTH_SHORT,
                            ).show()
                        }
                        .testTag("onboarding_copy_device_code_button"),
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(
                        imageVector = if (copied) Icons.Outlined.Check else Icons.Outlined.ContentCopy,
                        contentDescription = AppStrings.get(R.string.action_copy_device_code),
                        tint = if (copied) HigOnlineGreen else muted,
                        modifier = Modifier.size(17.dp),
                    )
                }
            }

            Spacer(Modifier.height(18.dp))
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    text = AppStrings.get(R.string.onboarding_nickname_field_label),
                    fontSize = 13.sp,
                    fontWeight = FontWeight.Bold,
                    color = ink2,
                )
                Spacer(Modifier.weight(1f))
                Text(
                    text = AppStrings.get(R.string.onboarding_nickname_limit),
                    fontSize = 11.sp,
                    color = muted2,
                )
            }
            Spacer(Modifier.height(8.dp))

            BasicTextField(
                value = nickname,
                onValueChange = {
                    nickname = it.take(24)
                    if (showError && it.isNotBlank()) showError = false
                },
                singleLine = true,
                textStyle = TextStyle(fontSize = 15.sp, color = ink),
                cursorBrush = SolidColor(blueInk),
                modifier = Modifier
                    .fillMaxWidth()
                    .height(52.dp)
                    .onFocusChanged { isFocused = it.isFocused }
                    .testTag("onboarding_nickname_input"),
                decorationBox = { innerTextField ->
                    Row(
                        modifier = Modifier
                            .fillMaxSize()
                            .drawBehind {
                                if (isFocused) {
                                    val glow = 3.dp.toPx()
                                    drawRoundRect(
                                        color = focusGlow,
                                        topLeft = Offset(-glow, -glow),
                                        size = Size(size.width + glow * 2, size.height + glow * 2),
                                        cornerRadius = CornerRadius(19.dp.toPx()),
                                    )
                                }
                            }
                            .clip(RoundedCornerShape(16.dp))
                            .background(surface)
                            .border(
                                width = if (isFocused) 1.5.dp else 0.5.dp,
                                color = when {
                                    showError -> errorColor
                                    isFocused -> blue
                                    else -> border
                                },
                                shape = RoundedCornerShape(16.dp),
                            )
                            .padding(start = 14.dp, end = 8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Icon(
                            imageVector = Icons.Outlined.Person,
                            contentDescription = null,
                            tint = muted2,
                            modifier = Modifier.size(18.dp),
                        )
                        Spacer(Modifier.width(10.dp))
                        Box(modifier = Modifier.weight(1f)) {
                            if (nickname.isEmpty()) {
                                Text(
                                    text = AppStrings.get(R.string.onboarding_nickname_label),
                                    fontSize = 15.sp,
                                    color = muted2,
                                )
                            }
                            innerTextField()
                        }
                        Spacer(Modifier.width(8.dp))
                        Box(
                            modifier = Modifier
                                .size(36.dp)
                                .clip(CircleShape)
                                .background(blueSoft)
                                .clickable {
                                    nickname = randomNickname(nickname)
                                    showError = false
                                    shuffleRotation += 180f
                                }
                                .testTag("onboarding_random_nickname_button"),
                            contentAlignment = Alignment.Center,
                        ) {
                            Icon(
                                imageVector = Icons.Outlined.Shuffle,
                                contentDescription = AppStrings.get(R.string.action_random_name),
                                tint = blueInk,
                                modifier = Modifier
                                    .size(17.dp)
                                    .graphicsLayer { rotationZ = shuffleRotationAnimated },
                            )
                        }
                    }
                },
            )

            if (showError) {
                Text(
                    text = AppStrings.get(R.string.hint_enter_nickname),
                    fontSize = 12.sp,
                    color = errorColor,
                    modifier = Modifier.padding(top = 6.dp),
                )
            }

            FlowRow(
                modifier = Modifier.padding(top = 12.dp),
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                quickSuggestions.forEach { preset ->
                    val active = nickname == preset
                    Row(
                        modifier = Modifier
                            .height(32.dp)
                            .clip(RoundedCornerShape(10.dp))
                            .background(if (active) blueSoft else surface)
                            .border(
                                width = 0.5.dp,
                                color = if (active) blueBorder else border,
                                shape = RoundedCornerShape(10.dp),
                            )
                            .clickable {
                                nickname = preset
                                showError = false
                            }
                            .padding(horizontal = 10.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(
                            text = preset,
                            fontSize = 12.sp,
                            fontWeight = if (active) FontWeight.Bold else FontWeight.Normal,
                            color = if (active) blueInk else ink2,
                            maxLines = 1,
                        )
                        if (active) {
                            Spacer(Modifier.width(3.dp))
                            Icon(
                                imageVector = Icons.Outlined.Check,
                                contentDescription = null,
                                tint = blueInk,
                                modifier = Modifier.size(11.dp),
                            )
                        }
                    }
                }
            }
        }

        Column(
            modifier = Modifier
                .align(Alignment.BottomCenter)
                .widthIn(max = 560.dp)
                .fillMaxWidth()
                .background(
                    Brush.verticalGradient(
                        colorStops = arrayOf(
                            0f to bg.copy(alpha = 0f),
                            0.38f to bg,
                            1f to bg,
                        ),
                    ),
                )
                .padding(
                    start = 24.dp,
                    end = 24.dp,
                    top = if (isFocused) 16.dp else 34.dp,
                    bottom = if (isFocused) 10.dp else 14.dp,
                ),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(52.dp)
                    .graphicsLayer {
                        scaleX = buttonScale
                        scaleY = buttonScale
                    }
                    .shadow(
                        elevation = 10.dp,
                        shape = RoundedCornerShape(16.dp),
                        ambientColor = buttonShadow,
                        spotColor = buttonShadow,
                    )
                    .clip(RoundedCornerShape(16.dp))
                    .background(Brush.linearGradient(listOf(BrandGradientStart, BrandGradientEnd)))
                    .clickable(
                        interactionSource = buttonInteraction,
                        indication = null,
                    ) {
                        val trimmed = nickname.trim()
                        if (trimmed.isEmpty()) {
                            showError = true
                        } else {
                            onComplete(trimmed)
                        }
                    }
                    .testTag("onboarding_start_button"),
                contentAlignment = Alignment.Center,
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        text = AppStrings.get(R.string.onboarding_start_button),
                        fontSize = 16.sp,
                        fontWeight = FontWeight.Bold,
                        letterSpacing = 0.3.sp,
                        color = Color.White,
                    )
                    Spacer(Modifier.width(8.dp))
                    Box(
                        modifier = Modifier
                            .size(24.dp)
                            .clip(CircleShape)
                            .background(Color.White.copy(alpha = 0.2f)),
                        contentAlignment = Alignment.Center,
                    ) {
                        Icon(
                            imageVector = Icons.AutoMirrored.Filled.ArrowForward,
                            contentDescription = null,
                            tint = Color.White,
                            modifier = Modifier.size(13.dp),
                        )
                    }
                }
            }
            if (!isFocused) {
                Spacer(Modifier.height(10.dp))
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(
                        imageVector = Icons.Outlined.Lock,
                        contentDescription = null,
                        tint = muted2,
                        modifier = Modifier.size(12.dp),
                    )
                    Spacer(Modifier.width(5.dp))
                    Text(
                        text = AppStrings.get(R.string.onboarding_trust_line),
                        fontSize = 11.sp,
                        color = muted2,
                    )
                }
            }
        }
    }
}
