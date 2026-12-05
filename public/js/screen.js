// 大螢幕：建立房間、顯示 QR Code 和玩家、選遊戲、主持遊戲流程。
(function () {
  const { socket, emit, esc, store, toast, fmtScore, fmtSec } = PG;
  const main = document.getElementById("main");
  const hostBar = document.getElementById("hostBar");
  const params = new URLSearchParams(location.search);

  let code = (params.get("room") || "").toUpperCase() || null;
  let state = null;
  let info = null;
  let lastKey = null;
  let urlIndex = 0;
  let selectedGame = store("pg:screen:game") || "quiz";
  const gameOptions = {}; // gameId -> { key: value }
  let spokenKey = null;

  // ---------- 語音唸題 ----------
  const speech = {
    voice: null,
    supported: "speechSynthesis" in window,
    init() {
      if (!this.supported) return;
      const pick = () => {
        const vs = speechSynthesis.getVoices();
        this.voice = vs.find((v) => /zh[-_]TW/i.test(v.lang)) || vs.find((v) => /^zh/i.test(v.lang)) || null;
      };
      pick();
      speechSynthesis.onvoiceschanged = pick;
    },
    // iPad Safari 要先在「使用者按按鈕」時唸過一次，之後才能自動唸
    unlock() {
      if (!this.supported) return;
      try {
        const u = new SpeechSynthesisUtterance(" ");
        u.volume = 0;
        speechSynthesis.speak(u);
      } catch (e) {}
    },
    speak(text, done) {
      let finished = false;
      const fin = () => {
        if (finished) return;
        finished = true;
        if (done) done();
      };
      if (!this.supported) {
        setTimeout(fin, 1200 + text.length * 200);
        return;
      }
      speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = "zh-TW";
      if (this.voice) u.voice = this.voice;
      u.onend = fin;
      u.onerror = fin;
      speechSynthesis.speak(u);
    },
  };
  speech.init();

  // ---------- 房間 ----------
  fetch("/api/info")
    .then((r) => r.json())
    .then((j) => {
      info = j;
      document.getElementById("appVersion").textContent = j.version || "";
      lastKey = null;
      render();
    })
    .catch(() => {});

  async function ensureRoom() {
    if (code) {
      const hostKey = store("pg:host:" + code);
      if (hostKey) {
        const r = await emit("screen:resume", { code, hostKey });
        if (r.ok) return;
      }
    }
    const r = await emit("screen:create");
    if (!r.ok) return toast(r.error || "建立房間失敗");
    code = r.code;
    store("pg:host:" + code, r.hostKey);
    history.replaceState(null, "", "?room=" + code);
  }

  socket.on("connect", ensureRoom);
  socket.on("state", (s) => {
    if (s.role !== "screen") return;
    state = s;
    render();
  });
  socket.on("replaced", (d) => {
    socket.disconnect();
    PG.showOverlay(d.message + "，這個畫面已停用。", true);
  });

  function cmd(c, payload) {
    return emit("screen:cmd", { cmd: c, payload }).then((r) => {
      if (!r.ok) toast(r.error || "操作失敗");
      return r;
    });
  }

  function baseUrl() {
    if (!info) return location.origin;
    if (info.publicUrl) return info.publicUrl;
    const isLocal = /^(localhost|127\.|\[::1\])/.test(location.hostname);
    if (isLocal && info.lanUrls.length) return info.lanUrls[urlIndex % info.lanUrls.length];
    return location.origin;
  }
  function joinUrl() {
    return baseUrl() + "/play.html?room=" + code;
  }

  function playerById(id) {
    return state && state.room.players.find((p) => p.id === id);
  }

  // ---------- 倒數設定（處理暫停）----------
  function setDue(el, g) {
    if (!el) return;
    if (g.paused) {
      delete el.dataset.due;
      el.textContent = Math.ceil((g.pausedRemaining || 0) / 1000);
    } else el.dataset.due = g.timerDue || 0;
  }
  function setBar(el, g, span) {
    if (!el) return;
    el.dataset.span = span;
    if (g.paused) {
      delete el.dataset.due;
      el.style.setProperty("--progress", span ? (g.pausedRemaining || 0) / span : 0);
    } else el.dataset.due = g.timerDue || 0;
  }

  // ---------- 畫面 ----------
  let lobbyStep = 1; // 大廳步驟：1 掃碼集結、2 選擇遊戲（只存在大螢幕，重新整理回到 1）
  let hadGame = false;
  function render() {
    if (!state) return;
    const g = state.game;
    if (hadGame && !g) lobbyStep = 2; // 一局結束回到大廳 → 直接到選遊戲（同一批人通常接著玩）
    hadGame = !!g;
    renderTopbar();
    const key = g ? `${g.id}:${g.phase}:${g.qIndex}` : "lobby:" + lobbyStep;
    if (key !== lastKey) {
      lastKey = key;
      main.innerHTML = g ? quizHtml(g) : lobbyStep === 1 ? lobbyStage1Html() : lobbyStage2Html();
    }
    if (g) updateQuiz(g);
    else if (lobbyStep === 1) updateStage1();
    else updateStage2();
    renderHostBar(g);
    if (g) handleSpeech(g);
  }

  function qrSrc() {
    return "/api/qr.svg?text=" + encodeURIComponent(joinUrl());
  }
  function setSrc(el, src) {
    if (el && el.getAttribute("src") !== src) el.setAttribute("src", src);
  }

  function renderTopbar() {
    const g = state.game;
    document.getElementById("tbCode").textContent = state.room.code;
    const c = state.room.counts;
    document.getElementById("tbCounts").innerHTML =
      `<span><i class="dot online"></i>在線 ${c.online}</span>` +
      (c.away ? `<span><i class="dot away"></i>暫離 ${c.away}</span>` : "") +
      (c.offline ? `<span><i class="dot offline"></i>斷線 ${c.offline}</span>` : "");
    // 小 QR：STAGE 2 和遊戲中給晚到的人掃（STAGE 1 已經有大 QR）
    const mini = document.getElementById("tbQr");
    const showMini = !!g || lobbyStep === 2;
    mini.classList.toggle("hidden", !showMini);
    if (showMini) setSrc(mini, qrSrc());
    // 步驟列：遊戲中隱藏
    const steps = document.getElementById("tbSteps");
    steps.classList.toggle("hidden", !!g);
    if (!g) {
      document.getElementById("step1").className = lobbyStep === 1 ? "on" : "done";
      document.getElementById("step1").textContent = lobbyStep === 1 ? "1 掃碼集結" : "✓ 掃碼集結";
      document.getElementById("step2").className = lobbyStep === 2 ? "on" : "";
    }
    const vb = document.getElementById("voiceBtn");
    vb.textContent = state.room.voice ? "🔊" : "🔇";
    vb.classList.toggle("off", !state.room.voice);
  }

  function activeCount() {
    return state.room.counts.online + state.room.counts.away;
  }

  // ----- 大廳 STAGE 1：掃碼集結 -----
  function lobbyStage1Html() {
    const multi = info && !info.publicUrl && info.lanUrls.length > 1 && /^(localhost|127\.)/.test(location.hostname);
    return `
      <section class="lobby-wrap">
        <div class="s1">
          <div class="card stage-card join">
            <div class="join-lbl">📱 手機掃描，或輸入房號加入</div>
            <div class="code-big">${esc(state.room.code)}</div>
            <img class="qr-big" id="qrImg" alt="QR Code">
            <div class="url-pill"><span id="joinUrl"></span>
              ${multi ? `<button class="btn small blue" data-action="switch-url">換一個網址</button>` : ""}</div>
          </div>
          <div class="card players">
            <div class="p-head"><h2>已加入 <b class="num" id="pCount">0</b> 人</h2>
              <span id="pStatus" class="p-status"></span>
              <span class="muted p-tip">點玩家可以移出房間</span></div>
            <div class="p-grid" id="playerGrid"></div>
          </div>
        </div>
        <div class="card host-strip">
          <div class="guide"><span class="ic">📺</span><div><b>房主導引</b><span id="guideText"></span></div></div>
          <button class="btn big go" data-action="step" data-step="2" id="nextStepBtn">下一步：選擇遊戲 →</button>
        </div>
      </section>`;
  }

  function updateStage1() {
    setSrc(document.getElementById("qrImg"), qrSrc());
    const ju = document.getElementById("joinUrl");
    if (ju) ju.textContent = "🔗 " + joinUrl().replace(/^https?:\/\//, "");

    const players = state.room.players;
    const c = state.room.counts;
    document.getElementById("pCount").textContent = players.length;
    document.getElementById("pStatus").innerHTML =
      `<span class="pill"><i class="dot online"></i>在線 ${c.online}</span>` +
      (c.away ? `<span class="pill"><i class="dot away"></i>暫離 ${c.away}</span>` : "") +
      (c.offline ? `<span class="pill"><i class="dot offline"></i>斷線 ${c.offline}</span>` : "");
    const label = { online: "在線", away: "暫離", offline: "斷線" };
    const grid = document.getElementById("playerGrid");
    grid.className = "p-grid " + (players.length > 12 ? "small" : "big"); // 13 人以上換小卡
    grid.innerHTML = players.length
      ? players
          .map(
            (p, i) => `
          <button class="pc ${p.status}" data-action="kick" data-id="${esc(p.id)}">
            <span class="pill no">P${i + 1}</span><span class="pill st"><i class="dot ${p.status}"></i>${label[p.status] || ""}</span>
            <span class="av">${esc(p.avatar)}</span><span class="nm">${esc(p.name)}</span><i class="dot ${p.status} sm-dot"></i>
          </button>`
          )
          .join("")
      : `<div class="empty-players">請大家用手機相機掃描左邊的 QR Code</div>`;

    document.getElementById("guideText").textContent = players.length
      ? "人到齊了就按「下一步」選遊戲；晚到的人之後也能掃碼加入"
      : "還沒有人加入，請大家用手機相機掃描左邊的 QR Code";
    document.getElementById("nextStepBtn").disabled = players.length === 0;
  }

  // ----- 大廳 STAGE 2：選擇遊戲 -----
  function lobbyStage2Html() {
    return `
      <section class="lobby-wrap">
        <div class="s2-title"><span class="sticker">STAGE 2</span><h1>今晚玩哪一款？</h1>
          <button class="btn small secondary reset-btn" data-action="reset-scores">總分歸零</button></div>
        <div class="g-area"><div class="g-grid" id="gameCards"></div></div>
        <div class="card host-strip">
          <div class="opts" id="gameOptions"></div>
          <div class="acts">
            <span id="startHint"></span>
            <button class="btn secondary" data-action="step" data-step="1">← 回到集結</button>
            <button class="btn big" data-action="start" id="startBtn">開始遊戲 ▶</button>
          </div>
        </div>
      </section>`;
  }

  function playersText(gm) {
    const min = gm.minPlayers || 1;
    const max = gm.maxPlayers || 30;
    return `${min}–${max} 人`;
  }

  function updateStage2() {
    const games = (info && info.games) || [];
    document.getElementById("gameCards").innerHTML = games
      .map((gm) => {
        const sel = gm.id === selectedGame;
        const col = gm.color || ["#4b8eff", "#8b3dff"];
        const lv = Math.max(0, Math.min(5, gm.level || 0));
        return `
        <button class="gc ${sel ? "is-picked" : ""} ${gm.available ? "" : "soon"}" data-action="pick-game" data-game="${gm.id}" ${gm.available ? "" : "disabled"}>
          <span class="ban" style="background:linear-gradient(135deg, ${col[0]}, ${col[1]})">
            ${gm.tag ? `<span class="pill tag">${esc(gm.tag)}</span>` : ""}
            ${sel ? `<span class="pill picked">✓ 已選定</span>` : ""}
            ${gm.available ? "" : `<span class="pill soon-pill">即將推出</span>`}
            <span class="emoji">${gm.icon}</span></span>
          <span class="body"><span class="gn">${esc(gm.name)}</span><span class="gd">${esc(gm.description)}</span>
            <span class="stats"><span>人數<b>${playersText(gm)}</b></span><span>一局<b>${gm.minutes ? `約 ${gm.minutes} 分` : "—"}</b></span>
              <span>難度<b class="stars">${"★".repeat(lv)}${"☆".repeat(5 - lv)}</b></span></span></span>
        </button>`;
      })
      .join("");

    const gm = games.find((x) => x.id === selectedGame);
    const opts = (gameOptions[selectedGame] = gameOptions[selectedGame] || {});
    document.getElementById("gameOptions").innerHTML =
      gm && gm.options
        ? gm.options
            .map((o) => {
              if (opts[o.key] === undefined) opts[o.key] = o.default;
              return `<div class="o"><span>${esc(o.label)}</span><div class="chip-row">${o.choices
                .map(
                  (c) =>
                    `<button class="chip ${opts[o.key] === c.value ? "active" : ""}" data-action="opt" data-key="${o.key}" data-value="${c.value}">${esc(c.label)}</button>`
                )
                .join("")}</div></div>`;
            })
            .join("")
        : "";

    const active = activeCount();
    const short = gm ? Math.max(0, (gm.minPlayers || 1) - active) : 0;
    const hint = document.getElementById("startHint");
    hint.className = short ? "need" : "muted";
    hint.textContent = !gm ? "" : active === 0 ? "等待玩家加入…" : short ? `還差 ${short} 人` : `${active} 人可以開始`;
    document.getElementById("startBtn").disabled = !gm || !gm.available || active === 0 || short > 0;
  }

  // ----- 搶答 -----
  function quizHtml(g) {
    const meta = `<div class="q-meta">⚡ 搶答 · 第 ${g.qIndex + 1} / ${g.total} 題</div>`;
    const q = g.question || {};
    if (g.phase === "intro") {
      return `
        <section class="stage center">
          <div class="big-icon pop">⚡</div>
          <h1 class="title">搶答</h1>
          <ul class="rules fade-up">
            <li>題目出現後，用手機選答案</li>
            <li>越快答對分數越高（最高 20 分）</li>
            <li>答錯會扣分，每題只能按一次</li>
          </ul>
          <div class="muted" style="font-size:1.3rem">共 ${g.total} 題 · 每題 ${g.answerMs / 1000} 秒</div>
          <div class="count-big" id="cd"></div>
        </section>`;
    }
    if (g.phase === "reading") {
      return `
        <section class="stage">
          ${meta}
          <div class="q-lead fade-up">${esc(q.lead)}</div>
          <div class="hint">${state.room.voice ? "🔊 仔細聽題目…" : "👀 看清楚題目…"}</div>
        </section>`;
    }
    if (g.phase === "open") {
      return `
        <section class="stage">
          <div class="q-row">${meta}<div class="timer-circle"><span id="cd"></span></div></div>
          <div class="q-lead small">${esc(q.lead)}</div>
          <div class="options">
            <div class="opt a pop"><span class="tag">A</span>${esc(q.options[0])}</div>
            <div class="opt b pop" style="animation-delay:.08s"><span class="tag">B</span>${esc(q.options[1])}</div>
          </div>
          <div class="bar" id="bar"><i></i></div>
          <div class="answered"><b id="ansCount">0</b> / <span id="actCount">0</span> 人已作答
            <div class="ans-avatars" id="ansAvatars"></div>
          </div>
        </section>`;
    }
    if (g.phase === "reveal") {
      const results = g.results || [];
      const countA = results.filter((r) => r.choice === 0).length;
      const countB = results.filter((r) => r.choice === 1).length;
      const answered = new Set(results.map((r) => r.id));
      const missing = state.room.players.filter((p) => !answered.has(p.id));
      const isLast = g.qIndex >= g.total - 1;
      return `
        <section class="stage">
          <div class="q-row">${meta}<div class="q-meta">${isLast ? "公布最終排名" : "下一題"}：<span id="cd"></span> 秒</div></div>
          <div class="q-lead small">${esc(q.lead)}</div>
          <div class="options small">
            ${[0, 1]
              .map(
                (i) => `<div class="opt ${i === 0 ? "a" : "b"} ${q.correct === i ? "correct" : "wrong"}">
                  <span class="tag">${i === 0 ? "A" : "B"}</span>${q.correct === i ? "✅ " : ""}${esc(q.options[i])}
                  <span class="cnt">${i === 0 ? countA : countB} 人</span></div>`
              )
              .join("")}
          </div>
          ${q.explanation ? `<div class="explain">💡 ${esc(q.explanation)}</div>` : ""}
          <div class="reveal-body">
            <div class="card">
              <h3>這題成績</h3>
              <div class="res-list">
                ${
                  results.length
                    ? results
                        .map(
                          (r, i) => `<div class="res-row" style="animation-delay:${i * 0.05}s">
                    <span class="avatar">${esc(r.avatar)}</span><span class="nm">${r.correct ? "✅" : "❌"} ${esc(r.name)}</span>
                    <span class="tm">${fmtSec(r.reactionMs)}</span>
                    <span class="sc ${r.score >= 0 ? "score-pos" : "score-neg"}">${fmtScore(r.score)}</span></div>`
                        )
                        .join("")
                    : `<div class="muted">沒有人作答</div>`
                }
              </div>
              ${missing.length ? `<div class="missing">⏰ 未作答：${missing.map((p) => esc(p.name)).join("、")}</div>` : ""}
            </div>
            <div class="card">
              <h3>本局排名</h3>
              ${boardRows(g.leaderboard, 8)}
            </div>
          </div>
        </section>`;
    }
    if (g.phase === "final") {
      const lb = g.leaderboard || [];
      const pod = (p, n) =>
        p
          ? `<div class="pod p${n} fade-up" style="animation-delay:${(3 - n) * 0.3}s">
              <span class="avatar">${esc(p.avatar)}</span><span class="nm">${esc(p.name)}</span>
              <span class="${p.score >= 0 ? "score-pos" : "score-neg"}" style="font-size:1.4rem">${p.score}</span>
              <div class="block">${n}</div></div>`
          : `<div class="pod"></div>`;
      return `
        <section class="stage center">
          <h1 class="title">🏆 最終排名</h1>
          <div class="podium">${pod(lb[1], 2)}${pod(lb[0], 1)}${pod(lb[2], 3)}</div>
          <div class="final-rest">${lb
            .slice(3)
            .map((p, i) => `<span><b>${i + 4}.</b> ${esc(p.avatar)} ${esc(p.name)} <span class="muted">${p.score}</span></span>`)
            .join("")}</div>
          <div class="final-actions">
            <button class="btn big" data-action="again">🔁 再玩一次</button>
            <button class="btn big secondary" data-action="lobby">回到大廳</button>
          </div>
        </section>`;
    }
    return "";
  }

  function boardRows(list, max) {
    return (list || [])
      .slice(0, max)
      .map(
        (p, i) => `<div class="board-row"><span class="rk">${i + 1}</span><span class="avatar">${esc(p.avatar)}</span>
          <span class="nm">${esc(p.name)}</span><span class="sc ${p.score >= 0 ? "score-pos" : "score-neg"}">${p.score}</span></div>`
      )
      .join("");
  }

  function updateQuiz(g) {
    setDue(document.getElementById("cd"), g);
    setBar(document.getElementById("bar"), g, g.answerMs);
    if (g.phase === "open") {
      document.getElementById("ansCount").textContent = g.answeredCount;
      document.getElementById("actCount").textContent = g.activeCount;
      const box = document.getElementById("ansAvatars");
      const shown = new Set([...box.children].map((c) => c.dataset.id));
      for (const id of g.answeredIds) {
        if (shown.has(id)) continue;
        const p = playerById(id);
        const el = document.createElement("span");
        el.className = "avatar";
        el.dataset.id = id;
        el.title = p ? p.name : "";
        el.textContent = p ? p.avatar : "🙂";
        box.appendChild(el);
      }
    }
    const stage = main.querySelector(".stage");
    let banner = stage && stage.querySelector(".paused-banner");
    if (g.paused && stage && !banner) {
      banner = document.createElement("div");
      banner.className = "paused-banner";
      banner.textContent = "⏸ 暫停中";
      stage.appendChild(banner);
    } else if (!g.paused && banner) banner.remove();
  }

  function handleSpeech(g) {
    if (!state.room.voice) return;
    const key = `${g.phase}:${g.qIndex}`;
    if (key === spokenKey) return;
    if (g.phase === "reading") {
      spokenKey = key;
      const q = g.qIndex;
      speech.speak(g.question.lead, () => emit("screen:cmd", { cmd: "game", payload: { type: "readDone", data: { q } } }));
    } else if (g.phase === "reveal" && g.question) {
      spokenKey = key;
      speech.speak("答案是，" + g.question.options[g.question.correct]);
    } else if (g.phase === "final" && g.leaderboard && g.leaderboard[0]) {
      spokenKey = key;
      speech.speak("恭喜 " + g.leaderboard[0].name + " 拿下第一名！");
    }
  }

  function renderHostBar(g) {
    if (!g || g.phase === "final") {
      hostBar.classList.add("hidden");
      return;
    }
    const nextLabel = {
      intro: "⏭ 跳過",
      reading: "⏭ 開放作答",
      open: "⏭ 立即公布",
      reveal: g.qIndex >= g.total - 1 ? "🏆 看結果" : "⏭ 下一題",
    }[g.phase];
    hostBar.classList.remove("hidden");
    hostBar.innerHTML = `
      <button class="btn secondary" data-action="${g.paused ? "resume" : "pause"}">${g.paused ? "▶ 繼續" : "⏸ 暫停"}</button>
      <button class="btn go" data-action="next">${nextLabel}</button>
      <button class="btn danger" data-action="end">⏹ 結束</button>`;
  }

  // ---------- 按鈕 ----------
  async function onAction(el) {
    const a = el.dataset.action;
    if (a === "pick-game") {
      selectedGame = el.dataset.game;
      store("pg:screen:game", selectedGame);
      updateStage2();
    } else if (a === "opt") {
      gameOptions[selectedGame][el.dataset.key] = Number(el.dataset.value);
      updateStage2();
    } else if (a === "start") {
      speech.unlock();
      cmd("start", { gameId: selectedGame, options: gameOptions[selectedGame] || {} });
    } else if (a === "kick") {
      const p = playerById(el.dataset.id);
      if (p && confirm(`要把「${p.name}」移出房間嗎？`)) cmd("kick", { playerId: p.id });
    } else if (a === "switch-url") {
      urlIndex++;
      render();
    } else if (a === "reset-scores") {
      if (confirm("要把所有人的總分歸零嗎？")) cmd("resetScores");
    } else if (a === "step") {
      lobbyStep = Number(el.dataset.step) === 2 ? 2 : 1;
      render();
    } else if (a === "pause" || a === "resume" || a === "next") {
      cmd("game", { type: a });
    } else if (a === "end") {
      if (confirm("要結束這局遊戲、回到大廳嗎？")) cmd("end");
    } else if (a === "lobby") {
      cmd("end");
    } else if (a === "again") {
      speech.unlock();
      const gameId = state.game.id;
      await cmd("end");
      cmd("start", { gameId, options: gameOptions[gameId] || {} });
    }
  }
  document.addEventListener("click", (e) => {
    const el = e.target.closest("[data-action]");
    if (el && !el.disabled) onAction(el);
  });

  document.getElementById("voiceBtn").addEventListener("click", () => {
    if (!state) return;
    const on = !state.room.voice;
    if (on) speech.unlock();
    else if (speech.supported) speechSynthesis.cancel();
    cmd("voice", { on });
  });

  const fsBtn = document.getElementById("fsBtn");
  if (!document.documentElement.requestFullscreen) fsBtn.classList.add("hidden");
  fsBtn.addEventListener("click", () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen().catch(() => {});
  });
})();
