package com.example.util

import com.example.R

import com.example.AppStrings

import android.content.ContentResolver
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.DocumentsContract
import android.provider.MediaStore
import android.provider.OpenableColumns
import android.provider.Settings
import android.webkit.MimeTypeMap
import androidx.core.content.FileProvider
import java.io.File
import java.util.Locale

data class UriFileMeta(
    val displayName: String,
    val sizeBytes: Long,
    val mimeType: String,
)

enum class FileCategory(val label: String) {
    ALL(AppStrings.get(R.string.label_all)),
    IMAGE(AppStrings.get(R.string.label_photos)),
    VIDEO(AppStrings.get(R.string.label_videos)),
    DOCUMENT(AppStrings.get(R.string.label_documents)),
    ARCHIVE(AppStrings.get(R.string.label_archives)),
    OTHER(AppStrings.get(R.string.label_other)),
}

enum class ApkInstallResult {
    STARTED,
    NEED_PERMISSION,
    FAILED,
}

object FileHelper {

    private val allocationLock = Any()

    fun getAppDownloadsDir(context: Context): File {
        val externalDownloads = context.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS)
        val dir = if (externalDownloads != null) {
            File(externalDownloads, "LanDrop")
        } else {
            File(context.filesDir, "downloads")
        }
        if (!dir.exists()) {
            dir.mkdirs()
        }
        return dir
    }

    /**
     * 设备专属接收目录：<接收根目录>/<昵称>-<设备ID后6位>，规则与桌面端 device_download_dir 一致。
     * 昵称仅做文件名安全清洗，设备 ID 取末 6 位字母数字作稳定后缀，避免同名设备串目录。
     * 旧文件仍在接收根目录，按绝对路径读取，无需迁移。
     */
    fun getDeviceDownloadsDir(context: Context, peerName: String, peerId: String): File {
        val root = getAppDownloadsDir(context)
        val safeName = peerName
            .map { if (it in "/\\:*?\"<>|") '_' else it }
            .joinToString("")
            .trim()
            .trim('.')
            .ifBlank { "未知设备" }
        val suffix = peerId
            .filter { it in 'a'..'z' || it in 'A'..'Z' || it in '0'..'9' }
            .takeLast(6)
        val dir = if (suffix.isEmpty()) File(root, safeName) else File(root, "$safeName-$suffix")
        if (!dir.exists()) {
            dir.mkdirs()
        }
        return dir
    }

    /** 设备专属文件夹被清空后移除；接收根目录本身与仍非空、非本目录的文件夹一律不删。 */
    fun deleteEmptyDeviceDir(context: Context, dir: File): Boolean {
        val rootPath = runCatching { getAppDownloadsDir(context).canonicalPath }.getOrNull() ?: return false
        val dirPath = runCatching { dir.canonicalPath }.getOrNull() ?: return false
        if (dirPath == rootPath || !dirPath.startsWith(rootPath + File.separator)) return false
        if (!dir.isDirectory || !dir.listFiles().isNullOrEmpty()) return false
        return runCatching { dir.delete() }.getOrDefault(false)
    }

    fun getChunkTempDir(context: Context, fileId: String): File {
        val sanitizedId = fileId.replace(Regex("[^a-zA-Z0-9_-]"), "_")
        val dir = File(context.cacheDir, "chunk_tmp/$sanitizedId")
        if (!dir.exists()) {
            dir.mkdirs()
        }
        return dir
    }

    /** 只允许删除应用私有目录内的副本，避免误删用户相册或外部原文件。 */
    fun isManagedLocalFile(context: Context, path: String): Boolean {
        val raw = localPathOf(path)
        if (raw.isBlank() || raw.startsWith("content://")) return false
        val target = runCatching { File(raw).canonicalFile }.getOrNull() ?: return false
        if (!target.isFile) return false
        val roots = listOfNotNull(
            context.filesDir,
            context.cacheDir,
            context.getExternalFilesDir(null),
            context.externalCacheDir,
        )
        val targetPath = target.path
        return roots.any { root ->
            val rootPath = runCatching { root.canonicalPath }.getOrNull() ?: return@any false
            targetPath.startsWith(rootPath + File.separator)
        }
    }

    fun deleteManagedLocalFile(context: Context, path: String): Boolean {
        if (!isManagedLocalFile(context, path)) return false
        return runCatching { File(localPathOf(path)).delete() }.getOrDefault(false)
    }

    private fun localPathOf(path: String): String =
        if (path.startsWith("file://")) Uri.parse(path).path.orEmpty() else path

    fun sanitizeFileName(rawName: String): String {
        val base = rawName.substringAfterLast('/').substringAfterLast('\\').trim()
        val cleaned = base.replace(Regex("[\\\\/:*?\"<>|\\x00-\\x1F]"), "_")
        return if (cleaned.isBlank() || cleaned == "." || cleaned == "..") {
            "file_${System.currentTimeMillis()}"
        } else {
            cleaned
        }
    }

    /**
     * Allocates a unique destination file in [directory], automatically appending " (1)", " (2)", ...
     * before the extension if a file with the same name already exists.
     */
    fun allocateUniqueFile(directory: File, desiredName: String): File = synchronized(allocationLock) {
        if (!directory.exists()) {
            directory.mkdirs()
        }
        val cleanName = sanitizeFileName(desiredName)
        var candidate = File(directory, cleanName)
        if (!candidate.exists()) {
            candidate.createNewFile()
            return candidate
        }

        val dotIndex = cleanName.lastIndexOf('.')
        val (stem, ext) = if (dotIndex > 0 && dotIndex < cleanName.length - 1) {
            cleanName.substring(0, dotIndex) to cleanName.substring(dotIndex)
        } else {
            cleanName to ""
        }

        var counter = 1
        while (candidate.exists()) {
            candidate = File(directory, "$stem ($counter)$ext")
            counter++
        }
        candidate.createNewFile()
        return candidate
    }

    fun queryUriMeta(contentResolver: ContentResolver, uri: Uri): UriFileMeta {
        var name = "file_${System.currentTimeMillis()}"
        var size = -1L

        contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { cursor ->
            if (cursor.moveToFirst()) {
                val nameIndex = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                val sizeIndex = cursor.getColumnIndex(OpenableColumns.SIZE)
                if (nameIndex >= 0) {
                    cursor.getString(nameIndex)?.takeIf { it.isNotBlank() }?.let { name = it }
                }
                if (sizeIndex >= 0 && !cursor.isNull(sizeIndex)) {
                    size = cursor.getLong(sizeIndex)
                }
            }
        }

        if (size < 0L) {
            contentResolver.openAssetFileDescriptor(uri, "r")?.use { afd ->
                if (afd.length >= 0L) size = afd.length
            }
        }
        if (size < 0L) {
            size = 0L
        }

        val mime = contentResolver.getType(uri) ?: guessMimeType(name)
        return UriFileMeta(
            displayName = sanitizeFileName(name),
            sizeBytes = size,
            mimeType = mime,
        )
    }

    fun guessMimeType(fileName: String): String {
        val ext = fileName.substringAfterLast('.', "").lowercase(Locale.ROOT)
        if (ext.isEmpty()) return "application/octet-stream"
        if (ext == "svg") return "image/svg+xml"
        return MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext) ?: "application/octet-stream"
    }

    fun isImageMimeOrExt(mimeType: String, fileName: String): Boolean {
        if (mimeType.startsWith("image/", ignoreCase = true)) return true
        val ext = fileName.substringAfterLast('.', "").lowercase(Locale.ROOT)
        return ext in setOf("jpg", "jpeg", "png", "webp", "gif", "bmp", "heic", "heif", "svg")
    }

    fun isVideoMimeOrExt(mimeType: String, fileName: String): Boolean {
        if (mimeType.startsWith("video/", ignoreCase = true)) return true
        val ext = fileName.substringAfterLast('.', "").lowercase(Locale.ROOT)
        return ext in setOf("mp4", "mkv", "avi", "mov", "webm", "m4v", "3gp", "mpeg", "mpg", "ts")
    }

    fun fileCategory(messageType: String, mimeType: String, fileName: String): FileCategory {
        if (messageType.equals("IMAGE", ignoreCase = true) || isImageMimeOrExt(mimeType, fileName)) {
            return FileCategory.IMAGE
        }
        if (messageType.equals("VIDEO", ignoreCase = true) || isVideoMimeOrExt(mimeType, fileName)) {
            return FileCategory.VIDEO
        }
        val ext = fileName.substringAfterLast('.', "").lowercase(Locale.ROOT)
        if (ext in setOf("zip", "rar", "7z", "tar", "gz", "tgz", "bz2", "xz", "iso", "jar")) {
            return FileCategory.ARCHIVE
        }
        if (mimeType.startsWith("text/", ignoreCase = true) ||
            mimeType.equals("application/pdf", ignoreCase = true) ||
            ext in setOf(
                "pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx",
                "txt", "md", "csv", "rtf", "epub", "pages", "numbers", "key",
            )
        ) {
            return FileCategory.DOCUMENT
        }
        return FileCategory.OTHER
    }

    fun localFileUri(context: Context, filePath: String): Uri? = try {
        when {
            filePath.startsWith("content://", ignoreCase = true) ||
                filePath.startsWith("file://", ignoreCase = true) -> Uri.parse(filePath)
            else -> {
                val file = File(filePath)
                if (file.exists()) {
                    FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)
                } else {
                    null
                }
            }
        }
    } catch (_: Exception) {
        null
    }

    fun formatFileSize(bytes: Long): String {
        if (bytes < 1024L) return "$bytes B"
        val kb = bytes / 1024.0
        if (kb < 1024.0) return String.format(Locale.US, "%.1f KB", kb)
        val mb = kb / 1024.0
        if (mb < 1024.0) return String.format(Locale.US, "%.2f MB", mb)
        val gb = mb / 1024.0
        return String.format(Locale.US, "%.2f GB", gb)
    }

    fun createCameraTempUri(context: Context): Pair<Uri, File> {
        val dir = File(context.cacheDir, "camera").apply { mkdirs() }
        val file = File(dir, "IMG_${System.currentTimeMillis()}.jpg")
        val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)
        return uri to file
    }

    fun openLocalFile(context: Context, filePath: String, mimeType: String): Boolean {
        return try {
            val uri = localFileUri(context, filePath) ?: return false
            val resolvedMime = mimeType.ifBlank {
                context.contentResolver.getType(uri)
                    ?: guessMimeType(filePath.substringAfterLast('/').substringBefore('?'))
            }
            val intent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(uri, resolvedMime)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(intent)
            true
        } catch (_: Exception) {
            false
        }
    }

    fun isApk(mimeType: String, fileName: String): Boolean {
        if (mimeType.equals(APK_MIME_TYPE, ignoreCase = true)) return true
        return fileName.substringAfterLast('.', "").equals("apk", ignoreCase = true)
    }

    fun installApk(context: Context, filePath: String): ApkInstallResult {
        return try {
            val uri = when {
                filePath.startsWith("content://", ignoreCase = true) -> Uri.parse(filePath)
                filePath.startsWith("file://", ignoreCase = true) -> Uri.parse(filePath)
                else -> {
                    val file = File(filePath)
                    if (!file.exists()) return ApkInstallResult.FAILED
                    FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)
                }
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
                !context.packageManager.canRequestPackageInstalls()
            ) {
                context.startActivity(
                    Intent(
                        Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:${context.packageName}"),
                    ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
                )
                return ApkInstallResult.NEED_PERMISSION
            }
            val intent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(uri, APK_MIME_TYPE)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(intent)
            ApkInstallResult.STARTED
        } catch (_: Exception) {
            ApkInstallResult.FAILED
        }
    }

    private fun galleryRelativePath(context: Context, root: String, subDir: String?): String {
        val app = sanitizeFileName(context.getString(R.string.app_name))
        val folders = subDir.orEmpty()
            .split('/', '\\')
            .map { sanitizeFileName(it) }
            .filter { it.isNotBlank() }
        return listOf(root, app, *folders.toTypedArray()).joinToString("/")
    }

    fun saveImageToGallery(
        context: Context,
        filePath: String,
        displayName: String,
        subDir: String? = null,
    ): Boolean {
        val source = localFileUri(context, filePath) ?: return false
        val mime = context.contentResolver.getType(source)
            ?.takeIf { it.startsWith("image/", ignoreCase = true) }
            ?: guessMimeType(displayName).takeIf { it.startsWith("image/", ignoreCase = true) }
            ?: "image/jpeg"
        val name = sanitizeFileName(displayName).ifBlank { "IMG_${System.currentTimeMillis()}.jpg" }

        val values = ContentValues().apply {
            put(MediaStore.Images.Media.DISPLAY_NAME, name)
            put(MediaStore.Images.Media.MIME_TYPE, mime)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                put(
                    MediaStore.Images.Media.RELATIVE_PATH,
                    galleryRelativePath(context, Environment.DIRECTORY_PICTURES, subDir),
                )
                put(MediaStore.Images.Media.IS_PENDING, 1)
            }
        }
        val resolver = context.contentResolver
        val target = resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values) ?: return false
        return try {
            resolver.openInputStream(source)?.use { input ->
                resolver.openOutputStream(target)?.use { output ->
                    input.copyTo(output)
                }
            } ?: return false
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                values.clear()
                values.put(MediaStore.Images.Media.IS_PENDING, 0)
                resolver.update(target, values, null, null)
            }
            true
        } catch (_: Exception) {
            resolver.delete(target, null, null)
            false
        }
    }

    fun saveVideoToGallery(
        context: Context,
        filePath: String,
        displayName: String,
        subDir: String? = null,
    ): Boolean {
        val source = localFileUri(context, filePath) ?: return false
        val mime = context.contentResolver.getType(source)
            ?.takeIf { it.startsWith("video/", ignoreCase = true) }
            ?: guessMimeType(displayName).takeIf { it.startsWith("video/", ignoreCase = true) }
            ?: "video/mp4"
        val name = sanitizeFileName(displayName).ifBlank { "VID_${System.currentTimeMillis()}.mp4" }

        val values = ContentValues().apply {
            put(MediaStore.Video.Media.DISPLAY_NAME, name)
            put(MediaStore.Video.Media.MIME_TYPE, mime)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                put(
                    MediaStore.Video.Media.RELATIVE_PATH,
                    galleryRelativePath(context, Environment.DIRECTORY_MOVIES, subDir),
                )
                put(MediaStore.Video.Media.IS_PENDING, 1)
            }
        }
        val resolver = context.contentResolver
        val target = resolver.insert(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, values) ?: return false
        return try {
            resolver.openInputStream(source)?.use { input ->
                resolver.openOutputStream(target)?.use { output ->
                    input.copyTo(output)
                }
            } ?: return false
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                values.clear()
                values.put(MediaStore.Video.Media.IS_PENDING, 0)
                resolver.update(target, values, null, null)
            }
            true
        } catch (_: Exception) {
            resolver.delete(target, null, null)
            false
        }
    }

    /**
     * 复制文件到系统AppStrings.get(R.string.action_download)目录（公开可见）。
     */
    fun saveFileToDownloads(context: Context, filePath: String, displayName: String): Boolean {
        val source = localFileUri(context, filePath) ?: return false
        val name = sanitizeFileName(displayName).ifBlank { "file_${System.currentTimeMillis()}" }
        val mime = context.contentResolver.getType(source)
            ?.takeIf { it != "application/octet-stream" }
            ?: guessMimeType(name)

        val values = ContentValues().apply {
            put(MediaStore.Downloads.DISPLAY_NAME, name)
            put(MediaStore.Downloads.MIME_TYPE, mime)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
                put(MediaStore.Downloads.IS_PENDING, 1)
            }
        }
        val resolver = context.contentResolver
        val target = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values) ?: return false
        return try {
            resolver.openInputStream(source)?.use { input ->
                resolver.openOutputStream(target)?.use { output -> input.copyTo(output) }
            } ?: return false
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                values.clear()
                values.put(MediaStore.Downloads.IS_PENDING, 0)
                resolver.update(target, values, null, null)
            }
            true
        } catch (_: Exception) {
            resolver.delete(target, null, null)
            false
        }
    }

    /**
     * 把本地文件写入用户授权的 SAF 目录树。
     * [relativePath] 以 '/' 分隔，最后一段为文件名，其余为需创建/复用的子目录。
     */
    fun writeFileToTree(
        context: Context,
        treeUri: Uri,
        relativePath: String,
        source: File,
        mimeType: String,
    ): Boolean {
        val resolver = context.contentResolver
        val rootDocId = DocumentsContract.getTreeDocumentId(treeUri)
        var parentDocUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, rootDocId)
        val segments = relativePath.split('/', '\\')
            .map { sanitizeFileName(it) }
            .filter { it.isNotBlank() }
        if (segments.isEmpty()) return false

        for (seg in segments.dropLast(1)) {
            val childId = findTreeChildId(resolver, treeUri, parentDocUri, seg)
            parentDocUri = if (childId != null) {
                DocumentsContract.buildDocumentUriUsingTree(treeUri, childId)
            } else {
                DocumentsContract.createDocument(
                    resolver,
                    parentDocUri,
                    DocumentsContract.Document.MIME_TYPE_DIR,
                    seg,
                ) ?: return false
            }
        }

        val fileName = segments.last()
        val targetUri = findTreeChildId(resolver, treeUri, parentDocUri, fileName)
            ?.let { DocumentsContract.buildDocumentUriUsingTree(treeUri, it) }
            ?: DocumentsContract.createDocument(resolver, parentDocUri, mimeType, fileName)
            ?: return false

        return try {
            resolver.openOutputStream(targetUri, "wt")?.use { output ->
                source.inputStream().use { input -> input.copyTo(output) }
            } ?: return false
            true
        } catch (_: Exception) {
            false
        }
    }

    private fun findTreeChildId(
        resolver: ContentResolver,
        treeUri: Uri,
        parentDocUri: Uri,
        displayName: String,
    ): String? {
        val parentDocId = DocumentsContract.getDocumentId(parentDocUri)
        val childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, parentDocId)
        resolver.query(
            childrenUri,
            arrayOf(
                DocumentsContract.Document.COLUMN_DOCUMENT_ID,
                DocumentsContract.Document.COLUMN_DISPLAY_NAME,
            ),
            null,
            null,
            null,
        )?.use { cursor ->
            val idIndex = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_DOCUMENT_ID)
            val nameIndex = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_DISPLAY_NAME)
            if (idIndex < 0 || nameIndex < 0) return null
            while (cursor.moveToNext()) {
                if (cursor.getString(nameIndex) == displayName) return cursor.getString(idIndex)
            }
        }
        return null
    }

    private const val APK_MIME_TYPE = "application/vnd.android.package-archive"
}
