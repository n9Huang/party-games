// 山中小屋桌遊輔助：手機畫面。由 play.js 在遊戲開始時才載入，登記到 PG.games["hillhouse:play"]。
// 誰受傷誰按：選角色 → 自己的四項數值、骰子、手上的物品和預兆；鬼魂後多一個「劇本」分頁（只有自己看得到）。
(function () {
  const { esc, t } = PG;
  const tp = (pre, k, vars) => t(pre + k, vars);
  const STATS = ["spd", "mgt", "san", "kno"];
  const STAT_ICON = { spd: "🏃", mgt: "💪", san: "🧠", kno: "📖" };
  const SYMBOL_ICON = { event: "🌀", omen: "💀", item: "🗝️" };
  const DIRS = [[0, -1], [1, 0], [0, 1], [-1, 0]];
  let tab = "me";
  let purpose = "check";
  let nDice = 4;
  let giveFor = null; // 正在選「給誰」的牌
  let openCard = null;
  let lastErr = null;

  const meP = (g, ctx) => (g.players || []).find((p) => p.id === ctx.state.me.id) || null;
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
  const parseKey = (k) => {
    const [floor, x, y] = String(k).split(":");
    return { floor, x: Number(x), y: Number(y) };
  };
  const rotDoors = (doors, rot) => {
    const out = [0, 0, 0, 0];
    for (let d = 0; d < 4; d++) out[(d + rot) % 4] = doors[d] ? 1 : 0;
    return out;
  };

  function key(g, ctx) {
    const me = meP(g, ctx);
    return JSON.stringify([
      g.phase, tab, purpose, nDice, giveFor, openCard, g.paused, g.inGame, g.turnPid,
      me && [me.charId, me.stats, me.cards, me.dead, me.key],
      g.phase === "pick" ? g.players.map((p) => p.charId) : null,
      tab === "all" ? g.players.map((p) => [p.stats, p.cards, p.dead, p.key]) : null,
      tab === "me" ? Object.keys(g.tiles).length : null,
      g.myCard && g.myCard.n, g.script && g.script.sections.map((s) => s.revealed), g.dice && g.dice.seq,
      g.tokens.filter((x) => x.kind === "monster" && x.controller === ctx.state.me.id).map((x) => [x.id, x.stats, x.revealed, x.count]),
      g.canUndo, g.winner,
    ]);
  }

  function view(g, ctx) {
    const me = meP(g, ctx);
    const ch = charOf(g, me);
    const right = ch ? `<span class="pill hh-ph-ch" style="--c:${ch.color}">${esc(ch.icon)} ${esc(ch.name)}</span>` : "";
    const top = ctx.meBar(right);
    const side = g.script;
    const style = side ? `style="--side:${side.color}"` : "";
    if (g.phase === "pick") return `${top}<div class="ph-main hh-ph" ${style}>${pickView(g, ctx, me)}</div>${ctx.pausedHtml(g)}`;
    if (g.phase === "final") return `${top}<div class="ph-main hh-ph">${finalView(g)}${ctx.reactCard(true)}</div>`;
    if (!g.inGame || !me) {
      return `${top}<div class="ph-main hh-ph"><div class="card stage-card wait-card"><div class="huge">🏚️</div>
        <div class="big-text">${t("hh.ph.watch")}</div><div class="muted">${t("hh.ph.watchDesc")}</div></div></div>`;
    }
    let body = "";
    if (tab === "dice") body = diceView(g, ctx, me);
    else if (tab === "cards") body = cardsView(g, ctx, me);
    else if (tab === "script" && side) body = scriptView(g, ctx);
    else if (tab === "all") body = allView(g);
    else body = meView(g, ctx, me);
    const tabs = [["me", "🧍", t("hh.ph.tabMe")], ["dice", "🎲", t("hh.ph.tabDice")], ["cards", "🎴", t("hh.ph.tabCards", { n: me.cards.length })]];
    if (side) tabs.push(["script", "📜", t("hh.ph.tabScript")]);
    tabs.push(["all", "👥", t("hh.ph.tabAll")]);
    return `${top}<div class="ph-main hh-ph ${side ? "haunted" : ""}" ${style}>${body}</div>
      <div class="ph-foot hh-tabs">${tabs.map(([id, ic, lb]) => `<button class="hh-tab ${tab === id ? "on" : ""}" data-hp="tab" data-tab="${id}"><span>${ic}</span>${lb}</button>`).join("")}</div>
      ${g.myCard ? myCardView(g) : ""}${ctx.pausedHtml(g)}`;
  }

  function pickView(g, ctx, me) {
    const owner = {};
    for (const p of g.players) if (p.charId) owner[p.charId] = p;
    return `<div class="hh-ph-h">${t("hh.ph.pickTitle")}</div>
      <div class="hh-ph-chars">${Object.entries(g.defs.chars)
        .map(([id, c]) => {
          const p = owner[id];
          const mine = me && me.charId === id;
          return `<button class="hh-ph-char ${mine ? "is-selected" : ""}" style="--c:${c.color}" data-hp="pick" data-id="${esc(id)}" ${p && !mine ? "disabled" : ""}>
            <span class="ic">${esc(c.icon)}</span><span class="nm">${esc(c.name)}</span>
            <span class="muted">${esc(c.desc)}</span>
            <span class="st">${STATS.map((s) => `${STAT_ICON[s]}${c.stats[s][c.start[s]]}`).join(" ")}</span>
            ${p && !mine ? `<span class="who">${esc(p.avatar)} ${esc(pName(p))}</span>` : mine ? `<span class="who">✓ ${t("hh.ph.mine")}</span>` : ""}
          </button>`;
        })
        .join("")}</div>
      <div class="muted hh-ph-tip">${t("hh.ph.pickTip")}</div>`;
  }

  // 我的狀態：回合、位置、小地圖、四項數值
  function meView(g, ctx, me) {
    const ch = charOf(g, me);
    const cur = pl(g, g.turnPid);
    const mine = g.turnPid === me.id;
    const room = me.key && g.tiles[me.key] ? g.defs.rooms[g.tiles[me.key].roomId] : null;
    const hero = g.tokens.find((x) => x.id === me.tokenId);
    return `<div class="hh-ph-turn ${mine ? "mine" : ""}">${mine ? t("hh.ph.yourTurn") : t("hh.ph.turnOf", { name: esc(pName(cur)) })}
        ${mine && hero && hero.speed != null ? `<span class="hh-ph-moved ${hero.moved > hero.speed ? "over" : ""}">${t("hh.movedOf", { n: hero.moved, s: hero.speed })}</span>` : ""}</div>
      ${me.dead ? `<div class="hh-ph-dead">💀 ${t("hh.ph.dead")}</div>` : ""}
      <div class="hh-ph-loc">📍 ${room ? `<b>${esc(room.name)}</b> · ${tp("hh.floor.", parseKey(me.key).floor)}` : "-"}</div>
      ${miniMap(g, me)}
      <div class="hh-stats">${STATS.map((s) => statRow(g, me, ch, s)).join("")}</div>
      <button class="btn ghost small hh-ph-undo" data-hp="undo" ${g.canUndo ? "" : "disabled"}>↶ ${t("hh.undo")}</button>`;
  }
  function statRow(g, me, ch, s) {
    const i = me.stats[s];
    const track = ch.stats[s];
    return `<div class="hh-stat ${i <= 1 ? "low" : ""}">
      <div class="hh-stat-h">${STAT_ICON[s]} ${tp("hh.stat.", s)} <b class="num">${i < 0 ? "💀" : track[i]}</b></div>
      <div class="hh-track">${i < 0 ? `<span class="on skull">💀</span>` : `<span class="skull">💀</span>`}${track.map((v, k) => `<span class="${k === i ? "on" : ""} ${k === ch.start[s] ? "start" : ""}">${v}</span>`).join("")}</div>
      <div class="hh-stat-btns"><button class="hh-pm" data-hp="stat" data-st="${s}" data-d="-1">−</button><button class="hh-pm plus" data-hp="stat" data-st="${s}" data-d="1">+</button></div>
    </div>`;
  }
  // 小地圖：自己這一層的房間（點不到，只看）
  function miniMap(g, me) {
    if (!me.key) return "";
    const fl = parseKey(me.key).floor;
    const tiles = Object.entries(g.tiles).filter(([k]) => k.startsWith(fl + ":"));
    if (!tiles.length) return "";
    const xs = tiles.map(([, v]) => v.x);
    const ys = tiles.map(([, v]) => v.y);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    const w = x1 - x0 + 1;
    const h = y1 - y0 + 1;
    const cell = Math.max(16, Math.min(44, Math.floor(300 / Math.max(w, h))));
    const people = {};
    for (const p of g.players) if (p.key) (people[p.key] = people[p.key] || []).push(p);
    return `<div class="hh-mini" style="width:${w * cell}px;height:${h * cell}px">${tiles
      .map(([k, tl]) => {
        const r = g.defs.rooms[tl.roomId];
        const d = rotDoors(r.doors, tl.rot);
        const here = people[k] || [];
        return `<div class="hh-mini-t ${k === me.key ? "me" : ""}" style="left:${(tl.x - x0) * cell}px;top:${(tl.y - y0) * cell}px;width:${cell}px;height:${cell}px" title="${esc(r.name)}">
          ${DIRS.map((_, i) => (d[i] ? `<i class="dr d${i}"></i>` : "")).join("")}${here.map((p) => `<b>${esc(charOf(g, p) ? charOf(g, p).icon : p.avatar)}</b>`).join("")}</div>`;
      })
      .join("")}</div>`;
  }

  function diceView(g, ctx, me) {
    const d = g.dice;
    const by = d && pl(g, d.by);
    return `<div class="hh-ph-h">${t("hh.ph.diceTitle")}</div>
      <div class="chip-row hh-purpose">${["attack", "check", "haunt", "other"].map((p) => `<button class="chip ${purpose === p ? "is-selected" : ""}" data-hp="purpose" data-p="${p}">${tp("hh.dice.", p)}</button>`).join("")}</div>
      <div class="hh-ph-lbl">${t("hh.ph.diceTotal")}</div>
      <div class="hh-totals">${Array.from({ length: 17 }, (_, i) => `<button class="hh-tot" data-hp="total" data-n="${i}">${i}</button>`).join("")}</div>
      <div class="hh-ph-lbl">${t("hh.ph.diceRoll")}</div>
      <div class="chip-row">${[1, 2, 3, 4, 5, 6, 7, 8].map((n) => `<button class="chip ${nDice === n ? "is-selected" : ""}" data-hp="nDice" data-n="${n}">${n}</button>`).join("")}</div>
      <button class="btn big blue hh-roll" data-hp="roll">🎲 ${t("hh.rollForMe", { n: nDice })}</button>
      ${d ? `<div class="hh-last ${d.seq ? "pop" : ""}">${by ? `${esc(by.avatar)} ${esc(pName(by))} · ` : ""}${tp("hh.dice.", d.purpose)} <b class="num">${d.total}</b>
        ${d.faces ? `<div>${d.faces.map((f) => `<span class="hh-die">${f}</span>`).join("")}</div>` : ""}</div>` : ""}`;
  }

  function cardsView(g, ctx, me) {
    if (!me.cards.length) return `<div class="card wait-card"><div class="huge">🎴</div><div class="muted">${t("hh.ph.noCards")}</div></div>`;
    return `<div class="hh-ph-h">${t("hh.ph.myCards")}</div>${me.cards
      .map((id) => {
        const c = g.defs.cards[id];
        if (!c) return "";
        const giving = giveFor === id;
        return `<div class="hh-ph-card ${c.type}">
          <div class="hh-ph-card-h">${SYMBOL_ICON[c.type]} <b>${esc(c.name)}</b> <span class="muted">${tp("hh.cardType.", c.type)}</span></div>
          ${cardBody(c, "hh-ph-card-t")}
          ${giving
            ? `<div class="hh-give">${g.players.filter((p) => p.id !== me.id).map((p) => `<button class="chip" data-hp="give" data-id="${esc(id)}" data-to="${p.id}">${esc(p.avatar)} ${esc(pName(p))}</button>`).join("")}
                <button class="chip danger" data-hp="give" data-id="${esc(id)}" data-to="">🗑 ${t("hh.ph.drop")}</button><button class="chip" data-hp="giveCancel">✕</button></div>`
            : `<button class="btn small ghost" data-hp="giveOpen" data-id="${esc(id)}">${t("hh.ph.giveOrDrop")}</button>`}
        </div>`;
      })
      .join("")}`;
  }

  function scriptView(g, ctx) {
    const s = g.script;
    const mates = (s.mates || []).map((id) => pl(g, id)).filter(Boolean);
    const mons = g.tokens.filter((x) => x.kind === "monster" && x.controller === ctx.state.me.id);
    const h = g.defs.haunts.find((x) => x.no === (g.haunt && g.haunt.no));
    return `<div class="hh-script-h"><div class="muted">${h ? t("hh.hauntNo", { no: h.no, name: esc(h.name) }) : ""}</div>
        <div class="hh-side-nm">${esc(s.name)}</div>
        ${mates.length ? `<div class="muted">${t("hh.ph.mates", { names: mates.map((p) => esc(pName(p))).join(", ") })}</div>` : ""}
        <div class="hh-secret">🤫 ${t("hh.ph.secret")}</div></div>
      ${s.sections
        .map((x) => `<div class="hh-sec ${x.vis}">
          <div class="hh-sec-h"><b>${esc(x.title)}</b><span class="hh-vis">${tp("hh.vis.", x.vis)}</span>${flag(g, `#${h ? h.no : "?"} ${h ? h.name : ""} / ${s.name} / ${x.title}`)}</div>
          <div class="hh-sec-t">${esc(x.text)}</div>
          ${x.vis === "reveal" ? (x.revealed ? `<div class="hh-done">✓ ${t("hh.ph.revealed")}</div>` : `<button class="btn small go" data-hp="reveal" data-i="${x.idx}">📢 ${t("hh.ph.reveal")}</button>`) : ""}
        </div>`)
        .join("")}
      ${mons.length ? `<div class="hh-ph-h">${t("hh.ph.myMonsters")}</div>${mons
        .map((m) => {
          const d = g.defs.monsters[m.typeId] || {};
          const room = g.tiles[m.key] ? g.defs.rooms[g.tiles[m.key].roomId] : null;
          return `<div class="hh-mon"><div class="hh-mon-h">${esc(d.icon || "👹")} <b>${esc(d.name || "?")}</b>${m.count > 1 ? " ×" + m.count : ""} <span class="muted">📍 ${room ? esc(room.name) : ""}</span></div>
            ${Object.entries(m.stats || {})
              .map(([k, v]) => `<div class="hh-mon-st">${STAT_ICON[k] || k} ${tp("hh.stat.", k)} <b class="num">${v}</b>
                <button class="hh-pm" data-hp="mstat" data-id="${m.id}" data-st="${k}" data-d="-1">−</button><button class="hh-pm plus" data-hp="mstat" data-id="${m.id}" data-st="${k}" data-d="1">+</button></div>`)
              .join("")}
            <button class="btn small ${m.revealed ? "secondary" : "go"}" data-hp="mreveal" data-id="${m.id}">${m.revealed ? "🙈 " + t("hh.ph.hideStats") : "📢 " + t("hh.ph.showStats")}</button></div>`;
        })
        .join("")}` : ""}`;
  }

  function allView(g) {
    return `<div class="hh-ph-h">${t("hh.ph.allTitle")}</div><div class="hh-ph-all">${g.players
      .map((p) => {
        const c = charOf(g, p);
        const room = p.key && g.tiles[p.key] ? g.defs.rooms[g.tiles[p.key].roomId] : null;
        return `<div class="hh-ph-p ${p.dead ? "dead" : ""} ${p.id === g.turnPid ? "now" : ""}" style="--c:${c ? c.color : "#555"}">
          <div><b>${p.dead ? "💀" : esc(p.avatar)} ${esc(pName(p))}</b> ${c ? `<span class="muted">${esc(c.icon)} ${esc(c.name)}</span>` : ""}</div>
          <div class="muted">${room ? "📍 " + esc(room.name) : ""}</div>
          <div class="hh-ph-st4">${STATS.map((s) => `<span class="st ${lowCls(p, s)}">${STAT_ICON[s]}<b class="num">${statVal(g, p, s) ?? "-"}</b>${hpBar(p, s)}</span>`).join("")}</div>
          ${p.cards.length ? `<div class="muted">${p.cards.map((id) => (g.defs.cards[id] ? SYMBOL_ICON[g.defs.cards[id].type] + " " + esc(g.defs.cards[id].name) : "")).join(" · ")}</div>` : ""}
        </div>`;
      })
      .join("")}</div>`;
  }

  const paras = (s) => String(s || "").split(/\n\s*\n/).map((x) => `<p>${esc(x.trim())}</p>`).join("");
  function cardBody(c, cls) {
    if (c.story == null) return `<div class="${cls}">${esc(c.text)}</div>`;
    return `<div class="hh-card-story">${paras(c.story)}</div>${c.rule ? `<div class="hh-rule"><div class="hh-rule-l">${t("hh.ruleLabel")}</div>${paras(c.rule)}</div>` : ""}`;
  }
  // 🚩 回報（只放在劇本段落）：直接開意見表單，遊戲名稱後面帶上劇本／陣營／段落
  const flag = (g, detail) => `<a class="hh-flag" href="${esc(PG.feedbackUrl(g, detail))}" target="_blank" rel="noopener" title="${t("hh.report")}">🚩</a>`;
  function myCardView(g) {
    const c = g.defs.cards[g.myCard.id];
    if (!c) return "";
    return `<div class="scrim hh-ph-scrim"><div class="hh-card hh-cab-front ${c.type} pop">
      <div class="hh-card-type">${SYMBOL_ICON[c.type]} ${tp("hh.cardType.", c.type)}</div>
      <div class="hh-card-name">${esc(c.name)}</div>
      <div class="hh-cab-div"></div>
      ${cardBody(c, "hh-card-story")}
      <div class="muted">${t(c.type === "event" ? "hh.ph.cardEvent" : "hh.ph.cardKeep")}</div>
      <button class="hh-cab-btn big" data-hp="cardDone">${t("hh.done")}</button></div></div>`;
  }

  function finalView(g) {
    return `<div class="card stage-card wait-card pop"><div class="huge">🕯️</div><div class="big-text">${t("hh.finalTitle")}</div>
      ${g.script ? `<div class="muted">${t("hh.ph.yourSide", { side: esc(g.script.name) })}</div>` : ""}
      <div class="big-text">${g.script && g.winner === g.script.sideId ? "🏆 " + t("hh.ph.youWin") : ""}</div></div>`;
  }

  function update(g, changed, ctx) {
    // 錯誤提示（伺服器放在這支手機的畫面資料）
    const en = g.err ? g.err.n : 0;
    if (lastErr === null) lastErr = en; // 剛連上：舊的錯誤不跳
    else if (en !== lastErr) {
      lastErr = en;
      PG.toast(PG.errText({ errorKey: g.err.key }));
    }
    // 鬼魂開始：震動、跳到劇本分頁（只跳一次）
    if (g.script && ctx.firstTime("hh:script:" + (g.haunt && g.haunt.seq))) {
      ctx.fx.vibrate([200, 100, 200, 100, 400]);
      tab = "script";
      ctx.rerender();
      return;
    }
    if (g.myCard && ctx.firstTime("hh:mycard:" + g.myCard.n)) ctx.fx.vibrate([40, 60, 40]);
    if (g.turnPid === ctx.state.me.id && ctx.firstTime("hh:myturn:" + g.turn)) ctx.fx.vibrate([60, 40, 60]);
  }

  function onClick(e, ctx) {
    const el = e.target.closest("[data-hp]");
    if (!el) return false;
    if (el.disabled) return true;
    const g = ctx.state && ctx.state.game;
    if (!g) return true;
    const a = el.dataset.hp;
    ctx.fx.vibrate(30);
    switch (a) {
      case "tab":
        tab = el.dataset.tab;
        giveFor = null;
        break;
      case "pick":
        ctx.send("pick", { charId: el.dataset.id });
        return true;
      case "stat":
        ctx.send("stat", { stat: el.dataset.st, delta: Number(el.dataset.d) });
        return true;
      case "undo":
        ctx.send("undo");
        return true;
      case "purpose":
        purpose = el.dataset.p;
        break;
      case "nDice":
        nDice = Number(el.dataset.n);
        break;
      case "total":
        ctx.send("dice", { total: Number(el.dataset.n), purpose });
        return true;
      case "roll":
        ctx.send("dice", { n: nDice, purpose });
        return true;
      case "giveOpen":
        giveFor = el.dataset.id;
        break;
      case "giveCancel":
        giveFor = null;
        break;
      case "give":
        ctx.send("give", { cardId: el.dataset.id, to: el.dataset.to || null });
        giveFor = null;
        break;
      case "cardDone":
        ctx.send("cardDone");
        return true;
      case "reveal":
        ctx.send("reveal", { idx: Number(el.dataset.i) });
        return true;
      case "mstat":
        ctx.send("monsterStat", { tokenId: el.dataset.id, stat: el.dataset.st, delta: Number(el.dataset.d) });
        return true;
      case "mreveal":
        ctx.send("reveal", { kind: "monster", tokenId: el.dataset.id });
        return true;
      default:
        return true;
    }
    ctx.rerender();
    return true;
  }

  PG.games["hillhouse:play"] = { key, view, update, onClick };
})();
