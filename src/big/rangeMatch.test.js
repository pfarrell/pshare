import { searchByTaps, toWords } from './rangeMatch';
import { LAYOUTS } from './bigConfig';

const item = (name, extra = {}) => ({ kind: 'artist', id: name, name, ...extra });
const names = (results) => results.map((r) => r.name);

// The taps a user would make to spell `text` in a layout.
const tapsFor = (text, ranges) =>
  Array.from(text.toLowerCase(), (ch) => ranges.findIndex((r) => r.chars.includes(ch)));

describe.each([4, 6])('searchByTaps with %i ranges', (layout) => {
  const { ranges } = LAYOUTS[layout];
  const items = ['The Beatles', 'Miles Davis', 'AC/DC', 'R.E.M.', 'U2', 'Björk', 'Guns N’ Roses'].map((n) => item(n));
  const find = (text) => names(searchByTaps(items, tapsFor(text, ranges), ranges));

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
    expect(names(searchByTaps([item('Xylophone')], tapsFor('phone', ranges), ranges))).toEqual([]);
  });

  test('no taps, no results', () => {
    expect(searchByTaps(items, [], ranges)).toEqual([]);
  });
});

test('every letter and digit belongs to exactly one button in each layout', () => {
  for (const { ranges } of Object.values(LAYOUTS)) {
    const all = ranges.map((r) => r.chars).join('');
    expect([...all].sort().join('')).toBe('0123456789abcdefghijklmnopqrstuvwxyz');
  }
});

test('ranks whole name, then favorite, then start of name, then name', () => {
  const { ranges } = LAYOUTS[4];
  const items = [
    item('Zed Abba'),
    item('Abbot'),
    item('Abbey'),
    item('Young Abba', { favorite: true }),
    item('The Abbots'),
    item('Abb'),
  ];
  expect(names(searchByTaps(items, tapsFor('abb', ranges), ranges)))
    .toEqual(['Abb', 'Young Abba', 'Abbey', 'Abbot', 'The Abbots', 'Zed Abba']);
});

test('a leading "The" does not count against a whole-name match', () => {
  const { ranges } = LAYOUTS[4];
  const items = [item('Cars Band', { favorite: true }), item('The Cars')];
  expect(names(searchByTaps(items, tapsFor('cars', ranges), ranges))).toEqual(['The Cars', 'Cars Band']);
});

test('toWords ignores case, accents, apostrophes and periods', () => {
  expect(toWords('Sinéad O’Connor')).toEqual(['sinead', 'oconnor']);
  expect(toWords('R.E.M.')).toEqual(['rem']);
  expect(toWords('Mø')).toEqual(['mo']);
  expect(toWords(null)).toEqual([]);
});
