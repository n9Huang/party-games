// 能量球特效產生器：集氣 → 飛行物（球＋焰尾）→ 命中（閃光、衝擊環、爆炸、煙），四種屬性共用形狀、只換顏色。
// 輸出（都在 ../ 底下）：
//   charge/r{8,11,16,22,28}/charge_{bright,dark}_gray.png   集氣球（每列一個大小），5 階灰；亮球給火冰電、暗核給幽靈
//   ball/r*/ball_{bright,dark}_gray.png    飛行物（彗星），5 階灰；r 後面的數字是球的半徑
//   launch/r*/launch_gray.png              發射瞬間的衝擊環
//   hit/hit_gray.png         命中，5 階灰，依屬性換色
//   hit/hit_smoke_gray.png   命中的煙，3 階灰，依屬性換成各自的煙色，畫在 hit_gray 底下
//   */*_fire.png、*_ice.png、*_ghost.png、*_elec.png   各屬性上好色的版本，給你看、或匯入 Piskel 修圖
//   */*.json                 格子大小、張數、fps、原點、灰階與顏色對照
//   ../energy_ball_preview.html   預覽頁（圖直接內嵌，雙擊就能開）
// 用法：node gen_energy_ball.js
const fs = require('fs'), path = require('path');
const req = (m) => { try { return require(m); } catch { return require(path.join(__dirname, '../../耿鬼/tools/node_modules', m)); } };
const { PNG } = req('pngjs');

// ---- 參數 ---------------------------------------------------------------
const S = 128, C = S / 2;         // 每格 128×128，命中點在正中央
const K = 1.35;                    // 爆炸整體放大倍率（第一版 96 格時是 1）
const N = 16, FPS = 20;            // 16 格，20 fps ＝ 0.8 秒
const SEED = 7;
const GRAY = [0, 51, 102, 153, 204, 255];                       // 灰階 1~5 階
const RAMPS = {                                                   // 1~5 階，暗 → 亮
  fire:  ['#7a1a12', '#d9361e', '#ff8a1f', '#ffe08a', '#fffbe8'],
  ice:   ['#1f4f8f', '#4a9be0', '#8fd8ff', '#d8f6ff', '#ffffff'],
  ghost: ['#1c0b33', '#4b1f8f', '#8a4fe0', '#c9a2ff', '#f3e8ff'],
  elec:  ['#6b5200', '#d9a400', '#ffd21f', '#fff27a', '#ffffff'],
};
const SMOKE_GRAY = [0, 85, 170, 255];                            // 煙 1~3 階
const SMOKES = {                                                  // 各屬性的煙：火是黑煙、冰是白霧、幽靈是暗紫煙、電是焦灰煙
  fire:  ['#2a1412', '#4a221c', '#6e3626'],
  ice:   ['#6f8fae', '#a9c9e2', '#e3f2fb'],
  ghost: ['#150a24', '#2c1747', '#46286a'],
  elec:  ['#3b3a36', '#5c5a52', '#86826f'],
};

