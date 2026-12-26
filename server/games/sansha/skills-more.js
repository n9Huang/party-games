// 12-11 加的 44 位武將技能（暫照三國殺，公開前換成自己設計的）
// 寫法同 skills.js：on（時機）、mod（查詢）、view（轉化技：把牌當別的牌）、
// active（出牌階段主動技：opt 列出選項、run 執行）、lend（主公技借給隊友用：opt(h, 主將)、run(h, 主將, 牌, 目標)）
// 兩人對戰改寫的地方寫在 殺三國/編修.md「44 位武將」方案
const A = require("./asks");

const isTrick = (e, c) => e.cardDefs[c.as || c.key] && e.cardDefs[c.as || c.key].type === "trick";
const colorOf = (e, c, h) => (c.virtual ? c.color : e.isRed(c, h) ? "red" : "black");
const EQUIP_TYPES = ["weapon", "armor", "offHorse", "defHorse", "treasure"];
const isEquipCard = (e, c) => EQUIP_TYPES.includes(e.cardDefs[c.key].type);
const sk = (h, skill) => ({ hero: h.id, skill });
const logSk = (e, h, skill, text) => e.log(text, { type: "skill", hero: h.id, skill });
// 覺醒、限定技只能一次
const once = (h, k) => {
  h.used1 = h.used1 || {};
  if (h.used1[k]) return false;
  h.used1[k] = true;
  return true;
};
const used1 = (h, k) => !!(h.used1 && h.used1[k]);
const KIND_NAME = { basic: "基本牌", trick: "錦囊牌", equip: "裝備牌" };

