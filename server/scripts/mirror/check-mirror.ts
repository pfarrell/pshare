#!/usr/bin/env tsx
// Read-only freshness check for the local MusicBrainz mirror (#85).
//
// Usage: cd server && npx tsx scripts/mirror/check-mirror.ts
// Env:   MUSICBRAINZ_DB         connection string (as for the app)
//        MUSICBRAINZ_SCHEMA     schema holding the tables (default: musicbrainz)
// Prints each required table's existence and row count, plus the replication
// sequence/date from replication_control. Exits 1 if a table is missing or the
// last replication is more than 2 days old, 2 if the mirror is unreachable.

import 'dotenv/config'
import pg from 'pg'
import {
  REQUIRED_MIRROR_TABLES,
  evaluateMirror,
  type ReplicationState,
  type TableState,
} from '../../src/services/mirrorCheck.js'

const schema = process.env.MUSICBRAINZ_SCHEMA || 'musicbrainz'
const quote = (id: string) => `"${id.replace(/"/g, '""')}"`

async function main() {
  if (!process.env.MUSICBRAINZ_DB) {
    console.error('MUSICBRAINZ_DB is not set')
    return 2
  }
  const client = new pg.Client({ connectionString: process.env.MUSICBRAINZ_DB })
  await client.connect()
  try {
    await client.query('SET default_transaction_read_only = on')
    const present = await client.query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables WHERE table_schema = $1 AND table_type = 'BASE TABLE'`,
      [schema]
    )
    const existing = new Set(present.rows.map((r) => r.table_name))

    const tables: TableState[] = []
    for (const table of REQUIRED_MIRROR_TABLES) {
      if (!existing.has(table)) {
        tables.push({ table, exists: false, rows: null })
        continue
      }
      const res = await client.query<{ n: string }>(
        `SELECT count(*) AS n FROM ${quote(schema)}.${quote(table)}`
      )
      tables.push({ table, exists: true, rows: Number(res.rows[0].n) })
    }

    let replication: ReplicationState | null = null
    if (existing.has('replication_control')) {
      const res = await client.query<{ seq: number | null; last: Date | null }>(
        `SELECT current_replication_sequence AS seq, last_replication_date AS last
           FROM ${quote(schema)}.replication_control LIMIT 1`
      )
      if (res.rows[0]) {
        replication = { sequence: res.rows[0].seq, lastDate: res.rows[0].last }
      }
    }

    const width = Math.max(...tables.map((t) => t.table.length))
    for (const t of tables) {
      const status = t.exists ? `${t.rows!.toLocaleString()} rows` : 'MISSING'
      console.log(`${t.table.padEnd(width)}  ${status}`)
    }
    console.log('')
    console.log(`replication sequence: ${replication?.sequence ?? 'n/a'}`)
    console.log(`last replication:     ${replication?.lastDate?.toISOString() ?? 'n/a'}`)

    const verdict = evaluateMirror(tables, replication)
    console.log('')
    if (verdict.ok) {
      console.log('OK: all required tables present, replication is current')
      return 0
    }
    for (const p of verdict.problems) console.log(`PROBLEM: ${p}`)
    return 1
  } finally {
    await client.end()
  }
}

main()
  .then((code) => process.exit(code))
  .catch((err) => {
    console.error('check-mirror failed:', err.message)
    process.exit(2)
  })
