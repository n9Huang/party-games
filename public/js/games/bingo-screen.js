// 功能牌賓果：大螢幕畫面（M2：加上功能牌的公開演出）。由 screen.js 在遊戲開始時才載入，登記到 PG.games["bingo:screen"]。
// 大螢幕只放大家都該看到的事：輪到誰、叫出的號碼（含誰抽的）、聽牌人數、誰用了什麼牌；
// 不放任何人的盤面號碼和手牌（結束時才公開贏家的盤面）。行動階段不顯示倒數（看得出誰有牌）。
(function () {
  const { esc, fx } = PG;
  let leftKey = null;
  let spoken = null;
  let warnTimer = null;

  function who(ctx, id) {
    const g = ctx.state.game;
    const p = (g.players || []).find((x) => x.id === id) || ctx.playerById(id);
    return p || { name: "？", avatar: "👻" };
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
          <h1 class="title">排盤中</h1>
          <div class="bg-sub fade-up">在手機上排好你的盤面（點兩格互換、拖曳或按「隨機」），排好按「確認」</div>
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
            <div class="q-meta">🎱 功能牌賓果 · 連成 ${g.targetLines} 條線就按「賓果！」</div>
            <div class="bg-pills"><span class="pill bg-listen-pill hidden" id="listenPill"></span><span class="pill" id="deckPill"></span></div>
          </div>
          <div class="bg-order" id="orderStrip"></div>
          <div class="bg-cols">
            <div class="card stage-card bg-left" id="bgLeft"></div>
            <div class="card bg-right">
              <div class="bg-right-head"><b>已叫號碼</b><span class="muted" id="calledCount"></span></div>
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
            ? `<div class="bg-winner pop"><span class="avatar">${esc(w.avatar)}</span><div><div class="bg-bingo-word">BINGO!</div><div class="bg-win-name">${esc(w.name)} 連線了！</div></div></div>`
            : `<h1 class="title">🏁 遊戲結束</h1>`}
          ${wb
            ? `<div class="bg-win-board fade-up">${wb.cells
                .map((c, i) => `<span class="${c.s ? "s" : ""} ${c.w ? "w" : ""} ${line.has(i) ? "line" : ""}" style="--i:${[...line].indexOf(i)}">${c.n === null ? "★" : c.w ? "⭐" + c.n : c.n}</span>`)
                .join("")}</div>`
            : ""}
          <div class="muted bg-sub">共叫了 ${(g.calls || []).length} 個號碼${w ? ` · ${esc(w.name)} 房間總分 +10` : ""}</div>
          <div class="final-actions">
            <button class="btn big" data-action="again">🔁 再玩一次</button>
            <button class="btn big secondary" data-action="lobby">回到大廳</button>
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
      return `<div class="bg-big-msg pop">📣 號碼全部叫完了！<br><span class="muted">有連線的人快按「賓果！」</span></div>`;
    }
    if (g.step === "reveal" && g.lastCall) {
      const ns = g.lastCalls && g.lastCalls.length ? g.lastCalls : [g.lastCall.n];
      const how = g.used && g.used.kind === "callNum" ? `用 ${g.used.icon} ${esc(g.used.name)} 叫號`
        : g.used && g.used.kind === "double" ? `用 ${g.used.icon} ${esc(g.used.name)} 抽出`
        : ns.length > 1 ? "💰 大富豪 叫號" : "抽出";
      return `
        <div class="bg-call">
          <div class="bg-balls ${ns.length > 1 ? "multi" : ""}">${ns.map((n, i) => `<div class="bg-ball pop" style="animation-delay:${i * 0.15}s">${n}</div>`).join("")}</div>
          <div class="bg-by fade-up"><span class="avatar">${esc(g.lastCall.avatar)}</span>${esc(g.lastCall.name)} ${how}</div>
        </div>`;
    }
    if (g.step === "choose" && cur) {
      const ty = g.fnNote && g.fnNote.tycoon;
      return `<div class="bg-turn-who"><span class="avatar big">${esc(cur.avatar)}</span><div class="nm">${esc(cur.name)}</div>
        <div class="bg-fn-note pop">${ty ? "💰 大富豪！翻 5 個號碼選 3 個" : "🃏 抽到一張功能牌"}</div>
        <div class="muted lb">${ty ? "選號中…" : "考慮中…"}</div><div class="bg-sec"><span id="cd"></span> 秒</div></div>`;
    }
    if (g.step === "action" && cur) {
      return `<div class="bg-turn-who"><span class="avatar big">${esc(cur.avatar)}</span><div class="nm">${esc(cur.name)}</div>
        <div class="muted lb bg-dots">行動階段<i>.</i><i>.</i><i>.</i></div></div>`;
    }
    if (g.step === "used" && g.used) {
      return `<div class="bg-turn-who"><div class="bg-used-ic pop">${g.used.icon}</div>
        <div class="bg-by"><span class="avatar">${esc(g.used.by.avatar)}</span>${esc(g.used.by.name)} 使用了</div>
        <div class="nm">${esc(g.used.name)}</div><div class="muted lb">${esc(g.used.desc)}</div></div>`;
    }
    if (g.step === "forfeit" && cur) {
      return `<div class="bg-turn-who"><span class="avatar big">${esc(cur.avatar)}</span><div class="nm">${esc(cur.name)}</div>
        <div class="bg-forfeit shake">⏰ 時間到，棄權</div></div>`;
    }
    if (g.step === "draw" && cur) {
      return `<div class="bg-turn-who"><div class="muted lb">輪到</div><span class="avatar big pop">${esc(cur.avatar)}</span>
        <div class="nm">${esc(cur.name)}</div><div class="muted lb">抽牌！大家幫忙提醒</div>
        <div class="bar bg-bar" id="drawBar"><i></i></div><div class="bg-sec"><span id="cd"></span> 秒</div></div>`;
    }
    return `<div class="bg-big-msg muted">準備中…</div>`;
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
        el.textContent = gg.notReady && remain <= gg.dealWarnMs ? `還有 ${gg.notReady} 人沒準備好` : "";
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
    document.getElementById("deckPill").textContent = `牌堆剩 ${g.deckLeft} 張`;

    // 聽牌廣播：只說幾個人，不說是誰
    const lp = document.getElementById("listenPill");
    if (lp) {
      lp.classList.toggle("hidden", !g.listening);
      const t = `🔥 有 ${g.listening} 人聽牌`;
      if (lp.textContent !== t) {
        lp.textContent = t;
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
      ctx.speech.speak(ns.join("、") + " 號");
    } else if (g.phase === "turn" && g.step === "used" && g.used) {
      const k = "used:" + g.round + ":" + g.used.kind + ":" + g.used.by.id;
      if (spoken === k) return;
      spoken = k;
      ctx.speech.speak(g.used.by.name + " 使用了 " + g.used.name);
    } else if (g.phase === "final" && g.winner) {
      const k = "win:" + g.winner.id;
      if (spoken === k) return;
      spoken = k;
      ctx.speech.speak("賓果！恭喜 " + g.winner.name);
    }
  }

  // 主持人的「下一步」按鈕
  function nextLabel(g) {
    if (g.phase === "deal") return "⏭ 直接開始";
    if (g.phase === "turn" && g.step === "draw") return "⏭ 跳過這位";
    if (g.phase === "turn" && g.step === "choose") return "⏭ 用預設值";
    if (g.phase === "turn" && g.step === "reveal") return "⏭ 繼續";
    if (g.phase === "turn" && (g.step === "forfeit" || g.step === "action" || g.step === "used")) return "⏭ 下一位";
    return null;
  }

  PG.games["bingo:screen"] = { key, html, enter, update, speak, nextLabel };
})();
