// 殺三國：Blender 模型版人偶（方案 S6）。
// 對外介面跟方塊人（sansha-block.js 的 build）完全一樣：戰場只拿 body／held／J.neck，呼叫 animate／setSit／faceFor／makeArmor，
// 所以場上可以混用；沒有模型或載入失敗的武將，戰場會自動用方塊人。
// 模型由 殺三國/設計檔/素體/build_hero.py 匯出；要換一位武將就把 <key>.glb、<key>_action.webp、<key>_armor.glb 放進 public/models/sansha/，在 MODELS 加一行（小孩體型要寫 child，跟 hero.json 一樣）。
// 貼圖都是 WebP（檔案小很多）：把 PNG 版的檔案複製進來以後，跑一次 tools/sansha-webp.py 就會轉好。
// 武器：全部放在 weapons.glb＋weapons.webp（build_weapons.py、paint_weapons.js）；檔案裡沒有的武器，戰場會用方塊版。
// 防具（外裝備）：<key>_armor.glb 裝著六件照這位武將身材做的胸甲，共用骨架；貼圖全部武將共用 armor.webp（設計檔的 equip.png）。
// 坐騎（原木木馬、木牛流馬）：mounts.glb＋mounts.webp（build_mounts.py、paint_mounts.js）；木頭顏色每匹馬一張 horse_<牌 key>.webp，用到才讀。
const DIR = "/models/sansha/";
export const MODELS = {
  liubei: { glb: "liubei.glb", action: "liubei_action.webp" },
  lvbu: { glb: "lvbu.glb", action: "lvbu_action.webp" },
  sunshangxiang: { glb: "sunshangxiang.glb", action: "sunshangxiang_action.webp" },
  diaochan: { glb: "diaochan.glb", action: "diaochan_action.webp" },
  guanyu: { glb: "guanyu.glb", action: "guanyu_action.webp" },
  zhangfei: { glb: "zhangfei.glb", action: "zhangfei_action.webp" },
  zhaoyun: { glb: "zhaoyun.glb", action: "zhaoyun_action.webp" },
  zhugeliang: { glb: "zhugeliang.glb", action: "zhugeliang_action.webp" },
  caocao: { glb: "caocao.glb", action: "caocao_action.webp" },
  zhangliao: { glb: "zhangliao.glb", action: "zhangliao_action.webp" },
  zhenji: { glb: "zhenji.glb", action: "zhenji_action.webp" },
  xingcai: { glb: "xingcai.glb", action: "xingcai_action.webp" },
  caiwenji: { glb: "caiwenji.glb", action: "caiwenji_action.webp" },
  caopi: { glb: "caopi.glb", action: "caopi_action.webp" },
  daqiao: { glb: "daqiao.glb", action: "daqiao_action.webp" },
  dengai: { glb: "dengai.glb", action: "dengai_action.webp" },
  dianwei: { glb: "dianwei.glb", action: "dianwei_action.webp" },
  dongzhuo: { glb: "dongzhuo.glb", action: "dongzhuo_action.webp" },
  fuhuanghou: { glb: "fuhuanghou.glb", action: "fuhuanghou_action.webp" },
  ganning: { glb: "ganning.glb", action: "ganning_action.webp" },
  guanyinping: { glb: "guanyinping.glb", action: "guanyinping_action.webp" },
  huanggai: { glb: "huanggai.glb", action: "huanggai_action.webp" },
  huangyueying: { glb: "huangyueying.glb", action: "huangyueying_action.webp" },
  huangzhong: { glb: "huangzhong.glb", action: "huangzhong_action.webp" },
  huatuo: { glb: "huatuo.glb", action: "huatuo_action.webp" },
  liushan: { glb: "liushan.glb", action: "liushan_action.webp", child: 0.8 },
  lusu: { glb: "lusu.glb", action: "lusu_action.webp" },
  luxun: { glb: "luxun.glb", action: "luxun_action.webp" },
  menghuo: { glb: "menghuo.glb", action: "menghuo_action.webp" },
  simayi: { glb: "simayi.glb", action: "simayi_action.webp" },
  sunquan: { glb: "sunquan.glb", action: "sunquan_action.webp" },
  taishici: { glb: "taishici.glb", action: "taishici_action.webp" },
  wolong: { glb: "wolong.glb", action: "wolong_action.webp" },
  wuguotai: { glb: "wuguotai.glb", action: "wuguotai_action.webp" },
  xiahoudun: { glb: "xiahoudun.glb", action: "xiahoudun_action.webp" },
  xuchu: { glb: "xuchu.glb", action: "xuchu_action.webp" },
  xunyu: { glb: "xunyu.glb", action: "xunyu_action.webp" },
  yanliangwenchou: { glb: "yanliangwenchou.glb", action: "yanliangwenchou_action.webp" },
  yuanshao: { glb: "yuanshao.glb", action: "yuanshao_action.webp" },
  zhangchunhua: { glb: "zhangchunhua.glb", action: "zhangchunhua_action.webp" },
  zhangjiao: { glb: "zhangjiao.glb", action: "zhangjiao_action.webp" },
  zhoutai: { glb: "zhoutai.glb", action: "zhoutai_action.webp" },
  zhouyu: { glb: "zhouyu.glb", action: "zhouyu_action.webp" },
  zhurong: { glb: "zhurong.glb", action: "zhurong_action.webp" },
  lvmeng: { glb: "lvmeng.glb", action: "lvmeng_action.webp" },
  xiaoqiao: { glb: "xiaoqiao.glb", action: "xiaoqiao_action.webp" },
  guojia: { glb: "guojia.glb", action: "guojia_action.webp" },
  xiahouyuan: { glb: "xiahouyuan.glb", action: "xiahouyuan_action.webp" },
  caoren: { glb: "caoren.glb", action: "caoren_action.webp" },
  weiyan: { glb: "weiyan.glb", action: "weiyan_action.webp" },
  yuji: { glb: "yuji.glb", action: "yuji_action.webp" },
  pangtong: { glb: "pangtong.glb", action: "pangtong_action.webp" },
  xuhuang: { glb: "xuhuang.glb", action: "xuhuang_action.webp" },
  jiaxu: { glb: "jiaxu.glb", action: "jiaxu_action.webp" },
  zhanghe: { glb: "zhanghe.glb", action: "zhanghe_action.webp" },
  jiangwei: { glb: "jiangwei.glb", action: "jiangwei_action.webp" },
  zhangzhao: { glb: "zhangzhao.glb", action: "zhangzhao_action.webp" },
  sunce: { glb: "sunce.glb", action: "sunce_action.webp" },
  zuoci: { glb: "zuoci.glb", action: "zuoci_action.webp" },
  chengong: { glb: "chengong.glb", action: "chengong_action.webp" },
  lingtong: { glb: "lingtong.glb", action: "lingtong_action.webp" },
  fazheng: { glb: "fazheng.glb", action: "fazheng_action.webp" },
  pangde: { glb: "pangde.glb", action: "pangde_action.webp" },
  sunjian: { glb: "sunjian.glb", action: "sunjian_action.webp" },
  spsunshangxiang: { glb: "spsunshangxiang.glb", action: "spsunshangxiang_action.webp" },
  guanxingzhangbao: { glb: "guanxingzhangbao.glb", action: "guanxingzhangbao_action.webp" },
  panzhangmazhong: { glb: "panzhangmazhong.glb", action: "panzhangmazhong_action.webp" },
  guanping: { glb: "guanping.glb", action: "guanping_action.webp" },
  manchong: { glb: "manchong.glb", action: "manchong_action.webp" },
  liuchen: { glb: "liuchen.glb", action: "liuchen_action.webp" },
  jspguanyu: { glb: "jspguanyu.glb", action: "jspguanyu_action.webp" },
};

