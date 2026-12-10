// 我畫你猜：計分、畫家優先、選題、猜題鎖定、畫家分、斷線、題庫格式
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const DrawGame = require("../server/games/draw");
const { fakeRoom } = require("./helpers");

const { scoreFor } = DrawGame;
const { LOCK_MS, PRIORITY_MS } = DrawGame.consts;

function setup(ids, options) {
  const room = fakeRoom(ids || ["a", "b", "c", "d"]);
  const g = new DrawGame(room, options || {});
  g.start();
  return { room, g };
}
// 讓 x 當畫家、選第 card 張卡、開始畫
function toDrawing(g, x, card) {
  g.onPlayerAction(x, "claim", { round: g.round }, Date.now());
  g.onPlayerAction(x, "pick", { idx: card || 0 });
  g.onHostAction("start");
}
const at = (g, ms) => g.startAt + ms;
const wrongIdx = (g, n) => [0, 1, 2, 3].filter((i) => i !== g.card.answer)[n || 0];
const guess = (g, id, idx, ms) => g.onPlayerAction(id, "guess", { round: g.round, idx }, at(g, ms));

test("計分：前半線性、後半保底、×2、×難度", () => {
  const T = 60000;
  assert.equal(scoreFor(0, true, "easy", T), 20);
  assert.equal(scoreFor(0, false, "easy", T), -10);
  assert.equal(scoreFor(30000, true, "easy", T), 4);
  assert.equal(scoreFor(30000, false, "easy", T), -4);
  assert.equal(scoreFor(15000, true, "easy", T), 12); // 10−4＝6 ×2
  assert.equal(scoreFor(50000, true, "hard", T), 8); // 後半 2 ×2 ×2
  assert.equal(scoreFor(0, true, "hard", T), 40);
  assert.equal(scoreFor(0, true, "medium", T), 30);
});

test("設定：預設 8 回合、45 秒；不合法退回預設", () => {
  const { g } = setup();
  assert.equal(g.totalRounds, 8);
  assert.equal(g.roundMs, 45000);
  const { g: g2 } = setup(null, { rounds: 15, roundSec: 120 });
  assert.deepEqual([g2.totalRounds, g2.roundMs], [15, 120000]);
  const { g: g3 } = setup(null, { rounds: 7, roundSec: 50 });
  assert.deepEqual([g3.totalRounds, g3.roundMs], [8, 45000]);
});

test("第一回合大家都能搶；第一個搶到的當畫家", () => {
  const { g } = setup();
  assert.equal(g.priorityIds, null);
  g.onPlayerAction("b", "claim", { round: 1 }, Date.now());
  g.onPlayerAction("c", "claim", { round: 1 }, Date.now());
  assert.equal(g.drawer, "b");
  assert.equal(g.phase, "pick");
});

test("畫家優先：畫過的人要等 5 秒", () => {
  const { g } = setup();
  toDrawing(g, "a");
  g.onHostAction("next"); // 提早公布
  g.onHostAction("next"); // 下一回合
  assert.equal(g.phase, "select");
  assert.ok(g.priorityIds.has("b") && !g.priorityIds.has("a"));
  const now = Date.now();
  g.onPlayerAction("a", "claim", { round: g.round }, now);
  assert.equal(g.drawer, null, "畫過的人優先時間內不能搶");
  assert.equal(g.playerView("a").canClaim, false);
  assert.equal(g.playerView("b").canClaim, true);
  g.onPlayerAction("a", "claim", { round: g.round }, now + PRIORITY_MS + 10);
  assert.equal(g.drawer, "a", "優先時間過了大家都能搶");
  g.dispose();
});

test("3 張卡：易中難各一、答案只給畫家", () => {
  const { g } = setup();
  g.onPlayerAction("a", "claim", { round: 1 }, Date.now());
  const va = g.playerView("a");
  assert.deepEqual(va.candidates.map((c) => c.level), ["easy", "medium", "hard"]);
  assert.equal(g.playerView("b").candidates, null);
  assert.equal(g.screenView().answer, null);
  g.onPlayerAction("b", "pick", { idx: 2 }); // 不是畫家不能選
  assert.equal(g.phase, "pick");
  g.onPlayerAction("a", "pick", { idx: 2 });
  assert.equal(g.phase, "ready");
  assert.equal(g.card.level, "hard");
  assert.ok(g.playerView("a").myAnswer);
  assert.equal(g.playerView("b").myAnswer, null);
  assert.equal(g.playerView("b").options, null, "還沒開始畫，選項不給");
  assert.ok(g.used.has(g.card.id));
});

test("猜錯：鎖 2.5 秒；最多猜 2 次；同一個選項不能再猜", () => {
  const { g } = setup();
  toDrawing(g, "a");
  guess(g, "b", wrongIdx(g, 0), 1000);
  assert.equal(g.guesses.get("b").length, 1);
  guess(g, "b", wrongIdx(g, 1), 2000);
  assert.equal(g.guesses.get("b").length, 1, "鎖定中");
  guess(g, "b", wrongIdx(g, 0), 1000 + LOCK_MS + 10);
  assert.equal(g.guesses.get("b").length, 1, "同一個選項");
  guess(g, "b", wrongIdx(g, 1), 1000 + LOCK_MS + 10);
  assert.equal(g.guesses.get("b").length, 2);
  assert.ok(g.isDone("b"));
  guess(g, "b", g.card.answer, 9000);
  assert.equal(g.guesses.get("b").length, 2, "用完 2 次");
  g.dispose();
});

