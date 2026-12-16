// The "Various Artists" placeholder, as an artist name. One source pattern so
// the JS check (discogs album search) and the SQL filter (admin track search)
// can't drift apart.
export const VARIOUS_ARTISTS_PATTERN = '^\\s*various( artists)?\\s*$'

const VARIOUS_ARTISTS_RE = new RegExp(VARIOUS_ARTISTS_PATTERN, 'i')

export const isVariousArtists = (name: string) => VARIOUS_ARTISTS_RE.test(name)