// ---- 亂數與雜訊（固定種子，每次產生結果一樣）-----------------------------
function rng(seed) { return () => { seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const R = rng(SEED);
const G = 64, grid = Float32Array.from({ length: G * G }, () => R());
function vn(x, y) {
  x = ((x % G) + G) % G; y = ((y % G) + G) % G;
  const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0, x1 = (x0 + 1) % G, y1 = (y0 + 1) % G;
  const s = (t) => t * t * (3 - 2 * t), u = s(fx), v = s(fy);
  const a = grid[y0 * G + x0], b = grid[y0 * G + x1], c = grid[y1 * G + x0], d = grid[y1 * G + x1];
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
const fbm = (x, y) => vn(x, y) * 0.6 + vn(x * 2.1 + 17, y * 2.1 + 5) * 0.3 + vn(x * 4.3 + 3, y * 4.3 + 11) * 0.1;
const angN = [...Array(5)].map((_, i) => ({ k: i + 2, a: R() * 0.45 / (i + 1), p: R() * 6.28 }));
const angNoise = (th, t) => angN.reduce((s, o) => s + o.a * Math.sin(o.k * th + o.p + t * 0.7), 0);

// ---- 畫布 ----------------------------------------------------------------
const fx = [...Array(N)].map(() => new Uint8Array(S * S));   // 0 透明，1~5 灰階
const sm = [...Array(N)].map(() => new Uint8Array(S * S));   // 0 透明，1~3 煙
const put = (L, x, y, v) => { x = Math.round(x); y = Math.round(y); if (x < 0 || y < 0 || x >= S || y >= S) return; const i = y * S + x; if (v > L[i]) L[i] = v; };
const each = (fn) => { for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const dx = x + 0.5 - C, dy = y + 0.5 - C; fn(x, y, dx, dy, Math.hypot(dx, dy), Math.atan2(dy, dx)); } };

// 1. 閃光（第 0、1 格）：星芒形，四個長尖角（上下左右）＋四個短尖角（斜向）
const starR = (th, R0) => R0 * (0.32 + 0.68 * Math.pow(Math.abs(Math.cos(2 * th)), 10) + 0.3 * Math.pow(Math.abs(Math.sin(2 * th)), 14));
each((x, y, dx, dy, d, th) => { const r = starR(th, 24 * K); if (d <= r) put(fx[0], x, y, d / r > 0.7 && d > 6 * K ? 4 : 5); });
each((x, y, dx, dy, d, th) => { const r = starR(th + 0.12, 30 * K); if (d <= r) put(fx[1], x, y, d / r > 0.8 ? 3 : d / r > 0.5 && d > 8 * K ? 4 : 5); });

// 2. 衝擊環：[格, 半徑, 粗細, 亮度, 斷裂程度]（半徑會乘 K，並且不是正圓）
const RINGS = [
  [1, 19, 1, 5, 0.1], [2, 26, 2, 5, 0.15], [3, 32, 2, 4, 0.3], [4, 37, 1, 4, 0.42], [5, 41, 1, 3, 0.52], [6, 44, 1, 2, 0.62],
  [3, 24, 1, 4, 0.3], [4, 28, 1, 3, 0.45], [5, 31, 1, 2, 0.6],          // 內圈回音
];
for (const [f, r0, w, lv, brk] of RINGS) each((x, y, dx, dy, d, th) => {
  const r = r0 * K * (1 + angNoise(th, f + 9) * 0.35);
  if (d < r - w || d >= r) return;
  if (brk && vn(th * 6 + 20, r0 * 0.13) < brk) return;
  put(fx[f], x, y, lv);
});

// 3. 爆炸團（第 2~8 格）：中心熱、邊緣暗，後段被雜訊吃掉
const BLOB_R = [0, 0, 15, 21, 25, 27, 28, 28, 27];
const HEAT = [0, 0, 1.0, 0.95, 0.8, 0.62, 0.45, 0.3, 0.18];
for (let f = 2; f <= 8; f++) each((x, y, dx, dy, d, th) => {
  const nx = x / K, ny = y / K;                                  // 雜訊跟著放大，形狀等比例變大
  const rr = BLOB_R[f] * K * (1 + angNoise(th, f)) * (0.85 + 0.3 * fbm(nx * 0.15 + f * 0.3, ny * 0.15));
  const k = d / rr; if (k > 1) return;
  if (f >= 5 && fbm(nx * 0.18 + 40, ny * 0.18 + f * 0.15) < (f - 4) * 0.13 + k * 0.12) return;
  const v = HEAT[f] * (1.15 - k) + (fbm(nx * 0.2 + f, ny * 0.2) - 0.5) * 0.35;
  put(fx[f], x, y, v > 0.8 ? 5 : v > 0.58 ? 4 : v > 0.38 ? 3 : v > 0.2 ? 2 : 1);
});

// 4. 放射裂紋（第 2~5 格）：從中心往外的鋸齒線，後段脫離中心
const RAYS = [...Array(9)].map((_, i) => ({ a: (i / 9) * Math.PI * 2 + (R() - 0.5) * 0.5, len: 0.7 + R() * 0.5, seed: R() * 100 }));
const RAY_START = [0, 0, 6, 10, 18, 26], RAY_END = [0, 0, 22, 32, 38, 41], RAY_LV = [0, 0, 5, 5, 4, 3];
for (let f = 2; f <= 5; f++) for (const ray of RAYS) {
  const end = RAY_END[f] * ray.len * K;
  for (let r = RAY_START[f] * K; r < end; r += 0.5) {
    const off = (vn(ray.seed + r * 0.2, 3) - 0.5) * 2.5;
    put(fx[f], C + Math.cos(ray.a) * r - Math.sin(ray.a) * off, C + Math.sin(ray.a) * r + Math.cos(ray.a) * off, RAY_LV[f]);
  }
}

// 5. 收尾：一大團圓形煙團疊成的雲（參考影片二結尾），煙團之間的縫透出火光，最後碎成月牙形消失
const CLOUD_R = 26 * K;
const CPUFFS = [...Array(16)].map(() => { const a = R() * Math.PI * 2, d = Math.sqrt(R()) * CLOUD_R * 0.75; return { ox: Math.cos(a) * d, oy: Math.sin(a) * d * 0.85, r: (6 + R() * 5) * K, out: 0.8 + R() * 0.8, shrink: 0.7 + R() * 0.5 }; })
  .sort((p, q) => p.oy - q.oy);                                  // 下面的煙團畫在前面
for (let f = 4; f < N; f++) {
  const grow = Math.min(1, 0.55 + (f - 4) * 0.15);              // 第 4~7 格長大
  const br = f >= 10 ? (f - 9) / (N - 9) : 0;                     // 第 10 格以後碎開（0 → 1）
  const lift = (f - 4) * 0.7 * K;                                 // 慢慢往上飄
  const P = CPUFFS.map((p) => ({ x: C + p.ox * (1 + br * p.out * 0.8), y: C + p.oy * (1 + br * p.out * 0.6) - lift, r: p.r * grow * (1 - br * p.shrink * 0.85) })).filter((p) => p.r > 1.2);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    let top = -1, cover = 0;
    for (let k = 0; k < P.length; k++) if (Math.hypot(x + 0.5 - P[k].x, y + 0.5 - P[k].y) <= P[k].r) { top = k; cover++; }
    if (top < 0) continue;
    const p = P[top], dx = x + 0.5 - p.x, dy = y + 0.5 - p.y, d = Math.hypot(dx, dy);
    if (br > 0.3 && Math.hypot(x + 0.5 - (p.x + p.r * 0.7), y + 0.5 - (p.y + p.r * 0.6)) < p.r * (br * 0.75)) continue;   // 碎開後段挖掉右下一角，變細的月牙
    const s = (dx * -0.5 + dy * -0.8) / p.r;                      // 光從左上來
    sm[f][y * S + x] = s > 0.4 ? 3 : s > -0.35 ? 2 : 1;
    if (f >= 5 && f <= 9 && cover >= 2 && d > p.r - (f <= 6 ? 2.2 : 1.3) && dy > -p.r * 0.3) put(fx[f], x, y, f <= 6 ? 4 : f <= 8 ? 3 : 2);   // 縫隙透出的火光
  }
}

// ---- 能量球：分色畫法（參考影片二）＋暗核版（參考影片一，幽靈用）-------------
// style 'bright'：中心白 → 黃 → 橘 → 暗橘外緣，表面有能量紋；'dark'：黑色核心、外緣發亮、內部漩渦紋。
const STYLE = { fire: 'bright', ice: 'bright', ghost: 'dark', elec: 'bright' };
const STYLES = ['bright', 'dark'];
// 球的大小（半徑，原尺寸 px）。一招用哪個大小見 設計.md「能量球特效」。
const SIZES = [8, 11, 16, 22, 28];
const LX = -0.55, LY = -0.6, LZ = 0.58;                           // 光從左上前方來
function drawBall(L, w, cx, cy, r, f, nF, style, mode) {          // mode 'set' 覆蓋、'max' 取亮
  const ph = 2 * Math.PI * f / nF, h = L.length / w;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const dx = x + 0.5 - cx, dy = y + 0.5 - cy, d = Math.hypot(dx, dy); if (d > r) continue;
    let lv;
    if (r < 3) lv = style === 'dark' ? 4 : 5;
    else {
      const rr = d / r, nz = Math.sqrt(Math.max(0, 1 - rr * rr)), diff = Math.max(0, (dx / r) * LX + (dy / r) * LY + nz * LZ), th = Math.atan2(dy, dx);
      const sw = Math.sin(3 * th + 6 * rr - ph) * Math.sin(2 * th - 4 * rr + 2 * ph + 1);   // 能量紋：兩組螺旋交錯，跟著時間轉
      const line = Math.abs(sw) < (r < 6 ? 0.06 : r > 18 ? 0.08 : 0.12) && rr > 0.22;
      if (style === 'bright') {
        lv = rr < 0.5 ? 5 : rr < 0.76 ? 4 : rr < 0.92 ? 3 : 2;
        if (diff > 0.78 && lv < 5) lv++;                              // 左上受光
        if (diff < 0.22 && rr > 0.7) lv = Math.max(2, lv - 1);        // 右下背光
        if (line) lv = Math.max(3, lv - 2);                         // 能量紋（白底上的黃橘線）
      } else {
        const v = 0.06 + Math.pow(rr, 3) * 0.95 + diff * 0.12 + (line ? 0.32 : 0);
        lv = v > 0.85 ? 5 : v > 0.6 ? 4 : v > 0.4 ? 3 : v > 0.22 ? 2 : 1;
        if (Math.hypot(dx + r * 0.38, dy + r * 0.42) < Math.max(1, r * 0.13)) lv = 5;   // 高光
      }
    }
    const i = y * w + x; L[i] = mode === 'max' ? Math.max(L[i], lv) : lv;
  }
}
function drawAura(L, w, cx, cy, r, f, nF, style) {                // 球外圍一圈火舌，只畫在空白處
  if (r < 4) return;
  const ph = 2 * Math.PI * f / nF, h = L.length / w, aw = Math.max(2, r * 0.35);
  const [lin, lout] = style === 'dark' ? [4, 3] : [3, 2];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const dx = x + 0.5 - cx, dy = y + 0.5 - cy, d = Math.hypot(dx, dy), i = y * w + x;
    if (d <= r || d > r + aw || L[i]) continue;
    const th = Math.atan2(dy, dx), tongue = 0.5 + 0.5 * Math.sin(7 * th + 2 * ph + Math.sin(3 * th - ph) * 1.5);
    const ext = aw * (0.25 + 0.75 * tongue);
    if (d - r <= ext) L[i] = d - r < ext * 0.5 ? lin : lout;
  }
}

