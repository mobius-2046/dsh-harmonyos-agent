import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, basename, dirname } from 'node:path'
import { runCommand } from './exec.js'
import { collectDevicesInfo } from './deviceinfo.js'
import { createBudget } from './budget.js'
import { waitUntil } from './wait.js'
import { assertEventually, assertUi, formatAssertRow, uiFingerprint } from './uiassert.js'
import { listMarkdown, locateDocs, lookupApi, readDoc, searchDocs } from './docs.js'
import { buildIndex, indexStatus, searchIndex, sqliteAvailable } from './docindex.js'
import { apiLevels, checkApiCompat, formatApiCompat, listSources } from './apicheck.js'
import { explain } from './errorcodes.js'
import { describePreferences, normalizePreferences } from './preferences.js'
import { readSettings, resolveKnowledge, settingsPath, writeSettings } from './settings.js'
import { acquireBuildLock, activeHvigorProcesses, describeHolder, lockPath, releaseBuildLock } from './lock.js'
import { formatLogSummary, summarizeLogs } from './logsummary.js'
import { buildUiTree } from './uitree.js'
import { formatBytes, formatEntry, parseDuKb, parseLsListing } from './remotefs.js'
import { checkReadOnlySql, describeDatabase, formatRows, queryDatabase } from './db.js'
import { formatTraceSummary, summarizeTrace } from './trace.js'
import { attributeFailure } from './attribute.js'
import { classifyHdcServer, formatHdcServer, recycleHdcServer, sampleHdcServer } from './hdcwatch.js'
import { absoluteMaterials, foreignProfileOwner, pickSignInput, signingReport, verifyApp } from './signing.js'
import { getLastDevice, setLastDevice } from './selection.js'
import { clearStaged, loadStaged, saveStaged } from './staging.js'
import { formatAssertMatrixRow, formatMatrixRow, parseAssertMatrix, parseDeviceMatrix } from './devicematrix.js'
import { analyzeAffectedModules } from './affected.js'
import {
  CdpSession,
  chooseSocket,
  clickAt,
  describeTargets,
  domExpression,
  findFreePort,
  formatDomTree,
  formatHit,
  hitExpression,
  parseDevtoolsSockets,
  settle,
  unsafeExpression,
} from './webview.js'
import { formatProjectModel, parseJson5Loose, readProjectModel } from './projectmodel.js'
import { explainResolution,
  canIsolateHvigorHome,
  resolveHvigorIsolation,
  findHaps,
  prepareHvigorHome,
  findProject,
  resolveHdc,
  resolveHvigorw,
  runningHdcServer,
  resolveOhpm,
  toolchainEnv,
  resolveSignTool,
  resolveJava,
} from './locate.js'

const MAX_ERRORS = 12

/** Read a file, treating "missing" and "unreadable" the same. */
function readIfExists(path) {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return ''
  }
}

/**
 * Best-effort parse of hvigor output into structured entries.
 *
 * The shapes handled here come from real hvigor output:
 *   `> hvigor ERROR: 00304004 Not Found`
 *   `Error Message: Hvigor config file ... does not exist.`
 *   `* Try the following:` followed by `  > ...` hint lines
 * plus `path:line:column` references, which is how ArkTS reports the source
 * position of a diagnostics entry.
 *
 * @param {string[]} lines merged output.
 * @returns {{ errors: Array<Record<string, string|number>>, hints: string[] }}
 */
/**
 * The host serialises whatever a tool returns, and it refuses values that are not
 * lossless JSON. `undefined` properties (which JS lets us build freely), BigInt
 * from sqlite and Date objects all blow up there with "value is not lossless
 * JSON" — a failure that only shows up in the real host, never in the tests.
 * Sanitise once at the boundary instead of remembering to omit fields.
 */
export function jsonSafe(value) {
  if (value === undefined) return null
  if (value === null) return null
  if (typeof value === 'bigint') return value <= Number.MAX_SAFE_INTEGER && value >= Number.MIN_SAFE_INTEGER ? Number(value) : value.toString()
  if (typeof value === 'number') return Number.isFinite(value) ? value : String(value)
  if (typeof value === 'string' || typeof value === 'boolean') return value
  if (value instanceof Date) return value.toISOString()
  if (Array.isArray(value)) return value.map((item) => jsonSafe(item))
  if (typeof value === 'object') {
    const out = {}
    for (const [key, item] of Object.entries(value)) {
      if (item === undefined) continue
      out[key] = jsonSafe(item)
    }
    return out
  }
  return String(value)
}

export function parseHvigorOutput(lines) {
  const errors = []
  const hints = []
  let pending

  for (let index = 0; index < lines.length; index += 1) {
    // ANSI SGR codes can prefix any line; exec.js strips them, this keeps the
    // parser correct for callers that pass raw output.
    const line = lines[index].replace(/\u001b\[[0-9;]*m/g, '').trimEnd()
    const trimmed = line.trim()

    if (/^\* Try the following/i.test(trimmed)) {
      pending = undefined
      for (const later of lines.slice(index + 1)) {
        const hint = /^>\s*(.+)$/.exec(later.trim())
        if (hint) hints.push(hint[1])
        else if (later.trim() !== '') break
      }
      continue
    }

    const hvigor = /^>\s*hvigor ERROR:\s*(?:(\d{6,8})\s+)?(.*)$/i.exec(trimmed)
    if (hvigor) {
      pending = { source: 'hvigor', code: hvigor[1] ?? '', message: hvigor[2] }
      errors.push(pending)
      continue
    }

    const detail = /^Error Message:\s*(.*)$/i.exec(trimmed)
    if (detail) {
      if (pending && pending.message === '') pending.message = detail[1]
      else if (pending) pending.detail = detail[1]
      else errors.push({ source: 'hvigor', code: '', message: detail[1] })
      continue
    }
  }

  // `path:line:column` positions reported next to an error keyword.
  const seen = new Set(errors.map((e) => `${e.message}|${e.detail ?? ''}`))
  for (const raw of lines) {
    if (!/error/i.test(raw)) continue
    const match = /((?:[A-Za-z]:)?[^\s"']*?\.(?:ets|ts|tsx|js|json5?)):(\d+):(\d+)/.exec(raw)
    if (!match) continue
    const key = `${match[1]}:${match[2]}:${match[3]}`
    if (seen.has(key)) continue
    seen.add(key)
    errors.push({ source: 'arkts', code: '', message: raw.trim(), file: match[1], line: Number(match[2]), column: Number(match[3]) })
  }

  return { errors: errors.slice(0, MAX_ERRORS), hints: hints.slice(0, 8) }
}

/**
 * Lines that ohpm / hdc / npm print instead of the hvigor `ERROR:` shape.
 * Without these a failed `ohpm install` or `hdc install` came back with an
 * empty `errors` array, and the model was left guessing from the tail.
 */
const FOREIGN_ERRORS = [
  { source: 'ohpm', test: (line) => /^(?:ohpm\s+)?(?:ERROR|Error)[:\s]/.test(line) },
  { source: 'ohpm', test: (line) => /^(?:npm\s+)?ERR!/.test(line) },
  { source: 'hdc', test: (line) => /^\[Fail\]/i.test(line) },
  { source: 'hdc', test: (line) => /^(?:error|Error):\s*(?:failed to install|device (?:not found|offline)|no devices?)/i.test(line) },
]

/**
 * Parse merged tool output: hvigor diagnostics plus the ohpm/hdc error shapes.
 * @param {string[]} lines merged stdout/stderr lines.
 * @returns {{ errors: Array<Record<string, string|number>>, hints: string[] }}
 */
export function parseOutput(lines) {
  const base = parseHvigorOutput(lines)
  const errors = [...base.errors]
  const seen = new Set(errors.map((e) => e.message))

  for (const raw of lines) {
    const line = raw.replace(/\u001b\[[0-9;]*m/g, '').trim()
    if (line === '') continue
    const hit = FOREIGN_ERRORS.find((pattern) => pattern.test(line))
    if (!hit || seen.has(line)) continue
    seen.add(line)
    errors.push({ source: hit.source, code: '', message: line })
    if (errors.length >= MAX_ERRORS) break
  }

  return { errors, hints: base.hints }
}

/**
 * Format parsed errors for a tool result.
 * @param {Array<Record<string, string|number>>} errors parsed entries.
 * @returns {string}
 */
function formatErrors(errors) {
  return errors.map((error) => {
    const where = error.file ? ` (${error.file}:${error.line}:${error.column})` : ''
    const code = error.code ? `[${error.code}] ` : ''
    const detail = error.detail ? `\n    ${error.detail}` : ''
    return `- ${code}${error.message}${where}${detail}`
  }).join('\n')
}

/**
 * Read a Cordis service without throwing when it was not injected.
 *
 * `ctx.planMode` on a plugin that did not declare `planMode` does not return
 * `undefined` — Cordis throws `cannot get property "planMode" without inject`,
 * which turned every tool call into an error the first time the plan guard ran
 * against the real host instead of the empty ctx the tests use.
 * @param {object} ctx plugin context.
 * @param {string} name service name.
 * @returns {any} the service, or undefined.
 */
function serviceOf(ctx, name) {
  try {
    return ctx?.[name]
  } catch {
    return undefined
  }
}
/**
 * The session working directory, falling back to the process directory.
 * @param {object} ctx plugin context.
 * @param {object} exec tool execution context.
 * @returns {string}
 */
function workingDir(ctx, exec) {
  try {
    const session = exec?.agent?.session
    const directory = serviceOf(ctx, 'workingDirectory')
    if (session && directory) return directory.get(session)
  } catch {}
  return process.cwd()
}

/**
 * hdc treats "D:/x/y.hap" as a relative path and answers "no such file", with
 * a note that it resolved it under the current directory. Anything with a drive
 * letter and forward slashes has to reach it with backslashes.
 *
 * @param {unknown} value a path a caller passed in.
 * @returns {unknown} the same path, with separators hdc understands.
 */
export function nativePath(value) {
  if (typeof value !== 'string') return value
  return /^[A-Za-z]:[\\/]/.test(value) ? value.replace(/\//g, '\\') : value
}

/**
 * Resolve the project root from an explicit path or the session directory.
 * @param {object} ctx plugin context.
 * @param {object} exec tool execution context.
 * @param {string|undefined} explicit caller-supplied path.
 * @returns {string}
 */
/** Preferences as the user saved them; invalid rows are already dropped. */
function preferences() {
  return normalizePreferences(readSettings()).values
}

function projectRoot(ctx, exec, explicit) {
  const saved = preferences().projectDir
  const start = explicit ? resolve(explicit) : saved !== '' ? resolve(saved) : workingDir(ctx, exec)
  const found = findProject(start)
  if (!found) {
    throw new Error(`不是 HarmonyOS 工程：从 ${start} 向上没有找到 build-profile.json5。请传 projectDir，或在工程目录内运行。`)
  }
  return found
}

/**
 * Wrap a property map into the object-root JSON Schema the registry sends to
 * the model provider verbatim.
 *
 * `ctx.tools.register()` does not apply `defineTool`'s authoring DSL; a raw
 * registration's `parameters` is already expected to be JSON Schema. Emitting
 * the DSL here produced a schema without `type: "object"` and made every
 * request fail with `Invalid schema for function 'harmony_build': schema must be
 * a JSON Schema of 'type: "object"', got 'type: null'`.
 *
 * @param {Record<string, object>} properties field schemas by name.
 * @param {string[]} required names the caller must supply.
 * @returns {object} object-root JSON Schema.
 */
/**
 * Turn a failed stage into something a person reads in one screen: the stage,
 * the first real error, and the next action. The full log goes to a file beside
 * it, so the model can quote details only when it actually needs them instead of
 * flooding the conversation with 200 lines of hvigor output.
 */
export function failureBrief({ stage, artifact, log, device, bundleName, exitCode }) {
  const lines = Array.isArray(log) ? log : String(log ?? '').split(/\r?\n/)
  const parsed = parseOutput(lines)
  const top = parsed.errors.slice(0, 3).map((entry) => entry.message)
  if (top.length === 0) {
    const tail = lines.map((line) => line.trim()).filter(Boolean).slice(-3)
    top.push(...(tail.length > 0 ? tail : ['（输出里没有可识别的错误行）']))
  }
  const attribution = attributeFailure({ stage, lines, errors: parsed.errors })
  const label = { build: '构建', install: '安装', launch: '启动', runtime: '运行' }[stage] ?? stage
  const brief = [
    `失败要点（${label}${typeof exitCode === 'number' ? `，exit=${exitCode}` : ''}）`,
    artifact ? `- 产物：${artifact}` : '',
    device ? `- 设备：${device}` : '',
    bundleName ? `- 应用：${bundleName}` : '',
    `- 首个错误：${top[0]}`,
    top.length > 1 ? `- 其他错误：${top.slice(1).join('；')}` : '',
    `- 下一步：${attribution.action}`,
  ].filter(Boolean)
  let file = ''
  try {
    const dir = join(tmpdir(), 'dsh-harmony-failures')
    mkdirSync(dir, { recursive: true })
    file = join(dir, `${new Date().toISOString().replace(/[:.]/g, '-')}-${stage}.md`)
    writeFileSync(file, `# ${brief[0]}\n\n${brief.slice(1).join('\n')}\n\n## 完整输出\n\n\`\`\`\n${lines.join('\n')}\n\`\`\`\n`, 'utf8')
  } catch {
    // A missing report file must not hide the failure itself.
    file = ''
  }
  return { brief: brief.join('\n'), detail: lines.join('\n'), file, attribution }
}

function objectSchema(properties, required = []) {
  // Mirrors the shape the shipped tools put on the wire: an object root, a
  // property map, and an optional string array. No `additionalProperties`,
  // since the provider's function-calling subset is narrower than full JSON
  // Schema and the built-in tools omit it.
  return {
    type: 'object',
    properties,
    ...(required.length > 0 ? { required } : {}),
  }
}

/**
 * Whether the project declares a usable signing configuration.
 *
 * Real HarmonyOS projects keep `signingConfigs` at the project level with a
 * `material` block (certpath / profile / storeFile). When it is missing the
 * build still succeeds but only an `-unsigned.hap` comes out, and installing
 * that on a real device fails with an opaque signature error.
 *
 * @param {string} projectDir project root.
 * @returns {{ configured: boolean|null, reason: string }}
 */
export function signingState(projectDir) {
  const text = readIfExists(join(projectDir, 'build-profile.json5'))
  if (text === '') return { configured: null, reason: '读不到 build-profile.json5' }
  const at = text.indexOf('"signingConfigs"')
  if (at < 0) return { configured: false, reason: 'build-profile.json5 没有 signingConfigs 段' }
  const slice = text.slice(at, at + 4000)
  const end = slice.indexOf(']')
  const block = end >= 0 ? slice.slice(0, end + 1) : slice
  const configured = /"(?:material|certpath|certPath|storeFile|profile)"\s*:/i.test(block)
  const paths = [...block.matchAll(/"(?:certpath|certPath|profile|storeFile)"\s*:\s*"([^"]+)"/g)].map((match) => match[1])
  return {
    configured,
    reason: configured ? '已配置签名' : 'signingConfigs 为空',
    foreignOwner: configured ? foreignProfileOwner(paths) : null,
  }
}

/** Drop JSON5 comments; build-profile.json5 keeps disabled modules commented out. */
function stripComments(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
}

/**
 * Infer the launch target from the project's own config files.
 * Only used when the caller does not pass bundleName / ability.
 *
 * Real projects keep disabled modules commented out inside `modules`, and a
 * naive `"srcPath"` match picked `./DebugEntry` on a real project, so the
 * comments are stripped and the entry-type module is preferred by name.
 *
 * @param {string} projectDir project root.
 * @returns {{ bundleName?: string, ability?: string, moduleDir: string }}
 */
export function inferTarget(projectDir) {
  const app = stripComments(readIfExists(join(projectDir, 'AppScope', 'app.json5')))
  const bundleName = /"bundleName"\s*:\s*"([^"]+)"/.exec(app)?.[1]

  const profile = stripComments(readIfExists(join(projectDir, 'build-profile.json5')))
  const section = profile.slice(Math.max(profile.indexOf('"modules"'), 0))
  const modules = []
  for (const match of section.matchAll(/"name"\s*:\s*"([^"]+)"[\s\S]{0,200}?"srcPath"\s*:\s*"([^"]+)"/g)) {
    modules.push({ name: match[1], srcPath: match[2] })
  }
  const dir = modules.find((item) => item.name === 'entry')?.srcPath ?? modules[0]?.srcPath ?? './entry'

  const moduleJson = stripComments(readIfExists(join(projectDir, dir, 'src', 'main', 'module.json5')))
  const ability = /"mainElement"\s*:\s*"([^"]+)"/.exec(moduleJson)?.[1]
    ?? /"abilities"\s*:\s*\[[\s\S]*?"name"\s*:\s*"([^"]+)"/.exec(moduleJson)?.[1]
  return { bundleName, ability, moduleDir: dir }
}

/**
 * Ask hdc for the connected targets.
 * @param {object} exec tool execution context.
 * @returns {Promise<{ devices: Array<{ id: string }>, tail: string[] }>}
 */
/**
 * One line per device for the `devices` action: model, id, and the fields the
 * badge also shows, with every absent field skipped instead of printed empty.
 */
export function formatDeviceLine(info) {
  const parts = []
  if (typeof info.model === 'string') parts.push(info.model)
  parts.push(info.id)
  if (typeof info.apiVersion === 'number') parts.push(`API ${info.apiVersion}`)
  if (typeof info.batteryLevel === 'number') parts.push(`电量 ${info.batteryLevel}%`)
  if (typeof info.chargingStatus === 'string') {
    const status = info.chargingStatus.toLowerCase()
    parts.push(status === 'charging' ? '充电中' : (status === 'full' ? '已充满' : (status === 'discharging' ? '放电中' : info.chargingStatus)))
  }
  if (typeof info.batteryTempC === 'number') parts.push(`${info.batteryTempC}°C`)
  if (typeof info.memoryTotalMb === 'number' && typeof info.memoryAvailableMb === 'number') {
    const gb = (mb) => (mb / 1024).toFixed(1)
    parts.push(`内存 ${gb(info.memoryTotalMb - info.memoryAvailableMb)}/${gb(info.memoryTotalMb)}G`)
  }
  if (typeof info.storageUsedPercent === 'number') parts.push(`存储 ${info.storageUsedPercent}%`)
  return parts.join(' · ')
}

async function listDevices(exec, options = {}) {
  const hdc = resolveHdc()
  const result = await runCommand(hdc.command, ['list', 'targets'], { timeoutMs: options.timeoutMs ?? 30_000, signal: exec?.signal })
  const devices = []
  for (const line of result.lines) {
    const id = line.trim()
    if (id === '' || /^\[?empty\]?$/i.test(id) || /^list of/i.test(id)) continue
    devices.push({ id })
  }
  return { devices, tail: result.lines.slice(-10) }
}

/**
 * Capture a bounded hilog window, optionally filtered.
 * @param {object} exec tool execution context.
 * @param {{ device?: string, bundleName?: string, seconds?: number }} args
 * @returns {Promise<{ lines: string[], captured: number, seconds: number }>}
 */
/**
 * Filter hilog lines by a plain substring or a `/regex/` pattern.
 *
 * The tool runs on a device's raw hilog stream, where the useful line is one of
 * thousands; filtering on the host keeps the device command unchanged and lets
 * the caller re-ask with a different needle without re-capturing.
 *
 * @param {string[]} lines captured lines.
 * @param {string|undefined} filter substring, or `/regex/` for a pattern.
 * @returns {string[]} matching lines.
 */
export function filterLogLines(lines, filter) {
  const needle = String(filter ?? '').trim()
  if (!needle) return lines
  const regex = /^\/(.*)\/([gimsuy]*)$/.exec(needle)
  if (regex) {
    try {
      const pattern = new RegExp(regex[1], regex[2].includes('i') ? regex[2] : `${regex[2]}i`)
      return lines.filter((line) => pattern.test(line))
    } catch {
      // An invalid regex is more likely a plain string containing slashes.
    }
  }
  const lowered = needle.toLowerCase()
  return lines.filter((line) => line.toLowerCase().includes(lowered))
}

/**
 * Keep only the lines a single process wrote.
 *
 * hilog lines look like `11-11 09:28:48.928  2862  9973 I C015b0/NETSTACK ...`:
 * date, time, pid, tid. Continuation lines (stack traces, pretty-printed JSON)
 * have no header, so they inherit the decision of the line above — dropping
 * them would cut a stack trace in half.
 */
export function filterByPid(lines, pid) {
  const wanted = String(pid)
  const kept = []
  let keep = false
  for (const line of lines) {
    const head = line.trim().split(/\s+/)
    const isRecord = /^\d{2}-\d{2}$/.test(head[0] ?? '') && /^\d{2}:\d{2}:\d{2}/.test(head[1] ?? '')
    if (isRecord) keep = head[2] === wanted
    if (keep) kept.push(line)
  }
  return kept
}

/**
 * Resolve the pid of the running app from `ps -ef`.
 * @returns {Promise<number|undefined>} undefined when the app is not running.
 */
async function appPid(exec, device, bundleName) {
  if (!bundleName) return undefined
  const hdc = resolveHdc()
  const target = device ? ['-t', device] : []
  const result = await runCommand(hdc.command, [...target, 'shell', 'ps -ef'], {
    timeoutMs: 20_000,
    signal: exec?.signal,
  })
  for (const line of result.lines) {
    if (!line.includes(bundleName)) continue
    const fields = line.trim().split(/\s+/)
    const pid = Number(fields[1])
    if (Number.isFinite(pid) && pid > 0) return pid
  }
  return undefined
}

async function captureLogs(exec, args) {
  const hdc = resolveHdc()
  const target = args.device ? ['-t', args.device] : []
  const seconds = Math.min(Math.max(args.seconds ?? 6, 1), 60)
  const result = await runCommand(hdc.command, [...target, 'shell', 'hilog'], {
    timeoutMs: seconds * 1000,
    signal: exec?.signal,
  })
  const all = result.lines.filter((line) => line.trim() !== '')

  // A bundle name is not a hilog field, so matching it as a substring used to
  // drop most of the app's own output (its tag is the process abbreviation, not
  // the package id). Resolving the pid once and filtering the pid column keeps
  // the app's lines and removes the system noise around them.
  let pid = Number.isFinite(args.pid) ? args.pid : undefined
  let scope = 'all'
  if (!pid && args.bundleName && args.appOnly !== false) {
    pid = await appPid(exec, args.device, args.bundleName)
    scope = pid ? 'pid' : 'substring'
  } else if (pid) {
    scope = 'pid'
  }

  const scoped = pid
    ? filterByPid(all, pid)
    : args.bundleName
      ? all.filter((line) => line.toLowerCase().includes(args.bundleName.toLowerCase()))
      : all
  const matched = filterLogLines(scoped, args.filter)
  return {
    lines: matched.slice(-200),
    captured: matched.length,
    scanned: all.length,
    scopeCount: scoped.length,
    seconds,
    filter: args.filter ?? null,
    pid: pid ?? null,
    scope,
  }
}

/** Log lines that usually mean the app died or never came up. */
const CRASH_SIGNAL = /(?:FATAL|JS ERROR|jscrash|SIGSEGV|Unhandled|Error message:|cannot find module|Exception:)/i

/**
 * Screenshot one device and pull it next to the other run artifacts.
 *
 * `snapshot_display` writes a JPEG inside the device; the file is pulled and
 * the remote copy removed, because `/data/local/tmp` is shared by every app on
 * the device and stale shots are indistinguishable from fresh ones later.
 *
 * @param {object} exec tool execution context.
 * @param {{ device: string, label?: string }} args
 * @returns {Promise<{ ok: boolean, path: string|null, width?: number, height?: number, tail: string[] }>}
 */
