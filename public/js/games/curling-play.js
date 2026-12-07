// 派對冰壺：手機畫面。由 play.js 在遊戲開始時才載入，登記到 PG.games["curling:play"]。
// 手機是體感控制器：
//   投手：左右拖曳瞄準（即時送大螢幕畫彎線）＋旋轉開關 → 按住大按鈕、往前揮、放開＝出手（揮最用力那一下＝力道）
//   擦冰員：直拿手機前後抖＝擦冰強度、往左／右斜＝方向；每人連續 3 秒就冷卻 4 秒（手機自己算，送 0 給大螢幕）
//   沒上場的人：猜這顆停在哪一圈＋按表情加油
// 感應器要 https；iPhone 每次開頁都要按一次「允許動作感應」。
(function () {
  const { esc, t } = PG;
  const TEAM_CSS = ["var(--primary)", "var(--accent)", "var(--secondary)", "var(--tertiary)"];
  const TEAM_LETTER = ["A", "B", "C", "D"];
  const TEAM_KEYS = ["curling.team.0", "curling.team.1", "curling.team.2", "curling.team.3"];
  const teamName = (id) => (id == null ? "" : t(TEAM_KEYS[id]));
  const dot = (id) => (id == null ? "" : `<i class="cu-dot" style="--tc:${TEAM_CSS[id]}">${TEAM_LETTER[id]}</i>`);
  const pName = (p) => (p && p.left ? t("common.leftPlayer") : (p && p.name) || "");
  const DEBUG = /debug/.test(location.hash);

  // ---------- 規則（與 sweep.html、試作頁一致） ----------
  const LIMIT = 3, COOL = 4, DEAD = 15;
  const AIM_MAX = 7, AIM_SPAN = 10; // 拖滿整個瞄準區＝10°，上限 ±7°
  const SWING_MIN = 10; // 揮動最大加速度低於這個＝不出手
  const CAL_DEFAULT = 35; // 沒校正時：35＝100%
  const PICKS = [50, 30, 15, 0];

  // ---------- 感應器 ----------
  const sensor = { on: false, got: false, G: { x: 0, y: 0, z: 0 }, I: 0, tilt: 0, lin: 0, lastT: 0 };
  let inv = Number(PG.store("pg:curl:inv")) || 0; // 往右斜時 tilt 的正負號（校正後存起來）
  let cal = Number(PG.store("pg:curl:cal")) || 0; // 這個人揮動的 100%
  const secure = window.isSecureContext && typeof DeviceMotionEvent !== "undefined";
  function onMotion(e) {
    const g = e.accelerationIncludingGravity;
    if (!g || g.x == null) return;
    const now = performance.now(), dt = sensor.lastT ? Math.min(0.1, (now - sensor.lastT) / 1000) : 0.016;
    sensor.lastT = now;
    const G = sensor.G;
    if (!sensor.got) { sensor.got = true; G.x = g.x; G.y = g.y; G.z = g.z; }
    const k = 1 - Math.exp(-dt / 0.3);
    G.x += (g.x - G.x) * k; G.y += (g.y - G.y) * k; G.z += (g.z - G.z) * k;
    const l = e.acceleration && e.acceleration.x != null ? e.acceleration : { x: g.x - G.x, y: g.y - G.y, z: g.z - G.z };
    sensor.lin = Math.hypot(l.x || 0, l.y || 0, l.z || 0);
    sensor.I += (sensor.lin - sensor.I) * (1 - Math.exp(-dt / 0.15));
    sensor.tilt = (Math.atan2(G.x, Math.hypot(G.y, G.z)) * 180) / Math.PI;
    if (swing.holding) swing.peak = Math.max(swing.peak, sensor.lin);
  }
  async function startSensor(ctx) {
    try {
      if (typeof DeviceMotionEvent.requestPermission === "function" && (await DeviceMotionEvent.requestPermission()) !== "granted") {
        PG.toast(t("curling.ph.denied"));
        return;
      }
    } catch (e) {
      PG.toast(t("curling.ph.denied"));
      return;
    }
    if (!sensor.on) addEventListener("devicemotion", onMotion);
    sensor.on = true;
    setTimeout(() => {
      if (!sensor.got) PG.toast(t("curling.ph.noData"));
      ctx.rerender();
    }, 700);
  }
  const ready = () => sensor.on && sensor.got;
  // 擦冰：強度 0–1、方向 −1（左）～ 1（右）（門檻 3、18＝全力，12-08 真機調過）
  function sweepRead() {
    const power = Math.max(0, Math.min(1, (sensor.I - 3) / 15));
    const tl = (inv || 1) * sensor.tilt, a = Math.abs(tl);
    return { power, dir: a < DEAD ? 0 : Math.sign(tl) * Math.min(1, (a - DEAD) / 20) };
  }

  // ---------- 本機狀態 ----------
  let calStep = 0; // 分隊時的校正：0 啟用感應 → 1 往右斜 → 2 試揮 → 3 完成
  let calHold = 0;
  const swing = { holding: false, peak: 0 };
  let aimA = 0, aimSpin = true, aimFor = 0; // 瞄準角度（度）、旋轉、屬於哪一投
  let thrownFor = 0; // 已經出手的那一投（等伺服器回來前不能再按）
  let pendingPick = null; // 剛按的預測（伺服器還沒回）
  let lastAimSent = 0;
  const sw = { cont: 0, idle: 0, cool: 0, last: 0 }; // 擦冰 3 秒限制
  let timer = null; // 擦冰送資料／校正偵測的計時器
  let ctxRef = null;

  function key(g) {
    const sensorState = secure ? (ready() ? "ok" : sensor.on ? "wait" : "off") : "no";
    if (g.phase !== "aim") thrownFor = 0; // 大螢幕重整會重投同一個編號：離開瞄準就清掉
    const myPick = pendingPick && pendingPick.id === g.throwId ? pendingPick.pick : g.myPick;
    return [g.phase, g.role, g.throwId, g.paused, sensorState, g.phase === "teams" ? calStep + ":" + g.calibrated : "",
      g.phase === "aim" ? myPick : "", g.phase === "aim" && g.role === "thrower" ? thrownFor === g.throwId : "", g.myTeam, g.end].join("|");
  }

  // 需要感應器的畫面先擋：http／不支援 → 訊息；還沒允許 → 大按鈕
  function sensorGate(ctx) {
    if (!secure && !DEBUG) {
      return `<div class="card stage-card wait-card"><div class="huge">🔒</div><div class="big-text">${t("curling.ph.needHttps")}</div><div class="muted">${t("curling.ph.needHttpsDesc")}</div></div>`;
    }
    if (!ready() && !DEBUG) {
      return `<div class="card stage-card wait-card"><div class="huge">📱</div><div class="big-text">${t("curling.ph.enableTitle")}</div>
        <div class="muted">${t("curling.ph.enableDesc")}</div></div>
        <button class="btn big go" data-cu="sensor">${t("curling.ph.enable")}</button>`;
    }
    return "";
  }

  function teamBadge(g) {
    return g.myTeam == null ? "" : `<span class="cu-tbadge" style="--tc:${TEAM_CSS[g.myTeam]}">${dot(g.myTeam)} ${teamName(g.myTeam)}</span>`;
  }
  const curLine = (g) =>
    g.cur ? `<div class="cu-curline">${dot(g.cur.team)} ${esc(g.cur.thrower.avatar)} ${t("curling.ph.nowThrowing", { name: esc(pName(g.cur.thrower)) })}</div>` : "";

  function view(g, ctx) {
    ctxRef = ctx;
    const top = ctx.meBar(teamBadge(g));
    let body = "";
    if (g.phase === "teams") body = teamsView(g, ctx);
    else if (g.phase === "aim") body = g.role === "thrower" ? throwerView(g, ctx) : g.role === "sweeper" ? sweeperWaitView(g, ctx) : predictView(g, ctx);
    else if (g.phase === "slide") body = g.role === "sweeper" ? sweepView(g, ctx) : watchView(g, ctx);
    else if (g.phase === "settled") body = settledView(g);
    else if (g.phase === "endScore") body = endView(g);
    else if (g.phase === "final") body = finalView(g, ctx);
    return `${top}<div class="ph-main cu-ph">${body}</div>${ctx.pausedHtml(g)}`;
  }

  // ---- 分隊＋校正 ----
  function teamsView(g, ctx) {
    const mates = g.teammates.map((p) => `<span>${esc(p.avatar)} ${esc(pName(p))}</span>`).join("");
    const head = `<div class="card cu-myteam" style="--tc:${TEAM_CSS[g.myTeam] || "var(--edge)"}"><div class="cu-h">${t("curling.ph.yourTeam")} ${dot(g.myTeam)} ${teamName(g.myTeam)}</div>
      <div class="cu-mates">${mates || `<span class="muted">${t("curling.ph.soloTeam")}</span>`}</div></div>`;
    if (g.calibrated && calStep !== 1 && calStep !== 2) {
      return `${head}<div class="card stage-card wait-card pop"><div class="huge">✅</div><div class="big-text">${t("curling.ph.calDone")}</div><div class="muted">${t("curling.ph.waitStart")}</div></div>
        <button class="btn secondary" data-cu="recal">${t("curling.ph.recal")}</button>`;
    }
    const gate = sensorGate(ctx);
    if (gate) return head + gate;
    if (calStep < 1) calStep = inv && !DEBUG ? 2 : 1;
    if (calStep === 1) {
      return `${head}<div class="card stage-card wait-card"><div class="huge">↻ →</div><div class="big-text">${t("curling.ph.calTilt")}</div>
        <div class="muted num" id="cuTilt"></div></div>
        ${DEBUG ? `<button class="btn small secondary" data-cu="dbgCal">${t("curling.ph.dbgSkip")}</button>` : ""}`;
    }
    return `${head}<div class="card stage-card wait-card"><div class="huge">🥌</div><div class="big-text">${t("curling.ph.calSwing")}</div>
      <div class="muted">${t("curling.ph.calSwingDesc")}</div></div>
      <button class="cu-swing" data-swing="cal">${t("curling.ph.holdSwing")}</button>
      ${DEBUG ? `<button class="btn small secondary" data-cu="dbgCal">${t("curling.ph.dbgSkip")}</button>` : ""}`;
  }

  // ---- 投手 ----
  function throwerView(g, ctx) {
    const gate = sensorGate(ctx);
    if (gate) return gate;
    if (aimFor !== g.throwId) { aimFor = g.throwId; aimA = 0; aimSpin = true; }
    const sent = thrownFor === g.throwId;
    return `<div class="card cu-turn pop"><b>${t("curling.ph.yourTurn")}</b><span class="cu-due" id="cuDue"></span></div>
      <div class="cu-pad" id="cuPad"><div class="cu-padline" id="cuPadLine"></div><span class="cu-padval num" id="cuPadVal"></span><span class="muted cu-padtip">${t("curling.ph.dragAim")}</span></div>
      <div class="cu-aimrow"><div class="chip-row">
        <button class="chip ${aimSpin ? "active" : ""}" data-cu="spinOn">↺ ${t("curling.spinOn")}</button>
        <button class="chip ${aimSpin ? "" : "active"}" data-cu="spinOff">↑ ${t("curling.spinOff")}</button></div>
        <button class="btn small secondary" data-cu="center">${t("curling.ph.center")}</button></div>
      <div class="muted cu-spintip" id="cuSpinTip"></div>
      ${isSelf(g, ctx) ? `<div class="sticker cu-selftip">${t("curling.ph.selfSweepTip")}</div>` : ""}
      ${sent
        ? `<button class="cu-swing" disabled>${t("curling.ph.thrown")}</button>`
        : `<button class="cu-swing" data-swing="throw">${t("curling.ph.holdSwing")}</button>`}
      ${DEBUG ? `<div class="cu-dbg">${t("curling.ph.dbgPower")} <input type="range" id="cuDbgPow" min="0" max="1" step="0.05" value="0.7"> <button class="btn small" data-cu="dbgThrow">${t("curling.ph.dbgThrow")}</button></div>` : ""}`;
  }

  // 一人隊：這一投是自己投、自己擦
  const isSelf = (g, ctx) => !!g.cur && g.cur.thrower.id === ctx.state.me.id && g.cur.sweepers.some((p) => p.id === ctx.state.me.id);

  // ---- 擦冰員 ----
  function sweeperWaitView(g, ctx) {
    const gate = sensorGate(ctx);
    if (gate) return gate;
    return `${curLine(g)}<div class="card stage-card wait-card"><div class="huge">🧹</div><div class="big-text">${t("curling.ph.sweeperReady")}</div>
      <div class="muted">${t("curling.ph.sweeperHow")}</div></div>
      <div class="card cu-sweep"><div class="cu-arrow" id="cuArrow">↑</div><div class="cu-bars">${t("curling.ph.power")}<div class="bar"><i id="cuPow"></i></div></div></div>`;
  }
  function sweepView(g, ctx) {
    const gate = sensorGate(ctx);
    if (gate) return gate;
    // 只有自己在擦（沒人能接力）：不用 3 秒限制，不顯示連續擦冰條
    return `${isSelf(g, ctx) ? `<div class="card cu-turn pop"><b>${t("curling.ph.selfSweep")}</b></div>` : ""}
      <div class="card cu-sweep big"><div class="cu-arrow" id="cuArrow">↑</div>
      <div class="cu-bars">${t("curling.ph.power")}<div class="bar"><i id="cuPow"></i></div>
      ${g.soloSweep ? "" : `${t("curling.ph.cont")} <span class="num" id="cuContV">0.0</span> / 3<div class="bar"><i id="cuCont"></i></div>`}</div></div>
      <div class="sticker cu-cool hidden" id="cuCool"></div>
      <div class="muted">${t("curling.ph.sweepTip")}</div>`;
  }

  // ---- 沒上場：預測＋加油 ----
  function predictView(g, ctx) {
    const mine = pendingPick && pendingPick.id === g.throwId ? pendingPick.pick : g.myPick;
    return `${curLine(g)}<div class="card cu-predcard"><div class="cu-h">${t("curling.ph.predictQ")}</div>
      <div class="cu-picks">${PICKS.map((p) => `<button class="cu-pick ${mine === p ? "on" : ""}" data-pick="${p}" ${g.canPredict ? "" : "disabled"}>${p ? `<b class="num">${p}</b>` : `<b>${t("curling.pick.miss")}</b>`}</button>`).join("")}</div>
      <div class="muted">${mine == null ? t("curling.ph.predictTip") : t("curling.ph.predictLocked")}</div>
      <div class="muted">${t("curling.ph.predStats", { hit: g.predStats.hit, n: g.predStats.n })}</div></div>
      ${ctx.reactCard(false)}`;
  }
  function watchView(g, ctx) {
    if (g.role === "thrower") {
      return `<div class="card stage-card wait-card pop"><div class="huge">📣</div><div class="big-text">${t("curling.ph.thrownLook")}</div><div class="muted">${t("curling.ph.shoutSweep")}</div></div>`;
    }
    const mine = g.myPick;
    return `${curLine(g)}<div class="card stage-card wait-card"><div class="huge">👀</div><div class="big-text">${t("curling.ph.watch")}</div>
      <div class="muted">${mine == null ? t("curling.ph.noPick") : t("curling.ph.yourPick", { p: mine ? mine : t("curling.pick.miss") })}</div></div>
      ${ctx.reactCard(false)}`;
  }

  function settledView(g) {
    const s = g.lastShot;
    const res = !s ? "" : s.out ? t("curling.shotOut") : s.score ? t("curling.shotScore", { n: s.score }) : t("curling.shotZero");
    const mp = g.myLastPred;
    return `<div class="card stage-card wait-card pop"><div class="huge">${s && s.score === 50 ? "🎯" : "🥌"}</div><div class="big-text">${res}</div>
      ${s ? `<div class="muted">${dot(s.team)} ${esc(s.thrower.avatar)} ${esc(pName(s.thrower))}</div>` : ""}
      ${mp ? `<div class="cu-predres ${mp.hit ? "ok" : "ng"}">${mp.hit ? t("curling.ph.predRight") : t("curling.ph.predWrong")}</div>` : ""}</div>`;
  }

  function endView(g) {
    const er = g.endResult;
    const mine = er && er.teams.find((x) => x.id === g.myTeam);
    const rows = [...g.teams].sort((a, b) => b.total - a.total);
    return `<div class="card stage-card wait-card pop"><div class="big-text">${t("curling.endDone", { n: er ? er.end : g.end })}</div>
      ${mine ? `<div class="muted">${t("curling.ph.endMine", { n: mine.score, each: Math.round((mine.score / 3) * 10) / 10 })}</div>` : ""}
      <div class="cu-endlist">${rows.map((tm) => `<div class="cu-endrow ${tm.id === g.myTeam ? "me" : ""}" style="--tc:${TEAM_CSS[tm.id]}">${dot(tm.id)}<b>${teamName(tm.id)}</b><span class="tot num">${tm.total}</span></div>`).join("")}</div></div>`;
  }

  function finalView(g, ctx) {
    const f = g.final || { teams: [], predict: [] };
    const rank = f.teams.findIndex((x) => x.id === g.myTeam) + 1;
    const mp = f.predict.find((x) => x.id === ctx.state.me.id);
    return `<div class="card stage-card wait-card pop"><div class="huge">🏆</div><div class="big-text">${rank ? t("curling.ph.finalRank", { team: teamName(g.myTeam), rank }) : t("curling.finalTitle")}</div>
      ${mp ? `<div class="muted">${t("curling.ph.finalPred", { hit: mp.hit, n: mp.n, pts: mp.pts })}</div>` : ""}</div>${ctx.reactCard(true)}`;
  }

  // ---------- 每次 state 都會呼叫 ----------
  function update(g, changed, ctx) {
    ctxRef = ctx;
    if (changed) {
      stopTimer();
      if (g.phase === "aim" && g.role === "thrower" && ctx.firstTime("cu:turn:" + g.throwId)) ctx.fx.vibrate([80, 60, 80]);
      if (g.phase === "slide" && g.role === "sweeper" && ctx.firstTime("cu:sweep:" + g.throwId)) ctx.fx.vibrate(200);
      if (g.phase === "teams" && calStep === 1) startTiltCheck(ctx);
      if ((g.phase === "aim" || g.phase === "slide") && g.role === "sweeper") startSweep(g);
      if (g.phase === "aim" && g.role === "thrower") bindPad(g);
    }
    const due = document.getElementById("cuDue");
    if (due) {
      const left = g.timerDue ? g.timerDue - PG.serverNow() : 0;
      due.textContent = g.timerDue && left <= 0 ? t("curling.ph.hurry") : "";
    }
  }

  function stopTimer() {
    if (timer) clearInterval(timer);
    timer = null;
  }

  // 校正 1：往右斜停一下 → 記下正負號
  function startTiltCheck(ctx) {
    calHold = 0;
    timer = setInterval(() => {
      const el = document.getElementById("cuTilt");
      if (el) el.textContent = t("curling.ph.tiltNow", { n: sensor.tilt.toFixed(0) });
      calHold = Math.abs(sensor.tilt) > 25 ? calHold + 50 : 0;
      if (calHold > 450) {
        inv = sensor.tilt > 0 ? 1 : -1;
        PG.store("pg:curl:inv", String(inv));
        stopTimer();
        calStep = 2;
        ctx.fx.vibrate(60);
        ctx.rerender();
      }
    }, 50);
  }

  // 擦冰：每 50 ms 算一次、送大螢幕；連續 3 秒就冷卻 4 秒（冷卻中送 0）
  function startSweep(g) {
    Object.assign(sw, { cont: 0, idle: 0, cool: 0, last: performance.now() });
    timer = setInterval(() => {
      const st = ctxRef.state && ctxRef.state.game;
      if (!st) return;
      const now = performance.now(), dt = Math.min(0.2, (now - sw.last) / 1000);
      sw.last = now;
      const r = sweepRead();
      const live = st.phase === "slide" && !st.paused;
      let p = r.power;
      if (live) {
        if (st.soloSweep) sw.cool = sw.cont = 0; // 沒人能接力：不冷卻
        else if (sw.cool > 0) { sw.cool = Math.max(0, sw.cool - dt); p = 0; }
        else if (r.power > 0.12) {
          sw.cont += dt; sw.idle = 0;
          if (sw.cont >= LIMIT) { sw.cool = COOL; sw.cont = 0; p = 0; ctxRef.fx.vibrate([60, 40, 60]); }
        } else if ((sw.idle += dt) > 0.6) sw.cont = 0;
        ctxRef.stream({ kind: "sweep", p: +p.toFixed(3), d: +r.dir.toFixed(3), cool: +sw.cool.toFixed(1) });
      }
      const $ = (id) => document.getElementById(id);
      if ($("cuPow")) { $("cuPow").style.width = r.power * 100 + "%"; $("cuPow").parentElement.classList.toggle("on", p > 0.12); }
      if ($("cuArrow")) { $("cuArrow").textContent = r.dir < -0.05 ? "←" : r.dir > 0.05 ? "→" : "↑"; $("cuArrow").classList.toggle("on", p > 0.12); }
      if ($("cuCont")) { $("cuCont").style.width = Math.min(100, (sw.cont / LIMIT) * 100) + "%"; $("cuCont").parentElement.classList.toggle("warn", sw.cont > 2); }
      if ($("cuContV")) $("cuContV").textContent = sw.cont.toFixed(1);
      const cool = $("cuCool");
      if (cool) {
        cool.classList.toggle("hidden", !(sw.cool > 0));
        if (sw.cool > 0) cool.textContent = t("curling.ph.cooling", { s: sw.cool.toFixed(1) });
      }
    }, 50);
  }

  // 瞄準區：左右拖曳改角度，即時送大螢幕
  function bindPad(g) {
    const pad = document.getElementById("cuPad");
    if (!pad) return;
    paintAim();
    let drag = null;
    pad.addEventListener("pointerdown", (e) => {
      drag = { x: e.clientX, a: aimA };
      pad.setPointerCapture(e.pointerId);
    });
    pad.addEventListener("pointermove", (e) => {
      if (!drag) return;
      setAim(drag.a + ((e.clientX - drag.x) / pad.clientWidth) * AIM_SPAN);
    });
    const up = () => (drag = null);
    pad.addEventListener("pointerup", up);
    pad.addEventListener("pointercancel", up);
    sendAim(true);
  }
  function setAim(a) {
    aimA = Math.max(-AIM_MAX, Math.min(AIM_MAX, Math.round(a * 10) / 10));
    paintAim();
    sendAim();
  }
  function paintAim() {
    const line = document.getElementById("cuPadLine");
    if (line) line.style.transform = `rotate(${aimA * 4}deg)`; // 畫面上放大 4 倍，小角度才看得出來
    const v = document.getElementById("cuPadVal");
    if (v) v.textContent = (aimA > 0 ? "+" : "") + aimA.toFixed(1) + "°";
    const tip = document.getElementById("cuSpinTip");
    if (tip) tip.textContent = !aimSpin ? t("curling.ph.tipStraight") : aimA > 0.05 ? t("curling.ph.tipCurlLeft") : aimA < -0.05 ? t("curling.ph.tipCurlRight") : t("curling.ph.tipCenter");
  }
  function sendAim(force) {
    const now = performance.now();
    if (!force && now - lastAimSent < 66) return; // 每秒最多 15 次
    lastAimSent = now;
    ctxRef.stream({ kind: "aim", a: aimA, spin: aimSpin });
  }

  function doThrow(g, power) {
    thrownFor = g.throwId;
    ctxRef.fx.vibrate([40, 30, 120]);
    ctxRef.send("throw", { throwId: g.throwId, a: aimA, spin: aimSpin, power: Math.max(0, Math.min(1, power)) });
    ctxRef.rerender();
    // 伺服器沒收（例如暫停中）就一直停在瞄準：4 秒後解鎖可以再投
    const id = g.throwId;
    setTimeout(() => {
      const s = ctxRef.state && ctxRef.state.game;
      if (thrownFor === id && s && s.phase === "aim" && s.throwId === id) { thrownFor = 0; ctxRef.rerender(); }
    }, 4000);
  }

  // ---------- 揮動按鈕：按住開始記錄、放開結算 ----------
  document.addEventListener("pointerdown", (e) => {
    const b = e.target.closest("[data-swing]");
    if (!b || b.disabled) return;
    swing.holding = true;
    swing.peak = 0;
    b.classList.add("hold");
    if (ctxRef) ctxRef.fx.vibrate(20);
  });
  const release = (e) => {
    if (!swing.holding) return;
    swing.holding = false;
    const b = document.querySelector("[data-swing].hold");
    if (b) b.classList.remove("hold");
    if (!b || !ctxRef) return;
    const g = ctxRef.state && ctxRef.state.game;
    const peak = swing.peak;
    if (b.dataset.swing === "cal") {
      if (peak < SWING_MIN * 1.5) return PG.toast(t("curling.ph.swingHarder"));
      cal = Math.max(SWING_MIN + 8, Math.round(peak * 0.9));
      PG.store("pg:curl:cal", String(cal));
      calStep = 3;
      ctxRef.send("calibrated");
      ctxRef.fx.vibrate(80);
      ctxRef.rerender();
      return;
    }
    if (!g || g.phase !== "aim" || g.role !== "thrower" || thrownFor === g.throwId) return;
    if (peak < SWING_MIN) return PG.toast(t("curling.ph.swingWeak"));
    const top = cal || CAL_DEFAULT;
    doThrow(g, (peak - SWING_MIN) / (top - SWING_MIN));
  };
  document.addEventListener("pointerup", release);
  document.addEventListener("pointercancel", release);

  function onClick(e, ctx) {
    ctxRef = ctx;
    const g = ctx.state && ctx.state.game;
    const pk = e.target.closest("[data-pick]");
    if (pk) {
      if (!g || !g.canPredict || pk.disabled) return true;
      pendingPick = { id: g.throwId, pick: Number(pk.dataset.pick) };
      ctx.fx.vibrate(30);
      ctx.send("predict", { throwId: g.throwId, pick: pendingPick.pick });
      ctx.rerender();
      return true;
    }
    const el = e.target.closest("[data-cu]");
    if (!el) return false;
    const a = el.dataset.cu;
    if (a === "sensor") startSensor(ctx);
    else if (a === "dbgCal") { calStep = 3; ctx.send("calibrated"); ctx.rerender(); }
    else if (a === "recal") { calStep = 1; inv = 0; ctx.rerender(); }
    else if (a === "spinOn" || a === "spinOff") {
      aimSpin = a === "spinOn";
      el.parentElement.querySelectorAll(".chip").forEach((c) => c.classList.toggle("active", c === el));
      paintAim();
      sendAim(true);
    } else if (a === "center") setAim(0);
    else if (a === "dbgThrow" && g && g.role === "thrower" && thrownFor !== g.throwId) doThrow(g, Number(document.getElementById("cuDbgPow").value));
    return true;
  }

  PG.games["curling:play"] = { key, view, update, onClick };
})();
