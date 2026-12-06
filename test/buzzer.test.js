// 按鈴搶答：排序、延遲補償、判對錯、換下一位、斷線移出
const test = require("node:test");
const assert = require("node:assert");
const BuzzerGame = require("../server/games/buzzer");
const { fakeRoom } = require("./helpers");

function setup(ids, options) {
  const room = fakeRoom(ids || ["a", "b", "c"]);
  const g = new BuzzerGame(room, options || {});
  g.start();
  return { room, g };
}
// 收集時間到：直接公布（不等 300 ms 計時器）
const flush = (g) => {
  if (g.collectTimer) {
    g.clearCollect();
    g.promote();
  }
};
const buzz = (g, id, afterMs) => g.onPlayerAction(id, "buzz", { round: g.round }, g.openAt + afterMs);

test("設定：預設 +10、不扣分、不限時；不合法的值退回預設", () => {
  const { g } = setup();
  assert.equal(g.points, 10);
  assert.equal(g.wrongMode, 0);
  assert.equal(g.answerMs, 0);
  const { g: g2 } = setup(["a"], { points: 20, wrong: 2, answerSec: 5 });
  assert.deepEqual([g2.points, g2.wrongMode, g2.answerMs], [20, 2, 5000]);
  const { g: g3 } = setup(["a"], { points: 7, wrong: 9, answerSec: 3 });
  assert.deepEqual([g3.points, g3.wrongMode, g3.answerMs], [10, 0, 0]);
});

test("待命時按無效；開始後第一個按下要等收集時間才公布", () => {
  const { g } = setup();
  g.onPlayerAction("a", "buzz", {}, Date.now());
  assert.equal(g.buzzes.size, 0);
  g.onHostAction("open");
  assert.equal(g.phase, "open");
  buzz(g, "b", 200);
  assert.equal(g.phase, "open", "收集中還沒公布");
  assert.ok(g.collectTimer);
  flush(g);
  assert.equal(g.phase, "answering");
  assert.equal(g.current, "b");
  g.dispose();
});

test("收集時間內晚到但反應比較快的人排前面（延遲補償）", () => {
  const { room, g } = setup();
  room.getRtt = (id) => (id === "c" ? 300 : 0);
  g.onHostAction("open");
  buzz(g, "a", 500); // 伺服器 500 ms 收到，延遲 0 → 500
  buzz(g, "c", 600); // 600 ms 收到，延遲 300 → 300
  flush(g);
  assert.equal(g.current, "c");
  assert.deepEqual(g.pending(), ["a"]);
});

test("延遲補償最多 400 ms", () => {
  const { room, g } = setup();
  room.getRtt = () => 5000;
  g.onHostAction("open");
  buzz(g, "a", 1000);
  assert.equal(g.buzzes.get("a"), 600);
  g.dispose();
});

test("同一題每人只能按一次", () => {
  const { g } = setup();
  g.onHostAction("open");
  buzz(g, "a", 100);
  buzz(g, "a", 50);
  assert.equal(g.buzzes.get("a"), 100);
  g.dispose();
});

test("答對：加分、回待命", () => {
  const { room, g } = setup();
  g.onHostAction("open");
  buzz(g, "a", 100);
  flush(g);
  g.onHostAction("correct");
  assert.equal(g.phase, "ready");
  assert.equal(g.sessionScores.get("a"), 10);
  assert.equal(room.getPlayer("a").score, 10);
  assert.deepEqual({ ...g.lastResult }, { id: "a", correct: true, delta: 10, round: 1 });
});

test("答錯：換第二快；被判錯的人這題不能再按", () => {
  const { g } = setup();
  g.onHostAction("open");
  buzz(g, "a", 100);
  buzz(g, "b", 200);
  flush(g);
  g.onHostAction("wrong");
  assert.equal(g.current, "b");
  assert.equal(g.phase, "answering");
  assert.equal(g.sessionScores.get("a") || 0, 0, "預設不扣分");
  buzz(g, "a", 900);
  assert.ok(!g.pending().includes("a"));
});

test("答錯而且沒人排隊：回到開放，等別人按", () => {
  const { g } = setup();
  g.onHostAction("open");
  buzz(g, "a", 100);
  flush(g);
  g.onHostAction("wrong");
  assert.equal(g.phase, "open");
  assert.equal(g.current, null);
  buzz(g, "c", 3000);
  flush(g);
  assert.equal(g.current, "c");
});

