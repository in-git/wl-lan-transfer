package com.example.network

import android.content.Context
import android.net.Uri
import android.util.LruCache
import com.example.AppStrings
import com.example.R
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.net.URI
import java.security.MessageDigest
import java.util.concurrent.TimeUnit

/** 聊天链接的文本 + 封面预览数据 */
data class LinkPreview(
    val url: String,
    val title: String,
    val siteName: String,
    val coverUrl: String?,
    /** 加载封面时需要携带的 Referer，用于绕过站点防盗链 */
    val coverReferer: String?,
)

/** B站 / 抖音 / 通用网页的链接元数据解析，带内存与磁盘缓存 */
object LinkPreviewRepository {
    private const val CACHE_TTL_MS = 24 * 60 * 60 * 1000L
    private const val MAX_HTML_LENGTH = 1_500_000
    private const val DESKTOP_UA =
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36"
    private const val MOBILE_UA =
        "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36"

    private val client = OkHttpClient.Builder()
        .connectTimeout(6, TimeUnit.SECONDS)
        .readTimeout(8, TimeUnit.SECONDS)
        .callTimeout(12, TimeUnit.SECONDS)
        .followRedirects(true)
        .followSslRedirects(true)
        .build()

    private val memo = LruCache<String, LinkPreview>(64)
    private val misses = HashSet<String>()

    private val bvRegex = Regex("""(BV[0-9A-Za-z]{10})""")
    private val avRegex = Regex("""/av(\d+)""", RegexOption.IGNORE_CASE)
    private val routerDataRegex = Regex(
        """window\._ROUTER_DATA\s*=\s*(\{.*?\})\s*;?\s*</script>""",
        setOf(RegexOption.DOT_MATCHES_ALL),
    )
    private val metaTagRegex = Regex("""<meta\b[^>]*>""", RegexOption.IGNORE_CASE)
    private val metaAttrRegex = Regex("""([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')""")
    private val titleTagRegex = Regex(
        """<title[^>]*>(.*?)</title>""",
        setOf(RegexOption.IGNORE_CASE, RegexOption.DOT_MATCHES_ALL),
    )

    suspend fun load(context: Context, rawUrl: String): LinkPreview? = withContext(Dispatchers.IO) {
        val url = normalizeUrl(rawUrl) ?: return@withContext null
        memo.get(url)?.let { return@withContext it }
        synchronized(misses) { if (url in misses) return@withContext null }
        readDisk(context, url)?.let {
            memo.put(url, it)
            return@withContext it
        }
        val preview = runCatching { fetch(url) }.getOrNull()
        if (preview == null) {
            synchronized(misses) { misses.add(url) }
        } else {
            memo.put(url, preview)
            writeDisk(context, url, preview)
        }
        preview
    }

    private fun fetch(url: String): LinkPreview? {
        val host = Uri.parse(url).host?.lowercase().orEmpty()
        return when {
            isBilibiliHost(host) -> fetchBilibili(url)
            isDouyinHost(host) -> fetchDouyin(url)
            else -> fetchGeneric(url, url)
        }
    }

    private fun isBilibiliHost(host: String): Boolean =
        host == "b23.tv" || host == "bilibili.com" || host.endsWith(".bilibili.com") ||
            host.endsWith(".bilibili.tv")

    private fun isDouyinHost(host: String): Boolean =
        host == "douyin.com" || host.endsWith(".douyin.com") || host.endsWith(".iesdouyin.com")

    private fun fetchBilibili(url: String): LinkPreview? {
        val finalUrl = if (Uri.parse(url).host?.lowercase() == "b23.tv") {
            resolveRedirect(url) ?: url
        } else {
            url
        }
        val bvid = bvRegex.find(finalUrl)?.value
        val query = if (bvid != null) {
            "bvid=$bvid"
        } else {
            val aid = avRegex.find(finalUrl)?.groupValues?.getOrNull(1)
                ?: return fetchGeneric(finalUrl, finalUrl)
            "aid=$aid"
        }
        val json = getJson(
            "https://api.bilibili.com/x/web-interface/view?$query",
            "https://www.bilibili.com/",
        ) ?: return fetchGeneric(finalUrl, finalUrl)
        val data = json.optJSONObject("data") ?: return fetchGeneric(finalUrl, finalUrl)
        val title = data.optString("title").trim()
        val cover = data.optString("pic").trim().let {
            when {
                it.startsWith("//") -> "https:$it"
                it.startsWith("http://") -> "https://" + it.removePrefix("http://")
                else -> it
            }
        }
        if (title.isBlank() && cover.isBlank()) return fetchGeneric(finalUrl, finalUrl)
        return LinkPreview(
            url = finalUrl,
            title = title,
            siteName = AppStrings.get(R.string.link_site_bilibili),
            coverUrl = cover.ifBlank { null },
            coverReferer = "https://www.bilibili.com/",
        )
    }

