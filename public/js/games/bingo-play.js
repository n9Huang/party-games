// 功能牌賓果：手機畫面（M2：手牌、保留／捨棄、手牌衝突、三選一、大富豪、行動階段）。
// 由 play.js 在遊戲開始時才載入，登記到 PG.games["bingo:play"]。
// 手機只放自己的東西：自己的盤面、手牌、輪到自己時的選擇；號碼與手牌只有自己看得到。
(function () {
  const { esc, fx } = PG;
  const STAMP_LOCK_MS = 3000;

  let sel = null; // 排盤：點了第一格（等第二格互換）
  let localLock = 0; // 按錯：本機先鎖（伺服器也會鎖）
  let lockTimer = null;
  let statusKey = null;
  let sheetKey = null;
  let handKey = null;
  let bingoSent = false;
  let lastRound = 0;
  let board = []; // 目前顯示的盤面（伺服器狀態＋還沒確認的本機操作）
  let pendingStamp = new Set(); // 已送出、等伺服器確認的蓋章
  let mode = null; // 行動階段用牌：wild 選格子／callNum 選號碼
  let tyPicks = new Set(); // 大富豪：選了哪些號碼
  let sent = false; // 選擇已送出（防連點）

  function cellsHtml(g, m) {
    const called = new Set(g.called || []);
    return board
      .map((c, i) => {
        const free = c.n === null;
        const stamped = c.s || pendingStamp.has(i);
        const pick = m === "play" && mode === "wild" && !stamped;
        const cls = ["bg-cell", free ? "free" : "", stamped ? "stamped" : "", c.w ? "wild" : "", pick ? "pick" : "", m === "deal" && sel === i ? "sel" : ""].join(" ");
        const label = free ? "★" : c.n;
        return `<button type="button" class="${cls}" data-cell="${i}" ${m === "view" ? "disabled" : ""}
          aria-label="${free ? "中間 FREE" : c.n + (c.w ? " 外卡章" : stamped ? " 已蓋章" : called.has(c.n) ? " 已叫到" : "")}">
          <span class="n">${label}</span>${stamped && !free ? `<span class="stamp" aria-hidden="true">${c.w ? "⭐" : ""}</span>` : ""}</button>`;
      })
      .join("");
  }

  function boardHtml(g, m) {
    return `<div class="bg-board ${m}" id="bgBoard" data-mode="${m}">${cellsHtml(g, m)}</div>`;
  }

  function recentHtml(g) {
    const called = g.called || [];
    if (!called.length) return `<div class="bg-recent muted">還沒有叫號</div>`;
    const last = called.slice(-6).reverse();
    return `<div class="bg-recent"><span class="lb">已叫</span>${last
      .map((n, i) => `<span class="ball ${i === 0 ? "now" : ""}">${n}</span>`)
      .join("")}<span class="muted cnt">共 ${called.length} 個</span></div>`;
  }

  const cardChip = (c) => `<span class="bg-card-ic">${c.icon}</span><b>${esc(c.name)}</b>`;
  function cardBig(c, extra = "", tag = "") {
    return `<div class="bg-fcard ${extra}">${tag ? `<span class="tag">${tag}</span>` : ""}<div class="ic">${c.icon}</div><div class="nm">${esc(c.name)}</div><div class="ds">${esc(c.desc)}</div></div>`;
  }

  function handHtml(g) {
    if (!g.hand) return `<div class="bg-hand empty"><span class="lb">手牌</span><span class="muted">沒有功能牌</span></div>`;
    return `<div class="bg-hand"><span class="lb">手牌</span>${cardChip(g.hand)}<span class="muted ds">${esc(g.hand.desc)}</span></div>`;
  }

  // ---- 各階段畫面 ----
  function view(g, ctx) {
    board = (g.board || []).map((c) => ({ ...c }));
    pendingStamp = new Set();
    statusKey = sheetKey = handKey = null;
    if (g.spectator) {
      return `${ctx.meBar()}
        <div class="ph-main">
          <div class="card stage-card wait-card pop"><div class="huge">🍿</div><div class="big-text">這局你當觀眾</div>
            <div class="muted" style="font-weight:700">賓果已經開始了，看大螢幕一起緊張！<br><b style="color:var(--text)">下一局就能一起玩</b></div></div>
          ${ctx.reactCard(false)}
        </div>${ctx.pausedHtml(g)}`;
    }
    if (g.phase === "deal") {
      return `${ctx.meBar(`<span class="timer-pill" id="cd"></span>`)}
        <div class="ph-main top bg-main">
          <div class="bg-head"><b>排好你的盤面</b><span class="muted">點兩格互換，或按住拖曳</span></div>
          ${boardHtml(g, g.ready ? "view" : "deal")}
          ${g.hand ? `<div id="bgHand">${handHtml(g)}</div>` : ""}
          <div class="muted bg-ready" id="readyLine"></div>
        </div>
        <div class="ph-foot"><div class="row">
          ${g.ready
            ? `<button class="btn big secondary" data-bg="unready" style="flex:1">↩ 取消確認，再改一下</button>`
            : `<button class="btn blue" data-bg="shuffle" style="flex:1">🔀 隨機</button>
               <button class="btn big go" data-bg="ready" style="flex:2">✓ 確認</button>`}
        </div></div>${ctx.pausedHtml(g)}`;
    }
    if (g.phase === "turn") {
      return `${ctx.meBar(g.listeningMe ? `<span class="pill bg-listen">🔥 聽牌</span>` : "")}
        <div class="card bg-status" id="bgStatus"></div>
        <div class="ph-main top bg-main">
          <div class="bg-board-wrap">${boardHtml(g, "play")}<div class="bg-lock hidden" id="bgLock">🔒 <span id="lockSec">3</span> 秒</div></div>
          <div id="bgRecent">${recentHtml(g)}</div>
          <div id="bgHand"></div>
        </div>
        <div class="ph-foot">${g.canBingo
          ? `<button class="btn big go bg-bingo" data-bg="bingo">🎉 賓果！</button>`
          : `<div class="tip">號碼叫到就點自己盤上那一格蓋章；按錯會鎖 3 秒</div>`}</div>
        <div id="bgSheet"></div>
        ${ctx.pausedHtml(g)}`;
    }
    if (g.phase === "final") {
      const w = g.winner;
      const head = g.won
        ? `<div class="result-card ok pop"><div class="mark">🎉</div><div class="big-text">賓果！你贏了</div><div class="score">+${g.winScore}</div><div class="rt">已加進房間總分</div></div>`
        : w
          ? `<div class="card stage-card wait-card pop"><div class="huge">${esc(w.avatar)}</div><div class="big-text">${esc(w.name)} 賓果了！</div>
              <div class="muted" style="font-weight:700">下一局換你連線！</div></div>`
          : `<div class="card stage-card wait-card pop"><div class="huge">🏁</div><div class="big-text">這局結束了</div></div>`;
      return `${ctx.meBar()}
        <div class="ph-main top bg-main">${head}
          <div class="bg-mini">${boardHtml(g, "view")}</div>
          ${ctx.reactCard(false)}
        </div>
        <div class="ph-foot"><div class="muted" style="font-weight:700">等待主持人開始下一局…</div></div>`;
    }
    return "";
  }

  // 畫面 key：只有這些變了才整頁重畫；盤面、狀態列、手牌、選擇面板在 update 裡就地更新
  function key(g) {
    if (g.spectator) return `spec:${g.phase}:${g.paused}`;
    if (g.phase === "deal") return `deal:${g.ready}:${g.paused}`;
    if (g.phase === "turn") return `turn:${g.canBingo}:${g.listeningMe}:${g.paused}`;
    return `${g.phase}:${g.won}`;
  }

  function whoHtml(p) {
    return `<span class="av">${esc(p.avatar)}</span><b>${esc(p.name)}</b>`;
  }

  function callsHtml(g) {
    const ns = g.lastCalls && g.lastCalls.length ? g.lastCalls : [g.lastCall.n];
    return ns.map((n, i) => `<span class="ball big pop" style="animation-delay:${i * 0.12}s">${n}</span>`).join("");
  }

  function statusHtml(g) {
    const cur = g.current;
    const me = g.myTurn;
    if (g.step === "empty") return `<div class="bg-st"><b>號碼全部叫完了！</b><span class="muted">有連線的人快按「賓果！」</span></div>`;
    if (g.step === "draw" && me) {
      return `<button class="btn big go bg-draw" data-bg="draw">🎱 輪到你！抽牌 <span class="timer-pill" id="stCd"></span></button>`;
    }
    if (g.step === "draw" && cur) return `<div class="bg-st">${whoHtml(cur)}<span>抽牌中</span><span class="timer-pill" id="stCd"></span></div>`;
    if (g.step === "forfeit" && cur) return `<div class="bg-st">${whoHtml(cur)}<b>棄權</b><span class="muted">換下一位</span></div>`;
    if (g.step === "choose" && cur) {
      if (me) return `<div class="bg-st"><b>🃏 抽到功能牌！</b><span class="muted">在下面選擇</span><span class="timer-pill" id="stCd"></span></div>`;
      const what = g.fnNote && g.fnNote.tycoon ? "💰 抽到大富豪，選號中" : "🃏 抽到一張功能牌，選擇中";
      return `<div class="bg-st">${whoHtml(cur)}<span>${what}</span><span class="timer-pill" id="stCd"></span></div>`;
    }
    if (g.step === "reveal" && g.lastCall) {
      const u = g.used && g.used.kind === "callNum" ? `用 ${g.used.icon} ${esc(g.used.name)} 叫了` : "抽到";
      return `<div class="bg-st call">${callsHtml(g)}<span><b>${esc(g.lastCall.name)}</b> ${u}</span></div>`;
    }
    if (g.step === "action" && me) {
      if (mode === "wild") {
        return `<div class="bg-st"><b>⭐ 點盤上一格蓋外卡章</b><span class="timer-pill" id="stCd"></span>
          <button class="btn small secondary" data-bg="cancelUse">取消</button></div>`;
      }
      if (g.canUse) {
        return `<div class="bg-act"><div class="bg-st"><b>行動階段</b><span class="muted">要用手牌嗎？</span><span class="timer-pill" id="stCd"></span></div>
          <div class="row"><button class="btn go" data-bg="use" style="flex:2">${g.hand.icon} 使用「${esc(g.hand.name)}」</button>
          <button class="btn secondary" data-bg="endAction" style="flex:1">結束回合</button></div></div>`;
      }
      return `<div class="bg-st"><b>行動階段</b><span class="muted">${g.hand ? "這張牌現在不能用" : "沒有可用的牌"}</span><span class="timer-pill" id="stCd"></span>
        <button class="btn small secondary" data-bg="endAction">結束回合</button></div>`;
    }
    if (g.step === "action" && cur) return `<div class="bg-st">${whoHtml(cur)}<span class="muted">行動中…</span></div>`;
    if (g.step === "used" && g.used) {
      return `<div class="bg-st">${whoHtml(g.used.by)}<span>使用了</span>${cardChip(g.used)}</div>`;
    }
    return `<div class="bg-st muted">準備中…</div>`;
  }

  // 底部面板：輪到自己要做的選擇、指定數字選號、預言結果
  function sheetHtml(g) {
    const p = g.pending;
    if (p && p.type === "keep") {
      return `<div class="bg-sheet-in"><div class="bg-sh-head"><b>抽到功能牌！</b><span class="timer-pill" id="shCd"></span></div>
        ${cardBig(p.card, "pop")}
        <div class="muted tip">保留：放進手牌，再補抽一個號碼。捨棄：改成從 3 個號碼裡選 1 個叫號。</div>
        <div class="row"><button class="btn big go" data-choose="keep" style="flex:1">✋ 保留</button>
        <button class="btn big secondary" data-choose="discard" style="flex:1">🗑️ 捨棄，三選一</button></div></div>`;
    }
    if (p && p.type === "conflict") {
      return `<div class="bg-sheet-in"><div class="bg-sh-head"><b>手牌只能放 1 張</b><span class="timer-pill" id="shCd"></span></div>
        <div class="bg-vs">${cardBig(p.old, "", "手上")}<span class="vs">VS</span>${cardBig(p.card, "pop", "新抽到")}</div>
        <div class="muted tip">留新的：舊牌丟掉，補抽一個號碼。留舊的：新牌丟掉，改成三選一。時間到會留舊的。</div>
        <div class="row"><button class="btn big secondary" data-choose="keepOld" style="flex:1">留舊的 ${p.old.icon}</button>
        <button class="btn big go" data-choose="keepNew" style="flex:1">留新的 ${p.card.icon}</button></div></div>`;
    }
    if (p && p.type === "pick3") {
      return `<div class="bg-sheet-in"><div class="bg-sh-head"><b>選一個號碼叫號</b><span class="timer-pill" id="shCd"></span></div>
        <div class="bg-pick">${p.nums.map((n) => `<button class="bg-pball ${onBoard(n) ? "mine" : ""}" data-pick="${n}">${n}</button>`).join("")}</div>
        <div class="muted tip">有圈起來的是你盤上的號碼；時間到會隨機選一個</div></div>`;
    }
    if (p && p.type === "tycoon") {
      const k = p.k;
      return `<div class="bg-sheet-in"><div class="bg-sh-head"><b>💰 大富豪！選 ${k} 個叫號</b><span class="timer-pill" id="shCd"></span></div>
        <div class="bg-pick five">${p.nums
          .map((n) => `<button class="bg-pball ${onBoard(n) ? "mine" : ""} ${tyPicks.has(n) ? "on" : ""}" data-ty="${n}">${n}</button>`)
          .join("")}</div>
        <button class="btn big go" data-choose="tycoon" ${tyPicks.size === k ? "" : "disabled"} style="width:100%">確定（${tyPicks.size}/${k}）</button>
        <div class="muted tip">選完還會再補抽一個號碼；時間到會隨機選</div></div>`;
    }
    if (g.step === "action" && g.myTurn && mode === "callNum") {
      const called = new Set(g.called || []);
      let h = "";
      for (let n = 1; n <= 75; n++) {
        h += called.has(n) ? `<span class="off">${n}</span>` : `<button class="${onBoard(n) ? "mine" : ""}" data-num="${n}">${n}</button>`;
      }
      return `<div class="bg-sheet-in"><div class="bg-sh-head"><b>🎯 指定一個號碼</b><span class="timer-pill" id="shCd"></span></div>
        <div class="bg-numgrid">${h}</div>
        <div class="row"><span class="muted tip" style="flex:1">有圈起來的是你盤上的號碼</span><button class="btn secondary" data-bg="cancelUse">取消</button></div></div>`;
    }
    if (g.prophecy) {
      return `<div class="bg-sheet-in"><div class="bg-sh-head"><b>🔮 牌堆最上面 3 張</b><span class="timer-pill" id="shCd"></span></div>
        <div class="bg-proph">${g.prophecy
          .map((c, i) => `<div class="bg-pc pop" style="animation-delay:${i * 0.15}s"><span class="ord">${i + 1}</span>${
            c.n ? `<span class="ball big ${onBoard(c.n) ? "mine" : ""}">${c.n}</span>` : `<span class="bg-card-ic big">${c.fn.icon}</span><span class="nm">${esc(c.fn.name)}</span>`
          }</div>`)
          .join("")}</div>
        <div class="muted tip">第 1 張是下一位抽到的；只有你看得到</div></div>`;
    }
    return "";
  }
  const onBoard = (n) => board.some((c) => c.n === n);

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

  function renderBoard(g) {
    const el = document.getElementById("bgBoard");
    if (el) {
      el.innerHTML = cellsHtml(g, el.dataset.mode);
      el.classList.toggle("picking", mode === "wild");
    }
  }

  function update(g, changed, ctx) {
    if (g.spectator) return;
    // 用牌模式只在「自己的行動階段、牌能用」時有效
    if (!(g.phase === "turn" && g.step === "action" && g.myTurn && g.canUse)) mode = null;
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
      if (rl) rl.textContent = g.ready ? `✓ 已確認，等其他人（${g.readyCount}/${g.total}）` : `已確認 ${g.readyCount}/${g.total} 人 · 時間到會用現在的排列開始`;
      if (changed) bindDrag(ctx);
      return;
    }
    if (g.phase === "turn") {
      const pk = g.pending ? `${g.pending.type}:${(g.pending.nums || []).join(",")}` : "";
      const sk = `${g.step}:${g.round}:${g.current && g.current.id}:${g.myTurn}:${g.canUse}:${mode}:${g.used && g.used.kind}:${pk}`;
      if (sk !== statusKey) {
        statusKey = sk;
        sent = false;
        const st = document.getElementById("bgStatus");
        if (st) st.innerHTML = statusHtml(g);
        if (g.step === "draw" && g.myTurn && ctx.firstTime("turn:" + g.round + ":" + g.current.id)) fx.vibrate([30, 40, 30]);
        if (g.step === "choose" && g.myTurn) fx.vibrate([30, 40, 30]);
      }
      ctx.setDue(document.getElementById("stCd"), g);
      // 底部面板
      const shk = `${pk}:${[...tyPicks].join(",")}:${g.step === "action" && g.myTurn ? mode : ""}:${g.prophecy ? g.prophecy.map((c) => c.n || c.fn.kind).join(",") : ""}:${g.step === "action" ? (g.called || []).length : ""}`;
      if (shk !== sheetKey) {
        sheetKey = shk;
        const sh = document.getElementById("bgSheet");
        if (sh) {
          const h = sheetHtml(g);
          sh.className = h ? "bg-sheet pb-safe" : "";
          sh.innerHTML = h;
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
          if (g.hand) fx.restart(hd.firstElementChild, "pop");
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
      el.innerHTML = cellsHtml(g, "deal");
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
    const nb = e.target.closest("[data-num]");
    if (nb && mode === "callNum") {
      mode = null;
      sendOnce(ctx, "use", { n: Number(nb.dataset.num) });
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
      } else if (a === "use" && g.canUse && g.hand) {
        // 外卡、指定數字要先選位置／號碼；預言、連抽直接用
        if (g.hand.kind === "wild" || g.hand.kind === "callNum") {
          mode = g.hand.kind;
          refresh(ctx);
        } else sendOnce(ctx, "use", {});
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
        b.textContent = "驗證中…";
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
      if (localLock > PG.serverNow()) {
        fx.restart(document.getElementById("bgLock"), "shake");
        return true;
      }
      ctx.send("stamp", { i });
      if ((g.called || []).includes(cell.n)) {
        // 按對：立刻蓋章（不等伺服器）；iPhone 不能震動，用動畫提示
        pendingStamp.add(i);
        c.classList.add("stamped");
        c.insertAdjacentHTML("beforeend", `<span class="stamp" aria-hidden="true"></span>`);
        fx.restart(c, "pop");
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
