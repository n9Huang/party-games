// 殺三國共用的錯誤：bad（答案不合法，回給手機）、GameOver（主將陣亡，整局結束）
const { GameError } = require("../../errors");

function bad(msg) {
  return new GameError("err.sansha.invalid", msg);
}

class GameOver {
  constructor(winner) {
    this.winner = winner;
  }
}

module.exports = { bad, GameOver };
