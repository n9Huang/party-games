// 派對冰壺：手機當體感控制器，大螢幕（iPad）跑 3D 和冰壺物理。
// 分工（即時遊戲模式）：伺服器管「輪到誰、誰上場、分數、預測」；滑行物理在大螢幕跑，
// 擦冰員手機的連續輸入走 player:stream → 伺服器只檢查身分就轉給大螢幕（不存），冰壺停下後大螢幕回報位置，分數由伺服器算。
//
// 流程：teams（看分隊、手機校正）→ 每局：aim（投手瞄準、其他人預測）→ slide（滑行＋擦冰）→ settled（這顆結果）
//       → … 每隊 3 顆輪流投完 → endScore（局末分環結算）→ 下一局 … → final
// 計分：每顆冰壺看停的位置（50／30／15，碰到線算裡面那圈），局末才算；隊伍每局總分 ÷ 3 加給每位隊員
// 預測：這一投沒上場的人猜這顆停在哪一圈；最後加「命中率 × 30」

const HOUSE_Y = 27;
const R = 0.145; // 冰壺半徑（公尺）
const RINGS = [[0.61, 50], [1.22, 30], [1.83, 15]];
const SHEET_W = 4.75;
const PER_END = 3; // 每隊每局 3 顆
const AIM_MS = 20000; // 瞄準提醒（時間到只提醒，不自動出手）
const SETTLED_MS = 4500; // 這顆結果顯示多久自動換下一顆
const SLIDE_MAX_MS = 45000; // 大螢幕沒回報（斷線等）→ 這一投作廢重投
const THROWER_WAIT_MS = 10000; // 投手斷線等多久換人
const PREDICT_MAX = 30;
const ENDS_CHOICES = [3, 4, 5];
const PICKS = [50, 30, 15, 0];
const STREAM_KINDS = ["aim", "sweep"];

const r1 = (n) => Math.round(n * 10) / 10;
const num = (v, lo, hi) => (typeof v === "number" && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : null);
function shuffle(arr, rnd = Math.random) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
// 冰壺停的位置 → 分數（出界或營壘外 0）
function ringScore(s) {
  if (!s) return 0;
  const e = Math.hypot(s.x, s.y - HOUSE_Y) - R;
  const hit = RINGS.find(([r]) => e <= r);
  return hit ? hit[1] : 0;
}
// 人數 → 隊數（12-08 定案）：2–3 人一人一隊（個人賽、自己投自己擦）、4–8 人 2 隊、9–11 人 3 隊、12 人以上 4 隊
const teamCountFor = (n) => (n >= 12 ? 4 : n >= 9 ? 3 : n >= 4 ? 2 : Math.max(2, n));

class CurlingGame {
  constructor(room, options, rnd) {
    this.room = room;
    this.rnd = rnd || Math.random;
    const o = options || {};
    const ends = Number(o.ends);
    this.ends = ENDS_CHOICES.includes(ends) ? ends : 3;
    this.phase = "teams";
    this.paused = false;
    this.pausedRemaining = null;
    this.timerDue = null;
    this.timer = null;
    this.throwerTimer = null;
    this.teams = []; // [{ id, members: [pid], total, ends: [每局分數] }]
    this.end = 0; // 第幾局（1 起算）
    this.order = []; // 這一局的投球順序：[{ team, thrower, sweepers: [] }]
    this.throwIdx = 0; // 這一局投到第幾顆（0 起算）
    this.throwId = 0; // 全場第幾投（每投遞增，用來對應大螢幕回報）
    this.stones = []; // 場上的冰壺 { id, team, x, y }
    this.shot = null; // 出手資料 { a, spin, power }
    this.lastShot = null; // 上一顆結果 { id, team, thrower, score, out }
    this.endResult = null; // 局末結算 { end, teams: [{ id, score }] }
    this.courtCount = new Map(); // pid -> 上場次數（人多時優先選上場少的）
    this.throwCount = new Map(); // pid -> 排到投手的次數（2 人小隊輪流多投一顆）
    this.preds = new Map(); // 這一投的預測 pid -> 50／30／15／0
    this.predStats = new Map(); // pid -> { n, hit }
    this.lastPreds = null; // 上一投每個人有沒有猜中 pid -> { pick, hit }
    this.calibrated = new Set(); // 手機已完成校正的人（大螢幕顯示打勾）
    this.final = null;
  }

