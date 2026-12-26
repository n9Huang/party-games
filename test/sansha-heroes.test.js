// 殺三國：12-11 加的 44 位武將（挑重點技能測）
// 格子：藍主 1、藍副 2 | 紅副 3、紅主 4；行動順序：紅副 → 藍副 → 紅主 → 藍主
const test = require("node:test");
const assert = require("node:assert");
const K = require("./sansha-kit");

const passAll = (e, kind) => {
  for (let i = 0; i < 50 && e.pending && e.pending.kind === kind; i++) e.timeout();
};
const redCard = (e, type) => e.deck.find((c) => e.cardDefs[c.key].type === type && (c.suit === "heart" || c.suit === "diamond"));

// ---------- 標準 ----------
test("關羽・武聖：紅色手牌當殺使用", () => {
  const e = K.battle({ red: ["liubei", "guanyu"], blue: ["lvmeng", "daqiao"] });
  const t = K.give(e, "guanyu", "tao", { suit: "heart" });
  K.play(e, "guanyu");
  const o = K.opt(e, (x) => x.skill === "wusheng");
  assert.ok(o && o.cards.includes(t.id));
  K.act(e, { type: "skill", skill: "wusheng", cards: [t.id], targets: ["daqiao"] });
  assert.equal(K.ask(e).data.type, "respond");
  e.timeout();
  assert.equal(K.hp(e, "daqiao"), 2);
  assert.equal(t.zone, "discard");
});

test("趙雲・龍膽：殺可以當閃打出", () => {
  const e = K.battle({ red: ["liubei", "diaochan"], blue: ["lvmeng", "zhaoyun"] });
  const s = K.give(e, "zhaoyun", "sha");
  const way = (() => {
    const c = K.give(e, "diaochan", "sha");
    K.play(e, "diaochan");
    K.act(e, { type: "card", cardId: c.id, targets: ["zhaoyun"] });
    return K.ask(e).data.ways.find((w) => w.way === "view");
  })();
  assert.equal(way.cardId, s.id);
  K.act(e, { way: "view", cardId: s.id });
  assert.equal(K.hp(e, "zhaoyun"), 4);
  assert.equal(s.zone, "discard");
});

test("華佗・急救：回合外裝備區的紅色牌也能當桃救人", () => {
  const e = K.battle({ red: ["liubei", "huatuo"], blue: ["lvmeng", "daqiao"] });
  const eq = redCard(e, "offHorse") || redCard(e, "weapon");
  K.equip(e, "huatuo", eq.key, { suit: eq.suit, rank: eq.rank });
  e.heroes.liubei.hp = 1;
  K.run(e, e.damage({ source: e.heroes.lvmeng, target: e.heroes.liubei, n: 1 }));
  assert.equal(e.pending.kind, "rescue");
  const opts = K.ask(e, "R").data.options;
  assert.ok(opts.some((o) => o.view === "jijiu"));
  const id = opts.find((o) => o.view === "jijiu").cardId;
  e.answer("R", { cardId: id });
  e.answer("B", { pass: true });
  assert.equal(K.hp(e, "liubei"), 1);
});

test("孫權・制衡：棄任意張牌再摸同樣張數，每回合一次", () => {
  const e = K.battle({ red: ["liubei", "sunquan"], blue: ["lvmeng", "daqiao"] });
  const a = K.give(e, "sunquan", "shan");
  const b = K.give(e, "sunquan", "tao");
  K.play(e, "sunquan");
  K.act(e, { type: "skill", skill: "zhiheng", cards: [a.id, b.id], targets: [] });
  assert.equal(e.heroes.sunquan.hand.length, 2);
  assert.equal(a.zone, "discard");
  assert.ok(!K.opt(e, (x) => x.skill === "zhiheng"));
});

