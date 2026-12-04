// 遊戲清單。之後新增遊戲：在這個資料夾加一個檔案，然後登記在下面。
const QuizGame = require("./quiz");

const GAMES = {
  quiz: QuizGame,
};

// 還沒做的遊戲，先在大廳顯示「即將推出」
const COMING_SOON = [
  { id: "bingo", name: "賓果", icon: "🎱", description: "每人一張不同的卡，輪流指定號碼，先連線的人贏" },
  { id: "draw", name: "我畫你猜", icon: "🎨", description: "一人在 iPad 畫，大家用手機搶答" },
  { id: "spy", name: "誰是臥底", icon: "🕵️", description: "大家拿到同一個詞，只有臥底不一樣，投票抓出臥底" },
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
function createGame(id, room, options) {
  return new GAMES[id](room, options);
}

module.exports = { listGames, hasGame, createGame };
