# 文龙文件传输 Android 客户端结构

Android 客户端位于仓库的 `android-google/`，是桌面端文龙文件传输的移动端对端：Kotlin + Jetpack Compose 单 Activity、单模块，局域网自发现 + 自建 HTTP 服务 + OkHttp 出站请求，与 Windows 桌面端共用传输协议（UDP 发现、`/api/*` 接口），并支持互相发送文本、文件与远程文件访问。

| 项目 | 值 |
| --- | --- |
| 应用名 | 文龙文件传输（`app/src/main/res/values/strings.xml`） |
| 版本 | `versionName 1.2.152` / `versionCode 152`（`app/build.gradle.kts` 顶部常量） |
| applicationId | `com.aistudio.landrop.k7m9qx` |
| namespace / 包名 | `com.example` |
| SDK | minSdk 24，targetSdk 36，compileSdk 36 |
| 构建 | Gradle 9.3.1、AGP 9.1.1、Kotlin 2.4.21、Compose BOM 2024.09.00、Java 11 |
| 依赖 | Compose + Material3、Navigation Compose、Room 2.7（KSP）、DataStore Preferences、OkHttp 4.10、kotlinx.serialization、Coil |

约定性内容见 [coding-standards.md](./coding-standards.md)；桌面端与仓库整体结构见 [project-structure.md](./project-structure.md)。

---

## 一、顶层目录

| 路径 | 说明 |
| --- | --- |
| `android-google/app/` | 唯一模块，全部源码、资源与清单 |
| `android-google/gradle/` | `libs.versions.toml` 版本目录与 wrapper |
| `android-google/build.gradle.kts` | 根构建脚本，只声明插件（application、compose、serialization、KSP、secrets、google-services） |
| `android-google/settings.gradle.kts` | 仓库配置，`rootProject.name = "LanDrop"`，仅 `include(":app")` |
| `android-google/gradle.properties`、`gradlew` | 构建参数与 wrapper 启动脚本 |
| `android-google/debug.keystore` | debug 签名（`signingConfigs.debugConfig` 引用） |
| `android-google/metadata.json` | AI Studio 应用元数据（名称、描述） |
| `android-google/translations.xlsx` | 中英文词条对照表，360 条（与两份 `strings.xml` 数量一致） |
| `android-google/.env.example` | Gemini Key 占位，当前源码未使用 Gemini |
| `android-google/app/build/`、`.gradle/`、`.kotlin/`、`build/` | 构建产物与缓存，不入库 |
| `android-google/README.md` | AI Studio 生成的模板说明，不是本项目的真实开发文档 |

签名说明：`release` 从环境变量 `KEYSTORE_PATH`/`STORE_PASSWORD`/`KEY_PASSWORD` 取密钥（默认 `${rootDir}/my-upload-key.jks`），`debug` 固定使用 `debug.keystore`；产物名形如 `lan-transfer-1.2.152-152-debug.apk`。`android-google/README.md` 中“删除 signingConfig 行”等步骤属于 AI Studio 模板，不要照做。

---

## 二、清单与系统集成

`app/src/main/AndroidManifest.xml`：

| 项 | 内容 |
| --- | --- |
| 权限 | 网络/网络状态/WiFi/组播、`WAKE_LOCK`、`FOREGROUND_SERVICE(_DATA_SYNC)`、电池优化豁免、通知、相机、读媒体（图片/视频/音频）、旧版读写存储、`MANAGE_EXTERNAL_STORAGE`、`REQUEST_INSTALL_PACKAGES`、`QUERY_ALL_PACKAGES` |
| `MainActivity` | 唯一 Activity，`singleTop`；注册 `ACTION_SEND`（文本与任意文件）与 `ACTION_SEND_MULTIPLE`（多文件），带 `xml/shortcuts.xml` 的分享目标 |
| `LanForegroundService` | `foregroundServiceType="dataSync"`、`stopWithTask="false"`，前台常驻并持有网络与 CPU |
| `FileProvider` | authority `${applicationId}.fileprovider`，路径见 `xml/file_paths.xml`（`cache/share_in`、`cache/remote_preview`、`cache/camera`、`cache/outgoing_apps`、外部下载目录等） |
| 其他 | `usesCleartextTraffic="true"`（明文 HTTP 必需）、备份规则、主题 |

---

## 三、运行模型

