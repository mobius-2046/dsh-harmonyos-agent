## 0.81.1 — 2026-12-29

- 兼容 DSH 0.4：`engines.dsh` 改为 `^0.4.0-rc.1`，允许 DSH 0.4.0-rc.1 及后续 0.4.x 加载。
- 适配 DSH 0.4 预设变化：移除已删除的 `@deepseek-ai/dsh-workflow-ptc`、`@deepseek-ai/dsh-tool-workflow` 两行与 `workflowEngine` 隔离配置。
- 自测同步版本范围断言，170 项全部通过。

## 0.81.0 — 2026-12-25

- 增量构建：`build` 新增模块依赖图与产物 mtime 传播（`lib/affected.js`），只重建受影响的 shared / HSP 模块；示例工程 23 个 shared 全量构建约 297s，单改 Settings 时 131s（重建 1 个、复用 22 个）；HAP 产物新鲜时跳过 `assembleHap`。
- 技能：接入官方 `hmos-window-immersive`、`hmos-multidevice-screen-window-size` 与多设备验证文档（MIT，固定上游提交，声明见 `THIRD_PARTY_NOTICES.md`），以目录技能注册并保留 references/assets 供按需读取。
- 技能提速：两个官方 SKILL.md 精简为按需路由（多设备 19,522→2,933 字符，沉浸式 9,602→3,944 字符）；收紧 `whenToUse` 与 `harmony-uiux` 路由，普通空页面不加载 hmos-* 技能；补充 `Flex.space` / `WaterFlow.columnsGap/rowsGap` 易错类型提示。
- 文档与自测：README 更新技能说明与发版记录；selftest 170 项，新增增量构建、目录技能、资源体积与路由自检。

## 0.80.14 — 2026-12-21

- 路由全部改走宿主准入：`engines.dsh` 收窄为 `>=0.3.0-rc.1 <0.4.0-0`，不再声明支持 0.2.1/0.2.2（这些宿主会忽略 `WebRoute.auth`，目录审核因此保留「未接入 DSH 路由准入」提示）。
- 删除无鉴权的 `GET /api2/harmony/__selfcheck` 调试路由；面板日志、设置、代码、组件树接口统一为 `auth: 'required'`，由宿主的 `webserver/authorize` 拦截。
- 自测新增回归：`engines.dsh` 不得放行 0.2.x，`index.js` 不得出现 `auth: 'anonymous'`。

## 0.80.13 — 2026-12-15

- 组件树读取失败时显示真实原因（如 `E000004：The communication channel is being established.`），并提示解锁手机、重新插拔 USB 或重新允许调试；`dumpLayout` 打印 `[Fail]` 时不再当成成功继续解析，改为重试 3 次后报错。
- 组件树提示区改为固定高度单行，点击后显示「已点击 X」不再把列表挤下去。
## 0.80.12 — 2026-12-15

- 组件树点击后的自动刷新不再先把列表清空成「读取中」再重画，旧树保留到新数据返回，消除点击时的整面板闪烁。
## 0.80.11 — 2026-12-15

- 修复所有 POST 路由被宿主 405 拒绝：`webServer` 的 `resource` 只放行 GET/HEAD（宿主在进入路由前就回 405），组件树点击、设置保存、日志清空都走的是 POST。改为按方法注册：GET/HEAD 仍走 `resource`，其余用 node `handler`；新增 `lib/httpadapter.js` 把 node 请求体转成路由工厂用的 Fetch `Request`，响应体和状态码原样写回（含 405、500 JSON 兜底）。
- 适配器自测：模拟 POST 流式请求体，路由拿到解析后的 JSON，状态码 200 正确写回；自测 167/167。
- 点击后树仍会在刷新时闪烁，本轮未改成静默刷新。
## 0.80.10 — 2026-12-15

- 修复「点按手机」无响应：`bounds` 实际是字符串 `[l,t][r,b]`，前端却按数组判断，直接 early-return，从未发出 POST。宿主节点新增数值 `boundsRect`，前端两种形状都解析，缺坐标时给出明确提示而不是静默。
- 组件树只保留主窗口（面积最大的窗口），不再把状态栏/导航栏窗口当作并列根节点；`visible=false` 的节点直接跳过。看到的树就是当前应用界面，不会多出系统栏节点。
- 多设备下拉框显示「机型 · 序列号后 4 位」（来自 `/api2/harmony/logs/devices?details=1`），两台同型号手机也能分清。
- 点击某行后无论成功失败都会在面板顶部给出结果，并自动刷新读取新界面。
- 真机验证：`GET /api2/harmony/tree` 200，只剩 38 个应用节点（此前 110 个混着状态栏窗口），`boundsRect` 正常；`POST /api2/harmony/tree/tap` 点击输入框后焦点落到该 `TextInput`（原地点按有效）。自测 166/166。
## 0.80.9 — 2026-12-15

- 组件树层级改用制表符画连接线（`├`/`└`/`│`），由宿主在 `buildUiTree` 的每个节点上给出 `guide`，前端等宽字体原样渲染；缩进一眼能看出父子关系。
- 可点行标记从「可点」改为「点按手机」，并在列表上方加一行说明：点击这一行会在手机上点按该控件——明确指的是应用界面，不是右栏本身。
- 类型徽标加上边框和更明显的底色（控件品牌色淡底、文本深灰、图片/媒体琥珀色），不再与页面底色混在一起。
- 多设备时列表顶部出现设备下拉框（来自本机 `hdc list targets`），切换即重新读取该设备的界面树。
- 自测 165/165，`GET /api2/harmony/tree` 本地实测 200，两台设备都在、110 个节点、`guide` 字段正常。
## 0.80.8 — 2026-12-14

- 组件树面板换了排版：层级用左侧参考线表示，类型做成彩色徽标（容器灰、控件品牌色、文本深灰、图片/媒体琥珀），文字标签省略号截断，可点的行末尾标「可点」；行高 26px、悬停高亮、等宽字体只用在类型上，正文用界面字体。
- 行尾不再堆 `"文字" #id *` 这类符号，改成「徽标 + 标签 + 可点」三段，扫一眼能分出容器和控件。
- 纯前端样式与渲染结构改动，数据与接口未变；自测 165/165。
## 0.80.7 — 2026-12-14

- 设备列表解析修正：`parseHdcTargets` 返回的是 id 数组本身，树路由却按 `{ devices }` 取值，拿到 `undefined`，于是两台手机都插着时页签仍报「没有已连接的设备」（`pickTreeDevice` 的 `undefined` 兜底掩盖了它）。
- 设备探测依次尝试当前首选、SDK、最新三个 hdc，任一个能列出设备就用；空列表时把「哪个 hdc、退出码、首行输出」一起回给页签，空态下方显示这行诊断，不再只给一句「没有设备」。
- 自测加回归：`parseHdcTargets` 必须返回数组、树路由不得再取 `.devices`；164/165 → 165/165。
## 0.80.6 — 2026-12-14

- 补上 0.80.4 漏声明的 `BASE_URL`：`lib/treeroutes.js` 与 `lib/coderoutes.js` 用了却没定义，树页签因此报 `ReferenceError: BASE_URL is not defined`（异常被新包装层转成 500+JSON 后才看见）；自测加「用到 BASE_URL 必须声明」。
- `pickTreeDevice` 对 `undefined`/非数组的设备列表给 `none`，不再在 `.includes` 上抛 `TypeError`（设备探测失败时会走到这里）。
- 自测 165/165；直接以相对 URL 调 `GET /api2/harmony/tree?bounds=0` 回 200。
## 0.80.5 — 2026-12-14

- 资源抛错不再变成无正文的 400：包装层捕获后回 500 + JSON { ok:false, error }，页签直接显示真实报错（第三次「400 无正文」就是因此看不清）。
- 新增无鉴权自检路由 GET /api2/harmony/__selfcheck：返回 { ok, url, method }，供本机 shell 判断「Host 半区是否挂上路由」以及「通道交来的 URL 是绝对还是相对」。
## 0.80.4 — 2026-12-14

- 找到 400 的真因：浏览器通道交给资源的是**相对 URL**（如 /api2/harmony/tree?bounds=0），
ew URL(request.url) 在相对地址上抛 ERR_INVALID_URL；按通道的语义，「资源抛错」对外就是**无正文的 400**。四个路由文件里 5 处 
ew URL(request.url) 全部改成 
ew URL(request.url, BASE_URL)。
- 自测新增回归：路由文件不得再出现裸 
ew URL(request.url)，且设置路由用相对 URL 调用必须回 200。165/165。
## 0.80.3 — 2026-12-14