    private fun fetchDouyin(url: String): LinkPreview? {
        val host = Uri.parse(url).host?.lowercase().orEmpty()
        val finalUrl = if (host == "v.douyin.com") resolveRedirect(url) ?: url else url
        val item = getHtml(finalUrl, MOBILE_UA, "https://www.douyin.com/")
            ?.let { parseRouterItem(it) }
        if (item != null) {
            val video = item.optJSONObject("video")
            val cover = video?.optJSONObject("cover")?.optJSONArray("url_list")?.optString(0)?.ifBlank { null }
                ?: video?.optJSONObject("origin_cover")?.optJSONArray("url_list")?.optString(0)?.ifBlank { null }
            val desc = item.optString("desc").trim()
            val author = item.optJSONObject("author")?.optString("nickname")?.trim().orEmpty()
            val title = desc.ifBlank { author }
            if (title.isNotBlank() || !cover.isNullOrBlank()) {
                return LinkPreview(
                    url = finalUrl,
                    title = title,
                    siteName = AppStrings.get(R.string.link_site_douyin),
                    coverUrl = cover,
                    coverReferer = "https://www.douyin.com/",
                )
            }
        }
        return fetchGeneric(finalUrl, finalUrl)
    }

    private fun fetchGeneric(url: String, requestUrl: String): LinkPreview? {
        val page = getHtml(requestUrl, DESKTOP_UA, null) ?: return null
        val metas = parseMeta(page)
        val title = (metas["og:title"] ?: metas["twitter:title"] ?: extractTitle(page))
            .orEmpty()
            .decodeHtml()
            .trim()
        val image = (metas["og:image"] ?: metas["twitter:image"])
            ?.decodeHtml()
            ?.let { resolveUrl(url, it) }
        if (title.isBlank() && image.isNullOrBlank()) return null
        val site = (metas["og:site_name"] ?: Uri.parse(url).host.orEmpty()).decodeHtml().trim()
        return LinkPreview(url, title, site, image, null)
    }

    private fun parseRouterItem(html: String): JSONObject? {
        val payload = routerDataRegex.find(html)?.groupValues?.getOrNull(1) ?: return null
        val root = runCatching { JSONObject(payload) }.getOrNull() ?: return null
        return findItem(root, 0)
    }

    private fun findItem(node: JSONObject?, depth: Int): JSONObject? {
        if (node == null || depth > 12) return null
        node.optJSONArray("item_list")?.optJSONObject(0)?.let { return it }
        val keys = node.keys()
        while (keys.hasNext()) {
            val value = node.opt(keys.next())
            when (value) {
                is JSONObject -> findItem(value, depth + 1)?.let { return it }
                is JSONArray -> for (index in 0 until value.length()) {
                    findItem(value.optJSONObject(index), depth + 1)?.let { return it }
                }
            }
        }
        return null
    }

    private fun parseMeta(html: String): Map<String, String> {
        val result = mutableMapOf<String, String>()
        metaTagRegex.findAll(html).forEach { tag ->
            val attrs = mutableMapOf<String, String>()
            metaAttrRegex.findAll(tag.value).forEach { attr ->
                val key = attr.groupValues[1].lowercase()
                val value = attr.groupValues[2].ifEmpty { attr.groupValues[3] }
                attrs[key] = value
            }
            val name = (attrs["property"] ?: attrs["name"])?.lowercase() ?: return@forEach
            val content = attrs["content"] ?: return@forEach
            if (name.startsWith("og:") || name.startsWith("twitter:")) {
                result.putIfAbsent(name, content)
            }
        }
        return result
    }

