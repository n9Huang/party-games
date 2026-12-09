#!/usr/bin/env node
// 1+N 功能牌賓果：模擬程式（M0）
// 用遊戲本體同一份規則（server/games/bingo/），以簡單 AI 跑很多局，量平均回合數、時間、功能牌比例。
//
// 用法：
//   node tools/bingo-sim.js                 預設：各人數 × 1／2 條線，各 5000 局
//   node tools/bingo-sim.js --games 20000 --seed 7
//   node tools/bingo-sim.js --players 10 --lines 1 --toEnd   玩到最後模式
//   node tools/bingo-sim.js --noCards       基準：不放功能牌（純賓果）
//   node tools/bingo-sim.js --classic       規格原版：20 張功能牌、開局不發牌（對照用）
//   node tools/bingo-sim.js --fnScale 1.5   功能牌張數倍率（以目前 40 張為基準）
//
// 前提（模擬的簡化，不是遊戲規則）：
// - 玩家都會立刻蓋章、蓋滿就立刻按賓果（同時有好幾人可以按 → 隨機一人先按到）
// - 沒人棄權（15 秒抽牌逾時不模擬）
// - 時間用下方 T 的估計值相加，不是實測；真機測試後再校正

const B = require("../server/games/bingo/board");
const { CARDS, isActiveCard, isDefenseCard } = require("../server/games/bingo/deck");
const E = require("../server/games/bingo/cards");

// ── 每個動作大約花幾秒（估計值）────────────────────────────
const T = {
  draw: 4,        // 輪到你 → 按抽牌（平均）
  callAnim: 3,    // 抽牌／叫號動畫＋唸號碼
  keepDiscard: 4.5, // 保留或捨棄（含 12-10 選完停頓 1.5 秒）
  conflict: 5.5,  // 手牌衝突二選一（含停頓 1.5 秒）
  pick3: 4,       // 三選一數字
  actionMin: 3,   // 行動階段倒數（每人都有，3–5 秒隨機）
  actionMax: 5,
  useCard: 3,     // 出一張不用指定別人的牌（外卡、指定數字、預言、連抽）
  defendWin: 5,   // 攻擊回應窗（不論有沒有防禦牌都跑完）
  pickCell: 6,    // 攻擊者挑格（上限 15）
  placeStamp: 3,  // 蓋偷來的章
  attackAnim: 3,  // 平板攻擊演出
  peekShow: 5,    // 透視顯示
  counterPick: 6, // 反制挑兩格（上限 10）
  tycoon: 8,      // 大富豪選 3 個
  wheel: 8,       // 全場事件輪盤
};

// ── 參數 ───────────────────────────────────────────────
const args = process.argv.slice(2);
function arg(name, def) {
  const i = args.indexOf("--" + name);
  if (i < 0) return def;
  const v = args[i + 1];
  return v === undefined || v.startsWith("--") ? true : isNaN(+v) ? v : +v;
}
const GAMES = arg("games", 5000);
const SEED = arg("seed", 20261205);
const TO_END = !!arg("toEnd", false);
const NO_CARDS = !!arg("noCards", false);
const FN_SCALE = arg("fnScale", 1); // 功能牌張數倍率（以目前 40 張為基準）
const CLASSIC = !!arg("classic", false);
const PLAYER_LIST = arg("players", null) ? [arg("players")] : [2, 4, 6, 8, 10, 15, 20];
const LINE_LIST = arg("lines", null) ? [arg("lines")] : [1, 2];

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ── 簡單 AI ────────────────────────────────────────────
// 某格對自己的價值：含這格的線裡，有效格最多的那條有幾格
function cellValue(p, called, idx) {
  let best = 0;
  for (const line of B.LINES) {
    if (!line.includes(idx)) continue;
    const k = line.filter((i) => i === idx || B.isEffective(p.board[i], called)).length;
    if (k > best) best = k;
  }
  return best;
}
function bestCell(p, called, candidates) {
  let best = -1, bestV = -1;
  for (const i of candidates) {
    const v = cellValue(p, called, i) + Math.random() * 0.01;
    if (v > bestV) { bestV = v; best = i; }
  }
  return best;
}
// 號碼對自己的價值（三選一、大富豪、指定數字）
function numberValue(p, called, n) {
  const idx = p.board.findIndex((c) => c.n === n && !B.isEffective(c, called));
  return idx < 0 ? 0 : cellValue(p, called, idx);
}
function progress(p, called) {
  return Math.max(...B.lineProgress(p.board, called));
}
// 手牌衝突時留哪張（數字越大越想留）
const KEEP = { wild: 9, steal: 8, callNum: 7, counter: 6, block: 5, reset: 4, double: 3, peek: 2, prophecy: 1 };
// 手上沒牌時抽到功能牌：價值低的直接捨棄換三選一
// 規則 B（12-06）：三選一只在行動階段主動丟手牌時發動；AI 拿到這兩張（模擬裡用處小）就丟掉換三選一
const TRADE_FIRST = new Set(["peek", "prophecy"]);

