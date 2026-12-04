// Build a layered PSD from Piskel part PNGs (each the full 128x128 canvas, part already in place).
// Layer order and hidden variants come from parts_order.json.
// Usage: node parts_to_psd.js <partsDir> <order.json> <out.psd> <preview.png>
// Needs ag-psd and pngjs (npm install ag-psd pngjs in any folder on NODE_PATH).
const fs = require('fs');
const path = require('path');
const { PNG } = require('pngjs');
const { writePsdBuffer } = require('ag-psd');

const [, , partsDir, orderFile, outPsd, outPreview] = process.argv;
const order = JSON.parse(fs.readFileSync(orderFile, 'utf8'));
let W = 0, H = 0;
const layers = [];
for (const { name, hidden } of order.layers) {
  const file = path.join(partsDir, name + '.png');
  if (!fs.existsSync(file)) throw new Error('missing part: ' + file);
  const p = PNG.sync.read(fs.readFileSync(file));
  W = W || p.width; H = H || p.height;
  if (p.width !== W || p.height !== H) throw new Error(`${name}: ${p.width}x${p.height}, expected ${W}x${H}`);
  let x0 = W, y0 = H, x1 = -1, y1 = -1, semi = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const a = p.data[(y * W + x) * 4 + 3];
    if (!a) continue;
    if (a !== 255) semi++;
    x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
  }
  if (x1 < 0) throw new Error(name + ' is empty');
  if (semi) console.warn(`warning: ${name} has ${semi} semi-transparent pixels`);
  const w = x1 - x0 + 1, h = y1 - y0 + 1, d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) p.data.copy(Buffer.from(d.buffer), y * w * 4, ((y + y0) * W + x0) * 4, ((y + y0) * W + x0 + w) * 4);
  layers.push({ name, hidden: !!hidden, left: x0, top: y0, w, h, d, bottom: y1 });
}
const comp = new Uint8ClampedArray(W * H * 4);
for (const l of layers) if (!l.hidden) for (let y = 0; y < l.h; y++) for (let x = 0; x < l.w; x++) {
  const s = (y * l.w + x) * 4; if (l.d[s + 3] < 128) continue;
  const t = ((y + l.top) * W + x + l.left) * 4; comp.set(l.d.subarray(s, s + 4), t);
}
fs.writeFileSync(outPsd, writePsdBuffer({
  width: W, height: H, imageData: { width: W, height: H, data: comp },
  children: layers.map((l) => ({ name: l.name, hidden: l.hidden, left: l.left, top: l.top, imageData: { width: l.w, height: l.h, data: l.d } })),
}, { generateThumbnail: false }));
const pv = new PNG({ width: W, height: H }); Buffer.from(comp.buffer).copy(pv.data);
fs.writeFileSync(outPreview, PNG.sync.write(pv));
for (const l of layers) console.log(`${l.name.padEnd(12)} ${l.hidden ? 'hidden ' : '       '} x ${l.left}-${l.left + l.w - 1}  y ${l.top}-${l.bottom}`);
