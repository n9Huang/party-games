// 派對冰壺：分隊、投球順序、出手→回報→計分、預測、即時通道權限、重投、斷線換投手
const test = require("node:test");
const assert = require("node:assert");
const CurlingGame = require("../server/games/curling");
const { fakeRoom, mulberry32 } = require("./helpers");

function setup(n, options) {
  const ids = Array.from({ length: n }, (_, i) => "p" + i);
  const room = fakeRoom(ids);
  const g = new CurlingGame(room, options || {}, mulberry32(7));
  g.start();
  return { room, g, ids };
}
const throwNow = (g, power = 0.8) => g.onPlayerAction(g.cur.thrower, "throw", { throwId: g.throwId, a: 0, spin: true, power });
// 大螢幕回報：這一投的冰壺停在 (x, y)，其他冰壺不動
const report = (g, x, y) =>
  g.onHostAction("result", { throwId: g.throwId, stones: [...g.stones.map((s) => ({ id: s.id, x: s.x, y: s.y })), ...(x == null ? [] : [{ id: g.throwId, x, y }])] });
function playEnd(g, spot = [0, 27]) {
  while (g.phase === "aim") {
    throwNow(g);
    report(g, spot[0], spot[1]);
    g.afterSettled();
  }
}

test("分隊：人數 → 隊數，平均分（3 人以下一人一隊）", () => {
  assert.deepEqual([2, 3, 4, 8, 9, 11, 12, 20].map(CurlingGame.teamCountFor), [2, 3, 2, 2, 3, 3, 4, 4]);
  const { g } = setup(10);
  assert.equal(g.teams.length, 3);
  assert.deepEqual(g.teams.map((t) => t.members.length).sort(), [3, 3, 4]);
  g.dispose();
});

test("分數：分環 50／30／15，碰到線算裡面那圈", () => {
  const rs = CurlingGame.ringScore;
  assert.equal(rs({ x: 0, y: 27 }), 50);
  assert.equal(rs({ x: 0.61 + 0.145, y: 27 }), 50);
  assert.equal(rs({ x: 0.9, y: 27 }), 30);
  assert.equal(rs({ x: 0, y: 27 + 1.7 }), 15);
  assert.equal(rs({ x: 0, y: 24 }), 0);
});

test("一局：每隊 3 顆輪流投，投手輪流、另外兩人擦冰", () => {
  const { g } = setup(6);
  g.onHostAction("next");
  assert.equal(g.phase, "aim");
  assert.equal(g.order.length, 6);
  const teamsSeq = g.order.map((o) => o.team);
  assert.deepEqual(teamsSeq, [teamsSeq[0], teamsSeq[1], teamsSeq[0], teamsSeq[1], teamsSeq[0], teamsSeq[1]]);
  for (const tid of [0, 1]) {
    const mine = g.order.filter((o) => o.team === tid);
    assert.equal(new Set(mine.map((o) => o.thrower)).size, 3, "3 個人都投到");
    for (const o of mine) {
      assert.equal(o.sweepers.length, 2);
      assert.ok(!o.sweepers.includes(o.thrower));
    }
  }
  g.dispose();
});

test("出手 → 滑行 → 大螢幕回報 → 這顆分數；只有投手能出手", () => {
  const { g } = setup(4);
  g.onHostAction("next");
  const other = g.order[0].sweepers[0];
  g.onPlayerAction(other, "throw", { throwId: g.throwId, a: 0, spin: true, power: 1 });
  assert.equal(g.phase, "aim", "擦冰員不能出手");
  throwNow(g);
  assert.equal(g.phase, "slide");
  assert.ok(g.shot);
  g.onHostAction("result", { throwId: g.throwId + 99, stones: [] });
  assert.equal(g.phase, "slide", "編號不對的回報不收");
  report(g, 0.9, 27);
  assert.equal(g.phase, "settled");
  assert.equal(g.lastShot.score, 30);
  assert.equal(g.stones.length, 1);
  g.dispose();
});

