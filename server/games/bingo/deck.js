// 牌堆（純邏輯）。115 張 = 75 數字牌 + 40 功能牌（12-05 決定 A：規格的 20 張 ×2，開局每人先發 1 張）。
// 陣列尾端是牌堆頂（pop 抽牌）。
// 規則（12-05 決定 #1 #2）：補抽數字、三選一、大富豪翻牌時遇到功能牌 → 洗回牌堆隨機位置，再往下抽，直到抽到數字牌。

const fs = require("fs");
const path = require("path");
const { shuffle } = require("./board");

// 功能牌種類與張數。kind → { name, cat, count, spec }
// count = 目前使用的張數（決定 A：規格 ×2）；spec = 規格第 1 頁原本的張數（模擬程式 --classic 用）
// cat：attack 攻擊（自己回合用、指定別人）／defense 防禦（被攻擊時）／assist 輔助（自己回合用）／instant 抽到立即發動
const CARDS = {
  steal:    { name: "指定偷取", cat: "attack",  count: 6, spec: 3, icon: "🤏", desc: "偷走別人一格有效格，蓋到自己盤上" },
  reset:    { name: "重置格子", cat: "attack",  count: 4, spec: 2, icon: "🔀", desc: "把某人（也可以是自己）的盤面整個打亂" },
  block:    { name: "抵擋",     cat: "defense", count: 8, spec: 4, icon: "🛡️", desc: "被攻擊時擋下一次；或在行動時棄掉這張，抽號 3 選 1" },
  counter:  { name: "反制",     cat: "defense", count: 2, spec: 1, icon: "🔁", desc: "被攻擊時擋下並反彈：偷取 → 反偷對方兩格；重置 → 改打亂對方；透視 → 反看對方。或在行動時棄掉這張，抽號 3 選 1" },
  callNum:  { name: "指定數字", cat: "assist",  count: 4, spec: 2, icon: "🎯", desc: "指定一個還沒叫過的號碼，全場叫號" },
  prophecy: { name: "預言",     cat: "assist",  count: 4, spec: 2, icon: "🔮", desc: "偷看牌堆最上面 3 張（只有你看得到）" },
  peek:     { name: "透視",     cat: "attack",  count: 2, spec: 1, icon: "👁️", desc: "偷看某人的盤面" }, // 規格歸類「輔助」，但算攻擊、可被擋
  double:   { name: "連抽",     cat: "assist",  count: 2, spec: 1, icon: "⏩", desc: "再抽一張牌，抽完回合結束" },
  wild:     { name: "超級外卡", cat: "assist",  count: 4, spec: 2, icon: "⭐", desc: "在自己任一格蓋外卡章（算已蓋章）" },
  tycoon:   { name: "大富豪",   cat: "instant", count: 2, spec: 1, icon: "💰", desc: "抽到立刻發動：翻 5 個號碼，選 3 個叫號" },
  event:    { name: "全場事件", cat: "instant", count: 2, spec: 1, icon: "🎡", desc: "抽到立刻發動：轉輪盤決定全場事件" },
};
// M2 開放的牌（攻擊／防禦 M3、全場事件 M4 再加；正式遊戲用 M4_COMPOSITION）
const M2_COMPOSITION = { callNum: 4, prophecy: 4, double: 2, wild: 4, tycoon: 2 };
// M3：再加攻擊／防禦（共 38 張功能牌；全場事件 M4）
const M3_COMPOSITION = { ...M2_COMPOSITION, steal: 6, reset: 4, block: 8, counter: 2, peek: 2 };
// M4：再加全場事件（40 張全部）
const M4_COMPOSITION = { ...M3_COMPOSITION, event: 2 };

