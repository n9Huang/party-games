// 1+N 功能牌賓果（M2：手牌、三選一、大富豪、行動階段；M3：攻擊／防禦（流程在 attack.js）；M4a：全場事件、設定選單、玩到最後）
// 流程：deal 排盤 60 秒 → turn 輪流：
//   draw 抽牌（15 秒，逾時棄權）
//     ├ 數字牌 → reveal 叫號 → action 行動階段
//     ├ 大富豪 → choose 翻 5 選 3 → 補抽 1 個號碼 → reveal → action
//     ├ 全場事件 → event 輪盤 3 秒 → 套用、停留 3 秒 → 補抽 1 個號碼（雙號連發 2 個）→ reveal → action
//     └ 主動牌 → choose 手上沒牌「保留／捨棄」、有牌「手牌衝突」
//          保留新牌 → 補抽 → reveal → action；捨棄 → choose 三選一 → reveal → action
//   action 行動階段：有可用的牌最多 15 秒，沒有就隨機 3–5 秒（大螢幕不顯示倒數，看不出誰有牌）
//     用牌：外卡 → used；指定數字 → reveal；預言 → used（只有自己看到）；連抽 → 再走一次抽牌流程，之後換人
//           攻擊牌（偷取／重置／透視）→ attack（見 attack.js）；防禦牌 → 用掉換一次三選一（M3-6），之後換人
// → 有人按「賓果！」→ final（玩到最後：贏的人退出輪流，剩 1 人才 final）
// 規則本體在 board.js／deck.js／cards.js（純邏輯，模擬程式 tools/bingo-sim.js 也用同一份）。
// 秘密資訊：盤面號碼、手牌只送給自己的手機；大螢幕只拿得到「叫過的號碼」「聽牌人數」「誰用了什麼牌」，遊戲結束才公開贏家的盤面。
const B = require("./board");
const D = require("./deck");
const E = require("./cards");
const { attackMethods, ATTACKS, RESPOND_MS } = require("./attack");

const DEAL_MS = 60000; // 開局排盤
const DEAL_WARN_MS = 10000; // 最後 10 秒大螢幕提醒「還有 N 人沒準備好」
const DRAW_MS = 15000; // 輪到你抽牌，逾時棄權（決定 #5）
const REVEAL_MS = 3500; // 叫號後停留（看號碼、蓋章）；一次叫多個號碼每多一個 +800ms
const REVEAL_EXTRA_MS = 800;
const FORFEIT_MS = 2000; // 顯示「○○ 棄權」
const OFFLINE_FORFEIT_MS = 1500; // 斷線／暫離的人輪到時，不等完整時間
const STAMP_LOCK_MS = 3000; // 按錯（還沒叫到）鎖 3 秒
const CHOOSE_MS = 17000; // 保留／捨棄（決定 #11，逾時保留）、手牌衝突（決定 #6，逾時留舊牌）（12-07 試玩後 5 → 10 秒；12-10 → 17 秒）
const PICK3_MS = 17000; // 三選一（12-06 試玩後 5 → 8 秒；12-10 → 17 秒，逾時隨機）
const TYCOON_MS = 17000; // 大富豪 5 選 3（待確認，逾時隨機）（12-10 10 → 17 秒）
const ACTION_MS = 17000; // 有可用的牌：行動階段最多 17 秒（決定 #7 原 15 秒；12-10 → 17 秒）
const ACTION_MIN_MS = 3000; // 沒有牌：隨機 3–5 秒（決定 #7）
const ACTION_MAX_MS = 5000;
const PROPHECY_MS = 5000; // 預言：偷看 5 秒
const STEP_GAP_MS = 1500; // 12-10 試玩回饋：保留／捨棄選完、用連抽、丟牌換三選一之後先停一下，不要馬上接下一步
const USED_MS = 2500; // 大螢幕顯示「○○ 使用了 ⭐ 超級外卡」
// 房間總分（12-06 分數改版 S1–S10）：各遊戲對齊「一局第 1 名約 150」。結束時一次加分。
// 名次：先連線的照順序；沒連線的比「還差幾格已蓋章」→ 再比蓋章數；都一樣同名次、下一名跳號
const RANK_TABLE = [150, 110, 80, 60, 45, 30]; // 第 1～6 名
const RANK_REST = 20; // 第 7 名以後（參加獎）
const AWARD_SCORE = 10; // 賽後頒獎每個獎
const rankScore = (rank) => RANK_TABLE[rank - 1] ?? RANK_REST;
const WHEEL_MS = 3000; // 全場事件輪盤轉動（M4 #22）
const EVENT_HOLD_MS = 3000; // 輪盤停下後結果停留（M4 #22）
const HINT_MS = 10000; // 提示模式：叫號後 10 秒還沒蓋才發光（規格第 6 頁）

