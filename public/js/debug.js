// 除錯面板：網址加 #debug 開啟（開一次會記住），面板上按「關閉」才會取消。
// 攔截 console.log/warn/error、JS 錯誤、Promise 未處理錯誤，顯示版本、裝置、連線、延遲等資訊。
// 這支要放在 <head> 最前面載入，才攔得到其他程式的 log。
(function () {
  const KEY = "pg:debug";
  let on = false;
  try {
    if (location.hash === "#debug") localStorage.setItem(KEY, "1");
    on = localStorage.getItem(KEY) === "1";
  } catch (e) {
    on = location.hash === "#debug";
  }
  window.addEventListener("hashchange", () => {
    if (location.hash === "#debug" && !on) {
      try {
        localStorage.setItem(KEY, "1");
      } catch (e) {}
      location.reload();
    }
  });
  if (!on) return;

  const MAX = 300;
  const logs = [];
  let logEl = null;

  function fmt(v) {
    if (v instanceof Error) return v.stack || v.message;
    if (typeof v === "object" && v !== null) {
      try {
        return JSON.stringify(v);
      } catch (e) {
        return String(v);
      }
    }
    return String(v);
  }
  function add(level, args) {
    const t = new Date().toTimeString().slice(0, 8);
    const entry = { level, text: `[${t}] ${args.map(fmt).join(" ")}` };
    logs.push(entry);
    if (logs.length > MAX) logs.shift();
    if (logEl) {
      appendLine(entry);
      while (logEl.children.length > MAX) logEl.firstChild.remove();
    }
  }
  function appendLine(entry) {
    const d = document.createElement("div");
    d.className = entry.level;
    d.textContent = entry.text;
    logEl.appendChild(d);
    logEl.scrollTop = logEl.scrollHeight;
  }

  ["log", "info", "warn", "error"].forEach((level) => {
    const orig = console[level].bind(console);
    console[level] = (...args) => {
      add(level === "info" ? "log" : level, args);
      orig(...args);
    };
  });
  window.addEventListener("error", (e) => add("error", [`JS 錯誤：${e.message} @ ${e.filename}:${e.lineno}`]));
  window.addEventListener("unhandledrejection", (e) => add("error", ["Promise 未處理：", e.reason]));

  let version = "…";
  let rtt = null;

  function safeArea() {
    const probe = document.createElement("div");
    probe.style.cssText =
      "position:fixed;visibility:hidden;padding:var(--safe-top) var(--safe-right) var(--safe-bottom) var(--safe-left)";
    document.body.appendChild(probe);
    const cs = getComputedStyle(probe);
    const r = `上${cs.paddingTop} 右${cs.paddingRight} 下${cs.paddingBottom} 左${cs.paddingLeft}`;
    probe.remove();
    return r;
  }

  function infoText() {
    const s = window.PG && PG.socket;
    const standalone = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
    const lines = [
      `版本 ${version} · 頁面 ${location.pathname}`,
      `連線 ${s ? (s.connected ? "已連線 (" + s.io.engine.transport.name + ")" : "未連線") : "-"} · 延遲 ${rtt == null ? "-" : rtt + "ms"} · 與伺服器時差 ${window.PG ? Math.round(PG.serverNow() - Date.now()) + "ms" : "-"}`,
      `HTTPS ${window.isSecureContext ? "是" : "否"} · 螢幕常亮 ${"wakeLock" in navigator && window.isSecureContext ? "可用" : "不可用"} · PWA ${standalone ? "是" : "否"} · SW ${navigator.serviceWorker && navigator.serviceWorker.controller ? "有" : "無"}`,
      `畫面 ${innerWidth}×${innerHeight} @${devicePixelRatio}x · 安全區 ${safeArea()} · ${document.visibilityState}`,
      navigator.userAgent,
    ];
    return lines.join("\n");
  }

  function build() {
    const panel = document.createElement("div");
    panel.id = "pg-debug";
    panel.innerHTML = `
      <div class="dbg-head"><b>🐞 除錯面板</b>
        <button data-dbg="copy">複製</button><button data-dbg="clear">清除</button>
        <button data-dbg="fold">收合</button><button data-dbg="close">關閉</button></div>
      <div class="dbg-info"></div>
      <div class="dbg-log"></div>`;
    document.body.appendChild(panel);
    const infoEl = panel.querySelector(".dbg-info");
    logEl = panel.querySelector(".dbg-log");
    logs.forEach(appendLine);

    const refresh = () => (infoEl.textContent = infoText());
    refresh();
    setInterval(refresh, 2000);

    fetch("/api/info")
      .then((r) => r.json())
      .then((j) => (version = j.version || "?"))
      .catch(() => (version = "讀取失敗"));

    if (window.PG && PG.socket) {
      const s = PG.socket;
      s.on("connect", () => add("log", ["🔌 已連線 id=" + s.id]));
      s.on("disconnect", (reason) => add("warn", ["🔌 斷線：" + reason]));
      s.on("connect_error", (e) => add("warn", ["🔌 連線錯誤：" + e.message]));
      const ping = () => {
        if (!s.connected) return;
        const t = performance.now();
        s.timeout(3000).emit("debug:ping", (err) => {
          if (!err) rtt = Math.round(performance.now() - t);
          refresh();
        });
      };
      s.on("connect", ping);
      ping();
      setInterval(ping, 2000);
    }
    document.addEventListener("visibilitychange", () => add("log", ["👁 畫面 " + document.visibilityState]));

    panel.addEventListener("click", (e) => {
      const b = e.target.closest("[data-dbg]");
      if (!b) return;
      const act = b.dataset.dbg;
      if (act === "copy") {
        const text = infoText() + "\n\n" + logs.map((l) => l.text).join("\n");
        const fallback = () => {
          const ta = document.createElement("textarea");
          ta.value = text;
          document.body.appendChild(ta);
          ta.select();
          document.execCommand("copy");
          ta.remove();
        };
        if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(text).catch(fallback);
        else fallback();
        b.textContent = "已複製";
        setTimeout(() => (b.textContent = "複製"), 1500);
      } else if (act === "clear") {
        logs.length = 0;
        logEl.innerHTML = "";
      } else if (act === "fold") {
        const hidden = logEl.style.display === "none";
        logEl.style.display = hidden ? "" : "none";
        infoEl.style.display = hidden ? "" : "none";
        b.textContent = hidden ? "收合" : "展開";
      } else if (act === "close") {
        try {
          localStorage.removeItem(KEY);
        } catch (err) {}
        panel.remove();
        if (location.hash === "#debug") history.replaceState(null, "", location.pathname + location.search);
      }
    });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", build);
  else build();
})();
