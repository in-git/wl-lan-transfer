# 安卓端对接绝对信任远程文件访问

## 1. 背景

桌面端已实现「绝对信任设备远程文件访问」：控制方浏览共享方授权的文件夹并下载文件，授权为会话制、只读、按目录范围生效。安卓端需要对接同一套协议，使安卓既能作为控制方访问桌面文件，也能作为共享方向桌面开放指定目录。

## 2. 目标与范围

- 复用桌面端现有接口，不新增私有协议。
- 权限只读：仅浏览目录、下载文件，不提供上传、删除、重命名。
- 会话制：打开远程访问时申请，授权期间有效；任一方主动断开即撤销；应用重启后授权全部失效。
- 双向角色：绝对信任的双方都可以作为控制方访问对方，也可以作为共享方开放目录，两个方向互不依赖。
- 分两期落地：
  1. 安卓作为控制方，访问桌面共享目录（优先实现）。
  2. 安卓作为共享方，通过 SAF 向桌面开放目录。

## 3. 协议规范

### 3.1 接口列表

| 方法 | 路径 | 方向 | 作用 |
|---|---|---|---|
| POST | `/api/access/request` | 控制方 → 共享方 | 发起访问申请 |
| POST | `/api/access/respond` | 共享方 → 控制方 | 返回授权结果与 token |
| POST | `/api/access/revoke` | 控制方 → 共享方 | 结束会话、撤销授权 |
| POST | `/api/access/ended` | 共享方 → 控制方 | 共享方主动断开，通知控制方关闭会话 |
| GET | `/api/access/list?token=&path=` | 控制方 → 共享方 | 浏览授权目录 |
| GET | `/api/access/download?token=&path=` | 控制方 → 共享方 | 下载授权文件 |

### 3.2 数据结构

所有 JSON 使用 camelCase，与桌面端 `src-tauri/src/access.rs` 保持一致。

访问申请：

```json
{
  "requestId": "uuid",
  "from": "设备码",
  "fromName": "设备昵称",
  "fromIp": "192.168.1.10",
  "fromPort": 47811,
  "ts": 1765000000000
}
```

授权结果：

```json
{
  "requestId": "uuid",
  "approved": true,
  "from": "共享方设备码",
  "fromName": "共享方昵称",
  "fromIp": "192.168.1.20",
  "token": "uuid",
  "roots": ["C:\\Users\\me\\Documents"],
  "ts": 1765000000000
}
```

目录浏览结果：

```json
{
  "path": "C:\\Users\\me\\Documents",
  "entries": [
    {"name": "工作", "path": "C:\\Users\\me\\Documents\\工作", "isDir": true, "size": 0, "modified": 1765000000000},
    {"name": "a.pdf", "path": "C:\\Users\\me\\Documents\\a.pdf", "isDir": false, "size": 102400, "modified": 1765000000000}
  ]
}
```

共享方主动断开：

```json
{
  "from": "共享方设备码",
  "token": "uuid"
}
```

说明：

- `modified` 为毫秒时间戳，缺失时控制方显示「—」。

- `path` 对安卓共享端为不透明字符串（SAF document URI），对桌面共享端为文件系统路径；控制方只负责原样回传。
- `path` 为空时，`entries` 返回授权根目录列表。
- 无效或过期 token 返回 HTTP 403。
- 路径不在授权范围内返回 HTTP 403；路径不存在返回 HTTP 404。
- 下载接口返回文件流，建议携带 `Content-Length`。

### 3.3 会话状态

- 共享方内存保存：`token → { peerId, peerName, peerIp, peerPort, roots }`，按设备 ID 唯一。
- 控制方内存保存：`peerId → { token, roots, peerIp, peerPort, peerName }`。
- 申请记录保留 5 分钟，超时清理。
- 控制方结束访问时调用 `/api/access/revoke`，共享方立即删除授权。
- 共享方主动断开时调用 `/api/access/ended`，控制方立即删除会话并关闭浏览。
- 双方各自维护「控制会话」和「被访问授权」两张表，同一对设备可同时存在两个方向。

### 3.4 跨版本兼容

- 协议不携带、也不校验应用版本号，不同版本之间直接按接口能力通信。
- 所有新增字段均为可选并提供默认值；未知字段忽略，不因字段增减拒绝请求。
- 目录列表响应同时接受 `{ path, entries }` 对象和 `entries` 数组两种格式。
- 访问申请缺少 `fromIp` / `fromPort` 时，回退到设备发现记录中的地址与端口。

## 4. 安卓端实现设计

### 4.1 协议模型

在 `android-google/app/src/main/java/com/example/data/model/ProtocolModels.kt` 中新增：

- `AccessRequestPayload`
- `AccessRespondPayload`
- `AccessRevokePayload`
- `RemoteEntry`
- `RemoteListing`

使用现有 `kotlinx.serialization`，字段名与桌面协议一致。

### 4.2 客户端

在 `network/LanTransferClient.kt` 中新增：

- `startRemoteAccess(peer)`
- `stopRemoteAccess(peer)`
- `respondRemoteAccess(peer, requestId, approved, roots)`
- `listRemoteAccess(peer, path): Result<RemoteListing>`
- `downloadRemoteFile(peer, entry, onProgress): Result<File>`

下载实现要求：

