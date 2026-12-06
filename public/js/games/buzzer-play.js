// 按鈴搶答：手機畫面。由 play.js 在遊戲開始時才載入，登記到 PG.games["buzzer:play"]。
// 手機只有一顆大按鈕；平板在主持人手上、玩家看不到，所以「誰在回答」「判定結果」手機也要顯示。
(function () {
  const { esc, t } = PG;
  const pName = (p) => (p.left ? t("common.leftPlayer") : p.name);
  let sentRound = 0; // 自己已經按下、伺服器還沒回的那一題（避免連按、立刻給回饋）

  function key(g) {
    const sent = sentRound === g.round && g.me === "canBuzz";
    const r = g.lastResult;
    return [g.phase, g.round, g.me, g.myPos, g.current ? g.current.id : "", g.paused, sent, r ? `${r.round}:${r.id || "skip"}:${r.correct}` : ""].join(":");
  }

  function resultLine(g) {
    const r = g.lastResult;
    if (!r || r.round !== g.round) return "";
    if (r.skip) return `<div class="bz-res skip">${t("buzzer.res.skip")}</div>`;
    const name = esc(pName(r));
    if (r.correct) return `<div class="bz-res ok">${esc(r.avatar)} ${t("buzzer.res.right", { name, n: r.delta })}</div>`;
    return `<div class="bz-res bad">${esc(r.avatar)} ${r.delta ? t("buzzer.res.wrongMinus", { name, n: r.delta }) : t("buzzer.res.wrong", { name })}</div>`;
  }
  const nowLine = (g) => (g.current ? `<div class="bz-now"><span class="avatar">${esc(g.current.avatar)}</span>${t("buzzer.ph.nowAnswering", { name: esc(pName(g.current)) })}</div>` : "");
  const rankLine = (g) => `<div class="muted bz-rank">${t("buzzer.ph.rank", { rank: g.sessionRank || "-", score: g.sessionScore })}</div>`;

  function view(g, ctx) {
    const top = ctx.meBar(ctx.ptsPill(g.sessionScore));
    if (g.phase === "final") {
      const pod = g.podium || [];
      return `${top}<div class="ph-main"><div class="card stage-card wait-card pop">
          <div class="huge">🏆</div><div class="big-text">${t("buzzer.ph.final")}</div>
          <div class="big-text">${t("buzzer.ph.finalRank", { rank: g.sessionRank || "-" })}</div>
          <div class="bz-pod">${pod.map((p, i) => `<div><b>${["🥇", "🥈", "🥉"][i]}</b> ${esc(p.avatar)} ${esc(p.name)} <span class="muted">${p.score}</span></div>`).join("")}</div>
        </div>${ctx.reactCard(true)}</div>${ctx.pausedHtml(g)}`;
    }
    let body;
    if (g.me === "canBuzz") {
      const sent = sentRound === g.round;
      body = `${nowLine(g)}${resultLine(g)}
        <button class="bz-btn ${sent ? "sent" : ""}" data-bz="buzz" ${sent ? "disabled" : ""}>${sent ? t("buzzer.ph.sent") : t("buzzer.ph.press")}</button>`;
    } else if (g.me === "answering") {
      body = `<div class="card stage-card bz-turn pop"><div class="huge">🎤</div><div class="big-text">${t("buzzer.ph.yourTurn")}</div>
        <div class="muted">${t("buzzer.ph.yourTurnDesc")}</div><span class="bz-cd hidden" id="bzCd"></span></div>`;
    } else if (g.me === "queued") {
      body = `${nowLine(g)}<div class="card stage-card wait-card pop"><div class="huge">⏳</div><div class="big-text">${t("buzzer.ph.queued", { n: g.myPos || "-" })}</div>
        <div class="muted">${t("buzzer.ph.queuedDesc")}</div></div>`;
    } else if (g.me === "out") {
      body = `${nowLine(g)}<div class="card stage-card wait-card"><div class="huge">🙈</div><div class="big-text">${t("buzzer.ph.out")}</div>
        <div class="muted">${t("buzzer.ph.outDesc")}</div></div>`;
    } else {
      body = `${resultLine(g)}<div class="card stage-card wait-card"><div class="huge">🔔</div><div class="big-text">${t("buzzer.ph.wait")}</div>
        <div class="muted">${t("buzzer.ph.waitDesc")}</div></div>
        <button class="bz-btn" disabled>${t("buzzer.ph.press")}</button>`;
    }
    return `${top}<div class="ph-main bz-ph">${body}${rankLine(g)}</div>${ctx.pausedHtml(g)}`;
  }

  function update(g, changed, ctx) {
    const cd = document.getElementById("bzCd");
    if (cd) {
      cd.classList.toggle("hidden", !g.answerDue);
      if (g.answerDue) cd.dataset.due = g.answerDue;
      else delete cd.dataset.due;
    }
    if (!changed) return;
    // 震動：按鈕亮起、輪到自己
    if (g.me === "canBuzz" && ctx.firstTime(`bz:open:${g.round}`)) ctx.fx.vibrate(60);
    if (g.me === "answering" && ctx.firstTime(`bz:turn:${g.round}`)) ctx.fx.vibrate([80, 60, 80]);
  }

  function onClick(e, ctx) {
    const el = e.target.closest("[data-bz]");
    if (!el) return false;
    const g = ctx.state && ctx.state.game;
    if (el.disabled || !g || g.me !== "canBuzz" || g.paused || sentRound === g.round) return true;
    sentRound = g.round;
    ctx.fx.vibrate(40);
    ctx.send("buzz", { round: g.round });
    ctx.rerender();
    return true;
  }

  PG.games["buzzer:play"] = { key, view, update, onClick };
})();
