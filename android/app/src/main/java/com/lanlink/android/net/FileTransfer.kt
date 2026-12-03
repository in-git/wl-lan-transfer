package com.lanlink.android.net

import com.lanlink.android.data.*
import io.ktor.http.*
import io.ktor.serialization.kotlinx.json.*
import io.ktor.server.application.*
import io.ktor.server.cio.*
import io.ktor.server.engine.*
import io.ktor.server.plugins.contentnegotiation.*
import io.ktor.server.plugins.cors.routing.*
import io.ktor.server.request.*
import io.ktor.server.response.*
import io.ktor.server.routing.*
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.asRequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.File
import java.io.IOException
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit

/**
 * HTTP 文件接收/发送。与 Windows 端协议完全对齐。
 * 接收端（Ktor Server 前台 Service）；发送端（OkHttp）。
 */
class FileTransfer(
    private val store: HistoryStore,
    private val discovery: Discovery
) {
    private val serverScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private var engine: ApplicationEngine? = null
    private var boundPort: Int = Proto.HTTP_PORT_BASE
    private val uploadSessions = ConcurrentHashMap<String, UploadSession>()
    private val sessionsLock = Mutex()

    val httpPort: Int get() = boundPort

    suspend fun start(): Int {
        val found = findAvailablePort()
        boundPort = found
        discovery.setHttpPort(found)

        engine = serverScope.embeddedServer(CIO, port = found, host = "0.0.0.0") {
            install(CORS) {
                anyHost()
                allowHeader(HttpHeaders.ContentType)
                allowHeader("x-lan-meta")
                allowHeader("x-lan-upload-id")
                allowHeader("x-lan-chunk-index")
                allowMethod(HttpMethod.Get)
                allowMethod(HttpMethod.Post)
                allowMethod(HttpMethod.Options)
                allowCredentials = true
            }
            install(ContentNegotiation) { json(JsonCodec.compact) }

            routing {
                get("/") {
                    call.respondText("{\"app\":\"lanlink\",\"ok\":true}", ContentType.Application.Json)
                }
                get("/api/health") {
                    call.respond(mapOf("ok" to true))
                }

                post("/api/message") {
                    val payload = call.receive<IncomingText>()
                    val msg = ChatMessage(
                        id = payload.id.ifBlank { UUID.randomUUID().toString() },
                        peerId = payload.from, peerName = payload.fromName,
                        direction = "in", kind = "text", text = payload.text,
                        status = "done",
                        ts = if (payload.ts > 0) payload.ts else System.currentTimeMillis()
                    )
                    store.upsertMessage(msg)
                    call.respond(mapOf("ok" to true))
                }

                post("/api/upload") {
                    val metaHeader = call.request.header("x-lan-meta")
                    val meta = metaHeader?.fromBase64Meta() ?: UploadMeta(
                        UUID.randomUUID().toString(), "未命名文件", 0L, "", "", "", System.currentTimeMillis()
                    )
                    handleSmallUpload(call, meta)
                }

                post("/api/upload/init") {
                    val meta = call.receive<UploadMeta>()
                    handleUploadInit(call, meta)
                }

                post("/api/upload/chunk") {
                    val id = call.request.header("x-lan-upload-id")
                        ?: return@post call.respond(HttpStatusCode.BadRequest, mapOf("error" to "缺少 upload id"))
                    val index = call.request.header("x-lan-chunk-index")?.toIntOrNull() ?: 0
                    val data = call.receiveStream().use { it.readBytes() }
                    handleUploadChunk(call, id, index, data)
                }

                post("/api/upload/complete") {
                    val id = call.request.header("x-lan-upload-id")
                        ?: return@post call.respond(HttpStatusCode.BadRequest, mapOf("error" to "缺少 upload id"))
                    handleUploadComplete(call, id)
                }

                post("/api/upload/abort") {
                    val id = call.request.header("x-lan-upload-id")
                    if (id != null) cleanupSession(id)
                    call.respond(mapOf("ok" to true))
                }
            }
        }
        serverScope.launch { runCatching { engine?.start(wait = false) } }
        return found
    }

    fun stop() {
        runCatching { engine?.stop(0L) }
        engine = null
        serverScope.cancel()
    }

    // —— 服务器接收端 —— //

    private suspend fun handleSmallUpload(call: ApplicationCall, meta: UploadMeta) {
        val dir = store.receiveDir()
        val finalPath = uniquePath(dir, meta.fileName)
        val tmpPath = File(finalPath.absolutePath + ".part")

        val msg = ChatMessage(
            id = meta.id.ifBlank { UUID.randomUUID().toString() },
            peerId = meta.from, peerName = meta.fromName,
            direction = "in", kind = "file", fileName = meta.fileName,
            fileSize = meta.size, status = "receiving",
            ts = if (meta.ts > 0) meta.ts else System.currentTimeMillis()
        )
        store.upsertMessage(msg)

        var written = 0L
        runCatching {
            tmpPath.outputStream().buffered().use { out ->
                call.receiveStream().use { input ->
                    val buf = ByteArray(64 * 1024)
                    while (true) {
                        val n = input.read(buf)
                        if (n <= 0) break
                        out.write(buf, 0, n)
                        written += n
                    }
                }
            }
            tmpPath.renameTo(finalPath)
        }.onSuccess {
            store.upsertMessage(msg.copy(filePath = finalPath.absolutePath, fileSize = written, status = "done"))
            call.respond(mapOf("ok" to true, "path" to finalPath.absolutePath))
        }.onFailure {
            tmpPath.delete()
            store.upsertMessage(msg.copy(status = "failed"))
            call.respond(HttpStatusCode.InternalServerError, mapOf("ok" to false, "error" to it.message))
        }
    }

    private suspend fun handleUploadInit(call: ApplicationCall, meta: UploadMeta) {
        if (meta.size <= 0) return call.respond(HttpStatusCode.BadRequest, mapOf("error" to "size 无效"))
        val dir = store.receiveDir()
        val finalPath = uniquePath(dir, meta.fileName)
        val tmpPath = File(finalPath.absolutePath + ".part")
        tmpPath.createNewFile()

        val id = meta.id.ifBlank { UUID.randomUUID().toString() }
        val msg = ChatMessage(
            id = id, peerId = meta.from, peerName = meta.fromName,
            direction = "in", kind = "file", fileName = meta.fileName,
            fileSize = meta.size, status = "receiving",
            ts = if (meta.ts > 0) meta.ts else System.currentTimeMillis()
        )
        store.upsertMessage(msg)

        sessionsLock.withLock {
            uploadSessions[id] = UploadSession(tmpPath, finalPath, meta.size, 0L, 0)
        }
        call.respond(mapOf("ok" to true, "uploadId" to id))
    }

    private suspend fun handleUploadChunk(call: ApplicationCall, id: String, index: Int, data: ByteArray) {
        val session = sessionsLock.withLock { uploadSessions[id] }
            ?: return call.respond(HttpStatusCode.NotFound, mapOf("error" to "会话不存在"))
        if (index != session.expectedIndex)
            return call.respond(HttpStatusCode.Conflict, mapOf("error" to "分片顺序错误"))
        if (session.received + data.size > session.size)
            return call.respond(HttpStatusCode.BadRequest, mapOf("error" to "分片超出大小"))

        session.tempPath.outputStream().buffered().use { it.write(data) }
        session.received += data.size
        session.expectedIndex += 1

        call.respond(mapOf("ok" to true, "received" to session.received, "size" to session.size))
    }

    private suspend fun handleUploadComplete(call: ApplicationCall, id: String) {
        val session = sessionsLock.withLock { uploadSessions.remove(id) }
            ?: return call.respond(HttpStatusCode.NotFound, mapOf("error" to "会话不存在"))

        session.tempPath.renameTo(session.finalPath)
        call.respond(mapOf("ok" to true, "path" to session.finalPath.absolutePath))
    }

    private suspend fun cleanupSession(id: String) {
        sessionsLock.withLock {
            uploadSessions.remove(id)?.tempPath?.delete()
        }
    }

    private fun uniquePath(dir: File, name: String): File {
        var t = File(dir, name)
        var i = 1
        while (t.exists()) {
            val dot = name.lastIndexOf('.')
            t = if (dot > 0) File(dir, "${name.substring(0, dot)} ($i)${name.substring(dot)}")
                else File(dir, "$name ($i)")
            i++
        }
        return t
    }

    private suspend fun findAvailablePort(): Int {
        for (p in Proto.HTTP_PORT_BASE until Proto.HTTP_PORT_MAX) {
            runCatching {
                java.net.ServerSocket().use { it.bind(java.net.InetSocketAddress("0.0.0.0", p)) }
            }.onSuccess { return p }
        }
        throw IllegalStateException("没有可用的 HTTP 端口")
    }

    private data class UploadSession(
        val tempPath: File,
        val finalPath: File,
        val size: Long,
        var received: Long,
        var expectedIndex: Int
    )

    // —— 客户端发送端 —— //

    private val okClient = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(0, TimeUnit.SECONDS)
        .writeTimeout(0, TimeUnit.SECONDS)
        .build()

    suspend fun sendText(peer: Peer, text: String): Result<ChatMessage> = runCatching {
        val msgId = UUID.randomUUID().toString()
        val msg = ChatMessage(
            id = msgId, peerId = peer.id, peerName = peer.nickname,
            direction = "out", kind = "text", text = text,
            status = "done", ts = System.currentTimeMillis()
        )
        val payload = IncomingText(
            id = msgId, from = discovery.selfId, fromName = discovery.nickname,
            fromIp = Discovery.primaryIp(), text = text, ts = msg.ts
        )
        val json = JsonCodec.compact.encodeToString(IncomingText.serializer(), payload)
        val body = json.toRequestBody("application/json".toMediaType())
        val req = Request.Builder()
            .url("http://${peer.ip}:${peer.port}/api/message")
            .post(body).build()
        okClient.newCall(req).execute().use { resp ->
            if (!resp.isSuccessful) throw IOException("对方返回 ${resp.code}")
        }
        store.upsertMessage(msg)
        msg
    }

    /** 发文件：优先整流（<= SINGLE_UPLOAD_LIMIT），否则分片 */
    suspend fun sendFile(peer: Peer, file: File, fileName: String, size: Long): Result<ChatMessage> = runCatching {
        val msgId = UUID.randomUUID().toString()
        val msg = ChatMessage(
            id = msgId, peerId = peer.id, peerName = peer.nickname,
            direction = "out", kind = "file", fileName = fileName,
            fileSize = size, filePath = file.absolutePath,
            status = "sending", ts = System.currentTimeMillis()
        )
        store.upsertMessage(msg)

        val meta = UploadMeta(
            id = msgId, fileName = fileName, size = size,
            from = discovery.selfId, fromName = discovery.nickname,
            fromIp = Discovery.primaryIp(), ts = msg.ts
        )

        val ok = if (size <= Proto.SINGLE_UPLOAD_LIMIT) {
            singleUpload(peer, file, meta)
        } else {
            chunkedUpload(peer, file, meta)
        }

        store.upsertMessage(msg.copy(status = if (ok) "done" else "failed"))
        if (!ok) throw IOException("发送失败")
        msg
    }

    private fun singleUpload(peer: Peer, file: File, meta: UploadMeta): Boolean {
        val url = "http://${peer.ip}:${peer.port}/api/upload"
        val req = Request.Builder()
            .url(url)
            .addHeader("x-lan-meta", meta.toBase64())
            .post(file.asRequestBody("application/octet-stream".toMediaType()))
            .build()
        return okClient.newCall(req).execute().use { it.isSuccessful }
    }

    private fun chunkedUpload(peer: Peer, file: File, meta: UploadMeta): Boolean {
        val base = "http://${peer.ip}:${peer.port}/api/upload"
        val initJson = JsonCodec.compact.encodeToString(UploadMeta.serializer(), meta)
        val initBody = initJson.toRequestBody("application/json".toMediaType())
        val initReq = Request.Builder().url("$base/init").post(initBody).build()
        val initResp = okClient.newCall(initReq).execute()
        if (!initResp.isSuccessful) return false
        initResp.close()

        var sent = 0L
        var index = 0
        file.inputStream().buffered().use { input ->
            val buf = ByteArray(Proto.CHUNK_SIZE)
            while (true) {
                val n = input.read(buf)
                if (n <= 0) break
                val chunk = buf.copyOf(n)
                    .toRequestBody("application/octet-stream".toMediaType())
                val chunkReq = Request.Builder()
                    .url("$base/chunk")
                    .addHeader("x-lan-upload-id", meta.id)
                    .addHeader("x-lan-chunk-index", index.toString())
                    .post(chunk).build()
                okClient.newCall(chunkReq).execute().use { r ->
                    if (!r.isSuccessful) return false
                }
                sent += n; index++
            }
        }

        val completeReq = Request.Builder()
            .url("$base/complete")
            .addHeader("x-lan-upload-id", meta.id)
            .post(ByteArray(0).toRequestBody("application/octet-stream".toMediaType()))
            .build()
        return okClient.newCall(completeReq).execute().use { it.isSuccessful }
    }
}
