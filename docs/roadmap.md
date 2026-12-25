# 路线图

目标：**让 `harmony` 工具覆盖 DevEco Studio 里那些「必须开 IDE 才能做的事」**，并且每一步都能在没有 IDE 的情况下完成、验证。

原则：只加能减少一次往返、或减少一次误判的东西。不为动作数量堆功能。一个版本一个可验证的行为变化。

节奏：**工作日白天只做计划，实施放在 18:00 之后或周末**（见 `AGENTS.md`）。白天写进本文件的条目要带「问题 / 验收方式 / 改动面」，晚上按条目实施；插件装在用户正在工作的会话里，白天装/卸会打断他。

## 三条主线（2026-12-01 用户确认）

用户 2026-12-01 问后续路线，我按"压短改代码到看到结果的距离"重排，用户认可并授权当晚按此顺序做。

### 主线一：改代码 → 看到结果，继续压短

1. **`assembleHap` 只编受影响模块**（已交付 0.81.0）：新增 `lib/affected.js` 做模块依赖图 + 产物 mtime 传播；`build` 在 `hsp=true` 时全量 23 个 shared 297s，单个 shared（Settings）变化只重建 1/1 个（22 个复用）131s；HAP 产物新鲜时跳过 assembleHap、受影响子模块部分编译。`npm run check` 169/169；真机工程 `D:\workspace_6\xcommander_7885` 验证。
2. **`run` 的失败定位**：0.53.0 已能跳过不必要的构建；下一步让失败时直接指到"哪个模块、哪一行、下一步敲什么"。
3. **崩溃栈符号化**：`crash` 现在只给 `#NN pc` 帧，映射回 `Foo.ets:123`（需要读 symbols 目录，先验可读性）。

### 主线二：看东西不离开对话

4. **代码面板加 diff**：改动前后同屏（现在只看得到当前内容）。
5. **日志错误 → 源码**：面板里的错误行点一下跳到对应文件与行号。
6. **数据库常用模板**：表清单、最近写入、字段分布，省得每次手写 SQL。

### 主线三：稳定性与自诊断

7. **`doctor` 诊断工具自身**：借 `hdc_diag` 思路，回答"为什么找不到 hdc/hvigor/ohpm"。
8. **`hdc` 泄漏的定期回收**：0.40.x 已有检测与手动回收，下一步按阈值自动。
9. **DSH 升级冒烟**：升级后自动校验工具 schema、槽位、路由，0.32.2 那种 404 应在冒烟里被抓到。

客户端改动（4、5）需要重启 Harness 才看得见，攒到一晚最后一次重启。

## 进行中 / 下一步

### A. 热重载（用户 2026-12-11 提出，A1 已交付 0.78.0；A2 实验结论不走）
**问题**：改一个 `.ets` 要走 `run` 全流程（build → install → start → logs），80–100 秒，绝大部分时间花在 hvigor 全量装配和重装 HAP 上。

**DevEco 的入口已查明**（本机 DevEco 26）：`tools/hvigor/hvigor/src/cli/main/cli.js` 有 `--hot-compile` 与 `--hot-reload-build`；插件里有 `hvigor-ohos-plugin/src/tasks/hot-reload-ark-compile.js`、`package-hqf.js`（HQF 补丁包）；`bin/hvigorw.js` 有 `watch`。

**两步走**：
1. `harmony reload`（稳）：常驻 `hvigorw assembleHap --mode module --watch`，改文件后只重编增量，接 `hdc install -r` + `aa start`；每轮打印编译 / 安装 / 启动耗时。验收：改一行 Text，连续 10 轮里 ≥8 轮 30 秒内看到界面变化；失败要分清是编译失败还是装机失败。
2. `reload --mode hot`（HQF）：**2026-12-14 实验结论——纯 CLI 走不通**。在 `samples/hello-app` 上跑 `assembleHap --hot-reload-build`：构建成功（19.7s），但产物只有 `entry-default-unsigned.hap`，没有任何 `.hqf`，日志里 `hot`/`hqf` 零命中，进程构建完就退出（DevEco 里那种常驻 watch 没有出现）。判断：HQF 需要 DevEco 的 hot reload 服务（额外端口/会话参数）配合，不是 hvigor 命令行单独能产出的东西。因此不做 `--mode hot`，`reload` 的定位写清楚：省的是装配与重装，不是编译本身。以后真要做热重载，入口是 DevEco 的调试通道，不是本插件。

**改动面**：`lib/tools.js` 新增 `reload` 分支（复用 `build()` 的产物发现与 `installOnDevice`），`lib/locate.js` 复用 `resolveHvigorw`；新文件 `lib/watch.js` 管常驻进程与输出增量解析。约 300–400 行。

### B. UI 组件树（用户 2026-12-11 提出，已交付：B1 0.79.0；页签 0.80.13）
**问题**：`ui op=dump` 现在是 uitest 的扁平节点表（type / text / bounds / clickable），看不出层级，面板里也不能点选定位。

**计划**：
1. `ui op=tree`：把 dump 结果按 bounds 包含关系还原成缩进树（`Column > Row > Text`），节点带 index / type / text / bounds / clickable / enabled，返回 `data.tree` 文本 + `data.nodes` 结构化数组。验收：节点数与 dump 一致、层级正确、能指出最内层可点节点。
2. 面板加「组件树」页签（与 hilog 并列）：可折叠、点节点在设备上定位（`ui op=tap` 坐标或 CDP 高亮）。验收：点树上的节点能在设备上定位到它。**B1 工具侧已交付（0.79.0）**：`ui op=tree` 真机 99 节点/21 层；页签留到下一版。
3. 不做的：源码行号映射——那需要 VM 级调试通道，CLI 拿不到，不硬造。

**改动面**：`lib/uitree.js`（新，纯函数建树 + 渲染，可自测）、`lib/tools.js` 的 `ui` 分支加 `op=tree`、`client.js` 新页签。约 350 行。

交付顺序：A1 → B1 →（真机试过后）A2 → 面板页签。

