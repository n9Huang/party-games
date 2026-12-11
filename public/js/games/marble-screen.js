// 冰上滾球：大螢幕（iPad）畫面。由 screen.js 在遊戲開始時才載入，登記到 PG.games["marble:screen"]。
// 大螢幕是「物理主機」：彈珠物理、道具、金幣都在這裡跑；手機的瞄準、轉向經伺服器即時轉送（onStream），
// 所有彈珠停下後把位置和金幣數回報伺服器（cmd game result），分數由伺服器算（server/games/marble.js）。
// 物理照原型（https://claude.ai/artifact/NhG6PNjUTmpT11SzFEJMLA）與 冰上滾球/冰上滾球-規則與數值.md。
// 上半部 MarblePhysics 是純函式（不碰畫面），test/marble.test.js 直接 require 這個檔案來測。
const MarblePhysics = (function () {
  // ---------- 數值（單位：場地半徑、秒；規格第 8 節） ----------
  const C = {
    ballE: 1.25, // 球和球的反彈係數（>1 像彈珠台的彈簧柱）
    kick: 0.08, // 每次碰撞至少用這個速度彈開
    wallE: 0.92, // 撞牆反彈係數
    slide: 50, // 滿力、沒碰撞時能滑多久（秒）
    vmax: 0.5, // 最高初速（場地半徑／秒）
    drag: 0.03, // 減速 = drag × 速度 + 固定值（固定值由 slide 換算）
    capV: 1.5, // 碰撞後速度上限＝最高初速 × 1.5
    steerA: 0.2, // 轉向力（旋轉中減半，每秒最多轉 2 弧度）
    cap: 60, // 超過 60 秒冰面快速變慢
    stopV: 0.006, // 低於這個速度就停
    itemR: 0.032, // 道具半徑
    itemMax: 10, // 道具上限（不含金幣）
    refill: 5, // 每 5 秒補 1 個
    centerFree: 0.22, // 中心這個範圍內不出現道具
    boostCap: 1.4, // 加速：速度上限＝最高初速 × 1.4
    boostAcc: 0.15, // 加速：每秒加多少速度
    waveMax: 0.45, // 衝擊波擴散到多大
    waveTime: 0.4, // 幾秒擴散完
    spinHit: 1.3, // 旋轉：撞到別人，對方 +30%
    aimMax: Math.PI / 4, // 瞄準最多偏 45°
  };
  const RINGS = [[0.06, 50], [0.15, 35], [0.28, 25], [0.45, 15], [0.65, 5]];
  const TYPES = ["boost", "wave", "ghost", "spin", "shield", "swap"];
  const DUR = { boost: 2, ghost: 3, spin: 5, shield: 2.5 };
  const FX = ["boost", "ghost", "spin", "shield", "flash"];

  const dist = (b) => Math.hypot(b.x, b.y);
  const wrapA = (a) => Math.atan2(Math.sin(a), Math.cos(a));
  const ballRadius = (n) => (n <= 8 ? 0.05 : n <= 12 ? 0.043 : 0.035);
  const coinCountFor = (n) => Math.max(1, Math.floor(n / 4));
  function ringPts(d) {
    for (const [r, p] of RINGS) if (d <= r) return p;
    return 0;
  }
  const roundPts = (b) => Math.min(50, ringPts(dist(b)) + (b.coins || 0) * 10);
  // 固定減速：讓滿力發射、沒碰撞時剛好滑 slide 秒（dv/dt = −(drag·v + fc) 的解）
  const frictionConst = () => (C.vmax * C.drag) / (Math.exp(C.drag * C.slide) - 1);

  // 建立一局：seats＝邊框上的順序（伺服器每局重新隨機）
  function createWorld(seats, opts) {
    const o = opts || {};
    const n = seats.length;
    const r = ballRadius(n);
    const w = { n, rnd: o.rnd || Math.random, t: 0, refillT: 0, rolling: false, balls: [], items: [], waves: [], events: [] };
    w.balls = seats.map((s, k) => {
      const ang = (k / n) * Math.PI * 2 - Math.PI / 2;
      const d = 0.94 - r;
      return { id: s.id, seat: k, r, x: Math.cos(ang) * d, y: Math.sin(ang) * d, vx: 0, vy: 0, coins: 0, steer: 0,
        fx: { boost: 0, ghost: 0, spin: 0, shield: 0, flash: 0 }, trail: [] };
    });
    const items = o.items == null ? Math.min(n, C.itemMax) : o.items;
    for (let i = 0; i < items; i++) spawnItem(w);
    const coins = o.coins == null ? coinCountFor(n) : o.coins;
    for (let i = 0; i < coins; i++) spawnItem(w, "coin");
    return w;
  }

  // 放一個道具：不在中心、不壓到彈珠和別的道具
  function spawnItem(w, type) {
    for (let k = 0; k < 40; k++) {
      const a = w.rnd() * Math.PI * 2;
      const d = C.centerFree + 0.02 + w.rnd() * (0.86 - C.centerFree);
      const x = Math.cos(a) * d, y = Math.sin(a) * d;
      if (w.balls.some((b) => Math.hypot(b.x - x, b.y - y) < b.r + 0.08)) continue;
      if (w.items.some((i) => Math.hypot(i.x - x, i.y - y) < 0.1)) continue;
      const it = { x, y, type: type || TYPES[Math.floor(w.rnd() * TYPES.length)] };
      w.items.push(it);
      return it;
    }
    return null;
  }

  // 瞄準方向：預設對準中心，a 往右偏為正（弧度，最多 ±45°）
  const aimAngle = (b, a) => Math.atan2(-b.y, -b.x) + Math.max(-C.aimMax, Math.min(C.aimMax, a || 0));

  // 全部一起發射：shots[id] = { a, power }
  function launch(w, shots) {
    for (const b of w.balls) {
      const s = shots[b.id] || { a: 0, power: 0.2 };
      const ang = aimAngle(b, s.a);
      const v = Math.max(0, Math.min(1, s.power)) * C.vmax;
      b.vx = Math.cos(ang) * v;
      b.vy = Math.sin(ang) * v;
    }
    w.rolling = true;
    w.t = 0;
    w.refillT = 0;
  }

  const byDist = (w) => [...w.balls].sort((p, q) => dist(p) - dist(q));
  const leader = (w) => byDist(w)[0] || null;

  function applyItem(w, b, it) {
    w.events.push({ type: "item", id: b.id, item: it.type });
    if (it.type === "coin") return void b.coins++;
    if (it.type === "wave") {
      w.waves.push({ x: b.x, y: b.y, owner: b.id, rad: b.r, hit: new Set() });
      return;
    }
    if (it.type === "swap") {
      // 跟即時排名前一名（離中心比自己近一名）交換位置，速度和方向各自保留；自己已經第一名就沒效果（12-11 定案）
      const ord = byDist(w);
      const i = ord.indexOf(b);
      if (i <= 0) return void w.events.push({ type: "swapNone", id: b.id });
      const o = ord[i - 1];
      [b.x, o.x] = [o.x, b.x];
      [b.y, o.y] = [o.y, b.y];
      b.trail = [];
      o.trail = [];
      b.fx.flash = o.fx.flash = 0.7;
      w.events.push({ type: "swap", id: b.id, with: o.id });
      return;
    }
    b.fx[it.type] = DUR[it.type];
  }

  // 前進一步。steerOf(id) → −1（往左）～ 1（往右），以球自己的行進方向為準
  function step(w, dt, steerOf) {
    if (!w.rolling) return;
    w.t += dt;
    const fc = frictionConst();
    const slowMul = w.t > C.cap ? 1 + (w.t - C.cap) * 3 : 1; // 60 秒後冰面變慢
    for (const b of w.balls) {
      for (const k of FX) if (b.fx[k] > 0) b.fx[k] = Math.max(0, b.fx[k] - dt);
      const s = Math.hypot(b.vx, b.vy);
      if (s > 1e-6) {
        b.steer = steerOf ? Math.max(-1, Math.min(1, steerOf(b.id) || 0)) : 0;
        const turn = Math.max(-2, Math.min(2, (b.steer * C.steerA * (b.fx.spin > 0 ? 0.5 : 1)) / s)) * dt;
        const c = Math.cos(turn), sn = Math.sin(turn);
        [b.vx, b.vy] = [b.vx * c - b.vy * sn, b.vx * sn + b.vy * c];
        let ns = b.fx.boost > 0 ? Math.min(C.vmax * C.boostCap, s + C.boostAcc * dt) : s - (C.drag * s + fc) * slowMul * dt;
        if (ns < C.stopV && b.fx.boost <= 0) ns = 0;
        b.vx *= ns / s;
        b.vy *= ns / s;
      } else {
        b.vx = 0;
        b.vy = 0;
      }
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      // 圓形邊框：反彈、稍微減速
      const d = dist(b);
      if (d > 1 - b.r) {
        const nx = b.x / d, ny = b.y / d, vn = b.vx * nx + b.vy * ny;
        if (vn > 0) {
          b.vx -= (1 + C.wallE) * vn * nx;
          b.vy -= (1 + C.wallE) * vn * ny;
          if (vn > 0.05) w.events.push({ type: "wall", id: b.id, v: vn });
        }
        b.x = nx * (1 - b.r);
        b.y = ny * (1 - b.r);
      }
    }
    // 球和球
    const bs = w.balls;
    for (let i = 0; i < bs.length; i++) {
      for (let j = i + 1; j < bs.length; j++) {
        const a = bs[i], b = bs[j];
        if (a.fx.ghost > 0 || b.fx.ghost > 0) continue; // 穿透中
        const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy), m = a.r + b.r;
        if (d >= m || d < 1e-9) continue;
        const nx = dx / d, ny = dy / d;
        // 護盾＝鋼體：自己不受影響（兩顆護盾互撞照一般碰撞）
        let ia = a.fx.shield > 0 ? 0 : 1, ib = b.fx.shield > 0 ? 0 : 1;
        if (!ia && !ib) ia = ib = 1;
        const rel = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
        if (rel < 0) {
          const J = (Math.max(-C.ballE * rel, C.kick) - rel) / (ia + ib);
          const ka = b.fx.spin > 0 ? C.spinHit : 1, kb = a.fx.spin > 0 ? C.spinHit : 1;
          a.vx -= J * nx * ia * ka;
          a.vy -= J * ny * ia * ka;
          b.vx += J * nx * ib * kb;
          b.vy += J * ny * ib * kb;
          for (const q of [a, b]) {
            const v = Math.hypot(q.vx, q.vy), mx = C.vmax * C.capV;
            if (v > mx) {
              q.vx *= mx / v;
              q.vy *= mx / v;
            }
          }
          w.events.push({ type: "hit", a: a.id, b: b.id, v: -rel });
        }
        // 重疊時慢慢推開（穿透結束時還重疊，也是靠這個幾格畫面推開，不會瞬間彈飛）
        const corr = Math.min(m - d, 0.004) / (ia + ib);
        a.x -= nx * corr * ia;
        a.y -= ny * corr * ia;
        b.x += nx * corr * ib;
        b.y += ny * corr * ib;
      }
    }
    // 衝擊波：0.4 秒擴散到 45%，碰到的球往外推（越靠近中心越大力），每顆只推一次；自己、護盾、穿透中不受影響
    const speed = (C.waveMax / C.waveTime);
    for (const wv of w.waves) {
      wv.rad += speed * dt;
      for (const b of bs) {
        if (b.id === wv.owner || wv.hit.has(b.id) || b.fx.shield > 0 || b.fx.ghost > 0) continue;
        const dx = b.x - wv.x, dy = b.y - wv.y, d = Math.hypot(dx, dy) || 1e-6;
        if (d <= wv.rad + b.r) {
          const k = C.vmax * (0.35 + 0.5 * Math.max(0, 1 - d / C.waveMax));
          b.vx += (dx / d) * k;
          b.vy += (dy / d) * k;
          wv.hit.add(b.id);
        }
      }
    }
    w.waves = w.waves.filter((wv) => wv.rad < C.waveMax);
    // 吃道具：只有移動中的彈珠
    for (const b of bs) {
      if (Math.hypot(b.vx, b.vy) < C.stopV) continue;
      w.items = w.items.filter((it) => {
        if (Math.hypot(it.x - b.x, it.y - b.y) < b.r + C.itemR) {
          applyItem(w, b, it);
          return false;
        }
        return true;
      });
    }
    // 補道具：每 5 秒 1 個，補到人數的 1.5 倍（最多 10 個，不含金幣）
    w.refillT += dt;
    if (w.refillT >= C.refill) {
      w.refillT = 0;
      const cnt = w.items.filter((i) => i.type !== "coin").length;
      if (cnt < Math.min(Math.ceil(w.n * 1.5), C.itemMax)) spawnItem(w);
    }
  }

  const isDone = (w) => w.rolling && w.t > 0.5 && !w.waves.length && w.balls.every((b) => b.vx === 0 && b.vy === 0);

  return { C, RINGS, TYPES, DUR, dist, wrapA, ballRadius, coinCountFor, ringPts, roundPts, frictionConst, createWorld, spawnItem, aimAngle, launch, step, isDone, leader, byDist };
})();