// 牌面圖片（M4-1）：public/img/bingo/cards/<kind>.webp，有檔案才給網址（?v= 檔案時間，換圖不會拿到舊的）。
// 伺服器啟動時檢查一次，之後加圖要重開伺服器。沒有圖的牌前端照樣用 emoji。
const IMG_DIR = path.join(__dirname, "..", "..", "..", "public", "img", "bingo", "cards");
const IMGS = {};
for (const kind of Object.keys(CARDS)) {
  try {
    const st = fs.statSync(path.join(IMG_DIR, kind + ".webp"));
    IMGS[kind] = `img/bingo/cards/${kind}.webp?v=${Math.floor(st.mtimeMs)}`;
  } catch (e) {
    // 沒有圖：用 emoji
  }
}

function cardInfo(kind) {
  const c = CARDS[kind];
  return c ? { kind, name: c.name, icon: c.icon, desc: c.desc, cat: c.cat, img: IMGS[kind] || null } : null;
}

function isActiveCard(kind) {
  const c = CARDS[kind];
  return !!c && (c.cat === "attack" || c.cat === "assist");
}
function isDefenseCard(kind) {
  return CARDS[kind]?.cat === "defense";
}

class Deck {
  // composition：{ kind: 張數 }，不給就用規格預設（模擬程式用來試別的比例）
  constructor(rng, composition) {
    this.rng = rng;
    this.cards = [];
    for (let n = 1; n <= 75; n++) this.cards.push({ type: "num", n });
    for (const [kind, def] of Object.entries(CARDS)) {
      const count = composition ? composition[kind] || 0 : def.count;
      for (let i = 0; i < count; i++) this.cards.push({ type: "fn", kind });
    }
    shuffle(this.cards, rng);
    this.discard = []; // 用過／丟掉的功能牌（不回牌堆，決定 #10）
  }

  get size() {
    return this.cards.length;
  }
  numbersLeft() {
    return this.cards.reduce((k, c) => k + (c.type === "num" ? 1 : 0), 0);
  }

  // 一般抽牌：牌堆頂一張（數字或功能都可能）
  draw() {
    return this.cards.pop() || null;
  }

  // 把牌洗回牌堆隨機位置
  insertRandom(card) {
    const at = Math.floor(this.rng() * (this.cards.length + 1));
    this.cards.splice(at, 0, card);
  }
  returnCards(cards) {
    for (const c of cards) this.insertRandom(c);
  }

  // 抽一張數字牌：翻到的功能牌洗回去再抽；只剩功能牌時回傳 null
  drawNumber() {
    if (this.numbersLeft() === 0) return null;
    for (;;) {
      const c = this.cards.pop();
      if (c.type === "num") return c;
      this.insertRandom(c);
    }
  }

  // 抽 k 張數字牌（三選一 k=3、大富豪 k=5），不夠就有幾張給幾張
  drawNumbers(k) {
    const out = [];
    while (out.length < k) {
      const c = this.drawNumber();
      if (!c) break;
      out.push(c);
    }
    return out;
  }

  // 開局發牌：從牌堆隨機拿一張主動／防禦牌（不發大富豪、全場事件）；沒有就回傳 null
  dealStartCard() {
    const idx = [];
    this.cards.forEach((c, i) => { if (c.type === "fn" && CARDS[c.kind].cat !== "instant") idx.push(i); });
    if (!idx.length) return null;
    const i = idx[Math.floor(this.rng() * idx.length)];
    return this.cards.splice(i, 1)[0];
  }

  // 預言：偷看牌堆頂 3 張（不改順序）
  peekTop(k = 3) {
    return this.cards.slice(-k).reverse();
  }

  // 指定數字：這個號碼被叫了，從牌堆拿掉，之後不會再抽到
  removeNumber(n) {
    const i = this.cards.findIndex((c) => c.type === "num" && c.n === n);
    if (i >= 0) this.cards.splice(i, 1);
  }

  // 全場事件「牌堆重洗」：只洗剩下的牌堆
  reshuffle() {
    shuffle(this.cards, this.rng);
  }
}

module.exports = { CARDS, M2_COMPOSITION, M3_COMPOSITION, M4_COMPOSITION, cardInfo, Deck, isActiveCard, isDefenseCard };
