import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  REQUIRED_MIRROR_TABLES,
  evaluateMirror,
  type TableState,
} from './mirrorCheck.js'

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')
const present = (): TableState[] =>
  REQUIRED_MIRROR_TABLES.map((table) => ({ table, exists: true, rows: 10 }))
const now = new Date('2026-12-16T12:00:00Z')

describe('REQUIRED_MIRROR_TABLES', () => {
  it('is sorted, unique, and includes the genre tables', () => {
    assert.deepEqual([...REQUIRED_MIRROR_TABLES], [...REQUIRED_MIRROR_TABLES].sort())
    assert.equal(new Set(REQUIRED_MIRROR_TABLES).size, REQUIRED_MIRROR_TABLES.length)
    assert.ok(REQUIRED_MIRROR_TABLES.includes('genre'))
    assert.ok(REQUIRED_MIRROR_TABLES.includes('genre_alias'))
  })

  it('covers every table pshare queries on the mirror', () => {
    const required = new Set<string>(REQUIRED_MIRROR_TABLES)
    const used = new Set<string>()
    // Kysely table interface in musicbrainzDb.ts
    const iface = read('../db/musicbrainzDb.ts').match(/interface MusicbrainzMirrorDatabase \{([^}]*)\}/)![1]
    for (const m of iface.matchAll(/^\s*(\w+):/gm)) used.add(m[1])
    // Kysely builder calls and raw SQL in the two services
    for (const file of ['./musicbrainzLocal.ts', './musicbrainzTags.ts']) {
      const src = read(file)
      for (const m of src.matchAll(/\.(?:selectFrom|innerJoin|leftJoin)\('(\w+)'/g)) used.add(m[1])
      for (const m of src.matchAll(/\b(?:FROM|JOIN)\s+([a-z_]+)\b/g)) used.add(m[1])
    }
    // raw-SQL false positives: CTE names / keywords / subquery starts
    for (const ignored of ['target', 'release_group_gid', 'the', 'select', 'unnest', 'this_release_date', 'group_earliest_date']) used.delete(ignored)
    assert.ok(used.has('artist_tag') && used.has('release_unknown_country'), 'extraction found the tables')
    const missing = [...used].filter((t) => !required.has(t))
    assert.deepEqual(missing, [])
  })
})

describe('evaluateMirror', () => {
  it('passes with all tables and a recent replication', () => {
    const v = evaluateMirror(present(), { sequence: 5, lastDate: new Date('2026-12-15T12:00:00Z') }, now)
    assert.deepEqual(v, { ok: true, problems: [] })
  })

  it('fails on a missing table', () => {
    const tables = present()
    tables[0] = { table: tables[0].table, exists: false, rows: null }
    const v = evaluateMirror(tables, { sequence: 5, lastDate: now }, now)
    assert.equal(v.ok, false)
    assert.match(v.problems[0], /missing tables: artist/)
  })

  it('fails when replication is older than 2 days, passes at exactly 2', () => {
    const old = evaluateMirror(present(), { sequence: 5, lastDate: new Date('2026-12-13T11:59:00Z') }, now)
    assert.equal(old.ok, false)
    assert.match(old.problems[0], /days old/)
    const edge = evaluateMirror(present(), { sequence: 5, lastDate: new Date('2026-12-14T12:00:00Z') }, now)
    assert.equal(edge.ok, true)
  })

  it('fails when replication_control is absent or has no date', () => {
    assert.equal(evaluateMirror(present(), null, now).ok, false)
    assert.equal(evaluateMirror(present(), { sequence: 1, lastDate: null }, now).ok, false)
  })
})
