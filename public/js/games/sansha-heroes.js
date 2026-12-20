// 殺三國武將列表（12-20）：開局前看全部武將和技能，可以關掉不想出場的武將
// 入口：iPad 大廳選到殺三國時的「⚔️ 武將列表」、開頭說明畫面
// 資料：GET /api/sansha/heroes；關掉的武將記在這台 iPad（localStorage pg:sansha:off），開局時當成選項 off 帶給伺服器
// 只做中文（跟其他 sansha-*.js 一樣）
(function () {
  const PG = (window.PG = window.PG || {});
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const KINGDOM = { wei: ["魏", "#274c77"], shu: ["蜀", "#9e2a22"], wu: ["吳", "#276b53"], qun: ["群", "#a67c2e"] };
  // 12-20 新加入的 14 位（見 sansha-new-heroes）
  const NEW = new Set(["zhenji", "pangde", "xingcai", "guanyinping", "sunjian", "spsunshangxiang", "wuguotai", "guanxingzhangbao", "panzhangmazhong", "fuhuanghou", "guanping", "manchong", "liuchen", "jspguanyu"]);
  const KEY = "pg:sansha:off";

  let data = null;
  let root = null;
  let off = new Set(); // 視窗裡正在改的
  let filter = "all";
  let open1 = null; // 展開技能全文的武將
  let onDone = null;

  function loadOff() {
    try {
      const a = JSON.parse(localStorage.getItem(KEY) || "[]");
      return Array.isArray(a) ? a : [];
    } catch (e) {
      return [];
    }
  }
  function saveOff(list) {
    try {
      if (list.length) localStorage.setItem(KEY, JSON.stringify(list));
      else localStorage.removeItem(KEY);
    } catch (e) {}
  }

  function open(opts) {
    const o = opts || {};
    onDone = o.onDone || null;
    off = new Set(loadOff());
    filter = "all";
    open1 = null;
    if (!root) {
      root = document.createElement("div");
      root.className = "sxh";
      root.addEventListener("click", onClick);
    }
    document.body.appendChild(root);
    if (data) return render();
    root.innerHTML = `<div class="sxh-md"><div class="sxh-load">載入武將中…</div></div>`;
    fetch("/api/sansha/heroes")
      .then((r) => r.json())
      .then((d) => {
        data = d;
        off = new Set([...off].filter((k) => data.heroes.some((h) => h.key === k))); // 已經不存在的武將不算
        render();
      })
      .catch(() => (root.innerHTML = `<div class="sxh-md"><div class="sxh-load">載入失敗，請關掉再試一次<br><button class="sxh-btn" data-a="cancel">關閉</button></div></div>`));
  }

  function shown() {
    return data.heroes.filter((h) => (filter === "all" ? true : filter === "new" ? NEW.has(h.key) : filter === "off" ? off.has(h.key) : h.kingdom === filter));
  }

  function card(h) {
    const k = KINGDOM[h.kingdom] || KINGDOM.qun;
    const isOff = off.has(h.key);
    const pic = h.img ? `<img src="${esc(h.img)}" alt="" loading="lazy">` : `<span class="none">${esc(h.name.slice(0, 1))}</span>`;
    const skills = (h.skills || [])
      .map((s) => {
        const t = (data.skills && data.skills[s]) || { name: s, desc: "" };
        return `<div class="sk"><em>${esc(t.name)}</em>${esc(t.desc)}</div>`;
      })
      .join("");
    return `<div class="hc ${isOff ? "off" : ""} ${open1 === h.key ? "full" : ""}" data-a="more" data-k="${esc(h.key)}">
      <div class="pic">${pic}<span class="kd" style="background:${k[1]}">${k[0]}</span>${NEW.has(h.key) ? `<span class="nw">新</span>` : ""}</div>
      <div class="bd"><div class="top"><b>${esc(h.name)}</b><span class="hp">${"♥".repeat(Math.min(h.hp || 0, 8))}</span>
        <button class="tg ${isOff ? "" : "on"}" data-a="tog" data-k="${esc(h.key)}" aria-label="${isOff ? "打開" : "關掉"}"><i></i></button></div>${skills}</div></div>`;
  }

  function render() {
    const all = data.heroes.length;
    const on = all - off.size;
    const min = data.min || 10;
    const cnt = (f) => data.heroes.filter((h) => (f === "new" ? NEW.has(h.key) : h.kingdom === f)).length;
    const chips = [["all", `全部 ${all}`], ["wei", `魏 ${cnt("wei")}`], ["shu", `蜀 ${cnt("shu")}`], ["wu", `吳 ${cnt("wu")}`], ["qun", `群 ${cnt("qun")}`], ["new", `新加入 ${cnt("new")}`], ["off", `已關掉 ${off.size}`]];
    const list = shown();
    const scroll = root.querySelector(".sxh-grid");
    const top = scroll ? scroll.scrollTop : 0;
    root.innerHTML = `<div class="sxh-md">
      <div class="sxh-hd"><h2>⚔️ 武將列表</h2><span class="cnt ${on < min ? "bad" : ""}">出場中 <b>${on}</b> / ${all} 位${on < min ? `・至少要開 ${min} 位才能開局` : ""}</span><span class="sp"></span>
        <button class="sxh-btn" data-a="allon">${filter === "all" ? "全部開" : "這些全開"}</button>
        <button class="sxh-btn" data-a="alloff">${filter === "all" ? "全部關" : "這些全關"}</button>
        <button class="sxh-btn" data-a="cancel">取消</button>
        <button class="sxh-btn p" data-a="done" ${on < min ? "disabled" : ""}>完成</button></div>
      <div class="sxh-flt">${chips.map(([f, l]) => `<button class="chip ${filter === f ? "a" : ""}" data-a="flt" data-f="${f}">${l}</button>`).join("")}
        <span class="note">右上開關：關掉的武將不會出現在選將的 10 張裡　・　點武將看技能全文</span></div>
      <div class="sxh-grid">${list.length ? list.map(card).join("") : `<div class="sxh-empty">沒有武將</div>`}</div></div>`;
    if (top) root.querySelector(".sxh-grid").scrollTop = top;
  }

  function close() {
    if (root && root.parentNode) root.parentNode.removeChild(root);
  }

  function onClick(e) {
    if (e.target === root) return close(); // 點視窗外面＝取消
    const el = e.target.closest("[data-a]");
    if (!el || el.disabled) return;
    const a = el.dataset.a;
    if (a === "tog") {
      e.stopPropagation();
      const k = el.dataset.k;
      if (off.has(k)) off.delete(k);
      else off.add(k);
      render();
    } else if (a === "more") {
      open1 = open1 === el.dataset.k ? null : el.dataset.k;
      render();
    } else if (a === "flt") {
      filter = el.dataset.f;
      open1 = null;
      const g = root.querySelector(".sxh-grid");
      if (g) g.scrollTop = 0;
      render();
    } else if (a === "allon" || a === "alloff") {
      shown().forEach((h) => (a === "allon" ? off.delete(h.key) : off.add(h.key)));
      render();
    } else if (a === "cancel") close();
    else if (a === "done") {
      const list = [...off];
      saveOff(list);
      close();
      if (onDone) onDone(list);
    }
  }

  PG.sanshaHeroes = { open, loadOff };
})();
