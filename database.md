# 資料欄位（database.md）

本案**沒有資料庫**：房間、玩家、遊戲狀態都存在伺服器記憶體，伺服器重開就清空。
這份文件記錄「記憶體裡的欄位」「Socket 事件」「手機 localStorage」「題庫檔格式」。新增或改名欄位時要同步更新這裡。

---

## 一、房間 Room（`server/rooms.js`）

| 欄位 | 型別 | 說明 |
|---|---|---|
| `code` | string | 房號，4 個大寫字母（不含 I、O） |
| `hostKey` | string | 大螢幕重開時用來接回房間的密鑰（32 字元 hex），存在大螢幕的 localStorage |
| `screenSocketId` | string \| null | 目前大螢幕的連線 ID；沒連著時為 null |
| `players` | Map<playerId, Player> | 玩家 |
| `game` | Game \| null | 進行中的遊戲（例如 QuizGame）；大廳時為 null |
| `voice` | boolean | 大螢幕是否語音唸題，預設 true |
| `lobby` | `{ step: 1|2, gameId }` | 大廳步驟（1 掃碼集結、2 選擇遊戲）與目前選中的遊戲；大螢幕送 `screen:cmd lobby` 改，開始遊戲時記下 `gameId`，一局結束自動切到 2。存伺服器，手機才能顯示「主持人正在選遊戲」，大螢幕重整也回到同一步 |
| `reactAt` | Map<playerId, { emoji, poke }> | 互動按鈕上次送出時間（限流用，不送前端） |
| `lastActive` | number (ms) | 最後有人連著的時間；沒人連線超過 1 小時清除房間 |

## 二、玩家 Player

| 欄位 | 型別 | 說明 |
|---|---|---|
| `id` | string | 玩家 ID（32 字元 hex），手機產生並存在 localStorage，斷線重連靠它認人 |
| `name` | string | 暱稱，最多 12 字，同房間不可重複（不分大小寫） |
| `avatar` | string | 頭像 emoji |
| `score` | number | 房間總分（跨局累計，小數 1 位），大螢幕可歸零 |
| `socketId` | string \| null | 目前連線 ID；null = 斷線 |
| `visible` | boolean | 手機畫面是否開著（Page Visibility） |
| `joinedAt` | number (ms) | 加入時間，大廳依此排序 |

**在線狀態**（計算出來的，不存）：`socketId` 為 null → `offline`；`visible` 為 false → `away`；否則 `online`。

連線上的暫存（`socket.data`）：`role`（"screen" / "player"）、`code`、`playerId`、`rtt`（來回延遲 ms，每 4 秒量一次，平滑平均）。

## 三、搶答 QuizGame（`server/games/quiz.js`）

| 欄位 | 說明 |
|---|---|
| `phase` | `intro` 開場 → `reading` 唸題 → `open` 作答 → `reveal` 公布 → … → `final` 最終排名 |
| `questions` | 這局抽到的題目（從題庫洗牌取 N 題） |
| `qIndex` | 目前第幾題（0 起算） |
| `current` | `{ lead, options: [A, B], correct: 0或1, explanation }`，正確答案隨機放 A 或 B |
| `answers` | Map<playerId, { choice, reactionMs }>，每題每人一筆 |
| `results` | 公布時算好的成績列表，排序：答對（反應時間快 → 慢）→ 答錯（快 → 慢）；未作答不在列表裡 |
| `sessionScores` | Map<playerId, number>，本局分數 |
| `openAt` | 開放作答的伺服器時間（暫停會往後推） |
| `answerMs` | 作答時間 |
| `paused` / `pausedRemaining` / `timerDue` | 暫停狀態、暫停時剩餘 ms、下一個計時到期時間 |

**公布時的名次變化**：`reveal()` 加分前記下 `prevRanks`（Map<playerId, 名次>）。
- `screenView().leaderboard` 在公布階段每列多 `prevRank`（上一題名次）、`delta`（這題得分）；最終階段沒有。
- `playerView()` 多 `prevRank`（公布階段才有）、`lateJoin`（這一題開放作答後才加入、沒作答 → 手機顯示「下一題開始就能一起玩」）。

**反應時間** = 伺服器收到答案的時間 − `openAt` − 該手機 RTT（上限 400ms），最小 0、最大 `answerMs`。

## 三之一、遊戲資訊 meta（`server/games/<遊戲>.js` 的 `XxxGame.meta`；`games/index.js` 的 `COMING_SOON` 同格式）

大螢幕大廳 STAGE 2 的遊戲卡用這些欄位（之後預計做後台調整）。`listGames()` 送給大螢幕時另外加 `available`（false＝即將推出：卡片灰階、不能選）。

| 欄位 | 型別 | 說明 |
|---|---|---|
| `id` / `name` / `icon` / `description` | string | 代號、名稱、卡片大圖示（emoji）、說明（卡片最多 2 行） |
| `tag` | string | 卡片左上角標籤，例「⚡ 反應類」 |
| `minPlayers` | number（選填） | 最少人數，沒寫＝1。**只有需要的遊戲才設** |
| `maxPlayers` | number（選填） | 最多人數，沒寫＝房間上限 30（目前只顯示用） |
| `minutes` | number | 一局大約幾分鐘 |
| `level` | number 1–5 | 難度，卡片顯示 ★ |
| `color` | [string, string] | 卡片上半漸層的兩個顏色 |
| `theme` | `"dark"`（選填） | 整局深色（見 `state.theme`） |
| `options` | array | 開局選項 `{ key, label, choices:[{value,label}], default }`，STAGE 2 底部自動產生分段切換 |

