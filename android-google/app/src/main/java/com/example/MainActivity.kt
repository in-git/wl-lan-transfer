package com.example

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.Crossfade
import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExitTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.WindowInsets
import top.yukonga.miuix.kmp.basic.Scaffold
import top.yukonga.miuix.kmp.theme.MiuixTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import androidx.navigation.toRoute
import com.example.data.local.PeerEntity
import com.example.data.model.TransferConstants
import com.example.service.LanForegroundService
import com.example.share.ShareShortcuts
import com.example.network.RemoteAccessStatus
import com.example.ui.LanViewModel
import com.example.ui.components.AccessRequestDialog
import com.example.ui.components.AbsoluteTrustDialog
import com.example.ui.components.IncomingTrustDialog
import com.example.ui.components.MainBottomBar
import com.example.ui.components.MainTab
import com.example.ui.screens.ChatScreen
import com.example.ui.screens.ChatSettingsScreen
import com.example.ui.screens.HomeScreen
import com.example.ui.screens.ImportantScreen
import com.example.ui.screens.ImportantTextScreen
import com.example.ui.screens.LocalFilePickerScreen
import com.example.ui.screens.OnboardingScreen
import com.example.ui.screens.RecentFilesScreen
import com.example.ui.screens.RemoteAccessScreen
import com.example.ui.screens.SettingsScreen
import com.example.ui.screens.ShareTargetDialog
import com.example.ui.screens.SharedContent
import com.example.ui.screens.SharedFileItem
import com.example.ui.screens.SplashScreen
import com.example.ui.theme.LanDropTheme
import com.example.util.FileHelper
import java.io.File
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable

@Serializable
data object HomeRoute

@Serializable
data class ChatRoute(val deviceCode: String)

@Serializable
data class ChatSettingsRoute(val deviceCode: String)

@Serializable
data class RemoteAccessRoute(val deviceCode: String)

@Serializable
data class LocalFilePickerRoute(val deviceCode: String)

@Serializable
data class ImportantTextRoute(val messageId: String)

class MainActivity : ComponentActivity() {

    private var pendingPeerCodeFromIntent by mutableStateOf<String?>(null)
    private var pendingShare by mutableStateOf<SharedContent?>(null)

    override fun attachBaseContext(newBase: Context) {
        super.attachBaseContext(AppLocale.wrap(newBase))
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        setTheme(R.style.Theme_MyApplication)
        super.onCreate(savedInstanceState)
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.auto(
                android.graphics.Color.TRANSPARENT,
                android.graphics.Color.TRANSPARENT,
            ),
            navigationBarStyle = SystemBarStyle.auto(
                android.graphics.Color.TRANSPARENT,
                android.graphics.Color.TRANSPARENT,
            ),
        )
        pendingPeerCodeFromIntent = intent?.getStringExtra(LanForegroundService.EXTRA_PEER_CODE)
        if (savedInstanceState == null) {
            prepareShareIntent(intent)
        }