### 启动链路

```
LanDropApplication.onCreate
  ├─ AppStrings.init（按 SharedPreferences 语言包装 Context，未选择时跟随系统）
  ├─ ShareShortcuts.clear（清理旧版本发布到桌面长按菜单的快捷方式）
  ├─ 创建 4 个通知渠道（服务、消息、静默消息、静默服务）
  └─ lanEngine（by lazy，全进程单例）

MainActivity.onCreate → enableEdgeToEdge → setContent
  ├─ profile.deviceCode 为空 → 加载指示器
  ├─ 未完成引导 → OnboardingScreen（昵称 + 9 位设备码）
  └─ 已完成 → NavHost：Home / Settings / Chat(deviceCode) / ChatSettings(deviceCode) / RemoteAccess(deviceCode)
       └─ 全局弹层：信任配对、绝对信任、远程访问申请、系统分享目标

LanForegroundService.onStartCommand
  ├─ startForeground（常驻通知）
  ├─ 获取 PARTIAL_WAKE_LOCK + WIFI_MODE_FULL_HIGH_PERF
  ├─ engine.startNetworking()（先 HTTP 服务，再 UDP 发现）
  └─ 观察 profile / 在线设备数，刷新通知与消息通知
```

`MainShell` 底部 4 个 Tab：消息（`HomeScreen`）、重要（`ImportantScreen`）、最近文件（`RecentFilesScreen`）、设置（`SettingsScreen(embedded = true)`）。顶部 `MainTab` 定义在 `ui/components/MainBottomBar.kt`。

### 网络端口

| 用途 | 端口 | 代码 |
| --- | --- | --- |
| Android 自有 UDP 广播/监听 | `18889` | `data/model/ProtocolModels.kt`、`network/LanDiscoveryManager.kt` |
| 桌面端 LanLink UDP | `47810` | 同上（双向兼容） |
| Android 自有 HTTP | `18888` 起顺延，最多尝试 11 个端口，全占用则用随机端口 | `network/LanHttpServer.kt` |
| 桌面端 HTTP | `47811`（仅作为默认值/对端端口记录） | `TransferConstants.DESKTOP_HTTP_PORT` |

心跳 2 秒，超过 12 秒未见即标记离线；`LanHttpServer` 每 5 秒扫描分片会话，15 秒无新分片则标记为中断。

---

## 四、源码结构

```
app/src/main/java/com/example/
├── MainActivity.kt            # 唯一 Activity：导航、全局弹层、系统分享入口
├── LanDropApplication.kt      # Application：LanEngine 单例、通知渠道、语言包装、清理旧分享快捷方式
├── AppStrings.kt              # AppLocale（en/zh，默认跟随系统）与 AppStrings（按语言取资源）
├── data/
│   ├── local/                 # Room：Entities、Daos、AppDatabase（v2）
│   ├── model/                 # 协议模型、常量、枚举
│   └── prefs/                 # DataStore 用户资料、信任设备、别名
├── network/                   # 发现、HTTP 服务、出站客户端、链接预览
├── service/                   # 前台常驻服务
├── share/                     # 旧动态分享快捷方式的清理入口
├── ui/
│   ├── LanViewModel.kt        # 唯一 ViewModel：暴露 Flow、转发操作、更新状态机
│   ├── screens/               # 页面级 Composable
│   ├── chat/                  # 聊天列表、气泡、输入栏、文件组、转发与预览
│   ├── components/            # 设备列表、相册/应用选择器、预览、信任/授权弹窗
│   │   └── hig/               # 自制 HIG 风格基础组件
│   ├── settings/              # 设置分区与更新/确认弹窗
│   └── theme/                 # 颜色、字体、主题（含打包字体）
├── update/                    # 局域网 APK 更新检查、下载、校验、安装
└── util/                      # 文件、SAF、媒体库、已安装应用、远程访问根目录
```

规模：61 个 Kotlin 文件、约 1.90 万行。最大文件依次为 `network/LanHttpServer.kt`（1158）、`network/LanEngine.kt`（1046）、`ui/chat/ChatBubbles.kt`（1018）、`network/LanTransferClient.kt`（919）、`ui/components/hig/HigComponents.kt`（735）。

### 数据层

