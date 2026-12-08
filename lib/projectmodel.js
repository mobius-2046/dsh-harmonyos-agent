/**
 * Read a HarmonyOS project into one compact model.
 *
 * Every call the agent makes about "the project" used to cost four to six
 * reads (`app.json5`, `build-profile.json5`, each `module.json5`, a page list).
 * This collects them in one pass and stays strictly read-only: no file is
 * written, no build is started, and signing material is reported by presence
 * only — never by path or alias.
 *
 * HarmonyOS configuration files are JSON5, so they carry comments, trailing
 * commas, single quotes and unquoted keys. The parser below is deliberately
 * small: it strips those four constructs and hands the rest to `JSON.parse`,
 * which keeps the plugin dependency-free and fails loudly (with a position)
 * instead of guessing.
 */

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Remove `//` and block comments without touching string contents.
 *
 * A naive regex would eat the slashes inside `"https://example.com"`; this
 * walks the text once, tracking whether it is inside a single- or double-quoted
 * string, and keeps line breaks so parse errors still point at the right line.
 *
 * @param {string} text JSON5 source.
 * @returns {string} source with comments replaced by spaces.
 */
export function stripJson5Comments(text) {
  let out = ''
  let quote = null
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (quote !== null) {
      out += ch
      if (ch === '\\') {
        out += text[i + 1] ?? ''
        i++
      } else if (ch === quote) {
        quote = null
      }
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      out += ch
      continue
    }
    if (ch === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++
      out += '\n'
      continue
    }
    if (ch === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2)
      const stop = end === -1 ? text.length : end + 2
      out += text.slice(i, stop).replace(/[^\n]/g, ' ')
      i = stop - 1
      continue
    }
    out += ch
  }
  return out
}

/**
 * Recursive-descent reader for the JSON5 subset HarmonyOS configs use:
 * comments, trailing commas, single quotes and unquoted keys. Written by hand
 * rather than by rewriting the text with regexes, because a regex pass that
 * quotes bare keys cannot tell a key from the inside of a string — the first
 * version corrupted `"$media:app_icon_new"` into invalid JSON.
 *
 * @param {string} text file contents.
 * @param {string} [source] file path, for the error message.
 * @returns {unknown} parsed value.
 */
export function parseJson5Loose(text, source = 'json5') {
  let i = 0
  let line = 1

  const fail = (message) => {
    throw new Error(`${source} 第 ${line} 行：${message}`)
  }

  const skip = () => {
    while (i < text.length) {
      const ch = text[i]
      if (ch === '\n') {
        line++
        i++
        continue
      }
      if (ch === ' ' || ch === '\t' || ch === '\r') {
        i++
        continue
      }
      if (ch === '/' && text[i + 1] === '/') {
        while (i < text.length && text[i] !== '\n') i++
        continue
      }
      if (ch === '/' && text[i + 1] === '*') {
        const end = text.indexOf('*/', i + 2)
        if (end === -1) fail('块注释没有结束')
        line += text.slice(i, end).split('\n').length - 1
        i = end + 2
        continue
      }
      return
    }
  }

  const readString = (quote) => {
    let value = ''
    i++
    while (i < text.length) {
      const ch = text[i]
      if (ch === '\\') {
        const next = text[i + 1]
        if (next === 'n') value += '\n'
        else if (next === 't') value += '\t'
        else if (next === 'r') value += '\r'
        else if (next === 'b') value += '\b'
        else if (next === 'f') value += '\f'
        else if (next === 'u') {
          value += String.fromCharCode(parseInt(text.slice(i + 2, i + 6), 16))
          i += 4
        } else value += next ?? ''
        i += 2
        continue
      }
      if (ch === quote) {
        i++
        return value
      }
      if (ch === '\n') line++
      value += ch
      i++
    }
    return fail('字符串没有结束')
  }

  const readKey = () => {
    const ch = text[i]
    if (ch === '"' || ch === "'") return readString(ch)
    const start = i
    while (i < text.length && /[\w$.-]/.test(text[i])) i++
    if (i === start) return fail('这里需要一个键名')
    return text.slice(start, i)
  }

  const readValue = () => {
    skip()
    const ch = text[i]
    if (ch === '{') {
      i++
      const object = {}
      for (;;) {
        skip()
        if (text[i] === '}') {
          i++
          return object
        }
        const key = readKey()
        skip()
        if (text[i] !== ':') fail(`键 ${key} 后面缺少冒号`)
        i++
        object[key] = readValue()
        skip()
        if (text[i] === ',') {
          i++
          continue
        }
        if (text[i] !== '}') fail('对象里缺少逗号或右花括号')
      }
    }
    if (ch === '[') {
      i++
      const array = []
      for (;;) {
        skip()
        if (text[i] === ']') {
          i++
          return array
        }
        array.push(readValue())
        skip()
        if (text[i] === ',') {
          i++
          continue
        }
        if (text[i] !== ']') fail('数组里缺少逗号或右方括号')
      }
    }
    if (ch === '"' || ch === "'") return readString(ch)
    if (text.startsWith('true', i)) {
      i += 4
      return true
    }
    if (text.startsWith('false', i)) {
      i += 5
      return false
    }
    if (text.startsWith('null', i)) {
      i += 4
      return null
    }
    const start = i
    while (i < text.length && /[-+0-9.eExXa-fA-F]/.test(text[i])) i++
    if (i === start) return fail(`这里需要一个值，却是 ${JSON.stringify(text.slice(i, i + 8))}`)
    const raw = text.slice(start, i)
    const number = Number(raw)
    return Number.isNaN(number) ? raw : number
  }

  const value = readValue()
  skip()
  if (i < text.length) fail(`末尾还有多余内容：${JSON.stringify(text.slice(i, i + 12))}`)
  return value
}

