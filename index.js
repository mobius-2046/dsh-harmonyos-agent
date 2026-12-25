import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createCodeRoutes } from './lib/coderoutes.js'
import { createLogRoutes } from './lib/hilog.js'
import { createSettingsRoutes } from './lib/settingsroutes.js'
import { createTreeRoutes } from './lib/treeroutes.js'
import { nodeHandlerForRoute } from './lib/httpadapter.js'
import { harmonyPreset } from './lib/preset.js'
import { createHarmonyTools } from './lib/tools.js'

/**
 * The HarmonyOS skills shipped with this bundle.
 *
 * Each entry is registered on the Host skill registry as an in-memory
 * ("runtime") skill. Flat skills carry only their body; directory skills
 * also point `resourceBase` at their shipped directory so relative
 * references and assets resolve. The markdown files keep their YAML
 * frontmatter so the same directory can later be pointed at by
 * `@deepseek-ai/dsh-skill-filesystem` (customSkillDirs) without edits.
 */
export const SKILLS = [
  {
    file: './skills/harmony-project.md',
    name: 'harmony-project',
    description:
      'HarmonyOS Stage-model project layout and the configuration files to read before changing ArkTS code (app.json5, module.json5, build-profile.json5, main_pages.json).',
    whenToUse:
      'Working in an existing HarmonyOS project: locating a module, adding a page or ability, declaring permissions, or diagnosing resource and routing errors. 鸿蒙工程结构、找模块、加页面/Ability、声明权限、资源或路由报错时。',
  },
  {
    file: './skills/harmony-arkts.md',
    name: 'harmony-arkts',
    description:
      'ArkTS static-language rules and ArkUI state-management decorators, plus the fixes for the compiler errors this ruleset produces.',
    whenToUse:
      'Writing or reviewing .ets code, or fixing ArkTS type errors such as object literals without a declared type, implicit any, or decorator misuse. 写 .ets、修 ArkTS 类型错误、状态管理装饰器用错时。',
  },
  {
    file: './skills/harmony-build-deploy.md',
    name: 'harmony-build-deploy',
    description:
      'Decision table for the harmony tool (build / run / devices / deploy / logs), the hvigorw and hdc commands behind it, artifact paths, signing, and the runtime pitfalls that produce opaque failures.',
    whenToUse:
      'Building a HAP, installing to a device or emulator, wiring signing, reading hilog after a failed run, or when a build/install fails with an opaque error. 编译不过、构建失败、装不上、真机签名报错、闪退要看日志时。',
  },
  {
    file: './skills/harmony-uiux.md',
    name: 'harmony-uiux',
    description:
      'ArkUI 界面评审标准：断点与栅格、尺寸与字号、8vp 间距、对比度、40vp 触控热区、加载/空/错误三态，以及用 harmony ui op=dump 量 bounds 的做法。实现窗口沉浸式/响应式布局时按其路由转对应实现技能。',
    whenToUse:
      '写或评审 ArkUI 界面、用户说界面难用/太挤/字太小，或要判断按钮热区够不够大时；做沉浸式/响应式实现时先转 hmos-* 技能。',
  },
  {
    file: './skills/harmony-ohpm.md',
    name: 'harmony-ohpm',
    description:
      'ohpm dependency management for HarmonyOS: registry configuration, install/lockfile behaviour, workspace and .har/.tgz dependencies, and the fixes for the failures that actually happen.',
    whenToUse:
      'Adding or upgrading a dependency, a missing @ohos/@kit import, ohpm install failures, lockfile or registry problems, or vendored .har packages. 装依赖、ohpm install 失败、找不到包、registry 或 lockfile 冲突时。',
  },
  {
    file: './skills/hmos-window-immersive/SKILL.md',
    directory: true,
    name: 'hmos-window-immersive',
    description:
      '鸿蒙窗口沉浸式接入（按需加载）：状态栏/导航条显隐、安全区避让（avoidArea 查询与监听）、内容延伸至系统栏/挖孔、系统栏样式、组件级与窗口级沉浸方案选型。',
    whenToUse:
      '仅在用户明确提到沉浸式状态栏/全屏、状态栏或导航条显隐、安全区/avoidArea、挖孔避让、系统栏样式、自由窗口标题栏，或需要选组件级/窗口级沉浸方案时加载。普通空页面、静态页面布局不要加载。',
  },
  {
    file: './skills/hmos-multidevice-screen-window-size/SKILL.md',
    directory: true,
    name: 'hmos-multidevice-screen-window-size',
    description:
      '鸿蒙多设备响应式与自适应布局（按需加载）：断点体系、GridRow/GridCol、重复/分栏/挪移/缩进布局、windowSizeChange、EasyGo 平行视界、应用内分屏、多设备资源与截断溢出修复。',
    whenToUse:
      '仅在用户明确需要响应式/自适应布局、断点、分栏、折叠屏/平板/2in1 适配、EasyGo、应用内分屏、窗口尺寸变化监听，或截断/溢出/错位等布局异常修复时加载。普通空页面、静态单页布局不要加载；加载后按技能正文的 DSH 按需读取规则，只读主场景所需的最少参考文档。',
  },
]

