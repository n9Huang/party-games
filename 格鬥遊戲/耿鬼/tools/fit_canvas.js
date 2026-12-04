// Re-pack a Rigby sprite sheet into fixed-size frames (e.g. 128x128) placed exactly where the
// PSD has the character, snapping pixels to crisp pixel art (alpha 0/255, PSD palette colors).
// Usage: node fit_canvas.js <psd> <raw.png> <raw.json> <out.png> <out.json> [threshold]
const fs = require('fs');
const path = require('path');
const { PNG } = require('pngjs');
const { readPsd, initializeCanvas } = require('ag-psd');
initializeCanvas(() => { throw new Error('no canvas'); }, (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }));

const [, , psdFile, rawPng, rawJson, outPng, outJson, thrArg] = process.argv;
const THR = Number(thrArg || 128);

const psd = readPsd(fs.readFileSync(psdFile), { useImageData: true });
const CW = psd.width, CH = psd.height;

// palette + visible-layer bbox from the PSD
const pal = new Map();
let px0 = CW, py0 = CH;
(function walk(ls) {
  for (const l of ls || []) {
    if (l.imageData) {
      const d = l.imageData.data, w = l.imageData.width;
      for (let i = 0; i < d.length; i += 4) if (d[i + 3] === 255) {
        pal.set((d[i] << 16) | (d[i + 1] << 8) | d[i + 2], [d[i], d[i + 1], d[i + 2]]);
        if (!l.hidden) { const k = i / 4; px0 = Math.min(px0, l.left + (k % w)); py0 = Math.min(py0, l.top + ((k / w) | 0)); }
      }
    }
    walk(l.children);
  }
})(psd.children);
const colors = [...pal.values()];
const cache = new Map();
function snap(r, g, b) {
  const key = (r << 16) | (g << 8) | b;
  let c = cache.get(key);
  if (!c) {
    let best = Infinity;
    for (const p of colors) { const e = 2 * (p[0] - r) ** 2 + 4 * (p[1] - g) ** 2 + 3 * (p[2] - b) ** 2; if (e < best) { best = e; c = p; } }
    cache.set(key, c);
  }
  return c;
}

const raw = PNG.sync.read(fs.readFileSync(rawPng));
const j = JSON.parse(fs.readFileSync(rawJson, 'utf8'));
const names = Object.keys(j.frames);
const f0 = j.frames[names[0]];

// The first frame is the setup pose (time 0 of the first animation); align its bbox with the PSD's.
// Use the setup pose's own frame: find its opaque bbox.
let a0 = 1e9, b0 = 1e9;
{
  const r = f0.frame;
  for (let y = 0; y < r.h; y++) for (let x = 0; x < r.w; x++) if (raw.data[((r.y + y) * raw.width + r.x + x) * 4 + 3] >= THR) { a0 = Math.min(a0, x); b0 = Math.min(b0, y); }
}
// skeleton origin inside a raw frame, and where it lands on the PSD canvas
const ox = f0.pivot.x * f0.sourceSize.w, oy = f0.pivot.y * f0.sourceSize.h;
const cx = Math.round(ox + (px0 - a0)), cy = Math.round(oy + (py0 - b0));

const cols = Math.ceil(Math.sqrt(names.length));
const rows = Math.ceil(names.length / cols);
const out = new PNG({ width: cols * CW, height: rows * CH });
const frames = {};
let clipped = 0;
names.forEach((n, k) => {
  const f = j.frames[n], r = f.frame;
  const fox = f.pivot.x * f.sourceSize.w, foy = f.pivot.y * f.sourceSize.h;
  const dx = Math.round(cx - fox) + (f.spriteSourceSize ? f.spriteSourceSize.x : 0);
  const dy = Math.round(cy - foy) + (f.spriteSourceSize ? f.spriteSourceSize.y : 0);
  const gx = (k % cols) * CW, gy = ((k / cols) | 0) * CH;
  for (let y = 0; y < r.h; y++) for (let x = 0; x < r.w; x++) {
    const s = ((r.y + y) * raw.width + r.x + x) * 4;
    if (raw.data[s + 3] < THR) continue;
    const tx = x + dx, ty = y + dy;
    if (tx < 0 || ty < 0 || tx >= CW || ty >= CH) { clipped++; continue; }
    const c = snap(raw.data[s], raw.data[s + 1], raw.data[s + 2]);
    const d = ((gy + ty) * out.width + gx + tx) * 4;
    out.data[d] = c[0]; out.data[d + 1] = c[1]; out.data[d + 2] = c[2]; out.data[d + 3] = 255;
  }
  frames[n] = {
    frame: { x: gx, y: gy, w: CW, h: CH }, rotated: false, trimmed: false,
    spriteSourceSize: { x: 0, y: 0, w: CW, h: CH }, sourceSize: { w: CW, h: CH },
    pivot: { x: +(cx / CW).toFixed(4), y: +(cy / CH).toFixed(4) }, duration: f.duration,
  };
});
fs.writeFileSync(outPng, PNG.sync.write(out));
const meta = { ...j.meta, image: path.basename(outPng), size: { w: out.width, h: out.height } };
fs.writeFileSync(outJson, JSON.stringify({ frames, meta }, null, 2));
console.log(`canvas ${CW}x${CH}, origin at (${cx},${cy}), frames ${names.length}, clipped pixels ${clipped}`);
