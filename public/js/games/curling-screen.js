// 派對冰壺：大螢幕（iPad）畫面。由 screen.js 在遊戲開始時才載入，登記到 PG.games["curling:screen"]。
// 大螢幕是「物理主機」：3D 場景＋冰壺物理都在這裡跑；手機的瞄準、擦冰經伺服器即時轉送（onStream），
// 冰壺全部停下後把位置回報伺服器（cmd game result），分數由伺服器算。
// 物理、場景沿用 public/lab/curling3d.html（試作頁），兩邊的公式要一致。
(function () {
  const { esc, t } = PG;

  // ---------- 規則常數（公尺、秒；與試作頁、server/games/curling.js 一致） ----------
  const HOUSE_Y = 27, R12 = 1.83, R = 0.145, SHEET_W = 4.75, BACK = HOUSE_Y + R12, HOG = HOUSE_Y - 6.4;
  const RINGS = [[0.61, 50], [1.22, 30], [R12, 15]];
  const BANNER_Y = [4.5, 11.5, 18.5];
  const A0 = 0.604, DT = 1 / 120, CURL = 0.05, CURL_DEG = 4;
  const V_AIM = Math.sqrt(2 * A0 * HOUSE_Y); // 瞄準線：剛好滑到中心的速度
  const DIST_MIN = 14, DIST_MAX = 25.4; // 力道 0 → 不擦停在 14 m；力道 100% → 停在營壘前緣（方案 B）
  const SWEEP_ONE = 0.6; // 兩人擦冰：一人全力 0.6、兩人全力 1
  const STALE_MS = 350; // 擦冰資料多久沒更新就當作沒在擦
  const AIM_CAM_Y = HOUSE_Y - 10, AIM_CAM_H = 4, AIM_CAM_H_PORTRAIT = 5.5, AIM_LOOK_Y = HOUSE_Y - 0.5; // 瞄準視角（公尺）：只看場地最後約 1/3
  const TEAM_HEX = [0xff5545, 0xffd23f, 0x4b8eff, 0x00a575];
  const TEAM_CSS = ["var(--primary)", "var(--accent)", "var(--secondary)", "var(--tertiary)"];
  const TEAM_LETTER = ["A", "B", "C", "D"];

  const TEAM_KEYS = ["curling.team.0", "curling.team.1", "curling.team.2", "curling.team.3"];
  const HOWTO_KEYS = ["curling.howto.1", "curling.howto.2", "curling.howto.3", "curling.howto.4"];
  const teamName = (id) => t(TEAM_KEYS[id]);
  const pName = (p) => (p && p.left ? t("common.leftPlayer") : (p && p.name) || "");
  const ringScore = (s) => {
    const e = Math.hypot(s.x, s.y - HOUSE_Y) - R;
    const hit = RINGS.find(([r]) => e <= r);
    return hit ? hit[1] : 0;
  };
  const dot = (id) => `<i class="cu-dot" style="--tc:${TEAM_CSS[id]}">${TEAM_LETTER[id]}</i>`;

  let ctxRef = null;
  let G = null; // 最新的 g
  let S = null; // 場景（3D 物件），換頁時丟掉
  let THREE = null;
  let threeLoading = null;

  // ---------- 物理 ----------
  let stones = []; // { id, team, x, y, vx, vy, v0, spin, rot, free, out, mesh }
  let sim = null; // 正在滑行的這一投 { throwId, cur, reported }
  const aimSeen = new Set(); // 看過瞄準階段的 throwId：沒看過就進滑行＝大螢幕中途重整 → 請伺服器重投
  let aim = { a: 0, spin: true, throwId: 0 };
  const sweep = new Map(); // pid -> { p, d, cool, at }
  let eff = 0, sweepDir = 0, acc = 0, flash = 0, bump = 0;

  const mk = (o) => ({ vx: 0, vy: 0, v0: 0, spin: 0, rot: Math.random() * 6, free: true, out: false, mesh: null, ...o });
  function slideStep(s, e, dir, dt) {
    const slow = 1 - s.vy / s.v0;
    s.vy = Math.max(0, s.vy - A0 * (1 - 0.4 * e) * dt);
    s.vx += (s.spin * CURL * (0.3 + slow) + dir * e * 0.35) * dt;
    s.vx *= 1 - 0.15 * dt;
    if (s.vy <= 0) s.vx = 0;
    s.x += s.vx * dt;
    s.y += s.vy * dt;
  }
  const launch = (deg, v, sp) => {
    const th = (deg * Math.PI) / 180;
    return { x: 0, y: 0, vx: v * Math.sin(th), vy: v * Math.cos(th), v0: v * Math.cos(th), spin: sp };
  };
  const spinOf = (deg, on) => (on ? -deg / CURL_DEG : 0);
  const isOut = (s) => Math.abs(s.x) > SHEET_W / 2 - R || s.y > BACK + R;
  function simulate(deg, v, sp, others, every = 0.3) {
    const s = launch(deg, v, sp), pts = [{ x: 0, y: 0 }];
    let hit = null, dist = 0, lx = 0, ly = 0;
    while (s.vy > 0 && !isOut(s)) {
      slideStep(s, 0, 0, DT);
      dist += Math.hypot(s.x - lx, s.y - ly);
      lx = s.x;
      ly = s.y;
      if (!hit) for (const o of others) if (Math.hypot(o.x - s.x, o.y - s.y) < 2 * R) { hit = { x: s.x, y: s.y, n: pts.length }; break; }
      if (dist >= every) { pts.push({ x: s.x, y: s.y }); dist = 0; }
    }
    pts.push({ x: s.x, y: s.y });
    return { pts, hit, end: { x: s.x, y: s.y } };
  }

  // 擦冰員輸入合起來：強度 0.6 × A ＋ 0.6 × B（最多 1）；方向照強度加權（一左一右互相抵掉）
  function sweepInput() {
    const now = performance.now();
    let sum = 0, wd = 0;
    for (const v of sweep.values()) {
      if (now - v.at > STALE_MS || v.p <= 0.12) continue;
      sum += v.p;
      wd += v.p * v.d;
    }
    // 只有 1 個擦冰員（含一人隊自己擦）：一個人全力就是 1，跟兩人隊公平
    const one = G && G.cur && G.cur.sweepers.length <= 1 ? 1 : SWEEP_ONE;
    return { e: Math.min(1, one * sum), dir: sum ? wd / sum : 0 };
  }

  function step(dt) {
    if (!sim || !G || G.paused) return;
    const cur = sim.cur;
    const inp = sweepInput();
    eff = cur && !cur.free && !cur.out && cur.vy > 0 ? inp.e : 0;
    sweepDir = inp.dir;
    for (const s of stones) {
      if (s.out) continue;
      if (s === cur && !s.free) slideStep(s, eff, inp.dir, dt);
      else {
        const v = Math.hypot(s.vx, s.vy);
        if (!v) continue;
        const nv = Math.max(0, v - A0 * dt);
        s.vx *= nv / v;
        s.vy *= nv / v;
        s.x += s.vx * dt;
        s.y += s.vy * dt;
      }
      s.rot += (s.spin || 0.3) * Math.hypot(s.vx, s.vy) * dt * 0.3;
    }
    // 碰撞（同質量，恢復係數 0.85）
    for (let i = 0; i < stones.length; i++)
      for (let j = i + 1; j < stones.length; j++) {
        const a = stones[i], b = stones[j];
        if (a.out || b.out) continue;
        const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy);
        if (d >= 2 * R || d === 0) continue;
        const nx = dx / d, ny = dy / d, rel = (a.vx - b.vx) * nx + (a.vy - b.vy) * ny;
        const push = (2 * R - d) / 2;
        a.x -= nx * push; a.y -= ny * push; b.x += nx * push; b.y += ny * push;
        if (rel <= 0) continue;
        const j2 = (rel * (1 + 0.85)) / 2;
        a.vx -= j2 * nx; a.vy -= j2 * ny; b.vx += j2 * nx; b.vy += j2 * ny;
        a.free = b.free = true;
        bump = 0.25;
      }
    for (const s of stones) if (!s.out && isOut(s)) { s.out = true; s.vx = s.vy = 0; }
    if (!sim.reported && stones.every((s) => s.out || Math.hypot(s.vx, s.vy) < 0.005)) report();
  }

  function report() {
    sim.reported = true;
    stones.forEach((s) => (s.vx = s.vy = 0));
    const mine = sim.cur;
    if (!mine.out && ringScore(mine) === 50) flash = 1.6;
    ctxRef.cmd("game", {
      type: "result",
      data: { throwId: sim.throwId, stones: stones.filter((s) => !s.out).map((s) => ({ id: s.id, x: +s.x.toFixed(4), y: +s.y.toFixed(4) })) },
    });
  }

  function startSlide(g) {
    if (sim && sim.throwId === g.throwId) return;
    if (!aimSeen.has(g.throwId) || !g.shot) {
      // 大螢幕在滑行中才載入（重整、斷線回來）：前面的擦冰沒收到，這一投請伺服器作廢重投
      sim = { throwId: g.throwId, reported: true, cur: null };
      ctxRef.cmd("game", { type: "redo", data: { throwId: g.throwId } });
      return;
    }
    syncStones(g.stones);
    const dist = DIST_MIN + (DIST_MAX - DIST_MIN) * g.shot.power;
    const cur = mk({ id: g.throwId, team: g.cur.team, ...launch(g.shot.a, Math.sqrt(2 * A0 * dist), spinOf(g.shot.a, g.shot.spin)), free: false });
    stones.push(cur);
    if (S) addMesh(cur);
    sim = { throwId: g.throwId, reported: false, cur };
    sweep.clear();
    acc = 0;
    if (PG.sfx) PG.sfx.play("go");
  }

  // 伺服器的冰壺位置 → 本機（不在滑行時才同步）
  function syncStones(list) {
    const want = new Map((list || []).map((s) => [s.id, s]));
    for (const s of stones) {
      if (!want.has(s.id) && s.mesh && S) S.scene.remove(s.mesh);
    }
    stones = stones.filter((s) => want.has(s.id));
    for (const w of want.values()) {
      let s = stones.find((x) => x.id === w.id);
      if (!s) {
        s = mk({ id: w.id, team: w.team });
        stones.push(s);
        if (S) addMesh(s);
      }
      Object.assign(s, { x: w.x, y: w.y, vx: 0, vy: 0, out: false, free: true });
    }
  }

  // ---------- 即時通道 ----------
  function onStream(d) {
    if (!d || !G) return;
    if (d.kind === "aim" && d.throwId === G.throwId) {
      aim = { a: d.a, spin: d.spin, throwId: d.throwId };
      updateAim();
    } else if (d.kind === "sweep" && sim && d.throwId === sim.throwId) {
      sweep.set(d.pid, { p: d.p, d: d.d, cool: d.cool, at: performance.now() });
    }
  }

  // ---------- 3D 場景（從試作頁搬過來） ----------
  function loadThree() {
    if (THREE) return Promise.resolve(THREE);
    if (!threeLoading) threeLoading = import("/vendor/three-0.170.0.module.min.js").then((m) => (THREE = m));
    return threeLoading;
  }

  function buildScene(cvs) {
    const P = (x, y, h = 0) => new THREE.Vector3(x, h, -y);
    const renderer = new THREE.WebGLRenderer({ canvas: cvs, antialias: true });
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0b1d33);
    scene.fog = new THREE.Fog(0x0b1d33, 50, 110);
    const camera = new THREE.PerspectiveCamera(50, 1, 0.05, 120);
    const hemi = new THREE.HemisphereLight(0xdfefff, 0x203048, 1.6);
    scene.add(hemi);
    const sun = new THREE.DirectionalLight(0xffffff, 1.6);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    Object.assign(sun.shadow.camera, { left: -4, right: 4, top: 6, bottom: -6, near: 0.5, far: 30 });
    scene.add(sun, sun.target);

    // 冰面貼圖：線、營壘、分數、冰下 banner
    const Y0 = -4, Y1 = 32, PX = 108;
    const tc = document.createElement("canvas");
    tc.width = 512;
    tc.height = Math.round((Y1 - Y0) * PX);
    const tx = tc.getContext("2d");
    const ty = (y) => (Y1 - y) * PX, txx = (x) => ((x + SHEET_W / 2) / SHEET_W) * tc.width;
    const iceTex = new THREE.CanvasTexture(tc);
    iceTex.colorSpace = THREE.SRGBColorSpace;
    iceTex.anisotropy = renderer.capabilities.getMaxAnisotropy();
    const banner = new Image();
    function paintIce() {
      const g = tx.createLinearGradient(0, 0, tc.width, 0);
      g.addColorStop(0, "#dbe9f3"); g.addColorStop(0.5, "#f5fafd"); g.addColorStop(1, "#dbe9f3");
      tx.fillStyle = g;
      tx.fillRect(0, 0, tc.width, tc.height);
      for (let i = 0; i < 2500; i++) {
        tx.fillStyle = "rgba(160,190,215," + Math.random() * 0.25 + ")";
        tx.fillRect(Math.random() * tc.width, Math.random() * tc.height, 2, 2);
      }
      if (banner.naturalWidth) {
        const bw = 1.6 * PX, bl = (bw * banner.naturalWidth) / banner.naturalHeight;
        tx.globalAlpha = 0.5;
        BANNER_Y.forEach((y, i) => {
          tx.save(); tx.translate(txx(0), ty(y)); tx.rotate(i % 2 ? Math.PI / 2 : -Math.PI / 2);
          tx.drawImage(banner, -bl / 2, -bw / 2, bl, bw); tx.restore();
        });
        tx.globalAlpha = 1;
      }
      [[R12, "#2d7fd3"], [1.22, "#f5fafd"], [0.61, "#e23b4a"], [0.15, "#f5fafd"]].forEach(([r, c]) => {
        tx.fillStyle = c; tx.beginPath(); tx.arc(txx(0), ty(HOUSE_Y), r * PX, 0, 7); tx.fill();
      });
      tx.font = "900 " + Math.round(0.3 * PX) + "px system-ui";
      tx.textAlign = "center";
      tx.textBaseline = "middle";
      [[1.52, 15, "#fff"], [0.92, 30, "#2d7fd3"], [0.38, 50, "#fff"]].forEach(([r, p, c]) => {
        tx.fillStyle = c; tx.fillText(p, txx(-r), ty(HOUSE_Y)); tx.fillText(p, txx(r), ty(HOUSE_Y));
      });
      tx.strokeStyle = "#5f7c96"; tx.lineWidth = 3;
      [HOUSE_Y, BACK].forEach((y) => { tx.beginPath(); tx.moveTo(0, ty(y)); tx.lineTo(tc.width, ty(y)); tx.stroke(); });
      tx.strokeStyle = "#c8323f"; tx.lineWidth = 8;
      tx.beginPath(); tx.moveTo(0, ty(HOG)); tx.lineTo(tc.width, ty(HOG)); tx.stroke();
      tx.strokeStyle = "#5f7c96"; tx.lineWidth = 2;
      tx.beginPath(); tx.moveTo(txx(0), ty(-1)); tx.lineTo(txx(0), ty(BACK)); tx.stroke();
      iceTex.needsUpdate = true;
    }
    banner.onload = paintIce;
    banner.src = "img/banner.webp";
    paintIce();
    const ice = new THREE.Mesh(new THREE.PlaneGeometry(SHEET_W, Y1 - Y0), new THREE.MeshStandardMaterial({ map: iceTex, roughness: 0.25, metalness: 0 }));
    ice.rotation.x = -Math.PI / 2;
    ice.position.copy(P(0, (Y0 + Y1) / 2));
    ice.receiveShadow = true;
    scene.add(ice);

    // 場館：外圍冰面＋旁邊 2 條冰道＋往外斜的觀眾看台
    const ARENA_Y = (Y0 + Y1) / 2, RB = 24, RT = 34, WALL = 1.2, STAND_H = 14, TIERS = 3, SECTIONS = 17, GAP = SHEET_W + 0.45;
    const iceFloor = new THREE.Mesh(new THREE.CircleGeometry(RB, 64), new THREE.MeshStandardMaterial({ color: 0xe2edf5, roughness: 0.3 }));
    iceFloor.rotation.x = -Math.PI / 2;
    iceFloor.position.copy(P(0, ARENA_Y, -0.01));
    iceFloor.receiveShadow = true;
    scene.add(iceFloor);
    const boardMat = new THREE.MeshStandardMaterial({ color: 0x2d7fd3, roughness: 0.6 });
    const boardGeo = new THREE.BoxGeometry(0.12, 0.2, Y1 - Y0), endGeo = new THREE.BoxGeometry(SHEET_W + 0.24, 0.2, 0.12);
    [-2, 0, 2].forEach((k) => {
      const cx = k * GAP;
      if (k) {
        const n = new THREE.Mesh(ice.geometry, ice.material);
        n.rotation.x = -Math.PI / 2; n.position.copy(P(cx, ARENA_Y)); n.receiveShadow = true; scene.add(n);
      }
      [-1, 1].forEach((sd) => {
        const b = new THREE.Mesh(boardGeo, boardMat);
        b.position.copy(P(cx + sd * (SHEET_W / 2 + 0.06), ARENA_Y, 0.1)); b.castShadow = b.receiveShadow = true; scene.add(b);
      });
      const e = new THREE.Mesh(endGeo, boardMat);
      e.position.copy(P(cx, Y1 + 0.06, 0.1)); scene.add(e);
    });
    const wall = new THREE.Mesh(new THREE.CylinderGeometry(RB, RB, WALL, 64, 1, true), new THREE.MeshStandardMaterial({ color: 0x2d7fd3, roughness: 0.6, side: THREE.BackSide }));
    wall.position.copy(P(0, ARENA_Y, WALL / 2));
    scene.add(wall);
    const crowdTex = new THREE.TextureLoader().load("img/curling/crowd.webp");
    crowdTex.colorSpace = THREE.SRGBColorSpace;
    crowdTex.wrapS = crowdTex.wrapT = THREE.RepeatWrapping;
    crowdTex.repeat.set(-SECTIONS, TIERS); // 負數＝從內側看不會左右顛倒
    crowdTex.anisotropy = renderer.capabilities.getMaxAnisotropy();
    const stands = new THREE.Mesh(new THREE.CylinderGeometry(RT, RB, STAND_H, 64, 1, true), new THREE.MeshBasicMaterial({ map: crowdTex, side: THREE.BackSide, fog: false }));
    stands.position.copy(P(0, ARENA_Y, WALL + STAND_H / 2));
    scene.add(stands);

    // 棚頂：淺圓錐＋鋼骨＋一圈圈的燈
    const H0 = WALL + STAND_H, ROOF_H = 7, TRUSS = 16;
    const roofH = (r) => H0 + (ROOF_H * (RT - r)) / RT;
    const rc = document.createElement("canvas");
    rc.width = 256; rc.height = 256;
    {
      const c = rc.getContext("2d"), g = c.createLinearGradient(0, 0, 0, 256);
      g.addColorStop(0, "#0e1a2b"); g.addColorStop(1, "#24364f");
      c.fillStyle = g; c.fillRect(0, 0, 256, 256);
      c.strokeStyle = "rgba(140,170,205,.18)"; c.lineWidth = 2;
      for (let y = 16; y < 256; y += 32) { c.beginPath(); c.moveTo(0, y); c.lineTo(256, y); c.stroke(); }
      for (let x = 0; x < 256; x += 64) { c.beginPath(); c.moveTo(x, 0); c.lineTo(x, 256); c.stroke(); }
    }
    const roofTex = new THREE.CanvasTexture(rc);
    roofTex.colorSpace = THREE.SRGBColorSpace;
    roofTex.wrapS = THREE.RepeatWrapping;
    roofTex.repeat.set(TRUSS * 2, 1);
    const roof = new THREE.Mesh(new THREE.CylinderGeometry(0.01, RT, ROOF_H, 64, 1, true), new THREE.MeshBasicMaterial({ map: roofTex, side: THREE.BackSide, fog: false }));
    roof.position.copy(P(0, ARENA_Y, H0 + ROOF_H / 2));
    scene.add(roof);
    const steel = new THREE.MeshBasicMaterial({ color: 0x5a6b80, fog: false });
    const apex = P(0, ARENA_Y, H0 + ROOF_H - 0.4);
    for (let i = 0; i < TRUSS; i++) {
      const a = (i / TRUSS) * Math.PI * 2, rim = P(Math.cos(a) * (RT - 0.5), ARENA_Y + Math.sin(a) * (RT - 0.5), roofH(RT - 0.5) - 0.4);
      const beam = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.5, rim.distanceTo(apex)), steel);
      beam.position.copy(rim).add(apex).multiplyScalar(0.5);
      beam.lookAt(apex);
      scene.add(beam);
    }
    const lampMat = new THREE.MeshBasicMaterial({ color: 0xfff1cc, fog: false }), lampGeo = new THREE.BoxGeometry(1.4, 0.15, 0.5);
    [[9, 10], [17, 16], [25, 22]].forEach(([r, n]) => {
      for (let i = 0; i < n; i++) {
        const a = ((i + 0.5) / n) * Math.PI * 2, l = new THREE.Mesh(lampGeo, lampMat);
        l.position.copy(P(Math.cos(a) * r, ARENA_Y + Math.sin(a) * r, roofH(r) - 0.7));
        l.rotation.y = a + Math.PI / 2;
        scene.add(l);
      }
    });

    // 冰壺：車床體＋白邊＋隊伍色上蓋（印隊伍字母，色盲也分得出來）＋把手
    const profile = [[0, 0], [0.11, 0], [0.138, 0.012], [0.145, 0.045], [0.142, 0.075], [0.125, 0.1], [0.095, 0.112], [0, 0.112]].map(([r, h]) => new THREE.Vector2(r, h));
    const geo = {
      body: new THREE.LatheGeometry(profile, 32),
      rim: new THREE.CylinderGeometry(0.095, 0.095, 0.012, 32),
      cap: new THREE.CylinderGeometry(0.072, 0.072, 0.012, 32),
      bar: new THREE.BoxGeometry(0.035, 0.03, 0.17),
      post: new THREE.BoxGeometry(0.03, 0.045, 0.03),
    };
    const granite = new THREE.MeshStandardMaterial({ color: 0x8a939c, roughness: 0.45, metalness: 0.05 });
    const rimMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.4 });
    const teamMat = TEAM_HEX.map((c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.35 }));
    const capMat = TEAM_HEX.map((c, i) => {
      const cv = document.createElement("canvas");
      cv.width = cv.height = 128;
      const x = cv.getContext("2d");
      x.fillStyle = "#" + c.toString(16).padStart(6, "0");
      x.fillRect(0, 0, 128, 128);
      x.fillStyle = i === 1 ? "#131b2e" : "#ffffff";
      x.font = "900 84px system-ui";
      x.textAlign = "center";
      x.textBaseline = "middle";
      x.fillText(TEAM_LETTER[i], 64, 70);
      const tex = new THREE.CanvasTexture(cv);
      tex.colorSpace = THREE.SRGBColorSpace;
      return [new THREE.MeshStandardMaterial({ color: c, roughness: 0.35 }), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.35 }), new THREE.MeshStandardMaterial({ color: c, roughness: 0.35 })];
    });

    // 冰刷（兩支，各對應一個擦冰員；上面掛頭像）
    const brushes = [0, 1].map(() => {
      const g = new THREE.Group();
      const head = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.04, 0.07), new THREE.MeshStandardMaterial({ color: 0x3ccf8e }));
      head.position.y = 0.02;
      const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 1.1), new THREE.MeshStandardMaterial({ color: 0x222831 }));
      stick.position.set(0, 0.5, 0.25);
      stick.rotation.x = -0.5;
      const cv = document.createElement("canvas");
      cv.width = cv.height = 128;
      const tex = new THREE.CanvasTexture(cv);
      const tag = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false }));
      tag.scale.set(0.32, 0.32, 1);
      tag.position.set(0, 1.05, 0.5);
      tag.renderOrder = 5;
      g.add(head, stick, tag);
      g.visible = false;
      scene.add(g);
      return { g, cv, tex, avatar: null };
    });

    // 瞄準線：深紫圓點虛線＋目標圈（12-10 黃 → 深紫，冰面上比較清楚）；碰到冰壺的地方打紅圈、後面變淡
    const MAX_DOTS = 160, AIM_HEX = 0x4a1a7a;
    const dotGeo = new THREE.CircleGeometry(0.06, 14).rotateX(-Math.PI / 2);
    const mkDots = (opacity) => {
      const m = new THREE.InstancedMesh(dotGeo, new THREE.MeshBasicMaterial({ color: AIM_HEX, transparent: true, opacity, depthWrite: false }), MAX_DOTS);
      m.count = 0; m.frustumCulled = false; m.renderOrder = 2; scene.add(m); return m;
    };
    const flat = (g, color) => {
      const m = new THREE.Mesh(g.rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color, transparent: true, depthWrite: false, side: THREE.DoubleSide }));
      m.renderOrder = 3; scene.add(m); return m;
    };
    const target = new THREE.Group();
    target.add(flat(new THREE.RingGeometry(0.17, 0.23, 48), AIM_HEX), flat(new THREE.CircleGeometry(0.05, 20), AIM_HEX));
    scene.add(target);

    S = {
      cvs, renderer, scene, camera, hemi, sun, P, lampMat, geo, granite, rimMat, teamMat, capMat, brushes,
      dotsOn: mkDots(0.95), dotsOff: mkDots(0.28), target, hitMark: flat(new THREE.RingGeometry(0.2, 0.27, 48), 0xff5545),
      ghost: null, dummy: new THREE.Object3D(), MAX_DOTS,
      camPos: new THREE.Vector3(0, 12, 8), camLook: new THREE.Vector3(0, 0, -14), tmpP: new THREE.Vector3(), tmpL: new THREE.Vector3(),
      LAMP: new THREE.Color(0xfff1cc), LAMP_HOT: new THREE.Color(0xffffff), LAMP_DIM: new THREE.Color(0x8a8270),
      last: 0, aimRes: null,
    };
    stones.forEach(addMesh);
    resize();
    if (window.ResizeObserver) new ResizeObserver(resize).observe(cvs); // CSS 晚到、畫面轉向時跟著改大小
    requestAnimationFrame(loop);
  }

  function stoneMesh(team) {
    const g = new THREE.Group();
    const body = new THREE.Mesh(S.geo.body, S.granite);
    body.castShadow = true;
    const rim = new THREE.Mesh(S.geo.rim, S.rimMat);
    rim.position.y = 0.116;
    const cap = new THREE.Mesh(S.geo.cap, S.capMat[team]);
    cap.position.y = 0.122;
    const bar = new THREE.Mesh(S.geo.bar, S.teamMat[team]);
    bar.position.set(0, 0.165, -0.02);
    bar.castShadow = true;
    const post = new THREE.Mesh(S.geo.post, S.teamMat[team]);
    post.position.set(0, 0.14, 0.05);
    g.add(body, rim, cap, bar, post);
    S.scene.add(g);
    return g;
  }
  function addMesh(s) {
    if (s.mesh) S.scene.remove(s.mesh);
    s.mesh = stoneMesh(s.team);
  }

  function updateAim() {
    if (!S || !G) return;
    const others = stones.filter((s) => !s.out);
    const res = (S.aimRes = simulate(aim.a, V_AIM, spinOf(aim.a, aim.spin), others));
    const cut = res.hit ? res.hit.n : res.pts.length;
    let a = 0, b = 0;
    res.pts.forEach((p, i) => {
      if (i === 0) return;
      S.dummy.position.copy(S.P(p.x, p.y, 0.006));
      S.dummy.updateMatrix();
      if (i < cut) { if (a < S.MAX_DOTS) S.dotsOn.setMatrixAt(a++, S.dummy.matrix); }
      else if (b < S.MAX_DOTS) S.dotsOff.setMatrixAt(b++, S.dummy.matrix);
    });
    S.dotsOn.count = a;
    S.dotsOff.count = b;
    S.dotsOn.instanceMatrix.needsUpdate = S.dotsOff.instanceMatrix.needsUpdate = true;
    S.target.position.copy(S.P(res.end.x, res.end.y, 0.007));
    S.target.children.forEach((m) => (m.material.opacity = res.hit ? 0.3 : 1));
    if (res.hit) S.hitMark.position.copy(S.P(res.hit.x, res.hit.y, 0.008));
  }

  function drawTag(br, avatar) {
    if (br.avatar === avatar) return;
    br.avatar = avatar;
    const x = br.cv.getContext("2d");
    x.clearRect(0, 0, 128, 128);
    x.fillStyle = "rgba(255,255,255,.92)";
    x.beginPath(); x.arc(64, 64, 60, 0, 7); x.fill();
    x.font = "80px system-ui, 'Apple Color Emoji', 'Segoe UI Emoji'";
    x.textAlign = "center"; x.textBaseline = "middle";
    x.fillText(avatar || "🙂", 64, 70);
    br.tex.needsUpdate = true;
  }

  function resize() {
    if (!S) return;
    const w = S.cvs.clientWidth, h = S.cvs.clientHeight;
    if (!w || !h) return;
    S.renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
    S.renderer.setSize(w, h, false);
    S.camera.aspect = w / h;
    S.camera.fov = S.camera.aspect < 1 ? 66 : 50;
    S.camera.updateProjectionMatrix();
  }
  addEventListener("resize", resize);

  function focusStone() {
    let best = sim && sim.cur, bv = best ? Math.hypot(best.vx, best.vy) : 0;
    for (const s of stones) {
      const v = Math.hypot(s.vx, s.vy);
      if (!s.out && v > bv + 0.05) { best = s; bv = v; }
    }
    return best;
  }
  function camTarget(t) {
    const { P, tmpP, tmpL, camera } = S;
    const ph = G ? G.phase : "teams";
    const portrait = camera.aspect < 1;
    if (ph === "teams") { // 分隊：鏡頭繞場館慢慢轉
      const a = t / 9000;
      tmpP.copy(P(Math.sin(a) * 14, 14 + Math.cos(a) * 14, 7));
      tmpL.copy(P(0, 15, 0));
      return 1;
    }
    if (ph === "aim") { // 12-10：相機移到營壘前約 10 m、只看最後約 1/3（起點和瞄準線前段不在畫面裡）
      tmpP.copy(P(0, AIM_CAM_Y, portrait ? AIM_CAM_H_PORTRAIT : AIM_CAM_H));
      tmpL.copy(P(0, AIM_LOOK_Y));
      return 2;
    }
    const s = ph === "slide" && sim && sim.cur ? focusStone() : null;
    if (!s || ph !== "slide" || (sim && sim.reported)) { // 結算：正上方俯視營壘
      const h = (R12 * 1.35) / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) / Math.min(1, camera.aspect);
      tmpP.copy(P(0, HOUSE_Y - 0.01, h));
      tmpL.copy(P(0, HOUSE_Y));
      return 2.5;
    }
    const k = THREE.MathUtils.clamp((s.y - (HOUSE_Y - 9)) / 6, 0, 1);
    const back = THREE.MathUtils.lerp(portrait ? 5.5 : 4.5, 1.2, k), high = THREE.MathUtils.lerp(2.2, portrait ? 7.5 : 5.5, k);
    tmpP.copy(P(s.x * 0.6 * (1 - k), s.y - back, high));
    tmpL.copy(P(s.x * (1 - k), THREE.MathUtils.lerp(s.y + 5, HOUSE_Y, k)));
    return 4;
  }

  function loop(t) {
    if (!S) return;
    if (!S.cvs.isConnected) { // 換頁了（最終排名、回大廳）：收掉
      S.renderer.dispose();
      S = null;
      return;
    }
    const dt = S.last ? Math.min(1, (t - S.last) / 1000) : 0.016; // 掉格時物理照樣追上真實時間（固定步長，不影響準度）
    S.last = t;
    acc = Math.min(acc + dt, 1);
    while (acc >= DT) { step(DT); acc -= DT; }
    const ph = G ? G.phase : "";
    for (const s of stones) if (s.mesh) { s.mesh.visible = !s.out; s.mesh.position.copy(S.P(s.x, s.y)); s.mesh.rotation.y = -s.rot; }
    // 瞄準中：起點放一顆這一隊的冰壺；瞄準線
    const aiming = ph === "aim" && G.cur;
    if (aiming && (!S.ghost || S.ghost.team !== G.cur.team)) {
      if (S.ghost) S.scene.remove(S.ghost.mesh);
      S.ghost = { team: G.cur.team, mesh: stoneMesh(G.cur.team) };
      S.ghost.mesh.position.copy(S.P(0, 0));
    }
    if (S.ghost) S.ghost.mesh.visible = !!aiming;
    S.dotsOn.visible = S.dotsOff.visible = S.target.visible = !!aiming;
    S.hitMark.visible = !!aiming && !!(S.aimRes && S.aimRes.hit);
    if (S.hitMark.visible) S.hitMark.scale.setScalar(1 + Math.sin(t / 160) * 0.12);
    // 冰刷：誰在擦誰的刷子出現，往擦的那一側偏
    const cur = sim && sim.cur;
    const sweepers = (G && G.cur && G.cur.sweepers) || [];
    const now = performance.now();
    S.brushes.forEach((br, i) => {
      const who = sweepers[i];
      const v = who && sweep.get(who.id);
      br.g.visible = ph === "slide" && !!cur && !cur.out && !cur.free && !!v && now - v.at < STALE_MS && v.p > 0.12;
      if (!br.g.visible) return;
      drawTag(br, who.avatar);
      const wob = Math.sin(t / 45 + i * 2) * 0.12;
      br.g.position.copy(S.P(cur.x - v.d * 0.12 + wob + (i ? 0.12 : -0.12), cur.y + 0.35 + i * 0.22));
    });
    const speed = camTarget(t);
    const k = 1 - Math.exp(-dt * speed);
    S.camPos.lerp(S.tmpP, k);
    S.camLook.lerp(S.tmpL, k);
    if (bump > 0) bump -= dt;
    if (flash > 0) { // 進 50 分圈：燈光一明一暗閃
      flash = Math.max(0, flash - dt);
      const on = flash > 0 && Math.floor(flash * 5) % 2 === 0;
      S.lampMat.color.copy(flash ? (on ? S.LAMP_HOT : S.LAMP_DIM) : S.LAMP);
      S.hemi.intensity = flash && on ? 2.4 : 1.6;
    }
    S.camera.position.copy(S.camPos);
    if (bump > 0) S.camera.position.y += Math.sin(t / 20) * 0.02 * bump * 4;
    S.camera.lookAt(S.camLook);
    S.sun.position.set(S.camLook.x + 3, 8, S.camLook.z + 4);
    S.sun.target.position.copy(S.camLook);
    S.renderer.render(S.scene, S.camera);
    hudLive();
    requestAnimationFrame(loop);
  }

  // ---------- 畫面（HTML 疊在 3D 上） ----------
  function key(g) {
    return g.phase === "final" ? "final" : "play";
  }

  function html(g, ctx) {
    if (g.phase === "final") return finalHtml(g, ctx);
    return `
      <section class="cu-stage">
        <canvas id="cuGl"></canvas>
        <div class="cu-top">
          <div class="card cu-info"><b id="cuEnd"></b><span class="muted" id="cuThrow"></span></div>
          <div class="cu-teams" id="cuTeams"></div>
        </div>
        <div class="sticker cu-msg hidden" id="cuMsg"></div>
        <div class="card cu-crew hidden" id="cuCrew"></div>
        <div class="card cu-pred hidden" id="cuPred"></div>
        <div class="cu-center hidden" id="cuCenter"></div>
      </section>`;
  }

  function enter(g, ctx) {
    ctxRef = ctx;
    if (g.phase === "final") return;
    const cvs = document.getElementById("cuGl");
    S = null;
    loadThree()
      .then(() => {
        if (!cvs.isConnected) return;
        buildScene(cvs);
        if (G) apply(G);
      })
      .catch((e) => ctx.toast(e.message));
  }

  function update(g, ctx) {
    ctxRef = ctx;
    G = g;
    if (g.phase === "final") return;
    apply(g);
    hud(g, ctx);
  }

  function apply(g) {
    if (g.phase === "aim") {
      aimSeen.add(g.throwId);
      if (aim.throwId !== g.throwId) aim = { a: 0, spin: true, throwId: g.throwId };
      sim = null; // 重投（同一個 throwId）也要能再出手
      syncStones(g.stones);
      updateAim();
    } else if (g.phase === "slide") {
      startSlide(g);
    } else {
      if (!sim || sim.reported) syncStones(g.stones);
      if (g.phase !== "settled") sim = null;
    }
  }

  function teamChips(g) {
    // 本局暫時分數：場上每顆冰壺現在的位置分（局末才正式算）
    const live = {};
    for (const s of stones) if (!s.out) live[s.team] = (live[s.team] || 0) + ringScore(s);
    return g.teams
      .map((tm) => `<div class="cu-team ${g.cur && g.cur.team === tm.id ? "now" : ""}" style="--tc:${TEAM_CSS[tm.id]}">
        ${dot(tm.id)}<span class="nm">${teamName(tm.id)}</span><b class="num">${tm.total}</b>
        ${g.phase !== "teams" && g.phase !== "endScore" ? `<span class="live num">${t("curling.liveEnd", { n: live[tm.id] || 0 })}</span>` : ""}</div>`)
      .join("");
  }

  function hud(g, ctx) {
    const $ = (id) => document.getElementById(id);
    if (!$("cuEnd")) return;
    $("cuEnd").textContent = g.end ? t("curling.endOf", { n: g.end, total: g.ends }) : t("curling.title");
    $("cuThrow").textContent = g.cur ? t("curling.throwOf", { n: g.throwNo, total: g.throws }) : "";
    $("cuTeams").innerHTML = teamChips(g);

    // 中間訊息
    const msg = $("cuMsg");
    let m = "";
    if (g.phase === "aim" && g.cur) m = `${esc(g.cur.thrower.avatar)} ${t("curling.aiming", { name: esc(pName(g.cur.thrower)) })}`;
    else if (g.phase === "slide") m = t("curling.sweepNow");
    else if (g.phase === "settled" && g.lastShot) m = g.lastShot.out ? t("curling.shotOut") : g.lastShot.score ? t("curling.shotScore", { n: g.lastShot.score }) : t("curling.shotZero");
    msg.classList.toggle("hidden", !m);
    msg.innerHTML = m;
    msg.style.setProperty("--tc", g.cur ? TEAM_CSS[g.cur.team] : "var(--primary)");
    if (g.phase === "settled" && g.lastShot && ctx.firstTime("cu:shot:" + g.lastShot.id)) {
      ctx.fx.restart(msg, "pop");
      if (PG.sfx) PG.sfx.play(g.lastShot.score ? "right" : "wrong");
    }

    // 上場的人（投手＋擦冰員，擦冰強度 hudLive 即時更新）
    const crew = $("cuCrew");
    crew.classList.toggle("hidden", !g.cur);
    if (g.cur) {
      const crewKey = g.throwId + ":" + g.cur.thrower.id + ":" + g.cur.sweepers.map((p) => p.id).join(",");
      if (crew.dataset.k !== crewKey) {
        crew.dataset.k = crewKey;
        crew.style.setProperty("--tc", TEAM_CSS[g.cur.team]);
        const th = g.cur.thrower;
        const self = g.cur.sweepers.some((p) => p.id === th.id); // 一人隊：投手自己擦，下面多一列擦冰條
        const bar = `<span class="cu-sw"><i class="arrow">·</i><span class="bar"><i></i></span></span>`;
        crew.innerHTML = `<div class="cu-h">${dot(g.cur.team)} ${teamName(g.cur.team)}</div>
          <div class="cu-row"><span class="avatar">${esc(th.avatar)}</span><b>${esc(pName(th))}</b><span class="pill">${t("curling.role.thrower")}</span></div>
          ${self ? `<div class="cu-row cu-selfsw" data-sw="${esc(th.id)}"><span class="avatar">🧹</span>${bar}</div>` : ""}
          ${g.cur.sweepers
            .filter((p) => p.id !== th.id)
            .map((p) => `<div class="cu-row" data-sw="${esc(p.id)}"><span class="avatar">${esc(p.avatar)}</span><b>${esc(pName(p))}</b>${bar}</div>`)
            .join("")}
          <div class="muted cu-spin" id="cuSpin"></div>`;
      }
    }

    // 預測（瞄準時：每圈幾人猜；結果：誰猜中）
    const pred = $("cuPred");
    const showPred = g.phase === "aim" || (g.phase === "settled" && g.predHits);
    pred.classList.toggle("hidden", !showPred);
    if (g.phase === "aim") {
      pred.innerHTML = `<div class="cu-h">${t("curling.predTitle")}</div><div class="cu-picks">${[50, 30, 15, 0]
        .map((p) => `<span class="pill"><b>${p ? p : t("curling.pick.miss")}</b> <span class="num">${g.predCount[p] || 0}</span></span>`)
        .join("")}</div>`;
    } else if (g.phase === "settled") {
      const hits = g.predHits || [];
      pred.innerHTML = `<div class="cu-h">${t("curling.predHit", { n: hits.length })}</div>
        <div class="cu-hits">${hits.map((p) => `<span class="avatar" title="${esc(pName(p))}">${esc(p.avatar)}</span>`).join("") || `<span class="muted">${t("curling.predNone")}</span>`}</div>`;
    }

    // 中間大方塊：分隊、局末結算
    const center = $("cuCenter");
    let c = "";
    if (g.phase === "teams") c = teamsHtml(g);
    else if (g.phase === "endScore" && g.endResult) c = endHtml(g);
    center.classList.toggle("hidden", !c);
    const ck = g.phase + ":" + g.end + ":" + JSON.stringify(g.teamList.map((x) => x.members.map((m) => m.id + m.ready)));
    if (c && center.dataset.k !== ck) {
      center.dataset.k = ck;
      center.innerHTML = c;
    }
    if (!c) center.dataset.k = "";
  }

  function teamsHtml(g) {
    return `<div class="card stage-card cu-teamcard pop">
      <h1 class="title">🥌 ${t("curling.title")}${ctxRef.t2("curling.title")}</h1>
      <div class="cu-howto">${HOWTO_KEYS.map((k) => `<div>${t(k)}</div>`).join("")}</div>
      <div class="cu-tl">${g.teamList
        .map((tm) => `<div class="card inner cu-tcol" style="--tc:${TEAM_CSS[tm.id]}"><div class="cu-h">${dot(tm.id)} ${teamName(tm.id)}</div>
          ${tm.members.map((p) => `<div class="cu-row"><span class="avatar">${esc(p.avatar)}</span><b>${esc(pName(p))}</b>${p.ready ? "✅" : `<span class="muted">${t("curling.notReady")}</span>`}</div>`).join("")}</div>`)
        .join("")}</div>
      <div class="cu-actions"><button class="btn secondary" data-cu="reshuffle">🔀 ${t("curling.reshuffle")}</button></div>
    </div>`;
  }

  function endHtml(g) {
    const rows = [...g.teams].sort((a, b) => b.total - a.total);
    const byId = new Map(g.endResult.teams.map((x) => [x.id, x.score]));
    return `<div class="card stage-card cu-endcard pop">
      <h1 class="title">${t("curling.endDone", { n: g.endResult.end })}</h1>
      ${rows
        .map((tm, i) => `<div class="cu-endrow" style="--tc:${TEAM_CSS[tm.id]};animation-delay:${i * 0.12}s">${dot(tm.id)}<b>${teamName(tm.id)}</b>
          <span class="plus num">+${byId.get(tm.id) || 0}</span><span class="tot num">${tm.total}</span></div>`)
        .join("")}
      <div class="muted">${t("curling.endNote")}</div>
    </div>`;
  }

  // 每格畫面更新：擦冰員的強度條、方向箭頭、冷卻
  function hudLive() {
    if (!G || !G.cur) return;
    const now = performance.now();
    for (const p of G.cur.sweepers) {
      const row = document.querySelector(`.cu-row[data-sw="${CSS.escape(p.id)}"]`);
      if (!row) continue;
      const v = sweep.get(p.id);
      const live = G.phase === "slide" && v && now - v.at < STALE_MS;
      const pw = live ? v.p : 0;
      row.querySelector(".bar i").style.width = pw * 100 + "%";
      row.querySelector(".arrow").textContent = live && v.cool > 0 ? "❄" : live && pw > 0.12 ? (v.d < -0.05 ? "←" : v.d > 0.05 ? "→" : "↑") : "·";
      row.classList.toggle("on", pw > 0.12);
    }
    const sp = document.getElementById("cuSpin");
    if (sp) {
      const a = G.phase === "aim" ? aim.a : G.shot ? G.shot.a : 0;
      const on = G.phase === "aim" ? aim.spin : G.shot ? G.shot.spin : true;
      sp.textContent = `${on ? t("curling.spinOn") : t("curling.spinOff")} · ${a > 0 ? "+" : ""}${a.toFixed(1)}°`;
    }
  }

  function finalHtml(g, ctx) {
    const f = g.final || { teams: [], predict: [] };
    return `
      <section class="stage center cu-final">
        <h1 class="title">🏆 ${t("curling.finalTitle")}${ctx.t2("curling.finalTitle")}</h1>
        <div class="cu-ftl">${f.teams
          .map((tm, i) => `<div class="card cu-fteam ${i === 0 ? "win" : ""} pop" style="--tc:${TEAM_CSS[tm.id]};animation-delay:${(f.teams.length - i) * 0.3}s">
            <div class="rk num">${i + 1}</div><div class="cu-h">${dot(tm.id)} ${teamName(tm.id)}</div>
            <div class="tot num">${tm.total}</div><div class="muted">${tm.ends.join(" / ")}</div>
            <div class="mem">${tm.members.map((p) => `<span>${esc(p.avatar)} ${esc(pName(p))}</span>`).join("")}</div></div>`)
          .join("")}</div>
        ${f.predict.length ? `<div class="card cu-fpred"><div class="cu-h">${t("curling.predBoard")}</div>${f.predict
          .slice(0, 5)
          .map((p) => `<span>${esc(p.avatar)} ${esc(pName(p))} <b class="num">${p.hit}/${p.n}</b> <span class="muted">+${p.pts}</span></span>`)
          .join("")}</div>` : ""}
        <div class="final-actions">
          <button class="btn big" data-action="again">🔁 ${t("common.playAgain")}</button>
          <button class="btn big secondary" data-action="lobby">${t("common.backLobby")}</button>
        </div>
      </section>`;
  }

  function speak(g, ctx) {
    if (!ctx.state.room.voice) return;
    if (g.phase === "aim" && g.cur && ctx.firstTime(`cu:say:aim:${g.throwId}`)) ctx.speech.speak(t("curling.say.aim", { name: pName(g.cur.thrower) }));
    if (g.phase === "settled" && g.lastShot && g.lastShot.score === 50 && ctx.firstTime(`cu:say:50:${g.lastShot.id}`)) ctx.speech.speak(t("curling.say.fifty"), undefined, "excited");
    if (g.phase === "final" && g.final && g.final.teams[0] && ctx.firstTime("cu:say:final")) ctx.speech.speak(t("curling.say.winner", { team: teamName(g.final.teams[0].id) }), undefined, "excited");
  }

  function nextLabel(g) {
    if (g.phase === "teams") return t("curling.host.start");
    if (g.phase === "settled") return t("curling.host.nextThrow");
    if (g.phase === "endScore") return g.end >= g.ends ? t("host.results") : t("curling.host.nextEnd");
    return null;
  }

  document.addEventListener("click", (e) => {
    const el = e.target.closest("[data-cu]");
    if (!el || !ctxRef) return;
    if (PG.sfx) PG.sfx.unlock();
    ctxRef.cmd("game", { type: el.dataset.cu });
  });

  // 開發測試：網址加 #debug 時，鍵盤模擬手機（← → 瞄準、Enter 出手由手機那邊做；這裡只模擬擦冰：按住 A／S／D）
  if (/debug/.test(location.hash)) {
    window.__curling = () => ({ stones: stones.map(({ mesh, ...s }) => s), sim: sim && { throwId: sim.throwId, reported: sim.reported, cur: sim.cur && sim.cur.id }, acc });
    // 背景分頁／測試瀏覽器 rAF 很慢時，用計時器推物理（只有 #debug）
    window.__curlingStep = (sec) => { for (let i = 0; i < sec / DT; i++) step(DT); };
    const keys = new Set();
    addEventListener("keydown", (e) => keys.add(e.key.toLowerCase()));
    addEventListener("keyup", (e) => keys.delete(e.key.toLowerCase()));
    setInterval(() => {
      if (!G || G.phase !== "slide" || !G.cur || !sim) return;
      const d = keys.has("a") ? -1 : keys.has("d") ? 1 : 0;
      const on = keys.has("a") || keys.has("s") || keys.has("d");
      const ids = G.cur.sweepers.length ? G.cur.sweepers.map((p) => p.id) : ["dbg"];
      ids.forEach((id) => sweep.set(id, { p: on ? 1 : 0, d, cool: 0, at: performance.now() }));
    }, 50);
  }

  PG.games["curling:screen"] = { key, html, enter, update, speak, nextLabel, onStream };
})();
