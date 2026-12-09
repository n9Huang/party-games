// 賓果 M4a：設定選單、全場事件、玩到最後、牌面圖片欄位
const test = require("node:test");
const assert = require("node:assert/strict");
const BingoGame = require("../server/games/bingo");
const B = require("../server/games/bingo/board");
const D = require("../server/games/bingo/deck");
const E = require("../server/games/bingo/cards");
const { fakeRoom, topCard } = require("./helpers");

function setup(t, options = {}, ids = ["a", "b", "c"]) {
  t.mock.timers.enable({ apis: ["setTimeout", "setImmediate", "Date"], now: 1_000_000 });
  const room = fakeRoom(ids);
  const g = new BingoGame(room, options);
  g.start();
  for (const id of ids) g.onPlayerAction(id, "ready", { on: true });
  t.mock.timers.tick(0);
  assert.equal(g.step, "draw");
  return { g, room, tick: (ms) => t.mock.timers.tick(ms) };
}
const totalCards = (g) => g.s.deck.size + g.s.called.size + g.s.deck.discard.length + g.s.players.filter((p) => p.hand).length;
// 讓某人直接連成一條線（第一列全部叫號＋蓋章）
function makeLine(g, pid) {
  const p = E.player(g.s, pid);
  for (const i of B.LINES[0]) {
    const c = p.board[i];
    if (c.n !== null) {
      g.s.called.add(c.n);
      g.s.deck.removeNumber(c.n);
    }
    c.stamped = true;
  }
}

test("設定：預設 1 條線、不玩到最後、回應 5 秒、提示開；亂傳的值用預設", (t) => {
  const { g } = setup(t, { lines: 9, toEnd: "x", respond: 7, hint: undefined });
  assert.equal(g.targetLines, 1);
  assert.equal(g.toEnd, false);
  assert.equal(g.respondMs, 5000);
  assert.equal(g.hint, true);
  const v = g.screenView();
  assert.equal(v.hint, true);
  assert.equal(v.respondMs, 5000);
});

test("設定：2 條線、玩到最後、回應 3 秒、提示關", (t) => {
  const { g } = setup(t, { lines: 2, toEnd: 1, respond: 3, hint: 0 });
  assert.equal(g.targetLines, 2);
  assert.equal(g.s.targetLines, 2);
  assert.equal(g.toEnd, true);
  assert.equal(g.respondMs, 3000);
  assert.equal(g.playerView("a").hint, false);
});

test("回應 3 秒：被攻擊 3 秒就結算", (t) => {
  const { g, tick } = setup(t, { respond: 3 });
  const me = E.player(g.s, g.turnPid);
  const target = g.s.players.find((p) => p.id !== me.id).id;
  me.hand = "peek";
  topCard(g, { type: "num" });
  g.onPlayerAction(me.id, "draw", {});
  for (let k = 0; k < 40 && g.step !== "action"; k++) tick(250);
  g.onPlayerAction(me.id, "use", { target });
  assert.equal(g.attack.step, "respond");
  tick(2999);
  assert.equal(g.attack.step, "respond");
  tick(1);
  assert.notEqual(g.attack.step, "respond");
});

test("全場事件：輪盤 3 秒 → 套用 → 停留 3 秒 → 補抽 1 個號碼；牌數不變", (t) => {
  const { g, tick } = setup(t);
  const by = g.turnPid;
  const hands = g.s.players.map((p) => p.hand);
  const random = Math.random;
  t.after(() => (Math.random = random));
  Math.random = () => 0; // 輪盤停在第一格：交換手牌
  topCard(g, { type: "fn", kind: "event" });
  g.onPlayerAction(by, "draw", {});
  Math.random = random;
  assert.equal(g.step, "event");
  const v = g.screenView();
  assert.equal(v.event.key, "swapHands");
  assert.equal(v.event.done, false);
  assert.equal(v.event.by.id, by);
  assert.deepEqual(g.s.players.map((p) => p.hand), hands, "輪盤轉動中還沒套用");
  tick(3000);
  assert.equal(g.screenView().event.done, true);
  assert.deepEqual([...g.s.players.map((p) => p.hand)].sort(), [...hands].sort(), "手牌只是換人拿");
  assert.equal(g.step, "event");
  tick(3000);
  assert.equal(g.step, "reveal");
  assert.equal(g.screenView().event, null);
  assert.equal(totalCards(g), 115);
});

