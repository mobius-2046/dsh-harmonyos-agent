/**
 * Which modules need rebuilding after an edit.
 *
 * A HarmonyOS project is a graph of modules: the entry HAP depends on shared
 * HSPs and HARs, which depend on each other. Comparing every module's artifact
 * with its own sources is not enough: when `common` changes, its dependents
 * have to be rebuilt too, or the installed HAP still carries the old copy.
 *
 * This module reads `build-profile.json5`, each module's `module.json5` type
 * and `oh-package.json5` file dependencies, then reports per-kind stale sets.
 * It never builds or writes anything, so it is easy to test on fixtures.
 *
 * @module dsh-harmony/lib/affected
 */

import { readdirSync, readFileSync, statSync } from 'node:fs'
import { basename, join, normalize } from 'node:path'
import { parseJson5Loose } from './projectmodel.js'

const SOURCE_SKIP = new Set(['build', '.hvigor', 'oh_modules', 'node_modules', '.preview', '.git', '.idea'])
const ARTIFACT_SKIP = new Set(['.git', '.idea', 'oh_modules', 'node_modules'])
const SKIP_TYPES = new Set(['har'])

function readIfExists(path) {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return ''
  }
}

function readJson5(path) {
  const text = readIfExists(path)
  if (!text) return {}
  try {
    return parseJson5Loose(text, path) ?? {}
  } catch {
    return {}
  }
}

function canon(path) {
  return normalize(path).replace(/[\\/]+$/, '').toLowerCase()
}

function newestSourceMs(dir, depth = 0) {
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
      if (SOURCE_SKIP.has(entry.name)) continue
      newest = Math.max(newest, newestSourceMs(join(dir, entry.name), depth + 1))
    } else if (entry.isFile()) {
      try {
        newest = Math.max(newest, statSync(join(dir, entry.name)).mtimeMs)
      } catch {
        // A file that vanished mid-walk cannot make anything stale.
      }
    }
  }
  return newest
}

function findArtifact(dir, kind, depth = 0) {
  let best = null
  if (depth > 8) return best
  let entries
  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch {
    return best
  }
  const suffix = kind === 'hsp' ? /-signed\.hsp$/i : /-signed\.hap$/i
  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (ARTIFACT_SKIP.has(entry.name)) continue
      const found = findArtifact(join(dir, entry.name), kind, depth + 1)
      if (found && (!best || found.modifiedMs > best.modifiedMs)) best = found
      continue
    }
    if (!entry.isFile()) continue
    if (!suffix.test(entry.name) || /unsigned/i.test(entry.name)) continue
    const path = join(dir, entry.name)
    if (!/[\\/]outputs[\\/]/i.test(path)) continue
    try {
      const modifiedMs = statSync(path).mtimeMs
      if (!best || modifiedMs > best.modifiedMs) best = { path, modifiedMs }
    } catch {
      // Unreadable artifacts are reported as missing by the caller.
    }
  }
  return best
}

function declaredModules(projectDir) {
  const profile = readJson5(join(projectDir, 'build-profile.json5'))
  const modules = []
  for (const entry of Array.isArray(profile.modules) ? profile.modules : []) {
    if (typeof entry?.name !== 'string' || entry.name === '') continue
    const dir = join(projectDir, typeof entry.srcPath === 'string' && entry.srcPath !== '' ? entry.srcPath : '.')
    const moduleJson = readJson5(join(dir, 'src', 'main', 'module.json5')).module ?? {}
    const type = typeof moduleJson.type === 'string' && moduleJson.type !== '' ? moduleJson.type : (entry.name === 'entry' ? 'entry' : undefined)
    const pkg = readJson5(join(dir, 'oh-package.json5'))
    const dependencies = Object.entries(pkg.dependencies ?? {})
      .filter(([, value]) => typeof value === 'string')
      .map(([name, value]) => ({ name, value }))
    modules.push({ name: entry.name, dir, type, dependencies })
  }
  return modules
}

