# 文龙局域网传输

局域网文件传输桌面应用，基于 Tauri 2 + React + Rust。无需登录，填写昵称后自动发现同一局域网内的设备，双击设备打开聊天窗口，可发送文本、文件、视频等任意类型内容，并提供本地 HTTP 接口供外部程序调用。

## 功能

- 昵称进入，无需注册 / 登录
- UDP 广播自动发现局域网设备，每 2 秒广播、12 秒判定离线
- 双击设备打开 QQ 风格聊天窗口
- 文本消息 + 文件 / 视频 / 任意格式传输
- 100MB 以内整体传输，超过 100MB 自动分片上传（每片最大 8MB）
- 实时传输进度、接收完成后可直接打开文件或所在文件夹
- 拖拽文件到窗口即可发送
- 聊天记录本地持久化
- 内置 HTTP 接口，外部程序可查询设备、发送文本和文件

## 环境要求

- Node.js 18+
- Rust（MSVC 工具链）
- Windows 需要 WebView2（Win10/11 通常已内置）
- 首次运行时请允许 Windows 防火墙放行（UDP 47810、TCP 47811+）

## 开发与构建

```bash
npm install
npm run tauri dev     # 开发调试
npm run tauri build   # 打包安装程序（src-tauri/target/release/bundle）
```

已生成免安装可执行文件：`release/文龙局域网传输.exe`（Windows x64，依赖系统 WebView2）。

图标源文件：`assets/icon.png`，如需重新生成图标：

```bash
node scripts/make-icon.mjs
npx tauri icon assets/icon.png
```

## 端口与数据目录

| 用途 | 说明 |
| --- | --- |
| UDP 47810 | 设备发现广播 |
| HTTP 47811 起 | 消息 / 文件传输 + 开放接口，端口被占用时自动顺延 |
| 接收文件 | 系统「下载」目录下的 `文龙局域网传输` 文件夹 |
| 聊天记录 | 应用数据目录 `history.json` |
| 昵称配置 | 应用数据目录 `config.json` |

## 开放接口

应用进入主界面后会监听 `http://127.0.0.1:<端口>/api`，端口默认 47811（被占用时自动顺延），可通过 `GET /api/info` 获取。接口均返回 JSON，允许跨域。界面不再提供接口入口，功能不受影响。

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/info` | 本机设备信息、HTTP 端口、接收目录 |
| GET | `/api/devices` | 当前在线设备列表 |
| GET | `/api/health` | 健康检查 |
| POST | `/api/send/text` | 发送文本，Body：`{ "to": "对方昵称", "text": "你好" }` |
| POST | `/api/send/file` | 发送本机文件，Body：`{ "to": "对方昵称", "path": "D:/video.mp4" }` |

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

## 传输协议说明

- 设备发现：UDP 广播 JSON 心跳（设备 ID、昵称、IP、HTTP 端口）
- 消息：`POST /api/message`，JSON 载荷
- 小文件（≤100MB）：`POST /api/upload` 流式上传，文件元信息放在 `x-lan-meta` 请求头（Base64 JSON）
- 大文件（>100MB）：`POST /api/upload/init` 初始化会话 → `POST /api/upload/chunk` 按最大 8MB 分片顺序上传 → `POST /api/upload/complete` 落盘，失败时 `POST /api/upload/abort` 清理临时文件
- 传输无云端中转，全程局域网直连
