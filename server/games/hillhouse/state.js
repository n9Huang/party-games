// 山中小屋桌遊輔助：純狀態（不碰房間、Socket、計時器），方便測試。
// 系統只「記錄＋顯示」，不判規則：數值、骰子、抽牌效果都由玩家照做後自己回報。
// 每一個會改變狀態的動作都先存一份快照，「上一步」＝還原最近一份（任何人都能按，紀錄寫是誰撤的）。
const { GameError } = require("../../errors");

const FLOORS = ["basement", "ground", "upper", "roof"];
const STATS = ["spd", "mgt", "san", "kno"];
const DIRS = [[0, -1], [1, 0], [0, 1], [-1, 0]]; // 上右下左（y 往下為正）
const CARD_TYPES = ["event", "omen", "item"];
const MAX_UNDO = 60;
const MAX_LOG = 80;

const tileKey = (floor, x, y) => `${floor}:${x}:${y}`;
const parseKey = (k) => {
  const [floor, x, y] = String(k).split(":");
  return { floor, x: Number(x), y: Number(y) };
};
const clone = (o) => JSON.parse(JSON.stringify(o));
const int = (v, lo, hi) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= lo && n <= hi ? n : null;
};

function shuffle(arr, rng) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// 旋轉後的門：rot 是順時針轉幾個 90°；回傳 [上,右,下,左]
function rotDoors(doors, rot) {
  const out = [0, 0, 0, 0];
  for (let d = 0; d < 4; d++) out[(d + rot) % 4] = doors[d] ? 1 : 0;
  return out;
}

class HillState {
  // data：{ rooms, cards, characters, markers, haunts }（data/hillhouse/*.json 讀進來的）
  constructor(data, playerIds, opts = {}) {
    this.data = data;
    this.rng = opts.rng || Math.random;
    this.rooms = new Map(data.rooms.map((r) => [r.id, r]));
    this.cards = new Map(data.cards.map((c) => [c.id, c]));
    this.chars = new Map(data.characters.map((c) => [c.id, c]));
    this.markerTypes = new Map(data.markers.map((m) => [m.id, m]));
    this.haunts = new Map(data.haunts.haunts.map((h) => [h.no, h]));
    this.undoStack = [];
    const s = {
      phase: "pick", // pick 選角色 → explore 探索 → haunt 鬼魂後 → final 結束
      order: playerIds.slice(),
      players: {},
      turn: 0,
      moved: {}, // tokenId -> 這回合走了幾格
      tiles: {},
      tileN: 0,
      roomDeck: shuffle(data.rooms.filter((r) => !r.start).map((r) => r.id), this.rng),
      decks: {},
      pending: null, // 正在放的新房間
      prompt: null, // 翻到有符號的房間：提示要抽哪種牌 { type, key }
      card: null, // 正在顯示的牌 { id, by, n }
      cardN: 0,
      omens: 0,
      lastOmen: null, // { cardId, key, by }
      hauntCheck: null, // { omens, n, result?, triggered? }
      suggestion: null, // 鬼魂建議
      haunt: null,
      tokens: [],
      tokenN: 0,
      reveals: [],
      revealN: 0,
      dice: null, // 最近一次骰子 { by, total, faces, purpose, n }
      diceN: 0,
      winner: null,
      log: [],
      logN: 0,
    };
    for (const t of CARD_TYPES) s.decks[t] = shuffle(data.cards.filter((c) => c.type === t).map((c) => c.id), this.rng);
    for (const pid of playerIds) s.players[pid] = this.newPlayer();
    for (const r of data.rooms.filter((r) => r.start)) {
      const k = tileKey(r.start, 0, 0);
      s.tiles[k] = { roomId: r.id, floor: r.start, x: 0, y: 0, rot: 0, n: 0 };
    }
    this.s = s;
  }
  newPlayer() {
    return { charId: null, stats: null, cards: [], dead: false };
  }

