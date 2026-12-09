package com.example.share

import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Typeface
import android.os.Build
import androidx.core.content.pm.ShortcutInfoCompat
import androidx.core.content.pm.ShortcutManagerCompat
import androidx.core.graphics.drawable.IconCompat
import com.example.AppStrings
import com.example.MainActivity
import com.example.R
import com.example.data.local.PeerEntity
import kotlin.math.abs

/** 把最近会话发布为系统分享面板顶部的直接分享目标 */
object ShareShortcuts {
    const val EXTRA_SHARE_PEER = "com.example.extra.SHARE_PEER"
    const val SHARE_CATEGORY = "com.example.share.category.ANY"

    private const val MAX_AGE_MS = 30L * 24 * 60 * 60 * 1000
    private val palette = intArrayOf(
        0xFF0A84FF.toInt(),
        0xFF34C759.toInt(),
        0xFFFF9F0A.toInt(),
        0xFFFF375F.toInt(),
        0xFFBF5AF2.toInt(),
        0xFF30B0C7.toInt(),
        0xFF64D2FF.toInt(),
        0xFFFFD60A.toInt(),
    )

    fun sync(context: Context, peers: List<PeerEntity>) {
        val max = ShortcutManagerCompat.getMaxShortcutCountPerActivity(context)
        if (max <= 0) return
        val now = System.currentTimeMillis()
        val shortcuts = peers
            .filter { peer ->
                peer.isOnline || (peer.lastMessageTime > 0 && now - peer.lastMessageTime <= MAX_AGE_MS)
            }
            .sortedWith(
                compareByDescending<PeerEntity> { it.lastMessageTime }
                    .thenByDescending { it.isOnline },
            )
            .take(max)
            .map { peer -> buildShortcut(context, peer) }
        runCatching { ShortcutManagerCompat.setDynamicShortcuts(context, shortcuts) }
    }

    private fun buildShortcut(context: Context, peer: PeerEntity): ShortcutInfoCompat {
        val label = peer.nickname.trim().ifBlank { peer.deviceCode }
        val intent = Intent(context, MainActivity::class.java).apply {
            action = Intent.ACTION_SEND
            putExtra(EXTRA_SHARE_PEER, peer.deviceCode)
        }
        return ShortcutInfoCompat.Builder(context, peer.deviceCode)
            .setShortLabel(label.take(9))
            .setLongLabel(AppStrings.get(R.string.share_shortcut_long_label, label))
            .setIcon(deviceIcon(context, peer.deviceCode, label))
            .setIntent(intent)
            .setCategories(setOf(SHARE_CATEGORY))
            .build()
    }

    private fun deviceIcon(context: Context, code: String, name: String): IconCompat {
        val size = (108 * context.resources.displayMetrics.density).toInt().coerceAtLeast(108)
        val bitmap = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bitmap)
        val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = palette[abs(code.hashCode()) % palette.size]
        }
        val center = size / 2f
        canvas.drawCircle(center, center, size / 3f, paint)
        paint.apply {
            color = Color.WHITE
            textAlign = Paint.Align.CENTER
            textSize = size * 0.3f
            typeface = Typeface.DEFAULT_BOLD
        }
        val label = name.trim().firstOrNull()?.uppercaseChar()?.toString() ?: "#"
        val metrics = paint.fontMetrics
        canvas.drawText(label, center, center - (metrics.ascent + metrics.descent) / 2f, paint)
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            IconCompat.createWithAdaptiveBitmap(bitmap)
        } else {
            IconCompat.createWithBitmap(bitmap)
        }
    }
}
