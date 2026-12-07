// 大螢幕語音（Azure Neural TTS）代理：POST /api/tts {text, lang} → audio/mpeg
// - 金鑰只放環境變數 AZURE_SPEECH_KEY / AZURE_SPEECH_REGION，沒設就回 503（前端改用內建語音）
// - 快取只放記憶體（最近 MAX_CACHE 句），不寫檔；Render 休眠或重新部署就清空
// - 防濫用：每句字數上限、每個 IP 每分鐘次數上限、每月字數上限（記憶體計數，重開會歸零；
//   真正的保險是 Azure F0 免費方案本身用完就停，不會收費）
const express = require("express");

const KEY = process.env.AZURE_SPEECH_KEY || "";
const REGION = (process.env.AZURE_SPEECH_REGION || "").trim().toLowerCase();

const MAX_CHARS = 200; // 每句字數上限
const MAX_CACHE = 300; // 記憶體快取句數
const PER_IP_PER_MIN = 30; // 每個 IP 每分鐘最多幾次「沒命中快取」的請求
const MONTHLY_CHARS = 400000; // F0 每月 50 萬字，留 10 萬字緩衝
const TIMEOUT_MS = 8000;
const RATE = "+10%"; // 語速稍快

// 只允許這兩個聲音（12-07 決定：中文曉臻、英文 Jenny）
const VOICES = {
  zh: { lang: "zh-TW", name: "zh-TW-HsiaoChenNeural" },
  en: { lang: "en-US", name: "en-US-JennyNeural" },
};

const enabled = () => !!(KEY && REGION);

const cache = new Map(); // key -> Buffer（Map 保持插入順序，用來做 LRU）
const inflight = new Map(); // key -> Promise<Buffer>，同一句同時被要求只打一次 Azure
const ipHits = new Map(); // ip -> { min, n }
let month = "";
let monthChars = 0;

function pickVoice(lang) {
  return String(lang || "").toLowerCase().startsWith("en") ? VOICES.en : VOICES.zh;
}

const xmlEsc = (s) => s.replace(/[<>&"']/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" }[c]));

function ssml(text, v) {
  return `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="${v.lang}"><voice name="${v.name}"><prosody rate="${RATE}">${xmlEsc(text)}</prosody></voice></speak>`;
}

function cacheGet(k) {
  const b = cache.get(k);
  if (!b) return null;
  cache.delete(k); // 移到最後 = 最近用過
  cache.set(k, b);
  return b;
}
function cachePut(k, b) {
  cache.set(k, b);
  while (cache.size > MAX_CACHE) cache.delete(cache.keys().next().value);
}

function allowIp(ip) {
  const min = Math.floor(Date.now() / 60000);
  const h = ipHits.get(ip);
  if (!h || h.min !== min) {
    ipHits.set(ip, { min, n: 1 });
    if (ipHits.size > 1000) for (const [k, v] of ipHits) if (v.min !== min) ipHits.delete(k);
    return true;
  }
  h.n++;
  return h.n <= PER_IP_PER_MIN;
}

function monthOk(n) {
  const m = new Date().toISOString().slice(0, 7);
  if (m !== month) {
    month = m;
    monthChars = 0;
  }
  return monthChars + n <= MONTHLY_CHARS;
}

async function synth(text, v) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const r = await fetch(`https://${REGION}.tts.speech.microsoft.com/cognitiveservices/v1`, {
      method: "POST",
      headers: {
        "Ocp-Apim-Subscription-Key": KEY,
        "Content-Type": "application/ssml+xml",
        "X-Microsoft-OutputFormat": "audio-24khz-48kbitrate-mono-mp3",
        "User-Agent": "party-games",
      },
      body: ssml(text, v),
      signal: ctrl.signal,
    });
    if (!r.ok) {
      const err = new Error("azure " + r.status);
      err.status = r.status;
      throw err;
    }
    return Buffer.from(await r.arrayBuffer());
  } finally {
    clearTimeout(timer);
  }
}

function createTtsRouter() {
  const router = express.Router();
  router.post("/api/tts", express.json({ limit: "4kb" }), async (req, res) => {
    if (!enabled()) return res.status(503).json({ error: "tts-off" });
    const text = String((req.body && req.body.text) || "").replace(/\s+/g, " ").trim();
    if (!text || text.length > MAX_CHARS) return res.status(400).json({ error: "bad-text" });
    const v = pickVoice(req.body.lang);
    // 快取的鍵包含聲音和語速：之後改語速不會拿到舊音檔
    const k = `${v.name}|${RATE}|${text}`;

    const hit = cacheGet(k);
    if (hit) return res.type("audio/mpeg").set("X-TTS-Cache", "hit").send(hit);

    if (!inflight.has(k)) {
      if (!allowIp(req.ip || "?")) return res.status(429).json({ error: "rate" });
      if (!monthOk(text.length)) return res.status(429).json({ error: "monthly" });
      monthChars += text.length;
      const p = synth(text, v)
        .then((b) => {
          cachePut(k, b);
          return b;
        })
        .finally(() => inflight.delete(k));
      inflight.set(k, p);
    }
    try {
      const b = await inflight.get(k);
      res.type("audio/mpeg").set("X-TTS-Cache", "miss").send(b);
    } catch (e) {
      console.warn("[tts] failed:", e.message);
      res.status(502).json({ error: "upstream" });
    }
  });
  // JSON 格式錯誤：回簡單的 400，不要把錯誤細節吐給瀏覽器
  router.use("/api/tts", (err, req, res, next) => res.status(400).json({ error: "bad-json" }));
  return router;
}

module.exports = { createTtsRouter, ttsEnabled: enabled };
