// 殺三國 S2（12-11）：正式登記、iPad 代答先後手／輪選、畫面資料不外洩、透過平台介面打完一整局
const test = require("node:test");
const assert = require("node:assert");
const SanshaGame = require("../server/games/sansha");
const { createGame, listGames } = require("../server/games");
const { mulberry32, fakeRoom } = require("./helpers");

function newGame(seed = 3) {
  const room = fakeRoom(["a", "b"]);
  const g = new SanshaGame(room, { rng: mulberry32(seed) });
  g.start();
  return { room, g };
}
// 照目前的詢問，用機器人答案走一步：先後手、輪選從 iPad 代答，其他從手機
function step(g, rng) {
  const q = g.engine.pending;
  if (!q) return false;
  if (q.kind === "toss" || q.kind === "draft") {
    const pid = q.to[0];
    g.onHostAction("answer", Object.assign({ askId: q.id }, q.specs[pid].bot(rng)));
    return true;
  }
  for (const pid of q.to) {
    if (q.answers[pid] !== undefined || g.engine.pending !== q) continue;
    g.onPlayerAction(pid, "answer", Object.assign({ askId: q.id }, q.specs[pid].bot(rng)));
  }
  return true;
}

test("殺三國正式登記：大廳可以點、固定 2 人、會先停在玩法說明", () => {
  const gm = listGames().find((x) => x.id === "sansha");
  assert.ok(gm && gm.available);
  assert.strictEqual(gm.maxPlayers, 2);
  assert.strictEqual(gm.strictMax, true);
  const room = fakeRoom(["a", "b"]);
  room.game = createGame("sansha", room, {});
  room.game.start();
  assert.strictEqual(room.game.screenView().phase, "howto");
  room.game.onHostAction("next");
  assert.strictEqual(room.game.screenView().phase, "toss");
  room.game.dispose();
});

test("先後手、輪選由 iPad 代答；其他詢問 iPad 不能代答", () => {
  const { g } = newGame();
  assert.strictEqual(g.screenView().phase, "toss");
  g.onHostAction("answer", { askId: 99, card: 0, side: "red" }); // 舊的詢問：忽略
  assert.strictEqual(g.screenView().phase, "toss");
  g.onHostAction("answer", { card: 1, side: "blue" });
  const v = g.screenView();
  assert.strictEqual(v.phase, "draft");
  assert.ok(v.toss && v.toss.side === "blue" && v.toss.card === 1);
  assert.strictEqual(v.draft.seq.length, 6);
  assert.deepStrictEqual(v.draft.seq.map((s) => s.n), [1, 2, 2, 2, 2, 1]);
  assert.strictEqual(v.draft.seq[0].pid, g.engine.picker);
  // 輪選：選錯數量會丟錯，選對就換下一步
  const q = g.engine.pending;
  assert.throws(() => g.onHostAction("answer", { askId: q.id, slots: [0, 1] }));
  g.onHostAction("answer", { askId: q.id, slots: [q.specs[q.to[0]].data.slots[0]] });
  assert.strictEqual(g.screenView().draft.step, 1);
  // 跑到主副將：iPad 的 answer 不會代替玩家設定
  const rng = mulberry32(5);
  while (g.engine.pending.kind === "draft") step(g, rng);
  assert.strictEqual(g.engine.pending.kind, "assign");
  const id = g.engine.pending.id;
  g.onHostAction("answer", { main: "x", sub: "y" });
  assert.strictEqual(g.engine.pending.id, id);
  assert.deepStrictEqual(g.engine.pending.answers, {});
  g.dispose();
});

test("畫面資料：iPad 看不到手牌和暗將；手機只看得到自己的手牌、自己選到的暗將", () => {
  const { g } = newGame(11);
  const rng = mulberry32(2);
  while (g.engine.phase === "toss" || g.engine.phase === "draft") step(g, rng);
  const pool = g.engine.setup.pool;
  const scr = g.screenView();
  for (const s of scr.pool) if (s.dark) assert.strictEqual(s.key, null, "iPad 不能看到暗將");
  for (const pid of ["a", "b"]) {
    const pv = g.playerView(pid);
    for (const s of pv.pool) {
      const real = pool[s.slot];
      if (real.dark && real.by !== pid) assert.strictEqual(s.key, null, "不能看到對手的暗將");
      if (real.dark && real.by === pid) assert.strictEqual(s.key, real.key, "自己的暗將要看得到");
    }
  }
  while (g.engine.phase !== "battle") step(g, rng);
  while (!g.engine.pending || g.engine.pending.kind !== "play") step(g, rng);
  const scr2 = g.screenView();
  assert.strictEqual(scr2.hands, undefined);
  assert.strictEqual(JSON.stringify(scr2).includes('"hands"'), false);
  for (const pid of ["a", "b"]) {
    const pv = g.playerView(pid);
    const mine = Object.values(g.engine.heroes).filter((h) => h.owner === pid).map((h) => h.id);
    assert.deepStrictEqual(pv.hands.map((h) => h.hero).sort(), mine.sort());
  }
  // 靜態資料：武將、技能說明、牌名都有
  assert.ok(scr2.defs.heroes.liubei.name);
  assert.ok(scr2.defs.skills.rende.desc);
  assert.ok(scr2.defs.cards.sha.desc);
  for (const h of Object.values(scr2.defs.heroes)) for (const s of h.skills) assert.ok(scr2.defs.skills[s], "技能說明缺 " + s);
  for (const k of Object.keys(scr2.defs.cards)) assert.ok(scr2.defs.cards[k].desc, "牌說明缺 " + k);
  g.dispose();
});

