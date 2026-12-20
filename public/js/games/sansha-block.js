// 殺三國：方塊人偶（共用骨架＋掛點＋零件＋像素貼皮）。sansha-screen.js 用 import() 載入。
// 規劃見 Claude Doc「殺三國方塊人偶零件規劃」：所有武將共用同一副身體與動作，靠 look 欄位挑零件和顏色。
// 座標單位「格」：頭 8、身體 8×12×4、手腳 4×12×4，總高 32 格；身體正面朝 +z，右手在 -x。
// 第一階段只有 look.block = true 的武將（張飛、小喬）使用。
// 12-13 起預設用「新人偶」（約 4 頭身、手肘膝蓋真的彎、寬袖褲裙等版型、關節彈簧慢半拍）；look.block_style = "big" 才用舊的大頭方塊人。

const C = 0.065; // 一格的長度（公尺）
const TD = 2; // 每格 2×2 像素

// ---------- 顏色與亂數 ----------
let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const hx = (s) => [parseInt(s.slice(1, 3), 16), parseInt(s.slice(3, 5), 16), parseInt(s.slice(5, 7), 16)];
const col = (v) => (typeof v === "string" ? hx(v) : v);
const vary = (c, n) => c.map((v) => Math.max(0, Math.min(255, v + Math.round((rnd() * 2 - 1) * n))));
const mix = (c, k) => c.map((v) => Math.max(0, Math.min(255, Math.round(v * k))));
const css = (c) => `rgb(${c[0]},${c[1]},${c[2]})`;

// ---------- 貼皮：一個方塊六面各一張小 canvas ----------
// 面的名稱：front(+z) back(-z) left(-x，人物右側) right(+x，人物左側) top bottom（跟 Blender 版一樣）
class Skin {
  constructor(w, h, d) {
    const W = Math.round(w * TD), H = Math.round(h * TD), D = Math.round(d * TD);
    this.size = { front: [W, H], back: [W, H], left: [D, H], right: [D, H], top: [W, D], bottom: [W, D] };
    this.cv = {};
    for (const f in this.size) {
      const c = document.createElement("canvas");
      [c.width, c.height] = this.size[f].map((v) => Math.max(1, v));
      this.cv[f] = c;
    }
  }
  faces(list) { return list || Object.keys(this.size); }
  px(f, x, y, c) {
    const [W, H] = this.size[f];
    if (x < 0 || y < 0 || x >= W || y >= H) return;
    const g = this.cv[f].getContext("2d");
    g.fillStyle = css(c);
    g.fillRect(x, y, 1, 1);
  }
  rect(f, x0, y0, x1, y1, c, n = 0) {
    c = col(c);
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) this.px(f, x, y, n ? vary(c, n) : c);
  }
  fill(c, n = 6, list) {
    for (const f of this.faces(list)) { const [W, H] = this.size[f]; this.rect(f, 0, 0, W - 1, H - 1, c, n); }
    return this;
  }
  stripes(c, step = 4, list = ["front", "left", "right", "back"]) {
    for (const f of list) { const [W, H] = this.size[f]; for (let x = 0; x < W; x += step) this.rect(f, x, 0, x, H - 1, c); }
    return this;
  }
  band(y0, c, cl, cd, list = ["front", "left", "right", "back"]) {
    for (const f of list) {
      const [W, H] = this.size[f]; const y = y0 >= 0 ? y0 : H + y0;
      this.rect(f, 0, y, W - 1, y + 2, c); this.rect(f, 0, y, W - 1, y, cl); this.rect(f, 0, y + 2, W - 1, y + 2, cd);
    }
    return this;
  }
}

// 新人偶的方塊位置（格；x 左右、y 高、z 前後(+z 在前)）。脖子頂固定在 24 格，舊的頭和頭飾直接沿用。
const AG = {
  m: { thigh: [0.06, 3.52, 1.87], shin: [0.19, 3.03, 1.56], foot: [0.19, 3.03, -1.87, 2.97, 1.65], hip: 13.68, knee: 6.74, body: [3.62, 23.17, 2.41],
       arm: [3.79, 6.41, 1.31], shoulderY: 22.17, elbowY: 16.14, wristY: 10.11 },
  f: { thigh: [0.13, 3.5, 1.82], shin: [0.43, 3.2, 1.52], foot: [0.43, 3.2, -1.96, 3.11, 1.73], hip: 13.8, knee: 6.8, body: [3.23, 23.14, 2.7],
       arm: [3.41, 5.77, 1.18], shoulderY: 22.08, elbowY: 16.0, wristY: 9.93, bust: [2.53, 19.41, 22.87, 2.85] },
};

