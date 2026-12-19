// 殺三國：11 位測試武將的技能＋規則效果（補給、孤軍）
// 格子：藍主 1、藍副 2 | 紅副 3、紅主 4；行動順序：紅副 → 藍副 → 紅主 → 藍主
const test = require("node:test");
const assert = require("node:assert");
const K = require("./sansha-kit");

const judgeOf = (e, hid) => {
  const out = {};
  K.run(
    e,
    (function* () {
      out.res = yield* e.judge(e.heroes[hid], "測試");
    })()
  );
  return out;
};
const sha = (e, from, to, find = {}) => {
  const c = K.give(e, from, "sha", find);
  K.play(e, from);
  K.act(e, { type: "card", cardId: c.id, targets: [to] });
  return c;
};

// ---------- 司馬懿 ----------
test("司馬懿・反饋：受到傷害後拿傷害來源一張牌", () => {
  const e = K.battle({ red: ["liubei", "simayi"], blue: ["zhoutai", "lvmeng"] });
  const t = K.give(e, "lvmeng", "tao");
  K.run(e, e.damage({ source: e.heroes.lvmeng, target: e.heroes.simayi, n: 1 }));
  assert.equal(K.ask(e).data.skill, "fankui");
  K.act(e, { yes: true });
  K.act(e, { v: "hand" });
  assert.equal(t.owner, "simayi");
});

test("司馬懿・鬼才：判定牌生效前打出一張手牌代替", () => {
  const e = K.battle({ red: ["liubei", "simayi"], blue: ["zhoutai", "lvmeng"] });
  const orig = K.top(e, { suit: "heart" });
  const mine = K.give(e, "simayi", "sha", { suit: "spade" });
  const out = judgeOf(e, "liubei");
  assert.equal(K.ask(e).data.skill, "guicai");
  K.act(e, { cards: [mine.id] });
  assert.equal(out.res.suit, "spade");
  assert.equal(orig.zone, "discard");
});

// ---------- 劉備 ----------
test("劉備・仁德：手牌任意交給任何人，不限次數", () => {
  const e = K.battle({ red: ["liubei", "lvmeng"], blue: ["zhoutai", "diaochan"] });
  const a = K.give(e, "liubei", "tao");
  const b = K.give(e, "liubei", "shan");
  K.play(e, "liubei");
  K.act(e, { type: "skill", skill: "rende", cards: [a.id], targets: ["zhoutai"] });
  assert.equal(a.owner, "zhoutai");
  K.act(e, { type: "skill", skill: "rende", cards: [b.id], targets: ["diaochan"] });
  assert.equal(b.owner, "diaochan");
});

test("劉備・激將：主將時由蜀勢力隊友出殺（使用、打出都可以）", () => {
  const e = K.battle({ red: ["liubei", "zhugeliang"], blue: ["zhoutai", "lvmeng"] });
  K.equip(e, "liubei", "qilin");
  const s = K.give(e, "zhugeliang", "sha");
  K.play(e, "liubei");
  K.act(e, { type: "skill", skill: "jijiang", cards: [s.id], targets: ["lvmeng"] });
  e.timeout();
  assert.equal(K.hp(e, "lvmeng"), 3);
  K.finish(e);
  // 打出：決鬥時
  const s2 = K.give(e, "zhugeliang", "sha");
  K.run(e, e.duel(e.heroes.lvmeng, e.heroes.liubei, e.virtualCard("juedou", [])));
  const w = K.ask(e, "R").data.ways.find((x) => x.way === "jijiang");
  assert.equal(w.cardId, s2.id);
  e.answer("R", { way: "jijiang", cardId: s2.id });
  e.timeout(); // 呂蒙不出殺
  assert.equal(K.hp(e, "lvmeng"), 2);
});

test("劉備・激將：當副將、或隊友不是蜀，就不能用", () => {
  let e = K.battle({ red: ["zhugeliang", "liubei"], blue: ["zhoutai", "lvmeng"] });
  K.give(e, "zhugeliang", "sha");
  K.play(e, "liubei");
  assert.ok(!K.opt(e, (o) => o.skill === "jijiang"));
  e = K.battle({ red: ["liubei", "daqiao"], blue: ["zhoutai", "lvmeng"] });
  K.give(e, "daqiao", "sha");
  K.play(e, "liubei");
  assert.ok(!K.opt(e, (o) => o.skill === "jijiang"));
});

