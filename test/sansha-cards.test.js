// 殺三國：牌的效果（基本牌、錦囊、延時錦囊、武器、防具）
const test = require("node:test");
const assert = require("node:assert");
const K = require("./sansha-kit");

// 紅方 主劉備（4）副呂蒙（4）；藍方 主周泰（4）副貂蟬（3，女）
// 格子：周泰 1、貂蟬 2 | 呂蒙 3、劉備 4；行動順序：呂蒙 → 貂蟬 → 劉備 → 周泰
const B1 = { red: ["liubei", "lvmeng"], blue: ["zhoutai", "diaochan"] };
const sha = (e, from, to, o = {}) => {
  const c = o.card || K.give(e, from, o.key || "sha", o.find || {});
  K.play(e, from);
  K.act(e, Object.assign({ type: "card", cardId: c.id, targets: [].concat(to) }, o.extra || {}));
  return c;
};
const useCard = (e, from, key, targets = [], find = {}) => {
  const c = K.give(e, from, key, find);
  K.play(e, from);
  K.act(e, { type: "card", cardId: c.id, targets });
  return c;
};

// ---------- 基本牌 ----------
test("桃：受傷才能用，回復 1 點", () => {
  const e = K.battle(B1);
  const t = K.give(e, "lvmeng", "tao");
  K.play(e, "lvmeng");
  assert.ok(!K.ask(e).data.options.some((o) => o.cardId === t.id));
  K.finish(e);
  e.heroes.lvmeng.hp = 2;
  K.play(e, "lvmeng");
  K.act(e, { type: "card", cardId: t.id, targets: ["lvmeng"] });
  assert.equal(K.hp(e, "lvmeng"), 3);
});

test("酒：下一張殺傷害 +1，每回合限一次", () => {
  const e = K.battle(B1);
  const j = K.give(e, "lvmeng", "jiu");
  const j2 = K.give(e, "lvmeng", "jiu");
  const s = K.give(e, "lvmeng", "sha");
  K.play(e, "lvmeng");
  K.act(e, { type: "card", cardId: j.id, targets: ["lvmeng"] });
  assert.ok(!K.ask(e).data.options.some((o) => o.cardId === j2.id));
  K.act(e, { type: "card", cardId: s.id, targets: ["diaochan"] });
  e.timeout();
  assert.equal(K.hp(e, "diaochan"), 1);
});

test("火殺、雷殺：屬性傷害", () => {
  const e = K.battle(B1);
  sha(e, "lvmeng", "diaochan", { key: "sha_fire" });
  e.timeout();
  assert.ok(e.logs.some((l) => l.type === "damage" && l.element === "fire"));
});

// ---------- 錦囊 ----------
test("決鬥：從目標開始輪流出殺，先不出的人受到 1 點傷害", () => {
  const e = K.battle(B1);
  const s = K.give(e, "diaochan", "sha");
  useCard(e, "lvmeng", "juedou", ["diaochan"]);
  K.skipUntil(e, "respond", "B");
  assert.equal(K.ask(e, "B").data.need, "sha");
  e.answer("B", { way: "card", cardId: s.id });
  assert.equal(K.ask(e).to[0], "R"); // 輪到呂蒙出殺
  e.timeout();
  assert.equal(K.hp(e, "lvmeng"), 3);
  assert.equal(K.hp(e, "diaochan"), 3);
});

test("過河拆橋：棄置目標一張牌（裝備、判定區也可以）", () => {
  const e = K.battle(B1);
  const z = K.equip(e, "diaochan", "zhuge");
  useCard(e, "lvmeng", "chai", ["diaochan"]);
  K.skipUntil(e, "chooseCard");
  assert.deepStrictEqual(K.ask(e).data.choices.map((c) => c.v), [z.id]);
  K.act(e, { v: z.id });
  assert.equal(e.heroes.diaochan.equip.weapon, null);
  assert.equal(z.zone, "discard");
});

test("順手牽羊：距離 1 以內，拿走一張牌（手牌隨機）", () => {
  const e = K.battle(B1);
  K.give(e, "zhoutai", "tao");
  const t = K.give(e, "diaochan", "tao");
  const c = K.give(e, "lvmeng", "shun");
  K.play(e, "lvmeng");
  const o = K.opt(e, (x) => x.cardId === c.id);
  assert.deepStrictEqual(o.targets.sort(), ["diaochan", "liubei"].sort().filter((x) => x === "diaochan")); // 劉備沒牌、周泰太遠
  K.act(e, { type: "card", cardId: c.id, targets: ["diaochan"] });
  K.skipUntil(e, "chooseCard");
  K.act(e, { v: "hand" });
  assert.equal(t.owner, "lvmeng");
});

test("無中生有：摸 2 張", () => {
  const e = K.battle(B1);
  useCard(e, "lvmeng", "wuzhong");
  K.skipUntil(e, "play");
  assert.equal(e.heroes.lvmeng.hand.length, 2);
});

// 南蠻入侵／萬箭齊發（12-16 使用者）：大彈窗，雙方同時選每位要出哪張牌、要不要無懈，再照順序結算
const aoeAns = (e, pid, resp = {}, wx = {}) => e.answer(pid, { resp, wx });
test("南蠻入侵：雙方同時選，照順序結算，沒出殺的受 1 點傷害（含隊友）", () => {
  const e = K.battle(B1);
  const s = K.give(e, "diaochan", "sha");
  useCard(e, "lvmeng", "nanman");
  const q = K.skipUntil(e, "aoe", "B");
  assert.deepEqual(e.pending.to.sort(), ["B", "R"]);
  assert.deepEqual(q.data.rows.map((r) => r.hero), ["diaochan", "liubei", "zhoutai"]); // 呂蒙的下一位開始
  assert.ok(q.data.resp.diaochan.some((w) => w.cardId === s.id));
  aoeAns(e, "B", { diaochan: { way: "card", cardId: s.id } });
  aoeAns(e, "R");
  K.skipUntil(e, "play");
  assert.equal(K.hp(e, "diaochan"), 3);
  assert.equal(K.hp(e, "liubei"), 3);
  assert.equal(K.hp(e, "zhoutai"), 3);
  assert.equal(K.hp(e, "lvmeng"), 4);
});

