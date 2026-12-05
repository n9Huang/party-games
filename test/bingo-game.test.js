// 賓果流程測試：假房間＋假時鐘（mock.timers），不用開伺服器、不用等真的 60 秒
const test = require("node:test");
const assert = require("node:assert/strict");
const BingoGame = require("../server/games/bingo");
const B = require("../server/games/bingo/board");
const { fakeRoom, topCard } = require("./helpers");

const DEAL_MS = 60000;
const DRAW_MS = 15000;

function setup(ids = ["a", "b", "c"], t) {
  t.mock.timers.enable({ apis: ["setTimeout", "setImmediate", "Date"], now: 1_000_000 });
  const room = fakeRoom(ids);
  const g = new BingoGame(room, {});
  g.start();
  return { room, g, tick: (ms) => t.mock.timers.tick(ms) };
}
function allReady(g, tick) {
  for (const p of g.s.players) g.onPlayerAction(p.id, "ready", { on: true });
  tick(0); // setImmediate
}
// 一直跑到「等某人抽牌」（中間的叫號、行動階段都用時間帶過）
function toDraw(g, tick, max = 60000) {
  for (let t = 0; t < max && !(g.phase === "turn" && g.step === "draw"); t += 250) tick(250);
  assert.equal(g.step, "draw");
}
function myBoardNumbers(g, pid) {
  return g.s.players.find((p) => p.id === pid).board.map((c) => c.n).filter((n) => n !== null);
}

test("排盤：全員確認就提早開始", (t) => {
  const { g, tick } = setup(undefined, t);
  assert.equal(g.phase, "deal");
  g.onPlayerAction("a", "ready", { on: true });
  tick(0);
  assert.equal(g.phase, "deal");
  allReady(g, tick);
  assert.equal(g.phase, "turn");
  assert.equal(g.step, "draw");
});

test("排盤：60 秒到就用現在的排列開始；確認後不能再改", (t) => {
  const { g, tick } = setup(undefined, t);
  const before = g.s.players[0].board.map((c) => c.n);
  g.onPlayerAction("a", "ready", { on: true });
  g.onPlayerAction("a", "swap", { a: 0, b: 1 });
  g.onPlayerAction("a", "shuffle", {});
  assert.deepEqual(g.s.players[0].board.map((c) => c.n), before);
  g.onPlayerAction("a", "ready", { on: false });
  g.onPlayerAction("a", "swap", { a: 0, b: 1 });
  assert.notDeepEqual(g.s.players[0].board.map((c) => c.n), before);
  tick(DEAL_MS - 1);
  assert.equal(g.phase, "deal");
  tick(1);
  assert.equal(g.phase, "turn");
});

test("排盤中斷線的人不擋開始", (t) => {
  const { g, room, tick } = setup(undefined, t);
  room.setStatus("c", "offline");
  g.onPresenceChange();
  g.onPlayerAction("a", "ready", { on: true });
  g.onPlayerAction("b", "ready", { on: true });
  tick(0);
  assert.equal(g.phase, "turn");
});

test("抽牌：只有輪到的人能抽；抽了全場叫號", (t) => {
  const { g, tick } = setup(undefined, t);
  allReady(g, tick);
  const cur = g.turnPid;
  const other = g.order.find((id) => id !== cur);
  g.onPlayerAction(other, "draw", {});
  assert.equal(g.s.called.size, 0);
  topCard(g, { type: "num" }); // M2 起牌堆有功能牌：這裡固定抽到數字
  g.onPlayerAction(cur, "draw", {});
  assert.ok(g.s.called.size >= 1);
  assert.notEqual(g.step, "draw");
});

test("抽牌 15 秒逾時棄權：不叫號、換下一位", (t) => {
  const { g, tick } = setup(undefined, t);
  allReady(g, tick);
  const first = g.turnPid;
  tick(DRAW_MS);
  assert.equal(g.step, "forfeit");
  assert.equal(g.s.called.size, 0);
  toDraw(g, tick);
  assert.notEqual(g.turnPid, first);
});

