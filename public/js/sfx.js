// 音效（PG.sfx）：Web Audio 現場合成，不放音檔（0 KB）。目前只有大螢幕用；之後別的遊戲也可以叫 PG.sfx.play("名稱")。
// 開關存在 localStorage「pg:sfx」（預設開）；大螢幕右上角 🎵 按鈕切換。
// iPad Safari：AudioContext 要在「使用者點畫面」時建立／恢復才會出聲，所以第一次點畫面就 unlock()。
(function () {
  let ctx = null;
  let on = true;
  try {
    on = localStorage.getItem("pg:sfx") !== "0";
  } catch (e) {}

  function unlock() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    if (!ctx) ctx = new AC();
    if (ctx.state === "suspended") ctx.resume();
  }
  document.addEventListener("pointerdown", unlock, { capture: true });

  // 一個音：頻率 f（可以滑到 f2）、從 t 秒開始、長 d 秒、波形、音量
  function tone(f, t, d, { type = "sine", vol = 0.25, f2 = null } = {}) {
    const now = ctx.currentTime + t;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f, now);
    if (f2) o.frequency.exponentialRampToValueAtTime(f2, now + d);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(vol, now + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, now + d);
    o.connect(g).connect(ctx.destination);
    o.start(now);
    o.stop(now + d + 0.05);
  }
  // 一小段雜音（輪盤喀喀聲、擋下的碰撞聲）
  function noise(t, d, vol = 0.2, hp = 1500) {
    const now = ctx.currentTime + t;
    const len = Math.max(1, Math.floor(ctx.sampleRate * d));
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const filt = ctx.createBiquadFilter();
    filt.type = "highpass";
    filt.frequency.value = hp;
    const g = ctx.createGain();
    g.gain.value = vol;
    src.connect(filt).connect(g).connect(ctx.destination);
    src.start(now);
  }

  const SOUNDS = {
    // 叫號：叮咚
    call() {
      tone(988, 0, 0.35, { type: "triangle", vol: 0.3 });
      tone(740, 0.16, 0.5, { type: "triangle", vol: 0.3 });
    },
    // 抽到功能牌／用牌：上滑的閃亮聲
    card() {
      [660, 880, 1175].forEach((f, i) => tone(f, i * 0.07, 0.25, { type: "sine", vol: 0.18 }));
    },
    // 被攻擊警報：兩音交替
    alarm() {
      for (let i = 0; i < 4; i++) tone(i % 2 ? 560 : 820, i * 0.22, 0.2, { type: "square", vol: 0.1 });
    },
    // 擋下：碰撞＋金屬聲
    block() {
      noise(0, 0.12, 0.35, 400);
      tone(1400, 0.02, 0.35, { type: "triangle", vol: 0.18 });
    },
    // 攻擊成功：下滑
    hit() {
      tone(520, 0, 0.4, { type: "sawtooth", vol: 0.12, f2: 140 });
    },
    // 輪盤：喀喀聲由快變慢（3 秒）
    wheel() {
      let t = 0;
      let gap = 0.05;
      while (t < 2.9) {
        noise(t, 0.02, 0.25, 2500);
        t += gap;
        gap *= 1.09;
      }
    },
    // 輪盤停下／事件發生
    event() {
      tone(392, 0, 0.18, { type: "square", vol: 0.1 });
      tone(523, 0.12, 0.18, { type: "square", vol: 0.1 });
      tone(784, 0.24, 0.45, { type: "square", vol: 0.12 });
    },
    // 賓果：小號角
    bingo() {
      [523, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.12, i === 3 ? 0.8 : 0.16, { type: "square", vol: 0.12 }));
      tone(1047, 0.48, 0.8, { type: "triangle", vol: 0.15 });
    },
    // 有人聽牌：兩聲往上的緊張音
    listen() {
      tone(587, 0, 0.16, { type: "square", vol: 0.1 });
      tone(880, 0.14, 0.35, { type: "square", vol: 0.12 });
      tone(880, 0.14, 0.35, { type: "triangle", vol: 0.12 });
    },
    // 按鈴搶答：開始（短促上揚）、有人搶到（鈴聲）、答對、答錯
    go() {
      tone(660, 0, 0.12, { type: "square", vol: 0.1 });
      tone(990, 0.1, 0.25, { type: "square", vol: 0.12 });
    },
    ring() {
      for (let i = 0; i < 3; i++) tone(1568, i * 0.09, 0.3, { type: "triangle", vol: 0.22 });
      tone(2093, 0.05, 0.5, { type: "sine", vol: 0.12 });
    },
    right() {
      [784, 988, 1319].forEach((f, i) => tone(f, i * 0.1, i === 2 ? 0.5 : 0.18, { type: "triangle", vol: 0.2 }));
    },
    wrong() {
      tone(220, 0, 0.5, { type: "sawtooth", vol: 0.12, f2: 150 });
      tone(233, 0, 0.5, { type: "square", vol: 0.06, f2: 160 });
    },
    // ---- 殺三國（12-11，使用者指定五種）：sx_ 開頭 ----
    sx_draw() { // 抽卡：紙牌刷過
      noise(0, 0.09, 0.22, 3000);
      noise(0.1, 0.07, 0.16, 3500);
    },
    sx_horse() { // 騎馬：馬蹄 噠噠噠噠
      [0, 0.11, 0.3, 0.41, 0.6, 0.71].forEach((t, i) => {
        noise(t, 0.04, i % 2 ? 0.28 : 0.38, 500);
        tone(i % 2 ? 150 : 120, t, 0.06, { type: "square", vol: 0.08 });
      });
    },
    sx_slash() { // 攻擊（近戰）：揮刀
      noise(0, 0.18, 0.3, 2200);
      tone(900, 0, 0.16, { type: "sawtooth", vol: 0.05, f2: 300 });
    },
    sx_arrow() { // 攻擊（弓）：拉弦＋咻
      tone(180, 0, 0.08, { type: "triangle", vol: 0.2, f2: 90 });
      noise(0.06, 0.32, 0.18, 3500);
    },
    sx_magic() { // 攻擊（扇子）：上滑閃亮
      [523, 784, 1047, 1568].forEach((f, i) => tone(f, i * 0.05, 0.3, { type: "sine", vol: 0.12 }));
    },
    sx_block() { // 防：金屬格擋
      noise(0, 0.06, 0.25, 3000);
      tone(1760, 0.01, 0.3, { type: "triangle", vol: 0.14 });
      tone(2350, 0.03, 0.22, { type: "sine", vol: 0.07 });
    },
    sx_fire() { // 火攻燒到：轟一聲竄起、接著劈啪
      noise(0, 0.5, 0.16, 900);
      noise(0.22, 0.9, 0.5, 120);
      tone(70, 0.22, 0.8, { type: "sawtooth", vol: 0.16, f2: 38 });
      [0.6, 0.74, 0.95, 1.06, 1.3].forEach((t) => noise(t, 0.03, 0.22, 2600));
    },
    sx_hurt() { // 受傷：悶擊
      noise(0, 0.12, 0.45, 200);
      tone(150, 0, 0.22, { type: "square", vol: 0.12, f2: 70 });
    },
    sx_spell() { // 錦囊／技能發動：鑼
      tone(220, 0, 1.1, { type: "triangle", vol: 0.22 });
      tone(331, 0, 0.9, { type: "sine", vol: 0.1 });
      tone(447, 0.01, 0.7, { type: "sine", vol: 0.05 });
    },
    sx_heal() { // 回血
      [659, 784, 988].forEach((f, i) => tone(f, i * 0.09, 0.35, { type: "sine", vol: 0.16 }));
    },
    sx_equip() { // 裝備上身
      noise(0, 0.05, 0.2, 1200);
      tone(330, 0.03, 0.14, { type: "square", vol: 0.08 });
      tone(494, 0.12, 0.2, { type: "square", vol: 0.08 });
    },
    sx_judge() { // 判定翻牌
      noise(0, 0.07, 0.25, 1800);
      tone(740, 0.06, 0.15, { type: "triangle", vol: 0.12 });
    },
    sx_tick() { // 倒數最後 5 秒：木魚一聲
      tone(880, 0, 0.09, { type: "triangle", vol: 0.32 });
      noise(0, 0.02, 0.12, 2200);
    },
    sx_tick_last() { // 倒數最後 1 秒：高一點、長一點
      tone(1320, 0, 0.28, { type: "triangle", vol: 0.36 });
      noise(0, 0.02, 0.12, 2600);
    },
    sx_turn() { // 輪到誰：戰鼓兩聲
      [0, 0.22].forEach((t) => {
        tone(95, t, 0.3, { type: "sine", vol: 0.55, f2: 55 });
        noise(t, 0.05, 0.25, 300);
      });
    },
    sx_dying() { // 瀕死：心跳
      [0, 0.18, 0.75, 0.93].forEach((t) => tone(62, t, 0.16, { type: "sine", vol: 0.5 }));
    },
    sx_death() { // 陣亡：下沉
      tone(330, 0, 1, { type: "sawtooth", vol: 0.1, f2: 70 });
      tone(165, 0.1, 1, { type: "square", vol: 0.06, f2: 50 });
    },
    sx_win() { // 勝利號角
      [392, 523, 659, 784].forEach((f, i) => tone(f, i * 0.16, i === 3 ? 1 : 0.2, { type: "sawtooth", vol: 0.08 }));
      tone(784, 0.48, 1, { type: "triangle", vol: 0.15 });
    },
    sx_toss() { // 擲籤：竹籤落桌＋揭曉
      noise(0, 0.05, 0.3, 1500);
      noise(0.09, 0.04, 0.2, 1500);
      tone(523, 0.2, 0.2, { type: "triangle", vol: 0.16 });
      tone(784, 0.34, 0.4, { type: "triangle", vol: 0.18 });
    },
    sx_pick() { // 選將：咚
      tone(110, 0, 0.35, { type: "sine", vol: 0.5, f2: 70 });
      noise(0, 0.04, 0.2, 400);
    },
    // 頒獎：閃閃
    award() {
      [1319, 1568, 2093].forEach((f, i) => tone(f, i * 0.09, 0.3, { type: "sine", vol: 0.15 }));
    },
  };

  function play(name) {
    if (!on || !SOUNDS[name]) return;
    unlock();
    if (!ctx || ctx.state !== "running") return; // 還沒點過畫面（iPad）就先不出聲
    try {
      SOUNDS[name]();
    } catch (e) {}
  }
  function setOn(v) {
    on = !!v;
    try {
      localStorage.setItem("pg:sfx", on ? "1" : "0");
    } catch (e) {}
    if (on) unlock();
  }

  window.PG = Object.assign(window.PG || {}, {
    sfx: { play, setOn, unlock, get on() { return on; } },
  });
})();
