// 殺三國：大螢幕（iPad 橫放）畫面。由 screen.js 在遊戲開始時才載入，登記到 PG.games["sansha:screen"]。
// 開局照 殺三國/設計檔/：先攻.html（拖兵符決定先後手）、122221.html（十將輪選，在 iPad 上點）；
// 戰鬥照 battle-mockup.html：左 34% 武將卡＋動作紀錄、右 66% 3D 戰場（Three.js 0.170，平台 vendor；方塊人先照用，S4 再換 Q 版）。
// 12-11 使用者決定只做中文：這個檔案不走 i18n（test/i18n.test.js 放行 sansha-*.js）。
(function () {
  const { esc } = PG;

  // ================= 共用小工具（與 sansha-play.js 相同的一段）=================
  const KD = { wei: "魏", shu: "蜀", wu: "吳", qun: "群" };
  const PHASE_NAME = { start: "回合開始", prepare: "準備階段", judge: "判定階段", draw: "抽牌階段", play: "出牌階段", discard: "棄牌階段", finish: "結束階段" };
  const KIND_NAME = { play: "出牌", respond: "回應", wuxie: "無懈可擊", rescue: "救援", discard: "棄牌", skill: "發動技能", chooseCard: "選牌", guanxing: "觀星", assign: "設定主副將", ready: "按開始", aoe: "選怎麼應對" };
  const sideName = (s) => (s === "red" ? "紅方" : "藍方");
  const heroDef = (g, key) => (g.defs && g.defs.heroes[key]) || { name: key || "?", kingdom: "qun", hp: 0, skills: [] };
  const heroName = (g, key) => heroDef(g, key).name;
  const pic = (g, key) => {
    const d = heroDef(g, key);
    return d.img ? `<img src="${esc(d.img)}" alt="${esc(d.name)}" draggable="false">` : `<span class="ch">${esc(d.name.slice(0, 1))}</span>`;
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
  function popHero(g, key) {
    const d = heroDef(g, key);
    const sk = d.skills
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

  let ctxRef = null;
  let gRef = null;
  let dsel = []; // 輪選：這一步已點的格子
  let dselStep = -1;
  let ver = 0;
  const sideOf = (g, pid) => {
    const s = (g.sides || []).find((x) => x.id === pid);
    return s ? s.side : null;
  };
  const playerOf = (g, side) => (g.sides || []).find((x) => x.side === side) || {};
  const heroById = (g, id) => (g.heroes || []).find((h) => h.id === id);
  const bump = () => {
    ver++;
    if (ctxRef) {
      // screen.js 沒有 rerender：直接重畫自己的主畫面
      const main = document.querySelector(".sx-screen");
      if (main && gRef) {
        main.outerHTML = html(gRef, ctxRef);
        enter(gRef, ctxRef);
        update(gRef, ctxRef);
      }
    }
  };

  // ================= key =================
  function key(g) {
    if (g.phase === "toss") return "toss";
    // 抽完：先在這一幕把翻牌動畫演完才換到輪選（別台抽的也一樣演）
    if (g.toss && !(tossAnim && tossAnim.done) && (tossAnim || (shownPhase === "toss" && document.querySelector(".sx-screen .sx-toss")))) {
      if (!tossAnim) tossAnim = { card: g.toss.card, side: g.toss.side };
      return "toss";
    }
    if (g.phase === "draft") return "draft:" + g.draft.step + ":" + (g.pool || []).map((p) => (p.by ? sideOf(g, p.by)[0] : "-")).join("") + ":" + ver;
    if (g.phase === "assign") return "assign:" + (g.waiting ? g.waiting.answered.join(",") : "");
    if (g.phase === "ready") return "ready:" + (g.waiting ? g.waiting.answered.join(",") : "");
    return "battle"; // 戰鬥＋結束：3D 場景不重建，其餘在 update 裡就地更新
  }

  function html(g, ctx) {
    ctxRef = ctx;
    gRef = g;
    let inner = "";
    if (g.phase === "toss" || (tossAnim && !tossAnim.done && g.toss)) inner = tossHtml(g);
    else if (g.phase === "draft") inner = draftHtml(g);
    else if (g.phase === "assign") inner = assignHtml(g);
    else if (g.phase === "ready") inner = readyHtml(g);
    else inner = battleHtml(g);
    return `<section class="stage sx sx-screen"><div class="sx-scroll">${inner}</div></section>`;
  }

  // ================= 第一幕：先後手抽牌 =================
  function zone(side, sub, extra) {
    return `<div class="sx-zone ${side}" data-zone="${side}"><div class="sx-seal ${side}">${side === "red" ? "紅" : "藍"}</div>
      <div class="who">${esc(sub)}</div>${extra || ""}</div>`;
  }
  function tossHtml(g) {
    const r = playerOf(g, "red");
    const b = playerOf(g, "blue");
    return `<div class="sx-head"><span class="sx-badge">第一幕</span><h1>先後手抽牌決定</h1><div class="grow"></div></div>
      ${zone("red", r.name ? `${r.avatar || ""} ${r.name}` : "紅方", `<div class="sx-muted" style="font-size:.8rem;font-weight:800">拖入此區</div>`)}
      ${zone("blue", b.name ? `${b.avatar || ""} ${b.name}` : "藍方", `<div class="sx-muted" style="font-size:.8rem;font-weight:800">拖入此區</div>`)}
      <div class="sx-toss"><div class="sx-hint">把任一張暗牌拖到左側「紅區」或右側「藍區」（也可以先點牌、再點區域），翻開決定先後手</div>
        <div class="sx-tokens">${[0, 1]
          .map((i) => `<div class="sx-token" data-token="${i}"><div class="seal">令</div><b>未知兵符</b><small>拖曳至紅／藍區</small></div>`)
          .join("")}</div>
        <div class="sx-muted" style="font-weight:700">抽到「選將」：先選人、戰鬥後攻　｜　抽到「先攻」：後選人、戰鬥先攻</div></div>
      <div class="sx-foot"><div class="sx-turnbar">等待玩家抽牌決定先後手順序……</div></div>`;
  }
  let tossPick = null;
  // 12-15 使用者的 先後手.html 動畫：放進區域 → 兩張兵符飛到紅藍兩區旁 → 原地翻面 → 停一下 → 滑回中間（左紅右藍）＋名牌 → 進輪選
  let tossAnim = null; // { card, side, ready(到旁邊的時間), revealing, done }
  function sendToss(card, side) {
    const g = gRef;
    if (!g || !g.waiting || g.waiting.kind !== "toss" || tossAnim) return;
    ctxRef.cmd("game", { type: "answer", data: { askId: g.waiting.askId, card, side } });
    sfx("sx_toss");
    tossAnim = { card, side };
    tossFly(card, side);
    // 伺服器沒收到（斷線等）：5 秒後放回原位可以再抽
    setTimeout(() => {
      if (tossAnim && !tossAnim.revealing && gRef && gRef.phase === "toss") {
        tossAnim = null;
        bump();
      }
    }, 5000);
  }
  const tossEase = "cubic-bezier(0.22, 1, 0.36, 1)";
  const sleep = (sec) => new Promise((r) => setTimeout(r, sec * 1000)); // 不靠 3D 迴圈（這一幕沒有 3D）
  function tossParts(card, side) {
    const root = document.querySelector(".sx-screen");
    const toks = root ? [...root.querySelectorAll(".sx-toss [data-token]")] : [];
    if (toks.length < 2) return null;
    const other = side === "red" ? "blue" : "red";
    const el = { [side]: toks[card], [other]: toks[1 - card] };
    // 每張牌不加位移時的中心（slot）
    const base = toks.map((t) => {
      const keep = t.style.transform;
      const tr = t.style.transition;
      t.style.transition = "none";
      t.style.transform = "none";
      const r = t.getBoundingClientRect();
      t.style.transform = keep;
      void t.offsetWidth;
      t.style.transition = tr;
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    });
    const zr = root.querySelector(".sx-zone.red").getBoundingClientRect();
    const zb = root.querySelector(".sx-zone.blue").getBoundingClientRect();
    return {
      root,
      toks,
      el,
      base,
      own: { red: toks.indexOf(el.red), blue: toks.indexOf(el.blue) },
      sidePos: { red: { x: zr.right + 16, y: zr.top + zr.height / 2 }, blue: { x: zb.left - 16, y: zb.top + zb.height / 2 } },
    };
  }
  function tossSet(P, side, pos, sx, sy, ms) {
    const el = P.el[side];
    const b = P.base[P.own[side]];
    el.style.transition = ms > 0 ? `transform ${ms}ms ${tossEase}` : "none";
    el.style.transform = `translate(${pos.x - b.x}px, ${pos.y - b.y}px) scaleX(${sx}) scaleY(${sy})`;
  }
  function tossFly(card, side) {
    const P = tossParts(card, side);
    if (!P) return;
    P.toks.forEach((t) => {
      t.classList.remove("drag", "pick");
      t.style.zIndex = "30";
    });
    const bar = P.root.querySelector(".sx-foot .sx-turnbar");
    if (bar) bar.textContent = "兵符分發中……";
    requestAnimationFrame(() => {
      tossSet(P, "red", P.sidePos.red, 0.86, 0.86, 360);
      tossSet(P, "blue", P.sidePos.blue, 0.86, 0.86, 360);
    });
    tossAnim.ready = Date.now() + 380;
  }
  async function tossReveal2(g) {
    const t = g.toss;
    if (!tossAnim.ready) tossFly(t.card, t.side); // 別台（遠端觀看、電腦／時間到代抽）：從原位開始
    const P = tossParts(t.card, t.side);
    if (!P) return tossDone(g);
    await sleep(Math.max(0, tossAnim.ready - Date.now()) / 1000);
    const got = (side) => {
      const c = side === t.side ? t.card : 1 - t.card;
      return c === t.pickCard ? "選將" : "先攻";
    };
    // 原地翻面：先壓扁
    ["red", "blue"].forEach((s) => tossSet(P, s, P.sidePos[s], 0.06, 0.9, 150));
    await sleep(0.16);
    ["red", "blue"].forEach((s) => {
      const k = got(s);
      const el = P.el[s];
      el.className = `sx-token face own-${s} ${k === "先攻" ? "first" : ""}`;
      el.innerHTML = `<span class="own">${sideName(s)}歸屬</span><div class="seal">${k === "選將" ? "選" : "攻"}</div><b>${k}</b><small>${k === "選將" ? "先選人・戰鬥後攻" : "後選人・戰鬥先攻"}</small>`;
      tossSet(P, s, P.sidePos[s], 0.86, 0.86, 180);
      const st = P.root.querySelector(`.sx-zone.${s} .sx-muted`);
      if (st) st.textContent = `抽得：${k}`;
    });
    sfx("sx_toss");
    await sleep(0.68);
    // 滑回中間：左紅右藍
    tossSet(P, "red", P.base[0], 1, 1, 440);
    tossSet(P, "blue", P.base[1], 1, 1, 440);
    await sleep(0.46);
    P.root.querySelectorAll(".sx-toss > .sx-muted").forEach((el) => (el.style.visibility = "hidden")); // 名牌會蓋到這行說明
    ["red", "blue"].forEach((s) => P.el[s].insertAdjacentHTML("beforeend", `<span class="sx-badge ${s} tb">${sideName(s)}・${got(s)}</span>`));
    const bar = P.root.querySelector(".sx-foot .sx-turnbar");
    if (bar) bar.innerHTML = `結果出爐：${sideName("red")}「${got("red")}」，${sideName("blue")}「${got("blue")}」──${sideName(sideOf(g, g.picker))}先選將，${sideName(sideOf(g, g.first))}先攻`;
    await sleep(1.6);
    tossDone(g);
  }
  function tossDone(g) {
    if (ctxRef && g.toss) ctxRef.firstTime("sx-toss-" + g.toss.pickCard + g.toss.side + g.toss.card); // 舊的「兵符翻開」蓋版不用再出
    const sc = document.querySelector(".sx-screen .sx-scroll");
    ghost = sc ? sc.cloneNode(true) : null;
    tossAnim.done = true;
    bump();
  }
  function bindToss(root) {
    root.querySelectorAll("[data-token]").forEach((tok) => {
      let start = null;
      tok.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        if (tossAnim) return;
        tok.setPointerCapture(e.pointerId);
        start = { x: e.clientX, y: e.clientY, moved: false };
        tok.classList.add("drag");
      });
      tok.addEventListener("pointermove", (e) => {
        if (!start) return;
        const dx = e.clientX - start.x;
        const dy = e.clientY - start.y;
        if (Math.abs(dx) + Math.abs(dy) > 8) start.moved = true;
        tok.style.transform = `translate(${dx}px, ${dy}px) scale(1.04) rotate(${Math.max(-8, Math.min(8, dx * 0.03))}deg)`;
        const z = zoneAt(root, e.clientX, e.clientY, tok);
        root.querySelectorAll("[data-zone]").forEach((el) => el.classList.toggle("hot", el === z));
      });
      const end = (e) => {
        if (!start) return;
        const moved = start.moved;
        start = null;
        tok.classList.remove("drag");
        const z = zoneAt(root, e.clientX, e.clientY, tok);
        root.querySelectorAll("[data-zone]").forEach((el) => el.classList.remove("hot"));
        if (z && moved) {
          sendToss(Number(tok.dataset.token), z.dataset.zone);
          return;
        }
        // 沒放進區域：滑回原位
        tok.style.transition = `transform 240ms ${tossEase}`;
        tok.style.transform = "";
        setTimeout(() => (tok.style.transition = ""), 260);
        if (!moved) {
          // 點選模式：先點牌、再點區域
          tossPick = Number(tok.dataset.token);
          root.querySelectorAll("[data-token]").forEach((t) => t.classList.toggle("pick", t === tok));
        }
      };
      tok.addEventListener("pointerup", end);
      tok.addEventListener("pointercancel", end);
    });
    root.querySelectorAll("[data-zone]").forEach((z) =>
      z.addEventListener("click", () => {
        if (tossPick !== null) sendToss(tossPick, z.dataset.zone);
      })
    );
  }
  // 手指或牌的中心靠近區域就算（左右多 28px、上下多 20px，照 先後手.html）
  function zoneAt(root, x, y, tok) {
    const pts = [{ x, y }];
    if (tok) {
      const r = tok.getBoundingClientRect();
      pts.push({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
    }
    return [...root.querySelectorAll("[data-zone]")].find((z) => {
      const r = z.getBoundingClientRect();
      return pts.some((p) => p.x >= r.left - 28 && p.x <= r.right + 28 && p.y >= r.top - 20 && p.y <= r.bottom + 20);
    });
  }

  // 抽完牌：翻開兩張兵符（進輪選後蓋一層 3.5 秒）
  function tossReveal(g) {
    const t = g.toss;
    if (!t) return "";
    const other = t.side === "red" ? "blue" : "red";
    const got = (card) => (card === t.pickCard ? "選將" : "先攻");
    const cardAt = { [t.side]: t.card, [other]: 1 - t.card };
    const box = (side) => {
      const k = got(cardAt[side]);
      return `<div style="display:flex;flex-direction:column;align-items:center;gap:10px"><div class="sx-token face flip ${k === "先攻" ? "first" : ""}"><div class="seal">${k === "選將" ? "選" : "攻"}</div><b>${k}</b>
        <small>${k === "選將" ? "先選人・戰鬥後攻" : "後選人・戰鬥先攻"}</small></div><span class="sx-badge ${side}">${sideName(side)}</span></div>`;
    };
    return `<div class="sx-reveal" style="position:absolute;inset:0;z-index:20;display:grid;place-items:center;background:rgba(243,233,210,.92)">
      <div style="display:flex;flex-direction:column;align-items:center;gap:18px"><h1 class="serif" style="margin:0">兵符翻開</h1>
      <div class="sx-tokens">${box("red")}${box("blue")}</div>
      <div class="sx-hint">${sideName(sideOf(g, g.picker))}先選將，${sideName(sideOf(g, g.first))}先攻</div></div></div>`;
  }

  // ================= 第二幕：十將輪選 =================
  function draftHtml(g) {
    const step = g.draft.step;
    const cur = g.draft.seq[step];
    if (dselStep !== step) {
      dsel = [];
      dselStep = step;
    }
    const curSide = cur ? sideOf(g, cur.pid) : null;
    const seq = g.draft.seq
      .map((s, i) => `<span class="${i < step ? "done" : ""} ${i === step ? "now " + sideOf(g, s.pid) : ""}">${sideOf(g, s.pid) === "red" ? "紅" : "藍"}${s.n}</span>`)
      .join("");
    const cards = (g.pool || [])
      .map((p) => {
        const by = p.by ? sideOf(g, p.by) : null;
        const on = dsel.includes(p.slot);
        // 已選走：灰色空位＋名字（暗將寫？）＋陣營小牌（照 十將輪選.html）
        if (by) {
          return `<div class="sx-hero gone" data-slot="${p.slot}"><b class="${p.dark ? "q" : ""}">${p.dark ? "？" : esc(heroDef(g, p.key).name)}</b>${p.dark ? "<small>未知武將</small>" : ""}<span class="sx-badge ${by}">${sideName(by)}</span></div>`;
        }
        if (p.dark) {
          return `<div class="sx-hero dark ${on ? "sel" : ""}" data-slot="${p.slot}"><div class="seal">暗</div><div class="nm">未知武將</div></div>`;
        }
        const d = heroDef(g, p.key);
        return `<div class="sx-hero ${by ? "taken by-" + by : ""} ${on ? "sel" : ""}" data-slot="${p.slot}" data-lp="${esc(p.key)}"><div class="hd">${kd(g, p.key)}<span>${d.hp}血</span></div>
          <div class="pic">${pic(g, p.key)}</div><div class="nm">${esc(d.name)}</div><div class="sk">${d.skills.map((s) => esc(skillName(g, s))).join("・")}</div></div>`;
      })
      .join("");
    const picks = (side) =>
      (g.pool || [])
        .filter((p) => p.by && sideOf(g, p.by) === side)
        .map((p) => (p.dark ? `<span class="dk">暗將</span>` : `<span>${esc(heroName(g, p.key))}</span>`))
        .join("") || `<span class="sx-muted" style="background:none;border:0">尚無武將</span>`;
    const pr = playerOf(g, "red");
    const pb = playerOf(g, "blue");
    const turn = cur
      ? `<div class="sx-turnbar ${curSide}">目前輪次：${sideName(curSide)}（${esc(playerOf(g, curSide).name || "")}）請選擇 ${cur.n} 張武將牌，已選 ${dsel.length}/${cur.n}</div>`
      : `<div class="sx-turnbar">選將完成</div>`;
    return `<div class="sx-head"><span class="sx-badge">第二幕</span><div><h1>十將輪選（六明四暗）</h1><div class="sub">長按武將牌看技能・點選後按「確定選將」・暗將只有選到的人在手機上看得到</div></div>
        <div class="grow"></div><div class="sx-seq">${seq}</div></div>
      ${zone("red", `${pr.avatar || ""} ${pr.name || "紅方"}`, `<div class="picks">${picks("red")}</div>`).replace("sx-zone red", "sx-zone red solid")}
      ${zone("blue", `${pb.avatar || ""} ${pb.name || "藍方"}`, `<div class="picks">${picks("blue")}</div>`).replace("sx-zone blue", "sx-zone blue solid")}
      <div class="sx-draft"><div class="sx-pool">${cards}</div></div>
      <div class="sx-foot mid">${turn}<button class="sx-btn main" data-sxs="draft" type="button" ${cur && dsel.length === cur.n ? "" : "disabled"}>確定選將</button></div>
      ${ctxRef && g.toss && ctxRef.firstTime("sx-toss-" + g.toss.pickCard + g.toss.side + g.toss.card) && step === 0 ? tossReveal(g) : ""}`;
  }

  // ================= 主副將（手機設定中）=================
  function assignHtml(g) {
    const ans = g.waiting ? g.waiting.answered : [];
    const side = (s) => {
      const p = playerOf(g, s);
      const mine = (g.pool || []).filter((x) => x.by === p.id);
      const cards = mine
        .map((x) =>
          x.dark
            ? `<div class="sx-hero dark"><div class="seal">暗</div><div class="nm">暗將</div></div>`
            : `<div class="sx-hero" data-lp="${esc(x.key)}"><div class="hd">${kd(g, x.key)}<span>${heroDef(g, x.key).hp}血</span></div><div class="pic">${pic(g, x.key)}</div><div class="nm">${esc(heroName(g, x.key))}</div></div>`
        )
        .join("");
      const done = ans.includes(p.id);
      return `<div class="sx-side"><span class="sx-badge ${s}">${sideName(s)}・${esc(p.name || "")}</span><div class="row">${cards}</div>
        <div class="st ${done ? "ok" : ""}">${done ? "✅ 已確定出戰" : "📱 手機上設定主將、副將中…"}</div></div>`;
    };
    return `<div class="sx-head"><span class="sx-badge">第三幕</span><div><h1>設定主將・副將</h1><div class="sub">雙方在手機上從 5 將中指定主將（後排）、副將（前排），都確定後一起公開；其餘 3 將作廢</div></div></div>
      <div class="sx-wait2">${side("red")}${side("blue")}</div>`;
  }

  // ================= 開戰展示 =================
  function readyHtml(g) {
    const ans = g.waiting ? g.waiting.answered : [];
    const order = ["blue:main", "blue:sub", "red:sub", "red:main"];
    const cols = order
      .map((k) => {
        const [s, role] = k.split(":");
        const h = (g.heroes || []).find((x) => x.side === s && x.role === role);
        if (!h) return "";
        const d = heroDef(g, h.key);
        const sk = h.skills
          .map((x) => {
            const t = g.defs.skills[x] || { name: x, desc: "" };
            return `<div><b>${esc(t.name)}</b>${esc(t.desc)}${gainsHtml(g, t)}</div>`;
          })
          .join("");
        return `<div class="col ${s}"><div class="pic">${pic(g, h.key)}</div><h2>${kd(g, h.key)}${esc(d.name)}</h2>
          <div class="role">${sideName(s)}・${role === "main" ? "主將（後排）" : "副將（前排）"}・體力 ${h.maxHp}${role === "main" ? "（主將 +1）" : ""}</div><div class="skl">${sk}</div></div>`;
      })
      .join("");
    const st = (s) => {
      const p = playerOf(g, s);
      return `<span class="sx-turnbar ${s}">${sideName(s)}：${ans.includes(p.id) ? "✅ 已按開始" : "看技能中…"}</span>`;
    };
    return `<div class="sx-head"><span class="sx-badge">開戰</span><h1>四將上場</h1><div class="sub">雙方在手機上按「開始」才開打</div></div>
      <div class="sx-show">${cols}</div><div class="sx-foot">${st("blue")}${st("red")}</div>`;
  }

  // ================= 戰鬥 =================
  function battleHtml(g) {
    // 12-15 試玩後新版面：左邊一欄四張武將卡（藍主、藍副 VS 紅副、紅主），右邊大戰場，最近動作 10 行疊在戰場右下
    return `<div class="sx-battle v2 v3"><section class="sx-top" id="sxLeft"></section>
      <section class="sx-field" id="sxField"><div class="sx-turn" id="sxTurn"><b>開戰</b><small></small></div><div class="sx-fieldmsg" id="sxLoad">載入 3D 戰場中…</div><div class="sx-ov" id="sxOv"></div>
        <div class="sx-logov" id="sxLogRow"></div><div class="sx-waitbox" id="sxWait"></div></section><div id="sxWugu"></div>
      <div id="sxFinal"></div></div>`;
  }

  function hearts(h) {
    return `<div class="sx-hearts">${Array.from({ length: h.maxHp }, (_, i) => `<i class="${i < h.hp ? "" : "off"}">♥</i>`).join("")}</div>`;
  }
  function tags(g, h) {
    const out = [];
    const w = h.equip.weapon;
    out.push(`<span>${w ? esc(cardDef(g, w.key).name) : "空手"}・距${h.range}</span>`);
    out.push(`<span>手牌 ${h.handCount}</span>`);
    if (h.equip.offHorse) out.push(`<span class="atk">進攻馬</span>`);
    if (h.equip.defHorse) out.push(`<span class="def">防禦馬</span>`);
    if (h.equip.armor) out.push(`<span class="def">${esc(cardDef(g, h.equip.armor.key).name)}</span>`);
    if (h.chained) out.push(`<span class="st">橫置</span>`);
    if (h.flipped) out.push(`<span class="st">蓋牌</span>`);
    h.judge.forEach((c) => out.push(`<span class="st">${esc(cardDef(g, c.key).name)}</span>`));
    if (h.onCard.length) out.push(`<span class="st">武將牌上 ${h.onCard.length}</span>`);
    if (h.tian && h.tian.length) out.push(`<span class="st">田 ${h.tian.length}</span>`);
    return `<div class="sx-tags">${out.join("")}</div>`;
  }
  function teamHtml(g, side) {
    const back = (g.heroes || []).find((h) => h.side === side && h.role === "main");
    const front = (g.heroes || []).find((h) => h.side === side && h.role === "sub");
    const actor = g.turn ? g.turn.hero : null;
    const p = playerOf(g, side);
    const row = (h, cls) =>
      h
        ? `<div class="sx-row ${cls} ${h.id === actor ? "act" : ""}"><div class="sx-gc ${h.id === actor ? "act" : ""} ${h.alive ? "" : "dead"}" data-lp="${esc(h.key)}" style="border-color:${side === "red" ? "#b4433a" : "#3d6fb6"}">
        <div class="face">${pic(g, h.key)}</div><div class="nm">${esc(heroName(g, h.key))}</div></div>
        <div class="sx-info"><div class="who">${kd(g, h.key)}<b>${esc(heroName(g, h.key))}</b><small>${h.role === "main" ? "主將・後排" : "副將・前排"}</small></div>${hearts(h)}${tags(g, h)}
        <div class="sx-tags">${h.skills
          .filter((s) => s !== "buji" && s !== "gujun")
          .map((s) => `<span class="sk">${esc(skillName(g, s))}</span>`)
          .join("")}</div></div></div>`
        : "";
    return `<div class="sx-team ${side}"><div class="lbl"><span class="sx-badge ${side}">${sideName(side)}</span>${esc(p.avatar || "")} ${esc(p.name || "")}</div>
      <div class="sx-rows">${row(back, "back")}${row(front, "front")}</div></div>`;
  }
  // ---- 新版面：一張武將卡 ----
  const EQ_ICON = { weapon: "⚔", armor: "🛡", offHorse: "🐎-1", defHorse: "🐎+1", treasure: "◈" };
  function heroCard(g, h, actor) {
    if (!h) return `<div class="sx-hc empty"></div>`;
    const eq = ["weapon", "armor", "offHorse", "defHorse", "treasure"]
      .filter((s) => h.equip[s])
      .map((s) => `<span class="e ${s}"><i>${EQ_ICON[s]}</i>${esc(cardDef(g, h.equip[s].key).name)}${s === "treasure" && h.muniuCount ? `・${h.muniuCount}` : ""}</span>`)
      .join("");
    const extra = [];
    if (h.flipped) extra.push(`<span class="st">蓋牌</span>`);
    if (h.onCard.length) extra.push(`<span class="st">不屈 ${h.onCard.length}</span>`);
    // 屯田的田（12-18 使用者：要明顯）：卡片右邊一疊小牌＋大數字
    const SU = { spade: "♠", heart: "♥", club: "♣", diamond: "♦" };
    const tian = h.tian && h.tian.length ? `<div class="tianz"><span class="pile">${h.tian.slice(-3).map((c) => `<i class="${c.suit === "heart" || c.suit === "diamond" ? "r" : ""}">${SU[c.suit] || ""}</i>`).join("")}</span><b>田 ${h.tian.length}</b></div>` : "";
    const sk = h.skills
      .filter((s) => s !== "buji" && s !== "gujun")
      .map((s) => `<span>${esc(skillName(g, s))}</span>`)
      .join("");
    const jd = h.judge.map((c) => `<i title="${esc(cardDef(g, c.key).name)}">${esc(cardDef(g, c.key).name.slice(0, 1))}</i>`).join("");
    const cls = ["sx-hc", h.side, h.role === "main" ? "main" : "sub", h.id === actor ? "act" : "", h.alive ? "" : "dead", h.chained ? "chained" : ""].join(" ");
    return `<div class="${cls}" data-lp="${esc(h.key)}" data-hero="${esc(h.id)}"><div class="art">${pic(g, h.key)}</div>
      ${jd ? `<div class="jdz">${jd}</div>` : ""}${tian}
      <div class="bd"><div class="hd">${kd(g, h.key)}<b>${esc(heroName(g, h.key))}</b><small>${h.role === "main" ? "主將" : "副將"}</small></div>${hearts(h)}
      <div class="ln"><span class="hand">手牌 ${h.handCount}</span>${sk}${extra.join("")}</div>
      <div class="eq">${eq || `<span class="e none">空手</span>`}</div></div>${h.chained ? `<div class="chain" aria-label="橫置"></div>` : ""}</div>`;
  }
  function topHtml(g) {
    const actor = g.turn ? g.turn.hero : null;
    const H = (side, role) => (g.heroes || []).find((h) => h.side === side && h.role === role);
    return `${heroCard(g, H("blue", "main"), actor)}${heroCard(g, H("blue", "sub"), actor)}<div class="vs">VS</div>${heroCard(g, H("red", "sub"), actor)}${heroCard(g, H("red", "main"), actor)}`;
  }
  function logRowHtml(g) {
    const ls = (g.log || []).filter((l) => l.type !== "timing" && !l.debug).slice(-10);
    const tag = (l) => {
      const h = l.hero ? heroById(g, l.hero) : null;
      return h ? `<em class="${h.side}">${h.side === "red" ? "紅" : "藍"}</em>` : `<em>戰局</em>`;
    };
    return `<h4><span>最近動作</span><span>牌堆 ${g.deckCount}</span></h4>${ls.map((l) => `<p>${tag(l)}${esc(l.text)}</p>`).join("")}`;
  }
  function logHtml(g) {
    const ls = (g.log || []).filter((l) => !["timing", "pass"].includes(l.type) || l.type === "pass").slice(-4).reverse();
    return `<div class="sx-log"><h3><span>最近動作</span><span>牌堆 ${g.deckCount}</span></h3>${ls.map((l) => `<p>${esc(l.text)}</p>`).join("")}</div>`;
  }
  let sndTurn = null;
  let saidWx = null;
  let sndWin = false;
  // 五穀豐登彈窗（12-16 使用者）：和手機同一個版面，iPad 只看不操作
  function wuguHtml(g) {
    const W = g.wugu;
    if (!W) return "";
    const def = cardDef(g, "wugu");
    const u = heroById(g, W.user);
    const cur = W.cur ? heroById(g, W.cur) : null;
    const nm = (h) => (h ? `<b class="${h.side}">${esc(heroName(g, h.key))}</b>` : "");
    const SUIT = { spade: "♠", heart: "♥", club: "♣", diamond: "♦" };
    const RANK = { 1: "A", 11: "J", 12: "Q", 13: "K" };
    const kind = (d, k) => (d.type === "basic" ? (k === "shan" ? "k-basic-b" : k === "tao" || k === "jiu" ? "k-basic-g" : "k-basic-r") : ["weapon", "armor", "offHorse", "defHorse", "treasure"].includes(d.type) ? "k-equip" : "k-trick");
    const cards = W.cards
      .map((c) => {
        const d = cardDef(g, c.key);
        const by = W.taken[c.id] ? heroById(g, W.taken[c.id]) : null;
        const red = c.suit === "heart" || c.suit === "diamond";
        return `<div class="wc ${by ? "gone" : ""}"><div class="sx-card ${kind(d, c.key)}"><div class="t"><b class="${d.name.length > 4 ? "xl" : d.name.length > 2 ? "long" : ""}">${esc(d.name)}</b><span class="st ${red ? "r" : "b"}">${SUIT[c.suit] || ""}${RANK[c.rank] || c.rank || ""}</span></div>
          ${d.img ? `<div class="ic pic" style="background-image:url('${esc(d.img)}')"></div>` : `<div class="ic">${esc(d.name.slice(0, 1))}</div>`}</div>${by ? `<span class="who ${by.side}">${esc(heroName(g, by.key))}</span>` : ""}</div>`;
      })
      .join("");
    const NUM = "①②③④⑤⑥⑦⑧";
    const order = W.order
      .map((id, i) => {
        const h = heroById(g, id);
        if (!h) return "";
        const done = Object.values(W.taken).includes(id) || W.blocked.includes(id);
        return `<span class="od ${h.side} ${id === W.cur ? "cur" : ""} ${done ? "done" : ""}">${NUM[i] || i + 1} ${esc(heroName(g, h.key))}${W.blocked.includes(id) ? "<small>被無懈</small>" : ""}</span>`;
      })
      .join("");
    const w = g.waiting;
    const txt = !cur ? "分完了" : w && w.kind === "wuxie" ? `${nm(cur)} 要拿牌：要無懈嗎？` : `輪到 ${nm(cur)} 選一張`;
    return `<div class="sx-aoebg"></div><div class="sx-aoe sx-wugu scr">
      <div class="big"><div class="t">${esc(def.name)}</div>${def.img ? `<div class="ic" style="background-image:url('${esc(def.img)}')"></div>` : `<div class="ic"></div>`}
        <div class="by">${nm(u)} 使用・每人拿一張</div></div>
      <div class="rt"><div class="wcs">${cards}</div><div class="ods">${order}</div><div class="ft"><span class="msg">${txt}</span></div></div></div>`;
  }

  function updateBattle(g, ctx) {
    const left = document.getElementById("sxLeft");
    if (!left) return;
    left.innerHTML = topHtml(g);
    const wg = document.getElementById("sxWugu");
    if (wg) {
      const k = g.wugu ? JSON.stringify([g.wugu.cards.length, g.wugu.taken, g.wugu.cur, g.wugu.blocked, g.waiting && g.waiting.kind]) : "";
      if (wg.dataset.k !== k) {
        wg.dataset.k = k;
        wg.innerHTML = wuguHtml(g);
      }
    }
    const lr = document.getElementById("sxLogRow");
    if (lr) lr.innerHTML = logRowHtml(g);
    // 輪到誰一聲戰鼓、分出勝負吹號角（剛進畫面不響）
    const turnKey = g.turn ? `${g.round}:${g.turn.hero}` : "";
    if (sndTurn !== null && turnKey && turnKey !== sndTurn && g.phase === "battle") sfx("sx_turn");
    if (sndTurn !== null && g.phase === "final" && !sndWin) sfx("sx_win");
    sndWin = g.phase === "final";
    sndTurn = turnKey;
    const turn = document.getElementById("sxTurn");
    const th = g.turn ? heroById(g, g.turn.hero) : null;
    if (turn) {
      turn.className = "sx-turn " + (th ? th.side : "");
      turn.innerHTML = th
        ? `<b>第 ${g.round} 輪${g.turn.extra ? "・額外" : ""}</b><small>${esc(heroName(g, th.key))} 行動・${PHASE_NAME[g.turn.phase] || ""}</small>`
        : `<b>${g.phase === "final" ? "對戰結束" : "開戰"}</b><small>${g.phase === "final" ? "" : "發起始手牌"}</small>`;
    }
    const wait = document.getElementById("sxWait");
    if (wait) {
      const w = g.waiting;
      if (w && w.kind === "beat") {
        wait.style.display = "none"; // 判定停頓：iPad 正在演，不用寫在等誰
        wxMark(null);
        waitMark(null);
      } else if (w && g.phase !== "final") {
        const sides = w.to.filter((p) => !w.answered.includes(p)).map((p) => sideName(sideOf(g, p)));
        wait.style.display = "";
        const ab = w.kind === "wuxie" && w.about;
        const tg = ab && ab.target ? heroById(g, ab.target) : null;
        const about = ab ? `（${ab.cancelled ? "反擋" : "擋"}【${esc(cardDef(g, ab.trick).name)}】${tg ? ` → <b class="${tg.side === "red" ? "sx-red" : "sx-blue"}" style="color:${tg.side === "red" ? "#ff9b8f" : "#9cc3ff"}">${esc(heroName(g, tg.key))}</b>` : ""}）` : "";
        wxMark(tg ? tg.id : null);
        // 在等誰：直接標在那位武將頭上（12-15 使用者：這個可以做）；無懈有自己的標記、出牌有光圈
        waitMark(w.kind !== "wuxie" && w.kind !== "play" && w.hero ? w.hero : null, waitTag(w));
        // 播報：開無懈窗口時唸一句（排在動作後面，順序才對）
        if (ab && !ab.cancelled && w.askId !== saidWx) {
          saidWx = w.askId;
          const t = "要無懈嗎？"; // 12-16 使用者：語音再短（牌和目標剛剛已經唸過）
          animQueue = animQueue.then(() => sayCard(g, { type: "say", text: t })).catch(() => {});
        }
        const wh = w.hero ? heroById(g, w.hero) : null;
        const what = w.kind === "respond" && w.need ? `要不要出【${w.need === "shan" ? "閃" : w.need === "tao" ? "桃" : "殺"}】` : `${KIND_NAME[w.kind] || "選擇"}${w.topic ? `【${esc(w.topic)}】` : ""}`;
        wait.innerHTML = `<span>⏳ 等待 ${sides.join("、")}${wh ? ` ${esc(heroName(g, wh.key))}` : ""}：${what}${about}</span>${g.timerDue || g.paused ? `<span class="num" id="sxDue"></span>` : ""}`;
        const due = document.getElementById("sxDue");
        if (due) ctx.setDue(due, g);
      } else {
        wait.style.display = "none";
        wxMark(null);
        waitMark(null);
      }
    }
    const fin = document.getElementById("sxFinal");
    if (fin) {
      if (g.phase === "final" && g.winner) {
        const s = sideOf(g, g.winner);
        if (!fin.innerHTML) {
          fin.innerHTML = `<div class="sx-final"><div class="box"><div style="font-size:54px">🏆</div><h2 class="${s === "red" ? "sx-red" : "sx-blue"}">${sideName(s)}獲勝</h2>
            <div class="sx-muted" style="font-weight:800">${esc(playerOf(g, s).name || "")}・共 ${g.round} 輪</div>
            <button type="button" class="sx-btn" style="margin-top:12px;pointer-events:auto" onclick="PG.openSanshaRank()">🏆 看排行榜</button></div></div>`;
          setTimeout(() => {
            const f = fin.querySelector(".sx-final");
            if (f) f.style.background = "rgba(20,12,6,.15)";
          }, 2500);
        }
      } else fin.innerHTML = "";
    }
    scene3d(g);
  }

  // ================= 3D 戰場（從 battle-mockup.html 移植）=================
  let THREE = null;
  let threeLoading = null;
  let W3 = null; // { renderer, scene, cam, figs, tiles, ... }
  let BLOCK = null; // 方塊人偶（sansha-block.js）：look.block 的武將用
  let MODEL = null; // Blender 模型人偶（sansha-model.js）：有模型的武將用，沒有就用方塊人
  let FIRE = null; // 火攻的火柱（sansha-fire.js）
  let lastLogI = 0;
  let animQueue = Promise.resolve();
  const loadThree = () =>
    (threeLoading =
      threeLoading ||
      Promise.all([import("/vendor/three-0.170.0.module.min.js"), import("/js/games/sansha-block.js"), import("/js/games/sansha-model.js"), import("/js/games/sansha-fire.js")]).then(([m, b, md, fr]) => {
        THREE = m;
        FIRE = fr;
        BLOCK = b.create(m);
        MODEL = md.create(m);
      }));

  function scene3d(g) {
    const field = document.getElementById("sxField");
    if (!field) return;
    if (!W3 || W3.field !== field) {
      disposeScene();
      loadThree()
        // 模型在開戰展示時就開始讀了（earlyLoad）；這裡最多再等 8 秒，還沒好就先用方塊人，讀完再換上
        .then(() => {
          let ready = false;
          const all = MODEL.preload((g.heroes || []).map((h) => h.key)).then(() => (ready = true));
          return Promise.race([all, new Promise((r) => setTimeout(r, 8000))]).then(() => {
            if (document.getElementById("sxField") !== field) return;
            if (W3 && W3.field === field) return; // 載入期間又收到更新：戰場已經建好就不再建一次
            buildScene(field, gRef);
            syncScene(gRef, true);
            if (!ready)
              all.then(() => {
                if (!W3 || W3.field !== field) return;
                swapDue = true;
                animQueue = animQueue.then(swapFigs).catch(() => {});
              });
          });
        })
        .catch((e) => {
          const l = document.getElementById("sxLoad");
          if (l) l.textContent = "3D 場景載入失敗：" + e.message;
        });
      return;
    }
    syncScene(g, false);
  }

  // 開局流程一開始就在背景讀 3D 程式、武器、坐騎；四位武將公開後（開戰展示）接著讀他們的模型
  let earlyKey = null;
  function earlyLoad(g) {
    const keys = (g.heroes || []).map((h) => h.key);
    if (earlyKey === keys.join()) return;
    earlyKey = keys.join();
    loadThree().then(() => MODEL.preload(keys)).catch(() => {});
  }

  // 模型比戰場晚到：在兩個動作之間把場上的方塊人換成模型（位置、姿勢、名牌、鏡頭都接著用）；出殺等對方回應時先不換
  let swapDue = false;
  function swapFigs() {
    if (!swapDue || !W3 || pend) return;
    swapDue = false;
    const old = W3.figs;
    const camPos = W3.camPos.clone();
    const camLook = W3.camLook.clone();
    W3.figs = {};
    Object.values(old).forEach((f) => W3.scene.remove(f));
    layout(gRef, true);
    W3.camPos.copy(camPos);
    W3.camLook.copy(camLook);
    Object.keys(old).forEach((id) => {
      const a = old[id].userData;
      const b = W3.figs[id] && W3.figs[id].userData;
      if (!b) return;
      Object.assign(b, { P: a.P, phase: a.phase, aimN: a.aimN, lastX: a.lastX, notes: a.notes });
      if (a.tag && b.tag) {
        // 名牌沿用舊的（上面可能寫著在等誰），改跟著新模型的頭
        a.tag.obj = b.tag.obj;
        a.tag.yOff = b.tag.yOff;
        b.tag.el.remove();
        W3.labels.splice(W3.labels.indexOf(b.tag), 1);
        b.tag = a.tag;
      }
    });
  }

  function disposeScene() {
    if (!W3) return;
    W3.alive = false;
    try {
      W3.renderer.setAnimationLoop(null);
      W3.ro.disconnect();
      W3.renderer.dispose();
    } catch (e) {}
    W3 = null;
    pend = null;
    swapDue = false;
    jd = null;
  }

  function buildScene(field, g) {
    const T = THREE;
    const load = document.getElementById("sxLoad");
    if (load) load.remove();
    const renderer = new T.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = T.PCFSoftShadowMap;
    field.prepend(renderer.domElement);
    const scene = new T.Scene();
    {
      // 天空漸層（12-13 方塊場景，照測試頁）
      const c = document.createElement("canvas");
      c.width = 2;
      c.height = 256;
      const g2 = c.getContext("2d");
      const gr = g2.createLinearGradient(0, 0, 0, 256);
      gr.addColorStop(0, "#9cc4dc");
      gr.addColorStop(0.6, "#d6e6e6");
      gr.addColorStop(1, "#e8eee0");
      g2.fillStyle = gr;
      g2.fillRect(0, 0, 2, 256);
      const t = new T.CanvasTexture(c);
      t.colorSpace = T.SRGBColorSpace;
      scene.background = t;
    }
    scene.fog = new T.Fog(0xcfe0e4, 16, 46);
    const cam = new T.PerspectiveCamera(40, 1, 0.1, 120);
    // 0.155 之後燈光改物理單位：強度約 ×π 才跟示意版（r128）差不多亮
    scene.add(new T.HemisphereLight(0xdcecff, 0x6b8a4a, 1.7));
    const back = new T.DirectionalLight(0xffd9a0, 1.0); // 暖色逆光
    back.position.set(3, 5, -9);
    scene.add(back);
    const sun = new T.DirectionalLight(0xfff0d8, 2.6);
    sun.position.set(-5, 11, 7);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.bias = -0.0008;
    sun.shadow.normalBias = 0.02;
    Object.assign(sun.shadow.camera, { left: -11, right: 11, top: 9, bottom: -9 });
    scene.add(sun);
    const M = (c) => new T.MeshLambertMaterial({ color: c });
    const box = (w, h, d, c) => {
      const m = new T.Mesh(new T.BoxGeometry(w, h, d), M(c));
      m.castShadow = m.receiveShadow = true;
      return m;
    };
    const add = (grp, m, x, y, z) => {
      m.position.set(x, y, z);
      grp.add(m);
      return m;
    };
    // ---- 12-13 方塊場景（照測試頁）：像素雜訊貼圖、方塊樹石、草叢、遠山 ----
    let sd = 3;
    const rnd = () => (sd = (sd * 16807) % 2147483647) / 2147483647;
    const TEX = {};
    const noise = (hex, n = 18, px = 8, stripe) => {
      const k = hex + ":" + n + ":" + px + ":" + (stripe || "");
      if (TEX[k]) return TEX[k];
      const c = document.createElement("canvas");
      c.width = c.height = px;
      const g2 = c.getContext("2d");
      const base = new T.Color(hex);
      for (let y = 0; y < px; y++)
        for (let x = 0; x < px; x++) {
          let v = ((rnd() * 2 - 1) * n) / 255;
          if (stripe === "plank" && y % 4 === 3) v -= 0.12;
          if (stripe === "plank" && x === ((y >> 2) * 3) % px) v -= 0.08;
          g2.fillStyle = `rgb(${[base.r, base.g, base.b].map((u) => Math.max(0, Math.min(255, Math.round((Math.pow(u, 1 / 2.2) + v) * 255)))).join(",")})`;
          g2.fillRect(x, y, 1, 1);
        }
      const t = new T.CanvasTexture(c);
      t.magFilter = t.minFilter = T.NearestFilter;
      t.generateMipmaps = false;
      t.colorSpace = T.SRGBColorSpace;
      t.wrapS = t.wrapT = T.RepeatWrapping;
      return (TEX[k] = t);
    };
    const MAT = {};
    // own＝不共用（格子要各自調透明度）
    const mat = (hex, n, px, stripe, rep = 1, own) => {
      const k = [hex, n, px, stripe, rep].join("|");
      if (MAT[k] && !own) return MAT[k];
      const t = noise(hex, n, px, stripe).clone();
      t.repeat.set(rep, rep);
      t.needsUpdate = true;
      const m = new T.MeshLambertMaterial({ map: t });
      if (!own) MAT[k] = m;
      return m;
    };
    const cube = (w, h, d, m, x, y, z, parent = scene, shadow = true) => {
      const o = new T.Mesh(new T.BoxGeometry(w, h, d), m);
      o.position.set(x, y, z);
      o.castShadow = shadow;
      o.receiveShadow = true;
      parent.add(o);
      return o;
    };
    // 地面＋泥土路
    const ground = new T.Mesh(new T.PlaneGeometry(90, 90), mat("#7fae55", 26, 16, null, 60));
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    scene.add(ground);
    cube(18, 0.04, 3.6, mat("#a88452", 22, 16, null, 6), 0, 0.02, 0, scene, false);
    // 格子 0–5：藍 0–2、紅 3–5；兩端沒人時半透明
    const TILE = 1.9;
    const STEP = TILE + 0.12;
    const tileX = (i) => (i - 2.5) * STEP;
    const tiles = [];
    for (let i = 0; i < 6; i++) {
      const blue = i < 3;
      const grp = new T.Group();
      const mats = [];
      const base = cube(TILE + 0.1, 0.1, TILE + 0.1, mat(blue ? "#26405f" : "#5e2622", 14, 8, null, 1, true), 0, 0.04, 0, grp, false);
      mats.push(base.material);
      for (let p = 0; p < 4; p++) {
        const pl = cube(TILE, 0.16, TILE / 4 - 0.04, mat(blue ? (p % 2 ? "#6f93c8" : "#5f84bb") : p % 2 ? "#c8776f" : "#b9655d", 20, 16, "plank", 2, true), 0, 0.08, ((p - 1.5) * TILE) / 4, grp, false);
        pl.receiveShadow = true;
        mats.push(pl.material);
      }
      mats.forEach((m) => (m.transparent = true));
      grp.position.x = tileX(i);
      grp.userData = { mats, end: i === 0 || i === 5 };
      scene.add(grp);
      tiles.push(grp);
    }
    // 草叢（大量細長方塊）＋小花
    {
      const geo = new T.BoxGeometry(0.04, 0.2, 0.04);
      geo.translate(0, 0.1, 0);
      const N = 2600;
      const inst = new T.InstancedMesh(geo, new T.MeshLambertMaterial({ color: 0xffffff }), N);
      const o = new T.Object3D();
      const col = new T.Color();
      let k = 0;
      while (k < N) {
        const cx = (rnd() * 2 - 1) * 16;
        const cz = (rnd() * 2 - 1) * 11;
        if (Math.abs(cz) < 2.1 && Math.abs(cx) < 9.2) continue; // 路上不長草
        const n = 3 + Math.floor(rnd() * 6);
        for (let j = 0; j < n && k < N; j++, k++) {
          o.position.set(cx + (rnd() - 0.5) * 0.4, 0, cz + (rnd() - 0.5) * 0.4);
          o.rotation.set((rnd() - 0.5) * 0.5, rnd() * 3, (rnd() - 0.5) * 0.5);
          o.scale.set(1, 0.6 + rnd() * 1.2, 1);
          o.updateMatrix();
          inst.setMatrixAt(k, o.matrix);
          inst.setColorAt(k, col.setHSL(0.24 + rnd() * 0.06, 0.45, 0.32 + rnd() * 0.16));
        }
      }
      inst.receiveShadow = true;
      scene.add(inst);
      const fl = new T.InstancedMesh(new T.BoxGeometry(0.07, 0.07, 0.07), new T.MeshLambertMaterial({ color: 0xffffff }), 160);
      for (let i = 0; i < 160; i++) {
        let x, z;
        do {
          x = (rnd() * 2 - 1) * 14;
          z = (rnd() * 2 - 1) * 9;
        } while (Math.abs(z) < 2.2 && Math.abs(x) < 9.5);
        o.position.set(x, 0.12, z);
        o.rotation.set(0, 0, 0);
        o.scale.set(1, 1, 1);
        o.updateMatrix();
        fl.setMatrixAt(i, o.matrix);
        fl.setColorAt(i, col.set(rnd() < 0.6 ? 0xffffff : 0xf4d35e));
      }
      scene.add(fl);
    }
    const grpAt = (x, z, s = 1, r = 0) => {
      const g2 = new T.Group();
      g2.position.set(x, 0, z);
      g2.scale.setScalar(s);
      g2.rotation.y = r;
      scene.add(g2);
      return g2;
    };
    const pine = (x, z, s) => {
      const g2 = grpAt(x, z, s);
      cube(0.3, 1.0, 0.3, mat("#6b4a2b", 24, 8), 0, 0.5, 0, g2);
      [[1.6, 1.2], [1.25, 1.75], [0.95, 2.25], [0.6, 2.7], [0.3, 3.05]].forEach(([w, y]) => cube(w, 0.5, w, mat(y > 2.5 ? "#4f8f45" : "#3f7a3a", 28, 8), 0, y, 0, g2));
    };
    const rock = (x, z, s) => {
      const g2 = grpAt(x, z, s);
      cube(1, 0.6, 0.8, mat("#9a9a92", 22, 8), 0, 0.3, 0, g2);
      cube(0.6, 0.35, 0.6, mat("#b0b0a6", 22, 8), 0.15, 0.75, -0.05, g2);
      cube(0.4, 0.3, 0.5, mat("#8a8a84", 22, 8), -0.5, 0.15, 0.2, g2);
    };
    const bush = (x, z, s) => {
      const g2 = grpAt(x, z, s);
      cube(0.9, 0.5, 0.8, mat("#4c8a3e", 30, 8), 0, 0.25, 0, g2);
      cube(0.6, 0.35, 0.6, mat("#5c9c48", 30, 8), 0.1, 0.65, 0, g2);
      cube(0.5, 0.3, 0.5, mat("#467f39", 30, 8), -0.45, 0.2, 0.2, g2);
    };
    const wood = () => mat("#5a3d22", 20, 8);
    const lantern = (x, z) => {
      cube(0.1, 2.0, 0.1, wood(), x, 1.0, z);
      cube(0.6, 0.1, 0.1, wood(), x + 0.25, 1.95, z);
      cube(0.34, 0.42, 0.34, new T.MeshLambertMaterial({ map: noise("#d8362b", 20, 8), emissive: 0x7a1408 }), x + 0.48, 1.62, z);
      cube(0.4, 0.06, 0.4, mat("#2b1d14", 10, 8), x + 0.48, 1.86, z);
    };
    const drum = (x, z) => {
      cube(0.9, 0.9, 0.6, mat("#9e2a22", 20, 8), x, 0.85, z);
      cube(0.94, 0.94, 0.06, mat("#e8d9b0", 14, 8), x, 0.85, z + 0.32);
      [[-0.3, -0.2], [0.3, -0.2], [-0.3, 0.2], [0.3, 0.2]].forEach(([dx, dz]) => cube(0.08, 0.5, 0.08, wood(), x + dx, 0.25, z + dz));
    };
    const fence = (x, z, n, r = 0) => {
      const g2 = grpAt(x, z, 1, r);
      const m = mat("#7a5530", 22, 8);
      for (let i = 0; i < n; i++) cube(0.12, 0.8, 0.12, m, i * 0.5, 0.4, 0, g2);
      cube(n * 0.5, 0.08, 0.06, m, (n - 1) * 0.25, 0.6, 0, g2);
      cube(n * 0.5, 0.08, 0.06, m, (n - 1) * 0.25, 0.3, 0, g2);
    };
    const flag = (x, z, c) => {
      cube(0.08, 2.2, 0.08, wood(), x, 1.1, z);
      cube(0.7, 0.5, 0.04, mat(c, 18, 8), x + 0.38, 1.9, z);
    };
    const mountain = (x, z, s, c) => {
      const g2 = grpAt(x, z, s);
      for (let i = 0; i < 6; i++) {
        const w = 8 - i * 1.3;
        cube(w, 1.2, w * 0.8, mat(i > 3 ? "#eef2f0" : c, 16, 8, null, 3), (i % 2) * 0.3, 0.6 + i * 1.2, 0, g2, false);
      }
    };
    [[-9, -6, 0.9], [-7, -8, 1.1], [-11, -3.2, 0.8], [8.6, -6.4, 1], [10.6, -3.8, 0.85], [6.6, -8.5, 1.2], [-12, 4, 0.9], [12, 4.5, 1], [1.5, -9.5, 1.1], [-3.5, -10, 1], [4.5, -10.5, 1.1], [-2.5, 8, 0.9]].forEach((a) => pine(...a));
    [[-1.8, -3.6, 0.6], [1.6, 4.4, 0.5], [7.6, 2.2, 0.8], [-7.8, 2.9, 0.7], [5.2, -3.3, 0.5]].forEach((a) => rock(...a));
    [[-4.5, 3.3, 1], [3.6, 3.1, 0.9], [-6, -3.2, 0.8], [6.6, 3.6, 1.1], [0.3, -3.4, 0.7], [-9.2, 1.4, 1], [9.4, 0.6, 0.9]].forEach((a) => bush(...a));
    lantern(-3.4, -2.6);
    lantern(2.8, -2.6);
    lantern(8.6, -2.2);
    drum(-8.6, -1.4);
    drum(8.2, 2.4);
    fence(7.2, -3.2, 6, -0.1);
    fence(-10.4, -3.4, 5, 0.15);
    flag(-6.6, -2.4, "#3d6fb6");
    flag(6.0, -2.4, "#b4433a");
    mountain(-14, -26, 1.6, "#6d8f79");
    mountain(-3, -30, 2.2, "#5f816e");
    mountain(9, -27, 1.9, "#6d8f79");
    mountain(19, -22, 1.4, "#7b9b86");
    mountain(-24, -20, 1.3, "#7b9b86");

    W3 = { alive: true, field, renderer, scene, cam, tiles, tileX, STEP, box, add, M, mat, cube, figs: {}, tweens: [], labels: [], actorId: null };
    // 火攻的火柱：先放進場景編譯好，發動時才不會卡一下
    W3.fire = FIRE.create(T);
    scene.add(W3.fire.root);
    renderer.compile(scene, cam);
    W3.camPos = new T.Vector3(0, 3, 9);
    W3.camLook = new T.Vector3(0, 0.9, 0);
    W3.wantPos = W3.camPos.clone();
    W3.wantLook = W3.camLook.clone();
    const resize = () => {
      const w = field.clientWidth;
      const h = field.clientHeight;
      if (!w || !h) return;
      renderer.setSize(w, h, false);
      cam.aspect = w / h;
      cam.fov = Math.max(30, Math.min(52, 40 + (1.5 - w / h) * 25)); // 跟著戰場長寬比調視角，左右看到的範圍差不多（四人都在畫面內）
      cam.updateProjectionMatrix();
    };
    W3.ro = new ResizeObserver(resize);
    W3.ro.observe(field);
    resize();
    const v3 = new T.Vector3();
    const clock = new T.Clock();
    const still = matchMedia("(prefers-reduced-motion:reduce)").matches;
    renderer.setAnimationLoop(() => {
      if (!W3 || !W3.alive) return;
      const dt = Math.min(clock.getDelta(), 0.05);
      const t = clock.elapsedTime;
      for (let i = W3.tweens.length - 1; i >= 0; i--) {
        const w = W3.tweens[i];
        w.t += dt;
        const p = still ? 1 : Math.min(1, w.t / w.d);
        w.f(p);
        if (p >= 1) {
          W3.tweens.splice(i, 1);
          w.r();
        }
      }
      if (MODEL) MODEL.burn.value = still ? 0 : t % 1000; // 火焰鬃毛
      Object.values(W3.figs).forEach((f) => {
        const u = f.userData;
        const ht = still ? 0 : t;
        let o = NO_POSE;
        if (u.blk) {
          u.P.win += ((u.winning ? 1 : 0) - u.P.win) * Math.min(1, dt * 4);
          o = u.blk.animate(u.alive ? u.P : DEAD_POSE, u.alive ? ht : 0);
          u.rider.position.y = u.seat;
        } else if (u.alive) u.rider.position.y = u.seat + (still ? 0 : Math.abs(Math.sin(t * 2 + u.phase)) * 0.05);
        const mounted = u.horse.visible;
        u.pose.position.set(o.lunge, o.hop + (mounted ? o.rear * 0.3 : 0), 0);
        if (!mounted) u.pose.rotation.z = 0;
        if (u.cart.visible && u.cart.userData.wheels) {
          const d = f.position.x - (u.cartX === undefined ? f.position.x : u.cartX); // 木牛的輪子跟著走的距離轉
          u.cart.userData.wheels.forEach((w) => (w.rotation.z -= (d * (u.side === "blue" ? 1 : -1)) / u.cart.userData.wheelR));
        }
        u.cartX = f.position.x;
        if (mounted) {
          // 馬：點頭、甩尾；移動或衝鋒時四腳跑；抬前腳（rear）
          const hu = u.horse.userData;
          const q = ht * 1.6 + u.phase;
          const ax = f.position.x + u.act.position.x;
          const moving = u.alive && Math.abs(ax - u.lastX) > dt * 0.8;
          u.lastX = ax;
          hu.neck.rotation.z = 0.08 * Math.sin(q) - o.rear * 0.6;
          hu.tail.rotation.z = 0.2 * Math.sin(q * 1.3);
          hu.body.rotation.z = o.rear;
          hu.body.position.y = 0.01 * Math.sin(q * 2);
          if (hu.wood) {
            // 木馬的腳沒有關節：移動時整隻（連人）前後搖著一跳一跳
            hu.run += ((moving && !still ? 1 : 0) - hu.run) * Math.min(1, dt * 10);
            const hop = Math.sin(ht * 11);
            u.pose.position.y += Math.abs(hop) * 0.16 * hu.run;
            u.pose.rotation.z = Math.sin(ht * 11 + 0.8) * 0.09 * hu.run;
            hu.legs.forEach((l, i) => (l.rotation.z = hop * hu.run * (i < 2 ? 0.28 : -0.28) - (i < 2 ? o.rear * 0.5 : 0)));
            return;
          }
          const gallop = moving && !still ? Math.sin(ht * 14) : 0;
          hu.legs.forEach((l, i) => (l.rotation.z = gallop * (i % 2 ? 0.5 : -0.5) - (i < 2 ? o.rear * 0.8 : 0)));
        }
      });
      Object.values(W3.figs).forEach((f) => {
        const u = f.userData;
        if (u.ring.visible) u.ring.scale.setScalar(1 + (still ? 0 : 0.05 * Math.sin(t * 4)));
        if (u.motes.visible)
          u.motes.children.forEach((m) => {
            const d = m.userData;
            const k = still ? 0.5 : (t * d.sp + d.off) % 1;
            const a = d.a + k * 1.2;
            m.position.set(Math.cos(a) * d.r * (1 - k * 0.35), 0.2 + k * 2.2, Math.sin(a) * d.r * (1 - k * 0.35));
            m.rotation.set(t * 2 + d.off * 6, t * 3, 0);
            m.material.opacity = Math.sin(k * Math.PI) * 0.85;
          });
        u.aim.visible = u.aimN > 0 && u.alive;
        if (u.aim.visible) u.aim.rotation.z = still ? 0 : t * 1.2;
      });
      if (W3.glowMats) Object.values(W3.glowMats).forEach((m) => (m.opacity = still ? 0.8 : 0.55 + 0.35 * Math.sin(t * 3.2)));
      const k = 1 - Math.exp(-dt * 3);
      W3.camPos.lerp(W3.wantPos, k);
      W3.camLook.lerp(W3.wantLook, k);
      cam.position.copy(W3.camPos);
      cam.lookAt(W3.camLook);
      renderer.render(scene, cam);
      const FW = field.clientWidth;
      const FH = field.clientHeight;
      for (let i = W3.labels.length - 1; i >= 0; i--) {
        const L = W3.labels[i];
        L.age += dt;
        L.obj.getWorldPosition(v3);
        v3.y += L.yOff + (L.life < Infinity ? L.age * 0.6 : 0);
        v3.project(cam);
        L.el.style.left = ((v3.x + 1) / 2) * FW + "px";
        L.el.style.top = ((1 - v3.y) / 2) * FH + "px";
        L.el.style.display = v3.z > 1 ? "none" : "";
        if (L.life < Infinity) {
          L.el.style.opacity = Math.max(0, 1 - L.age / L.life);
          if (L.age > L.life) {
            L.el.remove();
            W3.labels.splice(i, 1);
          }
        }
      }
    });
  }

  const NO_POSE = { lunge: 0, hop: 0, rear: 0 };
  const DEAD_POSE = { phase: 0, act: null, a: 0, k: 0, hurt: 0, dodge: 0, win: 0 };
  const tween = (d, f) => new Promise((r) => (W3 ? W3.tweens.push({ t: 0, d, f, r }) : r()));
  const wait = (d) => tween(d, () => {});
  const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);
  const lerp = (a, b, t) => a + (b - a) * t;
  function label(cls, text, obj, yOff, life) {
    const ov = document.getElementById("sxOv");
    if (!ov || !W3) return null;
    const el = document.createElement("div");
    el.className = cls;
    el.textContent = text;
    ov.appendChild(el);
    // 方塊人：字跟著頭（頭放大、騎馬時才不會蓋到臉）
    if (obj && obj.userData && obj.userData.blk) {
      obj = obj.userData.blk.J.neck;
      yOff -= 1.3;
    }
    const L = { el, obj, yOff, life, age: 0 };
    W3.labels.push(L);
    return L;
  }

  const TEAM_BODY = { red: 0xb4433a, blue: 0x3d6fb6 };
  const KD_HAT = { wei: 0x22222a, shu: 0x8f2a24, wu: 0x2f7d68, qun: 0x5e3a73 };
  function weaponType(g, h) {
    const w = h.equip.weapon;
    const m = w ? cardDef(g, w.key).motion : null;
    return { sword: "blade", spear: "spear", bow: "bow", fan: "fan" }[m] || "fist";
  }
  const hexOf = (v, d) => (typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v) ? parseInt(v.slice(1), 16) : d);
  const shade = (c, k) => (Math.round(((c >> 16) & 255) * k) << 16) | (Math.round(((c >> 8) & 255) * k) << 8) | Math.round((c & 255) * k);
  // ---- 臉：canvas 畫眼、眉、嘴（各 2 種樣式）＋表情 normal／hurt／angry／dead ----
  const FACE_CACHE = {};
  function faceTex(key, look, female, mood) {
    const id = key + ":" + mood;
    if (FACE_CACHE[id]) return FACE_CACHE[id];
    const cv = document.createElement("canvas");
    cv.width = cv.height = 128;
    const c = cv.getContext("2d");
    c.lineCap = "round";
    c.lineJoin = "round";
    const ink = "#1b1512";
    const EY = 62;
    const eyeX = [40, 88];
    const eyes = look.eyes || 0;
    const brows = look.brows || 0;
    if (look.blush && mood !== "dead") {
      c.fillStyle = "rgba(240,120,120,.45)";
      eyeX.forEach((x) => {
        c.beginPath();
        c.ellipse(x + (x < 64 ? -6 : 6), EY + 20, 11, 6, 0, 0, Math.PI * 2);
        c.fill();
      });
    }
    if (look.scar) {
      c.strokeStyle = "rgba(150,60,50,.8)";
      c.lineWidth = 3;
      c.beginPath();
      c.moveTo(94, 40);
      c.lineTo(104, 74);
      c.stroke();
    }
    // 眼睛
    c.fillStyle = ink;
    c.strokeStyle = ink;
    eyeX.forEach((x, i) => {
      const s = i ? -1 : 1;
      if (mood === "dead") {
        c.lineWidth = 5;
        c.beginPath();
        c.moveTo(x - 8, EY - 8);
        c.lineTo(x + 8, EY + 8);
        c.moveTo(x + 8, EY - 8);
        c.lineTo(x - 8, EY + 8);
        c.stroke();
      } else if (mood === "hurt") {
        c.lineWidth = 5;
        c.beginPath();
        c.moveTo(x - 8 * s, EY - 7);
        c.lineTo(x + 6 * s, EY);
        c.lineTo(x - 8 * s, EY + 7);
        c.stroke();
      } else if (eyes === 0) {
        c.beginPath();
        c.ellipse(x, EY, 8, female ? 11 : 10, 0, 0, Math.PI * 2);
        c.fill();
        c.fillStyle = "#fff";
        c.beginPath();
        c.arc(x + 3, EY - 4, 3, 0, Math.PI * 2);
        c.fill();
        c.fillStyle = ink;
      } else {
        c.beginPath();
        c.moveTo(x - 11, EY - 1 + (mood === "angry" ? 2 : 0));
        c.lineTo(x + 11, EY - 4);
        c.lineTo(x + 9, EY + 5);
        c.lineTo(x - 9, EY + 5);
        c.closePath();
        c.fill();
        c.fillStyle = "#fff";
        c.fillRect(x + 2, EY - 2, 4, 3);
        c.fillStyle = ink;
      }
      if (female && mood !== "dead") {
        c.lineWidth = 3;
        c.beginPath();
        c.moveTo(x + 9 * s, EY - 8);
        c.lineTo(x + 14 * s, EY - 12);
        c.stroke();
      }
    });
    // 眉毛
    c.lineWidth = brows ? 7 : 4;
    eyeX.forEach((x, i) => {
      const s = i ? -1 : 1;
      const inner = mood === "angry" ? 8 : mood === "hurt" ? -6 : brows ? 3 : 0;
      c.beginPath();
      if (brows) {
        c.moveTo(x - 12 * s, EY - 22);
        c.lineTo(x + 11 * s, EY - 22 + inner);
      } else {
        c.moveTo(x - 11 * s, EY - 20);
        c.quadraticCurveTo(x, EY - 27 + inner * 0.5, x + 10 * s, EY - 21 + inner);
      }
      c.stroke();
    });
    // 嘴巴
    const MY = 96;
    c.lineWidth = 4;
    c.beginPath();
    if (mood === "hurt" || mood === "dead") {
      c.fillStyle = "#7a2a24";
      c.ellipse(64, MY, 8, 6, 0, 0, Math.PI * 2);
      c.fill();
    } else if (mood === "angry") {
      c.fillStyle = "#fff";
      c.rect(52, MY - 5, 24, 10);
      c.fill();
      c.stroke();
    } else if (female) {
      c.fillStyle = "#c2453c";
      c.ellipse(64, MY - 2, 6, 3.5, 0, 0, Math.PI * 2);
      c.fill();
    } else {
      c.moveTo(56, MY - 3);
      c.quadraticCurveTo(64, MY + 4, 72, MY - 3);
      c.stroke();
    }
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    FACE_CACHE[id] = tex;
    return tex;
  }
  function setFace(fig, mood, ms) {
    const u = fig && fig.userData;
    if (!u || !u.face) return;
    const want = u.alive ? mood : "dead";
    u.face.map = u.blk ? u.blk.faceFor(want) : faceTex(u.key, u.look, u.female, want);
    u.face.needsUpdate = true;
    clearTimeout(u.faceT);
    if (ms && u.alive) u.faceT = setTimeout(() => setFace(fig, "normal"), ms);
  }
  // 坐騎沒載入時用的方塊馬
  function pixelHorse(def) {
    const T = THREE;
    const { mat, cube } = W3;
    const horse = new T.Group();
    // ---- 12-13 像素馬（照測試頁）：身體、四條腿、脖子、尾巴可動 ----
    const HC = 0.065;
    const coat = (def.look && def.look.horse) || ["#8a5a3a", "#6a4028", "#d8d4cc", "#5a3a2a"][(def.key || "").length % 4];
    const hbody = new T.Group();
    const hneck = new T.Group();
    const htail = new T.Group();
    const legs = [];
    horse.add(hbody);
    const MC = mat(coat, 18, 8);
    const MM = mat(coat === "#d8d4cc" ? "#f3efe6" : "#1a120c", 14, 8);
    cube(20 * HC, 8 * HC, 8 * HC, MC, 0, 13 * HC, 0, hbody);
    [[7, 2.5], [7, -2.5], [-7, 2.5], [-7, -2.5]].forEach(([x, z]) => {
      const l = new T.Group();
      l.position.set(x * HC, 9.5 * HC, z * HC);
      hbody.add(l);
      legs.push(l);
      cube(2.6 * HC, 9 * HC, 2.6 * HC, MC, 0, -4.5 * HC, 0, l);
      cube(2.9 * HC, 1.6 * HC, 2.9 * HC, mat("#3a2a20", 10, 8), 0, -8.4 * HC, 0, l);
    });
    hneck.position.set(9 * HC, 15 * HC, 0);
    hbody.add(hneck);
    cube(5 * HC, 10 * HC, 5 * HC, MC, 1.5 * HC, 4 * HC, 0, hneck).rotation.z = -0.5;
    cube(7 * HC, 4 * HC, 4.4 * HC, MC, 5.5 * HC, 8 * HC, 0, hneck);
    cube(1.4 * HC, 1.4 * HC, 4.6 * HC, mat("#111111", 4, 8), 4 * HC, 9 * HC, 0, hneck); // 眼
    cube(2 * HC, 9 * HC, 1.4 * HC, MM, -0.6 * HC, 5 * HC, 0, hneck).rotation.z = -0.5; // 鬃毛
    [-1, 1].forEach((sz) => cube(1 * HC, 2 * HC, 1 * HC, MC, 3.6 * HC, 10.6 * HC, sz * 1.4 * HC, hneck)); // 耳朵
    htail.position.set(-10 * HC, 15 * HC, 0);
    hbody.add(htail);
    cube(2 * HC, 8 * HC, 2 * HC, MM, -1 * HC, -3.5 * HC, 0, htail).rotation.z = 0.35;
    cube(7 * HC, 1.4 * HC, 8.6 * HC, mat("#7a1f1a", 16, 8), 0, 17.6 * HC, 0, hbody); // 馬鞍
    cube(7.4 * HC, 0.6 * HC, 9 * HC, mat("#e8b43c", 12, 8), 0, 17 * HC, 0, hbody);
    const barding = new T.Group(); // 馬鎧（防禦馬）
    hbody.add(barding);
    cube(21 * HC, 5 * HC, 9 * HC, mat("#8d99a6", 14, 8), 0, 13.6 * HC, 0, barding);
    cube(21.4 * HC, 1 * HC, 9.4 * HC, mat("#e8b43c", 12, 8), 0, 11.2 * HC, 0, barding);
    cube(4 * HC, 3 * HC, 4.8 * HC, mat("#8d99a6", 14, 8), 5.5 * HC, 8.6 * HC, 0, hneck);
    horse.userData = { body: hbody, neck: hneck, tail: htail, legs, seat: 18.4 * HC - 12 * HC + 0.46, dress: (a, d) => (barding.visible = !!d) };
    return horse;
  }
  function makeFig(g, h) {
    const T = THREE;
    const { box, add, M } = W3;
    const def = heroDef(g, h.key);
    const root = new T.Group();
    const act = new T.Group();
    const rider = new T.Group();
    const horse = (MODEL && MODEL.horse()) || pixelHorse(def);
    const pose = new T.Group(); // 動作的位移（衝、跳、抬前腳），跟 act（移動、倒下）分開
    root.add(act);
    act.add(pose);
    pose.add(horse, rider);
    const female = def.gender === "f";
    const look = def.look || {};
    let faceMat, wp, held, blk = null;
    if (BLOCK && look.block !== false) {
      // 方塊人偶：共用骨架＋零件（規劃見 sansha-block.js 開頭）
      blk = (MODEL && MODEL.build(def, h.side)) || BLOCK.build(def, h.side);
      rider.add(blk.body);
      faceMat = blk.faceMat;
      wp = new T.Group(); // 方塊人不用 wp 動作（由 blk.animate 帶動），留著讓共用程式不出錯
      wp.position.set(0.1, 0.62, h.side === "blue" ? 0.34 : -0.34);
      rider.add(wp);
      held = blk.held;
    } else {
      const female = def.gender === "f";
      const look = def.look || {};
      const kd = KD_HAT[def.kingdom] || 0x3a2a14;
      const team = TEAM_BODY[h.side];
      const accent = hexOf(look.accent, 0xe9c46a);
      const hair = female ? 0x2a1a14 : 0x1d1712;
      // ---- Q 版身體（大頭、短身）：正面朝 +x ----
      [-0.12, 0.12].forEach((z) => add(rider, box(0.2, 0.26, 0.18, 0x2b2622), 0, 0.13, z));
      add(rider, box(0.64, 0.16, 0.58, shade(team, 0.8)), 0, 0.3, 0); // 下襬
      add(rider, box(0.56, 0.46, 0.5, team), 0, 0.52, 0);
      add(rider, box(0.04, 0.38, 0.2, accent), 0.29, 0.53, 0); // 衣襟
      add(rider, box(0.6, 0.07, 0.54, 0xe0b44c), 0, 0.42, 0); // 腰帶
      if (!female) add(rider, box(0.05, 0.62, 0.56, shade(accent, 0.75)), -0.3, 0.5, 0); // 披風
      add(rider, box(0.84, 0.78, 0.8, hexOf(look.skin, 0xf3cfa6)), 0, 1.12, 0); // 頭
      // 臉：程式畫的貼圖，表情可換
      faceMat = new T.MeshLambertMaterial({ map: faceTex(def.key, look, female, "normal"), transparent: true, alphaTest: 0.4 });
      const face = new T.Mesh(new T.PlaneGeometry(0.8, 0.74), faceMat);
      face.rotation.y = Math.PI / 2;
      face.position.set(0.422, 1.12, 0);
      rider.add(face);
      // 頭髮
      add(rider, box(0.88, 0.14, 0.84, hair), -0.02, 1.53, 0);
      add(rider, box(0.24, female ? 1.0 : 0.72, 0.84, hair), -0.33, female ? 1.0 : 1.16, 0);
      [-0.42, 0.42].forEach((z) => add(rider, box(0.5, female ? 0.62 : 0.42, 0.04, hair), -0.12, female ? 1.16 : 1.26, z));
      // 帽子／髮型
      const hat = look.hat || (female ? "bun" : "crown");
      const hc = hexOf(look.hatColor, kd);
      if (hat === "crown") {
        add(rider, box(0.46, 0.12, 0.46, kd), -0.04, 1.66, 0);
        add(rider, box(0.3, 0.24, 0.3, kd), -0.04, 1.82, 0);
        add(rider, box(0.06, 0.06, 0.66, 0xe0b44c), -0.04, 1.84, 0);
      } else if (hat === "helmet") {
        add(rider, box(0.92, 0.32, 0.88, 0x9aa4ae), 0, 1.62, 0);
        add(rider, box(0.98, 0.08, 0.94, kd), 0, 1.47, 0);
        add(rider, box(0.12, 0.34, 0.12, 0xc0392b), -0.05, 1.94, 0);
        [-0.47, 0.47].forEach((z) => add(rider, box(0.4, 0.34, 0.05, 0x9aa4ae), -0.1, 1.33, z));
      } else if (hat === "daoguan") {
        add(rider, box(0.56, 0.34, 0.54, 0xf1e8d2), -0.06, 1.75, 0);
        add(rider, box(0.06, 0.24, 0.62, 0x3a3a3a), -0.3, 1.88, 0);
        add(rider, box(0.06, 0.04, 0.58, 0x3a3a3a), 0.23, 1.62, 0);
      } else if (hat === "turban") {
        add(rider, box(0.92, 0.16, 0.88, hc), 0, 1.5, 0);
        add(rider, box(0.72, 0.18, 0.68, hc), -0.04, 1.65, 0);
        add(rider, box(0.18, 0.18, 0.18, shade(hc, 0.8)), -0.5, 1.5, 0.18);
        add(rider, box(0.06, 0.32, 0.12, shade(hc, 0.8)), -0.56, 1.3, 0.24);
      } else if (hat === "bun") {
        add(rider, box(0.34, 0.3, 0.34, hair), -0.12, 1.74, 0);
        add(rider, box(0.04, 0.04, 0.62, 0xe0b44c), -0.12, 1.78, 0);
        add(rider, box(0.1, 0.1, 0.1, accent), -0.12, 1.78, 0.32);
      } else if (hat === "twinbun") {
        [-0.3, 0.3].forEach((z) => {
          add(rider, box(0.28, 0.28, 0.28, hair), -0.08, 1.66, z);
          add(rider, box(0.06, 0.3, 0.1, accent), -0.1, 1.42, z * 1.25);
        });
      } else if (hat === "pony") {
        add(rider, box(0.22, 0.22, 0.22, hair), -0.4, 1.56, 0);
        const tail = box(0.18, 0.7, 0.2, hair);
        tail.position.set(-0.56, 1.2, 0);
        tail.rotation.z = -0.3;
        rider.add(tail);
        add(rider, box(0.1, 0.1, 0.34, accent), -0.44, 1.56, 0);
      }
      // 鬍子
      const bc = hexOf(look.beardColor, 0x17120e);
      const beard = look.beard || "none";
      if (beard === "short") add(rider, box(0.06, 0.14, 0.52, bc), 0.43, 0.8, 0);
      if (beard === "goatee") {
        add(rider, box(0.06, 0.3, 0.14, bc), 0.43, 0.72, 0);
        [-0.11, 0.11].forEach((z) => add(rider, box(0.05, 0.04, 0.16, bc), 0.44, 0.93, z));
      }
      if (beard === "long") {
        add(rider, box(0.07, 0.56, 0.3, bc), 0.44, 0.62, 0);
        [-0.13, 0.13].forEach((z) => add(rider, box(0.05, 0.05, 0.2, bc), 0.45, 0.93, z));
      }
      if (beard === "bushy") {
        add(rider, box(0.1, 0.32, 0.76, bc), 0.42, 0.8, 0);
        [-0.38, 0.38].forEach((z) => add(rider, box(0.4, 0.42, 0.06, bc), 0.2, 0.98, z));
      }
      wp = new T.Group();
      wp.position.set(0.1, 0.62, h.side === "blue" ? 0.34 : -0.34);
      rider.add(wp);
      add(wp, box(0.18, 0.36, 0.18, team), 0, 0, 0);
      add(rider, box(0.18, 0.34, 0.18, team), 0.02, 0.6, h.side === "blue" ? -0.34 : 0.34); // 另一隻手
      held = new T.Group();
      wp.add(held);
    }
    const shield = new T.Group();
    if (blk) {
      // 方塊人：防具穿在身上（胸甲＋肩甲，依防具換樣式；12-16 使用者），用到才做
      shield.userData.armors = {};
      shield.userData.setKey = (key) => {
        const A = shield.userData.armors;
        if (key && !A[key]) {
          A[key] = blk.makeArmor(key);
          glowEdge(A[key], 0x7fe0ff, 0.06);
          if (root.userData.mats) A[key].traverse((o) => o.material && root.userData.mats.push(o.material)); // 被打中時跟著閃紅
        }
        for (const k in A) A[k].visible = k === key && shield.visible;
        shield.userData.key = key;
      };
    } else {
      shield.position.set(-0.34, 0.75, 0);
      rider.add(shield);
      shield.add(box(0.08, 0.6, 0.5, h.side === "blue" ? 0x2f5590 : 0x8a2e27));
      shield.add(box(0.1, 0.2, 0.2, 0xe9c46a));
    }
    const ring = new T.Mesh(new T.RingGeometry(0.72, 0.86, 32), new T.MeshBasicMaterial({ color: 0xfff3a0, transparent: true, opacity: 0.9, depthWrite: false }));
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.19;
    ring.visible = false;
    root.add(ring);
    // 行動中：光圈上往上飄的金色方塊粒子（12-14）
    const motes = new T.Group();
    motes.visible = false;
    for (let i = 0; i < 40; i++) {
      const m = new T.Mesh(new T.BoxGeometry(0.045, 0.045, 0.045), new T.MeshBasicMaterial({ color: i % 3 ? 0xfff3a0 : 0xffc94a, transparent: true, opacity: 0, depthWrite: false, blending: T.AdditiveBlending }));
      m.userData = { a: (i / 40) * Math.PI * 2 + Math.random() * 0.3, off: Math.random(), sp: 0.35 + Math.random() * 0.25, r: 0.62 + Math.random() * 0.22 };
      motes.add(m);
    }
    root.add(motes);
    // 被指定的目標：腳下一圈較細的紅色虛線圈，慢慢轉（12-14）
    const aim = new T.Group();
    // 白色虛線（紅藍地板上都看得清楚）＋底下一圈淡黑邊襯
    const aimMat = new T.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.95, depthWrite: false });
    const aimShade = new T.Mesh(new T.RingGeometry(0.76, 0.94, 40), new T.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.28, depthWrite: false }));
    aim.add(aimShade);
    for (let i = 0; i < 12; i++) {
      const seg = new T.Mesh(new T.RingGeometry(0.79, 0.9, 6, 1, (i / 12) * Math.PI * 2, ((Math.PI * 2) / 12) * 0.55), aimMat);
      seg.position.z = 0.002;
      aim.add(seg);
    }
    aim.rotation.x = -Math.PI / 2;
    aim.position.y = 0.2;
    aim.visible = false;
    root.add(aim);
    // 木牛流馬（寶物）：站在旁邊的方塊木車；糧箱照「下面藏了幾張牌」堆糧袋（12-14）
    const cart = (MODEL && MODEL.ox()) || makeCart();
    cart.position.set(-0.95, 0, h.side === "blue" ? 0.8 : -0.8); // 兩隊都放在靠鏡頭那邊
    cart.visible = false;
    root.add(cart);
    root.rotation.y = h.side === "blue" ? 0 : Math.PI;
    root.userData = { id: h.id, key: def.key, look, female, face: faceMat, blk, mood: "normal", side: h.side, act, pose, rider, horse, shield, wp, held, ring, motes, aim, aimN: 0, cart, mats: [], phase: Math.random() * 6, seat: 0, wtype: null, alive: true, P: { phase: Math.random() * 6, act: null, a: 0, k: 0, hurt: 0, dodge: 0, win: 0 }, lastX: 0 };
    W3.scene.add(root);
    W3.figs[h.id] = root;
    root.userData.tag = label("nmtag " + h.side, def.name, root, 2.25, Infinity);
    return root;
  }
  // 一圈鐵鍊：鏈環一橫一直交錯排成圓，斜斜套在腰上
  function makeChain(fig) {
    const T = THREE;
    const grp = new T.Group();
    const mat = new T.MeshStandardMaterial({ color: 0x9aa0a6, metalness: 0.85, roughness: 0.35, emissive: 0x222222 });
    const geo = new T.TorusGeometry(0.11, 0.032, 6, 12);
    const N = 18;
    const R = 0.62;
    for (let i = 0; i < N; i++) {
      const a = (i / N) * Math.PI * 2;
      const m = new T.Mesh(geo, mat);
      m.scale.set(1.5, 1, 1);
      m.position.set(Math.cos(a) * R, 0, Math.sin(a) * R);
      m.rotation.y = -a + Math.PI / 2;
      if (i % 2) m.rotation.x = Math.PI / 2;
      grp.add(m);
    }
    grp.position.y = 1.05;
    grp.rotation.z = 0.12;
    fig.add(grp);
    return grp;
  }
  function makeCart() {
    const T = THREE;
    const { mat, cube } = W3;
    const g = new T.Group();
    const wood = mat("#c89a62", 14, 8);
    const dark = mat("#8a6136", 14, 8);
    const S = 0.68; // 整台大約到人的腰
    const c = (w, h, d, m, x, y, z, p = g) => cube(w * S, h * S, d * S, m, x * S, y * S, z * S, p);
    // 糧箱：底＋四面（上寬下窄的感覺用前後板高一點）
    c(1.3, 0.08, 0.9, wood, 0, 0.95, 0);
    c(1.3, 0.55, 0.08, wood, 0, 1.25, 0.45);
    c(1.3, 0.55, 0.08, wood, 0, 1.25, -0.45);
    c(0.08, 0.55, 0.9, wood, 0.65, 1.25, 0);
    c(0.08, 0.55, 0.9, wood, -0.65, 1.25, 0);
    // 箱口四邊的深色邊條（中間是空的，看得到裡面有沒有糧）
    c(1.38, 0.06, 0.1, dark, 0, 1.54, 0.45);
    c(1.38, 0.06, 0.1, dark, 0, 1.54, -0.45);
    c(0.1, 0.06, 0.98, dark, 0.65, 1.54, 0);
    c(0.1, 0.06, 0.98, dark, -0.65, 1.54, 0);
    // 前面的牛頭＋兩根彎角
    c(0.35, 0.3, 0.3, wood, 1.0, 1.05, 0);
    c(0.2, 0.18, 0.24, dark, 1.22, 0.98, 0);
    c(0.08, 0.25, 0.06, dark, 0.95, 1.32, 0.16);
    c(0.08, 0.25, 0.06, dark, 0.95, 1.32, -0.16);
    c(0.14, 0.06, 0.06, dark, 1.0, 1.45, 0.2);
    c(0.14, 0.06, 0.06, dark, 1.0, 1.45, -0.2);
    // 車架、後面兩根推把、兩支腳
    c(1.9, 0.08, 0.08, dark, -0.1, 0.85, 0.3);
    c(1.9, 0.08, 0.08, dark, -0.1, 0.85, -0.3);
    c(0.08, 0.6, 0.08, dark, -0.75, 0.5, 0.3);
    c(0.08, 0.6, 0.08, dark, -0.75, 0.5, -0.3);
    // 前輪（像素圓：外圈 12 塊＋輻條）
    const wheel = new T.Group();
    wheel.position.set(0.55 * S, 0.45 * S, 0);
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const b = c(0.2, 0.09, 0.1, dark, Math.cos(a) * 0.4, Math.sin(a) * 0.4, 0, wheel);
      b.rotation.z = a + Math.PI / 2;
    }
    for (let i = 0; i < 4; i++) c(0.8, 0.05, 0.06, wood, 0, 0, 0, wheel).rotation.z = (i / 4) * Math.PI;
    c(0.12, 0.12, 0.16, dark, 0, 0, 0, wheel);
    g.add(wheel);
    // 糧袋：最多 5 袋（木牛流馬最多藏 5 張）
    const sacks = [];
    const spots = [[-0.35, 0.15], [0.05, -0.18], [0.35, 0.15], [-0.15, -0.05], [0.18, 0.05]];
    spots.forEach(([x, z], i) => {
      const sk = c(0.42, 0.32, 0.34, mat(i % 2 ? "#e2c98f" : "#d2b67c", 18, 8), x, 1.42 + (i > 2 ? 0.28 : 0), z);
      c(0.1, 0.08, 0.1, mat("#8d6b3a", 10, 8), 0, 0.2 / S, 0, sk); // 袋口綁繩
      sk.visible = false;
      sacks.push(sk);
    });
    g.userData = { wheel, sacks };
    return g;
  }

  function rimMaterial(color) {
    const T = THREE;
    const m = new T.MeshBasicMaterial({ color, transparent: true, opacity: 0.8, depthWrite: false, blending: T.AdditiveBlending, side: T.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });
    m.onBeforeCompile = (s) => {
      s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nattribute float rim;\nvarying float vRim;\nvarying float vSide;")
        .replace("#include <project_vertex>", "#include <project_vertex>\nvRim = rim;\nvSide = abs(dot(normalize(transformedNormal), normalize(mvPosition.xyz)));");
      s.fragmentShader = s.fragmentShader.replace("#include <common>", "#include <common>\nvarying float vRim;\nvarying float vSide;")
        .replace("#include <color_fragment>", "#include <color_fragment>\ndiffuseColor.a *= max(vRim * vRim, smoothstep(0.62, 0.2, vSide));");
    };
    return m;
  }
  // 裝備螢光外框（12-14）：武器金黃、防具（背上的盾）水藍；每個方塊（或穿在身上的模型）外面包一層稍大的反面殼，亮度會呼吸
  function glowEdge(group, color, t = 0.1) {
    const T = THREE;
    W3.glowMats = W3.glowMats || {};
    const m = (W3.glowMats[color] = W3.glowMats[color] || new T.MeshBasicMaterial({ color, side: T.BackSide, transparent: true, opacity: 0.8, depthWrite: false, blending: T.AdditiveBlending }));
    const list = [];
    group.traverse((o) => {
      if (o.isMesh && !o.userData.glow && o.geometry && o.geometry.type === "BoxGeometry") list.push(o);
    });
    // 模型武器：照原本的形狀往外推一層反面殼（同一個位置的點用平均方向推，尖角才不會裂開）；推好的殼只算一次
    const shells = [];
    group.traverse((o) => { if (o.userData.shell) shells.push(o); });
    shells.forEach((o) => {
      const g = o.geometry;
      if (!g.userData.shell) {
        const p = g.attributes.position, n = g.attributes.normal, sum = {}, q = p.clone(), s = (g.userData.shell = new T.BufferGeometry());
        const id = (i) => [p.getX(i), p.getY(i), p.getZ(i)].map((v) => v.toFixed(4)).join();
        for (let i = 0; i < p.count; i++) (sum[id(i)] = sum[id(i)] || new T.Vector3()).add(new T.Vector3(n.getX(i), n.getY(i), n.getZ(i)));
        Object.values(sum).forEach((v) => v.normalize());
        for (let i = 0; i < p.count; i++) { const v = sum[id(i)]; q.setXYZ(i, p.getX(i) + v.x * t * 0.3, p.getY(i) + v.y * t * 0.3, p.getZ(i) + v.z * t * 0.3); }
        s.setAttribute("position", q);
        s.setIndex(g.index);
      }
      const e = new T.Mesh(g.userData.shell, m);
      e.userData.glow = true;
      e.renderOrder = 1;
      o.add(e);
    });
    // 蒙皮模型（防具）：貼著身體，外殼會被手臂和肩甲擋住，所以改成在表面再疊一層光：領口、下緣、徽章外圈（rim）和轉到側邊的地方最亮
    const skins = [];
    group.traverse((o) => { if (o.isSkinnedMesh && !o.userData.glow) skins.push(o); });
    if (!skins.length && !list.length) return;
    const sm = skins.length ? (W3.glowMats["rim" + color] = W3.glowMats["rim" + color] || rimMaterial(color)) : null;
    skins.forEach((o) => {
      const e = new T.SkinnedMesh(o.geometry, sm);
      e.bind(o.skeleton, o.bindMatrix);
      e.userData.glow = true;
      e.frustumCulled = false;
      e.renderOrder = 1;
      o.parent.add(e);
    });
    list.forEach((o) => {
      const p = o.geometry.parameters;
      const e = new T.Mesh(new T.BoxGeometry(p.width + t, p.height + t, p.depth + t), m);
      e.userData.glow = true;
      e.castShadow = false;
      e.renderOrder = 1;
      o.add(e);
    });
  }
  function buildWeapon(fig, type, key) {
    const T = THREE;
    const { box, add, M } = W3;
    const u = fig.userData;
    if (u.wtype === type + ":" + key) return;
    u.wtype = type + ":" + key;
    const h = u.held;
    while (h.children.length) h.remove(h.children[0]);
    const h2 = u.blk && u.blk.held2;
    if (h2) while (h2.children.length) h2.remove(h2.children[0]);
    // 方塊人的專屬武器（青龍偃月刀、雌雄雙股劍兩手各一把）
    const sp = u.blk ? (MODEL && MODEL.weapon(key, h, h2)) || BLOCK.weapon(key, h, h2) : null;
    if (u.blk && u.blk.setDual) u.blk.setDual(!!(sp && sp.dual));
    if (sp) {
      glowEdge(h, 0xffd84a);
      if (sp.dual) glowEdge(h2, 0xffd84a);
    } else if (u.blk) {
      // 方塊人：像素武器（照測試頁），握把在手上、往上長
      const { mat, cube } = W3;
      const Wm = { metal: mat("#d8dde2", 10, 8), wood: mat("#5a3a22", 16, 8), red: mat("#c8302c", 18, 8), gold: mat("#e8b43c", 14, 8), white: mat("#f6f1e6", 10, 8) };
      if (type === "spear") {
        cube(0.07, 2.7, 0.07, Wm.wood, 0, 0.55, 0, h);
        cube(0.16, 0.16, 0.16, Wm.red, 0, 1.85, 0, h);
        cube(0.2, 0.2, 0.2, Wm.red, 0, 1.72, 0, h);
        for (let k = 0; k < 9; k++) cube(0.07, 0.07, 0.05, Wm.metal, Math.sin(k * 1.1) * 0.05, 1.95 + k * 0.065, 0, h);
      } else if (type === "blade") {
        cube(0.06, 0.32, 0.06, Wm.wood, 0, 0.05, 0, h);
        cube(0.1, 0.06, 0.3, Wm.gold, 0, 0.24, 0, h);
        cube(0.05, 1.0, 0.16, Wm.metal, 0, 0.78, 0, h);
        cube(0.05, 0.12, 0.08, Wm.metal, 0, 1.34, -0.03, h);
      } else if (type === "fan") {
        cube(0.05, 0.35, 0.05, Wm.gold, 0, 0.1, 0, h);
        for (let i = -3; i <= 3; i++) {
          const f = cube(0.04, 0.5 - Math.abs(i) * 0.04, 0.09, Wm.white, 0, 0.28 + Math.cos(i * 0.2) * 0.22, Math.sin(i * 0.2) * 0.22, h);
          f.rotation.x = i * 0.2;
        }
      } else if (type === "bow") {
        for (let i = -6; i <= 6; i++) cube(0.07, 0.15, 0.07, Wm.wood, 0.42 * Math.cos((i / 6) * 1.2) - 0.25, 0.15 + i * 0.075, 0, h);
        cube(0.015, 0.95, 0.015, Wm.white, -0.12, 0.15, 0, h);
      }
    }
    if (type !== "fist") glowEdge(h, 0xffd84a);
    if (type === "fist" && !u.blk) {
      add(h, box(0.21, 0.13, 0.21, 0x8b5a2b), 0, -0.12, 0);
      add(h, box(0.19, 0.17, 0.19, 0xf1c9a0), 0, -0.27, 0);
    }
    if (type === "blade" && !u.blk) {
      add(h, box(0.06, 0.25, 0.06, 0x3a2a14), 0.04, -0.22, 0.1);
      add(h, box(0.07, 0.05, 0.24, 0xe9c46a), 0.04, -0.08, 0.1);
      add(h, box(0.04, 0.95, 0.15, 0xd8dde2), 0.04, 0.42, 0.1);
    }
    if (type === "spear" && !u.blk) {
      add(h, box(0.06, 1.8, 0.06, 0x6b4a2b), 0.06, 0.4, 0.1);
      add(h, box(0.08, 0.32, 0.12, 0xcfd6dc), 0.06, 1.45, 0.1);
    }
    if (type === "bow" && !u.blk) {
      const arc = new T.Mesh(new T.TorusGeometry(0.5, 0.035, 6, 16, Math.PI), M(0x6b3f1f));
      arc.rotation.z = -Math.PI / 2;
      arc.castShadow = true;
      add(h, arc, 0.12, 0.15, 0.12);
      add(h, box(0.015, 1, 0.015, 0xeeeeee), 0.12, 0.15, 0.12);
    }
    if (type === "fan" && !u.blk) {
      add(h, box(0.05, 0.3, 0.05, 0x6b4a2b), 0.04, -0.25, 0.1);
      const f = new T.Mesh(new T.CircleGeometry(0.4, 12, 0, Math.PI), new T.MeshLambertMaterial({ color: 0xf4ead2, side: T.DoubleSide }));
      f.rotation.y = Math.PI / 2;
      add(h, f, 0.04, -0.1, 0.1);
    }
    u.mats = [];
    u.rider.traverse((o) => {
      if (o.material) u.mats.push(o.material);
    });
  }

  // 依目前狀態擺位置、裝備、光圈；instant＝不播移動動畫
  function layout(g, instant) {
    if (!W3) return;
    const heroes = g.heroes || [];
    heroes.forEach((h) => {
      if (!W3.figs[h.id]) makeFig(g, h);
    });
    const cellOf = (h) => (h.cell === null || h.cell === undefined ? W3.figs[h.id].userData.lastCell || 0 : h.cell);
    const used = new Set(heroes.filter((h) => h.alive).map(cellOf));
    W3.tiles.forEach((t, i) => t.userData.mats.forEach((m) => (m.opacity = t.userData.end && !used.has(i) ? 0.35 : 1)));
    const actor = g.turn && g.phase !== "final" ? g.turn.hero : null;
    heroes.forEach((h) => {
      const fig = W3.figs[h.id];
      const u = fig.userData;
      const cell = cellOf(h);
      u.lastCell = cell;
      const mates = heroes.filter((o) => o.alive && cellOf(o) === cell);
      const z = mates.length > 1 && h.alive ? (mates.indexOf(h) === 0 ? -0.5 : 0.5) : 0;
      const off = !!h.equip.offHorse;
      const defH = !!h.equip.defHorse;
      if ((off || defH) && u.hadHorse === false && !instant) horseSfx(); // 剛裝上馬
      u.hadHorse = off || defH;
      u.horse.visible = off || defH;
      u.horse.userData.dress(off && h.equip.offHorse.key, defH && h.equip.defHorse.key);
      // 馬鞍高度看是哪一種馬；Q 版沒有坐姿，腳插進馬背，多抬 0.1
      u.seat = off || defH ? u.horse.userData.seat + (u.blk ? 0 : 0.1) : 0;
      if (u.blk) u.blk.setSit(off || defH);
      u.winning = g.phase === "final" && !!g.winner && sideOf(g, g.winner) === h.side && h.alive;
      u.shield.visible = !!h.equip.armor;
      if (u.shield.userData.setKey) u.shield.userData.setKey(h.equip.armor ? h.equip.armor.key : null);
      const mu = !!(h.equip.treasure && h.equip.treasure.key === "muniu") && h.alive;
      if (mu && !u.cart.userData.glow) {
        glowEdge(u.cart, 0x4f9a3a, 0.05);
        u.cart.userData.glow = true;
      }
      if (u.cart.userData.wheels) {
        // 兩人同一格時，靠後面那位的木牛改拖在馬後面，才不會跟隔壁的馬疊在一起
        if (z < 0) u.cart.position.set(-1.6, 0, 0);
        else u.cart.position.set(-0.55, 0, h.side === "blue" ? 0.8 : -0.8);
      }
      u.cart.visible = mu;
      u.cart.userData.sacks.forEach((sk, i) => (sk.visible = i < (h.muniuCount || 0)));
      u.ring.visible = h.id === actor && h.alive;
      // 鐵索連環橫置：人物腰上綁一圈鐵鍊（12-15 試玩：只看卡片不明顯）
      if (h.chained && h.alive && !u.chain) u.chain = makeChain(fig);
      if (u.chain) u.chain.visible = !!h.chained && h.alive;
      u.motes.visible = u.ring.visible;
      buildWeapon(fig, weaponType(g, h), h.equip.weapon ? h.equip.weapon.key : "");
      if (!h.alive && u.alive) {
        u.alive = false;
        setFace(fig, "dead");
        if (u.tag) u.tag.el.style.opacity = ".35";
        // 往後倒在自己的格子上（root 已經依隊伍轉向，所以兩隊都是 +z 軸）
        tween(instant ? 0.01 : 0.8, (t) => {
          u.act.rotation.z = 1.45 * ease(t);
          u.act.position.x = -0.5 * ease(t);
          u.act.position.y = 0.1 * t;
        });
      }
      const tx = W3.tileX(cell);
      const fx = fig.position.x;
      const fz = fig.position.z;
      if (instant || !u.placed) {
        fig.position.set(tx, 0.16, z);
        u.placed = true;
      } else if (Math.abs(fx - tx) > 0.01 || Math.abs(fz - z) > 0.01) {
        if (Math.abs(fx - tx) > 0.01 && u.horse.visible) horseSfx();
        tween(0.6, (t) => {
          const e = ease(t);
          fig.position.set(lerp(fx, tx, e), 0.16 + Math.sin(t * Math.PI) * 0.25 * (fx !== tx), lerp(fz, z, e));
        });
      }
    });
    // 鏡頭：移到行動武將的斜後方
    if (actor && W3.figs[actor]) {
      const ah = heroById(g, actor);
      const s = ah && ah.side === "blue" ? 1 : -1;
      const x = W3.tileX(cellOf(ah));
      // 12-15 使用者：角色再拉近一點
      W3.wantPos.set(x - s * 5.2, 2.9, 6.2);
      W3.wantLook.set(x + s * 2.7, 1.1, -0.2);
    } else {
      W3.wantPos.set(0, 3.8, 8.4);
      W3.wantLook.set(0, 1.0, -0.3);
    }
    if (instant) {
      W3.camPos.copy(W3.wantPos);
      W3.camLook.copy(W3.wantLook);
    }
  }

  function syncScene(g, first) {
    if (!W3) return;
    const logs = g.log || [];
    const maxI = logs.length ? logs[logs.length - 1].i : 0;
    if (first) {
      layout(g, true);
      lastLogI = maxI;
      // 剛開戰：起始手牌照順序一人一張輪流發（重整後不重播）
      const start = logs.filter((l) => l.type === "draw" && /起始手牌/.test(l.text || ""));
      if (start.length && g.round <= 1 && ctxRef && ctxRef.firstTime("sx-deal-" + (g.heroes || []).map((h) => h.id + h.key).join())) {
        animQueue = animQueue.then(() => wait(0.8)).then(() => dealCards(start.map((l) => ({ hero: l.hero, n: l.n || 5 })))).catch(() => {});
      }
      return;
    }
    const fresh = logs.filter((l) => l.i > lastLogI);
    lastLogI = Math.max(lastLogI, maxI);
    layout(g, false);
    // 起始手牌：四個人的發牌合成一次輪流發
    const start = fresh.filter((l) => l.type === "draw" && /起始手牌/.test(l.text || ""));
    if (start.length) animQueue = animQueue.then(() => dealCards(start.map((l) => ({ hero: l.hero, n: l.n || 5 })))).catch(() => {});
    fresh.forEach((l) => {
      if (start.includes(l)) return;
      animQueue = animQueue.then(() => playLog(g, l)).then(swapFigs).catch(() => {});
    });
  }

  function sfx(n) {
    if (window.PG && PG.sfx) PG.sfx.play(n); // 音效只在 iPad 播（🎵 可關）
  }
  let horseAt = 0;
  function horseSfx() {
    // 一回合好幾個人同時移動時只響一次
    if (Date.now() - horseAt < 1500) return;
    horseAt = Date.now();
    sfx("sx_horse");
  }
  const flash = (fig, on) => fig.userData.mats.forEach((m) => m.emissive && m.emissive.setHex(on ? 0x991111 : 0));
  // 出殺等回應（12-14）：出殺先蓄力指著對方，等對方出閃／不出，才衝過去 → 閃開或中招
  let pend = null; // { g, aid, tid, type, mark }
  const PEND_KEEP = new Set(["respond", "pass", "judge", "skill", "info", "timing", "draw", "mod"]);
  // 語音播報（12-16 使用者第三次：再短一點）：回合開始唸「華佗的回合」，之後當回合的人出牌不唸名字
  // （「殺 張郃」「吃桃」「兵糧寸斷 張郃」）；別人出的牌才加名字（「張郃 閃」）；受傷「張郃 體力減1」；
  // 判定「判定 兵糧寸斷」→「生效／失敗」；被擋「殺 無效」；技能只唸技能名。不唸花色點數與括號；跟不上只留最新 2 句（🔊 關掉就不唸）
  const SAY_TYPES = new Set(["turn", "use", "equip", "respond", "wuxieBlock", "damage", "dying", "rescue", "recover", "death", "over", "skill", "awaken", "delayed", "info", "say"]);
  const SAY_EAT = { 桃: "吃桃", 酒: "喝酒" };
  const sayQ = [];
  let saying = false;
  function sayText(l, turnName) {
    if (!l || !l.text || !SAY_TYPES.has(l.type)) return "";
    let t = l.text
      .replace(/([♠♥♣♦])\s*(A|J|Q|K|\d+)/g, "")
      .replace(/（[^（）]*）/g, "")
      .replace(/\([^()]*\)/g, "");
    t = t.replace(/[【】]/g, "").replace(/\s+/g, " ").trim();
    const who = (n) => (n && n === turnName ? "" : n + " "); // 當回合的人不用唸名字
    if (l.type === "turn") return t.replace(/^.*?[：:]\s*/, "").replace(/\s+/g, "");
    if (l.type === "info" && l.judgeSkill) return l.ok ? `發動${l.judgeSkill}` : `${l.judgeSkill} 失敗`; // 判定類技能（12-18）
    if (l.type === "info") {
      // 只唸判定結果、被擋掉
      if (/沒有生效/.test(t)) return "失敗";
      if (/生效|劈中/.test(t)) return "生效";
      const m = t.replace(/^.*[：:]/, "").match(/^(?:黑色|紅色)?(.+?)\s*對 .+ 無效$/);
      if (m) return `${m[1]} 無效`;
      return "";
    }
    if (l.type === "delayed") {
      const m = t.match(/的判定區：(.+)$/);
      return m ? `判定 ${m[1]}` : "";
    }
    if (l.type === "damage") {
      const m = t.match(/^(.+?) 受到 (\d+) 點/);
      if (m) return `${m[1]} 體力減${m[2]}`;
    }
    if (l.type === "use") {
      const m = t.match(/^(.+?) 使用 (.+?)(?:\s*→\s*(.+))?$/);
      if (m) {
        if (SAY_EAT[m[2]]) return who(m[1]) + SAY_EAT[m[2]];
        return `${who(m[1])}${m[2]}${m[3] ? " " + m[3].replace(/、/g, "和") : ""}`.trim();
      }
    }
    if (l.type === "respond") {
      const m = t.match(/^(.+?) 打出 (.+)$/);
      if (m) return `${who(m[1])}${m[2]}`.trim();
    }
    if (l.type === "wuxie") {
      const m = t.match(/^(.+?) 打出無懈可擊/);
      if (m) return `${who(m[1])}無懈可擊`.trim();
    }
    if (l.type === "equip") {
      const m = t.match(/^(.+?) 裝備 (.+)$/);
      if (m) return `${who(m[1])}裝備 ${m[2]}`.trim();
    }
    if (l.type === "rescue") {
      const m = t.match(/^(.+?) 對 (.+?) 使用 桃/);
      if (m) return `${m[1]} 救 ${m[2]}`;
    }
    return t
      .replace(/\s*→\s*/g, "，對")
      .replace(/，體力 (\d+)\/(\d+)/g, "，剩 $1 點體力")
      .replace(/\s+/g, " ")
      .trim();
  }
  // 補給、仁德、黃天、結姻、反饋…（12-23 使用者：補給沒有語音）：這些技能只有「得到／棄置…（技能名）」的紀錄，從那裡唸技能名
  // 剛唸過同一個技能就不重複；給牌的是當回合的人，加唸給誰（「補給 呂蒙」）
  let saidSkill = { name: "", i: 0 };
  function sayMove(g, l, turnHero) {
    const nm = ((l.text || "").match(/（([^（）]+)）$/) || [])[1];
    if (!nm || !Object.values((g.defs && g.defs.skills) || {}).some((s) => s.name === nm)) return "";
    const again = saidSkill.name === nm && (l.i || 0) - saidSkill.i <= 6;
    saidSkill = { name: nm, i: l.i || 0 };
    if (again) return "";
    const to = l.type === "gain" && turnHero && l.from === turnHero.id && l.hero !== l.from ? heroById(g, l.hero) : null;
    return nm + (to ? ` ${heroName(g, to.key)}` : "");
  }
  function sayCard(g, l) {
    if (!ctxRef || !ctxRef.speech || !ctxRef.state || !ctxRef.state.room || !ctxRef.state.room.voice) {
      sayQ.length = 0;
      return;
    }
    let t;
    const th = g.turn && g.turn.hero ? heroById(g, g.turn.hero) : null;
    const tn = th ? heroName(g, th.key) : "";
    if (l.type === "skill" && l.hero && l.skill && g.defs && g.defs.skills[l.skill]) {
      const h = heroById(g, l.hero);
      const hn = h ? heroName(g, h.key) : "";
      t = `${hn && hn !== tn ? hn + " " : ""}${g.defs.skills[l.skill].name}`;
      saidSkill = { name: g.defs.skills[l.skill].name, i: l.i || 0 };
    } else if (l.type === "gain" || l.type === "discard") t = sayMove(g, l, th);
    else t = sayText(l, tn);
    if (!t) return;
    sayQ.push(t);
    if (sayQ.length > 2) sayQ.splice(0, sayQ.length - 2);
    sayNext();
  }
  function sayNext() {
    if (saying || !sayQ.length || !ctxRef || !ctxRef.speech) return;
    saying = true;
    const t = sayQ.shift();
    ctxRef.speech.speak(t, () => {
      saying = false;
      setTimeout(sayNext, 60);
    });
  }
  async function playLog(g, l) {
    if (!W3) return;
    sayCard(g, l);
    const F = W3.figs;
    const fig = l.hero && F[l.hero];
    // 判定：放在牌桌上（12-23）
    if (jd && !(l.type === "judge" || (l.type === "info" && l.hero === jd.hero) || (l.type === "respond" && l.hero === jd.hero && /八卦/.test(l.text || "")) || (l.type === "skill" && /代替判定牌/.test(l.text || "")))) await closeJudge();
    if (l.type === "delayed" && /的判定區：/.test(l.text || "")) {
      // 樂不思蜀…：問無懈的牌桌已經把這張牌放在桌上了，等判定牌翻出來再接著放
      sfx("sx_judge");
      return wait(0.6);
    }
    if (l.type === "judge") return judgeThrow(g, l);
    if (l.type === "show") return showCard(g, l);
    if (jd && l.hero === jd.hero && (l.type === "info" || l.type === "respond")) {
      judgeStamp(!/沒有|不是|失敗/.test(l.text || ""), l.text);
      await wait(1.4);
      await closeJudge();
      if (l.type === "info") return;
    }
    if (pend) {
      const hit = l.type === "damage" && l.hero === pend.tid;
      const miss = l.type === "dodged" && l.hero === pend.tid;
      if (hit || miss) {
        const p = pend;
        pend = null;
        return strike(p, () => (hit ? hurtAnim(F[p.tid], l) : dodgeAnim(F[p.tid])));
      }
      if (l.type === "respond" && l.need === "shan" && l.hero === pend.tid) {
        label("pop blk", "閃", fig, 2.2, 1.1);
        sfx("sx_block");
        return wait(0.25);
      }
      if (!PEND_KEEP.has(l.type)) {
        const p = pend;
        pend = null;
        await strike(p, null);
      }
    }
    if (l.type === "use" && fig) {
      const sha = /^sha/.test(l.key || "");
      const target = (l.targets || [])[0];
      if (sha && target && F[target]) return windup(g, l.hero, target);
      const name = cardDef(g, l.key).name;
      if (name) label("pop info", name, fig, 2.5, 1.2);
      aimFlash((l.targets || []).filter((x) => x !== l.hero), 1.6);
      const ty = cardDef(g, l.key).type;
      if (ty === "trick" || ty === "delay") sfx("sx_spell");
      const fu = fig.userData;
      if (fu.blk) {
        fu.P.act = "cast";
        await tween(0.4, (t) => (fu.P.k = Math.sin(t * Math.PI)));
        fu.P.act = null;
      } else await tween(0.3, (t) => (fu.wp.rotation.z = -0.8 * Math.sin(t * Math.PI)));
      return wait(0.15);
    }
    if (!fig) return;
    if (l.type === "draw") return dealCards([{ hero: l.hero, n: l.n || 1 }]);
    if (l.type === "wuxieBlock") {
      // 12-20：「🛡 無懈可擊」標籤改成戰場左邊的牌桌蓋章，這裡只留音效
      sfx("sx_block");
      return wait(0.6);
    }
    if (l.type === "huashen") return dealCards([{ hero: l.hero, n: l.n || 1 }], "hs"); // 左慈抽化身：武將牌背飛過去
    if (l.type === "damage") {
      if (l.fx === "huogong") return firePillar(fig, l);
      await hurtAnim(fig, l);
      return wait(0.1);
    }
    if (l.type === "dodged" || (l.type === "respond" && l.need === "shan")) return dodgeAnim(fig);
    if (l.type === "respond" && l.need === "sha") return void label("pop info", "殺", fig, 2.3, 1);
    if (l.type === "recover") sfx("sx_heal");
    if (l.type === "equip") sfx("sx_equip");
    if (l.type === "skill") sfx("sx_spell");
    if (l.type === "dying") sfx("sx_dying");
    if (l.type === "death") sfx("sx_death");
    if (l.type === "recover") return void label("pop heal", `+${l.n || 1}♥`, fig, 2.2, 1.3);
    if (l.type === "equip") return void label("pop info", "裝備 " + ((l.text.match(/【(.+?)】/) || [])[1] || ""), fig, 2.5, 1.3);
    if (l.type === "skill") return void label("pop info", "【" + ((l.text.match(/^(.+?)：/) || [])[1] || "技能") + "】", fig, 2.6, 1.3);
    if (l.type === "dying") return void label("pop dmg", "瀕死", fig, 2.6, 1.4);
    if (l.type === "death") return wait(0.6);
  }

  // 中招：閃紅、扣血字、往後彈
  async function hurtAnim(fig, l) {
    if (!fig) return;
    flash(fig, true);
    sfx("sx_hurt");
    setFace(fig, "hurt", 900);
    setTimeout(() => flash(fig, false), 220);
    label("pop dmg", `-${l.n || 1}${l.element === "fire" ? "🔥" : l.element === "thunder" ? "⚡" : ""}`, fig, 2.2, 1.2);
    const u = fig.userData;
    if (u.blk) tween(0.75, (t) => (u.P.hurt = t < 0.15 ? ease(t / 0.15) : 1 - ease((t - 0.15) / 0.85)));
    await tween(0.45, (t) => (u.act.position.x = -0.6 * Math.sin(t * Math.PI)));
  }
  // 火攻成功（12-26 使用者）：目標腳下竄出火柱，竄到最高時扣血；鏡頭稍微看過去
  async function firePillar(fig, l) {
    const fire = W3.fire;
    const cam = W3.cam;
    const look = W3.wantLook.clone();
    const mats = fig.userData.mats.filter((m) => m.emissive);
    fire.root.position.copy(fig.position);
    fire.root.scale.setScalar(1 + fig.userData.seat * 0.15); // 騎馬的人比較高
    fire.root.visible = true;
    W3.wantLook.lerp(fig.position, 0.45);
    W3.wantLook.y = look.y + 0.35;
    sfx("sx_fire");
    let hurt = null;
    await tween(FIRE.FIRE_SEC, (t) => {
      const s = t * FIRE.FIRE_SEC;
      fire.set(s, cam);
      if (!hurt && s >= 0.42) {
        hurt = hurtAnim(fig, l);
        const dmg = W3.labels[W3.labels.length - 1];
        if (dmg && dmg.el.classList.contains("dmg")) dmg.el.classList.add("onfire"); // 紅字疊在火上看不清楚，改白字
      }
      const k = s < 0.65 ? 0 : Math.max(0, 1 - Math.max(0, s - 1.2) / 0.6) * (0.75 + 0.25 * Math.sin(s * 31));
      if (s >= 0.65) mats.forEach((m) => m.emissive.setRGB(0.42 * k, 0.12 * k, 0)); // 被火光照亮
    });
    mats.forEach((m) => m.emissive.setHex(0));
    fire.root.visible = false;
    if (W3) W3.wantLook.copy(look);
    await hurt;
  }

  // 閃開：舉盾、側身往後讓
  async function dodgeAnim(fig) {
    if (!fig) return;
    label("pop blk", "閃", fig, 2.2, 1.1);
    sfx("sx_block");
    setFace(fig, "angry", 700);
    const u = fig.userData;
    const sv = u.shield.visible;
    if (!u.blk) u.shield.visible = true; // Q 版閃的時候舉盾；方塊人的防具是穿在身上的
    await tween(0.45, (t) => {
      u.act.position.x = -0.35 * Math.sin(t * Math.PI);
      if (u.blk) u.P.dodge = Math.sin(t * Math.PI);
      else u.rider.rotation.z = 0.25 * Math.sin(t * Math.PI);
    });
    u.shield.visible = sv;
  }

  // 出殺第一段：蓄力（後仰／舉兵器／拉弓）停著，對方頭上掛「殺」等回應
  async function windup(g, aid, tid) {
    const F = W3.figs;
    const a = F[aid].userData;
    const ah = heroById(g, aid);
    const type = ah ? weaponType(g, ah) : "fist";
    setFace(F[aid], "angry", 2500);
    const mark = label("pop aim", "殺", F[tid], 2.6, Infinity);
    aimOn(tid, true);
    pend = { g, aid, tid, type, mark };
    if (a.blk) {
      a.P.act = type;
      a.P.k = 0;
      await tween(0.4, (t) => (a.P.a = ease(t)));
    } else if (type === "bow") await tween(0.4, (t) => (a.rider.rotation.z = 0.12 * t));
    return wait(0.1);
  }

  // 出殺第二段：衝過去（遠程就射出去）出手；打到的瞬間播對方的反應（閃開／中招／null＝沒反應）
  async function strike(p, react) {
    const T = THREE;
    const F = W3.figs;
    if (p.mark) p.mark.life = p.mark.age + 0.01;
    setTimeout(() => aimOn(p.tid, false), 700);
    const af = F[p.aid];
    const tf = F[p.tid];
    if (!af || !tf) return react ? react() : undefined;
    const a = af.userData;
    const ah = heroById(p.g, p.aid);
    const th = heroById(p.g, p.tid);
    const type = p.type;
    const s = a.side === "blue" ? 1 : -1;
    const dist = Math.abs((ah ? ah.cell : 0) - (th ? th.cell : 0)) || 1;
    const wp = a.wp;
    let reacted = null;
    const fire = () => (reacted = reacted || (react ? react() : Promise.resolve()));
    sfx(type === "bow" ? "sx_arrow" : type === "fan" ? "sx_magic" : "sx_slash");
    if (type === "bow" || type === "fan") {
      if (a.blk) {
        a.P.act = type;
        a.P.a = 1;
        await tween(0.14, (t) => {
          a.P.k = t;
          a.P.a = 1 - t;
        });
      } else if (type === "fan") await tween(0.45, (t) => (wp.rotation.z = -0.9 * Math.sin(t * Math.PI * 2)));
      const m = new T.Group();
      const nu = type === "bow" && ah && ah.equip.weapon && ah.equip.weapon.key === "zhuge"; // 諸葛連弩：一次連射三支短弩箭、比較平
      if (nu) {
        [[0, 0, 0], [-0.45, 0.07, 0.05], [-0.9, -0.05, -0.05]].forEach(([x, y, z]) => {
          W3.add(m, W3.box(0.42, 0.03, 0.03, 0x6b4a2b), x, y, z);
          W3.add(m, W3.box(0.1, 0.07, 0.07, 0xcfd6dc), x + 0.24, y, z);
        });
      } else if (type === "bow") {
        W3.add(m, W3.box(0.7, 0.035, 0.035, 0x6b4a2b), 0, 0, 0);
        W3.add(m, W3.box(0.13, 0.08, 0.08, 0xcfd6dc), 0.38, 0, 0);
      } else if (a.blk) {
        const c = new T.Mesh(new T.BoxGeometry(0.3, 0.3, 0.3), new T.MeshBasicMaterial({ color: 0xfff1b0 }));
        c.add(new T.Mesh(new T.BoxGeometry(0.55, 0.55, 0.55), new T.MeshBasicMaterial({ color: 0x9fd8ff, transparent: true, opacity: 0.45, depthWrite: false })));
        m.add(c);
      } else {
        m.add(new T.Mesh(new T.SphereGeometry(0.15, 12, 8), new T.MeshBasicMaterial({ color: 0xfff1b0 })));
        m.add(new T.Mesh(new T.SphereGeometry(0.28, 12, 8), new T.MeshBasicMaterial({ color: 0xffb347, transparent: true, opacity: 0.35, depthWrite: false })));
      }
      const from = new T.Vector3();
      const to = new T.Vector3();
      const v = new T.Vector3();
      const q = new T.Vector3();
      const X = new T.Vector3(1, 0, 0);
      af.getWorldPosition(from);
      from.x += s * 0.5;
      from.y += 1.1 + a.seat;
      tf.getWorldPosition(to);
      to.y += 1 + tf.userData.seat;
      const peak = nu ? 0.25 + dist * 0.08 : type === "bow" ? 0.8 + dist * 0.25 : 0.35;
      const at = (t, o) => {
        o.lerpVectors(from, to, t);
        o.y += Math.sin(t * Math.PI) * peak;
        return o;
      };
      W3.scene.add(m);
      const look = W3.wantLook.clone();
      await tween(0.35 + dist * 0.12, (t) => {
        if (t > 0.72) fire(); // 快到的時候對方開始閃／被打中
        at(t, v);
        at(Math.min(1, t + 0.02), q);
        m.position.copy(v);
        if (type === "fan" && a.blk) m.rotation.set(t * 8, t * 5, 0);
        if (type === "bow") {
          q.sub(v);
          if (q.lengthSq() > 1e-6) m.quaternion.setFromUnitVectors(X, q.normalize());
        }
        W3.wantLook.copy(v);
      });
      W3.scene.remove(m);
      W3.wantLook.copy(look);
      fire();
      if (a.blk) {
        await tween(0.3, (t) => (a.P.k = 1 - ease(t)));
        a.P.act = null;
      } else
        await tween(0.25, (t) => {
          a.rider.rotation.z *= 1 - t;
          wp.position.x = lerp(wp.position.x, 0.1, t);
          wp.rotation.z *= 1 - t;
        });
      await reacted;
      return wait(0.2);
    }
    const dash = Math.max(0.2, dist * W3.STEP - { fist: 0.8, blade: 1.1, spear: a.blk ? 2.0 : 1.7 }[type]);
    if (a.blk) {
      // 方塊人：帶著蓄力姿勢衝過去 → 出手（刺、劈、出拳），出手的同時對方閃／中招 → 收招退回
      const P = a.P;
      P.act = type;
      P.a = 1;
      await tween(0.3, (t) => (a.act.position.x = dash * ease(t)));
      fire();
      await tween(0.14, (t) => {
        P.k = ease(t);
        P.a = 1 - ease(t);
      });
      await wait(0.22);
      await tween(0.32, (t) => {
        P.k = 1 - ease(t);
        a.act.position.x = dash * (1 - ease(t));
      });
      P.act = null;
      await reacted;
      return;
    }
    await tween(0.25, (t) => (a.act.position.x = dash * ease(t)));
    fire();
    if (type === "fist") await tween(0.12, (t) => (wp.position.x = 0.1 + 0.35 * t));
    if (type === "blade") await tween(0.18, (t) => (wp.rotation.z = -1.5 * t));
    if (type === "spear") {
      await tween(0.15, (t) => (wp.rotation.z = -1.57 * t));
      await tween(0.12, (t) => (wp.position.x = 0.1 + 0.6 * t));
    }
    await tween(0.2, (t) => {
      wp.rotation.z = lerp(wp.rotation.z, 0, t);
      wp.position.x = lerp(wp.position.x, 0.1, t);
    });
    wp.rotation.z = 0;
    wp.position.x = 0.1;
    await tween(0.3, (t) => (a.act.position.x = dash * (1 - ease(t))));
    await reacted;
  }

  // 目標圈：被殺、錦囊指到的人腳下亮紅色虛線圈（可疊加：殺等回應、無懈、出牌時各自開關）
  function aimOn(id, on) {
    const f = W3 && id && W3.figs[id];
    if (f) f.userData.aimN = Math.max(0, f.userData.aimN + (on ? 1 : -1));
  }
  function aimFlash(ids, sec) {
    (ids || []).forEach((id) => aimOn(id, true));
    setTimeout(() => (ids || []).forEach((id) => aimOn(id, false)), sec * 1000);
  }

  // 等無懈可擊時：被這張錦囊指到的人頭上掛「無懈？」，大家知道是在擋誰的
  function waitTag(w) {
    if (w.kind === "respond") return `⏳ 出${w.need === "shan" ? "閃" : w.need === "tao" ? "桃" : "殺"}？`;
    if (w.kind === "discard") return "⏳ 棄牌中";
    return `⏳ ${w.topic || KIND_NAME[w.kind] || "選擇"}`;
  }
  // 在等誰／無懈：寫在名牌上（另外浮一個標籤會被上方「第 N 輪」擋住；12-15）
  function tagNote(id, kind, text) {
    const fig = id && W3 && W3.figs[id];
    const L = fig && fig.userData.tag;
    if (!L) return;
    const n = fig.userData.notes || (fig.userData.notes = { name: L.el.textContent });
    n[kind] = text;
    const note = n.wait || n.wx;
    L.el.innerHTML = PG.esc(n.name) + (note ? ` <i>${PG.esc(note)}</i>` : "");
    L.el.classList.toggle("on", !!note);
  }
  function waitMark(id, text) {
    if (!W3) return;
    const key = id ? id + "|" + text : null;
    if (W3.wm && W3.wm.key === key) return;
    if (W3.wm) tagNote(W3.wm.id, "wait", "");
    W3.wm = id && W3.figs[id] ? { key, id } : null;
    if (W3.wm) tagNote(id, "wait", text);
  }
  function wxMark(id) {
    if (!W3) return;
    if (W3.wx && W3.wx.id === id) return;
    if (W3.wx) {
      tagNote(W3.wx.id, "wx", "");
      aimOn(W3.wx.id, false);
    }
    W3.wx = null;
    if (id && W3.figs[id]) {
      W3.wx = { id };
      tagNote(id, "wx", "🛡 無懈？");
      aimOn(id, true);
    }
  }

  // ================= 發牌（12-14）：牌從戰場上方的牌堆一張張飛向武將；多人時輪流發 =================
  function dealCards(list, cls) {
    const ov = document.getElementById("sxOv");
    if (!ov || !W3) return Promise.resolve();
    const deck = document.createElement("div");
    deck.className = "sx-deck";
    ov.appendChild(deck);
    const x0 = W3.field.clientWidth / 2;
    const y0 = 70;
    deck.style.left = x0 + "px";
    deck.style.top = y0 + "px";
    const order = [];
    const rem = list.map((x) => ({ hero: x.hero, n: x.n }));
    while (rem.some((x) => x.n > 0)) rem.forEach((x) => x.n-- > 0 && order.push(x.hero));
    const one = (hid, k) =>
      new Promise((res) =>
        setTimeout(() => {
          const p = W3 && figScreen(W3.figs[hid]);
          if (!p) return res();
          if (k % 2 === 0) sfx("sx_draw");
          const c = document.createElement("div");
          c.className = "sx-dealt" + (cls ? " " + cls : "");
          c.style.left = x0 + "px";
          c.style.top = y0 + "px";
          ov.appendChild(c);
          const dx = p.x - x0;
          const dy = p.y - y0;
          const spin = dx > 0 ? 200 : -200;
          const an = c.animate(
            [
              { transform: "translate(-50%, -50%) rotate(0deg)", opacity: 1 },
              { transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) rotate(${spin}deg) scale(.55)`, opacity: 1, offset: 0.8 },
              { transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy + 10}px)) rotate(${spin}deg) scale(.4)`, opacity: 0 },
            ],
            { duration: cls ? 900 : 560, easing: "cubic-bezier(.25,.6,.35,1)" }
          );
          an.onfinish = () => {
            c.remove();
            res();
          };
        }, k * (cls ? 380 : 110))
      );
    return Promise.all(order.map(one)).then(() => {
      deck.classList.add("out");
      setTimeout(() => deck.remove(), 300);
    });
  }

  // ================= 判定：1 秒後把判定牌丟上去；多判就多丟（12-14；12-23 起放在牌桌）=================
  let jd = null; // { el, hero, reason, n }
  function figScreen(fig) {
    const field = W3 && W3.field;
    if (!fig || !field) return null;
    const v = new THREE.Vector3();
    fig.getWorldPosition(v);
    v.y += 1.2;
    v.project(W3.cam);
    return { x: ((v.x + 1) / 2) * field.clientWidth, y: ((1 - v.y) / 2) * field.clientHeight };
  }
  // 12-23 使用者：判定不再亮在畫面中間，全部放到牌桌（左邊武將卡和戰場交界那塊）：判定的牌／技能在下、判定牌壓上去、蓋章
  const cardKeyOf = (g, name) => Object.keys((g.defs && g.defs.cards) || {}).find((k) => g.defs.cards[k].name === name) || null;
  async function judgeOpen(g, l, reason, title) {
    const battle = document.querySelector(".sx-battle");
    if (!W3 || !battle) return;
    if (jd) await closeJudge();
    const key = cardKeyOf(g, reason);
    const h = heroById(g, l.hero);
    const hd = h ? heroDef(g, h.key) : null;
    const base = key
      ? tbCard(g, key, null, null, 0, true)
      : `<div class="tc base jsk"><b>${esc(reason || "判定")}</b><div class="pic" ${hd && hd.img ? `style="background-image:url('${esc(hd.img)}')"` : ""}></div></div>`;
    const el = document.createElement("div");
    el.className = "sx-tbl ipad jdt";
    el.innerHTML = `<div class="stk">${base}</div><div class="tx"><div class="hd">${h ? `<b class="${h.side}">${esc(heroName(g, h.key))}</b> ` : ""}${esc(title || "的判定")}</div><div class="now"></div></div>`;
    battle.appendChild(el);
    placeTable(el, battle);
    jd = { el, hero: l.hero, reason, n: 0 };
    if (gRef) tableIn(gRef); // 判定時先收起別的牌桌，結束再放回來
    sfx("sx_judge");
    await wait(title ? 0.5 : 1.1); // 12-16 使用者：判定放慢
  }
  async function judgeThrow(g, l) {
    if (!jd || jd.hero !== l.hero || jd.reason !== l.reason) await judgeOpen(g, l, l.reason);
    if (jd) await judgeDrop(g, l, jd.n ? "改判" : "判定牌");
  }
  async function judgeDrop(g, l, tag) {
    const m = (l.text || "").match(/【([^】]+)】\s*([♠♥♣♦])\s*(\S+)\s*$/);
    const box = document.createElement("div");
    box.innerHTML = tbCard(g, (m && cardKeyOf(g, m[1])) || "", null, tag, jd.n, false, m ? m[2] + m[3] : "");
    const c = box.firstElementChild;
    c.classList.add("drop");
    jd.el.querySelector(".stk").appendChild(c);
    jd.n++;
    jd.at = Date.now();
    sfx("sx_draw");
    await wait(1.2);
  }
  // 亮牌：火攻本來就在牌桌上（不重複亮）；蠱惑質疑翻牌也放牌桌
  async function showCard(g, l) {
    if (jd) await closeJudge();
    if (!/^蠱惑/.test(l.text || "")) {
      sfx("sx_draw");
      return wait(1.2);
    }
    await judgeOpen(g, l, "蠱惑", "亮出這張牌");
    if (!jd) return;
    await judgeDrop(g, l, "翻開");
    await wait(1.6);
    await closeJudge();
  }
  function judgeStamp(ok, text) {
    if (!jd || jd.el.querySelector(".stamp")) return;
    const s = document.createElement("div");
    s.className = "stamp " + (ok ? "ng" : "dodge");
    s.textContent = ok ? "生效" : "失效";
    jd.el.querySelector(".stk").appendChild(s);
    jd.el.querySelector(".now").textContent = text || "";
  }
  async function closeJudge() {
    const j = jd;
    if (!j) return;
    // 判定牌至少亮 2.2 秒才收（12-16 使用者：判定牌一出現馬上就消失）
    if (j.at && Date.now() - j.at < 2200) await sleep((2200 - (Date.now() - j.at)) / 1000);
    if (jd === j) jd = null;
    j.el.classList.add("out");
    setTimeout(() => j.el.remove(), 300);
    if (gRef) tableIn(gRef);
  }

  // ================= enter／update =================
  function enter(g, ctx) {
    ctxRef = ctx;
    gRef = g;
    const root = document.querySelector(".sx-screen");
    if (!root) return;
    if (g.phase === "toss") {
      tossPick = null;
      tossAnim = null;
      bindToss(root);
    }
    const rv = root.querySelector(".sx-reveal");
    if (rv) {
      setTimeout(() => rv.classList.add("out"), 3100);
      setTimeout(() => rv.remove(), 3600);
    }
    transition(g, root, !!rv);
    if (g.phase !== "battle" && g.phase !== "final") {
      disposeScene();
      earlyLoad(g);
      sndTurn = null;
      sndWin = false;
    }
  }

  function update(g, ctx) {
    ctxRef = ctx;
    gRef = g;
    if (g.phase === "battle" || g.phase === "final") {
      updateBattle(g, ctx);
      tableIn(g);
    } else if (tossAnim && !tossAnim.done && g.phase !== "toss" && g.toss) {
      if (!tossAnim.revealing) {
        tossAnim.revealing = true;
        tossReveal2(g).catch(() => tossDone(g));
      }
    } else {
      const sc = document.querySelector(".sx-screen .sx-scroll");
      ghost = sc ? sc.cloneNode(true) : null; // 下一幕換場時拿來飛出去
    }
  }


  // ================= 牌桌（12-20 使用者，和手機同一套）：放在戰場和左邊武將卡的交界，直接蓋上去，戰場和卡片都不會擋太多 =================
  const TB_HOLD = 1300;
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
    const off = isBase ? 0 : 38 + Math.min(i, 5) * 12;
    return `<div class="tc k-${kind} ${isBase ? "base" : "on"}" style="--r:${rot}deg;--x:${off}px;--y:${isBase ? 0 : 20 + Math.min(i, 5) * 5}px">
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
      const side = (pid) => {
        const s = (g.sides || []).find((x) => x.id === pid);
        return s ? sideName(s.side) : "";
      };
      if (w.kind === "wuxie") wait = `⏳ 等${left.length > 1 ? "雙方" : side(left[0])}決定要不要無懈`;
      else if (w.kind === "respond" && w.hero) wait = `⏳ 等 ${nm(w.hero)} 出${w.need === "shan" ? "閃" : "殺"}`;
      else if (w.kind === "rescue") wait = `⏳ 等${left.length > 1 ? "雙方" : side(left[0])}決定要不要救`;
      else if (w.hero) wait = `⏳ 等 ${nm(w.hero)}`;
    }
    return `<div class="hd">${head}</div>${now ? `<div class="now">${now}</div>` : ""}${wait ? `<div class="wt">${wait}</div>` : ""}`;
  }
  function tableIn(g) {
    clearTimeout(tb.timer);
    let t = g.phase === "battle" ? g.table : null;
    const now = Date.now();
    // 樂不思蜀、兵糧、閃電沒被無懈擋下：接著就判定，不先蓋「生效」（還沒判定，會看錯）
    if (t && t.kind === "wuxie" && !t.by && !t.aoe && !t.wugu && t.result === "ok") t = null;
    // 判定正在牌桌上演：別的先收起來，演完 closeJudge 再放回來（已經看過結果的不重播）
    if (jd) {
      const seen = !!(t && t.result && t.id === tb.id && tb.result);
      if (tb.el) tb.el.remove();
      tb = { init: true, id: seen ? t.id : null, n: 0, result: seen ? t.result : null, at: 0, el: null, timer: null };
      return;
    }
    // 剛進畫面：已經結束的那一疊不補播
    if (!tb.init) {
      tb.init = true;
      if (t && t.result) {
        tb.id = t.id;
        tb.result = t.result;
        return;
      }
    }
    if (tb.id !== null && tb.result && (!t || t.id !== tb.id) && now - tb.at < TB_HOLD) {
      tb.timer = setTimeout(() => gRef && tableIn(gRef), TB_HOLD - (now - tb.at) + 20);
      return;
    }
    if (!t || (t.result && t.id === tb.id && tb.result && now - tb.at >= TB_HOLD)) {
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
    // 每壓一張無懈「啪」一聲（語音照 12-16 只在最後唸「無懈可擊，擋下○○」）
    if (added > 0 && t.kind === "wuxie") sfx("sx_block");
  }
  // 左緣壓在武將卡欄上約 1/3，其餘在戰場上；垂直置中
  function placeTable(el, battle) {
    const left = document.getElementById("sxLeft");
    if (!left) return;
    const br = battle.getBoundingClientRect();
    const lr = left.getBoundingClientRect();
    el.style.left = Math.max(4, lr.right - br.left - el.offsetWidth * 0.38) + "px";
    el.style.top = Math.max(4, (br.height - el.offsetHeight) / 2) + "px";
  }
  function mountTable(g, t, fresh, added) {
    const wbig = t.wugu ? document.querySelector("#sxWugu .big") : null;
    const battle = document.querySelector(".sx-battle");
    const left = document.getElementById("sxLeft");
    if (!battle || !left) return;
    let el = tb.el && tb.el.isConnected ? tb.el : null;
    const host = wbig || battle;
    if (!el || fresh || el.parentNode !== host) {
      if (el && fresh) {
        const old = el;
        old.classList.add("out");
        setTimeout(() => old.remove(), 300);
      } else if (el) el.remove();
      el = document.createElement("div");
      el.className = "sx-tbl" + (wbig ? " inbig" : " ipad");
      host.appendChild(el);
      tb.el = el;
    }
    const st = t.result ? TB_STAMP[t.result] : null;
    const loser = t.loser ? heroById(g, t.loser) : null;
    const stTxt = st ? (t.result === "lose" ? `${loser ? esc(heroName(g, loser.key)) + " " : ""}輸` : st[0]) : "";
    const cards = (wbig ? "" : tbCard(g, t.base, t.by, null, 0, true, t.face, t.kind === "rescue")) + t.items.map((x, i) => tbCard(g, x.key, x.by, x.via, i, false, x.face)).join("");
    el.innerHTML = `<div class="stk">${cards}${st ? `<div class="stamp ${st[1]}">${stTxt}</div>` : ""}</div>${wbig ? "" : `<div class="tx">${tbText(g, t)}</div>`}`;
    if (!wbig) placeTable(el, battle);
    const ons = el.querySelectorAll(".tc.on");
    if (added > 0) for (let i = ons.length - added; i < ons.length; i++) ons[i] && ons[i].classList.add("drop");
    if (fresh) el.querySelector(".tc.base") && el.querySelector(".tc.base").classList.add("fly");
  }

  // ================= 倒數聲（12-23 使用者）：剩 5 秒起每秒一聲，最後一秒高音；只有 iPad 出聲，跟 🎵 一起開關 =================
  let tickKey = "";
  function countTick() {
    const g = gRef;
    if (!g || g.paused || !g.timerDue || g.phase === "final" || !g.waiting || g.waiting.kind === "beat" || !PG.serverNow || !document.querySelector(".sx-screen")) return;
    const left = Math.ceil((g.timerDue - PG.serverNow()) / 1000);
    if (left < 1 || left > 5) return;
    const k = g.timerDue + ":" + left;
    if (k === tickKey) return;
    tickKey = k;
    sfx(left === 1 ? "sx_tick_last" : "sx_tick");
  }
  setInterval(countTick, 100);

  // ================= 背景音樂（12-14 使用者給的 Heavy_Artillery）：iPad 上小聲循環，跟 🎵 音效開關一起開關 =================
  const BGM_VOL = 0.1; // 12-16 使用者：再小聲一點（原 0.14）
  let bgm = null;
  function bgmTick() {
    const want = !!document.querySelector(".sx-screen") && !(window.PG && PG.sfx && !PG.sfx.on);
    if (!want) {
      if (bgm && !bgm.paused) bgm.pause();
      return;
    }
    if (bgm === false) return; // 沒有音樂檔（授權確認前不放上線）：不再重試
    if (!bgm) {
      bgm = new Audio("/audio/sansha-bgm.mp3");
      bgm.loop = true;
      bgm.preload = "auto";
      bgm.addEventListener("error", () => (bgm = false));
    }
    bgm.volume = BGM_VOL;
    if (bgm.paused) bgm.play().catch(() => {}); // iPad 要先點過畫面才放得出聲，下一次再試
  }
  setInterval(bgmTick, 1000);
  document.addEventListener("pointerdown", () => setTimeout(bgmTick, 0), true);

  // ================= 換幕過場：舊畫面飛出、新畫面飛入（照設計檔 heroEnter／popIn／flipReveal，12-14）=================
  let shownPhase = null;
  let shownStep = -1;
  let shownPool = null;
  let ghost = null;
  function transition(g, root, revealing) {
    const ph = g.phase === "final" ? "battle" : g.phase;
    const step = g.phase === "draft" ? g.draft.step : -1;
    const sc = root.querySelector(".sx-scroll");
    if (ph !== shownPhase) {
      const out = ghost && shownPhase ? flyOut(root, ghost) : false;
      if (sc && !(ph === "battle" && shownPhase === "battle")) flyIn(sc, revealing ? 3.3 : out ? 0.35 : 0);
    } else if (ph === "draft" && step !== shownStep && shownPool) flyPicks(root, g, shownPool, ghost);
    shownPhase = ph;
    shownStep = step;
    shownPool = {};
    (g.pool || []).forEach((p) => (shownPool[p.slot] = p.by || null));
    ghost = null;
  }
  function flyIn(sc, delay) {
    sc.style.setProperty("--d", delay + "s");
    const items = sc.querySelectorAll(".sx-toss .sx-token, .sx-pool .sx-hero, .sx-wait2 .sx-side, .sx-show .col");
    items.forEach((el, i) => el.style.setProperty("--i", i));
    sc.classList.add("sx-in");
    // 動畫跑完就拿掉（不然會蓋過拖兵符、點選武將的位移）
    setTimeout(() => sc.classList.remove("sx-in"), (delay + 0.9 + items.length * 0.055) * 1000);
  }
  function flyOut(root, old) {
    old.classList.add("sx-ghost");
    old.classList.remove("sx-in");
    old.querySelectorAll("[id]").forEach((el) => el.removeAttribute("id"));
    old.querySelectorAll(".sx-reveal").forEach((el) => el.remove());
    old.querySelectorAll(".sx-toss .sx-token, .sx-pool .sx-hero, .sx-wait2 .sx-side, .sx-show .col").forEach((el, i) => el.style.setProperty("--i", i));
    root.appendChild(old);
    setTimeout(() => old.remove(), 1100);
    return true;
  }
  // 輪選：剛被選走的牌從原位飛進該隊的區域
  // 12-15 照使用者的 十將輪選.html：原位的牌消失、複製一張 380ms 飛進陣營（縮小變淡），原位再淡入成「已選走」灰牌
  function flyPicks(root, g, prev, old) {
    (g.pool || []).forEach((p) => {
      if (!p.by || prev[p.slot]) return;
      const side = sideOf(g, p.by);
      const el = root.querySelector(`.sx-pool [data-slot="${p.slot}"]`);
      const zone = root.querySelector(`.sx-zone.${side}`);
      if (!el || !zone) return;
      const a = el.getBoundingClientRect();
      const b = zone.getBoundingClientRect();
      const src = (old && old.querySelector(`.sx-pool [data-slot="${p.slot}"]`)) || el; // 飛的是選之前那張（有圖的）
      const c = src.cloneNode(true);
      c.classList.remove("taken", "by-red", "by-blue", "sel");
      el.style.opacity = "0";
      setTimeout(() => {
        el.style.transition = "opacity .25s";
        el.style.opacity = "";
      }, 390);
      c.classList.add("sx-flying");
      Object.assign(c.style, { left: a.left + "px", top: a.top + "px", width: a.width + "px", height: a.height + "px", fontSize: getComputedStyle(el).fontSize });
      root.appendChild(c);
      const dx = b.left + b.width / 2 - (a.left + a.width / 2);
      const dy = b.top + b.height / 2 - (a.top + a.height / 2);
      const an = c.animate(
        [
          { transform: "none", opacity: 1 },
          { transform: `translate(${dx}px, ${dy}px) scale(.32)`, opacity: 0.2 },
        ],
        { duration: 380, easing: "cubic-bezier(0.2, 0, 0, 1)", fill: "forwards" }
      );
      an.onfinish = () => c.remove();
    });
  }

  function nextLabel(g) {
    if (g.phase === "battle" && g.waiting) return "略過等待";
    if (g.phase === "assign" || g.phase === "ready") return "代為確定";
    return null;
  }

  // ---- 點擊：輪選、長按看技能 ----
  let lpTimer = null;
  let lpFired = 0;
  document.addEventListener("pointerdown", (e) => {
    const x = e.target.closest && e.target.closest(".sx-screen [data-lp]");
    if (!x || !gRef) return;
    clearTimeout(lpTimer);
    lpTimer = setTimeout(() => {
      lpFired = Date.now();
      if (x.dataset.hero) popHeroInfo(gRef, x.dataset.hero);
      else popHero(gRef, x.dataset.lp);
    }, 480);
  });
  ["pointerup", "pointercancel"].forEach((ev) => document.addEventListener(ev, () => clearTimeout(lpTimer)));
  document.addEventListener("click", (e) => {
    const g = gRef;
    if (!g || !e.target.closest || !e.target.closest(".sx-screen")) return;
    if (Date.now() - lpFired < 500) return;
    const slot = e.target.closest("[data-slot]");
    if (slot && g.phase === "draft") {
      const cur = g.draft.seq[g.draft.step];
      const p = g.pool[Number(slot.dataset.slot)];
      if (!cur || !p || p.by) return;
      const i = dsel.indexOf(p.slot);
      if (i >= 0) dsel.splice(i, 1);
      else if (dsel.length < cur.n) {
        dsel.push(p.slot);
        sfx("sx_pick");
      }
      else if (cur.n === 1) dsel = [p.slot];
      bump();
      return;
    }
    const btn = e.target.closest("[data-sxs=draft]");
    if (btn && !btn.disabled && g.phase === "draft" && g.waiting) {
      ctxRef.cmd("game", { type: "answer", data: { askId: g.waiting.askId, slots: dsel } });
      sfx("sx_pick");
      dsel = [];
      return;
    }
    const gc = e.target.closest(".sx-gc[data-lp], .sx-hc[data-lp]");
    if (gc) {
      const hid = gc.dataset.hero || ((g.heroes || []).find((h) => h.key === gc.dataset.lp) || {}).id;
      if (hid && g.phase === "battle") popHeroInfo(g, hid);
      else popHero(g, gc.dataset.lp);
    }
  });

  PG.games["sansha:screen"] = { key, html, enter, update, nextLabel };
})();
