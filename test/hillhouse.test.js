// 山中小屋桌遊輔助：狀態、上一步、鬼魂建議、資訊可見度
const test = require("node:test");
const assert = require("node:assert");
const HillHouseGame = require("../server/games/hillhouse");
const { HillState } = require("../server/games/hillhouse/state");
const { fakeRoom, mulberry32 } = require("./helpers");

function newGame(ids = ["a", "b", "c"], seed = 1) {
  const room = fakeRoom(ids);
  room.statusOf = () => "online";
  const g = new HillHouseGame(room, { rng: mulberry32(seed) });
  g.start();
  return { room, g, st: g.st };
}
function explored(ids, seed) {
  const x = newGame(ids, seed);
  for (const [i, pid] of x.st.s.order.entries()) x.g.onPlayerAction(pid, "pick", { charId: ["lin", "chen", "kai", "mei", "hong", "su"][i] });
  x.g.onHostAction("begin");
  return x;
}

test("資料檔：房間門、樓層、劇本對照表都對得上", () => {
  const g = newGame().g;
  const d = g.data;
  const roomIds = new Set(d.rooms.map((r) => r.id));
  const cardIds = new Set(d.cards.map((c) => c.id));
  for (const r of d.rooms) {
    assert.strictEqual(r.doors.length, 4, r.id);
    assert.ok(r.floors.every((f) => HillState.FLOORS.includes(f)), r.id);
  }
  for (const f of HillState.FLOORS) assert.ok(d.rooms.some((r) => r.start === f), "每層都有起始房間 " + f);
  const nos = new Set(d.haunts.haunts.map((h) => h.no));
  for (const [omen, row] of Object.entries(d.haunts.table)) {
    assert.ok(cardIds.has(omen), omen);
    for (const [room, no] of Object.entries(row)) {
      assert.ok(room === "*" || roomIds.has(room), room);
      assert.ok(nos.has(no), "劇本 " + no);
    }
  }
  for (const c of d.characters) for (const k of HillState.STATS) assert.strictEqual(c.stats[k].track.length, 8, c.id + k);
});

test("選角色不能重複；開始探索後沒選的人自動分配、棋子放在玄關", () => {
  const { g, st } = newGame();
  g.onPlayerAction("a", "pick", { charId: "lin" });
  assert.throws(() => st.pick("b", "lin"), /err.hh.charTaken|已經有人選/);
  g.onHostAction("begin");
  assert.strictEqual(st.s.phase, "explore");
  assert.ok(st.s.players.b.charId && st.s.players.c.charId);
  assert.strictEqual(st.s.tokens.filter((t) => t.kind === "hero").length, 3);
  assert.ok(st.s.tokens.every((t) => t.key === "ground:0:0"));
});

test("翻房間：只抽這層能放的、旋轉只在對得上門的角度之間、確認後棋子走進去", () => {
  const { g, st } = explored(["a", "b"]);
  // 玄關的門：上右左
  g.onHostAction("explore", { floor: "ground", x: 0, y: -1, fromKey: "ground:0:0" });
  const p = st.s.pending;
  assert.ok(p);
  assert.ok(st.rooms.get(p.roomId).floors.includes("ground"));
  for (const r of p.rots) assert.strictEqual(HillState.rotDoors(st.rooms.get(p.roomId).doors, r)[2], 1, "新房間要有朝下的門");
  g.onHostAction("rotate");
  assert.ok(p.rots.includes(st.s.pending.rot));
  g.onHostAction("placeTile");
  assert.ok(st.s.tiles["ground:0:-1"]);
  const hero = st.heroToken("a");
  assert.strictEqual(hero.key, "ground:0:-1");
  assert.strictEqual(st.s.moved[hero.id], 1);
  // 玄關下面沒有門
  assert.throws(() => st.explore(null, "ground", 0, 1, "ground:0:0"), /noDoor|沒有門/);
});