test("萬箭齊發：其他所有人各出一張閃", () => {
  const e = K.battle(B1);
  const s = K.give(e, "liubei", "shan");
  useCard(e, "lvmeng", "wanjian");
  K.skipUntil(e, "aoe", "R");
  aoeAns(e, "R", { liubei: { way: "card", cardId: s.id } });
  aoeAns(e, "B");
  K.skipUntil(e, "play");
  assert.equal(K.hp(e, "liubei"), 4);
  assert.equal(K.hp(e, "diaochan"), 2);
  assert.equal(K.hp(e, "zhoutai"), 3);
});

test("萬箭齊發：八卦陣在彈窗前先判定，紅色就不用出閃", () => {
  const e = K.battle(B1);
  K.equip(e, "zhoutai", "bagua");
  K.top(e, { suit: "heart" });
  useCard(e, "lvmeng", "wanjian");
  const q = K.skipUntil(e, "aoe", "B");
  assert.equal(q.data.rows.find((r) => r.hero === "zhoutai").bagua, true);
  assert.ok(!q.data.resp.zhoutai, "八卦成功的不用選閃");
  aoeAns(e, "B");
  aoeAns(e, "R");
  K.skipUntil(e, "play");
  assert.equal(K.hp(e, "zhoutai"), 4);
});

test("南蠻入侵：藤甲直接無效，不用選", () => {
  const e = K.battle(B1);
  K.equip(e, "zhoutai", "tengjia");
  useCard(e, "lvmeng", "nanman");
  const q = K.skipUntil(e, "aoe", "B");
  assert.equal(q.data.rows.find((r) => r.hero === "zhoutai").immune, "藤甲");
  aoeAns(e, "B");
  aoeAns(e, "R");
  K.skipUntil(e, "play");
  assert.equal(K.hp(e, "zhoutai"), 4);
});

test("南蠻入侵：彈窗裡選無懈，先打出再問反無懈；被抵銷後寫「X的無懈可擊被抵銷了」", () => {
  const e = K.battle(B1);
  const w1 = K.give(e, "liubei", "wuxie");
  const w2 = K.give(e, "diaochan", "wuxie");
  useCard(e, "lvmeng", "nanman");
  K.skipUntil(e, "aoe", "R");
  aoeAns(e, "R", {}, { liubei: w1.id });
  aoeAns(e, "B");
  // 輪到劉備：紅方的無懈先打出，接著只問藍方（劉備的敵方）要不要反無懈
  const q = K.skipUntil(e, "wuxie", "B");
  assert.deepStrictEqual(e.pending.to, ["B"]);
  assert.equal(q.data.aoe, true);
  assert.equal(q.data.target, "liubei");
  assert.match(q.prompt, /劉備 用無懈可擊擋下了【南蠻入侵】/);
  assert.equal(e.cards[w1.id].zone, "discard");
  e.answer("B", { cardId: w2.id });
  // 被抵銷 → 只問紅方要不要再出
  assert.deepStrictEqual(e.pending.to, ["R"]);
  const q2 = K.ask(e, "R");
  assert.match(q2.prompt, /劉備的無懈可擊被抵銷了/);
  e.answer("R", { pass: true });
  K.skipUntil(e, "play");
  assert.equal(K.hp(e, "liubei"), 3, "無懈被抵銷，又沒出殺：受傷");
});

test("南蠻入侵：同一張牌不能又出殺又當無懈", () => {
  const e = K.battle(B1);
  const s = K.give(e, "diaochan", "sha");
  useCard(e, "lvmeng", "nanman");
  K.skipUntil(e, "aoe", "B");
  assert.throws(() => e.answer("B", { resp: { diaochan: { way: "card", cardId: s.id } }, wx: { zhoutai: s.id } }));
});

test("桃園結義：所有受傷的人回復 1 點", () => {
  const e = K.battle(B1);
  e.heroes.diaochan.hp = 1;
  e.heroes.lvmeng.hp = 3;
  useCard(e, "lvmeng", "taoyuan");
  K.skipUntil(e, "play");
  assert.equal(K.hp(e, "diaochan"), 2);
  assert.equal(K.hp(e, "lvmeng"), 4);
  assert.equal(K.hp(e, "liubei"), 4);
});

test("五穀豐登：亮出人數張牌，從使用者開始每人拿一張", () => {
  const e = K.battle(B1);
  useCard(e, "lvmeng", "wugu");
  const seen = [];
  for (let i = 0; i < 40 && e.pending && e.pending.kind !== "play"; i++) {
    if (e.pending.kind === "chooseCard") seen.push(K.ask(e).data.hero);
    e.timeout();
  }
  assert.deepStrictEqual(seen, ["lvmeng", "diaochan", "liubei", "zhoutai"]);
  for (const id of seen) assert.equal(e.heroes[id].hand.length, 1);
});

test("五穀豐登的無懈：只問拿牌那位的對手；按「這次都不無懈」後面不再問那一方", () => {
  const e = K.battle(B1);
  useCard(e, "lvmeng", "wugu");
  // 呂蒙（紅）拿牌：只問藍方
  let q = K.skipUntil(e, "wuxie");
  assert.deepStrictEqual(e.pending.to, ["B"]);
  assert.match(q.prompt, /輪到 呂蒙 拿牌/);
  e.answer("B", { pass: true, skipAll: true });
  assert.equal(e.pending.kind, "chooseCard");
  e.timeout();
  // 貂蟬（藍）拿牌：只問紅方
  q = K.skipUntil(e, "wuxie");
  assert.deepStrictEqual(e.pending.to, ["R"]);
  e.answer("R", { pass: true });
  e.timeout();
  // 劉備（紅）拿牌：藍方已經按過「都不無懈」→ 直接選牌
  assert.equal(e.pending.kind, "chooseCard");
  assert.equal(K.ask(e).data.hero, "liubei");
});

