// 殺三國排行榜統計：把 sansha_matches 的每一場（舊表匯入＋現在打的）算成榜單和個人頁
// 規則（12-14 使用者定）：
// - 只算 1 對 1；每場贏家 1 勝、輸家 1 敗
// - 玩家用名字分：舊表＝舊名字；新版＝Google 帳號認領的名字（兩邊都登入的場次才算）
// - 玩家榜：10 場以上才排名；武將榜：出場 10 次以上才排名；常勝／常敗、最佳主將／副將：至少 5 場
// - 武將用卡號分：現在的武將用 key；舊表沒對到現在武將的用「legacy:卡號」，名字加註卡號
const fs = require("fs");
const path = require("path");

const DATA = path.join(__dirname, "..", "data", "sansha");
const HEROES = require(path.join(DATA, "heroes.json")).heroes;
const HERO = Object.fromEntries(HEROES.map((h) => [h.key, h]));
const MIN_PLAYER = 10;
const MIN_HERO = 10;
const MIN_PICK = 5;

// 舊卡號 → 國家（cards.csv 最後一欄）；LEGACY_ID：舊卡號 → 現在武將 key（之後才加入的武將，已匯入的舊場次也能對上）
const LEGACY_ID = {};
const LEGACY_KINGDOM = (() => {
  const out = {};
  try {
    const text = fs.readFileSync(path.join(DATA, "legacy", "cards.csv"), "utf8").replace(/^﻿/, "");
    for (const line of text.trim().split(/\r?\n/).slice(1)) {
      const c = line.split(",");
      out[c[0]] = c[5] || null;
      if (c[3] && HERO[c[3]]) LEGACY_ID[c[0]] = c[3];
    }
  } catch (e) {
    /* 沒有對照表就不分國家 */
  }
  return out;
})();

// 一位武將（場上的一格）→ { key, name, current, kingdom }
function heroOf(h) {
  if (!h) return null;
  const key = h.hero && HERO[h.hero] ? h.hero : h.code && LEGACY_ID[h.code];
  if (key) return { key, name: HERO[key].name, current: true, kingdom: HERO[key].kingdom };
  if (h.code) return { key: "legacy:" + h.code, name: `${h.name || "?"}（${h.code}）`, current: false, kingdom: LEGACY_KINGDOM[h.code] || null };
  return null;
}

const rate = (w, l) => (w + l ? Math.round((1000 * w) / (w + l)) / 10 : 0);
const tally = () => ({ w: 0, l: 0 });

