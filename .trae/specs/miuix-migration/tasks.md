# Android UI 迁移至 Miuix - 实施计划

## Task 1: 升级依赖并迁移主题与入口
- **Status**: `completed`
- **Completion Evidence**:
  - Miuix 0.9.4、Compose BOM 2026.08.00 已接入；`LanDropTheme` 使用 `ThemeController(ColorSchemeMode.System)` 和默认 Miuix 样式。
  - `:app:compileDebugKotlin` 成功；AAR 元数据要求 compileSdk 37，已安装 Platform 37.0 并仅调整 compileSdk，targetSdk 保持 36。
- **Priority**: high
- **Depends On**: None
- **Description**:
  - Compose BOM 升至 `2026.08.00`，加入 `miuix-ui-android:0.9.4`，迁移期暂时保留 material3 以便分模块编译。
  - `LanDropTheme` 改为通过 `ThemeController(ColorSchemeMode.System)` 调用 `MiuixTheme`，采用默认明暗色板和文字样式；删除 M3 `ColorScheme`/`Typography` 配置。
  - 保留仍被非 M3 绘制代码使用的 `HigShapes`、`HigMotion`、字体族与颜色常量。
  - 迁移 `MainActivity` 的 `MaterialTheme`、`CircularProgressIndicator` 等入口组件，保持路由、权限、分享与服务逻辑不变。
- **Acceptance Criteria Addressed**: AC-1、AC-2、AC-3、AC-4
- **Test Requirements**:
  - `rule` TR-1.1: `:app:compileDebugKotlin` 成功，版本目录中 Miuix 坐标与 Compose Foundation 版本兼容。
  - `rule` TR-1.2: `LanDropTheme` 不再包含 `MaterialTheme` 或 M3 色板构造，入口由 `MiuixTheme` 包裹。
- **Notes**: 实际采用 0.9.4；直接 material3 依赖已在 Task 7 提前移除。

## Issue I-1: 修复文件弹窗 Overlay 层级与长内容滚动
- **Status**: `completed`
- **Priority**: high
- **Depends On**: Task 6
- **Discovered By**: Review R1
- **Description**:
  - `FileGroupDialog` 的独立平台 Dialog 与根 Scaffold Overlay 不属于同一窗口层级，内部菜单和删除确认可能被遮挡。
  - 通用确认框长正文缺少滚动。
- **Acceptance Criteria Addressed**: AC-3、AC-5
- **Test Requirements**:
  - `rule` TR-I-1.1: `FileGroupDialog` 不再使用独立平台 Dialog，改为 Miuix `OverlayDialog`；`:app:compileDebugKotlin` 成功。证据为源码与编译输出。
  - `rubric` TR-I-1.2: 文件网格、菜单和删除确认保留原有回调，长内容可滚动；scale 1-5；1 = 删除/转发回调丢失，3 = 层级修复但内容无法滚动，5 = 回调完整且弹窗与滚动容器合理；threshold >= 4；证据为 diff 和独立复审。
- **Completion Evidence**:
  - `FileGroupDialog` 已使用 `OverlayDialog`，文件格回调未变；`HigAlertDialog` 正文增加 `verticalScroll`。
  - `:app:compileDebugKotlin` 与 `:app:compileDebugUnitTestKotlin` 成功。

## Task 2: 迁移共享组件与底部导航
- **Status**: `completed`
- **Completion Evidence**:
  - `HigComponents`、`QqComponents`、`HigContextMenu`、`MainBottomBar` 已改用 Miuix 主题与组件；通用对话框改为 `OverlayDialog`，菜单改为 `OverlayListPopup`。
  - 多轮 `:app:compileDebugKotlin` 成功；回调与参数经独立审查核对，未发现核心回调丢失。
- **Priority**: high
- **Depends On**: Task 1
- **Description**:
  - 迁移 `ui/components/hig/HigComponents.kt`、`QqComponents.kt`、`HigContextMenu.kt`、`MainBottomBar.kt`。
  - 保留 `HigToolbar`、`HigIconButton`、设置行等对外函数名、参数和回调；内部 `Text`、`Icon`、`Surface`、`Switch`、`HorizontalDivider`、`DropdownMenu` 换成 Miuix 实现。
  - 底部导航可使用 Miuix `NavigationBar`/`NavigationItem`，保持现有 tab 选择与重复点击行为。
  - 正确处理状态栏/导航栏 inset、菜单弹出容器与点击区域。