class BingoGame {
  constructor(room, options) {
    this.room = room;
    // 設定選單（M4-3，大螢幕選遊戲時選；伺服器自己檢查數值，不信任傳進來的）
    const o = options || {};
    this.targetLines = Number(o.lines) === 2 ? 2 : 1; // 勝利條件 1／2 條線
    // 玩到最後（規格第 7 頁，預設關 #12）：直到最後一個人也連線才結束、依序記名次；已連線的人繼續輪抽，
    // 但不能用功能牌（抽到一律捨棄並三選一），盤面鎖定、不能被攻擊（done 的人本來就不能被選、不受全場事件影響）
    this.toEnd = Number(o.toEnd) === 1;
    this.respondMs = Number(o.respond) === 3 ? 3000 : RESPOND_MS; // 被攻擊回應時間 5／3 秒
    this.hint = o.hint === undefined ? true : Number(o.hint) === 1; // 提示模式：叫號 10 秒後還沒蓋的格子發光（預設開，#24）
    this.callAt = new Map(); // 號碼 → 叫號時間（提示模式用）
    // 開局在場的人才發盤面；之後加入的當觀眾（決定 #9）
    const ids = room.activePlayerIds();
    // M4：40 張功能牌全部（含全場事件）；開局每人發 1 張（決定 A）
    this.s = E.createState(Math.random, ids, { composition: D.M4_COMPOSITION, targetLines: this.targetLines, dealStart: true });
    this.order = B.shuffle([...ids], Math.random); // 抽牌順序（開局隨機）
    this.ready = new Set();
    this.locks = new Map(); // playerId -> 鎖到什麼時候（按錯）
    this.turnIndex = -1;
    this.turnPid = null;
    // draw 等抽牌／choose 選擇中／reveal 叫號／action 行動階段／used 用牌演出／forfeit 棄權／empty 號碼叫完
    this.step = null;
    this.pending = null; // 輪到的人要做的選擇 { type: keep|conflict|pick3|tycoon, card, old, nums, k, after }
    this.fnNote = null; // 公開：「抽到一張功能牌」{ tycoon }（不公開是哪張）
    this.used = null; // 公開：{ kind, by, n }（外卡不公開位置）
    this.prophecy = null; // 預言結果，只給本人 { pid, cards }
    this.attack = null; // 進行中的攻擊（attack.js）
    this.lastCall = null; // { n, by }
    this.lastCalls = []; // 這一次叫的號碼（大富豪一次會叫好幾個）
    this.round = 0; // 第幾次叫號（畫面判斷「新的叫號」用）
    this.winner = null; // 第 1 名 { id, line: [格子索引] }（結束畫面公開他的盤面）
    this.standings = null; // 結束名次（finish 時算）
    this.winners = []; // 所有賓果的人 { id, rank, score }（玩到最後才會有第 2 名以後）
    this.lastWin = null; // 玩到最後：剛剛賓果的人 { id, rank, score }（大螢幕跳通知）
    this.event = null; // 全場事件 { key, by, done }

    this.phase = "deal";
    this.timer = null;
    this.timerDue = null;
    this.timerFn = null;
    this.paused = false;
    this.pausedRemaining = 0;
  }

  // ---- 計時器（可暫停，跟搶答同一套）----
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
  // 立刻執行目前等待中的下一步（主持人「下一步」）
  fireNow() {
    const fn = this.timerFn;
    this.clearTimer();
    this.timerFn = null;
    if (fn) fn();
  }
  pause() {
    if (this.paused || this.phase === "final") return;
    this.paused = true;
    this.pausedRemaining = this.timerDue ? Math.max(0, this.timerDue - Date.now()) : 0;
    this.clearTimer();
  }
  resume() {
    if (!this.paused) return;
    this.paused = false;
    if (this.timerFn) this.schedule(this.pausedRemaining, this.timerFn);
  }

  // ---- 人 ----
  isPlayer(pid) {
    return !!E.player(this.s, pid);
  }
  isActive(pid) {
    const p = this.room.getPlayer(pid);
    return !!(p && p.socketId && p.visible);
  }
  // 還在場上、有盤面的人
  activeParticipants() {
    const active = new Set(this.room.activePlayerIds());
    return this.s.players.filter((p) => active.has(p.id)).map((p) => p.id);
  }
  // 輪到的人：斷線／暫離就縮短等待
  waitMs(ms) {
    return this.isActive(this.turnPid) ? ms : Math.min(ms, OFFLINE_FORFEIT_MS);
  }

  // ---- 流程 ----
  start() {
    this.phase = "deal";
    this.schedule(DEAL_MS, () => this.beginTurns());
  }

  checkAllReady() {
    if (this.phase !== "deal") return;
    const act = this.activeParticipants();
    if (act.length > 0 && act.every((id) => this.ready.has(id))) setImmediate(() => this.beginTurns());
  }

  beginTurns() {
    if (this.phase !== "deal") return;
    this.phase = "turn";
    this.turnIndex = -1;
    this.nextTurn();
  }

