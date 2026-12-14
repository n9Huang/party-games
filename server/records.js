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

module.exports = { init, recordSansha, status };
