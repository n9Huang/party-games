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
  for (const [i, pid] of x.st.s.order.entries()) x.g.onPlayerAction(pid, "pick", { charId: ["heather", "rhinehardt", "zoe", "zostra", "peter", "darrin"][i] });
  x.st.s.first = x.st.s.order[0]; // 先手固定第一個座位（預設是生日最近的人）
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
  const nos = new Set(HillState.allHaunts(d.haunts).map((h) => h.no));
  for (let n = 1; n <= 100; n++) assert.ok(nos.has(n) && d.haunts.traitors[n], "真相 " + n);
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
  g.onPlayerAction("a", "pick", { charId: "heather" });
  assert.throws(() => st.pick("b", "heather"), /err.hh.charTaken|已經有人選/);
  // 同一張卡的另一面也不能拿；自己可以翻面換
  assert.throws(() => st.pick("b", "jenny"), /err.hh.charTaken|已經有人選/);
  g.onPlayerAction("a", "pick", { charId: "jenny" });
  assert.strictEqual(st.s.players.a.charId, "jenny");
  g.onPlayerAction("a", "pick", { charId: "heather" });
  g.onHostAction("begin");
  assert.strictEqual(st.s.phase, "explore");
  assert.ok(st.s.players.b.charId && st.s.players.c.charId);
  assert.strictEqual(st.s.tokens.filter((t) => t.kind === "hero").length, 3);
  assert.ok(st.s.tokens.every((t) => t.key === "ground:0:1"), "大家從大門外開始");
  assert.strictEqual(st.s.tiles["ground:0:1"].roomId, "front-steps");
  assert.strictEqual(st.distance("ground:0:1", "ground:0:0"), 1, "走進入口大室算 1 步");
});

test("翻房間：只抽這層能放的、旋轉只在對得上門的角度之間、確認後棋子走進去", () => {
  const { g, st } = explored(["a", "b"]);
  g.onHostAction("move", { tokenId: st.heroToken("a").id, key: "ground:0:0" });
  st.s.moved = {};
  // 入口大室的門：上（門廳）右左、下（大門外）；往左翻
  g.onHostAction("explore", { floor: "ground", x: -1, y: 0, fromKey: "ground:0:0" });
  const p = st.s.pending;
  assert.ok(p);
  assert.ok(st.rooms.get(p.roomId).floors.includes("ground"));
  for (const r of p.rots) assert.strictEqual(HillState.rotDoors(st.rooms.get(p.roomId).doors, r)[1], 1, "新房間要有朝右的門");
  g.onHostAction("rotate");
  assert.ok(p.rots.includes(st.s.pending.rot));
  g.onHostAction("placeTile");
  assert.ok(st.s.tiles["ground:-1:0"]);
  const hero = st.heroToken("a");
  assert.strictEqual(hero.key, "ground:-1:0");
  assert.strictEqual(st.s.moved[hero.id], 1);
  // 大門外已經是起點格
  assert.throws(() => st.explore(null, "ground", 0, 1, "ground:0:0"), /occupied|已經有房間/);
});

test("一樓大廳 1×3：入口、門廳、大樓梯；門廳上已有房間不能翻", () => {
  const { st } = explored(["a"]);
  assert.strictEqual(st.s.tiles["ground:0:0"].roomId, "entrance-hall");
  assert.strictEqual(st.s.tiles["ground:0:-1"].roomId, "foyer");
  assert.strictEqual(st.s.tiles["ground:0:-2"].roomId, "grand-staircase");
  assert.strictEqual(st.distance("ground:0:0", "ground:0:-2"), 2);
  assert.throws(() => st.explore(null, "ground", 0, -1, "ground:0:0"), /occupied|已經有房間/);
  assert.throws(() => st.explore(null, "ground", 0, -3, "ground:0:-2"), /noDoor|沒有門/, "大樓梯只有朝門廳的門");
});

