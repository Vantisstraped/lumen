// Fast export: decodes the source videos with the graphics card, draws each frame with
// the normal engine (so it looks exactly like the preview), encodes with the graphics
// card and writes the file directly. Not tied to real time, so it runs as fast as the
// hardware allows. Falls back to the real-time recorder when something isn't supported.
import * as MB from './vendor/mediabunny.min.js';
import { api } from './api.js';
import { RATIOS, propAt } from './state.js';

const RATE = 48000;
const SEG = 30; // audio is mixed in 30-second pieces to keep memory low

const isActive = (c, t) => t >= c.start && t < c.start + c.dur;
const speedOf = (c) => c.speed || 1;
const srcAt = (c, t) => c.in + (t - c.start) * speedOf(c);
const srcEnd = (c) => c.in + c.dur * speedOf(c);
const clamp01 = (v) => Math.max(0, Math.min(1, v));
function fadeAt(c, t) {
  let f = 1;
  if (c.fadeIn > 0) f = Math.min(f, (t - c.start) / c.fadeIn);
  if (c.fadeOut > 0) f = Math.min(f, (c.start + c.dur - t) / c.fadeOut);
  return clamp01(f);
}

const CODECS = { mp4: { video: 'avc', audio: 'aac' }, webm: { video: 'vp9', audio: 'opus' }, audio: { video: null, audio: 'aac' } };

function soundingClips(p) {
  const ts = (id) => p.trackState?.[id] || {};
  return p.clips.filter((c) => (c.type === 'video' || c.type === 'audio') && !ts(c.track).muted &&
    (c.keys?.volume?.length || (c.volume ?? 1) > 0));
}

// Can this project be exported the fast way? Returns null if yes, else the reason.
export async function fastExportBlocker(p, fmt, res, fps) {
  if (typeof VideoEncoder === 'undefined' || typeof AudioEncoder === 'undefined') return 'This computer’s browser engine has no hardware encoder';
  const codecs = CODECS[fmt];
  if (!codecs) return 'Unknown format';
  if (soundingClips(p).some((c) => speedOf(c) !== 1)) return 'Clips with changed speed play their sound with the real-time export';
  if (codecs.video) {
    const { w, h } = outSize(p, res);
    if (!(await MB.canEncodeVideo(codecs.video, { width: w, height: h, bitrate: 8e6 }))) return 'Your graphics card can’t encode this format at this size';
  }
  if (!(await MB.canEncodeAudio(codecs.audio, { numberOfChannels: 2, sampleRate: RATE }))) return 'Audio encoder not available';
  return null;
}

// Same size the engine renders at for this resolution.
function outSize(p, res) {
  const r = RATIOS[p.ratio] || RATIOS['16:9'];
  const k = res / 1080;
  return { w: Math.round((r.w * k) / 2) * 2, h: Math.round((r.h * k) / 2) * 2 };
}