test("全場事件：主持人「下一步」可以跳過輪盤", (t) => {
  const { g } = setup(t);
  topCard(g, { type: "fn", kind: "event" });
  g.onPlayerAction(g.turnPid, "draw", {});
  assert.equal(g.step, "event");
  g.onHostAction("next");
  assert.equal(g.event.done, true);
  g.onHostAction("next");
  assert.equal(g.step, "reveal");
});

test("全場事件：每一種都能套用", () => {
  for (const key of E.EVENTS) {
    const s = E.createState(Math.random, ["a", "b", "c"], {});
    assert.doesNotThrow(() => E.applyEvent(s, key), key);
  }
});

test("全場事件（12-10）：牌堆重洗刪掉，輪盤 6 格", () => {
  assert.deepEqual(E.EVENTS, ["swapHands", "shuffleAll", "doubleCall", "dealAll", "wildRain", "bomb"]);
});

test("雙號連發：輪盤後一次補叫 2 個號碼", (t) => {
  const { g, tick } = setup(t);
  topCard(g, { type: "fn", kind: "event" });
  g.onPlayerAction(g.turnPid, "draw", {});
  g.event.key = "doubleCall";
  const before = g.s.called.size;
  tick(3000); // 輪盤
  tick(3000); // 停留
  assert.equal(g.step, "reveal");
  assert.equal(g.lastCalls.length, 2);
  assert.equal(g.s.called.size, before + 2);
});

test("全員發牌：沒手牌的人各拿 1 張主動／防禦牌，有牌的人不變；牌總數不變", () => {
  const s = E.createState(Math.random, ["a", "b", "c"], { composition: D.M4_COMPOSITION, dealStart: false });
  E.player(s, "a").hand = "wild";
  const total = s.deck.size + s.players.filter((p) => p.hand).length;
  E.applyEvent(s, "dealAll");
  assert.equal(E.player(s, "a").hand, "wild");
  for (const id of ["b", "c"]) {
    const h = E.player(s, id).hand;
    assert.ok(h && D.CARDS[h].cat !== "instant", id);
  }
  assert.equal(s.deck.size + s.players.filter((p) => p.hand).length, total);
});

test("天降外卡：每個人多 1 個外卡章；已連線（done）的人不受影響", () => {
  const s = E.createState(Math.random, ["a", "b"], {});
  E.player(s, "b").done = true;
  const count = (id) => E.player(s, id).board.filter((c) => c.stamped).length;
  const [a0, b0] = [count("a"), count("b")];
  E.applyEvent(s, "wildRain");
  assert.equal(count("a"), a0 + 1);
  assert.equal(E.player(s, "a").board.filter((c) => c.wild).length, 1);
  assert.equal(count("b"), b0);
});

test("炸彈：每人炸掉 1 個一般章（中心格、外卡章不算），那格換成沒叫過的新號碼；沒章的人不受影響", () => {
  const s = E.createState(Math.random, ["a", "b"], {});
  const a = E.player(s, "a");
  a.board[0].stamped = true; s.called.add(a.board[0].n);
  a.board[1].stamped = true; a.board[1].wild = true;
  E.applyEvent(s, "bomb");
  assert.equal(a.board[0].stamped, false);
  assert.ok(!s.called.has(a.board[0].n));
  assert.ok(a.board[1].stamped && a.board[1].wild, "外卡章不會被炸");
  assert.ok(a.board[B.FREE].stamped, "中心格不會被炸");
  assert.equal(E.player(s, "b").board.filter((c) => c.stamped).length, 1, "b 只有中心格，不受影響");
});