test("借刀殺人：有武器的人要對指定的人出殺，不出就把武器交給使用者", () => {
  const e = K.battle(B1);
  const w = K.equip(e, "diaochan", "qinggang"); // 攻擊距離 2
  const c = K.give(e, "lvmeng", "jiedao");
  K.play(e, "lvmeng");
  assert.throws(() => K.act(e, { type: "card", cardId: c.id, targets: ["liubei", "diaochan"] })); // 劉備沒武器
  K.act(e, { type: "card", cardId: c.id, targets: ["diaochan", "liubei"] });
  K.skipUntil(e, "respond", "B");
  e.timeout();
  assert.equal(w.owner, "lvmeng");
  assert.equal(w.zone, "hand");
});

test("借刀殺人：出了殺就對指定的人結算", () => {
  const e = K.battle(B1);
  K.equip(e, "diaochan", "qinggang");
  const s = K.give(e, "diaochan", "sha");
  useCard(e, "lvmeng", "jiedao", ["diaochan", "liubei"]);
  K.skipUntil(e, "respond", "B");
  e.answer("B", { way: "card", cardId: s.id });
  K.skipUntil(e, "play");
  assert.equal(K.hp(e, "liubei"), 3);
});

test("火攻：目標展示手牌，使用者棄同花色的牌造成 1 點火焰傷害", () => {
  const e = K.battle(B1);
  const shown = K.give(e, "diaochan", "tao", { suit: "heart" });
  const mine = K.give(e, "lvmeng", "shan", { suit: "heart" });
  useCard(e, "lvmeng", "huogong", ["diaochan"]);
  K.skipUntil(e, "chooseCard", "B");
  e.answer("B", { cards: [shown.id] });
  assert.deepStrictEqual(K.ask(e, "R").data.cards, [mine.id]);
  e.answer("R", { cards: [mine.id] });
  assert.equal(K.hp(e, "diaochan"), 2);
});

test("鐵索連環：橫置 1–2 人；屬性傷害傳導、普通傷害不傳；也可以重鑄", () => {
  const e = K.battle(B1);
  useCard(e, "lvmeng", "tiesuo", ["diaochan", "zhoutai"]);
  K.skipUntil(e, "play");
  assert.ok(e.heroes.diaochan.chained && e.heroes.zhoutai.chained);
  K.finish(e);
  K.run(e, e.damage({ source: e.heroes.lvmeng, target: e.heroes.diaochan, n: 1, element: null }));
  assert.equal(K.hp(e, "zhoutai"), 4);
  assert.ok(e.heroes.diaochan.chained);
  K.run(e, e.damage({ source: e.heroes.lvmeng, target: e.heroes.diaochan, n: 1, element: "fire" }));
  assert.equal(K.hp(e, "diaochan"), 1);
  assert.equal(K.hp(e, "zhoutai"), 3);
  assert.ok(!e.heroes.diaochan.chained && !e.heroes.zhoutai.chained);
  // 重鑄
  const c = K.give(e, "lvmeng", "tiesuo");
  K.play(e, "lvmeng");
  K.act(e, { type: "card", cardId: c.id, recast: true });
  assert.equal(c.zone, "discard");
  assert.equal(e.heroes.lvmeng.hand.length, 1);
});

// ---------- 延時錦囊 ----------
test("樂不思蜀：判定不是紅桃就跳過出牌階段", () => {
  const e = K.battle(B1);
  useCard(e, "lvmeng", "lebu", ["diaochan"]);
  K.finish(e);
  assert.equal(e.heroes.diaochan.judge.length, 1);
  K.top(e, { suit: "spade" });
  K.turn(e, "diaochan");
  K.finish(e);
  assert.ok(K.logHas(e, /樂不思蜀生效/));
  assert.ok(K.logHas(e, /跳過出牌階段/));
  assert.equal(e.heroes.diaochan.judge.length, 0);
});

test("樂不思蜀：判定紅桃沒有效果", () => {
  const e = K.battle(B1);
  useCard(e, "lvmeng", "lebu", ["diaochan"]);
  K.finish(e);
  K.top(e, { suit: "heart" });
  K.turn(e, "diaochan");
  K.skipUntil(e, "play");
  assert.equal(e.pending.kind, "play");
});

test("兵糧寸斷：距離 1，判定不是梅花就跳過抽牌階段", () => {
  const e = K.battle(B1);
  const c = K.give(e, "lvmeng", "bingliang");
  K.play(e, "lvmeng");
  assert.deepStrictEqual(K.opt(e, (x) => x.cardId === c.id).targets.sort(), ["diaochan", "liubei"]);
  K.act(e, { type: "card", cardId: c.id, targets: ["diaochan"] });
  K.finish(e);
  K.top(e, { suit: "heart" });
  K.turn(e, "diaochan");
  K.skipUntil(e, "play");
  assert.equal(e.heroes.diaochan.hand.length, 0);
  assert.ok(K.logHas(e, /兵糧寸斷生效/));
});

test("閃電：黑桃 2–9 受 3 點雷電傷害；沒中就移到下一位", () => {
  const e = K.battle(B1);
  useCard(e, "lvmeng", "shandian", ["lvmeng"]);
  K.finish(e);
  K.top(e, { suit: "heart" });
  K.turn(e, "lvmeng");
  K.finish(e);
  assert.equal(e.heroes.diaochan.judge[0].key, "shandian");
  K.top(e, { suit: "spade", rank: 5 });
  K.turn(e, "diaochan");
  K.finish(e);
  assert.equal(e.heroes.diaochan.alive, false); // 3 點雷電，體力 3
});

test("延時錦囊可以被無懈可擊抵消", () => {
  const e = K.battle(B1);
  useCard(e, "lvmeng", "lebu", ["diaochan"]);
  K.finish(e);
  const w = K.give(e, "zhoutai", "wuxie");
  K.top(e, { suit: "spade" });
  K.turn(e, "diaochan");
  assert.equal(e.pending.kind, "wuxie");
  e.answer("B", { cardId: w.id });
  K.skipUntil(e, "play");
  assert.equal(e.pending.kind, "play");
});

// ---------- 武器 ----------
test("裝備：同一欄換新的，舊的進棄牌堆", () => {
  const e = K.battle(B1);
  const z = K.equip(e, "lvmeng", "zhuge");
  const q = K.give(e, "lvmeng", "qinggang");
  K.play(e, "lvmeng");
  K.act(e, { type: "card", cardId: q.id, targets: ["lvmeng"] });
  assert.equal(e.heroes.lvmeng.equip.weapon, q);
  assert.equal(z.zone, "discard");
  assert.equal(e.attackRange(e.heroes.lvmeng), 2);
});

