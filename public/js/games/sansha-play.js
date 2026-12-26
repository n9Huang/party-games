// 殺三國：手機畫面（橫拿）。由 play.js 在遊戲開始時才載入，登記到 PG.games["sansha:play"]。
// 版面照 殺三國/設計檔/：選主副將＝1.html，戰鬥＝手機.html（水墨兵法卷軸）。先後手、輪選在 iPad 上點（12-11 決定），手機只顯示。
// 12-11 使用者決定只做中文：這個檔案不走 i18n（test/i18n.test.js 放行 sansha-*.js）。
// 伺服器送來的詢問（ask）已經算好「哪些牌、哪些目標能選」，這裡只負責選取和送出：player:action { type: "answer", data: { askId, ... } }
(function () {
  const { esc } = PG;

  // ================= 共用小工具（與 sansha-screen.js 相同的一段）=================
  const KD = { wei: "魏", shu: "蜀", wu: "吳", qun: "群" };
  const SUIT = { spade: "♠", heart: "♥", club: "♣", diamond: "♦" };
  const RANK = { 1: "A", 11: "J", 12: "Q", 13: "K" };
  const TYPE_NAME = { basic: "基本牌", trick: "錦囊牌", delay: "延時錦囊", weapon: "武器", armor: "防具", offHorse: "進攻馬", defHorse: "防禦馬", treasure: "寶物" };
  const PHASES = [["prepare", "準備"], ["judge", "判定"], ["draw", "抽牌"], ["play", "出牌"], ["discard", "棄牌"], ["finish", "結束"]];
  const sideName = (s) => (s === "red" ? "紅方" : "藍方");
  const heroDef = (g, key) => (g.defs && g.defs.heroes[key]) || { name: key, kingdom: "qun", hp: 0, skills: [] };
  const heroName = (g, key) => heroDef(g, key).name;
  const firstChar = (g, key) => heroName(g, key).slice(0, 1);
  const pic = (g, key, cls) => {
    const d = heroDef(g, key);
    return d.img ? `<img src="${esc(d.img)}" alt="${esc(d.name)}" draggable="false">` : `<span class="${cls || "ch"}">${esc(d.name.slice(0, 1))}</span>`;
  };
  const kd = (g, key) => {
    const k = heroDef(g, key).kingdom;
    return `<span class="sx-kd ${k}">${KD[k] || ""}</span>`;
  };
  const skillName = (g, s) => (g.defs.skills[s] ? g.defs.skills[s].name : s);
  // 覺醒技：說明後面接「覺醒後獲得」的技能全文（12-18 使用者：鄧艾不知道急襲是什麼）
  const gainsHtml = (g, x) =>
    (x && x.gains ? x.gains : [])
      .map((k) => {
        const y = g.defs.skills[k];
        return y ? `<div class="gain">└ 覺醒後獲得 <b>${esc(y.name)}</b>：${esc(y.desc)}</div>` : "";
      })
      .join("");
  const cardDef = (g, key) => (g.defs && g.defs.cards[key]) || { name: key, type: "basic" };
  const isRed = (c) => c.suit === "heart" || c.suit === "diamond";
  function cardKind(g, c) {
    const d = cardDef(g, c.key);
    if (d.type === "basic") return c.key === "shan" ? "k-basic-b" : c.key === "tao" || c.key === "jiu" ? "k-basic-g" : "k-basic-r";
    if (["weapon", "armor", "offHorse", "defHorse", "treasure"].includes(d.type)) return "k-equip";
    return "k-trick";
  }
  function cardHtml(g, c, extra) {
    const d = cardDef(g, c.key);
    const o = extra || {};
    const name = d.name;
    const ic = c.key === "sha_fire" ? "火" : c.key === "sha_thunder" ? "雷" : name.slice(0, 1);
    return `<button class="sx-card ${cardKind(g, c)} ${o.cls || ""}" data-card="${esc(c.id)}" data-lp="card:${esc(c.key)}" type="button">
      <div class="t"><b class="${name.length > 4 ? "xl" : name.length > 2 ? "long" : ""}">${esc(name)}</b><span class="st ${isRed(c) ? "r" : "b"}">${SUIT[c.suit] || ""}${RANK[c.rank] || c.rank || ""}</span></div>
      ${d.img ? `<div class="ic pic" style="background-image:url('${esc(d.img)}')"></div>` : `<div class="ic">${esc(ic)}</div>`}${o.chip ? `<div class="chip">${esc(o.chip)}</div>` : ""}
      <div class="ft">${TYPE_NAME[d.type] || ""}${d.range ? `・距${d.range}` : ""}</div></button>`;
  }
  // 長按說明：武將（技能全文）／牌（效果）
  function popHero(g, key, extra) {
    const d = heroDef(g, key);
    const skills = (extra && extra.skills) || d.skills;
    const sk = skills
      .map((s) => {
        const x = g.defs.skills[s] || { name: s, desc: "", tags: [] };
        return `<div class="skl"><b>${esc(x.name)}</b>${(x.tags || []).map((t) => `<span class="tg">${esc(t)}</span>`).join("")}<div>${esc(x.desc)}</div>${gainsHtml(g, x)}</div>`;
      })
      .join("");
    openPop(`<h3>${kd(g, key)}${esc(d.name)}<span class="sx-muted" style="font-size:.8rem">體力 ${d.hp}・${d.gender === "f" ? "女" : "男"}</span></h3>${sk}`);
  }
  // 點武將看全部（12-19 使用者：對手的裝備、判定區要看得到功能）：技能＋場上的牌，每張附效果全文
  function popHeroInfo(g, id) {
    const h = heroById(g, id);
    if (!h) return;
    const d = heroDef(g, h.key);
    const SU = { spade: "♠", heart: "♥", club: "♣", diamond: "♦" };
    const RK = { 1: "A", 11: "J", 12: "Q", 13: "K" };
    const TN = { basic: "基本牌", trick: "錦囊牌", delay: "延時錦囊", weapon: "武器", armor: "防具", offHorse: "進攻馬（-1）", defHorse: "防禦馬（+1）", treasure: "寶物" };
    const one = (c) => {
      const x = cardDef(g, c.key);
      const red = c.suit === "heart" || c.suit === "diamond";
      return `<div class="skl cd"><b>${esc(x.name)}</b><span class="tg">${TN[x.type] || ""}${x.range ? `・攻擊距離 ${x.range}` : ""}</span><span class="tg st ${red ? "r" : ""}">${SU[c.suit] || ""}${RK[c.rank] || c.rank || ""}</span><div>${esc(x.desc || "")}</div></div>`;
    };
    const skills = (h.skills && h.skills.length ? h.skills : d.skills).filter((s) => s !== "buji" && s !== "gujun");
    const sk = skills
      .map((s) => {
        const x = g.defs.skills[s] || { name: s, desc: "", tags: [] };
        return `<div class="skl"><b>${esc(x.name)}</b>${(x.tags || []).map((t) => `<span class="tg">${esc(t)}</span>`).join("")}<div>${esc(x.desc)}</div>${gainsHtml(g, x)}</div>`;
      })
      .join("");
    const eq = ["weapon", "armor", "offHorse", "defHorse", "treasure"].map((k) => h.equip && h.equip[k]).filter(Boolean);
    const jd = h.judge || [];
    const tian = h.tian || [];
    const sec = (t, body) => `<h4 class="sx-poph">${t}</h4>${body}`;
    openPop(
      `<h3>${kd(g, h.key)}${esc(heroName(g, h.key))}<span class="sx-muted" style="font-size:.8rem">${h.role === "main" ? "主將" : "副將"}・體力 ${h.alive ? h.hp : 0}/${h.maxHp}・手牌 ${h.handCount} 張</span></h3>` +
        sec("武將技", sk) +
        sec("裝備", eq.length ? eq.map(one).join("") : `<div class="skl none">沒有裝備</div>`) +
        (jd.length ? sec("判定區", jd.map(one).join("")) : "") +
        (tian.length ? sec(`田（${tian.length} 張）`, `<div class="skl">${tian.map((c) => `${esc(cardDef(g, c.key).name)} ${SU[c.suit] || ""}${RK[c.rank] || c.rank || ""}`).join("、")}</div>`) : "")
    );
  }
  function popCard(g, key) {
    const d = cardDef(g, key);
    openPop(`<h3>${esc(d.name)}<span class="sx-muted" style="font-size:.8rem">${TYPE_NAME[d.type] || ""}${d.range ? `・攻擊距離 ${d.range}` : ""}</span></h3><div class="skl">${esc(d.desc || "")}</div>`);
  }
  function openPop(inner) {
    closePop();
    const el = document.createElement("div");
    el.className = "sx sx-pop";
    el.innerHTML = `<div class="box">${inner}<button class="sx-btn close" data-sxp="close" type="button">關閉</button></div>`;
    el.addEventListener("click", (e) => {
      if (e.target === el || e.target.closest("[data-sxp=close]")) closePop();
    });
    document.body.appendChild(el);
  }
  function closePop() {
    document.querySelectorAll(".sx-pop").forEach((x) => x.remove());
  }
  // ================= 共用小工具（結束）=================

  // ---- 這支手機的狀態 ----
  let ctxRef = null;
  let gRef = null;
  let ver = 0; // 本機選取變了就 +1（讓 key 改變、重畫）
  // 于吉・蠱惑（12-23）：這次詢問能不能蓋一張手牌聲明成要的牌 → { hero, as:[可聲明的牌], cards:[能蓋的手牌] }
  const ghOf = (d) => {
    if (!d) return null;
    if (d.type === "respond") {
      const w = d.ways.find((x) => x.way === "guhuo");
      return w ? { hero: w.hero, as: [w.as], cards: w.cards } : null;
    }
    return d.guhuo || null;
  };
  const cardLabel = (g, c) => `${cardDef(g, c.key).name} ${SUIT[c.suit] || ""}${RANK[c.rank] || c.rank || ""}`;
  // 蠱惑開關（回應、無懈、救人用）
  const ghToggles = (g, d) => {
    const gh = ghOf(d);
    return gh ? gh.as.map((k) => `<button class="sx-tg ${sel.gh === k ? "on" : ""}" data-gh="${esc(k)}" type="button">蠱惑：蓋一張當${esc(cardDef(g, k).name)}</button>`).join("") : "";
  };
  let sel = null; // { askId, opt, cards:[], targets:[], fire, zhangba, bottom:[] }
  let view = null; // 現在看的武將（主將／副將切換）
  let viewAsk = null; // 自動切換過的詢問
  let assignPick = { main: null, sub: null };
  let handScroll = 0;
  let sending = false;
  let tipSeen = null; // 看過的私人提示編號（null＝剛打開頁面，舊提示不再跳）

  const meId = () => ctxRef && ctxRef.state && ctxRef.state.me && ctxRef.state.me.id;
  const myHeroes = (g) => (g.heroes || []).filter((h) => h.owner === meId());
  const heroById = (g, id) => (g.heroes || []).find((h) => h.id === id);
  const handOf = (g, hid) => {
    const x = (g.hands || []).find((h) => h.hero === hid);
    return x ? x.cards : [];
  };
  const allMyCards = (g) => (g.hands || []).flatMap((h) => h.cards.map((c) => ({ ...c, hero: h.hero })));
  const myEquipCards = (g) => (g.heroes || []).filter((h) => h.owner === meId()).flatMap((h) => Object.values(h.equip || {}).filter(Boolean).map((c) => ({ ...c, hero: h.id })));
  // 鄧艾的「田」（公開）
  const myTianCards = (g) => (g.heroes || []).filter((h) => h.owner === meId()).flatMap((h) => (h.tian || []).map((c) => ({ ...c, hero: h.id, tian: true })));
  // 這次詢問可以用到的牌 id（技能選項、回應方式、無懈／救人、選牌）：裝備區、田的牌也要排進手牌區
  function usableIds(g) {
    const d = g.ask && g.ask.data;
    if (!d) return [];
    if (d.type === "play") return sel.opt && sel.opt.type === "skill" ? sel.opt.cards || [] : [];
    if (d.type === "respond") return d.ways.map((w) => w.cardId).filter(Boolean);
    if (d.type === "wuxie" || d.type === "rescue") return d.options.map((o) => o.cardId);
    if (d.type === "pickCards" || d.type === "cardAndTarget") return d.cards || [];
    return [];
  }
  const bump = () => {
    ver++;
    if (ctxRef) ctxRef.rerender();
  };
  function resetSel(g) {
    const id = g.ask ? g.ask.askId : null;
    if (!sel || sel.askId !== id) {
      sel = { askId: id, opt: null, cards: [], targets: [], fire: false, zhangba: false, gh: null, top: [], aoe: null };
      // 南蠻萬箭大彈窗：自己每位武將先幫忙選好第一張能出的牌
      const d = g.ask && g.ask.data;
      if (d && d.type === "aoe") {
        sel.aoe = { resp: {}, wx: {} };
        for (const r of d.rows) {
          const ws = (d.resp && d.resp[r.hero]) || [];
          const w = ws.find((x) => x.way !== "guhuo" && !aoeUsed().has(x.cardId)); // 蠱惑不自動幫忙選
          if (w) sel.aoe.resp[r.hero] = { way: w.way, cardId: w.cardId };
        }
      }
    }
  }
  function aoeUsed(skipResp, skipWx) {
    const u = new Set();
    if (!sel || !sel.aoe) return u;
    for (const [h, w] of Object.entries(sel.aoe.resp)) if (h !== skipResp && w) u.add(w.cardId);
    for (const [h, id] of Object.entries(sel.aoe.wx)) if (h !== skipWx && id) u.add(id.replace(/^g:/, ""));
    return u;
  }
  // 大彈窗裡蠱惑只能用一次：別格（除了 skip 那格）已經用了嗎
  function aoeGhUsed(skipResp, skipWx) {
    return Object.entries(sel.aoe.resp).some(([h, w]) => h !== skipResp && w && w.way === "guhuo") || Object.entries(sel.aoe.wx).some(([h, id]) => h !== skipWx && id && id.startsWith("g:"));
  }
  // 某一格現在可以輪流選的牌（出殺／閃、無懈）
  function aoeRespList(d, hid) {
    const used = aoeUsed(hid);
    const no = aoeGhUsed(hid);
    return ((d.resp && d.resp[hid]) || []).filter((w) => !used.has(w.cardId) && (w.way !== "guhuo" || !no));
  }
  function aoeWxList(d, hid) {
    const used = aoeUsed(null, hid);
    const real = d.wx.filter((o) => !used.has(o.cardId)).slice(0, 1).map((o) => o.cardId);
    const gh = d.guhuo && !aoeGhUsed(null, hid) ? d.guhuo.cards.filter((id) => !used.has(id)).map((id) => "g:" + id) : [];
    return [...real, ...gh];
  }
  // 南蠻入侵／萬箭齊發大彈窗（12-16 使用者手繪）：左邊大牌，右邊照結算順序一列一位
  function aoeHtml(g) {
    const ask = g.ask;
    const d = ask && ask.data;
    if (!d || d.type !== "aoe" || !sel.aoe) return "";
    const def = cardDef(g, d.trick);
    const u = heroById(g, d.user);
    const needName = d.need === "sha" ? "殺" : "閃";
    const mine = new Map(allMyCards(g).map((c) => [c.id, c]));
    const label = (w) => {
      const c = mine.get(w.cardId);
      if (!c) return needName;
      const nm = cardDef(g, c.key).name;
      if (w.way === "guhuo") return `蠱惑 ${cardLabel(g, c)}`;
      return `${w.way === "card" ? nm : nm + "當" + needName} ${SUIT[c.suit] || ""}${RANK[c.rank] || c.rank || ""}`;
    };
    const rows = d.rows
      .map((r, i) => {
        const h = heroById(g, r.hero);
        if (!h) return "";
        const my = h.owner === meId();
        const arm = r.immune ? `<span class="tag ok">${esc(r.immune === "無效" ? "無效" : r.immune + " 無效")}</span>` : r.bagua === true ? `<span class="tag ok">八卦 成功</span>` : r.bagua === false ? `<span class="tag ng">八卦 失敗</span>` : `<span></span>`;
        let resp;
        if (r.immune || r.bagua === true) resp = `<span class="bt x">不用出</span>`;
        else if (!my) resp = `<span class="bt x">對方自己選</span>`;
        else {
          const w = sel.aoe.resp[r.hero];
          const n = ((d.resp && d.resp[r.hero]) || []).length;
          resp = `<button class="bt ${w ? "on" : ""}" data-aoer="${esc(r.hero)}" type="button" ${n ? "" : "disabled"}>${w ? esc(label(w)) : n ? `不出${needName}` : `沒有${needName}`}</button>`;
        }
        const wxOn = sel.aoe.wx[r.hero];
        const wxLeft = aoeWxList(d, r.hero).length;
        const wxc = wxOn && wxOn.startsWith("g:") ? mine.get(wxOn.slice(2)) : null;
        const wx = r.immune ? `<span></span>` : `<button class="bt ${wxOn ? "on" : ""}" data-aoew="${esc(r.hero)}" type="button" ${wxOn || wxLeft ? "" : "disabled"}>🛡 ${wxc ? `蠱惑 ${esc(cardLabel(g, wxc))}` : wxOn ? "出無懈" : "無懈"}</button>`;
        return `<div class="row ${h.side}"><span class="no">${i + 1}</span><span class="nm">${esc(heroName(g, h.key))}<small>${my ? "我方" : "對方"}・${h.role === "main" ? "主將" : "副將"}</small></span>${arm}${resp}${wx}</div>`;
      })
      .join("");
    return `<div class="sx-aoebg"></div><div class="sx-aoe">
      <div class="big"><div class="t">${esc(def.name)}</div>${def.img ? `<div class="ic" style="background-image:url('${esc(def.img)}')"></div>` : `<div class="ic"></div>`}
        <div class="by"><b class="${u ? u.side : ""}">${u ? esc(heroName(g, u.key)) : ""}</b> 使用・每人都要出${needName}</div></div>
      <div class="rt"><div class="hd">照結算順序，每位要怎麼應對？<span class="wx">你手上無懈：${d.wx.length} 張（兩將加總）${d.guhuo ? "，可以蠱惑一次" : ""}</span></div>
        <div class="cols"><span></span><span>武將</span><span>防具</span><span>出${needName}</span><span>無懈可擊</span></div>
        <div class="rows">${rows}</div>
        <div class="ft"><span class="msg">點「${needName}」那格換一張或改成不出。雙方都按確定後照順序結算，選的牌到時候不在手上就算沒出。</span><span class="due">⏱ <b class="num" id="sxDue2"></b>秒</span><button class="sx-btn main" data-sx="confirm" type="button">確定</button></div></div></div>`;
  }
  // 左慈化身（12-16 使用者）：化身畫成武將卡，下面每個技能一顆按鈕；新拿到的一張張飛進來；長按卡看全文
  const hsSeen = new Map(); // 化身 key → 第一次看到的時間（重畫時接著演，不會重來或中斷）
  function huashenHtml(g) {
    const ask = g.ask;
    const d = ask && ask.data;
    if (!d || d.type !== "pickOne" || d.skill !== "huashen" || !d.huashen) return "";
    const vs = new Set(d.choices.map((c) => c.v));
    const now = Date.now();
    let n = 0;
    const cards = d.huashen
      .map((x) => {
        if (!hsSeen.has(x.key)) hsSeen.set(x.key, { t: now, delay: n++ * 0.35 });
        const sn = hsSeen.get(x.key);
        const delay = sn.delay - (now - sn.t) / 1000;
        const fresh = delay > -0.7;
        const on = d.cur && d.cur.startsWith(x.key + ":");
        const bts = x.skills
          .map((sk) => {
            const v = x.key + ":" + sk;
            if (d.cur === v) return `<span class="sk2 cur">✓ ${esc(skillName(g, sk))}・使用中</span>`;
            return vs.has(v) ? `<button class="sk2" data-choice="${esc(v)}" type="button">${esc(skillName(g, sk))}</button>` : "";
          })
          .join("");
        return `<div class="hsc ${on ? "on" : ""} ${fresh ? "new" : ""}" style="${fresh ? `animation-delay:${delay.toFixed(2)}s` : ""}">
          <div class="sx-hero" data-lp="hero:${esc(x.key)}"><div class="hd">${kd(g, x.key)}<span>${heroDef(g, x.key).hp}血</span></div><div class="pic">${pic(g, x.key)}</div><div class="nm">${esc(heroName(g, x.key))}</div></div>${bts}</div>`;
      })
      .join("");
    const keep = d.choices.find((c) => c.v === "keep");
    return `<div class="sx-aoebg"></div><div class="sx-hsbox"><h3>${colorNames(g, esc(ask.prompt || ""))}<small>化身 ${d.huashen.length} 張・長按武將看技能全文</small></h3>
      <div class="hsl">${cards}</div>
      <div class="ft"><span class="msg">點武將下面的技能就換成那個技能。</span><span class="due">⏱ <b class="num" id="sxDue2"></b>秒</span>${keep ? `<button class="sx-btn main" data-choice="keep" type="button">${esc(keep.label)}</button>` : ""}</div></div>`;
  }
  // 五穀豐登彈窗（12-16 使用者手繪）：左大牌、右亮出的牌（被拿走的寫誰拿）、下面拿牌順序、最下面無懈 Yes/No
  function wuguHtml(g) {
    const W = g.wugu;
    if (!W) return "";
    const ask = g.ask;
    const d = ask && ask.data;
    const def = cardDef(g, "wugu");
    const u = heroById(g, W.user);
    const cur = W.cur ? heroById(g, W.cur) : null;
    const myPick = d && d.type === "pickCards" && d.wugu;
    const myWx = d && d.type === "wuxie" && d.trick === "wugu" && !d.aoe;
    const nm = (h) => (h ? `<b class="${h.side}">${esc(heroName(g, h.key))}</b>` : "");
    const cards = W.cards
      .map((c) => {
        const by = W.taken[c.id] ? heroById(g, W.taken[c.id]) : null;
        const can = myPick && !by && d.cards.includes(c.id);
        return `<div class="wc ${by ? "gone" : ""} ${can ? "can" : ""}" ${can ? `data-wg="${esc(c.id)}"` : ""}>${cardHtml(g, c)}${by ? `<span class="who ${by.side}">${esc(heroName(g, by.key))}</span>` : ""}</div>`;
      })
      .join("");
    const NUM = "①②③④⑤⑥⑦⑧";
    const order = W.order
      .map((id, i) => {
        const h = heroById(g, id);
        if (!h) return "";
        const got = Object.values(W.taken).includes(id);
        const blk = W.blocked.includes(id);
        return `<span class="od ${h.side} ${id === W.cur ? "cur" : ""} ${got || blk ? "done" : ""}">${NUM[i] || i + 1} ${esc(heroName(g, h.key))}${blk ? "<small>被無懈</small>" : ""}</span>`;
      })
      .join("");
    let ft;
    const due = `<span class="due">⏱ <b class="num" id="sxDue2"></b>秒</span>`;
    if (myWx) {
      const n = d.options.length;
      const gh = d.guhuo ? `<button class="sx-btn" data-gh="wuxie" type="button">蠱惑</button>` : "";
      ft = `<span class="msg">${d.cancelled ? `要反無懈，讓 ${nm(cur)} 照樣拿牌嗎？` : `要無懈，讓 ${nm(cur)} 拿不到牌嗎？`}<small>（你有 ${n} 張）</small></span>${due}<button class="sx-btn" data-sx="wxskipall" type="button">這次五穀都不無懈</button><button class="sx-btn" data-sx="pass" type="button">No</button>${gh}<button class="sx-btn main" data-sx="wxquick" type="button" ${n ? "" : "disabled"}>Yes</button>`;
    } else if (myPick) ft = `<span class="msg">輪到 ${nm(cur)}：點一張牌拿走</span>${due}`;
    else {
      const w = g.waiting;
      const txt = !cur ? "分完了" : w && w.kind === "wuxie" ? `等${w.to.length > 1 ? "雙方" : "對方"}決定要不要無懈（${esc(heroName(g, cur.key))}）` : `等 ${esc(heroName(g, cur.key))} 選牌`;
      ft = `<span class="msg">⏳ ${txt}</span>`;
    }
    return `<div class="sx-aoebg"></div><div class="sx-aoe sx-wugu">
      <div class="big"><div class="t">${esc(def.name)}</div>${def.img ? `<div class="ic" style="background-image:url('${esc(def.img)}')"></div>` : `<div class="ic"></div>`}
        <div class="by">${nm(u)} 使用・每人拿一張</div></div>
      <div class="rt"><div class="wcs">${cards}</div>
        <div class="ods">${order}</div>
        <div class="ft">${ft}</div></div></div>${myWx ? ghPickHtml(g) : ""}`;
  }
  // 彈窗裡用蠱惑當無懈：疊一個小窗選要蓋哪一張
  function ghPickHtml(g) {
    const gh = ghOf(g.ask && g.ask.data);
    if (!gh || !sel || sel.gh !== "wuxie") return "";
    const cs = handOf(g, gh.hero).filter((c) => gh.cards.includes(c.id));
    return `<div class="sx-aoebg top"></div><div class="sx-aoewx"><h3>蠱惑</h3><p>選一張手牌蓋下去，當【${esc(cardDef(g, "wuxie").name)}】用<small>（對手可以質疑）</small></p>
      <div class="bb gh">${cs.map((c) => `<button class="sx-btn" data-ghc="${esc(c.id)}" type="button">${esc(cardLabel(g, c))}</button>`).join("")}<button class="sx-btn main" data-gh="wuxie" type="button">返回</button></div></div>`;
  }
  // 大彈窗之後的反無懈：疊一個小窗（12-16 使用者）
  function aoeWxHtml(g) {
    const ask = g.ask;
    const d = ask && ask.data;
    if (!d || d.type !== "wuxie" || !d.aoe) return "";
    if (sel && sel.gh) return ghPickHtml(g);
    return `<div class="sx-aoebg top"></div><div class="sx-aoewx"><h3>🛡 ${d.cancelled ? "要抵銷這張無懈嗎？" : "反無懈？"}</h3><p>${colorNames(g, esc(ask.prompt || ""))}<small>（你手上還有 ${d.options.length} 張）</small></p>
      <div class="bb"><button class="sx-btn" data-sx="pass" type="button">不出</button>${d.guhuo ? `<button class="sx-btn" data-gh="wuxie" type="button">蠱惑</button>` : ""}<button class="sx-btn main" data-sx="wxquick" type="button" ${d.options.length ? "" : "disabled"}>出無懈</button></div></div>`;
  }
  function send(data) {
    if (!gRef || !gRef.ask || sending) return;
    sending = true;
    setTimeout(() => (sending = false), 400);
    PG.fx && PG.fx.vibrate && PG.fx.vibrate(20);
    ctxRef.send("answer", Object.assign({ askId: gRef.ask.askId }, data));
  }

  // ================= key／view／update =================
  function key(g) {
    const hs = (g.heroes || []).map((h) => [h.id, h.hp, h.maxHp, h.alive, h.handCount, h.cell, h.chained, h.flipped, Object.values(h.equip).map((c) => (c ? c.id : "")).join(","), h.judge.length].join(".")).join("|");
    const hand = (g.hands || []).map((h) => h.hero + ":" + h.cards.map((c) => c.id).join(",")).join("|");
    const w = g.waiting ? g.waiting.askId + ":" + g.waiting.answered.join(",") : "";
    const turn = g.turn ? g.turn.hero + g.turn.phase : "";
    return [g.phase, g.paused, g.ask ? g.ask.askId : "", w, turn, hs, hand, (g.pool || []).map((p) => (p.by ? 1 : 0) + (p.key || "")).join(""), (g.drafted || []).join(","), ver, g.winner || "", (g.again || []).join(","), logKey(g), g.wugu ? JSON.stringify([g.wugu.taken, g.wugu.cur, g.wugu.blocked]) : ""].join("#");
  }

  const logKey = (g) => {
    const l = g.log && g.log[g.log.length - 1];
    return l ? l.i : "";
  };

  function wrap(inner, land) {
    return `<div class="sx sx-ph ${land ? "land" : ""}"><div class="sx-scroll">${inner}</div>
      <div class="sx-rotate"><div class="ic">📱</div><div>請把手機<b>橫拿</b></div><div style="opacity:.7;font-size:.85rem">殺三國的手機畫面是橫向的</div></div></div>`;
  }
  function headBar(g, title, sub) {
    const side = g.me;
    return `<div class="bar"><span class="sx-badge ${side}">${side ? sideName(side) : "觀戰"}</span>
      <div class="grow"><h1 class="serif">${esc(title)}</h1>${sub ? `<div class="sx-muted" style="font-size:.75rem">${sub}</div>` : ""}</div>
      <button class="sx-btn" data-howto type="button" style="min-height:32px;padding:.2em .8em">?</button></div>`;
  }

  function viewFn(g, ctx) {
    ctxRef = ctx;
    gRef = g;
    if (g.spectator) return wrap(`${headBar(g, "殺三國", "這局只有兩位玩家，你在觀戰")}<div class="msg"><div class="big">⚔️ 觀戰中</div><div class="sx-muted">戰況請看 iPad</div></div>`);
    if (g.phase === "toss") return wrap(tossView(g), true);
    if (g.phase === "draft") return wrap(draftView(g), true);
    if (g.phase === "assign") return wrap(assignView(g), true);
    if (g.phase === "ready") return wrap(readyView(g), true);
    if (g.phase === "final") return wrap(finalView(g), true) + ctx.pausedHtml(g);
    return wrap(battleView(g), true) + ctx.pausedHtml(g);
  }

  // ---- 開局：先後手（iPad 上抽）----
  function tossView(g) {
    return `${headBar(g, "第一幕・先後手抽牌")}
      <div class="msg"><div style="font-size:48px">🎴</div><div class="big">請到 iPad 上抽兵符</div>
      <div class="sx-muted">把任一張暗牌拖到紅區或藍區，翻開決定誰先選將、誰先攻</div>
      <div class="sx-muted" style="font-size:.8rem">抽到「選將」：先選人、戰鬥後攻；抽到「先攻」：後選人、戰鬥先攻</div></div>`;
  }

  // ---- 開局：輪選（iPad 上點，手機顯示自己選到誰、暗將揭曉）----
  function draftView(g) {
    const me = meId();
    const step = g.draft.seq[g.draft.step];
    const myTurn = step && step.pid === me;
    const role = g.picker === me ? "你抽到「選將」：先選人、戰鬥後攻" : "你抽到「先攻」：後選人、戰鬥先攻";
    // 照選到的先後排（新選到的放最後面，才會一格格往右填）
    const got = (g.pool || []).filter((p) => p.by === me);
    got.forEach((p) => !draftOrder.includes(p.slot) && draftOrder.push(p.slot));
    const mine = draftOrder.map((sl) => got.find((p) => p.slot === sl)).filter(Boolean);
    const cards = mine
      .map((p) => {
        if (!p.key) return "";
        return `<div class="sx-hero" data-lp="hero:${esc(p.key)}" data-hero="${esc(p.key)}"><div class="hd">${kd(g, p.key)}<span>${heroDef(g, p.key).hp}血</span></div>
          <div class="pic">${pic(g, p.key)}</div><div class="nm">${esc(heroName(g, p.key))}</div>${p.dark ? `<div class="sk" style="color:var(--sx-red)">暗將・只有你看得到</div>` : `<div class="sk">點一下看技能</div>`}</div>`;
      })
      .join("");
    // 12-15 照使用者的 1.html：五格位置，選到的武將一位位飛進來，還沒選的是虛線空格
    const empty = Array.from({ length: Math.max(0, 5 - mine.length) }, (_, i) => `<div class="sx-slot"><b>${mine.length + i + 1}</b><span>等待選將…</span></div>`).join("");
    return `${headBar(g, "第二幕・十將輪選", role)}
      <div class="msg"><div class="big ${myTurn ? "sx-red" : ""}">${myTurn ? `輪到你：到 iPad 上選 ${step.n} 位武將` : step ? "對手正在 iPad 上選將…" : "選將完成"}</div>
      <div class="sx-muted" style="font-size:.8rem">已選 ${mine.length}／5 位${mine.some((p) => p.dark) ? "，暗將在這裡揭曉" : ""}</div>
      <div class="mine">${cards}${empty}</div></div>`;
  }

  // ---- 選主副將（照 1.html）----
  function assignView(g) {
    const me = meId();
    const asked = g.ask && g.ask.kind === "assign";
    const mine = g.drafted || [];
    const oppDone = g.waiting && g.waiting.answered.some((p) => p !== me);
    if (!asked) {
      return `${headBar(g, "五將進場・設定主副將")}
        <div class="msg"><div style="font-size:44px">✅</div><div class="big">已確定出戰</div><div class="sx-muted">等待對手設定主副將…雙方都確定後一起公開</div></div>`;
    }
    if (assignPick.main && !mine.includes(assignPick.main)) assignPick = { main: null, sub: null };
    const cards = mine
      .map((k) => {
        const tag = assignPick.main === k ? `<span class="tag main">主將・後排</span>` : assignPick.sub === k ? `<span class="tag sub">副將・前排</span>` : "";
        const selCls = assignPick.main === k || assignPick.sub === k ? "sel" : "";
        return `<div class="sx-hero ${selCls}" data-assign="${esc(k)}" data-lp="hero:${esc(k)}"><div class="hd">${kd(g, k)}<span>${heroDef(g, k).hp}血</span></div>
          <div class="pic">${pic(g, k)}</div><div class="nm">${esc(heroName(g, k))}</div><div class="sk">${heroDef(g, k).skills.map((s) => esc(skillName(g, s))).join("・")}</div>${tag}</div>`;
      })
      .join("");
    const nm = (k) => (k ? esc(heroName(g, k)) : `<span class="sx-muted">尚未選擇</span>`);
    return `${headBar(g, "五將進場・設定主副將", "點武將：第一下設主將、第二位設副將，再點一次取消；長按看技能。其餘 3 位作廢")}
      <div class="sx-assign">${cards}</div>
      <div class="sx-foot2"><div class="sx-slots"><span class="sx-badge red">主將・後排</span>${nm(assignPick.main)}<span class="sx-muted">｜</span><span class="sx-badge blue">副將・前排</span>${nm(assignPick.sub)}</div>
      <div class="grow sx-waitmsg">${oppDone ? "對手已確定" : ""}</div>
      <button class="sx-btn main" data-sx="assign" type="button" ${assignPick.main && assignPick.sub ? "" : "disabled"}>確定出戰</button></div>`;
  }

  // ---- 開戰展示 ----
  // 12-15：照陣營排（我方主・副 VS 對方副・主），每張卡上面標「紅方・主將」，不再照行動順序混在一起
  function readyView(g) {
    const asked = g.ask && g.ask.kind === "ready";
    const H = (side, role) => (g.heroes || []).find((h) => h.side === side && h.role === role);
    const card = (h) =>
      h
        ? `<div class="sx-hero sx-rdy ${h.side}" data-lp="hero:${esc(h.key)}" data-hero="${esc(h.key)}">
          <div class="rib ${h.side}">${h.owner === meId() ? "我方" : "對方"}・${sideName(h.side)}${h.role === "main" ? "主將" : "副將"}</div>
          <div class="hd">${kd(g, h.key)}<span>${heroDef(g, h.key).hp}血${h.role === "main" ? "＋1" : ""}</span></div><div class="pic">${pic(g, h.key)}</div>
          <div class="nm">${esc(heroName(g, h.key))}</div><div class="sk">${h.skills.map((s) => esc(skillName(g, s))).join("・")}</div></div>`
        : "";
    // 12-16 使用者：跟 iPad 同方向（藍主、藍副 VS 紅副、紅主）
    const cols = `${card(H("blue", "main"))}${card(H("blue", "sub"))}<div class="sx-vs">VS</div>${card(H("red", "sub"))}${card(H("red", "main"))}`;
    return `${headBar(g, "開戰展示", "四將上場！點武將看技能全文，看完按「開始」")}
      <div class="sx-assign sx-rdyrow">${cols}</div>
      <div class="sx-foot2"><div class="grow sx-waitmsg">${asked ? "雙方都按「開始」才開打" : "已按開始，等待對手…"}</div>
      ${asked ? `<button class="sx-btn main" data-sx="ready" type="button">開始</button>` : ""}</div>`;
  }

  // ---- 結束 ----
  function meName(g) {
    const acc = PG.auth && PG.auth.state.account;
    if (acc) return acc.name; // 有登入：排行榜上的名字
    const me = (g.sides || []).find((s) => s.id === meId());
    return (me && me.name) || "";
  }
  function finalView(g) {
    const me = meId();
    const win = g.winner === me;
    const side = (g.sides || []).find((s) => s.id === g.winner);
    return `${headBar(g, "對戰結束")}
      <div class="sx-done ph-main"><div><div style="font-size:56px">${win ? "🏆" : "🏳️"}</div><h2 class="${win ? "sx-red" : "sx-blue"}">${win ? "勝利！" : "敗北"}</h2>
      <div class="sx-muted">${side ? sideName(side.side) : ""}獲勝・共 ${g.round || 0} 輪</div>
      <div class="sx-endbtns">${
        (g.again || []).includes(me)
          ? `<span class="sx-waitmsg">已按再來一局，等對手…</span>`
          : `<button type="button" class="sx-btn main" data-sx="again">⚔ 再來一局${(g.again || []).length ? "（對手已按）" : ""}</button>`
      }<button type="button" class="sx-btn" data-sx="lobby">回大廳</button>
      <button type="button" class="sx-btn" data-rank-name="${esc(meName(g))}" onclick="PG.openSanshaRank({ name: this.dataset.rankName })">🏆 看排行榜</button></div></div></div>`;
  }

  // ================= 戰鬥 =================
  function pickView(g) {
    const mine = myHeroes(g);
    const ask = g.ask;
    const want = ask && ask.data && ask.data.hero && mine.some((h) => h.id === ask.data.hero) ? ask.data.hero : null;
    // 新的詢問指定了某位武將（出牌、回應、棄牌）→ 自動切過去
    if (ask && want && viewAsk !== ask.askId) {
      viewAsk = ask.askId;
      view = want;
    }
    if (!view || !mine.some((h) => h.id === view)) {
      const t = g.turn && mine.find((h) => h.id === g.turn.hero);
      view = (t || mine.find((h) => h.role === "main") || mine[0] || {}).id || null;
    }
    return view;
  }

  function hpHtml(h) {
    return `<span class="sx-hp">${Array.from({ length: h.maxHp }, (_, i) => `<i class="${i < h.hp ? "" : "off"}">♥</i>`).join("")}</span>`;
  }

  function battleView(g) {
    const mine = myHeroes(g);
    if (!mine.length) return `${headBar(g, "殺三國")}<div class="msg">…</div>`;
    resetSel(g);
    const vid = pickView(g);
    const h = heroById(g, vid);
    const other = mine.find((x) => x.id !== vid);
    const opp = (g.heroes || []).filter((x) => x.owner !== meId());
    const ask = g.ask;
    const wpn = h.equip.weapon ? cardDef(g, h.equip.weapon.key).name : "空手";
    const playOpt = ask && ask.data.type === "play" ? ask.data.options : [];
    const skillChips = h.skills
      .map((s) => {
        const off = h.skillsOff && s !== "chanyuan" && !(s === "buji" || s === "gujun"); // 纏怨發作
        const can = playOpt.some((o) => o.type === "skill" && o.skill === s) && ask.data.hero === h.id;
        const on = sel.opt && sel.opt.type === "skill" && sel.opt.skill === s;
        const rule = s === "buji" || s === "gujun";
        return `<button class="sx-chip ${rule ? "rule" : ""} ${can ? "act" : ""} ${on ? "on" : ""} ${off ? "dead" : ""}" data-skill="${esc(s)}" data-lp="skill:${esc(s)}" type="button">${esc(skillName(g, s))}</button>`;
      })
      .join("");
    // 其他可發動的技能（激將、丈八、黃天：不是自己的技能名）
    const extra = playOpt
      .filter((o) => o.type === "skill" && !h.skills.includes(o.skill) && ask.data.hero === h.id)
      .map((o) => `<button class="sx-chip act ${sel.opt && sel.opt.skill === o.skill ? "on" : ""}" data-skill="${esc(o.skill)}" type="button">${esc(o.label || o.skill)}</button>`)
      .join("");
    // 12-15 使用者的 手機出牌介面.html：左上我方（兩將頭像、武將技、裝備、判定區）｜中間對手兩將（體力＋五格裝備）｜右邊最近動作
    const st = [];
    if (h.chained) st.push("⛓橫置");
    if (h.flipped) st.push("蓋牌");
    if (h.onCard.length) st.push(`武將牌上 ${h.onCard.length}`);
    // 12-15 使用者：裝備、判定區改成半張大的小卡（判定牌橫放）
    const jd = h.judge.map((c) => `<span class="jdw">${miniCard(g, c)}</span>`).join("");
    const top = `<div class="sx-top v2">
      <div class="sx-mecol">
        <div class="sx-me">
          <button class="sx-av big ${h.alive ? "" : "dead"}" data-lp="hero:${esc(h.key)}" type="button">${pic(g, h.key)}</button>
          ${other ? `<button class="sx-av small ${other.alive ? "" : "dead"}" data-view="${esc(other.id)}" type="button">${pic(g, other.key)}</button>` : ""}
          <span class="sx-cnt ${g.me}">${esc(firstChar(g, h.key))}・${h.handCount}張</span>
        </div>
        <div class="sx-who">
          <div class="l1"><span class="sx-rp ${g.me}">${h.role === "main" ? "主將" : "副將"}</span><b>${esc(heroName(g, h.key))}</b>${hpHtml(h)}${st.map((t) => `<span class="stt">${esc(t)}</span>`).join("")}</div>
          <div class="l2"><span class="lb">武將技</span>${skillChips}${extra}<span class="rg">攻擊距離 ${h.range}</span></div>
          <div class="l4">${EQ_SLOTS.filter((k) => h.equip[k]).map((k) => miniCard(g, h.equip[k])).join("") || `<span class="none">空手</span>`}${jd ? `<span class="jdz">${jd}</span>` : ""}${h.tian && h.tian.length ? `<span class="tianz"><span class="lb">田</span><span class="pile">${h.tian.slice(-3).map((c) => miniCard(g, c)).join("")}</span><b>${h.tian.length}</b></span>` : ""}</div>
        </div>
      </div>
      ${infoHtml(g, opp)}</div>`;
    // 背景大字：主／侍（照 設計檔/手機.html）
    const bgch = `<img class="sx-bgch" src="/img/sansha-ui/bg-${h.role === "main" ? "main" : "sub"}.png" alt="" aria-hidden="true">`;
    return `${bgch}${top}<div class="sx-handarea">${handHtml(g, h)}${peekHtml(g, other)}</div>${askHtml(g, h)}${footHtml(g)}${aoeHtml(g)}${aoeWxHtml(g)}${wuguHtml(g)}${huashenHtml(g)}`;
  }

  const EQ_SLOTS = ["weapon", "armor", "offHorse", "defHorse", "treasure"];
  const EQ_NAME = { weapon: "武器", armor: "防具", offHorse: "進攻馬（-1）", defHorse: "防禦馬（+1）", treasure: "寶物" };
  const EQ_SYM = { weapon: "⚔", armor: "🛡", offHorse: "🐎", defHorse: "🐎", treasure: "◈" };
  // 裝備、判定區的小卡：半張大，圖＋名字＋花色點數
  // 場上的牌現在能不能點（巧變移動場上的牌）
  function fieldPick(g, c) {
    const d = g.ask && g.ask.data;
    if (!c || !d || d.type !== "pickCards" || !(d.cards || []).includes(c.id)) return "";
    return ` data-pick="${esc(c.id)}"`;
  }
  function fieldPickCls(g, c) {
    return fieldPick(g, c) ? (sel && sel.cards.includes(c.id) ? " pickable picked" : " pickable") : "";
  }
  function fieldOwner(g, id) {
    for (const h of g.heroes || []) {
      if (Object.values(h.equip || {}).some((c) => c && c.id === id)) return { h, zone: "裝備" };
      if ((h.judge || []).some((c) => c.id === id)) return { h, zone: "判定區" };
    }
    return null;
  }
  function miniCard(g, c) {
    const d = cardDef(g, c.key);
    return `<span class="sx-card mini ${cardKind(g, c)}${fieldPickCls(g, c)}" data-lp="card:${esc(c.key)}"${fieldPick(g, c)}><span class="t"><b>${esc(d.name)}</b></span>
      ${d.img ? `<span class="ic pic" style="background-image:url('${esc(d.img)}')"></span>` : `<span class="ic">${esc(d.name.slice(0, 1))}</span>`}<span class="st ${isRed(c) ? "r" : "b"}">${SUIT[c.suit] || ""}${RANK[c.rank] || c.rank || ""}</span></span>`;
  }
  // 五格裝備欄（有裝＝實框圖示、沒裝＝虛線空格）
  function equipSlots(g, h) {
    return `<span class="eqs">${EQ_SLOTS.map((k) => {
      const c = h.equip[k];
      return c ? `<i class="on ${k}${fieldPickCls(g, c)}"${fieldPick(g, c)} title="${EQ_NAME[k]}：${esc(cardDef(g, c.key).name)}">${EQ_SYM[k]}</i>` : `<i class="off" title="${EQ_NAME[k]}：未裝備"></i>`;
    }).join("")}</span>`;
  }

  // 另一位武將的手牌：縮在右上（看得到牌），點一下浮出來看，收起再縮回去
  let peekFloat = false;
  let shownView = null;
  function peekHtml(g, o) {
    if (!o || !o.alive || askShowsOthers(g)) return "";
    const cs = handOf(g, o.id);
    const role = o.role === "main" ? "主" : "副";
    const cards = cs.map((c) => cardHtml(g, c, {})).join("") || `<div class="empty">沒有手牌</div>`;
    return `${peekFloat ? `<div class="sx-peekbg" data-peekclose></div>` : ""}<div class="sx-peek ${peekFloat ? "float" : ""}" data-peek>
      <div class="ph"><span class="sx-rp ${g.me}">${role}</span><b>${esc(heroName(g, o.key))}・${o.handCount}張</b><small>點擊浮出</small></div>
      <div class="fh"><span class="sx-rp ${g.me}">${role}將</span><b>${esc(heroName(g, o.key))}手牌（${o.handCount}張）</b><span class="lb">裝備</span>${equipSlots(g, o)}<button class="sx-btn" data-peekclose type="button">收起 ✕</button></div>
      <div class="cards">${cards}</div></div>`;
  }

  // ---- 右上資訊區（12-15 試玩）：對手兩將的體力、手牌、裝備＋最近動作，讓人知道現在打到哪裡 ----
  function infoHtml(g, opp) {
    const rows = [...opp]
      .sort((a, b) => (a.role === "main" ? 1 : 0) - (b.role === "main" ? 1 : 0))
      .map((o) => {
        const st = [o.chained ? `<i class="st">⛓</i>` : "", o.tian && o.tian.length ? `<i class="st tian">田${o.tian.length}</i>` : "", ...o.judge.map((c) => `<i class="st">${esc(cardDef(g, c.key).name.slice(0, 1))}</i>`)].join("");
        return `<button class="sx-orow ${o.side} ${o.alive ? "" : "dead"}" data-lp="hinfo:${esc(o.id)}" type="button">
          <b>${esc(heroName(g, o.key))}</b><span class="hp">♥${o.alive ? o.hp : 0}</span><span class="hcb" title="手牌 ${o.handCount} 張">${o.handCount}</span>${st}${equipSlots(g, o)}</button>`;
      })
      .join("");
    const logs = (g.log || []).filter((l) => l.type !== "timing" && !(l.type === "pass" && l.need === "wuxie")).slice(-4);
    const lines = logs
      .map((l, i) => {
        const h = l.hero ? heroById(g, l.hero) : null;
        return `<p class="${i === logs.length - 1 ? "new" : ""}"><em class="${h ? h.side : ""}"></em>${esc(l.text || "")}</p>`;
      })
      .join("");
    return `<div class="sx-info2"><div class="opps"><span class="lbl">對手</span>${rows}</div><div class="logs">${lines || `<p class="sx-muted">還沒有動作</p>`}</div></div>`;
  }
  // 現在在等誰、等什麼（伺服器 waiting.hero／need／topic）
  const WAIT_KIND = { discard: "棄牌", skill: "決定要不要發動技能", chooseCard: "選牌", guanxing: "觀星排牌", ffBasic: "棄一張基本牌（殺自己人）", rescue: "決定要不要出【桃】救人", assign: "設定主副將", ready: "按開始", aoe: "選怎麼應對" };
  function waitWhat(g, w) {
    if (!w) return "";
    if (w.kind === "beat") return "⏳ 判定中…看 iPad";
    const left = w.to.filter((p) => !w.answered.includes(p));
    const h = w.hero ? heroById(g, w.hero) : null;
    const who = h ? esc(heroName(g, h.key)) : left.length > 1 ? "雙方" : left[0] === meId() ? "你" : "對手";
    let act = "";
    if (w.kind === "play") act = "出牌中";
    else if (w.kind === "respond") {
      const src = w.source ? heroById(g, w.source) : null;
      act = `決定要不要出【${w.need === "shan" ? "閃" : w.need === "tao" ? "桃" : "殺"}】${w.card ? `（${src ? esc(heroName(g, src.key)) + " 的" : ""}【${esc(w.card)}】）` : ""}`;
    } else if (w.kind === "wuxie" && w.about && w.about.aoe && !w.to.includes(meId())) {
      // 南蠻萬箭的無懈連鎖只問一方（12-16）
      return `⏳ 等對方決定要不要${w.about.cancelled ? "反無懈" : "再出無懈"}`;
    } else if (w.kind === "wuxie") {
      const ab = w.about;
      const tg = ab && ab.target ? heroById(g, ab.target) : null;
      act = `決定要不要出【無懈可擊】${ab ? `（${ab.cancelled ? "反擋" : "擋"}【${esc(cardDef(g, ab.trick).name)}】${tg ? "→" + esc(heroName(g, tg.key)) : ""}）` : ""}`;
    } else act = `${w.topic ? `【${esc(w.topic)}】` : ""}${WAIT_KIND[w.kind] || "選擇"}`;
    return `⏳ 等 ${who}：${act}`;
  }

  // ---- 手牌區：依詢問決定哪些牌能點 ----
  function cardState(g, c) {
    const ask = g.ask;
    if (!ask) return { ok: false };
    const d = ask.data;
    const t = d.type;
    if (t === "play") {
      if (sel.opt && sel.opt.type === "skill") return { ok: (sel.opt.cards || []).includes(c.id), on: sel.cards.includes(c.id) };
      const o = d.options.find((x) => x.type === "card" && x.cardId === c.id);
      return { ok: !!o, on: sel.opt && sel.opt.cardId === c.id };
    }
    if (sel.gh && ghOf(d)) return { ok: ghOf(d).cards.includes(c.id), on: sel.cards[0] === c.id };
    if (t === "respond") {
      if (sel.zhangba) {
        const z = d.ways.find((w) => w.way === "zhangba");
        return { ok: !!z && z.cards.includes(c.id), on: sel.cards.includes(c.id) };
      }
      return { ok: d.ways.some((w) => w.cardId === c.id), on: sel.cards.includes(c.id) };
    }
    if (t === "wuxie" || t === "rescue") return { ok: d.options.some((o) => o.cardId === c.id), on: sel.cards[0] === c.id };
    if (t === "pickCards" || t === "cardAndTarget") return { ok: d.cards.includes(c.id), on: sel.cards.includes(c.id) };
    return { ok: false };
  }
  // 詢問的牌不在自己手上（五穀豐登、觀星、火攻展示…）→ 手牌區改顯示那幾張
  function askShowsOthers(g) {
    const d = g.ask && g.ask.data;
    if (!d) return null;
    if (d.type === "guanxing") return d.cards;
    if (d.type === "pickCards") {
      const mineIds = new Set([...allMyCards(g), ...myEquipCards(g), ...myTianCards(g)].map((c) => c.id));
      if (!d.cards.every((id) => mineIds.has(id))) return d.cards;
    }
    return null;
  }
  function handHtml(g, h) {
    const others = askShowsOthers(g);
    if (others) {
      const cs = others.map((id) => (g.cards && g.cards[id]) || { id, key: "?" });
      const d = g.ask.data;
      return `<div class="sx-hand center">${cs
        .map((c) => {
          if (d.type === "guanxing") {
            // 觀星（12-16 使用者：看不懂怎麼換順序）：照想摸的順序點牌，標「第 N 張摸」；沒點的放牌堆底
            const i = sel.top.indexOf(c.id);
            if (i >= 0) return cardHtml(g, c, { cls: "sel", chip: `第 ${i + 1} 張摸` });
            return cardHtml(g, c, { cls: sel.top.length ? "off" : "", chip: sel.top.length ? "放牌堆底" : "" });
          }
          const on = sel.cards.includes(c.id);
          const ow = fieldOwner(g, c.id); // 場上的牌標是誰的（巧變）
          return cardHtml(g, c, { cls: on ? "sel" : "", chip: on ? "已選取" : ow ? `${heroName(g, ow.h.key)}・${ow.zone}` : "" });
        })
        .join("")}</div>`;
    }
    // 技能、回應可以用裝備區或「田」的牌（強襲棄武器、武聖、急救、急襲…）：這次能用的也排進來
    const eqIds = usableIds(g);
    const eqs = Object.values(h.equip || {}).filter((c) => c && eqIds.includes(c.id));
    const tians = (h.tian || []).filter((c) => eqIds.includes(c.id));
    // 無懈、救人（12-19 使用者：主副將都能出）：另一位武將能出的牌也排進來，標「副將・X」，不用切換武將
    const ad = g.ask && g.ask.data;
    const mates = [];
    if (ad && (ad.type === "wuxie" || ad.type === "rescue") && !ad.aoe)
      for (const o of ad.options || []) {
        if (o.hero === h.id) continue;
        const x = heroById(g, o.hero);
        const c = x && [...handOf(g, x.id), ...Object.values(x.equip || {}).filter(Boolean)].find((y) => y.id === o.cardId);
        if (c && !mates.some((m) => m.c.id === c.id)) mates.push({ c, x });
      }
    // 蠱惑：正在看另一位武將時，把于吉的手牌排進來
    const gh = sel.gh && ghOf(ad);
    if (gh && gh.hero !== h.id) {
      const x = heroById(g, gh.hero);
      for (const c of handOf(g, gh.hero)) if (gh.cards.includes(c.id) && !mates.some((m) => m.c.id === c.id)) mates.push({ c, x });
    }
    // 青龍偃月刀追殺：激將、勤王可以用隊友手上的殺
    if (ad && ad.type === "pickCards" && ad.skill === "eq:qinglong")
      for (const x of myHeroes(g)) if (x.id !== h.id) for (const c of handOf(g, x.id)) if ((ad.cards || []).includes(c.id)) mates.push({ c, x });
    const mateOf = (c) => mates.find((m) => m.c === c);
    const cards = [...handOf(g, h.id), ...eqs, ...tians, ...mates.map((m) => m.c)];
    if (!cards.length) return `<div class="sx-hand"><div class="empty">${h.alive ? "沒有手牌" : "已陣亡"}</div></div>`;
    return `<div class="sx-hand" id="sxHand">${cards
      .map((c) => {
        const st = cardState(g, c);
        const cls = [st.on ? "sel" : "", g.ask && !st.ok ? "off" : ""].join(" ");
        const mt = mateOf(c);
        return cardHtml(g, c, { cls: cls + (mt ? " mate" : ""), chip: st.on ? "已選取" : mt ? `${mt.x.role === "main" ? "主將" : "副將"}・${heroName(g, mt.x.key)}` : eqs.includes(c) ? "裝備中" : tians.includes(c) ? "田" : c.muniu ? "木牛" : "" });
      })
      .join("")}</div>`;
  }

  // ---- 目標按鈕 ----
  function targetChips(g, ids, chosen, roles) {
    return `<div class="tg">${ids
      .map((id) => {
        const x = heroById(g, id);
        if (!x) return "";
        const mine = x.owner === meId();
        const k = chosen.indexOf(id);
        // 借刀殺人（12-16 使用者：第一第二個沒寫）：選到的標「拿刀」「被殺」
        const tag = roles && k >= 0 && roles[k] ? `<i class="role">${roles[k]}</i>` : "";
        return `<button class="sx-tg ${x.side} ${k >= 0 ? "on" : ""}" data-target="${esc(id)}" type="button">${tag}${mine ? "我方" : "敵"}${x.role === "main" ? "主" : "副"}・${esc(heroName(g, x.key))}</button>`;
      })
      .join("")}</div>`;
  }

  // 題目裡的武將名字用陣營顏色框起來（紅框＝紅方、藍框＝藍方）
  function colorNames(g, html) {
    const hs = (g.heroes || []).map((h) => ({ n: esc(heroName(g, h.key)), side: h.side })).sort((a, b) => b.n.length - a.n.length);
    if (!hs.length) return html;
    const re = new RegExp(hs.map((h) => h.n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|"), "g");
    return html.replace(re, (m) => `<span class="sx-nm ${(hs.find((h) => h.n === m) || {}).side || ""}">${m}</span>`);
  }

  // ---- 詢問列 ----
  function askHtml(g, h) {
    const ask = g.ask;
    if (!ask) {
      const w = g.waiting;
      let txt = "";
      if (w && g.turn) {
        const th = heroById(g, g.turn.hero);
        const mineTurn = th && th.owner === meId();
        const what = waitWhat(g, w);
        txt = w.to.includes(meId()) && w.answered.includes(meId()) ? `已回答，${what || "等待對手…"}` : what || (mineTurn ? `我方 ${esc(heroName(g, th.key))} 的回合` : `對手 ${esc(th ? heroName(g, th.key) : "")} 行動中…`);
      }
      return `<div class="sx-ask"><div class="q sx-waitmsg">${colorNames(g, txt)}</div></div>`;
    }
    const d = ask.data;
    const t = d.type;
    const prompt = colorNames(g, esc(ask.prompt || ""));
    const btn = (k, label, cls, dis) => `<button class="sx-btn ${cls || ""}" data-sx="${k}" type="button" ${dis ? "disabled" : ""}>${label}</button>`;
    if (t === "play") {
      const o = sel.opt;
      if (!o)
        return `<div class="sx-ask"><div class="q one">輪到你出牌：① 點亮的牌 ② 選目標 ③ 確認出牌<span class="sx-mini">殺 ${d.shaLeft || 0} 次・距離 ${d.range}</span></div></div>`;
      const needT = o.maxT > 0 && !(o.targets.length === 1 && o.targets[0] === d.hero && o.minT === 1);
      const tOk = !needT || (sel.targets.length >= o.minT && sel.targets.length <= o.maxT);
      const cOk = o.type !== "skill" || !o.cards || (sel.cards.length >= o.minC && sel.cards.length <= o.maxC);
      const title = o.type === "skill" ? `發動【${esc(o.label || skillName(g, o.skill))}】` : `使用 ${esc(o.label || "")}`;
      const need = [];
      if (o.type === "skill" && o.cards) need.push(`選 ${o.minC === o.maxC ? o.minC : `${o.minC}～${o.maxC}`} 張牌（已選 ${sel.cards.length}）`);
      const jd = o.type === "card" && o.key === "jiedao";
      if (jd) need.push(sel.targets.length === 0 ? "① 先選「拿刀」的人（要有武器）" : sel.targets.length === 1 ? "② 再選他要「殺」誰" : "按確認出牌");
      else if (needT) need.push(`選 ${o.minT === o.maxT ? o.minT : `${o.minT}～${o.maxT}`} 個目標`);
      return `<div class="sx-ask"><div class="q">${title}<small>${need.join("，")}${o.hint && !jd ? `｜${esc(o.hint)}` : ""}</small></div>
        ${needT ? targetChips(g, o.targets, sel.targets, jd ? ["🗡拿刀", "🎯被殺"] : null) : ""}
        ${o.fireOk ? `<button class="sx-tg ${sel.fire ? "on" : ""}" data-sx="fire" type="button">🔥 當火殺</button>` : ""}
        ${o.recastOk ? btn("recast", "重鑄", "") : ""}
        ${btn("cancel", "取消", "")}</div>`;
    }
    if (t === "respond") {
      const need = d.need === "shan" ? "閃" : "殺";
      const src = d.source ? heroById(g, d.source) : null;
      const ctxTxt = src ? `${esc(heroName(g, src.key))}${d.card ? ` 的【${esc(d.card)}】` : ""}` : d.card ? `【${esc(d.card)}】` : "";
      const bagua = d.ways.some((w) => w.way === "bagua");
      const zb = d.ways.some((w) => w.way === "zhangba");
      return `<div class="sx-ask"><div class="q sx-red">${d.total > 1 ? (d.left > 1 ? `需要打出 ${d.left} 張【${need}】` : `還要再打出 ${d.left} 張【${need}】`) : `需要打出【${need}】`}${d.left > 1 && !sel.gh && !sel.zhangba ? `<small>已選 ${sel.cards.length}／${d.left}</small>` : ""}${ctxTxt ? `<small>${ctxTxt}・${esc(heroName(g, heroById(g, d.hero).key))} 回應</small>` : ""}</div>
        ${bagua ? btn("bagua", "八卦陣判定", "jade") : ""}${zb ? `<button class="sx-tg ${sel.zhangba ? "on" : ""}" data-sx="zhangba" type="button">丈八：兩張當殺</button>` : ""}${ghToggles(g, d)}
        ${d.ways.length ? "" : `<span class="sx-waitmsg">沒有能出的牌</span>`}</div>`;
    }
    if (t === "wuxie" && d.target && heroById(g, d.target)) {
      // 講清楚擋的是哪張錦囊、對誰（我方／對方），打出去的結果是什麼（12-14）
      const tg = heroById(g, d.target);
      const us = d.user ? heroById(g, d.user) : null;
      const mine = tg.owner === meId();
      const nm = esc(heroName(g, tg.key));
      const trick = esc(cardDef(g, d.trick).name);
      void us;
      void trick;
      void mine;
      void nm;
      // 12-15 使用者：不要「我方・誰」標籤，名字直接用紅藍框
      return `<div class="sx-ask"><div class="q">${prompt}</div>${ghToggles(g, d)}</div>`;
    }
    if (t === "wuxie" || t === "rescue") {
      const has = d.options.length;
      return `<div class="sx-ask"><div class="q ${t === "rescue" ? "sx-red" : ""}">${prompt}<small>${has ? "點亮的牌再按確認" : "你沒有能出的牌"}</small></div>${ghToggles(g, d)}</div>`;
    }
    if (t === "yesNo") return `<div class="sx-ask"><div class="q">${prompt}</div>${btn("yes", "發動", "main")}${btn("no", "不發動", "")}</div>`;
    if (t === "pickOne")
      return `<div class="sx-ask"><div class="q">${prompt}</div><div class="tg">${d.choices.map((c) => `<button class="sx-tg" data-choice="${esc(c.v)}" type="button">${esc(c.label)}</button>`).join("")}</div></div>`;
    if (t === "pickTargets") return `<div class="sx-ask"><div class="q">${prompt}<small>選 ${d.min === d.max ? d.max : `${d.min}～${d.max}`} 個</small></div>${targetChips(g, d.targets, sel.targets)}</div>`;
    if (t === "pickCards") return `<div class="sx-ask"><div class="q">${prompt}<small>選 ${d.min === d.max ? d.max : `${d.min}～${d.max}`} 張（已選 ${sel.cards.length}）</small></div></div>`;
    if (t === "cardAndTarget") return `<div class="sx-ask"><div class="q">${prompt}<small>選一張牌和一個目標</small></div>${targetChips(g, d.targets, sel.targets)}</div>`;
    if (t === "guanxing") return `<div class="sx-ask"><div class="q">${prompt}<small>照你想摸到的順序點牌：先點的先摸到。沒點的放到牌堆底，再點一次可以取消</small></div></div>`;
    return `<div class="sx-ask"><div class="q">${prompt}</div></div>`;
  }

  // ---- 底列：階段、倒數、主要按鈕 ----
  function footHtml(g) {
    const ask = g.ask;
    const ph = g.turn ? g.turn.phase : "";
    const steps = `<div class="sx-steps">${PHASES.map(([k, n]) => `<span class="${ph === k ? "on" : ""}">${n}</span>`).join("")}</div>`;
    const timer = g.timerDue || g.paused ? `<div class="sx-timer">⏱ <b class="num" id="sxDue"></b>秒</div>` : "";
    let btns = "";
    if (ask) {
      const d = ask.data;
      const t = d.type;
      const b = (k, label, cls, dis) => `<button class="sx-btn ${cls || ""}" data-sx="${k}" type="button" ${dis ? "disabled" : ""}>${label}</button>`;
      if (t === "play") {
        const o = sel.opt;
        let ok = false;
        if (o) {
          const needT = o.maxT > 0 && !(o.targets.length === 1 && o.targets[0] === d.hero && o.minT === 1);
          const tOk = !needT || (sel.targets.length >= o.minT && sel.targets.length <= o.maxT);
          const cOk = o.type !== "skill" || !o.cards || (sel.cards.length >= o.minC && sel.cards.length <= o.maxC);
          ok = tOk && cOk;
        }
        const own = o && ok ? ffTargets(g, o) : [];
        if (own.length && sel.ffOk === ffKey(o))
          btns = `<span class="sx-ffwarn">⚠ ${own.map((x) => esc(heroName(g, x.key))).join("、")} 是自己人！</span>` + b("cancel", "取消", "") + b("confirm", "確定打自己人", "main");
        else btns = b("end", "結束出牌", "") + b("confirm", "確認出牌", "main", !ok);
      } else if (t === "respond") {
        const ok = sel.zhangba ? sel.cards.length === 2 : !!sel.cards[0];
        const many = d.left > 1 && !sel.gh && !sel.zhangba && sel.cards.length;
        btns = b("pass", "不出", "") + b("confirm", many ? (many < d.left ? `先出 ${many} 張` : `打出 ${many} 張`) : "打出", "main", !ok);
      } else if (t === "wuxie" || t === "rescue") btns = b("pass", "不出", "") + b("confirm", "打出", "main", !sel.cards[0]);
      else if (t === "pickCards") btns = (d.min === 0 ? b("none", d.ff ? "取消，不殺了" : "不用", "") : "") + b("confirm", "確認", "main", sel.cards.length < d.min || sel.cards.length > d.max);
      else if (t === "pickTargets") btns = (d.min === 0 ? b("none", "不發動", "") : "") + b("confirm", "確認", "main", sel.targets.length < d.min || sel.targets.length > d.max);
      else if (t === "cardAndTarget") btns = b("pass", "不發動", "") + b("confirm", "確認", "main", !(sel.cards[0] && sel.targets[0]));
      else if (t === "guanxing") btns = sel.top.length ? b("gxreset", "重排", "") + b("confirm", "放好了", "main") : b("gxbottom", "全部放牌堆底", "") + b("confirm", "照原樣放回", "main");
    }
    return `<div class="sx-foot2">${steps}${timer}<div class="grow"></div>${btns}</div>`;
  }

  function update(g, changed, ctx) {
    ctxRef = ctx;
    gRef = g;
    const tipN = g.tip ? g.tip.n : 0;
    if (tipSeen !== null && tipN && tipN !== tipSeen) PG.toast(g.tip.text);
    tipSeen = tipN;
    const due = document.getElementById("sxDue");
    if (due) ctx.setDue(due, g);
    const due2 = document.getElementById("sxDue2");
    if (due2) ctx.setDue(due2, g);
    if (changed) {
      const hand = document.getElementById("sxHand");
      if (hand) {
        hand.scrollLeft = handScroll;
        hand.addEventListener("scroll", () => (handScroll = hand.scrollLeft), { passive: true });
      }
    }
    if (g.phase !== "assign") assignPick = { main: null, sub: null };
    if (changed) cardsOut(g);
    if (changed) cardsIn(g);
    if (changed) orbit(g);
    showIn(g);
    fitHand();
    tableIn(g);
  }

  // 手牌依剩下的高度縮放（12-16 使用者：手機矮的時候手牌被上方蓋住、一下一行一下兩行牌會跳）
  // 另一位的手牌在右上，留一條讓它的牌頭字露出來
  const CARD_H = 132;
  function fitHand() {
    const area = document.querySelector(".sx-ph .sx-handarea");
    if (!area) return;
    const hasPeek = !!area.querySelector(".sx-peek:not(.float)");
    const room = area.clientHeight - (hasPeek ? 14 : 8);
    const z = Math.max(0.55, Math.min(1, room / (CARD_H + 22)));
    area.style.setProperty("--hz", z.toFixed(3));
  }
  window.addEventListener("resize", () => fitHand());

  // 換武將（輪到另一位、或點小頭像）：兩副手牌繞一圈交換位置（照 手機出牌介面.html orbitToActive／orbitToPeeking）
  function orbit(g) {
    if (g.phase !== "battle") {
      shownView = null;
      return;
    }
    const prev = shownView;
    shownView = view;
    if (!prev || prev === view) return;
    peekFloat = false;
    const hand = document.getElementById("sxHand");
    const pk = document.querySelector(".sx-ph .sx-peek");
    [hand, pk].forEach((el, i) => {
      if (!el) return;
      const c = i ? "sx-orb-out" : "sx-orb-in";
      el.classList.add(c);
      setTimeout(() => el.classList.remove(c), 560);
    });
  }


  // ================= 牌桌（12-20 使用者）：右上角（最近動作那格）顯示打出的錦囊／殺，無懈、閃、決鬥的殺一張張壓上去（約轉 5 度），結束蓋章 =================
  // 伺服器 g.table：{ id, kind: wuxie|sha|duel, base, by, target, items:[{key,by,via}], result, aoe, wugu, need, loser }
  // 五穀豐登的無懈：壓在五穀彈窗左邊那張大牌上
  const TB_HOLD = 1300; // 蓋章後停多久
  const TB_STAMP = { ok: ["生效", "ok"], blocked: ["擋下", "ng"], dodge: ["閃開", "dodge"], hit: ["命中", "ng"], saved: ["救活", "ok"], dead: ["陣亡", "ng"], fire: ["燒到", "ng"], miss: ["沒燒到", "dodge"], lose: ["輸", "ng"] };
  let tb = { id: null, n: 0, result: null, at: 0, el: null, timer: null };
  function tbCard(g, key, by, via, i, isBase, face, heroBase) {
    if (heroBase) {
      // 瀕死：桌上放那位武將
      const hd = heroDef(g, key);
      return `<div class="tc base hero"><b>瀕死</b><div class="pic" ${hd.img ? `style="background-image:url('${esc(hd.img)}')"` : ""}></div><i>${esc(hd.name)}</i></div>`;
    }
    const d = cardDef(g, key);
    const h = by ? heroById(g, by) : null;
    const kind = d.type === "basic" ? (key === "shan" ? "b" : key === "tao" || key === "jiu" ? "g" : "r") : "t";
    const rot = isBase ? 0 : i % 2 ? -5 : 5;
    const off = isBase ? 0 : 24 + Math.min(i, 5) * 8;
    return `<div class="tc k-${kind} ${isBase ? "base" : "on"}" style="--r:${rot}deg;--x:${off}px;--y:${isBase ? 0 : 12 + Math.min(i, 5) * 3}px">
      <b>${esc(d.name)}${face ? `<u class="${/[♥♦]/.test(face) ? "rd" : ""}">${esc(face)}</u>` : ""}</b><div class="pic" ${d.img ? `style="background-image:url('${esc(d.img)}')"` : ""}></div>
      ${isBase ? "" : `<i class="${h ? h.side : ""}">${h ? esc(heroName(g, h.key)) : ""}${via ? `<small>${esc(via === "skill" ? "轉化" : via)}</small>` : ""}</i>`}</div>`;
  }
  function tbText(g, t) {
    const nm = (id) => {
      const h = id ? heroById(g, id) : null;
      return h ? `<b class="${h.side}">${esc(heroName(g, h.key))}</b>` : "";
    };
    let head;
    if (t.wugu) head = `${nm(t.target)} 拿牌`;
    else if (!t.by && t.kind === "wuxie") head = t.aoe ? `→ ${nm(t.target)}` : `${nm(t.target)} 的判定`;
    else if (t.kind === "rescue") head = `${nm(t.target)} 瀕死`;
    else if (t.by === t.target) head = `${nm(t.by)} 對自己`;
    else head = `${nm(t.by)}<br>→ ${nm(t.target)}`;
    let now = "";
    if (t.result) {
      if (t.kind === "duel" && t.loser) now = `${nm(t.loser)} 受到 1 點傷害`;
    } else if (t.kind === "rescue") now = `<em class="ng">體力 ${t.hp}，還要 ${1 - t.hp} 個【桃】</em>`;
    else if (t.kind === "huogong") now = t.items.length ? `展示 ${esc(t.items[0].face || "")}，要棄同花色` : ""; else if (t.kind === "wuxie") now = t.items.length ? (t.items.length % 2 ? `<em class="ng">目前：擋下</em>` : `<em class="ok">目前：生效</em>`) : "";
    else if (t.kind === "sha" && t.need > 1) now = `要 ${t.need} 張閃（${t.items.length}/${t.need}）`;
    else if (t.kind === "duel") now = `第 ${t.items.length + 1} 張殺`;
    const w = g.waiting;
    let wait = "";
    if (!t.result && w) {
      const left = (w.to || []).filter((p) => !(w.answered || []).includes(p));
      if (w.kind === "wuxie") wait = left.length > 1 ? "⏳ 等雙方決定" : left[0] === meId() ? "⏳ 等你決定" : "⏳ 等對方決定";
      else if (w.kind === "respond" && w.hero) wait = `⏳ 等 ${nm(w.hero)} 出${w.need === "shan" ? "閃" : "殺"}`;
      else if (w.kind === "rescue") wait = left.length > 1 ? "⏳ 等雙方決定要不要救" : left[0] === meId() ? "⏳ 等你決定" : "⏳ 等對方決定";
      else if (w.hero) wait = `⏳ 等 ${nm(w.hero)}`;
    }
    return `<div class="hd">${head}</div>${now ? `<div class="now">${now}</div>` : ""}${wait ? `<div class="wt">${wait}</div>` : ""}`;
  }
  function tableIn(g) {
    clearTimeout(tb.timer);
    const t = g.phase === "battle" ? g.table : null;
    const now = Date.now();
    // 剛進畫面：已經結束的那一疊不補播
    if (!tb.init) {
      tb.init = true;
      if (t && t.result) {
        tb.id = t.id;
        tb.result = t.result;
        return;
      }
    }
    // 上一疊剛蓋章：至少停 TB_HOLD 才換下一疊／收起
    if (tb.id !== null && tb.result && (!t || t.id !== tb.id) && now - tb.at < TB_HOLD) {
      tb.timer = setTimeout(() => gRef && tableIn(gRef), TB_HOLD - (now - tb.at) + 20);
      return mountTable(g, null, false);
    }
    if (!t || (t.result && t.id === tb.id && tb.result && now - tb.at >= TB_HOLD)) {
      // 沒有牌桌，或已結束很久（剛進畫面不補播）
      if (tb.el) {
        const el = tb.el;
        el.classList.add("out");
        setTimeout(() => el.remove(), 300);
      }
      tb = { init: true, id: t ? t.id : null, n: t ? t.items.length : 0, result: t ? t.result : null, at: 0, el: null, timer: null };
      return;
    }
    const fresh = t.id !== tb.id;
    const added = fresh ? 0 : t.items.length - tb.n;
    if (t.result && (fresh || !tb.result)) {
      tb.at = now;
      tb.timer = setTimeout(() => gRef && tableIn(gRef), TB_HOLD + 20);
    }
    tb.id = t.id;
    tb.n = t.items.length;
    tb.result = t.result;
    mountTable(g, t, fresh, added);
  }
  function mountTable(g, t, fresh, added) {
    // 五穀彈窗開著：壓在大牌上；其他：浮在右上最近動作那格
    const wbig = t && t.wugu ? document.querySelector(".sx-wugu .big") : null;
    const logs = document.querySelector(".sx-ph .sx-info2 .logs");
    let el = tb.el && tb.el.isConnected ? tb.el : null;
    if (!t) {
      if (el) return; // 保持上一疊（蓋章中）
      return;
    }
    if (!el || fresh || (wbig ? el.parentNode !== wbig : el.parentNode !== document.body)) {
      if (el && fresh) {
        const old = el;
        old.classList.add("out");
        setTimeout(() => old.remove(), 300);
      } else if (el) el.remove();
      el = document.createElement("div");
      el.className = "sx sx-tbl" + (wbig ? " inbig" : "") + (fresh ? " fresh" : "");
      (wbig || document.body).appendChild(el);
      tb.el = el;
    }
    if (!wbig) {
      if (!logs) return el.remove();
      const r = logs.getBoundingClientRect();
      const top = Math.max(4, r.top - 4);
      Object.assign(el.style, { left: r.left - 4 + "px", top: top + "px", width: Math.max(200, r.width + 8) + "px", height: Math.max(118, r.bottom - top + 4) + "px" });
    }
    const st = t.result ? TB_STAMP[t.result] : null;
    const loser = t.loser ? heroById(g, t.loser) : null;
    const stTxt = st ? (t.result === "lose" ? `${loser ? esc(heroName(g, loser.key)) + " " : ""}輸` : st[0]) : "";
    const cards = (wbig ? "" : tbCard(g, t.base, t.by, null, 0, true, t.face, t.kind === "rescue")) + t.items.map((x, i) => tbCard(g, x.key, x.by, x.via, i, false, x.face)).join("");
    el.innerHTML = `<div class="stk">${cards}${st ? `<div class="stamp ${st[1]}">${stTxt}</div>` : ""}</div>${wbig ? "" : `<div class="tx">${tbText(g, t)}</div>`}`;
    const ons = el.querySelectorAll(".tc.on");
    if (added > 0) for (let i = ons.length - added; i < ons.length; i++) ons[i] && ons[i].classList.add("drop");
    if (fresh) el.querySelector(".tc.base") && el.querySelector(".tc.base").classList.add("fly");
    el.classList.remove("fresh");
  }

  // 亮牌（火攻的展示，12-15 使用者）：手機右上角蓋一張大牌，3.5 秒後收掉；剛進畫面時不補播舊的
  let lastShowI = null;
  function showIn(g) {
    const logs = g.log || [];
    const maxI = logs.length ? logs[logs.length - 1].i : 0;
    if (lastShowI === null || g.phase !== "battle") {
      lastShowI = maxI;
      return;
    }
    const fresh = logs.filter((l) => l.i > lastShowI && l.type === "show");
    lastShowI = Math.max(lastShowI, maxI);
    const l = fresh[fresh.length - 1];
    if (!l) return;
    if (g.table && g.table.kind === "huogong" && !g.table.result) return; // 火攻改在牌桌上亮（12-20）
    const m = (l.text || "").match(/【([^】]+)】\s*([♠♥♣♦])\s*(\S+)\s*$/);
    if (!m) return;
    const d = Object.values((g.defs && g.defs.cards) || {}).find((x) => x.name === m[1]) || { name: m[1] };
    const h = l.hero ? heroById(g, l.hero) : null;
    document.querySelectorAll(".sx-showcard").forEach((x) => x.remove());
    const el = document.createElement("div");
    el.className = "sx sx-showcard";
    el.innerHTML = `<div class="hd">${h ? `<span class="sx-nm ${h.side}">${esc(heroName(g, h.key))}</span>` : ""} 亮出</div>
      <div class="cd ${m[2] === "♥" || m[2] === "♦" ? "red" : ""}"><b>${esc(m[1])}</b><i>${m[2]}${esc(m[3])}</i>${d.img ? `<div class="pic" style="background-image:url('${esc(d.img)}')"></div>` : ""}</div>`;
    el.addEventListener("click", () => el.remove());
    document.body.appendChild(el);
    setTimeout(() => el.classList.add("out"), 3500);
    setTimeout(() => el.remove(), 3900);
  }

  // 手機發牌（12-14）：畫面上方出現牌堆，牌背一張張飛到手牌的位置，到了再翻成正面
  function dealIn(root, fresh) {
    const box = root.getBoundingClientRect();
    const deck = document.createElement("div");
    deck.className = "sx-phdeck";
    const dx0 = box.left + box.width / 2;
    const dy0 = box.top + 70;
    Object.assign(deck.style, { left: dx0 + "px", top: dy0 + "px" });
    root.appendChild(deck);
    fresh.forEach((el, i) => {
      const r = el.getBoundingClientRect();
      el.classList.add("sx-wait");
      const back = document.createElement("div");
      back.className = "sx-phback";
      Object.assign(back.style, { left: dx0 - r.width / 2 + "px", top: dy0 - r.height / 2 + "px", width: r.width + "px", height: r.height + "px" });
      root.appendChild(back);
      const tx = r.left - (dx0 - r.width / 2);
      const ty = r.top - (dy0 - r.height / 2);
      const an = back.animate(
        [
          { transform: "scale(.55) rotate(0deg)", opacity: 1 },
          { transform: `translate(${tx}px, ${ty}px) scale(1) rotate(${tx > 0 ? 6 : -6}deg)`, opacity: 1, offset: 0.85 },
          { transform: `translate(${tx}px, ${ty}px) scale(1) rotateY(90deg)`, opacity: 1 },
        ],
        { duration: 520, delay: i * 140, easing: "cubic-bezier(.25,.6,.35,1)", fill: "both" }
      );
      an.onfinish = () => {
        back.remove();
        el.classList.remove("sx-wait");
        el.classList.add("sx-flipin");
        el.addEventListener("animationend", () => el.classList.remove("sx-flipin"), { once: true });
        if (i === fresh.length - 1) {
          deck.classList.add("out");
          setTimeout(() => deck.remove(), 300);
        }
      };
    });
  }

  // 卡片飛入（12-14，照設計檔 1.html heroEnter）：剛進「設定主副將」五將一張張掉進來；手牌只有新拿到的牌從右邊飛進來
  let inPhase = null;
  let draftSeen = null;
  let draftOrder = [];
  let seenCards = null;
  function cardsIn(g) {
    const root = document.querySelector(".sx-ph");
    if (!root) return;
    // 輪選中：新選到的武將一位位掉進空格（每位隔 0.65 秒，照 1.html）
    if (g.phase === "draft") {
      const els = [...root.querySelectorAll(".mine .sx-hero[data-hero]")];
      const fresh = draftSeen ? els.filter((el) => !draftSeen.has(el.dataset.hero)) : [];
      fresh.forEach((el, i) => {
        el.style.animationDelay = i * 0.65 + "s";
        el.classList.add("sx-enter");
        el.addEventListener("animationend", () => el.classList.remove("sx-enter"), { once: true });
      });
      draftSeen = new Set(els.map((el) => el.dataset.hero));
    } else {
      draftSeen = null;
      draftOrder = [];
    }
    if (g.phase === "assign" && inPhase !== "assign") {
      root.querySelectorAll(".sx-assign .sx-hero").forEach((el, i) => {
        el.style.setProperty("--i", i);
        el.classList.add("sx-enter");
        el.addEventListener("animationend", () => el.classList.remove("sx-enter"), { once: true });
      });
    }
    inPhase = g.phase;
    if (g.phase !== "battle") {
      seenCards = null;
      return;
    }
    const els = [...root.querySelectorAll("#sxHand .sx-card[data-card]")];
    const fresh = seenCards ? els.filter((el) => !seenCards.has(el.dataset.card)) : els;
    if (fresh.length) dealIn(root, fresh);
    seenCards = seenCards || new Set();
    els.forEach((el) => seenCards.add(el.dataset.card));
    root.querySelectorAll(".sx-peek .sx-card[data-card]").forEach((el) => seenCards.add(el.dataset.card)); // 另一位的牌也算看過：換武將時不再重發
  }

  // 出掉的牌飛出去再消失（12-16 使用者：手機上的牌出去不要直接不見）：記住上一次手牌的位置，
  // 這次不見的牌從原位複製一張往上飛（往 iPad／桌面的方向）
  let lastHand = null; // { view, cards: [{ id, html, rect }] }
  function cardsOut(g) {
    const root = document.querySelector(".sx-ph");
    const els = root && g.phase === "battle" ? [...root.querySelectorAll("#sxHand .sx-card[data-card]")] : [];
    const prev = lastHand;
    lastHand = els.length || (root && root.querySelector("#sxHand")) ? { view, cards: els.map((el) => ({ id: el.dataset.card, html: el.outerHTML, rect: el.getBoundingClientRect() })) } : null;
    if (!prev || !lastHand || prev.view !== view) return;
    const now = new Set(lastHand.cards.map((c) => c.id));
    const gone = prev.cards.filter((c) => !now.has(c.id));
    if (!gone.length || gone.length > 4) return; // 一次少很多張（換將、重整）就不演
    gone.forEach((c, i) => {
      const w = document.createElement("div");
      w.innerHTML = c.html;
      const el = w.firstElementChild;
      if (!el) return;
      el.classList.remove("sel", "off", "sx-enter");
      el.classList.add("sx-flyout");
      el.style.animationDelay = i * 0.08 + "s";
      el.style.margin = "0";
      // 外框放在原位置、照手牌縮放比例縮；裡面那張牌做飛出動畫
      const box = document.createElement("div");
      Object.assign(box.style, { position: "fixed", left: c.rect.left + "px", top: c.rect.top + "px", zIndex: 60, pointerEvents: "none", transformOrigin: "top left" });
      box.appendChild(el);
      document.body.appendChild(box);
      const sc = c.rect.width / (el.offsetWidth || c.rect.width);
      box.style.transform = `scale(${sc})`;
      const done = () => box.remove();
      el.addEventListener("animationend", done, { once: true });
      setTimeout(done, 1500);
    });
  }

  // ================= 點擊 =================
  let lpFired = 0;
  function onClick(e, ctx) {
    ctxRef = ctx;
    const g = gRef;
    if (!g || !e.target.closest(".sx-ph")) return false;
    if (Date.now() - lpFired < 500) return true; // 剛剛長按跳出說明：這次點擊不算
    const el = (s) => e.target.closest(s);
    let x;
    // 五穀豐登彈窗：點牌直接拿
    if ((x = el("[data-wg]")) && g.ask && g.ask.data.wugu) {
      send({ cards: [x.dataset.wg] });
      return true;
    }
    // 大彈窗：點「殺／閃」格換下一張（最後一張之後是不出）；點「無懈」格選／取消
    if ((x = el("[data-aoer]")) && sel && sel.aoe && g.ask) {
      const hid = x.dataset.aoer;
      const ws = aoeRespList(g.ask.data, hid);
      const cur = sel.aoe.resp[hid];
      const i = cur ? ws.findIndex((w) => w.cardId === cur.cardId && w.way === cur.way) : -1;
      const nx = ws[i + 1];
      sel.aoe.resp[hid] = nx ? { way: nx.way, cardId: nx.cardId } : null;
      bump();
      return true;
    }
    if ((x = el("[data-aoew]")) && sel && sel.aoe && g.ask) {
      const hid = x.dataset.aoew;
      const ws = aoeWxList(g.ask.data, hid);
      const cur = sel.aoe.wx[hid];
      sel.aoe.wx[hid] = ws[cur ? ws.indexOf(cur) + 1 : 0] || null;
      bump();
      return true;
    }
    if ((x = el("[data-gh]")) && sel && g.ask) {
      sel.gh = sel.gh === x.dataset.gh ? null : x.dataset.gh;
      sel.zhangba = false;
      sel.cards = [];
      bump();
      return true;
    }
    if ((x = el("[data-ghc]")) && g.ask) {
      send({ cardId: x.dataset.ghc, guhuo: "wuxie" });
      return true;
    }
    // 巧變（12-16 使用者）：直接點上方某人的裝備格／判定區小卡選牌
    if ((x = el("[data-pick]"))) return pickCard(g, x.dataset.pick);
    if ((x = el("[data-view]"))) {
      view = x.dataset.view;
      peekFloat = false;
      bump();
      return true;
    }
    if (el("[data-peekclose]")) {
      peekFloat = false;
      bump();
      return true;
    }
    if ((x = el("[data-peek]"))) {
      if (!peekFloat) {
        peekFloat = true;
        bump();
      }
      return true;
    }
    if ((x = el("[data-assign]"))) {
      const k = x.dataset.assign;
      if (assignPick.main === k) assignPick.main = null;
      else if (assignPick.sub === k) assignPick.sub = null;
      else if (!assignPick.main) assignPick.main = k;
      else if (!assignPick.sub) assignPick.sub = k;
      else assignPick.sub = k;
      bump();
      return true;
    }
    if ((x = el("[data-hero]"))) {
      popHero(g, x.dataset.hero);
      return true;
    }
    if ((x = el("[data-sx]"))) return action(g, x.dataset.sx);
    if ((x = el("[data-choice]"))) {
      send({ v: x.dataset.choice });
      return true;
    }
    if ((x = el("[data-target]"))) return toggleTarget(g, x.dataset.target);
    if ((x = el("[data-skill]"))) return pickSkill(g, x.dataset.skill);
    if ((x = el("[data-card]"))) return pickCard(g, x.dataset.card);
    return false;
  }

  function maxTargets(g) {
    const d = g.ask && g.ask.data;
    if (!d) return 0;
    if (d.type === "play") return sel.opt ? sel.opt.maxT : 0;
    if (d.type === "pickTargets") return d.max;
    if (d.type === "cardAndTarget") return 1;
    return 0;
  }
  function toggleTarget(g, id) {
    const max = maxTargets(g);
    if (!max) return true;
    const i = sel.targets.indexOf(id);
    if (i >= 0) sel.targets.splice(i, 1);
    else {
      if (max === 1) sel.targets = [];
      if (sel.targets.length < max) sel.targets.push(id);
    }
    bump();
    return true;
  }
  function pickSkill(g, s) {
    const d = g.ask && g.ask.data;
    if (!d || d.type !== "play") {
      showSkill(g, s);
      return true;
    }
    const o = d.options.find((x) => x.type === "skill" && x.skill === s);
    if (!o) {
      showSkill(g, s);
      return true;
    }
    sel.opt = sel.opt === o || (sel.opt && sel.opt.skill === s) ? null : o;
    sel.cards = [];
    sel.targets = sel.opt && sel.opt.targets.length === 1 && sel.opt.minT === 1 ? [...sel.opt.targets] : [];
    // 要選的牌在隊友手上（激將）→ 切過去看
    if (sel.opt && sel.opt.cards && sel.opt.cards.length) {
      const holder = (g.hands || []).find((h) => h.cards.some((c) => c.id === sel.opt.cards[0]));
      if (holder) view = holder.hero;
    }
    bump();
    return true;
  }
  function showSkill(g, s) {
    const x = g.defs.skills[s];
    if (x) openPop(`<h3>${esc(x.name)}${(x.tags || []).map((t) => `<span class="tg">${esc(t)}</span>`).join("")}</h3><div class="skl">${esc(x.desc)}${gainsHtml(g, x)}</div>`);
  }
  function pickCard(g, id) {
    const d = g.ask && g.ask.data;
    if (!d) return true;
    const t = d.type;
    if (t === "guanxing") {
      const i = sel.top.indexOf(id);
      if (i >= 0) sel.top.splice(i, 1);
      else sel.top.push(id);
      bump();
      return true;
    }
    const c = allMyCards(g).find((x) => x.id === id) || myEquipCards(g).find((x) => x.id === id) || myTianCards(g).find((x) => x.id === id) || (g.cards && g.cards[id]);
    if (!c) return true;
    const st = askShowsOthers(g) ? { ok: d.cards.includes(id) } : cardState(g, c);
    if (!st.ok) {
      PG.toast("這張牌現在不能用（長按可以看說明）");
      return true;
    }
    if (t === "play") {
      if (sel.opt && sel.opt.type === "skill") {
        toggleCard(id, sel.opt.maxC);
      } else {
        const o = d.options.find((x) => x.type === "card" && x.cardId === id);
        if (sel.opt === o || (sel.opt && sel.opt.cardId === id)) sel.opt = null;
        else {
          sel.opt = o;
          sel.fire = false;
          sel.targets = o.targets.length === 1 && o.minT >= 1 ? [...o.targets] : [];
        }
      }
    } else if (t === "respond") {
      if (sel.zhangba) toggleCard(id, 2);
      else if (d.left > 1 && !sel.gh) toggleCard(id, d.left); // 無雙：一次選兩張
      else sel.cards = sel.cards[0] === id ? [] : [id];
    } else if (t === "wuxie" || t === "rescue" || t === "cardAndTarget") sel.cards = sel.cards[0] === id ? [] : [id];
    else if (t === "pickCards") toggleCard(id, d.max);
    bump();
    return true;
  }
  function toggleCard(id, max) {
    const i = sel.cards.indexOf(id);
    if (i >= 0) sel.cards.splice(i, 1);
    else {
      if (max === 1) sel.cards = [];
      if (sel.cards.length < max) sel.cards.push(id);
    }
  }

  function action(g, k) {
    const ask = g.ask;
    if (k === "assign") {
      if (assignPick.main && assignPick.sub) send({ main: assignPick.main, sub: assignPick.sub });
      return true;
    }
    if (k === "ready") {
      send({});
      return true;
    }
    if (k === "again" || k === "lobby") {
      ctxRef.send(k, {});
      return true;
    }
    if (!ask) return true;
    const d = ask.data;
    const t = d.type;
    if (k === "cancel") sel.opt = null;
    else if (k === "fire") sel.fire = !sel.fire;
    else if (k === "zhangba") {
      sel.zhangba = !sel.zhangba;
      sel.gh = null;
      sel.cards = [];
    } else if (k === "end") send({ type: "end" });
    else if (k === "recast" && sel.opt) send({ type: "card", cardId: sel.opt.cardId, recast: true });
    else if (k === "bagua") send({ way: "bagua" });
    else if (k === "pass") send(t === "respond" ? { way: "pass" } : { pass: true });
    else if (k === "yes") send({ yes: true });
    else if (k === "no") send({ yes: false });
    else if (k === "gxreset") sel.top = [];
    else if (k === "wxquick" && d.options && d.options[0]) send({ cardId: d.options[0].cardId });
    else if (k === "wxskipall") send({ pass: true, skipAll: true });
    else if (k === "gxbottom") send({ top: [], bottom: [...d.cards] });
    else if (k === "none") send(t === "pickTargets" ? { targets: [] } : { cards: [] });
    else if (k === "confirm") {
      if (t === "play" && sel.opt) {
        const o = sel.opt;
        // 打到自己人：先擋一次，再按一次才真的出（12-14 使用者常按錯）
        const own = ffTargets(g, o);
        if (own.length && sel.ffOk !== ffKey(o)) {
          sel.ffOk = ffKey(o);
          bump();
          return true;
        }
        sel.ffOk = null;
        if (o.type === "skill") send({ type: "skill", skill: o.skill, cards: sel.cards, targets: sel.targets });
        else send({ type: "card", cardId: o.cardId, targets: sel.targets, fire: sel.fire || undefined });
        sel.opt = null;
      } else if (t === "respond") {
        if (sel.gh) send({ way: "guhuo", cardId: sel.cards[0] });
        else if (sel.zhangba) send({ way: "zhangba", cards: sel.cards });
        else {
          const ws = sel.cards.map((id) => d.ways.find((x) => x.cardId === id)).filter(Boolean).map((w) => ({ way: w.way, cardId: w.cardId }));
          if (ws.length) send(ws.length > 1 ? { ...ws[0], more: ws.slice(1) } : ws[0]);
        }
      } else if (t === "wuxie" || t === "rescue") send(sel.gh ? { cardId: sel.cards[0], guhuo: sel.gh } : { cardId: sel.cards[0] });
      else if (t === "pickCards") send({ cards: sel.cards });
      else if (t === "pickTargets") send({ targets: sel.targets });
      else if (t === "cardAndTarget") send({ card: sel.cards[0], target: sel.targets[0] });
      else if (t === "aoe" && sel.aoe) {
        const resp = {};
        const wx = {};
        for (const [h, w] of Object.entries(sel.aoe.resp)) if (w) resp[h] = w;
        for (const [h, id] of Object.entries(sel.aoe.wx)) if (id) wx[h] = id;
        send({ resp, wx });
      } else if (t === "guanxing") {
        const top = sel.top.length ? [...sel.top] : [...d.cards];
        send({ top, bottom: d.cards.filter((id) => !top.includes(id)) });
      }
    }
    bump();
    return true;
  }

  // 會傷到人的牌（決鬥、火攻、拆、順、樂、兵糧、借刀）選了自己人當目標
  // 殺不在這裡：殺自己人時伺服器會要你再選一張基本牌棄掉（12-14 家規），那一步就是確認
  const HARM = new Set(["juedou", "huogong", "chai", "shun", "lebu", "bingliang", "jiedao", "shuiyan", "caomu"]);
  const ffKey = (o) => o.cardId + ":" + sel.targets.join();
  function ffTargets(g, o) {
    if (o.type !== "card" || !HARM.has(o.key)) return [];
    return sel.targets.map((id) => heroById(g, id)).filter((x) => x && x.owner === meId());
  }

  // ---- 長按說明（武將、牌、技能）----
  let lpTimer = null;
  document.addEventListener("pointerdown", (e) => {
    const x = e.target.closest && e.target.closest(".sx-ph [data-lp]");
    if (!x || !gRef) return;
    clearTimeout(lpTimer);
    lpTimer = setTimeout(() => {
      const [kind, k] = x.dataset.lp.split(":");
      lpFired = Date.now();
      if (kind === "hero") popHero(gRef, k);
      else if (kind === "card") popCard(gRef, k);
      else if (kind === "skill") showSkill(gRef, k);
      else if (kind === "hinfo") popHeroInfo(gRef, k);
    }, 480);
  });
  ["pointerup", "pointercancel", "pointerleave"].forEach((ev) => document.addEventListener(ev, () => clearTimeout(lpTimer)));
  document.addEventListener("scroll", () => clearTimeout(lpTimer), true);
  // 大頭像點一下也看技能
  document.addEventListener("click", (e) => {
    const x = e.target.closest && e.target.closest(".sx-ph .sx-av.big, .sx-ph .sx-oa, .sx-ph .sx-orow");
    if (!x || !gRef || Date.now() - lpFired < 500) return;
    const [kind, k] = (x.dataset.lp || "").split(":");
    if (kind === "hinfo") popHeroInfo(gRef, k);
    else if (k) popHero(gRef, k);
  });

  PG.games["sansha:play"] = { key, view: viewFn, update, onClick };
})();
