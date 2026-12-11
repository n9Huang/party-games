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
function createGame(id, room, options) {
  return new GAMES[id](room, options);
}

module.exports = { listGames, hasGame, gameMeta, createGame };