// opts: { fmt: 'mp4'|'webm'|'audio', res, fps, q }; onProgress(0..1); isCancelled() -> bool.
export async function fastExport({ eng, opts, handle, onProgress, isCancelled }) {
  const p = eng.project;
  const dur = eng.duration;
  const fps = opts.fps;
  const codecs = CODECS[opts.fmt];
  const W = eng.canvas.width, H = eng.canvas.height;
  const inputs = new Map(); // mediaId -> Input
  const inputFor = (m) => {
    if (!inputs.has(m.id)) inputs.set(m.id, new MB.Input({ source: new MB.UrlSource(api.mediaUrl(m.path)), formats: MB.ALL_FORMATS }));
    return inputs.get(m.id);
  };
  const media = (id) => p.media.find((m) => m.id === id);

  const writable = new WritableStream({
    write: (chunk) => api.exportChunk(handle, chunk.data, chunk.position),
  });
  const output = new MB.Output({
    format: opts.fmt === 'webm' ? new MB.WebMOutputFormat() : new MB.Mp4OutputFormat({ fastStart: false }),
    target: new MB.StreamTarget(writable, { chunked: true }),
  });

  let videoSource = null;
  if (codecs.video) {
    const bitrate = Math.round(W * H * fps * 0.25 * (opts.q || 1));
    videoSource = new MB.CanvasSource(eng.canvas, {
      codec: codecs.video, bitrate, keyFrameInterval: 2, hardwareAcceleration: 'prefer-hardware', latencyMode: 'quality',
    });
    output.addVideoTrack(videoSource, { frameRate: fps });
  }
  const audioSource = new MB.AudioBufferSource({ codec: codecs.audio, bitrate: 192_000 });
  output.addAudioTrack(audioSource);
  await output.start();

  const sinks = []; // things to clean up
  try {
    if (codecs.video) await renderVideo();
    await renderAudio();
    if (isCancelled()) { await output.cancel(); return { cancelled: true }; }
    await output.finalize();
    return { cancelled: false };
  } catch (err) {
    await output.cancel().catch(() => {});
    throw err;
  } finally {
    eng.frames = null;
    for (const i of inputs.values()) i.dispose?.();
  }

  // ---------- video ----------
  async function renderVideo() {
    const n = Math.max(1, Math.ceil(dur * fps - 1e-6));
    const hidden = (track) => p.trackState?.[track]?.hidden;
    // Which video frame each clip needs at each output frame, in order.
    const plan = new Map(); // clipId -> [{ i, ts }]
    const need = (c, i, ts) => { if (!plan.has(c.id)) plan.set(c.id, []); plan.get(c.id).push({ i, ts }); };
    for (let i = 0; i < n; i++) {
      const t = Math.min(i / fps, dur - 0.001);
      const tr = eng._transitionAt(t);
      for (const c of p.clips) {
        if (c.type !== 'video' || hidden(c.track)) continue;
        if (isActive(c, t)) need(c, i, srcAt(c, t));
      }
      if (tr && tr.a.type === 'video' && !hidden(tr.a.track)) need(tr.a, i, Math.max(tr.a.in, srcEnd(tr.a) - 0.05));
    }
    // One decoder per clip, fed the exact source times it needs.
    const streams = new Map(); // clipId -> { list, k, it, cur }
    for (const [id, list] of plan) {
      const c = p.clips.find((x) => x.id === id);
      const m = media(c.mediaId);
      if (!m) continue;
      const track = await inputFor(m).getPrimaryVideoTrack();
      if (!track || !(await track.canDecode())) throw new Error(`Can’t decode “${m.name}” on this computer`);
      const sink = new MB.VideoSampleSink(track);
      streams.set(id, { list, k: 0, it: sink.samplesAtTimestamps(list.map((x) => x.ts)), cur: null });
    }
    // Images must be loaded before drawing.
    await Promise.all(p.clips.filter((c) => c.type === 'image').map((c) => {
      const m = media(c.mediaId);
      if (!m) return null;
      const img = eng._image(m);
      return img.complete ? null : img.decode().catch(() => {});
    }));
    await document.fonts?.ready;

    eng.frames = new Map();
    for (let i = 0; i < n; i++) {
      if (isCancelled()) return;
      for (const [id, s] of streams) {
        if (s.k < s.list.length && s.list[s.k].i === i) {
          const { value } = await s.it.next();
          s.k++;
          if (s.cur && s.cur !== value) s.cur.close();
          s.cur = value || null;
          if (s.cur) eng.frames.set(id, { src: s.cur.toCanvasImageSource(), w: s.cur.displayWidth, h: s.cur.displayHeight });
          else eng.frames.delete(id);
        } else {
          eng.frames.delete(id); // not on screen this frame
        }
      }
      eng.time = Math.min(i / fps, dur - 0.001);
      eng.render();
      await videoSource.add(i / fps, 1 / fps);
      if (i % 15 === 0) onProgress((i / n) * 0.85);
    }
    for (const s of streams.values()) { s.cur?.close(); await s.it.return?.(); }
    videoSource.close?.();
  }

  // ---------- audio ----------
  async function renderAudio() {
    const clips = soundingClips(p);
    const tracks = new Map(); // mediaId -> InputAudioTrack | null
    for (const c of clips) {
      const m = media(c.mediaId);
      if (!m || tracks.has(m.id)) continue;
      const tr = await inputFor(m).getPrimaryAudioTrack().catch(() => null);
      tracks.set(m.id, tr && (await tr.canDecode()) ? tr : null);
    }
    const base = codecs.video ? 0.85 : 0;
    for (let s0 = 0; s0 < dur - 1e-6; s0 += SEG) {
      if (isCancelled()) return;
      const s1 = Math.min(dur, s0 + SEG);
      const len = Math.max(1, Math.round((s1 - s0) * RATE));
      const ctx = new OfflineAudioContext(2, len, RATE);
      for (const c of clips) {
        const a = Math.max(c.start, s0), b = Math.min(c.start + c.dur, s1);
        if (b <= a) continue;
        const tr = tracks.get(c.mediaId);
        if (!tr) continue;
        // Volume (keyframes, fades) as a smooth curve over this piece.
        const gain = ctx.createGain();
        const steps = Math.max(2, Math.ceil((b - a) * 500));
        const curve = new Float32Array(steps);
        for (let k = 0; k < steps; k++) {
          const t = a + ((b - a) * k) / (steps - 1);
          curve[k] = Math.max(0, (propAt(c, 'volume', t) ?? 1) * fadeAt(c, Math.min(t, c.start + c.dur - 1e-4)));
        }
        gain.gain.setValueAtTime(curve[0], 0);
        gain.gain.setValueCurveAtTime(curve, a - s0, b - a);
        gain.connect(ctx.destination);
        const srcA = c.in + (a - c.start), srcB = c.in + (b - c.start);
        const sink = new MB.AudioBufferSink(tr);
        for await (const wb of sink.buffers(Math.max(0, srcA - 0.2), srcB)) {
          const from = Math.max(wb.timestamp, srcA), to = Math.min(wb.timestamp + wb.duration, srcB);
          if (to <= from) continue;
          let when = c.start + (from - c.in) - s0, offset = from - wb.timestamp, length = to - from;
          if (when < 0) { offset -= when; length += when; when = 0; }
          if (length <= 0) continue;
          const node = ctx.createBufferSource();
          node.buffer = wb.buffer;
          node.connect(gain);
          node.start(when, offset, length);
        }
      }
      const mixed = await ctx.startRendering();
      await audioSource.add(mixed);
      onProgress(base + (1 - base) * (s1 / dur));
    }
    audioSource.close?.();
  }
}
