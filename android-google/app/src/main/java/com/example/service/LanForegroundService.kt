package com.example.service

import android.Manifest
import android.app.Notification
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import com.example.LanDropApplication
import com.example.MainActivity
import com.example.R
import com.example.network.LanEngine
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.launch

class LanForegroundService : Service() {

    private val serviceScope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private var observersJob: Job? = null
    private lateinit var engine: LanEngine

    override fun onCreate() {
        super.onCreate()
        engine = (application as LanDropApplication).lanEngine
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val initialNotification = buildPersistentNotification(
            nickname = engine.profileFlow.value.nickname,
            deviceCode = engine.profileFlow.value.deviceCode,
            onlineCount = 0,
        )

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ServiceCompat.startForeground(
                this,
                NOTIFICATION_ID_SERVICE,
                initialNotification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC,
            )
        } else {
            startForeground(NOTIFICATION_ID_SERVICE, initialNotification)
        }

        engine.startNetworking()
        startObservingState()
        return START_STICKY
    }

    private fun startObservingState() {
        if (observersJob?.isActive == true) return
        observersJob = serviceScope.launch {
            launch {
                combine(engine.profileFlow, engine.observePeers()) { profile, peers ->
                    val onlineCount = peers.count { it.isOnline }
                    Triple(profile.nickname, profile.deviceCode, onlineCount)
                }.collect { (nickname, code, onlineCount) ->
                    val notification = buildPersistentNotification(nickname, code, onlineCount)
                    val manager = getSystemService(NotificationManager::class.java)
                    manager?.notify(NOTIFICATION_ID_SERVICE, notification)
                }
            }
            launch {
                engine.incomingAlerts.collect { alert ->
                    engine.playIncomingSound()
                    if (engine.activeChatPeerCode.value != alert.peer.deviceCode) {
                        postIncomingMessageNotification(
                            peerCode = alert.peer.deviceCode,
                            peerName = alert.peer.nickname,
                            preview = alert.preview,
                        )
                    }
                }
            }
        }
    }

    private fun buildPersistentNotification(
        nickname: String,
        deviceCode: String,
        onlineCount: Int,
    ): Notification {
        val openAppIntent = PendingIntent.getActivity(
            this,
            0,
            Intent(this, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            },
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )

        val title = if (nickname.isNotBlank()) {
            "文龙局域快传App · $nickname"
        } else {
            "文龙局域快传App后台服务运行中"
        }
        val text = "设备码 ${deviceCode.ifBlank { "生成中" }} · 在线设备 $onlineCount 台 · 持续接收消息与文件"

        return NotificationCompat.Builder(this, LanDropApplication.CHANNEL_SERVICE)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle(title)
            .setContentText(text)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setContentIntent(openAppIntent)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .build()
    }

    private fun postIncomingMessageNotification(
        peerCode: String,
        peerName: String,
        preview: String,
        soundEnabled: Boolean,
    ) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val granted = ContextCompat.checkSelfPermission(
                this,
                Manifest.permission.POST_NOTIFICATIONS,
            ) == PackageManager.PERMISSION_GRANTED
            if (!granted) return
        }

        val chatIntent = PendingIntent.getActivity(
            this,
            peerCode.hashCode(),
            Intent(this, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
                putExtra(EXTRA_PEER_CODE, peerCode)
            },
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )

        val channel = if (soundEnabled) {
            LanDropApplication.CHANNEL_MESSAGES
        } else {
            LanDropApplication.CHANNEL_MESSAGES_SILENT
        }
        val notification = NotificationCompat.Builder(this, channel)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle(peerName)
            .setContentText(preview)
            .setAutoCancel(true)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setSilent(!soundEnabled)
            .setContentIntent(chatIntent)
            .build()

        val manager = getSystemService(NotificationManager::class.java)
        manager?.notify(2000 + (peerCode.hashCode() and 0x0FFF), notification)
    }

    override fun onDestroy() {
        observersJob?.cancel()
        serviceScope.cancel()
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    companion object {
        const val ACTION_START = "com.example.action.START_LAN_SERVICE"
        const val EXTRA_PEER_CODE = "extra_peer_code"
        private const val NOTIFICATION_ID_SERVICE = 1001

        fun start(context: Context) {
            val intent = Intent(context, LanForegroundService::class.java).apply {
                action = ACTION_START
            }
            ContextCompat.startForegroundService(context, intent)
        }
    }
}
