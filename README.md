# 🎉 派對遊戲

大螢幕 + 手機的多人派對遊戲平台（5–20 人）。Node.js + Socket.IO。

## 在自己電腦跑（區網）

```
npm install      # 第一次才需要
npm start
```

1. 大螢幕（iPad / 電視 / 筆電）打開終端機印出的「區網」網址，選「我是大螢幕」
2. 手機連同一個 Wi-Fi，掃大螢幕上的 QR Code 加入
3. 第一次執行時 Windows 會跳出防火牆詢問，請選「允許」（私人網路）

## 部署到 Render（網際網路）

1. 把這個資料夾放到 GitHub
2. Render → New → Blueprint → 選這個專案（會讀 `render.yaml`）
3. 免費方案 15 分鐘沒人用會休眠，下次打開要等約 30–60 秒喚醒

## 檔案結構

| 路徑 | 內容 |
|---|---|
| `server/index.js` | 伺服器入口、區網 IP、QR Code |
| `server/rooms.js` | 房間、玩家在線狀態、斷線重連、個別推送 |
| `server/games/` | 每個遊戲一個檔案（目前：`quiz.js` 搶答） |
| `data/quiz-bank.json` | 搶答題庫（改完不用重開伺服器，下一局生效） |
| `public/screen.html` | 大螢幕 |
| `public/play.html` | 手機 |

## 搶答題庫格式

```json
{ "lead": "台灣最高的山是", "answer": "玉山", "wrong": "雪山", "explanation": "玉山主峰約 3,952 公尺" }
```
正確答案每次隨機放 A 或 B。
