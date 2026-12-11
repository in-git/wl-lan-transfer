# 文龙文件传输 项目结构

文龙文件传输是基于 **Tauri 2** 的局域网互传桌面应用：前端用 Vite + React 18 渲染界面，Rust 后端负责设备发现、HTTP 传输、信任关系、远程访问与本地持久化。仓库同时存放 Android 客户端与官网静态页。约定性内容见 [coding-standards.md](./coding-standards.md)。

---

## 一、顶层目录

| 路径 | 说明 |
| --- | --- |
| `src/` | 桌面端前端（React + TypeScript），131 个文件约 2.3 万行 |
| `src-tauri/` | 桌面端后端（Rust）+ Tauri 配置、图标、打包参数 |
| `android-google/` | Android 客户端（Kotlin + Compose，独立版本号，与桌面端共用传输协议） |
| `home-page/` | 官网静态页面，无构建步骤 |
| `scripts/` | 图标生成、release 产物拷贝、调试启动脚本 |
| `assets/` | 图标源文件 |
| `docs/` | 规范与结构文档 |
| `dist/`、`release/`、`src-tauri/target/`、`src-tauri/gen/` | 构建产物，已在 `.gitignore` 中忽略 |

关键入口：`index.html`（Vite 挂载点）、`src/main.tsx`（前端启动）、`src-tauri/src/main.rs`（Rust 启动）、`src-tauri/tauri.conf.json`（窗口与打包配置）。前端路径别名 `@` 指向 `src/`（`vite.config.ts` + `tsconfig.json`）。

---

## 二、运行模型

### 窗口

| label | 来源 | 用途 |
| --- | --- | --- |
| `main` | `tauri.conf.json` | 主窗口，1080×740，最小 900×620，`decorations: false`，标题栏由 `src/views/title-bar` 自绘 |
| `screenshot` | `src-tauri/src/commands/screenshot/overlay.rs` 按需创建 | 截图框选浮层，独立 WebView |

`src/main.tsx` 按窗口 label 分派：`screenshot` 只渲染截图浮层并延后初始化 i18n，其余渲染 `App`。

### 网络

| 项目 | 值 | 代码 |
| --- | --- | --- |
| 设备发现 | UDP `47810` 广播 | `src-tauri/src/net/discovery.rs` |
| HTTP API | TCP `47811` 起依次尝试，最多 30 个端口 | `src-tauri/src/net/server.rs`、`core/model.rs` |

两个服务都不在 `setup` 里启动，而是在前端拉起 `start_app` 命令后开始（`src-tauri/src/commands/app.rs:212`），用 `AppState.started` 保证只启动一次。HTTP 端同时是给浏览器/Android 客户端的对端接口：`/api/info`、`/api/message`、`/api/upload*`、`/api/trust/*`、`/api/access/*`、`/api/share/{name}` 等。

---

## 三、前端 `src/`

```
src/
├── main.tsx              # 入口：字体、样式、暗色跟随系统、i18n 就绪后渲染
├── App.tsx               # 编排层：聚合 useLanLink，用布尔状态切换视图（无路由库）
├── types.ts              # 前后端共享的数据形状（Peer / ChatMessage / Note / ...）
├── styles.css            # 全局样式，约 1.37 万行，按模块注释分块
├── views/                # 页面级视图
├── components/           # 可复用组件
│   ├── ui/               # 基础件（Radix + Tailwind，shadcn 风格）
│   ├── file/             # 文件与便签卡片、预览
│   └── animations/       # 空态动画
├── hooks/                # 业务逻辑
│   └── lan-link/         # 领域子模块
├── lib/                  # 纯函数与适配层（无 JSX）
├── i18n/                 # 文案读取与切换
└── assets/               # 前端静态资源
```

### 视图 `src/views/`

