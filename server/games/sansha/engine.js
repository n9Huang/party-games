// 殺三國規則引擎（核心）：局面、牌區、詢問（ask）、時機觸發、查詢修正、紀錄
// 規則來源：殺三國/CLAUDE.md、時機表.md、技能表.md、牌堆.md
//
// 寫法：整局流程是一個 generator（flow.js 的 main）。跑到需要玩家回答的地方就 `yield 詢問`，
// 停下來等；外面（index.js、測試、模擬器）呼叫 answer()／timeout() 後才繼續往下跑。
// 好處：殺 → 閃 → 無懈 → 無懈、傷害 → 瀕死 → 桃 這種「結算裡面套結算」直接用 yield* 一層層寫，不用自己管堆疊。
// 引擎不含計時器、不碰 Socket；亂數由外面傳進來（測試固定種子）。
const { bad, GameOver } = require("./engine-errors");
const CARD_DATA = require("../../../data/sansha/cards.json");
const HERO_DATA = require("../../../data/sansha/heroes.json");

const SIDES = ["red", "blue"];
// 格子 0–5：[藍退][藍後][藍前] | [紅前][紅後][紅退]
const CELLS = {
  red: { front: 3, back: 4, edge: 5, dir: -1 }, // dir：往敵方的方向
  blue: { front: 2, back: 1, edge: 0, dir: 1 },
};
const EQUIP_SLOTS = ["weapon", "armor", "offHorse", "defHorse", "treasure"];
const SUIT_NAME = { spade: "♠", heart: "♥", club: "♣", diamond: "♦" };
const RANK_NAME = { 1: "A", 11: "J", 12: "Q", 13: "K" };

function shuffle(arr, rng) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

class Engine {
  // players：[紅方玩家 id, 藍方玩家 id]
  // opts：rng（亂數）、heroKeys（武將池，預設全部）、maxTurns（保險：超過就丟錯，模擬器用來抓卡住）
  constructor(players, opts = {}) {
    if (!Array.isArray(players) || players.length !== 2) throw new Error("殺三國需要剛好 2 位玩家");
    this.rng = opts.rng || Math.random;
    this.maxTurns = opts.maxTurns || 3000;
    this.P = {};
    players.forEach((id, i) => (this.P[id] = { id, side: SIDES[i] }));
    this.pids = [...players];
    this.cardDefs = CARD_DATA.defs;
    this.heroDefs = {};
    for (const h of HERO_DATA.heroes) this.heroDefs[h.key] = h;
    this.heroPool = opts.heroKeys || HERO_DATA.heroes.map((h) => h.key);
    // 牌：{ id, key, suit, rank }
    this.cards = {};
    this.deck = [];
    CARD_DATA.list.forEach(([key, suit, rank], i) => {
      const c = { id: "c" + (i + 1), key, suit, rank, zone: "deck", owner: null };
      this.cards[c.id] = c;
      this.deck.push(c);
    });
    shuffle(this.deck, this.rng);
    this.discardPile = [];
    this.process = []; // 結算中的牌（用了還沒進棄牌堆）
    this.heroes = {}; // hid → 武將（hid ＝ 武將代號）
    this.order = []; // 行動順序（hid）
    this.tips = {}; // 玩家 → 最近一則私人提示 { n, text }
    this.tipSeq = 0;
    this.phase = "toss";
    this.setup = { toss: null, pool: [], dark: [], drafted: {}, picks: [], turnIdx: 0, assigned: {} };
    this.picker = null; // 抽到「選將」的玩家（先選人、後攻）
    this.first = null; // 抽到「先攻」的玩家
    this.turn = null;
    this.turnCount = 0;
    this.round = 0;
    this.extraTurns = [];
    this.wuguView = null; // 五穀豐登進行中（彈窗用）
    this.tables = []; // 牌桌（12-20）：錦囊＋無懈、殺＋閃、決鬥輪流出殺，一張張疊上去給手機／iPad 看
    this.tableLast = null; // 剛結束的那一疊（帶結果，畫面蓋章用）
    this.tableSeq = 0;
    this.logs = [];
    this.logSeq = 0;
    this.pending = null;
    this.askSeq = 0;
    this.winner = null;
    this.gen = this.main();
    this._advance(undefined);
  }

