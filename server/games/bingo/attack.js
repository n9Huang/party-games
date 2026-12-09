// 功能牌賓果 M3：攻擊與防禦（偷取、重置、透視 ← 抵擋、反制）。
// 掛到 BingoGame.prototype 上用（index.js 最後 Object.assign），this 就是遊戲本體；
// index.js 只管「輪到誰、計時」，這個檔只管「攻擊這件事」。
//
// 流程（this.step = "attack"，細節在 this.attack.step）：
//   respond 被攻擊者 5 秒（設定可改 3 秒）回應（不論有沒有防禦牌都跑完，不能提早結束 → 看不出誰有牌；斷線／暫離縮成 1.5 秒）
//     ├ 抵擋 → result（blocked）
//     ├ 反制 → 偷取：防守方挑攻擊者 2 格 pick（10 秒）→ 放 2 個章 place（10 秒）→ result
//     │        重置：改打亂攻擊者 → result；透視：防守方看攻擊者盤面 peek（5 秒）→ result
//     └ 不擋 → 偷取：攻擊者挑 1 格 pick（15 秒）→ 放 1 個章 place（10 秒）→ result
//              重置：打亂被攻擊者 → result；透視：攻擊者看 peek（5 秒）→ result
//   重置選自己：不跑回應，直接打亂 → result
// 每一步逾時（或主持人「下一步」）都有預設：不擋、隨機挑格、隨機放章。
// 秘密資訊：挑格資料只送「已叫到／外卡格」的號碼，其他格不送號碼；透視盤面只送給看的人；
// 大螢幕結果只有「章」不顯示數字，偷來的章不說蓋在哪。
const B = require("./board");
const D = require("./deck");
const E = require("./cards");

const RESPOND_MS = 5000; // 回應時間預設（規格）；M4 設定選單可改 3 秒（this.respondMs）
const OFFLINE_RESPOND_MS = 1500; // 被攻擊者斷線／暫離（M3-1）
const PICK_MS = 15000; // 攻擊者挑要偷的格子（規格，逾時隨機）
const COUNTER_PICK_MS = 10000; // 反制：防守方挑攻擊者兩格（規格，沒挑完的隨機）
const PLACE_MS = 17000; // 偷來的章選格子（M3-2、M3-7，逾時隨機）（12-10 10 → 17 秒）
const PEEK_MS = 5000; // 透視看 5 秒（規格）
const RESULT_MS = 3000; // 大螢幕結果演出
const OFFLINE_STEP_MS = 1500; // 挑格／放章的人斷線：不等完整時間

const ATTACKS = ["steal", "reset", "peek"];

const pickRandom = (arr) => arr[Math.floor(Math.random() * arr.length)];

