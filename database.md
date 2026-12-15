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
| `lang` | string | null | 手機的介面語言（`"zh-TW"`／`"en"`），`player:join`／`player:resume` 帶來；不在清單內的值忽略。大螢幕據此決定第二語言小字 |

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

**玩法說明卡（12-11）**：文字放主語言檔 `game.<遊戲>.howto.1…5`（大螢幕，3–5 條）、`game.<遊戲>.phHowto.1…3`（手機，2–3 條），繁中＋英文；前端 `PG.howtoCard(id, "screen"|"play")`、`PG.howtoKeys(id, role)`（`common.js`）。出現在大廳選遊戲時、開始前、手機右上「?」。
- **開始前的說明關卡**（`games/index.js` 的 `HowtoGate`）：`createGame` 先回傳關卡，畫面資料 `{ id, name, phase:"howto", paused:false }`；主持人 `screen:cmd game {type:"next"}` 才建立真正的遊戲並 `start()`（`room.game` 換成它；說明時加入的人也算）。搶答、派對冰壺、冰上滾球自己有說明畫面（`OWN_INTRO`），不經過關卡。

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

## 三之二、功能牌賓果 BingoGame（`server/games/bingo/`，M4：40 張功能牌全部、全場事件、設定選單、玩到最後、賽後頒獎）

規則檔（純邏輯，模擬程式 `tools/bingo-sim.js` 共用）：`board.js` 盤面、`deck.js` 牌堆、`cards.js` 共用狀態與功能牌效果；`index.js` 管流程、計時、畫面資料；`attack.js` 攻擊流程（mixin，`Object.assign(BingoGame.prototype, attackMethods)`）。

**盤面格子**（25 格陣列，索引 12 是 FREE）：`n` 號碼（FREE 為 null）、`stamped` 已蓋章、`wild` 外卡／偷來的章。「有效格」＝FREE、已叫到、外卡章（聽牌和偷取用）；「已蓋章」才算能不能喊賓果。

**共用狀態 `s`（`cards.createState`）**：`deck`（`Deck`：`cards` 陣列尾端是牌堆頂、`discard`）、`called` Set、`calls` [{ n, by, source }]（source：draw／pick3／callNum／tycoon）、`players` [{ id, board, hand, done, rank, stats, statAt }]（`stats`：steals 偷到幾格／attacked 被攻擊幾次／defended 防禦成功幾次／luckyCells 三選一或大富豪湊到幾格／listenTurns 回合結束時還在聽牌的次數；一律用 `cards.bump()` 加，`statAt` 記第幾次事件達到，同分給先達到的人）、`statSeq`、`targetLines`。

**功能牌**（`deck.js` 的 `CARDS`）：`count` 目前張數（決定 A：規格 ×2，共 40 張）、`spec` 規格原本張數；`cat`：attack／defense／assist／instant；`icon`、`desc` 畫面用（`cardInfo(kind)` 回傳 `{ kind, name, icon, desc, cat, img }`；`img`＝牌面圖網址 `img/bingo/cards/<kind>.webp?v=<檔案時間>`，伺服器啟動時檢查檔案，沒有圖是 null、前端用 emoji）。牌堆用 `M4_COMPOSITION`＝`M2_COMPOSITION`（指定數字 4、預言 4、連抽 2、超級外卡 4、大富豪 2 = 16 張）＋偷取 6、重置 4、抵擋 8、反制 2、透視 2（`M3_COMPOSITION`，38 張）＋全場事件 2 = 40 張功能牌（牌堆 75＋40），開局每人發 1 張（`dealStart`，只發主動／防禦牌）。手牌 `hand` 最多 1 張（kind 字串）。用過／捨棄的牌進 `deck.discard`，不回牌堆。

