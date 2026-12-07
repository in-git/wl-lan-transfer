package com.example

import android.Manifest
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
import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExitTransition
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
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
import com.example.ui.LanViewModel
import com.example.ui.components.AccessRequestDialog
import com.example.ui.components.AbsoluteTrustDialog
import com.example.ui.components.IncomingTrustDialog
import com.example.ui.components.MainBottomBar
import com.example.ui.components.MainTab
import com.example.ui.screens.AppDataScreen
import com.example.ui.screens.ChatScreen
import com.example.ui.screens.ChatSettingsScreen
import com.example.ui.screens.ExportCenterScreen
import com.example.ui.screens.FolderBrowserScreen
import com.example.ui.screens.HomeScreen
import com.example.ui.screens.ImportantScreen
import com.example.ui.screens.MediaLibraryScreen
import com.example.ui.screens.OnboardingScreen
import com.example.ui.screens.RecentFilesScreen
import com.example.ui.screens.RemoteAccessScreen
import com.example.ui.screens.SettingsScreen
import com.example.ui.screens.ShareTargetDialog
import com.example.ui.screens.SharedContent
import com.example.ui.screens.SharedFileItem
import com.example.ui.theme.LanDropTheme
import com.example.util.FileHelper
import com.example.util.MediaCategory
import java.io.File
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable

@Serializable
data object HomeRoute

@Serializable
data object SettingsRoute

@Serializable
data class ChatRoute(val deviceCode: String)

@Serializable
data class ChatSettingsRoute(val deviceCode: String)

@Serializable
data class RemoteAccessRoute(val deviceCode: String)

@Serializable
data object ExportCenterRoute

@Serializable
data class MediaLibraryRoute(val category: String? = null)

@Serializable
data class FolderBrowserRoute(val pickDownloads: Boolean = false)

@Serializable
data object AppDataRoute

class MainActivity : ComponentActivity() {

    private var pendingPeerCodeFromIntent by mutableStateOf<String?>(null)
    private var pendingShare by mutableStateOf<SharedContent?>(null)

    override fun onCreate(savedInstanceState: Bundle?) {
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
                val viewModel: LanViewModel = viewModel()
                val profile by viewModel.profile.collectAsStateWithLifecycle()
                val incomingTrust by viewModel.incomingTrustRequest.collectAsStateWithLifecycle()
                val absoluteTrust by viewModel.absoluteTrustState.collectAsStateWithLifecycle()
                val incomingAccess by viewModel.incomingAccessRequest.collectAsStateWithLifecycle()

                var notificationRequested by remember { mutableStateOf(false) }
                val notificationPermissionLauncher = rememberLauncherForActivityResult(
                    contract = ActivityResultContracts.RequestPermission(),
                ) { _ -> }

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

                when {
                    profile.deviceCode.isEmpty() -> {
                        Box(
                            modifier = Modifier
                                .fillMaxSize()
                                .safeDrawingPadding(),
                            contentAlignment = Alignment.Center,
                        ) {
                            CircularProgressIndicator(color = MaterialTheme.colorScheme.primary)
                        }
                    }

                    !profile.isOnboarded -> {
                        OnboardingScreen(
                            deviceCode = profile.deviceCode,
                            onComplete = { nickname ->
                                viewModel.completeOnboarding(nickname)
                            },
                        )
                    }

                    else -> {
                        val navController = rememberNavController()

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
                                    onOpenExportCenter = {
                                        navController.navigate(ExportCenterRoute) {
                                            launchSingleTop = true
                                        }
                                    },
                                )
                            }
                            composable<SettingsRoute> {
                                SettingsScreen(
                                    viewModel = viewModel,
                                    onBack = { navController.popBackStack() },
                                    onOpenExportCenter = {
                                        navController.navigate(ExportCenterRoute) {
                                            launchSingleTop = true
                                        }
                                    },
                                )
                            }
                            composable<ChatRoute> { backStackEntry ->
                                val route = backStackEntry.toRoute<ChatRoute>()
                                ChatScreen(
                                    peerDeviceCode = route.deviceCode,
                                    viewModel = viewModel,
                                    onBack = { navController.popBackStack() },
                                    onOpenChatSettings = {
                                        navController.navigate(ChatSettingsRoute(route.deviceCode)) {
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
                            composable<ExportCenterRoute> {
                                ExportCenterScreen(
                                    onBack = { navController.popBackStack() },
                                    onOpenMedia = { category ->
                                        navController.navigate(MediaLibraryRoute(category?.name)) {
                                            launchSingleTop = true
                                        }
                                    },
                                    onOpenFolder = { pickDownloads ->
                                        navController.navigate(FolderBrowserRoute(pickDownloads)) {
                                            launchSingleTop = true
                                        }
                                    },
                                    onOpenAppData = {
                                        navController.navigate(AppDataRoute) {
                                            launchSingleTop = true
                                        }
                                    },
                                )
                            }
                            composable<MediaLibraryRoute> { backStackEntry ->
                                val route = backStackEntry.toRoute<MediaLibraryRoute>()
                                MediaLibraryScreen(
                                    viewModel = viewModel,
                                    initialCategory = route.category?.let { name ->
                                        runCatching { MediaCategory.valueOf(name) }.getOrNull()
                                    },
                                    onBack = { navController.popBackStack() },
                                )
                            }
                            composable<FolderBrowserRoute> { backStackEntry ->
                                val route = backStackEntry.toRoute<FolderBrowserRoute>()
                                FolderBrowserScreen(
                                    viewModel = viewModel,
                                    pickDownloads = route.pickDownloads,
                                    onBack = { navController.popBackStack() },
                                )
                            }
                            composable<AppDataRoute> {
                                AppDataScreen(
                                    viewModel = viewModel,
                                    onBack = { navController.popBackStack() },
                                )
                            }
                        }
                    }
                }

                incomingTrust?.let { request ->
                    IncomingTrustDialog(
                        request = request,
                        onSubmit = { code, accept, onResult ->
                            viewModel.respondTrustRequest(request.requestId, code, accept) { ok, error ->
                                onResult(if (ok) null else (error ?: "配对失败"))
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
                                "已添加到与 ${peer.nickname} 的发送队列",
                                Toast.LENGTH_SHORT,
                            ).show()
                        },
                    )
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

        lifecycleScope.launch(Dispatchers.IO) {
            val files = allUris.mapNotNull { copySharedUriToCache(it) }
            withContext(Dispatchers.Main) {
                pendingShare = SharedContent(text = text, files = files)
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

@Composable
private fun MainShell(
    viewModel: LanViewModel,
    onPeerClick: (PeerEntity) -> Unit,
    onOpenRemoteAccess: (PeerEntity) -> Unit,
    onOpenExportCenter: () -> Unit,
) {
    var selectedTab by rememberSaveable { mutableStateOf(MainTab.MESSAGES) }
    val allPeers by viewModel.allPeers.collectAsStateWithLifecycle()
    val unreadCount = allPeers.sumOf { it.unreadCount }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background),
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
                )

                MainTab.RECENT -> RecentFilesScreen(
                    viewModel = viewModel,
                )

                MainTab.SETTINGS -> SettingsScreen(
                    viewModel = viewModel,
                    onBack = { selectedTab = MainTab.MESSAGES },
                    embedded = true,
                    onOpenExportCenter = onOpenExportCenter,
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
