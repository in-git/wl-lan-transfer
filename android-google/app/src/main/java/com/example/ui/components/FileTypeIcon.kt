package com.example.ui.components

import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.InsertDriveFile
import androidx.compose.material.icons.automirrored.filled.TextSnippet
import androidx.compose.material.icons.filled.Android
import androidx.compose.material.icons.filled.Audiotrack
import androidx.compose.material.icons.filled.Code
import androidx.compose.material.icons.filled.Description
import androidx.compose.material.icons.filled.FolderZip
import androidx.compose.material.icons.filled.Image
import androidx.compose.material.icons.filled.Movie
import androidx.compose.material.icons.filled.PictureAsPdf
import androidx.compose.material.icons.filled.Slideshow
import androidx.compose.material.icons.filled.TableChart
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import java.util.Locale

enum class FileKind {
    Image,
    Video,
    Audio,
    Pdf,
    Word,
    Excel,
    Ppt,
    Text,
    Archive,
    Apk,
    Code,
    Other,
}

fun fileKindOf(mimeType: String, fileName: String): FileKind {
    val mime = mimeType.lowercase(Locale.ROOT)
    val ext = fileName.substringAfterLast('.', "").lowercase(Locale.ROOT)
    return when {
        mime.startsWith("image/") ||
            ext in setOf("jpg", "jpeg", "png", "webp", "gif", "bmp", "heic", "heif", "svg") ->
            FileKind.Image

        mime.startsWith("video/") ||
            ext in setOf("mp4", "mkv", "avi", "mov", "webm", "m4v", "3gp", "mpeg", "mpg", "ts", "flv", "wmv") ->
            FileKind.Video

        mime.startsWith("audio/") ||
            ext in setOf("mp3", "wav", "flac", "aac", "ogg", "m4a", "wma", "amr") ->
            FileKind.Audio

        mime == "application/pdf" || ext == "pdf" -> FileKind.Pdf

        ext in setOf("doc", "docx", "rtf", "odt", "pages") -> FileKind.Word
        ext in setOf("xls", "xlsx", "csv", "ods", "numbers") -> FileKind.Excel
        ext in setOf("ppt", "pptx", "odp", "key") -> FileKind.Ppt

        mime.startsWith("text/") ||
            ext in setOf("txt", "md", "log", "json", "xml", "html", "htm", "ini", "yaml", "yml") ->
            FileKind.Text

        ext in setOf("zip", "rar", "7z", "tar", "gz", "tgz", "bz2", "xz", "iso", "jar") ->
            FileKind.Archive

        ext == "apk" -> FileKind.Apk

        ext in setOf(
            "kt", "java", "py", "js", "ts", "c", "cpp", "h", "cs",
            "go", "rs", "sh", "bat", "sql", "php", "rb", "swift", "gradle",
        ) -> FileKind.Code

        else -> FileKind.Other
    }
}

fun fileKindIcon(kind: FileKind): ImageVector = when (kind) {
    FileKind.Image -> Icons.Filled.Image
    FileKind.Video -> Icons.Filled.Movie
    FileKind.Audio -> Icons.Filled.Audiotrack
    FileKind.Pdf -> Icons.Filled.PictureAsPdf
    FileKind.Word -> Icons.Filled.Description
    FileKind.Excel -> Icons.Filled.TableChart
    FileKind.Ppt -> Icons.Filled.Slideshow
    FileKind.Text -> Icons.AutoMirrored.Filled.TextSnippet
    FileKind.Archive -> Icons.Filled.FolderZip
    FileKind.Apk -> Icons.Filled.Android
    FileKind.Code -> Icons.Filled.Code
    FileKind.Other -> Icons.AutoMirrored.Filled.InsertDriveFile
}

fun fileKindColor(kind: FileKind): Color = when (kind) {
    FileKind.Image -> Color(0xFF3E9B6B)
    FileKind.Video -> Color(0xFF8B5CF6)
    FileKind.Audio -> Color(0xFFE58A2B)
    FileKind.Pdf -> Color(0xFFE5533D)
    FileKind.Word -> Color(0xFF2B579A)
    FileKind.Excel -> Color(0xFF217346)
    FileKind.Ppt -> Color(0xFFD24726)
    FileKind.Text -> Color(0xFF5B7185)
    FileKind.Archive -> Color(0xFFB88A2E)
    FileKind.Apk -> Color(0xFF2E9C57)
    FileKind.Code -> Color(0xFF4B7BEC)
    FileKind.Other -> Color(0xFF5B6B7A)
}