**A1 已交付（0.78.0）**：`harmony reload` = `run` 的同一条链路 + hvigor `--hot-compile`。示例工程实测 `assembleHap` 21.4s → `--hot-compile` 10.6s；`--watch` 在本机 hvigor 上不会常驻（构建完即退出），所以没有做常驻守护进程，热重载靠“每次调用只编增量”。真机端到端已在 B（`009181a30445c91d`）打通：`reload` 大型工程 `D:\workspace_6\xcommander_7885` 编译 117s（该工程全量构建约 190s）、安装 1 次成功、`aa start` 成功、抓 6s 日志无崩溃，总计 177s。小工程（示例）`--hot-compile` 21.4s → 10.6s。结论：这条链路解决的是“不必等全量装配”，但大工程的增量编译本身仍要两分钟——想再快只能上 A2（HQF 补丁包）。

### C. macOS 支持（2026-12-16 用户提出，待 macOS 环境后再启动开发）
**状态**：用户 2026-12-16 确认先写入路线图；等用户切换到 macOS 环境后再启动相关开发与验证。在此之前不改运行时代码，README 保持「当前版本不支持 macOS」的说明。

**问题**：README 此前只写了 Windows，但没说清楚 macOS 上为什么不行。实际阻塞点：`lib/preset.js` 写死启用 `tool-pwsh`、关闭 `tool-bash`，macOS 默认没有 pwsh；`lib/locate.js` 的 `devecoRoots()` 只查 Windows 的 `ProgramFiles` / `LOCALAPPDATA`；`lib/hdcwatch.js` 与 `lib/lock.js` 的外部 hvigor 构建检测只在 Windows 实现；`resolveJava()` 只找 `root/jbr/bin/java`；CI 矩阵没有 macOS。

**计划**：
1. 预设按平台选 shell：`lib/preset.js` 在 darwin 启用 `tool-bash`、关闭 `tool-pwsh`（Windows 保持现状）；人格文案里的 `pwsh` 同步改为按平台说明。
2. 路径发现：`devecoRoots()` 增加 macOS 候选（`/Applications/DevEco-Studio.app/Contents`、`~/Applications/DevEco-Studio.app/Contents`、`DEVECO_STUDIO_HOME`）；在真实 macOS 上核对 app bundle 内 `tools/hvigor/bin/hvigorw`、`tools/ohpm/bin/ohpm`、SDK `toolchains/hdc`、`jbr/Contents/Home/bin/java` 的实际相对路径后写入候选，并保留 PATH 中的 `hdc` 兜底。
3. 进程观测：`lib/lock.js` 的 `activeHvigorProcesses()` 在 darwin 用 `ps -axo pid=,etime=,command=` 识别 hvigor/java 构建进程；`hdcwatch` 先保持 `supported:false` 并把 doctor 文案改成「此平台暂不支持」，后续再补 macOS 实现。
4. 脚本执行：确认 `lib/exec.js` 直接 spawn POSIX 脚本时对无执行位文件的处理（必要时用 `/bin/sh` 运行 `hvigorw` / `ohpm`）；统一用 `os.homedir()`。
5. CI 的 `selftest.yml` 矩阵增加 `macos-latest` × node 20/22；纯逻辑自测补平台分支（shell 选择、路径候选、`ps` 输出解析）。
6. 交付并真机验证后，README 增加 macOS 安装步骤与限制说明；在那之前 README 只写「不支持 + 计划」。

**验收方式**：真实 macOS 上 `dsh plugin --profile desktop add dsh-harmonyos-agent` 后，`harmony doctor` 能找到 hdc / hvigorw / SDK；示例工程 `harmony build` / `run` 跑通并抓到日志；`harmony ui op=tree` 可用；`selftest` 在 macOS CI 绿；Windows 上 `npm test` 不退化。

**改动面**：`lib/preset.js`、`lib/locate.js`、`lib/lock.js`、`lib/hdcwatch.js`、`lib/exec.js`、`.github/workflows/selftest.yml`、`README.md`，约 200–350 行。

### 1. 并发构建防护（0.24.0 已交付本工具自身的锁）
DevEco 开着构建时，hvigor 抢同一份 `.hvigor/outputs/build-logs/build.log`，报 `EBUSY`，随后是一串误导性的 `getName` 报错，错误冒到签名阶段才显现。自己发两个构建（`build` 与 `run` 并行）也会互相踩。
已做：`<工程>/.hvigor/dsh-harmony.build.lock` 抢锁，第二个构建立即返回持有者与已持有时长；pid 已退出或超过 30 分钟视为残留并接管；`finally` 释放。
已做（0.77.0）：启动构建前扫 `java.exe` / `hvigorw` 进程，发现外来构建直接拒绝并报 pid 与开始时间——不再等 build.log 到超时。
未做：跨进程协议（与 DevEco 共享锁）不可能实现；EBUSY 探测仍保留作兜底（自动重试一次 + 提示）。

### 2. `run` 的失败归因（0.25.0 已交付）
现在失败会给四段结论，但「下一步怎么办」要模型自己推。
已做：`lib/attribute.js` 按首错分六类（编译 / 签名 / 缺 HSP / 无设备 / 启动 / 崩溃），末尾一行给命令；判不出来时建议 `doctor`。
未做：把归因结果反过来驱动自动修复（例如判成「缺 HSP」就直接重跑 `hsp: true`），那属于 `doctor --fix` 的范畴。

### 3. `doctor --fix`（0.26.0 已交付）
已做：`fix: true` 时修三类验得出的问题——残留构建锁（`acquireBuildLock` 探测，死 pid 才接管，活进程写「未动」）、缺 pnpm wrapper（`prepareHvigorHome()` 从真实 `~/.hvigor` 补种）、shared 模块缺 signed HSP（补跑 `assembleHsp` 后重新比对产物）。修完重算 ✓ / ! / ✗，修了什么单独列「已修：」并进 `data.repairs`。
未做：`run` 的归因结果反向驱动自动修复（判成「缺 HSP」就自动 `hsp: true` 重跑）——那要先把归因准确率做实。

### 4. `sign` 动作（0.22.0 诊断；2026-11-16 定调：不做凭证库）
0.22.0 已交付诊断：读 `signingConfigs`、核对三个材料、解析证书有效期、校验 `.p7b` 的 bundleName 是否就是这个工程。

**定调（用户 m07209 / m07216）**：不在 DSH 里存签名密码，也不按工程存一份。依据是事实而不是偏好——`build-profile.json5` 里 DevEco 写的是本机加密串：

