# 派對遊戲平台（Game / party-games）

大螢幕 + 手機的多人派對遊戲（5–20 人），區網和網際網路同一套程式。
從 C:\Web\ChristmasGive 獨立出來，持續加新遊戲（搶答、功能牌賓果，之後格鬥等）。

## 開工先讀
1. `編修.md`：目前狀態、下一個目標、進行中的方案
2. `頁面架構規範.md`：改畫面或加新遊戲前必看
3. `database.md`：房間／玩家欄位、Socket 事件名稱（以它為準）
4. 做格鬥遊戲時，另外讀 `格鬥遊戲/` 裡的文件（見下方）

## 技術組合（已確認：刻意偏離 C:\Web 共用預設）
- 後端：Node ≥18 + Express + Socket.IO（`server/`），遊戲狀態存在記憶體，**目前沒有資料庫**
- 前端：`public/` 純 HTML/CSS/JS，**不用 Vite、不用 Tailwind、不用編譯**
- 理由：即時多人連線要靠常駐 Node 伺服器；頁面只有 3 個（首頁、大螢幕、手機），各自是單頁，不需要建置工具
- 遊戲畫面「用到才載入」；新遊戲不新增 HTML 頁面
- 題庫（2026-12-06 決定）：維持 `data/*.json` 放在 git，自己改檔、push 後部署；**不做線上編輯、不接資料庫**。等之後要做後台（遊戲資訊調整、頭像照片）時再一起規劃，預定方向是 Firestore（伺服器用 firebase-admin，開局讀進記憶體，JSON 當備援）
- 多國語言：`public/i18n/`（繁中＋英文），前端**不准寫死中文**（`npm test` 會檢查）

## 常用指令
- `npm run dev`：本機開發（改檔自動重啟）
- `npm test`：自動測試，改遊戲規則後一定要跑、要全過
- `npm run sim:bingo`：賓果模擬

## 部署
- 目標：Render（`render.yaml`，Blueprint）→ https://party-games-zmfm.onrender.com；GitHub `n9Huang/party-games`（私人），push master 就自動部署
- 方案：免費方案，閒置 15 分鐘會休眠，喚醒約 30–60 秒；重新部署或休眠後房間會清空
- 健康檢查：`/healthz`
- 版本號：`package.json` 的 `appVersion`（格式照共用規範 `Zm.dd-#`）；本案**沒有 sw.js**，共用規範那條不適用
- 部署前：`npm test` 全過 → 更新 appVersion → commit → push → 部署後 `curl -I` 抽查
- 注意：Render 免費方案的檔案系統重開就還原，**執行中寫入的檔案會不見**
- 環境變數（Render 後台 Environment 填，`render.yaml` 只宣告名稱）：`AZURE_SPEECH_KEY`、`AZURE_SPEECH_REGION`（大螢幕 Azure 語音；沒設就用瀏覽器內建語音）。**Claude 不碰金鑰**

## 重要位置
| 路徑 | 內容 |
|---|---|
| `server/index.js` | 伺服器入口、區網 IP、QR Code |
| `server/rooms.js` | 房間、在線狀態、斷線重連、個別推送 |
| `server/games/` | 每個遊戲一個檔（或一個資料夾） |
| `data/quiz-bank.json` | 搶答題庫 |
| `public/screen.html`／`play.html` | 大螢幕／手機 |
| `test/` | 自動測試 |
| `tools/` | 模擬、圖片轉檔工具 |
| `設計稿/` | 畫面示意 |

## 格鬥遊戲（`格鬥遊戲/`）
- 是本平台的**其中一個遊戲**，不是獨立專案；開工流程看 `格鬥遊戲/開工說明-ClaudeCode.md`
- 戰鬥邏輯在大螢幕跑，伺服器只轉送手機按鍵（「即時遊戲」模式，跟搶答不同）
- 程式放獨立資料夾（如 `server/games/fight/`、`public/fight/`），**不能影響搶答和賓果**
- 引擎等技術選擇（例如是否用 Phaser 3）先問過再做
- 角色名稱、圖片目前是自用佔位，都放 JSON 設定檔；**公開部署前要換成自己設計的角色**