test("移動距離照門算；上一步還原", () => {
  const { g, st } = explored(["a", "b"]);
  g.onHostAction("explore", { floor: "ground", x: 1, y: 0, fromKey: "ground:0:0" });
  g.onHostAction("placeTile");
  const hero = st.heroToken("b");
  g.onHostAction("move", { tokenId: hero.id, key: "ground:1:0" });
  assert.strictEqual(st.s.moved[hero.id], 1);
  g.onHostAction("move", { tokenId: hero.id, key: "upper:0:0" });
  assert.strictEqual(st.s.moved[hero.id], 2, "換樓層算 1");
  g.onPlayerAction("a", "undo");
  assert.strictEqual(st.heroToken("b").key, "ground:1:0");
  assert.strictEqual(st.s.log[st.s.log.length - 1].key, "hh.log.undo");
  assert.strictEqual(st.s.log[st.s.log.length - 1].who, "a");
});

test("數值加減、跌破最低格＝死亡", () => {
  const { g, st } = explored(["a", "b"]);
  const start = st.s.players.a.stats.san;
  g.onPlayerAction("a", "stat", { stat: "san", delta: -1 });
  assert.strictEqual(st.s.players.a.stats.san, start - 1);
  g.onPlayerAction("a", "stat", { stat: "san", delta: -8 });
  assert.strictEqual(st.s.players.a.stats.san, -1);
  assert.ok(st.s.players.a.dead);
  g.onPlayerAction("a", "stat", { stat: "san", delta: 2 });
  assert.ok(!st.s.players.a.dead);
});

test("骰子：手動輸入總和、或伺服器擲（每顆 0–2）", () => {
  const { g, st } = explored(["a"]);
  g.onPlayerAction("a", "dice", { total: 5, purpose: "attack" });
  assert.strictEqual(st.s.dice.total, 5);
  g.onPlayerAction("a", "dice", { n: 4 });
  assert.strictEqual(st.s.dice.faces.length, 4);
  assert.ok(st.s.dice.faces.every((f) => f >= 0 && f <= 2));
  assert.strictEqual(st.s.dice.total, st.s.dice.faces.reduce((a, b) => a + b, 0));
});

test("抽預兆：放到目前玩家手上、提醒擲鬼魂骰；總和 < 預兆數就觸發並給建議", () => {
  const { g, st } = explored(["a", "b", "c"]);
  g.onHostAction("draw", { type: "omen" });
  const cur = st.currentPid();
  assert.strictEqual(st.s.players[cur].cards.length, 1);
  assert.ok(st.s.hauntCheck);
  g.onHostAction("hauntRoll", { total: 3 });
  assert.strictEqual(st.s.hauntCheck.triggered, false);
  g.onHostAction("draw", { type: "omen" });
  g.onHostAction("draw", { type: "omen" });
  g.onHostAction("hauntRoll", { total: 2 });
  assert.strictEqual(st.s.hauntCheck.triggered, true);
  const sug = st.s.suggestion;
  assert.ok(sug && st.haunts.has(sug.no));
});

test("叛徒規則：最高、最低、左手邊、觸發者", () => {
  const { st } = explored(["a", "b", "c"]);
  const h = (rule, stat) => ({ traitor: { rule, stat } });
  st.s.players.b.stats.kno = 7;
  assert.strictEqual(st.traitorFor(h("highest", "kno"), "a").traitor, "b");
  st.s.players.c.stats.san = 0;
  assert.strictEqual(st.traitorFor(h("lowest", "san"), "a").traitor, "c");
  assert.strictEqual(st.traitorFor(h("left"), "c").traitor, "a");
  assert.strictEqual(st.traitorFor(h("trigger"), "b").traitor, "b");
  assert.strictEqual(st.traitorFor(h("solo"), "b").traitor, null);
});

