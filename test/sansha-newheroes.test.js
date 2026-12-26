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

// ---------- 第二批（舊戰績出場 7 次以上） ----------
test("孫堅、SP孫尚香：沿用英魂、結姻梟姬", () => {
  const e = K.battle({ red: ["sunjian", "spsunshangxiang"], blue: ["lvmeng", "daqiao"] });
  assert.deepEqual(e.heroes.sunjian.skills, ["yinghun"]);
  assert.equal(e.kingdom(e.heroes.spsunshangxiang), "shu");
});

test("吳國太・甘露：兩名角色交換裝備", () => {
  const e = K.battle({ red: ["liubei", "wuguotai"], blue: ["lvmeng", "xuchu"] });
  e.heroes.wuguotai.hp = 2;
  const w = K.equip(e, "xuchu", "qinggang");
  const a = K.equip(e, "liubei", "renwang");
  K.play(e, "wuguotai");
  K.act(e, { type: "skill", skill: "ganlu", cards: [], targets: ["xuchu", "liubei"] });
  assert.equal(e.heroes.liubei.equip.weapon, w);
  assert.equal(e.heroes.xuchu.equip.armor, a);
  assert.equal(w.owner, "liubei");
});

test("吳國太・補益：瀕死時展示非基本牌就棄掉、回復 1", () => {
  const e = K.battle({ red: ["liubei", "wuguotai"], blue: ["lvmeng", "xuchu"] });
  const c = K.give(e, "xuchu", "wuzhong");
  e.heroes.xuchu.hp = 1;
  K.run(e, e.damage({ source: e.heroes.liubei, target: e.heroes.xuchu, n: 1 }));
  assert.match(K.ask(e).prompt, /補益/);
  yes(e);
  assert.equal(c.zone, "discard");
  assert.equal(K.hp(e, "xuchu"), 1);
});

test("關興張苞・父魂：翻開兩張顏色不同，這回合獲得武聖咆哮，回合結束失去", () => {
  const e = K.battle({ red: ["liubei", "guanxingzhangbao"], blue: ["lvmeng", "xuchu"] });
  const h = e.heroes.guanxingzhangbao;
  K.top(e, { suit: "spade" });
  K.top(e, { suit: "heart" });
  e.turn = { hero: h, n: 1, phase: "draw", shaCount: 0, used: {}, skip: {} };
  K.run(e, e.phase_draw(h));
  yes(e);
  assert.equal(h.hand.length, 2);
  assert.ok(h.skills.includes("wusheng") && h.skills.includes("paoxiao"));
  K.run(e, e.trigger("turn.end", { hero: h }));
  assert.deepEqual(h.skills, ["fuhun"]);
});

test("潘璋馬忠・暗箭＋奪刀", () => {
  const e = K.battle({ red: ["liubei", "panzhangmazhong"], blue: ["lvmeng", "xuchu"] });
  // 暗箭：許褚沒武器（範圍 1），潘璋馬忠用青釭劍從距離 2 打許褚的主將呂蒙
  K.equip(e, "panzhangmazhong", "qinggang");
  const s = K.give(e, "panzhangmazhong", "sha");
  K.play(e, "panzhangmazhong");
  K.act(e, { type: "card", cardId: s.id, targets: ["lvmeng"] });
  K.skipUntil(e, "play");
  assert.equal(K.hp(e, "lvmeng"), 2);
  assert.ok(K.logHas(e, /暗箭/));
  // 奪刀：被有武器的人殺，棄一張牌拿走武器
  const e2 = K.battle({ red: ["liubei", "panzhangmazhong"], blue: ["lvmeng", "xuchu"] });
  const wp = K.equip(e2, "xuchu", "qinggang");
  const d = K.give(e2, "panzhangmazhong", "tao");
  K.run(e2, e2.damage({ source: e2.heroes.xuchu, target: e2.heroes.panzhangmazhong, n: 1, viaSha: true }));
  K.act(e2, { cards: [d.id] });
  assert.equal(wp.owner, "panzhangmazhong");
  assert.equal(wp.zone, "hand");
});

test("伏皇后・惴恐：拼點贏，對方跳過出牌階段", () => {
  const e = K.battle({ red: ["liubei", "fuhuanghou"], blue: ["lvmeng", "xuchu"] });
  const f = e.heroes.fuhuanghou;
  f.hp = 2;
  const big = K.give(e, "fuhuanghou", "sha", { rank: 13 });
  const small = K.give(e, "xuchu", "shan", { rank: 2 });
  e.turn = { hero: e.heroes.xuchu, n: 1, phase: "start", shaCount: 0, used: {}, skip: {} };
  K.run(e, e.trigger("turn.start", { hero: e.heroes.xuchu }));
  yes(e);
  e.answer("R", { cards: [big.id] });
  e.answer("B", { cards: [small.id] });
  assert.ok(e.turn.skip.play);
});

