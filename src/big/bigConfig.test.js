import { RANGES, RANGE_COLUMNS } from './bigConfig';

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
