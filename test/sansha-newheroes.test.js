// 殺三國：12-20 加的四位武將（甄姬、龐德（群）、星彩、關銀屏（舊 SP））
// 格子：藍主 1、藍副 2 | 紅副 3、紅主 4；行動順序：紅副 → 藍副 → 紅主 → 藍主
const test = require("node:test");
const assert = require("node:assert");
const K = require("./sansha-kit");

const yes = (e) => K.act(e, { yes: true });

test("甄姬・傾國：黑色手牌可以當閃打出", () => {
  const e = K.battle({ red: ["liubei", "diaochan"], blue: ["lvmeng", "zhenji"] });
  const b = K.give(e, "zhenji", "sha", { suit: "club" });
  const s = K.give(e, "diaochan", "sha");
  K.play(e, "diaochan");
  K.act(e, { type: "card", cardId: s.id, targets: ["zhenji"] });
  const way = K.ask(e).data.ways.find((w) => w.way === "view");
  assert.equal(way.cardId, b.id);
  K.act(e, { way: "view", cardId: b.id });
  assert.equal(K.hp(e, "zhenji"), 3);
});

test("甄姬・洛神：黑色拿到判定牌、紅色停止", () => {
  const e = K.battle({ red: ["liubei", "diaochan"], blue: ["lvmeng", "zhenji"] });
  const h = e.heroes.zhenji;
  const r = K.top(e, { suit: "heart" });
  const b = K.top(e, { suit: "club" });
  e.turn = { hero: h, n: 1, phase: "prepare", shaCount: 0, used: {}, skip: {} };
  K.run(e, e.trigger("phase.prepare", { hero: h }));
  yes(e);
  assert.equal(b.zone, "hand");
  yes(e);
  assert.equal(r.zone, "discard");
  assert.equal(h.hand.length, 1);
  assert.equal(e.pending, null);
});

test("龐德・馬術：算距離 -1（最少 1）", () => {
  const e = K.battle({ red: ["pangde", "diaochan"], blue: ["lvmeng", "daqiao"] });
  const p = e.heroes.pangde;
  assert.equal(e.distance(p, e.heroes.daqiao), 1);
  assert.equal(e.distance(p, e.heroes.lvmeng), 2);
  assert.equal(e.distance(e.heroes.daqiao, p), 2);
  assert.equal(e.distance(p, e.heroes.diaochan), 1);
});

test("龐德・猛進：殺被閃抵消，可以棄置目標一張牌", () => {
  const e = K.battle({ red: ["liubei", "pangde"], blue: ["lvmeng", "xuchu"] });
  const s = K.give(e, "pangde", "sha");
  const sh = K.give(e, "xuchu", "shan");
  K.give(e, "xuchu", "tao");
  K.play(e, "pangde");
  K.act(e, { type: "card", cardId: s.id, targets: ["xuchu"] });
  K.act(e, { way: "card", cardId: sh.id });
  K.skipUntil(e, "skill");
  assert.match(K.ask(e).prompt, /猛進/);
  yes(e);
  e.timeout(); // 選牌：預設
  assert.equal(e.heroes.xuchu.hand.length, 0);
  assert.ok(K.logHas(e, /猛進/));
});

test("星彩・甚賢：回合外別人棄置基本牌就摸一張，每回合一次", () => {
  const e = K.battle({ red: ["liubei", "diaochan"], blue: ["lvmeng", "xingcai"] });
  const d = e.heroes.diaochan;
  const a = K.give(e, "diaochan", "sha");
  const b = K.give(e, "diaochan", "shan");
  e.turn = { hero: d, n: 1, phase: "discard", shaCount: 0, used: {}, skip: {} };
  K.run(e, e.discardFrom(d, [a], "測試"));
  assert.match(K.ask(e).prompt, /甚賢/);
  yes(e);
  assert.equal(e.heroes.xingcai.hand.length, 1);
  K.run(e, e.discardFrom(d, [b], "測試"));
  assert.equal(e.pending, null);
  assert.equal(e.heroes.xingcai.hand.length, 1);
});

