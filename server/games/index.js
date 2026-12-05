// 遊戲清單。之後新增遊戲：在這個資料夾加一個檔案，然後登記在下面。
const QuizGame = require("./quiz");

const GAMES = {
  quiz: QuizGame,
};

// 還沒做的遊戲，先在大廳顯示「即將推出」
// 遊戲卡欄位：tag（左上標籤）、minPlayers／maxPlayers（沒寫＝1／房間上限）、minutes（一局約幾分鐘）、
// level（難度 1–5）、color（卡片上半漸層兩色）、theme（"dark"＝整局深色）
const COMING_SOON = [
  { id: "bingo", name: "賓果", icon: "🎱", description: "每人一張不同的卡，輪流指定號碼，先連線的人贏",
    tag: "🎲 運氣類", minPlayers: 2, maxPlayers: 20, minutes: 10, level: 1, color: ["#4b8eff", "#8b3dff"] },
  { id: "draw", name: "我畫你猜", icon: "🎨", description: "一人在 iPad 畫，大家用手機搶答",
    tag: "🖍️ 創意類", minPlayers: 3, maxPlayers: 20, minutes: 15, level: 3, color: ["#00a575", "#63fcc0"] },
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
