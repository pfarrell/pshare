import { Hono } from 'hono'
import { db } from '../../db/database.js'
import { setAliasOf, AliasValidationError } from '../../services/artistAliases.js'

const router = new Hono()

// PUT /admin/artist/:id/alias-of — body { alias_of_artist_id: number | null }
router.put('/artist/:id/alias-of', async (c) => {
  const idParam = c.req.param('id')
  if (!/^\d+$/.test(idParam)) return c.json({ error: 'Invalid artist id' }, 400)
  const id = parseInt(idParam, 10)

  let body: any
  try {
    body = await c.req.json()
  } catch {
    return c.json({ error: 'Invalid JSON body' }, 400)
  }
  const main = body?.alias_of_artist_id
  if (main !== null && !Number.isInteger(main)) {
    return c.json({ error: 'alias_of_artist_id must be an integer or null' }, 400)
  }

  try {
    const exists = await db.selectFrom('artists').select('id').where('id', '=', id).executeTakeFirst()
    if (!exists) return c.json({ error: 'Artist not found' }, 404)
    await setAliasOf(id, main)
    return c.json({ success: true })
  } catch (error) {
    if (error instanceof AliasValidationError) return c.json({ error: error.message }, 400)
    console.error('Error setting artist alias:', error)
    return c.json({ error: 'Failed to set artist alias' }, 500)
  }
})

export default router
