import { samples } from "./samples.js";

const MAX_VOICES = 96;

// Distinct, loudness-balanced piano voicings.
// Send/EQ sit post-voice so old held notes decay through their original preset.
const PRESETS = {
  grand: {
    trim: 0.49,
    velExp: 1.35,
    velMin: 0.04,
    fMin: 2100,
    fMax: 16500,
    fQ: 0.55,
    keyTrack: 0.35,
    damp: 0.72,
    dampTime: 0.8,
    attack: 0.0025,
    release: 0.24,
    width: 0.42,
    detune: 0,
    room: 0.24,
    hall: 0.14,
    hp: 26,
    low: [110, 1.0],
    mid: [420, -1.2, 0.9],
    pres: [3000, 0.8, 0.8],
    high: [7800, -0.5],
  },
  concert: {
    trim: 0.39,
    velExp: 1.5,
    velMin: 0.03,
    fMin: 2400,
    fMax: 19000,
    fQ: 0.5,
    keyTrack: 0.4,
    damp: 0.78,
    dampTime: 1.0,
    attack: 0.003,
    release: 0.36,
    width: 0.62,
    detune: 0,
    room: 0.12,
    hall: 0.38,
    hp: 24,
    low: [95, 2.6],
    mid: [380, -1.8, 0.85],
    pres: [3400, 1.6, 0.75],
    high: [9000, 1.8],
  },
  modern: {
    trim: 0.35,
    velExp: 1.15,
    velMin: 0.09,
    fMin: 3400,
    fMax: 20000,
    fQ: 0.65,
    keyTrack: 0.45,
    damp: 0.85,
    dampTime: 0.65,
    attack: 0.0015,
    release: 0.17,
    width: 0.5,
    detune: 0,
    room: 0.19,
    hall: 0.05,
    hp: 42,
    low: [120, -1.4],
    mid: [950, 1.5, 0.9],
    pres: [4200, 3.4, 0.95],
    high: [8500, 2.4],
  },
  upright: {
    trim: 0.32,
    velExp: 1.28,
    velMin: 0.06,
    fMin: 1250,
    fMax: 6800,
    fQ: 0.7,
    keyTrack: 0.3,
    damp: 0.68,
    dampTime: 0.55,
    attack: 0.0045,
    release: 0.21,
    width: 0.22,
    detune: 4.5,
    room: 0.18,
    hall: 0.02,
    hp: 58,
    low: [150, 2.0],
    mid: [580, 3.2, 1.05],
    pres: [2600, -2.2, 0.8],
    high: [5200, -4.5],
  },
  felt: {
    trim: 0.41,
    velExp: 1.55,
    velMin: 0.03,
    fMin: 620,
    fMax: 2900,
    fQ: 0.48,
    keyTrack: 0.28,
    damp: 0.62,
    dampTime: 0.7,
    attack: 0.011,
    release: 0.42,
    width: 0.18,
    detune: 1.8,
    room: 0.28,
    hall: 0.18,
    hp: 34,
    low: [165, 3.8],
    mid: [320, 1.8, 0.75],
    pres: [1900, -4.5, 0.7],
    high: [3600, -7.5],
  },
};

let ctx,
  master,
  muted = false,
  roomSend,
  hallSend,
  ready,
  bank = [],
  activeId = "grand",
  seq = 0;
const busses = new Map(),
  voices = new Set();

const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);

