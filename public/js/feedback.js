// 意見回應（12-10）：連到 Google 表單。表單網址、題目代號只寫在這裡，之後換表單或換成自己的後台只改這個檔。
// 「玩了哪個遊戲」用 Google 表單的預填連結自動帶入：網址加 entry.<題目代號>=<遊戲名稱>（伺服器給的繁中名稱，試算表才好整理）
(function () {
  const FORM = "https://docs.google.com/forms/d/e/1FAIpQLSeejnlDX6_37oTadTId6g2k0C-pP6hd-SvcHOW1yKbf37NfHg/viewform";
  const GAME_ENTRY = "entry.104988259"; // 第 1 題「玩了哪個遊戲？」（簡答）
  // game：遊戲狀態（有 name／id）；不給就是一般入口（首頁），不帶入
  // detail（12-12 山中小屋）：回報哪一張卡／哪一段劇本，接在遊戲名稱後面（例如「山中小屋 | ev-23 鏡中影像」）
  window.PG = window.PG || {};
  PG.feedbackUrl = (game, detail) => {
    const name = game && (game.name || game.id);
    const v = name && detail ? `${name} | ${detail}` : name;
    return v ? `${FORM}?usp=pp_url&${GAME_ENTRY}=${encodeURIComponent(v)}` : FORM;
  };
})();