- OkHttp GET，使用 `response.body.byteStream()` 流式写入，避免整文件入内存。
- 目标目录使用 `FileHelper.getAppDownloadsDir(context)/LanDrop`。
- 同名文件自动追加序号，避免覆盖。
- 403 统一转换为「访问已撤销」，同时清理本地会话。
- 大文件下载提供进度回调，供前台通知或 ViewModel 展示。

### 4.3 服务端（安卓作为共享方）

在 `network/LanHttpServer.kt` 中：

- 当前路由只取 `path.substringBefore("?")`，需补充 query 解析与 URL decode，读取 `token`、`path`。
- 新增 `sendFileStream`：写响应头、`Content-Length`，再用 `copyTo` 流式输出。
- 新增路由：
  - `POST /api/access/request`：校验 `from`、`requestId`，写入待处理申请，通知引擎。
  - `POST /api/access/respond`：仅控制方使用，安卓作为共享方时不实现该处理。
  - `POST /api/access/revoke`：校验 token 后删除授权，并清理被访问状态。
  - `GET /api/access/list`：校验 token 与路径范围后返回目录项。
  - `GET /api/access/download`：校验 token 与路径范围后流式返回文件。
  - 客户端收到 `/api/access/ended` 时，校验 token 后删除对应会话。

### 4.4 引擎与会话状态

在 `network/LanEngine.kt` 中新增：

- `incomingAccessRequest: StateFlow<IncomingAccessRequest?>`
- `remoteAccess: StateFlow<Map<String, RemoteAccessSessionState>>`
- `sharedAccess: StateFlow<Map<String, SharedAccessState>>`：本机正在被哪些设备访问
- 授权表：`peerId → AccessGrant`
- 会话表：`peerId → AccessSession`
- 方法：
  - `startRemoteAccess(peer)`：仅当本机记录中该设备 `level == 2` 时允许。
  - `respondAccessRequest(requestId, approved, roots)`：共享方处理申请，并记录被访问状态。
  - `stopRemoteAccess(peerId)`：控制方清理会话并通知对方撤销。
  - `disconnectRemoteAccess(peerId)`：共享方主动断开，删除授权并通知控制方。
  - `listRemoteAccess(peerId, path)`、`downloadRemoteAccessFile(peerId, path)`。

入站申请处理逻辑与现有 `handleTrustRequestPayload` 对齐：补全 `PeerEntity`、记录 `fromIp/fromPort`，再进入待处理队列。

### 4.5 安卓共享目录与 SAF

Android 无法直接暴露磁盘根目录，使用 SAF：

1. 通过 `ACTION_OPEN_DOCUMENT_TREE` 选择目录，并调用 `takePersistableUriPermission` 持久化 URI 权限。
2. 授权记录保存 `roots: List<Uri>`。
3. 目录遍历使用 `DocumentsContract.buildChildDocumentsUriUsingTree` 查询，展示名使用 `DocumentFile.name`。
4. 路径校验使用 `DocumentsContract.isChildDocument(treeUri, documentUri)`，拒绝授权树之外的 URI。
5. 下载使用 `ContentResolver.openInputStream(uri)` 流式输出；`COLUMN_SIZE` 为空时不发送 `Content-Length`。
6. 仅接受本地存储提供方（如 `com.android.externalstorage.documents`），避免云盘目录产生不可控延迟。

## 5. 安全设计

- token 使用 UUID，仅授权期间有效，按设备隔离。
- 目录与下载接口必须同时校验 token 和路径归属。
- 桌面端使用 `canonicalize` + 根目录前缀校验；安卓端使用 `isChildDocument` 校验。
- 所有授权只存在内存中，应用进程结束即失效。
- 撤销、拒绝、断线后的本地状态必须同步清理。
- 不实现任何写接口。

## 6. 实施步骤

### 第一期：安卓作为控制方

1. 增加协议模型与客户端方法。
2. 引擎维护远程访问状态，接入 `level == 2` 校验。
3. 接收授权事件，拉取根目录列表。
4. 实现目录浏览、文件下载与撤销。
5. 与桌面端联调：申请、授权、浏览、下载、拒绝、撤销、超时。

### 第二期：安卓作为共享方

1. 接入 SAF 目录选择与持久化权限。
2. 服务端新增 access 路由与流式响应。
3. 实现待处理申请与目录树范围授权。
4. 与桌面端联调：桌面浏览安卓目录、下载文件、撤销、断线。

## 7. 测试计划

单测：

- 协议 JSON 序列化/反序列化字段一致性。
- token 无效、过期、路径越权均返回 403。
- 授权与撤销的生命周期。
- SAF 树路径归属校验。

联调：

- 安卓控制桌面：浏览、下载、中文文件名、大文件、空目录。
- 桌面控制安卓：目录树授权、子目录访问、文件下载。
- 异常：拒绝、超时、对方离线、撤销、共享方主动断开、应用重启。
- 双向：A 访问 B 的同时，B 也能独立访问 A；任一方断开只影响自己的方向。
- 兼容：桌面 Windows 路径与安卓 document URI 互不解析、仅透传。

## 8. 构建与发布

- 构建命令：`cd android-google; gradle assembleDebug --no-daemon`。
- 按项目约定递增 `versionCode` 与 `versionName`。
- 更新 `release/android/android-latest.apk` 与 `android-update.json`，保持 `releaseNotes` 原内容。