| 视图 | 职责 | 主要子文件 |
| --- | --- | --- |
| `sidebar/` | 账号卡、搜索、影子/信任/陌生三类设备分区、右键与拖拽排序 | `DeviceSections`、`PeerRow`、`SearchBox`、`ProfileCard`、`TrustBadge`、`dialogs` |
| `chat/` | 会话消息流、输入框、文件批次与预览 | `ChatHeader`、`ChatMessageList`、`ChatComposer`、`MessageItem{Text,File}`、`FileGroupItem`、`FileGridMore`、`MessageContextMenu`、`VideoCard`、`ComposerFavorites`、`paste-files`、`useMessageClipboard` |
| `favorite-files/` | 收藏文件与收藏便签两种模式 | `NoteEditorDialog`、`ImportantNoteMedia` |
| `remote-files/` | 远程访问入口：选择已授权设备并发起连接 | 浏览界面复用 `remote-explorer` |
| `remote-explorer/` | 远程目录树、列表、框选、拖拽预取 | `ExplorerTree`、`ExplorerToolbar`、`ExplorerCard`、`ExplorerRow`、`useExplorerData`、`useMarqueeSelection`、`useDragPrefetch` |
| `shared-access/` | 我共享给对方的目录、对方下载活动 | — |
| `settings/` | 设置面板：常规、数据备份、更新、截图快捷键 | `DataPanel`、`ui`、`useAppUpdate`、`useScreenshotHotkey` |
| `translation/` | 翻译词条编辑器（从设置进入） | — |
| `empty-state/` | 未选会话时的引导页 | — |
| `nickname/` | 首次启动设置昵称 | — |
| `title-bar/`、`screenshot/` | 自绘标题栏、截图浮层 | — |
| `task-dock/` | 任务行与任务列表；**当前无调用方**，实际使用的是 `components/TaskDock.tsx` | `TaskRow` |

视图切换由 `App.tsx:200-207` 的一组状态控制：`settingsOpen`、`favoriteMode`、`remoteOpen`、`sharedOpen`、`translationOpen`，外加 `useLanLink().activePeer`。

### Hook `src/hooks/`

| 文件 | 职责 |
| --- | --- |
| `useLanLink.ts` | 编排层：调用各领域 Hook、串联事件、向视图暴露统一返回值，自身不写传输细节 |
| `useLanEvents.ts` | 只注册一个 `lan-event` 监听，把后端事件分发给业务 Hook；文件消息按 80ms 聚合成批 |
| `lan-link/useBootstrap.ts` | 启动流程、配置与历史摘要加载 |
| `lan-link/useChatMessages.ts` | 会话消息、未读、分页、撤回与本地去重 |
| `lan-link/useSending.ts` | 文本/文件发送、批次、暂停与重试 |
| `lan-link/useFileActions.ts` | 打开、另存、下载、剪贴板、系统拖拽等文件动作 |
| `lan-link/useNotes.ts` | 便签（收藏文本）增删改与排序 |
| `lan-link/useTrust.ts` | 信任等级、配对、撤销 |
| `lan-link/useRemoteAccess.ts` | 远程访问会话与下载任务 |
| `lan-link/useShadowDevices.ts` | 影子设备与离线会话 |
| `lan-link/useDropZone.ts` | 拖放到窗口/设备行的落点判定 |
| `lan-link/useSystemNotices.ts` | 系统提示消息（到达、失败等） |
| `lan-link/constants.ts`、`dragUtils.ts` | 常量与拖拽辅助 |
| `useToast.ts`、`useMissingFiles.ts`、`useTransferSpeed.ts`、`useWindowSize.ts` | 轻提示、缺失文件检查、速度采样、窗口尺寸 |

### 组件与工具

