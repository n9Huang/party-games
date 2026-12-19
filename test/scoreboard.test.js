// 房間總分排行（12-18）：server/rooms.js 每一場記分、名次變化、總分歸零
const test = require("node:test");
const assert = require("node:assert");
const { Room } = require("../server/rooms");

function makeRoom(ids) {
  const emit = () => {};
  const io = { to: () => ({ to: () => ({ emit }), emit }), sockets: { sockets: new Map() } };
  const room = new Room({ io }, "TEST");
  ids.forEach((id, i) => room.players.set(id, { id, name: id, avatar: "🙂", score: 0, socketId: "s" + id, visible: true, joinedAt: i }));
  return room;
}
function play(room, gameId, scores) {
  room.startGame(gameId, {});
  for (const [id, d] of Object.entries(scores)) room.addScore(id, d);
  room.endGame();
}

test("還沒有人得分：沒有排行（大廳不顯示按鈕）", () => {
  const room = makeRoom(["a", "b"]);
  assert.strictEqual(room.scoreboard(), null);
  room.startGame("quiz", {});
  room.endGame(); // 開了又結束、沒人得分：不算一場
  assert.strictEqual(room.scoreboard(), null);
});

test("每一場各記分；有參加沒得分算 0，中途才加入的人前面那場是 null", () => {
  const room = makeRoom(["a", "b"]);
  play(room, "quiz", { a: 100, b: 40 });
  room.players.set("c", { id: "c", name: "c", avatar: "🙂", score: 0, socketId: "sc", visible: true, joinedAt: 9 });
  play(room, "buzzer", { b: 120, c: -10 });
  const b = room.scoreboard();
  assert.deepStrictEqual(b.rounds.map((r) => r.gameId), ["quiz", "buzzer"]);
  assert.strictEqual(b.rounds[1].icon, "🔔");
  const row = (id) => b.rows.find((r) => r.id === id);
  assert.deepStrictEqual(b.rows.map((r) => r.id), ["b", "a", "c"]);
  assert.deepStrictEqual(row("a").cells, [100, 0]);
  assert.deepStrictEqual(row("c").cells, [null, -10]);
  assert.strictEqual(row("b").score, 160);
  assert.strictEqual(row("b").last, 120);
  // 名次變化：跟這一場開始前比（b 從 2 → 1，a 從 1 → 2）
  assert.strictEqual(row("b").change, 1);
  assert.strictEqual(row("a").change, -1);
  assert.strictEqual(row("c").change, 0); // 開場前已在房間（0 分第 3 名），名次沒變
});

test("只有一場時不顯示名次變化", () => {
  const room = makeRoom(["a", "b"]);
  play(room, "quiz", { a: 10 });
  assert.ok(room.scoreboard().rows.every((r) => r.change === null));
});

test("同一款再玩一次算兩場；總分歸零一起清", () => {
  const room = makeRoom(["a"]);
  play(room, "quiz", { a: 10 });
  play(room, "quiz", { a: 20 });
  assert.strictEqual(room.scoreboard().rounds.length, 2);
  room.resetScores();
  assert.strictEqual(room.scoreboard(), null);
  assert.strictEqual(room.players.get("a").score, 0);
});

test("手機版：前三名＋自己", () => {
  const room = makeRoom(["a", "b", "c", "d"]);
  play(room, "quiz", { a: 40, b: 30, c: 20, d: 10 });
  const m = room.scoreboardFor("d");
  assert.deepStrictEqual(m.top.map((r) => r.id), ["a", "b", "c"]);
  assert.strictEqual(m.me.rank, 4);
  assert.deepStrictEqual(m.me.cells, [10]);
});