const SKILLS = {
  // ================= 標準：魏 =================
  jianxiong: {
    name: "奸雄",
    on: {
      // 受到傷害後，拿走造成傷害的牌
      *"damage.take.after"(h, ctx) {
        if (ctx.target !== h || !ctx.card) return false;
        const cs = this.realCards(ctx.card).filter((c) => c.zone === "process" || c.zone === "discard");
        if (!cs.length) return false;
        const a = yield this.ask(h.owner, "skill", A.yesNo(`奸雄：要拿走 ${cs.map((c) => this.cardText(c)).join("、")} 嗎？`, { def: true, data: sk(h, "jianxiong") }));
        if (!a.yes) return false;
        return yield* this.gainLoose(h, cs, "奸雄");
      },
    },
  },
  hujia: { name: "護駕" }, // 主將時魏勢力隊友替他出閃（combat.respondWays）
  ganglie: {
    name: "剛烈",
    on: {
      *"damage.take.after"(h, ctx) {
        const s = ctx.source;
        if (ctx.target !== h || !s || s === h || !s.alive) return false;
        const a = yield this.ask(h.owner, "skill", A.yesNo(`剛烈：要對 ${this.heroName(s)} 判定嗎？（不是紅桃：他棄兩張手牌或受到 1 點傷害）`, { def: true, data: sk(h, "ganglie") }));
        if (!a.yes) return false;
        const j = yield* this.judge(h, "剛烈");
        if (j) this.judgeSkill(h, "剛烈", j.suit !== "heart", `${this.heroName(s)} 棄兩張手牌或受到 1 點傷害`);
        if (!j || j.suit === "heart" || !s.alive) return true;
        let ok = false;
        if (s.hand.length >= 2) {
          const b = yield this.ask(s.owner, "skill", A.pickCards(`剛烈：棄兩張手牌，否則受到 ${this.heroName(h)} 1 點傷害`, s.hand, { min: 0, max: 2, def: [], check: (x) => x.length !== 1, data: sk(s, "ganglie") }));
          if (b.cards.length === 2) {
            yield* this.discardFrom(s, b.cards.map((id) => this.cards[id]), "剛烈");
            ok = true;
          }
        }
        if (!ok) yield* this.damage({ source: h, target: s, n: 1 });
        return true;
      },
    },
  },
  tuxi: {
    name: "突襲",
    on: {
      // 抽牌階段：不抽牌，改從最多兩名敵方武將各隨機拿一張手牌
      *"phase.draw.before"(h, ctx) {
        if (ctx.hero !== h || ctx.skip) return false;
        const ts = this.others(h).filter((x) => this.isEnemy(h, x) && x.hand.length).map((x) => x.id);
        if (!ts.length) return false;
        const a = yield this.ask(h.owner, "skill", A.pickTargets("突襲：不抽牌，改從最多兩名敵將各拿一張手牌？（不選＝正常抽牌）", ts, { min: 0, max: 2, def: [], data: sk(h, "tuxi") }));
        if (!a.targets.length) return false;
        ctx.skip = true;
        for (const id of a.targets) yield* this.takeRandomHand(h, this.heroes[id], "突襲");
        return true;
      },
    },
  },
  luoyi: {
    name: "裸衣",
    on: {
      *"phase.draw.before"(h, ctx) {
        if (ctx.hero !== h || ctx.skip || ctx.n < 1) return false;
        const a = yield this.ask(h.owner, "skill", A.yesNo("裸衣：少抽一張牌，這回合殺和決鬥的傷害 +1？", { def: false, data: sk(h, "luoyi") }));
        if (!a.yes) return false;
        ctx.n -= 1;
        this.turn.luoyi = true;
        logSk(this, h, "luoyi", `裸衣：${this.heroName(h)} 少抽一張，這回合殺和決鬥傷害 +1`);
        return true;
      },
      *"damage.deal.before"(h, ctx) {
        if (ctx.source !== h || !this.turn || this.turn.hero !== h || !this.turn.luoyi || !ctx.card || ctx.conducted) return false;
        const k = ctx.card.as || ctx.card.key;
        if (!this.isSha(ctx.card) && k !== "juedou") return false;
        ctx.n += 1;
        logSk(this, h, "luoyi", "裸衣：傷害 +1");
        return true;
      },
    },
  },
  tiandu: {
    name: "天妒",
    on: {
      // 自己的判定牌生效後拿到手上
      *"judge.after"(h, ctx) {
        if (ctx.hero !== h || !ctx.result) return false;
        return yield* this.gainLoose(h, [ctx.result.card], "天妒");
      },
    },
  },
  yiji: {
    name: "遺計",
    on: {
      // 每受到 1 點傷害：摸兩張，可以交給別人
      *"damage.take.after"(h, ctx) {
        if (ctx.target !== h) return false;
        for (let i = 0; i < ctx.n && h.alive; i++) {
          const got = yield* this.drawCards(h, 2, "遺計");
          const mine = got.filter((c) => c.zone === "hand" && c.owner === h.id);
          const ts = this.others(h).map((x) => x.id);
          if (!mine.length || !ts.length) continue;
          const a = yield this.ask(h.owner, "skill", A.pickCards("遺計：要把剛摸的牌交給別人嗎？（可以不選）", mine, { min: 0, max: mine.length, def: [], data: sk(h, "yiji") }));
          if (!a.cards.length) continue;
          const b = yield this.ask(h.owner, "skill", A.pickTargets("遺計：交給誰？", ts, { min: 1, max: 1, def: [this.teammate(h) ? this.teammate(h).id : ts[0]], data: sk(h, "yiji") }));
          yield* this.moveToHand(h, this.heroes[b.targets[0]], a.cards.map((id) => this.cards[id]), "遺計", true);
        }
        return true;
      },
    },
  },

  // ================= 標準：蜀 =================
  wusheng: { name: "武聖", view: [{ as: "sha", when: ["play", "sha"], zone: "all", filter(h, c) {
    return this.isRed(c, h);
  } }] },
  longdan: {
    name: "龍膽",
    view: [
      { as: "sha", when: ["play", "sha"], filter: (h, c) => c.key === "shan" },
      { as: "shan", when: ["shan"], filter: (h, c) => ["sha", "sha_fire", "sha_thunder"].includes(c.key) },
    ],
  },
  jizhi: {
    name: "集智",
    on: {
      // 使用普通錦囊時摸一張
      *"card.use"(h, ctx) {
        if (ctx.hero !== h || !isTrick(this, ctx.card)) return false;
        yield* this.drawCards(h, 1, "集智");
        return true;
      },
      // 出無懈可擊不走 card.use，另外觸發
      *"wuxie.use"(h, ctx) {
        if (ctx.hero !== h) return false;
        yield* this.drawCards(h, 1, "集智");
        return true;
      },
    },
  },
  qicai: { name: "奇才" }, // 錦囊沒有距離限制（engine.trickReach）

  // ================= 標準：吳 =================
  zhiheng: {
    name: "制衡",
    active: {
      opt(h, t) {
        const cs = this.cardsOf(h);
        if (t.used.zhiheng || !cs.length) return null;
        return { cards: cs.map((c) => c.id), minC: 1, maxC: cs.length, targets: [], minT: 0, maxT: 0, hint: "棄任意張牌，再摸同樣張數" };
      },
      *run(h, cards) {
        this.turn.used.zhiheng = true;
        yield* this.discardFrom(h, cards, "制衡");
        if (h.alive) yield* this.drawCards(h, cards.length, "制衡");
      },
    },
  },
  jiuyuan: { name: "救援" }, // combat.recover
  qixi: { name: "奇襲", view: [{ as: "chai", when: ["play"], zone: "all", filter(h, c) {
    return this.isBlack(c, h);
  } }] },
  kurou: {
    name: "苦肉",
    active: {
      opt(h) {
        return h.hp > 0 ? { targets: [], minT: 0, maxT: 0, hint: "失去 1 點體力，摸兩張牌" } : null;
      },
      *run(h) {
        yield* this.loseHp(h, 1, "苦肉");
        if (h.alive) yield* this.drawCards(h, 2, "苦肉");
      },
    },
  },
  yingzi: {
    name: "英姿",
    mod: {
      drawCount(h, v, ctx) {
        return ctx.hero === h ? v + 1 : v;
      },
    },
  },
  fanjian: {
    name: "反間",
    active: {
      opt(h, t) {
        if (t.used.fanjian || !h.hand.length) return null;
        return { targets: this.others(h).map((x) => x.id), minT: 1, maxT: 1, hint: "對方猜一種花色，再隨機拿你一張手牌；猜錯受到 1 點傷害" };
      },
      *run(h, cards, targets) {
        this.turn.used.fanjian = true;
        const x = targets[0];
        const SU = [
          { v: "spade", label: "♠ 黑桃" },
          { v: "heart", label: "♥ 紅桃" },
          { v: "club", label: "♣ 梅花" },
          { v: "diamond", label: "♦ 方塊" },
        ];
        const a = yield this.ask(x.owner, "skill", A.pickOne(`反間：${this.heroName(x)} 猜一種花色`, SU, { data: sk(x, "fanjian") }));
        if (!h.hand.length) return;
        const c = h.hand[Math.floor(this.rng() * h.hand.length)];
        logSk(this, h, "fanjian", `反間：${this.heroName(x)} 猜 ${SU.find((s) => s.v === a.v).label}`);
        yield* this.moveToHand(h, x, [c], "反間");
        if (this.suitOf(c, h) !== a.v && x.alive) yield* this.damage({ source: h, target: x, n: 1 });
      },
    },
  },
  qianxun: {
    name: "謙遜",
    mod: {
      canTarget(h, v, ctx) {
        return ctx.target === h && (ctx.key === "shun" || ctx.key === "lebu") ? false : v;
      },
    },
  },
  lianying: {
    name: "連營",
    on: {
      *"hand.empty"(h, ctx) {
        if (ctx.hero !== h || h.hand.length) return false;
        yield* this.drawCards(h, 1, "連營");
        return true;
      },
    },
  },

  // ================= 標準：群 =================
  wushuang: {
    name: "無雙",
    on: {
      // 呂布的殺要兩張閃；決鬥寫在 combat.duel
      *"card.target"(h, ctx) {
        if (ctx.user !== h || ctx.dodgeNeeded >= 2) return false;
        ctx.dodgeNeeded = 2;
        logSk(this, h, "wushuang", `無雙：${this.heroName(ctx.target)} 要出兩張閃`);
        return true;
      },
    },
  },
  qingnang: {
    name: "青囊",
    active: {
      opt(h, t) {
        const ts = this.alive().filter((x) => this.injured(x));
        if (t.used.qingnang || !h.hand.length || !ts.length) return null;
        return { cards: h.hand.map((c) => c.id), minC: 1, maxC: 1, targets: ts.map((x) => x.id), minT: 1, maxT: 1, hint: "棄一張手牌，令一名受傷角色回復 1 點體力" };
      },
      *run(h, cards, targets) {
        this.turn.used.qingnang = true;
        yield* this.discardFrom(h, cards, "青囊");
        yield* this.recover(targets[0], 1, h);
      },
    },
  },
  jijiu: {
    name: "急救",
    view: [
      {
        as: "tao",
        when: ["tao"],
        zone: "all",
        filter(h, c) {
          return this.isRed(c, h);
        },
        cond(h) {
          return !this.turn || this.turn.hero !== h;
        },
      },
    ],
  },

  // ================= 風 =================
  shensu: {
    name: "神速",
    on: {
      // 判定階段前：跳過判定＋抽牌；出牌階段前：棄一張裝備牌跳過出牌。每次視為使用一張沒有距離限制的殺
      *"phase.before"(h, ctx) {
        if (ctx.hero !== h || ctx.skip) return false;
        const ts = this.others(h).filter((x) => this.canTarget(h, x, "sha")).map((x) => x.id);
        if (!ts.length) return false;
        let cost = null;
        if (ctx.phase === "judge") {
          const a = yield this.ask(h.owner, "skill", A.pickTargets("神速：跳過判定和抽牌階段，視為對一名角色出殺（沒有距離限制）？", ts, { min: 0, max: 1, def: [], data: sk(h, "shensu") }));
          if (!a.targets.length) return false;
          this.turn.skip.draw = true;
          ctx.skip = true;
          cost = a.targets[0];
        } else if (ctx.phase === "play") {
          const eqs = this.cardsOf(h).filter((c) => isEquipCard(this, c));
          if (!eqs.length) return false;
          const a = yield this.ask(h.owner, "skill", A.cardAndTarget("神速：棄一張裝備牌、跳過出牌階段，視為對一名角色出殺？", eqs, ts, { data: sk(h, "shensu") }));
          if (a.pass) return false;
          yield* this.discardFrom(h, [this.cards[a.card]], "神速");
          ctx.skip = true;
          cost = a.target;
        } else return false;
        const x = this.heroes[cost];
        logSk(this, h, "shensu", `神速：${this.heroName(h)} 視為對 ${this.heroName(x)} 使用【殺】`);
        if (h.alive && x.alive) yield* this.useSha(h, this.virtualCard("sha", []), [x], { counted: false });
        return true;
      },
    },
  },
  jushou: {
    name: "據守",
    on: {
      *"phase.finish"(h, ctx) {
        if (ctx.hero !== h) return false;
        const a = yield this.ask(h.owner, "skill", A.yesNo("據守：摸三張牌，然後翻面（跳過下個回合）？", { def: false, data: sk(h, "jushou") }));
        if (!a.yes) return false;
        yield* this.drawCards(h, 3, "據守");
        yield* this.flip(h, "據守");
        return true;
      },
    },
  },
  liegong: {
    name: "烈弓",
    on: {
      // 目標手牌數 ≥ 黃忠體力，或 ≤ 攻擊距離：這張殺不能被閃
      *"card.target"(h, ctx) {
        const x = ctx.target;
        if (ctx.user !== h || !x || ctx.noDodge || this.turn == null || this.turn.hero !== h) return false;
        if (!(x.hand.length >= h.hp || x.hand.length <= this.attackRange(h))) return false;
        ctx.noDodge = true;
        logSk(this, h, "liegong", `烈弓：${this.heroName(x)} 不能用閃`);
        return true;
      },
    },
  },
  kuanggu: {
    name: "狂骨",
    on: {
      *"damage.deal.after"(h, ctx) {
        if (ctx.source !== h || !h.alive || !this.injured(h) || this.distance(h, ctx.target) > 1) return false;
        yield* this.recover(h, ctx.n, h);
        return true;
      },
    },
  },
  guhuo: {
    name: "蠱惑",
    active: {
      // 12-23 使用者改：每名角色的回合限一次（自己回合外也可以當殺、閃、桃、酒、無懈打出 → respondWays、wuxieSpec、dying）
      opt(h) {
        if (!this.guhuoReady(h) || !this.guhuoKeys(h).length) return null;
        return { cards: h.hand.map((c) => c.id), minC: 1, maxC: 1, targets: [], minT: 0, maxT: 0, hint: "蓋一張手牌，聲明它是任意一張基本牌或普通錦囊；對手可以質疑" };
      },
      *run(h, cards) {
        const c = cards[0];
        const keys = this.guhuoKeys(h);
        const a = yield this.ask(h.owner, "skill", A.pickOne("蠱惑：聲明這張牌是什麼？", keys.map((k) => ({ v: k, label: this.cardDefs[k].name })), { data: sk(h, "guhuo") }));
        const k = a.v;
        const o = this.cardOption(h, { id: "view", key: k, virtual: true, subs: [] }, k);
        let targets = [];
        if (o && o.maxT > 0 && !(o.targets.length === 1 && o.targets[0] === h.id)) {
          // 逾時的預設目標也要合規則（借刀：拿刀的人殺得到第二位）
          let def = o.targets.slice(0, o.minT);
          if (o.check && !o.check(def)) for (const x of o.targets) for (const y of o.targets) if (x !== y && o.minT === 2 && !o.check(def) && o.check([x, y])) def = [x, y];
          const b = yield this.ask(h.owner, "skill", A.pickTargets(`蠱惑：【${this.cardDefs[k].name}】的目標${k === "jiedao" ? "（先選拿刀的人，再選他要殺誰）" : ""}`, o.targets, { min: o.minT, max: o.maxT, def, check: o.check, data: sk(h, "guhuo") }));
          targets = b.targets.map((id) => this.heroes[id]);
        } else if (o && o.targets.length === 1 && o.targets[0] === h.id) targets = [h];
        if (!(yield* this.guhuoCheck(h, c, k))) return;
        if (!h.alive) return this.toDiscard(c);
        targets = targets.filter((x) => x.alive);
        if (o && o.minT > 0 && !targets.length) return this.toDiscard(c);
        yield* this.playCard(h, this.virtualCard(k, [c]), targets, {});
      },
    },
  },
  chanyuan: { name: "纏怨" }, // 鎖定技：不能質疑蠱惑（more.js guhuoCheck）；體力 1 點時其他技能失效（engine.skillsOf）

  // ================= 火 =================
  quhu: {
    name: "驅虎",
    active: {
      opt(h, t) {
        if (t.used.quhu || !h.hand.length) return null;
        const ts = this.others(h).filter((x) => x.hp > h.hp && x.hand.length);
        return ts.length ? { targets: ts.map((x) => x.id), minT: 1, maxT: 1, hint: "跟體力比你多的角色拼點；贏了他對你指定的人造成 1 點傷害，輸了他對你造成 1 點傷害" } : null;
      },
      *run(h, cards, targets) {
        this.turn.used.quhu = true;
        const x = targets[0];
        const r = yield* this.pindian(h, x, "驅虎");
        if (!r) return;
        if (r.win) {
          const ys = this.others(x).filter((y) => this.inAttackRange(x, y));
          if (!ys.length || !x.alive) return;
          const a = yield this.ask(h.owner, "skill", A.pickTargets(`驅虎：${this.heroName(x)} 對誰造成 1 點傷害？`, ys.map((y) => y.id), { min: 1, max: 1, data: sk(h, "quhu") }));
          yield* this.damage({ source: x, target: this.heroes[a.targets[0]], n: 1 });
        } else if (x.alive && h.alive) yield* this.damage({ source: x, target: h, n: 1 });
      },
    },
  },
  jieming: {
    name: "節命",
    on: {
      // 照 xlsx：造成 1 點傷害後，令一名角色把手牌補到體力上限（最多摸 5 張）
      *"damage.deal.after"(h, ctx) {
        if (ctx.source !== h || !h.alive) return false;
        let fired = false;
        for (let i = 0; i < ctx.n; i++) {
          const ts = this.alive().filter((x) => x.hand.length < x.maxHp).map((x) => x.id);
          if (!ts.length) break;
          const a = yield this.ask(h.owner, "skill", A.pickTargets("節命：令一名角色把手牌補到體力上限？", ts, { min: 0, max: 1, def: [], data: sk(h, "jieming") }));
          if (!a.targets.length) break;
          const x = this.heroes[a.targets[0]];
          yield* this.drawCards(x, Math.min(5, x.maxHp - x.hand.length), "節命");
          fired = true;
        }
        return fired;
      },
    },
  },
  lianhuan: { name: "連環", view: [{ as: "tiesuo", when: ["play"], filter(h, c) {
    return this.suitOf(c, h) === "club";
  } }] },
  niepan: {
    name: "涅槃",
    on: {
      *"hp.dying"(h, ctx) {
        if (ctx.hero !== h || used1(h, "niepan")) return false;
        const a = yield this.ask(h.owner, "skill", A.yesNo("涅槃（限定技）：棄掉所有牌，摸三張牌，體力回到 3？", { def: true, data: sk(h, "niepan") }));
        if (!a.yes) return false;
        once(h, "niepan");
        const all = this.cardsOf(h, { judge: true });
        if (all.length) yield* this.discardFrom(h, all, "涅槃");
        h.chained = false;
        h.flipped = false;
        h.hp = Math.min(3, h.maxHp);
        logSk(this, h, "niepan", `涅槃：${this.heroName(h)} 體力回到 ${h.hp}`);
        yield* this.drawCards(h, 3, "涅槃");
        return true;
      },
    },
  },
  bazhen: { name: "八陣" }, // engine.hasBagua
  huoji: { name: "火計", view: [{ as: "sha_fire", when: ["play"], filter(h, c) {
    return this.isRed(c, h);
  } }] },
  kanpo: { name: "看破", view: [{ as: "wuxie", when: ["wuxie"], filter(h, c) {
    return this.isBlack(c, h);
  } }] },
  tianyi: {
    name: "天義",
    active: {
      opt(h, t) {
        if (t.used.tianyi || !h.hand.length) return null;
        const ts = this.others(h).filter((x) => x.hand.length);
        return ts.length ? { targets: ts.map((x) => x.id), minT: 1, maxT: 1, hint: "拼點：贏了這回合殺沒有距離限制、可以多出一張；輸了這回合不能出殺" } : null;
      },
      *run(h, cards, targets) {
        this.turn.used.tianyi = true;
        const r = yield* this.pindian(h, targets[0], "天義");
        if (!r) return;
        this.turn.tianyi = r.win ? "win" : "lose";
        logSk(this, h, "tianyi", r.win ? "天義：這回合殺沒有距離限制，可以多出一張" : "天義：這回合不能出殺");
      },
    },
    mod: {
      killLimit(h, v, ctx) {
        if (ctx.hero !== h || !this.turn || this.turn.hero !== h || !this.turn.tianyi) return v;
        return this.turn.tianyi === "win" ? v + 1 : 0;
      },
      shaNoRange(h, v, ctx) {
        return ctx.hero === h && this.turn && this.turn.hero === h && this.turn.tianyi === "win" ? true : v;
      },
    },
  },
  luanji: {
    name: "亂擊",
    view: [
      {
        as: "wanjian",
        when: ["play"],
        n: 2,
        check(cs) {
          return cs.length === 2 && this.suitOf(cs[0]) === this.suitOf(cs[1]);
        },
      },
    ],
  },
  xueyi: {
    name: "血裔",
    mod: {
      // 主公技：主將時，每有一名其他群勢力角色，手牌上限 +2
      handLimit(h, v, ctx) {
        if (ctx.hero !== h || h.role !== "main") return v;
        return v + 2 * this.others(h).filter((x) => this.kingdom(x) === "qun").length;
      },
    },
  },
  shuangxiong: {
    name: "雙雄",
    on: {
      *"phase.draw.before"(h, ctx) {
        if (ctx.hero !== h || ctx.skip) return false;
        const a = yield this.ask(h.owner, "skill", A.yesNo("雙雄：不抽牌，改為判定？（拿到判定牌，這回合同花色的手牌可以當殺）", { def: false, data: sk(h, "shuangxiong") }));
        if (!a.yes) return false;
        ctx.skip = true;
        const j = yield* this.judge(h, "雙雄");
        if (!j) return true;
        this.judgeSkill(h, "雙雄", true, `拿到判定牌，這回合${{ heart: "紅桃", diamond: "方塊", spade: "黑桃", club: "梅花" }[j.suit] || ""}的手牌可以當殺`);
        this.turn.shuangxiong = j.suit;
        yield* this.gainLoose(h, [j.card], "雙雄");
        return true;
      },
    },
    view: [
      {
        as: "sha",
        when: ["play"],
        filter(h, c) {
          return this.suitOf(c, h) === this.turn.shuangxiong;
        },
        cond(h) {
          return !!(this.turn && this.turn.hero === h && this.turn.shuangxiong);
        },
      },
    ],
  },
  duanliang: { name: "斷糧", view: [{ as: "bingliang", when: ["play"], zone: "all", filter(h, c) {
    const t = this.cardDefs[c.key].type;
    return this.isBlack(c, h) && (t === "basic" || EQUIP_TYPES.includes(t));
  } }] },

  // ================= 林 =================
  fangzhu: {
    name: "放逐",
    on: {
      *"damage.take.after"(h, ctx) {
        if (ctx.target !== h || !h.alive) return false;
        const ts = this.others(h).map((x) => x.id);
        if (!ts.length) return false;
        const a = yield this.ask(h.owner, "skill", A.pickTargets(`放逐：令一名角色翻面，並摸 ${h.maxHp - h.hp} 張牌？`, ts, { min: 0, max: 1, def: [], data: sk(h, "fangzhu") }));
        if (!a.targets.length) return false;
        const x = this.heroes[a.targets[0]];
        yield* this.flip(x, "放逐");
        if (h.maxHp - h.hp > 0) yield* this.drawCards(x, h.maxHp - h.hp, "放逐");
        return true;
      },
    },
  },
  xingshang: {
    name: "行殤",
    on: {
      *"death.cards"(h, ctx) {
        const x = ctx.hero;
        if (x === h || !h.alive) return false;
        const cs = this.cardsOf(x);
        if (!cs.length) return false;
        const a = yield this.ask(h.owner, "skill", A.yesNo(`行殤：拿走 ${this.heroName(x)} 的 ${cs.length} 張牌？`, { def: true, data: sk(h, "xingshang") }));
        if (!a.yes) return false;
        yield* this.moveToHand(x, h, cs, "行殤", true);
        const ts = this.alive().map((y) => y.id);
        const b = yield this.ask(h.owner, "skill", A.pickTargets("行殤：要令一名角色翻面嗎？", ts, { min: 0, max: 1, def: [], data: sk(h, "xingshang") }));
        if (b.targets.length) yield* this.flip(this.heroes[b.targets[0]], "行殤");
        return true;
      },
    },
  },
  songwei: {
    name: "頌威",
    // 主公技：魏勢力隊友出牌階段限一次，交給主將一張手牌，然後摸一張
    lend: {
      opt(h, y, t) {
        if (y.role !== "main" || y.owner !== h.owner || this.kingdom(h) !== "wei" || t.used.songwei || !h.hand.length) return null;
        return { label: "頌威", cards: h.hand.map((c) => c.id), minC: 1, maxC: 1, targets: [y.id], minT: 1, maxT: 1, hint: "交給主將一張手牌，然後摸一張" };
      },
      *run(h, y, cards) {
        this.turn.used.songwei = true;
        yield* this.moveToHand(h, y, cards, "頌威", true);
        yield* this.drawCards(h, 1, "頌威");
      },
    },
  },
  huoshou: { name: "禍首" }, // cards.js 南蠻入侵
  zaiqi: {
    name: "再起",
    on: {
      // 抽牌階段：受傷時改為亮出牌堆頂 X 張（X＝已損失體力），紅桃回血，其餘拿到手上
      *"phase.draw.before"(h, ctx) {
        if (ctx.hero !== h || ctx.skip || !this.injured(h)) return false;
        const x = h.maxHp - h.hp;
        const a = yield this.ask(h.owner, "skill", A.yesNo(`再起：不抽牌，改亮出牌堆頂 ${x} 張（紅桃回血，其餘拿走）？`, { def: x >= 2, data: sk(h, "zaiqi") }));
        if (!a.yes) return false;
        ctx.skip = true;
        const shown = [];
        for (let i = 0; i < x; i++) {
          const c = this.drawTop();
          if (!c) break;
          this._put(c, "process");
          shown.push(c);
        }
        this.log(`再起亮出：${shown.map((c) => this.cardText(c)).join("、")}`, { type: "wugu", cards: shown.map((c) => c.id) });
        const hearts = shown.filter((c) => c.suit === "heart");
        hearts.forEach((c) => this.toDiscard(c));
        if (hearts.length) yield* this.recover(h, hearts.length, h);
        yield* this.gainLoose(h, shown.filter((c) => c.suit !== "heart"), "再起");
        return true;
      },
    },
  },
  juxiang: { name: "巨象" }, // cards.js 南蠻入侵
  lieren: {
    name: "烈刃",
    on: {
      *"damage.deal.after"(h, ctx) {
        const x = ctx.target;
        if (ctx.source !== h || !ctx.viaSha || !x.alive || !h.hand.length || !x.hand.length || x === h) return false;
        const a = yield this.ask(h.owner, "skill", A.yesNo(`烈刃：跟 ${this.heroName(x)} 拼點？贏了拿他一張牌`, { def: true, data: sk(h, "lieren") }));
        if (!a.yes) return false;
        const r = yield* this.pindian(h, x, "烈刃");
        if (r && r.win && x.alive && this.cardsOf(x).length) {
          const c = yield* this.chooseCardOf(h, x, { prompt: "烈刃：選一張拿走" });
          if (c) yield* this.moveToHand(x, h, [c], "烈刃");
        }
        return true;
      },
    },
  },
  haoshi: {
    name: "好施",
    on: {
      *"phase.draw.before"(h, ctx) {
        if (ctx.hero !== h || ctx.skip) return false;
        const a = yield this.ask(h.owner, "skill", A.yesNo("好施：多抽兩張？（抽完手牌超過 5 張要把一半交給手牌最少的人）", { def: false, data: sk(h, "haoshi") }));
        if (!a.yes) return false;
        ctx.n += 2;
        this.turn.haoshi = true;
        return true;
      },
      *"phase.draw.after"(h, ctx) {
        if (ctx.hero !== h || !this.turn.haoshi || h.hand.length <= 5) return false;
        const others = this.others(h);
        if (!others.length) return false;
        const k = Math.floor(h.hand.length / 2);
        const min = Math.min(...others.map((x) => x.hand.length));
        const ts = others.filter((x) => x.hand.length === min).map((x) => x.id);
        const a = yield this.ask(h.owner, "skill", A.pickCards(`好施：選 ${k} 張手牌交出去`, h.hand, { min: k, max: k, data: sk(h, "haoshi") }));
        let to = ts[0];
        if (ts.length > 1) to = (yield this.ask(h.owner, "skill", A.pickTargets("好施：交給誰？（手牌最少的人）", ts, { min: 1, max: 1, data: sk(h, "haoshi") }))).targets[0];
        yield* this.moveToHand(h, this.heroes[to], a.cards.map((id) => this.cards[id]), "好施", true);
        return true;
      },
    },
  },
  dimeng: {
    name: "締盟",
    active: {
      opt(h, t) {
        if (t.used.dimeng) return null;
        const n = this.cardsOf(h).length;
        const xs = this.others(h);
        const ok = (a, b) => a !== b && Math.abs(a.hand.length - b.hand.length) <= n && a.hand.length + b.hand.length > 0;
        if (!xs.some((a) => xs.some((b) => ok(a, b)))) return null;
        return {
          targets: xs.map((x) => x.id),
          minT: 2,
          maxT: 2,
          hint: "交換兩名角色的手牌；手牌數差幾張，你要先棄幾張牌",
          check: (ts) => ok(this.heroes[ts[0]], this.heroes[ts[1]]),
        };
      },
      *run(h, cards, targets) {
        this.turn.used.dimeng = true;
        const [a, b] = targets;
        const d = Math.abs(a.hand.length - b.hand.length);
        if (d > 0) {
          const cs = this.cardsOf(h);
          if (cs.length < d) return;
          const r = yield this.ask(h.owner, "skill", A.pickCards(`締盟：棄 ${d} 張牌`, cs, { min: d, max: d, data: sk(h, "dimeng") }));
          yield* this.discardFrom(h, r.cards.map((id) => this.cards[id]), "締盟");
        }
        const ca = [...a.hand];
        const cb = [...b.hand];
        logSk(this, h, "dimeng", `締盟：${this.heroName(a)} 和 ${this.heroName(b)} 交換手牌`);
        yield* this.moveToHand(a, b, ca, "締盟", true);
        yield* this.moveToHand(b, a, cb, "締盟", true);
      },
    },
  },
  weimu: {
    name: "帷幕",
    mod: {
      // 不能成為黑色錦囊（含延時錦囊）的目標
      canTarget(h, v, ctx) {
        if (ctx.target !== h || !ctx.card) return v;
        const t = this.cardDefs[ctx.key] && this.cardDefs[ctx.key].type;
        if (t !== "trick" && t !== "delay") return v;
        return colorOf(this, ctx.card, ctx.user) === "black" ? false : v;
      },
    },
  },
  wansha: { name: "完殺" }, // combat.dying
  luanwu: {
    name: "亂武",
    active: {
      // 限定技：其他角色依次對距離最近的一名角色出殺，否則失去 1 點體力
      opt(h) {
        return used1(h, "luanwu") ? null : { targets: [], minT: 0, maxT: 0, hint: "限定技：其他角色依次對距離最近的角色出殺，不出就失去 1 點體力" };
      },
      *run(h) {
        once(h, "luanwu");
        logSk(this, h, "luanwu", `亂武：${this.heroName(h)} 發動限定技`);
        for (const x of this.fromNext(h)) {
          if (!x.alive) continue;
          const os = this.others(x);
          if (!os.length) continue;
          const d = Math.min(...os.map((y) => this.distance(x, y)));
          const near = os.filter((y) => this.distance(x, y) === d && this.canTarget(x, y, "sha"));
          const ok = near.length ? yield* this.forcedSha(x, near, "亂武") : false;
          if (!ok) yield* this.loseHp(x, 1, "亂武");
        }
      },
    },
  },
  jiuchi: { name: "酒池", view: [{ as: "jiu", when: ["play", "jiu"], filter(h, c) {
    return this.suitOf(c, h) === "spade";
  } }] },
  roulin: {
    name: "肉林",
    on: {
      *"card.target"(h, ctx) {
        const x = ctx.target;
        if (!x || ctx.dodgeNeeded >= 2) return false;
        const hit = (ctx.user === h && !this.isMale(x)) || (x === h && ctx.user && !this.isMale(ctx.user));
        if (!hit) return false;
        ctx.dodgeNeeded = 2;
        logSk(this, h, "roulin", `肉林：${this.heroName(x)} 要出兩張閃`);
        return true;
      },
    },
  },
  benghuai: {
    name: "崩壞",
    on: {
      *"phase.finish"(h, ctx) {
        if (ctx.hero !== h || !this.alive().some((x) => x.hp < h.hp)) return false;
        const a = yield this.ask(h.owner, "skill", A.pickOne("崩壞：你不是體力最少的，選一項", [{ v: "hp", label: "失去 1 點體力" }, { v: "max", label: "體力上限 -1" }], { data: sk(h, "benghuai") }));
        if (a.v === "hp") yield* this.loseHp(h, 1, "崩壞");
        else yield* this.loseMaxHp(h, 1, "崩壞");
        return true;
      },
    },
  },
  baonue: {
    name: "暴虐",
    on: {
      // 主公技：群勢力隊友造成傷害後，董卓可以判定，黑桃回 1 點體力
      *"damage.deal.after"(h, ctx) {
        const s = ctx.source;
        if (h.role !== "main" || !s || s === h || s.owner !== h.owner || this.kingdom(s) !== "qun" || !this.injured(h)) return false;
        const a = yield this.ask(h.owner, "skill", A.yesNo("暴虐：要判定嗎？（黑桃：回復 1 點體力）", { def: true, data: sk(h, "baonue") }));
        if (!a.yes) return false;
        const j = yield* this.judge(h, "暴虐");
        if (j) this.judgeSkill(h, "暴虐", j.suit === "spade", `${this.heroName(h)} 回復 1 點體力`);
        if (j && j.suit === "spade") yield* this.recover(h, 1, h);
        return true;
      },
    },
  },

  // ================= 山 =================
  qiaobian: {
    name: "巧變",
    on: {
      // 棄一張手牌跳過判定／抽牌／出牌／棄牌階段；跳過抽牌＝從最多兩人各拿一張手牌；跳過出牌＝移動場上一張牌
      *"phase.before"(h, ctx) {
        if (ctx.hero !== h || ctx.skip || !h.hand.length) return false;
        const NAME = { judge: "判定", draw: "抽牌", play: "出牌", discard: "棄牌" };
        if (ctx.phase === "judge" && !h.judge.length) return false;
        if (ctx.phase === "discard" && h.hand.length <= this.query("handLimit", h.hp, { hero: h }) + 1) return false;
        const extra = { draw: "（改從最多兩人各拿一張手牌）", play: "（改移動場上一張牌）" }[ctx.phase] || "";
        const a = yield this.ask(h.owner, "skill", A.pickCards(`巧變：棄一張手牌跳過${NAME[ctx.phase]}階段${extra}？`, h.hand, { min: 0, max: 1, def: [], data: sk(h, "qiaobian") }));
        if (!a.cards.length) return false;
        yield* this.discardFrom(h, [this.cards[a.cards[0]]], "巧變");
        ctx.skip = true;
        if (ctx.phase === "draw") {
          const ts = this.others(h).filter((x) => x.hand.length).map((x) => x.id);
          if (ts.length) {
            const b = yield this.ask(h.owner, "skill", A.pickTargets("巧變：從最多兩名角色各拿一張手牌", ts, { min: 0, max: 2, def: [], data: sk(h, "qiaobian") }));
            for (const id of b.targets) yield* this.takeRandomHand(h, this.heroes[id], "巧變");
          }
        } else if (ctx.phase === "play") yield* this.moveFieldCard(h, "巧變");
        return true;
      },
    },
  },
  tuntian: {
    name: "屯田",
    on: {
      // 回合外失去牌：判定，不是紅桃就把判定牌放到武將牌上當「田」
      *"cards.lose"(h, ctx) {
        if (ctx.hero !== h || !h.alive || (this.turn && this.turn.hero === h)) return false;
        if (!ctx.lost.some((x) => x.from.zone === "hand" || x.from.zone === "equip")) return false;
        const j = yield* this.judge(h, "屯田");
        if (j) this.judgeSkill(h, "屯田", j.suit !== "heart", "判定牌成為「田」");
        if (j && j.suit !== "heart" && (j.card.zone === "discard" || j.card.zone === "process")) {
          this._take(j.card);
          this._put(j.card, "tian", h);
          logSk(this, h, "tuntian", `屯田：${this.cardText(j.card)} 成為「田」（共 ${h.tian.length} 張）`);
        }
        return true;
      },
    },
  },
  zaoxian: {
    name: "鑿險",
    on: {
      *"phase.prepare"(h, ctx) {
        if (ctx.hero !== h || used1(h, "zaoxian") || h.tian.length < 3) return false;
        once(h, "zaoxian");
        h.awakened = true;
        this.log(`鑿險覺醒：${this.heroName(h)} 體力上限 -1，獲得【急襲】`, { type: "awaken", hero: h.id, skill: "zaoxian", timing: "awaken" });
        yield* this.loseMaxHp(h, 1, "鑿險");
        if (!h.skills.includes("jixi")) h.skills.push("jixi");
        yield* this.trigger("awaken", { hero: h, skill: "zaoxian" });
        return true;
      },
    },
  },
  jixi: { name: "急襲", view: [{ as: "shun", when: ["play"], zone: "tian" }] },
  tiaoxin: {
    name: "挑釁",
    active: {
      opt(h, t) {
        if (t.used.tiaoxin) return null;
        const ts = this.others(h).filter((x) => this.inAttackRange(x, h));
        return ts.length ? { targets: ts.map((x) => x.id), minT: 1, maxT: 1, hint: "選一名攻擊範圍內有你的角色：他要對你出殺，否則你棄他一張牌" } : null;
      },
      *run(h, cards, targets) {
        this.turn.used.tiaoxin = true;
        const x = targets[0];
        logSk(this, h, "tiaoxin", `挑釁：${this.heroName(h)} 要 ${this.heroName(x)} 對他出殺`);
        const ok = this.canTarget(x, h, "sha") ? yield* this.forcedSha(x, [h], "挑釁") : false;
        if (!ok && x.alive && h.alive && this.cardsOf(x).length) {
          const c = yield* this.chooseCardOf(h, x, { prompt: "挑釁：選一張棄置" });
          if (c) yield* this.discardFrom(x, [c], "挑釁");
        }
      },
    },
  },
  zhiji: {
    name: "志繼",
    on: {
      *"phase.prepare"(h, ctx) {
        if (ctx.hero !== h || used1(h, "zhiji") || h.hand.length) return false;
        once(h, "zhiji");
        h.awakened = true;
        this.log(`志繼覺醒：${this.heroName(h)} 體力上限 -1，獲得【觀星】`, { type: "awaken", hero: h.id, skill: "zhiji", timing: "awaken" });
        yield* this.loseMaxHp(h, 1, "志繼");
        if (!h.alive) return true;
        let v = "draw";
        if (this.injured(h)) v = (yield this.ask(h.owner, "skill", A.pickOne("志繼：選一項", [{ v: "hp", label: "回復 1 點體力" }, { v: "draw", label: "摸兩張牌" }], { data: sk(h, "zhiji") }))).v;
        if (v === "hp") yield* this.recover(h, 1, h);
        else yield* this.drawCards(h, 2, "志繼");
        if (!h.skills.includes("guanxing")) h.skills.push("guanxing");
        yield* this.trigger("awaken", { hero: h, skill: "zhiji" });
        return true;
      },
    },
  },
  zhijian: {
    name: "直諫",
    active: {
      // 照三國殺：出牌階段把手上的裝備牌放到別人空著的裝備欄，摸一張
      opt(h) {
        const cs = h.hand.filter((c) => isEquipCard(this, c) && this.others(h).some((x) => !x.equip[this.cardDefs[c.key].type]));
        return cs.length ? { cards: cs.map((c) => c.id), minC: 1, maxC: 1, targets: [], minT: 0, maxT: 0, hint: "把手上一張裝備牌放到別人空著的裝備欄，摸一張牌" } : null;
      },
      *run(h, cards) {
        const c = cards[0];
        const slot = this.cardDefs[c.key].type;
        const ts = this.others(h).filter((x) => !x.equip[slot]).map((x) => x.id);
        if (!ts.length) return;
        const a = yield this.ask(h.owner, "skill", A.pickTargets(`直諫：把 ${this.cardText(c)} 裝到誰身上？`, ts, { min: 1, max: 1, data: sk(h, "zhijian") }));
        const x = this.heroes[a.targets[0]];
        const from = this._take(c);
        c.zone = "equip";
        c.owner = x.id;
        x.equip[slot] = c;
        logSk(this, h, "zhijian", `直諫：${this.heroName(h)} 把 ${this.cardText(c)} 裝到 ${this.heroName(x)} 身上`);
        yield* this.afterLose(h, [{ card: c, from }]);
        yield* this.trigger("equip.on", { hero: x, card: c });
        yield* this.drawCards(h, 1, "直諫");
      },
    },
  },
  guzheng: {
    name: "固政",
    on: {
      *"phase.discard.after"(h, ctx) {
        const x = ctx.hero;
        if (x === h || !x.alive || !ctx.cards || !ctx.cards.length) return false;
        const cs = ctx.cards.filter((c) => c.zone === "discard");
        if (!cs.length) return false;
        const a = yield this.ask(h.owner, "skill", A.pickCards(`固政：選一張還給 ${this.heroName(x)}，其餘你拿走？（不選＝不發動）`, cs, { min: 0, max: 1, def: [], data: sk(h, "guzheng") }));
        if (!a.cards.length) return false;
        const back = this.cards[a.cards[0]];
        yield* this.gainLoose(x, [back], "固政");
        yield* this.gainLoose(h, cs.filter((c) => c !== back), "固政");
        return true;
      },
    },
  },
  jiang: {
    name: "激昂",
    on: {
      *"card.target"(h, ctx) {
        if ((ctx.user !== h && ctx.target !== h) || colorOf(this, ctx.card, ctx.user) !== "red" || ctx.jiang) return false;
        ctx.jiang = true;
        yield* this.drawCards(h, 1, "激昂");
        return true;
      },
    },
  },
  hunzi: {
    name: "魂姿",
    on: {
      *"phase.prepare"(h, ctx) {
        if (ctx.hero !== h || used1(h, "hunzi") || h.hp !== 1) return false;
        once(h, "hunzi");
        h.awakened = true;
        this.log(`魂姿覺醒：${this.heroName(h)} 體力上限 -1，獲得【英姿】【英魂】`, { type: "awaken", hero: h.id, skill: "hunzi", timing: "awaken" });
        yield* this.loseMaxHp(h, 1, "魂姿");
        for (const s of ["yingzi", "yinghun"]) if (!h.skills.includes(s)) h.skills.push(s);
        yield* this.trigger("awaken", { hero: h, skill: "hunzi" });
        return true;
      },
    },
  },
  yinghun: {
    name: "英魂",
    on: {
      // 準備階段，受傷時：令一名角色摸 X 張棄 1 張，或摸 1 張棄 X 張（X＝已損失體力）
      *"phase.prepare"(h, ctx) {
        if (ctx.hero !== h || !this.injured(h)) return false;
        const X = h.maxHp - h.hp;
        const ts = this.others(h).map((x) => x.id);
        if (!ts.length) return false;
        const a = yield this.ask(h.owner, "skill", A.pickTargets(`英魂：選一名角色（摸 ${X} 棄 1，或摸 1 棄 ${X}）`, ts, { min: 0, max: 1, def: [], data: sk(h, "yinghun") }));
        if (!a.targets.length) return false;
        const x = this.heroes[a.targets[0]];
        let draw = 1;
        let drop = 1;
        if (X > 1) {
          const b = yield this.ask(h.owner, "skill", A.pickOne(`英魂：${this.heroName(x)}`, [{ v: "a", label: `摸 ${X} 張，棄 1 張` }, { v: "b", label: `摸 1 張，棄 ${X} 張` }], { data: sk(h, "yinghun") }));
          if (b.v === "a") draw = X;
          else drop = X;
        }
        yield* this.drawCards(x, draw, "英魂");
        const cs = this.cardsOf(x);
        const k = Math.min(drop, cs.length);
        if (k > 0 && x.alive) {
          const c = yield this.ask(x.owner, "skill", A.pickCards(`英魂：${this.heroName(x)} 棄 ${k} 張牌`, cs, { min: k, max: k, data: sk(x, "yinghun") }));
          yield* this.discardFrom(x, c.cards.map((id) => this.cards[id]), "英魂");
        }
        return true;
      },
    },
  },
  zhiba: {
    name: "制霸",
    // 主公技：吳勢力隊友出牌階段限一次，可以跟主將拼點；主將沒輸就拿走兩張拼點牌
    lend: {
      opt(h, y, t) {
        if (y.role !== "main" || y.owner !== h.owner || this.kingdom(h) !== "wu" || t.used.zhiba || !h.hand.length || !y.hand.length) return null;
        return { label: "制霸", targets: [y.id], minT: 1, maxT: 1, hint: "跟主將拼點；主將沒輸就拿走兩張拼點牌" };
      },
      *run(h, y) {
        this.turn.used.zhiba = true;
        const r = yield* this.pindian(h, y, "制霸");
        if (r && !r.win && y.alive) yield* this.gainLoose(y, [r.ca, r.cb], "制霸");
      },
    },
  },
  beige: {
    name: "悲歌",
    on: {
      // 照 xlsx：受到傷害後，令一名角色判定（紅桃回 1；方塊摸 2；梅花傷害來源棄 2；黑桃傷害來源翻面）
      *"damage.take.after"(h, ctx) {
        if (ctx.target !== h) return false;
        const ts = this.alive().map((x) => x.id);
        const a = yield this.ask(h.owner, "skill", A.pickTargets("悲歌：令一名角色判定？（♥回 1 血 ♦摸 2 ♣來源棄 2 ♠來源翻面）", ts, { min: 0, max: 1, def: [], data: sk(h, "beige") }));
        if (!a.targets.length) return false;
        const x = this.heroes[a.targets[0]];
        const s = ctx.source;
        const j = yield* this.judge(x, "悲歌");
        if (!j) return true;
        const S = s ? this.heroName(s) : "", X = this.heroName(x);
        const bg = { heart: `${X} 回復 1 點體力`, diamond: `${X} 摸 2 張牌`, club: s && s.alive ? `${S} 棄 2 張牌` : null, spade: s && s.alive ? `${S} 翻面` : null }[j.suit];
        this.judgeSkill(x, "悲歌", !!bg, bg || "");
        if (j.suit === "heart") yield* this.recover(x, 1, h);
        else if (j.suit === "diamond") yield* this.drawCards(x, 2, "悲歌");
        else if (j.suit === "club" && s && s.alive) {
          const cs = this.cardsOf(s);
          const k = Math.min(2, cs.length);
          if (k) {
            const b = yield this.ask(s.owner, "skill", A.pickCards(`悲歌：${this.heroName(s)} 棄 ${k} 張牌`, cs, { min: k, max: k, data: sk(s, "beige") }));
            yield* this.discardFrom(s, b.cards.map((id) => this.cards[id]), "悲歌");
          }
        } else if (j.suit === "spade" && s && s.alive) yield* this.flip(s, "悲歌");
        return true;
      },
    },
  },
  duanchang: { name: "斷腸" }, // combat.die
  huashen: {
    name: "化身",
    on: {
      // 簡化：開局拿兩張沒上場的武將當「化身」，選其中一個技能來用；回合開始和結束可以換
      *"game.start"(h) {
        h.huashen = [];
        this.addHuashen(h, 2);
        yield* this.pickHuashen(h, true);
        return true;
      },
      *"turn.start"(h, ctx) {
        if (ctx.hero !== h) return false;
        return yield* this.pickHuashen(h, false);
      },
      *"turn.end"(h, ctx) {
        if (ctx.hero !== h) return false;
        return yield* this.pickHuashen(h, false);
      },
    },
  },
  xinsheng: {
    name: "新生",
    on: {
      *"damage.take.after"(h, ctx) {
        if (ctx.target !== h || !h.alive || !h.huashen) return false;
        const got = this.addHuashen(h, ctx.n);
        if (!got.length) return false;
        logSk(this, h, "xinsheng", `新生：${this.heroName(h)} 得到化身 ${got.map((k) => this.heroDefs[k].name).join("、")}`);
        return true;
      },
    },
  },

  // ================= 一將成名 =================
  mingce: {
    name: "明策",
    active: {
      opt(h, t) {
        const cs = this.cardsOf(h).filter((c) => this.isSha(c) || isEquipCard(this, c));
        if (t.used.mingce || !cs.length) return null;
        return { cards: cs.map((c) => c.id), minC: 1, maxC: 1, targets: this.others(h).map((x) => x.id), minT: 1, maxT: 1, hint: "交給一名角色一張殺或裝備牌；他選：視為對攻擊範圍內一人出殺，或摸一張牌" };
      },
      *run(h, cards, targets) {
        this.turn.used.mingce = true;
        const x = targets[0];
        yield* this.moveToHand(h, x, cards, "明策");
        if (!x.alive) return;
        const ys = this.others(x).filter((y) => this.inAttackRange(x, y) && this.canTarget(x, y, "sha"));
        const ch = [{ v: "draw", label: "摸一張牌" }, ...ys.map((y) => ({ v: y.id, label: `視為對 ${this.heroName(y)} 出殺` }))];
        const a = yield this.ask(x.owner, "skill", A.pickOne(`明策：${this.heroName(x)} 選一項`, ch, { data: sk(x, "mingce") }));
        if (a.v === "draw") yield* this.drawCards(x, 1, "明策");
        else yield* this.useSha(x, this.virtualCard("sha", []), [this.heroes[a.v]], { counted: false });
      },
    },
  },
  zhichi: {
    name: "智遲",
    on: {
      *"damage.take.after"(h, ctx) {
        if (ctx.target !== h || !h.alive || !this.turn || this.turn.hero === h) return false;
        this.turn.zhichi = this.turn.zhichi || [];
        if (this.turn.zhichi.includes(h.id)) return false;
        this.turn.zhichi.push(h.id);
        logSk(this, h, "zhichi", `智遲：這回合殺和普通錦囊對 ${this.heroName(h)} 無效`);
        return true;
      },
    },
    mod: {
      canTarget(h, v, ctx) {
        if (ctx.target !== h || !this.turn || !this.turn.zhichi || !this.turn.zhichi.includes(h.id)) return v;
        const t = this.cardDefs[ctx.key] && this.cardDefs[ctx.key].type;
        return ["sha", "sha_fire", "sha_thunder"].includes(ctx.key) || t === "trick" ? false : v;
      },
    },
  },
  xuanfeng: {
    name: "旋風",
    on: {
      *"equip.off"(h, ctx) {
        if (ctx.hero !== h || !h.alive) return false;
        const os = this.others(h);
        if (!os.length) return false;
        const withCards = os.filter((x) => this.cardsOf(x).length);
        const ch = [{ v: "no", label: "不發動" }, { v: "dmg", label: "對一名角色造成 1 點傷害" }];
        if (withCards.length) ch.splice(1, 0, { v: "drop", label: "棄置一名角色兩張牌" });
        const a = yield this.ask(h.owner, "skill", A.pickOne("旋風：失去了裝備，選一項", ch, { def: "no", data: sk(h, "xuanfeng") }));
        if (a.v === "no") return false;
        const pool = a.v === "drop" ? withCards : os;
        const b = yield this.ask(h.owner, "skill", A.pickTargets("旋風：選一名角色", pool.map((x) => x.id), { min: 1, max: 1, data: sk(h, "xuanfeng") }));
        const x = this.heroes[b.targets[0]];
        if (a.v === "dmg") yield* this.damage({ source: h, target: x, n: 1 });
        else
          for (let i = 0; i < 2 && x.alive && this.cardsOf(x).length; i++) {
            const c = yield* this.chooseCardOf(h, x, { prompt: "旋風：選一張棄置" });
            if (c) yield* this.discardFrom(x, [c], "旋風");
          }
        return true;
      },
    },
  },
  enyuan: {
    name: "恩怨",
    on: {
      *"hp.recover.after"(h, ctx) {
        if (ctx.hero !== h || !ctx.by || ctx.by === h || !ctx.by.alive) return false;
        logSk(this, h, "enyuan", `恩怨：${this.heroName(ctx.by)} 摸一張牌`);
        yield* this.drawCards(ctx.by, 1, "恩怨");
        return true;
      },
      *"hand.gain"(h, ctx) {
        const f = ctx.from;
        if (ctx.hero !== h || !f || f === h || !f.alive) return false;
        logSk(this, h, "enyuan", `恩怨：${this.heroName(f)} 摸一張牌`);
        yield* this.drawCards(f, 1, "恩怨");
        return true;
      },
      *"damage.take.after"(h, ctx) {
        const s = ctx.source;
        if (ctx.target !== h || !s || s === h || !s.alive) return false;
        const hearts = s.hand.filter((c) => this.suitOf(c, s) === "heart");
        let gave = false;
        if (hearts.length) {
          const a = yield this.ask(s.owner, "skill", A.pickCards(`恩怨：交給 ${this.heroName(h)} 一張紅桃手牌，否則失去 1 點體力`, hearts, { min: 0, max: 1, def: [], data: sk(s, "enyuan") }));
          if (a.cards.length) {
            yield* this.moveToHand(s, h, [this.cards[a.cards[0]]], "恩怨");
            gave = true;
          }
        }
        if (!gave) yield* this.loseHp(s, 1, "恩怨");
        return true;
      },
    },
  },
  xuanhuo: {
    name: "眩惑",
    active: {
      // 照 xlsx：拿一名其他角色的一張牌，再交給另一名角色（也可以留著）
      opt(h, t) {
        if (t.used.xuanhuo) return null;
        const ts = this.others(h).filter((x) => this.cardsOf(x).length);
        return ts.length ? { targets: ts.map((x) => x.id), minT: 1, maxT: 1, hint: "拿這名角色一張牌，再交給另一名角色（可以留給自己）" } : null;
      },
      *run(h, cards, targets) {
        this.turn.used.xuanhuo = true;
        const x = targets[0];
        const c = yield* this.chooseCardOf(h, x, { prompt: "眩惑：選一張拿走" });
        if (!c) return;
        yield* this.moveToHand(x, h, [c], "眩惑");
        const ts = this.alive().filter((y) => y !== x).map((y) => y.id);
        const a = yield this.ask(h.owner, "skill", A.pickTargets(`眩惑：把這張牌交給誰？（選自己＝留著）`, ts, { min: 1, max: 1, def: [h.id], data: sk(h, "xuanhuo") }));
        const y = this.heroes[a.targets[0]];
        if (y !== h && c.owner === h.id && c.zone === "hand") yield* this.moveToHand(h, y, [c], "眩惑");
      },
    },
  },
  jueqing: { name: "絕情" }, // combat.damage
  shangshi: {
    name: "傷逝",
    on: {
      *"hand.lose"(h, ctx) {
        return ctx.hero === h ? yield* this.shangshiFill(h) : false;
      },
      *"damage.take.after"(h, ctx) {
        return ctx.target === h ? yield* this.shangshiFill(h) : false;
      },
      *"hp.lose.after"(h, ctx) {
        return ctx.hero === h ? yield* this.shangshiFill(h) : false;
      },
    },
  },
  // ================= 12-20 新增：甄姬、龐德（群）、星彩、關銀屏（舊 SP） =================
  qingguo: { name: "傾國", view: [{ as: "shan", when: ["shan"], filter(h, c) {
    return this.isBlack(c, h);
  } }] },
  luoshen: {
    name: "洛神",
    on: {
      // 準備階段判定：黑色拿到判定牌、可以再判定；紅色停止
      *"phase.prepare"(h, ctx) {
        if (ctx.hero !== h) return false;
        const a = yield this.ask(h.owner, "skill", A.yesNo("洛神：要判定嗎？黑色就拿到判定牌、可以再判定，直到出現紅色", { def: true, data: sk(h, "luoshen") }));
        if (!a.yes) return false;
        for (let i = 0; i < 60 && h.alive; i++) {
          const j = yield* this.judge(h, "洛神");
          if (!j) break;
          const black = j.suit === "spade" || j.suit === "club";
          this.judgeSkill(h, "洛神", black, "拿到判定牌");
          if (!black) break;
          yield* this.gainLoose(h, [j.card], "洛神");
          const b = yield this.ask(h.owner, "skill", A.yesNo("洛神：再判定一次？", { def: true, data: sk(h, "luoshen") }));
          if (!b.yes) break;
        }
        return true;
      },
    },
  },
  mashu: {
    name: "馬術",
    mod: {
      // 鎖定技：算和別人的距離 -1（engine.distance 最後再取最少 1）
      distance(h, v, ctx) {
        return ctx.from === h ? v - 1 : v;
      },
    },
  },
  mengjin: {
    name: "猛進",
    on: {
      *"card.dodged"(h, ctx) {
        const x = ctx.target;
        if (ctx.user !== h || !x || !x.alive || !h.alive || !this.cardsOf(x).length) return false;
        const a = yield this.ask(h.owner, "skill", A.yesNo(`猛進：要棄置 ${this.heroName(x)} 的一張牌嗎？`, { def: true, data: sk(h, "mengjin") }));
        if (!a.yes) return false;
        const c = yield* this.chooseCardOf(h, x, { prompt: "猛進：選一張棄置" });
        if (c) {
          logSk(this, h, "mengjin", `猛進：${this.heroName(h)} 棄置 ${this.heroName(x)} 的一張牌`);
          yield* this.discardFrom(x, [c], "猛進");
        }
        return true;
      },
    },
  },
  shenxian: {
    name: "甚賢",
    on: {
      // 自己回合外，其他角色因棄置失去基本牌後摸一張；每名其他角色的回合限一次
      *"cards.discard"(h, ctx) {
        const t = this.turn;
        if (!t || t.hero === h || ctx.hero === h || !h.alive) return false;
        if (!ctx.cards.some((c) => this.cardDefs[c.key] && this.cardDefs[c.key].type === "basic")) return false;
        const k = "shenxian:" + h.id;
        if (t.used[k]) return false;
        const a = yield this.ask(h.owner, "skill", A.yesNo(`甚賢：${this.heroName(ctx.hero)} 棄置了基本牌，要摸一張牌嗎？`, { def: true, data: sk(h, "shenxian") }));
        if (!a.yes) return false;
        t.used[k] = true;
        yield* this.drawCards(h, 1, "甚賢");
        return true;
      },
    },
  },
  qiangwu: {
    name: "槍舞",
    active: {
      opt(h, t) {
        return t.used.qiangwu ? null : { targets: [], minT: 0, maxT: 0, hint: "判定：這回合點數比判定小的殺沒有距離限制，比判定大的殺不算次數" };
      },
      *run(h) {
        this.turn.used.qiangwu = true;
        const j = yield* this.judge(h, "槍舞");
        if (!j) return;
        this.turn.qiangwu = j.rank;
        logSk(this, h, "qiangwu", `槍舞：判定點數 ${j.rank}，這回合點數小於 ${j.rank} 的殺沒有距離限制、大於 ${j.rank} 的殺不算次數`);
      },
    },
  },
  xueji: {
    name: "血祭",
    active: {
      // 舊版 SP：棄一張紅色牌，對攻擊範圍內至多 X 名其他角色各 1 點傷害（X＝已損失體力），然後他們各摸一張
      opt(h, t) {
        const X = h.maxHp - h.hp;
        if (t.used.xueji || X < 1) return null;
        const reds = this.cardsOf(h).filter((c) => this.isRed(c, h));
        const ts = this.others(h).filter((x) => this.inAttackRange(h, x));
        if (!reds.length || !ts.length) return null;
        return { cards: reds.map((c) => c.id), minC: 1, maxC: 1, targets: ts.map((x) => x.id), minT: 1, maxT: X, hint: `棄一張紅色牌，對攻擊範圍內至多 ${X} 名角色各造成 1 點傷害，之後他們各摸一張牌` };
      },
      *run(h, cards, targets) {
        this.turn.used.xueji = true;
        logSk(this, h, "xueji", `血祭：${this.heroName(h)} 對 ${targets.map((x) => this.heroName(x)).join("、")} 各造成 1 點傷害`);
        yield* this.discardFrom(h, cards, "血祭");
        for (const x of targets) if (x.alive && h.alive) yield* this.damage({ source: h, target: x, n: 1 });
        for (const x of targets) if (x.alive) yield* this.drawCards(x, 1, "血祭");
      },
    },
  },
  huxiao: {
    name: "虎嘯",
    on: {
      // 出牌階段殺被閃抵消：這個階段可以多出一張殺
      *"card.dodged"(h, ctx) {
        const t = this.turn;
        if (ctx.user !== h || !t || t.hero !== h || t.phase !== "play") return false;
        t.huxiao = (t.huxiao || 0) + 1;
        logSk(this, h, "huxiao", `虎嘯：${this.heroName(h)} 這個階段可以多出一張殺`);
        return true;
      },
    },
    mod: {
      killLimit(h, v, ctx) {
        const t = this.turn;
        return ctx.hero === h && t && t.hero === h && t.phase === "play" && t.huxiao ? v + t.huxiao : v;
      },
    },
  },
  wuji: {
    name: "武繼",
    on: {
      // 覺醒技：結束階段，這回合造成 3 點以上傷害 → 體力上限 +1、回復 1、失去虎嘯
      *"phase.finish"(h, ctx) {
        const t = this.turn;
        if (ctx.hero !== h || used1(h, "wuji") || !t || ((t.dealt && t.dealt[h.id]) || 0) < 3) return false;
        once(h, "wuji");
        h.awakened = true;
        this.log(`武繼覺醒：${this.heroName(h)} 體力上限 +1、回復 1 點體力，失去【虎嘯】`, { type: "awaken", hero: h.id, skill: "wuji", timing: "awaken" });
        h.maxHp += 1;
        this.log(`${this.heroName(h)} 體力上限 +1，體力 ${h.hp}/${h.maxHp}`, { type: "maxHp", hero: h.id, n: 1 });
        yield* this.recover(h, 1, h);
        h.skills = h.skills.filter((s) => s !== "huxiao");
        yield* this.trigger("awaken", { hero: h, skill: "wuji" });
        return true;
      },
    },
  },
  // ================= 12-20 第二批（舊戰績出場 7 次以上） =================
  // 孫堅：英魂（上面）；SP 孫尚香：結姻、梟姬（skills.js）
  ganlu: {
    name: "甘露",
    active: {
      // 出牌階段限一次：兩名角色交換裝備區的全部裝備，裝備數相差不能超過你已損失的體力
      opt(h, t) {
        if (t.used.ganlu) return null;
        const X = h.maxHp - h.hp;
        const n = (x) => this.cardsOf(x, { hand: false, equip: true }).length;
        const all = this.alive();
        if (!all.some((a) => all.some((b) => a !== b && (n(a) || n(b)) && Math.abs(n(a) - n(b)) <= X))) return null;
        return {
          targets: all.map((x) => x.id),
          minT: 2,
          maxT: 2,
          hint: `選兩名角色交換裝備區的全部裝備（裝備數相差最多 ${X}）`,
          check: (ts) => {
            const a = this.heroes[ts[0]];
            const b = this.heroes[ts[1]];
            return (n(a) || n(b)) && Math.abs(n(a) - n(b)) <= X;
          },
        };
      },
      *run(h, cards, targets) {
        this.turn.used.ganlu = true;
        const [a, b] = targets;
        logSk(this, h, "ganlu", `甘露：${this.heroName(a)} 和 ${this.heroName(b)} 交換裝備`);
        yield* this.swapEquips(a, b);
      },
    },
  },
  buyi: {
    name: "補益",
    on: {
      // 有角色瀕死：展示他一張手牌（隨機），不是基本牌就棄掉，他回復 1 點體力
      *"hp.dying"(h, ctx) {
        const x = ctx.hero;
        if (!x || !x.hand.length || !h.alive) return false;
        const a = yield this.ask(h.owner, "skill", A.yesNo(`補益：展示 ${this.heroName(x)} 一張手牌（隨機），不是基本牌就棄掉、他回復 1 點體力？`, { def: true, data: sk(h, "buyi") }));
        if (!a.yes) return false;
        const c = x.hand[Math.floor(this.rng() * x.hand.length)];
        const basic = this.cardDefs[c.key].type === "basic";
        logSk(this, h, "buyi", `補益：展示 ${this.heroName(x)} 的 ${this.cardText(c)}${basic ? "，是基本牌，沒有效果" : ""}`);
        if (basic) return true;
        yield* this.discardFrom(x, [c], "補益");
        if (x.alive) yield* this.recover(x, 1, h);
        return true;
      },
    },
  },
  fuhun: {
    name: "父魂",
    on: {
      // 抽牌階段改成翻開牌堆頂兩張拿走；顏色不同這回合獲得武聖、咆哮
      *"phase.draw.before"(h, ctx) {
        if (ctx.hero !== h || ctx.skip) return false;
        const a = yield this.ask(h.owner, "skill", A.yesNo("父魂：不抽牌，改翻開牌堆頂兩張拿走？顏色不同這回合獲得武聖、咆哮", { def: true, data: sk(h, "fuhun") }));
        if (!a.yes) return false;
        ctx.skip = true;
        const got = [];
        for (let i = 0; i < 2; i++) {
          const c = this.drawTop();
          if (!c) break;
          this._put(c, "hand", h);
          got.push(c);
        }
        if (!got.length) return true;
        this.log(`父魂：${this.heroName(h)} 翻開並拿到 ${got.map((c) => this.cardText(c)).join("、")}`, { type: "gain", hero: h.id, cards: got.map((c) => c.id) });
        yield* this.trigger("hand.gain", { hero: h, cards: got });
        if (got.length === 2 && this.isRed(got[0], h) !== this.isRed(got[1], h)) {
          const add = ["wusheng", "paoxiao"].filter((s) => !h.skills.includes(s));
          h.skills.push(...add);
          this.turn.fuhun = add;
          this.judgeSkill(h, "父魂", true, "這回合獲得武聖、咆哮");
        }
        return true;
      },
      *"turn.end"(h, ctx) {
        if (ctx.hero !== h || !this.turn || !this.turn.fuhun) return false;
        const rm = this.turn.fuhun;
        this.turn.fuhun = null;
        h.skills = h.skills.filter((s) => !rm.includes(s));
        return false;
      },
    },
  },
  duodao: {
    name: "奪刀",
    on: {
      // 受到殺的傷害後：棄一張牌，拿走傷害來源的武器
      *"damage.take.after"(h, ctx) {
        const s = ctx.source;
        if (ctx.target !== h || !ctx.viaSha || !s || s === h || !s.alive || !s.equip.weapon || !this.cardsOf(h).length) return false;
        const a = yield this.ask(h.owner, "skill", A.pickCards(`奪刀：棄一張牌，拿走 ${this.heroName(s)} 的 ${this.cardText(s.equip.weapon)}？`, this.cardsOf(h), { min: 0, max: 1, def: [], data: sk(h, "duodao") }));
        if (!a.cards.length) return false;
        yield* this.discardFrom(h, [this.cards[a.cards[0]]], "奪刀");
        if (s.equip.weapon) yield* this.moveToHand(s, h, [s.equip.weapon], "奪刀");
        return true;
      },
    },
  },
  anjian: {
    name: "暗箭",
    on: {
      // 鎖定技：殺造成傷害時，自己不在對方攻擊範圍內 → 傷害 +1
      *"damage.deal.before"(h, ctx) {
        const x = ctx.target;
        if (ctx.source !== h || !ctx.viaSha || !x || x === h || this.inAttackRange(x, h)) return false;
        ctx.n += 1;
        logSk(this, h, "anjian", `暗箭：${this.heroName(h)} 不在 ${this.heroName(x)} 的攻擊範圍內，傷害 +1`);
        return true;
      },
    },
  },
  zhuikong: {
    name: "惴恐",
    on: {
      // 其他角色回合開始，自己受傷：拼點。贏→他跳過出牌階段；沒贏→這回合他到你的距離算 1
      *"turn.start"(h, ctx) {
        const x = ctx.hero;
        if (x === h || !this.injured(h) || !h.hand.length || !x.hand.length) return false;
        const a = yield this.ask(h.owner, "skill", A.yesNo(`惴恐：要和 ${this.heroName(x)} 拼點嗎？贏了他跳過出牌階段`, { def: false, data: sk(h, "zhuikong") }));
        if (!a.yes) return false;
        const r = yield* this.pindian(h, x, "惴恐");
        if (!r) return true;
        if (r.win) {
          this.turn.skip.play = true;
          logSk(this, h, "zhuikong", `惴恐：${this.heroName(x)} 跳過這回合的出牌階段`);
        } else {
          this.turn.zhuikong = h.id;
          logSk(this, h, "zhuikong", `惴恐：這回合 ${this.heroName(x)} 到 ${this.heroName(h)} 的距離算 1`);
        }
        return true;
      },
    },
    mod: {
      distance(h, v, ctx) {
        const t = this.turn;
        return t && t.zhuikong === h.id && ctx.from === t.hero && ctx.to === h ? 1 : v;
      },
    },
  },
  qiuyuan: {
    name: "求援",
    on: {
      // 成為殺的目標：指定另一名角色交給你一張閃，不給的話他也成為這張殺的目標
      *"card.target"(h, ctx) {
        if (ctx.target !== h || !ctx.targets || !this.isSha(ctx.card)) return false;
        const ts = this.others(h).filter((x) => x !== ctx.user && !ctx.targets.includes(x)).map((x) => x.id);
        if (!ts.length) return false;
        const a = yield this.ask(h.owner, "skill", A.pickTargets("求援：指定一名角色交給你一張閃，不給的話他也成為這張殺的目標？", ts, { min: 0, max: 1, def: [], data: sk(h, "qiuyuan") }));
        if (!a.targets.length) return false;
        const x = this.heroes[a.targets[0]];
        const shans = x.hand.filter((c) => c.key === "shan");
        let give = [];
        if (shans.length) give = (yield this.ask(x.owner, "skill", A.pickCards(`求援：交給 ${this.heroName(h)} 一張閃？不給的話 ${this.heroName(x)} 也成為這張殺的目標`, shans, { min: 0, max: 1, def: [], data: sk(x, "qiuyuan") }))).cards;
        if (give.length) {
          yield* this.moveToHand(x, h, [this.cards[give[0]]], "求援");
        } else {
          ctx.targets.push(x);
          logSk(this, h, "qiuyuan", `求援：${this.heroName(x)} 沒有交出閃，也成為這張殺的目標`);
        }
        return true;
      },
    },
  },
  longyin: {
    name: "龍吟",
    on: {
      // 任何角色出牌階段用殺：可以棄一張牌讓這張殺不算次數；紅色的殺再摸一張
      *"card.use"(h, ctx) {
        const t = this.turn;
        if (!t || t.hero !== ctx.hero || t.phase !== "play" || !this.isSha(ctx.card) || ctx.noCount || !this.cardsOf(h).length) return false;
        const red = colorOf(this, ctx.card, ctx.hero) === "red";
        // 先把這張殺亮在牌桌上（花色點數、誰對誰），關平才知道要不要棄（12-27 使用者）
        const c = ctx.card;
        const face = this.shaFace(c, ctx.hero);
        if (!ctx.tb) ctx.tb = this.tableOpen("sha", c.as || c.key, ctx.hero, ctx.targets[0], { need: 1, face });
        const color = red ? "紅色" : colorOf(this, c, ctx.hero) === "black" ? "黑色" : "無色";
        const one = c.virtual && c.subs.length === 1 ? c.subs[0] : null;
        const what = !c.virtual ? `${face}【${this.cardName(c)}】` : one ? `${face}【${this.cardName(one)}】當【${this.cardName(c)}】` : `${c.subs.length > 1 ? `${c.subs.length} 張牌當` : ""}【${this.cardName(c)}】`;
        const who = `${this.heroName(ctx.hero)} 對 ${ctx.targets.map((x) => this.heroName(x)).join("、")}`;
        const a = yield this.ask(h.owner, "skill", A.pickCards(`龍吟：${who} 用了 ${what}（${color}），要棄一張牌讓這張殺不算次數${red ? "、你再摸一張" : ""}嗎？`, this.cardsOf(h), { min: 0, max: 1, def: [], data: sk(h, "longyin") }));
        if (!a.cards.length) return false;
        yield* this.discardFrom(h, [this.cards[a.cards[0]]], "龍吟");
        ctx.noCount = true;
        logSk(this, h, "longyin", `龍吟：${this.heroName(ctx.hero)} 這張殺不算次數`);
        if (red && h.alive) yield* this.drawCards(h, 1, "龍吟");
        return true;
      },
    },
  },
  junxing: {
    name: "峻刑",
    active: {
      // 出牌階段限一次：棄至少一張手牌指定一名其他角色，他棄一張類型都不同的手牌，否則翻面並摸 X 張
      opt(h, t) {
        if (t.used.junxing || !h.hand.length) return null;
        const ts = this.others(h);
        return ts.length ? { cards: h.hand.map((c) => c.id), minC: 1, maxC: h.hand.length, targets: ts.map((x) => x.id), minT: 1, maxT: 1, hint: "棄任意張手牌；對方要棄一張類型都不同的手牌，否則翻面並摸你棄的張數" } : null;
      },
      *run(h, cards, targets) {
        this.turn.used.junxing = true;
        const x = targets[0];
        const types = new Set(cards.map((c) => this.cardKind(c)));
        const n = cards.length;
        yield* this.discardFrom(h, cards, "峻刑");
        if (!x.alive) return;
        const ok = x.hand.filter((c) => !types.has(this.cardKind(c)));
        let drop = [];
        if (ok.length) drop = (yield this.ask(x.owner, "skill", A.pickCards(`峻刑：棄一張${[...types].map((k) => KIND_NAME[k]).join("、")}以外的手牌？不棄就翻面並摸 ${n} 張`, ok, { min: 0, max: 1, def: [], data: sk(x, "junxing") }))).cards;
        if (drop.length) return yield* this.discardFrom(x, [this.cards[drop[0]]], "峻刑");
        logSk(this, h, "junxing", `峻刑：${this.heroName(x)} 沒有棄牌，翻面並摸 ${n} 張`);
        yield* this.flip(x, "峻刑");
        yield* this.drawCards(x, n, "峻刑");
      },
    },
  },
  yuce: {
    name: "御策",
    on: {
      // 受到傷害後：展示一張手牌，傷害來源棄一張類型不同的手牌，否則你回復 1 點體力
      *"damage.take.after"(h, ctx) {
        if (ctx.target !== h || !h.alive || !h.hand.length) return false;
        const a = yield this.ask(h.owner, "skill", A.pickCards("御策：展示一張手牌？傷害來源要棄一張類型不同的手牌，否則你回復 1 點體力", h.hand, { min: 0, max: 1, def: [], data: sk(h, "yuce") }));
        if (!a.cards.length) return false;
        const c = this.cards[a.cards[0]];
        const kind = this.cardKind(c);
        logSk(this, h, "yuce", `御策：${this.heroName(h)} 展示 ${this.cardText(c)}`);
        const s = ctx.source;
        if (s && s.alive) {
          const ok = s.hand.filter((x) => this.cardKind(x) !== kind);
          if (ok.length) {
            const b = yield this.ask(s.owner, "skill", A.pickCards(`御策：棄一張${KIND_NAME[kind]}以外的手牌？不棄的話 ${this.heroName(h)} 回復 1 點體力`, ok, { min: 0, max: 1, def: [], data: sk(s, "yuce") }));
            if (b.cards.length) {
              yield* this.discardFrom(s, [this.cards[b.cards[0]]], "御策");
              return true;
            }
          }
        }
        if (this.injured(h)) yield* this.recover(h, 1, h);
        return true;
      },
    },
  },
  zhanjue: {
    name: "戰絕",
    active: {
      // 出牌階段：全部手牌當決鬥使用，之後你和因此受傷的角色各摸一張；這個階段因此摸到 2 張就失效
      opt(h, t) {
        if ((t.zhanjue || 0) >= 2 || !h.hand.length) return null;
        const v = this.virtualCard("juedou", h.hand);
        const ts = this.others(h).filter((x) => this.canTarget(h, x, "juedou", v));
        return ts.length ? { targets: ts.map((x) => x.id), minT: 1, maxT: 1, hint: "把全部手牌當【決鬥】使用，之後你和因此受傷的角色各摸一張" } : null;
      },
      *run(h, cards, targets) {
        const t = this.turn;
        const v = this.virtualCard("juedou", [...h.hand]);
        v.skill = "zhanjue";
        logSk(this, h, "zhanjue", `戰絕：${this.heroName(h)} 把全部手牌（${v.subs.length} 張）當【決鬥】使用`);
        const hurt = t.hurt || (t.hurt = []);
        const k = hurt.length;
        yield* this.playCard(h, v, targets, {});
        const ids = [...new Set(hurt.slice(k))];
        if (h.alive) {
          yield* this.drawCards(h, 1, "戰絕");
          t.zhanjue = (t.zhanjue || 0) + 1;
        }
        for (const id of ids) {
          const x = this.heroes[id];
          if (x !== h && x.alive) yield* this.drawCards(x, 1, "戰絕");
        }
      },
    },
  },
  qinwang: { name: "勤王" }, // 主公技：棄一張牌，蜀勢力隊友替你出殺、他摸一張（cards.js、combat.respondWays）
  danji: {
    name: "單騎",
    on: {
      // 覺醒技：準備階段手牌比體力多，場上有曹操 → 體力上限 -1，獲得馬術
      *"phase.prepare"(h, ctx) {
        if (ctx.hero !== h || used1(h, "danji") || h.hand.length <= h.hp) return false;
        if (!this.alive().some((x) => x.key === "caocao")) return false;
        once(h, "danji");
        h.awakened = true;
        this.log(`單騎覺醒：${this.heroName(h)} 體力上限 -1，獲得【馬術】`, { type: "awaken", hero: h.id, skill: "danji", timing: "awaken" });
        yield* this.loseMaxHp(h, 1, "單騎");
        if (!h.alive) return true;
        if (!h.skills.includes("mashu")) h.skills.push("mashu");
        yield* this.trigger("awaken", { hero: h, skill: "danji" });
        return true;
      },
    },
  },
};

module.exports = { SKILLS };
