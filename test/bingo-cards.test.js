// 賓果 M2：手牌、保留／捨棄、手牌衝突、三選一、大富豪、行動階段、輔助牌
const test = require("node:test");
const assert = require("node:assert/strict");
const BingoGame = require("../server/games/bingo");
const B = require("../server/games/bingo/board");
const D = require("../server/games/bingo/deck");
const { fakeRoom, topCard } = require("./helpers");

function setup(t, ids = ["a", "b"]) {
  t.mock.timers.enable({ apis: ["setTimeout", "setImmediate", "Date"], now: 1_000_000 });
  const room = fakeRoom(ids);
  const g = new BingoGame(room, {});
  g.start();
  for (const id of ids) g.onPlayerAction(id, "ready", { on: true });
  t.mock.timers.tick(0);
  assert.equal(g.step, "draw");
  return { g, room, tick: (ms) => t.mock.timers.tick(ms), cur: g.turnPid, me: g.s.players.find((p) => p.id === g.turnPid) };
}
const drawWith = (g, spec) => {
  topCard(g, spec);
  g.onPlayerAction(g.turnPid, "draw", {});
};
// 跑完叫號停留，進到行動階段
function toAction(g, tick) {
  for (let k = 0; k < 40 && g.step !== "action"; k++) tick(250);
  assert.equal(g.step, "action");
}
const totalCards = (g) => g.s.deck.size + g.s.called.size + g.s.deck.discard.length + g.s.players.filter((p) => p.hand).length;

test("開局：每人發 1 張主動／防禦牌（不會發大富豪、全場事件）；牌堆 75 + 40 張", (t) => {
  const { g } = setup(t, ["a", "b", "c"]);
  for (const p of g.s.players) {
    assert.ok(p.hand, "每人都有 1 張");
    assert.notEqual(D.CARDS[p.hand].cat, "instant");
  }
  assert.equal(totalCards(g), 115);
});

test("抽到數字：叫號 → 行動階段；沒有可用的牌只給 3–5 秒", (t) => {
  const { g, tick, me } = setup(t);
  me.hand = null;
  drawWith(g, { type: "num" });
  assert.equal(g.step, "reveal");
  toAction(g, tick);
  const left = g.timerDue - Date.now();
  assert.ok(left >= 3000 && left <= 5000, `沒牌倒數 ${left}`);
  assert.equal(g.playerView(g.turnPid).canUse, false);
});

test("行動階段：有可用的牌 17 秒；大螢幕看不到倒數（不洩漏誰有牌）", (t) => {
  const { g, tick, me } = setup(t);
  me.hand = "wild";
  drawWith(g, { type: "num" });
  toAction(g, tick);
  assert.equal(g.timerDue - Date.now(), 17000);
  assert.equal(g.playerView(me.id).canUse, true);
  assert.equal(g.screenView().timerDue, null);
  assert.ok(!JSON.stringify(g.screenView()).includes('"hand"'));
  tick(17000);
  assert.notEqual(g.turnPid, me.id);
  assert.equal(me.hand, "wild"); // 沒用就留著
});

test("手上沒牌抽到功能牌：保留 → 進手牌＋停 1.5 秒＋補抽號碼", (t) => {
  const { g, tick, me } = setup(t);
  me.hand = null;
  const called = g.s.called.size;
  drawWith(g, { type: "fn", kind: "callNum" });
  assert.equal(g.step, "choose");
  const v = g.playerView(me.id);
  assert.equal(v.pending.type, "keep");
  assert.equal(v.pending.card.kind, "callNum");
  assert.equal(g.screenView().fnNote.tycoon, false); // 大螢幕只知道「抽到功能牌」
  assert.ok(!JSON.stringify(g.screenView()).includes("callNum"));
  g.onPlayerAction(me.id, "choose", { keep: true });
  assert.equal(me.hand, "callNum");
  assert.equal(g.step, "stow"); // 12-10：選完先停 1.5 秒
  tick(1500);
  assert.equal(g.step, "reveal");
  assert.equal(g.s.called.size, called + 1);
});

