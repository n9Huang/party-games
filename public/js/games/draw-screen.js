// 我畫你猜：平板（大螢幕那台）畫面。由 screen.js 在遊戲開始時才載入，登記到 PG.games["draw:screen"]。
// 平板就是畫板：畫家拿著畫，大家看平板（或接出去的電視）。題目文字只出現在畫家手機上，平板不顯示答案。
// 筆畫只存在這台平板（不經過伺服器）；重新整理時從 sessionStorage 補回這一回合的圖。
(function () {
  const { esc, t } = PG;
  const lvName = (lv) => ({ easy: t("draw.level.easy"), medium: t("draw.level.medium"), hard: t("draw.level.hard") })[lv] || "";
  const W = 1000;
  const H = 640;
  const PEN = 6;
  const ERASER = 28;
  const POD_DELAY = { 3: 0, 2: 0.6, 1: 1.2 };
  const pName = (p) => (p && p.left ? t("common.leftPlayer") : p ? p.name : "");
  const isZh = PG.lang === "zh-TW";
  const L = (o) => (o ? (isZh ? o.zh : o.en) || o.zh : "");
  const L2 = (o) => (o ? (isZh ? o.en : o.zh) : "");
  let ctxRef = null;

  // ---- 畫布 ----
  let pad = null; // { canvas, g2d, strokes, cur, color, width, round }
  const storeKey = (round) => "pg:draw:strokes:" + round;
  const colors = () => {
    const cs = getComputedStyle(document.documentElement);
    return ["--draw-c1", "--draw-c2", "--draw-c3", "--draw-c4", "--draw-c5"].map((v) => cs.getPropertyValue(v).trim());
  };
  const paper = () => getComputedStyle(document.documentElement).getPropertyValue("--draw-paper").trim();

  function line(g2d, s) {
    g2d.strokeStyle = s.c;
    g2d.lineWidth = s.w;
    g2d.lineCap = "round";
    g2d.lineJoin = "round";
    g2d.beginPath();
    const p = s.p;
    g2d.moveTo(p[0], p[1]);
    if (p.length === 2) g2d.lineTo(p[0] + 0.1, p[1]);
    for (let i = 2; i < p.length; i += 2) g2d.lineTo(p[i], p[i + 1]);
    g2d.stroke();
  }
  function redraw() {
    const { g2d, strokes } = pad;
    g2d.fillStyle = paper();
    g2d.fillRect(0, 0, W, H);
    strokes.forEach((s) => line(g2d, s));
  }
  function save() {
    try {
      sessionStorage.setItem(storeKey(pad.round), JSON.stringify(pad.strokes));
    } catch (e) {}
  }
  function initPad(g) {
    const canvas = document.getElementById("drCanvas");
    if (!canvas) return;
    let strokes = [];
    try {
      strokes = JSON.parse(sessionStorage.getItem(storeKey(g.round)) || "[]");
    } catch (e) {}
    const c = colors();
    pad = { canvas, g2d: canvas.getContext("2d"), strokes, cur: null, color: c[0], width: PEN, round: g.round };
    redraw();
    const pt = (e) => {
      const r = canvas.getBoundingClientRect();
      return [Math.round(((e.clientX - r.left) / r.width) * W), Math.round(((e.clientY - r.top) / r.height) * H)];
    };
    canvas.addEventListener("pointerdown", (e) => {
      const g2 = ctxRef && ctxRef.state.game;
      if (!g2 || g2.paused || g2.phase !== "drawing") return;
      e.preventDefault();
      canvas.setPointerCapture(e.pointerId);
      pad.cur = { c: pad.color, w: pad.width, p: pt(e) };
      line(pad.g2d, pad.cur);
    });
    canvas.addEventListener("pointermove", (e) => {
      if (!pad.cur) return;
      e.preventDefault();
      const p = pad.cur.p;
      const [x, y] = pt(e);
      const g2d = pad.g2d;
      g2d.strokeStyle = pad.cur.c;
      g2d.lineWidth = pad.cur.w;
      g2d.lineCap = "round";
      g2d.beginPath();
      g2d.moveTo(p[p.length - 2], p[p.length - 1]);
      g2d.lineTo(x, y);
      g2d.stroke();
      p.push(x, y);
    });
    const end = () => {
      if (!pad.cur) return;
      pad.strokes.push(pad.cur);
      pad.cur = null;
      save();
    };
    canvas.addEventListener("pointerup", end);
    canvas.addEventListener("pointercancel", end);
    canvas.addEventListener("lostpointercapture", end);
  }

  function tools() {
    const c = colors();
    return `<div class="dr-tools">
      ${c.map((col, i) => `<button class="dr-pen ${i === 0 ? "on" : ""}" data-dr-pen="${i}" style="--pen:var(--draw-c${i + 1})" aria-label="${esc(t("draw.pen", { n: i + 1 }))}"></button>`).join("")}
      <button class="dr-pen dr-eraser" data-dr-pen="eraser" aria-label="${esc(t("draw.eraser"))}">🧽</button>
      <button class="dr-pen dr-clear" data-dr="clear" aria-label="${esc(t("draw.clear"))}">🗑️</button>
    </div>`;
  }

  // ---- 畫面 ----
  function key(g) {
    if (g.phase === "final") return "final";
    if (g.phase === "drawing") return "drawing:" + g.round; // 畫的時候不能重畫 DOM（畫布會不見）
    return `${g.phase}:${g.round}:${g.drawer ? g.drawer.id : ""}`;
  }

  const levelPill = (g) => (g.level ? `<span class="dr-lv lv-${g.level}">${lvName(g.level)}</span>` : "");
  const roundPill = (g) => `<span class="dr-round">${t("draw.round", { n: g.round, total: g.totalRounds })}</span>`;
  const board = () => `<div class="card dr-board"><div class="dr-h">${t("draw.board")}</div><div id="drBoard"></div></div>`;
  const skipBtn = () => `<button class="btn small secondary" data-dr="skip">${t("draw.skip")}</button>`;

  function stageHtml(g, ctx) {
    const d = g.drawer;
    if (g.phase === "select") {
      return `<div class="dr-main">
        ${roundPill(g)}
        <div class="big-icon">🎨</div>
        <h1 class="title">${t("draw.selectTitle")}${ctx.t2("draw.selectTitle")}</h1>
        <div class="muted dr-tip">${t("draw.selectTip")}</div>
        <div id="drPriority" class="dr-priority"></div>
      </div>`;
    }
    if (g.phase === "pick") {
      return `<div class="dr-main">
        ${roundPill(g)}
        <div class="dr-who pop"><span class="avatar">${esc(d.avatar)}</span><b>${esc(pName(d))}</b></div>
        <h1 class="title">${t("draw.picking")}</h1>
        <div class="muted dr-tip">${t("draw.pickingTip")}</div>
        ${skipBtn()}
      </div>`;
    }
    if (g.phase === "ready") {
      return `<div class="dr-main">
        ${roundPill(g)}
        <div class="dr-who pop"><span class="avatar">${esc(d.avatar)}</span><b>${esc(pName(d))}</b></div>
        <div class="dr-cat">${levelPill(g)} ${esc(L(g.cat))}</div>
        <button class="dr-start" data-dr="start">${t("draw.start")}</button>
        <div class="muted dr-tip">${t("draw.readyTip", { name: esc(pName(d)) })}</div>
        ${skipBtn()}
      </div>`;
    }
    // reveal
    const ans = g.options[g.answer];
    const rows = (g.results || [])
      .map((r) => `<div class="dr-res ${r.correct ? "ok" : "bad"}"><span class="avatar">${esc(r.avatar)}</span><b>${esc(pName(r))}</b>
        <span class="muted">${r.correct ? "✓" : "✕"}</span><span class="sc ${r.score >= 0 ? "score-pos" : "score-neg"}">${r.score > 0 ? "+" : ""}${r.score}</span></div>`)
      .join("");
    const dr = g.drawerResult;
    return `<div class="dr-main reveal">
      ${roundPill(g)}
      <div class="dr-cat">${levelPill(g)} ${esc(L(g.cat))}</div>
      <div class="dr-answer pop"><div class="lb">${t("draw.answerIs")}</div><div class="w">${esc(L(ans))}</div>
        ${L2(ans) && L2(ans) !== L(ans) ? `<div class="w2">${esc(L2(ans))}</div>` : ""}</div>
      ${dr ? `<div class="dr-drawer-sc">🎨 ${esc(dr.avatar)} ${t("draw.drawerGot", { name: esc(pName(dr)), n: dr.score })}</div>` : ""}
      <div class="dr-results">${rows || `<div class="muted">${t("draw.nobody")}</div>`}</div>
    </div>`;
  }

  function html(g, ctx) {
    if (g.phase === "final") {
      const lb = g.leaderboard || [];
      const pod = (p, n) =>
        p
          ? `<div class="pod p${n}" style="--d:${POD_DELAY[n]}s"><span class="avatar">${esc(p.avatar)}</span><span class="nm">${esc(p.name)}</span>
              <span class="pod-sc ${p.score >= 0 ? "score-pos" : "score-neg"}" style="font-size:1.4rem">${p.score}</span><div class="block">${n}</div></div>`
          : `<div class="pod"></div>`;
      return `
        <section class="stage center">
          <h1 class="title">🏆 ${t("draw.finalTitle")}${ctx.t2("draw.finalTitle")}</h1>
          <div class="podium">${pod(lb[1], 2)}${pod(lb[0], 1)}${pod(lb[2], 3)}</div>
          <div class="final-rest stagger" style="--d:1.8s">${lb
            .slice(3)
            .map((p, i) => `<span><b>${i + 4}.</b> ${esc(p.avatar)} ${esc(p.name)} <span class="muted">${p.score}</span></span>`)
            .join("")}</div>
          <div class="final-actions">
            <button class="btn big" data-action="again">🔁 ${t("common.playAgain")}</button>
            <button class="btn big secondary" data-action="lobby">${t("common.backLobby")}</button>
          </div>
        </section>`;
    }
    if (g.phase === "drawing") {
      const d = g.drawer;
      return `
        <section class="stage dr-stage drawing">
          <div class="dr-top">
            ${roundPill(g)}
            <span class="dr-cat">${levelPill(g)} ${esc(L(g.cat))}</span>
            <span class="dr-by">${t("draw.drawing", { name: esc(pName(d)) })}</span>
            <span class="dr-count" id="drCount"></span>
            <span class="dr-cd" id="drCd"></span>
          </div>
          <div class="dr-paper-wrap">
            ${tools()}
            <div class="dr-paper"><canvas id="drCanvas" width="${W}" height="${H}"></canvas></div>
          </div>
          <div class="dr-bottom">${skipBtn()}</div>
        </section>`;
    }
    return `<section class="stage dr-stage"><div class="dr-left">${stageHtml(g, ctx)}</div>${board()}</section>`;
  }

  function enter(g, ctx) {
    ctxRef = ctx;
    if (g.phase === "drawing") {
      initPad(g);
      sfx("go", ctx, "draw:" + g.round);
    } else pad = null;
    if (g.phase === "select") {
      // 舊回合的圖用不到了
      try {
        Object.keys(sessionStorage).filter((k) => k.startsWith("pg:draw:strokes:")).forEach((k) => sessionStorage.removeItem(k));
      } catch (e) {}
    }
  }

  function sfx(name, ctx, k) {
    if (PG.sfx && ctx.firstTime("dr:sfx:" + k)) PG.sfx.play(name);
  }

  function update(g, ctx) {
    ctxRef = ctx;
    if (g.phase === "final") return;
    const b = document.getElementById("drBoard");
    if (b) {
      b.innerHTML = (g.leaderboard || [])
        .map((p, i) => `<div class="dr-row ${g.drawer && g.drawer.id === p.id ? "now" : ""}"><i>${i + 1}</i><span class="avatar">${esc(p.avatar)}</span><b>${esc(p.name)}</b>
          ${p.delta ? `<span class="dl ${p.delta > 0 ? "score-pos" : "score-neg"}">${p.delta > 0 ? "+" : ""}${p.delta}</span>` : ""}<span class="sc ${p.score < 0 ? "score-neg" : ""}">${p.score}</span></div>`)
        .join("");
    }
    const pr = document.getElementById("drPriority");
    if (pr) {
      const until = g.priorityUntil;
      pr.innerHTML =
        g.priority && until > PG.serverNow()
          ? `<div class="muted">${t("draw.priority")} <b class="num" data-due="${until}"></b></div>
             <div class="dr-pri-list">${g.priority.map((p) => `<span>${esc(p.avatar)} ${esc(p.name)}</span>`).join("")}</div>`
          : `<div class="dr-open">${t("draw.openAll")}</div>`;
    }
    const cd = document.getElementById("drCd");
    if (cd) ctx.setDue(cd, g);
    const cnt = document.getElementById("drCount");
    if (cnt) cnt.textContent = t("draw.doneN", { n: g.doneCount, total: g.guesserCount });
    if (g.phase === "reveal") sfx("right", ctx, "reveal:" + g.round);
  }

  function speak(g, ctx) {
    if (!ctx.state.room.voice) return;
    if (g.phase === "reveal" && ctx.firstTime("dr:say:" + g.round)) ctx.speech.speak(t("draw.say.answer", { a: L(g.options[g.answer]) }), undefined, "excited");
    else if (g.phase === "select" && ctx.firstTime("dr:say:sel:" + g.round)) ctx.speech.speak(t("draw.say.select"), undefined, "excited");
  }

  function nextLabel(g) {
    if (g.phase === "drawing") return t("draw.hostReveal");
    if (g.phase === "reveal") return g.lastRound ? t("host.results") : t("draw.hostNext");
    return null;
  }

  document.addEventListener("click", (e) => {
    if (!ctxRef) return;
    const pen = e.target.closest("[data-dr-pen]");
    if (pen && pad) {
      document.querySelectorAll(".dr-pen").forEach((x) => x.classList.toggle("on", x === pen));
      if (pen.dataset.drPen === "eraser") {
        pad.color = paper();
        pad.width = ERASER;
      } else {
        pad.color = colors()[Number(pen.dataset.drPen)];
        pad.width = PEN;
      }
      return;
    }
    const el = e.target.closest("[data-dr]");
    if (!el || el.disabled) return;
    const a = el.dataset.dr;
    if (PG.sfx) PG.sfx.unlock();
    if (a === "clear") {
      if (pad && confirm(t("draw.confirmClear"))) {
        pad.strokes = [];
        save();
        redraw();
      }
    } else if (a === "skip") {
      if (confirm(t("draw.confirmSkip"))) ctxRef.cmd("game", { type: "skip" });
    } else if (a === "start") {
      ctxRef.speech.unlock && ctxRef.speech.unlock();
      ctxRef.cmd("game", { type: "start" });
    }
  });

  PG.games["draw:screen"] = { key, html, enter, update, speak, nextLabel };
})();
