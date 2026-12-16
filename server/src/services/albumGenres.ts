// server/src/services/albumGenres.ts
//
// Album genres derived from MusicBrainz tags (#83). The rules live in the
// album_genres view (migration 070); this is the read side. No mirror access.

import { db } from '../db/database.js'

export interface AlbumGenre {
  genre: string
  count: number
  rank: number
  source: 'album' | 'artist'
}

export async function getAlbumGenres(albumId: number): Promise<AlbumGenre[]> {
  const rows = await db
    .selectFrom('album_genres')
    .select(['genre', 'tag_count', 'rank', 'source'])
    .where('album_id', '=', albumId)
    .orderBy('rank')
    .execute()
  return rows.map(r => ({ genre: r.genre, count: r.tag_count, rank: r.rank, source: r.source }))
}
