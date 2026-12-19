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
  let swapFor = null; // 洗衣房：正在選要從棄牌堆換哪張
  let openCard = null;
  let lastErr = null;
  const flip = {}; // 選人時每張角色卡正在看哪一面（card → charId）
  let pickSel = null; // 選人時點了、還沒按「確認」的角色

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
      g.phase, tab, JSON.stringify(flip), pickSel, dropFor, helpOpen, g.round, g.omens, g.steps && JSON.stringify(g.steps), g.haunt && g.haunt.no, purpose, nDice, giveFor, swapFor, g.discard && g.discard.item, openCard, g.paused, g.inGame, g.turnPid,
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
    if (g.phase === "pick") return `${top}<div class="ph-main hh-ph hh-ph-pick" ${style}>${pickView(g, ctx, me)}</div>${ctx.pausedHtml(g)}`;
    if (g.phase === "final") return `${top}<div class="ph-main hh-ph">${finalView(g)}${ctx.reactCard(true)}</div>`;
    if (!g.inGame || !me) {
      return `${top}<div class="ph-main hh-ph"><div class="card stage-card wait-card"><div class="huge">🏚️</div>
        <div class="big-text">${t("hh.ph.watch")}</div><div class="muted">${t("hh.ph.watchDesc")}</div></div></div>`;
    }
    const nCards = me.cards.length;
    const h = g.haunt && g.defs.haunts.find((x) => x.no === g.haunt.no);
    let body = "";
    let hd = "";
    const roleTxt = side ? esc(side.name) : t("hh.explorer");
    if (tab === "dice") {
      body = diceView(g, ctx, me);
      hd = head(g, me, t("hh.ph.tab.dice"), t("hh.ph.diceSub"), diceTabs());
    } else if (tab === "cards") {
      body = cardsView(g, ctx, me);
      hd = head(g, me, t("hh.ph.cardsTitle"), t("hh.ph.cardsSub", { n: nCards }));
    } else if (tab === "script") {
      body = side ? scriptView(g, ctx) : `<div class="hh-empty blood-card">${MS("description")}<p>${t("hh.ph.noScript")}</p></div>`;
      hd = side ? head(g, me, scriptRole(side), side.title ? esc(side.title) : h && h.name ? esc(h.name) : "", scriptBar(side)) : head(g, me, t("hh.ph.tab.script"), "");
    } else if (tab === "all") {
      body = allView(g);
      hd = head(g, me, t("hh.ph.allTitle"), h ? esc(h.name) : t("hh.roundN", { n: g.round || 1 }));
    } else {
      body = meView(g, ctx, me);
      hd = head(g, me, t("hh.ph.meTitle"), `${ch ? esc(ch.name) : ""} · ${roleTxt}`);
    }
    const tabs = [["me", "person", t("hh.ph.tab.me")], ["dice", "casino", t("hh.ph.tab.dice")], ["cards", "style", t("hh.ph.tab.cards") + (nCards ? " " + nCards : "")], ["script", "description", t("hh.ph.tab.script")], ["all", "groups", t("hh.ph.tab.all")]];
    return `<div class="hh-ph2 ${side ? "haunted" : ""}" ${style}>${hd}<div class="ph-main hh-ph hh-ph2-main">${body}</div>
      <nav class="hh-nav2">${tabs.map(([id, ic, lb]) => `<button class="${tab === id ? "on" : ""} ${id === "script" && side ? "new" : ""}" data-hp="tab" data-tab="${id}">${MS(ic)}<span>${lb}</span></button>`).join("")}</nav></div>
      ${g.myCard ? myCardView(g) : ""}${helpOpen ? helpView() : ""}${ctx.pausedHtml(g)}`;
  }

  // 一張角色卡正反兩面：同一張卡只能一個人拿；點「翻面」看另一面，點卡片＝選這一面
  function cardsOf(g) {
    const out = [];
    const at = {};
    for (const [id, c] of Object.entries(g.defs.chars)) {
      const k = c.card || id;
      if (!at[k]) out.push((at[k] = { card: k, ids: [] }));
      at[k].ids.push(id);
    }
    return out;
  }
  function pickView(g, ctx, me) {
    const owner = {};
    for (const p of g.players) if (p.charId) owner[g.defs.chars[p.charId].card || p.charId] = p;
    // 設計稿 02：先點卡片選（金框），按下方「確認選擇」才算；先確認的人拿到整張卡，開始前都能換
    const mine = me && me.charId;
    if (pickSel && !g.defs.chars[pickSel]) pickSel = null;
    const cur = pickSel || mine || null;
    const letter = (ids, id) => String.fromCharCode(65 + Math.max(0, ids.indexOf(id)));
    let selCard = null;
    const grid = cardsOf(g)
      .map(({ card, ids }) => {
        const p = owner[card];
        const isMine = me && p && p.id === me.id;
        const taken = p && !isMine;
        let id = taken ? p.charId : flip[card] && ids.includes(flip[card]) ? flip[card] : isMine ? p.charId : ids[0];
        if (!taken && cur && ids.includes(cur) && !flip[card]) id = cur;
        const c = g.defs.chars[id];
        const other = ids.find((x) => x !== id);
        const on = !taken && cur === id;
        if (on) selCard = { id, card, ids };
        return `<div class="hh-pk blood-card ${on ? "mine" : ""} ${taken ? "taken" : ""}" style="--c:${c.color}" ${taken ? "" : `role="button" data-hp="pickSel" data-id="${esc(id)}"`}>
            ${c.img ? `<img class="pt" src="${esc(c.img)}" alt="">` : `<span class="ph-ic" aria-hidden="true">${esc(c.icon)}</span>`}
            <span class="shade" aria-hidden="true"></span>
            <span class="face">${t("hh.faceN", { f: letter(ids, id) })}</span>
            ${other && !taken ? `<span class="flip" data-hp="flip" data-card="${esc(card)}" data-id="${esc(other)}">⟲ ${t("hh.ph.flip")}</span>` : ""}
            ${taken ? `<span class="who">${t("hh.ph.takenBy", { name: esc(pName(p)) })}</span>` : isMine ? `<span class="who mine">✓ ${t("hh.ph.mine")}</span>` : ""}
            <div class="info">
              <div class="nm"><b>${esc(c.name)}</b><i>${esc(c.desc)}${c.age ? " · " + t("hh.age", { n: c.age }) : ""}</i></div>
              <div class="st">${STATS.map((s) => `<span><i>${t({ spd: "hh.statShort.spd", mgt: "hh.statShort.mgt", san: "hh.statShort.san", kno: "hh.statShort.kno" }[s])}</i><b>${c.stats[s][c.start[s]]}</b></span>`).join("")}</div>
            </div>
          </div>`;
      })
      .join("");
    let foot;
    if (selCard && selCard.id === mine) foot = `<button class="hh-pk-ok done" disabled>✓ ${t("hh.ph.confirmed", { name: esc(g.defs.chars[mine].name) })}</button>`;
    else if (selCard) foot = `<button class="hh-pk-ok" data-hp="pick" data-id="${esc(selCard.id)}">✓ ${t("hh.ph.confirmPick", { name: esc(g.defs.chars[selCard.id].name), f: letter(selCard.ids, selCard.id) })}</button>`;
    else foot = `<div class="hh-pk-ok hint">${t("hh.ph.pickTip2")}</div>`;
    return `<section class="hh-pk-head"><h1>${t("hh.ph.pickTitle")}</h1><span class="hh-pk-badge">${t("hh.ph.pickBadge")}</span></section>
      <div class="hh-pk-grid">${grid}</div>
      <footer class="hh-pk-foot">${t("hh.ph.pickTip")}</footer>
      <div class="hh-pk-bar">${foot}</div>`;
  }


  // ================= 設計稿 05–09：手機各頁（共用頂部、底部分頁）=================
  const MS = (name) => `<span class="material-symbols-outlined" aria-hidden="true">${name}</span>`;
  function head(g, me, title, sub, extra) {
    const h = g.haunt && g.defs.haunts.find((x) => x.no === g.haunt.no);
    const badge = h ? t("hh.bp.hauntBadge", { no: h.no }) : t("hh.phaseExplore");
    return `<header class="hh-ph-hd blood-card"><div class="l"><div class="tp"><span class="bd ${h ? "" : "ex"}">${badge}</span><span class="sb">${sub || ""}</span></div><h1>${title}</h1></div>
      <div class="r"><span class="me"><i style="background:${charOf(g, me) ? charOf(g, me).color : "#C84B4B"}"></i>${esc(pName(me))}</span><button class="q" data-hp="help">?</button></div>${extra || ""}</header>`;
  }
  const HELP = { me: "hh.help.me", dice: "hh.help.dice", cards: "hh.help.cards", script: "hh.help.script", all: "hh.help.all" };
  let helpOpen = false;
  function helpView() {
    return `<div class="scrim hh-ph-scrim" data-hp="help"><div class="hh-help event-card pop"><h2>${t("hh.ph.helpTitle", { page: tp("hh.ph.tab.", tab) })}</h2>
      ${String(t(HELP[tab] || HELP.me)).split("\n").map((x) => `<p>${esc(x)}</p>`).join("")}<button class="hh-help-x" data-hp="help">${t("common.close")}</button></div></div>`;
  }

  // 05 個人狀態：輪到誰、小地圖（點相鄰房間走一步）、四項刻度（點數字直接跳）
  function meView(g, ctx, me) {
    const cur = pl(g, g.turnPid);
    const mine = g.turnPid === me.id;
    const hero = g.tokens.find((x) => x.id === me.tokenId);
    const cc = charOf(g, cur);
    return `<div class="hh-turnb ${mine ? "mine" : ""}"><i class="ic">${mine ? "🕯️" : "⏳"}</i><b>${mine ? t("hh.ph.yourTurn") : (cc ? t("hh.ph.turnOfChar", { name: esc(pName(cur)), char: esc(cc.name) }) : t("hh.ph.turnOf", { name: esc(pName(cur)) }))}</b>
        ${mine && hero && hero.speed != null ? `<span class="${hero.moved > hero.speed ? "over" : ""}">${t("hh.ph.walked", { n: hero.moved, s: hero.speed })}</span>` : ""}</div>
      ${me.dead ? `<div class="hh-ph-dead">💀 ${t("hh.ph.dead")}</div>` : ""}
      ${miniMap(g, me)}
      <section class="hh-stats2 event-card">${STATS.map((s) => statRow(g, me, s)).join("")}</section>
      <button class="hh-ph-undo2" data-hp="undo" ${g.canUndo ? "" : "disabled"}>${MS("undo")} ${t("hh.undo")}</button>`;
  }
  function statRow(g, me, s) {
    const ch = charOf(g, me);
    const i = me.stats[s];
    const track = ch.stats[s];
    return `<div class="row ${i <= 1 ? "low" : ""}"><div class="hd"><span class="nm">${STAT_ICON[s]} ${tp("hh.stat.", s)} <b>${i < 0 ? "💀" : track[i]}</b></span>
        <button data-hp="stat" data-st="${s}" data-d="-1">−</button><button data-hp="stat" data-st="${s}" data-d="1">+</button></div>
      <div class="tk"><span class="sk ${i < 0 ? "on" : ""}" data-hp="statTo" data-st="${s}" data-k="-1">💀</span>${track.map((v, k) => `<span class="${k === i ? "on" : ""} ${k === ch.start[s] ? "st" : ""}" data-hp="statTo" data-st="${s}" data-k="${k}">${v}</span>`).join("")}</div></div>`;
  }
  // 小地圖：自己附近（這一層 5×5 格），可以走的房間會亮
  function miniMap(g, me) {
    if (!me.key) return "";
    const at = parseKey(me.key);
    const can = (g.steps && g.steps[me.id]) || [];
    const people = {};
    for (const p of g.players) if (p.key) (people[p.key] = people[p.key] || []).push(p);
    // 只畫自己附近（最多 5×5）有房間的範圍
    const R = 2;
    const near = Object.values(g.tiles).filter((tl) => tl.floor === at.floor && Math.abs(tl.x - at.x) <= R && Math.abs(tl.y - at.y) <= R);
    const x0 = Math.min(...near.map((v) => v.x)), x1 = Math.max(...near.map((v) => v.x));
    const y0 = Math.min(...near.map((v) => v.y)), y1 = Math.max(...near.map((v) => v.y));
    let cells = "";
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const k = `${at.floor}:${x}:${y}`;
        const tl = g.tiles[k];
        if (!tl) {
          cells += `<i></i>`;
          continue;
        }
        const r = g.defs.rooms[tl.roomId];
        const d = rotDoors(r.doors, tl.rot);
        const go = can.includes(k);
        const here = people[k] || [];
        cells += `<button class="t ${k === me.key ? "me" : ""} ${go ? "go" : ""}" ${go ? `data-hp="step" data-key="${k}"` : "disabled"}>
          ${DIRS.map((_, j) => (d[j] ? `<u class="d${j}"></u>` : "")).join("")}<span>${esc(r.name)}</span>
          ${here.length ? `<em>${here.map((p) => `<b style="background:${charOf(g, p) ? charOf(g, p).color : "#888"}"></b>`).join("")}</em>` : ""}</button>`;
      }
    }
    const other = can.filter((k) => parseKey(k).floor !== at.floor);
    const room = g.tiles[me.key] ? g.defs.rooms[g.tiles[me.key].roomId] : null;
    return `<section class="hh-mini2 blood-card"><div class="hd">${MS("location_on")}<b>${room ? esc(room.name) : ""} · ${tp("hh.floor.", at.floor)}</b><small>${t("hh.ph.tapToMove")}</small></div>
      <div class="grid" style="grid-template-columns:repeat(${x1 - x0 + 1}, 58px)">${cells}</div>
      ${other.length ? `<div class="up">${other.map((k) => `<button data-hp="step" data-key="${k}">${MS("stairs")} ${esc(g.defs.rooms[g.tiles[k].roomId].name)} · ${tp("hh.floor.", parseKey(k).floor)}</button>`).join("")}</div>` : ""}</section>`;
  }

  // 06 骰子：四種用途只影響紀錄；實體骰左右拖選總和（0～16）、或手機幫忙擲
  let diceSel = 4;
  function diceTabs() {
    return `<nav class="hh-dtabs">${["attack", "check", "haunt", "other"].map((p) => `<button class="${purpose === p ? "on" : ""}" data-hp="purpose" data-p="${p}">${tp("hh.dice.", p)}</button>`).join("")}</nav>`;
  }
  const dselHtml = () => `${[-2, -1, 0, 1, 2].map((o) => {
    const n = diceSel + o;
    return n < 0 || n > 16 ? `<span class="o${Math.abs(o)}"></span>` : `<span class="o${Math.abs(o)}" data-hp="dsel" data-n="${n}">${n}</span>`;
  }).join("")}`;
  function diceView(g, ctx, me) {
    const d = g.dice;
    const by = d && pl(g, d.by);
    const haunt = purpose === "haunt";
    return `<section class="hh-dice2 event-card">
        <div class="hd"><b>${t("hh.ph.diceReal")}</b><small>${t("hh.ph.dragPick")}</small></div>
        <div class="hh-dsel" id="hhDsel">${dselHtml()}</div>
        <div class="dot"></div>
        <div class="now">${t("hh.ph.diceNow", { n: `<b id="hhDselN">${diceSel}</b>` })}</div>
        ${haunt ? `<div class="hint">${t("hh.ph.hauntHint", { n: g.omens })}</div>` : ""}
        <div class="hr"></div>
        <div class="hd"><b>${t("hh.ph.diceRoll2")}</b><small>${t("hh.ph.pickCount")}</small></div>
        <div class="ns">${[1, 2, 3, 4, 5, 6, 7, 8].map((n) => `<button class="${nDice === n ? "on" : ""}" data-hp="nDice" data-n="${n}">${n}</button>`).join("")}</div>
        <div class="go"><button class="ln" data-hp="roll">${MS("casino")} ${t("hh.ph.rollMe", { n: nDice })}</button><button class="ok" data-hp="total">${MS("check")} ${t("hh.ph.confirm")}</button></div>
      </section>
      ${d ? `<section class="hh-dlast blood-card ${ctx.firstTime("hh:dl:" + d.seq) ? "pop" : ""}"><div><span class="av">${by ? esc(by.avatar) : ""}</span><b>${by ? esc(pName(by)) : ""} · ${tp("hh.dice.", d.purpose)}</b><big>${d.total}</big></div>
        <small>${d.faces ? d.faces.map((f) => `<span class="hh-die">${f}</span>`).join("") : t("hh.ph.diceManual")}</small></section>` : ""}`;
  }

  // 08 手牌：物品（羊皮紙）可給別人、丟棄；預兆（血紅）不可丟棄，但被搶時可「交給…」
  let dropFor = null;
  function cardsView(g, ctx, me) {
    if (!me.cards.length) return `<div class="hh-empty blood-card">${MS("style")}<p>${t("hh.ph.noCards")}</p></div>`;
    const tl = me.key && g.tiles[me.key];
    const room = tl && g.defs.rooms[tl.roomId];
    const pile = (g.discard && g.discard.item) || [];
    return me.cards
      .map((id) => {
        const c = g.defs.cards[id];
        if (!c) return "";
        const omen = c.type === "omen";
        const canSwap = room && room.swapDiscard === c.type && pile.length;
        const others = g.players.filter((p) => p.id !== me.id && !p.dead);
        let act = "";
        if (giveFor === id) {
          act = `<div class="pick"><small>${t(omen ? "hh.ph.handTo" : "hh.ph.giveTo")}</small>${others.map((p) => `<button data-hp="give" data-id="${esc(id)}" data-to="${p.id}">${esc(pName(p))}</button>`).join("")}<button class="x" data-hp="giveCancel">✕</button></div>`;
        } else if (swapFor === id) {
          act = `<div class="pick"><small>${t("hh.ph.swapPick", { room: esc(room.name) })}</small>${pile.map((x) => `<button data-hp="swap" data-id="${esc(id)}" data-take="${esc(x)}">${esc(g.defs.cards[x].name)}</button>`).join("")}<button class="x" data-hp="swapCancel">✕</button></div>`;
        } else {
          act = `<div class="btns">${omen ? `<span class="nod">${t("hh.ph.noDrop")}</span>` : ""}
            ${canSwap ? `<button data-hp="swapOpen" data-id="${esc(id)}">↺ ${t("hh.ph.swapDiscard", { n: pile.length })}</button>` : ""}
            <button data-hp="giveOpen" data-id="${esc(id)}">${t(omen ? "hh.ph.handOver" : "hh.ph.give")}</button>
            ${omen ? "" : dropFor === id ? `<button class="dg" data-hp="give" data-id="${esc(id)}" data-to="">${t("hh.ph.dropSure")}</button>` : `<button data-hp="dropAsk" data-id="${esc(id)}">${t("hh.ph.drop")}</button>`}</div>`;
        }
        const story = c.story != null ? c.story : null;
        const rule = c.rule != null ? c.rule : c.text;
        return `<article class="hh-hc ${omen ? "omen blood-card" : "item event-card"}">
          <div class="tp"><span class="bd">${t("hh.bp.cardBadge", { type: tp("hh.cardType.", c.type), en: c.type.toUpperCase() })}</span></div>
          <h2>${esc(c.name)}</h2>
          ${story ? `<p class="sy">${esc(story)}</p>` : ""}
          ${rule ? `<div class="rl">${paras(rule)}</div>` : ""}${act}</article>`;
      })
      .join("");
  }

  // 09 全體狀態：兩欄小卡（立繪、所在房間、手牌、四項數值）
  function allView(g) {
    return `<div class="hh-all2">${g.players
      .map((p) => {
        const c = charOf(g, p);
        const room = p.key && g.tiles[p.key] ? g.defs.rooms[g.tiles[p.key].roomId] : null;
        const now = p.id === g.turnPid && !p.dead;
        const hero = now && g.tokens.find((x) => x.id === p.tokenId);
        const crit = !p.dead && p.stats && STATS.some((s) => p.stats[s] <= 1);
        return `<article class="hh-ac ${now ? "now" : ""} ${p.dead ? "dead" : ""}" style="--c:${c ? c.color : "#7D7570"}">
          ${c && c.img ? `<img src="${esc(c.img)}" alt="">` : ""}<span class="sh"></span>
          <div class="hd"><b>${esc(pName(p))}${c ? " · " + esc(c.name) : ""}</b><small>${room ? "📍 " + esc(room.name) : ""}</small></div>
          ${hero && hero.speed != null ? `<span class="tg st">${hero.moved}/${hero.speed} ${t("hh.ph.stepUnit")}</span>` : crit ? `<span class="tg cr">${t("hh.tagCrit")}</span>` : ""}
          <div class="bt">${p.cards.length ? `<div class="cds">${p.cards.map((id) => (g.defs.cards[id] ? `<span class="${g.defs.cards[id].type}">${esc(g.defs.cards[id].name)}</span>` : "")).join("")}</div>` : ""}
            <div class="s4">${STATS.map((s) => `<span class="${p.stats && p.stats[s] <= 1 && !p.dead ? "low" : ""}"><i>${tp("hh.stat.", s)}</i><b>${statVal(g, p, s) ?? "-"}</b></span>`).join("")}</div></div>
          ${p.dead ? `<div class="skull"><img src="/img/hillhouse/dead-skull.jpg" alt=""></div>` : ""}
        </article>`;
      })
      .join("")}</div>`;
  }

  // 12 劇本：分頁（全部／勝利條件／特殊規則／設置背景）、引言可收合、點句子畫重點（存在這支手機）
  let scTab = "all";
  let hlOn = false;
  let introOpen = false;
  const scriptRole = (s) => (s.name ? esc(s.name) : s.role === "traitor" ? t("hh.traitor") : t("hh.hero"));
  const hlKey = (g) => `hh:hl:${g.haunt ? g.haunt.no + ":" + g.haunt.seq : ""}:${g.script ? g.script.sideId : ""}`;
  const hlGet = (g) => {
    try {
      return new Set(JSON.parse(localStorage.getItem(hlKey(g)) || "[]"));
    } catch (e) {
      return new Set();
    }
  };
  const hlSet = (g, set) => {
    try {
      localStorage.setItem(hlKey(g), JSON.stringify([...set]));
    } catch (e) {}
  };
  function scriptBar(s) {
    if (s.stub) return "";
    return `<div class="hh-sc-bar"><nav class="hh-dtabs">${["all", "win", "rules", "setup"].map((k) => `<button class="${scTab === k ? "on" : ""}" data-hp="scTab" data-k="${k}">${tp("hh.sc.tab.", k)}</button>`).join("")}</nav>
      <button class="hl ${hlOn ? "on" : ""}" data-hp="hlToggle">${MS("edit")} ${t(hlOn ? "hh.sc.hlOn" : "hh.sc.hl")}</button><button class="er" data-hp="hlClear" title="${t("hh.sc.hlClear")}">${MS("ink_eraser")}</button></div>`;
  }
  // 句子：照句號、驚嘆號、問號切（標點用 unicode 寫，前端檔不放中文字）
  const SENT = /[^\u3002\uff01\uff1f!?]+[\u3002\uff01\uff1f!?\u300d\u2026]*/g;
  function sentences(text, sec, hl) {
    return String(text || "").split(/\n\s*\n/).map((para, pi) => {
      const parts = para.trim().match(SENT) || [para];
      return `<p>${parts.map((x, si) => {
        const id = `${sec}.${pi}.${si}`;
        return `<span class="sn ${hl.has(id) ? "hl" : ""}" data-hp="hl" data-id="${id}">${esc(x)}</span>`;
      }).join("")}</p>`;
    }).join("");
  }
  function scriptView(g, ctx) {
    const s = g.script;
    const mates = (s.mates || []).map((id) => pl(g, id)).filter(Boolean);
    const mons = g.tokens.filter((x) => x.kind === "monster" && x.controller === ctx.state.me.id);
    const h = g.defs.haunts.find((x) => x.no === (g.haunt && g.haunt.no));
    const matesHtml = mates.length ? `<div class="hh-sc-mates">${MS("groups")} ${t("hh.ph.mates", { names: mates.map((p) => esc(pName(p))).join(", ") })}</div>` : "";
    if (s.stub) {
      return `<section class="hh-sc event-card"><div class="hh-sc-stub"><div class="no">#${String(s.no).padStart(3, "0")}</div>
        <p>${t(s.hidden ? "hh.sc.hidden" : "hh.sc.stub")}</p>${s.hidden ? "" : `<p class="role">${t("hh.sc.youAre", { role: scriptRole(s) })}</p>`}${matesHtml}</div></section>
        <div class="hh-secret">🤫 ${t("hh.ph.secret")}</div>`;
    }
    const hl = hlGet(g);
    const groups = [["win", "flag", "hh.sc.tab.win"], ["rules", "swap_horiz", "hh.sc.tab.rules"], ["setup", "casino", "hh.sc.tab.setup"]];
    const secs = s.sections.filter((x) => scTab === "all" || x.tab === scTab);
    const body = groups
      .map(([k, ic, lb]) => {
        const list = secs.filter((x) => x.tab === k);
        if (!list.length) return "";
        return `<div class="hh-sc-g"><h3>${MS(ic)} ${t(lb)}${k === "win" ? `<small>${t("hh.sc.tapHint")}</small>` : ""}</h3>
          ${list.map((x) => `<div class="hh-sc-sec ${x.vis}">
            <div class="hd"><span class="tg">${esc(x.title)}</span><span class="vis">${tp("hh.vis.", x.vis)}</span>${flag(g, `#${h ? h.no : "?"} ${h ? h.name : ""} / ${s.name} / ${x.title}`)}</div>
            <div class="tx ${hlOn ? "hlmode" : ""}">${sentences(x.text, x.idx, hl)}</div>
            ${x.vis === "reveal" ? (x.revealed ? `<div class="hh-done">✓ ${t("hh.ph.revealed")}</div>` : `<button class="btn small go" data-hp="reveal" data-i="${x.idx}">📢 ${t("hh.ph.reveal")}</button>`) : ""}
          </div>`).join("")}</div>`;
      })
      .join("");
    const intro = s.intro || (h && h.intro) || "";
    return `<section class="hh-sc event-card">
        ${intro ? `<button class="hh-sc-intro ${introOpen ? "open" : ""}" data-hp="introT">${MS("auto_stories")}<span>${t("hh.sc.intro")}</span>${MS(introOpen ? "expand_less" : "expand_more")}</button>
          ${introOpen ? `<div class="hh-sc-introtx">${esc(intro)}</div>` : ""}` : ""}
        ${s.hidden ? `<div class="hh-sc-hidden">🤫 ${t("hh.sc.hiddenNote")}</div>` : ""}
        ${matesHtml}
        ${body || `<div class="muted">${t("hh.sc.emptyTab")}</div>`}
      </section>
      <div class="hh-secret">🤫 ${t("hh.ph.secret")}</div>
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

  const paras = (s) => String(s || "").split(/\n\s*\n/).map((x) => `<p>${esc(x.trim())}</p>`).join("");
  function cardBody(c, cls) {
    if (c.story == null) return `<div class="${cls}">${esc(c.text)}</div>`;
    return `<div class="hh-card-story">${paras(c.story)}</div>${c.rule ? `<div class="hh-rule"><div class="hh-rule-l">${t("hh.ruleLabel")}</div>${paras(c.rule)}</div>` : ""}`;
  }
  // 🚩 回報（只放在劇本段落）：直接開意見表單，遊戲名稱後面帶上劇本／陣營／段落
  const flag = (g, detail) => `<a class="hh-flag" href="${esc(PG.feedbackUrl(g, detail))}" target="_blank" rel="noopener" title="${t("hh.report")}">🚩</a>`;
  // 抽到的牌：跟 iPad 一樣先看故事，點一下才翻出判定（規則）
  let ruleSeen = -1;
  function myCardView(g) {
    const c = g.defs.cards[g.myCard.id];
    if (!c) return "";
    const hasRule = c.story != null && !!c.rule;
    const open = !hasRule || ruleSeen === g.myCard.n;
    const body = !hasRule ? cardBody(c, "hh-card-story")
      : `<div class="hh-card-story">${paras(c.story)}</div>${open ? `<div class="hh-rule pop"><div class="hh-rule-l">${t("hh.ruleLabel")}</div>${paras(c.rule)}</div>` : `<button class="hh-tap-hint" data-hp="showRule">${t("hh.showRule")}</button>`}`;
    return `<div class="scrim hh-ph-scrim"><div class="hh-card hh-cab-front ${c.type} ${open && hasRule ? "" : "pop"}" ${open ? "" : `data-hp="showRule"`}>
      <div class="hh-card-type">${SYMBOL_ICON[c.type]} ${tp("hh.cardType.", c.type)}</div>
      <div class="hh-card-name">${esc(c.name)}</div>
      <div class="hh-cab-div"></div>
      ${body}
      ${open ? `<div class="muted">${t(c.type === "event" ? "hh.ph.cardEvent" : "hh.ph.cardKeep")}</div>
      <button class="hh-cab-btn big" data-hp="cardDone">${t("hh.done")}</button>` : ""}</div></div>`;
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
        giveFor = swapFor = dropFor = null;
        break;
      case "showRule":
        if (g.myCard) ruleSeen = g.myCard.n;
        break;
      case "scTab":
        scTab = el.dataset.k;
        break;
      case "hlToggle":
        hlOn = !hlOn;
        break;
      case "introT":
        introOpen = !introOpen;
        break;
      case "hlClear":
        hlSet(g, new Set());
        break;
      case "hl": {
        if (!hlOn) return true;
        const set = hlGet(g);
        const id = el.dataset.id;
        if (set.has(id)) set.delete(id);
        else set.add(id);
        hlSet(g, set);
        el.classList.toggle("hl", set.has(id));
        return true;
      }
      case "help":
        if (el.classList.contains("scrim") && e.target !== el) return true;
        helpOpen = !helpOpen;
        break;
      case "step":
        ctx.send("step", { key: el.dataset.key });
        return true;
      case "statTo": {
        const me = meP(g, ctx);
        if (!me || !me.stats) return true;
        const d = Number(el.dataset.k) - me.stats[el.dataset.st];
        if (d) ctx.send("stat", { stat: el.dataset.st, delta: d });
        return true;
      }
      case "dsel":
        diceSel = Number(el.dataset.n);
        break;
      case "dropAsk":
        dropFor = el.dataset.id;
        break;
      case "pickSel":
        pickSel = el.dataset.id;
        break;
      case "pick":
        ctx.send("pick", { charId: el.dataset.id });
        return true;
      case "flip":
        // 翻面只是看另一面；選中的那張翻面＝改選另一面（還要再按確認）
        flip[el.dataset.card] = el.dataset.id;
        pickSel = el.dataset.id;
        break;
      case "stat":
        ctx.send("stat", { stat: el.dataset.st, delta: Number(el.dataset.d) });
        return true;
      case "undo":
        ctx.send("undo");
        return true;
      case "purpose":
        purpose = el.dataset.p;
        if (purpose === "haunt") nDice = 6; // 作祟骰：固定 6 顆，總和小於預兆數就揭露真相
        break;
      case "nDice":
        nDice = Number(el.dataset.n);
        break;
      case "total":
        ctx.send("dice", { total: diceSel, purpose });
        return true;
      case "roll":
        ctx.send("dice", { n: nDice, purpose });
        return true;
      case "giveOpen":
        giveFor = el.dataset.id;
        break;
      case "swapOpen":
        swapFor = el.dataset.id;
        break;
      case "swapCancel":
        swapFor = null;
        break;
      case "swap":
        ctx.send("swapDiscard", { give: el.dataset.id, take: el.dataset.take });
        swapFor = null;
        break;
      case "giveCancel":
        giveFor = null;
        break;
      case "give":
        ctx.send("give", { cardId: el.dataset.id, to: el.dataset.to || null });
        giveFor = dropFor = null;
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

  // 實體骰總和：左右拖（每 34px 一格），只改這一塊，不整頁重畫
  let dsDrag = null;
  document.addEventListener("pointerdown", (e) => {
    const el = e.target.closest("#hhDsel");
    if (el) dsDrag = { x: e.clientX, v: diceSel, id: e.pointerId, moved: false };
  });
  document.addEventListener("pointermove", (e) => {
    if (!dsDrag || e.pointerId !== dsDrag.id) return;
    const v = Math.max(0, Math.min(16, dsDrag.v - Math.round((e.clientX - dsDrag.x) / 34)));
    if (Math.abs(e.clientX - dsDrag.x) > 6) dsDrag.moved = true;
    if (v === diceSel) return;
    diceSel = v;
    const el = document.getElementById("hhDsel");
    if (el) el.innerHTML = dselHtml();
    const n = document.getElementById("hhDselN");
    if (n) n.textContent = v;
    if (navigator.vibrate) navigator.vibrate(8);
  });
  const dsEnd = (e) => {
    if (dsDrag && e.pointerId === dsDrag.id) dsDrag = null;
  };
  document.addEventListener("pointerup", dsEnd);
  document.addEventListener("pointercancel", dsEnd);

  PG.games["hillhouse:play"] = { key, view, update, onClick };
})();
