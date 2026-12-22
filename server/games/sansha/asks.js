// 詢問的共用格式：每個詢問都帶 validate（檢查答案）、bot（隨機合法答案，模擬器用）、def（逾時預設）
// data 是給畫面看的公開內容（選項清單），畫面不用自己算哪些能選
const { bad } = require("./engine-errors");

// 12-18 使用者：先全部改 30 秒，跟朋友玩一陣子再縮短。原本：回應 6 秒、無懈 5 秒、選擇 15 秒、棄牌 15 秒、南蠻萬箭 20 秒
const RESPOND_MS = 30000; // 回應窗口（閃、桃）
const WUXIE_MS = 30000; // 無懈可擊窗口
const CHOOSE_MS = 30000; // 一般選擇（要不要發動技能、選目標、選牌）
const PLAY_MS = 30000; // 出牌階段：每出一張重新算（12-16 使用者）
const PLAY_TOTAL_MS = 180000; // 出牌階段整段上限 3 分鐘
const DISCARD_MS = 30000; // 棄牌階段
const AOE_MS = 30000; // 南蠻、萬箭大彈窗：雙方同時選（12-16）
const GUANXING_MS = 30000; // 觀星排五張牌（12-16 使用者：太快）

function pickN(arr, n, rng) {
  const a = [...arr];
  const out = [];
  while (out.length < n && a.length) out.push(a.splice(Math.floor(rng() * a.length), 1)[0]);
  return out;
}

// 要不要（發動）：答案 { yes: true|false }
function yesNo(prompt, { def = false, timeout = CHOOSE_MS, data } = {}) {
  return {
    prompt,
    data: Object.assign({ type: "yesNo" }, data || {}),
    def: { yes: def },
    timeout,
    validate: (a) => ({ yes: !!(a && a.yes) }),
    bot: (rng) => ({ yes: rng() < 0.6 }),
  };
}

// 從一組選項挑一個：choices [{ v, label }]；答案 { v }
function pickOne(prompt, choices, { def, timeout = CHOOSE_MS, data } = {}) {
  const vs = choices.map((c) => c.v);
  return {
    prompt,
    data: Object.assign({ type: "pickOne", choices }, data || {}),
    def: { v: def !== undefined ? def : vs[0] },
    timeout,
    validate: (a) => {
      if (!a || !vs.includes(a.v)) throw bad("選項不合法");
      return { v: a.v };
    },
    bot: (rng) => ({ v: vs[Math.floor(rng() * vs.length)] }),
  };
}

// 選牌：from 是牌 id 陣列；答案 { cards: [id] }；min 0 代表可以不選（＝放棄）
function pickCards(prompt, from, { min = 1, max = 1, def, timeout = CHOOSE_MS, data, check } = {}) {
  const ids = from.map((c) => (typeof c === "string" ? c : c.id));
  return {
    prompt,
    data: Object.assign({ type: "pickCards", cards: ids, min, max }, data || {}),
    def: { cards: def || ids.slice(ids.length - min) },
    timeout,
    validate: (a) => {
      const cs = a && Array.isArray(a.cards) ? a.cards.map(String) : [];
      if (new Set(cs).size !== cs.length) throw bad("選了重複的牌");
      if (cs.length < min || cs.length > max) throw bad(`要選 ${min === max ? min : `${min}～${max}`} 張`);
      if (!cs.every((c) => ids.includes(c))) throw bad("不能選這張牌");
      if (check && !check(cs)) throw bad("這樣選不合規則");
      return { cards: cs };
    },
    bot: (rng) => {
      for (let t = 0; t < 20; t++) {
        const n = min + Math.floor(rng() * (Math.min(max, ids.length) - min + 1));
        const cs = pickN(ids, n, rng);
        if (!check || check(cs)) return { cards: cs };
      }
      return { cards: ids.slice(0, min) };
    },
  };
}

// 選目標：from 是武將 id 陣列；答案 { targets: [id] }
function pickTargets(prompt, from, { min = 1, max = 1, def, timeout = CHOOSE_MS, data, check } = {}) {
  return {
    prompt,
    data: Object.assign({ type: "pickTargets", targets: from, min, max }, data || {}),
    def: { targets: def || from.slice(0, min) },
    timeout,
    validate: (a) => {
      const ts = a && Array.isArray(a.targets) ? a.targets.map(String) : [];
      if (new Set(ts).size !== ts.length) throw bad("目標重複");
      if (ts.length < min || ts.length > max) throw bad("目標數量不對");
      if (!ts.every((t) => from.includes(t))) throw bad("不能選這個目標");
      if (check && !check(ts)) throw bad("這樣選不合規則");
      return { targets: ts };
    },
    bot: (rng) => {
      for (let t = 0; t < 20; t++) {
        const n = min + Math.floor(rng() * (Math.min(max, from.length) - min + 1));
        const ts = pickN(from, n, rng);
        if (!check || check(ts)) return { targets: ts };
      }
      return { targets: def || from.slice(0, min) };
    },
  };
}

// 選牌＋選目標一起（流離、天香）：答案 { card, target } 或 { pass: true }
function cardAndTarget(prompt, cards, targets, { timeout = CHOOSE_MS, data } = {}) {
  const cids = cards.map((c) => c.id);
  return {
    prompt,
    data: Object.assign({ type: "cardAndTarget", cards: cids, targets }, data || {}),
    def: { pass: true },
    timeout,
    validate: (a) => {
      if (!a || a.pass || !a.card) return { pass: true };
      if (!cids.includes(String(a.card)) || !targets.includes(String(a.target))) throw bad("選擇不合法");
      return { card: String(a.card), target: String(a.target) };
    },
    bot: (rng) => (rng() < 0.4 || !cids.length || !targets.length ? { pass: true } : { card: cids[Math.floor(rng() * cids.length)], target: targets[Math.floor(rng() * targets.length)] }),
  };
}

module.exports = { yesNo, pickOne, pickCards, pickTargets, cardAndTarget, pickN, RESPOND_MS, WUXIE_MS, CHOOSE_MS, PLAY_MS, PLAY_TOTAL_MS, DISCARD_MS, GUANXING_MS, AOE_MS };
