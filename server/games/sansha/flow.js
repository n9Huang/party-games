// 流程：開局三步驟（先後手、十將輪選、主副將）→ 開戰展示 → 回合循環（六個階段）
// 這些都是 Engine 的 generator 方法（engine.js 最後用 Object.assign 掛上去）
const A = require("./asks");
const { bad } = require("./engine-errors");

// 輪選順序：選將方 1 → 先攻方 2 → 選將方 2 → 先攻方 2 → 選將方 2 → 先攻方 1
const DRAFT = [
  ["picker", 1],
  ["first", 2],
  ["picker", 2],
  ["first", 2],
  ["picker", 2],
  ["first", 1],
];
const PHASES = ["prepare", "judge", "draw", "play", "discard", "finish"];
const PHASE_NAME = { prepare: "準備階段", judge: "判定階段", draw: "抽牌階段", play: "出牌階段", discard: "棄牌階段", finish: "結束階段" };

module.exports = {
  *main() {
    yield* this.setupToss();
    yield* this.setupDraft();
    yield* this.setupAssign();
    yield* this.setupReady();
    yield* this.battle();
  },

  // ---------- 第一幕：先後手抽牌 ----------
  *setupToss() {
    this.phase = "toss";
    const r = yield this.askAny(this.pids, "toss", () => ({
      prompt: "把一張暗牌拖到紅區或藍區",
      data: { type: "toss" },
      def: { card: 0, side: "red" },
      timeout: null,
      validate: (a) => {
        const card = Number(a && a.card);
        const side = a && a.side;
        if (![0, 1].includes(card) || !["red", "blue"].includes(side)) throw bad("請選一張牌和一個區域");
        return { card, side };
      },
      bot: (rng) => ({ card: rng() < 0.5 ? 0 : 1, side: rng() < 0.5 ? "red" : "blue" }),
    }));
    // 兩張牌的內容隨機（拖哪張都是 50%）；拖到的區域拿那張，另一張給對方
    const pickCardIs = this.rng() < 0.5 ? 0 : 1; // 哪一張是「選將」
    const other = r.ans.side === "red" ? "blue" : "red";
    const sideGetsPick = r.ans.card === pickCardIs ? r.ans.side : other;
    const pidOf = (side) => this.pids.find((p) => this.P[p].side === side);
    this.picker = pidOf(sideGetsPick);
    this.first = this.pids.find((p) => p !== this.picker);
    this.setup.toss = { by: r.pid, card: r.ans.card, side: r.ans.side, pickCard: pickCardIs, picker: this.picker, first: this.first };
    this.log(`先後手：${this.sideName(this.picker)}抽到「選將」（先選人、後攻），${this.sideName(this.first)}抽到「先攻」`, { type: "toss", picker: this.picker, first: this.first });
  },

  sideName(pid) {
    return this.P[pid].side === "red" ? "紅方" : "藍方";
  },

  // ---------- 第二幕：十將輪選（六明四暗）----------
  *setupDraft() {
    this.phase = "draft";
    const pool = require("./engine").shuffle([...this.heroPool], this.rng).slice(0, 10);
    const darkIdx = require("./engine").shuffle([...pool.keys()], this.rng).slice(0, 4);
    this.setup.pool = pool.map((key, i) => ({ slot: i, key, dark: darkIdx.includes(i), by: null }));
    this.setup.drafted = { [this.pids[0]]: [], [this.pids[1]]: [] };
    for (let t = 0; t < DRAFT.length; t++) {
      this.setup.turnIdx = t;
      const [who, count] = DRAFT[t];
      const pid = who === "picker" ? this.picker : this.first;
      const free = () => this.setup.pool.filter((s) => !s.by).map((s) => s.slot);
      const slots = free();
      const ans = yield this.ask(pid, "draft", {
        prompt: `選 ${count} 位武將`,
        data: { type: "draft", count, slots },
        def: { slots: slots.slice(0, count) },
        timeout: null, // 輪選不限時（要研究技能）
        validate: (a) => {
          const ss = a && Array.isArray(a.slots) ? a.slots.map(Number) : [];
          if (ss.length !== count || new Set(ss).size !== count || !ss.every((s) => slots.includes(s))) throw bad(`請選 ${count} 位還沒被選的武將`);
          return { slots: ss };
        },
        bot: (rng) => ({ slots: A.pickN(slots, count, rng) }),
      });
      for (const s of ans.slots) {
        const slot = this.setup.pool[s];
        slot.by = pid;
        this.setup.drafted[pid].push(slot.key);
      }
      const names = ans.slots.map((s) => (this.setup.pool[s].dark ? "暗將" : this.heroDefs[this.setup.pool[s].key].name));
      this.log(`${this.sideName(pid)}選了 ${names.join("、")}`, { type: "draft", pid, slots: ans.slots });
    }
    this.setup.turnIdx = DRAFT.length;
  },

  // ---------- 手機：設定主將／副將（雙方同時，確定後一起公開）----------
  *setupAssign() {
    this.phase = "assign";
    const answers = yield this.askAll(this.pids, "assign", (pid) => {
      const mine = this.setup.drafted[pid];
      return {
        prompt: "從 5 位武將中指定主將（後排）與副將（前排）",
        data: { type: "assign", heroes: mine },
        def: { main: mine[0], sub: mine[1] },
        timeout: null,
        validate: (a) => {
          if (!a || !mine.includes(a.main) || !mine.includes(a.sub) || a.main === a.sub) throw bad("請指定兩位不同的武將");
          return { main: a.main, sub: a.sub };
        },
        bot: (rng) => {
          const [m, s] = A.pickN(mine, 2, rng);
          return { main: m, sub: s };
        },
      };
    });
    this.setup.assigned = answers;
    // 建立 4 位武將；行動順序：先攻方副將 → 後攻方副將 → 先攻方主將 → 後攻方主將
    const { CELLS } = require("./engine");
    const MAIN_HP_BONUS = 1; // 主將（後排）體力上限 +1（12-14 使用者：主將血量要加）
    for (const pid of this.pids) {
      const side = this.P[pid].side;
      for (const role of ["main", "sub"]) {
        const key = answers[pid][role];
        const d = this.heroDefs[key];
        this.heroes[key] = {
          id: key,
          key,
          owner: pid,
          role,
          hp: d.hp + (role === "main" ? MAIN_HP_BONUS : 0),
          maxHp: d.hp + (role === "main" ? MAIN_HP_BONUS : 0),
          alive: true,
          hand: [],
          equip: { weapon: null, armor: null, offHorse: null, defHorse: null, treasure: null },
          judge: [],
          onCard: [],
          muniu: [], // 木牛流馬下面的牌（只有自己看得到）
          tian: [], // 鄧艾的「田」
          chained: false,
          flipped: false,
          cell: role === "main" ? CELLS[side].back : CELLS[side].front,
          adv: 0,
          ret: 0,
          skills: [...d.skills],
          awakened: false,
        };
      }
    }
    const a = answers;
    this.order = [a[this.first].sub, a[this.picker].sub, a[this.first].main, a[this.picker].main];
    this.log("雙方主副將公開，四名武將上場", { type: "assign" });
  },

  // ---------- 開戰展示：雙方都按「開始」才開打 ----------
  *setupReady() {
    this.phase = "ready";
    yield this.askAll(this.pids, "ready", () => ({
      prompt: "看完四將技能後按「開始」",
      data: { type: "ready" },
      def: {},
      timeout: null,
      validate: () => ({}),
      bot: () => ({}),
    }));
  },

  // ---------- 對戰 ----------
  *battle() {
    this.phase = "battle";
    for (const id of this.order) yield* this.drawCards(this.heroes[id], 5, "起始手牌");
    yield* this.trigger("game.start", {});
    let ptr = 0;
    this.round = 1;
    for (;;) {
      const h = this.heroes[this.order[ptr]];
      if (h.alive) yield* this.runTurn(h, false);
      // 放權之類的額外回合：馬上進行
      while (this.extraTurns.length) {
        const x = this.heroes[this.extraTurns.shift()];
        if (x && x.alive) yield* this.runTurn(x, true);
      }
      ptr = (ptr + 1) % this.order.length;
      if (ptr === 0) this.round++;
    }
  },

  *runTurn(h, extra) {
    this.turnCount++;
    if (this.turnCount > this.maxTurns) throw new Error(`殺三國：超過 ${this.maxTurns} 個回合還沒分出勝負（疑似卡住）`);
    this.turn = { hero: h, n: this.turnCount, phase: "start", shaCount: 0, shaUsedOrPlayed: false, jiu: 0, jiuUsed: false, used: {}, skip: {}, ended: false, extra };
    this.log(`${extra ? "額外回合" : `第 ${this.round} 輪`}：${this.heroName(h)} 的回合`, { type: "turn", hero: h.id, extra: !!extra });
    if (h.flipped) {
      // 蓋牌：跳過整個回合，翻回正面
      h.flipped = false;
      this.log(`${this.heroName(h)} 是蓋牌狀態，跳過這個回合並翻回正面`, { type: "flip", hero: h.id, timing: "role.flip" });
      yield* this.trigger("role.flip", { hero: h });
      yield* this.endTurn(h);
      return;
    }
    // 防禦馬：敵方武將的回合一開始就後退一格
    for (const e of this.alive()) {
      if (this.isEnemy(e, h) && e.equip.defHorse && !e.ret) {
        e.ret = 1;
        this.log(`${this.heroName(e)} 騎防禦馬後退一格`, { type: "move", kind: "retreat", hero: e.id, timing: "move.retreat" });
      }
    }
    yield* this.trigger("turn.start", { hero: h });
    for (const ph of PHASES) {
      if (this.turn.ended || !h.alive) break;
      this.turn.phase = ph;
      // 階段開始前（巧變可以跳過）
      if (ph !== "prepare" && ph !== "finish" && !this.turn.skip[ph]) {
        const bc = yield* this.trigger("phase.before", { hero: h, phase: ph, skip: false });
        if (bc.skip) this.turn.skip[ph] = true;
      }
      if (this.turn.ended || !h.alive) break;
      yield* this["phase_" + ph](h);
    }
    yield* this.endTurn(h);
  },

  *endTurn(h) {
    if (h.alive) yield* this.trigger("turn.end", { hero: h });
    let moved = false;
    for (const x of Object.values(this.heroes)) {
      if (x.adv || x.ret) moved = true;
      x.adv = 0;
      x.ret = 0;
    }
    if (moved) this.log("回合結束，前進／後退的武將歸位", { type: "move", kind: "return", timing: "move.return" });
    this.turn = null;
  },

  *phaseSkipped(h, ph) {
    this.log(`${this.heroName(h)} 跳過${PHASE_NAME[ph]}`, { type: "skip", hero: h.id, phase: ph, timing: "phase.skip" });
    yield* this.trigger("phase.skip", { hero: h, phase: ph });
  },

  *phase_prepare(h) {
    yield* this.trigger("phase.prepare", { hero: h });
  },

  *phase_judge(h) {
    if (this.turn.skip.judge) return yield* this.phaseSkipped(h, "judge");
    if (!h.judge.length) return;
    // 後放的先判
    for (const card of [...h.judge].reverse()) {
      if (!h.alive || this.turn.ended) break;
      if (card.zone !== "judge" || card.owner !== h.id) continue;
      yield* this.resolveDelayed(h, card);
    }
  },

  *phase_draw(h) {
    if (this.turn.skip.draw) return yield* this.phaseSkipped(h, "draw");
    const ctx = yield* this.trigger("phase.draw.before", { hero: h, n: this.query("drawCount", 2, { hero: h }), skip: false });
    if (ctx.skip) return;
    let n = ctx.n;
    if (this.turn.caomu) n = Math.max(0, n - 1); // 草木皆兵：少抽一張
    yield* this.drawCards(h, n, "抽牌階段");
    yield* this.trigger("phase.draw.after", { hero: h });
    // 草木皆兵：抽牌階段結束時，跟他距離 1 的角色各摸一張
    if (this.turn.caomu) for (const x of this.fromNext(h)) if (x.alive && x !== h && this.distance(h, x) === 1) yield* this.drawCards(x, 1, "草木皆兵");
  },

  *phase_play(h) {
    if (this.turn.skip.play) return yield* this.phaseSkipped(h, "play");
    yield* this.trigger("phase.play.start", { hero: h });
    this.turn.playKey = "play-" + this.turn.n; // index.js 用來讓整個出牌階段共用 60 秒
    for (let guard = 0; guard < 500; guard++) {
      if (this.turn.ended || !h.alive) break;
      const ans = yield this.askPlay(h);
      if (!ans || ans.type === "end") break;
      yield* this.doPlay(h, ans);
    }
    if (h.alive && !this.turn.ended) yield* this.trigger("phase.play.end", { hero: h });
  },

  *phase_discard(h) {
    if (this.turn.skip.discard) return yield* this.phaseSkipped(h, "discard");
    const ctx = yield* this.trigger("phase.discard.before", { hero: h, skip: false });
    if (ctx.skip) return yield* this.phaseSkipped(h, "discard");
    const limit = Math.max(0, this.query("handLimit", h.hp, { hero: h }));
    const n = h.hand.length - limit;
    let discarded = [];
    if (n > 0) {
      const ans = yield this.ask(
        h.owner,
        "discard",
        A.pickCards(`棄牌階段：棄 ${n} 張牌（手牌留到和體力一樣多）`, h.hand, {
          min: n,
          max: n,
          def: h.hand.slice(h.hand.length - n).map((c) => c.id), // 逾時：棄最後抽的牌
          timeout: A.DISCARD_MS,
          data: { hero: h.id },
        })
      );
      discarded = ans.cards.map((id) => this.cards[id]);
      yield* this.discardFrom(h, discarded, "棄牌階段");
    }
    yield* this.trigger("phase.discard.after", { hero: h, cards: discarded });
  },

  *phase_finish(h) {
    yield* this.trigger("phase.finish", { hero: h });
  },
};