  // ---------- 小工具 ----------
  startKey() {
    const r = this.data.rooms.find((x) => x.start === "ground") || this.data.rooms.find((x) => x.start);
    return tileKey(r.start, 0, 0);
  }
  log(who, key, vars) {
    const s = this.s;
    s.log.push({ n: ++s.logN, at: Date.now(), who: who || null, key, vars: vars || {} });
    if (s.log.length > MAX_LOG) s.log.shift();
  }
  // 改狀態前先存快照（label 給「上一步」紀錄用）
  snap(label) {
    this.undoStack.push({ label: label || null, s: JSON.stringify(this.s) });
    if (this.undoStack.length > MAX_UNDO) this.undoStack.shift();
  }
  undo(who) {
    const last = this.undoStack.pop();
    if (!last) throw new GameError("err.hh.noUndo", "沒有可以撤回的動作");
    const keepLogN = this.s.logN;
    const undone = this.s.log[this.s.log.length - 1];
    this.s = JSON.parse(last.s);
    this.s.logN = keepLogN; // 紀錄編號一直往上，畫面才知道有新紀錄
    this.log(who, "hh.log.undo", { what: undone ? undone.key : "", vars: undone ? undone.vars : {} });
    return true;
  }
  canUndo() {
    return this.undoStack.length > 0;
  }
  player(pid) {
    const p = this.s.players[pid];
    if (!p) throw new GameError("err.hh.notInGame", "你不在這一局裡");
    return p;
  }
  heroToken(pid) {
    return this.s.tokens.find((t) => t.kind === "hero" && t.controller === pid) || null;
  }
  statValue(pid, stat) {
    const p = this.s.players[pid];
    if (!p || !p.charId) return null;
    const ch = this.chars.get(p.charId);
    const i = p.stats[stat];
    return i < 0 ? 0 : ch.stats[stat].track[i];
  }
  currentPid() {
    const s = this.s;
    if (!s.order.length) return null;
    return s.order[((s.turn % s.order.length) + s.order.length) % s.order.length];
  }
  roomName(key) {
    const t = this.s.tiles[key];
    const r = t && this.rooms.get(t.roomId);
    return r ? r.name : "?";
  }
  // 這格的門（已旋轉）
  doorsAt(key) {
    const t = this.s.tiles[key];
    if (!t) return [0, 0, 0, 0];
    return rotDoors(this.rooms.get(t.roomId).doors, t.rot);
  }
  // 同一層沿著「兩邊都有門」走的最短距離；換樓層算 1（樓梯怎麼走由玩家自己判斷）
  distance(fromKey, toKey) {
    if (fromKey === toKey) return 0;
    const a = parseKey(fromKey);
    const b = parseKey(toKey);
    if (a.floor !== b.floor) return 1;
    const seen = new Set([fromKey]);
    let frontier = [fromKey];
    for (let d = 1; d < 60 && frontier.length; d++) {
      const next = [];
      for (const k of frontier) {
        const p = parseKey(k);
        const doors = this.doorsAt(k);
        for (let dir = 0; dir < 4; dir++) {
          if (!doors[dir]) continue;
          const nk = tileKey(p.floor, p.x + DIRS[dir][0], p.y + DIRS[dir][1]);
          if (seen.has(nk) || !this.s.tiles[nk]) continue;
          if (!this.doorsAt(nk)[(dir + 2) % 4]) continue;
          if (nk === toKey) return d;
          seen.add(nk);
          next.push(nk);
        }
      }
      frontier = next;
    }
    // 沒有連通的路（例如祕密通道、特殊規則）：用格子距離估，玩家自己判斷
    return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
  }