test("保留／捨棄 17 秒逾時：保留（決定 #11）", (t) => {
  const { g, tick, me } = setup(t);
  me.hand = null;
  drawWith(g, { type: "fn", kind: "wild" });
  tick(16999);
  assert.equal(g.step, "choose");
  tick(1);
  assert.equal(me.hand, "wild");
});

test("捨棄（規則 B）：牌進棄牌堆，照常補抽 1 個號碼，不會三選一", (t) => {
  const { g, tick, me } = setup(t);
  me.hand = null;
  const base = totalCards(g);
  const called = g.s.called.size;
  drawWith(g, { type: "fn", kind: "prophecy" });
  g.onPlayerAction(me.id, "choose", { keep: false });
  assert.equal(g.step, "stow"); // 12-10：選完先停 1.5 秒
  tick(1500);
  assert.equal(g.step, "reveal");
  assert.equal(g.s.deck.discard.at(-1).kind, "prophecy");
  assert.equal(g.s.called.size, called + 1);
  assert.equal(g.s.calls.at(-1).source, "draw");
  assert.equal(totalCards(g), base);
});

// 走到行動階段並丟手牌換三選一
function toTrade(t, hand) {
  const ctx = setup(t);
  ctx.me.hand = hand;
  drawWith(ctx.g, { type: "num" });
  toAction(ctx.g, ctx.tick);
  return ctx;
}

test("行動階段丟牌換三選一（規則 B）：選的叫號、另外 2 個洗回；丟的牌進棄牌堆、大螢幕公開", (t) => {
  const { g, me } = toTrade(t, "prophecy");
  const base = totalCards(g);
  const v = g.playerView(me.id);
  assert.equal(v.canTrade, true);
  assert.equal(g.timerDue - Date.now(), 17000); // 有牌就有 17 秒
  g.onPlayerAction(me.id, "trade", {});
  assert.equal(me.hand, null);
  assert.equal(g.s.deck.discard.at(-1).kind, "prophecy");
  assert.equal(g.screenView().used.kind, "prophecy");
  assert.equal(g.step, "used"); // 12-10：丟牌後先停 1.5 秒
  assert.equal(g.screenView().used.trade, true);
  t.mock.timers.tick(1500);
  const p = g.playerView(me.id).pending;
  assert.equal(p.type, "pick3");
  assert.equal(p.nums.length, 3);
  assert.equal(p.marks.length, 3);
  for (const m of p.marks) assert.ok(["line", "listen", "on", "off"].includes(m));
  g.onPlayerAction(me.id, "choose", { n: 999 }); // 不在選項裡：沒用
  assert.equal(g.step, "choose");
  g.onPlayerAction(me.id, "choose", { n: p.nums[1] });
  assert.ok(g.s.called.has(p.nums[1]));
  assert.ok(!g.s.called.has(p.nums[0]) && !g.s.called.has(p.nums[2]));
  assert.ok(g.s.deck.cards.some((c) => c.n === p.nums[0]));
  assert.equal(g.s.calls.at(-1).source, "pick3");
  assert.equal(totalCards(g), base);
});

test("沒手牌不能三選一；別人的回合也不行", (t) => {
  const { g, me } = toTrade(t, null);
  assert.equal(g.playerView(me.id).canTrade, false);
  g.onPlayerAction(me.id, "trade", {});
  assert.equal(g.step, "action");
  const other = g.s.players.find((p) => p.id !== me.id);
  other.hand = "wild";
  g.onPlayerAction(other.id, "trade", {});
  assert.equal(other.hand, "wild");
});

