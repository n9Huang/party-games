// 出牌階段：列出現在能做的事（給手機直接顯示亮／暗）、檢查答案、執行；以及各種錦囊與主動技的效果
// 答案格式：
//   { type: "card", cardId, targets: [hid], fire?: true（朱雀羽扇）, recast?: true（鐵索重鑄）}
//   { type: "skill", skill, cards: [cardId], targets: [hid] }
//   { type: "end" }
const A = require("./asks");
const { bad } = require("./engine-errors");

const DISTANCE_CARDS = new Set(["sha", "sha_fire", "sha_thunder", "shun", "bingliang", "shengdong"]);

module.exports = {
  // ---------- 列出出牌階段的選項 ----------
  // 每個選項：{ type, cardId?, skill?, label, targets（可選的目標）, minT, maxT, cards?（要選的牌）, minC, maxC, check(ans), fireOk, recastOk }
  playOptions(h) {
    const t = this.turn;
    const opts = [];
    const others = this.others(h);
    const canSha = t.shaCount < this.killLimit(h);
    const shaTargets = () => others.filter((x) => (this.inAttackRange(h, x, true) || this.query("shaNoRange", false, { hero: h })) && this.canTarget(h, x, "sha") && this.ffShaOk(h, x)).map((x) => x.id);
    const push = (o) => {
      if (o.minT > 0 && (!o.targets || o.targets.length < o.minT) && !o.recastOk) return;
      opts.push(o);
    };
    for (const c of this.usable(h)) {
      const o = this.cardOption(h, c);
      if (o) push(o);
    }
    // ---- 轉化技：把牌當成別的牌使用（武聖、奇襲、連環…）----
    const SKS = require("./skills").SKILLS;
    for (const { skill, rule } of this.viewRules(h, "play")) {
      const n = rule.n || 1;
      const cands = this.viewCands(h, rule, "play");
      if (cands.length < n) continue;
      const o = this.cardOption(h, { id: "view", key: rule.as, virtual: true, subs: [] }, rule.as);
      if (!o) continue;
      delete o.cardId;
      delete o.recastOk;
      const chk = rule.check ? (cs) => rule.check.call(this, cs.map((id) => this.cards[id])) : null;
      push(Object.assign(o, { type: "skill", skill, as: rule.as, label: `${SKS[skill].name}：當【${this.cardDefs[rule.as].name}】`, cards: cands.map((c) => c.id), minC: n, maxC: n, cardCheck: chk }));
    }
    // ---- 主動技／規則效果／裝備技 ----
    const handIds = h.hand.map((c) => c.id);
    const allIds = this.cardsOf(h).map((c) => c.id);
    const sk = (skill, o) => push(Object.assign({ type: "skill", skill, label: require("./skills").SKILLS[skill].name }, o));
    if (this.hasSkill(h, "rende") && handIds.length) sk("rende", { cards: handIds, minC: 1, maxC: handIds.length, targets: others.map((x) => x.id), minT: 1, maxT: 1 });
    if (this.hasSkill(h, "lijian") && !t.used.lijian) {
      const males = this.alive().filter((x) => this.isMale(x));
      sk("lijian", {
        targets: males.map((x) => x.id),
        minT: 2,
        maxT: 2,
        hint: "第一個選出決鬥的人，第二個選被決鬥的人",
        check: (ts) => this.canTarget(this.heroes[ts[0]], this.heroes[ts[1]], "juedou"),
      });
      if (males.length < 2 || !males.some((a) => males.some((b) => a !== b && this.canTarget(a, b, "juedou")))) opts.pop();
    }
    if (this.hasSkill(h, "jieyin") && !t.used.jieyin && handIds.length >= 2) {
      sk("jieyin", { cards: handIds, minC: 2, maxC: 2, targets: this.alive().filter((x) => this.isMale(x) && this.injured(x)).map((x) => x.id), minT: 1, maxT: 1 });
    }
    if (this.hasSkill(h, "guose")) {
      const dia = this.cardsOf(h).filter((c) => this.suitOf(c, h) === "diamond");
      if (dia.length) sk("guose", { cards: dia.map((c) => c.id), minC: 1, maxC: 1, targets: others.filter((x) => !this.hasDelayed(x, "lebu") && this.canTarget(h, x, "lebu", this.virtualCard("lebu", [dia[0]]))).map((x) => x.id), minT: 1, maxT: 1 });
    }
    // 木牛流馬：一張手牌蓋到下面（最多 5 張），可以連牌交給寶物欄空著的角色；選自己＝留著
    if (h.equip.treasure && h.equip.treasure.key === "muniu" && !t.used.muniu && handIds.length && h.muniu.length < 5) {
      sk("muniu", {
        label: "木牛流馬",
        cards: handIds,
        minC: 1,
        maxC: 1,
        targets: [h.id, ...others.filter((x) => !x.equip.treasure).map((x) => x.id)],
        minT: 1,
        maxT: 1,
        hint: "選一張手牌蓋到木牛流馬下面；目標選自己＝留著，選別人＝連木牛一起交給他",
      });
    }
    if (this.hasSkill(h, "qiangxi") && !t.used.qiangxi) {
      const weapons = this.cardsOf(h).filter((c) => this.cardDefs[c.key] && this.cardDefs[c.key].type === "weapon");
      sk("qiangxi", { cards: weapons.map((c) => c.id), minC: 0, maxC: 1, targets: others.filter((x) => this.inAttackRange(h, x)).map((x) => x.id), minT: 1, maxT: 1, hint: "選一張武器牌棄掉；不選牌就失去 1 點體力" });
    }
    if (h.role === "main" && !t.used.buji && handIds.length) {
      const sub = this.teammate(h);
      if (sub) sk("buji", { cards: handIds, minC: 1, maxC: 1, targets: [sub.id], minT: 1, maxT: 1 });
    }
    if (this.kingdom(h) === "qun" && !t.used.huangtian) {
      const zj = this.alive().find((x) => x !== h && x.role === "main" && this.hasSkill(x, "huangtian"));
      const give = h.hand.filter((c) => c.key === "shan" || c.key === "shandian");
      if (zj && give.length) sk("huangtian", { cards: give.map((c) => c.id), minC: 1, maxC: 1, targets: [zj.id], minT: 1, maxT: 1 });
    }
    if (canSha) {
      const helper = this.jijiangHelper(h);
      const shas = helper ? helper.hand.filter((c) => this.isSha(c)) : [];
      if (shas.length) sk("jijiang", { cards: shas.map((c) => c.id), minC: 1, maxC: 1, targets: shaTargets(), minT: 1, maxT: 1 });
      const qh = this.qinwangHelper(h);
      const qs = qh ? qh.hand.filter((c) => this.isSha(c)) : [];
      if (qs.length) sk("qinwang", { cards: qs.map((c) => c.id), minC: 1, maxC: 1, targets: shaTargets(), minT: 1, maxT: 1, hint: "選隊友的一張殺；你要先棄一張牌，隊友摸一張" });
      if (h.equip.weapon && h.equip.weapon.key === "zhangba" && handIds.length >= 2) sk("zhangba", { cards: handIds, minC: 2, maxC: 2, targets: shaTargets(), minT: 1, maxT: 1 });
    }
    // ---- 其他主動技（skills-more.js 的 active）：自己的技能；lend＝別人（主將）的主公技借給這位用（頌威、制霸）----
    for (const src of this.sourcesOf(h)) {
      const d = SKS[src];
      if (!d || !d.active) continue;
      const o = d.active.opt.call(this, h, t);
      if (o) sk(src, o);
    }
    for (const y of this.alive()) {
      if (y === h) continue;
      for (const src of this.skillsOf(y)) {
        const d = SKS[src];
        if (!d || !d.lend) continue;
        const o = d.lend.opt.call(this, h, y, t);
        if (o) sk(src, Object.assign(o, { lender: y.id }));
      }
    }
    return opts;
  },

  // 一張牌（實體或轉化）在出牌階段能怎麼用：回傳選項或 null
  cardOption(h, c, viewKey) {
    const t = this.turn;
    const others = this.others(h);
    const canSha = t.shaCount < this.killLimit(h);
    const shaTargets = () => others.filter((x) => (this.inAttackRange(h, x, true) || this.query("shaNoRange", false, { hero: h })) && this.canTarget(h, x, "sha") && this.ffShaOk(h, x, [c.id])).map((x) => x.id);
    let out = null;
    const push = (o) => {
      if (o.minT > 0 && (!o.targets || o.targets.length < o.minT) && !o.recastOk) return;
      out = o;
    };
    const opts = { pop: () => (out = null) };
    const k = viewKey || c.key;
    const def = this.cardDefs[k];
    const base = { type: "card", cardId: c.id, key: k, label: viewKey ? this.cardDefs[k].name : this.cardText(c) };
    if (this.isSha(c)) {
      // 槍舞：點數大於判定的殺不算次數、小於的沒有距離限制
      const qw = this.qiangwuOf(h, c);
      if (!canSha && qw !== "free") return null;
      if (qw === "noRange") {
        const ts = others.filter((x) => this.canTarget(h, x, "sha") && this.ffShaOk(h, x, [c.id])).map((x) => x.id);
        push(Object.assign(base, { targets: ts, minT: 1, maxT: 1, fireOk: k === "sha" && !!(h.equip.weapon && h.equip.weapon.key === "zhuque") }));
        return out;
      }
      const last = h.hand.length === 1 && h.equip.weapon && h.equip.weapon.key === "fangtian";
      push(Object.assign(base, { targets: shaTargets(), minT: 1, maxT: last ? 3 : 1, fireOk: k === "sha" && !!(h.equip.weapon && h.equip.weapon.key === "zhuque") }));
    } else if (k === "tao") {
      if (this.injured(h)) push(Object.assign(base, { targets: [h.id], minT: 1, maxT: 1 }));
    } else if (k === "jiu") {
      if (!t.jiuUsed) push(Object.assign(base, { targets: [h.id], minT: 1, maxT: 1 }));
    } else if (k === "juedou") {
      push(Object.assign(base, { targets: others.filter((x) => this.canTarget(h, x, "juedou")).map((x) => x.id), minT: 1, maxT: 1 }));
    } else if (k === "chai") {
      push(Object.assign(base, { targets: others.filter((x) => this.canTarget(h, x, k, c) && this.cardsOf(x, { judge: true }).length).map((x) => x.id), minT: 1, maxT: 1 }));
    } else if (k === "shun") {
      push(Object.assign(base, { targets: others.filter((x) => this.trickReach(h, x) && this.canTarget(h, x, k, c) && this.cardsOf(x, { judge: true }).length).map((x) => x.id), minT: 1, maxT: 1 }));
    } else if (k === "wuzhong" || k === "nanman" || k === "wanjian" || k === "taoyuan" || k === "wugu") {
      push(Object.assign(base, { targets: [], minT: 0, maxT: 0 }));
    } else if (k === "jiedao") {
      const holders = others.filter((x) => x.equip.weapon && this.alive().some((y) => y !== x && this.inAttackRange(x, y)));
      push(
        Object.assign(base, {
          targets: this.alive().map((x) => x.id),
          minT: 2,
          maxT: 2,
          hint: "第一個選有武器的角色，第二個選他要殺的人",
          check: (ts) => {
            const a = this.heroes[ts[0]];
            const b = this.heroes[ts[1]];
            return holders.includes(a) && b !== a && this.inAttackRange(a, b);
          },
        })
      );
      if (!holders.length) opts.pop();
    } else if (k === "huogong") {
      push(Object.assign(base, { targets: this.alive().filter((x) => (x === h ? h.hand.length > 1 : x.hand.length > 0)).map((x) => x.id), minT: 1, maxT: 1 }));
    } else if (k === "tiesuo") {
      push(Object.assign(base, { targets: this.alive().map((x) => x.id), minT: 1, maxT: 2, recastOk: true }));
    } else if (k === "lebu") {
      push(Object.assign(base, { targets: others.filter((x) => !this.hasDelayed(x, "lebu") && this.canTarget(h, x, k, c)).map((x) => x.id), minT: 1, maxT: 1 }));
    } else if (k === "bingliang") {
      push(Object.assign(base, { targets: others.filter((x) => this.trickReach(h, x) && this.canTarget(h, x, k, c) && !this.hasDelayed(x, "bingliang")).map((x) => x.id), minT: 1, maxT: 1 }));
    } else if (k === "shandian") {
      if (!this.hasDelayed(h, "shandian")) push(Object.assign(base, { targets: [h.id], minT: 1, maxT: 1 }));
    } else if (k === "shuiyan") {
      push(Object.assign(base, { targets: others.filter((x) => this.canTarget(h, x, k, c) && this.cardsOf(x, { hand: false, equip: true }).length).map((x) => x.id), minT: 1, maxT: 1 }));
    } else if (k === "caomu") {
      push(Object.assign(base, { targets: others.filter((x) => !this.hasDelayed(x, "caomu") && this.canTarget(h, x, k, c)).map((x) => x.id), minT: 1, maxT: 1 }));
    } else if (k === "shengdong") {
      // 使用者 12-14：場上不到三個人不能用；還要有另一張手牌可以給
      const own = c.virtual ? (c.subs || []).map((x) => x.id) : [c.id];
      if (this.alive().length >= 3 && h.hand.some((x) => !own.includes(x.id))) {
        push(Object.assign(base, { targets: others.filter((x) => this.trickReach(h, x) && this.canTarget(h, x, k, c)).map((x) => x.id), minT: 1, maxT: 1 }));
      }
    } else if (k === "zengbing") {
      push(Object.assign(base, { targets: this.alive().filter((x) => x === h || this.canTarget(h, x, k, c)).map((x) => x.id), minT: 1, maxT: 1 }));
    } else if (def && ["weapon", "armor", "offHorse", "defHorse", "treasure"].includes(def.type)) {
      push(Object.assign(base, { targets: [h.id], minT: 1, maxT: 1 }));
    }
    // 閃、無懈可擊不能主動使用
    return out;
  },
  // 槍舞：這張殺跟本回合判定點數比 → "free"（不算次數）／"noRange"（沒有距離限制）／null
  qiangwuOf(h, c) {
    const t = this.turn;
    if (!t || t.hero !== h || !t.qiangwu || !this.hasSkill(h, "qiangwu")) return null;
    const subs = c.virtual ? c.subs || [] : [c];
    if (subs.length !== 1) return null;
    const r = subs[0].rank;
    return r > t.qiangwu ? "free" : r < t.qiangwu ? "noRange" : null;
  },
  // 給畫面的公開資料（拿掉函式）
  publicOption(o) {
    const out = {};
    for (const k of Object.keys(o)) if (typeof o[k] !== "function") out[k] = o[k];
    return out;
  },

  askPlay(h) {
    const opts = this.playOptions(h);
    const find = (a) => opts.find((o) => (a.type === "card" ? o.type === "card" && o.cardId === String(a.cardId) : o.type === "skill" && o.skill === a.skill));
    return this.ask(h.owner, "play", {
      prompt: `${this.heroName(h)} 的出牌階段`,
      data: { type: "play", hero: h.id, options: opts.map((o) => this.publicOption(o)), shaLeft: Math.max(0, this.killLimit(h) - this.turn.shaCount), range: this.attackRange(h) },
      def: { type: "end" },
      timeout: A.PLAY_MS,
      phaseKey: this.turn.playKey,
      validate: (a) => {
        if (!a || a.type === "end") return { type: "end" };
        const o = find(a);
        if (!o) throw bad("現在不能這樣出牌");
        const ts = Array.isArray(a.targets) ? a.targets.map(String) : [];
        const cs = Array.isArray(a.cards) ? a.cards.map(String) : [];
        if (o.recastOk && a.recast) return { type: "card", cardId: o.cardId, targets: [], recast: true };
        if (new Set(ts).size !== ts.length || ts.length < o.minT || ts.length > o.maxT || !ts.every((x) => o.targets.includes(x))) throw bad("目標不合法");
        if (o.cards) {
          if (new Set(cs).size !== cs.length || cs.length < o.minC || cs.length > o.maxC || !cs.every((x) => o.cards.includes(x))) throw bad("選的牌不合法");
        }
        if (o.check && !o.check(ts)) throw bad("目標不合規則");
        if (o.cardCheck && !o.cardCheck(cs)) throw bad("這幾張牌不能這樣用");
        const out = { type: o.type, targets: ts };
        if (o.type === "card") out.cardId = o.cardId;
        else {
          out.skill = o.skill;
          out.cards = cs;
          if (o.as) out.as = o.as;
          if (o.lender) out.lender = o.lender;
        }
        if (a.fire && o.fireOk) out.fire = true;
        return out;
      },
      bot: (rng) => {
        if (!opts.length || rng() < 0.2) return { type: "end" };
        for (let tries = 0; tries < 10; tries++) {
          const o = opts[Math.floor(rng() * opts.length)];
          if (o.recastOk && rng() < 0.3) return { type: "card", cardId: o.cardId, recast: true };
          let ts = null;
          for (let k = 0; k < 20; k++) {
            const n = o.minT + Math.floor(rng() * (Math.min(o.maxT, o.targets.length) - o.minT + 1));
            const cand = A.pickN(o.targets, n, rng);
            if (!o.check || o.check(cand)) {
              ts = cand;
              break;
            }
          }
          if (!ts) continue;
          const a = { type: o.type, targets: ts };
          if (o.type === "card") a.cardId = o.cardId;
          else {
            a.skill = o.skill;
            const cs = o.cards || [];
            const n = o.cards ? o.minC + Math.floor(rng() * (Math.min(o.maxC, cs.length) - o.minC + 1)) : 0;
            a.cards = A.pickN(cs, o.cards ? Math.max(o.minC, Math.min(n, 3)) : 0, rng);
            if (o.cardCheck && !o.cardCheck(a.cards)) continue;
          }
          if (o.fireOk && rng() < 0.5) a.fire = true;
          return a;
        }
        return { type: "end" };
      },
    });
  },

  // ---------- 執行出牌階段的選擇 ----------
  *doPlay(h, ans) {
    const T = (ids) => ids.map((id) => this.heroes[id]);
    if (ans.type === "skill" && ans.as) {
      // 轉化技：實體牌當成 as 使用
      const subs = ans.cards.map((id) => this.cards[id]);
      const v = this.virtualCard(ans.as, subs);
      v.skill = ans.skill;
      this.log(`${require("./skills").SKILLS[ans.skill].name}：${this.heroName(h)} 把 ${subs.map((x) => this.cardText(x)).join("、")} 當【${this.cardDefs[ans.as].name}】使用`, { type: "skill", hero: h.id, skill: ans.skill });
      yield* this.trigger("skill.view", { hero: h, skill: ans.skill, card: v, subs });
      return yield* this.playCard(h, v, T(ans.targets), ans);
    }
    if (ans.type === "skill") {
      this.lastLender = ans.lender || null;
      return yield* this.doSkill(h, ans.skill, ans.cards.map((id) => this.cards[id]), T(ans.targets));
    }
    const c = this.cards[ans.cardId];
    const k = c.key;
    const targets = T(ans.targets);
    if (ans.recast) {
      yield* this.useCards(h, [c]);
      this.log(`${this.heroName(h)} 重鑄 ${this.cardText(c)}`, { type: "use", hero: h.id, key: k });
      this.finishCard(c);
      yield* this.drawCards(h, 1, "重鑄");
      return;
    }
    return yield* this.playCard(h, c, targets, ans);
  },
  // 使用一張牌（實體或轉化的虛擬牌）
  *playCard(h, c, targets, ans) {
    const k = c.key;
    // 殺自己人：要再棄一張基本牌，這張殺才成立（使用者的家規 12-14）
    if (this.isSha(c)) {
      const mates = targets.filter((x) => x !== h && x.owner === h.owner);
      if (mates.length) {
        const used = c.virtual ? c.subs.map((x) => x.id) : [c.id];
        const basics = this.ffBasics(h, used);
        if (!basics.length) {
          for (const x of mates) this.log(`沒有基本牌可棄，【殺】不能對自己人 ${this.heroName(x)} 使用`, { type: "info", hero: x.id });
          targets = targets.filter((x) => !mates.includes(x));
          if (!targets.length) {
            for (const x of c.virtual ? c.subs : [c]) if (x.zone !== "hand" && x.zone !== "discard") this.toDiscard(x);
            return;
          }
        } else {
          // 12-18 使用者：可以取消（防按錯）；取消或逾時＝這張殺不出，牌留在手上
          const a = yield this.ask(h.owner, "ffBasic", A.pickCards(`殺自己人（${mates.map((x) => this.heroName(x)).join("、")}）：再棄一張基本牌，這張殺才成立`, basics, { min: 0, max: 1, def: [], data: { hero: h.id, ff: mates.map((x) => x.id) } }));
          if (!a.cards.length) {
            this.log(`${this.heroName(h)} 取消殺自己人`, { type: "info", hero: h.id });
            return;
          }
          yield* this.discardFrom(h, a.cards.map((id) => this.cards[id]), "殺自己人");
        }
      }
    }
    if (DISTANCE_CARDS.has(k)) this.doAdvance(h);
    yield* this.useCards(h, c.virtual ? c.subs : [c]);
    // 帷幕、智遲…：結算前再檢查一次目標（轉化牌的顏色這時才知道）
    if (targets.length && !targets.includes(h)) {
      // 借刀殺人：只有第一個（拿武器的人）是目標
      const ok = k === "jiedao" ? (this.canTarget(h, targets[0], k, c) ? targets : []) : targets.filter((x) => this.canTarget(h, x, k, c));
      for (const x of targets) if (!ok.includes(x)) this.log(`【${this.cardDefs[k].name}】對 ${this.heroName(x)} 無效`, { type: "info", hero: x.id });
      if (!ok.length) {
        this.finishCard(c);
        return;
      }
      targets = ok;
    }
    const uc = yield* this.trigger("card.use", { hero: h, card: c, key: k, targets });
    if (uc.tb) this.tableDrop(uc.tb);
    const def = this.cardDefs[k];
    if (this.isSha(c)) return yield* this.useSha(h, c, targets, { counted: this.qiangwuOf(h, c) !== "free" && !uc.noCount, fire: !!ans.fire, shown: uc.tb });
    if (["weapon", "armor", "offHorse", "defHorse", "treasure"].includes(def.type)) return yield* this.equipCard(h, c);
    this.log(`${this.heroName(h)} 使用 ${this.cardText(c)}${targets.length && targets[0] !== h ? ` → ${targets.map((x) => this.heroName(x)).join("、")}` : ""}`, { type: "use", hero: h.id, key: k, targets: targets.map((x) => x.id) });
    if (k === "tao") {
      yield* this.recover(h, 1, h);
    } else if (k === "jiu") {
      this.turn.jiu += 1;
      this.turn.jiuUsed = true;
    } else if (k === "juedou") {
      const x = targets[0];
      if (!(yield* this.wuxie(k, x, h))) yield* this.duel(h, x, c);
    } else if (k === "chai" || k === "shun") {
      const x = targets[0];
      if (!(yield* this.wuxie(k, x, h)) && this.cardsOf(x, { judge: true }).length) {
        const got = yield* this.chooseCardOf(h, x, { judge: true, prompt: k === "chai" ? "過河拆橋：選一張棄置" : "順手牽羊：選一張拿走" });
        if (got) {
          if (k === "chai") yield* this.discardFrom(x, [got], "過河拆橋");
          else yield* this.moveToHand(x, h, [got], "順手牽羊");
        }
      }
    } else if (k === "wuzhong") {
      if (!(yield* this.wuxie(k, h, h))) yield* this.drawCards(h, 2, "無中生有");
    } else if (k === "nanman" || k === "wanjian") {
      yield* this.aoeTrick(h, k, c, def);
      // 巨象：別人的南蠻入侵結算完，祝融拿走
      if (k === "nanman") {
        const zr = this.alive().find((x) => x !== h && this.hasSkill(x, "juxiang"));
        if (zr) yield* this.gainLoose(zr, this.realCards(c), "巨象");
      }
    } else if (k === "taoyuan") {
      for (const x of this.fromSelf(h)) {
        if (!x.alive || !this.injured(x)) continue;
        if (!(yield* this.wuxie(k, x, h))) yield* this.recover(x, 1, h);
      }
    } else if (k === "wugu") {
      yield* this.doWugu(h);
    } else if (k === "jiedao") {
      yield* this.doJiedao(h, targets[0], targets[1]);
    } else if (k === "huogong") {
      const x = targets[0];
      if (!(yield* this.wuxie(k, x, h))) yield* this.doHuogong(h, x, c);
    } else if (k === "tiesuo") {
      for (const x of targets) {
        if (!x.alive) continue;
        if (yield* this.wuxie(k, x, h)) continue;
        x.chained = !x.chained;
        this.log(`${this.heroName(x)} ${x.chained ? "被橫置" : "重置回正常"}`, { type: "chain", hero: x.id, chained: x.chained, timing: "role.chain" });
        yield* this.trigger("role.chain", { hero: x });
      }
    } else if (k === "shuiyan") {
      const x = targets[0];
      if (!(yield* this.wuxie(k, x, h))) yield* this.doShuiyan(h, x, c);
    } else if (k === "shengdong") {
      const x = targets[0];
      if (!(yield* this.wuxie(k, x, h))) yield* this.doShengdong(h, x);
    } else if (k === "zengbing") {
      const x = targets[0];
      if (!(yield* this.wuxie(k, x, h))) yield* this.doZengbing(x);
    } else if (k === "lebu" || k === "bingliang" || k === "shandian" || k === "caomu") {
      if (c.virtual) this.placeDelayed(targets[0], c.subs[0], k);
      else this.placeDelayed(targets[0], c);
      return;
    }
    this.finishCard(c);
  },

  *doWugu(h) {
    const n = this.alive().length;
    const shown = [];
    for (let i = 0; i < n; i++) {
      const x = this.drawTop();
      if (!x) break;
      this._put(x, "process");
      shown.push(x);
    }
    this.log(`五穀豐登亮出：${shown.map((x) => this.cardText(x)).join("、")}`, { type: "wugu", cards: shown.map((x) => x.id) });
    // 12-16 使用者：五穀豐登彈窗（手機＋iPad 同一個版面）要知道亮了哪些、誰拿走哪張、拿牌順序、現在輪到誰
    const order = this.fromSelf(h).filter((x) => x.alive);
    const W = (this.wuguView = { user: h.id, cards: shown.map((x) => x.id), order: order.map((x) => x.id), taken: {}, blocked: [], cur: null, noWx: [] });
    for (const x of order) {
      const left = shown.filter((s) => s.zone === "process");
      if (!left.length) break;
      if (!x.alive) continue;
      W.cur = x.id;
      if (yield* this.wuguWuxie(x, W)) {
        W.blocked.push(x.id);
        continue;
      }
      const ans = yield this.ask(x.owner, "chooseCard", A.pickCards(`五穀豐登：${this.heroName(x)} 選一張`, left, { min: 1, max: 1, def: [left[0].id], data: { hero: x.id, wugu: true } }));
      const got = this.cards[ans.cards[0]];
      this._take(got);
      this._put(got, "hand", x);
      W.taken[got.id] = x.id;
      this.log(`${this.heroName(x)} 拿了 ${this.cardText(got)}`, { type: "gain", hero: x.id, cards: [got.id] });
      yield* this.trigger("hand.gain", { hero: x, cards: [got] });
    }
    W.cur = null;
    if (this.beatMs) yield this.beat(1500); // 彈窗留一下讓大家看到最後一張被誰拿
    this.wuguView = null;
    shown.filter((s) => s.zone === "process").forEach((s) => this.toDiscard(s));
  },

  // 五穀豐登的無懈（12-18 使用者）：只問拿牌那位的對手；被擋下才問拿牌那方要不要反無懈，一來一往
  // 按「這次五穀都不無懈」的一方，這張五穀後面都不再問（W.noWx）
  *wuguWuxie(x, W) {
    const X = this.heroName(x);
    const enemy = this.pids.find((p) => p !== x.owner);
    let cancelled = false;
    let last = null;
    const tb = this.tableOpen("wuxie", "wugu", null, x, { wugu: true });
    for (let round = 0; round < 50; round++) {
      const ask = cancelled ? x.owner : enemy;
      if (!ask || W.noWx.includes(ask)) break;
      const prompt = !cancelled
        ? round === 0
          ? `五穀豐登輪到 ${X} 拿牌，要出【無懈可擊】讓他拿不到嗎？`
          : `${this.heroName(last)}的無懈可擊被抵銷了，你要再出無懈可擊嗎？`
        : `${this.heroName(last)} 用無懈可擊擋下 ${X} 拿牌，要出無懈可擊抵銷嗎？`;
      const answers = yield this.askAll([ask], "wuxie", (pid) => {
        const spec = this.wuxieSpec(pid, "wugu", x, null, cancelled, prompt, false);
        const v = spec.validate;
        spec.data.wugu = true;
        spec.validate = (a) => (a && a.skipAll ? { pass: true, skipAll: true } : v(a));
        return spec;
      });
      const a = answers[ask];
      if (a.skipAll && !W.noWx.includes(ask)) W.noWx.push(ask);
      const c = a && a.cardId ? this.cards[a.cardId] : null;
      const gh = !!(a && a.guhuo);
      if (!c || (c.zone !== "hand" && c.zone !== "equip")) {
        this.log(`${this.sideName(ask)}不出無懈可擊`, { type: "pass", pid: ask, need: "wuxie" });
        break;
      }
      const by = this.heroes[c.owner];
      const r = yield* this.playWuxie(c, "wugu", x, cancelled, gh);
      if (r === null) continue; // 蠱惑被識破：再問同一方
      cancelled = r;
      if (cancelled) last = by; // last＝目前擋下拿牌的那張無懈是誰出的
    }
    this.tableClose(tb, cancelled ? "blocked" : "ok");
    if (cancelled) this.wuxieBlocked("wugu", x);
    return cancelled;
  },

  *doJiedao(h, a, b) {
    if (yield* this.wuxie("jiedao", a, h)) return;
    yield* this.jiedaoSha(h, a, b);
  },
  *jiedaoSha(h, a, b) {
    if (!a.alive || !b.alive || !a.equip.weapon) return;
    // 問 A：要對 B 出殺，還是把武器交給 h
    const ways = this.respondWays(a, "sha", {});
    const spec = this.respondSpec(a, "sha", ways, { source: h.id, card: "借刀殺人", victim: b.id });
    spec.prompt = `借刀殺人：對 ${this.heroName(b)} 出【殺】，否則把武器交給 ${this.heroName(h)}`;
    const ans = yield this.ask(a.owner, "respond", spec);
    if (ans.way === "pass" || ans.way === "bagua") {
      this.log(`${this.heroName(a)} 不出殺，武器交給 ${this.heroName(h)}`, { type: "pass", hero: a.id, need: "sha" });
      yield* this.moveToHand(a, h, [a.equip.weapon], "借刀殺人");
      return;
    }
    let card;
    if (ans.way === "guhuo") {
      const c = this.cards[ans.cardId];
      if (!(yield* this.guhuoCheck(a, c, "sha"))) return yield* this.jiedaoSha(h, a, b); // 作廢：再問一次
      card = this.virtualCard("sha", [c]);
    } else if (ans.way === "card") {
      card = this.cards[ans.cardId];
      yield* this.useCards(a, [card]);
    } else if (ans.way === "zhangba") {
      const cs = ans.cards.map((id) => this.cards[id]);
      yield* this.useCards(a, cs);
      card = this.virtualCard("sha", cs);
    } else {
      const c = this.cards[ans.cardId];
      yield* this.useCards(this.heroes[c.owner], [c]);
      card = this.virtualCard("sha", [c]);
    }
    yield* this.useSha(a, card, [b], { counted: false });
  },

  *doHuogong(h, x, c) {
    if (!x.hand.length) return;
    const ans = yield this.ask(x.owner, "chooseCard", A.pickCards(`火攻：${this.heroName(x)} 展示一張手牌`, x.hand, { min: 1, max: 1, def: [x.hand[0].id], data: { hero: x.id } }));
    const shown = this.cards[ans.cards[0]];
    const suit = this.suitOf(shown, x);
    // 牌桌（12-20 使用者）：火攻在下面，上面壓展示的牌，再壓棄的同花色牌
    const tb = this.tableOpen("huogong", "huogong", h, x);
    this.tableAdd(tb, shown, x, null, { face: this.tableFace(shown, x), shown: true });
    this.log(`${this.heroName(x)} 展示 ${this.cardText(shown)}`, { type: "show", hero: x.id, card: shown.id });
    const same = h.hand.filter((y) => this.suitOf(y, h) === suit);
    if (!same.length || !h.alive) return this.tableClose(tb, "miss");
    const pick = yield this.ask(h.owner, "chooseCard", A.pickCards("火攻：棄一張同花色的手牌造成火焰傷害（可以不棄）", same, { min: 0, max: 1, def: [], data: { hero: h.id } }));
    if (!pick.cards.length) return this.tableClose(tb, "miss");
    const dc = this.cards[pick.cards[0]];
    this.tableAdd(tb, dc, h, null, { face: this.tableFace(dc, h) });
    this.tableClose(tb, "fire");
    yield* this.discardFrom(h, [dc], "火攻");
    yield* this.damage({ source: h, target: x, n: 1, element: "fire", card: c });
  },

  // ---------- 12-14 使用者加的錦囊 ----------
  // 水淹七軍：目標選「棄置裝備區所有牌」或「受到 1 點雷電傷害」（時間到＝受傷害）
  *doShuiyan(h, x, c) {
    const eq = this.cardsOf(x, { hand: false, equip: true });
    if (!x.alive || !eq.length) return;
    const ans = yield this.ask(
      x.owner,
      "skill",
      A.pickOne(`水淹七軍：${this.heroName(x)} 選一項`, [{ v: "equip", label: `棄置裝備區所有牌（${eq.length} 張）` }, { v: "damage", label: "受到 1 點雷電傷害" }], { def: "damage", data: { hero: x.id } })
    );
    if (ans.v === "equip") yield* this.discardFrom(x, eq, "水淹七軍");
    else yield* this.damage({ source: h, target: x, n: 1, element: "thunder", card: c });
  },
  // 聲東擊西：給目標一張手牌 → 指定另一人（不是自己、不是目標）→ 目標交給那人兩張手牌（不夠就全給）
  *doShengdong(h, x) {
    if (!x.alive || !h.hand.length) return;
    const a = yield this.ask(h.owner, "chooseCard", A.pickCards(`聲東擊西：選一張手牌交給 ${this.heroName(x)}`, h.hand, { min: 1, max: 1, data: { hero: h.id } }));
    yield* this.moveToHand(h, x, a.cards.map((id) => this.cards[id]), "聲東擊西", true);
    const rest = this.alive().filter((y) => y !== h && y !== x);
    if (!rest.length || !x.alive || !x.hand.length) return;
    const b = yield this.ask(h.owner, "skill", A.pickTargets(`聲東擊西：${this.heroName(x)} 要把兩張手牌交給誰？`, rest.map((y) => y.id), { min: 1, max: 1, data: { hero: h.id } }));
    const y = this.heroes[b.targets[0]];
    const n = Math.min(2, x.hand.length);
    const g = yield this.ask(x.owner, "chooseCard", A.pickCards(`聲東擊西：選 ${n} 張手牌交給 ${this.heroName(y)}`, x.hand, { min: n, max: n, data: { hero: x.id } }));
    yield* this.moveToHand(x, y, g.cards.map((id) => this.cards[id]), "聲東擊西", true);
  },
  // 增兵減灶：摸三張，然後棄一張非基本牌、或棄兩張牌（沒有非基本牌就只能棄兩張）
  *doZengbing(x) {
    if (!x.alive) return;
    yield* this.drawCards(x, 3, "增兵減灶");
    if (!x.alive) return;
    const all = this.cardsOf(x);
    if (!all.length) return;
    const nb = (c) => this.cardDefs[c.key].type !== "basic";
    const hasNb = all.some(nb);
    if (!hasNb && all.length <= 2) return yield* this.discardFrom(x, all, "增兵減灶");
    const def = hasNb ? [all.filter(nb)[0].id] : x.hand.slice(-2).map((c) => c.id);
    const a = yield this.ask(
      x.owner,
      "chooseCard",
      A.pickCards("增兵減灶：棄一張非基本牌，或棄兩張牌", all, { min: hasNb ? 1 : 2, max: 2, def, check: (cs) => cs.length === 2 || nb(this.cards[cs[0]]), data: { hero: x.id } })
    );
    yield* this.discardFrom(x, a.cards.map((id) => this.cards[id]), "增兵減灶");
  },

  // ---------- 主動技 ----------
  *doSkill(h, skill, cards, targets) {
    const t = this.turn;
    const SK = require("./skills").SKILLS;
    const name = SK[skill].name;
    const x = targets[0];
    if (skill === "rende") {
      yield* this.moveToHand(h, x, cards, "仁德");
    } else if (skill === "lijian") {
      t.used.lijian = true;
      this.log(`離間：${this.heroName(targets[0])} 對 ${this.heroName(targets[1])} 決鬥`, { type: "skill", hero: h.id, skill });
      // 照三國殺：離間的決鬥不能被無懈可擊
      yield* this.duel(targets[0], targets[1], this.virtualCard("juedou", []));
    } else if (skill === "jieyin") {
      t.used.jieyin = true;
      yield* this.discardFrom(h, cards, "結姻");
      yield* this.recover(h, 1, h);
      yield* this.recover(x, 1, h);
    } else if (skill === "guose") {
      const c = cards[0];
      const owner = h;
      const from = this._take(c);
      this._put(c, "judge", x);
      c.as = "lebu";
      this.log(`國色：${this.heroName(h)} 把 ${this.cardText(c)} 當【樂不思蜀】放到 ${this.heroName(x)} 的判定區`, { type: "skill", hero: h.id, skill });
      yield* this.afterLose(owner, [{ card: c, from }]);
    } else if (skill === "muniu") {
      t.used.muniu = true;
      const c = cards[0];
      const from = this._take(c);
      this._put(c, "muniu", h);
      this.log(`${this.heroName(h)} 把一張手牌蓋到【木牛流馬】下面（共 ${h.muniu.length} 張）`, { type: "skill", hero: h.id, skill });
      yield* this.afterLose(h, [{ card: c, from }]);
      if (x && x !== h && x.alive && !x.equip.treasure && h.equip.treasure && h.equip.treasure.key === "muniu") {
        const mn = h.equip.treasure;
        this._muniuMoving = true;
        this._take(mn);
        this._muniuMoving = false;
        mn.zone = "equip";
        mn.owner = x.id;
        x.equip.treasure = mn;
        for (const u of h.muniu.splice(0)) {
          u.owner = x.id;
          x.muniu.push(u);
        }
        this.log(`${this.heroName(h)} 把【木牛流馬】連同下面 ${x.muniu.length} 張牌交給 ${this.heroName(x)}`, { type: "equip", hero: x.id, text: "【木牛流馬】" });
      }
    } else if (skill === "qiangxi") {
      t.used.qiangxi = true;
      if (cards.length) yield* this.discardFrom(h, cards, "強襲");
      else yield* this.loseHp(h, 1, "強襲");
      if (!h.alive || !x.alive) return;
      this.log(`強襲：${this.heroName(h)} 對 ${this.heroName(x)} 造成 1 點傷害`, { type: "skill", hero: h.id, skill });
      yield* this.damage({ source: h, target: x, n: 1 });
    } else if (skill === "buji") {
      t.used.buji = true;
      yield* this.moveToHand(h, x, cards, "補給", true);
    } else if (skill === "huangtian") {
      t.used.huangtian = true;
      yield* this.moveToHand(h, x, cards, "黃天");
    } else if (skill === "jijiang") {
      const c = cards[0];
      const helper = this.heroes[c.owner];
      this.doAdvance(h);
      yield* this.useCards(helper, [c]);
      this.log(`激將：${this.heroName(helper)} 替 ${this.heroName(h)} 出殺`, { type: "skill", hero: h.id, skill });
      yield* this.useSha(h, this.virtualCard("sha", [c]), targets, { counted: true });
    } else if (skill === "qinwang") {
      const c = cards[0];
      const helper = this.heroes[c.owner];
      yield* this.qinwangCost(h);
      if (c.zone !== "hand" || c.owner !== helper.id) return;
      this.doAdvance(h);
      yield* this.useCards(helper, [c]);
      this.log(`勤王：${this.heroName(helper)} 替 ${this.heroName(h)} 出殺`, { type: "skill", hero: h.id, skill });
      if (helper.alive) yield* this.drawCards(helper, 1, "勤王");
      yield* this.useSha(h, this.virtualCard("sha", [c]), targets, { counted: true });
    } else if (skill === "zhangba") {
      this.doAdvance(h);
      yield* this.useCards(h, cards);
      this.log(`丈八蛇矛：${this.heroName(h)} 把兩張手牌當【殺】使用`, { type: "skill", hero: h.id, skill });
      yield* this.useSha(h, this.virtualCard("sha", cards), targets, { counted: true });
    } else if (SK[skill].active) {
      yield* SK[skill].active.run.call(this, h, cards, targets);
    } else if (SK[skill].lend) {
      yield* SK[skill].lend.run.call(this, h, this.heroes[this.lastLender], cards, targets);
    } else throw bad("沒有這個技能");
    this.log(`（${name}）`, { type: "timing", timing: "phase.play", hero: h.id, skill, debug: true });
  },
};
