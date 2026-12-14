// 殺三國測試工具（不是測試檔本身）：快速開一局、清空手牌、塞指定的牌、單獨跑某段結算
const { Engine } = require("../server/games/sansha/engine");
const { mulberry32 } = require("./helpers");
const HEROES = require("../data/sansha/heroes.json").heroes.map((h) => h.key);

// 跑完開局（先後手、輪選、主副將、開始），然後把場面清乾淨：
// red / blue：[主將, 副將]；紅方玩家 "R"、藍方玩家 "B"
// 行動順序固定為：紅副 → 藍副 → 紅主 → 藍主（測試好寫；實際順序由先後手決定，另外測）
function battle({ red, blue, seed = 1 } = {}) {
  const want = [...red, ...blue];
  const pool = [...want, ...HEROES.filter((k) => !want.includes(k))].slice(0, 10);
  const e = new Engine(["R", "B"], { rng: mulberry32(seed), heroKeys: pool });
  e.answer("R", { card: 0, side: "red" });
  const wantOf = { R: red, B: blue };
  while (e.pending && e.pending.kind === "draft") {
    const pid = e.pending.to[0];
    const { count, slots } = e.pending.specs[pid].data;
    const mine = slots.filter((s) => wantOf[pid].includes(e.setup.pool[s].key));
    const rest = slots.filter((s) => !want.includes(e.setup.pool[s].key));
    e.answer(pid, { slots: [...mine, ...rest].slice(0, count) });
  }
  e.answer("R", { main: red[0], sub: red[1] });
  e.answer("B", { main: blue[0], sub: blue[1] });
  e.answer("R", {});
  e.answer("B", {});
  reset(e);
  e.order = [red[1], blue[1], red[0], blue[0]];
  return e;
}

// 所有牌收回牌堆、武將回到滿血正常狀態、停掉原本的流程
function reset(e) {
  for (const c of Object.values(e.cards)) {
    if (c.zone === "deck") continue;
    e._take(c);
    e._put(c, "deckBottom");
  }
  for (const h of Object.values(e.heroes)) {
    // 卡牌、技能的測試都用武將原本的體力（主將 +1 另外在 sansha-flow 測）
    h.maxHp = e.heroDefs[h.key].hp;
    h.hp = h.maxHp;
    h.alive = true;
    h.chained = false;
    h.flipped = false;
    h.adv = 0;
    h.ret = 0;
  }
  e.turn = null;
  e.pending = null;
  e.gen = null;
  e.logs = [];
  e.extraTurns = [];
}

function find(e, { key, suit, rank, not } = {}) {
  const c = e.deck.find((x) => (!key || x.key === key) && (!suit || x.suit === suit) && (!rank || x.rank === rank) && (!not || !not.includes(x)));
  if (!c) throw new Error(`牌堆找不到 ${key || ""} ${suit || ""} ${rank || ""}`);
  return c;
}
// 塞一張牌到某位武將手上
function give(e, hid, key, o = {}) {
  const c = find(e, Object.assign({ key }, o));
  e._take(c);
  e._put(c, "hand", e.heroes[hid]);
  return c;
}
// 直接裝備（不觸發時機）
function equip(e, hid, key, o = {}) {
  const c = find(e, Object.assign({ key }, o));
  const h = e.heroes[hid];
  e._take(c);
  c.zone = "equip";
  c.owner = hid;
  h.equip[e.cardDefs[key].type] = c;
  return c;
}
// 放到牌堆頂（下一張摸到／判定到）；可以連放，最後放的在最上面
function top(e, o) {
  const c = find(e, o);
  e._take(c);
  e._put(c, "deckTop");
  return c;
}
// 單獨跑一段結算（generator），跑到第一個詢問停下
function run(e, gen) {
  e.gen = gen;
  e._advance(undefined);
  return e;
}
// 跑某位武將的回合
function turn(e, hid) {
  return run(e, e.runTurn(e.heroes[hid], false));
}
// 只跑某位武將的出牌階段（不抽牌，手牌完全由測試決定）
function play(e, hid) {
  const h = e.heroes[hid];
  e.turnCount++;
  e.turn = { hero: h, n: e.turnCount, phase: "play", shaCount: 0, shaUsedOrPlayed: false, jiu: 0, jiuUsed: false, used: {}, skip: {}, ended: false, extra: false };
  return run(e, e.phase_play(h));
}
// 出牌階段選一個動作
function act(e, a) {
  return e.answer(e.pending.to[0], a);
}
function opt(e, pred) {
  return ask(e).data.options.find(pred);
}
// 目前詢問（問給 pid；沒給就第一個人）
function ask(e, pid) {
  const q = e.pending;
  if (!q) return null;
  const p = pid || q.to[0];
  return q.specs[p] ? { kind: q.kind, to: q.to, prompt: q.specs[p].prompt, data: q.specs[p].data } : { kind: q.kind, to: q.to };
}
// 一直用預設答案（＝不出、不發動）跑到某種詢問出現，或沒有詢問
function skipUntil(e, kind, pid, max = 200) {
  for (let i = 0; i < max && e.pending; i++) {
    if (e.pending.kind === kind && (!pid || e.pending.to.includes(pid))) return ask(e, pid);
    e.timeout();
  }
  return e.pending && e.pending.kind === kind ? ask(e, pid) : null;
}
// 全部用預設答案跑完
function finish(e, max = 500) {
  for (let i = 0; i < max && e.pending; i++) e.timeout();
}
function hp(e, hid) {
  return e.heroes[hid].hp;
}
function logs(e) {
  return e.logs.map((l) => l.text);
}
function logHas(e, re) {
  return e.logs.some((l) => re.test(l.text));
}

module.exports = { play, act, opt, battle, reset, give, equip, top, run, turn, ask, skipUntil, finish, hp, logs, logHas, find, HEROES };
