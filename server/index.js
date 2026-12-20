// 派對遊戲伺服器：Express 提供網頁，Socket.IO 負責即時連線。
// 同一份程式可以在自己電腦跑（區網），也可以部署到 Render（網際網路）。
const path = require("path");
const os = require("os");
const http = require("http");
const express = require("express");
const QRCode = require("qrcode");
const { Server } = require("socket.io");
const { RoomManager } = require("./rooms");
const { listGames } = require("./games");
const { createTtsRouter, ttsEnabled } = require("./tts");
const records = require("./records");

// 版本號唯一來源：package.json 的 appVersion（部署前要更新，格式 Zm.dd-#）
const APP_VERSION = require("../package.json").appVersion;
const PORT = Number(process.env.PORT) || 3000;
const PUBLIC_URL = (process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || "").replace(/\/$/, "");

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  // 預設要 45 秒才發現斷線，調短一點，手機斷線時大螢幕能比較快顯示
  pingInterval: 10000,
  pingTimeout: 8000,
});

// Render 在代理後面：讓 req.ip 是真正的使用者 IP（語音 API 的每 IP 次數限制要用）
app.set("trust proxy", 1);

// Google 登入的處理頁（/__/auth/…）轉給 Firebase：讓登入視窗跟遊戲同一個網域
// iPhone Safari 會擋跨網域的登入資料，authDomain 用 firebaseapp.com 時登入視窗回不來（12-15 實測卡在「登入中」）
// 做法照 Firebase 官方「redirect best practices」選項 3：自己的網域代理 /__/auth/ 和 /__/firebase/
const FIREBASE_AUTH_HOST = "https://partyking-adb5b.firebaseapp.com";
app.all(/^\/__\/(auth|firebase)\//, express.raw({ type: () => true, limit: "64kb" }), async (req, res) => {
  try {
    const post = req.method === "POST";
    const r = await fetch(FIREBASE_AUTH_HOST + req.originalUrl, {
      method: post ? "POST" : "GET",
      headers: post ? { "content-type": req.get("content-type") || "application/x-www-form-urlencoded" } : {},
      body: post && Buffer.isBuffer(req.body) ? req.body : undefined,
      redirect: "manual",
    });
    res.status(r.status);
    for (const h of ["content-type", "cache-control", "location"]) {
      const v = r.headers.get(h);
      if (v) res.set(h, v);
    }
    res.send(Buffer.from(await r.arrayBuffer()));
  } catch (e) {
    res.status(502).send("auth proxy error");
  }
});

app.use(express.static(path.join(__dirname, "..", "public")));

app.get("/healthz", (req, res) => res.send("ok"));

// 大螢幕用：告訴它手機該連哪個網址（大螢幕自己若開 localhost，手機是連不到的）
app.get("/api/info", (req, res) => {
  res.json({
    version: APP_VERSION,
    publicUrl: PUBLIC_URL || null,
    lanUrls: getLanAddresses().map((ip) => `http://${ip}:${PORT}`),
    games: listGames(),
    tts: ttsEnabled(),
  });
});

// 戰績紀錄（Firestore）連線檢查：上線後用瀏覽器打開，connected: true 就代表金鑰正確
app.get("/api/records/status", async (req, res) => {
  res.json(await records.status());
});
// 殺三國武將列表（12-20）：全部武將＋技能說明，iPad 開局前看、關掉不出場
app.get("/api/sansha/heroes", (req, res) => {
  const G = require("./games/sansha");
  res.json({ heroes: Object.values(G.DEFS.heroes).map((h) => ({ key: h.key, name: h.name, kingdom: h.kingdom, hp: h.hp, skills: h.skills, img: h.img })), skills: G.DEFS.skills, min: G.MIN_HEROES });
});
// 殺三國排行榜資料（玩家榜、武將榜、個人頁）
app.get("/api/records/sansha", async (req, res) => {
  try {
    res.json(await records.sanshaStats());
  } catch (e) {
    res.status(500).json({ error: "stats" });
  }
});
// Google 登入（Firebase Auth）：手機登入後把 idToken 送來，伺服器驗證
app.use("/api/auth", express.json({ limit: "8kb" }));
async function authed(req, res) {
  if (!(await records.init()) || !records.ready()) {
    res.status(503).json({ ok: false, error: "off" });
    return null;
  }
  const u = await records.verifyToken(req.body && req.body.idToken);
  if (!u) res.status(401).json({ ok: false, error: "token" });
  return u;
}
app.post("/api/auth/me", async (req, res) => {
  try {
    const u = await authed(req, res);
    if (!u) return;
    const account = await records.getAccount(u.uid);
    res.json({ ok: true, account, claimable: account ? [] : await records.claimableNames() });
  } catch (e) {
    res.status(500).json({ ok: false, error: "server" });
  }
});
app.post("/api/auth/claim", async (req, res) => {
  try {
    const u = await authed(req, res);
    if (!u) return;
    res.json(await records.claimName(u.uid, u.email, req.body && req.body.name));
  } catch (e) {
    res.status(500).json({ ok: false, error: "server" });
  }
});
records.init();

// 大螢幕語音（Azure）；沒設金鑰時回 503，前端改用內建語音
app.use(createTtsRouter());

app.get("/api/qr.svg", async (req, res) => {
  const text = String(req.query.text || "").slice(0, 500);
  if (!text) return res.status(400).send("missing text");
  try {
    const svg = await QRCode.toString(text, { type: "svg", margin: 1, errorCorrectionLevel: "M" });
    res.type("image/svg+xml").send(svg);
  } catch (e) {
    res.status(500).send("qr error");
  }
});

const rooms = new RoomManager(io);
rooms.attach();

// 找出區網 IP，略過 VMware / VirtualBox / Hyper-V / WSL 這類虛擬網卡
function getLanAddresses() {
  const skip = /vmware|virtualbox|vbox|vethernet|hyper-v|wsl|docker|loopback|bluetooth/i;
  const result = [];
  for (const [name, addrs] of Object.entries(os.networkInterfaces())) {
    if (skip.test(name)) continue;
    for (const a of addrs || []) {
      if (a.family === "IPv4" && !a.internal) result.push(a.address);
    }
  }
  // 一般家用路由器常見的網段排前面；x.x.x.1 通常是虛擬網卡或閘道，排後面
  const score = (ip) => (/^192\.168\./.test(ip) ? 0 : /^10\./.test(ip) ? 1 : 2) + (ip.endsWith(".1") ? 5 : 0);
  return result.sort((a, b) => score(a) - score(b));
}

server.listen(PORT, () => {
  console.log("");
  console.log(`🎉 派對遊戲伺服器已啟動（版本 ${APP_VERSION}）`);
  console.log(`   本機：      http://localhost:${PORT}`);
  for (const ip of getLanAddresses()) console.log(`   區網：      http://${ip}:${PORT}`);
  if (PUBLIC_URL) console.log(`   公開網址：  ${PUBLIC_URL}`);
  console.log("");
  console.log("   大螢幕打開上面的網址 → 選「我是大螢幕」，手機掃 QR Code 加入");
  console.log("");
});
