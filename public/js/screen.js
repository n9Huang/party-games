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

  socket.on("connect", () => {
    screenFresh = true; // 連上後第一次畫面：只顯示結果，不重播揭曉動畫
    ensureRoom();
  });

  // ---------- 互動按鈕：手機按表情 → 從底部飄上來；戳一下 → 那張玩家卡跳一下 ----------
  const REACT_MAX = 30;
  socket.on("react", (d) => {
    if (!state || !d) return;
    const g = state.game;
    if (g && g.phase !== "final" && !g.reactOK) return; // 伺服器也會擋，作答中不顯示（遊戲可用 reactOK 開放，例如賓果觀眾）
    if (d.kind === "poke") {
      const card = main.querySelector(`.pc[data-id="${CSS.escape(d.playerId)}"]`);
      if (card && !card.classList.contains("bump")) {
        card.classList.remove("pop"); // 不然拿掉 bump 時會重播彈入
        fx.restart(card, "bump");
        setTimeout(() => card.classList.remove("bump"), 600);
      }
      return;
    }
    const layer = document.getElementById("reactLayer");
    const el = document.createElement("div");
    el.className = "floater";
    el.style.left = 4 + Math.random() * 88 + "%";
    el.style.setProperty("--drift", Math.random() * 60 - 30 + "px");
    el.innerHTML = `<span class="e">${esc(d.emoji)}</span><span class="a">${esc(d.avatar)}</span>`;
    layer.appendChild(el);
    while (layer.children.length > REACT_MAX) layer.firstElementChild.remove(); // 同時最多 30 個，丟掉最舊的
    setTimeout(() => el.remove(), 2600);
  });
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
  // 大廳步驟：1 掃碼集結、2 選擇遊戲。存在伺服器（room.lobby），手機看得到主持人在做什麼、大螢幕重整也回到同一步；
  // 一局結束伺服器會切到 2。按按鈕時先本機切換（不等伺服器），送出後再以伺服器為準
  let lobbyStep = 1;
  let lobbyPending = 0;
  const fx = PG.fx;
  let screenFresh = true;
  const played = new Set(); // 已經播過的揭曉（"reveal:3"、"final:9"）
  let animTimers = [];
  const later = (fn, ms) => animTimers.push(setTimeout(fn, ms));
  const clearAnims = () => {
    animTimers.forEach(clearTimeout);
    animTimers = [];
  };
  let seenPlayers = null; // STAGE 1 已經顯示過的玩家：只有新加入的卡片才彈進來
  let shownCount = null;
  function setLobby(change) {
    if (change.step) lobbyStep = change.step;
    if (change.gameId) selectedGame = change.gameId;
    lobbyPending++;
    cmd("lobby", change).finally(() => lobbyPending--);
  }
  function render() {
    if (!state) return;
    const g = state.game;
    const lb = state.room.lobby;
    if (lb && !lobbyPending) {
      lobbyStep = lb.step;
      if (lb.gameId) selectedGame = lb.gameId;
    }
    renderTopbar();
    // 搶答寫在這個檔案裡；其他遊戲的畫面放在 js/games/<遊戲>-screen.js，用到才載入（見 頁面架構規範.md 第五章）
    const mod = g && g.id !== "quiz" ? PG.games[g.id + ":screen"] : null;
    if (g && g.id !== "quiz" && !mod) {
      if (lastKey !== "loading:" + g.id) {
        lastKey = "loading:" + g.id;
        main.innerHTML = `<section class="stage center"><div class="big-icon pop">⏳</div><h1 class="title">載入中…</h1></section>`;
        PG.loadGame(g.id, "screen")
          .then(() => {
            lastKey = null;
            render();
          })
          .catch((e) => toast(e.message));
      }
      renderHostBar(g);
      return;
    }
    const key = g ? (mod ? `${g.id}:${mod.key(g)}` : `${g.id}:${g.phase}:${g.qIndex}`) : "lobby:" + lobbyStep;
    if (key !== lastKey) {
      lastKey = key;
      clearAnims();
      rv = null;
      main.innerHTML = mod ? mod.html(g, ctx) : g ? quizHtml(g) : lobbyStep === 1 ? lobbyStage1Html() : lobbyStage2Html();
      if (mod) mod.enter && mod.enter(g, ctx);
      else if (g) quizEnter(g);
    }
    if (mod) {
      mod.update(g, ctx);
      pausedBanner(g);
    } else if (g) updateQuiz(g);
    else if (lobbyStep === 1) updateStage1();
    else updateStage2();
    renderHostBar(g, mod);
    if (mod) mod.speak && mod.speak(g, ctx);
    else if (g) handleSpeech(g);
    screenFresh = false;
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
    seenPlayers = null;
    shownCount = null;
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
    const pc = document.getElementById("pCount");
    if (shownCount != null && shownCount !== players.length) fx.countUp(pc, shownCount, players.length, 400);
    else pc.textContent = players.length;
    shownCount = players.length;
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
          <button class="pc ${p.status} ${!seenPlayers || !seenPlayers.has(p.id) ? "pop" : ""}" data-action="kick" data-id="${esc(p.id)}" style="animation-delay:${!seenPlayers ? Math.min(i, 12) * 0.03 : 0}s">
            <span class="pill no">P${i + 1}</span><span class="pill st"><i class="dot ${p.status}"></i>${label[p.status] || ""}</span>
            <span class="av">${esc(p.avatar)}</span><span class="nm">${esc(p.name)}</span><i class="dot ${p.status} sm-dot"></i>
          </button>`
          )
          .join("")
      : `<div class="empty-players">請大家用手機相機掃描左邊的 QR Code</div>`;
    seenPlayers = new Set(players.map((p) => p.id));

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
      // A 段列表：答對（快→慢）→ 答錯（快→慢）→ 未作答；伺服器已排好前兩組
      const rows = [
        ...results.map((r, i) => {
          const fast = i === 0 && r.correct;
          return `<div class="res-row ${r.correct ? "ok" : "ng"}" style="animation-delay:${Math.min(i * 0.08, 1.6)}s">
            <span class="rk">${i + 1}</span><span class="avatar">${esc(r.avatar)}</span>
            <span class="nm">${r.correct ? "✅" : "❌"} ${esc(r.name)}${fast ? ` <span class="badge-fast">⚡最快</span>` : ""}</span>
            <span class="tm">${fmtSec(r.reactionMs)}</span>
            <span class="sc ${r.score >= 0 ? "score-pos" : "score-neg"}" data-score="${r.score}">${fmtScore(r.score)}</span></div>`;
        }),
        ...missing.map(
          (p, j) => `<div class="res-row none" style="animation-delay:${Math.min((results.length + j) * 0.08, 1.6)}s">
            <span class="rk">–</span><span class="avatar">${esc(p.avatar)}</span>
            <span class="nm">⏰ ${esc(p.name)}</span><span class="tm">未作答</span><span class="sc">0</span></div>`
        ),
      ];
      const half = Math.ceil(rows.length / 2);
      return `
        <section class="stage reveal-stage">
          <div class="q-row">${meta}<div class="q-meta">${isLast ? "公布最終排名" : "下一題"}：<span id="cd"></span> 秒</div></div>
          <div class="rv" id="rv" data-show="a">
            <div class="rv-pane rv-a">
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
              <div class="card rv-card">
                <h3>這題成績</h3>
                <div class="scroller" id="scrollA">
                  ${
                    rows.length
                      ? `<div class="res-list ${rows.length > 8 ? "cols2" : ""}" style="--rows:${half}">${rows.join("")}</div>`
                      : `<div class="muted">沒有人作答</div>`
                  }
                </div>
              </div>
            </div>
            <div class="rv-pane rv-b">
              <div class="rv-title">📊 總分排名 <span class="muted">· ${esc(q.lead)}</span></div>
              <div class="card rv-card">
                <div class="scroller" id="scrollB"><div class="board" id="board">${boardRows(g.leaderboard)}</div></div>
              </div>
            </div>
          </div>
        </section>`;
    }
    if (g.phase === "final") {
      const lb = g.leaderboard || [];
      const pod = (p, n) =>
        p
          ? `<div class="pod p${n}" style="--d:${POD_DELAY[n]}s">
              <span class="avatar">${esc(p.avatar)}</span><span class="nm">${esc(p.name)}</span>
              <span class="pod-sc ${p.score >= 0 ? "score-pos" : "score-neg"}" data-score="${p.score}" style="font-size:1.4rem">${p.score}</span>
              <div class="block">${n}</div></div>`
          : `<div class="pod"></div>`;
      return `
        <section class="stage center">
          <h1 class="title">🏆 最終排名</h1>
          <div class="podium">${pod(lb[1], 2)}${pod(lb[0], 1)}${pod(lb[2], 3)}</div>
          <div class="final-rest stagger" style="--d:1.8s">${lb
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

  // ----- 動態效果：開場倒數、公布名次移動、頒獎台 -----
  const POD_DELAY = { 3: 0, 2: 0.6, 1: 1.2 }; // 頒獎台升起：第 3 → 2 → 1 名，間隔 0.6 秒
  function quizEnter(g) {
    const key = `${g.phase}:${g.qIndex}`;
    const fresh = !screenFresh && !played.has(key);
    played.add(key);
    if (!fresh) {
      const sec = main.querySelector(".stage");
      if (sec && (g.phase === "reveal" || g.phase === "final")) sec.classList.add("still"); // 重連：直接顯示結果
    }
    if (g.phase === "reveal") return revealEnter(g, fresh);
    if (!fresh) return;
    if (g.phase === "intro") {
      const cd = document.getElementById("cd");
      if (cd) new MutationObserver(() => fx.restart(cd, "tick")).observe(cd, { childList: true, characterData: true, subtree: true });
    }
    if (g.phase === "final") {
      main.querySelectorAll(".pod-sc").forEach((el) => {
        const d = parseFloat(getComputedStyle(el.parentElement).getPropertyValue("--d")) || 0;
        const to = Number(el.dataset.score);
        el.textContent = 0;
        later(() => fx.countUp(el, 0, to, 800), d * 1000 + 200);
      });
      if (g.leaderboard && g.leaderboard[0]) later(() => fx.confetti(null, 60), POD_DELAY[1] * 1000 + 400);
    }
  }

  // ----- 公布分兩段：A 這一題（剩餘 > 6 秒）→ B 總分排名 -----
  // 段落看「伺服器剩餘時間」：暫停就停在當下那段；重整／重連直接顯示該段結果、不重播、不自動捲
  const RV_B_AT = 6000; // 剩餘 ≤ 6 秒切到 B 段
  let rv = null; // { q, fresh, show, liveB, user:{scrollA,scrollB} }
  function revealEnter(g, fresh) {
    rv = { q: g.qIndex, fresh, show: null, liveB: false, user: {} };
    ["scrollA", "scrollB"].forEach((id) => {
      const el = document.getElementById(id);
      if (!el) return;
      const stop = () => (rv.user[id] = true); // 主持人自己用手指捲 → 不再自動捲
      ["pointerdown", "wheel", "touchstart"].forEach((ev) => el.addEventListener(ev, stop, { passive: true }));
    });
    revealFrame(true);
  }
  function revealRemain(g) {
    return g.paused ? g.pausedRemaining || 0 : Math.max(0, (g.timerDue || 0) - PG.serverNow());
  }
  // 剩餘時間從 from 減到 to 的期間，等速捲到最底（超出畫面才捲）
  function autoScroll(id, remain, from, to) {
    const el = document.getElementById(id);
    if (!el || rv.user[id]) return;
    const max = el.scrollHeight - el.clientHeight;
    if (max <= 0) return;
    el.scrollTop = max * Math.min(1, Math.max(0, (from - remain) / (from - to)));
  }
  function revealFrame(once) {
    if (!once) requestAnimationFrame(() => revealFrame());
    const g = state && state.game;
    const box = document.getElementById("rv");
    if (!rv || !box || !g || g.phase !== "reveal" || g.qIndex !== rv.q) return;
    const remain = revealRemain(g);
    const want = remain > RV_B_AT ? "a" : "b";
    if (rv.show !== want) {
      const first = rv.show === null;
      rv.show = want;
      if (first) {
        box.classList.add("no-tr"); // 第一次直接定位，不滑
        requestAnimationFrame(() => requestAnimationFrame(() => box.classList.remove("no-tr")));
      }
      box.dataset.show = want;
      if (want === "a" && rv.fresh) revealRowsAnim();
      if (want === "b") {
        if (!first) {
          // 看著它從 A 切過來：播加分＋名次移動（重連後才切過來也播）
          main.querySelector(".stage").classList.remove("still");
          rv.liveB = true;
          revealBoardAnim(g);
        } else boardArrows(g, false);
      }
    }
    if (rv.fresh) autoScroll("scrollA", remain, 8500, RV_B_AT + 400); // A 段第 1.5 秒起捲
    if (rv.liveB) autoScroll("scrollB", remain, RV_B_AT - 2600, 400); // B 段第 2.6 秒起捲，結束前 0.4 秒捲完
  }
  requestAnimationFrame(() => revealFrame());
  // A 段：每列依序彈出，得分從 0 跳到該分
  function revealRowsAnim() {
    main.querySelectorAll(".res-row .sc[data-score]").forEach((sc) => {
      const row = sc.closest(".res-row");
      const d = parseFloat(row.style.animationDelay) || 0;
      const to = Number(sc.dataset.score);
      sc.textContent = 0;
      later(() => fx.countUp(sc, 0, to, 600, fmtScore), d * 1000 + 200);
    });
  }

  // 本局排名：先照「上一題名次」排、顯示舊分數 → 分數跳動＋飛字 → 滑到新名次＋↑↓
  function revealBoardAnim(g) {
    const board = document.getElementById("board");
    const lb = g.leaderboard || [];
    if (!board || !lb.length) return;
    const MAX = Infinity; // 全部的人（放不下由 autoScroll 往上捲）
    const byId = new Map(lb.map((r) => [r.id, r]));
    const old = lb.filter((r) => r.prevRank && r.prevRank <= MAX).sort((a, b) => a.prevRank - b.prevRank);
    board.innerHTML = boardRows(
      old.map((r) => ({ ...r, score: Math.round((r.score - (r.delta || 0)) * 10) / 10 })),
      MAX,
      (r) => r.prevRank
    );
    board.querySelectorAll(".board-row").forEach((row) => (row.style.animation = "none"));
    later(() => {
      board.querySelectorAll(".board-row").forEach((row) => {
        const r = byId.get(row.dataset.id);
        if (!r || !r.delta) return;
        const sc = row.querySelector(".sc");
        fx.floatText(sc, fx.sign(r.delta), r.delta > 0 ? "plus" : "minus");
        fx.countUp(sc, r.score - r.delta, r.score, 700);
        sc.classList.toggle("score-neg", r.score < 0);
        sc.classList.toggle("score-pos", r.score >= 0);
      });
    }, 500); // 等 B 段滑進來（0.4 秒）
    later(() => {
      fx.flip(board, () => {
        const want = lb.slice(0, MAX);
        const rows = new Map([...board.children].map((el) => [el.dataset.id, el]));
        want.forEach((r) => {
          let el = rows.get(r.id);
          if (!el) {
            // 這局新加入的人：沒有舊位置，從下方淡入
            const tmp = document.createElement("div");
            tmp.innerHTML = boardRows([r], 1);
            el = tmp.firstElementChild;
            el.style.animation = "none";
          }
          board.appendChild(el);
          rows.delete(r.id);
        });
        rows.forEach((el) => el.remove()); // 已經不在排名裡的
        [...board.children].forEach((el, i) => (el.querySelector(".rk").textContent = i + 1));
      });
      boardArrows(g, true);
    }, 1400);
  }
  function boardArrows(g, animate) {
    const byId = new Map((g.leaderboard || []).map((r, i) => [r.id, { ...r, rank: i + 1 }]));
    document.querySelectorAll("#board .board-row").forEach((row) => {
      const r = byId.get(row.dataset.id);
      const ar = row.querySelector(".ar");
      if (!r || !ar || !r.prevRank) return;
      const moved = r.prevRank - r.rank;
      if (!moved) return;
      ar.className = "ar " + (moved > 0 ? "rank-up" : "rank-down") + (animate ? " arrow-in" : "");
      ar.textContent = (moved > 0 ? "↑" : "↓") + Math.abs(moved);
    });
  }

  function boardRows(list, max, rankOf) {
    return (list || [])
      .slice(0, max)
      .map(
        (p, i) => `<div class="board-row" data-id="${esc(p.id)}"><span class="rk">${rankOf ? rankOf(p) : i + 1}</span><span class="avatar">${esc(p.avatar)}</span>
          <span class="nm">${esc(p.name)}</span><span class="ar"></span><span class="sc ${p.score >= 0 ? "score-pos" : "score-neg"}">${p.score}</span></div>`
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
    pausedBanner(g);
  }
  function pausedBanner(g) {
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

  function renderHostBar(g, mod) {
    if (!g || g.phase === "final") {
      hostBar.classList.add("hidden");
      return;
    }
    const nextLabel = mod && mod.nextLabel ? mod.nextLabel(g) : {
      intro: "⏭ 跳過",
      reading: "⏭ 開放作答",
      open: "⏭ 立即公布",
      reveal: g.qIndex >= g.total - 1 ? "🏆 看結果" : "⏭ 下一題",
    }[g.phase];
    hostBar.classList.remove("hidden");
    hostBar.innerHTML = `
      <button class="btn secondary" data-action="${g.paused ? "resume" : "pause"}">${g.paused ? "▶ 繼續" : "⏸ 暫停"}</button>
      ${nextLabel ? `<button class="btn go" data-action="next">${nextLabel}</button>` : ""}
      <button class="btn danger" data-action="end">⏹ 結束</button>`;
  }

  // ---------- 給遊戲畫面模組用的工具（js/games/<遊戲>-screen.js）----------
  const ctx = {
    get state() {
      return state;
    },
    cmd,
    esc,
    fx,
    toast,
    setDue,
    setBar,
    speech,
    later,
    playerById,
    // 這個揭曉是不是「新的」：重連／重整後第一次畫面一律 false（不重播動畫），同一個 key 只播一次
    firstTime(key) {
      const fresh = !screenFresh && !played.has(key);
      played.add(key);
      return fresh;
    },
  };

  // ---------- 按鈕 ----------
  async function onAction(el) {
    const a = el.dataset.action;
    if (a === "pick-game") {
      setLobby({ gameId: el.dataset.game });
      store("pg:screen:game", selectedGame);
      updateStage2();
      fx.restart(main.querySelector(".gc.is-picked"), "bump");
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
      setLobby({ step: Number(el.dataset.step) === 2 ? 2 : 1 });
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