| 文件 | 内容 |
| --- | --- |
| `data/local/Entities.kt` | `PeerEntity`（以 9 位 `deviceCode` 为主键，含 IP、端口、平台、在线、未读、最后消息）；`MessageEntity`（以 `messageId` 为主键，含方向、类型、文件名/大小/进度、分片数、状态、`isImportant`） |
| `data/local/Daos.kt` | `PeerDao`：观察/查询/更新设备、离线标记、未读与最后消息、清空；`MessageDao`：会话消息、最近文件（`LIMIT 200`）、重要消息、传输进度与完成、删除/清空 |
| `data/local/AppDatabase.kt` | Room 单例，数据库 `landrop_database.db`，版本 2；`MIGRATION_1_2` 为 `messages` 增加 `isImportant` |
| `data/prefs/UserPreferencesRepository.kt` | DataStore `landrop_prefs`：首次生成 9 位设备码与头像色；昵称、引导完成、消息音、后台常驻、通知开关；信任列表与设备别名以 JSON 字符串存储 |

业务数据全部落本地库（Room/DataStore），没有账号体系与云端同步。

### 网络层

| 文件 | 职责 |
| --- | --- |
| `LanEngine.kt` | **业务中枢**。持有 DAO/Prefs/HTTP 服务/发现/客户端；对外暴露 `StateFlow`（profile、在线设备、信任、别名、远程访问、共享状态、本地 IP）；负责配对（6 位码的绝对信任）、撤销（离线后补发）、远程访问状态机（REQUESTING/GRANTED/DENIED/REVOKED/FAILED，30 秒超时）、共享授权 token、设备离线清理、通知落库、提示音、全量重置 |
| `LanDiscoveryManager.kt` | 每 2 秒向广播地址同时发送 Android 包与桌面端包；分别监听 `18889` 与 `47810`，解析后 upsert 设备；2 秒 watchdog 将超时设备置为离线；持有 `MulticastLock`；支持按 IP 探测 `/api/info`（当前无 UI 调用方） |
| `LanHttpServer.kt` | 手写 `ServerSocket` HTTP/1.1 解析（非 Ktor/NanoHTTPD）：读取请求头、`100-continue`、JSON 路由与文件流；接收整文件上传、分片上传（可断点续传）、桌面端 multipart；`/api/access/list`、`/api/access/download` 供远程访问；分片 watchdog |
| `LanTransferClient.kt` | OkHttp 出站：发文本、撤回/删除、信任四类请求、远程访问申请/结果/结束、远程目录与下载；文件发送 ≤100 MB 走 `/api/upload` 整包流式上传，>100 MB 按 8 MB 分片走 `/api/upload/chunk`，每片最多重试 3 次，失败置 `PAUSED` |
| `LinkPreviewRepository.kt` | 抓取文本消息首个链接的网页标题/描述/图片，供聊天气泡预览卡片 |
| `NetworkUtils.kt` | 枚举本机 IPv4 与各网卡的广播地址 |

### 协议与接口

`data/model/ProtocolModels.kt` 定义两端共用的 JSON 模型；桌面端字段使用下划线（如 `from_name`/`from_ip`），Android 侧用 `@SerialName` 对齐。

| 方法 | 路径 | 用途 |
| --- | --- | --- |
| GET | `/api/info` | 返回设备码、昵称、平台、端口 |
| POST | `/api/message` | 文本消息（兼容桌面端 `DesktopTextPayload`） |
| POST | `/api/message/remove` | 撤回/删除同步 |
| POST | `/api/upload` | 整文件上传（兼容 multipart） |
| POST | `/api/upload/chunk` | 8 MB 分片上传 |
| POST | `/api/upload/init`、`complete`、`abort` | 仅回 200 ACK，用于兼容桌面端探测，不做实际分片协商 |
| POST | `/api/trust/request`、`respond`、`cancel`、`revoke` | 绝对信任配对与撤销 |
| POST | `/api/access/request`、`respond`、`revoke`、`ended` | 远程文件访问申请、授权、结束 |
| GET | `/api/access/list?token=&path=` | 浏览被授权根目录 |
| GET | `/api/access/download?token=&path=` | 下载被授权文件 |
| GET（外部） | `http://<PC>:<port>/api/share/android-update.json` | 通过在线桌面端检查 APK 更新 |

---

## 五、功能与页面对应