test("出界的冰壺不回報 → 從場上移除、這顆 0 分", () => {
  const { g } = setup(4);
  g.onHostAction("next");
  throwNow(g);
  report(g, 0, 27);
  g.afterSettled();
  const first = g.stones[0].id;
  throwNow(g);
  // 第二顆把第一顆撞出去：第一顆不在回報裡，第二顆停在 30 分圈
  g.onHostAction("result", { throwId: g.throwId, stones: [{ id: g.throwId, x: 0.9, y: 27 }] });
  assert.ok(!g.stones.some((s) => s.id === first));
  assert.equal(g.lastShot.score, 30);
  g.dispose();
});

test("局末結算：隊伍總分 ÷ 3 加給每位隊員；下一局分數低的隊最後投", () => {
  const { g, room } = setup(6);
  g.onHostAction("next");
  // 第一隊的冰壺都進 50，第二隊都出界
  const strong = g.order[0].team;
  while (g.phase === "aim") {
    throwNow(g);
    if (g.cur.team === strong) report(g, (g.throwIdx % 2) * 0.3, 27);
    else report(g, null, null);
    g.afterSettled();
  }
  assert.equal(g.phase, "endScore");
  assert.equal(g.teams[strong].total, 150);
  for (const pid of g.teams[strong].members) assert.equal(room.getPlayer(pid).score, 50);
  g.onHostAction("next");
  assert.equal(g.end, 2);
  assert.equal(g.order[g.order.length - 1].team, 1 - strong, "輸的隊最後投");
  g.dispose();
});

test("預測：上場的人不能猜；猜中算命中率，最後加命中率 × 30", () => {
  const { g, room } = setup(8);
  g.onHostAction("next");
  const c = g.cur;
  const off = g.room.activePlayerIds().filter((id) => id !== c.thrower && !c.sweepers.includes(id));
  g.onPlayerAction(c.sweepers[0], "predict", { throwId: g.throwId, pick: 50 });
  assert.equal(g.preds.size, 0);
  g.onPlayerAction(off[0], "predict", { throwId: g.throwId, pick: 50 });
  g.onPlayerAction(off[1], "predict", { throwId: g.throwId, pick: 15 });
  throwNow(g);
  g.onPlayerAction(off[2], "predict", { throwId: g.throwId, pick: 50 });
  assert.equal(g.preds.size, 2, "出手後鎖定");
  report(g, 0, 27);
  assert.equal(g.lastPreds.get(off[0]).hit, true);
  assert.equal(g.lastPreds.get(off[1]).hit, false);
  const before = room.getPlayer(off[0]).score;
  g.finish();
  assert.equal(room.getPlayer(off[0]).score - before, 30);
  assert.equal(g.phase, "final");
  g.dispose();
});

test("即時通道：只有投手送瞄準、只有擦冰員在滑行時送擦冰，數值夾在範圍內", () => {
  const { g } = setup(6);
  g.onHostAction("next");
  const c = g.cur;
  assert.equal(g.streamFilter(c.sweepers[0], { kind: "aim", a: 1 }), null);
  assert.deepEqual(g.streamFilter(c.thrower, { kind: "aim", a: 99, spin: 1 }), { kind: "aim", throwId: g.throwId, a: 7, spin: true });
  assert.equal(g.streamFilter(c.sweepers[0], { kind: "sweep", p: 1, d: 0 }), null, "還沒出手");
  throwNow(g);
  const s = g.streamFilter(c.sweepers[0], { kind: "sweep", p: 5, d: -3, cool: 0 });
  assert.equal(s.p, 1);
  assert.equal(s.d, -1);
  assert.equal(g.streamFilter(c.thrower, { kind: "sweep", p: 1, d: 0 }), null, "投手不能擦");
  assert.equal(g.streamFilter(c.sweepers[0], { kind: "sweep", p: "x", d: 0 }), null);
  g.dispose();
});

