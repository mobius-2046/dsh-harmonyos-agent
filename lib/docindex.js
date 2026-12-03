/**
 * Local SQLite index over the offline API docs.
 *
 * Scanning 5,000+ markdown files costs one to ten seconds per question, and the
 * docs do not change while you are asking. Parsing them once into a database
 * turns every later lookup into one LIKE query over a local file.
 *
 * Deliberately not FTS5: the docs are mostly Chinese, and FTS5's tokenizers
 * either split Chinese into single characters (useless precision) or need a
 * trigram tokenizer that cannot answer a two-character query like 通知. A plain
 * LIKE scan over a local table is exact for every query length and still an
 * order of magnitude faster than touching 5,000 files.
 */
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { listMarkdown } from './docs.js'

/** Where the index lives; one per user, shared by every project. */
export function indexPath() {
  return join(homedir(), '.dsh', 'dsh-harmony-docs.db')
}

/** A stable fingerprint of the configured roots, so a stale index is detectable. */
export function dirsSignature(dirs) {
  return dirs.map((dir) => dir.replaceAll('\\', '/').replace(/\/+$/, '')).sort().join('|')
}

async function openDatabase(file) {
  // Lazy on purpose: node:sqlite does not exist before Node 22.5, and the rest
  // of the plugin still works there as long as nobody opens the index.
  const { DatabaseSync } = await import('node:sqlite')
  mkdirSync(dirname(file), { recursive: true })
  const db = new DatabaseSync(file)
  db.exec('PRAGMA journal_mode = WAL')
  db.exec('CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)')
  // Version the row shape, not the file: a build from an older format has to be
  // dropped rather than patched, because its column names differ.
  const columns = db.prepare('PRAGMA table_info(docs)').all().map((column) => column.name)
  if (columns.length > 0 && !columns.includes('file_id')) {
    db.exec('DROP TABLE IF EXISTS docs')
    db.exec('DROP TABLE IF EXISTS files')
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS files (
      id INTEGER PRIMARY KEY,
      path TEXT NOT NULL UNIQUE,
      root TEXT NOT NULL,
      rel TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS docs (
      file_id INTEGER NOT NULL,
      line INTEGER NOT NULL,
      heading TEXT NOT NULL,
      text TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS docs_file ON docs (file_id);
  `)
  return db
}

function readMeta(db) {
  const meta = {}
  for (const row of db.prepare('SELECT key, value FROM meta').all()) meta[row.key] = row.value
  return meta
}

function headingFor(lines, index) {
  for (let i = index; i >= 0; i -= 1) {
    const match = /^(#{1,6})\s+(.+)$/.exec(lines[i])
    if (match) return match[2].trim()
  }
  return ''
}

/**
 * Parse every markdown file under the roots into the index.
 *
 * Replaces the previous content in one transaction: a half-built index would
 * answer "no such page" for text that is actually there.
 *
 * @param {{ dirs: string[], file?: string, maxFiles?: number, limitPerFile?: number }} input
 * @returns {{ files: number, rows: number, skipped: number, ms: number, file: string, builtAt: string }}
 */
export async function buildIndex(input) {
  const file = input.file ?? indexPath()
  const maxFiles = input.maxFiles ?? 6000
  const limitPerFile = input.limitPerFile ?? 400
  const startedAt = Date.now()
  const db = await openDatabase(file)
  let files = 0
  let rows = 0
  let skipped = 0
  try {
    db.exec('BEGIN')
    db.exec('DELETE FROM docs')
    db.exec('DELETE FROM files')
    // The path repeats on every line of a file; keeping it once in `files` is
    // worth ~60 MB on 5,000 documents, and every scan gets shorter for free.
    const insertFile = db.prepare('INSERT INTO files (path, root, rel) VALUES (?, ?, ?)')
    const insert = db.prepare('INSERT INTO docs (file_id, line, heading, text) VALUES (?, ?, ?, ?)')
    for (const root of input.dirs) {
      if (!existsSync(root)) continue
      if (files >= maxFiles) break
      for (const path of listMarkdown(root, { maxFiles })) {
        if (files >= maxFiles) break
        let text
        try {
          if (statSync(path).size > 4_000_000) { skipped += 1; continue }
          text = readFileSync(path, 'utf8')
        } catch {
          skipped += 1
          continue
        }
        files += 1
        const rel = path.slice(root.length + 1).replaceAll('\\', '/')
        const fileId = Number(insertFile.run(path, root, rel).lastInsertRowid)
        const lines = text.split(/\r?\n/)
        let stored = 0
        let inFence = false
        for (let i = 0; i < lines.length && stored < limitPerFile; i += 1) {
          if (/^\s*(```|~~~)/.test(lines[i])) { inFence = !inFence; continue }
          if (inFence) continue
          // Strip heading markup: the heading column already carries the title,
          // and a stored '# 标题' would print it twice in every hit.
          const line = lines[i].trim().replace(/^#{1,6}\s+/, '')
          if (line === '') continue
          insert.run(fileId, i + 1, headingFor(lines, i), line.slice(0, 400))
          stored += 1
          rows += 1
        }
      }
    }
    const builtAt = new Date().toISOString()
    const meta = [
      ['builtAt', builtAt],
      ['dirs', dirsSignature(input.dirs)],
      ['files', String(files)],
      ['rows', String(rows)],
    ]
    const put = db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    for (const [key, value] of meta) put.run(key, value)
    db.exec('COMMIT')
    // Rebuilding reuses the pages freed by DELETE, so the file keeps its old size
    // until it is compacted; a small file also means every later scan is faster.
    db.exec('VACUUM')
    return { files, rows, skipped, ms: Date.now() - startedAt, file, builtAt }
  } finally {
    db.close()
  }
}

