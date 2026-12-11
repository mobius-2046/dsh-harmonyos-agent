import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

/**
 * A build lock owned by this tool, stored inside the project's `.hvigor` dir.
 *
 * It does not try to cooperate with DevEco Studio (which holds its own log
 * handle); it only stops two of *our* builds from running against the same
 * project at the same time — an agent that fires `build` and `run` in parallel
 * otherwise corrupts the shared-module artifacts and the failure surfaces much
 * later as "dependent module does not exist" on the device.
 */
export const LOCK_STALE_MS = 30 * 60 * 1000

export function lockPath(projectDir) {
  return join(projectDir, '.hvigor', 'dsh-harmony.build.lock')
}

export function isProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error?.code === 'EPERM'
  }
}

function readHolder(path) {
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8'))
    return {
      pid: Number(parsed?.pid) || 0,
      startedAt: Number(parsed?.startedAt) || 0,
      projectDir: typeof parsed?.projectDir === 'string' ? parsed.projectDir : '',
    }
  } catch {
    return { pid: 0, startedAt: 0, projectDir: '' }
  }
}

function staleReason(holder, now, staleMs) {
  if (!holder.pid) return '锁文件损坏'
  if (!isProcessAlive(holder.pid)) return `进程 ${holder.pid} 已退出`
  if (holder.startedAt && now - holder.startedAt > staleMs) {
    const minutes = Math.round((now - holder.startedAt) / 60000)
    return `已持有 ${minutes} 分钟`
  }
  return ''
}

/**
 * @returns {{ok: boolean, path: string, holder?: object, reclaimed?: string}}
 */
export function acquireBuildLock(projectDir, { pid = process.pid, now = Date.now(), staleMs = LOCK_STALE_MS } = {}) {
  const path = lockPath(projectDir)
  if (existsSync(path)) {
    const holder = readHolder(path)
    const reason = staleReason(holder, now, staleMs)
    if (!reason) return { ok: false, path, holder }
    try {
      unlinkSync(path)
    } catch {
      return { ok: false, path, holder }
    }
    const body = { pid, startedAt: now, projectDir, reclaimed: reason }
    try {
      mkdirSync(dirname(path), { recursive: true })
      writeFileSync(path, JSON.stringify(body), 'utf8')
      return { ok: true, path, reclaimed: reason }
    } catch {
      return { ok: false, path, holder }
    }
  }
  try {
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, JSON.stringify({ pid, startedAt: now, projectDir }), 'utf8')
    return { ok: true, path }
  } catch {
    // A project we cannot write into fails later with a clearer hvigor error.
    return { ok: true, path: '' }
  }
}

export function releaseBuildLock(path, { pid = process.pid } = {}) {
  if (!path || !existsSync(path)) return false
  const holder = readHolder(path)
  if (holder.pid && holder.pid !== pid) return false
  try {
    unlinkSync(path)
    return true
  } catch {
    return false
  }
}

export function describeHolder(holder, now = Date.now()) {
  if (!holder?.pid) return '未知进程'
  const seconds = holder.startedAt ? Math.round((now - holder.startedAt) / 1000) : 0
  const age = seconds > 90 ? `${Math.round(seconds / 60)} 分钟` : `${seconds} 秒`
  return `进程 ${holder.pid}，已持有 ${age}`
}

/**
 * hvigor runs that belong to someone else (almost always DevEco Studio).
 *
 * The build lock above only coordinates *our* builds. When the IDE is building,
 * hvigor takes an exclusive handle on `.hvigor/outputs/build-logs/build.log` and
 * a second hvigor sits there watching the file instead of failing — it burns the
 * full timeout (ten minutes by default) and then reports nothing useful. Seeing
 * the foreign process up front turns that into a one-second, actionable refusal.
 *
 * @returns {{ pid: number, name: string, since: string }[]} never throws
 */
/**
 * CIM hands dates back as `/Date(1712345678901)/`; turn that into `MM-DD HH:mm`
 * so a refusal can say when the foreign build began.
 * @param {unknown} value
 * @returns {string}
 */
function formatCimDate(value) {
  if (typeof value !== 'string') return ''
  const encoded = value.match(/\/Date\((\d+)\)\//)
  const when = encoded ? new Date(Number(encoded[1])) : new Date(value)
  if (Number.isNaN(when.getTime())) return ''
  const pad = (n) => String(n).padStart(2, '0')
  return `${pad(when.getMonth() + 1)}-${pad(when.getDate())} ${pad(when.getHours())}:${pad(when.getMinutes())}`
}

export function activeHvigorProcesses() {
  if (process.platform !== 'win32') return []
  const script = [
    "Get-CimInstance Win32_Process -Filter \"Name='java.exe' or Name='hvigorw.exe' or Name='cmd.exe'\"",
    "| Where-Object { $_.CommandLine -and ($_.CommandLine -like '*hvigorw*' -or $_.CommandLine -like '*hvigor-wrapper*') }",
    "| Select-Object ProcessId,Name,CreationDate | ConvertTo-Json -Compress",
  ].join(' ')
  try {
    const out = execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', script], {
      encoding: 'utf8',
      timeout: 8000,
      windowsHide: true,
    }).trim()
    if (out === '') return []
    const parsed = JSON.parse(out)
    const rows = Array.isArray(parsed) ? parsed : [parsed]
    return rows
      .filter((row) => Number.isInteger(row?.ProcessId))
      .map((row) => ({
        pid: row.ProcessId,
        name: String(row.Name ?? ''),
        since: formatCimDate(row.CreationDate),
      }))
  } catch {
    return []
  }
}