  nextTurn() {
    if (this.phase !== "turn") return;
    if (this.turnPid) E.countListening(this.s); // 上一回合結束時還在聽牌的人 +1（最慘獎）
    this.abandonPending();
    this.used = null;
    this.prophecy = null;
    this.fnNote = null;
    this.attack = null;
    this.event = null;
    if (!this.order.length) return this.finish();
    if (this.s.deck.numbersLeft() === 0) {
      // 75 個號碼都叫完：每個人都一定有連線，等大家按賓果
      this.step = "empty";
      this.turnPid = null;
      this.clearTimer();
      this.timerFn = null;
      this.room.requestSync();
      return;
    }
    this.turnIndex = (this.turnIndex + 1) % this.order.length;
    this.turnPid = this.order[this.turnIndex];
    this.step = "draw";
    // 斷線、暫離的人輪到時直接棄權，不讓全場等 15 秒
    this.schedule(this.waitMs(DRAW_MS), () => this.forfeit());
    this.room.requestSync();
  }

  forfeit() {
    if (this.phase !== "turn" || this.step !== "draw") return;
    this.step = "forfeit";
    this.schedule(FORFEIT_MS, () => this.nextTurn());
    this.room.requestSync();
  }

  draw(pid) {
    if (this.phase !== "turn" || this.step !== "draw" || pid !== this.turnPid || this.paused) return;
    this.drawCard("action");
  }

  // 抽一張牌（一般抽牌、連抽都走這裡）。after：叫號後接 action 行動階段，或 next 直接換人（連抽）
  drawCard(after) {
    const deck = this.s.deck;
    const card = deck.draw();
    if (!card) return this.nextTurn();
    if (card.type === "num") return this.reveal([{ n: card.n, source: "draw" }], after);
    const me = E.player(this.s, this.turnPid);
    if (me.done) {
      // 玩到最後：已連線的人抽到功能牌一律捨棄、三選一（大富豪、全場事件也一樣）
      deck.discard.push(card);
      return this.startPick3(after);
    }
    if (card.kind === "tycoon") {
      deck.discard.push(card);
      this.fnNote = { tycoon: true };
      const nums = deck.drawNumbers(5).map((c) => c.n);
      if (nums.length <= 3) return this.finishTycoon(nums, [], after);
      return this.ask({ type: "tycoon", nums, k: 3, after }, TYCOON_MS);
    }
    if (card.kind === "event") {
      // 全場事件（M4-2）：大螢幕轉輪盤 → 停下套用 → 結果停留 → 抽到的人補抽 1 個號碼；防禦牌擋不了（#23）
      deck.discard.push(card);
      this.event = { key: E.EVENTS[Math.floor(Math.random() * E.EVENTS.length)], by: this.turnPid, done: false };
      this.step = "event";
      this.schedule(WHEEL_MS, () => this.applyEventNow(after));
      this.room.requestSync();
      return;
    }
    this.fnNote = { tycoon: false };
    if (!me.hand) return this.ask({ type: "keep", card: card.kind, after }, CHOOSE_MS);
    return this.ask({ type: "conflict", card: card.kind, old: me.hand, after }, CHOOSE_MS);
  }

  ask(pending, ms) {
    this.pending = pending;
    this.step = "choose";
    this.schedule(this.waitMs(ms), () => this.choose(this.turnPid, null));
    this.room.requestSync();
  }

  // 玩家的選擇；data = null 表示逾時，用預設值
  choose(pid, data) {
    const p = this.pending;
    if (this.phase !== "turn" || this.step !== "choose" || !p || pid !== this.turnPid) return;
    const me = E.player(this.s, pid);
    const deck = this.s.deck;
    const timeout = data === null;
    if (p.type === "keep") {
      if (!timeout && typeof data.keep !== "boolean") return;
      // 決定 #11：逾時保留；玩到最後已連線的人不能留牌（選擇中途賓果了）
      const keep = me.done ? false : timeout ? true : data.keep;
      this.pending = null;
      if (keep) {
        me.hand = p.card;
        return this.gapThen("stow", () => this.refill(p.after));
      }
      deck.discard.push({ type: "fn", kind: p.card });
      return this.gapThen("stow", () => this.refill(p.after)); // 12-06 規則 B：不留只補抽，三選一改成行動階段主動丟牌
    }
    if (p.type === "conflict") {
      if (!timeout && typeof data.keepNew !== "boolean") return;
      const keepNew = me.done ? false : timeout ? false : data.keepNew; // 決定 #6：逾時留舊牌
      this.pending = null;
      if (keepNew) {
        deck.discard.push({ type: "fn", kind: me.hand });
        me.hand = p.card;
        return this.gapThen("stow", () => this.refill(p.after));
      }
      deck.discard.push({ type: "fn", kind: p.card });
      return this.gapThen("stow", () => this.refill(p.after)); // 留舊牌：新牌進棄牌堆，照常補抽
    }
    if (p.type === "pick3") {
      let n;
      if (timeout) n = p.nums[Math.floor(Math.random() * p.nums.length)];
      else {
        n = Number(data.n);
        if (!p.nums.includes(n)) return;
      }
      this.pending = null;
      deck.returnCards(p.nums.filter((x) => x !== n).map((x) => ({ type: "num", n: x }))); // 決定 #2：沒選的洗回
      return this.reveal([{ n, source: "pick3" }], p.after);
    }
    if (p.type === "tycoon") {
      let picks;
      if (timeout) picks = B.shuffle([...p.nums], Math.random).slice(0, p.k);
      else {
        picks = Array.isArray(data.picks) ? [...new Set(data.picks.map(Number))] : [];
        if (picks.length !== p.k || !picks.every((n) => p.nums.includes(n))) return;
      }
      this.pending = null;
      return this.finishTycoon(picks, p.nums.filter((x) => !picks.includes(x)), p.after);
    }
  }