**開始遊戲人數檢查**（`room.startGame()`，伺服器把關）：在線＋暫離人數為 0 → 「還沒有玩家加入」；少於 `minPlayers` → 「這款遊戲至少要 N 人」。大螢幕人數不夠時也會停用「開始遊戲」並顯示「還差 N 人」。

## 四、Socket 事件

### 大螢幕 → 伺服器
| 事件 | 參數 | 回覆 |
|---|---|---|
| `screen:create` | （無） | `{ ok, code, hostKey }` |
| `screen:resume` | `{ code, hostKey }` | `{ ok, code }` |
| `screen:cmd` | `{ cmd, payload }` | `{ ok, error? }` |

`screen:cmd` 的 `cmd`：
| cmd | payload | 說明 |
|---|---|---|
| `start` | `{ gameId, options }` | 開始遊戲（搶答 options：`count` 題數 0=全部、`answerSec` 秒） |
| `end` | — | 結束遊戲回大廳 |
| `game` | `{ type, data }` | 轉給遊戲：`next`、`pause`、`resume`、`finish`、`readDone {q}` |
| `voice` | `{ on }` | 語音開關 |
| `kick` | `{ playerId }` | 移出玩家 |
| `lobby` | `{ step?, gameId? }` | 大廳步驟（1／2）、選中的遊戲；不合法的值忽略 |
| `resetScores` | — | 房間總分歸零 |

### 手機 → 伺服器
| 事件 | 參數 | 回覆 |
|---|---|---|
| `player:join` | `{ code, playerId, name, avatar }` | `{ ok, code }` 或 `{ ok:false, error }` |
| `player:resume` | `{ code, playerId }` | `{ ok, code }` |
| `player:action` | `{ type, data }` | （不回覆）搶答：`type:"answer"`, `data:{ q, choice }` |
| `player:leave` | （無） | `{ ok }` |
| `presence` | `{ visible }` | （不回覆） |
| `player:react` | `{ kind:"emoji", emoji }` 或 `{ kind:"poke" }` | （不回覆、不存）互動按鈕。伺服器把關：表情只收 👏😂🔥❤️🎉😱、每人 0.6 秒 1 個；戳一下每人 2 秒 1 次、只在大廳 STAGE 1；只在「沒有遊戲」或遊戲 `final` 時收；大螢幕沒連著就丟掉 |
| `room:check` | `{ code }` | `{ ok, exists }`：手動輸入房號時先檢查房間在不在（任何連線都能問） |

### 共用
| 事件 | 方向 | 說明 |
|---|---|---|
| `rtt` | 伺服器 → 客戶端（帶回覆） | 伺服器量延遲用，客戶端收到立刻回覆 |
| `debug:ping` | 客戶端 → 伺服器（帶回覆） | 除錯面板量延遲用 |

### 伺服器 → 客戶端
| 事件 | 內容 |
|---|---|
| `state` | 大螢幕：`{ role:"screen", serverNow, theme, room:{ code, voice, players[], counts }, game: screenView() }`（`room.lobby` = `{ step, gameId }`）<br>手機：`{ role:"player", serverNow, theme, room:{ code, counts, screenConnected, lobby:{ step, game:{ id, name, icon, tag, description, minPlayers, maxPlayers, minutes, color } } }, me:{ id, name, avatar, score, rank }, game: playerView(id) }`<br>`theme`：`"light"`／`"dark"`，畫面主題。遊戲 `meta.theme` 有宣告就用它（大螢幕＋手機都一樣）；沒有遊戲或沒宣告時，大螢幕 `dark`、手機 `light`。前端 `common.js` 收到就切 `<html data-theme>` |
| `kicked` | `{ message }` 被移出房間 |
| `replaced` | `{ message }` 同一個大螢幕／玩家在別的裝置或分頁開啟 |
| `react` | 只送大螢幕：`{ kind:"emoji", emoji, playerId, avatar }` 或 `{ kind:"poke", playerId, avatar }` |

## 五、瀏覽器 localStorage

| Key | 頁面 | 內容 |
|---|---|---|
| `pg:playerId` | 手機 | 玩家 ID |
| `pg:room` | 手機 | 最後加入的房號（重開自動接回） |
| `pg:name` / `pg:avatar` | 手機 | 上次用的暱稱、頭像 |
| `pg:host:<房號>` | 大螢幕 | 該房間的 hostKey |
| `pg:screen:game` | 大螢幕 | 上次選的遊戲 |
| `pg:debug` | 全部 | `"1"` = 除錯面板開啟 |

## 六、題庫檔

### `data/quiz-bank.json`（搶答）
```json
{ "lead": "前半句（大螢幕顯示/唸出）", "answer": "正確答案", "wrong": "錯誤答案", "explanation": "公布時的說明（可省略）" }
```
改完存檔，下一局生效，不用重開伺服器。