test("回答中有人按：直接排進隊伍，不另外等收集時間", () => {
  const { g } = setup();
  g.onHostAction("open");
  buzz(g, "a", 100);
  flush(g);
  buzz(g, "b", 2000);
  assert.equal(g.collectTimer, null);
  assert.deepEqual(g.pending(), ["b"]);
});

test("答錯扣分：扣一半、扣同分", () => {
  const half = setup(["a", "b"], { points: 5, wrong: 1 }).g;
  half.onHostAction("open");
  buzz(half, "a", 100);
  flush(half);
  half.onHostAction("wrong");
  assert.equal(half.sessionScores.get("a"), -2.5);
  half.dispose();
  const full = setup(["a", "b"], { points: 20, wrong: 2 }).g;
  full.onHostAction("open");
  buzz(full, "a", 100);
  flush(full);
  full.onHostAction("wrong");
  assert.equal(full.sessionScores.get("a"), -20);
  full.dispose();
});

test("跳過：不計分、回待命；下一題重新開始大家都能按", () => {
  const { g } = setup();
  g.onHostAction("open");
  buzz(g, "a", 100);
  flush(g);
  g.onHostAction("wrong");
  g.onHostAction("skip");
  assert.equal(g.phase, "ready");
  assert.equal(g.lastResult.skip, true);
  g.onHostAction("open");
  assert.equal(g.round, 2);
  buzz(g, "a", 100);
  assert.ok(g.buzzes.has("a"), "上一題被判錯，下一題可以按");
  g.dispose();
});

test("上一題送出、晚到的按鈴不算", () => {
  const { g } = setup();
  g.onHostAction("open");
  g.onHostAction("skip");
  g.onHostAction("open");
  g.onPlayerAction("a", "buzz", { round: 1 }, Date.now());
  assert.equal(g.buzzes.size, 0);
});

test("回答時間：有設定才倒數", () => {
  const { g } = setup(["a"], { answerSec: 10 });
  g.onHostAction("open");
  buzz(g, "a", 100);
  flush(g);
  assert.ok(g.answerDue > Date.now() + 9000);
  const { g: g2 } = setup(["a"]);
  g2.onHostAction("open");
  buzz(g2, "a", 100);
  flush(g2);
  assert.equal(g2.answerDue, null);
});

test("正在回答的人被移出：換下一位", () => {
  const { room, g } = setup();
  g.onHostAction("open");
  buzz(g, "a", 100);
  buzz(g, "b", 200);
  flush(g);
  room.players.delete("a");
  g.onPlayerRemoved("a");
  assert.equal(g.current, "b");
});

test("暫停時不能按、不能判", () => {
  const { g } = setup();
  g.onHostAction("open");
  g.onHostAction("pause");
  buzz(g, "a", 100);
  assert.equal(g.buzzes.size, 0);
  g.onHostAction("resume");
  buzz(g, "a", 100);
  flush(g);
  g.onHostAction("pause");
  g.onHostAction("correct");
  assert.equal(g.phase, "answering");
});

test("手機畫面：自己的狀態與排隊名次；排隊名單不給毫秒", () => {
  const { g } = setup();
  assert.equal(g.playerView("a").me, "wait");
  g.onHostAction("open");
  assert.equal(g.playerView("a").me, "canBuzz");
  buzz(g, "a", 100);
  buzz(g, "b", 200);
  flush(g);
  assert.equal(g.playerView("a").me, "answering");
  const vb = g.playerView("b");
  assert.equal(vb.me, "queued");
  assert.equal(vb.myPos, 1);
  assert.equal(vb.queue[0].reactionMs, undefined);
  assert.equal(vb.current.id, "a", "大家都看得到誰在回答");
  g.onHostAction("wrong");
  assert.equal(g.playerView("a").me, "out");
  assert.equal(g.playerView("c").me, "canBuzz");
});

test("結束：最終排名", () => {
  const { g } = setup();
  g.onHostAction("open");
  buzz(g, "b", 100);
  flush(g);
  g.onHostAction("correct");
  g.onHostAction("finish");
  assert.equal(g.phase, "final");
  assert.equal(g.screenView().leaderboard[0].id, "b");
  assert.equal(g.playerView("b").podium[0].id, "b");
});

test("這題結束後（待命）沒有排隊名單", () => {
  const { g } = setup();
  g.onHostAction("open");
  buzz(g, "a", 100);
  buzz(g, "b", 200);
  flush(g);
  g.onHostAction("correct");
  assert.deepEqual(g.screenView().queue, []);
  assert.equal(g.playerView("b").me, "wait");
});
