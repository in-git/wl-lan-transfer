package com.lanlink.android.net

import android.content.Context
import android.net.wifi.WifiManager
import com.lanlink.android.data.Announce
import com.lanlink.android.data.HistoryStore
import com.lanlink.android.data.Peer
import com.lanlink.android.data.Proto
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.NetworkInterface
import java.net.SocketException
import java.util.concurrent.ConcurrentHashMap

class Discovery(
    private val scope: CoroutineScope,
    private val store: HistoryStore,
    private val appContext: Context
) {
    private val peers = ConcurrentHashMap<String, Peer>()
    private val json = Json { ignoreUnknownKeys = true }

    private var sendSocket: DatagramSocket? = null
    private var recvSocket: DatagramSocket? = null
    private var httpPort: Int = Proto.HTTP_PORT_BASE
    private var loopJob: Job? = null
    private var multicastLock: WifiManager.MulticastLock? = null

    @Volatile private var running = false

    var selfId: String = java.util.UUID.randomUUID().toString()
    var nickname: String = "我的设备"

    fun start() {
        if (running) return
        running = true
        acquireMulticastLock()

        loopJob = scope.launch(Dispatchers.IO) {
            var bound = false
            while (running && !bound) {
                bound = runCatching {
                    val bind = DatagramSocket(null).apply { reuseAddress = true }
                    bind.bind(InetSocketAddress("0.0.0.0", Proto.UDP_PORT))
                    recvSocket = bind
                    sendSocket = DatagramSocket().apply { broadcast = true }
                    true
                }.getOrElse { false }
                if (!bound) delay(3000)
            }
            if (!bound) return@launch

            launch { broadcastLoop() }
            launch { recvLoop() }
            launch { cleanupLoop() }
        }
    }

    fun stop() {
        running = false
        loopJob?.cancel()
        loopJob = null
        sendSocket?.close()
        recvSocket?.close()
        sendSocket = null
        recvSocket = null
        releaseMulticastLock()
    }

    fun setHttpPort(port: Int) { httpPort = port }

    private fun acquireMulticastLock() {
        runCatching {
            val wm = appContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager ?: return
            multicastLock = wm.createMulticastLock("lanlink").apply {
                setReferenceCounted(false)
                acquire()
            }
        }
    }

    private fun releaseMulticastLock() {
        runCatching {
            multicastLock?.let { if (it.isHeld) it.release() }
        }
        multicastLock = null
    }

    private suspend fun broadcastLoop() {
        while (running) {
            val selfIp = primaryIp()
            val announce = Announce(
                app = Proto.APP_TAG, v = 1, id = selfId, nickname = nickname,
                ip = selfIp, port = httpPort, ts = System.currentTimeMillis()
            )
            val payload = json.encodeToString(Announce.serializer(), announce).toByteArray()
            for (addr in broadcastAddrs()) {
                runCatching {
                    val pkt = DatagramPacket(payload, 0, payload.size, addr)
                    sendSocket?.send(pkt)
                }
            }
            delay(Proto.BROADCAST_INTERVAL_MS)
        }
    }

    private suspend fun recvLoop() {
        val buf = ByteArray(4096)
        while (running) {
            val pkt = DatagramPacket(buf, buf.size)
            val socket = recvSocket
            if (socket == null) {
                if (!running) break
                delay(300)
                continue
            }
            val ok = runCatching { socket.receive(pkt) }.isSuccess
            if (!ok) {
                if (!running) break
                delay(300)
                continue
            }
            val len = pkt.length
            val announce = runCatching {
                json.decodeFromString<Announce>(String(buf, 0, len))
            }.getOrNull() ?: continue
            if (announce.app != Proto.APP_TAG || announce.id == selfId) continue

            val ip = announce.ip.ifBlank { pkt.address?.hostAddress ?: "" }
            val now = System.currentTimeMillis()
            val peer = peers[announce.id]?.copy(
                nickname = announce.nickname, ip = ip, port = announce.port, lastSeen = now
            ) ?: Peer(announce.id, announce.nickname, ip, announce.port, now)
            peers[announce.id] = peer
            store.updatePeers(peers)
        }
    }

    private suspend fun cleanupLoop() {
        while (running) {
            delay(Proto.CLEANUP_INTERVAL_MS)
            if (!running) break
            val now = System.currentTimeMillis()
            peers.entries.removeIf { now - it.value.lastSeen > Proto.PEER_TIMEOUT_MS }
            store.updatePeers(peers)
        }
    }

    companion object {
        fun primaryIp(): String {
            // 逐个网卡取 IPv4，优先 wlan
            val candidates = mutableListOf<String>()
            val nets = try { NetworkInterface.getNetworkInterfaces() } catch (_: SocketException) { null }
                ?: return ""
            for (ni in nets) {
                if (!ni.isUp || ni.isLoopback || ni.isVirtual) continue
                for (addr in ni.interfaceAddresses) {
                    val inet = addr.address
                    if (inet is InetAddress && !inet.isLoopbackAddress) {
                        val host = inet.hostAddress ?: continue
                        if (ni.name.startsWith("wlan")) return host
                        candidates += host
                    }
                }
            }
            return candidates.firstOrNull { !it.contains(':') } ?: candidates.firstOrNull() ?: ""
        }

        fun broadcastAddrs(): List<InetSocketAddress> {
            val out = mutableListOf<InetSocketAddress>()
            val nets = try { NetworkInterface.getNetworkInterfaces() } catch (_: SocketException) { null }
                ?: return out
            for (ni in nets) {
                if (!ni.isUp || ni.isLoopback || ni.isVirtual) continue
                for (ia in ni.interfaceAddresses) {
                    val bcast = ia.broadcast
                    if (ia.address is InetAddress && bcast is InetAddress) {
                        out += InetSocketAddress(bcast, Proto.UDP_PORT)
                    }
                }
            }
            return out
        }
    }
}
