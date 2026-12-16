-- Per-track popularity inputs (#84). Kept out of `tracks` so dropping this
-- table removes the feature. manual: true = admin says popular, false = admin
-- says not popular, NULL = auto (decided from the ListenBrainz listen count).
CREATE TABLE track_popularity (
  track_id integer PRIMARY KEY REFERENCES tracks(id) ON DELETE CASCADE,
  manual boolean,
  listenbrainz_listen_count integer,
  listenbrainz_fetched_at timestamptz
);
