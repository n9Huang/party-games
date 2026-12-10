// 我畫你猜：沿用聖誕專案的規則（C:\Web\ChristmasGive\我畫你猜.md），分數 ×2 跟本平台其他遊戲平衡。
// 流程（一回合）：
//   select（手機搶當畫家；畫過次數最少的人先搶 PRIORITY_MS，之後開放所有人）
//   → pick（畫家手機上 3 張卡：簡單／中等／困難，各是「分類＋4 個選項」，系統暗中指定其中一個是答案）
//   → ready（畫家拿平板，按「開始」）
//   → drawing（畫家在平板畫；其他人手機四選一，每回合最多猜 2 次，猜錯鎖 LOCK_MS）
//   → reveal（時間到、全部猜完、或主持提早公布：算分、公布答案）→ 主持按下一回合
//   最後一回合公布後 LAST_REVEAL_MS 自動進最終排名（主持也可以直接按）
// 計分（每次猜都算一筆再加總）：t＝按下時已經過的秒數，half＝回合時間的一半
//   前半：答對 10→2、答錯 −5→−2（線性）；後半：固定 +2／−2
//   先取到小數 1 位 → ×SCALE（2，平衡用）→ ×難度（易 1、中 1.5、難 2）
// 畫家：答對前 3 名「答對那一筆」分數的平均 × DRAWER_RATE（目前 1＝不打折）；沒人答對 0 分
const { GameError } = require("../errors");
const fs = require("fs");
const path = require("path");

const BANK_FILE = path.join(__dirname, "..", "..", "data", "draw-bank.json");
const LEVELS = ["easy", "medium", "hard"];
const LEVEL_MULT = { easy: 1, medium: 1.5, hard: 2 };
const SCALE = 2;
const DRAWER_RATE = 1; // 畫家分數倍率（12-07 定 0.5；12-10 使用者覺得太少、要讓大家更想當畫家 → 拿掉打折）
const MAX_GUESSES = 2;
const LOCK_MS = 2500;
const PRIORITY_MS = 5000;
const LAST_REVEAL_MS = 8000;
const MAX_RTT_COMPENSATION_MS = 400;
const ROUND_CHOICES = [5, 8, 10, 15];
const SEC_CHOICES = [30, 45, 60, 90, 120];

const r1 = (n) => Math.round(n * 10) / 10;

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// 單次猜題分數（已乘 SCALE 和難度）
function scoreFor(ms, correct, level, roundMs) {
  const t = ms / 1000;
  const half = roundMs / 1000 / 2;
  let base;
  if (t <= half) base = correct ? 10 - (t / half) * 8 : -(5 - (t / half) * 3);
  else base = correct ? 2 : -2;
  return r1(r1(base) * SCALE * (LEVEL_MULT[level] || 1));
}

function validEntry(e) {
  return (
    e && typeof e.id === "string" && LEVELS.includes(e.level) && e.cat && e.cat.zh && e.cat.en &&
    Array.isArray(e.options) && e.options.length === 4 && e.options.every((o) => o && o.zh && o.en)
  );
}
function loadBank() {
  return JSON.parse(fs.readFileSync(BANK_FILE, "utf8")).filter(validEntry);
}

class DrawGame {
  constructor(room, options) {
    this.room = room;
    const o = options || {};
    const rounds = Number(o.rounds);
    const sec = Number(o.roundSec);
    this.totalRounds = ROUND_CHOICES.includes(rounds) ? rounds : 8;
    this.roundMs = (SEC_CHOICES.includes(sec) ? sec : 45) * 1000;
    this.bank = o.bank || loadBank(); // 測試可以塞假題庫
    if (!LEVELS.every((lv) => this.bank.some((e) => e.level === lv))) throw new GameError("err.emptyBank", "題庫是空的");

    this.phase = "select";
    this.round = 0;
    this.used = new Set(); // 這一局用過的題組 id
    this.drawCount = new Map(); // playerId -> 畫過幾次
    this.sessionScores = new Map();
    this.resetRound();

    this.timer = null;
    this.timerDue = null;
    this.timerFn = null;
    this.paused = false;
    this.pausedRemaining = 0;
    this.pausedAt = 0;
    this.priorityTimer = null;
  }

  resetRound() {
    this.drawer = null;
    this.candidates = null; // 畫家的 3 張卡（含答案）
    this.card = null; // 選定的卡：{ id, level, cat, options（打亂後）, answer（options 的索引） }
    this.priorityIds = null; // 優先搶畫家的人
    this.priorityUntil = 0;
    this.startAt = 0;
    this.guesses = new Map(); // playerId -> [{ idx, correct, ms }]
    this.lockUntil = new Map(); // playerId -> 解鎖時間（伺服器時間）
    this.results = null;
    this.drawerResult = null;
  }