  // 大富豪：選的號碼叫號、其他洗回，再補抽 1 個號碼一起叫
  finishTycoon(picks, rest, after) {
    const deck = this.s.deck;
    deck.returnCards(rest.map((n) => ({ type: "num", n })));
    const entries = picks.map((n) => ({ n, source: "tycoon" }));
    const extra = deck.drawNumber();
    if (extra) entries.push({ n: extra.n, source: "draw" });
    return this.reveal(entries, after);
  }

  // 輪盤停下：套用事件（手機這時才看到盤面／手牌變了）
  applyEventNow(after) {
    const ev = this.event;
    if (this.phase !== "turn" || this.step !== "event" || !ev || ev.done) return;
    const { refill } = E.applyEvent(this.s, ev.key);
    ev.done = true;
    this.schedule(EVENT_HOLD_MS, () => this.refill(after, refill));
    this.room.requestSync();
  }

  // 停頓一下再接下一步（STEP_GAP_MS）。step：stow 選好了（保留／捨棄、手牌衝突）／used 用了連抽、丟牌換三選一
  gapThen(step, fn) {
    this.step = step;
    this.schedule(STEP_GAP_MS, fn);
    this.room.requestSync();
  }

  // 補抽號碼（遇到功能牌洗回，決定 #1）；k：全場事件「雙號連發」一次補 2 個，其他都是 1 個
  refill(after, k = 1) {
    const cs = this.s.deck.drawNumbers(k);
    if (!cs.length) return this.goAfter(after);
    return this.reveal(cs.map((c) => ({ n: c.n, source: "draw" })), after);
  }

  startPick3(after) {
    const nums = this.s.deck.drawNumbers(3).map((c) => c.n);
    if (!nums.length) return this.goAfter(after);
    if (nums.length === 1) return this.reveal([{ n: nums[0], source: "pick3" }], after);
    return this.ask({ type: "pick3", nums, after }, PICK3_MS);
  }

  // 叫號（全場）→ 停留 → 下一步
  reveal(entries, after) {
    const by = this.turnPid;
    const ns = entries.filter((e) => E.callNumber(this.s, e.n, by, e.source)).map((e) => e.n);
    if (!ns.length) return this.goAfter(after);
    this.lastCalls = ns;
    for (const n of ns) this.callAt.set(n, Date.now());
    this.lastCall = { n: ns[ns.length - 1], by, src: entries[entries.length - 1].source }; // src：draw／pick3／callNum／tycoon（抽牌動畫只給 draw）
    this.round++;
    this.step = "reveal";
    this.schedule(REVEAL_MS + (ns.length - 1) * REVEAL_EXTRA_MS, () => this.goAfter(after));
    this.room.requestSync();
  }

  goAfter(after) {
    if (after === "action") this.beginAction();
    else this.nextTurn();
  }

  // 行動階段：每個人都有倒數，看不出誰有牌（決定 #7）
  beginAction() {
    if (this.phase !== "turn") return;
    this.step = "action";
    this.fnNote = null;
    const me = E.player(this.s, this.turnPid);
    const canUse = this.isActive(this.turnPid) && (this.usable(me) || this.canTrade(me));
    const ms = canUse ? ACTION_MS : ACTION_MIN_MS + Math.floor(Math.random() * (ACTION_MAX_MS - ACTION_MIN_MS + 1));
    this.schedule(ms, () => this.nextTurn());
    this.room.requestSync();
  }

  // 手上的牌現在能不能用
  usable(me) {
    if (!me || me.done || !me.hand) return false;
    const s = this.s;
    if (ATTACKS.includes(me.hand)) return this.attackUsable(me);
    if (D.isDefenseCard(me.hand)) return s.deck.numbersLeft() > 0; // M3-6：防禦牌可以用掉換三選一
    switch (me.hand) {
      case "wild":
        return me.board.some((c) => !c.stamped);
      case "callNum":
        return s.called.size < 75;
      case "prophecy":
        return s.deck.size > 0;
      case "double":
        return s.deck.numbersLeft() > 0;
      default:
        return false;
    }
  }

