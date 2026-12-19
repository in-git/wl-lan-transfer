package com.example.util

import com.example.R

import com.example.AppStrings

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.DocumentsContract
import com.example.data.model.RemoteEntry
import com.example.data.model.RemoteListing
import java.io.InputStream
import java.util.Locale

/** 请求路径不在授权目录内 */
class AccessPathDeniedException : Exception(AppStrings.get(R.string.error_path_not_authorized))

/** 请求的目录或文件不存在 */
class AccessEntryNotFoundException : Exception(AppStrings.get(R.string.error_file_not_found))

/** SAF 目录访问：把授权 tree URI 当作不透明路径提供给控制方 */
object SafAccessHelper {

    private const val LOCAL_PROVIDER = "com.android.externalstorage.documents"

    class SafFile(
        val name: String,
        val length: Long?,
        val stream: InputStream,
    )

    fun isLocalTree(uri: Uri): Boolean = uri.authority == LOCAL_PROVIDER

    fun takePersistablePermission(context: Context, uri: Uri): Boolean = runCatching {
        context.contentResolver.takePersistableUriPermission(
            uri,
            Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION,
        )
        true
    }.getOrDefault(false)

    fun displayName(context: Context, treeUri: Uri): String {
        val documentUri = treeToDocumentUri(treeUri)
        val name = documentUri?.let { queryName(context, it) }
        return name?.takeIf { it.isNotBlank() } ?: (treeUri.lastPathSegment ?: AppStrings.get(R.string.label_folder))
    }

    /** 获取当前写入目标文件夹的展示名称，用于迁入 toast */
    fun folderDisplayName(context: Context, roots: List<Uri>, path: String): String {
        val fallback = roots.firstOrNull()?.let { displayName(context, it) }
            ?: AppStrings.get(R.string.label_folder)
        if (path.isBlank()) return fallback
        val uri = runCatching { Uri.parse(path) }.getOrNull() ?: return fallback
        val documentUri = runCatching { treeToDocumentUri(uri) }.getOrNull() ?: uri
        return queryName(context, documentUri)?.takeIf { it.isNotBlank() } ?: fallback
    }

