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

  const walk = (node, depth, prefix, isLast) => {
    if (!node || typeof node !== 'object') return
    total += 1
    const attributes = node.attributes ?? {}
    const rawBounds = attributes.bounds ? String(attributes.bounds) : ''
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

  walk(root, 0, '', true)
  return { lines, nodes, total, truncated: total > nodes.length, maxDepth: deepest }
}