test("三選一 17 秒逾時：隨機選一個", (t) => {
  const { g, tick, me } = toTrade(t, "double");
  g.onPlayerAction(me.id, "trade", {});
  tick(1500);
  const nums = g.playerView(me.id).pending.nums;
  tick(16999);
  assert.equal(g.step, "choose");
  tick(1);
  assert.equal(g.step, "reveal");
  assert.equal(nums.filter((n) => g.s.called.has(n)).length, 1);
});

test("三選一標記：叫了就連線 line、會聽牌 listen、盤上有 on、沒有 off", (t) => {
  const { g, me } = setup(t);
  const called = new Set();
  const b = me.board;
  // 第一列前 3 格當作叫過
  for (const i of [0, 1, 2]) called.add(b[i].n);
  g.s.called = called;
  assert.equal(g.numMark(me, b[3].n), "listen"); // 第一列只差第 5 格
  called.add(b[3].n);
  assert.equal(g.numMark(me, b[4].n), "line");
  assert.equal(g.numMark(me, b[24].n), "on");
  const off = [...Array(75)].map((_, i) => i + 1).find((n) => !b.some((c) => c.n === n));
  assert.equal(g.numMark(me, off), "off");
});

test("手牌衝突：留新牌 → 舊牌進棄牌堆＋補抽；逾時留舊牌 → 新牌捨棄＋補抽（規則 B）", (t) => {
  const { g, tick, me } = setup(t);
  me.hand = "wild";
  drawWith(g, { type: "fn", kind: "callNum" });
  const v = g.playerView(me.id).pending;
  assert.equal(v.type, "conflict");
  assert.equal(v.old.kind, "wild");
  assert.equal(v.card.kind, "callNum");
  g.onPlayerAction(me.id, "choose", { keepNew: "yes" }); // 型別不對：沒用
  assert.equal(g.step, "choose");
  g.onPlayerAction(me.id, "choose", { keepNew: true });
  assert.equal(me.hand, "callNum");
  assert.equal(g.s.deck.discard.at(-1).kind, "wild");
  assert.equal(g.step, "stow"); // 12-10：選完先停 1.5 秒
  tick(1500);
  assert.equal(g.step, "reveal");

  // 下一位：逾時
  tick(20000);
  for (let k = 0; k < 100 && g.step !== "draw"; k++) tick(250);
  const me2 = g.s.players.find((p) => p.id === g.turnPid);
  me2.hand = "prophecy";
  drawWith(g, { type: "fn", kind: "double" });
  tick(16999);
  assert.equal(g.step, "choose");
  tick(1);
  assert.equal(me2.hand, "prophecy");
  assert.equal(g.s.deck.discard.at(-1).kind, "double");
  assert.equal(g.step, "stow"); // 12-10：選完先停 1.5 秒
  tick(1500);
  assert.equal(g.step, "reveal");
  assert.equal(g.s.calls.at(-1).source, "draw");
});

test("大富豪：翻 5 選 3 叫號，再補抽 1 個（共 4 個）；大螢幕知道是大富豪", (t) => {
  const { g, me } = setup(t);
  const hand = me.hand;
  drawWith(g, { type: "fn", kind: "tycoon" });
  assert.equal(me.hand, hand, "大富豪不進手牌");
  const p = g.playerView(me.id).pending;
  assert.equal(p.type, "tycoon");
  assert.equal(p.nums.length, 5);
  assert.equal(p.k, 3);
  assert.equal(g.screenView().fnNote.tycoon, true);
  g.onPlayerAction(me.id, "choose", { picks: [p.nums[0], p.nums[0], p.nums[1]] }); // 重複：沒用
  assert.equal(g.step, "choose");
  g.onPlayerAction(me.id, "choose", { picks: [p.nums[0], p.nums[2], p.nums[4]] });
  assert.equal(g.step, "reveal");
  assert.equal(g.lastCalls.length, 4);
  for (const n of [p.nums[0], p.nums[2], p.nums[4]]) assert.ok(g.s.called.has(n));
  assert.equal(g.s.calls.filter((c) => c.source === "tycoon").length, 3);
  assert.equal(totalCards(g), 115); // 大富豪進棄牌堆，總數不變
});

