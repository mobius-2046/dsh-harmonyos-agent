/**
 * Last device the agent actually used.
 *
 * Why: on a two-device desk, every deploy/run/logs call had to repeat the
 * device id, or silently land on whichever device `hdc list targets` printed
 * first. Remembering the last successful target makes the common case the
 * default one, while an explicit `device` still wins.
 *
 * Persisted since 0.64.0: a restart used to forget the choice, which made the
 * "first connected device" default come back right when a second phone was
 * plugged in. Staleness is handled where it matters — `parseTargets` only
 * honours a remembered id that is still connected — so a remembered device that
 * went home for the day is ignored, not an error.
 *
 * Kept in its own state file rather than the settings file: settings are what
 * the user typed on the settings page, this is what the agent observed.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

/** Where the remembered device lives; `DSH_HARMONY_STATE` makes tests hermetic. */
export function statePath() {
  const override = process.env.DSH_HARMONY_STATE
  if (typeof override === 'string' && override.trim() !== '') return override.trim()
  return join(homedir(), '.dsh', 'dsh-harmony-state.json')
}

/** @type {string|undefined} */
let lastDevice
let loaded = false

function load() {
  if (loaded) return
  loaded = true
  try {
    const raw = JSON.parse(readFileSync(statePath(), 'utf8'))
    if (typeof raw.lastDevice === 'string' && raw.lastDevice.trim() !== '') lastDevice = raw.lastDevice.trim()
  } catch {
    // Missing or unreadable state is not an error: it just means "nothing remembered".
  }
}

function persist() {
  const file = statePath()
  try {
    mkdirSync(dirname(file), { recursive: true })
    const temp = `${file}.${process.pid}.tmp`
    writeFileSync(temp, JSON.stringify({ lastDevice }, null, 2))
    renameSync(temp, file)
  } catch {
    // A read-only home must not break the install path that led here.
  }
}

/** @returns {string|undefined} the device to prefer, if any. */
export function getLastDevice() {
  load()
  return lastDevice
}

/**
 * @param {string} id device that just accepted an install or a launch.
 */
export function setLastDevice(id) {
  if (typeof id !== 'string' || id.trim() === '') return
  load()
  lastDevice = id.trim()
  persist()
}

/** Forget the remembered device, in memory and on disk. */
export function clearLastDevice() {
  lastDevice = undefined
  loaded = true
  try {
    rmSync(statePath(), { force: true })
  } catch {
    // Nothing to forget.
  }
}

/** Test helper: drop the in-memory copy so the next read hits the file again. */
export function reloadSelection() {
  lastDevice = undefined
  loaded = false
}

/** Test helper: whether a state file exists at all. */
export function hasStateFile() {
  return existsSync(statePath())
}
