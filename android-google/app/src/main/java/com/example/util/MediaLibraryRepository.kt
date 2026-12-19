package com.example.util

import com.example.R

import com.example.AppStrings

import android.Manifest
import android.content.ContentUris
import android.content.Context
import android.content.pm.PackageManager
import android.database.Cursor
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import androidx.core.content.ContextCompat
import java.io.File
import java.util.Calendar
import java.util.Locale
import java.util.TimeZone
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

enum class MediaCategory(val label: String) {
    ALL(AppStrings.get(R.string.label_all)),
    IMAGE(AppStrings.get(R.string.label_photos)),
    VIDEO(AppStrings.get(R.string.label_videos)),
    AUDIO(AppStrings.get(R.string.label_audio)),
    DOCUMENT(AppStrings.get(R.string.label_documents)),
    APK(AppStrings.get(R.string.label_apk)),
    ARCHIVE(AppStrings.get(R.string.label_archives)),
}

data class MediaItem(
    val id: Long,
    val uri: Uri,
    val displayName: String,
    val mimeType: String,
    val sizeBytes: Long,
    val dateAdded: Long,
    val bucketId: String = "",
    val bucketName: String = "",
    val relativePath: String = "",
    val dateTaken: Long = 0L,
    val dateModified: Long = 0L,
    val width: Int = 0,
    val height: Int = 0,
)

data class ImageBucket(
    val id: String,
    val name: String,
    val relativePath: String,
    val count: Int,
)

/** 图片相册在设备上的真实位置：relativePath 是相对共享存储根目录的目录 */
data class ImageAlbumTarget(
    val name: String,
    val relativePath: String,
)

data class MediaCategorySummary(
    val count: Int,
    val totalSize: Long,
)

object MediaLibraryRepository {

    private val projection = arrayOf(
        MediaStore.MediaColumns._ID,
        MediaStore.MediaColumns.DISPLAY_NAME,
        MediaStore.MediaColumns.MIME_TYPE,
        MediaStore.MediaColumns.SIZE,
        MediaStore.MediaColumns.DATE_ADDED,
    )