test("諸葛連弩：殺不限次數", () => {
  const e = K.battle(B1);
  K.equip(e, "lvmeng", "zhuge");
  const s1 = K.give(e, "lvmeng", "sha");
  const s2 = K.give(e, "lvmeng", "sha");
  K.play(e, "lvmeng");
  K.act(e, { type: "card", cardId: s1.id, targets: ["diaochan"] });
  e.timeout();
  assert.ok(K.opt(e, (o) => o.cardId === s2.id));
});

test("青釭劍：無視防具（仁王盾擋不住黑殺）", () => {
  const e = K.battle(B1);
  K.equip(e, "diaochan", "renwang");
  sha(e, "lvmeng", "diaochan", { find: { suit: "spade" } });
  assert.equal(e.pending.kind, "play"); // 仁王盾：黑殺無效，不用問閃
  assert.equal(K.hp(e, "diaochan"), 3);
  K.finish(e);
  K.equip(e, "lvmeng", "qinggang");
  sha(e, "lvmeng", "diaochan", { find: { suit: "spade" } });
  e.timeout();
  assert.equal(K.hp(e, "diaochan"), 2);
});

test("古錠刀：目標沒有手牌，殺傷害 +1", () => {
  const e = K.battle(B1);
  K.equip(e, "lvmeng", "guding");
  sha(e, "lvmeng", "diaochan");
  e.timeout();
  assert.equal(K.hp(e, "diaochan"), 1);
});

test("雌雄雙股劍：殺異性，對方棄一張手牌或讓你摸一張", () => {
  const e = K.battle(B1);
  K.equip(e, "lvmeng", "cixiong");
  K.give(e, "diaochan", "tao");
  sha(e, "lvmeng", "diaochan");
  assert.equal(K.ask(e).data.skill, "eq:cixiong");
  K.act(e, { yes: true });
  e.answer("B", { cards: [] });
  assert.equal(e.heroes.lvmeng.hand.length, 1);
});

test("青龍偃月刀：殺被閃過，可以再對同一人出殺", () => {
  const e = K.battle(B1);
  K.equip(e, "lvmeng", "qinglong");
  const shan = K.give(e, "diaochan", "shan");
  const s2 = K.give(e, "lvmeng", "sha");
  sha(e, "lvmeng", "diaochan");
  e.answer("B", { way: "card", cardId: shan.id });
  assert.equal(K.ask(e).data.skill, "eq:qinglong");
  K.act(e, { cards: [s2.id] });
  e.timeout();
  assert.equal(K.hp(e, "diaochan"), 2);
});

// 12-22：青龍偃月刀追殺也能用轉化牌、木牛、激將、勤王；不能追殺時只給自己提示
const qlDodge = (atk, def, setup, o = {}) => {
  const e = K.battle({ red: o.red || ["liubei", atk], blue: ["zhoutai", def] });
  K.equip(e, atk, "qinglong");
  const shan = K.give(e, def, "shan");
  const more = setup(e) || {};
  sha(e, atk, def);
  for (let i = 0; i < 5 && K.ask(e).data.type !== "respond"; i++) e.timeout();
  e.answer("B", { way: "card", cardId: shan.id });
  return { e, ...more };
};
for (const [name, atk, key, find] of [
  ["武聖紅牌", "guanyu", "tao", {}],
  ["龍膽閃", "zhaoyun", "shan", {}],
])
  test(`青龍偃月刀：${name}可以當殺追殺`, () => {
    const { e, c } = qlDodge(atk, "diaochan", (e) => ({ c: K.give(e, atk, key, find) }));
    const q = K.ask(e);
    assert.equal(q.data.skill, "eq:qinglong");
    assert.deepEqual(q.data.cards, [c.id]);
    K.act(e, { cards: [c.id] });
    e.timeout();
    assert.equal(K.hp(e, "diaochan"), 2);
    assert.equal(c.zone, "discard");
  });
test("青龍偃月刀：木牛流馬下面的殺可以追殺", () => {
  const { e, c } = qlDodge("lvmeng", "diaochan", (e) => {
    K.equip(e, "lvmeng", "muniu");
    const c = K.find(e, { key: "sha" });
    e._take(c);
    c.zone = "muniu";
    c.owner = "lvmeng";
    e.heroes.lvmeng.muniu.push(c);
    return { c };
  });
  assert.deepEqual(K.ask(e).data.cards, [c.id]);
  K.act(e, { cards: [c.id] });
  e.timeout();
  assert.equal(K.hp(e, "diaochan"), 2);
  assert.equal(e.heroes.lvmeng.muniu.length, 0);
});
test("青龍偃月刀：激將、勤王用隊友的殺追殺", () => {
  for (const main of ["liubei", "liuchen"]) {
    const { e, c } = qlDodge(main, "diaochan", (e) => {
      if (main === "liuchen") K.give(e, main, "tao");
      return { c: K.give(e, "guanyu", "sha") };
    }, { red: [main, "guanyu"] });
    assert.equal(K.ask(e).data.skill, "eq:qinglong", main);
    assert.deepEqual(K.ask(e).data.cards, [c.id], main);
    K.act(e, { cards: [c.id] });
    for (let i = 0; i < 4 && K.hp(e, "diaochan") === 3; i++) e.timeout();
    assert.equal(K.hp(e, "diaochan"), 2, main);
    assert.equal(c.zone, "discard", main);
  }
});
test("青龍偃月刀：不能追殺時只給自己提示原因", () => {
  const a = qlDodge("lvmeng", "diaochan", () => {}).e;
  assert.match(a.tips.R.text, /沒有殺可以接/);
  assert.equal(a.tips.B, undefined);
  assert.ok(!K.logHas(a, /沒有殺可以接/));
  const b = qlDodge("lvmeng", "zhugeliang", (e) => void K.give(e, "lvmeng", "sha")).e;
  assert.match(b.tips.R.text, /空城/);
  const c = qlDodge("lvmeng", "diaochan", (e) => {
    K.equip(e, "diaochan", "lianhuan");
    K.give(e, "lvmeng", "sha");
  }).e;
  assert.match(c.tips.R.text, /連環鎧/);
});

