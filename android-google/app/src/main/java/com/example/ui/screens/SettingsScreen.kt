package com.example.ui.screens

import top.yukonga.miuix.kmp.theme.MiuixTheme

import com.example.AppLocale

import com.example.R

import com.example.AppStrings

import android.content.Context
import android.content.ContextWrapper
import android.app.Activity
import android.widget.Toast
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Search
import top.yukonga.miuix.kmp.basic.Icon
import top.yukonga.miuix.kmp.basic.Scaffold
import top.yukonga.miuix.kmp.basic.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.example.ui.LanViewModel
import com.example.ui.components.HigAlertDialog
import com.example.ui.components.hig.HigToolbar
import com.example.ui.settings.ClearAllMessagesDialog
import com.example.ui.settings.EditNicknameDialog
import com.example.ui.settings.SettingsContent

@Composable
fun SettingsScreen(
    viewModel: LanViewModel,
    onBack: () -> Unit,
    embedded: Boolean = false,
) {
    val context = LocalContext.current
    val profile by viewModel.profile.collectAsStateWithLifecycle()
    val isServiceRunning by viewModel.isServiceRunning.collectAsStateWithLifecycle()
    val localIps by viewModel.localIps.collectAsStateWithLifecycle()
    var showEditNicknameDialog by rememberSaveable { mutableStateOf(false) }
    var showClearConfirm by rememberSaveable { mutableStateOf(false) }
    var showResetConfirm by rememberSaveable { mutableStateOf(false) }
    var language by remember { mutableStateOf(AppLocale.current(context)) }
    var searchQuery by rememberSaveable { mutableStateOf("") }

    Scaffold(
        containerColor = MiuixTheme.colorScheme.background,
        contentWindowInsets = WindowInsets(0, 0, 0, 0),
    ) { _ ->
        Box(
            modifier = Modifier.fillMaxSize(),
            contentAlignment = Alignment.TopCenter,
        ) {
            Column(
                modifier = Modifier
                    .widthIn(max = 680.dp)
                    .fillMaxSize()
                    .then(if (embedded) Modifier.statusBarsPadding() else Modifier),
            ) {
                if (embedded) {
                    SettingsTitle()
                } else {
                    HigToolbar(
                        title = AppStrings.get(R.string.label_settings),
                        onBack = onBack,
                        backButtonModifier = Modifier.testTag("settings_back_button"),
                    )
                }

                Column(
                    modifier = Modifier
                        .weight(1f)
                        .fillMaxWidth()
                        .verticalScroll(rememberScrollState())
                        .padding(horizontal = 20.dp)
                        .padding(bottom = 28.dp),
                ) {
                    SettingsSearchField(
                        value = searchQuery,
                        onValueChange = { searchQuery = it },
                    )
                    SettingsContent(
                        profile = profile,
                        isServiceRunning = isServiceRunning,
                        localIps = localIps,
                        language = language,
                        query = searchQuery,
                        onEditNickname = { showEditNicknameDialog = true },
                        onNotificationsChange = viewModel::setNotificationsEnabled,
                        onMessageSoundChange = viewModel::setMessageSoundEnabled,
                        onClearMessages = { showClearConfirm = true },
                        onLanguageChange = { selected ->
                            if (selected != language) {
                                AppLocale.set(context, selected)
                                AppStrings.refreshLocale()
                                language = selected
                                context.findActivity()?.recreate()
                            }
                        },
                        onBackgroundServiceChange = viewModel::setBackgroundServiceEnabled,
                        onResetApp = { showResetConfirm = true },
                    )
                }
            }
        }
    }

    if (showEditNicknameDialog) {
        EditNicknameDialog(
            currentNickname = profile.nickname,
            onDismiss = { showEditNicknameDialog = false },
            onConfirm = { newName ->
                viewModel.updateNickname(newName)
                showEditNicknameDialog = false
            },
        )
    }

    if (showClearConfirm) {
        ClearAllMessagesDialog(
            onDismiss = { showClearConfirm = false },
            onConfirm = { deleteFiles ->
                showClearConfirm = false
                viewModel.clearAllMessages(deleteFiles)
                Toast.makeText(context, AppStrings.get(R.string.status_all_messages_cleared), Toast.LENGTH_SHORT).show()
            },
        )
    }

    if (showResetConfirm) {
        HigAlertDialog(
            title = AppStrings.get(R.string.label_reset_app),
            onDismiss = { showResetConfirm = false },
            confirmText = AppStrings.get(R.string.action_reset),
            onConfirm = {
                showResetConfirm = false
                viewModel.resetApplication()
            },
            dismissText = AppStrings.get(R.string.action_cancel),
            content = {
                Text(
                    text = AppStrings.get(R.string.dialog_reset_app_message),
                    style = MiuixTheme.textStyles.body2,
                    color = MiuixTheme.colorScheme.onSurfaceVariantSummary,
                )
            },
        )
    }

}

@Composable
private fun SettingsTitle() {
    Text(
        text = AppStrings.get(R.string.label_settings),
        style = MiuixTheme.textStyles.title3.copy(
            fontSize = 30.sp,
            fontWeight = FontWeight.Bold,
        ),
        color = MiuixTheme.colorScheme.onBackground,
        modifier = Modifier
            .fillMaxWidth()
            .padding(start = 24.dp, end = 20.dp, top = 14.dp, bottom = 12.dp),
    )
}

@Composable
private fun SettingsSearchField(
    value: String,
    onValueChange: (String) -> Unit,
) {
    val colors = MiuixTheme.colorScheme
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .height(40.dp)
            .clip(RoundedCornerShape(20.dp))
            .background(colors.surfaceVariant)
            .padding(horizontal = 14.dp),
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
                    text = AppStrings.get(R.string.hint_search_settings),
                    fontSize = 14.sp,
                    color = colors.onSurfaceVariantSummary,
                )
            }
            BasicTextField(
                value = value,
                onValueChange = onValueChange,
                singleLine = true,
                textStyle = TextStyle(fontSize = 14.sp, color = colors.onSurface),
                cursorBrush = SolidColor(colors.primary),
                modifier = Modifier.fillMaxWidth(),
            )
        }
        if (value.isNotEmpty()) {
            Spacer(Modifier.width(6.dp))
            Box(
                modifier = Modifier
                    .size(18.dp)
                    .clip(CircleShape)
                    .clickable { onValueChange("") },
                contentAlignment = Alignment.Center,
            ) {
                Icon(
                    imageVector = Icons.Outlined.Close,
                    contentDescription = null,
                    tint = colors.onSurfaceVariantSummary,
                    modifier = Modifier.size(14.dp),
                )
            }
        }
    }
}

private fun Context.findActivity(): Activity? {
    var current: Context? = this
    while (current != null) {
        if (current is Activity) return current
        current = (current as? ContextWrapper)?.baseContext
    }
    return null
}
