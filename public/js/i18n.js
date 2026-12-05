// 多國語言（i18n）：畫面文字一律用 PG.t("key")，不准寫死（規範見 頁面架構規範.md「多國語言」）。
// 語言檔：i18n/<語言>.json（大廳、手機、大螢幕、搶答）；每款遊戲自己的 i18n/<遊戲>.<語言>.json，跟遊戲模組一起「用到才載入」。
// 缺翻譯：用繁中；繁中也沒有就顯示 key，並在 console（#debug 面板）警告一次。
// 安全：語言檔是我們自己寫的，可以有簡單 HTML（<b>、<br>）；{變數} 如果是玩家輸入的（名字），呼叫端要先 esc()。
(function () {
  const BASE = "zh-TW";
  // 語言清單：label 用該語言自己的寫法（給看不懂中文的人也認得出來）
  const LANGS = [
    { code: "zh-TW", label: "中文", short: "中", html: "zh-Hant", speech: "zh-TW" },
    { code: "en", label: "English", short: "EN", html: "en", speech: "en-US" },
  ];
  const CODES = LANGS.map((l) => l.code);

  function pickLang() {
    let saved = null;
    try {
      saved = localStorage.getItem("pg:lang");
    } catch (e) {}
    if (CODES.includes(saved)) return saved;
    // 沒選過：照手機語言；中文（不分繁簡）→ 繁中，其他一律英文（韓、法等還沒有就先看英文）
    const nav = (navigator.languages && navigator.languages[0]) || navigator.language || "";
    return /^zh/i.test(nav) ? "zh-TW" : "en";
  }

  const lang = pickLang();
  const dicts = {}; // lang -> { key: 文字 }（核心＋已載入的遊戲合併）
  const loadedNs = new Set(["core"]); // 已載入的命名空間（core、bingo…）
  const warned = new Set();

  function fetchJson(url) {
    return fetch(url)
      .then((r) => (r.ok ? r.json() : {}))
      .catch(() => ({}));
  }
  function fileOf(ns, lg) {
    return ns === "core" ? `i18n/${lg}.json` : `i18n/${ns}.${lg}.json`;
  }
  // 載入某個命名空間的某個語言（重複呼叫不會重抓）
  const pending = {};
  function loadNs(ns, lg) {
    const k = ns + ":" + lg;
    if (!pending[k]) pending[k] = fetchJson(fileOf(ns, lg)).then((d) => Object.assign((dicts[lg] = dicts[lg] || {}), d));
    return pending[k];
  }
  // 目前語言＋繁中（備援）都載入
  function loadNsAll(ns, extra) {
    loadedNs.add(ns);
    const langs = new Set([BASE, lang, ...(extra || [])]);
    return Promise.all([...langs].map((lg) => loadNs(ns, lg)));
  }
  // 大螢幕第二語言：把已載入的命名空間都補上那個語言
  function ensureLang(lg) {
    if (!CODES.includes(lg)) return Promise.resolve();
    return Promise.all([...loadedNs].map((ns) => loadNs(ns, lg)));
  }

  function fill(s, vars) {
    if (!vars) return s;
    return s.replace(/\{(\w+)\}/g, (m, k) => (vars[k] === undefined || vars[k] === null ? m : vars[k]));
  }
  function lookup(lg, key) {
    const d = dicts[lg];
    return d && Object.prototype.hasOwnProperty.call(d, key) ? d[key] : undefined;
  }
  // 單複數：vars.n 是 1 而且有「key.one」就用它（英文 1 player / 2 players；中文不需要）
  function plural(lg, key, vars) {
    return vars && vars.n === 1 ? lookup(lg, key + ".one") : undefined;
  }
  // t：目前語言 → 繁中 → key
  function t(key, vars) {
    let s = plural(lang, key, vars);
    if (s === undefined) s = lookup(lang, key);
    if (s === undefined) s = lookup(BASE, key);
    if (s === undefined) {
      if (!warned.has(key)) {
        warned.add(key);
        console.warn("[i18n] 缺少翻譯：" + key);
      }
      s = key;
    }
    return fill(s, vars);
  }
  // 指定語言（大螢幕第二行小字）；沒有就回傳 null
  function tIn(lg, key, vars) {
    const s = plural(lg, key, vars) ?? lookup(lg, key);
    return s === undefined ? null : fill(s, vars);
  }
  // 伺服器送來的中文當備援（遊戲名稱、選項…）：有翻譯用翻譯，沒有就用伺服器的字，不警告
  function tOr(key, fallback, vars) {
    const s = lookup(lang, key);
    if (s !== undefined) return fill(s, vars);
    if (lang === BASE && fallback != null) return fallback;
    const b = lookup(BASE, key);
    return b !== undefined ? fill(b, vars) : fallback == null ? key : fallback;
  }
  // 伺服器錯誤：有 errorKey 就翻，沒有就用伺服器的中文
  function errText(r, fallbackKey) {
    if (r && r.errorKey) return tOr(r.errorKey, r.error, r.vars);
    return (r && r.error) || t(fallbackKey || "common.error");
  }

  // 靜態 HTML：<span data-i18n="key"> 換文字、data-i18n-title／data-i18n-placeholder 換屬性
  function apply(root) {
    (root || document).querySelectorAll("[data-i18n]").forEach((el) => (el.innerHTML = t(el.dataset.i18n)));
    (root || document).querySelectorAll("[data-i18n-title]").forEach((el) => (el.title = t(el.dataset.i18nTitle)));
    (root || document).querySelectorAll("[data-i18n-placeholder]").forEach((el) => (el.placeholder = t(el.dataset.i18nPlaceholder)));
  }

  function setLang(lg) {
    if (!CODES.includes(lg)) return;
    try {
      localStorage.setItem("pg:lang", lg);
    } catch (e) {}
    location.reload(); // 換語言直接重新整理：狀態都在伺服器，重整會自動接回
  }
  function nextLang() {
    return CODES[(CODES.indexOf(lang) + 1) % CODES.length];
  }
  const info = (lg) => LANGS.find((l) => l.code === lg) || LANGS[0];

  // <html lang> 跟著語言（擋瀏覽器自動翻譯：HTML 另外有 translate="no"）
  document.documentElement.lang = info(lang).html;

  const ready = loadNsAll("core").then(() => {
    if (document.readyState === "loading") return new Promise((res) => document.addEventListener("DOMContentLoaded", res)).then(() => apply());
    apply();
  });

  window.PG = Object.assign(window.PG || {}, {
    lang,
    LANGS,
    t,
    tIn,
    tOr,
    errText,
    i18n: { ready, apply, setLang, nextLang, info, loadNs: loadNsAll, ensureLang, BASE },
  });
})();
