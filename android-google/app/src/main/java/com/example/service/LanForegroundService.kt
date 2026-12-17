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
import android.net.wifi.WifiManager
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import androidx.core.app.Person
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import com.example.AppStrings
import com.example.LanDropApplication
import com.example.MainActivity
import com.example.R
import com.example.network.LanEngine
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch

class LanForegroundService : Service() {

    private val serviceScope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private var observersJob: Job? = null
    private lateinit var engine: LanEngine
    private val messageNotificationIds = mutableSetOf<Int>()
    private var wakeLock: PowerManager.WakeLock? = null
    private var wifiLock: WifiManager.WifiLock? = null

    override fun onCreate() {
        super.onCreate()
        engine = (application as LanDropApplication).lanEngine
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        startAsForeground()
        acquireKeepAliveLocks()
        engine.startNetworking()
        startObservingState()
        return START_STICKY
    }

    /** 以 remoteMessaging 前台服务运行，保证切后台后 HTTP/UDP 接收不被系统回收 */
    private fun startAsForeground() {
        val notification = buildPersistentNotification()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ServiceCompat.startForeground(
                this,
                NOTIFICATION_ID_SERVICE,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING,
            )
        } else {
            startForeground(NOTIFICATION_ID_SERVICE, notification)
        }
    }

    private fun buildPersistentNotification(): Notification {
        val openAppIntent = PendingIntent.getActivity(
            this,
            0,
            Intent(this, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            },
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        return NotificationCompat.Builder(this, LanDropApplication.CHANNEL_SERVICE)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle(AppStrings.get(R.string.app_name))
            .setContentText(AppStrings.get(R.string.service_notification_receiving))
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .setContentIntent(openAppIntent)
            .build()
    }

    /** 后台常驻期间保持 CPU 与 Wi-Fi 活跃，避免锁屏/切后台后广播与 HTTP 服务被挂起 */
    private fun acquireKeepAliveLocks() {
        if (wakeLock == null) {
            runCatching {
                val power = getSystemService(Context.POWER_SERVICE) as PowerManager
                wakeLock = power
                    .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "LanLink:keepalive")
                    .apply {
                        setReferenceCounted(false)
                        acquire()
                    }
            }
        }
        if (wifiLock == null) {
            runCatching {
                val wifi = applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager
                @Suppress("DEPRECATION")
                wifiLock = wifi
                    .createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "LanLink:wifi")
                    .apply {
                        setReferenceCounted(false)
                        acquire()
                    }
            }
        }
    }

    private fun releaseKeepAliveLocks() {
        runCatching { wakeLock?.takeIf { it.isHeld }?.release() }
        wakeLock = null
        runCatching { wifiLock?.takeIf { it.isHeld }?.release() }
        wifiLock = null
    }

    private fun startObservingState() {
        if (observersJob?.isActive == true) return
        observersJob = serviceScope.launch {
            launch {
                engine.profileFlow.collect { profile ->
                    if (!profile.notificationsEnabled) {
                        cancelMessageNotifications()
                    }
                }
            }
            launch {
                engine.incomingAlerts.collect { alert ->
                    engine.playIncomingSound()
                    if (!engine.profileFlow.value.notificationsEnabled) return@collect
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

    private fun postIncomingMessageNotification(
        peerCode: String,
        peerName: String,
        preview: String,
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

        // 会话式横幅：IMPORTANCE_HIGH 渠道会在屏幕顶部弹出 heads-up 通知，
        // MessagingStyle 让横幅呈现「对方 · 消息内容」的会话样式，接近 QQ 的提醒效果。
        // 提示音由 playIncomingSound() 按用户铃声设置播放，这里保持系统渠道静音避免双响，
        // 但不能调用 setSilent(true)，否则部分国产 ROM 会抑制 heads-up 横幅。
        val person = Person.Builder()
            .setName(peerName)
            .build()
        val messagingStyle = NotificationCompat.MessagingStyle(person)
            .addMessage(preview, System.currentTimeMillis(), person)

        val notification = NotificationCompat.Builder(this, LanDropApplication.CHANNEL_MESSAGES_SILENT)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle(peerName)
            .setContentText(preview)
            .setStyle(messagingStyle)
            .setCategory(Notification.CATEGORY_MESSAGE)
            .setAutoCancel(true)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setContentIntent(chatIntent)
            .build()

        val manager = getSystemService(NotificationManager::class.java)
        val notificationId = 2000 + (peerCode.hashCode() and 0x0FFF)
        messageNotificationIds.add(notificationId)
        manager?.notify(notificationId, notification)
    }

    private fun cancelMessageNotifications() {
        if (messageNotificationIds.isEmpty()) return
        val manager = getSystemService(NotificationManager::class.java)
        messageNotificationIds.forEach { manager?.cancel(it) }
        messageNotificationIds.clear()
    }

    override fun onDestroy() {
        observersJob?.cancel()
        serviceScope.cancel()
        engine.stopNetworking()
        releaseKeepAliveLocks()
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

        fun stop(context: Context) {
            context.stopService(Intent(context, LanForegroundService::class.java))
        }
    }
}