test("伏皇后・求援：不給閃的人也成為殺的目標", () => {
  const e = K.battle({ red: ["liubei", "fuhuanghou"], blue: ["lvmeng", "xuchu"] });
  const s = K.give(e, "xuchu", "sha");
  K.play(e, "xuchu");
  K.act(e, { type: "card", cardId: s.id, targets: ["fuhuanghou"] });
  assert.match(K.ask(e).prompt, /求援/);
  K.act(e, { targets: ["liubei"] });
  K.finish(e);
  assert.equal(K.hp(e, "fuhuanghou"), 2);
  assert.equal(K.hp(e, "liubei"), 3);
});

test("關平・龍吟：棄一張牌讓隊友的殺不算次數，紅殺再摸一張", () => {
  const e = K.battle({ red: ["guanping", "diaochan"], blue: ["lvmeng", "xuchu"] });
  const s = K.give(e, "diaochan", "sha", { suit: "heart" });
  const d = K.give(e, "guanping", "shan");
  K.play(e, "diaochan");
  K.act(e, { type: "card", cardId: s.id, targets: ["xuchu"] });
  assert.match(K.ask(e).prompt, /^龍吟：貂蟬 對 許褚 用了 ♥\S+【殺】（紅色）.*你再摸一張/);
  const t = e.tableView();
  assert.equal(t.kind, "sha");
  assert.match(t.face, /^♥/);
  assert.equal(t.target, "xuchu");
  K.act(e, { cards: [d.id] });
  assert.equal(e.turn.shaCount, 0);
  assert.equal(e.heroes.guanping.hand.length, 1);
  // 接著問閃（或直接命中）：同一疊，不重開
  assert.equal(e.tableView().id, t.id);
  assert.equal(e.tableView().face, t.face);
  K.finish(e);
  assert.equal(e.tables.length, 0);
});

test("關平・龍吟：黑殺不寫多摸；沒有要出閃的殺，亮過的牌桌也會收掉", () => {
  const e = K.battle({ red: ["liubei", "diaochan"], blue: ["guanping", "xuchu"] });
  const s = K.give(e, "diaochan", "sha", { suit: "spade" });
  K.give(e, "guanping", "shan");
  K.equip(e, "xuchu", "renwang");
  K.play(e, "diaochan");
  K.act(e, { type: "card", cardId: s.id, targets: ["xuchu"] });
  assert.match(K.ask(e).prompt, /♠\S+【殺】（黑色）/);
  assert.doesNotMatch(K.ask(e).prompt, /你再摸/);
  K.act(e, { cards: [] });
  assert.equal(e.tableView(), null);
  assert.equal(e.turn.shaCount, 1);
});

test("殺的牌面：一張轉化寫原牌花色，兩張當殺寫紅／黑／無色", () => {
  const e = K.battle({ red: ["liubei", "diaochan"], blue: ["lvmeng", "xuchu"] });
  const r = K.give(e, "liubei", "shan", { suit: "heart" });
  const r2 = K.give(e, "liubei", "tao", { suit: "diamond" });
  const b = K.give(e, "liubei", "sha", { suit: "club" });
  const h = e.heroes.liubei;
  assert.match(e.shaFace(e.virtualCard("sha", [r]), h), /^♥/);
  assert.equal(e.shaFace(e.virtualCard("sha", [r, r2]), h), "紅色");
  assert.equal(e.shaFace(e.virtualCard("sha", [r, b]), h), "無色");
});

test("黃月英・集智：出無懈可擊馬上摸一張；沒出就不摸", () => {
  for (const use of [true, false]) {
    const e = K.battle({ red: ["liubei", "huangyueying"], blue: ["lvmeng", "xuchu"] });
    const s = K.give(e, "xuchu", "wuzhong");
    const w = K.give(e, "huangyueying", "wuxie");
    K.play(e, "xuchu");
    K.act(e, { type: "card", cardId: s.id, targets: [] });
    K.act(e, use ? { cardId: w.id } : { pass: true });
    assert.equal(e.heroes.huangyueying.hand.length, 1);
    assert.equal(e.heroes.huangyueying.hand[0] === w, !use);
  }
});