function linkDependencies(modules) {
  const byPath = new Map(modules.map((module) => [canon(module.dir), module.name]))
  const byName = new Map(modules.map((module) => [module.name.toLowerCase(), module.name]))
  const graph = new Map()
  for (const module of modules) {
    const deps = new Set()
    for (const dependency of module.dependencies) {
      let target
      if (dependency.value.startsWith('file:')) {
        const relative = dependency.value.slice(5).trim()
        target = byPath.get(canon(join(module.dir, relative))) ?? byName.get(basename(relative).toLowerCase())
      } else {
        target = byName.get(dependency.name.toLowerCase()) ?? byName.get(basename(dependency.value).toLowerCase())
      }
      if (target && target !== module.name) deps.add(target)
    }
    graph.set(module.name, deps)
  }
  return graph
}

function orderByDependencies(modules, graph) {
  const ordered = []
  const seen = new Set()
  const visit = (name, stack) => {
    if (seen.has(name) || stack.has(name)) return
    stack.add(name)
    for (const dependency of graph.get(name) ?? []) visit(dependency, stack)
    stack.delete(name)
    if (!seen.has(name)) {
      seen.add(name)
      ordered.push(name)
    }
  }
  for (const module of modules) visit(module.name, new Set())
  return ordered
}

/**
 * Inspect a project and return stale HAP/HSP module sets.
 *
 * A module is stale when its signed artifact is missing, its own sources are
 * newer than that artifact, or any module it depends on (transitively) has
 * sources newer than that artifact. HAR modules have no installable artifact;
 * their sources still propagate to the modules that depend on them.
 *
 * @param {string} projectDir project root.
 * @returns {object} modules, hsp, hap and any unknown module types.
 */
export function analyzeAffectedModules(projectDir) {
  const modules = declaredModules(projectDir)
  const graph = linkDependencies(modules)
  const sourceMs = new Map(modules.map((module) => [module.name, newestSourceMs(module.dir)]))
  const transitive = new Map()
  const closure = (name, visiting) => {
    if (transitive.has(name)) return transitive.get(name)
    let newest = sourceMs.get(name) ?? 0
    visiting.add(name)
    for (const dependency of graph.get(name) ?? []) {
      if (visiting.has(dependency)) continue
      newest = Math.max(newest, closure(dependency, visiting))
    }
    visiting.delete(name)
    transitive.set(name, newest)
    return newest
  }
  for (const module of modules) closure(module.name, new Set())

  const report = { modules: [], hsp: { total: 0, stale: [], fresh: [] }, hap: { total: 0, stale: [], fresh: [] }, unknownTypes: [] }
  const byName = new Map(modules.map((module) => [module.name, module]))
  for (const name of orderByDependencies(modules, graph)) {
    const module = byName.get(name)
    const kind = module.type === 'shared' ? 'hsp' : module.type === 'entry' || module.type === 'feature' ? 'hap' : null
    const artifact = kind ? findArtifact(module.dir, kind) : null
    report.modules.push({
      name: module.name,
      dir: module.dir,
      type: module.type ?? 'unknown',
      dependencies: [...(graph.get(module.name) ?? [])],
      sourceMs: sourceMs.get(module.name) ?? 0,
      artifact: artifact?.path ?? null,
      artifactMs: artifact?.modifiedMs ?? null,
    })
    if (!kind) {
      if (!SKIP_TYPES.has(module.type ?? 'unknown')) report.unknownTypes.push({ name: module.name, type: module.type ?? 'unknown' })
      continue
    }
    const bucket = report[kind]
    bucket.total += 1
    if (!artifact) {
      bucket.stale.push({ name: module.name, reason: 'missing' })
      continue
    }
    const ownMs = sourceMs.get(module.name) ?? 0
    const neededMs = transitive.get(module.name) ?? ownMs
    if (neededMs > artifact.modifiedMs) {
      bucket.stale.push({ name: module.name, reason: ownMs > artifact.modifiedMs ? 'source-newer' : 'dependency-changed' })
    } else {
      bucket.fresh.push(module.name)
    }
  }
  return report
}