- **Acceptance Criteria Addressed**: AC-2、AC-3、AC-5
- **Test Requirements**:
  - `rule` TR-2.1: 四个文件无 M3 import，`:app:compileDebugKotlin` 成功。
  - `rubric` TR-2.2: 共享组件参数与回调保持完整；scale 1-5；1 = 对外 API 或核心回调丢失，3 = 主要功能保留但少量参数被忽略，5 = 所有业务参数、回调、语义与测试标签均保留；threshold >= 4；证据为 diff 与调用点核对。

## Task 3: 迁移设置、首页与聊天设置
- **Status**: `completed`
- **Completion Evidence**:
  - 设置、首页、聊天设置已迁移至 Miuix；`compileDebugKotlin` 与 `compileDebugUnitTestKotlin` 成功，独立审查未发现设置回调或状态分支被删除。
- **Priority**: high
- **Depends On**: Task 2
- **Description**:
  - 迁移 `SettingsScreen.kt`、`SettingsSections.kt`、`SettingsDialogs.kt`、`HomeScreen.kt`、`ChatSettingsScreen.kt`。
  - 进度条、复选框、文本输入、对话框和 Scaffold 使用 Miuix；保留设置项的持久化、权限、清除数据、更新检查等回调。
- **Acceptance Criteria Addressed**: AC-2、AC-3、AC-5
- **Test Requirements**:
  - `rule` TR-3.1: 上述文件无 M3 import 且编译通过。
  - `rubric` TR-3.2: 设置项与对话框业务分支完整；scale 1-5；1 = 多项设置失效，3 = 主要设置可用但个别回调缺失，5 = 所有现有状态、确认/取消与持久化回调均保留；threshold >= 4；证据为逐文件 diff。

## Task 4: 迁移主要列表与引导页面
- **Status**: `completed`
- **Completion Evidence**:
  - 重要、最近文件、远程访问、引导和分享目标页已迁移；编译成功，页面路由与回调在 diff 审查中保留。
- **Priority**: medium
- **Depends On**: Task 2
- **Description**:
  - 迁移 `ImportantScreen.kt`、`RecentFilesScreen.kt`、`RemoteAccessScreen.kt`、`OnboardingScreen.kt`、`ShareTargetDialog.kt`。
  - 保留返回、分享、文件打开、远程访问开关、引导页步骤与权限回调；按 Miuix 默认组件度量修正必要的滚动和间距。
- **Acceptance Criteria Addressed**: AC-2、AC-3、AC-5
- **Test Requirements**:
  - `rule` TR-4.1: 上述文件无 M3 import 且编译通过。
  - `rubric` TR-4.2: 页面结构与回调完整，列表/滚动/inset 处理合理；scale 1-5；1 = 页面无法返回或核心列表不可见，3 = 主要内容可用但存在明显布局问题，5 = 所有操作与状态保留且静态布局合理；threshold >= 4；证据为 diff 与布局代码审查。

## Task 5: 迁移设备、文件选择与授权对话框
- **Status**: `completed`
- **Completion Evidence**:
  - 设备、授权、信任、应用选择、相册和图片预览已迁移；昵称输入使用 Miuix `TextField`，设备与配对对话框使用 `OverlayDialog`，编译通过。
- **Priority**: high
- **Depends On**: Task 2
- **Description**:
  - 迁移 `DeviceList.kt`、`AccessRequestDialog.kt`、`TrustPairingDialogs.kt`、`AppPickerDialog.kt`、`AlbumPicker.kt`、`ImagePreviewDialog.kt`。
  - `AlertDialog` 改为 Miuix Overlay/Dialog API，`OutlinedTextField` 改为 `TextField`，复选框、进度指示器与列表项改用 Miuix。
  - 保留信任/拒绝/记住选择、设备昵称输入、搜索、图片选择与预览等所有业务回调。
  - 对话框确保由 Miuix `Scaffold` 或文档要求的 overlay 容器承载。
- **Acceptance Criteria Addressed**: AC-2、AC-3、AC-5
- **Test Requirements**:
  - `rule` TR-5.1: 上述文件无 M3 import 且编译通过。
  - `rubric` TR-5.2: 对话框与选择器交互逻辑完整；scale 1-5；1 = 确认/拒绝等关键回调缺失，3 = 主要流程可用但输入或选择状态有缺陷，5 = 所有输入、选中、确认、取消、授权状态均保留且弹窗尺寸/滚动合理；threshold >= 4；证据为调用状态与 diff 审查。

