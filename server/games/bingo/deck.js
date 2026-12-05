// 牌堆（純邏輯）。115 張 = 75 數字牌 + 40 功能牌（12-05 決定 A：規格的 20 張 ×2，開局每人先發 1 張）。
// 陣列尾端是牌堆頂（pop 抽牌）。
// 規則（12-05 決定 #1 #2）：補抽數字、三選一、大富豪翻牌時遇到功能牌 → 洗回牌堆隨機位置，再往下抽，直到抽到數字牌。

const { shuffle } = require("./board");

// 功能牌種類與張數。kind → { name, cat, count, spec }
// count = 目前使用的張數（決定 A：規格 ×2）；spec = 規格第 1 頁原本的張數（模擬程式 --classic 用）
// cat：attack 攻擊（自己回合用、指定別人）／defense 防禦（被攻擊時）／assist 輔助（自己回合用）／instant 抽到立即發動
const CARDS = {
  steal:    { name: "指定偷取", cat: "attack",  count: 6, spec: 3 },
  reset:    { name: "重置格子", cat: "attack",  count: 4, spec: 2 },
  block:    { name: "抵擋",     cat: "defense", count: 8, spec: 4 },
  counter:  { name: "反制",     cat: "defense", count: 2, spec: 1 },
  callNum:  { name: "指定數字", cat: "assist",  count: 4, spec: 2 },
  prophecy: { name: "預言",     cat: "assist",  count: 4, spec: 2 },
  peek:     { name: "透視",     cat: "attack",  count: 2, spec: 1 }, // 規格歸類「輔助」，但算攻擊、可被擋
  double:   { name: "連抽",     cat: "assist",  count: 2, spec: 1 },
  wild:     { name: "超級外卡", cat: "assist",  count: 4, spec: 2 },
  tycoon:   { name: "大富豪",   cat: "instant", count: 2, spec: 1 },
  event:    { name: "全場事件", cat: "instant", count: 2, spec: 1 },
};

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
    this.discard = []; // 用過／丟掉的功能牌（不回牌堆，決定 #10 待確認）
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

module.exports = { CARDS, Deck, isActiveCard, isDefenseCard };