function compute(matches) {
  const list = matches
    .filter((m) => m && m.winner && Array.isArray(m.losers) && m.losers.length === 1)
    // 新版：兩邊都有登入才進排行榜（訪客照玩，不上榜；避免跟訪客打來灌勝場）
    .filter((m) => m.source !== "live" || (m.winner.uid && m.losers[0].uid))
    .sort((a, b) => String(a.at).localeCompare(String(b.at)));

  const P = {}; // 名字 → 個人資料
  const H = {}; // 武將 key → 全部
  const HL = {}; // 武將 key → 只算新版（現在遊戲打的）
  const player = (name) =>
    P[name] ||
    (P[name] = { name, w: 0, l: 0, heroes: {}, main: {}, sub: {}, kingdoms: { wei: 0, shu: 0, wu: 0, qun: 0 }, vs: {}, seq: [], last: null });
  const bump = (o, key, name, win) => {
    const t = o[key] || (o[key] = { key, name, w: 0, l: 0 });
    win ? t.w++ : t.l++;
  };

  for (const m of list) {
    const sides = [
      { s: m.winner, win: true, opp: m.losers[0] },
      { s: m.losers[0], win: false, opp: m.winner },
    ];
    for (const { s, win, opp } of sides) {
      const name = String(s.name || "").trim() || "?";
      const p = player(name);
      win ? p.w++ : p.l++;
      p.seq.push(win ? "W" : "L");
      const oname = String(opp.name || "").trim() || "?";
      const v = p.vs[oname] || (p.vs[oname] = tally());
      win ? v.w++ : v.l++;
      const mine = [heroOf(s.main), heroOf(s.sub)];
      const theirs = [heroOf(opp.main), heroOf(opp.sub)];
      p.last = { at: m.at, win, opp: oname, mine: mine.filter(Boolean).map((h) => h.name), theirs: theirs.filter(Boolean).map((h) => h.name) };
      mine.forEach((h, i) => {
        if (!h) return;
        bump(p.heroes, h.key, h.name, win);
        bump(i === 0 ? p.main : p.sub, h.key, h.name, win);
        bump(H, h.key, h.name, win);
        if (m.source === "live") bump(HL, h.key, h.name, win);
        if (h.kingdom && h.kingdom in p.kingdoms) p.kingdoms[h.kingdom]++;
      });
    }
  }

  const players = Object.values(P)
    .map((p) => ({ name: p.name, w: p.w, l: p.l, n: p.w + p.l, rate: rate(p.w, p.l) }))
    .sort((a, b) => b.rate - a.rate || b.n - a.n);
  let rank = 0;
  for (const p of players) p.rank = p.n >= MIN_PLAYER ? ++rank : null;

  const heroRows = (src) =>
    Object.values(src)
      .map((h) => ({ key: h.key, name: h.name, w: h.w, l: h.l, n: h.w + h.l, rate: rate(h.w, h.l), current: !h.key.startsWith("legacy:") }))
      .sort((a, b) => b.rate - a.rate || b.n - a.n);

  const withRate = (o) => Object.values(o).map((h) => ({ key: h.key, name: h.name, w: h.w, l: h.l, n: h.w + h.l, rate: rate(h.w, h.l), current: !h.key.startsWith("legacy:") }));
  const profiles = {};
  for (const p of Object.values(P)) {
    const hs = withRate(p.heroes);
    const picks = hs.filter((h) => h.n >= MIN_PICK);
    const best = (o) => withRate(o).filter((h) => h.n >= MIN_PICK).sort((a, b) => b.rate - a.rate || b.n - a.n)[0] || null;
    const vs = Object.entries(p.vs)
      .map(([name, v]) => ({ name, w: v.w, l: v.l, n: v.w + v.l, rate: rate(v.w, v.l) }))
      .sort((a, b) => b.n - a.n);
    let bestStreak = 0;
    let cur = 0;
    for (const r of p.seq) {
      cur = r === "W" ? cur + 1 : 0;
      bestStreak = Math.max(bestStreak, cur);
    }
    let nowStreak = 0;
    for (let i = p.seq.length - 1; i >= 0 && p.seq[i] === p.seq[p.seq.length - 1]; i--) nowStreak++;
    const row = players.find((x) => x.name === p.name);
    profiles[p.name] = {
      name: p.name,
      w: p.w,
      l: p.l,
      n: p.w + p.l,
      rate: rate(p.w, p.l),
      rank: row ? row.rank : null,
      used: { count: hs.filter((h) => h.current).length, of: HEROES.length },
      most: [...hs].sort((a, b) => b.n - a.n || b.rate - a.rate).slice(0, 3),
      best: [...picks].sort((a, b) => b.rate - a.rate || b.n - a.n).slice(0, 3),
      worst: [...picks].sort((a, b) => a.rate - b.rate || b.n - a.n).slice(0, 3),
      bestMain: best(p.main),
      bestSub: best(p.sub),
      kingdoms: p.kingdoms,
      vs,
      rival: vs[0] || null,
      streak: { best: bestStreak, now: nowStreak, nowWin: p.seq[p.seq.length - 1] === "W" },
      recent: p.seq.slice(-10),
      last: p.last,
    };
  }

  return {
    total: list.length,
    live: list.filter((m) => m.source === "live").length,
    min: { player: MIN_PLAYER, hero: MIN_HERO, pick: MIN_PICK },
    players,
    heroes: heroRows(H),
    heroesLive: heroRows(HL),
    profiles,
  };
}

module.exports = { compute, heroOf };