  // 12-06 規則 B：行動階段把手牌丟掉，換一次三選一（防禦牌的「使用」也是這個）
  canTrade(me) {
    return !!me && !me.done && !!me.hand && this.s.deck.numbersLeft() > 0;
  }
  trade(pid) {
    if (this.phase !== "turn" || this.step !== "action" || pid !== this.turnPid) return;
    const me = E.player(this.s, pid);
    if (!this.canTrade(me)) return;
    const kind = me.hand;
    this.consume(me);
    this.used = { kind, by: pid, trade: true }; // 大螢幕公開丟了哪張（跟防禦牌一樣）
    this.fnNote = { trade: true };
    this.gapThen("used", () => this.startPick3("next"));
  }

  use(pid, data) {
    if (this.phase !== "turn" || this.step !== "action" || pid !== this.turnPid) return;
    const me = E.player(this.s, pid);
    if (!this.usable(me)) return;
    const kind = me.hand;
    const d = data || {};
    if (kind === "wild") {
      if (!E.placeWild(this.s, pid, Number(d.cell))) return;
      this.consume(me);
      this.used = { kind, by: pid };
      this.step = "used";
      this.schedule(USED_MS, () => this.nextTurn());
      this.room.requestSync();
    } else if (kind === "callNum") {
      const n = Number(d.n);
      if (!Number.isInteger(n) || n < 1 || n > 75 || this.s.called.has(n)) return;
      this.consume(me);
      this.used = { kind, by: pid, n };
      this.reveal([{ n, source: "callNum" }], "next");
    } else if (kind === "prophecy") {
      this.consume(me);
      this.used = { kind, by: pid };
      this.prophecy = {
        pid,
        cards: this.s.deck.peekTop(3).map((c) => (c.type === "num" ? { n: c.n } : { fn: D.cardInfo(c.kind) })),
      };
      this.step = "used";
      this.schedule(PROPHECY_MS, () => this.nextTurn());
      this.room.requestSync();
    } else if (kind === "double") {
      this.consume(me);
      this.used = { kind, by: pid };
      this.gapThen("used", () => this.drawCard("next")); // 連抽：先停一下讓大家看到，再抽一張，抽完換人（不會再有行動階段）
    } else if (ATTACKS.includes(kind)) {
      this.startAttack(me, String(d.target || ""));
    } else if (D.isDefenseCard(kind)) {
      this.trade(pid); // M3-6：防禦牌用掉換一次三選一；大螢幕公開，大家會知道他手上沒牌了
    }
  }

  numMark(me, n) {
    if (!me.board.some((c) => c.n === n)) return "off";
    const called = new Set(this.s.called).add(n);
    if (B.effectiveLines(me.board, called) >= this.s.targetLines) return "line";
    if (B.isListening(me.board, called, this.s.targetLines) && !B.isListening(me.board, this.s.called, this.s.targetLines)) return "listen";
    return "on";
  }

  consume(me) {
    this.s.deck.discard.push({ type: "fn", kind: me.hand }); // 決定 #10：進棄牌堆
    me.hand = null;
  }

  // 輪到的人中途被移出、或主持人跳過：把還沒選完的牌收好，不讓牌憑空消失
  abandonPending() {
    const p = this.pending;
    if (!p) return;
    this.pending = null;
    const deck = this.s.deck;
    if (p.type === "pick3" || p.type === "tycoon") deck.returnCards(p.nums.map((n) => ({ type: "num", n })));
    else if (p.card) deck.discard.push({ type: "fn", kind: p.card });
  }

  stamp(pid, idx) {
    if (this.phase !== "turn") return;
    const me = E.player(this.s, pid);
    if (!me || me.done) return;
    if ((this.locks.get(pid) || 0) > Date.now()) return;
    const i = Number(idx);
    const cell = me.board[i];
    if (!cell || cell.stamped) return;
    if (!E.stampCell(this.s, pid, i)) this.locks.set(pid, Date.now() + STAMP_LOCK_MS); // 按錯：鎖 3 秒
    this.room.requestSync();
  }

  // 先按先贏（決定 #4）：伺服器收到的順序就是誰快
  bingo(pid) {
    if (this.phase !== "turn") return;
    const me = E.player(this.s, pid);
    if (!me || me.done) return;
    if (B.stampedLines(me.board) < this.targetLines) return;
    me.done = true;
    const rank = this.winners.length + 1;
    me.rank = rank;
    const score = rankScore(rank); // 顯示用；真的加分在 finish()
    this.winners.push({ id: pid, rank, score });
    if (!this.winner) this.winner = { id: pid, line: B.LINES.find((line) => line.every((i) => me.board[i].stamped)) || [] };
    // 沒開「玩到最後」，或最後一個人也連線了 → 結束
    if (!this.toEnd || this.order.every((id) => E.player(this.s, id).done)) return this.finish();
    // 玩到最後：繼續輪抽，但手牌作廢、不能再用功能牌（規格）
    this.lastWin = { id: pid, rank, score };
    if (me.hand) this.consume(me);
    if (this.turnPid === pid && this.step === "action") this.nextTurn(); // 行動階段沒牌可用了，直接換人
    else this.room.requestSync();
  }