test("不玩到最後：第一個賓果就結束，第 1 名 150", (t) => {
  const { g, room } = setup(t);
  makeLine(g, "b");
  g.onPlayerAction("b", "bingo", {});
  assert.equal(g.phase, "final");
  const mine = g.playerView("b").mine;
  assert.equal(mine.score, 150);
  assert.equal(room.getPlayer("b").score, mine.total);
  assert.equal(g.playerView("b").myRank, 1);
});

test("玩到最後：已連線的人繼續輪抽、手牌作廢、不能被攻擊；名次分 150／110／80／60 結束時才加，最後一人連線才結束", (t) => {
  const { g, room } = setup(t, { toEnd: 1 }, ["a", "b", "c", "d"]);
  E.player(g.s, "b").hand = "block";
  makeLine(g, "b");
  g.onPlayerAction("b", "bingo", {});
  assert.equal(g.phase, "turn");
  assert.ok(g.order.includes("b"), "繼續輪抽");
  assert.equal(E.player(g.s, "b").hand, null, "手牌作廢");
  assert.equal(room.getPlayer("b").score, 0, "結束時才加分");
  assert.equal(g.screenView().lastWin.score, 150);
  const vb = g.playerView("b");
  assert.equal(vb.myRank, 1);
  assert.equal(vb.canBingo, false);
  assert.equal(vb.hintAt, null, "盤面鎖定：不給提示");
  assert.ok(!g.attackTargets("a", "steal").some((x) => x.id === "b"), "不能被攻擊");
  for (const id of ["c", "d"]) {
    makeLine(g, id);
    g.onPlayerAction(id, "bingo", {});
  }
  assert.equal(g.phase, "turn", "a 還沒連線");
  makeLine(g, "a");
  g.onPlayerAction("a", "bingo", {});
  assert.equal(g.phase, "final");
  assert.deepEqual(g.screenView().winners.map((w) => w.rank), [1, 2, 3, 4]);
  const st = g.screenView().standings;
  assert.deepEqual(st.map((o) => [o.id, o.score]), [["b", 150], ["c", 110], ["d", 80], ["a", 60]]);
  for (const o of st) assert.equal(room.getPlayer(o.id).score, o.total);
});

test("玩到最後：已連線的人抽到功能牌（含大富豪、全場事件）一律捨棄、三選一", (t) => {
  const { g } = setup(t, { toEnd: 1 });
  const cur = g.turnPid;
  makeLine(g, cur);
  g.onPlayerAction(cur, "bingo", {});
  assert.equal(g.turnPid, cur);
  for (const kind of ["wild", "tycoon", "event"]) {
    const before = g.s.deck.discard.length;
    topCard(g, { type: "fn", kind });
    g.step = "draw";
    g.drawCard("next");
    assert.equal(g.step, "choose", kind);
    assert.equal(g.pending.type, "pick3", kind);
    assert.equal(g.s.deck.discard.length, before + 1, kind);
    g.abandonPending();
  }
  assert.equal(E.player(g.s, cur).hand, null);
});

test("玩到最後：選擇保留／衝突的途中連線了，牌不能留", (t) => {
  const { g, tick } = setup(t, { toEnd: 1 });
  const cur = g.turnPid;
  E.player(g.s, cur).hand = null;
  topCard(g, { type: "fn", kind: "wild" });
  g.onPlayerAction(cur, "draw", {});
  assert.equal(g.pending.type, "keep");
  makeLine(g, cur);
  g.onPlayerAction(cur, "bingo", {});
  g.onPlayerAction(cur, "choose", { keep: true });
  assert.equal(E.player(g.s, cur).hand, null);
  assert.equal(g.pending, null); // 規則 B：不留只補抽，不會三選一
  tick(1500);
  assert.equal(g.s.calls.at(-1).source, "draw");
});

