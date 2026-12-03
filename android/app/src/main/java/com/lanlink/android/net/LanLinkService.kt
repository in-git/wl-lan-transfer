package com.lanlink.android.net

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import com.lanlink.android.R
import com.lanlink.android.data.HistoryStore
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch

class LanLinkService : Service() {
    companion object {
        private const val CHANNEL = "lanlink-service"
        const val ACTION_START = "com.lanlink.android.START"
        const val ACTION_STOP = "com.lanlink.android.STOP"

        @Volatile private var serviceRunning = false

        lateinit var instance: LanLinkService
            private set
        lateinit var store: HistoryStore
            private set
        lateinit var discovery: Discovery
            private set
        lateinit var transfer: FileTransfer
            private set

        /**
         * 提前初始化核心对象。Activity 首帧就要读 store，不能等 Service.onCreate 的异步回调。
         */
        fun ensureCore(context: Context) {
            if (::store.isInitialized) return
            synchronized(this) {
                if (::store.isInitialized) return
                val app = context.applicationContext
                val coreScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
                store = HistoryStore(app)
                discovery = Discovery(coreScope, store, app)
                transfer = FileTransfer(store, discovery)
            }
        }

        fun start(context: Context) {
            ensureCore(context)
            val intent = Intent(context, LanLinkService::class.java).apply { action = ACTION_START }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) context.startForegroundService(intent)
            else context.startService(intent)
        }

        fun stop(context: Context) {
            context.startService(Intent(context, LanLinkService::class.java).apply { action = ACTION_STOP })
        }
    }

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        instance = this
        ensureCore(this)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP -> {
                stopSelf()
                return START_NOT_STICKY
            }
            ACTION_START, null -> {
                startForeground(1, buildNotification())
                if (!serviceRunning) {
                    serviceRunning = true
                    scope.launch {
                        discovery.start()
                        runCatching { transfer.start() }
                    }
                }
            }
        }
        return START_STICKY
    }

    override fun onDestroy() {
        serviceRunning = false
        runCatching { transfer.stop() }
        discovery.stop()
        scope.cancel()
        super.onDestroy()
    }

    private fun buildNotification(): Notification {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = getSystemService(NotificationManager::class.java)
            if (nm.getNotificationChannel(CHANNEL) == null) {
                nm.createNotificationChannel(
                    NotificationChannel(
                        CHANNEL, getString(R.string.notification_channel),
                        NotificationManager.IMPORTANCE_LOW
                    ).apply { setShowBadge(false) }
                )
            }
        }
        return NotificationCompat.Builder(this, CHANNEL)
            .setContentTitle(getString(R.string.app_name))
            .setContentText("局域网传输服务运行中")
            .setSmallIcon(android.R.drawable.stat_notify_sync)
            .setOngoing(true).build()
    }
}