  // ---- 計時器（可暫停）----
  schedule(ms, fn) {
    this.clearTimer();
    this.timerFn = fn;
    if (this.paused) {
      this.pausedRemaining = ms;
      return;
    }
    this.timerDue = Date.now() + ms;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.timerDue = null;
      this.timerFn = null;
      fn();
    }, ms);
  }
  clearTimer() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.timerDue = null;
  }
  clearPriority() {
    if (this.priorityTimer) clearTimeout(this.priorityTimer);
    this.priorityTimer = null;
  }
  pause() {
    if (this.paused || this.phase === "final") return;
    this.paused = true;
    this.pausedAt = Date.now();
    this.pausedRemaining = this.timerDue ? Math.max(0, this.timerDue - Date.now()) : 0;
    this.clearTimer();
    this.room.requestSync();
  }
  resume() {
    if (!this.paused) return;
    this.paused = false;
    const gap = Date.now() - this.pausedAt;
    // 暫停的時間不算：作答時間、優先時間、猜錯鎖定都往後延
    if (this.phase === "drawing") this.startAt += gap;
    if (this.priorityUntil) this.priorityUntil += gap;
    for (const [id, t] of this.lockUntil) this.lockUntil.set(id, t + gap);
    if (this.timerFn) this.schedule(this.pausedRemaining, this.timerFn);
    if (this.phase === "select") this.armPriority();
    this.room.requestSync();
  }

  // ---- 流程 ----
  start() {
    this.beginSelect();
  }

  beginSelect() {
    this.clearTimer();
    this.timerFn = null;
    this.resetRound();
    this.round++;
    this.phase = "select";
    // 畫過次數最少的人先搶；大家次數一樣（例如第一回合）就不分優先
    const active = this.room.activePlayerIds();
    const counts = active.map((id) => this.drawCount.get(id) || 0);
    const min = Math.min(...counts);
    const first = active.filter((id) => (this.drawCount.get(id) || 0) === min);
    if (active.length && first.length < active.length) {
      this.priorityIds = new Set(first);
      this.priorityUntil = Date.now() + PRIORITY_MS;
      this.armPriority();
    }
    this.room.requestSync();
  }
  // 優先時間到要推一次畫面（大家的按鈕亮起來）
  armPriority() {
    this.clearPriority();
    if (!this.priorityUntil || this.paused) return;
    this.priorityTimer = setTimeout(() => {
      this.priorityTimer = null;
      this.room.requestSync();
    }, Math.max(0, this.priorityUntil - Date.now()) + 20);
  }
  canClaim(pid, now) {
    if (this.phase !== "select" || this.paused || this.drawer) return false;
    if (!this.room.getPlayer(pid)) return false;
    if (this.priorityIds && (now || Date.now()) < this.priorityUntil) return this.priorityIds.has(pid);
    return true;
  }

  claim(pid) {
    this.clearPriority();
    this.drawer = pid;
    this.candidates = LEVELS.map((lv) => {
      let pool = this.bank.filter((e) => e.level === lv && !this.used.has(e.id));
      if (!pool.length) {
        // 這個難度用完了：清掉這個難度的紀錄重新來
        this.bank.filter((e) => e.level === lv).forEach((e) => this.used.delete(e.id));
        pool = this.bank.filter((e) => e.level === lv);
      }
      const e = pool[Math.floor(Math.random() * pool.length)];
      const options = shuffle(e.options);
      return { id: e.id, level: lv, cat: e.cat, options, answer: Math.floor(Math.random() * options.length) };
    });
    this.phase = "pick";
    this.room.requestSync();
  }

  pick(idx) {
    const c = this.candidates && this.candidates[idx];
    if (!c) return;
    this.card = c;
    this.used.add(c.id);
    this.candidates = null;
    this.phase = "ready";
    this.room.requestSync();
  }

  startDrawing() {
    if (this.phase !== "ready" || this.paused) return;
    this.drawCount.set(this.drawer, (this.drawCount.get(this.drawer) || 0) + 1);
    this.phase = "drawing";
    this.startAt = Date.now();
    this.schedule(this.roundMs, () => this.reveal());
    this.room.requestSync();
  }

  // 猜的人：畫家以外、在線的人
  guesserIds() {
    return this.room.activePlayerIds().filter((id) => id !== this.drawer);
  }
  isDone(pid) {
    const g = this.guesses.get(pid) || [];
    return g.length >= MAX_GUESSES || g.some((x) => x.correct);
  }
  allDone() {
    const ids = this.guesserIds();
    return ids.length > 0 && ids.every((id) => this.isDone(id));
  }

  guess(pid, data, receivedAt) {
    if (this.phase !== "drawing" || this.paused || pid === this.drawer) return;
    if (data.round !== undefined && data.round !== this.round) return;
    const idx = Number(data.idx);
    if (!Number.isInteger(idx) || idx < 0 || idx >= this.card.options.length) return;
    const now = receivedAt || Date.now();
    if (this.isDone(pid) || now < (this.lockUntil.get(pid) || 0)) return;
    const list = this.guesses.get(pid) || [];
    if (list.some((x) => x.idx === idx)) return; // 同一個選項不能猜兩次
    const rtt = Math.min(this.room.getRtt(pid), MAX_RTT_COMPENSATION_MS);
    const ms = Math.max(0, Math.min(this.roundMs, now - this.startAt - rtt));
    const correct = idx === this.card.answer;
    list.push({ idx, correct, ms });
    this.guesses.set(pid, list);
    if (!correct) this.lockUntil.set(pid, now + LOCK_MS);
    if (this.allDone()) setImmediate(() => this.reveal());
    this.room.requestSync();
  }

  reveal() {
    if (this.phase !== "drawing") return;
    this.clearTimer();
    this.timerFn = null;
    const results = [];
    const gains = [];
    for (const [pid, list] of this.guesses) {
      let total = 0;
      let gain = null;
      for (const g of list) {
        const s = scoreFor(g.ms, g.correct, this.card.level, this.roundMs);
        total += s;
        if (g.correct) gain = s;
      }
      total = r1(total);
      this.addSession(pid, total);
      if (gain != null) gains.push(gain);
      const win = list.find((g) => g.correct);
      results.push({ ...this.who(pid), correct: !!win, ms: win ? win.ms : list[list.length - 1].ms, tries: list.length, score: total });
    }
    results.sort((a, b) => b.correct - a.correct || a.ms - b.ms);
    const top = gains.sort((a, b) => b - a).slice(0, 3);
    const drawerScore = top.length ? r1((top.reduce((s, x) => s + x, 0) / top.length) * DRAWER_RATE) : 0;
    if (this.drawer) this.addSession(this.drawer, drawerScore);
    this.results = results;
    this.drawerResult = { ...this.who(this.drawer), score: drawerScore };
    this.phase = "reveal";
    if (this.round >= this.totalRounds) this.schedule(LAST_REVEAL_MS, () => this.finish());
    this.room.requestSync();
  }

  addSession(pid, delta) {
    if (!delta) return;
    this.room.addScore(pid, delta);
    this.sessionScores.set(pid, r1((this.sessionScores.get(pid) || 0) + delta));
  }

  next() {
    if (this.phase === "drawing") this.reveal();
    else if (this.phase === "reveal") {
      if (this.round >= this.totalRounds) this.finish();
      else this.beginSelect();
    }
  }

  // 跳過這回合：不計分、不算回合數，重新搶畫家
  skip() {
    if (!["select", "pick", "ready", "drawing"].includes(this.phase)) return;
    this.round--;
    this.beginSelect();
  }

  finish() {
    this.clearTimer();
    this.clearPriority();
    this.timerFn = null;
    this.phase = "final";
    this.room.requestSync();
  }

  // ---- 輸入 ----
  onHostAction(type, data) {
    if (type === "start") this.startDrawing();
    else if (type === "next") this.next();
    else if (type === "skip") this.skip();
    else if (type === "pause") this.pause();
    else if (type === "resume") this.resume();
    else if (type === "finish") this.finish();
  }

  onPlayerAction(pid, type, data, receivedAt) {
    const d = data || {};
    if (type === "claim") {
      if (d.round !== undefined && d.round !== this.round) return;
      if (this.canClaim(pid, receivedAt)) this.claim(pid);
    } else if (type === "pick") {
      if (this.phase === "pick" && pid === this.drawer && !this.paused) this.pick(Number(d.idx));
    } else if (type === "start") {
      if (pid === this.drawer) this.startDrawing();
    } else if (type === "guess") {
      this.guess(pid, d, receivedAt);
    }
  }

  onPresenceChange() {
    // 畫家在選題前就斷線：重新搶畫家（畫的時候斷線沒關係，平板還在畫）
    if ((this.phase === "pick" || this.phase === "ready") && !this.room.activePlayerIds().includes(this.drawer)) {
      this.round--;
      this.beginSelect();
      return;
    }
    if (this.phase === "drawing" && this.allDone()) setImmediate(() => this.reveal());
  }
  onPlayerRemoved(pid) {
    this.sessionScores.delete(pid);
    this.drawCount.delete(pid);
    if (this.phase !== "reveal") this.guesses.delete(pid);
    if (this.priorityIds) this.priorityIds.delete(pid);
    if (pid === this.drawer && this.phase !== "drawing" && this.phase !== "reveal" && this.phase !== "final") {
      this.round--;
      this.beginSelect();
      return;
    }
    this.onPresenceChange();
    this.room.requestSync();
  }

  dispose() {
    this.clearTimer();
    this.clearPriority();
    this.timerFn = null;
  }

  // ---- 畫面資料 ----
  who(id) {
    const p = id && this.room.getPlayer(id);
    return p ? { id, name: p.name, avatar: p.avatar } : { id, name: "", avatar: "👻", left: true };
  }
  leaderboard() {
    const deltas = this.phase === "reveal" && this.results ? new Map(this.results.map((r) => [r.id, r.score])) : null;
    if (deltas && this.drawerResult) deltas.set(this.drawerResult.id, this.drawerResult.score);
    return [...this.room.players.values()]
      .map((p) => ({ id: p.id, name: p.name, avatar: p.avatar, score: this.sessionScores.get(p.id) || 0, delta: deltas ? deltas.get(p.id) || 0 : null }))
      .sort((a, b) => b.score - a.score);
  }
  common() {
    const showCard = this.card && (this.phase === "drawing" || this.phase === "reveal");
    return {
      id: "draw",
      name: DrawGame.meta.name,
      phase: this.phase,
      round: this.round,
      totalRounds: this.totalRounds,
      roundMs: this.roundMs,
      paused: this.paused,
      timerDue: this.paused ? null : this.timerDue,
      pausedRemaining: this.paused ? this.pausedRemaining : null,
      startAt: this.startAt,
      priorityUntil: this.priorityIds && !this.paused ? this.priorityUntil : 0,
      drawer: this.drawer ? this.who(this.drawer) : null,
      // 分類和難度大家都能看；選項要開始畫才給，答案要公布才給
      level: this.card ? this.card.level : null,
      cat: this.card ? this.card.cat : null,
      options: showCard ? this.card.options : null,
      answer: this.phase === "reveal" ? this.card.answer : null,
      results: this.phase === "reveal" ? this.results : null,
      drawerResult: this.phase === "reveal" ? this.drawerResult : null,
      lastRound: this.round >= this.totalRounds,
    };
  }
  screenView() {
    const c = this.common();
    const guessers = this.guesserIds();
    return {
      ...c,
      priority: this.priorityIds ? [...this.priorityIds].map((id) => this.who(id)) : null,
      doneCount: guessers.filter((id) => this.isDone(id)).length,
      guesserCount: guessers.length,
      correctCount: guessers.filter((id) => (this.guesses.get(id) || []).some((g) => g.correct)).length,
      leaderboard: this.leaderboard(),
    };
  }
  playerView(pid) {
    const c = this.common();
    const board = this.leaderboard();
    const rank = board.findIndex((x) => x.id === pid) + 1;
    const isDrawer = pid === this.drawer;
    const mine = this.guesses.get(pid) || [];
    const r = this.phase === "reveal" ? this.results.find((x) => x.id === pid) : null;
    return {
      ...c,
      isDrawer,
      canClaim: this.canClaim(pid),
      priorityMe: !!(this.priorityIds && this.priorityIds.has(pid)),
      drawCount: this.drawCount.get(pid) || 0,
      // 只有畫家拿得到候選卡和答案
      candidates: isDrawer && this.phase === "pick" ? this.candidates : null,
      myAnswer: isDrawer && this.card ? this.card.options[this.card.answer] : null,
      myGuesses: mine.map(({ idx, correct }) => ({ idx, correct })),
      lockUntil: this.lockUntil.get(pid) || 0,
      done: this.isDone(pid),
      myResult: this.phase === "reveal" ? (isDrawer ? { drawer: true, score: this.drawerResult.score } : r ? { correct: r.correct, score: r.score } : { missed: true }) : null,
      sessionScore: this.sessionScores.get(pid) || 0,
      sessionRank: rank || null,
      playerCount: board.length,
      podium: this.phase === "final" ? board.slice(0, 3) : null,
    };
  }
}

DrawGame.meta = {
  id: "draw",
  name: "我畫你猜",
  icon: "🎨",
  description: "一人在平板上畫，大家用手機四選一猜",
  tag: "🖍️ 創意類",
  minPlayers: 3,
  maxPlayers: 20,
  minutes: 15,
  level: 3,
  color: ["#00a575", "#63fcc0"],
  options: [
    { key: "rounds", label: "回合數", choices: ROUND_CHOICES.map((v) => ({ value: v, label: `${v} 回合` })), default: 8 },
    { key: "roundSec", label: "每回合時間", choices: SEC_CHOICES.map((v) => ({ value: v, label: `${v} 秒` })), default: 45 },
  ],
};
DrawGame.scoreFor = scoreFor;
DrawGame.validEntry = validEntry;
DrawGame.consts = { LOCK_MS, PRIORITY_MS, DRAWER_RATE, MAX_GUESSES };

module.exports = DrawGame;
