// 殺三國：平台介面（房間 ↔ 規則引擎）
// 規則全在 engine.js（＋flow／combat／cards／skills），這裡只做三件事：
//   1. 計時器：引擎停在詢問上，這裡照詢問的 timeout 倒數，時間到呼叫 engine.timeout()
//      出牌階段整段共用 60 秒：中間跳出的回應窗口（對方出閃、無懈…）不扣出牌時間
//   2. 收手機動作：player:action { type: "answer", data: { askId, ...答案 } } → engine.answer()
//   3. 畫面資料：iPad 只拿公開資訊；手機另外拿自己的手牌、自己選到的暗將、問自己的詢問
// S2（12-11）：正式登記。先後手抽牌、十將輪選照設計稿在 iPad 上點 → screen:cmd game { type: "answer", data }，
// 由伺服器代替「現在被問的那位玩家」回答（只限 toss、draft 兩種詢問）
const { Engine } = require("./engine");
const fs = require("fs");
const path = require("path");
const { PLAY_MS, PLAY_TOTAL_MS } = require("./asks");
const { GameError } = require("../../errors");
const records = require("../../records");
const HERO_DATA = require("../../../data/sansha/heroes.json");
const CARD_DATA = require("../../../data/sansha/cards.json");
const SKILL_TEXT = require("../../../data/sansha/skill-text.json").skills;
const CARD_TEXT = require("../../../data/sansha/card-text.json").cards;

// 畫面用的靜態資料（武將、技能說明、牌名）：每次同步都帶，畫面不用另外載
// 頭像：放 public/img/sansha/<武將代號>.jpg（或 .webp／.png）就自動使用，沒有圖就顯示名字字卡
// 卡牌插圖：放 public/img/sansha-cards/<牌代號>.webp（12-14 使用者給的水墨方圖縮 360²），沒有圖就顯示大字
function findImg(dir, key) {
  for (const ext of ["webp", "jpg", "png"]) {
    try {
      const st = fs.statSync(path.join(__dirname, "../../../public/img", dir, `${key}.${ext}`));
      return `/img/${dir}/${key}.${ext}?v=${Math.round(st.mtimeMs / 1000)}`; // 換圖後網址跟著變，不會吃到舊快取
    } catch (e) {}
  }
  return null;
}
const heroImg = (key) => findImg("sansha", key);
const cardImg = (key) => findImg("sansha-cards", key);
const DEFS = (() => {
  const heroes = {};
  for (const h of HERO_DATA.heroes) heroes[h.key] = { key: h.key, name: h.name, kingdom: h.kingdom, hp: h.hp, gender: h.gender, skills: h.skills, img: heroImg(h.key), look: h.look || {} };
  const cards = {};
  for (const [k, d] of Object.entries(CARD_DATA.defs)) cards[k] = { name: d.name, type: d.type, range: d.range || null, motion: d.motion || null, img: cardImg(k), desc: CARD_TEXT[k] || "" };
  return { heroes, skills: SKILL_TEXT, cards };
})();
// 輪選順序（同 flow.js 的 DRAFT）：選將方 1 → 先攻方 2 → 選將方 2 → 先攻方 2 → 選將方 2 → 先攻方 1
const DRAFT_SEQ = [["picker", 1], ["first", 2], ["picker", 2], ["first", 2], ["picker", 2], ["first", 1]];
// 電腦對手的玩家代號、每一步想多久（讓人看得到它在做什麼）
const BOT_PID = "bot";
const BOT_MS = 1100;
const BEAT_MS = 2500; // 判定翻牌後停幾毫秒（等 iPad 判定動畫）
// iPad 可以代答的詢問
const SCREEN_KINDS = new Set(["toss", "draft"]);
// 選將一次抽 10 張（flow.js draft），開著的武將至少要這麼多
const MIN_HEROES = 10;