/**
 * Read a file as parsed JSON5, or `undefined` when it does not exist.
 * @param {string} path absolute path.
 * @returns {unknown}
 */
function readJson5(path) {
  if (!existsSync(path)) return undefined
  return parseJson5Loose(readFileSync(path, 'utf8'), path)
}

/**
 * Length of the page list in a module's `main_pages.json`.
 * @param {string} dir module source directory.
 * @returns {number | undefined}
 */
function pageCount(dir) {
  const file = join(dir, 'src', 'main', 'resources', 'base', 'profile', 'main_pages.json')
  if (!existsSync(file)) return undefined
  try {
    const parsed = readJson5(file)
    return Array.isArray(parsed?.src) ? parsed.src.length : undefined
  } catch {
    return undefined
  }
}

/**
 * Artifacts already on disk, newest first, without walking build caches.
 * @param {string} root project root.
 * @returns {Array<{ path: string, bytes: number, modified: string }>}
 */
function listArtifacts(root, modules) {
  const found = []
  for (const module of modules) {
    const base = join(root, module.srcPath ?? module.name, 'build')
    if (!existsSync(base)) continue
    let variants = []
    try {
      variants = readdirSync(base, { withFileTypes: true })
        .filter((entry) => entry.isDirectory() && (entry.name === 'default' || entry.name.includes('outputs')))
        .map((entry) => join(base, entry.name))
    } catch {
      continue
    }
    for (const variant of variants) {
      const outputs = join(variant, 'outputs')
      const walk = [outputs, join(outputs, 'default')].flatMap((dir) => {
        if (!existsSync(dir)) return []
        try {
          return readdirSync(dir).map((name) => join(dir, name))
        } catch {
          return []
        }
      })
      for (const file of walk) {
        if (!/\.(hap|hsp|har|app)$/i.test(file) || !existsSync(file)) continue
        const info = statSync(file)
        found.push({ path: file.slice(root.length + 1), bytes: info.size, modified: info.mtime.toISOString() })
      }
    }
  }
  return found.sort((a, b) => b.modified.localeCompare(a.modified))
}

/**
 * One read-only pass over the project's configuration files.
 *
 * @param {object} options
 * @param {string} options.root project root (contains `build-profile.json5`).
 * @returns {object} model: app, products, buildModes, modules, signing, dependencies, artifacts.
 */
export function readProjectModel({ root }) {
  const buildProfile = readJson5(join(root, 'build-profile.json5'))
  if (buildProfile === undefined) {
    throw new Error(`${root} 下没有 build-profile.json5，不像是 HarmonyOS 工程根目录`)
  }
  const app = readJson5(join(root, 'AppScope', 'app.json5'))?.app ?? {}
  const appProducts = Array.isArray(buildProfile.app?.products) ? buildProfile.app.products : []
  const products = appProducts.map((entry) => ({
    name: entry.name,
    signingConfig: entry.signingConfig,
    compileSdkVersion: entry.compileSdkVersion,
    compatibleSdkVersion: entry.compatibleSdkVersion,
    targetSdkVersion: entry.targetSdkVersion,
    runtimeOS: entry.runtimeOS,
  }))
  const buildModes = (Array.isArray(buildProfile.app?.buildModeSet) ? buildProfile.app.buildModeSet : [])
    .map((entry) => entry.name)

  const modules = []
  for (const entry of Array.isArray(buildProfile.modules) ? buildProfile.modules : []) {
    if (typeof entry?.name !== 'string') continue
    const dir = join(root, entry.srcPath ?? '.')
    const moduleJson = readJson5(join(dir, 'src', 'main', 'module.json5'))?.module ?? {}
    const ohPackage = readJson5(join(dir, 'oh-package.json5')) ?? {}
    const abilities = Array.isArray(moduleJson.abilities) ? moduleJson.abilities : []
    const extensions = Array.isArray(moduleJson.extensionAbilities) ? moduleJson.extensionAbilities : []
    modules.push({
      name: entry.name,
      srcPath: entry.srcPath,
      type: moduleJson.type ?? (entry.name === 'entry' ? 'entry' : undefined),
      targets: (Array.isArray(entry.targets) ? entry.targets : []).map((target) => target.name),
      deviceTypes: moduleJson.deviceTypes ?? [],
      mainElement: moduleJson.mainElement,
      abilities: abilities.map((ability) => ability.name).filter((name) => typeof name === 'string'),
      extensions: extensions.map((extension) => extension.name).filter((name) => typeof name === 'string'),
      pages: pageCount(dir),
      permissions: Array.isArray(moduleJson.requestPermissions) ? moduleJson.requestPermissions.length : 0,
      dependencies: Object.keys(ohPackage.dependencies ?? {}).length,
      sourceDir: entry.srcPath ?? '.',
    })
  }

  // Material lives one level down (`signingConfigs[].material`); a config that
  // puts it at the top level still works because both shapes are read.
  const signing = (Array.isArray(buildProfile.app?.signingConfigs) ? buildProfile.app.signingConfigs : [])
    .map((config) => {
      const material = config.material ?? config
      return {
        name: config.name,
        type: config.type,
        hasProfile: typeof material.profile === 'string' && material.profile.length > 0,
        hasCert: typeof material.certpath === 'string' && material.certpath.length > 0,
        hasStore: typeof material.storeFile === 'string' && material.storeFile.length > 0,
        alias: material.keyAlias === undefined ? undefined : '(已配置，未显示)',
      }
    })

  const rootPackage = readJson5(join(root, 'oh-package.json5')) ?? {}
  const dependencies = {
    ...Object.fromEntries(Object.keys(rootPackage.dependencies ?? {}).map((name) => [name, 'root'])),
    ...Object.fromEntries(Object.entries(rootPackage.devDependencies ?? {})),
  }

  return {
    root,
    app: {
      bundleName: app.bundleName,
      versionName: app.versionName,
      versionCode: app.versionCode,
      label: app.label,
      icon: app.icon,
    },
    products,
    buildModes,
    modules,
    signing,
    dependencies,
    artifacts: listArtifacts(root, modules),
  }
}

