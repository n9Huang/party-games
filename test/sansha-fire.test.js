// 火攻的火柱（iPad）：傷害紀錄帶 fx，只有火攻直接燒到的人有
const test = require("node:test");
const assert = require("node:assert");
const K = require("./sansha-kit");
const B1 = { red: ["liubei", "lvmeng"], blue: ["zhoutai", "diaochan"] };

function huogong(e, burn) {
  const shown = K.give(e, "diaochan", "tao", { suit: "heart" });
  const mine = K.give(e, "lvmeng", "shan", { suit: "heart" });
  const c = K.give(e, "lvmeng", "huogong");
  K.play(e, "lvmeng");
  K.act(e, { type: "card", cardId: c.id, targets: ["diaochan"] });
  K.skipUntil(e, "chooseCard", "B");
  e.answer("B", { cards: [shown.id] });
  e.answer("R", { cards: burn ? [mine.id] : [] });
  return e.logs.filter((l) => l.type === "damage");
}

test("火攻燒到：傷害紀錄帶 fx；沒棄牌就沒有", () => {
  assert.deepStrictEqual(huogong(K.battle(B1), true).map((l) => [l.hero, l.fx]), [["diaochan", "huogong"]]);
  assert.equal(huogong(K.battle(B1), false).length, 0);
});

test("鐵索傳導到的人、火殺都不放火柱", () => {
  const e = K.battle(B1);
  e.heroes.diaochan.chained = e.heroes.zhoutai.chained = true;
  assert.deepStrictEqual(huogong(e, true).map((l) => [l.hero, l.fx]), [["diaochan", "huogong"], ["zhoutai", undefined]]);
  const f = K.battle(B1);
  const c = K.give(f, "lvmeng", "sha_fire");
  K.play(f, "lvmeng");
  K.act(f, { type: "card", cardId: c.id, targets: ["diaochan"] });
  K.skipUntil(f, "play");
  assert.deepStrictEqual(f.logs.filter((l) => l.type === "damage").map((l) => [l.element, l.fx]), [["fire", undefined]]);
});
