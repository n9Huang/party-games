// 冰上滾球：伺服器流程（server/games/marble.js）＋大螢幕物理（public/js/games/marble-screen.js 的 MarblePhysics）
const test = require("node:test");
const assert = require("node:assert");
const MarbleGame = require("../server/games/marble");
const P = require("../public/js/games/marble-screen.js");
const { fakeRoom, mulberry32 } = require("./helpers");

function setup(ids = ["a", "b", "c"]) {
  const room = fakeRoom(ids);
  const g = new MarbleGame(room, {}, mulberry32(7));
  g.start();
  return { room, g };
}
const done = (g) => g.dispose();
// 大螢幕回報：pos[pid] = [x, y, coins]
const report = (g, pos) =>
  g.onHostAction("result", { round: g.round, balls: Object.entries(pos).map(([pid, [x, y, coins]]) => ({ pid, x, y, coins: coins || 0 })) });

// ---------- 計分 ----------
test("分數圈：中心點在哪一圈", () => {
  assert.strictEqual(MarbleGame.ringPts(0), 50);
  assert.strictEqual(MarbleGame.ringPts(0.06), 50);
  assert.strictEqual(MarbleGame.ringPts(0.0601), 35);
  assert.strictEqual(MarbleGame.ringPts(0.2), 25);
  assert.strictEqual(MarbleGame.ringPts(0.4), 15);
  assert.strictEqual(MarbleGame.ringPts(0.6), 5);
  assert.strictEqual(MarbleGame.ringPts(0.66), 0);
});
test("金幣每枚 +10，每局最高 50", () => {
  assert.strictEqual(MarbleGame.roundPts(0.2, 1), 35);
  assert.strictEqual(MarbleGame.roundPts(0.1, 2), 50);
  assert.strictEqual(MarbleGame.roundPts(0.9, 2), 20);
});
test("金幣數：每 4 人 1 枚，最少 1 枚", () => {
  assert.strictEqual(MarbleGame.coinCountFor(1), 1);
  assert.strictEqual(MarbleGame.coinCountFor(8), 2);
  assert.strictEqual(MarbleGame.coinCountFor(20), 5);
});

// ---------- 流程 ----------
test("開始 → 瞄準：每人一個位置", () => {
  const { g } = setup();
  assert.strictEqual(g.phase, "ready");
  g.onHostAction("next");
  assert.strictEqual(g.phase, "aim");
  assert.strictEqual(g.round, 1);
  assert.deepStrictEqual([...g.seats].sort(), ["a", "b", "c"]);
  assert.strictEqual(g.screenView().seats.length, 3);
  done(g);
});

test("全部的人都發射了就提早出發；沒發射的人 20% 自動發射、用最後的瞄準角度", () => {
  const { g } = setup();
  g.onHostAction("next");
  g.onPlayerAction("a", "lock", { round: 1, a: 0.3, power: 0.9 });
  assert.strictEqual(g.phase, "aim");
  assert.strictEqual(g.playerView("a").locked, true);
  // 瞄準角度走即時通道，伺服器記下來
  const s = g.streamFilter("b", { kind: "aim", a: -0.5 });
  assert.deepStrictEqual(s, { kind: "aim", round: 1, pid: "b", a: -0.5 });
  assert.strictEqual(g.streamFilter("b", { kind: "aim", a: 3 }).a, Math.PI / 4, "最多偏 45°");
  g.streamFilter("b", { kind: "aim", a: -0.5 });
  g.onHostAction("next"); // 主持人「立刻發射」＝倒數結束
  assert.strictEqual(g.phase, "roll");
  const shots = Object.fromEntries(g.screenView().shots.map((x) => [x.pid, x]));
  assert.deepStrictEqual(shots.a, { pid: "a", a: 0.3, power: 0.9, auto: false });
  assert.deepStrictEqual(shots.b, { pid: "b", a: -0.5, power: 0.2, auto: true });
  assert.deepStrictEqual(shots.c, { pid: "c", a: 0, power: 0.2, auto: true });
  assert.strictEqual(g.playerView("c").autoFired, true);
  done(g);
});

test("全部鎖定 → 自動進滑行；已發射的人不能再發射、也不能再送瞄準", () => {
  const { g } = setup(["a", "b"]);
  g.onHostAction("next");
  g.onPlayerAction("a", "lock", { round: 1, a: 0, power: 0.5 });
  g.onPlayerAction("a", "lock", { round: 1, a: 0.2, power: 1 });
  assert.strictEqual(g.shots.get("a").power, 0.5);
  assert.strictEqual(g.streamFilter("a", { kind: "aim", a: 0.1 }), null);
  g.onPlayerAction("b", "lock", { round: 1, a: 0, power: 0.4 });
  assert.strictEqual(g.phase, "roll");
  done(g);
});

