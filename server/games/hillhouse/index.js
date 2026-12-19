// 山中小屋桌遊輔助：平台介面（房間 ↔ state.js）
// - iPad（大螢幕）：screen:cmd game { type, data } → onHostAction
// - 手機：player:action { type, data } → onPlayerAction
// - 畫面資料：iPad 拿公開資訊（隱藏叛徒時連陣營都不給）；手機另外拿自己的劇本、自己控制的怪物
// 資料檔：data/hillhouse/*.json（每一局開始時重新讀，改完下一局就生效，不用重開伺服器）
const fs = require("fs");
const crypto = require("crypto");
const path = require("path");
const { HillState } = require("./state");
const { GameError } = require("../../errors");

const DATA_DIR = path.join(__dirname, "../../../data/hillhouse");
const readJson = (f) => JSON.parse(fs.readFileSync(path.join(DATA_DIR, f), "utf8"));
// 房間地板圖：public/img/hillhouse/rooms/<id>.(webp|jpg|png) 有放就用（沒放就用程式畫的）
const ROOM_IMG_DIR = path.join(__dirname, "../../../public/img/hillhouse/rooms");
const CHAR_IMG_DIR = path.join(__dirname, "../../../public/img/hillhouse/chars");
function charImg(id) {
  for (const ext of ["webp", "jpg", "jpeg", "png"]) if (fs.existsSync(path.join(CHAR_IMG_DIR, id + "." + ext))) return "/img/hillhouse/chars/" + id + "." + ext;
  return null;
}
function roomImg(id) {
  for (const ext of ["webp", "jpg", "jpeg", "png"]) if (fs.existsSync(path.join(ROOM_IMG_DIR, id + "." + ext))) return "/img/hillhouse/rooms/" + id + "." + ext;
  return null;
}
function loadData() {
  return {
    rooms: readJson("rooms.json").rooms,
    cards: readJson("cards.json").cards,
    characters: readJson("characters.json").characters,
    markers: readJson("markers.json").markers,
    haunts: readJson("haunts.json"),
  };
}

// 手機劇本分頁：段落沒寫 tab 就照標題猜（win 勝利條件／setup 設置背景／rules 特殊規則）
function sectionTab(title) {
  const x = String(title || "");
  if (/目標|勝利|獲勝|贏|結局|失敗/.test(x)) return "win";
  if (/設置|背景|準備|引言|開場|即刻|此刻|布局|情報|壞人|說明/.test(x)) return "setup";
  return "rules";
}

class HillHouseGame {
  constructor(room, options) {
    this.room = room;
    const o = options || {};
    this.data = o.data || loadData();
    this.st = new HillState(this.data, room.activePlayerIds(), { rng: o.rng || Math.random });
    this.paused = false;
    this.errors = new Map(); // pid -> { key, n }（最近一次動作失敗）
    this.errN = 0;
    // 雙 iPad（12-12）：第二台用這個一次性密碼連成「資訊板」；每局重新產生
    this.boardKey = crypto.randomBytes(9).toString("base64url");
    this.placing = null; // 資訊板按「放到…」→ 地圖那台點房間放怪物 { typeId, count, n }
    this.placingN = 0;
    this.defsScreen = this.buildDefs(true);
  }
  get phase() {
    return this.st.s.phase;
  }
  start() {
    this.room.requestSync();
  }

