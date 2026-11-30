// Remember which shared packages are already on a device.
//
// 23 HSPs of 60–80 MB each is a lot of USB traffic: a link that drops halfway
// used to make the next attempt start from zero. This keeps a per-device list
// so a re-run installs only what is missing, and "device dropped" becomes a
// resumable state instead of a clean failure.

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

const DIR = join(tmpdir(), 'dsh-harmony-staged')

/** @param {string} device hdc target id. */
export function stagingPath(device) {
  return join(DIR, `${device.replace(/[^\w.-]/g, '_')}.json`)
}

/**
 * Read the list of shared packages already installed on one device.
 *
 * @param {string} device hdc target id.
 * @param {{ bundle: string }} options the bundle these modules belong to.
 * @returns {Set<string>} absolute HSP paths that installed successfully.
 */
export function loadStaged(device, { bundle }) {
  const path = stagingPath(device)
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8'))
    // A different app on the same cable shares nothing with this list.
    if (parsed?.bundle !== bundle) return new Set()
    return new Set(Array.isArray(parsed.haps) ? parsed.haps : [])
  } catch {
    return new Set()
  }
}

/**
 * Persist the installed set, creating the directory on first use.
 *
 * @param {string} device hdc target id.
 * @param {{ bundle: string, haps: Iterable<string> }} state bundle and paths.
 */
export function saveStaged(device, { bundle, haps }) {
  mkdirSync(DIR, { recursive: true })
  writeFileSync(stagingPath(device), JSON.stringify({ bundle, haps: [...haps] }))
}

/** Forget what this device had (after a successful run or an uninstall). */
export function clearStaged(device) {
  const path = stagingPath(device)
  if (existsSync(path)) rmSync(path, { force: true })
}