| 欄位（`BingoGame`） | 說明 |
|---|---|
| 設定（`options`） | `lines` 1／2 條線 → `targetLines`；`toEnd` 0／1 玩到最後 → `toEnd`；`respond` 5／3 秒 → `respondMs`；`hint` 1／0 提示模式 → `hint`（預設 1、關、5 秒、開；伺服器自己檢查，亂傳用預設） |
| `phase` | `deal` 排盤（60 秒）→ `turn` 輪流 → `final` |
| `step` | `turn` 裡的小步驟：`draw` 等抽牌（15 秒，逾時棄權）／`choose` 選擇中（見 `pending`）／`reveal` 叫號（3.5 秒，多個號碼每個 +0.8 秒）／`action` 行動階段（有可用的牌 15 秒、沒有隨機 3–5 秒）／`used` 用牌演出（外卡 2.5 秒、預言 5 秒）／`forfeit` 棄權（2 秒）／`attack` 攻擊進行中（見 `attack`）／`event` 全場事件（輪盤 3 秒 → 套用、停留 3 秒 → 補抽 1 個號碼）／`empty` 75 個號碼叫完 |
| `event` | 全場事件 `{ key, by, done }`；key：`swapHands` 交換手牌／`shuffleAll` 全員打亂／`reshuffleDeck` 牌堆重洗（`cards.EVENTS`、`applyEvent`）；`done`＝輪盤停了、已套用。防禦牌擋不了 |
| `pending` | 輪到的人要做的選擇：`{ type, card, old, nums, k, after }`；type：`keep` 保留／捨棄（10 秒，逾時保留；捨棄＝牌進棄牌堆＋補抽 1 個號碼）、`conflict` 手牌衝突（10 秒，逾時留舊牌；丟掉的那張進棄牌堆＋補抽）、`pick3` 三選一（8 秒，逾時隨機；**只有行動階段送 `trade` 丟手牌才會發動**，12-06 規則 B）、`tycoon` 大富豪 5 選 3（10 秒，逾時隨機）；`after`：叫號後接 `action` 或 `next`（連抽抽完直接換人） |
| `fnNote` / `used` / `prophecy` | 公開「抽到一張功能牌」`{ tycoon }`（不說哪張）或「丟手牌換三選一」`{ trade: true }`（任何牌都可以丟，12-06 規則 B）／公開「誰用了什麼牌」`{ kind, by, n, trade }`（外卡不說位置）／預言結果，只給本人 |
| `attack` | 攻擊進行中（`attack.js`）：`{ kind, by, target, self, step, choice, defense, result, picks, placeLeft, cells }`。`step`：`respond` 回應（5 秒；被攻擊者斷線／暫離 1.5 秒；不能提早結束）→ `pick` 挑格（偷取 15 秒、反制偷兩格 10 秒，逾時隨機）→ `place` 放章（每個 10 秒，逾時隨機）／`peek` 透視（5 秒）→ `result` 結果（3 秒）。`result`：`blocked`／`countered`／`hit`／`miss`（沒格子可偷）／`gone`（有人離開） |
| `lastCalls` | 這一次叫的號碼（大富豪一次 4 個） |
| `order` / `turnIndex` / `turnPid` | 抽牌順序（開局隨機）／目前第幾位／輪到誰 |
| `ready` | Set<playerId> 排盤已確認 |
| `locks` | Map<playerId, 時間> 按錯鎖到什麼時候（3 秒） |
| `lastCall` / `round` | 最近一次叫號 `{ n, by, src }`（src：draw／pick3／callNum／tycoon，大螢幕只對 draw 播全螢幕抽牌動畫）／叫號次數（畫面判斷「新的叫號」） |
| `winner` | `{ id, line: [格子索引] }`，第 1 個按「賓果！」的人（結束公開他的盤面） |
| `winners` / `lastWin` | 所有連線的人 `[{ id, rank, score }]`／剛連線的人（大螢幕跳通知）。沒開玩到最後：第 1 名就結束、+10；玩到最後：第 1／2／3 名 +10／+6／+3，第 4 名起 0 |
| `callAt` | Map<號碼, 叫號時間>（提示模式：叫號 10 秒後還沒蓋才發光） |

- 參加者＝開局時在場的人；之後加入的人 `playerView` 只有 `{ spectator: true }`（當觀眾，可按表情）。
- 斷線／暫離的人輪到時 1.5 秒就棄權。贏家房間總分 +10（玩到最後見 `winners`）。
- **玩到最後**（規格第 7 頁）：已連線的人（`done`）繼續輪抽，但手牌作廢、抽到功能牌一律捨棄並三選一（含大富豪、全場事件），盤面鎖定（不能蓋章、不能被攻擊、不受全場事件影響）；最後一個人也連線才 `final`。
- `screenView()`：`players`[{ id, name, avatar, ready, active }]、`order`、`notReady`、`calls`[{ n, by }]、`deckLeft`、`listening`（聽牌人數，不說是誰）、`current`、`lastCall`、`lastCalls`、`fnNote`、`used`、`winner`、`winners`、`lastWin`、`standings`（**結束才有**：所有人名次 `[{ id, name, avatar, rank, score 名次分, award 頒獎分, total, missing 還差幾格 }]`，名次分 150／110／80／60／45／30、7 名以後 20，頒獎每個 `awardScore`＝10；主持人強制結束為空陣列、不加分）、`awards`（**結束才有**：`[{ key, n, id, name, avatar }]`，key：thief 神偷／target 頭號目標／wall 銅牆鐵壁／lucky 天選之人／unlucky 最慘（只給沒連線的人）；數字 0 不頒）、`event`、`events`（輪盤上的事件順序）、`targetLines`、`toEnd`、`hint`、`winnerBoard`（**結束才有**，格子 `{ n, s, w }`）、`reactOK`、`respondMs`、`attack`（公開版：`{ card, by, target, self, step, actor, victim, outcome, result, defense（有結果才給）, gotStamps, board }`；`board` 只在結果時給被偷／被打亂的人 `{ who, stamps: ["f"|"w"|"s"|""], cells: [被偷格] }`，**只有章、沒有數字**）。**不含任何人的盤面號碼和手牌；`action` 時不給 `timerDue`（看倒數就知道有沒有牌）。**
- `playerView(pid)`：`board`[{ n, s, w }]（只有自己的）、`called`（已叫號碼，公開）、`ready`、`readyCount`、`total`、`myTurn`、`hand`（`cardInfo`）、`canUse`、`canTrade`（行動階段手上有牌、牌堆還有號碼 → 可以丟牌換三選一）、`pending`（只有輪到的人：`{ type, card, old, nums, k, marks }`；`marks` 是三選一／大富豪每個號碼對自己盤面的影響：line 叫了就連線／listen 叫了就聽牌／on 盤上有／off 沒有）、`prophecy`、`lockUntil`、`canBingo`、`listeningMe`、`won`（有名次）、`myRank`、`myAwards`（結束才有：自己得的獎 key 陣列）、`mine`（結束才有：自己的 `{ id, rank, score, award, total, missing }`）、`winScore`（自己得的分）、`hintAt`（提示模式：自己盤上 25 格「叫到還沒蓋」的叫號時間，沒有是 0；提示關或已連線是 null）、`hintMs`（10000）、`targets`（行動階段手上是攻擊牌才有：`[{ id, name, avatar, ok, self }]`，`ok=false` 沒格子可偷）、`attackMe`（只給這一步要動作的人：回應 `{ role:"respond", hand, canDefend, choice }`／挑格 `{ role:"pick", k, cells:[{ n|null, s, w, ok, free }] }`（**沒叫到、不是外卡的格子 `n` 是 null，號碼不送到手機**）／放章 `{ role:"place", left }`／透視 `{ role:"peek", cells }`）。別人的 `action` 也不給 `timerDue`。
- `player:action` 的 type：排盤 `swap {a,b}`、`shuffle`、`ready {on}`；遊戲中 `draw`、`choose`（`{keep: bool}`／`{keepNew: bool}`／`{n}`／`{picks:[3 個]}`，型別不對就忽略）、`use`（外卡 `{cell}`、指定數字 `{n}`、預言／連抽 `{}`、攻擊牌 `{target}`、防禦牌 `{}`＝換三選一）、`trade`（行動階段丟掉手牌換三選一，任何牌都可以）、`defend {card}`（`"none"` 或手上的防禦牌，只記第一次）、`pickCells {cells:[格子索引]}`、`place {cell}`、`endAction`、`stamp {i}`、`bingo`。主持人 `screen:cmd game`：`pause`、`resume`、`next`（排盤中＝直接開始；其他＝立刻做計時器到了會做的事：等抽牌→棄權、選擇中→用預設值、叫號→下一步、行動→下一位）、`finish`。
- 攻擊中途有人按「賓果！」成立 → 直接結束、攻擊取消；攻擊者／被攻擊者被移出 → 結果 `gone`、回合往下走。
- 測試：`npm test`（`test/bingo-rules`、`bingo-game`、`bingo-cards`、`bingo-attack`、`bingo-m4`；壓力測試會檢查不會卡住、牌數守恆、號碼不重複）。

