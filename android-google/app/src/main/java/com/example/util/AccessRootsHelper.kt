package com.example.util

import com.example.R

import com.example.AppStrings

import android.content.ContentUris
import android.content.ContentValues
import android.content.Context
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import com.example.data.model.RemoteEntry
import com.example.data.model.RemoteListing
import java.io.BufferedInputStream
import java.io.ByteArrayInputStream
import java.io.File
import java.io.FileInputStream
import java.io.FileNotFoundException
import java.io.InputStream
import java.util.Locale
import org.json.JSONObject

/** 远程迁入文件的分类，用于聊天卡片统计与 toast 提示 */
enum class RemoteImportKind {
    FILE,
    IMAGE,
    VIDEO,
    AUDIO,
    DOCUMENT,
}

data class AccessWriteResult(
    val folderLabel: String,
    val kind: RemoteImportKind,
)

/** 远程访问同时支持 SAF 文件夹、全部文件、系统媒体分类与已安装应用 */
object AccessRootsHelper {

    const val MEDIA_IMAGES = "media://images"
    const val MEDIA_IMAGES_ALBUM = "media://images/album"
    const val MEDIA_IMAGES_ALL = "media://images/all"
    const val MEDIA_IMAGES_FILE = "media://images/file"
    const val MEDIA_VIDEOS = "media://videos"
    const val MEDIA_AUDIO = "media://audio"
    const val MEDIA_DOCUMENTS = "media://documents"
    const val MEDIA_ARCHIVES = "media://archives"
    const val MEDIA_APK = "media://apk"
    const val APPS = "app://installed"
    const val ALL_FILES = "storage://all"

    data class MediaRoot(
        val label: String,
        val path: String,
        val category: MediaCategory,
    )

    val mediaRoots = listOf(
        MediaRoot(AppStrings.get(R.string.label_photos), MEDIA_IMAGES, MediaCategory.IMAGE),
        MediaRoot(AppStrings.get(R.string.label_videos), MEDIA_VIDEOS, MediaCategory.VIDEO),
        MediaRoot(AppStrings.get(R.string.label_audio), MEDIA_AUDIO, MediaCategory.AUDIO),
        MediaRoot(AppStrings.get(R.string.label_documents), MEDIA_DOCUMENTS, MediaCategory.DOCUMENT),
        MediaRoot(AppStrings.get(R.string.label_archives), MEDIA_ARCHIVES, MediaCategory.ARCHIVE),
        MediaRoot(AppStrings.get(R.string.label_apk), MEDIA_APK, MediaCategory.APK),
    )

    class AccessFile(
        val name: String,
        val length: Long?,
        val stream: InputStream,
    )

    fun isMediaRoot(path: String): Boolean = mediaRoots.any { it.path == path }

    fun isAppRoot(path: String): Boolean = path == APPS

    fun isAllFilesRoot(path: String): Boolean = path == ALL_FILES

