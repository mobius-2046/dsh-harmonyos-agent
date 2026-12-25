---
name: hmos-window-immersive
description: 鸿蒙窗口沉浸式接入（按需加载）：状态栏/导航条显隐、安全区避让（avoidArea）、内容延伸至系统栏/挖孔、系统栏样式与自由窗口标题栏，含方案选型与常见限制。
license: MIT
metadata:
  version: 1.0.0-dsh.1
  upstream-commit: 9915127cd3ff1a39f9c940cb8a69ea090cafab0d
---

# 窗口沉浸式效果接入（DSH 精简路由）

本技能覆盖 Stage 模型 + ArkTS（`@ohos.window` / `@kit.ArkUI`）的组件级与窗口级沉浸方案。`references/` 相对本目录解析。

## DSH 按需读取规则（优先于后文）

- **禁止一次性读取全部 references**。按任务只读主场景的 1 份 reference；确需某个接口/场景细节时再补读 1 份。不要为了完整性预读。
- **简单任务快路径**：只做空页面/静态页面且没有沉浸式/系统栏/安全区/挖孔/自由窗口/窗口尺寸变化需求时，不要加载本技能，直接按普通 ArkUI 页面实现；若已加载，按最小方案（默认安全区布局）完成，不遍历决策树或读取全部文档。
- 目标 API 版本：先用 `harmony project` 读取 compileSdkVersion；仅对不确定或高版本接口用 `harmony docs op=api symbol=<接口名>`（或 SDK `.d.ts` 的 `@since`）核对；不要对每个基础 API 都查询。
- 修改后先 `harmony compile`；需真机行为时 `harmony run`；涉及沉浸效果再按需 `harmony screenshot` 或 `harmony ui op=dump` 检查安全区/控件位置。简单改动无需全套真机流程。

## 三种方案（按需查看 reference）

| 方案 | 层级 | 核心属性/API | 特点 |
|---|---|---|---|
| A 组件页面沉浸 | 组件级 | `.ignoreLayoutSafeArea()` + `.height(LayoutPolicy.matchParent)` | 背景与内容均延伸，需手动避让 |
| B 安全区域拓展 | 组件级 | `.expandSafeArea([SafeAreaType], [SafeAreaEdge])` | 指定延伸区域/方向，内容留在安全区 |
| C 窗口沉浸式显示 | 窗口级 | `setWindowLayoutFullScreen(true)` | 全局页面沉浸，需手动避让 |

> 概念：沉浸式布局（`setWindowLayoutFullScreen`）≠ 隐藏系统栏；隐藏状态栏/导航条是独立操作 `setSpecificSystemBarEnabled`。

## 任务路由（通常只读一份）

| 场景 | 任务 | 参考文档 |
|---|---|---|
| IMM-01 | 原理、三种方案对比与选型 | `references/imm-01-immersive-strategies.md` |
| IMM-02 | 组件级沉浸（`expandSafeArea` / `ignoreLayoutSafeArea`） | `references/imm-02-component-immersive.md` |
| IMM-03 | 窗口级沉浸（`setWindowLayoutFullScreen` + 系统栏显隐 + 避让） | `references/imm-03-window-immersive.md` |
| IMM-04 | 安全区域避让（`avoidArea` 查询/监听/挖孔/三键导航） | `references/imm-04-avoid-area-handling.md` |
| IMM-05 | 实战场景（背景图/视频/滚动容器/底部页签/自由窗口标题栏） | `references/imm-05-practical-cases.md` |

选择提示：仅背景延伸→`expandSafeArea`；背景+内容延伸且仅单页→`ignoreLayoutSafeArea`+手动避让；全局所有页面→`setWindowLayoutFullScreen(true)`+避让；游戏/视频全屏隐藏系统栏→`setSpecificSystemBarEnabled`；自由窗口标题栏→`setWindowDecorVisible` 等单独适配。避让区按需：底部 `TYPE_NAVIGATION_INDICATOR`；顶部+底部 `TYPE_SYSTEM`+`TYPE_NAVIGATION_INDICATOR`；挖孔加 `TYPE_CUTOUT`（各方向随旋转变换）；三键导航加 `TYPE_FLOAT_NAVIGATION`（API 26+ 前置）；合并时各方向独立取较大值。

## 关键接口与版本（其余见 references）

- `setWindowLayoutFullScreen` API 9+（仅主窗口/应用子窗口、非所有形态生效，返回成功不代表布局已完成）；`setImmersiveModeEnabledState` API 12+。
- `setWindowSystemBarEnable` API 9+；`setSpecificSystemBarEnabled` API 11+（`status`/`navigationIndicator`，动画参数 API 12+；非全屏/自由窗不生效）。
- `getWindowAvoidArea` API 9+（快照；系统栏隐藏时返回 0）；`getWindowAvoidAreaIgnoringVisibility` API 22+（不支持键盘）。
- `on/off('avoidAreaChange')` API 9+（单位 px，需 `px2vp`）；`on/off('windowSizeChange')` API 7+。
- `setWindowSystemBarProperties` API 9+；`.expandSafeArea` API 10+；`.safeAreaPadding`、`.clipContent(ContentClipMode.SAFE_AREA)` API 12+；`.ignoreLayoutSafeArea()` API 20+；`isImmersiveLayout()` API 20+。
- 自由窗口：`setWindowDecorVisible`/`setWindowDecorHeight`/`getTitleButtonRect()` API 11+；`setDecorButtonStyle` API 14+；标题栏三键监听 `on/off('windowTitleButtonRectChange')` API 11+。`setFloatNavigationAvoidAreaEnabled` API 26.0.0+（仅 Stage 模型）。

## 关键约束（实现前核对）

1. `expandSafeArea`：组件须与安全区边界重合才生效；组件不能设固定宽高（百分比除外）；父容器是滚动容器时子组件无效，改对父容器设置或 `clipContent(ContentClipMode.SAFE_AREA)`；Video 扩展仅背景、内容区不扩展。
2. 避让区可能为 0：系统栏隐藏、自由多窗状态栏、全局悬浮窗未 `setSystemAvoidAreaEnabled(true)`。隐藏状态栏时用 API 22+ 的 `getWindowAvoidAreaIgnoringVisibility`。
3. `getWindowAvoidArea` 只是初始快照，不自动更新；尽量配合 `avoidAreaChange` 监听；监听 `on/off` 成对，建议在 `loadContent` 回调后注册、`onWindowStageDestroy` 注销；避免在组件生命周期操作。
4. `avoidArea` 单位是 px，用 `getUIContext().px2vp()` 转换；`avoidAreaChange` 可能在旋转/折叠/窗口模式变化时触发，但数据未变化、窗口未变或未使能时可能不回调。
5. 自由窗口标题栏不能用组件沉浸替代，需用窗口装饰接口；Stage 模型下 `setWindowDecor*`/`getTitleButtonRect` 必须在 `loadContent`/`setUIContent` 生效后调用。
6. 接口多为 Promise，捕获 `BusinessError`；常见错误码：401、801、1300002、1300003、1300004。
7. 三键导航与底部导航是不同模式：三键可能出现在左/右/顶部，旋转后需各方向独立合并避让；查询/监听 `TYPE_FLOAT_NAVIGATION` 前先调 `setFloatNavigationAvoidAreaEnabled(true)`（API 26.0.0+）。
8. Navigation/Tabs 已内置页签延伸，只需底部边界与导航区重合。
