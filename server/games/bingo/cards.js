// 賓果的共用狀態與功能牌效果（純函式：只改傳進來的 state，不碰計時、連線、畫面）。
// 「誰在什麼時候做什麼選擇」由呼叫端決定：遊戲本體（index.js）等玩家按、模擬程式（tools/bingo-sim.js）用 AI 決定。

const B = require("./board");
const { Deck } = require("./deck");

function newStats() {
  return {
    steals: 0,      // 偷取成功（含反制偷回）→ 神偷
    attacked: 0,    // 被攻擊次數 → 頭號目標
    defended: 0,    // 成功防禦（抵擋＋反制）→ 銅牆鐵壁
    luckyCells: 0,  // 靠三選一／大富豪自己湊到的格數 → 天選之人
    listenTurns: 0, // 聽牌持續了幾個回合 → 最慘（聽最久卻沒贏）
  };
}

// targetLines：勝利條件 1／2 條線
// dealStart：開局每人先發 1 張功能牌（決定 A，預設開）
function createState(rng, playerIds, { composition, targetLines = 1, dealStart = true } = {}) {
  const deck = new Deck(rng, composition);
  const players = playerIds.map((id) => ({ id, board: B.createBoard(rng), hand: null, done: false, rank: 0, stats: newStats() }));
  if (dealStart) for (const p of players) p.hand = deck.dealStartCard()?.kind || null;
  return {
    rng,
    targetLines,
    deck,
    called: new Set(),
    calls: [], // { n, by, source }：source = draw／pick3／callNum／tycoon
    players,
  };
}

function player(state, id) {
  return state.players.find((p) => p.id === id);
}

// 統計加分（頒獎用）：同時記「第幾次事件時達到這個數字」，同分時先達到的人得獎
function bump(state, p, key, n = 1) {
  if (!p || !n) return;
  p.stats[key] += n;
  p.statAt = p.statAt || {};
  state.statSeq = (state.statSeq || 0) + 1;
  p.statAt[key] = state.statSeq;
}

// 賽後頒獎（M4b）：每個獎只給最高的那位；同分給先達到的人；數字是 0 不頒。
// 「最慘」只給沒連線的人（聽牌最久卻沒贏）。回傳 [{ key, id, n }]
const AWARDS = [
  { key: "thief", stat: "steals" },
  { key: "target", stat: "attacked" },
  { key: "wall", stat: "defended" },
  { key: "lucky", stat: "luckyCells" },
  { key: "unlucky", stat: "listenTurns", losersOnly: true },
];
function awards(state) {
  const out = [];
  for (const a of AWARDS) {
    let best = null;
    for (const p of state.players) {
      if (a.losersOnly && p.rank > 0) continue;
      const n = p.stats[a.stat];
      if (!n) continue;
      const at = (p.statAt && p.statAt[a.stat]) || 0;
      if (!best || n > best.n || (n === best.n && at < best.at)) best = { id: p.id, n, at };
    }
    if (best) out.push({ key: a.key, id: best.id, n: best.n });
  }
  return out;
}

// 每回合結束：還在聽牌的人「聽牌回合數」+1（最慘獎）
function countListening(state) {
  for (const p of state.players) if (!p.done && B.isListening(p.board, state.called, state.targetLines)) bump(state, p, "listenTurns");
}

// 叫號：全場適用。從牌堆拿掉同號（指定數字時它還在牌堆裡）
function callNumber(state, n, by, source) {
  if (state.called.has(n)) return false;
  state.called.add(n);
  state.calls.push({ n, by, source });
  state.deck.removeNumber(n);
  if (source === "pick3" || source === "tycoon") {
    const p = player(state, by);
    if (p && p.board.some((c) => c.n === n)) bump(state, p, "luckyCells");
  }
  return true;
}

// 還沒叫過、也不在某個盤面上的號碼（偷取後換上去的新號碼）
function replacementNumbers(state, board) {
  const onBoard = new Set(board.map((c) => c.n));
  const out = [];
  for (let n = 1; n <= 75; n++) if (!state.called.has(n) && !onBoard.has(n)) out.push(n);
  return out;
}

// 能不能偷這個人：有可偷的格子，而且還有號碼可以換上去（邊界情況：都沒有 → 灰色）
function canSteal(state, targetId) {
  const t = player(state, targetId);
  if (!t || t.done) return false;
  return B.stealableCells(t.board, state.called).length > 0 && replacementNumbers(state, t.board).length > 0;
}

// 偷走目標的一格：格子留原位，章消失，號碼換成還沒叫過、他盤上也沒有的號碼
function stealCell(state, targetId, idx) {
  const t = player(state, targetId);
  if (!B.stealableCells(t.board, state.called).includes(idx)) return null;
  const pool = replacementNumbers(state, t.board);
  if (!pool.length) return null;
  const n = pool[Math.floor(state.rng() * pool.length)];
  t.board[idx] = { n, stamped: false, wild: false };
  return n;
}

