// 給玩家看的錯誤：帶 key（前端翻譯）＋繁中訊息（備援、伺服器 log 用）。
// 例：throw new GameError("err.roomFull", `房間已滿（最多 ${n} 人）`, { max: n })
class GameError extends Error {
  constructor(key, message, vars) {
    super(message);
    this.key = key;
    this.vars = vars || null;
  }
}
// socket 回覆用：{ ok:false, error, errorKey, vars }
function errorPayload(e) {
  const out = { ok: false, error: (e && e.message) || String(e) };
  if (e && e.key) {
    out.errorKey = e.key;
    if (e.vars) out.vars = e.vars;
  }
  return out;
}
module.exports = { GameError, errorPayload };