  start() {
    this.makeTeams();
    this.phase = "teams";
    this.room.requestSync();
  }

  // ---------- 分隊 ----------
  makeTeams() {
    const ids = shuffle(this.room.activePlayerIds(), this.rnd);
    const n = teamCountFor(ids.length);
    this.teams = Array.from({ length: n }, (_, i) => ({ id: i, members: [], total: 0, ends: [] }));
    ids.forEach((pid, i) => this.teams[i % n].members.push(pid));
  }
  teamOf(pid) {
    return this.teams.find((t) => t.members.includes(pid)) || null;
  }
  // 中途加入的人：放進人最少的隊
  ensureTeam(pid) {
    if (this.teamOf(pid) || !this.teams.length) return;
    const t = [...this.teams].sort((a, b) => a.members.length - b.members.length)[0];
    t.members.push(pid);
  }
  activeMembers(t) {
    const act = new Set(this.room.activePlayerIds());
    return t.members.filter((id) => act.has(id));
  }

  // ---------- 局 ----------
  startEnd() {
    this.end++;
    this.stones = [];
    this.endResult = null;
    // 投球順序：第 1 局隨機；之後上一局分數最低的隊伍最後投（同分維持原順序）
    let seq = this.teams.map((t) => t.id);
    if (this.end === 1) seq = shuffle(seq, this.rnd);
    else seq = [...this.teamSeq].sort((a, b) => this.teams[b].ends[this.end - 2] - this.teams[a].ends[this.end - 2]);
    this.teamSeq = seq;
    // 每隊選 3 人上場（上場次數少的優先），3 顆輪流當投手，其他人擦冰
    const court = new Map();
    for (const t of this.teams) {
      const pool = this.activeMembers(t).length ? this.activeMembers(t) : t.members;
      const pick = shuffle(pool, this.rnd)
        .sort((a, b) => (this.courtCount.get(a) || 0) - (this.courtCount.get(b) || 0))
        .slice(0, PER_END);
      pick.forEach((id) => this.courtCount.set(id, (this.courtCount.get(id) || 0) + 1));
      // 投過比較少的人排前面：2 人小隊一局是 A、B、A，上一局投 2 顆的人這局只投 1 顆
      court.set(t.id, pick.sort((a, b) => (this.throwCount.get(a) || 0) - (this.throwCount.get(b) || 0)));
    }
    this.order = [];
    for (let k = 0; k < PER_END; k++) {
      for (const tid of seq) {
        const c = court.get(tid);
        if (!c.length) continue;
        const thrower = c[k % c.length];
        this.throwCount.set(thrower, (this.throwCount.get(thrower) || 0) + 1);
        // 一人隊：自己投完自己擦（sweepers 放自己）
        const sweepers = c.length === 1 ? [thrower] : c.filter((id) => id !== thrower).slice(0, 2);
        this.order.push({ team: tid, thrower, sweepers });
      }
    }
    this.throwIdx = 0;
    this.beginAim();
  }
  get cur() {
    return this.order[this.throwIdx] || null;
  }
  onCourt(pid) {
    const c = this.cur;
    return !!c && (c.thrower === pid || c.sweepers.includes(pid));
  }

  beginAim() {
    this.clearTimer();
    this.throwId++;
    this.phase = "aim";
    this.shot = null;
    this.preds = new Map();
    this.timerDue = Date.now() + AIM_MS;
    this.checkThrower();
    this.room.requestSync();
  }

  throwStone(pid, d) {
    const c = this.cur;
    if (this.phase !== "aim" || this.paused || !c || c.thrower !== pid) return;
    if (d.throwId !== undefined && d.throwId !== this.throwId) return;
    const a = num(d.a, -7, 7);
    const power = num(d.power, 0, 1);
    if (a === null || power === null) return;
    this.shot = { a, spin: !!d.spin, power };
    this.phase = "slide";
    this.timerDue = null;
    this.clearThrowerTimer();
    this.setTimer(SLIDE_MAX_MS, () => this.redo());
    this.room.requestSync();
  }

