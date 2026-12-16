// The Marketplace's icon: the mark on our dark surface, as a PNG, because the Marketplace takes no SVG. It is drawn here
// from the same shapes, so that it can never drift from the mark.

import { crc32, deflateSync } from 'node:zlib';
import { MARK_CIRCLES, MARK_LINES, MARK_LINE_WIDTH, MARK_RADIUS, MARK_VIEW_BOX } from './mark.mts';
import { TOKENS } from './tokens.mts';

export const ICON_SIZE = 256;
/** Points looked at across one pixel, for smooth edges. */
const FINE = 4;
const CORNER = 0.18;
const MARGIN = 0.15;

type Rgb = [number, number, number];
const rgb = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb;

/** The colour at a point, from 0 to 1 each way, or undefined outside the rounded square. */
function painter(): (x: number, y: number) => Rgb | undefined {
  const t = TOKENS.dark;
  const [, , width, height] = MARK_VIEW_BOX.split(' ').map(Number) as [number, number, number, number];
  const scale = width / (1 - 2 * MARGIN);
  const lines = [...MARK_LINES.matchAll(/M([\d.]+) ([\d.]+) ([\d.]+) ([\d.]+)/g)].map((m) => m.slice(1).map(Number) as [number, number, number, number]);
  const circles = MARK_CIRCLES.map((c) => ({ ...c, colour: rgb(t[c.token]) }));
  const [surface, line] = [rgb(t['surface.base']), rgb(t['mark.line'])];
  return (x, y) => {
    const corner = (v: number) => Math.max(CORNER - v, v - (1 - CORNER), 0);
    if (Math.hypot(corner(x), corner(y)) > CORNER) return undefined;
    const px = (x - 0.5) * scale + width / 2;
    const py = (y - 0.5) * scale + height / 2;
    for (const c of circles) if (Math.hypot(px - c.cx, py - c.cy) <= MARK_RADIUS) return c.colour;
    for (const [x1, y1, x2, y2] of lines) {
      const [dx, dy] = [x2 - x1, y2 - y1];
      const along = Math.min(1, Math.max(0, ((px - x1) * dx + (py - y1) * dy) / (dx * dx + dy * dy)));
      if (Math.hypot(px - x1 - along * dx, py - y1 - along * dy) <= MARK_LINE_WIDTH / 2) return line;
    }
    return surface;
  };
}

/** The picture's pixels: red, green, blue and how solid, row by row. */
export function iconPixels(size = ICON_SIZE): Uint8Array {
  const at = painter();
  const out = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    const sum = [0, 0, 0];
    let solid = 0;
    for (let n = 0; n < FINE * FINE; n++) {
      const colour = at(((i % size) + ((n % FINE) + 0.5) / FINE) / size, (Math.floor(i / size) + (Math.floor(n / FINE) + 0.5) / FINE) / size);
      if (!colour) continue;
      solid++;
      colour.forEach((v, k) => (sum[k]! += v));
    }
    out.set([...sum.map((v) => (solid ? Math.round(v / solid) : 0)), Math.round((solid * 255) / (FINE * FINE))], i * 4);
  }
  return out;
}

export function iconPng(size = ICON_SIZE): Buffer {
  const pixels = iconPixels(size);
  const rows = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) rows.set(pixels.subarray(y * size * 4, (y + 1) * size * 4), y * (size * 4 + 1) + 1);
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const ends = [Buffer.alloc(4), Buffer.alloc(4)] as const;
    ends[0].writeUInt32BE(data.length);
    ends[1].writeUInt32BE(crc32(body));
    return Buffer.concat([ends[0], body, ends[1]]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(rows, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}
