package com.example.util

import com.example.R

import com.example.AppStrings

import android.content.Context
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.graphics.Bitmap
import androidx.core.graphics.drawable.toBitmap
import java.io.File
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

data class InstalledApp(
    val label: String,
    val packageName: String,
    val versionName: String,
    val sizeBytes: Long,
    val icon: Bitmap?,
)

/** 读取本机已安装的可启动应用，并导出 APK 到缓存 */
object InstalledAppsRepository {

    suspend fun load(context: Context): List<InstalledApp> = withContext(Dispatchers.IO) {
        val packageManager = context.packageManager
        val apps = runCatching {
            packageManager.getInstalledApplications(PackageManager.GET_META_DATA)
        }.getOrDefault(emptyList())
        apps.asSequence()
            .filter { packageManager.getLaunchIntentForPackage(it.packageName) != null }
            .mapNotNull { info -> runCatching { toInstalledApp(packageManager, info) }.getOrNull() }
            .distinctBy { it.packageName }
            .sortedBy { it.label.lowercase() }
            .toList()
    }

    suspend fun copyApkToCache(context: Context, app: InstalledApp): Result<File> =
        withContext(Dispatchers.IO) {
            runCatching {
                val info = context.packageManager.getApplicationInfo(app.packageName, 0)
                val source = File(info.sourceDir)
                require(source.isFile) { AppStrings.get(R.string.error_apk_not_found) }
                val dir = File(context.cacheDir, "outgoing_apps").apply { mkdirs() }
                val safeName = app.label.replace(Regex("""[\\/:*?"<>|]"""), "_")
                val target = FileHelper.allocateUniqueFile(
                    dir,
                    "$safeName-${app.versionName.ifBlank { "app" }}.apk",
                )
                // allocateUniqueFile 已创建占位文件，此处必须覆盖写入
                source.copyTo(target, overwrite = true)
                target
            }
        }

    private fun toInstalledApp(
        packageManager: PackageManager,
        info: ApplicationInfo,
    ): InstalledApp {
        val label = runCatching { packageManager.getApplicationLabel(info).toString() }
            .getOrDefault(info.packageName)
        val versionName = runCatching {
            packageManager.getPackageInfo(info.packageName, 0).versionName.orEmpty()
        }.getOrDefault("")
        val size = runCatching { File(info.sourceDir).length() }.getOrDefault(0L)
        val icon = runCatching {
            info.loadIcon(packageManager).toBitmap(width = 96, height = 96)
        }.getOrNull()
        return InstalledApp(
            label = label,
            packageName = info.packageName,
            versionName = versionName,
            sizeBytes = size,
            icon = icon,
        )
    }
}