test("陸遜・謙遜：不能成為順手牽羊的目標", () => {
  const e = K.battle({ red: ["liubei", "diaochan"], blue: ["lvmeng", "luxun"] });
  K.give(e, "luxun", "shan");
  const s = K.give(e, "diaochan", "shun");
  K.play(e, "diaochan");
  const o = K.opt(e, (x) => x.cardId === s.id);
  assert.ok(!o || !o.targets.includes("luxun"));
});

test("呂布・無雙：殺要兩張閃", () => {
  const e = K.battle({ red: ["liubei", "lvbu"], blue: ["xuchu", "lvmeng"] });
  const sh = K.give(e, "lvmeng", "shan");
  const c = K.give(e, "lvbu", "sha");
  const full = K.hp(e, "lvmeng");
  K.play(e, "lvbu");
  K.act(e, { type: "card", cardId: c.id, targets: ["lvmeng"] });
  K.act(e, { way: "card", cardId: sh.id });
  assert.equal(K.ask(e).data.type, "respond"); // 還要第二張
  e.timeout();
  assert.equal(K.hp(e, "lvmeng"), full - 1);
});

test("呂布・無雙：兩張閃一次選好，不再問第二次；同一張不能選兩次", () => {
  const e = K.battle({ red: ["liubei", "lvbu"], blue: ["xuchu", "lvmeng"] });
  const a = K.give(e, "lvmeng", "shan");
  const b = K.give(e, "lvmeng", "shan");
  const c = K.give(e, "lvbu", "sha");
  const full = K.hp(e, "lvmeng");
  K.play(e, "lvbu");
  K.act(e, { type: "card", cardId: c.id, targets: ["lvmeng"] });
  assert.equal(K.ask(e).data.left, 2);
  assert.match(K.ask(e).prompt, /2 張【閃】/);
  assert.throws(() => K.act(e, { way: "card", cardId: a.id, more: [{ way: "card", cardId: a.id }] }));
  K.act(e, { way: "card", cardId: a.id, more: [{ way: "card", cardId: b.id }] });
  assert.equal(K.ask(e).data.type, "play");
  assert.equal(K.hp(e, "lvmeng"), full);
  assert.equal(e.heroes.lvmeng.hand.length, 0);
  assert.equal(e.tableView().result, "dodge");
  assert.equal(e.tableView().items.length, 2);
});

test("呂布・無雙：先出一張再問剩下的一張；決鬥的兩張殺也能一次選", () => {
  const e = K.battle({ red: ["liubei", "lvbu"], blue: ["xuchu", "lvmeng"] });
  const a = K.give(e, "lvmeng", "shan");
  const b = K.give(e, "lvmeng", "shan");
  const s1 = K.give(e, "lvmeng", "sha");
  const s2 = K.give(e, "lvmeng", "sha");
  const c = K.give(e, "lvbu", "sha");
  const j = K.give(e, "lvbu", "juedou");
  const full = K.hp(e, "lvmeng");
  K.play(e, "lvbu");
  K.act(e, { type: "card", cardId: c.id, targets: ["lvmeng"] });
  K.act(e, { way: "card", cardId: a.id });
  assert.equal(K.ask(e).data.left, 1);
  K.act(e, { way: "card", cardId: b.id });
  assert.equal(K.hp(e, "lvmeng"), full);
  K.act(e, { type: "card", cardId: j.id, targets: ["lvmeng"] });
  while (K.ask(e).data.type === "wuxie") K.act(e, { pass: true });
  assert.equal(K.ask(e).data.left, 2);
  K.act(e, { way: "card", cardId: s1.id, more: [{ way: "card", cardId: s2.id }] });
  // 輪到呂布出殺：對手沒有無雙，只要一張
  assert.equal(K.ask(e).data.hero, "lvbu");
  assert.equal(K.ask(e).data.left, undefined);
});

