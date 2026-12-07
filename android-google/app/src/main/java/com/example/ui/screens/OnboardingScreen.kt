package com.example.ui.screens

import com.example.AppStrings

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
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
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowForward
import androidx.compose.material.icons.outlined.Badge
import androidx.compose.material.icons.outlined.Devices
import androidx.compose.material.icons.outlined.Shuffle
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.R
import com.example.ui.components.hig.HigButton
import com.example.ui.components.hig.HigButtonSize
import com.example.ui.components.hig.HigButtonVariant
import com.example.ui.components.hig.HigTextField
import com.example.ui.theme.HigMono
import com.example.util.randomNickname
import com.example.ui.theme.HigShapes

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun OnboardingScreen(
    deviceCode: String,
    onComplete: (String) -> Unit,
) {
    var nickname by rememberSaveable { mutableStateOf(randomNickname()) }
    var showError by rememberSaveable { mutableStateOf(false) }

    val quickSuggestions = listOf(AppStrings.get(R.string.suggestion_my_phone), AppStrings.get(R.string.suggestion_work_phone), AppStrings.get(R.string.suggestion_android_tablet), AppStrings.get(R.string.suggestion_portable_device))

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
            .safeDrawingPadding()
            .imePadding(),
        contentAlignment = Alignment.Center,
    ) {
        Column(
            modifier = Modifier
                .widthIn(max = 560.dp)
                .fillMaxSize()
                .verticalScroll(rememberScrollState())
                .padding(24.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            Spacer(Modifier.height(8.dp))

            Image(
                painter = painterResource(id = R.drawable.img_welcome_hero),
                contentDescription = AppStrings.get(R.string.label_onboarding_illustration),
                modifier = Modifier
                    .fillMaxWidth()
                    .height(192.dp)
                    .clip(HigShapes.large),
                contentScale = ContentScale.Crop,
            )

            Text(
                text = stringResource(R.string.onboarding_title),
                style = MaterialTheme.typography.headlineMedium,
                color = MaterialTheme.colorScheme.onBackground,
                modifier = Modifier.fillMaxWidth(),
            )

            Surface(
                shape = HigShapes.large,
                color = MaterialTheme.colorScheme.surface,
                modifier = Modifier
                    .fillMaxWidth()
                    .border(1.dp, MaterialTheme.colorScheme.outline, HigShapes.large),
            ) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(16.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Box(
                        modifier = Modifier
                            .size(44.dp)
                            .clip(HigShapes.medium)
                            .background(MaterialTheme.colorScheme.primary.copy(alpha = 0.12f)),
                        contentAlignment = Alignment.Center,
                    ) {
                        Icon(
                            imageVector = Icons.Outlined.Devices,
                            contentDescription = null,
                            tint = MaterialTheme.colorScheme.primary,
                            modifier = Modifier.size(22.dp),
                        )
                    }
                    Spacer(Modifier.width(16.dp))
                    Column {
                        Text(
                            text = stringResource(R.string.onboarding_device_code_label),
                            style = MaterialTheme.typography.labelMedium,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                        Spacer(Modifier.height(4.dp))
                        Text(
                            text = deviceCode.ifBlank { AppStrings.get(R.string.status_generating) },
                            style = MaterialTheme.typography.titleLarge.copy(
                                fontFamily = HigMono,
                                letterSpacing = 2.sp,
                            ),
                            color = MaterialTheme.colorScheme.onSurface,
                            modifier = Modifier.testTag("onboarding_device_code_text"),
                        )
                    }
                }
            }

            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                HigTextField(
                    value = nickname,
                    onValueChange = {
                        nickname = it.take(24)
                        if (showError && it.isNotBlank()) showError = false
                    },
                    placeholder = stringResource(R.string.onboarding_nickname_label),
                    leadingIcon = Icons.Outlined.Badge,
                    trailing = {
                        IconButton(
                            onClick = {
                                nickname = randomNickname(nickname)
                                showError = false
                            },
                            modifier = Modifier.testTag("onboarding_random_nickname_button"),
                        ) {
                            Icon(
                                imageVector = Icons.Outlined.Shuffle,
                                contentDescription = AppStrings.get(R.string.action_random_name),
                                tint = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                    },
                    testTag = "onboarding_nickname_input",
                    modifier = Modifier.fillMaxWidth(),
                )
                if (showError) {
                    Text(
                        text = AppStrings.get(R.string.hint_enter_nickname),
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.error,
                        modifier = Modifier.fillMaxWidth(),
                    )
                }

                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    quickSuggestions.forEach { preset ->
                        Surface(
                            shape = HigShapes.xsmall,
                            color = MaterialTheme.colorScheme.surfaceVariant,
                            modifier = Modifier.clickable {
                                nickname = preset
                                showError = false
                            },
                        ) {
                            Text(
                                text = preset,
                                style = MaterialTheme.typography.labelMedium,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp),
                            )
                        }
                    }
                }
            }

            Spacer(Modifier.weight(1f, fill = false))

            HigButton(
                text = stringResource(R.string.onboarding_start_button),
                onClick = {
                    val trimmed = nickname.trim()
                    if (trimmed.isEmpty()) {
                        showError = true
                    } else {
                        onComplete(trimmed)
                    }
                },
                variant = HigButtonVariant.Primary,
                size = HigButtonSize.Lg,
                leadingIcon = Icons.AutoMirrored.Filled.ArrowForward,
                modifier = Modifier
                    .fillMaxWidth()
                    .testTag("onboarding_start_button"),
            )
        }
    }
}