  // ---------- 選角色 ----------
  pick(pid, charId) {
    const s = this.s;
    if (s.phase !== "pick") throw new GameError("err.hh.wrongPhase", "現在不能這樣做");
    const p = this.player(pid);
    const ch = this.chars.get(charId);
    if (!ch) throw new GameError("err.hh.badChar", "沒有這個角色");
    const taken = Object.entries(s.players).find(([id, x]) => id !== pid && x.charId === charId);
    if (taken) throw new GameError("err.hh.charTaken", "這個角色已經有人選了");
    this.snap();
    p.charId = charId;
    p.stats = {};
    for (const st of STATS) p.stats[st] = ch.stats[st].start;
    this.log(pid, "hh.log.pick", { char: ch.name });
  }
  addPlayer(pid) {
    const s = this.s;
    if (s.players[pid]) return;
    s.players[pid] = this.newPlayer();
    s.order.push(pid);
  }
  // 開始探索：選好角色的人在玄關放棋子；沒選的人自動分配剩下的角色
  beginExplore(who) {
    const s = this.s;
    if (s.phase !== "pick") throw new GameError("err.hh.wrongPhase", "現在不能這樣做");
    this.snap();
    const free = this.data.characters.filter((c) => !Object.values(s.players).some((p) => p.charId === c.id));
    for (const pid of s.order) {
      const p = s.players[pid];
      if (p.charId || !free.length) continue;
      const ch = free.shift();
      p.charId = ch.id;
      p.stats = {};
      for (const st of STATS) p.stats[st] = ch.stats[st].start;
    }
    s.order = s.order.filter((pid) => s.players[pid].charId);
    const start = this.startKey();
    for (const pid of s.order) {
      s.tokens.push({ id: "t" + ++s.tokenN, kind: "hero", typeId: s.players[pid].charId, key: start, count: 1, controller: pid });
    }
    s.phase = "explore";
    s.turn = 0;
    s.moved = {};
    this.log(who, "hh.log.begin", {});
  }

  // ---------- 地圖：翻新房間 ----------
  // 從 fromKey 那格的某扇門往外開：從房間牌堆抽第一張「這層能放」的房間（不能放的留在牌堆）
  explore(who, floor, x, y, fromKey) {
    const s = this.s;
    if (s.phase !== "explore" && s.phase !== "haunt") throw new GameError("err.hh.wrongPhase", "現在不能這樣做");
    if (s.pending) throw new GameError("err.hh.pending", "先把正在放的房間放好");
    if (!FLOORS.includes(floor)) throw new GameError("err.hh.badMove", "位置不對");
    x = int(x, -20, 20);
    y = int(y, -20, 20);
    if (x === null || y === null) throw new GameError("err.hh.badMove", "位置不對");
    const key = tileKey(floor, x, y);
    if (s.tiles[key]) throw new GameError("err.hh.occupied", "這裡已經有房間了");
    const from = s.tiles[fromKey];
    const fp = parseKey(fromKey);
    const dir = DIRS.findIndex(([dx, dy]) => fp.x + dx === x && fp.y + dy === y);
    if (!from || fp.floor !== floor || dir < 0 || !this.doorsAt(fromKey)[dir]) throw new GameError("err.hh.noDoor", "這邊沒有門");
    const idx = s.roomDeck.findIndex((id) => this.rooms.get(id).floors.includes(floor));
    if (idx < 0) throw new GameError("err.hh.noRoom", "這一層沒有房間可以翻了");
    this.snap();
    const roomId = s.roomDeck.splice(idx, 1)[0];
    const need = (dir + 2) % 4; // 新房間要有朝回去的門
    const rots = [0, 1, 2, 3].filter((r) => rotDoors(this.rooms.get(roomId).doors, r)[need]);
    s.pending = { roomId, floor, x, y, fromKey, need, rots, rot: rots[0], by: who };
  }
  rotatePending() {
    const p = this.s.pending;
    if (!p) return;
    const i = p.rots.indexOf(p.rot);
    p.rot = p.rots[(i + 1) % p.rots.length];
  }
  cancelPending() {
    const p = this.s.pending;
    if (!p) return;
    this.s.roomDeck.unshift(p.roomId); // 放回牌堆頂
    this.s.pending = null;
  }
  // 放下：新房間亮起；有符號就提示抽牌；目前回合的玩家棋子自動走進去
  confirmPending(who) {
    const s = this.s;
    const p = s.pending;
    if (!p) return null;
    const key = tileKey(p.floor, p.x, p.y);
    s.tiles[key] = { roomId: p.roomId, floor: p.floor, x: p.x, y: p.y, rot: p.rot, n: ++s.tileN };
    s.pending = null;
    const room = this.rooms.get(p.roomId);
    this.log(who, "hh.log.tile", { room: room.name, floor: p.floor });
    const cur = this.currentPid();
    const hero = cur && this.heroToken(cur);
    if (hero && hero.key === p.fromKey) {
      hero.key = key;
      s.moved[hero.id] = (s.moved[hero.id] || 0) + 1;
    }
    s.prompt = room.symbol ? { type: room.symbol, key } : null;
    return key;
  }