  // 大螢幕回報：所有冰壺停下後的位置（出界的不回報）
  onResult(d) {
    if (this.phase !== "slide" || d.throwId !== this.throwId || !Array.isArray(d.stones)) return;
    const known = new Map(this.stones.map((s) => [s.id, s]));
    const next = [];
    for (const s of d.stones.slice(0, 64)) {
      const id = Number(s && s.id);
      const x = num(s && s.x, -SHEET_W, SHEET_W);
      const y = num(s && s.y, -10, 40);
      if (x === null || y === null) continue;
      if (id === this.throwId) next.push({ id, team: this.cur.team, x, y });
      else if (known.has(id)) next.push({ ...known.get(id), x, y });
    }
    this.stones = next;
    const mine = next.find((s) => s.id === this.throwId);
    const score = ringScore(mine);
    this.lastShot = { id: this.throwId, team: this.cur.team, thrower: this.cur.thrower, score, out: !mine };
    // 預測結算
    this.lastPreds = new Map();
    for (const [pid, pick] of this.preds) {
      const st = this.predStats.get(pid) || { n: 0, hit: 0 };
      st.n++;
      const hit = pick === score;
      if (hit) st.hit++;
      this.predStats.set(pid, st);
      this.lastPreds.set(pid, { pick, hit });
    }
    this.phase = "settled";
    this.setTimer(SETTLED_MS, () => this.afterSettled());
    this.room.requestSync();
  }

  // 大螢幕滑行中斷線、重整：這一投作廢，同一個人重投（冰壺回到出手前）
  redo() {
    if (this.phase !== "slide") return;
    this.throwId--; // beginAim 會再 +1，維持同一個編號
    this.beginAim();
  }

  afterSettled() {
    if (this.phase !== "settled") return;
    this.throwIdx++;
    if (this.throwIdx < this.order.length) return this.beginAim();
    this.settleEnd();
  }

  settleEnd() {
    this.clearTimer();
    const sum = new Map(this.teams.map((t) => [t.id, 0]));
    for (const s of this.stones) sum.set(s.team, sum.get(s.team) + ringScore(s));
    for (const t of this.teams) {
      const sc = sum.get(t.id);
      t.ends.push(sc);
      t.total += sc;
      // 團隊分：每位隊員都拿「這一局隊伍總分 ÷ 3」
      if (sc) for (const pid of t.members) this.room.addScore(pid, r1(sc / PER_END));
    }
    this.endResult = { end: this.end, teams: this.teams.map((t) => ({ id: t.id, score: sum.get(t.id) })) };
    this.phase = "endScore";
    this.room.requestSync();
  }

  finish() {
    this.clearTimer();
    this.clearThrowerTimer();
    // 預測分：命中率 × 30（個人，不算進隊伍）
    const predScores = new Map();
    for (const [pid, st] of this.predStats) {
      const pts = st.n ? Math.round((st.hit / st.n) * PREDICT_MAX) : 0;
      predScores.set(pid, pts);
      if (pts) this.room.addScore(pid, pts);
    }
    const teams = [...this.teams].sort((a, b) => b.total - a.total);
    this.final = {
      teams: teams.map((t) => ({ id: t.id, total: t.total, ends: t.ends, members: t.members.map((id) => this.who(id)) })),
      predict: [...this.predStats.entries()]
        .map(([pid, st]) => ({ ...this.who(pid), n: st.n, hit: st.hit, pts: predScores.get(pid) || 0 }))
        .sort((a, b) => b.pts - a.pts || b.hit - a.hit),
    };
    this.phase = "final";
    this.room.requestSync();
  }