test("提示模式：送叫號時間（伺服器時間），蓋章後就不送；關掉就不送", (t) => {
  const { g, tick } = setup(t);
  const cur = g.turnPid;
  const p = E.player(g.s, cur);
  const cell = p.board.findIndex((c) => c.n !== null);
  topCard(g, { type: "num", n: p.board[cell].n });
  g.onPlayerAction(cur, "draw", {});
  const v = g.playerView(cur);
  assert.equal(v.hintMs, 10000);
  assert.equal(v.hintAt[cell], Date.now());
  g.onPlayerAction(cur, "stamp", { i: cell });
  assert.equal(g.playerView(cur).hintAt[cell], 0);
  tick(0);
  const { g: g2 } = (() => {
    const room = fakeRoom(["x", "y"]);
    const gg = new BingoGame(room, { hint: 0 });
    return { g: gg };
  })();
  assert.equal(g2.playerView("x").hintAt, null);
});

test("牌面圖片：cardInfo 有 img 欄位（沒有圖是 null）", () => {
  for (const kind of Object.keys(D.CARDS)) {
    const c = D.cardInfo(kind);
    assert.ok("img" in c);
    assert.ok(c.img === null || /^img\/bingo\/cards\/\w+\.webp\?v=\d+$/.test(c.img), c.img);
  }
});

test("設定選單：meta.options 每個 key 都有預設值，而且預設值在選項裡", () => {
  for (const o of BingoGame.meta.options) assert.ok(o.choices.some((c) => c.value === o.default), o.key);
});

// ---- M4b：賽後頒獎 ----
test("頒獎：最高的人得獎；同分給先達到的人；0 不頒；最慘只給沒連線的人", () => {
  const s = E.createState(Math.random, ["a", "b", "c"], {});
  const [a, b, c] = s.players;
  E.bump(s, b, "steals", 2); // b 先到 2
  E.bump(s, a, "steals", 2); // a 後到 2 → 給 b
  E.bump(s, c, "attacked", 3);
  E.bump(s, a, "listenTurns", 5);
  E.bump(s, b, "listenTurns", 2);
  a.rank = 1; // a 贏了：最慘不能給他
  const aw = Object.fromEntries(E.awards(s).map((x) => [x.key, x]));
  assert.equal(aw.thief.id, "b");
  assert.equal(aw.thief.n, 2);
  assert.equal(aw.target.id, "c");
  assert.equal(aw.unlucky.id, "b");
  assert.equal(aw.wall, undefined, "沒人防禦成功：不頒");
  assert.equal(aw.lucky, undefined);
});

test("頒獎：遊戲中統計會累積，結束才送 awards／myAwards", (t) => {
  const { g } = setup(t, {}, ["a", "b"]);
  const me = E.player(g.s, g.turnPid);
  topCard(g, { type: "num", n: me.board.find((c) => c.n !== null).n });
  g.onPlayerAction(me.id, "draw", {});
  // 三選一湊到自己的格子 → 天選之人
  E.callNumber(g.s, me.board.find((c) => c.n !== null && !g.s.called.has(c.n)).n, me.id, "pick3");
  assert.equal(g.screenView().awards, null);
  g.onHostAction("finish");
  const aw = g.screenView().awards;
  assert.ok(aw.some((x) => x.key === "lucky" && x.id === me.id && x.n === 1));
  assert.deepEqual(g.playerView(me.id).myAwards, ["lucky"]);
});

test("頒獎：每回合結束還在聽牌 → 聽牌回合數 +1", (t) => {
  const { g, tick } = setup(t, {}, ["a", "b"]);
  const p = E.player(g.s, "a");
  // 讓 a 第一列差 1 格（聽牌）
  for (const i of B.LINES[0].slice(0, 4)) {
    const c = p.board[i];
    if (c.n !== null) E.callNumber(g.s, c.n, "a", "draw");
  }
  assert.ok(B.isListening(p.board, g.s.called, 1));
  const before = p.stats.listenTurns;
  g.onHostAction("next"); // 等抽牌 → 棄權
  tick(3000); // 棄權演出 → 換人
  assert.ok(p.stats.listenTurns > before);
});

