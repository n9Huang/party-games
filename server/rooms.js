// 房間系統：建立/加入房間、玩家在線狀態、斷線重連、把狀態個別推送給每支手機。
// 遊戲本身的邏輯放在 games/ 底下，房間只負責「人」和「連線」。
const crypto = require("crypto");
const { createGame, hasGame, gameMeta, listGames } = require("./games");
const { GameError, errorPayload } = require("./errors");
const records = require("./records");
const LANGS = ["zh-TW", "en"]; // 跟 public/js/i18n.js 的 LANGS 一致

const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ"; // 去掉 I、O，避免跟 1、0 搞混
const MAX_PLAYERS = 30;
const ROOM_IDLE_MS = 60 * 60 * 1000; // 沒有任何人連著超過 1 小時，就把房間清掉
const RTT_INTERVAL_MS = 4000;
// 互動按鈕（手機按表情 → 大螢幕飄出來）
const REACT_EMOJIS = ["👏", "😂", "🔥", "❤️", "🎉", "😱"];
const REACT_GAP_MS = 600; // 表情：每人 0.6 秒最多 1 個
const STREAM_PER_SEC = 30; // 即時通道：每支手機每秒最多幾筆
const POKE_GAP_MS = 2000; // 戳一下：每人 2 秒 1 次
// 遠端觀看（12-14）：只看大螢幕畫面、不能按；先只開放這些遊戲（大廳也能看）
const WATCH_GAMES = ["sansha"];
const MAX_WATCHERS = 10;

const cleanLang = (x) => (LANGS.includes(x) ? x : null);

// 最少人數：選項的某個選擇可以改掉（殺三國「對手由電腦出牌」只要 1 人）
function minPlayersOf(meta, options) {
  let min = meta.minPlayers || 1;
  for (const o of meta.options || []) {
    const v = options && options[o.key] !== undefined ? options[o.key] : o.default;
    const c = (o.choices || []).find((x) => x.value === v);
    if (c && c.minPlayers !== undefined) min = c.minPlayers;
  }
  return min;
}

class Room {
  constructor(manager, code) {
    this.manager = manager;
    this.io = manager.io;
    this.code = code;
    this.hostKey = crypto.randomBytes(16).toString("hex");
    this.screenSocketId = null;
    // 第二台大螢幕「資訊板」（12-12 山中小屋雙 iPad）：收大螢幕同一份畫面資料，只能送遊戲指令；
    // 要拿遊戲給的一次性密碼（game.boardKey）才連得上，遊戲沒提供就不能連
    this.boardSocketId = null;
    // 遠端觀看：可多人，收大螢幕同一份畫面資料，不能送任何指令（socket.io 房間 watch:代號）
    this.watchers = new Set();
    this.players = new Map(); // playerId -> player
    this.game = null;
    this.voice = true;
    // 大廳步驟：1 掃碼集結、2 選擇遊戲；存伺服器，手機才知道主持人在做什麼，大螢幕重整也回到同一步
    this.lobby = { step: 1, gameId: "quiz" };
    this.reactAt = new Map(); // playerId -> { emoji: 上次時間, poke: 上次時間 }
    this.lastActive = Date.now();
    this.syncScheduled = false;
    // 房間總分排行（12-18）：每一場（開局到結束、有人得分才算）各記每人分數，總分歸零一起清
    this.rounds = []; // [{ gameId, icon, scores: { playerId: 分數 }, ranksBefore: { playerId: 名次 } }]
    this.curRound = null; // 進行中這局：{ gameId, icon, players: Set, round: 已建立的那一場或 null }
  }