// 武器牌 → 右手、左手各拿哪一塊
const WEAPONS = { cixiong: ["cixiong_a", "cixiong_b"] }; // 雙手武器；其他的名稱就是牌的 key
const TILT = { zhuge: 0.05, qilin: 0.3, zhuque: 0.85, guding: 0.8, def: 0.62 }; // 站著時往前斜多少，桿子才不會擋到眼睛；弩是平拿

// 坐騎會動的零件裝在哪裡：[前後, 高, 左右]，跟 build_mounts.py 的 AT 一致
const MOUNT_AT = {
  neck: [0.53, 0.78, 0], tail: [-0.55, 0.84, 0], legs: [[0.43, 0.52, -0.17], [0.43, 0.52, 0.17], [-0.36, 0.52, -0.17], [-0.36, 0.52, 0.17]],
  ox_head: [0.58, 0.62, 0], wheels: [[0.3, 0.2, -0.34], [0.3, 0.2, 0.34], [-0.42, 0.2, -0.34], [-0.42, 0.2, 0.34]],
  sacks: [[-0.12, 0.92, 0], [0.1, 0.9, -0.14], [0.12, 0.9, 0.14], [-0.34, 0.9, -0.13], [-0.36, 0.9, 0.13]],
};
const SADDLE = 0.72; // 騎馬時人物要抬高多少（馬鞍高 1.03）
const OX = 0.8; // 木牛流馬的大小：大約到人的腰

const SCALE = 0.75; // 模型 1 頭高＝1 單位 → 戰場大小（頭頂約 2.2，跟方塊人差不多高）
const SEAT_Y = -0.34; // 騎馬時身體往下放多少，屁股剛好坐在馬鞍上
const HIP_Y = 1.059 * SCALE, HEAD_Y = 1.952 * SCALE; // 大人髖部、頭部關節的高度；小孩照 child 比例變矮
const GRIP = [66, 88, 0.095, 0.07]; // 握武器：指根、指節彎幾度；拳心在手骨往前、往掌心多遠
const TURN = 0.6; // 平常斜向鏡頭的角度（跟方塊人一樣）
const T_WIND = 7 / 30, T_HIT = 10 / 30; // attack_unarmed：第 7 格蓄力、第 10 格打中
const LOWER = /^(leg|shin|foot|skirt)_/; // 騎馬時固定用坐姿的骨頭