## 三之三、按鈴搶答 BuzzerGame（`server/games/buzzer.js`）
主持人口頭出題（沒有題庫），平板＝大螢幕那台裝置。
- **設定 options**：`points` 答對加分 1／5／10／20（預設 10）；`wrong` 答錯 0 不扣分／1 扣一半／2 扣同分（預設 0）；`answerSec` 回答時間 0 不限／5／10（預設 0；到時只提醒，不自動判錯）。不合法的值退回預設。
- **phase**：`ready`（待命）→ `open`（可按）→ `answering`（有人回答中）→ 判對回 `ready`、判錯換下一位（沒人排隊回 `open`）；`final`（最終排名）。
- **反應時間**：伺服器收到時間 − 開放時間 − 網路延遲（最多補 400 ms）；第一個人按下後等 300 ms（`COLLECT_MS`）再公布順序。
- **主持動作**（`screen:cmd game` 的 `type`）：`open`、`correct`、`wrong`、`skip`、`finish`、`pause`、`resume`。
- **玩家動作**：`player:action` `{ type:"buzz", data:{ round } }`；`round` 對不上（上一題晚到）、同一題按過、被判錯的不收。
- **共用畫面欄位**：`phase`、`round`、`paused`、`points`、`wrongMode`、`answerMs`、`answerDue`、`collecting`、`current {id,name,avatar,reactionMs}`、`queue`（排隊，快→慢）、`lastResult {id,name,avatar,correct,delta,round}` 或 `{skip:true,round}`。
- **大螢幕另有**：`queue[].reactionMs`、`outIds`、`buzzedCount`、`activeCount`、`leaderboard`。
- **手機另有**：`me`（`wait`／`canBuzz`／`queued`／`answering`／`out`）、`myPos`、`sessionScore`、`sessionRank`、`podium`（final）；排隊名單不含毫秒。
- 測試：`test/buzzer.test.js`。

## 三之四、我畫你猜 DrawGame（`server/games/draw.js`）
規則照聖誕專案，分數 ×2 跟本平台平衡；畫在平板（大螢幕那台），手機只答題。
- **設定 options**：`rounds` 回合數 5／8／10／15（預設 8）；`roundSec` 每回合 30／45／60／90／120 秒（預設 45）。不合法的值退回預設。
- **phase**：`select`（搶畫家）→ `pick`（畫家手機選 3 張卡之一）→ `ready`（等畫家按開始）→ `drawing` → `reveal`（主持按下一回合；最後一回合 8 秒後自動）→ `final`。
- **畫家優先**：畫過次數最少的人先搶 5 秒（`PRIORITY_MS`），之後開放所有人；大家次數一樣時不分優先。
- **猜題**：每回合最多 2 次、同一個選項不能猜兩次；猜錯鎖 2.5 秒（`LOCK_MS`，伺服器把關）；答對就不能再猜。全部猜完提早公布。
- **計分**：每次猜都算一筆再加總。前半時間答對 10→2、答錯 −5→−2（線性），後半 +2／−2；取到 0.1 → ×2（`SCALE`）→ ×難度（易 1、中 1.5、難 2）。畫家＝答對前 3 名「答對那一筆」的平均 × `DRAWER_RATE`（12-10 起為 1，不打折；原本 0.5），沒人答對 0 分。
- **跳過**：`skip` 不計分、不算回合數，重新搶畫家。畫家在 pick／ready 時斷線或被移出 → 自動重新搶；drawing 時斷線照常進行。
- **主持動作**（`screen:cmd game`）：`start`（平板的「開始畫」）、`next`（drawing 提早公布／reveal 下一回合）、`skip`、`pause`、`resume`、`finish`。
- **玩家動作**：`claim {round}`、`pick {idx}`（只有畫家）、`start`（只有畫家）、`guess {round, idx}`。
- **共用畫面欄位**：`phase`、`round`、`totalRounds`、`roundMs`、`paused`、`timerDue`、`pausedRemaining`、`startAt`、`priorityUntil`、`drawer`、`level`、`cat {zh,en}`、`options`（drawing 起才有，打亂後的順序）、`answer`（reveal 才有）、`results`、`drawerResult`、`lastRound`。
- **大螢幕另有**：`priority`（優先名單）、`doneCount`、`guesserCount`、`correctCount`、`leaderboard`（reveal 時含 `delta`）。**不含答案**（平板可能接電視）。
- **手機另有**：`isDrawer`、`canClaim`、`priorityMe`、`candidates`（只有畫家、pick 時；含 `answer` 索引）、`myAnswer`（只有畫家）、`myGuesses [{idx,correct}]`、`lockUntil`、`done`、`myResult`、`sessionScore`、`sessionRank`、`podium`。
- **筆畫**：只在平板本機（不經伺服器），存 sessionStorage `pg:draw:strokes:<回合>`，重新整理補回；下一回合清掉。
- 測試：`test/draw.test.js`（含題庫格式檢查）。