```
"keyPassword": "0000001BDD99704D6DD45EA682FCCDCD1C1C7E9414D33AA5633A2DA004BE086E2D13CA6DAD23023076BA9E"
```

而 `hvigorw assembleHap` 用它**签出来了**（`entry-default-signed.hap`，本工程 11-15 构建产物，装到两台真机并启动成功）。即：签名是工程配置的一部分，`hvigor` 自己就能完成，DSH 既不需要知道密码，也不需要保管它。

因此 0.32.x 里那套东西已全部移除（**0.33.0 已交付**）：`lib/signroutes.js`、`client.js` 的 `SignSection` 与 `signNav` 等键、`lib/settings.js` 的 `signCredentials()`、两个 `DSH_HARMONY_*_PASSWORD` 环境变量、`lib/signing.js` 的 `signApp()`（唯一把密码放到命令行上的路径）。验收方式是断言而不是印象：`npm test` 里有一条检查会扫 `lib/`、`index.js`、`client.js`，确认没有 `keystorePwd` / `keyPwd` / `signCredentials` / `DSH_HARMONY_KEYSTORE_PASSWORD`。

`sign` 保留三个 op：
- `report`：材料是否齐、证书还剩多少天、`p7b` 的 bundleName 是否匹配、有没有 DevEco 加密串。
- `verify`：`hap-sign-tool verify-app`，不需要密码。
- `rebuild`：跑一次构建让 `hvigor` 重新签名（等价于 `build`，但在签名语义下调用）。

自定义证书（不想用 DevEco 自动签名那份）的正确入口是 DevEco 的签名界面：配一次、写进工程、可以进版本管理。DSH 不复制这套存储，也就不会出现「A 工程用了 B 的钥匙」。

验收：`sign op=report` 给出到期天数与 profile 匹配结论；`sign op=rebuild` 产出新 signed HAP 且 `verify` 通过；全仓 grep 不到任何密码字段。

## ✅ ArkWeb DOM（2026-12-09 走通并交付 0.74.0）

**背景**：设备 B 上没有 `webview_devtools_remote` 套接字——应用的 ArkWeb 没开远程调试，所以这条功能目前既不能实现也不能验证。
用户决定：先自造工程把路走通，再考虑是否改他们的真实工程（m12789）。

**验证步骤（先零改动跑通，再谈实现）**：

1. 造最小验证工程 `samples/webview-demo`：ArkTS Stage 工程，`Index.ets` 放 `Web({ src: $rawfile('index.html'), controller })`，
   `EntryAbility.onCreate` 里 `webview.WebviewController.setWebDebuggingAccess(true)`，rawfile 里放一个带按钮和文字的静态页。
2. `harmony build` → `harmony deploy` → `harmony app op=start`，确认页面起来了。
3. `hdc shell "grep devtools_remote /proc/net/unix"` 看到 `webview_devtools_remote_<pid>` 才算通。
4. `hdc fport tcp:9222 localabstract:webview_devtools_remote_<pid>`，`curl http://127.0.0.1:9222/json/list` 拿到 title/url。
5. CDP 验证两件事：`Runtime.evaluate` 读 `document.documentElement.outerHTML`（拿 DOM）；`Runtime.evaluate` 执行
   `[...document.querySelectorAll('button')].find(b => b.textContent.includes('保存')).click()`（按文字点中），再读一次页面确认状态变了。
6. 失败也要记清断在哪一步：没有套接字 / fport 失败 / 握手失败 / 有页面但拿不到 DOM。

**验收**：上面第 5 步两项都成功，且能重复跑两次；任何一步失败都写清原因，不写「已支持」。

**结果（2026-12-09 实测）**：`samples/webview-demo` 构建 13s，用 OpenHarmony 材料给 `com.example.webviewdemo` 单独签 profile+HAP，
装到设备 B 后套接字 `@webview_devtools_remote_6290` 出现；`hdc fport` 转发后 `/json/list` 返回 `title=webview demo`；
CDP 读到 `outerHTML`（770 字符、12 节点），按文字点「保存」后 `#state` 从 `idle` 变成 `saved count=1`，重复跑变成 `count=2`。
已实现为 `harmony action=web`（`lib/webview.js`），真机上 list/dump/find/click/eval 全部验证通过。


**预估改动面（通了之后）**：新 `lib/webview.js`（找 pid、fport、CDP 会话、超时与清理）+ `harmony` 新增 `web` 动作
（`op=list/dump/find/click/eval`），plan 模式下只放行 `list/dump/find`。不引依赖，CDP 用现有 WebSocket 客户端或原生 `WebSocket`。

## 中期

### 5. hilog 面板可用性（0.28.0 已交付命名/导出/单条删除）
已做：快照可改名（回车保存，名字随快照存浏览器本地，旧快照无名仍按时间显示）、导出 `.log`（文件名 = 名字或时间 + 设备）、单条删除（对比下拉在选择项消失时清空）。
已做（0.47.0）：对比前按级别（全部/仅错误/错误+警告）与关键字过滤两份快照；快照上限 6 → 12，并加 1.5 MB 字节预算（localStorage 约 5 MB/源，还被别的键共用）。

### 6. `ui` 的等待与断言（0.23.0 等待、0.27.0 断言、0.31.0 跨设备）
已做：`op=wait`（出现/消失 + 超时如实报）、`op=assert`（文字/个数/界面指纹三类期望，空期望算失败）、`op=dump` 返回 `data.fingerprint`（节点集合排序后取 sha1 前 16 位，遍历顺序不影响）；`device=all` 时同一期望逐台跑，结果为「N/M 台符合预期」+ 每台一行，失败行点名是哪条期望、实际多少。
已做（0.46.0）：同一用例在不同机型上跑**不同**断言 —— `ui op=assert matrix="id=登录;id=设置"`，每台只看自己那句，结果仍是每台一行的表。

### 7. 设备矩阵（0.30.0 已交付）
已做：`run` 的 `matrix` 按设备分配动作（`"id=run;id=install;id=uninstall"`）；编译一次、按设备并行，结果是一张设备 × 动作的表；写法错在编译前返回，未连接的 id 直接列出当前在线设备。
已做（0.46.0）：把 `ui assert` 的期望按设备写进 matrix（见第 6 项）。

