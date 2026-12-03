// Renders the OPC logo (src/icons/logo.svg) to PNG without any dependencies.
// Geometry mirrors the SVG: 64x64 viewBox, rounded gradient tile, eight
// round-capped rays from the centre, the north-east ray in yellow.

import zlib from 'node:zlib';

const TILE = { x: 2, y: 2, w: 60, h: 60, r: 18 };
const GRADIENT = { from: [4, 4], to: [60, 60], stops: [[0, '#7C5CFF'], [0.55, '#C64CFF'], [1, '#FF6F61']] };
const RAY_WIDTH = 7;
const RAYS = [
  [32, 13, '#FFFFFF'], [45.44, 18.56, '#FFE14D'], [51, 32, '#FFFFFF'], [45.44, 45.44, '#FFFFFF'],
  [32, 51, '#FFFFFF'], [18.56, 45.44, '#FFFFFF'], [13, 32, '#FFFFFF'], [18.56, 18.56, '#FFFFFF'],
];

const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const lerp = (a, b, t) => a + (b - a) * t;

function gradientAt(x, y) {
  const [x0, y0] = GRADIENT.from;
  const [x1, y1] = GRADIENT.to;
  const dx = x1 - x0;
  const dy = y1 - y0;
  const t = Math.min(1, Math.max(0, ((x - x0) * dx + (y - y0) * dy) / (dx * dx + dy * dy)));
  const s = GRADIENT.stops;
  for (let i = 1; i < s.length; i++) {
    if (t <= s[i][0]) {
      const k = (t - s[i - 1][0]) / (s[i][0] - s[i - 1][0]);
      const a = hex(s[i - 1][1]);
      const b = hex(s[i][1]);
      return a.map((v, j) => lerp(v, b[j], k));
    }
  }
  return hex(s[s.length - 1][1]);
}

function insideTile(x, y) {
  const { x: tx, y: ty, w, h, r } = TILE;
  if (x < tx || y < ty || x > tx + w || y > ty + h) return false;
  const cx = Math.min(Math.max(x, tx + r), tx + w - r);
  const cy = Math.min(Math.max(y, ty + r), ty + h - r);
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
}

function distToSegment(px, py, x1, y1) {
  const x0 = 32;
  const y0 = 32;
  const dx = x1 - x0;
  const dy = y1 - y0;
  const t = Math.min(1, Math.max(0, ((px - x0) * dx + (py - y0) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - (x0 + t * dx), py - (y0 + t * dy));
}

function sample(x, y) {
  if (!insideTile(x, y)) return null;
  let color = gradientAt(x, y);
  for (const [ex, ey, c] of RAYS) if (distToSegment(x, y, ex, ey) <= RAY_WIDTH / 2) color = hex(c);
  return color;
}

/** Returns RGBA pixels for a square icon. `muted` renders the "off" variant. */
export function renderLogo(size, { muted = false } = {}) {
  const ss = 5; // supersampling per axis
  const px = new Uint8Array(size * size * 4);
  const scale = 64 / size;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0; let g = 0; let b = 0; let a = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const c = sample((x + (sx + 0.5) / ss) * scale, (y + (sy + 0.5) / ss) * scale);
          if (!c) continue;
          r += c[0]; g += c[1]; b += c[2]; a++;
        }
      }
      const i = (y * size + x) * 4;
      if (!a) continue;
      r /= a; g /= a; b /= a;
      if (muted) {
        const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        const grey = lerp(l, 150, 0.55);
        r = g = b = grey;
      }
      px[i] = Math.round(r);
      px[i + 1] = Math.round(g);
      px[i + 2] = Math.round(b);
      px[i + 3] = Math.round((a / (ss * ss)) * 255);
    }
  }
  return px;
}

export function encodePNG(size, rgba) {
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlib.crc32(body));
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    Buffer.from(rgba.buffer, y * size * 4, size * 4).copy(raw, y * (size * 4 + 1) + 1);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