  // 有人離開輪流（被移出）：順序、手牌、正在進行的事收好
  leaveOrder(pid) {
    const i = this.order.indexOf(pid);
    if (i < 0) return;
    const wasTurn = this.turnPid === pid;
    this.order.splice(i, 1);
    if (i <= this.turnIndex) this.turnIndex--;
    this.ready.delete(pid);
    if (!wasTurn) this.attackPlayerRemoved(pid); // 被攻擊者中途離開：攻擊作廢
    const p = E.player(this.s, pid);
    if (p) {
      p.done = true;
      if (!p.rank) p.left = true; // 中途離開／被移出：不排名、不給分（S9）
      if (p.hand) this.consume(p); // 手牌進棄牌堆
    }
    if (this.phase === "deal") this.checkAllReady();
    else if (this.phase === "turn" && wasTurn && this.paused) {
      // 暫停中：繼續後直接換下一位
      this.abandonPending();
      this.timerFn = () => this.nextTurn();
      this.pausedRemaining = 0;
    } else if (this.phase === "turn" && wasTurn && ["draw", "choose", "action"].includes(this.step)) this.nextTurn();
    if (this.phase === "turn" && !this.order.length) this.finish();
    // 玩到最後：剩下的人都連線了 → 結束
    else if (this.phase === "turn" && this.toEnd && this.winners.length && this.order.every((id) => E.player(this.s, id).done)) this.finish();
  }

  // 結束名次（S2／S7）：[{ id, rank, score, award, total, missing }]
  computeStandings() {
    const out = this.winners.map((w) => ({ id: w.id, rank: w.rank, missing: 0 }));
    const rest = this.s.players
      .filter((p) => !p.rank && !p.left)
      .map((p) => ({ id: p.id, missing: B.missingToWin(p.board, this.targetLines), stamps: B.stampedCount(p.board) }))
      .sort((a, b) => a.missing - b.missing || b.stamps - a.stamps);
    rest.forEach((r, i) => {
      const prev = rest[i - 1];
      r.rank = prev && prev.missing === r.missing && prev.stamps === r.stamps ? prev.rank : out.length + i + 1;
    });
    for (const r of rest) out.push({ id: r.id, rank: r.rank, missing: r.missing });
    const aw = E.awards(this.s);
    for (const o of out) {
      o.score = rankScore(o.rank);
      o.award = aw.filter((a) => a.id === o.id && !E.player(this.s, a.id).left).length * AWARD_SCORE;
      o.total = o.score + o.award;
    }
    return out;
  }

  // noScore：主持人強制結束不給分（S8，避免中途按結束刷分）
  finish({ noScore = false } = {}) {
    if (this.phase === "final") return;
    this.standings = noScore ? [] : this.computeStandings();
    for (const o of this.standings) if (o.total) this.room.addScore(o.id, o.total);
    this.clearTimer();
    this.timerFn = null;
    this.abandonPending();
    this.attack = null; // 攻擊進行中有人賓果：直接結束，攻擊作廢
    this.phase = "final";
    this.step = null;
    this.room.requestSync();
  }

  // ---- 輸入 ----
  onPlayerAction(pid, type, data) {
    if (!this.isPlayer(pid)) return; // 觀眾沒有盤面
    const d = data && typeof data === "object" ? data : {};
    if (this.phase === "deal") {
      const me = E.player(this.s, pid);
      if (type === "swap") {
        if (this.ready.has(pid)) return; // 確認後鎖住，要先取消確認
        if (B.swapCells(me.board, Number(d.a), Number(d.b))) this.room.requestSync();
      } else if (type === "shuffle") {
        if (this.ready.has(pid)) return;
        B.shuffleBoard(me.board, Math.random);
        this.room.requestSync();
      } else if (type === "ready") {
        if (d.on) this.ready.add(pid);
        else this.ready.delete(pid);
        this.checkAllReady();
        this.room.requestSync();
      }
      return;
    }
    if (this.paused) return;
    if (type === "draw") this.draw(pid);
    else if (type === "choose") this.choose(pid, d);
    else if (type === "use") this.use(pid, d);
    else if (type === "trade") this.trade(pid);
    else if (type === "endAction") {
      if (this.phase === "turn" && this.step === "action" && pid === this.turnPid) this.nextTurn();
    } else if (type === "defend") this.defend(pid, d);
    else if (type === "pickCells") this.pickCells(pid, d);
    else if (type === "place") this.placeStolen(pid, d);
    else if (type === "stamp") this.stamp(pid, d.i);
    else if (type === "bingo") this.bingo(pid);
  }

  onHostAction(type) {
    if (type === "pause") this.pause();
    else if (type === "resume") this.resume();
    else if (type === "next") {
      // 主持人「下一步」：直接做計時器到了會做的事（排盤 → 開始、等抽牌 → 棄權、選擇中 → 用預設值…）
      if (this.paused) return;
      if (this.phase === "deal") this.beginTurns();
      else if (this.phase === "turn") this.fireNow();
    } else if (type === "finish") this.finish({ noScore: true });
  }

