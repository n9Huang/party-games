// 大螢幕和手機共用：連線、等待畫面、伺服器時間、倒數計時、小工具。
// 要在 i18n.js 之後載入：語言檔載好才連線，畫面第一次出現就是正確的語言。
(function () {
  const { t } = PG;
  const overlay = document.createElement("div");
  overlay.id = "conn-overlay";
  overlay.innerHTML = `<div class="spinner"></div><div id="conn-msg"></div>`;
  document.addEventListener("DOMContentLoaded", () => document.body.appendChild(overlay));

  // 禁止縮放：iOS Safari 會無視 viewport 的 user-scalable=no，雙指縮放要另外擋
  document.addEventListener("gesturestart", (e) => e.preventDefault());

  const socket = io({ transports: ["websocket", "polling"], autoConnect: false });
  PG.i18n.ready.then(() => {
    if (!socket.connected && !overlayLocked) overlay.querySelector("#conn-msg").textContent = t("common.connecting");
    socket.connect();
  });
  let offset = 0;
  let everConnected = false;

  let overlayLocked = false;
  // final=true：最終訊息（例如被踢出、在別的裝置開啟），不轉圈，之後也不會被連線狀態蓋掉
  function showOverlay(msg, final) {
    if (overlayLocked) return;
    overlay.querySelector("#conn-msg").textContent = msg;
    overlay.querySelector(".spinner").classList.toggle("hidden", !!final);
    overlay.classList.remove("hidden");
    if (final) overlayLocked = true;
  }
  function hideOverlay() {
    if (!overlayLocked) overlay.classList.add("hidden");
  }

  socket.on("connect", () => {
    everConnected = true;
    hideOverlay();
  });
  socket.on("disconnect", () => showOverlay(t("common.reconnecting")));
  socket.on("connect_error", () => showOverlay(everConnected ? t("common.reconnecting") : t("common.connecting")));
  socket.on("rtt", (cb) => typeof cb === "function" && cb());
  socket.on("state", (s) => {
    if (s && s.serverNow) offset = s.serverNow - Date.now();
    if (s && s.theme) applyTheme(s.theme);
  });

  // 主題由伺服器決定（state.theme），斷線重連也會還原；網址列顏色跟著換
  function applyTheme(theme) {
    const root = document.documentElement;
    const dark = theme === "dark";
    if (dark === (root.dataset.theme === "dark")) return;
    if (dark) root.dataset.theme = "dark";
    else delete root.dataset.theme;
    const meta = document.querySelector("meta[name=theme-color]");
    if (meta) meta.content = getComputedStyle(root).getPropertyValue("--bg").trim();
  }

  // 送出事件並等回覆（Promise）
  function emit(event, data) {
    return new Promise((resolve) => {
      const cb = (err, res) => resolve(err ? { ok: false, error: t("common.noResponse"), errorKey: "common.noResponse" } : res || { ok: true });
      if (data === undefined) socket.timeout(8000).emit(event, cb);
      else socket.timeout(8000).emit(event, data, cb);
    });
  }

  function serverNow() {
    return Date.now() + offset;
  }

  // 倒數計時：任何元素加上 data-due="伺服器時間(ms)" 就會自動顯示剩餘秒數；
  // 加上 data-span="總長度(ms)" 的元素會用 --progress 顯示進度條
  function tick() {
    const now = serverNow();
    document.querySelectorAll("[data-due]").forEach((el) => {
      const due = Number(el.dataset.due);
      const remain = Math.max(0, due - now);
      if (el.dataset.span) {
        const span = Number(el.dataset.span);
        el.style.setProperty("--progress", span > 0 ? (remain / span).toFixed(4) : 0);
      } else {
        const sec = Math.ceil(remain / 1000);
        if (el.textContent !== String(sec)) el.textContent = sec;
      }
    });
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  function store(key, value) {
    try {
      if (value === undefined) return localStorage.getItem(key);
      if (value === null) localStorage.removeItem(key);
      else localStorage.setItem(key, value);
    } catch (e) {
      return null;
    }
  }

  let toastTimer = null;
  function toast(msg) {
    let el = document.querySelector(".toast");
    if (!el) {
      el = document.createElement("div");
      el.className = "toast";
      document.body.appendChild(el);
    }
    el.textContent = msg;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.remove(), 2600);
  }

  function fmtScore(n) {
    const v = Math.round(n * 10) / 10;
    return (v > 0 ? "+" : "") + v;
  }
  function fmtSec(ms) {
    return t("common.secDec", { n: (ms / 1000).toFixed(2) });
  }

  // ---------- 動態效果（所有遊戲共用；規則見 頁面架構規範.md「動態效果」）----------
  const reduceMotion = () => window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  const fx = {
    // 重播一個 class 動畫（同一個元素連續觸發也會重新跑）
    restart(el, cls) {
      if (!el) return;
      el.classList.remove(cls);
      void el.offsetWidth;
      el.classList.add(cls);
    },
    // 數字跳動：from → to（ease-out），結束時彈一下；有小數就顯示 1 位
    countUp(el, from, to, ms = 700, fmt) {
      if (!el) return;
      const dec = !Number.isInteger(from) || !Number.isInteger(to);
      const show = fmt || ((v) => (dec ? (Math.round(v * 10) / 10).toFixed(1).replace(/\.0$/, "") : Math.round(v)));
      if (reduceMotion() || from === to) {
        el.textContent = show(to);
        return;
      }
      const t0 = performance.now();
      const step = (t) => {
        const p = Math.min(1, (t - t0) / ms);
        const e = 1 - Math.pow(1 - p, 3);
        el.textContent = show(from + (to - from) * e);
        if (p < 1) requestAnimationFrame(step);
        else {
          el.textContent = show(to);
          fx.restart(el, "num-bump");
        }
      };
      requestAnimationFrame(step);
    },
    // 加分／扣分飛字：從元素上方飄起淡出；kind = "plus" | "minus"
    floatText(anchor, text, kind) {
      if (!anchor || reduceMotion()) return;
      if (getComputedStyle(anchor).position === "static") anchor.style.position = "relative";
      const s = document.createElement("span");
      s.className = "float-pts " + (kind || "plus");
      s.textContent = text;
      anchor.appendChild(s);
      setTimeout(() => s.remove(), 1200);
    },
    // 名次移動（FLIP）：記住舊位置 → reorder() 重新排列 DOM → 每列從舊位置滑到新位置
    // 新出現的列（沒有舊位置）從下方淡入；往上爬的列亮綠框
    flip(container, reorder, ms = 650) {
      if (!container) return;
      const before = new Map([...container.children].map((el) => [el, el.getBoundingClientRect().top]));
      reorder();
      if (reduceMotion()) return;
      [...container.children].forEach((el) => {
        const top = el.getBoundingClientRect().top;
        if (!before.has(el)) {
          el.animate([{ transform: "translateY(20px)", opacity: 0 }, { transform: "none", opacity: 1 }], { duration: ms, easing: "ease-out" });
          return;
        }
        const dy = before.get(el) - top;
        if (Math.abs(dy) < 1) return;
        el.animate([{ transform: `translateY(${dy}px)` }, { transform: "none" }], { duration: ms, easing: "cubic-bezier(.2,.9,.25,1.15)" });
        if (dy > 0) setTimeout(() => fx.restart(el, "row-flash"), ms * 0.6);
      });
    },
    // 彩帶：只在答對、第 1 名、勝利時用
    confetti(host, n = 26) {
      if (reduceMotion()) return;
      host = host || document.body;
      const box = document.createElement("div");
      box.className = "confetti" + (host === document.body ? " fixed" : "");
      const colors = ["var(--accent)", "var(--primary)", "var(--secondary)", "var(--ok)", "var(--opt-b)", "var(--opt-d)"];
      for (let i = 0; i < n; i++) {
        const p = document.createElement("i");
        p.style.left = Math.random() * 100 + "%";
        p.style.background = colors[i % colors.length];
        p.style.setProperty("--dx", Math.random() * 160 - 80 + "px");
        p.style.setProperty("--rot", Math.random() * 720 - 360 + "deg");
        p.style.animationDelay = Math.random() * 0.4 + "s";
        box.appendChild(p);
      }
      host.appendChild(box);
      setTimeout(() => box.remove(), 2400);
    },
    // 震動（iOS 不支援就略過）
    vibrate(pattern) {
      try {
        if (navigator.vibrate) navigator.vibrate(pattern);
      } catch (e) {}
    },
    sign(v) {
      const r = Math.round(v * 10) / 10;
      return r > 0 ? "+" + r : r < 0 ? "−" + Math.abs(r) : "0";
    },
  };

  // ---------- 玩法說明卡（12-11，共用）：文字放主語言檔 game.<遊戲>.howto.1…5（大螢幕）、game.<遊戲>.phHowto.1…3（手機） ----------
  function howtoKeys(id, role) {
    const pre = role === "play" ? `game.${id}.phHowto.` : `game.${id}.howto.`;
    const keys = [];
    for (let i = 1; i <= 5 && PG.tOr(pre + i, ""); i++) keys.push(pre + i);
    return keys;
  }
  // opts：icon（遊戲圖示）、cls（額外 class）、t2（大螢幕第二語言小字函式）
  function howtoCard(id, role, opts) {
    const o = opts || {};
    const keys = howtoKeys(id, role);
    if (!keys.length) return "";
    const name = PG.tOr(`game.${id}.name`, id);
    const title = role === "play" ? t("common.howtoTitle") : `${o.icon ? o.icon + " " : ""}${esc(name)}`;
    return `<div class="card howto-card ${role === "play" ? "is-play" : "is-screen"} ${o.cls || ""}">
      <div class="hc-title">${title}</div>
      <ul class="hc-list">${keys.map((k) => `<li>${t(k)}${o.t2 ? o.t2(k) : ""}</li>`).join("")}</ul></div>`;
  }

  // ---------- 遊戲畫面模組：用到哪款遊戲才載入那款的 js／css／語言檔（首頁、大廳不會變肥）----------
  // 檔案：js/games/<遊戲>-<screen|play>.js、css/games/<遊戲>.css、i18n/<遊戲>.<語言>.json；
  // 模組載入後自己登記到 PG.games["<遊戲>:<角色>"]
  const games = {};
  const loading = {};
  function loadGame(id, role) {
    const key = id + ":" + role;
    if (games[key]) return Promise.resolve(games[key]);
    if (loading[key]) return loading[key];
    if (!/^[a-z0-9-]+$/.test(id)) return Promise.reject(new Error("bad game id"));
    if (!document.querySelector(`link[data-game-css="${id}"]`)) {
      const link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = `css/games/${id}.css`;
      link.dataset.gameCss = id;
      document.head.appendChild(link);
    }
    const script = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = `js/games/${id}-${role}.js`;
      s.onload = () => (games[key] ? resolve(games[key]) : reject(new Error(t("common.loadFail") + " " + key)));
      s.onerror = () => {
        delete loading[key];
        reject(new Error(t("common.loadFail") + " " + s.src));
      };
      document.body.appendChild(s);
    });
    loading[key] = Promise.all([script, PG.i18n.loadNs(id, extraLangs)]).then(([mod]) => mod);
    return loading[key];
  }

  // 大螢幕第二語言：遊戲語言檔也要載那個語言
  let extraLangs = [];
  function setExtraLangs(list) {
    extraLangs = list || [];
  }

  // 殺三國排行榜（12-14）：用到才載入 js/games/sansha-rank.js＋css，蓋一層在畫面上
  function openSanshaRank(opts) {
    if (!document.querySelector('link[data-rank-css]')) {
      const link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = "css/games/sansha-rank.css";
      link.dataset.rankCss = "1";
      document.head.appendChild(link);
    }
    if (PG.sanshaRank) return PG.sanshaRank.open(opts);
    const s = document.createElement("script");
    s.src = "js/games/sansha-rank.js";
    s.onload = () => PG.sanshaRank && PG.sanshaRank.open(opts);
    document.body.appendChild(s);
  }

  // 殺三國武將列表（12-20）：用到才載入 js/games/sansha-heroes.js＋css
  function openSanshaHeroes(opts) {
    if (!document.querySelector("link[data-heroes-css]")) {
      const link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = "css/games/sansha-heroes.css";
      link.dataset.heroesCss = "1";
      document.head.appendChild(link);
    }
    if (PG.sanshaHeroes) return PG.sanshaHeroes.open(opts);
    const s = document.createElement("script");
    s.src = "js/games/sansha-heroes.js";
    s.onload = () => PG.sanshaHeroes && PG.sanshaHeroes.open(opts);
    document.body.appendChild(s);
  }

  // 房間總分排行（12-18）：用到才載入 js/scoreboard.js＋css；role "screen"｜"phone"，board 是伺服器給的排行
  function openScoreboard(role, board, room) {
    if (!document.querySelector("link[data-sb-css]")) {
      const link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = "css/scoreboard.css";
      link.dataset.sbCss = "1";
      document.head.appendChild(link);
    }
    if (PG.scoreboard) return PG.scoreboard.open(role, board, room);
    const s = document.createElement("script");
    s.src = "js/scoreboard.js";
    s.onload = () => PG.scoreboard && PG.scoreboard.open(role, board, room);
    document.body.appendChild(s);
  }

  Object.assign(PG, { socket, emit, serverNow, esc, store, toast, fmtScore, fmtSec, showOverlay, hideOverlay, fx, games, loadGame, setExtraLangs, howtoKeys, howtoCard, openSanshaRank, openSanshaHeroes, openScoreboard });
})();
