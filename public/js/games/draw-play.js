// 我畫你猜：手機畫面。由 play.js 在遊戲開始時才載入，登記到 PG.games["draw:play"]。
// 手機只負責：搶當畫家、畫家選題（看得到答案）、其他人四選一猜。畫畫在平板上。
// 選項和分類照「這支手機的語言」顯示（題庫每個詞都有中英）。
(function () {
  const { esc, t } = PG;
  const lvName = (lv) => ({ easy: t("draw.level.easy"), medium: t("draw.level.medium"), hard: t("draw.level.hard") })[lv] || "";
  const isZh = PG.lang === "zh-TW";
  const L = (o) => (o ? (isZh ? o.zh : o.en) || o.zh : "");
  const pName = (p) => (p && p.left ? t("common.leftPlayer") : p ? p.name : "");
  const MULT = { easy: 1, medium: 1.5, hard: 2 };
  let sentClaim = 0; // 已經按「我要畫」的回合
  let pending = null; // { round, idx }：剛送出、伺服器還沒回的猜測
  let unlockTimer = null;
  let gainTimer = null;

  // 跟伺服器同一條公式（只用來顯示「現在答對可得幾分」）
  function gainNow(g) {
    const t2 = Math.max(0, PG.serverNow() - g.startAt) / 1000;
    const half = g.roundMs / 2000;
    const base = t2 <= half ? 10 - (t2 / half) * 8 : 2;
    return Math.round(Math.round(base * 10) / 10 * 2 * (MULT[g.level] || 1) * 10) / 10;
  }

  function locked(g) {
    return PG.serverNow() < (g.lockUntil || 0);
  }

  function key(g) {
    const mine = (g.myGuesses || []).map((x) => x.idx + (x.correct ? "y" : "n")).join("");
    const pend = pending && pending.round === g.round ? pending.idx : "";
    return [g.phase, g.round, g.isDrawer, g.canClaim, sentClaim === g.round, g.drawer ? g.drawer.id : "", mine, pend, g.done, locked(g), g.paused, !!g.myResult].join(":");
  }

  const levelPill = (g) => (g.level ? `<span class="dr-lv lv-${g.level}">${lvName(g.level)}</span>` : "");
  const catLine = (g) => (g.cat ? `<div class="dr-cat">${levelPill(g)} ${esc(L(g.cat))}</div>` : "");
  const rankLine = (g) => `<div class="muted">${t("draw.ph.rank", { rank: g.sessionRank || "-", score: g.sessionScore })}</div>`;
  const roundLine = (g) => `<div class="muted" style="font-weight:800">${t("draw.round", { n: g.round, total: g.totalRounds })}</div>`;
  const waitCard = (icon, title, desc) =>
    `<div class="card stage-card wait-card pop"><div class="huge">${icon}</div><div class="big-text">${title}</div>${desc ? `<div class="muted">${desc}</div>` : ""}</div>`;

  function body(g) {
    const d = g.drawer;
    if (g.phase === "select") {
      if (sentClaim === g.round) return waitCard("🎨", t("draw.ph.claimSent"), "");
      if (g.canClaim) return `<button class="dr-claim" data-drp="claim">${t("draw.ph.claim")}</button><div class="muted">${t("draw.ph.claimTip")}</div>`;
      return `<button class="dr-claim" disabled>${t("draw.ph.claim")}</button>
        <div class="muted" style="font-weight:800">${t("draw.ph.waitPriority")} <b class="num" data-due="${g.priorityUntil}"></b></div>`;
    }
    if (g.phase === "pick") {
      if (!g.isDrawer) return waitCard(esc(d.avatar), t("draw.ph.picking", { name: esc(pName(d)) }), t("draw.ph.pickingDesc"));
      const cards = (g.candidates || [])
        .map(
          (c, i) => `<button class="dr-card" data-drp="pick" data-idx="${i}">
            <div class="top"><span class="dr-lv lv-${c.level}">${lvName(c.level)}</span>${esc(L(c.cat))}</div>
            <div class="w">${esc(L(c.options[c.answer]))}</div></button>`
        )
        .join("");
      return `<div class="big-text">${t("draw.ph.pickTitle")}</div><div class="muted">${t("draw.ph.pickTip")}</div><div class="dr-cards">${cards}</div>`;
    }
    if (g.phase === "ready") {
      if (!g.isDrawer) return `${catLine(g)}${waitCard(esc(d.avatar), t("draw.ph.getReady", { name: esc(pName(d)) }), t("draw.ph.getReadyDesc"))}`;
      return `<div class="card stage-card dr-mine pop"><div class="muted">${t("draw.ph.youDraw")}</div><div class="w">${esc(L(g.myAnswer))}</div>
          <div class="muted">${esc(L(g.cat))}</div></div>
        <div class="muted" style="font-weight:800">${t("draw.ph.goTablet")}</div>
        <button class="btn big go" data-drp="start">${t("draw.start")}</button>`;
    }
    if (g.phase === "drawing") {
      if (g.isDrawer)
        return `<div class="card stage-card dr-mine pop"><div class="muted">${t("draw.ph.youDraw")}</div><div class="w">${esc(L(g.myAnswer))}</div>
          <div class="muted">${esc(L(g.cat))}</div></div><div class="countdown" id="drCd"></div><div class="muted">${t("draw.ph.drawingTip")}</div>`;
      const mine = g.myGuesses || [];
      const pend = pending && pending.round === g.round ? pending.idx : null;
      const isLocked = locked(g);
      const btns = (g.options || [])
        .map((o, i) => {
          const m = mine.find((x) => x.idx === i);
          const cls = m ? (m.correct ? "right" : "wrong") : "";
          const dis = g.done || isLocked || m || pend !== null || g.paused;
          return `<button class="dr-opt ${cls}" data-drp="guess" data-idx="${i}" ${dis ? "disabled" : ""}>${esc(L(o))}</button>`;
        })
        .join("");
      let state = "";
      if (mine.some((x) => x.correct)) state = `<div class="dr-state ok">${t("draw.ph.right")}</div>`;
      else if (g.done) state = `<div class="dr-state bad">${t("draw.ph.usedUp")}</div>`;
      else if (isLocked) state = `<div class="dr-state bad">${t("draw.ph.wrongLock")}</div>`;
      else state = `<div class="dr-state dr-gain" id="drGain"></div>`;
      return `${catLine(g)}<div class="countdown" id="drCd"></div>${state}<div class="dr-opts">${btns}</div>
        ${g.done ? "" : `<div class="muted">${t("draw.ph.tries", { n: Math.max(0, 2 - mine.length) })}</div>`}`;
    }
    // reveal
    const r = g.myResult || {};
    const ans = g.options[g.answer];
    let mineHtml;
    if (r.drawer) mineHtml = `<div class="big-text">${t("draw.ph.drawerScore", { n: r.score })}</div>`;
    else if (r.missed) mineHtml = `<div class="big-text">${t("draw.ph.missed")}</div>`;
    else mineHtml = `<div class="big-text ${r.correct ? "score-pos" : "score-neg"}">${r.correct ? "✓" : "✕"} ${r.score > 0 ? "+" : ""}${r.score}</div>`;
    return `<div class="card stage-card dr-mine pop"><div class="muted">${t("draw.answerIs")}</div><div class="w">${esc(L(ans))}</div>
        <div class="muted">${esc(L(g.cat))}</div></div>${mineHtml}`;
  }

  function view(g, ctx) {
    const top = ctx.meBar(ctx.ptsPill(g.sessionScore));
    if (g.phase === "final") {
      const pod = g.podium || [];
      return `${top}<div class="ph-main"><div class="card stage-card wait-card pop">
          <div class="huge">🏆</div><div class="big-text">${t("draw.ph.final")}</div>
          <div class="big-text">${t("draw.ph.finalRank", { rank: g.sessionRank || "-" })}</div>
          <div class="dr-pod">${pod.map((p, i) => `<div><b>${["🥇", "🥈", "🥉"][i]}</b> ${esc(p.avatar)} ${esc(p.name)} <span class="muted">${p.score}</span></div>`).join("")}</div>
        </div>${ctx.reactCard(true)}</div>${ctx.pausedHtml(g)}`;
    }
    return `${top}<div class="ph-main dr-ph">${roundLine(g)}${body(g)}${rankLine(g)}</div>${ctx.pausedHtml(g)}`;
  }

  function update(g, changed, ctx) {
    // 伺服器回來了：清掉暫時的猜測
    if (pending && (pending.round !== g.round || (g.myGuesses || []).some((x) => x.idx === pending.idx))) pending = null;
    const cd = document.getElementById("drCd");
    if (cd) ctx.setDue(cd, g);
    // 鎖定時間到自動解開
    clearTimeout(unlockTimer);
    if (g.phase === "drawing" && locked(g)) unlockTimer = setTimeout(() => ctx.rerender(), Math.max(50, (g.lockUntil || 0) - PG.serverNow() + 30));
    // 「現在答對 +X」每 0.25 秒更新
    clearInterval(gainTimer);
    if (g.phase === "drawing" && !g.isDrawer && !g.paused) {
      const tick = () => {
        const el = document.getElementById("drGain");
        if (el) el.textContent = t("draw.ph.gain", { n: gainNow(g) });
      };
      tick();
      gainTimer = setInterval(tick, 250);
    }
    if (!changed) return;
    if (g.phase === "select" && g.canClaim && ctx.firstTime("dr:claim:" + g.round)) ctx.fx.vibrate(60);
    if (g.phase === "pick" && g.isDrawer && ctx.firstTime("dr:pick:" + g.round)) ctx.fx.vibrate([80, 60, 80]);
    if (g.phase === "drawing" && ctx.firstTime("dr:go:" + g.round)) ctx.fx.vibrate(60);
  }

  function onClick(e, ctx) {
    const el = e.target.closest("[data-drp]");
    if (!el) return false;
    const g = ctx.state && ctx.state.game;
    if (el.disabled || !g || g.paused) return true;
    const a = el.dataset.drp;
    if (a === "claim" && g.phase === "select" && sentClaim !== g.round) {
      sentClaim = g.round;
      ctx.fx.vibrate(40);
      ctx.send("claim", { round: g.round });
      ctx.rerender();
      // 沒搶到（別人先）：伺服器會換到選題畫面；保險起見 3 秒後解開按鈕
      setTimeout(() => {
        if (sentClaim === g.round && ctx.state.game && ctx.state.game.phase === "select") {
          sentClaim = 0;
          ctx.rerender();
        }
      }, 3000);
    } else if (a === "pick" && g.phase === "pick" && g.isDrawer) {
      ctx.fx.vibrate(40);
      ctx.send("pick", { idx: Number(el.dataset.idx) });
    } else if (a === "start" && g.phase === "ready" && g.isDrawer) {
      ctx.send("start", {});
    } else if (a === "guess" && g.phase === "drawing" && !g.isDrawer && !g.done && !locked(g)) {
      const idx = Number(el.dataset.idx);
      const p = (pending = { round: g.round, idx });
      // 伺服器沒收（例如剛好鎖定中）：2 秒後解開，不要卡住
      setTimeout(() => {
        if (pending === p) {
          pending = null;
          ctx.rerender();
        }
      }, 2000);
      ctx.fx.vibrate(40);
      ctx.send("guess", { round: g.round, idx });
      ctx.rerender();
    }
    return true;
  }

  PG.games["draw:play"] = { key, view, update, onClick };
})();