  // ================= 紀錄 =================
  log(text, extra) {
    const e = Object.assign({ i: ++this.logSeq, text }, extra || {});
    this.logs.push(e);
    if (this.logs.length > 600) this.logs.splice(0, this.logs.length - 600);
    return e;
  }
  // 只給某位玩家手機看的小提示（不進公開紀錄）
  tip(pid, text) {
    this.tips[pid] = { n: ++this.tipSeq, text };
  }
  heroName(h) {
    return h ? this.heroDefs[h.key].name : "—";
  }
  cardText(c) {
    if (!c) return "";
    const name = this.cardName(c);
    if (c.virtual) return `【${name}】`;
    return `【${name}】${SUIT_NAME[c.suit]}${RANK_NAME[c.rank] || c.rank}`;
  }
  cardName(c) {
    const key = c.as || c.key;
    return this.cardDefs[key] ? this.cardDefs[key].name : key;
  }

  // ================= 詢問 =================
  // spec：{ prompt, data（給畫面的公開選項）, validate(ans)→正規化答案（不合法就丟錯）, bot(rng)→隨機合法答案, def（逾時預設）, timeout（毫秒或 null）}
  ask(pid, kind, spec) {
    return { kind, mode: "one", to: [pid], specs: { [pid]: spec } };
  }
  // 同時問好幾個人，全部回答（或逾時）才繼續；回傳 { pid: 答案 }
  askAll(pids, kind, specOf) {
    const specs = {};
    pids.forEach((p) => (specs[p] = specOf(p)));
    return { kind, mode: "all", to: [...pids], specs };
  }
  // 停一下（12-16 使用者：判定一瞬間就算完，手機跳下一步、iPad 還在演）：不問任何人，計時到才往下走
  // 只有 index.js 設了 beatMs 才會停（測試、模擬器 beatMs＝0 不停）
  beat(ms) {
    return { kind: "beat", mode: "all", to: [], specs: {}, beatMs: ms };
  }
  // 問好幾個人，第一個回答的算數
  askAny(pids, kind, specOf) {
    const r = this.askAll(pids, kind, specOf);
    r.mode = "any";
    return r;
  }

  _advance(value) {
    let r;
    try {
      r = this.gen.next(value);
    } catch (e) {
      if (e instanceof GameOver) {
        this._finish(e.winner);
        return;
      }
      throw e;
    }
    if (r.done) {
      this.pending = null;
      return;
    }
    const q = r.value;
    q.id = ++this.askSeq;
    q.answers = {};
    this.pending = q;
  }
  _finish(winner) {
    this.winner = winner;
    this.phase = "over";
    this.pending = null;
    this.log(`遊戲結束：${this.P[winner].side === "red" ? "紅方" : "藍方"}獲勝`, { type: "over", winner });
  }

  // 玩家回答目前的詢問；不合法丟 GameError
  answer(pid, ans) {
    const q = this.pending;
    if (!q || !q.to.includes(pid)) throw bad("現在不需要你回答");
    if (q.answers[pid] !== undefined) throw bad("已經回答過了");
    const norm = q.specs[pid].validate(ans === undefined ? {} : ans);
    q.answers[pid] = norm;
    this._resolveIfDone();
    return norm;
  }
  // 逾時：沒回答的人用預設答案
  timeout() {
    const q = this.pending;
    if (!q) return;
    if (q.mode === "any") {
      const p = q.to[0];
      q.answers[p] = q.specs[p].def;
    } else {
      for (const p of q.to) if (q.answers[p] === undefined) q.answers[p] = q.specs[p].def;
    }
    this._resolveIfDone();
  }
  // 模擬器／測試：讓某人用機器人答案回答
  botAnswer(pid) {
    const q = this.pending;
    if (!q || !q.to.includes(pid) || q.answers[pid] !== undefined) return;
    this.answer(pid, q.specs[pid].bot(this.rng));
  }
  _resolveIfDone() {
    const q = this.pending;
    if (!q) return;
    const got = Object.keys(q.answers);
    let value;
    if (q.mode === "one") {
      if (!got.length) return;
      value = q.answers[q.to[0]];
    } else if (q.mode === "any") {
      if (!got.length) return;
      value = { pid: got[0], ans: q.answers[got[0]] };
    } else {
      if (got.length < q.to.length) return;
      value = Object.assign({}, q.answers);
    }
    this.pending = null;
    this._advance(value);
  }

