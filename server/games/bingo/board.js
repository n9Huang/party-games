// 賓果盤面（純邏輯，不碰計時與連線）。
// 盤面 = 25 格陣列，索引 12 是 FREE。每格：
//   n       號碼（FREE 為 null）
//   stamped 已蓋章（玩家自己點、或外卡／偷來的章）
//   wild    這個章是外卡／偷來的（不是因為叫號蓋的）
// 「有效格」= FREE、已叫到的號碼、外卡章：聽牌計算與偷取清單都用它（12-05 決定 #3）。
// 「已蓋章」只用在判定能不能喊賓果。

const SIZE = 5;
const FREE = 12;

const LINES = (() => {
  const lines = [];
  for (let r = 0; r < SIZE; r++) lines.push([0, 1, 2, 3, 4].map((c) => r * SIZE + c));
  for (let c = 0; c < SIZE; c++) lines.push([0, 1, 2, 3, 4].map((r) => r * SIZE + c));
  lines.push([0, 6, 12, 18, 24], [4, 8, 12, 16, 20]);
  return lines;
})();

function shuffle(arr, rng) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

// 1–75 隨機取 24 個，不分 B-I-N-G-O 欄
function createBoard(rng) {
  const pool = shuffle(Array.from({ length: 75 }, (_, i) => i + 1), rng).slice(0, 24);
  const cells = [];
  let k = 0;
  for (let i = 0; i < 25; i++) {
    cells.push(i === FREE ? { n: null, stamped: true, wild: false } : { n: pool[k++], stamped: false, wild: false });
  }
  return cells;
}

// 開局排盤：點兩格互換（FREE 不能動）
function swapCells(cells, a, b) {
  if (a === FREE || b === FREE || a === b) return false;
  if (!(a >= 0 && a < 25 && b >= 0 && b < 25)) return false;
  [cells[a], cells[b]] = [cells[b], cells[a]];
  return true;
}

// 打亂 24 格位置；章跟著格子走（格子物件整個搬），FREE 不動
function shuffleBoard(cells, rng) {
  const idx = cells.map((_, i) => i).filter((i) => i !== FREE);
  const moved = shuffle(idx.map((i) => cells[i]), rng);
  idx.forEach((i, k) => { cells[i] = moved[k]; });
}

function isEffective(cell, called) {
  return cell.n === null || cell.wild || called.has(cell.n);
}

function countLines(cells, test) {
  let lines = 0;
  for (const line of LINES) if (line.every((i) => test(cells[i]))) lines++;
  return lines;
}

// 已蓋章的連線數（喊賓果用）
function stampedLines(cells) {
  return countLines(cells, (c) => c.stamped);
}

// 有效格的連線數
function effectiveLines(cells, called) {
  return countLines(cells, (c) => isEffective(c, called));
}

// 聽牌：再一格有效格就達到 target 條線
function isListening(cells, called, target) {
  if (effectiveLines(cells, called) >= target) return false;
  for (let i = 0; i < 25; i++) {
    const c = cells[i];
    if (isEffective(c, called)) continue;
    const lines = countLines(cells, (x) => x === c || isEffective(x, called));
    if (lines >= target) return true;
  }
  return false;
}

// 偷取目標清單：有效格（已叫到或外卡章），FREE 除外
function stealableCells(cells, called) {
  const out = [];
  for (let i = 0; i < 25; i++) if (i !== FREE && isEffective(cells[i], called)) out.push(i);
  return out;
}

// 能蓋外卡章的格子：還沒蓋章的
function unstampedCells(cells) {
  const out = [];
  for (let i = 0; i < 25; i++) if (!cells[i].stamped) out.push(i);
  return out;
}

// 每條線的有效格數（AI 與「天選之人」統計用）
function lineProgress(cells, called) {
  return LINES.map((line) => line.filter((i) => isEffective(cells[i], called)).length);
}

// 還差幾格「已蓋章」才達到 target 條線（分數排名用，決定 S2／S6：只算已蓋章，沒按的不算）
function missingToWin(cells, target = 1) {
  const need = LINES.map((line) => line.filter((i) => !cells[i].stamped));
  let best = 25;
  if (target <= 1) {
    for (const n of need) best = Math.min(best, n.length);
    return best;
  }
  // 2 條線：任兩條線的缺格合起來（交叉的格子只算一次）
  for (let a = 0; a < need.length; a++) {
    for (let b = a + 1; b < need.length; b++) best = Math.min(best, new Set([...need[a], ...need[b]]).size);
  }
  return best;
}

// 已蓋章格數（FREE 不算）
function stampedCount(cells) {
  return cells.filter((c, i) => i !== FREE && c.stamped).length;
}

module.exports = {
  missingToWin, stampedCount,
  SIZE, FREE, LINES, shuffle, createBoard, swapCells, shuffleBoard, isEffective,
  stampedLines, effectiveLines, isListening, stealableCells, unstampedCells, lineProgress,
};