async function captureScreenshot(exec, { device, label }) {
  const hdc = resolveHdc()
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
  const remote = `/data/local/tmp/harmony-${stamp}.jpeg`
  const shot = await runCommand(hdc.command, ['-t', device, 'shell', `snapshot_display -f ${remote}`], {
    timeoutMs: 30_000,
    signal: exec?.signal,
  })
  const text = shot.lines.join('\n')
  const size = /width:\s*(\d+),\s*height:\s*(\d+)/.exec(text)
  const dir = join(tmpdir(), 'dsh-harmony-shots')
  mkdirSync(dir, { recursive: true })
  const local = join(dir, `${(label || device).replace(/[^\w.-]+/g, '_')}-${stamp}.jpeg`)
  const pull = await runCommand(hdc.command, ['-t', device, 'file', 'recv', remote, local], {
    timeoutMs: 60_000,
    signal: exec?.signal,
  })
  await runCommand(hdc.command, ['-t', device, 'shell', `rm -f ${remote}`], { timeoutMs: 15_000, signal: exec?.signal })
  const ok = /success/i.test(text) && existsSync(local)
  return { ok, path: ok ? local : null, width: size ? Number(size[1]) : undefined, height: size ? Number(size[2]) : undefined, tail: pull.lines.slice(-5) }
}

/**
 * Start, stop, clear data or uninstall one app.
 *
 * @param {object} exec tool execution context.
 * @param {{ device: string, op: string, bundleName: string, ability?: string }} args
 * @returns {Promise<{ ok: boolean, commandLine: string, tail: string[] }>}
 */
async function controlApp(exec, { device, op, bundleName, ability }) {
  const hdc = resolveHdc()
  const shell = {
    start: ability ? `aa start -a ${ability} -b ${bundleName}` : `aa start -b ${bundleName}`,
    stop: `aa force-stop ${bundleName}`,
    clear: `bm clean -d -n ${bundleName}`,
    uninstall: `bm uninstall -n ${bundleName}`,
  }[op]
  if (!shell) throw new Error(`unsupported app operation: ${op}`)
  const run = await runCommand(hdc.command, ['-t', device, 'shell', shell], { timeoutMs: 60_000, signal: exec?.signal })
  const text = run.lines.join('\n')
  // `bm`/`aa` report failures in the text, not always in the exit code.
  const ok = run.exitCode === 0 && !/error|fail|not found/i.test(text)
  return { ok, commandLine: `hdc -t ${device} shell ${shell}`, tail: run.lines.slice(-6) }
}

/**
 * Ask a device whether a bundle is installed and which version it carries.
 *
 * `bm dump -n <bundle>` prints `bundle:` and then a JSON blob; version fields
 * sit at a fixed indentation. A missing bundle prints an `error:` line but the
 * process still exits 0, so the text decides — checking the exit code alone
 * would report every uninstalled app as installed.
 *
 * @param {object} exec tool execution context.
 * @param {{device: string, bundleName: string}} args target device and bundle.
 * @returns {Promise<object>} installation state, version and distribution type.
 */
async function queryApp(exec, { device, bundleName }) {
  const hdc = resolveHdc()
  const commandLine = `hdc -t ${device} shell bm dump -n ${bundleName}`
  const run = await runCommand(hdc.command, ['-t', device, 'shell', `bm dump -n ${bundleName}`], {
    timeoutMs: 60_000,
    signal: exec?.signal,
  })
  const state = parseBundleDump(run.lines.join('\n'))
  return { ok: true, bundleName, commandLine, ...state, tail: run.lines.filter((line) => line.trim()).slice(-3) }
}

/**
 * Parse the text `bm dump -n <bundle>` prints into an installation state.
 *
 * Kept pure so the field layout can be tested without a device: a missing
 * bundle prints `error: failed to get information…` and carries no `codePath`,
 * while an installed one always does.
 *
 * @param {string} text combined stdout of `bm dump -n <bundle>`.
 * @returns {object} `{installed, versionName, versionCode, distributionType, firstInstallTime, updateTime}`.
 */
export function parseBundleDump(text) {
  const source = String(text ?? '')
  if (!/"codePath"\s*:\s*"/.test(source)) return { installed: false }
  const pick = (pattern) => source.match(pattern)?.[1] ?? ''
  const firstInstall = Number(pick(/"firstInstallTime":\s*(\d{13})/))
  const updated = Number(pick(/"updateTime":\s*(\d{13})/))
  return {
    installed: true,
    versionName: pick(/^\s{8}"versionName":\s*"([^"]*)"/m),
    versionCode: pick(/^\s{8}"versionCode":\s*(\d+)/m),
    distributionType: pick(/"appDistributionType":\s*"([^"]*)"/),
    firstInstallTime: Number.isFinite(firstInstall) && firstInstall > 0 ? firstInstall : undefined,
    updateTime: Number.isFinite(updated) && updated > 0 ? updated : undefined,
  }
}

/**
 * Pull the current UI tree from a device.
 *
 * `uitest dumpLayout` writes JSON on the device; reading it back with `cat`
 * avoids a `file recv` round trip and leaves nothing to clean up if the pull
 * fails halfway.
 *
 * @param {object} exec tool execution context.
 * @param {string} device target id.
 * @returns {Promise<object|null>} parsed tree, or null when the dump failed.
 */
async function dumpUiTree(exec, device) {
  const hdc = resolveHdc().command
  // `uitest dumpLayout` sometimes exits 0 while writing an empty or
  // half-written tree — usually during a window transition. Retrying once
  // costs 250 ms and turns a false "this screen has nothing on it" into the
  // real tree; if both attempts are empty the parsed (empty) tree is returned
  // so callers report "0 nodes" instead of "could not read".
  let lastTree = null
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const remote = `/data/local/tmp/harmony-ui-${Date.now()}-${attempt}.json`
    const dump = await runCommand(hdc, ['-t', device, 'shell', 'uitest', 'dumpLayout', '-p', remote], { timeoutMs: 60_000, signal: exec?.signal })
    if (dump.exitCode === 0) {
      const cat = await runCommand(hdc, ['-t', device, 'shell', 'cat', remote], { timeoutMs: 60_000, signal: exec?.signal })
      await runCommand(hdc, ['-t', device, 'shell', 'rm', '-f', remote], { timeoutMs: 30_000, signal: exec?.signal }).catch(() => {})
      const text = cat.lines.join('\n')
      const start = text.indexOf('{')
      if (start !== -1) {
        try {
          const tree = JSON.parse(text.slice(start))
          if (flattenUi(tree).length > 0) return tree
          lastTree = tree
        } catch {
          // truncated JSON: treat like an empty dump and try again
        }
      }
    }
    if (attempt === 0) await new Promise((resolve) => setTimeout(resolve, 250))
  }
  return lastTree
}

/** Parse a `[x1,y1][x2,y2]` bounds string into a rect. */
export function parseBounds(bounds) {
  const match = /\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]/.exec(String(bounds ?? ''))
  if (!match) return null
  const [x1, y1, x2, y2] = match.slice(1).map(Number)
  return { x1, y1, x2, y2, x: Math.round((x1 + x2) / 2), y: Math.round((y1 + y2) / 2) }
}

/**
 * Flatten the UI tree into the lines a model can actually read.
 *
 * Only nodes with text or a click handler are kept: the raw tree is ~20k JSON
 * characters where most nodes are layout containers with empty attributes.
 *
 * @param {object} node root node.
 * @param {number} depth current depth.
 * @param {object[]} out accumulator.
 * @returns {object[]} flat nodes.
 */
export function flattenUi(node, depth = 0, out = []) {
  const attributes = node?.attributes ?? {}
  const text = String(attributes.text || attributes.originalText || attributes.description || '').trim()
  const clickable = attributes.clickable === 'true'
  if (text || clickable) {
    out.push({
      depth,
      text,
      type: String(attributes.type || ''),
      clickable,
      id: String(attributes.id || ''),
      visible: attributes.visible !== 'false',
      bounds: parseBounds(attributes.bounds),
      rawBounds: String(attributes.bounds || ''),
    })
  }
  for (const child of node?.children ?? []) flattenUi(child, depth + 1, out)
  return out
}

/** uitest prints "No Error" when the gesture lands; that is a success message. */
function uiOutput(run) {
  return run.lines.join('\n').replace(/No Error/gi, '')
}

function formatUiNode(node) {
  const indent = '  '.repeat(Math.min(node.depth, 8))
  const label = node.text ? ` "${node.text}"` : ''
  const click = node.clickable ? ' ·可点' : ''
  return `${indent}${node.type}${label}${click} ${node.rawBounds}`
}

export function findUiNode(nodes, query) {
  const needle = String(query).trim().toLowerCase()
  if (!needle) return null
  const withBounds = nodes.filter((node) => node.bounds)
  return (
    withBounds.find((node) => node.text.toLowerCase() === needle && node.clickable) ??
    withBounds.find((node) => node.text.toLowerCase() === needle) ??
    withBounds.find((node) => node.text.toLowerCase().includes(needle) && node.clickable) ??
    withBounds.find((node) => node.text.toLowerCase().includes(needle)) ??
    null
  )
}

/**
 * Every visible node whose text contains `query`, for read-only inspection.
 * Exact matches come first, then clickable ones, so the tap target is [0].
 *
 * @param {object[]} nodes flattened UI nodes.
 * @param {string} query text hint.
 * @returns {object[]} matches, best first.
 */
export function findUiNodes(nodes, query) {
  const needle = String(query).trim().toLowerCase()
  if (!needle) return []
  const hits = nodes.filter((node) => node.bounds && node.text && node.text.toLowerCase().includes(needle))
  const exact = (node) => node.text.toLowerCase() === needle
  return [...hits].sort((a, b) => Number(exact(b)) - Number(exact(a)) || Number(b.clickable) - Number(a.clickable))
}

/**
 * Signed HSPs produced under `<module>/build/**\/outputs`.
 *
 * A project split into HSP modules cannot be installed from its entry HAP
 * alone: hdc rejects it with `9568305 ... dependent module does not exist`.
 * The fix is to install the shared packages first, so a failed install retries
 * after staging them. Duplicated copies under `oh_modules` are skipped — they
 * are build inputs, not installable artifacts.
 *
 * @param {string} projectDir project root.
 * @returns {string[]} signed .hsp paths.
 */
function sharedPackages(projectDir) {
  const found = []
  const walk = (dir, depth) => {
    if (depth > 8 || found.length >= 40) return
    let entries
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (entry.name === 'node_modules' || entry.name === 'oh_modules' || entry.name === '.git' || entry.name === '.hvigor') continue
        walk(join(dir, entry.name), depth + 1)
      } else if (/-signed\.hsp$/i.test(entry.name) && !/unsigned/i.test(entry.name)) {
        const full = join(dir, entry.name)
        if (/[\\/]outputs[\\/]/i.test(full) && !found.includes(full)) found.push(full)
      }
    }
  }
  walk(projectDir, 0)
  return found
}

/**
 * Names of modules declared as `type: "shared"` in the project.
 *
 * A shared module with no signed `.hsp` on disk is the real reason behind an
 * opaque `9568305 dependent module does not exist` at install time: the device
 * asks for a module nobody built. `assembleHsp` silently skips such modules
 * when it is interrupted (for example by a concurrent DevEco build), so the
 * build result should say which ones are missing instead of letting the
 * install failure look like a device problem.
 *
 * @param {string} projectDir project root.
 * @returns {string[]} shared module names.
 */
function declaredSharedModules(projectDir) {
  const text = readIfExists(join(projectDir, 'build-profile.json5'))
  if (!text) return []
  const clean = stripComments(text)
  const names = []
  // Pair each "srcPath" with the "name" of the object that owns it. A forward
  // scan from "name" is wrong here: every module's targets[].name is "default",
  // so the regex would report "default" for the next module's srcPath.
  const pattern = /"srcPath"\s*:\s*"([^"]+)"/g
  let match
  while ((match = pattern.exec(clean))) {
    const srcPath = match[1]
    if (!srcPath.startsWith('./')) continue
    const ownerStart = clean.lastIndexOf('{', match.index)
    const owner = clean.slice(ownerStart === -1 ? 0 : ownerStart, match.index)
    const nameMatch = /"name"\s*:\s*"([^"]+)"/g
    let last = null
    let found
    while ((found = nameMatch.exec(owner))) last = found[1]
    if (!last || names.includes(last)) continue
    const moduleJson = readIfExists(join(projectDir, srcPath.slice(2), 'src/main/module.json5'))
    if (moduleJson && /"type"\s*:\s*"shared"/.test(moduleJson)) names.push(last)
  }
  return names
}

/**
 * Same walk as `declaredSharedModules`, but keep where each module lives so the
 * freshness check can look at its sources.
 *
 * @param {string} projectDir project root.
 * @returns {{ name: string, dir: string }[]}
 */
function declaredSharedModuleDirs(projectDir) {
  const text = readIfExists(join(projectDir, 'build-profile.json5'))
  if (!text) return []
  const clean = stripComments(text)
  const out = []
  const pattern = /"srcPath"\s*:\s*"([^"]+)"/g
  let match
  while ((match = pattern.exec(clean))) {
    const srcPath = match[1]
    if (!srcPath.startsWith('./')) continue
    const ownerStart = clean.lastIndexOf('{', match.index)
    const owner = clean.slice(ownerStart === -1 ? 0 : ownerStart, match.index)
    const nameMatch = /"name"\s*:\s*"([^"]+)"/g
    let last = null
    let found
    while ((found = nameMatch.exec(owner))) last = found[1]
    if (!last || out.some((entry) => entry.name === last)) continue
    const moduleDir = join(projectDir, srcPath.slice(2))
    const moduleJson = readIfExists(join(moduleDir, 'src/main/module.json5'))
    if (moduleJson && /"type"\s*:\s*"shared"/.test(moduleJson)) out.push({ name: last, dir: moduleDir })
  }
  return out
}

/**
 * The newest signed HAP, but only when it is newer than every source file.
 *
 * Re-running hvigor to learn nothing changed costs a minute on a large
 * project; `run` uses this to skip straight to install + launch.
 *
 * @param {string} projectDir project root.
 * @returns {{ hap: string, hapMs: number, sourceMs: number } | null}
 */
export function freshArtifact(projectDir) {
  const haps = findHaps(projectDir).filter((entry) => /-signed\.hap$/i.test(entry.path))
  if (haps.length === 0) return null
  const newest = haps.reduce((best, entry) => (entry.modifiedMs >= best.modifiedMs ? entry : best))
  const sourceMs = newestFileMs(projectDir)
  if (newest.modifiedMs < sourceMs) return null
  return { hap: newest.path, hapMs: newest.modifiedMs, sourceMs }
}

const HSP_SOURCE_SKIP = new Set(['build', '.hvigor', 'oh_modules', 'node_modules', '.preview', '.git', '.idea'])

function newestFileMs(dir, depth = 0) {
  let newest = 0
  if (depth > 8) return newest
  let entries
  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch {
    return newest
  }
  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (HSP_SOURCE_SKIP.has(entry.name)) continue
      newest = Math.max(newest, newestFileMs(join(dir, entry.name), depth + 1))
      continue
    }
    if (!entry.isFile()) continue
    try {
      newest = Math.max(newest, statSync(join(dir, entry.name)).mtimeMs)
    } catch {
      // A file that vanished mid-walk cannot make anything stale.
    }
  }
  return newest
}

/**
 * Are the existing signed HSPs already newer than every shared module's sources?
 *
 * `assembleHsp` on a 23-module project takes four and a half minutes, and it
 * rebuilds everything even when nothing changed. Comparing mtimes lets `hsp:
 * true` mean "make sure they are current" instead of "spend four minutes".
 * A module with no artifact, or any source newer than the oldest artifact,
 * keeps the old behaviour.
 *
 * @param {string} projectDir project root.
 * @returns {{ fresh: boolean, modules: number, missing: string[], newestSourceMs: number, oldestHspMs: number }}
 */
export function hspFreshness(projectDir) {
  const dirs = declaredSharedModuleDirs(projectDir)
  if (dirs.length === 0) return { fresh: false, modules: 0, missing: [], newestSourceMs: 0, oldestHspMs: 0 }
  const byName = new Map()
  for (const file of sharedPackages(projectDir)) {
    byName.set(basename(file).replace(/-default-signed\.hsp$/i, '').toLowerCase(), file)
  }
  const missing = []
  let oldestHspMs = Number.POSITIVE_INFINITY
  let newestSourceMs = 0
  for (const { name, dir } of dirs) {
    const artifact = byName.get(name.toLowerCase())
    if (!artifact) {
      missing.push(name)
      continue
    }
    try {
      oldestHspMs = Math.min(oldestHspMs, statSync(artifact).mtimeMs)
    } catch {
      missing.push(name)
      continue
    }
    newestSourceMs = Math.max(newestSourceMs, newestFileMs(dir))
  }
  return {
    fresh: missing.length === 0 && Number.isFinite(oldestHspMs) && oldestHspMs >= newestSourceMs,
    modules: dirs.length,
    missing,
    newestSourceMs,
    oldestHspMs: Number.isFinite(oldestHspMs) ? oldestHspMs : 0,
  }
}

/**
 * Which shared modules actually need a rebuild, module by module.
 *
 * `hspFreshness` answers "is everything current?"; this answers "which ones are
 * not", so a single edited module costs one module build instead of 23.
 *
 * @param {string} projectDir project root.
 * @returns {{modules: number, stale: {name: string, reason: string}[], fresh: string[]}}
 */
export function staleSharedModules(projectDir) {
  const report = analyzeAffectedModules(projectDir).hsp
  return { modules: report.total, stale: report.stale, fresh: report.fresh }
}

/**
 * Expand a device spec into concrete ids.
 *
 * No spec means "the device I used last, if it is still connected, else the
 * first one" — the memory lives in `selection.js` and is process-scoped.
 * `all` means every connected target, and a comma-separated list pins an
 * explicit set. Unknown ids are reported instead of silently dropped.
 *
 * @param {string[]} connected ids from `hdc list targets`.
 * @param {string|undefined} spec caller-supplied `device`.
 * @param {string|undefined} preferred last device the agent used successfully.
 * @returns {{ ids: string[], unknown: string[], remembered: boolean }}
 */
export function parseTargets(connected, spec, preferred) {
  if (!spec) {
    const remembered = typeof preferred === 'string' && connected.includes(preferred)
    return { ids: [remembered ? preferred : connected[0]].filter(Boolean), unknown: [], remembered }
  }
  if (String(spec).trim().toLowerCase() === 'all') return { ids: [...connected], unknown: [], remembered: false }
  const wanted = String(spec).split(/[,\s]+/).map((id) => id.trim()).filter(Boolean)
  return {
    ids: wanted.filter((id) => connected.includes(id)),
    unknown: wanted.filter((id) => !connected.includes(id)),
    remembered: false,
  }
}

async function resolveTargets(exec, spec) {
  const { devices, tail } = await listDevices(exec)
  return { ...parseTargets(devices.map((device) => device.id), spec, getLastDevice()), tail }
}

/**
 * Install one HAP on one device, staging signed HSPs when the device reports a
 * missing dependent module (9568305).
 *
 * @param {{ command: string }} hdc resolved hdc binary.
 * @param {string} device target id.
 * @param {string} hap signed .hap path.
 * @param {{ projectDir: string }} buildData result of `build()`.
 * @param {object} exec tool execution context.
 * @returns {Promise<{ installed: boolean, staged: object[], lines: string[], exitCode: number|null }>}
 */
/**
 * Order signed HSPs so a module is installed after the modules it depends on.
 *
 * The device rejects an HSP whose dependent module is absent, so any order
 * that ignores dependencies burns one failed install per module (~7 s each).
 *
 * @param {string[]} hsps signed HSP paths.
 * @param {string} projectDir project root.
 * @returns {string[]} the same paths, dependencies first where known.
 */
export function orderSharedByDependency(hsps, projectDir) {
  const declared = declaredSharedModuleDirs(projectDir)
  const nameOf = (hsp) => {
    const base = basename(hsp)
    const known = declared.find((entry) => base.startsWith(`${entry.name}-`))
    return known ? known.name : base.replace(/-default-signed\.hsp$|-signed\.hsp$/i, '')
  }
  const deps = new Map()
  for (const entry of declared) {
    const text = readIfExists(join(entry.dir, 'src', 'main', 'module.json5'))
    const names = [...text.matchAll(/"(?:moduleName|name)"\s*:\s*"([^"]+)"/g)]
      .map((match) => match[1])
      .filter((name) => name !== entry.name)
    deps.set(entry.name, new Set(names))
  }
  const ordered = []
  const seen = new Set()
  const visit = (hsp, guard) => {
    if (seen.has(hsp)) return
    const name = nameOf(hsp)
    if (guard.has(name)) return
    guard.add(name)
    for (const dependency of deps.get(name) ?? []) {
      const match = hsps.find((candidate) => nameOf(candidate) === dependency)
      if (match) visit(match, guard)
    }
    seen.add(hsp)
    ordered.push(hsp)
  }
  for (const hsp of hsps) visit(hsp, new Set())
  return ordered
}

async function installOnDevice(hdc, device, hap, buildData, exec) {
  const installArgs = ['-t', device, 'install', '-r', hap]
  let install = await runCommand(hdc.command, installArgs, { timeoutMs: 180_000, signal: exec?.signal })
  let installed = install.exitCode === 0 && install.lines.some((line) => /success/i.test(line))

  // HSP-split projects: entry alone fails with 9568305 "dependent module does
  // not exist". Stage the signed HSPs and retry the entry HAP until it
  // installs. The device reports one missing module per attempt, and a shared
  // package can depend on another, so this needs several rounds plus an
  // "already installed" set.
  const staged = []
  const stagedOk = new Set()
  let linkLost = false
  // What this device already has from an earlier attempt survives a dropped cable.
  // `deploy hap=<path>` can be called from anywhere: without a project root
  // there is nothing to infer, and inferTarget(undefined) used to throw.
  const bundleName = buildData.projectDir ? inferTarget(buildData.projectDir).bundleName : undefined
  const installText = () => install.lines.join('\n')

  // A previous version of this app on the device makes every HSP fail with
  // "install version not compatible"; the entry is what changed, so clear it
  // once and start over, rather than reporting 23 unrelated failures.
  if (!installed && /9568284|install version not compatible/i.test(installText())) {
    const stale = buildData.projectDir ? inferTarget(buildData.projectDir).bundleName : undefined
    if (stale) {
      await runCommand(hdc.command, ['-t', device, 'uninstall', stale], { timeoutMs: 120_000, signal: exec?.signal })
      install = await runCommand(hdc.command, installArgs, { timeoutMs: 180_000, signal: exec?.signal })
      installed = install.exitCode === 0 && install.lines.some((line) => /success/i.test(line))
    }
  }

  if (!installed && /dependent module does not exist/i.test(installText())) {
    const hsps = buildData.projectDir
      ? orderSharedByDependency(sharedPackages(buildData.projectDir), buildData.projectDir)
      : []
    // Resuming: modules installed before the cable dropped are not sent again.
    const remembered = bundleName ? loadStaged(device, { bundle: bundleName }) : new Set()
    for (const hsp of hsps) {
      if (!remembered.has(hsp)) continue
      stagedOk.add(hsp)
      staged.push({ hap: hsp, ok: true })
    }
    // Each round installs whatever dependencies are already satisfied, so the
    // number of rounds needed is the dependency depth, not a fixed constant.
    for (let attempt = 0; attempt < 8 && !installed; attempt += 1) {
      let progress = false
      for (const hsp of hsps) {
        if (stagedOk.has(hsp)) continue
        const step = await runCommand(hdc.command, ['-t', device, 'install', '-r', hsp], { timeoutMs: 180_000, signal: exec?.signal })
        if (/Device not found or connected|E001005/i.test(step.lines.join('\n'))) {
          // The device dropped off USB mid-staging: every remaining install would
          // fail after its own timeout, which reads as 23 unrelated failures.
          linkLost = true
          break
        }
        const ok = step.exitCode === 0 && /success/i.test(step.lines.join('\n'))
        const entry = staged.find((item) => item.hap === hsp)
        if (ok) {
          stagedOk.add(hsp)
          progress = true
          if (bundleName) saveStaged(device, { bundle: bundleName, haps: stagedOk })
          if (entry) entry.ok = true
          else staged.push({ hap: hsp, ok: true })
        } else if (!entry) {
          const firstError = step.lines.find((line) => /error|fail/i.test(line) && !/^\s*\[Info\]/i.test(line))
          staged.push({ hap: hsp, ok: false, error: firstError?.trim() ?? '' })
        }
      }
      install = await runCommand(hdc.command, installArgs, { timeoutMs: 180_000, signal: exec?.signal })
      installed = install.exitCode === 0 && install.lines.some((line) => /success/i.test(line))
      // The link can die on this retry too, not only on an HSP step.
      if (/Device not found or connected|E001005/i.test(install.lines.join('\n'))) linkLost = true
      if (!progress || linkLost) break
    }
  }
  if (installed) {
    setLastDevice(device)
    // Everything arrived: the next install of this bundle starts from scratch.
    clearStaged(device)
  }
  return {
    installed,
    linkLost,
    staged,
    lines: install.lines,
    exitCode: install.exitCode,
    hint: installed ? undefined : explain(install.lines),
  }
}