  // 只放畫面需要的靜態資料：劇本只給公開部分（名稱、開場文字、設置清單、公開段落、公開怪物）
  buildDefs() {
    const d = this.data;
    const rooms = {};
    for (const r of d.rooms) rooms[r.id] = { name: r.name, floors: r.floors, doors: r.doors, symbol: r.symbol || null, desc: r.desc || "", audio: r.audio || null, start: r.start || null, art: r.art || null, stairsTo: r.stairsTo || null, en: r.en || null, elevator: !!r.elevator, windows: !!r.windows, outdoor: !!r.outdoor, link: r.link || null, autoLock: !!r.autoLock, swapDiscard: r.swapDiscard || null, ground: r.ground || null, icon: r.icon || null, say: r.say || "", sound: r.sound || null, img: r.img || roomImg(r.id), imgRot: r.imgRot || 0 };
    const cards = {};
    for (const c of d.cards) cards[c.id] = { type: c.type, name: c.name, sub: c.sub || null, text: c.text || "", story: c.story ?? null, rule: c.rule ?? null, audio: c.audio || null };
    const chars = {};
    for (const c of d.characters) {
      const stats = {};
      for (const k of HillState.STATS) stats[k] = c.stats[k].track;
      chars[c.id] = { name: c.name, en: c.en || null, card: c.card || c.id, birthday: c.birthday || null, img: c.img || charImg(c.id), icon: c.icon, color: c.color, desc: c.desc || "", age: c.age || null, gender: c.gender || null, stats, start: Object.fromEntries(HillState.STATS.map((k) => [k, c.stats[k].start])) };
    }
    const markers = {};
    for (const m of d.markers) markers[m.id] = { name: m.name, icon: m.icon, desc: m.desc || "", max: m.max || null, pair: !!m.pair, link: m.link || null, lockDoors: !!m.lockDoors, tri: m.tri || null };
    const haunts = HillState.allHaunts(d.haunts).map((h) => ({
      no: h.no,
      name: h.name,
      en: h.en || null,
      intro: h.intro,
      stub: !!h.stub,
      audio: h.audio || null,
      traitor: { rule: h.traitor.rule, stat: h.traitor.stat || null, hidden: !!h.traitor.hidden || h.traitor.rule === "hidden", ex: !!h.traitor.ex, char: h.traitor.char || null },
      setup: h.setup,
      publicRules: h.sides.flatMap((s) => s.sections.filter((x) => x.vis === "public").map((x) => ({ title: x.title, text: x.text }))),
      sides: h.sides.map((s) => ({ id: s.id, role: s.role, name: s.name, color: s.color })),
      monsters: [...(h.monsters || []), ...h.sides.flatMap((s) => s.monsters || [])].map((m) => m.id),
    }));
    const monsters = {};
    for (const h of d.haunts.haunts) {
      for (const m of [...(h.monsters || []), ...h.sides.flatMap((s) => s.monsters || [])]) monsters[m.id] = { name: m.name, icon: m.icon || "👹" };
    }
    return { rooms, cards, chars, markers, haunts, monsters, floors: HillState.FLOORS, hauntRoll: d.haunts.hauntRoll };
  }