// ── 一局 ───────────────────────────────────────────────
function playGame(nPlayers, targetLines, rng) {
  const ids = Array.from({ length: nPlayers }, (_, i) => "p" + i);
  const composition = NO_CARDS ? {}
    : CLASSIC ? Object.fromEntries(Object.entries(CARDS).map(([k, c]) => [k, c.spec]))
    : FN_SCALE !== 1 ? Object.fromEntries(Object.entries(CARDS).map(([k, c]) => [k, Math.round(c.count * FN_SCALE)]))
    : undefined;
  const s = E.createState(rng, ids, { composition, targetLines, dealStart: !CLASSIC && !NO_CARDS });
  const order = B.shuffle([...s.players], rng);
  const m = { time: 0, turns: 0, calls: 0, fnDrawn: 0, used: {}, attacks: 0, defended: 0, events: 0,
              winnerWildLine: false, finishOrder: [] };
  let over = false;
  const use = (k) => { m.used[k] = (m.used[k] || 0) + 1; };
  const alive = () => s.players.filter((p) => !p.done);
  const randInt = (a, b) => a + Math.floor(rng() * (b - a + 1));

  // 每次狀態改變後：自動蓋章、檢查賓果
  function settle() {
    for (const p of s.players) for (const c of p.board) if (!c.stamped && s.called.has(c.n)) c.stamped = true;
    const ready = E.bingoReady(s);
    if (!ready.length) return;
    B.shuffle(ready, rng); // 先按先贏：誰快是隨機
    for (const w of ready) {
      w.done = true;
      w.rank = m.finishOrder.length + 1;
      if (m.finishOrder.length === 0) {
        m.winnerWildLine = B.LINES.some((line) => line.every((i) => w.board[i].stamped) && line.some((i) => w.board[i].wild));
      }
      m.finishOrder.push(w.id);
      if (!TO_END) break;
    }
    if (!TO_END || alive().length <= 1) over = true;
  }
  function call(n, by, source) {
    if (E.callNumber(s, n, by, source)) m.calls++;
    settle();
  }
  function callFromDeck(by) {
    const c = s.deck.drawNumber();
    if (c) call(c.n, by, "draw");
  }
  function pickNumbers(p, k, choose, source) {
    const nums = s.deck.drawNumbers(k);
    nums.sort((a, b) => numberValue(p, s.called, b.n) - numberValue(p, s.called, a.n));
    const chosen = nums.slice(0, choose);
    s.deck.returnCards(nums.slice(choose));
    for (const c of chosen) { if (over) return; call(c.n, p.id, source); }
  }
  function pick3(p) {
    m.time += T.pick3;
    pickNumbers(p, 3, 1, "pick3");
  }

  // 被攻擊：回傳 true＝擋下
  function defend(attacker, target, kind) {
    m.attacks++;
    target.stats.attacked++;
    m.time += T.defendWin + T.attackAnim;
    const h = target.hand;
    if (!isDefenseCard(h)) return false;
    target.hand = null;
    target.stats.defended++;
    m.defended++;
    use(h);
    if (h === "counter") {
      if (kind === "steal" && E.canSteal(s, attacker.id)) {
        m.time += T.counterPick;
        for (let k = 0; k < 2 && !over; k++) {
          const cands = B.stealableCells(attacker.board, s.called);
          if (!cands.length) break;
          const idx = bestCell(attacker, s.called, cands);
          if (E.stealCell(s, attacker.id, idx) == null) break;
          target.stats.steals++;
          const place = B.unstampedCells(target.board);
          if (place.length) E.placeWild(s, target.id, bestCell(target, s.called, place));
          settle();
        }
      } else if (kind === "reset") {
        E.resetBoard(s, attacker.id);
        settle();
      } else if (kind === "peek") {
        m.time += T.peekShow;
      }
    }
    return true;
  }

  // 抽到一張牌之後的處理（抽牌、連抽共用）
  function handleDraw(p, card) {
    if (!card) { over = true; return; }
    if (card.type === "num") { call(card.n, p.id, "draw"); return; }
    m.fnDrawn++;
    const kind = card.kind;
    const locked = TO_END && p.done; // 玩到最後：已連線的人抽到功能牌一律捨棄＋補抽
    if (locked) { s.deck.discard.push(card); m.time += T.keepDiscard; callFromDeck(p.id); return; }
    if (CARDS[kind].cat === "instant") {
      use(kind);
      s.deck.discard.push(card);
      let refill = 1;
      if (kind === "tycoon") {
        m.time += T.tycoon;
        pickNumbers(p, 5, 3, "tycoon");
      } else {
        m.events++;
        m.time += T.wheel;
        refill = E.applyEvent(s, E.EVENTS[Math.floor(rng() * E.EVENTS.length)]).refill; // 雙號連發補 2 個
        settle();
      }
      for (let k = 0; k < refill && !over; k++) callFromDeck(p.id); // 當場發動，再補抽數字
      return;
    }
    if (p.hand === null) {
      m.time += T.keepDiscard;
      p.hand = kind; // 規則 B：手上沒牌就留（不留也只是補抽）
      callFromDeck(p.id);
      return;
    }
    // 手牌衝突
    m.time += T.conflict;
    if (KEEP[kind] > KEEP[p.hand]) { s.deck.discard.push({ type: "fn", kind: p.hand }); p.hand = kind; callFromDeck(p.id); }
    else { s.deck.discard.push(card); callFromDeck(p.id); }
  }

  // 行動階段（AI 出牌）
  function actionPhase(p) {
    m.time += T.actionMin + rng() * (T.actionMax - T.actionMin);
    const h = p.hand;
    if (!h || (TO_END && p.done)) return;
    if (TRADE_FIRST.has(h) && s.deck.numbersLeft() > 0) { // 丟牌換三選一
      p.hand = null; m.trades = (m.trades || 0) + 1; s.deck.discard.push({ type: "fn", kind: h });
      pick3(p);
      return;
    }
    if (!isActiveCard(h)) return;
    const others = s.players.filter((o) => o !== p && !o.done);
    const leader = others.sort((a, b) => progress(b, s.called) - progress(a, s.called))[0];
    const consume = () => { p.hand = null; use(h); s.deck.discard.push({ type: "fn", kind: h }); };

    if (h === "wild") {
      const place = B.unstampedCells(p.board);
      if (!place.length) return;
      consume(); m.time += T.useCard;
      E.placeWild(s, p.id, bestCell(p, s.called, place));
      settle();
    } else if (h === "callNum") {
      const uncalled = [];
      for (let n = 1; n <= 75; n++) if (!s.called.has(n)) uncalled.push(n);
      if (!uncalled.length) return;
      uncalled.sort((a, b) => numberValue(p, s.called, b) - numberValue(p, s.called, a));
      consume(); m.time += T.useCard;
      call(uncalled[0], p.id, "callNum");
    } else if (h === "prophecy") {
      consume(); m.time += T.useCard; // 模擬裡沒有實際用處（只是偷看）
    } else if (h === "double") {
      consume(); m.time += T.useCard + T.callAnim;
      handleDraw(p, s.deck.draw());
    } else if (h === "steal") {
      const target = others.filter((o) => E.canSteal(s, o.id))
        .sort((a, b) => progress(b, s.called) - progress(a, s.called))[0];
      if (!target) return;
      consume();
      if (defend(p, target, "steal")) return;
      m.time += T.pickCell + T.placeStamp;
      const idx = bestCell(target, s.called, B.stealableCells(target.board, s.called));
      if (E.stealCell(s, target.id, idx) == null) return;
      p.stats.steals++;
      const place = B.unstampedCells(p.board);
      if (place.length) E.placeWild(s, p.id, bestCell(p, s.called, place));
      settle();
    } else if (h === "reset") {
      // 有人聽牌才用，打亂他
      if (!leader || !B.isListening(leader.board, s.called, s.targetLines)) return;
      consume();
      if (defend(p, leader, "reset")) return;
      E.resetBoard(s, leader.id);
      settle();
    } else if (h === "peek") {
      if (!leader) return;
      consume();
      if (defend(p, leader, "peek")) return;
      m.time += T.peekShow;
    }
  }

  // 輪流
  let guard = 0;
  while (!over && guard++ < 5000) {
    for (const p of order) {
      if (over) break;
      m.turns++;
      m.time += T.draw + T.callAnim;
      handleDraw(p, s.deck.draw());
      if (!over) actionPhase(p);
      for (const q of alive()) if (B.isListening(q.board, s.called, s.targetLines)) q.stats.listenTurns++;
    }
  }
  return m;
}