/**
 * Launch the app and capture a short log window on one device.
 *
 * @param {{ command: string }} hdc resolved hdc binary.
 * @param {string} device target id.
 * @param {{ bundleName?: string, ability?: string, seconds?: number, exec?: object }} options
 * @returns {Promise<{ started: boolean, startTail: string[], logs: object, signals: string[] }>}
 */
async function launchAndCapture(hdc, device, options) {
  let started = false
  let startTail = []
  if (options.bundleName && options.ability) {
    const start = await runCommand(
      hdc.command,
      ['-t', device, 'shell', 'aa', 'start', '-a', options.ability, '-b', options.bundleName],
      { timeoutMs: 60_000, signal: options.exec?.signal },
    )
    started = start.exitCode === 0 && !/error/i.test(start.lines.join('\n'))
    startTail = start.lines.slice(-8)
  }
  const logs = await captureLogs(options.exec, {
    device,
    bundleName: options.bundleName,
    pid: options.pid,
    appOnly: options.appOnly ?? preferences().logsAppOnly,
    seconds: options.seconds,
    filter: options.filter,
  })
  return { started, startTail, logs, signals: logs.lines.filter((line) => CRASH_SIGNAL.test(line)) }
}

/**
 * Build the single `harmony` tool.
 *
 * Merged from four separate tools (harmony_build / harmony_devices /
 * harmony_deploy / harmony_logs): every tool schema is re-sent on every
 * request, and the four were mostly the same vocabulary, so one entry point
 * with an `action` keeps the surface small while still exposing every step.
 *
 * @param {object} ctx plugin context.
 * @returns {object[]}
 */
/**
 * Newest faultlogger report for a bundle, if the device has one.
 *
 * A crash inside `run` deserves one more hdc round trip: "the process died" is
 * not a diagnosis, while "TypeError at Foo.ets:42" is.
 *
 * @param {object} exec tool execution context (for the abort signal).
 * @param {string} device hdc target id.
 * @param {string} bundleName app whose crash we want.
 * @returns {Promise<{file: string, parsed: object, tail: string[]} | null>}
 */
export async function newestFaultLog(exec, device, bundleName) {
  const hdc = resolveHdc().command
  const dir = '/data/log/faultlog/faultlogger'
  const listing = await runCommand(hdc, ['-t', device, 'shell', 'ls', '-t', dir], { timeoutMs: 20_000, signal: exec?.signal })
  if (listing.exitCode !== 0) return null
  const names = listing.lines.map((line) => line.trim()).filter((line) => /^(?:cppcrash|jscrash|appfreeze)-/.test(line))
  const wanted = bundleName ? names.filter((name) => name.toLowerCase().includes(String(bundleName).toLowerCase())) : names
  if (wanted.length === 0) return null
  const name = wanted[0]
  const body = await runCommand(hdc, ['-t', device, 'shell', 'cat', `${dir}/${name}`], { timeoutMs: 30_000, signal: exec?.signal })
  return { file: name, parsed: parseFaultLog(body.lines.join('\n')), tail: body.lines.slice(-40) }
}

/**
 * Pick the readable fields out of a faultlogger report. The format is stable
 * enough across API versions to look for labelled lines rather than positions.
 * @param {string} text report body.
 * @returns {{ process: string|null, reason: string|null, timestamp: string|null, frames: string[] }}
 */
