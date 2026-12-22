// 殺三國：開局流程、回合、站位、回應窗口、瀕死、勝負、平台介面
const test = require("node:test");
const assert = require("node:assert");
const { Engine } = require("../server/games/sansha/engine");
const SanshaGame = require("../server/games/sansha");
const { mulberry32, fakeRoom } = require("./helpers");
const K = require("./sansha-kit");

// 預設場面：紅方 主劉備（4）副呂蒙（4）；藍方 主周泰（4）副貂蟬（3，女）
// 格子：周泰 1、貂蟬 2 | 呂蒙 3、劉備 4；行動順序：呂蒙 → 貂蟬 → 劉備 → 周泰
const B1 = { red: ["liubei", "lvmeng"], blue: ["zhoutai", "diaochan"] };

test("開局：先後手抽牌、1-2-2-2-2-1 輪選、六明四暗、主副將、行動順序", () => {
  const e = new Engine(["R", "B"], { rng: mulberry32(7) });
  assert.equal(e.phase, "toss");
  assert.equal(e.pending.mode, "any"); // 誰先拖都可以
  assert.throws(() => e.answer("B", { card: 3, side: "red" }));
  e.answer("B", { card: 1, side: "blue" });
  assert.ok(e.picker && e.first && e.picker !== e.first);
  assert.equal(e.phase, "draft");
  assert.equal(e.setup.pool.length, 10);
  assert.equal(e.setup.pool.filter((s) => s.dark).length, 4);
  assert.equal(new Set(e.setup.pool.map((s) => s.key)).size, 10);
  const seq = [];
  while (e.pending.kind === "draft") {
    const pid = e.pending.to[0];
    const { count, slots } = e.pending.specs[pid].data;
    seq.push([pid, count]);
    if (slots.length > count) assert.throws(() => e.answer(pid, { slots: slots.slice(0, count + 1) })); // 選太多
    e.answer(pid, { slots: slots.slice(0, count) });
  }
  const P = e.picker;
  const F = e.first;
  assert.deepStrictEqual(seq, [[P, 1], [F, 2], [P, 2], [F, 2], [P, 2], [F, 1]]);
  assert.equal(e.setup.drafted.R.length, 5);
  assert.equal(e.setup.drafted.B.length, 5);
  // 主副將：同時設定，不能同一人、不能用別人的武將
  assert.equal(e.pending.kind, "assign");
  assert.deepStrictEqual(e.pending.to.sort(), ["B", "R"]);
  const [r0, r1] = e.setup.drafted.R;
  const [b0, b1] = e.setup.drafted.B;
  assert.throws(() => e.answer("R", { main: r0, sub: r0 }));
  assert.throws(() => e.answer("R", { main: r0, sub: b0 }));
  e.answer("R", { main: r0, sub: r1 });
  assert.equal(e.pending.kind, "assign"); // 還在等對方
  e.answer("B", { main: b0, sub: b1 });
  const sub = { R: r1, B: b1 };
  const main = { R: r0, B: b0 };
  assert.deepStrictEqual(e.order, [sub[F], sub[P], main[F], main[P]]);
  // 主將在後排、副將在前排
  assert.equal(e.heroes[main.R].cell, 4);
  assert.equal(e.heroes[sub.R].cell, 3);
  assert.equal(e.heroes[main.B].cell, 1);
  assert.equal(e.heroes[sub.B].cell, 2);
  // 主將體力上限 +1、副將照原本（12-14）
  for (const s of ["R", "B"]) {
    assert.equal(e.heroes[main[s]].maxHp, e.heroDefs[main[s]].hp + 1);
    assert.equal(e.heroes[main[s]].hp, e.heroDefs[main[s]].hp + 1);
    assert.equal(e.heroes[sub[s]].maxHp, e.heroDefs[sub[s]].hp);
  }
  // 開戰展示：雙方都按開始
  assert.equal(e.pending.kind, "ready");
  e.answer("R", {});
  e.answer("B", {});
  assert.equal(e.phase, "battle");
  // 每位武將起始 5 張（第一位已經開始回合，可能多了抽牌）
  for (const id of e.order.slice(1)) assert.equal(e.heroes[id].hand.length, 5);
  assert.ok(e.heroes[e.order[0]].hand.length >= 5);
});

test("先後手：拖哪張牌由亂數決定，兩邊都有機會拿到選將", () => {
  const got = { R: 0, B: 0 };
  for (let s = 1; s <= 60; s++) {
    const e = new Engine(["R", "B"], { rng: mulberry32(s) });
    e.answer("R", { card: 0, side: "red" });
    got[e.picker]++;
  }
  assert.ok(got.R > 10 && got.B > 10);
});

