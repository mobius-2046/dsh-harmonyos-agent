// The component-tree tab: GET a device's current UI hierarchy as a tree.
//
// Why a Host route instead of only the `harmony ui op=tree` tool: the tab has
// to refresh on its own (open it, look at a screen, refresh) without spending a
// model round trip per look. The route is the same data the tool prints, read
// from the same `uitest dumpLayout` output.
import { runCommand } from './exec.js'
import { resolveHdc } from './locate.js'
import { parseHdcTargets } from './hilog.js'
import { buildUiTree } from './uitree.js'
import { getLastDevice } from './selection.js'

// The browser carrier builds the Request from a pathname, so `request.url` can
// be relative; `new URL` needs a base or it throws (a throwing resource is
// answered as a bare 400).
const BASE_URL = 'http://127.0.0.1'

/** Parse the tree route's query string. Pure so it can be tested. */
export function treeQuery(search) {
  const params = new URLSearchParams(typeof search === 'string' ? search : '')
  const maxNodes = Number.parseInt(params.get('maxNodes') ?? '', 10)
  return {
    device: (params.get('device') ?? '').trim(),
    maxNodes: Number.isFinite(maxNodes) && maxNodes >= 1 ? Math.min(2000, maxNodes) : 300,
    bounds: params.get('bounds') === '1',
  }
}

/**
 * Pick the device a request should target: explicit id, then the remembered
 * one, then the only attached device. Returns `null` when nothing is attached.
 *
 * @param {string[]} devices attached ids.
 * @param {{ device?: string, last?: string | null }} options
 * @returns {{ device: string | null, reason: 'explicit' | 'remembered' | 'only' | 'none' | 'ambiguous' }}
 */
export function pickTreeDevice(devices, options = {}) {
  const attached = Array.isArray(devices) ? devices : []
  const explicit = options.device ?? ''
  if (explicit && attached.includes(explicit)) return { device: explicit, reason: 'explicit' }
  const last = options.last ?? ''
  if (last && attached.includes(last)) return { device: last, reason: 'remembered' }
  if (attached.length === 1) return { device: attached[0], reason: 'only' }
  if (attached.length === 0) return { device: null, reason: 'none' }
  return { device: null, reason: 'ambiguous' }
}

/** One line describing what the tab should show if there is no device. */
export function treeEmptyReason(reason) {
  if (reason === 'none') return '没有已连接的设备'
  if (reason === 'ambiguous') return '连了多台设备，先指定一台'
  return '未找到设备'
}

async function attachedDevices() {
  // Try the preferred binary first, then the other two: inside the Host process
  // "no devices" can also mean "this hdc cannot reach a running server", and a
  // second candidate often can.
  const tried = []
  for (const prefer of [undefined, 'sdk', 'newest']) {
    const resolved = resolveHdc(prefer ? { prefer } : {})
    if (tried.some((entry) => entry.command === resolved.command)) continue
    const result = await runCommand(resolved.command, ['list', 'targets'], { timeoutMs: 15_000 })
    // `parseHdcTargets` returns the id array itself, not `{ devices }`.
    const devices = parseHdcTargets(result.lines ?? [])
    const probe = {
      hdc: resolved.command,
      source: resolved.source ?? null,
      exitCode: result.exitCode ?? null,
      firstLine: (result.lines ?? [])[0] ?? '',
    }
    tried.push(probe)
    if (devices.length > 0) return { devices, probe }
  }
  return { devices: [], probe: tried[tried.length - 1] ?? null, tried }
}