// ---------- 諸葛亮 ----------
test("諸葛亮・觀星：看牌堆頂 5 張，任意放回頂或底", () => {
  const e = K.battle({ red: ["liubei", "zhugeliang"], blue: ["zhoutai", "lvmeng"] });
  K.run(e, e.trigger("phase.prepare", { hero: e.heroes.zhugeliang }));
  const ids = K.ask(e).data.cards;
  assert.equal(ids.length, 5);
  assert.throws(() => K.act(e, { top: ids.slice(0, 4), bottom: [] }));
  K.act(e, { top: [ids[3], ids[1]], bottom: [ids[0], ids[2], ids[4]] });
  assert.equal(e.deck[e.deck.length - 1].id, ids[3]);
  assert.equal(e.deck[e.deck.length - 2].id, ids[1]);
  assert.deepStrictEqual(e.deck.slice(0, 3).map((c) => c.id).sort(), [ids[0], ids[2], ids[4]].sort());
});

test("諸葛亮・空城：沒有手牌時不能成為殺、決鬥的目標", () => {
  const e = K.battle({ red: ["liubei", "zhugeliang"], blue: ["zhoutai", "lvmeng"] });
  const s = K.give(e, "lvmeng", "sha");
  const j = K.give(e, "lvmeng", "juedou");
  K.give(e, "lvmeng", "shan"); // 家規：有基本牌可棄，殺才選得到自己人（不然這張殺沒有目標）
  K.play(e, "lvmeng");
  assert.ok(!K.opt(e, (o) => o.cardId === s.id).targets.includes("zhugeliang"));
  assert.ok(!K.opt(e, (o) => o.cardId === j.id).targets.includes("zhugeliang"));
  K.finish(e);
  K.give(e, "zhugeliang", "tao");
  K.play(e, "lvmeng");
  assert.ok(K.opt(e, (o) => o.cardId === s.id).targets.includes("zhugeliang"));
});

// ---------- 呂蒙 ----------
test("呂蒙・克己：沒出過殺可以跳過棄牌階段；出過殺就不行", () => {
  const e = K.battle({ red: ["liubei", "lvmeng"], blue: ["zhoutai", "diaochan"] });
  for (let i = 0; i < 4; i++) K.give(e, "lvmeng", "tao");
  K.turn(e, "lvmeng");
  K.skipUntil(e, "play");
  K.act(e, { type: "end" });
  assert.equal(K.ask(e).data.skill, "keji");
  K.act(e, { yes: true });
  K.finish(e);
  assert.equal(e.heroes.lvmeng.hand.length, 6);
  // 出過殺
  const s = K.give(e, "lvmeng", "sha");
  K.turn(e, "lvmeng");
  K.skipUntil(e, "play");
  K.act(e, { type: "card", cardId: s.id, targets: ["diaochan"] });
  K.skipUntil(e, "play");
  K.act(e, { type: "end" });
  assert.equal(e.pending.kind, "discard");
});

// ---------- 貂蟬 ----------
test("貂蟬・離間：每回合一次，令兩名男性決鬥（不能被無懈）", () => {
  const e = K.battle({ red: ["liubei", "lvmeng"], blue: ["zhoutai", "diaochan"] });
  K.play(e, "diaochan");
  const o = K.opt(e, (x) => x.skill === "lijian");
  assert.deepStrictEqual(o.targets.sort(), ["liubei", "lvmeng", "zhoutai"]);
  K.act(e, { type: "skill", skill: "lijian", targets: ["lvmeng", "zhoutai"] });
  assert.equal(e.pending.kind, "respond"); // 沒有無懈窗口
  assert.equal(K.ask(e).data.hero, "zhoutai"); // 被決鬥的人先出殺
  e.timeout();
  assert.equal(K.hp(e, "zhoutai"), 3);
  assert.ok(!K.opt(e, (x) => x.skill === "lijian"));
});

test("貂蟬・閉月：結束階段開始時摸 1 張", () => {
  const e = K.battle({ red: ["liubei", "lvmeng"], blue: ["zhoutai", "diaochan"] });
  K.run(e, e.trigger("phase.finish", { hero: e.heroes.diaochan }));
  assert.equal(e.heroes.diaochan.hand.length, 1);
});