test("畫家不能猜；答對後不能再猜", () => {
  const { g } = setup();
  toDrawing(g, "a");
  guess(g, "a", g.card.answer, 100);
  assert.equal(g.guesses.has("a"), false);
  guess(g, "b", g.card.answer, 100);
  guess(g, "b", wrongIdx(g), 5000);
  assert.equal(g.guesses.get("b").length, 1);
  g.dispose();
});

test("公布：每次猜都算分加總；畫家拿前 3 名平均（12-10 不打折）", async () => {
  const { room, g } = setup(["a", "b", "c", "d", "e"], { roundSec: 60 });
  g.onPlayerAction("a", "claim", { round: 1 }, Date.now());
  g.onPlayerAction("a", "pick", { idx: 0 }); // 簡單
  g.onHostAction("start");
  guess(g, "b", g.card.answer, 0); // +20
  guess(g, "c", wrongIdx(g), 0); // −10
  guess(g, "c", g.card.answer, 15000); // +12 → 共 2
  guess(g, "d", g.card.answer, 30000); // +4
  // e 不猜
  g.onHostAction("next");
  assert.equal(g.phase, "reveal");
  const res = Object.fromEntries(g.results.map((r) => [r.id, r.score]));
  assert.deepEqual(res, { b: 20, c: 2, d: 4 });
  // 畫家：答對那一筆 20、12、4 → 平均 12（12-10 拿掉 ×0.5）
  assert.equal(g.drawerResult.score, 12);
  assert.equal(room.getPlayer("a").score, 12);
  assert.equal(g.playerView("e").myResult.missed, true);
  assert.equal(g.playerView("a").myResult.drawer, true);
  assert.equal(g.screenView().answer, g.card.answer);
  g.dispose();
});

test("沒人答對：畫家 0 分", () => {
  const { g } = setup();
  toDrawing(g, "a");
  guess(g, "b", wrongIdx(g), 100);
  g.onHostAction("next");
  assert.equal(g.drawerResult.score, 0);
  assert.equal(g.results[0].score, -10 * 1);
});

test("大家都猜完就提早公布", async () => {
  const { g } = setup(["a", "b", "c"]);
  toDrawing(g, "a");
  guess(g, "b", g.card.answer, 100);
  guess(g, "c", g.card.answer, 200);
  await new Promise((r) => setImmediate(r));
  assert.equal(g.phase, "reveal");
  g.dispose();
});

test("回合數到了：公布後下一步是最終排名", () => {
  const { g } = setup(["a", "b", "c"], { rounds: 5 });
  for (let i = 0; i < 5; i++) {
    toDrawing(g, ["a", "b", "c"][i % 3]);
    // 優先時間：直接讓優先名單的人搶（toDrawing 用的人可能不在名單，換成名單第一個）
    if (g.phase !== "drawing") {
      const id = [...g.priorityIds][0];
      toDrawing(g, id);
    }
    g.onHostAction("next");
    assert.equal(g.phase, "reveal");
    g.onHostAction("next");
  }
  assert.equal(g.phase, "final");
  assert.equal(g.playerView("a").podium.length, 3);
});

test("跳過：不算回合數", () => {
  const { g } = setup();
  toDrawing(g, "a");
  g.onHostAction("skip");
  assert.equal(g.phase, "select");
  assert.equal(g.round, 1);
  g.dispose();
});

test("畫家選題時斷線：重新搶畫家；畫的時候斷線繼續", () => {
  const { room, g } = setup();
  g.onPlayerAction("a", "claim", { round: 1 }, Date.now());
  room.setStatus("a", "offline");
  g.onPresenceChange();
  assert.equal(g.phase, "select");
  assert.equal(g.round, 1);
  room.setStatus("a", "online");
  toDrawing(g, "b");
  room.setStatus("b", "offline");
  g.onPresenceChange();
  assert.equal(g.phase, "drawing");
  g.dispose();
});

test("暫停：不能猜，恢復後作答時間往後延", () => {
  const { g } = setup();
  toDrawing(g, "a");
  const start = g.startAt;
  g.onHostAction("pause");
  guess(g, "b", g.card.answer, 100);
  assert.equal(g.guesses.has("b"), false);
  g.pausedAt -= 3000; // 假裝暫停了 3 秒
  g.onHostAction("resume");
  assert.ok(g.startAt >= start + 3000);
  g.dispose();
});

test("題庫：data/draw-bank.json 每組格式正確、id 不重複、三種難度都有", () => {
  const bank = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "data", "draw-bank.json"), "utf8"));
  const bad = bank.filter((e) => !DrawGame.validEntry(e)).map((e) => e && e.id);
  assert.deepEqual(bad, [], "格式錯誤的題組");
  const ids = bank.map((e) => e.id);
  assert.equal(new Set(ids).size, ids.length, "id 重複");
  for (const lv of ["easy", "medium", "hard"]) assert.ok(bank.some((e) => e.level === lv), lv);
  // 同一組 4 個選項不能重複（不然四選一會有兩個一樣的）
  const dup = bank.filter((e) => new Set(e.options.map((o) => o.zh)).size !== 4 || new Set(e.options.map((o) => o.en.toLowerCase())).size !== 4).map((e) => e.id);
  assert.deepEqual(dup, [], "選項重複");
});