## Task 6: 迁移聊天区域及其对话框
- **Status**: `completed`
- **Completion Evidence**:
  - 聊天页面、气泡、文件、输入、转发、删除和富文本组件已迁移；编译成功。
  - Review R1 发现的独立平台 Dialog 层级问题已修复：`FileGroupDialog` 改为 `OverlayDialog`，与内部菜单/删除确认共用根 Overlay 宿主。
- **Priority**: high
- **Depends On**: Task 2
- **Description**:
  - 迁移 `ChatScreen.kt`、`ChatBubbles.kt`、`ChatFileGroup.kt`、`ChatInputPanel.kt`、`ChatTransferStatus.kt`、`ChatActionMenu.kt`、`ChatForwardDialog.kt`、`DeleteMessageDialog.kt`、`RichHtmlBubble.kt`。
  - 检查并按需调整 `ChatPreviewDialogs.kt`、`ChatDisplayItems.kt` 等无直接 M3 import 的关联文件，避免主题 API 间接变化导致编译失败。
  - 保留消息发送、文件/图片/相册入口、引用、转发、删除、复制、传输状态、链接预览、富文本和列表定位逻辑。
  - 聊天气泡可继续使用 Foundation 绘制；其中文字、图标与颜色读取改为 Miuix 主题或既有语义常量。
- **Acceptance Criteria Addressed**: AC-2、AC-3、AC-5
- **Test Requirements**:
  - `rule` TR-6.1: 聊天模块无 M3 import 且编译通过。
  - `rubric` TR-6.2: 聊天核心操作与状态完整；scale 1-5；1 = 发送或文件操作失效，3 = 主要消息流程可用但长按菜单/转发/删除等分支有缺失，5 = 所有消息、传输、菜单、转发、删除和预览回调均保留，输入区与列表无明显约束冲突；threshold >= 4；证据为逐文件 diff 与回调清单。

## Task 7: 移除 material3 并执行完整验证
- **Status**: `completed`
- **Completion Evidence**:
  - `app/src` 搜索 `androidx.compose.material3`/`MaterialTheme` 为零，版本目录与 app 直接依赖已删除。`dependencyInsight` 显示运行时 material3 仅由 Miuix 的 window-size-class、Compose 工具等传递引入，无本项目直接声明。
  - `:app:assembleDebug` 最终成功，APK 更新于 2026-12-14 11:28:11，大小 25,616,982 字节；Review 修复后 `:app:compileDebugKotlin` 与 `:app:compileDebugUnitTestKotlin` 成功。
  - `:app:testDebugUnitTest` 实际执行 10 项，8 通过、2 失败；HEAD 基线工作树执行同一任务得到完全相同的 2 个失败，证明为既有 locale/AppStrings 初始化问题。
  - 最终独立 Review R2 结果为 pass，CP-U1=5/5、CP-U2=4/5，无新增 actionable finding。
- **Priority**: high
- **Depends On**: Task 1、Task 2、Task 3、Task 4、Task 5、Task 6
- **Description**:
  - 从 `app/build.gradle.kts`、`gradle/libs.versions.toml` 删除 material3 直接依赖与版本条目；清理无用 import、颜色槽位和失效主题代码。
  - 全仓搜索 `androidx.compose.material3`、`MaterialTheme`、M3 组件符号并清零。
  - 执行 Kotlin 编译、Debug 打包、Debug 单元测试与依赖检查；若 AAPT2 环境故障仍在，使用 `-Pandroid.enableAapt2Daemon=false` 或停止残留 AAPT2 daemon 等非项目代码手段重试，并如实记录。
  - 核对最终 diff 未改动网络、协议、数据库与业务状态逻辑。
- **Acceptance Criteria Addressed**: AC-1、AC-2、AC-3、AC-4、AC-5
- **Test Requirements**:
  - `rule` TR-7.1: `app/src` 无 `androidx.compose.material3`，Gradle 无直接 material3 声明；搜索与依赖报告作为证据。
  - `rule` TR-7.2: `:app:compileDebugKotlin`、`:app:compileDebugUnitTestKotlin`、`:app:assembleDebug` 成功；`:app:testDebugUnitTest` 通过或有与基线一致的环境失败证据。
  - `rubric` TR-7.3: 最终 diff 仅包含依赖、主题、UI 及必要的资源/构建适配；scale 1-5；1 = 含无关业务改写，3 = 有少量可疑改动但无业务影响证据，5 = 改动边界清晰且所有业务变化均可由组件迁移解释；threshold >= 4；证据为 git diff 统计与逐文件审查。