function rng(seed) {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Procedural decorrelated stereo room/hall impulse response with progressive damping.
function makeImpulse(
  seconds,
  preDelay,
  decay,
  dampHz,
  hpHz,
  reflections,
  seed,
) {
  const sr = ctx.sampleRate,
    len = Math.max(1, Math.floor(sr * seconds)),
    pre = Math.floor(sr * preDelay),
    buf = ctx.createBuffer(2, len, sr),
    rand = rng(seed),
    hpA = Math.exp((-2 * Math.PI * hpHz) / sr),
    fadeIn = Math.floor(sr * 0.015),
    fadeOutStart = Math.floor(len * 0.9);
  let sumSq = 0;
  for (let ch = 0; ch < 2; ch++) {
    const data = buf.getChannelData(ch);
    // Early reflections give immediate woody/hall spatial cues.
    for (let i = 0; i < reflections.length; i++) {
      const [tMs, amp] = reflections[i],
        jitter = (ch ? 1 : -1) * (1.2 + rand() * 1.8),
        idx = Math.floor(pre + ((tMs + jitter) * sr) / 1000);
      if (idx >= 0 && idx < len) data[idx] += amp * (ch ^ (i & 1) ? 0.85 : 1);
    }
    let lp = 0,
      hp = 0,
      prev = 0;
    for (let i = pre; i < len; i++) {
      const u = (i - pre) / (len - pre),
        env =
          Math.exp(-u * decay) *
          Math.min(1, (i - pre) / fadeIn) *
          (i > fadeOutStart ? (len - i) / (len - fadeOutStart) : 1);
      const white = rand() * 2 - 1;
      const cut = dampHz * (1 - 0.72 * u),
        lpA = Math.exp((-2 * Math.PI * cut) / sr);
      lp = lp * lpA + white * (1 - lpA);
      hp = hpA * (hp + lp - prev);
      prev = lp;
      data[i] += hp * env * 0.65;
    }
    for (let i = 0; i < len; i++) sumSq += data[i] * data[i];
  }
  const scale = sumSq > 0 ? 0.9 / Math.sqrt(sumSq / 2) : 0;
  for (let ch = 0; ch < 2; ch++) {
    const data = buf.getChannelData(ch);
    for (let i = 0; i < len; i++) data[i] *= scale;
  }
  return buf;
}

function makeReverb(impulse) {
  const send = ctx.createGain(),
    conv = ctx.createConvolver();
  conv.normalize = false;
  conv.buffer = impulse;
  send.connect(conv).connect(master);
  return send;
}

function ensure() {
  if (ctx) return ctx;
  ctx = new AudioContext({ latencyHint: "interactive" });
  master = ctx.createGain();
  master.gain.value = 0.95;

  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -16;
  comp.knee.value = 14;
  comp.ratio.value = 2.2;
  comp.attack.value = 0.018;
  comp.release.value = 0.22;

  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -4;
  limiter.knee.value = 0;
  limiter.ratio.value = 20;
  limiter.attack.value = 0.001;
  limiter.release.value = 0.06;

  const out = ctx.createGain();
  out.gain.value = 0.95;

  // Catch sub-millisecond peaks before the compressor has time to react.
  const ceiling = ctx.createWaveShaper();
  ceiling.curve = Float32Array.from({ length: 4097 }, (_, i) => {
    const x = i / 2048 - 1;
    return Math.abs(x) < 0.8
      ? x
      : Math.sign(x) * (0.8 + 0.18 * Math.tanh((Math.abs(x) - 0.8) / 0.18));
  });
  master
    .connect(comp)
    .connect(limiter)
    .connect(out)
    .connect(ceiling)
    .connect(ctx.destination);

  roomSend = makeReverb(
    makeImpulse(
      1.05,
      0.004,
      6.4,
      6200,
      90,
      [
        [5, 0.55],
        [9, -0.45],
        [14, 0.4],
        [20, -0.32],
        [27, 0.25],
        [36, -0.18],
        [47, 0.12],
      ],
      0x2f1a5d,
    ),
  );
  hallSend = makeReverb(
    makeImpulse(
      2.6,
      0.018,
      5.8,
      4600,
      110,
      [
        [8, 0.5],
        [16, -0.44],
        [26, 0.38],
        [37, -0.32],
        [51, 0.26],
        [66, -0.22],
        [84, 0.16],
        [104, -0.12],
      ],
      0x7c3e91,
    ),
  );
  return ctx;
}

function biquad(type, freq, gain = 0, q = 0.7) {
  const f = ctx.createBiquadFilter();
  f.type = type;
  f.frequency.value = clamp(freq, 20, Math.min(20000, ctx.sampleRate * 0.45));
  f.gain.value = gain;
  f.Q.value = q;
  return f;
}

function getBus(id) {
  let input = busses.get(id);
  if (input) return input;
  const p = PRESETS[id];
  input = ctx.createGain();
  input.gain.value = p.trim;
  const hp = biquad("highpass", p.hp, 0, 0.7),
    low = biquad("lowshelf", p.low[0], p.low[1]),
    mid = biquad("peaking", p.mid[0], p.mid[1], p.mid[2]),
    pres = biquad("peaking", p.pres[0], p.pres[1], p.pres[2]),
    high = biquad("highshelf", p.high[0], p.high[1]);
  input.connect(hp).connect(low).connect(mid).connect(pres).connect(high);
  high.connect(master);

  const rGain = ctx.createGain();
  rGain.gain.value = p.room;
  high.connect(rGain).connect(roomSend);

  const hGain = ctx.createGain();
  hGain.gain.value = p.hall;
  high.connect(hGain).connect(hallSend);

  busses.set(id, input);
  return input;
}

function toBuffer(b64) {
  const bin = atob(b64),
    bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes.buffer;
}

function nearest(pitch) {
  let best = bank[0],
    diff = Math.abs(best.pitch - pitch);
  for (let i = 1; i < bank.length; i++) {
    const d = Math.abs(bank[i].pitch - pitch);
    if (d < diff) {
      diff = d;
      best = bank[i];
    }
  }
  return best;
}

function cleanupVoice(v) {
  v.dead = true;
  voices.delete(v);
  v.src.disconnect();
  v.filter.disconnect();
  v.gain.disconnect();
  v.pan.disconnect();
}

function stopVoice(v, now, tau) {
  if (v.dead) return;
  if (v.start > now) {
    cleanupVoice(v);
    try {
      v.src.stop(now);
    } catch {}
    return;
  }
  v.dead = true;
  voices.delete(v);
  const g = v.gain.gain;
  if (g.cancelAndHoldAtTime) g.cancelAndHoldAtTime(now);
  else {
    g.cancelScheduledValues(now);
    g.setValueAtTime(g.value, now);
  }
  g.setTargetAtTime(0, now, tau);
  try {
    v.src.stop(now + tau * 6.5);
  } catch {}
}

function stealVoice(now) {
  let victim = null,
    victimReleasing = false;
  for (const v of voices) {
    const releasing = v.end <= now;
    if (
      !victim ||
      (releasing && !victimReleasing) ||
      (releasing === victimReleasing && v.seq < victim.seq)
    ) {
      victim = v;
      victimReleasing = releasing;
    }
  }
  if (victim) stopVoice(victim, now, 0.004);
}

export function unlock() {
  ensure();
  if (ctx.state === "suspended") ctx.resume();
  return ctx.currentTime;
}

export function prepare() {
  if (ready) return ready;
  ensure();
  ready = (async () => {
    const entries = Object.entries(samples)
      .map(([p, b64]) => [Number(p), b64])
      .filter(
        ([p, b64]) =>
          Number.isFinite(p) && typeof b64 === "string" && b64.length,
      )
      .sort((a, b) => a[0] - b[0]);
    const decoded = [];
    for (let i = 0; i < entries.length; i += 2) {
      const batch = entries.slice(i, i + 2);
      const result = await Promise.all(
        batch.map(async ([pitch, b64]) => ({
          pitch,
          buffer: await ctx.decodeAudioData(toBuffer(b64)),
        })),
      );
      decoded.push(...result);
      if (i + 2 < entries.length) await new Promise((r) => setTimeout(r, 0));
    }
    bank = decoded;
  })().catch((err) => {
    ready = null;
    throw err;
  });
  return ready;
}

export function setPreset(id) {
  if (PRESETS[id]) activeId = id;
}

export function silence() {
  if (!ctx) return;
  const now = ctx.currentTime;
  muted = true;
  master.gain.setTargetAtTime(0, now, 0.045);
  for (const v of [...voices]) stopVoice(v, now, 0.008);
}

export function tone(
  pitch,
  velocity = 85,
  length = 0.28,
  at = unlock(),
  offset = 0,
) {
  if (!bank.length || velocity <= 0) return;
  ensure();
  const now = ctx.currentTime,
    when = Math.max(now, at),
    dur = Math.max(length, 0.012),
    off = Math.max(0, offset),
    p = PRESETS[activeId],
    s = nearest(pitch),
    cents = p.detune ? Math.sin(pitch * 12.9898) * p.detune : 0,
    rate = 2 ** ((pitch - s.pitch + cents / 100) / 12),
    sampleOffset = off * rate,
    maxPlay = (s.buffer.duration - sampleOffset) / rate;
  if (maxPlay <= 0.008) return;

  if (muted) {
    master.gain.setTargetAtTime(0.95, now, 0.003);
    muted = false;
  }
  if (voices.size >= MAX_VOICES) stealVoice(now);

  const vel = clamp(velocity, 1, 127) / 127,
    peak = p.velMin + (1 - p.velMin) * vel ** p.velExp,
    maxFreq = Math.min(20000, ctx.sampleRate * 0.45),
    track = 2 ** (((pitch - 60) / 48) * p.keyTrack),
    openCut = clamp(
      p.fMin * (p.fMax / p.fMin) ** (vel ** 0.85) * track,
      120,
      maxFreq,
    ),
    sustainCut = Math.max(120, openCut * p.damp);

  const src = ctx.createBufferSource();
  src.buffer = s.buffer;
  src.playbackRate.value = rate;

  const filter = ctx.createBiquadFilter();
  filter.type = "lowpass";
  filter.Q.value = p.fQ;
  if (off > 0) {
    filter.frequency.value =
      sustainCut +
      (openCut - sustainCut) * Math.exp(-off / (p.dampTime * 0.45));
  } else {
    filter.frequency.setValueAtTime(openCut, when);
    filter.frequency.exponentialRampToValueAtTime(
      sustainCut,
      when + p.dampTime,
    );
  }

  const gain = ctx.createGain();
  const pan = ctx.createStereoPanner();
  pan.pan.value = clamp(((pitch - 60) / 48) * p.width, -p.width, p.width);

  src.connect(filter).connect(gain).connect(pan).connect(getBus(activeId));

  const end = when + dur,
    atk = off > 0 ? Math.min(0.01, dur * 0.5) : Math.min(p.attack, dur * 0.5),
    releaseEnd = end + p.release,
    stopAt = Math.min(releaseEnd + 0.02, when + maxPlay),
    g = gain.gain;

  g.setValueAtTime(0, when);
  g.linearRampToValueAtTime(peak, when + atk);
  if (stopAt > releaseEnd + 0.002) {
    g.setValueAtTime(peak, end);
    g.exponentialRampToValueAtTime(0.0001, releaseEnd);
    g.linearRampToValueAtTime(0, stopAt);
  } else {
    const fadeStart = Math.max(when + atk, stopAt - 0.04);
    g.setValueAtTime(peak, fadeStart);
    g.linearRampToValueAtTime(0, stopAt);
  }

  const voice = {
    src,
    filter,
    gain,
    pan,
    start: when,
    end,
    seq: ++seq,
    dead: false,
  };
  voices.add(voice);
  src.onended = () => cleanupVoice(voice);

  src.start(when, sampleOffset);
  src.stop(stopAt);
}