    suspend fun list(context: Context, roots: List<String>, path: String): RemoteListing {
        if (path.isBlank()) {
            val entries = roots.mapNotNull { root ->
                val media = mediaRoots.firstOrNull { it.path == root }
                when {
                    media != null -> RemoteEntry(
                        name = media.label,
                        path = media.path,
                        isDir = true,
                        size = 0L,
                    )

                    root == APPS -> RemoteEntry(
                        name = AppStrings.get(R.string.label_app_info),
                        path = APPS,
                        isDir = true,
                        size = 0L,
                    )

                    root == ALL_FILES -> RemoteEntry(
                        name = AppStrings.get(R.string.label_all_files),
                        path = ALL_FILES,
                        isDir = true,
                        size = 0L,
                    )

                    else -> {
                        val uri = runCatching { Uri.parse(root) }.getOrNull()
                            ?: return@mapNotNull null
                        if (!SafAccessHelper.isLocalTree(uri)) return@mapNotNull null
                        RemoteEntry(
                            name = SafAccessHelper.displayName(context, uri),
                            path = root,
                            isDir = true,
                            size = 0L,
                        )
                    }
                }
            }
            return RemoteListing(path = "", entries = entries)
        }

        val media = mediaRoots.firstOrNull { path == it.path || path.startsWith("${it.path}/") }
        if (media != null) {
            if (media.path !in roots) throw AccessPathDeniedException()
            if (media.category == MediaCategory.IMAGE) {
                return listImages(context, path)
            }
            if (path != media.path) throw AccessEntryNotFoundException()
            val items = try {
                MediaLibraryRepository.load(context, media.category, limit = 1000)
            } catch (_: SecurityException) {
                throw AccessPathDeniedException()
            }
            return RemoteListing(
                path = path,
                entries = items.map { item ->
                    RemoteEntry(
                        name = item.displayName,
                        path = "${media.path}/${item.uri.lastPathSegment}",
                        isDir = false,
                        size = item.sizeBytes,
                        modified = item.dateModified * 1000L,
                    )
                },
            )
        }

        if (path == APPS) {
            if (APPS !in roots) throw AccessPathDeniedException()
            return RemoteListing(path = APPS, entries = installedAppEntries(context))
        }

        if (path == ALL_FILES || path.startsWith("$ALL_FILES/")) {
            if (ALL_FILES !in roots) throw AccessPathDeniedException()
            return listAllFiles(path)
        }

        if (path.startsWith(MEDIA_SCHEME) || path.startsWith(APPS_SCHEME) || path.startsWith(ALL_FILES_SCHEME)) {
            throw AccessEntryNotFoundException()
        }
        return SafAccessHelper.list(context, safRoots(roots), path)
    }

    private suspend fun listImages(context: Context, path: String): RemoteListing {
        if (path == MEDIA_IMAGES) {
            val buckets = MediaLibraryRepository.loadImageBuckets(context)
            val duplicateNames = buckets.groupingBy { it.name }.eachCount()
            val entries = ArrayList<RemoteEntry>()
            entries += RemoteEntry(
                name = "全部图片",
                path = MEDIA_IMAGES_ALL,
                isDir = true,
                size = 0L,
                childCount = buckets.sumOf { it.count },
                subDirCount = 0,
            )
            buckets.forEach { bucket ->
                val suffix = if (
                    (duplicateNames[bucket.name] ?: 0) > 1 && bucket.relativePath.isNotBlank()
                ) {
                    " · ${bucket.relativePath.trim('/')}"
                } else {
                    ""
                }
                entries += RemoteEntry(
                    name = "${bucket.name}$suffix",
                    path = "$MEDIA_IMAGES_ALBUM/${bucket.id}",
                    isDir = true,
                    size = 0L,
                    childCount = bucket.count,
                    subDirCount = 0,
                )
            }
            return RemoteListing(path = path, entries = entries)
        }

        if (path == MEDIA_IMAGES_ALL) {
            return RemoteListing(path = path, entries = imageFiles(context, bucketId = null))
        }

        if (path.startsWith("$MEDIA_IMAGES_ALBUM/")) {
            val bucketId = validateBucketId(path.removePrefix("$MEDIA_IMAGES_ALBUM/"))
            return RemoteListing(path = path, entries = imageFiles(context, bucketId))
        }

        throw AccessEntryNotFoundException()
    }

    private suspend fun imageFiles(context: Context, bucketId: String?): List<RemoteEntry> =
        MediaLibraryRepository.loadImageItems(context, bucketId).map { item ->
            RemoteEntry(
                name = item.displayName,
                path = "$MEDIA_IMAGES_FILE/${item.id}",
                isDir = false,
                size = item.sizeBytes,
                modified = item.dateModified * 1000L,
            )
        }

    private fun validateBucketId(value: String): String {
        if (value.isBlank() || value.length > 64) throw AccessEntryNotFoundException()
        if (value.any { !it.isLetterOrDigit() && it != '-' && it != '_' }) {
            throw AccessEntryNotFoundException()
        }
        return value
    }

