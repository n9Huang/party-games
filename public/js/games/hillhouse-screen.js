// 山中小屋桌遊輔助：iPad（大螢幕）畫面。由 screen.js 在遊戲開始時才載入，登記到 PG.games["hillhouse:screen"]。
// 左邊＝three.js 3D 四層屋子（地下室、一樓、樓上、屋頂）；右邊＝資訊板（玩家狀態、抽牌、鬼魂、操作紀錄），可收起。
// 操作：點樓層展開 → 點門外的「?」翻新房間（旋轉對門再放下）→ 拖棋子移動（顯示已走／速度，超過變紅但不擋）
//       → 長按房間放標記；點棋子再點任何一層的房間＝跨樓層移動。
// 房間名稱、卡牌、劇本都是 data/hillhouse/*.json 的資料，伺服器每次同步都帶公開的部分（defs）。
(function () {
  const { esc, t } = PG;
  const tp = (pre, k, vars) => t(pre + k, vars); // key 是「前綴＋代號」的時候用（i18n 檢查抓不到組合的 key）
  const CELL = 2;
  const FLOOR_GAP = 3.2;
  const FLOOR_ORDER = ["basement", "ground", "upper", "roof"];
  const FLOOR_STYLE = {
    basement: { a: "#1f2a26", b: "#0e1512", ink: "#9fc3b0", glow: 0x6fd0a0 },
    ground: { a: "#3a2418", b: "#1a0f0a", ink: "#f0d2a8", glow: 0xffa04a },
    upper: { a: "#2c1d36", b: "#130c19", ink: "#dcc4f0", glow: 0xc58aff },
    roof: { a: "#1c2433", b: "#0b0f17", ink: "#bcd0f0", glow: 0x8fb4ff },
  };
  const SYMBOL_ICON = { event: "🌀", omen: "💀", item: "🗝️" };
  const STAT_ICON = { spd: "🏃", mgt: "💪", san: "🧠", kno: "📖" };
  const STATS = ["spd", "mgt", "san", "kno"];
  const DIRS = [[0, -1], [1, 0], [0, 1], [-1, 0]];

  let ctxRef = null;
  let gRef = null;
  let boardOpen = true;
  let sel = null; // 選取的棋子 id
  let placing = null; // { kind: "monster", typeId, count } 或 { kind: "marker", typeId }：下一次點房間就放
  let menu = null; // 長按選單 { key }
  let pickHaunt = null; // 鬼魂建議畫面：使用者改選的劇本、叛徒
  let pickTraitor = null;
  let winnerPick = null;
  let finishOpen = false;
  let qrOpen = false; // 地圖那台：資訊板 QR Code
  let lastPlacingN = 0;
  // 事件卡：故事一個字一個字打出來，點卡片再翻出規則（跟 cabin.html 一樣）
  let storyN = -1;
  let storyPos = 0;
  let storyTimer = null;
  let ruleN = -1;

  const rotDoors = (doors, rot) => {
    const out = [0, 0, 0, 0];
    for (let d = 0; d < 4; d++) out[(d + rot) % 4] = doors[d] ? 1 : 0;
    return out;
  };
  const parseKey = (k) => {
    const [floor, x, y] = String(k).split(":");
    return { floor, x: Number(x), y: Number(y) };
  };
  const keyOf = (f, x, y) => `${f}:${x}:${y}`;
  const pl = (g, pid) => (g.players || []).find((p) => p.id === pid) || null;
  const pName = (p) => (!p ? "?" : p.left ? t("common.leftPlayer") : p.name);
  const charOf = (g, p) => (p && p.charId ? g.defs.chars[p.charId] : null);
  // 血量格：離 💀 還有幾格（刻度位置 0 = 再扣一次就死）
  const hpBar = (p, s) => {
    const i = p.stats ? p.stats[s] : null;
    if (i == null) return "";
    const n = i + 1;
    return `<i class="hh-hp ${n <= 2 ? "low" : ""}">${Array.from({ length: 8 }, (_, k) => `<u class="${k < n ? "on" : ""}"></u>`).join("")}</i>`;
  };
  const lowCls = (p, s) => (p.stats && p.stats[s] != null && p.stats[s] <= 1 ? "hp-low" : "");
  const statVal = (g, p, st) => {
    const ch = charOf(g, p);
    if (!ch || !p.stats) return null;
    const i = p.stats[st];
    return i < 0 ? 0 : ch.stats[st][i];
  };
  const roomOf = (g, key) => {
    const tl = g.tiles[key];
    return tl ? g.defs.rooms[tl.roomId] : null;
  };
  const floorName = (f) => tp("hh.floor.", f);
  const tokenLabel = (g, tk) => {
    if (tk.kind === "hero") {
      const p = (g.players || []).find((x) => x.tokenId === tk.id);
      const ch = g.defs.chars[tk.typeId];
      return { icon: ch ? ch.icon : "🙂", name: ch ? ch.name : "?", sub: p ? pName(p) : "", color: ch ? ch.color : "#888" };
    }
    if (tk.kind === "monster") {
      const m = g.defs.monsters[tk.typeId] || {};
      return { icon: m.icon || "👹", name: m.name || "?", sub: "", color: "#7a0f17" };
    }
    const m = g.defs.markers[tk.typeId] || {};
    return { icon: m.icon || "❔", name: m.name || "?", sub: m.desc || "", color: "#555" };
  };
  const logText = (g, e) => {
    const v = { ...e.vars };
    if (v.pid) v.name = esc(pName(pl(g, v.pid)));
    if (v.to && e.key === "hh.log.give") v.to = esc(pName(pl(g, v.to)));
    if (v.stat) v.stat = tp("hh.stat.", v.stat);
    if (v.floor) v.floor = floorName(v.floor);
    if (v.type) v.type = tp("hh.cardType.", v.type);
    if (v.purpose) v.purpose = tp("hh.dice.", v.purpose);
    for (const k of ["room", "card", "char", "token", "from", "marker", "title", "name"]) if (k in e.vars && k !== "name") v[k] = esc(String(e.vars[k]));
    if (e.key === "hh.log.undo") v.what = e.vars.what ? logText(g, { key: e.vars.what, vars: e.vars.vars || {} }) : "";
    const who = e.who ? pl(g, e.who) : null;
    const line = t(e.key, v);
    return who ? t("hh.logWho", { who: esc(pName(who)), line }) : line;
  };

  // ---------- 小音效（WebAudio 合成，不用音檔；跟著右上 🎵 開關）----------
  let ac = null;
  function sfx(name) {
    if (!PG.sfx || !PG.sfx.on || (ctxRef && ctxRef.isBoard)) return; // 音效只從地圖那台播
    try {
      ac = ac || new (window.AudioContext || window.webkitAudioContext)();
      if (ac.state !== "running") ac.resume();
      const now = ac.currentTime;
      const tone = (f, at, d, type, vol, f2) => {
        const o = ac.createOscillator();
        const gn = ac.createGain();
        o.type = type || "sine";
        o.frequency.setValueAtTime(f, now + at);
        if (f2) o.frequency.exponentialRampToValueAtTime(f2, now + at + d);
        gn.gain.setValueAtTime(0.0001, now + at);
        gn.gain.exponentialRampToValueAtTime(vol || 0.2, now + at + 0.03);
        gn.gain.exponentialRampToValueAtTime(0.0001, now + at + d);
        o.connect(gn).connect(ac.destination);
        o.start(now + at);
        o.stop(now + at + d + 0.05);
      };
      if (name === "door") {
        tone(180, 0, 0.9, "sawtooth", 0.05, 120);
        tone(240, 0.1, 0.7, "triangle", 0.06, 150);
      } else if (name === "omen") {
        [523, 494, 466].forEach((f, i) => tone(f, i * 0.28, 0.9, "sine", 0.12));
        tone(110, 0, 1.6, "sine", 0.2, 70);
      } else if (name === "card") {
        tone(330, 0, 0.5, "triangle", 0.1, 440);
      } else if (name === "haunt") {
        tone(55, 0, 2.5, "sawtooth", 0.18, 35);
        tone(82, 0.05, 2.2, "square", 0.06, 41);
        [880, 831, 784].forEach((f, i) => tone(f, 0.6 + i * 0.35, 1.2, "sine", 0.06));
      } else if (name === "dice") {
        [0, 0.07, 0.15, 0.21].forEach((at) => tone(900 + Math.random() * 400, at, 0.05, "square", 0.04));
      } else if (name === "turn") {
        tone(98, 0, 0.6, "sine", 0.3, 60);
      }
    } catch (e) {}
  }

  // ---------- 朗讀：卡牌、房間（曉睿）、鬼魂開場（曉睿 害怕）；資料有音檔就播音檔 ----------
  let audioEl = null;
  function say(ctx, text, mood, audio) {
    if (!ctx.state.room.voice) return;
    const g = ctx.state.game;
    if (!ctx.isBoard && g && g.boardOn) return; // 有資訊板：語音從資訊板播
    if (audio) {
      ctx.speech.stop();
      audioEl = audioEl || new Audio();
      audioEl.src = audio;
      const p = audioEl.play();
      if (p && p.catch) p.catch(() => ctx.speech.speak(text, undefined, mood));
      return;
    }
    ctx.speech.speak(text, undefined, mood);
  }

  // ================= 畫面骨架 =================
  function key(g) {
    if (g.phase === "final") return "final";
    if (g.phase === "pick") return "pick";
    return "map";
  }

  function html(g, ctx) {
    if (g.phase === "pick") {
      return `<section class="stage hh-stage hh-pick">
        <h1 class="title hh-title">🏚️ ${t("hh.pickTitle")}${ctx.t2("hh.pickTitle")}</h1>
        <div class="muted">${t("hh.pickTip")}</div>
        <div class="hh-chars" id="hhChars"></div>
        <div class="hh-pick-foot"><span class="muted" id="hhPickCount"></span>
          <button class="btn big go" data-hh="begin">${t("hh.begin")}</button></div>
      </section>`;
    }
    if (g.phase === "final") return finalHtml(g, ctx);
    return `<section class="stage hh-stage ${boardOpen ? "" : "board-closed"}" id="hhStage">
      <div class="hh-map" id="hhMap">
        <div class="hh-load" id="hhLoad">⏳ ${t("hh.loading3d")}</div>
        <div class="hh-floors" id="hhFloors"></div>
        <div class="hh-strip" id="hhStrip"></div>
        <div class="hh-hint" id="hhHint"></div>
        <div class="hh-bar hidden" id="hhTileBar"></div>
        <div class="hh-bar hidden" id="hhTokBar"></div>
        <div class="hh-menu hidden" id="hhMenu"></div>
        <div class="hh-dist hidden" id="hhDist"></div>
        <div class="hh-dice hidden" id="hhDice"></div>
        <div class="hh-flash" id="hhFlash"></div>
        <button class="hh-toggle" data-hh="board">${boardOpen ? "▶" : "◀"}</button>
      </div>
      <aside class="hh-board" id="hhBoard">
        <div class="hh-turn" id="hhTurn"></div>
        <div class="hh-players" id="hhPlayers"></div>
        <div class="hh-decks" id="hhDecks"></div>
        <div class="hh-haunt" id="hhHaunt"></div>
        <div class="hh-log" id="hhLog"></div>
      </aside>
      <div class="hh-overlay hidden" id="hhOverlay"></div>
    </section>`;
  }

  function finalHtml(g, ctx) {
    const h = g.haunt && g.defs.haunts.find((x) => x.no === g.haunt.no);
    const side = h && h.sides.find((s) => s.id === g.winner);
    const solo = g.winner && pl(g, g.winner);
    const who = side ? side.name : solo ? pName(solo) : t("hh.noWinner");
    return `<section class="stage center hh-stage hh-final">
      <div class="big-icon pop">🕯️</div>
      <h1 class="title hh-title">${t("hh.finalTitle")}${ctx.t2("hh.finalTitle")}</h1>
      <div class="hh-win pop" style="--c:${side ? side.color : "#7a0f17"}">${t("hh.winner", { who: esc(who) })}</div>
      ${h ? `<div class="muted">${t("hh.hauntNo", { no: h.no, name: esc(h.name) })}</div>` : ""}
      <div class="final-actions">
        <button class="btn big" data-action="again">🔁 ${t("common.playAgain")}</button>
        <button class="btn big secondary" data-action="lobby">${t("common.backLobby")}</button>
      </div>
    </section>`;
  }

  function enter(g, ctx) {
    ctxRef = ctx;
    gRef = g;
    if (key(g) === "map") scene(g);
  }

  function update(g, ctx) {
    ctxRef = ctx;
    gRef = g;
    if (g.phase === "pick") return updatePick(g, ctx);
    if (g.phase === "final") return;
    if (sel && !g.tokens.some((x) => x.id === sel)) sel = null;
    const stage = document.getElementById("hhStage");
    if (stage) stage.classList.toggle("remote", !!g.boardOn);
    if (g.placing && g.placing.n !== lastPlacingN) {
      // 資訊板按了「放到…」：地圖這台進入放怪物模式
      lastPlacingN = g.placing.n;
      sel = null;
      if (W && !W.focus) setFocus("ground", g);
    }
    scene(g);
    renderStrip(g);
    renderFloors(g);
    renderHint(g);
    renderTileBar(g);
    renderTokBar(g);
    renderMenu(g);
    renderBoard(g, ctx);
    renderOverlay(g, ctx);
    effects(g, ctx);
  }

  // ---------- 選角色 ----------
  function updatePick(g, ctx) {
    const box = document.getElementById("hhChars");
    if (!box) return;
    const owner = {};
    for (const p of g.players) if (p.charId) owner[p.charId] = p;
    box.innerHTML = Object.entries(g.defs.chars)
      .map(([id, c]) => {
        const p = owner[id];
        return `<div class="hh-char card ${p ? "taken pop" : ""}" style="--c:${c.color}">
          <div class="hh-char-ic">${esc(c.icon)}</div>
          <div class="hh-char-nm">${esc(c.name)}</div>
          <div class="muted hh-char-desc">${esc(c.desc)}${c.age ? " · " + t("hh.age", { n: c.age }) : ""}</div>
          <div class="hh-char-st">${STATS.map((s) => `<span>${STAT_ICON[s]} ${c.stats[s][c.start[s]]}</span>`).join("")}</div>
          <div class="hh-char-who">${p ? `${esc(p.avatar)} ${esc(pName(p))}` : `<span class="muted">${t("hh.free")}</span>`}</div>
        </div>`;
      })
      .join("");
    const n = g.players.filter((p) => p.charId).length;
    const c = document.getElementById("hhPickCount");
    if (c) c.textContent = t("hh.pickCount", { n, total: g.players.length });
    if (ctx.firstTime("hh:pick:" + n) && n) sfx("card");
  }

  // ---------- 樓層選單、提示 ----------
  function renderFloors(g) {
    const el = document.getElementById("hhFloors");
    if (!el) return;
    const f = W ? W.focus : null;
    const counts = {};
    for (const k of Object.keys(g.tiles)) {
      const fl = k.split(":")[0];
      counts[fl] = (counts[fl] || 0) + 1;
    }
    const chip = (id, label) => `<button class="hh-chip ${f === id ? "on" : ""}" data-hh="floor" data-floor="${id || ""}">${label}</button>`;
    el.innerHTML = chip(null, "🏚️ " + t("hh.floor.all")) + [...FLOOR_ORDER].reverse().map((fl) => chip(fl, `${floorName(fl)} <i>${counts[fl] || 0}</i>`)).join("") +
      `<button class="hh-chip hh-qr-chip ${g.boardOn ? "linked" : ""}" data-hh="boardQr">📋 ${g.boardOn ? t("hh.boardLinked") : t("hh.boardOpen")}</button>`;
  }
  // 雙 iPad：地圖上方一排小頭像（輪到誰、死亡），資訊板連著時才顯示
  function renderStrip(g) {
    const el = document.getElementById("hhStrip");
    if (!el) return;
    if (!g.boardOn) {
      el.innerHTML = "";
      return;
    }
    el.innerHTML = g.players
      .map((p) => {
        const c = charOf(g, p);
        return `<div class="hh-strip-p ${p.id === g.turnPid ? "now" : ""} ${p.dead ? "dead" : ""}" style="--c:${c ? c.color : "#555"}">
          <span class="avatar">${p.dead ? "💀" : esc(p.avatar)}</span><span>${c ? esc(c.icon) : ""} ${esc(pName(p))}</span></div>`;
      })
      .join("");
  }
  const placingNow = (g) => {
    if (placing) return placing;
    if (g && g.placing) {
      const m = g.defs.monsters[g.placing.typeId];
      return { kind: "monster", typeId: g.placing.typeId, count: g.placing.count, name: m ? m.name : "", remote: true };
    }
    return null;
  };
  function renderHint(g) {
    const el = document.getElementById("hhHint");
    if (!el) return;
    let txt = "";
    const pc = placingNow(g);
    if (pc) txt = t(pc.kind === "monster" ? "hh.hint.placeMonster" : "hh.hint.placeMarker", { name: esc(pc.name) }) + ` <button class="hh-x" data-hh="cancelPlacing">✕</button>`;
    else if (sel) txt = t("hh.hint.moveSel");
    else if (g.pending) txt = t("hh.hint.rotate");
    else if (!W || !W.focus) txt = t("hh.hint.overview");
    else txt = t("hh.hint.floor");
    el.innerHTML = txt;
  }
  function renderTileBar(g) {
    const el = document.getElementById("hhTileBar");
    if (!el) return;
    const p = g.pending;
    el.classList.toggle("hidden", !p);
    if (!p) return;
    const r = g.defs.rooms[p.roomId];
    el.innerHTML = `<div class="hh-bar-main"><b>${esc(r.name)}</b>${r.symbol ? ` <span class="hh-sym">${SYMBOL_ICON[r.symbol]} ${tp("hh.cardType.", r.symbol)}</span>` : ""}
        <div class="muted">${esc(r.desc)}</div></div>
      <button class="btn secondary" data-hh="rotate" ${p.rots.length < 2 ? "disabled" : ""}>⟳ ${t("hh.rotate")}</button>
      <button class="btn go" data-hh="placeTile">✓ ${t("hh.place")}</button>
      <button class="btn ghost" data-hh="cancelTile">✕</button>`;
  }
  function renderTokBar(g) {
    const el = document.getElementById("hhTokBar");
    if (!el) return;
    const tk = sel && g.tokens.find((x) => x.id === sel);
    const show = !!tk && !g.pending;
    el.classList.toggle("hidden", !show);
    if (!show) return;
    const lb = tokenLabel(g, tk);
    const room = roomOf(g, tk.key);
    const sp = tk.speed;
    const stats = tk.stats ? Object.entries(tk.stats).map(([k, v]) => `${STAT_ICON[k] || k} ${v}`).join(" ") : "";
    el.innerHTML = `<div class="hh-bar-main"><b>${esc(lb.icon)} ${esc(lb.name)}</b> ${lb.sub ? `<span class="muted">${esc(lb.sub)}</span>` : ""}
        <div class="muted">${room ? esc(room.name) : ""} · ${floorName(parseKey(tk.key).floor)}${sp != null ? " · " + t("hh.movedOf", { n: tk.moved, s: sp }) : ""}${stats ? " · " + stats : ""}</div></div>
      ${tk.kind !== "hero" ? `<button class="btn secondary" data-hh="cnt" data-d="-1">−</button><b class="num">${tk.count}</b><button class="btn secondary" data-hh="cnt" data-d="1">+</button>
        <button class="btn danger" data-hh="removeTok">🗑</button>` : ""}
      <button class="btn ghost" data-hh="unsel">✕</button>`;
  }
  function renderMenu(g) {
    const el = document.getElementById("hhMenu");
    if (!el) return;
    if (!menu || !g.tiles[menu.key]) {
      el.classList.add("hidden");
      return;
    }
    const r = roomOf(g, menu.key);
    const here = g.tokens.filter((x) => x.key === menu.key && x.kind !== "hero");
    el.classList.remove("hidden");
    el.style.left = menu.x + "px";
    el.style.top = menu.y + "px";
    el.innerHTML = `<div class="hh-menu-h"><b>${esc(r.name)}</b><button class="hh-x" data-hh="menuClose">✕</button></div>
      <div class="muted hh-menu-desc">${esc(r.desc)}</div>
      <div class="hh-menu-lbl">${t("hh.addMarker")}</div>
      <div class="hh-menu-grid">${Object.entries(g.defs.markers)
        .map(([id, m]) => `<button class="hh-mk" data-hh="addMarker" data-type="${esc(id)}" title="${esc(m.desc)}">${esc(m.icon)}<span>${esc(m.name)}</span></button>`)
        .join("")}</div>
      ${here.length ? `<div class="hh-menu-lbl">${t("hh.inRoom")}</div>${here
        .map((tk) => {
          const lb = tokenLabel(g, tk);
          return `<div class="hh-menu-row">${esc(lb.icon)} ${esc(lb.name)}${tk.count > 1 ? " ×" + tk.count : ""}<button class="hh-x" data-hh="removeTok" data-id="${tk.id}">🗑</button></div>`;
        })
        .join("")}` : ""}`;
  }

  // ---------- 資訊板 ----------
  function renderBoard(g, ctx) {
    const turn = document.getElementById("hhTurn");
    if (!turn) return;
    const cur = pl(g, g.turnPid);
    const ch = charOf(g, cur);
    const hero = cur && g.tokens.find((x) => x.id === cur.tokenId);
    turn.innerHTML = `<div class="hh-turn-who">${cur ? `<span class="avatar">${esc(cur.avatar)}</span><div><div class="muted">${t("hh.turnOf")}</div><b>${esc(pName(cur))}</b> ${ch ? `<span class="hh-ch" style="--c:${ch.color}">${esc(ch.icon)} ${esc(ch.name)}</span>` : ""}
        ${hero && hero.speed != null ? `<div class="hh-moved ${hero.moved > hero.speed ? "over" : ""}">${t("hh.movedOf", { n: hero.moved, s: hero.speed })}</div>` : ""}</div>` : ""}</div>
      <div class="hh-turn-btns"><button class="btn go" data-hh="nextTurn">${t("hh.nextTurn")} ▶</button>
        <button class="btn secondary" data-hh="undo" ${g.canUndo ? "" : "disabled"}>↶ ${t("hh.undo")}</button></div>`;

    const plist = document.getElementById("hhPlayers");
    const h = g.haunt;
    plist.innerHTML = g.players
      .map((p) => {
        const c = charOf(g, p);
        const room = p.key ? roomOf(g, p.key) : null;
        const side = h && h.assign && hauntDef(g) ? hauntDef(g).sides.find((s) => s.id === h.assign[p.id]) : null;
        const isTraitor = h && h.traitor === p.id;
        const cards = (p.cards || []).map((id) => g.defs.cards[id]).filter(Boolean);
        return `<div class="hh-p ${p.id === g.turnPid ? "now" : ""} ${p.dead ? "dead" : ""}" data-pid="${p.id}" style="--c:${c ? c.color : "#555"};${side ? `--side:${side.color}` : ""}">
          <div class="hh-p-top"><span class="avatar">${p.dead ? "💀" : esc(p.avatar)}</span>
            <div class="hh-p-nm"><b>${esc(pName(p))}</b> ${c ? `<span class="hh-ch">${esc(c.icon)} ${esc(c.name)}</span>` : ""}
              ${isTraitor ? `<span class="hh-traitor">${t("hh.traitor")}</span>` : side && h.assign ? `<span class="hh-side">${esc(side.name)}</span>` : ""}
              <div class="muted hh-p-room">${room ? `📍 ${esc(room.name)} · ${floorName(parseKey(p.key).floor)}` : ""}</div></div></div>
          <div class="hh-p-st">${STATS.map((s) => `<span class="st ${lowCls(p, s)}" data-st="${s}">${STAT_ICON[s]}<b class="num">${statVal(g, p, s) ?? "-"}</b>${hpBar(p, s)}</span>`).join("")}</div>
          ${cards.length ? `<div class="hh-p-cards">${cards.map((cd) => `<span class="hh-cd ${cd.type}">${SYMBOL_ICON[cd.type]} ${esc(cd.name)}</span>`).join("")}</div>` : ""}
        </div>`;
      })
      .join("");
    // 數值變了：那一格閃一下
    for (const p of g.players) {
      const prev = statMemo[p.id];
      const now = STATS.map((s) => statVal(g, p, s));
      if (prev) {
        STATS.forEach((s, i) => {
          if (prev[i] !== now[i]) {
            const el = plist.querySelector(`.hh-p[data-pid="${p.id}"] .st[data-st="${s}"]`);
            if (el) PG.fx.restart(el, now[i] < prev[i] ? "hh-hurt" : "hh-heal");
          }
        });
      }
      statMemo[p.id] = now;
    }

    const decks = document.getElementById("hhDecks");
    const pr = g.prompt;
    decks.innerHTML = `<div class="hh-h">${t("hh.drawCard")}${pr ? ` <span class="hh-need">${t("hh.promptDraw", { type: tp("hh.cardType.", pr.type) })}</span>` : ""}</div>
      <div class="hh-deck-row">${["event", "omen", "item"]
        .map((ty) => `<button class="hh-deck ${ty} ${pr && pr.type === ty ? "glow" : ""}" data-hh="draw" data-type="${ty}" ${g.deckLeft[ty] ? "" : "disabled"}>
          <span class="ic">${SYMBOL_ICON[ty]}</span><b>${tp("hh.cardType.", ty)}</b><span class="muted">${t("hh.left", { n: g.deckLeft[ty] })}</span></button>`)
        .join("")}</div>
      <div class="hh-deck-foot muted">${t("hh.omenCount", { n: g.omens })} · ${t("hh.roomLeft", { n: g.deckLeft.room })}
        ${g.phase === "explore" ? `<button class="btn small ghost" data-hh="suggest">👻 ${t("hh.manualHaunt")}</button>` : ""}</div>`;

    renderHauntPanel(g);

    const log = document.getElementById("hhLog");
    const entries = (g.log || []).slice(-10).reverse();
    log.innerHTML = `<div class="hh-h">${t("hh.log")}</div>${entries.map((e) => `<div class="hh-log-row">${logText(g, e)}</div>`).join("")}`;
  }
  const statMemo = {};
  const hauntDef = (g) => (g.haunt ? g.defs.haunts.find((x) => x.no === g.haunt.no) : null);

  function renderHauntPanel(g) {
    const el = document.getElementById("hhHaunt");
    const h = hauntDef(g);
    if (!h) {
      el.innerHTML = "";
      return;
    }
    const tr = g.haunt.traitor ? pl(g, g.haunt.traitor) : null;
    const trTxt = g.haunt.hidden ? t("hh.hiddenTraitor") : tr ? t("hh.traitorIs", { name: esc(pName(tr)) }) : h.traitor.rule === "solo" ? t("hh.rule.solo") : t("hh.rule.none");
    const allMonsters = (h.monsters || []).map((id) => [id, g.defs.monsters[id]]).filter((x) => x[1]);
    el.innerHTML = `<div class="hh-h">👻 ${t("hh.hauntNo", { no: h.no, name: esc(h.name) })}</div>
      <div class="hh-tr">${trTxt}</div>
      <div class="hh-setup">${h.setup
        .map((s, i) => {
          const done = g.haunt.setupDone[i];
          const m = s.monster && g.defs.monsters[s.monster];
          return `<div class="hh-setup-row ${done ? "done" : ""}"><button class="hh-check" data-hh="setup" data-i="${i}">${done ? "☑" : "☐"}</button>
            <span>${esc(s.text)}</span>${m && !done ? `<button class="btn small blue" data-hh="placeMonster" data-type="${esc(s.monster)}" data-count="${s.count || 1}">${esc(m.icon)} ${t("hh.putOn")}</button>` : ""}</div>`;
        })
        .join("")}</div>
      ${h.publicRules.length ? `<div class="hh-rules">${h.publicRules.map((r) => `<div><b>${esc(r.title)}</b>: ${esc(r.text)}</div>`).join("")}</div>` : ""}
      ${g.reveals.length ? `<div class="hh-h">${t("hh.reveals")}</div>${g.reveals
        .map((r) => `<div class="hh-rev ${r.hidden ? "off" : ""}"><button class="hh-x" data-hh="hideReveal" data-id="${r.id}">${r.hidden ? "👁" : "—"}</button>
          <b>${esc(r.title)}</b>${r.hidden ? "" : `<div>${esc(r.text)}</div>`}<div class="muted">— ${esc(pName(pl(g, r.pid)))}</div></div>`)
        .join("")}` : ""}
      <div class="hh-monsters">${allMonsters
        .map(([id, m]) => `<button class="btn small secondary" data-hh="placeMonster" data-type="${esc(id)}" data-count="1">+${esc(m.icon)} ${esc(m.name)}</button>`)
        .join("")}</div>
      <button class="btn danger hh-finish" data-hh="finishOpen">🏁 ${t("hh.finish")}</button>`;
  }

  // ---------- 疊在上面的大畫面：鬼魂建議 > 卡牌 > 鬼魂骰 > 宣告結果 ----------
  function renderOverlay(g, ctx) {
    const el = document.getElementById("hhOverlay");
    if (!el) return;
    let body = "";
    let k = "";
    const remote = !ctx.isBoard && g.boardOn; // 地圖那台、資訊板連著：卡片和鬼魂流程都在資訊板
    if (qrOpen && !ctx.isBoard) {
      k = "qr:" + g.boardOn;
      body = qrHtml(g, ctx);
    } else if (remote) {
      if (g.card) {
        const c = g.defs.cards[g.card.id];
        k = "note:" + g.card.n;
        body = `<div class="hh-note pop">${SYMBOL_ICON[c.type]} ${t("hh.seeBoard", { name: esc(c.name) })}</div>`;
      } else if (g.suggestion || (g.hauntCheck && g.hauntCheck.result == null)) {
        k = "note:haunt";
        body = `<div class="hh-note pop">👻 ${t("hh.seeBoardHaunt")}</div>`;
      }
    } else if (g.suggestion) {
      k = "sug";
      body = suggestionHtml(g);
    } else if (g.card) {
      k = "card:" + g.card.n;
      if (ctx.firstTime("hh:story:" + g.card.n)) startStory(g);
      body = cardHtml(g);
    } else if (g.hauntCheck) {
      k = "hc:" + g.hauntCheck.n + ":" + (g.hauntCheck.result ?? "");
      body = hauntCheckHtml(g);
    } else if (finishOpen && g.phase === "haunt") {
      k = "fin";
      body = finishHtml(g);
    }
    el.classList.toggle("hidden", !body);
    el.classList.toggle("note-only", k.startsWith("note:"));
    if (!body) {
      el.dataset.k = "";
      el.innerHTML = "";
      return;
    }
    // 同一張卡只換內容不重播動畫
    const fresh = el.dataset.k !== k;
    el.dataset.k = k;
    el.innerHTML = body;
    if (!fresh) el.querySelectorAll(".pop,.hh-flip,.hh-cab").forEach((x) => x.classList.add("still"));
  }

  function qrHtml(g, ctx) {
    const url = ctx.boardUrl(g.boardKey);
    return `<div class="hh-modal pop"><h2>📋 ${t("hh.boardTitle")}</h2>
      <div class="muted">${t("hh.boardDesc")}</div>
      <img class="hh-qr" alt="QR Code" src="/api/qr.svg?text=${encodeURIComponent(url)}">
      <div class="hh-qr-url">${esc(url)}</div>
      <div class="${g.boardOn ? "hh-done" : "muted"}">${g.boardOn ? "✓ " + t("hh.boardLinked") : t("hh.boardNotYet")}</div>
      <div class="hh-modal-btns"><button class="btn go" data-hh="boardQr">${t("hh.done")}</button></div></div>`;
  }

  const speakText = (c) => String(c.story != null ? c.story : c.text || "").replace(/\s*\n+\s*/g, " ");
  function cardHtml(g) {
    const c = g.defs.cards[g.card.id];
    const p = pl(g, g.card.by);
    // 卡片樣式沿用 C:\Web\BoardGame\cabin.html：金框牌背先出現、翻面後故事打字、點卡片翻出規則
    return `<div class="hh-cab ${c.type}">
      ${CAB_BACK}
      <div class="hh-card hh-cab-front ${c.type}" data-hh="cardTap">
        <button class="hh-cab-tts" data-hh="replay" title="${t("hh.replay")}">🔊</button>
        <div class="hh-card-type">${SYMBOL_ICON[c.type]} ${tp("hh.cardType.", c.type)}</div>
        <div class="hh-card-name">${esc(c.name)}</div>
        <div class="hh-cab-div"></div>
        ${c.story != null ? eventBody(g, c) : `<div class="hh-card-story">${paras(c.text)}</div>`}
        ${p ? `<div class="hh-card-who">${t(c.type === "event" ? "hh.cardForEvent" : "hh.cardFor", { name: esc(pName(p)) })}</div>` : ""}
      </div>
      <div class="hh-cab-btns"><button class="hh-cab-btn" data-hh="closeCard">${t("hh.done")}</button></div>
    </div>`;
  }

  const CARET = `<span class="hh-caret"></span>`;
  const CAB_BACK = `<div class="hh-cab-back"><i class="tl"></i><i class="tr"></i><i class="bl"></i><i class="br"></i><div class="hh-cab-orn">
    <svg viewBox="0 0 120 120" fill="none"><circle cx="60" cy="60" r="50" stroke="#c8a84b" stroke-width="1" stroke-dasharray="4 3"/><circle cx="60" cy="60" r="36" stroke="#c8a84b" stroke-width=".8"/>
    <path d="M60 24 L64 52 L60 56 L56 52 Z M60 96 L64 68 L60 64 L56 68 Z M24 60 L52 56 L56 60 L52 64 Z M96 60 L68 56 L64 60 L68 64 Z" fill="#c8a84b" opacity=".7"/>
    <circle cx="60" cy="60" r="6" stroke="#c8a84b" stroke-width="1.5"/><path d="M60 10V20M60 100V110M10 60H20M100 60H110" stroke="#c8a84b" stroke-width=".8"/></svg></div></div>`;
  const paras = (s, caret) => {
    const ps = String(s || "").split(/\n\s*\n/);
    return ps.map((x, i) => `<p>${esc(x.trim())}${caret && i === ps.length - 1 ? CARET : ""}</p>`).join("");
  };
  function eventBody(g, c) {
    const n = g.card.n;
    const story = c.story || "";
    const typing = storyN === n && storyPos < story.length;
    const shown = storyN === n ? story.slice(0, storyPos) : story;
    const ruleOn = ruleN === n;
    return `<div class="hh-card-story" id="hhStory">${paras(shown, typing)}</div>
      ${c.rule ? (ruleOn
        ? `<div class="hh-rule"><div class="hh-rule-l">${t("hh.ruleLabel")}</div>${paras(c.rule)}</div>`
        : `<div class="hh-tap-hint ${typing ? "hidden" : ""}">${t("hh.showRule")}</div>`) : ""}`;
  }
  function startStory(g) {
    const c = g.defs.cards[g.card.id];
    if (!c || c.story == null) return;
    storyN = g.card.n;
    storyPos = 0;
    ruleN = -1;
    clearInterval(storyTimer);
    const full = c.story;
    // 等牌背翻過來（約 1.1 秒）再開始打字
    storyTimer = setTimeout(() => (storyTimer = setInterval(tick, 45)), 1100);
    const tick = () => {
      if (!gRef || !gRef.card || gRef.card.n !== storyN) return clearInterval(storyTimer);
      storyPos = Math.min(full.length, storyPos + 1);
      const el = document.getElementById("hhStory");
      if (el) el.innerHTML = paras(full.slice(0, storyPos), storyPos < full.length);
      if (storyPos >= full.length) {
        clearInterval(storyTimer);
        const b = document.querySelector(".hh-tap-hint");
        if (b) b.classList.remove("hidden");
      }
    };
  }
  function cardTap() {
    const g = gRef;
    if (!g || !g.card) return;
    const c = g.defs.cards[g.card.id];
    if (!c || c.story == null) return;
    if (storyN === g.card.n && storyPos < c.story.length) {
      storyPos = c.story.length; // 打字中先一次顯示完
      clearInterval(storyTimer);
    } else {
      ruleN = g.card.n;
    }
    renderOverlay(g, ctxRef);
  }

  function hauntCheckHtml(g) {
    const hc = g.hauntCheck;
    if (hc.result != null) {
      return `<div class="hh-modal pop">
        <div class="big-icon">${hc.triggered ? "👻" : "😮‍💨"}</div>
        <h2>${hc.triggered ? t("hh.hauntYes") : t("hh.hauntSafe")}</h2>
        <div class="muted">${t("hh.hauntRolled", { total: hc.result, omens: hc.omens })}${hc.faces ? " · " + hc.faces.map((f) => `<span class="hh-die">${f}</span>`).join("") : ""}</div>
        <button class="btn go big" data-hh="dismissHaunt">${t("hh.done")}</button></div>`;
    }
    const max = hc.dice * 2;
    return `<div class="hh-modal pop">
      <div class="big-icon">🎲</div>
      <h2>${t("hh.hauntCheckTitle")}</h2>
      <div class="muted">${t("hh.hauntCheckDesc", { dice: hc.dice, omens: hc.omens })}</div>
      <div class="hh-totals">${Array.from({ length: max + 1 }, (_, i) => `<button class="hh-tot ${i < hc.omens ? "danger" : ""}" data-hh="hauntTotal" data-n="${i}">${i}</button>`).join("")}</div>
      <div class="hh-modal-btns"><button class="btn blue" data-hh="hauntRoll">🎲 ${t("hh.rollForMe", { n: hc.dice })}</button>
        <button class="btn ghost" data-hh="dismissHaunt">${t("hh.later")}</button></div></div>`;
  }

  function suggestionHtml(g) {
    const s = g.suggestion;
    const no = pickHaunt != null ? pickHaunt : s.no;
    const h = g.defs.haunts.find((x) => x.no === no) || g.defs.haunts[0];
    const rule = h.traitor.rule;
    const need = rule !== "none" && rule !== "solo";
    // 劇本換了：照新劇本的規則重算建議叛徒（前端算給人看，按確認才送出）
    let tr = pickTraitor;
    if (tr == null && need) tr = no === s.no ? s.traitor : localTraitor(g, h, s.trigger);
    const ties = no === s.no ? s.ties || [] : [];
    const trig = pl(g, s.trigger);
    return `<div class="hh-modal wide pop">
      <h2>👻 ${t("hh.sugTitle")}</h2>
      <div class="muted">${trig ? t("hh.sugTrigger", { name: esc(pName(trig)) }) : ""}</div>
      <div class="hh-lbl">${t("hh.sugHaunt")}</div>
      <div class="chip-row hh-hnos">${g.defs.haunts.map((x) => `<button class="chip ${x.no === h.no ? "is-selected" : ""}" data-hh="pickHaunt" data-no="${x.no}">#${x.no} ${esc(x.name)}${x.no === s.no ? " ⭐" : ""}</button>`).join("")}</div>
      <div class="hh-lbl">${t("hh.sugTraitor")} <span class="muted">${ruleText(h)}</span></div>
      ${need ? `<div class="hh-trs">${g.players
        .filter((p) => !p.dead)
        .map((p) => `<button class="hh-trp ${p.id === tr ? "is-selected" : ""} ${ties.includes(p.id) ? "tie" : ""}" data-hh="pickTraitor" data-pid="${p.id}">
          <span class="avatar">${esc(p.avatar)}</span>${esc(pName(p))}${h.traitor.stat ? ` <span class="muted">${STAT_ICON[h.traitor.stat]} ${statVal(g, p, h.traitor.stat)}</span>` : ""}</button>`)
        .join("")}</div>${ties.length ? `<div class="hh-need">${t("hh.sugTie")}</div>` : ""}` : `<div class="muted">${t("hh.sugNoTraitor")}</div>`}
      ${h.traitor.hidden ? `<div class="hh-need">🤫 ${t("hh.sugHidden")}</div>` : ""}
      <div class="hh-modal-btns"><button class="btn big" data-hh="startHaunt" data-no="${h.no}" data-traitor="${need ? tr || "" : ""}" ${need && !tr ? "disabled" : ""}>👻 ${t("hh.startHaunt")}</button>
        <button class="btn ghost" data-hh="closeSuggest">${t("hh.cancel")}</button></div></div>`;
  }
  function ruleText(h) {
    const r = h.traitor.rule;
    if (r === "highest" || r === "lowest") return tp("hh.rule.", r, { stat: tp("hh.stat.", h.traitor.stat) });
    return tp("hh.rule.", r);
  }
  function localTraitor(g, h, trigger) {
    const r = h.traitor.rule;
    const alive = g.players.filter((p) => !p.dead);
    if (r === "trigger") return trigger;
    if (r === "left") {
      const i = g.players.findIndex((p) => p.id === trigger);
      for (let k = 1; k <= g.players.length; k++) {
        const p = g.players[(i + k) % g.players.length];
        if (!p.dead) return p.id;
      }
      return trigger;
    }
    if (r === "highest" || r === "lowest") {
      const vals = alive.map((p) => [p.id, statVal(g, p, h.traitor.stat)]);
      const best = r === "highest" ? Math.max(...vals.map((v) => v[1])) : Math.min(...vals.map((v) => v[1]));
      const ties = vals.filter((v) => v[1] === best).map((v) => v[0]);
      return ties.includes(trigger) ? trigger : ties[0] || null;
    }
    return null;
  }

  function finishHtml(g) {
    const h = hauntDef(g);
    const opts = h.traitor.rule === "solo" ? g.players.map((p) => ({ id: p.id, label: `${p.avatar} ${pName(p)}`, color: "#7d6608" })) : h.sides.map((s) => ({ id: s.id, label: s.name, color: s.color }));
    return `<div class="hh-modal pop"><h2>🏁 ${t("hh.finishTitle")}</h2>
      <div class="hh-trs">${opts.map((o) => `<button class="hh-trp ${winnerPick === o.id ? "is-selected" : ""}" style="--c:${o.color}" data-hh="pickWinner" data-id="${esc(o.id)}">${esc(o.label)}</button>`).join("")}</div>
      <div class="hh-modal-btns"><button class="btn big" data-hh="finish" ${winnerPick ? "" : "disabled"}>${t("hh.finishGo")}</button>
        <button class="btn ghost" data-hh="finishClose">${t("hh.cancel")}</button></div></div>`;
  }

  // ---------- 一次性效果：音效、朗讀、閃電、骰子 ----------
  function effects(g, ctx) {
    if (g.card && ctx.firstTime("hh:card:" + g.card.n)) {
      const c = g.defs.cards[g.card.id];
      sfx(c.type === "omen" ? "omen" : "card");
      // 只唸故事，不唸規則
      say(ctx, t("hh.sayCard", { name: c.name, text: speakText(c) }), "story", c.audio);
    }
    const lastTile = Object.values(g.tiles).reduce((m, x) => Math.max(m, x.n), 0);
    if (lastTile && ctx.firstTime("hh:tile:" + lastTile)) {
      const tl = Object.values(g.tiles).find((x) => x.n === lastTile);
      const r = g.defs.rooms[tl.roomId];
      sfx("door");
      if (!g.card) say(ctx, t("hh.sayCard", { name: r.name, text: r.desc }), "story", r.audio);
    }
    if (g.pending && ctx.firstTime("hh:pending:" + g.pending.roomId + g.pending.x + g.pending.y)) sfx("door");
    if (g.haunt && ctx.firstTime("hh:haunt:" + g.haunt.no + ":" + g.haunt.seq)) {
      const h = hauntDef(g);
      sfx("haunt");
      lightning();
      say(ctx, h.intro, "fear", h.audio);
    }
    if (g.turnPid && ctx.firstTime("hh:turn:" + g.turn)) sfx("turn");
    const d = g.dice;
    const box = document.getElementById("hhDice");
    if (d && box && ctx.firstTime("hh:dice:" + d.seq)) {
      const p = pl(g, d.by);
      box.innerHTML = `${p ? `<span class="avatar">${esc(p.avatar)}</span> ${esc(pName(p))}` : ""} 🎲 <b class="num">${d.total}</b> <span class="muted">${tp("hh.dice.", d.purpose)}</span>
        ${d.faces ? `<div>${d.faces.map((f) => `<span class="hh-die">${f}</span>`).join("")}</div>` : ""}`;
      box.classList.remove("hidden");
      PG.fx.restart(box, "pop");
      sfx("dice");
      ctx.later(() => box.classList.add("hidden"), 4500);
    }
    // 有人死了：閃紅
    for (const p of g.players) if (p.dead && ctx.firstTime("hh:dead:" + p.id + ":" + g.log.length)) flashRed();
  }
  function lightning() {
    const el = document.getElementById("hhFlash");
    if (el) PG.fx.restart(el, "lightning");
    if (W) W.lightningAt = performance.now();
  }
  function flashRed() {
    const el = document.getElementById("hhFlash");
    if (el) PG.fx.restart(el, "blood");
  }

  // ================= 3D 屋子 =================
  let THREE = null;
  let threeLoading = null;
  let W = null;
  const loadThree = () => (threeLoading = threeLoading || import("/vendor/three-0.170.0.module.min.js").then((m) => (THREE = m)));

  function scene(g) {
    const host = document.getElementById("hhMap");
    if (!host) return;
    if (!W || W.host !== host) {
      disposeScene();
      loadThree()
        .then(() => {
          if (document.getElementById("hhMap") !== host || (W && W.host === host)) return;
          buildScene(host);
          syncScene(gRef, true);
          renderFloors(gRef);
        })
        .catch((e) => {
          const l = document.getElementById("hhLoad");
          if (l) l.textContent = "3D: " + e.message;
        });
      return;
    }
    syncScene(g, false);
  }

  function disposeScene() {
    if (!W) return;
    try {
      W.renderer.setAnimationLoop(null);
      W.ro.disconnect();
      W.renderer.dispose();
    } catch (e) {}
    W = null;
  }

  // 文字／emoji 貼圖
  function textCanvas(w, h, draw) {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    draw(c.getContext("2d"), w, h);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    return tex;
  }
  function emojiSprite(emoji, size) {
    const tex = textCanvas(128, 128, (c) => {
      c.font = "96px 'Apple Color Emoji','Segoe UI Emoji','Noto Color Emoji',sans-serif";
      c.textAlign = "center";
      c.textBaseline = "middle";
      c.fillText(emoji, 64, 70);
    });
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
    sp.scale.set(size, size, 1);
    return sp;
  }
  function badgeSprite(text) {
    const tex = textCanvas(96, 64, (c) => {
      c.fillStyle = "#e8d9b0";
      c.beginPath();
      c.roundRect(4, 4, 88, 56, 28);
      c.fill();
      c.fillStyle = "#1a0f0a";
      c.font = "900 40px Outfit, sans-serif";
      c.textAlign = "center";
      c.textBaseline = "middle";
      c.fillText(text, 48, 34);
    });
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
    sp.scale.set(0.42, 0.28, 1);
    return sp;
  }
  function roomTexture(room, floor) {
    const st = FLOOR_STYLE[floor];
    return textCanvas(256, 256, (c, w, h) => {
      const gr = c.createRadialGradient(w / 2, h / 2, 20, w / 2, h / 2, 180);
      gr.addColorStop(0, st.a);
      gr.addColorStop(1, st.b);
      c.fillStyle = gr;
      c.fillRect(0, 0, w, h);
      // 木地板紋／石磚紋
      c.globalAlpha = 0.16;
      c.strokeStyle = "#000";
      c.lineWidth = 2;
      for (let i = 0; i < 8; i++) {
        c.beginPath();
        if (floor === "basement" || floor === "roof") {
          c.moveTo(0, i * 32);
          c.lineTo(w, i * 32);
          c.moveTo(((i % 2) * 64 + 32) % w, 0);
        } else {
          c.moveTo(i * 32, 0);
          c.lineTo(i * 32, h);
        }
        c.stroke();
      }
      c.globalAlpha = 1;
      if (room.symbol) {
        c.globalAlpha = 0.28;
        c.font = "120px 'Apple Color Emoji','Segoe UI Emoji','Noto Color Emoji',sans-serif";
        c.textAlign = "center";
        c.textBaseline = "middle";
        c.fillText(SYMBOL_ICON[room.symbol], w / 2, h / 2 + 18);
        c.globalAlpha = 1;
      }
      c.strokeStyle = "rgba(0,0,0,.65)";
      c.lineWidth = 10;
      c.strokeRect(5, 5, w - 10, h - 10);
      c.fillStyle = st.ink;
      c.font = "900 30px 'PingFang TC','Noto Sans TC','Microsoft JhengHei',sans-serif";
      c.textAlign = "center";
      c.textBaseline = "middle";
      c.shadowColor = "#000";
      c.shadowBlur = 8;
      c.fillText(room.name, w / 2, 44, w - 30);
    });
  }

  function buildScene(host) {
    const T = THREE;
    const load = document.getElementById("hhLoad");
    if (load) load.remove();
    const renderer = new T.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = T.PCFSoftShadowMap;
    renderer.domElement.className = "hh-canvas";
    host.prepend(renderer.domElement);
    const sc = new T.Scene();
    sc.background = new T.Color(0x07060b);
    sc.fog = new T.FogExp2(0x07060b, 0.032);
    const cam = new T.PerspectiveCamera(42, 1, 0.1, 200);
    const hemi = new T.HemisphereLight(0x7a7ab0, 0x140a0a, 1.4);
    sc.add(hemi);
    sc.add(new T.AmbientLight(0xffe2c0, 0.7));
    const moon = new T.DirectionalLight(0x8fa8ff, 0.9);
    moon.position.set(-8, 22, 10);
    moon.castShadow = true;
    moon.shadow.mapSize.set(1024, 1024);
    Object.assign(moon.shadow.camera, { left: -16, right: 16, top: 16, bottom: -16, far: 60 });
    sc.add(moon);
    // 地面：黑色草地+遠處的霧
    const ground = new T.Mesh(new T.CircleGeometry(60, 48), new T.MeshLambertMaterial({ color: 0x0b0d0a }));
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.4;
    ground.receiveShadow = true;
    sc.add(ground);
    // 飄浮的灰塵
    const dustGeo = new T.BufferGeometry();
    const pts = [];
    for (let i = 0; i < 260; i++) pts.push((Math.random() - 0.5) * 30, Math.random() * 14, (Math.random() - 0.5) * 30);
    dustGeo.setAttribute("position", new T.Float32BufferAttribute(pts, 3));
    const dust = new T.Points(dustGeo, new T.PointsMaterial({ color: 0xbbaa88, size: 0.05, transparent: true, opacity: 0.45, depthWrite: false }));
    sc.add(dust);

    const floors = {};
    for (const f of FLOOR_ORDER) {
      const grp = new T.Group();
      grp.userData = { floor: f, baseY: FLOOR_ORDER.indexOf(f) * FLOOR_GAP, lift: 0, fade: 1 };
      grp.position.y = grp.userData.baseY;
      // 每層一盞燭光（會閃）
      const candle = new T.PointLight(FLOOR_STYLE[f].glow, 6, 12, 1.6);
      candle.position.set(0, 1.6, 0);
      grp.add(candle);
      grp.userData.candle = candle;
      sc.add(grp);
      floors[f] = grp;
    }
    W = {
      host,
      renderer,
      scene: sc,
      cam,
      hemi,
      moon,
      dust,
      floors,
      tiles: new Map(), // key -> { grp, n, born }
      ghosts: [],
      pendingGrp: null,
      tokens: new Map(), // id -> grp
      focus: null,
      orbit: { az: -0.6, el: 0.45, dist: 18, tx: 0, ty: FLOOR_GAP * 1.5, tz: 0 },
      want: { dist: 18, tx: 0, ty: FLOOR_GAP * 1.5, tz: 0 },
      userZoom: 1,
      lastTileN: null,
      lightningAt: 0,
      drag: null,
      ray: new T.Raycaster(),
    };
    const resize = () => {
      const r = host.getBoundingClientRect();
      if (!r.width || !r.height) return;
      renderer.setSize(r.width, r.height, false);
      cam.aspect = r.width / r.height;
      cam.updateProjectionMatrix();
    };
    W.ro = new ResizeObserver(resize);
    W.ro.observe(host);
    resize();
    bindPointer(renderer.domElement);
    const clock = new T.Clock();
    renderer.setAnimationLoop(() => frame(clock.getElapsedTime(), Math.min(clock.getDelta(), 0.05)));
  }

  function frame(time) {
    if (!W) return;
    const T = THREE;
    const o = W.orbit;
    const k = 0.12;
    o.dist += (W.want.dist * W.userZoom - o.dist) * k;
    o.tx += (W.want.tx - o.tx) * k;
    o.ty += (W.want.ty - o.ty) * k;
    o.tz += (W.want.tz - o.tz) * k;
    const cx = o.tx + o.dist * Math.cos(o.el) * Math.sin(o.az);
    const cz = o.tz + o.dist * Math.cos(o.el) * Math.cos(o.az);
    const cy = o.ty + o.dist * Math.sin(o.el);
    W.cam.position.set(cx, cy, cz);
    W.cam.lookAt(o.tx, o.ty, o.tz);
    // 樓層：展開時上面的樓層往上移開、其他樓層變淡
    for (const f of FLOOR_ORDER) {
      const grp = W.floors[f];
      const u = grp.userData;
      const above = W.focus && FLOOR_ORDER.indexOf(f) > FLOOR_ORDER.indexOf(W.focus);
      const lift = above ? 7 : 0;
      const fade = !W.focus || W.focus === f ? 1 : 0.12;
      u.lift += (lift - u.lift) * 0.12;
      u.fade += (fade - u.fade) * 0.15;
      grp.position.y = u.baseY + u.lift;
      grp.traverse((m) => {
        if (m.material && m.userData.fadeable) {
          m.material.opacity = u.fade * (m.userData.alpha ?? 1);
          m.material.transparent = true;
          m.visible = u.fade > 0.03;
        }
      });
      // 燭光閃爍
      const flick = 0.75 + 0.25 * Math.sin(time * 7.3 + u.baseY) * Math.sin(time * 3.1 + u.baseY * 2);
      u.candle.intensity = 12 * flick * u.fade;
    }
    // 新房間慢慢亮起
    const now = performance.now();
    for (const tl of W.tiles.values()) {
      if (!tl.born) continue;
      const a = Math.min(1, (now - tl.born) / 1400);
      tl.top.material.color.setScalar(0.15 + 0.85 * a);
      if (a >= 1) tl.born = 0;
    }
    if (W.pendingGrp) {
      const s = 0.55 + 0.45 * Math.abs(Math.sin(time * 3));
      W.pendingGrp.userData.top.material.emissive.setRGB(0.16 * s, 0.09 * s, 0.02 * s);
    }
    for (const gh of W.ghosts) gh.material.opacity = (0.25 + 0.2 * Math.sin(time * 2.4)) * (gh.userData.alpha ?? 1);
    // 閃電
    const lt = (now - W.lightningAt) / 1000;
    const flash = lt < 1.2 ? (lt < 0.08 || (lt > 0.25 && lt < 0.32) || (lt > 0.5 && lt < 0.56) ? 1 : 0) : 0;
    W.hemi.intensity = 1.4 + flash * 6;
    W.dust.rotation.y = time * 0.01;
    W.renderer.render(W.scene, W.cam);
  }

  // 房間板塊：地板（貼圖）+沒有門的邊做矮牆、有門的邊留缺口
  function makeTile(room, floor, rot, opts) {
    const T = THREE;
    const grp = new T.Group();
    const S = CELL * 0.96;
    const fadeable = (m, alpha) => {
      m.userData.fadeable = true;
      if (alpha != null) m.userData.alpha = alpha;
      return m;
    };
    const top = new T.MeshLambertMaterial({ map: roomTexture(room, floor), transparent: true });
    const side = new T.MeshLambertMaterial({ color: 0x1a1210, transparent: true });
    const slab = fadeable(new T.Mesh(new T.BoxGeometry(S, 0.14, S), [side, side, top, side, side, side]));
    slab.receiveShadow = true;
    // 地板貼圖不跟著轉（字才讀得懂），門的位置看牆
    grp.add(slab);
    grp.userData.top = { material: top };
    top.emissive = new T.Color(0, 0, 0);
    const doors = rotDoors(room.doors, rot);
    const wallMat = new T.MeshLambertMaterial({ color: 0x2a1d18, transparent: true });
    const H = 0.5;
    const TH = 0.1;
    const gap = 0.62;
    for (let d = 0; d < 4; d++) {
      const horiz = d === 0 || d === 2;
      const off = (S / 2 - TH / 2) * (d === 0 || d === 3 ? -1 : 1);
      const segs = doors[d] ? [[-(S / 2 + gap / 2) / 2 - 0.0, (S - gap) / 2], [(S / 2 + gap / 2) / 2, (S - gap) / 2]] : [[0, S]];
      for (const [c, len] of segs) {
        const w = fadeable(new T.Mesh(new T.BoxGeometry(horiz ? len : TH, H, horiz ? TH : len), wallMat));
        w.castShadow = true;
        w.position.set(horiz ? c : off, H / 2 + 0.07, horiz ? off : c);
        grp.add(w);
      }
      if (doors[d]) {
        // 門框上方的橫樑
        const beam = fadeable(new T.Mesh(new T.BoxGeometry(horiz ? gap + 0.1 : TH, 0.08, horiz ? TH : gap + 0.1), wallMat));
        beam.position.set(horiz ? 0 : off, H + 0.03, horiz ? off : 0);
        grp.add(beam);
      }
    }
    if (opts && opts.pending) top.emissive = new T.Color(0.15, 0.09, 0.02);
    return grp;
  }

  function cellPos(x, y) {
    return [x * CELL, y * CELL];
  }

  function syncScene(g, first) {
    if (!W || !g || !g.tiles) return;
    const T = THREE;
    // 房間
    const seen = new Set();
    for (const [k, tl] of Object.entries(g.tiles)) {
      seen.add(k);
      const cur = W.tiles.get(k);
      if (cur && cur.rot === tl.rot && cur.roomId === tl.roomId) continue;
      if (cur) W.floors[cur.floor].remove(cur.grp);
      const room = g.defs.rooms[tl.roomId];
      const grp = makeTile(room, tl.floor, tl.rot);
      const [px, pz] = cellPos(tl.x, tl.y);
      grp.position.set(px, 0, pz);
      grp.traverse((m) => (m.userData.key = k));
      W.floors[tl.floor].add(grp);
      const born = !first && W.lastTileN != null && tl.n > W.lastTileN ? performance.now() : 0;
      W.tiles.set(k, { grp, floor: tl.floor, rot: tl.rot, roomId: tl.roomId, top: grp.userData.top, born });
    }
    for (const [k, cur] of [...W.tiles]) {
      if (seen.has(k)) continue;
      W.floors[cur.floor].remove(cur.grp);
      W.tiles.delete(k);
    }
    W.lastTileN = Object.values(g.tiles).reduce((m, x) => Math.max(m, x.n), 0);

    // 正在放的房間
    if (W.pendingGrp) {
      W.pendingGrp.parent.remove(W.pendingGrp);
      W.pendingGrp = null;
    }
    const p = g.pending;
    if (p) {
      const grp = makeTile(g.defs.rooms[p.roomId], p.floor, p.rot, { pending: true });
      const [px, pz] = cellPos(p.x, p.y);
      grp.position.set(px, 0.25, pz);
      grp.traverse((m) => (m.userData.pending = true));
      W.floors[p.floor].add(grp);
      W.pendingGrp = grp;
      if (W.focus !== p.floor) setFocus(p.floor, g);
    }

    // 門外的「?」：只在展開的那層顯示（翻房間要先選樓層）
    for (const gh of W.ghosts) gh.parent && gh.parent.remove(gh);
    W.ghosts = [];
    if (W.focus && !p && (g.phase === "explore" || g.phase === "haunt")) {
      const done = new Set();
      const qTex = textCanvas(128, 128, (c) => {
        c.strokeStyle = "rgba(255,220,160,.9)";
        c.setLineDash([12, 10]);
        c.lineWidth = 6;
        c.strokeRect(8, 8, 112, 112);
        c.fillStyle = "rgba(255,220,160,.95)";
        c.font = "900 64px Outfit, sans-serif";
        c.textAlign = "center";
        c.textBaseline = "middle";
        c.fillText("?", 64, 68);
      });
      for (const [k, tl] of Object.entries(g.tiles)) {
        if (tl.floor !== W.focus) continue;
        const doors = rotDoors(g.defs.rooms[tl.roomId].doors, tl.rot);
        for (let d = 0; d < 4; d++) {
          if (!doors[d]) continue;
          const nx = tl.x + DIRS[d][0];
          const ny = tl.y + DIRS[d][1];
          const nk = keyOf(tl.floor, nx, ny);
          if (g.tiles[nk] || done.has(nk)) continue;
          done.add(nk);
          const m = new T.Mesh(new T.PlaneGeometry(CELL * 0.8, CELL * 0.8), new T.MeshBasicMaterial({ map: qTex, transparent: true, depthWrite: false, opacity: 0.4 }));
          m.rotation.x = -Math.PI / 2;
          const [px, pz] = cellPos(nx, ny);
          m.position.set(px, 0.05, pz);
          m.userData = { ghost: true, floor: tl.floor, x: nx, y: ny, fromKey: k };
          W.floors[tl.floor].add(m);
          W.ghosts.push(m);
        }
      }
    }

    // 棋子
    const byKey = {};
    for (const tk of g.tokens) (byKey[tk.key] = byKey[tk.key] || []).push(tk);
    const alive = new Set();
    for (const [k, list] of Object.entries(byKey)) {
      const { floor, x, y } = parseKey(k);
      list.forEach((tk, i) => {
        alive.add(tk.id);
        let grp = W.tokens.get(tk.id);
        const sig = `${tk.kind}:${tk.typeId}:${tk.count}:${tk.revealed}`;
        if (grp && grp.userData.sig !== sig) {
          grp.parent.remove(grp);
          grp = null;
        }
        if (!grp) {
          grp = makeToken(g, tk);
          grp.userData.sig = sig;
          W.tokens.set(tk.id, grp);
        }
        if (grp.parent !== W.floors[floor]) {
          if (grp.parent) grp.parent.remove(grp);
          W.floors[floor].add(grp);
        }
        // 同一格裡排成 3×3
        const n = list.length;
        const col = i % 3;
        const row = Math.floor(i / 3);
        const cols = Math.min(3, n);
        const rows = Math.ceil(n / 3);
        const [px, pz] = cellPos(x, y);
        grp.userData.home = [px + (col - (cols - 1) / 2) * 0.52, 0.08, pz + (row - (rows - 1) / 2) * 0.52 + 0.15];
        if (!W.drag || W.drag.id !== tk.id) grp.position.set(...grp.userData.home);
        const ring = grp.userData.ring;
        if (ring) ring.visible = tk.id === sel;
      });
    }
    for (const [id, grp] of [...W.tokens]) {
      if (alive.has(id)) continue;
      if (grp.parent) grp.parent.remove(grp);
      W.tokens.delete(id);
    }
    if (first) fitCamera(g);
  }

  function makeToken(g, tk) {
    const T = THREE;
    const grp = new T.Group();
    const lb = tokenLabel(g, tk);
    const fadeable = (m) => ((m.userData.fadeable = true), m);
    const mat = (c) => new T.MeshLambertMaterial({ color: c, transparent: true });
    if (tk.kind === "hero") {
      // Q 版棋子：圓柱身體+大頭+上面的角色圖示
      const body = fadeable(new T.Mesh(new T.CylinderGeometry(0.13, 0.19, 0.34, 16), mat(lb.color)));
      body.position.y = 0.17;
      body.castShadow = true;
      const head = fadeable(new T.Mesh(new T.SphereGeometry(0.15, 16, 12), mat(0xf1d2b0)));
      head.position.y = 0.46;
      head.castShadow = true;
      const icon = emojiSprite(lb.icon, 0.38);
      icon.position.y = 0.86;
      grp.add(body, head, icon);
    } else if (tk.kind === "monster") {
      const body = fadeable(new T.Mesh(new T.ConeGeometry(0.22, 0.55, 7), mat(0x5a0b12)));
      body.position.y = 0.28;
      body.castShadow = true;
      const eyes = new T.Mesh(new T.SphereGeometry(0.035, 8, 8), new T.MeshBasicMaterial({ color: 0xff3020 }));
      eyes.position.set(0.06, 0.36, 0.15);
      const eyes2 = eyes.clone();
      eyes2.position.x = -0.06;
      const icon = emojiSprite(lb.icon, 0.42);
      icon.position.y = 0.82;
      grp.add(body, eyes, eyes2, icon);
      if (tk.count > 1) {
        const b = badgeSprite("×" + tk.count);
        b.position.set(0.25, 0.6, 0);
        grp.add(b);
      }
    } else {
      const disk = fadeable(new T.Mesh(new T.CylinderGeometry(0.2, 0.2, 0.05, 20), mat(0x3a3330)));
      disk.position.y = 0.03;
      const icon = emojiSprite(lb.icon, 0.36);
      icon.position.y = 0.3;
      grp.add(disk, icon);
      if (tk.count > 1) {
        const b = badgeSprite("×" + tk.count);
        b.position.set(0.22, 0.45, 0);
        grp.add(b);
      }
    }
    const ring = new T.Mesh(new T.RingGeometry(0.24, 0.3, 28), new T.MeshBasicMaterial({ color: 0xffd36b, side: T.DoubleSide }));
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.02;
    ring.visible = false;
    grp.add(ring);
    grp.userData.ring = ring;
    grp.traverse((m) => (m.userData.tokenId = tk.id));
    return grp;
  }

  // 鏡頭：整棟（四層都看得到）或單一層（那層正上方斜看）
  function bounds(g, floor) {
    let x0 = 0, x1 = 0, y0 = 0, y1 = 0;
    for (const tl of Object.values(g.tiles)) {
      if (floor && tl.floor !== floor) continue;
      x0 = Math.min(x0, tl.x);
      x1 = Math.max(x1, tl.x);
      y0 = Math.min(y0, tl.y);
      y1 = Math.max(y1, tl.y);
    }
    return { cx: ((x0 + x1) / 2) * CELL, cz: ((y0 + y1) / 2) * CELL, span: (Math.max(x1 - x0, y1 - y0) + 3) * CELL };
  }
  function fitCamera(g) {
    if (!W) return;
    if (W.focus) {
      const b = bounds(g, W.focus);
      W.want = { dist: Math.max(9, b.span * 1.25), tx: b.cx, ty: FLOOR_ORDER.indexOf(W.focus) * FLOOR_GAP, tz: b.cz };
    } else {
      const b = bounds(g, null);
      W.want = { dist: Math.max(18, b.span * 1.2 + 10), tx: b.cx, ty: FLOOR_GAP * 1.7, tz: b.cz };
    }
  }
  function setFocus(floor, g) {
    if (!W) return;
    W.focus = floor || null;
    W.userZoom = 1;
    W.orbit.el = floor ? 1.02 : 0.45;
    fitCamera(g);
    syncScene(g, false);
    renderFloors(g);
    renderHint(g);
  }

  // ---------- 觸控：點、拖棋子、長按、轉鏡頭、雙指縮放 ----------
  function pick(ev) {
    const r = W.renderer.domElement.getBoundingClientRect();
    const v = new THREE.Vector2(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
    W.ray.setFromCamera(v, W.cam);
    const objs = [];
    for (const f of FLOOR_ORDER) {
      const grp = W.floors[f];
      if (grp.userData.fade < 0.5) continue;
      grp.traverse((m) => m.isMesh && objs.push(m));
    }
    const hits = W.ray.intersectObjects(objs, false);
    let tok = null, tile = null, ghost = null, pend = false;
    for (const h of hits) {
      const u = h.object.userData;
      if (!tok && u.tokenId) tok = u.tokenId;
      if (!ghost && u.ghost) ghost = u;
      if (!tile && u.key) tile = u.key;
      if (u.pending) pend = true;
      if (tok || ghost || tile) break;
    }
    return { tok, tile, ghost, pend };
  }
  // 拖曳時：游標投到那一層的平面上，換算成格子
  function floorPoint(ev, floor) {
    const r = W.renderer.domElement.getBoundingClientRect();
    const v = new THREE.Vector2(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
    W.ray.setFromCamera(v, W.cam);
    const y = W.floors[floor].position.y + 0.1;
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -y);
    const p = new THREE.Vector3();
    if (!W.ray.ray.intersectPlane(plane, p)) return null;
    return { x: p.x, z: p.z, gx: Math.round(p.x / CELL), gy: Math.round(p.z / CELL) };
  }

  function bindPointer(cv) {
    const ptrs = new Map();
    let down = null;
    let pinch0 = null;
    let lpTimer = null;
    cv.addEventListener("contextmenu", (e) => e.preventDefault());
    cv.addEventListener("pointerdown", (e) => {
      if (!W) return;
      cv.setPointerCapture(e.pointerId);
      ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (ptrs.size === 2) {
        const [a, b] = [...ptrs.values()];
        pinch0 = { d: Math.hypot(a.x - b.x, a.y - b.y), z: W.userZoom };
        down = null;
        clearTimeout(lpTimer);
        return;
      }
      const hit = pick(e);
      down = { x: e.clientX, y: e.clientY, at: performance.now(), hit, moved: false, az: W.orbit.az, el: W.orbit.el };
      clearTimeout(lpTimer);
      if (hit.tile && !hit.tok && gRef && gRef.tiles[hit.tile]) {
        lpTimer = setTimeout(() => {
          if (!down || down.moved) return;
          const r = W.host.getBoundingClientRect();
          menu = { key: hit.tile, x: Math.min(e.clientX - r.left, r.width - 280), y: Math.min(e.clientY - r.top, r.height - 300) };
          down = null;
          renderMenu(gRef);
          if (navigator.vibrate) navigator.vibrate(30);
        }, 550);
      }
    });
    cv.addEventListener("pointermove", (e) => {
      if (!W || !ptrs.has(e.pointerId)) return;
      ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pinch0 && ptrs.size === 2) {
        const [a, b] = [...ptrs.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        W.userZoom = Math.max(0.35, Math.min(2.2, (pinch0.z * pinch0.d) / Math.max(20, d)));
        return;
      }
      if (!down) return;
      const dx = e.clientX - down.x;
      const dy = e.clientY - down.y;
      if (!down.moved && Math.hypot(dx, dy) > 8) {
        down.moved = true;
        clearTimeout(lpTimer);
        if (down.hit.tok && gRef) {
          const tk = gRef.tokens.find((x) => x.id === down.hit.tok);
          if (tk) W.drag = { id: tk.id, floor: parseKey(tk.key).floor, from: tk.key, over: null };
        }
      }
      if (!down.moved) return;
      if (W.drag) {
        const fp = floorPoint(e, W.drag.floor);
        const grp = W.tokens.get(W.drag.id);
        if (fp && grp) {
          grp.position.set(fp.x, 0.5, fp.z);
          const k = keyOf(W.drag.floor, fp.gx, fp.gy);
          W.drag.over = gRef.tiles[k] ? k : null;
          showDist(e, gRef, W.drag);
        }
        return;
      }
      // 轉鏡頭
      W.orbit.az = down.az - dx * 0.006;
      W.orbit.el = Math.max(0.2, Math.min(1.45, down.el + dy * 0.005));
    });
    const up = (e) => {
      if (!W) return;
      ptrs.delete(e.pointerId);
      clearTimeout(lpTimer);
      if (pinch0) {
        if (ptrs.size < 2) pinch0 = null;
        down = null;
        return;
      }
      const d = down;
      down = null;
      hideDist();
      if (W.drag) {
        const dr = W.drag;
        W.drag = null;
        const grp = W.tokens.get(dr.id);
        if (dr.over && dr.over !== dr.from) {
          ctxRef.cmd("game", { type: "move", data: { tokenId: dr.id, key: dr.over } });
        } else if (grp) grp.position.set(...grp.userData.home);
        return;
      }
      if (!d || d.moved || e.type === "pointercancel") return;
      onTap(d.hit);
    };
    cv.addEventListener("pointerup", up);
    cv.addEventListener("pointercancel", up);
    cv.addEventListener("wheel", (e) => {
      if (!W) return;
      e.preventDefault();
      W.userZoom = Math.max(0.35, Math.min(2.2, W.userZoom * (e.deltaY > 0 ? 1.1 : 0.9)));
    }, { passive: false });
  }

  function onTap(hit) {
    const g = gRef;
    if (!g) return;
    if (menu) {
      menu = null;
      renderMenu(g);
    }
    if (g.pending) {
      if (hit.pend) ctxRef.cmd("game", { type: "rotate" });
      return;
    }
    const pc = placingNow(g);
    if (pc && hit.tile) {
      if (pc.kind === "monster") ctxRef.cmd("game", { type: "monster", data: { typeId: pc.typeId, key: hit.tile, count: pc.count } });
      placing = null;
      renderHint(g);
      return;
    }
    if (hit.tok) {
      sel = sel === hit.tok ? null : hit.tok;
      syncScene(g, false);
      renderTokBar(g);
      renderHint(g);
      return;
    }
    if (hit.ghost) {
      ctxRef.cmd("game", { type: "explore", data: { floor: hit.ghost.floor, x: hit.ghost.x, y: hit.ghost.y, fromKey: hit.ghost.fromKey } });
      return;
    }
    if (hit.tile) {
      if (sel) {
        ctxRef.cmd("game", { type: "move", data: { tokenId: sel, key: hit.tile } });
        sel = null;
        renderTokBar(g);
        return;
      }
      if (!W.focus) setFocus(parseKey(hit.tile).floor, g);
      return;
    }
    if (sel) {
      sel = null;
      syncScene(g, false);
      renderTokBar(g);
      renderHint(g);
    }
  }

  // 拖曳中的格數提示：已走+這次 / 速度（超過變紅，但不擋）
  function showDist(e, g, dr) {
    const el = document.getElementById("hhDist");
    if (!el) return;
    const tk = g.tokens.find((x) => x.id === dr.id);
    if (!tk || !dr.over || tk.speed == null) {
      el.classList.add("hidden");
      return;
    }
    const add = distance(g, dr.from, dr.over);
    const total = tk.moved + add;
    const r = W.host.getBoundingClientRect();
    el.classList.remove("hidden");
    el.classList.toggle("over", total > tk.speed);
    el.style.left = e.clientX - r.left + 18 + "px";
    el.style.top = e.clientY - r.top - 40 + "px";
    el.innerHTML = `${esc(roomOf(g, dr.over).name)}<br><b class="num">${total} / ${tk.speed}</b>`;
  }
  function hideDist() {
    const el = document.getElementById("hhDist");
    if (el) el.classList.add("hidden");
  }
  // 跟伺服器同一套：沿著兩邊都有門的路算最短距離
  function distance(g, from, to) {
    if (from === to) return 0;
    const a = parseKey(from);
    const b = parseKey(to);
    if (a.floor !== b.floor) return 1;
    const doorsAt = (k) => {
      const tl = g.tiles[k];
      return tl ? rotDoors(g.defs.rooms[tl.roomId].doors, tl.rot) : [0, 0, 0, 0];
    };
    const seen = new Set([from]);
    let fr = [from];
    for (let d = 1; d < 60 && fr.length; d++) {
      const nx = [];
      for (const k of fr) {
        const p = parseKey(k);
        const ds = doorsAt(k);
        for (let i = 0; i < 4; i++) {
          if (!ds[i]) continue;
          const nk = keyOf(p.floor, p.x + DIRS[i][0], p.y + DIRS[i][1]);
          if (seen.has(nk) || !g.tiles[nk] || !doorsAt(nk)[(i + 2) % 4]) continue;
          if (nk === to) return d;
          seen.add(nk);
          nx.push(nk);
        }
      }
      fr = nx;
    }
    return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
  }

  // ---------- 按鈕 ----------
  document.addEventListener("click", (e) => {
    const el = e.target.closest("[data-hh]");
    if (!el || el.disabled || !ctxRef || !gRef) return;
    if (PG.sfx) PG.sfx.unlock();
    const g = gRef;
    const a = el.dataset.hh;
    const cmd = (type, data) => ctxRef.cmd("game", { type, data: data || {} });
    switch (a) {
      case "begin":
        ctxRef.speech.unlock();
        return cmd("begin");
      case "floor":
        return setFocus(el.dataset.floor || null, g);
      case "board":
        boardOpen = !boardOpen;
        document.getElementById("hhStage").classList.toggle("board-closed", !boardOpen);
        el.textContent = boardOpen ? "▶" : "◀";
        return;
      case "rotate":
      case "placeTile":
      case "cancelTile":
      case "nextTurn":
      case "closeCard":
      case "dismissHaunt":
      case "closeSuggest":
        if (a === "closeSuggest") pickHaunt = pickTraitor = null;
        return cmd(a);
      case "undo":
        return cmd("undo");
      case "draw":
        ctxRef.speech.unlock();
        return cmd("draw", { type: el.dataset.type });
      case "replay": {
        const c = g.card && g.defs.cards[g.card.id];
        if (c) say(ctxRef, t("hh.sayCard", { name: c.name, text: speakText(c) }), "story", c.audio);
        return;
      }
      case "cardTap":
        return cardTap();
      case "unsel":
        sel = null;
        syncScene(g, false);
        renderTokBar(g);
        return renderHint(g);
      case "cnt": {
        const tk = g.tokens.find((x) => x.id === sel);
        if (tk) cmd("tokenCount", { tokenId: tk.id, count: tk.count + Number(el.dataset.d) });
        return;
      }
      case "removeTok": {
        const id = el.dataset.id || sel;
        if (id === sel) sel = null;
        return cmd("removeToken", { tokenId: id });
      }
      case "menuClose":
        menu = null;
        return renderMenu(g);
      case "addMarker": {
        const k = menu && menu.key;
        menu = null;
        renderMenu(g);
        if (k) cmd("marker", { key: k, typeId: el.dataset.type });
        return;
      }
      case "hauntTotal":
        return cmd("hauntRoll", { total: Number(el.dataset.n) });
      case "hauntRoll":
        return cmd("hauntRoll", {});
      case "suggest":
        pickHaunt = pickTraitor = null;
        return cmd("suggest", {});
      case "pickHaunt":
        pickHaunt = Number(el.dataset.no);
        pickTraitor = null;
        return renderOverlay(g, ctxRef);
      case "pickTraitor":
        pickTraitor = el.dataset.pid;
        return renderOverlay(g, ctxRef);
      case "startHaunt":
        ctxRef.speech.unlock();
        cmd("startHaunt", { no: Number(el.dataset.no), traitor: el.dataset.traitor || null });
        pickHaunt = pickTraitor = null;
        return;
      case "setup":
        return cmd("setupCheck", { i: Number(el.dataset.i), done: !g.haunt.setupDone[Number(el.dataset.i)] });
      case "placeMonster": {
        if (ctxRef.isBoard) {
          // 資訊板：請地圖那台點房間
          cmd("placing", { typeId: el.dataset.type, count: Number(el.dataset.count) || 1 });
          return ctxRef.toast(t("hh.placeOnMap"));
        }
        const m = g.defs.monsters[el.dataset.type];
        placing = { kind: "monster", typeId: el.dataset.type, count: Number(el.dataset.count) || 1, name: m ? m.name : "" };
        sel = null;
        if (!W || !W.focus) setFocus("ground", g);
        return renderHint(g);
      }
      case "cancelPlacing":
        placing = null;
        if (g.placing) cmd("placing", {});
        return renderHint(g);
      case "boardQr":
        qrOpen = !qrOpen;
        return renderOverlay(g, ctxRef);
      case "hideReveal":
        return cmd("hideReveal", { id: el.dataset.id });
      case "finishOpen":
        finishOpen = true;
        winnerPick = null;
        return renderOverlay(g, ctxRef);
      case "finishClose":
        finishOpen = false;
        return renderOverlay(g, ctxRef);
      case "pickWinner":
        winnerPick = el.dataset.id;
        return renderOverlay(g, ctxRef);
      case "finish":
        finishOpen = false;
        return cmd("finish", { winner: winnerPick });
      default:
        return;
    }
  });

  function speak() {}
  function nextLabel() {
    return null;
  }

  // _proj：自動測試用（把 3D 位置換成畫面座標，模擬點擊、拖曳）
  function _proj(kind, id) {
    if (!W) return null;
    let obj = null;
    if (kind === "ghost") obj = W.ghosts[id || 0];
    else if (kind === "token") obj = W.tokens.get(id);
    else if (kind === "tile") obj = W.tiles.get(id) && W.tiles.get(id).grp;
    if (!obj) return null;
    const v = new THREE.Vector3();
    obj.getWorldPosition(v);
    v.project(W.cam);
    const r = W.renderer.domElement.getBoundingClientRect();
    return { x: r.left + ((v.x + 1) / 2) * r.width, y: r.top + ((1 - v.y) / 2) * r.height };
  }

  // ================= 資訊板（第二台 iPad）=================
  const board = {
    key(g) {
      return g.phase === "pick" || g.phase === "final" ? g.phase : "board";
    },
    html(g, ctx) {
      if (g.phase === "pick" || g.phase === "final") return html(g, ctx);
      return `<section class="stage hh-stage hh-boardpage" id="hhStage">
        <div class="hh-bp-col">
          <div class="hh-turn" id="hhTurn"></div>
          <div class="hh-decks" id="hhDecks"></div>
          <div class="hh-haunt" id="hhHaunt"></div>
        </div>
        <div class="hh-bp-players hh-players" id="hhPlayers"></div>
        <div class="hh-bp-col hh-log" id="hhLog"></div>
        <div class="hh-dice hidden" id="hhDice"></div>
        <div class="hh-flash" id="hhFlash"></div>
        <div class="hh-overlay hidden" id="hhOverlay"></div>
      </section>`;
    },
    enter(g, ctx) {
      ctxRef = ctx;
      gRef = g;
    },
    update(g, ctx) {
      ctxRef = ctx;
      gRef = g;
      if (g.phase === "pick") return updatePick(g, ctx);
      if (g.phase === "final") return;
      renderBoard(g, ctx);
      renderOverlay(g, ctx);
      effects(g, ctx);
    },
  };

  PG.games["hillhouse:screen"] = { key, html, enter, update, speak, nextLabel, board, _proj };
})();
