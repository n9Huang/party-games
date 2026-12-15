// 殺三國排行榜（12-14）：全螢幕蓋一層，三個分頁：玩家榜、武將榜、個人頁
// 資料：GET /api/records/sansha（伺服器算好，見 server/sansha-stats.js）
// 入口：iPad 大廳選到殺三國時的「🏆 排行榜」、殺三國結算畫面、首頁連結
// 只做中文（跟其他 sansha-*.js 一樣）
(function () {
  const PG = (window.PG = window.PG || {});
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const KINGDOM = { wei: ["魏", "#274c77"], shu: ["蜀", "#9e2a22"], wu: ["吳", "#276b53"], qun: ["群", "#a67c2e"] };
  const pct = (r) => `${Math.round(r)}%`;
  const pct1 = (r) => `${Math.round(r * 10) / 10}%`; // 玩家勝率差很少，顯示到小數一位
  const img = (h) => (h && h.current ? `<img class="pic" src="/img/sansha/${esc(h.key)}.webp" alt="" loading="lazy">` : `<span class="pic none">${esc(((h && h.name) || "?").slice(0, 1))}</span>`);
  const bar = (r) => `<span class="bar"><i style="width:${Math.max(0, Math.min(100, r))}%"></i></span>`;

  let data = null;
  let root = null;
  let tab = "players";
  let heroMode = "rate"; // rate｜count｜live
  let who = null;

  function open(opts) {
    const o = opts || {};
    if (o.name) who = o.name;
    tab = o.tab || (o.name ? "me" : "players");
    if (!root) {
      root = document.createElement("div");
      root.className = "sxr";
      root.addEventListener("click", onClick);
      root.addEventListener("change", onChange);
    }
    document.body.appendChild(root);
    document.documentElement.classList.add("sxr-open");
    root.innerHTML = `<div class="sxr-box"><div class="sxr-loading">讀取中…</div></div>`;
    fetch("/api/records/sansha")
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(r.status))))
      .then((d) => {
        data = d;
        if (!who || !d.profiles[who]) who = (d.players.find((p) => p.rank === 1) || d.players[0] || {}).name || null;
        render();
      })
      .catch(() => {
        root.innerHTML = `<div class="sxr-box"><div class="sxr-loading">排行榜讀取失敗，請稍後再試</div><button class="sxr-btn" data-x="close" type="button">關閉</button></div>`;
      });
  }

  function close() {
    if (root) root.remove();
    document.documentElement.classList.remove("sxr-open");
  }

  function onClick(e) {
    const b = e.target.closest("[data-x]");
    if (!b) {
      if (e.target === root) close();
      return;
    }
    const x = b.dataset.x;
    if (x === "close") return close();
    if (x === "tab") tab = b.dataset.v;
    if (x === "hmode") heroMode = b.dataset.v;
    if (x === "who") {
      who = b.dataset.v;
      tab = "me";
    }
    render();
  }
  function onChange(e) {
    if (e.target.matches("select[data-x=pick]")) {
      who = e.target.value;
      render();
    }
  }

  function render() {
    const tabs = [
      ["players", "玩家"],
      ["heroes", "武將"],
      ["me", "個人"],
    ];
    const body = tab === "heroes" ? heroesView() : tab === "me" ? meView() : playersView();
    root.innerHTML = `<div class="sxr-box">
      <div class="sxr-top"><h1>殺三國 排行榜</h1><span class="sxr-sub">1 對 1・共 ${data.total} 場${data.live ? `（新版 ${data.live} 場）` : ""}</span>
        <div class="sxr-tabs">${tabs.map(([k, l]) => `<button type="button" class="sxr-btn ${tab === k ? "on" : ""}" data-x="tab" data-v="${k}">${l}</button>`).join("")}</div>
        <button type="button" class="sxr-btn sxr-close" data-x="close" aria-label="關閉">✕</button></div>
      <div class="sxr-paper">${body}</div></div>`;
  }

  function playersView() {
    const ranked = data.players.filter((p) => p.rank);
    const few = data.players.filter((p) => !p.rank);
    return `<div class="sxr-list">${ranked
      .map(
        (p) => `<button type="button" class="sxr-row pl" data-x="who" data-v="${esc(p.name)}"><span class="rk ${p.rank === 1 ? "g1" : ""}">${p.rank}</span>
        <span class="nm">${esc(p.name)}${p.rank === 1 ? " 👑" : ""}</span><span class="mut">${p.n} 場・${p.w} 勝 ${p.l} 敗</span>${bar(p.rate)}<span class="pc">${pct1(p.rate)}</span></button>`
      )
      .join("")}</div>
      ${few.length ? `<div class="mut sxr-few">未滿 ${data.min.player} 場（不排名）：${few.map((p) => `<button type="button" class="sxr-link" data-x="who" data-v="${esc(p.name)}">${esc(p.name)} ${p.w}勝${p.l}敗</button>`).join("、")}</div>` : ""}
      <div class="sxr-note">點名字 → 看個人頁</div>`;
  }

  function heroesView() {
    const src = heroMode === "live" ? data.heroesLive : data.heroes;
    let rows = src.filter((h) => h.n >= data.min.hero);
    if (heroMode === "count") rows = [...src].sort((a, b) => b.n - a.n || b.rate - a.rate).slice(0, 20);
    const modes = [
      ["rate", "勝率"],
      ["count", "出場次數"],
      ["live", "只算新版"],
    ];
    return `<div class="sxr-seg">${modes.map(([k, l]) => `<button type="button" class="${heroMode === k ? "on" : ""}" data-x="hmode" data-v="${k}">${l}</button>`).join("")}</div>
      ${
        rows.length
          ? `<div class="sxr-grid">${rows
              .map(
                (h, i) => `<div class="sxr-row hr"><span class="rk ${i === 0 ? "g1" : ""}">${i + 1}</span>${img(h)}<span class="nm2"><b>${esc(h.name)}</b><span class="mut">${h.n} 次出場・${h.w} 勝</span></span>${bar(h.rate)}<span class="pc">${pct(h.rate)}</span></div>`
              )
              .join("")}</div>`
          : `<div class="sxr-empty">${heroMode === "live" ? "新版還沒有武將出場滿 " + data.min.hero + " 次" : "還沒有資料"}</div>`
      }
      <div class="sxr-note">${heroMode === "count" ? "出場最多的 20 位" : `出場 ${data.min.hero} 次以上才排名`}・現在沒有的舊武將顯示「名字（卡號）」</div>`;
  }

  function meView() {
    const p = who && data.profiles[who];
    const pick = `<select class="sxr-pick" data-x="pick">${data.players.map((x) => `<option value="${esc(x.name)}" ${x.name === who ? "selected" : ""}>${esc(x.name)}</option>`).join("")}</select>`;
    if (!p) return `<div class="sxr-empty">還沒有資料</div>`;
    const heroCard = (title, list, empty) =>
      `<div class="sxr-card"><div class="h">${title}</div>${
        list.length
          ? list.map((h, i) => `<div class="hc ${i ? "small" : ""}">${img(h)}<span><b>${esc(h.name)}</b><span class="mut">${h.n} 場・${pct(h.rate)}</span></span></div>`).join("")
          : `<div class="mut">${empty}</div>`
      }</div>`;
    const kTotal = Object.values(p.kingdoms).reduce((a, b) => a + b, 0) || 1;
    const kBar = `<div class="sxr-kd">${Object.entries(KINGDOM)
      .map(([k, [label, color]]) => (p.kingdoms[k] ? `<span style="flex:${p.kingdoms[k]};background:${color}">${label} ${p.kingdoms[k]}</span>` : ""))
      .join("")}</div>`;
    const recent = p.recent.map((r) => `<i class="${r === "W" ? "w" : "l"}">${r === "W" ? "○" : "●"}</i>`).join("");
    const role = (title, h) => `<div class="role">${h ? `${img(h)}<span><span class="mut">${title}</span><b>${esc(h.name)}</b><span class="mut">${h.n} 場・${pct(h.rate)}</span></span>` : `<span class="mut">${title}：未滿 ${data.min.pick} 場</span>`}</div>`;
    const last = p.last;
    return `<div class="sxr-me-head"><span class="me-name">${esc(p.name)}</span>${pick}
        <span class="mut">${p.n} 場・${p.w} 勝 ${p.l} 敗・勝率 <b class="red">${pct1(p.rate)}</b>${p.rank ? `・排名第 ${p.rank}` : `・未滿 ${data.min.player} 場不排名`}・用過 ${p.used.count}／${p.used.of} 位武將</span></div>
      <div class="sxr-cards">
        ${heroCard("愛用角", p.most, "—")}
        ${heroCard("常勝角", p.best, `出場 ${data.min.pick} 次以上的武將才算`)}
        ${heroCard("常敗角", p.worst, `出場 ${data.min.pick} 次以上的武將才算`)}
        <div class="sxr-card"><div class="h">最佳主將／副將</div>${role("主將", p.bestMain)}${role("副將", p.bestSub)}</div>
      </div>
      <div class="sxr-two">
        <div><div class="h">國家</div>${kBar}
          <div class="h">最近 10 場</div><div class="sxr-recent">${recent}</div>
          <div class="mut">最長連勝 <b>${p.streak.best}</b> 場・目前${p.streak.nowWin ? "連勝" : "連敗"} ${p.streak.now} 場</div>
          ${last ? `<div class="h">最近一場</div><div class="mut">${esc(String(last.at).slice(0, 10).replace(/-/g, "/"))}・<b class="${last.win ? "jade" : "red"}">${last.win ? "勝" : "敗"}</b>　${esc(last.mine.join("＋"))} vs ${esc(last.opp)} ${esc(last.theirs.join("＋"))}</div>` : ""}
        </div>
        <div><div class="h">對戰紀錄</div>${p.vs
          .map(
            (v, i) => `<button type="button" class="sxr-row vs" data-x="who" data-v="${esc(v.name)}"><span class="nm">vs ${esc(v.name)}${i === 0 && p.vs.length > 1 ? ' <span class="tag">宿敵</span>' : ""}</span><span class="mut">${v.w} 勝 ${v.l} 敗</span>${bar(v.rate)}<span class="pc">${pct(v.rate)}</span></button>`
          )
          .join("")}</div>
      </div>`;
  }

  PG.sanshaRank = { open, close };
})();
