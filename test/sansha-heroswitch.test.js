// 12-20 殺三國武將列表：iPad 關掉的武將（選項 off）不進選將池
const test = require("node:test");
const assert = require("node:assert");
const SanshaGame = require("../server/games/sansha");
const { mulberry32, fakeRoom } = require("./helpers");
const ALL = Object.keys(SanshaGame.DEFS.heroes);

function draftPool(off, seed) {
  const g = new SanshaGame(fakeRoom(["R", "B"]), { rng: mulberry32(seed), off });
  g.start();
  g.onPlayerAction("B", "answer", { askId: g.engine.pending.id, card: 1, side: "blue" });
  const keys = g.engine.setup.pool.map((s) => s.key);
  g.dispose && g.dispose();
  return keys;
}

test("關掉的武將不會出現在選將的 10 張裡", () => {
  const off = ALL.slice(0, ALL.length - 12); // 只留 12 位
  const left = new Set(ALL.slice(ALL.length - 12));
  for (let seed = 1; seed <= 20; seed++) {
    const pool = draftPool(off, seed);
    assert.equal(pool.length, 10);
    pool.forEach((k) => assert.ok(left.has(k), `${k} 已關掉卻出現`));
  }
});

test("開著的少於 10 位就不理會（照全部武將）；沒給 off 也照全部", () => {
  const g1 = new SanshaGame(fakeRoom(["R", "B"]), { off: ALL.slice(0, ALL.length - 9) });
  assert.equal(g1.engine.heroPool.length, ALL.length);
  const g2 = new SanshaGame(fakeRoom(["R", "B"]), {});
  assert.equal(g2.engine.heroPool.length, ALL.length);
  const g3 = new SanshaGame(fakeRoom(["R", "B"]), { off: ["simayi", "沒有這個"] });
  assert.equal(g3.engine.heroPool.length, ALL.length - 1);
});

test("說明畫面可以改開局選項", () => {
  const { createGame } = require("../server/games");
  const room = fakeRoom(["R", "B"]);
  const gate = createGame("sansha", room, { vs: 0 });
  gate.onHostAction("options", { off: ["simayi"] });
  assert.deepStrictEqual(gate.options, { vs: 0, off: ["simayi"] });
});