test("許褚・裸衣：少抽一張，殺的傷害 +1", () => {
  const e = K.battle({ red: ["liubei", "xuchu"], blue: ["lvmeng", "daqiao"] });
  K.turn(e, "xuchu");
  assert.equal(K.ask(e).data.skill, "luoyi");
  const c = K.give(e, "xuchu", "sha");
  K.act(e, { yes: true });
  assert.equal(e.heroes.xuchu.hand.length, 2);
  K.skipUntil(e, "play");
  K.act(e, { type: "card", cardId: c.id, targets: ["daqiao"] });
  e.timeout();
  assert.equal(K.hp(e, "daqiao"), 1);
});

test("曹操・奸雄：拿走傷害自己的殺", () => {
  const e = K.battle({ red: ["caocao", "diaochan"], blue: ["lvmeng", "daqiao"] });
  const c = K.give(e, "daqiao", "sha");
  e.heroes.caocao.cell = 3;
  e.heroes.diaochan.cell = 4;
  K.play(e, "daqiao");
  K.act(e, { type: "card", cardId: c.id, targets: ["caocao"] });
  e.timeout(); // 不出閃
  assert.equal(K.ask(e).data.skill, "jianxiong");
  K.act(e, { yes: true });
  assert.equal(c.owner, "caocao");
});

test("黃蓋・苦肉：失去 1 點體力摸兩張", () => {
  const e = K.battle({ red: ["liubei", "huanggai"], blue: ["lvmeng", "daqiao"] });
  K.play(e, "huanggai");
  K.act(e, { type: "skill", skill: "kurou", cards: [], targets: [] });
  assert.equal(K.hp(e, "huanggai"), 3);
  assert.equal(e.heroes.huanggai.hand.length, 2);
});

// ---------- 風、火 ----------
test("夏侯淵・神速：跳過判定和抽牌，視為出一張沒有距離限制的殺", () => {
  const e = K.battle({ red: ["liubei", "xiahouyuan"], blue: ["lvmeng", "daqiao"] });
  K.turn(e, "xiahouyuan");
  assert.equal(K.ask(e).data.skill, "shensu");
  K.act(e, { targets: ["lvmeng"] }); // 主將在後排，距離 3
  e.timeout(); // 不出閃
  assert.equal(K.hp(e, "lvmeng"), 3);
  assert.equal(e.heroes.xiahouyuan.hand.length, 0);
});

test("龐統・涅槃：瀕死時棄掉所有牌，摸三張，體力回到 3（限一次）", () => {
  const e = K.battle({ red: ["liubei", "pangtong"], blue: ["lvmeng", "daqiao"] });
  K.give(e, "pangtong", "shan");
  e.heroes.pangtong.hp = 1;
  K.run(e, e.damage({ source: e.heroes.lvmeng, target: e.heroes.pangtong, n: 1 }));
  assert.equal(K.ask(e).data.skill, "niepan");
  K.act(e, { yes: true });
  assert.equal(K.hp(e, "pangtong"), 3);
  assert.equal(e.heroes.pangtong.hand.length, 3);
  assert.ok(e.heroes.pangtong.used1.niepan);
});

test("臥龍・看破：黑色手牌當無懈可擊", () => {
  const e = K.battle({ red: ["liubei", "wolong"], blue: ["lvmeng", "daqiao"] });
  const b = K.give(e, "wolong", "sha", { suit: "spade" });
  const wz = K.give(e, "daqiao", "wuzhong");
  K.play(e, "daqiao");
  K.act(e, { type: "card", cardId: wz.id, targets: [] });
  assert.equal(e.pending.kind, "wuxie");
  assert.ok(K.ask(e, "R").data.options.some((o) => o.cardId === b.id && o.view === "kanpo"));
  e.answer("R", { cardId: b.id });
  e.answer("B", { pass: true });
  passAll(e, "wuxie");
  assert.equal(e.heroes.daqiao.hand.length, 0); // 無中生有被抵消
  assert.equal(b.zone, "discard");
});