  // ================= 武將、玩家 =================
  hero(hid) {
    return this.heroes[hid] || null;
  }
  alive() {
    return this.order.map((id) => this.heroes[id]).filter((h) => h.alive);
  }
  // 從某位武將的下一位開始，照行動順序繞一圈（含自己放最後）
  fromNext(h, includeSelf = false) {
    const i = this.order.indexOf(h.id);
    const out = [];
    for (let k = 1; k <= this.order.length; k++) {
      const x = this.heroes[this.order[(i + k) % this.order.length]];
      if (!x.alive) continue;
      if (x === h && !includeSelf) continue;
      out.push(x);
    }
    return out;
  }
  // 從自己開始照行動順序（含自己）
  fromSelf(h) {
    const rest = this.fromNext(h, false);
    return h.alive ? [h, ...rest] : rest;
  }
  others(h) {
    return this.alive().filter((x) => x !== h);
  }
  ownerOf(h) {
    return h.owner;
  }
  sideOf(h) {
    return this.P[h.owner].side;
  }
  isEnemy(a, b) {
    return a.owner !== b.owner;
  }
  // 殺自己人要再棄的基本牌候選（exclude：出殺用掉的牌）
  ffBasics(h, exclude = []) {
    return h.hand.filter((c) => !exclude.includes(c.id) && this.cardDefs[c.key] && this.cardDefs[c.key].type === "basic");
  }
  ffShaOk(h, x, exclude) {
    return x.owner !== h.owner || this.ffBasics(h, exclude).length > 0;
  }
  teammate(h) {
    const t = Object.values(this.heroes).find((x) => x.owner === h.owner && x !== h);
    return t && t.alive ? t : null;
  }
  orderIndex(h) {
    return this.order.indexOf(h.id);
  }
  isMale(h) {
    return this.heroDefs[h.key].gender === "m";
  }
  kingdom(h) {
    return this.heroDefs[h.key].kingdom;
  }
  // 現在有效的武將技能：有「纏怨」而且體力剛好 1 點時，其他技能失效（12-23 使用者）
  skillsOf(h) {
    return h.hp === 1 && h.skills.includes("chanyuan") ? ["chanyuan"] : h.skills;
  }
  hasSkill(h, sk) {
    return this.skillsOf(h).includes(sk);
  }
  // 轉化技（把牌當成另一張牌）：when＝play（出牌階段使用）／sha、shan（打出回應）／wuxie／tao（救人）
  // 規則寫在 skills.js 的 view：[{ as, when:[…], n（張數，預設 1）, zone（"hand"＝只有手牌；"all"＝手牌＋裝備）, filter(h, c), cond(h, when), check(cards) }]
  // 有八卦陣效果：裝備八卦陣，或臥龍諸葛亮的八陣（沒有防具時）
  hasBagua(h) {
    if (h.equip.armor) return h.equip.armor.key === "bagua";
    return this.hasSkill(h, "bazhen");
  }
  viewRules(h, when) {
    const SK = require("./skills").SKILLS;
    const out = [];
    if (!h.alive) return out;
    for (const src of this.sourcesOf(h)) {
      const d = SK[src];
      if (!d || !d.view) continue;
      for (const r of d.view) if (r.when.includes(when) && (!r.cond || r.cond.call(this, h, when))) out.push({ skill: src, rule: r });
    }
    return out;
  }
  viewCands(h, rule, when) {
    let pool = rule.zone === "all" ? this.cardsOf(h) : rule.zone === "tian" ? h.tian : h.hand;
    if (when === "play" && rule.zone !== "tian") pool = [...pool, ...(h.muniu || [])];
    return pool.filter((c) => !rule.filter || rule.filter.call(this, h, c));
  }
  injured(h) {
    return h.hp < h.maxHp;
  }