test("斷線或暫離的人輪到時，1.5 秒就棄權", (t) => {
  const { g, room, tick } = setup(undefined, t);
  allReady(g, tick);
  const second = g.order[1];
  room.setStatus(second, "away");
  tick(DRAW_MS); // 第一位棄權
  toDraw(g, tick);
  assert.equal(g.turnPid, second);
  tick(1500);
  assert.equal(g.step, "forfeit");
});

test("輪到的人剛斷線：等待縮短", (t) => {
  const { g, room, tick } = setup(undefined, t);
  allReady(g, tick);
  room.setStatus(g.turnPid, "offline");
  g.onPresenceChange();
  tick(1500);
  assert.equal(g.step, "forfeit");
});

test("蓋章：叫到才蓋得上；按錯鎖 3 秒", (t) => {
  const { g, tick } = setup(["a", "b"], t);
  allReady(g, tick);
  const a = g.s.players.find((p) => p.id === "a");
  const notCalled = a.board.findIndex((c) => c.n !== null && !g.s.called.has(c.n));
  g.onPlayerAction("a", "stamp", { i: notCalled });
  assert.equal(a.board[notCalled].stamped, false);
  assert.ok(g.playerView("a").lockUntil > Date.now());
  // 鎖住時，就算按對也不算
  g.s.called.add(a.board[0].n);
  g.onPlayerAction("a", "stamp", { i: 0 });
  assert.equal(a.board[0].stamped, false);
  tick(3000);
  g.onPlayerAction("a", "stamp", { i: 0 });
  assert.equal(a.board[0].stamped, true);
  assert.equal(g.playerView("a").lockUntil, 0);
});

test("蓋章：亂傳的格子索引不會出錯", (t) => {
  const { g, tick } = setup(["a", "b"], t);
  allReady(g, tick);
  for (const i of [-1, 25, 99, "x", null, undefined, B.FREE]) g.onPlayerAction("a", "stamp", { i });
  assert.equal(g.phase, "turn");
});

test("賓果：沒連線按了沒用；連線先按先贏、第 1 名 150 分；第二個人按無效", (t) => {
  const { g, room, tick } = setup(["a", "b"], t);
  allReady(g, tick);
  g.onPlayerAction("a", "bingo", {});
  assert.equal(g.phase, "turn");
  // 讓兩個人第一列都蓋滿
  for (const id of ["a", "b"]) {
    const p = g.s.players.find((x) => x.id === id);
    [0, 1, 2, 3, 4].forEach((i) => {
      g.s.called.add(p.board[i].n);
      p.board[i].stamped = true;
    });
  }
  assert.equal(g.playerView("a").canBingo, true);
  g.onPlayerAction("b", "bingo", {});
  g.onPlayerAction("a", "bingo", {});
  assert.equal(g.phase, "final");
  assert.equal(g.winner.id, "b");
  assert.deepEqual(g.winner.line, [0, 1, 2, 3, 4]);
  // 分數改版：b 第 1 名 150；a 也蓋滿一條但沒按 → 差 0 格，第 2 名 110（頒獎分另外算）
  const st = g.screenView().standings;
  assert.deepEqual(st.map((o) => [o.id, o.rank, o.score]), [["b", 1, 150], ["a", 2, 110]]);
  for (const o of st) assert.equal(room.getPlayer(o.id).score, o.total);
});

test("秘密資訊：大螢幕資料在遊戲中不含任何人的盤面；結束才有贏家盤面", (t) => {
  const { g, tick } = setup(["a", "b"], t);
  allReady(g, tick);
  const sv = g.screenView();
  assert.equal(sv.winnerBoard, null);
  const json = JSON.stringify({ ...sv, calls: [] , lastCall: null, lastCalls: [] });
  for (const p of g.s.players) {
    const ns = new Set(myBoardNumbers(g, p.id));
    // screenView 裡不能出現盤面陣列
    assert.ok(!/"board"|"cells"/.test(json));
    assert.ok(ns.size === 24);
  }
  // 手機只拿到自己的
  assert.deepEqual(g.playerView("a").board.map((c) => c.n).filter((n) => n !== null), myBoardNumbers(g, "a"));
  assert.ok(!JSON.stringify(g.playerView("a")).includes(JSON.stringify(g.s.players[1].board.map((c) => ({ n: c.n, s: c.stamped })))));
});

