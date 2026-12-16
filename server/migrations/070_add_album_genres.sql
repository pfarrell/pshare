-- server/migrations/070_add_album_genres.sql
-- Album genres derived from MusicBrainz tags (#83).
--
-- mb_tags holds every folksonomy tag, genres mixed in with noise ("seen
-- live", "british", "1990s"). scripts/mark-mb-genres.ts flags the ones that
-- are in the mirror's official genre list:
--   is_genre    true when the tag name is a MusicBrainz genre or genre alias
--   genre_name  the canonical genre name (an alias maps to its genre's name);
--               NULL when is_genre is false
--
-- album_genres is a plain view over the captured tags, so it stays correct
-- when tags are re-captured and needs no mirror access at read time.
--   * up to 3 genres per album, highest tag_count first, then name
--   * an album with no genre tags of its own falls back to its primary
--     artist's (albums.artist_id) artist_mb_tags under the same rule
--   * source is 'album' or 'artist'
--   * two tags that map to the same canonical genre (a genre and its alias)
--     count once, at the higher tag_count
-- An album with neither has no rows. The legacy genres table and
-- albums.genre_id are untouched.

ALTER TABLE mb_tags
  ADD COLUMN is_genre BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN genre_name TEXT;

ALTER TABLE mb_tags
  ADD CONSTRAINT mb_tags_genre_name_matches_flag
  CHECK (is_genre = (genre_name IS NOT NULL));

CREATE INDEX idx_mb_tags_is_genre ON mb_tags(id) WHERE is_genre;

CREATE VIEW album_genres AS
WITH album_candidates AS (
  SELECT amt.album_id, t.genre_name AS genre, MAX(amt.tag_count) AS tag_count
  FROM album_mb_tags amt
  JOIN mb_tags t ON t.id = amt.tag_id
  WHERE t.is_genre
  GROUP BY amt.album_id, t.genre_name
),
album_ranked AS (
  SELECT album_id, genre, tag_count,
         ROW_NUMBER() OVER (PARTITION BY album_id ORDER BY tag_count DESC, genre) AS rank
  FROM album_candidates
),
artist_candidates AS (
  SELECT armt.artist_id, t.genre_name AS genre, MAX(armt.tag_count) AS tag_count
  FROM artist_mb_tags armt
  JOIN mb_tags t ON t.id = armt.tag_id
  WHERE t.is_genre
  GROUP BY armt.artist_id, t.genre_name
),
artist_ranked AS (
  SELECT artist_id, genre, tag_count,
         ROW_NUMBER() OVER (PARTITION BY artist_id ORDER BY tag_count DESC, genre) AS rank
  FROM artist_candidates
)
SELECT album_id, genre, tag_count, rank::int AS rank, 'album'::text AS source
FROM album_ranked
WHERE rank <= 3
UNION ALL
SELECT a.id AS album_id, r.genre, r.tag_count, r.rank::int AS rank, 'artist'::text AS source
FROM albums a
JOIN artist_ranked r ON r.artist_id = a.artist_id
WHERE r.rank <= 3
  AND NOT EXISTS (SELECT 1 FROM album_candidates ac WHERE ac.album_id = a.id);