  onPresenceChange() {
    this.checkAllReady();
    // 輪到的人剛斷線：縮短等待（抽牌、選擇、行動）
    if (this.phase === "turn" && !this.paused && ["draw", "choose", "action"].includes(this.step) && !this.isActive(this.turnPid)) {
      const left = this.timerDue ? this.timerDue - Date.now() : 0;
      if (left > OFFLINE_FORFEIT_MS && this.timerFn) this.schedule(OFFLINE_FORFEIT_MS, this.timerFn);
    }
    // 攻擊中要等的人（回應、挑格、放章）剛斷線：一樣縮短（M3-1）
    const actor = this.phase === "turn" && !this.paused && this.step === "attack" ? this.attackActor() : null;
    if (actor && !this.isActive(actor)) {
      const left = this.timerDue ? this.timerDue - Date.now() : 0;
      if (left > OFFLINE_FORFEIT_MS && this.timerFn) this.schedule(OFFLINE_FORFEIT_MS, this.timerFn);
    }
  }

  onPlayerRemoved(pid) {
    const i = this.order.indexOf(pid);
    if (i < 0) return;
    const wasTurn = this.turnPid === pid;
    if (wasTurn && this.phase === "turn" && !this.paused) {
      // 被移出的人正在輪：不論進行到哪都直接換人（跟以前一樣）
      this.leaveOrder(pid);
      if (this.phase === "turn" && this.turnPid === pid) this.nextTurn();
      return;
    }
    this.leaveOrder(pid);
  }

  // 互動表情：觀眾、最終畫面可以按（rooms.js 會問）
  allowReact(pid) {
    return this.phase === "final" || !this.isPlayer(pid);
  }

  dispose() {
    this.clearTimer();
    this.timerFn = null;
  }

  // ---- 畫面資料 ----
  timing(hide) {
    return {
      paused: this.paused,
      timerDue: this.paused || hide ? null : this.timerDue,
      pausedRemaining: this.paused && !hide ? this.pausedRemaining : null,
    };
  }
  who(pid) {
    const p = this.room.getPlayer(pid);
    return p ? { id: p.id, name: p.name, avatar: p.avatar } : { id: pid, name: "（已離開）", avatar: "👻", left: true };
  }
  common() {
    return {
      id: "bingo",
      name: BingoGame.meta.name,
      phase: this.phase,
      ...this.timing(false),
      step: this.step,
      round: this.round,
      current: this.turnPid ? this.who(this.turnPid) : null,
      lastCall: this.lastCall ? { n: this.lastCall.n, src: this.lastCall.src, ...this.who(this.lastCall.by) } : null,
      lastCalls: this.lastCalls,
      fnNote: this.step === "choose" ? this.fnNote : null,
      attack: this.attackPublic(),
      used: this.used ? { ...D.cardInfo(this.used.kind), n: this.used.n ?? null, trade: !!this.used.trade, by: this.who(this.used.by) } : null,
      // 全場事件：輪盤停在哪一格大家同時知道（3 秒後就公開，不算秘密）；done＝已經套用
      event: this.step === "event" && this.event ? { key: this.event.key, done: this.event.done, by: this.who(this.event.by) } : null,
      events: E.EVENTS,
      targetLines: this.targetLines,
      toEnd: this.toEnd,
      hint: this.hint,
      listening: this.phase === "turn" ? E.listeningCount(this.s) : 0,
      winner: this.winner ? this.who(this.winner.id) : null,
      winners: this.winners.map((w) => ({ ...this.who(w.id), rank: w.rank, score: w.score })),
      lastWin: this.lastWin ? { ...this.who(this.lastWin.id), rank: this.lastWin.rank, score: this.lastWin.score } : null,
      // 結束名次與這局得分（結束才有）
      standings: this.phase === "final" ? (this.standings || []).map((o) => ({ ...this.who(o.id), rank: o.rank, score: o.score, award: o.award, total: o.total, missing: o.missing })) : null,
      awardScore: AWARD_SCORE,
      dealMs: DEAL_MS,
      drawMs: DRAW_MS,
      respondMs: this.respondMs,
    };
  }

  screenView() {
    const players = this.s.players.map((p) => ({ ...this.who(p.id), ready: this.ready.has(p.id), active: this.isActive(p.id) }));
    const act = this.activeParticipants();
    const w = this.winner && E.player(this.s, this.winner.id);
    return {
      ...this.common(),
      // 行動階段不給大螢幕倒數：有牌 15 秒、沒牌 3–5 秒，一看倒數就知道誰有牌
      ...this.timing(this.step === "action"),
      players,
      order: this.order,
      notReady: act.filter((id) => !this.ready.has(id)).length,
      dealWarnMs: DEAL_WARN_MS,
      calls: this.s.calls.map((c) => ({ n: c.n, by: c.by })), // 已叫號碼紀錄（含誰抽的）
      deckLeft: this.s.deck.numbersLeft(),
      // 遊戲結束才公開贏家的盤面
      // 賽後頒獎（結束才有）：[{ key, n, id, name, avatar }]
      awards: this.phase === "final" ? E.awards(this.s).map((a) => ({ key: a.key, n: a.n, ...this.who(a.id) })) : null,
      winnerBoard: w ? { cells: w.board.map((c) => ({ n: c.n, s: c.stamped, w: !!c.wild })), line: this.winner.line } : null,
      reactOK: true, // 觀眾的表情可以飄（伺服器已把關誰能送）
    };
  }

