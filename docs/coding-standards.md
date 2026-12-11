# 文龙文件传输 代码规范

本文约定前端（`src/`）与后端（`src-tauri/src/`）的分层、命名、注释与校验规则。核心原则：**单一职责、按领域拆分、行为不变**。

---

## 一、总体原则

1. 单一职责：一个文件只负责一个领域或一类动作；文件超过约 400 行或出现多组互不相关的逻辑时应拆分。
2. 按领域组织目录，而不是按技术类型堆平：`net/`、`core/`、`commands/`、`platform/`、`common/`。
3. 拆分时逐段迁移函数体，保持路由名、事件名、Tauri 命令名、对外函数路径不变。
4. 不顺手改无关代码；不做未经要求的重构或"优化"。
5. 注释只写"为什么/边界/非显然逻辑"，不复述函数名；统一中文。

---

## 二、目录结构

### 前端

```
src/
├── hooks/                # 业务逻辑，统一 useXxx
│   └── lan-link/         # 领域子模块（kebab-case 目录）
│       ├── constants.ts
│       ├── useChatMessages.ts
│       └── ...
├── components/           # 展示组件（PascalCase 目录/文件）
├── ...
```

- 编排层（如 `useLanLink.ts`）只做组装：调用子 Hook、串联事件、暴露统一返回值，不写具体业务细节。
- 子模块目录、文件名用 kebab-case；Hook 名用 `useXxx`。

### 后端（Rust）

```
src-tauri/src/
├── commands/             # #[tauri::command] 命令入口
├── net/
│   ├── server.rs         # 模块入口：仅启动与路由注册
│   └── server/           # 子模块目录（lowercase）
│       ├── mod 内的领域文件：ctx/media/peer/...
├── core/                 # 状态、模型、存储
├── platform/             # 平台相关
└── common/               # 通用工具、i18n
```

- 模块入口文件（如 `server.rs`）保持精简，只保留启动、路由注册、`pub(crate) use` 重导出。
- 处理器、辅助函数下沉到同目录子模块。
- 目录名、文件名统一 lowercase（Rust 约定）。

---

## 三、命名规范

| 类型 | 规范 | 示例 |
| --- | --- | --- |
| Rust 模块 / 文件 | lowercase | `remote_download`、`drop_target` |
| Rust 结构体 / 枚举 | UpperCamelCase | `RemoteDownloadTask` |
| Rust 函数 / 变量 | snake_case | `run_remote_download` |
| Rust 常量 | UPPER_SNAKE_CASE | `HTTP_PORT_BASE` |
| Tauri 命令 | snake_case（保持前端调用一致） | `start_remote_download` |
| 前端组件 | PascalCase | `MessageList` |
| 前端 Hook | useXxx | `useChatMessages` |
| 前端变量 / 函数 | camelCase | `sendText` |
| 前端常量 | UPPER_SNAKE 或 camelCase 统一 | `EVENT_NAMES` |

命名要语义化，避免 `data`、`tmp`、`handler` 之类无信息量名称（局部临时变量除外）。

---

## 四、Rust 模块与可见性

1. 模块根 + 子模块目录：入口文件声明 `mod xxx;`，子模块放同级目录下。
2. 可见性最小化：
   - 同模块内处理器用 `pub(super)`；
   - 仅跨 crate 使用才用 `pub(crate)`；
   - 对外暴露用 `pub`。
3. 保持原调用路径不变：在入口文件用 `pub(crate) use` 重导出，例如
   ```rust
   pub(crate) use self::remote::{record_shared_activity, revoke_peer_access};
   ```
   这样 `server::start`、`server::record_shared_activity` 等路径对调用方保持不变。
4. 查询参数结构体的可见性必须 ≥ 使用它的处理器，否则会出现 `private type` 警告。
5. 拆分后不得引入未使用的 `use`，`cargo check` 必须零 warning。

---

## 五、函数规范

- 单个函数尽量控制在约 60 行内；过长时按阶段拆出私有函数。
- 错误处理：命令层用 `Result<T, String>`，错误文案统一走 `t!` 宏（i18n），不硬编码中文。
- 锁的使用：`lock().unwrap()` 后尽快取用并释放，避免跨 `await` 持有锁。
- 异步任务：后台任务通过 `tokio::spawn` / `tauri::async_runtime::spawn`，事件用 `app.emit`，失败也要保证清理状态（如移除任务表项、删除临时文件）。

---

## 六、前端规范