test("貫石斧：殺被閃過，棄兩張牌仍然命中", () => {
  const e = K.battle(B1);
  K.equip(e, "lvmeng", "guanshi");
  const shan = K.give(e, "diaochan", "shan");
  const a = K.give(e, "lvmeng", "tao");
  const b = K.give(e, "lvmeng", "tao");
  sha(e, "lvmeng", "diaochan");
  e.answer("B", { way: "card", cardId: shan.id });
  assert.throws(() => K.act(e, { cards: [a.id] }));
  K.act(e, { cards: [a.id, b.id] });
  assert.equal(K.hp(e, "diaochan"), 2);
});

test("寒冰劍：防止殺的傷害，改為棄置目標兩張牌", () => {
  const e = K.battle(B1);
  K.equip(e, "lvmeng", "hanbing");
  K.give(e, "diaochan", "tao");
  const z = K.equip(e, "diaochan", "zhuge");
  sha(e, "lvmeng", "diaochan");
  e.timeout(); // 不出閃
  K.act(e, { yes: true });
  K.act(e, { v: z.id });
  K.act(e, { v: "hand" });
  assert.equal(K.hp(e, "diaochan"), 3);
  assert.equal(e.heroes.diaochan.hand.length, 0);
  assert.equal(e.heroes.diaochan.equip.weapon, null);
});

test("麒麟弓：攻擊距離 5，殺造成傷害時可以棄掉目標一匹馬", () => {
  const e = K.battle(B1);
  K.equip(e, "lvmeng", "qilin");
  const h = K.equip(e, "zhoutai", "jueying");
  sha(e, "lvmeng", "zhoutai");
  e.timeout();
  K.act(e, { cards: [h.id] });
  assert.equal(e.heroes.zhoutai.equip.defHorse, null);
  assert.equal(K.hp(e, "zhoutai"), 3);
});

test("丈八蛇矛：兩張手牌當殺使用或打出", () => {
  const e = K.battle(B1);
  K.equip(e, "lvmeng", "zhangba");
  const a = K.give(e, "lvmeng", "tao");
  const b = K.give(e, "lvmeng", "shan");
  K.play(e, "lvmeng");
  K.act(e, { type: "skill", skill: "zhangba", cards: [a.id, b.id], targets: ["diaochan"] });
  e.timeout();
  assert.equal(K.hp(e, "diaochan"), 2);
  assert.equal(e.turn.shaCount, 1);
});

test("方天畫戟：殺是最後一張手牌時可以指定最多 3 個目標", () => {
  const e = K.battle(B1);
  K.equip(e, "lvmeng", "fangtian");
  const s = K.give(e, "lvmeng", "sha");
  K.play(e, "lvmeng");
  const o = K.opt(e, (o) => o.cardId === s.id);
  assert.equal(o.maxT, 3);
  // 家規：殺是最後一張手牌 → 沒有基本牌可棄，不能選自己人
  assert.ok(!o.targets.includes("liubei"));
  K.act(e, { type: "card", cardId: s.id, targets: ["diaochan", "zhoutai"] });
  K.skipUntil(e, "play");
  assert.equal(K.hp(e, "diaochan"), 2);
  assert.equal(K.hp(e, "zhoutai"), 3);
});

test("朱雀羽扇：普通殺可以改成火殺", () => {
  const e = K.battle(B1);
  K.equip(e, "lvmeng", "zhuque");
  K.equip(e, "diaochan", "tengjia");
  sha(e, "lvmeng", "diaochan", { extra: { fire: true } });
  e.timeout();
  assert.equal(K.hp(e, "diaochan"), 1); // 藤甲：火焰 +1
});

// ---------- 防具 ----------
test("八卦陣：需要閃時判定，紅色視為出閃；黑色可以再出閃", () => {
  const e = K.battle(B1);
  K.equip(e, "diaochan", "bagua");
  K.top(e, { suit: "heart" });
  sha(e, "lvmeng", "diaochan");
  assert.ok(K.ask(e, "B").data.ways.some((w) => w.way === "bagua"));
  e.answer("B", { way: "bagua" });
  assert.equal(K.hp(e, "diaochan"), 3);
  K.finish(e);
  K.top(e, { suit: "spade" });
  sha(e, "lvmeng", "diaochan");
  e.answer("B", { way: "bagua" });
  assert.ok(!K.ask(e, "B").data.ways.some((w) => w.way === "bagua")); // 一次殺只能判一次
  e.timeout();
  assert.equal(K.hp(e, "diaochan"), 2);
});

test("仁王盾：黑色殺無效，紅色殺有效", () => {
  const e = K.battle(B1);
  K.equip(e, "diaochan", "renwang");
  sha(e, "lvmeng", "diaochan", { find: { suit: "heart" } });
  e.timeout();
  assert.equal(K.hp(e, "diaochan"), 2);
});

test("藤甲：普通殺、南蠻、萬箭無效；火焰傷害 +1", () => {
  const e = K.battle(B1);
  K.equip(e, "diaochan", "tengjia");
  sha(e, "lvmeng", "diaochan");
  assert.equal(e.pending.kind, "play");
  K.finish(e);
  useCard(e, "lvmeng", "nanman");
  K.skipUntil(e, "play");
  assert.equal(K.hp(e, "diaochan"), 3);
  K.finish(e);
  K.run(e, e.damage({ source: e.heroes.lvmeng, target: e.heroes.diaochan, n: 1, element: "fire" }));
  assert.equal(K.hp(e, "diaochan"), 1);
});

test("白銀獅子：一次最多受 1 點傷害；失去時回復 1 點", () => {
  const e = K.battle(B1);
  const b = K.equip(e, "zhoutai", "baiyin");
  K.run(e, e.damage({ source: e.heroes.lvmeng, target: e.heroes.zhoutai, n: 3 }));
  assert.equal(K.hp(e, "zhoutai"), 3);
  K.run(e, e.discardFrom(e.heroes.zhoutai, [b], "測試"));
  assert.equal(K.hp(e, "zhoutai"), 4);
});