/**
 * Read the index without building it.
 *
 * @param {{ file?: string, dirs: string[] }} input
 * @returns {{ built: boolean, fresh: boolean, files: number, rows: number, builtAt: string, dirs: string }}
 */
export async function indexStatus(input) {
  const file = input.file ?? indexPath()
  if (!existsSync(file)) return { built: false, fresh: false, files: 0, rows: 0, builtAt: '', dirs: '' }
  const db = await openDatabase(file)
  try {
    const meta = readMeta(db)
    const rows = Number(meta.rows ?? 0)
    return {
      built: true,
      // Fresh means "built from exactly these roots". File-level freshness is not
      // tracked on purpose: a rebuild is explicit (`op=index`), and pretending to
      // know whether a 5,000-file tree changed would cost the scan we are avoiding.
      fresh: (meta.dirs ?? '') === dirsSignature(input.dirs) && rows > 0,
      files: Number(meta.files ?? 0),
      rows,
      builtAt: meta.builtAt ?? '',
      dirs: meta.dirs ?? '',
    }
  } finally {
    db.close()
  }
}

/**
 * Query the index, mirroring the shape `searchDocs` returns so callers cannot
 * tell which path answered (except for `source`).
 *
 * @param {{ file?: string, query: string, limit?: number, perFile?: number }} input
 * @returns {{ hits: Array<object>, rows: number, source: 'index' }}
 */
export async function searchIndex(input) {
  const file = input.file ?? indexPath()
  const limit = input.limit ?? 5
  const perFile = input.perFile ?? 2
  const needle = input.query.trim()
  const hits = []
  if (needle === '') return { hits, rows: 0, source: 'index' }
  const db = await openDatabase(file)
  try {
    // Headings first: a section titled after the symbol is a better hit than a
    // passing mention buried in a table.
    const escaped = `%${needle.replaceAll('\\', '\\\\').replaceAll('%', '\\%').replaceAll('_', '\\_')}%`
    const select = "SELECT f.path, f.root, f.rel, d.line, d.heading, d.text FROM docs d JOIN files f ON f.id = d.file_id"
    const byHeading = db.prepare(`${select} WHERE d.heading LIKE ? ESCAPE '\\' LIMIT ?`)
    const byBody = db.prepare(`${select} WHERE d.text LIKE ? ESCAPE '\\' LIMIT ?`)
    // Headings first, body second; no ORDER BY, because sorting the whole table
    // per query costs more than both scans together.
    const seen = new Set()
    const rows = []
    for (const row of [...byHeading.all(escaped, limit * 4), ...byBody.all(escaped, limit * 8)]) {
      if (seen.has(row.path)) continue
      seen.add(row.path)
      rows.push(row)
      if (rows.length >= limit * 8) break
    }
    const perFileCount = new Map()
    for (const row of rows) {
      const seen = perFileCount.get(row.rel) ?? 0
      if (seen >= perFile) continue
      perFileCount.set(row.rel, seen + 1)
      hits.push({
        file: row.path,
        rel: row.rel,
        root: row.root,
        line: row.line,
        heading: row.heading,
        snippet: row.text.slice(0, 220),
      })
      if (hits.length >= limit) break
    }
    return { hits, rows: rows.length, source: 'index' }
  } finally {
    db.close()
  }
}

/** Whether this Node can open the index at all (node:sqlite arrived in 22.5). */
export async function sqliteAvailable() {
  try {
    await import('node:sqlite')
    return true
  } catch {
    return false
  }
}