// ---------- 孫尚香 ----------
test("孫尚香・結姻：棄兩張手牌，自己和一名受傷男性各回復 1 點，每階段一次", () => {
  const e = K.battle({ red: ["liubei", "sunshangxiang"], blue: ["zhoutai", "lvmeng"] });
  e.heroes.liubei.hp = 3;
  e.heroes.sunshangxiang.hp = 2;
  const a = K.give(e, "sunshangxiang", "shan");
  const b = K.give(e, "sunshangxiang", "shan");
  K.give(e, "sunshangxiang", "shan");
  K.give(e, "sunshangxiang", "shan");
  K.play(e, "sunshangxiang");
  assert.deepStrictEqual(K.opt(e, (x) => x.skill === "jieyin").targets, ["liubei"]);
  K.act(e, { type: "skill", skill: "jieyin", cards: [a.id, b.id], targets: ["liubei"] });
  assert.equal(K.hp(e, "liubei"), 4);
  assert.equal(K.hp(e, "sunshangxiang"), 3);
  assert.ok(!K.opt(e, (x) => x.skill === "jieyin"));
});

test("孫尚香・梟姬：失去裝備區的牌摸 2 張", () => {
  const e = K.battle({ red: ["liubei", "sunshangxiang"], blue: ["zhoutai", "lvmeng"] });
  const z = K.equip(e, "sunshangxiang", "zhuge");
  K.run(e, e.discardFrom(e.heroes.sunshangxiang, [z], "測試"));
  assert.equal(e.heroes.sunshangxiang.hand.length, 2);
  // 換裝備也算失去
  K.equip(e, "sunshangxiang", "qinggang");
  const q = K.give(e, "sunshangxiang", "guding");
  K.play(e, "sunshangxiang");
  K.act(e, { type: "card", cardId: q.id, targets: ["sunshangxiang"] });
  assert.equal(e.heroes.sunshangxiang.hand.length, 4);
});

// ---------- 大喬 ----------
test("大喬・國色：方塊牌當樂不思蜀", () => {
  const e = K.battle({ red: ["liubei", "daqiao"], blue: ["zhoutai", "lvmeng"] });
  const d = K.give(e, "daqiao", "shan", { suit: "diamond" });
  K.give(e, "daqiao", "shan", { suit: "heart" });
  K.play(e, "daqiao");
  assert.deepStrictEqual(K.opt(e, (x) => x.skill === "guose").cards, [d.id]);
  K.act(e, { type: "skill", skill: "guose", cards: [d.id], targets: ["lvmeng"] });
  assert.equal(e.heroes.lvmeng.judge[0], d);
  assert.equal(d.as, "lebu");
});

test("大喬・流離：成為殺的目標時棄一張牌，把殺轉給攻擊範圍內另一人（不能是出殺的人）", () => {
  const e = K.battle({ red: ["liubei", "daqiao"], blue: ["zhoutai", "lvmeng"] });
  const c = K.give(e, "daqiao", "tao");
  sha(e, "lvmeng", "daqiao");
  const a = K.ask(e, "R");
  assert.equal(a.data.skill, "liuli");
  assert.deepStrictEqual(a.data.targets, ["liubei"]);
  e.answer("R", { card: c.id, target: "liubei" });
  assert.equal(K.ask(e, "R").data.hero, "liubei");
  e.timeout();
  assert.equal(K.hp(e, "liubei"), 3);
  assert.equal(K.hp(e, "daqiao"), 3);
});

// ---------- 小喬 ----------
test("小喬・天香：棄紅桃手牌把傷害轉給別人，對方摸已損失體力張數", () => {
  const e = K.battle({ red: ["liubei", "xiaoqiao"], blue: ["zhoutai", "lvmeng"] });
  e.heroes.zhoutai.hp = 3;
  const c = K.give(e, "xiaoqiao", "tao", { suit: "heart" });
  K.run(e, e.damage({ source: e.heroes.lvmeng, target: e.heroes.xiaoqiao, n: 1 }));
  e.answer("R", { card: c.id, target: "zhoutai" });
  assert.equal(K.hp(e, "xiaoqiao"), 3);
  assert.equal(K.hp(e, "zhoutai"), 2);
  assert.equal(e.heroes.zhoutai.hand.length, 2);
});

