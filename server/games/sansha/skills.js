// 技能表：武將技能、規則效果（補給、孤軍）、裝備技（eq:牌代號）
// 每個技能：{ name, on: { 時機: function*(擁有者, ctx) → true 表示有發動 }, mod: { 查詢: (擁有者, 值, ctx) → 新值 } }
// 主動技（仁德、離間、結姻、國色、放權、補給、黃天、激將、丈八）的執行在 cards.js 的 doSkill
// 時機名稱以 殺三國/時機表.md 為準
const A = require("./asks");

const SKILLS = {
  // ================= 規則效果 =================
  buji: { name: "補給" }, // 主將出牌階段限一次，把一張手牌交給副將（不公開）
  gujun: {
    name: "孤軍",
    mod: {
      // 只剩主將一人時抽牌 +1
      drawCount(h, v, ctx) {
        return ctx.hero === h && h.role === "main" && !this.teammate(h) ? v + 1 : v;
      },
    },
  },

  // ================= 魏 =================
  fankui: {
    name: "反饋",
    on: {
      *"damage.take.after"(h, ctx) {
        const s = ctx.source;
        if (ctx.target !== h || !s || s === h || !s.alive || !this.cardsOf(s).length) return false;
        const a = yield this.ask(h.owner, "skill", A.yesNo(`反饋：要拿 ${this.heroName(s)} 的一張牌嗎？`, { def: true, data: { hero: h.id, skill: "fankui" } }));
        if (!a.yes) return false;
        const c = yield* this.chooseCardOf(h, s, { prompt: "反饋：選一張拿走" });
        if (c) yield* this.moveToHand(s, h, [c], "反饋");
        return true;
      },
    },
  },
  guicai: {
    name: "鬼才",
    on: {
      *"judge.before"(h, ctx) {
        if (!h.hand.length) return false;
        const a = yield this.ask(h.owner, "skill", A.pickCards(`鬼才：${this.heroName(ctx.hero)} 的判定牌是 ${this.cardText(ctx.card)}，要打出一張手牌代替嗎？`, h.hand, { min: 0, max: 1, def: [], data: { hero: h.id, skill: "guicai" } }));
        if (!a.cards.length) return false;
        const c = this.cards[a.cards[0]];
        this.toDiscard(ctx.card);
        yield* this.useCards(h, [c]);
        ctx.card = c;
        this.log(`鬼才：${this.heroName(h)} 打出 ${this.cardText(c)} 代替判定牌`, { type: "skill", hero: h.id, skill: "guicai" });
        return true;
      },
    },
  },

  // ================= 蜀 =================
  rende: { name: "仁德" },
  jijiang: { name: "激將" },
  guanxing: {
    name: "觀星",
    on: {
      *"phase.prepare"(h, ctx) {
        if (ctx.hero !== h) return false;
        const shown = this.peekTop(5);
        if (!shown.length) return false;
        const ids = shown.map((c) => c.id);
        const a = yield this.ask(h.owner, "guanxing", {
          prompt: "觀星：看牌堆頂的 5 張牌，任意放回牌堆頂或牌堆底",
          data: { type: "guanxing", hero: h.id, cards: ids },
          def: { top: ids, bottom: [] },
          timeout: A.GUANXING_MS,
          validate: (x) => {
            const top = x && Array.isArray(x.top) ? x.top.map(String) : [];
            const bottom = x && Array.isArray(x.bottom) ? x.bottom.map(String) : [];
            const all = [...top, ...bottom];
            if (all.length !== ids.length || new Set(all).size !== ids.length || !all.every((i) => ids.includes(i))) throw require("./engine-errors").bad("五張牌都要放好");
            return { top, bottom };
          },
          bot: (rng) => {
            const s = A.pickN(ids, ids.length, rng);
            const k = Math.floor(rng() * (s.length + 1));
            return { top: s.slice(0, k), bottom: s.slice(k) };
          },
        });
        for (const c of shown) this._take(c);
        // top[0] 放最上面：陣列尾端是牌堆頂，所以倒著推
        for (const id of [...a.top].reverse()) this._put(this.cards[id], "deckTop");
        for (const id of a.bottom) this._put(this.cards[id], "deckBottom");
        this.log(`觀星：${this.heroName(h)} 把 ${a.top.length} 張放回牌堆頂、${a.bottom.length} 張放到牌堆底`, { type: "skill", hero: h.id, skill: "guanxing" });
        return true;
      },
    },
  },
  kongcheng: {
    name: "空城",
    mod: {
      // 鎖定技：沒有手牌時，不能成為殺、決鬥的目標
      canTarget(h, v, ctx) {
        if (ctx.target === h && !h.hand.length && ["sha", "sha_fire", "sha_thunder", "juedou"].includes(ctx.key)) return false;
        return v;
      },
    },
  },
  xiangle: {
    name: "享樂",
    on: {
      // 鎖定技：用殺指定劉禪的人要多棄一張基本牌，否則這張殺無效
      *"card.target"(h, ctx) {
        if (ctx.target !== h || !ctx.user || ctx.user === h) return false;
        const u = ctx.user;
        const basics = u.hand.filter((c) => this.cardDefs[c.key].type === "basic");
        let ok = false;
        if (basics.length) {
          const a = yield this.ask(u.owner, "skill", A.pickCards(`享樂：棄一張基本牌，否則這張殺對 ${this.heroName(h)} 無效`, basics, { min: 0, max: 1, def: [], data: { hero: u.id, skill: "xiangle" } }));
          if (a.cards.length) {
            yield* this.discardFrom(u, [this.cards[a.cards[0]]], "享樂");
            ok = true;
          }
        }
        if (!ok) {
          ctx.cancelled = true;
          this.log(`享樂：${this.heroName(u)} 沒有棄基本牌，殺對 ${this.heroName(h)} 無效`, { type: "skill", hero: h.id, skill: "xiangle" });
        }
        return true;
      },
    },
  },
  fangquan: {
    name: "放權",
    on: {
      // 12-16 使用者：只在出牌階段開始前問一次。發動＝棄一張牌、指定一名角色，跳過自己的出牌階段，回合結束後那人額外進行一個回合
      *"phase.before"(h, ctx) {
        if (ctx.hero !== h || ctx.skip || ctx.phase !== "play") return false;
        const cs = this.cardsOf(h);
        const ts = this.others(h).map((x) => x.id);
        if (!cs.length || !ts.length) return false;
        const a = yield this.ask(h.owner, "skill", A.cardAndTarget("放權：棄一張牌、跳過出牌階段，讓一名角色在你回合結束後額外進行一個回合？", cs, ts, { data: { hero: h.id, skill: "fangquan" } }));
        if (a.pass) return false;
        yield* this.discardFrom(h, [this.cards[a.card]], "放權");
        ctx.skip = true;
        const x = this.heroes[a.target];
        this.log(`放權：${this.heroName(h)} 跳過出牌階段，回合結束後 ${this.heroName(x)} 額外進行一個回合`, { type: "skill", hero: h.id, skill: "fangquan" });
        this.extraTurns.push(x.id);
        return true;
      },
    },
  },
  ruoyu: {
    name: "若愚",
    on: {
      // 主公技＋覺醒技：劉禪是主將，準備階段體力是全場最少（含同樣少）→ 體力上限 +1、回復 1、獲得激將
      *"phase.prepare"(h, ctx) {
        if (ctx.hero !== h || h.awakened || h.role !== "main") return false;
        if (this.alive().some((x) => x.hp < h.hp)) return false;
        h.awakened = true;
        h.maxHp += 1;
        this.log(`若愚覺醒：${this.heroName(h)} 體力上限 +1，獲得【激將】`, { type: "awaken", hero: h.id, skill: "ruoyu", timing: "awaken" });
        yield* this.recover(h, 1, h);
        if (!h.skills.includes("jijiang")) h.skills.push("jijiang");
        yield* this.trigger("awaken", { hero: h, skill: "ruoyu" });
        return true;
      },
    },
  },

  // ================= 吳 =================
  keji: {
    name: "克己",
    on: {
      *"phase.discard.before"(h, ctx) {
        if (ctx.hero !== h || this.turn.shaUsedOrPlayed) return false;
        if (h.hand.length <= Math.max(0, h.hp)) return false; // 不用棄牌就不必問
        const a = yield this.ask(h.owner, "skill", A.yesNo("克己：這回合沒出過殺，要跳過棄牌階段嗎？", { def: true, data: { hero: h.id, skill: "keji" } }));
        if (!a.yes) return false;
        ctx.skip = true;
        return true;
      },
    },
  },
  jieyin: { name: "結姻" },
  xiaoji: {
    name: "梟姬",
    on: {
      *"equip.off"(h, ctx) {
        if (ctx.hero !== h || !h.alive) return false;
        yield* this.drawCards(h, 2, "梟姬");
        return true;
      },
    },
  },
  guose: { name: "國色" },
  liuli: {
    name: "流離",
    on: {
      // 成為殺的目標時，棄一張牌把殺轉給攻擊範圍內的另一人（不能是出殺的人）
      *"card.target"(h, ctx) {
        if (ctx.target !== h || !this.isSha(ctx.card) || !ctx.user) return false;
        const cs = this.cardsOf(h);
        const ts = this.others(h)
          .filter((x) => x !== ctx.user && this.inAttackRange(h, x) && this.canTarget(ctx.user, x, "sha"))
          .map((x) => x.id);
        if (!cs.length || !ts.length) return false;
        const a = yield this.ask(h.owner, "skill", A.cardAndTarget("流離：棄一張牌，把這張殺轉給攻擊範圍內的另一人", cs, ts, { data: { hero: h.id, skill: "liuli" } }));
        if (a.pass) return false;
        yield* this.discardFrom(h, [this.cards[a.card]], "流離");
        ctx.target = this.heroes[a.target];
        this.log(`流離：殺轉給 ${this.heroName(ctx.target)}`, { type: "skill", hero: h.id, skill: "liuli" });
        return true;
      },
    },
  },
  tianxiang: {
    name: "天香",
    on: {
      // 受到傷害前，棄一張紅桃手牌把傷害轉給別人；那人再摸「已損失體力」張牌
      *"damage.take.before"(h, ctx) {
        if (ctx.target !== h || ctx.prevented) return false;
        const hearts = h.hand.filter((c) => this.suitOf(c, h) === "heart");
        const ts = this.others(h).map((x) => x.id);
        if (!hearts.length || !ts.length) return false;
        const a = yield this.ask(h.owner, "skill", A.cardAndTarget(`天香：棄一張紅桃手牌，把這 ${ctx.n} 點傷害轉給別人`, hearts, ts, { data: { hero: h.id, skill: "tianxiang" } }));
        if (a.pass) return false;
        yield* this.discardFrom(h, [this.cards[a.card]], "天香");
        ctx.prevented = true;
        const x = this.heroes[a.target];
        this.log(`天香：傷害轉給 ${this.heroName(x)}`, { type: "skill", hero: h.id, skill: "tianxiang" });
        yield* this.damage({ source: ctx.source, target: x, n: ctx.n, element: ctx.element, card: ctx.card, viaSha: false, conducted: !!ctx.conducted }); // 12-19：轉出去的屬性傷害照樣鐵索傳導（原本是傳導來的就不再傳）
        if (x.alive && x.maxHp - x.hp > 0) yield* this.drawCards(x, x.maxHp - x.hp, "天香");
        return true;
      },
    },
  },
  hongyan: { name: "紅顏" }, // 黑桃視為紅桃：寫在 engine.suitOf
  buqu: { name: "不屈" }, // 寫在 combat.dying

  // ================= 群 =================
  lijian: { name: "離間" },
  biyue: {
    name: "閉月",
    on: {
      *"phase.finish"(h, ctx) {
        if (ctx.hero !== h) return false;
        yield* this.drawCards(h, 1, "閉月");
        return true;
      },
    },
  },
  leiji: {
    name: "雷擊",
    on: {
      // 打出閃之後，可以令一名角色判定；黑桃 → 2 點雷電傷害
      *"card.respond.after"(h, ctx) {
        if (ctx.hero !== h || ctx.need !== "shan") return false;
        const ts = this.others(h).map((x) => x.id);
        if (!ts.length) return false;
        const a = yield this.ask(h.owner, "skill", A.pickTargets("雷擊：要令一名角色判定嗎？（黑桃：受到 2 點雷電傷害）", ts, { min: 0, max: 1, def: [], data: { hero: h.id, skill: "leiji" } }));
        if (!a.targets.length) return false;
        const x = this.heroes[a.targets[0]];
        this.log(`雷擊：${this.heroName(h)} 令 ${this.heroName(x)} 判定`, { type: "skill", hero: h.id, skill: "leiji" });
        const j = yield* this.judge(x, "雷擊");
        if (j) this.judgeSkill(x, "雷擊", j.suit === "spade", `${this.heroName(x)} 受到 2 點雷電傷害`);
        if (j && j.suit === "spade") yield* this.damage({ source: h, target: x, n: 2, element: "thunder", card: null });
        return true;
      },
    },
  },
  guidao: {
    name: "鬼道",
    on: {
      // 判定牌生效前，打出一張黑色牌代替，並拿走原本的判定牌
      *"judge.before"(h, ctx) {
        const blacks = this.cardsOf(h).filter((c) => this.isBlack(c, h));
        if (!blacks.length) return false;
        const a = yield this.ask(h.owner, "skill", A.pickCards(`鬼道：${this.heroName(ctx.hero)} 的判定牌是 ${this.cardText(ctx.card)}，要用一張黑色牌換掉嗎？`, blacks, { min: 0, max: 1, def: [], data: { hero: h.id, skill: "guidao" } }));
        if (!a.cards.length) return false;
        const c = this.cards[a.cards[0]];
        const old = ctx.card;
        yield* this.useCards(h, [c]);
        if (old.zone === "process") {
          this._take(old);
          this._put(old, "hand", h);
        }
        ctx.card = c;
        this.log(`鬼道：${this.heroName(h)} 用 ${this.cardText(c)} 換掉判定牌，拿走 ${this.cardText(old)}`, { type: "skill", hero: h.id, skill: "guidao" });
        return true;
      },
    },
  },
  huangtian: { name: "黃天" },
  // 12-11 S5 新增（暫照三國殺，公開前換）
  paoxiao: {
    name: "咆哮",
    mod: {
      killLimit(h, v, ctx) {
        return ctx.hero === h ? Infinity : v;
      },
    },
  },
  qiangxi: { name: "強襲" }, // 出牌階段限一次：失去 1 點體力或棄一張武器牌，對攻擊範圍內一名角色造成 1 點傷害（cards.js）
  zhangba: { name: "丈八蛇矛" },
  muniu: { name: "木牛流馬" }, // 出牌階段一次：手牌蓋到下面、可交給別人（cards.js） // 出牌階段把兩張手牌當殺（cards.js）

  // ================= 裝備技 =================
  "eq:yinyue": { name: "銀月槍" }, // 效果在 combat.js yinyue()
  "eq:leishen": { name: "雷神盾" }, // 效果在 combat.js（殺、傷害）和 engine.js afterLose
  "eq:lianhuan": {
    name: "連環鎧",
    mod: {
      // 鎖定技：任何角色在自己的出牌階段只能對你用一張殺（決鬥裡出的殺不算，那不是「使用」）
      canTarget(h, v, ctx) {
        if (!v || ctx.target !== h || !/^sha/.test(String(ctx.key || ""))) return v;
        const t = this.turn;
        if (!t || t.hero !== ctx.user || t.phase !== "play") return v;
        return t.shaAt && t.shaAt[h.id] ? false : v;
      },
    },
  },
  "eq:yuxi": {
    name: "傳國玉璽",
    mod: {
      // 12-14 使用者加：鎖定技，抽牌階段多抽一張（被兵糧寸斷跳過就沒有）
      drawCount(h, v, ctx) {
        return ctx.hero === h ? v + 1 : v;
      },
    },
  },
  "eq:zhuge": {
    name: "諸葛連弩",
    mod: {
      killLimit(h, v, ctx) {
        return ctx.hero === h ? Infinity : v;
      },
    },
  },
  "eq:cixiong": {
    name: "雌雄雙股劍",
    on: {
      *"card.target"(h, ctx) {
        const x = ctx.target;
        if (ctx.user !== h || !this.isSha(ctx.card) || !x || x === h || this.isMale(x) === this.isMale(h)) return false;
        const a = yield this.ask(h.owner, "skill", A.yesNo(`雌雄雙股劍：要對 ${this.heroName(x)} 發動嗎？`, { def: true, data: { hero: h.id, skill: "eq:cixiong" } }));
        if (!a.yes) return false;
        let gave = false;
        if (x.hand.length) {
          const b = yield this.ask(x.owner, "skill", A.pickCards(`雌雄雙股劍：棄一張手牌，或讓 ${this.heroName(h)} 摸一張牌`, x.hand, { min: 0, max: 1, def: [], data: { hero: x.id, skill: "eq:cixiong" } }));
          if (b.cards.length) {
            yield* this.discardFrom(x, [this.cards[b.cards[0]]], "雌雄雙股劍");
            gave = true;
          }
        }
        if (!gave) yield* this.drawCards(h, 1, "雌雄雙股劍");
        return true;
      },
    },
  },
  "eq:qinglong": {
    name: "青龍偃月刀",
    on: {
      // 殺被閃過後，可以對同一目標再用一張殺
      *"card.dodged"(h, ctx) {
        const x = ctx.target;
        if (ctx.user !== h || !h.alive || !x.alive) return false;
        // 12-22 使用者：不能追殺時，只在自己手機寫原因（不公開，會洩漏手牌）
        const no = (why) => {
          this.tip(h.owner, `青龍偃月刀：${why}，不能再殺`);
          return false;
        };
        if (!this.canTarget(h, x, "sha")) {
          const nm = this.heroName(x);
          if (this.hasSkill(x, "kongcheng") && !x.hand.length) return no(`${nm} 空城（沒有手牌）`);
          if (x.equip.armor && x.equip.armor.key === "lianhuan") return no(`${nm} 有連環鎧，這個階段只能殺一次`);
          return no(`現在不能指定 ${nm}`);
        }
        const ways = this.chaseWays(h);
        if (!ways.length) return no(`${this.heroName(h)} 沒有殺可以接`);
        const a = yield this.ask(h.owner, "skill", A.pickCards(`青龍偃月刀：要對 ${this.heroName(x)} 再出一張殺嗎？`, ways.map((w) => w.cardId), { min: 0, max: 1, def: [], data: { hero: h.id, skill: "eq:qinglong" } }));
        if (!a.cards.length) return false;
        const c = yield* this.playChase(h, ways.find((w) => w.cardId === a.cards[0]));
        if (c) yield* this.useSha(h, c, [x], { counted: false });
        return true;
      },
    },
  },
  "eq:guanshi": {
    name: "貫石斧",
    on: {
      // 殺被閃過後，可以棄兩張牌讓殺仍然命中
      *"card.dodged"(h, ctx) {
        if (ctx.user !== h || !ctx.target.alive) return false;
        const cs = this.cardsOf(h).filter((c) => c !== h.equip.weapon);
        if (cs.length < 2) return false;
        const a = yield this.ask(h.owner, "skill", A.pickCards("貫石斧：棄兩張牌讓這張殺仍然命中？", cs, { min: 0, max: 2, def: [], check: (x) => x.length === 0 || x.length === 2, data: { hero: h.id, skill: "eq:guanshi" } }));
        if (a.cards.length !== 2) return false;
        yield* this.discardFrom(h, a.cards.map((id) => this.cards[id]), "貫石斧");
        ctx.forceHit = true;
        return true;
      },
    },
  },
  "eq:qilin": {
    name: "麒麟弓",
    on: {
      // 殺造成傷害時，可以棄掉目標的一匹馬
      *"damage.deal.before"(h, ctx) {
        const x = ctx.target;
        if (ctx.source !== h || !ctx.viaSha || !x) return false;
        const horses = [x.equip.offHorse, x.equip.defHorse].filter(Boolean);
        if (!horses.length) return false;
        const a = yield this.ask(h.owner, "skill", A.pickCards(`麒麟弓：要棄掉 ${this.heroName(x)} 的一匹馬嗎？`, horses, { min: 0, max: 1, def: [], data: { hero: h.id, skill: "eq:qilin" } }));
        if (!a.cards.length) return false;
        yield* this.discardFrom(x, [this.cards[a.cards[0]]], "麒麟弓");
        return true;
      },
    },
  },
  "eq:hanbing": {
    name: "寒冰劍",
    on: {
      // 殺造成傷害時，可以改成棄置目標兩張牌（防止傷害）
      *"damage.deal.before"(h, ctx) {
        const x = ctx.target;
        if (ctx.source !== h || !ctx.viaSha || !x || ctx.prevented || !this.cardsOf(x).length) return false;
        const a = yield this.ask(h.owner, "skill", A.yesNo(`寒冰劍：要防止這次傷害，改為棄置 ${this.heroName(x)} 兩張牌嗎？`, { def: false, data: { hero: h.id, skill: "eq:hanbing" } }));
        if (!a.yes) return false;
        ctx.prevented = true;
        for (let i = 0; i < 2; i++) {
          const c = yield* this.chooseCardOf(h, x, { prompt: "寒冰劍：選一張棄置" });
          if (c) yield* this.discardFrom(x, [c], "寒冰劍");
        }
        return true;
      },
    },
  },
};

// 12-11 加的 44 位武將
Object.assign(SKILLS, require("./skills-more").SKILLS);

module.exports = { SKILLS };