        setContent {
            LanDropTheme {
                Scaffold(
                    containerColor = MiuixTheme.colorScheme.background,
                    contentWindowInsets = WindowInsets(0, 0, 0, 0),
                ) {
                    Box(modifier = Modifier.fillMaxSize()) {
                val viewModel: LanViewModel = viewModel()
                val profile by viewModel.profile.collectAsStateWithLifecycle()
                val incomingTrust by viewModel.incomingTrustRequest.collectAsStateWithLifecycle()
                val absoluteTrust by viewModel.absoluteTrustState.collectAsStateWithLifecycle()
                val incomingAccess by viewModel.incomingAccessRequest.collectAsStateWithLifecycle()

                var notificationRequested by remember { mutableStateOf(false) }
                val notificationPermissionLauncher = rememberLauncherForActivityResult(
                    contract = ActivityResultContracts.RequestPermission(),
                ) { _ -> }

                LaunchedEffect(Unit) {
                    viewModel.sharedAccessAlerts.collect { message ->
                        Toast.makeText(
                            this@MainActivity,
                            message,
                            Toast.LENGTH_SHORT,
                        ).show()
                    }
                }

                LaunchedEffect(profile.isOnboarded, profile.backgroundServiceEnabled) {
                    if (profile.isOnboarded) {
                        viewModel.ensureServiceRunningIfOnboarded()
                        if (!notificationRequested && profile.notificationsEnabled &&
                            Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                        ) {
                            notificationRequested = true
                            val granted = ContextCompat.checkSelfPermission(
                                this@MainActivity,
                                Manifest.permission.POST_NOTIFICATIONS,
                            ) == PackageManager.PERMISSION_GRANTED
                            if (!granted) {
                                notificationPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
                            }
                        }
                    }
                }

                var splashMinElapsed by rememberSaveable { mutableStateOf(false) }
                LaunchedEffect(Unit) {
                    delay(900)
                    splashMinElapsed = true
                }
                val showSplash = profile.deviceCode.isEmpty() || !splashMinElapsed
                var splashPreparing by remember { mutableStateOf(false) }
                LaunchedEffect(showSplash) {
                    if (!showSplash) {
                        splashPreparing = false
                        return@LaunchedEffect
                    }
                    delay(1200)
                    splashPreparing = true
                }
                val startupStage = when {
                    showSplash -> StartupStage.Splash
                    !profile.isOnboarded -> StartupStage.Onboarding
                    else -> StartupStage.Home
                }

                Crossfade(
                    targetState = startupStage,
                    animationSpec = tween(durationMillis = 300),
                    label = "startupStage",
                ) { stage ->
                    when (stage) {
                        StartupStage.Splash -> {
                            SplashScreen(preparing = splashPreparing)
                        }

                        StartupStage.Onboarding -> {
                            OnboardingScreen(
                                deviceCode = profile.deviceCode,
                                onComplete = { nickname ->
                                    viewModel.completeOnboarding(nickname)
                                },
                            )
                        }

                        StartupStage.Home -> {
                            val navController = rememberNavController()
                            val remoteAccessMap by viewModel.remoteAccess.collectAsStateWithLifecycle()
                            var pendingRemoteCode by remember { mutableStateOf<String?>(null) }

                            LaunchedEffect(remoteAccessMap, pendingRemoteCode) {
                                val code = pendingRemoteCode ?: return@LaunchedEffect
                                val state = remoteAccessMap[code]
                                when (state?.status) {
                                    RemoteAccessStatus.GRANTED -> {
                                        pendingRemoteCode = null
                                        navController.navigate(RemoteAccessRoute(code)) {
                                            launchSingleTop = true
                                        }
                                    }
                                    RemoteAccessStatus.DENIED,
                                    RemoteAccessStatus.FAILED,
                                    RemoteAccessStatus.REVOKED,
                                    -> {
                                        pendingRemoteCode = null
                                        Toast.makeText(
                                            this@MainActivity,
                                            state.message
                                                ?: AppStrings.get(R.string.status_remote_unavailable),
                                            Toast.LENGTH_SHORT,
                                        ).show()
                                    }
                                    else -> Unit
                                }
                            }

                        LaunchedEffect(pendingPeerCodeFromIntent) {
                            val peerCode = pendingPeerCodeFromIntent
                            if (!peerCode.isNullOrBlank()) {
                                pendingPeerCodeFromIntent = null
                                navController.navigate(ChatRoute(peerCode)) {
                                    launchSingleTop = true
                                }
                            }
                        }

                        NavHost(
                            navController = navController,
                            startDestination = HomeRoute,
                            enterTransition = { EnterTransition.None },
                            exitTransition = { ExitTransition.None },
                            popEnterTransition = { EnterTransition.None },
                            popExitTransition = { ExitTransition.None },
                        ) {
                            composable<HomeRoute> {
                                MainShell(
                                    viewModel = viewModel,
                                    onPeerClick = { peer ->
                                        navController.navigate(ChatRoute(peer.deviceCode))
                                    },
                                    onOpenRemoteAccess = { peer ->
                                        navController.navigate(RemoteAccessRoute(peer.deviceCode)) {
                                            launchSingleTop = true
                                        }
                                    },
                                    onOpenImportantText = { messageId ->
                                        navController.navigate(ImportantTextRoute(messageId)) {
                                            launchSingleTop = true
                                        }
                                    },
                                )
                            }
                            composable<ImportantTextRoute> { backStackEntry ->
                                val route = backStackEntry.toRoute<ImportantTextRoute>()
                                ImportantTextScreen(
                                    messageId = route.messageId,
                                    viewModel = viewModel,
                                    onBack = { navController.popBackStack() },
                                )
                            }
                            composable<ChatRoute> { backStackEntry ->
                                val route = backStackEntry.toRoute<ChatRoute>()
                                ChatScreen(
                                    peerDeviceCode = route.deviceCode,
                                    viewModel = viewModel,
                                    onBack = {
                                        pendingRemoteCode = null
                                        navController.popBackStack()
                                    },
                                    onOpenChatSettings = {
                                        pendingRemoteCode = null
                                        navController.navigate(ChatSettingsRoute(route.deviceCode)) {
                                            launchSingleTop = true
                                        }
                                    },
                                    onOpenRemoteAccess = { pendingRemoteCode = route.deviceCode },
                                    onOpenFilePicker = {
                                        navController.navigate(LocalFilePickerRoute(route.deviceCode)) {
                                            launchSingleTop = true
                                        }
                                    },
                                )
                            }
                            composable<ChatSettingsRoute> { backStackEntry ->
                                val route = backStackEntry.toRoute<ChatSettingsRoute>()
                                ChatSettingsScreen(
                                    peerDeviceCode = route.deviceCode,
                                    viewModel = viewModel,
                                    onBack = { navController.popBackStack() },
                                    onOpenRemoteAccess = {
                                        navController.navigate(RemoteAccessRoute(route.deviceCode)) {
                                            launchSingleTop = true
                                        }
                                    },
                                )
                            }
                            composable<RemoteAccessRoute> { backStackEntry ->
                                val route = backStackEntry.toRoute<RemoteAccessRoute>()
                                RemoteAccessScreen(
                                    peerDeviceCode = route.deviceCode,
                                    viewModel = viewModel,
                                    onBack = { navController.popBackStack() },
                                )
                            }
                            composable<LocalFilePickerRoute> { backStackEntry ->
                                val route = backStackEntry.toRoute<LocalFilePickerRoute>()
                                LocalFilePickerScreen(
                                    peerDeviceCode = route.deviceCode,
                                    viewModel = viewModel,
                                    onBack = { navController.popBackStack() },
                                    onSent = { navController.popBackStack() },
                                )
                            }
                        }
                    }
                }
                }

                incomingTrust?.let { request ->
                    IncomingTrustDialog(
                        request = request,
                        onSubmit = { code, accept, onResult ->
                            viewModel.respondTrustRequest(request.requestId, code, accept) { ok, error ->
                                onResult(if (ok) null else (error ?: AppStrings.get(R.string.status_pairing_failed)))
                            }
                        },
                    )
                }

                absoluteTrust?.let { state ->
                    AbsoluteTrustDialog(
                        state = state,
                        onCancel = { viewModel.cancelAbsoluteTrust() },
                        onClose = { viewModel.dismissAbsoluteTrust() },
                        onRemoveTrust = {
                            viewModel.setTrustLevel(state.peerDeviceCode, state.peerName, 0)
                        },
                    )
                }

                incomingAccess?.let { request ->
                    AccessRequestDialog(
                        request = request,
                        onSubmit = { requestId, approved, roots, onResult ->
                            viewModel.respondAccessRequest(requestId, approved, roots, onResult)
                        },
                    )
                }

                val activeShare = pendingShare
                if (activeShare != null && profile.isOnboarded) {
                    ShareTargetDialog(
                        content = activeShare,
                        viewModel = viewModel,
                        onDismiss = { pendingShare = null },
                        onSent = { peer ->
                            pendingShare = null
                            Toast.makeText(
                                this@MainActivity,
                                AppStrings.get(R.string.status_added_to_queue),
                                Toast.LENGTH_SHORT,
                            ).show()
                        },
                    )
                }
                    }
                }
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        pendingPeerCodeFromIntent = intent.getStringExtra(LanForegroundService.EXTRA_PEER_CODE)
        prepareShareIntent(intent)
    }

    private fun isShareIntent(intent: Intent): Boolean =
        intent.action == Intent.ACTION_SEND || intent.action == Intent.ACTION_SEND_MULTIPLE

    @Suppress("DEPRECATION")
    private fun Intent.uriExtra(name: String): Uri? =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            getParcelableExtra(name, Uri::class.java)
        } else {
            getParcelableExtra(name)
        }

