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
  // 全部真相：翻譯好的劇本（haunts）＋ 1–100 還沒翻譯的編號（只有編號和奸徒規則，請照手冊進行）
  static allHaunts(hd) {
    const rules = hd.traitors || {};
    const out = new Map();
    for (const h of hd.haunts || []) out.set(h.no, { ...h, traitor: h.traitor || rules[h.no] || { rule: "trigger" }, setup: h.setup || [], sides: h.sides || [] });
    for (const [k, r] of Object.entries(rules)) {
      const no = Number(k);
      if (out.has(no)) continue;
      const noTraitor = ["none", "hidden", "solo"].includes(r.rule);
      const sides = noTraitor ? [{ id: "heroes", role: "heroes", name: "", color: "#2e86c1", sections: [] }] : [{ id: "traitor", role: "traitor", name: "", color: "#b03a2e", sections: [] }, { id: "heroes", role: "heroes", name: "", color: "#2e86c1", sections: [] }];
      out.set(no, { no, name: "", intro: "", stub: true, traitor: r, setup: [], sides });
    }
    return [...out.values()].sort((a, b) => a.no - b.no);
  }
  // data：{ rooms, cards, characters, markers, haunts }（data/hillhouse/*.json 讀進來的）
  constructor(data, playerIds, opts = {}) {
    this.data = data;
    this.rng = opts.rng || Math.random;
    this.rooms = new Map(data.rooms.map((r) => [r.id, r]));
    this.cards = new Map(data.cards.map((c) => [c.id, c]));
    this.chars = new Map(data.characters.map((c) => [c.id, c]));
    this.markerTypes = new Map(data.markers.map((m) => [m.id, m]));
    this.haunts = new Map(HillState.allHaunts(data.haunts).map((h) => [h.no, h]));
    this.undoStack = [];
    const s = {
      phase: "pick", // pick 選角色 → explore 探索 → haunt 鬼魂後 → final 結束
      order: playerIds.slice(),
      players: {},
      turn: 0,
      turn0: 0, // 開始探索時先手的位置（算「第幾回合」用）
      first: null, // 先手（null＝照生日最近的人）
      firstN: 0, // 按「隨機先手」的次數（畫面轉圈動畫用）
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
      counter: null, // 0～12 回合／傷害計數（要用時才叫出來）{ n }
      discard: { event: [], omen: [], item: [] }, // 棄牌堆（丟掉的牌留著，洗衣房可以換回來）
      winner: null,
      log: [],
      logN: 0,
    };
    for (const t of CARD_TYPES) s.decks[t] = shuffle(data.cards.filter((c) => c.type === t).map((c) => c.id), this.rng);
    for (const pid of playerIds) s.players[pid] = this.newPlayer();
    // 起始房間：pos 是格子位置（預設 0,0）；一樓大廳是 1×3（入口、門廳、大樓梯）
    for (const r of data.rooms.filter((r) => r.start)) {
      const [x, y] = r.pos || [0, 0];
      s.tiles[tileKey(r.start, x, y)] = { roomId: r.id, floor: r.start, x, y, rot: 0, n: 0 };
    }
    this.s = s;
  }
  newPlayer() {
    return { charId: null, stats: null, cards: [], dead: false };
  }

  // ---------- 小工具 ----------
  // 這個房間能不能放在這層：屋頂也能放「樓上」的房間（屋頂臺階板塊的規則）
  fits(roomId, floor) {
    const r = this.rooms.get(roomId);
    return r.floors.includes(floor) || (floor === "roof" && r.floors.includes("upper"));
  }
  tileOf(roomId) {
    return Object.keys(this.s.tiles).find((k) => this.s.tiles[k].roomId === roomId) || null;
  }
  // 房間相連（不靠門）：梯間↔上臺階、板塊規則（地下樓梯↔門廳、煤滑槽→下臺階、屋頂臺階↔上臺階）、成對標記（隱藏梯間、隱藏通道）、植物↔樹屋
  links() {
    const s = this.s;
    const out = [];
    for (const [k, t] of Object.entries(s.tiles)) {
      for (const l of [].concat(this.rooms.get(t.roomId).link || [])) {
        const to = this.tileOf(l.to);
        if (to && to !== k) out.push({ a: k, b: to, oneway: !!l.oneway, kind: "room" });
      }
      // 樓梯：梯間 ↔ 上臺階（rooms.json 的 stairsTo＝通到哪一層的起始房間）
      const up = this.rooms.get(t.roomId).stairsTo;
      const st = up && this.data.rooms.find((r) => r.start === up);
      const stKey = st && this.tileOf(st.id);
      if (stKey) out.push({ a: k, b: stKey, oneway: false, kind: "stairs" });
      // 升降機符號：可以直接到上一層或下一層的臺階（一樓＝門廳），多花 1 點移動（共 2 步）
      if (this.rooms.get(t.roomId).elevator) {
        const fi = HillState.FLOORS_UP.indexOf(parseKey(k).floor);
        for (const f of [HillState.FLOORS_UP[fi - 1], HillState.FLOORS_UP[fi + 1]]) {
          const to = f && this.tileOf(HillState.LANDING[f]);
          if (to && to !== k) out.push({ a: k, b: to, oneway: true, kind: "dumbwaiter", cost: 2 });
        }
      }
    }
    const byType = {};
    for (const tk of s.tokens) if (tk.kind === "marker") (byType[tk.typeId] = byType[tk.typeId] || []).push(tk);
    for (const [typeId, list] of Object.entries(byType)) {
      const m = this.markerTypes.get(typeId);
      if (!m) continue;
      if (m.pair && list.length >= 2 && list[0].key !== list[1].key) out.push({ a: list[0].key, b: list[1].key, oneway: false, kind: typeId });
      if (m.link) {
        const to = this.tileOf(m.link);
        for (const tk of list) if (to && to !== tk.key) out.push({ a: tk.key, b: to, oneway: false, kind: typeId });
      }
    }
    return out;
  }
  startKey() {
    const r = this.data.rooms.find((x) => x.heroStart) || this.data.rooms.find((x) => x.start === "ground") || this.data.rooms.find((x) => x.start);
    const [x, y] = r.pos || [0, 0];
    return tileKey(r.start, x, y);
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
    const links = this.links();
    const lk = links.find((l) => (l.a === fromKey && l.b === toKey) || (!l.oneway && l.b === fromKey && l.a === toKey));
    if (lk) return lk.cost || 1;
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
        for (const l of links) {
          const nk = l.a === k ? l.b : !l.oneway && l.b === k ? l.a : null;
          if (!nk || seen.has(nk) || parseKey(nk).floor !== a.floor) continue;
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
    // 同一張角色卡（正反兩面）只能一個人拿
    const card = ch.card || ch.id;
    const taken = Object.entries(s.players).find(([id, x]) => id !== pid && x.charId && (this.chars.get(x.charId).card || x.charId) === card);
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
  // 排座位：order＝順時針（往左）的座位順序；玩家順序＝座位順序
  setSeats(who, order) {
    const s = this.s;
    if (s.phase === "final" || !Array.isArray(order)) return;
    const keep = [...new Set(order)].filter((pid) => s.players[pid]);
    const next = keep.concat(s.order.filter((pid) => !keep.includes(pid)));
    if (next.join() === s.order.join()) return;
    this.snap();
    if (s.phase !== "pick" && s.order.length) {
      // 遊戲中換座位：目前輪到的人不變、回合數不變
      const cur = this.currentPid();
      const d = next.indexOf(cur) - s.order.indexOf(cur);
      s.turn += d;
      s.turn0 += d;
    }
    s.order = next;
    this.log(who, "hh.log.seats", {});
  }
  // 生日最近（從今天往後數）的人先手；沒有生日資料就第一個座位
  birthdayFirst() {
    const s = this.s;
    const now = new Date();
    const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
    let best = null;
    let bestD = Infinity;
    for (const pid of s.order) {
      const p = s.players[pid];
      const ch = p && p.charId && this.chars.get(p.charId);
      const m = ch && String(ch.birthday || "").match(/(\d+)\D+(\d+)/);
      if (!m) continue;
      let d = Date.UTC(now.getFullYear(), Number(m[1]) - 1, Number(m[2]));
      if (d < today) d = Date.UTC(now.getFullYear() + 1, Number(m[1]) - 1, Number(m[2]));
      if (d - today < bestD) (bestD = d - today), (best = pid);
    }
    return best || s.order[0] || null;
  }
  firstPid() {
    const s = this.s;
    return s.first && s.order.includes(s.first) ? s.first : this.birthdayFirst();
  }
  randomFirst(who) {
    const s = this.s;
    if (s.phase !== "pick" || !s.order.length) return null;
    this.snap();
    s.first = s.order[Math.floor(this.rng() * s.order.length)];
    s.firstN++;
    this.log(who, "hh.log.first", { pid: s.first });
    return s.first;
  }
  round() {
    const s = this.s;
    const n = s.order.length;
    return n ? Math.floor((s.turn - s.turn0) / n) + 1 : 1;
  }
  // 開始探索：選好角色的人在玄關放棋子；沒選的人自動分配剩下的角色
  beginExplore(who) {
    const s = this.s;
    if (s.phase !== "pick") throw new GameError("err.hh.wrongPhase", "現在不能這樣做");
    this.snap();
    const cardOf = (c) => c.card || c.id;
    const used = new Set(Object.values(s.players).filter((p) => p.charId).map((p) => cardOf(this.chars.get(p.charId))));
    const free = [];
    for (const c of this.data.characters) if (!used.has(cardOf(c))) (used.add(cardOf(c)), free.push(c));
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
    s.turn = Math.max(0, s.order.indexOf(this.firstPid()));
    s.turn0 = s.turn;
    s.moved = {};
    this.log(who, "hh.log.begin", {});
  }

  // ---------- 地圖：翻新房間 ----------
  // 從 fromKey 那格的某扇門往外開：從房間牌堆抽第一張「這層能放」的房間（不能放的留在牌堆）
  // tokenId：把棋子拖到「?」上＝走過去再開房（放下時棋子一起進去，步數＝走到門口的格數＋1）
  // roomId：卡牌／劇本「從房間牌堆找出指定房間」
  explore(who, floor, x, y, fromKey, tokenId, pickId) {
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
    let tok = null;
    if (tokenId) {
      const t = s.tokens.find((k) => k.id === tokenId);
      if (!t || t.kind !== "hero") throw new GameError("err.hh.noToken", "找不到這個棋子");
      tok = { id: t.id, d: this.distance(t.key, fromKey) + 1 };
    }
    const idx = pickId ? s.roomDeck.indexOf(pickId) : s.roomDeck.findIndex((id) => this.fits(id, floor));
    if (idx < 0) throw new GameError("err.hh.noRoom", "這一層沒有房間可以翻了");
    this.snap();
    const roomId = s.roomDeck.splice(idx, 1)[0];
    const need = (dir + 2) % 4; // 新房間要有朝回去的門
    const rots = [0, 1, 2, 3].filter((r) => rotDoors(this.rooms.get(roomId).doors, r)[need]);
    s.pending = { roomId, floor, x, y, fromKey, need, rots, rot: rots[0], by: who, tok };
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
    if (room.autoLock) s.tiles[key].locks = this.doorsAt(key).slice(); // 上鎖的房間：每扇門上鎖
    this.log(who, "hh.log.tile", { room: room.name, floor: p.floor });
    const dragged = p.tok && s.tokens.find((t) => t.id === p.tok.id);
    if (dragged) {
      const from = dragged.key;
      dragged.key = key;
      s.moved[dragged.id] = (s.moved[dragged.id] || 0) + p.tok.d;
      this.log(who, "hh.log.move", { token: this.tokenName(dragged), from: this.roomName(from), to: room.name, d: p.tok.d });
    } else {
      const cur = this.currentPid();
      const hero = cur && this.heroToken(cur);
      if (hero && hero.key === p.fromKey) {
        hero.key = key;
        s.moved[hero.id] = (s.moved[hero.id] || 0) + 1;
      }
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
  // 相鄰（走一步就到）的房間：兩邊都有門，或房間相連（樓梯、密道…）
  neighbors(key) {
    const p = parseKey(key);
    const out = [];
    const doors = this.doorsAt(key);
    for (let dir = 0; dir < 4; dir++) {
      if (!doors[dir]) continue;
      const nk = tileKey(p.floor, p.x + DIRS[dir][0], p.y + DIRS[dir][1]);
      if (this.s.tiles[nk] && this.doorsAt(nk)[(dir + 2) % 4]) out.push(nk);
    }
    for (const l of this.links()) {
      const nk = l.a === key ? l.b : !l.oneway && l.b === key ? l.a : null;
      if (nk && !out.includes(nk)) out.push(nk);
    }
    return out;
  }
  // 手機小地圖：自己走一步（只能走到已翻開、相鄰的房間）
  stepHero(pid, key) {
    const t = this.heroToken(pid);
    if (!t) throw new GameError("err.hh.noToken", "找不到這個棋子");
    if (!this.neighbors(t.key).includes(key)) throw new GameError("err.hh.notNext", "只能走到相鄰的房間");
    return this.moveToken(pid, t.id, key);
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
    if (m.max && s.tokens.filter((t) => t.kind === "marker" && t.typeId === typeId).length >= m.max) throw new GameError("err.hh.markerMax", "這種標記已經放完了");
    this.snap();
    if (m.lockDoors) {
      // 上鎖：這間房每扇門都鎖上（鎖畫在門上，不是棋子）
      s.tiles[key].locks = this.doorsAt(key).slice();
      this.log(who, "hh.log.marker", { marker: m.name, room: this.roomName(key) });
      return;
    }
    s.tokens.push({ id: "t" + ++s.tokenN, kind: "marker", typeId, key, count: 1, controller: null });
    this.log(who, "hh.log.marker", { marker: m.name, room: this.roomName(key) });
  }
  // 拿掉某扇門的鎖（知識考驗過了）
  unlock(who, key, dir) {
    const t = this.s.tiles[key];
    const d = int(dir, 0, 3);
    if (!t || !t.locks || d === null || !t.locks[d]) return;
    this.snap();
    t.locks[d] = 0;
    if (!t.locks.some(Boolean)) delete t.locks;
    this.log(who, "hh.log.unlock", { room: this.roomName(key) });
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
    } else {
      s.discard[this.cards.get(cardId).type].push(cardId);
      this.log(who, "hh.log.drop", { card: name });
    }
  }
  // 洗衣房：丟 1 張自己的物品牌，從棄牌堆拿 1 張物品牌（規則由玩家自己判斷，這裡只檢查牌在不在）
  swapDiscard(who, giveId, takeId) {
    const s = this.s;
    const p = this.player(who);
    const i = p.cards.indexOf(giveId);
    const pile = s.discard.item;
    const j = pile.indexOf(takeId);
    if (i < 0 || this.cards.get(giveId).type !== "item") throw new GameError("err.hh.noCard", "你沒有這張牌");
    if (j < 0) throw new GameError("err.hh.noCard", "棄牌堆沒有這張牌");
    this.snap();
    p.cards.splice(i, 1);
    pile.splice(j, 1);
    pile.push(giveId);
    p.cards.push(takeId);
    this.log(who, "hh.log.swapDiscard", { give: this.cards.get(giveId).name, take: this.cards.get(takeId).name });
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
    if (triggered) {
      s.suggestion = null;
      s.suggestion = this.suggest();
    }
    return triggered;
  }
  dismissHauntCheck() {
    this.s.hauntCheck = null;
  }
  // 手動打開鬼魂建議（例如實體骰已經擲過、或要直接指定劇本）
  openSuggestion(no) {
    const s = this.s;
    if (s.phase !== "explore") throw new GameError("err.hh.wrongPhase", "現在不能這樣做");
    s.suggestion = null;
    s.suggestion = this.suggest(no);
  }
  // iPad 揭露真相彈窗：換房間／預兆／揭露者 → 重新查表
  resuggest(opts) {
    const s = this.s;
    if (s.phase !== "explore" || !s.suggestion) throw new GameError("err.hh.wrongPhase", "現在不能這樣做");
    s.suggestion = this.suggest(opts || {});
  }
  closeSuggestion() {
    this.s.suggestion = null;
  }
  // 系統建議：預兆 × 房間 查表 → 真相編號；照奸徒規則算奸徒（同分列出來讓人換）
  // opts：{ no } 直接指定編號；{ roomId, omenId } 改查表的房間／預兆（iPad 下拉選單）
  suggest(opts) {
    const s = this.s;
    if (opts != null && typeof opts !== "object") opts = { no: opts };
    opts = opts || {};
    const table = this.data.haunts.table || {};
    const lo = s.lastOmen;
    const prev = s.suggestion || {};
    let omenId = opts.omenId !== undefined ? opts.omenId : prev.omenId !== undefined ? prev.omenId : lo ? lo.cardId : null;
    let roomId = opts.roomId !== undefined ? opts.roomId : prev.roomId !== undefined ? prev.roomId : lo && lo.key && s.tiles[lo.key] ? s.tiles[lo.key].roomId : null;
    if (omenId && !this.cards.has(omenId)) omenId = null;
    if (roomId && !this.rooms.has(roomId)) roomId = null;
    let tableNo = null;
    if (omenId && roomId) {
      const row = table[omenId] || {};
      tableNo = row[roomId] != null ? row[roomId] : row["*"] != null ? row["*"] : null;
    }
    let no = opts.no != null && opts.no !== "" ? Number(opts.no) : tableNo;
    if (no != null && !this.haunts.has(no)) no = null;
    const trigger = opts.trigger && s.players[opts.trigger] ? opts.trigger : prev.trigger && s.players[prev.trigger] ? prev.trigger : lo && lo.by && s.players[lo.by] ? lo.by : this.currentPid();
    const base = { omenId, roomId, trigger, tableNo };
    if (no == null) return { ...base, no: null, traitor: null, traitors: [], ties: [], rule: null };
    const h = this.haunts.get(no);
    const tr = this.traitorFor(h, trigger);
    return { ...base, no, traitor: tr.traitor, traitors: tr.traitors, ties: tr.ties, rule: h.traitor, hidden: !!h.traitor.hidden || h.traitor.rule === "hidden", stub: !!h.stub };
  }
  // 奸徒規則（data/hillhouse/haunts.json 的 traitors 說明）。回傳 { traitor 第一位, traitors 全部, ties 同分可換的人 }
  // 同分：揭露者優先，否則從揭露者左邊（座位順序往後）最近的人
  traitorFor(h, trigger) {
    const s = this.s;
    const order = s.order;
    const alive = order.filter((pid) => !s.players[pid].dead);
    const r = h.traitor || {};
    const rule = r.rule;
    const one = (pid) => ({ traitor: pid || null, traitors: pid ? [pid] : [], ties: [] });
    const many = (list) => ({ traitor: list[0] || null, traitors: list, ties: [] });
    const ti = order.indexOf(trigger);
    // 從揭露者往左（k=1,2…）或往右（k=-1,-2…）數，跳過陣亡
    const walk = (dir) => {
      for (let k = 1; k < order.length; k++) {
        const pid = order[(((ti + dir * k) % order.length) + order.length) % order.length];
        if (!s.players[pid].dead) return pid;
      }
      return null;
    };
    const leftDist = (pid) => (pid === trigger ? 0 : (((order.indexOf(pid) - ti) % order.length) + order.length) % order.length);
    const charOf = (pid) => this.chars.get(s.players[pid].charId) || {};
    const pickBest = (cands, val, high) => {
      if (!cands.length) return one(null);
      const vals = cands.map((pid) => [pid, val(pid)]);
      const best = high ? Math.max(...vals.map((v) => v[1])) : Math.min(...vals.map((v) => v[1]));
      const ties = vals.filter((v) => v[1] === best).map((v) => v[0]).sort((x, y) => leftDist(x) - leftDist(y));
      return { traitor: ties[0], traitors: [ties[0]], ties: ties.length > 1 ? ties : [] };
    };
    const cands = r.ex ? alive.filter((pid) => pid !== trigger) : alive;
    if (rule === "none" || rule === "solo" || rule === "hidden") return one(null);
    if (rule === "trigger") return one(trigger);
    if (r.char) {
      const who = alive.find((pid) => s.players[pid].charId === r.char);
      if (who) return one(who);
    }
    if (rule === "left") return one(walk(1) || trigger);
    if (rule === "right") return one(walk(-1) || trigger);
    if (rule === "leftRight") {
      const l = walk(1), rr = walk(-1);
      return many([...new Set([l, rr].filter(Boolean))]);
    }
    if (rule === "rightFemale") {
      for (let k = 1; k < order.length; k++) {
        const pid = order[(((ti - k) % order.length) + order.length) % order.length];
        if (!s.players[pid].dead && charOf(pid).gender === "f") return one(pid);
      }
      return one(trigger);
    }
    if (rule === "highest" || rule === "lowest") return pickBest(cands, (pid) => this.statValue(pid, r.stat), rule === "highest");
    if (rule === "oldest" || rule === "youngest") return pickBest(cands, (pid) => charOf(pid).age || 0, rule === "oldest");
    if (rule === "oldestMale") {
      const men = cands.filter((pid) => charOf(pid).gender === "m");
      return pickBest(men.length ? men : cands, (pid) => charOf(pid).age || 0, true);
    }
    if (rule === "others") return many(alive.filter((pid) => pid !== trigger));
    if (rule === "othersExceptHighest") {
      const top = pickBest(alive, (pid) => this.statValue(pid, r.stat), true).traitor;
      return many(alive.filter((pid) => pid !== top));
    }
    const nType = (pid, types) => s.players[pid].cards.filter((id) => types.includes((this.cards.get(id) || {}).type)).length;
    if (rule === "mostCards") return pickBest(alive, (pid) => nType(pid, ["item", "omen"]), true);
    if (rule === "mostItems") return pickBest(alive, (pid) => nType(pid, ["item"]), true);
    return one(trigger);
  }
  // 確認後開始鬼魂：每位玩家 → 分到哪一份劇本
  startHaunt(who, no, traitorPids) {
    const s = this.s;
    if (s.phase !== "explore") throw new GameError("err.hh.wrongPhase", "現在不能這樣做");
    const h = this.haunts.get(Number(no));
    if (!h) throw new GameError("err.hh.badHaunt", "沒有這個劇本");
    const rule = h.traitor.rule;
    const needTraitor = !["none", "solo", "hidden"].includes(rule);
    const list = (Array.isArray(traitorPids) ? traitorPids : traitorPids ? [traitorPids] : []).filter((pid) => s.players[pid]);
    const traitors = needTraitor ? [...new Set(list)] : [];
    if (needTraitor && !traitors.length) throw new GameError("err.hh.pickTraitor", "請選一位奸徒");
    this.snap();
    const sideOf = (role) => (h.sides.find((x) => x.role === role) || h.sides[0]).id;
    const assign = {};
    for (const pid of s.order) {
      if (rule === "solo") assign[pid] = sideOf("solo");
      else if (!needTraitor) assign[pid] = sideOf("heroes");
      else assign[pid] = traitors.includes(pid) ? sideOf("traitor") : sideOf("heroes");
    }
    s.haunt = {
      no: h.no,
      assign,
      traitor: traitors[0] || null,
      traitors,
      hidden: !!h.traitor.hidden || rule === "hidden",
      stub: !!h.stub,
      setupDone: h.setup.map(() => false),
      trigger: s.suggestion ? s.suggestion.trigger : null,
      seq: s.cardN,
    };
    s.phase = "haunt";
    s.suggestion = null;
    s.hauntCheck = null;
    s.prompt = null;
    this.log(who, h.stub ? "hh.log.hauntStub" : "hh.log.haunt", { no: h.no, name: h.name });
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
  // 設置清單「放到 ○○ 房間」：照資料的 room（已翻開）→ fallback（沒翻到時）找位置；@traitor＝叛徒所在房間
  setupTarget(i) {
    const s = this.s;
    const h = s.haunt && this.haunts.get(s.haunt.no);
    const it = h && h.setup[i];
    if (!it || !it.room) return null;
    if (it.room === "@traitor") {
      if (s.haunt.hidden) return null; // 隱藏叛徒：不能替他放，免得洩漏位置
      const t = s.haunt.traitor && this.heroToken(s.haunt.traitor);
      return t ? t.key : null;
    }
    const find = (id) => id && Object.keys(s.tiles).find((k) => s.tiles[k].roomId === id);
    return find(it.room) || find(it.fallback) || null;
  }
  setupPlace(who, i) {
    const s = this.s;
    const h = s.haunt && this.haunts.get(s.haunt.no);
    const it = h && h.setup[i];
    const key = this.setupTarget(i);
    if (!it || !it.monster || !key) throw new GameError("err.hh.badMove", "位置不對");
    this.addMonster(who, it.monster, key, it.count || 1);
    s.haunt.setupDone[i] = true;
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
  // 0～12 計數：show 叫出來、hide 收起、inc／dec 加減、set 直接設
  counter(op, n) {
    const s = this.s;
    if (op === "show") s.counter = s.counter || { n: 0 };
    else if (op === "hide") s.counter = null;
    else if (s.counter) {
      const v = op === "inc" ? s.counter.n + 1 : op === "dec" ? s.counter.n - 1 : Number(n);
      if (Number.isFinite(v)) s.counter.n = Math.max(0, Math.min(12, Math.round(v)));
    }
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
HillState.FLOORS_UP = ["basement", "ground", "upper", "roof"]; // 由下往上（升降機用）
HillState.LANDING = { basement: "basement-landing", ground: "foyer", upper: "upper-landing", roof: "roof-landing" };
HillState.STATS = STATS;
HillState.DIRS = DIRS;
HillState.rotDoors = rotDoors;
HillState.tileKey = tileKey;
HillState.parseKey = parseKey;
module.exports = { HillState };