const SOURCE = 'dsh-harmonyos-agent'

/** Drop a leading YAML frontmatter block; the body is what the model reads. */
function stripFrontmatter(raw) {
  return raw.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '')
}

// `agentPresets` is declared here, not reached through `ctx.inject`: cordis
// refuses `ctx.agentPresets` on a fiber that never declared the service, and
// this plugin's whole point is to register its preset as soon as it loads.
export const inject = ['skills', 'tools', 'agentPresets']

export function apply(ctx) {
  for (const skill of SKILLS) {
    const filePath = fileURLToPath(new URL(skill.file, import.meta.url))
    const raw = readFileSync(filePath, 'utf8')
    const content = stripFrontmatter(raw)
    const registration = {
      name: skill.name,
      description: skill.description,
      whenToUse: skill.whenToUse,
      content,
      source: SOURCE,
      path: filePath,
    }
    if (skill.directory) {
      registration.resourceBase = { kind: 'directory', path: fileURLToPath(new URL('.', new URL(skill.file, import.meta.url))) }
    }
    ctx.effect(() => ctx.skills.register(registration))
  }

  for (const tool of createHarmonyTools(ctx)) {
    ctx.effect(() => ctx.tools.register(tool))
  }

  // Mode entry points. `/plan` (enter) and `/goal` come from their own plugins;
  // these two only make the third mode and the current state explicit, because
  // "exit plan mode" was previously a tool the model had to choose.
  ctx.inject(['commands', 'planMode', 'goals'], (modeCtx) => {
    modeCtx.effect(() => modeCtx.commands.register({
      definitionId: 'dsh-harmonyos-agent/build',
      name: 'build',
      description: '退出 plan 模式，开始改动与构建（Leave plan mode）',
      input: { hint: '' },
      handler: (invocation) => {
        const state = modeCtx.planMode.get(invocation.agent)
        const wasActive = state.active || state.pending === true
        if (!wasActive) {
          return {
            kind: 'success',
            text: '已在 build 模式：直接描述要改什么即可。\n需要先出方案用 /plan；需要跨轮推进用 /goal <目标>。',
          }
        }
        const outcome = modeCtx.planMode.set(invocation.agent, false)
        const text = {
          committed: '已退出 plan 模式。现在进入 build：描述要改什么，或让我用 harmony run 构建 → 装机 → 抓日志。',
          queued: '已排队退出 plan 模式，下一条消息生效（当前这轮还在跑）。',
          cancelled: '已取消挂起的「进入 plan」，当前就是 build。',
          noop: '本来就不在 plan 模式。',
        }[outcome] ?? `已请求退出 plan 模式（${outcome}）。`
        return { kind: 'success', text }
      },
    }))


    // A goal without a stop condition turns into an endless "keep going".
    // /goal refuses to create one unless the line says how completion is
    // observed and how it is verified, so the round driver has something to
    // test against instead of re-reading its own intent.
    const STOP_CRITERIA = /(?:完成判据|验收标准|判定条件)\s*[:：]/u
    const VERIFY_STEP = /(?:验证方式|验证方法|验证命令|怎么验证)\s*[:：]/u

    modeCtx.effect(() => modeCtx.commands.register({
      definitionId: 'dsh-harmonyos-agent/goal',
      name: 'goal',
      description: '用带完成判据与验证方式的目标开始跨轮推进（Start a goal with a stop condition）',
      input: { hint: '<目标>；完成判据：<可观察结果>；验证方式：<命令>' },
      handler: (invocation) => {
        const raw = String(invocation.rawInput ?? '').trim()
        const agent = invocation.agent
        if (!raw || raw === 'help') {
          return {
            kind: 'success',
            text: [
              '用法：/goal <要达成的目标>；完成判据：<可观察的结果>；验证方式：<命令或检查步骤>',
              '',
              '例：/goal 让 entry 支持深色模式；完成判据：设置页开关切换后首页背景变深；验证方式：harmony run 后在设置页截图对比',
              '',
              '没有完成判据的目标不该自动续跑——那样只会一直「继续」。/goal clear 结束当前目标。',
            ].join('\n'),
          }
        }
        if (raw === 'clear') {
          const goal = modeCtx.goals.get(agent)
          if (!goal) return { kind: 'success', text: '当前没有目标，无需 clear。' }
          modeCtx.goals.clear(agent, { id: goal.id, revision: goal.revision })
          return { kind: 'success', text: `已结束目标：${goal.objective}` }
        }
        if (raw.length < 12) {
          return { kind: 'error', text: '目标太短，至少写清要做什么（12 字以上）以及完成判据与验证方式。' }
        }
        if (raw.length > 1200) {
          return { kind: 'error', text: `目标太长（${raw.length} 字），压到 1200 字以内；细节留在仓库或文档里。` }
        }
        if (!STOP_CRITERIA.test(raw)) {
          return {
            kind: 'error',
            text: '缺「完成判据：」——没有它，自动续跑只是在原地打转。\n补成：/goal <目标>；完成判据：<可观察的结果>；验证方式：<命令>',
          }
        }
        if (!VERIFY_STEP.test(raw)) {
          return { kind: 'error', text: '缺「验证方式：」——完成判据要靠什么命令或检查来确认？例如：harmony run 后在设备上看到 X。' }
        }
        const rounds = Number(/(?:轮次|上限)\s*[:：]\s*(\d{1,2})/u.exec(raw)?.[1] ?? 12)
        const maxGoalRounds = Math.min(Math.max(rounds, 1), 40)
        try {
          const view = modeCtx.goals.create(agent, { objective: raw, maxGoalRounds })
          return {
            kind: 'success',
            text: [
              `已建立目标（最多 ${maxGoalRounds} 轮自动推进）：${raw}`,
              '每轮结束前对照「完成判据」判断是否可以收尾；达成后用 complete 结束，不要靠「看起来差不多了」。',
              '/mode 查看状态，/goal clear 结束。',
            ].join('\n'),
          }
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          return { kind: 'error', text: `没能建立目标：${message}\n若已有进行中的目标，先 /goal clear 或把它推进完。` }
        }
      },
    }))

    modeCtx.effect(() => modeCtx.commands.register({
      definitionId: 'dsh-harmonyos-agent/mode',
      name: 'mode',
      description: '查看当前的 plan / goal / build 状态',
      input: { hint: '' },
      handler: (invocation) => {
        const plan = modeCtx.planMode.get(invocation.agent)
        const goal = modeCtx.goals.get(invocation.agent)
        const planOn = plan.active || plan.pending === true
        const name = planOn ? 'plan（只读调研，用 exit_plan_mode 提交方案）' : goal?.phase === 'active' ? 'goal（跨轮自动推进）' : 'build（直接改代码并验证）'
        const lines = [`当前模式：${name}`, `plan: ${planOn ? 'on' : 'off'}${plan.pending === undefined ? '' : `（等待应用：${plan.pending}）`}`]
        lines.push(goal ? `goal: ${goal.phase} — ${goal.objective}${goal.activation === 'disarmed' ? '（已解除自动续跑，需 resume）' : ''}` : 'goal: 未设置')
        lines.push('', '切换：/plan 进入只读规划；/build 退出规划；/goal <目标> 开始跨轮推进；/goal clear 结束。')
        return { kind: 'success', text: lines.join('\n') }
      },
    }))
  })

  // The preset itself. It is registered through the Host `agentPresets` service
  // instead of a Loader row: the registry mounts the child plugins inside the
  // harness's own module tree, so `@deepseek-ai/*` resolves against the running
  // release. A Loader row would resolve them through the profile directory,
  // which does not carry the harness packages. See lib/preset.js.
  ctx.inject(['agentPresets'], (presetCtx) => {
    let dispose
    let disposed = false
    const warn = (error) => {
      const message = error instanceof Error ? error.message : String(error)
      presetCtx.logger?.warn?.(`harmony preset: ${message}`)
    }
    try {
      presetCtx.effect(() => () => {
        disposed = true
        const unregister = dispose
        dispose = undefined
        unregister?.()
      })
      // `register` resolves with a disposer once the preset either mounts or its
      // diagnostic settles; a broken preset stays visible in the roster instead
      // of taking this plugin down, so a reload never bricks the harness.
      presetCtx.agentPresets.register(harmonyPreset).then((unregister) => {
        if (disposed) unregister()
        else dispose = unregister
      }).catch(warn)
    } catch (error) {
      warn(error)
    }
  })

  // The panel's data path. The Client half (client.js) is a page module and
  // cannot spawn hdc, so the Host serves plain HTTP resource routes under
  // `/api/harmony/*`. We register on `webServer` (the browser carrier) rather
  // than `connection.fetch`: on DSH 0.3.0-rc.1 the latter only reached the
  // `/api` mux for transport-owned shapes and answered our GETs with a bare
  // 400. `webServer` takes a `resource(request) => Response`, which is exactly
  // what the route factories already return.
  const harmonyRoutes = () => [
    ...createLogRoutes(),
    ...createCodeRoutes(),
    ...createSettingsRoutes(),
    ...createTreeRoutes(),
  ]

  ctx.inject(['webServer'], (webCtx) => {
    const server = webCtx.get('webServer')
    const warn = (error) => {
      const message = error instanceof Error ? error.message : String(error)
      webCtx.logger?.warn?.(`harmony routes: ${message}`)
    }
    if (typeof server?.register !== 'function') {
      warn(new Error('webServer.register is unavailable'))
      return
    }
    for (const route of harmonyRoutes()) {
      try {
        // `register` returns the disposer; `effect` ties it to this fiber so a
        // plugin reload removes the routes instead of stacking duplicates.
        // The webserver's `resource` routes only answer GET/HEAD (the carrier
        // checks before reaching the route). POST routes therefore register as
        // a node `handler`; lib/httpadapter.js adapts one to the other.
        const resourceOnly = route.methods.every((method) => method === 'GET' || method === 'HEAD')
        const resource = async (request) => {
          if (!route.methods.includes(request.method)) {
            return new Response('method not allowed', {
              status: 405,
              headers: { allow: route.methods.join(', ') },
            })
          }
          // The carrier answers a throwing resource with an empty 400, which
          // tells the reader nothing. Convert the throw into a JSON body so
          // the page shows the real message instead of a status code.
          try {
            return await route.fetch(request)
          } catch (error) {
            const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error)
            warn(error)
            return new Response(JSON.stringify({ ok: false, error: `${route.path}: ${message}` }), {
              status: 500,
              headers: { 'content-type': 'application/json; charset=utf-8' },
            })
          }
        }
        webCtx.effect(() => server.register({
          kind: 'exact',
          path: route.path,
          auth: 'required',
          ...(resourceOnly ? { resource } : { handler: nodeHandlerForRoute(route, warn) }),
        }), `harmony: ${route.path}`)
      } catch (error) {
        warn(error)
      }
    }
  })
}