test("抽牌階段摸 2 張；只剩主將時（孤軍）摸 3 張", () => {
  const e = K.battle(B1);
  K.turn(e, "lvmeng");
  assert.equal(e.pending.kind, "play");
  assert.equal(e.heroes.lvmeng.hand.length, 2);
  K.finish(e);
  // 呂蒙陣亡 → 劉備孤軍
  e.heroes.lvmeng.alive = false;
  K.turn(e, "liubei");
  assert.equal(e.heroes.liubei.hand.length, 3);
});

test("棄牌階段：手牌棄到和體力一樣；逾時棄最後摸的牌", () => {
  const e = K.battle(B1);
  e.heroes.liubei.hp = 2;
  for (let i = 0; i < 3; i++) K.give(e, "liubei", "shan");
  K.turn(e, "liubei"); // 3 + 摸 2 = 5 張，體力 2
  K.skipUntil(e, "discard");
  assert.equal(K.ask(e).data.min, 3);
  const last = e.heroes.liubei.hand.slice(-3).map((c) => c.id);
  e.timeout();
  assert.equal(e.heroes.liubei.hand.length, 2);
  assert.ok(last.every((id) => e.cards[id].zone === "discard"));
});

test("蓋牌：跳過整個回合並翻回正面", () => {
  const e = K.battle(B1);
  e.heroes.lvmeng.flipped = true;
  K.turn(e, "lvmeng");
  assert.equal(e.pending, null);
  assert.equal(e.heroes.lvmeng.flipped, false);
  assert.equal(e.heroes.lvmeng.hand.length, 0);
});

test("殺：每回合 1 次、攻擊距離 1、沒閃受 1 點傷害、有閃閃過", () => {
  const e = K.battle(B1);
  const s1 = K.give(e, "lvmeng", "sha");
  K.give(e, "lvmeng", "sha");
  const shan = K.give(e, "diaochan", "shan");
  K.play(e, "lvmeng");
  const o = K.opt(e, (x) => x.cardId === s1.id);
  assert.ok(o.targets.includes("diaochan"));
  assert.ok(o.targets.includes("liubei")); // 隊友也可以
  assert.ok(!o.targets.includes("zhoutai")); // 距離 2
  assert.equal(K.ask(e).data.shaLeft, 1);
  assert.throws(() => K.act(e, { type: "card", cardId: s1.id, targets: ["zhoutai"] }));
  K.act(e, { type: "card", cardId: s1.id, targets: ["diaochan"] });
  const r = K.ask(e, "B");
  assert.equal(r.kind, "respond");
  assert.deepStrictEqual(r.data.ways, [{ way: "card", cardId: shan.id }]);
  e.answer("B", { way: "card", cardId: shan.id });
  assert.equal(K.hp(e, "diaochan"), 3);
  assert.equal(shan.zone, "discard");
  // 已經用過 1 次殺
  assert.equal(K.ask(e).kind, "play");
  assert.ok(!K.ask(e).data.options.some((x) => x.key === "sha"));
  assert.equal(K.ask(e).data.shaLeft, 0);
});

test("殺沒閃：受到 1 點傷害", () => {
  const e = K.battle(B1);
  const s = K.give(e, "lvmeng", "sha");
  K.play(e, "lvmeng");
  K.act(e, { type: "card", cardId: s.id, targets: ["diaochan"] });
  e.timeout(); // 不出閃
  assert.equal(K.hp(e, "diaochan"), 2);
  assert.ok(K.logHas(e, /貂蟬 不出閃/));
});

test("進攻馬：用殺時前進一格，距離變近；回合結束歸位", () => {
  const e = K.battle(B1);
  K.equip(e, "lvmeng", "dawan");
  const s = K.give(e, "lvmeng", "sha");
  K.play(e, "lvmeng");
  assert.ok(K.opt(e, (x) => x.cardId === s.id).targets.includes("zhoutai"));
  K.act(e, { type: "card", cardId: s.id, targets: ["zhoutai"] });
  assert.equal(e.pos(e.heroes.lvmeng), 2);
  e.timeout();
  assert.equal(K.hp(e, "zhoutai"), 3);
  K.finish(e);
  K.run(e, e.endTurn(e.heroes.lvmeng));
  assert.equal(e.pos(e.heroes.lvmeng), 3);
});

test("防禦馬：敵方武將回合一開始後退一格（自己回合不退），回合結束歸位", () => {
  const e = K.battle(B1);
  K.equip(e, "diaochan", "jueying");
  K.turn(e, "lvmeng");
  assert.equal(e.pos(e.heroes.diaochan), 1);
  assert.equal(e.distance(e.heroes.lvmeng, e.heroes.diaochan), 2);
  K.finish(e);
  assert.equal(e.pos(e.heroes.diaochan), 2);
  K.turn(e, "zhoutai"); // 隊友的回合不退
  assert.equal(e.pos(e.heroes.diaochan), 2);
  K.finish(e);
  // 兩種馬可以同時裝
  K.equip(e, "diaochan", "dawan");
  assert.ok(e.heroes.diaochan.equip.offHorse && e.heroes.diaochan.equip.defHorse);
});

