-- server/migrations/068_add_logs_track_id_index.sql
-- logs.track_id had no index, so every per-track play lookup (play counts,
-- "has this track been played", cleanup scripts joining logs to tracks)
-- seq-scanned all of logs (~87k rows and growing with every play).
-- Plain CREATE INDEX (a migration may run inside a transaction, where
-- CONCURRENTLY isn't allowed); on ~87k rows it takes well under a second.
-- Production got it first via CREATE INDEX CONCURRENTLY, so there this is a no-op.
CREATE INDEX IF NOT EXISTS idx_logs_track_id
  ON logs (track_id)
  WHERE track_id IS NOT NULL;
