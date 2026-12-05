// 搶答：沿用聖誕專案的規則。
// 大螢幕先顯示（唸出）題目前半句 → 開放作答，二選一 → 時間到或全員答完就公布 → 自動下一題。
// 計分：反應越快分數越高（0.5 秒內 20 分、2 秒 10 分、5 秒 5 分，之後遞減，最低 1 分），
//       答錯扣同樣的分數。每題每人只能按一次。
const { GameError } = require("../errors");
const fs = require("fs");
const path = require("path");

const BANK_FILE = path.join(__dirname, "..", "..", "data", "quiz-bank.json");
const INTRO_MS = 4000;
const REVEAL_MS = 10000;
const MAX_RTT_COMPENSATION_MS = 400;

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function scoreCurve(ms) {
  const sec = ms / 1000;
  const points = [
    { t: 0.5, s: 20 },
    { t: 2, s: 10 },
    { t: 5, s: 5 },
  ];
  if (sec <= points[0].t) return points[0].s;
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    if (sec >= a.t && sec <= b.t) return a.s + (b.s - a.s) * ((sec - a.t) / (b.t - a.t));
  }
  const a = points[points.length - 2];
  const b = points[points.length - 1];
  const slope = (b.s - a.s) / (b.t - a.t);
  return Math.max(1, b.s + slope * (sec - b.t));
}
function scoreFor(ms, correct) {
  const magnitude = Math.round(scoreCurve(ms) * 10) / 10;
  return correct ? magnitude : -magnitude;
}

function loadBank() {
  const raw = JSON.parse(fs.readFileSync(BANK_FILE, "utf8"));
  return raw.filter((q) => q && q.lead && q.answer && q.wrong);
}

