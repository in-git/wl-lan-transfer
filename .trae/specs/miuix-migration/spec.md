# Android UI 迁移至 Miuix - 需求规格

## Overview
- **Summary**: 将 `android-google` 应用的 UI 组件与主题从 Material 3 迁移到 Miuix 0.9.4，最终移除 `androidx.compose.material3:material3` 依赖。
- **Purpose**: 使用 Miuix 组件体系替代 Material 3，不再追求还原现有 Apple HIG 视觉。
- **Target Users**: LanDrop Android 端用户及后续维护者。

## Goals
- 页面直接使用 Miuix 的 `Text`、`Icon`、`Surface`、`Scaffold`、`Button`、`TextField`、`Switch`、`Checkbox`、`OverlayDialog` 等组件与主题 API。
- 主题完全采用 Miuix 默认明暗色板和默认文字样式，删除不再需要的 HIG/Material 颜色与字体令牌。
- 保留现有 `HigToolbar`、`HigIconButton`、设置行等应用级布局封装，但其内部实现改为 Miuix，不保留 material3 适配层。
- 保持现有导航、数据、传输、设置与分享业务逻辑不变。
- 可编译、可打包、可通过现有单元测试。

## Non-Goals
- 不追求与旧界面像素级一致，不保留 Apple HIG 视觉规范。
- 不迁移到 `miuix-nav`，继续使用 Navigation Compose。
- 不更换现有 Material Icons 图标资源；`material-icons-core/extended` 可继续使用。
- 不新增业务功能，不调整传输协议、数据库结构或网络实现。
- 不引入需要 minSdk 33 的 `miuix-blur`，不使用实验性玻璃材质。
- 不做真机视觉验收；当前无已连接设备，且不得未经用户同意启动浏览器或模拟器相关自动化。

## Background & Context
- 项目为纯 Jetpack Compose，61 个 Kotlin 文件约 19,700 行。
- Material 3 import 134 处，分布于 32 个文件；`MaterialTheme.colorScheme` 实际使用 13 个槽位、341 处。
- 主要调用量：`Text` 154、`Icon` 68、`Surface` 31、`HorizontalDivider` 13、`IconButton` 7、`TextButton` 6、进度指示器 8、`Checkbox` 5、`Scaffold` 4、`AlertDialog` 3、`OutlinedTextField` 2、`DropdownMenu` 1、`Switch` 1。
- Miuix 稳定版选用 `top.yukonga.miuix.kmp:miuix-ui-android:0.9.4`；其 POM 依赖 Compose Foundation 1.12.0、Kotlin stdlib 2.4.20。
- 当前 `composeBom = 2024.09.00`；已核实 `2026.08.00` 对应 Compose UI/Foundation 1.12.0。
- 当前 Kotlin `2.4.21`、AGP `9.1.1`、Gradle `9.3.1`，基线 `:app:compileDebugKotlin` 成功；基线 `:app:testDebugUnitTest` 在 `:app:processDebugResources` 因 AAPT2 Daemon 启动失败而中断（`aapt2-9.1.1-14792394-windows`，提示检查 Windows Universal C Runtime），尚无测试结果，迁移后需区分该环境问题与代码问题。
- Miuix 0.9.4 提供 `MiuixTheme`、`ThemeController`、`Scaffold`、`Surface`、`Text`、`Icon`、`IconButton`、`Button`/`TextButton`、`TextField`、`Switch`、`Checkbox`、`Divider`、`Dropdown`、`ListPopup`、`OverlayDialog`、`OverlayBottomSheet`、`TopAppBar`、`NavigationBar` 等组件。
- 项目中存在大量直接使用硬编码 HIG 颜色或 `Hig*` 常量的绘制代码。这些不是 material3 依赖；除为适配 Miuix 语义色板所必需的调整外，不做无关清理。

## Functional Requirements
- **FR-1**: 应用入口由 `MiuixTheme` 包裹，并跟随系统明暗模式；不再调用 `MaterialTheme`。
- **FR-2**: 所有页面、对话框、底部弹层、菜单、设置项、聊天与设备列表均使用 Miuix 组件或纯 Compose Foundation 绘制。
- **FR-3**: `Hig*` 应用级封装保留原有对外参数和业务回调，内部不再引用 `androidx.compose.material3`。
- **FR-4**: 对话框、输入框、菜单、选择控件、进度指示器和 Scaffold 的显示与交互保持原有业务能力。
- **FR-5**: 页面路由、返回行为、Edge-to-edge、文件选择、权限申请、分享与服务启动逻辑不发生业务变化。
- **FR-6**: Gradle 版本目录与 app 依赖中不再声明或引入直接的 `androidx.compose.material3:material3`；Miuix 自身传递依赖除外。
- **FR-7**: 不使用已弃用或不存在的 API 绕过编译，不通过保留 material3 依赖来规避迁移。