test("斷線的人不用等：剩下在線的都發射了就出發", () => {
  const { g, room } = setup(["a", "b"]);
  g.onHostAction("next");
  room.setStatus("b", "offline");
  g.onPlayerAction("a", "lock", { round: 1, a: 0, power: 0.5 });
  assert.strictEqual(g.phase, "roll");
  assert.strictEqual(g.shots.get("b").auto, true);
  done(g);
});

test("轉向只在滑行時、只給場上的人", () => {
  const { g, room } = setup(["a", "b"]);
  room.add("z"); // 中途加入：這局在場邊
  g.onHostAction("next");
  assert.strictEqual(g.streamFilter("a", { kind: "steer", s: 1 }), null, "瞄準時不能轉向");
  g.onHostAction("next");
  assert.deepStrictEqual(g.streamFilter("a", { kind: "steer", s: 2 }), { kind: "steer", round: 1, pid: "a", s: 1 });
  assert.strictEqual(g.streamFilter("nobody", { kind: "steer", s: 1 }), null);
  done(g);
});

test("結算：位置＋金幣算分，加進房間分數；4.5 秒後下一局（手動也可以）", () => {
  const { g, room } = setup(["a", "b"]);
  g.onHostAction("next");
  g.onHostAction("next");
  report(g, { a: [0.03, 0.04, 0], b: [0.3, 0, 1] }); // a 距離 0.05 → 50；b 0.3 → 15 + 10
  assert.strictEqual(g.phase, "result");
  const r = Object.fromEntries(g.lastResult.balls.map((x) => [x.pid, x.pts]));
  assert.deepStrictEqual(r, { a: 50, b: 25 });
  assert.strictEqual(room.getPlayer("a").score, 50);
  assert.strictEqual(g.playerView("b").myRound.pts, 25);
  assert.strictEqual(g.playerView("a").myRank, 1);
  // 回報的局數不對：不收
  g.onHostAction("next");
  assert.strictEqual(g.round, 2);
  report(g, { a: [0, 0] });
  assert.strictEqual(g.phase, "aim");
  done(g);
});

test("金幣數不能超過場上放的數量", () => {
  const { g } = setup(["a", "b"]);
  g.onHostAction("next");
  g.onHostAction("next");
  report(g, { a: [0.9, 0, 9], b: [0.9, 0, 0] }); // 2 人只有 1 枚金幣
  assert.strictEqual(g.lastResult.balls.find((x) => x.pid === "a").pts, 10);
  done(g);
});

test("三局後結束；同分比距離加總，小的贏", () => {
  const { g } = setup(["a", "b"]);
  g.onHostAction("next");
  const plays = [
    { a: [0.5, 0], b: [0.3, 0] }, // a 5、b 15
    { a: [0.3, 0], b: [0.5, 0] }, // a 15、b 5
    { a: [0.1, 0], b: [0.12, 0] }, // 都是 35
  ];
  for (const pos of plays) {
    g.onHostAction("next"); // 發射
    report(g, pos);
    g.onHostAction("next"); // 下一局／結果
  }
  assert.strictEqual(g.phase, "final");
  const rk = g.final.ranking;
  assert.strictEqual(rk[0].total, rk[1].total);
  assert.strictEqual(rk[0].id, "a", "a 距離加總 0.9 < b 0.92");
  assert.deepStrictEqual(rk[0].rounds, [5, 15, 35]);
  done(g);
});

test("大螢幕滑行中重整：這一局重來，位置不變", () => {
  const { g } = setup();
  g.onHostAction("next");
  const seats = [...g.seats];
  g.onPlayerAction("a", "lock", { round: 1, a: 0, power: 1 });
  g.onHostAction("next");
  g.onHostAction("redo", { round: 1 });
  assert.strictEqual(g.phase, "aim");
  assert.strictEqual(g.round, 1);
  assert.deepStrictEqual(g.seats, seats);
  assert.strictEqual(g.shots.size, 0);
  done(g);
});

test("暫停中不能發射；主持人可以提早結束", () => {
  const { g } = setup(["a"]);
  g.onHostAction("next");
  g.onHostAction("pause");
  g.onPlayerAction("a", "lock", { round: 1, a: 0, power: 1 });
  assert.strictEqual(g.phase, "aim");
  g.onHostAction("resume");
  g.onHostAction("finish");
  assert.strictEqual(g.phase, "final");
  done(g);
});