  // ---- 玩家狀態 ----
  // online：連著且畫面開著；away：連著但切到背景或關螢幕；offline：連線斷了（位子保留）
  statusOf(p) {
    if (!p.socketId) return "offline";
    return p.visible ? "online" : "away";
  }
  // 「還在場上」的玩家：在線或暫離（遊戲用這個判斷是否所有人都作答了）
  activePlayerIds() {
    return [...this.players.values()].filter((p) => p.socketId).map((p) => p.id);
  }
  getPlayer(id) {
    return this.players.get(id) || null;
  }
  getRtt(id) {
    const p = this.players.get(id);
    if (!p || !p.socketId) return 0;
    const s = this.io.sockets.sockets.get(p.socketId);
    return (s && s.data.rtt) || 0;
  }
  addScore(id, delta) {
    const p = this.players.get(id);
    if (!p) return;
    const c = this.curRound;
    if (c) {
      if (!c.round) {
        // 這局第一次加分才算一場；先記下開場前的名次（算 ▲▼ 用）
        const ranksBefore = {};
        for (const q of this.players.values()) ranksBefore[q.id] = this.rankOf(q.id);
        c.round = { gameId: c.gameId, icon: c.icon, scores: {}, ranksBefore };
        for (const pid of c.players) c.round.scores[pid] = 0;
        this.rounds.push(c.round);
      }
      c.round.scores[id] = Math.round(((c.round.scores[id] || 0) + delta) * 10) / 10;
    }
    p.score = Math.round((p.score + delta) * 10) / 10;
  }
  resetScores() {
    for (const p of this.players.values()) p.score = 0;
    this.rounds = [];
    if (this.curRound) this.curRound.round = null; // 遊戲進行中按歸零：之後的分數重新算一場
  }
  // 總分排行（大螢幕彈窗用）：還沒有任何一場就回 null（大廳不顯示按鈕）
  scoreboard() {
    if (!this.rounds.length) return null;
    const rounds = this.rounds.map((r) => ({ gameId: r.gameId, icon: r.icon }));
    const last = this.rounds[this.rounds.length - 1];
    const multi = this.rounds.length > 1;
    const rows = [...this.players.values()]
      .sort((a, b) => b.score - a.score || a.joinedAt - b.joinedAt)
      .map((p) => {
        const rank = this.rankOf(p.id);
        const before = last.ranksBefore[p.id];
        const has = (r) => Object.prototype.hasOwnProperty.call(r.scores, p.id);
        return {
          id: p.id,
          name: p.name,
          avatar: p.avatar,
          status: this.statusOf(p),
          score: p.score,
          rank,
          change: multi && before ? before - rank : null, // 正數＝名次往前
          last: has(last) ? last.scores[p.id] : null,
          cells: this.rounds.map((r) => (has(r) ? r.scores[p.id] : null)),
        };
      });
    return { rounds, rows };
  }
  // 手機版：前三名＋自己
  scoreboardFor(id) {
    const b = this.scoreboard();
    if (!b) return null;
    const strip = (r) => ({ id: r.id, name: r.name, avatar: r.avatar, score: r.score, rank: r.rank });
    return { rounds: b.rounds, top: b.rows.slice(0, 3).map(strip), me: b.rows.find((r) => r.id === id) || null };
  }
  counts() {
    const c = { online: 0, away: 0, offline: 0, total: this.players.size };
    for (const p of this.players.values()) c[this.statusOf(p)]++;
    return c;
  }
  publicPlayer(p) {
    return { id: p.id, name: p.name, avatar: p.avatar, status: this.statusOf(p), score: p.score, lang: p.lang };
  }
  // 房間裡玩家用的語言（大螢幕據此決定要不要顯示第二語言小字）
  langs() {
    const set = new Set();
    for (const p of this.players.values()) if (p.socketId && p.lang) set.add(p.lang);
    return [...set];
  }
  rankOf(id) {
    const sorted = [...this.players.values()].sort((a, b) => b.score - a.score);
    const me = this.players.get(id);
    if (!me) return null;
    return sorted.filter((p) => p.score > me.score).length + 1;
  }

