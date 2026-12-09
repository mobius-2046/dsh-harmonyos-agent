/**
 * ArkWeb debug access over CDP.
 *
 * The device exposes one unix socket per running webview, named
 * `@webview_devtools_remote_<pid>`, and only when the app called
 * `WebviewController.setWebDebuggingAccess(true)`. `hdc fport` maps a host TCP
 * port onto that socket, after which the standard Chrome DevTools protocol is
 * available at http://127.0.0.1:<port>/json/list.
 *
 * Coordinates from `getBoundingClientRect()` are CSS pixels, so clicks are sent
 * through `Input.dispatchMouseEvent` instead of `hdc shell uinput`, which would
 * need a device-pixel conversion.
 */

import { createServer } from 'node:net'

/** Longest DOM we will send back in one evaluate, and the deepest node count. */
export const DOM_NODE_LIMIT = 400

const SOCKET_RE = /@?webview_devtools_remote_(\d+)/g

/**
 * Pull the devtools sockets out of raw `/proc/net/unix` output.
 *
 * @param {string} text
 * @returns {{ socket: string, pid: number }[]}
 */
export function parseDevtoolsSockets(text) {
  const seen = new Map()
  for (const match of String(text ?? '').matchAll(SOCKET_RE)) {
    const pid = Number(match[1])
    if (!Number.isFinite(pid)) continue
    seen.set(pid, { socket: `webview_devtools_remote_${pid}`, pid })
  }
  return [...seen.values()].sort((a, b) => a.pid - b.pid)
}

/** Pick the socket belonging to `pid`, or the first one when pid is unknown. */
export function chooseSocket(sockets, pid) {
  if (!Array.isArray(sockets) || sockets.length === 0) return null
  if (Number.isFinite(pid)) return sockets.find((item) => item.pid === pid) ?? null
  return sockets[0]
}

/** A page target as returned by `/json/list`. */
export function describeTargets(list) {
  if (!Array.isArray(list)) return []
  return list
    .filter((item) => item && typeof item.webSocketDebuggerUrl === 'string')
    .map((item) => ({
      title: String(item.title ?? ''),
      url: String(item.url ?? ''),
      type: String(item.type ?? ''),
      ws: item.webSocketDebuggerUrl,
    }))
}

/** Human summary of one DOM node for the tool output. */
export function formatDomNode(node) {
  const indent = '  '.repeat(Math.max(0, Number(node?.d) || 0))
  const tag = node?.tag ? `<${node.tag}${node.id ? ` #${node.id}` : ''}${node.cls ? ` .${node.cls}` : ''}>` : ''
  const text = node?.text ? ` "${String(node.text).replace(/\s+/g, ' ').slice(0, 60)}"` : ''
  const box = Number.isFinite(node?.x) ? ` @${node.x},${node.y} ${node.w}x${node.h}` : ''
  const click = node?.click ? ' [click]' : ''
  return `${indent}${tag}${text}${box}${click}`.trimEnd()
}

/** Render the dumped DOM as an indented list, capped for the tool result. */
export function formatDomTree(dump, { maxLines = 80 } = {}) {
  const nodes = Array.isArray(dump?.nodes) ? dump.nodes : []
  const lines = nodes.slice(0, maxLines).map(formatDomNode)
  const hidden = nodes.length - lines.length
  return {
    header: `${dump?.title || '(no title)'} — ${dump?.url || ''}`,
    lines,
    hidden,
  }
}

/** One CSS-pixel box read back from the page. */
export function formatHit(hit) {
  if (!hit) return '没找到匹配的元素'
  const where = Number.isFinite(hit.x) ? `中心 ${hit.x},${hit.y}` : '没有可见位置'
  return `${hit.tag || 'element'}${hit.text ? ` "${String(hit.text).slice(0, 40)}"` : ''}：${where}`
}

/**
 * Guess whether an expression only reads. `eval` is available to the model, so
 * anything that looks like a write has to be named by a human first.
 *
 * @param {string} expression
 * @returns {string | null} reason when the expression looks unsafe
 */