## 三之五、派對冰壺 CurlingGame（`server/games/curling.js`，即時遊戲：物理在大螢幕跑）
- **meta**：`sensor: true`（要手機動作感應；大廳在非 https 網址時提示）、`theme: "dark"`。
- **設定 options**：`ends` 局數 3／4／5（預設 3）。
- **分隊**：2–3 人一人一隊（個人賽）、4–8 人 2 隊、9–11 人 3 隊、12 人以上 4 隊（`teamCountFor`），平均分。每局每隊挑 3 人上場（上場次數少的優先），每隊投 3 顆（`PER_END`），隊伍輪流；上場的人照「投過幾顆」（`throwCount`）由少到多排，投手 `c[k % 人數]`（2 人小隊：上一局投 2 顆的人這局投 1 顆），同隊另外最多 2 人擦冰。**一人隊 `sweepers` 放自己**：瞄準時是投手、出手後變擦冰員。第 1 局順序隨機，之後上一局分數低的隊最後投。
- **擦冰強度**：大螢幕算，擦冰員 2 人時一人全力 0.6、兩人 1；只有 1 個擦冰員（含自己擦）時一人全力就是 1。只有 1 個擦冰員時手機不用 3 秒／4 秒冷卻（`soloSweep`）。
- **phase**：`teams`（分隊＋手機校正）→ `aim`（瞄準，20 秒後只提醒、不代投）→ `slide`（滑行，45 秒沒回報就重投）→ `settled`（4.5 秒後自動下一顆）→ … → `endScore`（主持按下一局）→ `final`。
- **計分**：冰壺邊緣碰到圈就算裡面那圈，50／30／15（`ringScore`）；局末才算場上冰壺，每位隊員加「隊伍這局分 ÷ 3」（取 0.1）。預測：沒上場的人每顆猜 50／30／15／0（出局），出手後鎖定；最後加「命中率 × 30」（四捨五入）。
- **主持動作**（`screen:cmd game`）：`next`、`pause`、`resume`、`finish`、`reshuffle`（只有 teams）、`result {throwId, stones:[{id,x,y}]}`（大螢幕回報這一投結束後的冰壺位置；沒列在裡面＝出界）、`redo {throwId}`（大螢幕滑行中重整 → 這一投作廢重投，編號不變）。
- **玩家動作**：`calibrated`、`throw {throwId, a(-7…7 度), spin(bool), power(0–1)}`（只有投手、aim 時）、`predict {throwId, pick}`。
- **斷線**：投手斷線 10 秒 → 換同一投的在線擦冰員來投。
- **共用畫面欄位**：`phase`、`paused`、`timerDue`、`pausedRemaining`、`end`、`ends`、`throwNo`、`throws`、`throwId`、`teams [{id,total,ends,size}]`、`cur {team, thrower, sweepers}`（aim／slide／settled）、`lastShot`（settled）、`endResult`（endScore）、`final`。
- **大螢幕另有**：`stones [{id,team,x,y}]`、`shot {a,spin,power}`（只有 slide）、`teamList`（含校正完成 `ready`）、`predCount`、`predHits`、`reactOK`。
- **手機另有**：`myTeam`、`teammates`、`role`（`thrower`／`sweeper`／`off`）、`canPredict`、`myPick`、`myLastPred`、`predStats`、`calibrated`、`soloSweep`（擦冰員只有自己一個 → 不冷卻）。
- 測試：`test/curling.test.js`。

