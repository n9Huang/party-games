// 錐形噴射預覽頁產生器：把耿鬼精靈圖與屬性色票（取自 hit/hit.json，跟能量球同一份）填進 spray_template.html
// 用法：node tools/gen_spray.js  → 產生 ../spray_preview.html
// 噴射本身沒有精靈圖，全部是程式粒子（遊戲裡用 Phaser 粒子做），所以這裡只需要色票。
const fs = require('fs'), path = require('path');
const hit = JSON.parse(fs.readFileSync(path.join(__dirname, '../hit/hit.json'), 'utf8'));
let gengar = null;
const gDir = path.join(__dirname, '../../耿鬼');
if (fs.existsSync(path.join(gDir, 'gengar3_sheet.png'))) {
  const j = JSON.parse(fs.readFileSync(path.join(gDir, 'gengar3_sheet.json'), 'utf8')), keys = Object.keys(j.frames);
  const tag = (n) => { const t = j.meta.frameTags.find((x) => x.name === n); return keys.slice(t.from, t.to + 1).map((k) => j.frames[k].frame); };
  gengar = { png: fs.readFileSync(path.join(gDir, 'gengar3_sheet.png')).toString('base64'), idle: tag('idle'), walk: tag('walk'), shadow_ball: tag('shadow_ball'),
    // 噴射出口（每隻角色各自設定，之後放進角色 JSON）：腳底中央往前 dx、往上 h，原尺寸 px。耿鬼＝張嘴那幾格的嘴巴前緣
    mouth: { dx: 24, h: 40 } };
}
const data = { ramps: hit.ramps, smokes: hit.smokes, gengar };
const tpl = fs.readFileSync(path.join(__dirname, 'spray_template.html'), 'utf8');
fs.writeFileSync(path.join(__dirname, '../spray_preview.html'), tpl.replace('/*DATA*/null', JSON.stringify(data)));
console.log('wrote spray_preview.html');