  // ================= 站位與距離 =================
  pos(h) {
    const c = CELLS[this.sideOf(h)];
    const p = h.cell + c.dir * (h.adv || 0) - c.dir * (h.ret || 0);
    return Math.max(0, Math.min(5, p));
  }
  // 距離＝兩人當下格子的差，最少 1；advance：計算「如果進攻馬前進」的距離（使用前判斷目標用）
  distance(a, b, advance = false) {
    if (a === b) return 0;
    let pa = this.pos(a);
    if (advance && this.canAdvance(a)) pa = Math.max(0, Math.min(5, pa + CELLS[this.sideOf(a)].dir));
    // 馬術等修正（q.distance）：算完再取最少 1
    return Math.max(1, this.query("distance", Math.abs(pa - this.pos(b)), { from: a, to: b }));
  }
  canAdvance(h) {
    return !!(h.equip.offHorse && !h.adv);
  }
  attackRange(h) {
    const w = h.equip.weapon;
    return w ? this.cardDefs[w.key].range : 1;
  }
  inAttackRange(a, b, advance = false) {
    return a !== b && this.distance(a, b, advance) <= this.attackRange(a);
  }
  // 使用需要距離的牌時：進攻馬前進一格（回合結束歸位）
  doAdvance(h) {
    if (!this.canAdvance(h)) return;
    h.adv = 1;
    this.log(`${this.heroName(h)} 騎進攻馬前進一格`, { type: "move", kind: "advance", hero: h.id, timing: "move.advance" });
  }

  // ================= 牌區 =================
  // 花色（紅顏：小喬的黑桃視為紅桃）
  suitOf(card, owner) {
    if (!card) return null;
    let s = card.suit;
    const h = owner || (card.owner && this.heroes[card.owner]);
    if (h && s === "spade" && this.hasSkill(h, "hongyan")) s = "heart";
    return s;
  }
  isRed(card, owner) {
    const s = this.suitOf(card, owner);
    return s === "heart" || s === "diamond";
  }
  isBlack(card, owner) {
    const s = this.suitOf(card, owner);
    return s === "spade" || s === "club";
  }
  typeOf(card) {
    return this.cardDefs[card.as || card.key].type;
  }
  isSha(card) {
    const k = card.as || card.key;
    return k === "sha" || k === "sha_fire" || k === "sha_thunder";
  }
  cardsOf(h, { hand = true, equip = true, judge = false } = {}) {
    const out = [];
    if (hand) out.push(...h.hand);
    if (equip) for (const s of EQUIP_SLOTS) if (h.equip[s]) out.push(h.equip[s]);
    if (judge) out.push(...h.judge);
    return out;
  }
  // 把牌從目前位置拿出來（不觸發時機）；回傳原本位置
  // 可以「當手牌用」的牌：手牌＋木牛流馬下面的牌
  usable(h) {
    return h.muniu && h.muniu.length ? [...h.hand, ...h.muniu] : h.hand;
  }
  _take(card) {
    const from = { zone: card.zone, owner: card.owner };
    const h = card.owner ? this.heroes[card.owner] : null;
    const rm = (arr) => {
      const i = arr.indexOf(card);
      if (i >= 0) arr.splice(i, 1);
    };
    if (card.zone === "deck") rm(this.deck);
    else if (card.zone === "discard") rm(this.discardPile);
    else if (card.zone === "process") rm(this.process);
    else if (h && card.zone === "hand") rm(h.hand);
    else if (h && card.zone === "judge") rm(h.judge);
    else if (h && card.zone === "onCard") rm(h.onCard);
    else if (h && card.zone === "muniu") rm(h.muniu);
    else if (h && card.zone === "tian") rm(h.tian);
    else if (h && card.zone === "equip") {
      for (const s of EQUIP_SLOTS) if (h.equip[s] === card) h.equip[s] = null;
      // 木牛流馬離開裝備區：下面的牌全部棄掉（交給別人時 muniuGive 自己搬，不走這裡）
      if (card.key === "muniu" && !this._muniuMoving && h.muniu.length) {
        const under = h.muniu.splice(0);
        under.forEach((c) => {
          c.zone = "discard";
          c.owner = null;
          this.discardPile.push(c);
        });
        this.log(`木牛流馬離開 ${this.heroName(h)} 的裝備區，下面的 ${under.length} 張牌棄掉`, { type: "info", hero: h.id });
      }
    }
    card.zone = null;
    card.owner = null;
    return from;
  }
  _put(card, zone, h) {
    card.zone = zone;
    card.owner = h ? h.id : null;
    delete card.as;
    if (zone === "discard") this.discardPile.push(card);
    else if (zone === "process") this.process.push(card);
    else if (zone === "deckTop") {
      card.zone = "deck";
      this.deck.push(card);
    } else if (zone === "deckBottom") {
      card.zone = "deck";
      this.deck.unshift(card);
    } else if (zone === "hand") h.hand.push(card);
    else if (zone === "onCard") h.onCard.push(card);
    else if (zone === "muniu") h.muniu.push(card);
    else if (zone === "tian") h.tian.push(card);
    else if (zone === "judge") h.judge.push(card);
  }
  // 牌堆頂（陣列尾端）抽一張；牌堆空了把棄牌堆洗回來；全都沒有回傳 null
  drawTop() {
    if (!this.deck.length) {
      if (!this.discardPile.length) return null;
      const back = this.discardPile.splice(0);
      back.forEach((c) => (c.zone = "deck"));
      this.deck.push(...shuffle(back, this.rng));
      this.log("牌堆用完，把棄牌堆洗回牌堆", { type: "reshuffle" });
    }
    const c = this.deck.pop();
    c.zone = null;
    return c;
  }
  peekTop(n) {
    if (this.deck.length < n && this.discardPile.length) {
      const back = this.discardPile.splice(0);
      back.forEach((c) => (c.zone = "deck"));
      this.deck.unshift(...shuffle(back, this.rng));
    }
    return this.deck.slice(-n).reverse(); // [0] 是最上面
  }
  toDiscard(card) {
    if (!card) return;
    if (card.virtual) {
      (card.subs || []).forEach((c) => this.toDiscard(c));
      return;
    }
    if (card.zone) this._take(card);
    this._put(card, "discard");
  }
  toProcess(card) {
    if (card.virtual) {
      (card.subs || []).forEach((c) => this.toProcess(c));
      return;
    }
    this._take(card);
    this._put(card, "process");
  }

