// 舊三國殺勝負表（Google 試算表「三國殺殺殺」→「主副將」）→ data/sansha/legacy-matches.json
// 用法：node tools/sansha-legacy-build.js
// 來源：data/sansha/legacy/matches-raw.tsv（原樣照抄）、data/sansha/legacy/cards.csv（舊卡號 → 現在武將對照，可手改）
// 舊表規則：贏方有填武將的那一列是新的一場；後面贏方空白的列是同一場的其他輸家（3、4 人局）。
// 勝只算每場一次、每位輸家各記一敗 → 跟舊表「排行」工作表的數字一致。
const fs = require("fs");
const path = require("path");

const DIR = path.join(__dirname, "..", "data", "sansha");
const NAMES = { O: "Oliver", J: "j", NAP: "Nap", PONPON: "Ponpon" }; // 舊表名字統一（O ＝ Oliver）
// 舊表打錯的卡號（12-14 使用者確認）：Yj806＝沮授、Yj023＝曹植、Shu0077＝孫狼
const ALIAS = { YJ806: "YJ306", YJ023: "YJ001", SHU0077: "SHU077" };
const CODE_RE = /^(@SP|JSP|MOL|WEI|SHU|WU|QUN|SP|RE|OL|YJ|YC)(\d+)(\.\d+)?$/;

function readCards() {
  const text = fs.readFileSync(path.join(DIR, "legacy", "cards.csv"), "utf8").replace(/^﻿/, "");
  const cards = {};
  for (const line of text.trim().split(/\r?\n/).slice(1)) {
    const [code, name, edition, hero] = line.split(",");
    cards[code] = { name, edition, hero: hero || null };
  }
  return cards;
}

function normCode(raw) {
  const c = String(raw || "").trim().toUpperCase().replace("M.OL", "MOL");
  if (!c) return null;
  const m = c.match(CODE_RE);
  if (!m) return c; // 讀不懂的照原樣留著
  const [, p, num, suf] = m;
  const code = p + (num.length < 3 ? num.padStart(3, "0") : num) + (suf || "");
  return ALIAS[code] || code;
}

function playerName(raw) {
  const s = String(raw || "").trim();
  return NAMES[s.toUpperCase()] || s;
}

// "2017/1/1 下午 10:16:16"（台灣時間）→ ISO
function toIso(s) {
  const m = String(s).match(/(\d+)\/(\d+)\/(\d+)\s*(上午|下午)\s*(\d+):(\d+):(\d+)/);
  if (!m) throw new Error("時間格式看不懂：" + s);
  let [, y, mo, d, ap, h, mi, se] = m;
  h = Number(h) % 12 + (ap === "下午" ? 12 : 0);
  const pad = (n) => String(n).padStart(2, "0");
  return `${y}-${pad(mo)}-${pad(d)}T${pad(h)}:${pad(mi)}:${pad(se)}+08:00`;
}

function build() {
  const cards = readCards();
  const hero = (raw) => {
    const code = normCode(raw);
    if (!code) return null;
    const c = cards[code];
    return { code, name: c ? c.name : null, hero: c ? c.hero : null };
  };
  const rows = fs.readFileSync(path.join(DIR, "legacy", "matches-raw.tsv"), "utf8").trim().split(/\r?\n/).slice(1).map((l) => l.split("\t"));
  const matches = [];
  let cur = null;
  rows.forEach((r, i) => {
    const [at, w, wm, ws, l, lm, ls] = r;
    const loser = { name: playerName(l), main: hero(lm), sub: hero(ls) };
    const startsGame = (wm || "").trim() || (ws || "").trim();
    if (!startsGame && cur && playerName(w) !== cur.winner.name) {
      // 舊表本身的筆誤（例如 2017/2/27 22:35:35）：照舊表的算法，當成上一場的輸家，不另外算一勝
      console.warn(`第 ${i + 2} 列：贏家 ${playerName(w)} 跟這一場的贏家 ${cur.winner.name} 不同，照舊表算法併進上一場`);
    }
    if (startsGame || !cur) {
      cur = { id: `legacy-${String(matches.length + 1).padStart(3, "0")}`, source: "import", mode: "legacy", at: toIso(at), row: i + 2, winner: { name: playerName(w), main: hero(wm), sub: hero(ws) }, losers: [] };
      matches.push(cur);
    }
    cur.losers.push(loser);
  });
  // 12-14 使用者：只匯 1 對 1（多人局不算）
  return matches.filter((m) => m.losers.length === 1).map((m, i) => ({ ...m, id: `legacy-${String(i + 1).padStart(3, "0")}` }));
}

if (require.main === module) {
  const matches = build();
  fs.writeFileSync(path.join(DIR, "legacy-matches.json"), JSON.stringify({ note: "舊三國殺勝負表匯入，由 tools/sansha-legacy-build.js 產生，不要手改", matches }, null, 1) + "\n");
  console.log(`寫出 ${matches.length} 場`);
}
module.exports = { build };
