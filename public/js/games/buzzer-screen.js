// 按鈴搶答：平板（大螢幕那台，主持人拿著）畫面。由 screen.js 在遊戲開始時才載入，登記到 PG.games["buzzer:screen"]。
// 左邊是主舞台（開始鈕／誰搶到＋判對錯／結果），右邊是排行榜；主持按鈕都在畫面上，手指好按。
(function () {
  const { esc, t } = PG;
  const POD_DELAY = { 3: 0, 2: 0.6, 1: 1.2 };
  const sec = (ms) => (ms / 1000).toFixed(2);
  const pName = (p) => (p.left ? t("common.leftPlayer") : p.name);
  let ctxRef = null;

  const sfx = (name, ctx, key) => {
    if (PG.sfx && ctx.firstTime("bz:sfx:" + key)) PG.sfx.play(name);
  };

  function key(g) {
    if (g.phase === "final") return "final";
    // 主舞台的結構只跟階段和正在回答的人有關；排隊、排行榜、人數用 update 就地更新
    return `${g.phase}:${g.round}:${g.current ? g.current.id : ""}:${g.paused}`;
  }

  function rules(g) {
    const pen = g.wrongMode === 2 ? g.points : g.wrongMode === 1 ? g.points / 2 : 0;
    return `<div class="bz-rules">
      <span class="pill">${t("buzzer.rule.points", { n: g.points })}</span>
      <span class="pill">${pen ? t("buzzer.rule.penalty", { n: pen }) : t("buzzer.rule.noPenalty")}</span>
      ${g.answerMs ? `<span class="pill">${t("buzzer.rule.time", { n: g.answerMs / 1000 })}</span>` : ""}
    </div>`;
  }

  function resultLine(g) {
    const r = g.lastResult;
    if (!r || r.round !== g.round) return "";
    if (r.skip) return `<div class="bz-res skip">${t("buzzer.res.skip")}</div>`;
    const name = esc(pName(r));
    if (r.correct) return `<div class="bz-res ok">${esc(r.avatar)} ${t("buzzer.res.right", { name, n: r.delta })}</div>`;
    return `<div class="bz-res bad">${esc(r.avatar)} ${r.delta ? t("buzzer.res.wrongMinus", { name, n: r.delta }) : t("buzzer.res.wrong", { name })}</div>`;
  }

  function stageHtml(g) {
    if (g.phase === "ready") {
      return `<div class="bz-main ready">
        <div class="bz-round">${t("buzzer.round", { n: g.round + 1 })}</div>
        <div id="bzRes">${resultLine(g)}</div>
        <button class="bz-open" data-bz="open">${t("buzzer.open")}</button>
        <div class="muted bz-tip">${t("buzzer.readyTip")}</div>
        ${g.round ? `<button class="btn secondary" data-bz="finish">${t("buzzer.finish")}</button>` : ""}
      </div>`;
    }
    if (g.phase === "open") {
      return `<div class="bz-main open">
        <div class="bz-round">${t("buzzer.round", { n: g.round })}</div>
        <div id="bzRes">${resultLine(g)}</div>
        <div class="bz-wait"><span class="bell">🔔</span><b id="bzWaitText">${t("buzzer.opened")}</b></div>
        <div class="muted bz-count" id="bzCount"></div>
        <div class="bz-judge"><button class="btn big secondary" data-bz="skip">${t("buzzer.skip")}</button></div>
      </div>`;
    }
    // answering
    const c = g.current || { name: "", avatar: "" };
    return `<div class="bz-main answering">
      <div class="bz-round">${t("buzzer.round", { n: g.round })}</div>
      <div class="bz-who pop"><span class="avatar">${esc(c.avatar)}</span>
        <div><div class="nm">${esc(pName(c))}</div><div class="muted">${t("buzzer.got")} · ${t("buzzer.reaction", { s: sec(c.reactionMs || 0) })}</div></div>
        <span class="bz-cd hidden" id="bzCd"></span></div>
      <div class="bz-judge">
        <button class="btn big go" data-bz="correct">${t("buzzer.correct")}</button>
        <button class="btn big danger" data-bz="wrong">${t("buzzer.wrong")}</button>
        <button class="btn big secondary" data-bz="skip">${t("buzzer.skip")}</button>
      </div>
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
          <h1 class="title">🏆 ${t("buzzer.finalTitle")}${ctx.t2("buzzer.finalTitle")}</h1>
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
    return `
      <section class="stage bz-stage">
        <div class="bz-left">${rules(g)}${stageHtml(g)}
          ${g.phase === "ready" ? "" : `<div class="card bz-queue"><div class="bz-h">${t("buzzer.queue")}</div><div id="bzQueue"></div></div>`}
        </div>
        <div class="card bz-board"><div class="bz-h">${t("buzzer.board")}</div><div id="bzBoard"></div></div>
      </section>`;
  }

  function enter(g, ctx) {
    ctxRef = ctx;
  }

  function update(g, ctx) {
    ctxRef = ctx;
    if (g.phase === "final") return;
    const q = document.getElementById("bzQueue");
    if (q) {
      q.innerHTML = g.queue.length
        ? g.queue.map((p, i) => `<div class="bz-q"><i>${i + (g.current ? 2 : 1)}</i><span class="avatar">${esc(p.avatar)}</span><b>${esc(pName(p))}</b><span class="muted">${t("buzzer.reaction", { s: sec(p.reactionMs) })}</span></div>`).join("")
        : `<div class="muted">${t("buzzer.noQueue")}</div>`;
    }
    const b = document.getElementById("bzBoard");
    if (b) {
      b.innerHTML = (g.leaderboard || [])
        .map((p, i) => `<div class="bz-row ${g.current && g.current.id === p.id ? "now" : ""}"><i>${i + 1}</i><span class="avatar">${esc(p.avatar)}</span><b>${esc(p.name)}</b><span class="sc ${p.score < 0 ? "score-neg" : ""}">${p.score}</span></div>`)
        .join("");
    }
    const cnt = document.getElementById("bzCount");
    if (cnt) cnt.textContent = t("buzzer.buzzedN", { n: g.buzzedCount, total: g.activeCount });
    const wt = document.getElementById("bzWaitText");
    if (wt) wt.textContent = g.collecting ? t("buzzer.someone") : t("buzzer.opened");
    const cd = document.getElementById("bzCd");
    if (cd) {
      cd.classList.toggle("hidden", !g.answerDue);
      if (g.answerDue) cd.dataset.due = g.answerDue;
      else delete cd.dataset.due;
    }
    // 音效：開始、有人搶到、判定結果（同一件事只響一次）
    if (g.phase === "open") sfx("go", ctx, "open:" + g.round);
    if (g.phase === "answering" && g.current) sfx("ring", ctx, `got:${g.round}:${g.current.id}`);
    const r = g.lastResult;
    if (r && !r.skip) sfx(r.correct ? "right" : "wrong", ctx, `res:${r.round}:${r.id}:${r.correct}`);
  }

  function speak(g, ctx) {
    if (!ctx.state.room.voice || g.phase !== "answering" || !g.current) return;
    if (ctx.firstTime(`bz:say:${g.round}:${g.current.id}`)) ctx.speech.speak(t("buzzer.say.got", { name: pName(g.current) }), undefined, "excited");
  }

  // 主持列不放「下一步」：開始、判對錯都在主舞台的大按鈕
  function nextLabel() {
    return null;
  }

  document.addEventListener("click", (e) => {
    const el = e.target.closest("[data-bz]");
    if (!el || el.disabled || !ctxRef) return;
    if (PG.sfx) PG.sfx.unlock();
    if (el.dataset.bz === "finish" && !confirm(t("buzzer.confirmFinish"))) return;
    ctxRef.cmd("game", { type: el.dataset.bz });
  });

  PG.games["buzzer:screen"] = { key, html, enter, update, speak, nextLabel };
})();
