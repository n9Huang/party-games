// 遊戲清單。之後新增遊戲：在這個資料夾加一個檔案，然後登記在下面。
const BuzzerGame = require("./buzzer");
const QuizGame = require("./quiz");
const BingoGame = require("./bingo");
const DrawGame = require("./draw");
const CurlingGame = require("./curling");
const MarbleGame = require("./marble");

// 順序＝大廳遊戲卡順序
const GAMES = {
  buzzer: BuzzerGame,
  quiz: QuizGame,
  bingo: BingoGame,
  draw: DrawGame,
  curling: CurlingGame,
  marble: MarbleGame,
};

// 還沒做的遊戲，先在大廳顯示「即將推出」
// 遊戲卡欄位：tag（左上標籤）、minPlayers／maxPlayers（沒寫＝1／房間上限）、minutes（一局約幾分鐘）、
// level（難度 1–5）、color（卡片上半漸層兩色）、theme（"dark"＝整局深色）
const COMING_SOON = [
  { id: "spy", name: "誰是臥底", icon: "🕵️", description: "大家拿到同一個詞，只有臥底不一樣，投票抓出臥底",
    tag: "🌙 推理類", minPlayers: 4, maxPlayers: 12, minutes: 15, level: 3, color: ["#131b2e", "#5c0002"], theme: "dark" },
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
    onHostAction(type) {
      if (type === "next") this.begin();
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
