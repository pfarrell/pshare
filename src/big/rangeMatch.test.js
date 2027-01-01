import { searchByTaps, toWords } from './rangeMatch';
import { RANGES, RANGE_COLUMNS } from './bigConfig';

const item = (name, extra = {}) => ({ kind: 'artist', id: name, name, ...extra });
const names = (results) => results.map((r) => r.name);

// The taps a user would make to spell `text`.
const tapsFor = (text) =>
  Array.from(text.toLowerCase(), (ch) => RANGES.findIndex((r) => r.chars.includes(ch)));

describe('searchByTaps', () => {
  const items = ['The Beatles', 'Miles Davis', 'AC/DC', 'R.E.M.', 'U2', 'Björk', 'Guns N’ Roses'].map((n) => item(n));
  const find = (text) => names(searchByTaps(items, tapsFor(text), RANGES));

  test.each([
    ['beatl', 'The Beatles'],
    ['thebeatles', 'The Beatles'],
    ['davis', 'Miles Davis'],
    ['milesdavis', 'Miles Davis'],
    ['acdc', 'AC/DC'],
    ['rem', 'R.E.M.'],
    ['u2', 'U2'],
    ['bjork', 'Björk'],
    ['gunsnroses', 'Guns N’ Roses'],
  ])('%s finds %s', (typed, expected) => {
    expect(find(typed)).toContain(expected);
  });

  test('does not match from the middle of a word', () => {
    expect(names(searchByTaps([item('Xylophone')], tapsFor('phone'), RANGES))).toEqual([]);
  });

  test('no taps, no results', () => {
    expect(searchByTaps(items, [], RANGES)).toEqual([]);
  });
});

test('every letter and digit belongs to exactly one button', () => {
  const all = RANGES.map((r) => r.chars).join('');
  expect([...all].sort().join('')).toBe('0123456789abcdefghijklmnopqrstuvwxyz');
});

test('each label names the letters its key covers', () => {
  for (const { label, chars } of RANGES) {
    const letters = chars.replace(/[0-9]/g, '');
    expect(label).toBe(`${letters[0]}–${letters.at(-1)}`.toUpperCase());
    expect('abcdefghijklmnopqrstuvwxyz').toContain(letters);
  }
});

test('the keys fill whole rows', () => {
  expect(RANGES.length % RANGE_COLUMNS).toBe(0);
});

test('ranks whole name, then favorite, then start of name, then name', () => {
  const items = [
    item('Zed Abba'),
    item('Abbot'),
    item('Abbey'),
    item('Young Abba', { favorite: true }),
    item('The Abbots'),
    item('Abb'),
  ];
  expect(names(searchByTaps(items, tapsFor('abb'), RANGES)))
    .toEqual(['Abb', 'Young Abba', 'Abbey', 'Abbot', 'The Abbots', 'Zed Abba']);
});

test('a leading "The" does not count against a whole-name match', () => {
  const items = [item('Cars Band', { favorite: true }), item('The Cars')];
  expect(names(searchByTaps(items, tapsFor('cars'), RANGES))).toEqual(['The Cars', 'Cars Band']);
});

test('toWords ignores case, accents, apostrophes and periods', () => {
  expect(toWords('Sinéad O’Connor')).toEqual(['sinead', 'oconnor']);
  expect(toWords('R.E.M.')).toEqual(['rem']);
  expect(toWords('Mø')).toEqual(['mo']);
  expect(toWords(null)).toEqual([]);
});