test("太史慈・天義：拼點贏了多出一張殺、沒有距離限制；輸了不能出殺", () => {
  const e = K.battle({ red: ["liubei", "taishici"], blue: ["lvmeng", "daqiao"] });
  const hi = K.give(e, "taishici", "sha", { rank: 13 });
  const lo = K.give(e, "daqiao", "shan", { rank: 2 });
  K.play(e, "taishici");
  K.act(e, { type: "skill", skill: "tianyi", cards: [], targets: ["daqiao"] });
  e.answer("R", { cards: [hi.id] });
  e.answer("B", { cards: [lo.id] });
  assert.equal(e.killLimit(e.heroes.taishici), 2);
  assert.equal(e.query("shaNoRange", false, { hero: e.heroes.taishici }), true);
  const e2 = K.battle({ red: ["liubei", "taishici"], blue: ["lvmeng", "daqiao"] });
  const lo2 = K.give(e2, "taishici", "shan", { rank: 2 });
  const hi2 = K.give(e2, "daqiao", "sha", { rank: 13 });
  K.give(e2, "taishici", "sha");
  K.play(e2, "taishici");
  K.act(e2, { type: "skill", skill: "tianyi", cards: [], targets: ["daqiao"] });
  e2.answer("R", { cards: [lo2.id] });
  e2.answer("B", { cards: [hi2.id] });
  assert.equal(e2.killLimit(e2.heroes.taishici), 0);
  assert.ok(!K.opt(e2, (x) => x.type === "card" && e2.isSha(e2.cards[x.cardId])));
});

test("袁紹・亂擊：兩張同花色手牌當萬箭齊發；不同花色不行", () => {
  const e = K.battle({ red: ["liubei", "yuanshao"], blue: ["lvmeng", "daqiao"] });
  const a = K.give(e, "yuanshao", "shan", { suit: "diamond" });
  const b = K.give(e, "yuanshao", "tao", { suit: "diamond" });
  const c = K.give(e, "yuanshao", "sha", { suit: "spade" });
  K.play(e, "yuanshao");
  assert.throws(() => K.act(e, { type: "skill", skill: "luanji", cards: [a.id, c.id], targets: [] }));
  K.act(e, { type: "skill", skill: "luanji", cards: [a.id, b.id], targets: [] });
  assert.ok(K.logHas(e, /亂擊/));
  K.finish(e);
  assert.ok(K.logHas(e, /萬箭齊發/));
});

test("袁紹・血裔：主將時每有一名其他群勢力角色，手牌上限 +2", () => {
  const e = K.battle({ red: ["yuanshao", "diaochan"], blue: ["lvmeng", "daqiao"] });
  assert.equal(e.query("handLimit", 4, { hero: e.heroes.yuanshao }), 6);
});

