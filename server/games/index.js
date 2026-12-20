// 遊戲清單。之後新增遊戲：在這個資料夾加一個檔案，然後登記在下面。
const BuzzerGame = require("./buzzer");
const QuizGame = require("./quiz");
const BingoGame = require("./bingo");
const DrawGame = require("./draw");
const CurlingGame = require("./curling");
const MarbleGame = require("./marble");
const SanshaGame = require("./sansha");
const HillHouseGame = require("./hillhouse");

// 順序＝大廳遊戲卡順序
const GAMES = {
  buzzer: BuzzerGame,
  quiz: QuizGame,
  bingo: BingoGame,
  draw: DrawGame,
  curling: CurlingGame,
  marble: MarbleGame,
  sansha: SanshaGame,
  hillhouse: HillHouseGame,
};

// 還沒做的遊戲，先在大廳顯示「即將推出」
// 遊戲卡欄位：tag（左上標籤）、minPlayers／maxPlayers（沒寫＝1／房間上限）、minutes（一局約幾分鐘）、
// level（難度 1–5）、color（卡片上半漸層兩色）、theme（"dark"＝整局深色）
const COMING_SOON = [
  { id: "spy", name: "誰是臥底", icon: "🕵️", description: "大家拿到同一個詞，只有臥底不一樣，投票抓出臥底",
    tag: "🌙 推理類", minPlayers: 4, maxPlayers: 12, minutes: 15, level: 3, color: ["#131b2e", "#5c0002"], theme: "dark" },
  // 12-11 使用者要的「即將推出」入口（規劃見 編修.md 遊戲候選清單、格鬥遊戲/）
  { id: "moonvillage", name: "月夜村", icon: "🌙", description: "不用主持人：天黑後每個人在手機秘密行動，天亮討論、投票找出狼人",
    tag: "🌙 推理類", minPlayers: 5, maxPlayers: 12, minutes: 15, level: 4, color: ["#1b1f4b", "#6b3fa0"], theme: "dark" },
  { id: "bigtwo", name: "大老二", icon: "🃏", description: "傳統大老二，每桌 4 人：手機看自己的牌、出牌，伺服器自動判斷牌型和計分",
    tag: "🃏 卡牌類", minPlayers: 4, maxPlayers: 20, minutes: 15, level: 3, color: ["#0b6e4f", "#c9a227"] },
  { id: "fight", name: "怪獸格鬥", icon: "👾", description: "兩人對打：手機當手把，屬性組合放招，在大螢幕上打出連段",
    tag: "🥊 對戰類", minPlayers: 2, maxPlayers: 2, minutes: 5, level: 4, color: ["#ff5545", "#4b1d8f"], theme: "dark" },
];

function listGames() {
  return [
    ...Object.values(GAMES).map((G) => ({ ...G.meta, available: true })),
    ...COMING_SOON.map((g) => ({ ...g, available: false })),
  ];
}
function hasGame(id) {
  return Object.prototype.hasOwnProperty.call(GAMES, id);
}
function gameMeta(id) {
  return hasGame(id) ? GAMES[id].meta : null;
}
// 開始前的玩法說明卡（12-11 定案）：大螢幕、手機先顯示說明，主持人按「開始」才真的開始。
// 自己已經有說明畫面的遊戲不用再多一步：搶答（intro）、派對冰壺（分隊）、冰上滾球（準備）
const OWN_INTRO = new Set(["quiz", "curling", "marble"]);
const gates = new Map();
function gated(Real) {
  if (gates.has(Real)) return gates.get(Real);
  class HowtoGate {
    constructor(room, options) {
      this.room = room;
      this.options = options;
      this.phase = "howto";
    }
    start() {
      this.room.requestSync();
    }
    // 主持人按開始：換成真正的遊戲（遊戲物件到這時才建立，說明時加入的人也算在內）
    begin() {
      const g = new Real(this.room, this.options);
      this.room.game = g;
      g.start();
    }
    onHostAction(type, data) {
      if (type === "next") this.begin();
      // 說明畫面還能改開局選項（12-20 殺三國武將列表：關掉的武將 off）
      else if (type === "options" && data && typeof data === "object") this.options = { ...(this.options || {}), ...data };
    }
    onPlayerAction() {}
    streamFilter() {
      return null;
    }
    allowReact() {
      return false;
    }
    onPresenceChange() {
      this.room.requestSync();
    }
    onPlayerRemoved() {
      this.room.requestSync();
    }
    dispose() {}
    view() {
      return { id: Real.meta.id, name: Real.meta.name, phase: "howto", paused: false, timerDue: null, pausedRemaining: null };
    }
    screenView() {
      return this.view();
    }
    playerView() {
      return this.view();
    }
  }
  HowtoGate.meta = Real.meta; // 主題（深色）等照原本的遊戲
  gates.set(Real, HowtoGate);
  return HowtoGate;
}
function createGame(id, room, options) {
  const G = OWN_INTRO.has(id) ? GAMES[id] : gated(GAMES[id]);
  return new G(room, options);
}

module.exports = { listGames, hasGame, gameMeta, createGame };
