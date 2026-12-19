// 房間總分排行（12-18）：大螢幕彈窗（全員＋每場分數）、手機彈窗（前三名＋自己）
// 資料：伺服器 rooms.js 的 scoreboard()（大螢幕 state.room.scoreboard）、scoreboardFor()（手機 state.me.board）
// 入口：common.js 的 PG.openScoreboard（用到才載入這個檔＋css/scoreboard.css）
// 外觀照使用者 12-18 設計稿（專案檔 總分頁/分數_v2.html）
(function () {
  const PG = (window.PG = window.PG || {});
  const { esc, t, tOr } = PG;
  const MEDAL = { 1: "👑", 2: "🥈", 3: "🥉" };
  let root = null;
  let role = "screen";
  let shown = "";

  const num = (n) => String(Math.round(n * 10) / 10);
  const plus = (n) => (n > 0 ? "+" : "") + num(n);
  const gname = (r) => tOr(`game.${r.gameId}.name`, r.gameId);
  function chg(c) {
    if (c == null) return "";
    if (c > 0) return `<span class="sb-chg up">▲${c}</span>`;
    if (c < 0) return `<span class="sb-chg down">▼${-c}</span>`;
    return `<span class="sb-chg same">–</span>`;
  }

  function screenHtml(b, room) {
    const n = b.rounds.length;
    const heads = b.rounds
      .map((r, i) => `<th class="sb-gh${i === n - 1 ? " last" : ""}"><span class="gi">${esc(r.icon)}</span><span class="gn">${esc(gname(r))}</span><span class="gr">${t("score.roundN", { n: i + 1 })}</span></th>`)
      .join("");
    const rows = b.rows
      .map((p) => {
        const cls = [p.rank <= 3 && p.score > 0 ? "top" + p.rank : "", p.score < 0 ? "neg-row" : "", p.status === "offline" ? "off-row" : ""].join(" ");
        const cells = p.cells
          .map((x, i) => `<td class="sb-gs${i === n - 1 ? " last" : ""}${x == null ? " none" : x < 0 ? " neg" : ""}">${x == null ? "–" : num(x)}</td>`)
          .join("");
        return `<tr class="${cls}">
          <td class="c-rank"><span class="medal">${p.score > 0 ? MEDAL[p.rank] || "" : ""}</span><b>${p.rank}</b>${chg(p.change)}</td>
          <td class="c-name"><span class="sb-av">${esc(p.avatar)}</span><span class="nm">${esc(p.name)}</span>${p.status === "offline" ? `<span class="off-tag">${t("score.offline")}</span>` : ""}</td>
          <td class="c-total"><b class="${p.score < 0 ? "neg" : ""}">${num(p.score)}</b>${p.last == null ? "" : `<small class="${p.last < 0 ? "neg" : ""}">${plus(p.last)}</small>`}</td>
          ${cells}</tr>`;
      })
      .join("");
    return `<div class="sb-modal">
      <div class="sb-head">
        <div class="sb-trophy">🏆</div>
        <div><h1>${t("score.title")}</h1><p>${t("score.sub")}</p></div>
        <div class="sb-pills">
          ${room.code ? `<span class="sb-pill b">🚪 ${t("score.room", { code: esc(room.code) })}</span>` : ""}
          <span class="sb-pill g">👥 ${t("score.players", { n: b.rows.length })}</span>
          <span class="sb-pill r">🎮 ${t("score.rounds", { n })}</span>
        </div>
        <button type="button" class="sb-btn sb-x" data-sb-close aria-label="${t("common.close")}">✕</button>
      </div>
      <div class="sb-tbl"><table>
        <thead><tr><th class="c-rank">${t("score.colRank")}</th><th class="c-name">${t("score.colPlayer")}</th><th class="c-total">${t("score.colTotal")}</th>${heads}</tr></thead>
        <tbody>${rows}</tbody></table></div>
      <div class="sb-foot">${t("score.legend")}<button type="button" class="sb-btn" data-sb-close>${t("common.close")}</button></div>
    </div>`;
  }

  function phoneHtml(b) {
    const row = (p, mine) => `<div class="sb-pr ${mine ? "mine" : "top" + p.rank}"><span class="pr-rank">${p.score > 0 ? MEDAL[p.rank] || "" : ""}<b>${p.rank}</b></span>
      <span class="sb-av sm">${esc(p.avatar)}</span><span class="nm">${esc(p.name)}${mine ? `<i class="you">${t("score.you")}</i>` : ""}</span><b class="pr-t">${num(p.score)}</b></div>`;
    const me = b.me;
    const top = b.top.map((p) => row(p, me && p.id === me.id)).join("");
    const mine = me
      ? `<div class="sb-card"><p class="sb-sub">${t("score.mine")}</p>
          <div class="me-id"><span class="sb-av sm">${esc(me.avatar)}</span><span class="nm">${esc(me.name)}</span><i class="you">${t("score.you")}</i></div>
          <div class="me-big"><div><small>${t("play.total")}</small><b class="${me.score < 0 ? "neg" : ""}">${num(me.score)}</b></div>
            <div><small>${t("play.rank")}</small><b>${me.rank}</b></div><div class="me-chg">${chg(me.change)}</div></div>
          <div class="sb-chips">${b.rounds
            .map((r, i) => {
              const x = me.cells[i];
              return `<div class="chip${x == null ? " none" : x < 0 ? " neg" : ""}"><span>${esc(r.icon)}</span><small>${esc(gname(r))}</small><b>${x == null ? "–" : num(x)}</b></div>`;
            })
            .join("")}</div></div>`
      : "";
    return `<div class="sb-phone">
      <div class="sb-ph-head"><h2>🏆 ${t("score.title")}</h2><button type="button" class="sb-btn" data-sb-close>${t("common.close")}</button></div>
      <div class="sb-card"><p class="sb-sub">${t("score.top3")}</p>${top}</div>
      ${mine}
    </div>`;
  }

  function draw(b, room) {
    const key = JSON.stringify(b);
    if (key === shown) return;
    shown = key;
    root.innerHTML = role === "phone" ? phoneHtml(b) : screenHtml(b, room || {});
  }

  // board：伺服器給的排行；null（例如開始遊戲、總分歸零）就關掉
  function open(r, board, room) {
    role = r === "phone" ? "phone" : "screen";
    if (!board) return close();
    if (!root) {
      root = document.createElement("div");
      root.addEventListener("click", (e) => {
        if (e.target === root || e.target.closest("[data-sb-close]")) close();
      });
    }
    root.className = "sb-back is-" + role;
    shown = "";
    draw(board, room);
    document.body.appendChild(root);
  }
  function update(board, room) {
    if (!isOpen()) return;
    if (!board) return close();
    draw(board, room);
  }
  function close() {
    if (root) root.remove();
    shown = "";
  }
  const isOpen = () => !!(root && root.isConnected);

  PG.scoreboard = { open, update, close, isOpen };
})();
