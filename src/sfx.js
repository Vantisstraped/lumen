// Built-in sound effects, synthesized on the fly (no files, no licensing).
// Each one renders to a small WAV data URL that is stored in the project.
const RATE = 22050;

function noiseBuffer(ctx, seconds) {
  const buf = ctx.createBuffer(1, Math.ceil(seconds * RATE), RATE);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return buf;
}

function env(param, t0, attack, hold, release, peak = 1) {
  param.setValueAtTime(0.0001, t0);
  param.exponentialRampToValueAtTime(peak, t0 + attack);
  param.setValueAtTime(peak, t0 + attack + hold);
  param.exponentialRampToValueAtTime(0.0001, t0 + attack + hold + release);
}

function tone(ctx, type, f0, f1, start, len, peak = 0.6, attack = 0.005) {
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(f0, start);
  if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, start + len);
  env(g.gain, start, attack, 0, len - attack, peak);
  o.connect(g).connect(ctx.destination);
  o.start(start);
  o.stop(start + len + 0.05);
}

function noise(ctx, start, len, filterType, f0, f1, peak = 0.6, attack = 0.01, q = 1) {
  const s = ctx.createBufferSource();
  s.buffer = noiseBuffer(ctx, len + 0.1);
  const f = ctx.createBiquadFilter();
  f.type = filterType;
  f.Q.value = q;
  f.frequency.setValueAtTime(f0, start);
  f.frequency.exponentialRampToValueAtTime(f1, start + len);
  const g = ctx.createGain();
  env(g.gain, start, attack, 0, len - attack, peak);
  s.connect(f).connect(g).connect(ctx.destination);
  s.start(start);
}

export const SFX = [
  { id: 'pop', name: 'Pop', len: 0.25, build: (c) => tone(c, 'sine', 900, 180, 0, 0.12, 0.8) },
  { id: 'click', name: 'Click', len: 0.1, build: (c) => noise(c, 0, 0.03, 'highpass', 2000, 4000, 0.8, 0.001) },
  { id: 'whoosh', name: 'Whoosh', len: 0.8, build: (c) => noise(c, 0, 0.7, 'bandpass', 300, 3500, 0.9, 0.25, 2) },
  { id: 'swipe', name: 'Swipe', len: 0.35, build: (c) => noise(c, 0, 0.25, 'highpass', 1500, 6000, 0.6, 0.05) },
  {
    id: 'ding', name: 'Ding', len: 1.4, build: (c) => {
      tone(c, 'sine', 1320, 1320, 0, 1.3, 0.5);
      tone(c, 'sine', 2640, 2640, 0, 0.8, 0.15);
    },
  },
  {
    id: 'coin', name: 'Coin', len: 0.5, build: (c) => {
      tone(c, 'square', 988, 988, 0, 0.08, 0.25);
      tone(c, 'square', 1319, 1319, 0.08, 0.35, 0.25);
    },
  },
  {
    id: 'boom', name: 'Boom', len: 1.6, build: (c) => {
      tone(c, 'sine', 90, 35, 0, 1.4, 1);
      noise(c, 0, 0.8, 'lowpass', 800, 60, 0.6, 0.005);
    },
  },
  { id: 'drop', name: 'Bass drop', len: 1.4, build: (c) => tone(c, 'sawtooth', 160, 40, 0, 1.3, 0.5, 0.02) },
  {
    id: 'rise', name: 'Riser', len: 2, build: (c) => {
      tone(c, 'sawtooth', 180, 1400, 0, 1.9, 0.25, 1.6);
      noise(c, 0, 1.9, 'bandpass', 400, 6000, 0.4, 1.6, 3);
    },
  },
  {
    id: 'wrong', name: 'Wrong buzzer', len: 0.7, build: (c) => {
      tone(c, 'square', 150, 140, 0, 0.6, 0.3, 0.01);
      tone(c, 'square', 155, 145, 0, 0.6, 0.2, 0.01);
    },
  },
  {
    id: 'success', name: 'Success', len: 0.9, build: (c) => {
      [523, 659, 784, 1047].forEach((f, i) => tone(c, 'triangle', f, f, i * 0.09, 0.5, 0.35));
    },
  },
  {
    // Censor bleep: a flat 1 kHz tone, long enough to trim to any word.
    id: 'bleep', name: 'Bleep', len: 3, build: (c) => {
      const o = c.createOscillator(), g = c.createGain();
      o.frequency.value = 1000;
      g.gain.setValueAtTime(0, 0);
      g.gain.linearRampToValueAtTime(0.22, 0.004);
      g.gain.setValueAtTime(0.22, 2.99);
      g.gain.linearRampToValueAtTime(0, 3);
      o.connect(g).connect(c.destination);
      o.start(0); o.stop(3);
    },
  },
  {
    id: 'tick', name: 'Clock tick', len: 1, build: (c) => {
      [0, 0.5].forEach((s) => noise(c, s, 0.03, 'bandpass', 3000, 3000, 0.9, 0.001, 8));
    },
  },
];

function encodeWav(buffer) {
  const data = buffer.getChannelData(0);
  const out = new DataView(new ArrayBuffer(44 + data.length * 2));
  const str = (o, s) => [...s].forEach((ch, i) => out.setUint8(o + i, ch.charCodeAt(0)));
  str(0, 'RIFF'); out.setUint32(4, 36 + data.length * 2, true); str(8, 'WAVE');
  str(12, 'fmt '); out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, 1, true);
  out.setUint32(24, RATE, true); out.setUint32(28, RATE * 2, true); out.setUint16(32, 2, true); out.setUint16(34, 16, true);
  str(36, 'data'); out.setUint32(40, data.length * 2, true);
  for (let i = 0; i < data.length; i++) out.setInt16(44 + i * 2, Math.max(-1, Math.min(1, data[i])) * 0x7fff, true);
  let bin = '';
  const bytes = new Uint8Array(out.buffer);
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:audio/wav;base64,${btoa(bin)}`;
}

const cache = new Map();
export async function renderSfx(id) {
  if (cache.has(id)) return cache.get(id);
  const s = SFX.find((x) => x.id === id);
  const ctx = new OfflineAudioContext(1, Math.ceil(s.len * RATE), RATE);
  s.build(ctx);
  const url = encodeWav(await ctx.startRendering());
  cache.set(id, url);
  return url;
}

// Play a quick preview through the speakers.
export async function previewSfx(id) {
  const a = new Audio(await renderSfx(id));
  a.play().catch(() => {});
}