## 构建速度（2026-11-18）

- 2026-12-01：`hsp: true` 按模块增量（0.55.0）——改一个模块 87 s、全 fresh 74 s、全量 341 s。

- 已交付 0.39.1：默认共用 `~/.hvigor`，只有不可写才隔离。实测 `build module=entry` 77s（共用）/ 87s（隔离）/ 127s（隔离+冷启动）、`compile` 45s。
- 已做（0.51.0）：`hsp: true` 先比对 shared 模块产物与源码 mtime，产物全部更新则跳过 `assembleHsp`（`clean: true` 强制重建）。
- 已做（0.53.0）：`run` 在产物比源码新时跳过 hvigor，直接装机+拉起+抓日志（`clean: true` 强制重建）；HSP 按 `module.json5` 的 dependencies 拓扑排序安装，不再每个模块先失败一次；设备掉线（`E001005`）立刻停止预装；设备上残留旧版本（`9568284`）自动卸同包再装。
  - 实测：`hsp: true` 全量重建 341s（23 个 HSP 被清空后的首次）→ 紧接着再跑 76s（跳过 assembleHsp，省 4 分 25 秒）；`run` 跳过构建时「编译：跳过（… 比源码新）」，剩余耗时主要在 1.1 GB HAP 的传输。
  - 待验证：两台设备同时在线时的 HSP 安装（B 机 USB 链路在连续传包时掉线，报 `E001005 Device not found or connected`）。
- 还可做：把 `assembleHap` 的模块范围收窄。
  - 2026-11-30：掉线不再白干——按设备记住已装模块，重跑只发剩下的（0.54.0）。

## 减少打开 DevEco 的次数（用户 2026-11-16 提出，按此顺序做）

用户仍会为四件事打开 DevEco：看 log、看代码、性能分析、查看手机文件与数据库。除性能分析的图形部分外，其余都能收窄。

### 8. 日志回到对话（优先，0.34.0 已交付）
- 现状：`logs` 贴末 200 行原文，面板与对话分离，眼睛来回跳。
- 做：`captureLogs` 输出**摘要**——新出现的行、错误与警告、重复行折叠（`×N`）、时间范围、进程；原文只在 `full: true` 时给。面板筛选结果加一个「复制摘要」按钮，压成十几行粘进对话。
- 验收：一次 5 秒抓取在 12 行内说清「有没有新错误」；`full: true` 才回落到原文。

### 9. 手机文件浏览 ✅ 0.35.0
- `file` 已有 `pull`/`send`；补 `op=ls` / `op=cat` / `op=du`（走 `hdc shell`，只读，plan 模式放行）。
- 验收：`ls /data/local/tmp`、`cat` 一个小文本、`du -sh` 一个目录都能出结果；不存在的路径给出 `[Fail]` 原文而不是「没有可用设备」这类误导。

### 10. 数据库查询 ✅ 0.36.0（先验可达性）
- 目标：`db tables | schema | query`，pull 出 RDB 后用宿主自带 Python 的 `sqlite3` 只读打开。
- 前置：`hdc shell run-as <bundle>` 或 root 能否读到 `/data/app/el2/100/database/<bundle>/…`。今晚先在你机器上验一次；不通就降级为「列出数据库文件并 pull 回来」。
- 安全：`file:...?mode=ro` 只读打开；只允许 `SELECT` / `PRAGMA`，其余直接拒绝。

### 11. 代码导航页（只读）✅ 0.38.0
- 一条命令生成静态 HTML：文件树、ArkTS 符号索引、点开看原文，纯静态零依赖，浏览器打开。
- 不做：编辑、跳转定义、重构——那是 IDE 的活，做一半更难用。

### 12. trace 采集（分析交回 IDE）✅ 0.37.0
- `trace start|stop|pull` 走 `hitrace` / `hiprofiler_cmd`，输出录制时长、进程、文件路径与摘要指标。
- 明确不做火焰图与帧分析；文件交给 DevEco Profiler 看。

## hdc 服务泄漏（用户 2026-11-18 报告，0.40.0 已交付）

现场（2026-11-18 14:20 实测）：

- `hdc.exe` PID 31604，命令行 `dummy -l 3 -s ::ffff:127.0.0.1:8710 -m` —— 这是 **server**，一个用户一个，DevEco 与本插件共用。
- 138 线程、444 句柄（用户 11-18 早上看到的是 417，还在长）、工作集 123 MB、虚拟内存 5.46 GB、私有 1.34 GB。
- 已运行 46.4 小时（11-16 15:53 起）、累计 CPU 7.8 小时、当时 5 秒采样 0.84 秒 CPU → **0.17 个核持续空转**。
- 用户补充历史：10-29 系统资源耗尽记录里 `hdc.exe` 占 34,680,074,240 字节（32 GB 虚拟内存），同一类累积。

判断：线程数几乎不变、句柄与内存持续增长 → 每连接资源不回收；0.17 核稳定 → 对死 socket 的重试循环。属华为服务端问题，插件无法修复，只能减少触发与尽早发现。

计划（0.40.0）：

1. 徽标轮询降频降载：轮询只取 id（单次 `hdc list targets`）；机型/电量/内存只在浮层展开时取，并缓存 15 秒。目标：收起 1 次/60 秒、展开 1 次/5 秒（现在每 tick 是「1 次 list + 每台 1 次 14 参数 shell」）。
2. `doctor` 加「hdc 服务健康」行：PID、运行时长、线程数、句柄数、虚拟内存、1 秒 CPU 增量；线程 >120 / VM >4 GB / CPU >5% 单核时给 warn 并说明重启办法。
3. `doctor fix=true` 里做回收：`hdc kill` → 下条命令自动拉起服务，文案说明「DevEco 的设备连接会闪断约 2 秒」。

实测（2026-11-19，一台设备在线，每秒一次、连续 20 秒）：

- 旧行为（每个 tick 取详情）：419 ms/次，hdc 服务的 CPU 从 0.134 核涨到 0.209 核；
- 新行为（只取 id）：107 ms/次，同一时段 CPU 从 0.104 核降到 0.029 核；
- 详情命中 15 秒缓存时 101 ms/次，与只取 id 基本持平——贵的是那次 shell 探测，不是轮询本身。

