// Build preview.html from a sprite-sheet JSON (TexturePacker hash + Aseprite frameTags).
const fs = require('fs');
const path = require('path');
const [, , jsonFile, outHtml, title] = process.argv;
const j = JSON.parse(fs.readFileSync(jsonFile, 'utf8'));
const frames = Object.values(j.frames).map((f) => ({ ...f.frame, d: f.duration || 83 }));
const tags = (j.meta.frameTags || [{ name: 'all', from: 0, to: frames.length - 1 }]).map((t) => ({ n: t.name, a: t.from, b: t.to }));
const fw = frames[0].w, fh = frames[0].h;
const img = j.meta.image;
const html = `<!DOCTYPE html><html lang="zh-Hant"><head><meta charset="utf-8"><title>${title} 預覽</title>
<style>body{margin:0;background:#2b2b38;color:#ddd;font-family:sans-serif;display:flex;flex-direction:column;align-items:center;gap:12px;padding:20px}
canvas{image-rendering:pixelated;background:repeating-conic-gradient(#3a3a48 0 25%,#33333f 0 50%) 0 0/16px 16px;border-radius:8px}
.row{display:flex;gap:16px;align-items:center;flex-wrap:wrap;justify-content:center;font-size:14px}
button{background:#44445a;color:#eee;border:1px solid #666;border-radius:6px;padding:4px 12px;cursor:pointer}button.on{background:#7a5cc4;border-color:#a98ef0}</style></head><body>
<h2 style="margin:0">${title}（原尺寸 ${fw}×${fh}）</h2>
<div class="row" id="tags"></div>
<canvas id="c" width="${fw}" height="${fh}"></canvas>
<div class="row"><label>放大 <select id="z"><option>1</option><option selected>2</option><option>4</option><option>6</option></select>×</label>
<label>速度 <input id="s" type="range" min="0.25" max="2" step="0.25" value="1"> <span id="sv">1x</span></label>
<label><input type="checkbox" id="p"> 暫停</label><span id="fi"></span></div>
<script>
const F=${JSON.stringify(frames)},T=${JSON.stringify(tags)};
const img=new Image();img.src=${JSON.stringify(img)}+"?"+Date.now();
const $=id=>document.getElementById(id),c=$("c"),x=c.getContext("2d");
let tag=T[0],i=tag.a,t=0,last=0;
T.forEach(g=>{const b=document.createElement("button");b.textContent=g.n;b.onclick=()=>{tag=g;i=g.a;t=0;document.querySelectorAll("#tags button").forEach(e=>e.classList.toggle("on",e===b))};$("tags").appendChild(b);if(g===tag)b.classList.add("on")});
const zoom=()=>{c.style.width=${fw}*$("z").value+"px";c.style.height=${fh}*$("z").value+"px"};$("z").onchange=zoom;zoom();
$("s").oninput=()=>$("sv").textContent=$("s").value+"x";
function loop(now){const dt=(now-last)*$("s").value;last=now;if(!$("p").checked){t+=dt;while(t>=F[i].d){t-=F[i].d;i=i>=tag.b?tag.a:i+1;}}
const f=F[i];x.clearRect(0,0,c.width,c.height);x.drawImage(img,f.x,f.y,f.w,f.h,0,0,f.w,f.h);$("fi").textContent=tag.n+"：第 "+(i-tag.a+1)+" / "+(tag.b-tag.a+1)+" 格";requestAnimationFrame(loop);}
img.onload=()=>requestAnimationFrame(t=>{last=t;loop(t)});
</script></body></html>`;
fs.writeFileSync(outHtml, html);
console.log('frames', frames.length, 'tags', tags.map((t) => t.n + ':' + t.a + '-' + t.b).join(' '), 'size', fw, fh);
