package com.example.network

import com.example.R

import com.example.AppStrings

import android.content.Context
import android.net.wifi.WifiManager
import com.example.data.local.PeerDao
import com.example.data.local.PeerEntity
import com.example.data.model.DesktopDiscoveryPacket
import com.example.data.model.DiscoveryPacket
import com.example.data.model.PeerInfoResponse
import com.example.data.model.TransferConstants
import com.example.data.prefs.UserProfile
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.serialization.json.Json
import okhttp3.OkHttpClient
import okhttp3.Request
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.InetSocketAddress
import java.net.SocketTimeoutException
import java.util.concurrent.TimeUnit

class LanDiscoveryManager(
    private val context: Context,
    private val peerDao: PeerDao,
    private val profileProvider: () -> UserProfile,
    private val httpPortProvider: () -> Int,
    private val onLocalIpsUpdated: (List<String>) -> Unit,
) {
    private val json = Json {
        ignoreUnknownKeys = true
        encodeDefaults = true
    }

    private val probeClient = OkHttpClient.Builder()
        .connectTimeout(2500, TimeUnit.MILLISECONDS)
        .readTimeout(2500, TimeUnit.MILLISECONDS)
        .build()

    private var broadcastJob: Job? = null
    private var listenJob: Job? = null
    private var desktopListenJob: Job? = null
    private var watchdogJob: Job? = null
    private var receiveSocket: DatagramSocket? = null
    private var desktopReceiveSocket: DatagramSocket? = null
    private var multicastLock: WifiManager.MulticastLock? = null

    fun start(scope: CoroutineScope) {
        stop()
        acquireMulticastLock()

        broadcastJob = scope.launch(Dispatchers.IO) {
            var sendSocket: DatagramSocket? = null
            try {
                sendSocket = DatagramSocket().apply { broadcast = true }
                while (isActive) {
                    onLocalIpsUpdated(NetworkUtils.getLocalIpv4Addresses())
                    val profile = profileProvider()
                    if (profile.isOnboarded && profile.deviceCode.length == 9) {
                        val nickname = profile.nickname.ifBlank {
                            AppStrings.get(R.string.label_device_with_code, profile.deviceCode.takeLast(4))
                        }
                        val httpPort = httpPortProvider()
                        val packet = DiscoveryPacket(
                            deviceCode = profile.deviceCode,
                            nickname = nickname,
                            platform = "android",
                            port = httpPort,
                        )
                        val bytes = json.encodeToString(DiscoveryPacket.serializer(), packet)
                            .toByteArray(Charsets.UTF_8)
                        val desktopPacket = DesktopDiscoveryPacket(
                            id = profile.deviceCode,
                            nickname = nickname,
                            ip = "",
                            port = httpPort,
                            ts = System.currentTimeMillis(),
                            platform = "android",
                        )
                        val desktopBytes = json.encodeToString(DesktopDiscoveryPacket.serializer(), desktopPacket)
                            .toByteArray(Charsets.UTF_8)
                        for (target in NetworkUtils.getBroadcastAddresses()) {
                            try {
                                val datagram = DatagramPacket(
                                    bytes,
                                    bytes.size,
                                    target,
                                    TransferConstants.UDP_DISCOVERY_PORT,
                                )
                                sendSocket.send(datagram)
                            } catch (_: Exception) {
                            }
                            try {
                                val desktopDatagram = DatagramPacket(
                                    desktopBytes,
                                    desktopBytes.size,
                                    target,
                                    TransferConstants.DESKTOP_UDP_DISCOVERY_PORT,
                                )
                                sendSocket.send(desktopDatagram)
                            } catch (_: Exception) {
                            }
                        }
                    }
                    delay(TransferConstants.HEARTBEAT_INTERVAL_MS)
                }
            } catch (_: Exception) {
            } finally {
                try {
                    sendSocket?.close()
                } catch (_: Exception) {
                }
            }
        }

        listenJob = scope.launch(Dispatchers.IO) {
            try {
                val socket = DatagramSocket(null).apply {
                    reuseAddress = true
                    broadcast = true
                    soTimeout = 2000
                    bind(InetSocketAddress(TransferConstants.UDP_DISCOVERY_PORT))
                }
                receiveSocket = socket
                val buffer = ByteArray(4096)
                while (isActive && !socket.isClosed) {
                    try {
                        val datagram = DatagramPacket(buffer, buffer.size)
                        socket.receive(datagram)
                        val raw = String(datagram.data, datagram.offset, datagram.length, Charsets.UTF_8)
                        val remoteIp = datagram.address?.hostAddress ?: continue
                        val parsed = json.decodeFromString(DiscoveryPacket.serializer(), raw)
                        val myCode = profileProvider().deviceCode
                        if (parsed.deviceCode.isBlank() || parsed.deviceCode == myCode) continue

                        val existing = peerDao.getPeer(parsed.deviceCode)
                        val now = System.currentTimeMillis()
                        val updated = PeerEntity(
                            deviceCode = parsed.deviceCode,
                            nickname = parsed.nickname.ifBlank { AppStrings.get(R.string.label_device_with_code, parsed.deviceCode.takeLast(4)) },
                            ipAddress = remoteIp,
                            httpPort = if (parsed.port > 0) parsed.port else TransferConstants.HTTP_SERVER_PORT,
                            platform = parsed.platform.ifBlank { "unknown" },
                            lastSeenAt = now,
                            isOnline = true,
                            unreadCount = existing?.unreadCount ?: 0,
                            lastMessagePreview = existing?.lastMessagePreview ?: "",
                            lastMessageTime = existing?.lastMessageTime ?: 0L,
                        )
                        peerDao.upsertPeer(updated)
                    } catch (_: SocketTimeoutException) {
                        // Normal timeout to allow checking isActive
                    } catch (_: Exception) {
                    }
                }
            } catch (_: Exception) {
            }
        }

        desktopListenJob = scope.launch(Dispatchers.IO) {
            try {
                val socket = DatagramSocket(null).apply {
                    reuseAddress = true
                    broadcast = true
                    soTimeout = 2000
                    bind(InetSocketAddress(TransferConstants.DESKTOP_UDP_DISCOVERY_PORT))
                }
                desktopReceiveSocket = socket
                val buffer = ByteArray(4096)
                while (isActive && !socket.isClosed) {
                    try {
                        val datagram = DatagramPacket(buffer, buffer.size)
                        socket.receive(datagram)
                        val raw = String(datagram.data, datagram.offset, datagram.length, Charsets.UTF_8)
                        val remoteIp = datagram.address?.hostAddress ?: continue
                        val parsed = json.decodeFromString(DesktopDiscoveryPacket.serializer(), raw)
                        if (parsed.app != "lanlink" || parsed.id.isBlank() || parsed.id == profileProvider().deviceCode) {
                            continue
                        }
                        val existing = peerDao.getPeer(parsed.id)
                        val now = System.currentTimeMillis()
                        peerDao.upsertPeer(
                            PeerEntity(
                                deviceCode = parsed.id,
                                nickname = parsed.nickname.ifBlank {
                                    AppStrings.get(R.string.label_device_with_code, parsed.id.takeLast(4))
                                },
                                ipAddress = remoteIp,
                                httpPort = if (parsed.port > 0) parsed.port else TransferConstants.DESKTOP_HTTP_PORT,
                                platform = parsed.platform.ifBlank { existing?.platform ?: "desktop" },
                                lastSeenAt = now,
                                isOnline = true,
                                unreadCount = existing?.unreadCount ?: 0,
                                lastMessagePreview = existing?.lastMessagePreview ?: "",
                                lastMessageTime = existing?.lastMessageTime ?: 0L,
                            )
                        )
                    } catch (_: SocketTimeoutException) {
                        // Normal timeout to allow checking isActive
                    } catch (_: Exception) {
                    }
                }
            } catch (_: Exception) {
            }
        }

        watchdogJob = scope.launch(Dispatchers.IO) {
            while (isActive) {
                delay(2_000L)
                val cutoff = System.currentTimeMillis() - TransferConstants.PEER_OFFLINE_TIMEOUT_MS
                try {
                    peerDao.markStalePeersOffline(cutoff)
                } catch (_: Exception) {
                }
            }
        }
    }

    fun stop() {
        broadcastJob?.cancel()
        listenJob?.cancel()
        desktopListenJob?.cancel()
        watchdogJob?.cancel()
        broadcastJob = null
        listenJob = null
        desktopListenJob = null
        watchdogJob = null
        try {
            receiveSocket?.close()
        } catch (_: Exception) {
        }
        try {
            desktopReceiveSocket?.close()
        } catch (_: Exception) {
        }
        receiveSocket = null
        desktopReceiveSocket = null
        releaseMulticastLock()
    }

    suspend fun probePeerByIp(ip: String, port: Int = TransferConstants.HTTP_SERVER_PORT): Result<PeerEntity> {
        val cleanIp = ip.trim()
        if (cleanIp.isEmpty()) return Result.failure(IllegalArgumentException(AppStrings.get(R.string.error_ip_empty)))
        return try {
            val request = Request.Builder()
                .url("http://$cleanIp:$port/api/info")
                .get()
                .build()
            probeClient.newCall(request).execute().use { response ->
                if (!response.isSuccessful) {
                    return Result.failure(IllegalStateException("HTTP ${response.code}"))
                }
                val body = response.body?.string().orEmpty()
                val info = json.decodeFromString(PeerInfoResponse.serializer(), body)
                val myCode = profileProvider().deviceCode
                if (info.deviceCode == myCode) {
                    return Result.failure(IllegalArgumentException(AppStrings.get(R.string.error_cannot_add_self)))
                }
                val existing = peerDao.getPeer(info.deviceCode)
                val peer = PeerEntity(
                    deviceCode = info.deviceCode,
                    nickname = info.nickname.ifBlank { cleanIp },
                    ipAddress = cleanIp,
                    httpPort = if (info.port > 0) info.port else port,
                    platform = info.platform.ifBlank { "desktop" },
                    lastSeenAt = System.currentTimeMillis(),
                    isOnline = true,
                    unreadCount = existing?.unreadCount ?: 0,
                    lastMessagePreview = existing?.lastMessagePreview ?: "",
                    lastMessageTime = existing?.lastMessageTime ?: 0L,
                )
                peerDao.upsertPeer(peer)
                Result.success(peer)
            }
        } catch (e: Exception) {
            Result.failure(e)
        }
    }

    private fun acquireMulticastLock() {
        try {
            val wifiManager = context.applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager
            multicastLock = wifiManager?.createMulticastLock("landrop_udp_lock")?.apply {
                setReferenceCounted(false)
                acquire()
            }
        } catch (_: Exception) {
        }
    }

    private fun releaseMulticastLock() {
        try {
            if (multicastLock?.isHeld == true) {
                multicastLock?.release()
            }
        } catch (_: Exception) {
        }
        multicastLock = null
    }
}
