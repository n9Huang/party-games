// 標題（首頁、手機加入頁）：透明彩帶底圖＋四層彩字，樣式在 css/style.css「標題」段。
// 文字來自 common.brandArt，用「|」分段，段依序配 金／藍／粉；中文每個字各自歪一點，英文整個單字一起。
// 要在 i18n.js 之後載入；換語言會整頁重整，所以產生一次就好。
(function () {
  const COLORS = ["gold", "blue", "pink"];
  const TILT = [["-6deg", "0"], ["3deg", "-.03em"], ["-3deg", ".02em"], ["4deg", "-.02em"], ["-2deg", "0"], ["3deg", ".02em"]];
  const CJK = /\p{Script=Han}/u; // 中日韓漢字：逐字上色；其他（英文）整個單字一起
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

  // tag：首頁用 h1，手機用 div；cls：版面用的額外 class
  function titleArt(tag, cls) {
    tag = tag || "div";
    let n = 0;
    const glyphs = [];
    PG.t("common.brandArt").split("|").forEach((seg, i) => {
      const word = !CJK.test(seg);
      (word ? [seg] : [...seg]).forEach((g) => {
        const [r, y] = TILT[n++ % TILT.length];
        glyphs.push(`<i class="${COLORS[i % COLORS.length]}${word ? " w" : ""}" style="--r:${r};--y:${y}">${esc(g)}</i>`);
      });
    });
    const line = glyphs.join("");
    const layers = ["l1", "l2", "l3", "l4"].map((l) => `<span class="${l}" aria-hidden="true">${line}</span>`).join("");
    return `<div class="title-art ${cls || ""}"><img src="img/banner.webp" alt=""><${tag} class="title-art-tt" aria-label="${esc(PG.t("common.brandPlain"))}">${layers}</${tag}></div>`;
  }

  PG.titleArt = titleArt;
})();