- `components/ui/`：`button`、`dialog`、`alert-dialog`、`context-menu`、`dropdown-menu`、`select`、`tooltip`、`input`、`textarea`、`switch`、`separator`、`card`、`icon-action-bar`。除 `dialog`/`alert-dialog` 外均为标准 shadcn 派生件。
- `components/`：`DevicePicker`（全局设备选择 Provider）、`TrustDialogs`、`RemoteAccessRequestDialog`、`SharedAccessBanner`、`TaskDock`、`QrCodeModal`、`Avatar`、`Icons`。
- `components/file/`：`FileCard`、`FileFolderCard`、`FileGridDialog`、`FilePreview`、`FileTile`、`FileTypeIcon`、`NotePreview`、`RichNoteCard`、`TextFileCard`、`TransferFlow`、`FileActions`。
- `lib/`：
  - `api.ts`：**唯一 IPC 出口**，把所有 Tauri 命令收成一个 `api` 对象，并对 `get_config` 做并发去重；
  - `tauriEvents.ts`：复用同一事件的监听（`listenShared`），避免重复注册；
  - `conversations.ts`、`device.ts`、`deviceAliases.ts`、`shadowPeers.ts`：本地派生数据；
  - `richHtml.ts`、`markdown.ts`、`linkPreview.ts`、`noteColors.ts`：文本判定、清洗与预览；
  - `format.ts`、`sound.ts`、`utils.ts`、`randomNickname.ts`、`accessAlert.ts`：格式化、提示音与杂项。
- `i18n/`：词条存后端 SQLite，`initI18n` 通过 `i18n_load` 拉全量到 `Map`，用 `useSyncExternalStore` 订阅；默认 `en-US`，选择记在 `localStorage.lanlink.lang`，`t()` 对缺失键回退代码内兜底文案。

### 前端本地数据

`localStorage` 只放 UI 偏好：语言、窗口尺寸、设备别名、影子设备、便签颜色、便签预览最大化、远程访问提示开关。业务数据全部由后端落盘。

---

## 四、后端 `src-tauri/src/`

```
src-tauri/src/
├── main.rs               # 仅调用 lanlink_lib::run()
├── lib.rs                # Builder、插件、setup、全部命令注册
├── commands/             # #[tauri::command] 入口，按领域拆文件
├── net/                  # 网络：发现、HTTP 服务、出站发送、上传
├── core/                 # 全局状态、协议模型、历史/便签/信任、事件
├── platform/             # 托盘、右键菜单、拖放、系统拖拽
├── common/               # i18n、更新清单、配置工具
└── backup/               # 加密备份导出/导入
```

| 模块 | 内容 |
| --- | --- |
| `lib.rs` | 单实例插件（二次启动唤起窗口/接收右键分享参数）、dialog、drag、autostart 插件；`setup` 中建数据目录、初始化 i18n、校验下载目录、加载 `history.json`/`notes.json`/`trust.json`、构造 `AppState`、同步右键菜单、发布更新清单；`invoke_handler` 注册约 100 个命令 |
| `commands/` | `app`、`messages`、`notes`、`files`、`trust`、`remote_access`、`backup`；子目录 `screenshot/`（截图捕获、完成、热键、浮层）、`link_preview/`、`remote_download/`（单文件、选区、任务、共享下载） |
| `net/` | `discovery.rs`（UDP 广播与离线清理）、`server.rs` + `server/`（`ctx`/`meta`/`peer`/`message`/`upload`/`trust`/`remote`/`shared`/`media`，axum 路由与处理器）、`sender.rs`（出站请求）、`uploader/`（单文件与分片上传）、`access.rs`（远程访问授权、会话、下载） |
| `core/` | `state.rs`（`AppState`：设备表、连接、上传闸门、发送暂停、信任/访问/下载任务、通知去重）、`model.rs`（协议模型与端口常量）、`events.rs`（26 个业务事件桥接为统一的 `lan-event`）、`history.rs`、`notes.rs`、`trust.rs`、`zip_store.rs` |
| `platform/` | `tray.rs`、`shell_menu.rs`（资源管理器右键“分享到其他设备”）、`drop_target.rs`（窗口拖放命中）、`native_drag.rs`（把文件拖出到系统） |
| `common/` | `i18n.rs`（SQLite 词条 CRUD + xlsx 导入导出，约 1000 行）、`updater.rs`（`pc-update.json`）、`util.rs`（配置、网络与路径工具） |
| `backup/` | `export.rs`、`import.rs`、`manifest.rs`（zip + 密码，前后端本地存储一并打包） |

