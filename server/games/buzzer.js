// 按鈴搶答：主持人口頭出題，手機只有一顆搶答鈕，平板（大螢幕那台）看誰最快、判對錯。
// 流程：ready（待命）→ 主持「開始搶答」→ open（手機可以按）
//       → 第一個人按下後等 COLLECT_MS 再公布順序 → answering（第一名回答，其他人排隊）
//       → 主持判 ✅ 對：加分、回 ready；❌ 錯：照設定扣分、這人這題不能再按、換下一位（沒人排隊就回 open）
//       → ⏭ 跳過：這題不計分、回 ready；「結束」→ final
// 反應時間 = 伺服器收到的時間 − 開放的時間 − 這支手機的網路來回延遲（最多補償 MAX_RTT_COMPENSATION_MS，跟搶答同一套）

const COLLECT_MS = 300; // 第一個人按下後等這麼久再公布順序，讓網路慢但其實比較快的人排得進來
const MAX_RTT_COMPENSATION_MS = 400;
const POINT_CHOICES = [1, 5, 10, 20];
const WRONG_CHOICES = [0, 1, 2]; // 0 不扣分、1 扣一半、2 扣同分
const ANSWER_SEC_CHOICES = [0, 5, 10]; // 0 不限；時間到只提醒，不自動判錯

const round1 = (n) => Math.round(n * 10) / 10;

class BuzzerGame {
  constructor(room, options) {
    this.room = room;
    const o = options || {};
    const pts = Number(o.points);
    const wrong = Number(o.wrong);
    const sec = Number(o.answerSec);
    this.points = POINT_CHOICES.includes(pts) ? pts : 10;
    this.wrongMode = WRONG_CHOICES.includes(wrong) ? wrong : 0;
    this.answerMs = ANSWER_SEC_CHOICES.includes(sec) ? sec * 1000 : 0;

    this.phase = "ready";
    this.round = 0;
    this.openAt = 0;
    this.buzzes = new Map(); // playerId -> reactionMs（這一題按過的人，含已判過的）
    this.out = new Set(); // 這一題被判錯的人
    this.current = null; // 正在回答的人
    this.answerDue = null; // 回答倒數到期時間（answerMs = 0 時不倒數）
    this.lastResult = null; // 上一次判定：{ id, correct, delta, round } 或 { skip: true, round }
    this.sessionScores = new Map();
    this.collectTimer = null;
    this.paused = false;
    this.pausedAt = 0;
  }

  start() {
    this.phase = "ready";
    this.room.requestSync();
  }

  // ---- 主持人 ----
  onHostAction(type) {
    if (type === "open") this.open();
    else if (type === "correct") this.judge(true);
    else if (type === "wrong") this.judge(false);
    else if (type === "skip") this.skip();
    else if (type === "pause") this.pause();
    else if (type === "resume") this.resume();
    else if (type === "finish") this.finish();
  }

  open() {
    if (this.phase !== "ready" || this.paused) return;
    this.round++;
    this.buzzes = new Map();
    this.out = new Set();
    this.current = null;
    this.answerDue = null;
    this.lastResult = null;
    this.phase = "open";
    this.openAt = Date.now();
    this.room.requestSync();
  }

  judge(correct) {
    if (this.phase !== "answering" || !this.current || this.paused) return;
    const pid = this.current;
    const penalty = this.wrongMode === 2 ? this.points : this.wrongMode === 1 ? round1(this.points / 2) : 0;
    const delta = correct ? this.points : -penalty;
    if (delta) {
      this.room.addScore(pid, delta);
      this.sessionScores.set(pid, round1((this.sessionScores.get(pid) || 0) + delta));
    }
    this.lastResult = { id: pid, correct, delta, round: this.round };
    this.current = null;
    this.answerDue = null;
    if (correct) {
      this.endRound();
    } else {
      this.out.add(pid);
      this.promote();
    }
    this.room.requestSync();
  }

  skip() {
    if (this.phase !== "open" && this.phase !== "answering") return;
    this.lastResult = { skip: true, round: this.round };
    this.endRound();
    this.room.requestSync();
  }

  endRound() {
    this.clearCollect();
    this.current = null;
    this.answerDue = null;
    this.phase = "ready";
  }

  pause() {
    if (this.paused || this.phase === "final") return;
    this.paused = true;
    this.pausedAt = Date.now();
    this.clearCollect();
    // 暫停時倒數停住：記下剩多少
    this.pausedRemaining = this.answerDue ? Math.max(0, this.answerDue - Date.now()) : null;
    this.room.requestSync();
  }
  resume() {
    if (!this.paused) return;
    this.paused = false;
    this.openAt += Date.now() - this.pausedAt; // 暫停的時間不算進反應時間
    if (this.pausedRemaining != null && this.current) this.answerDue = Date.now() + this.pausedRemaining;
    this.pausedRemaining = null;
    if (this.phase === "open" && !this.current && this.pending().length) this.promote();
    this.room.requestSync();
  }

  finish() {
    this.clearCollect();
    this.current = null;
    this.answerDue = null;
    this.phase = "final";
    this.room.requestSync();
  }