// 蠱惑（12-23 使用者改）：每名角色的回合限一次，使用或打出都可以；猜錯的人得到【纏怨】
const GH = { red: ["liubei", "yuji"], blue: ["lvmeng", "daqiao"] };
const chan = (e, id) => e.heroes[id].skills.includes("chanyuan");
const useSha = (e, from, to) => {
  const s = K.give(e, from, "sha");
  K.equip(e, from, "fangtian");
  K.play(e, from);
  K.act(e, { type: "card", cardId: s.id, targets: [to] });
};
test("于吉・蠱惑：質疑錯誤的人獲得纏怨，牌照聲明使用", () => {
  const e = K.battle(GH);
  const wz = K.give(e, "yuji", "wuzhong");
  K.play(e, "yuji");
  K.act(e, { type: "skill", skill: "guhuo", cards: [wz.id], targets: [] });
  K.act(e, { v: "wuzhong" });
  assert.deepEqual(K.ask(e).to, ["B"], "只問對方");
  K.act(e, { v: "lvmeng" });
  assert.equal(K.hp(e, "lvmeng"), 4, "不扣體力");
  assert.ok(chan(e, "lvmeng") && !chan(e, "daqiao"));
  passAll(e, "wuxie");
  assert.equal(e.heroes.yuji.hand.length, 2);
  assert.ok(!K.opt(e, (o) => o.skill === "guhuo"), "這個回合用過了");
});
test("于吉・蠱惑：質疑正確，這張牌作廢", () => {
  const e = K.battle(GH);
  const s = K.give(e, "yuji", "shan");
  K.play(e, "yuji");
  K.act(e, { type: "skill", skill: "guhuo", cards: [s.id], targets: [] });
  K.act(e, { v: "wuzhong" });
  K.act(e, { v: "lvmeng" });
  assert.ok(!chan(e, "lvmeng"));
  assert.equal(s.zone, "discard");
  assert.equal(e.heroes.yuji.hand.length, 0);
});
test("于吉・蠱惑：沒人質疑就不翻開，照聲明生效；可以聲明火殺、聲東擊西等", () => {
  const e = K.battle(GH);
  const s = K.give(e, "yuji", "shan");
  K.give(e, "yuji", "shan");
  K.equip(e, "daqiao", "bagua");
  K.play(e, "yuji");
  K.act(e, { type: "skill", skill: "guhuo", cards: [s.id], targets: [] });
  const vs = K.ask(e).data.choices.map((c) => c.v);
  for (const k of ["sha", "sha_fire", "sha_thunder", "wuzhong", "shuiyan", "shengdong", "zengbing"]) assert.ok(vs.includes(k), k);
  assert.ok(!vs.includes("lebu"));
  K.act(e, { v: "wuzhong" });
  K.act(e, { v: "no" });
  passAll(e, "wuxie");
  assert.equal(e.heroes.yuji.hand.length, 3);
  assert.ok(!K.logHas(e, /翻開/));
});
test("于吉・蠱惑：別人回合可以蓋牌當閃；識破後還能再出真的閃", () => {
  const e = K.battle(GH);
  const f = K.give(e, "yuji", "sha");
  const r = K.give(e, "yuji", "shan");
  useSha(e, "lvmeng", "yuji");
  K.skipUntil(e, "respond", "R");
  K.act(e, { way: "guhuo", cardId: f.id });
  assert.deepEqual(K.ask(e).to, ["B"]);
  K.act(e, { v: "daqiao" });
  assert.equal(f.zone, "discard");
  const q = K.ask(e);
  assert.equal(q.kind, "respond");
  assert.ok(!q.data.ways.some((w) => w.way === "guhuo"), "這個回合用過了");
  K.act(e, { way: "card", cardId: r.id });
  assert.equal(K.hp(e, "yuji"), 3);
});
test("于吉・蠱惑：當閃沒人質疑就算閃掉；換下一個人的回合又可以用", () => {
  const e = K.battle(GH);
  const f = K.give(e, "yuji", "sha");
  K.give(e, "yuji", "sha");
  useSha(e, "lvmeng", "yuji");
  K.skipUntil(e, "respond", "R");
  K.act(e, { way: "guhuo", cardId: f.id });
  K.act(e, { v: "no" });
  assert.equal(K.hp(e, "yuji"), 3);
  assert.equal(f.zone, "discard");
  assert.ok(!e.guhuoReady(e.heroes.yuji));
  K.play(e, "daqiao");
  assert.ok(e.guhuoReady(e.heroes.yuji));
});
test("于吉・蠱惑：當無懈擋下錦囊；被識破就沒擋到", () => {
  for (const doubt of ["no", "lvmeng"]) {
    const e = K.battle(GH);
    const f = K.give(e, "yuji", "shan");
    const wz = K.give(e, "lvmeng", "wuzhong");
    K.play(e, "lvmeng");
    K.act(e, { type: "card", cardId: wz.id, targets: [] });
    const q = K.skipUntil(e, "wuxie", "R");
    assert.equal(q.data.guhuo.hero, "yuji");
    e.answer("R", { cardId: f.id, guhuo: "wuxie" });
    K.act(e, { v: doubt });
    passAll(e, "wuxie");
    assert.equal(e.heroes.lvmeng.hand.length, doubt === "no" ? 0 : 2);
    assert.equal(f.zone, "discard");
  }
});
test("于吉・蠱惑：瀕死可以聲明酒救自己、聲明桃救隊友", () => {
  for (const [who, as] of [["yuji", "jiu"], ["liubei", "tao"]]) {
    const e = K.battle(GH);
    const f = K.give(e, "yuji", "shan");
    e.heroes[who].hp = 1;
    useSha(e, "lvmeng", who);
    for (let n = 0; n < 9 && e.pending.kind !== "rescue"; n++) e.timeout();
    const q = K.ask(e, "R");
    assert.deepEqual(q.data.guhuo.as, who === "yuji" ? ["tao", "jiu"] : ["tao"]);
    e.answer("B", { pass: true });
    e.answer("R", { cardId: f.id, guhuo: as });
    K.act(e, { v: "no" });
    assert.equal(K.hp(e, who), 1);
    assert.ok(e.heroes[who].alive);
  }
});
test("于吉・蠱惑：萬箭大彈窗可以當閃或無懈，一次只能一張；識破後再問一次", () => {
  const e = K.battle(GH);
  const a = K.give(e, "yuji", "sha");
  const b = K.give(e, "yuji", "tao");
  const wj = K.give(e, "lvmeng", "wanjian");
  K.play(e, "lvmeng");
  K.act(e, { type: "card", cardId: wj.id, targets: [] });
  const q = K.skipUntil(e, "aoe", "R");
  assert.ok(q.data.resp.yuji.some((w) => w.way === "guhuo" && w.cardId === a.id));
  assert.throws(() => e.answer("R", { resp: { yuji: { way: "guhuo", cardId: a.id } }, wx: { liubei: "g:" + b.id } }));
  e.answer("B", { resp: {}, wx: {} });
  e.answer("R", { resp: { yuji: { way: "guhuo", cardId: a.id } }, wx: {} });
  K.skipUntil(e, "skill", "B");
  K.act(e, { v: "lvmeng" });
  assert.equal(K.skipUntil(e, "respond", "R").data.hero, "yuji");
  K.skipUntil(e, "play");
  assert.equal(K.hp(e, "yuji"), 2);
  assert.equal(K.hp(e, "liubei"), 3);
});
test("于吉・蠱惑：萬箭用蠱惑的無懈幫隊友擋下", () => {
  const e = K.battle(GH);
  const a = K.give(e, "yuji", "sha");
  const wj = K.give(e, "lvmeng", "wanjian");
  K.play(e, "lvmeng");
  K.act(e, { type: "card", cardId: wj.id, targets: [] });
  K.skipUntil(e, "aoe", "R");
  e.answer("B", { resp: {}, wx: {} });
  e.answer("R", { resp: {}, wx: { liubei: "g:" + a.id } });
  K.skipUntil(e, "play");
  assert.equal(K.hp(e, "liubei"), 4);
  assert.equal(K.hp(e, "yuji"), 2);
});
test("纏怨：不能再質疑；兩將都有就不問；體力 1 點時其他技能失效，回血後恢復", () => {
  const e = K.battle(GH);
  const give = (id) => (e.heroes[id].skills = [...e.heroes[id].skills, "chanyuan"]);
  give("lvmeng");
  const s = K.give(e, "yuji", "shan");
  K.play(e, "yuji");
  K.act(e, { type: "skill", skill: "guhuo", cards: [s.id], targets: [] });
  K.act(e, { v: "wuzhong" });
  assert.deepEqual(K.ask(e).data.choices.map((c) => c.v), ["no", "daqiao"]);
  give("daqiao");
  const s2 = K.give(e, "yuji", "shan");
  K.play(e, "yuji");
  K.act(e, { type: "skill", skill: "guhuo", cards: [s2.id], targets: [] });
  K.act(e, { v: "wuzhong" });
  assert.notEqual(K.ask(e).kind, "skill");
  const h = e.heroes.lvmeng;
  assert.ok(e.hasSkill(h, "keji"));
  h.hp = 1;
  assert.ok(!e.hasSkill(h, "keji"));
  assert.ok(e.sourcesOf(h).includes("buji"), "主將的補給不受影響");
  h.hp = 2;
  assert.ok(e.hasSkill(h, "keji"));
});
test("姜維・挑釁：發動時有技能紀錄（iPad 會唸技能名）", () => {
  const e = K.battle({ red: ["liubei", "jiangwei"], blue: ["lvmeng", "daqiao"] });
  K.play(e, "jiangwei");
  const o = K.opt(e, (x) => x.skill === "tiaoxin");
  K.act(e, { type: "skill", skill: "tiaoxin", cards: [], targets: [o.targets[0]] });
  assert.ok(e.logs.some((l) => l.type === "skill" && l.skill === "tiaoxin" && l.hero === "jiangwei"));
});