export function parseFaultLog(text) {
  const lines = String(text ?? '').split(/\r?\n/)
  const pick = (label) => {
    const line = lines.find((entry) => new RegExp(`^${label}\\s*:`, 'i').test(entry.trim()))
    return line ? line.replace(new RegExp(`^${label}\\s*:\\s*`, 'i'), '').trim() : null
  }
  const frames = lines.filter((line) => /^#\d+\s+pc\s/.test(line.trim())).slice(0, 12)
  return {
    process: pick('Process name') ?? pick('Cmdline'),
    reason: pick('Reason') ?? pick('Exception type') ?? lines.find((line) => /^(SIGSEGV|SIGABRT|SIGBUS|TypeError|Error:)/.test(line.trim()))?.trim() ?? null,
    timestamp: pick('Timestamp') ?? pick('Time'),
    frames,
  }
}

/*
 * Which declared shared modules did not produce a signed .hsp?
 *
 * `dependent module does not exist` on install means exactly this: the entry
 * HAP wants an HSP that was never built. Comparing the declaration with the
 * artifacts turns that error into a build the caller can do, instead of a
 * message the user has to translate.
 * @param {Array<{ name: string }>} declared shared modules declared in build-profile.
 * @param {Array<{ file: string }>} produced signed .hsp files found on disk.
 * @returns {string[]} names without an artifact.
 */
export function missingSharedModules(declared, produced) {
  // `sharedPackages()` returns plain paths, but be tolerant of objects so a
  // future change there cannot turn into `undefined.replaceAll` at runtime.
  const have = produced.map((entry) => {
    const full = typeof entry === 'string' ? entry : String(entry?.file ?? entry?.path ?? '')
    return full.replaceAll('\\', '/').split('/').pop() ?? ''
  })
  // `declaredSharedModules()` returns names, not objects: accept both so the
  // caller's shape cannot silently become `undefined.toLowerCase`.
  return declared
    .map((entry) => (typeof entry === 'string' ? entry : String(entry?.name ?? '')))
    .filter((name) => name !== '' && !have.some((file) => file.toLowerCase().startsWith(`${name.toLowerCase()}-`) && file.toLowerCase().endsWith('-signed.hsp')))
}
export function createHarmonyTools(ctx) {
  /** @type {(args: object, exec: object) => Promise<{ ok: boolean, summary: string, data: object }>} */
  async function build(args, exec) {
    const prefs = preferences()
    // Preferences fill only what the call left empty: an explicit argument always wins.
    if (args.timeoutMs === undefined) args = { ...args, timeoutMs: prefs.buildTimeoutMin * 60_000 }
    if (args.isolateHome === undefined && prefs.hvigorCache !== 'auto') args = { ...args, isolateHome: prefs.hvigorCache === 'isolated' }
    const projectDir = projectRoot(ctx, exec, args.projectDir)
    const hvigorw = resolveHvigorw(projectDir)
    const product = args.product ?? 'default'
    const mode = args.mode ?? 'debug'
    const common = ['--mode', 'module', '-p', `product=${product}`, '-p', `buildMode=${mode}`]
    // Sharing ~/.hvigor is faster: the IDE keeps it warm, and a second cold copy
    // cost ~40 s per switch on a 23-module project. Isolation is only the fallback
    // for sessions that cannot write there.
    const isolation = resolveHvigorIsolation({ requested: args.isolateHome })
    const env = toolchainEnv(isolation.isolated)
    const signal = exec?.signal

    // Two invocations rather than one multi-task call: `-p module=` filters the
    // task scope, so a shared-module build needs its own run without that flag.
    const runs = []
    let hspMissing = []
    let hspReused = null
    let hspPartial = null
    let hapReused = null
    let hapPartial = null
    let hapReusedArtifacts = []
    const startedAt = Date.now()
    // Two of our own builds against one project would interleave inside
    // `.hvigor` and leave half-written artifacts; refuse the second one instead
    // of letting it corrupt the first.
    const lock = acquireBuildLock(projectDir)
    if (!lock.ok) {
      return {
        ok: false,
        summary: `这个工程已有一个构建在进行（${describeHolder(lock.holder)}），本次没有再启动。等它结束再试；如果确定那个进程已经不在了，删掉 ${lock.path} 后重试。`,
        data: { stage: 'build-locked', lock: lock.path, holder: lock.holder },
      }
    }
    // Our own lock only serialises *this* tool. A build started from DevEco holds
    // an exclusive handle on `.hvigor/outputs/build-logs/build.log`, and a second
    // hvigor then sits watching that file until its timeout — ten minutes of
    // nothing, with a log tail that looks like work is happening.
    const foreign = activeHvigorProcesses()
    if (foreign.length > 0) {
      try { releaseBuildLock(lock.path) } catch { /* already gone */ }
      const pids = foreign.map((row) => `${row.pid}${row.since ? `（${row.since} 起）` : ''}`).join('、')
      return {
        ok: false,
        summary: `DevEco 或另一个 hvigor 正在构建（进程 ${pids}），本次没有再启动——两个 hvigor 会互相等 build.log 直到超时。先在 DevEco 里停止构建，或等它结束再试。`,
        data: { stage: 'build-locked', source: 'foreign-hvigor', processes: foreign },
      }
    }
    try {
    // Incremental HAP selection: when no module was pinned and the build is
    // not `clean`/`fastCompile`, rebuild only HAP modules whose own or
    // transitive dependency sources moved. `run` relies on this to avoid
    // re-assembling unaffected feature/entry modules.
    const incremental = !args.clean && !args.fastCompile && !args.module
    const affected = incremental ? analyzeAffectedModules(projectDir) : null
    const assembleHap = (extra) => runCommand(hvigorw.command, ['assembleHap', ...common, ...extra, ...(args.fastCompile ? ['--hot-compile'] : []), '--no-daemon'], {
      cwd: projectDir,
      timeoutMs: args.timeoutMs ?? 600_000,
      env,
      signal,
    })
    if (!incremental || affected.hap.total === 0 || affected.unknownTypes.length > 0 || affected.hap.stale.length >= affected.hap.total) {
      runs.push(await assembleHap(args.module ? ['-p', `module=${args.module}@default`] : []))
    } else if (affected.hap.stale.length === 0) {
      hapReused = affected.hap
      hapReusedArtifacts = affected.modules.filter((module) => affected.hap.fresh.includes(module.name) && module.artifact).map((module) => module.artifact)
    } else if (affected.hap.stale.length <= Math.max(1, Math.floor(affected.hap.total / 2))) {
      hapPartial = { rebuilt: [], reused: affected.hap.fresh.length }
      for (const module of affected.hap.stale) {
        const once = () => assembleHap(['-p', `module=${module.name}@default`])
        let result = await once()
        if (result.exitCode !== 0 && result.lines.some((line) => /EBUSY/.test(line))) {
          await new Promise((resolve) => setTimeout(resolve, 3000))
          result = await once()
        }
        runs.push(result)
        hapPartial.rebuilt.push({ name: module.name, ok: result.exitCode === 0 })
      }
    } else {
      runs.push(await assembleHap([]))
    }
    if (args.hsp) {
      // Four and a half minutes of `assembleHsp` buys nothing when every shared
      // module's artifact is already newer than its sources. `clean` opts out.
      const freshness = hspFreshness(projectDir)
      const stale = staleSharedModules(projectDir)
      if (freshness.fresh && !args.clean) {
        hspReused = freshness
      } else if (!args.clean && stale.stale.length > 0 && stale.stale.length <= Math.max(1, Math.min(4, Math.floor(stale.modules / 2)))) {
        // Only a few modules changed: rebuild those, leave the rest alone. A
        // module build still pays hvigor's startup, so this wins only while the
        // stale set stays small — the length guard above is that check.
        hspPartial = { rebuilt: [], reused: stale.fresh.length }
        for (const module of stale.stale) {
          const once = () =>
            runCommand(hvigorw.command, ['assembleHsp', ...common, '-p', `module=${module.name}@default`, '--no-daemon'], {
              cwd: projectDir,
              timeoutMs: args.timeoutMs ?? 600_000,
              env,
              signal,
            })
          let result = await once()
          if (result.exitCode !== 0 && result.lines.some((line) => /EBUSY/.test(line))) {
            await new Promise((resolve) => setTimeout(resolve, 3000))
            result = await once()
          }
          runs.push(result)
          hspPartial.rebuilt.push({ name: module.name, ok: result.exitCode === 0 })
        }
      } else {
        const run = () => runCommand(hvigorw.command, ['assembleHsp', ...common, '--no-daemon'], {
          cwd: projectDir,
          timeoutMs: args.timeoutMs ?? 600_000,
          env,
          signal,
        })
        let hspRun = await run()
        // A hvigor that is already running (DevEco Studio's build or its daemon)
        // holds `.hvigor/outputs/build-logs/build.log` open. The second invocation
        // then dies with EBUSY before compiling anything, so one retry after the
        // other writer settles is the difference between "build failed" and a
        // finished HSP set.
        if (hspRun.exitCode !== 0 && hspRun.lines.some((line) => /EBUSY/.test(line))) {
          await new Promise((resolve) => setTimeout(resolve, 3000))
          hspRun = await run()
        }
        runs.push(hspRun)
      }

      // An interrupted `assembleHsp` leaves some shared modules without an
      // artifact; the device then reports "dependent module does not exist" for
      // whatever depends on them. Say it here, where the build result is read.
      const built = new Set(sharedPackages(projectDir).map((path) => basename(path).replace(/-default-signed\.hsp$/i, '')))
      const missing = declaredSharedModules(projectDir).filter((name) => !built.has(name))
      if (missing.length) hspMissing = missing
    }
    } finally {
      releaseBuildLock(lock.path)
    }
    const result = {
      lines: runs.flatMap((run) => run.lines),
      exitCode: runs.find((run) => run.exitCode !== 0)?.exitCode ?? 0,
      timedOut: runs.some((run) => run.timedOut),
      durationMs: Date.now() - startedAt,
      commandLine: runs.map((run) => run.commandLine).join(' && '),
    }

    const parsed = parseOutput(result.lines)
    const hints = [...parsed.hints]
    if (result.lines.some((line) => /EPERM|operation not permitted/i.test(line))) {
      hints.push('hvigor 写不了用户目录（沙箱限制）。设 isolateHome: true 重试：它会改用隔离的 HVIGOR_USER_HOME，并从真实目录复制 pnpm；工程本身也必须在可写区域内。')
    }
    if (result.lines.some((line) => /EBUSY: resource busy or locked/i.test(line))) {
      hints.push('hvigor 的 `.hvigor/outputs/build-logs/build.log` 被另一个 hvigor 进程占用（常见于 DevEco Studio 正在构建，或它的守护进程没退）。等它结束或关掉 DevEco 里的构建后重试；本工具已自动重试过一次。')
    }
    // 00303208 is hvigor's "where is the SDK" error, and it names a file the
    // project does not have yet. Say what to put in it — a fresh checkout of any
    // sample project hits this before it hits anything else.
    if (result.lines.some((line) => /00303208|Unable to find 'sdk\.dir'|OHOS_BASE_SDK_HOME/i.test(line))) {
      hints.push(`工程缺 SDK 位置：在 ${join(projectDir, 'local.properties')} 里写一行 sdk.dir=<SDK 根目录>（斜杠或反斜杠都行），或设环境变量 OHOS_BASE_SDK_HOME 指向同一目录。DevEco Studio 打开工程时会自己生成这个文件。`)
    }
    if (/install pnpm/i.test(result.lines.join('\n'))) {
      hints.push('隔离 home 里没有可复用的 pnpm wrapper，hvigor 试图自行安装而失败（其 Windows 引导路径本身有问题）。确认真实 ~/.hvigor/wrapper/tools 存在，或改回 isolateHome: false。')
    }

    // Only artifacts this run produced: a stale .hap from an earlier build
    // would otherwise be reported as the result of a failed compile.
    const builtAt = Date.now() - result.durationMs - 2000
    const produced = hapReused
      ? hapReusedArtifacts.map((path) => ({ path, modifiedMs: 0 }))
      : findHaps(projectDir).filter((hap) => hap.modifiedMs >= builtAt)
    const artifacts = produced.map((hap) => hap.path)
    const signed = artifacts.some((path) => /signed/i.test(path) && !/unsigned/i.test(path))
    const signing = signingState(projectDir)
    if (artifacts.length > 0 && !signed) {
      hints.push(signing.configured
        ? '只产出了 unsigned HAP。检查 signingConfigs 里的 certpath/profile 是否与 bundleName 匹配。'
        : '只产出了 unsigned HAP：工程没有可用的 signingConfigs。真机安装会失败；在 DevEco Studio 的 Project Structure → Signing Configs 里勾选自动签名，再重新构建。')
    }
    if (result.lines.some((line) => /parse profile prop check error|signature verification failed/i.test(line))) {
      hints.push('签名校验失败：bundleName 必须与 .p7b profile 里的包名一致，证书与设备也要匹配。')
    }
    if (hspMissing.length > 0) {
      hints.push(`有 ${hspMissing.length} 个 shared 模块没有 signed HSP 产物：${hspMissing.join('、')}。装包时会报「dependent module does not exist」；通常是 assembleHsp 被并发构建打断，关掉 DevEco 的构建后重跑 hsp: true。`)
    }
    // Numeric codes from hvigor/hdc carry no meaning on their own; the shared
    // table adds the concrete next action when the output contains one.
    for (const hint of explain(result.lines)) {
      if (!hints.includes(hint)) hints.push(hint)
    }

    const ok = result.exitCode === 0 && !result.timedOut
    const lines = [
      ok
        ? `构建成功（${Math.round(result.durationMs / 1000)}s）${signed ? '，已签名' : artifacts.length > 0 ? '，未签名' : ''}`
        : `构建失败${result.timedOut ? '（超时被杀）' : ''}，exit=${result.exitCode ?? 'null'}`,
      `工程：${projectDir}`,
    ]
    // Say which cache strategy ran: it explains a 40 s difference between two
    // otherwise identical builds.
    lines.push(`hvigor 缓存：${isolation.isolated ? '隔离' : '共用'}（${isolation.reason}）`)
    if (hspReused) {
      lines.push(`shared 产物：已是最新（${hspReused.modules} 个模块的 HSP 比源码新，跳过 assembleHsp；要强制重建加 clean: true）`)
    }
    if (hspPartial) {
      const done = hspPartial.rebuilt.filter((item) => item.ok)
      const failed = hspPartial.rebuilt.filter((item) => !item.ok)
      lines.push(
        `shared 产物：只重建了 ${done.length}/${hspPartial.rebuilt.length} 个变化的模块（${hspPartial.reused} 个复用）` +
          (done.length ? `：${done.map((item) => item.name).join('、')}` : '') +
          (failed.length ? `；失败：${failed.map((item) => item.name).join('、')}` : ''),
      )
      if (failed.length) lines.push(`  （失败的模块可用 clean: true 全量重建）`)
    }
    if (hapReused) {
      lines.push(`HAP 产物：已是最新（${hapReused.total} 个模块的 HAP 比源码及依赖新，跳过 assembleHap；要强制重建加 clean: true）`)
    }
    if (hapPartial) {
      const done = hapPartial.rebuilt.filter((item) => item.ok)
      const failed = hapPartial.rebuilt.filter((item) => !item.ok)
      lines.push(
        `HAP 产物：只重建了 ${done.length}/${hapPartial.rebuilt.length} 个受影响的模块（${hapPartial.reused} 个复用）` +
          (done.length ? `：${done.map((item) => item.name).join('、')}` : '') +
          (failed.length ? `；失败：${failed.map((item) => item.name).join('、')}` : ''),
      )
      if (failed.length) lines.push(`  （失败的模块可用 clean: true 全量重建）`)
    }
    if (ok && artifacts.length > 0) lines.push(`本次产物：\n${artifacts.map((p) => `- ${p}`).join('\n')}`)
    if (ok && artifacts.length === 0) lines.push('构建返回成功，但没有发现本次新生成的 .hap（检查 product / module 参数是否指向真实目标）。')
    if (parsed.errors.length > 0) lines.push(`错误：\n${formatErrors(parsed.errors)}`)
    if (hints.length > 0) lines.push(`提示：\n${hints.map((h) => `- ${h}`).join('\n')}`)
    if (!ok && parsed.errors.length === 0) lines.push(`输出尾部：\n${result.lines.slice(-40).join('\n')}`)

    return {
      ok,
      summary: lines.join('\n\n'),
      data: {
        projectDir,
        isolation: { isolated: isolation.isolated, reason: isolation.reason },
        command: result.commandLine,
        exitCode: result.exitCode ?? -1,
        timedOut: result.timedOut,
        durationMs: result.durationMs,
        artifacts,
        signed,
        signingConfigured: signing.configured,
        errors: parsed.errors,
        hints,
        sharedModulesMissing: hspMissing,
        hspReused: hspReused ? { modules: hspReused.modules, newestSourceMs: hspReused.newestSourceMs, oldestHspMs: hspReused.oldestHspMs } : null,
        hapReused: hapReused ? { modules: hapReused.total, fresh: hapReused.fresh } : null,
        hapPartial: hapPartial ? { rebuilt: hapPartial.rebuilt, reused: hapPartial.reused } : null,
        outputTail: result.lines.slice(-40),
      },
    }
  }

  /**
   * ArkTS type-check only: runs the compiler task hvigor uses before packaging,
   * so no signing and no HAP assembler. In a large project this is about half
   * the wall time of a full build, which is what makes an edit/check loop
   * practical. It still writes build intermediates, so plan mode refuses it.
   */
  async function compile(args, exec) {
    const projectDir = projectRoot(ctx, exec, args.projectDir)
    const hvigorw = resolveHvigorw(projectDir)
    const product = args.product ?? 'default'
    const mode = args.mode ?? 'debug'
    // Sharing ~/.hvigor is faster: the IDE keeps it warm, and a second cold copy
    // cost ~40 s per switch on a 23-module project. Isolation is only the fallback
    // for sessions that cannot write there.
    const isolation = resolveHvigorIsolation({ requested: args.isolateHome })
    const env = toolchainEnv(isolation.isolated)
    const startedAt = Date.now()
    // The task lives on a module, so an unqualified run fails with a bare
    // "task not found". Fall back to the entry module the app actually starts.
    const module = args.module ?? (() => {
      const target = inferTarget(projectDir)
      return target?.moduleDir ? basename(target.moduleDir) : undefined
    })()
    const run = await runCommand(hvigorw.command, [
      '--mode', 'module',
      ...(module ? ['-p', `module=${module}@default`] : []),
      '-p', `product=${product}`,
      '-p', `buildMode=${mode}`,
      'default@CompileArkTS',
      '--no-daemon',
    ], { cwd: projectDir, timeoutMs: args.timeoutMs ?? 600_000, env, signal: exec?.signal })

    const parsed = parseOutput(run.lines)
    const plain = run.lines.map((line) => line.replace(/\u001b\[[0-9;]*m/g, ''))
    const warnings = plain.filter((line) => /^WARN\b|ArkTS:WARN/i.test(line.trim())).length
    const ok = run.exitCode === 0 && !run.timedOut
    const seconds = Math.round((Date.now() - startedAt) / 1000)
    const lines = [
      ok
        ? `编译通过（仅 ArkTS 类型检查，${seconds}s）${warnings > 0 ? `，${warnings} 条警告` : ''}`
        : `编译失败${run.timedOut ? '（超时被杀）' : ''}，exit=${run.exitCode ?? 'null'}`,
      `工程：${projectDir}`,
    ]
    if (parsed.errors.length > 0) lines.push(`错误：\n${formatErrors(parsed.errors)}`)
    if (!ok && parsed.errors.length === 0) lines.push(`输出尾部：\n${run.lines.slice(-40).join('\n')}`)

    return {
      ok,
      summary: lines.join('\n\n'),
      data: {
        projectDir,
        module,
        command: run.commandLine,
        exitCode: run.exitCode ?? -1,
        timedOut: run.timedOut,
        durationMs: Date.now() - startedAt,
        warnings,
        errors: parsed.errors,
      },
    }
  }

  /**
   * Sync ohpm dependencies (`ohpm install --all`). DevEco does this on save;
   * from a tool call it is needed after oh-package.json5 changes, and its own
   * failures (registry auth, missing local .har) are much clearer here than the
   * ArkTS "cannot find module" that shows up at build time instead.
   */
  async function deps(args, exec) {
    // A wrong projectDir or a missing DevEco install should read as a result,
    // not as a thrown stack the model has to interpret.
    let projectDir
    let ohpm
    try {
      projectDir = projectRoot(ctx, exec, args.projectDir)
      ohpm = resolveOhpm()
    } catch (error) {
      return {
        ok: false,
        summary: `依赖安装没有执行：${error?.message ?? error}\n\n传 projectDir 指向含 build-profile.json5 的工程根；ohpm 来自 DevEco Studio 的 tools/ohpm。`,
        data: { stage: 'resolve', error: String(error?.message ?? error) },
      }
    }
    const startedAt = Date.now()
    const run = await runCommand(ohpm.command, ['install', '--all'], {
      cwd: projectDir,
      timeoutMs: args.timeoutMs ?? 600_000,
      signal: exec?.signal,
    })

    const plain = run.lines.map((line) => line.replace(/\u001b\[[0-9;]*m/g, ''))
    const warnings = plain
      .map((line) => line.trim())
      .filter((line) => /^ohpm WARN:/i.test(line))
    const parsed = parseOutput(plain)
    const ok = run.exitCode === 0 && !run.timedOut && parsed.errors.length === 0
    const seconds = Math.max(1, Math.round((Date.now() - startedAt) / 1000))

    const lines = [
      ok
        ? `依赖安装完成（ohpm install --all，${seconds}s）${warnings.length > 0 ? `，${warnings.length} 条警告` : ''}`
        : `依赖安装失败${run.timedOut ? '（超时被杀）' : ''}，exit=${run.exitCode ?? 'null'}`,
      `工程：${projectDir}`,
    ]
    if (warnings.length > 0) {
      // These are mostly "the dependency key does not match the package name",
      // which builds fine but bites when someone later greps for the real name.
      const shown = warnings.slice(0, 3).map((line) => line.replace(/^ohpm WARN:\s*/i, '').replace(/\u001b\[[0-9;]*m/g, ''))
      lines.push(`警告：\n${shown.map((line) => `- ${line}`).join('\n')}${warnings.length > shown.length ? `\n- …另有 ${warnings.length - shown.length} 条` : ''}`)
    }
    if (parsed.errors.length > 0) lines.push(`错误：\n${formatErrors(parsed.errors)}`)
    if (!ok && parsed.errors.length === 0) lines.push(`输出尾部：\n${plain.slice(-30).join('\n')}`)

    return {
      ok,
      summary: lines.join('\n\n'),
      data: {
        projectDir,
        command: run.commandLine,
        exitCode: run.exitCode ?? -1,
        timedOut: run.timedOut,
        durationMs: Date.now() - startedAt,
        warnings: warnings.length,
        errors: parsed.errors,
      },
    }
  }


  const tool = {
    name: 'harmony',
    description: 'The single entry point for HarmonyOS app work. action=build compiles a HAP with hvigorw and returns hvigor/ArkTS diagnostics plus produced .hap paths; action=compile runs only the ArkTS type check (faster, no packaging or signing); action=run does build → install → launch → capture logs in one call (action=reload is the same loop with the --hot-compile flag, which skips most of the full assembly) and reports which stage failed, or runs a per-device plan with matrix="id=run;id=install" so each device does only its part; action=devices lists hdc targets; action=deploy installs (and optionally starts) a HAP; action=logs captures a bounded hilog window and, given a bundleName, narrows it to the pid of that app; action=screenshot saves a device screenshot to a local file and returns its path; action=app starts, force-stops, clears data or uninstalls the app; action=doctor checks hdc, device, SDK, hvigorw, signing, shared-module artifacts and ohpm in one pass; action=sign reports the signing config, material files and certificate validity before a build makes you wait; action=deps runs ohpm install --all and reports registry/local-dependency failures; action=ui reads the on-screen tree (op=dump), finds controls without tapping (op=find), waits for text (op=wait), asserts the screen (op=assert, accept several devices to check the same expectation on each), or taps/types/presses keys by text (op=tap/input/key/swipe); action=file pulls a device file to the host or pushes a host file to the device (op=pull/send); action=crash reads the newest faultlogger report (jscrash/cppcrash/appfreeze), optionally filtered by bundleName, and extracts process/reason/stack; action=docs searches a configured offline API docs tree (op=search), reads a hit (op=read), reports which API level introduced a symbol from the SDK d.ts files (op=api), or configures the roots (op=config dir=/sdk=); op=compat checks project @ohos/@kit imports against its compileSdkVersion. deploy/run/logs/screenshot/app accept device="all" or a comma-separated list to work on several devices at once; ui op=assert accepts the same to run one expectation on every device and returns a per-device table, or matrix="id=文字;id=文字" when each device should show something different. Refuses build/compile/run/deploy/app while plan mode is active (read-only). Prefer action=run after editing .ets files.',
    parameters: objectSchema({
      action: { type: 'string', enum: ['build', 'compile', 'deps', 'run', 'reload', 'devices', 'deploy', 'logs', 'screenshot', 'app', 'doctor', 'sign', 'ui', 'file', 'crash', 'docs', 'db', 'trace', 'project', 'web'], description: 'build | compile | deps | run | devices | deploy | logs | screenshot | app | doctor | sign | ui | file | crash | docs | db | trace | project | web' },
      projectDir: { type: 'string', description: 'HarmonyOS project root (contains build-profile.json5). Defaults to the nearest one above the session directory.' },
      module: { type: 'string', description: 'build: module name to build, for example "entry". Omit to build every module of the product.' },
      product: { type: 'string', description: 'build: product name from build-profile.json5. Defaults to "default".' },
      mode: { type: 'string', enum: ['debug', 'release'], description: 'build: build mode. Defaults to "debug".' },
      clean: { type: 'boolean', description: 'build: run the clean task before assembling.' },
      isolateHome: { type: 'boolean', description: 'build: force the hvigor cache strategy. Omitted (auto) shares ~/.hvigor, which is faster because the open IDE keeps it warm; it isolates only when ~/.hvigor is not writable. Explicit true/false wins.' },
      hsp: { type: 'boolean', description: 'build/run: also run assembleHsp to rebuild shared (HSP) modules. Required once for HSP-split projects, whose entry HAP cannot install until its dependent modules exist on the device.' },
      timeoutMs: { type: 'number', description: 'build: hard timeout in milliseconds. Defaults to 600000.' },
      hap: { type: 'string', description: 'deploy/run: path to the .hap. Defaults to the newest artifact under the project (signed preferred).' },
      bundleName: { type: 'string', description: 'deploy/run: bundle name. Defaults to the value in AppScope/app.json5.' },
      ability: { type: 'string', description: 'deploy/run: ability to start, for example EntryAbility. Defaults to module.json5 mainElement or the first ability.' },
      device: { type: 'string', description: 'deploy/run/logs: a device id, "all" for every connected device, or a comma-separated list. Defaults to the first connected device.' },
      matrix: { type: 'string', description: 'run: per-device plan instead of installing the same way everywhere, e.g. "id=run;id=install;id=uninstall". Actions: run (install + launch + logs), install (install only), uninstall (install + launch + logs, then remove). ui op=assert: per-device expected text, e.g. "id=登录;id=设置". Takes precedence over device.' },
      pid: { type: 'integer', description: 'logs: keep only this process id. Defaults to the pid resolved from bundleName.' },
      appOnly: { type: 'boolean', description: 'logs: when bundleName is given, resolve its pid and show only that process. Defaults to true; false falls back to substring matching.' },
      filter: { type: 'string', description: 'logs: keep only lines containing this text, or a /regex/ pattern. Applied on the host after capture.' },
      remote: { type: 'string', description: 'file: absolute path on the device, for example /data/local/tmp/app.log.' },
      local: { type: 'string', description: 'file: host file path. pull defaults to a temp folder; send requires it.' },
      seconds: { type: 'number', description: 'logs/run: capture window in seconds (1-60). Defaults to 6 for run, 5 for logs.' },
      op: { type: 'string', enum: ['start', 'stop', 'clear', 'uninstall', 'query', 'dump', 'tree', 'find', 'wait', 'assert', 'tap', 'input', 'key', 'swipe', 'pull', 'send', 'ls', 'cat', 'du', 'report', 'rebuild', 'verify', 'compat', 'locate', 'index', 'list', 'tables', 'config', 'search', 'read', 'api', 'click', 'eval'], description: 'sign: report the signing config and certificate validity (default), verify an existing signature, or rebuild so hvigor signs again (no password ever leaves the project). app: start/stop/clear/uninstall, or query whether the bundle is installed and which version it is. ui: dump the flattened list of meaningful nodes (op=dump), keep the component hierarchy instead (op=tree), find controls by text without tapping, wait for text to appear (or vanish) without burning turns, assert the screen matches an expectation, tap a control, type text, send a key, or swipe. file: pull/send whole files; ls lists a directory, cat reads the head of a small text file, du reports a directory size (all read-only and allowed in plan mode). Defaults to start for app, dump for ui and pull for file. For file, seconds sets the cat byte budget. trace: capture a hitrace window and summarise it (top event types and processes) into a file you can open in perfetto. db: list the app databases (op=list), summarise the tables of one (op=tables), or run one read-only statement against one of them (op=query, with sql); it pulls the file to a temp folder and opens it read-only. docs: search reads the configured offline docs, read opens a hit, api reports the API level that introduced a symbol, config lists or changes the roots; locate finds documents by file name; index parses the docs once into a local SQLite file so later searches take milliseconds; compat compares project @ohos/@kit imports against its compileSdkVersion and names any import that needs a newer API level. web: talks to ArkWeb over CDP — list shows the page targets, dump returns a compact DOM tree, find locates an element by text or selector, click taps it by text (through CDP, not device pixels), eval runs one read-only expression. The app must call WebviewController.setWebDebuggingAccess(true) first.' },
      count: { type: 'number', description: 'ui op=assert: expect exactly this many controls whose text contains text. Omit to accept one or more (or zero with absent).' },
      waitMs: { type: 'number', description: 'ui op=assert: re-read the screen every 400 ms until the expectation passes, giving up after this many milliseconds. Defaults to 0 (one read). Useful right after a tap, when the next frame has not been drawn yet.' },
      fingerprint: { type: 'string', description: 'ui op=assert: expected screen digest. Take one from ui op=dump (data.fingerprint) to pin "still the same screen" across a loop.' },
      x: { type: 'integer', description: 'ui tap/input: x coordinate in device pixels. tap: optional when text is given; input: focus point.' },
      y: { type: 'integer', description: 'ui tap/input: y coordinate in device pixels.' },
      absent: { type: 'boolean', description: 'ui op=wait: wait until the text disappears instead of appearing.' },
      view: { type: 'string', enum: ['summary', 'raw', 'json'], description: 'logs: summary (default) counts levels, folds repeated lines and lists errors; raw returns the captured lines. project: summary (default) prints the compact model, json returns it whole for a script or a diff.' },
      fix: { type: 'boolean', description: 'doctor: repair what the check can prove broken — clear a stale build lock, seed the pnpm wrapper, and rebuild missing shared-module HSPs. Defaults to false (report only).' },
      key: { type: 'string', description: 'ui key: Back, Home, Power, or a numeric keyID.' },
      fromX: { type: 'integer', description: 'ui swipe: start x.' },
      fromY: { type: 'integer', description: 'ui swipe: start y.' },
      toX: { type: 'integer', description: 'ui swipe: end x.' },
      toY: { type: 'integer', description: 'ui swipe: end y.' },
      label: { type: 'string', description: 'screenshot: filename prefix for the saved image. Defaults to the device id.' },
      query: { type: 'string', description: 'docs op=search: the text to look for in the configured offline docs.' },
      file: { type: 'string', description: 'docs op=read: path returned by a previous search.' },
      line: { type: 'integer', description: 'docs op=read: line to centre the window on (default: 1).' },
      symbol: { type: 'string', description: 'docs op=api: interface, class, function, or module name (@ohos.x / @kit.X) to look up in the SDK d.ts files.' },
      selector: { type: 'string', description: 'web op=find/click: CSS selector, used when no query is given.' },
      expression: { type: 'string', description: 'web op=eval: one read-only expression evaluated in the page, for example document.title. Writes (fetch, storage, cookies) are refused.' },
      dir: { type: 'string', description: 'docs op=config: add a docs root directory.' },
      categories: { type: 'string', description: 'trace: space-separated hitrace categories, for example "ace app sched". Defaults to "ace app sched graphics".' },
      sql: { type: 'string', description: 'db op=query: one read-only statement (SELECT / WITH / PRAGMA / EXPLAIN). Anything that writes is refused.' },
      sdk: { type: 'string', description: 'docs op=config: set the SDK api directory to scan (for example <SDK>/ets/api).' },
    }, ['action']),
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['action', 'ok', 'summary'],
        properties: {
          action: { type: 'string' },
          ok: { type: 'boolean' },
          summary: { type: 'string' },
          data: { type: 'object', additionalProperties: true },
        },
      },
      render: (_args, value) => [{ type: 'text', text: value.summary }],
    },
    async execute(args, exec) {
      // The host validates the result against output.schema, which requires
      // `action`. One branch that forgot it made every `project` call fail with
      // "missing required property value.action", so stamp it once here instead
      // of trusting fifteen return statements to remember.
      const value = await this.dispatch(args, exec)
      return jsonSafe({ action: args.action, ...value })
    },
    async dispatch(args, exec) {
      // Plan mode is read-only by contract: building, installing or launching
      // changes the project or the device, so refuse even when a model decides
      // to "just verify quickly". Inspecting (devices/logs) stays allowed.
      const planMode = serviceOf(ctx, 'planMode')
      const plan = typeof planMode?.get === 'function' ? planMode.get(exec?.agent) : undefined
      const readonlyUi = new Set(['dump', 'find', 'wait', 'assert'])
      const mutatingUi = args.action === 'ui' && !readonlyUi.has(String(args.op ?? 'dump').toLowerCase())
      const mutatingFile = args.action === 'file' && String(args.op ?? 'pull').toLowerCase() === 'send'
      const mutatingSign = args.action === 'sign' && String(args.op ?? 'report').toLowerCase() === 'rebuild'
      const readingApp = args.action === 'app' && String(args.op ?? 'start').toLowerCase() === 'query'
      const readonlyWeb = new Set(['list', 'dump', 'find'])
      const mutatingWeb = args.action === 'web' && !readonlyWeb.has(String(args.op ?? 'list').toLowerCase())
      if (plan?.active && ((['build', 'compile', 'deps', 'run', 'deploy', 'app'].includes(args.action) && !readingApp) || mutatingUi || mutatingFile || mutatingSign || mutatingWeb)) {
        return {
          action: args.action,
          ok: false,
          summary: `plan 模式下不能执行 ${args.action}：plan 是只读的（不构建、不安装、不启动）。\n\n要开始动手就退出 plan：让用户批准计划（exit_plan_mode），或输入 /build。只看设备或日志可以用 action=devices / action=logs。`,
          data: { stage: 'plan-guard', planActive: true },
        }
      }
      switch (args.action) {
        case 'build': {
          return { action: 'build', ...(await build(args, exec)) }
        }
        case 'compile': {
          return { action: 'compile', ...(await compile(args, exec)) }
        }
        case 'deps': {
          return { action: 'deps', ...(await deps(args, exec)) }
        }
        case 'crash': {
          const targets = await resolveTargets(exec, args.device)
          if (targets.ids.length === 0) {
            return { action: 'crash', ok: false, summary: `没有可用的设备。\n\n${targets.tail.join('\n')}`, data: { devices: [] } }
          }
          const device = targets.ids[0]
          const hdc = resolveHdc().command
          const dir = '/data/log/faultlog/faultlogger'
          const listing = await runCommand(hdc, ['-t', device, 'shell', 'ls', '-t', dir], { timeoutMs: 20_000, signal: exec?.signal })
          if (listing.exitCode !== 0) {
            return { action: 'crash', ok: false, summary: `读不到故障日志目录 ${dir}：${listing.lines.slice(-4).join('\n') || '（无输出）'}`, data: { device } }
          }
          const names = listing.lines.map((line) => line.trim()).filter((line) => /^(?:cppcrash|jscrash|appfreeze)-/.test(line))
          const wanted = args.bundleName ? names.filter((name) => name.toLowerCase().includes(String(args.bundleName).toLowerCase())) : names
          if (wanted.length === 0) {
            return {
              action: 'crash',
              ok: false,
              summary: names.length === 0
                ? `设备上没有崩溃日志（${dir} 为空）。应用没崩过，或日志已被清理。`
                : `设备上有 ${names.length} 份崩溃日志，但没有一份匹配「${args.bundleName}」。最近三份：\n${names.slice(0, 3).map((n) => `- ${n}`).join('\n')}`,
              data: { device, candidates: names.slice(0, 20) },
            }
          }
          const name = wanted[0]
          const body = await runCommand(hdc, ['-t', device, 'shell', 'cat', `${dir}/${name}`], { timeoutMs: 30_000, signal: exec?.signal })
          const text = body.lines.join('\n')
          const parsedCrash = parseFaultLog(text)
          const keep = Math.max(10, Number(args.seconds ?? 60))
          const tail = body.lines.slice(-keep)
          const summaryLines = [
            `最近的崩溃日志：${name}${wanted.length > 1 ? `（同条件共 ${wanted.length} 份）` : ''}`,
            `设备：${device}`,
          ]
          if (parsedCrash.process) summaryLines.push(`进程：${parsedCrash.process}`)
          if (parsedCrash.reason) summaryLines.push(`原因：${parsedCrash.reason}`)
          if (parsedCrash.timestamp) summaryLines.push(`时间：${parsedCrash.timestamp}`)
          summaryLines.push(`日志尾部（${tail.length} 行）：\n${tail.join('\n')}`)
          return {
            action: 'crash',
            ok: true,
            summary: summaryLines.join('\n'),
            data: { device, file: name, path: `${dir}/${name}`, ...parsedCrash, candidates: wanted.slice(0, 20), tail },
          }
        }
        case 'devices': {
          const { devices, tail } = await listDevices(exec)
          const infos = devices.length === 0 ? [] : await collectDevicesInfo(devices.map((d) => d.id))
          const preferred = getLastDevice()
          const known = typeof preferred === 'string' && devices.some((d) => d.id === preferred)
          const details = infos.map((info) => ({ ...info, preferred: known && info.id === preferred }))
          return {
            action: 'devices',
            ok: true,
            summary: devices.length === 0
              ? `没有已连接的设备。\n\n${tail.join('\n')}`
              : `已连接 ${devices.length} 个设备：\n${details.map((info) => `- ${formatDeviceLine(info)}${info.preferred ? '（上次使用）' : ''}`).join('\n')}`,
            data: { devices, details, ...(known ? { preferred } : {}), outputTail: tail },
          }
        }
        case 'logs': {
          const prefs = preferences()
          // Saved window and view are the defaults; explicit arguments still win.
          const logsArgs = { ...args, seconds: args.seconds ?? prefs.logsSeconds, view: args.view ?? prefs.logsView, appOnly: args.appOnly ?? prefs.logsAppOnly }
          const targets = await resolveTargets(exec, args.device)
          if (targets.ids.length === 0) {
            return {
              action: 'logs',
              ok: false,
              summary: `没有可用的设备。\n\n${targets.tail.join('\n')}`,
              data: { devices: [], unknown: targets.unknown },
            }
          }
          if (targets.ids.length === 1) {
            const logs = await captureLogs(exec, { ...logsArgs, device: targets.ids[0] })
            const view = String(logsArgs.view ?? 'summary').toLowerCase()
            const digest = summarizeLogs(logs.lines)
            return {
              action: 'logs',
              ok: logs.lines.length > 0,
              summary: logs.lines.length === 0
                ? (logs.filter
                  ? (logs.pid
                    ? `这 ${logs.seconds} 秒内进程 ${logs.pid} 有 ${logs.scopeCount} 行日志，但没有匹配「${logs.filter}」的（全设备扫到 ${logs.scanned} 行，换一个关键字试试）。`
                    : `这 ${logs.seconds} 秒内没有匹配「${logs.filter}」的日志（共扫到 ${logs.scanned} 行，可能是应用没运行或换一个关键字）。`)
                  : `这 ${logs.seconds} 秒内没有日志（可能是设备未连接或应用未运行）${args.bundleName && !logs.pid ? '；也可能应用没在跑，包名解析不出进程号' : ''}。`)
                : view === 'raw'
                  ? `最近 ${logs.seconds}s 的日志${logs.pid ? `（进程 ${logs.pid}）` : ''}${logs.filter ? `（匹配「${logs.filter}」${logs.captured} 行 / 共 ${logs.scanned} 行）` : `（${logs.captured} 行 / 共 ${logs.scanned} 行）`}：\n${logs.lines.join('\n')}`
                  : `最近 ${logs.seconds}s 的日志${logs.pid ? `（进程 ${logs.pid}）` : ''}${logs.filter ? `（匹配「${logs.filter}」${logs.captured} 行 / 共 ${logs.scanned} 行）` : ''}：\n${formatLogSummary(digest)}\n\n要看原文用 view: "raw"。`,
              data: { ...logs, view, digest },
            }
          }

          const perDevice = await Promise.all(targets.ids.map(async (device) => {
            const logs = await captureLogs(exec, { ...logsArgs, device })
            return { device, ...logs }
          }))
          const view = String(logsArgs.view ?? 'summary').toLowerCase()
          const sections = perDevice.map((entry) => (entry.lines.length === 0
            ? `[${entry.device}] ${entry.filter ? `无匹配「${entry.filter}」的日志（扫到 ${entry.scanned} 行）` : '无日志'}`
            : view === 'raw'
              ? `[${entry.device}] ${entry.captured} 行${entry.filter ? ` / 共 ${entry.scanned} 行` : ''}\n${entry.lines.join('\n')}`
              : `[${entry.device}]\n${formatLogSummary(summarizeLogs(entry.lines))}`))
          return {
            action: 'logs',
            ok: perDevice.some((entry) => entry.lines.length > 0),
            summary: `最近 ${logsArgs.seconds ?? 5}s 的日志（${perDevice.length} 个设备）：\n\n${sections.join('\n\n')}`,
            data: { devices: perDevice, unknown: targets.unknown },
          }
        }
        case 'docs': {
          const op = String(args.op ?? 'search').toLowerCase()
          const settings = readSettings()
          const knowledge = resolveKnowledge(settings)

          if (op === 'config') {
            let saved
            if (typeof args.dir === 'string' && args.dir.trim() !== '') {
              const next = [...new Set([...knowledge.dirs, resolve(args.dir.trim())])]
              saved = writeSettings({ docsDirs: next })
            }
            if (typeof args.sdk === 'string' && args.sdk.trim() !== '') {
              saved = writeSettings({ apiSdkRoot: resolve(args.sdk.trim()) })
            }
            const current = resolveKnowledge(readSettings())
            const rows = current.dirs.map((dir) => {
              const exists = existsSync(dir)
              return exists
                ? `✓ ${dir}\n    ${listMarkdown(dir, { maxFiles: 4000 }).length} 个 .md（最多数 4000）`
                : `✗ ${dir}\n    目录不存在`
            })
            const lines = [
              `配置来源：${current.source === 'env' ? '环境变量 DSH_HARMONY_DOCS_DIRS' : current.source === 'file' ? '配置文件' : '未配置'}`,
              `配置文件：${settingsPath()}`,
              rows.length > 0 ? `文档目录：\n${rows.join('\n')}` : '文档目录：未配置',
              current.sdkRoot
                ? `${existsSync(current.sdkRoot) ? '✓' : '✗'} SDK 类型定义：${current.sdkRoot}`
                : 'SDK 类型定义：未配置（api 查询不可用）',
              saved ? `已写入：${saved}` : '',
              current.dirs.length === 0 ? '设置方式：action=docs op=config dir=<你的文档目录>' : '',
            ].filter(Boolean)
            return { action: 'docs', ok: current.dirs.length > 0 || current.sdkRoot !== '', summary: lines.join('\n\n'), data: { op, ...current, configPath: settingsPath(), saved } }
          }

          if (op === 'search') {
            const query = String(args.query ?? args.text ?? '').trim()
            if (query === '') return { action: 'docs', ok: false, summary: 'search 需要 query：要搜的关键词。', data: { op } }
            if (knowledge.dirs.length === 0) {
              return { action: 'docs', ok: false, summary: `还没有配置离线文档目录。运行一次：\n  harmony action=docs op=config dir=<你的文档根目录>\n配置文件在 ${settingsPath()}。`, data: { op, query } }
            }
            // The index answers in milliseconds; the files are parsed only when it
            // is missing or was built from a different root set.
            const status = await indexStatus({ dirs: knowledge.dirs })
            const indexed = status.fresh ? await searchIndex({ dirs: knowledge.dirs, query }) : undefined
            const found = indexed
              ? { ...indexed, scannedFiles: status.files, scannedBytes: 0, stopped: 'done' }
              : searchDocs({ dirs: knowledge.dirs, query })
            const source = indexed
              ? `本地索引（${status.files} 个 .md，建于 ${status.builtAt.slice(0, 16).replace('T', ' ')}）`
              : `扫了 ${found.scannedFiles} 个 .md（${Math.round(found.scannedBytes / 1024 / 1024)} MB）${found.stopped === 'deadline' ? '，到 10 秒预算' : found.stopped === 'budget' ? '，到扫描上限' : ''}`
            const summary = found.hits.length === 0
              ? `没有找到「${query}」。${source}。${status.built ? '' : '\n先跑一次 op=index 会快很多。'}`
              : `找到 ${found.hits.length} 处「${query}」，${source}：\n\n${found.hits.map((hit, index) => { const body = hit.snippet && hit.snippet !== hit.heading ? (hit.heading ? `\n   # ${hit.heading}\n   ${hit.snippet.replace(/\n/g, '\n   ')}` : `\n   ${hit.snippet.replace(/\n/g, '\n   ')}`) : ''; return `${index + 1}. ${hit.rel ?? hit.file}:${hit.line}${body}` }).join('\n\n')}`
            return { action: 'docs', ok: found.hits.length > 0, summary, data: { op, query, source: indexed ? 'index' : 'scan', ...found } }
          }

          if (op === 'index') {
            // Explicit, not lazy: building takes a few seconds and the docs only
            // change when the user reinstalls them.
            if (knowledge.dirs.length === 0) {
              return { action: 'docs', ok: false, summary: `还没有配置离线文档目录，先运行 op=config dir=<文档根目录>。`, data: { op } }
            }
            const built = await buildIndex({ dirs: knowledge.dirs })
            return {
              action: 'docs',
              ok: built.rows > 0,
              summary: `文档索引已重建：${built.files} 个 .md、${built.rows} 行，用时 ${(built.ms / 1000).toFixed(1)} 秒。\n库文件：${built.file}\n之后 op=search 会走这个索引；文档目录变了或文档更新了，再跑一次 op=index。`,
              data: { op, ...built, indexPath: built.file },
            }
          }

          if (op === 'locate') {
            // "Which page documents this" first, "which line mentions it" second:
            // API reference pages are named after their module, so a file-name
            // match is the cheaper first step.
            const name = String(args.query ?? args.file ?? args.text ?? '').trim()
            if (name === '') return { action: 'docs', ok: false, summary: 'locate 需要 query：文件名的一部分，例如 notificationManager。', data: { op } }
            if (knowledge.dirs.length === 0) {
              return { action: 'docs', ok: false, summary: `还没有配置离线文档目录。运行一次：\n  harmony action=docs op=config dir=<你的文档根目录>`, data: { op, name } }
            }
            const located = locateDocs({ dirs: knowledge.dirs, name })
            const summary = located.hits.length === 0
              ? `配置的目录里没有文件名包含「${name}」的文档（扫了 ${located.scannedFiles} 个 .md）。`
              : `文件名包含「${name}」的文档（${located.hits.length} 个，扫了 ${located.scannedFiles} 个 .md）：\n\n${located.hits.map((hit, index) => `${index + 1}. ${hit.rel}`).join('\n')}\n\n用 op=read file=<上面的相对路径> 打开。`
            return { action: 'docs', ok: located.hits.length > 0, summary, data: { op, name, hits: located.hits, scannedFiles: located.scannedFiles } }
          }
          if (op === 'read') {
            const file = String(args.file ?? '').trim()
            if (file === '') return { action: 'docs', ok: false, summary: 'read 需要 file：search 结果里的文件路径。', data: { op } }
            if (knowledge.dirs.length === 0) return { action: 'docs', ok: false, summary: '还没有配置离线文档目录，先运行 op=config。', data: { op } }
            try {
              // `op=search` now hands out paths relative to a configured root;
              // accept those as well as absolute ones, resolving against each root
              // in turn and taking the first that exists.
              const candidates = [resolve(file), ...knowledge.dirs.map((dir) => resolve(dir, file))]
              const target = candidates.find((candidate) => existsSync(candidate)) ?? candidates[0]
              const section = readDoc({ file: target, dirs: knowledge.dirs, line: Number(args.line), context: Number(args.seconds) > 0 ? Number(args.seconds) * 5 : 60 })
              return {
                action: 'docs',
                ok: true,
                summary: `${section.file} 第 ${section.start}–${section.end} 行${section.heading ? `（# ${section.heading}）` : ''}：\n\n${section.text}`,
                data: { op, ...section },
              }
            } catch (error) {
              return { action: 'docs', ok: false, summary: `读不了这个文件：${error instanceof Error ? error.message : String(error)}`, data: { op, file } }
            }
          }

          if (op === 'api') {
            const symbol = String(args.symbol ?? args.query ?? args.text ?? '').trim()
            if (symbol === '') return { action: 'docs', ok: false, summary: 'api 需要 symbol：接口或类名，例如 notificationManager。', data: { op } }
            if (!knowledge.sdkRoot || !existsSync(knowledge.sdkRoot)) {
              return { action: 'docs', ok: false, summary: `还没有配置 SDK 类型定义目录（apiSdkRoot），api 查询不可用。配置：${settingsPath()} 里加 "apiSdkRoot": "<SDK>/ets/api"，或 op=config sdk=<path>。`, data: { op, symbol } }
            }
            const hit = lookupApi({ sdkRoot: knowledge.sdkRoot, symbol })
            // A module lookup answers with the module, not with a declaration:
            // `@ohos.x` has a file header, `@kit.X` only has members.
            if (hit && hit.kit) {
              const linesOut = [`${hit.kit}：@since ${hit.since}（${hit.memberCount} 个模块里最高的）`, hit.file]
              for (const member of hit.members) linesOut.push(`- ${member.module}（@since ${member.since}）`)
              return { action: 'docs', ok: true, summary: linesOut.join('\n'), data: { op, symbol, ...hit } }
            }
            if (hit && hit.module) {
              return { action: 'docs', ok: true, summary: `${hit.module}：@since ${hit.since}\n${hit.file}`, data: { op, symbol, ...hit } }
            }
            if (!hit) return { action: 'docs', ok: false, summary: `SDK 里没有找到 ${symbol} 的声明（在 ${knowledge.sdkRoot} 下逐个 d.ts 找过）。`, data: { op, symbol } }
            return {
              action: 'docs',
              ok: true,
              summary: `${symbol}：@since ${hit.since}${hit.deprecated ? '，已标记 @deprecated' : ''}\n${hit.file}:${hit.line}\n${hit.declaration}`,
              data: { op, symbol, ...hit },
            }
          }

          if (op === 'compat') {
            // The compiler does report "this API needs a newer SDK", but only
            // after a full build and without saying which version is needed.
            // Reading the module headers answers it in a second.
            let dir = null
            try {
              dir = projectRoot(ctx, exec, args.projectDir)
            } catch (error) {
              return { action: 'docs', ok: false, summary: `compat 需要一个 HarmonyOS 工程：${error.message}`, data: { op } }
            }
            if (!knowledge.sdkRoot || !existsSync(knowledge.sdkRoot)) {
              return { action: 'docs', ok: false, summary: `compat 需要 SDK 类型定义目录。配置：op=config sdk=<SDK>/ets/api（当前配置文件 ${settingsPath()}）。`, data: { op } }
            }
            const profile = readIfExists(join(dir, 'build-profile.json5')) ?? ''
            const levels = apiLevels(profile)
            const target = Number(args.count) > 0 ? Number(args.count) : (levels.compile ?? levels.compatible)
            if (!target) {
              return { action: 'docs', ok: false, summary: 'build-profile.json5 里读不到 compileSdkVersion，没法判断目标 API。', data: { op, levels } }
            }
            const files = listSources(dir)
            if (files.length === 0) {
              return { action: 'docs', ok: false, summary: `${dir} 下没有 .ets/.ts 源文件。`, data: { op, dir } }
            }
            const report = checkApiCompat({
              sdkRoot: knowledge.sdkRoot,
              kitsRoot: join(knowledge.sdkRoot, '..', 'kits'),
              target,
              files,
              root: dir,
            })
            const lines = formatApiCompat(report)
            return {
              action: 'docs',
              ok: report.over.length === 0,
              summary: lines.join('\n'),
              data: { op, dir, target, levels, checked: report.checked, over: report.over.length, unknown: report.unknown },
            }
          }
          return { action: 'docs', ok: false, summary: `不支持的 docs 操作：${op}（可用 config / search / locate / read / api / compat）`, data: { op } }
        }
        case 'project': {
          try {
            const model = readProjectModel({ root: projectRoot(ctx, exec, args.projectDir) })
            if (args.view === 'json') {
              return {
                action: 'project',
                ok: true,
                summary: `工程 ${model.app.bundleName ?? model.root}：${model.modules.length} 个模块，${model.products.length} 个产品，${model.artifacts.length} 个产物`,
                data: { project: model },
              }
            }
            return { action: 'project', ok: true, summary: formatProjectModel(model), data: { root: model.root } }
          } catch (error) {
            return { action: 'project', ok: false, summary: `读工程配置失败：${error.message}`, data: {} }
          }
        }

        case 'doctor': {
          // Everything that has to be true before a build can succeed. Each row
          // is independent: a missing device should not hide a broken signing
          // config, and both are cheaper to read here than from a failed build.
          const rows = []
          const row = (name, status, detail) => rows.push({ name, status, detail })
          let projectDir = null
          try {
            projectDir = projectRoot(ctx, exec, args.projectDir)
          } catch (error) {
            row('工程', 'fail', error.message)
          }

          // Preferences explain behaviour that would otherwise look arbitrary
          // ("why did it build that other project?"), so they are part of the
          // report rather than a hidden file only the settings page knows about.
          row('偏好', 'ok', describePreferences(preferences()))

          const hdc = resolveHdc()
          // A wedged hdc must not swallow the whole check: each external probe
          // is time-boxed, and the pass shares a deadline so the answer arrives
          // while the user is still looking at the screen.
          const budget = createBudget(8_000, { perProbeMs: 2_000 })
          const version = await budget.probe('hdc -v', (signal) => runCommand(hdc.command, ['-v'], { timeoutMs: 2_000, signal }))
          const hdcVersion = version.status === 'ok' ? (version.value.lines.map((line) => line.trim()).find((line) => line !== '') ?? '') : ''
          row(
            'hdc',
            version.status === 'ok' && version.value.exitCode === 0 ? 'ok' : version.status === 'ok' ? 'fail' : version.status,
            version.status === 'ok'
              ? `${hdc.command}（${hdc.source}）${hdcVersion ? ` · ${hdcVersion}` : ''}`
              : `${hdc.command}（${hdc.source}）· ${version.detail}`,
          )

          const targets = await budget.probe('hdc list targets', (signal) => listDevices({ signal }, { timeoutMs: 2_000 }))
          if (targets.status !== 'ok') {
            row('设备', targets.status, `查不到设备列表：${targets.detail}`)
          } else if (targets.value.devices.length > 0) {
            row('设备', 'ok', targets.value.devices.map((device) => device.id).join('、'))
          } else {
            row('设备', 'warn', '没有已连接的设备（hdc list targets 为空）')
          }


          // The hdc server outlives every build: it is shared with DevEco and
          // has been seen at 32 GB of virtual memory in a system log from
          // October. One sample costs a second of waiting and turns "the
          // machine got slow again" into a nameable cause.
          const hdcServer = await sampleHdcServer({ timeoutMs: 6_000 }).catch((error) => ({ supported: true, error: error.message }))
          let hdcServerLevel = 'ok'
          if (hdcServer?.supported === false) {
            row('hdc 服务', 'skipped', '只在 Windows 上检查')
          } else if (!hdcServer?.sample) {
            row('hdc 服务', 'warn', hdcServer?.error ? `采样失败：${hdcServer.error}` : '没有在运行的 hdc 服务（下次用 hdc 会自动启动）')
          } else {
            const verdict = classifyHdcServer(hdcServer.sample)
            hdcServerLevel = verdict.level
            row('hdc 服务', verdict.level, formatHdcServer(hdcServer.sample) + (verdict.reasons.length ? '；' + verdict.reasons.join('，') : ''))
          }
          const serverHdc = runningHdcServer()
          if (serverHdc) {
            // DevEco Studio 26 refuses to share a server with a different hdc:
            // whichever binary runs first gets its process killed by the other,
            // and the user sees “hdc 版本与 DevEco Studio 自带的不一致”. Using
            // the running server's own binary is the only stable answer.
            const same = hdc.command.toLowerCase() === serverHdc.toLowerCase()
            row(
              'hdc 二进制',
              same ? 'ok' : 'warn',
              same
                ? '与 DevEco 当前运行的 hdc 是同一个文件'
                : `现在运行的是 ${serverHdc}，本工具会调用同一份；若这里显示不同，DevEco 下次会关掉它的服务并重启`,
            )
          }
          const sdkHome = process.env.DEVECO_SDK_HOME ?? process.env.HOS_SDK_HOME ?? ''
          row('SDK', sdkHome ? 'ok' : 'warn', sdkHome || '未设置 DEVECO_SDK_HOME，构建时只能靠 DevEco 的默认路径')

          if (projectDir) {
            // hvigor wants the SDK path in the *project*, not just in the
            // environment: a fresh checkout fails with 00303208 until this file
            // exists. Check the file the error will point at.
            const properties = readIfExists(join(projectDir, 'local.properties')) ?? ''
            const declaredSdk = /^\s*sdk\.dir\s*=\s*(.+)$/m.exec(properties)?.[1].trim()
            // hvigor only accepts two sources: this file, or OHOS_BASE_SDK_HOME.
            // DEVECO_SDK_HOME is not one of them, so it must not be offered as a
            // fallback here — the build would still stop with 00303208.
            const envSdk = process.env.OHOS_BASE_SDK_HOME
            if (declaredSdk) {
              row('local.properties', existsSync(declaredSdk) ? 'ok' : 'fail', `sdk.dir=${declaredSdk}`)
            } else if (envSdk) {
              row('local.properties', 'warn', `没有 sdk.dir，靠 OHOS_BASE_SDK_HOME=${envSdk} 兜底`)
            } else {
              row('local.properties', 'fail', `没有 sdk.dir，构建会在 1 秒内报 00303208；写一行 sdk.dir=${process.env.DEVECO_SDK_HOME ?? '<SDK 根目录>'}`)
            }

            const hvigorw = resolveHvigorw(projectDir)
            const hvigorExists = hvigorw.source === 'path' || existsSync(hvigorw.command)
            row('hvigorw', hvigorExists ? 'ok' : 'fail', `${hvigorw.command}（${hvigorw.source}）`)

            const signing = signingState(projectDir)
            row(
              '签名',
              signing.foreignOwner ? 'fail' : signing.configured ? 'ok' : 'warn',
              signing.foreignOwner
                ? `材料指向用户 ${signing.foreignOwner} 的目录（当前 ${process.env.USERNAME ?? '当前用户'}）：构建会在 SignHap 报 00303107，去 DevEco 重新勾一次自动签名`
                : signing.configured
                  ? 'signingConfigs 有可用配置'
                  : '没有 signingConfigs：只会产出 unsigned HAP，真机装不上',
            )

            const declarations = declaredSharedModules(projectDir)
            if (declarations.length > 0) {
              const built = new Set(sharedPackages(projectDir).map((path) => basename(path).replace(/-default-signed\.hsp$/i, '')))
              const missing = declarations.filter((name) => !built.has(name))
              row('shared 模块', missing.length === 0 ? 'ok' : 'warn', missing.length === 0 ? `${declarations.length} 个都有产物` : `缺产物：${missing.join('、')}`)
            }

            const ohpm = resolveOhpm()
            const ohpmExists = ohpm.source === 'path' || existsSync(ohpm.command)
            row('ohpm', ohpmExists ? 'ok' : 'warn', `${ohpm.command}（${ohpm.source}）`)
          }

          row('hvigor 隔离 home', canIsolateHvigorHome() ? 'ok' : 'warn', canIsolateHvigorHome() ? '可复用真实 ~/.hvigor 的 pnpm wrapper' : '找不到 wrapper，构建只能走 isolateHome: false')

          // `fix: true` repairs the three things the check can prove broken and
          // that cost nothing to redo: a stale lock from a killed build, a
          // missing pnpm wrapper in the isolated home, and shared modules whose
          // signed HSPs were never produced. Everything else (SDK path, signing
          // materials, device) needs a decision only the user can make.
          const repairs = []
          if (args.fix) {
            if (projectDir) {
              const path = lockPath(projectDir)
              if (existsSync(path)) {
                // Reclaiming goes through acquireBuildLock: it decides whether the
                // holder is dead, and only then takes the lock over. A live holder
                // (another build running right now) must be left alone.
                const probeLock = acquireBuildLock(projectDir)
                if (probeLock.ok) {
                  releaseBuildLock(probeLock.path)
                  repairs.push(`清掉残留的构建锁：${path}`)
                  rows.push({ name: '构建锁', status: 'ok', detail: '已清理残留锁' })
                } else {
                  repairs.push(`构建锁被另一个进程持有（${describeHolder(probeLock.holder)}），未动：${path}`)
                  rows.push({ name: '构建锁', status: 'warn', detail: `被 ${describeHolder(probeLock.holder)} 持有` })
                }
              }
            }

            // The server is shared with DevEco, so killing it drops their device
            // channel for about two seconds. It only happens when the sample
            // says something is wrong, and the reply says what it did — a silent
            // restart would look like the IDE broke on its own.
            if (hdcServerLevel !== 'ok' && hdcServer?.sample) {
              const recycled = await recycleHdcServer({ hdc: hdc.command })
              repairs.push(`${recycled.detail}（DevEco 的连接会闪断约 2 秒）`)
              const entry = rows.find((item) => item.name === 'hdc 服务')
              if (entry) {
                entry.status = 'ok'
                entry.detail = `${recycled.detail}（原来 ${formatHdcServer(hdcServer.sample)}）`
              }
            }

            if (!canIsolateHvigorHome()) {
              try {
                prepareHvigorHome()
              } catch (error) {
                repairs.push(`补种 pnpm wrapper 失败：${error.message}`)
              }
              const seeded = canIsolateHvigorHome()
              repairs.push(seeded ? '已从真实 ~/.hvigor 补种 pnpm wrapper（约 13 MB）' : '补种 pnpm wrapper 失败：真实 ~/.hvigor 里也没有可复制的 wrapper')
              const entry = rows.find((item) => item.name === 'hvigor 隔离 home')
              if (entry && seeded) {
                entry.status = 'ok'
                entry.detail = '刚刚补种了 pnpm wrapper'
              }
            }

            if (projectDir) {
              const built = new Set(sharedPackages(projectDir).map((path) => basename(path).replace(/-default-signed\.hsp$/i, '')))
              const missing = declaredSharedModules(projectDir).filter((name) => !built.has(name))
              if (missing.length > 0) {
                const hvigorw = resolveHvigorw(projectDir)
                const run = await runCommand(hvigorw.command, ['assembleHsp', '--mode', 'module', '-p', 'product=default', '-p', 'buildMode=debug', '--no-daemon'], {
                  cwd: projectDir,
                  timeoutMs: args.timeoutMs ?? 900_000,
                  env: toolchainEnv(canIsolateHvigorHome()),
                  signal: exec?.signal,
                })
                const after = new Set(sharedPackages(projectDir).map((path) => basename(path).replace(/-default-signed\.hsp$/i, '')))
                const stillMissing = missing.filter((name) => !after.has(name))
                repairs.push(stillMissing.length === 0
                  ? `补构建了 ${missing.length} 个 shared 模块的 HSP（${Math.round(run.durationMs / 1000)}s）`
                  : `补构建后仍缺 ${stillMissing.join('、')}${run.exitCode !== 0 ? `（assembleHsp exit=${run.exitCode}）` : ''}`)
                const entry = rows.find((item) => item.name === 'shared 模块')
                if (entry && stillMissing.length === 0) {
                  entry.status = 'ok'
                  entry.detail = `${declaredSharedModules(projectDir).length} 个都有产物（刚补构建）`
                }
              }
            }
          }

          // A ✗ that reads "hdc.bat not found" only restates the failure. When a
          // lookup failed, show the order it searched and which candidate would
          // have won, so the fix is obvious without reading this file.
          const explainable = { hdc: 'hdc', hvigorw: 'hvigorw', ohpm: 'ohpm', java: 'java' }
          for (const entry of rows) {
            if (entry.status === 'ok' || entry.status === 'skipped') continue
            const kind = explainable[entry.name]
            if (!kind) continue
            try {
              const how = explainResolution(kind, { projectDir })
              if (how.searched.length === 0) continue
              entry.detail += '\n  找过：' + how.searched.map((item) => `${item.path}${item.exists ? ' ✓' : ''}（${item.note}）`).join('；')
            } catch {
              // An explanation is a courtesy; never let it break the report.
            }
          }
          // The toolchain is only half the story: a settings file that cannot be
          // written, an index older than the docs, or a version mismatch with the
          // running Harness all look like "the tool is broken" from the outside.
          // These three rows report the plugin's own state, and each is wrapped
          // so a failure here can never take the whole report down.
          try {
            const prefPath = settingsPath()
            if (existsSync(prefPath)) {
              const saved = readSettings()
              rows.push({ name: '偏好文件', status: 'ok', detail: `${prefPath} · 已保存 ${Object.keys(saved).length} 项设置` })
            } else if (existsSync(dirname(prefPath))) {
              rows.push({ name: '偏好文件', status: 'ok', detail: '还没保存过设置；目录可写，保存时自动创建' })
            } else {
              rows.push({ name: '偏好文件', status: 'warn', detail: `${dirname(prefPath)} 不存在；可用 DSH_HARMONY_CONFIG 指定别的位置` })
            }
          } catch (error) {
            rows.push({ name: '偏好文件', status: 'warn', detail: `读不出来：${error.message}` })
          }
          try {
            const knowledge = resolveKnowledge(readSettings())
            if (!(await sqliteAvailable())) {
              rows.push({ name: '文档索引', status: 'skipped', detail: '这台 Node 没有 node:sqlite，docs op=search 走逐文件扫描（慢但可用）' })
            } else {
              const index = await indexStatus({ dirs: knowledge.dirs })
              if (!index.built) {
                rows.push({ name: '文档索引', status: 'warn', detail: '还没建；docs op=index 建一次，之后搜索是毫秒级' })
              } else if (!index.fresh) {
                rows.push({ name: '文档索引', status: 'warn', detail: `${index.files} 篇的索引比文档旧，docs op=index 重建一次` })
              } else {
                rows.push({ name: '文档索引', status: 'ok', detail: `${index.files} 篇 → ${index.rows} 行，建于 ${index.builtAt || '未知时间'}` })
              }
            }
          } catch (error) {
            rows.push({ name: '文档索引', status: 'warn', detail: `查不出来：${error.message}` })
          }
          try {
            const meta = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
            const engine = meta.engines?.dsh ? `（要求 DSH ${meta.engines.dsh}）` : ''
            rows.push({ name: '插件版本', status: 'ok', detail: `${meta.version}${engine}` })
          } catch (error) {
            rows.push({ name: '插件版本', status: 'warn', detail: `读不到 package.json：${error.message}` })
          }

          const icon = { ok: '✓', warn: '!', fail: '✗', timeout: '⏱', skipped: '…' }
          const failures = rows.filter((entry) => entry.status === 'fail' || entry.status === 'error').length
          const timeouts = rows.filter((entry) => entry.status === 'timeout').length
          const warnings = rows.filter((entry) => entry.status === 'warn' || entry.status === 'skipped').length
          const problems = [
            failures > 0 ? `${failures} 项不可用` : '',
            timeouts > 0 ? `${timeouts} 项超时没返回` : '',
            warnings > 0 ? `${warnings} 项需要注意` : '',
          ].filter(Boolean)
          const summary = [
            problems.length === 0 ? '环境检查全部通过' : `环境${problems.join('、')}`,
            rows.map((entry) => `${icon[entry.status] ?? '?'} ${entry.name}：${entry.detail}`).join('\n'),
            repairs.length > 0 ? `已修：\n${repairs.map((line) => `- ${line}`).join('\n')}` : '',
            `检查耗时 ${Math.round(budget.elapsedMs / 100) / 10}s（外部探测单独限时 2s，总预算 8s）`,
          ].filter(Boolean).join('\n\n')
          return { action: 'doctor', ok: failures === 0 && timeouts === 0, summary, data: { rows, projectDir, repairs, probes: budget.probes.map((probe) => ({ name: probe.name, status: probe.status, ms: probe.ms })) } }
        }
        case 'sign': {
          // Signing trouble shows up late, as "install failed: 9568289" long
          // after a 90 second build. Answer it up front instead: which config
          // the product uses, whether the three material files are there, and
          // whether the certificate itself is still valid.
          const projectDir = projectRoot(ctx, exec, args.projectDir)
          const source = readIfExists(join(projectDir, 'build-profile.json5'))
          if (source === null) {
            return { action: 'sign', ok: false, summary: `${projectDir} 里没有 build-profile.json5，不是 HarmonyOS 工程。`, data: { stage: 'project' } }
          }
          const report = signingReport(source)
          if (!report.found) {
            return {
              action: 'sign',
              ok: false,
              summary: 'build-profile.json5 里没有 signingConfigs：只会产出 unsigned HAP，真机装不上。\n\n在 DevEco 里 File → Project Structure → Signing Configs 勾选 Automatically generate signature，或手填 material 的 cert / profile / p12 三项。',
              data: { stage: 'config', ...report },
            }
          }

          const present = report.materials.filter((material) => material.exists).length
          const lines = [`签名配置 ${report.config.name}：${present}/${report.materials.length} 个材料在位`]
          for (const material of report.materials) {
            lines.push(`${material.exists ? '✓' : '✗'} ${material.label}：${material.path || '（未填）'}${material.exists ? '' : ' — 文件不存在'}`)
          }

          const cert = report.certificate
          let certOk = true
          if (cert === null) {
            certOk = false
            lines.push('✗ 证书读不出来（certpath 缺失或不是 X.509）')
          } else if (cert.error) {
            certOk = false
            lines.push(`✗ ${cert.error}`)
          } else {
            const name = /CN=([^,]+)/.exec(cert.subject)?.[1] ?? cert.subject
            const days = cert.daysLeft === null ? '有效期未知' : cert.daysLeft < 0 ? '已过期' : `剩 ${cert.daysLeft} 天`
            certOk = !cert.expired && !cert.notYetValid
            lines.push(`${cert.expired ? '✗' : '✓'} 证书 ${name}（签发者 ${/CN=([^,]+)/.exec(cert.issuer)?.[1] ?? cert.issuer}，到期 ${cert.validTo}，${days}）`)
            if (cert.expired) lines.push('  证书过期：重新申请，或换一份有效的 p12/p7b 组合。')
            if (cert.notYetValid) lines.push('  证书还没生效：检查系统时钟。')
          }

          const refs = report.referenced
          const mismatch = refs.filter((name) => !report.configs.some((config) => config.name === name))
          if (mismatch.length > 0) {
            lines.push(`✗ products 引用了不存在的签名配置：${mismatch.join('、')}（实际有 ${report.configs.map((config) => config.name).join('、')}）`)
          } else if (refs.length > 0) {
            lines.push(`✓ products 用的就是这份配置（${refs.join('、')}）`)
          }

          if (report.devEcoEncrypted) {
            lines.push('! storePassword / keyPassword 是 DevEco 的本地加密串：只有 DevEco 和 hvigor 能解开。签名由 hvigor 完成（harmony build 会顺带签出 `*-signed.hap`），本插件不接触密码。')
          }
          if (report.foreignOwner) {
            lines.push(`✗ 签名材料指向另一个用户目录：${report.foreignOwner}（当前登录的是 ${process.env.USERNAME ?? '当前用户'}）。DevEco 把绝对路径写进 build-profile.json5，换账号或从别的机器拷过来时路径会留下、文件不会。在 DevEco 的 Project Structure → Signing Configs 里重新勾一次自动签名即可重写这三条路径。`)
          }

          const op = String(args.op ?? 'report').toLowerCase()
          if (op === 'report') {
            return { action: 'sign', ok: present === report.materials.length && certOk && mismatch.length === 0, summary: lines.join('\n'), data: { ...report } }
          }

          // Signing belongs to hvigor: it reads the (DevEco-encrypted) passwords
          // from build-profile.json5 and writes the signed HAP. DSH holds no
          // keystore password on purpose — a secret in a settings file is one
          // copy away from being in a repository, and DevEco's local encryption
          // is not ours to decrypt.
          if (op === 'rebuild') {
            const built = await build(args, exec)
            if (!built.ok) {
              return {
                action: 'sign',
                ok: false,
                summary: `重建没成功，签名也就没更新。\n${built.summary}`,
                data: { op, stage: 'build', build: built.data },
              }
            }
          } else if (op !== 'verify') {
            return {
              action: 'sign',
              ok: false,
              summary: `不支持的 op：${op}。可用 report（诊断）/ verify（校验已有签名）/ rebuild（重新构建并由 hvigor 签名）。`,
              data: { op },
            }
          }

          const signTool = resolveSignTool(projectDir)
          if (signTool === undefined) {
            return {
              action: 'sign',
              ok: false,
              summary: '找不到 hap-sign-tool.jar：既不在 SDK 的 toolchains/lib 下，也不在工程的 signature/ 目录里。装 DevEco Studio 或把工具放进 <工程>/signature/。',
              data: { stage: 'tool', ...report },
            }
          }
          const haps = findHaps(projectDir)
          const inFile = args.hap
            ? resolve(projectDir, args.hap)
            : pickSignInput({ haps, prefer: 'signed' })
          if (inFile === undefined) {
            return {
              action: 'sign',
              ok: false,
              summary: '没有已签名的 HAP 可验：先 harmony build —— 工程里配了 signingConfigs 的话 hvigor 会直接签出 *-signed.hap；没配就去 DevEco 的 Signing Configs 配一次（那份配置会写进工程，可以进版本管理）。',
              data: { stage: 'input' },
            }
          }

          const java = resolveJava()
          const verified = await verifyApp({ java: java.command, tool: signTool.path, inFile, tmpDir: tmpdir(), run: runCommand })
          for (const path of [verified.certOut, verified.profileOut]) {
            try { unlinkSync(path) } catch {}
          }
          return {
            action: 'sign',
            ok: verified.ok,
            summary: verified.ok
              ? `✓ 签名有效：${basename(inFile)}（证书链与 profile 都验通）${op === 'rebuild' ? '，本次构建产物已重新签名' : ''}`
              : `✗ 签名验证失败：${basename(inFile)}\n${verified.lines.slice(-8).join('\n')}`,
            data: { op, ok: verified.ok, inFile, exitCode: verified.exitCode },
          }
        }
        case 'web': {
          const op = String(args.op ?? 'list').toLowerCase()
          if (!['list', 'dump', 'find', 'click', 'eval'].includes(op)) {
            return { action: 'web', ok: false, summary: `不支持的 web 操作：${op}（可用 list / dump / find / click / eval）`, data: { op } }
          }
          if (op === 'eval') {
            const unsafe = unsafeExpression(args.expression)
            if (unsafe) return { action: 'web', ok: false, summary: unsafe, data: { op } }
          }
          if ((op === 'find' || op === 'click') && !args.query && !args.selector) {
            return { action: 'web', ok: false, summary: `${op} 需要 query=<标题/文本> 或 selector=<CSS 选择器>`, data: { op } }
          }

          const targets = await resolveTargets(exec, args.device)
          if (targets.ids.length === 0) {
            return { action: 'web', ok: false, summary: `没有可用的设备。\n\n${targets.tail.join('\n')}`, data: { unknown: targets.unknown } }
          }
          const device = targets.ids[0]
          const hdc = resolveHdc()
          const scan = await runCommand(hdc.command, ['-t', device, 'shell', 'grep -i devtools_remote /proc/net/unix'], {
            timeoutMs: 20_000,
            signal: exec?.signal,
          })
          const sockets = parseDevtoolsSockets(scan.lines.join('\n'))
          if (sockets.length === 0) {
            return {
              action: 'web',
              ok: false,
              summary: `设备 ${device} 上没有 webview_devtools_remote 套接字。\n\n应用的 ArkWeb 需要先打开远程调试：在 EntryAbility.onCreate 里调用 webview.WebviewController.setWebDebuggingAccess(true)（建议只在 debug 包加），重启应用后再试。\n如果应用还没启动，先用 action=app op=start。`,
              data: { device, sockets: [] },
            }
          }

          const socket = args.pid ? sockets.find((item) => item.pid === Number(args.pid)) : sockets[0]
          if (!socket) {
            return {
              action: 'web',
              ok: false,
              summary: `pid=${args.pid} 没有对应的 webview；当前可用：${sockets.map((item) => item.pid).join(', ')}`,
              data: { device, sockets },
            }
          }

          const port = Number.isInteger(args.port) ? args.port : await findFreePort()
          const forward = await runCommand(hdc.command, ['-t', device, 'fport', `tcp:${port}`, `localabstract:${socket.socket}`], {
            timeoutMs: 20_000,
            signal: exec?.signal,
          })
          if (forward.exitCode !== 0) {
            return {
              action: 'web',
              ok: false,
              summary: `端口转发失败（tcp:${port} → ${socket.socket}）：\n${forward.lines.slice(-4).join('\n')}`,
              data: { device, socket: socket.socket },
            }
          }

          const data = { device, pid: socket.pid, socket: socket.socket, port, op }
          let session
          try {
            const listResponse = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(8000) })
            if (!listResponse.ok) throw new Error(`/json/list 返回 HTTP ${listResponse.status}`)
            const pages = describeTargets(await listResponse.json())
            if (pages.length === 0) throw new Error('CDP 没有返回页面目标')
            data.pages = pages
            if (op === 'list') {
              return {
                action: 'web',
                ok: true,
                summary: [
                  `${device} 的 ArkWeb：pid ${socket.pid}，端口 ${port}，${pages.length} 个页面`,
                  ...pages.map((page, index) => `${index + 1}. ${page.title || '(无标题)'} — ${page.url}`),
                ].join('\n'),
                data,
              }
            }

            session = await CdpSession.connect(pages[0].ws, { timeoutMs: 8000 })
            if (op === 'dump') {
              const dump = JSON.parse(await session.evaluate(domExpression()))
              const tree = formatDomTree(dump)
              data.dump = { title: dump.title, url: dump.url, nodes: dump.nodes.length }
              return {
                action: 'web',
                ok: true,
                summary: [tree.header, ...tree.lines, tree.hidden > 0 ? `…… 还有 ${tree.hidden} 个节点没显示` : '']
                  .filter(Boolean)
                  .join('\n'),
                data,
              }
            }
            if (op === 'find' || op === 'click') {
              const raw = await session.evaluate(hitExpression({ text: args.query, selector: args.selector }))
              const hit = raw ? JSON.parse(raw) : null
              if (!hit) {
                return { action: 'web', ok: false, summary: `页面上没找到${args.query ? `含「${args.query}」` : `匹配 ${args.selector}`}的元素`, data }
              }
              data.hit = hit
              if (op === 'find') {
                return { action: 'web', ok: true, summary: `找到 ${formatHit(hit)}`, data }
              }
              await clickAt(session, hit.x, hit.y)
              await settle(session)
              const after = await session.evaluate('document.body.innerText.replace(/\\s+/g, " ").trim().slice(0, 200)')
              data.after = after
              return {
                action: 'web',
                ok: true,
                summary: `已点击 ${formatHit(hit)}\n点击后正文：${after || '(空)'}`,
                data,
              }
            }

            const value = await session.evaluate(String(args.expression))
            data.value = value
            const shown = typeof value === 'string' ? value : JSON.stringify(value)
            return {
              action: 'web',
              ok: true,
              summary: `页面返回：\n${String(shown ?? '').slice(0, 1200)}`,
              data,
            }
          } catch (error) {
            return {
              action: 'web',
              ok: false,
              summary: `连接 WebView 失败：${error.message}`,
              data,
            }
          } finally {
            session?.close()
            await runCommand(hdc.command, ['-t', device, 'fport', 'rm', `tcp:${port}`], { timeoutMs: 15_000 }).catch(() => {})
          }
        }
        case 'ui': {
          const op = String(args.op ?? 'dump').toLowerCase()
          const { devices } = await listDevices(exec)
          const picked = parseTargets(devices.map((device) => device.id), args.device)
          if (picked.ids.length === 0) {
            return { action: 'ui', ok: false, summary: `没有可用的设备。\n\n${devices.length === 0 ? 'hdc list targets 为空，先连设备。' : `不认识的设备：${picked.unknown.join('、')}`}`, data: { op, devices: [] } }
          }
          const device = picked.ids[0]
          const hdc = resolveHdc().command
          const tap = async (x, y) => runCommand(hdc, ['-t', device, 'shell', 'uitest', 'uiInput', 'click', String(x), String(y)], { timeoutMs: 30_000, signal: exec?.signal })

          if (op === 'dump') {
            const tree = await dumpUiTree(exec, device)
            if (!tree) return { action: 'ui', ok: false, summary: `设备 ${device} 的 UI 树抓取失败（uitest dumpLayout 没返回 JSON）。`, data: { op, device } }
            const nodes = flattenUi(tree).filter((node) => node.visible)
            const clickable = nodes.filter((node) => node.clickable).length
            const shown = nodes.slice(0, 200)
            const summary = [
              `设备 ${device} 的界面：${nodes.length} 个可见节点，其中 ${clickable} 个可点（列出前 ${shown.length} 个）。`,
              shown.map(formatUiNode).join('\n'),
              nodes.length > shown.length ? `…还有 ${nodes.length - shown.length} 个节点未列出` : '',
            ].filter(Boolean).join('\n\n')
            return { action: 'ui', ok: true, summary, data: { op, device, nodeCount: nodes.length, clickable, fingerprint: uiFingerprint(nodes), nodes: shown.map((node) => ({ depth: node.depth, type: node.type, text: node.text, clickable: node.clickable, bounds: node.bounds })) } }
          }

          if (op === 'tree') {
            // dump lists the nodes that matter for tapping; tree keeps the shape,
            // so "this Text sits under that Row" survives into the answer.
            const tree = await dumpUiTree(exec, device)
            if (!tree) return { action: 'ui', ok: false, summary: `设备 ${device} 的组件树抓取失败（uitest dumpLayout 没返回 JSON）。`, data: { op, device } }
            const built = buildUiTree(tree, { bounds: args.bounds === true })
            const header = `设备 ${device} 的组件树：${built.total} 个节点，最深 ${built.maxDepth} 层${built.truncated ? `（只列出前 ${built.nodes.length} 个）` : ''}。`
            return {
              action: 'ui',
              ok: true,
              summary: [header, built.lines.join('\n'), built.truncated ? `…还有 ${built.total - built.nodes.length} 个节点未列出` : ''].filter(Boolean).join('\n\n'),
              data: { op, device, total: built.total, shown: built.nodes.length, maxDepth: built.maxDepth, truncated: built.truncated, nodes: built.nodes },
            }
          }

          if (op === 'find') {
            const query = String(args.text ?? '').trim()
            if (!query) return { action: 'ui', ok: false, summary: 'find 需要 text：要查找的文字。', data: { op, device } }
            const tree = await dumpUiTree(exec, device)
            if (!tree) return { action: 'ui', ok: false, summary: `设备 ${device} 的 UI 树抓取失败。`, data: { op, device } }
            const matches = findUiNodes(flattenUi(tree).filter((node) => node.visible), query)
            return {
              action: 'ui',
              ok: true,
              summary: matches.length === 0
                ? `界面上没有文字包含「${query}」的控件。先跑 op=dump 看当前有哪些文字。`
                : `找到 ${matches.length} 个包含「${query}」的控件（没有点击）：\n${matches.slice(0, 20).map((node) => `${node.clickable ? '· 可点' : '· 只读'} [${node.bounds.x},${node.bounds.y}] ${node.type} "${node.text}"`).join('\n')}`,
              data: {
                op,
                device,
                matches: matches.slice(0, 20).map((node) => ({
                  type: node.type,
                  text: node.text,
                  clickable: node.clickable,
                  bounds: node.bounds,
                  center: { x: node.bounds.x, y: node.bounds.y },
                })),
              },
            }
          }

          if (op === 'wait') {
            // A tap is only half of an interaction: the interesting part is that
            // the next screen actually arrived. Polling the UI tree here keeps
            // that decision out of the model's turn budget.
            const query = String(args.text ?? '').trim()
            if (!query) return { action: 'ui', ok: false, summary: 'wait 需要 text：等它出现（或消失）的文字。', data: { op, device } }
            const absent = args.absent === true
            const timeoutMs = Number.isFinite(Number(args.timeoutMs)) ? Number(args.timeoutMs) : 10_000
            const started = Date.now()
            const outcome = await waitUntil(async () => {
              const tree = await dumpUiTree(exec, device)
              if (!tree) return { ok: false, value: { nodes: 0, hit: null } }
              const nodes = flattenUi(tree).filter((node) => node.visible)
              const hit = findUiNodes(nodes, query)[0] ?? null
              return { ok: absent ? hit === null : hit !== null, value: { nodes: nodes.length, hit } }
            }, { timeoutMs, intervalMs: 400 })
            const elapsed = Math.round((Date.now() - started) / 100) / 10
            const seen = outcome.value ?? { nodes: 0, hit: null }
            const where = seen.hit ? `（${seen.hit.type} "${seen.hit.text}"，中心 [${seen.hit.bounds.x},${seen.hit.bounds.y}]）` : ''
            const summary = outcome.ok
              ? absent
                ? `等了 ${elapsed}s，「${query}」已经不在界面上（探测 ${outcome.attempts} 次）。`
                : `等了 ${elapsed}s，「${query}」出现了${where}（探测 ${outcome.attempts} 次）。`
              : absent
                ? `${elapsed}s 内「${query}」一直还在界面上${where}，当前 ${seen.nodes} 个可见节点。`
                : `${elapsed}s 内没等到「${query}」，当前 ${seen.nodes} 个可见节点。先跑 op=dump 看现在显示的是什么。`
            return {
              action: 'ui',
              ok: outcome.ok,
              summary,
              data: { op, device, query, absent, elapsedMs: Date.now() - started, attempts: outcome.attempts, nodes: seen.nodes, hit: seen.hit ? { type: seen.hit.type, text: seen.hit.text, bounds: seen.hit.bounds } : null },
            }
          }

          if (op === 'assert') {
            // Right after a tap the next frame has not been drawn yet, so a
            // single read reports the screen you just left. waitMs turns the
            // verdict into "did it become true within N ms".
            const waitMs = Number.isFinite(Number(args.waitMs)) ? Math.max(0, Math.min(Number(args.waitMs), 30_000)) : 0
            const retrying = (attempt) => assertEventually(attempt, { timeoutMs: waitMs, intervalMs: 400 })

            // Different phones are often at different screens by the time you
            // ask: one is on login, another on settings. A single expectation
            // cannot say that, so a matrix names one per device.
            if (args.matrix) {
              const all = parseTargets(devices.map((item) => item.id), 'all')
              const plan = parseAssertMatrix(args.matrix, all.ids)
              if (plan.errors.length > 0) {
                return {
                  action: 'ui',
                  ok: false,
                  summary: `matrix 写法有问题，没有抓任何界面：\n${plan.errors.map((item) => `- ${item}`).join('\n')}`,
                  data: { op, stage: 'matrix', errors: plan.errors },
                }
              }
              if (plan.unknown.length > 0) {
                return {
                  action: 'ui',
                  ok: false,
                  summary: `matrix 里的设备没有连接：${plan.unknown.join(', ')}\n\n可用设备：${all.ids.join(', ') || '（无）'}`,
                  data: { op, stage: 'matrix', unknown: plan.unknown },
                }
              }
              const rows = await Promise.all(plan.entries.map((entry) => retrying(async () => {
                const tree = await dumpUiTree(exec, entry.device)
                if (!tree) return { device: entry.device, expect: entry.expect, ok: false, reason: 'UI 树抓取失败', nodeCount: 0, fingerprint: '' }
                const nodes = flattenUi(tree).filter((node) => node.visible)
                const verdict = assertUi(nodes, { text: entry.expect })
                const failed = verdict.checks.find((check) => !check.pass)
                return {
                  device: entry.device,
                  expect: entry.expect,
                  ok: verdict.ok,
                  reason: verdict.error ?? (failed ? `实际 ${failed.actual}，期望 ${failed.expected}` : null),
                  nodeCount: nodes.length,
                  fingerprint: uiFingerprint(nodes),
                }
              })))
              const passedRows = rows.filter((row) => row.ok)
              return {
                action: 'ui',
                ok: passedRows.length === rows.length,
                summary: [`界面断言（按 matrix，${passedRows.length}/${rows.length} 台符合预期）：`, ...rows.map(formatAssertMatrixRow)].join('\n'),
                data: {
                  op,
                  matrix: rows.map(({ device: rowDevice, expect, ok, reason, nodeCount, fingerprint }) => ({ device: rowDevice, expect, ok, reason, nodeCount, fingerprint })),
                },
              }
            }

            // A screenshot tells a human "looks right"; this tells the loop
            // "the screen is the one I expected", which is what makes an
            // iteration repeatable after a tap. With several devices it is the
            // same expectation on each of them: one table, per-device verdict.
            const readOne = async (targetDevice) => {
              const tree = await dumpUiTree(exec, targetDevice)
              if (!tree) return { device: targetDevice, ok: false, error: 'UI 树抓取失败', checks: [], nodeCount: 0, fingerprint: '' }
              const nodes = flattenUi(tree).filter((node) => node.visible)
              const verdict = assertUi(nodes, {
                text: args.text,
                absent: args.absent === true,
                count: args.count,
                fingerprint: args.fingerprint,
              })
              return { device: targetDevice, ok: verdict.ok, error: verdict.error ?? null, checks: verdict.checks, nodeCount: nodes.length, fingerprint: uiFingerprint(nodes) }
            }

            // A retry wrapper, not a second reader: waitMs only decides how long
            // the same single read is allowed to keep saying "not yet".
            const runOne = (targetDevice) => assertEventually(() => readOne(targetDevice), { timeoutMs: waitMs, intervalMs: 400 })

            if (picked.ids.length === 1) {
              const row = await runOne(picked.ids[0])
              if (row.error && row.checks.length === 0 && row.nodeCount === 0) {
                return { action: 'ui', ok: false, summary: `设备 ${row.device} 的 UI 树抓取失败。`, data: { op, device: row.device } }
              }
              const waited = row.attempts > 1 ? `，等了 ${(row.elapsedMs / 1000).toFixed(1)}s、读取 ${row.attempts} 次` : ''
              const lines = row.checks.map((check) => `${check.pass ? '✓' : '✗'} ${check.name}${check.pass ? '' : `（实际 ${check.actual}，期望 ${check.expected}）`}`)
              const summary = row.ok
                ? [`界面符合预期（${row.nodeCount} 个可见节点，指纹 ${row.fingerprint}${waited}）。`, lines.join('\n')].join('\n\n')
                : [row.error ?? `界面不符合预期（${row.nodeCount} 个可见节点，指纹 ${row.fingerprint}${waited}）。`, lines.join('\n'), row.error ? '' : '先跑 op=dump 看现在的界面，或用 op=dump 拿新指纹。'].filter(Boolean).join('\n\n')
              return { action: 'ui', ok: row.ok, summary, data: { op, device: row.device, fingerprint: row.fingerprint, nodeCount: row.nodeCount, checks: row.checks } }
            }

            const rows = await Promise.all(picked.ids.map(runOne))
            const passed = rows.filter((row) => row.ok)
            const lines = [
              `界面断言（${passed.length}/${rows.length} 台符合预期）：`,
              ...rows.map((row) => formatAssertRow(row)),
            ]
            if (passed.length < rows.length && args.fingerprint) {
              lines.push('指纹不一致的机器：先确认它们跑的是同一版本、同一分辨率；指纹包含坐标，不同机型本就不会相同，跨机型应改用 text 或 count 断言。')
            }
            return {
              action: 'ui',
              ok: passed.length === rows.length,
              summary: lines.join('\n'),
              data: {
                op,
                devices: rows.map((row) => ({
                  device: row.device,
                  ok: row.ok,
                  fingerprint: row.fingerprint,
                  nodeCount: row.nodeCount,
                  failed: row.checks.filter((check) => !check.pass).map((check) => check.name),
                  error: row.error ?? null,
                })),
              },
            }
          }

          if (op === 'tap') {
            let x = Number(args.x)
            let y = Number(args.y)
            let target = null
            if (!Number.isFinite(x) || !Number.isFinite(y)) {
              if (!args.text) return { action: 'ui', ok: false, summary: 'tap 需要 text（按文字找控件）或 x/y 坐标。', data: { op, device } }
              const tree = await dumpUiTree(exec, device)
              if (!tree) return { action: 'ui', ok: false, summary: `设备 ${device} 的 UI 树抓取失败。`, data: { op, device } }
              target = findUiNode(flattenUi(tree).filter((node) => node.visible), args.text)
              if (!target) return { action: 'ui', ok: false, summary: `界面上找不到文字包含「${args.text}」的控件。先跑 op=dump 看当前有哪些文字。`, data: { op, device } }
              x = target.bounds.x
              y = target.bounds.y
            }
            const run = await tap(x, y)
            const ok = run.exitCode === 0 && !/error|fail/i.test(uiOutput(run))
            return {
              action: 'ui',
              ok,
              summary: ok
                ? `已在设备 ${device} 点击 ${target ? `「${target.text}」` : `坐标 (${x}, ${y})`}。`
                : `点击失败：${run.lines.slice(-4).join('\n')}`,
              data: { op, device, x, y, matched: target ? { text: target.text, type: target.type, bounds: target.bounds } : null },
            }
          }

          if (op === 'input') {
            if (!args.text) return { action: 'ui', ok: false, summary: 'input 需要 text：要输入的内容。', data: { op, device } }
            const hasPoint = Number.isFinite(Number(args.x)) && Number.isFinite(Number(args.y))
            const uiArgs = hasPoint
              ? ['uitest', 'uiInput', 'inputText', String(Number(args.x)), String(Number(args.y)), args.text]
              : ['uitest', 'uiInput', 'text', args.text]
            const run = await runCommand(hdc, ['-t', device, 'shell', ...uiArgs], { timeoutMs: 30_000, signal: exec?.signal })
            const ok = run.exitCode === 0 && !/error|fail/i.test(uiOutput(run))
            return {
              action: 'ui',
              ok,
              summary: ok ? `已输入「${args.text}」${hasPoint ? `到 (${args.x}, ${args.y})` : '（输入到当前焦点）'}。` : `输入失败：${run.lines.slice(-4).join('\n')}`,
              data: { op, device, text: args.text, focused: !hasPoint },
            }
          }

          if (op === 'key') {
            const key = String(args.key ?? '').trim()
            if (!key) return { action: 'ui', ok: false, summary: 'key 需要 key：Back / Home / Power 或数字 keyID。', data: { op, device } }
            const run = await runCommand(hdc, ['-t', device, 'shell', 'uitest', 'uiInput', 'keyEvent', key], { timeoutMs: 30_000, signal: exec?.signal })
            const ok = run.exitCode === 0 && !/error|fail/i.test(uiOutput(run))
            return { action: 'ui', ok, summary: ok ? `已向设备 ${device} 发送按键 ${key}。` : `按键失败：${run.lines.slice(-4).join('\n')}`, data: { op, device, key } }
          }

          if (op === 'swipe') {
            const [fromX, fromY, toX, toY] = [args.fromX, args.fromY, args.toX, args.toY].map(Number)
            if (![fromX, fromY, toX, toY].every(Number.isFinite)) {
              return { action: 'ui', ok: false, summary: 'swipe 需要 fromX/fromY/toX/toY。', data: { op, device } }
            }
            const run = await runCommand(hdc, ['-t', device, 'shell', 'uitest', 'uiInput', 'swipe', String(fromX), String(fromY), String(toX), String(toY), '600'], { timeoutMs: 30_000, signal: exec?.signal })
            const ok = run.exitCode === 0 && !/error|fail/i.test(uiOutput(run))
            return { action: 'ui', ok, summary: ok ? `已滑动 (${fromX},${fromY}) → (${toX},${toY})。` : `滑动失败：${run.lines.slice(-4).join('\n')}`, data: { op, device } }
          }

          return { action: 'ui', ok: false, summary: `不支持的 ui 操作：${op}（可用 dump / tap / input / key / swipe）`, data: { op, device } }
        }
        case 'trace': {
          const seconds = Math.min(Math.max(Number(args.seconds ?? 5), 1), 30)
          const categories = String(args.categories ?? 'ace app sched graphics').trim()
          const { devices } = await listDevices(exec)
          const picked = parseTargets(devices.map((device) => device.id), args.device)
          if (picked.ids.length === 0) {
            return { action: 'trace', ok: false, summary: '没有可用的设备。先连一台再抓 trace。', data: { seconds, categories } }
          }
          const device = picked.ids[0]
          const hdc = resolveHdc().command
          const remote = `/data/local/tmp/harmony-trace-${Date.now()}.ftrace`

          const capture = async () => runCommand(hdc, ['-t', device, 'shell', `hitrace -t ${seconds} -b 8192 -o ${remote} ${categories}`], { timeoutMs: (seconds + 30) * 1000, signal: exec?.signal })
          let run = await capture()
          let text = run.lines.join('\n')
          if (/OpenRecording failed/i.test(text)) {
            // The trace service keeps the ring buffer busy after DevEco or a
            // previous capture. Restarting the snapshot server once is cheaper
            // than telling the user to reboot the phone.
            await runCommand(hdc, ['-t', device, 'shell', 'hitrace --stop_bgsrv'], { timeoutMs: 30_000, signal: exec?.signal })
            await runCommand(hdc, ['-t', device, 'shell', 'hitrace --start_bgsrv'], { timeoutMs: 30_000, signal: exec?.signal })
            run = await capture()
            text = run.lines.join('\n')
          }
          if (/OpenRecording failed/i.test(text)) {
            return {
              action: 'trace',
              ok: false,
              summary: `抓 trace 失败：${text.split('\n').slice(-3).join('\n')}\n\n这是设备的 trace 服务被占用（常见于 DevEco Studio 的 Profiler 正开着），不是本插件的错误。先关掉 DevEco 的性能分析，或重启设备后重试。`,
              data: { device, seconds, categories, stage: 'capture' },
            }
          }

          const dir = join(tmpdir(), 'dsh-harmony-trace')
          mkdirSync(dir, { recursive: true })
          const local = join(dir, `${Date.now()}.ftrace`)
          const pulled = await runCommand(hdc, ['-t', device, 'file', 'recv', remote, local], { timeoutMs: 120_000, signal: exec?.signal })
          await runCommand(hdc, ['-t', device, 'shell', `rm -f ${remote}`], { timeoutMs: 15_000, signal: exec?.signal })
          if (pulled.exitCode !== 0 || !existsSync(local)) {
            return { action: 'trace', ok: false, summary: `trace 文件拉不下来：${pulled.lines.slice(-3).join('\n')}`, data: { device, seconds, categories, stage: 'pull' } }
          }

          const lines = readFileSync(local, 'utf8').split(/\r?\n/)
          const summary = summarizeTrace(lines)
          return {
            action: 'trace',
            ok: true,
            summary: `${formatTraceSummary(summary)}\n\n原始文件：${local}（${formatBytes(statSync(local).size)}，可以拿去 perfetto 看火焰图）`,
            data: { device, seconds, categories, local, bytes: statSync(local).size, parsed: summary.parsed, durationMs: summary.durationMs },
          }
        }

        case 'db': {
          const op = String(args.op ?? 'list').toLowerCase()
          if (op !== 'list' && op !== 'query' && op !== 'tables') {
            return { action: 'db', ok: false, summary: `不支持的 op：${op}。可用 list / query / tables。`, data: { op } }
          }
          const { devices } = await listDevices(exec)
          const picked = parseTargets(devices.map((device) => device.id), args.device)
          if (picked.ids.length === 0) {
            return { action: 'db', ok: false, summary: '没有可用的设备。先连一台再查库。', data: { op } }
          }
          const device = picked.ids[0]
          const hdc = resolveHdc().command
          const bundle = args.bundleName ? String(args.bundleName) : (inferTarget(projectRoot(ctx, exec, args.projectDir))?.bundleName ?? '')
          if (!bundle && !args.remote) {
            return { action: 'db', ok: false, summary: '不知道查哪个应用的库：给 bundleName，或者直接用 remote 给一个设备上的 .db 路径。', data: { op } }
          }
          const shell = async (command, timeoutMs = 30_000) =>
            runCommand(hdc, ['-t', device, 'shell', command], { timeoutMs, signal: exec?.signal })

          let databaseFile = args.remote ? String(args.remote) : ''
          if (!databaseFile) {
            const found = await shell(`ls -d /data/app/el2/*/database/${bundle} 2>/dev/null | head -1`)
            const dir = found.lines.join('').trim()
            if (!dir) {
              return {
                action: 'db',
                ok: false,
                summary: `在设备上没找到 ${bundle} 的数据库目录（试过 /data/app/el2/*/database/${bundle}）。\n可能应用没装、没建过库，或这台设备不是 root（hdc shell id 看 uid）。`,
                data: { op, device, bundle },
              }
            }
            const listing = await shell(`find ${dir} -name '*.db' 2>/dev/null | head -40`)
            const files = listing.lines.map((line) => line.trim()).filter((line) => line.endsWith('.db'))
            if (files.length === 0) {
              return { action: 'db', ok: false, summary: `${dir} 下没有 .db 文件。`, data: { op, device, bundle, dir } }
            }
            if (op === 'list') {
              const sizes = await shell(`ls -la ${files.map((file) => `'${file}'`).join(' ')} 2>/dev/null`)
              return {
                action: 'db',
                ok: true,
                summary: `${bundle}：${files.length} 个数据库\n${files.map((file) => `- ${file.replace(dir + '/', '')}`).join('\n')}\n\n用 op=query remote=<其中一个> sql=\"select name from sqlite_master where type='table'\" 看表。`,
                data: { op, device, bundle, dir, files },
              }
            }
            if (files.length > 1) {
              return {
                action: 'db',
                ok: false,
                summary: `这个应用有 ${files.length} 个数据库，用 remote 指定其中一个：\n${files.map((file) => `- ${file}`).join('\n')}`,
                data: { op, device, bundle, dir, files },
              }
            }
            databaseFile = files[0]
          }

          if (op === 'list') {
            return { action: 'db', ok: true, summary: `${databaseFile}`, data: { op, device, bundle, databaseFile } }
          }

          // tables answers the first question at a new database ("what is in
          // here") without making the caller write sqlite_master by hand.
          if (op === 'tables') {
            const dir = join(tmpdir(), 'dsh-harmony-db', `${Date.now()}`)
            mkdirSync(dir, { recursive: true })
            const local = join(dir, basename(databaseFile))
            for (const suffix of ['', '-wal', '-shm']) {
              await runCommand(hdc, ['-t', device, 'file', 'recv', `${databaseFile}${suffix}`, `${local}${suffix}`], { timeoutMs: 120_000, signal: exec?.signal })
            }
            if (!existsSync(local)) {
              return { action: 'db', ok: false, summary: `拉不下来 ${databaseFile}（应用沙箱通常要 root；hdc shell id 确认 uid=0）`, data: { op, device, databaseFile } }
            }
            const described = await describeDatabase({ file: local })
            return {
              action: 'db',
              ok: described.ok,
              summary: `${databaseFile}\n${described.summary}`,
              data: { op, device, databaseFile, local, tables: described.tables },
            }
          }

          const verdict = checkReadOnlySql(args.sql)
          if (!verdict.ok) {
            return { action: 'db', ok: false, summary: `拒绝执行：${verdict.reason}`, data: { op, device, databaseFile } }
          }

          const dir = join(tmpdir(), 'dsh-harmony-db', `${Date.now()}`)
          mkdirSync(dir, { recursive: true })
          const local = join(dir, basename(databaseFile))
          for (const suffix of ['', '-wal', '-shm']) {
            const from = `${databaseFile}${suffix}`
            const to = `${local}${suffix}`
            const pulled = await runCommand(hdc, ['-t', device, 'file', 'recv', from, to], { timeoutMs: 120_000, signal: exec?.signal })
            if (suffix === '' && (pulled.exitCode !== 0 || !existsSync(to))) {
              return {
                action: 'db',
                ok: false,
                summary: `拉不下来 ${from}：${pulled.lines.slice(-3).join('\n') || '设备上没有这个文件'}\n（应用沙箱里的库通常要 root；hdc shell id 确认 uid=0）`,
                data: { op, device, databaseFile },
              }
            }
          }

          const result = await queryDatabase({ file: local, sql: String(args.sql), maxRows: 50 })
          return {
            action: 'db',
            ok: result.ok,
            summary: result.ok
              ? `${databaseFile}\n${result.summary}${result.truncated ? '\n（只显示前 50 行）' : ''}`
              : result.summary,
            data: { op, device, databaseFile, local, columns: result.columns ?? [], rowCount: result.rows?.length ?? 0 },
          }
        }

        case 'file': {
          const op = String(args.op ?? 'pull').toLowerCase()
          // Validate the request before probing devices: a missing `remote` is a
          // usage mistake, and reporting "no device" first hides it.
          if (!args.remote) {
            return { action: 'file', ok: false, summary: `${op} 需要 remote：设备上的绝对路径，例如 /data/local/tmp/app.log。`, data: { op } }
          }
          const { devices } = await listDevices(exec)
          const picked = parseTargets(devices.map((device) => device.id), args.device)
          if (picked.ids.length === 0) {
            return { action: 'file', ok: false, summary: `没有可用的设备。\n\n${devices.length === 0 ? 'hdc list targets 为空，先连设备。' : `不认识的设备：${picked.unknown.join('、')}`}`, data: { op, devices: [] } }
          }
          const device = picked.ids[0]
          const hdc = resolveHdc().command
          const remote = String(args.remote)

          if (op === 'pull') {
            const dir = join(tmpdir(), 'dsh-harmony-files')
            mkdirSync(dir, { recursive: true })
            const name = (args.local ? basename(String(args.local)) : basename(remote)) || 'pulled.bin'
            const local = args.local ? resolve(String(args.local)) : join(dir, `${Date.now()}-${name.replace(/[^\w.-]+/g, '_')}`)
            if (args.local) mkdirSync(dirname(local), { recursive: true })
            const run = await runCommand(hdc, ['-t', device, 'file', 'recv', remote, local], { timeoutMs: 120_000, signal: exec?.signal })
            const ok = run.exitCode === 0 && existsSync(local) && !/error|fail|not exist/i.test(run.lines.join('\n'))
            const size = ok ? statSync(local).size : null
            return {
              action: 'file',
              ok,
              summary: ok
                ? `已从 ${device} 拉取 ${remote} → ${local}（${size} 字节）。`
                : `拉取失败：${run.lines.slice(-6).join('\n') || `设备上可能没有 ${remote}`}`,
              data: { op, device, remote, local, bytes: size },
            }
          }

          if (op === 'ls' || op === 'cat' || op === 'du') {
            const shell = async (command, timeoutMs = 20_000) =>
              runCommand(hdc, ['-t', device, 'shell', command], { timeoutMs, signal: exec?.signal })
            const quoted = `'${remote.replace(/'/g, "'\\''")}'`

            if (op === 'ls') {
              const run = await shell(`ls -la ${quoted}`)
              const text = run.lines.join('\n')
              if (/No such file|not found|Permission denied/i.test(text)) {
                return { action: 'file', ok: false, summary: `列目录失败：${text.split('\n').slice(-3).join('\n')}`, data: { op, device, remote } }
              }
              const entries = parseLsListing(text)
              const dirs = entries.filter((entry) => entry.dir).length
              return {
                action: 'file',
                ok: true,
                summary: entries.length === 0
                  ? `${remote} 是空的。`
                  : `${remote}：${entries.length} 项（${dirs} 个目录）\n${entries.slice(0, 60).map(formatEntry).join('\n')}${entries.length > 60 ? `\n… 还有 ${entries.length - 60} 项，用 ls 看子目录` : ''}`,
                data: { op, device, remote, entries },
              }
            }

            if (op === 'cat') {
              const maxBytes = Number(args.seconds ?? 0) > 0 ? Number(args.seconds) : 65_536
              const run = await shell(`head -c ${Math.min(maxBytes, 1_048_576)} ${quoted}`, 30_000)
              const text = run.lines.join('\n')
              if (/No such file|not found|Permission denied/i.test(text)) {
                return { action: 'file', ok: false, summary: `读取失败：${text.split('\n').slice(-3).join('\n')}`, data: { op, device, remote } }
              }
              const truncated = Buffer.byteLength(text) >= maxBytes
              return {
                action: 'file',
                ok: true,
                summary: `${remote}（最多 ${formatBytes(maxBytes)}）：\n${text}${truncated ? `\n… 只读到前 ${formatBytes(maxBytes)}，要更多用 pull` : ''}`,
                data: { op, device, remote, maxBytes, text },
              }
            }

            const run = await shell(`du -sk ${quoted}`, 60_000)
            const kb = parseDuKb(run.lines.join('\n'))
            if (kb === undefined) {
              return { action: 'file', ok: false, summary: `算目录大小失败：${run.lines.slice(-3).join('\n') || '设备上没有 du'}`, data: { op, device, remote } }
            }
            return {
              action: 'file',
              ok: true,
              summary: `${remote}：${formatBytes(kb * 1024)}（du -sk ${kb} KB）`,
              data: { op, device, remote, kb, bytes: kb * 1024 },
            }
          }

          if (op === 'send') {
            if (!args.local) return { action: 'file', ok: false, summary: 'send 需要 local：本机文件路径。', data: { op, device, remote } }
            const local = resolve(String(args.local))
            if (!existsSync(local)) return { action: 'file', ok: false, summary: `本机没有这个文件：${local}`, data: { op, device, remote, local } }
            const run = await runCommand(hdc, ['-t', device, 'file', 'send', local, remote], { timeoutMs: 120_000, signal: exec?.signal })
            const ok = run.exitCode === 0 && !/error|fail/i.test(run.lines.join('\n'))
            return {
              action: 'file',
              ok,
              summary: ok ? `已把 ${local} 推到 ${device}:${remote}。` : `推送失败：${run.lines.slice(-6).join('\n')}`,
              data: { op, device, remote, local, bytes: statSync(local).size },
            }
          }

          return { action: 'file', ok: false, summary: `不支持的 file 操作：${op}（可用 pull / send）`, data: { op, device } }
        }
        case 'screenshot': {
          const targets = await resolveTargets(exec, args.device)
          if (targets.ids.length === 0) {
            return {
              action: 'screenshot',
              ok: false,
              summary: `没有可用的设备。\n\n${targets.tail.join('\n')}`,
              data: { unknown: targets.unknown },
            }
          }
          const shots = []
          for (const id of targets.ids) {
            shots.push({ device: id, ...(await captureScreenshot(exec, { device: id, label: args.label })) })
          }
          const ok = shots.some((shot) => shot.ok)
          const lines = [
            ok ? `截图完成（${shots.filter((s) => s.ok).length}/${shots.length} 台）` : '截图失败',
            ...shots.map((shot) => shot.ok
              ? `- ${shot.device}: ${shot.path}${shot.width ? `（${shot.width}x${shot.height}）` : ''}`
              : `- ${shot.device}: ${shot.tail.join(' ')}`),
          ]
          return { action: 'screenshot', ok, summary: lines.join('\n'), data: { shots } }
        }
        case 'app': {
          const targets = await resolveTargets(exec, args.device)
          if (targets.ids.length === 0) {
            return {
              action: 'app',
              ok: false,
              summary: `没有可用的设备。\n\n${targets.tail.join('\n')}`,
              data: { unknown: targets.unknown },
            }
          }
          const op = args.op ?? 'start'
          let bundleName = args.bundleName
          let ability = args.ability
          if (!bundleName) {
            const target = inferTarget(projectRoot(ctx, exec, args.projectDir))
            bundleName = target.bundleName
            ability = ability ?? target.ability
          }
          if (!bundleName) {
            return { action: 'app', ok: false, summary: '无法确定 bundleName：工程里没读到 AppScope/app.json5，也没有显式传入。', data: { stage: 'resolve' } }
          }
          const results = []
          for (const id of targets.ids) {
            const run = op === 'query' ? queryApp : controlApp
            results.push({ device: id, ...(await run(exec, { device: id, op, bundleName, ability })) })
          }
          if (op === 'query') {
            const lines = results.map((result) => {
              if (!result.installed) return `- ${result.device}: 未安装 ${bundleName}`
              const version = result.versionName || result.versionCode || '版本未知'
              const kind = result.distributionType ? ` · ${result.distributionType}` : ''
              const when = result.updateTime ? ` · 更新于 ${new Date(result.updateTime).toLocaleString('zh-CN', { hour12: false })}` : ''
              return `- ${result.device}: 已安装 ${bundleName} · ${version}${kind}${when}`
            })
            const head = results.every((result) => result.installed)
              ? `${bundleName} 在 ${results.length} 台设备上都已安装`
              : `${bundleName} 在 ${results.filter((result) => result.installed).length}/${results.length} 台设备上已安装`
            return { action: 'app', ok: true, summary: [head, ...lines].join('\n'), data: { op, bundleName, results } }
          }
          const ok = results.some((result) => result.ok)
          const label = { start: '启动', stop: '停止', clear: '清空数据', uninstall: '卸载' }[op] ?? op
          const lines = [
            ok ? `已在 ${results.filter((r) => r.ok).length}/${results.length} 台设备上${label} ${bundleName}` : `${label} ${bundleName} 失败`,
            ...results.map((result) => `- ${result.device}: ${result.ok ? '成功' : (result.tail.join(' ') || '失败')}`),
          ]
          return { action: 'app', ok, summary: lines.join('\n'), data: { op, bundleName, results } }
        }
        case 'deploy': {
          const projectDir = args.hap ? undefined : projectRoot(ctx, exec, args.projectDir)
          const hap = (args.hap ? nativePath(args.hap) : undefined)
            ?? (projectDir ? findHaps(projectDir, 1)[0]?.path : undefined)
          if (!hap) throw new Error('没有可安装的 .hap：先跑 action=build，或显式传 hap 路径。')

          const targets = await resolveTargets(exec, args.device)
          if (targets.ids.length === 0) {
            return {
              action: 'deploy',
              ok: false,
              summary: `没有可用的设备${targets.unknown.length > 0 ? `（未连接：${targets.unknown.join(', ')}）` : ''}。\n\n${targets.tail.join('\n')}`,
              data: { hap, devices: [], unknown: targets.unknown },
            }
          }

          const hdc = resolveHdc()
          const results = await Promise.all(targets.ids.map(async (device) => {
            const install = await installOnDevice(hdc, device, hap, { projectDir }, exec)
            let started = false
            if (install.installed && args.bundleName && args.ability) {
              const start = await runCommand(
                hdc.command,
                ['-t', device, 'shell', 'aa', 'start', '-a', args.ability, '-b', args.bundleName],
                { timeoutMs: 60_000, signal: exec?.signal },
              )
              started = start.exitCode === 0 && !/error/i.test(start.lines.join('\n'))
            }
            return { device, ...install, started, errors: parseOutput(install.lines).errors }
          }))

          const okCount = results.filter((entry) => entry.installed).length
          const lines = []
          if (results.length === 1) {
            const only = results[0]
            lines.push(only.installed ? `安装成功：${hap}` : `安装失败：${hap}（exit=${only.exitCode ?? 'null'}）`)
            if (only.started) lines.push('已拉起 Ability。')
            if (only.errors.length > 0) lines.push(`错误：\n${formatErrors(only.errors)}`)
            if (!only.installed && only.errors.length === 0) lines.push(`输出尾部：\n${only.lines.slice(-15).join('\n')}`)
          } else {
            lines.push(`安装到 ${results.length} 个设备：${okCount} 个成功`)
            for (const entry of results) {
              const parts = [entry.installed ? '成功' : `失败（exit=${entry.exitCode ?? 'null'}）`]
              if (entry.started) parts.push('已拉起')
              if (entry.errors.length > 0) parts.push(`首个错误：${entry.errors[0].message}`)
              lines.push(`- ${entry.device}: ${parts.join('，')}`)
            }
            const failed = results.filter((entry) => !entry.installed)
            if (failed.length > 0) {
              lines.push(`失败详情：\n${failed.map((entry) => `[${entry.device}]\n${entry.errors.length > 0 ? formatErrors(entry.errors) : entry.lines.slice(-10).join('\n')}`).join('\n\n')}`)
            }
          }

          return {
            action: 'deploy',
            ok: okCount === results.length,
            summary: lines.join('\n\n'),
            data: {
              hap,
              device: results[0].device,
              started: results[0].started,
              installExitCode: results[0].exitCode ?? -1,
              errors: results[0].errors,
              outputTail: results[0].lines.slice(-15),
              devices: results.map((entry) => ({
                device: entry.device,
                installed: entry.installed,
                started: entry.started,
                staged: entry.staged,
                exitCode: entry.exitCode,
              })),
            },
          }
        }
        case 'reload':
        case 'run': {
          const actionName = args.action === 'reload' ? 'reload' : 'run'
          // Validate the plan before a 90-second build: a typo in the matrix
          // should not cost the compile, and "no device" is a different answer
          // from "your plan is malformed".
          if (args.matrix) {
            const early = parseDeviceMatrix(args.matrix, [])
            if (early.errors.length > 0) {
              return {
                action: actionName,
                ok: false,
                summary: `matrix 写法有问题，没有构建也没有安装：\n${early.errors.map((item) => `- ${item}`).join('\n')}`,
                data: { stage: 'matrix', errors: early.errors },
              }
            }
          }

          // Nothing changed since the last build? Then the fastest correct thing
          // is to install what is already on disk. (A tool argument cannot carry
          // this: the schema drops unknown keys before execute sees them.)
          const runProjectDir = projectRoot(ctx, exec, args.projectDir)
          // `reload` means “I just changed code”: skipping the build would report
          // success without compiling anything, which is worse than a slow rebuild.
          const fresh = args.hsp || actionName === 'reload' ? null : freshArtifact(runProjectDir)
          const compiled = fresh
            ? {
                ok: true,
                summary: `构建：跳过（${basename(fresh.hap)} 比工程里所有源码都新，省掉这次 hvigor 调用；要强制重建加 clean: true）`,
                data: { projectDir: runProjectDir, artifacts: [fresh.hap], reused: true, hints: [], commandLine: '(跳过构建)' },
              }
            : await build({ ...args, fastCompile: actionName === 'reload' }, exec)
          if (!compiled.ok) {
            return {
              action: actionName,
              ok: false,
              summary: `run 在「编译」阶段失败，后续步骤未执行。\n\n${compiled.summary}`,
              data: { stage: 'build', build: compiled.data },
            }
          }

          // A reused build has no timing and hvigor never ran, so report what is
          // actually true instead of "NaN s, unsigned".
          const compileLine = compiled.data.reused
            ? `编译：跳过（${basename(compiled.data.artifacts[0])} 比源码新）`
            : `编译：成功（${Math.round(compiled.data.durationMs / 1000)}s，${compiled.data.artifacts.length} 个产物${compiled.data.signed ? '，已签名' : '，未签名'}）`
          const target = inferTarget(compiled.data.projectDir)
          const bundleName = args.bundleName ?? target.bundleName
          const ability = args.ability ?? target.ability
          const hap = (args.hap ? nativePath(args.hap) : undefined)
            ?? compiled.data.artifacts.find((path) => /signed/i.test(path) && !/unsigned/i.test(path))
            ?? compiled.data.artifacts[0]
          if (!hap) {
            return {
              action: actionName,
              ok: false,
              summary: `编译成功，但没有新生成的 .hap 可安装。\n\n${compiled.summary}`,
              data: { stage: 'artifact', build: compiled.data },
            }
          }

          // A matrix names its devices per line, so it must be checked against
          // every connected device — resolving the default target here would
          // reject the second phone on a plan that was written correctly.
          const targets = await resolveTargets(exec, args.matrix ? 'all' : args.device)
          if (targets.ids.length === 0) {
            return {
              action: actionName,
              ok: false,
              summary: `编译成功，但没有已连接的设备，安装未执行${targets.unknown.length > 0 ? `（未连接：${targets.unknown.join(', ')}）` : ''}。\n\n${targets.tail.join('\n')}`,
              data: { stage: 'device', build: compiled.data, hap, unknown: targets.unknown },
            }
          }

          // Self-repair on evidence, once: `dependent module does not exist` is
          // almost always a shared module whose HSP was never built (an earlier
          // assembleHsp interrupted, or a module added since). Building it here
          // costs one extra hsp pass but turns a dead end into a deploy.
          const repairs = []
          const declaredShared = declaredSharedModules(compiled.data.projectDir)
          const producedShared = sharedPackages(compiled.data.projectDir)
          const missingShared = missingSharedModules(declaredShared, producedShared)
          if (missingShared.length > 0 && args.hsp !== true) {
            const repaired = await build({ ...args, hsp: true }, exec)
            repairs.push(`缺 shared 产物（${missingShared.join('、')}），自动补建${repaired.ok ? '成功' : '失败'}`)
          }
          const hdc = resolveHdc()
          const unsignedHint = !compiled.data.signed && compiled.data.signingConfigured === false
            ? '这个 HAP 未签名且工程没有 signingConfigs，真机会拒绝安装。先在 DevEco Studio 里配好自动签名。'
            : ''

          // Per-device plans: one build, then each device does only what its
          // line says. Useful when one phone is the demo unit and another only
          // needs the app installed (or installed, exercised and removed).
          if (args.matrix) {
            const matrix = parseDeviceMatrix(args.matrix, targets.ids)
            const available = targets.ids.join(', ') || '（无）'
            if (matrix.errors.length > 0) {
              return {
                action: actionName,
                ok: false,
                summary: `matrix 写法有问题，没有执行任何安装：\n${matrix.errors.map((item) => `- ${item}`).join('\n')}\n\n可用设备：${available}`,
                data: { stage: 'matrix', build: compiled.data, errors: matrix.errors },
              }
            }
            if (matrix.unknown.length > 0) {
              return {
                action: actionName,
                ok: false,
                summary: `matrix 里的设备没有连接：${matrix.unknown.join(', ')}\n\n可用设备：${available}`,
                data: { stage: 'matrix', build: compiled.data, unknown: matrix.unknown },
              }
            }

            const rows = await Promise.all(matrix.entries.map(async (entry) => {
              const install = await installOnDevice(hdc, entry.device, hap, compiled.data, exec)
              const row = {
                device: entry.device,
                action: entry.action,
                installed: install.installed,
                started: null,
                logLines: null,
                crashed: false,
                uninstalled: null,
                install,
                run: null,
              }
              if (!install.installed || entry.action === 'install') return row

              const run = await launchAndCapture(hdc, entry.device, { bundleName, ability, seconds: args.seconds ?? 6, exec })
              row.run = run
              row.started = run.started
              row.logLines = run.logs.captured
              row.crashed = run.signals.length > 0
              if (entry.action === 'uninstall') {
                const removed = await runCommand(hdc.command, ['-t', entry.device, 'uninstall', bundleName], { timeoutMs: 60_000, signal: exec?.signal })
                row.uninstalled = removed.exitCode === 0 && !/fail|error|not found/i.test(removed.lines.join('\n'))
              }
              return row
            }))

            const failedRows = rows.filter((row) => !row.installed)
            const crashedRows = rows.filter((row) => row.crashed)
            const lines = [
              `harmony ${actionName} 完成（按 matrix 执行，${rows.length - failedRows.length}/${rows.length} 个设备安装成功）`,
              compileLine,
              '矩阵：',
              ...rows.map((row) => formatMatrixRow(row)),
            ]
            for (const row of failedRows) {
              const errors = parseOutput(row.install.lines).errors
              lines.push(`[${row.device}] 安装失败（exit=${row.install.exitCode ?? 'null'}）\n${errors.length > 0 ? formatErrors(errors) : row.install.lines.slice(-8).join('\n')}`)
            }
            if (crashedRows.length > 0) {
              lines.push(`崩溃信号：\n${crashedRows.map((row) => `[${row.device}]\n${row.run.signals.slice(-4).join('\n')}`).join('\n')}`)
            }
            if (failedRows.length === rows.length) {
              const attribution = attributeFailure({ stage: 'install', lines: failedRows[0].install.lines, errors: parseOutput(failedRows[0].install.lines).errors })
              lines.push(`接下来：${attribution.action}`)
            }
            if ((compiled.data.hints ?? []).length > 0) lines.push(`提示：\n${compiled.data.hints.map((hint) => `- ${hint}`).join('\n')}`)
            if (unsignedHint) lines.push(`提示：${unsignedHint}`)
            if (repairs.length > 0) lines.push(`已修：\n${repairs.map((line) => `- ${line}`).join('\n')}`)

            return {
              action: actionName,
              ok: failedRows.length === 0 && crashedRows.length === 0,
              summary: lines.join('\n'),
              data: {
                stage: 'done',
                build: compiled.data,
                hap,
                matrix: rows.map((row) => ({
                  device: row.device,
                  action: row.action,
                  installed: row.installed,
                  started: row.started,
                  logLines: row.logLines,
                  crashed: row.crashed,
                  uninstalled: row.uninstalled,
                })),
              },
            }
          }

          // Devices are independent: one phone failing to install must not stop
          // the others, so every step is collected per device instead of thrown.
          const results = await Promise.all(targets.ids.map(async (device) => {
            const install = await installOnDevice(hdc, device, hap, compiled.data, exec)
            const installErrors = parseOutput(install.lines).errors
            if (!install.installed) return { device, install, installErrors, run: null }
            const run = await launchAndCapture(hdc, device, { bundleName, ability, seconds: args.seconds ?? 6, exec })
            return { device, install, installErrors, run }
          }))

          const installed = results.filter((entry) => entry.install.installed)
          const failedInstall = results.filter((entry) => !entry.install.installed)
          const crashedAny = installed.some((entry) => (entry.run?.signals.length ?? 0) > 0)

          const lines = []
          if (results.length === 1) {
            const entry = results[0]
            const run = entry.run
            lines.push(`harmony ${actionName} 完成（${entry.device}）`)
            lines.push(compileLine)
            lines.push(`安装：成功（${hap}）`)
            if (entry.install.staged.length > 0) lines.push(`预装：${entry.install.staged.length} 个 HSP（失败 ${entry.install.staged.filter((item) => !item.ok).length} 个）`)
            lines.push(run?.started ? `启动：成功（${ability} / ${bundleName}）` : `启动：未执行或失败${bundleName && ability ? '' : '（工程里没推断出 bundleName/ability，可显式传参）'}`)
            lines.push(run && run.signals.length > 0
              ? `运行：日志里有 ${run.signals.length} 条疑似崩溃信号`
              : `运行：最近 ${run?.logs.seconds ?? 0}s 日志没有明显崩溃信号（${run?.logs.captured ?? 0} 行${run?.logs.pid ? `，仅进程 ${run.logs.pid}` : ''}）`)
            if (run && !run.started && run.startTail.length > 0) lines.push(`启动输出：\n${run.startTail.join('\n')}`)
            if (run && run.signals.length > 0) lines.push(`崩溃信号：\n${run.signals.slice(-8).join('\n')}`)
            if ((compiled.data.hints ?? []).length > 0) lines.push(`提示：\n${compiled.data.hints.map((hint) => `- ${hint}`).join('\n')}`)
            if (run && run.signals.length === 0 && run.logs.lines.length === 0) lines.push('日志为空：确认应用确实启动，且 hilog 没有被系统缓冲吞掉。')
          } else {
            lines.push(`harmony ${actionName} 完成（${installed.length}/${results.length} 个设备安装成功）`)
            lines.push(compileLine)
            for (const entry of results) {
              const block = [`[${entry.device}]`]
              if (!entry.install.installed) {
                block.push(`安装：失败（exit=${entry.install.exitCode ?? 'null'}）`)
                block.push(entry.installErrors.length > 0 ? formatErrors(entry.installErrors) : entry.install.lines.slice(-10).join('\n'))
              } else {
                block.push('安装：成功')
                if (entry.install.staged.length > 0) block.push(`预装：${entry.install.staged.length} 个 HSP（失败 ${entry.install.staged.filter((item) => !item.ok).length} 个）`)
                const run = entry.run
                block.push(run.started ? `启动：成功（${ability} / ${bundleName}）` : '启动：未执行或失败')
                block.push(run.signals.length > 0
                  ? `运行：${run.signals.length} 条疑似崩溃信号`
                  : `运行：最近 ${run.logs.seconds}s 日志没有明显崩溃信号（${run.logs.captured} 行）`)
                if (run.signals.length > 0) block.push(`崩溃信号：\n${run.signals.slice(-5).join('\n')}`)
              }
              lines.push(block.join('\n'))
            }
            if ((compiled.data.hints ?? []).length > 0) lines.push(`提示：\n${compiled.data.hints.map((hint) => `- ${hint}`).join('\n')}`)
          }

          if (failedInstall.length === results.length) {
            const entry = failedInstall[0]
            const attribution = attributeFailure({
              stage: 'install',
              lines: entry.install.lines,
              errors: entry.installErrors,
            })
            const staging = entry.install.staged.length > 0
              ? `\n\n已尝试预装 ${entry.install.staged.length} 个 HSP（成功 ${entry.install.staged.filter((item) => item.ok).length} 个）：\n${entry.install.staged.map((item) => `- ${item.ok ? 'ok' : 'FAIL'} ${item.hap}${item.error ? `\n    ${item.error}` : ''}`).join('\n')}`
              : /dependent module does not exist/i.test(entry.install.lines.join('\n'))
                ? '\n\n这是 HSP 拆分工程：entry 依赖的共享模块还没装到设备上。用 hsp: true 重跑一次 action=run（或先 action=build hsp:true 再 deploy），让共享模块与本 HAP 一起构建后按序安装。'
                : ''
            const hint = unsignedHint ? `\n\n提示：${unsignedHint}` : ''
            const where = results.length === 1
              ? `（${entry.device}，exit=${entry.install.exitCode ?? 'null'}）`
              : `（${failedInstall.map((item) => item.device).join(', ')} 全部失败）`
            const repairedLine = repairs.length > 0 ? `\n\n已修：${repairs.join('；')}` : ''
            const brief = failureBrief({
              stage: 'install',
              artifact: hap,
              log: entry.install.lines,
              device: entry.device,
              bundleName,
              exitCode: entry.install.exitCode,
            })
            return {
              action: actionName,
              ok: false,
              summary: `run 在「安装」阶段失败${where}。\n\n${entry.installErrors.length > 0 ? formatErrors(entry.installErrors) : entry.install.lines.slice(-15).join('\n')}${staging}${hint}${repairedLine}\n\n${brief.brief}`,
              data: {
                stage: 'install',
                build: compiled.data,
                hap,
                device: entry.device,
                staged: entry.install.staged,
                errors: entry.installErrors,
                attribution,
                devices: results.map((item) => ({
                  device: item.device,
                  installed: item.install.installed,
                  staged: item.install.staged,
                })),
              },
            }
          }

          const ok = failedInstall.length === 0 && !crashedAny
          let attributionForData = null
          let runtimeFailure = null
          if (!ok) {
            const attribution = attributeFailure({
              stage: crashedAny ? 'runtime' : 'install',
              lines: results.flatMap((entry) => [
                ...entry.install.lines,
                ...(entry.run?.startTail ?? []),
                ...(entry.run?.logs.lines ?? []),
              ]),
              errors: results.flatMap((entry) => entry.installErrors),
            })
            lines.push(`接下来：${attribution.label} —— ${attribution.action}`)
            attributionForData = attribution
            const runtimeBrief = failureBrief({
              stage: crashedAny ? 'runtime' : 'launch',
              artifact: hap,
              log: results.flatMap((entry) => [...(entry.install.lines ?? []), ...(entry.run?.startTail ?? []), ...(entry.run?.logs.lines ?? [])]),
              device: results.length === 1 ? results[0].device : results.map((entry) => entry.device).join('、'),
              bundleName,
            })
            lines.push(runtimeBrief.brief)
            if (runtimeBrief.file) lines.push(`详情：${runtimeBrief.file}`)
            runtimeFailure = runtimeBrief
          }

          // A crashed run should carry the cause, not just the symptom: the
          // faultlogger report is one hdc call away and answers "why".
          const crashes = []
          if (crashedAny) {
            for (const entry of results) {
              if ((entry.run?.signals?.length ?? 0) === 0) continue
              const report = await newestFaultLog(exec, entry.device, entry.bundleName)
              if (!report) continue
              crashes.push({ device: entry.device, file: report.file, ...report.parsed })
              const bits = [`崩溃日志：${report.file}`]
              if (report.parsed.process) bits.push(`进程：${report.parsed.process}`)
              if (report.parsed.reason) bits.push(`原因：${report.parsed.reason}`)
              const frames = (report.parsed.frames ?? []).slice(0, 5)
              if (frames.length) bits.push(`栈顶：\n${frames.map((frame) => `  ${frame}`).join('\n')}`)
              lines.push(bits.join('\n'))
            }
          }

          if (repairs.length > 0) lines.push(`已修：\n${repairs.map((line) => `- ${line}`).join('\n')}`)

          return {
            action: actionName,
            ok,
            summary: lines.join('\n\n'),
            data: {
              stage: crashedAny ? 'runtime' : 'done',
              attribution: attributionForData ?? null,
              failureBrief: runtimeFailure
                  ? { brief: runtimeFailure.brief, file: runtimeFailure.file }
                  : null,
              crashes,
              build: compiled.data,
              hap,
              device: results[0].device,
              bundleName,
              ability,
              started: results[0].run?.started ?? false,
              crashed: crashedAny,
              crashSignals: installed.flatMap((entry) => entry.run?.signals.slice(-5) ?? []).slice(-10),
              logLines: installed[0]?.run?.logs.lines.slice(-40) ?? [],
              devices: results.map((entry) => ({
                device: entry.device,
                installed: entry.install.installed,
                staged: entry.install.staged,
                started: entry.run?.started ?? false,
                crashed: (entry.run?.signals.length ?? 0) > 0,
                logLines: entry.run?.logs.lines.slice(-40) ?? [],
              })),
            },
          }
        }
        default:
          throw new Error(`未知 action: ${String(args.action)}（支持 build / run / devices / deploy / logs）`)
      }
    },
  }

  return [tool]
}