const attackMethods = {
  // ---- 能不能出這張攻擊牌、可以選誰 ----
  attackTargets(pid, kind) {
    const others = this.s.players.filter((p) => p.id !== pid && !p.done);
    const list = others.map((p) => ({ id: p.id, ok: kind === "steal" ? E.canSteal(this.s, p.id) : true }));
    if (kind === "reset") list.unshift({ id: pid, ok: true, self: true }); // 重置可以選自己（規格）
    return list;
  },
  attackUsable(me) {
    return this.attackTargets(me.id, me.hand).some((t) => t.ok);
  },

  // ---- 出牌 ----
  startAttack(me, target) {
    const kind = me.hand;
    const t = this.attackTargets(me.id, kind).find((x) => x.id === target);
    if (!t || !t.ok) return false;
    this.consume(me);
    const victim = E.player(this.s, target);
    if (target !== me.id) E.bump(this.s, victim, "attacked");
    this.attack = { kind, by: me.id, target, step: "respond", choice: null, defense: null, result: null, picks: [], placeLeft: 0, cells: [], self: target === me.id };
    this.step = "attack";
    if (this.attack.self) {
      E.resetBoard(this.s, me.id);
      return this.attackResult("hit");
    }
    this.schedule(this.isActive(target) ? this.respondMs : OFFLINE_RESPOND_MS, () => this.resolveDefense());
    this.room.requestSync();
    return true;
  },

  // 被攻擊者選擇（只記下來，時間到才結算 → 不能提早結束，M3-3）
  defend(pid, data) {
    const a = this.attack;
    if (!a || this.step !== "attack" || a.step !== "respond" || pid !== a.target || a.choice) return;
    const card = data && data.card;
    const me = E.player(this.s, pid);
    if (card === "none") a.choice = "none";
    else if (D.isDefenseCard(card) && me.hand === card) a.choice = card;
    else return;
    this.room.requestSync();
  },

  resolveDefense() {
    const a = this.attack;
    if (!a || a.step !== "respond") return;
    const victim = E.player(this.s, a.target);
    const choice = a.choice && a.choice !== "none" && victim.hand === a.choice ? a.choice : null;
    if (choice) {
      this.consume(victim);
      E.bump(this.s, victim, "defended");
      a.defense = choice;
    }
    if (choice === "block") return this.attackResult("blocked");
    if (choice === "counter") {
      // 攻擊反彈：角色對調（防守方變成動手的人）
      if (a.kind === "reset") {
        E.resetBoard(this.s, a.by);
        return this.attackResult("countered");
      }
      if (a.kind === "peek") return this.beginPeek(a.target, a.by, "countered");
      const k = Math.min(2, B.stealableCells(E.player(this.s, a.by).board, this.s.called).length);
      if (!k || !E.canSteal(this.s, a.by)) return this.attackResult("countered");
      return this.beginPick(a.target, a.by, k, COUNTER_PICK_MS, "countered");
    }
    // 不擋
    if (a.kind === "reset") {
      E.resetBoard(this.s, a.target);
      return this.attackResult("hit");
    }
    if (a.kind === "peek") return this.beginPeek(a.by, a.target, "hit");
    if (!E.canSteal(this.s, a.target)) return this.attackResult("miss"); // 回應期間格子被偷光了
    return this.beginPick(a.by, a.target, 1, PICK_MS, "hit");
  },

  // ---- 偷取：挑格 → 放章 ----
  beginPick(actor, victim, k, ms, outcome) {
    const a = this.attack;
    Object.assign(a, { step: "pick", actor, victim, k, outcome, picks: [], cells: [] });
    this.schedule(this.actorWait(actor, ms), () => this.pickCells(actor, null));
    this.room.requestSync();
  },
  // data = null：逾時，沒挑的系統隨機
  pickCells(pid, data) {
    const a = this.attack;
    if (!a || this.step !== "attack" || a.step !== "pick" || pid !== a.actor) return;
    const vb = E.player(this.s, a.victim).board;
    let want = [];
    if (data) {
      want = Array.isArray(data.cells) ? [...new Set(data.cells.map(Number))] : [];
      const ok = B.stealableCells(vb, this.s.called);
      if (want.length !== a.k || !want.every((i) => ok.includes(i))) return;
    }
    const got = [];
    for (let j = 0; j < a.k; j++) {
      const ok = B.stealableCells(vb, this.s.called).filter((i) => !got.includes(i));
      if (!ok.length) break;
      const idx = want[j] !== undefined && ok.includes(want[j]) ? want[j] : pickRandom(ok);
      if (E.stealCell(this.s, a.victim, idx) == null) break;
      got.push(idx);
    }
    a.cells = got;
    if (!got.length) return this.attackResult("miss");
    E.bump(this.s, E.player(this.s, a.actor), "steals", got.length);
    return this.beginPlace(got.length);
  },
  beginPlace(n) {
    const a = this.attack;
    const me = E.player(this.s, a.actor);
    a.placeLeft = Math.min(n, B.unstampedCells(me.board).length);
    if (!a.placeLeft) return this.attackResult(a.outcome); // 盤面都蓋滿了（幾乎不會發生）
    a.step = "place";
    this.schedule(this.actorWait(a.actor, PLACE_MS), () => this.placeStolen(a.actor, null));
    this.room.requestSync();
  },
  // 放偷來的章；data = null：逾時，剩下的隨機放
  placeStolen(pid, data) {
    const a = this.attack;
    if (!a || this.step !== "attack" || a.step !== "place" || pid !== a.actor) return;
    const me = E.player(this.s, pid);
    if (data) {
      if (!E.placeWild(this.s, pid, Number(data.cell))) return;
      a.placeLeft--;
      if (a.placeLeft > 0) return this.room.requestSync(); // 還有章要放（反制 2 個）
    } else {
      while (a.placeLeft > 0) {
        const free = B.unstampedCells(me.board);
        if (!free.length) break;
        E.placeWild(this.s, pid, pickRandom(free));
        a.placeLeft--;
      }
    }
    a.placeLeft = 0;
    return this.attackResult(a.outcome);
  },

  // ---- 透視 ----
  beginPeek(viewer, owner, outcome) {
    Object.assign(this.attack, { step: "peek", actor: viewer, victim: owner, outcome });
    this.schedule(PEEK_MS, () => this.attackResult(outcome));
    this.room.requestSync();
  },

  // ---- 結果演出 → 換人 ----
  attackResult(result) {
    const a = this.attack;
    if (!a) return;
    a.step = "result";
    a.result = result;
    this.schedule(RESULT_MS, () => this.nextTurn());
    this.room.requestSync();
  },

  // 挑格／放章的人斷線：不等完整時間
  actorWait(pid, ms) {
    return this.isActive(pid) ? ms : Math.min(ms, OFFLINE_STEP_MS);
  },
  // 攻擊進行中，現在要等誰
  attackActor() {
    const a = this.attack;
    if (!a) return null;
    if (a.step === "respond") return a.target;
    if (a.step === "pick" || a.step === "place") return a.actor;
    return null;
  },

  // 被攻擊者／反制方中途離開：攻擊作廢（牌已用掉），直接演出結果換人
  attackPlayerRemoved(pid) {
    const a = this.attack;
    if (!a || a.step === "result" || this.step !== "attack") return;
    if (pid === a.target || pid === a.actor || pid === a.victim) {
      if (this.paused) {
        a.step = "result";
        a.result = "gone";
        this.timerFn = () => this.nextTurn();
        this.pausedRemaining = RESULT_MS;
      } else this.attackResult("gone");
    }
  },

  // ---- 畫面資料 ----
  // 公開（大螢幕＋所有手機）：誰攻擊誰、用什麼牌、進行到哪；結果出來才公開用了哪張防禦牌
  attackPublic() {
    const a = this.attack;
    if (!a || this.step !== "attack") return null;
    const out = {
      card: D.cardInfo(a.kind),
      by: this.who(a.by),
      target: this.who(a.target),
      self: a.self,
      step: a.step,
      actor: a.actor ? this.who(a.actor) : null,
      victim: a.victim ? this.who(a.victim) : null,
      outcome: a.outcome || null, // pick／place／peek 時：hit＝照原本方向、countered＝反彈
      result: a.result,
      defense: a.result ? (a.defense ? D.cardInfo(a.defense) : null) : null,
      gotStamps: a.step === "result" && a.kind === "steal" ? a.cells.length : 0,
    };
    // 結果：被偷／被打亂的人的盤面，只有章、沒有數字（規格）；被偷的格子標出來
    if (a.step === "result" && (a.result === "hit" || a.result === "countered") && a.kind !== "peek") {
      const hurt = a.kind === "steal" ? a.victim : a.result === "countered" ? a.by : a.target;
      const p = E.player(this.s, hurt);
      if (p) out.board = { who: this.who(hurt), stamps: p.board.map((c) => (c.n === null ? "f" : c.wild ? "w" : c.stamped ? "s" : "")), cells: a.kind === "steal" ? a.cells : [] };
    }
    return out;
  },
  // 只給這支手機的：回應按鈕、挑格盤面、放章、透視盤面
  attackPrivate(pid) {
    const a = this.attack;
    if (!a || this.step !== "attack") return null;
    const me = E.player(this.s, pid);
    if (a.step === "respond" && pid === a.target) {
      return { role: "respond", hand: me.hand ? D.cardInfo(me.hand) : null, canDefend: D.isDefenseCard(me.hand), choice: a.choice };
    }
    if (a.step === "pick" && pid === a.actor) {
      const vb = E.player(this.s, a.victim).board;
      const ok = new Set(B.stealableCells(vb, this.s.called));
      // 沒叫到的格子不送號碼（不是只在畫面藏起來）
      const cells = vb.map((c, i) => ({ n: ok.has(i) || c.n === null ? c.n : null, s: c.stamped, w: !!c.wild, ok: ok.has(i), free: c.n === null }));
      return { role: "pick", k: a.k, cells };
    }
    if (a.step === "place" && pid === a.actor) return { role: "place", left: a.placeLeft };
    if (a.step === "peek" && pid === a.actor) {
      const vb = E.player(this.s, a.victim).board;
      return { role: "peek", cells: vb.map((c) => ({ n: c.n, s: c.stamped, w: !!c.wild, free: c.n === null })) };
    }
    return null;
  },
};

module.exports = { attackMethods, ATTACKS, RESPOND_MS, PICK_MS, COUNTER_PICK_MS, PLACE_MS, PEEK_MS, RESULT_MS, OFFLINE_RESPOND_MS };