// ---------- 林、山 ----------
test("賈詡・帷幕：不能成為黑色錦囊的目標", () => {
  const e = K.battle({ red: ["liubei", "diaochan"], blue: ["lvmeng", "jiaxu"] });
  K.give(e, "jiaxu", "shan");
  const c = K.give(e, "diaochan", "chai", { suit: "spade" });
  K.play(e, "diaochan");
  const o = K.opt(e, (x) => x.cardId === c.id);
  assert.ok(!o || !o.targets.includes("jiaxu"));
});

test("賈詡・亂武：其他角色要對最近的人出殺，不出就失去 1 點體力", () => {
  const e = K.battle({ red: ["liubei", "jiaxu"], blue: ["lvmeng", "daqiao"] });
  K.play(e, "jiaxu");
  K.act(e, { type: "skill", skill: "luanwu", cards: [], targets: [] });
  for (let i = 0; i < 10 && e.pending.kind !== "play"; i++) e.timeout();
  assert.equal(K.hp(e, "daqiao"), 2);
  assert.equal(K.hp(e, "liubei"), 3);
  assert.equal(K.hp(e, "lvmeng"), 3);
  assert.ok(!K.opt(e, (x) => x.skill === "luanwu"));
});

test("董卓・肉林：對女性出殺要兩張閃", () => {
  const e = K.battle({ red: ["liubei", "dongzhuo"], blue: ["lvmeng", "daqiao"] });
  const sh = K.give(e, "daqiao", "shan");
  const c = K.give(e, "dongzhuo", "sha");
  K.play(e, "dongzhuo");
  K.act(e, { type: "card", cardId: c.id, targets: ["daqiao"] });
  K.act(e, { way: "card", cardId: sh.id });
  e.timeout();
  assert.equal(K.hp(e, "daqiao"), 2);
});

