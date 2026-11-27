// Engine, wind and cockpit sounds synthesised with WebAudio, no sound files. Each engine kind
// has its own voice: a piston's firing buzz, a turboprop's blade-pass drone and compressor
// whine, a jet's filtered roar and fan whine. Wind rises with airspeed; a stall horn, gate and
// landing chimes, gear motor, impact, gun, missile, lock tone, hits and kills are one-shots.
// Starts on the first key or click. It reads core state and plays it, like the rest of render/.
export function createAudio() {
  let ctx = null;
  let master = null;
  let muted = false;
  let voice = null;
  let wind = null;
  let horn = null;
  let noiseBuffer = null;
  let kind = 'prop';

  function makeNoise() {
    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    let brown = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      brown = (brown + 0.02 * white) / 1.02;
      d[i] = white * 0.5 + brown * 3;
    }
    return buf;
  }

  function noiseSource() {
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer;
    src.loop = true;
    src.start();
    return src;
  }

  function osc(type, freq) {
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.value = freq;
    o.start();
    return o;
  }

  function buildVoice() {
    if (voice) voice.out.disconnect();
    const out = ctx.createGain();
    out.gain.value = 0;
    out.connect(master);
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 600;
    filter.connect(out);
    const v = { out, filter, parts: [] };
    if (kind === 'jet') {
      const roar = noiseSource();
      const band = ctx.createBiquadFilter();
      band.type = 'bandpass';
      band.Q.value = 0.6;
      roar.connect(band).connect(filter);
      const whine = osc('sine', 3000);
      const wg = ctx.createGain();
      wg.gain.value = 0.04;
      whine.connect(wg).connect(out);
      Object.assign(v, { band, whine, wg });
    } else {
      const a = osc('sawtooth', 60);
      const b = osc(kind === 'turboprop' ? 'triangle' : 'square', 30);
      const bg = ctx.createGain();
      bg.gain.value = 0.5;
      a.connect(filter);
      b.connect(bg).connect(filter);
      Object.assign(v, { a, b });
      if (kind === 'turboprop') {
        const whine = osc('sine', 2400);
        const wg = ctx.createGain();
        wg.gain.value = 0.03;
        whine.connect(wg).connect(out);
        Object.assign(v, { whine, wg });
      }
    }
    voice = v;
  }

  function start() {
    if (ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = muted ? 0 : 0.6;
    master.connect(ctx.destination);
    noiseBuffer = makeNoise();
    const src = noiseSource();
    const band = ctx.createBiquadFilter();
    band.type = 'bandpass';
    band.frequency.value = 700;
    band.Q.value = 0.5;
    const g = ctx.createGain();
    g.gain.value = 0;
    src.connect(band).connect(g).connect(master);
    wind = { band, g };
    const h = osc('square', 420);
    const hg = ctx.createGain();
    hg.gain.value = 0;
    h.connect(hg).connect(master);
    horn = hg;
    buildVoice();
  }

  function blip(freqs, dur = 0.12, type = 'sine', gain = 0.15) {
    if (!ctx) return;
    freqs.forEach((f, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = type;
      o.frequency.value = f;
      const t0 = ctx.currentTime + i * dur;
      g.gain.setValueAtTime(0, t0);
      g.gain.linearRampToValueAtTime(gain, t0 + 0.01);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + dur * 1.6);
      o.connect(g).connect(master);
      o.start(t0);
      o.stop(t0 + dur * 2);
    });
  }

  function thump(dur, cutoff, gain) {
    if (!ctx) return;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = cutoff;
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + dur);
    src.connect(f).connect(g).connect(master);
    src.start();
    src.stop(ctx.currentTime + dur);
  }

  return {
    start,
    setEngineKind(k) {
      kind = k;
      if (ctx) buildVoice();
    },
    toggleMute() {
      muted = !muted;
      if (master) master.gain.value = muted ? 0 : 0.6;
      return muted;
    },
    get muted() {
      return muted;
    },
    // Called every frame with the flight state.
    update(f, inside) {
      if (!ctx || !voice) return;
      const t = ctx.currentTime;
      const smooth = 0.08;
      const level = inside ? 0.75 : 1;
      if (kind === 'jet') {
        voice.band.frequency.setTargetAtTime(300 + 1400 * f.n1, t, smooth);
        voice.filter.frequency.setTargetAtTime(800 + 3000 * f.n1, t, smooth);
        voice.whine.frequency.setTargetAtTime(1800 + 4200 * f.n1, t, smooth);
        voice.wg.gain.setTargetAtTime(0.03 * f.n1 * level, t, smooth);
        voice.out.gain.setTargetAtTime((0.05 + 0.35 * f.n1 * f.n1) * level, t, smooth);
      } else {
        const e = f.engine;
        const fire = kind === 'turboprop' ? (f.rpm / 60) * 6 : (f.rpm / 60) * 3;
        voice.a.frequency.setTargetAtTime(Math.max(fire, 8), t, smooth);
        voice.b.frequency.setTargetAtTime(Math.max(fire / 2, 4), t, smooth);
        voice.filter.frequency.setTargetAtTime(250 + 1800 * f.throttle, t, smooth);
        const on = f.rpm > 100 ? 1 : 0;
        voice.out.gain.setTargetAtTime((0.05 + 0.16 * (f.rpm / e.max)) * on * level, t, smooth);
        if (voice.whine) {
          voice.whine.frequency.setTargetAtTime(2000 + 2500 * f.n1, t, smooth);
          voice.wg.gain.setTargetAtTime(0.025 * on * level, t, smooth);
        }
      }
      const v = f.airspeed;
      wind.band.frequency.setTargetAtTime(400 + v * 8, t, 0.2);
      wind.g.gain.setTargetAtTime(Math.min(0.4, (v * v) / 60000) * (inside ? 0.5 : 1), t, 0.2);
      horn.gain.setTargetAtTime(f.stallWarning && Math.floor(t * 4) % 2 === 0 ? 0.05 : 0, t, 0.01);
    },
    event(e) {
      if (!ctx) return;
      if (e.type === 'gate') blip([660, 880, 1320], 0.09);
      else if (e.type === 'mission') blip([523, 659, 784, 1046], 0.12, 'triangle', 0.12);
      else if (e.type === 'touchdown') thump(0.35, 220, e.sink > 3 ? 0.9 : 0.4);
      else if (e.type === 'crash') thump(2.2, 900, 1.2);
      else if (e.type === 'gear') thump(1.2, 160, 0.15);
      else if (e.type === 'warning') blip([880, 880], 0.08, 'square', 0.06);
      else if (e.type === 'gun') thump(0.07, 2600, 0.1);
      else if (e.type === 'missileAway') thump(0.9, 1400, 0.35);
      else if (e.type === 'kill') thump(1.6, 600, 1.0);
      else if (e.type === 'playerHit') thump(0.2, 3000, 0.5);
      else if (e.type === 'lock') blip([1200, 1600], 0.05, 'square', 0.05);
    },
  };
}