test("退到邊界：防禦馬不會超出格子", () => {
  const e = K.battle(B1);
  K.equip(e, "zhoutai", "jueying");
  K.turn(e, "lvmeng");
  assert.equal(e.pos(e.heroes.zhoutai), 0);
  K.finish(e);
});

test("無懈可擊：自己放的錦囊第一輪只問對方，之後只問剛出無懈的另一方，不出就結束；可以無懈對無懈", () => {
  const e = K.battle(B1);
  const wz = K.give(e, "lvmeng", "wuzhong");
  const w1 = K.give(e, "diaochan", "wuxie");
  const w2 = K.give(e, "liubei", "wuxie");
  const w3 = K.give(e, "zhoutai", "wuxie");
  K.play(e, "lvmeng");
  K.act(e, { type: "card", cardId: wz.id, targets: [] });
  assert.equal(e.pending.kind, "wuxie");
  assert.deepStrictEqual(e.pending.to, ["B"]); // 12-22 使用者：自己放的不用問自己
  e.answer("B", { cardId: w1.id });
  assert.equal(w1.zone, "discard");
  assert.equal(w2.zone, "hand");
  // 下一輪：剛出無懈的藍方不再被問（12-20），只問紅方 → 劉備無懈對無懈
  assert.deepStrictEqual(e.pending.to, ["R"]);
  e.answer("R", { cardId: w2.id });
  // 再一輪只問藍方，周泰不出 → 無中生有生效（不用等逾時）
  assert.deepStrictEqual(e.pending.to, ["B"]);
  e.answer("B", { pass: true });
  assert.equal(w3.zone, "hand");
  assert.equal(e.heroes.lvmeng.hand.length, 2);
  assert.equal(e.pending.kind, "play");
});

test("無懈可擊：自己的桃園輪到對方回血照樣問雙方；同時出照行動順序、多的退回", () => {
  const e = K.battle(B1);
  e.heroes.diaochan.hp = 1;
  e.heroes.liubei.hp = 1;
  const ty = K.give(e, "lvmeng", "taoyuan");
  const w1 = K.give(e, "diaochan", "wuxie");
  const w2 = K.give(e, "liubei", "wuxie");
  K.play(e, "lvmeng");
  K.act(e, { type: "card", cardId: ty.id, targets: [] });
  assert.deepStrictEqual(e.pending.to, ["R", "B"]); // 貂蟬回血
  e.answer("R", { cardId: w2.id });
  e.answer("B", { cardId: w1.id });
  assert.equal(w1.zone, "discard"); // 貂蟬順序在前，她的生效
  assert.equal(w2.zone, "hand");
  assert.deepStrictEqual(e.pending.to, ["R"]);
  e.answer("R", { pass: true });
  assert.equal(K.hp(e, "diaochan"), 1);
  assert.deepStrictEqual(e.pending.to, ["B"]); // 劉備（自己人）回血：只問對方
});

test("無懈可擊：樂不思蜀判定只問被放的那方；閃電照樣問雙方", () => {
  for (const [key, to] of [["lebu", ["B"]], ["shandian", ["R", "B"]]]) {
    const e = K.battle(B1);
    const c = K.give(e, "lvmeng", key);
    e.placeDelayed(e.heroes.diaochan, c);
    K.turn(e, "diaochan");
    assert.equal(e.pending.kind, "wuxie");
    assert.deepStrictEqual(e.pending.to, to, key);
  }
});

test("瀕死：任何人可以出桃；酒只能救自己；同時出照行動順序，救活後多的牌退回", () => {
  const e = K.battle(B1);
  e.heroes.diaochan.hp = 1;
  const tao = K.give(e, "lvmeng", "tao");
  K.give(e, "lvmeng", "jiu");
  const jiu = K.give(e, "diaochan", "jiu");
  K.run(e, e.damage({ source: e.heroes.lvmeng, target: e.heroes.diaochan, n: 1 }));
  assert.equal(e.pending.kind, "rescue");
  assert.deepStrictEqual(K.ask(e, "R").data.options.map((o) => o.cardId), [tao.id]); // 呂蒙的酒不能救別人
  assert.deepStrictEqual(K.ask(e, "B").data.options.map((o) => o.cardId), [jiu.id]);
  e.answer("B", { cardId: jiu.id });
  e.answer("R", { cardId: tao.id });
  // 呂蒙（順序 1）的桃先生效，貂蟬的酒退回
  assert.equal(K.hp(e, "diaochan"), 1);
  assert.equal(tao.zone, "discard");
  assert.equal(jiu.zone, "hand");
  assert.equal(e.pending, null);
});

