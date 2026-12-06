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
