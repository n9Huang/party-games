// 功能牌賓果：大螢幕畫面（M2：加上功能牌的公開演出）。由 screen.js 在遊戲開始時才載入，登記到 PG.games["bingo:screen"]。
// 大螢幕只放大家都該看到的事：輪到誰、叫出的號碼（含誰抽的）、聽牌人數、誰用了什麼牌；
// 不放任何人的盤面號碼和手牌（結束時才公開贏家的盤面）。行動階段不顯示倒數（看得出誰有牌）。
(function () {
  const { esc, fx, t, tOr } = PG;
  const cName = (c) => tOr(`bingo.card.${c.kind}.name`, c.name);
  const cDesc = (c) => tOr(`bingo.card.${c.kind}.desc`, c.desc);
  const pName = (p) => (p.left ? t("common.leftPlayer") : p.name);
  let leftKey = null;
  let spoken = null;
  let warnTimer = null;

  function who(ctx, id) {
    const g = ctx.state.game;
    const p = (g.players || []).find((x) => x.id === id) || ctx.playerById(id);
    return p || { name: "?", avatar: "👻", left: true };
  }

  // ---- 畫面 ----
  function key(g) {
    return g.phase;
  }

  function html(g, ctx) {
    leftKey = null;
    if (g.phase === "deal") {
      return `
        <section class="stage center bg-deal">
          <div class="big-icon pop">🎱</div>
          <h1 class="title">${t("bingo.scr.dealTitle")}${ctx.t2("bingo.scr.dealTitle")}</h1>
          <div class="bg-sub fade-up">${t("bingo.scr.dealSub")}${ctx.t2("bingo.scr.dealSub")}</div>
          <div class="bg-ready-grid" id="readyGrid"></div>
          <div class="bg-deal-foot">
            <div class="timer-circle"><span id="cd"></span></div>
            <div class="bg-warn" id="dealWarn"></div>
          </div>
        </section>`;
    }
    if (g.phase === "turn") {
      return `
        <section class="stage bg-turn">
          <div class="bg-top">
            <div class="q-meta">🎱 ${t("game.bingo.name")} · ${t("bingo.scr.goal", { n: g.targetLines })}</div>
            <div class="bg-pills"><span class="pill bg-listen-pill hidden" id="listenPill"></span><span class="pill" id="deckPill"></span></div>
          </div>
          <div class="bg-order" id="orderStrip"></div>
          <div class="bg-cols">
            <div class="card stage-card bg-left" id="bgLeft"></div>
            <div class="card bg-right">
              <div class="bg-right-head"><b>${t("bingo.scr.called")}</b><span class="muted" id="calledCount"></span></div>
              <div class="bg-75" id="board75"></div>
            </div>
          </div>
        </section>`;
    }
    if (g.phase === "final") {
      const w = g.winner;
      const wb = g.winnerBoard;
      const line = new Set(wb ? wb.line : []);
      return `
        <section class="stage center bg-final">
          ${w
            ? `<div class="bg-winner pop"><span class="avatar">${esc(w.avatar)}</span><div><div class="bg-bingo-word">BINGO!</div><div class="bg-win-name">${t("bingo.scr.winName", { name: esc(pName(w)) })}</div></div></div>`
            : `<h1 class="title">🏁 ${t("bingo.scr.over")}${ctx.t2("bingo.scr.over")}</h1>`}
          ${wb
            ? `<div class="bg-win-board fade-up">${wb.cells
                .map((c, i) => `<span class="${c.s ? "s" : ""} ${c.w ? "w" : ""} ${line.has(i) ? "line" : ""}" style="--i:${[...line].indexOf(i)}">${c.n === null ? "★" : c.w ? "⭐" + c.n : c.n}</span>`)
                .join("")}</div>`
            : ""}
          <div class="muted bg-sub">${t("bingo.scr.totalCalls", { n: (g.calls || []).length })}${w ? ` · ${t("bingo.scr.plusScore", { name: esc(pName(w)), n: g.winScore || 10 })}` : ""}</div>
          <div class="final-actions">
            <button class="btn big" data-action="again">🔁 ${t("common.playAgain")}</button>
            <button class="btn big secondary" data-action="lobby">${t("common.backLobby")}</button>
          </div>
        </section>`;
    }
    return "";
  }

  function enter(g, ctx) {
    if (g.phase === "final" && ctx.firstTime("bingo:final")) {
      ctx.later(() => fx.confetti(null, 70), 300);
    } else if (g.phase === "final") {
      main().querySelector(".stage")?.classList.add("still");
    }
  }
  const main = () => document.getElementById("main");

  function leftHtml(g, ctx) {
    const cur = g.current;
    if (g.step === "empty") {
      return `<div class="bg-big-msg pop">📣 ${t("bingo.allCalled")}<br><span class="muted">${t("bingo.hurryBingo")}</span></div>`;
    }
    if (g.step === "reveal" && g.lastCall) {
      const ns = g.lastCalls && g.lastCalls.length ? g.lastCalls : [g.lastCall.n];
      const nm = esc(pName(g.lastCall));
      const card = g.used ? `${g.used.icon} ${esc(cName(g.used))}` : "";
      const how = g.used && g.used.kind === "callNum" ? t("bingo.scr.byCallNum", { name: nm, card })
        : g.used && g.used.kind === "double" ? t("bingo.scr.byDouble", { name: nm, card })
        : ns.length > 1 ? t("bingo.scr.byTycoon", { name: nm }) : t("bingo.scr.byDraw", { name: nm });
      return `
        <div class="bg-call">
          <div class="bg-balls ${ns.length > 1 ? "multi" : ""}">${ns.map((n, i) => `<div class="bg-ball pop" style="animation-delay:${i * 0.15}s">${n}</div>`).join("")}</div>
          <div class="bg-by fade-up"><span class="avatar">${esc(g.lastCall.avatar)}</span>${how}</div>
        </div>`;
    }
    if (g.step === "choose" && cur) {
      const ty = g.fnNote && g.fnNote.tycoon;
      return `<div class="bg-turn-who"><span class="avatar big">${esc(cur.avatar)}</span><div class="nm">${esc(pName(cur))}</div>
        <div class="bg-fn-note pop">${ty ? t("bingo.scr.tycoon") : t("bingo.scr.gotCard")}</div>
        <div class="muted lb">${ty ? t("bingo.scr.picking") : t("bingo.scr.thinking")}</div><div class="bg-sec">${t("common.secN", { n: `<span id="cd"></span>` })}</div></div>`;
    }
    if (g.step === "action" && cur) {
      return `<div class="bg-turn-who"><span class="avatar big">${esc(cur.avatar)}</span><div class="nm">${esc(pName(cur))}</div>
        <div class="muted lb bg-dots">${t("bingo.actionPhase")}<i>.</i><i>.</i><i>.</i></div></div>`;
    }
    if (g.step === "used" && g.used) {
      return `<div class="bg-turn-who"><div class="bg-used-ic pop">${g.used.icon}</div>
        <div class="bg-by"><span class="avatar">${esc(g.used.by.avatar)}</span>${t("bingo.scr.usedBy", { name: esc(pName(g.used.by)) })}</div>
        <div class="nm">${esc(cName(g.used))}</div><div class="muted lb">${esc(cDesc(g.used))}</div></div>`;
    }
    if (g.step === "forfeit" && cur) {
      return `<div class="bg-turn-who"><span class="avatar big">${esc(cur.avatar)}</span><div class="nm">${esc(pName(cur))}</div>
        <div class="bg-forfeit shake">${t("bingo.scr.forfeit")}</div></div>`;
    }
    if (g.step === "draw" && cur) {
      return `<div class="bg-turn-who"><div class="muted lb">${t("bingo.scr.turnOf")}</div><span class="avatar big pop">${esc(cur.avatar)}</span>
        <div class="nm">${esc(pName(cur))}</div><div class="muted lb">${t("bingo.scr.drawRemind")}</div>
        <div class="bar bg-bar" id="drawBar"><i></i></div><div class="bg-sec">${t("common.secN", { n: `<span id="cd"></span>` })}</div></div>`;
    }
    return `<div class="bg-big-msg muted">${t("common.preparing")}</div>`;
  }

  function update(g, ctx) {
    if (g.phase === "deal") {
      const grid = document.getElementById("readyGrid");
      if (grid) {
        grid.innerHTML = (g.players || [])
          .map(
            (p) => `<div class="bg-rp ${p.ready ? "ok" : ""} ${p.active ? "" : "off"}"><span class="avatar">${esc(p.avatar)}</span>
              <span class="nm">${esc(p.name)}</span><span class="ck">${p.ready ? "✓" : "…"}</span></div>`
          )
          .join("");
      }
      ctx.setDue(document.getElementById("cd"), g);
      const warn = () => {
        const el = document.getElementById("dealWarn");
        const gg = ctx.state.game;
        if (!el || !gg || gg.phase !== "deal") return;
        const remain = gg.paused ? gg.pausedRemaining : (gg.timerDue || 0) - PG.serverNow();
        el.textContent = gg.notReady && remain <= gg.dealWarnMs ? t("bingo.scr.notReady", { n: gg.notReady }) : "";
      };
      warn();
      clearTimeout(warnTimer);
      if (!g.paused && g.timerDue) warnTimer = setTimeout(warn, Math.max(0, g.timerDue - g.dealWarnMs - PG.serverNow()) + 50);
      return;
    }
    if (g.phase !== "turn") return;

    // 輪流順序
    const strip = document.getElementById("orderStrip");
    if (strip) {
      strip.innerHTML = (g.order || [])
        .map((id) => {
          const p = who(ctx, id);
          const now = g.current && g.current.id === id;
          return `<span class="bg-o ${now ? "now" : ""} ${p.active === false ? "off" : ""}"><span class="avatar">${esc(p.avatar)}</span><span class="nm">${esc(p.name)}</span></span>`;
        })
        .join("");
    }

    // 左：輪到誰／叫出的號碼
    const lk = `${g.step}:${g.round}:${g.current && g.current.id}:${g.used && g.used.kind}`;
    if (lk !== leftKey) {
      leftKey = lk;
      document.getElementById("bgLeft").innerHTML = leftHtml(g, ctx);
    }
    ctx.setDue(document.getElementById("cd"), g);
    ctx.setBar(document.getElementById("drawBar"), g, g.drawMs);

    // 右：1–75 已叫號碼（每格附抽的人頭像）
    const calls = g.calls || [];
    const byN = new Map(calls.map((c) => [c.n, c.by]));
    const last = calls.length ? calls[calls.length - 1].n : null;
    const b75 = document.getElementById("board75");
    if (b75) {
      let h = "";
      for (let n = 1; n <= 75; n++) {
        const by = byN.get(n);
        h += by
          ? `<span class="on ${n === last ? "last" : ""}"><b>${n}</b><i>${esc(who(ctx, by).avatar)}</i></span>`
          : `<span>${n}</span>`;
      }
      b75.innerHTML = h;
    }
    document.getElementById("calledCount").textContent = `${calls.length} / 75`;
    document.getElementById("deckPill").textContent = t("bingo.scr.deckLeft", { n: g.deckLeft });

    // 聽牌廣播：只說幾個人，不說是誰
    const lp = document.getElementById("listenPill");
    if (lp) {
      lp.classList.toggle("hidden", !g.listening);
      const txt = t("bingo.scr.listeningN", { n: g.listening });
      if (lp.textContent !== txt) {
        lp.textContent = txt;
        if (g.listening) fx.restart(lp, "bump");
      }
    }
  }

  // 語音：叫號唸號碼、勝利恭喜
  function speak(g, ctx) {
    if (!ctx.state.room.voice) return;
    if (g.phase === "turn" && g.step === "reveal" && g.lastCall) {
      const k = "call:" + g.round;
      if (spoken === k) return;
      spoken = k;
      const ns = g.lastCalls && g.lastCalls.length ? g.lastCalls : [g.lastCall.n];
      ctx.speech.speak(t("bingo.say.call", { n: ns.join(t("bingo.say.sep")) }));
    } else if (g.phase === "turn" && g.step === "used" && g.used) {
      const k = "used:" + g.round + ":" + g.used.kind + ":" + g.used.by.id;
      if (spoken === k) return;
      spoken = k;
      ctx.speech.speak(t("bingo.say.used", { name: pName(g.used.by), card: cName(g.used) }));
    } else if (g.phase === "final" && g.winner) {
      const k = "win:" + g.winner.id;
      if (spoken === k) return;
      spoken = k;
      ctx.speech.speak(t("bingo.say.win", { name: pName(g.winner) }));
    }
  }

  // 主持人的「下一步」按鈕
  function nextLabel(g) {
    if (g.phase === "deal") return t("bingo.host.startNow");
    if (g.phase === "turn" && g.step === "draw") return t("bingo.host.skip");
    if (g.phase === "turn" && g.step === "choose") return t("bingo.host.default");
    if (g.phase === "turn" && g.step === "reveal") return t("bingo.host.continue");
    if (g.phase === "turn" && (g.step === "forfeit" || g.step === "action" || g.step === "used")) return t("bingo.host.next");
    return null;
  }

  PG.games["bingo:screen"] = { key, html, enter, update, speak, nextLabel };
})();
