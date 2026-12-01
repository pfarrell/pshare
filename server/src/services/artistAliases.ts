// server/src/services/artistAliases.ts
// An artist may be an alias of one main artist (one level only).
import { db } from '../db/database.js'

export class AliasValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'AliasValidationError'
  }
}

export type ArtistRef = { id: number; name: string }

export async function aliasesOf(mainId: number): Promise<ArtistRef[]> {
  return db.selectFrom('artists').select(['id', 'name'])
    .where('alias_of_artist_id', '=', mainId).orderBy('name').orderBy('id').execute()
}

export async function artistIdsWithAliases(id: number): Promise<number[]> {
  const aliases = await aliasesOf(id)
  return [id, ...aliases.map((a) => a.id)]
}

export async function aliasOf(id: number): Promise<ArtistRef | null> {
  const row = await db.selectFrom('artists as a')
    .innerJoin('artists as m', 'm.id', 'a.alias_of_artist_id')
    .select(['m.id as id', 'm.name as name'])
    .where('a.id', '=', id)
    .executeTakeFirst()
  return row ?? null
}

export async function setAliasOf(artistId: number, mainId: number | null): Promise<void> {
  if (mainId === null) {
    await db.updateTable('artists').set({ alias_of_artist_id: null }).where('id', '=', artistId).execute()
    return
  }
  if (mainId === artistId) throw new AliasValidationError('An artist cannot be an alias of itself')

  const artist = await db.selectFrom('artists').select(['id', 'name']).where('id', '=', artistId).executeTakeFirst()
  if (!artist) throw new AliasValidationError(`Artist ${artistId} does not exist`)
  const main = await db.selectFrom('artists').select(['id', 'name', 'alias_of_artist_id']).where('id', '=', mainId).executeTakeFirst()
  if (!main) throw new AliasValidationError(`Main artist ${mainId} does not exist`)
  if (main.alias_of_artist_id !== null) {
    throw new AliasValidationError(`${main.name} is itself an alias of another artist`)
  }
  const owned = await db.selectFrom('artists').select('id').where('alias_of_artist_id', '=', artistId).limit(1).executeTakeFirst()
  if (owned) throw new AliasValidationError(`${artist.name} has its own aliases; move or remove them first`)

  await db.updateTable('artists').set({ alias_of_artist_id: mainId }).where('id', '=', artistId).execute()
}
