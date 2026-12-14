# 设置、设备文案与接收状态精简实施计划

## Repository Research

- 设置页“应用”分区目前包含后台运行、忽略电池优化、检查更新、重置应用。忽略电池优化会跳转系统设置，清单中另有 `REQUEST_IGNORE_BATTERY_OPTIMIZATIONS` 权限。
- 检查更新并非只有入口：`SettingsScreen` 会在设备列表变化时自动检查，`LanViewModel` 管理检查、下载、取消和安装状态，`UpdateDialog` 展示完整更新流程，`AppUpdateManager` 负责清单解析、下载、SHA-256 与 APK 校验。
- `REQUEST_INSTALL_PACKAGES` 不能随更新模块删除：`FileHelper` 和聊天页仍需打开、安装已接收的 APK。
- 设备右键菜单使用 `action_set_normal_trust`，当前中文为“设为普通信任”，英文为“Set as normal trust”。
- 普通文件消息由 `FileBubble` 渲染，覆盖不超过 100MB 的整体上传和超过 100MB 的分片上传。接收状态统一由 `TransferStatusRow` 生成，当前会显示“正在接收 · 百分比”，分片时还会显示片数。

## Files and Modules

- `app/src/main/java/com/example/ui/screens/SettingsScreen.kt`
  - 移除自动更新检查、更新状态收集、更新弹窗及更新安装启动器。
  - 移除忽略电池优化跳转函数和相关导入。
  - 调整 `AppSection` 调用参数。
- `app/src/main/java/com/example/ui/settings/SettingsSections.kt`
  - 删除忽略电池优化、检查更新两行及其多余分割线。
  - 移除对应回调、参数、图标和 `testTag`。
- `app/src/main/java/com/example/ui/settings/SettingsDialogs.kt`
  - 删除 `UpdateDialog` 及其专属加载、下载、版本说明组件，保留昵称和清空消息弹窗。
- `app/src/main/java/com/example/ui/LanViewModel.kt`
  - 删除 `UpdateUiState`、更新任务、状态流、检查/下载/取消/安装方法及仅供更新使用的平台判断和导入。
- `app/src/main/java/com/example/update/AppUpdateManager.kt`
  - 删除整个更新管理器。
- `app/src/test/java/com/example/update/AppUpdateManagerTest.kt`
  - 删除仅服务于更新管理器的测试。
- `app/src/main/AndroidManifest.xml`
  - 移除 `REQUEST_IGNORE_BATTERY_OPTIMIZATIONS`；保留 APK 安装权限。
- `app/src/main/res/values/strings.xml`、`app/src/main/res/values-en/strings.xml`
  - 将“设为普通信任 / Set as normal trust”改为“普通信任 / Normal trust”。
  - 删除仅被更新和电池优化功能使用的字符串；保留聊天打开 APK、应用选择器、远程下载等仍在使用的共享字符串。
- `app/src/main/java/com/example/ui/chat/ChatTransferStatus.kt`
  - 为接收状态增加紧凑格式选项，隐藏“正在接收 · ”前缀，保留百分比、分片信息和右侧已传输/总字节数。
- `app/src/main/java/com/example/ui/chat/ChatBubbles.kt`
  - 仅在 `FileBubble` 的 `TransferStatusRow` 启用紧凑接收格式。

## Implementation Steps

1. 先移除设置页两个入口及其调用链，再删除 ViewModel 更新状态、更新弹窗、`AppUpdateManager` 和对应测试，清理导入与更新专属资源。
2. 移除电池优化权限，保留后台运行开关、通知、重置应用及 APK 文件安装流程。
3. 修改中英文普通信任菜单文案。
4. 给 `TransferStatusRow` 增加默认关闭的紧凑接收状态参数；`FileBubble` 启用该参数，其他调用方保持原行为。
5. 检查设置区分割线、未使用导入和字符串引用，确认没有误删共享资源或改动无关模块。

## Dependencies and Considerations

- “完整删除更新模块”限定为应用自更新，不删除 APK 文件打开/安装能力，也不删除通用下载、远程访问或应用分享功能。
- 接收文案按已确认的“全部”覆盖 `FileBubble` 的整体与分片传输；图片、视频、九宫格文件以及发送、暂停、失败、完成状态不改。
- 紧凑状态建议显示为 `42%` 或 `42% (3/10片)`，避免只删除文字后遗留行首分隔符。
- 工作区已有大量与本次无关的未提交修改，只修改上述目标位置，不回滚或覆盖既有改动。

## Validation

- 使用引用搜索确认不存在 `UpdateUiState`、`AppUpdateManager`、`checkForUpdates`、`UpdateDialog`、电池优化入口及权限的残留引用。
- 检查 `FileHelper`、`ChatScreen` 的 APK 安装链路和 `REQUEST_INSTALL_PACKAGES` 仍保留。
- 使用 IDE 诊断检查修改后的 Kotlin 文件，并执行 `git diff --check` 检查空白和补丁格式。
- 按此前要求，本次默认不主动运行 Gradle 编译；如需要，可在实施后另行执行针对性构建。

## Risks

- **误删共享安装资源**：只删除更新专属字符串，保留 `error_allow_install_app` 等仍被聊天 APK 打开流程引用的资源。
- **设置区出现多余分割线**：删除条目时同步删除对应 `HigInsetDivider`，保持后台运行与重置应用之间只有一条分隔线。
- **接收状态影响其他卡片**：通过可选参数将新格式限定在 `FileBubble`，默认行为不变。
- **更新代码删除不完整**：按 UI、ViewModel、管理器、测试、清单和资源逐层清理，并以全局引用搜索兜底。