// 集氣球：由小長大（12 列，最後一列就是 R），每列 8 格能量紋轉一圈
const CCOLS = 8, CFPS = 12;
function makeCharge(R, st) {
  const cell = 2 * Math.ceil(R * 1.4 + 3), c = cell / 2, radii = [...Array(12)].map((_, i) => Math.round(2 + (R - 2) * i / 11)), frames = [];
  for (const r of radii) for (let f = 0; f < CCOLS; f++) { const L = new Uint8Array(cell * cell); drawBall(L, cell, c, c, r, f, CCOLS, st, 'set'); drawAura(L, cell, c, c, r, f, CCOLS, st); frames.push(L); }
  return { frames, W: cell, H: cell, X: c, Y: c, radii };
}

// 飛行物：彗星（球＋分層火焰＋鏤空＋尾端脫落的小火捲），往右飛
const BN = 8, BFPS = 15;
const SN = 6;                                                     // 出手的幾格：焰尾由短變長（第二列），長到全長後接第一列的循環
const TW = [...Array(4)].map((_, i) => ({ k: 4 + i * 3.1, m: i + 1, a: 0.5 / (i + 1), p: R() * 6.28 }));
const wave = (u, f, o) => TW.reduce((s, w) => s + w.a * Math.sin(w.k * u - 2 * Math.PI * w.m * f / BN + w.p + o), 0);   // 時間方向整數圈，首尾接得起來
const CURLS = [...Array(6)].map(() => ({ q: R(), y: (R() - 0.5) * 14, s: 1.5 + R() * 1.5 }));
function makeComet(R, st) {
  const k = R / 12, TAIL = Math.round(82 * k), W = Math.round(TAIL + R * 1.8 + 4), X = W - Math.round(R * 1.8), H = 2 * Math.round(R * 1.85), Y = H / 2, frames = [];
  // 第一列：BN 格循環（焰尾全長）；第二列：SN 格出手，焰尾長度是全長的 1/7、2/7 … 6/7
  const jobs = [...Array(BN)].map((_, f) => ({ f, q: 1 })).concat([...Array(SN)].map((_, i) => ({ f: i % BN, q: (i + 1) / (SN + 1) })));
  for (const { f, q } of jobs) {
    const L = new Uint8Array(W * H), TL = TAIL * q;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const dx = x + 0.5 - X, dy = y + 0.5 - Y; if (dx > 2) continue;
      const u = Math.max(0, -dx) / TL; if (u > 1) continue;
      const cy = wave(u * 3, f, 0) * u * 6 * k;                        // 越後面擺越大
      const hw = (R + 2 * k) * Math.pow(1 - u, 0.6) * (1 + 0.25 * wave(u * 6, f, 2));
      const a = Math.abs(dy - cy) / hw; if (a > 1) continue;
      const hole = Math.sin(u * 22 - 4 * Math.PI * f / BN + 1) * Math.sin(dy / (R * 0.45) + u * 6 + Math.sin(u * 9) * 0.8);
      if (u > 0.28 && u < 0.92 && hole > 0.6 && a > 0.2) continue;   // 鏤空：一格一格往後流的橢圓洞
      const v = (1 - u) * 1.1 - a * 0.6 + 0.2 * wave(u * 9 + a * 2, f, 4);
      L[y * W + x] = v > 0.8 ? 5 : v > 0.6 ? 4 : v > 0.42 ? 3 : v > 0.25 ? 2 : 1;
    }
    if (q > 0.6) for (const c of CURLS) {                              // 尾端脫落的小火捲（月牙形），往後飄、先變大再變小（焰尾夠長才有）
      const qq = (c.q + f / BN) % 1, cxp = X - TL * (0.8 + 0.35 * qq), cyp = Y + (c.y + wave(qq * 2, f, 9) * 3) * k, rad = (c.s * Math.sin(Math.PI * qq) + 0.6) * k;
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const d1 = Math.hypot(x + 0.5 - cxp, y + 0.5 - cyp), d2 = Math.hypot(x + 0.5 - cxp - rad * 0.6, y + 0.5 - cyp + rad * 0.3);
        if (d1 <= rad && d2 > rad * 0.8) L[y * W + x] = Math.max(L[y * W + x], qq < 0.5 ? 3 : 2);
      }
    }
    drawBall(L, W, X, Y, R, f, BN, st, st === 'dark' ? 'set' : 'max');   // 亮球用取亮，球後面不會有暗邊
    drawAura(L, W, X, Y, R, f, BN, st);
    frames.push(L);
  }
  return { frames, W, H, X, Y, extra: { loopFrames: BN, startupFrames: SN, tail: TAIL } };
}