## Non-Functional Requirements
- **NFR-1**: 所有 main 与 test 源码中均无 `androidx.compose.material3` import。
- **NFR-2**: `:app:compileDebugKotlin` 与 `:app:compileDebugUnitTestKotlin` 成功。
- **NFR-3**: `:app:testDebugUnitTest` 成功，或所有失败均证明为迁移前已存在且与本次改动无关。
- **NFR-4**: `:app:assembleDebug` 成功。
- **NFR-5**: 迁移按可编译的小批次推进，不改动无关网络层、数据层和协议代码。
- **NFR-6**: 代码不新增解释迁移过程的注释或文档；仅保留必要的行为说明。

## Constraints
- **Technical**: minSdk 24、targetSdk 36、compileSdk 37（Miuix 0.9.4 与 Compose 1.12 的 AAR 元数据要求；仅提高编译 SDK，不改 targetSdk）、Kotlin 2.4.21、JVM target 11；Windows PowerShell 5 环境使用系统 Gradle 9.3.1（仓库缺少 `gradlew.bat`）。
- **Business**: 不改变用户可见业务流程；视觉差异可接受。
- **Dependencies**: Miuix 0.9.4、Compose BOM 2026.08.00；Material Icons 与 Coil 继续使用。
- **Verification**: 无可用设备，无法执行安装、截图或触摸交互验证。

## Assumptions
- `miuix-ui` 已包含本次迁移所需的基础组件与 Overlay 容器，无需额外引入 `miuix-preference`、`miuix-nav` 或模糊模块。
- 保留应用级封装的函数签名可显著降低页面改动量；若某封装与 Miuix 交互模型无法兼容，可在调用点做最小调整，但不恢复 material3。
- 默认 Miuix 主题能满足明暗模式需求，旧 `Color.kt` 中仍被非 M3 绘制代码引用的颜色常量可暂时保留。

## Acceptance Criteria

### AC-1: Material 3 源码依赖清零
- **Type**: `rule`
- **Given**: 迁移完成后的 `app/src` 与 Gradle 配置。
- **When**: 搜索 `androidx.compose.material3` 及 `libs.androidx.compose.material3`，并检查依赖声明。
- **Then**: 无任何直接 import、依赖声明或 version catalog 条目；Miuix 自身传递依赖不计为违规。
- **Pass Condition**: 上述搜索均为空，且 `:app:dependencies --configuration debugRuntimeClasspath` 中不存在由本项目直接声明的 material3。
- **Evidence**: 搜索输出、版本目录、app/build.gradle.kts 与依赖报告。

### AC-2: Miuix 主题与组件落地
- **Type**: `rule`
- **Given**: 应用 UI 源码。
- **When**: 检查入口、主题文件及各 UI 模块。
- **Then**: 入口使用 `MiuixTheme` 和系统明暗模式；原 M3 组件调用均替换为 Miuix API 或纯 Foundation 实现，无 `MaterialTheme`、M3 `Scaffold`、M3 `AlertDialog` 等残留。
- **Pass Condition**: `MaterialTheme` 与全部 M3 符号搜索为零，且关键组件使用 `top.yukonga.miuix.kmp`。
- **Evidence**: 源码搜索结果与编译输出。

### AC-3: 业务结构与交互能力保持
- **Type**: `rubric`
- **Dimension**: 迁移前后业务能力完整性。
- **Scale**: 1-5
- **Anchors**: 1 = 多个页面路由或核心流程被删除/失效；3 = 主要页面可用，但存在若干回调丢失或交互退化；5 = 所有页面、回调、状态与业务分支均保留，仅组件外观和必要布局参数变化。
- **Pass Threshold**: >= 4
- **Evidence**: 逐文件 diff 审查、导航与回调核对、独立审查记录。

### AC-4: 构建与测试通过
- **Type**: `rule`
- **Given**: 完成依赖升级和 UI 迁移的工作区。
- **When**: 执行 Kotlin 编译、Debug 打包与 Debug 单元测试。
- **Then**: 编译与打包成功，单元测试无新增失败。
- **Pass Condition**: `:app:assembleDebug` 成功；`:app:testDebugUnitTest` 成功，或基线已存在的失败有前后对比证据。
- **Evidence**: Gradle 命令与退出码、测试报告。

### AC-5: 视觉与布局迁移质量
- **Type**: `rubric`
- **Dimension**: 无设备条件下的静态布局合理性。
- **Scale**: 1-5
- **Anchors**: 1 = 大量固定尺寸与 Miuix 默认内边距叠加导致明显裁剪/重叠；3 = 主要页面结构完整，但存在可预见的间距或对齐问题；5 = 关键列表、工具栏、输入区、对话框均正确处理 inset、滚动、单行/多行文本与容器约束，无明显静态布局缺陷。
- **Pass Threshold**: >= 4
- **Evidence**: 关键页面与自定义组件代码审查、独立审查记录；真机视觉效果列为未验证风险，不虚构通过结论。

## Open Questions
- 无。主题采用 Miuix 默认；保留应用级封装并内部迁移；视觉不要求还原。