后端启动顺序：`main.rs → lib.rs::run → setup`（数据目录/持久化/AppState/托盘与右键菜单）→ 前端 `start_app` → `server::start`（HTTP）→ `discovery::start`（UDP）。

### 数据目录

| 位置 | 内容 |
| --- | --- |
| 应用数据目录 | `config.json`、`history.json`、`notes.json`、`trust.json`、`pending_trust_revocations.json`、`i18n/messages.db`（SQLite 词条）、`screenshots/`、`share/` |
| 下载目录 | 默认「下载/文龙文件传输」，可在设置中修改；启动时校验失败会回退到默认目录 |

---

## 五、主要数据流

1. **前端 → 后端**：业务 Hook 调 `api.xxx()`，由 `src/lib/api.ts` 统一 `invoke` 对应命令；命令名与 Rust 侧一一对应，不要在前端直接拼字符串。
2. **后端 → 前端**：后端 `core/events.rs` 把 26 个事件统一转发为 `lan-event`（`{ event, payload }`），前端 `useLanEvents` 是唯一监听者，再分发给各领域 Hook。新增事件需要在 `LAN_EVENTS` 与前端分发表两处登记。
3. **消息与文件**：创建文件消息时后端先发 `receiving` 状态，传输中持续发 `transfer`，结束后更新为 `done/failed`；前端文件消息有 80ms 批量合并。
4. **持久化**：会话、便签、信任、配置全部由 Rust 落盘；前端不直接写业务存储。

---

## 六、构建与校验

| 命令 | 作用 |
| --- | --- |
| `npm run dev` | 启动 Vite（`127.0.0.1:1420`），配合 `npm run tauri dev` 调试桌面端 |
| `npm run tauri dev` | Tauri 开发模式 |
| `npm run build` | `tsc --noEmit` + `vite build`，产出 `dist/` |
| `npm run build:exe` | 桌面端 exe（`tauri build --no-bundle`）+ 拷贝发布物 |
| `npm run build:msi` | 桌面端 MSI 安装包（`tauri build --bundles msi`）+ 收集到 `release/pc` |
| `npm run build:apk` | Android 客户端 debug 构建 |
| `cd src-tauri && cargo check` | 后端编译校验，要求零 warning |
| `npx tsc --noEmit` | 前端类型校验 |

格式约定与拆分检查清单见 `docs/coding-standards.md`；除用户明确要求，不要执行安装包/压缩包生成。

---

## 七、当前规模与拆分线索

- 前端：`styles.css` 13666 行是最大单文件，其余按视图与领域拆分；当前最大模块为 `favorite-files/index.tsx`（694）、`chat/FileGroupItem.tsx`（622）、`chat/MessageItemFile.tsx`（614）、`App.tsx`（609）、`hooks/lan-link/useChatMessages.ts`（606）。
- 后端：约 1.55 万行，最大文件 `common/i18n.rs`（1048）、`net/server/remote.rs`（976）、`net/server/upload.rs`（918）。
- 继续拆分时优先按“视图内部子组件 / Hook 领域”下手，保持 Tauri 命令名、事件名与对外模块路径不变。

---

## 八、建议阅读顺序

1. `src/main.tsx` → `src/App.tsx`（视图切换与数据装配）→ `src/hooks/useLanLink.ts`（业务编排）。
2. `src/lib/api.ts` + `src/types.ts` + `src-tauri/src/core/model.rs`（前后端契约）。
3. `src-tauri/src/lib.rs`（启动与命令注册）→ `commands/`（按领域）→ `net/server.rs`（HTTP 路由）→ `core/state.rs`（共享状态）。