  // ---------- 主持人／大螢幕 ----------
  onHostAction(type, data) {
    const d = data || {};
    if (type === "pause") return this.pause();
    if (type === "resume") return this.resume();
    if (type === "result") return this.onResult(d);
    if (type === "redo") return d.throwId === this.throwId && this.redo();
    if (type === "reshuffle") {
      if (this.phase === "teams") {
        this.makeTeams();
        this.room.requestSync();
      }
      return;
    }
    if (type === "finish") return this.phase !== "final" && this.finish();
    if (type === "next") {
      if (this.paused) return;
      if (this.phase === "teams") return this.startEnd();
      if (this.phase === "settled") return this.afterSettled();
      if (this.phase === "endScore") return this.end >= this.ends ? this.finish() : this.startEnd();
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
    if (type === "throw") return this.throwStone(pid, d);
    if (type === "calibrated") {
      if (!this.calibrated.has(pid)) {
        this.calibrated.add(pid);
        this.room.requestSync();
      }
      return;
    }
    if (type === "predict") {
      const pick = Number(d.pick);
      if (this.phase !== "aim" || this.paused || !PICKS.includes(pick) || this.onCourt(pid)) return;
      if (d.throwId !== undefined && d.throwId !== this.throwId) return;
      this.preds.set(pid, pick);
      this.room.requestSync();
    }
  }

  // 即時通道（rooms.js 的 player:stream）：回傳要轉給大螢幕的資料，不允許就回 null
  streamFilter(pid, d) {
    if (!d || !STREAM_KINDS.includes(d.kind) || this.paused) return null;
    const c = this.cur;
    if (!c) return null;
    if (d.kind === "aim") {
      if (this.phase !== "aim" || c.thrower !== pid) return null;
      const a = num(d.a, -7, 7);
      return a === null ? null : { kind: "aim", throwId: this.throwId, a, spin: !!d.spin };
    }
    if (this.phase !== "slide" || !c.sweepers.includes(pid)) return null;
    const p = num(d.p, 0, 1);
    const dir = num(d.d, -1, 1);
    if (p === null || dir === null) return null;
    return { kind: "sweep", throwId: this.throwId, pid, p, d: dir, cool: num(d.cool, 0, 9) || 0 };
  }

  // 表情：沒上場的人在瞄準和滑行時可以加油
  allowReact(pid) {
    if (this.phase === "final") return true;
    return (this.phase === "aim" || this.phase === "slide") && !this.onCourt(pid);
  }

  // 投手斷線：等 10 秒，沒回來就跟這一投的擦冰員交換
  checkThrower() {
    const c = this.cur;
    if (this.phase !== "aim" || !c) return this.clearThrowerTimer();
    const online = this.room.activePlayerIds().includes(c.thrower);
    if (online) return this.clearThrowerTimer();
    if (this.throwerTimer) return;
    this.throwerTimer = setTimeout(() => {
      this.throwerTimer = null;
      this.swapThrower();
    }, THROWER_WAIT_MS);
  }
  swapThrower() {
    const c = this.cur;
    if (this.phase !== "aim" || !c) return;
    const act = new Set(this.room.activePlayerIds());
    if (act.has(c.thrower)) return;
    const sub = c.sweepers.find((id) => act.has(id));
    if (!sub) return; // 整隊都不在：等主持人處理（可以「下一步」略過不了，只能等或結束）
    c.sweepers = [...c.sweepers.filter((id) => id !== sub), c.thrower];
    c.thrower = sub;
    this.room.requestSync();
  }
  clearThrowerTimer() {
    if (this.throwerTimer) clearTimeout(this.throwerTimer);
    this.throwerTimer = null;
  }
  onPresenceChange() {
    for (const pid of this.room.activePlayerIds()) this.ensureTeam(pid);
    this.checkThrower();
    this.room.requestSync();
  }
  onPlayerRemoved(pid) {
    for (const t of this.teams) t.members = t.members.filter((id) => id !== pid);
    this.preds.delete(pid);
    this.predStats.delete(pid);
    this.calibrated.delete(pid);
    for (const o of this.order) {
      if (o.sweepers.includes(pid)) o.sweepers = o.sweepers.filter((id) => id !== pid);
      if (o.thrower === pid) {
        const t = this.teams[o.team];
        o.thrower = o.sweepers.shift() || (t && t.members[0]) || pid;
      }
    }
    this.room.requestSync();
  }

  dispose() {
    this.clearTimer();
    this.clearThrowerTimer();
  }

  // ---------- 畫面資料 ----------
  who(id) {
    const p = this.room.getPlayer(id);
    return p ? { id, name: p.name, avatar: p.avatar } : { id, name: "", avatar: "👻", left: true };
  }
  common() {
    const c = this.cur;
    return {
      id: "curling",
      name: CurlingGame.meta.name, // 12-10：意見回應表單自動帶入遊戲名稱
      phase: this.phase,
      paused: this.paused,
      timerDue: this.paused ? null : this.timerDue,
      pausedRemaining: this.pausedRemaining,
      end: this.end,
      ends: this.ends,
      throwNo: this.throwIdx + 1,
      throws: this.order.length,
      throwId: this.throwId,
      teams: this.teams.map((t) => ({ id: t.id, total: t.total, ends: t.ends, size: t.members.length })),
      cur: c && this.phase !== "teams" && this.phase !== "endScore" && this.phase !== "final"
        ? { team: c.team, thrower: this.who(c.thrower), sweepers: c.sweepers.map((id) => this.who(id)) }
        : null,
      lastShot: this.phase === "settled" && this.lastShot ? { ...this.lastShot, thrower: this.who(this.lastShot.thrower) } : null,
      endResult: this.phase === "endScore" ? this.endResult : null,
      final: this.phase === "final" ? this.final : null,
    };
  }
  screenView() {
    const predCount = { 50: 0, 30: 0, 15: 0, 0: 0 };
    for (const pick of this.preds.values()) predCount[pick]++;
    return {
      ...this.common(),
      stones: this.stones,
      shot: this.phase === "slide" ? this.shot : null,
      teamList: this.teams.map((t) => ({ id: t.id, members: t.members.map((id) => ({ ...this.who(id), ready: this.calibrated.has(id) })) })),
      predCount,
      predHits: this.phase === "settled" && this.lastPreds
        ? [...this.lastPreds.entries()].filter(([, v]) => v.hit).map(([pid]) => this.who(pid))
        : [],
      reactOK: this.phase === "aim" || this.phase === "slide",
    };
  }
  playerView(pid) {
    const c = this.cur;
    const team = this.teamOf(pid);
    let role = "off";
    if (c && (this.phase === "aim" || this.phase === "slide")) {
      // 一人隊的投手出手後就是擦冰員
      if (c.thrower === pid && !(this.phase === "slide" && c.sweepers.includes(pid))) role = "thrower";
      else if (c.sweepers.includes(pid)) role = "sweeper";
    }
    const st = this.predStats.get(pid) || { n: 0, hit: 0 };
    const last = this.lastPreds && this.phase === "settled" ? this.lastPreds.get(pid) || null : null;
    return {
      ...this.common(),
      myTeam: team ? team.id : null,
      teammates: team ? team.members.filter((id) => id !== pid).map((id) => this.who(id)) : [],
      role,
      canPredict: this.phase === "aim" && role === "off" && !this.paused,
      myPick: this.preds.has(pid) ? this.preds.get(pid) : null,
      myLastPred: last,
      predStats: st,
      calibrated: this.calibrated.has(pid),
      // 只有一個人在擦（沒人能接力）：手機不用 3 秒／4 秒冷卻
      soloSweep: role === "sweeper" && c.sweepers.length === 1,
    };
  }
}

CurlingGame.meta = {
  id: "curling",
  name: "派對冰壺",
  icon: "🥌",
  description: "手機當冰壺和冰刷：投手揮手機出手，兩個隊友抖手機擦冰，停在越中心分數越高",
  tag: "🏃 體感類",
  minPlayers: 2,
  minutes: 15,
  level: 3,
  color: ["#4b8eff", "#00a575"],
  theme: "dark",
  sensor: true, // 手機要用動作感應器（要 https）
  options: [{ key: "ends", label: "局數", choices: ENDS_CHOICES.map((v) => ({ value: v, label: `${v} 局` })), default: 3 }],
};

CurlingGame.ringScore = ringScore;
CurlingGame.teamCountFor = teamCountFor;
module.exports = CurlingGame;
