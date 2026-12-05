// 賓果規則檔（board／deck／cards）的測試：純邏輯，不碰計時和連線
const test = require("node:test");
const assert = require("node:assert/strict");
const B = require("../server/games/bingo/board");
const { Deck, CARDS, isActiveCard, isDefenseCard } = require("../server/games/bingo/deck");
const E = require("../server/games/bingo/cards");
const { mulberry32 } = require("./helpers");

const rng = () => mulberry32(12345);
const nums = (board) => board.filter((c) => c.n !== null).map((c) => c.n);

test("盤面：25 格、中間 FREE、24 個不重複的 1–75", () => {
  const b = B.createBoard(rng());
  assert.equal(b.length, 25);
  assert.equal(b[B.FREE].n, null);
  assert.equal(b[B.FREE].stamped, true);
  const ns = nums(b);
  assert.equal(ns.length, 24);
  assert.equal(new Set(ns).size, 24);
  assert.ok(ns.every((n) => n >= 1 && n <= 75));
});

test("盤面：FREE 不能互換；一般格可以", () => {
  const b = B.createBoard(rng());
  const [a0, a1] = [b[0].n, b[1].n];
  assert.equal(B.swapCells(b, 0, B.FREE), false);
  assert.equal(B.swapCells(b, 0, 0), false);
  assert.equal(B.swapCells(b, 0, 99), false);
  assert.equal(B.swapCells(b, 0, 1), true);
  assert.deepEqual([b[0].n, b[1].n], [a1, a0]);
});

test("盤面：打亂後 FREE 不動、章跟著格子走、號碼不變", () => {
  const b = B.createBoard(rng());
  b[3].stamped = true;
  const stampedN = b[3].n;
  const before = nums(b).sort((x, y) => x - y);
  B.shuffleBoard(b, rng());
  assert.equal(b[B.FREE].n, null);
  assert.deepEqual(nums(b).sort((x, y) => x - y), before);
  assert.equal(b.find((c) => c.n === stampedN).stamped, true);
  assert.equal(b.filter((c) => c.stamped).length, 2); // FREE + 那一格
});

test("連線：12 條；已蓋章連線、聽牌（含外卡章）", () => {
  assert.equal(B.LINES.length, 12);
  const b = B.createBoard(rng());
  const called = new Set();
  // 第一列叫到 4 格 → 聽牌
  [0, 1, 2, 3].forEach((i) => called.add(b[i].n));
  assert.equal(B.isListening(b, called, 1), true);
  assert.equal(B.effectiveLines(b, called), 0);
  // 第 5 格用外卡章 → 有效連線，已經不是聽牌
  b[4].stamped = b[4].wild = true;
  assert.equal(B.effectiveLines(b, called), 1);
  assert.equal(B.isListening(b, called, 1), false);
  // 但「已蓋章」只有外卡那格，還不能喊賓果
  assert.equal(B.stampedLines(b), 0);
  [0, 1, 2, 3].forEach((i) => (b[i].stamped = true));
  assert.equal(B.stampedLines(b), 1);
});

test("連線：中間十字（含 FREE）、2 條線聽牌", () => {
  const b = B.createBoard(rng());
  const called = new Set();
  [10, 11, 13, 14].forEach((i) => called.add(b[i].n)); // 第 3 列（含 FREE）完成
  assert.equal(B.effectiveLines(b, called), 1);
  [2, 7, 17].forEach((i) => called.add(b[i].n)); // 第 3 欄差 22
  assert.equal(B.isListening(b, called, 2), true);
});

test("偷取清單：有效格（叫到或外卡），不含 FREE", () => {
  const b = B.createBoard(rng());
  const called = new Set([b[0].n]);
  b[5].stamped = b[5].wild = true;
  assert.deepEqual(B.stealableCells(b, called), [0, 5]);
});

test("牌堆：預設 115 張＝75 數字＋40 功能牌，比例照 CARDS.count", () => {
  const d = new Deck(rng());
  assert.equal(d.size, 115);
  assert.equal(d.numbersLeft(), 75);
  for (const [kind, def] of Object.entries(CARDS)) {
    assert.equal(d.cards.filter((c) => c.kind === kind).length, def.count, kind);
    assert.equal(def.count, def.spec * 2, kind + " 是規格 ×2");
  }
});

test("牌堆：自訂組合；空組合＝只有數字牌", () => {
  assert.equal(new Deck(rng(), {}).size, 75);
  assert.equal(new Deck(rng(), { wild: 3 }).size, 78);
});

test("補抽數字：遇到功能牌洗回牌堆，總張數不變、不會抽到功能牌", () => {
  const d = new Deck(rng());
  for (let k = 0; k < 75; k++) {
    const c = d.drawNumber();
    assert.equal(c.type, "num");
    assert.equal(d.size, 115 - k - 1);
  }
  assert.equal(d.drawNumber(), null); // 只剩功能牌
  assert.equal(d.size, 40);
});

test("三選一／大富豪：抽 k 張數字；不夠就給剩下的", () => {
  const d = new Deck(rng(), { wild: 2 });
  assert.equal(d.drawNumbers(3).length, 3);
  d.drawNumbers(70);
  assert.equal(d.drawNumbers(5).length, 2);
});

