// 殺三國模擬：兩個機器人隨機出合法的牌對打 N 局（預設 1000），檢查不當機、不卡住、每局分出勝負
// 用法：node tools/sansha-sim.js [局數] [起始種子]
const { Engine } = require("../server/games/sansha/engine");
const { mulberry32 } = require("../test/helpers");

const N = Number(process.argv[2]) || 1000;
const SEED = Number(process.argv[3]) || 1;
const MAX_ASKS = 200000;

function playOne(seed) {
  const rng = mulberry32(seed);
  const e = new Engine(["A", "B"], { rng });
  let asks = 0;
  while (e.pending) {
    if (++asks > MAX_ASKS) throw new Error(`超過 ${MAX_ASKS} 次詢問（疑似卡住）`);
    const q = e.pending;
    // 偶爾模擬逾時（用預設答案）
    if (rng() < 0.05) {
      e.timeout();
      continue;
    }
    const who = q.mode === "any" ? [q.to[Math.floor(rng() * q.to.length)]] : q.to;
    for (const p of who) {
      if (e.pending !== q) break;
      e.botAnswer(p);
    }
  }
  if (!e.winner) throw new Error("流程結束但沒有贏家");
  checkCards(e);
  return { winner: e.winner, turns: e.turnCount, asks };
}

// 牌的總數不能變（158 張都要在某個區域，含木牛流馬下面的牌、鄧艾的田）
function checkCards(e) {
  let n = e.deck.length + e.discardPile.length + e.process.length;
  for (const h of Object.values(e.heroes)) n += e.cardsOf(h, { judge: true }).length + h.onCard.length + h.muniu.length + h.tian.length;
  if (n !== Object.keys(e.cards).length) throw new Error(`牌數不對：${n}／${Object.keys(e.cards).length}`);
}

const t0 = Date.now();
let fails = 0;
const wins = { A: 0, B: 0 };
let turns = 0;
let maxTurns = 0;
for (let i = 0; i < N; i++) {
  const seed = SEED + i;
  try {
    const r = playOne(seed);
    wins[r.winner]++;
    turns += r.turns;
    maxTurns = Math.max(maxTurns, r.turns);
  } catch (err) {
    fails++;
    if (fails <= 5) console.error(`種子 ${seed} 失敗：`, err && err.stack ? err.stack : err);
  }
}
console.log(`殺三國模擬 ${N} 局：失敗 ${fails}，紅方勝 ${wins.A}、藍方勝 ${wins.B}，平均 ${(turns / Math.max(1, N - fails)).toFixed(1)} 回合、最多 ${maxTurns} 回合，耗時 ${Date.now() - t0}ms`);
process.exit(fails ? 1 : 0);
