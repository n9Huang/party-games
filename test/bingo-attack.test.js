// 賓果 M3：攻擊與防禦（偷取、重置、透視 ← 抵擋、反制）＋防禦牌換三選一（M3-6）
const test = require("node:test");
const assert = require("node:assert/strict");
const BingoGame = require("../server/games/bingo");
const B = require("../server/games/bingo/board");
const E = require("../server/games/bingo/cards");
const { fakeRoom, topCard } = require("./helpers");

const total = (g) => g.s.deck.size + g.s.called.size + g.s.deck.discard.length + g.s.players.filter((p) => p.hand).length;

// 開到「攻擊者的行動階段」：攻擊者拿 attackCard、被攻擊者拿 defenseCard；被攻擊者盤上先叫到 3 格並蓋章（可以偷）
function setup(t, attackCard, defenseCard = null, ids = ["a", "b"]) {
  t.mock.timers.enable({ apis: ["setTimeout", "setImmediate", "Date"], now: 1_000_000 });
  const room = fakeRoom(ids);
  const g = new BingoGame(room, {});
  g.start();
  for (const id of ids) g.onPlayerAction(id, "ready", { on: true });
  t.mock.timers.tick(0);
  const tick = (ms) => t.mock.timers.tick(ms);
  const me = E.player(g.s, g.turnPid);
  const foe = g.s.players.find((p) => p.id !== me.id);
  // 牌數守恆：直接改手牌前先把原本的手牌放回棄牌堆
  for (const p of [me, foe]) if (p.hand) g.s.deck.discard.push({ type: "fn", kind: p.hand });
  me.hand = null;
  foe.hand = null;
  const base = total(g);
  for (const i of [0, 1, 2]) {
    E.callNumber(g.s, foe.board[i].n, foe.id, "draw");
    foe.board[i].stamped = true;
  }
  topCard(g, { type: "num" });
  g.onPlayerAction(me.id, "draw", {});
  for (let k = 0; k < 40 && g.step !== "action"; k++) tick(250);
  assert.equal(g.step, "action");
  me.hand = attackCard;
  foe.hand = defenseCard;
  // 改手牌是測試作弊，牌總數要扣掉（基準 + 新給的牌）
  const extra = (attackCard ? 1 : 0) + (defenseCard ? 1 : 0);
  return { g, room, tick, me, foe, expectTotal: base + extra };
}

test("偷取：沒擋 → 攻擊者挑格 → 放章；被偷的格子章消失、號碼換掉", (t) => {
  const { g, tick, me, foe, expectTotal } = setup(t, "steal");
  const v = g.playerView(me.id);
  assert.equal(v.canUse, true);
  assert.deepEqual(v.targets.map((x) => [x.id, x.ok]), [[foe.id, true]]);
  g.onPlayerAction(me.id, "use", { target: foe.id });
  assert.equal(g.step, "attack");
  assert.equal(g.attack.step, "respond");
  assert.equal(me.hand, null);
  // 回應時間：大螢幕和被攻擊者都有 5 秒倒數，被攻擊者沒有防禦牌也一樣
  assert.equal(g.timerDue - Date.now(), 5000);
  assert.equal(g.screenView().attack.step, "respond");
  assert.equal(g.playerView(foe.id).attackMe.role, "respond");
  assert.equal(g.playerView(foe.id).attackMe.canDefend, false);
  tick(5000);
  assert.equal(g.attack.step, "pick");
  const pv = g.playerView(me.id).attackMe;
  assert.equal(pv.role, "pick");
  // 秘密資訊：沒叫到的格子不送號碼
  for (const [i, c] of pv.cells.entries()) {
    if (c.free) continue;
    if (c.ok) assert.equal(c.n, foe.board[i].n);
    else assert.equal(c.n, null);
  }
  const old = foe.board[1].n;
  const bad = pv.cells.findIndex((c) => !c.ok && !c.free); // 不能偷的格子（抽到的號碼剛好在他盤上時，第 5 格也可能可以偷）
  g.onPlayerAction(me.id, "pickCells", { cells: [bad] }); // 不能偷的格子：沒用
  assert.equal(g.attack.step, "pick");
  g.onPlayerAction(me.id, "pickCells", { cells: [1] });
  assert.equal(g.attack.step, "place");
  assert.equal(foe.board[1].stamped, false);
  assert.notEqual(foe.board[1].n, old);
  assert.ok(!g.s.called.has(foe.board[1].n));
  const free = B.unstampedCells(me.board)[0];
  g.onPlayerAction(me.id, "place", { cell: free });
  assert.equal(me.board[free].stamped, true);
  assert.equal(me.board[free].wild, true);
  assert.equal(g.attack.step, "result");
  const sv = g.screenView().attack;
  assert.equal(sv.result, "hit");
  assert.equal(sv.gotStamps, 1);
  assert.deepEqual(sv.board.cells, [1]);
  assert.ok(!JSON.stringify(sv.board).match(/"n"/), "大螢幕結果不能有號碼");
  assert.equal(me.stats.steals, 1);
  tick(3000);
  assert.equal(g.turnPid, foe.id);
  assert.equal(total(g), expectTotal);
});

