package com.example.update

import com.example.R

import com.example.AppStrings

import android.content.Context
import android.content.Intent
import android.content.pm.PackageInfo
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import com.example.BuildConfig
import java.io.File
import java.security.MessageDigest
import java.util.Locale
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import okhttp3.OkHttpClient
import okhttp3.Request
import java.net.URI
import java.security.DigestOutputStream
import java.util.concurrent.TimeUnit

@Serializable
data class AndroidUpdateManifest(
    val versionCode: Int,
    val versionName: String,
    val apkUrl: String,
    val sha256: String,
    val releaseNotes: List<String> = emptyList(),
)

data class AppUpdateInfo(
    val manifest: AndroidUpdateManifest,
    val downloadUrl: String,
)

internal fun isUpdateAvailable(remoteVersionCode: Int, currentVersionCode: Int): Boolean =
    remoteVersionCode > currentVersionCode

internal fun resolveApkDownloadUrl(manifestUrl: String, apkUrl: String): String {
    val downloadUri = URI.create(manifestUrl).resolve(apkUrl)
    require(downloadUri.scheme == "http" || downloadUri.scheme == "https") { AppStrings.get(R.string.error_apk_url_scheme) }
    require(!downloadUri.host.isNullOrBlank()) { AppStrings.get(R.string.error_apk_url_invalid) }
    return downloadUri.toString()
}

class AppUpdateManager(private val context: Context) {
    private val json = Json { ignoreUnknownKeys = true }
    private val client = OkHttpClient.Builder()
        .connectTimeout(10, TimeUnit.SECONDS)
        .readTimeout(60, TimeUnit.SECONDS)
        .build()

    suspend fun checkForUpdates(manifestUrl: String): AppUpdateInfo? = withContext(Dispatchers.IO) {
        val request = Request.Builder().url(manifestUrl).get().build()
        val call = client.newCall(request)
        currentCoroutineContext()[Job]?.invokeOnCompletion { cause ->
            if (cause is CancellationException) call.cancel()
        }

        call.execute().use { response ->
            if (!response.isSuccessful) error("HTTP ${response.code}")
            val body = response.body?.string().orEmpty()
            val manifest = json.decodeFromString(AndroidUpdateManifest.serializer(), body)
            require(manifest.versionCode > 0) { AppStrings.get(R.string.error_invalid_version_code) }
            require(manifest.versionName.isNotBlank()) { AppStrings.get(R.string.error_version_name_empty) }
            require(manifest.apkUrl.isNotBlank()) { AppStrings.get(R.string.error_apk_url_empty) }
            require(SHA256_PATTERN.matches(manifest.sha256)) { AppStrings.get(R.string.error_invalid_sha256) }

            val downloadUrl = resolveApkDownloadUrl(manifestUrl, manifest.apkUrl)

            if (!isUpdateAvailable(manifest.versionCode, BuildConfig.VERSION_CODE)) {
                null
            } else {
                AppUpdateInfo(manifest, downloadUrl)
            }
        }
    }

    suspend fun download(
        info: AppUpdateInfo,
        onProgress: (downloaded: Long, total: Long) -> Unit,
    ): File = withContext(Dispatchers.IO) {
        val updatesDir = File(context.filesDir, "downloads/updates").apply { mkdirs() }
        val target = File(updatesDir, "WenlongFileTransfer-${info.manifest.versionCode}.apk")
        if (target.isFile && sha256(target).equals(info.manifest.sha256, ignoreCase = true)) {
            return@withContext target
        }

        val part = File(updatesDir, "${target.name}.part")
        part.delete()
        val request = Request.Builder().url(info.downloadUrl).get().build()
        val call = client.newCall(request)
        currentCoroutineContext()[Job]?.invokeOnCompletion { cause ->
            if (cause is CancellationException) call.cancel()
        }

        try {
            call.execute().use { response ->
                if (!response.isSuccessful) error(AppStrings.get(R.string.error_download_failed_http, response.code))
                val body = response.body ?: error(AppStrings.get(R.string.error_empty_download_response))
                val total = body.contentLength()
                val digest = MessageDigest.getInstance("SHA-256")
                var downloaded = 0L

                part.outputStream().use { fileOutput ->
                    DigestOutputStream(fileOutput.buffered(), digest).use { output ->
                        body.byteStream().use { input ->
                            val buffer = ByteArray(DEFAULT_BUFFER_SIZE)
                            while (true) {
                                currentCoroutineContext().ensureActive()
                                val count = input.read(buffer)
                                if (count < 0) break
                                output.write(buffer, 0, count)
                                downloaded += count
                                onProgress(downloaded, total)
                            }
                        }
                    }
                }

                val actualSha256 = digest.digest().toHexString()
                if (!actualSha256.equals(info.manifest.sha256, ignoreCase = true)) {
                    error(AppStrings.get(R.string.error_apk_checksum_failed))
                }
            }

            target.delete()
            if (!part.renameTo(target)) error(AppStrings.get(R.string.error_cannot_save_apk))
            target
        } finally {
            if (part.exists()) part.delete()
        }
    }

    fun validateApk(file: File, info: AppUpdateInfo) {
        val archive = context.packageManager.getPackageArchiveInfo(file.absolutePath, 0)
            ?: error(AppStrings.get(R.string.error_cannot_read_apk))
        if (archive.packageName != context.packageName) {
            error(AppStrings.get(R.string.error_apk_package_mismatch))
        }
        if (archive.versionCodeLong() != info.manifest.versionCode.toLong()) {
            error(AppStrings.get(R.string.error_apk_version_mismatch))
        }
    }

    fun canRequestPackageInstalls(): Boolean =
        Build.VERSION.SDK_INT < Build.VERSION_CODES.O || context.packageManager.canRequestPackageInstalls()

    fun createInstallIntent(file: File): Intent {
        val uri = FileProvider.getUriForFile(
            context,
            "${context.packageName}.fileprovider",
            file,
        )
        return Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(uri, APK_MIME_TYPE)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
        }
    }

    fun createInstallPermissionIntent(): Intent = Intent(
        Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
        Uri.parse("package:${context.packageName}"),
    )

    private fun sha256(file: File): String {
        val digest = MessageDigest.getInstance("SHA-256")
        file.inputStream().use { input ->
            val buffer = ByteArray(DEFAULT_BUFFER_SIZE)
            while (true) {
                val count = input.read(buffer)
                if (count < 0) break
                digest.update(buffer, 0, count)
            }
        }
        return digest.digest().toHexString()
    }

    @Suppress("DEPRECATION")
    private fun PackageInfo.versionCodeLong(): Long =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) longVersionCode else versionCode.toLong()

    private fun ByteArray.toHexString(): String = joinToString("") { byte ->
        String.format(Locale.US, "%02x", byte.toInt() and 0xff)
    }

    private companion object {
        const val APK_MIME_TYPE = "application/vnd.android.package-archive"
        val SHA256_PATTERN = Regex("^[0-9a-fA-F]{64}$")
    }
}