  // ---- 同步：同一個時間點，大螢幕和每支手機收到的內容都不一樣 ----
  requestSync() {
    if (this.syncScheduled) return;
    this.syncScheduled = true;
    setImmediate(() => {
      this.syncScheduled = false;
      this.sync();
    });
  }
  // 畫面主題：遊戲 meta 可宣告 theme: "dark"（整局深色，大螢幕＋手機）；沒宣告時大螢幕深色、手機淺色
  themeFor(role) {
    const t = this.game && this.game.constructor.meta && this.game.constructor.meta.theme;
    if (t) return t;
    return role === "screen" ? "dark" : "light";
  }
  // 手機大廳要顯示「主持人正在選：○○」的遊戲卡
  lobbyForPlayer() {
    const g = listGames().find((x) => x.id === this.lobby.gameId);
    const game = g
      ? { id: g.id, name: g.name, icon: g.icon, tag: g.tag, description: g.description, minPlayers: g.minPlayers, maxPlayers: g.maxPlayers, minutes: g.minutes, color: g.color }
      : null;
    return { step: this.lobby.step, game };
  }
  // 互動按鈕：伺服器把關（白名單、頻率、時機），只轉給大螢幕
  react(p, data) {
    const kind = data && data.kind;
    const inLobby = !this.game;
    // 遊戲可以自己決定誰能按表情（例如賓果的觀眾）；沒寫就只有最終排名能按
    const inFinal = this.game && (this.game.allowReact ? this.game.allowReact(p.id) : this.game.phase === "final");
    if (!this.screenSocketId) return;
    const last = this.reactAt.get(p.id) || { emoji: 0, poke: 0 };
    const now = Date.now();
    if (kind === "emoji") {
      const emoji = data.emoji;
      if (!REACT_EMOJIS.includes(emoji) || !(inLobby || inFinal)) return;
      if (now - last.emoji < REACT_GAP_MS) return;
      last.emoji = now;
      this.io.to(this.screenSocketId).to(this.watchChannel()).emit("react", { kind, emoji, playerId: p.id, avatar: p.avatar });
    } else if (kind === "poke") {
      if (!inLobby || this.lobby.step !== 1) return;
      if (now - last.poke < POKE_GAP_MS) return;
      last.poke = now;
      this.io.to(this.screenSocketId).to(this.watchChannel()).emit("react", { kind, playerId: p.id, avatar: p.avatar });
    } else return;
    this.reactAt.set(p.id, last);
  }

  sync() {
    const serverNow = Date.now();
    const players = [...this.players.values()].sort((a, b) => a.joinedAt - b.joinedAt);
    const counts = this.counts();
    if (this.screenSocketId) {
      this.io.to(this.screenSocketId).emit("state", {
        role: "screen",
        serverNow,
        theme: this.themeFor("screen"),
        room: {
          code: this.code,
          voice: this.voice,
          lobby: this.lobby,
          players: players.map((p) => this.publicPlayer(p)),
          counts,
          langs: this.langs(),
          scoreboard: this.game ? null : this.scoreboard(), // 只在大廳送（遊戲中同步很頻繁，不帶）
        },
        game: this.game ? this.game.screenView() : null,
      });
    }
    if (this.boardSocketId) {
      this.io.to(this.boardSocketId).emit("state", {
        role: "board",
        serverNow,
        theme: this.themeFor("screen"),
        room: { code: this.code, voice: this.voice, lobby: this.lobby, players: players.map((p) => this.publicPlayer(p)), counts, langs: this.langs() },
        game: this.game ? this.game.screenView() : null,
      });
    }
    if (this.watchers.size) {
      const blocked = !!this.game && !WATCH_GAMES.includes(this.lobby.gameId); // 開局時 lobby.gameId = 這局的遊戲
      this.io.to(this.watchChannel()).emit("state", {
        role: "watch",
        serverNow,
        theme: this.themeFor("screen"),
        room: { code: this.code, voice: this.voice, lobby: this.lobby, players: players.map((p) => this.publicPlayer(p)), counts, langs: this.langs(), watchBlocked: !!blocked, screenConnected: !!this.screenSocketId },
        game: this.game && !blocked ? this.game.screenView() : null,
      });
    }
    for (const p of players) {
      if (!p.socketId) continue;
      this.io.to(p.socketId).emit("state", {
        role: "player",
        serverNow,
        theme: this.themeFor("player"),
        room: { code: this.code, counts, screenConnected: !!this.screenSocketId, lobby: this.lobbyForPlayer() },
        me: { id: p.id, name: p.name, avatar: p.avatar, score: p.score, rank: this.rankOf(p.id), account: p.account ? p.account.name : null, board: this.game ? null : this.scoreboardFor(p.id) },
        game: this.game ? this.game.playerView(p.id) : null,
      });
    }
  }

