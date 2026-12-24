-- Big Buttons song search (#96): the title as letter-range taps see it, stored
-- because normalizing every title during the query is too slow. Lowercase,
-- unaccented, apostrophes and periods removed, other punctuation turned into
-- single spaces (the same rules as toWords in src/big/rangeMatch.js). Letters,
-- not range codes, so the key ranges can change without another migration.
-- The second lower() is for unaccent expansions that add capitals.
ALTER TABLE tracks ADD COLUMN title_keys text GENERATED ALWAYS AS (
  btrim(regexp_replace(
    regexp_replace(lower(public.f_unaccent(lower(title))), '[''’‘.]', '', 'g'),
    '[^a-z0-9]+', ' ', 'g'
  ))
) STORED;