test("鄧艾・屯田＋急襲：回合外失去牌判定不是紅桃就成為田；田可以當順手牽羊", () => {
  const e = K.battle({ red: ["liubei", "dengai"], blue: ["lvmeng", "daqiao"] });
  const c = K.give(e, "dengai", "shan");
  const j = K.top(e, { suit: "spade" });
  K.run(e, e.discardFrom(e.heroes.dengai, [c], "測試"));
  assert.equal(j.zone, "tian");
  e.heroes.dengai.skills.push("jixi");
  K.give(e, "daqiao", "tao");
  K.play(e, "dengai");
  const o = K.opt(e, (x) => x.skill === "jixi");
  assert.deepEqual(o.cards, [j.id]);
  K.act(e, { type: "skill", skill: "jixi", cards: [j.id], targets: ["daqiao"] });
  passAll(e, "wuxie");
  K.act(e, { v: "hand" });
  assert.equal(e.heroes.daqiao.hand.length, 0);
  assert.equal(e.heroes.dengai.tian.length, 0);
});

test("張郃・巧變：棄一張手牌跳過抽牌，改從別人拿手牌", () => {
  const e = K.battle({ red: ["liubei", "zhanghe"], blue: ["lvmeng", "daqiao"] });
  const mine = K.give(e, "zhanghe", "shan");
  const hers = K.give(e, "daqiao", "tao");
  K.turn(e, "zhanghe");
  assert.equal(K.ask(e).data.skill, "qiaobian");
  K.act(e, { cards: [mine.id] });
  K.act(e, { targets: ["daqiao"] });
  assert.equal(hers.owner, "zhanghe");
  assert.equal(e.heroes.zhanghe.hand.length, 1); // 沒抽牌
});

