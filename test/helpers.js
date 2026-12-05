// 測試共用：可重現的亂數、假房間（不用開伺服器和 Socket）
function mulberry32(a) {
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// 假房間：只實作遊戲會用到的介面（rooms.js 的 Room）
function fakeRoom(ids) {
  const players = new Map();
  const room = {
    players,
    voice: false,
    screenSocketId: "screen",
    syncs: 0,
    getPlayer: (id) => players.get(id) || null,
    activePlayerIds: () => [...players.values()].filter((p) => p.socketId).map((p) => p.id),
    getRtt: () => 0,
    requestSync() {
      room.syncs++;
    },
    addScore(id, d) {
      const p = players.get(id);
      if (p) p.score += d;
    },
    add(id) {
      players.set(id, { id, name: "P-" + id, avatar: "🐶", score: 0, socketId: "s-" + id, visible: true, joinedAt: Date.now() });
    },
    // 斷線／暫離／回來
    setStatus(id, status) {
      const p = players.get(id);
      p.socketId = status === "offline" ? null : "s-" + id;
      p.visible = status === "online";
    },
  };
  ids.forEach((id) => room.add(id));
  return room;
}

// 把牌堆裡符合條件的一張牌移到牌堆頂（下一張就抽到它）；牌堆裡沒有的功能牌直接放一張新的
// spec：{ type: "num" }、{ type: "num", n: 7 }、{ type: "fn", kind: "wild" }
function topCard(g, spec) {
  const cards = g.s.deck.cards;
  const i = cards.findIndex((c) => c.type === spec.type && (spec.n === undefined || c.n === spec.n) && (spec.kind === undefined || c.kind === spec.kind));
  const card = i >= 0 ? cards.splice(i, 1)[0] : { type: "fn", kind: spec.kind };
  cards.push(card);
  return card;
}

module.exports = { mulberry32, fakeRoom, topCard };