  // ---- 動作 ----
  run(fn) {
    try {
      fn();
    } finally {
      this.room.requestSync();
    }
  }
  onHostAction(type, data) {
    const st = this.st;
    const d = data || {};
    if (type === "pause") return this.run(() => (this.paused = true));
    if (type === "resume") return this.run(() => (this.paused = false));
    this.run(() => {
      switch (type) {
        case "begin": {
          // 排座位時加進來、後來離開又沒選角色的人：不自動分配
          const act = new Set(this.room.activePlayerIds());
          for (const pid of st.s.order.slice()) if (!st.s.players[pid].charId && !act.has(pid)) (st.s.order = st.s.order.filter((x) => x !== pid)), delete st.s.players[pid];
          return st.beginExplore(null);
        }
        case "explore": return st.explore(null, d.floor, d.x, d.y, d.fromKey, d.tokenId || null, d.roomId || null);
        case "rotate": return st.rotatePending();
        case "cancelTile": return st.cancelPending();
        case "placeTile": return st.confirmPending(null);
        case "move": return st.moveToken(null, d.tokenId, d.key);
        case "marker": return st.addMarker(null, d.key, d.typeId);
        case "removeToken": return st.removeToken(null, d.tokenId);
        case "unlock": return st.unlock(null, d.key, d.dir);
        case "tokenCount": return st.setTokenCount(null, d.tokenId, d.count);
        case "nextTurn": return st.nextTurn(null);
        case "seats": this.addActive(); return st.setSeats(null, d.order);
        case "randomFirst": this.addActive(); return st.randomFirst(null);
        case "dice": return st.dice(st.currentPid(), d); // iPad 桌面骰子：算在目前輪到的人
        case "draw": return st.draw(null, d.type);
        case "closeCard": return st.closeCard();
        case "dismissPrompt": return (st.s.prompt = null);
        case "hauntRoll": return st.hauntRoll(null, d.total);
        case "dismissHaunt": return st.dismissHauntCheck();
        case "suggest": return st.openSuggestion(d.no);
        case "closeSuggest": return st.closeSuggestion();
        case "resuggest": return st.resuggest(d);
        case "startHaunt": return st.startHaunt(null, d.no, d.traitor);
        case "setupCheck": return st.setupCheck(null, d.i, d.done);
        case "setupPlace": return st.setupPlace(null, d.i);
        case "monster":
          st.addMonster(null, d.typeId, d.key, d.count);
          this.placing = null;
          return null;
        case "placing":
          this.placing = d && d.typeId && st.monsterDef(d.typeId) ? { typeId: d.typeId, count: Math.max(1, Math.min(99, Number(d.count) || 1)), n: ++this.placingN } : null;
          return null;
        case "monsterStat": return st.monsterStat(null, d.tokenId, d.stat, d.delta);
        case "hideReveal": return st.hideReveal(d.id);
        case "counter": return st.counter(d.op, d.n);
        case "stat": return st.changeStat(null, d.pid, d.stat, d.delta);
        case "finish": return st.finish(null, d.winner);
        case "undo": return st.undo(null);
        default: return null;
      }
    });
  }
  // 選角色階段：還沒選角色、但在房間裡的人也排進座位
  addActive() {
    const st = this.st;
    if (st.s.phase !== "pick") return;
    for (const pid of this.room.activePlayerIds()) if (!st.s.players[pid]) st.addPlayer(pid);
  }
  onPlayerAction(pid, type, data) {
    const st = this.st;
    const d = data || {};
    if (!st.s.players[pid] && type !== "pick") return;
    try {
      this.playerAct(pid, type, d);
    } catch (e) {
      // 手機的錯誤：放進這支手機的畫面資料，手機跳提示（不往外丟）
      if (!(e instanceof GameError)) throw e;
      this.errors.set(pid, { key: e.key, n: ++this.errN });
    } finally {
      this.room.requestSync();
    }
  }
  playerAct(pid, type, d) {
    const st = this.st;
    {
      switch (type) {
        case "pick":
          if (!st.s.players[pid] && st.s.phase === "pick") st.addPlayer(pid);
          return st.pick(pid, d.charId);
        case "stat": return st.changeStat(pid, pid, d.stat, d.delta);
        case "dice": return st.dice(pid, d);
        case "step": return st.stepHero(pid, d.key);
        case "give": return st.giveCard(pid, d.cardId, d.to || null);
        case "swapDiscard": return st.swapDiscard(pid, d.give, d.take);
        case "cardDone":
          if (st.s.card && st.s.card.by === pid) st.closeCard();
          return null;
        case "reveal": return st.reveal(pid, d);
        case "monsterStat": return st.monsterStat(pid, d.tokenId, d.stat, d.delta);
        case "undo": return st.undo(pid);
        default: return null;
      }
    }
  }
  onPresenceChange() {
    this.room.requestSync();
  }
  onPlayerRemoved() {
    this.room.requestSync();
  }
  allowReact() {
    return this.phase === "final";
  }
  dispose() {}

