---
name: hmos-multidevice-screen-window-size
description: 鸿蒙多设备屏幕/窗口尺寸适配（按需加载）：响应式与自适应布局、断点系统、窗口监听、分栏/EasyGo、应用内分屏、多设备资源与布局异常修复。
license: MIT
metadata:
  version: 1.0.4-dsh.1
  upstream-commit: 9915127cd3ff1a39f9c940cb8a69ea090cafab0d
---

# 屏幕窗口尺寸适配（DSH 精简路由）

本技能随 `dsh-harmony` 以目录形式发布，`references/`、`assets/` 相对本目录解析。

## DSH 按需读取规则（优先于后文）

- **禁止一次性读取全部 `references/` 或 `assets/`**。按任务只取主场景的最少资源：通常读取 1 份主 reference；确需次场景或 API 细节时再补读 1 份。仍不足才继续追加，不要为了“完整”预读。
- `assets/*.ets` 仅在某份 reference 明确引用、且需要示例代码时读取；先 `grep` 定位（如组件属性/函数名），只读相关片段（建议 ≤120 行），不要整文件读完。
- **简单任务快路径**：如果只是新建空页面、静态单页，且没有提到断点/响应式/自适应/分栏/折叠屏/平板/2in1/窗口尺寸变化/EasyGo/分屏/布局异常，就不要走下方场景路由；用基础 ArkUI 布局实现并做 `harmony compile` 验证即可。不要启用分屏、EasyGo、折叠屏 hidumper 验证流程。
- 技能只要求按需读取；官方原文的“全量资源收集/强制读取全部”流程在 DSH 中由本规则替代。若读了文档，最后在 `resources_used` 中列出实际读过的文件。
- 先定目标 API：`harmony project` 读取工程 SDK/compileSdkVersion；仅对**高版本或不确定的接口**用 `harmony docs op=api symbol=<接口名>` 或目标 SDK `.d.ts` 的 `@since` 核对。不要对每个基础组件/API 都查询。
- 易错参数先查目标 SDK `.d.ts` 再写（避免编译返工）：`Flex` 的 `space` 是 `FlexSpaceOptions` 对象（`{ main: LengthMetrics, cross: LengthMetrics }`），不是裸 `LengthMetrics`；`WaterFlow` 的 `columnsGap/rowsGap` 参数是 `Length`（如数字/字符串），不是 `LengthMetrics`。其他单位/对象参数不确定时同样先查本地 SDK 声明，不要凭记忆猜类型。
- 验证：修改后先 `harmony compile`；需要真机行为时 `harmony run`；布局/截断问题再按需用 `harmony ui op=dump`、`assert` 或截图核对。不要无故跑全套真机/多设备流程。

## 场景路由（按需选主场景，通常只读一份）

| 场景 | 典型触发 | 参考文档 |
|---|---|---|
| SIZE-01 响应式布局 | 重复/分栏/挪移/缩进布局，断点驱动页面结构切换 | `references/responsive_layout.md` |
| SIZE-02 断点系统 | 横向/纵向/高宽比断点，系统断点 vs 自定义断点 | `references/breakpoint_system.md` |
| SIZE-03 窗口监听 | `windowSizeChange`、旋转/折叠/拖拽、监听失效 | `references/window_detection.md` |
| SIZE-04 自适应布局 | `layoutWeight`/`Blank`/`aspectRatio`/`displayPriority`/`FlexWrap`/`SpaceEvenly`/百分比/`List`/`Scroll` | `references/adaptive_layout.md` |
| SIZE-05 异常修复 | 截断/留白/溢出/压缩/错位/对齐/遮挡/GridRow 不降列/图片变形 | `references/bug-fix-cases.md` |
| SIZE-06 应用内分屏 | `startAbility` + `StartOptions`、比价/多窗口并行 | `references/split-screen.md` |
| SIZE-07 平行视界/分栏 | `EasyGo`/`easy_go.json`/导航分栏；优先系统 EasyGo | `references/easy-go.md` |
| SIZE-08 多设备资源 | 限定词目录、资源值差异化、分层参数 | `references/multi-device-resource.md` |
| 适配规格（按需） | 需要核对 HarmonyOS 多设备适配 SPEC 规范/约束 | `references/adaptation-specification.md` |

> 仅当确实进入折叠屏多形态验证（hidumper 模拟/分辨率阶梯）时，才读取 `../hmos-multidevice-scenario-entry/references/multi-device-verification.md`；不支持或不需要时跳过。

## 核心约束（实现时遵守）

- 先判断是组件级自适应还是页面级响应式，再选方案；优先复用统一断点，不引入冲突阈值。
- 结构切换优先用 `GridRow`/`GridCol` 等响应式容器，避免零散条件分支。
- 涉及窗口监听必须说明入口、状态同步和取消监听；涉及横向/特殊比例窗口必须说明宽度、纵向断点或高宽比的主判定条件。
- 未给出不同断点下的结构变化和内容取舍前，不宣称方案完整；`FIX` 先保单屏基线体验，再处理多屏问题。
- 图片拉伸优先修“容器约束+渲染模式”的根因，不靠拉伸系数；只修图片时不要限制整页主内容宽度制造大面积留白。
- 平行视界（EasyGo）需求优先 EasyGo 系统配置（SIZE-07），禁止用手写 `Navigation.mode(NavigationMode.Split)`/`SideBarContainer` 替代。
- 非 EasyGo 的 Navigation 单/双栏切换优先 `NavigationMode.Auto`（≤600vp Stack、>600vp Split）；只有自定义阈值、动态切换或不同断点 `navBarWidth` 才手写断点逻辑。
- 尽量只用本技能 resources 中记录的方案；需要其他 API 时先按上面的 API 核对规则确认目标版本可用，不要凭记忆猜接口。

## 输出（复杂任务才需要完整模板）

- 阶段标签：`REQ`（需求/断点边界）、`DEV`（断点状态/容器选型）、`FIX`（根因修复）、`VAL`（断点/尺寸变化证据）。
- 路由字段：`active_phases`、`primary_scene`、`resources_used`；复杂任务按阶段补充设备约束、结构变化、实现要点和验证方式。
- 简单空页面/静态单页：直接实现，给出一句验证结果即可，不必打印完整 REQ/DEV/FIX/VAL 字段表。