  // 摸牌
  *drawCards(h, n, why) {
    const got = [];
    for (let i = 0; i < n; i++) {
      const c = this.drawTop();
      if (!c) break;
      this._put(c, "hand", h);
      got.push(c);
    }
    if (got.length) {
      this.log(`${this.heroName(h)} 摸了 ${got.length} 張牌${why ? `（${why}）` : ""}`, { type: "draw", hero: h.id, n: got.length, cards: got.map((c) => c.id), secret: true });
      yield* this.trigger("hand.gain", { hero: h, cards: got });
    }
    return got;
  }
  // 失去牌（棄置、被拆、被拿走…）之後統一觸發：失去裝備（梟姬、白銀獅子）、手牌變 0
  *afterLose(h, lost) {
    if (!lost.length) return;
    yield* this.trigger("cards.lose", { hero: h, lost });
    const equips = lost.filter((x) => x.from.zone === "equip");
    for (const x of equips) {
      // 白銀獅子：失去時回復 1 點體力
      if (x.card.key === "baiyin" && h.alive) yield* this.recover(h, 1, h);
      // 雷神盾：失去時受到 1 點雷電傷害（12-14 使用者加）
      if (x.card.key === "leishen" && h.alive) {
        this.log(`雷神盾離開 ${this.heroName(h)} 的裝備區`, { type: "info", hero: h.id });
        yield* this.damage({ source: null, target: h, n: 1, element: "thunder" });
      }
      yield* this.trigger("equip.off", { hero: h, card: x.card });
    }
    if (lost.some((x) => x.from.zone === "hand")) {
      yield* this.trigger("hand.lose", { hero: h });
      if (!h.hand.length) yield* this.trigger("hand.empty", { hero: h });
    }
  }
  // 棄置某位武將的牌（自己棄或被拆）
  *discardFrom(h, cards, why) {
    const lost = [];
    for (const c of cards) {
      const from = this._take(c);
      this._put(c, "discard");
      lost.push({ card: c, from });
    }
    if (lost.length) this.log(`${this.heroName(h)} 棄置 ${lost.map((x) => this.cardText(x.card)).join("、")}${why ? `（${why}）` : ""}`, { type: "discard", hero: h.id, cards: lost.map((x) => x.card.id) });
    yield* this.afterLose(h, lost);
    // 因棄置失去牌之後（甚賢）
    if (lost.length) yield* this.trigger("cards.discard", { hero: h, cards: lost.map((x) => x.card) });
  }
  // 牌從 from 武將移到 to 武將手牌（拿走、交給）；hidden：不公開是哪張（補給）
  *moveToHand(from, to, cards, why, hidden = false) {
    const lost = [];
    for (const c of cards) {
      const f = this._take(c);
      this._put(c, "hand", to);
      lost.push({ card: c, from: f });
    }
    if (!lost.length) return;
    const what = hidden ? `${lost.length} 張牌` : lost.map((x) => this.cardText(x.card)).join("、");
    this.log(`${this.heroName(to)} ${from === to ? "收回" : `從 ${this.heroName(from)} 得到`} ${what}${why ? `（${why}）` : ""}`, {
      type: "gain",
      hero: to.id,
      from: from.id,
      cards: hidden ? null : lost.map((x) => x.card.id),
    });
    yield* this.afterLose(from, lost);
    yield* this.trigger("hand.gain", { hero: to, cards, from });
  }
  // 裝上裝備：同欄的舊裝備進棄牌堆
  *equipCard(h, card) {
    const slot = this.cardDefs[card.key].type;
    const old = h.equip[slot];
    this._take(card);
    card.zone = "equip";
    card.owner = h.id;
    h.equip[slot] = card;
    this.log(`${this.heroName(h)} 裝備 ${this.cardText(card)}`, { type: "equip", hero: h.id, card: card.id, slot });
    if (old) {
      this._put(old, "discard");
      yield* this.afterLose(h, [{ card: old, from: { zone: "equip", owner: h.id } }]);
    }
    yield* this.trigger("equip.on", { hero: h, card });
  }

