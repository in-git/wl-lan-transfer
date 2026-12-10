package com.example

import android.app.Application
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.os.Build
import com.example.network.LanEngine
import com.example.share.ShareShortcuts

class LanDropApplication : Application() {

    val lanEngine: LanEngine by lazy { LanEngine(this) }

    override fun attachBaseContext(base: Context) {
        super.attachBaseContext(AppLocale.wrap(base))
    }

    override fun onCreate() {
        super.onCreate()
        AppStrings.init(this)
        // 旧版本会把最近会话发布成桌面长按快捷方式，升级后统一清理一次。
        ShareShortcuts.clear(this)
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
                description = AppStrings.get(R.string.channel_service_desc)
                setShowBadge(false)
            }

            val messageChannel = NotificationChannel(
                CHANNEL_MESSAGES,
                getString(R.string.notification_channel_messages),
                NotificationManager.IMPORTANCE_HIGH,
            ).apply {
                description = AppStrings.get(R.string.channel_messages_desc)
            }

            val silentMessageChannel = NotificationChannel(
                CHANNEL_MESSAGES_SILENT,
                getString(R.string.notification_channel_messages_silent, getString(R.string.notification_channel_messages)),
                NotificationManager.IMPORTANCE_HIGH,
            ).apply {
                description = AppStrings.get(R.string.channel_silent_desc)
                setSound(null, null)
            }

            val quietServiceChannel = NotificationChannel(
                CHANNEL_SERVICE_QUIET,
                getString(R.string.notification_channel_service_quiet, getString(R.string.notification_channel_service)),
                NotificationManager.IMPORTANCE_MIN,
            ).apply {
                description = AppStrings.get(R.string.channel_quiet_desc)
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
