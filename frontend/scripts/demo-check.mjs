import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { LocalLibrary } from '../lib/local-demo/database.mjs'
import { answer } from '../lib/local-demo/answer.mjs'

test('indexes uploaded passages once and removes them with the source', () => {
  const library = new LocalLibrary(':memory:')
  try {
    const title = 'Night-shift "handover".md'
    const raw = '# Handover\n\nOrchid uses locker 7393.\r\nThe attendant keeps the key.'
    const id = library.reserve(title, 'md')
    assert.equal(library.list()[0].status, 'failed')
    assert.equal(library.raw(id), undefined)
    assert.deepEqual(library.search('Orchid'), [])
    assert.equal(library.upload(id, raw), true)
    assert.equal(library.upload(id, raw), true)
    assert.equal(library.upload(id, 'Unexpected retry body'), false)
    assert.equal(library.raw(id), raw)
    assert.equal(library.search('Orchid').length, 1)
    const output = answer('Which locker does Orchid use?', library)
    assert.ok(output.includes('Orchid uses locker 7393.'))
    assert.ok(output.includes(JSON.stringify(title)))
    assert.ok(output.includes(id))
    assert.equal(library.delete(id), true)
    assert.deepEqual(library.search('Orchid'), [])
    assert.equal(library.raw(id), undefined)
  } finally {
    library.db.close()
  }
})

test('persists edited library across connections without restoring deleted seed', () => {
  const folder = mkdtempSync(join(tmpdir(), 'chat-wiki-test-'))
  const filename = join(folder, 'library.sqlite')
  let library
  try {
    library = new LocalLibrary(filename)
    assert.equal(library.delete(library.ready()[0].id), true)
    const id = library.reserve('Bluebell.txt', 'txt')
    library.upload(id, 'Bluebell pickup is at pier 51.')
    const abandoned = library.reserve('Abandoned.txt', 'txt')
    library.db.close()
    library = new LocalLibrary(filename)
    assert.deepEqual(library.ready().map((document) => document.title), ['Bluebell.txt'])
    assert.equal(library.list().find((source) => source.id === abandoned).status, 'failed')
    assert.equal(library.search('Bluebell')[0].quote, 'Bluebell pickup is at pier 51.')
  } finally {
    library?.db.close()
    rmSync(folder, { recursive: true })
  }
})