/**
 * Human-readable rendering of a project model, sized for a tool result.
 * @param {object} model value from {@link readProjectModel}.
 * @returns {string} multi-line summary.
 */
export function formatProjectModel(model) {
  const lines = []
  const version = model.app.versionName === undefined ? '' : ` · ${model.app.versionName}`
  lines.push(`工程 ${model.root} · bundleName ${model.app.bundleName ?? '未配置'}${version}`)
  if (model.products.length > 0) {
    const products = model.products.map((product) => {
      const sdk = product.compileSdkVersion === undefined ? '' : ` · API ${product.compileSdkVersion}`
      const target = product.targetSdkVersion === undefined || product.targetSdkVersion === product.compileSdkVersion
        ? ''
        : `（target ${product.targetSdkVersion}）`
      const signing = product.signingConfig === undefined ? '' : ` · 签名 ${product.signingConfig}`
      return `${product.name}${sdk}${target}${signing}`
    })
    lines.push(`产品 ${products.length}：${products.join('；')}`)
  }
  if (model.buildModes.length > 0) lines.push(`构建模式：${model.buildModes.join(' / ')}`)
  if (model.modules.length > 0) {
    // A real project has 28 modules; printing all of them buries the answer.
    // Names first, detail only for the ones that carry behaviour, and the rest
    // is one call away through view=json.
    const brief = model.modules.slice(0, 6).map((module) => `${module.name}${module.type === undefined ? '' : `(${module.type})`}`)
    const rest = model.modules.length - brief.length
    const totalPages = model.modules.reduce((sum, module) => sum + (module.pages ?? 0), 0)
    const main = model.modules.find((module) => module.abilities.length > 0) ?? model.modules[0]
    const detail = []
    detail.push(`共 ${totalPages} 页`)
    if (main !== undefined && main.abilities.length > 0) detail.push(`入口 ${main.name}/${main.abilities[0]}`)
    lines.push(`模块 ${model.modules.length}：${brief.join('、')}${rest > 0 ? ` 等（另有 ${rest} 个）` : ''}；${detail.join('，')}`)
  }
  if (model.signing.length > 0) {
    const signing = model.signing.map((config) => {
      const material = [config.hasStore ? 'p12' : null, config.hasCert ? 'cer' : null, config.hasProfile ? 'p7b' : null]
        .filter((part) => part !== null).join('+')
      return `${config.name}${config.type === undefined ? '' : `(${config.type})`}${material === '' ? '：材料不全' : `：${material}`}`
    })
    lines.push(`签名：${signing.join('；')}`)
  }
  const deps = Object.keys(model.dependencies)
  if (deps.length > 0) lines.push(`依赖 ${deps.length}：${deps.slice(0, 8).join('、')}${deps.length > 8 ? '…' : ''}`)
  if (model.artifacts.length > 0) {
    const newest = model.artifacts[0]
    const size = newest.bytes > 1024 * 1024 ? `${(newest.bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.round(newest.bytes / 1024)} KB`
    lines.push(`产物 ${model.artifacts.length}（最新 ${newest.path.split('/').pop()}，${size}，${newest.modified.slice(0, 16).replace('T', ' ')}）`)
  } else {
    lines.push('产物：还没有构建结果（build/ 下没有 .hap/.hsp/.har）')
  }
  return lines.join('\n')
}