## 三之六、殺三國 SanshaGame（`server/games/sansha/`；12-11 S2＋S3：正式登記，畫面 `public/js/games/sansha-screen.js`／`sansha-play.js`、`css/games/sansha.css`）
- **檔案**：`engine.js`（局面、牌區、詢問、時機觸發、查詢修正、紀錄）、`flow.js`（開局與回合）、`combat.js`（回應、無懈、傷害、瀕死、判定、殺、決鬥）、`cards.js`（出牌選項與錦囊、主動技）、`skills.js`（武將技能、補給、孤軍、裝備技）、`skills-more.js`（12-11 加的 44 位武將技能，併進 skills.js）、`more.js`（拼點、翻面、減體力上限、移動場上的牌、被迫出殺、化身、傷逝）、`asks.js`（詢問格式與秒數）、`engine-errors.js`、`index.js`（平台介面、計時器、畫面資料）。資料：`data/sansha/cards.json`（158 張，12-11 加回木牛流馬）、`data/sansha/heroes.json`（57 位，照 `殺三國/資料/` 的 xlsx 武將總覽；`look`＝3D Q 版外觀；頭像不寫在 JSON：伺服器啟動時找 `public/img/sansha/<key>.webp／jpg／png`，有就給 `img`＝網址＋`?v=檔案時間`）、`data/sansha/skill-text.json`（技能說明，畫面用）、`data/sansha/card-text.json`（牌的說明，畫面用）。規則文件在 `殺三國/`，補資料說明 `殺三國/補資料.md`；資料檢查 `node tools/sansha-check.js`。只做中文（12-11 決定）：`sansha-*.js` 不受 `npm test` 中文檢查。
- **meta**：`minPlayers 2`、`maxPlayers 2`、`strictMax: true`（`rooms.js` 開局時擋超過人數；沒有 strictMax 的遊戲 maxPlayers 只是建議）。
- **寫法**：整局流程是 generator，需要玩家回答就停在「詢問」上；`index.js` 照詢問的 `timeout` 倒數，到了用預設答案。引擎不含計時器、不碰 Socket，亂數從外面傳入（測試、模擬固定種子）。
- **phase**：`toss`（先後手，不限時）→ `draft`（十將輪選 1-2-2-2-2-1，六明四暗，不限時）→ `assign`（主副將，雙方同時）→ `ready`（開戰展示，雙方按開始）→ `battle` → `final`（主將陣亡）。
- **武將**（hid＝武將代號）：`owner`、`role`（main／sub）、`hp`、`maxHp`、`alive`、`hand`、`equip {weapon, armor, offHorse, defHorse, treasure}`、`judge`（判定區）、`onCard`（武將牌上，不屈）、`muniu`（木牛流馬下面的牌，只有自己看得到；出牌階段可當手牌用，木牛流馬離開裝備區時棄掉，交給別人時跟著走）、`tian`（鄧艾的田，公開）、`used1`（限定技、覺醒技用過的記號）、`huashen`／`hsSkill`／`hsHero`（左慈的化身武將與目前化身技能）、`chained`（橫置）、`flipped`（蓋牌）、`cell`（基本格 0–5）、`adv`／`ret`（進攻馬前進、防禦馬後退，回合結束歸 0）、`skills`、`awakened`。
- **牌**：`{ id:"c1"…, key, suit(spade/heart/club/diamond), rank(1–13), zone(deck/hand/equip/judge/onCard/muniu/tian/process/discard), owner, as? }`；`as`＝當成別的牌（國色的樂不思蜀）。
- **詢問 kind**：`toss`、`draft`、`assign`、`ready`、`play`（出牌階段）、`discard`、`respond`（出閃／殺）、`wuxie`（雙方都問）、`rescue`（瀕死求桃，雙方都問）、`chooseCard`、`skill`、`guanxing`。
- **秒數**：回應窗口 6 秒（閃、無懈、桃）、出牌階段整段 60 秒（中間的回應窗口不扣）、棄牌 15 秒、其他選擇 15 秒；先後手、輪選、主副將、開戰展示不限時。主持「下一步」＝目前詢問用預設答案。
- **主持動作**（`screen:cmd game`）：`pause`、`resume`、`next`（目前詢問用預設答案）、`answer {askId, ...答案}`（**只限 toss、draft**：先後手、輪選照設計稿在 iPad 上點，伺服器代替被問的玩家回答）。
- **玩家動作**：只有一種 `type:"answer"`，`data:{ askId, ...答案 }`（askId 不是目前的詢問就忽略）。答案格式：
  - toss `{card:0|1, side:"red"|"blue"}`；draft `{slots:[…]}`；assign `{main, sub}`；ready `{}`
  - play `{type:"card", cardId, targets:[hid], fire?, recast?}`／`{type:"skill", skill, cards:[id], targets:[hid]}`／`{type:"end"}`
  - respond `{way:"pass"|"card"|"bagua"|"zhangba"|"jijiang", cardId?, cards?}`；wuxie／rescue `{cardId}` 或 `{pass:true}`
  - 一般選擇：yesNo `{yes}`、pickOne `{v}`、pickCards `{cards:[id]}`、pickTargets `{targets:[hid]}`、cardAndTarget `{card, target}` 或 `{pass:true}`、guanxing `{top:[id], bottom:[id]}`
  - 不合法回 `GameError("err.sansha.invalid", 繁中說明)`
- **共用畫面欄位**：`phase`、`paused`、`timerDue`、`pausedRemaining`、`sides [{id,name,avatar,side}]`、`picker`、`first`、`order`、`heroes [{id,key,owner,side,role,hp,maxHp,alive,handCount,equip,judge,onCard,tian,muniuCount,chained,flipped,cell,skills,range}]`（`cell`、`range` 是算好的最終值）、`deckCount`、`discardTop`、`round`、`turn {hero, phase, extra}`、`waiting {askId, kind, to, answered}`、`winner`、`log`（最近 60 筆，摸牌不公開是哪些）、`pool`（輪選池；暗將 `key:null`）、`toss {by, card, side, pickCard, picker, first}`（抽完才有，iPad 翻牌用）、`draft {step, seq:[{pid, n}]}`（輪選第幾步、每步誰選幾位）、`defs {heroes, skills, cards}`（武將含 `img`、`look`；技能說明含 `draft`＝暫用三國殺；牌名與說明，靜態資料）。
- **手機另有**：`me`（red／blue）、`drafted`、`pool`（自己選到的暗將有 key）、`hands [{hero, cards}]`（只有自己的；木牛流馬下面的牌也在這裡，帶 `muniu:true`）、`ask {askId, kind, prompt, data}`（問自己的才有；`data.options` 列出能用的牌、目標、次數）、`cards`（詢問裡提到的牌內容）。
- 測試：`test/sansha-flow.test.js`、`sansha-cards.test.js`、`sansha-skills.test.js`、`sansha-ui.test.js`（登記、iPad 代答、資料不外洩、透過平台介面打完整局；工具 `test/sansha-kit.js`）；模擬：`node tools/sansha-sim.js [局數] [種子]`。