  watchChannel() {
    return "watch:" + this.code;
  }

  // ---- 遊戲 ----
  startGame(gameId, options) {
    if (this.game) throw new GameError("err.gameRunning", "已經有遊戲在進行中");
    if (!hasGame(gameId)) throw new GameError("err.noSuchGame", "沒有這個遊戲");
    const active = this.activePlayerIds().length;
    if (active === 0) throw new GameError("err.noPlayers", "還沒有玩家加入");
    const min = minPlayersOf(gameMeta(gameId), options) || 1; // 伺服器把關，不只靠大螢幕停用按鈕
    if (active < min) throw new GameError("err.minPlayers", `這款遊戲至少要 ${min} 人`, { min });
    // 人數上限：只有 meta 宣告 strictMax 的遊戲才由伺服器擋（例如殺三國固定 2 人）；
    // 賓果、你畫我猜的 maxPlayers 20 只是建議人數，房間最多 30 人時照樣能開，不受影響
    const { maxPlayers: max, strictMax } = gameMeta(gameId);
    if (strictMax && max && active > max) throw new GameError("err.maxPlayers", `這款遊戲最多 ${max} 人，請先移出多的玩家`, { max });
    this.lobby.gameId = gameId;
    this.curRound = { gameId, icon: gameMeta(gameId).icon || "", players: new Set(this.activePlayerIds()), round: null };
    this.game = createGame(gameId, this, options || {});
    this.game.start();
    this.requestSync();
  }
  endGame() {
    if (!this.game) return;
    this.game.dispose();
    this.game = null;
    this.curRound = null;
    this.lobby.step = 2; // 一局結束回到「選擇遊戲」
    this.requestSync();
  }

  dispose() {
    if (this.game) this.game.dispose();
    this.game = null;
  }
}

class RoomManager {
  constructor(io) {
    this.io = io;
    this.rooms = new Map();
  }

  newCode() {
    for (let i = 0; i < 1000; i++) {
      let code = "";
      for (let j = 0; j < 4; j++) code += CODE_CHARS[crypto.randomInt(CODE_CHARS.length)];
      if (!this.rooms.has(code)) return code;
    }
    throw new GameError("err.tooManyRooms", "房間太多了");
  }
  get(code) {
    return this.rooms.get(String(code || "").toUpperCase().trim()) || null;
  }

  attach() {
    this.io.on("connection", (socket) => this.onConnection(socket));
    setInterval(() => this.cleanup(), 5 * 60 * 1000).unref();
  }

  cleanup() {
    const now = Date.now();
    for (const [code, room] of this.rooms) {
      const anyoneHere = room.screenSocketId || room.activePlayerIds().length > 0;
      if (anyoneHere) room.lastActive = now;
      else if (now - room.lastActive > ROOM_IDLE_MS) {
        room.dispose();
        this.rooms.delete(code);
      }
    }
  }