test("魯肅・締盟：交換兩人手牌，差幾張先棄幾張", () => {
  const e = K.battle({ red: ["liubei", "lusu"], blue: ["lvmeng", "daqiao"] });
  const x = K.give(e, "lusu", "shan");
  const a = K.give(e, "daqiao", "tao");
  K.play(e, "lusu");
  K.act(e, { type: "skill", skill: "dimeng", cards: [], targets: ["daqiao", "liubei"] });
  K.act(e, { cards: [x.id] });
  assert.equal(a.owner, "liubei");
});

test("左慈・化身：選化身武將的一個技能來用", () => {
  const e = K.battle({ red: ["liubei", "zuoci"], blue: ["lvmeng", "daqiao"] });
  const z = e.heroes.zuoci;
  z.huashen = ["guanyu"];
  z.hsSkill = null;
  z.skills = ["huashen", "xinsheng"];
  K.run(e, e.pickHuashen(z, true));
  K.act(e, { v: "guanyu:wusheng" });
  assert.ok(z.skills.includes("wusheng"));
});

// ---------- 一將成名 ----------
test("陳宮・智遲：回合外受傷後，這回合殺對他無效", () => {
  const e = K.battle({ red: ["liubei", "chengong"], blue: ["lvmeng", "daqiao"] });
  K.play(e, "daqiao");
  K.run(e, e.damage({ source: e.heroes.daqiao, target: e.heroes.chengong, n: 1 }));
  e.turn.hero = e.heroes.daqiao;
  assert.equal(e.canTarget(e.heroes.daqiao, e.heroes.chengong, "sha"), false);
});

test("法正・恩怨：傷害來源不給紅桃就失去 1 點體力", () => {
  const e = K.battle({ red: ["liubei", "fazheng"], blue: ["lvmeng", "daqiao"] });
  K.run(e, e.damage({ source: e.heroes.lvmeng, target: e.heroes.fazheng, n: 1 }));
  assert.equal(K.hp(e, "lvmeng"), 3);
});

test("張春華・絕情＋傷逝：造成傷害改為失去體力；手牌少於已損失體力就補", () => {
  const e = K.battle({ red: ["liubei", "zhangchunhua"], blue: ["lvmeng", "daqiao"] });
  K.run(e, e.damage({ source: e.heroes.zhangchunhua, target: e.heroes.daqiao, n: 1 }));
  assert.ok(K.logHas(e, /絕情/));
  assert.equal(K.hp(e, "daqiao"), 2);
  K.run(e, e.damage({ source: e.heroes.lvmeng, target: e.heroes.zhangchunhua, n: 1 }));
  assert.equal(e.heroes.zhangchunhua.hand.length, 1);
});

test("44 位武將的技能都有程式和說明", () => {
  const { SKILLS } = require("../server/games/sansha/skills");
  const TEXT = require("../data/sansha/skill-text.json").skills;
  const HEROES = require("../data/sansha/heroes.json").heroes;
  assert.equal(HEROES.length, 71);
  for (const h of HEROES) for (const s of h.skills) assert.ok(SKILLS[s] && TEXT[s], `${h.name} ${s}`);
});
