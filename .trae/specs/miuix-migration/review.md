# Android UI 迁移至 Miuix - 独立审查

- [x] CP-R1: Material 3 源码与直接依赖清零
  - **Type**: `rule`
  - **Covers**: AC-1、AC-2、TR-7.1
  - **Evidence**: `app/src` 与 Gradle 直接声明搜索为零；`dependencyInsight` 确认运行时 material3 仅为 Miuix/Compose 工具的传递依赖。

- [x] CP-R2: 构建、打包与测试证据完整
  - **Type**: `rule`
  - **Covers**: AC-4、TR-1.1、TR-7.2
  - **Evidence**: 最终 `:app:assembleDebug` 成功；`:app:compileDebugKotlin` 与 `:app:compileDebugUnitTestKotlin` 成功；单元测试 8/10 通过，2 个失败与 HEAD 基线完全一致。

- [x] CP-U1: 业务回调与状态保持完整
  - **Type**: `rubric`
  - **Covers**: AC-3、TR-2.2、TR-3.2、TR-4.2、TR-5.2、TR-6.2、TR-7.3
  - **Scale**: 1-5
  - **Anchors**: 1 = 删除核心路由/回调；3 = 主要流程可用但有少量交互缺失；5 = 所有页面、回调、状态与业务分支均保留，仅有组件迁移所需变化。
  - **Pass Threshold**: >= 4
  - **Evidence**: R2 评分 5/5；独立 diff 审查未发现发送、信任、拒绝、转发、删除、设置或导航回调丢失。

- [x] CP-U2: 无设备条件下的静态布局与 Overlay 合理性
  - **Type**: `rubric`
  - **Covers**: AC-5、TR-2.1、TR-4.2、TR-5.2、TR-6.2
  - **Scale**: 1-5
  - **Anchors**: 1 = 明显无法显示/大量约束冲突；3 = 结构完整但存在可预见的弹窗定位、尺寸或间距缺陷；5 = Scaffold/inset、列表滚动、输入区、对话框与菜单均有合理容器和尺寸处理，无明显静态缺陷。
  - **Pass Threshold**: >= 4
  - **Evidence**: R2 评分 4/5；F1/F2 已修复，其余平台 Dialog 未发现同类确定层级冲突。无设备，真机视觉与触摸未验证。

## Review History

### Review R1
- **Result**: `fail`
- **Evidence**:
  - CP-R1：pass，源码与直接依赖无 material3。
  - CP-R2：blocked，主工程打包和编译通过，但 HEAD 基线对照尚未完成。
  - CP-U1：4/5，核心回调与状态分支保留，但 F1 影响特定文件弹窗交互。
  - CP-U2：3/5，F1 为确定的 Overlay 窗口层级缺陷，F2 为长内容滚动风险。
  - 基线补充：随后在 detached HEAD 工作树执行同一 `:app:testDebugUnitTest`，10 项中同样仅 `read string from context` 与 `rejectsNonHttpApkUrl` 失败；证明两项均为既有问题，与 Miuix 迁移无关。临时工作树已删除。
- **Findings**:
  - F1：`actionable`，高。`FileGroupDialog` 使用独立平台 Dialog，内部 `OverlayListPopup`/删除确认默认挂到 Activity 根 Scaffold，可能被原窗口遮挡。已改为统一 `OverlayDialog`。
  - F2：`advisory`，低。通用 `HigAlertDialog` 正文缺少滚动，小屏大字体下按钮可能被挤出。已为正文增加可滚动容器。

### Review R2
- **Result**: `pass`
- **Evidence**:
  - CP-R1：pass；CP-R2：pass。
  - CP-U1：5/5；F1 修复后文件回调经 `ChatScreen` 核对完整，无新增 actionable finding。
  - CP-U2：4/5；F1 已统一 Overlay 宿主，F2 正文可滚动且按钮保持可见。
  - 最终 `assembleDebug` 成功，APK 已于 2026-12-14 11:28:11 更新。
- **Gaps**: 无连接设备，未执行安装、截图、真实触摸与视觉验收；此项不作为已通过的真机结论。
