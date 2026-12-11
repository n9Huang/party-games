// 冰上滾球：每人一顆彈珠，大家同時發射、同時滑行、互相碰撞，停在越中心分數越高。三局，每局最高 50 分。
// 規格：冰上滾球/冰上滾球-規則與數值.md
// 分工（即時遊戲模式，同派對冰壺）：伺服器管「第幾局、誰在場上、誰發射了、分數」；
// 物理、道具、金幣都在大螢幕（public/js/games/marble-screen.js）跑。手機的瞄準、轉向走 player:stream，伺服器只檢查身分就轉給大螢幕；
// 所有彈珠停下後，大螢幕回報每顆的位置和撿到的金幣數，分數由伺服器算。
//
// 流程：ready（說明＋手機校正，主持按開始）→ 每局：aim（瞄準＋甩手機鎖定力道；倒數結束沒發射的人 20% 自動發射）
//       → roll（滑行，手機左右擺轉向）→ result（顯示這局分數，4.5 秒自動下一局）→ … 3 局 → final
// 計分：彈珠中心點落在哪一圈（場地半徑比例 6／15／28／45／65% → 50／35／25／15／5）＋ 金幣每枚 10，每局最高 50；
// 三局總分同分時比「三局距離加總」，小的贏。

const RINGS = [[0.06, 50], [0.15, 35], [0.28, 25], [0.45, 15], [0.65, 5]];
const ROUNDS = 3;
const ROUND_MAX = 50;
const COIN_PTS = 10;
const AIM_MAX = Math.PI / 4; // 瞄準最多偏 45°
const AUTO_POWER = 0.2; // 倒數結束還沒發射：20% 自動發射
const AIM_MS = 15000; // 瞄準倒數
const RESULT_MS = 4500; // 結算顯示多久自動下一局
const ROLL_MAX_MS = 120000; // 大螢幕一直沒回報（斷線等）→ 這一局重來（大螢幕 60 秒後冰面會變慢，正常不會超過 70 秒）
const STREAM_KINDS = ["aim", "steer"];

const num = (v, lo, hi) => (typeof v === "number" && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : null);
function shuffle(arr, rnd = Math.random) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
// 距離（場地半徑＝1）→ 分數圈
function ringPts(d) {
  const hit = RINGS.find(([r]) => d <= r);
  return hit ? hit[1] : 0;
}
// 本局分數＝分數圈＋金幣，每局最高 50
const roundPts = (d, coins) => Math.min(ROUND_MAX, ringPts(d) + (coins || 0) * COIN_PTS);
// 金幣數：每 4 人 1 枚，最少 1 枚
const coinCountFor = (n) => Math.max(1, Math.floor(n / 4));

class MarbleGame {
  constructor(room, options, rnd) {
    this.room = room;
    this.rnd = rnd || Math.random;
    this.phase = "ready";
    this.paused = false;
    this.pausedRemaining = null;
    this.timerDue = null;
    this.timer = null;
    this.round = 0;
    this.seats = []; // 這一局上場的人（順序＝邊框上的位置，每局重新隨機）
    this.shots = new Map(); // pid -> { a, power, auto }
    this.aims = new Map(); // pid -> 最近一次瞄準角度（倒數結束自動發射時用）
    this.stats = new Map(); // pid -> { total, rounds: [每局分數], dist: 三局距離加總 }
    this.lastResult = null; // { round, balls: [{ pid, x, y, coins, pts, dist }] }
    this.calibrated = new Set();
    this.final = null;
  }

  start() {
    this.phase = "ready";
    this.room.requestSync();
  }

  // ---------- 局 ----------
  startRound() {
    const ids = this.room.activePlayerIds();
    if (!ids.length) return this.finish();
    this.round++;
    this.seats = shuffle(ids, this.rnd);
    for (const pid of ids) if (!this.stats.has(pid)) this.stats.set(pid, { total: 0, rounds: [], dist: 0 });
    this.beginAim();
  }
  beginAim() {
    this.shots = new Map();
    this.aims = new Map();
    this.lastResult = null;
    this.phase = "aim";
    this.timerDue = Date.now() + AIM_MS;
    this.setTimer(AIM_MS, () => this.launchAll());
    this.room.requestSync();
  }

  // 手機甩完（或滑動）：鎖定瞄準角度和力道；全部在線的人都鎖定了就提早發射
  lock(pid, d) {
    if (this.phase !== "aim" || this.paused || !this.seats.includes(pid) || this.shots.has(pid)) return;
    if (d.round !== undefined && d.round !== this.round) return;
    const a = num(d.a, -AIM_MAX, AIM_MAX);
    const power = num(d.power, 0, 1);
    if (a === null || power === null) return;
    this.shots.set(pid, { a, power, auto: false });
    if (this.allLocked()) return this.launchAll();
    this.room.requestSync();
  }
  allLocked() {
    const act = new Set(this.room.activePlayerIds());
    const online = this.seats.filter((id) => act.has(id));
    return online.length > 0 && online.every((id) => this.shots.has(id));
  }