test("回應時間不能提早結束（按了不擋也要等 5 秒）", (t) => {
  const { g, tick, me, foe } = setup(t, "steal");
  g.onPlayerAction(me.id, "use", { target: foe.id });
  g.onPlayerAction(foe.id, "defend", { card: "none" });
  assert.equal(g.attack.step, "respond");
  tick(4900);
  assert.equal(g.attack.step, "respond");
  tick(100);
  assert.equal(g.attack.step, "pick");
});

test("抵擋：攻擊無效，兩張牌都進棄牌堆；結果才公開是哪張防禦牌", (t) => {
  const { g, tick, me, foe, expectTotal } = setup(t, "steal", "block");
  g.onPlayerAction(me.id, "use", { target: foe.id });
  assert.equal(g.playerView(foe.id).attackMe.canDefend, true);
  g.onPlayerAction(foe.id, "defend", { card: "block" });
  assert.equal(g.screenView().attack.defense, null); // 回應中不公開
  tick(5000);
  assert.equal(g.attack.result, "blocked");
  assert.equal(g.screenView().attack.defense.kind, "block");
  assert.equal(foe.hand, null);
  assert.equal(foe.stats.defended, 1);
  assert.ok(foe.board[0].stamped && foe.board[1].stamped && foe.board[2].stamped);
  tick(3000);
  assert.equal(total(g), expectTotal);
});

test("反制偷取：防守方挑攻擊者兩格、得兩個章", (t) => {
  const { g, tick, me, foe, expectTotal } = setup(t, "steal", "counter");
  for (const i of [3, 4, 5]) {
    E.callNumber(g.s, me.board[i].n, me.id, "draw");
    me.board[i].stamped = true;
  }
  g.onPlayerAction(me.id, "use", { target: foe.id });
  g.onPlayerAction(foe.id, "defend", { card: "counter" });
  tick(5000);
  assert.equal(g.attack.step, "pick");
  assert.equal(g.attack.actor, foe.id);
  assert.equal(g.timerDue - Date.now(), 10000);
  const pv = g.playerView(foe.id).attackMe;
  assert.equal(pv.k, 2);
  g.onPlayerAction(foe.id, "pickCells", { cells: [3] }); // 要挑 2 格
  assert.equal(g.attack.step, "pick");
  g.onPlayerAction(foe.id, "pickCells", { cells: [3, 4] });
  assert.equal(g.attack.step, "place");
  assert.equal(me.board[3].stamped, false);
  assert.equal(me.board[4].stamped, false);
  const free = B.unstampedCells(foe.board);
  g.onPlayerAction(foe.id, "place", { cell: free[0] });
  assert.equal(g.attack.step, "place"); // 還有 1 個
  g.onPlayerAction(foe.id, "place", { cell: free[1] });
  assert.equal(g.attack.result, "countered");
  assert.equal(foe.stats.steals, 2);
  tick(3000);
  assert.equal(total(g), expectTotal);
});

test("偷取逾時：系統隨機挑格、隨機放章", (t) => {
  const { g, tick, me, foe } = setup(t, "steal");
  const myStamps = me.board.filter((c) => c.stamped).length;
  const foeNums = foe.board.map((c) => c.n); // 抽到的號碼剛好在他盤上時，不只前 3 格可以偷
  g.onPlayerAction(me.id, "use", { target: foe.id });
  tick(5000);
  tick(15000);
  assert.equal(g.attack.step, "place");
  assert.equal(foe.board.filter((c, i) => c.n !== foeNums[i]).length, 1, "被偷走 1 格（號碼換掉）");
  tick(17000);
  assert.equal(g.attack.step, "result");
  assert.equal(me.board.filter((c) => c.stamped).length, myStamps + 1);
});

test("重置：沒擋打亂對方；選自己不跑回應；反制改打亂攻擊者", (t) => {
  {
    const { g, tick, me, foe } = setup(t, "reset");
    const v = g.playerView(me.id);
    assert.deepEqual(v.targets.map((x) => x.self), [true, false]); // 自己排第一個
    const nums = (b) => b.map((c) => c.n).filter((n) => n !== null).sort((x, y) => x - y).join();
    const before = nums(foe.board);
    g.onPlayerAction(me.id, "use", { target: foe.id });
    tick(5000);
    assert.equal(g.attack.result, "hit");
    assert.equal(foe.board[12].n, null); // FREE 不動
    assert.equal(nums(foe.board), before); // 號碼不變（只換位置）
    assert.ok(g.screenView().attack.board);
    t.mock.timers.reset();
  }
  {
    const { g, me } = setup(t, "reset");
    g.onPlayerAction(me.id, "use", { target: me.id });
    assert.equal(g.attack.step, "result"); // 自己：直接結果
    t.mock.timers.reset();
  }
  {
    const { g, tick, me, foe } = setup(t, "reset", "counter");
    const mine = me.board.map((c) => c.n).join();
    let changed = false;
    g.onPlayerAction(me.id, "use", { target: foe.id });
    g.onPlayerAction(foe.id, "defend", { card: "counter" });
    tick(5000);
    assert.equal(g.attack.result, "countered");
    changed = me.board.map((c) => c.n).join() !== mine;
    assert.ok(changed, "攻擊者的盤面應該被打亂");
  }
});