test("星彩・槍舞：點數大於判定的殺不算次數、小於的沒有距離限制", () => {
  const e = K.battle({ red: ["liubei", "diaochan"], blue: ["xingcai", "daqiao"] });
  // 星彩是藍主（格 1），到紅主（格 4）距離 3
  const hi = K.give(e, "xingcai", "sha", { rank: 10 });
  const lo = K.give(e, "xingcai", "sha", { not: [hi] });
  lo.rank = 2;
  K.equip(e, "xingcai", "qinggang"); // 攻擊範圍 2：紅副在範圍內、紅主不在
  K.top(e, { rank: 7 });
  K.play(e, "xingcai");
  assert.ok(!K.opt(e, (x) => x.cardId === lo.id).targets.includes("liubei"));
  K.act(e, { type: "skill", skill: "qiangwu", cards: [], targets: [] });
  assert.ok(K.opt(e, (x) => x.cardId === lo.id).targets.includes("liubei"));
  K.act(e, { type: "card", cardId: lo.id, targets: ["liubei"] });
  K.skipUntil(e, "play");
  assert.equal(e.turn.shaCount, 1);
  assert.equal(K.hp(e, "liubei"), 3);
  // 已經出過一次殺，點數大的殺還能出（不算次數）
  assert.ok(K.opt(e, (x) => x.cardId === hi.id).targets.includes("diaochan"));
  K.act(e, { type: "card", cardId: hi.id, targets: ["diaochan"] });
  K.skipUntil(e, "play");
  assert.equal(e.turn.shaCount, 1);
});

test("關銀屏・血祭：棄紅牌，對攻擊範圍內至多 X 名角色各 1 傷再各摸一張", () => {
  const e = K.battle({ red: ["liubei", "guanyinping"], blue: ["lvmeng", "daqiao"] });
  const g = e.heroes.guanyinping;
  g.hp = 1;
  const r = K.give(e, "guanyinping", "tao", { suit: "heart" });
  K.play(e, "guanyinping");
  const o = K.opt(e, (x) => x.skill === "xueji");
  assert.equal(o.maxT, 2);
  K.act(e, { type: "skill", skill: "xueji", cards: [r.id], targets: ["daqiao"] });
  assert.equal(K.hp(e, "daqiao"), 2);
  assert.equal(e.heroes.daqiao.hand.length, 1);
  assert.equal(r.zone, "discard");
});

test("關銀屏・虎嘯：殺被閃抵消，這個階段可以多出一張殺", () => {
  const e = K.battle({ red: ["liubei", "guanyinping"], blue: ["lvmeng", "xuchu"] });
  const s1 = K.give(e, "guanyinping", "sha");
  const s2 = K.give(e, "guanyinping", "sha");
  const sh = K.give(e, "xuchu", "shan");
  K.play(e, "guanyinping");
  K.act(e, { type: "card", cardId: s1.id, targets: ["xuchu"] });
  K.act(e, { way: "card", cardId: sh.id });
  K.skipUntil(e, "play");
  assert.ok(K.opt(e, (x) => x.cardId === s2.id));
});

test("關銀屏・武繼：結束階段這回合造成 3 點傷害 → 上限 +1、回 1、失去虎嘯", () => {
  const e = K.battle({ red: ["liubei", "guanyinping"], blue: ["lvmeng", "daqiao"] });
  const g = e.heroes.guanyinping;
  g.hp = 1;
  e.turn = { hero: g, n: 1, phase: "finish", shaCount: 0, used: {}, skip: {}, dealt: { guanyinping: 3 } };
  K.run(e, e.trigger("phase.finish", { hero: g }));
  assert.equal(g.maxHp, 4);
  assert.equal(g.hp, 2);
  assert.ok(!g.skills.includes("huxiao"));
});
