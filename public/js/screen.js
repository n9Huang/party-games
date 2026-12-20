// 大螢幕：建立房間、顯示 QR Code 和玩家、選遊戲、主持遊戲流程。
(function () {
  const { socket, emit, esc, store, toast, fmtScore, fmtSec, t, tOr, tIn, errText } = PG;
  const main = document.getElementById("main");
  const hostBar = document.getElementById("hostBar");
  const params = new URLSearchParams(location.search);

  let code = (params.get("room") || "").toUpperCase() || null;
  // 資訊板模式（12-12 山中小屋雙 iPad）：screen.html?room=XXXX&board=一次性密碼。只顯示遊戲模組的 board 畫面、不能主持
  const boardKey = params.get("board") || null;
  if (boardKey) document.body.classList.add("is-board");
  // 遠端觀看（12-14）：screen.html?room=XXXX&watch=1。看到跟大螢幕一樣的畫面，什麼都不能按；可多人
  const watch = !boardKey && params.get("watch") === "1" && !!code;
  if (watch) document.body.classList.add("is-watch");
  let state = null;
  let info = null;
  let lastKey = null;
  let urlIndex = 0;
  let selectedGame = store("pg:screen:game") || "quiz";
  const gameOptions = {}; // gameId -> { key: value }
  let spokenKey = null;

  // ---------- 語音唸題 ----------
  // 先用伺服器的 Azure 語音（好聽），沒設金鑰／太慢／失敗就改用瀏覽器內建語音。
  // speak(text, done, mood)：唸完才呼叫 done；被下一句打斷時也會呼叫（跟以前一樣，賓果靠這個接下一句）
  // mood："excited"（公布答案、恭喜、攻擊…）或不給 = 一般語氣（唸題目、叫號）；只影響 Azure 語音
  // iPad 加強版的 voiceURI 像 com.apple.voice.enhanced.zh-TW.Meijia；Edge／Chrome 名稱會有 Natural／Online
  const HQ_VOICE = /enhanced|premium|natural|neural|online|siri/i;
  const silentWav = () => {
    // 0.05 秒的靜音 wav，iPad 解鎖 <audio> 播放用
    const n = 400, b = new Uint8Array(44 + n), dv = new DataView(b.buffer);
    const w = (o, s) => [...s].forEach((c, i) => (b[o + i] = c.charCodeAt(0)));
    w(0, "RIFF"); dv.setUint32(4, 36 + n, true); w(8, "WAVEfmt "); dv.setUint32(16, 16, true);
    dv.setUint16(20, 1, true); dv.setUint16(22, 1, true); dv.setUint32(24, 8000, true); dv.setUint32(28, 8000, true);
    dv.setUint16(32, 1, true); dv.setUint16(34, 8, true); w(36, "data"); dv.setUint32(40, n, true); b.fill(128, 44);
    return "data:audio/wav;base64," + btoa(String.fromCharCode(...b));
  };
  // Azure 音檔播放倍數（12-07：中文曉曉 HD 不能用 Azure 調語速，改在播放時放慢 0.9 倍，音調不變；英文照原速）
  const AZURE_PLAYBACK = { zh: 0.9, en: 1 };
  const speech = {
    voice: null,
    lang: PG.i18n.info(PG.lang).speech,
    supported: "speechSynthesis" in window,
    azure: false, // /api/info 說伺服器有金鑰才會打開
    audio: typeof Audio === "function" ? new Audio() : null,
    clips: new Map(), // mood|text -> blob URL（這一場唸過的句子，最多 80 句）
    job: null,
    init() {
      if (!this.supported) return;
      const pick = () => {
        const vs = speechSynthesis.getVoices();
        // 語音跟著大螢幕的語言；同語言裡優先挑「加強版／自然」這類好聽的
        const want = this.lang.replace("_", "-").toLowerCase();
        const base = want.split("-")[0];
        const score = (v) => {
          const l = v.lang.replace("_", "-").toLowerCase();
          let s = l === want ? 4 : l.startsWith(base) ? 2 : -99;
          if (HQ_VOICE.test(v.name + " " + (v.voiceURI || ""))) s += 3;
          if (v.localService) s += 1; // 離線可用的比較穩
          return s;
        };
        const best = vs.map((v) => [score(v), v]).filter((x) => x[0] > 0).sort((a, b) => b[0] - a[0])[0];
        this.voice = best ? best[1] : null;
      };
      pick();
      speechSynthesis.onvoiceschanged = pick;
    },
    // iPad Safari 要先在「使用者按按鈕」時播過一次，之後才能自動播
    unlock() {
      if (this.audio) {
        try {
          this.audio.src = silentWav();
          const p = this.audio.play();
          if (p && p.catch) p.catch(() => {});
        } catch (e) {}
      }
      if (!this.supported) return;
      try {
        const u = new SpeechSynthesisUtterance(" ");
        u.volume = 0;
        speechSynthesis.speak(u);
      } catch (e) {}
    },
    // 停掉正在唸的（會呼叫它的 done）
    stop() {
      // 用迴圈：被停掉那句的 done 可能又開始唸下一句，也要一起停
      while (this.job) {
        const j = this.job;
        this.job = null;
        j.cancel();
      }
    },
    speak(text, done, mood) {
      mood = ["excited", "fear", "story"].includes(mood) ? mood : "calm"; // fear／story：山中小屋的鬼魂開場、卡牌（伺服器換聲線）
      this.stop();
      let finished = false;
      let timer = null;
      const job = { ctrl: null };
      const fin = () => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        if (this.job === job) this.job = null;
        if (done) done();
      };
      job.cancel = () => {
        if (job.ctrl) job.ctrl.abort();
        if (this.audio) this.audio.pause();
        if (this.supported) speechSynthesis.cancel();
        fin();
      };
      this.job = job;
      const alive = () => this.job === job && !finished;

      const builtin = () => {
        if (!alive()) return;
        if (!this.supported) {
          timer = setTimeout(fin, 1200 + text.length * 200);
          return;
        }
        speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance(text);
        u.lang = this.lang;
        if (this.voice) u.voice = this.voice;
        u.onend = fin;
        u.onerror = fin;
        speechSynthesis.speak(u);
      };

      const play = (url) => {
        if (!alive()) return;
        const a = this.audio;
        a.onended = fin;
        a.onerror = () => { if (alive()) builtin(); };
        a.src = url;
        const rate = AZURE_PLAYBACK[this.lang.toLowerCase().startsWith("zh") ? "zh" : "en"] || 1;
        a.preservesPitch = a.webkitPreservesPitch = true;
        a.defaultPlaybackRate = a.playbackRate = rate;
        // 保險：音檔卡住也不要讓遊戲停在這裡
        timer = setTimeout(fin, (4000 + text.length * 400) / rate);
        const p = a.play();
        if (p && p.catch) p.catch(() => { clearTimeout(timer); builtin(); });
      };

      if (!this.azure || !this.audio || !window.fetch) return builtin();
      const clipKey = mood + "|" + text;
      const cached = this.clips.get(clipKey);
      if (cached) return play(cached);

      job.ctrl = new AbortController();
      const slow = setTimeout(() => job.ctrl.abort(), 4000);
      fetch("/api/tts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text, lang: this.lang, mood }),
        signal: job.ctrl.signal,
      })
        .then((r) => {
          if (r.status === 503) this.azure = false; // 伺服器沒金鑰，這場都用內建
          if (!r.ok) throw new Error("tts " + r.status);
          return r.blob();
        })
        .then((blob) => {
          const url = URL.createObjectURL(blob);
          this.clips.set(clipKey, url);
          if (this.clips.size > 80) {
            const [k, old] = this.clips.entries().next().value;
            this.clips.delete(k);
            URL.revokeObjectURL(old);
          }
          clearTimeout(slow);
          play(url);
        })
        .catch(() => {
          clearTimeout(slow);
          builtin();
        });
    },
  };
  speech.init();

  // 觀看端：瀏覽器規定要先點一下才能出聲，所以先蓋一層「點一下開始觀看」；角落標「觀看中」
  if (watch) {
    const gate = document.createElement("div");
    gate.className = "watch-gate";
    const badge = document.createElement("div");
    badge.className = "watch-badge";
    PG.i18n.ready.then(() => {
      gate.innerHTML = `<div class="watch-gate-box"><div class="big-icon">👀</div><h1 class="title">${t("screen.watchTap")}</h1><div class="muted">${t("screen.watchTapDesc", { code })}</div></div>`;
      badge.textContent = t("screen.watching");
    });
    gate.addEventListener("click", () => {
      speech.unlock();
      if (PG.sfx && PG.sfx.unlock) PG.sfx.unlock();
      gate.remove();
    });
    document.body.append(gate, badge);
  }

  // ---------- 房間 ----------
  fetch("/api/info")
    .then((r) => r.json())
    .then((j) => {
      info = j;
      speech.azure = !!j.tts;
      document.getElementById("appVersion").textContent = j.version || "";
      lastKey = null;
      render();
    })
    .catch(() => {});

  async function ensureRoom() {
    if (watch) {
      const r = await emit("watch:join", { code });
      if (!r.ok) PG.showOverlay(errText(r), true);
      return;
    }
    if (boardKey) {
      const r = await emit("board:join", { code, key: boardKey });
      if (!r.ok) PG.showOverlay(errText(r), true);
      return;
    }
    if (code) {
      const hostKey = store("pg:host:" + code);
      if (hostKey) {
        const r = await emit("screen:resume", { code, hostKey });
        if (r.ok) return;
      }
    }
    const r = await emit("screen:create");
    if (!r.ok) return toast(errText(r, "screen.createFail"));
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
    if (s.role !== (boardKey ? "board" : watch ? "watch" : "screen")) return;
    state = s;
    checkLang2();
    render();
  });

  // ---------- 第二語言：房間裡有人用別的語言，重點標題下方加一行小字 ----------
  let lang2 = null;
  function checkLang2() {
    const other = (state.room.langs || []).find((l) => l !== PG.lang) || null;
    if (other === lang2) return;
    lang2 = other;
    if (!other) {
      lastKey = null;
      return;
    }
    PG.setExtraLangs([other]); // 之後載入的遊戲語言檔也一起抓
    PG.i18n.ensureLang(other).then(() => {
      lastKey = null;
      render();
    });
  }
  // 第二行小字：沒有第二語言、或翻譯跟主語言一樣就不顯示（遊戲模組也能用 ctx.t2）
  function t2(key, vars) {
    if (!lang2) return "";
    const s2 = tIn(lang2, key, vars);
    return s2 && s2 !== t(key, vars) ? `<span class="t2" lang="${PG.i18n.info(lang2).html}">${s2}</span>` : "";
  }
  // 即時通道（派對冰壺的瞄準、擦冰）：伺服器只轉送，直接交給遊戲模組
  socket.on("stream", (d) => {
    const g = state && state.game;
    const mod = g && PG.games[g.id + ":screen"];
    if (mod && mod.onStream) mod.onStream(d, ctx);
  });
  socket.on("replaced", (d) => {
    socket.disconnect();
    PG.showOverlay(t("screen.replaced", { msg: tOr(d.messageKey, d.message) }), true);
  });

  function cmd(c, payload) {
    if (watch) return Promise.resolve({ ok: false }); // 觀看端不送任何指令
    return emit("screen:cmd", { cmd: c, payload }).then((r) => {
      if (!r.ok) toast(errText(r));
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
    if (PG.scoreboard) PG.scoreboard.update(state.room.scoreboard, { code: state.room.code }); // 總分排行開著：跟著更新，開始遊戲／歸零就關
    if (boardKey) return renderBoard(g);
    if (watch && state.room.watchBlocked) {
      hostBar.classList.add("hidden");
      if (lastKey !== "watch:blocked") {
        lastKey = "watch:blocked";
        clearAnims();
        main.innerHTML = `<section class="stage center"><div class="big-icon pop">👀</div><h1 class="title">${t("screen.watchBlocked")}</h1><div class="muted">${t("screen.watchBlockedDesc")}</div></section>`;
      }
      return;
    }
    // 開始前的玩法說明卡（伺服器 games/index.js 的 HowtoGate）：主持人講解完按「開始遊戲」
    if (g && g.phase === "howto") {
      if (lastKey !== "howto:" + g.id) {
        lastKey = "howto:" + g.id;
        clearAnims();
        rv = null;
        main.innerHTML = howtoStageHtml(g);
        if (g.id !== "quiz") PG.loadGame(g.id, "screen").catch(() => {}); // 先載好，開始時不用等
      }
      renderHostBar(g, { nextLabel: () => t("screen.howtoStart") });
      feedbackQr(g);
      screenFresh = false;
      return;
    }
    // 搶答寫在這個檔案裡；其他遊戲的畫面放在 js/games/<遊戲>-screen.js，用到才載入（見 頁面架構規範.md 第五章）
    const mod = g && g.id !== "quiz" ? PG.games[g.id + ":screen"] : null;
    if (g && g.id !== "quiz" && !mod) {
      if (lastKey !== "loading:" + g.id) {
        lastKey = "loading:" + g.id;
        main.innerHTML = `<section class="stage center"><div class="big-icon pop">⏳</div><h1 class="title">${t("common.loading")}</h1></section>`;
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
    feedbackQr(g);
    screenFresh = false;
  }

  // 資訊板：遊戲模組有 board 畫面就用它（key／html／enter／update），其他時候顯示等待
  function renderBoard(g) {
    hostBar.classList.add("hidden");
    const mod = g && g.phase !== "howto" ? PG.games[g.id + ":screen"] : null;
    if (g && g.phase !== "howto" && !mod) {
      PG.loadGame(g.id, "screen").then(() => { lastKey = null; render(); }).catch((e) => toast(e.message));
    }
    const b = mod && mod.board;
    const key = b ? `board:${g.id}:${b.key(g)}` : "board:wait";
    if (key !== lastKey) {
      lastKey = key;
      clearAnims();
      main.innerHTML = b ? b.html(g, ctx) : `<section class="stage center"><div class="big-icon pop">📋</div><h1 class="title">${t("screen.boardWait")}</h1><div class="muted">${t("screen.boardWaitDesc")}</div></section>`;
      if (b && b.enter) b.enter(g, ctx);
    }
    if (b) b.update(g, ctx);
    screenFresh = false;
  }

  // 意見回應（12-10）：任何遊戲的最終畫面，左下角放 QR Code 讓大家用手機掃（表單自動帶入這個遊戲）
  function feedbackQr(g) {
    let el = document.getElementById("fbQr");
    if (!g || g.phase !== "final") {
      if (el) el.remove();
      return;
    }
    if (!el) {
      el = document.createElement("div");
      el.id = "fbQr";
      el.className = "fb-qr pop";
      el.innerHTML = `<img alt="QR Code"><span></span>`;
      document.body.appendChild(el);
    }
    setSrc(el.querySelector("img"), "/api/qr.svg?text=" + encodeURIComponent(PG.feedbackUrl(g)));
    el.querySelector("span").textContent = t("common.feedbackScan");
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
      `<span><i class="dot online"></i>${t("status.online")} ${c.online}</span>` +
      (c.away ? `<span><i class="dot away"></i>${t("status.away")} ${c.away}</span>` : "") +
      (c.offline ? `<span><i class="dot offline"></i>${t("status.offline")} ${c.offline}</span>` : "");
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
      document.getElementById("step1").textContent = (lobbyStep === 1 ? "1 " : "✓ ") + t("screen.step1");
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
            <div class="join-lbl">${t("screen.joinLabel")}${t2("screen.joinLabel")}</div>
            <div class="code-big">${esc(state.room.code)}</div>
            <img class="qr-big" id="qrImg" alt="QR Code">
            <div class="url-pill"><span id="joinUrl"></span>
              ${multi ? `<button class="btn small blue" data-action="switch-url">${t("screen.switchUrl")}</button>` : ""}</div>
          </div>
          <div class="card players">
            <div class="p-head"><h2>${t("screen.joinedN", { n: `<b class="num" id="pCount">0</b>` })}</h2>
              <span id="pStatus" class="p-status"></span>
              <span class="muted p-tip">${t("screen.kickTip")}</span></div>
            <div class="p-grid" id="playerGrid"></div>
          </div>
        </div>
        <div class="card host-strip">
          <div class="guide"><span class="ic">📺</span><div><b>${t("screen.guide")}</b><span id="guideText"></span></div></div>
          <button class="btn big go" data-action="step" data-step="2" id="nextStepBtn">${t("screen.nextStep")}</button>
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
      `<span class="pill"><i class="dot online"></i>${t("status.online")} ${c.online}</span>` +
      (c.away ? `<span class="pill"><i class="dot away"></i>${t("status.away")} ${c.away}</span>` : "") +
      (c.offline ? `<span class="pill"><i class="dot offline"></i>${t("status.offline")} ${c.offline}</span>` : "");
    const label = { online: t("status.online"), away: t("status.away"), offline: t("status.offline") };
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
      : `<div class="empty-players">${t("screen.scanLeft")}${t2("screen.scanLeft")}</div>`;
    seenPlayers = new Set(players.map((p) => p.id));

    document.getElementById("guideText").textContent = players.length ? t("screen.guideReady") : t("screen.guideEmpty");
    document.getElementById("nextStepBtn").disabled = players.length === 0;
  }

  // ----- 大廳 STAGE 2：選擇遊戲 -----
  function gameIcon(id) {
    const gm = ((info && info.games) || []).find((x) => x.id === id);
    return gm ? gm.icon : "";
  }
  function howtoStageHtml(g) {
    return `
      <section class="stage center howto-stage">
        <div class="big-icon pop">${gameIcon(g.id)}</div>
        <h1 class="title">${esc(tOr(`game.${g.id}.name`, g.name))}${t2(`game.${g.id}.name`)}</h1>
        ${PG.howtoCard(g.id, "screen", { cls: "fade-up hc-big", t2 })}
        <div class="muted howto-hint">${t("screen.howtoHint")}</div>
        ${g.id === "sansha" ? `<button class="btn secondary" data-action="sansha-heroes" id="heroBtn">${sanshaHeroLabel()}</button>` : ""}
      </section>`;
  }

  // 殺三國武將列表（12-20）：關掉的武將記在這台 iPad，開局時當成選項 off 帶給伺服器
  function sanshaOff() {
    try {
      const a = JSON.parse(store("pg:sansha:off") || "[]");
      return Array.isArray(a) ? a : [];
    } catch (e) {
      return [];
    }
  }
  function sanshaHeroLabel() {
    const n = sanshaOff().length;
    return "⚔️ " + (n ? t("screen.sanshaHeroesOff", { n }) : t("screen.sanshaHeroes"));
  }
  function startOptions(gameId) {
    const o = { ...(gameOptions[gameId] || {}) };
    if (gameId === "sansha") o.off = sanshaOff();
    return o;
  }
  function openSanshaHeroes() {
    PG.openSanshaHeroes({
      onDone(off) {
        const b = document.getElementById("heroBtn");
        if (b) b.textContent = sanshaHeroLabel();
        // 已經在開頭說明畫面：改的名單也要告訴伺服器（遊戲到按開始才真的建立）
        if (state.game && state.game.id === "sansha" && state.game.phase === "howto") cmd("game", { type: "options", data: { off } });
      },
    });
  }

  function lobbyStage2Html() {
    return `
      <section class="lobby-wrap">
        <div class="s2-title"><span class="sticker">STAGE 2</span><h1>${t("screen.pickTitle")}${t2("screen.pickTitle")}</h1>
          <span class="s2-acts"><button class="btn small" data-action="score-board" id="scoreBtn" hidden>🏆 ${t("score.open")}</button>
          <button class="btn small secondary reset-btn" data-action="reset-scores">${t("screen.resetScores")}</button></span></div>
        <div class="g-area"><div class="g-grid" id="gameCards"></div></div>
        <div class="card host-strip">
          <div class="opts" id="gameOptions"></div>
          <div class="acts">
            <span id="startHint"></span>
            <button class="btn secondary" data-action="sansha-rank" id="rankBtn" hidden>🏆 ${t("screen.sanshaRank")}</button>
            <button class="btn secondary" data-action="sansha-heroes" id="heroBtn" hidden></button>
            <button class="btn secondary" data-action="show-howto" id="howtoBtn">📖 ${t("screen.showHowto")}</button>
            <button class="btn secondary" data-action="step" data-step="1">${t("screen.backStep1")}</button>
            <button class="btn big" data-action="start" id="startBtn">${t("screen.start")}</button>
          </div>
        </div>
      </section>`;
  }

  function openStage2Howto() {
    const gm = ((info && info.games) || []).find((x) => x.id === selectedGame);
    if (!gm || document.querySelector(".howto-modal")) return;
    const m = document.createElement("div");
    m.className = "howto-modal is-screen";
    m.innerHTML = `${PG.howtoCard(gm.id, "screen", { icon: gm.icon, cls: "pop" })}<button type="button" class="btn big">${t("common.close")}</button>`;
    m.addEventListener("click", () => m.remove());
    document.body.appendChild(m);
  }

  function playersText(gm) {
    const min = gm.minPlayers || 1;
    const max = gm.maxPlayers || 30;
    return t("common.playersRange", { min, max });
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
            ${gm.tag ? `<span class="pill tag">${esc(tOr(`game.${gm.id}.tag`, gm.tag))}</span>` : ""}
            ${sel ? `<span class="pill picked">${t("screen.picked")}</span>` : ""}
            ${gm.available ? "" : `<span class="pill soon-pill">${t("screen.soon")}</span>`}
            <span class="emoji">${gm.icon}</span></span>
          <span class="body"><span class="gn">${esc(tOr(`game.${gm.id}.name`, gm.name))}</span><span class="gd">${esc(tOr(`game.${gm.id}.desc`, gm.description))}</span>
            <span class="stats"><span>${t("screen.statPlayers")}<b>${playersText(gm)}</b></span><span>${t("screen.statRound")}<b>${gm.minutes ? t("common.aboutMin", { n: gm.minutes }) : "—"}</b></span>
              <span>${t("screen.statLevel")}<b class="stars">${"★".repeat(lv)}${"☆".repeat(5 - lv)}</b></span></span></span>
        </button>`;
      })
      .join("");

    const gm = games.find((x) => x.id === selectedGame);
    // 選中的遊戲：規則不常駐，按「📖 看規則」才跳出說明卡（12-13）
    const hwBtn = document.getElementById("howtoBtn");
    hwBtn.hidden = !(gm && gm.available && PG.howtoKeys(gm.id, "screen").length);
    document.getElementById("rankBtn").hidden = selectedGame !== "sansha";
    const heroBtn = document.getElementById("heroBtn");
    heroBtn.hidden = selectedGame !== "sansha";
    heroBtn.textContent = sanshaHeroLabel();
    // 房間總分排行（12-18）：有人拿過分才顯示按鈕
    document.getElementById("scoreBtn").hidden = !state.room.scoreboard;
    const opts = (gameOptions[selectedGame] = gameOptions[selectedGame] || {});
    document.getElementById("gameOptions").innerHTML =
      gm && gm.options
        ? gm.options
            .map((o) => {
              if (opts[o.key] === undefined) opts[o.key] = o.default;
              return `<div class="o"><span>${esc(tOr(`game.${gm.id}.opt.${o.key}`, o.label))}</span><div class="chip-row">${o.choices
                .map(
                  (c) =>
                    `<button class="chip ${opts[o.key] === c.value ? "active" : ""}" data-action="opt" data-key="${o.key}" data-value="${c.value}">${esc(tOr(`game.${gm.id}.opt.${o.key}.${c.value}`, c.label))}</button>`
                )
                .join("")}</div></div>`;
            })
            .join("")
        : "";

    const active = activeCount();
    // 最少人數：選項可以改（殺三國「對手：電腦（測試）」只要 1 人）
    let minP = gm ? gm.minPlayers || 1 : 1;
    if (gm && gm.options)
      gm.options.forEach((o) => {
        const c = o.choices.find((x) => x.value === opts[o.key]);
        if (c && c.minPlayers !== undefined) minP = c.minPlayers;
      });
    const short = gm ? Math.max(0, minP - active) : 0;
    const hint = document.getElementById("startHint");
    hint.className = short ? "need" : "muted";
    hint.textContent = !gm ? "" : active === 0 ? t("screen.waitPlayers") : short ? t("screen.shortN", { n: short }) : t("screen.readyN", { n: active });
    // 要用手機感應器的遊戲（派對冰壺）：手機開的是 http 網址就用不了，先提醒
    if (gm && gm.sensor && !/^https:/.test(baseUrl())) {
      hint.className = "need";
      hint.textContent = t("screen.needHttps");
    }
    document.getElementById("startBtn").disabled = !gm || !gm.available || active === 0 || short > 0;
  }

  // ----- 搶答 -----
  function quizHtml(g) {
    const meta = `<div class="q-meta">⚡ ${t("game.quiz.name")} · ${t("quiz.qOf", { n: g.qIndex + 1, total: g.total })}</div>`;
    const q = g.question || {};
    if (g.phase === "intro") {
      return `
        <section class="stage center">
          <div class="big-icon pop">⚡</div>
          <h1 class="title">${t("game.quiz.name")}${t2("game.quiz.name")}</h1>
          <ul class="rules fade-up">
            ${PG.howtoKeys("quiz", "screen").map((k) => `<li>${t(k)}${t2(k)}</li>`).join("")}
          </ul>
          <div class="muted" style="font-size:1.3rem">${t("quiz.introMeta", { total: g.total, sec: g.answerMs / 1000 })}</div>
          <div class="count-big" id="cd"></div>
        </section>`;
    }
    if (g.phase === "reading") {
      return `
        <section class="stage">
          ${meta}
          <div class="q-lead fade-up">${esc(q.lead)}</div>
          <div class="hint">${state.room.voice ? t("quiz.listen") : t("quiz.look")}</div>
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
          <div class="answered">${t("quiz.answeredCount", { a: `<b id="ansCount">0</b>`, n: `<span id="actCount">0</span>` })}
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
            <span class="nm">${r.correct ? "✅" : "❌"} ${esc(r.left ? t("common.leftPlayer") : r.name)}${fast ? ` <span class="badge-fast">${t("quiz.fastest")}</span>` : ""}</span>
            <span class="tm">${fmtSec(r.reactionMs)}</span>
            <span class="sc ${r.score >= 0 ? "score-pos" : "score-neg"}" data-score="${r.score}">${fmtScore(r.score)}</span></div>`;
        }),
        ...missing.map(
          (p, j) => `<div class="res-row none" style="animation-delay:${Math.min((results.length + j) * 0.08, 1.6)}s">
            <span class="rk">–</span><span class="avatar">${esc(p.avatar)}</span>
            <span class="nm">⏰ ${esc(p.name)}</span><span class="tm">${t("quiz.notAnswered")}</span><span class="sc">0</span></div>`
        ),
      ];
      const half = Math.ceil(rows.length / 2);
      return `
        <section class="stage reveal-stage">
          <div class="q-row">${meta}<div class="q-meta">${t(isLast ? "quiz.toFinal" : "quiz.toNext", { s: `<span id="cd"></span>` })}</div></div>
          <div class="rv" id="rv" data-show="a">
            <div class="rv-pane rv-a">
              <div class="q-lead small">${esc(q.lead)}</div>
              <div class="options small">
                ${[0, 1]
                  .map(
                    (i) => `<div class="opt ${i === 0 ? "a" : "b"} ${q.correct === i ? "correct" : "wrong"}">
                      <span class="tag">${i === 0 ? "A" : "B"}</span>${q.correct === i ? "✅ " : ""}${esc(q.options[i])}
                      <span class="cnt">${t("common.people", { n: i === 0 ? countA : countB })}</span></div>`
                  )
                  .join("")}
              </div>
              ${q.explanation ? `<div class="explain">💡 ${esc(q.explanation)}</div>` : ""}
              <div class="card rv-card">
                <h3>${t("quiz.thisQ")}</h3>
                <div class="scroller" id="scrollA">
                  ${
                    rows.length
                      ? `<div class="res-list ${rows.length > 8 ? "cols2" : ""}" style="--rows:${half}">${rows.join("")}</div>`
                      : `<div class="muted">${t("quiz.nobody")}</div>`
                  }
                </div>
              </div>
            </div>
            <div class="rv-pane rv-b">
              <div class="rv-title">📊 ${t("quiz.board")} <span class="muted">· ${esc(q.lead)}</span></div>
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
          <h1 class="title">🏆 ${t("quiz.finalTitle")}${t2("quiz.finalTitle")}</h1>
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
      banner.textContent = t("common.paused");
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
      speech.speak(t("quiz.sayAnswer", { a: g.question.options[g.question.correct] }), undefined, "excited");
    } else if (g.phase === "final" && g.leaderboard && g.leaderboard[0]) {
      spokenKey = key;
      speech.speak(t("quiz.sayWinner", { name: g.leaderboard[0].name }), undefined, "excited");
    }
  }

  function renderHostBar(g, mod) {
    if (watch || !g || g.phase === "final") {
      hostBar.classList.add("hidden");
      return;
    }
    const nextLabel = mod && mod.nextLabel ? mod.nextLabel(g) : {
      intro: t("host.skip"),
      reading: t("quiz.hostOpen"),
      open: t("quiz.hostReveal"),
      reveal: g.qIndex >= g.total - 1 ? t("host.results") : t("host.nextQ"),
    }[g.phase];
    hostBar.classList.remove("hidden");
    hostBar.innerHTML = `
      <button class="btn secondary" data-action="${g.paused ? "resume" : "pause"}">${g.paused ? t("host.resume") : t("host.pause")}</button>
      ${nextLabel ? `<button class="btn go" data-action="next">${nextLabel}</button>` : ""}
      <button class="btn danger" data-action="end">${t("host.end")}</button>`;
  }

  // ---------- 給遊戲畫面模組用的工具（js/games/<遊戲>-screen.js）----------
  const ctx = {
    get state() {
      return state;
    },
    cmd,
    esc,
    fx,
    isBoard: !!boardKey,
    isWatch: watch,
    // 資訊板網址（地圖那台秀 QR Code 用）
    boardUrl(key) {
      return baseUrl() + "/screen.html?room=" + code + "&board=" + encodeURIComponent(key);
    },
    toast,
    setDue,
    setBar,
    speech,
    later,
    playerById,
    t2,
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
      cmd("start", { gameId: selectedGame, options: startOptions(selectedGame) });
    } else if (a === "kick") {
      const p = playerById(el.dataset.id);
      if (p && confirm(t("screen.confirmKick", { name: p.name }))) cmd("kick", { playerId: p.id });
    } else if (a === "switch-url") {
      urlIndex++;
      render();
    } else if (a === "reset-scores") {
      if (confirm(t("screen.confirmReset"))) cmd("resetScores");
    } else if (a === "score-board") {
      PG.openScoreboard("screen", state.room.scoreboard, { code: state.room.code });
    } else if (a === "sansha-heroes") {
      openSanshaHeroes();
    } else if (a === "sansha-rank") {
      PG.openSanshaRank();
    } else if (a === "show-howto") {
      openStage2Howto();
    } else if (a === "step") {
      setLobby({ step: Number(el.dataset.step) === 2 ? 2 : 1 });
      render();
    } else if (a === "pause" || a === "resume" || a === "next") {
      cmd("game", { type: a });
    } else if (a === "end") {
      if (confirm(t("screen.confirmEnd"))) cmd("end");
    } else if (a === "lobby") {
      cmd("end");
    } else if (a === "again") {
      speech.unlock();
      const gameId = state.game.id;
      await cmd("end");
      cmd("start", { gameId, options: startOptions(gameId) });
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
    else speech.stop();
    cmd("voice", { on });
  });

  // 音效開關（記在這台大螢幕的 localStorage）
  const sfxBtn = document.getElementById("sfxBtn");
  const showSfx = () => {
    sfxBtn.classList.toggle("off", !PG.sfx.on);
    sfxBtn.textContent = PG.sfx.on ? "🎵" : "🔕";
  };
  showSfx();
  sfxBtn.addEventListener("click", () => {
    PG.sfx.setOn(!PG.sfx.on);
    showSfx();
  });

  // 大螢幕語言：右上角按鈕，換了會重新整理（房間靠 hostKey 自動接回）
  const langBtn = document.getElementById("langBtn");
  langBtn.textContent = "🌐 " + PG.i18n.info(PG.i18n.nextLang()).label;
  langBtn.addEventListener("click", () => PG.i18n.setLang(PG.i18n.nextLang()));

  const fsBtn = document.getElementById("fsBtn");
  if (!document.documentElement.requestFullscreen) fsBtn.classList.add("hidden");
  fsBtn.addEventListener("click", () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen().catch(() => {});
  });
})();
