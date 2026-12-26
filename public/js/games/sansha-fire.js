// 殺三國：火攻成功的火柱（12-26 使用者）。地上先亮一圈 → 火柱竄起吞住目標 → 變細散掉、飄黑煙。
// 整場只做一根、重複用：開場先編譯好，發動時才不會卡一下；不加燈光（燈的數量一變，全部材質都要重編）。
export const FIRE_SEC = 2;
const NOISE = `
  float h2(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
    return mix(mix(h2(i), h2(i + vec2(1, 0)), f.x), mix(h2(i + vec2(0, 1)), h2(i + vec2(1, 1)), f.x), f.y); }
  float fbm(vec2 p){ return vn(p) * .55 + vn(p * 2.1 + 7.) * .3 + vn(p * 4.3 + 3.) * .15; }`;

// pixel：0＝卡通火（12-26 使用者選的 B 款），大於 0＝一格幾公尺的方塊火
export function create(T, { pixel = 0 } = {}) {
  const W = 2.6; // 火柱畫布寬、高（公尺）；火本身約佔寬的一半
  const H = 5.1;
  const root = new T.Group();
  root.visible = false;
  const plane = new T.PlaneGeometry(W, H);
  plane.translate(0, H / 2, 0);
  const flame = (seed, top, alpha, order) => {
    const mat = new T.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: T.DoubleSide,
      uniforms: { uT: { value: 0 }, uUp: { value: 0 }, uOut: { value: 0 }, uSeed: { value: seed }, uTop: { value: top }, uA: { value: alpha }, uPx: { value: pixel }, uSize: { value: new T.Vector2(W, H) } },
      vertexShader: "varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }",
      fragmentShader: `varying vec2 vUv; uniform float uT, uUp, uOut, uSeed, uTop, uA, uPx; uniform vec2 uSize; ${NOISE}
        void main(){
          vec2 p = vUv * uSize; p.x -= uSize.x * .5;
          if (uPx > 0.) p = (floor(p / uPx) + .5) * uPx;           // 方塊火（試做的 A 款，pixel 給 0.09 就是）
          float top = uSize.y * uTop * uUp;
          float y = p.y / max(top, .01);                            // 0 腳下 → 1 火舌尖
          if (y > 1.25) discard;
          float sway = (vn(vec2(p.y * 1.3 - uT * 4., uSeed)) - .5) * .5 * y;
          float n = fbm(vec2((p.x + sway) * 2.6 + uSeed, p.y * 1.5 - uT * 5.5));
          float w = mix(.95, .74, smoothstep(0., .3, y)) * (1. - smoothstep(.75, 1.25, y) * .7) * (1. - uOut * .75);
          float d = 1. - abs(p.x + sway) / w;                       // 中心 1、邊緣 0
          float f = d * 1.15 + (n - .5) * 1.5 - smoothstep(.6, 1.2, y) * .8 - uOut * 1.1;
          if (f < .1) discard;
          vec3 c = f < .3 ? vec3(.78, .13, .05) : f < .58 ? vec3(.97, .36, .06) : f < .92 ? vec3(1., .66, .12) : vec3(1., .93, .55);
          gl_FragColor = vec4(c, uA * (f < .3 ? .8 : 1.));
          #include <colorspace_fragment>
        }`,
    });
    // 顏色是照螢幕色挑的：先轉成線性，上面的 colorspace_fragment 再轉回來才不會變淡
    mat.fragmentShader = mat.fragmentShader.replace("gl_FragColor = vec4(c,", "gl_FragColor = vec4(pow(c, vec3(2.2)),");
    const m = new T.Mesh(plane, mat);
    m.renderOrder = order;
    root.add(m);
    return m;
  };
  const back = flame(3.1, 0.84, 1, 4); // 人後面：完整的火柱
  const front = flame(11.7, 0.36, 0.6, 6); // 人前面：矮一點、半透明，看得到人在火裡
  // 地上的火光
  const glowMat = new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { uT: { value: 0 }, uR: { value: 0 }, uA: { value: 0 }, uPx: { value: pixel } },
    vertexShader: "varying vec2 vP; void main(){ vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }",
    fragmentShader: `varying vec2 vP; uniform float uT, uR, uA, uPx; ${NOISE}
      void main(){
        vec2 p = uPx > 0. ? (floor(vP / uPx) + .5) * uPx : vP;
        float r = length(p) / max(uR, .01) + (vn(p * 4. + uT * 3.) - .5) * .3;
        if (r > 1.) discard;
        vec3 c = r > .86 ? vec3(.8, .15, .05) : r > .62 ? vec3(1., .45, .08) : vec3(1., .75, .25);
        gl_FragColor = vec4(pow(c, vec3(2.2)), uA * (r > .62 ? .95 : .6));
        #include <colorspace_fragment>
      }`,
  });
  const glow = new T.Mesh(new T.PlaneGeometry(3, 3), glowMat);
  glow.rotation.x = -Math.PI / 2;
  glow.position.y = 0.06;
  glow.renderOrder = 3;
  root.add(glow);
  // 火星、黑煙：小方塊
  const cubes = (n, mat) => {
    const m = new T.InstancedMesh(new T.BoxGeometry(1, 1, 1), mat, n);
    m.frustumCulled = false;
    m.renderOrder = 7;
    root.add(m);
    return m;
  };
  const NE = 46;
  const NS = 12;
  const embers = cubes(NE, new T.MeshBasicMaterial({ color: 0xffffff }));
  const col = new T.Color();
  for (let i = 0; i < NE; i++) embers.setColorAt(i, col.set([0xffd34d, 0xff8a1f, 0xe8401a][i % 3]));
  const smokeMat = new T.MeshBasicMaterial({ color: 0x3a322e, transparent: true, depthWrite: false, opacity: 0 });
  const smoke = cubes(NS, smokeMat);
  const rnd = (i, k) => {
    const x = Math.sin(i * 127.1 + k * 311.7) * 43758.5453;
    return x - Math.floor(x);
  };
  const o = new T.Object3D();
  const put = (mesh, i, x, y, z, s, r) => {
    o.position.set(x, y, z);
    o.scale.setScalar(Math.max(s, 0.0001));
    o.rotation.set(r, r * 1.3, 0);
    o.updateMatrix();
    mesh.setMatrixAt(i, o.matrix);
  };
  const ss = (a, b, x) => {
    const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };

  // s：從開始算的秒數（0 → FIRE_SEC）
  function set(s, cam) {
    // 兩片火面向鏡頭，一片在人後、一片在人前
    const dx = cam.position.x - root.position.x;
    const dz = cam.position.z - root.position.z;
    const L = Math.hypot(dx, dz) || 1;
    [[back, -0.55], [front, 0.6]].forEach(([m, d]) => {
      m.position.set((dx / L) * d, 0, (dz / L) * d);
      m.rotation.y = Math.atan2(dx, dz);
      const u = m.material.uniforms;
      u.uT.value = s;
      const k = ss(0.22, 0.5, s);
      u.uUp.value = k + Math.sin(k * Math.PI) * 0.12; // 竄過頭再落回來
      u.uOut.value = ss(1.35, 1.85, s);
      m.visible = s > 0.22 && s < 1.9;
    });
    glowMat.uniforms.uT.value = s;
    glowMat.uniforms.uR.value = 0.35 + 0.95 * ss(0, 0.3, s);
    glowMat.uniforms.uA.value = 1 - ss(1.4, 1.95, s);
    for (let i = 0; i < NE; i++) {
      const life = 0.55 + rnd(i, 1) * 0.5;
      const t = (s - 0.28 - rnd(i, 2) * 0.95) / life;
      const a = rnd(i, 3) * 6.283 + t * 1.5;
      const r = 0.45 + rnd(i, 4) * 0.35 + t * 0.45;
      put(embers, i, Math.cos(a) * r, 0.2 + t * (2.4 + rnd(i, 5) * 2), Math.sin(a) * r, t > 0 && t < 1 ? (0.06 + rnd(i, 6) * 0.07) * (1 - t * 0.7) : 0, t * 6 + i);
    }
    embers.instanceMatrix.needsUpdate = true;
    for (let i = 0; i < NS; i++) {
      const t = (s - 1.3 - rnd(i, 7) * 0.2) / 0.5;
      const a = rnd(i, 8) * 6.283;
      put(smoke, i, Math.cos(a) * 0.7, 1.5 + rnd(i, 9) * 1.3 + t * 0.9, Math.sin(a) * 0.7, t > 0 && t < 1 ? 0.16 + t * 0.16 : 0, i + t);
    }
    smokeMat.opacity = 0.75 * (1 - ss(1.65, 2, s));
    smoke.instanceMatrix.needsUpdate = true;
  }
  return { root, set };
}