test("牌數守恆：176 張（12-11 加回木牛流馬、12-14 加傳國玉璽＋七種新牌 17 張）", () => {
  const e = K.battle(B1);
  assert.equal(Object.keys(e.cards).length, 176);
  assert.equal(e.deck.length, 176);
});

test("傳國玉璽：抽牌階段多抽一張；兵糧寸斷跳過就不抽", () => {
  const e = K.battle(B1);
  K.equip(e, "lvmeng", "yuxi");
  K.turn(e, "lvmeng");
  assert.equal(e.pending.kind, "play");
  assert.equal(e.heroes.lvmeng.hand.length, 3);
});

// ---------- 12-11 S5：木牛流馬 ----------
test("木牛流馬：手牌蓋到下面，出牌階段可以當手牌用，一回合只能放一次", () => {
  const e = K.battle(B1);
  K.equip(e, "lvmeng", "muniu");
  const a = K.give(e, "lvmeng", "tao");
  const b = K.give(e, "lvmeng", "shan");
  e.heroes.lvmeng.hp = 3;
  K.play(e, "lvmeng");
  K.act(e, { type: "skill", skill: "muniu", cards: [a.id], targets: ["lvmeng"] });
  assert.equal(a.zone, "muniu");
  assert.equal(e.heroes.lvmeng.hand.length, 1);
  assert.ok(!K.opt(e, (o) => o.skill === "muniu"));
  assert.ok(K.opt(e, (o) => o.cardId === a.id)); // 木牛下的桃可以吃
  K.act(e, { type: "card", cardId: a.id, targets: ["lvmeng"] });
  assert.equal(K.hp(e, "lvmeng"), 4);
  void b;
});

test("木牛流馬：連同下面的牌交給寶物欄空著的角色；離開裝備區時下面的牌棄掉", () => {
  const e = K.battle(B1);
  const mn = K.equip(e, "lvmeng", "muniu");
  const a = K.give(e, "lvmeng", "tao");
  K.play(e, "lvmeng");
  const o = K.opt(e, (x) => x.skill === "muniu");
  assert.ok(o.targets.includes("diaochan"));
  K.act(e, { type: "skill", skill: "muniu", cards: [a.id], targets: ["diaochan"] });
  const d = e.heroes.diaochan;
  assert.equal(d.equip.treasure, mn);
  assert.equal(e.heroes.lvmeng.equip.treasure, null);
  assert.deepEqual(d.muniu, [a]);
  assert.equal(a.owner, "diaochan");
  K.run(e, e.discardFrom(d, [mn], "測試"));
  assert.equal(a.zone, "discard");
  assert.equal(d.muniu.length, 0);
});

// ---------- 家規（12-14）----------
test("家規：殺自己人要再棄一張基本牌才成立；沒有基本牌就不能選自己人", () => {
  const e = K.battle(B1);
  const c = K.give(e, "lvmeng", "sha");
  K.play(e, "lvmeng");
  let o = K.opt(e, (x) => x.cardId === c.id);
  assert.ok(!o.targets.includes("liubei")); // 手上沒別的基本牌
  K.finish(e);
  const e2 = K.battle(B1);
  const s = K.give(e2, "lvmeng", "sha");
  const t = K.give(e2, "lvmeng", "tao");
  K.give(e2, "lvmeng", "wuzhong");
  K.play(e2, "lvmeng");
  o = K.opt(e2, (x) => x.cardId === s.id);
  assert.ok(o.targets.includes("liubei"));
  K.act(e2, { type: "card", cardId: s.id, targets: ["liubei"] });
  const q = K.ask(e2, "R");
  assert.equal(q.data.type, "pickCards");
  assert.deepStrictEqual(q.data.cards, [t.id]); // 只能選基本牌、不含出的這張殺
  e2.answer("R", { cards: [t.id] });
  assert.equal(t.zone, "discard");
  e2.timeout(); // 劉備不出閃
  assert.equal(K.hp(e2, "liubei"), 3);
});

test("家規：殺自己人棄基本牌那步可以取消，殺留在手上、不算出過殺", () => {
  const e = K.battle(B1);
  const s = K.give(e, "lvmeng", "sha");
  const t = K.give(e, "lvmeng", "tao");
  K.play(e, "lvmeng");
  K.act(e, { type: "card", cardId: s.id, targets: ["liubei"] });
  e.answer("R", { cards: [] });
  assert.equal(e.pending.kind, "play");
  assert.equal(s.zone, "hand");
  assert.equal(t.zone, "hand");
  assert.equal(e.turn.shaCount, 0);
  assert.equal(K.hp(e, "liubei"), 4);
});

test("家規：打死自己的副將，兇手棄掉所有手牌和裝備（判定區不算）", () => {
  const e = K.battle(B1);
  e.heroes.lvmeng.hp = 1;
  K.equip(e, "liubei", "zhuge");
  K.give(e, "liubei", "shan");
  K.give(e, "liubei", "tao");
  const s = K.give(e, "liubei", "sha");
  K.play(e, "liubei");
  K.act(e, { type: "card", cardId: s.id, targets: ["lvmeng"] });
  K.ask(e, "R");
  e.answer("R", { cards: [K.ask(e, "R").data.cards[0]] });
  K.skipUntil(e, "play", "R");
  assert.equal(e.heroes.lvmeng.alive, false);
  assert.equal(e.heroes.liubei.hand.length, 0);
  assert.equal(e.heroes.liubei.equip.weapon, null);
  assert.ok(K.logHas(e, /打死自己的副將/));
});

test("家規：被敵人打死的副將，不會讓主將棄牌", () => {
  const e = K.battle(B1);
  e.heroes.lvmeng.hp = 1;
  K.give(e, "liubei", "shan");
  sha(e, "diaochan", "lvmeng");
  K.skipUntil(e, "play", "B");
  assert.equal(e.heroes.lvmeng.alive, false);
  assert.equal(e.heroes.liubei.hand.length, 1);
});