test("小喬・天香：轉出去的火焰傷害，新目標是橫置的照樣鐵索傳導（12-19 試玩）", () => {
  const e = K.battle({ red: ["liubei", "xiaoqiao"], blue: ["zhoutai", "lvmeng"] });
  e.heroes.zhoutai.chained = true;
  e.heroes.lvmeng.chained = true;
  const c = K.give(e, "xiaoqiao", "tao", { suit: "heart" });
  K.run(e, e.damage({ source: e.heroes.liubei, target: e.heroes.xiaoqiao, n: 1, element: "fire" }));
  e.answer("R", { card: c.id, target: "zhoutai" });
  assert.equal(K.hp(e, "xiaoqiao"), 3);
  assert.equal(K.hp(e, "zhoutai"), 3);
  assert.equal(K.hp(e, "lvmeng"), 3);
  assert.ok(!e.heroes.zhoutai.chained && !e.heroes.lvmeng.chained);
});

test("小喬・紅顏：黑桃視為紅桃（天香可用、判定也算紅桃）", () => {
  const e = K.battle({ red: ["liubei", "xiaoqiao"], blue: ["zhoutai", "lvmeng"] });
  const c = K.give(e, "xiaoqiao", "sha", { suit: "spade" });
  K.run(e, e.damage({ source: e.heroes.lvmeng, target: e.heroes.xiaoqiao, n: 1 }));
  assert.deepStrictEqual(K.ask(e, "R").data.cards, [c.id]);
  e.timeout();
  K.top(e, { suit: "spade" });
  const out = judgeOf(e, "xiaoqiao");
  assert.equal(out.res.suit, "heart");
});

// ---------- 周泰 ----------
test("周泰・不屈：瀕死時翻牌放到武將牌上，點數不重複就不會死；重複才進瀕死", () => {
  const e = K.battle({ red: ["liubei", "lvmeng"], blue: ["zhoutai", "diaochan"] });
  K.top(e, { rank: 5 });
  K.run(e, e.damage({ source: e.heroes.lvmeng, target: e.heroes.zhoutai, n: 4 }));
  assert.equal(e.pending, null); // 不用問桃
  assert.ok(e.heroes.zhoutai.alive);
  assert.equal(e.heroes.zhoutai.onCard.length, 1);
  K.top(e, { rank: 6 });
  K.run(e, e.damage({ source: e.heroes.lvmeng, target: e.heroes.zhoutai, n: 1 }));
  assert.equal(e.heroes.zhoutai.onCard.length, 2);
  K.top(e, { rank: 5 });
  K.run(e, e.damage({ source: e.heroes.lvmeng, target: e.heroes.zhoutai, n: 1 }));
  assert.equal(e.pending.kind, "rescue");
  e.timeout();
  assert.equal(e.winner, "R");
});

test("周泰・不屈：回復到 1 點以上，武將牌上的牌全部棄掉", () => {
  const e = K.battle({ red: ["liubei", "lvmeng"], blue: ["zhoutai", "diaochan"] });
  K.top(e, { rank: 5 });
  K.run(e, e.damage({ source: e.heroes.lvmeng, target: e.heroes.zhoutai, n: 4 }));
  K.run(e, e.recover(e.heroes.zhoutai, 1));
  assert.equal(K.hp(e, "zhoutai"), 1);
  assert.equal(e.heroes.zhoutai.onCard.length, 0);
});

// ---------- 張角 ----------
test("張角・雷擊：打出閃之後令一人判定，黑桃受 2 點雷電傷害", () => {
  const e = K.battle({ red: ["liubei", "zhangjiao"], blue: ["zhoutai", "lvmeng"] });
  const shan = K.give(e, "zhangjiao", "shan");
  sha(e, "lvmeng", "zhangjiao");
  e.answer("R", { way: "card", cardId: shan.id });
  assert.equal(K.ask(e, "R").data.skill, "leiji");
  K.top(e, { suit: "spade" });
  e.answer("R", { targets: ["lvmeng"] });
  assert.equal(K.hp(e, "lvmeng"), 2);
});

