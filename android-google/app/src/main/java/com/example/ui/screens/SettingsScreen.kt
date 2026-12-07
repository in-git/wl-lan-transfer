package com.example.ui.screens

import com.example.AppLocale

import com.example.R

import com.example.AppStrings

import android.content.Context
import android.content.ContextWrapper
import android.content.Intent
import android.net.Uri
import android.os.PowerManager
import android.provider.Settings
import android.app.Activity
import android.widget.Toast
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.example.ui.LanViewModel
import com.example.ui.components.HigAlertDialog
import com.example.ui.components.hig.HigLargeTitle
import com.example.ui.components.hig.HigToolbar
import com.example.ui.settings.AppSection
import com.example.ui.settings.EditNicknameDialog
import com.example.ui.settings.LanguageSection
import com.example.ui.settings.MessageSection
import com.example.ui.settings.MyDeviceSection
import com.example.ui.settings.UpdateDialog

@Composable
fun SettingsScreen(
    viewModel: LanViewModel,
    onBack: () -> Unit,
    embedded: Boolean = false,
) {
    val context = LocalContext.current
    val profile by viewModel.profile.collectAsStateWithLifecycle()
    val allPeers by viewModel.allPeers.collectAsStateWithLifecycle()
    val isServiceRunning by viewModel.isServiceRunning.collectAsStateWithLifecycle()
    val localIps by viewModel.localIps.collectAsStateWithLifecycle()
    val updateState by viewModel.updateState.collectAsStateWithLifecycle()
    var showEditNicknameDialog by rememberSaveable { mutableStateOf(false) }
    var showClearConfirm by rememberSaveable { mutableStateOf(false) }
    var showResetConfirm by rememberSaveable { mutableStateOf(false) }
    var language by remember { mutableStateOf(AppLocale.current(context)) }

    val installPermissionLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.StartActivityForResult(),
    ) {
        if (viewModel.canRequestPackageInstalls()) {
            viewModel.createInstallIntent()?.let { intent ->
                runCatching { context.startActivity(intent) }
            }
        } else {
            Toast.makeText(context, AppStrings.get(R.string.error_allow_install_app), Toast.LENGTH_SHORT).show()
        }
    }
    val launchInstaller = {
        if (viewModel.canRequestPackageInstalls()) {
            viewModel.createInstallIntent()?.let { intent ->
                runCatching { context.startActivity(intent) }.onFailure {
                    Toast.makeText(context, AppStrings.get(R.string.error_cannot_open_installer), Toast.LENGTH_SHORT).show()
                }
            }
        } else {
            runCatching { installPermissionLauncher.launch(viewModel.createInstallPermissionIntent()) }
                .onFailure { Toast.makeText(context, AppStrings.get(R.string.error_cannot_open_install_settings), Toast.LENGTH_SHORT).show() }
        }
        Unit
    }

    LaunchedEffect(allPeers) {
        viewModel.checkForUpdates(automatic = true)
    }

    Scaffold(
        containerColor = MaterialTheme.colorScheme.background,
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
                    HigLargeTitle(title = AppStrings.get(R.string.label_settings))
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
                        .padding(horizontal = 16.dp)
                        .padding(bottom = 24.dp),
                    verticalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    Spacer(Modifier.size(8.dp))

                    MyDeviceSection(
                        profile = profile,
                        isServiceRunning = isServiceRunning,
                        localIps = localIps,
                        onEditNickname = { showEditNicknameDialog = true },
                    )

                    Spacer(Modifier.size(12.dp))
                    MessageSection(
                        profile = profile,
                        onNotificationsChange = viewModel::setNotificationsEnabled,
                        onMessageSoundChange = viewModel::setMessageSoundEnabled,
                        onClearMessages = { showClearConfirm = true },
                    )

                    Spacer(Modifier.size(12.dp))
                    LanguageSection(
                        language = language,
                        onLanguageChange = { selected ->
                            if (selected != language) {
                                AppLocale.set(context, selected)
                                AppStrings.refreshLocale()
                                language = selected
                                context.findActivity()?.recreate()
                            }
                        },
                    )

                    Spacer(Modifier.size(12.dp))
                    AppSection(
                        profile = profile,
                        onCheckUpdate = { viewModel.checkForUpdates() },
                        onBackgroundServiceChange = viewModel::setBackgroundServiceEnabled,
                        onIgnoreBatteryOptimization = { requestIgnoreBatteryOptimizations(context) },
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
        HigAlertDialog(
            title = AppStrings.get(R.string.label_clear_all_messages),
            onDismiss = { showClearConfirm = false },
            confirmText = AppStrings.get(R.string.action_clear),
            onConfirm = {
                showClearConfirm = false
                viewModel.clearAllMessages()
                Toast.makeText(context, AppStrings.get(R.string.status_all_messages_cleared), Toast.LENGTH_SHORT).show()
            },
            dismissText = AppStrings.get(R.string.action_cancel),
            content = {
                Text(
                    text = AppStrings.get(R.string.dialog_delete_irreversible),
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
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
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            },
        )
    }

    UpdateDialog(
        state = updateState,
        onDismiss = viewModel::dismissUpdate,
        onDownload = viewModel::downloadUpdate,
        onCancelDownload = viewModel::cancelDownload,
        onInstall = launchInstaller,
    )
}

private fun Context.findActivity(): Activity? {
    var current: Context? = this
    while (current != null) {
        if (current is Activity) return current
        current = (current as? ContextWrapper)?.baseContext
    }
    return null
}

/** 引导用户在系统中忽略电池优化，避免后台被冻结导致连接中断 */
private fun requestIgnoreBatteryOptimizations(context: Context) {    val power = context.getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return
    if (power.isIgnoringBatteryOptimizations(context.packageName)) {
        Toast.makeText(
            context,
            AppStrings.get(R.string.status_battery_optimization_ignored),
            Toast.LENGTH_SHORT,
        ).show()
        return
    }
    runCatching {
        context.startActivity(
            Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS).apply {
                data = Uri.parse("package:${context.packageName}")
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            },
        )
    }
}