class SanshaGame {
  constructor(room, options) {
    this.room = room;
    const o = options || {};
    const ids = room.activePlayerIds();
    // 12-15 測試模式：對手由電腦出牌（一支手機就能打完一局）；電腦用引擎的機器人答案
    this.botPid = o.vs === 1 ? BOT_PID : null;
    if (this.botPid) {
      if (ids.length < 1) throw new GameError("err.noPlayers", "還沒有玩家加入");
      if (ids.length > 1) throw new GameError("err.maxPlayers", "電腦對手模式只能 1 位玩家", { max: 1 });
      ids.push(BOT_PID);
    } else if (ids.length !== 2) throw new GameError("err.maxPlayers", "殺三國需要剛好 2 位玩家", { max: 2 });
    // 12-20 武將列表：iPad 關掉的武將不進選將池（開著的少於 10 位就不理會，選將一次要抽 10 張）
    const off = new Set(Array.isArray(o.off) ? o.off : []);
    const keys = HERO_DATA.heroes.map((h) => h.key).filter((k) => !off.has(k));
    this.heroOff = keys.length >= MIN_HEROES ? [...off].filter((k) => DEFS.heroes[k]) : [];
    this.engine = new Engine(ids.slice(0, 2), { rng: o.rng || Math.random, heroKeys: this.heroOff.length ? keys : undefined });
    // 判定後停一下讓 iPad 演完；測試會帶 rng（固定亂數），那時預設不停
    this.engine.beatMs = o.beatMs !== undefined ? o.beatMs : o.rng ? 0 : BEAT_MS;
    this.botRng = o.rng || Math.random;
    this.botTimer = null;
    this.botMs = o.botMs !== undefined ? o.botMs : BOT_MS;
    this.timer = null;
    this.timerDue = null;
    this.timerFn = null;
    this.paused = false;
    this.pausedRemaining = 0;
    this.askId = null; // 目前計時的詢問
    this.playLeft = null; // 出牌階段剩下的毫秒 { key, ms }
    this.playStartedAt = 0;
  }

  get phase() {
    return this.engine.phase === "over" ? "final" : this.engine.phase;
  }

  start() {
    this.sync();
  }