test("超級外卡：蓋在未蓋章的格子；大螢幕顯示用了什麼牌、不顯示位置", (t) => {
  const { g, tick, me } = setup(t);
  me.hand = "wild";
  drawWith(g, { type: "num" });
  toAction(g, tick);
  g.onPlayerAction(me.id, "use", { cell: B.FREE }); // FREE 已蓋章：沒用
  assert.equal(me.hand, "wild");
  g.onPlayerAction(me.id, "use", { cell: 3 });
  assert.equal(me.board[3].stamped, true);
  assert.equal(me.board[3].wild, true);
  assert.equal(me.hand, null);
  assert.equal(g.step, "used");
  const sv = g.screenView();
  assert.equal(sv.used.kind, "wild");
  assert.equal(sv.used.by.id, me.id);
  assert.ok(!JSON.stringify(sv).includes('"cell"'));
  tick(2500);
  assert.equal(g.step, "draw");
  assert.notEqual(g.turnPid, me.id);
});

test("指定數字：叫一個還沒叫過的號碼，然後換人（不再有行動）", (t) => {
  const { g, tick, me } = setup(t);
  me.hand = "callNum";
  drawWith(g, { type: "num" });
  toAction(g, tick);
  const already = g.s.calls[0].n;
  g.onPlayerAction(me.id, "use", { n: already }); // 已叫過：沒用
  g.onPlayerAction(me.id, "use", { n: 0 });
  g.onPlayerAction(me.id, "use", { n: 2.5 });
  assert.equal(me.hand, "callNum");
  const n = [...Array(75).keys()].map((i) => i + 1).find((x) => !g.s.called.has(x));
  g.onPlayerAction(me.id, "use", { n });
  assert.ok(g.s.called.has(n));
  assert.equal(g.s.calls.at(-1).source, "callNum");
  assert.ok(!g.s.deck.cards.some((c) => c.type === "num" && c.n === n));
  assert.equal(g.screenView().used.n, n);
  tick(3500);
  assert.equal(g.step, "draw");
  assert.notEqual(g.turnPid, me.id);
});

test("預言：只有自己看到牌堆頂 3 張，不改順序；5 秒後換人", (t) => {
  const { g, tick, me } = setup(t);
  me.hand = "prophecy";
  drawWith(g, { type: "num" });
  toAction(g, tick);
  const top3 = g.s.deck.cards.slice(-3).reverse().map((c) => c.n ?? c.kind);
  g.onPlayerAction(me.id, "use", {});
  const seen = g.playerView(me.id).prophecy.map((c) => c.n ?? c.fn.kind);
  assert.deepEqual(seen, top3);
  const other = g.s.players.find((p) => p.id !== me.id).id;
  assert.equal(g.playerView(other).prophecy, null);
  assert.ok(!JSON.stringify(g.screenView()).includes("prophecy\":["));
  assert.equal(g.screenView().used.kind, "prophecy");
  tick(5000);
  assert.equal(g.step, "draw");
  // 下一位抽到的就是預言看到的第一張
  const next = g.s.deck.cards.at(-1);
  assert.equal(next.n ?? next.kind, top3[0]);
});

test("連抽：再抽一張；抽完直接換人，不會再有行動階段", (t) => {
  const { g, tick, me } = setup(t);
  me.hand = "double";
  drawWith(g, { type: "num" });
  toAction(g, tick);
  const before = g.s.called.size;
  topCard(g, { type: "num" });
  g.onPlayerAction(me.id, "use", {});
  assert.equal(me.hand, null);
  assert.equal(g.step, "used"); // 12-10：先停 1.5 秒顯示「使用了連抽」
  assert.equal(g.s.called.size, before);
  tick(1500);
  assert.equal(g.step, "reveal");
  assert.equal(g.s.called.size, before + 1);
  assert.equal(g.screenView().used.kind, "double");
  tick(3500);
  assert.equal(g.step, "draw");
  assert.notEqual(g.turnPid, me.id);
});

