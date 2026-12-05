// 手機：加入房間、等待、作答。每支手機收到的畫面都是伺服器「只發給你」的內容。
// 版面照 設計稿/手機示意.html；動畫用 PG.fx（規則見 頁面架構規範.md「動態效果」）
(function () {
  const { socket, emit, esc, store, fmtSec, fx } = PG;
  const app = document.getElementById("app");
  const params = new URLSearchParams(location.search);
  const AVATARS = ["🐶", "🐱", "🐭", "🐹", "🐰", "🦊", "🐻", "🐼", "🐨", "🐯", "🦁", "🐮", "🐷", "🐸", "🐵", "🐔", "🐧", "🐦", "🦄", "🐙", "🦖", "🐳", "🐝", "🦋"];
  const REACTS = ["👏", "😂", "🔥", "❤️", "🎉", "😱"]; // 跟伺服器白名單一致
  const REACT_GAP_MS = 600;

  // 玩家識別碼存在這支手機上：重新整理、關螢幕斷線後回來，都還是同一個人（分數不會不見）
  let playerId = store("pg:playerId");
  if (!playerId) {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    playerId = [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
    store("pg:playerId", playerId);
  }
  const urlRoom = (params.get("room") || "").toUpperCase(); // 掃 QR 進來會帶房號
  let code = (urlRoom || store("pg:room") || "").toUpperCase();
  let name = store("pg:name") || "";
  let avatar = store("pg:avatar") || AVATARS[Math.floor(Math.random() * AVATARS.length)];
  let manualEntry = !urlRoom; // 手動輸入房號 → 顯示步驟點 1/2、2/2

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
  let freshConnect = true; // 連上後第一次畫面：只顯示結果，不重播揭曉動畫
  const played = new Set(); // 已經播過動畫的揭曉（例如 "reveal:3"）
  let animTimers = [];
  const later = (fn, ms) => animTimers.push(setTimeout(fn, ms));
  const clearAnims = () => {
    animTimers.forEach(clearTimeout);
    animTimers = [];
  };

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
    freshConnect = true;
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
    showMessage("👋", "你被移出房間了", d.message + "。想再玩可以重新加入。", "重新加入", () => showJoin());
  });
  socket.on("replaced", (d) => {
    joined = false;
    state = null;
    showMessage("📱", "你在別的地方開啟了", "同一個玩家在另一支手機或分頁開啟，這裡先暫停。", "改在這裡玩", async () => {
      freshConnect = true;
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

  // ---------- 共用小元件 ----------
  const brandBar = (step) => `
    <div class="brand-bar"><span class="brand">🎉 派對遊戲</span>
      ${step ? `<span class="steps-dots">${step}/2 <i class="on"></i><i class="${step >= 2 ? "on" : ""}"></i></span>` : ""}</div>`;
  function meBar(right) {
    const me = state.me;
    return `
      <div class="me-bar">
        <span class="avatar">${esc(me.avatar)}</span>
        <div class="who"><div class="nm">${esc(me.name)}</div><div class="sub">房號 ${esc(state.room.code)}</div></div>
        ${right || ""}
      </div>`;
  }
  const ptsPill = (v) => `<span class="pts" id="pts">${v}</span>`;
  const reactCard = (poke) => `
    <div class="card react">
      <div class="lb">給大家一點聲音（會出現在大螢幕）</div>
      <div class="row">${REACTS.map((e) => `<button type="button" data-react="${e}" aria-label="送出 ${e}">${e}</button>`).join("")}</div>
      ${poke ? `<button type="button" class="btn small blue" data-poke>👆 戳一下大螢幕上的我</button>` : ""}
    </div>`;

  // ---------- 訊息卡（被移出、別的裝置、房間不存在）----------
  function showMessage(icon, title, desc, btnLabel, onClick) {
    lastKey = "message";
    clearAnims();
    app.innerHTML = `
      ${brandBar()}
      <div class="ph-main"><div class="card stage-card msg-card pop">
        <div class="ic">${icon}</div><div class="tt">${esc(title)}</div><div class="ds">${esc(desc)}</div>
      </div></div>
      <div class="ph-foot"><button class="btn big go" id="msgBtn">${esc(btnLabel)}</button></div>`;
    document.getElementById("msgBtn").addEventListener("click", onClick);
  }

  // ---------- 加入：掃碼進來直接到「個人資訊」；手動進來先「輸入房號」 ----------
  async function showJoin() {
    if (!code) return showRoomStep();
    // 記得的房號可能已經關了：先問伺服器，不在就請他重新輸入
    const r = await emit("room:check", { code });
    if (r.ok && r.exists === false) {
      const bad = code;
      code = "";
      store("pg:room", null);
      return showMessage("🔍", "找不到這個房間", `房號 ${bad} 不存在，或房間已經關閉。請看大螢幕上的房號再試一次。`, "重新輸入房號", () => {
        manualEntry = true;
        showRoomStep();
      });
    }
    showProfileStep();
  }

  function showRoomStep() {
    lastKey = "join";
    clearAnims();
    let val = "";
    app.innerHTML = `
      ${brandBar(1)}
      <div class="ph-main">
        <h2 class="h-title">輸入房號</h2>
        <div class="muted" style="font-weight:700">大螢幕左上角的 4 個字母</div>
        <div class="code-wrap" id="codeWrap">
          <div class="code-boxes" id="codeBoxes"></div>
          <input class="code-input" id="codeInput" maxlength="4" autocomplete="off" autocorrect="off" autocapitalize="characters" spellcheck="false" aria-label="房號">
        </div>
        <div class="error" id="roomErr"></div>
        <p class="tip">💡 小提醒：直接用手機內建相機掃大螢幕的 QR Code，會自動帶入房號、跳過這一步。</p>
      </div>
      <div class="ph-foot"><button class="btn big go" id="roomNext" disabled>下一步 →</button></div>`;
    const input = document.getElementById("codeInput");
    const boxes = document.getElementById("codeBoxes");
    const err = document.getElementById("roomErr");
    const next = document.getElementById("roomNext");
    const draw = () => {
      boxes.innerHTML = [0, 1, 2, 3]
        .map((i) => `<span class="${i === Math.min(val.length, 3) ? "cur" : ""}">${esc(val[i] || "")}</span>`)
        .join("");
    };
    let checking = 0;
    input.addEventListener("input", async () => {
      val = input.value.toUpperCase().replace(/[^A-Z]/g, "").slice(0, 4);
      input.value = val;
      err.textContent = "";
      next.disabled = true;
      draw();
      if (val.length !== 4) return;
      const my = ++checking;
      const r = await emit("room:check", { code: val });
      if (my !== checking) return;
      if (r.ok && r.exists) next.disabled = false;
      else {
        err.textContent = r.ok ? `找不到房間 ${val}，請再確認一次` : r.error || "檢查失敗";
        fx.restart(boxes, "shake");
        fx.vibrate([60, 40, 60]);
      }
    });
    next.addEventListener("click", () => {
      code = val;
      showProfileStep();
    });
    draw();
    setTimeout(() => input.focus(), 50);
  }

  function showProfileStep() {
    lastKey = "join";
    clearAnims();
    const editing = joined && state;
    app.innerHTML = `
      ${editing ? `<div class="brand-bar"><span class="brand">🎉 派對遊戲</span><span style="font-weight:900">改名字／頭像</span></div>` : brandBar(manualEntry ? 2 : 0)}
      <form class="ph-main top" id="joinForm">
        <div class="card room-line"><span>房號</span><span class="code">${esc(code)}</span><span class="ok">✓</span>
          ${!manualEntry && !editing ? `<span class="muted" style="font-size:.85rem">已帶入</span>` : ""}
          ${editing ? "" : `<button type="button" class="chg" id="chgRoom">改</button>`}</div>
        <div><label class="field-lb" for="name">暱稱</label>
          <input class="text-input" id="name" maxlength="12" placeholder="最多 12 個字" autocomplete="nickname" value="${esc(name)}"></div>
        <div><div class="field-lb">頭像</div>
          <div class="avatar-grid" id="avatarGrid">
            ${AVATARS.map((a) => `<button type="button" data-avatar="${a}" class="${a === avatar ? "active" : ""}">${a}</button>`).join("")}
          </div></div>
        <div class="error" id="joinErr"></div>
      </form>
      <div class="ph-foot">
        ${editing
          ? `<div class="row"><button class="btn secondary" type="button" id="cancelEdit" style="flex:1">取消</button>
              <button class="btn go" type="submit" form="joinForm" id="joinBtn" style="flex:2">儲存</button></div>`
          : `<button class="btn big go" type="submit" form="joinForm" id="joinBtn">加入 ▶</button>
             <div class="app-version" id="appVersion">${appVersion ? "版本 " + esc(appVersion) : ""}</div>`}
      </div>`;
    const chg = document.getElementById("chgRoom");
    if (chg)
      chg.addEventListener("click", () => {
        manualEntry = true;
        showRoomStep();
      });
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
      const n = document.getElementById("name").value.trim();
      if (!n) {
        err.textContent = "請輸入暱稱";
        return fx.restart(document.getElementById("name"), "shake");
      }
      btn.disabled = true;
      err.textContent = "";
      const r = await emit("player:join", { code, playerId, name: n, avatar });
      btn.disabled = false;
      if (!r.ok) {
        err.textContent = r.error || "加入失敗";
        return fx.vibrate([60, 40, 60]);
      }
      code = r.code;
      name = n;
      store("pg:room", code);
      store("pg:name", name);
      store("pg:avatar", avatar);
      joined = true;
      lastKey = null;
      fx.vibrate(40);
      requestWakeLock();
      if (state) render();
    });
  }

  // ---------- 畫面 ----------
  function setDue(el, g) {
    if (!el) return;
    if (g.paused) {
      delete el.dataset.due;
      el.textContent = Math.ceil((g.pausedRemaining || 0) / 1000);
    } else el.dataset.due = g.timerDue || 0;
  }

  function render() {
    if (!joined || !state || lastKey === "join") return; // 正在填資料時不要被蓋掉
    const g = state.game;
    const choice = g && g.myChoice != null ? g.myChoice : pending && g && pending.q === g.qIndex ? pending.choice : null;
    const lb = state.room.lobby || { step: 1 };
    // 搶答寫在這個檔案裡；其他遊戲的畫面放在 js/games/<遊戲>-play.js，用到才載入（見 頁面架構規範.md 第五章）
    const mod = g && g.id !== "quiz" ? PG.games[g.id + ":play"] : null;
    if (g && g.id !== "quiz" && !mod) {
      if (lastKey !== "loading:" + g.id) {
        lastKey = "loading:" + g.id;
        clearAnims();
        app.innerHTML = `${meBar()}<div class="ph-main"><div class="card stage-card wait-card"><div class="huge">⏳</div><div class="big-text">載入中…</div></div></div>`;
        PG.loadGame(g.id, "play")
          .then(() => {
            lastKey = null;
            render();
          })
          .catch((e) => PG.toast(e.message));
      }
      return;
    }
    // 畫面內容有變才重畫，避免按鈕閃爍、動畫重播；數字類的小變化用 update 函式就地更新
    const key = g
      ? mod
        ? `${g.id}:${mod.key(g, ctx)}`
        : `quiz:${g.phase}:${g.qIndex}:${choice}:${g.paused}:${g.lateJoin}`
      : `lobby:${lb.step}:${lb.game ? lb.game.id : ""}:${state.me.name}:${state.me.avatar}:${state.room.screenConnected}`;
    const changed = key !== lastKey;
    if (changed) {
      lastKey = key;
      clearAnims();
      app.innerHTML = mod ? mod.view(g, ctx) : g ? quizView(g, choice) : lobbyView();
    }
    if (mod) mod.update(g, changed, ctx);
    else if (g) updateQuiz(g, changed);
    else updateLobby(changed);
    freshConnect = false;
  }

  // ---- 大廳等待 ----
  function lobbyView() {
    const lb = state.room.lobby || { step: 1 };
    const gm = lb.game;
    const banner = state.room.screenConnected ? "" : `<div class="banner">📺 大螢幕暫時斷線中，馬上回來</div>`;
    const players = (x) => (x.minPlayers || 1) + "–" + (x.maxPlayers || 30) + " 人";
    const middle =
      lb.step === 2 && gm
        ? `<div class="progress"><span class="live"></span>主持人正在選遊戲…</div>
           <div class="card stage-card pick-card">
             <div class="ban" style="background:linear-gradient(135deg, ${esc((gm.color || [])[0] || "#ffe600")}, ${esc((gm.color || [])[1] || "#ff7a00")})">${esc(gm.icon)}</div>
             <div><div class="t">${esc(gm.name)}</div>
               <div class="s">${esc(gm.tag || "")} · ${players(gm)} · 約 ${gm.minutes || "?"} 分</div>
               <div class="s">${esc(gm.description || "")}</div></div></div>
           <div class="card wait-card" style="padding:14px"><div style="font-weight:800">看大螢幕，馬上開始！</div></div>
           ${reactCard(false)}`
        : `<div class="progress"><span class="live"></span>集結中 · 已有 <b class="num" id="roomN">${state.room.counts.total}</b> 人</div>
           <div class="card stage-card my-card">
             <span class="sticker me-tag">這是你</span>
             <div class="av">${esc(state.me.avatar)}</div>
             <div class="nm">${esc(state.me.name)}</div>
             <div class="st"><span class="dot online"></span>在線 · 大螢幕看得到你</div>
             <div class="stats"><div>總分<b id="myScore">${state.me.score}</b></div><div>名次<b id="myRank">${state.me.score ? state.me.rank : "–"}</b></div><div>房間<b><span id="roomN2">${state.room.counts.total}</span> 人</b></div></div>
           </div>
           ${reactCard(true)}`;
    return `
      ${meBar()}
      ${banner}
      <div class="ph-main stagger">${middle}</div>
      <div class="ph-foot"><div class="row">
        <button class="btn small secondary" data-action="edit">✏️ 改名字／頭像</button>
        <button class="btn small secondary" data-action="leave">離開房間</button>
      </div></div>`;
  }
  let shownLobby = null; // 上次顯示的人數／總分，數字有變就跳動
  function updateLobby(changed) {
    const now = { n: state.room.counts.total, score: state.me.score, rank: state.me.rank };
    const setNum = (id, from, to) => {
      const el = document.getElementById(id);
      if (!el) return;
      if (!changed && shownLobby && from !== to) fx.countUp(el, from, to, 500);
      else el.textContent = to;
    };
    const was = shownLobby || now;
    setNum("roomN", was.n, now.n);
    setNum("roomN2", was.n, now.n);
    setNum("myScore", was.score, now.score);
    const rk = document.getElementById("myRank");
    if (rk) rk.textContent = now.score ? now.rank : "–";
    shownLobby = now;
  }

  // ---- 搶答 ----
  function quizView(g, choice) {
    const pausedHtml = g.paused ? `<div class="scrim"><div class="big">⏸ 暫停中</div><div class="muted">主持人按了暫停，等一下</div></div>` : "";
    const q = g.question || {};
    const qTop = (timer) => `<div class="q-top"><span>第 ${g.qIndex + 1} / ${g.total} 題</span>${timer ? `<span class="timer" id="cd"></span>` : ""}</div>`;
    if (g.phase === "intro") {
      return `${meBar(ptsPill(g.sessionScore))}
        <div class="ph-main"><div class="card stage-card wait-card pop">
          <div class="huge">⚡</div><div class="big-text">搶答即將開始！</div>
          <div class="muted" style="font-weight:700">題目在大螢幕上<br>越快答對分數越高，答錯會扣分</div>
          <div class="countdown" id="cd"></div></div></div>${pausedHtml}`;
    }
    if (g.phase === "reading") {
      return `${meBar(ptsPill(g.sessionScore))}${qTop(false)}
        <div class="ph-main"><div class="card stage-card wait-card fade-up">
          <div class="huge">👀</div><div class="big-text">看大螢幕的題目</div>
          <div class="muted" style="font-weight:700">準備好，選項馬上出現！</div></div></div>${pausedHtml}`;
    }
    if (g.phase === "open") {
      const done = choice != null;
      const btn = (i) => `
        <button class="ans-btn ${i === 0 ? "a" : "b"} ${done ? (choice === i ? "chosen" : "dim") : ""}" data-choice="${i}" ${done ? "disabled" : ""}>
          <span class="tag">${i === 0 ? "A" : "B"}</span>${esc(q.options[i])}</button>`;
      return `${meBar(ptsPill(g.sessionScore))}${qTop(true)}
        <div class="answer-area">${btn(0)}${btn(1)}</div>
        <div class="status-line ${done ? "" : "muted"}">${done ? "✅ 已作答，等待公布…" : "只能按一次！"}</div>
        ${pausedHtml}`;
    }
    if (g.phase === "reveal") {
      const correctText = q.options ? q.options[q.correct] : "";
      if (g.lateJoin) {
        return `${meBar(ptsPill(g.sessionScore))}${qTop(true)}
          <div class="ph-main"><div class="card stage-card wait-card pop">
            <div class="huge">🏃</div><div class="big-text">遊戲進行中</div>
            <div class="muted" style="font-weight:700">現在是搶答第 ${g.qIndex + 1} / ${g.total} 題<br><b style="color:var(--text)">下一題開始就能一起玩！</b></div></div></div>${pausedHtml}`;
      }
      const r = g.myResult || { missed: true };
      const card = r.missed
        ? `<div class="result-card miss pop"><div class="mark">⏰</div><div class="big-text">沒有作答</div><div class="rt">這題 0 分</div></div>`
        : `<div class="result-card ${r.correct ? "ok pop" : "bad shake"}">
            <div class="mark">${r.correct ? "✓" : "✕"}</div>
            <div class="big-text">${r.correct ? "答對了！" : "答錯了"}</div>
            <div class="score" id="cardScore">${fx.sign(r.score)}</div>
            <div class="rt">反應時間 ${fmtSec(r.reactionMs)}</div></div>`;
      return `${meBar(ptsPill(g.sessionScore))}${qTop(true)}
        <div class="ph-main">${card}
          <div class="answer-line">正確答案：<b>${esc(correctText)}</b></div>
          <div class="rank-chip">第 <b class="num" id="rankNum">${g.sessionRank}</b> 名 <span id="rankArrow"></span><span class="muted" style="font-weight:700">/ ${g.playerCount} 人</span></div>
        </div>${pausedHtml}`;
    }
    if (g.phase === "final") {
      const medal = ["🥇", "🥈", "🥉"][g.sessionRank - 1] || "🎖️";
      const pod = g.podium || [];
      const inTop = pod.some((p) => p.id === state.me.id);
      const rows = pod.map((p, i) => ({ ...p, rank: i + 1 }));
      if (!inTop) rows.push({ id: state.me.id, avatar: state.me.avatar, name: state.me.name, score: g.sessionScore, rank: g.sessionRank });
      return `${meBar(ptsPill(g.sessionScore))}
        <div class="ph-main">
          <div class="huge pop" style="animation-delay:.3s">${medal}</div>
          <div class="big-text">你是第 <b class="num">${g.sessionRank}</b> 名！</div>
          <div class="card podium-mini stagger">${rows
            .map(
              (p) => `<div class="${p.id === state.me.id ? "me" : ""}"><span class="md">${["🥇", "🥈", "🥉"][p.rank - 1] || p.rank}</span>
                <span>${esc(p.avatar)}</span><span class="nm">${esc(p.name)}${p.id === state.me.id ? "（你）" : ""}</span><span class="sc">${p.score}</span></div>`
            )
            .join("")}</div>
          ${reactCard(false)}
        </div>
        <div class="ph-foot"><div class="muted" style="font-weight:700">等待主持人開始下一局…</div></div>`;
    }
    return "";
  }

  // 公布、最終的動畫：只在「新的」結果才播（重連、重整不重播）
  function updateQuiz(g, changed) {
    setDue(document.getElementById("cd"), g);
    if (!changed) return;
    const animKey = `${g.phase}:${g.qIndex}`;
    const fresh = !freshConnect && !played.has(animKey);
    played.add(animKey);
    if (g.phase === "intro") watchCountdown();
    if (g.phase === "reveal" && !g.lateJoin) revealAnim(g, fresh);
    if (g.phase === "final" && fresh) {
      fx.vibrate(g.sessionRank === 1 ? [30, 40, 30, 40, 80] : 40);
      if (g.sessionRank === 1) later(() => fx.confetti(), 300); // 只有第 1 名放彩帶
    }
  }

  // 倒數數字每次換秒就縮放進場
  function watchCountdown() {
    const el = document.getElementById("cd");
    if (!el) return;
    new MutationObserver(() => fx.restart(el, "tick")).observe(el, { childList: true, characterData: true, subtree: true });
  }

  // 揭曉順序：結果（彩帶）→ 這題分數跳出 → 飛字到總分、總分跳動 → 名次跳動＋箭頭
  function revealAnim(g, fresh) {
    const r = g.myResult || { missed: true };
    const delta = r.missed ? 0 : r.score;
    const after = g.sessionScore;
    const before = Math.round((after - delta) * 10) / 10;
    const prevRank = g.prevRank || g.sessionRank;
    const moved = prevRank - g.sessionRank; // 正＝往上爬
    const arrow = () => {
      const a = document.getElementById("rankArrow");
      if (!a || !moved) return;
      a.className = (moved > 0 ? "rank-up" : "rank-down") + (fresh ? " arrow-in" : "");
      a.textContent = (moved > 0 ? "↑" : "↓") + Math.abs(moved);
    };
    if (!fresh) return arrow(); // 重連：直接顯示最後結果
    const pts = document.getElementById("pts");
    const cardScore = document.getElementById("cardScore");
    const rankNum = document.getElementById("rankNum");
    if (pts) pts.textContent = before;
    if (rankNum) rankNum.textContent = prevRank;
    if (!r.missed) {
      fx.vibrate(r.correct ? [30, 40, 30] : [60, 40, 60]);
      if (r.correct) later(() => fx.confetti(), 150);
      if (cardScore) {
        cardScore.textContent = "0";
        later(() => fx.countUp(cardScore, 0, delta, 600, (v) => fx.sign(v)), 250);
      }
      later(() => {
        fx.floatText(pts, fx.sign(delta), delta >= 0 ? "plus" : "minus");
        fx.countUp(pts, before, after, 700);
      }, 950);
    }
    later(() => {
      fx.countUp(rankNum, prevRank, g.sessionRank, 500);
      arrow();
    }, r.missed ? 400 : 1700);
  }

  // ---------- 給遊戲畫面模組用的工具（js/games/<遊戲>-play.js）----------
  const ctx = {
    get state() {
      return state;
    },
    app,
    esc,
    fx,
    setDue,
    later,
    meBar,
    ptsPill,
    reactCard,
    send(type, data) {
      socket.emit("player:action", { type, data: data || {} });
    },
    // 這個揭曉是不是「新的」：重連／重整後第一次畫面一律 false（不重播動畫）
    firstTime(key) {
      const fresh = !freshConnect && !played.has(key);
      played.add(key);
      return fresh;
    },
    rerender() {
      lastKey = null;
      render();
    },
    pausedHtml(g) {
      return g.paused ? `<div class="scrim"><div class="big">⏸ 暫停中</div><div class="muted">主持人按了暫停，等一下</div></div>` : "";
    },
  };

  // ---------- 按鈕 ----------
  let lastReact = 0;
  app.addEventListener("click", async (e) => {
    const mod = state && state.game ? PG.games[state.game.id + ":play"] : null;
    if (mod && mod.onClick && mod.onClick(e, ctx)) return;
    const ans = e.target.closest("[data-choice]");
    if (ans && !ans.disabled && state && state.game && state.game.phase === "open" && !state.game.paused) {
      const g = state.game;
      if (g.myChoice != null || (pending && pending.q === g.qIndex)) return;
      const choice = Number(ans.dataset.choice);
      pending = { q: g.qIndex, choice };
      fx.vibrate(40);
      socket.emit("player:action", { type: "answer", data: { q: g.qIndex, choice } });
      render();
      return;
    }
    const rb = e.target.closest("[data-react]");
    if (rb) {
      fx.restart(rb, "hit");
      setTimeout(() => rb.classList.remove("hit"), 120);
      fx.vibrate(15);
      const now = Date.now();
      if (now - lastReact < REACT_GAP_MS) return; // 伺服器也會擋，這裡先省流量
      lastReact = now;
      socket.emit("player:react", { kind: "emoji", emoji: rb.dataset.react });
      return;
    }
    if (e.target.closest("[data-poke]")) {
      fx.vibrate(25);
      socket.emit("player:react", { kind: "poke" });
      return;
    }
    const act = e.target.closest("[data-action]");
    if (!act) return;
    if (act.dataset.action === "edit") {
      showProfileStep();
    } else if (act.dataset.action === "leave") {
      showLeaveSheet();
    }
  });

  // 離開房間：底部確認，避免誤觸
  function showLeaveSheet() {
    const wrap = document.createElement("div");
    wrap.className = "sheet-wrap";
    wrap.innerHTML = `<div class="sheet">
      <div class="tt">確定離開房間？</div>
      <div class="ds">離開後要重新輸入名字加入，分數不會保留。</div>
      <button class="btn big danger" data-sheet="leave">離開</button>
      <button class="btn secondary" data-sheet="stay">留下來</button></div>`;
    document.body.appendChild(wrap);
    wrap.addEventListener("click", async (e) => {
      const b = e.target.closest("[data-sheet]");
      if (!b && e.target !== wrap) return;
      wrap.remove();
      if (!b || b.dataset.sheet !== "leave") return;
      await emit("player:leave");
      joined = false;
      state = null;
      store("pg:room", null);
      code = "";
      manualEntry = true;
      showJoin();
    });
  }
})();