/** Dump the current UI tree; `tree` is null and `error` says why when it failed. */
async function dumpTree(device) {
  const hdc = resolveHdc().command
  let lastError = ''
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const remote = `/data/local/tmp/dsh-tree-${Date.now()}-${attempt}.json`
    const dump = await runCommand(hdc, ['-t', device, 'shell', 'uitest', 'dumpLayout', '-p', remote], { timeoutMs: 60_000 })
    const dumpText = dump.lines.join('\n')
    const fail = dumpText.match(/\[Fail\]\[([A-Z0-9]+)\]:\s*(.*)/)
    if (dump.exitCode === 0 && !fail) {
      const cat = await runCommand(hdc, ['-t', device, 'shell', 'cat', remote], { timeoutMs: 60_000 })
      await runCommand(hdc, ['-t', device, 'shell', 'rm', '-f', remote], { timeoutMs: 30_000 }).catch(() => {})
      const text = cat.lines.join('\n')
      const start = text.indexOf('{')
      if (start !== -1) {
        try {
          const tree = JSON.parse(text.slice(start))
          const built = buildUiTree(tree, { maxNodes: 1 })
          if (built.total > 0) return { tree, error: '' }
          lastError = '界面树为空（屏幕未点亮或布局尚未就绪）'
        } catch {
          lastError = 'dumpLayout 输出不是合法 JSON'
        }
      }
    } else if (fail) {
      lastError = `${fail[1]}：${fail[2].trim()}`
    } else {
      lastError = dumpText.trim().slice(0, 160) || `dumpLayout 退出码 ${dump.exitCode}`
    }
    if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 600))
  }
  return { tree: null, error: lastError }
}

function json(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8' } })
}

/**
 * GET /api2/harmony/tree?device=&maxNodes=&bounds=1 — the tree the tab renders.
 * POST /api2/harmony/tree/tap — tap a node's centre so the tree can drive the
 * device ("this row, on the screen").
 */
export function createTreeRoutes() {
  return [
    {
      path: '/api2/harmony/tree',
      methods: ['GET'],
      requestBody: 'buffered',
      fetch: async (request) => {
        const query = treeQuery(request?.url ? new URL(request.url, BASE_URL).search : '')
        let devices = []
        let probe = null; let tried = []
        try {
          const listed = await attachedDevices()
          devices = listed.devices
          probe = listed.probe; tried = listed.tried ?? []
        } catch (error) {
          return json({ ok: false, error: `读取设备列表失败：${error.message}` })
        }
        const picked = pickTreeDevice(devices, { device: query.device, last: getLastDevice() })
        if (!picked.device) {
          return json({ ok: true, devices, probe, tried, device: null, reason: picked.reason, message: treeEmptyReason(picked.reason), total: 0, nodes: [], lines: [] })
        }
        const dumped = await dumpTree(picked.device)
        if (!dumped.tree) {
          const hint = /E000004/.test(dumped.error)
            ? '设备通信通道还没建立好：解锁手机、重新插拔 USB 或重新点一次「允许调试」，稍等几秒再刷新'
            : '稍后重试或确认屏幕已点亮'
          return json({ ok: false, devices, device: picked.device, reason: 'dump-failed', error: `没能读取界面树（${dumped.error}）；${hint}` })
        }
        const built = buildUiTree(dumped.tree, { maxNodes: query.maxNodes, bounds: query.bounds })
        return json({
          ok: true,
          devices,
          device: picked.device,
          reason: picked.reason,
          total: built.total,
          shown: built.nodes.length,
          maxDepth: built.maxDepth,
          truncated: built.truncated,
          lines: built.lines,
          nodes: built.nodes,
        })
      },
    },
    {
      path: '/api2/harmony/tree/tap',
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: async (request) => {
        // Fetch hands over a stream, not a string: `String(request.body)` would
        // be "[object ReadableStream]" and every tap would answer 400.
        let body = {}
        try {
          const raw = typeof request?.text === 'function' ? await request.text() : String(request?.body ?? '{}')
          body = raw.trim() === '' ? {} : JSON.parse(raw)
        } catch {
          return json({ ok: false, error: '请求体不是合法 JSON' }, 400)
        }
        const device = String(body.device ?? '').trim()
        const x = Number(body.x)
        const y = Number(body.y)
        if (!device) return json({ ok: false, error: '缺少 device' }, 400)
        if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0) return json({ ok: false, error: '缺少合法的 x/y 坐标' }, 400)
        const hdc = resolveHdc().command
        const result = await runCommand(hdc, ['-t', device, 'shell', 'uitest', 'uiInput', 'click', String(Math.round(x)), String(Math.round(y))], { timeoutMs: 30_000 })
        if (result.exitCode !== 0) return json({ ok: false, error: `点击失败：${result.output.slice(-200)}` })
        return json({ ok: true, device, x: Math.round(x), y: Math.round(y) })
      },
    },
  ]
}
