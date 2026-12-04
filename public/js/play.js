// 手機：加入房間、等待、作答。每支手機收到的畫面都是伺服器「只發給你」的內容。
(function () {
  const { socket, emit, esc, store, toast, fmtScore, fmtSec } = PG;
  const app = document.getElementById("app");
  const params = new URLSearchParams(location.search);
  const AVATARS = ["🐶", "🐱", "🐭", "🐹", "🐰", "🦊", "🐻", "🐼", "🐨", "🐯", "🦁", "🐮", "🐷", "🐸", "🐵", "🐔", "🐧", "🐦", "🦄", "🐙", "🦖", "🐳", "🐝", "🦋"];

  // 玩家識別碼存在這支手機上：重新整理、關螢幕斷線後回來，都還是同一個人（分數不會不見）
  let playerId = store("pg:playerId");
  if (!playerId) {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    playerId = [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
    store("pg:playerId", playerId);
  }
  let code = (params.get("room") || store("pg:room") || "").toUpperCase();
  let name = store("pg:name") || "";
  let avatar = store("pg:avatar") || AVATARS[Math.floor(Math.random() * AVATARS.length)];

  let appVersion = "";
  fetch("/api/info")
    .then((r) => r.json())
    .then((j) => {
      appVersion = j.version || "";
      const el = document.getElementById("appVersion");
      if (el) el.textContent = "版本 " + appVersion;
    })
    .catch(() => {});

  let joined = false;
  let state = null;
  let lastKey = null;
  let pending = null; // 剛按下、還沒收到伺服器確認的答案 { q, choice }

  // ---------- 連線 ----------
  async function tryResume() {
    if (!code) return false;
    const r = await emit("player:resume", { code, playerId });
    if (!r.ok) return false;
    joined = true;
    store("pg:room", r.code);
    socket.emit("presence", { visible: !document.hidden });
    requestWakeLock();
    return true;
  }

  socket.on("connect", async () => {
    if (await tryResume()) return;
    joined = false;
    state = null;
    showJoin();
  });

  socket.on("state", (s) => {
    if (s.role !== "player") return;
    state = s;
    joined = true;
    render();
  });

  socket.on("kicked", (d) => {
    joined = false;
    state = null;
    store("pg:room", null);
    showMessage("👋", d.message, "重新加入", showJoin);
  });
  socket.on("replaced", (d) => {
    joined = false;
    state = null;
    showMessage("📱", d.message, "改在這裡玩", async () => {
      if (!(await tryResume())) showJoin();
    });
  });

  // ---------- 螢幕常亮 / 在線狀態 ----------
  let wakeLock = null;
  async function requestWakeLock() {
    try {
      if ("wakeLock" in navigator && !wakeLock && !document.hidden) {
        wakeLock = await navigator.wakeLock.request("screen");
        wakeLock.addEventListener("release", () => (wakeLock = null));
      }
    } catch (e) {
      // 區網 http 連線時瀏覽器不允許，沒關係
    }
  }
  document.addEventListener("visibilitychange", () => {
    const visible = !document.hidden;
    if (joined) socket.emit("presence", { visible });
    if (visible) requestWakeLock();
  });

  // ---------- 加入表單 ----------
  function showJoin() {
    lastKey = "join";
    app.innerHTML = `
      <div class="center-box" style="flex:0;padding-top:10px">
        <h1>🎉 加入遊戲</h1>
      </div>
      <form class="join card" id="joinForm">
        <div>
          <label for="code">房號</label>
          <input class="code-input" id="code" maxlength="4" placeholder="ABCD" autocomplete="off" autocapitalize="characters" value="${esc(code)}">
        </div>
        <div>
          <label for="name">暱稱</label>
          <input class="text-input" id="name" maxlength="12" placeholder="最多 12 個字" autocomplete="nickname" value="${esc(name)}">
        </div>
        <div>
          <label>頭像</label>
          <div class="avatar-grid" id="avatarGrid">
            ${AVATARS.map((a) => `<button type="button" data-avatar="${a}" class="${a === avatar ? "active" : ""}">${a}</button>`).join("")}
          </div>
        </div>
        <div class="error" id="joinErr"></div>
        <button class="btn big go" type="submit" id="joinBtn">${joined ? "儲存" : "加入 ▶"}</button>
        ${joined ? `<button class="btn secondary" type="button" id="cancelEdit">取消</button>` : ""}
      </form>
      <div class="app-version" id="appVersion" style="text-align:center">${appVersion ? "版本 " + esc(appVersion) : ""}</div>`;
    const cancel = document.getElementById("cancelEdit");
    if (cancel)
      cancel.addEventListener("click", () => {
        lastKey = null;
        render();
      });
    document.getElementById("avatarGrid").addEventListener("click", (e) => {
      const b = e.target.closest("[data-avatar]");
      if (!b) return;
      avatar = b.dataset.avatar;
      document.querySelectorAll("#avatarGrid button").forEach((x) => x.classList.toggle("active", x === b));
    });
    document.getElementById("joinForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const err = document.getElementById("joinErr");
      const btn = document.getElementById("joinBtn");
      const c = document.getElementById("code").value.trim().toUpperCase();
      const n = document.getElementById("name").value.trim();
      if (c.length !== 4) return (err.textContent = "請輸入 4 個字母的房號");
      if (!n) return (err.textContent = "請輸入暱稱");
      btn.disabled = true;
      err.textContent = "";
      const r = await emit("player:join", { code: c, playerId, name: n, avatar });
      btn.disabled = false;
      if (!r.ok) return (err.textContent = r.error || "加入失敗");
      code = r.code;
      name = n;
      store("pg:room", code);
      store("pg:name", name);
      store("pg:avatar", avatar);
      joined = true;
      lastKey = null;
      requestWakeLock();
      if (state) render();
    });
  }

  function showMessage(icon, text, btnLabel, onClick) {
    lastKey = "message";
    app.innerHTML = `
      <div class="center-box">
        <div class="huge">${icon}</div>
        <div class="big-text">${esc(text)}</div>
        <button class="btn big" id="msgBtn">${esc(btnLabel)}</button>
      </div>`;
    document.getElementById("msgBtn").addEventListener("click", onClick);
  }

  // ---------- 畫面 ----------
  function setDue(el, g) {
    if (!el) return;
    if (g.paused) {
      delete el.dataset.due;
      el.textContent = Math.ceil((g.pausedRemaining || 0) / 1000);
    } else el.dataset.due = g.timerDue || 0;
  }

  function meBar(extra) {
    const me = state.me;
    return `<div class="me-bar"><span class="avatar">${esc(me.avatar)}</span><span class="grow">${esc(me.name)}</span>${extra || ""}</div>`;
  }

  function render() {
    if (!joined || !state || lastKey === "join") return; // 正在改名字時不要被蓋掉
    const g = state.game;
    const choice = g && g.myChoice != null ? g.myChoice : pending && g && pending.q === g.qIndex ? pending.choice : null;
    // 畫面內容有變才重畫，避免按鈕閃爍
    const key = g
      ? `quiz:${g.phase}:${g.qIndex}:${choice}:${g.paused}:${g.sessionScore}`
      : `lobby:${state.me.name}:${state.me.avatar}:${state.me.score}:${state.me.rank}:${state.room.counts.total}:${state.room.screenConnected}`;
    if (key !== lastKey) {
      lastKey = key;
      app.innerHTML = g ? quizView(g, choice) : lobbyView();
    }
    if (g) setDue(document.getElementById("cd"), g);
  }

  function lobbyView() {
    const me = state.me;
    return `
      ${meBar(`<span class="pts">房號 ${esc(state.room.code)}</span>`)}
      <div class="center-box">
        <div class="huge pop">${esc(me.avatar)}</div>
        <div class="big-text">${esc(me.name)}</div>
        <div class="muted">✅ 已加入，等待主持人開始遊戲…</div>
        ${me.score ? `<div class="rank-line">目前總分 ${me.score} 分 · 第 ${me.rank} 名</div>` : ""}
        <div class="muted">房間裡有 ${state.room.counts.total} 人</div>
        ${state.room.screenConnected ? "" : `<div class="error">大螢幕暫時斷線中</div>`}
      </div>
      <div class="footer-actions" style="gap:10px">
        <button class="btn small secondary" data-action="edit">✏️ 改名字 / 頭像</button>
        <button class="btn small secondary" data-action="leave">離開房間</button>
      </div>`;
  }

  function quizView(g, choice) {
    const pausedHtml = g.paused ? `<div class="paused">⏸ 暫停中</div>` : "";
    const scorePill = `<span class="pts">${g.sessionScore} 分</span>`;
    const q = g.question || {};
    if (g.phase === "intro") {
      return `${meBar(scorePill)}
        <div class="center-box"><div class="huge pop">⚡</div><div class="big-text">搶答即將開始！</div>
        <div class="muted">題目會出現在大螢幕上<br>越快答對分數越高，答錯會扣分</div>
        <div class="huge" id="cd" style="color:var(--primary)"></div></div>${pausedHtml}`;
    }
    if (g.phase === "reading") {
      return `${meBar(scorePill)}
        <div class="q-top"><span>第 ${g.qIndex + 1} / ${g.total} 題</span></div>
        <div class="center-box"><div class="huge">👀</div><div class="big-text">看大螢幕的題目</div>
        <div class="muted">準備好，選項馬上出現！</div></div>${pausedHtml}`;
    }
    if (g.phase === "open") {
      const done = choice != null;
      const btn = (i) => `
        <button class="ans-btn ${i === 0 ? "a" : "b"} ${done ? (choice === i ? "chosen" : "dim") : ""}" data-choice="${i}" ${done ? "disabled" : ""}>
          <span class="tag">${i === 0 ? "A" : "B"}</span>${esc(q.options[i])}</button>`;
      return `${meBar(scorePill)}
        <div class="q-top"><span>第 ${g.qIndex + 1} / ${g.total} 題</span><span class="timer" id="cd"></span></div>
        <div class="answer-area">${btn(0)}${btn(1)}</div>
        <div class="center-box" style="flex:0;min-height:1.5em">${done ? `<b>✅ 已作答，等待公布…</b>` : `<span class="muted">只能按一次！</span>`}</div>
        ${pausedHtml}`;
    }
    if (g.phase === "reveal") {
      const r = g.myResult || { missed: true };
      const correctText = q.options ? q.options[q.correct] : "";
      const card = r.missed
        ? `<div class="result-card miss pop"><div class="huge">⏰</div><div class="big-text">沒有作答</div></div>`
        : `<div class="result-card ${r.correct ? "ok pop" : "bad shake"}">
            <div class="mark">${r.correct ? "✓" : "✕"}</div>
            <div class="big-text">${r.correct ? "答對了！" : "答錯了"}</div>
            <div class="score">${fmtScore(r.score)}</div>
            <div>反應時間 ${fmtSec(r.reactionMs)}</div></div>`;
      return `${meBar(scorePill)}
        <div class="q-top"><span>第 ${g.qIndex + 1} / ${g.total} 題</span><span class="timer" id="cd"></span></div>
        <div class="center-box">${card}
          <div class="muted">正確答案：<b style="color:var(--text)">${esc(correctText)}</b></div>
          <div class="rank-line">目前第 ${g.sessionRank} 名 / ${g.playerCount} 人</div></div>${pausedHtml}`;
    }
    if (g.phase === "final") {
      const medal = ["🥇", "🥈", "🥉"][g.sessionRank - 1] || "🎖️";
      return `${meBar(scorePill)}
        <div class="center-box">
          <div class="huge pop">${medal}</div>
          <div class="big-text">你是第 ${g.sessionRank} 名！</div>
          <div class="rank-line">本局得分 ${g.sessionScore} 分</div>
          <div class="podium-mini">${(g.podium || [])
            .map((p, i) => `<div>${["🥇", "🥈", "🥉"][i]} ${esc(p.avatar)} ${esc(p.name)}<span class="sc">${p.score}</span></div>`)
            .join("")}</div>
          <div class="muted">等待主持人開始下一局…</div>
        </div>`;
    }
    return "";
  }

  // ---------- 按鈕 ----------
  app.addEventListener("click", async (e) => {
    const ans = e.target.closest("[data-choice]");
    if (ans && !ans.disabled && state && state.game && state.game.phase === "open" && !state.game.paused) {
      const g = state.game;
      if (g.myChoice != null || (pending && pending.q === g.qIndex)) return;
      const choice = Number(ans.dataset.choice);
      pending = { q: g.qIndex, choice };
      if (navigator.vibrate) navigator.vibrate(40);
      socket.emit("player:action", { type: "answer", data: { q: g.qIndex, choice } });
      render();
      return;
    }
    const act = e.target.closest("[data-action]");
    if (!act) return;
    if (act.dataset.action === "edit") {
      showJoin();
    } else if (act.dataset.action === "leave") {
      if (!confirm("確定要離開房間嗎？分數會清除。")) return;
      await emit("player:leave");
      joined = false;
      state = null;
      store("pg:room", null);
      showJoin();
    }
  });
})();
