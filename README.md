<p align="center">
  <img src="assets/icon.png" width="96" alt="文龙局域网传输图标" />
</p>

<h1 align="center">文龙局域网传输</h1>

<p align="center">
  局域网传输工具 · 开源免费 · 点对点直传 · 无需注册登录
</p>

<p align="center">
  <a href="LICENSE"><img alt="License" src="https://img.shields.io/badge/license-PolyForm%20Noncommercial%201.0.0-2f6fed" /></a>
  <img alt="Platform" src="https://img.shields.io/badge/platform-Windows%20%7C%20Android-4c9aff" />
  <img alt="Stack" src="https://img.shields.io/badge/stack-Tauri%202%20%2B%20React%20%2B%20Compose-555555" />
</p>

---

同一 Wi-Fi 下自动发现设备，文件、图片、视频与消息在 Windows 和 Android 之间直连互传，全程不经过云端。桌面端基于 Tauri 2 + React + Rust，Android 客户端基于 Kotlin + Jetpack Compose，两端使用同一套局域网协议，可与任意一端互相通信。

## 目录

- [特性](#特性)
- [支持平台](#支持平台)
- [下载与安装](#下载与安装)
- [快速开始](#快速开始)
- [从源码构建](#从源码构建)
- [项目结构](#项目结构)
- [工作原理](#工作原理)
- [端口与数据目录](#端口与数据目录)
- [HTTP API](#http-api)
- [传输协议](#传输协议)
- [自动更新](#自动更新)
- [常见问题](#常见问题)
- [参与贡献](#参与贡献)
- [许可证](#许可证)

## 特性

**发现与连接**

- 启动即用，无需注册、登录或配置服务器
- UDP 广播自动发现同一局域网内的设备，每 2 秒广播一次，12 秒未收到心跳判定离线
- 支持多网卡与端口自动顺延，冲突时不影响使用

**跨端互传**

- Windows ↔ Android 双向传输文本、图片、视频及任意格式文件
- 小文件（≤ 100MB）流式整体上传，大文件（> 100MB）按最大 8MB 分片上传
- 实时进度显示；桌面端大文件支持暂停 / 继续，并单独展示传输速度
- 接收完成后可直接打开文件或所在文件夹

**聊天体验**

- QQ / 微信风格会话界面，消息本地持久化
- 富文本消息、重要消息标记与消息撤回，桌面端支持转发到其他设备
- 对方离线时文本消息自动入队，上线后按顺序补发（文件暂不支持离线排队）
- 桌面端支持从微信、QQ、浏览器等应用直接拖拽图片或文件到聊天窗口
- 桌面端支持将图片拖出到外部应用，作为原生文件使用

**隐私与开源**

- 点对点直连，不经过任何中转服务器，不依赖互联网
- 聊天记录、昵称配置全部保存在本机
- 源码公开，协议透明，可自行审计与二次开发

**系统集成**

- 系统托盘、开机自启、内置自动更新检查
- 开放 HTTP 接口，方便外部程序调用发送能力

## 支持平台

| 平台 | 最低版本 | 说明 |
| --- | --- | --- |
| Windows | Windows 10 | 依赖系统 WebView2，Win10/11 通常已内置；提供免安装 exe |
| Android | Android 7.0 | APK 安装，Material 3 + Apple HIG 混合视觉，适配深色模式 |

## 下载与安装

- **官网页面**：`home-page/index.html` 为纯静态单页，可直接部署到任意静态托管。
- **Windows**：使用 `release/pc/` 下的免安装可执行文件，双击运行；首次启动请允许防火墙放行。
- **Android**：使用 `release/android/android-latest.apk` 安装。当前安装包为 debug 签名构建，正式对外分发前请替换为自有签名。
- **局域网更新**：任一设备运行后会自动在 `HTTP 47811` 端口提供更新文件，其他设备可从局域网内拉取，详见 [自动更新](#自动更新)。

> 首次运行时 Windows 防火墙需放行 UDP `47810` 与 TCP `47811` 及以上端口，否则无法发现设备或传输文件。

## 快速开始

### 环境要求

- Node.js 18+
- Rust（MSVC 工具链）
- Windows 需安装 WebView2（Win10/11 通常已内置）
- 构建 Android 端需 JDK 17、Android SDK，并配置 `ANDROID_HOME`

### 桌面端开发

```bash
npm install
npm run tauri dev     # 开发调试
```

### 桌面端打包

```bash
npm run build         # 类型检查 + 前端构建
npm run tauri build   # 生成安装程序（src-tauri/target/release/bundle）
npm run build:exe     # 生成免安装 exe，并复制到 release/pc
```

### Android 端打包

```bash
npm run build:apk     # 等价于 cd android-google && gradle assembleDebug
```

构建产物位于 `android-google/app/build/outputs/apk/debug/app-debug.apk`，脚本会同步复制到 `release/android/`。

## 项目结构

```text
.
├─ src/                 # 桌面端界面：React + TypeScript + Tailwind CSS
├─ src-tauri/           # 桌面端后端：Tauri 2 + Rust
│  ├─ src/discovery.rs  # UDP 设备发现与心跳
│  ├─ src/server.rs     # 内置 HTTP 服务与传输接口
│  ├─ src/sender.rs     # 文件发送、分片与进度
│  ├─ src/history.rs    # 聊天记录与待发队列持久化
│  ├─ src/updater.rs    # 自动更新检查
│  └─ src/drop_target.rs / native_drag.rs  # Windows 原生拖拽
├─ android-google/      # Android 客户端：Kotlin + Jetpack Compose
├─ home-page/           # 官网单页（纯静态）
├─ release/             # 预构建产物与自动更新清单
├─ scripts/             # 构建与发布辅助脚本
└─ assets/              # 图标等公共资源
```

## 工作原理

```mermaid
sequenceDiagram
    participant A as 设备 A（Windows / Android）
    participant B as 设备 B（Windows / Android）

    A->>B: UDP 47810 广播心跳（设备 ID、昵称、IP、HTTP 端口）
    B-->>A: 同样广播自己的心跳，双方互相发现
    A->>B: HTTP 47811+ POST /api/message（文本 / 富文本）
    A->>B: HTTP 47811+ POST /api/upload（文件，> 100MB 走分片接口）
    B-->>A: 实时进度事件与完成响应
```

- **发现**：UDP 广播 JSON 心跳，每 2 秒一次；超时 12 秒自动标记离线。
- **传输**：所有数据通过局域网 HTTP 直连，不经过云端；接收端写入本地接收目录。
- **持久化**：聊天记录与待发队列保存在应用数据目录，昵称与接收目录保存在 `config.json`。
- **无中转**：即使外网断开，只要处于同一局域网即可正常互传。

## 端口与数据目录

| 用途 | 说明 |
| --- | --- |
| UDP 47810 | 设备发现广播 |
| HTTP 47811 起 | 消息 / 文件传输 + 开放接口，端口被占用时自动顺延 |
| 接收文件 | 默认系统「下载」目录下的 `文龙局域网传输` 文件夹，可在设置中修改 |
| 聊天记录 | 应用数据目录 `history.json` |
| 昵称与配置 | 应用数据目录 `config.json` |
| 应用数据目录 | Windows：`%APPDATA%\com.wuwenlong.lanlink` |

## HTTP API

桌面端进入主界面后监听 `http://127.0.0.1:<端口>/api`，端口默认 `47811`（被占用时自动顺延），可通过 `GET /api/info` 获取实际端口。接口均返回 JSON，允许跨域。

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/info` | 本机设备信息、HTTP 端口、接收目录 |
| GET | `/api/devices` | 当前在线设备列表 |
| GET | `/api/health` | 健康检查 |
| POST | `/api/send/text` | 发送文本，Body：`{ "to": "对方昵称", "text": "你好" }` |
| POST | `/api/send/file` | 发送本机文件，Body：`{ "to": "对方昵称", "path": "D:/video.mp4" }` |
| POST | `/api/message` | 接收端文本 / 富文本消息入口（协议内部使用） |
| POST | `/api/message/remove` | 撤回消息（协议内部使用） |
| POST | `/api/upload` | 小文件流式上传（协议内部使用） |
| POST | `/api/upload/init`、`/chunk`、`/complete`、`/abort`、`/cancel` | 大文件分片传输与清理（协议内部使用） |
| GET | `/api/share/{name}` | 下载本机共享目录中的更新包等文件 |

`to` 支持设备 ID、昵称或 IP。发送文件时，路径指向的文件必须存在于本机。

### 示例

```bash
# 查看在线设备
curl http://127.0.0.1:47811/api/devices

# 发送文本
curl -X POST http://127.0.0.1:47811/api/send/text \
  -H "Content-Type: application/json" \
  -d '{"to":"小吴","text":"你好"}'

# 发送文件
curl -X POST http://127.0.0.1:47811/api/send/file \
  -H "Content-Type: application/json" \
  -d '{"to":"小吴","path":"D:/video.mp4"}'
```

PowerShell：

```powershell
Invoke-RestMethod -Uri "http://127.0.0.1:47811/api/devices"
Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:47811/api/send/text" `
  -ContentType "application/json" -Body '{"to":"小吴","text":"你好"}'
```

## 传输协议

- **设备发现**：UDP 广播 JSON 心跳（设备 ID、昵称、IP、HTTP 端口），发送周期 2 秒，12 秒未更新判定离线。
- **消息**：`POST /api/message`，JSON 载荷；撤回走 `POST /api/message/remove`。
- **小文件（≤ 100MB）**：`POST /api/upload` 流式上传，文件元信息放在 `x-lan-meta` 请求头（Base64 JSON）。
- **大文件（> 100MB）**：`POST /api/upload/init` 初始化会话 → `POST /api/upload/chunk` 按最大 8MB 分片顺序上传 → `POST /api/upload/complete` 落盘；失败调用 `POST /api/upload/abort` 清理临时文件，取消调用 `/api/upload/cancel`。
- **传输方向**：全程局域网直连，无云端中转，无公网依赖。

## 自动更新

桌面端启动后会在 `HTTP 47811` 提供更新分发接口：

| 路径 | 说明 |
| --- | --- |
| `/api/share/pc-update.json` | 桌面端更新清单 |
| `/api/share/android-update.json` | Android 更新清单 |
| `/api/share/android-latest.apk` | Android 最新安装包 |

- Windows 端启动时自动检测 exe 同目录的 `pc-update.json` 及对应更新包，并复制到应用数据目录的 `share/` 下供局域网拉取；`data_dir/share/` 缺少文件时会回退到 exe 同目录读取。
- 构建发布时，`release/` 下的清单与安装包会同步复制到 exe 同目录，保证自更新链路可用。

## 常见问题

**局域网内搜不到设备？**

确认设备处于同一网段，且路由器未开启「AP 隔离 / 访客网络隔离」；检查系统防火墙是否放行 UDP `47810` 与 TCP `47811+`；部分企业网络会屏蔽广播，此时可尝试改用有线连接或允许应用通过防火墙。

**端口被占用怎么办？**

HTTP 端口从 `47811` 起自动顺延，实际端口可通过 `GET /api/info` 查询，无需手动处理。

**传输需要联网吗？**

不需要。仅需两台设备处于同一局域网，外网断开也能正常互传。

**文件接收后保存在哪里？**

默认在系统「下载」目录下的 `文龙局域网传输` 文件夹，可在桌面端设置中修改接收目录。

**Android 安装包为什么是 debug 签名？**

当前仓库内的 APK 为开发构建，便于快速迭代分发；正式上架应用商店或对外大规模分发前，请使用自有 keystore 重新签名。

## 参与贡献

欢迎通过 Issue 反馈问题、提交功能建议，或直接发起 Pull Request。

- 提交前请确保桌面端通过 `npm run build`（`tsc --noEmit` + 构建），Rust 侧通过 `cargo check`
- Android 改动请确保 `gradle assembleDebug` 可成功构建
- PR 请聚焦单一问题，并附上复现步骤或截图说明
- 请勿在提交中引入与功能无关的格式化改动

## 许可证

本项目采用 [PolyForm Noncommercial License 1.0.0](LICENSE) 授权：

- 允许个人及非商业组织用于任何非商业目的，可自由使用、修改与分发
- 任何商业用途（包括企业内部使用、对外提供服务、随商业产品分发等）均需事先取得书面商业授权
- 商业授权咨询：<https://github.com/in-git/wl-lan-transfer/issues>

第三方依赖遵循其各自的许可证。