export function unsafeExpression(expression) {
  const text = String(expression ?? '')
  if (!text.trim()) return '表达式为空'
  const rules = [
    [/\bfetch\s*\(/, 'fetch('],
    [/XMLHttpRequest/, 'XMLHttpRequest'],
    [/WebSocket/, 'WebSocket'],
    [/\blocalStorage\b/, 'localStorage'],
    [/\bsessionStorage\b/, 'sessionStorage'],
    [/\bdocument\s*\.\s*cookie\b/, 'document.cookie'],
    [/\bindexedDB\b/, 'indexedDB'],
    [/sendBeacon/, 'sendBeacon'],
    [/\.submit\s*\(/, '.submit('],
    [/\bopen\s*\(\s*['"]/, 'window.open('],
  ]
  for (const [pattern, name] of rules) {
    if (pattern.test(text)) return `表达式里出现了 ${name}，只允许只读表达式`
  }
  return null
}

/** Is a local TCP port already taken? */
function portBusy(port) {
  return new Promise((resolve) => {
    const server = createServer()
    server.once('error', () => resolve(true))
    server.once('listening', () => server.close(() => resolve(false)))
    server.listen(port, '127.0.0.1')
  })
}

/** First free local port from `start` upwards (the DevTools port range). */
export async function findFreePort(start = 9333) {
  for (let port = start; port < start + 60; port += 1) {
    if (!(await portBusy(port))) return port
  }
  throw new Error(`从 ${start} 起的 60 个端口都被占用了`)
}

/** Minimal CDP client: request/response over one WebSocket, with timeouts. */
export class CdpSession {
  constructor(ws, { timeoutMs = 8000 } = {}) {
    this.ws = ws
    this.timeoutMs = timeoutMs
    this.nextId = 0
    this.pending = new Map()
    ws.addEventListener('message', (event) => {
      let message
      try {
        message = JSON.parse(event.data)
      } catch {
        return
      }
      const entry = this.pending.get(message.id)
      if (!entry) return
      this.pending.delete(message.id)
      if (message.error) entry.reject(new Error(message.error.message || 'CDP 调用失败'))
      else entry.resolve(message.result)
    })
    ws.addEventListener('close', () => {
      for (const entry of this.pending.values()) entry.reject(new Error('CDP 连接已断开'))
      this.pending.clear()
    })
  }

  static async connect(url, options = {}) {
    const timeoutMs = options.timeoutMs ?? 8000
    const ws = new WebSocket(url)
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('CDP 握手超时')), timeoutMs)
      ws.addEventListener('open', () => {
        clearTimeout(timer)
        resolve()
      })
      ws.addEventListener('error', () => {
        clearTimeout(timer)
        reject(new Error('CDP 握手失败'))
      })
    })
    return new CdpSession(ws, { timeoutMs })
  }

  send(method, params = {}) {
    const id = ++this.nextId
    const payload = JSON.stringify({ id, method, params })
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`CDP ${method} 超时`))
      }, this.timeoutMs)
      this.pending.set(id, {
        resolve: (value) => {
          clearTimeout(timer)
          resolve(value)
        },
        reject: (error) => {
          clearTimeout(timer)
          reject(error)
        },
      })
      this.ws.send(payload)
    })
  }

  /** Evaluate and return the value; throws when the page threw. */
  async evaluate(expression) {
    const result = await this.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: false,
    })
    if (result?.exceptionDetails) {
      const detail = result.exceptionDetails.exception?.description ?? result.exceptionDetails.text ?? ''
      throw new Error(`页面里执行失败：${String(detail).split('\n')[0].slice(0, 200)}`)
    }
    return result?.result?.value
  }

  close() {
    try {
      this.ws.close()
    } catch {
      // The socket usually closes itself when the page goes away.
    }
  }
}

/** Expression that returns a compact, JSON-serialisable DOM snapshot. */
export function domExpression(limit = DOM_NODE_LIMIT) {
  return `(() => {
    const out = [];
    const SKIP = ['SCRIPT', 'STYLE', 'HEAD', 'META', 'LINK', 'NOSCRIPT'];
    const walk = (node, depth) => {
      if (out.length >= ${limit}) return;
      if (node.nodeType === 3) {
        const text = (node.textContent || '').trim();
        if (text) out.push({ d: depth, text: text.slice(0, 80) });
        return;
      }
      if (node.nodeType !== 1) return;
      const el = node;
      if (SKIP.includes(el.tagName)) return;
      const rect = el.getBoundingClientRect();
      const visible = rect.width > 0 && rect.height > 0;
      const cls = typeof el.className === 'string' ? el.className : '';
      out.push({
        d: depth,
        tag: el.tagName.toLowerCase(),
        id: el.id || undefined,
        cls: cls ? cls.slice(0, 40) : undefined,
        text: el.childElementCount === 0 ? (el.textContent || '').trim().slice(0, 80) : undefined,
        x: visible ? Math.round(rect.x) : undefined,
        y: visible ? Math.round(rect.y) : undefined,
        w: visible ? Math.round(rect.width) : undefined,
        h: visible ? Math.round(rect.height) : undefined,
        click: !!(el.onclick || el.tagName === 'BUTTON' || el.tagName === 'A' || el.getAttribute('role') === 'button'),
      });
      for (const child of el.childNodes) walk(child, depth + 1);
    };
    walk(document.body, 0);
    return JSON.stringify({ title: document.title, url: location.href, nodes: out });
  })()`
}

/**
 * Expression that locates an element by visible text or CSS selector and
 * returns its centre in CSS pixels.
 */
export function hitExpression({ text, selector }) {
  const pick = text
    ? `[...document.querySelectorAll('body *')].filter((el) => {
        const own = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => (n.textContent || '').trim()).join('');
        if (!own.includes(${JSON.stringify(String(text))})) return false;
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      }).sort((a, b) => a.childElementCount - b.childElementCount)[0]`
    : `document.querySelector(${JSON.stringify(String(selector))})`
  return `(() => {
    const el = ${pick};
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    return JSON.stringify({
      tag: el.tagName.toLowerCase(),
      text: (el.textContent || '').trim().slice(0, 60),
      x: Math.round(rect.x + rect.width / 2),
      y: Math.round(rect.y + rect.height / 2),
      w: Math.round(rect.width),
      h: Math.round(rect.height),
    });
  })()`
}

/** Click at a CSS-pixel point through CDP (device-pixel conversion avoided). */
export async function clickAt(session, x, y) {
  const base = { x, y, button: 'left', clickCount: 1, pointerType: 'mouse' }
  await session.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...base })
  await session.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...base })
}

/** Wait for the page to settle after an interaction, without a fixed long sleep. */
export async function settle(session, { timeoutMs = 1500, intervalMs = 150 } = {}) {
  const started = Date.now()
  let last = null
  while (Date.now() - started < timeoutMs) {
    const html = await session.evaluate('document.documentElement.outerHTML.length')
    if (html !== last && last !== null) return true
    last = html
    await new Promise((resolve) => setTimeout(resolve, intervalMs))
  }
  return false
}