| 页面 / 模块 | 职责 | 主要文件 |
| --- | --- | --- |
| 引导 `OnboardingScreen` | 设置昵称、展示设备码；完成后启动前台服务 | `ui/screens/OnboardingScreen.kt` |
| 消息 `HomeScreen` | 设备总览：本机设备码、在线/信任/陌生分组、筛选、设备别名（右键菜单）、信任级别、远程访问入口 | `ui/screens/HomeScreen.kt`、`ui/components/DeviceList.kt` |
| 会话 `ChatScreen` | 文本、表情、相册、拍照、文件、已安装应用（APK）、远程文件；图片九宫格、文件组、转发、撤回、删除、收藏、链接预览；出站分片大文件可暂停/继续；删除文件消息时弹出确认并可选是否同时删除本机副本（默认勾选） | `ui/screens/ChatScreen.kt`、`ui/chat/*` |
| 会话设置 `ChatSettingsScreen` | 信任级别、远程访问入口、清空会话 | `ui/screens/ChatSettingsScreen.kt` |
| 远程访问 `RemoteAccessScreen` | 申请状态、被授权根目录浏览、文件下载与预览（仅绝对信任可发起） | `ui/screens/RemoteAccessScreen.kt` |
| 重要 `ImportantScreen` | 收藏的消息/文件聚合展示与预览 | `ui/screens/ImportantScreen.kt` |
| 最近文件 `RecentFilesScreen` | 最近 200 条图片/视频/文件，支持预览与保存到相册/下载 | `ui/screens/RecentFilesScreen.kt` |
| 设置 `SettingsScreen` | 本机信息、通知与提示音、清空消息、语言、后台常驻、重置、检查更新；清空全部消息需二次确认，可勾选同时清空全部本地文件（默认勾选），确认按钮 3 秒倒计时后才可点 | `ui/screens/SettingsScreen.kt`、`ui/settings/*` |
| 分享目标 `ShareTargetDialog` | 接收系统分享后选择设备发送；不再发布桌面长按快捷方式，旧快捷方式在启动时清理 | `ui/screens/ShareTargetDialog.kt`、`share/ShareShortcuts.kt` |
| 信任与授权弹窗 | 6 位码配对、绝对信任等待/结果、远程访问授权（选择共享根目录） | `ui/components/TrustPairingDialogs.kt`、`AccessRequestDialog.kt` |
| 更新 `AppUpdateManager` | 从在线桌面端拉取 `android-update.json`，比较 `versionCode`、校验 SHA-256 与 APK 包信息，下载后引导安装 | `update/AppUpdateManager.kt`、`ui/settings/SettingsDialogs.kt` |

远程访问可共享的根目录由 `util/AccessRootsHelper.kt` 统一抽象：`media://images|videos|documents|archives|apk`（MediaStore 分类）、`app://installed`（已安装应用 APK）、`storage://all`（`MANAGE_EXTERNAL_STORAGE`），以及用户通过 SAF 授权的目录（`SafAccessHelper` + `SafRootStore`）。

---

## 六、关键数据流

1. **发现**：前台服务启动 → `LanEngine.startNetworking` → HTTP 绑定成功得到实际端口 → UDP 每 2 秒广播（Android/桌面两种包）→ 对端包 upsert 到 `peers` 表 → UI 通过 Room Flow 自动刷新；12 秒无心跳置离线。
2. **接收文本/文件**：对端 POST `/api/message` 或 `/api/upload*` → `LanHttpServer` 落库并回 ACK → `LanEngine` 更新未读、播放提示音、发前台通知 → `MessageDao` Flow 推送到会话页。
3. **发送文件**：`LanViewModel.sendUris` → `LanEngine.sendUris` → `LanTransferClient.sendUriFile`：先写 `SENDING` 消息与协议头，≤100 MB 整包、>100 MB 分片（可续传），进度 150 ms 节流写库，完成置 `COMPLETED`；异常置 `PAUSED`。分片上传中可点“暂停”，写入线程检测标记后中止请求并保留已完成分片；气泡下方显示“继续/重试”，沿用原 `messageId` 续传（本机文件从断点分片继续，`content://` 来源从头重发），接收端复用 `cache/chunk_tmp` 中的分片。
4. **远程访问**：控制方 `startRemoteAccess`（需 level 2 信任）→ 共享方弹授权框选择根目录 → 回传 `token + roots` → 控制方用 `/api/access/list`、`/api/access/download` 浏览下载；任一方离线/结束时清理会话与授权。
5. **局域网更新**：设置页自动检查所有在线桌面端 → 拉取 `android-update.json` → 下载 APK 到缓存并校验 SHA-256/versionCode → 触发系统安装权限与安装器。
6. **删除与清空**：删除文件消息时确认框可选是否删除本机副本（默认勾选）；设置中清空全部消息可选同时清空全部本地文件（默认勾选），确认按钮 3 秒倒计时结束才可点击。文件删除只作用于应用私有目录（`filesDir`、`cacheDir`、外部私有目录及其 `Download/LanDrop`）内的副本，用户相册、`content://` 原文件不会被删除。

