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
  const SYMBOL_ICON = { event: "🌀", omen: "💀", item: "🗝️", any: "❔" };
  const promptHas = (pr, ty) => !!pr && (pr.type === ty || pr.type === "any");
  const fitsFloor = (room, f) => room.floors.includes(f) || (f === "roof" && room.floors.includes("upper")); // 屋頂也能放樓上的房間
  const STAT_ICON = { spd: "🏃", mgt: "💪", san: "🧠", kno: "📖" };
  const STATS = ["spd", "mgt", "san", "kno"];
  const DIRS = [[0, -1], [1, 0], [0, 1], [-1, 0]];

  let ctxRef = null;
  let gRef = null;
  let boardOpen = true;
  let sel = null; // 選取的棋子 id
  let placing = null; // { kind: "monster", typeId, count } 或 { kind: "marker", typeId }：下一次點房間就放
  let menu = null; // 長按選單 { key }
  let pickTrs = null; // 揭露真相畫面：使用者改選的奸徒（陣列；null＝照建議）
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
    const who = e.who && e.vars.pid !== e.who ? pl(g, e.who) : null; // 「大雄：大雄 的力量…」只寫一次名字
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
      } else if (name === "tick") {
        tone(1400, 0, 0.04, "square", 0.03);
      } else if (name === "turn") {
        tone(98, 0, 0.6, "sine", 0.3, 60);
      } else if (name.startsWith("room:")) {
        roomSound(name.slice(5), tone, now);
      }
    } catch (e) {}
  }

  // 房間環境音（合成，2～3 秒）：放下有 sound 的房間時播一次
  function noise(at, d, vol, freq, q) {
    const now = ac.currentTime;
    const len = Math.floor(ac.sampleRate * d);
    const buf = ac.createBuffer(1, len, ac.sampleRate);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < len; i++) ch[i] = Math.random() * 2 - 1;
    const src = ac.createBufferSource();
    src.buffer = buf;
    const f = ac.createBiquadFilter();
    f.type = "bandpass";
    f.frequency.value = freq;
    f.Q.value = q || 1;
    const gn = ac.createGain();
    gn.gain.setValueAtTime(0.0001, now + at);
    gn.gain.exponentialRampToValueAtTime(vol, now + at + d * 0.3);
    gn.gain.exponentialRampToValueAtTime(0.0001, now + at + d);
    src.connect(f).connect(gn).connect(ac.destination);
    src.start(now + at);
    src.stop(now + at + d + 0.05);
  }
  function roomSound(kind, tone) {
    const rnd = Math.random;
    if (kind === "drip") [0, 0.7, 1.5, 1.9].forEach((at) => tone(1400 + rnd() * 600, at, 0.18, "sine", 0.12, 500));
    else if (kind === "organ") [131, 156, 196, 262].forEach((f) => (tone(f, 0, 2.6, "sawtooth", 0.035), tone(f * 2, 0, 2.6, "sine", 0.03)));
    else if (kind === "fire") for (let i = 0; i < 14; i++) noise(i * 0.16 + rnd() * 0.1, 0.12, 0.08, 1500 + rnd() * 2500, 2);
    else if (kind === "wind") (noise(0, 3, 0.12, 400, 0.8), noise(0.6, 2.4, 0.08, 900, 3));
    else if (kind === "crow") [0, 0.45].forEach((at) => (tone(620, at, 0.3, "sawtooth", 0.08, 380), noise(at, 0.3, 0.05, 1200, 4)));
    else if (kind === "creak") (tone(210, 0, 1.2, "sawtooth", 0.05, 140), tone(260, 0.8, 0.9, "sawtooth", 0.04, 190));
    else if (kind === "chain") for (let i = 0; i < 8; i++) tone(2200 + rnd() * 1800, i * 0.09 + rnd() * 0.05, 0.12, "square", 0.025);
    else if (kind === "bell") [0, 1.4].forEach((at) => (tone(392, at, 2.2, "sine", 0.12), tone(784 * 1.01, at, 1.6, "sine", 0.04)));
    else if (kind === "musicbox") [1047, 988, 880, 784, 880, 659].forEach((f, i) => tone(f, i * 0.32, 0.5, "triangle", 0.06));
    else if (kind === "elevator") (tone(60, 0, 2.2, "sawtooth", 0.06, 50), tone(1200, 2.1, 0.4, "sine", 0.08));
    else if (kind === "waltz") [[196, 0], [294, 0.4], [294, 0.8], [220, 1.2], [330, 1.6], [330, 2.0]].forEach(([f, at]) => tone(f, at, 0.35, "triangle", 0.06));
    else if (kind === "heart") [0, 0.25, 1, 1.25, 2, 2.25].forEach((at) => tone(55, at, 0.2, "sine", 0.35, 40));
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
    if (g.phase === "pick") return pickHtml(g, ctx);
    if (g.phase === "final") return finalHtml(g, ctx);
    return `<section class="stage hh-stage hh-map3 ${boardOpen ? "" : "board-closed"}" id="hhStage">
      <div class="hh-map" id="hhMap">
        <div class="hh-load" id="hhLoad">⏳ ${t("hh.loading3d")}</div>
        <div class="hh-floors" id="hhFloors"></div>
        <div class="hh-round" id="hhRound"></div>
        <div class="hh-tools hh-tools-map" id="hhTools"></div>
        <div class="hh-hmenu hidden" id="hhHMenu"></div>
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
      <aside class="hh-board hh-side3" id="hhBoard">
        <div class="hh-q" id="hhPlayers"></div>
        <div class="hh-haunt" id="hhHaunt"></div>
        <div class="hh-log3" id="hhLog"></div>
        <div class="hh-drawer" id="hhDecks"></div>
      </aside>
      <div class="hh-seat-wrap hidden" id="hhSeat"></div>
      <div class="hh-dicem-wrap hidden" id="hhDiceM" data-hh="diceClose"></div>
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
    renderRound(g);
    renderTools(g);
    renderHostMenu(g, ctx);
    renderSeat(g);
    renderDiceM(g);
    renderModal3(g, ctx);
    renderOverlay(g, ctx);
    effects(g, ctx);
  }

  // ---------- 選角色（設計稿 01）----------
  // 一張角色卡（正反兩面）一格；手機按「確認」才算，先確認的人拿到整張卡
  const faceLetter = (i) => String.fromCharCode(65 + i); // A、B
  function cardSlots(g) {
    const cards = [];
    const at = {};
    for (const [id, c] of Object.entries(g.defs.chars)) {
      const k = c.card || id;
      if (!at[k]) cards.push((at[k] = { card: k, ids: [] }));
      at[k].ids.push(id);
    }
    return cards;
  }
  function pickHtml(g, ctx) {
    return `<section class="stage hh-stage hh-pick2" id="hhStage">
      <header class="hh-pk2-h"><h1>${t("hh.pickTitle")}</h1><span class="hh-pk2-room" id="hhRoomTag"></span>
        <span class="hh-pk2-tip">${t("hh.pick2Tip")}</span><div class="hh-tools" id="hhTools"></div></header>
      <div class="hh-pk2-grid" id="hhChars"></div>
      <footer class="hh-pk2-f"><span class="hh-pk2-n" id="hhPickCount"></span>
        <button class="hh-btn3 dark" data-hh="seatOpen">${MS("chair")}<span>${t("hh.seats")}</span></button>
        <button class="hh-btn3 gold" data-hh="begin" id="hhBegin">${t("hh.beginGo")} ${MS("play_arrow")}</button></footer>
      <div class="hh-hmenu hidden" id="hhHMenu"></div>
      <div class="hh-seat-wrap hidden" id="hhSeat"></div>
      <div class="hh-overlay hidden" id="hhOverlay"></div>
    </section>`;
  }
  function roomTag(g, ctx) {
    const el = document.getElementById("hhRoomTag");
    if (!el) return;
    const room = ctx.state && ctx.state.room;
    const online = g.players.filter((p) => !p.left && p.status !== "offline").length;
    el.textContent = t("hh.roomTag", { code: room ? room.code : "----", n: online });
  }
  function updatePick(g, ctx) {
    const box = document.getElementById("hhChars");
    if (!box) return;
    roomTag(g, ctx);
    renderTools(g);
    const owner = {};
    for (const p of g.players) if (p.charId) owner[g.defs.chars[p.charId].card || p.charId] = p;
    const html = cardSlots(g)
      .map(({ card, ids }) => {
        const p = owner[card];
        const id = p ? p.charId : pickFlip[card] && ids.includes(pickFlip[card]) ? pickFlip[card] : ids[0];
        const c = g.defs.chars[id];
        const pc = p ? charOf(g, p) : null;
        return `<article class="hh-pk2 ${p ? "taken" : "free"}" style="--c:${c.color}">
          ${c.img ? `<img class="pt" src="${esc(c.img)}" alt="">` : `<span class="ic">${esc(c.icon)}</span>`}<span class="shade"></span>
          <div class="tagl">${p ? `<span class="who" style="--pc:${pc ? pc.color : c.color}"><i></i>${esc(pName(p))}</span>` : `<span class="nobody">${t("hh.nobody")}</span>`}</div>
          <div class="tagr"><span class="face">${t("hh.faceN", { f: faceLetter(ids.indexOf(id)) })}</span>
            ${!p && ids.length > 1 ? `<button class="flip" data-hh="pickFlip" data-card="${esc(card)}" data-id="${esc(ids[(ids.indexOf(id) + 1) % ids.length])}">${MS("sync")} ${t("hh.ph.flip")}</button>` : ""}</div>
          <div class="info"><b class="nm">${esc(c.name)}</b><i class="ds">${esc(c.desc)}${c.age ? " · " + t("hh.age", { n: c.age }) : ""}</i>
            <div class="st">${STATS.map((s) => `<span><i>${tp("hh.stat.", s)}</i><b>${c.stats[s][c.start[s]]}</b></span>`).join("")}</div></div>
        </article>`;
      })
      .join("");
    if (box.dataset.h !== html) {
      box.dataset.h = html;
      box.innerHTML = html;
    }
    const n = g.players.filter((p) => p.charId).length;
    const total = g.players.filter((p) => !p.left).length;
    const c = document.getElementById("hhPickCount");
    if (c) c.textContent = t("hh.pickCount", { n, total });
    const b = document.getElementById("hhBegin");
    if (b) b.disabled = !n || n < total;
    if (ctx.firstTime("hh:pick:" + n) && n) sfx("card");
    renderSeat(g);
    renderHostMenu(g, ctx);
    renderModal3(g, ctx);
  }

  // ---------- 排座位（彈窗）：圓圈上拖頭像交換位置；順時針＝往左；選角色時可以隨機先手 ----------
  let seatOpen = false;
  let seatDraft = null; // 還沒按「完成」的座位順序（pid 陣列）
  let seatSpin = null; // 隨機先手轉圈 { n, at, idx, done }
  let seatDrag = null;
  const pickFlip = {};
  const seatIds = (g) => (seatDraft || g.players.map((p) => p.id)).filter((id) => pl(g, id));
  function seatAvatar(g, p) {
    const c = charOf(g, p);
    return c && c.img ? `<img src="${esc(c.img)}" alt="">` : `<span class="emo">${esc(p.avatar)}</span>`;
  }
  function renderSeat(g) {
    const el = document.getElementById("hhSeat");
    if (!el) return;
    el.classList.toggle("hidden", !seatOpen);
    if (!seatOpen) {
      el.innerHTML = "";
      return;
    }
    if (seatDraft) seatDraft = seatDraft.filter((id) => pl(g, id)).concat(g.players.map((p) => p.id).filter((id) => !seatDraft.includes(id)));
    const ids = seatIds(g);
    const n = ids.length;
    const pick = g.phase === "pick";
    // 隨機先手：伺服器抽好了，畫面先轉幾圈再停在那個人（重整後不重播）
    if (firstNSeen === null) firstNSeen = g.firstN;
    if (pick && g.firstN !== firstNSeen) {
      firstNSeen = g.firstN;
      startSpin(g, ids);
    }
    const spinning = !!seatSpin && !seatSpin.done;
    const first = spinning ? null : g.first;
    const R = 150;
    const nodes = ids
      .map((id, i) => {
        const p = pl(g, id);
        const c = charOf(g, p);
        const a = (i / n) * Math.PI * 2 - Math.PI / 2;
        const x = Math.round(Math.cos(a) * R);
        const y = Math.round(Math.sin(a) * R);
        const lit = spinning && seatSpin.idx === i;
        return `<div class="hh-seat ${id === first ? "first" : ""} ${lit ? "lit" : ""}" data-seat="${i}" style="--x:${x}px;--y:${y}px;--c:${c ? c.color : "#7D7570"}">
          <span class="no">${i + 1}</span><span class="pic">${seatAvatar(g, p)}</span><b>${esc(pName(p))}</b>${id === first ? `<em>★ ${t("hh.firstTag")}</em>` : ""}</div>`;
      })
      .join("");
    const line = ids.map((id, i) => `${i + 1} ${esc(pName(pl(g, id)))}${id === first ? " ★" : ""}`).join(" → ");
    el.innerHTML = `<div class="hh-seat-m event-card pop">
      <header><span class="ic">${MS("chair")}</span><div><h2>${t("hh.seats")}</h2><p>${t("hh.seatTip")}</p></div><button class="x" data-hh="seatClose">${MS("close")}</button></header>
      <div class="ring" id="hhRing"><div class="mid">${MS("rotate_right")}<b>${t("hh.clockwise")}</b><small>${t("hh.turnDir")}</small></div>${nodes}</div>
      <div class="ord"><span>${t("hh.turnOrder")}</span><b>${line}</b></div>
      <footer><button class="hh-btn3 line" data-hh="seatReset">${t("hh.seatReset")}</button>
        ${pick ? `<button class="hh-btn3 line" data-hh="randomFirst" ${spinning ? "disabled" : ""}>🎲 ${t("hh.randomFirst")}</button>` : ""}
        <button class="hh-btn3 crimson" data-hh="seatDone">${t("hh.done")}</button></footer></div>`;
  }
  let firstNSeen = null;
  function startSpin(g, ids) {
    const target = ids.indexOf(g.first);
    if (target < 0) return;
    const n = ids.length;
    const steps = n * 2 + target + 1;
    const me = (seatSpin = { idx: 0, done: false });
    let k = 0;
    const tick = () => {
      if (seatSpin !== me) return;
      seatSpin.idx = k % n;
      sfx("tick");
      if (gRef) renderSeat(gRef);
      k++;
      if (k < steps) setTimeout(tick, 60 + Math.pow(k / steps, 3) * 380);
      else {
        seatSpin.done = true;
        sfx("card");
        if (gRef) renderSeat(gRef);
      }
    };
    tick();
  }
  // 拖頭像交換座位
  document.addEventListener("pointerdown", (e) => {
    const s = e.target.closest(".hh-seat");
    if (!s || !gRef) return;
    seatDrag = { from: Number(s.dataset.seat), el: s, x: e.clientX, y: e.clientY, id: e.pointerId };
    s.classList.add("drag");
    try {
      s.setPointerCapture(e.pointerId);
    } catch (x) {}
  });
  document.addEventListener("pointermove", (e) => {
    if (!seatDrag || e.pointerId !== seatDrag.id) return;
    seatDrag.el.style.translate = `${e.clientX - seatDrag.x}px ${e.clientY - seatDrag.y}px`;
  });
  const seatDrop = (e) => {
    if (!seatDrag || e.pointerId !== seatDrag.id) return;
    const d = seatDrag;
    seatDrag = null;
    d.el.style.translate = "";
    d.el.classList.remove("drag");
    const hit = [...document.querySelectorAll(".hh-seat")].find((x) => {
      if (x === d.el) return false;
      const r = x.getBoundingClientRect();
      return e.clientX >= r.left - 10 && e.clientX <= r.right + 10 && e.clientY >= r.top - 10 && e.clientY <= r.bottom + 10;
    });
    if (!hit || !gRef) return;
    const ids = seatIds(gRef).slice();
    const to = Number(hit.dataset.seat);
    [ids[d.from], ids[to]] = [ids[to], ids[d.from]];
    seatDraft = ids;
    sfx("tick");
    renderSeat(gRef);
  };
  document.addEventListener("pointerup", seatDrop);
  document.addEventListener("pointercancel", seatDrop);

  // ---------- 右上角工具：🔊 🎵 ⋯（平台頂端列收起來，按鈕都搬進 ⋯）----------
  let hmenuOpen = false;
  let modal3 = null; // "rules" | "log" | "room"
  const platBtn = (id) => document.getElementById(id);
  function renderTools(g) {
    const el = document.getElementById("hhTools");
    if (!el) return;
    const v = platBtn("voiceBtn");
    const m = platBtn("sfxBtn");
    el.innerHTML = `${ctxRef && ctxRef.isBoard ? "" : `<button class="${v && v.classList.contains("off") ? "off" : ""}" data-hh="plat" data-id="voiceBtn" title="${t("hh.menu.voice")}">${v ? esc(v.textContent) : "🔊"}</button>`}
      <button class="${m && m.classList.contains("off") ? "off" : ""}" data-hh="plat" data-id="sfxBtn" title="${t("hh.menu.sfx")}">${m ? esc(m.textContent) : "🎵"}</button>
      <button class="${hmenuOpen ? "on" : ""}" data-hh="hmenu">⋯</button>`;
  }
  function renderHostMenu(g, ctx) {
    const el = document.getElementById("hhHMenu");
    if (!el) return;
    el.classList.toggle("hidden", !hmenuOpen);
    if (!hmenuOpen) return;
    const room = ctx.state && ctx.state.room;
    const it = (a, ic, label, extra) => `<button class="it" data-hh="${a}" ${extra || ""}><span class="ic">${ic}</span>${label}</button>`;
    const map = g.phase !== "pick" && !ctx.isBoard;
    if (ctx.isBoard) {
      el.innerHTML = `${it("m3", MS("menu_book"), t("hh.menu.rules"), 'data-m="rules"')}${it("logOpen", MS("history"), t("hh.log"))}
        ${it("plat", MS("fullscreen"), t("hh.menu.full"), 'data-id="fsBtn"')}${it("plat", MS("language"), esc((platBtn("langBtn") || {}).textContent || "English"), 'data-id="langBtn"')}`;
      return;
    }
    el.innerHTML = `<div class="code"><span>${t("hh.menu.room")} <b>${esc(room ? room.code : "----")}</b></span><button data-hh="m3" data-m="room">${MS("qr_code_2")} QR Code</button></div>
      ${it("seatOpen", MS("chair"), t("hh.seats"))}
      ${map ? it("boardQr", MS("tablet"), t("hh.menu.second") + (g.boardOn ? ` <i class="ok">✓</i>` : "")) : ""}
      ${it("m3", MS("menu_book"), t("hh.menu.rules"), 'data-m="rules"')}
      ${map ? it("m3", MS("history"), t("hh.log"), 'data-m="log"') : ""}
      ${it("plat", MS("fullscreen"), t("hh.menu.full"), 'data-id="fsBtn"')}
      ${it("plat", MS("language"), esc((platBtn("langBtn") || {}).textContent || "English"), 'data-id="langBtn"')}
      <div class="row2"><button data-action="${g.paused ? "resume" : "pause"}" data-hh="hmenu">${g.paused ? t("hh.menu.resume") : t("hh.menu.pause")}</button>
        <button class="end" data-action="end" data-hh="hmenu">${t("hh.menu.end")}</button></div>`;
  }
  // 總規則／操作紀錄／加入 QR：同一個彈窗
  function renderModal3(g, ctx) {
    let el = document.getElementById("hhModal3");
    const stage = document.getElementById("hhStage");
    if (!stage) return;
    if (!el) {
      el = document.createElement("div");
      el.id = "hhModal3";
      el.className = "hh-m3-wrap hidden";
      el.dataset.hh = "m3close";
      stage.appendChild(el);
    }
    el.classList.toggle("hidden", !modal3);
    if (!modal3) return (el.innerHTML = "");
    let body = "";
    let title = "";
    if (modal3 === "room") {
      const qr = platBtn("tbQr");
      const room = ctx.state && ctx.state.room;
      title = t("hh.menu.joinTitle");
      body = `<div class="qrbox">${qr && qr.src ? `<img src="${esc(qr.src)}" alt="QR Code">` : ""}<b>${t("hh.menu.room")} ${esc(room ? room.code : "")}</b><p>${t("hh.menu.joinTip")}</p></div>`;
    } else if (modal3 === "log") {
      title = t("hh.log");
      body = `<ul class="logall">${(g.log || []).slice().reverse().map((e) => `<li>${logText(g, e)}</li>`).join("")}</ul>`;
    } else {
      title = t("hh.menu.rules");
      const tabs = ["basic", "check", "haunt", "other"];
      if (!tabs.includes(rulesTab)) rulesTab = "basic";
      body = `<nav class="tabs">${tabs.map((k) => `<button class="${k === rulesTab ? "on" : ""}" data-hh="rulesTab" data-k="${k}">${tp("hh.rules.tab.", k)}</button>`).join("")}</nav>
        <div class="rules">${rulesBody(rulesTab)}</div>`;
    }
    el.innerHTML = `<div class="hh-m3 event-card pop"><header><h2>${title}</h2><button class="x" data-hh="m3close">${MS("close")}</button></header>${body}</div>`;
  }
  let rulesTab = "basic";
  const rulesBody = (k) => `<p class="muted">${t("hh.rules.todo")}</p>`;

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
    renderRound(g);
    el.innerHTML = chip(null, "🏚️ " + t("hh.floor.all")) + [...FLOOR_ORDER].reverse().map((fl) => chip(fl, `${floorName(fl)} <i>${counts[fl] || 0}</i>`)).join("") +
      (g.boardOn ? "" : counterHtml(g));
  }
  // 0～12 計數（原版的回合／傷害指示器）：平常只是一顆按鈕，叫出來才顯示刻度
  function counterHtml(g) {
    if (!g.counter) return `<button class="hh-chip hh-ctr-call" data-hh="counter" data-op="show">⏳ ${t("hh.counter")}</button>`;
    const n = g.counter.n;
    const ticks = Array.from({ length: 13 }, (_, i) => `<i class="${i <= n ? "on" : ""} ${i === n ? "cur" : ""}" data-hh="counter" data-op="set" data-n="${i}"></i>`).join("");
    return `<div class="hh-ctr"><span class="lb">⏳ ${t("hh.counter")}</span>
      <button data-hh="counter" data-op="dec">−</button><b>${n}</b><button data-hh="counter" data-op="inc">+</button>
      <span class="tk">${ticks}</span><button class="x" data-hh="counter" data-op="hide" title="${t("hh.counterHide")}">✕</button></div>`;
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
        ${r.elevator ? ` <span class="hh-sym">⇅ ${t("hh.elevator")}</span>` : ""}${r.windows ? ` <span class="hh-sym">🪟 ${t("hh.window")}</span>` : ""}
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
      ${exitBtns(g, tk.id, tk.key)}
      ${tk.kind !== "hero" ? `<button class="btn secondary" data-hh="cnt" data-d="-1">−</button><b class="num">${tk.count}</b><button class="btn secondary" data-hh="cnt" data-d="1">+</button>
        <button class="btn danger" data-hh="removeTok">🗑</button>` : ""}
      <button class="btn ghost" data-hh="unsel">✕</button>`;
  }
  function renderMenu(g) {
    const el = document.getElementById("hhMenu");
    if (!el) return;
    const ok = menu && (menu.kind === "tok" ? g.tokens.some((x) => x.id === menu.tok) : menu.kind === "ghost" ? !g.pending : g.tiles[menu.key]);
    if (!ok) {
      el.classList.add("hidden");
      return;
    }
    el.classList.remove("hidden");
    el.style.left = menu.x + "px";
    el.style.top = menu.y + "px";
    if (menu.kind === "tok") {
      // 「移到…」：已翻開的房間，依樓層分組
      const tk = g.tokens.find((x) => x.id === menu.tok);
      const lb = tokenLabel(g, tk);
      el.innerHTML = `<div class="hh-menu-h"><b>${esc(lb.icon)} ${esc(lb.name)}</b><button class="hh-x" data-hh="menuClose">✕</button></div>
        <div class="hh-menu-lbl">${t("hh.moveTo")}</div>
        <div class="hh-menu-list">${FLOOR_ORDER.slice()
          .reverse()
          .map((f) => {
            const ks = Object.keys(g.tiles).filter((k) => g.tiles[k].floor === f && k !== tk.key);
            return ks.length ? `<div class="hh-menu-fl">${floorName(f)}</div>${ks.map((k) => `<button class="hh-menu-it" data-hh="moveTo" data-key="${k}">${esc(roomOf(g, k).name)}</button>`).join("")}` : "";
          })
          .join("")}</div>`;
      return;
    }
    if (menu.kind === "ghost") {
      // 指定房間：從還沒翻的房間挑一間放到這個門外
      const q = menu.ghost;
      const ids = g.roomsLeft || [];
      const fit = ids.filter((id) => fitsFloor(g.defs.rooms[id], q.floor));
      const other = ids.filter((id) => !fit.includes(id));
      const btn = (id, dim) => `<button class="hh-menu-it ${dim ? "dim" : ""}" data-hh="pickRoom" data-id="${esc(id)}">${esc(g.defs.rooms[id].name)}</button>`;
      el.innerHTML = `<div class="hh-menu-h"><b>${t("hh.pickRoomTitle")}</b><button class="hh-x" data-hh="menuClose">✕</button></div>
        <div class="muted hh-menu-desc">${t("hh.pickRoomTip", { floor: floorName(q.floor) })}</div>
        <div class="hh-menu-list">${fit.map((id) => btn(id)).join("")}${other.length ? `<div class="hh-menu-fl">${t("hh.otherFloors")}</div>${other.map((id) => btn(id, true)).join("")}` : ""}</div>`;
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
        .map(([id, m]) => {
          const used = g.tokens.filter((x) => x.kind === "marker" && x.typeId === id).length;
          const full = m.max && used >= m.max;
          return `<button class="hh-mk" data-hh="addMarker" data-type="${esc(id)}" title="${esc(m.desc)}" ${full ? "disabled" : ""}>${esc(m.icon)}<span>${esc(m.name)}${m.max ? ` ${used}/${m.max}` : ""}</span></button>`;
        })
        .join("")}</div>
      ${here.length ? `<div class="hh-menu-lbl">${t("hh.inRoom")}</div>${here
        .map((tk) => {
          const lb = tokenLabel(g, tk);
          return `<div class="hh-menu-row">${esc(lb.icon)} ${esc(lb.name)}${tk.count > 1 ? " ×" + tk.count : ""}<button class="hh-x" data-hh="removeTok" data-id="${tk.id}">🗑</button></div>`;
        })
        .join("")}` : ""}`;
  }

  // ---------- 側欄（設計稿 03）：目前的人在最上面、下一位清單輪轉、陣亡沉底；操作紀錄；底部抽牌抽屜 ----------
  const critOf = (p) => !p.dead && !!p.stats && STATS.some((s) => p.stats[s] != null && p.stats[s] <= 1);
  function queue(g) {
    const ps = g.players;
    const i = ps.findIndex((p) => p.id === g.turnPid);
    const rot = ps.slice(Math.max(0, i)).concat(ps.slice(0, Math.max(0, i)));
    // 目前輪到的人一定在最上面（就算剛陣亡，也要按得到「下一位」）
    const head = i >= 0 ? [rot.shift()] : [];
    return head.concat(rot.filter((p) => !p.dead), rot.filter((p) => p.dead));
  }
  function sideRole(g, p) {
    const h = g.haunt;
    const hd = hauntDef(g);
    const side = h && h.assign && hd ? hd.sides.find((s) => s.id === h.assign[p.id]) : null;
    if (h && h.traitor === p.id && !h.hidden) return `<span class="tr">${t("hh.traitor")}</span>`;
    return side ? esc(side.name) : t("hh.explorer");
  }
  function qRow(g, p, now) {
    const c = charOf(g, p);
    const room = p.key ? roomOf(g, p.key) : null;
    const cards = (p.cards || []).map((id) => g.defs.cards[id]).filter(Boolean);
    const hero = now ? g.tokens.find((x) => x.id === p.tokenId) : null;
    const tags = `${now ? `<span class="tg now">${t("hh.tagNow")}</span>` : ""}${critOf(p) ? `<span class="tg crit">${t("hh.tagCrit")}</span>` : ""}${p.dead ? `<span class="tg dead">${t("hh.tagDead")}</span>` : ""}`;
    const st = `<div class="st4">${STATS.map((s) => `<span class="st ${p.stats && p.stats[s] != null && p.stats[s] <= 1 && !p.dead ? "low" : ""}" data-st="${s}"><i>${tp("hh.statShort.", s)}</i><b>${statVal(g, p, s) ?? "-"}</b></span>`).join("")}</div>`;
    return `<div class="hh-qr3 ${now ? "now" : ""} ${p.dead ? "dead" : ""}" data-pid="${p.id}" style="--c:${c ? c.color : "#7D7570"}">
      <div class="top"><span class="av">${p.dead ? "💀" : c && c.img ? `<img src="${esc(c.img)}" alt="">` : esc(p.avatar)}</span>
        <div class="nm"><div><b>${esc(pName(p))}</b>${c ? ` · <small>${esc(c.name)}</small>` : ""}${tags}</div>
          <p>${p.dead ? t("hh.bp.dead") : sideRole(g, p)}${room ? ` · ${esc(room.name)}` : ""}</p></div>${st}</div>
      ${cards.length ? `<div class="cds">${cards.map((cd) => `<span class="cd ${cd.type}">${GI(cd.type)}${esc(cd.name)}</span>`).join("")}</div>` : ""}
      ${now ? `<div class="act"><span class="steps ${hero && hero.moved > hero.speed ? "over" : ""}">${t("hh.stepsOf", { n: hero ? hero.moved : 0, s: hero && hero.speed != null ? hero.speed : "-" })}</span>
        <button class="nx" data-hh="nextTurn">${t("hh.nextTurn")} ${MS("skip_next")}</button>
        <button class="un" data-hh="undo" ${g.canUndo ? "" : "disabled"}>${MS("undo")} ${t("hh.undo")}</button></div>
      ${upHtml(g, p)}` : ""}
    </div>`;
  }
  // 不靠門的出口（樓梯、滑道、密道、螺旋梯…）：一顆按鈕直接走過去
  function exitsOf(g, key) {
    const out = [];
    for (const l of g.links || []) {
      const to = l.a === key ? l.b : !l.oneway && l.b === key ? l.a : null;
      if (to && g.tiles[to] && !out.some((x) => x.k === to)) out.push({ k: to, cost: l.cost || 1 });
    }
    return out;
  }
  function exitBtns(g, tokenId, key) {
    const here = parseKey(key).floor;
    return exitsOf(g, key).map(({ k, cost }) => {
      const f = parseKey(k).floor;
      const ic = f === here ? "swap_horiz" : FLOOR_ORDER.indexOf(f) > FLOOR_ORDER.indexOf(here) ? "arrow_upward" : "arrow_downward";
      return `<button class="hh-exit" data-hh="stepTo" data-tok="${tokenId}" data-key="${k}">${MS(ic)} ${esc(g.defs.rooms[g.tiles[k].roomId].name)}${f === here ? "" : " · " + floorName(f)}${cost > 1 ? ` <small>${t("hh.exitCost", { n: cost })}</small>` : ""}</button>`;
    }).join("");
  }
  function upHtml(g, p) {
    if (!p.key || !p.tokenId || p.dead) return "";
    const b = exitBtns(g, p.tokenId, p.key);
    return b ? `<div class="ups">${b}</div>` : "";
  }
  let drawerOpen = false;
  let lastPromptK = "";
  function renderBoard(g, ctx) {
    const plist = document.getElementById("hhPlayers");
    if (!plist) return;
    const q = queue(g);
    plist.innerHTML = q.map((p, i) => qRow(g, p, i === 0 && p.id === g.turnPid)).join("");
    flashStats(g, plist, ".hh-qr3");

    renderHauntPanel(g);

    const log = document.getElementById("hhLog");
    const entries = (g.log || []).slice(-30).reverse();
    log.innerHTML = `<div class="hd">${GI("log")}<b>${t("hh.log")}</b><span>${t("hh.roundN", { n: g.round || 1 })}</span></div>
      <ul>${entries.map((e, i) => `<li class="${IMPORTANT_LOG.includes(e.key) ? "imp" : i === 0 ? "new" : ""}">${logText(g, e)}</li>`).join("")}</ul>`;

    // 抽牌抽屜：翻到有符號的房間會自己打開
    const pr = g.prompt;
    const pk = pr ? pr.key || pr.type + ":" + (g.log.length ? g.log[g.log.length - 1].n : 0) : "";
    if (pk && pk !== lastPromptK) drawerOpen = true;
    lastPromptK = pk;
    const decks = document.getElementById("hhDecks");
    const left = (ty) => g.deckLeft[ty];
    decks.classList.toggle("open", drawerOpen);
    decks.classList.toggle("need", !!pr);
    decks.innerHTML = drawerOpen
      ? `<div class="dh"><div><b>${pr ? t("hh.promptDraw", { type: tp("hh.cardType.", pr.type) }) : t("hh.drawCard")}</b>
          <small>${t("hh.omenCount", { n: g.omens })} · ${t("hh.roomLeft", { n: g.deckLeft.room })}${discardTxt(g)}</small></div>
          <button class="x" data-hh="drawer">${MS("expand_more")}</button></div>
        <div class="dk">${["event", "omen", "item"].map((ty) => `<button class="dc ${ty} ${promptHas(pr, ty) ? "glow" : ""}" data-hh="draw" data-type="${ty}" ${left(ty) ? "" : "disabled"}>
          ${GI(ty, "big")}<b>${t("hh.bp.deckName", { type: tp("hh.cardType.", ty) })}</b><small>${t("hh.left", { n: left(ty) })}</small></button>`).join("")}</div>
        <div class="dx"><button class="dice" data-hh="diceOpen">🎲 <b>${t("hh.tableDice")}</b><small>${t("hh.tableDiceTip")}</small></button>
          ${g.phase === "explore" ? `<button class="mh" data-hh="suggest">${GI("omen")} ${t("hh.manualHaunt")}</button>` : ""}</div>`
      : `<button class="bar" data-hh="drawer"><b>${GI("event")} ${pr ? t("hh.promptDraw", { type: tp("hh.cardType.", pr.type) }) : t("hh.drawCard")}</b>
          <span>${["event", "omen", "item"].map((ty) => `${GI(ty)}${left(ty)}`).join(" ")}</span>${MS("expand_less")}</button>`;
  }
  function renderRound(g) {
    const el = document.getElementById("hhRound");
    if (!el) return;
    const f = W ? W.focus : null;
    el.innerHTML = `<span class="fl">${f ? floorName(f) : t("hh.floor.all")}</span><b>${t(g.phase === "haunt" ? "hh.phaseHaunt" : "hh.phaseExplore")} · ${t("hh.roundN", { n: g.round || 1 })}</b>`;
  }
  // iPad 桌面骰子：選幾顆、擲，結果進紀錄（算在目前輪到的人）
  let diceMOpen = false;
  let diceMN = 4;
  function renderDiceM(g) {
    const el = document.getElementById("hhDiceM");
    if (!el) return;
    el.classList.toggle("hidden", !diceMOpen);
    if (!diceMOpen) return (el.innerHTML = "");
    const cur = pl(g, g.turnPid);
    el.innerHTML = `<div class="hh-dicem event-card pop"><header><h2>🎲 ${t("hh.tableDice")}</h2><button class="x" data-hh="diceClose">${MS("close")}</button></header>
      <p>${cur ? t("hh.diceFor", { name: esc(pName(cur)) }) : ""}</p>
      <div class="ns">${[1, 2, 3, 4, 5, 6, 7, 8].map((n) => `<button class="${n === diceMN ? "on" : ""}" data-hh="diceN" data-n="${n}">${n}</button>`).join("")}</div>
      <button class="hh-btn3 crimson go" data-hh="diceRoll">${t("hh.rollN", { n: diceMN })}</button></div>`;
  }

  const statMemo = {};
  // ================= 資訊板 iPad：照 Stitch 草稿（山中小屋/設計/iPad_02_資訊板）=================
  // 上：羊皮紙狀態列（鬼魂／探索、結束回合）；中：六張玩家卡 3×2；右緣：操作紀錄抽屜；下：牌堆往上拉抽牌
  const MS = (name, cls) => `<span class="material-symbols-outlined ${cls || ""}" aria-hidden="true">${name}</span>`;
  const SPIRAL = (cls) => GI("event", "hh-spiral " + (cls || ""));
  // 圖示：game-icons.net（CC BY 3.0，作者 Lorc、Delapouite 等，https://game-icons.net）；事件＝螺旋、預兆＝烏鴉、物品＝牛角（跟實體板塊一樣）
  const GI_PATH = {"event": "<path fill=\"currentColor\" d=\"M246.406 21.406A236 236 0 0 0 203.812 27l9.5 35.438a198.5 198.5 0 0 1 33.094-4.313zm18.688 0v36.72a198.6 198.6 0 0 1 32.97 4.343l9.53-35.532a236 236 0 0 0-42.5-5.532zm60.562 10.313l-9.53 35.593a198 198 0 0 1 30.78 12.812l18.47-31.97a234 234 0 0 0-39.72-16.436zm-139.875.06a234 234 0 0 0-39.56 16.407l18.343 31.75a197.5 197.5 0 0 1 30.718-12.718zM381.5 57.5l-18.47 32a199.7 199.7 0 0 1 26.345 20.25l26.156-26.156a236 236 0 0 0-34.03-26.094zm-251.47.063A236 236 0 0 0 95.937 83.75l25.876 25.875c8.233-7.492 17.125-14.273 26.53-20.313l-18.312-31.75zM255.626 75.97c-99.678 0-180.656 81.01-180.656 180.686c0 99.65 80.977 180.656 180.655 180.656s180.688-80.98 180.688-180.656c0-45.944-17.214-87.905-45.532-119.812c-1.284-1.8-2.583-3.594-3.936-5.344l-.563.438c-32.917-34.474-79.306-55.97-130.655-55.97zm0 18.686c47.59 0 90.35 20.44 119.97 53.03c13.164 18.447 22.208 39.743 25.842 62c10.112 61.704-26.617 129.948-91.062 139.533c-41.483 6.182-87.313-18.815-93.03-61.94c-1.765-13.308 1.52-27.713 8.686-38.78c7.17-11.067 17.735-18.72 31.44-20.28c7.977-.908 16.773 1.222 23.342 5.593c6.57 4.37 10.854 10.442 11.594 18.437v.03c.094.995.085 2.022 0 3.064a20.4 20.4 0 0 0-14.437-5.938c-11.344 0-20.564 9.19-20.564 20.53c0 11.344 9.22 20.533 20.563 20.533c3.624 0 7.01-.946 9.967-2.595c7.022-2.2 12.792-6.888 16.625-12.47a37.72 37.72 0 0 0 6.47-24.874c-1.3-14.016-9.433-25.333-19.876-32.28c-10.442-6.947-23.257-10.05-35.812-8.625c-19.64 2.238-35.302 13.744-45 28.72c-9.698 14.973-13.907 33.487-11.53 51.405c7.274 54.863 63.562 85.533 114.31 77.97c54.573-8.117 91.783-50.963 104.157-100.75c-5.308 84.757-75.54 151.686-161.655 151.686c-89.58 0-161.97-72.445-161.97-162c0-89.583 72.39-162 161.97-162zm173.094 2.156l-26.16 26.158c7.467 8.202 14.288 17.005 20.313 26.374l32-18.47a236 236 0 0 0-26.156-34.06zm-345.97.157a236 236 0 0 0-26 33.874l31.656 18.28a200 200 0 0 1 20.22-26.28L82.75 96.97zm-35.375 50.06a234 234 0 0 0-16.47 39.75l35.25 9.44a197.5 197.5 0 0 1 12.876-30.94l-31.655-18.25zm416.875 0l-32.063 18.5a197.5 197.5 0 0 1 12.782 30.782l35.75-9.562c-4.285-13.826-9.838-27.117-16.47-39.72zM26.125 204.813a236 236 0 0 0-5.53 42.407H57a199 199 0 0 1 4.344-32.97l-35.22-9.438zm459.375 0l-35.72 9.563a199 199 0 0 1 4.314 32.844h36.937a236 236 0 0 0-5.53-42.407zM20.594 265.906a236 236 0 0 0 5.562 42.594l35.188-9.406A198.7 198.7 0 0 1 57 265.906zm433.5 0a198.7 198.7 0 0 1-4.313 33.063l35.69 9.56a236 236 0 0 0 5.56-42.624h-36.936zm-9.125 51.125a197.4 197.4 0 0 1-12.69 30.626l32 18.47a234 234 0 0 0 16.376-39.532l-35.687-9.563zm-378.814.095l-35.22 9.438c4.277 13.774 9.832 27.003 16.44 39.562l31.562-18.22a197.5 197.5 0 0 1-12.782-30.78m356.813 46.72a200 200 0 0 1-20.376 26.56l26.062 26.064a236 236 0 0 0 26.28-34.19l-31.967-18.436zm-334.69.25l-31.59 18.214a236 236 0 0 0 26.126 34l25.812-25.812c-7.483-8.21-14.307-17.027-20.344-26.406zm301.126 39.53c-8.177 7.454-17.007 14.198-26.344 20.22l18.407 31.905c12.124-7.66 23.476-16.413 33.967-26.094zm-267.594.094L96.03 429.5a236 236 0 0 0 34.062 26.188l18.25-31.625a199.7 199.7 0 0 1-26.53-20.344zm225.125 29.53c-9.812 5.092-20.13 9.363-30.812 12.78l9.5 35.47a234 234 0 0 0 39.688-16.438zm-182.406.188l-18.25 31.625a234 234 0 0 0 39.5 16.375l9.47-35.313a197.4 197.4 0 0 1-30.72-12.688zm133.564 17.437a199 199 0 0 1-33 4.344v36.592a236 236 0 0 0 42.47-5.53zm-84.78.063l-9.47 35.28a235.7 235.7 0 0 0 42.562 5.594V455.25a198.4 198.4 0 0 1-33.094-4.313z\"/>", "omen": "<path fill=\"currentColor\" d=\"M343.313 22.22c-57.33 0-61.26 36.153-91.125 54.874C154.782 42.52 133.115 221.496 169.844 330c-15.396 31.924-30.736 75.9-43.813 134.906c56.828 30.66 119.124 38.655 182.22 9.906c-6.2-37.715-14.18-68.858-21.97-95.375c25.025-12.63 59.594-14.573 86.5 14.407c.24-28.626-19.022-40.956-40.53-42.25l-22.03-47.313c42.606-45.056 74.38-100.18 57.905-157.06c-10.303-38.45 58.203-62.225 122.344-53.75c-24.523-21.164-55.99-30.482-85.845-33.876c-8.843-21.763-32.616-37.375-61.313-37.375zm10.968 21.936c9.808 0 17.783 7.944 17.783 17.75s-7.974 17.75-17.782 17.75s-17.75-7.943-17.75-17.75c0-9.806 7.945-17.75 17.75-17.75zm-58.092 274.25l16.28 34.938c-11.62 2.698-22.325 8.217-29.312 15.687c-3.298-10.84-6.498-20.903-9.47-30.28a500 500 0 0 0 22.502-20.344z\"/>", "item": "<path fill=\"currentColor\" d=\"M73.813 39.28c70.517 36.34 49.052 103.816 8.374 138.22c-88.595 74.925-82.78 199.22 48.25 244.563c-10.524-32.924-9.554-66.272 2.063-99.063c-30.195-25.72-38.378-63.247 11.906-135.656c30.388-43.758 23.922-140.87-70.594-148.063zm361.5 0c-94.516 7.193-100.982 104.306-70.594 148.064c47.774 68.795 42.742 106.107 16.217 131.72c7.033 17.736 12.06 35.84 13.282 54.467c.963 14.702-.57 29.68-5.25 44.72c120.973-48.166 124.15-167.84 37.936-240.75c-40.677-34.404-62.11-101.88 8.406-138.22zm-79.875 268.345c-66.123 9.62-131.398 17.49-196.22.688c-23.464 45.56-24.194 89.256.47 134.656c65.572-6.135 131.11-5.805 196.593.06c15.795-23.503 20.762-45.73 19.283-68.28c-1.44-21.957-9.355-44.356-20.125-67.125z\"/>", "steps": "<path fill=\"currentColor\" d=\"M145.454 182.99c16.485-8.948 34.84 9.218 46.38 32.816c.153 12.414 4.804 23.314 10.484 32.06l-22.083 20.402c-29.716-13.468-59.267-63.634-39.823-81.6a25 25 0 0 1 5.054-3.667zm64.64 74.46l-22.486 20.76c27.48 48.827 65.94-.32 22.485-20.76zm87.67 113.92a25 25 0 0 0-5.054 3.668c-19.444 17.965 10.106 68.13 39.823 81.598l22.083-20.402c-5.68-8.746-10.32-19.645-10.486-32.06c-11.538-23.597-29.893-41.763-46.38-32.816zm64.64 74.462l-22.487 20.757c27.48 48.804 65.942-.332 22.474-20.758zM297.23 207.9c-14.674 11.68-5.112 35.667 12.095 55.502c11.36 4.994 19.586 13.527 25.42 22.166l27.433-12.367c-.805-32.616-35.444-79.41-59.575-68.52a25 25 0 0 0-5.35 3.218zm43.315 88.58c1.846 47.988 62.107 31.763 27.88-12.593zm-206.7-263.423c-11.314 14.957 3.893 35.774 25.443 50.768c12.25 2.012 22.332 8.284 30.12 15.172l23.478-18.78c-8.816-31.398-53.977-68.19-74.65-51.623a25 25 0 0 0-4.392 4.438zm63.905 75.064c13.68 46.036 68.048 15.385 23.894-19.112l-23.882 19.112z\"/>", "log": "<path fill=\"currentColor\" d=\"M103.432 17.844a87 87 0 0 0-3.348.08q-3.822.163-7.604.678c-20.167 2.747-39.158 13.667-52.324 33.67c-24.613 37.4 2.194 98.025 56.625 98.025c.536 0 1.058-.012 1.583-.022v.704h60.565c-10.758 31.994-30.298 66.596-52.448 101.43a283 283 0 0 0-6.29 10.406l34.878 35.733l-56.263 9.423c-32.728 85.966-27.42 182.074 48.277 182.074v-.002l9.31.066c23.83-.57 46.732-4.298 61.325-12.887c4.174-2.458 7.63-5.237 10.467-8.42h-32.446c-20.33 5.95-40.8-6.94-47.396-25.922c-8.956-25.77 7.52-52.36 31.867-60.452a55.6 55.6 0 0 1 17.565-2.834v-.406h178.33c-.57-44.403 16.35-90.125 49.184-126c23.955-26.176 42.03-60.624 51.3-94.846l-41.225-24.932l38.272-6.906l-43.37-25.807h-.005l.002-.002l.002.002l52.127-8.85c-5.232-39.134-28.84-68.113-77.37-68.113C341.14 32.26 222.11 35.29 149.34 28.496c-14.888-6.763-30.547-10.723-45.908-10.652m.464 18.703c13.137.043 27.407 3.804 41.247 10.63l.033-.07c4.667 4.735 8.542 9.737 11.68 14.985H82.92l10.574 14.78c10.608 14.83 19.803 31.99 21.09 42.024c.643 5.017-.11 7.167-1.814 8.836c-1.705 1.67-6.228 3.875-15.99 3.875c-40.587 0-56.878-44.952-41.012-69.06C66.238 46.64 79.582 39.22 95.002 37.12a64 64 0 0 1 8.894-.573M118.5 80.78h46.28c4.275 15.734 3.656 33.07-.544 51.51H131.52c1.9-5.027 2.268-10.574 1.6-15.77c-1.527-11.913-7.405-24.065-14.62-35.74m101.553 317.095c6.44 6.84 11.192 15.31 13.37 24.914c3.797 16.736 3.092 31.208-1.767 43.204c-4.526 11.175-12.576 19.79-22.29 26h237.19c14.448 0 24.887-5.678 32.2-14.318c7.312-8.64 11.2-20.514 10.705-32.352a47.7 47.7 0 0 0-2.407-13.18l-69.91-8.205l42.017-20.528c-8.32-3.442-18.64-5.537-31.375-5.537H220.053zm-42.668.506a37 37 0 0 0-3.457.153a34.8 34.8 0 0 0-7.824 1.63c-15.11 5.02-25.338 21.54-20.11 36.583c3.673 10.57 15.347 17.71 25.654 13.938l1.555-.57h43.354c.946-6.36.754-13.882-1.358-23.192c-3.71-16.358-20.543-28.483-37.815-28.54z\"/>", "pin": "<path fill=\"currentColor\" d=\"M256 17.108c-75.73 0-137.122 61.392-137.122 137.122c.055 23.25 6.022 46.107 11.58 56.262L256 494.892l119.982-274.244h-.063a137.1 137.1 0 0 0 17.202-66.418C393.122 78.5 331.73 17.108 256 17.108m0 68.56a68.56 68.56 0 0 1 68.56 68.562A68.56 68.56 0 0 1 256 222.79a68.56 68.56 0 0 1-68.56-68.56A68.56 68.56 0 0 1 256 85.67z\"/>"};
  const GI = (k, cls) => `<svg class="hh-gi ${cls || ""}" viewBox="0 0 512 512" aria-hidden="true">${GI_PATH[k]}</svg>`;
  const IMPORTANT_LOG = ["hh.log.hauntYes", "hh.log.haunt", "hh.log.dead", "hh.log.final"];
  let logOpen = false;
  const bpMemo = {};
  const setHtml = (el, k, s) => {
    // 內容沒變就不重畫（拉牌拉到一半不會被同步打斷）
    if (!el || bpMemo[k] === s) return;
    bpMemo[k] = s;
    el.innerHTML = s;
  };
  function bpHtml() {
    for (const k in bpMemo) delete bpMemo[k];
    return `<section class="stage hh-stage hh-bp2" id="hhStage">
      <div class="hh-topline"><div class="hh-hbar event-card" id="hhHbar"></div><div class="hh-tools" id="hhTools"></div></div>
      <div class="hh-hmenu hidden" id="hhHMenu"></div>
      <div class="hh-grid" id="hhPlayers"></div>
      <div class="hh-tray" id="hhTray"></div>
      <button class="hh-loghandle event-card" data-hh="logOpen">${GI("log", "c-crimson")}<b>${t("hh.log")}</b></button>
      <div class="hh-logd hidden" id="hhLogD" data-hh="logClose"></div>
      <div class="hh-dice hidden" id="hhDice"></div>
      <div class="hh-flash" id="hhFlash"></div>
      <div class="hh-setm-wrap hidden" id="hhSetM" data-hh="setClose"></div>
      <div class="hh-dicem-wrap hidden" id="hhDiceM" data-hh="diceClose"></div>
      <div class="hh-overlay hidden" id="hhOverlay"></div>
    </section>`;
  }
  // 資訊板：設置與規則彈窗（作祟開始自動跳一次）
  let setOpen = false;
  let setSeenSeq = null;
  function renderSetM(g) {
    const el = document.getElementById("hhSetM");
    if (!el) return;
    const h = hauntDef(g);
    if (h && setSeenSeq !== g.haunt.seq) {
      if (setSeenSeq !== null || ctxRef.firstTime("hh:setm:" + g.haunt.seq)) setOpen = true;
      setSeenSeq = g.haunt.seq;
    }
    if (!h) setOpen = false;
    el.classList.toggle("hidden", !setOpen);
    if (!setOpen) return setHtml(el, "setm", "");
    const tr = g.haunt.traitor ? pl(g, g.haunt.traitor) : null;
    const sideTxt = g.haunt.hidden ? t("hh.hiddenTraitor") : tr ? t("hh.traitorIs", { name: esc(pName(tr)) }) : h.traitor.rule === "solo" ? t("hh.rule.solo") : t("hh.rule.none");
    const setup = h.setup
      .map((it, i) => {
        const done = g.haunt.setupDone[i];
        const m = it.monster && g.defs.monsters[it.monster];
        return `<div class="row ${done ? "done" : ""}"><button class="ck" data-hh="setup" data-i="${i}">${MS(done ? "check_box" : "check_box_outline_blank")}</button><span>${esc(it.text)}</span>${m && !done ? putBtn(g, i, it, "put") : ""}</div>`;
      })
      .join("");
    const mons = (h.monsters || []).map((id) => [id, g.defs.monsters[id]]).filter((x) => x[1]);
    const rules = h.publicRules.map((r) => `<p><b>${esc(r.title)}</b>：${esc(r.text)}</p>`).join("") +
      g.reveals.filter((r) => !r.hidden).map((r) => `<p class="rev"><b>${esc(r.title)}</b>：${esc(r.text)} <button class="hh-hb-x" data-hh="hideReveal" data-id="${r.id}">${MS("close")}</button></p>`).join("");
    setHtml(el, "setm", `<div class="hh-setm event-card pop"><header><span class="hh-badge crimson">${t("hh.bp.hauntBadge", { no: h.no })}</span><h2>${esc(h.name)} · ${t("hh.setRules")}</h2>
        <button class="x" data-hh="setClose">${MS("close")}</button></header>
      <p class="sd">${sideTxt}</p>
      ${setup || mons.length ? `<section><h3>${t("hh.setupTitle")}</h3>${setup}${mons.length ? `<div class="mons"><span>${t("hh.monsExtra")}</span>${mons.map(([id, m]) => `<button data-hh="placeMonster" data-type="${esc(id)}" data-count="1">${MS("add")} ${esc(m.name)}</button>`).join("")}</div>` : ""}</section>` : ""}
      ${rules ? `<section><h3>${t("hh.publicRules")}</h3>${rules}</section>` : ""}
      <button class="hh-btn3 dark go" data-hh="setClose">${t("hh.done")}</button></div>`);
  }
  function renderBP(g, ctx) {
    const cur = pl(g, g.turnPid);
    const h = hauntDef(g);
    document.body.classList.toggle("hh-haunt-on", !!h); // 鬼魂開始：背景換成潑墨
    // ---- 狀態列 ----
    let left = "";
    let mid = "";
    let right = "";
    if (h) {
      const tr = g.haunt.traitor ? pl(g, g.haunt.traitor) : null;
      const sideTxt = g.haunt.hidden ? t("hh.hiddenTraitor") : tr ? t("hh.traitorIs", { name: esc(pName(tr)) }) : h.traitor.rule === "solo" ? t("hh.rule.solo") : t("hh.rule.none");
      left = `<span class="hh-badge crimson">${t("hh.bp.hauntBadge", { no: h.no })}</span><h2 class="hh-hb-name">${esc(h.name)}</h2><span class="hh-hb-side">${sideTxt}</span>`;
      const nDone = g.haunt.setupDone.filter(Boolean).length;
      const nAll = g.haunt.setupDone.length;
      right = `<button class="hh-hb-btn line" data-hh="setOpen">${MS("tune")}<span>${t("hh.setRules")}</span>${nAll ? `<i class="hh-setn ${nDone < nAll ? "todo" : ""}">${t("hh.setupN", { n: nDone, all: nAll })}</i>` : ""}</button>
        <button class="hh-hb-btn crimson" data-hh="finishOpen">${MS("flag")}<span>${t("hh.finish")}</span></button>`;
    } else {
      left = `<span class="hh-badge ink">${t("hh.phaseExplore")}</span><h2 class="hh-hb-name">${t("hh.roundN", { n: g.round || 1 })}</h2><span class="hh-hb-side">${t("hh.omenCount", { n: g.omens })}</span>`;
      if (g.phase === "explore") right = `<button class="hh-hb-btn line" data-hh="suggest">${GI("omen")}<span>${t("hh.manualHaunt")}</span></button>`;
    }
    right += `<button class="hh-hb-btn line" data-hh="undo" ${g.canUndo ? "" : "disabled"}>${MS("undo")}<span>${t("hh.undo")}</span></button>
      <button class="hh-hb-btn ink" data-hh="nextTurn">${t("hh.nextTurn")}${MS("skip_next")}</button>`;
    right = counterHtml(g) + right;
    setHtml(document.getElementById("hhHbar"), "bar", `<div class="hh-hb-l">${left}</div><div class="hh-hb-r">${right}</div>`);

    // ---- 玩家卡 ----
    const grid = document.getElementById("hhPlayers");
    setHtml(grid, "players", g.players.map((p) => playerCard(g, p)).join(""));
    flashStats(g, grid, ".hh-pc");

    // ---- 牌堆 ----
    const pr = g.prompt;
    const tab = pr
      ? `<span class="need">${t("hh.promptDraw", { type: tp("hh.cardType.", pr.type) })}</span>`
      : `${t("hh.omenCount", { n: g.omens })} · ${t("hh.roomLeft", { n: g.deckLeft.room })}${discardTxt(g)}`;
    setHtml(
      document.getElementById("hhTray"),
      "tray",
      `<div class="hh-tray-tabs"><div class="hh-tray-tab ${pr ? "need" : ""}"><span>${tab}</span></div><button class="hh-tray-tab dice" data-hh="diceOpen">🎲 ${t("hh.tableDice")}</button></div>
      <div class="hh-tray-in">${["event", "omen", "item"].map((ty) => deckCard(g, ty, promptHas(pr, ty))).join("")}</div>`
    );

    // ---- 操作紀錄抽屜 ----
    const ld = document.getElementById("hhLogD");
    ld.classList.toggle("hidden", !logOpen);
    if (logOpen) {
      const entries = (g.log || []).slice(-40).reverse();
      setHtml(
        ld,
        "log",
        `<aside class="hh-logd-in event-card">
          <header>${GI("log", "c-crimson")}<h2>${t("hh.log")}</h2>
            <button class="hh-hb-btn line" data-hh="undo" ${g.canUndo ? "" : "disabled"}>${MS("undo")}<span>${t("hh.undo")}</span></button>
            <button class="hh-logd-x" data-hh="logClose">${MS("close")}</button></header>
          <ul>${entries.map((e, i) => `<li class="${IMPORTANT_LOG.includes(e.key) ? "imp" : i === 0 ? "new" : ""}">${logText(g, e)}</li>`).join("")}</ul>
          <div class="hh-logd-foot">${SPIRAL("", 2.6)}</div></aside>`
      );
    } else bpMemo.log = "";
  }

  function playerCard(g, p) {
    const c = charOf(g, p);
    const h = g.haunt;
    const hd = hauntDef(g);
    const room = p.key ? roomOf(g, p.key) : null;
    const side = h && h.assign && hd ? hd.sides.find((s) => s.id === h.assign[p.id]) : null;
    const isTraitor = h && h.traitor === p.id && !h.hidden;
    const now = p.id === g.turnPid && !p.dead;
    const hero = now ? g.tokens.find((x) => x.id === p.tokenId) : null;
    const cards = (p.cards || []).map((id) => g.defs.cards[id]).filter(Boolean);
    const sub = [p.dead ? t("hh.bp.dead") : side ? esc(side.name) : ""].filter(Boolean);
    const color = c ? c.color : "#7D7570";
    const steps =
      hero && hero.speed != null
        ? `<div class="hh-steps ${hero.moved > hero.speed ? "over" : ""}"><div>${GI("steps")}<small>${t("hh.bp.walked")}</small><b>${hero.moved}</b><small>/ ${t("hh.bp.steps", { n: hero.speed })}</small></div>
          <i>${Array.from({ length: Math.max(hero.speed, hero.moved) }, (_, k) => `<u class="${k < hero.moved ? "on" : ""} ${k >= hero.speed ? "x" : ""}"></u>`).join("")}</i></div>`
        : "";
    return `<article class="hh-pc blood-card ${now ? "active-turn-card" : ""} ${p.dead ? "dead" : ""}" data-pid="${p.id}" style="--c:${color}">
      ${c && c.img ? `<img class="hh-pc-img" src="${esc(c.img)}" alt="">` : `<div class="hh-pc-ph">${c ? esc(c.icon) : esc(p.avatar)}</div>`}
      <div class="hh-pc-shade"></div>
      <header class="hh-pc-h"><div class="hh-pc-nm"><h3>${esc(pName(p))}${c ? " · " + esc(c.name) : ""}</h3>
          <p>${sub.map((x) => `<span>${x}</span><span>·</span>`).join("")}${room ? `${GI("pin")}<span class="tr">${t("hh.bp.roomAt", { room: esc(room.name), floor: floorName(parseKey(p.key).floor) })}</span>` : ""}</p></div>
        <div class="hh-pc-tags">${steps}${isTraitor ? `<span class="hh-crit">${t("hh.traitor")}</span>` : ""}</div></header>
      <div class="hh-pc-b">
        ${cards.length ? `<div class="hh-pc-items">${cards.map((cd) => `<span class="hh-chip2 ${cd.type}">${GI(cd.type)}<span>${esc(cd.name)}</span></span>`).join("")}</div>` : ""}
        <div class="hh-pc-st">${STATS.map((s) => statBox(g, p, s)).join("")}</div>
      </div>
      ${p.dead ? `<div class="hh-pc-dead"><img src="/img/hillhouse/dead-skull.jpg" alt=""></div>` : ""}
    </article>`;
  }
  function statBox(g, p, s) {
    const i = p.stats ? p.stats[s] : null;
    const n = i == null ? 0 : i + 1;
    const crit = i != null && i <= 1 && !p.dead;
    return `<div class="st hh-sb ${crit ? "crit" : ""}" data-st="${s}"><div><span>${tp("hh.stat.", s)}</span><b>${statVal(g, p, s) ?? "-"}</b></div>
      <i>${Array.from({ length: 8 }, (_, k) => `<u class="${k < n ? "on" : ""}"></u>`).join("")}</i></div>`;
  }
  function discardTxt(g) {
    const d = g.discard;
    const n = d ? d.event + d.omen + d.item.length : 0;
    return n ? ` · ${t("hh.discardN", { n, item: d.item.length })}` : "";
  }
  function deckCard(g, ty, glow) {
    const left = g.deckLeft[ty];
    const back = ty === "event";
    const icon = GI(ty, "ic");
    const bigIcon = GI(ty, "big");
    return `<article class="hh-deckc ${ty} ${back ? "event-card-back" : "event-card"} ${glow ? "glow" : ""} ${left ? "" : "empty"}" data-deck="${ty}">
      <div class="hh-deckc-h"><div class="hh-deckc-t">${icon}<div><h3>${t("hh.bp.deckName", { type: tp("hh.cardType.", ty) })}</h3>
        <p>${ty.toUpperCase()}</p></div></div><span class="hh-deckc-n">${t("hh.left", { n: left })}</span></div>
      <div class="hh-deckc-m">${bigIcon}<b>${ty.toUpperCase()}</b><span>${tp("hh.bp.deckDesc.", ty)}</span></div>
      <div class="hh-deckc-f"><span>BETRAYAL</span><span>${t("hh.bp.cardBack", { type: tp("hh.cardType.", ty) })}</span></div>
    </article>`;
  }
  function flashStats(g, root, sel) {
    for (const p of g.players) {
      const prev = statMemo[p.id];
      const now = STATS.map((s) => statVal(g, p, s));
      if (prev) {
        STATS.forEach((s, i) => {
          if (prev[i] !== now[i]) {
            const el = root.querySelector(`${sel}[data-pid="${p.id}"] .st[data-st="${s}"]`);
            if (el) PG.fx.restart(el, now[i] < prev[i] ? "hh-hurt" : "hh-heal");
          }
        });
      }
      statMemo[p.id] = now;
    }
  }

  // 牌堆：往上拉超過 90px 放開就抽；點一下也抽
  let drag = null;
  document.addEventListener("pointerdown", (e) => {
    const card = e.target.closest(".hh-deckc");
    if (!card || card.classList.contains("empty") || !ctxRef) return;
    drag = { card, y: e.clientY, dy: 0, id: e.pointerId };
    card.classList.add("dragging");
    try {
      card.setPointerCapture(e.pointerId);
    } catch (x) {}
  });
  document.addEventListener("pointermove", (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    drag.dy = Math.min(0, e.clientY - drag.y);
    drag.card.style.transform = `translateY(${Math.max(drag.dy, -245)}px)`;
    drag.card.classList.toggle("ready", drag.dy <= -90);
  });
  const endDrag = (e, cancel) => {
    if (!drag || e.pointerId !== drag.id) return;
    const { card, dy } = drag;
    drag = null;
    card.classList.remove("dragging", "ready");
    card.style.transform = "";
    if (cancel) return;
    if (dy <= -90 || dy > -8) {
      if (PG.sfx) PG.sfx.unlock();
      ctxRef.speech.unlock();
      ctxRef.cmd("game", { type: "draw", data: { type: card.dataset.deck } });
    }
  };
  document.addEventListener("pointerup", (e) => endDrag(e, false));
  document.addEventListener("pointercancel", (e) => endDrag(e, true));
  const hauntDef = (g) => (g.haunt ? g.defs.haunts.find((x) => x.no === g.haunt.no) : null);

  // 設置清單的「放到…」：找得到房間就一鍵放（放到 育嬰房），找不到才請人點地圖
  function putBtn(g, i, it, cls) {
    const at = g.haunt.setupAt && g.haunt.setupAt[i];
    if (at && g.tiles[at]) return `<button class="${cls}" data-hh="setupPlace" data-i="${i}">${t("hh.putAt", { room: esc(roomOf(g, at).name) })}</button>`;
    return `<button class="${cls}" data-hh="placeMonster" data-type="${esc(it.monster)}" data-count="${it.count || 1}">${t("hh.putOn")}</button>`;
  }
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
            <span>${esc(s.text)}</span>${m && !done ? putBtn(g, i, s, "btn small blue") : ""}</div>`;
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
    // 草稿的羊皮紙卡（設計/iPad_02c_抽出的牌）：深色牌背先出現、翻面後故事打字、點卡片翻出規則
    return `<div class="hh-cab ${c.type}">
      <div class="hh-cab-back event-card-back">${SPIRAL("", 2.2)}</div>
      <div class="hh-card hh-cab-front event-card ${c.type}" data-hh="cardTap">
        <div class="hh-dc-top"><span class="hh-card-type">${t("hh.bp.cardBadge", { type: tp("hh.cardType.", c.type), en: c.type.toUpperCase() })}</span>
          <span class="hh-card-who">${p ? t(c.type === "event" ? "hh.cardForEvent" : "hh.cardFor", { name: esc(pName(p)) }) : t("hh.bp.justDrawn")}</span>
          <button class="hh-cab-tts" data-hh="replay" title="${t("hh.replay")}">${MS("volume_up")}</button></div>
        <div class="hh-dc-mid">
          <div class="hh-card-name">${esc(c.name)}</div>
          ${c.story != null ? eventBody(g, c) : `<div class="hh-rule">${paras(c.text)}</div>`}
        </div>
        <div class="hh-dc-foot">${SPIRAL("", 2.6)}<button class="hh-cab-btn big" data-hh="closeCard">${t("hh.cardKeep")}</button></div>
      </div>
    </div>`;
  }

  const CARET = `<span class="hh-caret"></span>`;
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
        ? `<div class="hh-rule">${paras(c.rule)}</div>`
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

  // 10 擲作祟骰：羊皮紙卡，實體骰左右拖選總和（0～骰數×2），或讓 iPad 幫忙擲
  let hcSel = null;
  const hcMax = (hc) => hc.dice * 2;
  const hselHtml = (hc) => [-3, -2, -1, 0, 1, 2, 3].map((o) => {
    const n = hcSel + o;
    return n < 0 || n > hcMax(hc) ? `<span class="o${Math.abs(o)}"></span>` : `<span class="o${Math.abs(o)} ${n < hc.omens ? "bad" : ""}" data-hh="hsel" data-n="${n}">${n}</span>`;
  }).join("");
  const hselNow = (hc) => t(hcSel < hc.omens ? "hh.hc.nowBad" : "hh.hc.nowOk", { n: hcSel });
  function hauntCheckHtml(g) {
    const hc = g.hauntCheck;
    if (hc.result != null) {
      return `<div class="hh-hc10 event-card pop">
        <div class="ic ${hc.triggered ? "bad" : ""}">${hc.triggered ? "🕯️" : "😮‍💨"}</div>
        <h2>${hc.triggered ? t("hh.hauntYes") : t("hh.hauntSafe")}</h2>
        <p>${t("hh.hauntRolled", { total: hc.result, omens: hc.omens })}</p>
        ${hc.faces ? `<div class="faces">${hc.faces.map((f) => `<span class="hh-die">${f}</span>`).join("")}</div>` : ""}
        <div class="btns"><button class="ok" data-hh="dismissHaunt">${t("hh.done")}</button></div></div>`;
    }
    if (hcSel == null || hcSel > hcMax(hc)) hcSel = Math.min(hcMax(hc), Math.max(hc.omens, 4));
    return `<div class="hh-hc10 event-card pop">
      <div class="ic">${MS("casino")}</div>
      <h2>${t("hh.hauntCheckTitle")}</h2>
      <p>${t("hh.hauntCheckDesc", { dice: hc.dice, omens: hc.omens })}</p>
      <div class="hh-hsel" id="hhHsel">${hselHtml(hc)}</div>
      <div class="dot"></div>
      <div class="now">${MS("swipe")} ${t("hh.hc.drag")} · <span id="hhHselN">${hselNow(hc)}</span></div>
      <div class="btns"><button class="ln" data-hh="hauntRoll">${MS("casino")} ${t("hh.rollForMe", { n: hc.dice })}</button>
        <button class="ok" data-hh="hauntSel">${t("hh.hc.confirm")}</button></div>
      <button class="later" data-hh="dismissHaunt">${t("hh.later")}</button></div>`;
  }
  document.addEventListener("change", (e) => {
    const el = e.target.closest("[data-hhsel]");
    if (!el || !ctxRef) return;
    pickTrs = null;
    const k = el.dataset.hhsel;
    const v = el.value || null;
    if (k === "no") ctxRef.cmd("game", { type: "resuggest", data: { no: v ? Number(v) : null } });
    else ctxRef.cmd("game", { type: "resuggest", data: { [k]: v, no: null } });
  });
  let hsDrag = null;
  document.addEventListener("pointerdown", (e) => {
    if (e.target.closest("#hhHsel") && gRef && gRef.hauntCheck) hsDrag = { x: e.clientX, v: hcSel, id: e.pointerId };
  });
  document.addEventListener("pointermove", (e) => {
    if (!hsDrag || e.pointerId !== hsDrag.id || !gRef || !gRef.hauntCheck) return;
    const hc = gRef.hauntCheck;
    const v = Math.max(0, Math.min(hcMax(hc), hsDrag.v - Math.round((e.clientX - hsDrag.x) / 56)));
    if (v === hcSel) return;
    hcSel = v;
    const el = document.getElementById("hhHsel");
    if (el) el.innerHTML = hselHtml(hc);
    const n = document.getElementById("hhHselN");
    if (n) n.textContent = hselNow(hc);
    sfx("tick");
  });
  const hsEnd = (e) => {
    if (hsDrag && e.pointerId === hsDrag.id) hsDrag = null;
  };
  document.addEventListener("pointerup", hsEnd);
  document.addEventListener("pointercancel", hsEnd);

  // 11 揭露真相：房間 × 預兆 查表 → 真相編號；奸徒照規則算（座位列點人可換）
  // pickTrs：使用者改選的奸徒（null＝照建議）
  function ruleText(g, tr) {
    if (!tr) return "";
    const stat = tr.stat ? tp("hh.stat.", tr.stat) : "";
    let x = tp("hh.tr.", tr.rule, { stat });
    if (tr.ex) x = t("hh.tr.ex", { rule: x });
    if (tr.char) {
      const c = g.defs.chars[tr.char];
      x = t("hh.tr.char", { char: c ? esc(c.name) : tr.char, rule: x });
    }
    return x;
  }
  const MULTI = ["leftRight", "others", "othersExceptHighest"];
  function curTraitors(g) {
    const s = g.suggestion;
    return pickTrs || s.traitors || [];
  }
  function suggestionHtml(g) {
    const s = g.suggestion;
    const h = s.no != null ? g.defs.haunts.find((x) => x.no === s.no) : null;
    const trig = pl(g, s.trigger);
    const tc = trig && g.defs.chars[trig.charId];
    const rooms = Object.entries(g.defs.rooms).filter(([id, r]) => r.symbol === "omen" || r.symbol === "any");
    const omens = Object.entries(g.defs.cards).filter(([id, c]) => c.type === "omen");
    const opt = (list, cur) => `<option value="">${t("hh.rv.none")}</option>` + list.map(([id, x]) => `<option value="${id}" ${id === cur ? "selected" : ""}>${esc(x.name)}</option>`).join("");
    const nos = g.defs.haunts.map((x) => `<option value="${x.no}" ${h && x.no === h.no ? "selected" : ""}>#${String(x.no).padStart(3, "0")}${x.name ? " " + esc(x.name) : ""}</option>`).join("");
    const head = `<div class="hh-rv-head event-card">
        <span class="av">${tc && tc.img ? `<img src="${esc(tc.img)}" alt="">` : esc(trig ? trig.avatar : "")}</span>
        <div class="who"><small>${t("hh.rv.auto")}</small><b>${t("hh.rv.revealer")}${trig ? esc(pName(trig)) : ""}</b></div>
        <label class="sel"><i>Y</i>${t("hh.rv.room")}<select data-hhsel="roomId">${opt(rooms, s.roomId)}</select></label>
        <span class="x">×</span>
        <label class="sel"><i>X</i>${t("hh.rv.omen")}<select data-hhsel="omenId">${opt(omens, s.omenId)}</select></label>
      </div>`;
    const back = `<div class="hh-rv-top"><button class="hh-rv-back" data-hh="closeSuggest">${MS("arrow_back")} ${t("hh.rv.back")}</button><span class="hh-rv-tag">${t("hh.rv.tag")}</span></div>`;
    const roomNm = s.roomId && g.defs.rooms[s.roomId] ? g.defs.rooms[s.roomId].name : "";
    const omenNm = s.omenId && g.defs.cards[s.omenId] ? g.defs.cards[s.omenId].name : "";
    const pickNo = `<label class="hh-rv-no">${t("hh.rv.pickNo")}<select data-hhsel="no"><option value="">—</option>${nos}</select></label>`;
    if (!h) {
      return `<div class="hh-rv">${back}${head}<div class="hh-rv-body">
        <div class="hh-rv-src">${roomNm && omenNm ? t("hh.rv.noMatch", { room: esc(roomNm), omen: esc(omenNm) }) : t("hh.rv.needPick")}</div>
        <div class="hh-rv-empty">${t("hh.rv.pickHint")}</div>${pickNo}</div></div>`;
    }
    const tr = h.traitor;
    const hidden = tr.hidden;
    const need = !["none", "solo", "hidden"].includes(tr.rule);
    const trs = need ? curTraitors(g) : [];
    const multi = MULTI.includes(tr.rule);
    const trPl = trs.map((id) => pl(g, id)).filter(Boolean);
    const sub = (p) => {
      const c = g.defs.chars[p.charId];
      if (tr.stat) return `${STAT_ICON[tr.stat]} ${tp("hh.stat.", tr.stat)} ${statVal(g, p, tr.stat)}`;
      if (/oldest|youngest|Male/.test(tr.rule) && c) return t("hh.rv.age", { n: c.age });
      return "";
    };
    let trBlock;
    if (hidden) trBlock = `<div class="hh-rv-tr"><span class="av">🤫</span><div><div class="tags"><span class="k">${t("hh.traitor")}</span><span class="r">${t("hh.tr.hidden")}</span></div><b>${t("hh.rv.hiddenTitle")}</b><small>${t("hh.rv.hiddenDesc")}</small></div></div>`;
    else if (!need) trBlock = `<div class="hh-rv-tr"><span class="av">🕯️</span><div><div class="tags"><span class="r">${ruleText(g, tr)}</span></div><b>${t("hh.rv.noTraitor")}</b><small>${t("hh.rv.noTraitorDesc")}</small></div></div>`;
    else {
      const p0 = trPl[0];
      const c0 = p0 && g.defs.chars[p0.charId];
      trBlock = `<div class="hh-rv-tr"><span class="av">${c0 && c0.img ? `<img src="${esc(c0.img)}" alt="">` : p0 ? esc(p0.avatar) : "?"}</span>
        <div><div class="tags"><span class="k">${t("hh.traitor")}</span><span class="r">${ruleText(g, tr)}</span></div>
        <b>${trPl.length ? trPl.map((p) => esc(pName(p))).join(" · ") : t("hh.rv.pickTr")}</b>
        <small>${trPl.length === 1 && sub(p0) ? sub(p0) + " · " : ""}${t("hh.rv.restHeroes", { n: g.players.filter((p) => !p.dead).length - trPl.length })}</small></div>
        <div class="tip"><b>${t("hh.rv.tipT")}</b>${t(multi ? "hh.rv.tipMulti" : "hh.rv.tip")}${(s.ties || []).length && !pickTrs ? `<br><span class="tie">${t("hh.sugTie")}</span>` : ""}</div></div>`;
    }
    const seats = g.players.map((p, i) => {
      const on = trs.includes(p.id);
      return `<button class="hh-rv-seat ${on ? "on" : ""} ${(s.ties || []).includes(p.id) ? "tie" : ""} ${p.dead ? "dead" : ""}" ${need && !p.dead ? `data-hh="pickTraitor" data-pid="${p.id}"` : "disabled"}>
        <small>${t("hh.rv.seat", { n: i + 1 })}</small><b>${esc(p.name)}</b><span>${p.dead ? t("hh.dead") : hidden ? "?" : on ? t("hh.traitor") : t("hh.hero")}</span></button>`;
    }).join("");
    return `<div class="hh-rv">${back}${head}<div class="hh-rv-body">
      <div class="hh-rv-src">${roomNm && omenNm && h.no === s.tableNo ? t("hh.rv.src", { room: esc(roomNm), omen: esc(omenNm) }) : t("hh.rv.srcPick")}</div>
      <h1><span class="no">#${String(h.no).padStart(3, "0")}</span>${h.name ? ` <span class="nm">${esc(h.name)}</span>` : ""}</h1>
      ${h.stub ? `<div class="hh-rv-intro">${t("hh.rv.stub")}</div>` : h.intro ? `<div class="hh-rv-intro">${esc(h.intro)}</div>` : ""}
      ${pickNo}
      <div class="hr"></div>
      ${trBlock}
      <button class="hh-rv-go" data-hh="startHaunt" data-no="${h.no}" ${need && !trs.length ? "disabled" : ""}>${MS("send")} ${t("hh.rv.go")}</button>
      <div class="hh-rv-seats">${seats}</div>
    </div></div>`;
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
      if (r.sound) setTimeout(() => sfx("room:" + r.sound), 700);
      // 唸：房名＋氣氛句（＋請抽牌）；效果文字只顯示不唸
      const drawLine = !r.symbol ? "" : r.symbol === "any" ? t("hh.sayDrawAny") : t("hh.sayDraw", { type: tp("hh.cardType.", r.symbol) });
      if (!g.card) say(ctx, t("hh.sayRoom", { name: r.name, text: r.say || "", draw: drawLine }), "story", r.audio);
    }
    if (g.pending && ctx.firstTime("hh:pending:" + g.pending.roomId + g.pending.x + g.pending.y)) sfx("door");
    if (g.haunt && ctx.firstTime("hh:haunt:" + g.haunt.no + ":" + g.haunt.seq)) {
      const h = hauntDef(g);
      sfx("haunt");
      lightning();
      if (h.intro || h.audio) say(ctx, t("hh.sayHaunt", { no: h.no, name: h.name || "", intro: h.intro || "" }), "fear", h.audio);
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
  // 房間地板貼圖：依地面種類（ground）畫底、中間放房間小圖示、角落放抽牌符號／升降機、上方房名。
  // 資料有 img（public/img/hillhouse/rooms/<id>.jpg 之類）就用圖片當底，載好再換上
  const roomImgs = {};
  function seeded(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
    return () => ((h = Math.imul(h ^ (h >>> 15), 2246822507) ^ Math.imul(h ^ (h >>> 13), 3266489909)) >>> 0) / 4294967296;
  }
  function drawGround(c, w, h, kind, st, rnd) {
    const fill = (col) => ((c.fillStyle = col), c.fillRect(0, 0, w, h));
    const speck = (n, cols, size) => {
      for (let i = 0; i < n; i++) {
        c.fillStyle = cols[i % cols.length];
        const r = size * (0.4 + rnd());
        c.beginPath();
        c.arc(rnd() * w, rnd() * h, r, 0, 7);
        c.fill();
      }
    };
    const planks = (base, line) => {
      fill(base);
      c.strokeStyle = line;
      c.lineWidth = 2;
      for (let i = 0; i <= 8; i++) {
        c.beginPath();
        c.moveTo(i * 32, 0);
        c.lineTo(i * 32, h);
        c.stroke();
        const y = (rnd() * h) | 0;
        c.beginPath();
        c.moveTo(i * 32, y);
        c.lineTo(i * 32 + 32, y);
        c.stroke();
      }
    };
    const flags = (base, line, n) => {
      fill(base);
      c.strokeStyle = line;
      c.lineWidth = 3;
      const sz = w / n;
      for (let r = 0; r < n; r++)
        for (let q = 0; q < n; q++) {
          c.fillStyle = `rgba(255,255,255,${0.02 + rnd() * 0.05})`;
          const off = (r % 2) * sz * 0.5;
          c.fillRect(q * sz + off, r * sz, sz - 3, sz - 3);
          c.strokeRect(q * sz + off, r * sz, sz - 3, sz - 3);
        }
    };
    switch (kind) {
      case "carpet":
        planks("#3b2416", "rgba(0,0,0,.35)");
        c.fillStyle = "#4a1018";
        c.fillRect(34, 34, w - 68, h - 68);
        c.strokeStyle = "rgba(210,160,80,.55)";
        c.lineWidth = 4;
        c.strokeRect(44, 44, w - 88, h - 88);
        c.strokeRect(54, 54, w - 108, h - 108);
        break;
      case "stone":
        flags("#2b2c2a", "rgba(0,0,0,.5)", 5);
        break;
      case "slate":
        fill("#1d2430");
        c.strokeStyle = "rgba(0,0,0,.55)";
        c.lineWidth = 2;
        for (let y = 0; y < h; y += 22)
          for (let x = -((y / 22) % 2) * 16; x < w; x += 32) {
            c.beginPath();
            c.arc(x + 16, y, 16, 0, Math.PI);
            c.stroke();
          }
        break;
      case "tile":
        for (let r = 0; r < 8; r++)
          for (let q = 0; q < 8; q++) {
            c.fillStyle = (r + q) % 2 ? "#2a2826" : "#5a564e";
            c.fillRect(q * 32, r * 32, 32, 32);
          }
        break;
      case "metal":
        fill("#33383d");
        c.strokeStyle = "rgba(0,0,0,.5)";
        c.lineWidth = 3;
        for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) {
          c.strokeRect(i * 64 + 2, j * 64 + 2, 60, 60);
          c.fillStyle = "rgba(200,200,200,.35)";
          for (const [dx, dy] of [[8, 8], [54, 8], [8, 54], [54, 54]]) c.fillRect(i * 64 + dx, j * 64 + dy, 4, 4);
        }
        break;
      case "dirt":
        fill("#2e2216");
        speck(260, ["#3c2d1c", "#20170e", "#4a3824"], 4);
        break;
      case "grass":
        fill("#16220f");
        speck(220, ["#22351a", "#0e170a", "#2d4420"], 4);
        c.strokeStyle = "rgba(90,130,60,.45)";
        c.lineWidth = 2;
        for (let i = 0; i < 120; i++) {
          const x = rnd() * w;
          const y = rnd() * h;
          c.beginPath();
          c.moveTo(x, y);
          c.lineTo(x + (rnd() - 0.5) * 6, y - 8 - rnd() * 6);
          c.stroke();
        }
        break;
      case "water": {
        flags("#262a28", "rgba(0,0,0,.5)", 5);
        const gr = c.createRadialGradient(w / 2, h / 2, 10, w / 2, h / 2, 110);
        gr.addColorStop(0, "#0d3a40");
        gr.addColorStop(1, "#051416");
        c.fillStyle = gr;
        c.beginPath();
        c.ellipse(w / 2, h / 2, 104, 96, 0, 0, 7);
        c.fill();
        c.strokeStyle = "rgba(140,220,220,.25)";
        c.lineWidth = 2;
        for (let i = 1; i < 5; i++) {
          c.beginPath();
          c.ellipse(w / 2 + 10, h / 2 + 6, i * 18, i * 12, 0.3, 0, 7);
          c.stroke();
        }
        break;
      }
      case "chasm": {
        flags("#2b2c2a", "rgba(0,0,0,.5)", 5);
        c.fillStyle = "#000";
        c.beginPath();
        c.moveTo(0, h * 0.42);
        for (let x = 0; x <= w; x += 16) c.lineTo(x, h * 0.42 + (rnd() - 0.5) * 22);
        for (let x = w; x >= 0; x -= 16) c.lineTo(x, h * 0.6 + (rnd() - 0.5) * 22);
        c.closePath();
        c.fill();
        break;
      }
      case "broken":
        planks("#33200f", "rgba(0,0,0,.4)");
        c.fillStyle = "#050302";
        c.beginPath();
        for (let i = 0; i < 12; i++) {
          const a = (i / 12) * Math.PI * 2;
          const r = 46 + rnd() * 30;
          c[i ? "lineTo" : "moveTo"](w / 2 + Math.cos(a) * r, h / 2 + 10 + Math.sin(a) * r);
        }
        c.fill();
        break;
      case "blood":
        planks("#33200f", "rgba(0,0,0,.4)");
        speck(18, ["rgba(120,0,0,.85)", "rgba(80,0,0,.8)"], 14);
        speck(60, ["rgba(140,10,10,.8)"], 3);
        break;
      case "charred":
        fill("#121010");
        speck(120, ["#1d1a18", "#060505"], 8);
        speck(30, ["rgba(255,110,30,.7)", "rgba(255,60,20,.6)"], 2);
        break;
      case "gravel":
        fill("#1a1915");
        speck(300, ["#3a382f", "#24221c", "#4a463a"], 3);
        break;
      default:
        planks("#3a2418", "rgba(0,0,0,.35)");
    }
    // 樓層色調（一眼看出哪一層）
    const tint = c.createRadialGradient(w / 2, h / 2, 40, w / 2, h / 2, 190);
    tint.addColorStop(0, "rgba(0,0,0,0)");
    tint.addColorStop(1, st.b);
    c.globalAlpha = 0.75;
    c.fillStyle = tint;
    c.fillRect(0, 0, w, h);
    c.globalAlpha = 0.18;
    c.fillStyle = st.a;
    c.fillRect(0, 0, w, h);
    c.globalAlpha = 1;
  }
  function paintRoom(c, w, h, room, floor, img, rot) {
    const st = FLOOR_STYLE[floor];
    const emo = "'Apple Color Emoji','Segoe UI Emoji','Noto Color Emoji',sans-serif";
    c.clearRect(0, 0, w, h);
    if (img) {
      // 圖上畫的門要跟著板塊轉（imgRot：圖本身跟資料差幾個 90°，例如一樓大廳的圖是橫放）
      c.save();
      c.translate(w / 2, h / 2);
      c.rotate((((rot || 0) + (room.imgRot || 0)) % 4) * (Math.PI / 2));
      c.drawImage(img, -w / 2, -h / 2, w, h);
      c.restore();
      const v = c.createLinearGradient(0, 0, 0, 80);
      v.addColorStop(0, "rgba(0,0,0,.6)");
      v.addColorStop(1, "rgba(0,0,0,0)");
      c.fillStyle = v;
      c.fillRect(0, 0, w, 80);
    }
    else drawGround(c, w, h, room.ground || (floor === "basement" || floor === "roof" ? "stone" : "wood"), st, seeded(room.name));
    if (!img && room.art === "stairs") {
      for (let i = 0; i < 9; i++) {
        const y = 70 + i * 19;
        c.fillStyle = `rgba(${40 + i * 14},${26 + i * 9},${16 + i * 5},.9)`;
        c.fillRect(46, y, w - 92, 15);
        c.fillStyle = "rgba(0,0,0,.45)";
        c.fillRect(46, y + 15, w - 92, 4);
      }
      c.fillStyle = "rgba(20,10,6,.9)";
      c.fillRect(36, 66, 10, 176);
      c.fillRect(w - 46, 66, 10, 176);
    } else if (!img && room.art === "porch") {
      for (let i = 0; i < 3; i++) {
        c.fillStyle = `rgba(${70 - i * 12},${66 - i * 12},${58 - i * 10},1)`;
        c.fillRect(30 - i * 10, 12 + i * 30, w - 60 + i * 20, 28);
      }
    } else if (!img && room.icon) {
      // 房間小圖示（淡淡的，在中間偏下）
      c.globalAlpha = 0.7;
      c.font = `110px ${emo}`;
      c.textAlign = "center";
      c.textBaseline = "middle";
      c.shadowColor = "rgba(0,0,0,.8)";
      c.shadowBlur = 16;
      c.fillText(room.icon, w / 2, h / 2 + 22);
      c.shadowBlur = 0;
      c.globalAlpha = 1;
    }
    if (!img && room.art === "frontdoor") {
      c.fillStyle = "rgba(25,12,6,.95)";
      c.fillRect(w / 2 - 54, h - 34, 108, 24);
      c.strokeStyle = "rgba(200,150,80,.8)";
      c.lineWidth = 3;
      c.strokeRect(w / 2 - 54, h - 34, 108, 24);
    }
    // 角落：抽牌符號（右上）、升降機（右下）
    const badge = (x, y, txt, font, bg) => {
      c.fillStyle = bg;
      c.beginPath();
      c.arc(x, y, 22, 0, 7);
      c.fill();
      c.font = font;
      c.textAlign = "center";
      c.textBaseline = "middle";
      c.fillStyle = "#f3e2b8";
      c.fillText(txt, x, y + 2);
    };
    if (room.symbol) badge(w - 34, 34, SYMBOL_ICON[room.symbol], `26px ${emo}`, "rgba(0,0,0,.6)");
    if (room.elevator) badge(w - 34, h - 34, "⇅", "900 28px Outfit, sans-serif", "rgba(120,80,10,.8)");
    c.strokeStyle = "rgba(0,0,0,.65)";
    c.lineWidth = 10;
    c.strokeRect(5, 5, w - 10, h - 10);
    c.fillStyle = st.ink;
    c.font = "900 30px 'PingFang TC','Noto Sans TC','Microsoft JhengHei',sans-serif";
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.shadowColor = "#000";
    c.shadowBlur = 8;
    c.fillText(room.name, w / 2, 44, w - 90);
    c.shadowBlur = 0;
  }
  function roomTexture(room, floor, rot) {
    const k = room.img ? 2 : 1; // 有圖片：用 512 的畫布，圖才清楚
    const draw = (c, im) => {
      c.setTransform(k, 0, 0, k, 0, 0);
      paintRoom(c, 256, 256, room, floor, im, rot);
    };
    const tex = textCanvas(256 * k, 256 * k, (c) => draw(c, null));
    if (room.img) {
      let im = roomImgs[room.img];
      if (!im) {
        im = roomImgs[room.img] = new Image();
        im.src = room.img;
      }
      const apply = () => {
        draw(tex.image.getContext("2d"), im);
        tex.needsUpdate = true;
      };
      if (im.complete && im.naturalWidth) apply();
      else im.addEventListener("load", apply, { once: true });
    }
    return tex;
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
      // 門的光：先衝亮再回到平常
      const boost = 1 + 1.4 * Math.sin(Math.PI * Math.min(1, a * 1.3));
      for (const m of tl.grp.userData.spills || []) m.userData.alpha = m.userData.base * boost;
      if (a >= 1) tl.born = 0;
    }
    if (W.pendingGrp) {
      const s = 0.55 + 0.45 * Math.abs(Math.sin(time * 3));
      W.pendingGrp.userData.top.material.emissive.setRGB(0.16 * s, 0.09 * s, 0.02 * s);
      for (const m of W.pendingGrp.userData.spills || []) m.userData.alpha = m.userData.base * (0.8 + 0.9 * s);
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
    const S = CELL * 0.98;
    const fadeable = (m, alpha) => {
      m.userData.fadeable = true;
      if (alpha != null) m.userData.alpha = alpha;
      return m;
    };
    const top = new T.MeshLambertMaterial({ map: roomTexture(room, floor, rot), transparent: true });
    const side = new T.MeshLambertMaterial({ color: 0x1a1210, transparent: true });
    const slab = fadeable(new T.Mesh(new T.BoxGeometry(S, 0.14, S), [side, side, top, side, side, side]));
    slab.receiveShadow = true;
    // 地板貼圖不跟著轉（字才讀得懂），門的位置看牆
    grp.add(slab);
    grp.userData.top = { material: top };
    top.emissive = new T.Color(0, 0, 0);
    const doors = rotDoors(room.doors, rot);
    const shut = (opts && opts.shut) || [0, 0, 0, 0]; // 門對到牆（隔壁那面沒門）：畫關著、不透光
    const wallMat = new T.MeshLambertMaterial({ color: 0x2a1d18, transparent: true });
    const doorMat = new T.MeshLambertMaterial({ color: 0x5a3520, transparent: true });
    const H = 0.5;
    const TH = 0.1;
    const gap = 0.62;
    const outdoor = room.outdoor;
    const winSide = room.windows ? [0, 3, 1, 2].find((d) => !doors[d]) : undefined; // 窗戶畫在第一面沒有門的牆
    for (let d = 0; d < 4 && !outdoor; d++) {
      const horiz = d === 0 || d === 2;
      const off = (S / 2 - TH / 2) * (d === 0 || d === 3 ? -1 : 1);
      if (d === winSide) {
        const win = fadeable(new T.Mesh(new T.BoxGeometry(horiz ? 0.7 : TH * 1.3, 0.26, horiz ? TH * 1.3 : 0.7), new T.MeshBasicMaterial({ color: 0x9fc4ff, transparent: true })), 0.85);
        win.position.set(horiz ? 0 : off, H * 0.62 + 0.07, horiz ? off : 0);
        win.userData.noPick = true;
        grp.add(win);
      }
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
        if (shut[d]) {
          const panel = fadeable(new T.Mesh(new T.BoxGeometry(horiz ? gap : TH * 0.6, H * 0.92, horiz ? TH * 0.6 : gap), doorMat));
          panel.position.set(horiz ? 0 : off, (H * 0.92) / 2 + 0.07, horiz ? off : 0);
          grp.add(panel);
        }
      }
    }
    // 上鎖的門：門口一個鎖（點一下拿掉）
    const locks = (opts && opts.locks) || null;
    for (let d = 0; d < 4 && locks; d++) {
      if (!locks[d]) continue;
      const horiz = d === 0 || d === 2;
      const off = (S / 2 - TH / 2) * (d === 0 || d === 3 ? -1 : 1);
      const lk = fadeable(new T.Mesh(new T.BoxGeometry(0.34, 0.34, 0.34), new T.MeshBasicMaterial({ map: lockTex(), transparent: true })));
      lk.position.set(horiz ? 0 : off, 0.42, horiz ? off : 0);
      lk.userData.lock = { dir: d };
      grp.add(lk);
    }
    // 門透出來的光：門外地上一片漸淡的光＋門口一道光幕（放下新房間時先亮一下）
    const glow = FLOOR_STYLE[floor].glow;
    const tex = lightTex();
    grp.userData.spills = [];
    for (let d = 0; d < 4; d++) {
      if (!doors[d] || shut[d] || outdoor || (locks && locks[d])) continue;
      const [dx, dz] = DIRS[d];
      const ang = Math.atan2(dx, dz);
      const spill = fadeable(
        new T.Mesh(new T.PlaneGeometry(gap * 1.9, 1.1), new T.MeshBasicMaterial({ map: tex, color: glow, transparent: true, depthWrite: false, blending: T.AdditiveBlending })),
        0.8
      );
      spill.rotation.order = "YXZ";
      spill.rotation.set(-Math.PI / 2, ang, 0);
      spill.position.set(dx * (S / 2 + 0.55), 0.09, dz * (S / 2 + 0.55));
      spill.userData.base = 0.8;
      const curtain = fadeable(
        new T.Mesh(new T.PlaneGeometry(gap, H), new T.MeshBasicMaterial({ map: tex, color: glow, transparent: true, depthWrite: false, side: T.DoubleSide, blending: T.AdditiveBlending })),
        0.35
      );
      curtain.rotation.y = ang;
      curtain.rotation.z = Math.PI; // 亮的一邊在地上
      curtain.position.set(dx * (S / 2 - TH / 2), H / 2 + 0.07, dz * (S / 2 - TH / 2));
      curtain.userData.base = 0.35;
      spill.userData.noPick = curtain.userData.noPick = true; // 光不擋點擊（門外的「?」在光底下）
      grp.add(spill, curtain);
      grp.userData.spills.push(spill, curtain);
    }
    if (opts && opts.pending) top.emissive = new T.Color(0.15, 0.09, 0.02);
    return grp;
  }
  let lockTexC = null;
  function lockTex() {
    if (lockTexC) return lockTexC;
    lockTexC = textCanvas(128, 128, (c) => {
      c.fillStyle = "#2a1a10";
      c.fillRect(0, 0, 128, 128);
      c.font = "92px 'Apple Color Emoji','Segoe UI Emoji','Noto Color Emoji',sans-serif";
      c.textAlign = "center";
      c.textBaseline = "middle";
      c.fillText("🔒", 64, 70);
    });
    return lockTexC;
  }
  // 房間相連的牌子：「↔ 門廳」「↓ 下臺階」（跨樓層加樓層名）
  function linkSprite(text) {
    const tex = textCanvas(512, 96, (c) => {
      c.fillStyle = "rgba(20,12,8,.85)";
      c.beginPath();
      c.roundRect(6, 10, 500, 76, 38);
      c.fill();
      c.strokeStyle = "rgba(160,220,140,.9)";
      c.lineWidth = 4;
      c.stroke();
      c.fillStyle = "#d9f2c8";
      c.font = "900 44px 'PingFang TC','Noto Sans TC','Microsoft JhengHei',sans-serif";
      c.textAlign = "center";
      c.textBaseline = "middle";
      c.fillText(text, 256, 50, 480);
    });
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
    sp.scale.set(1.25, 0.235, 1);
    sp.userData.fadeable = true;
    return sp;
  }
  let lightTexC = null;
  function lightTex() {
    if (lightTexC) return lightTexC;
    lightTexC = textCanvas(128, 128, (c, w, h) => {
      // 上緣（門那邊）最亮，往下、往兩邊漸淡
      const v = c.createLinearGradient(0, 0, 0, h);
      v.addColorStop(0, "rgba(255,255,255,1)");
      v.addColorStop(0.35, "rgba(255,255,255,.45)");
      v.addColorStop(1, "rgba(255,255,255,0)");
      c.fillStyle = v;
      c.fillRect(0, 0, w, h);
      c.globalCompositeOperation = "destination-in";
      const hz = c.createLinearGradient(0, 0, w, 0);
      hz.addColorStop(0, "rgba(0,0,0,0)");
      hz.addColorStop(0.3, "rgba(0,0,0,1)");
      hz.addColorStop(0.7, "rgba(0,0,0,1)");
      hz.addColorStop(1, "rgba(0,0,0,0)");
      c.fillStyle = hz;
      c.fillRect(0, 0, w, h);
    });
    return lightTexC;
  }

  function cellPos(x, y) {
    return [x * CELL, y * CELL];
  }

  // 這格每個方向的門是不是「關著」：隔壁已有房間，但那面沒有門
  function shutDoors(g, floor, x, y, rot, roomId) {
    const doors = rotDoors(g.defs.rooms[roomId].doors, rot);
    return doors.map((has, d) => {
      if (!has) return 0;
      const nt = g.tiles[keyOf(floor, x + DIRS[d][0], y + DIRS[d][1])];
      if (!nt) return 0;
      return rotDoors(g.defs.rooms[nt.roomId].doors, nt.rot)[(d + 2) % 4] ? 0 : 1;
    });
  }

  function syncScene(g, first) {
    if (!W || !g || !g.tiles) return;
    const T = THREE;
    // 房間
    const seen = new Set();
    for (const [k, tl] of Object.entries(g.tiles)) {
      seen.add(k);
      const cur = W.tiles.get(k);
      const shut = shutDoors(g, tl.floor, tl.x, tl.y, tl.rot, tl.roomId);
      const shutSig = shut.join("") + "|" + (tl.locks ? tl.locks.join("") : "");
      if (cur && cur.rot === tl.rot && cur.roomId === tl.roomId && cur.shutSig === shutSig) continue;
      if (cur) W.floors[cur.floor].remove(cur.grp);
      const room = g.defs.rooms[tl.roomId];
      const grp = makeTile(room, tl.floor, tl.rot, { shut, locks: tl.locks || null });
      const [px, pz] = cellPos(tl.x, tl.y);
      grp.position.set(px, 0, pz);
      grp.traverse((m) => (m.userData.key = k));
      W.floors[tl.floor].add(grp);
      const born = !first && W.lastTileN != null && tl.n > W.lastTileN ? performance.now() : 0;
      W.tiles.set(k, { grp, floor: tl.floor, rot: tl.rot, roomId: tl.roomId, shutSig, top: grp.userData.top, born });
    }
    for (const [k, cur] of [...W.tiles]) {
      if (seen.has(k)) continue;
      W.floors[cur.floor].remove(cur.grp);
      W.tiles.delete(k);
    }
    W.lastTileN = Object.values(g.tiles).reduce((m, x) => Math.max(m, x.n), 0);

    // 房間相連的牌子（地下樓梯↔門廳、煤滑槽→下臺階、隱藏通道、植物↔樹屋…）
    for (const sp of W.linkSprites || []) sp.parent && sp.parent.remove(sp);
    W.linkSprites = [];
    const perTile = {};
    const addLink = (at, to, arrow) => {
      const a = parseKey(at);
      const b = parseKey(to);
      const r = roomOf(g, to);
      if (!r) return;
      (perTile[at] = perTile[at] || []).push(`${arrow} ${r.name}${a.floor !== b.floor ? " · " + floorName(b.floor) : ""}`);
    };
    for (const l of g.links || []) {
      addLink(l.a, l.b, l.oneway ? "➜" : "↔");
      if (!l.oneway) addLink(l.b, l.a, "↔");
    }
    for (const [k, list] of Object.entries(perTile)) {
      const { floor, x, y } = parseKey(k);
      const [px, pz] = cellPos(x, y);
      [...new Set(list)].forEach((txt, i) => {
        const sp = linkSprite(txt);
        sp.position.set(px, 1.0 + i * 0.27, pz);
        W.floors[floor].add(sp);
        W.linkSprites.push(sp);
      });
    }

    // 正在放的房間
    if (W.pendingGrp) {
      W.pendingGrp.parent.remove(W.pendingGrp);
      W.pendingGrp = null;
    }
    const p = g.pending;
    if (p) {
      const grp = makeTile(g.defs.rooms[p.roomId], p.floor, p.rot, { pending: true, shut: shutDoors(g, p.floor, p.x, p.y, p.rot, p.roomId) });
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
        // 拖到「?」開房：放下前棋子先站在浮起來的新房間上
        const pt = g.pending && g.pending.tok && g.pending.tok.id === tk.id ? g.pending : null;
        if (pt) {
          const [qx, qz] = cellPos(pt.x, pt.y);
          grp.userData.home = [qx, 0.33, qz + 0.15];
          if (grp.parent !== W.floors[pt.floor]) {
            grp.parent.remove(grp);
            W.floors[pt.floor].add(grp);
          }
        }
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
      W.want = { dist: Math.max(7.2, b.span * 1.05), tx: b.cx, ty: FLOOR_ORDER.indexOf(W.focus) * FLOOR_GAP, tz: b.cz };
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
      grp.traverse((m) => m.isMesh && !m.userData.noPick && objs.push(m));
    }
    const hits = W.ray.intersectObjects(objs, false);
    let tok = null, tile = null, ghost = null, pend = false, lock = null;
    for (const h of hits) {
      const u = h.object.userData;
      if (u.lock && u.key) {
        lock = { key: u.key, dir: u.lock.dir };
        break;
      }
      if (!tok && u.tokenId) tok = u.tokenId;
      if (!ghost && u.ghost) ghost = u;
      if (!tile && u.key) tile = u.key;
      if (u.pending) pend = true;
      if (tok || ghost || tile) break;
    }
    return { tok, tile, ghost, pend, lock };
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
      // 長按：房間＝放標記；棋子＝「移到…」；門外的「?」＝指定房間
      const lpKind = hit.tok ? "tok" : hit.ghost ? "ghost" : hit.tile && gRef && gRef.tiles[hit.tile] ? "tile" : null;
      if (lpKind && !(gRef && gRef.pending)) {
        lpTimer = setTimeout(() => {
          if (!down || down.moved) return;
          const r = W.host.getBoundingClientRect();
          menu = { kind: lpKind, key: hit.tile, tok: hit.tok, ghost: hit.ghost, x: Math.min(e.clientX - r.left, r.width - 280), y: Math.min(e.clientY - r.top, r.height - 380) };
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
          if (tk) W.drag = { id: tk.id, floor: parseKey(tk.key).floor, from: tk.key, over: null, ghost: null, hero: tk.kind === "hero" };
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
          // 拖到門外的「?」上：放開就走過去開房（只限英雄棋子）
          const gh = W.drag.hero && !W.drag.over ? W.ghosts.find((m) => m.userData.x === fp.gx && m.userData.y === fp.gy) : null;
          W.drag.ghost = gh ? gh.userData : null;
          for (const m of W.ghosts) m.material.opacity = m === gh ? 0.95 : 0.4;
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
        if (dr.ghost) {
          const q = dr.ghost;
          ctxRef.cmd("game", { type: "explore", data: { floor: q.floor, x: q.x, y: q.y, fromKey: q.fromKey, tokenId: dr.id } });
        } else if (dr.over && dr.over !== dr.from) {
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
    if (hit.lock) {
      ctxRef.cmd("game", { type: "unlock", data: hit.lock });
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
    const to = dr.over || (dr.ghost && dr.ghost.fromKey);
    if (!tk || !to || tk.speed == null) {
      el.classList.add("hidden");
      return;
    }
    const add = distance(g, dr.from, to) + (dr.over ? 0 : 1);
    const total = tk.moved + add;
    const r = W.host.getBoundingClientRect();
    el.classList.remove("hidden");
    el.classList.toggle("over", total > tk.speed);
    el.style.left = e.clientX - r.left + 18 + "px";
    el.style.top = e.clientY - r.top - 40 + "px";
    el.innerHTML = `${dr.over ? esc(roomOf(g, dr.over).name) : t("hh.newRoom")}<br><b class="num">${total} / ${tk.speed}</b>`;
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
    const lk = (g.links || []).find((l) => (l.a === from && l.b === to) || (!l.oneway && l.b === from && l.a === to));
    if (lk) return lk.cost || 1;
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
    const rerender = () => (g.phase === "pick" ? updatePick(g, ctxRef) : ctxRef.isBoard ? board.update(g, ctxRef) : update(g, ctxRef));
    if (a !== "hmenu" && a !== "plat" && hmenuOpen && el.closest("#hhHMenu")) hmenuOpen = false; // 選單裡按了東西就收起來
    switch (a) {
      case "setOpen":
        setOpen = true;
        return renderSetM(g);
      case "setClose":
        if (el.id === "hhSetM" && e.target !== el) return;
        setOpen = false;
        return renderSetM(g);
      case "drawer":
        drawerOpen = !drawerOpen;
        return renderBoard(g, ctxRef);
      case "diceOpen":
        diceMOpen = true;
        return renderDiceM(g);
      case "diceClose":
        if (el.id === "hhDiceM" && e.target !== el) return;
        diceMOpen = false;
        return renderDiceM(g);
      case "diceN":
        diceMN = Number(el.dataset.n);
        return renderDiceM(g);
      case "diceRoll":
        diceMOpen = false;
        renderDiceM(g);
        return cmd("dice", { n: diceMN });
      case "pickFlip":
        pickFlip[el.dataset.card] = el.dataset.id;
        return updatePick(g, ctxRef);
      case "seatOpen":
        seatOpen = true;
        seatDraft = null;
        hmenuOpen = false;
        return rerender();
      case "seatClose":
        seatOpen = false;
        seatDraft = null;
        return rerender();
      case "seatReset":
        seatDraft = g.joinOrder ? g.joinOrder.filter((id) => pl(g, id)) : g.players.map((p) => p.id);
        return renderSeat(g);
      case "seatDone":
        if (seatDraft) cmd("seats", { order: seatDraft });
        seatOpen = false;
        seatDraft = null;
        return rerender();
      case "randomFirst":
        if (seatDraft) cmd("seats", { order: seatDraft });
        seatDraft = null;
        return cmd("randomFirst");
      case "hmenu":
        hmenuOpen = el.dataset.action ? false : !hmenuOpen;
        return rerender();
      case "plat": {
        const b = document.getElementById(el.dataset.id);
        if (b) b.click();
        hmenuOpen = false;
        return setTimeout(rerender, 50);
      }
      case "m3":
        modal3 = el.dataset.m;
        hmenuOpen = false;
        return rerender();
      case "m3close":
        if (el.id === "hhModal3" && e.target !== el) return; // 點彈窗裡面不關
        modal3 = null;
        return rerender();
      case "rulesTab":
        rulesTab = el.dataset.k;
        return renderModal3(g, ctxRef);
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
        if (a === "closeSuggest") pickTrs = null;
        return cmd(a);
      case "undo":
        return cmd("undo");
      case "counter":
        return cmd("counter", { op: el.dataset.op, n: el.dataset.n != null ? Number(el.dataset.n) : undefined });
      case "draw":
        ctxRef.speech.unlock();
        drawerOpen = false;
        return cmd("draw", { type: el.dataset.type });
      case "replay": {
        const c = g.card && g.defs.cards[g.card.id];
        if (c) say(ctxRef, t("hh.sayCard", { name: c.name, text: speakText(c) }), "story", c.audio);
        return;
      }
      case "cardTap":
        return cardTap();
      case "logOpen":
        logOpen = true;
        return rerender();
      case "logClose":
        if (a === "logClose" && el.id === "hhLogD" && e.target !== el) return; // 點抽屜裡面不關
        logOpen = false;
        return renderBP(g, ctxRef);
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
      case "stepTo":
        return cmd("move", { tokenId: el.dataset.tok, key: el.dataset.key });
      case "moveTo": {
        const id = menu && menu.tok;
        menu = null;
        renderMenu(g);
        if (id) cmd("move", { tokenId: id, key: el.dataset.key });
        return;
      }
      case "pickRoom": {
        const q = menu && menu.ghost;
        menu = null;
        renderMenu(g);
        if (q) cmd("explore", { floor: q.floor, x: q.x, y: q.y, fromKey: q.fromKey, roomId: el.dataset.id });
        return;
      }
      case "setupPlace":
        return cmd("setupPlace", { i: Number(el.dataset.i) });
      case "addMarker": {
        const k = menu && menu.key;
        menu = null;
        renderMenu(g);
        if (k) cmd("marker", { key: k, typeId: el.dataset.type });
        return;
      }
      case "hauntTotal":
        return cmd("hauntRoll", { total: Number(el.dataset.n) });
      case "hauntSel":
        return cmd("hauntRoll", { total: hcSel });
      case "hsel": {
        hcSel = Number(el.dataset.n);
        return renderOverlay(g, ctxRef);
      }
      case "hauntRoll":
        return cmd("hauntRoll", {});
      case "suggest":
        pickTrs = null;
        return cmd("suggest", {});
      case "pickTraitor": {
        const h = g.suggestion && g.defs.haunts.find((x) => x.no === g.suggestion.no);
        if (!h) return;
        const cur = curTraitors(g).slice();
        const id = el.dataset.pid;
        if (MULTI.includes(h.traitor.rule)) pickTrs = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id];
        else pickTrs = [id];
        return renderOverlay(g, ctxRef);
      }
      case "startHaunt":
        ctxRef.speech.unlock();
        cmd("startHaunt", { no: Number(el.dataset.no), traitor: g.suggestion ? curTraitors(g) : [] });
        pickTrs = null;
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
      return bpHtml();
    },
    enter(g, ctx) {
      ctxRef = ctx;
      gRef = g;
    },
    update(g, ctx) {
      ctxRef = ctx;
      gRef = g;
      document.body.classList.remove("hh-haunt-on");
      if (g.phase === "pick") return updatePick(g, ctx);
      if (g.phase === "final") return;
      renderBP(g, ctx);
      renderTools(g);
      renderHostMenu(g, ctx);
      renderSetM(g);
      renderDiceM(g);
      renderModal3(g, ctx);
      renderOverlay(g, ctx);
      effects(g, ctx);
    },
  };

  PG.games["hillhouse:screen"] = { key, html, enter, update, speak, nextLabel, board, _proj };
})();