结论：徽标轮询不是大头，真正贵的是每 tick 一次 `hdc shell`（每台设备一次、14 个参数）。0.40.0/0.40.1 已交付上述三条。
4. 验收：回收前后对比 `doctor` 输出；徽标展开 1 分钟后 `hdc.exe` 的 CPU 增量应明显下降。

## 待定

- ~~**`scaffold`（新建工程）**~~：**不做（用户 2026-11-16 定）**。理由不是「暂时没空」，而是职责错位——建工程的本质是「模板 + API 版本 + 签名 + 设备」四件事的绑定，其中模板、签名、设备都属于 IDE；DSH 造出来的工程在签好名之前装不上，最后仍要回 DevEco 点一次自动签名，等于交付一个半成品。DSH 的价值在「已有工程上把改代码 → 编译 → 装机 → 看日志 → 验界面跑通」。
  若将来仍想要「一句话建工程」，正确的做法是薄封装官方 `devecocli`（`hms_*` 通道），而不是自制模板树——那条通道本机是否可用尚未验证。
- ~~**演示 GIF**~~：**不做（用户 2026-11-16 定，m07250）**。理由：唯一能公开的示例是 `samples/hello-app`（点一下数字变 1），录出来体现不了这个工具的价值；真实工程的画面涉内部产品，不能进公开仓库；GIF 还会随 UI 改动过期、永久占仓库体积。
  替代做法（做一次就够）：README 里贴一段 `harmony run` 的**真实输出**——编译耗时、装到哪台、启动结果、日志里出现什么，一条不美化；「想验证自己的机器能不能编」指向 `samples/hello-app`（10 秒出 unsigned HAP）。
- **CI**：hvigor 构建依赖本地 DevEco SDK，托管机器上没有；只能跑纯逻辑自测（现有 33 项里约一半可脱离真机）。

- 桌面 UI 自动化（操作 DevEco 界面补自动签名等）：2026-12-01 讨论后**不做**；同日把前置装好了但**未授权**：`uv 0.13.10`（Python311\Scripts，已在 PATH）、`%APPDATA%\uv\uv.toml` 指向清华源、`windows-mcp 0.9.0`（`%USERPROFILE%\.local\bin\windows-mcp.exe`）。启用步骤：Settings → Desktop 安装桥 → 输入框左上角 Computer Use 开关。理由：IDE 无远程控制接口，只能靠 UIA，画布读不到、随版本漂移、会抢焦点；签名走 `hvigorw` + `build-profile.json5` 已经够用。

## 已交付

0.7.0 多设备 / plan 守卫 / HSP 分层预装 / 日志快照对比 → 0.8.0 截图与应用生命周期 → 0.9.0 `doctor` → 0.10.x `ui` 与日志过滤 → 0.11.0 文件传输 → 0.12.0 `compile` → 0.13.0 `crash` → 0.14.0 `/goal` 门槛 → 0.15.0 `deps` → 0.16.0 日志按 pid 收敛。

## 借鉴 dsh-hdc-bridge（0.10.3）的想法

读了它的源码（`lib/host.js` 2893 行、`lib/async-budget.mjs`、`knowledge/` 1.7 MB 官方摘录）之后，值得拿的四件事：

1. **探测预算**（`async-budget.mjs`）：一组互相独立的探测各自限时、共享总预算，超时与"来不及开始"分开报告。它的注释写得很实在——在没有边界时，一次卡住的 hdc 探测会把整个 `doctor` 拖过外层超时。我们的 `doctor` 9 项是顺序跑的，同样有这个风险。
2. **`hdc_ui_find`**：只查控件不点击，返回 bounds 与中心点。我们的 `ui tap` 内部有 `findUiNode`，但没有"只找"的动作——先查清楚再决定点不点，比"点了才发现找错"便宜。
3. **版本化 API 查询**（`hms_api`）：从本地 SDK 的 `.d.ts` 按 `@since` 分类回答"这个接口从哪个 API 版本才有"。我们目前只能靠模型记忆，答错方向会很隐蔽。
   （✅ 0.41.0：`docs op=api` 查单个符号，`docs op=compat` 查整个工程的导入是否超过 `compileSdkVersion`。）
4. **自身诊断**（`hdc_diag`）：专门回答"这个工具自己为什么没找到 hdc"。我们的 `doctor` 诊断工程，不诊断工具。

另外两个次要的：**记住上次用的设备**（对方有 `preferred` 概念，我们总是取第一台），以及 **`switch_cwd`**（显式设工作目录，少传 `projectDir`；但要先评估与 DSH 会话工作目录的关系，避免两套概念打架）。

**不借鉴**：工具粒度。对方 12 个 `hdc_*` 工具，我们刻意合成一个 `harmony`——每个 schema 每轮都要重发，二十来个工具大约吃掉一成上下文。他们用技能和分阶段工具面来补偿，我们选择让模型少背一点。

## 界面：把 hilog 面板挪到右侧栏（用户 2026-11-24 提出）✅ 0.49.0

**问题**：日志面板现在挂在 `main`（按侧栏条目 id 选中的中央面板），和 `conversation` 互斥——看图要整屏切走，看完再切回来。用户要的是「中间对话、右边日志」同屏。

**已核实的事实**（`cordis_inspect_query` client / `Slots.listSubTree` 全量拓扑 + `Service.listService`）：

- 右侧栏存在：`rightbar`（single, root）→ `rightbar.session`（single, session）→ `sidebar.right.pane.tab`（keyed，按 `tab.kind` 的类型 id 分发内容）；同族还有 `sidebar.right.pane.tab.title`、`sidebar.right.tab.menu.item`、`sidebar.right.tab.document*`（文件预览那套）。
- `layout` 服务可编程控制：`openRightbar(track: boolean, fullscreen: boolean)`、`closeRightbar()`、`selectPanel()`、`toggleSidebar()`。`track: true` 表示「中间列给右栏让出空间」，而不是浮在内容之上。
- 但客户端服务面里**没有**「注册右侧标签类型」的公开入口；现有标签（document / guide）看起来是宿主自己声明的。

**两条路**：