    fun requiredPermissions(): Array<String> =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            arrayOf(
                Manifest.permission.READ_MEDIA_IMAGES,
                Manifest.permission.READ_MEDIA_VIDEO,
                Manifest.permission.READ_MEDIA_AUDIO,
            )
        } else {
            arrayOf(Manifest.permission.READ_EXTERNAL_STORAGE)
        }

    fun hasPermission(context: Context): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
            return isGranted(context, Manifest.permission.READ_EXTERNAL_STORAGE)
        }
        val visual = Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE &&
            isGranted(context, Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED)
        return visual ||
            isGranted(context, Manifest.permission.READ_MEDIA_IMAGES) ||
            isGranted(context, Manifest.permission.READ_MEDIA_VIDEO) ||
            isGranted(context, Manifest.permission.READ_MEDIA_AUDIO)
    }

    fun permissionsFor(category: MediaCategory): Array<String> {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
            return when (category) {
                MediaCategory.ALL -> emptyArray()
                else -> arrayOf(Manifest.permission.READ_EXTERNAL_STORAGE)
            }
        }
        return when (category) {
            MediaCategory.IMAGE -> arrayOf(Manifest.permission.READ_MEDIA_IMAGES)
            MediaCategory.VIDEO -> arrayOf(Manifest.permission.READ_MEDIA_VIDEO)
            MediaCategory.AUDIO -> arrayOf(Manifest.permission.READ_MEDIA_AUDIO)
            else -> emptyArray()
        }
    }

    fun hasPermissionFor(context: Context, category: MediaCategory): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
            return isGranted(context, Manifest.permission.READ_EXTERNAL_STORAGE)
        }
        if (category == MediaCategory.IMAGE || category == MediaCategory.VIDEO) {
            val visual = Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE &&
                isGranted(context, Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED)
            if (visual) return true
        }
        return permissionsFor(category).all { isGranted(context, it) }
    }

    suspend fun loadSummary(context: Context): Map<MediaCategory, MediaCategorySummary> =
        withContext(Dispatchers.IO) {
            val buckets = HashMap<MediaCategory, Pair<Int, Long>>()
            fun collect(category: MediaCategory, item: MediaItem) {
                val (count, size) = buckets[category] ?: (0 to 0L)
                buckets[category] = (count + 1) to (size + item.sizeBytes)
            }

            queryCollection(context, MediaStore.Images.Media.EXTERNAL_CONTENT_URI, null, null)
                .forEach { collect(MediaCategory.IMAGE, it) }
            queryCollection(context, MediaStore.Video.Media.EXTERNAL_CONTENT_URI, null, null)
                .forEach { collect(MediaCategory.VIDEO, it) }
            queryCollection(context, MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, null, null)
                .forEach { collect(MediaCategory.AUDIO, it) }
            queryCollection(context, FILES_URI, NON_MEDIA_SELECTION, null).forEach { item ->
                nonMediaCategory(item)?.let { collect(it, item) }
            }

            MediaCategory.values().associateWith { category ->
                val (count, size) = buckets[category] ?: (0 to 0L)
                MediaCategorySummary(count = count, totalSize = size)
            }
        }

    suspend fun load(
        context: Context,
        category: MediaCategory,
        limit: Int = 600,
    ): List<MediaItem> = withContext(Dispatchers.IO) {
        when (category) {
            MediaCategory.ALL -> emptyList()
            MediaCategory.IMAGE ->
                queryCollection(context, MediaStore.Images.Media.EXTERNAL_CONTENT_URI, null, null, limit)
            MediaCategory.VIDEO ->
                queryCollection(context, MediaStore.Video.Media.EXTERNAL_CONTENT_URI, null, null, limit)
            MediaCategory.AUDIO ->
                queryCollection(context, MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, null, null, limit)
            MediaCategory.DOCUMENT, MediaCategory.APK, MediaCategory.ARCHIVE ->
                queryCollection(context, FILES_URI, NON_MEDIA_SELECTION, null)
                    .asSequence()
                    .filter { nonMediaCategory(it) == category }
                    .take(limit)
                    .toList()
        }
    }

    suspend fun loadImageBuckets(context: Context): List<ImageBucket> =
        withContext(Dispatchers.IO) {
            val grouped = LinkedHashMap<String, MutableList<MediaItem>>()
            queryImages(context, null).forEach { item ->
                val key = item.bucketId.ifBlank { UNCLASSIFIED_BUCKET_ID }
                grouped.getOrPut(key) { ArrayList() } += item
            }
            grouped.map { (id, items) ->
                val representative = items.firstOrNull { it.relativePath.isNotBlank() } ?: items.first()
                ImageBucket(
                    id = id,
                    name = displayBucketName(representative.bucketName, representative.relativePath),
                    relativePath = representative.relativePath,
                    count = items.size,
                )
            }.sortedWith(compareByDescending<ImageBucket> { it.count }.thenBy { it.name })
        }

    suspend fun loadImageItems(
        context: Context,
        bucketId: String?,
        month: String? = null,
    ): List<MediaItem> = withContext(Dispatchers.IO) {
        queryImages(context, bucketId).filter { item ->
            month == null || monthKeyOf(bestDateOf(item)) == month
        }
    }

    /** 把相册路径里的桶 id 还原为展示名与真实相对目录，供按当前浏览路径写入使用 */
    fun resolveImageAlbum(context: Context, bucketId: String): ImageAlbumTarget? {
        val normalized = bucketId.trim()
        if (normalized.isEmpty() || normalized.length > 64) return null
        if (normalized.any { !it.isLetterOrDigit() && it != '-' && it != '_' }) return null
        val selection: String
        val args: Array<String>?
        if (normalized == UNCLASSIFIED_BUCKET_ID) {
            selection = "(${MediaStore.MediaColumns.BUCKET_ID} IS NULL OR " +
                "${MediaStore.MediaColumns.BUCKET_ID} = 0 OR " +
                "${MediaStore.MediaColumns.BUCKET_ID} = '')"
            args = null
        } else {
            selection = "${MediaStore.MediaColumns.BUCKET_ID} = ?"
            args = arrayOf(normalized)
        }
        val projection = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            arrayOf(
                MediaStore.MediaColumns.BUCKET_DISPLAY_NAME,
                MediaStore.MediaColumns.RELATIVE_PATH,
            )
        } else {
            arrayOf(
                MediaStore.MediaColumns.BUCKET_DISPLAY_NAME,
                MediaStore.MediaColumns.DATA,
            )
        }
        val cursor = runCatching {
            context.contentResolver.query(
                MediaStore.Images.Media.EXTERNAL_CONTENT_URI,
                projection,
                selection,
                args,
                "${MediaStore.MediaColumns.DATE_TAKEN} DESC, ${MediaStore.MediaColumns._ID} DESC",
            )
        }.getOrNull() ?: return null
        return cursor.use { c ->
            if (!c.moveToFirst()) return@use null
            val rawName = c.stringAt(MediaStore.MediaColumns.BUCKET_DISPLAY_NAME).orEmpty().trim()
            val relative = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                c.stringAt(MediaStore.MediaColumns.RELATIVE_PATH).orEmpty()
            } else {
                relativePathOfData(c.stringAt(MediaStore.MediaColumns.DATA).orEmpty())
            }
            val clean = normalizeRelativeDir(relative)
            ImageAlbumTarget(
                name = displayBucketName(rawName, clean),
                relativePath = clean,
            )
        }
    }

    private fun relativePathOfData(dataPath: String): String {
        if (dataPath.isBlank()) return ""
        val base = runCatching {
            Environment.getExternalStorageDirectory().canonicalPath
        }.getOrNull() ?: return ""
        val parent = runCatching { File(dataPath).parentFile?.canonicalPath }.getOrNull() ?: return ""
        return if (parent.startsWith("$base/")) parent.removePrefix("$base/") else ""
    }

    private fun normalizeRelativeDir(raw: String): String {
        val segments = raw.replace('\\', '/').split('/').map { it.trim() }
        if (segments.any { it == ".." }) return ""
        return segments.filter { it.isNotEmpty() && it != "." }.joinToString("/")
    }

    fun bestDateOf(item: MediaItem): Long = when {
        item.dateTaken > 0L -> item.dateTaken
        item.dateModified > 0L -> item.dateModified
        else -> item.dateAdded
    }

    fun monthKeyOf(timestamp: Long): String {
        if (timestamp <= 0L) return "unknown"
        val calendar = Calendar.getInstance(TimeZone.getDefault()).apply { timeInMillis = timestamp }
        return String.format(Locale.US, "%04d-%02d", calendar.get(Calendar.YEAR), calendar.get(Calendar.MONTH) + 1)
    }

    private fun queryCollection(
        context: Context,
        collection: Uri,
        selection: String?,
        selectionArgs: Array<String>?,
        limit: Int = Int.MAX_VALUE,
    ): List<MediaItem> {
        val items = ArrayList<MediaItem>()
        val cursor = runCatching {
            context.contentResolver.query(
                collection,
                projection,
                selection,
                selectionArgs,
                "${MediaStore.MediaColumns.DATE_ADDED} DESC",
            )
        }.getOrNull() ?: return items
        cursor.use { c ->
            val idIndex = c.getColumnIndex(MediaStore.MediaColumns._ID)
            val nameIndex = c.getColumnIndex(MediaStore.MediaColumns.DISPLAY_NAME)
            val mimeIndex = c.getColumnIndex(MediaStore.MediaColumns.MIME_TYPE)
            val sizeIndex = c.getColumnIndex(MediaStore.MediaColumns.SIZE)
            val dateIndex = c.getColumnIndex(MediaStore.MediaColumns.DATE_ADDED)
            if (idIndex < 0 || nameIndex < 0) return items
            while (c.moveToNext() && items.size < limit) {
                val id = c.getLong(idIndex)
                val name = c.getString(nameIndex)?.takeIf { it.isNotBlank() } ?: continue
                val mime = if (mimeIndex >= 0) c.getString(mimeIndex).orEmpty() else ""
                val size = if (sizeIndex >= 0 && !c.isNull(sizeIndex)) c.getLong(sizeIndex) else 0L
                val date = if (dateIndex >= 0 && !c.isNull(dateIndex)) c.getLong(dateIndex) else 0L
                items += MediaItem(
                    id = id,
                    uri = ContentUris.withAppendedId(collection, id),
                    displayName = name,
                    mimeType = mime.ifBlank { FileHelper.guessMimeType(name) },
                    sizeBytes = size,
                    dateAdded = date,
                )
            }
        }
        return items
    }

    private fun imageProjection(): Array<String> = buildList {
        add(MediaStore.MediaColumns._ID)
        add(MediaStore.MediaColumns.DISPLAY_NAME)
        add(MediaStore.MediaColumns.MIME_TYPE)
        add(MediaStore.MediaColumns.SIZE)
        add(MediaStore.MediaColumns.DATE_ADDED)
        add(MediaStore.MediaColumns.DATE_MODIFIED)
        add(MediaStore.MediaColumns.DATE_TAKEN)
        add(MediaStore.MediaColumns.BUCKET_ID)
        add(MediaStore.MediaColumns.BUCKET_DISPLAY_NAME)
        add(MediaStore.MediaColumns.WIDTH)
        add(MediaStore.MediaColumns.HEIGHT)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            add(MediaStore.MediaColumns.RELATIVE_PATH)
        }
    }.toTypedArray()

    private fun imageSelection(bucketId: String?): Pair<String?, Array<String>?> {
        val clauses = ArrayList<String>()
        val args = ArrayList<String>()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            clauses += "${MediaStore.MediaColumns.IS_TRASHED} = 0"
        }
        if (bucketId != null) {
            if (bucketId == UNCLASSIFIED_BUCKET_ID) {
                clauses += "(${MediaStore.MediaColumns.BUCKET_ID} IS NULL OR ${MediaStore.MediaColumns.BUCKET_ID} = 0 OR ${MediaStore.MediaColumns.BUCKET_ID} = '')"
            } else {
                clauses += "${MediaStore.MediaColumns.BUCKET_ID} = ?"
                args += bucketId
            }
        }
        return if (clauses.isEmpty()) {
            null to null
        } else {
            clauses.joinToString(" AND ") to args.toTypedArray()
        }
    }

    private fun queryImages(context: Context, bucketId: String?): List<MediaItem> {
        val (selection, args) = imageSelection(bucketId)
        val cursor = runCatching {
            context.contentResolver.query(
                MediaStore.Images.Media.EXTERNAL_CONTENT_URI,
                imageProjection(),
                selection,
                args,
                "${MediaStore.MediaColumns.DATE_TAKEN} DESC, ${MediaStore.MediaColumns._ID} DESC",
            )
        }.getOrNull() ?: return emptyList()
        val items = ArrayList<MediaItem>()
        cursor.use { c ->
            while (c.moveToNext()) {
                val id = c.longAt(MediaStore.MediaColumns._ID)
                if (id <= 0L) continue
                val name = c.stringAt(MediaStore.MediaColumns.DISPLAY_NAME)?.takeIf { it.isNotBlank() }
                    ?: continue
                val mime = c.stringAt(MediaStore.MediaColumns.MIME_TYPE).orEmpty()
                    .ifBlank { FileHelper.guessMimeType(name) }
                items += MediaItem(
                    id = id,
                    uri = ContentUris.withAppendedId(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, id),
                    displayName = name,
                    mimeType = mime,
                    sizeBytes = c.longAt(MediaStore.MediaColumns.SIZE),
                    dateAdded = c.longAt(MediaStore.MediaColumns.DATE_ADDED),
                    bucketId = c.stringAt(MediaStore.MediaColumns.BUCKET_ID).orEmpty().trim(),
                    bucketName = c.stringAt(MediaStore.MediaColumns.BUCKET_DISPLAY_NAME).orEmpty().trim(),
                    relativePath = c.stringAt(MediaStore.MediaColumns.RELATIVE_PATH).orEmpty().trim(),
                    dateTaken = c.longAt(MediaStore.MediaColumns.DATE_TAKEN),
                    dateModified = c.longAt(MediaStore.MediaColumns.DATE_MODIFIED),
                    width = c.intAt(MediaStore.MediaColumns.WIDTH),
                    height = c.intAt(MediaStore.MediaColumns.HEIGHT),
                )
            }
        }
        return items
    }

    private fun displayBucketName(raw: String, relativePath: String): String {
        val fallback = relativePath.trim('/').split('/').lastOrNull().orEmpty()
        val name = raw.trim().ifBlank { fallback }
        return when (name.lowercase(Locale.ROOT)) {
            "screenshots", "screenshot" -> "截图"
            "camera" -> "相机"
            "weixin", "wechat" -> "微信"
            "qq" -> "QQ"
            "alipay" -> "支付宝"
            "" -> "未分类"
            else -> name
        }
    }

    private fun Cursor.longAt(column: String): Long {
        val index = getColumnIndex(column)
        return if (index >= 0 && !isNull(index)) getLong(index) else 0L
    }

    private fun Cursor.intAt(column: String): Int {
        val index = getColumnIndex(column)
        return if (index >= 0 && !isNull(index)) getInt(index) else 0
    }

    private fun Cursor.stringAt(column: String): String? {
        val index = getColumnIndex(column)
        return if (index >= 0 && !isNull(index)) getString(index) else null
    }

    private fun nonMediaCategory(item: MediaItem): MediaCategory? = when {
        FileHelper.isApk(item.mimeType, item.displayName) -> MediaCategory.APK
        else -> when (FileHelper.fileCategory("", item.mimeType, item.displayName)) {
            FileCategory.ARCHIVE -> MediaCategory.ARCHIVE
            FileCategory.DOCUMENT -> MediaCategory.DOCUMENT
            else -> null
        }
    }

    private fun isGranted(context: Context, permission: String): Boolean =
        ContextCompat.checkSelfPermission(context, permission) == PackageManager.PERMISSION_GRANTED

    private val FILES_URI: Uri = MediaStore.Files.getContentUri("external")
    private const val NON_MEDIA_SELECTION = "media_type = 0"
    private const val UNCLASSIFIED_BUCKET_ID = "0"
}