// 發射瞬間：球後面一圈直立的衝擊環（側看的圓環）
const LN = 6, LFPS = 20;
function makeLaunch(R) {
  const k = R / 12, W = 2 * Math.ceil(16 * k), H = 2 * Math.ceil(30 * k) + 4, X = W / 2, Y = H / 2;
  const frames = [...Array(LN)].map((_, f) => {
    const L = new Uint8Array(W * H), rx = (2 + f * 1.3) * k, ry = (13 + f * 4.2) * k, th = (f < 2 ? 2.2 : 1.2) * Math.max(1, k * 0.8);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const dx = (x + 0.5 - X) / rx, dy = (y + 0.5 - Y) / ry, e = Math.hypot(dx, dy);
      if (e > 1) continue;
      if (f >= 3 && vn(Math.atan2(dy, dx) * 5 + 30, f) < (f - 2) * 0.22) continue;   // 後段斷開
      if ((1 - e) * Math.min(rx, ry) < th) L[y * W + x] = f < 2 ? 5 : 4;
    }
    return L;
  });
  return { frames, W, H, X, Y };
}

// ---- 輸出 ----------------------------------------------------------------
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
// frames：每格一個 Uint8Array；cols 一列幾格；colorOf(格子值, 第幾格, 第幾個像素) 回傳 [r,g,b] 或 null
function sheet(frames, w, h, cols, colorOf) {
  const rows = Math.ceil(frames.length / cols), png = new PNG({ width: w * cols, height: h * rows });
  frames.forEach((L, f) => { const ox = (f % cols) * w, oy = ((f / cols) | 0) * h; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const c = colorOf(L[y * w + x], f, y * w + x); if (!c) continue;
    const o = ((oy + y) * png.width + ox + x) * 4; png.data[o] = c[0]; png.data[o + 1] = c[1]; png.data[o + 2] = c[2]; png.data[o + 3] = 255;
  } });
  return PNG.sync.write(png);
}
const gray = (a) => a && [GRAY[a], GRAY[a], GRAY[a]];
const ELS = Object.keys(RAMPS);
const mkdir = (d) => { fs.mkdirSync(d, { recursive: true }); return d; };
// 每個大小一個資料夾（例如 ball/r16/）：亮球、暗核各一張灰階，加四種屬性上好色的版本
function writeSized(name, make, cols, meta) {
  const base = path.join(__dirname, '..', name), out = {};
  for (const f of fs.existsSync(base) ? fs.readdirSync(base) : []) { const p = path.join(base, f); if (fs.statSync(p).isFile()) fs.unlinkSync(p); }   // 舊版平放的檔案
  for (const R of SIZES) {
    const dir = mkdir(path.join(base, 'r' + R)), by = {}, o = {};
    for (const st of meta.styled ? STYLES : ['gray']) by[st] = make(R, st);
    const any = Object.values(by)[0], c = cols || any.frames.length;
    for (const st of Object.keys(by)) { const b = sheet(by[st].frames, any.W, any.H, c, gray); fs.writeFileSync(path.join(dir, meta.styled ? `${name}_${st}_gray.png` : `${name}_gray.png`), b); o[st] = b.toString('base64'); }
    for (const el of ELS) fs.writeFileSync(path.join(dir, `${name}_${el}.png`), sheet(by[meta.styled ? STYLE[el] : 'gray'].frames, any.W, any.H, c, (a) => a && hex(RAMPS[el][a - 1])));
    fs.writeFileSync(path.join(dir, name + '.json'), JSON.stringify({ 說明: meta.note, radius: R, ...(any.extra || {}), frameWidth: any.W, frameHeight: any.H, columns: c, frames: any.frames.length, fps: meta.fps, origin: [any.X, any.Y], ...(any.radii ? { radii: any.radii } : {}), ...(meta.styled ? { style: STYLE } : {}), gray: GRAY.slice(1), ramps: RAMPS }, null, 2));
    out[R] = { ...o, ...(any.extra || {}), W: any.W, H: any.H, COLS: c, N: any.frames.length, FPS: meta.fps, X: any.X, Y: any.Y, R, radii: any.radii };
  }
  return out;
}
function writeSet(name, frames, w, h, meta, smokeFrames) {
  const dir = mkdir(path.join(__dirname, '..', name)), cols = frames.length;
  const outGray = sheet(frames, w, h, cols, gray);
  fs.writeFileSync(path.join(dir, name + '_gray.png'), outGray);
  let outSmoke = null;
  if (smokeFrames) { outSmoke = sheet(smokeFrames, w, h, cols, (b) => b && [SMOKE_GRAY[b], SMOKE_GRAY[b], SMOKE_GRAY[b]]); fs.writeFileSync(path.join(dir, name + '_smoke_gray.png'), outSmoke); }
  for (const el of ELS) fs.writeFileSync(path.join(dir, `${name}_${el}.png`), sheet(frames, w, h, cols, (a, f, i) => (a ? hex(RAMPS[el][a - 1]) : smokeFrames && smokeFrames[f][i] ? hex(SMOKES[el][smokeFrames[f][i] - 1]) : null)));
  fs.writeFileSync(path.join(dir, name + '.json'), JSON.stringify({ ...meta, frameWidth: w, frameHeight: h, frames: frames.length, gray: GRAY.slice(1), ramps: RAMPS, ...(smokeFrames ? { smokeGray: SMOKE_GRAY.slice(1), smokes: SMOKES } : {}) }, null, 2));
  return { gray: outGray.toString('base64'), smoke: outSmoke && outSmoke.toString('base64'), W: w, H: h, N: frames.length, FPS: meta.fps, X: meta.origin[0], Y: meta.origin[1] };
}
const charge = writeSized('charge', makeCharge, CCOLS, { styled: true, fps: CFPS, note: '集氣球。每一列是一個大小（radii，最後一列＝radius），每列 8 格能量紋轉一圈（循環）。集氣時依進度選列、依時間選格。origin 是球心。' });
const ball = writeSized('ball', makeComet, BN, { styled: true, fps: BFPS, note: '飛行物（彗星），往右飛。第一列 loopFrames 格是循環（焰尾全長 tail px）；第二列 startupFrames 格是出手：焰尾長度 = tail × (第幾格+1)/(startupFrames+1)，依「已飛行距離」選最接近、不超過的那格，飛超過 tail 後改播第一列。origin 是球心，碰撞判定用球心與 radius。' });
const launchOut = writeSized('launch', (R) => makeLaunch(R), 0, { styled: false, fps: LFPS, note: '發射瞬間的衝擊環，放在球後面（球心往左 radius+4），播一次。' });
const hit = writeSet('hit', fx, S, S, { 說明: '命中。hit_gray 依屬性換色，hit_smoke_gray 換成該屬性的煙色、畫在底下。origin 是命中點。', fps: FPS, origin: [C, C] }, sm);

