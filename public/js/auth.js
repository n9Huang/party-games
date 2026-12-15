// Google 登入（12-15，殺三國排行榜用）：可選，不登入照玩，只是戰績不進排行榜
// - Firebase 網頁 SDK 放在 public/vendor/firebase-13.5.1（不走 CDN），用到才載入
// - 登入後拿 idToken 給伺服器驗證（/api/auth/me、/api/auth/claim、player:join 的 idToken）；伺服器不相信手機自己說的 uid
// - 第一次登入要選「排行榜上的名字」：可以認領舊表的名字（舊戰績接上），或用新名字
// - 下面的 firebaseConfig 是公開的網頁設定（不是金鑰），寫在前端沒關係
(function () {
  const PG = (window.PG = window.PG || {});
  const CONFIG = {
    apiKey: "AIzaSyDbUSvSnMjQPg0UmDNNNKQMtuAAEvRody8",
    // 登入處理頁走自己的網域（伺服器代理 /__/auth/），iPhone Safari 才不會卡住；本機開發用 firebaseapp.com
    authDomain: /\.onrender\.com$/.test(location.hostname) ? location.host : "partyking-adb5b.firebaseapp.com",
    projectId: "partyking-adb5b",
    appId: "1:965950062780:web:ec7ba828b524689068d0b9",
  };
  const SDK = ["vendor/firebase-13.5.1/firebase-app-compat.js", "vendor/firebase-13.5.1/firebase-auth-compat.js"];
  const t = (k, v) => PG.t(k, v);
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const store = (k, v) => {
    try {
      if (v === undefined) return localStorage.getItem(k);
      if (v === null) localStorage.removeItem(k);
      else localStorage.setItem(k, v);
    } catch (e) {
      return null;
    }
  };

  const state = { user: null, account: null, busy: false, off: false };
  const subs = [];
  const emitChange = () => subs.forEach((f) => f(state));
  let sdk = null;
  let firstAuth = null;

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = src;
      s.onload = resolve;
      s.onerror = () => reject(new Error("load " + src));
      document.head.appendChild(s);
    });
  }
  function loadSdk() {
    if (!sdk)
      sdk = SDK.reduce((p, src) => p.then(() => loadScript(src)), Promise.resolve()).then(() => {
        const app = window.firebase.apps.length ? window.firebase.app() : window.firebase.initializeApp(CONFIG);
        const auth = app.auth();
        firstAuth = new Promise((resolve) => {
          let first = true;
          auth.onAuthStateChanged((u) => {
            state.user = u ? { uid: u.uid, email: u.email, photo: u.photoURL } : null;
            if (!u) state.account = null;
            if (first) {
              first = false;
              resolve(u);
            }
            emitChange();
          });
        });
        return auth;
      });
    return sdk;
  }

  async function token() {
    if (!state.user || !sdk) return null;
    const auth = await sdk;
    return auth.currentUser ? auth.currentUser.getIdToken() : null;
  }

  async function api(path, body) {
    const idToken = await token();
    const r = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ idToken, ...(body || {}) }) });
    if (r.status === 503) state.off = true;
    return r.json().catch(() => ({ ok: false }));
  }

  // 開頁面時：上次有登入才載 SDK（區網沒網路時不會卡）
  async function init() {
    if (store("pg:auth") !== "1") return state;
    try {
      await loadSdk();
      const u = await firstAuth;
      if (u) await refreshAccount();
      else store("pg:auth", null);
    } catch (e) {
      /* 沒網路：當訪客 */
    }
    emitChange();
    return state;
  }

  async function refreshAccount() {
    const r = await api("/api/auth/me");
    state.account = r.ok ? r.account : null;
    return r;
  }

  // LINE、Facebook、Instagram 的內建瀏覽器，Google 不給登入
  const inApp = () => /Line\/|FBAN|FBAV|Instagram|MicroMessenger/i.test(navigator.userAgent);

  // 打名字那頁一出現就先載好 SDK：按下按鈕要「馬上」開登入視窗，中間不能等，不然 iPhone 會擋彈出視窗
  function preload() {
    if (navigator.onLine !== false) loadSdk().catch(() => {});
  }

  async function signIn(nick) {
    if (inApp()) return PG.toast ? PG.toast(t("auth.inApp")) : alert(t("auth.inApp"));
    state.busy = true;
    emitChange();
    // 保險：一分鐘還沒回來就把按鈕放回來，可以再按一次
    const guard = setTimeout(() => {
      if (state.busy) {
        state.busy = false;
        emitChange();
        if (PG.toast) PG.toast(t("auth.fail"));
      }
    }, 60000);
    try {
      const ready = window.firebase && window.firebase.apps && window.firebase.apps.length;
      const auth = ready ? window.firebase.app().auth() : await loadSdk();
      if (!auth.currentUser) await auth.signInWithPopup(new window.firebase.auth.GoogleAuthProvider());
      store("pg:auth", "1");
      const r = await refreshAccount();
      if (r.ok && !r.account) await claimDialog(r.claimable || [], nick);
      else if (!r.ok && PG.toast) PG.toast(t(state.off ? "auth.off" : "auth.fail"));
    } catch (e) {
      console.warn("google sign-in", e && e.code, e && e.message);
      if (e && e.code !== "auth/popup-closed-by-user" && e.code !== "auth/cancelled-popup-request" && PG.toast) PG.toast(t("auth.fail") + (e && e.code ? ` (${e.code})` : ""));
    }
    clearTimeout(guard);
    state.busy = false;
    emitChange();
  }

  async function signOut() {
    store("pg:auth", null);
    if (sdk) await (await sdk).signOut();
    state.user = null;
    state.account = null;
    emitChange();
  }

  // 第一次登入：選排行榜上的名字
  function claimDialog(claimable, nick) {
    return new Promise((resolve) => {
      const m = document.createElement("div");
      m.className = "howto-modal auth-modal";
      m.innerHTML = `<div class="card pop auth-claim">
        <div class="hc-title">${t("auth.claimTitle")}</div>
        <p class="muted">${t("auth.claimHint")}</p>
        ${claimable.length ? `<div class="chip-row auth-chips">${claimable.map((c) => `<button type="button" class="chip" data-n="${esc(c.name)}">${esc(c.name)} <small>${t("auth.games", { n: c.n })}</small></button>`).join("")}</div>` : ""}
        <input class="text-input" id="claimName" maxlength="12" value="${esc(nick || "")}" placeholder="${esc(t("auth.claimPh"))}">
        <div class="error" id="claimErr"></div>
        <div class="row"><button type="button" class="btn secondary" data-a="later" style="flex:1">${t("auth.later")}</button>
          <button type="button" class="btn go" data-a="ok" style="flex:2">${t("auth.claimOk")}</button></div></div>`;
      document.body.appendChild(m);
      const input = m.querySelector("#claimName");
      const err = m.querySelector("#claimErr");
      m.addEventListener("click", async (e) => {
        const chip = e.target.closest("[data-n]");
        if (chip) {
          input.value = chip.dataset.n;
          m.querySelectorAll("[data-n]").forEach((x) => x.classList.toggle("active", x === chip));
          return;
        }
        const a = e.target.closest("[data-a]");
        if (!a) return;
        if (a.dataset.a === "later") {
          m.remove();
          return resolve(null);
        }
        const name = input.value.trim();
        if (!name) return (err.textContent = t("auth.needName"));
        a.disabled = true;
        const r = await api("/api/auth/claim", { name });
        a.disabled = false;
        if (r.ok) {
          state.account = r.account;
          m.remove();
          return resolve(r.account);
        }
        err.textContent = t(r.error === "taken" ? "auth.taken" : "auth.fail");
      });
    });
  }

  PG.auth = { state, init, preload, signIn, signOut, token, claim: () => refreshAccount().then((r) => r.ok && !r.account && claimDialog(r.claimable || [], "")), onChange: (f) => subs.push(f) };
})();