test("把棋子拖到「?」：放下時走進新房間、步數＝到門口的格數＋1；取消則不動", () => {
  const { g, st } = explored(["a", "b"]);
  const hero = st.heroToken("b"); // 不是現在回合的人也可以
  g.onHostAction("explore", { floor: "ground", x: 1, y: -1, fromKey: "ground:0:-1", tokenId: hero.id });
  assert.strictEqual(st.s.pending.tok.d, 3, "大門外→入口→門廳＝2，再＋1");
  g.onHostAction("cancelTile");
  assert.strictEqual(hero.key, "ground:0:1");
  g.onHostAction("explore", { floor: "ground", x: 1, y: -1, fromKey: "ground:0:-1", tokenId: hero.id });
  g.onHostAction("placeTile");
  assert.strictEqual(hero.key, "ground:1:-1");
  assert.strictEqual(st.s.moved[hero.id], 3);
  assert.strictEqual(st.heroToken("a").key, "ground:0:1", "輪到的人沒被拉走");
});

test("指定房間：從牌堆挑一間放到門外", () => {
  const { g, st } = explored(["a"]);
  g.onHostAction("explore", { floor: "ground", x: -1, y: 0, fromKey: "ground:0:0", roomId: "nursery" });
  assert.strictEqual(st.s.pending.roomId, "nursery");
  assert.ok(!st.s.roomDeck.includes("nursery"));
  assert.ok(!g.screenView().roomsLeft.includes("nursery"));
});
test("移動距離照門算；上一步還原", () => {
  const { g, st } = explored(["a", "b"]);
  g.onHostAction("explore", { floor: "ground", x: 1, y: 0, fromKey: "ground:0:0" });
  g.onHostAction("placeTile");
  const hero = st.heroToken("b");
  g.onHostAction("move", { tokenId: hero.id, key: "ground:1:0" });
  assert.strictEqual(st.s.moved[hero.id], 2);
  g.onHostAction("move", { tokenId: hero.id, key: "upper:0:0" });
  assert.strictEqual(st.s.moved[hero.id], 3, "換樓層算 1");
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
  assert.ok(sug && (sug.no === null || st.haunts.has(sug.no)), "查不到（房間不在交叉表）就是 null，讓 iPad 自己選");
});

test("叛徒規則：最高、最低、左手邊、觸發者", () => {
  const { st } = explored(["a", "b", "c"]);
  const h = (rule, stat) => ({ traitor: { rule, stat } });
  st.s.players.b.stats.kno = 7;
  assert.strictEqual(st.traitorFor(h("highest", "kno"), "a").traitor, "b");
  st.s.players.c.stats.san = 0;
  st.s.players.a.stats.san = 4; // 避免剛好同分
  assert.strictEqual(st.traitorFor(h("lowest", "san"), "a").traitor, "c");
  assert.strictEqual(st.traitorFor(h("left"), "c").traitor, "a");
  assert.strictEqual(st.traitorFor(h("trigger"), "b").traitor, "b");
  assert.strictEqual(st.traitorFor(h("solo"), "b").traitor, null);
});