## 三之七、冰上滾球 MarbleGame（`server/games/marble.js`，即時遊戲：物理在大螢幕跑）
- 規格：`冰上滾球/冰上滾球-規則與數值.md`。物理、道具、金幣在 `public/js/games/marble-screen.js` 上半部的 `MarblePhysics`（純函式，測試直接 require）。
- **meta**：`sensor: true`（要手機動作感應；大廳在非 https 網址時提示；12-11 定案只用 Render 網址玩，區網不支援）、`theme: "dark"`、`maxPlayers 20`（建議人數，20 人全部同場）。沒有設定選項（固定 3 局）。
- **phase**：`ready`（說明＋手機校正，主持按開始）→ `aim`（瞄準，倒數 15 秒 `AIM_MS`；全部在線的人都發射了就提早出發；倒數完沒發射的人用最後的瞄準角度、20% 力道自動發射）→ `roll`（滑行；120 秒大螢幕沒回報＝這局重來）→ `result`（4.5 秒自動下一局）→ … 3 局 → `final`。
- **位置**：每局開始時把在線的人隨機排成 `seats`（邊框上的順序，大螢幕照這個排）；局中加入的人下一局才上場（手機顯示「在場邊看」，可以按表情）。
- **計分**：大螢幕回報每顆彈珠的中心位置（場地半徑＝1）和撿到的金幣數，伺服器算：分數圈（6／15／28／45／65% → 50／35／25／15／5）＋金幣每枚 10，每局最高 50（`roundPts`）；金幣數夾在場上放的數量內（每 4 人 1 枚，最少 1）。每局結算時 `room.addScore`。三局總分同分比「三局距離加總」小的贏。
- **主持動作**（`screen:cmd game`）：`next`（ready → 開始；aim → 立刻發射；result → 下一局／結果）、`pause`、`resume`、`finish`、`result {round, balls:[{pid, x, y, coins}]}`（大螢幕回報）、`redo {round}`（大螢幕滑行中重整 → 這局作廢、同樣位置重新瞄準）。
- **玩家動作**：`calibrated`、`lock {round, a(弧度 ±π/4，往右為正), power(0–1)}`（只有這局上場、還沒發射的人，aim 時）。
- **即時通道** `player:stream`：`{kind:"aim", a}`（aim、還沒發射；伺服器記下最後角度給自動發射用）、`{kind:"steer", s(−1…1，以球的行進方向為準，往右為正)}`（roll）。轉給大螢幕時加上 `round`、`pid`。
- **共用畫面欄位**：`phase`、`paused`、`timerDue`、`pausedRemaining`、`round`、`rounds`、`final {ranking:[{id,name,avatar,total,rounds,dist}]}`。
- **大螢幕另有**：`seats [{id,name,avatar,locked}]`、`coins`、`shots [{pid,a,power,auto}]`（只有 roll）、`result {round, balls:[{pid,x,y,coins,pts,dist}]}`（只有 result）、`board [{id,total,last}]`、`players [{id,name,avatar,ready}]`（只有 ready）、`reactOK`。
- **手機另有**：`seated`、`locked`、`autoFired`、`myRound {pts,coins}`、`myTotal`、`myRank`、`calibrated`。
- 測試：`test/marble.test.js`（伺服器流程＋物理、道具）。

## 四、Socket 事件

### 大螢幕 → 伺服器
| 事件 | 參數 | 回覆 |
|---|---|---|
| `screen:create` | （無） | `{ ok, code, hostKey }` |
| `screen:resume` | `{ code, hostKey }` | `{ ok, code }` |
| `screen:cmd` | `{ cmd, payload }` | `{ ok, error?, errorKey?, vars? }` |

**錯誤回覆（全部事件通用）**：`{ ok:false, error, errorKey?, vars? }`。`errorKey` 是語言檔的 key（例：`err.roomFull`，`vars:{ max }`），前端用 `PG.errText(r)` 翻譯；`error` 是繁中備援。伺服器丟錯一律用 `server/errors.js` 的 `new GameError(key, 繁中訊息, vars)`。

`screen:cmd` 的 `cmd`：
| cmd | payload | 說明 |
|---|---|---|
| `start` | `{ gameId, options }` | 開始遊戲（搶答 options：`count` 題數 0=全部、`answerSec` 秒；賓果 options：`lines`、`toEnd`、`respond`、`hint`，見三之二；按鈴搶答見三之三；我畫你猜 `rounds`、`roundSec` 見三之四） |
| `end` | — | 結束遊戲回大廳 |
| `game` | `{ type, data }` | 轉給遊戲：`next`、`pause`、`resume`、`finish`、`readDone {q}`；按鈴搶答另有 `open`、`correct`、`wrong`、`skip`；我畫你猜另有 `start`、`skip` |
| `voice` | `{ on }` | 語音開關 |
| `kick` | `{ playerId }` | 移出玩家 |
| `lobby` | `{ step?, gameId? }` | 大廳步驟（1／2）、選中的遊戲；不合法的值忽略 |
| `resetScores` | — | 房間總分歸零 |