- 组件只负责渲染与交互，业务逻辑放 Hook。
- 常量、事件名、默认值抽到 `constants.ts`，避免魔法字符串散落。
- 状态更新保持不可变，事件监听在 `useEffect` 中注册并正确清理。
- TS 严格模式，新增代码不得使用 `any`（确需时写明原因）。
- **禁止用 `<React.StrictMode>` 包裹 `App`**：开发模式下 React 会把组件挂载 effect 双调用（mount→cleanup→mount），导致 `getTrashItems()` 等挂载期请求被执行两次，重载荷直接翻倍。

---

## 七、数据加载与请求时机

核心原则：**请求跟着可见性走**。任何数据只在“用户即将看到它”或“它的变化会影响当前可见界面”时才请求，不在应用启动、组件挂载时无条件拉取。

### 7.1 四层加载时机

| 层级 | 触发时机 | 允许的请求 |
| --- | --- | --- |
| L0 启动 | 应用可用所必需 | 读配置、启动局域网服务、设备列表、会话摘要、界面文案 |
| L1 模块 | 进入某个视图（聊天、收藏、设置、远程、翻译、任务坞） | 该视图的数据列表 |
| L2 面板/弹窗 | 打开对话框、抽屉、文件组详情 | 该面板的分页数据 |
| L3 卡片/行 | 卡片进入视口附近 | 单文件预览、文件存在性 |

- L0 只允许“缺了整个应用就不可用”的请求；任何“只有某个页面才用得到”的数据必须下沉到 L1。
- L1 视图要么条件渲染，要么带 `open` 守卫；即便已挂载，请求前也要 `if (!open) return`。
- L3 必须用 `IntersectionObserver` 或结果缓存守卫，禁止每张卡片挂载就发起 IPC 或读取文件。

### 7.2 数量与列表分离

侧边栏、设置入口这类“只需要一个数字”的位置，只取计数，不取列表：

- 提供统一摘要命令（如 `get_app_summary`），一次返回收藏文件数、收藏消息数、便签数、未读总数等标量。
- 摘要命令只做内存遍历计数，不序列化、不返回列表；列表命令（`get_favorite_files`、`get_notes`）只在进入对应视图时调用。
- 收藏/取消收藏、删除、清空等变更后只更新本地计数，不为刷新角标重拉整个列表。
- 列表视图已打开时，相关事件才允许刷新该列表。

### 7.3 轮询与刷新

- 轮询只在对应模块可见期间运行，离开立即清理定时器，间隔不小于 5 秒。
- 能用后端事件（`lan-event`、`transfer` 等）推送的变化不写轮询。
- 同一份数据被多个入口使用时应共享状态，禁止每个入口各自拉一次。

### 7.4 禁止写法

- 在组件渲染体里直接调用 `invoke` / `fetch`。
- 在 `useEffect(() => { void api.xxx() }, [])` 里拉“只有打开某个面板才用”的数据。
- 为刷新一个角标而重拉完整列表。
- 启动时并行拉取所有模块的全量数据（收藏、便签、信任设备、翻译表等）。

### 7.5 检查清单

- [ ] 新增视图：未进入时没有请求发出。
- [ ] 新增计数：走摘要命令，不拉列表。
- [ ] 新增卡片级 IO：有可见性或缓存守卫。
- [ ] 新增轮询：随模块挂载/卸载，间隔不小于 5 秒。
- [ ] 没有为刷新角标而重复调用列表命令。

---

## 八、注释规范

- 公共函数、命令、复杂流程写中文文档注释（`///` 或 `/** */`），说明用途与关键约束。
- 不写"循环遍历""设置变量"这类复述代码的注释。
- 注释与代码一起维护，过时注释要及时删除或更新。

---

## 九、提交前校验

后端（在 `src-tauri` 目录执行）：

```bash
cargo check    # 必须通过，且无 error / warning
```

前端（项目根目录执行）：

```bash
npx tsc --noEmit
npx vite build
```

其它约定：

- 仅改桌面端时不递增安卓版本号、不重新打包 APK；改动 `android-google` 时才处理安卓产物。
- 不使用 `git checkout -- <file>` 做全量回滚；用精确编辑回退。
- 提交信息说明改动范围与动机。

---

## 十、拆分检查清单

- [ ] 入口文件只保留装配/路由/重导出。
- [ ] 每个子模块职责单一、可独立阅读。
- [ ] 对外路径、命令名、事件名未改变。
- [ ] `cargo check` / `tsc` / `vite build` 全部通过且无 warning。
- [ ] 无多余 `use`、无残留死代码、注释准确。