    fun openFile(
        context: Context,
        roots: List<String>,
        path: String,
        knownName: String? = null,
        knownSize: Long? = null,
    ): AccessFile {
        if (path == MEDIA_IMAGES || path.startsWith("$MEDIA_IMAGES/")) {
            if (MEDIA_IMAGES !in roots) throw AccessPathDeniedException()
            val id = parseImageFileId(path) ?: throw AccessEntryNotFoundException()
            return openMediaStoreImage(context, id, knownName, knownSize)
        }

        val media = mediaRoots.firstOrNull { path.startsWith("${it.path}/") }
        if (media != null) {
            if (media.path !in roots) throw AccessPathDeniedException()
            val id = path.substringAfterLast('/').toLongOrNull()
                ?: throw AccessEntryNotFoundException()
            val collection = when (media.category) {
                MediaCategory.IMAGE -> MediaStore.Images.Media.EXTERNAL_CONTENT_URI
                MediaCategory.VIDEO -> MediaStore.Video.Media.EXTERNAL_CONTENT_URI
                MediaCategory.AUDIO -> MediaStore.Audio.Media.EXTERNAL_CONTENT_URI
                else -> MediaStore.Files.getContentUri("external")
            }
            val uri = ContentUris.withAppendedId(collection, id)
            val (name, size) = if (!knownName.isNullOrEmpty() && knownSize != null) {
                Pair<String, Long?>(knownName, knownSize)
            } else {
                queryMeta(context, uri) ?: throw AccessEntryNotFoundException()
            }
            val stream = try {
                context.contentResolver.openInputStream(uri)
            } catch (_: SecurityException) {
                throw AccessPathDeniedException()
            } ?: throw AccessEntryNotFoundException()
            return AccessFile(name, size, stream)
        }

        if (path.startsWith("$APPS/")) {
            if (APPS !in roots) throw AccessPathDeniedException()
            return appInfoFile(context, path.removePrefix("$APPS/"))
        }

        if (path == ALL_FILES || path.startsWith("$ALL_FILES/")) {
            if (ALL_FILES !in roots) throw AccessPathDeniedException()
            return openAllFiles(path)
        }

        if (path.startsWith(MEDIA_SCHEME) || path.startsWith(APPS_SCHEME) || path.startsWith(ALL_FILES_SCHEME)) {
            throw AccessEntryNotFoundException()
        }
        val file = SafAccessHelper.openFile(context, safRoots(roots), path, knownName, knownSize)
        return AccessFile(file.name, file.length, file.stream)
    }

