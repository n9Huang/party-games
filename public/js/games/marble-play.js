// 冰上滾球：手機畫面。由 play.js 在遊戲開始時才載入，登記到 PG.games["marble:play"]。
// 手機是控制器（遊戲畫面只在大螢幕）：
//   瞄準：左右拖曳（預設對準中心，最多偏 45°），即時送大螢幕畫瞄準線
//   發射：按住大按鈕 → 輕甩 → 放開＝鎖定力道（沒按住怎麼晃都不會發射）；備案：在螢幕上往上滑
//   滑行：手機橫拿，像方向盤左右轉＝微調方向（以球的行進方向為準）；沒感應器就用 ◀ ▶ 按鈕
// 感應器要 https；iPhone 每次開頁都要按一次「允許動作感應」。
(function () {
  const { esc, t } = PG;
  const DEBUG = /debug/.test(location.hash);

  // ---------- 數值（真機試玩後再調） ----------
  const AIM_MAX = 45; // 度
  const AIM_SPAN = 90; // 拖滿整個瞄準區＝90°
  const FLICK_MIN = 4; // 甩動加速度低於這個＝沒甩（m/s²）
  const FLICK_FULL = 14; // 沒校正時：輕甩到這個就是 100%
  const SWIPE_FULL = 2.2; // 滑動發射：每毫秒 2.2 px 就是 100%
  const DEAD = 5, FULL = 30; // 轉向：中間 5° 不動，轉到 30° 就是全力
  const STEER_TAU = 0.1; // 轉向平滑（秒）
  const pName = (p) => (p && p.left ? t("common.leftPlayer") : (p && p.name) || "");

  // ---------- 感應器 ----------
  const sensor = { on: false, got: false, G: { x: 0, y: 0, z: 0 }, lin: 0, roll: 0, lastT: 0 };
  let inv = Number(PG.store("pg:mb:inv")) || 0; // 往右轉時 roll 的正負號（校正後存起來）
  let cal = Number(PG.store("pg:mb:cal")) || 0; // 這個人輕甩的 100%
  let mode = PG.store("pg:mb:mode") || "sensor"; // sensor＝甩手機／方向盤；touch＝滑動發射＋按鈕轉向
  const secure = window.isSecureContext && typeof DeviceMotionEvent !== "undefined";
  function onMotion(e) {
    const g = e.accelerationIncludingGravity;
    if (!g || g.x == null) return;
    const now = performance.now(), dt = sensor.lastT ? Math.min(0.1, (now - sensor.lastT) / 1000) : 0.016;
    sensor.lastT = now;
    const G = sensor.G;
    if (!sensor.got) {
      sensor.got = true;
      G.x = g.x; G.y = g.y; G.z = g.z;
    }
    const k = 1 - Math.exp(-dt / 0.15);
    G.x += (g.x - G.x) * k; G.y += (g.y - G.y) * k; G.z += (g.z - G.z) * k;
    const l = e.acceleration && e.acceleration.x != null ? e.acceleration : { x: g.x - G.x, y: g.y - G.y, z: g.z - G.z };
    sensor.lin = Math.hypot(l.x || 0, l.y || 0, l.z || 0);
    // 橫拿時，方向盤式左右轉、或平放左右傾，都是重力在手機短邊（y 軸）的分量在變
    sensor.roll = (Math.atan2(G.y, Math.hypot(G.x, G.z)) * 180) / Math.PI;
    if (flick.holding) flick.peak = Math.max(flick.peak, sensor.lin);
  }
  async function startSensor(ctx) {
    try {
      if (typeof DeviceMotionEvent.requestPermission === "function" && (await DeviceMotionEvent.requestPermission()) !== "granted") {
        PG.toast(t("marble.ph.denied"));
        return;
      }
    } catch (e) {
      PG.toast(t("marble.ph.denied"));
      return;
    }
    if (!sensor.on) addEventListener("devicemotion", onMotion);
    sensor.on = true;
    setTimeout(() => {
      if (!sensor.got) PG.toast(t("marble.ph.noData"));
      ctx.rerender();
    }, 700);
  }
  const ready = () => sensor.on && sensor.got;
  const useTouch = () => mode === "touch" || !secure;

  // 轉向：−1（左）～ 1（右）；死區 → 反應曲線（小角度更細）→ 平滑
  let steerSm = 0;
  function steerRead(dt) {
    let raw = 0;
    if (useTouch() || !ready()) raw = (btn.r ? 1 : 0) - (btn.l ? 1 : 0);
    else {
      const a = (inv || 1) * sensor.roll, m = Math.abs(a);
      const v = Math.max(0, Math.min(1, (m - DEAD) / (FULL - DEAD)));
      raw = Math.sign(a) * Math.pow(v, 1.5);
    }
    steerSm += (raw - steerSm) * (1 - Math.exp(-dt / STEER_TAU));
    if (Math.abs(steerSm) < 0.01) steerSm = 0;
    return steerSm;
  }

  // ---------- 本機狀態 ----------
  let calStep = 0; // 準備時的校正：0 啟用感應 → 1 橫拿往右轉 → 2 試甩 → 3 完成
  let calHold = 0;
  const flick = { holding: false, peak: 0 };
  const btn = { l: false, r: false };
  let aimDeg = 0, aimFor = 0; // 瞄準角度、屬於哪一局
  let lockedFor = 0; // 已經發射的那一局（等伺服器回來前不能再按）
  let lastAimSent = 0;
  let timer = null;
  let ctxRef = null;

  function key(g) {
    const sensorState = secure ? (ready() ? "ok" : sensor.on ? "wait" : "off") : "no";
    if (g.phase !== "aim") lockedFor = 0;
    return [g.phase, g.round, g.seated, g.paused, sensorState, mode, g.phase === "ready" ? calStep + ":" + g.calibrated : "",
      g.phase === "aim" ? g.locked || lockedFor === g.round : "", g.phase === "result" ? JSON.stringify(g.myRound) : "", g.autoFired, howtoOpen].join("|");
  }

  // 需要感應器的畫面先擋：沒允許 → 大按鈕（觸控模式不用）
  function sensorGate() {
    if (useTouch() || DEBUG) return "";
    if (!ready()) {
      return `<div class="card stage-card wait-card"><div class="huge">📱</div><div class="big-text">${t("marble.ph.enableTitle")}</div>
        <div class="muted">${t("marble.ph.enableDesc")}</div></div>
        <button class="btn big go" data-mb="sensor">${t("marble.ph.enable")}</button>
        <button class="btn secondary" data-mb="touch">${t("marble.ph.useTouch")}</button>`;
    }
    return "";
  }

  function view(g, ctx) {
    ctxRef = ctx;
    const help = g.phase !== "ready" && g.phase !== "final" ? `<button class="btn small secondary mb-help" data-mb="help" aria-label="${esc(t("marble.ph.howtoTitle"))}">?</button>` : "";
    const top = ctx.meBar((g.round ? `<span class="mb-tbadge num">${t("marble.roundOf", { n: g.round, total: g.rounds })}</span>` : "") + help);
    let body = "";
    if (g.phase === "ready") body = readyView(g, ctx);
    else if (g.phase === "final") body = finalView(g, ctx);
    else if (!g.seated) body = benchView(ctx);
    else if (g.phase === "aim") body = aimView(g);
    else if (g.phase === "roll") body = rollView(g);
    else if (g.phase === "result") body = resultView(g);
    if (howtoOpen && g.phase !== "ready" && g.phase !== "final") body = howtoCard() + body;
    return `${top}<div class="ph-main mb-ph">${body}</div>${ctx.pausedHtml(g)}`;
  }

  // ---- 準備＋校正 ----
  // 玩法說明卡（手機版只寫「你要做什麼」）：準備時一直顯示，遊戲中按右上「?」打開
  const HOWTO_KEYS = ["marble.ph.howto.1", "marble.ph.howto.2", "marble.ph.howto.3"];
  let howtoOpen = false;
  const howtoCard = () =>
    `<div class="card mb-howtoph"><div class="mb-h">${t("marble.ph.howtoTitle")}</div>${HOWTO_KEYS.map((k) => `<div>${t(k)}</div>`).join("")}</div>`;

  function readyView(g, ctx) {
    return howtoCard() + readyBody(g, ctx);
  }
  function readyBody(g, ctx) {
    const modeBtn = `<button class="btn small secondary" data-mb="${useTouch() ? "sensorMode" : "touch"}">${useTouch() ? t("marble.ph.useSensor") : t("marble.ph.useTouch")}</button>`;
    if (g.calibrated && calStep !== 1 && calStep !== 2) {
      return `<div class="card stage-card wait-card pop"><div class="huge">✅</div><div class="big-text">${t("marble.ph.calDone")}</div><div class="muted">${t("marble.ph.waitStart")}</div></div>
        <div class="sticker mb-tip">${t("marble.ph.gentle")}</div>
        ${useTouch() ? "" : `<button class="btn secondary" data-mb="recal">${t("marble.ph.recal")}</button>`}`;
    }
    if (!secure && !DEBUG) {
      return `<div class="card stage-card wait-card"><div class="huge">🔒</div><div class="big-text">${t("marble.ph.needHttps")}</div><div class="muted">${t("marble.ph.needHttpsDesc")}</div></div>
        <button class="btn big go" data-mb="touchReady">${t("marble.ph.touchReady")}</button>`;
    }
    if (useTouch()) {
      return `<div class="card stage-card wait-card"><div class="huge">👆</div><div class="big-text">${t("marble.ph.touchTitle")}</div><div class="muted">${t("marble.ph.touchDesc")}</div></div>
        <button class="btn big go" data-mb="touchReady">${t("marble.ph.touchReady")}</button>${modeBtn}`;
    }
    const gate = sensorGate();
    if (gate) return gate;
    if (calStep < 1) calStep = inv && !DEBUG ? 2 : 1;
    if (calStep === 1) {
      return `<div class="card stage-card wait-card"><div class="huge">📱↻</div><div class="big-text">${t("marble.ph.calTilt")}</div>
        <div class="muted num" id="mbTilt"></div></div>
        ${DEBUG ? `<button class="btn small secondary" data-mb="dbgCal">${t("marble.ph.dbgSkip")}</button>` : ""}${modeBtn}`;
    }
    return `<div class="card stage-card wait-card"><div class="huge">🫧</div><div class="big-text">${t("marble.ph.calFlick")}</div>
      <div class="muted">${t("marble.ph.calFlickDesc")}</div></div>
      <button class="mb-flick" data-flick="cal">${t("marble.ph.holdFlick")}</button>
      <div class="sticker mb-tip">${t("marble.ph.gentle")}</div>
      ${DEBUG ? `<button class="btn small secondary" data-mb="dbgCal">${t("marble.ph.dbgSkip")}</button>` : ""}`;
  }

  // ---- 瞄準＋發射 ----
  function aimView(g) {
    const gate = sensorGate();
    if (gate) return gate;
    if (aimFor !== g.round) {
      aimFor = g.round;
      aimDeg = 0;
    }
    const done = g.locked || lockedFor === g.round;
    if (done) {
      return `<div class="card stage-card wait-card pop"><div class="huge">🚀</div><div class="big-text">${t("marble.ph.locked")}</div>
        <div class="muted">${t("marble.ph.lockedDesc")}</div><div class="mb-due num" id="mbDue"></div></div>`;
    }
    const launcher = useTouch()
      ? `<div class="mb-swipe" id="mbSwipe"><span class="mb-swipearrow">⇡</span><span>${t("marble.ph.swipe")}</span></div>`
      : `<button class="mb-flick" data-flick="go">${t("marble.ph.holdFlick")}</button>`;
    return `<div class="card mb-turn"><b>${t("marble.ph.aimTitle")}</b><span class="mb-due num" id="mbDue"></span></div>
      <div class="mb-pad" id="mbPad"><div class="mb-center-dot">🎯</div><div class="mb-padline" id="mbPadLine"></div><span class="mb-padval num" id="mbPadVal"></span><span class="muted mb-padtip">${t("marble.ph.dragAim")}</span></div>
      <div class="mb-aimrow"><button class="btn small secondary" data-mb="center">${t("marble.ph.center")}</button>
        <button class="btn small secondary" data-mb="${useTouch() ? "sensorMode" : "touch"}">${useTouch() ? t("marble.ph.useSensor") : t("marble.ph.useTouch")}</button></div>
      ${launcher}
      ${useTouch() ? "" : `<div class="muted mb-tipline">${t("marble.ph.gentle")}</div>`}
      ${DEBUG ? `<div class="mb-dbg">${t("marble.ph.dbgPower")} <input type="range" id="mbDbgPow" min="0" max="1" step="0.05" value="0.7"> <button class="btn small" data-mb="dbgGo">${t("marble.ph.dbgGo")}</button></div>` : ""}`;
  }

  // ---- 滑行：轉向 ----
  function rollView(g) {
    const touch = useTouch() || !ready();
    return `${g.autoFired ? `<div class="sticker mb-tip">${t("marble.ph.autoFired")}</div>` : ""}
      <div class="card mb-steer"><div class="mb-h">${touch ? t("marble.ph.steerTouch") : t("marble.ph.steerTilt")}</div>
        <div class="mb-meter"><i id="mbSteer"></i><span class="mid"></span></div>
        <div class="muted">${t("marble.ph.steerTip")}</div></div>
      ${touch ? `<div class="mb-lr"><button class="mb-lrbtn" data-hold="l">◀</button><button class="mb-lrbtn" data-hold="r">▶</button></div>` : `<div class="huge mb-wheel" id="mbWheel">🛞</div>`}`;
  }

  function benchView(ctx) {
    return `<div class="card stage-card wait-card"><div class="huge">👀</div><div class="big-text">${t("marble.ph.bench")}</div><div class="muted">${t("marble.ph.benchDesc")}</div></div>${ctx.reactCard(false)}`;
  }

  function resultView(g) {
    const m = g.myRound;
    return `<div class="card stage-card wait-card pop"><div class="huge">${m && m.pts >= 50 ? "🎯" : "🫧"}</div>
      <div class="big-text">${m ? t("marble.ph.roundPts", { n: m.pts }) : ""}</div>
      ${m && m.coins ? `<div class="muted">${t("marble.ph.coins", { n: m.coins })}</div>` : ""}
      <div class="muted">${t("marble.ph.totalRank", { total: g.myTotal, rank: g.myRank || "–" })}</div></div>`;
  }

  function finalView(g, ctx) {
    const list = (g.final && g.final.ranking) || [];
    const i = list.findIndex((p) => p.id === ctx.state.me.id);
    const me = list[i];
    return `<div class="card stage-card wait-card pop"><div class="huge">${i === 0 ? "🏆" : "🫧"}</div>
      <div class="big-text">${me ? t("common.rankN", { n: i + 1 }) : t("marble.finalTitle")}</div>
      ${me ? `<div class="muted">${t("marble.ph.finalMine", { total: me.total, rounds: me.rounds.map((x) => (x == null ? "–" : x)).join(" / ") })}</div>` : ""}
      ${list[0] && i !== 0 ? `<div class="muted">${t("marble.ph.winner", { name: esc(list[0].avatar + " " + pName(list[0])) })}</div>` : ""}</div>${ctx.reactCard(true)}`;
  }

  // ---------- 每次 state 都會呼叫 ----------
  function update(g, changed, ctx) {
    ctxRef = ctx;
    if (changed) {
      stopTimer();
      if (g.phase === "aim" && g.seated && ctx.firstTime("mb:aim:" + g.round)) ctx.fx.vibrate([80, 60, 80]);
      if (g.phase === "ready" && calStep === 1 && !useTouch()) startTiltCheck(ctx);
      if (g.phase === "aim" && g.seated && !g.locked && lockedFor !== g.round) {
        bindPad();
        bindSwipe(g);
      }
      if (g.phase === "roll" && g.seated) startSteer();
    }
    const due = document.getElementById("mbDue");
    if (due) {
      const left = g.timerDue ? Math.max(0, Math.ceil((g.timerDue - PG.serverNow()) / 1000)) : null;
      due.textContent = left == null ? "" : t("marble.ph.due", { n: left });
    }
  }

  function stopTimer() {
    if (timer) clearInterval(timer);
    timer = null;
    btn.l = btn.r = false;
  }

  // 校正 1：橫拿往右轉停一下 → 記下正負號（直拿的話 roll 會接近 ±90°，不算）
  function startTiltCheck(ctx) {
    calHold = 0;
    timer = setInterval(() => {
      const el = document.getElementById("mbTilt");
      const a = Math.abs(sensor.roll);
      if (el) el.textContent = a > 65 ? t("marble.ph.holdSideways") : t("marble.ph.tiltNow", { n: sensor.roll.toFixed(0) });
      calHold = a > 18 && a < 65 ? calHold + 50 : 0;
      if (calHold > 450) {
        inv = sensor.roll > 0 ? 1 : -1;
        PG.store("pg:mb:inv", String(inv));
        stopTimer();
        calStep = 2;
        ctx.fx.vibrate(60);
        ctx.rerender();
      }
    }, 50);
  }

  // 滑行：每 50 ms 讀轉向、送大螢幕（每秒 20 次）
  function startSteer() {
    let lastT = performance.now();
    steerSm = 0;
    timer = setInterval(() => {
      const st = ctxRef.state && ctxRef.state.game;
      if (!st || st.phase !== "roll") return;
      const now = performance.now(), dt = Math.min(0.2, (now - lastT) / 1000);
      lastT = now;
      const s = st.paused ? 0 : steerRead(dt);
      if (!st.paused) ctxRef.stream({ kind: "steer", s: +s.toFixed(3) });
      const bar = document.getElementById("mbSteer");
      if (bar) {
        bar.style.left = (s < 0 ? 50 + s * 50 : 50) + "%";
        bar.style.width = Math.abs(s) * 50 + "%";
      }
      const wh = document.getElementById("mbWheel");
      if (wh) wh.style.transform = `rotate(${s * 60}deg)`;
    }, 50);
  }

  // 瞄準區：左右拖曳改角度，即時送大螢幕
  function bindPad() {
    const pad = document.getElementById("mbPad");
    if (!pad) return;
    paintAim();
    let drag = null;
    pad.addEventListener("pointerdown", (e) => {
      drag = { x: e.clientX, a: aimDeg };
      pad.setPointerCapture(e.pointerId);
    });
    pad.addEventListener("pointermove", (e) => {
      if (drag) setAim(drag.a + ((e.clientX - drag.x) / pad.clientWidth) * AIM_SPAN);
    });
    const up = () => (drag = null);
    pad.addEventListener("pointerup", up);
    pad.addEventListener("pointercancel", up);
    sendAim(true);
  }
  function setAim(a) {
    aimDeg = Math.max(-AIM_MAX, Math.min(AIM_MAX, Math.round(a)));
    paintAim();
    sendAim();
  }
  function paintAim() {
    const line = document.getElementById("mbPadLine");
    if (line) line.style.transform = `rotate(${aimDeg}deg)`;
    const v = document.getElementById("mbPadVal");
    if (v) v.textContent = aimDeg === 0 ? t("marble.ph.aimCenter") : (aimDeg > 0 ? "→ " : "← ") + Math.abs(aimDeg) + "°";
  }
  function sendAim(force) {
    const now = performance.now();
    if (!force && now - lastAimSent < 66) return; // 每秒最多 15 次
    lastAimSent = now;
    ctxRef.stream({ kind: "aim", a: (aimDeg * Math.PI) / 180 });
  }

  // 滑動發射（備案）：往上滑，越快越大力
  function bindSwipe(g) {
    const z = document.getElementById("mbSwipe");
    if (!z) return;
    let pts = [];
    z.addEventListener("pointerdown", (e) => {
      pts = [[e.clientY, performance.now()]];
      z.setPointerCapture(e.pointerId);
      z.classList.add("on");
    });
    z.addEventListener("pointermove", (e) => {
      if (!pts.length) return;
      pts.push([e.clientY, performance.now()]);
      if (pts.length > 30) pts.shift();
    });
    const end = (e) => {
      z.classList.remove("on");
      if (!pts.length) return;
      pts.push([e.clientY, performance.now()]);
      const lastP = pts[pts.length - 1];
      const from = pts.find((p) => lastP[1] - p[1] <= 120) || pts[0];
      const dy = from[0] - lastP[0], dtm = Math.max(16, lastP[1] - from[1]);
      const total = pts[0][0] - lastP[0];
      pts = [];
      if (total < 40 || dy <= 0) return PG.toast(t("marble.ph.swipeShort"));
      doLock(g, dy / dtm / SWIPE_FULL);
    };
    z.addEventListener("pointerup", end);
    z.addEventListener("pointercancel", () => {
      pts = [];
      z.classList.remove("on");
    });
  }

  function doLock(g, power) {
    lockedFor = g.round;
    ctxRef.fx.vibrate([40, 30, 120]);
    ctxRef.send("lock", { round: g.round, a: (aimDeg * Math.PI) / 180, power: Math.max(0.05, Math.min(1, power)) });
    ctxRef.rerender();
    // 伺服器沒收（例如暫停中）：4 秒後解鎖可以再甩
    const r = g.round;
    setTimeout(() => {
      const s = ctxRef.state && ctxRef.state.game;
      if (lockedFor === r && s && s.phase === "aim" && s.round === r && !s.locked) {
        lockedFor = 0;
        ctxRef.rerender();
      }
    }, 4000);
  }

  // ---------- 甩動按鈕：按住才偵測，放開結算 ----------
  document.addEventListener("pointerdown", (e) => {
    const h = e.target.closest("[data-hold]");
    if (h) {
      btn[h.dataset.hold] = true;
      h.classList.add("on");
      try { h.setPointerCapture(e.pointerId); } catch (err) { /* 有些瀏覽器不支援 */ }
      return;
    }
    const b = e.target.closest("[data-flick]");
    if (!b || b.disabled) return;
    flick.holding = true;
    flick.peak = 0;
    b.classList.add("hold");
    if (ctxRef) ctxRef.fx.vibrate(20);
  });
  const release = (e) => {
    const h = e.target && e.target.closest && e.target.closest("[data-hold]");
    if (h || btn.l || btn.r) {
      btn.l = btn.r = false;
      document.querySelectorAll("[data-hold].on").forEach((x) => x.classList.remove("on"));
    }
    if (!flick.holding) return;
    flick.holding = false;
    const b = document.querySelector("[data-flick].hold");
    if (b) b.classList.remove("hold");
    if (!b || !ctxRef) return;
    const g = ctxRef.state && ctxRef.state.game;
    const peak = flick.peak;
    if (b.dataset.flick === "cal") {
      if (peak < FLICK_MIN * 1.5) return PG.toast(t("marble.ph.flickMore"));
      cal = Math.max(FLICK_MIN + 4, Math.min(40, Math.round(peak * 0.9)));
      PG.store("pg:mb:cal", String(cal));
      calStep = 3;
      ctxRef.send("calibrated");
      ctxRef.fx.vibrate(80);
      ctxRef.rerender();
      return;
    }
    if (!g || g.phase !== "aim" || !g.seated || g.locked || lockedFor === g.round) return;
    if (peak < FLICK_MIN) return PG.toast(t("marble.ph.noFlick"));
    const top = cal || FLICK_FULL;
    doLock(g, (peak - FLICK_MIN) / (top - FLICK_MIN));
  };
  document.addEventListener("pointerup", release);
  document.addEventListener("pointercancel", release);

  function onClick(e, ctx) {
    ctxRef = ctx;
    const g = ctx.state && ctx.state.game;
    const el = e.target.closest("[data-mb]");
    if (!el) return !!e.target.closest("[data-hold],[data-flick]");
    const a = el.dataset.mb;
    if (a === "help") {
      howtoOpen = !howtoOpen;
      ctx.rerender();
    } else if (a === "sensor") startSensor(ctx);
    else if (a === "touch") {
      mode = "touch";
      PG.store("pg:mb:mode", mode);
      ctx.rerender();
    } else if (a === "sensorMode") {
      mode = "sensor";
      PG.store("pg:mb:mode", mode);
      if (secure && !ready()) startSensor(ctx);
      ctx.rerender();
    } else if (a === "touchReady" || a === "dbgCal") {
      calStep = 3;
      ctx.send("calibrated");
      ctx.rerender();
    } else if (a === "recal") {
      calStep = 1;
      inv = 0;
      ctx.rerender();
    } else if (a === "center") setAim(0);
    else if (a === "dbgGo" && g && g.phase === "aim" && !g.locked && lockedFor !== g.round) doLock(g, Number(document.getElementById("mbDbgPow").value));
    return true;
  }

  PG.games["marble:play"] = { key, view, update, onClick };
})();