- A（正路）：读 asar 内 `dsh-client-ui-sidebar` 的源码，确认标签是否可扩展。可扩展则注册 `sidebar.right.pane.tab` 的 key，再用 `layout.openRightbar(true, false)` 打开。
- B（兜底）：在 `shell.overlay` 里画固定定位的右栏（自带标题栏与收起按钮），同时 `layout.openRightbar(true, false)` 让中间列让位——视觉上等价，代价是标签样式与宿主不完全一致。

**验收**：对话在中间、日志在右侧同屏；关掉右栏对话恢复原宽；切换设备与轮询不打断正在输入的消息。

**已交付（0.49.0）**：正路（A）成立——宿主有未出现在 Service 目录里的 `sidebarRightTabs` 服务
（`dsh-context` 就是这么注册自己的右侧标签的）：`register({ id, kind, title, guide })` 声明标签类型，
再把正文与标题分别注册进 `sidebar.right.pane.tab` 与 `sidebar.right.pane.tab.title`（key = 标签 id，
`kind` 必须与正文 key 一致，否则宿主不渲染任何内容）。实测重启后 `sidebar.right.pane.tab` 的占用者里
出现 `harmony-logs`（active），与面板共用同一个 `LogsPage` 组件；全屏入口保留。
未做：打开右栏仍需用户点一下（宿主没有「按 id 打开某个标签」的公开方法，只有 `layout.openRightbar(track, fullscreen)`）。

**改动面**：`client.js`（把 `LogsPage` 的内容抽成可复用组件，右栏与 `main` 两个入口共用）、`cordis.patch.yml` 是否需要新槽位权限（注册时校验）、`package.json` 版本、README 界面一节、自测加「右侧栏注册存在」的源码断言。`main.harmony-logs` 保留，作为全屏看日志的入口。

## 设置页 P1-2：hdc 偏好（0.65.0 已交付）

- 问题：DevEco 26 与旧版并存时，两套 hdc 版本不同，随便取一个都会顶掉对方正在用的服务。
- 做法：`hdcPreferencePlan(prefer)` 返回尝试顺序（auto/server：服务 → SDK → 最新 DevEco → PATH；sdk：SDK 优先；newest：最新 DevEco 优先），`resolveHdc()` 按计划走；偏好每 5 秒最多重读一次设置文件。
- 验收：设置页切换后 `doctor` / `devices` 用的二进制随之改变；自测覆盖四种顺序与非法值回落。

## 设置页 P1-1：默认设备持久化（0.64.0 已交付）

- 问题：「上次使用」只在进程内，重启丢失，插第二台手机后默认目标悄悄变成第一台。
- 做法：`lib/selection.js` 增加 `statePath()`（`~/.dsh/dsh-harmony-state.json`，`DSH_HARMONY_STATE` 可覆盖以便测试）、原子写（临时文件 + rename）、`reloadSelection()`/`hasStateFile()` 供自测；`parseTargets` 保持不变——记住的 id 不在线就回落到第一台。
- 验收：自测覆盖「重启后读回」「记住的设备下线后不成为目标」「清除后磁盘也清」；真机验证：在 B 上跑一次 `run` 后 `harmony devices` 标注「上次使用」为 B。

## 文档检索索引（0.63.0 已交付）

- 问题：`docs op=search` 逐文件扫描 5,190 篇，1–10 秒，且每次都重扫。
- 做法：`docs op=index` 解析进 SQLite（`~/.dsh/dsh-harmony-docs.db`），路径单独存 `files` 表、跳过代码块、标题去 `#`；检索按标题优先、正文其次，每文件最多两条。
- 实测：建库 4.1 秒 / 479,082 行 / 63 MB；查询 12–220 ms（`通知` 23 ms、`notificationManager` 220 ms）。
- 未做：增量更新（文档更新要重跑 `op=index`，结论里会说明建于何时）；FTS5 不用，因为中文两字查询在 `unicode61`/默认分词下精度太差。

## 界面：hilog 也接进 dsh-better-sidebar（0.62.0 已交付，用户 2026-12-03 提出）

**要解决的问题**：0.49.0 已经把日志注册成宿主的右栏标签，但那一栏在没装 better-sidebar 时是空的；
装了 better-sidebar 的用户期待日志出现在「文件 / 编辑器 / 更改 / 任务」这一排里，和它们共用 tab 状态。

**已实现**：`client.js` 在注册宿主右栏标签之前先探测 `ctx.get?.('betterSidebar') ?? ctx.betterSidebar`（try/catch 包住，
避免 `without inject` 抛错）；有 `registerTab` 就 `ctx.effect(() => betterSidebar.registerTab({ id: PANEL_ID, title, component: LogsPage }))`，
并把宿主那条路径挂到 `if (!dockedElsewhere)` 后面——两条互斥，标签不会出现两次。`LogsPage` 的 translator 在拿不到
`props.t` 时回落到中文词典，所以直接把同一个组件交给 better-sidebar 也能渲染。

**验收**：装了 better-sidebar 时它的标签栏出现「日志」；移除 better-sidebar 并重启后，宿主右栏标签仍在。
**未验证**：本机 better-sidebar 0.33.0 已装，但客户端插件尚未随重启加载，`registerTab` 的真实渲染要等重启后确认
（自测只断言了两条路径的源码形态与互斥条件）。

**改动面**：`client.js`（双注册 + 一行 info 日志）、`scripts/selftest.mjs`（一条新断言）、README、CHANGELOG。

## 界面：去掉左侧「代码」入口 + ArkTS 语法高亮（用户 2026-12-07 提出，今晚做）

**要解决的问题**：①日志、代码两个入口分处两侧——日志在右栏、代码在左侧列表，看同一个问题要在两处之间切；
②代码面板是纯文本，没有 DevEco 那样的配色，扫读 ArkTS 时找不到类名/字符串/注释的边界。

**做法**：
- 入口：摘掉 `ctx.slots.inject('sidebar.panellist', … id: 'harmony-code', order: 30)` 这一项与不再使用的 `CodeIcon`；
  `main` 下的 `CodePage` 保留（日志里点 `文件:行` 仍然跳它）。同时把 `CodePage` 也注册成右栏标签
  （`betterSidebar.registerTab` 优先、宿主 `sidebarRightTabs` 兜底，与日志同一套双注册），代码与日志并列在右侧。
