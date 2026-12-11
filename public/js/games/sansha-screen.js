// 殺三國：大螢幕（iPad 橫放）畫面。由 screen.js 在遊戲開始時才載入，登記到 PG.games["sansha:screen"]。
// 開局照 殺三國/設計檔/：先攻.html（拖兵符決定先後手）、122221.html（十將輪選，在 iPad 上點）；
// 戰鬥照 battle-mockup.html：左 34% 武將卡＋動作紀錄、右 66% 3D 戰場（Three.js 0.170，平台 vendor；方塊人先照用，S4 再換 Q 版）。
// 12-11 使用者決定只做中文：這個檔案不走 i18n（test/i18n.test.js 放行 sansha-*.js）。
(function () {
  const { esc } = PG;

  // ================= 共用小工具（與 sansha-play.js 相同的一段）=================
  const KD = { wei: "魏", shu: "蜀", wu: "吳", qun: "群" };
  const TYPE_NAME = { basic: "基本牌", trick: "錦囊牌", delay: "延時錦囊", weapon: "武器", armor: "防具", offHorse: "進攻馬", defHorse: "防禦馬", treasure: "寶物" };
  const PHASE_NAME = { start: "回合開始", prepare: "準備階段", judge: "判定階段", draw: "抽牌階段", play: "出牌階段", discard: "棄牌階段", finish: "結束階段" };
  const KIND_NAME = { play: "出牌", respond: "回應", wuxie: "無懈可擊", rescue: "救援", discard: "棄牌", skill: "發動技能", chooseCard: "選牌", guanxing: "觀星", assign: "設定主副將", ready: "按開始" };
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
  const cardDef = (g, key) => (g.defs && g.defs.cards[key]) || { name: key, type: "basic" };
  function popHero(g, key) {
    const d = heroDef(g, key);
    const sk = d.skills
      .map((s) => {
        const x = g.defs.skills[s] || { name: s, desc: "", tags: [] };
        return `<div class="skl"><b>${esc(x.name)}</b>${(x.tags || []).map((t) => `<span class="tg">${esc(t)}</span>`).join("")}<div>${esc(x.desc)}</div></div>`;
      })
      .join("");
    openPop(`<h3>${kd(g, key)}${esc(d.name)}<span class="sx-muted" style="font-size:.8rem">體力 ${d.hp}・${d.gender === "f" ? "女" : "男"}</span></h3>${sk}`);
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
    if (g.phase === "draft") return "draft:" + g.draft.step + ":" + (g.pool || []).map((p) => (p.by ? sideOf(g, p.by)[0] : "-")).join("") + ":" + ver;
    if (g.phase === "assign") return "assign:" + (g.waiting ? g.waiting.answered.join(",") : "");
    if (g.phase === "ready") return "ready:" + (g.waiting ? g.waiting.answered.join(",") : "");
    return "battle"; // 戰鬥＋結束：3D 場景不重建，其餘在 update 裡就地更新
  }

  function html(g, ctx) {
    ctxRef = ctx;
    gRef = g;
    let inner = "";
    if (g.phase === "toss") inner = tossHtml(g);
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
  function sendToss(card, side) {
    const g = gRef;
    if (!g || !g.waiting || g.waiting.kind !== "toss") return;
    ctxRef.cmd("game", { type: "answer", data: { askId: g.waiting.askId, card, side } });
    sfx("sx_toss");
  }
  function bindToss(root) {
    root.querySelectorAll("[data-token]").forEach((tok) => {
      let start = null;
      tok.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        tok.setPointerCapture(e.pointerId);
        start = { x: e.clientX, y: e.clientY, moved: false };
        tok.classList.add("drag");
      });
      tok.addEventListener("pointermove", (e) => {
        if (!start) return;
        const dx = e.clientX - start.x;
        const dy = e.clientY - start.y;
        if (Math.abs(dx) + Math.abs(dy) > 8) start.moved = true;
        tok.style.transform = `translate(${dx}px, ${dy}px) rotate(${dx / 40}deg)`;
        const z = zoneAt(root, e.clientX, e.clientY);
        root.querySelectorAll("[data-zone]").forEach((el) => el.classList.toggle("hot", el === z));
      });
      const end = (e) => {
        if (!start) return;
        const moved = start.moved;
        start = null;
        tok.classList.remove("drag");
        const z = zoneAt(root, e.clientX, e.clientY);
        root.querySelectorAll("[data-zone]").forEach((el) => el.classList.remove("hot"));
        if (z && moved) {
          tok.style.transform = "";
          sendToss(Number(tok.dataset.token), z.dataset.zone);
          return;
        }
        tok.style.transform = "";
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
  function zoneAt(root, x, y) {
    return [...root.querySelectorAll("[data-zone]")].find((z) => {
      const r = z.getBoundingClientRect();
      return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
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
        if (p.dark) {
          return `<div class="sx-hero dark ${by ? "taken by-" + by : ""} ${on ? "sel" : ""}" data-slot="${p.slot}"><div class="seal">暗</div><div class="nm">${by ? sideName(by) + "選走" : "未知武將"}</div></div>`;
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
      <div class="sx-foot">${turn}<button class="sx-btn main" data-sxs="draft" type="button" ${cur && dsel.length === cur.n ? "" : "disabled"}>確定選將</button></div>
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
            return `<div><b>${esc(t.name)}</b>${esc(t.desc)}</div>`;
          })
          .join("");
        return `<div class="col ${s}"><div class="pic">${pic(g, h.key)}</div><h2>${kd(g, h.key)}${esc(d.name)}</h2>
          <div class="role">${sideName(s)}・${role === "main" ? "主將（後排）" : "副將（前排）"}・體力 ${h.maxHp}</div><div class="skl">${sk}</div></div>`;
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
    return `<div class="sx-battle"><div class="sx-turn" id="sxTurn"><b>開戰</b><small></small></div>
      <section class="sx-left" id="sxLeft"></section>
      <section class="sx-field" id="sxField"><div class="sx-fieldmsg" id="sxLoad">載入 3D 戰場中…</div><div class="sx-ov" id="sxOv"></div>
        <div class="sx-waitbox" id="sxWait"></div></section>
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
  function logHtml(g) {
    const ls = (g.log || []).filter((l) => !["timing", "pass"].includes(l.type) || l.type === "pass").slice(-4).reverse();
    return `<div class="sx-log"><h3><span>最近動作</span><span>牌堆 ${g.deckCount}</span></h3>${ls.map((l) => `<p>${esc(l.text)}</p>`).join("")}</div>`;
  }
  let sndTurn = null;
  let sndWin = false;
  function updateBattle(g, ctx) {
    const left = document.getElementById("sxLeft");
    if (!left) return;
    left.innerHTML = teamHtml(g, "blue") + logHtml(g) + teamHtml(g, "red");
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
      if (w && g.phase !== "final") {
        const sides = w.to.filter((p) => !w.answered.includes(p)).map((p) => sideName(sideOf(g, p)));
        wait.style.display = "";
        wait.innerHTML = `<span>⏳ 等待 ${sides.join("、")}：${KIND_NAME[w.kind] || "選擇"}</span>${g.timerDue || g.paused ? `<span class="num" id="sxDue"></span>` : ""}`;
        const due = document.getElementById("sxDue");
        if (due) ctx.setDue(due, g);
      } else wait.style.display = "none";
    }
    const fin = document.getElementById("sxFinal");
    if (fin) {
      if (g.phase === "final" && g.winner) {
        const s = sideOf(g, g.winner);
        if (!fin.innerHTML) {
          fin.innerHTML = `<div class="sx-final"><div class="box"><div style="font-size:54px">🏆</div><h2 class="${s === "red" ? "sx-red" : "sx-blue"}">${sideName(s)}獲勝</h2>
            <div class="sx-muted" style="font-weight:800">${esc(playerOf(g, s).name || "")}・共 ${g.round} 輪</div></div></div>`;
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
  let lastLogI = 0;
  let animQueue = Promise.resolve();
  const loadThree = () => (threeLoading = threeLoading || import("/vendor/three-0.170.0.module.min.js").then((m) => (THREE = m)));

  function scene3d(g) {
    const field = document.getElementById("sxField");
    if (!field) return;
    if (!W3 || W3.field !== field) {
      disposeScene();
      loadThree()
        .then(() => {
          if (document.getElementById("sxField") !== field) return;
          buildScene(field, gRef);
          syncScene(gRef, true);
        })
        .catch((e) => {
          const l = document.getElementById("sxLoad");
          if (l) l.textContent = "3D 場景載入失敗：" + e.message;
        });
      return;
    }
    syncScene(g, false);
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
    scene.background = new T.Color(0xbfdcef);
    scene.fog = new T.Fog(0xbfdcef, 18, 44);
    const cam = new T.PerspectiveCamera(40, 1, 0.1, 100);
    // 0.155 之後燈光改物理單位：強度約 ×π 才跟示意版（r128）差不多亮
    scene.add(new T.HemisphereLight(0xfff4dd, 0x6a8a4a, 2.2));
    const sun = new T.DirectionalLight(0xffffff, 2.2);
    sun.position.set(-3, 10, 7);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.bias = -0.0008;
    sun.shadow.normalBias = 0.02;
    Object.assign(sun.shadow.camera, { left: -10, right: 10, top: 10, bottom: -10 });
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
    // 地面
    const ground = new T.Mesh(new T.PlaneGeometry(70, 70), M(0x8fb866));
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    scene.add(ground);
    const dirt = new T.Mesh(new T.PlaneGeometry(17, 3.4), M(0xb08a5a));
    dirt.rotation.x = -Math.PI / 2;
    dirt.position.y = 0.01;
    dirt.receiveShadow = true;
    scene.add(dirt);
    // 格子 0–5：藍 0–2、紅 3–5；兩端沒人時半透明
    const TILE = 1.9;
    const STEP = TILE + 0.12;
    const tileX = (i) => (i - 2.5) * STEP;
    const tiles = [];
    for (let i = 0; i < 6; i++) {
      const blue = i < 3;
      const grp = new T.Group();
      const mats = [];
      const base = box(TILE + 0.1, 0.1, TILE + 0.1, blue ? 0x23395e : 0x5e2420);
      base.position.y = 0.04;
      base.castShadow = false;
      grp.add(base);
      mats.push(base.material);
      for (let p = 0; p < 4; p++) {
        const pl = box(TILE, 0.16, TILE / 4 - 0.04, blue ? (p % 2 ? 0x6f93c8 : 0x5f84bb) : p % 2 ? 0xc8776f : 0xbb665f);
        pl.castShadow = false;
        pl.receiveShadow = false;
        pl.position.set(0, 0.08, (p - 1.5) * TILE / 4);
        grp.add(pl);
        mats.push(pl.material);
      }
      mats.forEach((m) => (m.transparent = true));
      grp.position.x = tileX(i);
      grp.userData = { mats, end: i === 0 || i === 5 };
      scene.add(grp);
      tiles.push(grp);
    }
    // 場景裝飾
    const tree = (x, z, s = 1) => {
      const grp = new T.Group();
      const t = box(0.25 * s, 0.8 * s, 0.25 * s, 0x6b4a2b);
      t.position.y = 0.4 * s;
      grp.add(t);
      const c = new T.Mesh(new T.ConeGeometry(0.7 * s, 1.5 * s, 6), M(0x4f8a3c));
      c.position.y = 1.4 * s;
      c.castShadow = true;
      grp.add(c);
      grp.position.set(x, 0, z);
      scene.add(grp);
    };
    const fence = (x, z, n = 4, r = 0) => {
      const grp = new T.Group();
      for (let i = 0; i < n; i++) add(grp, box(0.1, 0.6, 0.1, 0x7a5530), i * 0.35, 0.3, 0);
      add(grp, box(n * 0.35, 0.07, 0.06, 0x7a5530), (n - 1) * 0.175, 0.42, 0);
      grp.position.set(x, 0, z);
      grp.rotation.y = r;
      scene.add(grp);
    };
    const tent = (x, z, c) => {
      const t = new T.Mesh(new T.ConeGeometry(1, 1.3, 4), M(c));
      t.position.set(x, 0.65, z);
      t.rotation.y = Math.PI / 4;
      t.castShadow = true;
      scene.add(t);
    };
    const rock = (x, z, s) => {
      const r = new T.Mesh(new T.DodecahedronGeometry(s), M(0x9a9a92));
      r.position.set(x, s * 0.6, z);
      r.castShadow = true;
      scene.add(r);
    };
    const flag = (x, z, c) => {
      const p = box(0.06, 1.6, 0.06, 0x5a3d22);
      p.position.set(x, 0.8, z);
      scene.add(p);
      const f = box(0.5, 0.35, 0.03, c);
      f.position.set(x + 0.27, 1.4, z);
      scene.add(f);
    };
    [[-8, -5], [-6.5, -6.5], [7, -5.5], [8.5, -4], [-9, 3.5], [9.5, 3], [1, -7.5], [-2, 6.5], [3, 7]].forEach(([x, z], i) => tree(x, z, 0.9 + (i % 3) * 0.2));
    fence(-7, -2.6, 5, 0.2);
    fence(4.5, -2.7, 5, -0.15);
    fence(-7.5, 3.5, 4);
    fence(6, 3.6, 4);
    tent(-5, -4.6, 0xdfe7f2);
    tent(5.5, -4.4, 0xf2dfdc);
    // ---- S4 裝飾：營帳旗、燈籠、戰鼓、兵器架、遠山、草叢 ----
    const lantern = (x, z) => {
      add(scene, box(0.06, 1.5, 0.06, 0x5a3d22), x, 0.75, z);
      add(scene, box(0.4, 0.06, 0.06, 0x5a3d22), x + 0.17, 1.48, z);
      const l = new T.Mesh(new T.CylinderGeometry(0.16, 0.16, 0.34, 8), new T.MeshLambertMaterial({ color: 0xd8362b, emissive: 0x7a1408 }));
      l.position.set(x + 0.32, 1.22, z);
      scene.add(l);
      add(scene, box(0.2, 0.04, 0.2, 0x2b1d14), x + 0.32, 1.41, z);
      add(scene, box(0.2, 0.04, 0.2, 0x2b1d14), x + 0.32, 1.03, z);
    };
    const drum = (x, z) => {
      const d = new T.Mesh(new T.CylinderGeometry(0.42, 0.42, 0.5, 14), M(0x9e2a22));
      d.rotation.z = Math.PI / 2;
      d.position.set(x, 0.75, z);
      d.castShadow = true;
      scene.add(d);
      [-0.26, 0.26].forEach((dx) => {
        const f = new T.Mesh(new T.CylinderGeometry(0.43, 0.43, 0.04, 14), M(0xe8d9b0));
        f.rotation.z = Math.PI / 2;
        f.position.set(x + dx, 0.75, z);
        scene.add(f);
      });
      [[-0.25, -0.25], [0.25, -0.25], [-0.25, 0.25], [0.25, 0.25]].forEach(([dx, dz]) => add(scene, box(0.07, 0.6, 0.07, 0x5a3d22), x + dx, 0.3, z + dz));
    };
    const rack = (x, z, r) => {
      const grp = new T.Group();
      add(grp, box(0.08, 1.1, 0.08, 0x6b4a2b), -0.6, 0.55, 0);
      add(grp, box(0.08, 1.1, 0.08, 0x6b4a2b), 0.6, 0.55, 0);
      add(grp, box(1.3, 0.08, 0.1, 0x6b4a2b), 0, 0.95, 0);
      add(grp, box(1.3, 0.08, 0.1, 0x6b4a2b), 0, 0.35, 0);
      [-0.4, -0.1, 0.2, 0.45].forEach((dx, i) => {
        add(grp, box(0.04, 1.5, 0.04, 0x5a3d22), dx, 0.75, 0.08);
        add(grp, box(0.08, 0.22, 0.05, i % 2 ? 0xcfd6dc : 0xb03a2e), dx, 1.55, 0.08);
      });
      grp.position.set(x, 0, z);
      grp.rotation.y = r || 0;
      scene.add(grp);
    };
    const mountain = (x, z, s, c) => {
      const m = new T.Mesh(new T.ConeGeometry(4 * s, 5 * s, 5), M(c));
      m.position.set(x, 2.4 * s, z);
      scene.add(m);
      const cap = new T.Mesh(new T.ConeGeometry(1.25 * s, 1.55 * s, 5), M(0xf2f2ee));
      cap.position.set(x, 4.2 * s, z);
      scene.add(cap);
    };
    const grass = (x, z) => {
      for (let i = 0; i < 3; i++) {
        const b = new T.Mesh(new T.ConeGeometry(0.07, 0.36, 4), M(i % 2 ? 0x5f9a45 : 0x76ad52));
        b.position.set(x + (i - 1) * 0.1, 0.18, z + ((i * 7) % 3) * 0.05);
        b.rotation.z = (i - 1) * 0.25;
        scene.add(b);
      }
    };
    const tentFlag = (x, z, c) => {
      add(scene, box(0.05, 1.1, 0.05, 0x5a3d22), x, 1.55, z);
      add(scene, box(0.45, 0.3, 0.03, c), x + 0.24, 1.95, z);
    };
    tentFlag(-5, -4.6, 0x3d6fb6);
    tentFlag(5.5, -4.4, 0xb4433a);
    tent(-3.4, -5.6, 0xdfe7f2);
    tent(7.2, -6.2, 0xf2dfdc);
    lantern(-3.2, -2.3);
    lantern(2.6, -2.3);
    lantern(-7.6, -3.3);
    lantern(7.9, -3.3);
    drum(-8.2, -1.2);
    drum(8.4, -1.4);
    rack(-2.2, -4, 0.1);
    rack(3.2, -4.1, -0.1);
    mountain(-12, -20, 1.6, 0x6d8f79);
    mountain(-3, -23, 2.1, 0x5f816e);
    mountain(7, -21, 1.8, 0x6d8f79);
    mountain(15, -18, 1.4, 0x7b9b86);
    [[-6, 2.6], [-1, 2.9], [3.5, 2.8], [7.4, 2.6], [-8.5, -2], [0.5, -2.3], [-4, 5], [5, 5.5], [-0.5, -5.5], [9, -2.8]].forEach(([x, z]) => grass(x, z));
    rock(-1.5, -3.4, 0.35);
    rock(1.2, 4.6, 0.3);
    rock(7.5, 1.8, 0.45);
    flag(-6.2, -2, 0x3d6fb6);
    flag(6.2, -2, 0xb4433a);

    W3 = { alive: true, field, renderer, scene, cam, tiles, tileX, STEP, box, add, M, figs: {}, tweens: [], labels: [], actorId: null };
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
      cam.fov = w / h < 1.1 ? 50 : 40;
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
      Object.values(W3.figs).forEach((f) => {
        const u = f.userData;
        if (u.alive) u.rider.position.y = u.seat + (still ? 0 : Math.abs(Math.sin(t * 2 + u.phase)) * 0.05);
      });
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
    u.face.map = faceTex(u.key, u.look, u.female, want);
    u.face.needsUpdate = true;
    clearTimeout(u.faceT);
    if (ms && u.alive) u.faceT = setTimeout(() => setFace(fig, "normal"), ms);
  }
  function makeFig(g, h) {
    const T = THREE;
    const { box, add, M } = W3;
    const def = heroDef(g, h.key);
    const root = new T.Group();
    const act = new T.Group();
    const rider = new T.Group();
    const horse = new T.Group();
    root.add(act);
    act.add(horse, rider);
    const hb = box(1.05, 0.42, 0.46, 0x8a5a3a);
    hb.position.y = 0.56;
    horse.add(hb);
    [[0.38, 0.17], [0.38, -0.17], [-0.38, 0.17], [-0.38, -0.17]].forEach(([x, z]) => add(horse, box(0.13, 0.42, 0.13, 0x6b4229), x, 0.21, z));
    const nk = box(0.26, 0.42, 0.26, 0x8a5a3a);
    nk.position.set(0.5, 0.86, 0);
    nk.rotation.z = -0.4;
    horse.add(nk);
    add(horse, box(0.42, 0.22, 0.24, 0x8a5a3a), 0.7, 1.02, 0);
    const mane = box(0.08, 0.4, 0.06, 0xb02a20); // 紅鬃
    mane.position.set(0.42, 0.92, 0);
    mane.rotation.z = -0.4;
    horse.add(mane);
    const tail = box(0.08, 0.35, 0.08, 0x2b1a10);
    tail.position.set(-0.56, 0.55, 0);
    tail.rotation.z = 0.5;
    horse.add(tail);
    const barding = box(1.12, 0.3, 0.52, 0x8d99a6); // 馬鎧（防禦馬）
    barding.position.y = 0.62;
    horse.add(barding);
    const banner = new T.Group(); // 衝鋒旗（進攻馬）
    add(banner, box(0.04, 0.9, 0.04, 0x5a3d22), -0.4, 1.1, 0);
    add(banner, box(0.03, 0.26, 0.36, h.side === "red" ? 0xb4433a : 0x3d6fb6), -0.4, 1.42, 0.18);
    horse.add(banner);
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
    const faceMat = new T.MeshLambertMaterial({ map: faceTex(def.key, look, female, "normal"), transparent: true, alphaTest: 0.4 });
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
    const wp = new T.Group();
    wp.position.set(0.1, 0.62, h.side === "blue" ? 0.34 : -0.34);
    rider.add(wp);
    add(wp, box(0.18, 0.36, 0.18, team), 0, 0, 0);
    add(rider, box(0.18, 0.34, 0.18, team), 0.02, 0.6, h.side === "blue" ? -0.34 : 0.34); // 另一隻手
    const held = new T.Group();
    wp.add(held);
    const shield = new T.Group();
    shield.position.set(-0.34, 0.75, 0);
    rider.add(shield);
    shield.add(box(0.08, 0.6, 0.5, h.side === "blue" ? 0x2f5590 : 0x8a2e27));
    shield.add(box(0.1, 0.2, 0.2, 0xe9c46a));
    const ring = new T.Mesh(new T.RingGeometry(0.72, 0.86, 32), new T.MeshBasicMaterial({ color: 0xfff3a0, transparent: true, opacity: 0.9, depthWrite: false }));
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.19;
    ring.visible = false;
    root.add(ring);
    root.rotation.y = h.side === "blue" ? 0 : Math.PI;
    root.userData = { id: h.id, key: def.key, look, female, face: faceMat, mood: "normal", side: h.side, act, rider, horse, barding, banner, shield, wp, held, ring, mats: [], phase: Math.random() * 6, seat: 0, wtype: null, alive: true };
    W3.scene.add(root);
    W3.figs[h.id] = root;
    root.userData.tag = label("nmtag " + h.side, def.name, root, 2.25, Infinity);
    return root;
  }
  function buildWeapon(fig, type) {
    const T = THREE;
    const { box, add, M } = W3;
    const u = fig.userData;
    if (u.wtype === type) return;
    u.wtype = type;
    const h = u.held;
    while (h.children.length) h.remove(h.children[0]);
    if (type === "fist") {
      add(h, box(0.21, 0.13, 0.21, 0x8b5a2b), 0, -0.12, 0);
      add(h, box(0.19, 0.17, 0.19, 0xf1c9a0), 0, -0.27, 0);
    }
    if (type === "blade") {
      add(h, box(0.06, 0.25, 0.06, 0x3a2a14), 0.04, -0.22, 0.1);
      add(h, box(0.07, 0.05, 0.24, 0xe9c46a), 0.04, -0.08, 0.1);
      add(h, box(0.04, 0.95, 0.15, 0xd8dde2), 0.04, 0.42, 0.1);
    }
    if (type === "spear") {
      add(h, box(0.06, 1.8, 0.06, 0x6b4a2b), 0.06, 0.4, 0.1);
      add(h, box(0.08, 0.32, 0.12, 0xcfd6dc), 0.06, 1.45, 0.1);
    }
    if (type === "bow") {
      const arc = new T.Mesh(new T.TorusGeometry(0.5, 0.035, 6, 16, Math.PI), M(0x6b3f1f));
      arc.rotation.z = -Math.PI / 2;
      arc.castShadow = true;
      add(h, arc, 0.12, 0.15, 0.12);
      add(h, box(0.015, 1, 0.015, 0xeeeeee), 0.12, 0.15, 0.12);
    }
    if (type === "fan") {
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
      u.barding.visible = defH;
      u.banner.visible = off;
      u.seat = off || defH ? 0.55 : 0;
      u.shield.visible = !!h.equip.armor;
      u.ring.visible = h.id === actor && h.alive;
      buildWeapon(fig, weaponType(g, h));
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
      W3.wantPos.set(x - s * 6, 2.8, 6.2);
      W3.wantLook.set(x + s * 2.4, 0.9, -0.2);
    } else {
      W3.wantPos.set(0, 4.2, 9.5);
      W3.wantLook.set(0, 0.6, 0);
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
      return;
    }
    const fresh = logs.filter((l) => l.i > lastLogI);
    lastLogI = Math.max(lastLogI, maxI);
    layout(g, false);
    fresh.forEach((l) => {
      animQueue = animQueue.then(() => playLog(g, l)).catch(() => {});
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
  async function playLog(g, l) {
    if (!W3) return;
    const F = W3.figs;
    const fig = l.hero && F[l.hero];
    if (l.type === "use" && fig) {
      const sha = /^sha/.test(l.key || "");
      const target = (l.targets || [])[0];
      if (sha && target && F[target]) return attack(g, l.hero, target);
      const name = cardDef(g, l.key).name;
      if (name) label("pop info", name, fig, 2.5, 1.2);
      const ty = cardDef(g, l.key).type;
      if (ty === "trick" || ty === "delay") sfx("sx_spell");
      await tween(0.3, (t) => (fig.userData.wp.rotation.z = -0.8 * Math.sin(t * Math.PI)));
      return wait(0.15);
    }
    if (!fig) return;
    if (l.type === "draw") return void sfx("sx_draw");
    if (l.type === "damage") {
      flash(fig, true);
      sfx("sx_hurt");
      setFace(fig, "hurt", 900);
      setTimeout(() => flash(fig, false), 220);
      label("pop dmg", `-${l.n || 1}${l.element === "fire" ? "🔥" : l.element === "thunder" ? "⚡" : ""}`, fig, 2.2, 1.2);
      const u = fig.userData;
      const dir = u.side === "blue" ? -1 : 1;
      await tween(0.45, (t) => (u.act.position.x = 0.6 * Math.sin(t * Math.PI) * (u.side === "blue" ? -1 : -1)));
      void dir;
      return wait(0.1);
    }
    if (l.type === "dodged" || (l.type === "respond" && l.need === "shan")) {
      label("pop blk", "閃", fig, 2.2, 1.1);
      sfx("sx_block");
      setFace(fig, "angry", 700);
      const u = fig.userData;
      const sv = u.shield.visible;
      u.shield.visible = true;
      await tween(0.35, (t) => {
        u.act.position.x = -0.18 * Math.sin(t * Math.PI);
        u.rider.rotation.z = 0.25 * Math.sin(t * Math.PI);
      });
      u.shield.visible = sv;
      return;
    }
    if (l.type === "respond" && l.need === "sha") return void label("pop info", "殺", fig, 2.3, 1);
    if (l.type === "recover") sfx("sx_heal");
    if (l.type === "equip") sfx("sx_equip");
    if (l.type === "skill") sfx("sx_spell");
    if (l.type === "judge") sfx("sx_judge");
    if (l.type === "dying") sfx("sx_dying");
    if (l.type === "death") sfx("sx_death");
    if (l.type === "recover") return void label("pop heal", `+${l.n || 1}♥`, fig, 2.2, 1.3);
    if (l.type === "equip") return void label("pop info", "裝備 " + ((l.text.match(/【(.+?)】/) || [])[1] || ""), fig, 2.5, 1.3);
    if (l.type === "skill") return void label("pop info", "【" + ((l.text.match(/^(.+?)：/) || [])[1] || "技能") + "】", fig, 2.6, 1.3);
    if (l.type === "judge") return void label("pop info", "判定", fig, 2.5, 1);
    if (l.type === "dying") return void label("pop dmg", "瀕死", fig, 2.6, 1.4);
    if (l.type === "death") return wait(0.6);
  }

  // 出殺：近戰衝前、遠程射箭／光球（鏡頭跟著飛）
  async function attack(g, aid, tid) {
    const T = THREE;
    const F = W3.figs;
    const a = F[aid].userData;
    const af = F[aid];
    const tf = F[tid];
    const ah = heroById(g, aid);
    const th = heroById(g, tid);
    const type = ah ? weaponType(g, ah) : "fist";
    const s = a.side === "blue" ? 1 : -1;
    const dist = Math.abs((ah ? ah.cell : 0) - (th ? th.cell : 0)) || 1;
    const wp = a.wp;
    setFace(af, "angry", 1400);
    sfx(type === "bow" ? "sx_arrow" : type === "fan" ? "sx_magic" : "sx_slash");
    if (type === "bow" || type === "fan") {
      if (type === "bow") await tween(0.4, (t) => {
        a.rider.rotation.z = 0.12 * t;
        wp.position.x = 0.1 + 0.15 * t;
      });
      else await tween(0.45, (t) => (wp.rotation.z = -0.9 * Math.sin(t * Math.PI * 2)));
      const m = new T.Group();
      if (type === "bow") {
        W3.add(m, W3.box(0.7, 0.035, 0.035, 0x6b4a2b), 0, 0, 0);
        W3.add(m, W3.box(0.13, 0.08, 0.08, 0xcfd6dc), 0.38, 0, 0);
      } else {
        m.add(new T.Mesh(new T.SphereGeometry(0.15, 12, 8), new T.MeshBasicMaterial({ color: 0xfff1b0 })));
        m.add(new T.Mesh(new T.SphereGeometry(0.28, 12, 8), new T.MeshBasicMaterial({ color: 0xffb347, transparent: true, opacity: 0.35, depthWrite: false })));
      }
      const from = new T.Vector3();
      const to = new T.Vector3();
      const p = new T.Vector3();
      const q = new T.Vector3();
      const X = new T.Vector3(1, 0, 0);
      af.getWorldPosition(from);
      from.x += s * 0.5;
      from.y += 1.1 + a.seat;
      tf.getWorldPosition(to);
      to.y += 1 + tf.userData.seat;
      const peak = type === "bow" ? 0.8 + dist * 0.25 : 0.35;
      const at = (t, v) => {
        v.lerpVectors(from, to, t);
        v.y += Math.sin(t * Math.PI) * peak;
        return v;
      };
      W3.scene.add(m);
      const look = W3.wantLook.clone();
      await tween(0.35 + dist * 0.12, (t) => {
        at(t, p);
        at(Math.min(1, t + 0.02), q);
        m.position.copy(p);
        if (type === "bow") {
          q.sub(p);
          if (q.lengthSq() > 1e-6) m.quaternion.setFromUnitVectors(X, q.normalize());
        }
        W3.wantLook.copy(p);
      });
      W3.scene.remove(m);
      W3.wantLook.copy(look);
      await tween(0.25, (t) => {
        a.rider.rotation.z *= 1 - t;
        wp.position.x = lerp(wp.position.x, 0.1, t);
        wp.rotation.z *= 1 - t;
      });
      return wait(0.2);
    }
    const dash = Math.max(0.2, dist * W3.STEP - { fist: 0.8, blade: 1.1, spear: 1.7 }[type]);
    await tween(0.25, (t) => (a.act.position.x = dash * ease(t)));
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
  }

  // ================= enter／update =================
  function enter(g, ctx) {
    ctxRef = ctx;
    gRef = g;
    const root = document.querySelector(".sx-screen");
    if (!root) return;
    if (g.phase === "toss") {
      tossPick = null;
      bindToss(root);
    }
    const rv = root.querySelector(".sx-reveal");
    if (rv) setTimeout(() => rv.remove(), 3600);
    if (g.phase !== "battle" && g.phase !== "final") {
      disposeScene();
      sndTurn = null;
      sndWin = false;
    }
  }

  function update(g, ctx) {
    ctxRef = ctx;
    gRef = g;
    if (g.phase === "battle" || g.phase === "final") updateBattle(g, ctx);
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
      popHero(gRef, x.dataset.lp);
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
    const gc = e.target.closest(".sx-gc[data-lp]");
    if (gc) popHero(g, gc.dataset.lp);
  });

  PG.games["sansha:screen"] = { key, html, enter, update, nextLabel };
})();