test("副將陣亡：主將往前補位；主將陣亡：遊戲結束", () => {
  const e = K.battle(B1);
  K.run(e, e.damage({ source: e.heroes.lvmeng, target: e.heroes.diaochan, n: 3 }));
  e.timeout(); // 沒人救
  assert.equal(e.heroes.diaochan.alive, false);
  assert.equal(e.pos(e.heroes.zhoutai), 2);
  assert.equal(e.distance(e.heroes.lvmeng, e.heroes.zhoutai), 1);
  K.run(e, e.damage({ source: e.heroes.zhoutai, target: e.heroes.liubei, n: 4 }));
  e.timeout();
  assert.equal(e.phase, "over");
  assert.equal(e.winner, "B");
  assert.equal(e.pending, null);
});

test("行動順序：陣亡的武將跳過；額外回合馬上進行", () => {
  const e = K.battle(B1);
  e.heroes.diaochan.alive = false;
  assert.deepStrictEqual(e.fromNext(e.heroes.lvmeng).map((h) => h.id), ["liubei", "zhoutai"]);
});

// ---------------- 平台介面 ----------------
function startGame(seed = 5) {
  const room = fakeRoom(["R", "B"]);
  const g = new SanshaGame(room, { rng: mulberry32(seed) });
  g.start();
  const ans = (pid, data) => g.onPlayerAction(pid, "answer", Object.assign({ askId: g.engine.pending.id }, data));
  return { room, g, ans };
}

test("平台：只能 2 人；meta 宣告伺服器擋人數上限", () => {
  assert.throws(() => new SanshaGame(fakeRoom(["a", "b", "c"]), {}));
  assert.equal(SanshaGame.meta.strictMax, true);
  assert.equal(SanshaGame.meta.maxPlayers, 2);
});

test("平台：暗將只有選到的人看得到；手牌只送給自己", () => {
  const { g, ans } = startGame();
  ans("R", { card: 0, side: "red" });
  const e = g.engine;
  while (e.pending.kind === "draft") {
    const pid = e.pending.to[0];
    const { count, slots } = e.pending.specs[pid].data;
    ans(pid, { slots: slots.slice(0, count) });
  }
  const screen = g.screenView();
  assert.equal(screen.id, "sansha");
  for (const s of screen.pool) if (s.dark) assert.equal(s.key, null);
  for (const pid of ["R", "B"]) {
    const v = g.playerView(pid);
    for (const s of v.pool) {
      if (!s.dark) assert.ok(s.key);
      else if (s.by === pid) assert.ok(s.key);
      else assert.equal(s.key, null);
    }
  }
  const [r0, r1] = e.setup.drafted.R;
  const [b0, b1] = e.setup.drafted.B;
  ans("R", { main: r0, sub: r1 });
  ans("B", { main: b0, sub: b1 });
  ans("R", {});
  ans("B", {});
  const vr = g.playerView("R");
  assert.deepStrictEqual(vr.hands.map((h) => h.hero).sort(), [r0, r1].sort());
  assert.ok(!("hands" in g.screenView()));
  assert.ok(g.screenView().heroes.every((h) => typeof h.handCount === "number"));
  // 公開紀錄不洩漏摸到哪些牌
  assert.ok(g.screenView().log.filter((l) => l.type === "draw").every((l) => l.cards === undefined));
  g.dispose();
});

test("平台：出牌階段 30 秒倒數、回應 30 秒；舊的詢問答案忽略；逾時用預設答案", () => {
  const { g, ans } = startGame(9);
  ans("R", { card: 0, side: "red" });
  const e = g.engine;
  while (e.pending.kind === "draft") {
    const pid = e.pending.to[0];
    const { count, slots } = e.pending.specs[pid].data;
    ans(pid, { slots: slots.slice(0, count) });
  }
  assert.equal(g.timerDue, null); // 輪選不限時
  const [r0, r1] = e.setup.drafted.R;
  const [b0, b1] = e.setup.drafted.B;
  ans("R", { main: r0, sub: r1 });
  ans("B", { main: b0, sub: b1 });
  ans("R", {});
  ans("B", {});
  // 一路用預設答案走到出牌階段
  for (let i = 0; i < 50 && e.pending.kind !== "play"; i++) g.onHostAction("next");
  assert.equal(e.pending.kind, "play");
  const left = g.timerDue - Date.now();
  assert.ok(left > 29000 && left <= 30000, `出牌倒數 ${left}`);
  const id = e.pending.id;
  g.onPlayerAction(e.pending.to[0], "answer", { askId: id - 1, type: "end" });
  assert.equal(e.pending.id, id);
  // 暫停：計時器停住
  g.onHostAction("pause");
  assert.equal(g.screenView().timerDue, null);
  assert.ok(g.screenView().pausedRemaining > 0);
  g.onHostAction("resume");
  assert.ok(g.timerDue);
  g.dispose();
});