test("鬼魂開始：劇本只送到自己的手機；iPad 只拿公開資訊", () => {
  const { g, st } = explored(["a", "b", "c"]);
  g.onHostAction("startHaunt", { no: 1, traitor: "b" });
  assert.strictEqual(st.s.phase, "haunt");
  const sv = JSON.stringify(g.screenView());
  assert.ok(!sv.includes("在第 8 輪結束前"), "iPad 拿不到陣營私有內容");
  const pb = g.playerView("b");
  assert.strictEqual(pb.script.role, "traitor");
  assert.ok(JSON.stringify(pb).includes("在第 8 輪結束前"));
  const pa = g.playerView("a");
  assert.strictEqual(pa.script.role, "heroes");
  assert.ok(!JSON.stringify(pa).includes("在第 8 輪結束前"), "英雄拿不到叛徒劇本");
  assert.deepStrictEqual(pa.script.mates, ["c"]);
  // 可揭露的段落：按公開後 iPad 才看得到
  g.onPlayerAction("b", "reveal", { idx: 2 });
  assert.ok(JSON.stringify(g.screenView()).includes("齒輪的詛咒"));
  assert.throws(() => st.reveal("b", { idx: 0 }), /cantReveal|不能公開/);
});

test("隱藏叛徒：iPad 和其他手機都看不出是誰", () => {
  const { g } = explored(["a", "b", "c"]);
  g.onHostAction("startHaunt", { no: 2, traitor: "c" });
  const sv = g.screenView();
  assert.strictEqual(sv.haunt.traitor, null);
  assert.strictEqual(sv.haunt.assign, null);
  assert.deepStrictEqual(g.playerView("a").script.mates, []);
  assert.strictEqual(g.playerView("c").script.role, "traitor");
});

test("怪物數值：控制者一直看得到，公開後大家才看得到", () => {
  const { g, st } = explored(["a", "b"]);
  g.onHostAction("startHaunt", { no: 1, traitor: "a" });
  g.onHostAction("monster", { typeId: "gear-imp", key: "ground:0:0", count: 3 });
  const tok = st.s.tokens.find((t) => t.kind === "monster");
  assert.strictEqual(tok.controller, "a");
  assert.ok(g.playerView("a").tokens.find((t) => t.id === tok.id).stats);
  assert.ok(!g.playerView("b").tokens.find((t) => t.id === tok.id).stats);
  assert.ok(!g.screenView().tokens.find((t) => t.id === tok.id).stats);
  g.onPlayerAction("a", "reveal", { kind: "monster", tokenId: tok.id });
  assert.ok(g.screenView().tokens.find((t) => t.id === tok.id).stats);
  g.onPlayerAction("b", "monsterStat", { tokenId: tok.id, stat: "mgt", delta: 1 }); // 不是控制者，沒效
  assert.strictEqual(tok.stats.mgt, 2);
  g.onPlayerAction("a", "monsterStat", { tokenId: tok.id, stat: "mgt", delta: 1 });
  assert.strictEqual(st.s.tokens.find((t) => t.id === tok.id).stats.mgt, 3);
});

test("各自為戰：每個人都拿到同一份劇本、沒有隊友", () => {
  const { g } = explored(["a", "b", "c"]);
  g.onHostAction("startHaunt", { no: 3 });
  for (const pid of ["a", "b", "c"]) {
    assert.strictEqual(g.playerView(pid).script.role, "solo");
    assert.deepStrictEqual(g.playerView(pid).script.mates, []);
  }
});

test("雙 iPad：資訊板鑰匙、連線狀態、從資訊板放怪物", () => {
  const { room, g } = explored(["a", "b"], 5);
  const v = g.screenView();
  assert.ok(typeof v.boardKey === "string" && v.boardKey.length >= 10);
  assert.strictEqual(v.boardOn, false);
  room.boardSocketId = "sock1";
  assert.strictEqual(g.screenView().boardOn, true);
  assert.strictEqual(g.screenView().placing, null);
  g.onHostAction("placing", { typeId: "seeker", count: 2 });
  const p = g.screenView().placing;
  assert.strictEqual(p.typeId, "seeker");
  assert.strictEqual(p.count, 2);
  g.onHostAction("placing", null);
  assert.strictEqual(g.screenView().placing, null);
  // 手機看不到資訊板鑰匙
  assert.ok(!JSON.stringify(g.playerView("a")).includes(v.boardKey));
});
