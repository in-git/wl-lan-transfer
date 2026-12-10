package com.example.share

import android.content.Context
import androidx.core.content.pm.ShortcutManagerCompat

/** 兼容旧版本：清空此前发布到桌面长按菜单与分享面板的动态快捷方式。 */
object ShareShortcuts {
    const val EXTRA_SHARE_PEER = "com.example.extra.SHARE_PEER"

    fun clear(context: Context) {
        runCatching { ShortcutManagerCompat.removeAllDynamicShortcuts(context) }
    }
}
