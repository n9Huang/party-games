// 戰績紀錄（Firestore）：遊戲伺服器留在 Render，資料只存 Firestore。
// - 只有伺服器用 firebase-admin 寫；手機、iPad 都不碰資料庫（firestore.rules 全拒）
// - 金鑰：Render 環境變數 FIREBASE_SERVICE_ACCOUNT（服務帳戶 JSON 整份內容）。沒設就整個功能關閉，遊戲照常
// - 寫入失敗不影響遊戲：背景寫、失敗排隊，下次再補送
// - 舊勝負表：開機時如果還沒匯入過，就把 data/sansha/legacy-matches.json 寫進去（只做一次）
const path = require("path");

const COL_MATCHES = "sansha_matches";
const META_DOC = "meta/sansha_legacy";

const state = {
  configured: false,
  projectId: null,
  ok: false,
  error: null,
  legacy: null, // { imported, count, at }
  queue: [],
};
let db = null;
let authApi = null;
let ready = null;
let triedAt = 0;

function init() {
  // 連不上時，過 1 分鐘再有人呼叫就重試（例如 Firestore 暫時不通）
  if (ready && !state.ok && state.configured && !db && Date.now() - triedAt > 60000) ready = null;
  if (ready) return ready;
  triedAt = Date.now();
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!raw) {
    ready = Promise.resolve(false);
    return ready;
  }
  state.configured = true;
  ready = (async () => {
    try {
      const cred = JSON.parse(raw);
      state.projectId = cred.project_id || null;
      const admin = require("firebase-admin");
      const app = admin.apps.find((a) => a.name === "records") || admin.initializeApp({ credential: admin.credential.cert(cred) }, "records");
      authApi = admin.auth(app);
      const store = admin.firestore(app);
      await store.doc(META_DOC).get(); // 試讀一次，確認金鑰和資料庫都正常
      db = store;
      state.ok = true;
      state.error = null;
      await importLegacy();
      flush();
      return true;
    } catch (e) {
      state.ok = false;
      state.error = String((e && e.message) || e).slice(0, 200);
      console.warn("⚠️ 戰績紀錄（Firestore）沒有連上：", state.error);
      return false;
    }
  })();
  return ready;
}

async function importLegacy() {
  const meta = await db.doc(META_DOC).get();
  if (meta.exists) {
    state.legacy = meta.data();
    return;
  }
  const { matches } = require(path.join(__dirname, "..", "data", "sansha", "legacy-matches.json"));
  // 一批最多 500 筆
  for (let i = 0; i < matches.length; i += 400) {
    const batch = db.batch();
    for (const m of matches.slice(i, i + 400)) batch.set(db.collection(COL_MATCHES).doc(m.id), m);
    await batch.commit();
  }
  state.legacy = { imported: true, count: matches.length, at: new Date().toISOString() };
  await db.doc(META_DOC).set(state.legacy);
  console.log(`📥 舊三國殺戰績匯入 ${matches.length} 場`);
}

// 寫一場殺三國結果；不等結果、不丟錯
function recordSansha(match) {
  if (!state.configured) return;
  state.queue.push({ ...match, source: "live", mode: "2v2", at: new Date().toISOString() });
  init().then((ok) => ok && flush());
}

let flushing = false;
async function flush() {
  if (!db || flushing) return;
  flushing = true;
  try {
    while (state.queue.length) {
      const m = state.queue[0];
      await db.collection(COL_MATCHES).add(m);
      state.queue.shift();
      statsCache = null; // 有新的一場，排行榜重算
    }
  } catch (e) {
    state.error = String((e && e.message) || e).slice(0, 200);
    console.warn("⚠️ 戰績寫入失敗，稍後重試：", state.error);
    setTimeout(flush, 60000);
  } finally {
    flushing = false;
  }
}

async function status() {
  await init();
  let count = null;
  if (db && state.ok) {
    try {
      const snap = await db.collection(COL_MATCHES).count().get();
      count = snap.data().count;
    } catch (e) {
      state.error = String((e && e.message) || e).slice(0, 200);
    }
  }
  return {
    configured: state.configured,
    connected: state.ok,
    projectId: state.projectId,
    error: state.error,
    legacy: state.legacy,
    matches: count,
    pending: state.queue.length,
  };
}

// ---- 排行榜 ----
// 全部場次讀進來算（資料量小：一年幾百場）；快取 5 分鐘，有新的一場就清掉
// Firestore 沒設定或連不上時，用 git 裡的舊表資料（本機開發也看得到）
let statsCache = null;
async function sanshaStats() {
  if (statsCache && Date.now() - statsCache.t < 5 * 60 * 1000) return statsCache.data;
  const { compute } = require("./sansha-stats");
  let matches;
  let from = "firestore";
  await init();
  if (db && state.ok) {
    try {
      const snap = await db.collection(COL_MATCHES).get();
      matches = snap.docs.map((d) => d.data());
    } catch (e) {
      state.error = String((e && e.message) || e).slice(0, 200);
    }
  }
  if (!matches) {
    matches = require(path.join(__dirname, "..", "data", "sansha", "legacy-matches.json")).matches;
    from = "local";
  }
  const data = { ...compute(matches), from, at: new Date().toISOString() };
  statsCache = { t: Date.now(), data };
  return data;
}

// ---- 登入（Google，Firebase Auth）----
// 手機用 Firebase 網頁 SDK 登入後拿 idToken 給伺服器；伺服器驗證後才相信 uid
// accounts/{uid}：{ name（排行榜上的名字）, email, at }；names/{名字小寫}：{ uid, name } 防止兩個帳號用同一個名字
const nameKey = (n) => String(n || "").trim().toLowerCase();

async function verifyToken(idToken) {
  if (!idToken || typeof idToken !== "string" || idToken.length > 4000) return null;
  await init();
  if (!authApi) return null;
  try {
    const d = await authApi.verifyIdToken(idToken);
    return { uid: d.uid, email: d.email || null };
  } catch (e) {
    return null;
  }
}

async function getAccount(uid) {
  if (!db || !uid) return null;
  const doc = await db.doc(`accounts/${uid}`).get();
  return doc.exists ? doc.data() : null;
}

// 還沒被認領、而且在排行榜上出現過的名字（給第一次登入的人挑「我是舊表的誰」）
async function claimableNames() {
  const stats = await sanshaStats();
  const taken = new Set();
  if (db) (await db.collection("names").get()).docs.forEach((d) => taken.add(d.id));
  return stats.players.filter((p) => !taken.has(nameKey(p.name))).sort((a, b) => b.n - a.n).map((p) => ({ name: p.name, n: p.n }));
}

// 第一次登入：決定排行榜上的名字（可以是舊表的名字＝認領舊戰績，或新名字）
async function claimName(uid, email, rawName) {
  const name = String(rawName || "").trim().replace(/\s+/g, " ").slice(0, 12);
  if (!name) return { ok: false, error: "name" };
  const accRef = db.doc(`accounts/${uid}`);
  const nameRef = db.doc(`names/${nameKey(name)}`);
  return db.runTransaction(async (tx) => {
    const [acc, nm] = await Promise.all([tx.get(accRef), tx.get(nameRef)]);
    if (acc.exists) return { ok: true, account: acc.data() };
    if (nm.exists && nm.data().uid !== uid) return { ok: false, error: "taken" };
    const account = { name, email: email || null, at: new Date().toISOString() };
    tx.set(accRef, account);
    tx.set(nameRef, { uid, name });
    return { ok: true, account };
  });
}

module.exports = { init, recordSansha, status, sanshaStats, verifyToken, getAccount, claimableNames, claimName, ready: () => !!(db && authApi) };
