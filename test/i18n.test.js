// 多國語言檢查（規範見 頁面架構規範.md「多國語言」）：
// 1. 程式裡用到的 key（t("…")、data-i18n="…"、伺服器 GameError("…")、messageKey）都要在繁中語言檔裡
// 2. 英文缺幾個 key 只報告、不算失敗（缺的會自動顯示繁中）
// 3. 前端 js 不准再寫死中文（i18n.js、debug.js 例外；註解不算）
//    殺三國（sansha-*.js）例外：12-11 使用者決定只做中文（技能文字公開前要重寫，到時再翻譯）
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const PUB = path.join(ROOT, "public");
const read = (p) => fs.readFileSync(p, "utf8");
const json = (p) => JSON.parse(read(p));
const ls = (dir, re) => fs.readdirSync(dir).filter((f) => re.test(f)).map((f) => path.join(dir, f));

const zh = { ...json(path.join(PUB, "i18n", "zh-TW.json")) };
const en = { ...json(path.join(PUB, "i18n", "en.json")) };
for (const f of ls(path.join(PUB, "i18n"), /^[a-z0-9]+\.zh-TW\.json$/)) Object.assign(zh, json(f));
for (const f of ls(path.join(PUB, "i18n"), /^[a-z0-9]+\.en\.json$/)) Object.assign(en, json(f));

const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");

const files = [
  ...ls(PUB, /\.html$/),
  ...ls(path.join(PUB, "js"), /\.js$/),
  ...ls(path.join(PUB, "js", "games"), /\.js$/),
  ...ls(path.join(ROOT, "server"), /\.js$/),
  ...ls(path.join(ROOT, "server", "games"), /\.js$/),
  ...ls(path.join(ROOT, "server", "games", "bingo"), /\.js$/),
];

function usedKeys() {
  const keys = new Map(); // key -> 檔名
  const pats = [
    /\b(?:t|t2|tIn)\(\s*"([a-zA-Z0-9_.]+)"/g,
    /data-i18n(?:-title|-placeholder)?="([a-zA-Z0-9_.]+)"/g,
    /GameError\(\s*"([a-zA-Z0-9_.]+)"/g,
    /messageKey:\s*"([a-zA-Z0-9_.]+)"/g,
  ];
  for (const f of files) {
    const s = stripComments(read(f));
    for (const re of pats) for (const m of s.matchAll(re)) if (!keys.has(m[1])) keys.set(m[1], path.relative(ROOT, f));
  }
  return keys;
}

test("程式用到的 key 都有繁中翻譯", () => {
  const missing = [...usedKeys()].filter(([k]) => !(k in zh)).map(([k, f]) => `${k}（${f}）`);
  assert.deepStrictEqual(missing, [], "繁中語言檔缺少：\n" + missing.join("\n"));
});

test("{變數} 在繁中和英文一致", () => {
  const vars = (s) => [...String(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(",");
  const bad = Object.keys(en).filter((k) => k in zh && vars(zh[k]) !== vars(en[k]));
  assert.deepStrictEqual(bad, [], "變數不一致：" + bad.join(", "));
});

test("英文缺漏報告（不算失敗）", (t) => {
  const missing = Object.keys(zh).filter((k) => !(k in en));
  t.diagnostic(`英文缺 ${missing.length} 個 key${missing.length ? "：" + missing.slice(0, 20).join(", ") : ""}`);
});

test("前端 js 沒有寫死中文", () => {
  const CJK = /[一-鿿㐀-䶿　-〿！-～]/;
  const exempt = new Set(["i18n.js", "debug.js"]);
  const hits = [];
  for (const f of [...ls(path.join(PUB, "js"), /\.js$/), ...ls(path.join(PUB, "js", "games"), /\.js$/)]) {
    if (exempt.has(path.basename(f)) || /^sansha-/.test(path.basename(f))) continue;
    stripComments(read(f))
      .split("\n")
      .forEach((line, i) => CJK.test(line) && hits.push(`${path.relative(ROOT, f)}:${i + 1}  ${line.trim().slice(0, 80)}`));
  }
  assert.deepStrictEqual(hits, [], "請改用 PG.t()：\n" + hits.join("\n"));
});