// ---------- 讀 .glb（只支援我們自己匯出的格式：同一副骨架的蒙皮模型或不會動的武器、PNG 或 WebP 貼圖、不壓縮）----------
const SIZE = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
const ARR = { 5121: Uint8Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };
function readGlb(buf) {
  const dv = new DataView(buf);
  if (dv.getUint32(0, true) !== 0x46546c67) throw new Error("不是 .glb 檔");
  const jl = dv.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 20, jl)));
  const bin = 20 + jl + 8;
  const view = (i) => { const v = json.bufferViews[i]; return [bin + (v.byteOffset || 0), v.byteLength]; };
  const acc = (i) => {
    const a = json.accessors[i], A = ARR[a.componentType], n = a.count * SIZE[a.type];
    const at = view(a.bufferView)[0] + (a.byteOffset || 0);
    return new A(buf.slice(at, at + n * A.BYTES_PER_ELEMENT));
  };
  return { json, acc, view };
}

export function create(T) {
  const READY = {}; // key → 讀好的模型資料（同一個武將只讀一次）
  const LOADING = {};

  // 卡通色帶：光照亮度分成幾階，交界稍微柔化（面數低，太硬會變鋸齒）。stops：[亮度門檻, 這一階多亮]
  function ramp(stops, soft) {
    const N = 64, d = new Uint8Array(N);
    for (let i = 0; i < N; i++) {
      const x = i / (N - 1);
      let v = stops[0][1];
      for (let k = 1; k < stops.length; k++) {
        const u = Math.max(0, Math.min(1, (x - stops[k][0]) / soft + 0.5));
        v += (stops[k][1] - stops[k - 1][1]) * u * u * (3 - 2 * u);
      }
      d[i] = Math.round(v * 255);
    }
    const t = new T.DataTexture(d, N, 1, T.RedFormat);
    t.minFilter = t.magFilter = T.LinearFilter;
    t.needsUpdate = true;
    return t;
  }
  const RAMP = ramp([[0, 0.06], [0.46, 0.5], [0.74, 1]], 0.07); // 衣服、頭髮：暗、中、亮三階
  const RAMP_FACE = ramp([[0, 0.5], [0.42, 0.88]], 0.14); // 臉：只有兩階而且差距小，臉上才不會一塊一塊髒髒的

  // 腳下假陰影：一張圓形漸層，全部角色共用
  let blobTex = null;
  function blob() {
    if (!blobTex) {
      const c = document.createElement("canvas");
      c.width = c.height = 64;
      const x = c.getContext("2d"), g = x.createRadialGradient(32, 32, 4, 32, 32, 32);
      g.addColorStop(0, "rgba(12,14,20,.62)"); g.addColorStop(0.55, "rgba(12,14,20,.45)"); g.addColorStop(1, "rgba(12,14,20,0)");
      x.fillStyle = g; x.fillRect(0, 0, 64, 64);
      blobTex = new T.CanvasTexture(c);
      blobTex.colorSpace = T.SRGBColorSpace;
    }
    const o = new T.Mesh(new T.PlaneGeometry(1.15, 1.15), new T.MeshBasicMaterial({ map: blobTex, transparent: true, depthWrite: false }));
    o.rotation.x = -Math.PI / 2;
    o.renderOrder = 1; // 戰場格子是半透明材質，要比格子晚畫，不然會被蓋掉
    return o;
  }

  async function image(url, flip) {
    const im = new Image();
    // 不用 im.decode()：分頁在背景時會一直等，超過 8 秒整局就變成方塊人
    await new Promise((ok, no) => { im.onload = ok; im.onerror = () => no(new Error(url)); im.src = url; });
    const t = new T.Texture(im);
    t.flipY = !!flip;
    t.colorSpace = T.SRGBColorSpace;
    t.anisotropy = 4;
    t.needsUpdate = true;
    return t;
  }

  // 層間暗部（build_hero.py 算好的頂點色）：檔案是 4 欄，只留 RGB
  function shade(src) {
    const n = src.length / 4, k = src instanceof Float32Array ? 255 : src instanceof Uint16Array ? 255 / 65535 : 1, out = new Uint8Array(n * 3);
    for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) out[i * 3 + c] = Math.round(src[i * 4 + c] * k);
    return new T.BufferAttribute(out, 3, true);
  }

  // 一塊蒙皮模型的幾何資料；rim＝防具：頂點色第 4 欄是發光外框的強度
  function geometry(p, acc, rim) {
    const g = new T.BufferGeometry(), a = p.attributes;
    const set = (name, i, n) => g.setAttribute(name, new T.BufferAttribute(acc(i), n));
    set("position", a.POSITION, 3); set("normal", a.NORMAL, 3); set("uv", a.TEXCOORD_0, 2);
    if (a.JOINTS_0 !== undefined) { set("skinIndex", a.JOINTS_0, 4); set("skinWeight", a.WEIGHTS_0, 4); }
    if (a.COLOR_0 !== undefined) {
      const c = acc(a.COLOR_0);
      g.setAttribute("color", shade(c));
      if (rim) g.setAttribute("rim", new T.BufferAttribute(Float32Array.from({ length: c.length / 4 }, (_, i) => c[i * 4 + 3] / (c instanceof Float32Array ? 1 : c instanceof Uint16Array ? 65535 : 255)), 1));
    }
    g.setIndex(new T.BufferAttribute(acc(p.indices), 1));
    return g;
  }

  // 六件防具（bagua、renwang…）的幾何資料；讀不到就回傳空的，只是畫面上看不到胸甲
  let armorTex = null;
  async function loadArmor(key, names) {
    try {
      const r = await fetch(DIR + key + "_armor.glb");
      if (!r.ok) throw new Error("" + r.status);
      const { json, acc } = readGlb(await r.arrayBuffer());
      if (json.skins[0].joints.map((i) => json.nodes[i].name).join() !== names.join()) throw new Error("骨頭跟武將的模型不一樣");
      const map = await (armorTex = armorTex || image(DIR + "armor.webp")), out = {};
      json.nodes.forEach((n) => { if (n.mesh !== undefined) out[n.name.replace("armor_", "")] = { g: geometry(json.meshes[n.mesh].primitives[0], acc, true), map }; });
      return out;
    } catch (e) { armorTex = null; console.warn("[sansha] 防具載入失敗：" + key, e); return {}; }
  }

  async function load(key) {
    const m = MODELS[key];
    const r = await fetch(DIR + m.glb);
    if (!r.ok) throw new Error(m.glb + " " + r.status);
    const buf = await r.arrayBuffer();
    const { json, acc, view } = readGlb(buf);
    const texOf = async (mi) => {
      const im = json.images[json.textures[json.materials[mi].pbrMetallicRoughness.baseColorTexture.index].source];
      const url = URL.createObjectURL(new Blob([new Uint8Array(buf, ...view(im.bufferView))], { type: im.mimeType }));
      try { return await image(url); } finally { URL.revokeObjectURL(url); }
    };
    const meshNode = json.nodes.find((n) => n.mesh !== undefined);
    const parts = await Promise.all(json.meshes[meshNode.mesh].primitives.map(async (p) => {
      const mt = json.materials[p.material];
      return { g: geometry(p, acc), face: mt.name === "Face", double: !!mt.doubleSided, map: await texOf(p.material) };
    }));
    // 骨頭：照「父在前」排好
    const parent = {};
    json.nodes.forEach((n, i) => (n.children || []).forEach((c) => (parent[c] = i)));
    const order = [], visit = (i) => { order.push(i); (json.nodes[i].children || []).forEach(visit); };
    visit(json.nodes.findIndex((n) => n.name === "Rig"));
    const bones = order.filter((i) => json.nodes[i].mesh === undefined).map((i) => {
      const n = json.nodes[i];
      return { i, name: n.name, parent: parent[i], q: n.rotation || [0, 0, 0, 1], p: n.translation || [0, 0, 0] };
    });
    const skin = json.skins[0], ib = acc(skin.inverseBindMatrices);
    const inv = skin.joints.map((_, k) => new T.Matrix4().fromArray(ib, k * 16));
    const clips = {};
    json.animations.forEach((an) => {
      const c = (clips[an.name] = { len: 0, ch: {} });
      an.channels.forEach((x) => {
        if (x.target.path === "scale") return; // 骨頭都不縮放
        const s = an.samplers[x.sampler], t = acc(s.input);
        c.len = Math.max(c.len, t[t.length - 1]);
        (c.ch[x.target.node] = c.ch[x.target.node] || {})[x.target.path] = { t, v: acc(s.output), step: s.interpolation === "STEP" };
      });
    });
    for (const n of ["idle", "attack_unarmed", "ride"]) if (!clips[n]) throw new Error("模型少了動作 " + n);
    const [action, armor] = await Promise.all([image(DIR + m.action), loadArmor(key, skin.joints.map((i) => json.nodes[i].name))]);
    return { armor, parts, bones, joints: skin.joints, inv, clips, action };
  }

  // 武器：讀不到就用方塊版
  let ARMS = null, armsLoading = null;
  async function loadWeapons() {
    const r = await fetch(DIR + "weapons.glb");
    if (!r.ok) throw new Error("weapons.glb " + r.status);
    const { json, acc } = readGlb(await r.arrayBuffer());
    const mat = new T.MeshToonMaterial({ map: await image(DIR + "weapons.webp"), gradientMap: RAMP }), out = {};
    json.nodes.forEach((n) => { if (n.mesh !== undefined) out[n.name] = { g: geometry(json.meshes[n.mesh].primitives[0], acc), mat }; });
    ARMS = out;
  }
  // 跟 sansha-block.js 的 weapon 一樣：握把在原點、往上長；畫好回傳 { dual }，沒有這把回傳 null
  function weapon(key, p1, p2) {
    const names = WEAPONS[key] || [key];
    if (!ARMS || names.some((n) => !ARMS[n])) return null;
    names.forEach((n, i) => {
      const o = new T.Mesh(ARMS[n].g, ARMS[n].mat);
      o.rotation.y = Math.PI / 2; // 模型的刀刃朝 z，轉成朝敵人
      o.castShadow = true;
      o.userData.tilt = TILT[key] || TILT.def;
      o.userData.shell = true; // 戰場加發光外框時，用整個形狀往外推一層
      (i ? p2 : p1).add(o);
    });
    return { dual: names.length > 1 };
  }

  // 坐騎：讀不到就用方塊馬、方塊木牛
  let MOUNTS = null, mountsLoading = null;
  const COATS = {}, burn = { value: 0 }; // burn：火焰鬃毛的時間（秒）
  async function loadMounts() {
    const r = await fetch(DIR + "mounts.glb");
    if (!r.ok) throw new Error("mounts.glb " + r.status);
    const { json, acc } = readGlb(await r.arrayBuffer());
    const [map, fire] = await Promise.all([image(DIR + "mounts.webp"), image(DIR + "flame.png")]), out = {};
    const M = { Mount: new T.MeshToonMaterial({ map, gradientMap: RAMP }), Flame: { fire } };
    json.nodes.forEach((n) => { if (n.mesh !== undefined) out[n.name] = json.meshes[n.mesh].primitives.map((p) => ({ g: geometry(p, acc), mat: M[json.materials[p.material].name] || null })); }); // null＝木頭顏色
    MOUNTS = out;
  }
  // 火焰一直往外燒：貼圖從根部往火舌尖端推（根部不動、越外面晃越大），再讓尖端一塊一塊燒掉。貼圖左右兩格是兩種火形
  // seed：第幾匹馬，讓每匹的起點和快慢都不一樣，不會整排同時做同一個動作
  function flameMaterial(map, seed) {
    const phase = { value: (seed * 7.31) % 50 }, speed = { value: 0.88 + ((seed * 0.618) % 1) * 0.26 };
    const m = new T.MeshBasicMaterial({ map, alphaTest: 0.5, side: T.DoubleSide });
    m.onBeforeCompile = (s) => {
      s.uniforms.uBurn = burn;
      s.uniforms.uPhase = phase;
      s.uniforms.uSpeed = speed;
      s.fragmentShader = s.fragmentShader.replace("void main() {", `uniform float uBurn, uPhase, uSpeed;
        float fHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float fNoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(fHash(i), fHash(i + vec2(1.0, 0.0)), f.x), mix(fHash(i + vec2(0.0, 1.0)), fHash(i + 1.0), f.x), f.y); }
        void main() {`).replace("#include <map_fragment>", `
        float id = floor(vMapUv.x), u = fract(vMapUv.x) * 2.0, cell = floor(u), fx = fract(u), t = uBurn * uSpeed * (0.92 + 0.16 * fHash(vec2(id, 3.0))) + uPhase + id * 1.7, h = 1.0 - vMapUv.y, k = smoothstep(0.05, 0.9, h);
        float n = fNoise(vec2(fx * 4.0 + id * 7.0, h * 3.5 - t * 3.2));
        float x = fx + k * (0.09 * sin(h * 6.5 - t * 7.0) + 0.12 * (n - 0.5));
        float y = h + k * (0.42 * (n - 0.42) + 0.06 * sin(t * 5.0 + fx * 9.0));
        vec4 fire = texture2D(map, vec2((cell + clamp(x, 0.01, 0.99)) * 0.5, 1.0 - clamp(y, 0.01, 0.99)));
        fire.a *= step(0.0, 0.99 - y);
        diffuseColor *= fire;`);
    };
    return m;
  }
  function coat(key) {
    if (!COATS[key]) {
      const m = (COATS[key] = new T.MeshToonMaterial({ color: 0xc08a54, gradientMap: RAMP }));
      image(DIR + "horse_" + key + ".webp").then((t) => { m.map = t; m.color.set(0xffffff); m.needsUpdate = true; }).catch((e) => { delete COATS[key]; console.warn("[sansha] 馬的顏色載入失敗：" + key, e); });
    }
    return COATS[key];
  }
  // 坐騎的一個零件：模型朝 z，轉成跟戰場人物一樣朝 +x
  function mountPart(name, parent, at, shell) {
    const o = new T.Group();
    MOUNTS[name].forEach(({ g, mat }) => {
      const x = new T.Mesh(g, mat || undefined); // 火焰的材質由 horse() 換成那匹馬自己的
      x.rotation.y = Math.PI / 2;
      x.castShadow = true;
      x.userData.wood = !mat;
      x.userData.shell = !!shell;
      o.add(x);
    });
    if (at) o.position.set(...at);
    parent.add(o);
    return o;
  }
  // 木馬：dress(進攻馬 key, 防禦馬 key) 換裝；兩匹都裝時兩邊的裝備都有，木頭顏色跟進攻馬
  let herd = 0;
  function horse() {
    if (!MOUNTS) return null;
    const seed = herd++;
    const g = new T.Group(), body = mountPart("horse_body", g), neck = mountPart("horse_neck", body, MOUNT_AT.neck);
    const tail = mountPart("horse_tail", body, MOUNT_AT.tail), legs = MOUNT_AT.legs.map((a) => mountPart("horse_leg", body, a));
    const mane = mountPart("horse_mane", neck), atk = ["atk_neck", "atk_flame"].map((n) => mountPart(n, neck));
    atk[1].children.forEach((o) => { o.material = flameMaterial(o.material.fire, seed); o.castShadow = false; });
    const def = [mountPart("def_neck", neck), mountPart("def_body", body)], crest = mountPart("def_crest", neck);
    const dress = (a, d) => {
      mane.visible = !a; // 火焰和木頭鬃毛只留一個
      atk.forEach((o) => (o.visible = !!a));
      def.forEach((o) => (o.visible = !!d));
      crest.visible = !!d && !a; // 高冠讓位給獨角
      if (a || d) { const m = coat(a || d); g.traverse((o) => { if (o.userData.wood) o.material = m; }); }
    };
    g.userData = { body, neck, tail, legs, dress, wood: true, seat: SADDLE, run: 0 };
    return g;
  }
  // 木牛流馬：輪子會轉，糧袋最多 5 袋
  function ox() {
    if (!MOUNTS) return null;
    const g = new T.Group();
    g.scale.setScalar(OX);
    mountPart("ox_body", g, null, true);
    mountPart("ox_head", g, MOUNT_AT.ox_head, true);
    g.userData = { wheels: MOUNT_AT.wheels.map((a) => mountPart("ox_wheel", g, a, true)), sacks: MOUNT_AT.sacks.map((a) => mountPart("ox_sack", g, a, true)), wheelR: 0.2 * OX };
    return g;
  }

  // 先把這幾位武將、武器、防具貼圖和坐騎讀好（可以重複呼叫，讀過的不會再讀）；單一武將失敗只影響自己（改用方塊人）
  function preload(keys) {
    armorTex = armorTex || image(DIR + "armor.webp");
    armorTex.catch(() => {}); // 讀不到時由 loadArmor 處理
    armsLoading = armsLoading || loadWeapons().catch((e) => { armsLoading = null; console.warn("[sansha] 武器載入失敗，改用方塊版", e); });
    mountsLoading = mountsLoading || loadMounts().catch((e) => { mountsLoading = null; console.warn("[sansha] 坐騎載入失敗，改用方塊版", e); });
    return Promise.all([armsLoading, mountsLoading, ...[...new Set(keys)].filter((k) => MODELS[k]).map((k) =>
      (LOADING[k] = LOADING[k] || load(k).then((d) => { READY[k] = d; }).catch((e) => { LOADING[k] = null; console.warn("[sansha] 模型載入失敗，改用方塊人：" + k, e); })))]);
  }

  const qa = new T.Quaternion(), qb = new T.Quaternion(), va = new T.Vector3(), vb = new T.Vector3();
  // 某個動作在第 t 秒，某根骨頭的角度和位置
  function sample(d, name, t, b, outQ, outP) {
    const c = d.clips[name].ch[b.i] || {};
    const at = (s, fn) => {
      let k = 0;
      while (k < s.t.length - 2 && s.t[k + 1] <= t) k++;
      const u = s.t.length < 2 ? 0 : Math.max(0, Math.min(1, (t - s.t[k]) / (s.t[k + 1] - s.t[k] || 1)));
      fn(s, k, s.step ? (u >= 1 ? 1 : 0) : u);
    };
    outQ.fromArray(b.q);
    outP.fromArray(b.p);
    if (c.rotation) at(c.rotation, (s, k, u) => { outQ.fromArray(s.v, k * 4); if (u) outQ.slerp(qb.fromArray(s.v, k * 4 + 4), u); });
    if (c.translation) at(c.translation, (s, k, u) => { outP.fromArray(s.v, k * 3); if (u) outP.lerp(vb.fromArray(s.v, k * 3 + 3), u); });
  }

  function build(def, side) {
    const d = READY[def.key];
    if (!d) return null;
    const body = new T.Group();
    // 武器手（右手）要朝鏡頭：紅方面向左邊，把整隻左右鏡射，武器就換到靠鏡頭那一側
    const inner = new T.Group();
    inner.scale.set(side === "blue" ? SCALE : -SCALE, SCALE, SCALE);
    body.add(inner);
    const J = {}, byNode = {};
    const list = d.bones.map((b) => {
      const o = new T.Bone();
      o.name = b.name;
      o.quaternion.fromArray(b.q);
      o.position.fromArray(b.p);
      (byNode[b.parent] || inner).add(o);
      byNode[b.i] = J[b.name] = o;
      return { b, o, up: byNode[b.parent] || null, low: LOWER.test(b.name), mq: new T.Quaternion() };
    });
    const info = new Map(list.map((x) => [x.o, x]));

    const skel = new T.Skeleton(d.joints.map((i) => byNode[i]), d.inv);
    const mats = [], meshes = [];
    let faceMat = null, normal = null;
    const addMesh = (p, mt, to) => {
      mats.push(mt);
      const mesh = new T.SkinnedMesh(p.g, mt);
      mesh.bind(skel, new T.Matrix4());
      meshes.push(mesh); // 站著時不投即時陰影，改用腳下的假陰影
      mesh.frustumCulled = false; // 動作會超出原本的範圍，別被誤判成在畫面外
      to.add(mesh);
    };
    d.parts.forEach((p) => {
      const mt = new T.MeshToonMaterial({ map: p.map, gradientMap: p.face ? RAMP_FACE : RAMP, vertexColors: !!p.g.attributes.color, side: p.double ? T.DoubleSide : T.FrontSide });
      if (p.face) { faceMat = mt; normal = p.map; }
      addMesh(p, mt, inner);
    });
    const faceFor = (mood) => (mood === "normal" ? normal : d.action);

    // 握拳：拿武器的那隻手，指根彎 GRIP[0]、指節再彎 GRIP[1]（軸和角度跟 poses.py 的 curl 一樣）
    const restQ = (n) => new T.Quaternion().setFromRotationMatrix(d.inv[d.joints.indexOf(info.get(J[n]).b.i)].clone().invert());
    const HAND = [["R", 1], ["L", -1]].map(([n, s]) => {
      const h = restQ("hand_" + n), f1 = restQ("finger1_" + n), f2 = restQ("finger2_" + n);
      const bend = (deg) => new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 0, s), deg * Math.PI / 180);
      return {
        fingers: [[J["finger1_" + n], h.clone().invert().multiply(bend(GRIP[0])).multiply(f1)], [J["finger2_" + n], f1.clone().invert().multiply(bend(GRIP[1])).multiply(f2)]],
        // 拳心：手骨往前 GRIP[2]，再往掌心那面 GRIP[3]
        at: new T.Vector3(s * Math.cos(0.698), -Math.sin(0.698), 0).applyQuaternion(h.clone().invert()).multiplyScalar(GRIP[3]).add(new T.Vector3(0, GRIP[2], 0)),
      };
    });
    const FINGER = new Map();
    HAND.forEach((h, i) => h.fingers.forEach(([o, r]) => FINGER.set(o, { left: !!i, r })));

    // 武器掛點：跟著手的位置，方向由程式控制（維持直立，出手時往前倒）
    const held = new T.Group(), held2 = new T.Group();
    body.add(held, held2);
    const foot = blob();
    body.add(foot);
    const neck = new T.Group(); // 名牌、扣血數字跟著這裡
    const short = 1 - (MODELS[def.key].child || 1); // 小孩比大人矮的比例
    neck.position.y = 1.84 - HEAD_Y * short;
    body.add(neck);
    J.neck = neck;

    let dual = false, sit = false;
    const setDual = (on) => (dual = !!on);
    const setSit = (on) => { sit = !!on; body.position.y = sit ? SEAT_Y + HIP_Y * short : 0; };

    const D = {}; // 額外轉動（以身體為準的 x 前後、y 轉身、z 左右；弧度）
    const add = (n, x = 0, y = 0, z = 0) => { const v = D[n] || (D[n] = [0, 0, 0]); v[0] += x; v[1] += y; v[2] += z; };
    const waist = (x, y = 0, z = 0) => { add("spine", x * 0.5, y * 0.5, z * 0.5); add("chest", x * 0.5, y * 0.5, z * 0.5); };
    const eu = new T.Euler(), q = new T.Quaternion(), p = new T.Vector3(), Z = new T.Vector3(0, 0, 1);
    const m4 = new T.Matrix4();

    // S 的意思跟方塊人一樣：act 出哪一招、a 蓄力 0~1、k 出手 0~1、hurt、dodge、win
    // 還沒做的招式先用 attack_unarmed 代替（方案 S6 的備用規則），武器方向另外轉
    function animate(S, now) {
      for (const k in D) delete D[k];
      const out = { lunge: 0, hop: 0, rear: 0, lean: 0 };
      const len = d.clips.idle.len, ti = (((now + (S.phase || 0)) % len) + len) % len;
      const melee = S.act === "fist" || S.act === "blade" || S.act === "spear";
      const a = S.a || 0, k = S.k || 0, wa = melee ? a : 0, wk = melee ? k : 0;
      let wrist = 0;
      const armed = held.children.length > 0;
      const rest = 1 - Math.max(wa, wk); // 1＝沒在出招
      if (armed) { add("arm_R", -0.25 * rest, 0, -0.2 * rest); add("forearm_R", -0.85 * rest); if (!dual) wrist -= (held.children[0].userData.tilt || 0.28) * rest * (S.act === "bow" ? 1 - a : 1); } // 拿武器：前臂抬起來，武器稍微往前斜、不擋臉
      if (dual) { add("arm_L", -0.25 * rest, 0, 0.12 * rest); add("forearm_L", -0.85 * rest); wrist -= 0.75 * rest; }
      if (S.act === "spear") { wrist += -0.3 * a - 1.5 * k; out.lunge = 0.3 * k - 0.15 * a; out.rear = 0.25 * a - 0.12 * k; }
      else if (S.act === "blade") { wrist += 0.8 * a - 1.35 * k; out.lunge = 0.15 * k; out.hop = sit ? 0 : 0.25 * a * (1 - k); out.rear = sit ? 0.3 * a : 0; }
      else if (S.act === "fist") out.lunge = -0.05 * k; // 手臂伸直就碰得到，不用再往前
      else if (S.act === "bow") { add("arm_R", -1.05 * a, 0, -0.15 * a); add("forearm_R", 0.75 * a); add("arm_L", -0.75 * a, 0, 0.25 * a); add("forearm_L", -1.35 * a - 0.3 * k); waist(-0.1 * k, -0.25 * a); out.lunge = -0.12 * k; }
      else if (S.act === "fan" || S.act === "cast") { // 舉手往前一揮（手臂往外張開，不碰到頭）
        const f = S.act === "fan" ? a : 0;
        add("arm_R", -1.2 * k - 0.5 * f, 0, -0.35 * k - 0.6 * f); add("forearm_R", -0.3 * k);
        waist(0.1 * k - 0.05 * f, 0.35 * k - 0.4 * f); add("head", -0.05 * k, -0.2 * k + 0.25 * f);
        wrist += 0.1 * f - 0.7 * k;
      }
      const hu = S.hurt || 0;
      if (hu) { waist(-0.5 * hu); add("head", -0.3 * hu, 0.3 * hu, 0.2 * hu); add("arm_L", 0.3 * hu, 0, 0.7 * hu); add("arm_R", 0.3 * hu, 0, -0.5 * hu); out.rear += 0.3 * hu; }
      const dg = S.dodge || 0;
      if (dg) { waist(-0.3 * dg, 0.5 * dg); add("head", 0, -0.3 * dg); }
      const wn = S.win || 0;
      if (wn) {
        const j = Math.abs(Math.sin(now * 5));
        add("arm_R", -0.3 * wn, 0, -1.9 * wn); add("arm_L", 0, 0, 0.6 * wn); add("head", -0.12 * wn);
        wrist *= 1 - wn;
        if (sit) out.rear += 0.25 * j * wn; else out.hop += 0.25 * j * wn;
      }
      // 混合：待機（騎馬時腿用坐姿）→ 蓄力 → 打中，再加上面的額外轉動
      for (const x of list) {
        const { b, o } = x;
        sample(d, sit && x.low ? "ride" : "idle", sit && x.low ? 0 : ti, b, o.quaternion, o.position);
        if (!(sit && (x.low || b.name === "hips"))) {
          if (wa) { sample(d, "attack_unarmed", T_WIND, b, qa, va); o.quaternion.slerp(qa, wa); o.position.lerp(va, wa); }
          if (wk) { sample(d, "attack_unarmed", T_HIT, b, qa, va); o.quaternion.slerp(qa, wk); o.position.lerp(va, wk); }
        }
        const grip = FINGER.get(o);
        if (grip && (grip.left ? dual : armed)) o.quaternion.copy(grip.r);
        const up = x.up ? info.get(x.up).mq : null;
        const e = D[b.name];
        if (e) {
          q.setFromEuler(eu.set(e[0], e[1], e[2]));
          if (up) { qa.copy(up).invert(); qa.multiply(q).multiply(up); } else qa.copy(q);
          o.quaternion.premultiply(qa);
        }
        x.mq.copy(o.quaternion);
        if (up) x.mq.premultiply(up);
      }
      // 平常斜向鏡頭；出招時轉正，拳頭和武器才會對著敵人
      const face = TURN * (1 - 0.75 * Math.max(a, k));
      body.rotation.y = Math.PI / 2 + (side === "blue" ? -face : face);
      put(held, J.hand_R, wrist, HAND[0].at);
      if (dual) put(held2, J.hand_L, wrist * 0.85, HAND[1].at);
      // 假陰影留在地上：跳起來就縮小變淡；騎馬（馬有自己的影子）或倒下時改投真的影子
      const lying = body.matrixWorld.elements[5] < 0.8;
      foot.visible = !sit && !lying;
      meshes.forEach((m) => (m.castShadow = lying || sit));
      const up = Math.max(0, out.hop);
      foot.position.y = 0.015 - up;
      foot.scale.setScalar(1 - Math.min(0.5, up * 0.8));
      foot.material.opacity = 1 - Math.min(0.6, up);
      return out;
    }
    function put(h, hand, wrist, at) {
      m4.identity();
      for (let o = hand; o !== body; o = o.parent) { o.updateMatrix(); m4.premultiply(o.matrix); }
      h.position.copy(p.copy(at).applyMatrix4(m4)); // 拳心
      h.quaternion.copy(body.quaternion).invert().multiply(q.setFromAxisAngle(Z, wrist));
    }

    // 防具：套在原本衣服外面的胸甲，跟著同一副骨架動；戰場負責切換顯示和加發光外框
    function makeArmor(key) {
      const grp = new T.Group(), p = d.armor[key];
      if (p) addMesh(p, new T.MeshToonMaterial({ map: p.map, gradientMap: RAMP, vertexColors: true, side: T.DoubleSide }), grp);
      inner.add(grp);
      return grp;
    }

    setSit(false);
    animate({}, 0);
    return { body, J, held, held2, setDual, faceMat, faceFor, mats, setSit, animate, height: 3 * SCALE, ws: "r", os: "l", makeArmor };
  }

  return { preload, build, weapon, horse, ox, burn, has: (k) => !!READY[k] };
}