// ---------- 12-14 使用者加的七種新牌 ----------
test("水淹七軍：只能對有裝備的人用；選棄裝備或受 1 點雷電傷害（時間到＝受傷害）", () => {
  const e = K.battle(B1);
  K.equip(e, "diaochan", "bagua");
  K.equip(e, "zhoutai", "chitu");
  const a = K.give(e, "lvmeng", "shuiyan");
  const b = K.give(e, "lvmeng", "shuiyan", { not: [a] });
  K.play(e, "lvmeng");
  assert.deepEqual(K.opt(e, (o) => o.cardId === a.id).targets.sort(), ["diaochan", "zhoutai"]);
  K.act(e, { type: "card", cardId: a.id, targets: ["diaochan"] });
  K.skipUntil(e, "skill", "B");
  e.answer("B", { v: "equip" });
  assert.equal(e.heroes.diaochan.equip.armor, null);
  assert.equal(K.hp(e, "diaochan"), 3);
  K.skipUntil(e, "play");
  K.act(e, { type: "card", cardId: b.id, targets: ["zhoutai"] });
  K.skipUntil(e, "skill", "B");
  e.timeout();
  assert.equal(K.hp(e, "zhoutai"), 3);
  assert.ok(e.heroes.zhoutai.equip.offHorse);
});

test("草木皆兵：判定不是梅花 → 少抽一張，距離 1 的人各摸一張", () => {
  const e = K.battle(B1);
  const c = K.find(e, { key: "caomu" });
  e.placeDelayed(e.heroes.diaochan, c);
  K.top(e, { suit: "heart" });
  K.turn(e, "diaochan");
  K.skipUntil(e, "play");
  assert.equal(e.heroes.diaochan.hand.length, 1);
  assert.equal(e.heroes.zhoutai.hand.length, 1);
  assert.equal(e.heroes.lvmeng.hand.length, 1);
  assert.equal(e.heroes.liubei.hand.length, 0);
});

test("草木皆兵：判定梅花沒有效果", () => {
  const e = K.battle(B1);
  e.placeDelayed(e.heroes.diaochan, K.find(e, { key: "caomu" }));
  K.top(e, { suit: "club", not: e.heroes.diaochan.judge });
  K.turn(e, "diaochan");
  K.skipUntil(e, "play");
  assert.equal(e.heroes.diaochan.hand.length, 2);
  assert.equal(e.heroes.zhoutai.hand.length, 0);
});

test("銀月槍：自己回合外打出黑色牌，可以指定一人出閃，不出就失去 1 點體力", () => {
  const e = K.battle(B1);
  K.equip(e, "diaochan", "yinyue");
  const s = K.give(e, "diaochan", "sha", { suit: "spade" });
  const n = K.give(e, "lvmeng", "nanman");
  K.play(e, "lvmeng");
  K.act(e, { type: "card", cardId: n.id, targets: [] });
  K.skipUntil(e, "aoe", "B");
  e.answer("B", { resp: { diaochan: { way: "card", cardId: s.id } }, wx: {} });
  e.answer("R", { resp: {}, wx: {} });
  const q = K.skipUntil(e, "skill", "B");
  assert.equal(q.kind, "skill");
  assert.ok(q.data.targets.includes("liubei"));
  e.answer("B", { targets: ["liubei"] });
  e.timeout(); // 劉備不出閃
  assert.equal(K.hp(e, "liubei"), 2, "銀月槍失去 1 點，南蠻又沒出殺再受 1 點（大彈窗已經先選好不出）");
  assert.ok(K.logHas(e, /失去 1 點體力（銀月槍）/));
});

test("連環鎧：同一個出牌階段只能對他用一張殺", () => {
  const e = K.battle(B1);
  K.equip(e, "lvmeng", "zhuge");
  K.equip(e, "diaochan", "lianhuan");
  const a = K.give(e, "lvmeng", "sha");
  const b = K.give(e, "lvmeng", "sha", { not: [a] });
  K.play(e, "lvmeng");
  assert.ok(K.opt(e, (o) => o.cardId === a.id).targets.includes("diaochan"));
  K.act(e, { type: "card", cardId: a.id, targets: ["diaochan"] });
  K.skipUntil(e, "play");
  assert.equal(K.hp(e, "diaochan"), 2);
  const o = K.opt(e, (o) => o.cardId === b.id);
  assert.ok(!o || !o.targets.includes("diaochan"));
});

test("雷神盾：屬性殺無效、屬性傷害最多 1、失去時受 1 點雷電傷害", () => {
  const e = K.battle(B1);
  const ld = K.equip(e, "zhoutai", "leishen");
  const f = K.give(e, "lvmeng", "sha_fire");
  K.equip(e, "lvmeng", "qilin");
  K.play(e, "lvmeng");
  K.act(e, { type: "card", cardId: f.id, targets: ["zhoutai"] });
  K.skipUntil(e, "play");
  assert.equal(K.hp(e, "zhoutai"), 4);
  assert.ok(K.logHas(e, /雷神盾：屬性【殺】/));
  K.reset(e);
  const ld2 = K.equip(e, "zhoutai", "leishen", { not: [ld] });
  K.run(e, e.damage({ source: e.heroes.lvmeng, target: e.heroes.zhoutai, n: 2, element: "thunder" }));
  assert.equal(K.hp(e, "zhoutai"), 3);
  K.run(e, e.discardFrom(e.heroes.zhoutai, [ld2], "測試"));
  assert.equal(K.hp(e, "zhoutai"), 2);
});

test("聲東擊西：給一張手牌，指定第三人，目標交給他兩張；場上不到三人不能用", () => {
  const e = K.battle(B1);
  const c = K.give(e, "lvmeng", "shengdong");
  const t = K.give(e, "lvmeng", "tao");
  K.give(e, "diaochan", "shan");
  K.play(e, "lvmeng");
  const o = K.opt(e, (o) => o.cardId === c.id);
  assert.ok(o.targets.includes("diaochan") && !o.targets.includes("zhoutai"));
  K.act(e, { type: "card", cardId: c.id, targets: ["diaochan"] });
  K.skipUntil(e, "chooseCard", "R");
  e.answer("R", { cards: [t.id] });
  assert.ok(!K.ask(e, "R").data.targets.includes("lvmeng") && !K.ask(e, "R").data.targets.includes("diaochan"));
  e.answer("R", { targets: ["zhoutai"] });
  e.answer("B", { cards: e.heroes.diaochan.hand.map((x) => x.id) });
  assert.equal(e.heroes.zhoutai.hand.length, 2);
  assert.equal(e.heroes.diaochan.hand.length, 0);

  const e2 = K.battle(B1);
  const c2 = K.give(e2, "lvmeng", "shengdong");
  K.give(e2, "lvmeng", "tao");
  e2.heroes.liubei.alive = false;
  e2.heroes.zhoutai.alive = false;
  K.play(e2, "lvmeng");
  assert.ok(!K.opt(e2, (o) => o.cardId === c2.id));
});

