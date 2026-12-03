package com.lanlink.android.net

import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns
import java.io.File
import java.util.UUID

object TransferHelper {
    /** 将 SAF Uri 落到 app cacheDir 下的临时文件，返回 (原始名, 大小, File) */
    fun prepare(ctx: Context, uri: Uri): Triple<String, Long, File> {
        val resolver = ctx.contentResolver
        var name = "file_${UUID.randomUUID().toString().take(8)}"
        var size = -1L
        resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)
            ?.use { c ->
                if (c.moveToFirst()) {
                    val iName = c.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                    if (iName >= 0) name = c.getString(iName) ?: name
                    val iSize = c.getColumnIndex(OpenableColumns.SIZE)
                    if (iSize >= 0) size = c.getLong(iSize)
                }
            }
        if (name.isBlank()) name = "未命名文件"

        val file = File(ctx.cacheDir, "lanlink-send-${System.currentTimeMillis()}-${UUID.randomUUID().toString().take(8)}")
        resolver.openInputStream(uri)?.use { input ->
            file.outputStream().use { output -> input.copyTo(output) }
        } ?: throw IllegalStateException("无法读取所选文件")

        if (size <= 0) size = file.length()
        return Triple(name, size, file)
    }
}