- 数据路由从 /api/harmony/* 挪到 /api2/harmony/*：/api 是连接层（RPC）独占的前缀，挂在它下面的自定义路由在 DSH 0.3.0-rc.1 上先被 RPC 通道截走，答的是无正文的 400。dsh-hdc-bridge 用 /api2/ 也是这个原因。
- 客户端四个接口常量同步改前缀。
## 0.80.2 — 2026-12-14

- 面板的数据路由改挂到 webServer（浏览器 HTTP 通道）而不是 connection.fetch：在 DSH 0.3.0-rc.1 上后者只对自有形状的请求生效，我们的 GET 被回了裸 400。webServer.register({ kind: 'exact', resource }) 收的正是 (request) => Response，与路由工厂的返回值一致。
- 方法不匹配时回 405 + Allow；注册仍包在 webCtx.effect 里，插件重载会撤掉旧路由。
## 0.80.1 — 2026-12-14

- 修点击路由的请求体解析：Fetch 交给处理器的是流，`String(request.body)` 只会得到 `"[object ReadableStream]"`，于是每次点节点都回 400。改成 `await request.text()` 再解析。
- 页签的错误提示带上状态码与响应片段；400/404 时直接提示「Host 侧路由还没生效，重启一次 Harness」，不再只显示一个数字。

## 0.80.0 — 2026-12-14

- 新增右侧页签「组件树」：和 hilog 并排，打开即读当前设备的界面层级（`uitest dumpLayout` → `buildUiTree`），可刷新、可切「坐标」，点任意一行等于点该节点的中心（走 `uitest uiInput click`），点完自动重读一次。
- 新增 Host 路由 `GET /api/harmony/tree`（设备按「显式 → 上次使用 → 唯一一台」挑选，多台未指定时明确说「先指定一台」）与 `POST /api/harmony/tree/tap`；两条都带 `requestBody`，注册仍在 `ctx.effect` 里。
- 面板不再只靠模型：看一眼屏幕、点一下控件都能在页签里完成，省掉一轮工具调用。
- 自测加三条（查询串解析与钳制、设备挑选顺序、路由形状），164/164。

## 0.79.0 — 2026-12-11

- 新增 `ui op=tree`：把 uitest 的 `dumpLayout` 还原成缩进的组件树（`Column ├ Row └ Text "登录"`），补上 `op=dump` 丢掉的结构信息。默认最多 300 个节点、最深 40 层，`bounds: true` 时在每行末尾附坐标，返回 `data.nodes` 结构化数组与 `total`/`maxDepth`/`truncated`。
- 真机实测（B，`009181a30445c91d`）：当前应用 99 个节点、最深 21 层，可看出 `ContainerModal → Column → Stack → __Common__` 的层级；`op=dump` 只有扁平列表。
- 自测加三条：层级与连接符（├/└）、截断时 `total` 仍为真实值、`bounds` 默认不输出。

## 0.78.1 — 2026-12-11

- `reload` 不再走「产物比源码新就跳过构建」的快捷路径：那句话对 `run` 是对的，对 `reload` 是错的——用户调 `reload` 就是刚改完代码，跳过构建会“成功”却没编译任何东西。
- 修 `reload` 的结论首行仍写「harmony run 完成」的问题（按实际动作输出）。

## 0.78.0 — 2026-12-11

- 新动作 `reload`：与 `run` 共用“编译 → 装包 → 拉起 → 抓日志”的链路，只是把 hvigor 换成 `--hot-compile`（增量编译，跳过大部分装配）。示例工程对比：`assembleHap` 21.4s → `--hot-compile` 10.6s；没有设备时不再白等构建结果，直接报「编译成功，但没有已连接的设备，安装未执行」。
- `lib/tools.js` 的 `run` 分支改为 `case 'reload': case 'run':` 共用，返回的 `action` 不再硬写 `run`（自测断言）。
- 自测加三条：`build()` 会按 `fastCompile` 追加 `--hot-compile`、`reload` 与 `run` 共用链路、`action` 字段随调用变化。

## 0.77.1 — 2026-12-11

- 修 CI：`scripts/ship.mjs` 拒绝上传 Windows 保留名路径（`CON`/`PRN`/`AUX`/`NUL`/`COM1-9`/`LPT1-9`）。这类路径本地能进索引，但 `windows-latest` 上 `git checkout` 会报 `error: invalid path 'CON'` 并让 selftest 两个 Windows job 直接挂掉；0.77.0 的发布又把 `CON` 带回了 main。
- 自测加一条断言，保证这份保留名清单不会被无意删掉。

## 0.77.0 — 2026-12-11

- **设置页「智能默认」**：按当前机器推出工程目录（最近一个 `build-profile.json5`）、SDK 类型定义目录（DevEco 自带或环境变量）、hvigor 缓存策略（`~/.hvigor` 是否可写），点一下只填用户**没设置过**的项；已选过的值不动，数字类偏好不猜。
- **外部 hvigor 检测**：`build` 启动前扫 `java.exe`/`hvigorw` 进程，发现别的构建就先拒绝并报出 pid 与开始时间。此前 DevEco 在构建时，本工具会一直等 `.hvigor/outputs/build-logs/build.log` 到十分钟超时，日志看着像在工作、实际什么都没发生。
- 自测 156/156；`npm run check` 通过。

## 0.75.0 — 发布到 npm，改包名 `dsh-harmonyos-agent`

插件市场（dsh 的「发现」页）读的是 npm 上 `dsh-plugin-catalog` 的 format-1 索引，索引只列**有 npm 包**的条目，
没有 npm 包的插件在网站上能搜到、在市场的索引里会被跳过。想让市场搜到，只能真的发一个 npm 包（用户 2026-12-10 定的做法）。

- 包名 `@local/dsh-harmony` → `dsh-harmonyos-agent`（与仓库同名，npm 上未被占用），去掉 `"private": true`。
- `engines.dsh` 补上预发布分支（`>=0.2.2-rc.1`、`>=0.3.0-rc.1`），否则 0.2.2-rc.x 这类版本会被 semver 判为不满足。
- 同步改 `cordis.patch.yml` 的 `name:`、`index.js` 的 `SOURCE` 与三个 `definitionId`（旧名会找不到包）。
- 本机安装方式不变：`dsh plugin add file:<本目录>`；发布后可 `dsh plugin add dsh-harmonyos-agent`。
- 顺带修 profile 的 pnpm store 冲突：`~/.dsh/profiles/desktop/pnpm-workspace.yaml` 显式 `storeDir` 指向原有 store，
  否则 `remove_bundle`/`install_bundle` 会报 `ERR_PNPM_UNEXPECTED_STORE`（node_modules 由另一个 store 链接）。

## 0.76.0 — 2026-12-11

设置页 P1 的两项收口（第三项「面板落点」不做，理由见下）：

- 新增偏好 `logsAppOnly`（布尔，默认开）：给了 `bundleName` 时是否只留该应用 pid 的行。
  `logs` 与 `run` 的日志段都读它，显式参数仍然覆盖。
- 新增偏好 `panelLines`（100–2000，默认 800）：hilog 面板挂载的行数上限。
  客户端在启动时读一次 `/api/harmony/settings`，读不到就维持 800，不会因为设置接口慢而卡住首屏。
- 设置页日志组多两行（一个勾选框、一个数字框），中英文字典同步。
- 校验：布尔值接受 `true/false` 与 `on/off/1/0/yes/no`（手改文件写成字符串也认）；`panelLines` 超出范围返回行内错误，不落盘。
- 不做「面板默认落点（右栏/全屏）」：0.49.0 起面板是右侧栏的一个 tab，落点由 DSH 侧栏决定，
  插件只能决定内容，不能决定它停在哪；写一个不生效的开关比不写更糟。

## 0.75.1 — 2026-12-10

- 修正：包改名后 `client.js` 里客户端模块 `id` 仍是 `@local/dsh-harmony`，与 `package.json` 的
  `name: dsh-harmonyos-agent` 不一致，导致 Host 半正常加载、但 hilog 面板 / 代码面板 / 设备徽标
  在界面里全部消失（看起来像插件没装）。改为 `id: 'dsh-harmonyos-agent'`。

## 0.74.0 — ArkWeb 调试通道（`web` 动作）

自造工程 `samples/webview-demo` 把整条路走通之后才写进插件：

- 设备侧：`setWebDebuggingAccess(true)` → `/proc/net/unix` 出现 `@webview_devtools_remote_<pid>`；
  `hdc fport tcp:<port> localabstract:<socket>` 之后 `http://127.0.0.1:<port>/json/list` 能拿到页面目标。
- 新增 `lib/webview.js`：套接字解析、空闲端口挑选、CDP 会话（请求/响应 + 超时）、DOM 快照表达式、
  按文字/选择器定位、`Input.dispatchMouseEvent` 点击（CSS 像素，不猜 DPR）、只读表达式守卫。
- 新增 `harmony action=web`：`op=list/dump/find/click/eval`；plan 模式只放行 `list/dump/find`，
  `eval` 拒绝含 `fetch`/存储/cookie 等写入的表达式。
- 顺带修掉 `deploy hap=<绝对路径>` 在没有工程上下文时崩在 `inferTarget(undefined)` 的问题（`lib/tools.js`）。
- 真机实测（设备 B）：`dump` 12 个节点、`find` 命中 `保存` 中心 62,163、`click` 后 `state=idle → saved count=3`、
  `eval` 取回 `document.title`。
- 自测 152 项全过；README 动作表加 `web` 一行与「应用需要开远程调试」的说明。

## 0.73.3 — project 用工程根解析器

- 修：`project` 之前用 `workingDir` 取目录，会退回会话目录（在插件目录里就报「那里没有 build-profile.json5」）。
  改用与 build/sign 同一个 `projectRoot`：显式 `projectDir` > 设置页默认目录 > 会话目录，并向上找 `build-profile.json5`。
- 自测 148/148。

## 0.73.2 — project 参数修正

- 修：`project` 分支引用了不存在的 `params`（dispatch 里只有 `args`），真机调用报 `params is not defined`。
- `view` 统一成一个参数（`summary` / `raw` / `json`），不再重复声明；`project` 用 `view: "json"` 拿全量。
- 自测 148/148。

## 0.73.1 — 结果统一带 action

- 修：`project` 的结果缺 `action` 字段，被宿主按 `output.schema` 拒掉（报 `missing required property "value.action"`）。
  现在在 `execute` 这一层统一补上，不再靠十五个分支各自记得。
- 自测 148/148（新增「执行结果必须带 action」与 schema 边界断言）。

## 0.73.0 — 界面评审技能

- 新增技能 `harmony-uiux`：断点与栅格（320/600/840vp）、尺寸与字号下限、8vp 间距、对比度、40vp 触控热区、
  加载/空/错误三态、交互反馈，并给出用 `harmony ui op=dump` 的 bounds 换算 vp 做热区检查的做法。
- 数值都标了「经验值，以离线文档为准」，避免把经验当规范。
- 自测 147/147（新增一条「技能必须随包发布」的断言）。

## 0.72.0 — 工程模型

- 新增动作 `project`（`lib/projectmodel.js`）：一次读出工程的 bundleName、版本、产品与 API、模块清单
  （类型 / 页数 / ability / 权限 / 设备类型）、签名材料、依赖、产物与最新产物时间；`view: "json"` 返回全量结构。
- JSON5 用手写递归下降解析（`parseJson5Loose`），支持注释、尾逗号、单引号、无引号键与转义。上一版用正则给裸键补引号，
  会把 `"$media:app_icon_new"` 里的 `media` 也补上，导致 `app.json5` 解析失败——这条回归有测试盯着。
- 签名材料按 `signingConfigs[].material` 读取（也兼容平铺写法），修复了之前把「材料齐全」误报成「材料不全」。
- 摘要只列前 6 个模块与总页数（真实工程 28 个模块，全列会淹掉结论）。
- 自测 147/147。

## 0.71.0 — 2026-12-08

右侧栏两个标签在「更多」面板里有了图标，和宿主自带的标签同一套视觉：16px、1.5px 描边、线性。

- 「代码」用一张带 `</>` 的文件；「日志」（`hilog`）用文本块加时间轴圆点——不用终端样式，避免和「新建终端」混淆。
- better-sidebar 与宿主 `sidebarRightTabs` 两条注册路径都带 `icon`，哪个宿主接管都一致；显示名保持 `hilog` 不变。

安装：`dsh plugin add`（或 plugin_manager 装本目录），重启 Harness 后生效。

## 0.70.0 — 2026-12-08

`.ets` 文件在右侧栏也能有 ArkTS 配色：dsh-better-sidebar 自带的编辑器没有 ArkTS 语法，这类文件原来显示成纯文本。现在插件向它的文件查看器注册表登记了一个 `.ets` 查看器，复用代码面板的分词器。

- 新增文件查看器 `harmony-ets`（`exts: ['ets']`、`priority: 20`、`fetchStrategy: 'fsRead'`），标签名沿用「代码」；未装 dsh-better-sidebar 时不注册，不影响原有行为。
- 行渲染抽成 `renderCodeLines(lines, jumpLine)`，代码面板与文件查看器共用，跳转行仍有底色并自动滚到视口中央。
- 查看器是只读的。想保留可编辑，在 dsh-better-sidebar 的设置里关掉 `harmony-ets` 即可。
- 左侧「代码」入口去掉、代码页改为右侧标签（0.69.0 的内容，本次一并发布）。

安装：`dsh plugin add`（或 plugin_manager 装本目录），重启 Harness 后生效。

## 0.69.0 — 代码页挪到右侧标签，源码有了 ArkTS 配色

- 左侧栏的「代码」入口去掉：日志在右、代码在左，看同一个问题要在两处切。代码页改成和日志并列的右侧标签
  （`dsh-better-sidebar` 在就注册到它的标签栏，否则退回宿主 `sidebarRightTabs`，两条互斥）。主区面板保留，
  日志里点 `文件:行` 仍然直接跳过去。
- 公式：新增 `highlightArkTs(source)`（`client.js` 内、零依赖，约 100 行），按七类着色：关键字、字符串
  （含模板串与转义）、注释（`//` 与跨行 `/* */`，状态机跨行保持）、数字、装饰器、类型名（首字母大写）、运算符。
  行号用 CSS counter 画在左侧，跳转目标行整行加底色。深浅色各有一套配色（`prefers-color-scheme`）。
- 踩坑：块注释第一版没在行尾截断，`/*` 与后续内容被合成一个跨行 token，行号全乱；第二版又在 `/*` 处多推了一个
  token，`/*` 与正文分成两个注释 token。最终让状态机从 `/*` 本身开始消费，一行一个注释 token。
- 自测新增两条（分词器八类断言 + 入口迁移断言），140/140。

## 0.68.2 — 「用哪个 hdc」的选项改成一眼能懂

- 原来的 `auto（跟运行中的服务）` 要懂 hdc 服务模型才看得懂，下拉框还被裁成「auto（跟运行中…」。
- 四个选项改成：`自动（不打断 DevEco）` / `当前正在运行的` / `SDK 自带的` / `新版 DevEco 自带的`；说明改成「保持默认就好。换别的会用另一份 hdc，DevEco 的连接会断一下。」
- 下拉宽度 180 → 210px，避免长选项再被截断。

## 0.68.1 — 设置页最后一行不再被切掉

- 页面容器写死 `height:100%`，而宿主给设置区的可用高度比内容小，多出来的行被裁掉（「设备徽标刷新」只露出上半行）。
- 改成 `min-height:0; flex:1 1 auto; overflow-y:auto` 并加大底部留白，内容多时出现滚动条，而不是被裁。

## 0.68.0 — 设备徽标刷新频率可设

- 徽标关闭时一直按 60 秒轮询，插拔不频繁的机器上没必要；插拔频繁的又想更快看到。
- 设置页「日志」组新增「设备徽标刷新（秒）」（5–300，默认 60）；值由宿主随设备列表一起返回，客户端不再自己写死常量。
- 浮层打开时仍固定 5 秒（此刻正在看，要新鲜）；这项只影响关闭状态下的保活轮询。

## 0.67.0 — 失败时先给结论，日志进文件

- 之前安装/运行失败会把 40 行输出原样灌进对话，模型要先读一遍才说得出「哪一步、为什么」。
- 现在失败收尾多一段「失败要点」：阶段、产物、设备、首个错误（最多三条）、下一步动作；完整输出写到 `%TEMP%\dsh-harmony-failures\<时间>-<阶段>.md`，结论里给路径，需要细节时再读。
- 分类来自同一套 `attributeFailure`，所以「设备没连」和「编译报错」给出的下一步依然不同。

## 0.66.0 — `doctor` 也查插件自己

- 之前 `doctor` 只查外部工具链：设置文件写不进去、文档索引过期、版本和运行中的 Harness 对不上，用户没有任何地方能看出来。
- 新增三行：`偏好文件`（路径 + 已保存几项；没有但目录可写也算 ok）、`文档索引`（几篇 → 几行、建库时间；过期或未建时提示 `docs op=index`）、`插件版本`（版本 + `engines.dsh` 要求）。
- 每行单独 try/catch：一项读不出来只影响那一行，不会让整份体检消失。

## 0.65.0 — 设置页可选「用哪个 hdc」

- 背景：DevEco 26 与旧 611 并存时，两边自带的 hdc 版本不同（3.2.0f / 3.2.0d），换一个就会把对方正在用的服务顶掉，DevEco 提示「版本不一致，连接将被关闭」。
- 设置页「构建」组新增一行：auto（默认，跟运行中的服务）/ 运行中的服务 / SDK（DEVECO_SDK_HOME）/ 最新 DevEco。
- 实测三条路径都按设置生效：sdk → `D:\SDK\Openharmony-6.0\...\hdc.exe`（source=sdk）、newest → `DevEco Studio 26\...\hdc.exe`（source=devEco）、auto → 运行中的服务（source=server）。

## 0.64.1 — E000004 说清了，不再算「未归类失败」

- 设备刚插上或刚从休眠醒来时，hdc 会答 `[Fail][E000004]: The communication channel is being established.`，等待两三秒重试就好；之前它落在「未归类失败 —— 把上面第一段错误贴出来」，等于让模型去问用户。
- 现在归到「设备问题」，并给出具体动作：等 2–3 秒重试、连续出现就重插 USB 或换口，**不要** `hdc kill`（同一台机器上还有别的工具连着同一台设备）。

## 0.64.0 — 记住上次用的设备（跨重启）

- 之前「上次使用」只活在进程里，重启就丢；一旦插上第二台手机，默认目标会悄悄变回「列表第一台」。
- 现在写进 `~/.dsh/dsh-harmony-state.json`，重启后仍是上次那台；那台拔了也不会报错——`parseTargets` 只认当前在线里的它，否则回落到第一台。
- 设置文件（用户填的）与状态文件（agent 观察到的）分开，避免把运行状态混进设置页。

## 0.63.0 — 文档检索先建索引

- 新 action：`docs op=index` 把配置的离线文档解析进本地 SQLite（`~/.dsh/dsh-harmony-docs.db`）。实测 5,190 篇 → 479,082 行，4 秒，库 63 MB。
- `docs op=search` 看到索引（目录签名一致）就直接查库：同样的查询从「扫 5,190 个文件、1–10 秒」变成 12–220 毫秒。索引不存在或文档目录改过，仍走原来的逐文件扫描，并在结论里写明走的是哪条路。
- 索引只收正文行：跳过代码块、去掉标题的 `#`，命中按「标题优先、正文其次」排，每个文件最多两条，避免一篇长文档刷屏。
- 没有 `node:sqlite`（Node < 22.5）时索引不可用，检索自动退回扫描，不会报错。

## 0.62.0 — 日志标签接进 better-sidebar

- 装了 `dsh-better-sidebar` 的机器上，日志页多一个入口：它会出现在 better-sidebar 的
  标签栏里，和文件预览、终端并排。没装就还是原来的路径（宿主自带的右栏标签），
  不会两边各出一个「日志」。
- 两条路互斥执行，各自注册一次；失败只写一行 warn，不影响面板本身。

## 0.61.2 — 设置页的文案与按钮

- 保存从「一大块按钮」改成右上角一个 √ 图标：没改动时置灰，保存时转圈，成功后原地显示
  「已保存」，一动输入就消失——不用再猜自己刚才是保存了还是没保存。
- 六行说明重写成「该填什么」，不再解释内部机制（原来写的是「不带 projectDir 的调用
  都从这里开始找 build-profile.json5」这种只有作者看得懂的话）；行高收紧，对照组标题。
- 页首那句也从「这里只存…默认值」压成一行：这些只是默认值，调用里写明的参数优先。

## 0.61.1 — 补回被 schema 拦住的四个 docs 操作

- `docs` 的 `search / read / api / config` 从 0.20 起就实现了，但 `op` 的 schema 枚举里
  只有 `locate / compat`。单测直接调实现，所以一直没暴露；真宿主按 schema 校验，
  调用会被直接拒掉。现在四个都补进枚举，并加了一条「分支里处理的 op 必须都在枚举里」
  的回归测试——这正是 0.58.1 踩过的同一个坑。

## 0.61.0 — 设置页（客户端）

- 设置里多了一行「HarmonyOS」：三组默认值（工程 / 构建 / 日志）+ 页脚四项
  （版本、更新日志、源码库、提交问题）。改完点保存，下一次调用就按它走。
- 页面上没有任何密码输入：签名是工程配置的事，0.33.0 删掉的凭据库不会以
  「设置项」的名义回来。
- 每行都写清「它只是默认值」——调用里显式写的参数永远优先，避免「保存了一次，
  之后某次构建莫名其妙换了行为」。

## 0.60.0 — 设置页的 Host 半边

- 新增 `~/.dsh/dsh-harmony.json` 里的用户偏好：默认工程目录、hvigor 缓存策略
  （auto/shared/isolated）、构建超时分钟数、日志默认窗口与默认视图。
  优先级永远是「本次调用显式给的值 > 设置页保存的值 > 内置默认」——设置只补空缺，
  不会覆盖你在某一次调用里写下的参数。
- 新增两条路由：`GET /api/harmony/settings` 与 `POST /api/harmony/settings`。
  只回版本号、仓库地址、设置项与它们在磁盘上的位置；**没有任何密码类字段**
  （0.33.0 已删掉签名凭据库，这里也不重新引入）。
- `doctor` 的「工程」行会带上当前偏好摘要，设置读错时能第一眼看到。

## 0.53.0

- `run` 在产物比源码新时跳过构建，直接装机+拉起+抓日志（结论写「编译：跳过（… 比源码新）」；
  要强制重建加 `clean: true`）。改完 .ets 想再看一眼界面，不用再等那 76 秒。
- shared 产物按依赖顺序安装（读每个模块 module.json5 的 dependencies 做拓扑排序）：
  以前顺序不对，每个 HSP 都要先失败一次，23 个模块白等约 4 分钟。
- 设备在安装途中掉线（`E001005 Device not found or connected`）立刻停止预装，
  不再把「线松了」报成 23 个模块各自失败。
- 设备上残留旧版本导致 `9568284 install version not compatible` 时，自动卸掉同一个包
  再装一次，而不是把 23 个 HSP 全标成失败。

## 0.52.0

- 签名材料指向别人目录时会点名说清：工程从另一个 Windows 账号/机器拷来时，
  `build-profile.json5` 里的 `C:/Users/<别人>/...` 路径会留着、文件却不在，
  以前只在 `SignHap` 报一句 `[00303107] Configuration Error`。现在 `sign` 与 `doctor`
  都会直接写「签名材料指向用户 mym 的目录（当前 wuwei）」，并给出「去 DevEco 的
  Project Structure → Signing Configs 重新勾一次自动签名」这一条修法。

## 0.51.0

- `hsp: true` 不再无条件全量重建：先比对每个 shared 模块的产物与源码 mtime，
  全部产物都比源码新就跳过 `assembleHsp`（23 个模块的工程省下约 4 分钟），
  结论里写「shared 产物：已是最新（N 个模块…跳过 assembleHsp）」。要强制重建加 `clean: true`。
  有模块缺产物或有源码更新时，行为与之前一致。

## 0.50.0

- `ui op=assert` 支持 `waitMs`：点完按钮、界面还没画完就断言会读到上一屏，现在可以给一个期限，
  它每 400 ms 重读一次，命中就立刻返回（`等了 6.4s、读取 4 次` 这类信息会写在结论里）。
  不给 `waitMs` 仍然只读一次，行为不变。

## 0.49.0

- hilog 面板多了一个「右侧栏」形态：把日志作为右侧栏的一个标签打开，中间留给对话，不用再整屏切走。
  全屏入口（侧栏的 hilog 图标）保留，两边是同一个面板。
- 顺带补上验证：两台真机、每台不同期望的 `ui op=assert matrix` 实测 2/2 通过（故意让一台期望落空时
  如实给出 1/2 与该台的「实际 0，期望 1」）。

## 0.48.0

- hdc 现在**优先复用正在运行的那个 hdc 服务自带的二进制**。DevEco Studio 26 换了自己的 hdc，并会关掉版本不一致的
  服务重启它；本工具以前按 `DEVECO_SDK_HOME` 找一个旧版 hdc 来调用，两边就会轮流关掉对方的服务，
  用户看到的是「当前正在使用的 hdc 版本与 DevEco Studio 自带的版本不一致，hdc 进程将被关闭」。
  现在的顺序是：运行中的服务 → SDK → 最新 DevEco → PATH。
- `doctor` 新增「hdc 二进制」一行：运行中的 hdc 与工具要调用的是不是同一个文件，一眼可见。

## 0.47.0

- hilog 面板：快照对比现在可以**先过滤再比**。级别（全部 / 仅错误 / 错误+警告）与关键字对两份快照同时生效，
  结果上方写明「过滤后：底 N 行 / 目标 M 行」。动机：抓两分钟日志，差异往往被系统噪声淹没，
  真正想看的是「错误变了没有」。
- 快照上限 6 → 12，并加 1.5 MB 的字节预算（localStorage 每源约 5 MB，还被别的键共用）。
  超出预算时丢最旧的，单个超大快照仍保留——静默丢掉一份日志比留下它更糟。
- 注意：这是客户端改动，**要重启 Harness 才看得到**；本轮没有真机/视觉验证（设备当时未连接）。
## 0.46.0

- `ui op=assert` 支持按设备写不同期望：`matrix="id=登录;id=设置"`。每台只看自己那句，
  结果仍是一张表（`N/M 台符合预期` + 每台一行，失败行给出「实际 X，期望 Y」）。
  动机：两台手机验证同一用例时，它们往往停在**不同**界面，一条统一的期望只能表达「都一样」。
- 修 `uitest dumpLayout` 的偶发空树：它有时退出码 0 却写出空/半截 JSON（多见于窗口切换瞬间），
  于是 `dump` 会说「0 个可见节点」、`assert` 会误判失败。现在空树时 250 ms 后重试一次，
  两次都空才按「0 个节点」如实回答。
  实测：修前连续 3 次 dump 是 0 / 11 / 32 个节点，修后连续 4 次是 28 / 28 / 30 / 28。
## 0.45.2

- 文档：`run` 的「缺 shared 产物自动补建」已在真机上验收，README 与 design-notes 记下这次的做法与代价。
  验证方法：把 `ArsenalModel-default-signed.hsp` 移到 `%TEMP%` → `harmony run device=…` →
  summary 出现「已修：缺 shared 产物（ArsenalModel），自动补建成功」，编译 83 s + assembleHsp 约 4 分钟，
  装包启动成功，产物回到 23 个。
## 0.45.1

- 修 0.42.0 引入的真机崩溃：`run` 的自动补建在真机上直接抛 `Cannot read properties of undefined`。
  原因是两个内部函数的返回形状不一致 —— `declaredSharedModules()` 给的是**模块名数组**，`sharedPackages()` 给的是**路径数组**，
  而 `missingSharedModules()` 两个都按对象读（`.name` / `.file`）。现在两种形状都接受，并补了一条用真实形状的回归测试。
  教训：单元测试用的假数据形状一旦和真实函数不一致，就会把真机上的崩溃藏过去。
## 0.45.0

- `docs op=api` 现在接受模块名（`@ohos.notificationManager`、`@kit.NotificationKit`）。此前只按「声明」找，  
  问「这个模块从哪个 API 版本开始有」时答的是「没找到」。规则：`@ohos.x` 由自己的文件头回答；  
  `@kit.X` 自己没有版本，取它转出的模块里最高的那个，并列出成员与各自版本。kit 文件在 `<ets>/kits`，  
  不在 `<ets>/api`（这也是第一版为什么仍答「没找到」）。
## 0.44.0

- 离线文档：`docs op=search` 的路径变成**相对配置根**（`zh-cn/application-dev/...`），可以直接粘进 `op=read`；
  以前给的是截断后的绝对路径，粘回去要自己补前缀。
- `docs op=locate` 新增：给一个文件名子串，返回配置目录下所有匹配的文档（按路径排序），用于「这个接口在哪个 md 里」的入口查找。
- 两个 op 都只读：不写配置、不动工程，plan 模式下可用。
## 0.44.0

- `docs op=search` 的命中路径改成**相对配置根**（如 `reference/apis-notification-kit/js-apis-notificationManager.md`），
  可以直接粘进 `op=read`；`op=read` 同时接受绝对与相对路径。此前给的是绝对路径，换台机器或挪目录就失效。
- 新增 `docs op=locate`：按文件名找页（`locate query=notificationManager` → 2 个页面），这是「这个接口在哪篇文档」的第一步，
  比全文搜索快一个数量级（只比文件名，不读内容）。
## 0.43.0

- `docs op=api` 与 `op=compat` 现在认 `.d.ets` 声明：ArkUI 高级组件（`@ohos.arkui.advanced.*`）在 SDK 里是 `.d.ets` 不是 `.d.ts`，
  之前一律答「SDK 里没有」。真实工程里查不到版本的导入从 3 个降到 2 个，剩下两个（`@kit.CoreSpeechKit`、`@ohos.smartcom.audiosynthesis`）
  确实不在本机 SDK 里。
- 新增 GitHub Actions `selftest`：纯逻辑测试在 ubuntu/windows × node 20/22 上跑，不需要 DevEco、设备或网络。
## 0.42.0

- `run` 会在装机前对一次「声明了但没产物」的 shared 模块：把 `build-profile.json5` 里 `type: shared` 的模块与磁盘上的
  `*-signed.hsp` 对比，缺的自动跑一次 `hsp: true` 构建再装，而不是把 `dependent module does not exist` 原样丢回来。
  只在真缺产物时发生（不是每次都跑），结果写进 summary 的「已修：」和 `data.repairs`；`matrix` 与多设备两条路径都覆盖。
- 无设备时不会触发这次补建：设备检查在补建之前，避免为了一个装不上去的包多花四分钟。
## 0.41.0

- 新增 `docs op=compat`：读 `build-profile.json5` 的 `compileSdkVersion`，把工程里 `@ohos.*` / `@kit.*` 导入逐个对 SDK 的
  `.d.ts` 取 `@since`，列出超过目标 API 的导入（文件:行）。`@kit.*` 按它转出的模块取最高版本；查不到的单独列出。
- 未接设备也能跑：读盘 + 语法分析，不碰 hdc/hvigor。真实工程实测 1500 个源文件 / 726 处导入，1 秒内出结果。
## 0.40.1

- 修：工具级 `export const inject` 没声明 `planMode` / `workingDirectory` 时，Cordis 取服务会直接抛错，
  真实宿主上表现为第一次调用 `harmony` 就报 `cannot get property "planMode" without inject`。
  现在通过 `serviceOf()` 安全取用，取不到就当作「没有 plan 模式」。
## 0.40.0

- `doctor` 多一行「hdc 服务」：PID、已运行时长、线程、句柄、虚拟内存、CPU 空转；超阈值时给原因。
- `doctor fix=true` 在这行不健康时 `hdc kill` 回收，并在回复里写明「DevEco 的连接会闪断约 2 秒」。
- 设备徽标不再每轮都取机型/电量：只有浮层展开时才取，且 15 秒内复用；关闭时只取 id 列表。
- `/api/harmony/logs/devices` 增加 `?details=1` 与 15 秒服务端缓存（此前每次轮询都跑一次 shell 探测）。
- 阈值依据实测写死并注释：新起的服务 136 线程 / 5.2 GB 属基线，真正的信号是持续 CPU 与增长。
## 0.39.1

- 缓存策略改成「默认共用」：`isolateHome` 不传时直接用 `~/.hvigor`，让 DevEco Studio 暖着的缓存能复用；只有 `~/.hvigor` 真的不可写（沙箱/只读 profile）才退回隔离目录。
- 判断依据从「IDE 是否在跑」换成「目录是否可写」——共用只是在并发写时偶尔多一次重建，而隔离每次都要冷启动，实测同一工程 70–77 秒 vs 87 秒。
- 探测用真实写入（`~/.hvigor` 下建一个探针文件再删）而不是 `access()`，因为 Windows 目录 ACL 可能报告可写却拒绝创建文件。
- `data.isolation` 现在是 `{isolated, reason}`；构建结果那行改成「hvigor 缓存：共用/隔离（原因）」。自测 89/89。
## 0.39.0

- 构建缓存策略改成「看情况」：以前默认隔离 hvigor home（`HVIGOR_USER_HOME` 指到临时目录），好处是不碰你真实的 `~/.hvigor`，代价是 DevEco Studio 刚暖好的 `project_caches` 用不上——同一个 23 个模块的工程，隔离时 87 秒、共用时 70 秒，冷启动还要多付 40 秒。
- 现在默认 `isolateHome: auto`：`tasklist` 查到 `devecostudio64.exe` 在跑就隔离（避免两边为同一份 `.hvigor` 打架），没在跑就共用（更快）。显式传 `isolateHome: true/false` 仍然优先。
- 构建结果的 summary 多一行「hvigor 缓存：隔离/共用 ~/.hvigor（原因）」，`data.isolation` 带 `{isolated, reason, devEcoProcesses}`——两次同样的构建差 40 秒时，这一行就是解释。
- 实测：`build module=entry` 73 秒，输出「隔离（检测到 DevEco Studio 在运行（8 个进程）…）」。自测 89/89。
## 0.38.0

- 新增只读代码面板（左侧栏第二个图标）：`/api/harmony/code` 提供 `op=tree|file|find`，宿主侧 `lib/codewatch.js` 负责遍历、读文件（默认 200 KB 上限、只认源码与文本扩展名）、按名字搜声明；`lib/coderoutes.js` 只接受「看起来像 HarmonyOS 工程」的根目录，并拒绝越界路径。
- 面板填一次工程目录记在浏览器本地；读不了二进制、跳过 `node_modules`/`build`/`.hvigor`；文件超过 3000 项时明确说「只列了前 3000 项」。
- 真机/本机实测：`xcommander_7885` 遍历 3000 项（截断提示正确）、读 `EntryAbility.ets`、`find EntryAbility` 命中 `class EntryAbility` at line 112、`../../etc/passwd` 被拒、`C:/Windows` 报「不像 HarmonyOS 工程」。
- 自测 87/87（新增 6 项：越界拒绝、遍历跳过依赖目录、读取上限与二进制拒绝、符号搜索、路由三态与根校验、客户端注册与宿主挂载）。

## 0.37.0

- 新增 `trace` 动作：跑 `hitrace -t <seconds> -b 8192 -o <file> <categories>`，把文件拉回 `%TEMP%/dsh-harmony-trace/`，再用 `lib/trace.js` 解析文本 trace，输出「N 条事件 · 时长 · CPU 数 · 缓冲区是否写满」+ 事件类型排行 + 进程排行。
- `hitrace` 的 1103（`OpenRecording failed`）会先自动 `--stop_bgsrv/--start_bgsrv` 重试一次；仍失败则原样转述并指出真正原因（DevEco Profiler 占用 / 需要重启设备），不吞掉。
- 真机实测：重启设备后 2 秒抓到 33 194 条事件（64% `sched_switch`、32% `sched_wakeup`），8 个 CPU；原始文件可交 perfetto。
- 自测 81/81（新增解析、排行、缓冲区满标记、1103 识别与 perfetto 交代四项）。

## 0.36.0

- 新增 `db` 动作：`op=list` 列出应用沙箱里的 SQLite（默认按 `/data/app/el2/*/database/<bundle>/.../*.db` 找），`op=query` 把指定的库（连同 `-wal`/`-shm`）拉到临时目录，用 `node:sqlite` 只读打开再跑一条语句。
- 只读是强制的：`checkReadOnlySql` 只放行 SELECT / WITH / PRAGMA / EXPLAIN，写操作关键字（包括子查询里的）一律拒绝；结果按列对齐输出，宽字段裁到 60 字符，最多 50 行并标注「只显示前 50 行」。
- 真机实测（root 设备）：列出一个应用的 10 个库、查 `sqlite_master` 表名、`select count(*)`、`delete` 被拒；`自测` 78/78。

## 0.35.0

- `file` 多了三个只读动作：`op=ls` 列目录（目录在前、带大小与修改时间、名字含空格也不串列）、`op=cat` 读文本文件开头（默认最多 64 KB，用 `seconds` 改）、`op=du` 算目录占用。三个都不需要把文件拉回本机，也不会在 plan 模式下被拦。
- 路径不存在时把 `ls`/`head` 自己的报错原样带出来，不再显示「是空的」——这是真机发现的：退出码是 0，但输出里写着 `No such file or directory`。

## 0.34.0 — 日志先给结论，再给原文

真机上 5 秒的 hilog 动辄两百行，其中绝大多数是同一个心跳或同一条重试。原来的 `logs` 把行原样灌进对话，模型要花很多 token 才回答出"有没有错"。

- `logs` 默认返回摘要：`日志摘要：55 条记录 · 20:14:00 → 20:14:07 · 2 个进程`，一行级别计数，按次数排的错误列表，出现最多的重复行（`×13`），续行不单独计数（已归属上一条记录）。
- `view: "raw"` 保留原来的原样返回；多设备时每台各给一份摘要。
- 十几行以内答完，需要精确文本时再取原文。

## 0.33.0 — 不存密码了

`hvigorw assembleHap` 本来就会用 `build-profile.json5` 里那份（DevEco 本地加密的）配置签出 `*-signed.hap`；插件再去收集一次明文密码，只是多一个会被泄露的地方。这一版把它整个删掉：

- `sign` 只留三个动作：`report`（材料/证书/引用，plan 模式可用）、`verify`（`hap-sign-tool verify-app` 验已签的包）、`rebuild`（让 hvigor 重新构建并签名）。
- 删除：DSH 设置页的「HarmonyOS 签名」卡片、`/api/harmony/sign` 两条路由、`signCredentials()`、`DSH_HARMONY_KEYSTORE_PASSWORD` / `DSH_HARMONY_KEY_PASSWORD`、`signApp()` 里那次命令行传密码。
- 全仓不再出现任何"让用户把密码交给插件"的路径：`sign` 遇到未签名的包只会说"先 build，或者去 DevEco 配一次签名"。

## 0.32.2 — 升级到 DSH 0.2.2 后路由又挂上了

从 0.2.2-rc.3 起，`connection.fetch.register()` 必须在 `ctx.effect()` 里调用才会进 `/api` 路由表；裸调用不报错，只是路由不存在，浏览器拿到框架的纯文本 404。表现是 hilog 面板和页脚设备浮层一起失效，浮层上只剩一句 `"not found" is not valid JSON`。

- 注册改成和官方插件相同的形态：`get('connection')` 取服务、`register` 绑定到服务、每条路由包进 `effect`，失败写日志而不是静默；
- 补上 `GET /api/harmony/sign` 漏掉的 `requestBody`（同一批里缺字段的那条会连累后面的注册）；
- 设备浮层先判 `response.ok` 再解析，非 JSON 时显示「设备接口不可用（HTTP 404）」而不是解析报错。

## 0.32.1 — 缺 SDK 位置时说清楚要建哪个文件

新工程第一次构建会在 1 秒内停在 `00303208`，报错里写的是 `local.properties`——而那个文件通常还不存在。现在：

- `build` 的提示直接给出要建的路径与内容：`sdk.dir=<SDK 根目录>`；
- `doctor` 多一行 `local.properties`：缺了就是 ✗ 并给出可抄的整行，存在但路径不对也是 ✗；
- 同一行区分两种合法来源：这个文件，或 `OHOS_BASE_SDK_HOME`。`DEVECO_SDK_HOME` 不算——hvigor 不读它，之前把它当成兜底会误导。

## 0.32.0 — 签名可以真签了

`sign` 原来只会读 `build-profile.json5` 报告材料齐不齐，现在多了两个动作：

| 用法 | 做什么 |
| --- | --- |
| `sign` | 报告材料、证书有效期、products 引用（只读，plan 模式可用） |
| `sign op=sign` | 用 `hap-sign-tool sign-app` 真签一份 HAP，签完自动跑 `verify-app` |
| `sign op=verify` | 只验签，用 `-signed.hap` 而不是未签名的那份 |

密码在 DSH 设置页的「HarmonyOS 签名」里填一次，只存本机配置文件、不回显示、不进对话；也可用环境变量 `DSH_HARMONY_KEYSTORE_PASSWORD` / `DSH_HARMONY_KEY_PASSWORD` 临时覆盖。

已知限制：这版 `hap-sign-tool` 的 `sign-app` 不接受 `-pwdInputMode`（报 11011005），密码只能走命令行参数——和 DevEco 自己的做法一样；我们对所有返回行与命令行输出做了掩码。

## 0.31.2 — 2026-11-15

**修：给 `deploy` / `run` 传 `D:/...` 形式的路径会装不上。** `hdc` 把带盘符的正斜杠路径当成相对路径，报 `no such file` 时还把拼接后的绝对路径写在同一行，容易被读成「文件真的不存在」。现在带盘符的路径统一换成反斜杠再交给 `hdc`；`D:/x/y.hap` 与 `D:\\x\\y.hap` 行为一致。

## 0.54.0 — 2026-11-30

- **断点续装**：23 个 shared 包共 1.5 GB，USB 中途掉线时以前每次都从头再来。现在按
  `<device>.json` 记住这台设备已经装上的模块，重跑只发剩下的；装完清空。
- **掉线判定补到 entry 重试**：之前只在 HSP 安装步骤识别 `E001005`，entry 重试时掉线仍会
  继续跑完 8 轮；现在任意一步报设备消失就停，并提示「插好后重跑会从剩下的继续」。
- `lib/staging.js`：`loadStaged` / `saveStaged` / `clearStaged`，按 bundle 隔离，
  另一个应用共用同一根线时不会误判。

## 0.59.2 — 修一个只有真宿主才会报的错

`harmony action=devices` 在 DSH 里直接失败：`tool "harmony" returned invalid output: value is not lossless JSON`。
原因是 `data.preferred` 在没有「上次使用的设备」时是 `undefined`——JS 随便，宿主序列化不认；同一类雷还埋在截图尺寸、应用安装时间等字段里。

- 新增 `jsonSafe()`：在 `execute` 与 `dispatch` 之间统一收口，丢掉 `undefined` 键、把 `BigInt` 转数字或字符串、`Date` 转 ISO、非有限数字转字符串。
- `devices` 的 `preferred` 改为「有才带」。
- 自测 126/126（新增 `jsonSafe` 的四种值 + 源码断言「每个 action 都过这道边界」）。

> 教训：`scripts/run-action.mjs` 直接打印对象，绕过了宿主序列化，所以本地一直没暴露。

## 0.59.1 — 让 CI 在任何机器上都成立

0.59.0 推上去之后 CI 红了：那条「找过哪些路径」的断言要求 hdc **至少两个**候选、并且解析结果必须出现在「存在的候选」里。这在装了 DevEco 的 Windows 上成立，在只有 PATH 的 Ubuntu runner 与干净的 Windows 上不成立——那里的解析结果是裸命令名 `hdc`，`existsSync('hdc')` 永远是 false。

- 断言只验证承诺过的性质：候选非空、每项都有路径与存在性、`source` 是字符串。
- 只有解析结果是**绝对路径**时才要求它出现在存在的候选里；工程根那条照旧（`projectDir` 指到哪，那里就一定有候选）。
- 无行为变化，125/125。

## 0.59.0 — 日志里的 `文件:行` 可以点了

构建与崩溃日志里到处是 `entry/src/main/ets/pages/Index.ets:42:9`，以前只能肉眼记住再自己去面板里翻。现在日志面板会把它们渲染成可点的引用：点一下记下位置，切到代码面板就自动打开那个文件（路径前缀会从 hvigor 打印的绝对路径里推出来，不用重新粘工程目录）。

- `client.js` 新增 `SOURCE_REF_RE` / `sourceRefsIn()` / `rememberJump()`；`Row` 在**没有搜索**时（有搜索时高亮优先）把引用拆出来渲染成 `.hl-src` 按钮。
- 点击后写 `localStorage['harmony.code.jump'] = {path, line, at}`，页脚提示「已记下位置：path:line，打开代码面板即跳过去」。
- `CodePage` 挂载时读这条记录：从路径里切出工程根（`/entry/`、`/AppScope/`、`/features/`、`/common/`、`/samples/` 之前的部分），直接拉文件并把标题显示成 `path:line`。
- 客户端改动：需要重启 Harness 才能看到；自测 125/125（新增一条覆盖两端接力的源码级断言）。

## 0.58.1 — 补上 `op=tables` 的枚举

0.58.0 写了 `tables` 的实现，却忘了把它加进工具 schema 的 `op` 枚举：参数校验会先把它挡掉，模型看到的仍是「不支持的 op」。0.58.1 只改这一处，另外把 `db` 的参数说明补上 `op=tables`。

- 教训：新增 `op` 值要同时改三处——分支判断、schema 枚举、参数说明；只改前两处时用例仍然全绿（单测直接调实现，绕过了 schema）。

## 0.58.0 — `db op=tables`：先看清有什么表

到新库先手写 `select name from sqlite_master where type='table'` 是每次都重复的动作，而且忘了引号就报错。现在一条命令给表清单、每张表的行数与列数。

- `lib/db.js` 新增 `describeDatabase({ file, maxTables })`：按名排序列出用户表（跳过 `sqlite_*`），逐表 `count(*)` 与 `pragma_table_info` 计数，单表失败只让该行为「行数未知」。
- `db` 的 `op` 增加 `tables`；多库时仍要求 `remote` 指定，与 `query` 同一套拉取逻辑。
- 真机：`USER.db` → 「3 张表 / DEPT 0 行 · 7 列 / JOB 0 行 · 4 列 / USER 0 行 · 31 列」，并提示看结构的 `pragma table_info` 写法。
- 自测 124/124（新建临时库验证行数、列数与空表）。

## 0.57.0 — 找不到工具时，把找过的路径列出来

`doctor` 原来只会说「✗ hvigorw：hvigorw.bat（deveco）」，读者不知道它找过哪、为什么没找到。现在凡是失败的 hdc / hvigorw / ohpm / java 行，都会追加一行「找过：A（运行中的服务）；B ✓（DEVECO_SDK_HOME）；C（PATH）」，勾表示那个文件真实存在。

- 新增 `explainResolution(kind, { projectDir })`（`lib/locate.js`，导出）：按解析顺序返回 `{resolved, source, searched:[{path, exists, note}]}`。
- `doctor` 只对非 ok/skipped 的行追加解释，解释本身失败不影响报告（try/catch 吞掉）。
- 实测：四个工具的候选数 16 / 14 / 13 / 13（hdc 命中 `server`、hvigorw 命中 `deveco`、java 命中 `jbr`）；本机 `doctor` 仍是 9 项 ✓（没有失败行可以触发展示）。

## 0.56.0 — run 崩溃时附上故障日志

以前 `harmony run` 只在日志里认出「有崩溃信号」，然后要靠模型再敲一次 `crash` 才知道为什么崩。现在崩溃的那一台会自动多走一次 hdc：取 `/data/log/faultlog/faultlogger` 里最新的、属于这个包的 jscrash/cppcrash/appfreeze，摘要出进程、原因和前 5 帧栈，写进同一条结论里。

- 新增 `newestFaultLog(exec, device, bundleName)`（导出，可单独调用）。
- `run` 的 `data.crashes` 返回每台的崩溃报告；没有匹配的日志时如实说没有，不编。
- 真机验证：对 B 机调用该函数取到 `cppcrash-hilogd-1036-20261201093550128.log`（SIGSEGV，11 帧）；`run` 的自动附带路径需要真实崩溃才会触发，本轮未触发。

## 0.55.0 — 2026-12-01

- **`hsp: true` 不再全量重建**：先算出哪些 shared 模块的源码比产物新，只对变化的模块跑
  `assembleHsp -p module=<name>@default`，其余复用。实测同一工程：全量 341 s → 改一个模块 87 s
  → 什么都没改 74 s（只剩 entry 的 `assembleHap`）。
- 产物齐全时（0.51.0 的行为）继续整段跳过；`clean: true` 仍然全量。
- 新增 `staleSharedModules(projectDir)`：按模块给出 `missing` / `source-newer`，与
  `hspFreshness` 共用同一套声明与产物识别。

# Changelog

只记会影响使用方式的变化。实现细节与踩坑记录在 `docs/design-notes.md`。

## 0.31.1 — 2026-11-15

**修：两台设备的 `matrix` 被误判成「设备没连接」。** 校验时对比的「已连接设备」只有默认那一台，于是写在第二行的设备永远报 `matrix 里的设备没有连接`。现在校验用全部已连接设备；两台真机实测 `install;run` 一行一动作正常。

## 0.31.0 — 2026-11-14

**一条断言，每台设备都验一遍。** 双机联调时最容易发生的事是：在一台上点通了，另一台上根本没变。以前 `ui op=assert` 只认一台，`device=all` 会直接拒绝——要逐台看，只能手写循环。

现在同一条期望可以发给所有设备：

```
action: ui, op: assert, device: "all", text: "设置"
```

结果是「界面断言（2/3 台符合预期）」加每台一行：

```
- 009180680c438f8f · ✓ · 23 个节点 · 指纹 9f3c1a…
- 03516892320539 · ✗ · 19 个节点 · 指纹 4d0be2… · 「设置」出现（实际 0，期望 1）
```

失败行点名是哪条期望、实际多少，因为「2/3 台通过」本身不告诉你第三台该看什么。指纹不一致时会额外提醒：指纹含坐标，不同分辨率本就不会相同，跨机型应改用 `text` 或 `count`。

单设备调用的输出与之前完全一致。

## 0.30.0 — 2026-11-13

**一条 `run` 里，每台设备做不同的事。** 之前多设备只有一种语义：同一份包装到所有机器上、都一样启动。现实里不是这样——一台是演示机、一台只负责装上去给人手动点、还有一台跑完就该还原干净。

`run` 现在接受 `matrix`：

```
matrix: "009180680c438f8f=run;03516892320539=install;0412ab=uninstall"
```

- `run`：装、启动、抓日志（只写设备 id 时默认这个）
- `install`：只装，不启动
- `uninstall`：装、启动、抓日志，最后卸载，把机器还原

仍然是编译一次；安装/启动按设备并行，一台失败不影响其余。结论是一张「设备 × 动作 × 结果」的表，没启动的行显示 `—` 而不是 `0`，避免把「没做」读成「做了且为空」。

另外两件顺手的事：写法错（动作拼错、同一台写两次）在**编译前**就返回，不再先花 90 秒构建；`matrix` 里写了没连上的设备，会报出来并列出当前在线的。

## 0.29.0 — 2026-11-12

**能问「这台设备上装了没有、什么版本」。** `harmony` 的 `app` 动作多了 `op=query`：不用先 build 也不用猜包名，直接读设备上的 `bm dump`，回答「已安装 / 未安装 + 版本号 + 分发类型 + 更新时间」。

解决的是「我以为装上了」这类问题：`run` 成功、`start` 成功，但设备上那份可能是三天前的包；多台设备时更明显——一台装了新版、另一台还是旧版。`op=query` 用 `device=all` 可以一次问遍。

它是只读的，plan 模式下也能用（`start/stop/clear/uninstall` 仍然只在 build 模式下允许）。

## 0.28.0 — 2026-11-12

**快照能起名、能导出、能删了。** 以前快照只有「10:31:02」这种时间戳，存满 6 条就自动挤掉最旧的，也没法拿给别人看。现在展开对比面板就能看到快照列表，每行可以改名（回车保存）、导出成 `.log` 文件、以及单独删除。

- 名字会跟着快照存进浏览器本地存储，刷新面板、重启 Harness 都还在；旧快照没有名字，继续按时间显示，不会因为升级而丢。
- 导出的文件名用「名字 + 设备」，没起名就用时间——发给别人时至少能看出是哪台机器。
- 删除是单条删除，不再只有「全部清除」；对比里选中的那一份被删掉时，下拉会自动清空而不是指向不存在的 id。

## 0.27.0 — 2026-11-12

**`ui op=assert`：把「界面应该长这样」写成一次调用。** 之前判断界面到没到，只能 `dump` 完自己读，或用 `wait` 等某个字出现；改一个控件就可能悄悄坏掉。现在断言三件事：文字在不在、有几个、还是不是同一个界面（`op=dump` 会给一个 16 位指纹，`assert fingerprint=` 拿它对）。

- 三种期望分开报：`absent` 说「不该出现」，`count` 说「恰好 N 个」，`fingerprint` 说「还是那一屏」；没有期望值直接算失败——空断言不是通过。
- 指纹按节点集合排序后取哈希，所以同一屏重抓一次仍然一致，不受遍历顺序影响。
- `assert` 只读界面，plan 模式下可用；`dump` 也会带 `data.fingerprint`，方便先取一次再固定下来。

## 0.26.0 — 2026-11-12

**`doctor` 能修了，但只修它当场验得出来的三类问题。** 加上 `fix: true` 后，诊断会顺手处理：残留的构建锁（持有进程已退出，或持有超过 30 分钟）、缺失的 pnpm wrapper（从真实 `~/.hvigor` 补种）、以及 shared 模块缺 signed HSP（跑一次 `assembleHsp`）。

- 只修「验得出坏」的东西：锁被活进程持有时明确写「未动」并标 `!`，不猜、不强删。
- 修了什么会单独列在 summary 的「已修：」段，并进 `data.repairs`；`fix` 默认 `false`，不加就是只读报告。
- 修完重新计算 ✓ / ! / ✗，所以「修好了」和「本来就没问题」不会混在一起。

## 0.25.0 — 2026-11-12

**失败时直接给下一步。** `run` 以前会告诉你「安装阶段失败，exit=1」，下一步靠推。现在按第一处真实错误归类，末尾多一行「接下来：编译错误 —— 按文件与行号改完，用 compile 复查」。

- 六类可判：编译（给 `文件:行`）、签名（指向 `action=sign`）、缺 HSP（`hsp: true`）、无设备、启动失败、运行崩溃（指向 `action=crash`）；判不出来就说判不出来，并建议先跑 `doctor`。
- 规则按「能最快动手」排序：编译错误优先于签名与安装，因为后面的步骤没跑在真实代码上。
- 归类结果同时进 `data.attribution`，脚本调用方不必读 summary 文本。

## 0.24.0 — 2026-11-12

**同一个工程不会同时跑两个构建。** 之前 `build` 和 `run` 一起发出去，两个 hvigor 会同时写 `.hvigor`，产物一半是这次的一半是上次的，错误要到装机时才以「dependent module does not exist」出现。

- 构建前在 `<工程>/.hvigor/dsh-harmony.build.lock` 上抢锁，第二个构建直接返回「已有一个构建在进行（进程 N，已持有 M 秒）」，不再白跑五分钟。
- 锁里记 pid 与起始时间：进程已退出、或持有超过 30 分钟，视为残留并自动接管；退出时在 `finally` 里释放，异常路径也不留锁。
- 只覆盖本工具自己的构建；DevEco Studio 的构建仍按 EBUSY 处理——自动重试一次，并提示关掉 DevEco 里的构建。

## 0.23.0 — 2026-11-12

**点完按钮之后，等页面到位再继续。** 以前流程是「tap → 下一轮再 dump 看有没有变化」，一次交互多花一到两轮；现在 `ui op=wait` 直接等：

- `op=wait text=首页`：每 0.4 秒看一次 UI 树，直到文字出现；`absent: true` 则等它消失（验证弹窗关了、加载页过了）。
- 超时默认 10 秒，可用 `timeoutMs` 改；报告实际等了多久、探测了几次、当前有多少可见节点，超时不会含糊地说「大概没等到」。
- 等待循环抽成 `lib/wait.js` 的 `waitUntil`，时钟与 sleep 可注入，单测不真的睡眠。
- plan 模式下 `dump` / `find` / `wait` 都只读，不再一律拦截。

## 0.22.0 — 2026-11-12

**签名问题在构建之前回答。** 签名不对时，你要等 90 秒编译、再等安装失败，才看到 `9568289`；现在 `action=sign` 直接告诉你用哪份配置、三个材料文件在不在、证书什么时候过期。

- 读 `build-profile.json5` 的 `signingConfigs`，逐项核对 cert / p7b / p12 是否存在，并检查 `products` 引用的名字是否真的有对应配置。
- 证书用 Node 自带的 `X509Certificate` 解析（不依赖 keytool 的本地化输出）：主体、签发者、到期时间、剩余天数，过期和「还没生效」分开报。
- 认出 DevEco 本地加密的密码串，直说「只有 DevEco 自己能解密」，避免误以为是明文密码。

## 0.21.1 — 2026-11-12

**设备徽标会告诉你「下一条命令会落在哪台」，并且可以点一下改。** 之前列表第一台标「默认」，但那只是「没写 device 时的第一台」，和工具实际选的设备（记住上次成功的那台）不是一回事。

- 标「上次使用」的是工具真的会选的那台；点其它任意一行即可把它设为默认（Host 侧写入，只接受当前在线的 id，避免记住一台已拔掉的设备）。
- 徽标关闭时的轮询从 20 秒放宽到 60 秒：一分钟一次足够发现设备来去，也让空闲页面几乎不产生请求。

## 0.21.0 — 2026-11-12

**`doctor` 现在保证会回来。** 之前每一项探测都排着队等，一个卡住的 `hdc` 就能把整个体检拖上几分钟——而体检恰恰是「感觉不对」时才跑的，最不该卡。现在每项外部探测单独限时 2 秒、整轮共享 8 秒预算，结果分五态：`✓` 正常、`!` 需要注意、`✗` 不可用、`⏱` 超时没返回、`…` 预算用完没来得及跑。

「超时」和「没来得及开始」是两件事：前者说明那条命令本身有问题（多半是设备/驱动），后者说明前面的项吃掉了时间，处置完全不同。输出末尾会写这一轮实际花了多久。

## 0.20.0 — 2026-11-12

**离线文档可以配置了：不用联网也能查到官方说明，并且能问「这个接口是哪个版本有的」。**

- `docs` 动作，四个子操作：
  - `op=config dir=<目录>` 追加一个文档根目录，`op=config sdk=<SDK>/ets/api` 指定 SDK 类型定义目录；写进 `~/.dsh/dsh-harmony.json`（或用环境变量 `DSH_HARMONY_DOCS_DIRS`，`;` 分隔，优先于文件）。不传参数就是看当前配置和每个目录里有多少个 `.md`。
  - `op=search query=...` 在配置的目录里找 Markdown，返回文件 + 行号 + 所在标题 + 上下文；每个文件最多两条命中，避免索引页把结果吃光。
  - `op=read file=... line=...` 读命中附近的原文（默认 60 行，按 `seconds` 放大）。
  - `op=api symbol=...` 去 SDK 的 `.d.ts` 里找声明，向上读 `@since` / `@deprecated`，回答「这个接口从哪个 API 版本开始有、有没有废弃」。
- 搜索是有边界的：最多 4000 个文件、64 MB、10 秒，停下时会说「扫了多少文件、因为什么停下」，不会把「没扫完」说成「没有」。
- 只读文档目录内的文件：`read` 会拒绝配置根之外的路径（防止拿路径穿越去读别的文件）。

## 0.19.0 — 2026-11-12

**出错时先说人话，再记着你上次用的是哪台设备。**

- 错误码解释：装包、拉起、构建失败时会附上这条码该怎么处理，而不是只丢一行 `code:9568305`。同一个 9568305 有两种含义——「依赖的 HSP 没装」和「设备空间不足」——现在按输出内容区分，给的建议是相反的（前者 `hsp: true` 重建，后者先清空间）。覆盖 9568332 / 9568289 / 9568344 / 9568305×2 / 1300002 / 401 / 202 / 801 / 10002 / 140112。
- 设备记忆：成功后记住那台设备，下一条命令不写 `device` 就落在它上面；设备拔掉了自动回退到仍在线的第一台，不会拿着一个不存在的 id 反复重试。`devices` 会在那一台上标「（上次使用）」。记忆只在当前进程里，重启后回到第一台。
- `ui` 新增 `op=find`：只告诉你「这几个控件匹配、它们的坐标在哪」，不点击。用于「确认界面上有没有这个东西」以及拿坐标后再决定点不点；`op=tap` 仍然保留按文字直接点的快捷路径。

## 0.18.0 — 2026-11-12

**左下的设备徽标终于长成了它该有的样子，并且能直接看到设备状态。** 上一版样式全丢了：样式表原来挂在日志面板的根节点里，而徽标在面板之外——面板没打开过，页面上就只剩一行裸文字。现在客户端加载时把样式一次性挂到 `<head>`，面板和徽标共用一份。

徽标本身重做：32px 图标按钮，右上角绿色胶囊是台数；侧边栏展开时显示「鸿蒙」两个字。点开是一张 320px 的卡片，每台设备两行——机型 + 序列号，下面一排小标签：

- API 版本、电量、充电状态、电池温度
- 内存占用 / 总量、用户分区占用百分比
- 系统版本单独一行

这些字段来自一次 `hdc shell`（`param get` + `/sys/class/power_supply` + `/proc/meminfo` + `df`），两台设备并行约 0.5 秒。`harmony` 的 `devices` 动作也返回同一份数据，不再只有序列号。

## 0.17.1

- 设备徽标样式返工：状态点改为 `data-tone` 属性选择器 + 1px 描边环，宽栏时显示「鸿蒙」文字、状态点变成行内点。
- 展开面板重做成宿主菜单风格：`bg-overlay` 底、圆角 10、阴影、头部标题 + 台数 + 图标刷新按钮，列表行 hover、序列号等宽、「默认」胶囊、「在线」带绿点。
- 空态与错误态分开渲染：没有设备时给「接上设备再点刷新」提示，接口失败时才显示红色错误。

## 0.17.0 — 2026-11-12

**左下角多了一个设备徽标。** 以前要知道「现在连了几台、具体是哪台」，得跑一次 `devices`，或者打开 hilog 面板看下拉框——面板一关就不知道了。现在侧边栏底部常驻一个小图标：绿点表示有设备在线，右下角数字是台数；点开列出每台的序列号，第一台标成「默认」，右上角可以手动刷新。关着时 20 秒刷一次，打开时 5 秒。

## 0.16.0 — 2026-11-11

**`logs` 现在真的只看这个应用。** 之前给 `bundleName` 是拿包名去匹配日志正文——但 hilog 里没有包名字段，应用自己的行写的是进程缩写 tag（`A03d00/JSAPP`），所以这个过滤几乎把应用日志全滤掉了，剩下的反而多是系统噪声。

现在改为用 `ps -ef` 解析 pid，按 hilog 的 pid 列过滤：同一台设备实测 301 行里 25 行属于该应用；`run` 的日志段从「14 行混杂」变成「3 行全是应用自己的」。没有时间戳的续行（栈帧、换行打印的 JSON）跟随上一条记录，避免把栈截断。`pid` 也可以显式传；`appOnly: false` 退回旧的子串匹配。

空结果的措辞也改了：现在会说「进程 21890 有 40 行日志，但没有匹配 /error/i 的」，而不是笼统的「没有日志」。
## 0.15.0 — 2026-11-11

**新增 `deps`：`ohpm install --all`。** 改了 `oh-package.json5` 之后不同步依赖，下一个报错会是 ArkTS 的「找不到模块」，离真正的原因（registry 认证、本地 .har 名字对不上、文件不存在）隔了一层。现在可以直接同步，并把 ohpm 的 WARN 与 ERROR 归到 `deps` 的结论里。

实跑 `D:\workspace_6\xcommander_7885`：2 秒完成，59 条警告（绝大多数是「依赖名与包内实际名字不一致」——能编过，但按真名去 grep 会找不到）。工程路径不对或 ohpm 缺失时返回可读结果而不是抛栈。

## 0.14.0 — 2026-11-11

**`/goal` 有了门槛：没有完成判据的目标不再自动续跑。** 之前 `/goal <目标>` 直接建目标，自动续跑会一轮轮「继续」，因为没有可判定的终点。现在要求写成 `/goal <目标>；完成判据：<可观察的结果>；验证方式：<命令或检查步骤>`，缺任一项直接拒绝并给出模板；`轮次：N` 可选，默认 12、上限 40。`/goal clear` 结束当前目标。

自测覆盖三条路径：只有目标（拒绝，提示补完成判据）、有判据无验证（拒绝）、完整写法（建立目标且轮次被正确解析）。`npm test` 32/32。

顺带修正 README 里过期的能力表（工具动作数、goal 进入方式）。

## 0.13.0 — 2026-11-11

**新增 `crash` 动作。** 读 `/data/log/faultlog/faultlogger` 里最新的一份 `jscrash` / `cppcrash` / `appfreeze` 报告，`bundleName` 可按包名筛选；导出 `parseFaultLog` 提取进程名、`Reason:`、时间戳与栈顶 12 帧。没有匹配时列出最近的几份文件名，而不是只说「没找到」。

实测：设备上 25 份崩溃日志，无筛选时返回最新的 `cppcrash-hilogd-…`（`Reason:Signal:SIGSEGV(SEGV_MAPERR)@0x…`）；按 `com.tze.xcommander` 筛选时如实报告「25 份里没有匹配的」。`npm test` 32/32。

## 0.12.0 — 2026-11-11

**新增 `compile` 动作。** 只跑 ArkTS 类型检查（hvigor 的 `default@CompileArkTS`），不签名、不打包，返回同样的错误定位与警告计数。实测同一工程 46 秒，完整构建 84 秒——改完 .ets 想先看报错时不用等打包。

`module` 不传时自动取入口模块（`inferTarget`），避免「task not found」；plan 模式下拒绝（会写 build 中间产物）。`npm test` 31/31。

## 0.11.0 — 2026-11-11

**新增 `file` 动作。** `op=pull` 用 `hdc file recv` 把设备文件拉回本机（默认落到 `%TEMP%\dsh-harmony-files`，返回字节数），`op=send` 把本机文件推到设备；设备路径必须是绝对路径。plan 模式下只有 `pull` 可用，`send` 会被拒绝（它会改设备上的文件）。

验证：把 44 字节的测试文件推到 `/data/local/tmp` 再拉回，内容一致；拉不存在的路径返回 `[Fail]Error opening file` 而不是静默成功。`npm test` 30/30。

## 0.10.1 — 2026-11-11

**`logs` 支持过滤。** `filter` 传子串（大小写不敏感）或 `/regex/flags`，在宿主机上过滤已抓到的行，设备端命令不变；结论里给出「匹配 N 行 / 共 M 行」，一行没匹配时也会说明扫到了多少行，避免把「关键字不对」误读成「没有日志」。

## 0.10.0 — 2026-11-11

**新增 `ui` 动作。** `op=dump` 用 `uitest dumpLayout` 抓控件树，拍平成「类型 + 文字 + 可点 + 坐标」并只保留有文字或可点的节点（原始 JSON 约 20 KB，多数是空布局容器）；`op=tap` 按文字找控件点中心（找不到会提示先 dump）；`op=input` 往当前焦点或指定坐标输入；`op=key` 发 Back/Home/Power；`op=swipe` 滑动。plan 模式下只有 `dump` 可用，其余会被拦。

验证：真机上 dump 出登录页 12 个节点／8 个可点；`tap text="取消"` 从「人员选择」页返回登录页；`key Back` 可用。`npm test` 28/28。

## 0.9.0 — 2026-11-11

**新增 `doctor` 动作。** 一次检查 hdc（版本与来源）、已连接设备、`DEVECO_SDK_HOME`、hvigorw 来源、签名配置、shared 模块是否都有 signed HSP 产物、ohpm、hvigor 隔离 home，每项给出 ✓ / ! / ✗ 与处置建议；只要有一项 ✗ 就 `ok=false`。plan 模式下可用（只读）。

**修正 shared 模块的判定。** 之前按「`"name"` 之后 200 字符内出现 `srcPath`」配对，而每个模块的 `targets[].name` 都是 `default`，导致报出 `缺产物：default` 且真正缺的模块被漏掉；改成按 `srcPath` 所属对象的 `name` 配对，23 个 shared 模块全部对上。

验证：`doctor` 在本机返回「环境检查全部通过」（23 个 shared 模块都有产物）；指向非工程目录时返回 1 项 ✗ 并说明原因。`npm test` 26/26。

## 0.8.0 — 2026-11-11

**`screenshot` 与 `app` 两个动作。** `screenshot` 在设备上 `snapshot_display` 抓图、拉回本地、删掉设备端临时文件，返回路径与分辨率（多设备时每台一张）；`app` 用 `op=start/stop/clear/uninstall` 启停应用、清数据、卸载。两者都支持 `device=all`。plan 模式下 `app` 也被拒绝，`screenshot` 与 `devices`/`logs` 仍可用（只读操作）。

验证：两台设备上 `screenshot` 返回 2340x1080 的 JPEG；`app` 启动 `com.tze.xcommander` 成功。

## 0.7.0 — 2026-11-11

**一次调用可以覆盖多台设备。** `deploy` / `run` / `logs` 的 `device` 接受 `all`（所有已连接设备）或逗号分隔的列表；每台设备的安装、启动、日志各自独立，一台失败不影响其余，结果按设备分块给出。`run` 只编译一次，安装与启动并行。

**plan 模式下工具会拒绝动手。** `build` / `run` / `deploy` 在 plan 激活时直接返回原因（只读、需 `exit_plan_mode` 或 `/build`），不再靠人格提示自觉；`devices` / `logs` 仍可用。

**HSP 依赖按层安装。** 安装共享包时按「依赖已满足的先进」迭代到没有进展为止（最多 8 轮），而不是固定 4 轮——依赖链比 4 层深时旧逻辑会误报安装失败（`nextMap` 依赖 `mapFunction` 就是这种）。

**hilog 面板可以存快照并对比。** 工具栏新增「快照」与「对比」：快照按当前筛选结果存进浏览器本地（最多 6 份）；对比按行出现次数算新增/消失/相同，回答「修完这个错误后，它还会不会出现」。

## 0.6.5 — 2026-11-10

**预设挂载修好了。** 0.6.1 的运行时注册其实一直被 cordis 拦在激活阶段：`cannot get property "agentPresets" without inject`——只写 `ctx.inject(['agentPresets'], …)` 不给访问权，服务必须进 `export const inject`。修好后 roster 实测为 `standard / ptc / minimal / cordis / harmony`，`harmony` 无 `broken`，`minimal` 仍在。

- 临时探针（写 `apply-probe.log`）已删除。
- `/build`、`/mode` 的命令描述改为中文，与面板语言一致。
- README 更正：删装一次会重新执行 `apply()`；已开着的会话仍看不到新工具（工具面是启动快照）。

## 0.6.4 — 2026-11-10（内部）

加入 `agentPresets` 硬依赖并用探针取证。

## 0.6.3 — 2026-11-10（内部，失败）

漏了 `inject` 声明，条目激活失败（`cannot get property "agentPresets" without inject`），未发布。

## 0.6.2 — 2026-11-10

**并发 hvigor 不再让构建「假装在跑」。** 子进程 stdin 一律关闭（`hvigorw` 的 `install pnpm? [y/N]`、`hap-sign-tool` 的交互输入都会让它挂到超时）；`assembleHsp` 遇到 `EBUSY ... build.log` 自动重试一次；两种情况都会给出明确提示。真机回归时发现 DevEco Studio 同时开着构建会争用同一份 `build.log`。

## 0.6.1 — 2026-11-10

**预设改为运行时注册。** `harmony` 不再占用官方 `preset-minimal` 那一行，四个内置预设在列表里都在。插件启用时注册、卸载时注销；预设面板里仍显示为「自定义」。

- 新增 `lib/preset.js`：预设定义就是一个 JS 对象（20 个插件行），不再是 YAML 片段。
- `cordis.patch.yml` 只剩 `harmony-skills` 一个 Host 行。
- `package.json` 删除 26 个 `@deepseek-ai/*` 依赖（0.6.0 的实验作废）。
- 已知限制：预设随插件启用状态出现/消失；不能像内置预设那样在没有插件的情况下被选。

**`/build` 与 `/mode`。** `/build` 直接退出 plan 模式开始改代码（不必等模型走 `exit_plan_mode`）；`/mode` 打印 plan 的 active/pending、goal 的 phase 与 objective。

**人格补了三模式的边界。** plan 只读；goal 必须写「完成判据 + 验证方式」；build 改完即 `harmony run` 验证。

## 0.6.0 — 2026-11-10（已被 0.6.1 取代）

尝试用独立 Loader 行注册预设，并在本包声明 26 个 `@deepseek-ai/*` 依赖让子插件从本包解析。失败原因：Loader 插入行实际按 profile 解析，而 profile 的依赖闭包缺 73 个包（含 `cordis`），补齐会引入第二份 `cordis`。回退。

## 0.5.0 — 2026-11-10

**四个工具合成一个。** `harmony_build` / `harmony_devices` / `harmony_deploy` / `harmony_logs` → `harmony`，用 `action` 选 `build` / `run` / `devices` / `deploy` / `logs`。旧名字不再存在。

**新增 `run`。** build → 装 entry →（HSP 工程）补装依赖 → `aa start` → 抓 6 秒 hilog，一次返回五段结论。HSP 工程按轮安装、用已装集合去重（设备一次只报一个缺失模块）。

**签名状态可见。** `build` 读 `signingConfigs`，未配置时直接提示「只有 unsigned，真机装不上」。

**错误解析更宽。** 增加 `ohpm ERROR`、`npm ERR!`、`[Fail]`、`error: failed to install`、`device not found / offline`。

**技能。** 新增 `harmony-ohpm`；`harmony-build-deploy` 重写为「先选动作 → 产物位置 → 等价命令 → 签名 → 已知坑 → 日志」；四份技能都补了中文触发词。

**工程化。** `engines.dsh`、`scripts.test`、`scripts/selftest.mjs`（19 项离线断言）。

## 0.4.1 — 2026-11-09

- 补上 `plan-mode` 的 `config.section`（`PlanModeConfig` 要求非空，缺了会让整个预设挂载失败）。
- 删掉 `@deepseek-ai/dsh-tool-subagent-control/list-agents` 这一行——该子路径在 0.2.2-rc.1 的 `exports` 里不存在，永远 `never started`。

## 0.4.0 — 2026-11-09

覆盖官方 `preset-minimal` 行来注册预设（0.6.1 已放弃该方案）。

## 0.3.3 — 2026-11-09

- `HVIGOR_USER_HOME` 隔离：hvigor 在沙箱里引导 pnpm 时不再写真实 `~/.hvigor`，也不再因 Windows 无 shell 地 `spawn(npm.cmd)` 而失败（`00308002`）。默认 `auto`：能从 `~/.hvigor/wrapper/tools` 复制一份 wrapper 才隔离。
- 产物只报本次新生成的文件。

## 0.3.1 — 2026-11-09

- 修 hilog 路由返回裸 `Response` 导致的 HTTP 500（`HostConnectionFetch.fetch` 契约要 `Promise<Response>`）。

## 0.2.2 — 2026-11-09

- 新增 hilog 日志面板与 `/api/harmony/logs`、`/devices`、`/processes` 三条路由。

## 0.2.0 — 2026-11-09

- 新增 `harmony_build` / `harmony_devices` / `harmony_deploy` / `harmony_logs`。

## 0.1.0 — 2026-11-09

- 首个可用版本：`harmony` 预设 + 三份技能。










