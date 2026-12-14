/**
 * `GET/POST /api2/harmony/settings` — the settings page's only channel.
 *
 * Two rules shape this file:
 * 1. **Nothing secret goes through it.** There is no password, token or keystore
 *    field here; the 0.33.0 change deleted the credential store on purpose.
 * 2. **Version and repository come from the package.** The page footer shows
 *    "v0.59.2" and links to the repo; reading them from `package.json` at request
 *    time means a release never has to bump a copy in the client bundle.
 *
 * Every route declares `requestBody: 'buffered'` and is registered inside
 * `ctx.effect` by the caller (see docs/design-notes.md: DSH 0.2.2 drops routes
 * registered outside the fiber scope).
 */

import { readFileSync } from 'node:fs'

import { smartDefaults } from './locate.js'
import { describePreferences, normalizePatch, normalizePreferences } from './preferences.js'
import { readSettings, settingsPath, writeSettings } from './settings.js'

function packageInfo() {
  try {
    const raw = readFileSync(new URL('../package.json', import.meta.url), 'utf8')
    const parsed = JSON.parse(raw)
    const repository = parsed.repository
    const url = typeof repository === 'string' ? repository : repository?.url
    return {
      version: typeof parsed.version === 'string' ? parsed.version : '',
      repository: typeof url === 'string' ? url.replace(/^git\+/, '').replace(/\.git$/, '') : '',
    }
  } catch {
    return { version: '', repository: '' }
  }
}

/**
 * What the settings page renders.
 *
 * @returns {{ ok: true, values: object, errors: object[], summary: string, version: string, repository: string, settingsPath: string }}
 */
export function settingsView() {
  const { values, errors } = normalizePreferences(readSettings())
  const info = packageInfo()
  return {
    ok: true,
    values,
    errors,
    summary: describePreferences(values),
    version: info.version,
    repository: info.repository,
    settingsPath: settingsPath(),
  }
}

function json(body, status = 200) {
  return new Response(`${JSON.stringify(body, null, 2)}\n`, {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })
}

/**
 * Fill every environment-shaped preference the user never chose.
 *
 * "Never chose" is checked against the stored file, not against the normalized
 * defaults: a key that is absent is a question still open, while a key the user
 * deliberately cleared stays cleared.
 *
 * @param {{ projectDir?: string|null }} [input]
 * @returns {{ ok: true, applied: string[], values: object, settingsPath: string }}
 */
export function applySmartDefaults({ projectDir = null } = {}) {
  const stored = readSettings() ?? {}
  const suggestions = smartDefaults({ projectDir })
  const patch = {}
  for (const [key, value] of Object.entries(suggestions)) {
    const current = stored[key]
    const unset = current === undefined || current === '' || (Array.isArray(current) && current.length === 0)
    if (unset && value !== '' && value !== undefined && value !== null) patch[key] = value
  }
  if (Object.keys(patch).length > 0) writeSettings(patch)
  const view = settingsView()
  return { ok: true, applied: Object.keys(patch), values: view.values, settingsPath: view.settingsPath }
}

/**
 * @param {string} body raw request body
 * @returns {Response}
 */
export function saveSettings(body) {
  let parsed
  try {
    parsed = JSON.parse(body === '' ? '{}' : body)
  } catch {
    return json({ ok: false, error: '请求体不是合法 JSON' }, 400)
  }
  if (parsed.defaults === true) {
    try {
      return json(applySmartDefaults())
    } catch (error) {
      return json({ ok: false, error: `读取环境失败：${error instanceof Error ? error.message : String(error)}` }, 500)
    }
  }
  const { patch, errors } = normalizePatch(parsed)
  if (errors.length > 0) return json({ ok: false, error: errors[0].message, errors }, 400)
  if (Object.keys(patch).length === 0) return json({ ok: false, error: '没有要保存的设置项' }, 400)
  try {
    writeSettings(patch)
  } catch (error) {
    return json({ ok: false, error: `写入设置失败：${error instanceof Error ? error.message : String(error)}` }, 500)
  }
  return json(settingsView())
}

/** @returns {{ path: string, methods: string[], requestBody: 'buffered'|'streaming', fetch: (request: Request) => Promise<Response> }[]} */
export function createSettingsRoutes() {
  return [
    {
      path: '/api2/harmony/settings',
      methods: ['GET'],
      requestBody: 'buffered',
      fetch: async () => json(settingsView()),
    },
    {
      path: '/api2/harmony/settings',
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: async (request) => {
        let body = ''
        try {
          body = await request.text()
        } catch (error) {
          return json({ ok: false, error: `读不到请求体：${error instanceof Error ? error.message : String(error)}` }, 400)
        }
        return saveSettings(body)
      },
    },
  ]
}

