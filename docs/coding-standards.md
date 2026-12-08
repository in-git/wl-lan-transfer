# LanLink 代码规范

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

---

## 七、注释规范

- 公共函数、命令、复杂流程写中文文档注释（`///` 或 `/** */`），说明用途与关键约束。
- 不写"循环遍历""设置变量"这类复述代码的注释。
- 注释与代码一起维护，过时注释要及时删除或更新。

---

## 八、提交前校验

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

## 九、拆分检查清单

- [ ] 入口文件只保留装配/路由/重导出。
- [ ] 每个子模块职责单一、可独立阅读。
- [ ] 对外路径、命令名、事件名未改变。
- [ ] `cargo check` / `tsc` / `vite build` 全部通过且无 warning。
- [ ] 无多余 `use`、无残留死代码、注释准确。