test("奸徒規則（試算表新種類）：揭露者除外、指定角色、最老／最小、右方女性、左右兩人、其他全部、同分", () => {
  const { st } = explored(["a", "b", "c", "d"]); // a heather(女18) b rhinehardt(男62) c zoe(女8) d zostra(女37)
  const T = (r) => st.traitorFor({ traitor: r }, "a");
  for (const p of ["a", "b", "c", "d"]) for (const k of ["spd", "mgt", "san", "kno"]) st.s.players[p].stats[k] = 3;
  st.s.players.a.stats.kno = 7;
  st.s.players.c.stats.kno = 6;
  assert.strictEqual(T({ rule: "highest", stat: "kno" }).traitor, "a");
  assert.strictEqual(T({ rule: "highest", stat: "kno", ex: true }).traitor, "c");
  // 同分：揭露者優先；揭露者不在同分裡 → 揭露者左邊最近的人
  st.s.players.a.stats.kno = 3;
  st.s.players.c.stats.kno = 3;
  assert.strictEqual(T({ rule: "highest", stat: "kno" }).traitor, "a");
  const tie = T({ rule: "highest", stat: "kno", ex: true });
  assert.strictEqual(tie.traitor, "b");
  assert.deepStrictEqual(tie.ties, ["b", "c", "d"]);
  // 指定角色在場就是他，不在場照數值
  assert.strictEqual(T({ rule: "highest", stat: "san", char: "zoe" }).traitor, "c");
  st.s.players.d.stats.san = 6;
  assert.strictEqual(T({ rule: "highest", stat: "san", char: "ox" }).traitor, "d");
  assert.strictEqual(T({ rule: "oldest" }).traitor, "b");
  assert.strictEqual(T({ rule: "youngest" }).traitor, "c");
  assert.strictEqual(T({ rule: "youngest", ex: true }).traitor, "c");
  assert.strictEqual(st.traitorFor({ traitor: { rule: "youngest", ex: true } }, "c").traitor, "a");
  assert.strictEqual(T({ rule: "oldestMale" }).traitor, "b");
  assert.strictEqual(T({ rule: "rightFemale" }).traitor, "d", "a 的右邊是 d");
  assert.strictEqual(st.traitorFor({ traitor: { rule: "rightFemale" } }, "c").traitor, "a", "c 右邊 b 是男的 → 再右邊 a");
  assert.deepStrictEqual(T({ rule: "leftRight" }).traitors, ["b", "d"]);
  assert.deepStrictEqual(T({ rule: "others" }).traitors, ["b", "c", "d"]);
  st.s.players.c.stats.kno = 7;
  assert.deepStrictEqual(T({ rule: "othersExceptHighest", stat: "kno" }).traitors, ["a", "b", "d"]);
  st.s.players.d.cards = ["om-box", "it-01"];
  assert.strictEqual(T({ rule: "mostCards" }).traitor, "d");
  assert.strictEqual(T({ rule: "none" }).traitor, null);
  // 陣亡跳過
  st.s.players.b.dead = true;
  assert.strictEqual(T({ rule: "left" }).traitor, "c");
});

test("揭露真相：查交叉表（預兆×房間）、換房間預兆重查、多位奸徒", () => {
  const { g, st } = explored(["a", "b", "c"]);
  const k = Object.keys(st.s.tiles)[0];
  st.s.tiles[k].roomId = "kitchen";
  st.s.lastOmen = { cardId: "om-girl", key: k, by: "a" };
  g.onHostAction("suggest", {});
  assert.strictEqual(st.s.suggestion.no, 16); // 廚房 × 女孩
  assert.strictEqual(st.s.suggestion.roomId, "kitchen");
  g.onHostAction("resuggest", { roomId: "pentagram-chamber" });
  assert.strictEqual(st.s.suggestion.no, 26);
  g.onHostAction("resuggest", { omenId: "om-book" });
  assert.strictEqual(st.s.suggestion.no, 50);
  g.onHostAction("resuggest", { roomId: "charred-room", omenId: "om-cat" }); // ★ 不適用
  assert.strictEqual(st.s.suggestion.no, null);
  g.onHostAction("resuggest", { roomId: "pentagram-chamber", omenId: "om-ring" }); // 26：左邊
  assert.strictEqual(st.s.suggestion.traitor, "b");
  g.onHostAction("resuggest", { no: 51 }); // 揭露者以外全部
  assert.deepStrictEqual(st.s.suggestion.traitors, ["b", "c"]);
  g.onHostAction("startHaunt", { no: 51, traitor: ["b", "c"] });
  assert.strictEqual(g.playerView("b").script.role, "traitor");
  assert.strictEqual(g.playerView("b").script.stub, false, "51 已經有譯本");
  assert.deepStrictEqual(g.playerView("b").script.mates, ["c"]);
  assert.strictEqual(g.playerView("a").script.role, "heroes");
  assert.deepStrictEqual(g.screenView().haunt.traitors, ["b", "c"]);
});

test("劇本譯本：1–100 都有、奸徒拿奸徒手冊、英雄拿求生手冊、iPad 只有引言", () => {
  const { g, st } = explored(["a", "b", "c"]);
  for (let n = 1; n <= 101; n++) assert.ok(st.haunts.get(n) && !st.haunts.get(n).stub, "真相 " + n);
  g.onHostAction("startHaunt", { no: 87, traitor: "b" });
  const tb = g.playerView("b").script, ta = g.playerView("a").script;
  assert.strictEqual(tb.role, "traitor");
  assert.ok(JSON.stringify(tb).includes("惡作劇"));
  assert.ok(ta.intro.includes("姊妹惡靈"));
  assert.ok(!JSON.stringify(ta).includes("如何做出一個惡作劇"), "英雄拿不到奸徒手冊");
  assert.ok(!JSON.stringify(g.screenView()).includes("姊妹惡靈"), "iPad 拿不到求生手冊");
  assert.ok(g.defsScreen.haunts.find((x) => x.no === 87).intro.includes("撕裂成兩半"), "iPad 有引言（開始時唸）");
  assert.ok(tb.sections.some((x) => x.tab === "win"));
});