test("中途加入：當觀眾、沒有盤面、可以按表情；參加者遊戲中不能按", (t) => {
  const { g, room, tick } = setup(["a", "b"], t);
  allReady(g, tick);
  room.add("z");
  const v = g.playerView("z");
  assert.equal(v.spectator, true);
  assert.equal(v.board, undefined);
  assert.equal(g.allowReact("z"), true);
  assert.equal(g.allowReact("a"), false);
  g.onPlayerAction("z", "draw", {});
  g.onPlayerAction("z", "bingo", {});
  assert.equal(g.phase, "turn");
});

test("暫停：計時停住；繼續後接著倒數", (t) => {
  const { g, tick } = setup(undefined, t);
  allReady(g, tick);
  tick(5000);
  g.onHostAction("pause");
  tick(120000);
  assert.equal(g.step, "draw");
  g.onPlayerAction(g.turnPid, "draw", {});
  assert.equal(g.s.called.size, 0); // 暫停中不能抽
  g.onHostAction("resume");
  tick(DRAW_MS - 5000 - 1);
  assert.equal(g.step, "draw");
  tick(1);
  assert.equal(g.step, "forfeit");
});

test("主持人「下一步」：排盤直接開始、等抽牌時讓他棄權", (t) => {
  const { g, tick } = setup(undefined, t);
  g.onHostAction("next");
  assert.equal(g.phase, "turn");
  g.onHostAction("next");
  assert.equal(g.step, "forfeit");
});

test("移出玩家：輪到他時換下一位；人都走光就結束", (t) => {
  const { g, tick } = setup(["a", "b"], t);
  allReady(g, tick);
  const cur = g.turnPid;
  g.onPlayerRemoved(cur);
  assert.notEqual(g.turnPid, cur);
  assert.equal(g.step, "draw");
  g.onPlayerRemoved(g.turnPid);
  assert.equal(g.phase, "final");
});

