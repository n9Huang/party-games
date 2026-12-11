// 殺三國資料檢查：補武將、補圖之後跑一次
// 用法：node tools/sansha-check.js
// 檢查：heroes.json 欄位、技能都有說明和程式、外觀設定、頭像檔（尺寸、大小）
const fs = require("fs");
const path = require("path");
const ROOT = path.join(__dirname, "..");
const HEROES = require("../data/sansha/heroes.json").heroes;
const TEXT = require("../data/sansha/skill-text.json").skills;
const { SKILLS } = require("../server/games/sansha/skills");
const IMG_DIR = path.join(ROOT, "public/img/sansha");

const HATS = ["crown", "helmet", "daoguan", "turban", "bun", "twinbun", "pony"];
const BEARDS = ["none", "short", "goatee", "long", "bushy"];
const KINGDOMS = ["wei", "shu", "wu", "qun"];
const errs = [];
const warns = [];

// 讀圖片寬高（JPG、PNG；不用另外裝套件）
function imgSize(file) {
  const b = fs.readFileSync(file);
  if (b[0] === 0x89 && b[1] === 0x50) return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
  if (b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i < b.length) {
      if (b[i] !== 0xff) return null;
      const m = b[i + 1];
      const len = b.readUInt16BE(i + 2);
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { h: b.readUInt16BE(i + 5), w: b.readUInt16BE(i + 7) };
      i += 2 + len;
    }
  }
  return null;
}

const keys = new Set();
const rows = [];
for (const h of HEROES) {
  const who = `${h.name || "?"}（${h.key || "?"}）`;
  if (!/^[a-z][a-z0-9]*$/.test(h.key || "")) errs.push(`${who}：代號只能用小寫英文和數字`);
  if (keys.has(h.key)) errs.push(`${who}：代號重複`);
  keys.add(h.key);
  if (!KINGDOMS.includes(h.kingdom)) errs.push(`${who}：國家要是 ${KINGDOMS.join("／")}`);
  if (!(h.hp >= 1 && h.hp <= 8)) errs.push(`${who}：血量要在 1～8`);
  if (!["m", "f"].includes(h.gender)) errs.push(`${who}：性別要是 m 或 f`);
  for (const s of h.skills || []) {
    if (!TEXT[s]) errs.push(`${who}：技能 ${s} 沒有說明（data/sansha/skill-text.json）`);
    if (!SKILLS[s]) errs.push(`${who}：技能 ${s} 還沒有程式（server/games/sansha/skills.js）`);
    else if (TEXT[s] && TEXT[s].draft) warns.push(`${who}：技能【${TEXT[s].name}】暫用三國殺，公開前要換`);
  }
  const L = h.look || {};
  if (!h.look) warns.push(`${who}：沒有 look，3D 角色會用預設外觀`);
  if (L.hat && !HATS.includes(L.hat)) errs.push(`${who}：hat 要是 ${HATS.join("／")}`);
  if (L.beard && !BEARDS.includes(L.beard)) errs.push(`${who}：beard 要是 ${BEARDS.join("／")}`);
  let img = null;
  for (const ext of ["webp", "jpg", "png"]) {
    const f = path.join(IMG_DIR, `${h.key}.${ext}`);
    if (fs.existsSync(f)) img = f;
  }
  if (img) {
    const kb = Math.round(fs.statSync(img).size / 1024);
    const sz = /\.webp$/.test(img) ? null : imgSize(img);
    if (kb > 300) warns.push(`${who}：頭像 ${kb}KB，建議 300KB 以內（iPad 載入比較快）`);
    if (sz && Math.abs(sz.w / sz.h - 2 / 3) > 0.05) warns.push(`${who}：頭像 ${sz.w}×${sz.h}，建議直式 2:3（例如 512×768），畫面會裁切`);
    rows.push(`  ${h.name}：有頭像 ${path.basename(img)}${sz ? ` ${sz.w}×${sz.h}` : ""} ${kb}KB`);
  } else rows.push(`  ${h.name}：沒有頭像（顯示名字字卡）→ 放 public/img/sansha/${h.key}.jpg`);
}
for (const f of fs.readdirSync(IMG_DIR)) {
  const k = f.replace(/\.(jpg|png|webp)$/, "");
  if (!keys.has(k)) warns.push(`public/img/sansha/${f}：沒有對應的武將代號（檔名要跟代號一樣）`);
}

console.log(`殺三國資料檢查：${HEROES.length} 位武將`);
console.log(rows.join("\n"));
if (warns.length) console.log(`\n提醒（${warns.length}）：\n  ` + warns.join("\n  "));
if (errs.length) {
  console.log(`\n錯誤（${errs.length}）：\n  ` + errs.join("\n  "));
  process.exit(1);
}
console.log("\n沒有錯誤");