test("黃月英・集智：轉化的無懈也摸，隊友出的不摸", () => {
  const e = K.battle({ red: ["wolong", "huangyueying"], blue: ["lvmeng", "xuchu"] });
  e.heroes.huangyueying.skills.push("kanpo");
  const s = K.give(e, "xuchu", "wuzhong");
  const b = K.give(e, "huangyueying", "sha", { suit: "club" });
  K.play(e, "xuchu");
  K.act(e, { type: "card", cardId: s.id, targets: [] });
  K.act(e, { cardId: b.id });
  assert.equal(e.heroes.huangyueying.hand.length, 1);
  const e2 = K.battle({ red: ["liubei", "huangyueying"], blue: ["lvmeng", "xuchu"] });
  const s2 = K.give(e2, "xuchu", "wuzhong");
  const w2 = K.give(e2, "liubei", "wuxie");
  K.play(e2, "xuchu");
  K.act(e2, { type: "card", cardId: s2.id, targets: [] });
  K.act(e2, { cardId: w2.id });
  assert.equal(e2.heroes.huangyueying.hand.length, 0);
});

test("滿寵・峻刑：對方沒有類型不同的手牌就翻面摸牌", () => {
  const e = K.battle({ red: ["liubei", "manchong"], blue: ["lvmeng", "xuchu"] });
  const a = K.give(e, "manchong", "sha");
  K.give(e, "xuchu", "shan");
  K.play(e, "manchong");
  K.act(e, { type: "skill", skill: "junxing", cards: [a.id], targets: ["xuchu"] });
  assert.ok(e.heroes.xuchu.flipped);
  assert.equal(e.heroes.xuchu.hand.length, 2);
});

test("滿寵・御策：傷害來源不棄類型不同的手牌，就回復 1", () => {
  const e = K.battle({ red: ["liubei", "manchong"], blue: ["lvmeng", "xuchu"] });
  const c = K.give(e, "manchong", "sha");
  K.give(e, "xuchu", "wuzhong");
  K.run(e, e.damage({ source: e.heroes.xuchu, target: e.heroes.manchong, n: 1 }));
  K.act(e, { cards: [c.id] });
  e.answer("B", { cards: [] });
  assert.equal(K.hp(e, "manchong"), 3);
});

test("劉諶・戰絕：全部手牌當決鬥，之後你和受傷的人各摸一張", () => {
  const e = K.battle({ red: ["liuchen", "diaochan"], blue: ["lvmeng", "xuchu"] });
  K.give(e, "liuchen", "tao");
  K.give(e, "liuchen", "shan");
  K.play(e, "liuchen");
  K.act(e, { type: "skill", skill: "zhanjue", cards: [], targets: ["xuchu"] });
  K.skipUntil(e, "play");
  assert.equal(K.hp(e, "xuchu"), 3);
  assert.equal(e.heroes.liuchen.hand.length, 1);
  assert.equal(e.heroes.xuchu.hand.length, 1);
});

test("劉諶・勤王：主將棄一張牌，蜀勢力隊友替他出殺並摸一張", () => {
  const e = K.battle({ red: ["liuchen", "guanping"], blue: ["lvmeng", "xuchu"] });
  const s = K.give(e, "guanping", "sha");
  const c = K.give(e, "liuchen", "tao");
  K.equip(e, "liuchen", "qinggang"); // 攻擊範圍 2
  K.play(e, "liuchen");
  const o = K.opt(e, (x) => x.skill === "qinwang");
  assert.deepEqual(o.cards, [s.id]);
  K.act(e, { type: "skill", skill: "qinwang", cards: [s.id], targets: ["xuchu"] });
  K.act(e, { cards: [c.id] });
  K.skipUntil(e, "play");
  assert.equal(c.zone, "discard");
  assert.equal(K.hp(e, "xuchu"), 3);
  assert.equal(e.heroes.guanping.hand.length, 1);
});

test("JSP關羽・單騎：手牌比體力多、場上有曹操 → 上限 -1、獲得馬術", () => {
  const e = K.battle({ red: ["liubei", "jspguanyu"], blue: ["caocao", "xuchu"] });
  const g = e.heroes.jspguanyu;
  g.skills = ["wusheng", "danji"]; // 開局那回合可能已經覺醒，重來
  g.used1 = {};
  for (let i = 0; i < 5; i++) K.give(e, "jspguanyu", "shan");
  e.turn = { hero: g, n: 1, phase: "prepare", shaCount: 0, used: {}, skip: {} };
  K.run(e, e.trigger("phase.prepare", { hero: g }));
  assert.equal(g.maxHp, 3);
  assert.ok(g.skills.includes("mashu"));
});