    private fun extractTitle(html: String): String? =
        titleTagRegex.find(html)?.groupValues?.getOrNull(1)

    private fun resolveUrl(base: String, target: String): String? =
        runCatching { URI(base).resolve(target).toString() }.getOrNull()

    private fun resolveRedirect(url: String): String? = runCatching {
        val request = Request.Builder()
            .url(url)
            .header("User-Agent", MOBILE_UA)
            .get()
            .build()
        client.newCall(request).execute().use { it.request.url.toString() }
    }.getOrNull()

    private fun getHtml(url: String, userAgent: String, referer: String?): String? = runCatching {
        val builder = Request.Builder()
            .url(url)
            .header("User-Agent", userAgent)
            .header("Accept", "text/html,application/xhtml+xml")
        if (referer != null) builder.header("Referer", referer)
        client.newCall(builder.build()).execute().use { response ->
            if (!response.isSuccessful) return@use null
            response.body?.string()?.take(MAX_HTML_LENGTH)
        }
    }.getOrNull()

    private fun getJson(url: String, referer: String): JSONObject? = runCatching {
        val request = Request.Builder()
            .url(url)
            .header("User-Agent", DESKTOP_UA)
            .header("Referer", referer)
            .get()
            .build()
        client.newCall(request).execute().use { response ->
            if (!response.isSuccessful) return@use null
            JSONObject(response.body?.string() ?: return@use null)
        }
    }.getOrNull()

    private fun normalizeUrl(raw: String): String? {
        val trimmed = raw.trim().trimEnd { it in ".,;:!?)]}，。；：！？）】》" }
        if (trimmed.isEmpty()) return null
        val url = if (trimmed.startsWith("www.", ignoreCase = true)) "https://$trimmed" else trimmed
        val uri = runCatching { Uri.parse(url) }.getOrNull() ?: return null
        val scheme = uri.scheme?.lowercase() ?: return null
        if (scheme != "http" && scheme != "https") return null
        val host = uri.host?.lowercase().orEmpty()
        if (host.isBlank() || isPrivateHost(host)) return null
        return url
    }

    /** 链接来自其他设备，禁止把预览请求指向本机或局域网地址 */
    private fun isPrivateHost(host: String): Boolean {
        if (host == "localhost" || host.endsWith(".localhost") || host.startsWith("[")) return true
        val parts = host.split('.')
        if (parts.size != 4) return false
        val numbers = parts.map { it.toIntOrNull() ?: return false }
        val a = numbers[0]
        val b = numbers[1]
        return a == 0 || a == 10 || a == 127 ||
            (a == 172 && b in 16..31) ||
            (a == 192 && b == 168) ||
            (a == 169 && b == 254)
    }

    private fun String.decodeHtml(): String = this
        .replace("&amp;", "&")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&apos;", "'")
        .replace("&lt;", "<")
        .replace("&gt;", ">")

    private fun cacheFile(context: Context, url: String): File {
        val dir = File(context.cacheDir, "link_previews").apply { if (!exists()) mkdirs() }
        return File(dir, sha1(url) + ".json")
    }

    private fun readDisk(context: Context, url: String): LinkPreview? {
        val file = cacheFile(context, url)
        if (!file.exists() || System.currentTimeMillis() - file.lastModified() > CACHE_TTL_MS) return null
        return runCatching {
            val json = JSONObject(file.readText())
            LinkPreview(
                url = url,
                title = json.optString("title"),
                siteName = json.optString("site"),
                coverUrl = json.optString("cover").ifBlank { null },
                coverReferer = json.optString("referer").ifBlank { null },
            )
        }.getOrNull()
    }

    private fun writeDisk(context: Context, url: String, preview: LinkPreview) {
        runCatching {
            cacheFile(context, url).writeText(
                JSONObject()
                    .put("title", preview.title)
                    .put("site", preview.siteName)
                    .put("cover", preview.coverUrl ?: "")
                    .put("referer", preview.coverReferer ?: "")
                    .toString(),
            )
        }
    }

    private fun sha1(text: String): String =
        MessageDigest.getInstance("SHA-1")
            .digest(text.toByteArray())
            .joinToString("") { "%02x".format(it) }
}