---

## 七、构建与校验

| 命令 | 作用 |
| --- | --- |
| `cd android-google && ./gradlew :app:assembleDebug` | 构建 debug APK；仓库只有 `gradlew`（无 `gradlew.bat`），Windows 上用 Git Bash 或改用本机 `gradle` |
| `cd android-google && ./gradlew :app:testDebugUnitTest` | JVM 单元测试（Robolectric + JUnit） |
| `npm run build:apk`（仓库根目录） | `gradle assembleDebug` 后用 `scripts/copy-android-release.mjs` 把 APK 拷到 `release/android/` |
| `./gradlew :app:lint` | Android Lint |

测试覆盖较少：`ExampleUnitTest`（文件名去重、协议常量、序列化往返）、`ExampleRobolectricTest`（资源字符串、常量）、`AppUpdateManagerTest`（版本号比较、相对 URL 解析、非 HTTP 拒绝），另有空壳 `ExampleInstrumentedTest`。已知遗留失败（在未改动代码上同样失败）：`ExampleRobolectricTest` 因 Robolectric 不支持当前 SDK 36 而报 `UnsupportedOperationException`，`AppUpdateManagerTest.rejectsNonHttpApkUrl` 因测试未初始化 `AppStrings` 抛 `UninitializedPropertyAccessException`。

版本号规则：每次改动需同步递增 `app/build.gradle.kts` 中的 `appVersionName` 与 `appVersionCode`（两者参与产物命名），不要回退或复用。除明确要求“打包”，不要生成分发压缩包。

---

## 八、注意点与拆分线索

- **包名与命名空间不一致**：源码包为 `com.example`，商店 ID 为 `com.aistudio.landrop.k7m9qx`；`README.md`、`.env.example`、`metadata.json` 均为 AI Studio 模板遗留，Gemini 依赖与能力声明在代码中并未使用。
- **未使用接口**：`LanEngine.probePeerByIp` 已实现但没有 UI 入口，目前只能靠 UDP 发现设备；`DevicesScreen`、`ExportActionDialog`、未使用的 `SettingsRoute` 已在清理中删除。
- **桌面长按快捷方式已下线**：旧版本会把最近会话发布为“分享到 xxx + 首字母头像”，现只保留启动时的 `ShareShortcuts.clear()` 清理，不再发布；不要恢复 `sync` 逻辑，否则长按菜单会重新出现设备项。
- **无依赖注入**：`LanDropApplication.lanEngine` 是全局单例，`LanViewModel` 只是薄转发层；跨模块共享状态都集中在 `LanEngine` 的 `StateFlow`。
- **大文件优先拆分**：`LanHttpServer`（HTTP 解析、上传、远程下载混在一起）、`LanEngine`（配对、访问、状态、持久化混合）、`ChatBubbles`（所有气泡类型）是下一步拆分的首选；拆分时保持 `LanEngine` 对外 `StateFlow`/方法与 `/api/*` 路径不变。
- **传输可靠性**：分片会话持久化在 `cache/chunk_tmp/<fileId>`，进程重启后可按已落盘分片重建；出站分片大文件可点“暂停”，写线程通过 `pausedTransfers` 协作中止，进度与已完成分片保留，点“继续/重试”沿用原 `messageId` 从断点续传（本机文件按分片续传，`content://` 来源从头重发；续传失败会自动从头回退一次）；入站文件仍需对方重发，接收端会复用已落盘分片。
- **删除文件的安全边界**：删除消息时“同时删除本地文件”和设置里的“清空全部文件”只删除应用私有目录内的副本；`content://` 或用户外部目录中的原文件、相册副本不会被删除，相关勾选框也不会出现。