if (typeof module === "object" && module.exports) module.exports = MarblePhysics;

// =====================================================================
// 以下是畫面（只在瀏覽器跑）
// =====================================================================
if (typeof window !== "undefined" && window.PG) (function () {
  const { esc, t } = PG;
  const P = MarblePhysics;
  const DT = 1 / 120; // 物理每秒 120 次
  const STALE_MS = 400; // 轉向資料多久沒更新就當作 0
  const ITEM = { boost: ["#ff8a00", "»"], wave: ["#7b5cff", "◎"], ghost: ["#7f949e", "◌"], spin: ["#00a88f", "↻"], shield: ["#1f6fd1", "◆"], swap: ["#d62839", "⇄"], coin: ["#e0a800", "10"] };
  const HOWTO_KEYS = ["marble.howto.1", "marble.howto.2", "marble.howto.3", "marble.howto.4"];
  const ITEM_KEYS = ["boost", "wave", "ghost", "spin", "shield", "swap", "coin"];
  const ITEM_NAME = { boost: "marble.item.boost", wave: "marble.item.wave", ghost: "marble.item.ghost", spin: "marble.item.spin", shield: "marble.item.shield", swap: "marble.item.swap", coin: "marble.item.coin" };
  const ITEM_LOG = { boost: "marble.log.boost", wave: "marble.log.wave", ghost: "marble.log.ghost", spin: "marble.log.spin", shield: "marble.log.shield", coin: "marble.log.coin" };
  const pName = (p) => (p && p.left ? t("common.leftPlayer") : (p && p.name) || "");
  const color = (k, n) => `hsl(${(k * 360) / Math.max(1, n) + 200} 75% 55%)`;
  const colorA = (k, n, a) => `hsl(${(k * 360) / Math.max(1, n) + 200} 75% 55% / ${a})`;

  let ctxRef = null;
  let G = null;
  let W = null; // 這一局的物理世界
  let info = new Map(); // pid -> { avatar, name, seat, locked }
  const aimSeen = new Set(); // 看過瞄準的局：沒看過就進滑行＝大螢幕中途重整 → 請伺服器重來
  const redoSent = new Set();
  const aims = new Map(); // pid -> 瞄準角度（手機即時送）
  const steers = new Map(); // pid -> { s, at }
  let reported = false;
  let cv = null, g2 = null, S = 1, CX = 0, CY = 0, DPR = 1, sprites = {}, ro = null;
  let raf = 0, last = 0, trailT = 0, hudT = 0, clock = 0, hitSfxAt = 0;
  let logs = [];

  // ---------- 物理世界 ----------
  function buildWorld(g) {
    W = P.createWorld(g.seats.map((s) => ({ id: s.id })), { coins: g.coins });
    W.round = g.round;
    sprites = {};
    reported = false;
    aims.clear();
    steers.clear();
    logs = [];
  }
  function syncInfo(g) {
    const n = (g.seats || []).length;
    info = new Map((g.seats || []).map((s, k) => [s.id, { avatar: s.avatar, name: pName(s), seat: k, n, locked: s.locked }]));
  }

  function apply(g) {
    if (g.seats && g.seats.length) syncInfo(g);
    if (g.phase === "aim") {
      aimSeen.add(g.round);
      if (!W || W.round !== g.round || W.rolling) buildWorld(g);
    } else if (g.phase === "roll") {
      if (W && W.round === g.round && W.rolling) return;
      if (W && W.round === g.round && aimSeen.has(g.round) && g.shots) {
        const shots = {};
        for (const s of g.shots) shots[s.pid] = s;
        P.launch(W, shots);
        reported = false;
        if (PG.sfx) PG.sfx.play("go");
        log(t("marble.log.go"));
      } else if (!redoSent.has(g.round)) {
        // 大螢幕在滑行中才載入（重整、斷線回來）：這一局請伺服器重來
        redoSent.add(g.round);
        ctxRef.cmd("game", { type: "redo", data: { round: g.round } });
      }
    } else if (g.phase === "result" && g.result) {
      // 重整後只有伺服器的結果：照回報的位置擺
      if (!W || W.round !== g.round) {
        W = P.createWorld(g.seats.map((s) => ({ id: s.id })), { items: 0, coins: 0 });
        W.round = g.round;
      }
      if (!W.rolling || reported) {
        for (const r of g.result.balls) {
          const b = W.balls.find((x) => x.id === r.pid);
          if (b) Object.assign(b, { x: r.x, y: r.y, vx: 0, vy: 0, coins: r.coins });
        }
      }
      for (const r of g.result.balls) {
        const b = W.balls.find((x) => x.id === r.pid);
        if (b) b.last = r.pts;
      }
      W.rolling = false;
    } else if (g.phase === "ready") {
      W = null;
      aimSeen.clear(); // 「再玩一次」會從第 1 局重新開始
      redoSent.clear();
    }
  }

  function report() {
    reported = true;
    for (const b of W.balls) b.vx = b.vy = 0;
    ctxRef.cmd("game", {
      type: "result",
      data: { round: W.round, balls: W.balls.map((b) => ({ pid: b.id, x: +b.x.toFixed(4), y: +b.y.toFixed(4), coins: b.coins })) },
    });
  }

  const steerOf = (id) => {
    const v = steers.get(id);
    return v && performance.now() - v.at < STALE_MS ? v.s : 0;
  };

  function onStream(d) {
    if (!d || !G || d.round !== G.round) return;
    if (d.kind === "aim") aims.set(d.pid, d.a);
    else if (d.kind === "steer") steers.set(d.pid, { s: d.s, at: performance.now() });
  }

  function log(s) {
    logs.unshift(s);
    logs = logs.slice(0, 4);
  }
  function nameOf(id) {
    const p = info.get(id);
    return p ? `${p.avatar} ${p.name}` : "";
  }
  // 物理事件 → 音效、場上動態
  function events() {
    if (!W || !W.events.length) return;
    for (const e of W.events) {
      if (e.type === "hit" && e.v > 0.06 && PG.sfx && performance.now() - hitSfxAt > 90) {
        hitSfxAt = performance.now();
        PG.sfx.play("hit");
      } else if (e.type === "item") {
        if (PG.sfx) PG.sfx.play(e.item === "coin" ? "ring" : "card");
        if (e.item !== "swap") log(t(ITEM_LOG[e.item], { name: esc(nameOf(e.id)) }));
      } else if (e.type === "swap") log(t("marble.log.swap", { name: esc(nameOf(e.id)), other: esc(nameOf(e.with)) }));
      else if (e.type === "swapNone") log(t("marble.log.swapNone", { name: esc(nameOf(e.id)) }));
    }
    W.events.length = 0;
  }

  // ---------- 主迴圈 ----------
  function loop(now) {
    raf = 0;
    if (!cv || !cv.isConnected) return;
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    clock += dt;
    const live = G && G.phase === "roll" && !G.paused && W && W.rolling && !reported;
    if (live) {
      const n = Math.max(1, Math.round(dt / DT));
      for (let i = 0; i < n; i++) P.step(W, DT, steerOf);
      events();
      trailT += dt;
      if (trailT > 0.05) {
        trailT = 0;
        for (const b of W.balls) {
          if (b.vx || b.vy) {
            b.trail.push([b.x, b.y]);
            if (b.trail.length > 24) b.trail.shift();
          }
        }
      }
      if (P.isDone(W)) report();
    }
    draw();
    hudT += dt;
    if (hudT > 0.25) {
      hudT = 0;
      if (G) hudLive(G);
    }
    raf = requestAnimationFrame(loop);
  }
  function startLoop() {
    if (!raf) {
      last = performance.now();
      raf = requestAnimationFrame(loop);
    }
  }

  function resize() {
    if (!cv) return;
    const r = cv.parentElement.getBoundingClientRect();
    DPR = window.devicePixelRatio || 1;
    cv.width = Math.max(1, r.width * DPR);
    cv.height = Math.max(1, r.height * DPR);
    S = (Math.min(r.width, r.height) / 2) * 0.94;
    CX = r.width / 2;
    CY = r.height / 2;
    sprites = {};
  }

  // ---------- 畫圖 ----------
  const X = (x) => CX + x * S, Y = (y) => CY + y * S;
  function sprite(b) {
    const p = info.get(b.id) || { avatar: "🫧", seat: 0, n: 1 };
    const R = Math.max(4, Math.round(b.r * S * DPR));
    const key = b.id + ":" + R + ":" + p.avatar + ":" + p.seat;
    if (sprites[key]) return sprites[key];
    const c = document.createElement("canvas");
    c.width = c.height = R * 2 + 4;
    const g = c.getContext("2d"), o = R + 2;
    const gr = g.createRadialGradient(o - R * 0.35, o - R * 0.4, R * 0.1, o, o, R);
    gr.addColorStop(0, "rgba(255,255,255,.95)");
    gr.addColorStop(0.35, colorA(p.seat, p.n, 0.55));
    gr.addColorStop(1, `hsl(${(p.seat * 360) / Math.max(1, p.n) + 200} 75% 32% / .95)`);
    g.fillStyle = gr;
    g.beginPath();
    g.arc(o, o, R, 0, 7);
    g.fill();
    g.font = `${R * 1.15}px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif`;
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText(p.avatar, o, o + R * 0.08);
    // 玻璃反光（光源固定左上）
    g.fillStyle = "rgba(255,255,255,.55)";
    g.beginPath();
    g.ellipse(o - R * 0.38, o - R * 0.48, R * 0.38, R * 0.2, -0.6, 0, 7);
    g.fill();
    g.fillStyle = "rgba(255,255,255,.9)";
    g.beginPath();
    g.arc(o - R * 0.5, o - R * 0.52, R * 0.08, 0, 7);
    g.fill();
    g.strokeStyle = "rgba(255,255,255,.7)";
    g.lineWidth = Math.max(1, R * 0.08);
    g.beginPath();
    g.arc(o, o, R * 0.94, 0, 7);
    g.stroke();
    return (sprites[key] = c);
  }

  function drawRink(ctx) {
    ctx.fillStyle = "#8a5a33";
    ctx.beginPath();
    ctx.arc(CX, CY, S * 1.035, 0, 7);
    ctx.fill();
    const ice = ctx.createRadialGradient(CX - S * 0.3, CY - S * 0.3, S * 0.1, CX, CY, S);
    ice.addColorStop(0, "#ffffff");
    ice.addColorStop(1, "#d8ecf4");
    ctx.fillStyle = ice;
    ctx.beginPath();
    ctx.arc(CX, CY, S, 0, 7);
    ctx.fill();
    const rc = ["#c9e1ee", "#7fb2e6", "#ffffff", "#e8707c", "#ffffff"];
    P.RINGS.slice().reverse().forEach(([r], i) => {
      ctx.fillStyle = rc[i];
      ctx.beginPath();
      ctx.arc(CX, CY, r * S, 0, 7);
      ctx.fill();
      ctx.strokeStyle = "rgba(16,38,46,.15)";
      ctx.lineWidth = 1;
      ctx.stroke();
    });
    ctx.fillStyle = "rgba(16,38,46,.45)";
    ctx.font = `700 ${Math.max(11, S * 0.035)}px system-ui, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    P.RINGS.forEach(([r, p], i) => {
      if (i) ctx.fillText(p, CX, Y(-(r + P.RINGS[i - 1][0]) / 2));
    });
    ctx.fillText("50", CX, CY);
  }

  function draw() {
    if (!g2) return;
    const ctx = g2;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, cv.width, cv.height);
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    drawRink(ctx);
    if (!W) return;
    const phase = G ? G.phase : "";
    // 道具
    for (const it of W.items) {
      const [col, gl] = ITEM[it.type], r = P.C.itemR * S;
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.arc(X(it.x), Y(it.y), r, 0, 7);
      ctx.fill();
      ctx.strokeStyle = "rgba(255,255,255,.8)";
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = "#fff";
      ctx.font = `800 ${r * (it.type === "coin" ? 1 : 1.3)}px system-ui, sans-serif`;
      ctx.fillText(gl, X(it.x), Y(it.y) + 1);
    }
    // 衝擊波
    for (const w of W.waves) {
      ctx.strokeStyle = `rgba(123,92,255,${Math.max(0, 1 - w.rad / P.C.waveMax)})`;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(X(w.x), Y(w.y), w.rad * S, 0, 7);
      ctx.stroke();
    }
    // 軌跡
    for (const b of W.balls) {
      if (b.trail.length < 2) continue;
      const p = info.get(b.id) || { seat: 0, n: 1 };
      ctx.strokeStyle = colorA(p.seat, p.n, 0.35);
      ctx.lineWidth = b.r * S * 0.5;
      ctx.lineCap = "round";
      ctx.beginPath();
      b.trail.forEach((q, i) => (i ? ctx.lineTo(X(q[0]), Y(q[1])) : ctx.moveTo(X(q[0]), Y(q[1]))));
      ctx.lineTo(X(b.x), Y(b.y));
      ctx.stroke();
    }
    // 瞄準線（手機即時送；已甩完的畫實線）
    if (phase === "aim") {
      for (const b of W.balls) {
        const p = info.get(b.id) || { seat: 0, n: 1 };
        const a = P.aimAngle(b, aims.get(b.id) || 0), L = 0.3 * S;
        ctx.strokeStyle = color(p.seat, p.n);
        ctx.lineWidth = p.locked ? 4 : 2.5;
        ctx.setLineDash(p.locked ? [] : [6, 6]);
        ctx.beginPath();
        ctx.moveTo(X(b.x), Y(b.y));
        ctx.lineTo(X(b.x) + Math.cos(a) * L, Y(b.y) + Math.sin(a) * L);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }
    const lead = phase === "roll" || phase === "result" ? P.leader(W) : null;
    for (const b of W.balls) {
      const x = X(b.x), y = Y(b.y), r = b.r * S;
      const p = info.get(b.id) || { seat: 0, n: 1, name: "" };
      if (b.fx.boost > 0) {
        // 加速：後方火焰
        const s = Math.hypot(b.vx, b.vy) || 1;
        ctx.fillStyle = "rgba(255,138,0,.6)";
        ctx.beginPath();
        ctx.moveTo(x - (b.vx / s) * r * 2.2, y - (b.vy / s) * r * 2.2);
        ctx.lineTo(x - (b.vy / s) * r * 0.8, y + (b.vx / s) * r * 0.8);
        ctx.lineTo(x + (b.vy / s) * r * 0.8, y - (b.vx / s) * r * 0.8);
        ctx.fill();
      }
      // 穿透：半透明，最後 0.5 秒閃爍
      ctx.globalAlpha = b.fx.ghost > 0 ? (b.fx.ghost < 0.5 && Math.sin(clock * 40) > 0 ? 0.8 : 0.4) : 1;
      const pad = 2 / DPR;
      ctx.drawImage(sprite(b), x - r - pad, y - r - pad, (r + pad) * 2, (r + pad) * 2);
      ctx.globalAlpha = 1;
      if (b.fx.shield > 0) {
        ctx.strokeStyle = "#1f6fd1";
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(x, y, r * 1.25, 0, 7);
        ctx.stroke();
      }
      if (b.fx.spin > 0) {
        ctx.strokeStyle = "#00a88f";
        ctx.lineWidth = 3;
        for (let k = 0; k < 3; k++) {
          const a0 = clock * 9 + k * 2.09;
          ctx.beginPath();
          ctx.arc(x, y, r * 1.2, a0, a0 + 1.1);
          ctx.stroke();
        }
      }
      if (b.fx.flash > 0) {
        ctx.strokeStyle = `rgba(214,40,57,${b.fx.flash})`;
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.arc(x, y, r * (2 - b.fx.flash), 0, 7);
        ctx.stroke();
      }
      if (b === lead) {
        // 皇冠：即時第一名
        ctx.fillStyle = "#f2b705";
        ctx.beginPath();
        const cy = y - r * 1.35, w = r * 0.7;
        ctx.moveTo(x - w, cy);
        ctx.lineTo(x - w, cy - w * 0.8);
        ctx.lineTo(x - w * 0.4, cy - w * 0.35);
        ctx.lineTo(x, cy - w);
        ctx.lineTo(x + w * 0.4, cy - w * 0.35);
        ctx.lineTo(x + w, cy - w * 0.8);
        ctx.lineTo(x + w, cy);
        ctx.fill();
      }
      if (phase === "aim") {
        // 名字（瞄準時才顯示，讓大家找到自己）
        ctx.font = `800 ${Math.max(11, r * 0.55)}px system-ui, sans-serif`;
        ctx.lineWidth = 3;
        ctx.strokeStyle = "rgba(16,38,46,.85)";
        ctx.fillStyle = "#fff";
        const nm = (p.locked ? "✓ " : "") + p.name;
        ctx.strokeText(nm, x, y + r * 1.55);
        ctx.fillText(nm, x, y + r * 1.55);
      }
      if (phase === "result" && b.last != null) {
        ctx.fillStyle = "rgba(16,38,46,.85)";
        ctx.beginPath();
        ctx.roundRect(x - r * 0.9, y + r * 1.1, r * 1.8, r * 0.9, r * 0.3);
        ctx.fill();
        ctx.fillStyle = "#fff";
        ctx.font = `800 ${Math.max(11, r * 0.6)}px system-ui, sans-serif`;
        ctx.fillText(b.last, x, y + r * 1.56);
      }
    }
  }

  // ---------- 畫面（HTML） ----------
  function key(g) {
    return g.phase === "final" ? "final" : "play";
  }

  function html(g, ctx) {
    if (g.phase === "final") return finalHtml(g, ctx);
    return `
      <section class="mb-stage">
        <div class="mb-rink"><canvas id="mbCv"></canvas>
          <div class="sticker mb-banner hidden" id="mbBanner"></div>
          <div class="mb-center hidden" id="mbCenter"></div>
        </div>
        <aside class="mb-rail">
          <div class="card mb-info"><b id="mbRound"></b><span class="muted" id="mbSub"></span></div>
          <div class="card mb-board" id="mbBoard"></div>
          <div class="card mb-log" id="mbLog"></div>
        </aside>
      </section>`;
  }

  function enter(g, ctx) {
    ctxRef = ctx;
    if (g.phase === "final") return;
    cv = document.getElementById("mbCv");
    g2 = cv.getContext("2d");
    if (ro) ro.disconnect();
    ro = new ResizeObserver(resize);
    ro.observe(cv.parentElement);
    resize();
    startLoop();
  }

  function update(g, ctx) {
    ctxRef = ctx;
    G = g;
    if (g.phase === "final") return;
    apply(g);
    hud(g, ctx);
  }

  function liveBoard(g) {
    // 瞄準／滑行時：總分＋這一局目前的位置分（即時排名）；結算時就是總分
    const live = new Map();
    if (W && (g.phase === "roll" || g.phase === "aim")) for (const b of W.balls) live.set(b.id, P.roundPts(b));
    const rows = g.board.map((r) => ({ ...r, live: live.has(r.id) ? live.get(r.id) : null }));
    for (const s of g.seats || []) if (!rows.some((r) => r.id === s.id)) rows.push({ id: s.id, total: 0, last: null, live: live.get(s.id) ?? null });
    rows.sort((a, b) => b.total + (b.live || 0) - (a.total + (a.live || 0)));
    return rows;
  }

  function hud(g, ctx) {
    const $ = (id) => document.getElementById(id);
    if (!$("mbRound")) return;
    $("mbRound").textContent = g.round ? t("marble.roundOf", { n: g.round, total: g.rounds }) : t("marble.title");
    hudLive(g);
    // 中間大方塊：說明＋校正
    const center = $("mbCenter");
    const c = g.phase === "ready" ? readyHtml(g) : "";
    center.classList.toggle("hidden", !c);
    const ck = g.phase + ":" + JSON.stringify((g.players || []).map((p) => p.id + p.ready + p.avatar));
    if (c && center.dataset.k !== ck) {
      center.dataset.k = ck;
      center.innerHTML = c;
    }
    if (!c) center.dataset.k = "";
    if (g.phase === "result" && ctx.firstTime("mb:result:" + g.round) && PG.sfx) PG.sfx.play("award");
  }

  // 每 0.25 秒：倒數、即時排名、場上動態
  function hudLive(g) {
    const $ = (id) => document.getElementById(id);
    if (!$("mbSub")) return;
    let sub = "", ban = "";
    if (g.phase === "ready") sub = t("marble.sub.ready");
    else if (g.phase === "aim") {
      const left = g.timerDue ? Math.max(0, Math.ceil((g.timerDue - PG.serverNow()) / 1000)) : null;
      const locked = (g.seats || []).filter((s) => s.locked).length;
      sub = t("marble.sub.locked", { n: locked, total: (g.seats || []).length });
      ban = left != null ? t("marble.banner.countdown", { n: left }) : t("marble.banner.aim");
    } else if (g.phase === "roll") {
      const sec = W ? Math.floor(W.t) : 0;
      sub = t("common.secN", { n: sec });
      ban = W && W.t > P.C.cap ? t("marble.banner.slow") : "";
    } else if (g.phase === "result") {
      sub = t("marble.sub.result");
      ban = t("marble.banner.result", { n: g.round });
    }
    $("mbSub").textContent = sub;
    const banner = $("mbBanner");
    banner.classList.toggle("hidden", !ban);
    banner.textContent = ban;
    const rows = liveBoard(g);
    $("mbBoard").innerHTML = `<div class="mb-bh"><span>#</span><span></span><span>${t("marble.col.round")}</span><span>${t("marble.col.total")}</span></div>` +
      rows
        .map((r, i) => {
          const p = info.get(r.id);
          const av = p ? p.avatar : "";
          const nm = p ? p.name : "";
          const sc = g.phase === "result" ? r.last : r.live;
          return `<div class="mb-br"><span class="num rk">${i + 1}</span><span class="nm"><i class="mb-dot" style="background:${p ? color(p.seat, p.n) : "var(--muted)"}"></i>${esc(av)} ${esc(nm)}</span>
            <span class="num">${sc == null ? "–" : sc}</span><b class="num">${r.total}</b></div>`;
        })
        .join("");
    $("mbLog").innerHTML = logs.length ? logs.map((l) => `<div>${l}</div>`).join("") : `<div class="muted">${t("marble.log.empty")}</div>`;
  }

  function readyHtml(g) {
    const ps = g.players || [];
    return `<div class="card stage-card mb-readycard pop">
      <h1 class="title">🫧 ${t("marble.title")}${ctxRef.t2("marble.title")}</h1>
      <div class="mb-howto">${HOWTO_KEYS.map((k) => `<div>${t(k)}</div>`).join("")}</div>
      <div class="mb-items">${ITEM_KEYS.map((k) => `<span><i style="background:${ITEM[k][0]}">${ITEM[k][1]}</i>${t(ITEM_NAME[k])}</span>`).join("")}</div>
      <div class="mb-plist">${ps.map((p) => `<span class="pill">${esc(p.avatar)} ${esc(pName(p))} ${p.ready ? "✅" : `<span class="muted">${t("marble.notReady")}</span>`}</span>`).join("")}</div>
    </div>`;
  }

  function finalHtml(g, ctx) {
    const list = (g.final && g.final.ranking) || [];
    return `
      <section class="stage center mb-final">
        <h1 class="title">🏆 ${t("marble.finalTitle")}${ctx.t2("marble.finalTitle")}</h1>
        <div class="mb-flist">${list
          .map((p, i) => `<div class="card mb-frow ${i < 3 ? "top top" + (i + 1) : ""} pop" style="animation-delay:${Math.min(i, 10) * 0.08}s">
            <span class="rk num">${i + 1}</span><span class="avatar">${esc(p.avatar)}</span><b class="nm">${esc(pName(p))}</b>
            <span class="muted num">${p.rounds.map((x) => (x == null ? "–" : x)).join(" / ")}</span><span class="tot num">${p.total}</span></div>`)
          .join("")}</div>
        <div class="muted">${t("marble.tieNote")}</div>
        <div class="final-actions">
          <button class="btn big" data-action="again">🔁 ${t("common.playAgain")}</button>
          <button class="btn big secondary" data-action="lobby">${t("common.backLobby")}</button>
        </div>
      </section>`;
  }

  function speak(g, ctx) {
    if (!ctx.state.room.voice) return;
    if (g.phase === "aim" && ctx.firstTime(`mb:say:aim:${g.round}`)) ctx.speech.speak(t("marble.say.aim", { n: g.round }));
    if (g.phase === "final" && g.final && g.final.ranking[0] && ctx.firstTime("mb:say:final")) {
      ctx.speech.speak(t("marble.say.winner", { name: pName(g.final.ranking[0]) }), undefined, "excited");
    }
  }

  function nextLabel(g) {
    if (g.phase === "ready") return t("marble.host.start");
    if (g.phase === "aim") return t("marble.host.launch");
    if (g.phase === "result") return g.round >= g.rounds ? t("host.results") : t("marble.host.nextRound");
    return null;
  }

  PG.games["marble:screen"] = { key, html, enter, update, speak, nextLabel, onStream };
})();