  onConnection(socket) {
    socket.data = { role: null, code: null, playerId: null, rtt: null };

    // 定期量來回延遲（RTT），搶答時用來補償每支手機網路快慢不同
    const rttTimer = setInterval(() => {
      const t = Date.now();
      socket.timeout(3000).emit("rtt", (err) => {
        if (err) return;
        const rtt = Date.now() - t;
        socket.data.rtt = socket.data.rtt == null ? rtt : Math.round(socket.data.rtt * 0.7 + rtt * 0.3);
      });
    }, RTT_INTERVAL_MS);

    // 除錯面板用：手機自己量來回延遲
    socket.on("debug:ping", (ack) => typeof ack === "function" && ack(Date.now()));

    const reply = (ack, payload) => typeof ack === "function" && ack(payload);
    const fail = (ack, e) => reply(ack, errorPayload(e));
    const roomOf = () => (socket.data.code ? this.rooms.get(socket.data.code) : null);

    // ---------- 大螢幕 ----------
    const bindScreen = (room) => {
      if (room.screenSocketId && room.screenSocketId !== socket.id) {
        // 同一個房間在別的裝置/分頁重新打開大螢幕：舊的讓位
        this.io.to(room.screenSocketId).emit("replaced", { messageKey: "msg.screenReplaced", message: "大螢幕已在其他裝置開啟" });
      }
      room.screenSocketId = socket.id;
      socket.data.role = "screen";
      socket.data.code = room.code;
      room.lastActive = Date.now();
      room.requestSync();
    };

    socket.on("screen:create", (ack) => {
      try {
        const room = new Room(this, this.newCode());
        this.rooms.set(room.code, room);
        bindScreen(room);
        reply(ack, { ok: true, code: room.code, hostKey: room.hostKey });
      } catch (e) {
        fail(ack, e);
      }
    });

    socket.on("screen:resume", (data, ack) => {
      const room = this.get(data && data.code);
      if (!room || room.hostKey !== (data && data.hostKey)) return reply(ack, errorPayload(new GameError("err.roomGone", "房間已不存在")));
      bindScreen(room);
      reply(ack, { ok: true, code: room.code });
    });

    // 資訊板：用遊戲給的一次性密碼連上（同一房間只留一台，新的取代舊的）
    socket.on("board:join", (data, ack) => {
      const room = this.get(data && data.code);
      const key = room && room.game && room.game.boardKey;
      if (!room || !key || key !== (data && data.key)) return reply(ack, errorPayload(new GameError("err.boardKey", "資訊板連結已失效，請在地圖那台重新掃 QR Code")));
      if (room.boardSocketId && room.boardSocketId !== socket.id) {
        this.io.to(room.boardSocketId).emit("replaced", { messageKey: "msg.boardReplaced", message: "資訊板已在其他裝置開啟" });
      }
      room.boardSocketId = socket.id;
      socket.data.role = "board";
      socket.data.code = room.code;
      room.lastActive = Date.now();
      if (room.game && room.game.onPresenceChange) room.game.onPresenceChange();
      room.requestSync();
      reply(ack, { ok: true, code: room.code });
    });

    // 遠端觀看：只要房號，可多人；只收畫面，不能送指令（screen:cmd 只認大螢幕／資訊板）
    socket.on("watch:join", (data, ack) => {
      const room = this.get(data && data.code);
      if (!room) return reply(ack, errorPayload(new GameError("err.roomGone", "房間已不存在")));
      if (!room.watchers.has(socket.id) && room.watchers.size >= MAX_WATCHERS) {
        return reply(ack, errorPayload(new GameError("err.watchFull", `觀看人數已滿（最多 ${MAX_WATCHERS} 人）`, { max: MAX_WATCHERS })));
      }
      room.watchers.add(socket.id);
      socket.join(room.watchChannel());
      socket.data.role = "watch";
      socket.data.code = room.code;
      room.requestSync();
      reply(ack, { ok: true, code: room.code });
    });

    socket.on("screen:cmd", (data, ack) => {
      const room = roomOf();
      const { cmd, payload } = data || {};
      // 資訊板只能送遊戲指令
      const isBoard = room && socket.data.role === "board" && room.boardSocketId === socket.id && cmd === "game";
      if (!room || (!isBoard && (socket.data.role !== "screen" || room.screenSocketId !== socket.id))) {
        return fail(ack, new GameError("err.notScreen", "你不是這個房間的大螢幕"));
      }
      try {
        if (cmd === "start") room.startGame(payload && payload.gameId, payload && payload.options);
        else if (cmd === "end") room.endGame();
        else if (cmd === "game") {
          if (!room.game) throw new GameError("err.noGame", "目前沒有遊戲");
          room.game.onHostAction(payload && payload.type, (payload && payload.data) || {});
        } else if (cmd === "voice") room.voice = !!(payload && payload.on);
        else if (cmd === "kick") {
          const p = room.getPlayer(payload && payload.playerId);
          if (p) {
            if (p.socketId) this.io.to(p.socketId).emit("kicked", { messageKey: "msg.kicked", message: "你已被主持人移出房間" });
            room.players.delete(p.id);
            if (room.game && room.game.onPlayerRemoved) room.game.onPlayerRemoved(p.id);
          }
        } else if (cmd === "lobby") {
          const step = payload && payload.step;
          if (step === 1 || step === 2) room.lobby.step = step;
          const gid = payload && payload.gameId;
          if (gid && listGames().some((g) => g.id === gid)) room.lobby.gameId = gid;
        } else if (cmd === "resetScores") {
          room.resetScores();
        } else throw new GameError("err.unknownCmd", "未知的指令");
        room.requestSync();
        reply(ack, { ok: true });
      } catch (e) {
        fail(ack, e);
      }
    });

    // ---------- 玩家手機 ----------
    const bindPlayer = (room, p) => {
      if (p.socketId && p.socketId !== socket.id) {
        // 同一個人在別的分頁/裝置重新開：舊的那個踢掉，避免同一人兩條連線
        const old = this.io.sockets.sockets.get(p.socketId);
        if (old) {
          old.emit("replaced", { messageKey: "msg.playerReplaced", message: "你已在其他分頁或裝置開啟遊戲" });
          old.data.code = null;
          old.data.playerId = null;
        }
      }
      p.socketId = socket.id;
      p.visible = true;
      socket.data.role = "player";
      socket.data.code = room.code;
      socket.data.playerId = p.id;
      room.lastActive = Date.now();
      if (room.game && room.game.onPresenceChange) room.game.onPresenceChange();
      room.requestSync();
    };

    socket.on("player:resume", (data, ack) => {
      const room = this.get(data && data.code);
      const p = room && room.getPlayer(data && data.playerId);
      if (!room || !p) return reply(ack, errorPayload(new GameError("err.needRejoin", "需要重新加入")));
      p.lang = cleanLang(data.lang) || p.lang;
      bindPlayer(room, p);
      reply(ack, { ok: true, code: room.code });
    });

    socket.on("player:join", async (data, ack) => {
      // 有 Google 登入就驗證 idToken，綁到玩家身上（戰績記到帳號的名字）；沒登入＝訪客，照常玩
      let account = null;
      if (data && data.idToken) {
        const u = await records.verifyToken(data.idToken);
        const acc = u && (await records.getAccount(u.uid).catch(() => null));
        if (acc) account = { uid: u.uid, name: acc.name };
      }
      try {
        const room = this.get(data && data.code);
        if (!room) throw new GameError("err.roomNotFound", "找不到這個房間，請確認房號");
        const playerId = String((data && data.playerId) || "");
        if (!/^[A-Za-z0-9_-]{8,64}$/.test(playerId)) throw new GameError("err.badPlayerId", "玩家識別碼錯誤，請重新整理頁面");
        const name = String((data && data.name) || "").trim().replace(/\s+/g, " ").slice(0, 12);
        if (!name) throw new GameError("err.needName", "請輸入暱稱");
        const avatar = String((data && data.avatar) || "🙂").slice(0, 8);

        let p = room.getPlayer(playerId);
        const dup = [...room.players.values()].find(
          (o) => o.id !== playerId && o.name.toLowerCase() === name.toLowerCase()
        );
        if (dup) throw new GameError("err.nameTaken", "這個暱稱已經有人用了，換一個吧");
        if (!p) {
          if (room.players.size >= MAX_PLAYERS) throw new GameError("err.roomFull", `房間已滿（最多 ${MAX_PLAYERS} 人）`, { max: MAX_PLAYERS });
          p = { id: playerId, name, avatar, score: 0, socketId: null, visible: true, joinedAt: Date.now(), lang: cleanLang(data.lang) };
          room.players.set(playerId, p);
        } else {
          p.name = name;
          p.avatar = avatar;
          p.lang = cleanLang(data.lang) || p.lang;
        }
        p.account = account;
        bindPlayer(room, p);
        reply(ack, { ok: true, code: room.code });
      } catch (e) {
        fail(ack, e);
      }
    });

    socket.on("player:action", (data) => {
      const room = roomOf();
      if (!room || socket.data.role !== "player" || !room.game) return;
      const p = room.getPlayer(socket.data.playerId);
      if (!p || p.socketId !== socket.id) return;
      // 記下「伺服器收到的時間」，搶答一律以這個為準，不信任手機自己的時鐘
      const receivedAt = Date.now();
      try {
        room.game.onPlayerAction(p.id, data && data.type, (data && data.data) || {}, receivedAt);
      } catch (e) {
        console.error("player action error:", e);
      }
    });

    // 即時通道（派對冰壺的瞄準、擦冰）：volatile、不回覆、不存；遊戲用 streamFilter 決定誰能送、送什麼，伺服器只轉給大螢幕
    let streamWin = 0;
    let streamN = 0;
    socket.on("player:stream", (data) => {
      const room = roomOf();
      if (!room || socket.data.role !== "player" || !room.game || !room.game.streamFilter || !room.screenSocketId) return;
      const p = room.getPlayer(socket.data.playerId);
      if (!p || p.socketId !== socket.id) return;
      const now = Date.now();
      if (now - streamWin >= 1000) {
        streamWin = now;
        streamN = 0;
      }
      if (++streamN > STREAM_PER_SEC) return; // 每支手機每秒最多 30 筆
      const out = room.game.streamFilter(p.id, data);
      if (out) this.io.to(room.screenSocketId).volatile.emit("stream", out);
    });

    // 互動按鈕：不回覆、不存
    socket.on("player:react", (data) => {
      const room = roomOf();
      if (!room || socket.data.role !== "player") return;
      const p = room.getPlayer(socket.data.playerId);
      if (!p || p.socketId !== socket.id) return;
      room.react(p, data);
    });

    // 手動輸入房號時，打滿 4 個字先檢查房間在不在
    socket.on("room:check", (data, ack) => {
      reply(ack, { ok: true, exists: !!this.get(data && data.code) });
    });

    socket.on("player:leave", (ack) => {
      const room = roomOf();
      if (room && socket.data.playerId) {
        room.players.delete(socket.data.playerId);
        room.reactAt.delete(socket.data.playerId);
        if (room.game && room.game.onPlayerRemoved) room.game.onPlayerRemoved(socket.data.playerId);
        room.requestSync();
      }
      socket.data.code = null;
      socket.data.playerId = null;
      reply(ack, { ok: true });
    });

    // 手機切到背景 / 關螢幕 / 回來
    socket.on("presence", (data) => {
      const room = roomOf();
      if (!room || socket.data.role !== "player") return;
      const p = room.getPlayer(socket.data.playerId);
      if (!p || p.socketId !== socket.id) return;
      p.visible = !!(data && data.visible);
      room.requestSync();
    });

    socket.on("disconnect", () => {
      clearInterval(rttTimer);
      const room = roomOf();
      if (!room) return;
      room.lastActive = Date.now();
      if (socket.data.role === "screen" && room.screenSocketId === socket.id) {
        room.screenSocketId = null;
      } else if (socket.data.role === "watch") {
        room.watchers.delete(socket.id);
      } else if (socket.data.role === "board" && room.boardSocketId === socket.id) {
        room.boardSocketId = null;
        if (room.game && room.game.onPresenceChange) room.game.onPresenceChange();
      } else if (socket.data.role === "player") {
        const p = room.getPlayer(socket.data.playerId);
        if (p && p.socketId === socket.id) {
          p.socketId = null;
          if (room.game && room.game.onPresenceChange) room.game.onPresenceChange();
        }
      }
      room.requestSync();
    });
  }
}

module.exports = { RoomManager, Room };