// 防呆：隨便亂按＋時間一直走，遊戲一定會前進、不會卡住、不會丟錯，75 個號碼內一定有人能贏
test("壓力測試：機器人亂玩 30 局都能正常結束（輪流換設定：2 條線、玩到最後、回應 3 秒）", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setImmediate", "Date"], now: 1_000_000 });
  for (let round = 0; round < 30; round++) {
    const n = 2 + (round % 9);
    const ids = Array.from({ length: n }, (_, i) => "p" + i);
    const room = fakeRoom(ids);
    const g = new BingoGame(room, { lines: 1 + (round % 2), toEnd: Math.floor(round / 2) % 2, respond: round % 3 ? 5 : 3 });
    g.start();
    const tick = (ms) => t.mock.timers.tick(ms);
    let steps = 0;
    while (g.phase !== "final" && steps++ < 20000) {
      const pid = ids[Math.floor(Math.random() * ids.length)];
      const r = Math.random();
      if (r < 0.2) g.onPlayerAction(pid, "ready", { on: true });
      else if (r < 0.3) g.onPlayerAction(pid, "swap", { a: Math.floor(Math.random() * 25), b: Math.floor(Math.random() * 25) });
      else if (r < 0.5 && g.turnPid) g.onPlayerAction(g.turnPid, "draw", {});
      else if (r < 0.8) g.onPlayerAction(pid, "stamp", { i: Math.floor(Math.random() * 25) });
      else if (r < 0.85) g.onPlayerAction(pid, "bingo", {});
      else if (r < 0.86 && room.players.has(pid)) room.setStatus(pid, Math.random() < 0.5 ? "away" : "online"), g.onPresenceChange();
      // M2：輪到的人亂選、亂用牌（含不合法的資料）
      if (g.turnPid && Math.random() < 0.4) {
        const v = g.playerView(g.turnPid);
        const q = Math.random();
        if (v.pending) {
          const nums = v.pending.nums || [];
          if (q < 0.25) g.onPlayerAction(g.turnPid, "choose", { keep: Math.random() < 0.5, keepNew: Math.random() < 0.5 });
          else if (q < 0.5) g.onPlayerAction(g.turnPid, "choose", { n: nums[Math.floor(Math.random() * nums.length)] });
          else if (q < 0.75) g.onPlayerAction(g.turnPid, "choose", { picks: B.shuffle([...nums], Math.random).slice(0, 3) });
          else g.onPlayerAction(g.turnPid, "choose", { n: "x", picks: "bad" });
        } else if (v.canUse) {
          const tg = v.targets ? v.targets[Math.floor(Math.random() * v.targets.length)] : null;
          if (q < 0.4) g.onPlayerAction(g.turnPid, "use", { cell: Math.floor(Math.random() * 25), n: 1 + Math.floor(Math.random() * 75), target: tg ? tg.id : "x" });
          else if (q < 0.6) g.onPlayerAction(g.turnPid, "endAction", {});
          else g.onPlayerAction(g.turnPid, "use", null);
        }
      }
      // M3：攻擊中要做事的人亂回應、亂挑格、亂放章（含不合法的資料）
      if (g.step === "attack" && Math.random() < 0.5) {
        for (const id of ids) {
          const am = g.playerView(id).attackMe;
          if (!am) continue;
          const q = Math.random();
          if (am.role === "respond") g.onPlayerAction(id, "defend", { card: q < 0.3 ? "none" : q < 0.6 ? "block" : q < 0.9 ? "counter" : "steal" });
          else if (am.role === "pick") {
            const ok = am.cells.map((c, i) => (c.ok ? i : -1)).filter((i) => i >= 0);
            g.onPlayerAction(id, "pickCells", { cells: q < 0.8 ? B.shuffle(ok, Math.random).slice(0, am.k) : [12, 12] });
          } else if (am.role === "place") g.onPlayerAction(id, "place", { cell: Math.floor(Math.random() * 25) });
        }
      }
      // 偶爾有人在攻擊中被移出
      if (g.phase === "turn" && g.order.length > 2 && Math.random() < 0.002) {
        const out = ids.find((id) => g.order.includes(id) && id !== g.turnPid);
        if (out) room.players.delete(out), g.onPlayerRemoved(out);
      }
      if (Math.random() < 0.01) g.onHostAction("next");
      // 有人能贏就按（模擬「看得快」的人）
      if (g.phase === "turn") {
        for (const p of g.s.players) {
          for (let i = 0; i < 25; i++) if (!p.board[i].stamped && g.s.called.has(p.board[i].n)) g.onPlayerAction(p.id, "stamp", { i });
          if (g.playerView(p.id).canBingo) g.onPlayerAction(p.id, "bingo", {});
        }
      }
      // 防呆：遊戲中每個等待都要有計時器（暫停、號碼叫完除外），否則會卡住
      if (g.phase !== "final" && !g.paused && g.step !== "empty") assert.ok(g.timerDue, `第 ${round} 局卡住了：phase=${g.phase} step=${g.step}`);
      tick(200 + Math.floor(Math.random() * 1500));
    }
    assert.equal(g.phase, "final", `第 ${round} 局沒有結束`);
    assert.ok(g.winner);
    // 牌不會憑空多出或消失：牌堆＋已叫號碼＋棄牌堆＋手牌 = 75 數字 + 40 張功能牌
    const hands = g.s.players.filter((p) => p.hand).length;
    const total = g.s.deck.size + g.s.called.size + g.s.deck.discard.length + hands;
    assert.equal(total, 75 + 40, `第 ${round} 局牌數不對：${total}`);
    assert.equal(new Set(g.s.calls.map((c) => c.n)).size, g.s.calls.length, "同一個號碼叫了兩次");
    g.dispose();
  }
});
