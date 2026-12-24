// Letter-range matching for Big Buttons search (#90). searchByTaps is the one
// entry point, so a later server search can replace it.

// Letters NFD doesn't split into a base letter plus a mark.
const FOLDS = { ø: 'o', ł: 'l', đ: 'd', ð: 'd', æ: 'ae', œ: 'oe', ß: 'ss', þ: 'th' };

const wordCache = new Map();

export const toWords = (name) => {
  const key = typeof name === 'string' ? name : '';
  let words = wordCache.get(key);
  if (!words) {
    words = key
      .toLowerCase()
      .normalize('NFD')
      .replace(/\p{M}/gu, '')
      .replace(/[øłđðæœßþ]/g, (ch) => FOLDS[ch])
      .replace(/['’‘.]/g, '')
      .split(/[^a-z0-9]+/)
      .filter(Boolean);
    wordCache.set(key, words);
  }
  return words;
};

const encode = (text, ranges) =>
  Array.from(text, (ch) => ranges.findIndex((range) => range.chars.includes(ch))).join('');

// Taps match from the start of any word and run on across word breaks.
// Returns the matching items, best first: whole name, then favorites, then a
// match at the start of the name (a leading "The" doesn't count), then name.
export const searchByTaps = (items, taps, ranges) => {
  if (!taps.length) return [];
  const wanted = taps.join('');
  const matches = [];
  for (const item of items) {
    const words = toWords(item.name);
    const codes = words.map((_, i) => encode(words.slice(i).join(''), ranges));
    if (!codes.some((code) => code.startsWith(wanted))) continue;
    const starts = words[0] === 'the' ? codes.slice(0, 2) : codes.slice(0, 1);
    matches.push({
      item,
      whole: starts.includes(wanted),
      favorite: !!item.favorite,
      atStart: starts.some((code) => code.startsWith(wanted)),
    });
  }
  matches.sort((a, b) =>
    (b.whole - a.whole)
    || (b.favorite - a.favorite)
    || (b.atStart - a.atStart)
    || a.item.name.localeCompare(b.item.name));
  return matches.map((match) => match.item);
};