  // ---------- 棋子 ----------
  moveToken(who, tokenId, key) {
    const s = this.s;
    const t = s.tokens.find((x) => x.id === tokenId);
    if (!t) throw new GameError("err.hh.noToken", "找不到這個棋子");
    if (!s.tiles[key]) throw new GameError("err.hh.badMove", "位置不對");
    if (t.key === key) return 0;
    this.snap();
    const d = this.distance(t.key, key);
    const from = t.key;
    t.key = key;
    if (t.kind !== "marker") s.moved[t.id] = (s.moved[t.id] || 0) + d;
    this.log(who, "hh.log.move", { token: this.tokenName(t), from: this.roomName(from), to: this.roomName(key), d });
    return d;
  }
  tokenName(t) {
    if (t.kind === "hero") {
      const ch = this.chars.get(t.typeId);
      return ch ? ch.name : "?";
    }
    if (t.kind === "marker") {
      const m = this.markerTypes.get(t.typeId);
      return m ? m.name : "?";
    }
    const m = this.monsterDef(t.typeId);
    return m ? m.name : "?";
  }
  // 這個棋子的速度（英雄＝目前速度，怪物＝數值表的速度）
  tokenSpeed(t) {
    if (t.kind === "hero") return this.statValue(t.controller, "spd");
    if (t.kind === "monster") return t.stats && t.stats.spd != null ? t.stats.spd : null;
    return null;
  }
  addMarker(who, key, typeId) {
    const s = this.s;
    if (!s.tiles[key]) throw new GameError("err.hh.badMove", "位置不對");
    const m = this.markerTypes.get(typeId);
    if (!m) throw new GameError("err.hh.badMarker", "沒有這種標記");
    this.snap();
    s.tokens.push({ id: "t" + ++s.tokenN, kind: "marker", typeId, key, count: 1, controller: null });
    this.log(who, "hh.log.marker", { marker: m.name, room: this.roomName(key) });
  }
  removeToken(who, tokenId) {
    const s = this.s;
    const t = s.tokens.find((x) => x.id === tokenId);
    if (!t || t.kind === "hero") throw new GameError("err.hh.noToken", "找不到這個棋子");
    this.snap();
    s.tokens = s.tokens.filter((x) => x !== t);
    this.log(who, "hh.log.removeToken", { token: this.tokenName(t), room: this.roomName(t.key) });
  }
  setTokenCount(who, tokenId, count) {
    const t = this.s.tokens.find((x) => x.id === tokenId);
    const n = int(count, 1, 99);
    if (!t || t.kind === "hero" || n === null) return;
    this.snap();
    t.count = n;
    this.log(who, "hh.log.count", { token: this.tokenName(t), n });
  }

  // ---------- 回合 ----------
  nextTurn(who) {
    const s = this.s;
    if (s.phase !== "explore" && s.phase !== "haunt") return;
    this.snap();
    s.prompt = null;
    s.moved = {};
    // 跳過已經死掉的人
    for (let i = 0; i < s.order.length; i++) {
      s.turn++;
      const pid = this.currentPid();
      if (!s.players[pid].dead) break;
    }
    this.log(who, "hh.log.turn", { pid: this.currentPid() });
  }

  // ---------- 數值 ----------
  changeStat(who, pid, stat, delta) {
    const s = this.s;
    const p = this.player(pid);
    if (!p.charId || !STATS.includes(stat)) throw new GameError("err.hh.badStat", "數值不對");
    const d = int(delta, -8, 8);
    if (!d) return;
    const before = p.stats[stat];
    const next = Math.max(-1, Math.min(7, before + d));
    if (next === before) return;
    this.snap();
    p.stats[stat] = next;
    const wasDead = p.dead;
    p.dead = STATS.some((st) => p.stats[st] < 0);
    this.log(who, "hh.log.stat", { pid, stat, from: before < 0 ? "💀" : this.chars.get(p.charId).stats[stat].track[before], to: this.statValue(pid, stat) });
    if (p.dead && !wasDead) this.log(who, "hh.log.dead", { pid });
  }