test("張角・鬼道：用黑色牌換掉判定牌，拿走原本的判定牌", () => {
  const e = K.battle({ red: ["liubei", "zhangjiao"], blue: ["zhoutai", "lvmeng"] });
  const orig = K.top(e, { suit: "heart" });
  const b = K.give(e, "zhangjiao", "sha", { suit: "club" });
  K.give(e, "zhangjiao", "tao"); // 紅色不能用
  const out = judgeOf(e, "liubei");
  assert.deepStrictEqual(K.ask(e).data.cards, [b.id]);
  K.act(e, { cards: [b.id] });
  assert.equal(out.res.suit, "club");
  assert.equal(orig.owner, "zhangjiao");
  assert.equal(orig.zone, "hand");
});

test("張角・黃天：主公技；其他群勢力角色（含敵方）出牌階段限一次交給張角閃或閃電", () => {
  let e = K.battle({ red: ["zhangjiao", "diaochan"], blue: ["zhoutai", "lvmeng"] });
  const s = K.give(e, "diaochan", "shan");
  K.give(e, "diaochan", "shan");
  K.give(e, "diaochan", "tao");
  K.play(e, "diaochan");
  assert.equal(K.opt(e, (o) => o.skill === "huangtian").cards.length, 2);
  K.act(e, { type: "skill", skill: "huangtian", cards: [s.id], targets: ["zhangjiao"] });
  assert.equal(s.owner, "zhangjiao");
  assert.ok(!K.opt(e, (o) => o.skill === "huangtian"));
  // 敵方的群勢力也可以
  e = K.battle({ red: ["zhangjiao", "liubei"], blue: ["zhoutai", "diaochan"] });
  K.give(e, "diaochan", "shan");
  K.play(e, "diaochan");
  assert.ok(K.opt(e, (o) => o.skill === "huangtian"));
  // 張角當副將就沒有
  e = K.battle({ red: ["diaochan", "zhangjiao"], blue: ["zhoutai", "lvmeng"] });
  K.give(e, "diaochan", "shan");
  K.play(e, "diaochan");
  assert.ok(!K.opt(e, (o) => o.skill === "huangtian"));
});

// ---------- 劉禪 ----------
test("劉禪・享樂：用殺指定劉禪要多棄一張基本牌，否則殺無效", () => {
  const e = K.battle({ red: ["liubei", "liushan"], blue: ["zhoutai", "lvmeng"] });
  sha(e, "lvmeng", "liushan");
  assert.equal(e.pending.kind, "play"); // 沒有基本牌可棄 → 直接無效
  assert.equal(K.hp(e, "liushan"), 3);
  K.finish(e);
  const b = K.give(e, "lvmeng", "shan");
  sha(e, "lvmeng", "liushan");
  assert.equal(K.ask(e, "B").data.skill, "xiangle");
  e.answer("B", { cards: [b.id] });
  e.timeout(); // 劉禪不出閃
  assert.equal(K.hp(e, "liushan"), 2);
});

test("劉禪・放權：出牌階段開始前問，棄一張牌跳過出牌階段，回合結束後指定的武將（含敵方）額外進行回合", () => {
  const e = K.battle({ red: ["liubei", "liushan"], blue: ["zhoutai", "lvmeng"] });
  const c = K.give(e, "liushan", "tao");
  const h = e.heroes.liushan;
  e.turn = { hero: h, n: 1, skip: {}, used: {}, shaCount: 0 };
  K.run(e, e.trigger("phase.before", { hero: h, phase: "draw", skip: false }));
  assert.equal(e.pending, null); // 別的階段不問
  const ctx = { hero: h, phase: "play", skip: false };
  const it = e.trigger("phase.before", ctx);
  K.run(e, it);
  assert.equal(K.ask(e, "R").data.skill, "fangquan");
  e.answer("R", { card: c.id, target: "lvmeng" });
  assert.ok(ctx.skip);
  assert.ok(!h.hand.includes(c));
  assert.deepStrictEqual(e.extraTurns, ["lvmeng"]);
});