test("隱藏奸徒（34／43／97）：不用選奸徒，iPad 拿不到誰是奸徒", () => {
  const { g } = explored(["a", "b", "c"]);
  g.onHostAction("startHaunt", { no: 34 });
  const sv = g.screenView();
  assert.strictEqual(sv.haunt.hidden, true);
  assert.strictEqual(sv.haunt.traitor, null);
  assert.strictEqual(g.playerView("a").script.hidden, true);
});

test("鬼魂開始：劇本只送到自己的手機；iPad 只拿公開資訊", () => {
  const { g, st } = explored(["a", "b", "c"]);
  g.onHostAction("startHaunt", { no: 901, traitor: "b" });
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
  g.onHostAction("startHaunt", { no: 902, traitor: "c" });
  const sv = g.screenView();
  assert.strictEqual(sv.haunt.traitor, null);
  assert.strictEqual(sv.haunt.assign, null);
  assert.deepStrictEqual(g.playerView("a").script.mates, []);
  assert.strictEqual(g.playerView("c").script.role, "traitor");
});

test("怪物數值：控制者一直看得到，公開後大家才看得到", () => {
  const { g, st } = explored(["a", "b"]);
  g.onHostAction("startHaunt", { no: 901, traitor: "a" });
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
  g.onHostAction("startHaunt", { no: 903 });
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

test("設置清單一鍵放：房間已翻開→放那裡；沒翻到→放備用房間；@traitor＝叛徒所在房間", () => {
  const { g, st } = explored(["a", "b"]);
  g.onHostAction("startHaunt", { no: 901, traitor: "b" });
  // 塔樓還沒翻 → 屋頂臺階
  const at = g.screenView().haunt.setupAt;
  assert.strictEqual(st.s.tiles[at[0]].roomId, "roof-landing");
  assert.strictEqual(at[1], st.heroToken("b").key);
  assert.strictEqual(at[2], null, "沒有怪物的設置不能一鍵放");
  g.onHostAction("setupPlace", { i: 0 });
  assert.ok(st.s.haunt.setupDone[0]);
  assert.ok(st.s.tokens.some((t) => t.kind === "monster" && t.typeId === "clock-guard" && t.key === at[0]));
  g.onHostAction("setupPlace", { i: 1 });
  assert.strictEqual(st.s.tokens.find((t) => t.typeId === "gear-imp").count, 3);
});

test("0～12 計數：叫出來、加減、上下限、收起", () => {
  const { g, st } = explored(["a", "b"]);
  assert.strictEqual(g.screenView().counter, null);
  g.onHostAction("counter", { op: "show" });
  g.onHostAction("counter", { op: "dec" });
  assert.strictEqual(st.s.counter.n, 0);
  g.onHostAction("counter", { op: "set", n: 15 });
  assert.strictEqual(st.s.counter.n, 12);
  g.onHostAction("counter", { op: "set", n: 5 });
  g.onHostAction("counter", { op: "inc" });
  assert.strictEqual(g.screenView().counter.n, 6);
  g.onHostAction("counter", { op: "hide" });
  assert.strictEqual(st.s.counter, null);
});

test("板塊表：屋頂也能抽樓上的房間；上鎖的房間每扇門上鎖、點掉一扇", () => {
  const { g, st } = explored(["a"]);
  assert.strictEqual(st.data.rooms.length, 68);
  assert.ok(st.fits("bedroom", "roof"), "寢室是樓上，屋頂也能放");
  assert.ok(!st.fits("bedroom", "ground"));
  g.onHostAction("explore", { floor: "upper", x: 1, y: 0, fromKey: "upper:0:0", roomId: "locked-room" });
  g.onHostAction("placeTile");
  const t = st.s.tiles["upper:1:0"];
  assert.deepStrictEqual(t.locks, st.doorsAt("upper:1:0"));
  const d = t.locks.findIndex(Boolean);
  g.onHostAction("unlock", { key: "upper:1:0", dir: d });
  assert.strictEqual(st.s.tiles["upper:1:0"].locks[d], 0);
  // 用「上鎖」標記鎖別的房間
  g.onHostAction("marker", { key: "upper:0:0", typeId: "lock" });
  assert.deepStrictEqual(st.s.tiles["upper:0:0"].locks, [1, 1, 1, 1]);
});

test("房間相連：地下樓梯↔門廳、煤滑槽單向、隱藏通道成對、植物↔樹屋；數量上限", () => {
  const { g, st } = explored(["a"]);
  g.onHostAction("explore", { floor: "basement", x: 1, y: 0, fromKey: "basement:0:0", roomId: "stairs-from-basement" });
  g.onHostAction("placeTile");
  const L = () => g.screenView().links;
  assert.ok(L().some((l) => l.a === "basement:1:0" && l.b === "ground:0:-1" && !l.oneway));
  g.onHostAction("explore", { floor: "ground", x: -1, y: 0, fromKey: "ground:0:0", roomId: "coal-chute" });
  g.onHostAction("placeTile");
  assert.ok(L().some((l) => l.a === "ground:-1:0" && l.b === "basement:0:0" && l.oneway));
  g.onHostAction("marker", { key: "ground:0:-1", typeId: "secret-passage" });
  assert.ok(!L().some((l) => l.kind === "secret-passage"), "只有一個還不相連");
  g.onHostAction("marker", { key: "upper:0:0", typeId: "secret-passage" });
  assert.ok(L().some((l) => l.kind === "secret-passage"));
  assert.throws(() => st.addMarker(null, "roof:0:0", "secret-passage"), /markerMax|放完/);
  g.onHostAction("marker", { key: "roof:0:0", typeId: "plant" });
  assert.ok(!L().some((l) => l.kind === "plant"), "樹屋還沒翻");
  g.onHostAction("explore", { floor: "ground", x: 1, y: 0, fromKey: "ground:0:0", roomId: "tree-house" });
  g.onHostAction("placeTile");
  assert.ok(L().some((l) => l.kind === "plant" && l.a === "roof:0:0" && l.b === "ground:1:0"));
});

test("棄牌堆：丟掉的物品留著；洗衣房跟棄牌堆換牌", () => {
  const { g, st } = explored(["a", "b"]);
  g.onHostAction("draw", { type: "item" });
  const c1 = st.s.card.id;
  g.onPlayerAction(st.s.card.by || "a", "cardDone", {});
  const owner = Object.keys(st.s.players).find((pid) => st.s.players[pid].cards.includes(c1));
  g.onPlayerAction(owner, "give", { cardId: c1 });
  assert.deepStrictEqual(g.screenView().discard.item, [c1]);
  st.s.players[owner].cards.push(st.s.decks.item.shift());
  const mine = st.s.players[owner].cards[0];
  g.onPlayerAction(owner, "swapDiscard", { give: mine, take: c1 });
  assert.ok(st.s.players[owner].cards.includes(c1));
  assert.deepStrictEqual(st.s.discard.item, [mine]);
});

test("排座位、先手：座位＝行動順序；預設生日最近的人先；隨機先手；回合數；iPad 桌面骰子算目前的人", () => {
  const { g, st, room } = newGame(["a", "b", "c"]);
  g.onPlayerAction("a", "pick", { charId: "heather" });
  g.onHostAction("seats", { order: ["c", "a", "b"] });
  assert.deepStrictEqual(st.s.order, ["c", "a", "b"], "還沒選角色的人也排進座位");
  g.onPlayerAction("b", "pick", { charId: "zoe" });
  g.onPlayerAction("c", "pick", { charId: "zostra" });
  assert.ok(["a", "b", "c"].includes(st.firstPid()));
  g.onHostAction("randomFirst");
  const f = st.s.first;
  assert.ok(f && st.s.firstN === 1);
  assert.strictEqual(g.screenView().first, f);
  g.onHostAction("begin");
  assert.strictEqual(st.currentPid(), f, "先手先動");
  assert.strictEqual(g.screenView().round, 1);
  for (let i = 0; i < 3; i++) g.onHostAction("nextTurn");
  assert.strictEqual(st.currentPid(), f);
  assert.strictEqual(g.screenView().round, 2, "大家都輪過一次＝第 2 回合");
  // 遊戲中換座位：目前的人、回合數不變
  g.onHostAction("seats", { order: ["b", "c", "a"] });
  assert.strictEqual(st.currentPid(), f);
  assert.strictEqual(st.round(), 2);
  g.onHostAction("dice", { n: 3 });
  assert.strictEqual(st.s.dice.by, f);
  assert.strictEqual(st.s.dice.faces.length, 3);
  assert.ok(room);
});

test("手機小地圖：只能走一步到相鄰、已翻開的房間", () => {
  const { g, st } = explored(["a", "b"]);
  const hero = st.heroToken("a");
  const next = st.neighbors(hero.key);
  assert.ok(next.length, "起點旁邊有房間");
  const far = Object.keys(st.s.tiles).find((k) => k !== hero.key && !next.includes(k));
  g.onPlayerAction("a", "step", { key: next[0] });
  assert.strictEqual(st.heroToken("a").key, next[0]);
  assert.strictEqual(st.s.moved[hero.id], 1);
  if (far && !st.neighbors(next[0]).includes(far)) {
    g.onPlayerAction("a", "step", { key: far });
    assert.notStrictEqual(st.heroToken("a").key, far);
    assert.strictEqual(g.playerView("a").err.key, "err.hh.notNext");
  }
  assert.deepStrictEqual(g.playerView("a").steps.a, st.neighbors(next[0]));
});

test("上樓：站在梯間，手機可以一步走到上臺階，也能走回來", () => {
  const { g, st } = explored(["a", "b"]);
  const stair = st.tileOf("grand-staircase");
  const upper = st.tileOf("upper-landing");
  assert.ok(stair && upper);
  assert.ok(st.neighbors(stair).includes(upper));
  assert.ok(st.neighbors(upper).includes(stair));
  const pid = st.currentPid();
  st.heroToken(pid).key = stair;
  g.onPlayerAction(pid, "step", { key: upper });
  assert.strictEqual(st.heroToken(pid).key, upper);
  assert.ok(g.screenView().steps[pid].includes(stair));
});

test("不靠門的出口：螺旋梯單向通到各層臺階、樓座跳到舞廳（舞廳翻出來才有）、煤滑槽單向", () => {
  const { st } = explored(["a", "b"]);
  const put = (roomId, floor, x, y) => (st.s.tiles[`${floor}:${x}:${y}`] = { roomId, rot: 0 });
  put("spiral-staircase", "ground", 3, 3);
  const sp = "ground:3:3";
  const ex = st.neighbors(sp);
  for (const id of ["upper-landing", "basement-landing", "roof-landing"]) assert.ok(ex.includes(st.tileOf(id)), id);
  assert.ok(!st.neighbors(st.tileOf("upper-landing")).includes(sp), "螺旋梯是單向");
  put("gallery", "upper", 4, 4);
  assert.ok(!st.links().some((l) => l.a === "upper:4:4"), "舞廳還沒翻出來");
  put("ballroom", "ground", 5, 5);
  assert.ok(st.neighbors("upper:4:4").includes("ground:5:5"));
  assert.ok(!st.neighbors("ground:5:5").includes("upper:4:4"));
  put("coal-chute", "ground", 6, 6);
  assert.ok(st.neighbors("ground:6:6").includes(st.tileOf("basement-landing")));
});

test("升降機符號：可以到上一層或下一層的臺階（一樓＝門廳），算 2 步", () => {
  const { g, st } = explored(["a", "b"]);
  st.s.tiles["basement:2:2"] = { roomId: "laundry", rot: 0 };
  const foyer = st.tileOf("foyer");
  assert.ok(st.neighbors("basement:2:2").includes(foyer));
  assert.ok(!st.neighbors(foyer).includes("basement:2:2"), "單向");
  assert.strictEqual(st.distance("basement:2:2", foyer), 2);
  const pid = st.currentPid();
  const tok = st.heroToken(pid);
  tok.key = "basement:2:2";
  st.s.moved[tok.id] = 0;
  g.onPlayerAction(pid, "step", { key: foyer });
  assert.strictEqual(st.s.moved[tok.id], 2);
});
