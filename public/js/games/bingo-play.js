// 功能牌賓果：手機畫面（M2：手牌、保留／捨棄、手牌衝突、三選一、大富豪、行動階段）。
// 由 play.js 在遊戲開始時才載入，登記到 PG.games["bingo:play"]。
// 手機只放自己的東西：自己的盤面、手牌、輪到自己時的選擇；號碼與手牌只有自己看得到。
(function () {
  const { esc, fx, t, tOr } = PG;
  // 功能牌名稱／說明：有翻譯用翻譯，沒有用伺服器的繁中
  const cName = (c) => tOr(`bingo.card.${c.kind}.name`, c.name);
  const cDesc = (c) => tOr(`bingo.card.${c.kind}.desc`, c.desc);
  const pName = (p) => (p.left ? t("common.leftPlayer") : p.name);
  const STAMP_LOCK_MS = 3000;
  // 牌面：有圖用圖、沒圖或載入失敗用 emoji（M4-1）
  // 點牌圖可以放大看（記住每種牌的名稱、說明）
  const seen = {};
  // named：牌名疊在牌圖下方的空格（圖夠大的地方才用；小卡、圖示不用）
  const art = (c, named = false) => {
    if (!c.img) return c.icon;
    seen[c.kind] = c;
    return `<span class="bg-art${named ? " named" : ""}" data-zoom="${esc(c.kind)}"><img src="${esc(c.img)}" alt="" onerror="this.parentNode.classList.add('noimg')">${named ? `<em class="bg-art-nm">${esc(cName(c))}</em>` : ""}<i>${c.icon}</i></span>`;
  };
  function openZoom(kind) {
    const c = seen[kind];
    if (!c) return;
    closeZoom();
    const z = document.createElement("div");
    z.className = "bg-zoom pt-safe pb-safe";
    z.id = "bgZoom";
    z.innerHTML = `<span class="bg-art named"><img src="${esc(c.img)}" alt=""><em class="bg-art-nm">${esc(cName(c))}</em></span><p>${esc(cDesc(c))}</p><small>${t("bingo.zoomClose")}</small>`;
    // 點任何地方關閉；攔住點擊，不讓底下的盤面、按鈕收到
    z.addEventListener("click", (e) => { e.stopPropagation(); closeZoom(); });
    document.body.appendChild(z);
  }
  function closeZoom() {
    const z = document.getElementById("bgZoom");
    if (z) z.remove();
  }
  // 全場事件名稱、說明（key 寫死，i18n 檢查才抓得到）
  const EV = {
    swapHands: () => ({ ic: "🔄", name: t("bingo.ev.swapHands.name"), desc: t("bingo.ev.swapHands.desc") }),
    shuffleAll: () => ({ ic: "🌀", name: t("bingo.ev.shuffleAll.name"), desc: t("bingo.ev.shuffleAll.desc") }),
    doubleCall: () => ({ ic: "⏩", name: t("bingo.ev.doubleCall.name"), desc: t("bingo.ev.doubleCall.desc") }),
    dealAll: () => ({ ic: "🎁", name: t("bingo.ev.dealAll.name"), desc: t("bingo.ev.dealAll.desc") }),
    wildRain: () => ({ ic: "⭐", name: t("bingo.ev.wildRain.name"), desc: t("bingo.ev.wildRain.desc") }),
    bomb: () => ({ ic: "💣", name: t("bingo.ev.bomb.name"), desc: t("bingo.ev.bomb.desc") }),
  };
  const evInfo = (k) => (EV[k] ? EV[k]() : { ic: "🎡", name: k, desc: "" });
  const MEDAL = ["🥇", "🥈", "🥉"];
  // 賽後頒獎：自己得的獎（key 寫死，i18n 檢查才抓得到）
  const AW = {
    thief: () => "🦹 " + t("bingo.aw.thief"),
    target: () => "🎯 " + t("bingo.aw.target"),
    wall: () => "🧱 " + t("bingo.aw.wall"),
    lucky: () => "🍀 " + t("bingo.aw.lucky"),
    unlucky: () => "😭 " + t("bingo.aw.unlucky"),
  };

  let sel = null; // 排盤：點了第一格（等第二格互換）
  let localLock = 0; // 按錯：本機先鎖（伺服器也會鎖）
  let lockTimer = null;
  let statusKey = null;
  let sheetKey = null;
  let sheetKind = ""; // 目前面板的種類（換種類就重新展開）
  let sheetMin = false; // 底部面板收起來（看盤面對照號碼位置）
  let handKey = null;
  let bingoSent = false;
  let lastRound = 0;
  let board = []; // 目前顯示的盤面（伺服器狀態＋還沒確認的本機操作）
  let pendingStamp = new Set(); // 已送出、等伺服器確認的蓋章
  let mode = null; // 行動階段用牌：wild 選格子／callNum 選號碼／target 選攻擊對象；攻擊中 place 放偷來的章
  let tyPicks = new Set(); // 大富豪：選了哪些號碼
  let atkPicks = new Set(); // 反制挑兩格：選了哪幾格
  let sent = false; // 選擇已送出（防連點）
  let lastPhase = null;

  // ---- 盤面動畫：跟上一次畫的盤面比 ----
  // 換位（打亂／重置）：每格從舊位置滑到新位置（FLIP，用格子的「位置編號」算，整頁重畫也算得出來）
  // 新號碼（被偷換上的）：翻牌出現；伺服器蓋上的章：章彈出；新完成的線：5 格依序亮一下
  const LINES = (() => {
    const L = [];
    for (let r = 0; r < 5; r++) L.push([0, 1, 2, 3, 4].map((c) => r * 5 + c));
    for (let c = 0; c < 5; c++) L.push([0, 1, 2, 3, 4].map((r) => r * 5 + c));
    L.push([0, 6, 12, 18, 24], [4, 8, 12, 16, 20]);
    return L;
  })();
  const anim = {
    idx: null, // 號碼 → 位置
    stamped: null, // 蓋了章的號碼
    lines: null, // 完成的線（用 5 個號碼當 key，打亂後同一條線不會重播）
    reset() {
      this.idx = this.stamped = this.lines = null;
    },
    read(el) {
      const cells = [...el.querySelectorAll("[data-cell]")];
      const idx = new Map(cells.map((c, i) => [c.dataset.k, i]));
      const st = new Set(cells.filter((c) => c.classList.contains("stamped")).map((c) => c.dataset.k));
      const lines = new Set(LINES.filter((l) => l.every((i) => cells[i] && cells[i].classList.contains("stamped"))).map((l) => l.map((i) => cells[i].dataset.k).sort().join(",")));
      return { cells, idx, st, lines };
    },
    snap(el, phase) {
      const r = this.read(el);
      this.idx = r.idx;
      this.stamped = r.st;
      this.lines = r.lines;
      this.phase = phase;
    },
    after(el, phase) {
      const r = this.read(el);
      const ok = this.idx && this.phase === phase && r.cells.length === 25 && !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      const fresh = ok ? r.cells.filter((c) => !this.idx.has(c.dataset.k)).length : 0;
      if (ok && fresh <= 6) {
        const rects = r.cells.map((c) => c.getBoundingClientRect());
        let moved = 0;
        r.cells.forEach((c, j) => {
          const i = this.idx.get(c.dataset.k);
          if (i === undefined) {
            c.animate([{ transform: "rotateY(90deg) scale(.8)" }, { transform: "none" }], { duration: 500, delay: 250, easing: "ease-out", fill: "backwards" });
          } else if (i !== j && rects[i]) {
            const dx = rects[i].left - rects[j].left;
            const dy = rects[i].top - rects[j].top;
            c.style.zIndex = 2;
            const a = c.animate(
              [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: `translate(${dx * 0.4}px, ${dy * 0.4}px) scale(1.12) rotate(${moved % 2 ? 8 : -8}deg)`, offset: 0.4 }, { transform: "none" }],
              { duration: 650, delay: (moved % 12) * 25, easing: "cubic-bezier(.3,.7,.2,1)", fill: "backwards" }
            );
            a.onfinish = () => (c.style.zIndex = "");
            moved++;
          }
        });
        // 伺服器蓋上的章（外卡、放偷來的章）彈出；自己點的已經在點的時候彈過
        r.cells.forEach((c) => {
          if (r.st.has(c.dataset.k) && !this.stamped.has(c.dataset.k)) c.querySelector(".stamp")?.classList.add("pop");
        });
        // 新完成的線：依序亮
        let d = moved ? 700 : 0;
        LINES.forEach((l) => {
          const key = l.map((i) => r.cells[i].dataset.k).sort().join(",");
          if (!r.lines.has(key) || this.lines.has(key)) return;
          l.forEach((i, n) => {
            const c = r.cells[i];
            c.style.setProperty("--d", d + n * 80 + "ms");
            fx.restart(c, "line-flash");
          });
          d += 450;
        });
      }
      this.idx = r.idx;
      this.stamped = r.st;
      this.lines = r.lines;
      this.phase = phase;
    },
  };

  function cellsHtml(g, m) {
    const called = new Set(g.called || []);
    const cand = new Set(g.pending && (g.pending.type === "pick3" || g.pending.type === "tycoon") ? g.pending.nums : []);
    return board
      .map((c, i) => {
        const free = c.n === null;
        const stamped = c.s || pendingStamp.has(i);
        const pick = m === "play" && (mode === "wild" || mode === "place") && !stamped;
        // 提示模式（M4-3）：叫號 10 秒後還沒蓋的格子微微發光（規格第 6 頁）
        const at = m === "play" && g.hintAt ? g.hintAt[i] : 0;
        const hint = !!at && !stamped && PG.serverNow() - at >= (g.hintMs || 10000);
        const cls = ["bg-cell", free ? "free" : "", stamped ? "stamped" : "", c.w ? "wild" : "", pick ? "pick" : "", hint ? "hint" : "", m === "deal" && sel === i ? "sel" : "", m === "play" && cand.has(c.n) ? "cand" : ""].join(" ");
        const label = free ? "★" : c.n;
        return `<button type="button" class="${cls}" data-cell="${i}" data-k="${free ? "f" : c.n}" ${m === "view" ? "disabled" : ""}
          aria-label="${esc(free ? t("bingo.cell.free") : c.n + (c.w ? " " + t("bingo.cell.wild") : stamped ? " " + t("bingo.cell.stamped") : called.has(c.n) ? " " + t("bingo.cell.called") : ""))}">
          <span class="n">${label}</span>${stamped && !free ? `<span class="stamp" aria-hidden="true">${c.w ? "⭐" : ""}</span>` : ""}</button>`;
      })
      .join("");
  }

  function boardHtml(g, m) {
    return `<div class="bg-board ${m}" id="bgBoard" data-mode="${m}">${cellsHtml(g, m)}</div>`;
  }

  function recentHtml(g) {
    const called = g.called || [];
    if (!called.length) return `<div class="bg-recent muted">${t("bingo.noCalls")}</div>`;
    const last = called.slice(-6).reverse();
    return `<div class="bg-recent"><span class="lb">${t("bingo.calledLb")}</span>${last
      .map((n, i) => `<span class="ball ${i === 0 ? "now roll-in" : "slide-in"}">${n}</span>`)
      .join("")}<span class="muted cnt">${t("bingo.totalN", { n: called.length })}</span></div>`;
  }

  const cardChip = (c) => `<span class="bg-card-ic">${art(c)}</span><b>${esc(cName(c))}</b>`;
  function cardBig(c, extra = "", tag = "") {
    return `<div class="bg-fcard ${extra}">${tag ? `<span class="tag">${tag}</span>` : ""}<div class="ic">${art(c, true)}</div>${c.img ? "" : `<div class="nm">${esc(cName(c))}</div>`}<div class="ds">${esc(cDesc(c))}</div></div>`;
  }

  function handHtml(g) {
    if (!g.hand) return `<div class="bg-hand empty"><span class="lb">${t("bingo.hand")}</span><span class="muted">${t("bingo.noHand")}</span></div>`;
    return `<div class="bg-hand card"><span class="bg-hand-art">${art(g.hand)}</span><div class="tx"><span class="lb">${t("bingo.hand")}</span><b>${esc(cName(g.hand))}</b><span class="muted ds">${esc(cDesc(g.hand))}</span>${g.hand.img ? `<span class="zm">${t("bingo.zoomTip")}</span>` : ""}</div></div>`;
  }

  // ---- 各階段畫面 ----
  function view(g, ctx) {
    board = (g.board || []).map((c) => ({ ...c }));
    pendingStamp = new Set();
    statusKey = sheetKey = handKey = null;
    if (g.phase === "deal" && lastPhase !== "deal") anim.reset(); // 新的一局：不拿上一局的盤面比
    lastPhase = g.phase;
    if (g.spectator) {
      return `${ctx.meBar()}
        <div class="ph-main">
          <div class="card stage-card wait-card pop"><div class="huge">🍿</div><div class="big-text">${t("bingo.spectator")}</div>
            <div class="muted" style="font-weight:700">${t("bingo.spectatorDesc")}<br><b style="color:var(--text)">${t("bingo.nextRound")}</b></div></div>
          ${ctx.reactCard(false)}
        </div>${ctx.pausedHtml(g)}`;
    }
    if (g.phase === "deal") {
      return `${ctx.meBar(`<span class="timer-pill" id="cd"></span>`)}
        <div class="ph-main top bg-main">
          <div class="bg-head"><b>${t("bingo.dealTitle")}</b><span class="muted">${t("bingo.dealHint")}</span></div>
          ${boardHtml(g, g.ready ? "view" : "deal")}
          ${g.hand ? `<div id="bgHand">${handHtml(g)}</div>` : ""}
          <div class="muted bg-ready" id="readyLine"></div>
        </div>
        <div class="ph-foot"><div class="row">
          ${g.ready
            ? `<button class="btn big secondary" data-bg="unready" style="flex:1">${t("bingo.unready")}</button>`
            : `<button class="btn blue" data-bg="shuffle" style="flex:1">${t("bingo.shuffle")}</button>
               <button class="btn big go" data-bg="ready" style="flex:2">${t("bingo.ready")}</button>`}
        </div></div>${ctx.pausedHtml(g)}`;
    }
    if (g.phase === "turn") {
      return `${ctx.meBar(g.listeningMe ? `<span class="pill bg-listen">${t("bingo.listening")}</span>` : "")}
        <div class="card bg-status" id="bgStatus"></div>
        <div class="ph-main top bg-main">
          <div class="bg-board-wrap">${boardHtml(g, g.myRank ? "view" : "play")}<div class="bg-lock hidden" id="bgLock">🔒 ${t("common.secN", { n: `<span id="lockSec">3</span>` })}</div></div>
          <div id="bgRecent">${recentHtml(g)}</div>
          <div id="bgHand"></div>
        </div>
        <div class="ph-foot">${g.myRank
          ? `<div class="bg-myrank pop">${MEDAL[g.myRank - 1] || "🏅"} <b>${t("bingo.youRank", { n: g.myRank })}</b>${g.winScore ? ` <span class="sc">+${g.winScore}</span>` : ""}<div class="muted">${t("bingo.youRankWait")}</div></div>`
          : g.canBingo
          ? `<button class="btn big go bg-bingo" data-bg="bingo">${t("bingo.bingoBtn")}</button>`
          : `<div class="tip">${t("bingo.stampTip")}</div>`}</div>
        <div id="bgSheet"></div>
        ${ctx.pausedHtml(g)}`;
    }
    if (g.phase === "final") {
      const w = g.winner;
      const me = g.mine; // 自己的名次與這局得分（分數改版）
      const pts = me
        ? `<div class="score">+${me.total}</div>${me.award ? `<div class="rt">${t("bingo.scoreBreak", { a: me.score, b: me.award })}</div>` : ""}<div class="rt">${t("bingo.addedTotal")}</div>`
        : "";
      const head = me && g.won && me.rank > 1
        ? `<div class="result-card ok pop"><div class="mark">${MEDAL[me.rank - 1] || "🏅"}</div><div class="big-text">${t("bingo.youRank", { n: me.rank })}</div>${pts}</div>`
        : me && g.won
        ? `<div class="result-card ok pop"><div class="mark">🎉</div><div class="big-text">${t("bingo.youWin")}</div>${pts}</div>`
        : me
        ? `<div class="result-card bg-rank-card pop"><div class="mark">${MEDAL[me.rank - 1] || "🏅"}</div><div class="big-text">${t("bingo.youRank", { n: me.rank })}</div>
            <div class="rt">${me.missing ? t("bingo.missN", { n: me.missing }) : t("bingo.missZero")}${w ? " · " + t("bingo.otherWin", { name: esc(pName(w)) }) : ""}</div>${pts}</div>`
        : w
          ? `<div class="card stage-card wait-card pop"><div class="huge">${esc(w.avatar)}</div><div class="big-text">${t("bingo.otherWin", { name: esc(pName(w)) })}</div>
              <div class="muted" style="font-weight:700">${t("bingo.yourTurnNext")}</div></div>`
          : `<div class="card stage-card wait-card pop"><div class="huge">🏁</div><div class="big-text">${t("bingo.roundOver")}</div></div>`;
      return `${ctx.meBar()}
        <div class="ph-main top bg-main">${head}
          ${(g.myAwards || []).length ? `<div class="bg-my-aw pop"><span class="muted">${t("bingo.aw.mine")}</span>${g.myAwards.map((k) => `<b>${esc(AW[k] ? AW[k]() : k)}</b>`).join("")}</div>` : ""}
          <div class="bg-mini">${boardHtml(g, "view")}</div>
          ${ctx.reactCard(false)}
        </div>
        <div class="ph-foot"><div class="muted" style="font-weight:700">${t("quiz.waitNext")}</div></div>`;
    }
    return "";
  }

  // 畫面 key：只有這些變了才整頁重畫；盤面、狀態列、手牌、選擇面板在 update 裡就地更新
  function key(g) {
    if (g.spectator) return `spec:${g.phase}:${g.paused}`;
    if (g.phase === "deal") return `deal:${g.ready}:${g.paused}`;
    if (g.phase === "turn") return `turn:${g.canBingo}:${g.listeningMe}:${g.myRank || 0}:${g.paused}`;
    return `${g.phase}:${g.won}`;
  }

  function whoHtml(p) {
    return `<span class="av">${esc(p.avatar)}</span><b>${esc(pName(p))}</b>`;
  }

  function callsHtml(g) {
    const ns = g.lastCalls && g.lastCalls.length ? g.lastCalls : [g.lastCall.n];
    const anim = g.myTurn && g.lastCall.src === "draw" ? "deal-in" : "pop"; // 自己抽的：從上方滑入翻面
    return ns.map((n, i) => `<span class="ball big ${anim}" style="animation-delay:${i * 0.12}s">${n}</span>`).join("");
  }

  function statusHtml(g) {
    const cur = g.current;
    const me = g.myTurn;
    if (g.step === "attack" && g.attack) return attackStatus(g);
    if (g.step === "event" && g.event) {
      if (g.event.done) {
        const e = evInfo(g.event.key);
        return `<div class="bg-st alert"><b>${t("bingo.ev.result", { ev: `${e.ic} ${esc(e.name)}` })}</b><span class="muted">${esc(e.desc)}</span></div>`;
      }
      return `<div class="bg-st"><span>${me ? t("bingo.ev.mine") : t("bingo.ev.other", { name: esc(pName(g.event.by)) })}</span></div>`;
    }
    if (g.step === "empty") return `<div class="bg-st"><b>${t("bingo.allCalled")}</b><span class="muted">${t("bingo.hurryBingo")}</span></div>`;
    if (g.step === "draw" && me) {
      return `<button class="btn big go bg-draw" data-bg="draw">${t("bingo.yourDraw")} <span class="timer-pill" id="stCd"></span></button>`;
    }
    if (g.step === "draw" && cur) return `<div class="bg-st">${whoHtml(cur)}<span>${t("bingo.drawing")}</span><span class="timer-pill" id="stCd"></span></div>`;
    if (g.step === "forfeit" && cur) return `<div class="bg-st">${whoHtml(cur)}<b>${t("bingo.forfeit")}</b><span class="muted">${t("bingo.nextPlayer")}</span></div>`;
    if (g.step === "choose" && cur) {
      if (me) return `<div class="bg-st"><b>${g.fnNote && g.fnNote.trade ? t("bingo.youTrade") : t("bingo.gotCard")}</b><span class="muted">${t("bingo.chooseBelow")}</span><span class="timer-pill" id="stCd"></span></div>`;
      const what = g.fnNote && g.fnNote.trade ? t("bingo.otherTrade", { card: `${g.used.icon} ${esc(cName(g.used))}` }) : g.fnNote && g.fnNote.tycoon ? t("bingo.otherTycoon") : t("bingo.otherChoosing");
      return `<div class="bg-st">${whoHtml(cur)}<span>${what}</span><span class="timer-pill" id="stCd"></span></div>`;
    }
    if (g.step === "reveal" && g.lastCall) {
      const nm = `<b>${esc(pName(g.lastCall))}</b>`;
      const u = g.used && g.used.kind === "callNum" ? t("bingo.calledWith", { name: nm, card: `${g.used.icon} ${esc(cName(g.used))}` }) : t("bingo.drew", { name: nm });
      return `<div class="bg-st call">${callsHtml(g)}<span>${u}</span></div>`;
    }
    if (g.step === "action" && me) {
      if (mode === "target") {
        return `<div class="bg-st"><b>${t("bingo.atk.pickTarget")}</b><span class="timer-pill" id="stCd"></span>
          <button class="btn small secondary" data-bg="cancelUse">${t("common.cancel")}</button></div>`;
      }
      if (mode === "wild") {
        return `<div class="bg-st"><b>${t("bingo.wildPick")}</b><span class="timer-pill" id="stCd"></span>
          <button class="btn small secondary" data-bg="cancelUse">${t("common.cancel")}</button></div>`;
      }
      if (g.canUse || g.canTrade) {
        const def = g.hand.cat === "defense"; // 防禦牌的「使用」本來就是換三選一
        const useBtn = g.canUse ? `<button class="btn go" data-bg="use" style="flex:2">${g.hand.icon} ${def ? t("bingo.tradeBtn") : t("bingo.useCard", { card: esc(cName(g.hand)) })}</button>` : "";
        const tradeBtn = g.canTrade && !def ? `<button class="btn secondary" data-bg="trade" style="flex:1.4">🎲 ${t("bingo.tradePick3")}</button>` : "";
        return `<div class="bg-act"><div class="bg-st"><b>${t("bingo.actionPhase")}</b><span class="muted">${t("bingo.useHand")}</span><span class="timer-pill" id="stCd"></span></div>
          <div class="row">${useBtn}${tradeBtn}
          <button class="btn secondary" data-bg="endAction" style="flex:1">${t("bingo.endTurn")}</button></div></div>`;
      }
      return `<div class="bg-st"><b>${t("bingo.actionPhase")}</b><span class="muted">${g.hand ? t("bingo.cantUse") : t("bingo.noUsable")}</span><span class="timer-pill" id="stCd"></span>
        <button class="btn small secondary" data-bg="endAction">${t("bingo.endTurn")}</button></div>`;
    }
    if (g.step === "action" && cur) return `<div class="bg-st">${whoHtml(cur)}<span class="muted">${t("bingo.acting")}</span></div>`;
    if (g.step === "stow" && cur) return `<div class="bg-st">${me ? `<b>${t("bingo.stowMine")}</b>` : `${whoHtml(cur)}<span>${t("bingo.stowOther")}</span>`}</div>`;
    if (g.step === "used" && g.used && g.used.trade) {
      return `<div class="bg-st">${whoHtml(g.used.by)}<span>${t("bingo.otherTrade", { card: `${g.used.icon} ${esc(cName(g.used))}` })}</span></div>`;
    }
    if (g.step === "used" && g.used) {
      return `<div class="bg-st">${whoHtml(g.used.by)}<span>${t("bingo.used")}</span>${cardChip(g.used)}</div>`;
    }
    return `<div class="bg-st muted">${t("common.preparing")}</div>`;
  }

  // 底部面板：輪到自己要做的選擇、指定數字選號、預言結果、攻擊（選對象、回應、挑格、透視）
  function sheetHtml(g) {
    const p = g.pending;
    if (g.attackMe && g.attackMe.role !== "place") return attackSheet(g);
    if (g.step === "action" && g.myTurn && mode === "target" && g.targets) {
      return `<div class="bg-sheet-in"><div class="bg-sh-head"><b>${g.hand.icon} ${t("bingo.atk.pickTarget")}</b><span class="timer-pill" id="shCd"></span></div>
        <div class="bg-targets">${g.targets
          .map((x) => `<button class="bg-tg" data-target="${esc(x.id)}" ${x.ok ? "" : "disabled"}><span class="av">${esc(x.avatar)}</span><b>${x.self ? t("bingo.atk.self") : esc(pName(x))}</b>${x.ok ? "" : `<span class="muted">${t("bingo.atk.cantSteal")}</span>`}</button>`)
          .join("")}</div>
        <div class="row"><span class="muted tip" style="flex:1">${esc(cDesc(g.hand))}</span><button class="btn secondary" data-bg="cancelUse">${t("common.cancel")}</button></div></div>`;
    }
    if (p && p.type === "keep") {
      return `<div class="bg-sheet-in"><div class="bg-sh-head"><b>${t("bingo.sh.gotCard")}</b><span class="timer-pill" id="shCd"></span></div>
        ${cardBig(p.card, "deal-in")}
        <div class="muted tip">${t("bingo.sh.keepTip")}</div>
        <div class="row"><button class="btn big go" data-choose="keep" style="flex:1">${t("bingo.sh.keep")}</button>
        <button class="btn big secondary" data-choose="discard" style="flex:1">${t("bingo.sh.discard")}</button></div></div>`;
    }
    if (p && p.type === "conflict") {
      return `<div class="bg-sheet-in"><div class="bg-sh-head"><b>${t("bingo.sh.conflict")}</b><span class="timer-pill" id="shCd"></span></div>
        <div class="bg-vs">${cardBig(p.old, "", t("bingo.sh.tagOld"))}<span class="vs">VS</span>${cardBig(p.card, "deal-in", t("bingo.sh.tagNew"))}</div>
        <div class="muted tip">${t("bingo.sh.conflictTip")}</div>
        <div class="row"><button class="btn big secondary" data-choose="keepOld" style="flex:1">${t("bingo.sh.keepOld")} ${p.old.icon}</button>
        <button class="btn big go" data-choose="keepNew" style="flex:1">${t("bingo.sh.keepNew")} ${p.card.icon}</button></div></div>`;
    }
    if (p && p.type === "pick3") {
      return `<div class="bg-sheet-in"><div class="bg-sh-head"><b>${t("bingo.sh.pick3")}</b><span class="timer-pill" id="shCd"></span></div>
        <div class="bg-pick">${p.nums.map((n, i) => `<div class="bg-pk"><button class="bg-pball ${onBoard(n) ? "mine" : ""}" data-pick="${n}">${n}</button>${markHtml(p, i)}</div>`).join("")}</div>
        <div class="muted tip">${t("bingo.sh.pick3Tip")}</div></div>`;
    }
    if (p && p.type === "tycoon") {
      const k = p.k;
      return `<div class="bg-sheet-in"><div class="bg-sh-head"><b>${t("bingo.sh.tycoon", { k })}</b><span class="timer-pill" id="shCd"></span></div>
        <div class="bg-pick five">${p.nums
          .map((n, i) => `<div class="bg-pk"><button class="bg-pball ${onBoard(n) ? "mine" : ""} ${tyPicks.has(n) ? "on" : ""}" data-ty="${n}">${n}</button>${markHtml(p, i)}</div>`)
          .join("")}</div>
        <button class="btn big go" data-choose="tycoon" ${tyPicks.size === k ? "" : "disabled"} style="width:100%">${t("bingo.sh.confirmN", { a: tyPicks.size, k })}</button>
        <div class="muted tip">${t("bingo.sh.tycoonTip")}</div></div>`;
    }
    if (g.step === "action" && g.myTurn && mode === "callNum") {
      const called = new Set(g.called || []);
      let h = "";
      for (let n = 1; n <= 75; n++) {
        h += called.has(n) ? `<span class="off">${n}</span>` : `<button class="${onBoard(n) ? "mine" : ""}" data-num="${n}">${n}</button>`;
      }
      return `<div class="bg-sheet-in"><div class="bg-sh-head"><b>${t("bingo.sh.callNum")}</b><span class="timer-pill" id="shCd"></span></div>
        <div class="bg-numgrid">${h}</div>
        <div class="row"><span class="muted tip" style="flex:1">${t("bingo.sh.onBoardTip")}</span><button class="btn secondary" data-bg="cancelUse">${t("common.cancel")}</button></div></div>`;
    }
    if (g.prophecy) {
      return `<div class="bg-sheet-in"><div class="bg-sh-head"><b>${t("bingo.sh.prophecy")}</b><span class="timer-pill" id="shCd"></span></div>
        <div class="bg-proph">${g.prophecy
          .map((c, i) => `<div class="bg-pc pop" style="animation-delay:${i * 0.15}s"><span class="ord">${i + 1}</span>${
            c.n ? `<span class="ball big ${onBoard(c.n) ? "mine" : ""}">${c.n}</span>` : `<span class="bg-card-ic big">${c.fn.icon}</span><span class="nm">${esc(cName(c.fn))}</span>`
          }</div>`)
          .join("")}</div>
        <div class="muted tip">${t("bingo.sh.prophecyTip")}</div></div>`;
    }
    return "";
  }
  const onBoard = (n) => board.some((c) => c.n === n);
  // 號碼對自己盤面的影響（伺服器算好：line／listen／on／off）
  const MARK = { line: () => t("bingo.mark.line"), listen: () => t("bingo.mark.listen"), on: () => t("bingo.mark.on"), off: () => t("bingo.mark.off") };
  function markHtml(p, i) {
    const m = p.marks && p.marks[i];
    return m && MARK[m] ? `<span class="bg-mk ${m}">${MARK[m]()}</span>` : "";
  }

  // ---- 攻擊（M3）----
  const cardTxt = (c) => `${c.icon} ${esc(cName(c))}`;
  // 攻擊結果一句話（大螢幕 bingo-screen.js 有同樣的寫法）
  function attackResultText(a) {
    const by = esc(pName(a.by));
    const tg = esc(pName(a.target));
    if (a.result === "blocked") return t("bingo.atk.blocked", { name: tg, card: cardTxt(a.defense) });
    if (a.result === "countered") {
      if (a.card.kind === "steal") return a.gotStamps ? t("bingo.atk.counterSteal", { name: tg, n: a.gotStamps }) : t("bingo.atk.counterNone", { name: tg });
      if (a.card.kind === "reset") return t("bingo.atk.counterReset", { name: by });
      return t("bingo.atk.counterPeek", { a: tg, b: by });
    }
    if (a.result === "hit") {
      if (a.card.kind === "steal") return t("bingo.atk.stoleN", { name: by, n: a.gotStamps });
      if (a.card.kind === "reset") return a.self ? t("bingo.atk.resetSelf", { name: by }) : t("bingo.atk.resetHit", { name: tg });
      return t("bingo.atk.peekHit", { a: by, b: tg });
    }
    return t(a.result === "gone" ? "bingo.atk.gone" : "bingo.atk.miss");
  }
  function attackStatus(g) {
    const a = g.attack;
    const am = g.attackMe;
    const tm = `<span class="timer-pill" id="stCd"></span>`;
    const by = esc(pName(a.by));
    const tg = esc(pName(a.target));
    if (a.step === "respond") {
      if (am) return `<div class="bg-st alert"><b>${t("bingo.atk.youAttacked", { name: by, card: cardTxt(a.card) })}</b>${tm}</div>`;
      if (g.myTurn) return `<div class="bg-st"><span>${t("bingo.atk.waitRespond", { name: tg })}</span>${tm}</div>`;
      return `<div class="bg-st"><span>${t("bingo.atk.attacking", { a: by, b: tg, card: cardTxt(a.card) })}</span>${tm}</div>`;
    }
    if (a.step === "result") return `<div class="bg-st"><b>${attackResultText(a)}</b></div>`;
    if (am && am.role === "place") return `<div class="bg-st"><b>${t("bingo.atk.placeN", { n: am.left })}</b>${tm}</div>`;
    if (am) return `<div class="bg-st"><b>${t(am.role === "pick" ? "bingo.atk.youPick" : "bingo.atk.youPeek")}</b>${tm}</div>`;
    return `<div class="bg-st">${whoHtml(a.actor)}<span>${(a.step === "place" ? t("bingo.atk.other.place") : a.step === "peek" ? t("bingo.atk.other.peek") : t("bingo.atk.other.pick"))}</span>${tm}</div>`;
  }
  // 小盤面：挑格（沒叫到顯示 ?）、透視（完整號碼）
  function miniCells(cells, pickable) {
    return cells
      .map((c, i) => {
        if (c.free) return `<span class="bg-cell free"><span class="n">★</span></span>`;
        const cls = ["bg-cell", c.s ? "stamped" : "", c.w ? "wild" : "", pickable && c.ok ? "pick" : "", atkPicks.has(i) ? "sel" : ""].join(" ");
        const label = c.n === null ? "?" : c.n;
        return pickable && c.ok
          ? `<button type="button" class="${cls}" data-apick="${i}"><span class="n">${label}</span></button>`
          : `<span class="${cls}"><span class="n">${label}</span>${c.s ? `<span class="stamp">${c.w ? "⭐" : ""}</span>` : ""}</span>`;
      })
      .join("");
  }
  function attackSheet(g) {
    const a = g.attack;
    const am = g.attackMe;
    const head = (title) => `<div class="bg-sh-head"><b>${title}</b><span class="timer-pill" id="shCd"></span></div>`;
    if (am.role === "respond") {
      const body = am.choice
        ? `<div class="bg-chosen pop">${am.choice === "none" ? t("bingo.atk.choseNone") : t("bingo.atk.chose", { card: cardTxt(am.hand || { icon: "", name: "", kind: am.choice }) })}</div>
           <div class="muted tip">${t("bingo.atk.waitEnd")}</div>`
        : am.canDefend
          ? `<div class="row"><button class="btn big go" data-defend="${am.hand.kind}" style="flex:2">${am.hand.icon} ${t("bingo.useCard", { card: esc(cName(am.hand)) })}</button>
              <button class="btn big secondary" data-defend="none" style="flex:1">${t("bingo.atk.noDefend")}</button></div>
             <div class="muted tip">${esc(cDesc(am.hand))}</div>`
          : `<div class="muted tip">${t("bingo.atk.noDefense")}</div>`;
      return `<div class="bg-sheet-in alert">${head(t("bingo.atk.respondTitle", { name: esc(pName(a.by)) }))}${cardBig(a.card, "pop")}${body}</div>`;
    }
    if (am.role === "pick") {
      const multi = am.k > 1;
      return `<div class="bg-sheet-in">${head(t("bingo.atk.pickTitle", { n: am.k, name: esc(pName(a.victim)) }))}
        <div class="bg-board view bg-atk-board">${miniCells(am.cells, true)}</div>
        ${multi ? `<button class="btn big go" data-bg="apickGo" ${atkPicks.size === am.k ? "" : "disabled"} style="width:100%">${t("bingo.sh.confirmN", { a: atkPicks.size, k: am.k })}</button>` : ""}
        <div class="muted tip">${t("bingo.atk.pickTip")}</div></div>`;
    }
    if (am.role === "peek") {
      return `<div class="bg-sheet-in">${head(t("bingo.atk.peekTitle", { name: esc(pName(a.victim)) }))}
        <div class="bg-board view bg-atk-board">${miniCells(am.cells, false)}</div>
        <div class="muted tip">${t("bingo.atk.peekTip")}</div></div>`;
    }
    return "";
  }

  function renderLock() {
    const el = document.getElementById("bgLock");
    if (!el) return;
    const left = localLock - PG.serverNow();
    if (left <= 0) {
      el.classList.add("hidden");
      document.getElementById("bgBoard")?.classList.remove("locked");
      return;
    }
    el.classList.remove("hidden");
    document.getElementById("bgBoard")?.classList.add("locked");
    document.getElementById("lockSec").textContent = Math.ceil(left / 1000);
    clearTimeout(lockTimer);
    lockTimer = setTimeout(renderLock, Math.min(250, left));
  }

  let hintTimer = null;
  let lastG = null; // 最新的伺服器狀態（提示計時器重畫用）
  function renderBoard(g) {
    const el = document.getElementById("bgBoard");
    if (el) {
      const h = cellsHtml(g, el.dataset.mode);
      // 一樣就不重畫：不然每次伺服器推狀態，正在跑的動畫（換位、連線）都會被打斷
      if (h !== el._html) {
        el.innerHTML = h;
        el._html = h;
        anim.after(el, g.phase);
      }
      el.classList.toggle("picking", mode === "wild" || mode === "place");
    }
    // 提示模式：下一格要發光的時間到了就重畫一次盤面
    clearTimeout(hintTimer);
    if (g.hintAt && el && el.dataset.mode === "play") {
      const now = PG.serverNow();
      const wait = g.hintAt.filter((at, i) => at && !pendingStamp.has(i)).map((at) => at + (g.hintMs || 10000) - now).filter((w) => w > 0);
      if (wait.length) hintTimer = setTimeout(() => renderBoard(lastG || g), Math.min(...wait) + 50);
    }
  }

  function update(g, changed, ctx) {
    lastG = g;
    if (g.spectator) return;
    // 用牌模式只在「自己的行動階段、牌能用」時有效；放偷來的章由伺服器決定（attackMe.role = place）
    const am = g.attackMe;
    if (am && am.role === "place") mode = "place";
    else if (mode === "place" || !(g.phase === "turn" && g.step === "action" && g.myTurn && g.canUse)) mode = null;
    if (!(am && am.role === "pick")) atkPicks = new Set();
    if (!(g.pending && g.pending.type === "tycoon")) tyPicks = new Set();
    if (!changed) {
      board = (g.board || []).map((c) => ({ ...c }));
      // 伺服器已經確認的蓋章就不用再記
      pendingStamp.forEach((i) => board[i] && board[i].s && pendingStamp.delete(i));
    }
    renderBoard(g);
    if (g.phase === "deal") {
      ctx.setDue(document.getElementById("cd"), g);
      const rl = document.getElementById("readyLine");
      if (rl) rl.textContent = g.ready ? t("bingo.readyWait", { a: g.readyCount, n: g.total }) : t("bingo.readyCount", { a: g.readyCount, n: g.total });
      if (changed) bindDrag(ctx);
      return;
    }
    if (g.phase === "turn") {
      const pk = g.pending ? `${g.pending.type}:${(g.pending.nums || []).join(",")}` : "";
      const ak = g.attack ? [g.attack.step, g.attack.result, am && am.role, am && am.choice, am && am.left].join("/") : "";
      const sk = `${g.step}:${g.round}:${g.current && g.current.id}:${g.myTurn}:${g.canUse}:${g.canTrade}:${mode}:${g.used && g.used.kind}:${pk}:${ak}:${g.event ? g.event.key + "/" + g.event.done : ""}`;
      if (sk !== statusKey) {
        statusKey = sk;
        sent = false;
        const st = document.getElementById("bgStatus");
        if (st) st.innerHTML = statusHtml(g);
        if (g.step === "draw" && g.myTurn && ctx.firstTime("turn:" + g.round + ":" + g.current.id)) fx.vibrate([30, 40, 30]);
        if (g.step === "choose" && g.myTurn) fx.vibrate([30, 40, 30]);
        if (am && am.role === "respond" && !am.choice) fx.vibrate([80, 60, 80, 60, 80]); // 被攻擊了！
        if (g.event && g.event.done) fx.vibrate([40, 30, 40]); // 全場事件套用了
      }
      ctx.setDue(document.getElementById("stCd"), g);
      // 底部面板
      const shk = `${pk}:${[...tyPicks].join(",")}:${g.step === "action" && g.myTurn ? mode : ""}:${am ? [am.role, am.choice, am.left, [...atkPicks].join(","), (am.cells || []).map((c) => c.n).join(",")].join("/") : ""}:${g.prophecy ? g.prophecy.map((c) => c.n || c.fn.kind).join(",") : ""}:${g.step === "action" ? (g.called || []).length : ""}`;
      if (shk !== sheetKey) {
        sheetKey = shk;
        const sh = document.getElementById("bgSheet");
        if (sh) {
          const h = sheetHtml(g);
          const kind = shk.split(":")[0] + (g.attackMe ? "atk" : "") + (g.prophecy ? "pr" : "");
          if (kind !== sheetKind) { sheetKind = kind; sheetMin = false; } // 換了一種面板就重新展開
          sh.className = h ? `bg-sheet pb-safe${sheetMin ? " min" : ""}` : "";
          sh.innerHTML = h ? `<button type="button" class="bg-grab" data-bg="sheetToggle" aria-label="${esc(t("bingo.sh.toggle"))}"><i></i></button>${h}` : "";
          if (h) bindSheetDrag(sh);
        }
      }
      ctx.setDue(document.getElementById("shCd"), g);
      // 手牌
      const hk = g.hand ? g.hand.kind : "";
      if (hk !== handKey) {
        handKey = hk;
        const hd = document.getElementById("bgHand");
        if (hd) {
          hd.innerHTML = handHtml(g);
          if (g.hand) fx.restart(hd.firstElementChild, "flip-in");
        }
      }
      const rc = document.getElementById("bgRecent");
      if (rc && g.round !== lastRound) rc.innerHTML = recentHtml(g);
      lastRound = g.round;
      localLock = Math.max(localLock, g.lockUntil || 0);
      renderLock();
      if (changed && g.canBingo) bingoSent = false;
      return;
    }
    if (g.phase === "final" && changed && g.won && ctx.firstTime("bingo:final")) {
      fx.vibrate([30, 40, 30, 40, 80]);
      ctx.later(() => fx.confetti(), 300);
    }
  }

  // 本機狀態改了（用牌模式、大富豪勾選）：重畫狀態列／面板／盤面
  function refresh(ctx) {
    statusKey = sheetKey = null;
    update(ctx.state.game, false, ctx);
  }

  // ---- 排盤：點兩格互換＋按住拖曳 ----
  function swapLocal(a, b, ctx) {
    [board[a], board[b]] = [board[b], board[a]];
    ctx.send("swap", { a, b });
    fx.vibrate(20);
  }
  // 底部面板：把手往下拉收起、往上拉展開（點一下也可以切換）
  function setSheetMin(on) {
    sheetMin = on;
    const sh = document.getElementById("bgSheet");
    if (sh) sh.classList.toggle("min", on);
  }
  function bindSheetDrag(sh) {
    const grab = sh.querySelector(".bg-grab");
    if (!grab) return;
    let y0 = null;
    grab.addEventListener("pointerdown", (e) => { y0 = e.clientY; grab.setPointerCapture(e.pointerId); });
    grab.addEventListener("pointerup", (e) => {
      if (y0 === null) return;
      const dy = e.clientY - y0;
      y0 = null;
      if (dy > 30) setSheetMin(true);
      else if (dy < -30) setSheetMin(false);
      else return; // 沒拖動：交給 click（data-bg="sheetToggle"）
      grab.dataset.dragged = "1";
    });
  }

  function bindDrag(ctx) {
    const el = document.getElementById("bgBoard");
    if (!el || el.dataset.mode !== "deal") return;
    let from = null;
    let over = null;
    const cellAt = (e) => {
      const t = document.elementFromPoint(e.clientX, e.clientY);
      const c = t && t.closest("[data-cell]");
      return c && el.contains(c) ? Number(c.dataset.cell) : null;
    };
    el.addEventListener("pointerdown", (e) => {
      const i = cellAt(e);
      if (i === null || i === 12) return;
      from = i;
      el.setPointerCapture(e.pointerId);
    });
    el.addEventListener("pointermove", (e) => {
      if (from === null) return;
      const i = cellAt(e);
      if (i === over) return;
      el.querySelector(".over")?.classList.remove("over");
      over = i;
      if (i !== null && i !== from && i !== 12) el.querySelector(`[data-cell="${i}"]`)?.classList.add("over");
    });
    el.addEventListener("pointerup", (e) => {
      if (from === null) return;
      const i = cellAt(e);
      const start = from;
      from = null;
      over = null;
      const g = ctx.state.game;
      if (i !== null && i !== start && i !== 12) {
        // 拖到別格：互換
        sel = null;
        swapLocal(start, i, ctx);
      } else if (i === start) {
        // 點一下：選第一格 → 點第二格互換
        if (sel === null) sel = start;
        else if (sel === start) sel = null;
        else {
          const a = sel;
          sel = null;
          swapLocal(a, start, ctx);
        }
      }
      el.innerHTML = el._html = cellsHtml(g, "deal");
      anim.snap(el, g.phase); // 自己拖的不用再播換位
    });
    el.addEventListener("pointercancel", () => {
      from = null;
      el.querySelector(".over")?.classList.remove("over");
    });
  }

  // 選擇只送一次（等伺服器回來才能再按）
  function sendOnce(ctx, type, data) {
    if (sent) return;
    sent = true;
    fx.vibrate(40);
    ctx.send(type, data);
  }

  // ---- 按鈕 ----
  function onClick(e, ctx) {
    const g = ctx.state && ctx.state.game;
    if (!g || g.spectator) return false;
    if (g.paused && g.phase === "turn") return false;

    // 選擇面板
    const ch = e.target.closest("[data-choose]");
    if (ch) {
      const a = ch.dataset.choose;
      if (a === "keep") sendOnce(ctx, "choose", { keep: true });
      else if (a === "discard") sendOnce(ctx, "choose", { keep: false });
      else if (a === "keepNew") sendOnce(ctx, "choose", { keepNew: true });
      else if (a === "keepOld") sendOnce(ctx, "choose", { keepNew: false });
      else if (a === "tycoon" && g.pending && tyPicks.size === g.pending.k) sendOnce(ctx, "choose", { picks: [...tyPicks] });
      return true;
    }
    const pk = e.target.closest("[data-pick]");
    if (pk) {
      pk.classList.add("on");
      sendOnce(ctx, "choose", { n: Number(pk.dataset.pick) });
      return true;
    }
    const ty = e.target.closest("[data-ty]");
    if (ty && g.pending && g.pending.type === "tycoon") {
      const n = Number(ty.dataset.ty);
      if (tyPicks.has(n)) tyPicks.delete(n);
      else if (tyPicks.size < g.pending.k) tyPicks.add(n);
      fx.vibrate(20);
      refresh(ctx);
      return true;
    }
    const tgb = e.target.closest("[data-target]");
    if (tgb && mode === "target") {
      mode = null;
      sendOnce(ctx, "use", { target: tgb.dataset.target });
      return true;
    }
    const df = e.target.closest("[data-defend]");
    if (df && g.attackMe && g.attackMe.role === "respond") {
      sendOnce(ctx, "defend", { card: df.dataset.defend });
      return true;
    }
    const ap = e.target.closest("[data-apick]");
    if (ap && g.attackMe && g.attackMe.role === "pick") {
      const i = Number(ap.dataset.apick);
      if (g.attackMe.k === 1) {
        atkPicks = new Set([i]);
        refresh(ctx);
        sendOnce(ctx, "pickCells", { cells: [i] });
      } else {
        if (atkPicks.has(i)) atkPicks.delete(i);
        else if (atkPicks.size < g.attackMe.k) atkPicks.add(i);
        fx.vibrate(20);
        refresh(ctx);
      }
      return true;
    }
    const nb = e.target.closest("[data-num]");
    if (nb && mode === "callNum") {
      mode = null;
      sendOnce(ctx, "use", { n: Number(nb.dataset.num) });
      return true;
    }

    const zm = e.target.closest("[data-zoom]");
    if (zm && !zm.classList.contains("noimg")) {
      openZoom(zm.dataset.zoom);
      return true;
    }
    const b = e.target.closest("[data-bg]");
    if (b) {
      const a = b.dataset.bg;
      fx.vibrate(40);
      if (a === "shuffle") {
        sel = null;
        ctx.send("shuffle");
      } else if (a === "ready") ctx.send("ready", { on: true });
      else if (a === "unready") ctx.send("ready", { on: false });
      else if (a === "draw") {
        b.disabled = true;
        ctx.send("draw");
      } else if (a === "sheetToggle") {
        if (b.dataset.dragged) delete b.dataset.dragged; // 剛剛是拖的，已經處理過
        else setSheetMin(!sheetMin);
      } else if (a === "trade" && g.canTrade) {
        sendOnce(ctx, "trade", {});
      } else if (a === "use" && g.canUse && g.hand) {
        // 外卡、指定數字要先選位置／號碼；預言、連抽直接用
        if (g.targets) {
          mode = "target"; // 攻擊牌：先選對象
          refresh(ctx);
        } else if (g.hand.kind === "wild" || g.hand.kind === "callNum") {
          mode = g.hand.kind;
          refresh(ctx);
        } else sendOnce(ctx, "use", {});
      } else if (a === "apickGo" && g.attackMe && atkPicks.size === g.attackMe.k) {
        sendOnce(ctx, "pickCells", { cells: [...atkPicks] });
      } else if (a === "cancelUse") {
        mode = null;
        refresh(ctx);
      } else if (a === "endAction") {
        mode = null;
        sendOnce(ctx, "endAction");
      } else if (a === "bingo") {
        if (bingoSent) return true;
        bingoSent = true;
        b.disabled = true;
        b.textContent = t("bingo.checking");
        ctx.send("bingo");
      }
      return true;
    }
    // 遊戲中：點格子
    const c = e.target.closest("[data-cell]");
    if (c && g.phase === "turn") {
      const i = Number(c.dataset.cell);
      const cell = board[i];
      if (!cell || cell.n === null || cell.s || pendingStamp.has(i)) return true;
      // 外卡模式：這一格蓋外卡章
      if (mode === "wild") {
        mode = null;
        board[i] = { ...cell, s: true, w: true };
        renderBoard(g);
        sendOnce(ctx, "use", { cell: i });
        return true;
      }
      // 攻擊：放偷來的章（剩幾個由伺服器決定）
      if (mode === "place") {
        board[i] = { ...cell, s: true, w: true };
        renderBoard(g);
        sendOnce(ctx, "place", { cell: i });
        return true;
      }
      if (localLock > PG.serverNow()) {
        fx.restart(document.getElementById("bgLock"), "shake");
        return true;
      }
      ctx.send("stamp", { i });
      if ((g.called || []).includes(cell.n)) {
        // 按對：立刻蓋章（不等伺服器）；iPhone 不能震動，用動畫提示
        pendingStamp.add(i);
        renderBoard(g);
        fx.restart(document.querySelector(`#bgBoard [data-cell="${i}"]`), "pop");
        fx.vibrate(40);
      } else {
        // 按錯：格子搖晃，鎖 3 秒
        localLock = PG.serverNow() + STAMP_LOCK_MS;
        fx.restart(c, "shake");
        fx.vibrate([60, 40, 60]);
        renderLock();
      }
      return true;
    }
    return false;
  }

  PG.games["bingo:play"] = { key, view, update, onClick };
})();