test("滑行中被移出的人：結算時略過，不會出錯", () => {
  const { g, room } = setup(["a", "b"]);
  g.onHostAction("next");
  g.onHostAction("next");
  room.players.delete("b");
  g.onPlayerRemoved("b");
  report(g, { a: [0, 0], b: [0, 0] });
  assert.strictEqual(g.phase, "result");
  assert.deepStrictEqual(g.ranking().map((r) => r.id), ["a"]);
  done(g);
});

// ---------- 物理 ----------
const world = (n, opts) => P.createWorld(Array.from({ length: n }, (_, i) => ({ id: "p" + i })), { rnd: mulberry32(3), ...opts });
const run = (w, sec, steer) => {
  for (let i = 0; i < sec * 120 && !P.isDone(w); i++) P.step(w, 1 / 120, steer);
};

test("彈珠大小：8 人以下 5%、12 人以下 4.3%、20 人 3.5%；排在邊框內側", () => {
  assert.strictEqual(world(8).balls[0].r, 0.05);
  assert.strictEqual(world(12).balls[0].r, 0.043);
  const w = world(20);
  assert.strictEqual(w.balls[0].r, 0.035);
  for (const b of w.balls) assert.ok(Math.abs(P.dist(b) - (0.94 - b.r)) < 1e-9);
  // 20 顆互相不重疊
  for (let i = 0; i < 20; i++) for (let j = i + 1; j < 20; j++) assert.ok(Math.hypot(w.balls[i].x - w.balls[j].x, w.balls[i].y - w.balls[j].y) > 0.07);
});

test("道具：開局＝人數（最多 10）、金幣每 4 人 1 枚，中心 22% 內沒有道具", () => {
  const w8 = world(8);
  assert.strictEqual(w8.items.filter((i) => i.type !== "coin").length, 8);
  assert.strictEqual(w8.items.filter((i) => i.type === "coin").length, 2);
  const w20 = world(20);
  assert.strictEqual(w20.items.filter((i) => i.type !== "coin").length, 10);
  for (const it of [...w8.items, ...w20.items]) assert.ok(Math.hypot(it.x, it.y) > P.C.centerFree);
});

test("滿力發射、沒碰撞：大約滑 40～50 秒才停（摩擦力照滑行時間換算）", () => {
  const w = world(1, { items: 0, coins: 0 });
  P.launch(w, { p0: { a: Math.PI / 4, power: 1 } });
  run(w, 80);
  assert.ok(P.isDone(w));
  assert.ok(w.t > 35 && w.t < 52, "停下時間 " + w.t.toFixed(1));
});

test("60 秒後冰面變慢：全部在 70 秒內停下", () => {
  const w = world(20);
  const r = mulberry32(5);
  const shots = {};
  for (const b of w.balls) shots[b.id] = { a: (r() - 0.5) * 1.5, power: 0.5 + r() * 0.5 };
  P.launch(w, shots);
  run(w, 90, () => 0);
  assert.ok(P.isDone(w));
  assert.ok(w.t < 70, "停下時間 " + w.t.toFixed(1));
  for (const b of w.balls) assert.ok(P.dist(b) <= 1 - b.r + 1e-9, "不會跑出邊框");
});

test("轉向：以球的方向為準，往右（+1）就往行進方向的右邊彎", () => {
  const mk = () => {
    const w = world(1, { items: 0, coins: 0 });
    const b = w.balls[0];
    Object.assign(b, { x: 0, y: 0.5 }); // 在中心下方，往上（−y）走
    P.launch(w, { p0: { a: 0, power: 0.5 } });
    b.vx = 0;
    b.vy = -0.25;
    return w;
  };
  const right = mk();
  run(right, 1, () => 1);
  const left = mk();
  run(left, 1, () => -1);
  // 螢幕座標 y 往下：往上走時，右邊＝+x
  assert.ok(right.balls[0].x > 0.01 && left.balls[0].x < -0.01);
});

test("球和球碰撞：反彈係數 1.25，撞完總速度變大但不超過上限", () => {
  const w = world(2, { items: 0, coins: 0 });
  const [a, b] = w.balls;
  Object.assign(a, { x: -0.2, y: 0, vx: 0.3, vy: 0 });
  Object.assign(b, { x: 0, y: 0, vx: 0, vy: 0 });
  w.rolling = true;
  run(w, 0.8);
  assert.ok(b.vx > 0.3, "被撞的球比撞人的球還快：" + b.vx.toFixed(3));
  assert.ok(Math.hypot(b.vx, b.vy) <= P.C.vmax * P.C.capV + 1e-9);
});

test("護盾：自己不受碰撞影響，別人撞到它像撞牆", () => {
  const w = world(2, { items: 0, coins: 0 });
  const [a, b] = w.balls;
  Object.assign(a, { x: -0.2, y: 0, vx: 0.3, vy: 0 });
  Object.assign(b, { x: 0, y: 0, vx: 0, vy: 0 });
  b.fx.shield = 2.5;
  w.rolling = true;
  run(w, 0.8);
  assert.ok(Math.hypot(b.x, b.y) < 0.01, "護盾不動");
  assert.ok(a.vx < 0, "撞的人反彈回去");
});

