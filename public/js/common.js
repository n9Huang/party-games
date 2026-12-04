// 大螢幕和手機共用：連線、等待畫面、伺服器時間、倒數計時、小工具。
(function () {
  const overlay = document.createElement("div");
  overlay.id = "conn-overlay";
  overlay.innerHTML = `<div class="spinner"></div><div id="conn-msg">遊戲建立中，請稍候…</div>`;
  document.addEventListener("DOMContentLoaded", () => document.body.appendChild(overlay));

  // 禁止縮放：iOS Safari 會無視 viewport 的 user-scalable=no，雙指縮放要另外擋
  document.addEventListener("gesturestart", (e) => e.preventDefault());

  const socket = io({ transports: ["websocket", "polling"] });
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
  socket.on("disconnect", () => showOverlay("連線中斷，重新連線中…"));
  socket.on("connect_error", () => showOverlay(everConnected ? "連線中斷，重新連線中…" : "遊戲建立中，請稍候…"));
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
      const cb = (err, res) => resolve(err ? { ok: false, error: "伺服器沒有回應" } : res || { ok: true });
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
    return (ms / 1000).toFixed(2) + " 秒";
  }

  window.PG = { socket, emit, serverNow, esc, store, toast, fmtScore, fmtSec, showOverlay, hideOverlay };
})();