### 手機 → 伺服器
| 事件 | 參數 | 回覆 |
|---|---|---|
| `player:join` | `{ code, playerId, name, avatar, lang }` | `{ ok, code }` 或錯誤回覆 |
| `player:resume` | `{ code, playerId, lang }` | `{ ok, code }` |
| `player:action` | `{ type, data }` | （不回覆）搶答：`type:"answer"`, `data:{ q, choice }`；賓果見「三之二」；按鈴搶答 `type:"buzz"`, `data:{ round }`；我畫你猜見「三之四」；殺三國見「三之六」；冰上滾球見「三之七」 |
| `player:leave` | （無） | `{ ok }` |
| `presence` | `{ visible }` | （不回覆） |
| `player:react` | `{ kind:"emoji", emoji }` 或 `{ kind:"poke" }` | （不回覆、不存）互動按鈕。伺服器把關：表情只收 👏😂🔥❤️🎉😱、每人 0.6 秒 1 個；戳一下每人 2 秒 1 次、只在大廳 STAGE 1；只在「沒有遊戲」或遊戲 `final` 時收（遊戲有 `allowReact(playerId)` 就照它，例如賓果觀眾）；大螢幕沒連著就丟掉 |
| `player:stream` | 冰壺：`{ kind:"aim", a, spin }`（投手、瞄準中，手機每秒最多 15 次）或 `{ kind:"sweep", p(0–1), d(-1…1), cool }`（擦冰員、滑行中，每 50ms）；冰上滾球：`{ kind:"aim", a }`（瞄準中，每秒最多 15 次）或 `{ kind:"steer", s(-1…1) }`（滑行中，每 50ms） | （不回覆、volatile）即時通道。伺服器用遊戲的 `streamFilter(playerId, data)` 把關（不是該角色或階段就丟掉、數值夾在範圍內），每支手機每秒最多 30 則，轉給大螢幕 `stream` |
| `room:check` | `{ code }` | `{ ok, exists }`：手動輸入房號時先檢查房間在不在（任何連線都能問） |

### 共用
| 事件 | 方向 | 說明 |
|---|---|---|
| `rtt` | 伺服器 → 客戶端（帶回覆） | 伺服器量延遲用，客戶端收到立刻回覆 |
| `debug:ping` | 客戶端 → 伺服器（帶回覆） | 除錯面板量延遲用 |

### 伺服器 → 客戶端
| 事件 | 內容 |
|---|---|
| `state` | 大螢幕：`{ role:"screen", serverNow, theme, room:{ code, voice, players[], counts, langs[] }, game: screenView() }`（`room.lobby` = `{ step, gameId }`；`room.langs` = 在線玩家用的語言，不重複；`players[]` 每人多 `lang`）<br>手機：`{ role:"player", serverNow, theme, room:{ code, counts, screenConnected, lobby:{ step, game:{ id, name, icon, tag, description, minPlayers, maxPlayers, minutes, color } } }, me:{ id, name, avatar, score, rank }, game: playerView(id) }`<br>`theme`：`"light"`／`"dark"`，畫面主題。遊戲 `meta.theme` 有宣告就用它（大螢幕＋手機都一樣）；沒有遊戲或沒宣告時，大螢幕 `dark`、手機 `light`。前端 `common.js` 收到就切 `<html data-theme>` |
| `kicked` | `{ messageKey, message }` 被移出房間（`messageKey` 給前端翻譯，`message` 繁中備援） |
| `replaced` | `{ messageKey, message }` 同一個大螢幕／玩家在別的裝置或分頁開啟 |
| `stream` | 只送大螢幕（volatile）：`player:stream` 過濾後的內容；冰壺都另加 `throwId`，sweep 另加 `pid` |
| `react` | 只送大螢幕：`{ kind:"emoji", emoji, playerId, avatar }` 或 `{ kind:"poke", playerId, avatar }` |

## 四之一、HTTP API（`server/index.js`、`server/tts.js`）

| 路徑 | 說明 |
|---|---|
| `GET /api/info` | `{ version, publicUrl, lanUrls, games, tts }`；`tts` = 伺服器有沒有 Azure 金鑰 |
| `GET /api/qr.svg?text=` | QR Code |
| `POST /api/tts` | `{ text, lang, mood }` → `audio/mpeg`。`mood`：`"excited"` 興奮／其他 = 一般。首選：中文 `zh-CN-Xiaoxiao2:DragonHDFlashLatestNeural`（曉曉 HD）、英文 `en-AU-Isla:MAI-Voice-2.1-Flash`（Isla，預覽版）；首選失敗自動改備用 曉臻 `zh-TW-HsiaoChenNeural`／Jenny `en-US-JennyNeural`（+10%），並 10 分鐘內直接用備用。首選只開放部分區域，**Azure 資源要在 southeastasia**。回應標頭 `X-TTS-Voice` = 實際用的聲音。每句 ≤ 200 字；沒金鑰 503；每 IP 每分鐘 30 次或每月 40 萬字到頂 429；都失敗 502。記憶體快取 300 句（鍵含聲音＋語速＋語氣＋文字），不寫檔 |

| `GET /api/records/sansha` | 殺三國排行榜（`server/sansha-stats.js` 算）：`{ total, live, min, players[], heroes[], heroesLive[], profiles{名字: 個人頁}, from }`；快取 5 分鐘、有新的一場就清；Firestore 沒設定時用 git 裡的舊表資料（`from: "local"`） |
| `POST /api/auth/me` | `{ idToken }` → `{ ok, account: { name, email, at } | null, claimable: [{ name, n }] }`（還沒選名字才給 claimable）；Firestore 沒設定 503、token 不對 401 |
| `POST /api/auth/claim` | `{ idToken, name }` → `{ ok, account }`／`{ ok: false, error: "taken" }`；第一次登入選排行榜名字（舊名字＝認領舊戰績），選了不能改 |
| `GET /api/records/status` | 戰績紀錄連線檢查：`{ configured, connected, projectId, error, legacy, matches, pending }`；`connected: true` ＝ Firestore 金鑰正確 |

環境變數：`AZURE_SPEECH_KEY`、`AZURE_SPEECH_REGION`、`FIREBASE_SERVICE_ACCOUNT`（服務帳戶 JSON 整份）（Render 後台填，不進 git）