  playerView(pid) {
    const me = E.player(this.s, pid);
    if (!me) return { ...this.common(), spectator: true };
    const lockUntil = this.locks.get(pid) || 0;
    const myTurn = this.turnPid === pid;
    const p = myTurn ? this.pending : null;
    return {
      ...this.common(),
      ...this.timing(this.step === "action" && !myTurn), // 別人的行動階段倒數也不給（看得出有沒有牌）
      spectator: false,
      board: me.board.map((c) => ({ n: c.n, s: c.stamped, w: !!c.wild })),
      called: [...this.s.called], // 公開資訊；手機用來先判斷按對按錯
      ready: this.ready.has(pid),
      readyCount: this.ready.size,
      total: this.s.players.length,
      myTurn,
      hand: me.hand ? D.cardInfo(me.hand) : null,
      canUse: this.phase === "turn" && this.step === "action" && myTurn && this.usable(me),
      canTrade: this.phase === "turn" && this.step === "action" && myTurn && this.canTrade(me),
      // 攻擊牌可以選的對象（不能偷的人 ok:false 顯示灰色）
      targets:
        this.phase === "turn" && this.step === "action" && myTurn && ATTACKS.includes(me.hand)
          ? this.attackTargets(pid, me.hand).map((t) => ({ ...this.who(t.id), ok: t.ok, self: !!t.self }))
          : null,
      attackMe: this.attackPrivate(pid),
      pending: p
        ? {
            type: p.type,
            card: p.card ? D.cardInfo(p.card) : null,
            old: p.old ? D.cardInfo(p.old) : null,
            nums: p.nums || null,
            // 三選一／大富豪：每個號碼對自己盤面的影響（line＝叫了就連線、listen＝叫了就聽牌、on＝盤上有、off＝沒有）
            marks: p.nums ? p.nums.map((n) => this.numMark(me, n)) : null,
            k: p.k || 1,
          }
        : null,
      prophecy: this.prophecy && this.prophecy.pid === pid ? this.prophecy.cards : null,
      lockUntil: lockUntil > Date.now() ? lockUntil : 0,
      // 提示模式：自己盤上「叫到了還沒蓋」的格子叫號時間（伺服器時間；手機算 10 秒後發光）
      hintAt: this.hint && !me.done ? me.board.map((c) => (!c.stamped && c.n !== null && this.callAt.get(c.n)) || 0) : null,
      hintMs: HINT_MS,
      canBingo: this.phase === "turn" && !me.done && B.stampedLines(me.board) >= this.targetLines,
      listeningMe: this.phase === "turn" && B.isListening(me.board, this.s.called, this.targetLines),
      won: me.rank > 0,
      myRank: me.rank,
      myAwards: this.phase === "final" ? E.awards(this.s).filter((a) => a.id === pid).map((a) => a.key) : null,
      winScore: (this.winners.find((w) => w.id === pid) || {}).score ?? rankScore(1),
      mine: this.phase === "final" ? (this.standings || []).find((o) => o.id === pid) || null : null, // 自己的名次與得分
    };
  }
}

BingoGame.meta = {
  id: "bingo",
  name: "功能牌賓果",
  icon: "🎱",
  description: "輪流抽牌叫號、自己蓋章，手上的功能牌能改變局勢；最先連線按「賓果！」的人贏",
  tag: "🎲 運氣類",
  minPlayers: 2,
  maxPlayers: 20,
  minutes: 6,
  level: 2,
  color: ["#4b8eff", "#8b3dff"],
  // 設定選單（M4-3）：大螢幕顯示用 i18n game.bingo.opt.<key>.<value>；伺服器在 constructor 再檢查一次
  options: [
    { key: "lines", label: "獲勝條件", choices: [{ value: 1, label: "1 條線" }, { value: 2, label: "2 條線" }], default: 1 },
    { key: "toEnd", label: "玩到最後", choices: [{ value: 0, label: "關" }, { value: 1, label: "開" }], default: 0 },
    { key: "respond", label: "被攻擊回應", choices: [{ value: 5, label: "5 秒" }, { value: 3, label: "3 秒" }], default: 5 },
    { key: "hint", label: "提示模式", choices: [{ value: 1, label: "開" }, { value: 0, label: "關" }], default: 1 },
  ],
};

Object.assign(BingoGame.prototype, attackMethods);

module.exports = BingoGame;
