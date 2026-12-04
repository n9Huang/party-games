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
  function render() {
    if (!state) return;
    renderTopbar();
    const g = state.game;
    const key = g ? `${g.id}:${g.phase}:${g.qIndex}` : "lobby";
    if (key !== lastKey) {
      lastKey = key;
      main.innerHTML = g ? quizHtml(g) : lobbyHtml();
    }
    if (g) updateQuiz(g);
    else updateLobby();
    renderHostBar(g);
    if (g) handleSpeech(g);
  }

  function renderTopbar() {
    document.getElementById("tbCode").textContent = state.room.code;
    const c = state.room.counts;
    document.getElementById("tbCounts").innerHTML =
      `<span><i class="dot online"></i>在線 ${c.online}</span>` +
      (c.away ? `<span><i class="dot away"></i>暫離 ${c.away}</span>` : "") +
      (c.offline ? `<span><i class="dot offline"></i>斷線 ${c.offline}</span>` : "");
    const vb = document.getElementById("voiceBtn");
    vb.textContent = state.room.voice ? "🔊" : "🔇";
    vb.classList.toggle("off", !state.room.voice);
  }

  // ----- 大廳 -----
  function lobbyHtml() {
    const multi = info && !info.publicUrl && info.lanUrls.length > 1 && /^(localhost|127\.)/.test(location.hostname);
    return `
      <section class="lobby">
        <div class="card join-card stage-card">
          <h2>📱 手機掃描加入</h2>
          <img id="qrImg" alt="QR Code">
          <div class="join-code">房號<span>${esc(state.room.code)}</span></div>
          <div class="join-url" id="joinUrl"></div>
          ${multi ? `<button class="btn small secondary" data-action="switch-url">手機連不上？換一個網址</button>` : ""}
        </div>
        <div class="lobby-right">
          <div class="card players-card">
            <div class="players-head"><h2>玩家 <span id="pCount"></span></h2><span class="muted">點玩家可以移出房間</span></div>
            <div class="player-grid" id="playerGrid"></div>
          </div>
          <div class="card games-card">
            <h2>選擇遊戲</h2>
            <div class="game-cards" id="gameCards"></div>
            <div class="game-options" id="gameOptions"></div>
            <div class="start-row">
              <button class="btn big" data-action="start" id="startBtn">開始遊戲 ▶</button>
              <span class="muted" id="startHint"></span>
              <button class="btn small secondary" data-action="reset-scores" style="margin-left:auto">總分歸零</button>
            </div>
          </div>
        </div>
      </section>`;
  }

  function updateLobby() {
    const url = joinUrl();
    const qr = document.getElementById("qrImg");
    const qrSrc = "/api/qr.svg?text=" + encodeURIComponent(url);
    if (qr && qr.getAttribute("src") !== qrSrc) qr.setAttribute("src", qrSrc);
    const ju = document.getElementById("joinUrl");
    if (ju) ju.textContent = url.replace(/^https?:\/\//, "");

    const players = state.room.players;
    document.getElementById("pCount").textContent = `${players.length} 人`;
    document.getElementById("playerGrid").innerHTML = players.length
      ? players
          .map(
            (p) => `
          <button class="player-tile ${p.status}" data-action="kick" data-id="${esc(p.id)}">
            <span class="avatar">${esc(p.avatar)}</span><i class="dot ${p.status}"></i>
            <span class="name">${esc(p.name)}</span>
            ${p.score ? `<span class="pts">${p.score}</span>` : ""}
          </button>`
          )
          .join("")
      : `<div class="empty-players">還沒有人加入，請用手機掃描左邊的 QR Code</div>`;

    const games = (info && info.games) || [];
    document.getElementById("gameCards").innerHTML = games
      .map(
        (gm) => `
        <button class="game-card ${gm.id === selectedGame ? "active" : ""}" data-action="pick-game" data-game="${gm.id}" ${gm.available ? "" : "disabled"}>
          <span class="gi">${gm.icon}</span><span class="gn">${esc(gm.name)}</span>
          <span class="gd">${esc(gm.description)}</span>
          ${gm.available ? "" : `<span class="soon">即將推出</span>`}
        </button>`
      )
      .join("");

    const gm = games.find((x) => x.id === selectedGame);
    const opts = (gameOptions[selectedGame] = gameOptions[selectedGame] || {});
    document.getElementById("gameOptions").innerHTML = gm && gm.options
      ? gm.options
          .map((o) => {
            if (opts[o.key] === undefined) opts[o.key] = o.default;
            return `<div><div class="label">${esc(o.label)}</div><div class="chip-row">${o.choices
              .map(
                (c) =>
                  `<button class="chip ${opts[o.key] === c.value ? "active" : ""}" data-action="opt" data-key="${o.key}" data-value="${c.value}">${esc(c.label)}</button>`
              )
              .join("")}</div></div>`;
          })
          .join("")
      : "";

    const active = state.room.counts.online + state.room.counts.away;
    document.getElementById("startBtn").disabled = !gm || !gm.available || active === 0;
    document.getElementById("startHint").textContent = active === 0 ? "等待玩家加入…" : `${active} 位玩家準備好了`;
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
      updateLobby();
    } else if (a === "opt") {
      gameOptions[selectedGame][el.dataset.key] = Number(el.dataset.value);
      updateLobby();
    } else if (a === "start") {
      speech.unlock();
      cmd("start", { gameId: selectedGame, options: gameOptions[selectedGame] || {} });
    } else if (a === "kick") {
      const p = playerById(el.dataset.id);
      if (p && confirm(`要把「${p.name}」移出房間嗎？`)) cmd("kick", { playerId: p.id });
    } else if (a === "switch-url") {
      urlIndex++;
      updateLobby();
    } else if (a === "reset-scores") {
      if (confirm("要把所有人的總分歸零嗎？")) cmd("resetScores");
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