## 四之二、戰績紀錄 Firestore（`server/records.js`；專案 `partyking-adb5b`，資料庫在雪梨）
- 只有伺服器用 `firebase-admin` 寫；前端不碰（資料庫用正式版模式，前端讀寫全拒）。沒設 `FIREBASE_SERVICE_ACCOUNT` 就整個關閉
- `sansha_matches/{id}`：一場一筆
  - `source`：`"live"`（遊戲打完自動記）／`"import"`（舊勝負表）；`mode`：`"2v2"`／`"legacy"`；`at`：ISO 時間；`rounds`（live）
  - `winner`：`{ playerId?, name, main, sub }`；`losers`：同格式的陣列（舊表 3、4 人局會有多位輸家；live 只有 1 位）
  - 武將 `main`／`sub`：live ＝ `{ hero: 武將 key, name }`；import ＝ `{ code: 舊卡號, name, hero: 對到的現在武將 key 或 null }`
  - 統計：每場贏家記 1 勝、每位輸家記 1 敗（跟舊表「排行」一致）
- `accounts/{uid}`：`{ name（排行榜名字）, email, at }`；`names/{名字小寫}`：`{ uid, name }`（一個名字只能一個帳號）
- live 場次的 `winner`／`losers[0]` 另有 `uid`（沒登入＝null）、`nick`（房間暱稱）；`name` 有登入時是排行榜名字。**兩邊都有 uid 的場次才算進排行榜**
- 玩家物件（記憶體）多 `account: { uid, name } | null`：`player:join` 帶 `idToken` 時伺服器驗證後設定；手機 state 的 `me.account` ＝排行榜名字
- `meta/sansha_legacy`：`{ imported, count, at }`，有這筆就不再匯入
- 舊表來源：`data/sansha/legacy/matches-raw.tsv`（原樣照抄）、`legacy/cards.csv`（舊卡號 274 張 → 現在武將；同名不同版本用卡號分，`.1` ＝ 界限突破）→ `node tools/sansha-legacy-build.js` 產生 `data/sansha/legacy-matches.json`（只匯 1 對 1：133 場；3、4 人局 69 場不匯）

## 五、瀏覽器 localStorage

| Key | 頁面 | 內容 |
|---|---|---|
| `pg:playerId` | 手機 | 玩家 ID |
| `pg:room` | 手機 | 最後加入的房號（重開自動接回） |
| `pg:name` / `pg:avatar` | 手機 | 上次用的暱稱、頭像 |
| `pg:host:<房號>` | 大螢幕 | 該房間的 hostKey |
| `pg:screen:game` | 大螢幕 | 上次選的遊戲 |
| `pg:curl:cal` | 手機 | 冰壺試揮校正值（揮動峰值 × 0.9，最低 18；沒有就用 35） |
| `pg:curl:inv` | 手機 | 冰壺傾斜方向是否反過來（往右斜校正時量到負值） |
| `pg:mb:cal` | 手機 | 冰上滾球試甩校正值（甩動峰值 × 0.9，8～40；沒有就用 14） |
| `pg:mb:inv` | 手機 | 冰上滾球轉向方向是否反過來（橫拿往右轉校正時量到負值） |
| `pg:mb:mode` | 手機 | 冰上滾球操作方式：`"sensor"`＝甩手機＋方向盤（預設）、`"touch"`＝往上滑發射＋◀ ▶ 按鈕轉向 |
| `pg:debug` | 全部 | `"1"` = 除錯面板開啟 |
| `pg:sfx` | 大螢幕 | `"0"` = 音效關（右上 🎵／🔕；`public/js/sfx.js` 的 `PG.sfx`），沒有或 `"1"` = 開 |
| `pg:lang` | 全部 | 介面語言（`"zh-TW"`／`"en"`）；沒有就照瀏覽器語言（中文 → 繁中，其他 → 英文）。同一個網址的大螢幕和手機共用（同一台裝置開兩種才會互相影響） |

## 五之一、語言檔（`public/i18n/`）

| 檔案 | 內容 |
|---|---|
| `zh-TW.json` | 核心（首頁、大廳、手機、大螢幕、搶答、錯誤 `err.*`、訊息 `msg.*`、遊戲資訊 `game.<id>.name／desc／tag／opt.<key>[.<value>]`）。**基準語言**，程式用到的 key 一定要在這裡（`npm test` 檢查） |
| `en.json` | 核心的英文（AI 初稿，待母語者抽查） |
| `<遊戲>.zh-TW.json`／`<遊戲>.en.json` | 遊戲自己的文字（例：`bingo.*`、功能牌 `bingo.card.<kind>.name／desc`），跟遊戲模組一起「用到才載入」 |

格式：一層的 `{ "key": "文字" }`；`{變數}` 用整句模板（各語言語序不同，不要拼字串）；可以有簡單 HTML（`<br>`、`<b>`）。英文單數另外寫 `key.one`（`vars.n === 1` 時用）。缺翻譯會用繁中、console 警告一次。
伺服器 `meta` 的中文名稱、說明保留當備援；前端用 `PG.tOr("game.<id>.name", 伺服器的字)`。玩家已離開時，伺服器在名單項目加 `left: true`（前端顯示「（已離開）」的翻譯）。

## 六、題庫檔

### `data/draw-bank.json`（我畫你猜）
一行一組；`level` 只能是 `easy`／`medium`／`hard`；4 個選項中英都要有、同一組不能重複（`npm test` 會檢查）。
```json
{ "id": "s001", "level": "easy", "cat": { "zh": "分類", "en": "Category" }, "options": [{ "zh": "選項", "en": "Option" }, …4 個], "region": "通用" }
```
來源：`設計稿/你畫我猜題庫/`（使用者提供 300 組簡體 → 繁體＋台灣用語，校對表 `題庫300-繁體校對.csv`）。改完存檔，下一局生效。

### `data/quiz-bank.json`（搶答）
```json
{ "lead": "前半句（大螢幕顯示/唸出）", "answer": "正確答案", "wrong": "錯誤答案", "explanation": "公布時的說明（可省略）" }
```
改完存檔，下一局生效，不用重開伺服器。