  // ---- 畫面資料 ----
  who(pid) {
    const p = this.room.players.get(pid);
    return p ? { id: pid, name: p.name, avatar: p.avatar, status: this.room.statusOf ? this.room.statusOf(p) : "online" } : { id: pid, name: "", avatar: "👻", left: true };
  }
  publicPlayers() {
    const s = this.st.s;
    const ids = s.phase === "pick" ? [...new Set([...s.order, ...this.room.activePlayerIds()])] : s.order;
    return ids.map((pid) => {
      const p = s.players[pid] || this.st.newPlayer();
      const hero = this.st.heroToken(pid);
      return { ...this.who(pid), charId: p.charId, stats: p.stats, cards: p.cards, dead: p.dead, key: hero ? hero.key : null, tokenId: hero ? hero.id : null };
    });
  }
  publicTokens(forPid) {
    const st = this.st;
    return st.s.tokens.map((t) => {
      const out = { id: t.id, kind: t.kind, typeId: t.typeId, key: t.key, count: t.count, controller: t.controller, moved: st.s.moved[t.id] || 0, speed: st.tokenSpeed(t) };
      if (t.kind === "monster") {
        out.revealed = !!t.revealed;
        // 怪物數值：公開後大家看得到；控制者自己一直看得到
        if (t.revealed || (forPid && t.controller === forPid)) out.stats = t.stats;
        else out.speed = null;
      }
      return out;
    });
  }
  common(forPid) {
    const s = this.st.s;
    const h = s.haunt;
    return {
      id: "hillhouse",
      name: HillHouseGame.meta.name,
      phase: s.phase,
      paused: this.paused,
      timerDue: null,
      pausedRemaining: null,
      defs: this.defsScreen,
      players: this.publicPlayers(),
      turnPid: s.phase === "explore" || s.phase === "haunt" ? this.st.currentPid() : null,
      turn: s.turn,
      round: this.st.round(),
      first: s.phase === "pick" ? this.st.firstPid() : null,
      firstN: s.firstN,
      joinOrder: s.phase === "pick" ? [...this.room.players.keys()] : null,
      tiles: s.tiles,
      tokens: this.publicTokens(forPid),
      omens: s.omens,
      counter: s.counter,
      card: s.card,
      dice: s.dice,
      log: s.log.slice(-30),
      canUndo: this.st.canUndo(),
      links: this.st.links(),
      // 每位玩家現在可以走一步到哪些房間（手機小地圖用）
      steps: Object.fromEntries(s.order.map((pid) => { const h = this.st.heroToken(pid); return [pid, h ? this.st.neighbors(h.key) : []]; })),
      discard: { event: s.discard.event.length, omen: s.discard.omen.length, item: s.discard.item.slice() },
      roomsLeft: [...s.roomDeck].sort(), // 「指定房間」清單（排序過，看不出牌堆順序）
      deckLeft: { room: s.roomDeck.length, event: s.decks.event.length, omen: s.decks.omen.length, item: s.decks.item.length },
      haunt: h
        ? {
            no: h.no,
            hidden: h.hidden,
            // 隱藏叛徒：iPad 和其他手機都拿不到叛徒是誰、誰在哪一隊
            traitor: h.hidden ? null : h.traitor,
            traitors: h.hidden ? [] : h.traitors || (h.traitor ? [h.traitor] : []),
            assign: h.hidden ? null : h.assign,
            stub: !!h.stub,
            setupDone: h.setupDone,
            setupAt: h.setupDone.map((_, i) => this.st.setupTarget(i)), // 「放到 ○○」一鍵放的位置（null＝請在地圖上點）
            seq: h.seq,
          }
        : null,
      reveals: s.reveals,
      winner: s.winner,
    };
  }
  screenView() {
    const s = this.st.s;
    return {
      ...this.common(null),
      pending: s.pending,
      prompt: s.prompt,
      hauntCheck: s.hauntCheck,
      suggestion: s.suggestion,
      boardKey: this.boardKey,
      boardOn: !!this.room.boardSocketId,
      placing: this.placing,
    };
  }
  playerView(pid) {
    const st = this.st;
    const s = st.s;
    const c = this.common(pid);
    let script = null;
    if (s.haunt && s.players[pid]) {
      const h = st.hauntDef();
      const side = h.sides.find((x) => x.id === s.haunt.assign[pid]);
      if (side) {
        script = {
          no: h.no,
          title: (side.role === "traitor" && h.traitorName) || h.name,
          intro: side.intro || h.intro || "",
          stub: !!h.stub,
          hidden: !!s.haunt.hidden,
          sideId: side.id,
          role: side.role,
          name: side.name,
          color: side.color,
          sections: side.sections.map((x, i) => ({ ...x, tab: x.tab || sectionTab(x.title), idx: i, revealed: s.reveals.some((r) => r.pid === pid && r.idx === i && r.sideId === side.id) })),
          // 同陣營的隊友（各自為戰、隱藏叛徒時不給）
          mates: !s.haunt.hidden && side.role !== "solo" ? s.order.filter((x) => x !== pid && s.haunt.assign[x] === side.id) : [],
        };
      }
    }
    return { ...c, inGame: !!s.players[pid], script, myCard: s.card && s.card.by === pid ? s.card : null, err: this.errors.get(pid) || null };
  }
}

HillHouseGame.meta = {
  id: "hillhouse",
  name: "山中小屋",
  icon: "🏚️",
  description: "實體桌遊輔助：iPad 顯示 3D 四層鬼屋、翻房間和朗讀卡牌，手機記自己的數值和秘密劇本",
  tag: "🕯️ 桌遊輔助",
  minPlayers: 1,
  maxPlayers: 6,
  minutes: 60,
  level: 3,
  color: ["#0d0b12", "#5a1220"],
  theme: "dark",
};

module.exports = HillHouseGame;