test("連抽抽到功能牌：一樣走保留／捨棄，之後換人", (t) => {
  const { g, tick, me } = setup(t);
  me.hand = "double";
  drawWith(g, { type: "num" });
  toAction(g, tick);
  topCard(g, { type: "fn", kind: "wild" });
  g.onPlayerAction(me.id, "use", {});
  tick(1500);
  assert.equal(g.playerView(me.id).pending.type, "keep"); // 連抽已經用掉，手上沒牌
  g.onPlayerAction(me.id, "choose", { keep: true });
  assert.equal(me.hand, "wild");
  tick(1500); // 停頓
  tick(3500); // 叫號停留
  assert.equal(g.step, "draw");
  assert.notEqual(g.turnPid, me.id);
});

test("行動階段可以提早結束；不是自己回合不能用牌", (t) => {
  const { g, tick, me } = setup(t);
  me.hand = "wild";
  const other = g.s.players.find((p) => p.id !== me.id);
  other.hand = "wild";
  drawWith(g, { type: "num" });
  toAction(g, tick);
  g.onPlayerAction(other.id, "use", { cell: 0 });
  assert.equal(other.hand, "wild");
  g.onPlayerAction(other.id, "endAction", {});
  assert.equal(g.step, "action");
  g.onPlayerAction(me.id, "endAction", {});
  assert.equal(g.step, "draw");
  assert.equal(me.hand, "wild");
});

test("主持人「下一步」：選擇中套用預設值、行動中換人", (t) => {
  const { g, tick, me } = setup(t);
  me.hand = null;
  drawWith(g, { type: "fn", kind: "callNum" });
  g.onHostAction("next");
  assert.equal(me.hand, "callNum"); // 預設保留
  assert.equal(g.step, "stow");
  g.onHostAction("next"); // 停頓 → 補抽叫號（12-10）
  assert.equal(g.step, "reveal");
  g.onHostAction("next"); // 叫號停留 → 行動
  assert.equal(g.step, "action");
  g.onHostAction("next");
  assert.equal(g.step, "draw");
  assert.notEqual(g.turnPid, me.id);
});

test("輪到的人選擇中被移出：號碼洗回牌堆、牌不會消失", (t) => {
  const { g, me } = setup(t, ["a", "b", "c"]);
  me.hand = "wild";
  drawWith(g, { type: "num" });
  for (let k = 0; k < 40 && g.step !== "action"; k++) t.mock.timers.tick(250);
  const base = totalCards(g);
  g.onPlayerAction(me.id, "trade", {}); // 丟牌進三選一（3 個號碼在手上）
  t.mock.timers.tick(1500);
  assert.equal(g.playerView(me.id).pending.type, "pick3");
  g.onPlayerRemoved(me.id);
  assert.equal(g.step, "draw");
  assert.equal(g.pending, null);
  assert.equal(totalCards(g), base);
});

test("選擇中斷線：1.5 秒就套用預設值", (t) => {
  const { g, room, tick, me } = setup(t);
  me.hand = null;
  drawWith(g, { type: "fn", kind: "wild" });
  room.setStatus(me.id, "away");
  g.onPresenceChange();
  tick(1500);
  assert.equal(me.hand, "wild");
});

test("暫停中不能選、不能用牌", (t) => {
  const { g, me } = setup(t);
  me.hand = null;
  drawWith(g, { type: "fn", kind: "wild" });
  g.onHostAction("pause");
  g.onPlayerAction(me.id, "choose", { keep: true });
  assert.equal(me.hand, null);
  g.onHostAction("resume");
  g.onPlayerAction(me.id, "choose", { keep: true });
  assert.equal(me.hand, "wild");
});
