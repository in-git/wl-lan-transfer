package com.example.util

import android.content.ContentUris
import android.content.Context
import android.net.Uri
import android.provider.MediaStore
import com.example.data.model.RemoteEntry
import com.example.data.model.RemoteListing
import java.io.InputStream

/** 远程访问同时支持 SAF 文件夹与系统媒体分类 */
object AccessRootsHelper {

    const val MEDIA_IMAGES = "media://images"
    const val MEDIA_VIDEOS = "media://videos"
    const val MEDIA_DOCUMENTS = "media://documents"

    data class MediaRoot(
        val label: String,
        val path: String,
        val category: MediaCategory,
    )

    val mediaRoots = listOf(
        MediaRoot("图片", MEDIA_IMAGES, MediaCategory.IMAGE),
        MediaRoot("视频", MEDIA_VIDEOS, MediaCategory.VIDEO),
        MediaRoot("文档", MEDIA_DOCUMENTS, MediaCategory.DOCUMENT),
    )

    class AccessFile(
        val name: String,
        val length: Long?,
        val stream: InputStream,
    )

    fun isMediaRoot(path: String): Boolean = mediaRoots.any { it.path == path }

    suspend fun list(context: Context, roots: List<String>, path: String): RemoteListing {
        if (path.isBlank()) {
            val entries = roots.mapNotNull { root ->
                val media = mediaRoots.firstOrNull { it.path == root }
                if (media != null) {
                    RemoteEntry(name = media.label, path = media.path, isDir = true, size = 0L)
                } else {
                    val uri = runCatching { Uri.parse(root) }.getOrNull() ?: return@mapNotNull null
                    if (!SafAccessHelper.isLocalTree(uri)) return@mapNotNull null
                    RemoteEntry(
                        name = SafAccessHelper.displayName(context, uri),
                        path = root,
                        isDir = true,
                        size = 0L,
                    )
                }
            }
            return RemoteListing(path = "", entries = entries)
        }

        val media = mediaRoots.firstOrNull { path == it.path || path.startsWith("${it.path}/") }
        if (media != null) {
            if (media.path !in roots) throw AccessPathDeniedException()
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
                    )
                },
            )
        }

        if (path.startsWith(MEDIA_SCHEME)) throw AccessEntryNotFoundException()
        return SafAccessHelper.list(context, safRoots(roots), path)
    }

    fun openFile(context: Context, roots: List<String>, path: String): AccessFile {
        val media = mediaRoots.firstOrNull { path.startsWith("${it.path}/") }
        if (media != null) {
            if (media.path !in roots) throw AccessPathDeniedException()
            val id = path.substringAfterLast('/').toLongOrNull()
                ?: throw AccessEntryNotFoundException()
            val collection = when (media.category) {
                MediaCategory.IMAGE -> MediaStore.Images.Media.EXTERNAL_CONTENT_URI
                MediaCategory.VIDEO -> MediaStore.Video.Media.EXTERNAL_CONTENT_URI
                else -> MediaStore.Files.getContentUri("external")
            }
            val uri = ContentUris.withAppendedId(collection, id)
            val (name, size) = queryMeta(context, uri)
                ?: throw AccessEntryNotFoundException()
            val stream = try {
                context.contentResolver.openInputStream(uri)
            } catch (_: SecurityException) {
                throw AccessPathDeniedException()
            } ?: throw AccessEntryNotFoundException()
            return AccessFile(name, size, stream)
        }

        if (path.startsWith(MEDIA_SCHEME)) throw AccessEntryNotFoundException()
        val file = SafAccessHelper.openFile(context, safRoots(roots), path)
        return AccessFile(file.name, file.length, file.stream)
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
}
