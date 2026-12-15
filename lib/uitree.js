/**
 * Turning uitest's `dumpLayout` JSON into a component tree a human can read.
 *
 * `flattenUi` (tools.js) drops everything without text or a click handler, which
 * is right for "find me the button" and wrong for "where does this Text sit".
 * This module keeps the structure: every node becomes one line, indented by its
 * real depth, so a Row inside a Column inside a Page reads like the ArkUI tree
 * a developer wrote.
 */

const MAX_NODES = 300
const MAX_DEPTH = 40

function attr(node, name) {
  return String((node && node.attributes && node.attributes[name]) || '').trim()
}

/** `[0,75][2340,1080]` → `[0, 75, 2340, 1080]`, or `null` when unreadable. */
export function parseBoundsRect(value) {
  if (Array.isArray(value)) {
    const numbers = value.map((item) => Number(item))
    return numbers.length === 4 && numbers.every((item) => Number.isFinite(item)) ? numbers : null
  }
  const match = /\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]/.exec(String(value ?? ''))
  if (!match) return null
  const numbers = match.slice(1).map((item) => Number(item))
  return numbers.every((item) => Number.isFinite(item)) ? numbers : null
}

/** Screen area of a node; used to pick the app window over status-bar windows. */
function boundsArea(node) {
  const rect = parseBoundsRect(node?.attributes?.bounds)
  if (!rect) return 0
  return Math.max(0, rect[2] - rect[0]) * Math.max(0, rect[3] - rect[1])
}

/** `Column`, `Text "登录"`, `Button "提交" #submit *` — compact but unambiguous. */
export function nodeLabel(node) {
  const type = attr(node, 'type') || 'Node'
  const text = attr(node, 'text') || attr(node, 'originalText') || attr(node, 'description')
  const id = attr(node, 'id')
  const parts = [type]
  if (text) parts.push(`"${text.replace(/\s+/g, ' ').slice(0, 60)}"`)
  if (id) parts.push(`#${id}`)
  if (attr(node, 'clickable') === 'true') parts.push('*')
  if (attr(node, 'enabled') === 'false') parts.push('(disabled)')
  return parts.join(' ')
}

/**
 * @param {any} root uitest dumpLayout root node
 * @param {{ maxNodes?: number, maxDepth?: number, bounds?: boolean }} [options]
 * @returns {{ lines: string[], nodes: object[], total: number, truncated: boolean, maxDepth: number }}
 */
export function buildUiTree(root, options = {}) {
  const maxNodes = options.maxNodes ?? MAX_NODES
  const maxDepth = options.maxDepth ?? MAX_DEPTH
  const showBounds = options.bounds === true
  const nodes = []
  const lines = []
  let total = 0
  let deepest = 0

  // A dump contains every window: the app plus the status bar and navigation
  // bar. Showing them as sibling roots made the panel look like a different
  // screen from the one the developer was looking at. Keep the largest window
  // (the app) unless the caller explicitly asks for all of them.
  const children = Array.isArray(root?.children) ? root.children : []
  const candidates = children.filter((child) => boundsArea(child) > 0)
  const start = options.allWindows === true || candidates.length < 2
    ? root
    : candidates.reduce((best, child) => (boundsArea(child) > boundsArea(best) ? child : best), candidates[0])

    const walk = (node, depth, prefix, isLast) => {
      if (!node || typeof node !== 'object') return
      if (attr(node, 'visible') === 'false') return
      total += 1
      const attributes = node.attributes ?? {}
      const rawBounds = attributes.bounds ? String(attributes.bounds) : ''
      const rect = parseBoundsRect(rawBounds)
      const connector = depth === 0 ? '' : `${prefix}${isLast ? '└ ' : '├ '}`
    // uitest writes "left,top,right,bottom" as a string; keep it verbatim so a
    // reader can compare two dumps without re-parsing.
    const record = {
      depth,
      guide: connector,
      last: isLast,
      type: attr(node, 'type'),
      text: attr(node, 'text') || attr(node, 'originalText') || attr(node, 'description'),
      id: attr(node, 'id'),
      clickable: attributes.clickable === 'true',
      enabled: attributes.enabled !== 'false',
      bounds: rawBounds,
      boundsRect: rect,
      children: Array.isArray(node.children) ? node.children.length : 0,
    }
    if (nodes.length < maxNodes && depth <= maxDepth) {
      nodes.push(record)
      deepest = Math.max(deepest, depth)
      lines.push(`${connector}${nodeLabel(node)}${showBounds && rawBounds ? ` ${rawBounds}` : ''}`)
    }
    if (depth >= maxDepth) return
    const children = Array.isArray(node.children) ? node.children : []
    const childPrefix = depth === 0 ? '' : `${prefix}${isLast ? '  ' : '│ '}`
    children.forEach((child, index) => walk(child, depth + 1, childPrefix, index === children.length - 1))
  }

    walk(start, 0, '', true)
  return { lines, nodes, total, truncated: total > nodes.length, maxDepth: deepest }
}
