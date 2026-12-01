ALTER TABLE artists
  ADD COLUMN alias_of_artist_id integer REFERENCES artists(id) ON DELETE SET NULL,
  ADD CONSTRAINT artists_alias_not_self CHECK (alias_of_artist_id IS NULL OR alias_of_artist_id <> id);
CREATE INDEX idx_artists_alias_of ON artists(alias_of_artist_id) WHERE alias_of_artist_id IS NOT NULL;