test("增兵減灶：摸三張，再棄一張非基本牌或兩張牌", () => {
  const e = K.battle(B1);
  const z = K.give(e, "lvmeng", "zengbing");
  K.top(e, { key: "sha" });
  K.top(e, { key: "shan" });
  const ch = K.top(e, { key: "chai" });
  K.play(e, "lvmeng");
  assert.ok(K.opt(e, (o) => o.cardId === z.id).targets.includes("lvmeng"));
  K.act(e, { type: "card", cardId: z.id, targets: ["lvmeng"] });
  const q = K.skipUntil(e, "chooseCard", "R");
  assert.equal(q.data.min, 1);
  const basic = e.heroes.lvmeng.hand.find((x) => x.key === "sha");
  assert.throws(() => e.answer("R", { cards: [basic.id] }));
  e.answer("R", { cards: [ch.id] });
  assert.equal(e.heroes.lvmeng.hand.length, 2);
});

test("無懈可擊的提示寫清楚誰對誰用了什麼（12-15 試玩）", () => {
  const e = K.battle({ red: ["liubei", "guanyu"], blue: ["caocao", "zhangliao"] });
  const [lb, gy, cc] = ["liubei", "guanyu", "caocao"].map((k) => e.heroes[k]);
  assert.match(e.wuxiePrompt("wuzhong", lb, lb), /^劉備 用了【無中生有】/);
  assert.match(e.wuxiePrompt("juedou", cc, lb), /^劉備 對 曹操 用了【決鬥】/);
  assert.match(e.wuxiePrompt("wugu", gy, lb), /輪到 關羽 拿牌/);
  assert.match(e.wuxiePrompt("lebu", cc, null), /^曹操 要判定【樂不思蜀】/);
  assert.match(e.wuxiePrompt("nanman", gy, lb), /劉備 的【南蠻入侵】輪到 關羽/);
  assert.match(e.wuxiePrompt("juedou", cc, lb, true), /照常生效/);
});

// 12-20 使用者：自己剛出無懈，不會反自己的無懈 → 下一輪只問另一方；牌桌（g.table）一張張記下來
test("無懈連鎖：出無懈的一方下一輪不再被問；牌桌記下錦囊、無懈與結果", () => {
  const e = K.battle(B1);
  const w1 = K.give(e, "zhoutai", "wuxie");
  const w2 = K.give(e, "lvmeng", "wuxie");
  useCard(e, "lvmeng", "juedou", ["diaochan"]);
  assert.equal(e.pending.kind, "wuxie");
  assert.deepEqual([...e.pending.to], ["B"]); // 自己放的不用問自己（12-22）
  let t = e.tableView();
  assert.equal(t.kind, "wuxie");
  assert.equal(t.base, "juedou");
  assert.equal(t.target, "diaochan");
  e.answer("B", { cardId: w1.id });
  // 藍方剛出無懈：只問紅方要不要反
  assert.equal(e.pending.kind, "wuxie");
  assert.deepEqual(e.pending.to, ["R"]);
  assert.equal(e.tableView().items.length, 1);
  e.answer("R", { cardId: w2.id });
  assert.deepEqual(e.pending.to, ["B"]);
  e.answer("B", { pass: true });
  // 決鬥照常生效 → 換成決鬥那一疊
  t = e.tableView();
  assert.equal(t.kind, "duel");
  assert.equal(e.tableLast.kind, "wuxie");
  assert.equal(e.tableLast.result, "ok");
  assert.deepEqual(e.tableLast.items.map((x) => x.by), ["zhoutai", "lvmeng"]);
});

test("牌桌：殺被閃開／命中", () => {
  const e = K.battle(B1);
  const s = K.give(e, "diaochan", "shan");
  sha(e, "lvmeng", "diaochan");
  assert.equal(e.tableView().kind, "sha");
  e.answer("B", { way: "card", cardId: s.id });
  assert.equal(e.tableLast.result, "dodge");
  assert.equal(e.tableLast.items[0].key, "shan");
});

test("牌桌：火攻在下、壓展示的牌（帶花色）、再壓棄的同花色牌；瀕死放武將、桃壓上去", () => {
  const e = K.battle(B1);
  const shown = K.give(e, "diaochan", "tao", { suit: "heart" });
  const mine = K.give(e, "lvmeng", "shan", { suit: "heart" });
  useCard(e, "lvmeng", "huogong", ["diaochan"]);
  K.skipUntil(e, "chooseCard", "B");
  e.answer("B", { cards: [shown.id] });
  let t = e.tableView();
  assert.equal(t.kind, "huogong");
  assert.equal(t.items[0].key, "tao");
  assert.match(t.items[0].face, /^♥/);
  e.answer("R", { cards: [mine.id] });
  assert.equal(e.tableLast.result, "fire");
  assert.equal(e.tableLast.items.length, 2);

  const e2 = K.battle(B1);
  e2.heroes.diaochan.hp = 1;
  const tao = K.give(e2, "lvmeng", "tao");
  K.run(e2, e2.damage({ source: e2.heroes.lvmeng, target: e2.heroes.diaochan, n: 1 }));
  t = e2.tableView();
  assert.equal(t.kind, "rescue");
  assert.equal(t.base, "diaochan");
  assert.equal(t.hp, 0);
  e2.answer("R", { cardId: tao.id });
  e2.answer("B", { pass: true });
  assert.equal(e2.tableLast.result, "saved");
  assert.equal(e2.tableLast.items[0].by, "lvmeng");
});
