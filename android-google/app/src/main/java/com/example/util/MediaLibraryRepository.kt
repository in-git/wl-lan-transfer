package com.example.util

import com.example.R

import com.example.AppStrings

import android.Manifest
import android.content.ContentUris
import android.content.Context
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.MediaStore
import androidx.core.content.ContextCompat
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
    val uri: Uri,
    val displayName: String,
    val mimeType: String,
    val sizeBytes: Long,
    val dateAdded: Long,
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
}