    @Suppress("DEPRECATION")
    private fun Intent.uriListExtra(name: String): List<Uri>? =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            getParcelableArrayListExtra(name, Uri::class.java)
        } else {
            getParcelableArrayListExtra(name)
        }

    private fun prepareShareIntent(intent: Intent) {
        if (!isShareIntent(intent)) return

        val subject = intent.getStringExtra(Intent.EXTRA_SUBJECT)?.trim().orEmpty()
        val body = intent.getStringExtra(Intent.EXTRA_TEXT)
            ?: intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString()
            ?: ""
        val text = listOf(subject, body.trim())
            .filter { it.isNotBlank() }
            .joinToString("\n")
            .ifBlank { null }

        val uris = if (intent.action == Intent.ACTION_SEND) {
            listOfNotNull(intent.uriExtra(Intent.EXTRA_STREAM))
        } else {
            intent.uriListExtra(Intent.EXTRA_STREAM).orEmpty()
        }
        val allUris = uris.ifEmpty {
            intent.clipData?.let { clip ->
                (0 until clip.itemCount).mapNotNull { index -> clip.getItemAt(index).uri }
            }.orEmpty()
        }

        if (text == null && allUris.isEmpty()) return

        val peerCode = intent.getStringExtra(Intent.EXTRA_SHORTCUT_ID)
            ?: intent.getStringExtra(ShareShortcuts.EXTRA_SHARE_PEER)

        lifecycleScope.launch(Dispatchers.IO) {
            val files = allUris.mapNotNull { copySharedUriToCache(it) }
            withContext(Dispatchers.Main) {
                pendingShare = SharedContent(text = text, files = files, peerCode = peerCode)
            }
        }
    }

    private fun copySharedUriToCache(uri: Uri): SharedFileItem? = try {
        val meta = FileHelper.queryUriMeta(contentResolver, uri)
        val dir = File(cacheDir, "share_in").apply { if (!exists()) mkdirs() }
        val target = FileHelper.allocateUniqueFile(dir, meta.displayName)
        contentResolver.openInputStream(uri)?.use { input ->
            target.outputStream().use { output ->
                input.copyTo(output, TransferConstants.IO_BUFFER_SIZE)
            }
        } ?: return null

        val cachedUri = FileProvider.getUriForFile(
            this@MainActivity,
            "${packageName}.fileprovider",
            target,
        )
        SharedFileItem(
            uri = cachedUri,
            localPath = target.absolutePath,
            displayName = meta.displayName,
            sizeBytes = target.length(),
            mimeType = meta.mimeType,
        )
    } catch (_: Exception) {
        null
    }
}