// ── 統計 ───────────────────────────────────────────────
function pct(arr, q) {
  const a = [...arr].sort((x, y) => x - y);
  return a[Math.min(a.length - 1, Math.floor(q * a.length))];
}
const avg = (arr) => arr.reduce((a, b) => a + b, 0) / arr.length;
const f1 = (x) => x.toFixed(1);

const rng = mulberry32(SEED);
Math.random = rng; // AI 的平手隨機也固定，可重現

console.log(`1+N 功能牌賓果模擬｜每組 ${GAMES} 局｜seed ${SEED}${NO_CARDS ? "｜不放功能牌" : FN_SCALE !== 1 ? `｜功能牌 ×${FN_SCALE}` : ""}${CLASSIC ? "｜規格原版" : ""}${TO_END ? "｜玩到最後" : ""}`);
console.log("時間是估計值（見程式裡的 T），用來比較，不是實測。\n");

const rows = [];
for (const lines of LINE_LIST) {
  for (const n of PLAYER_LIST) {
    const res = [];
    for (let g = 0; g < GAMES; g++) res.push(playGame(n, lines, rng));
    const used = {};
    for (const r of res) for (const [k, v] of Object.entries(r.used)) used[k] = (used[k] || 0) + v;
    const turns = res.map((r) => r.turns);
    const mins = res.map((r) => r.time / 60);
    rows.push({
      線: lines, 人數: n,
      "回合(平均)": f1(avg(turns)),
      "每人輪到": f1(avg(turns) / n),
      "叫號數": f1(avg(res.map((r) => r.calls))),
      "分鐘(平均)": f1(avg(mins)),
      "分鐘(P90)": f1(pct(mins, 0.9)),
      "抽到功能牌": f1(avg(res.map((r) => r.fnDrawn))),
      "攻擊": f1(avg(res.map((r) => r.attacks))),
      "防禦成功%": f1((100 * res.reduce((a, r) => a + r.defended, 0)) / Math.max(1, res.reduce((a, r) => a + r.attacks, 0))),
      "全場事件%": f1((100 * res.filter((r) => r.events > 0).length) / res.length),
      "贏線含外卡章%": f1((100 * res.filter((r) => r.winnerWildLine).length) / res.length),
    });
    if (PLAYER_LIST.length === 1 || n === 10) {
      const per = Object.entries(used).sort((a, b) => b[1] - a[1])
        .map(([k, v]) => `${CARDS[k].name} ${(v / GAMES).toFixed(2)}`).join("、");
      rows[rows.length - 1].note = per;
    }
  }
}
console.table(rows.map(({ note, ...r }) => r));
for (const r of rows) if (r.note) console.log(`${r.線} 條線 ${r.人數} 人，每局平均用掉：${r.note}`);