  // ---- 計時器（跟賓果同一套：可暫停）----
  schedule(ms, fn) {
    this.clearTimer();
    this.timerFn = fn;
    if (this.paused) {
      this.pausedRemaining = ms;
      return;
    }
    this.timerDue = Date.now() + ms;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.timerDue = null;
      this.timerFn = null;
      fn();
    }, ms);
  }
  clearTimer() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.timerDue = null;
  }
  pause() {
    if (this.paused || this.phase === "final") return;
    this.paused = true;
    this.pausedRemaining = this.timerDue ? Math.max(0, this.timerDue - Date.now()) : 0;
    this.clearTimer();
  }
  resume() {
    if (!this.paused) return;
    this.paused = false;
    if (this.timerFn) this.schedule(this.pausedRemaining, this.timerFn);
    this.botStep();
  }

  // 引擎狀態變了：重新排計時器、推畫面
  sync() {
    const q = this.engine.pending;
    if (!q) {
      this.clearTimer();
      this.timerFn = null;
      this.askId = null;
    } else if (q.id !== this.askId) {
      this.settlePlayClock();
      this.askId = q.id;
      const spec = q.specs[q.to[0]] || {};
      let ms = q.kind === "beat" ? q.beatMs : spec.timeout;
      if (spec.phaseKey) {
        // 出牌階段（12-16 使用者）：每次出牌重新算 30 秒，整個階段最多 3 分鐘
        if (!this.playLeft || this.playLeft.key !== spec.phaseKey) this.playLeft = { key: spec.phaseKey, ms: PLAY_TOTAL_MS };
        ms = Math.min(PLAY_MS, this.playLeft.ms);
        this.playStartedAt = Date.now();
      }
      if (ms) {
        const id = q.id;
        this.schedule(Math.max(0, ms), () => {
          if (this.engine.pending && this.engine.pending.id === id) {
            this.engine.timeout();
            this.sync();
          }
        });
      } else {
        this.clearTimer();
        this.timerFn = null;
      }
    }
    if (this.engine.phase === "over" && !this.recorded) this.recordResult();
    this.botStep();
    this.room.requestSync();
  }
  // 電腦對手：被問到就等一下再用機器人答案回答（先後手、輪選也自己選）
  botStep() {
    if (!this.botPid || this.botTimer) return;
    const q = this.engine.pending;
    if (!q || !q.to.includes(this.botPid) || q.answers[this.botPid] !== undefined) return;
    const id = q.id;
    this.botTimer = setTimeout(() => {
      this.botTimer = null;
      const cur = this.engine.pending;
      if (this.paused || !cur || cur.id !== id || cur.answers[this.botPid] !== undefined) return this.paused ? null : this.botStep();
      try {
        this.engine.answer(this.botPid, Object.assign({ askId: id }, cur.specs[this.botPid].bot(this.botRng)));
      } catch (e) {
        this.engine.timeout(); // 機器人答案不合法（少見）：用預設答案
      }
      this.sync();
    }, this.botMs * (q.kind === "play" ? 1.5 : 1));
  }
  // 整局結束：記一筆戰績（Firestore 沒設定就什麼都不做）
  recordResult() {
    this.recorded = true;
    if (this.botPid) return; // 電腦對手的測試局不記戰績
    const e = this.engine;
    const side = (pid) => {
      const hs = Object.values(e.heroes).filter((h) => h.owner === pid);
      const pick = (role) => {
        const h = hs.find((x) => x.role === role);
        return h ? { hero: h.key, name: (e.heroDefs[h.key] || {}).name || null } : null;
      };
      const p = this.room.getPlayer(pid);
      const acc = p && p.account;
      // 有登入：記帳號的名字（排行榜用）；沒登入：訪客，這場不進排行榜（sansha-stats.js 會略過）
      return { playerId: pid, uid: acc ? acc.uid : null, name: acc ? acc.name : p ? p.name : null, nick: p ? p.name : null, main: pick("main"), sub: pick("sub") };
    };
    const loser = e.pids.find((p) => p !== e.winner);
    records.recordSansha({ winner: side(e.winner), losers: [side(loser)], rounds: e.round });
  }
  // 離開出牌詢問時，把用掉的時間從出牌階段扣掉
  settlePlayClock() {
    if (this.playLeft && this.playStartedAt) {
      this.playLeft.ms -= Date.now() - this.playStartedAt;
      this.playStartedAt = 0;
    }
  }

  onPlayerAction(pid, type, data) {
    // 結束後手機的按鈕（12-15）：「再來一局」雙方都按才重開；「回大廳」任一方按就結束
    if (this.phase === "final" && this.engine.P[pid]) {
      if (type === "lobby") return this.room.endGame();
      if (type === "again") {
        this.again = this.again || new Set();
        this.again.add(pid);
        if (this.botPid) this.again.add(this.botPid);
        if (this.engine.pids.every((p) => this.again.has(p))) {
          const room = this.room;
          const opts = this.botPid ? { vs: 1 } : {};
          room.endGame();
          room.startGame("sansha", opts);
        } else this.room.requestSync();
        return;
      }
    }
    if (this.paused || type !== "answer") return;
    const d = data && typeof data === "object" ? data : {};
    const q = this.engine.pending;
    if (!q) return;
    if (d.askId !== undefined && Number(d.askId) !== q.id) return; // 舊的詢問（網路延遲），忽略
    this.engine.answer(pid, d); // 不合法會丟 GameError，rooms.js 回給手機
    this.sync();
  }

  onHostAction(type, data) {
    if (type === "answer") {
      // iPad 上點的先後手、十將輪選：代替被問的那位玩家回答
      const q = this.engine.pending;
      const d = data && typeof data === "object" ? data : {};
      if (this.paused || !q || !SCREEN_KINDS.has(q.kind)) return;
      if (d.askId !== undefined && Number(d.askId) !== q.id) return;
      this.engine.answer(q.to[0], d);
      this.sync();
      return;
    }
    if (type === "pause") this.pause();
    else if (type === "resume") this.resume();
    else if (type === "next") {
      // 主持人「下一步」：目前的詢問直接用預設答案
      if (this.paused || !this.engine.pending) return;
      this.engine.timeout();
      this.sync();
    }
  }

  allowReact(pid) {
    return this.phase === "final" || !this.engine.P[pid];
  }

  dispose() {
    clearTimeout(this.botTimer);
    this.botTimer = null;
    this.clearTimer();
    this.timerFn = null;
  }

  // 等無懈可擊時：公開是哪張錦囊、對誰（iPad 標出來，12-14 使用者說南蠻時看不清楚是給誰的無懈）
  waitAbout(q) {
    if (q.kind !== "wuxie") return null;
    const sp = q.specs[q.to[0]];
    const d = sp && sp.data;
    return d ? { trick: d.trick, target: d.target, user: d.user, cancelled: !!d.cancelled, aoe: !!d.aoe } : null;
  }

  // 在等哪位武將、為了什麼（12-15 試玩：手機只寫「對手行動中」，不知道在等什麼）
  // 只公開題目「：」前面的名稱（技能名、牌名），題目後面可能提到手牌（遺計、奸雄…），不能外洩
  waitWho(q) {
    const sp = q.specs[q.to[0]];
    const d = (sp && sp.data) || {};
    const m = String((sp && sp.prompt) || "").match(/^([^：:，,（(]{1,8})[：:]/);
    return {
      hero: d.hero || null,
      need: q.kind === "respond" ? d.need || null : null,
      source: q.kind === "respond" ? d.source || null : null,
      card: q.kind === "respond" ? d.card || null : null,
      topic: m ? m[1] : null,
    };
  }

  // ---- 畫面資料 ----
  who(pid) {
    if (pid === BOT_PID && this.botPid) return { id: pid, name: "電腦", avatar: "🤖", bot: true };
    const p = this.room.getPlayer(pid);
    return p ? { id: p.id, name: p.name, avatar: p.avatar } : { id: pid, name: "（已離開）", avatar: "👻", left: true };
  }
  cardInfo(c) {
    if (!c) return null;
    return { id: c.id, key: c.as || c.key, real: c.key, suit: c.suit, rank: c.rank };
  }
  heroPublic(h) {
    const e = this.engine;
    const eq = {};
    for (const s of Object.keys(h.equip)) eq[s] = this.cardInfo(h.equip[s]);
    return {
      id: h.id,
      key: h.key,
      owner: h.owner,
      side: e.sideOf(h),
      role: h.role,
      hp: h.hp,
      maxHp: h.maxHp,
      alive: h.alive,
      handCount: h.hand.length,
      equip: eq,
      judge: h.judge.map((c) => this.cardInfo(c)),
      onCard: h.onCard.map((c) => this.cardInfo(c)),
      tian: h.tian.map((c) => this.cardInfo(c)), // 鄧艾的田（公開）
      hsCount: h.huashen ? h.huashen.length : 0, // 左慈化身張數（是誰不公開）
      hsHero: h.hsHero || null, // 目前化身成誰（發動時已經公開）
      muniuCount: h.muniu.length, // 木牛流馬下面幾張（牌面只有自己手機看得到）
      chained: h.chained,
      flipped: h.flipped,
      cell: h.alive ? e.pos(h) : null,
      skills: h.skills,
      skillsOff: e.skillsOf(h) !== h.skills, // 纏怨發作：其他技能失效
      // 查詢後的最終值（畫面直接顯示，不要自己算）
      range: e.attackRange(h),
    };
  }
  common() {
    const e = this.engine;
    const q = e.pending;
    const turn = e.turn;
    return {
      id: "sansha",
      name: "殺三國",
      phase: this.phase,
      paused: this.paused,
      timerDue: this.paused ? null : this.timerDue,
      pausedRemaining: this.paused ? this.pausedRemaining : null,
      sides: e.pids.map((p) => ({ ...this.who(p), side: e.P[p].side })),
      picker: e.picker,
      first: e.first,
      order: e.order,
      heroes: e.order.map((id) => this.heroPublic(e.heroes[id])),
      deckCount: e.deck.length,
      discardTop: this.cardInfo(e.discardPile[e.discardPile.length - 1]),
      round: e.round,
      turn: turn ? { hero: turn.hero.id, phase: turn.phase, extra: turn.extra } : null,
      // 現在在等誰、等什麼（公開：大家都看得到對方正在想）
      waiting: q ? { askId: q.id, kind: q.kind, to: q.to, answered: Object.keys(q.answers), about: this.waitAbout(q), ...this.waitWho(q) } : null,
      winner: e.winner,
      again: this.again ? [...this.again] : [],
      toss: e.setup.toss,
      // 輪選：每一步是哪一方選幾位、現在第幾步（setup 之後 step ＝ 6）
      draft: {
        step: e.setup.turnIdx,
        seq: e.picker ? DRAFT_SEQ.map(([who, n]) => ({ pid: who === "picker" ? e.picker : e.first, n })) : [],
      },
      // 五穀豐登彈窗（亮出的牌本來就公開）
      wugu: e.wuguView ? { ...e.wuguView, order: [...e.wuguView.order], taken: { ...e.wuguView.taken }, blocked: [...e.wuguView.blocked], noWx: [...e.wuguView.noWx], cards: e.wuguView.cards.map((id) => this.cardInfo(e.cards[id])) } : null,
      // 牌桌（12-20）：錦囊＋無懈、殺＋閃、決鬥的那一疊（打出的牌本來就公開）
      table: e.tableView(),
      defs: DEFS,
      log: e.logs.filter((l) => !l.debug).slice(-60).map((l) => (l.secret ? { ...l, cards: undefined } : l)),
    };
  }
  draftPublic(pid) {
    const s = this.engine.setup;
    // 暗將：只有選到的人看得到是誰
    return s.pool.map((x) => ({ slot: x.slot, dark: x.dark, by: x.by, key: !x.dark || (pid && x.by === pid) ? x.key : null }));
  }

  screenView() {
    return { ...this.common(), pool: this.draftPublic(null) };
  }

  playerView(pid) {
    const e = this.engine;
    const base = { ...this.common(), pool: this.draftPublic(pid) };
    if (!e.P[pid]) return { ...base, spectator: true };
    const mine = Object.values(e.heroes).filter((h) => h.owner === pid);
    const q = e.pending;
    let ask = null;
    if (q && q.to.includes(pid) && q.answers[pid] === undefined) {
      const spec = q.specs[pid];
      ask = { askId: q.id, kind: q.kind, prompt: spec.prompt, data: spec.data };
    }
    // 詢問裡提到的牌（觀星的五張、五穀豐登…）一起附上內容
    const seen = {};
    if (ask && ask.data && Array.isArray(ask.data.cards)) for (const id of ask.data.cards) seen[id] = this.cardInfo(e.cards[id]);
    return {
      ...base,
      me: e.P[pid].side,
      drafted: e.setup.drafted[pid] || [],
      huashen: Object.fromEntries(mine.filter((h) => h.huashen).map((h) => [h.id, [...h.huashen]])), // 左慈：自己的化身
      hands: mine.map((h) => ({ hero: h.id, cards: [...h.hand.map((c) => this.cardInfo(c)), ...h.muniu.map((c) => Object.assign(this.cardInfo(c), { muniu: true }))] })),
      ask,
      tip: e.tips[pid] || null, // 只給自己看的提示（青龍偃月刀不能追殺的原因）
      cards: seen,
    };
  }
}

SanshaGame.meta = {
  id: "sansha",
  name: "殺三國",
  icon: "⚔️",
  description: "兩人各領兩員武將，手機出牌、iPad 看戰場的三國卡牌對戰",
  tag: "🃏 卡牌類",
  minPlayers: 2,
  maxPlayers: 2,
  strictMax: true,
  // 12-15：測試用，一個人就能打（對手由電腦出牌，戰績不記）
  options: [{ key: "vs", label: "對手", choices: [{ value: 0, label: "兩人對戰" }, { value: 1, label: "電腦（測試）", minPlayers: 1 }], default: 0 }],
  minutes: 30,
  level: 5,
  color: ["#9e2a22", "#274c77"],
};

// 武將列表（GET /api/sansha/heroes）用
SanshaGame.DEFS = DEFS;
SanshaGame.MIN_HEROES = MIN_HEROES;

module.exports = SanshaGame;
