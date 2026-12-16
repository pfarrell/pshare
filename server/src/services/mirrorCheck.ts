// Pure logic for scripts/mirror/check-mirror.ts (#85): which MusicBrainz mirror
// tables pshare and Overtone read, and how a mirror's state is judged.

/**
 * Every mirror table pshare (`mbDb`, musicbrainzLocal.ts, musicbrainzTags.ts) or
 * Overtone (src/musicbrainz/local-client.ts) queries, plus genre/genre_alias for
 * the album-genre work. Replication (mbslave) is limited to exactly these.
 * Keep sorted; mirrorCheck.test.ts fails if pshare's code uses a table not here.
 */
export const REQUIRED_MIRROR_TABLES = [
  'artist',
  'artist_alias',
  'artist_credit',
  'artist_credit_name',
  'artist_tag',
  'genre',
  'genre_alias',
  'l_artist_artist',
  'l_artist_label',
  'l_artist_recording',
  'l_artist_url',
  'l_label_url',
  'l_release_group_url',
  'label',
  'label_alias',
  'link',
  'link_attribute',
  'link_attribute_type',
  'link_type',
  'medium',
  'recording',
  'release',
  'release_country',
  'release_group',
  'release_group_primary_type',
  'release_group_secondary_type',
  'release_group_secondary_type_join',
  'release_group_tag',
  'release_label',
  'release_unknown_country',
  'tag',
  'track',
  'url',
] as const

export const MAX_REPLICATION_AGE_DAYS = 2

export interface TableState {
  table: string
  exists: boolean
  rows: number | null
}

export interface ReplicationState {
  sequence: number | null
  lastDate: Date | null
}

export interface MirrorVerdict {
  ok: boolean
  problems: string[]
}

/** Judge a mirror: every table present, and replication newer than the limit. */
export function evaluateMirror(
  tables: TableState[],
  replication: ReplicationState | null,
  now: Date = new Date(),
  maxAgeDays: number = MAX_REPLICATION_AGE_DAYS
): MirrorVerdict {
  const problems: string[] = []
  const missing = tables.filter((t) => !t.exists).map((t) => t.table)
  if (missing.length) problems.push(`missing tables: ${missing.join(', ')}`)

  if (!replication) {
    problems.push('replication_control is missing or empty')
  } else if (!replication.lastDate) {
    problems.push('no last replication date recorded')
  } else {
    const ageDays = (now.getTime() - replication.lastDate.getTime()) / 86_400_000
    if (ageDays > maxAgeDays) {
      problems.push(`last replication is ${ageDays.toFixed(1)} days old (limit ${maxAgeDays})`)
    }
  }
  return { ok: problems.length === 0, problems }
}