test("透過平台介面（iPad 代答＋手機 answer）用機器人打完 5 局都分出勝負", () => {
  for (let seed = 1; seed <= 5; seed++) {
    const { g } = newGame(seed * 7);
    const rng = mulberry32(seed);
    let n = 0;
    while (g.phase !== "final" && n < 20000) {
      step(g, rng);
      n++;
    }
    assert.strictEqual(g.phase, "final", "seed " + seed);
    const v = g.screenView();
    assert.ok(v.winner === "a" || v.winner === "b");
    g.dispose();
  }
});

test("殺三國資料檢查工具沒有錯誤（武將、技能、外觀、頭像）", () => {
  const { execFileSync } = require("child_process");
  const out = execFileSync(process.execPath, [require("path").join(__dirname, "../tools/sansha-check.js")], { encoding: "utf8" });
  assert.match(out, /沒有錯誤/);
});

// 12-15 試玩修正：結束後手機的「再來一局」（雙方都按才重開）、「回大廳」；等待資訊不外洩題目後半
test("結束後：再來一局要雙方都按、回大廳任一方按就結束", () => {
  const { room, g } = newGame(5);
  const rng = mulberry32(7);
  for (let i = 0; i < 20000 && g.phase !== "final"; i++) step(g, rng);
  assert.strictEqual(g.phase, "final");
  let ended = 0;
  let started = null;
  room.endGame = () => ended++;
  room.startGame = (id) => (started = id);
  g.onPlayerAction("a", "again", {});
  assert.strictEqual(ended, 0);
  assert.deepStrictEqual(g.playerView("b").again, ["a"]);
  g.onPlayerAction("b", "again", {});
  assert.strictEqual(ended, 1);
  assert.strictEqual(started, "sansha");
  g.onPlayerAction("a", "lobby", {});
  assert.strictEqual(ended, 2);
});

test("等待資訊：公開武將和題目名稱，不公開題目後半（可能有手牌）", () => {
  const { g } = newGame(6);
  const rng = mulberry32(8);
  let seen = 0;
  for (let i = 0; i < 20000 && g.phase !== "final"; i++) {
    const q = g.engine.pending;
    if (q && q.kind !== "toss" && q.kind !== "draft") {
      const w = g.screenView().waiting;
      const sp = q.specs[q.to[0]];
      if (w.topic) {
        assert.ok(String(sp.prompt).startsWith(w.topic));
        assert.ok(!/【.*】[♠♥♣♦]/.test(w.topic));
        seen++;
      }
      if (q.kind === "wuxie") assert.ok(/無懈可擊/.test(sp.prompt) && !/^要用/.test(sp.prompt));
    }
    step(g, rng);
  }
  assert.ok(seen > 0);
});

test("電腦對手（測試模式）：1 位玩家就能開，電腦自己回答，打得完、不記戰績", async () => {
  const room = fakeRoom(["a"]);
  assert.throws(() => new SanshaGame(room, {}));
  const g = new SanshaGame(room, { rng: mulberry32(11), vs: 1, botMs: 0 });
  g.start();
  assert.strictEqual(g.screenView().sides.find((s) => s.id === "bot").name, "電腦");
  const rng = mulberry32(12);
  try {
    for (let i = 0; i < 40000 && g.phase !== "final"; i++) {
      const q = g.engine.pending;
      if (q && q.to.includes("a") && q.answers.a === undefined) g.onPlayerAction("a", "answer", Object.assign({ askId: q.id }, q.specs.a.bot(rng)));
      else await new Promise((r) => setTimeout(r, 0));
    }
    assert.strictEqual(g.phase, "final");
    assert.ok(g.recorded);
  } finally {
    g.dispose();
  }
  const two = fakeRoom(["a", "b"]);
  assert.throws(() => new SanshaGame(two, { vs: 1 }));
});

test("判定後停一下（beat）：不問任何人、手機沒有題目，時間到才往下走", () => {
  let seen = 0;
  for (let seed = 1; seed < 40 && !seen; seed++) {
    const room = fakeRoom(["a", "b"]);
    const g = new SanshaGame(room, { rng: mulberry32(seed), beatMs: 2500 });
    g.start();
    const rng = mulberry32(seed * 3);
    try {
      for (let i = 0; i < 20000 && g.engine.phase !== "over"; i++) {
        const q = g.engine.pending;
        if (!q) break;
        if (q.kind === "beat") {
          seen++;
          assert.deepStrictEqual(q.to, []);
          assert.strictEqual(g.playerView("a").ask, null);
          assert.strictEqual(g.screenView().waiting.kind, "beat");
          assert.ok(g.timerDue, "要排計時器");
          g.engine.timeout();
          g.sync();
          assert.notStrictEqual(g.engine.pending, q);
          break;
        }
        step(g, rng);
      }
    } finally {
      g.dispose();
    }
  }
  assert.ok(seen > 0, "打了好幾局都沒遇到判定");
});
