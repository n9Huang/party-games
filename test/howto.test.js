// 玩法說明卡（12-11）：開始前的說明關卡（server/games/index.js 的 HowtoGate）＋每款遊戲都有說明文字
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const { createGame, listGames } = require("../server/games");
const BingoGame = require("../server/games/bingo");
const { fakeRoom } = require("./helpers");

const I18N = path.join(__dirname, "..", "public", "i18n");
const zh = JSON.parse(fs.readFileSync(path.join(I18N, "zh-TW.json"), "utf8"));
const en = JSON.parse(fs.readFileSync(path.join(I18N, "en.json"), "utf8"));

test("賓果、按鈴、你畫我猜：先停在說明，主持人按開始才真的開始", () => {
  for (const id of ["bingo", "buzzer", "draw"]) {
    const room = fakeRoom(["a", "b"]);
    room.game = createGame(id, room, {});
    room.game.start();
    assert.strictEqual(room.game.screenView().phase, "howto", id);
    assert.strictEqual(room.game.playerView("a").phase, "howto", id);
    assert.strictEqual(room.game.screenView().id, id);
    assert.strictEqual(room.game.constructor.meta.id, id, "主題等 meta 照原本的遊戲");
    room.game.onPlayerAction("a", "anything", {}); // 說明時手機按什麼都沒反應
    room.game.onHostAction("pause");
    assert.strictEqual(room.game.screenView().phase, "howto");
    room.game.onHostAction("next");
    assert.notStrictEqual(room.game.screenView().phase, "howto", id);
    room.game.dispose();
  }
});

test("說明時才加入的人也算在遊戲裡（遊戲到開始時才建立）", () => {
  const room = fakeRoom(["a", "b"]);
  room.game = createGame("bingo", room, { lines: 2 });
  room.game.start();
  room.add("c");
  room.game.onHostAction("next");
  assert.ok(room.game instanceof BingoGame);
  assert.strictEqual(room.game.targetLines, 2, "設定有帶過去");
  assert.ok(room.game.playerView("c"));
  room.game.dispose();
});

test("自己有說明畫面的遊戲不多一步：搶答、冰壺、冰上滾球", () => {
  for (const id of ["quiz", "curling", "marble"]) {
    const room = fakeRoom(["a", "b"]);
    const g = createGame(id, room, {});
    assert.notStrictEqual(g.constructor.name, "HowtoGate", id);
    g.dispose();
  }
});

test("每款遊戲都有說明：大螢幕 3–5 條、手機 2–3 條，繁中和英文都有", () => {
  for (const gm of listGames().filter((g) => g.available)) {
    const n = (d, pre) => [1, 2, 3, 4, 5].filter((i) => d[`game.${gm.id}.${pre}.${i}`]).length;
    assert.ok(n(zh, "howto") >= 3 && n(zh, "howto") <= 5, gm.id + " 大螢幕");
    assert.ok(n(zh, "phHowto") >= 2 && n(zh, "phHowto") <= 3, gm.id + " 手機");
    assert.strictEqual(n(en, "howto"), n(zh, "howto"), gm.id + " 英文大螢幕");
    assert.strictEqual(n(en, "phHowto"), n(zh, "phHowto"), gm.id + " 英文手機");
  }
});