  // 全部一起發射：還沒發射的人用最後的瞄準角度、20% 力道
  launchAll() {
    if (this.phase !== "aim") return;
    for (const pid of this.seats) {
      if (!this.shots.has(pid)) this.shots.set(pid, { a: this.aims.get(pid) || 0, power: AUTO_POWER, auto: true });
    }
    this.phase = "roll";
    this.timerDue = null;
    this.setTimer(ROLL_MAX_MS, () => this.redo());
    this.room.requestSync();
  }

  // 大螢幕回報：所有彈珠停下後的位置（場地半徑＝1）、這局撿到幾枚金幣
  onResult(d) {
    if (this.phase !== "roll" || d.round !== this.round || !Array.isArray(d.balls)) return;
    const maxCoins = coinCountFor(this.seats.length);
    const got = new Map();
    for (const b of d.balls.slice(0, 64)) {
      if (!b || !this.seats.includes(b.pid)) continue;
      const x = num(b.x, -1, 1);
      const y = num(b.y, -1, 1);
      if (x === null || y === null) continue;
      got.set(b.pid, { x, y, coins: Math.round(num(b.coins, 0, maxCoins) || 0) });
    }
    const balls = [];
    for (const pid of this.seats) {
      const b = got.get(pid) || { x: 0, y: 1, coins: 0 }; // 沒回報（不該發生）：當作在邊框、0 分
      const dist = Math.min(1, Math.hypot(b.x, b.y));
      const pts = roundPts(dist, b.coins);
      const st = this.stats.get(pid);
      if (!st) continue; // 滑行中被主持人移出
      st.rounds[this.round - 1] = pts;
      st.total += pts;
      st.dist += dist;
      if (pts) this.room.addScore(pid, pts);
      balls.push({ pid, x: b.x, y: b.y, coins: b.coins, pts, dist: Math.round(dist * 1000) / 1000 });
    }
    this.lastResult = { round: this.round, balls };
    this.phase = "result";
    this.setTimer(RESULT_MS, () => this.afterResult());
    this.room.requestSync();
  }

  // 大螢幕滑行中重整、斷線：這一局作廢，同樣的位置重新瞄準
  redo() {
    if (this.phase !== "roll") return;
    this.beginAim();
  }

  afterResult() {
    if (this.phase !== "result") return;
    if (this.round >= ROUNDS) return this.finish();
    this.startRound();
  }

  ranking() {
    return [...this.stats.entries()]
      .map(([pid, st]) => ({ ...this.who(pid), total: st.total, rounds: st.rounds, dist: Math.round(st.dist * 1000) / 1000 }))
      .sort((a, b) => b.total - a.total || a.dist - b.dist);
  }

  finish() {
    this.clearTimer();
    this.timerDue = null;
    this.final = { ranking: this.ranking() };
    this.phase = "final";
    this.room.requestSync();
  }

  // ---------- 主持人／大螢幕 ----------
  onHostAction(type, data) {
    const d = data || {};
    if (type === "pause") return this.pause();
    if (type === "resume") return this.resume();
    if (type === "result") return this.onResult(d);
    if (type === "redo") return d.round === this.round && this.redo();
    if (type === "finish") return this.phase !== "final" && this.finish();
    if (type === "next") {
      if (this.paused) return;
      if (this.phase === "ready") return this.startRound();
      if (this.phase === "aim") return this.launchAll();
      if (this.phase === "result") return this.afterResult();
    }
  }

  pause() {
    if (this.paused || this.phase === "final") return;
    this.paused = true;
    this.pausedRemaining = this.timerDue ? Math.max(0, this.timerDue - Date.now()) : null;
    if (this.timer) {
      clearTimeout(this.timer.id);
      this.timer.left = Math.max(0, this.timer.at - Date.now());
    }
    this.room.requestSync();
  }
  resume() {
    if (!this.paused) return;
    this.paused = false;
    if (this.pausedRemaining != null) this.timerDue = Date.now() + this.pausedRemaining;
    this.pausedRemaining = null;
    if (this.timer && this.timer.left != null) this.setTimer(this.timer.left, this.timer.fn);
    this.room.requestSync();
  }
  setTimer(ms, fn) {
    this.clearTimer();
    const t = { at: Date.now() + ms, fn, left: null };
    t.id = setTimeout(() => {
      this.timer = null;
      fn();
    }, ms);
    this.timer = t;
  }
  clearTimer() {
    if (this.timer) clearTimeout(this.timer.id);
    this.timer = null;
  }

  // ---------- 玩家 ----------
  onPlayerAction(pid, type, data) {
    const d = data || {};
    if (type === "lock") return this.lock(pid, d);
    if (type === "calibrated") {
      if (!this.calibrated.has(pid)) {
        this.calibrated.add(pid);
        this.room.requestSync();
      }
    }
  }