  // ================= 時機與查詢 =================
  // 某位武將目前有的「技能來源」：武將技能＋規則效果（補給）＋裝備
  sourcesOf(h) {
    const out = [...this.skillsOf(h)];
    if (h.role === "main") out.push("buji", "gujun");
    for (const s of EQUIP_SLOTS) if (h.equip[s]) out.push("eq:" + h.equip[s].key);
    return out;
  }
  // 觸發時機：照行動順序問每位武將的技能（每個技能在同一次觸發最多一次）
  *trigger(timing, ctx = {}) {
    const SK = require("./skills").SKILLS;
    ctx.timing = timing;
    ctx.done = ctx.done || new Set();
    for (const id of this.order) {
      const h = this.heroes[id];
      if (!h.alive && !ctx.allowDead) continue;
      for (const src of this.sourcesOf(h)) {
        const def = SK[src];
        const fn = def && def.on && def.on[timing];
        if (!fn) continue;
        const k = h.id + ":" + src;
        if (ctx.done.has(k)) continue;
        if (!h.alive && !ctx.allowDead) break;
        const fired = yield* fn.call(this, h, ctx);
        if (fired) {
          ctx.done.add(k);
          this.log(`→ ${timing}（${this.heroName(h)}）：${def.name}`, { type: "timing", timing, hero: h.id, skill: src, debug: true });
        }
      }
    }
    return ctx;
  }
  // 查詢修正（q.*）：攻擊距離、殺次數、抽牌數…
  query(name, base, ctx = {}) {
    const SK = require("./skills").SKILLS;
    let v = base;
    for (const h of this.alive()) {
      for (const src of this.sourcesOf(h)) {
        const m = SK[src] && SK[src].mod && SK[src].mod[name];
        if (m) v = m.call(this, h, v, ctx);
      }
    }
    return v;
  }
  // 能不能成為這張牌的目標（空城）
  canTarget(user, target, cardKey, card) {
    return this.query("canTarget", true, { user, target, key: cardKey, card });
  }
  // 錦囊的距離 1 限制（順手牽羊、兵糧寸斷）；奇才無距離
  trickReach(h, x) {
    return this.hasSkill(h, "qicai") || this.distance(h, x, true) <= 1;
  }
  killLimit(h) {
    return this.query("killLimit", 1, { hero: h });
  }
}

module.exports = { Engine, GameOver, CELLS, EQUIP_SLOTS, SUIT_NAME, RANK_NAME, shuffle, bad };

// 流程、結算、牌、技能掛到 Engine 上（generator 方法）
Object.assign(Engine.prototype, require("./flow"), require("./combat"), require("./cards"), require("./more"));
