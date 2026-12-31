import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const seed = {
  title: 'Aurora community garden.txt',
  raw: 'Aurora community garden is a fictional demonstration project.\n\nThe Aurora garden opens to visitors on Saturday, May 16, 2026.\n\nVolunteers meet at the east gate at 9:00 a.m. and should bring a reusable water bottle.\n\nRain moves the orientation to the community center.',
}
const stopWords = new Set('a about am an and are as at be by can did do does for from give has have how i in is it me my of on or should that the this to was were what when where which who will with would you your'.split(' '))
const segmenter = new Intl.Segmenter('en', { granularity: 'sentence' })

function passages(raw) {
  return raw.split(/\r?\n/).flatMap((line, index) =>
    Array.from(segmenter.segment(line), ({ segment }) => segment.trim())
      .filter(Boolean)
      .flatMap((sentence) => {
        const chunks = []
        for (let i = 0; i < sentence.length; i += 480) {
          chunks.push({ line: index + 1, quote: sentence.slice(i, i + 480) })
        }
        return chunks
      }),
  )
}

export class LocalLibrary {
  constructor(filename) {
    if (filename !== ':memory:') mkdirSync(dirname(filename), { recursive: true })
    this.db = new DatabaseSync(filename)
    this.db.exec(`
      PRAGMA busy_timeout = 3000;
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS documents (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        file_type TEXT NOT NULL,
        status TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
        raw TEXT,
        summary TEXT,
        wiki_page TEXT
      );
      CREATE TABLE IF NOT EXISTS demo_metadata (key TEXT PRIMARY KEY);
      CREATE VIRTUAL TABLE IF NOT EXISTS passages USING fts5(
        document_id UNINDEXED, line UNINDEXED, title, quote, tokenize = 'porter unicode61'
      );
    `)
    this.transaction(() => {
      const initialized = this.db.prepare("INSERT OR IGNORE INTO demo_metadata VALUES ('seed-v1')").run()
      if (!initialized.changes) return
      const id = this.reserve(seed.title, 'txt')
      this.indexSource(id, seed.title, 'txt', seed.raw)
    })
  }

  transaction(run) {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const result = run()
      this.db.exec('COMMIT')
      return result
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  list() {
    return this.db.prepare(`
      SELECT id, title, file_type,
        CASE WHEN status = 'uploaded' THEN 'failed' ELSE status END AS status,
        created_at, summary, wiki_page
      FROM documents ORDER BY created_at DESC, rowid DESC
    `).all().map((row) => ({ ...row, has_conflict: false, scanned: false, topics: [] }))
  }

  ready() {
    return this.db.prepare(`
      SELECT id, title, summary FROM documents WHERE status = 'ready' ORDER BY created_at DESC, rowid DESC
    `).all()
  }

  reserve(title, type) {
    const id = randomUUID()
    this.db.prepare("INSERT INTO documents (id, title, file_type, status) VALUES (?, ?, ?, 'uploaded')")
      .run(id, title, type)
    return id
  }

  upload(id, raw) {
    return this.transaction(() => {
      const row = this.db.prepare('SELECT title, file_type, status, raw FROM documents WHERE id = ?').get(id)
      if (!row) return false
      if (row.status === 'ready') return row.raw === raw
      this.indexSource(id, row.title, row.file_type, raw)
      return true
    })
  }

  indexSource(id, title, type, raw) {
    const excerpts = passages(raw)
    const summary = excerpts.slice(0, 3).map(({ quote }) => quote).join(' ')
    const wiki = type === 'md' ? raw : summary
    const insert = this.db.prepare('INSERT INTO passages VALUES (?, ?, ?, ?)')
    for (const { line, quote } of excerpts) insert.run(id, line, title, quote)
    this.db.prepare("UPDATE documents SET status = 'ready', raw = ?, summary = ?, wiki_page = ? WHERE id = ?")
      .run(raw, summary, wiki, id)
  }

  raw(id) {
    return this.db.prepare("SELECT raw FROM documents WHERE id = ? AND status = 'ready'").get(id)?.raw
  }

  delete(id) {
    return this.transaction(() => {
      this.db.prepare('DELETE FROM passages WHERE document_id = ?').run(id)
      return this.db.prepare('DELETE FROM documents WHERE id = ?').run(id).changes > 0
    })
  }

  search(question) {
    const words = question.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []
    const terms = Array.from(new Set(words.filter((word) => !stopWords.has(word)))).slice(0, 24)
    if (!terms.length) return []
    const expression = terms.map((word) => '"' + word + '"').join(' OR ')
    return this.db.prepare(`
      SELECT document_id, line, title, quote
      FROM passages WHERE passages MATCH ? ORDER BY bm25(passages, 0, 0, 0.05, 1), rowid LIMIT 4
    `).all(expression)
  }
}

let library
export function getLibrary() {
  library ??= new LocalLibrary(resolve('.local-demo', 'library.sqlite'))
  return library
}
