// 結算：回應（閃／殺）、無懈可擊窗口、傷害、回復、瀕死與救援、陣亡、判定、延時錦囊、殺、決鬥
// 回應窗口規則（時機表「回應窗口」）：每次都問、6 秒、按「不出」公開、照行動順序結算、多出的牌退回
const A = require("./asks");
const { bad, GameOver } = require("./engine-errors");

const NEED_NAME = { shan: "閃", sha: "殺" };
const VIA = { bagua: "八卦陣", zhangba: "丈八蛇矛", jijiang: "替出", guhuo: "蠱惑" }; // 牌桌上那張牌底下的小字（不是直接打出手牌時）

module.exports = {
  // ---------- 用牌、打出牌的共用處理 ----------
  // 牌移到結算區（使用中），之後再進棄牌堆；觸發失去牌（手牌變 0、失去裝備）
  *useCards(owner, cards) {
    const lost = [];
    for (const c of cards) {
      const from = this._take(c);
      this._put(c, "process");
      lost.push({ card: c, from });
    }
    yield* this.afterLose(owner, lost);
  },
  finishCard(card) {
    if (!card) return;
    if (card.virtual) return (card.subs || []).forEach((c) => this.finishCard(c));
    if (card.zone === "process") this.toDiscard(card);
  },
  // 把幾張實體牌當成另一張牌（轉化）：顏色只有全部同色時才有
  virtualCard(key, subs) {
    const reds = subs.filter((c) => this.isRed(c)).length;
    const color = subs.length && reds === subs.length ? "red" : subs.length && reds === 0 ? "black" : null;
    const one = subs.length === 1 ? subs[0] : null;
    return { virtual: true, key, suit: one ? one.suit : null, rank: one ? one.rank : null, color, subs };
  },

  // 劉備（或覺醒後的劉禪）的激將：自己是主將、隊友是蜀勢力
  jijiangHelper(h) {
    if (!this.hasSkill(h, "jijiang") || h.role !== "main") return null;
    const t = this.teammate(h);
    return t && this.kingdom(t) === "shu" ? t : null;
  },

  // 劉諶的勤王：自己是主將、有牌可棄、隊友是蜀勢力
  qinwangHelper(h) {
    if (!this.hasSkill(h, "qinwang") || h.role !== "main" || !this.cardsOf(h).length) return null;
    const t = this.teammate(h);
    return t && this.kingdom(t) === "shu" ? t : null;
  },
  // 需要打出閃／殺時，有哪些方法
  respondWays(h, need, o = {}) {
    const ways = [];
    for (const c of h.hand) {
      if (need === "shan" ? c.key === "shan" : this.isSha(c)) ways.push({ way: "card", cardId: c.id });
    }
    if (need === "sha" && h.equip.weapon && h.equip.weapon.key === "zhangba" && h.hand.length >= 2) ways.push({ way: "zhangba", cards: h.hand.map((c) => c.id) });
    if (need === "sha") {
      const t = this.jijiangHelper(h);
      if (t) for (const c of t.hand) if (this.isSha(c)) ways.push({ way: "jijiang", cardId: c.id, from: t.id });
      const q = this.qinwangHelper(h);
      if (q) for (const c of q.hand) if (this.isSha(c) && !ways.some((w) => w.cardId === c.id)) ways.push({ way: "jijiang", cardId: c.id, from: q.id, skill: "qinwang" });
    }
    // 護駕：主將曹操要出閃，魏勢力隊友可以替他出
    if (need === "shan" && h.role === "main" && this.hasSkill(h, "hujia")) {
      const t = this.teammate(h);
      if (t && this.kingdom(t) === "wei") for (const c of t.hand) if (c.key === "shan") ways.push({ way: "jijiang", cardId: c.id, from: t.id, skill: "hujia" });
    }
    for (const { skill, rule } of this.viewRules(h, need)) {
      if ((rule.n || 1) !== 1) continue;
      for (const c of this.viewCands(h, rule, need)) if (!ways.some((w) => w.cardId === c.id && w.way === "view")) ways.push({ way: "view", cardId: c.id, skill, as: need });
    }
    if (need === "shan" && !o.baguaTried && !o.ignoreArmor && this.hasBagua(h)) ways.push({ way: "bagua" });
    if (this.guhuoReady(h)) ways.push({ way: "guhuo", hero: h.id, as: need, cards: h.hand.map((c) => c.id) });
    return ways;
  },
  // 青龍偃月刀追殺（12-22）：能當殺「使用」的牌，每張牌一種用法
  // 手牌的殺、木牛流馬下面的殺、轉化技（武聖、龍膽、雙雄、火計）、激將、勤王；木牛和只限出牌階段的轉化，要在自己的出牌階段
  chaseWays(h) {
    const ways = [];
    const push = (w) => {
      if (!ways.some((x) => x.cardId === w.cardId)) ways.push(w);
    };
    const playing = !!(this.turn && this.turn.hero === h && this.turn.phase === "play");
    for (const c of playing ? this.usable(h) : h.hand) if (this.isSha(c)) push({ way: "card", cardId: c.id });
    const when = playing ? "play" : "sha";
    for (const { skill, rule } of this.viewRules(h, when)) {
      if ((rule.n || 1) !== 1 || !/^sha/.test(rule.as)) continue;
      for (const c of this.viewCands(h, rule, when)) if (c !== h.equip.weapon) push({ way: "view", cardId: c.id, skill, as: rule.as });
    }
    const j = this.jijiangHelper(h);
    if (j) for (const c of j.hand) if (this.isSha(c)) push({ way: "jijiang", cardId: c.id });
    const q = this.qinwangHelper(h);
    if (q) for (const c of q.hand) if (this.isSha(c)) push({ way: "qinwang", cardId: c.id });
    return ways;
  },
  // 把追殺選的牌放進結算區，回傳要拿去 useSha 的殺（勤王付代價後牌不見了就回傳 null）
  *playChase(h, w) {
    const c = this.cards[w.cardId];
    if (w.way === "card") {
      yield* this.useCards(h, [c]);
      return c;
    }
    if (w.way === "view") {
      const v = this.virtualCard(w.as, [c]);
      v.skill = w.skill;
      this.log(`${require("./skills").SKILLS[w.skill].name}：${this.heroName(h)} 把 ${this.cardText(c)} 當【${this.cardDefs[w.as].name}】使用`, { type: "skill", hero: h.id, skill: w.skill });
      yield* this.trigger("skill.view", { hero: h, skill: w.skill, card: v, subs: [c] });
      yield* this.useCards(h, [c]);
      return v;
    }
    const helper = this.heroes[c.owner];
    if (w.way === "qinwang") {
      yield* this.qinwangCost(h);
      if (c.zone !== "hand" || c.owner !== helper.id) return null;
    }
    yield* this.useCards(helper, [c]);
    this.log(`${w.way === "qinwang" ? "勤王" : "激將"}：${this.heroName(helper)} 替 ${this.heroName(h)} 出殺`, { type: "skill", hero: h.id, skill: w.way });
    if (w.way === "qinwang" && helper.alive) yield* this.drawCards(helper, 1, "勤王");
    return this.virtualCard("sha", [c]);
  },
  respondSpec(h, need, ways, ctxData) {
    const data = Object.assign({ type: "respond", hero: h.id, need, ways }, ctxData || {});
    return {
      prompt: `需要打出${data.left > 1 ? ` ${data.left} 張` : ""}【${NEED_NAME[need]}】`,
      data,
      def: { way: "pass" },
      timeout: A.RESPOND_MS,
      validate: (a) => {
        const w = a && a.way;
        if (!w || w === "pass") return { way: "pass" };
        // 要出兩張（無雙、肉林）：一次選好，後面幾張放在 more（12-27 使用者）
        if (Array.isArray(a.more) && a.more.length) {
          const all = [a, ...a.more].map((x) => ({ way: x && x.way, cardId: String(x && x.cardId) }));
          if (all.length > (data.left || 1) || new Set(all.map((x) => x.cardId)).size !== all.length) throw bad("選的張數不對");
          for (const y of all) if (!["card", "jijiang", "view"].includes(y.way) || !ways.some((x) => x.way === y.way && x.cardId === y.cardId)) throw bad("不能出這張牌");
          return { ...all[0], more: all.slice(1) };
        }
        if (w === "bagua") {
          if (!ways.some((x) => x.way === "bagua")) throw bad("不能用八卦陣");
          return { way: "bagua" };
        }
        if (w === "card" || w === "jijiang" || w === "view") {
          if (!ways.some((x) => x.way === w && x.cardId === String(a.cardId))) throw bad("不能出這張牌");
          return { way: w, cardId: String(a.cardId) };
        }
        if (w === "zhangba") {
          const z = ways.find((x) => x.way === "zhangba");
          const cs = Array.isArray(a.cards) ? a.cards.map(String) : [];
          if (!z || cs.length !== 2 || new Set(cs).size !== 2 || !cs.every((c) => z.cards.includes(c))) throw bad("丈八蛇矛要選兩張手牌");
          return { way: "zhangba", cards: cs };
        }
        if (w === "guhuo") {
          const z = ways.find((x) => x.way === "guhuo");
          if (!z || !z.cards.includes(String(a.cardId))) throw bad("現在不能用蠱惑");
          return { way: "guhuo", cardId: String(a.cardId) };
        }
        throw bad("回應方式不合法");
      },
      bot: (rng) => {
        if (!ways.length || rng() < 0.25) return { way: "pass" };
        const w = ways[Math.floor(rng() * ways.length)];
        if (w.way === "guhuo") return { way: "guhuo", cardId: A.pickN(w.cards, 1, rng)[0] };
        if (w.way === "zhangba") return { way: "zhangba", cards: A.pickN(w.cards, 2, rng) };
        if (w.cardId && data.left > 1 && rng() < 0.8) {
          const rest = ways.filter((x) => x.cardId && x.cardId !== w.cardId);
          if (rest.length) {
            const y = rest[Math.floor(rng() * rest.length)];
            return { way: w.way, cardId: w.cardId, more: [{ way: y.way, cardId: y.cardId }] };
          }
        }
        return w.cardId ? { way: w.way, cardId: w.cardId } : { way: w.way };
      },
    };
  },
  // 要連出 n 張閃／殺（無雙、肉林）：可以一次選好，也可以先出一張（八卦陣、丈八、蠱惑一次算一張），不夠再問剩下的
  *needCards(h, need, n, ctx = {}) {
    const queue = []; // 已經選好、還沒打出去的
    for (let left = n; left > 0; left--) if (!(yield* this.needCard(h, need, { ...ctx, left, total: n, queue })).ok) return false;
    return true;
  },

  // 需要某位武將打出閃／殺（回應殺、決鬥、南蠻、萬箭）；回傳 { ok, card }
  *needCard(h, need, ctx = {}) {
    let baguaTried = !!ctx.baguaTried;
    for (;;) {
      if (!h.alive) return { ok: false };
      const ways = this.respondWays(h, need, { baguaTried, ignoreArmor: ctx.ignoreArmor });
      let ans = null;
      // 上一次一起選好的：還能出就直接打出，不再問
      while (!ans && ctx.queue && ctx.queue.length) {
        const y = ctx.queue.shift();
        if (ways.some((x) => x.way === y.way && x.cardId === y.cardId)) ans = y;
      }
      if (!ans) {
        const many = ctx.total > 1 ? { left: ctx.left, total: ctx.total } : null;
        ans = yield this.ask(h.owner, "respond", this.respondSpec(h, need, ways, { source: ctx.source ? ctx.source.id : null, card: ctx.card ? this.cardName(ctx.card) : null, ...many }));
        if (ans.more && ctx.queue) ctx.queue.push(...ans.more);
      }
      if (ans.way === "pass") {
        this.log(`${this.heroName(h)} 不出${NEED_NAME[need]}`, { type: "pass", hero: h.id, need });
        return { ok: false };
      }
      if (ans.way === "bagua") baguaTried = true;
      const card = yield* this.applyResponse(h, need, ans, ways);
      if (!card) continue;
      if (ctx.table) this.tableAdd(ctx.table, card.virtual ? { key: need } : card, h, VIA[ans.way] || (ans.way === "view" ? "skill" : null));
      if (need === "sha" && this.turn && this.turn.hero === h) this.turn.shaUsedOrPlayed = true;
      yield* this.yinyue(h, card);
      yield* this.trigger("card.respond.after", { hero: h, need, card });
      return { ok: true, card };
    }
  },
  // 照回答打出閃／殺（needCard、南蠻萬箭大彈窗共用）；回傳打出的牌（八卦判定失敗回傳 null）
  *applyResponse(h, need, ans, ways) {
    let card;
    if (ans.way === "bagua") {
      const j = yield* this.judge(h, "八卦陣");
      if (!j || !this.isRed(j.card, h)) {
        this.log("八卦陣判定不是紅色，沒有效果", { type: "info", hero: h.id });
        return null;
      }
      card = this.virtualCard("shan", []);
      this.log(`八卦陣判定紅色，${this.heroName(h)} 視為打出【閃】`, { type: "respond", hero: h.id, need });
    } else if (ans.way === "guhuo") {
      const c = this.cards[ans.cardId];
      if (!(yield* this.guhuoCheck(h, c, need))) return null; // 被識破：回去再問一次
      this.toDiscard(c);
      card = this.virtualCard(need, [c]);
      this.log(`${this.heroName(h)} 打出 【${NEED_NAME[need]}】（蠱惑）`, { type: "respond", hero: h.id, need });
    } else if (ans.way === "card") {
      const c = this.cards[ans.cardId];
      yield* this.discardPlayed(h, [c]);
      card = c;
      this.log(`${this.heroName(h)} 打出 ${this.cardText(c)}`, { type: "respond", hero: h.id, need, card: c.id });
    } else if (ans.way === "zhangba") {
      const cs = ans.cards.map((id) => this.cards[id]);
      card = this.virtualCard("sha", cs);
      yield* this.discardPlayed(h, cs);
      this.log(`${this.heroName(h)} 用丈八蛇矛把兩張手牌當【殺】打出`, { type: "respond", hero: h.id, need });
    } else if (ans.way === "view") {
      const c = this.cards[ans.cardId];
      const w = ways.find((x) => x.way === "view" && x.cardId === c.id);
      yield* this.discardPlayed(h, [c]);
      card = this.virtualCard(need, [c]);
      this.log(`${require("./skills").SKILLS[w.skill].name}：${this.heroName(h)} 把 ${this.cardText(c)} 當【${NEED_NAME[need]}】打出`, { type: "respond", hero: h.id, need, card: c.id, skill: w.skill });
      yield* this.trigger("skill.view", { hero: h, skill: w.skill, card, subs: [c] });
    } else if (ans.way === "jijiang") {
      const c = this.cards[ans.cardId];
      const t = this.heroes[c.owner];
      const w = ways.find((x) => x.way === "jijiang" && x.cardId === c.id);
      const qw = w && w.skill === "qinwang";
      if (qw) yield* this.qinwangCost(h);
      yield* this.discardPlayed(t, [c]);
      card = this.virtualCard(need, [c]);
      this.log(`${need === "shan" ? "護駕" : qw ? "勤王" : "激將"}：${this.heroName(t)} 替 ${this.heroName(h)} 打出 ${this.cardText(c)}`, { type: "respond", hero: h.id, need, card: c.id });
      if (qw && t.alive) yield* this.drawCards(t, 1, "勤王");
    }
    return card;
  },
  // 勤王的代價：主將先棄一張牌
  *qinwangCost(h) {
    const cs = this.cardsOf(h);
    if (!cs.length) return;
    const a = yield this.ask(h.owner, "skill", A.pickCards("勤王：先棄一張牌", cs, { min: 1, max: 1, def: [cs[0].id], data: { hero: h.id, skill: "qinwang" } }));
    yield* this.discardFrom(h, [this.cards[a.cards[0]]], "勤王");
  },
  // 打出的牌直接進棄牌堆
  *discardPlayed(owner, cards) {
    const lost = [];
    for (const c of cards) {
      const from = this._take(c);
      this._put(c, "discard");
      lost.push({ card: c, from });
    }
    yield* this.afterLose(owner, lost);
  },

  // 無懈可擊的提示：講清楚「誰對誰用了什麼、打出去會怎樣」（12-15 試玩：第一次玩的人不知道在問什麼）
  wuxiePrompt(trickKey, target, user, cancelled) {
    const nm = `【${this.cardDefs[trickKey].name}】`;
    const T = target ? this.heroName(target) : "";
    const U = user ? this.heroName(user) : "";
    if (cancelled) return `${nm}已經被無懈可擊擋下，要再出一張【無懈可擊】讓${nm}照常生效嗎？`;
    if (!user) return `${T} 要判定${nm}，要出【無懈可擊】讓它失效嗎？`;
    if (trickKey === "wuzhong") return `${U} 用了${nm}（摸 2 張），要出【無懈可擊】讓他摸不到嗎？`;
    if (trickKey === "wugu") return `${nm}輪到 ${T} 拿牌，要出【無懈可擊】讓他拿不到嗎？`;
    if (trickKey === "taoyuan") return `${nm}：${T} 要回 1 點體力，要出【無懈可擊】擋下嗎？`;
    if (trickKey === "nanman" || trickKey === "wanjian") return `${U} 的${nm}輪到 ${T}，要出【無懈可擊】讓 ${T} 不受影響嗎？`;
    if (target === user) return `${U} 對自己用了${nm}，要出【無懈可擊】讓它無效嗎？`;
    return `${U} 對 ${T} 用了${nm}，要出【無懈可擊】讓它對 ${T} 無效嗎？`;
  },

  // ---------- 牌桌（12-20 使用者）：把「錦囊→無懈→反無懈」「殺→閃」「決鬥輪流出殺」疊成一疊給畫面看 ----------
  // kind：wuxie／sha／duel；base：最底下那張（牌的 key）；items：一張張壓上去的牌；result：結束時的結果（ok／blocked／dodge／hit）
  tableOpen(kind, base, by, target, extra = {}) {
    const t = { id: ++this.tableSeq, kind, base, by: by ? by.id : null, target: target ? target.id : null, items: [], result: null, ...extra };
    this.tables.push(t);
    return t;
  },
  tableAdd(t, card, by, via, extra = {}) {
    if (!t || !card) return;
    t.items.push({ key: card.as || card.key, by: by ? by.id : null, via: via || null, ...extra });
  },
  // 牌面花色點數（火攻要看花色）
  tableFace(c, owner) {
    if (!c || c.virtual) return null;
    const S = { spade: "♠", heart: "♥", club: "♣", diamond: "♦" };
    const R = { 1: "A", 11: "J", 12: "Q", 13: "K" };
    return (S[this.suitOf(c, owner)] || "") + (R[c.rank] || c.rank);
  },
  // 殺的牌面：單張（含一張轉化）寫花色點數；兩張當殺寫紅色／黑色／無色
  shaFace(c, owner) {
    if (!c.virtual) return this.tableFace(c, owner);
    if (c.subs && c.subs.length === 1) return this.tableFace(c.subs[0], owner);
    return c.color === "red" ? "紅色" : c.color === "black" ? "黑色" : "無色";
  },
  // 還沒有結果就收起來（龍吟先亮的殺，之後 useSha 用同一個 id 接著開）
  tableDrop(t) {
    this.tables = this.tables.filter((x) => x !== t);
    this.tableLast = null;
  },
  tableClose(t, result, extra = {}) {
    if (!t) return;
    Object.assign(t, { result }, extra);
    this.tables = this.tables.filter((x) => x !== t);
    this.tableLast = t;
  },
  // 給畫面的那一疊：進行中的最上層；沒有就給剛結束的
  tableView() {
    const t = this.tables.length ? this.tables[this.tables.length - 1] : this.tableLast;
    return t ? { ...t, items: t.items.map((x) => ({ ...x })) } : null;
  },

  // ---------- 無懈可擊窗口：先問誰看 wuxieSkip；回傳 true＝錦囊對這個目標無效 ----------
  // o.pre：已經先出好的一張無懈（南蠻萬箭大彈窗裡選的），先打出再開窗口問要不要反無懈
  // o.aoe：大彈窗來的，手機用疊在上面的小窗問
  // 第一輪不用問的那一方（12-22 使用者：自己放的錦囊，不用問自己要不要無懈）；對方出了無懈，才問自己要不要反
  // 例外：自己的桃園結義輪到對方回血，可能會想擋，照樣問；閃電會移動、會經鐵鎖傳導，照樣問雙方
  wuxieSkip(trickKey, target, user) {
    if (user) return trickKey === "taoyuan" && target && target.owner !== user.owner ? null : user.owner;
    // 判定區的樂不思蜀、兵糧寸斷…：一定是對自己不利的那方才想擋 → 只問目標那方
    if (target && trickKey !== "shandian") return this.pids.find((p) => p !== target.owner) || null;
    return null;
  },
  *wuxie(trickKey, target, user, o = {}) {
    if (o.aoe) return yield* this.aoeWuxieChain(trickKey, target, o.pre, o.gh);
    const tb = this.tableOpen("wuxie", trickKey, user, target);
    let cancelled = false;
    let lastPid = this.wuxieSkip(trickKey, target, user); // 剛出無懈的那一方：不會反自己的無懈，下一輪只問另一方（12-20 使用者）
    for (let round = 0; round < 50; round++) {
      const askP = lastPid ? this.pids.filter((p) => p !== lastPid) : this.pids;
      if (!askP.length) break;
      const answers = yield this.askAll(askP, "wuxie", (pid) => this.wuxieSpec(pid, trickKey, target, user, cancelled, this.wuxiePrompt(trickKey, target, user, cancelled), false));
      for (const pid of askP) if (answers[pid].pass) this.log(`${this.sideName(pid)}不出無懈可擊`, { type: "pass", pid, need: "wuxie" });
      const plays = askP
        .filter((p) => answers[p].cardId)
        .map((p) => ({ c: this.cards[answers[p].cardId], gh: !!answers[p].guhuo }))
        .filter(({ c }) => c.zone === "hand" || c.zone === "equip")
        .sort((a, b) => this.orderIndex(this.heroes[a.c.owner]) - this.orderIndex(this.heroes[b.c.owner]));
      if (!plays.length) break;
      // 照行動順序：第一張生效，其他的退回手牌（不消耗）
      const pid0 = this.heroes[plays[0].c.owner].owner;
      const r = yield* this.playWuxie(plays[0].c, trickKey, target, cancelled, plays[0].gh);
      if (r === null) continue; // 蠱惑被識破：這張不算，再問一次
      lastPid = pid0;
      cancelled = r;
    }
    this.tableClose(tb, cancelled ? "blocked" : "ok");
    if (cancelled) this.wuxieBlocked(trickKey, target);
    return cancelled;
  },
  // 整串無懈結束、錦囊被擋下：iPad 只在這時候唸「無懈可擊，擋下○○」（12-16 使用者）
  wuxieBlocked(trickKey, target) {
    this.log(`無懈可擊，擋下【${this.cardDefs[trickKey].name}】`, { type: "wuxieBlock", hero: target ? target.id : null, trick: trickKey });
  },
  wuxieSpec(pid, trickKey, target, user, cancelled, prompt, aoe) {
    const opts = this.wuxieOptions(pid);
    const guhuo = this.guhuoData(pid, ["wuxie"]);
    return {
      prompt,
      data: { type: "wuxie", trick: trickKey, target: target ? target.id : null, user: user ? user.id : null, cancelled, options: opts, aoe, guhuo },
      def: { pass: true },
      timeout: A.WUXIE_MS,
      validate: (a) => {
        if (!a || a.pass || !a.cardId) return { pass: true };
        if (a.guhuo) return this.guhuoAnswer(guhuo, a);
        if (!opts.some((o) => o.cardId === String(a.cardId))) throw bad("不能出這張牌");
        return { cardId: String(a.cardId) };
      },
      bot: (rng) => (guhuo && rng() < 0.1 ? { cardId: A.pickN(guhuo.cards, 1, rng)[0], guhuo: "wuxie" } : opts.length && rng() < 0.3 ? { cardId: opts[Math.floor(rng() * opts.length)].cardId } : { pass: true }),
    };
  },
  // 南蠻萬箭大彈窗的無懈連鎖（12-16 使用者）：只問「想出的那一方」，一來一往，誰不出就結束
  //  擋下了 → 只問目標的敵方要不要反無懈；被抵銷了 → 只問目標那方要不要再出
  *aoeWuxieChain(trickKey, target, pre, preGh) {
    const nm = `【${this.cardDefs[trickKey].name}】`;
    let last = this.heroes[pre.owner]; // 打出去之後 owner 會清掉，先記
    const tb = this.tableOpen("wuxie", trickKey, null, target, { aoe: true });
    let cancelled = yield* this.playWuxie(pre, trickKey, target, false, preGh);
    if (cancelled === null) {
      this.tableClose(tb, "ok"); // 蠱惑被識破：等於沒出無懈
      return false;
    }
    for (let round = 0; round < 50; round++) {
      const ask = cancelled ? this.pids.find((p) => p !== target.owner) : target.owner;
      if (!ask) break;
      const L = this.heroName(last);
      const prompt = cancelled
        ? `${last === target ? L : `${L} 替 ${this.heroName(target)}`} 用無懈可擊擋下了${nm}，要出無懈可擊抵銷嗎？`
        : `${L}的無懈可擊被抵銷了，你要再出無懈可擊嗎？`;
      const answers = yield this.askAll([ask], "wuxie", (pid) => this.wuxieSpec(pid, trickKey, target, null, cancelled, prompt, true));
      const a = answers[ask];
      const c = a && a.cardId ? this.cards[a.cardId] : null;
      if (!c || (c.zone !== "hand" && c.zone !== "equip")) {
        this.log(`${this.sideName(ask)}不出無懈可擊`, { type: "pass", pid: ask, need: "wuxie" });
        break;
      }
      const by = this.heroes[c.owner];
      const r = yield* this.playWuxie(c, trickKey, target, cancelled, !!a.guhuo);
      if (r === null) continue; // 蠱惑被識破：再問同一方
      cancelled = r;
      if (cancelled) last = by; // last＝目前「擋下錦囊」的那張無懈是誰出的
    }
    this.tableClose(tb, cancelled ? "blocked" : "ok");
    if (cancelled) this.wuxieBlocked(trickKey, target);
    return cancelled;
  },
  // gh：這張是蠱惑聲明的無懈；被識破回傳 null（不算出過）
  *playWuxie(c, trickKey, target, cancelled, gh = false) {
    const by = this.heroes[c.owner];
    const tb = this.tables[this.tables.length - 1];
    if (gh && !(yield* this.guhuoCheck(by, c, "wuxie"))) return null;
    if (tb && tb.kind === "wuxie") this.tableAdd(tb, gh ? { key: "wuxie" } : c, by, gh ? VIA.guhuo : null);
    if (gh) this.toDiscard(c);
    else yield* this.discardPlayed(by, [c]);
    const now = !cancelled;
    yield* this.yinyue(by, gh ? this.virtualCard("wuxie", [c]) : c);
    this.log(`${this.heroName(by)} 打出【無懈可擊】${now ? `，【${this.cardDefs[trickKey].name}】${target ? `對 ${this.heroName(target)} ` : ""}無效` : "，抵消了無懈可擊"}`, { type: "wuxie", hero: by.id, cancelled: now });
    // 無懈可擊也是普通錦囊：集智照樣摸（12-27 使用者）；轉化、蠱惑當無懈也算
    yield* this.trigger("wuxie.use", { hero: by });
    return now;
  },
  // 無懈、救人時的蠱惑選項：{ hero, as:[可以聲明的牌], cards:[能蓋的手牌] }
  guhuoData(pid, as) {
    const x = this.guhuoHero(pid);
    return x ? { hero: x.id, as, cards: x.hand.map((c) => c.id) } : null;
  },
  guhuoAnswer(gh, a) {
    if (!gh || !gh.as.includes(a.guhuo) || !gh.cards.includes(String(a.cardId))) throw bad("現在不能用蠱惑");
    return { cardId: String(a.cardId), guhuo: a.guhuo };
  },
  // 某位玩家現在能出的無懈（手上的無懈＋看破之類能當無懈的牌）
  wuxieOptions(pid) {
    const opts = [];
    for (const x of this.alive()) if (x.owner === pid) for (const c of x.hand) if (c.key === "wuxie") opts.push({ hero: x.id, cardId: c.id });
    for (const x of this.alive())
      if (x.owner === pid) for (const { skill, rule } of this.viewRules(x, "wuxie")) for (const c of this.viewCands(x, rule, "wuxie")) if (!opts.some((o) => o.cardId === c.id)) opts.push({ hero: x.id, cardId: c.id, view: skill });
    return opts;
  },

  // ---------- 南蠻入侵／萬箭齊發：大彈窗（12-16 使用者）----------
  // 1. 照結算順序列出每位目標；巨象、藤甲、不能指定的直接標無效
  // 2. 萬箭：有八卦陣的先自動判定（成功就免出閃）
  // 3. 雙方同時選：自己武將要出哪張殺／閃、要對哪位出無懈（對方武將也可以）
  // 4. 照順序結算：有無懈先打出，再開窗口問反無懈（可一直疊）；選的牌到時候不在手上就算沒出（多的退回、少的無效）
  *aoeTrick(h, k, c, def) {
    const need = k === "nanman" ? "sha" : "shan";
    const hs = k === "nanman" ? this.alive().find((x) => this.hasSkill(x, "huoshou")) : null; // 禍首：傷害都算孟獲造成的
    const rows = [];
    for (const x of this.fromNext(h)) {
      if (!x.alive) continue;
      let immune = null;
      if (k === "nanman" && this.hasSkill(x, "juxiang")) {
        immune = "巨象";
        this.log(`巨象：【南蠻入侵】對 ${this.heroName(x)} 無效`, { type: "info", hero: x.id });
      } else if (!this.canTarget(h, x, k, c)) {
        immune = "無效";
        this.log(`【${def.name}】對 ${this.heroName(x)} 無效`, { type: "info", hero: x.id });
      } else if (x.equip.armor && x.equip.armor.key === "tengjia") {
        immune = "藤甲";
        this.log(`藤甲：【${def.name}】對 ${this.heroName(x)} 無效`, { type: "info", hero: x.id });
      }
      rows.push({ x, immune, bagua: null });
    }
    // 萬箭：八卦陣先判定
    if (need === "shan")
      for (const r of rows) {
        if (r.immune || !r.x.alive || !this.hasBagua(r.x)) continue;
        const j = yield* this.judge(r.x, "八卦陣");
        r.bagua = !!(j && this.isRed(j.card, r.x));
        this.log(r.bagua ? `八卦陣判定紅色，${this.heroName(r.x)} 這次不用出閃` : `八卦陣判定不是紅色，${this.heroName(r.x)} 還是要出閃`, { type: "info", hero: r.x.id, bagua: r.bagua });
      }
    const live = rows.filter((r) => !r.immune && r.x.alive);
    if (!live.length) return;
    const pub = rows.map((r) => ({ hero: r.x.id, immune: r.immune, bagua: r.bagua }));
    const answers = yield this.askAll(this.pids, "aoe", (pid) => {
      // 自己武將能出的牌（一張牌就能出的方法；丈八蛇矛兩張當殺不放進來）
      const resp = {};
      for (const r of live)
        if (r.x.owner === pid && r.bagua !== true) resp[r.x.id] = this.respondWays(r.x, need, { baguaTried: true }).flatMap((w) => (w.way === "guhuo" ? w.cards.map((id) => ({ way: "guhuo", cardId: id })) : w.cardId && ["card", "view", "jijiang"].includes(w.way) ? [w] : []));
      const wx = this.wuxieOptions(pid);
      const guhuo = this.guhuoData(pid, ["wuxie"]);
      const rowIds = live.map((r) => r.x.id);
      return {
        prompt: `${def.name}：照結算順序決定每位要怎麼應對`,
        data: { type: "aoe", trick: k, user: h.id, need, rows: pub, resp, wx, guhuo },
        def: { resp: {}, wx: {} },
        timeout: A.AOE_MS,
        validate: (a) => {
          const out = { resp: {}, wx: {} };
          const used = new Set();
          let ghN = 0;
          const once = () => {
            if (++ghN > 1) throw bad("蠱惑每回合只能用一次");
          };
          const take = (id) => {
            if (used.has(id)) throw bad("同一張牌不能用兩次");
            used.add(id);
          };
          for (const [hid, w] of Object.entries((a && a.resp) || {})) {
            if (!w || !w.cardId) continue;
            const ok = (resp[hid] || []).find((x) => x.cardId === String(w.cardId) && x.way === w.way);
            if (!ok) throw bad("不能出這張牌");
            if (ok.way === "guhuo") once();
            take(ok.cardId);
            out.resp[hid] = { way: ok.way, cardId: ok.cardId };
          }
          for (const [hid, id] of Object.entries((a && a.wx) || {})) {
            if (!id) continue;
            if (!rowIds.includes(hid)) throw bad("這位不用擋");
            if (String(id).startsWith("g:")) {
              // 蠱惑當無懈：寫成 "g:牌"
              const cid = String(id).slice(2);
              if (!guhuo || !guhuo.cards.includes(cid)) throw bad("現在不能用蠱惑");
              once();
              take(cid);
              out.wx[hid] = String(id);
              continue;
            }
            if (!wx.some((o) => o.cardId === String(id))) throw bad("不能出這張無懈");
            take(String(id));
            out.wx[hid] = String(id);
          }
          return out;
        },
        bot: (rng) => {
          const out = { resp: {}, wx: {} };
          const used = new Set();
          for (const [hid, ws] of Object.entries(resp)) {
            const w = ws.find((x) => !used.has(x.cardId) && (x.way !== "guhuo" || rng() < 0.3));
            if (w && rng() < 0.8) {
              used.add(w.cardId);
              out.resp[hid] = { way: w.way, cardId: w.cardId };
            }
          }
          for (const o of wx) {
            if (used.has(o.cardId) || rng() < 0.6) continue;
            const r = live[Math.floor(rng() * live.length)];
            if (out.wx[r.x.id]) continue;
            used.add(o.cardId);
            out.wx[r.x.id] = o.cardId;
          }
          return out;
        },
      };
    });
    const inHandOf = (id, pid) => {
      const cc = this.cards[id];
      return cc && (cc.zone === "hand" || cc.zone === "equip") && this.heroes[cc.owner] && this.heroes[cc.owner].owner === pid && this.heroes[cc.owner].alive;
    };
    for (const r of live) {
      const x = r.x;
      if (!x.alive || !h.alive) continue;
      // 無懈：雙方都有選的話照行動順序第一張生效，其他的退回
      const pre = this.pids
        .map((p) => {
          const v = answers[p].wx[x.id];
          if (!v) return null;
          const gh = v.startsWith("g:");
          const id = gh ? v.slice(2) : v;
          return inHandOf(id, p) && (!gh || this.guhuoReady(this.heroes[this.cards[id].owner])) ? { c: this.cards[id], gh } : null;
        })
        .filter(Boolean)
        .sort((a, b) => this.orderIndex(this.heroes[a.c.owner]) - this.orderIndex(this.heroes[b.c.owner]))[0];
      if (pre && (yield* this.wuxie(k, x, h, { pre: pre.c, gh: pre.gh, aoe: true }))) continue;
      if (!x.alive) continue;
      if (r.bagua === true) continue;
      const w = answers[x.owner] && answers[x.owner].resp[x.id];
      let ok = false;
      if (w && inHandOf(w.cardId, x.owner)) {
        const ways = this.respondWays(x, need, { baguaTried: true });
        if (ways.some((y) => y.way === w.way && (w.way === "guhuo" || y.cardId === w.cardId))) {
          const card = yield* this.applyResponse(x, need, w, ways);
          if (card) {
            ok = true;
            if (need === "sha" && this.turn && this.turn.hero === x) this.turn.shaUsedOrPlayed = true;
            yield* this.yinyue(x, card);
            yield* this.trigger("card.respond.after", { hero: x, need, card });
          } else if (w.way === "guhuo" && x.alive) ok = (yield* this.needCard(x, need, { source: h, card: c, baguaTried: true })).ok; // 蠱惑被識破：還可以出別張
        }
      }
      if (!ok) {
        this.log(`${this.heroName(x)} 不出${NEED_NAME[need]}`, { type: "pass", hero: x.id, need });
        yield* this.damage({ source: hs || h, target: x, n: 1, element: null, card: c });
      }
    }
  },

  // ---------- 傷害 ----------
  // d：{ source, target, n, element(null|fire|thunder), card, viaSha, ignoreArmor, conducted }
  *damage(d) {
    const t = d.target;
    if (!t || !t.alive) return;
    const ctx = Object.assign({ prevented: false }, d);
    // 絕情：張春華造成的傷害都改成失去體力（不觸發受傷時機）
    if (ctx.source && ctx.source.alive && this.hasSkill(ctx.source, "jueqing")) {
      this.log(`絕情：${this.heroName(ctx.source)} 的傷害改為 ${this.heroName(t)} 失去體力`, { type: "skill", hero: ctx.source.id, skill: "jueqing" });
      return yield* this.loseHp(t, ctx.n, "絕情");
    }
    yield* this.trigger("damage.deal.before", ctx);
    if (ctx.prevented || !t.alive) return;
    yield* this.trigger("damage.take.before", ctx);
    if (ctx.prevented || !t.alive) return;
    let n = ctx.n;
    const armor = !ctx.ignoreArmor && t.equip.armor ? t.equip.armor.key : null;
    if (armor === "tengjia" && ctx.element === "fire") {
      n += 1;
      this.log("藤甲：火焰傷害 +1", { type: "mod", hero: t.id });
    }
    if (armor === "baiyin" && n > 1) {
      n = 1;
      this.log("白銀獅子：傷害減為 1 點", { type: "mod", hero: t.id });
    }
    if (armor === "leishen" && ctx.element && n > 1) {
      n = 1;
      this.log("雷神盾：屬性傷害減為 1 點", { type: "mod", hero: t.id });
    }
    ctx.n = n;
    t.hp -= n;
    // 這回合每位武將造成的傷害（武繼）
    if (ctx.source && this.turn) {
      const d = this.turn.dealt || (this.turn.dealt = {});
      d[ctx.source.id] = (d[ctx.source.id] || 0) + n;
    }
    // 這回合受到傷害的人（戰絕）
    if (this.turn) (this.turn.hurt || (this.turn.hurt = [])).push(t.id);
    const el = ctx.element === "fire" ? "火焰" : ctx.element === "thunder" ? "雷電" : "";
    this.log(`${this.heroName(t)} 受到 ${n} 點${el}傷害${ctx.source ? `（來源：${this.heroName(ctx.source)}）` : ""}，體力 ${t.hp}/${t.maxHp}`, {
      type: "damage",
      hero: t.id,
      source: ctx.source ? ctx.source.id : null,
      n,
      element: ctx.element || null,
      // iPad 放火柱用：火攻直接燒到的人（鐵索傳導的不放）
      ...(ctx.card && ctx.card.key === "huogong" && !ctx.conducted ? { fx: "huogong" } : {}),
    });
    // 鐵索連環：橫置的人受到屬性傷害就重置，並把同樣的傷害傳給其他橫置的人
    const conduct = !!ctx.element && t.chained && !ctx.conducted;
    if (ctx.element && t.chained) {
      t.chained = false;
      this.log(`${this.heroName(t)} 從橫置回到正常`, { type: "chain", hero: t.id, chained: false, timing: "role.chain" });
    }
    if (t.hp <= 0) yield* this.dying(t, ctx.source);
    if (t.alive) {
      yield* this.trigger("damage.deal.after", ctx);
      if (t.alive) yield* this.trigger("damage.take.after", ctx);
    }
    if (conduct) {
      for (const o of this.fromNext(t)) {
        if (o.chained && o.alive) yield* this.damage({ source: ctx.source, target: o, n: ctx.n, element: ctx.element, card: ctx.card, conducted: true });
      }
    }
  },

  *recover(h, n, by, viaTao = false) {
    if (!h.alive || n <= 0) return;
    // 救援：主將孫權被其他吳勢力角色用桃救，多回 1 點
    if (viaTao && by && by !== h && h.role === "main" && this.hasSkill(h, "jiuyuan") && this.kingdom(by) === "wu") {
      n += 1;
      this.log("救援：多回復 1 點體力", { type: "skill", hero: h.id, skill: "jiuyuan" });
    }
    const before = h.hp;
    h.hp = Math.min(h.maxHp, h.hp + n);
    if (h.hp === before) return;
    this.log(`${this.heroName(h)} 回復 ${h.hp - before} 點體力，體力 ${h.hp}/${h.maxHp}`, { type: "recover", hero: h.id, n: h.hp - before, by: by ? by.id : null });
    // 不屈：體力回到 1 以上，武將牌上的不屈牌全部棄掉
    if (h.hp > 0 && h.onCard.length) {
      const cs = [...h.onCard];
      cs.forEach((c) => this.toDiscard(c));
      this.log(`${this.heroName(h)} 脫離瀕死，棄掉武將牌上的 ${cs.length} 張不屈牌`, { type: "info", hero: h.id });
    }
    yield* this.trigger("hp.recover.after", { hero: h, by });
  },

  *loseHp(h, n, why) {
    if (!h.alive) return;
    h.hp -= n;
    this.log(`${this.heroName(h)} 失去 ${n} 點體力${why ? `（${why}）` : ""}，體力 ${h.hp}/${h.maxHp}`, { type: "loseHp", hero: h.id, n });
    yield* this.trigger("hp.lose.after", { hero: h });
    if (h.hp <= 0) yield* this.dying(h, null);
  },

  // ---------- 瀕死：任何人可出桃、瀕死者自己可出酒；照行動順序結算，救活後多的牌退回 ----------
  *dying(h, source) {
    if (!h.alive || h.hp > 0) return;
    // 不屈：翻牌堆頂一張放到武將牌上；點數沒重複就不會死亡
    if (this.hasSkill(h, "buqu")) {
      const c = this.drawTop();
      if (c) {
        const dup = h.onCard.some((x) => x.rank === c.rank);
        this.log(`不屈：${this.heroName(h)} 翻出 ${this.cardText(c)}`, { type: "skill", hero: h.id, skill: "buqu" });
        if (!dup) {
          this._put(c, "onCard", h);
          this.log(`點數沒有重複，${this.heroName(h)} 不會死亡（武將牌上 ${h.onCard.length} 張）`, { type: "info", hero: h.id });
          return;
        }
        this._put(c, "discard");
        this.log("點數重複，進入瀕死", { type: "info", hero: h.id });
      }
    }
    this.log(`${this.heroName(h)} 瀕死，需要【桃】`, { type: "dying", hero: h.id, timing: "hp.dying" });
    yield* this.trigger("hp.dying", { hero: h, source });
    // 牌桌：瀕死的人放桌上，桃一張張壓上去（12-20 使用者）
    const tb = h.alive && h.hp <= 0 ? this.tableOpen("rescue", h.key, null, h, { hp: h.hp }) : null;
    for (let round = 0; round < 50 && h.alive && h.hp <= 0; round++) {
      const answers = yield this.askAll(this.pids, "rescue", (pid) => {
        const opts = [];
        for (const x of this.alive())
          if (x.owner === pid)
            for (const c of x.hand) {
              if (c.key === "tao") opts.push({ hero: x.id, cardId: c.id });
              else if (c.key === "jiu" && x === h) opts.push({ hero: x.id, cardId: c.id });
            }
        for (const x of this.alive())
          if (x.owner === pid) for (const { skill, rule } of this.viewRules(x, "tao")) for (const c of this.viewCands(x, rule, "tao")) if (!opts.some((o) => o.cardId === c.id)) opts.push({ hero: x.id, cardId: c.id, view: skill });
        // 完殺：賈詡的回合，只有瀕死的人自己能出桃（別人不能救）
        const ws = this.turn && this.turn.hero.alive && this.hasSkill(this.turn.hero, "wansha");
        if (ws) for (let i = opts.length - 1; i >= 0; i--) if (opts[i].hero !== h.id && opts[i].hero !== this.turn.hero.id) opts.splice(i, 1);
        if (h.owner === pid) for (const { skill, rule } of this.viewRules(h, "jiu")) for (const c of this.viewCands(h, rule, "jiu")) if (!opts.some((o) => o.cardId === c.id)) opts.push({ hero: h.id, cardId: c.id, view: skill });
        // 蠱惑：聲明桃（自己瀕死也可以聲明酒）
        let guhuo = this.guhuoData(pid, ["tao"]);
        if (guhuo && guhuo.hero === h.id) guhuo.as.push("jiu");
        if (guhuo && ws && guhuo.hero !== h.id && guhuo.hero !== this.turn.hero.id) guhuo = null;
        return {
          prompt: `${this.heroName(h)} 瀕死（體力 ${h.hp}），要出【桃】救嗎？`,
          data: { type: "rescue", hero: h.id, hp: h.hp, options: opts, guhuo },
          def: { pass: true },
          timeout: A.RESPOND_MS,
          validate: (a) => {
            if (!a || a.pass || !a.cardId) return { pass: true };
            if (a.guhuo) return this.guhuoAnswer(guhuo, a);
            if (!opts.some((o) => o.cardId === String(a.cardId))) throw bad("不能出這張牌");
            return { cardId: String(a.cardId) };
          },
          bot: (rng) => {
            if (guhuo && this.heroes[guhuo.hero].owner === h.owner && rng() < 0.3) return { cardId: A.pickN(guhuo.cards, 1, rng)[0], guhuo: A.pickN(guhuo.as, 1, rng)[0] };
            const mine = opts.filter((o) => this.heroes[o.hero].owner === h.owner);
            const pool = mine.length ? mine : opts;
            return pool.length && rng() < (mine.length ? 0.85 : 0.1) ? { cardId: pool[Math.floor(rng() * pool.length)].cardId } : { pass: true };
          },
        };
      });
      for (const pid of this.pids) if (answers[pid].pass) this.log(`${this.sideName(pid)}不出桃`, { type: "pass", pid, need: "tao" });
      const plays = this.pids
        .filter((p) => answers[p].cardId)
        .map((p) => ({ c: this.cards[answers[p].cardId], gh: answers[p].guhuo || null }))
        .filter(({ c }) => c.zone === "hand" || c.zone === "equip")
        .sort((a, b) => this.orderIndex(this.heroes[a.c.owner]) - this.orderIndex(this.heroes[b.c.owner]));
      if (!plays.length) break;
      for (const { c, gh } of plays) {
        if (h.hp > 0) break; // 已經救活：後面的牌退回（不消耗）
        const by = this.heroes[c.owner];
        if (gh) {
          if (!(yield* this.guhuoCheck(by, c, gh))) continue; // 被識破：這張不算，下一輪再問
          this.toDiscard(c);
          this.log(`${this.heroName(by)} 對 ${this.heroName(h)} 使用 【${this.cardDefs[gh].name}】（蠱惑）`, { type: "rescue", hero: h.id, by: by.id });
          this.tableAdd(tb, { key: gh }, by, VIA.guhuo);
          yield* this.recover(h, 1, by, gh !== "jiu");
          if (tb) tb.hp = h.hp;
          continue;
        }
        yield* this.discardPlayed(by, [c]);
        this.log(`${this.heroName(by)} 對 ${this.heroName(h)} 使用 ${this.cardText(c)}`, { type: "rescue", hero: h.id, by: by.id, card: c.id });
        const asKey = c.key === "tao" || c.key === "jiu" ? c.key : "tao";
        this.tableAdd(tb, { key: asKey }, by, asKey !== c.key ? "skill" : null);
        yield* this.recover(h, 1, by, c.key !== "jiu");
        if (tb) tb.hp = h.hp;
      }
    }
    this.tableClose(tb, h.alive && h.hp > 0 ? "saved" : "dead");
    if (h.alive && h.hp <= 0) yield* this.die(h, source);
  },

  *die(h, source) {
    h.alive = false;
    this.log(`${this.heroName(h)} 陣亡${source ? `（${this.heroName(source)} 擊殺）` : ""}`, { type: "death", hero: h.id, source: source ? source.id : null, timing: "death" });
    // 行殤：曹丕先拿走陣亡者的牌
    yield* this.trigger("death.cards", { hero: h, source });
    for (const c of this.cardsOf(h, { hand: true, equip: true, judge: true })) this.toDiscard(c);
    for (const c of [...h.onCard, ...(h.tian || []), ...(h.muniu || [])]) this.toDiscard(c);
    // 斷腸：蔡文姬陣亡時，殺死她的角色失去所有技能
    if (this.hasSkill(h, "duanchang") && source && source !== h && source.alive) {
      source.skills = [];
      this.log(`斷腸：${this.heroName(source)} 失去所有技能`, { type: "skill", hero: h.id, skill: "duanchang" });
    }
    h.chained = false;
    yield* this.trigger("death", { hero: h, source, allowDead: false });
    if (this.turn && this.turn.hero === h) this.turn.ended = true;
    if (h.role === "main") throw new GameOver(this.pids.find((p) => p !== h.owner));
    // 打死自己的副將：兇手棄掉所有手牌和裝備（使用者的家規 12-14）
    if (source && source !== h && source.alive && source.owner === h.owner) {
      const all = this.cardsOf(source, { hand: true, equip: true });
      if (all.length) yield* this.discardFrom(source, all, "打死自己的副將");
    }
    // 副將陣亡：主將往前補位
    const m = Object.values(this.heroes).find((x) => x.owner === h.owner && x.role === "main" && x.alive);
    if (m) {
      const { CELLS } = require("./engine");
      m.cell = CELLS[this.sideOf(m)].front;
      this.log(`${this.heroName(m)} 往前補位到前排`, { type: "move", kind: "fill", hero: m.id, timing: "move.fill" });
    }
  },

  // ---------- 判定 ----------
  // 翻牌堆頂一張；判定牌生效前可以被改判（鬼才、鬼道）；回傳 { card, suit, rank }
  *judge(h, reason) {
    const card = this.drawTop();
    if (!card) return null;
    this._put(card, "process");
    this.log(`${this.heroName(h)} 判定（${reason}）：${this.cardText(card)}`, { type: "judge", hero: h.id, card: card.id, reason });
    const ctx = { hero: h, card, reason };
    yield* this.trigger("judge.before", ctx);
    const final = ctx.card;
    const res = { card: final, suit: this.suitOf(final, h), rank: final.rank };
    if (final !== card) this.log(`判定牌改為 ${this.cardText(final)}`, { type: "judge", hero: h.id, card: final.id, reason });
    if (this.beatMs) yield this.beat(this.beatMs); // 等 iPad 演完判定再往下
    if (final.zone === "process") this.toDiscard(final);
    yield* this.trigger("judge.after", Object.assign(ctx, { result: res }));
    return res;
  },

  // 判定類技能的結果（12-18 使用者）：畫面寫「成功・發動剛烈：效果」，語音只唸「發動剛烈」／「剛烈 失敗」
  // type info＋hero＝判定的人：iPad 判定大牌會蓋成功／失敗章
  judgeSkill(x, name, ok, effect) {
    this.log(ok ? `成功・發動${name}：${effect}` : `${name} 判定失敗`, { type: "info", hero: x.id, judgeSkill: name, ok: !!ok });
  },

  // ---------- 延時錦囊 ----------
  hasDelayed(h, key) {
    return h.judge.some((c) => (c.as || c.key) === key);
  },
  placeDelayed(target, card, asKey) {
    this._take(card);
    this._put(card, "judge", target);
    if (asKey && asKey !== card.key) card.as = asKey;
  },
  *resolveDelayed(h, card) {
    const key = card.as || card.key;
    const name = this.cardDefs[key].name;
    this._take(card);
    this._put(card, "process");
    this.log(`${this.heroName(h)} 的判定區：【${name}】`, { type: "delayed", hero: h.id, key });
    const cancelled = yield* this.wuxie(key, h, null);
    if (key === "shandian") {
      if (!cancelled) {
        const j = yield* this.judge(h, "閃電");
        if (j && j.suit === "spade" && j.rank >= 2 && j.rank <= 9) {
          this.toDiscard(card);
          this.log("閃電劈中！", { type: "info", hero: h.id });
          yield* this.damage({ source: null, target: h, n: 3, element: "thunder", card });
          return;
        }
      }
      this.passLightning(h, card);
      return;
    }
    if (!cancelled) {
      const j = yield* this.judge(h, name);
      if (j && key === "lebu" && j.suit !== "heart") {
        this.turn.skip.play = true;
        this.log(`樂不思蜀生效：${this.heroName(h)} 跳過出牌階段`, { type: "info", hero: h.id });
      } else if (j && key === "caomu" && j.suit !== "club") {
        this.turn.caomu = true;
        this.log(`草木皆兵生效：${this.heroName(h)} 抽牌階段少抽一張，結束時距離 1 的角色各摸一張`, { type: "info", hero: h.id });
      } else if (j && key === "bingliang" && j.suit !== "club") {
        this.turn.skip.draw = true;
        this.log(`兵糧寸斷生效：${this.heroName(h)} 跳過抽牌階段`, { type: "info", hero: h.id });
      } else this.log(`【${name}】沒有生效`, { type: "info", hero: h.id });
    }
    this.toDiscard(card);
  },
  // 閃電移到行動順序的下一位（判定區已經有閃電的跳過）
  passLightning(from, card) {
    const next = this.fromNext(from).find((x) => !this.hasDelayed(x, "shandian")) || (from.alive ? from : null);
    if (!next) return this.toDiscard(card);
    this._take(card);
    this._put(card, "judge", next);
    this.log(`閃電移到 ${this.heroName(next)} 的判定區`, { type: "delayed", hero: next.id, key: "shandian" });
  },

  // ---------- 殺 ----------
  // opts：{ counted（算進每回合次數）, fire（朱雀羽扇改火殺）}
  *useSha(user, card, targets, opts = {}) {
    const t = this.turn;
    const mine = t && t.hero === user;
    if (mine && opts.counted) t.shaCount++;
    if (mine) t.shaUsedOrPlayed = true;
    // 連環鎧：記這個出牌階段對誰用過殺
    if (mine && t.phase === "play") {
      t.shaAt = t.shaAt || {};
      for (const x of targets) t.shaAt[x.id] = (t.shaAt[x.id] || 0) + 1;
    }
    const k = card.as || card.key;
    let element = k === "sha_fire" ? "fire" : k === "sha_thunder" ? "thunder" : null;
    if (opts.fire) element = "fire";
    let extra = 0;
    if (mine && t.jiu > 0) {
      extra = t.jiu;
      t.jiu = 0;
    }
    this.log(`${this.heroName(user)} 使用 ${this.cardText(card)}${opts.fire ? "（朱雀羽扇：火殺）" : ""} → ${targets.map((x) => this.heroName(x)).join("、")}${extra ? `（酒：傷害 +${extra}）` : ""}`, {
      type: "use",
      hero: user.id,
      key: "sha",
      targets: targets.map((x) => x.id),
    });
    let shown = opts.shown || null; // 龍吟已經先亮在牌桌上的那一疊：第一個目標接著用，不重播
    for (const target of targets) {
      if (!target.alive || !user.alive) continue;
      const ctx = {
        user,
        target,
        card,
        element,
        extra,
        cancelled: false,
        forceHit: false,
        dodgeNeeded: 1,
        ignoreArmor: !!(user.equip.weapon && user.equip.weapon.key === "qinggang"),
        done: new Set(),
        targets, // 求援：可以再加目標（for…of 會跑到新加的）
      };
      // 成為目標時（流離可能轉走目標；換人就再觸發一次）
      let prev = null;
      for (let g = 0; g < 6 && ctx.target !== prev && !ctx.cancelled; g++) {
        prev = ctx.target;
        yield* this.trigger("card.target", ctx);
      }
      const tg = ctx.target;
      if (ctx.cancelled || !tg.alive || !user.alive) continue;
      const armor = !ctx.ignoreArmor && tg.equip.armor ? tg.equip.armor.key : null;
      if (armor === "renwang" && (card.virtual ? card.color === "black" : this.isBlack(card, user))) {
        this.log(`仁王盾：黑色【殺】對 ${this.heroName(tg)} 無效`, { type: "info", hero: tg.id });
        continue;
      }
      if (armor === "leishen" && element) {
        this.log(`雷神盾：屬性【殺】對 ${this.heroName(tg)} 無效`, { type: "info", hero: tg.id });
        continue;
      }
      if (armor === "tengjia" && !element) {
        this.log(`藤甲：普通【殺】對 ${this.heroName(tg)} 無效`, { type: "info", hero: tg.id });
        continue;
      }
      if (ctx.noDodge) this.log(`這張【殺】不能被【閃】抵消`, { type: "info", hero: tg.id });
      const tb = ctx.noDodge ? null : this.tableOpen("sha", k, user, tg, { need: ctx.dodgeNeeded, ...(shown ? { id: shown.id, face: shown.face } : {}) });
      shown = null;
      const dodged = !ctx.noDodge && (yield* this.needCards(tg, "shan", ctx.dodgeNeeded, { source: user, card, ignoreArmor: ctx.ignoreArmor, table: tb }));
      this.tableClose(tb, dodged ? "dodge" : "hit");
      if (dodged) {
        this.log(`${this.heroName(tg)} 閃過了這張殺`, { type: "dodged", hero: tg.id, timing: "card.dodged" });
        yield* this.trigger("card.dodged", ctx);
        if (!ctx.forceHit) continue;
      }
      const n = 1 + ctx.extra + (user.equip.weapon && user.equip.weapon.key === "guding" && tg.hand.length === 0 ? 1 : 0);
      if (n > 1 + ctx.extra) this.log("古錠刀：目標沒有手牌，傷害 +1", { type: "mod", hero: user.id });
      yield* this.damage({ source: user, target: tg, n, element: ctx.element, card, viaSha: true, ignoreArmor: ctx.ignoreArmor });
    }
    this.finishCard(card);
  },

  // ---------- 銀月槍（12-14 使用者加）：自己回合外，使用或打出黑色牌後，可以指定攻擊範圍內一人出閃，不出就失去 1 點體力 ----------
  *yinyue(h, card) {
    if (!h || !h.alive || !card || !h.equip.weapon || h.equip.weapon.key !== "yinyue") return;
    if (!this.turn || this.turn.hero === h) return;
    const black = card.virtual ? card.color === "black" : this.isBlack(card, h);
    if (!black) return;
    const cands = this.alive().filter((x) => this.inAttackRange(h, x)).map((x) => x.id);
    if (!cands.length) return;
    const a = yield this.ask(h.owner, "skill", A.pickTargets("銀月槍：要指定一人出【閃】嗎？（不出就失去 1 點體力）", cands, { min: 0, max: 1, def: [], data: { hero: h.id, skill: "eq:yinyue" } }));
    if (!a.targets.length) return;
    const x = this.heroes[a.targets[0]];
    this.log(`銀月槍：${this.heroName(h)} 要 ${this.heroName(x)} 出【閃】`, { type: "skill", hero: h.id, skill: "eq:yinyue" });
    const r = yield* this.needCard(x, "shan", { source: h });
    if (!r.ok) yield* this.loseHp(x, 1, "銀月槍");
  },

  // ---------- 決鬥：從目標開始輪流出殺，先不出的人受到 1 點傷害 ----------
  *duel(user, target, card) {
    let cur = target;
    let other = user;
    const tb = this.tableOpen("duel", "juedou", user, target);
    for (let g = 0; g < 200; g++) {
      if (!cur.alive || !other.alive) return this.tableClose(tb, "end");
      // 無雙：跟呂布決鬥的人每次要出兩張殺
      const need = this.hasSkill(other, "wushuang") ? 2 : 1;
      const ok = yield* this.needCards(cur, "sha", need, { source: other, card, table: tb });
      if (!ok) {
        this.tableClose(tb, "lose", { loser: cur.id });
        yield* this.damage({ source: other, target: cur, n: 1, element: null, card });
        return;
      }
      [cur, other] = [other, cur];
    }
    this.tableClose(tb, "end");
  },

  // ---------- 選別人的一張牌（拆、拿、反饋、寒冰劍）：手牌看不到，只能隨機抽 ----------
  *chooseCardOf(chooser, target, { judge = false, prompt = "選一張牌" } = {}) {
    const choices = [];
    if (target.hand.length) choices.push({ v: "hand", label: `手牌（${target.hand.length} 張，隨機）` });
    for (const c of this.cardsOf(target, { hand: false, equip: true, judge })) choices.push({ v: c.id, label: this.cardText(c) });
    if (!choices.length) return null;
    const ans = yield this.ask(chooser.owner, "chooseCard", A.pickOne(`${prompt}（${this.heroName(target)}）`, choices, { data: { target: target.id } }));
    if (ans.v === "hand") return target.hand[Math.floor(this.rng() * target.hand.length)] || null;
    const c = this.cards[ans.v];
    return c && c.owner === target.id ? c : null;
  },
};
