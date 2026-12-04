package com.example

import android.app.Application
import android.app.NotificationChannel
import android.app.NotificationManager
import android.os.Build
import com.example.network.LanEngine

class LanDropApplication : Application() {

    val lanEngine: LanEngine by lazy { LanEngine(this) }

    override fun onCreate() {
        super.onCreate()
        createNotificationChannels()
    }

    private fun createNotificationChannels() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val manager = getSystemService(NotificationManager::class.java) ?: return

            val serviceChannel = NotificationChannel(
                CHANNEL_SERVICE,
                getString(R.string.notification_channel_service),
                NotificationManager.IMPORTANCE_LOW,
            ).apply {
                description = "保持局域网 UDP 设备发现与文件接收服务持续运行"
                setShowBadge(false)
            }

            val messageChannel = NotificationChannel(
                CHANNEL_MESSAGES,
                getString(R.string.notification_channel_messages),
                NotificationManager.IMPORTANCE_HIGH,
            ).apply {
                description = "收到局域网好友新消息或文件时提醒"
            }

            val silentMessageChannel = NotificationChannel(
                CHANNEL_MESSAGES_SILENT,
                "${getString(R.string.notification_channel_messages)} · 静音",
                NotificationManager.IMPORTANCE_HIGH,
            ).apply {
                description = "关闭提示音后接收局域网好友新消息或文件"
                setSound(null, null)
            }

            val quietServiceChannel = NotificationChannel(
                CHANNEL_SERVICE_QUIET,
                "${getString(R.string.notification_channel_service)} · 静默",
                NotificationManager.IMPORTANCE_MIN,
            ).apply {
                description = "关闭通知后仅保留后台传输服务"
                setShowBadge(false)
            }

            manager.createNotificationChannel(serviceChannel)
            manager.createNotificationChannel(messageChannel)
            manager.createNotificationChannel(silentMessageChannel)
            manager.createNotificationChannel(quietServiceChannel)
        }
    }

    companion object {
        const val CHANNEL_SERVICE = "landrop_foreground_service"
        const val CHANNEL_MESSAGES = "landrop_incoming_messages"
        const val CHANNEL_MESSAGES_SILENT = "landrop_incoming_messages_silent"
        const val CHANNEL_SERVICE_QUIET = "landrop_foreground_service_quiet"
    }
}