    private fun countSubDirs(context: Context, treeUri: Uri, documentId: String): Int {
        val childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, documentId)
        return runCatching {
            context.contentResolver.query(
                childrenUri,
                arrayOf(DocumentsContract.Document.COLUMN_DOCUMENT_ID),
                "${DocumentsContract.Document.COLUMN_MIME_TYPE}=?",
                arrayOf(DocumentsContract.Document.MIME_TYPE_DIR),
                null,
            )?.use { cursor -> cursor.count } ?: -1
        }.getOrDefault(-1)
    }

    fun list(context: Context, roots: List<Uri>, path: String): RemoteListing {
        if (path.isBlank()) {
            val entries = roots.mapNotNull { root ->
                if (!isLocalTree(root)) return@mapNotNull null
                RemoteEntry(
                    name = displayName(context, root),
                    path = root.toString(),
                    isDir = true,
                    size = 0L,
                )
            }
            return RemoteListing(path = "", entries = entries)
        }

        val (treeUri, documentUri) = resolveRoot(context, roots, path)
            ?: throw AccessPathDeniedException()
        val documentId = runCatching { DocumentsContract.getDocumentId(documentUri) }
            .getOrElse { throw AccessPathDeniedException() }
        val childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, documentId)

        val entries = mutableListOf<RemoteEntry>()
        try {
            context.contentResolver.query(
                childrenUri,
                arrayOf(
                    DocumentsContract.Document.COLUMN_DOCUMENT_ID,
                    DocumentsContract.Document.COLUMN_DISPLAY_NAME,
                    DocumentsContract.Document.COLUMN_MIME_TYPE,
                    DocumentsContract.Document.COLUMN_SIZE,
                    DocumentsContract.Document.COLUMN_LAST_MODIFIED,
                ),
                null,
                null,
                null,
            )?.use { cursor ->
                val idIndex = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_DOCUMENT_ID)
                val nameIndex = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_DISPLAY_NAME)
                val mimeIndex = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_MIME_TYPE)
                val sizeIndex = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_SIZE)
                val modifiedIndex = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_LAST_MODIFIED)
                if (idIndex < 0 || nameIndex < 0) {
                    throw AccessEntryNotFoundException()
                }
                while (cursor.moveToNext()) {
                    val documentId = cursor.getString(idIndex) ?: continue
                    val name = cursor.getString(nameIndex)?.takeIf { it.isNotBlank() } ?: continue
                    val mime = if (mimeIndex >= 0) cursor.getString(mimeIndex).orEmpty() else ""
                    val isDir = mime == DocumentsContract.Document.MIME_TYPE_DIR
                    val size = if (!isDir && sizeIndex >= 0 && !cursor.isNull(sizeIndex)) {
                        cursor.getLong(sizeIndex)
                    } else {
                        0L
                    }
                    val modified = if (modifiedIndex >= 0 && !cursor.isNull(modifiedIndex)) {
                        cursor.getLong(modifiedIndex)
                    } else {
                        0L
                    }
                    entries += RemoteEntry(
                        name = name,
                        path = DocumentsContract.buildDocumentUriUsingTree(treeUri, documentId).toString(),
                        isDir = isDir,
                        size = size,
                        modified = modified,
                        subDirCount = if (isDir) countSubDirs(context, treeUri, documentId) else -1,
                    )
                }
            } ?: throw AccessEntryNotFoundException()
        } catch (e: AccessPathDeniedException) {
            throw e
        } catch (e: SecurityException) {
            throw AccessPathDeniedException()
        }

        entries.sortWith(
            compareByDescending<RemoteEntry> { it.isDir }
                .thenBy { it.name.lowercase(Locale.ROOT) },
        )
        return RemoteListing(path = path, entries = entries)
    }

    fun openFile(
        context: Context,
        roots: List<Uri>,
        path: String,
        knownName: String? = null,
        knownSize: Long? = null,
    ): SafFile {
        val (_, documentUri) = resolveRoot(context, roots, path) ?: throw AccessPathDeniedException()
        val useKnownMeta = !knownName.isNullOrEmpty() && knownSize != null
        val meta = if (useKnownMeta) {
            null
        } else {
            queryFileMeta(context, documentUri) ?: throw AccessEntryNotFoundException()
        }
        if (meta?.isDir == true) throw AccessEntryNotFoundException()
        val stream = try {
            context.contentResolver.openInputStream(documentUri)
        } catch (e: SecurityException) {
            throw AccessPathDeniedException()
        } ?: throw AccessEntryNotFoundException()
        return SafFile(
            name = if (useKnownMeta) knownName else meta!!.name,
            length = if (useKnownMeta) knownSize else meta!!.size,
            stream = stream,
        )
    }

    fun writeFile(
        context: Context,
        roots: List<Uri>,
        path: String,
        name: String,
        mime: String,
        input: InputStream,
    ) {
        val (treeUri, documentUri) = resolveRoot(context, roots, path)
            ?: throw AccessPathDeniedException()
        val meta = queryFileMeta(context, documentUri)
        if (meta?.isDir == true) throw AccessEntryNotFoundException()
        val rootDocumentUri = treeToDocumentUri(treeUri) ?: throw AccessPathDeniedException()
        val parent = if (rootDocumentUri == documentUri) {
            documentUri
        } else {
            val documentId = runCatching { DocumentsContract.getDocumentId(documentUri) }
                .getOrElse { throw AccessPathDeniedException() }
            val cut = documentId.lastIndexOf('/')
            val parentId = if (cut > 0) documentId.substring(0, cut) else {
                DocumentsContract.getTreeDocumentId(treeUri)
            }
            val candidate = DocumentsContract.buildDocumentUriUsingTree(treeUri, parentId)
            val inside = runCatching {
                candidate == rootDocumentUri ||
                    DocumentsContract.isChildDocument(context.contentResolver, rootDocumentUri, candidate)
            }.getOrDefault(false)
            if (!inside) throw AccessPathDeniedException()
            candidate
        }
        val created = try {
            DocumentsContract.createDocument(context.contentResolver, parent, mime, name)
        } catch (_: SecurityException) {
            throw AccessPathDeniedException()
        } ?: throw AccessEntryNotFoundException()
        try {
            val output = context.contentResolver.openOutputStream(created)
                ?: throw AccessEntryNotFoundException()
            output.use { input.copyTo(it, 64 * 1024) }
        } catch (e: Exception) {
            runCatching { DocumentsContract.deleteDocument(context.contentResolver, created) }
            if (e is SecurityException) throw AccessPathDeniedException()
            throw e
        }
    }

    private data class FileMeta(val name: String, val isDir: Boolean, val size: Long?)

    private fun queryFileMeta(context: Context, documentUri: Uri): FileMeta? = runCatching {
        context.contentResolver.query(
            documentUri,
            arrayOf(
                DocumentsContract.Document.COLUMN_DISPLAY_NAME,
                DocumentsContract.Document.COLUMN_MIME_TYPE,
                DocumentsContract.Document.COLUMN_SIZE,
            ),
            null,
            null,
            null,
        )?.use { cursor ->
            if (!cursor.moveToFirst()) return@use null
            val nameIndex = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_DISPLAY_NAME)
            val mimeIndex = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_MIME_TYPE)
            val sizeIndex = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_SIZE)
            val name = if (nameIndex >= 0) cursor.getString(nameIndex).orEmpty() else ""
            val mime = if (mimeIndex >= 0) cursor.getString(mimeIndex).orEmpty() else ""
            val size = if (sizeIndex >= 0 && !cursor.isNull(sizeIndex)) {
                cursor.getLong(sizeIndex)
            } else {
                null
            }
            FileMeta(
                name = name.ifBlank { documentUri.lastPathSegment ?: "file" },
                isDir = mime == DocumentsContract.Document.MIME_TYPE_DIR,
                size = size,
            )
        }
    }.getOrElse {
        if (it is SecurityException) throw AccessPathDeniedException()
        throw AccessEntryNotFoundException()
    }

    private fun resolveRoot(context: Context, roots: List<Uri>, path: String): Pair<Uri, Uri>? {
        val documentUri = runCatching { Uri.parse(path) }.getOrNull() ?: return null
        if (documentUri.authority != LOCAL_PROVIDER) return null
        for (root in roots) {
            if (!isLocalTree(root)) continue
            if (documentUri.toString() == root.toString()) {
                val document = treeToDocumentUri(root) ?: continue
                return root to document
            }
            val inside = runCatching {
                DocumentsContract.isChildDocument(context.contentResolver, root, documentUri)
            }.getOrDefault(false)
            if (inside) return root to documentUri
        }
        return null
    }

    private fun treeToDocumentUri(treeUri: Uri): Uri? = runCatching {
        DocumentsContract.buildDocumentUriUsingTree(
            treeUri,
            DocumentsContract.getTreeDocumentId(treeUri),
        )
    }.getOrNull()

    private fun queryName(context: Context, documentUri: Uri): String? = runCatching {
        context.contentResolver.query(
            documentUri,
            arrayOf(DocumentsContract.Document.COLUMN_DISPLAY_NAME),
            null,
            null,
            null,
        )?.use { cursor ->
            if (cursor.moveToFirst()) cursor.getString(0) else null
        }
    }.getOrNull()
}

/** 记住用户授权的文件夹，下次进入导出中心无需重新选择 */
object SafRootStore {

    private const val PREFS_NAME = "saf_roots"
    private const val KEY_ROOTS = "roots"

    fun load(context: Context): List<Uri> {
        val stored = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .getStringSet(KEY_ROOTS, emptySet())
            .orEmpty()
        return stored.mapNotNull { runCatching { Uri.parse(it) }.getOrNull() }
    }

    fun add(context: Context, uri: Uri) {
        val roots = load(context).toMutableList()
        if (roots.none { it.toString() == uri.toString() }) {
            roots += uri
            persist(context, roots)
        }
    }

    private fun persist(context: Context, roots: List<Uri>) {
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putStringSet(KEY_ROOTS, roots.map { it.toString() }.toSet())
            .apply()
    }
}