  // ---- 玩家 ----
  onPlayerAction(pid, type, data, receivedAt) {
    if (type !== "buzz") return;
    if ((this.phase !== "open" && this.phase !== "answering") || this.paused) return;
    if (data && data.round !== undefined && data.round !== this.round) return; // 上一題按的，晚到了
    if (this.buzzes.has(pid) || this.out.has(pid) || !this.room.getPlayer(pid)) return;
    const rtt = Math.min(this.room.getRtt(pid), MAX_RTT_COMPENSATION_MS);
    const at = receivedAt || Date.now();
    this.buzzes.set(pid, Math.max(0, at - this.openAt - rtt));
    // 還沒人在回答：第一個人按下後等一下再公布；回答中按的人直接排進隊伍
    if (this.phase === "open" && !this.collectTimer) {
      this.collectTimer = setTimeout(() => {
        this.collectTimer = null;
        this.promote();
        this.room.requestSync();
      }, COLLECT_MS);
    }
    this.room.requestSync();
  }

  // 還在排隊的人（按過、沒被判、不是正在回答的），快 → 慢
  pending() {
    if (this.phase !== "open" && this.phase !== "answering") return []; // 這題結束了，沒有隊伍
    return [...this.buzzes.entries()]
      .filter(([id]) => id !== this.current && !this.out.has(id) && this.room.getPlayer(id))
      .sort((a, b) => a[1] - b[1])
      .map(([id]) => id);
  }

  // 輪下一位：有人排隊 → answering；沒有 → 回 open 繼續等別人按
  promote() {
    this.clearCollect();
    if (this.phase !== "open" && this.phase !== "answering") return;
    const next = this.pending()[0];
    if (!next) {
      this.current = null;
      this.answerDue = null;
      this.phase = "open";
      return;
    }
    this.current = next;
    this.answerDue = this.answerMs ? Date.now() + this.answerMs : null;
    this.phase = "answering";
  }

  clearCollect() {
    if (this.collectTimer) clearTimeout(this.collectTimer);
    this.collectTimer = null;
  }

  onPlayerRemoved(pid) {
    this.buzzes.delete(pid);
    this.out.delete(pid);
    this.sessionScores.delete(pid);
    if (this.current === pid) {
      this.current = null;
      this.promote();
    }
    this.room.requestSync();
  }

  dispose() {
    this.clearCollect();
  }

  // ---- 畫面資料 ----
  who(id) {
    const p = this.room.getPlayer(id);
    return p ? { id, name: p.name, avatar: p.avatar } : { id, name: "", avatar: "👻", left: true };
  }
  leaderboard() {
    return [...this.room.players.values()]
      .map((p) => ({ id: p.id, name: p.name, avatar: p.avatar, score: this.sessionScores.get(p.id) || 0 }))
      .sort((a, b) => b.score - a.score);
  }
  common() {
    const queue = this.pending().map((id) => ({ ...this.who(id), reactionMs: this.buzzes.get(id) }));
    const last = this.lastResult && !this.lastResult.skip ? { ...this.lastResult, ...this.who(this.lastResult.id) } : this.lastResult;
    return {
      id: "buzzer",
      name: BuzzerGame.meta.name,
      phase: this.phase,
      round: this.round,
      paused: this.paused,
      points: this.points,
      wrongMode: this.wrongMode,
      answerMs: this.answerMs,
      answerDue: this.paused ? null : this.answerDue,
      // 收集中（第一個人按了、還沒公布）：大家先看到「有人按了！」
      collecting: !!this.collectTimer,
      current: this.current ? { ...this.who(this.current), reactionMs: this.buzzes.get(this.current) } : null,
      queue,
      lastResult: last,
    };
  }
  screenView() {
    return {
      ...this.common(),
      outIds: [...this.out],
      buzzedCount: this.buzzes.size,
      activeCount: this.room.activePlayerIds().length,
      leaderboard: this.leaderboard(),
    };
  }
  playerView(pid) {
    const c = this.common();
    const board = this.leaderboard();
    const rank = board.findIndex((x) => x.id === pid) + 1;
    let me = "wait"; // ready／final 時
    if (c.phase === "open" || c.phase === "answering") {
      if (this.current === pid) me = "answering";
      else if (this.out.has(pid)) me = "out";
      else if (this.buzzes.has(pid)) me = "queued";
      else me = "canBuzz";
    }
    const pos = me === "queued" ? c.queue.findIndex((q) => q.id === pid) + 1 : null;
    return {
      ...c,
      me,
      myPos: pos || null,
      // 排隊名單只給名次，不給反應毫秒（大螢幕才看）
      queue: c.queue.map(({ id, name, avatar }) => ({ id, name, avatar })),
      sessionScore: this.sessionScores.get(pid) || 0,
      sessionRank: rank || null,
      playerCount: board.length,
      podium: c.phase === "final" ? board.slice(0, 3) : null,
    };
  }
}

BuzzerGame.meta = {
  id: "buzzer",
  name: "按鈴搶答",
  icon: "🔔",
  description: "主持人口頭出題，大家用手機搶按鈴；平板顯示誰最快，主持判對錯加分",
  tag: "⚡ 反應類",
  minutes: 10,
  level: 1,
  color: ["#ff5545", "#ffb800"],
  // 大螢幕顯示用 i18n game.buzzer.opt.<key>.<value>；伺服器在 constructor 再檢查一次
  options: [
    { key: "points", label: "答對加分", choices: POINT_CHOICES.map((v) => ({ value: v, label: `+${v}` })), default: 10 },
    { key: "wrong", label: "答錯", choices: [{ value: 0, label: "不扣分" }, { value: 1, label: "扣一半" }, { value: 2, label: "扣同分" }], default: 0 },
    { key: "answerSec", label: "回答時間", choices: [{ value: 0, label: "不限" }, { value: 5, label: "5 秒" }, { value: 10, label: "10 秒" }], default: 0 },
  ],
};

module.exports = BuzzerGame;
