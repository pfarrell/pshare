-- Big Buttons song search (#96): the title as letter-range taps see it, stored
-- because normalizing every title during the query is too slow. Lowercase,
-- unaccented, apostrophes and periods removed, other punctuation turned into
-- single spaces (as toWords in src/big/rangeMatch.js does for names, though
-- unaccent folds a few more characters to letters). Letters,
-- not range codes, so the key ranges can change without another migration.
-- The second lower() is for unaccent expansions that add capitals.
-- unaccent would turn an ellipsis into periods (then removed, joining two
-- words) and symbols like © and ½ into letters and digits, so those become
-- spaces first, as they are in the browser.
ALTER TABLE tracks ADD COLUMN title_keys text GENERATED ALWAYS AS (
  btrim(regexp_replace(
    regexp_replace(lower(public.f_unaccent(
      regexp_replace(lower(title), '[…‥․︙︰。｡．﹒︒©®¼½¾⅐-⅟]', ' ', 'g')
    )), '[''’‘.]', '', 'g'),
    '[^a-z0-9]+', ' ', 'g'
  ))
) STORED;