test("大螢幕滑行中重整：重投同一顆（編號不變、冰壺回到出手前）", () => {
  const { g } = setup(4);
  g.onHostAction("next");
  const id = g.throwId;
  const thrower = g.cur.thrower;
  throwNow(g);
  g.onHostAction("redo", { throwId: id });
  assert.equal(g.phase, "aim");
  assert.equal(g.throwId, id);
  assert.equal(g.cur.thrower, thrower);
  g.dispose();
});

test("投手斷線：換同一投的擦冰員來投", () => {
  const { g, room } = setup(6);
  g.onHostAction("next");
  const c = g.cur;
  const old = c.thrower;
  room.setStatus(old, "offline");
  g.onPresenceChange();
  assert.ok(g.throwerTimer, "先等 10 秒");
  g.swapThrower();
  assert.notEqual(g.cur.thrower, old);
  assert.ok(g.cur.sweepers.includes(old));
  g.dispose();
});

test("2 人（每隊 1 人）也能玩：自己投 3 顆、自己擦；3 局後進最終", () => {
  const { g } = setup(2, { ends: 3 });
  g.onHostAction("next");
  assert.equal(g.order.length, 6);
  assert.ok(g.order.every((o) => o.sweepers.length === 1 && o.sweepers[0] === o.thrower));
  for (let e = 0; e < 3; e++) {
    playEnd(g);
    assert.equal(g.phase, "endScore");
    g.onHostAction("next");
  }
  assert.equal(g.phase, "final");
  assert.equal(g.final.teams.length, 2);
  g.dispose();
});

test("暫停：瞄準倒數停住、不能出手；繼續後恢復", () => {
  const { g } = setup(4);
  g.onHostAction("next");
  g.onHostAction("pause");
  throwNow(g);
  assert.equal(g.phase, "aim");
  assert.ok(g.pausedRemaining > 0);
  g.onHostAction("resume");
  throwNow(g);
  assert.equal(g.phase, "slide");
  g.dispose();
});

test("3 人個人賽：自己投自己擦——瞄準時是投手，出手後變擦冰員、不用冷卻", () => {
  const { g } = setup(3);
  assert.equal(g.teams.length, 3);
  g.onHostAction("next");
  assert.equal(g.order.length, 9);
  const me = g.cur.thrower;
  assert.equal(g.playerView(me).role, "thrower");
  assert.equal(g.streamFilter(me, { kind: "sweep", p: 1, d: 0 }), null, "出手前不能擦");
  const other = g.room.activePlayerIds().find((id) => id !== me);
  assert.equal(g.playerView(other).canPredict, true, "別人投時可以猜");
  throwNow(g);
  const v = g.playerView(me);
  assert.equal(v.role, "sweeper");
  assert.equal(v.soloSweep, true);
  assert.ok(g.streamFilter(me, { kind: "sweep", p: 1, d: 0 }));
  assert.equal(g.streamFilter(other, { kind: "sweep", p: 1, d: 0 }), null, "別隊不能擦");
  g.dispose();
});

test("4 人（2 人小隊）：只有 1 個擦冰員、不用冷卻；上一局投 2 顆的人下一局投 1 顆", () => {
  const { g } = setup(4);
  g.onHostAction("next");
  const count = (o) => o.reduce((m, x) => m.set(x.thrower, (m.get(x.thrower) || 0) + 1), new Map());
  const c1 = count(g.order);
  const c = g.cur;
  throwNow(g);
  assert.equal(g.playerView(c.sweepers[0]).soloSweep, true);
  report(g, 0, 27);
  g.afterSettled();
  playEnd(g);
  g.onHostAction("next");
  const c2 = count(g.order);
  for (const [pid, n] of c1) assert.equal(n + c2.get(pid), 3, "兩局加起來每人投 3 顆");
  g.dispose();
});

test("6 人（3 人小隊）：2 個擦冰員，照樣有冷卻", () => {
  const { g } = setup(6);
  g.onHostAction("next");
  const c = g.cur;
  throwNow(g);
  assert.equal(g.playerView(c.sweepers[0]).soloSweep, false);
  g.dispose();
});