  // ---------- 骰子（每顆 0、1、2）----------
  // total 有給＝實體骰手動輸入；沒給＝伺服器幫忙擲 n 顆
  dice(who, { n, total, purpose }) {
    const s = this.s;
    const count = int(n, 1, 8);
    let faces = null;
    let sum = int(total, 0, 16);
    if (sum === null) {
      if (!count) throw new GameError("err.hh.badDice", "骰子數量不對");
      faces = [];
      for (let i = 0; i < count; i++) faces.push(Math.floor(this.rng() * 3));
      sum = faces.reduce((a, b) => a + b, 0);
    }
    const pur = ["attack", "check", "haunt", "other"].includes(purpose) ? purpose : "other";
    this.snap();
    s.dice = { by: who, total: sum, faces, n: count || null, purpose: pur, seq: ++s.diceN };
    this.log(who, "hh.log.dice", { total: sum, purpose: pur });
    return sum;
  }

  // ---------- 抽牌 ----------
  draw(who, type) {
    const s = this.s;
    if (!CARD_TYPES.includes(type)) throw new GameError("err.hh.badCard", "沒有這種牌");
    if (s.phase !== "explore" && s.phase !== "haunt") throw new GameError("err.hh.wrongPhase", "現在不能這樣做");
    if (!s.decks[type].length) throw new GameError("err.hh.deckEmpty", "這疊牌抽完了");
    this.snap();
    const id = s.decks[type].shift();
    const by = this.currentPid();
    const card = this.cards.get(id);
    s.card = { id, by, n: ++s.cardN };
    s.prompt = null;
    if (type !== "event" && by) s.players[by].cards.push(id); // 物品、預兆直接放到這位玩家手上
    this.log(who, "hh.log.draw", { pid: by, card: card.name, type });
    if (type === "omen") {
      s.omens++;
      const hero = by && this.heroToken(by);
      s.lastOmen = { cardId: id, key: hero ? hero.key : null, by };
      // 探索階段抽到預兆：提醒擲鬼魂骰
      if (s.phase === "explore") s.hauntCheck = { omens: s.omens, dice: this.data.haunts.hauntRoll.dice, n: s.cardN };
    }
    return id;
  }
  closeCard() {
    this.s.card = null;
  }
  // 手上的牌：給別人或丟掉
  giveCard(who, cardId, to) {
    const s = this.s;
    const p = this.player(who);
    const i = p.cards.indexOf(cardId);
    if (i < 0) throw new GameError("err.hh.noCard", "你沒有這張牌");
    if (to && !s.players[to]) throw new GameError("err.hh.notInGame", "你不在這一局裡");
    this.snap();
    p.cards.splice(i, 1);
    const name = this.cards.get(cardId).name;
    if (to) {
      s.players[to].cards.push(cardId);
      this.log(who, "hh.log.give", { card: name, to });
    } else this.log(who, "hh.log.drop", { card: name });
  }

