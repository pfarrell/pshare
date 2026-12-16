// server/src/services/mbGenres.ts
//
// Decides which captured mb_tags rows are MusicBrainz genres (#83). Pure
// planning (planGenreMarks) is split from the DB write (applyGenreMarks) so
// both are testable without the mirror; the mirror read is in
// scripts/mark-mb-genres.ts.

import { db } from '../db/database.js'

export interface MirrorGenres {
  /** canonical genre names */
  genres: string[]
  /** alias name + the canonical name of the genre it belongs to */
  aliases: { name: string; genre: string }[]
}

export interface TagState {
  id: number
  name: string
  is_genre: boolean
  genre_name: string | null
}

export interface GenreChange {
  id: number
  name: string
  is_genre: boolean
  genre_name: string | null
}

/** name (lowercased) -> canonical genre name. A canonical name beats an alias. */
export function buildGenreLookup(mirror: MirrorGenres): Map<string, string> {
  const lookup = new Map<string, string>()
  // first alias wins, so the mapping doesn't flip with row order
  for (const a of mirror.aliases) if (!lookup.has(a.name.toLowerCase())) lookup.set(a.name.toLowerCase(), a.genre)
  for (const g of mirror.genres) lookup.set(g.toLowerCase(), g)
  return lookup
}

/** The rows whose is_genre/genre_name differ from what the mirror says. */
export function planGenreMarks(tags: TagState[], mirror: MirrorGenres): GenreChange[] {
  const lookup = buildGenreLookup(mirror)
  const changes: GenreChange[] = []
  for (const tag of tags) {
    const genreName = lookup.get(tag.name.toLowerCase()) ?? null
    const isGenre = genreName !== null
    if (tag.is_genre !== isGenre || tag.genre_name !== genreName) {
      changes.push({ id: tag.id, name: tag.name, is_genre: isGenre, genre_name: genreName })
    }
  }
  return changes
}

export async function loadTagStates(): Promise<TagState[]> {
  return db.selectFrom('mb_tags').select(['id', 'name', 'is_genre', 'genre_name']).orderBy('id').execute()
}

export async function applyGenreMarks(changes: GenreChange[]): Promise<void> {
  if (changes.length === 0) return
  await db.transaction().execute(async trx => {
    for (const c of changes) {
      await trx
        .updateTable('mb_tags')
        .set({ is_genre: c.is_genre, genre_name: c.genre_name })
        .where('id', '=', c.id)
        .execute()
    }
  })
}

