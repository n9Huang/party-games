// 出牌階段：列出現在能做的事（給手機直接顯示亮／暗）、檢查答案、執行；以及各種錦囊與主動技的效果
// 答案格式：
//   { type: "card", cardId, targets: [hid], fire?: true（朱雀羽扇）, recast?: true（鐵索重鑄）}
//   { type: "skill", skill, cards: [cardId], targets: [hid] }
//   { type: "end" }
const A = require("./asks");
const { bad } = require("./engine-errors");

const DISTANCE_CARDS = new Set(["sha", "sha_fire", "sha_thunder", "shun", "bingliang"]);

module.exports = {
  // ---------- 列出出牌階段的選項 ----------
  // 每個選項：{ type, cardId?, skill?, label, targets（可選的目標）, minT, maxT, cards?（要選的牌）, minC, maxC, check(ans), fireOk, recastOk }
  playOptions(h) {
    const t = this.turn;
    const opts = [];
    const others = this.others(h);
    const canSha = t.shaCount < this.killLimit(h);
    const shaTargets = () => others.filter((x) => this.inAttackRange(h, x, true) && this.canTarget(h, x, "sha")).map((x) => x.id);
    const push = (o) => {
      if (o.minT > 0 && (!o.targets || o.targets.length < o.minT) && !o.recastOk) return;
      opts.push(o);
    };
    for (const c of h.hand) {
      const k = c.key;
      const def = this.cardDefs[k];
      const base = { type: "card", cardId: c.id, key: k, label: this.cardText(c) };
      if (this.isSha(c)) {
        if (!canSha) continue;
        const last = h.hand.length === 1 && h.equip.weapon && h.equip.weapon.key === "fangtian";
        push(Object.assign(base, { targets: shaTargets(), minT: 1, maxT: last ? 3 : 1, fireOk: k === "sha" && !!(h.equip.weapon && h.equip.weapon.key === "zhuque") }));
      } else if (k === "tao") {
        if (this.injured(h)) push(Object.assign(base, { targets: [h.id], minT: 1, maxT: 1 }));
      } else if (k === "jiu") {
        if (!t.jiuUsed) push(Object.assign(base, { targets: [h.id], minT: 1, maxT: 1 }));
      } else if (k === "juedou") {
        push(Object.assign(base, { targets: others.filter((x) => this.canTarget(h, x, "juedou")).map((x) => x.id), minT: 1, maxT: 1 }));
      } else if (k === "chai") {
        push(Object.assign(base, { targets: others.filter((x) => this.cardsOf(x, { judge: true }).length).map((x) => x.id), minT: 1, maxT: 1 }));
      } else if (k === "shun") {
        push(Object.assign(base, { targets: others.filter((x) => this.distance(h, x, true) <= 1 && this.cardsOf(x, { judge: true }).length).map((x) => x.id), minT: 1, maxT: 1 }));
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
        push(Object.assign(base, { targets: others.filter((x) => !this.hasDelayed(x, "lebu")).map((x) => x.id), minT: 1, maxT: 1 }));
      } else if (k === "bingliang") {
        push(Object.assign(base, { targets: others.filter((x) => this.distance(h, x, true) <= 1 && !this.hasDelayed(x, "bingliang")).map((x) => x.id), minT: 1, maxT: 1 }));
      } else if (k === "shandian") {
        if (!this.hasDelayed(h, "shandian")) push(Object.assign(base, { targets: [h.id], minT: 1, maxT: 1 }));
      } else if (def && ["weapon", "armor", "offHorse", "defHorse", "treasure"].includes(def.type)) {
        push(Object.assign(base, { targets: [h.id], minT: 1, maxT: 1 }));
      }
      // 閃、無懈可擊不能主動使用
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
      if (dia.length) sk("guose", { cards: dia.map((c) => c.id), minC: 1, maxC: 1, targets: others.filter((x) => !this.hasDelayed(x, "lebu")).map((x) => x.id), minT: 1, maxT: 1 });
    }
    if (this.hasSkill(h, "fangquan") && !t.used.fangquan && allIds.length) sk("fangquan", { cards: allIds, minC: 1, maxC: 1, targets: others.map((x) => x.id), minT: 1, maxT: 1 });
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
      if (h.equip.weapon && h.equip.weapon.key === "zhangba" && handIds.length >= 2) sk("zhangba", { cards: handIds, minC: 2, maxC: 2, targets: shaTargets(), minT: 1, maxT: 1 });
    }
    return opts;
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
        const out = { type: o.type, targets: ts };
        if (o.type === "card") out.cardId = o.cardId;
        else {
          out.skill = o.skill;
          out.cards = cs;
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
    if (ans.type === "skill") return yield* this.doSkill(h, ans.skill, ans.cards.map((id) => this.cards[id]), T(ans.targets));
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
    if (DISTANCE_CARDS.has(k)) this.doAdvance(h);
    yield* this.useCards(h, [c]);
    const def = this.cardDefs[k];
    if (this.isSha(c)) return yield* this.useSha(h, c, targets, { counted: true, fire: !!ans.fire });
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
      for (const x of this.fromNext(h)) {
        if (!x.alive || !h.alive) continue;
        if (x.equip.armor && x.equip.armor.key === "tengjia") {
          this.log(`藤甲：【${def.name}】對 ${this.heroName(x)} 無效`, { type: "info", hero: x.id });
          continue;
        }
        if (yield* this.wuxie(k, x, h)) continue;
        const r = yield* this.needCard(x, k === "nanman" ? "sha" : "shan", { source: h, card: c });
        if (!r.ok) yield* this.damage({ source: h, target: x, n: 1, element: null, card: c });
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
    } else if (k === "lebu" || k === "bingliang" || k === "shandian") {
      this.placeDelayed(targets[0], c);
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
    for (const x of this.fromSelf(h)) {
      const left = shown.filter((s) => s.zone === "process");
      if (!left.length) break;
      if (yield* this.wuxie("wugu", x, h)) continue;
      const ans = yield this.ask(x.owner, "chooseCard", A.pickCards(`五穀豐登：${this.heroName(x)} 選一張`, left, { min: 1, max: 1, def: [left[0].id], data: { hero: x.id } }));
      const got = this.cards[ans.cards[0]];
      this._take(got);
      this._put(got, "hand", x);
      this.log(`${this.heroName(x)} 拿了 ${this.cardText(got)}`, { type: "gain", hero: x.id, cards: [got.id] });
      yield* this.trigger("hand.gain", { hero: x, cards: [got] });
    }
    shown.filter((s) => s.zone === "process").forEach((s) => this.toDiscard(s));
  },

  *doJiedao(h, a, b) {
    if (yield* this.wuxie("jiedao", a, h)) return;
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
    if (ans.way === "card") {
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
    this.log(`${this.heroName(x)} 展示 ${this.cardText(shown)}`, { type: "show", hero: x.id, card: shown.id });
    const same = h.hand.filter((y) => this.suitOf(y, h) === suit);
    if (!same.length || !h.alive) return;
    const pick = yield this.ask(h.owner, "chooseCard", A.pickCards("火攻：棄一張同花色的手牌造成火焰傷害（可以不棄）", same, { min: 0, max: 1, def: [], data: { hero: h.id } }));
    if (!pick.cards.length) return;
    yield* this.discardFrom(h, [this.cards[pick.cards[0]]], "火攻");
    yield* this.damage({ source: h, target: x, n: 1, element: "fire", card: c });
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
    } else if (skill === "fangquan") {
      t.used.fangquan = true;
      yield* this.discardFrom(h, cards, "放權");
      this.log(`放權：${this.heroName(h)} 跳過這個回合剩下的階段，${this.heroName(x)} 馬上額外進行一個回合`, { type: "skill", hero: h.id, skill });
      this.extraTurns.push(x.id);
      t.ended = true;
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
    } else if (skill === "zhangba") {
      this.doAdvance(h);
      yield* this.useCards(h, cards);
      this.log(`丈八蛇矛：${this.heroName(h)} 把兩張手牌當【殺】使用`, { type: "skill", hero: h.id, skill });
      yield* this.useSha(h, this.virtualCard("sha", cards), targets, { counted: true });
    } else throw bad("沒有這個技能");
    this.log(`（${name}）`, { type: "timing", timing: "phase.play", hero: h.id, skill, debug: true });
  },
};
