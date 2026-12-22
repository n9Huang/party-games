// 12-11 加 44 位武將用到的共用規則：拼點、翻面、減體力上限、拿回結算中的牌、移動場上的牌
const A = require("./asks");

module.exports = {
  // 拼點：雙方同時各出一張手牌，點數大的贏（同點算發起的人輸）；兩張牌進棄牌堆
  // 回傳 { win（a 贏）, ca, cb }；有一方沒手牌回傳 null
  *pindian(a, b, why) {
    if (!a.hand.length || !b.hand.length) return null;
    const ans = yield this.askAll([...new Set([a.owner, b.owner])], "skill", (pid) => {
      const who = pid === a.owner && pid === b.owner ? null : pid === a.owner ? a : b;
      // 同一位玩家同時是雙方（自己和隊友拼點）：先問 a，再另外問 b
      const h = who || a;
      return A.pickCards(`${why}拼點：${this.heroName(h)} 出一張手牌（點數大的贏）`, h.hand, { min: 1, max: 1, def: [h.hand[0].id], data: { hero: h.id, skill: why } });
    });
    let ida = ans[a.owner].cards[0];
    let idb;
    if (a.owner === b.owner) {
      const r = yield this.ask(b.owner, "skill", A.pickCards(`${why}拼點：${this.heroName(b)} 出一張手牌`, b.hand, { min: 1, max: 1, def: [b.hand[0].id], data: { hero: b.id, skill: why } }));
      idb = r.cards[0];
    } else idb = ans[b.owner].cards[0];
    const ca = this.cards[ida];
    const cb = this.cards[idb];
    yield* this.useCards(a, [ca]);
    yield* this.useCards(b, [cb]);
    const win = ca.rank > cb.rank;
    this.log(`${why}拼點：${this.heroName(a)} ${this.cardText(ca)} 對 ${this.heroName(b)} ${this.cardText(cb)}，${win ? this.heroName(a) : this.heroName(b)} 贏`, { type: "pindian", hero: a.id, target: b.id, win });
    const res = { win, ca, cb };
    yield* this.trigger("pindian.after", Object.assign({ a, b }, res));
    [ca, cb].forEach((c) => c.zone === "process" && this.toDiscard(c));
    return res;
  },
  // 牌的類型（峻刑、御策）：基本／錦囊（含延時）／裝備
  cardKind(c) {
    const t = this.cardDefs[c.key].type;
    return t === "basic" ? "basic" : t === "trick" || t === "delay" ? "trick" : "equip";
  },
  // 甘露：兩名角色交換裝備區的全部裝備（算失去裝備：白銀獅子、梟姬…會觸發）
  *swapEquips(a, b) {
    const ea = this.cardsOf(a, { hand: false, equip: true });
    const eb = this.cardsOf(b, { hand: false, equip: true });
    const move = (c, to) => {
      const slot = this.cardDefs[c.key].type;
      const from = this._take(c);
      c.zone = "equip";
      c.owner = to.id;
      to.equip[slot] = c;
      return { card: c, from };
    };
    const la = ea.map((c) => move(c, b));
    const lb = eb.map((c) => move(c, a));
    this.log(`${this.heroName(a)}（${ea.map((c) => this.cardText(c)).join("、") || "無"}）和 ${this.heroName(b)}（${eb.map((c) => this.cardText(c)).join("、") || "無"}）交換裝備`, { type: "info", hero: a.id });
    yield* this.afterLose(a, la);
    yield* this.afterLose(b, lb);
    for (const x of la) yield* this.trigger("equip.on", { hero: b, card: x.card });
    for (const x of lb) yield* this.trigger("equip.on", { hero: a, card: x.card });
  },
  // 翻面（蓋牌⇄正常）
  *flip(h, why) {
    h.flipped = !h.flipped;
    this.log(`${this.heroName(h)} ${h.flipped ? "翻成蓋牌（跳過下個回合）" : "翻回正面"}${why ? `（${why}）` : ""}`, { type: "flip", hero: h.id, timing: "role.flip" });
    yield* this.trigger("role.flip", { hero: h });
  },
  // 減體力上限（體力跟著不超過上限；上限 0 就陣亡）
  *loseMaxHp(h, n, why) {
    h.maxHp -= n;
    if (h.hp > h.maxHp) h.hp = h.maxHp;
    this.log(`${this.heroName(h)} 體力上限 -${n}${why ? `（${why}）` : ""}，體力 ${h.hp}/${h.maxHp}`, { type: "maxHp", hero: h.id, n: -n });
    if (h.maxHp <= 0) yield* this.die(h, null);
  },
  // 把結算區或棄牌堆裡的實體牌拿到手上（奸雄、天妒、巨象…）
  *gainLoose(h, cards, why) {
    const got = [];
    for (const c of cards) {
      if (!c || c.virtual) continue;
      if (c.zone !== "process" && c.zone !== "discard") continue;
      this._take(c);
      this._put(c, "hand", h);
      got.push(c);
    }
    if (!got.length) return false;
    this.log(`${this.heroName(h)} 拿到 ${got.map((c) => this.cardText(c)).join("、")}${why ? `（${why}）` : ""}`, { type: "gain", hero: h.id, cards: got.map((c) => c.id) });
    yield* this.trigger("hand.gain", { hero: h, cards: got });
    return true;
  },
  realCards(card) {
    if (!card) return [];
    return card.virtual ? card.subs || [] : [card];
  },
  // 有沒有可以移動的場上牌（裝備、判定區）到另一位武將
  fieldMoves() {
    const out = [];
    for (const x of this.alive())
      for (const c of this.cardsOf(x, { hand: false, equip: true, judge: true }))
        for (const y of this.alive()) {
          if (y === x) continue;
          if (c.zone === "equip" && y.equip[this.cardDefs[c.key].type]) continue;
          if (c.zone === "judge" && this.hasDelayed(y, c.as || c.key)) continue;
          out.push({ from: x, card: c, to: y });
        }
    return out;
  },
  // 移動場上的一張牌（巧變）：先選牌，再選放到誰那裡
  *moveFieldCard(h, why) {
    const moves = this.fieldMoves();
    if (!moves.length) return false;
    const cards = [...new Set(moves.map((m) => m.card))];
    const a = yield this.ask(h.owner, "skill", A.pickCards(`${why}：可以移動場上的一張牌（裝備或判定區）`, cards, { min: 0, max: 1, def: [], data: { hero: h.id, skill: why } }));
    if (!a.cards.length) return false;
    const c = this.cards[a.cards[0]];
    const dests = moves.filter((m) => m.card === c).map((m) => m.to);
    const b = yield this.ask(h.owner, "skill", A.pickTargets(`${why}：把 ${this.cardText(c)} 放到誰那裡`, dests.map((x) => x.id), { min: 1, max: 1, def: [dests[0].id], data: { hero: h.id, skill: why } }));
    const to = this.heroes[b.targets[0]];
    const from = this.heroes[c.owner];
    const zone = c.zone;
    const as = c.as;
    const f = this._take(c);
    if (zone === "equip") {
      c.zone = "equip";
      c.owner = to.id;
      to.equip[this.cardDefs[c.key].type] = c;
    } else {
      this._put(c, "judge", to);
      if (as) c.as = as;
    }
    this.log(`${why}：把 ${this.heroName(from)} 的 ${this.cardText(c)} 移到 ${this.heroName(to)}`, { type: "move", kind: "card", hero: to.id });
    yield* this.afterLose(from, [{ card: c, from: f }]);
    return true;
  },
  // 別人的手牌隨機拿一張（突襲、巧變）
  *takeRandomHand(h, x, why) {
    if (!x.hand.length) return;
    const c = x.hand[Math.floor(this.rng() * x.hand.length)];
    yield* this.moveToHand(x, h, [c], why, true);
  },
  // 被迫出殺（亂武、挑釁）：a 要對 victims 其中一人出殺；回傳 true＝有出
  *forcedSha(a, victims, why) {
    if (!a.alive || !victims.length) return false;
    const ways = this.respondWays(a, "sha", {});
    const spec = this.respondSpec(a, "sha", ways, { source: null, card: why, victim: victims[0].id });
    spec.prompt = `${why}：對 ${victims.map((v) => this.heroName(v)).join(" 或 ")} 出【殺】，否則${why === "亂武" ? "失去 1 點體力" : "被棄一張牌"}`;
    const ans = yield this.ask(a.owner, "respond", spec);
    if (ans.way === "pass" || ans.way === "bagua") {
      this.log(`${this.heroName(a)} 不出殺（${why}）`, { type: "pass", hero: a.id, need: "sha" });
      return false;
    }
    let card;
    if (ans.way === "guhuo") {
      const c = this.cards[ans.cardId];
      if (!(yield* this.guhuoCheck(a, c, "sha"))) return yield* this.forcedSha(a, victims, why); // 作廢：再問一次要不要出別張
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
    let v = victims[0];
    const live = victims.filter((x) => x.alive);
    if (live.length > 1) {
      const r = yield this.ask(a.owner, "skill", A.pickTargets(`${why}：殺誰？`, live.map((x) => x.id), { min: 1, max: 1, data: { hero: a.id, skill: why } }));
      v = this.heroes[r.targets[0]];
    } else if (live.length) v = live[0];
    if (!v.alive) {
      this.finishCard(card);
      return true;
    }
    yield* this.useSha(a, card, [v], { counted: false });
    return true;
  },
  // ---------- 蠱惑（12-23 使用者改）：每名角色的回合限一次，蓋一張手牌當任意基本牌或普通錦囊，使用或打出都可以 ----------
  guhuoReady(h) {
    return !!(h.alive && this.turn && this.hasSkill(h, "guhuo") && h.hand.length && !this.turn.used["guhuo:" + h.id]);
  },
  // 某位玩家現在能用蠱惑的武將（無懈、救人用）
  guhuoHero(pid) {
    return this.alive().find((x) => x.owner === pid && this.guhuoReady(x)) || null;
  },
  // 蓋牌、聲明、只問對方質疑；回傳 true＝照聲明有效（牌留在結算區，由呼叫的人接著處理），false＝作廢（已進棄牌堆）
  *guhuoCheck(h, c, k) {
    this.turn.used["guhuo:" + h.id] = true;
    const nm = this.cardDefs[k].name;
    const from = this._take(c);
    this._put(c, "process");
    this.log(`蠱惑：${this.heroName(h)} 蓋下一張牌，聲明是【${nm}】`, { type: "skill", hero: h.id, skill: "guhuo" });
    yield* this.afterLose(h, [{ card: c, from }]);
    // 不問自己人；有「纏怨」的不能質疑
    const foes = this.fromNext(h).filter((x) => x.alive && this.isEnemy(h, x) && !x.skills.includes("chanyuan"));
    if (!foes.length) return true;
    const ch = [{ v: "no", label: "不質疑" }, ...foes.map((x) => ({ v: x.id, label: `${this.heroName(x)} 質疑（猜錯會得到【纏怨】）` }))];
    const q = yield this.ask(foes[0].owner, "skill", A.pickOne(`蠱惑：${this.heroName(h)} 說這張是【${nm}】，要質疑嗎？`, ch, { def: "no", data: { hero: h.id, skill: "guhuo" } }));
    if (q.v === "no") return true; // 沒人質疑：不翻開
    const d = this.heroes[q.v];
    this.log(`蠱惑：${this.heroName(d)} 質疑，翻開是 ${this.cardText(c)}`, { type: "show", hero: h.id, card: c.id });
    if (c.key === k || (k === "sha" && this.isSha(c))) {
      d.skills = [...d.skills, "chanyuan"];
      this.log(`質疑錯誤：${this.heroName(d)} 獲得【纏怨】`, { type: "skill", hero: d.id, skill: "chanyuan" });
      return true;
    }
    this.log(`質疑正確：這張【${nm}】作廢`, { type: "info", hero: h.id });
    this.toDiscard(c);
    return false;
  },
  // 出牌階段可以聲明的牌（現在能用的基本牌、普通錦囊）
  guhuoKeys(h) {
    const keys = ["sha", "sha_fire", "sha_thunder", "tao", "jiu", "juedou", "chai", "shun", "wuzhong", "nanman", "wanjian", "taoyuan", "wugu", "jiedao", "huogong", "tiesuo", "shuiyan", "shengdong", "zengbing"];
    return keys.filter((k) => this.cardOption(h, { id: "view", key: k, virtual: true, subs: [] }, k));
  },
  // 化身（左慈）：從沒上場的武將抽 n 張
  addHuashen(h, n) {
    h.huashen = h.huashen || [];
    const used = new Set([...Object.keys(this.heroes), ...h.huashen]);
    const pool = Object.keys(this.heroDefs).filter((k) => !used.has(k) && this.huashenSkills(k).length);
    const got = require("./engine").shuffle(pool, this.rng).slice(0, n);
    h.huashen.push(...got);
    // 12-16 使用者：iPad 演抽武將牌飛到左慈（公開只說幾張；是誰只有自己手機看得到）
    if (got.length) this.log(`${this.heroName(h)} 得到 ${got.length} 張化身`, { type: "huashen", hero: h.id, n: got.length });
    return got;
  },
  huashenSkills(key) {
    const NO = new Set(["jijiang", "hujia", "jiuyuan", "xueyi", "songwei", "baonue", "zhiba", "huangtian", "ruoyu", "zaoxian", "zhiji", "hunzi", "huashen", "xinsheng"]);
    return this.heroDefs[key].skills.filter((s) => !NO.has(s));
  },
  // 選（換）化身技能；first＝開局一定要選
  *pickHuashen(h, first) {
    if (!h.alive || !h.huashen || !h.huashen.length) return false;
    const ch = [];
    if (!first) ch.push({ v: "keep", label: h.hsSkill ? "不換" : "不選" });
    for (const k of h.huashen) for (const s of this.huashenSkills(k)) if (s !== h.hsSkill) ch.push({ v: k + ":" + s, label: `${this.heroDefs[k].name}【${require("./skills").SKILLS[s].name}】` });
    if (ch.length <= (first ? 0 : 1)) return false;
    // 手機畫成化身武將卡（立繪＋每個技能一顆按鈕），長按看全文
    const cards = h.huashen.map((k) => ({ key: k, skills: this.huashenSkills(k) }));
    const a = yield this.ask(h.owner, "skill", A.pickOne(first ? "化身：選一個化身技能" : "化身：要換化身技能嗎？", ch, { def: ch[0].v, data: { hero: h.id, skill: "huashen", huashen: cards, cur: h.hsSkill ? h.hsHero + ":" + h.hsSkill : null } }));
    if (a.v === "keep") return false;
    const [k, s] = a.v.split(":");
    if (h.hsSkill) h.skills = h.skills.filter((x) => x !== h.hsSkill);
    h.hsSkill = s;
    h.hsHero = k;
    if (!h.skills.includes(s)) h.skills.push(s);
    this.log(`化身：${this.heroName(h)} 化身為 ${this.heroDefs[k].name}，獲得【${require("./skills").SKILLS[s].name}】`, { type: "skill", hero: h.id, skill: "huashen" });
    return true;
  },
  // 傷逝：手牌少於已損失體力就補到（自己的棄牌階段除外）
  *shangshiFill(h) {
    if (!h.alive) return false;
    const x = h.maxHp - Math.max(0, h.hp);
    if (this.turn && this.turn.hero === h && this.turn.phase === "discard") return false;
    if (h.hand.length >= x) return false;
    yield* this.drawCards(h, x - h.hand.length, "傷逝");
    return true;
  },
};