export function create(T) {
  const texOf = (cv) => {
    const t = new T.CanvasTexture(cv);
    t.magFilter = T.NearestFilter; t.minFilter = T.NearestFilter; t.generateMipmaps = false; t.colorSpace = T.SRGBColorSpace;
    return t;
  };
  const ORDER = ["right", "left", "top", "bottom", "front", "back"]; // BoxGeometry：+x -x +y -y +z -z
  const solid = {};
  const flat = (hex, emissive) => solid[hex + (emissive || "")] || (solid[hex + (emissive || "")] = new T.MeshLambertMaterial({ color: new T.Color(hex), emissive: emissive || 0 }));

  // ---------- 第二階段：從舊的 look（hat、beard、accent、國籍）推出方塊人的零件和顏色 ----------
  // 規則：頭盔／頭巾＝武將（鱗甲、肩甲、披風、褲子）；冠＝君主（長袍、披風）；道冠＝文官（長袍、廣袖）；女性＝長袍、廣袖、披帛、長髮。
  // heroes.json 的 look 若直接寫了 top／lower／back／sleeve／shoulder／hair／colors 等欄位，以它為準。
  const KD_SUB = { wei: "#3a5a9a", shu: "#b0302a", wu: "#2f7d4f", qun: "#6a6a72" };
  const WHITE_HAIR = "#d9d4c7";
  function derive(def) {
    const o = def.look || {};
    const female = def.gender === "f";
    const hat = o.block_hat || o.hat || "";
    const role = female ? (hat === "pony" ? "heroine" : "lady") : hat === "crown" ? "lord" : hat === "daoguan" ? "scholar" : "general";
    const L = {};
    if (role === "general") Object.assign(L, { top: "scale", lower: "pants", back: "cape", sleeve: "narrow", shoulder: "triple" });
    if (role === "lord") Object.assign(L, { top: "robe", lower: "robe", back: "cape", sleeve: "narrow", shoulder: "none" });
    if (role === "scholar") Object.assign(L, { top: "robe", lower: "robe", back: "none", sleeve: "wide", shoulder: "none" });
    if (role === "heroine") Object.assign(L, { top: "robe", lower: "robe", back: "cape", sleeve: "narrow", shoulder: "none" });
    const main = o.accent || (female ? "#7ab8e0" : "#2c2f36");
    const sub = KD_SUB[def.kingdom] || "#8c1c22";
    const old = o.beardColor === WHITE_HAIR;
    L.colors = { main, sub: sub.toLowerCase() === main.toLowerCase() ? "#e8b43c" : sub, hair: old ? WHITE_HAIR : o.beardColor && o.beardColor !== "#141012" ? o.beardColor : "#1c1418" };
    if (!o.face && o.brows) L.face = { brows: o.beard === "bushy" ? "thick" : "normal" };
    return L;
  }

  // ---------- 一個人偶 ----------
  function build(def, side) {
    seed = 7 + [...(def.key || "x")].reduce((a, ch) => a + ch.charCodeAt(0), 0);
    const D0 = derive(def);
    const L = Object.assign({}, D0, def.look || {});
    L.colors = Object.assign({}, D0.colors, (def.look && def.look.colors) || {});
    const female = def.gender === "f";
    const P = Object.assign({ main: female ? "#7ab8e0" : "#2c2f36", sub: female ? "#f2a0b8" : "#8c1c22", skin: female ? "#f8dcc4" : "#e8b48a", hair: "#1c1418", trim: "#e8b43c" }, L.colors || {});
    const pal = {};
    for (const k in P) pal[k] = hx(P[k]);
    const DARK = (c, k = 0.72) => mix(c, k);
    const LIGHT = (c) => c.map((v) => Math.min(255, Math.round(v + (255 - v) * 0.45)));
    const WHITE = hx("#fbf6ee"), INK = hx("#141012"), GOLD = hx("#e8b43c"), GOLDL = hx("#ffe08a"), GOLDD = hx("#a87420"), RED = hx("#d4243a");
    const mats = [];

    const body = new T.Group();
    body.rotation.y = Math.PI / 2; // 戰場上人物面向 +x
    // 關節（abs＝站姿時的絕對位置，單位格）
    const J = {};
    const joint = (name, parent, abs) => {
      const g = new T.Group();
      const p = parent ? J[parent] : null;
      g.userData.abs = abs;
      g.position.set(...(p ? abs.map((v, i) => (v - p.userData.abs[i]) * C) : abs.map((v) => v * C)));
      (p || body).add(g);
      J[name] = g;
      return g;
    };
    const ANIME = (L.block_style || "anime") !== "big";
    const G = AG[female ? "f" : "m"];
    if (ANIME) { // 新人偶：用 Bone 當關節，手腳才能真的彎（SkinnedMesh）
      const bone = (name, parent, abs) => {
        const g = new T.Bone(); const p = parent ? J[parent] : null; g.userData.abs = abs;
        g.position.set(...(p ? abs.map((v, i) => (v - p.userData.abs[i]) * C) : abs.map((v) => v * C)));
        (p || body).add(g); J[name] = g; return g;
      };
      bone("root", null, [0, G.hip, 0]);
      bone("waist", "root", [0, G.hip, 0]);
      bone("neck", "waist", [0, 24, 0]);
      const ax = (G.arm[0] + G.arm[1]) / 2, lx = (G.thigh[0] + G.thigh[1]) / 2;
      for (const [s, sg] of [["r", -1], ["l", 1]]) {
        bone("shoulder_" + s, "waist", [sg * ax, G.shoulderY - 0.6, 0]);
        bone("elbow_" + s, "shoulder_" + s, [sg * ax, G.elbowY, 0]);
        bone("hip_" + s, "root", [sg * lx, G.hip, 0]);
        bone("knee_" + s, "hip_" + s, [sg * lx, G.knee, 0]);
      }
    } else {
      joint("root", null, [0, 12, 0]);
      joint("waist", "root", [0, 12, 0]);
      joint("neck", "waist", [0, 24, 0]);
      for (const [s, x] of [["r", -6], ["l", 6]]) {
        joint("shoulder_" + s, "waist", [x, 22, 0]);
        joint("elbow_" + s, "shoulder_" + s, [x, 16, 0]);
        joint("hip_" + s, "root", [x / 3, 12, 0]);
        joint("knee_" + s, "hip_" + s, [x / 3, 6, 0]);
      }
    }
    // 方塊零件：照 Blender 版的座標寫（x, y＝前後(負的在前), z＝高），掛到關節上
    const mbox = (jn, x0, y0, z0, w, d, h, sk) => {
      const ms = ORDER.map((f) => {
        const m = new T.MeshLambertMaterial({ map: texOf(sk.cv[f]) });
        mats.push(m);
        return m;
      });
      const mesh = new T.Mesh(new T.BoxGeometry(w * C, h * C, d * C), ms);
      mesh.castShadow = true;
      const a = J[jn].userData.abs;
      mesh.position.set((x0 + w / 2 - a[0]) * C, (z0 + h / 2 - a[1]) * C, (-(y0 + d / 2) - a[2]) * C);
      J[jn].add(mesh);
      return mesh;
    };
    // 小方塊堆（配件）：cells 是 Blender 座標的中心點
    const vox = (jn, cells, hex, s = 1) => {
      const a = J[jn].userData.abs;
      const pos = [], nor = [], idx = [];
      const b = new T.BoxGeometry(s * C, s * C, s * C);
      const bp = b.attributes.position.array, bn = b.attributes.normal.array, bi = b.index.array;
      cells.forEach(([x, y, z], k) => {
        const ox = (x - a[0]) * C, oy = (z - a[1]) * C, oz = (-y - a[2]) * C;
        for (let i = 0; i < bp.length; i += 3) { pos.push(bp[i] + ox, bp[i + 1] + oy, bp[i + 2] + oz); nor.push(bn[i], bn[i + 1], bn[i + 2]); }
        for (const i of bi) idx.push(i + k * 24);
      });
      const g = new T.BufferGeometry();
      g.setAttribute("position", new T.Float32BufferAttribute(pos, 3));
      g.setAttribute("normal", new T.Float32BufferAttribute(nor, 3));
      g.setIndex(idx);
      const m = new T.MeshLambertMaterial({ color: new T.Color(hex) });
      mats.push(m);
      const mesh = new T.Mesh(g, m);
      mesh.castShadow = true;
      J[jn].add(mesh);
      return mesh;
    };

    // ---------- 下身 ----------
    const lower = L.lower || (female ? "robe" : "pants");
    const top = L.top || (female ? "robe" : "scale");
    const back = L.back || (female ? "shawl" : "cape");
    const sleeve = L.sleeve || (female ? "wide" : "narrow");
    const skinned = [];
    let capeJ = null;
    if (ANIME) animeBody(); else {
    const robeSkin = (sk, flowers, hem) => {
      sk.stripes(DARK(pal.main, 0.8), 4);
      if (flowers) for (const f of ["front", "left", "right", "back"]) {
        const [W, H] = sk.size[f];
        for (let k = 0; k < Math.max(1, (W * H) / 70); k++) {
          const x = 1 + Math.floor(rnd() * (W - 3)), y = Math.floor(rnd() * (H - 4));
          sk.px(f, x, y + 1, WHITE); sk.px(f, x + 1, y, WHITE); sk.px(f, x + 1, y + 2, WHITE); sk.px(f, x + 2, y + 1, WHITE); sk.px(f, x + 1, y + 1, pal.sub);
        }
      }
      if (hem) sk.band(-3, WHITE, [255, 255, 255], DARK(pal.main));
      return sk;
    };
    for (const [s, x] of [["r", -4], ["l", 0]]) {
      if (lower === "pants") {
        const PANT = hx("#3a2a22");
        mbox("hip_" + s, x - 0.2, -2.2, 6, 4.4, 4.4, 6, new Skin(4.4, 6, 4.4).fill(PANT).stripes(hx("#2a1e18"), 3));
        const kn = new Skin(4.3, 4.3, 4.3).fill(DARK(pal.main, 1), 5); kn.rect("front", 2, 2, 6, 6, LIGHT(pal.main));
        mbox("hip_" + s, x - 0.15, -2.15, 6 - 2.15, 4.3, 4.3, 4.3, kn);
        const bt = new Skin(4.6, 6, 4.6).fill(hx("#1c1414"), 4).band(0, pal.main, LIGHT(pal.main), DARK(pal.main)).fill(INK, 2, ["bottom"]);
        for (const f of ["front", "left", "right", "back"]) { const [W, H] = bt.size[f]; bt.rect(f, 0, H - 2, W - 1, H - 1, hx("#3a2a20")); }
        mbox("knee_" + s, x - 0.3, -2.3, 0, 4.6, 4.6, 6, bt);
      } else {
        mbox("hip_" + s, x - 0.2, -2.2, 6, 4.4, 4.4, 6, robeSkin(new Skin(4.4, 6, 4.4).fill(pal.main), true));
        mbox("hip_" + s, x - 0.15, -2.15, 6 - 2.15, 4.3, 4.3, 4.3, robeSkin(new Skin(4.3, 4.3, 4.3).fill(pal.main), false));
        const sh = robeSkin(new Skin(4.6, 6, 4.6).fill(LIGHT(pal.main)), true, true).fill(pal.sub, 3, ["bottom"]);
        for (const f of ["front", "left", "right", "back"]) { const [W, H] = sh.size[f]; sh.rect(f, 0, H - 1, W - 1, H - 1, pal.sub); }
        mbox("knee_" + s, x - 0.3, -2.3, 0, 4.6, 4.6, 6, sh);
      }
    }
    if (lower === "robe") mbox("root", -4.5, -2.5, 10, 9, 5, 3, robeSkin(new Skin(9, 3, 5).fill(LIGHT(pal.main)), true, true)); // 腰下裙襬（不跟腳動）
    if (L.tasset || lower === "pants") {
      for (const [y0] of [[-2.6], [2.0]]) {
        const sk = new Skin(9, 3, 0.6).fill(pal.main, 4);
        for (const f of ["front", "back"]) { const [W, H] = sk.size[f]; for (let x = 0; x < W; x += 3) sk.rect(f, x, 0, x, H - 1, DARK(pal.main, 0.55)); sk.rect(f, 0, H - 1, W - 1, H - 1, GOLD); }
        mbox("root", -4.5, y0, 9, 9, 0.6, 3, sk);
      }
    }

    // ---------- 上身 ----------
    const bd = new Skin(8, 12, 4);
    if (top === "scale") {
      const IRONL = LIGHT(pal.main), IROND = DARK(pal.main, 0.55);
      bd.fill(pal.main, 4);
      for (const f of ["front", "left", "right", "back"]) {
        const [W, H] = bd.size[f];
        for (let y = 4; y < H; y += 3) for (let x = (Math.floor(y / 3) % 2) * 2; x < W; x += 4) { bd.rect(f, x, y, x + 2, y, IRONL); bd.px(f, x + 1, y + 1, IROND); }
      }
      bd.band(16, GOLD, GOLDL, GOLDD);
      bd.rect("front", 0, 0, 15, 2, pal.sub); bd.rect("front", 5, 0, 10, 4, pal.sub);
      for (let y = 5; y < 13; y++) for (let x = 4; x < 12; x++) if ((x - 7.5) ** 2 + (y - 8.5) ** 2 <= 13) bd.px("front", x, y, (x + y) % 5 ? hx("#c8ccd4") : hx("#f2f4f8"));
      bd.rect("front", 6, 7, 9, 10, hx("#a8acb4")); bd.rect("front", 7, 8, 8, 9, GOLD);
      bd.rect("front", 6, 15, 9, 19, GOLDL); bd.px("front", 6, 16, INK); bd.px("front", 9, 16, INK); bd.rect("front", 7, 18, 8, 18, RED);
    } else {
      bd.fill(pal.main, 6);
      for (let y = 0; y < 8; y++) { const half = Math.max(0, 5 - y); bd.rect("front", 8 - half, y, 7 + half, y, WHITE); }
      for (let y = 0; y < 13; y++) bd.rect("front", 11 - y, y, 12 - y, y, WHITE);
      for (const f of ["front", "left", "right", "back"]) {
        const [W, H] = bd.size[f];
        bd.rect(f, 0, 14, W - 1, 17, pal.sub); bd.rect(f, 0, 14, W - 1, 14, LIGHT(pal.sub)); bd.rect(f, 0, 17, W - 1, 17, DARK(pal.sub, 0.8));
        for (let x = 1; x < W; x += 4) for (let y = 19; y < H - 1; y += 3) bd.px(f, x, y, LIGHT(pal.main));
      }
      bd.rect("front", 7, 18, 8, 22, pal.sub);
    }
    mbox("waist", -4, -2, 12, 8, 4, 12, bd);
    // 背後
    if (back === "cape") {
      const sk = new Skin(8.4, 15.5, 0.8).fill(pal.sub, 6);
      for (const f of ["back", "front"]) { const [W, H] = sk.size[f]; for (let x = 1; x < W; x += 4) sk.rect(f, x, 0, x, H - 1, DARK(pal.sub)); sk.rect(f, 0, H - 2, W - 1, H - 1, GOLD); }
      mbox("waist", -4.2, 2.05, 8, 8.4, 0.8, 15.5, sk);
    } else if (back === "shawl") {
      mbox("waist", -4.7, 2.0, 20, 9.4, 0.5, 2, new Skin(9.4, 2, 0.5).fill(pal.sub, 4));
      for (const s of [-1, 1]) {
        const sk = new Skin(0.5, 12, 1.6).fill(pal.sub, 4);
        for (const f of ["left", "right", "front", "back"]) { const [W, H] = sk.size[f]; for (let y = 0; y < H; y += 4) sk.rect(f, 0, y, W - 1, y, LIGHT(pal.sub)); }
        mbox("waist", s > 0 ? 4.05 : -4.55, 0.6, 9, 0.5, 1.6, 12, sk);
      }
    }
    // ---------- 手 ----------
    const armC = top === "scale" ? pal.sub : pal.main;
    for (const [s, x] of [["r", -8], ["l", 4]]) {
      const ua = new Skin(4, 9, 4).fill(armC, 6).stripes(DARK(armC, 0.75), 3);
      mbox("shoulder_" + s, x, -2, 16, 4, 4, 9, ua);
      mbox("shoulder_" + s, x + 0.05, -1.95, 16 - 1.95, 3.9, 3.9, 3.9, new Skin(3.9, 3.9, 3.9).fill(armC, 6));
      const fa = new Skin(4, 6, 4);
      if (sleeve === "narrow" && top === "scale") {
        fa.fill(pal.main, 4);
        for (const f of ["front", "left", "right", "back"]) {
          const [W, H] = fa.size[f];
          fa.rect(f, 0, H - 4, W - 1, H - 1, pal.skin, 3); fa.rect(f, 0, 0, W - 1, 0, GOLD); fa.rect(f, 0, H - 5, W - 1, H - 5, GOLD);
          for (let y = 2; y < H - 5; y += 2) fa.rect(f, 1, y, W - 2, y, LIGHT(pal.main));
        }
      } else {
        fa.fill(armC, 6);
        for (const f of ["front", "left", "right", "back"]) { const [W, H] = fa.size[f]; fa.rect(f, 0, H - 4, W - 1, H - 1, pal.skin, 3); }
      }
      fa.fill(pal.skin, 3, ["bottom"]);
      mbox("elbow_" + s, x, -2, 10, 4, 4, 6, fa);
      if (sleeve === "wide") {
        const sl = new Skin(5.2, 4.5, 5.2).fill(LIGHT(pal.main), 5);
        for (const f of ["front", "left", "right", "back"]) {
          const [W, H] = sl.size[f]; sl.rect(f, 0, H - 2, W - 1, H - 1, WHITE); sl.rect(f, 0, H - 3, W - 1, H - 3, DARK(pal.main));
          for (let xx = 1; xx < W; xx += 3) sl.px(f, xx, 3, pal.sub);
        }
        sl.fill(DARK(pal.main, 0.4), 2, ["bottom"]);
        mbox("elbow_" + s, x - 0.6, -2.6, 11.5, 5.2, 5.2, 4.5, sl);
      }
      if ((L.shoulder || (top === "scale" ? "triple" : "none")) === "triple") {
        for (let k = 0; k < 3; k++) {
          const w = 5.4 - k * 0.3;
          const sk = new Skin(w, 1.6, w).fill(pal.main, 4).fill(LIGHT(pal.main), 3, ["top"]);
          for (const f of ["front", "left", "right", "back"]) { const [W, H] = sk.size[f]; sk.rect(f, 0, H - 1, W - 1, H - 1, GOLD); }
          mbox("shoulder_" + s, x - 0.7 + k * 0.15 + (s === "r" ? -0.3 : 0.3), -2.7 + k * 0.15, 24.4 - k * 1.3, w, w, 1.6, sk);
        }
      }
    }
    } // 舊大頭方塊人的身體到這裡

    // ---------- 新人偶的身體 ----------
    function animeBody() {
      const bx = G.body[0], by = G.body[1], bz = G.body[2], hip = G.hip;
      const VC = new T.Color();
      // 會彎的一段：一圈一圈的方框（y 高度、x0/x1、z0/z1、a＝吃上骨頭幾成），每段一個顏色（帶一點雜色，像像素貼皮）
      const limb = (rings, cols, A, B) => {
        const pos = [], colA = [], si = [], sw = [];
        const corner = (r, i) => [[r.x0, r.z1], [r.x1, r.z1], [r.x1, r.z0], [r.x0, r.z0]][i];
        let c3 = [0, 0, 0];
        const vtx = (r, i) => { const [x, z] = corner(r, i); pos.push(x * C, r.y * C, z * C); colA.push(...c3); si.push(0, 1, 0, 0); sw.push(r.a, 1 - r.a, 0, 0); };
        const quad = (p, q, r, t, c) => { const v = vary(col(c), 8); VC.setRGB(v[0] / 255, v[1] / 255, v[2] / 255, T.SRGBColorSpace); c3 = [VC.r, VC.g, VC.b]; for (const [rr, i] of [p, q, r, p, r, t]) vtx(rr, i); };
        for (let n = 0; n < rings.length - 1; n++) {
          const a = rings[n], b = rings[n + 1];
          for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; quad([a, i], [b, i], [b, j], [a, j], cols[n]); }
        }
        const f = rings[0], l = rings[rings.length - 1];
        quad([f, 0], [f, 3], [f, 2], [f, 1], cols[0]);
        quad([l, 0], [l, 1], [l, 2], [l, 3], cols[cols.length - 1]);
        const g = new T.BufferGeometry();
        g.setAttribute("position", new T.Float32BufferAttribute(pos, 3));
        g.setAttribute("color", new T.Float32BufferAttribute(colA, 3));
        g.setAttribute("skinIndex", new T.Uint16BufferAttribute(si, 4));
        g.setAttribute("skinWeight", new T.Float32BufferAttribute(sw, 4));
        g.computeVertexNormals();
        const m = new T.MeshLambertMaterial({ vertexColors: true, flatShading: true });
        mats.push(m);
        const mesh = new T.SkinnedMesh(g, m);
        mesh.castShadow = true; mesh.frustumCulled = false;
        skinned.push([mesh, A, B]);
      };
      const ring = (y, cx, hw, cz, hd, a) => ({ y, x0: cx - hw, x1: cx + hw, z0: cz - hd, z1: cz + hd, a });
      // 方塊（three 座標，格）掛到關節
      const tbox = (jn, x0, y0, z0, x1, y1, z1, m) => {
        const a = J[jn].userData.abs, mesh = new T.Mesh(new T.BoxGeometry((x1 - x0) * C, (y1 - y0) * C, (z1 - z0) * C), m);
        mesh.position.set(((x0 + x1) / 2 - a[0]) * C, ((y0 + y1) / 2 - a[1]) * C, ((z0 + z1) / 2 - a[2]) * C);
        mesh.castShadow = true; J[jn].add(mesh); return mesh;
      };
      const skinMats = (sk) => ORDER.map((f) => { const m = new T.MeshLambertMaterial({ map: texOf(sk.cv[f]) }); mats.push(m); return m; });
      const flatM = (c) => { const m = new T.MeshLambertMaterial({ color: new T.Color(css(col(c))) }); mats.push(m); return m; };
      const robeTop = top !== "scale";
      const topC = robeTop ? (female ? LIGHT(pal.main) : pal.main) : pal.main;
      // 上身：一個方塊＋像素貼皮
      const W = bx * 2, H = by - hip, Dp = bz * 2;
      const bd = new Skin(W, H, Dp);
      if (!robeTop) {
        const IRONL = LIGHT(pal.main), IROND = DARK(pal.main, 0.55);
        bd.fill(pal.main, 4);
        for (const f of ["front", "left", "right", "back"]) {
          const [w, h] = bd.size[f];
          for (let y = 4; y < h; y += 3) for (let x = (Math.floor(y / 3) % 2) * 2; x < w; x += 4) { bd.rect(f, x, y, x + 2, y, IRONL); bd.px(f, x + 1, y + 1, IROND); }
        }
        bd.band(Math.round(H * 2) - 4, GOLD, GOLDL, GOLDD);
        const [fw] = bd.size.front, cx = fw / 2;
        bd.rect("front", 0, 0, fw - 1, 2, pal.sub);
        for (let y = 4; y < 13; y++) for (let x = 2; x < fw - 2; x++) if ((x - cx + 0.5) ** 2 + (y - 8.5) ** 2 <= 13) bd.px("front", x, y, (x + y) % 5 ? hx("#c8ccd4") : hx("#f2f4f8"));
        bd.rect("front", cx - 2, 7, cx + 1, 10, hx("#a8acb4")); bd.rect("front", cx - 1, 8, cx, 9, GOLD);
      } else {
        bd.fill(topC, 5);
        const [fw, fh] = bd.size.front, cx = fw / 2;
        for (let y = 0; y < fh * 0.6; y++) { bd.rect("front", cx - 1 - Math.max(0, 5 - y), y, cx - 1, y, WHITE); bd.rect("front", Math.max(0, cx + 2 - y * 0.6), y, cx + 2 - y * 0.6 + 1, y, WHITE); }
        for (const f of ["front", "left", "right", "back"]) {
          const [w, h] = bd.size[f];
          bd.rect(f, 0, h - 8, w - 1, h - 4, pal.sub); bd.rect(f, 0, h - 8, w - 1, h - 8, LIGHT(pal.sub)); bd.rect(f, 0, h - 6, w - 1, h - 6, GOLD);
        }
      }
      tbox("waist", -bx, hip, -bz, bx, by, bz, skinMats(bd));
      if (G.bust) { // 胸：側面看是尖端朝前的三角形（後面貼著身體，上斜面長、下斜面短）；兩個斜面貼上衣正面的圖，花紋接得起來
        const hw = G.bust[0], yT = by - 1.0, yB = yT - (yT - (G.bust[1] - 0.4)) * 1.3, // 12-14 使用者：往下拉長 1.3 倍
          yR = yT - (yT - yB) * 0.65, p = 1.3 * 1.8 * 1.3; // 12-14 使用者：尖端往前凸 1.8 倍，再 1.3 倍
        const V = (x, y, z) => ({ p: [x * C, (y - hip) * C, z * C], uv: [(x + bx) / W, (y - hip) / H] });
        const tl = V(-hw, yT, bz), tr = V(hw, yT, bz), bl = V(-hw, yB, bz), br = V(hw, yB, bz), rl = V(-hw, yR, bz + p), rr = V(hw, yR, bz + p);
        const tris = [[tl, rl, rr], [tl, rr, tr], [rl, bl, br], [rl, br, rr], [tl, bl, rl], [tr, rr, br]], pos = [], uv = [];
        for (const t of tris) for (const v of t) { pos.push(...v.p); uv.push(...v.uv); }
        const g = new T.BufferGeometry(); g.setAttribute("position", new T.Float32BufferAttribute(pos, 3)); g.setAttribute("uv", new T.Float32BufferAttribute(uv, 2)); g.computeVertexNormals();
        const mm = new T.MeshLambertMaterial({ map: texOf(bd.cv.front), side: T.DoubleSide }); mats.push(mm);
        const m = new T.Mesh(g, mm); m.castShadow = true; J.waist.add(m);
      }
      if (!robeTop) { // 胸甲上的金腰帶
        tbox("waist", -bx - 0.1, hip, -bz - 0.1, bx + 0.1, hip + 1.2, bz + 0.1, flatM(GOLD));
      }
      // 背後：披風（會慢半拍晃）／披帛
      if (back === "cape") {
        capeJ = new T.Group(); capeJ.position.set(0, (by - 0.6 - hip) * C, (-bz - 0.2) * C); J.waist.add(capeJ);
        const sk = new Skin(W + 0.4, by - 0.6 - (hip - 4), 0.8).fill(pal.sub, 6);
        for (const f of ["back", "front"]) { const [w, h] = sk.size[f]; for (let x = 1; x < w; x += 4) sk.rect(f, x, 0, x, h - 1, DARK(pal.sub)); sk.rect(f, 0, h - 2, w - 1, h - 1, GOLD); }
        const ch = by - 0.6 - (hip - 4), cm = new T.Mesh(new T.BoxGeometry((W + 0.4) * C, ch * C, 0.8 * C), skinMats(sk));
        cm.position.set(0, (-ch / 2) * C, -0.4 * C); cm.castShadow = true; capeJ.add(cm);
      } else if (back === "shawl") {
        tbox("waist", -bx - 0.4, by - 2, -bz - 0.5, bx + 0.4, by, -bz, flatM(pal.sub));
      }
      // 手：上臂＋前臂一整條，手肘那圈各吃一半
      const armC = !robeTop ? pal.sub : topC, cuffC = GOLD;
      for (const [s, sg] of [["r", -1], ["l", 1]]) {
        const cx = sg * (G.arm[0] + G.arm[1]) / 2, hw = (G.arm[1] - G.arm[0]) / 2, hd = G.arm[2];
        const yt = G.shoulderY, ye = G.elbowY, yw = G.wristY;
        if (sleeve === "wide") {
          limb([ring(yt, cx, hw, 0, hd, 1), ring(ye + (yt - ye) * 0.3, cx, hw, 0, hd, 1), ring(ye, cx, hw * 1.05, 0, hd * 1.05, 0.5),
                ring(ye - (ye - yw) * 0.3, cx, hw * 1.15, 0, hd * 1.15, 0), ring(yw + 0.2, cx, hw * 1.75, 0.1, hd * 1.9, 0), ring(yw - 0.9, cx, hw * 1.85, 0.1, hd * 2.0, 0)],
               [armC, armC, armC, armC, cuffC], J["shoulder_" + s], J["elbow_" + s]);
        } else {
          const fore = !robeTop ? pal.main : armC;
          limb([ring(yt, cx, hw, 0, hd, 1), ring(ye + (yt - ye) * 0.3, cx, hw, 0, hd, 1), ring(ye, cx, hw, 0, hd, 0.5),
                ring(ye - (ye - yw) * 0.3, cx, hw, 0, hd, 0), ring(yw + 1.4, cx, hw * 1.08, 0, hd * 1.08, 0), ring(yw, cx, hw * 1.08, 0, hd * 1.08, 0)],
               [armC, armC, fore, fore, cuffC], J["shoulder_" + s], J["elbow_" + s]);
        }
        tbox("elbow_" + s, cx - hw * 0.82, yw - 2.0, -hd * 0.82, cx + hw * 0.82, yw + 0.4, hd * 0.82, flatM(pal.skin));
        if ((L.shoulder || (top === "scale" ? "triple" : "none")) === "triple") {
          for (let k = 0; k < 3; k++) {
            const e = 0.9 - k * 0.15, ytop = yt + 0.9 - k * 1.2;
            tbox("shoulder_" + s, cx - hw - e + sg * 0.3, ytop - 1.4, -hd - e, cx + hw + e + sg * 0.3, ytop, hd + e, flatM(k % 2 ? LIGHT(pal.main) : pal.main));
            tbox("shoulder_" + s, cx - hw - e - 0.05 + sg * 0.3, ytop - 1.45, -hd - e - 0.05, cx + hw + e + 0.05 + sg * 0.3, ytop - 1.15, hd + e + 0.05, flatM(GOLD));
          }
        }
      }
      // 腳：大腿＋小腿一整條。褲子＝直筒＋靴；長袍／褲裙＝往下張開，兩腳併起來像長裙
      const ya = G.foot[4];
      for (const [s, sg] of [["r", -1], ["l", 1]]) {
        const A = J["hip_" + s], B = J["knee_" + s], yk = G.knee;
        if (lower === "pants") {
          const cx = sg * (G.thigh[0] + G.thigh[1]) / 2, hw = (G.thigh[1] - G.thigh[0]) / 2, hd = G.thigh[2];
          const PANT = hx("#3a2a22"), BOOT = hx("#2a1e18");
          limb([ring(hip + 0.6, cx, hw, 0, hd, 1), ring(yk + (hip - yk) * 0.3, cx, hw, 0, hd, 1), ring(yk, cx, hw, 0, hd, 0.5),
                ring(yk - (yk - ya) * 0.25, cx, hw * 0.95, 0, hd * 0.95, 0), ring(ya + 2.6, cx, hw * 1.02, 0, hd * 1.02, 0), ring(ya, cx, hw * 1.05, 0, hd * 1.05, 0)],
               [PANT, PANT, PANT, pal.main, BOOT], A, B);
        } else {
          const out0 = G.thigh[1] + 0.2, d0 = G.thigh[2] + 0.6, skirt = female ? pal.main : DARK(pal.main, 0.85);
          const r2 = (y, out, dz, a) => ({ y, x0: sg > 0 ? 0 : -out, x1: sg > 0 ? out : 0, z0: -dz, z1: dz, a });
          limb([r2(hip + 1.4, out0, d0, 1), r2(yk + (hip - yk) * 0.35, out0 + 0.5, d0 + 0.4, 1), r2(yk, out0 + 0.8, d0 + 0.6, 0.5),
                r2(yk - (yk - ya) * 0.4, out0 + 1.3, d0 + 0.9, 0), r2(ya + 0.9, out0 + 1.8, d0 + 1.2, 0), r2(ya - 0.3, out0 + 1.9, d0 + 1.3, 0)],
               [skirt, skirt, skirt, skirt, GOLD], A, B);
        }
        const [fx0, fx1, fz0, fz1, fh] = G.foot;
        tbox("knee_" + s, sg > 0 ? fx0 + 0.1 : -fx1 + 0.1, 0, fz0, sg > 0 ? fx1 - 0.1 : -fx0 - 0.1, fh + 0.4, fz1 + 0.3, flatM(lower === "pants" ? INK : female ? WHITE : hx("#2a1e18")));
      }
    }

    // ---------- 頭與臉 ----------
    const FACE = {};
    const faceCv = (mood) => {
      if (FACE[mood]) return FACE[mood];
      const sk = new Skin(8, 8, 8);
      const F = "front";
      sk.fill(pal.skin, 3, [F]);
      const hair = pal.hair;
      const eyes = (L.face && L.face.eyes) || (female ? "big" : "round");
      const dead = mood === "dead", hurt = mood === "hurt", angry = mood === "angry";
      if (eyes === "leopard" && !dead && !hurt) {
        for (const ex of [2, 10]) { sk.rect(F, ex, 6, ex + 3, 9, WHITE); sk.rect(F, ex + 1, 7, ex + 2, 8, INK); }
      } else if (dead) {
        for (const ex of [3, 10]) { sk.px(F, ex, 7, INK); sk.px(F, ex + 2, 7, INK); sk.px(F, ex + 1, 8, INK); sk.px(F, ex, 9, INK); sk.px(F, ex + 2, 9, INK); }
      } else if (hurt) {
        for (const ex of [3, 10]) { sk.rect(F, ex, 8, ex + 2, 8, INK); sk.px(F, ex + (ex < 8 ? 0 : 2), 7, INK); sk.px(F, ex + (ex < 8 ? 0 : 2), 9, INK); }
      } else if (eyes === "big") {
        for (const ex of [3, 10]) {
          sk.rect(F, ex, 7, ex + 2, 10, INK); sk.rect(F, ex, 10, ex + 2, 10, hx("#3a5a8a")); sk.px(F, ex, 7, WHITE); sk.px(F, ex, 8, WHITE);
          sk.px(F, ex < 8 ? ex - 1 : ex + 3, 7, INK);
        }
      } else {
        for (const ex of [3, 10]) { sk.rect(F, ex, 7, ex + 2, 9, INK); sk.px(F, ex, 7, WHITE); }
      }
      // 眉
      const thick = L.face && L.face.brows === "thick";
      if (thick || angry) { sk.rect(F, 1, 3, 6, 4, INK); sk.rect(F, 9, 3, 14, 4, INK); sk.rect(F, 5, 5, 6, 5, INK); sk.rect(F, 9, 5, 10, 5, INK); }
      else if (hurt) { sk.rect(F, 3, 5, 5, 5, INK); sk.rect(F, 10, 5, 12, 5, INK); sk.px(F, 6, 4, INK); sk.px(F, 9, 4, INK); }
      if (L.blush || female) for (const ex of [3, 10]) sk.rect(F, ex < 8 ? ex - 1 : ex + 2, 12, ex < 8 ? ex : ex + 3, 12, hx("#f4a2a8"));
      if (female) sk.rect(F, 7, 4, 8, 4, pal.sub);
      // 嘴
      const beard = L.beard || "none";
      if (beard === "bushy") {
        sk.rect(F, 1, 11, 14, 15, INK, 3); sk.rect(F, 0, 9, 0, 15, INK); sk.rect(F, 15, 9, 15, 15, INK);
        sk.rect(F, 5, 12, 10, 13, hx("#6a1a1a")); if (!hurt && !dead) sk.rect(F, 6, 12, 9, 12, WHITE);
        sk.rect(F, 6, 10, 9, 11, mix(pal.skin, 0.82));
      } else if (hurt || dead) sk.rect(F, 7, 13, 8, 14, hx("#7a2a24"));
      else if (angry) { sk.rect(F, 6, 13, 9, 13, WHITE); sk.rect(F, 6, 14, 9, 14, INK); }
      else sk.rect(F, 7, 13, 8, 13, female ? hx("#e0506a") : hx("#8a4a3a"));
      // 疤、眼罩
      if (L.patch) { sk.rect(F, 9, 6, 13, 10, INK); sk.rect(F, 0, 5, 15, 5, INK); }
      else if (L.scar) { for (let k = 0; k < 5; k++) sk.px(F, 2 + k, 5 + k, hx("#9a3a30")); }
      // 瀏海、鬢角
      const helm = (L.block_hat || L.hat || "") === "helmet";
      sk.rect(F, 0, 0, 15, helm ? 1 : 2, hair, 3);
      if (!helm) for (let x = 0; x < 16; x++) if (x !== 7 && x !== 8) sk.rect(F, x, 3, x, 3 + (x % 3 === 0 ? 1 : 0), hair);
      if (female) { sk.rect(F, 0, 0, 0, 13, hair); sk.rect(F, 15, 0, 15, 13, hair); }
      FACE[mood] = texOf(sk.cv[F]);
      return FACE[mood];
    };
    const hd = new Skin(8, 8, 8).fill(pal.skin, 3, ["left", "right", "bottom"]).fill(pal.hair, 3, ["back", "top"]);
    for (const f of ["back", "top"]) { const [W, H] = hd.size[f]; for (let x = 1; x < W; x += 3) hd.rect(f, x, 0, x, H - 1, LIGHT(pal.hair)); }
    for (const f of ["left", "right"]) {
      const [W, H] = hd.size[f];
      hd.rect(f, 0, 0, W - 1, 4, pal.hair, 3);
      if (f === "left") hd.rect(f, 0, 0, female ? 9 : 5, H - 1, pal.hair, 3); else hd.rect(f, W - (female ? 10 : 6), 0, W - 1, H - 1, pal.hair, 3);
      if (L.beard === "bushy" || L.beard === "long") { if (f === "left") hd.rect(f, W - 6, 8, W - 1, H - 1, INK, 3); else hd.rect(f, 0, 8, 5, H - 1, INK, 3); }
    }
    const head = mbox("neck", -4, -4, 24, 8, 8, 8, hd);
    const faceMat = new T.MeshLambertMaterial({ map: faceCv("normal") });
    head.material[4] = faceMat;
    mats.push(faceMat);
    // 後髮
    const hairStyle = L.hair || (female ? "long" : "short");
    if (hairStyle === "long") {
      const sk = new Skin(8, 13, 2).fill(pal.hair, 4);
      for (const f of ["back", "left", "right", "bottom"]) { const [W, H] = sk.size[f]; for (let x = 1; x < W; x += 3) sk.rect(f, x, 0, x, H - 1, LIGHT(pal.hair)); }
      sk.rect("back", 5, 4, 10, 6, pal.main); sk.rect("back", 7, 7, 8, 10, pal.main);
      const hm = mbox("neck", -4, 2.6, 18.5, 8, 2, 13, sk);
      if (ANIME) { // 後髮掛在後腦，會慢半拍晃
        const hj = new T.Group(); hj.position.set(0, 7.5 * C, -3.6 * C); J.neck.add(hj); hj.add(hm); hm.position.sub(hj.position); J.neck.userData.hair = hj;
      }
    }
    // 鬍子
    if (L.beard === "bushy") {
      const bc = (L.beardColor || "#141012");
      const cells = [];
      for (let x = -4; x < 4; x++) cells.push([x + 0.5, -4.5, 24.5], [x + 0.5, -4.5, 23.5]);
      for (const x of [-4, -3, -2, 1, 2, 3]) cells.push([x + 0.5, -4.5, 25.5]);
      for (let x = -3; x < 3; x++) cells.push([x + 0.5, -4.2 + (Math.abs(x) % 2) * 0.3, 22.5]);
      for (const x of [-2, 0, 1]) cells.push([x + 0.5, -4.0, 21.5]);
      cells.push([-0.5, -3.8, 20.5]);
      for (const s of [-1, 1]) for (let y = -4; y < -1; y++) for (let z = 0; z < 3; z++) cells.push([s * 4.5, y + 0.5, 24.5 + z]);
      vox("neck", cells, bc);
      vox("neck", [-3, -2, -1, 1, 2, 3].map((x) => [x * 0.6, -4.4, 26.6 - Math.abs(x) * 0.12]), bc, 0.6);
    }
    if (L.beard === "long") {
      const bc = L.beardColor || "#141012";
      const cells = [];
      for (let z = 0; z < 9; z++) { const w = z < 2 ? 3 : z < 6 ? 2 : 1; for (let x = -w; x < w; x++) cells.push([x + 0.5, -4.5 - (z > 2 ? 0.3 : 0), 24.5 - z]); }
      for (const x of [-3, -2, 1, 2]) cells.push([x + 0.5, -4.4, 25.6]);
      vox("neck", cells, bc);
    }
    if (L.beard === "short") { // 短鬍：下巴一圈＋八字鬍
      const bc = L.beardColor || P.hair;
      const cells = [];
      for (let x = -4; x < 4; x++) cells.push([x + 0.5, -4.4, 24.4]);
      for (const s of [-1, 1]) for (let z = 0; z < 2; z++) cells.push([s * 3.5, -4.4, 25.4 + z]);
      vox("neck", cells, bc, 0.9);
      vox("neck", [-2, -1, 1, 2].map((x) => [x * 0.7, -4.4, 25.9 - Math.abs(x) * 0.15]), bc, 0.6);
    }
    if (L.beard === "goatee") { // 山羊鬍：八字鬍＋下巴一撮
      const bc = L.beardColor || P.hair;
      vox("neck", [-3, -2, -1, 1, 2, 3].map((x) => [x * 0.6, -4.4, 26.0 - Math.abs(x) * 0.18]), bc, 0.6);
      vox("neck", [[-0.5, -4.4, 24.4], [0.5, -4.4, 24.4], [0, -4.5, 23.4], [0, -4.4, 22.5]], bc, 0.9);
    }
    // 帽子／髮髻
    const hat = L.block_hat || L.hat;
    if (hat === "helmet") {
      const sk = new Skin(9, 3.4, 9).fill(pal.main, 4).fill(LIGHT(pal.main), 3, ["top"]);
      for (const f of ["front", "left", "right", "back"]) {
        const [W, H] = sk.size[f]; sk.rect(f, 0, H - 2, W - 1, H - 1, GOLD); sk.rect(f, 0, H - 2, W - 1, H - 2, GOLDL);
        for (let x = 1; x < W; x += 3) sk.rect(f, x, 0, x, H - 3, LIGHT(pal.main));
      }
      sk.rect("front", 7, 0, 10, 4, GOLD); sk.rect("front", 8, 1, 9, 2, RED);
      mbox("neck", -4.5, -4.5, 30.2, 9, 9, 3.4, sk);
      const tc = []; for (const x of [-1, 0, 1]) for (const y of [-1, 0, 1]) tc.push([x, y, 34.1]); tc.push([0, 0, 35.1]);
      vox("neck", tc, P.main);
      const pl = [];
      for (let k = 0; k < 4; k++) for (const dx of [-1, 0, 1]) for (const dy of [-1, 0, 1]) if (!(k === 3 && (dx || dy))) pl.push([dx * 0.6, dy * 0.6, 36 + k * 0.6 - (Math.abs(dx) + Math.abs(dy)) * 0.3]);
      vox("neck", pl, "#d4243a", 0.6);
      const wg = []; for (const s of [-1, 1]) for (let y = 0; y < 4; y++) wg.push([s * 5.0, -1.0 + y * 0.7, 32 + y * 0.6]);
      vox("neck", wg, "#e8b43c", 0.7);
    } else if (hat === "crown") { // 金冠：髮髻＋金冠＋橫簪
      mbox("neck", -1.6, -1.6, 32, 3.2, 3.2, 2.4, new Skin(3.2, 2.4, 3.2).fill(pal.hair, 3));
      const ck = new Skin(4.2, 1.8, 4.2).fill(GOLD, 3).fill(GOLDL, 2, ["top"]);
      for (const f of ["front", "left", "right", "back"]) { const [W] = ck.size[f]; for (let x = 1; x < W; x += 3) ck.px(f, x, 1, GOLDD); }
      mbox("neck", -2.1, -2.1, 31.8, 4.2, 4.2, 1.8, ck);
      vox("neck", [-3, -2, -1, 0, 1, 2, 3].map((x) => [x * 0.75, -0.2, 33.5]), "#e8b43c", 0.5);
      vox("neck", [[0, -2.4, 32.8]], "#d4243a", 0.7);
    } else if (hat === "daoguan") { // 綸巾／道冠：布帽蓋住頭頂，後面兩條帶子
      const cc = L.hatColor || "#f1e8d2";
      const sk = new Skin(8.8, 3.2, 8.8).fill(cc, 4);
      for (const f of ["front", "left", "right", "back"]) { const [W, H] = sk.size[f]; sk.rect(f, 0, H - 1, W - 1, H - 1, DARK(hx(cc), 0.75)); for (let x = 2; x < W; x += 4) sk.rect(f, x, 0, x, H - 2, DARK(hx(cc), 0.88)); }
      mbox("neck", -4.4, -3.6, 30.6, 8.8, 8.2, 3.2, sk);
      mbox("neck", -2.6, -1.4, 33.8, 5.2, 4.8, 1.6, new Skin(5.2, 1.6, 4.8).fill(cc, 4));
      vox("neck", [-1, 1].flatMap((s) => [0, 1, 2, 3, 4].map((k) => [s * 1.6, 4.8 + k * 0.15, 31.5 - k * 0.8])), "#3a3a3a", 0.6);
    } else if (hat === "turban") { // 頭巾：包一圈＋腦後打結垂兩條
      const tc = L.hatColor || P.sub;
      const sk = new Skin(8.8, 2.6, 8.8).fill(tc, 5);
      for (const f of ["front", "left", "right", "back"]) { const [W, H] = sk.size[f]; for (let x = 0; x < W; x += 3) sk.px(f, x, 2, DARK(hx(tc), 0.7)); }
      mbox("neck", -4.4, -4.4, 29.8, 8.8, 8.8, 2.6, sk);
      mbox("neck", -3.6, -3.6, 32.2, 7.2, 7.2, 1.2, new Skin(7.2, 1.2, 7.2).fill(tc, 5));
      vox("neck", [[0, 4.9, 31], [-0.8, 5.0, 30], [0.8, 5.0, 30], [-1.0, 5.1, 29], [1.0, 5.1, 29], [-1.2, 5.1, 28], [1.2, 5.1, 28]], tc, 0.9);
    } else if (hat === "bun" && !female) { // 男髮髻（周瑜、陸遜）
      mbox("neck", -1.5, -1.2, 32, 3, 3, 2.6, new Skin(3, 2.6, 3).fill(pal.hair, 3));
      vox("neck", [-2, -1, 0, 1, 2].map((x) => [x * 0.7, 0.3, 33.4]), "#e8b43c", 0.5);
      vox("neck", [[0, -1.6, 33]], P.main, 0.7);
    } else if (hat === "bun") { // 女髮髻：腦後高髻＋金簪＋花
      mbox("neck", -2.2, 0.8, 31.6, 4.4, 4.2, 4.2, new Skin(4.4, 4.2, 4.2).fill(pal.hair, 4).stripes(LIGHT(pal.hair), 3));
      vox("neck", [0, 1, 2, 3, 4, 5].map((k) => [-3.2 + k * 0.6, 2.6, 34.4 + k * 0.25]), "#e8b43c", 0.45);
      vox("neck", [[0, 0.7], [0.7, 0], [0, -0.7], [-0.7, 0]].map(([dx, dz]) => [2.6 + dx, -1.0, 33.2 + dz]), P.sub, 0.7);
      vox("neck", [[2.6, -1.3, 33.2]], "#e8b43c", 0.6);
    } else if (hat === "twinbun") { // 雙髻（兩側）＋緞帶
      for (const s of [-1, 1]) {
        mbox("neck", s * 3.4 - 1.7, -1.2, 31.4, 3.4, 3.4, 3.4, new Skin(3.4, 3.4, 3.4).fill(pal.hair, 4));
        vox("neck", [0, 1, 2, 3].map((k) => [s * 4.9, 0.2 + k * 0.2, 31.2 - k * 0.8]), P.sub, 0.6);
      }
      vox("neck", [[0, 0.7], [0.7, 0], [0, -0.7], [-0.7, 0]].map(([dx, dz]) => [0 + dx, -4.3, 32.0 + dz]), P.sub, 0.55);
    } else if (hat === "pony") { // 高馬尾＋髮帶
      mbox("neck", -1.4, 2.6, 31.2, 2.8, 2.2, 2.4, new Skin(2.8, 2.4, 2.2).fill(pal.hair, 3));
      vox("neck", [0, 1, 2, 3, 4, 5, 6, 7, 8].map((k) => [0, 4.6 + Math.min(k, 3) * 0.3, 31.0 - k * 1.0]), P.hair, 1.4);
      mbox("neck", -4.3, -4.3, 30.4, 8.6, 8.6, 1.0, new Skin(8.6, 1, 8.6).fill(P.main, 3));
      vox("neck", [0, 1, 2].map((k) => [0.8, 4.4 + k * 0.4, 30.4 - k * 0.7]), P.main, 0.6);
    } else if (hat === "twinloop") {
      for (const s of [-1, 1]) {
        const ring = [];
        for (let a = 0; a < 16; a++) { const t = (a / 16) * Math.PI * 2; ring.push([s * 2.6 + Math.cos(t) * 1.44, 0.3, 33.6 + Math.sin(t) * 1.6]); }
        vox("neck", ring, P.hair, 0.9);
        vox("neck", [-1, 0, 1].map((dx) => [s * 2.6 + dx * 0.5, 0.3, 31.8]), P.main, 0.6);
      }
      vox("neck", [0, 1, 2, 3, 4].map((k) => [-3.8 - k * 0.5, -1.0, 32.2 + k * 0.4]), "#e8b43c", 0.45);
      vox("neck", [0, 1, 2, 3].map((k) => [-5.6, -1.0, 31.6 - k * 0.6]), "#fff8ee", 0.45);
      vox("neck", [[0, 0.7], [0.7, 0], [0, -0.7], [-0.7, 0]].map(([dx, dz]) => [3.9 + dx, -2.6, 32.4 + dz]), "#f6a8c2", 0.7);
      vox("neck", [[3.9, -2.9, 32.4]], "#e8b43c", 0.6);
    }

    if (L.feathers) { // 雉雞翎：頭盔後兩根長翎往後彎
      const fc = [];
      for (const s of [-1, 1]) for (let k = 0; k < 16; k++) { const t = k / 15; fc.push([s * (1.6 + t * 2.2), 1 + t * 8 + t * t * 3, 34 + Math.sin(t * 2.6) * 7]); }
      vox("neck", fc, "#c8a040", 0.7);
      vox("neck", fc.filter((_, i) => i % 3 === 0).map(([x, y, z]) => [x, y, z + 0.4]), "#6a3a1a", 0.5);
    }
    // ---------- 拿武器的手與姿勢 ----------
    // 武器手朝鏡頭：藍方用右手、紅方用左手（跟舊方塊人一樣）
    const ws = side === "blue" ? "r" : "l";
    const os = ws === "r" ? "l" : "r";
    const held = new T.Group(); // 武器掛點（hand）
    if (ANIME) held.position.set(0, -(G.elbowY - G.wristY + 1.0) * C, 0.2 * C); else held.position.set(0, -4.5 * C, 0.4 * C);
    J["elbow_" + ws].add(held);
    // 另一隻手的掛點（雌雄雙股劍：兩手各一把）
    const held2 = new T.Group();
    held2.position.copy(held.position);
    J["elbow_" + os].add(held2);
    const REST = {};
    const rest = (n, x = 0, y = 0, z = 0) => { REST[n] = [x, y, z]; J[n].rotation.set(x, y, z); };
    rest("shoulder_" + ws, -0.35); rest("elbow_" + ws, -1.05);
    rest("shoulder_" + os, -0.2, 0, os === "r" ? -0.08 : 0.08); rest("elbow_" + os, -0.75);
    for (const n of ["root", "waist", "neck", "hip_r", "hip_l", "knee_r", "knee_l"]) rest(n);
    let dual = false;
    function setDual(on) {
      dual = !!on;
      if (dual) { rest("shoulder_" + os, -0.35); rest("elbow_" + os, -1.05); }
      else { rest("shoulder_" + os, -0.2, 0, os === "r" ? -0.08 : 0.08); rest("elbow_" + os, -0.75); }
    }
    let sit = false;
    function setSit(on) {
      sit = on;
      body.position.y = on ? (ANIME ? -0.46 - (G.hip - 12) * C : -0.46) : 0;
      const sp = 0.5;
      const spr = ANIME ? 0.35 : sp;
      rest("hip_r", on ? -1.35 : 0, 0, on ? -spr : 0); rest("hip_l", on ? -1.35 : 0, 0, on ? spr : 0);
      rest("knee_r", on ? 1.45 : 0); rest("knee_l", on ? 1.45 : 0);
    }
    // 每格畫面的動作（12-13 測試頁定案：生動待機＋誇張出招）
    // S＝{ phase, act:"spear"|"blade"|"fan"|"bow"|"fist"|"cast"|null, a:蓄力 0~1, k:出手 0~1, hurt, dodge, win }
    // 回傳 { lunge, hop, rear, lean }：往前衝、跳、馬抬前腳、身體左右晃，由戰場程式套用
    const q = new T.Quaternion(), qz = new T.Quaternion(), Z = new T.Vector3(0, 0, 1);
    const chain = ["root", "waist", "shoulder_" + ws, "elbow_" + ws];
    const chain2 = ["root", "waist", "shoulder_" + os, "elbow_" + os];
    const w = ws, o = os, sg = ws === "r" ? -1 : 1;
    const D = {};
    const add = (j, x = 0, y = 0, z = 0) => { const d = D[j] || (D[j] = [0, 0, 0]); d[0] += x; d[1] += y; d[2] += z; };
    function animate(S, now) {
      for (const k in D) delete D[k];
      const out = { lunge: 0, hop: 0, rear: 0, lean: 0 };
      let wrist = 0;
      // 待機：換重心、扭腰、歪頭；另一隻手叉腰
      const p = now * 1.6 + (S.phase || 0), br = Math.sin(p);
      add("waist", 0.04 + 0.03 * br, 0.12 * Math.sin(p * 0.5), 0.05 * Math.sin(p * 0.5 + 1));
      add("neck", -0.06 + 0.04 * Math.sin(p * 0.7), 0.25 * Math.sin(p * 0.35), 0.1 * Math.sin(p * 0.6));
      if (dual) add("shoulder_" + o, 0.05 * Math.sin(p + 1.3), 0, -sg * 0.15); // 雙劍：兩手都拿著劍
      else { add("shoulder_" + o, 0.1, 0, sg * -0.45); add("elbow_" + o, -0.9); } // 另一隻手叉腰
      add("shoulder_" + w, 0.05 * br, 0, sg * 0.15);
      if (!sit) { add("hip_" + o, -0.12, 0, sg * 0.1); add("knee_" + o, 0.25); add("hip_" + w, 0.08, 0, -sg * 0.12); out.lean = 0.04 * br; }
      const a = S.a || 0, k = S.k || 0;
      if (S.act === "spear") { // 後仰蓄力 → 平刺
        add("waist", -0.35 * a + 0.4 * k, 0.5 * a - 0.45 * k); add("neck", 0.2 * a - 0.25 * k, -0.3 * a + 0.3 * k);
        add("shoulder_" + w, 0.9 * a - 1.1 * k); add("elbow_" + w, -0.6 * a + 1.0 * k);
        add("shoulder_" + o, -0.9 * k, 0, sg * 0.6 * k); add("elbow_" + o, 0.7 * k);
        wrist = -1.57 * k - 0.4 * a; out.lunge = 0.3 * k - 0.15 * a; out.rear = 0.25 * a - 0.12 * k;
      } else if (S.act === "blade") { // 高舉過頭 → 劈下
        add("shoulder_" + w, -2.6 * a - 0.3 * k, 0, sg * 0.3 * a); add("elbow_" + w, 0.9 * a);
        add("shoulder_" + o, -2.0 * a - 0.2 * k, 0, -sg * 0.2 * a); add("elbow_" + o, 0.6 * a);
        add("waist", -0.3 * a + 0.55 * k, 0.3 * a - 0.2 * k); add("neck", 0.25 * a - 0.2 * k);
        if (!sit) { add("hip_" + o, -0.9 * a + 0.2 * k); add("knee_" + o, 1.2 * a); add("hip_" + w, 0.4 * k); add("knee_" + w, 0.3 * k); }
        wrist = 0.9 * a - 2.0 * k; out.hop = sit ? 0 : 0.3 * a * (1 - k); out.rear = sit ? 0.3 * a : 0;
      } else if (S.act === "fan") { // 轉身畫大圈 → 往前一揮
        add("waist", 0.1 * k, -0.7 * a + 0.5 * k, 0.15 * a); add("neck", -0.15 * a, 0.4 * a - 0.2 * k, -0.2 * a);
        add("shoulder_" + w, -2.2 * a - 1.2 * k, 0, sg * (0.6 * a - 0.2 * k)); add("elbow_" + w, 0.5 * a + 0.7 * k);
        add("shoulder_" + o, -0.4 * a, 0, -sg * 0.6 * a);
        wrist = 0.6 * a - 0.9 * k; out.rear = 0.1 * a;
      } else if (S.act === "bow") { // 舉弓拉滿 → 放箭後座
        add("shoulder_" + w, -1.25 * a, 0, 0); add("elbow_" + w, 0.9 * a);
        add("shoulder_" + o, -1.35 * a, 0, -sg * 0.35 * a); add("elbow_" + o, -1.0 * a + 0.6 * k);
        add("waist", -0.1 * k, -0.35 * a); add("neck", 0, 0.3 * a);
        out.lunge = -0.12 * k;
      } else if (S.act === "fist") { // 扭腰出拳
        add("shoulder_" + w, 0.5 * a - 1.4 * k); add("elbow_" + w, -0.4 * a + 0.95 * k);
        add("waist", -0.1 * a, 0.4 * a - 0.5 * k); add("shoulder_" + o, -0.5 * a);
        out.lunge = 0.2 * k;
      } else if (S.act === "cast") { // 出牌：舉手一揮
        add("shoulder_" + w, -1.8 * k, 0, sg * 0.3 * k); add("elbow_" + w, 0.7 * k);
        add("neck", 0.15 * k); wrist = -0.4 * k;
      }
      const hu = S.hurt || 0;
      if (hu) { // 被打中：往後仰、頭一甩、手張開
        add("waist", -0.55 * hu); add("neck", -0.5 * hu, 0.3 * hu, 0.2 * hu);
        add("shoulder_" + o, 0.6 * hu, 0, -sg * 0.8 * hu); add("shoulder_" + w, 0.4 * hu, 0, sg * 0.5 * hu);
        if (!sit) { add("hip_" + o, -0.5 * hu); add("knee_" + o, 0.6 * hu); }
        out.rear += 0.3 * hu;
      }
      const dg = S.dodge || 0;
      if (dg) { add("waist", -0.3 * dg, 0.5 * dg); add("neck", 0, -0.3 * dg); if (!sit) { add("knee_l", 0.4 * dg); add("knee_r", 0.4 * dg); } }
      const wn = S.win || 0;
      if (wn) { // 勝利：舉起武器跳
        const j = Math.abs(Math.sin(now * 5));
        add("shoulder_" + w, -2.8 * wn, 0, sg * 0.2 * wn); add("elbow_" + w, 0.3 * wn); add("shoulder_" + o, -0.6 * wn, 0, -sg * 0.9 * wn);
        add("neck", 0.25 * wn); add("waist", 0.1 * wn * j);
        wrist *= 1 - wn;
        if (sit) out.rear += 0.25 * j * wn;
        else { out.hop += 0.25 * j * wn; add("knee_l", 0.6 * j * wn); add("knee_r", 0.6 * j * wn); add("hip_l", -0.3 * j * wn); add("hip_r", -0.3 * j * wn); }
      }
      if (ANIME) springs(now, out); else for (const n in J) { const r = REST[n] || [0, 0, 0], d = D[n] || [0, 0, 0]; J[n].rotation.set(r[0] + d[0], r[1] + d[1], r[2] + d[2]); }
      if (dual) wrist -= 0.55 * (1 - Math.max(a, k)) * (1 - wn); // 雙劍待機時劍尖往前斜，不擋臉
      body.rotation.z = out.lean;
      // 武器方向：維持騎手座標的直立，再加手腕轉動（抵銷身體、手臂的轉動）
      q.copy(body.quaternion);
      for (const n of chain) q.multiply(J[n].quaternion);
      q.invert();
      held.quaternion.copy(q).multiply(qz.setFromAxisAngle(Z, wrist));
      if (dual) {
        q.copy(body.quaternion);
        for (const n of chain2) q.multiply(J[n].quaternion);
        q.invert();
        held2.quaternion.copy(q).multiply(qz.setFromAxisAngle(Z, wrist * 0.85));
      }
      return out;
    }
    // 新人偶：每個關節用「有彈性的彈簧」追目標角度 → 自然有先後、衝過頭再彈回（關節越末端越慢一點）
    // 披風、後髮再多跟一層，慢半拍晃。畫面停住（now 不動）時直接到位。
    const SPRING = { root: 7, waist: 6.5, neck: 4.2, shoulder_r: 5.2, shoulder_l: 5.2, elbow_r: 4.4, elbow_l: 4.4, hip_r: 6, hip_l: 6, knee_r: 5.5, knee_l: 5.5 };
    const SV = {};
    let lastNow = null, lastLunge = 0;
    const lagS = { cape: [0, 0], hair: [0, 0] };
    function springs(now, out) {
      const dt = lastNow === null ? 0 : Math.min(0.05, now - lastNow);
      lastNow = now;
      for (const n in J) {
        const r = REST[n] || [0, 0, 0], d = D[n] || [0, 0, 0];
        const st = SV[n] || (SV[n] = { x: [r[0] + d[0], r[1] + d[1], r[2] + d[2]], v: [0, 0, 0] });
        const w = 2 * Math.PI * (SPRING[n] || 5), z = 0.42;
        for (let i = 0; i < 3; i++) {
          const tg = r[i] + d[i];
          if (dt <= 0) { st.x[i] = tg; st.v[i] = 0; continue; }
          const steps = Math.ceil(dt / 0.008), h = dt / steps;
          for (let k = 0; k < steps; k++) { st.v[i] += (w * w * (tg - st.x[i]) - 2 * z * w * st.v[i]) * h; st.x[i] += st.v[i] * h; }
        }
        J[n].rotation.set(st.x[0], st.x[1], st.x[2]);
      }
      // 披風、後髮：身體往前衝或往後仰時往反方向甩，平常微微飄
      const dl = dt > 0 ? (out.lunge - lastLunge) / dt : 0; lastLunge = out.lunge;
      const tilt = J.root.rotation.x + J.waist.rotation.x;
      const lag = (o, s, tg, f) => {
        if (!o) return;
        if (dt <= 0) { s[0] = tg; s[1] = 0; } else { const w = 2 * Math.PI * f; s[1] += (w * w * (tg - s[0]) - 2 * 0.25 * w * s[1]) * dt; s[0] += s[1] * dt; }
        o.rotation.x = Math.max(-0.2, Math.min(1.3, s[0]));
      };
      lag(capeJ, lagS.cape, Math.max(0, -tilt * 0.9) + Math.max(0, dl) * 0.25 + 0.04 + 0.03 * Math.sin(now * 2.3), 2.2);
      lag(J.neck.userData.hair, lagS.hair, -(tilt + J.neck.rotation.x) * 0.8 + Math.max(0, dl) * 0.2 + 0.05, 2.6);
    }
    // 12-13 使用者定：身體斜向鏡頭（藍方往左轉、紅方往右轉，臉看得到）；舊大頭方塊人頭放大 1.3，新人偶頭本來就大，只放大 1.1
    J.neck.scale.setScalar(ANIME ? 1.1 : 1.3);
    body.rotation.y = Math.PI / 2 + (side === "blue" ? -0.6 : 0.6);
    if (skinned.length) { // 綁骨頭：所有關節歸零、身體不轉的狀態下綁
      const ry = body.rotation.y, saved = {};
      body.rotation.y = 0;
      for (const n in J) { saved[n] = J[n].rotation.clone(); J[n].rotation.set(0, 0, 0); }
      body.updateMatrixWorld(true);
      for (const [mesh, A, B] of skinned) { body.add(mesh); mesh.updateMatrixWorld(true); mesh.bind(new T.Skeleton([A, B])); }
      for (const n in J) J[n].rotation.copy(saved[n]);
      body.rotation.y = ry;
    }
    setSit(false);
    body.traverse((o) => { if (o.isMesh) o.castShadow = true; });
    // 防具（12-16 使用者：背盾改成穿在身上的胸甲＋肩甲，依防具換樣式）
    const makeArmor = (key) => {
      const grp = new T.Group();
      const wa = J.waist.userData.abs;
      const bw = ANIME ? G.body[0] : 4, bdp = ANIME ? G.body[2] : 2, top = ANIME ? G.body[1] : 24, hip = ANIME ? G.hip : 12;
      const st = {
        bagua: { c: 0x2b3048, t: 0xe8b43c }, tengjia: { c: 0x8a5a2b, t: 0x5e3b18 }, renwang: { c: 0x9a3b22, t: 0xe8b43c },
        baiyin: { c: 0xc9ced6, t: 0xe8b43c }, lianhuan: { c: 0x7d838c, t: 0x3e434a }, leishen: { c: 0x343a86, t: 0xffd84a },
      }[key] || { c: 0x6f747c, t: 0xe8b43c };
      // b(格)：中心 x、高 y、前後 z（正＝前面）
      const b = (w, h, d, col, x, y, z) => {
        const m = new T.MeshLambertMaterial({ color: col });
        mats.push(m);
        const mesh = new T.Mesh(new T.BoxGeometry(w * C, h * C, d * C), m);
        mesh.position.set((x - wa[0]) * C, (y - wa[1]) * C, (z - wa[2]) * C);
        mesh.castShadow = true;
        grp.add(mesh);
        return mesh;
      };
      const y0 = hip + 0.6, y1 = female ? Math.min(top - 1, 19.2) : top - 0.6; // 女將胸甲只到胸下，不壓胸部
      const W = bw * 2 + 0.7, D = bdp * 2 + 0.7, H = y1 - y0, yc = (y0 + y1) / 2, fz = bdp + 0.36;
      b(W, H, D, st.c, 0, yc, 0);
      b(W + 0.2, 0.7, D + 0.2, st.t, 0, y0 + 0.35, 0); // 下緣
      if (!female) b(W + 0.2, 0.6, D + 0.2, st.t, 0, y1 - 0.3, 0); // 上緣
      // 肩甲：兩片斜一點的板
      const sx = ANIME ? (G.arm[0] + G.arm[1]) / 2 : 6, sy = ANIME ? G.shoulderY + 0.2 : 22.6;
      for (const sg of [-1, 1]) {
        const p = b(3.4, 1.0, D + 0.4, st.c, sg * (sx - 0.3), sy, 0);
        p.rotation.z = sg * -0.35;
        const q = b(3.5, 0.35, D + 0.5, st.t, sg * (sx - 0.15), sy - 0.55, 0);
        q.rotation.z = sg * -0.35;
      }
      // 正面花樣
      const ey = female ? y0 + H * 0.55 : yc + 1.2, ez = fz + 0.05;
      if (key === "bagua") {
        b(3.2, 3.2, 0.3, st.t, 0, ey, ez);
        b(2.2, 2.2, 0.35, 0x141012, 0, ey, ez + 0.05).rotation.z = Math.PI / 4;
        b(1.0, 1.0, 0.4, 0xfbf6ee, 0, ey, ez + 0.1);
      } else if (key === "tengjia") {
        for (let y = y0 + 1.4; y < y1 - 0.4; y += 1.3) b(W + 0.05, 0.35, D + 0.05, st.t, 0, y, 0);
      } else if (key === "renwang") {
        b(3.0, 3.0, 0.35, st.t, 0, ey, ez);
        b(1.2, 1.2, 0.45, 0xffe08a, 0, ey, ez + 0.1);
      } else if (key === "baiyin") {
        b(3.4, 3.0, 0.3, st.t, 0, ey, ez);
        b(0.6, 0.5, 0.4, 0x141012, -0.7, ey + 0.5, ez + 0.05);
        b(0.6, 0.5, 0.4, 0x141012, 0.7, ey + 0.5, ez + 0.05);
        b(1.6, 0.5, 0.4, 0xd4243a, 0, ey - 0.7, ez + 0.05);
      } else if (key === "lianhuan") {
        for (let y = y0 + 1.2; y < y1 - 0.5; y += 1.1) for (let x = -bw + 0.4; x <= bw - 0.3; x += 1.2) b(0.5, 0.5, 0.2, st.t, x, y, ez - 0.05);
      } else if (key === "leishen") {
        const zz = [[-0.8, 1.6], [0.4, 0.6], [-0.4, -0.4], [0.8, -1.5]];
        zz.forEach(([x, dy], i) => (b(1.6, 0.55, 0.35, st.t, x * 0.6, ey + dy * 0.8, ez).rotation.z = i % 2 ? 0.7 : -0.7));
      } else b(2.4, 2.4, 0.3, st.t, 0, ey, ez);
      J.waist.add(grp);
      return grp;
    };
    return { body, J, held, held2, setDual, faceMat, faceFor: faceCv, mats, setSit, animate, height: 32 * C, ws, os, makeArmor };
  }
  // ---------- 專屬武器模型（12-19：青龍偃月刀、雌雄雙股劍）----------
  // 握把在手上（原點）、往上長
  // 回傳 true＝畫好了（戰場就不用通用刀）；dual＝要兩手各拿一把
  const WCOL = { metal: 0xd8dde2, edge: 0xf4f6f8, wood: 0x3b2414, green: 0x2f8a4e, dgreen: 0x1d5a33, gold: 0xe8b43c, red: 0xc8302c, blue: 0x2f6fc0, black: 0x1a1614 };
  const WMAT = {};
  const wm = (c) => WMAT[c] || (WMAT[c] = new T.MeshLambertMaterial({ color: c }));
  const wcube = (g, w, h, d, c, x, y, z, rz = 0) => {
    const o = new T.Mesh(new T.BoxGeometry(w, h, d), wm(WCOL[c] ?? c));
    o.position.set(x, y, z);
    o.rotation.z = rz;
    o.castShadow = true;
    g.add(o);
    return o;
  };
  function jian(g, tassel, s = 1) { // 一把直劍：劍柄、護手、劍身、劍穗
    wcube(g, 0.055, 0.26, 0.055, "black", 0, 0.02, 0);
    wcube(g, 0.08, 0.06, 0.08, "gold", 0, -0.13, 0);
    wcube(g, 0.09, 0.06, 0.26, "gold", 0, 0.17, 0);
    wcube(g, 0.1, 0.05, 0.1, tassel, 0, 0.17, 0);
    wcube(g, 0.035, 0.92 * s, 0.11, "metal", 0, 0.2 + 0.46 * s + 0.02, 0);
    wcube(g, 0.04, 0.92 * s, 0.03, "edge", 0, 0.2 + 0.46 * s + 0.02, 0); // 劍脊
    for (let k = 0; k < 3; k++) wcube(g, 0.035, 0.05, 0.11 - k * 0.035, "metal", 0, 0.66 + 0.92 * s * 0.5 + k * 0.045, 0);
    for (let k = 0; k < 3; k++) wcube(g, 0.04, 0.12, 0.04, tassel, 0, -0.22 - k * 0.08, (k % 2 ? 1 : -1) * 0.02); // 劍穗往下垂
  }
  function weapon(key, p1, p2) {
    // 模型用「z＝往前」畫，轉 90° 讓刀面朝鏡頭、刀刃朝敵人（騎手座標 +x）
    const turn = (p) => { const g = new T.Group(); g.rotation.y = Math.PI / 2; p.add(g); return g; };
    if (key !== "qinglong" && key !== "cixiong" && key !== "zhuge") return null;
    const h1 = turn(p1), h2 = key === "cixiong" ? turn(p2) : null;
    if (key === "qinglong") {
      h1.scale.setScalar(0.82); // 整把縮一點，刀頭才不會跑出戰場畫面上緣
      // 青龍偃月刀：長桿＋上面一大片彎月刀＋龍頭吞口＋紅纓
      wcube(h1, 0.075, 2.5, 0.075, "dgreen", 0, 0.45, 0);
      for (let y = -0.55; y < 1.6; y += 0.3) wcube(h1, 0.085, 0.04, 0.085, "gold", 0, y, 0); // 桿上金環
      wcube(h1, 0.1, 0.18, 0.1, "gold", 0, -0.85, 0); // 尾鐏
      wcube(h1, 0.06, 0.12, 0.06, "metal", 0, -1.0, 0);
      // 龍頭吞口（刀跟桿接的地方）
      wcube(h1, 0.16, 0.22, 0.2, "green", 0, 1.72, 0.02);
      wcube(h1, 0.17, 0.07, 0.24, "gold", 0, 1.62, 0.02);
      wcube(h1, 0.12, 0.1, 0.12, "green", 0, 1.78, 0.14); // 龍嘴
      wcube(h1, 0.13, 0.04, 0.04, "gold", 0, 1.8, 0.2);
      wcube(h1, 0.13, 0.035, 0.035, 0xff3a2a, 0, 1.79, 0.08); // 龍眼
      // 紅纓
      for (let k = 0; k < 5; k++) wcube(h1, 0.05, 0.18 - k * 0.02, 0.05, "red", 0, 1.52 - k * 0.04, -0.06 - k * 0.035);
      // 刀身：往前（+z）鼓出去的半月寬刀，刀尖往後勾，一片一片疊
      const N = 16;
      for (let i = 0; i < N; i++) {
        const t = i / (N - 1), y = 1.84 + t * 1.0;
        const back = -0.05 - 0.11 * t * t * t; // 刀背往後彎
        let front = 0.1 + 0.32 * Math.sin(Math.PI * t * 0.92) - 0.24 * t * t; // 刀刃往前鼓
        front = Math.min(front, back + 0.05 + (1 - t) * 0.9); // 刀尖收尖
        const w = Math.max(0.045, front - back);
        wcube(h1, 0.04, 0.07, w, "metal", 0, y, back + w / 2);
        wcube(h1, 0.046, 0.07, 0.03, "edge", 0, y, back + w - 0.015); // 刀刃亮邊
      }
      // 刀背的倒鉤
      wcube(h1, 0.04, 0.08, 0.08, "metal", 0, 1.98, -0.1);
      wcube(h1, 0.04, 0.06, 0.06, "metal", 0, 2.05, -0.15);
      // 刀面上的青龍紋（靠刀根一小條）
      [[1.92, 0.04], [1.98, 0.08], [2.04, 0.06], [2.1, 0.1]].forEach(([y, z]) => wcube(h1, 0.05, 0.045, 0.06, "green", 0, y, z));
      return { dual: false };
    }
    if (key === "zhuge") {
      // 諸葛連弩：平拿往前指；木弩身＋上面一個裝箭的箱匣＋往後翹的拉桿＋前面橫的弩臂
      wcube(h1, 0.06, 0.2, 0.07, "wood", 0, 0.02, -0.04); // 握把
      wcube(h1, 0.075, 0.09, 0.78, "wood", 0, 0.14, 0.14); // 弩身
      wcube(h1, 0.085, 0.15, 0.16, "wood", 0, 0.1, -0.3); // 尾托
      wcube(h1, 0.09, 0.03, 0.16, "gold", 0, 0.18, -0.3);
      wcube(h1, 0.11, 0.17, 0.44, 0x7a2a1e, 0, 0.27, 0.2); // 箱匣（紅漆）
      for (const z of [0.04, 0.36]) wcube(h1, 0.12, 0.18, 0.035, "gold", 0, 0.27, z); // 箱匣金箍
      wcube(h1, 0.115, 0.04, 0.44, "gold", 0, 0.36, 0.2); // 箱匣上緣
      for (const y of [0.22, 0.3]) { // 箱匣前面露出的箭頭
        wcube(h1, 0.025, 0.025, 0.1, "wood", 0, y, 0.46);
        wcube(h1, 0.04, 0.04, 0.06, "metal", 0, y, 0.53);
      }
      const lv = wcube(h1, 0.04, 0.04, 0.5, "wood", 0, 0.48, -0.02); // 拉桿：從箱匣往後上翹
      lv.rotation.x = 0.45;
      wcube(h1, 0.06, 0.06, 0.06, "gold", 0, 0.58, -0.23);
      wcube(h1, 0.05, 0.05, 0.06, "gold", 0, 0.37, 0.22); // 拉桿支點
      // 弩臂：前端橫著（往兩側），兩端往後彎；中間一條弦
      wcube(h1, 0.66, 0.06, 0.07, "dgreen", 0, 0.15, 0.5);
      for (const sx of [-1, 1]) {
        wcube(h1, 0.07, 0.06, 0.1, "dgreen", sx * 0.34, 0.15, 0.45);
        wcube(h1, 0.05, 0.07, 0.05, "gold", sx * 0.36, 0.15, 0.39);
      }
      wcube(h1, 0.7, 0.015, 0.015, "edge", 0, 0.15, 0.39); // 弦
      return { dual: false };
    }
    if (key === "cixiong") {
      // 雌雄雙股劍：兩手各一把（雄劍紅穗、雌劍藍穗，雌劍稍短）
      jian(h1, "red", 1);
      jian(h2, "blue", 0.88);
      return { dual: true };
    }
    return null;
  }
  return { build, weapon };
}