test("透視：只有看的人拿得到盤面（含號碼）；反制改成防守方看", (t) => {
  {
    const { g, tick, me, foe } = setup(t, "peek");
    g.onPlayerAction(me.id, "use", { target: foe.id });
    tick(5000);
    assert.equal(g.attack.step, "peek");
    const pv = g.playerView(me.id).attackMe;
    assert.equal(pv.role, "peek");
    assert.equal(pv.cells[0].n, foe.board[0].n);
    assert.equal(g.playerView(foe.id).attackMe, null);
    const hidden = foe.board.find((c) => c.n !== null && !g.s.called.has(c.n)).n; // 還沒叫過的號碼（叫過的本來就公開）
    assert.ok(!JSON.stringify(g.screenView()).includes(`"n":${hidden},`));
    tick(5000);
    assert.equal(g.attack.result, "hit");
    t.mock.timers.reset();
  }
  {
    const { g, tick, me, foe } = setup(t, "peek", "counter");
    g.onPlayerAction(me.id, "use", { target: foe.id });
    g.onPlayerAction(foe.id, "defend", { card: "counter" });
    tick(5000);
    assert.equal(g.attack.actor, foe.id);
    assert.equal(g.playerView(foe.id).attackMe.cells[0].n, me.board[0].n);
  }
});

test("被攻擊者斷線：回應只等 1.5 秒、視為不擋", (t) => {
  const { g, room, tick, me, foe } = setup(t, "steal", "block");
  room.setStatus(foe.id, "offline");
  g.onPresenceChange();
  g.onPlayerAction(me.id, "use", { target: foe.id });
  assert.equal(g.timerDue - Date.now(), 1500);
  tick(1500);
  assert.equal(g.attack.step, "pick");
  assert.equal(foe.hand, "block"); // 沒用到
});

test("沒有可偷格子的人不能選；沒人能偷就不能出偷取", (t) => {
  const { g, me, foe } = setup(t, "steal");
  for (const c of foe.board) c.stamped = false;
  g.s.called.clear();
  const v = g.playerView(me.id);
  assert.equal(v.canUse, false);
  g.onPlayerAction(me.id, "use", { target: foe.id });
  assert.equal(g.step, "action");
  assert.equal(me.hand, "steal");
});

test("攻擊中有人按賓果：直接結束，攻擊作廢", (t) => {
  const { g, me, foe } = setup(t, "steal");
  g.onPlayerAction(me.id, "use", { target: foe.id });
  for (const i of [3, 4]) foe.board[i].stamped = true; // 第一列 0–4 連線
  g.onPlayerAction(foe.id, "bingo", {});
  assert.equal(g.phase, "final");
  assert.equal(g.screenView().attack, null);
});

test("被攻擊者中途被移出：攻擊作廢、換下一位", (t) => {
  const { g, tick, me, foe } = setup(t, "steal", null, ["a", "b", "c"]);
  g.onPlayerAction(me.id, "use", { target: foe.id });
  g.onPlayerRemoved(foe.id);
  assert.equal(g.attack.result, "gone");
  tick(3000);
  assert.notEqual(g.turnPid, me.id);
});

test("防禦牌換三選一（M3-6）：牌用掉、選號叫號、回合結束；大螢幕公開", (t) => {
  const { g, tick, me, expectTotal } = setup(t, "block");
  assert.equal(g.playerView(me.id).canUse, true);
  g.onPlayerAction(me.id, "use", {});
  assert.equal(me.hand, null);
  assert.equal(g.step, "used"); // 12-10：先停 1.5 秒
  tick(1500);
  assert.equal(g.step, "choose");
  assert.equal(g.playerView(me.id).pending.type, "pick3");
  const sv = g.screenView();
  assert.equal(sv.used.kind, "block");
  assert.equal(sv.fnNote.trade, true);
  const n = g.pending.nums[0];
  g.onPlayerAction(me.id, "choose", { n });
  assert.ok(g.s.called.has(n));
  tick(3500);
  assert.notEqual(g.turnPid, me.id); // 直接換人，不會再有行動階段
  assert.equal(total(g), expectTotal);
});