test("劉禪・若愚：主將、準備階段體力全場最少（含同樣少）→ 上限 +1、回復 1、獲得激將", () => {
  let e = K.battle({ red: ["liushan", "liubei"], blue: ["zhoutai", "lvmeng"] });
  K.run(e, e.trigger("phase.prepare", { hero: e.heroes.liushan }));
  assert.equal(e.heroes.liushan.maxHp, 4);
  assert.equal(K.hp(e, "liushan"), 4);
  assert.ok(e.heroes.liushan.skills.includes("jijiang"));
  // 覺醒只有一次
  K.run(e, e.trigger("phase.prepare", { hero: e.heroes.liushan }));
  assert.equal(e.heroes.liushan.maxHp, 4);
  // 有人體力更少就不覺醒
  e = K.battle({ red: ["liushan", "liubei"], blue: ["zhoutai", "lvmeng"] });
  e.heroes.lvmeng.hp = 2;
  K.run(e, e.trigger("phase.prepare", { hero: e.heroes.liushan }));
  assert.equal(e.heroes.liushan.maxHp, 3);
  // 副將不覺醒
  e = K.battle({ red: ["liubei", "liushan"], blue: ["zhoutai", "lvmeng"] });
  K.run(e, e.trigger("phase.prepare", { hero: e.heroes.liushan }));
  assert.equal(e.heroes.liushan.maxHp, 3);
});

// ---------- 規則效果 ----------
test("補給：主將出牌階段限一次，把一張手牌交給副將（不公開是哪張）", () => {
  const e = K.battle({ red: ["liubei", "lvmeng"], blue: ["zhoutai", "diaochan"] });
  const c = K.give(e, "liubei", "tao");
  K.give(e, "liubei", "tao");
  K.play(e, "liubei");
  assert.deepStrictEqual(K.opt(e, (o) => o.skill === "buji").targets, ["lvmeng"]);
  K.act(e, { type: "skill", skill: "buji", cards: [c.id], targets: ["lvmeng"] });
  assert.equal(c.owner, "lvmeng");
  assert.equal(e.logs.find((l) => l.type === "gain").cards, null);
  assert.ok(!K.opt(e, (o) => o.skill === "buji"));
  K.finish(e);
  // 副將不能用；副將陣亡後主將也不能用
  K.give(e, "lvmeng", "tao");
  K.play(e, "lvmeng");
  assert.ok(!K.opt(e, (o) => o.skill === "buji"));
  K.finish(e);
  e.heroes.lvmeng.alive = false;
  K.play(e, "liubei");
  assert.ok(!K.opt(e, (o) => o.skill === "buji"));
});

// ---------- 12-11 S5 新增：張飛、典韋 ----------
test("張飛・咆哮：殺不限次數", () => {
  const e = K.battle({ red: ["liubei", "zhangfei"], blue: ["lvmeng", "zhoutai"] });
  const s1 = K.give(e, "zhangfei", "sha");
  const s2 = K.give(e, "zhangfei", "sha");
  K.play(e, "zhangfei");
  K.act(e, { type: "card", cardId: s1.id, targets: ["zhoutai"] });
  K.skipUntil(e, "play");
  assert.ok(K.opt(e, (o) => o.cardId === s2.id));
});

test("典韋・強襲：失去 1 點體力，對攻擊範圍內一人造成 1 點傷害，一回合一次", () => {
  const e = K.battle({ red: ["liubei", "dianwei"], blue: ["lvmeng", "zhoutai"] });
  K.play(e, "dianwei");
  const o = K.opt(e, (x) => x.skill === "qiangxi");
  assert.ok(o.targets.includes("zhoutai") && !o.targets.includes("lvmeng")); // 空手距離 1：打得到藍副、打不到藍主
  K.act(e, { type: "skill", skill: "qiangxi", cards: [], targets: ["zhoutai"] });
  K.skipUntil(e, "play");
  assert.equal(K.hp(e, "dianwei"), 3);
  assert.equal(K.hp(e, "zhoutai"), 3);
  assert.ok(!K.opt(e, (x) => x.skill === "qiangxi"));
});

test("典韋・強襲：棄裝備區的武器牌代替失去體力", () => {
  const e = K.battle({ red: ["liubei", "dianwei"], blue: ["lvmeng", "zhoutai"] });
  const w = K.equip(e, "dianwei", "qinggang");
  K.play(e, "dianwei");
  K.act(e, { type: "skill", skill: "qiangxi", cards: [w.id], targets: ["lvmeng"] });
  K.skipUntil(e, "play");
  assert.equal(w.zone, "discard");
  assert.equal(K.hp(e, "dianwei"), 4);
  assert.equal(K.hp(e, "lvmeng"), 3);
});