- 高亮：新增 `highlightArkTs(source)`（纯函数，放 `client.js` 或 `lib/highlight.js`，无第三方依赖），按 DevEco 配色分七类：
  关键字（`class/const/let/async/await/export/import/return/new/this/interface/struct/enum/extends/implements` 等）、
  字符串（含模板串与转义）、注释（`//` 与跨行 `/* */`，用状态机跨行保持）、数字、装饰器（`@Entry`/`@State`）、
  类型名（首字母大写的标识符）、运算符与标点。渲染仍是 `<pre>`，每行一个 `.cd-line`，token 包 `<span class="cd-tok-*">`；
  跳转到的行整行加 `.cd-line-hit` 浅色背景。CSS 只用 `--dsw-alias-*` token，深浅色都成立。

**验收**：①左侧列表不再有「代码」图标，右栏出现「代码」标签且内容与主区一致；②打开一个真实 `.ets`（例如
`samples/hello-app/entry/src/main/ets/pages/Index.ets`）目视检查：关键字/字符串/注释/装饰器/类名各自有颜色，
块注释跨行不断色；③从日志点 `Index.ets:42` 跳过去，目标行有底色；④自测新增三条——分词器分类正确（含跨行注释）、
左侧不再注册 `harmony-code`、右栏双路径互斥。

**改动面**：`client.js`（摘一项注册、加右栏双注册、分词器 + 渲染 + CSS）、`scripts/selftest.mjs`（三条断言）、
README「打开代码面板」段、CHANGELOG。预计 1 小时，含真机/视觉检查与一次重启。

## 设置页（0.60.0 Host + 0.61.0 客户端已交付；P1 项见下）：把散落在命令参数里的东西收进设置（用户 2026-12-02 提出，参考 dsh-bloom-theme）

借鉴对象是已装的 `dsh-bloom-theme`（`src/settings.ts` + `src/detail.ts`）：它把下拉里塞不下的细节收进
`settings.section`，一个 id 同时注册 `settings.section` 与 `settings.section.icon`，页内用「组标题 + 行 + 右侧控件」
的卡片布局，控件是分段按钮/下拉，改完即存、没有「保存」按钮。

**它踩过的坑，我们照抄结论**：`label` 必须是零 ctx 依赖的惰性函数，闭包里读 `ctx.locale` 会在渲染导航时抛
`cannot get property "locale" without inject`，整条菜单项直接消失——用自己的字典，不要碰 ctx。

**现状**：本插件的可配置项散在三处——`~/.dsh/dsh-harmony.json`（`docsDirs`、`apiSdkRoot`，只能靠 `harmony docs op=config` 改）、
工具参数（`seconds`、`view`、`isolateHome`、`timeoutMs`、`filter`、`appOnly`）、进程内状态（`selection.js` 记的上次设备，重启即丢）。
设置页的价值是「一次填好、以后不用每次在对话里说」。

### P0（一晚能做完，五个设置 + 三个分组）

| 分组 | 设置 | 落点 | 现在的行为 |
|---|---|---|---|
| 工程 | 默认工程目录 | 新增 `projectDir` | 靠 cwd 向上找 `build-profile.json5`；找不到就报错 |
| 工程 | API 文档根 / SDK api 目录 | 复用 `docsDirs`、`apiSdkRoot` | 只能 `docs op=config` |
| 构建 | hvigor 缓存：自动 / 共用 / 隔离 | 新增 `hvigorCache` | 自动（可写就共用，只在不可写时隔离） |
| 构建 | 构建超时（分钟） | 新增 `buildTimeoutMin` | 工具参数 `timeoutMs`，默认 10 分钟 |
| 日志 | 默认窗口秒数 + 默认视图（摘要/原文） | 新增 `logsSeconds`、`logsView` | 6 秒、摘要 |

### P1（第二晚）

- 设备：默认设备持久化（`selection.js` 落盘，取代重启即丢）；`hdc` 偏好（运行中的服务 / 指定路径）。
- 日志：`appOnly` 默认值、徽标轮询间隔（5 s/60 s）。✅ 2026-12-11 交付（`logsAppOnly` 0.76.0、`devicePollSeconds` 早已有）
- 界面：面板行数上限 ✅ 0.76.0（`panelLines`）；日志面板默认落点 ~~不做~~ —— 0.49.0 起面板是右侧栏的 tab，落点由 DSH 侧栏决定，插件只决定内容，写一个不生效的开关比不写更糟。

### 页脚：关于 dsh-harmony（P0 一起做，用户 2026-12-02 追加）

跟 Bloom 的「关于 Bloom」组同形，纯信息行放设置页最下面，避免整页只有开关显得单薄：

| 行 | 内容 | 数据来源 |
|---|---|---|
| 版本 | `v0.59.1`（灰字等宽，不可编辑） | Host 路由返回 `version`（读 `package.json`），不在客户端写死 |
| 更新日志 | 外链 `/releases`，文案「查看更新日志」 | `https://github.com/mobius-2046/dsh-harmonyos-agent/releases` |
| 源码仓库 | 外链，文案 `GitHub` | 同上仓库根 |
| 反馈问题 | 外链 `/issues/new`，文案「提交问题」 | 同上 |

细节：外链一律 `target="_blank" rel="noopener noreferrer"`（Bloom 注释里的理由：设置页可能跑在受限 webview 里，
noopener 防止新页反向控制本页），文案后面带一个 `↗` 提示「会离开当前页」。版本号与仓库地址由 Host 从
`package.json` 的 `version` / `repository` 字段取，改版本只改一处。

暂不做「检查更新」按钮：GitHub API 在用户网络下时通时断（本仓库 push 一晚上失败十几次），点了转圈会变成
新的困惑来源；放 `releases` 链接已经够用。

### 明确不做

- 任何密码、token（0.33.0 已把签名凭证库整块删掉，理由见那一版 CHANGELOG：签名属于工程配置）。
- 文件选择器（Web 端拿不到原生对话框，路径用文本框 + 「检查」按钮验证存在性即可）。

**实现方式**（与 0.32.0 那版被删掉的签名卡同一套骨架，但只读不写敏感字段）：
1. Host：`lib/settings.js` 扩 schema + 默认值合并（`arg > settings > 内置`），`GET/POST /api/harmony/settings`（沿用
   `ctx.effect` + `requestBody: 'buffered'` 的路由注册形态，见 design-notes）。