test("開局發牌：只發主動／防禦牌，不發大富豪、全場事件", () => {
  const d = new Deck(rng());
  const dealable = Object.values(CARDS).filter((c) => c.cat !== "instant").reduce((k, c) => k + c.count, 0);
  assert.equal(dealable, 36); // 40 張扣掉大富豪 2、全場事件 2
  for (let k = 0; k < dealable; k++) {
    const c = d.dealStartCard();
    assert.ok(c && c.type === "fn");
    assert.notEqual(CARDS[c.kind].cat, "instant");
  }
  assert.equal(d.dealStartCard(), null);
});

test("牌的分類", () => {
  assert.ok(isActiveCard("steal") && isActiveCard("wild") && isActiveCard("peek"));
  assert.ok(!isActiveCard("block") && !isActiveCard("tycoon"));
  assert.ok(isDefenseCard("block") && isDefenseCard("counter") && !isDefenseCard("wild"));
});

test("叫號：同號不重複、從牌堆拿掉、記錄誰叫的", () => {
  const s = E.createState(rng(), ["a", "b"], { dealStart: false });
  assert.equal(E.callNumber(s, 7, "a", "callNum"), true);
  assert.equal(E.callNumber(s, 7, "b", "draw"), false);
  assert.equal(s.calls.length, 1);
  assert.ok(!s.deck.cards.some((c) => c.type === "num" && c.n === 7));
});

test("開局發牌：createState 預設每人 1 張、不是立即牌", () => {
  const s = E.createState(rng(), ["a", "b", "c"]);
  for (const p of s.players) assert.ok(p.hand && CARDS[p.hand].cat !== "instant");
  assert.equal(s.deck.size, 115 - 3);
});

test("偷取：換上沒叫過、盤上沒有的號碼，章消失", () => {
  const s = E.createState(rng(), ["a", "b"], { dealStart: false });
  const t = E.player(s, "b");
  const n0 = t.board[0].n;
  E.callNumber(s, n0, "a", "draw");
  E.stampCell(s, "b", 0);
  assert.equal(E.canSteal(s, "b"), true);
  const nn = E.stealCell(s, "b", 0);
  assert.ok(nn && !s.called.has(nn));
  assert.equal(t.board.filter((c) => c.n === nn).length, 1);
  assert.equal(t.board[0].stamped, false);
  assert.equal(E.stealCell(s, "b", 0), null); // 已經不是有效格
  assert.equal(E.stealCell(s, "b", B.FREE), null);
});

test("偷取：沒有可偷的格子 → 不能偷", () => {
  const s = E.createState(rng(), ["a", "b"], { dealStart: false });
  assert.equal(E.canSteal(s, "b"), false);
});

test("外卡章：只能蓋在還沒蓋章的格子", () => {
  const s = E.createState(rng(), ["a"], { dealStart: false });
  assert.equal(E.placeWild(s, "a", B.FREE), false);
  assert.equal(E.placeWild(s, "a", 0), true);
  assert.equal(E.placeWild(s, "a", 0), false);
  assert.ok(E.player(s, "a").board[0].wild);
});

test("蓋章：叫到才蓋得上；按錯回傳 false", () => {
  const s = E.createState(rng(), ["a"], { dealStart: false });
  const p = E.player(s, "a");
  assert.equal(E.stampCell(s, "a", 0), false);
  E.callNumber(s, p.board[0].n, "a", "draw");
  assert.equal(E.stampCell(s, "a", 0), true);
});

test("全場事件交換手牌：手牌總組合不變", () => {
  const s = E.createState(rng(), ["a", "b", "c", "d"]);
  s.players[3].hand = null; // 沒牌的人也參與傳遞
  const before = s.players.map((p) => p.hand).sort();
  E.eventSwapHands(s);
  assert.deepEqual(s.players.map((p) => p.hand).sort(), before);
});

test("可以喊賓果的人：已蓋章連線達標", () => {
  const s = E.createState(rng(), ["a", "b"], { dealStart: false });
  const p = E.player(s, "a");
  [0, 1, 2, 3, 4].forEach((i) => E.callNumber(s, p.board[i].n, "a", "draw"));
  assert.deepEqual(E.bingoReady(s), []);
  [0, 1, 2, 3, 4].forEach((i) => E.stampCell(s, "a", i));
  assert.deepEqual(E.bingoReady(s).map((x) => x.id), ["a"]);
});

test("聽牌人數：只算還沒結束的人", () => {
  const s = E.createState(rng(), ["a", "b"], { dealStart: false });
  const p = E.player(s, "a");
  [0, 1, 2, 3].forEach((i) => E.callNumber(s, p.board[i].n, "a", "draw"));
  const expected = s.players.filter((q) => B.isListening(q.board, s.called, 1)).length;
  assert.ok(expected >= 1);
  assert.equal(E.listeningCount(s), expected);
  p.done = true;
  assert.equal(E.listeningCount(s), expected - 1);
});