  // 即時通道（rooms.js 的 player:stream）：回傳要轉給大螢幕的資料，不允許就回 null
  streamFilter(pid, d) {
    if (!d || !STREAM_KINDS.includes(d.kind) || this.paused || !this.seats.includes(pid)) return null;
    if (d.kind === "aim") {
      if (this.phase !== "aim" || this.shots.has(pid)) return null;
      const a = num(d.a, -AIM_MAX, AIM_MAX);
      if (a === null) return null;
      this.aims.set(pid, a);
      return { kind: "aim", round: this.round, pid, a };
    }
    if (this.phase !== "roll") return null;
    const s = num(d.s, -1, 1);
    return s === null ? null : { kind: "steer", round: this.round, pid, s };
  }

  // 表情：這局沒上場的人（中途加入）和結束後可以按
  allowReact(pid) {
    if (this.phase === "final" || this.phase === "result") return true;
    return !this.seats.includes(pid);
  }

  onPresenceChange() {
    // 瞄準中有人斷線：剩下在線的人都發射了就不用等
    if (this.phase === "aim" && !this.paused && this.allLocked()) return this.launchAll();
    this.room.requestSync();
  }
  onPlayerRemoved(pid) {
    this.calibrated.delete(pid);
    this.stats.delete(pid);
    if (this.phase !== "roll") this.seats = this.seats.filter((id) => id !== pid);
    this.shots.delete(pid);
    if (this.phase === "aim" && !this.seats.length) return this.finish();
    if (this.phase === "aim" && this.allLocked()) return this.launchAll();
    this.room.requestSync();
  }

  dispose() {
    this.clearTimer();
  }

  // ---------- 畫面資料 ----------
  who(id) {
    const p = this.room.getPlayer(id);
    return p ? { id, name: p.name, avatar: p.avatar } : { id, name: "", avatar: "👻", left: true };
  }
  common() {
    return {
      id: "marble",
      name: MarbleGame.meta.name,
      phase: this.phase,
      paused: this.paused,
      timerDue: this.paused ? null : this.timerDue,
      pausedRemaining: this.pausedRemaining,
      round: this.round,
      rounds: ROUNDS,
      final: this.phase === "final" ? this.final : null,
    };
  }
  screenView() {
    const seated = this.phase === "aim" || this.phase === "roll" || this.phase === "result";
    return {
      ...this.common(),
      // 邊框上的位置順序（大螢幕照這個排彈珠）；locked＝已經甩完
      seats: seated ? this.seats.map((id) => ({ ...this.who(id), locked: this.shots.has(id) && !this.shots.get(id).auto })) : [],
      coins: coinCountFor(this.seats.length),
      shots: this.phase === "roll" ? this.seats.map((id) => ({ pid: id, ...this.shots.get(id) })) : null,
      result: this.phase === "result" ? this.lastResult : null,
      board: this.ranking().map((r) => ({ id: r.id, total: r.total, last: r.rounds[this.round - 1] ?? null })),
      players: this.phase === "ready"
        ? this.room.activePlayerIds().map((id) => ({ ...this.who(id), ready: this.calibrated.has(id) }))
        : [],
      reactOK: this.phase === "aim" || this.phase === "roll",
    };
  }
  playerView(pid) {
    const st = this.stats.get(pid);
    const rank = this.ranking().findIndex((r) => r.id === pid) + 1;
    const mine = this.lastResult && this.phase === "result" ? this.lastResult.balls.find((b) => b.pid === pid) || null : null;
    return {
      ...this.common(),
      seated: this.seats.includes(pid) && this.phase !== "ready" && this.phase !== "final",
      locked: this.shots.has(pid) && !this.shots.get(pid).auto,
      autoFired: this.phase === "roll" && this.shots.has(pid) && this.shots.get(pid).auto,
      myRound: mine ? { pts: mine.pts, coins: mine.coins } : null,
      myTotal: st ? st.total : 0,
      myRank: rank || null,
      players: this.stats.size || this.room.activePlayerIds().length,
      calibrated: this.calibrated.has(pid),
    };
  }
}

MarbleGame.meta = {
  id: "marble",
  name: "冰上滾球",
  icon: "🫧",
  description: "每人一顆彈珠，甩手機同時發射、互相碰撞，停在越中心分數越高",
  tag: "🏃 體感類",
  maxPlayers: 20,
  minutes: 8,
  level: 2,
  color: ["#7fd3ff", "#d62839"],
  theme: "dark",
  sensor: true, // 手機要用動作感應器（要 https）
};

MarbleGame.ringPts = ringPts;
MarbleGame.roundPts = roundPts;
MarbleGame.coinCountFor = coinCountFor;
MarbleGame.RINGS = RINGS;
MarbleGame.AIM_MS = AIM_MS;
module.exports = MarbleGame;