  // ---------- 鬼魂 ----------
  // 鬼魂骰結果：總和 < 已抽預兆數 → 觸發（規則寫在 data/hillhouse/haunts.json 的 hauntRoll）
  hauntRoll(who, total) {
    const s = this.s;
    const hc = s.hauntCheck;
    if (!hc || s.phase !== "explore") throw new GameError("err.hh.wrongPhase", "現在不能這樣做");
    let sum = int(total, 0, 16);
    let faces = null;
    if (sum === null) {
      faces = [];
      for (let i = 0; i < hc.dice; i++) faces.push(Math.floor(this.rng() * 3));
      sum = faces.reduce((a, b) => a + b, 0);
    }
    this.snap();
    const triggered = sum < s.omens;
    s.hauntCheck = { ...hc, result: sum, faces, triggered };
    this.log(who, triggered ? "hh.log.hauntYes" : "hh.log.hauntNo", { total: sum, omens: s.omens });
    if (triggered) s.suggestion = this.suggest();
    return triggered;
  }
  dismissHauntCheck() {
    this.s.hauntCheck = null;
  }
  // 手動打開鬼魂建議（例如實體骰已經擲過、或要直接指定劇本）
  openSuggestion(no) {
    const s = this.s;
    if (s.phase !== "explore") throw new GameError("err.hh.wrongPhase", "現在不能這樣做");
    s.suggestion = this.suggest(no);
  }
  closeSuggestion() {
    this.s.suggestion = null;
  }
  // 系統建議：預兆 × 房間 查表 → 劇本；照劇本的叛徒規則算叛徒（同分列出來讓人選）
  suggest(forceNo) {
    const s = this.s;
    const table = this.data.haunts.table || {};
    let no = forceNo != null ? Number(forceNo) : null;
    const lo = s.lastOmen;
    if (no == null && lo) {
      const row = table[lo.cardId] || {};
      const roomId = lo.key && s.tiles[lo.key] ? s.tiles[lo.key].roomId : null;
      no = row[roomId] != null ? row[roomId] : row["*"] != null ? row["*"] : null;
    }
    if (!this.haunts.has(no)) no = this.data.haunts.haunts[0].no;
    const h = this.haunts.get(no);
    const trigger = lo && lo.by && s.players[lo.by] ? lo.by : this.currentPid();
    const tr = this.traitorFor(h, trigger);
    return { no, trigger, traitor: tr.traitor, ties: tr.ties, rule: h.traitor.rule, stat: h.traitor.stat || null, hidden: !!h.traitor.hidden };
  }
  traitorFor(h, trigger) {
    const s = this.s;
    const alive = s.order.filter((pid) => !s.players[pid].dead);
    const rule = h.traitor.rule;
    if (rule === "none" || rule === "solo") return { traitor: null, ties: [] };
    if (rule === "trigger") return { traitor: trigger, ties: [] };
    if (rule === "left") {
      const i = s.order.indexOf(trigger);
      for (let k = 1; k <= s.order.length; k++) {
        const pid = s.order[(i + k) % s.order.length];
        if (!s.players[pid].dead) return { traitor: pid, ties: [] };
      }
      return { traitor: trigger, ties: [] };
    }
    if (rule === "highest" || rule === "lowest") {
      const vals = alive.map((pid) => [pid, this.statValue(pid, h.traitor.stat)]);
      const best = rule === "highest" ? Math.max(...vals.map((v) => v[1])) : Math.min(...vals.map((v) => v[1]));
      const ties = vals.filter((v) => v[1] === best).map((v) => v[0]);
      // 同分：觸發者優先，否則交給人選（先預選第一位）
      if (ties.includes(trigger)) return { traitor: trigger, ties: ties.length > 1 ? ties : [] };
      return { traitor: ties[0] || null, ties: ties.length > 1 ? ties : [] };
    }
    return { traitor: trigger, ties: [] };
  }
  // 確認後開始鬼魂：每位玩家 → 分到哪一份劇本
  startHaunt(who, no, traitorPid) {
    const s = this.s;
    if (s.phase !== "explore") throw new GameError("err.hh.wrongPhase", "現在不能這樣做");
    const h = this.haunts.get(Number(no));
    if (!h) throw new GameError("err.hh.badHaunt", "沒有這個劇本");
    const rule = h.traitor.rule;
    const needTraitor = rule !== "none" && rule !== "solo";
    if (needTraitor && !s.players[traitorPid]) throw new GameError("err.hh.pickTraitor", "請選一位叛徒");
    this.snap();
    const sideOf = (role) => (h.sides.find((x) => x.role === role) || h.sides[0]).id;
    const assign = {};
    for (const pid of s.order) {
      if (rule === "solo") assign[pid] = sideOf("solo");
      else if (!needTraitor) assign[pid] = sideOf("heroes");
      else assign[pid] = pid === traitorPid ? sideOf("traitor") : sideOf("heroes");
    }
    s.haunt = {
      no: h.no,
      assign,
      traitor: needTraitor ? traitorPid : null,
      hidden: !!h.traitor.hidden,
      setupDone: h.setup.map(() => false),
      trigger: s.suggestion ? s.suggestion.trigger : null,
      seq: s.cardN,
    };
    s.phase = "haunt";
    s.suggestion = null;
    s.hauntCheck = null;
    s.prompt = null;
    this.log(who, "hh.log.haunt", { no: h.no, name: h.name });
  }
  hauntDef() {
    return this.s.haunt ? this.haunts.get(this.s.haunt.no) : null;
  }
  monsterDef(typeId) {
    for (const h of this.haunts.values()) {
      for (const m of h.monsters || []) if (m.id === typeId) return m;
      for (const side of h.sides) for (const m of side.monsters || []) if (m.id === typeId) return m;
    }
    return null;
  }
  // 怪物歸誰控制：劇本陣營裡的怪物給該陣營第一位玩家（通常是叛徒）；劇本共用的怪物沒人控制（iPad 調）
  monsterController(typeId) {
    const h = this.hauntDef();
    if (!h) return null;
    const side = h.sides.find((x) => (x.monsters || []).some((m) => m.id === typeId));
    if (!side) return null;
    return this.s.order.find((pid) => this.s.haunt.assign[pid] === side.id) || null;
  }
  setupCheck(who, i, done) {
    const h = this.s.haunt;
    if (!h || !(i in h.setupDone)) return;
    this.snap();
    h.setupDone[i] = !!done;
  }
  // 放怪物（開場設置清單、或劇本中途）
  addMonster(who, typeId, key, count) {
    const s = this.s;
    const m = this.monsterDef(typeId);
    if (!m || !s.haunt) throw new GameError("err.hh.badMonster", "沒有這種怪物");
    if (!s.tiles[key]) throw new GameError("err.hh.badMove", "位置不對");
    const n = int(count, 1, 99) || 1;
    this.snap();
    const vis = m.vis || "reveal";
    s.tokens.push({ id: "t" + ++s.tokenN, kind: "monster", typeId, key, count: n, controller: this.monsterController(typeId), stats: { ...m.stats }, revealed: vis === "public" });
    this.log(who, "hh.log.monster", { token: m.name, n, room: this.roomName(key) });
  }
  monsterStat(who, tokenId, stat, delta) {
    const t = this.s.tokens.find((x) => x.id === tokenId && x.kind === "monster");
    if (!t || !(stat in t.stats)) throw new GameError("err.hh.noToken", "找不到這個棋子");
    if (who !== null && t.controller !== who) throw new GameError("err.hh.notYours", "這不是你控制的");
    const d = int(delta, -9, 9);
    if (!d) return;
    this.snap();
    t.stats[stat] = Math.max(0, t.stats[stat] + d);
    if (t.revealed) this.log(who, "hh.log.monsterStat", { token: this.tokenName(t), stat, to: t.stats[stat] });
  }
  // 揭露：劇本裡標「可揭露」的段落，或自己控制的怪物數值 → 推到 iPad
  reveal(pid, what) {
    const s = this.s;
    const h = this.hauntDef();
    if (!h || s.phase !== "haunt") throw new GameError("err.hh.wrongPhase", "現在不能這樣做");
    if (what.kind === "monster") {
      const t = s.tokens.find((x) => x.id === what.tokenId && x.kind === "monster");
      if (!t || t.controller !== pid) throw new GameError("err.hh.notYours", "這不是你控制的");
      this.snap();
      t.revealed = !t.revealed;
      if (t.revealed) this.log(pid, "hh.log.revealMonster", { token: this.tokenName(t) });
      return;
    }
    const sideId = s.haunt.assign[pid];
    const side = h.sides.find((x) => x.id === sideId);
    const i = int(what.idx, 0, 50);
    const sec = side && side.sections[i];
    if (!sec || sec.vis !== "reveal") throw new GameError("err.hh.cantReveal", "這段不能公開");
    if (s.reveals.some((r) => r.sideId === sideId && r.idx === i && r.pid === pid)) return;
    this.snap();
    s.reveals.push({ id: "r" + ++s.revealN, pid, sideId, idx: i, title: sec.title, text: sec.text, hidden: false });
    this.log(pid, "hh.log.reveal", { title: sec.title });
  }
  hideReveal(id) {
    const r = this.s.reveals.find((x) => x.id === id);
    if (r) r.hidden = !r.hidden;
  }
  // 宣告結果：哪一方贏（solo 時是哪一位）
  finish(who, winner) {
    const s = this.s;
    if (s.phase !== "haunt") throw new GameError("err.hh.wrongPhase", "現在不能這樣做");
    this.snap();
    s.winner = winner || null;
    s.phase = "final";
    this.log(who, "hh.log.final", {});
  }
}

HillState.FLOORS = FLOORS;
HillState.STATS = STATS;
HillState.DIRS = DIRS;
HillState.rotDoors = rotDoors;
HillState.tileKey = tileKey;
HillState.parseKey = parseKey;
module.exports = { HillState };
