/**
 * User-facing preferences: the handful of numbers and paths that would otherwise
 * have to be repeated in every request ("use this project", "give me 20 seconds
 * of log", "don't isolate the hvigor cache").
 *
 * They live in the same JSON file the docs roots already use
 * (`~/.dsh/dsh-harmony.json`), so there is exactly one place to look when a
 * default misbehaves — and `harmony action=docs op=config` keeps working because
 * it writes the same keys.
 *
 * Precedence everywhere: explicit tool argument > preference > built-in default.
 *
 * Nothing secret belongs in here. Passwords never touch this file (see the
 * 0.33.0 changelog for why the signing credential store was deleted).
 */

/** @typedef {'auto'|'shared'|'isolated'} HvigorCache */
/** @typedef {'summary'|'raw'} LogsView */

/**
 * One row per preference. `kind` decides both validation and the control the
 * settings page renders, so adding a row here is enough to make it configurable.
 */
export const PREFERENCES = {
  projectDir: { kind: 'path', label: 'projectDir' },
  hvigorCache: { kind: 'enum', values: ['auto', 'shared', 'isolated'], default: 'auto', label: 'hvigorCache' },
  buildTimeoutMin: { kind: 'int', min: 1, max: 60, default: 10, label: 'buildTimeoutMin' },
  logsSeconds: { kind: 'int', min: 1, max: 60, default: 5, label: 'logsSeconds' },
  logsView: { kind: 'enum', values: ['summary', 'raw'], default: 'summary', label: 'logsView' },
  docsDirs: { kind: 'list', default: [], label: 'docsDirs' },
  apiSdkRoot: { kind: 'path', label: 'apiSdkRoot' },
  devicePollSeconds: { kind: 'int', min: 5, max: 300, default: 60, label: 'devicePollSeconds' },
  /** logs/run: filter to the app's own pid when a bundle name is known. */
  logsAppOnly: { kind: 'bool', default: true, label: 'logsAppOnly' },
  /** Rows the log panel keeps mounted; the buffer above it stays 4000. */
  panelLines: { kind: 'int', min: 100, max: 2000, default: 800, label: 'panelLines' },
}

/** The value used when neither the argument nor the file says anything. */
export function preferenceDefaults() {
  const out = {}
  for (const [key, spec] of Object.entries(PREFERENCES)) {
    if (spec.kind === 'path') out[key] = ''
    else if (spec.kind === 'list') out[key] = []
    else out[key] = spec.default
  }
  return out
}

/**
 * Coerce one value to its declared kind.
 *
 * Returns `{ value }` on success and `{ error }` otherwise — never throws, so a
 * hand-edited file with a typo degrades to "this row is ignored" instead of
 * breaking every later call.
 */
export function coercePreference(key, raw) {
  const spec = PREFERENCES[key]
  if (!spec) return { error: `未知设置项：${key}` }
  if (spec.kind === 'path') {
    if (typeof raw !== 'string') return { error: `${key} 必须是路径字符串` }
    return { value: raw.trim() }
  }
  if (spec.kind === 'list') {
    if (!Array.isArray(raw)) return { error: `${key} 必须是数组` }
    return { value: raw.map((item) => String(item).trim()).filter((item) => item !== '') }
  }
  if (spec.kind === 'bool') {
    if (typeof raw === 'boolean') return { value: raw }
    const text = String(raw).trim().toLowerCase()
    if (['true', '1', 'on', 'yes'].includes(text)) return { value: true }
    if (['false', '0', 'off', 'no'].includes(text)) return { value: false }
    return { error: `${key} 只能是 true / false` }
  }
  if (spec.kind === 'enum') {
    const value = String(raw).trim().toLowerCase()
    if (!spec.values.includes(value)) return { error: `${key} 只能是 ${spec.values.join(' / ')}` }
    return { value }
  }
  if (spec.kind === 'int') {
    const value = Number(raw)
    if (!Number.isFinite(value)) return { error: `${key} 必须是数字` }
    if (!Number.isInteger(value)) return { error: `${key} 必须是整数` }
    if (value < spec.min || value > spec.max) return { error: `${key} 必须在 ${spec.min}–${spec.max} 之间` }
    return { value }
  }
  return { error: `${key} 的类型不受支持` }
}

/**
 * Turn whatever is in the file into a complete preference set.
 *
 * @param {object} stored raw file contents
 * @returns {{ values: object, errors: {key: string, message: string}[] }}
 */
export function normalizePreferences(stored) {
  const values = preferenceDefaults()
  const errors = []
  if (stored === null || typeof stored !== 'object') return { values, errors }
  for (const [key, raw] of Object.entries(stored)) {
    if (!(key in PREFERENCES)) continue // docsDirs/apiSdkRoot are shared with the docs action
    if (raw === undefined || raw === null) continue
    const coerced = coercePreference(key, raw)
    if (coerced.error !== undefined) errors.push({ key, message: coerced.error })
    else values[key] = coerced.value
  }
  return { values, errors }
}

/**
 * Validate an incoming patch (settings page or API) before it is written.
 *
 * @param {object} patch
 * @returns {{ patch: object, errors: {key: string, message: string}[] }}
 */
export function normalizePatch(patch) {
  const out = {}
  const errors = []
  if (patch === null || typeof patch !== 'object' || Array.isArray(patch)) {
    return { patch: out, errors: [{ key: '', message: '设置必须是一个对象' }] }
  }
  for (const [key, raw] of Object.entries(patch)) {
    if (!(key in PREFERENCES)) {
      errors.push({ key, message: `未知设置项：${key}` })
      continue
    }
    const coerced = coercePreference(key, raw)
    if (coerced.error !== undefined) errors.push({ key, message: coerced.error })
    else out[key] = coerced.value
  }
  return { patch: out, errors }
}

/** Human-readable one-liner for the doctor row. */
export function describePreferences(values) {
  const parts = []
  if (values.projectDir) parts.push(`工程 ${values.projectDir}`)
  parts.push(`缓存 ${values.hvigorCache}`)
  parts.push(`构建超时 ${values.buildTimeoutMin} 分钟`)
  parts.push(`日志 ${values.logsSeconds}s/${values.logsView}`)
  if (values.devicePollSeconds !== 60) parts.push(`设备徽标 ${values.devicePollSeconds}s`)
  if (values.logsAppOnly === false) parts.push('日志不限应用')
  if (values.panelLines !== 800) parts.push(`面板 ${values.panelLines} 行`)
  return parts.join(' · ')
}