private enum class StartupStage { Splash, Onboarding, Home }

@Composable
private fun MainShell(
    viewModel: LanViewModel,
    onPeerClick: (PeerEntity) -> Unit,
    onOpenRemoteAccess: (PeerEntity) -> Unit,
    onOpenImportantText: (String) -> Unit,
) {
    var selectedTab by rememberSaveable { mutableStateOf(MainTab.MESSAGES) }
    val allPeers by viewModel.allPeers.collectAsStateWithLifecycle()
    val unreadCount = allPeers.sumOf { it.unreadCount }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(MiuixTheme.colorScheme.background),
    ) {
        Box(modifier = Modifier.weight(1f)) {
            when (selectedTab) {
                MainTab.MESSAGES -> HomeScreen(
                    viewModel = viewModel,
                    onPeerClick = onPeerClick,
                    onOpenRemoteAccess = onOpenRemoteAccess,
                )

                MainTab.IMPORTANT -> ImportantScreen(
                    viewModel = viewModel,
                    onOpenText = onOpenImportantText,
                )

                MainTab.RECENT -> RecentFilesScreen(
                    viewModel = viewModel,
                )

                MainTab.SETTINGS -> SettingsScreen(
                    viewModel = viewModel,
                    onBack = { selectedTab = MainTab.MESSAGES },
                    embedded = true,
                )
            }
        }
        MainBottomBar(
            selected = selectedTab,
            onSelect = { selectedTab = it },
            unreadCount = unreadCount,
        )
    }
}
