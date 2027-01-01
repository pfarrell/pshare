-- Big Buttons name search (#112): artist, album and playlist names as
-- letter-range taps see them, stored like tracks.title_keys (migration 071,
-- same expression, see there for why). Letters, not range codes, so the key
-- ranges can change without another migration.

ALTER TABLE artists ADD COLUMN name_keys text GENERATED ALWAYS AS (
  btrim(regexp_replace(
    regexp_replace(lower(public.f_unaccent(
      regexp_replace(lower(name), '[…‥․︙︰。｡．﹒︒©®¼½¾⅐-⅟]', ' ', 'g')
    )), '[''’‘.]', '', 'g'),
    '[^a-z0-9]+', ' ', 'g'
  ))
) STORED;

ALTER TABLE albums ADD COLUMN title_keys text GENERATED ALWAYS AS (
  btrim(regexp_replace(
    regexp_replace(lower(public.f_unaccent(
      regexp_replace(lower(title), '[…‥․︙︰。｡．﹒︒©®¼½¾⅐-⅟]', ' ', 'g')
    )), '[''’‘.]', '', 'g'),
    '[^a-z0-9]+', ' ', 'g'
  ))
) STORED;

ALTER TABLE playlists ADD COLUMN name_keys text GENERATED ALWAYS AS (
  btrim(regexp_replace(
    regexp_replace(lower(public.f_unaccent(
      regexp_replace(lower(name), '[…‥․︙︰。｡．﹒︒©®¼½¾⅐-⅟]', ' ', 'g')
    )), '[''’‘.]', '', 'g'),
    '[^a-z0-9]+', ' ', 'g'
  ))
) STORED;