// 外卡章／偷來的章：蓋在自己任一未蓋章的格子，直接算已蓋章
function placeWild(state, pid, idx) {
  const p = player(state, pid);
  const c = p.board[idx];
  if (!c || c.stamped) return false;
  c.stamped = true;
  c.wild = true;
  return true;
}

// 重置格子：打亂某人 24 格（章跟著走）
function resetBoard(state, pid) {
  B.shuffleBoard(player(state, pid).board, state.rng);
}

// 全場事件
function eventSwapHands(state) {
  // 依隨機順序把手牌傳給下一人；沒牌的人也參與傳遞（傳「空」，待確認 #13）
  const ps = B.shuffle(state.players.filter((p) => !p.done), state.rng);
  const hands = ps.map((p) => p.hand);
  ps.forEach((p, i) => { p.hand = hands[(i - 1 + ps.length) % ps.length]; });
}
function eventShuffleAll(state) {
  for (const p of state.players) if (!p.done) B.shuffleBoard(p.board, state.rng);
}
// 12-10：「牌堆重洗」看不出效果，刪掉；換成下面 4 個
// 雙號連發：事件後補叫 2 個號碼（呼叫端看回傳的 refill）
function eventDoubleCall() {
  return { refill: 2 };
}
// 全員發牌：沒手牌的人各發 1 張主動／防禦牌（同開局發牌，不發大富豪、全場事件）；牌堆沒有就發到沒有為止
function eventDealAll(state) {
  for (const p of B.shuffle(state.players.filter((x) => !x.done && !x.hand), state.rng)) {
    const c = state.deck.dealStartCard();
    if (!c) break;
    p.hand = c.kind;
  }
}
// 天降外卡：每個人隨機一格沒蓋章的格子蓋外卡章（可能直接連線，要自己按賓果）
function eventWildRain(state) {
  for (const p of state.players) {
    if (p.done) continue;
    const cells = B.unstampedCells(p.board);
    if (cells.length) placeWild(state, p.id, cells[Math.floor(state.rng() * cells.length)]);
  }
}
// 炸彈：每個人隨機炸掉 1 個已蓋章的格子（中心格、外卡章不算），號碼換成還沒叫過的新號碼（同偷取）
function eventBomb(state) {
  for (const p of state.players) {
    if (p.done) continue;
    const cells = [];
    p.board.forEach((c, i) => { if (i !== B.FREE && c.stamped && !c.wild) cells.push(i); });
    const pool = replacementNumbers(state, p.board);
    if (!cells.length || !pool.length) continue;
    const idx = cells[Math.floor(state.rng() * cells.length)];
    p.board[idx] = { n: pool[Math.floor(state.rng() * pool.length)], stamped: false, wild: false };
  }
}
// 輪盤上的事件（M4-2）；順序＝輪盤上的位置
const EVENTS = ["swapHands", "shuffleAll", "doubleCall", "dealAll", "wildRain", "bomb"];
const EVENT_FN = { swapHands: eventSwapHands, shuffleAll: eventShuffleAll, doubleCall: eventDoubleCall, dealAll: eventDealAll, wildRain: eventWildRain, bomb: eventBomb };
// 回傳 { refill }：事件後要補叫幾個號碼（預設 1）
function applyEvent(state, key) {
  const r = EVENT_FN[key](state) || {};
  return { refill: r.refill || 1 };
}

// 玩家蓋章（叫到的號碼）。回傳 true＝蓋到；false＝按錯（還沒叫到，前端鎖 3 秒）
function stampCell(state, pid, idx) {
  const c = player(state, pid).board[idx];
  if (!c || c.stamped) return false;
  if (!state.called.has(c.n)) return false;
  c.stamped = true;
  return true;
}

// 可以喊賓果的人（已蓋章連線數達標）
function bingoReady(state) {
  return state.players.filter((p) => !p.done && B.stampedLines(p.board) >= state.targetLines);
}

// 聽牌人數（平板「有 N 人聽牌」，以有效格計算）
function listeningCount(state) {
  return state.players.filter((p) => !p.done && B.isListening(p.board, state.called, state.targetLines)).length;
}

module.exports = {
  createState, player, bump, awards, AWARDS, countListening, callNumber, replacementNumbers, canSteal, stealCell, placeWild, resetBoard,
  eventSwapHands, eventShuffleAll, eventDoubleCall, eventDealAll, eventWildRain, eventBomb, EVENTS, applyEvent, stampCell, bingoReady, listeningCount,
};