// ---- 分數改版（12-06 S1–S10）----
test("結束名次：沒連線的人比「差幾格已蓋章」→ 再比蓋章數；都一樣同名次、下一名跳號", (t) => {
  const { g, room } = setup(t, {}, ["a", "b", "c", "d", "e"]);
  const stampN = (id, idxs) => idxs.forEach((i) => (E.player(g.s, id).board[i].stamped = true));
  stampN("b", [0, 1, 2, 3]); // 差 1
  stampN("c", [0, 1, 2]); // 差 2，蓋 3
  stampN("d", [0, 1, 2]); // 差 2，蓋 3（跟 c 一樣 → 同名次）
  stampN("e", [5, 10]); // 第一欄 0,5,10,15,20 → 差 3
  makeLine(g, "a");
  g.onPlayerAction("a", "bingo", {});
  const st = g.screenView().standings;
  assert.deepEqual(st.map((o) => [o.id, o.rank, o.score, o.missing]), [
    ["a", 1, 150, 0],
    ["b", 2, 110, 1],
    ["c", 3, 80, 2],
    ["d", 3, 80, 2],
    ["e", 5, 45, 3],
  ]);
  for (const o of st) assert.equal(room.getPlayer(o.id).score, o.total);
});

test("結束名次：未蓋章（有叫到沒按）不算；7 名以後 20 分；頒獎每個 +10", (t) => {
  const ids = ["a", "b", "c", "d", "e", "f", "g", "h"];
  const { g, room } = setup(t, {}, ids);
  const b = E.player(g.s, "b");
  [0, 1, 2, 3].forEach((i) => g.s.called.add(b.board[i].n)); // 叫到了但沒蓋 → 不算
  E.bump(g.s, E.player(g.s, "h"), "steals", 2); // h 拿神偷
  makeLine(g, "a");
  g.onPlayerAction("a", "bingo", {});
  const st = g.screenView().standings;
  assert.equal(st.find((o) => o.id === "b").missing, 4); // 只有中間★：經過中間的線差 4（第一列叫到沒蓋，算的話會是 1）
  const h = st.find((o) => o.id === "h");
  assert.ok(h.rank >= 2);
  assert.equal(h.award, 10);
  assert.equal(h.total, h.score + 10);
  assert.ok(st.filter((o) => o.rank >= 7).every((o) => o.score === 20));
  assert.equal(room.getPlayer("h").score, h.total);
});

test("2 條線：差幾格算兩條線合起來（交叉只算一次）", () => {
  const B = require("../server/games/bingo/board");
  const cells = Array.from({ length: 25 }, (_, i) => ({ n: i === 12 ? null : i + 1, stamped: i === 12 }));
  assert.equal(B.missingToWin(cells, 1), 4); // 中間那列／欄／斜線只差 4
  assert.equal(B.missingToWin(cells, 2), 8); // 兩條交叉在中間：4＋4
  [0, 1, 2, 3, 4].forEach((i) => (cells[i].stamped = true));
  assert.equal(B.missingToWin(cells, 1), 0);
  assert.equal(B.missingToWin(cells, 2), 3); // 再一條直欄（第 0 欄還差 4、中間欄差 3…）
});

test("中途被移出的人不排名、不給分", (t) => {
  const { g, room } = setup(t, {}, ["a", "b", "c"]);
  g.onPlayerRemoved("c");
  makeLine(g, "a");
  g.onPlayerAction("a", "bingo", {});
  assert.deepEqual(g.screenView().standings.map((o) => o.id), ["a", "b"]);
  assert.equal(room.getPlayer("c").score, 0);
});

test("主持人強制結束不給分", (t) => {
  const { g: g2, room: r2 } = setup(t, {}, ["a", "b"]);
  makeLine(g2, "a");
  g2.onHostAction("finish");
  assert.equal(g2.phase, "final");
  assert.deepEqual(g2.screenView().standings, []);
  assert.equal(r2.getPlayer("a").score, 0);
});