2. 工具侧：`projectRoot`、`build`、`logs` 读取 settings 作为默认值；工具参数显式给出时覆盖。
3. Client：新 `SettingsSection`（id `harmony-settings`，order 55），三组行 + 分段按钮/数字框/路径框；每条改动即 POST，
   行尾回「已保存」两秒；`settings.section.icon` 用本插件图标（同一 id）。
4. 客户端页脚：`关于 dsh-harmony` 组（版本 / 更新日志 / 源码仓库 / 反馈问题），版本与仓库地址来自 Host 路由，
   外链带 `target="_blank" rel="noopener noreferrer"`。
5. 自测：默认值优先级、非法值被拒（超时 1–60 分钟、窗口 1–60 秒）、设置文件写入原子性、客户端注册与字典键齐全、
   页脚四个外链的 href 都指向本仓库、「设置文件里不出现 password/token 字样」的断言。

**验收**：清空 `~/.dsh/dsh-harmony.json` → 设置页填工程目录与文档根 → 不开对话直接 `harmony action=doctor` 通过；
把默认窗口改成 2 秒后 `harmony action=logs` 不传 `seconds` 也只抓 2 秒。

## 参考调研：MoonlitDropOfBlood/dsh-deveco（2026-12-08，MIT）

同赛道的另一个 DSH 鸿蒙插件（v0.11.0，npm `@duke-dsh-plugins/dsh-deveco`），能力与我们互补。下面按「值不值」排序，未开工。

| 序号 | 能力 | 它的做法（已核） | 我们的现状 | 取舍 |
|---|---|---|---|---|
| A | 工程模型 `harmony_project` | 只读解析 `build-profile.json5` / `module.json5` / `app.json5`（JSON5），返回 bundle、products、modules/targets、Ability、权限、页面、依赖、产物与 Source Map 清单；签名只给名称/完整性 | 只有 `locate` 找工程 + 零散读取 | **值得做**。一次调用替代 4–6 次 grep+read，省 token；不碰设备，风险低。需决定 JSON5 解析：自写宽松解析（保持零依赖）还是引 `json5` |
| B | ArkWeb 真实 DOM `harmony_web_dom` | 走 ArkWeb 自带 CDP：枚举 `webview_devtools_remote_<pid>`，按 CSS selector 取子树，`max_nodes`/`depth` 有界，只读 | 无（只有 uitest 无障碍树，拿不到 Web 内容） | **值得做**。纯只读、协议稳定；前提是应用 `setWebDebuggingAccess(true)`，验收时如实写「前提不满足则不可用」 |
| C | 工具链优先级 | `PATH` 的 `devecocli` > CLT≥26 > Studio > SDK `hdc` 降级；三平台自发现 + 设置页徽章 | 只在 DevEco 安装根里找 hdc/hvigorw/ohpm/java，`hdcSource` 三选一 | **部分值得**：把「CLT 根」纳入搜索（`C:\Program Files\Huawei\Command Line Tools`、`%LOCALAPPDATA%\Huawei\Command Line Tools`）比引入 devecocli 更划算；devecocli 依赖先不做 |
| D | ArkTS 运行时调试器 `harmony_debug` | `hdc fport tcp:<port> ark:<pid>@Debugger` + 裸 WebSocket（恰好六个 Java-WebSocket 头）+ CDP 风格 JSON-RPC（错误放 `result.code`）；源码断点靠 Hvigor Source Map v3；暂停自动通知 | 无 | **高价值高成本**。协议事实已公开在它的 `docs/arkts-debug-recon.md`（48KB），可据此自研；但要求 debug 签名应用、DevEco 不占用通道，验收受环境限制 |
| E | DevEco 调试源取树（padding/margin/border 声明值） | `ark:<pid>@<bundle>` 通道，比 uitest 多声明值 | uitest 只有渲染后属性 | 暂不做：与 D 共用通道，先做 D 的收益更大 |
| F | `.ets` 可编辑 + git 行级标记/blame | 官方 `remote.workspaceFiles.read` 分页；写回保留 EOL/BOM | 只读查看器（0.70.0） | 暂不做：编辑要处理并发写与中文输入法，收益低于 D |

**用户决定（2026-12-08）**：D（ArkTS 调试器）搁置——现有测试机不支持断点调试，验不了的不做；JSON5 不引依赖，`harmony_project` 用自写的宽松解析（注释、尾逗号、单引号、无引号键），配单测。

结论：先 A（工程模型）→ B（ArkWeb DOM）→ C 的 CLT 搜索部分；验收方式统一为「真机 + 真实工程，跑不通写未验证」。

## 参考调研：ui-ux-pro-max 技能（2026-12-08）

用户在 `C:\Users\wuwei\WorkBuddy\2026-12-08-14-51-46\ui-ux-pro-max-skill` 有一份通用 UI/UX 技能（32MB，含 `scripts/search.py` 本地检索、80 种风格、194 套配色、141 条 UX 规范、`references/pro-rules.md` 交付清单）。

**不能直接装**：它是 Python + 独立数据目录的技能，23 个技术栈里**没有 ArkUI/ArkTS**，单位是 pt/dp、规则假设 Web/iOS/Android 生态；我们的插件是零依赖 Node bundle。

**可融合的部分**（自写一份 `skills/harmony-uiux.md`，3–4KB，与现有四个技能同风格）：
- 交付前清单（无障碍、触控热区、对比度、深色模式、图标一致、状态反馈）→ 去掉平台专属单位，改写成 ArkUI 可执行项（`accessibilityText`、`hitTestBehavior`、`$r('app.color.*')`、`animateTo` 时长）。
- 具体数值不抄它的：以离线文档为准（`docs op=search "点击热区"` / `"对比度"` / `"动效时长"`），查不到就标注「待核对」，不编数字。
- 技能里注明来源与边界：需要更广的设计检索时再读它的 `references/quick-reference.md`，不引入 Python 依赖。

**顺带可做（低成本高价值）**：`ui op=audit`——用 `ui dump` 的 bounds 检查「可点击控件热区 < 40vp」「同一页面字号/圆角种类过多」这类可判定项，只报不报错；真机可验。