class QuizGame {
  constructor(room, options) {
    this.room = room;
    const count = Number(options.count);
    const answerSec = Number(options.answerSec);
    this.answerMs = [5, 8, 10, 15].includes(answerSec) ? answerSec * 1000 : 8000;
    const bank = shuffle(loadBank());
    if (bank.length === 0) throw new GameError("err.emptyBank", "題庫是空的");
    this.questions = count > 0 ? bank.slice(0, count) : bank;

    this.phase = "intro";
    this.qIndex = -1;
    this.current = null;
    this.answers = new Map(); // playerId -> { choice, reactionMs }
    this.results = null;
    this.sessionScores = new Map();
    this.prevRanks = null; // 公布前的名次（畫面做名次上下移動、↑↓ 箭頭用）
    this.openAt = 0;

    this.timer = null;
    this.timerDue = null;
    this.timerFn = null;
    this.paused = false;
    this.pausedRemaining = 0;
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
      fn();
    }, ms);
  }
  clearTimer() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.timerDue = null;
  }
  pause() {
    if (this.paused || this.phase === "final") return;
    this.paused = true;
    this.pausedRemaining = this.timerDue ? Math.max(0, this.timerDue - Date.now()) : 0;
    this.pausedAt = Date.now();
    this.clearTimer();
  }
  resume() {
    if (!this.paused) return;
    this.paused = false;
    // 暫停的時間不算進反應時間
    this.openAt += Date.now() - this.pausedAt;
    if (this.timerFn) this.schedule(this.pausedRemaining, this.timerFn);
  }

  // ---- 流程 ----
  start() {
    this.phase = "intro";
    this.schedule(INTRO_MS, () => this.beginQuestion(0));
  }

  beginQuestion(i) {
    const q = this.questions[i];
    this.qIndex = i;
    const answerFirst = Math.random() < 0.5; // 正確答案隨機放左邊或右邊
    this.current = {
      lead: q.lead,
      options: answerFirst ? [q.answer, q.wrong] : [q.wrong, q.answer],
      correct: answerFirst ? 0 : 1,
      explanation: q.explanation || "",
    };
    this.answers = new Map();
    this.results = null;
    this.phase = "reading";
    // 大螢幕開語音時，等它唸完回報 readDone；沒回報就用估計時間當保險
    const estimate = Math.min(7000, Math.max(2500, 1500 + q.lead.length * 220));
    const useVoice = this.room.voice && this.room.screenSocketId;
    this.schedule(useVoice ? estimate + 5000 : estimate, () => this.openAnswers());
    this.room.requestSync();
  }

  openAnswers() {
    this.phase = "open";
    this.openAt = Date.now();
    this.schedule(this.answerMs, () => this.reveal());
    this.room.requestSync();
  }

  reveal() {
    if (this.phase !== "open") return;
    this.clearTimer();
    this.prevRanks = new Map(this.leaderboard().map((x, i) => [x.id, i + 1]));
    const results = [];
    for (const [pid, a] of this.answers) {
      const p = this.room.getPlayer(pid);
      const correct = a.choice === this.current.correct;
      const score = scoreFor(a.reactionMs, correct);
      this.room.addScore(pid, score);
      this.sessionScores.set(pid, Math.round(((this.sessionScores.get(pid) || 0) + score) * 10) / 10);
      results.push({
        id: pid,
        name: p ? p.name : "（已離開）",
        left: !p,
        avatar: p ? p.avatar : "👻",
        choice: a.choice,
        correct,
        reactionMs: a.reactionMs,
        score,
      });
    }
    // 排序：答對（快 → 慢）→ 答錯（快 → 慢）；未作答由畫面接在最後
    results.sort((a, b) => b.correct - a.correct || a.reactionMs - b.reactionMs);
    this.results = results;
    this.phase = "reveal";
    const isLast = this.qIndex >= this.questions.length - 1;
    this.schedule(REVEAL_MS, () => (isLast ? this.finish() : this.beginQuestion(this.qIndex + 1)));
    this.room.requestSync();
  }

  finish() {
    this.clearTimer();
    this.timerFn = null;
    this.phase = "final";
    this.room.requestSync();
  }

  allActiveAnswered() {
    const active = this.room.activePlayerIds();
    return active.length > 0 && active.every((id) => this.answers.has(id));
  }

  // ---- 輸入 ----
  onPlayerAction(pid, type, data, receivedAt) {
    if (type !== "answer") return;
    if (this.phase !== "open" || this.paused) return;
    if (data.q !== this.qIndex || this.answers.has(pid)) return;
    const choice = data.choice === 0 || data.choice === 1 ? data.choice : null;
    if (choice === null) return;
    // 反應時間 = 伺服器收到的時間 − 開放作答的時間 − 這支手機的網路來回延遲（補償網路慢的人）
    const rtt = Math.min(this.room.getRtt(pid), MAX_RTT_COMPENSATION_MS);
    const reactionMs = Math.max(0, Math.min(this.answerMs, receivedAt - this.openAt - rtt));
    this.answers.set(pid, { choice, reactionMs });
    if (this.allActiveAnswered()) setImmediate(() => this.reveal());
    this.room.requestSync();
  }

  onHostAction(type, data) {
    if (type === "readDone") {
      if (this.phase === "reading" && data.q === this.qIndex) {
        // 唸完停一下再開放，跟聖誕版一樣讓大家看清楚
        this.schedule(800, () => this.openAnswers());
      }
    } else if (type === "next") {
      if (this.phase === "intro") this.beginQuestion(0);
      else if (this.phase === "reading") this.openAnswers();
      else if (this.phase === "open") this.reveal();
      else if (this.phase === "reveal") {
        if (this.qIndex >= this.questions.length - 1) this.finish();
        else this.beginQuestion(this.qIndex + 1);
      }
    } else if (type === "pause") this.pause();
    else if (type === "resume") this.resume();
    else if (type === "finish") this.finish();
  }

  onPresenceChange() {
    // 有人斷線後，剩下的人都答完了就直接公布，不用等時間跑完
    if (this.phase === "open" && this.allActiveAnswered()) setImmediate(() => this.reveal());
  }
  onPlayerRemoved(pid) {
    this.answers.delete(pid);
    this.onPresenceChange();
  }

  dispose() {
    this.clearTimer();
    this.timerFn = null;
  }

  // ---- 畫面資料 ----
  // 公布時每列多帶 prevRank（上一題名次）和 delta（這題得分），畫面才能做分數跳動和名次移動
  leaderboard() {
    const reveal = this.phase === "reveal" && this.results;
    const deltas = reveal ? new Map(this.results.map((r) => [r.id, r.score])) : null;
    return [...this.room.players.values()]
      .map((p) => {
        const row = { id: p.id, name: p.name, avatar: p.avatar, score: this.sessionScores.get(p.id) || 0 };
        if (reveal) {
          row.delta = deltas.get(p.id) || 0;
          row.prevRank = (this.prevRanks && this.prevRanks.get(p.id)) || null;
        }
        return row;
      })
      .sort((a, b) => b.score - a.score);
  }
  timing() {
    return {
      paused: this.paused,
      timerDue: this.paused ? null : this.timerDue,
      pausedRemaining: this.paused ? this.pausedRemaining : null,
    };
  }
  questionView(forScreen) {
    if (!this.current) return null;
    const showOptions = this.phase === "open" || this.phase === "reveal";
    return {
      lead: forScreen ? this.current.lead : null, // 手機不顯示題目，大家抬頭看大螢幕
      options: showOptions ? this.current.options : null,
      correct: this.phase === "reveal" ? this.current.correct : null,
      explanation: this.phase === "reveal" ? this.current.explanation : null,
    };
  }

  screenView() {
    const active = this.room.activePlayerIds();
    return {
      id: "quiz",
      name: QuizGame.meta.name,
      phase: this.phase,
      ...this.timing(),
      qIndex: this.qIndex,
      total: this.questions.length,
      answerMs: this.answerMs,
      question: this.questionView(true),
      answeredIds: [...this.answers.keys()],
      answeredCount: this.answers.size,
      activeCount: active.length,
      results: this.phase === "reveal" ? this.results : null,
      leaderboard: this.phase === "reveal" || this.phase === "final" ? this.leaderboard() : null,
    };
  }

  playerView(pid) {
    const mine = this.answers.get(pid);
    let myResult = null;
    if (this.phase === "reveal") {
      const r = this.results.find((x) => x.id === pid);
      myResult = r ? { correct: r.correct, score: r.score, reactionMs: r.reactionMs } : { missed: true };
    }
    const board = this.leaderboard();
    const myRank = board.findIndex((x) => x.id === pid) + 1;
    const p = this.room.getPlayer(pid);
    // 這一題開放作答之後才加入、沒作答 → 手機顯示「下一題開始就能一起玩」，不算「沒作答」
    const lateJoin = this.phase === "reveal" && !mine && !!p && p.joinedAt > this.openAt;
    return {
      id: "quiz",
      name: QuizGame.meta.name,
      phase: this.phase,
      ...this.timing(),
      qIndex: this.qIndex,
      total: this.questions.length,
      question: this.questionView(false),
      myChoice: mine ? mine.choice : null,
      myResult,
      sessionScore: this.sessionScores.get(pid) || 0,
      sessionRank: myRank || null,
      prevRank: this.phase === "reveal" && this.prevRanks ? this.prevRanks.get(pid) || null : null,
      lateJoin,
      playerCount: board.length,
      podium: this.phase === "final" ? board.slice(0, 3) : null,
    };
  }
}

QuizGame.meta = {
  id: "quiz",
  name: "搶答",
  icon: "⚡",
  description: "題目出現後二選一，越快答對分數越高，答錯會扣分",
  // 大廳遊戲卡顯示用（之後會有後台可以調整）；minPlayers／maxPlayers 沒寫＝1／房間上限
  tag: "⚡ 反應類",
  minutes: 5,
  level: 2,
  color: ["#ffe600", "#ff7a00"],
  options: [
    { key: "count", label: "題數", choices: [{ value: 5, label: "5 題" }, { value: 10, label: "10 題" }, { value: 15, label: "15 題" }, { value: 0, label: "全部" }], default: 10 },
    { key: "answerSec", label: "作答時間", choices: [{ value: 5, label: "5 秒" }, { value: 8, label: "8 秒" }, { value: 10, label: "10 秒" }, { value: 15, label: "15 秒" }], default: 8 },
  ],
};

module.exports = QuizGame;