    /** 把控制方发来的文件写入已授权目录下当前浏览的位置 */
    fun writeFile(
        context: Context,
        roots: List<String>,
        path: String,
        name: String,
        mime: String,
        input: InputStream,
    ): AccessWriteResult {
        val safeName = FileHelper.sanitizeFileName(name)
        val targetPath = path.ifBlank { roots.firstOrNull().orEmpty() }
        val media = mediaRoots.firstOrNull { targetPath == it.path || targetPath.startsWith("${it.path}/") }
        if (media != null) {
            if (media.path !in roots) throw AccessPathDeniedException()
            val albumId = if (
                media.category == MediaCategory.IMAGE &&
                targetPath.startsWith("$MEDIA_IMAGES_ALBUM/")
            ) {
                targetPath.removePrefix("$MEDIA_IMAGES_ALBUM/")
            } else {
                null
            }
            val album = if (albumId != null) {
                MediaLibraryRepository.resolveImageAlbum(context, albumId)
                    ?.takeIf { it.relativePath.isNotBlank() }
                    ?: throw AccessEntryNotFoundException()
            } else {
                null
            }
            writeMediaStore(
                context,
                media.category,
                safeName,
                mime,
                input,
                targetRelativeDir = album?.relativePath?.takeIf { it.isNotBlank() },
            )
            return AccessWriteResult(
                folderLabel = album?.name?.takeIf { it.isNotBlank() }
                    ?: mediaFolderLabel(media.category),
                kind = if (album != null) {
                    classifyImportKind(mime, safeName)
                } else {
                    mediaImportKind(media.category)
                },
            )
        }
        if (targetPath == APPS || targetPath.startsWith("$APPS/")) throw AccessPathDeniedException()
        if (targetPath == ALL_FILES || targetPath.startsWith("$ALL_FILES/")) {
            if (ALL_FILES !in roots) throw AccessPathDeniedException()
            val dir = allFilesTarget(targetPath) ?: throw AccessPathDeniedException()
            if (!dir.isDirectory) throw AccessEntryNotFoundException()
            val target = FileHelper.allocateUniqueFile(dir, safeName)
            try {
                target.outputStream().use { output -> input.copyTo(output, 64 * 1024) }
            } catch (_: SecurityException) {
                throw AccessPathDeniedException()
            }
            return AccessWriteResult(
                folderLabel = allFilesFolderLabel(targetPath),
                kind = classifyImportKind(mime, safeName),
            )
        }
        if (targetPath.startsWith(MEDIA_SCHEME) || targetPath.startsWith(APPS_SCHEME) ||
            targetPath.startsWith(ALL_FILES_SCHEME)
        ) {
            throw AccessEntryNotFoundException()
        }
        val safRoots = safRoots(roots)
        SafAccessHelper.writeFile(context, safRoots, targetPath, safeName, mime, input)
        return AccessWriteResult(
            folderLabel = SafAccessHelper.folderDisplayName(context, safRoots, targetPath),
            kind = classifyImportKind(mime, safeName),
        )
    }

    private fun mediaFolderLabel(category: MediaCategory): String = when (category) {
        MediaCategory.ALL -> AppStrings.get(R.string.label_all)
        MediaCategory.IMAGE -> AppStrings.get(R.string.label_album)
        MediaCategory.VIDEO -> AppStrings.get(R.string.label_videos)
        MediaCategory.AUDIO -> AppStrings.get(R.string.label_audio)
        MediaCategory.DOCUMENT -> AppStrings.get(R.string.label_documents)
        MediaCategory.ARCHIVE -> AppStrings.get(R.string.label_archives)
        MediaCategory.APK -> AppStrings.get(R.string.label_apk)
    }

    private fun mediaImportKind(category: MediaCategory): RemoteImportKind = when (category) {
        MediaCategory.IMAGE -> RemoteImportKind.IMAGE
        MediaCategory.VIDEO -> RemoteImportKind.VIDEO
        MediaCategory.AUDIO -> RemoteImportKind.AUDIO
        MediaCategory.DOCUMENT -> RemoteImportKind.DOCUMENT
        MediaCategory.ALL, MediaCategory.ARCHIVE, MediaCategory.APK -> RemoteImportKind.FILE
    }

    private fun allFilesFolderLabel(targetPath: String): String {
        val relative = targetPath.removePrefix(ALL_FILES).trim('/')
        return relative.substringAfterLast('/').takeIf { it.isNotBlank() }
            ?: AppStrings.get(R.string.label_all_files)
    }

    private fun classifyImportKind(mime: String, fileName: String): RemoteImportKind {
        if (FileHelper.isImageMimeOrExt(mime, fileName)) return RemoteImportKind.IMAGE
        if (FileHelper.isVideoMimeOrExt(mime, fileName)) return RemoteImportKind.VIDEO
        val mimeLower = mime.lowercase(Locale.ROOT)
        val ext = fileName.substringAfterLast('.', "").lowercase(Locale.ROOT)
        if (mimeLower.startsWith("audio/") || ext in AUDIO_EXTENSIONS) return RemoteImportKind.AUDIO
        if (FileHelper.fileCategory("", mime, fileName) == FileCategory.DOCUMENT) {
            return RemoteImportKind.DOCUMENT
        }
        return RemoteImportKind.FILE
    }

    private val AUDIO_EXTENSIONS = setOf("mp3", "wav", "flac", "aac", "ogg", "m4a", "wma", "amr", "opus")

