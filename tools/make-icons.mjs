/**
 * Generates the three icons Overwolf requires to package the app:
 * icon-256.png, icon-gray-256.png and icon.ico.
 *
 * Written against node:zlib rather than an image library on purpose. A PNG is
 * a deflate stream with four chunk headers around it, and an ICO is a table of
 * offsets pointing at PNGs, so the whole thing is about a hundred lines and
 * adds nothing to install. It also means the mark is defined by the numbers
 * below — nudge the constants, re-run, done, with no binary to hand-edit.
 *
 *   npm run icons
 *
 * The mark: a damped wave that swings once and settles flat. Tilt, coming
 * down. Drawn from a signed distance field so the edges are properly
 * anti-aliased at every size, and each ICO entry is rendered at its own
 * resolution rather than downscaled from the big one.
 */

import { deflateSync } from 'node:zlib';
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'app', 'icons');

/** Palette lifted from app/css/companion.css so the icon matches the window. */
const BG = [0x1a, 0x1e, 0x25];
const ACCENT = [0x7f, 0xa8, 0x9e];
const ACCENT_GRAY = [0x8b, 0x94, 0xa2];

// Wave shape, in units of the canvas size so it scales cleanly.
const WAVE = {
  inset: 0.15, // horizontal margin before the stroke starts
  amplitude: 0.23, // first swing, at its tallest
  decay: 2.8, // how fast it settles; higher is calmer
  cycles: 1.15, // full oscillations across the width
  stroke: 0.078 // stroke width; heavy enough to survive the 16px dock icon
};

const ICO_SIZES = [16, 32, 48, 256];

/* ---------------------------------------------------------------- drawing */

/** Distance from p to the polyline, used to stroke the curve. */
function distanceToPolyline(px, py, points) {
  let best = Infinity;

  for (let i = 1; i < points.length; i += 1) {
    const [ax, ay] = points[i - 1];
    const [bx, by] = points[i];
    const dx = bx - ax;
    const dy = by - ay;
    const lengthSq = dx * dx + dy * dy;

    // Project p onto the segment, clamped to its ends.
    const t = lengthSq === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lengthSq));
    const cx = ax + t * dx;
    const cy = ay + t * dy;
    const distance = Math.hypot(px - cx, py - cy);

    if (distance < best) best = distance;
  }

  return best;
}

/** Signed distance to a rounded rectangle; negative inside. */
function distanceToRoundedRect(px, py, size, radius) {
  const half = size / 2;
  const qx = Math.abs(px - half) - (half - radius);
  const qy = Math.abs(py - half) - (half - radius);
  const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
  return outside + Math.min(Math.max(qx, qy), 0) - radius;
}

/** Coverage from a distance field: 1 well inside, 0 well outside, soft between. */
function coverage(distance, feather) {
  return Math.max(0, Math.min(1, 0.5 - distance / feather));
}

function wavePoints(size) {
  const points = [];
  const x0 = WAVE.inset * size;
  const x1 = size - WAVE.inset * size;
  const midY = size / 2;
  const steps = Math.max(256, size * 4);

  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    const swing =
      WAVE.amplitude * size * Math.exp(-WAVE.decay * t) * Math.sin(2 * Math.PI * WAVE.cycles * t);
    points.push([x0 + t * (x1 - x0), midY - swing]);
  }

  return points;
}

/** Render one square RGBA buffer. */
function render(size, markColor) {
  const pixels = Buffer.alloc(size * size * 4);
  const points = wavePoints(size);
  const radius = size * 0.22;
  const halfStroke = (WAVE.stroke * size) / 2;
  // Feather across roughly one pixel, so small sizes stay crisp.
  const feather = Math.max(1, size / 128);

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const px = x + 0.5;
      const py = y + 0.5;

      const plate = coverage(distanceToRoundedRect(px, py, size, radius), feather);
      const stroke = coverage(distanceToPolyline(px, py, points) - halfStroke, feather);

      // Mark over plate, plate over nothing.
      const alpha = plate;
      const mix = alpha === 0 ? 0 : Math.min(1, stroke / alpha);

      const offset = (y * size + x) * 4;
      for (let c = 0; c < 3; c += 1) {
        pixels[offset + c] = Math.round(BG[c] * (1 - mix) + markColor[c] * mix);
      }
      pixels[offset + 3] = Math.round(alpha * 255);
    }
  }

  return pixels;
}

/* ------------------------------------------------------------------- PNG */

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(buffer) {
  let c = 0xffffffff;
  for (const byte of buffer) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

function encodePng(size, pixels) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // colour type: RGBA
  // 10..12 are compression, filter and interlace, all zero.

  // Each scanline is prefixed with its filter type; 0 means none.
  const stride = size * 4;
  const raw = Buffer.alloc((stride + 1) * size);
  for (let y = 0; y < size; y += 1) {
    raw[y * (stride + 1)] = 0;
    pixels.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

/* ------------------------------------------------------------------- ICO */

/** An ICO is a directory of images; PNG entries are valid on Windows Vista+. */
function encodeIco(entries) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type 1 = icon
  header.writeUInt16LE(entries.length, 4);

  const directory = Buffer.alloc(16 * entries.length);
  let offset = header.length + directory.length;

  entries.forEach((entry, i) => {
    const at = i * 16;
    // 256 is stored as 0; the field is a single byte.
    directory[at] = entry.size >= 256 ? 0 : entry.size;
    directory[at + 1] = entry.size >= 256 ? 0 : entry.size;
    directory[at + 2] = 0; // palette size
    directory[at + 3] = 0; // reserved
    directory.writeUInt16LE(1, at + 4); // colour planes
    directory.writeUInt16LE(32, at + 6); // bits per pixel
    directory.writeUInt32LE(entry.png.length, at + 8);
    directory.writeUInt32LE(offset, at + 12);
    offset += entry.png.length;
  });

  return Buffer.concat([header, directory, ...entries.map((e) => e.png)]);
}

/* ------------------------------------------------------------------ main */

mkdirSync(OUT_DIR, { recursive: true });

const written = [];

function write(name, buffer) {
  writeFileSync(join(OUT_DIR, name), buffer);
  written.push(`${name}  ${(buffer.length / 1024).toFixed(1)} KB`);
}

write('icon-256.png', encodePng(256, render(256, ACCENT)));
write('icon-gray-256.png', encodePng(256, render(256, ACCENT_GRAY)));
write(
  'icon.ico',
  encodeIco(ICO_SIZES.map((size) => ({ size, png: encodePng(size, render(size, ACCENT)) })))
);

console.log(written.join('\n'));