// 預覽頁：耿鬼精靈圖（施放者＋受擊者）與上面三組圖轉 base64 填進模板
let gengar = null;
const gDir = path.join(__dirname, '../../耿鬼');
if (fs.existsSync(path.join(gDir, 'gengar3_sheet.png'))) {
  const j = JSON.parse(fs.readFileSync(path.join(gDir, 'gengar3_sheet.json'), 'utf8')), keys = Object.keys(j.frames);
  const tag = (n) => { const t = j.meta.frameTags.find((x) => x.name === n); return keys.slice(t.from, t.to + 1).map((k) => j.frames[k].frame); };
  gengar = { png: fs.readFileSync(path.join(gDir, 'gengar3_sheet.png')).toString('base64'), idle: tag('idle'), shadow_ball: tag('shadow_ball') };
}
const data = { charge, ball, launch: launchOut, hit, gengar, STYLE, SIZES, GRAY: GRAY.slice(1), SMOKE_GRAY: SMOKE_GRAY.slice(1), RAMPS, SMOKES };
const tpl = fs.readFileSync(path.join(__dirname, 'energy_ball_template.html'), 'utf8');
fs.writeFileSync(path.join(__dirname, '../energy_ball_preview.html'), tpl.replace('/*DATA*/null', JSON.stringify(data)));
console.log('ok: sizes', SIZES.join(','), '/ hit', N, 'frames');