    private fun normalizeRelativeDir(raw: String): String {
        val segments = raw.replace('\\', '/').split('/').map { it.trim() }
        if (segments.any { it == ".." }) return ""
        return segments.filter { it.isNotEmpty() && it != "." }.joinToString("/")
    }

    private fun mediaCollectionForMime(mime: String): Uri {
        val lower = mime.lowercase(Locale.ROOT)
        return when {
            lower.startsWith("image/") -> MediaStore.Images.Media.EXTERNAL_CONTENT_URI
            lower.startsWith("video/") -> MediaStore.Video.Media.EXTERNAL_CONTENT_URI
            lower.startsWith("audio/") -> MediaStore.Audio.Media.EXTERNAL_CONTENT_URI
            else -> MediaStore.Files.getContentUri("external")
        }
    }

    private fun writeMediaStore(
        context: Context,
        category: MediaCategory,
        name: String,
        mime: String,
        input: InputStream,
        targetRelativeDir: String? = null,
    ) {
        val overrideDir = targetRelativeDir?.let(::normalizeRelativeDir)?.takeIf { it.isNotEmpty() }
        val collection = if (overrideDir != null) {
            mediaCollectionForMime(mime)
        } else {
            when (category) {
                MediaCategory.IMAGE -> MediaStore.Images.Media.EXTERNAL_CONTENT_URI
                MediaCategory.VIDEO -> MediaStore.Video.Media.EXTERNAL_CONTENT_URI
                MediaCategory.AUDIO -> MediaStore.Audio.Media.EXTERNAL_CONTENT_URI
                else -> if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    MediaStore.Downloads.EXTERNAL_CONTENT_URI
                } else {
                    MediaStore.Files.getContentUri("external")
                }
            }
        }
        val relativePath = overrideDir ?: when (category) {
            MediaCategory.IMAGE -> Environment.DIRECTORY_PICTURES
            MediaCategory.VIDEO -> Environment.DIRECTORY_MOVIES
            MediaCategory.AUDIO -> Environment.DIRECTORY_MUSIC
            MediaCategory.APK -> Environment.DIRECTORY_DOWNLOADS
            else -> Environment.DIRECTORY_DOCUMENTS
        }
        val values = ContentValues().apply {
            put(MediaStore.MediaColumns.DISPLAY_NAME, name)
            put(MediaStore.MediaColumns.MIME_TYPE, mime)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                put(MediaStore.MediaColumns.RELATIVE_PATH, "$relativePath/")
                put(MediaStore.MediaColumns.IS_PENDING, 1)
            } else {
                @Suppress("DEPRECATION")
                put(
                    MediaStore.MediaColumns.DATA,
                    "${Environment.getExternalStorageDirectory().absolutePath}/$relativePath/$name",
                )
            }
        }
        val uri = try {
            context.contentResolver.insert(collection, values)
        } catch (_: SecurityException) {
            throw AccessPathDeniedException()
        } ?: throw AccessEntryNotFoundException()
        try {
            val output = context.contentResolver.openOutputStream(uri)
                ?: throw AccessEntryNotFoundException()
            output.use { input.copyTo(it, 64 * 1024) }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                context.contentResolver.update(
                    uri,
                    ContentValues().apply { put(MediaStore.MediaColumns.IS_PENDING, 0) },
                    null,
                    null,
                )
            }
        } catch (e: Exception) {
            runCatching { context.contentResolver.delete(uri, null, null) }
            if (e is SecurityException) throw AccessPathDeniedException()
            throw e
        }
    }

    private fun listAllFiles(path: String): RemoteListing {
        val dir = allFilesTarget(path) ?: throw AccessPathDeniedException()
        if (!dir.isDirectory) throw AccessEntryNotFoundException()
        val base = runCatching { Environment.getExternalStorageDirectory().canonicalFile }.getOrNull()
            ?: throw AccessPathDeniedException()
        val children = try {
            dir.listFiles()
        } catch (_: SecurityException) {
            throw AccessPathDeniedException()
        } ?: throw AccessPathDeniedException()
        val entries = children.mapNotNull { child ->
            val name = child.name ?: return@mapNotNull null
            if (name.isBlank()) return@mapNotNull null
            val relative = runCatching { child.relativeTo(base).path }.getOrNull()
                ?: return@mapNotNull null
            if (relative.isBlank()) return@mapNotNull null
            val childFiles = if (child.isDirectory) {
                runCatching { child.listFiles() }.getOrNull()
            } else {
                null
            }
            RemoteEntry(
                name = name,
                path = "$ALL_FILES/${relative.replace(File.separatorChar, '/')}",
                isDir = child.isDirectory,
                size = if (child.isFile) child.length() else 0L,
                modified = child.lastModified(),
                childCount = if (child.isDirectory) childFiles?.size ?: 0 else -1,
                subDirCount = if (child.isDirectory) {
                    childFiles?.count { item -> item.isDirectory } ?: 0
                } else {
                    -1
                },
            )
        }.sortedWith(
            compareByDescending<RemoteEntry> { it.isDir }
                .thenBy { it.name.lowercase(Locale.ROOT) },
        )
        return RemoteListing(path = path, entries = entries)
    }

    private fun openAllFiles(path: String): AccessFile {
        val file = allFilesTarget(path) ?: throw AccessPathDeniedException()
        if (file.isDirectory) throw AccessEntryNotFoundException()
        val stream = try {
            BufferedInputStream(FileInputStream(file))
        } catch (_: SecurityException) {
            throw AccessPathDeniedException()
        } catch (_: FileNotFoundException) {
            throw AccessEntryNotFoundException()
        }
        return AccessFile(file.name, file.length(), stream)
    }

    /** 把 storage://all/... 解析为共享存储下的真实文件，并阻止路径穿越 */
    private fun allFilesTarget(path: String): File? {
        val base = runCatching { Environment.getExternalStorageDirectory().canonicalFile }.getOrNull()
            ?: return null
        val relative = when {
            path == ALL_FILES -> ""
            path.startsWith("$ALL_FILES/") -> path.removePrefix("$ALL_FILES/")
            else -> return null
        }
        val target = if (relative.isBlank()) base else File(base, relative)
        val canonical = runCatching { target.canonicalFile }.getOrNull() ?: return null
        return if (
            canonical.path == base.path ||
            canonical.path.startsWith(base.path + File.separator)
        ) {
            canonical
        } else {
            null
        }
    }

    private fun installedAppEntries(context: Context): List<RemoteEntry> =
        installedApps(context)
            .map { info ->
                val label = appLabel(context, info)
                val apk = runCatching { File(info.sourceDir) }.getOrNull()
                RemoteEntry(
                    name = label,
                    path = "$APPS/${info.packageName}",
                    isDir = false,
                    size = apk?.length() ?: 0L,
                    modified = apk?.lastModified() ?: 0L,
                )
            }
            .sortedBy { it.name.lowercase() }

    private fun appInfoFile(context: Context, packageName: String): AccessFile {
        val packageManager = context.packageManager
        val info = runCatching { packageManager.getApplicationInfo(packageName, 0) }
            .getOrNull() ?: throw AccessEntryNotFoundException()
        val packageInfo = runCatching { packageManager.getPackageInfo(packageName, 0) }
            .getOrNull()

        val label = appLabel(context, info)
        val content = JSONObject()
            .put("name", label)
            .put("packageName", packageName)
            .put("versionName", packageInfo?.versionName.orEmpty())
            .put("versionCode", packageInfo?.let { versionCodeOf(it) } ?: 0L)
            .put("minSdk", info.minSdkVersion)
            .put("targetSdk", info.targetSdkVersion)
            .put("firstInstallTime", packageInfo?.firstInstallTime ?: 0L)
            .put("lastUpdateTime", packageInfo?.lastUpdateTime ?: 0L)
            .put("apkSizeBytes", runCatching { File(info.sourceDir).length() }.getOrDefault(0L))
            .put("apkPath", info.sourceDir.orEmpty())
            .put("systemApp", info.flags and ApplicationInfo.FLAG_SYSTEM != 0)
            .toString(2)

        val bytes = content.toByteArray(Charsets.UTF_8)
        return AccessFile(
            name = "$label-$packageName.json",
            length = bytes.size.toLong(),
            stream = ByteArrayInputStream(bytes),
        )
    }

    private fun installedApps(context: Context): List<ApplicationInfo> = runCatching {
        context.packageManager.getInstalledApplications(PackageManager.GET_META_DATA)
    }.getOrDefault(emptyList())

    private fun appLabel(context: Context, info: ApplicationInfo): String = runCatching {
        context.packageManager.getApplicationLabel(info).toString()
    }.getOrDefault(info.packageName)

    @Suppress("DEPRECATION")
    private fun versionCodeOf(info: android.content.pm.PackageInfo): Long =
        if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.P) {
            info.longVersionCode
        } else {
            info.versionCode.toLong()
        }

    private fun openMediaStoreImage(
        context: Context,
        id: Long,
        knownName: String? = null,
        knownSize: Long? = null,
    ): AccessFile {
        val uri = ContentUris.withAppendedId(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, id)
        val (name, size) = if (!knownName.isNullOrEmpty() && knownSize != null) {
            Pair<String, Long?>(knownName, knownSize)
        } else {
            queryMeta(context, uri) ?: throw AccessEntryNotFoundException()
        }
        val stream = try {
            context.contentResolver.openInputStream(uri)
        } catch (_: SecurityException) {
            throw AccessPathDeniedException()
        } ?: throw AccessEntryNotFoundException()
        return AccessFile(name, size, stream)
    }

    private fun parseImageFileId(path: String): Long? = when {
        path == MEDIA_IMAGES_FILE -> null
        path.startsWith("$MEDIA_IMAGES_FILE/") ->
            path.removePrefix("$MEDIA_IMAGES_FILE/").toLongOrNull()?.takeIf { it > 0L }

        path.startsWith("$MEDIA_IMAGES_ALBUM/") || path.startsWith("$MEDIA_IMAGES_ALL/") -> null
        path.startsWith("$MEDIA_IMAGES/") ->
            path.removePrefix("$MEDIA_IMAGES/").toLongOrNull()?.takeIf { it > 0L }

        else -> null
    }

    private fun queryMeta(context: Context, uri: Uri): Pair<String, Long?>? = runCatching {
        context.contentResolver.query(
            uri,
            arrayOf(MediaStore.MediaColumns.DISPLAY_NAME, MediaStore.MediaColumns.SIZE),
            null,
            null,
            null,
        )?.use { cursor ->
            if (!cursor.moveToFirst()) return@use null
            val nameIndex = cursor.getColumnIndex(MediaStore.MediaColumns.DISPLAY_NAME)
            val sizeIndex = cursor.getColumnIndex(MediaStore.MediaColumns.SIZE)
            val name = if (nameIndex >= 0) cursor.getString(nameIndex).orEmpty() else ""
            val size = if (sizeIndex >= 0 && !cursor.isNull(sizeIndex)) {
                cursor.getLong(sizeIndex)
            } else {
                null
            }
            name.ifBlank { uri.lastPathSegment ?: "file" } to size
        }
    }.getOrElse {
        if (it is SecurityException) throw AccessPathDeniedException()
        throw AccessEntryNotFoundException()
    }

    private fun safRoots(roots: List<String>): List<Uri> =
        roots.mapNotNull { runCatching { Uri.parse(it) }.getOrNull() }
            .filter { SafAccessHelper.isLocalTree(it) }

    private const val MEDIA_SCHEME = "media://"
    private const val APPS_SCHEME = "app://"
    private const val ALL_FILES_SCHEME = "storage://"
}