test("穿透：直接穿過別人", () => {
  const w = world(2, { items: 0, coins: 0 });
  const [a, b] = w.balls;
  Object.assign(a, { x: -0.2, y: 0, vx: 0.3, vy: 0 });
  Object.assign(b, { x: 0, y: 0, vx: 0, vy: 0 });
  a.fx.ghost = 3;
  w.rolling = true;
  run(w, 1.5);
  assert.ok(a.x > 0.1, "穿過去了");
  assert.strictEqual(b.vx, 0);
});

test("旋轉：撞到別人時，對方飛出去的速度 +30%", () => {
  const hit = (spin) => {
    const w = world(2, { items: 0, coins: 0 });
    const [a, b] = w.balls;
    Object.assign(a, { x: -0.2, y: 0, vx: 0.3, vy: 0 });
    Object.assign(b, { x: 0, y: 0, vx: 0, vy: 0 });
    if (spin) a.fx.spin = 5;
    w.rolling = true;
    for (let i = 0; i < 120 && b.vx === 0; i++) P.step(w, 1 / 120);
    return b.vx;
  };
  const r = hit(true) / hit(false);
  assert.ok(Math.abs(r - 1.3) < 0.02, "比例 " + r.toFixed(3));
});

test("交換：跟前一名交換位置、速度各自保留；自己已經第一名就沒效果", () => {
  const w = world(3, { items: 0, coins: 0 });
  const [a, b, c] = w.balls;
  Object.assign(a, { x: 0.1, y: 0, vx: 0, vy: 0 });
  Object.assign(b, { x: 0.3, y: 0, vx: 0, vy: 0 });
  Object.assign(c, { x: 0.6, y: 0, vx: 0.05, vy: 0.02 });
  w.rolling = true;
  w.items = [{ x: 0.6, y: 0, type: "swap" }];
  P.step(w, 1 / 120);
  assert.ok(Math.abs(c.x - 0.3) < 0.01 && Math.abs(b.x - 0.6) < 0.01, "c 跟 b（前一名）換位置");
  assert.ok(c.vx > 0.04, "速度保留");
  // 第一名吃到：沒效果
  a.vx = 0.05;
  w.items = [{ x: a.x, y: a.y, type: "swap" }];
  const ax = a.x;
  P.step(w, 1 / 120);
  assert.ok(Math.abs(a.x - ax) < 0.01);
  assert.ok(w.events.some((e) => e.type === "swapNone"));
});

test("撞開：衝擊波推開別人，自己和護盾不受影響", () => {
  const w = world(3, { items: 0, coins: 0 });
  const [a, b, c] = w.balls;
  Object.assign(a, { x: 0, y: 0, vx: 0.01, vy: 0 });
  Object.assign(b, { x: 0.2, y: 0, vx: 0, vy: 0 });
  Object.assign(c, { x: -0.2, y: 0, vx: 0, vy: 0 });
  c.fx.shield = 2.5;
  w.rolling = true;
  w.items = [{ x: 0, y: 0, type: "wave" }];
  for (let i = 0; i < 60; i++) P.step(w, 1 / 120);
  assert.ok(b.x > 0.21, "b 被推開");
  assert.ok(Math.abs(c.x + 0.2) < 1e-9, "護盾不受影響");
});

test("加速：往前推，最快 1.4 倍最高初速", () => {
  const w = world(1, { items: 0, coins: 0 });
  const b = w.balls[0];
  Object.assign(b, { x: -0.8, y: 0, vx: 0.68, vy: 0 });
  b.fx.boost = 2;
  w.rolling = true;
  for (let i = 0; i < 60; i++) P.step(w, 1 / 120);
  assert.ok(Math.abs(Math.hypot(b.vx, b.vy) - P.C.vmax * P.C.boostCap) < 1e-9);
});

test("只有移動中的彈珠會吃到道具；金幣算進本局分數（最高 50）", () => {
  const w = world(1, { items: 0, coins: 0 });
  const b = w.balls[0];
  Object.assign(b, { x: 0, y: 0, vx: 0, vy: 0 });
  w.rolling = true;
  w.items = [{ x: 0, y: 0, type: "coin" }];
  P.step(w, 1 / 120);
  assert.strictEqual(b.coins, 0);
  b.vx = 0.1;
  P.step(w, 1 / 120);
  assert.strictEqual(b.coins, 1);
  b.coins = 3;
  assert.strictEqual(P.roundPts(b), 50);
});
