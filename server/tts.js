// 大螢幕語音（Azure Neural TTS）代理：POST /api/tts {text, lang, mood} → audio/mpeg
// - mood："excited"（興奮）或 "calm"（一般，預設）；每個語言有首選、備用兩個聲音，首選失敗自動改備用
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
const TIMEOUT_MS = 3000; // 前端最多等 4 秒，首選逾時還有機會改備用
const PRIMARY_DOWN_MS = 10 * 60 * 1000; // 首選失敗後，這段時間直接用備用

// 12-07 決定：首選 曉曉 HD Flash／Isla MAI（使用者在 Azure 試聽選的，都只開放部分區域，目前用 southeastasia）
// 備用 曉臻／Jenny（+10% 語速）。rate：null = 不支援 prosody；styles：支援 express-as 情緒
const VOICES = {
  zh: [
    { lang: "zh-CN", name: "zh-CN-Xiaoxiao2:DragonHDFlashLatestNeural", rate: null, styles: true },
    { lang: "zh-TW", name: "zh-TW-HsiaoChenNeural", rate: "+10%", styles: false },
  ],
  en: [
    { lang: "en-AU", name: "en-AU-Isla:MAI-Voice-2.1-Flash", rate: null, styles: true },
    { lang: "en-US", name: "en-US-JennyNeural", rate: "+10%", styles: true },
  ],
  // 12-12 一二三木頭人「무궁화 꽃이 피었습니다」口令用（只有這個實驗頁會要韓文）
  ko: [
    { lang: "ko-KR", name: "ko-KR-SunHiNeural", rate: null, styles: false },
    { lang: "ko-KR", name: "ko-KR-InJoonNeural", rate: null, styles: false },
  ],
};
const primaryDownUntil = { zh: 0, en: 0, ko: 0 };
// 特別語氣（12-11 山中小屋）：中文換成指定聲線，失敗再退回一般備用聲音；英文照一般聲音
//   fear ＝鬼魂開場（曉睿 害怕）、story ＝事件／預兆牌（曉睿 預設風格）
const MOOD_VOICES = {
  fear: { zh: { lang: "zh-CN", name: "zh-CN-XiaoruiNeural", rate: null, styles: true, style: "fearful" } },
  story: { zh: { lang: "zh-CN", name: "zh-CN-XiaoruiNeural", rate: null, styles: false } },
};
const MOODS = ["calm", "excited", "fear", "story"];

const enabled = () => !!(KEY && REGION);

const cache = new Map(); // key -> Buffer（Map 保持插入順序，用來做 LRU）
const inflight = new Map(); // key -> Promise<Buffer>，同一句同時被要求只打一次 Azure
const ipHits = new Map(); // ip -> { min, n }
let month = "";
let monthChars = 0;

const langKey = (lang) => { const l = String(lang || "").toLowerCase(); return l.startsWith("en") ? "en" : l.startsWith("ko") ? "ko" : "zh"; };

const xmlEsc = (s) => s.replace(/[<>&"']/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" }[c]));

function ssml(text, v, mood) {
  let inner = xmlEsc(text);
  if (v.rate) inner = `<prosody rate="${v.rate}">${inner}</prosody>`;
  if (v.style) inner = `<mstts:express-as style="${v.style}">${inner}</mstts:express-as>`;
  else if (mood === "excited" && v.styles) inner = `<mstts:express-as style="excited">${inner}</mstts:express-as>`;
  return `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xmlns:mstts="http://www.w3.org/2001/mstts" xml:lang="${v.lang}"><voice name="${v.name}">${inner}</voice></speak>`;
}

// 快取的鍵包含聲音、語速、語氣：換任何一個都不會拿到舊音檔
const keyOf = (v, mood, text) => `${v.name}|${v.rate || ""}|${mood}|${text}`;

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

async function synth(text, v, mood) {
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
      body: ssml(text, v, mood),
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

// 同一句同時被要求只打一次 Azure；成功才進快取
function getOrSynth(v, mood, text) {
  const k = keyOf(v, mood, text);
  const hit = cacheGet(k);
  if (hit) return Promise.resolve(hit);
  if (!inflight.has(k)) {
    monthChars += text.length;
    const p = synth(text, v, mood)
      .then((b) => {
        cachePut(k, b);
        return b;
      })
      .finally(() => inflight.delete(k));
    inflight.set(k, p);
  }
  return inflight.get(k);
}

function createTtsRouter() {
  const router = express.Router();
  router.post("/api/tts", express.json({ limit: "4kb" }), async (req, res) => {
    if (!enabled()) return res.status(503).json({ error: "tts-off" });
    const text = String((req.body && req.body.text) || "").replace(/\s+/g, " ").trim();
    if (!text || text.length > MAX_CHARS) return res.status(400).json({ error: "bad-text" });
    const lk = langKey(req.body.lang);
    const mood = MOODS.includes(req.body.mood) ? req.body.mood : "calm";
    const special = MOOD_VOICES[mood] && MOOD_VOICES[mood][lk];
    const [primary, backup] = VOICES[lk];
    const order = special ? [special, backup] : Date.now() < primaryDownUntil[lk] ? [backup] : [primary, backup];
    const send = (b, v, tag) => res.type("audio/mpeg").set("X-TTS-Cache", tag).set("X-TTS-Voice", v.name).send(b);

    const hit = cacheGet(keyOf(order[0], mood, text));
    if (hit) return send(hit, order[0], "hit");

    if (!inflight.has(keyOf(order[0], mood, text))) {
      if (!allowIp(req.ip || "?")) return res.status(429).json({ error: "rate" });
      if (!monthOk(text.length)) return res.status(429).json({ error: "monthly" });
    }
    for (const v of order) {
      try {
        return send(await getOrSynth(v, mood, text), v, "miss");
      } catch (e) {
        console.warn(`[tts] ${v.name} failed:`, e.message);
        if (v === primary) primaryDownUntil[lk] = Date.now() + PRIMARY_DOWN_MS;
      }
    }
    res.status(502).json({ error: "upstream" });
  });
  // JSON 格式錯誤：回簡單的 400，不要把錯誤細節吐給瀏覽器
  router.use("/api/tts", (err, req, res, next) => res.status(400).json({ error: "bad-json" }));
  return router;
}

module.exports = { createTtsRouter, ttsEnabled: enabled };
