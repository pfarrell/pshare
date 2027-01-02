import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { resolve } from 'node:path';

// The installed-app icons are rendered from design/app-icon.svg (#123).
// Re-render them, from server/ (for sharp), after editing it:
//   node -e "const s=require('sharp');for(const[f,n]of[['icon-512',512],['icon-192',192],['apple-touch-icon',180]])s('../design/app-icon.svg',{density:72*n/512}).removeAlpha().png().toFile('../public/icons/'+f+'.png')"

const ICONS = [
  ['icon-512.png', 512],
  ['icon-192.png', 192],
  ['apple-touch-icon.png', 180],
];
const BACKGROUND = [0x16, 0x21, 0x3e];
const NOTE = [0xe0, 0xc9, 0xff];
// The note's width over its height, from the path in the SVG.
const NOTE_ASPECT = (352.29 - 159.71) / (427.52 - 84.48);

// Just enough PNG for these files: 8-bit RGB, not interlaced. Anything else
// (an alpha channel, a palette with transparency) fails the header check.
function readPng(name) {
  const file = readFileSync(resolve(__dirname, '../public/icons', name));
  const chunks = [];
  for (let at = 8; at < file.length; at += 12 + file.readUInt32BE(at)) {
    chunks.push({
      type: file.toString('latin1', at + 4, at + 8),
      data: file.subarray(at + 8, at + 8 + file.readUInt32BE(at)),
    });
  }
  const header = chunks[0].data;
  const width = header.readUInt32BE(0);
  const height = header.readUInt32BE(4);
  const [depth, colorType, , , interlace] = header.subarray(8);
  expect({ depth, colorType, interlace }).toEqual({ depth: 8, colorType: 2, interlace: 0 });
  expect(chunks.map((c) => c.type)).not.toContain('tRNS');

  const raw = inflateSync(Buffer.concat(chunks.filter((c) => c.type === 'IDAT').map((c) => c.data)));
  const stride = width * 3;
  const pixels = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    for (let x = 0; x < stride; x++) {
      const i = y * stride + x;
      const left = x >= 3 ? pixels[i - 3] : 0;
      const up = y > 0 ? pixels[i - stride] : 0;
      const upLeft = x >= 3 && y > 0 ? pixels[i - stride - 3] : 0;
      const p = left + up - upLeft;
      const paeth = [left, up, upLeft].reduce((a, b) => (Math.abs(p - b) < Math.abs(p - a) ? b : a));
      const predicted = [0, left, up, (left + up) >> 1, paeth][filter];
      pixels[i] = (raw[y * (stride + 1) + 1 + x] + predicted) & 0xff;
    }
  }
  const at = (x, y) => [...pixels.subarray(y * stride + x * 3, y * stride + x * 3 + 3)];
  return { width, height, at };
}

describe.each(ICONS)('%s', (name, size) => {
  let png;
  let box;

  beforeAll(() => {
    png = readPng(name);
    box = { left: size, top: size, right: 0, bottom: 0 };
    for (let y = 0; y < png.height; y++) {
      for (let x = 0; x < png.width; x++) {
        // At least half covered by the note, so antialiasing doesn't widen it.
        if (png.at(x, y)[0] < (BACKGROUND[0] + NOTE[0]) / 2) continue;
        box.left = Math.min(box.left, x);
        box.top = Math.min(box.top, y);
        box.right = Math.max(box.right, x + 1);
        box.bottom = Math.max(box.bottom, y + 1);
      }
    }
  });

  it(`is ${size} pixels square`, () => {
    expect([png.width, png.height]).toEqual([size, size]);
  });

  it('is solid background to every edge, with no border', () => {
    const edge = [];
    for (let i = 0; i < size; i++) {
      edge.push(png.at(i, 0), png.at(i, size - 1), png.at(0, i), png.at(size - 1, i));
    }
    expect(edge.filter((p) => p.join() !== BACKGROUND.join())).toEqual([]);
  });

  it('has nothing but background around the note', () => {
    // Anywhere outside the note, past its antialiased fringe: a faint frame
    // further in than the edge is still a border.
    const stray = [];
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const nearNote = x >= box.left - 2 && x < box.right + 2 && y >= box.top - 2 && y < box.bottom + 2;
        if (!nearNote && png.at(x, y).join() !== BACKGROUND.join()) stray.push([x, y]);
      }
    }
    expect(stray).toEqual([]);
  });

  it('draws the note in #e0c9ff', () => {
    const counts = new Map();
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const color = png.at(x, y).join();
        if (color !== BACKGROUND.join()) counts.set(color, (counts.get(color) ?? 0) + 1);
      }
    }
    const [commonest] = [...counts].reduce((a, b) => (b[1] > a[1] ? b : a));
    expect(commonest).toBe(NOTE.join());
  });

  it('has a note 67% of the height, centered and not stretched', () => {
    const width = box.right - box.left;
    const height = box.bottom - box.top;
    expect(Math.abs(height - size * 0.67)).toBeLessThanOrEqual(1);
    expect(Math.abs(width - size * 0.67 * NOTE_ASPECT)).toBeLessThanOrEqual(1);
    expect(Math.abs((box.left + box.right) / 2 - size / 2)).toBeLessThanOrEqual(1);
    expect(Math.abs((box.top + box.bottom) / 2 - size / 2)).toBeLessThanOrEqual(1);
  });
});

it('has a source SVG with the same two colors', () => {
  const svg = readFileSync(resolve(__dirname, 'app-icon.svg'), 'utf8');
  const hex = (rgb) => `#${rgb.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
  expect(svg.match(/fill="[^"]*"/g)).toEqual([`fill="${hex(BACKGROUND)}"`, `fill="${hex(NOTE)}"`]);
});
