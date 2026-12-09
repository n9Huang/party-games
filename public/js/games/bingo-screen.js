// 功能牌賓果：大螢幕畫面（M2：加上功能牌的公開演出）。由 screen.js 在遊戲開始時才載入，登記到 PG.games["bingo:screen"]。
// 大螢幕只放大家都該看到的事：輪到誰、叫出的號碼（含誰抽的）、聽牌人數、誰用了什麼牌；
// 不放任何人的盤面號碼和手牌（結束時才公開贏家的盤面）。行動階段不顯示倒數（看得出誰有牌）。
(function () {
  const { esc, fx, t, tOr } = PG;
  const cName = (c) => tOr(`bingo.card.${c.kind}.name`, c.name);
  const cDesc = (c) => tOr(`bingo.card.${c.kind}.desc`, c.desc);
  const pName = (p) => (p.left ? t("common.leftPlayer") : p.name);
  // 牌面：有圖用圖、沒圖或載入失敗用 emoji（M4-1）
  // named：牌名疊在牌圖下方的空格（大張才用）
  const art = (c, named = false) =>
    c.img ? `<span class="bg-art${named ? " named" : ""}"><img src="${esc(c.img)}" alt="" onerror="this.parentNode.classList.add('noimg')">${named ? `<em class="bg-art-nm">${esc(cName(c))}</em>` : ""}<i>${c.icon}</i></span>` : c.icon;
  // 全場事件（M4-2）：名稱、說明、圖示（key 要寫死，i18n 檢查才抓得到）
  const EV = {
    swapHands: () => ({ ic: "🔄", name: t("bingo.ev.swapHands.name"), desc: t("bingo.ev.swapHands.desc") }),
    shuffleAll: () => ({ ic: "🌀", name: t("bingo.ev.shuffleAll.name"), desc: t("bingo.ev.shuffleAll.desc") }),
    doubleCall: () => ({ ic: "⏩", name: t("bingo.ev.doubleCall.name"), desc: t("bingo.ev.doubleCall.desc") }),
    dealAll: () => ({ ic: "🎁", name: t("bingo.ev.dealAll.name"), desc: t("bingo.ev.dealAll.desc") }),
    wildRain: () => ({ ic: "⭐", name: t("bingo.ev.wildRain.name"), desc: t("bingo.ev.wildRain.desc") }),
    bomb: () => ({ ic: "💣", name: t("bingo.ev.bomb.name"), desc: t("bingo.ev.bomb.desc") }),
  };
  const evInfo = (k) => (EV[k] ? EV[k]() : { ic: "🎡", name: k, desc: "" });
  const WHEEL_COLORS = ["var(--opt-a)", "var(--opt-b)", "var(--opt-c)", "var(--opt-d)"];
  const MEDAL = ["🥇", "🥈", "🥉"];
  // 賽後頒獎（M4b）：稱號、圖示、說明（key 寫死，i18n 檢查才抓得到）
  const AW = {
    thief: (n) => ({ ic: "🦹", name: t("bingo.aw.thief"), desc: t("bingo.aw.thief.desc", { n }) }),
    target: (n) => ({ ic: "🎯", name: t("bingo.aw.target"), desc: t("bingo.aw.target.desc", { n }) }),
    wall: (n) => ({ ic: "🧱", name: t("bingo.aw.wall"), desc: t("bingo.aw.wall.desc", { n }) }),
    lucky: (n) => ({ ic: "🍀", name: t("bingo.aw.lucky"), desc: t("bingo.aw.lucky.desc", { n }) }),
    unlucky: (n) => ({ ic: "😭", name: t("bingo.aw.unlucky"), desc: t("bingo.aw.unlucky.desc", { n }) }),
  };
  const awInfo = (a) => (AW[a.key] ? AW[a.key](a.n) : { ic: "🏅", name: a.key, desc: "" });
  const AWARD_DELAY_MS = 6000; // 結束畫面先看名次 6 秒，再自動切到頒獎
  const AWARD_GAP_MS = 900; // 每個獎間隔揭曉
  const sfx = (name, ctx, key) => {
    if (PG.sfx && ctx.firstTime("sfx:" + key)) PG.sfx.play(name);
  };
  const medal = (r) => MEDAL[r - 1] || "🏅";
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
          <div class="bg-sub fade-up bg-tipline">${t("bingo.scr.dealTip")}${ctx.t2("bingo.scr.dealTip")}</div>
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
            <div class="q-meta">🎱 ${t("game.bingo.name")} · ${t("bingo.scr.goal", { n: g.targetLines })}${g.toEnd ? " · " + t("bingo.scr.goalToEnd") : ""}</div>
            <div class="bg-pills"><span class="pill bg-win-pill hidden" id="winPill"></span><span class="pill bg-listen-pill hidden" id="listenPill"></span><span class="pill" id="deckPill"></span></div>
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
      const ranks = g.standings || [];
      return `
        <section class="stage center bg-final">
          <div class="bg-fin-res" id="finRes">
          ${w
            ? `<div class="bg-winner pop"><span class="avatar">${esc(w.avatar)}</span><div><div class="bg-bingo-word">BINGO!</div><div class="bg-win-name">${t("bingo.scr.winName", { name: esc(pName(w)) })}</div></div></div>`
            : `<h1 class="title">🏁 ${t("bingo.scr.over")}${ctx.t2("bingo.scr.over")}</h1>`}
          <div class="bg-final-row ${ranks.length > 1 ? "two" : ""}">
          ${wb
            ? `<div class="bg-win-board fade-up">${wb.cells
                .map((c, i) => `<span class="${c.s ? "s" : ""} ${c.w ? "w" : ""} ${line.has(i) ? "line" : ""}" style="--i:${[...line].indexOf(i)}">${c.n === null ? "★" : c.w ? "⭐" + c.n : c.n}</span>`)
                .join("")}</div>`
            : ""}
          ${ranks.length > 1
            ? `<div class="bg-ranks fade-up">${ranks
                .map((r, i) => `<div class="bg-rk" style="animation-delay:${0.3 + i * 0.12}s"><span class="md">${r.rank <= 3 ? medal(r.rank) : `<i>${r.rank}</i>`}</span><span class="avatar">${esc(r.avatar)}</span><b>${esc(pName(r))}</b>${r.missing ? `<span class="muted ms">${t("bingo.scr.missN", { n: r.missing })}</span>` : ""}${r.award ? `<span class="aw">🎖️</span>` : ""}<span class="sc">+${r.total}</span></div>`)
                .join("")}</div>`
            : ""}
          </div>
          <div class="muted bg-sub">${t("bingo.scr.totalCalls", { n: (g.calls || []).length })}${w && ranks.length <= 1 ? ` · ${t("bingo.scr.plusScore", { name: esc(pName(w)), n: (ranks[0] && ranks[0].total) || 0 })}` : ""}</div>
          </div>
          ${awardsHtml(g)}
          <div class="final-actions">
            ${(g.awards || []).length ? `<button class="btn big secondary" id="finToggle">${t("bingo.aw.show")}</button>` : ""}
            <button class="btn big" data-action="again">🔁 ${t("common.playAgain")}</button>
            <button class="btn big secondary" data-action="lobby">${t("common.backLobby")}</button>
          </div>
        </section>`;
    }
    return "";
  }

  // 頒獎面板（先藏著，名次看完才切過來）
  function awardsHtml(g) {
    const list = g.awards || [];
    if (!list.length) return "";
    return `<div class="bg-awards hidden" id="finAwards"><h1 class="title">🎖️ ${t("bingo.aw.title")}</h1>
      <div class="bg-aw-list">${list
        .map((a, i) => {
          const e = awInfo(a);
          return `<div class="bg-aw" style="animation-delay:${(i * AWARD_GAP_MS) / 1000}s"><span class="ic">${e.ic}</span><div class="tx"><b>${esc(e.name)}</b><span class="muted">${esc(e.desc)}</span></div>
            <span class="avatar">${esc(a.avatar)}</span><span class="nm">${esc(pName(a))}</span>${g.awardScore ? `<span class="sc">+${g.awardScore}</span>` : ""}</div>`;
        })
        .join("")}</div></div>`;
  }
  // 名次 ↔ 頒獎 切換
  function showAwards(show, ctx, play) {
    const res = document.getElementById("finRes");
    const aw = document.getElementById("finAwards");
    const btn = document.getElementById("finToggle");
    if (!res || !aw) return;
    res.classList.toggle("hidden", show);
    aw.classList.toggle("hidden", !show);
    if (btn) btn.textContent = show ? t("bingo.aw.back") : t("bingo.aw.show");
    if (show && play) {
      const n = aw.querySelectorAll(".bg-aw").length;
      for (let i = 0; i < n; i++) ctx.later(() => PG.sfx && PG.sfx.play("award"), i * AWARD_GAP_MS + 200);
    }
  }
  function enter(g, ctx) {
    if (g.phase !== "final") return;
    const btn = document.getElementById("finToggle");
    if (btn) btn.addEventListener("click", () => showAwards(document.getElementById("finAwards").classList.contains("hidden"), ctx, true));
    if (ctx.firstTime("bingo:final")) {
      ctx.later(() => fx.confetti(null, 70), 300);
      if (PG.sfx) PG.sfx.play("bingo");
      if ((g.awards || []).length) ctx.later(() => showAwards(true, ctx, true), AWARD_DELAY_MS);
    } else {
      main().querySelector(".stage")?.classList.add("still");
    }
  }
  const main = () => document.getElementById("main");
  // 內容一樣就不重畫（不然每次更新都會重播動畫）
  function setHtml(el, h) {
    if (el._html === h) return;
    el._html = h;
    el.innerHTML = h;
  }

  // ---- 攻擊（M3）：紅色警報 → 回應倒數 → 結果 ----
  const cardTxt = (c) => `${c.icon} ${esc(cName(c))}`;
  // 攻擊結果一句話（手機 bingo-play.js 有同樣的寫法）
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
  const face = (p, cls = "") => `<div class="bg-vs-p ${cls}"><span class="avatar big">${esc(p.avatar)}</span><div class="nm">${esc(pName(p))}</div></div>`;
  function attackHtml(g) {
    const a = g.attack;
    const head = `<div class="bg-atk-card pop">${cardTxt(a.card)}</div>`;
    if (a.step === "respond") {
      return `<div class="bg-atk alert">${head}
        <div class="bg-vs-row">${face(a.by, "atk")}<span class="vs">VS</span>${face(a.target, "def shake")}</div>
        <div class="muted lb">${t("bingo.scr.respond", { name: esc(pName(a.target)) })}</div>
        <div class="bar bg-bar" id="atkBar"><i></i></div><div class="bg-sec">${t("common.secN", { n: `<span id="cd"></span>` })}</div></div>`;
    }
    if (a.step !== "result") {
      // 挑格／放章／透視中：只說誰在做什麼，不公開位置
      return `<div class="bg-atk">${head}${face(a.actor)}
        <div class="muted lb">${(a.step === "place" ? t("bingo.atk.other.place") : a.step === "peek" ? t("bingo.atk.other.peek") : t("bingo.atk.other.pick"))}</div><div class="bg-sec">${t("common.secN", { n: `<span id="cd"></span>` })}</div></div>`;
    }
    const ic = a.result === "blocked" ? (a.defense ? a.defense.icon : "🛡️") : a.result === "countered" ? "🔁" : a.result === "hit" ? a.card.icon : "💨";
    // 被偷／被打亂的盤面：只有章、沒有數字（規格）；被偷的格子閃一下
    const bd = a.board
      ? `<div class="bg-atk-stamps ${a.card.kind === "reset" ? "shuffle" : ""}">${a.board.stamps
          .map((st, i) => `<span class="${st} ${a.board.cells.includes(i) ? "hit" : ""}">${st === "f" ? "★" : st === "w" ? "⭐" : ""}</span>`)
          .join("")}</div><div class="muted lb">${esc(pName(a.board.who))}</div>`
      : "";
    return `<div class="bg-atk result ${a.result}"><div class="bg-atk-ic pop">${ic}</div>
      <div class="bg-atk-txt fade-up">${attackResultText(a)}</div>${bd}</div>`;
  }

  // ---- 全場事件（M4-2）：輪盤轉 3 秒停在結果 ----
  // 輪盤停下後，輪盤的位置換成事件動畫（純裝飾，不代表真正的結果）
  const rnd = (a, b) => Math.round(a + Math.random() * (b - a));
  function evFxHtml(g, ctx) {
    const k = g.event.key;
    if (k === "shuffleAll") {
      let h = "";
      for (let i = 0; i < 25; i++) {
        const cls = i === 12 ? "f" : Math.random() < 0.35 ? "s" : "";
        h += `<span class="${cls}" style="--dx:${rnd(-120, 120)}%;--dy:${rnd(-120, 120)}%;--r:${rnd(-200, 200)}deg;--d:${rnd(0, 250)}ms">${i === 12 ? "★" : ""}</span>`;
      }
      return `<div class="bg-evfx grid">${h}</div>`;
    }
    if (k === "wildRain" || k === "bomb") {
      // 天降外卡：幾格亮起星星；炸彈：幾格的章被炸掉
      const hit = new Set();
      while (hit.size < 5) { const i = rnd(0, 24); if (i !== 12) hit.add(i); }
      let h = "";
      for (let i = 0; i < 25; i++) {
        const on = hit.has(i);
        const cls = i === 12 ? "f" : on ? "hit" : k === "bomb" && Math.random() < 0.35 ? "s" : "";
        h += `<span class="${cls}" style="--d:${rnd(0, 600)}ms">${i === 12 ? "★" : on ? (k === "bomb" ? "💥" : "⭐") : ""}</span>`;
      }
      return `<div class="bg-evfx grid ${k}">${h}</div>`;
    }
    if (k === "doubleCall") {
      // 雙號連發：兩顆號碼球一前一後彈出來
      return `<div class="bg-evfx balls"><span style="--i:0">?</span><span style="--i:1">?</span></div>`;
    }
    if (k === "dealAll") {
      // 全員發牌：牌從中間往四面八方發出去
      let h = "";
      for (let i = 0; i < 8; i++) h += `<span style="--a:${i * 45}deg;--i:${i}"></span>`;
      return `<div class="bg-evfx deal">${h}<b>🎁</b></div>`;
    }
    // 交換手牌：玩家圍一圈，牌傳給下一位
    const ps = (g.order || []).map((id) => who(ctx, id)).filter((p) => !p.left).slice(0, 12);
    const n = Math.max(ps.length, 2);
    const pos = (i) => {
      const a = (i / n) * Math.PI * 2 - Math.PI / 2;
      return [50 + 38 * Math.cos(a), 50 + 38 * Math.sin(a)];
    };
    return `<div class="bg-evfx ring">${ps
      .map((p, i) => {
        const [x, y] = pos(i);
        const [x1, y1] = pos(i + 1);
        return `<span class="avatar" style="left:${x}%;top:${y}%">${esc(p.avatar)}</span><i class="cd" style="--x0:${x}%;--y0:${y}%;--x1:${x1}%;--y1:${y1}%"></i>`;
      })
      .join("")}<b class="mid">🔄</b></div>`;
  }

  function eventHtml(g, ctx) {
    const ev = g.event;
    const list = g.events || [ev.key];
    const seg = 360 / list.length;
    const i = Math.max(0, list.indexOf(ev.key));
    const to = 360 * 5 - (i * seg + seg / 2); // 轉 5 圈，停在那一格的中間（指針在上面）
    const bg = list.map((k, j) => `${WHEEL_COLORS[j % WHEEL_COLORS.length]} ${j * seg}deg ${(j + 1) * seg}deg`).join(", ");
    const segs = list
      .map((k, j) => {
        const e = evInfo(k);
        return `<span class="bg-wseg" style="--a:${j * seg + seg / 2}deg"><i>${e.ic}</i><b>${esc(e.name)}</b></span>`;
      })
      .join("");
    const e = evInfo(ev.key);
    return `<div class="bg-event ${ev.done ? "done" : ""}">
      <div class="bg-fn-note pop">${t("bingo.scr.eventSpin", { name: esc(pName(ev.by)) })}</div>
      <div class="bg-wheel-box"><span class="bg-wheel-ptr">▼</span>
        ${ev.done ? evFxHtml(g, ctx) : `<div class="bg-wheel spin ${list.length > 4 ? "many" : ""}" style="--to:${to}deg;background:conic-gradient(${bg})">${segs}</div>`}</div>
      ${ev.done
        ? `<div class="bg-ev-res pop"><b>${e.ic} ${esc(e.name)}</b><div class="muted">${esc(e.desc)}</div></div>`
        : `<div class="muted lb bg-dots">${t("bingo.ev.spinning")}</div>`}
    </div>`;
  }

  function leftHtml(g, ctx) {
    const cur = g.current;
    if (g.step === "event" && g.event) return eventHtml(g, ctx);
    if (g.step === "attack" && g.attack) return attackHtml(g);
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
          <div class="bg-balls ${ns.length > 1 ? "multi" : ""}">${ns.map((n, i) => `<div class="bg-ball drop" style="animation-delay:${i * 0.15}s">${n}</div>`).join("")}</div>
          <div class="bg-by fade-up"><span class="avatar">${esc(g.lastCall.avatar)}</span>${how}</div>
        </div>`;
    }
    if (g.step === "choose" && cur) {
      const ty = g.fnNote && g.fnNote.tycoon;
      return `<div class="bg-turn-who"><span class="avatar big">${esc(cur.avatar)}</span><div class="nm">${esc(pName(cur))}</div>
        <div class="bg-fn-note pop">${g.fnNote && g.fnNote.trade && g.used ? t("bingo.scr.trade", { card: `${g.used.icon} ${esc(cName(g.used))}` }) : ty ? t("bingo.scr.tycoon") : t("bingo.scr.gotCard")}</div>
        <div class="muted lb">${ty ? t("bingo.scr.picking") : t("bingo.scr.thinking")}</div><div class="bg-sec">${t("common.secN", { n: `<span id="cd"></span>` })}</div></div>`;
    }
    if (g.step === "action" && cur) {
      return `<div class="bg-turn-who"><span class="avatar big">${esc(cur.avatar)}</span><div class="nm">${esc(pName(cur))}</div>
        <div class="muted lb bg-dots">${t("bingo.actionPhase")}<i>.</i><i>.</i><i>.</i></div></div>`;
    }
    if (g.step === "stow" && cur) { // 12-10：選好了，停一下再補抽（不公開留了還是丟了）
      return `<div class="bg-turn-who"><span class="avatar big">${esc(cur.avatar)}</span><div class="nm">${esc(pName(cur))}</div>
        <div class="bg-fn-note pop">${t("bingo.scr.stow")}</div></div>`;
    }
    if (g.step === "used" && g.used && g.used.trade) { // 12-10：丟牌換三選一，停一下再出三個號碼
      return `<div class="bg-turn-who"><div class="bg-used-ic pop">${art(g.used, true)}</div>
        <div class="bg-by"><span class="avatar">${esc(g.used.by.avatar)}</span>${t("bingo.scr.trade", { card: `${g.used.icon} ${esc(cName(g.used))}` })}</div></div>`;
    }
    if (g.step === "used" && g.used) {
      return `<div class="bg-turn-who"><div class="bg-used-ic pop">${art(g.used, true)}</div>
        <div class="bg-by"><span class="avatar">${esc(g.used.by.avatar)}</span>${t("bingo.scr.usedBy", { name: esc(pName(g.used.by)) })}</div>
        ${g.used.img ? "" : `<div class="nm">${esc(cName(g.used))}</div>`}<div class="muted lb">${esc(cDesc(g.used))}</div></div>`;
    }
    if (g.step === "forfeit" && cur) {
      return `<div class="bg-turn-who"><span class="avatar big">${esc(cur.avatar)}</span><div class="nm">${esc(pName(cur))}</div>
        <div class="bg-forfeit shake">${t("bingo.scr.forfeit")}</div></div>`;
    }
    if (g.step === "draw" && cur) {
      return `<div class="bg-turn-who"><div class="muted lb">${t("bingo.scr.turnOf")}</div><span class="avatar big pop bg-ring">${esc(cur.avatar)}</span>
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
      setHtml(strip, (g.order || [])
        .map((id) => {
          const p = who(ctx, id);
          const now = g.current && g.current.id === id;
          return `<span class="bg-o ${now ? "now" : ""} ${p.active === false ? "off" : ""}"><span class="avatar">${esc(p.avatar)}</span><span class="nm">${esc(p.name)}</span></span>`;
        })
        .join(""));
    }

    // 左：輪到誰／叫出的號碼
    const lk = `${g.step}:${g.round}:${g.current && g.current.id}:${g.used && g.used.kind}:${g.attack ? g.attack.step + "/" + g.attack.result : ""}:${g.event ? g.event.key + "/" + g.event.done : ""}`;
    if (lk !== leftKey) {
      leftKey = lk;
      document.getElementById("bgLeft").innerHTML = leftHtml(g, ctx);
      drawFx(g, ctx);
    }
    sounds(g, ctx);
    ctx.setDue(document.getElementById("cd"), g);
    ctx.setBar(document.getElementById("drawBar"), g, g.drawMs);
    ctx.setBar(document.getElementById("atkBar"), g, g.respondMs);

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
      setHtml(b75, h);
    }
    document.getElementById("calledCount").textContent = `${calls.length} / 75`;
    document.getElementById("deckPill").textContent = t("bingo.scr.deckLeft", { n: g.deckLeft });

    // 玩到最後：已經賓果的人（名次）＋剛賓果的跳通知
    const wp = document.getElementById("winPill");
    const ws = g.winners || [];
    if (wp) {
      wp.classList.toggle("hidden", !ws.length);
      wp.innerHTML = ws.map((w) => `${medal(w.rank)}<span class="avatar">${esc(w.avatar)}</span>`).join(" ");
    }
    if (g.lastWin && ctx.firstTime("bingo:rank:" + g.lastWin.id)) {
      const lw = g.lastWin;
      const box = document.querySelector(".bg-turn");
      if (box) {
        const el = document.createElement("div");
        el.className = "bg-rank-pop pop";
        el.innerHTML = `<span class="md">${medal(lw.rank)}</span><span class="avatar big">${esc(lw.avatar)}</span><b>${t("bingo.scr.rankWin", { name: esc(pName(lw)), n: lw.rank })}</b>${lw.score ? `<span class="sc">+${lw.score}</span>` : ""}`;
        box.appendChild(el);
        fx.confetti(null, 40);
        ctx.later(() => el.remove(), 4000);
        if (ctx.state.room.voice) ctx.speech.speak(t("bingo.say.rank", { name: pName(lw), n: lw.rank }), undefined, "excited");
      }
    }

    // 聽牌廣播：只說幾個人，不說是誰
    const lp = document.getElementById("listenPill");
    if (lp) {
      lp.classList.toggle("hidden", !g.listening);
      const txt = t("bingo.scr.listeningN", { n: g.listening });
      if (lp.textContent !== txt) {
        lp.textContent = txt;
        if (g.listening) fx.restart(lp, "bump");
        if (g.listening > (lp._n || 0)) sfx("listen", ctx, "listen:" + g.round + ":" + g.listening);
        lp._n = g.listening;
      }
    }
  }

  // 音效（M4b，PG.sfx）：同一件事只響一次；重連／重整後第一次畫面不響（ctx.firstTime）
  function sounds(g, ctx) {
    const r = g.round + ":" + (g.current ? g.current.id : "");
    if (g.step === "reveal") sfx("call", ctx, "call:" + g.round);
    else if (g.step === "choose" && g.fnNote) sfx("card", ctx, "card:" + r);
    else if (g.step === "used" && g.used) sfx("card", ctx, "used:" + r + ":" + g.used.kind);
    else if (g.step === "event" && g.event) sfx(g.event.done ? "event" : "wheel", ctx, "ev:" + r + ":" + g.event.done);
    else if (g.step === "attack" && g.attack) {
      const a = g.attack;
      if (a.step === "respond") sfx("alarm", ctx, "atk:" + r + ":" + a.by.id);
      else if (a.step === "result") sfx(a.result === "blocked" || a.result === "countered" ? "block" : a.result === "hit" ? "hit" : "card", ctx, "atkr:" + r + ":" + a.by.id);
    }
    if (g.lastWin) sfx("bingo", ctx, "rank:" + g.lastWin.id);
  }

  // 抽牌動畫（12-06）：抽到數字 → 號碼佔滿全螢幕，停一下再縮到左邊號碼球的位置；
  // 抽到功能牌 → 全螢幕牌背（不翻出是哪張，手牌是秘密）再淡出。開了「減少動態效果」就跳過
  const DRAW_HOLD_MS = 800;
  function drawFx(g, ctx) {
    if (window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let kind = null;
    if (g.step === "reveal" && g.lastCall && g.lastCall.src === "draw" && (g.lastCalls || []).length <= 1) kind = "num";
    else if (g.step === "choose" && g.fnNote && !g.fnNote.trade) kind = "fn";
    if (!kind || !ctx.firstTime("drawfx:" + g.round + ":" + kind + ":" + (g.current && g.current.id))) return;
    document.querySelectorAll(".bg-drawfx").forEach((x) => x.remove());
    const o = document.createElement("div");
    o.className = "bg-drawfx " + kind;
    o.innerHTML = kind === "num" ? `<div class="bg-ball big-fx">${g.lastCall.n}</div>` : `<div class="bg-cardback"><span>?</span></div>`;
    document.body.appendChild(o);
    const target = kind === "num" ? document.querySelector("#bgLeft .bg-ball") : null;
    if (target) target.style.visibility = "hidden";
    ctx.later(() => {
      const el = o.firstElementChild;
      o.classList.add("out");
      if (target && el) {
        const a = el.getBoundingClientRect(), b = target.getBoundingClientRect();
        const dx = b.left + b.width / 2 - (a.left + a.width / 2), dy = b.top + b.height / 2 - (a.top + a.height / 2);
        el.animate([{ transform: "none" }, { transform: `translate(${dx}px, ${dy}px) scale(${b.width / a.width})` }], { duration: 450, easing: "cubic-bezier(.4, 0, .2, 1)", fill: "forwards" });
      } else if (el) el.animate([{ opacity: 1, transform: "none" }, { opacity: 0, transform: "scale(1.15)" }], { duration: 400, fill: "forwards" });
      ctx.later(() => {
        o.remove();
        if (target) target.style.visibility = "";
      }, 460);
    }, DRAW_HOLD_MS);
  }

  // 語音：叫號唸號碼、勝利恭喜；聽牌人數變多 → 接著唸「有人聽牌了！」（不打斷叫號）
  let listenSeen = 0;
  function speak(g, ctx) {
    const n = g.phase === "turn" ? g.listening || 0 : 0;
    const up = n > listenSeen;
    listenSeen = n;
    if (!ctx.state.room.voice) return;
    let said = false;
    // mood：叫號、使用卡、全場事件用一般語氣；攻擊、聽牌、賓果用興奮
    const say = (text, mood) => {
      said = true;
      ctx.speech.speak(text, up ? () => ctx.speech.speak(t("bingo.say.listening"), undefined, "excited") : undefined, mood);
    };
    speakMain(g, ctx, say);
    if (up && !said) ctx.speech.speak(t("bingo.say.listening"), undefined, "excited");
  }
  function speakMain(g, ctx, say) {
    if (g.phase === "turn" && g.step === "reveal" && g.lastCall) {
      const k = "call:" + g.round;
      if (spoken === k) return;
      spoken = k;
      const ns = g.lastCalls && g.lastCalls.length ? g.lastCalls : [g.lastCall.n];
      say(t("bingo.say.call", { n: ns.join(t("bingo.say.sep")) }));
    } else if (g.phase === "turn" && g.step === "used" && g.used && !g.used.trade) {
      const k = "used:" + g.round + ":" + g.used.kind + ":" + g.used.by.id;
      if (spoken === k) return;
      spoken = k;
      say(t("bingo.say.used", { name: pName(g.used.by), card: cName(g.used) }));
    } else if (g.phase === "turn" && g.step === "attack" && g.attack && (g.attack.step === "respond" || g.attack.step === "result")) {
      const a = g.attack;
      const k = "atk:" + g.round + ":" + a.by.id + ":" + a.step;
      if (spoken === k) return;
      spoken = k;
      if (a.step === "respond") say(t("bingo.say.attack", { a: pName(a.by), b: pName(a.target), card: cName(a.card) }), "excited");
      else say(attackResultText(a).replace(/<[^>]+>/g, ""), "excited");
    } else if (g.phase === "turn" && g.step === "event" && g.event && g.event.done) {
      const k = "ev:" + g.round + ":" + g.event.by.id;
      if (spoken === k) return;
      spoken = k;
      say(t("bingo.say.event", { ev: evInfo(g.event.key).name }));
    } else if (g.phase === "final" && g.winner) {
      const k = "win:" + g.winner.id;
      if (spoken === k) return;
      spoken = k;
      say(t("bingo.say.win", { name: pName(g.winner) }), "excited");
    }
  }

  // 主持人的「下一步」按鈕
  function nextLabel(g) {
    if (g.phase === "deal") return t("bingo.host.startNow");
    if (g.phase === "turn" && g.step === "draw") return t("bingo.host.skip");
    if (g.phase === "turn" && g.step === "choose") return t("bingo.host.default");
    if (g.phase === "turn" && (g.step === "reveal" || g.step === "event" || g.step === "stow")) return t("bingo.host.continue");
    if (g.phase === "turn" && (g.step === "forfeit" || g.step === "action" || g.step === "used" || g.step === "attack")) return t("bingo.host.next");
    return null;
  }

  PG.games["bingo:screen"] = { key, html, enter, update, speak, nextLabel };
})();
