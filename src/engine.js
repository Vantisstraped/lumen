// Playback + rendering. Everything is drawn onto one canvas, which is used for
// both the preview and the export, so what you see is exactly what you get.
import { api } from './api.js';
import { RATIOS, DRAW_ORDER, FONTS, prevMainClip, propAt } from './state.js';

export const SHAPES = {
  rect: 'Rectangle', circle: 'Circle', triangle: 'Triangle', star: 'Star', heart: 'Heart',
  diamond: 'Diamond', hexagon: 'Hexagon', arrow: 'Arrow', line: 'Line',
};
export const MASKS = { none: 'None', rounded: 'Rounded', circle: 'Circle', heart: 'Heart', star: 'Star', triangle: 'Triangle', diamond: 'Diamond', hexagon: 'Hexagon' };
export const BLENDS = {
  normal: 'Normal', multiply: 'Multiply', screen: 'Screen', overlay: 'Overlay', darken: 'Darken', lighten: 'Lighten',
  'color-dodge': 'Color dodge', 'soft-light': 'Soft light', 'hard-light': 'Hard light', difference: 'Difference', luminosity: 'Luminosity',
};

// Outline of a shape centered on (0,0), w × h. r = corner roundness 0–0.5.
export function shapePath(ctx, kind, w, h, r = 0) {
  const hw = w / 2, hh = h / 2;
  ctx.beginPath();
  switch (kind) {
    case 'circle': ctx.ellipse(0, 0, hw, hh, 0, 0, Math.PI * 2); break;
    case 'triangle': ctx.moveTo(0, -hh); ctx.lineTo(hw, hh); ctx.lineTo(-hw, hh); ctx.closePath(); break;
    case 'diamond': ctx.moveTo(0, -hh); ctx.lineTo(hw, 0); ctx.lineTo(0, hh); ctx.lineTo(-hw, 0); ctx.closePath(); break;
    case 'hexagon':
      for (let i = 0; i < 6; i++) { const a = (Math.PI / 3) * i; ctx.lineTo(Math.cos(a) * hw, Math.sin(a) * hh); }
      ctx.closePath(); break;
    case 'star':
      for (let i = 0; i < 10; i++) {
        const a = -Math.PI / 2 + (Math.PI / 5) * i, k = i % 2 ? 0.45 : 1;
        ctx.lineTo(Math.cos(a) * hw * k, Math.sin(a) * hh * k);
      }
      ctx.closePath(); break;
    case 'heart':
      ctx.moveTo(0, hh);
      ctx.bezierCurveTo(-hw * 1.2, hh * 0.05, -hw * 0.75, -hh * 1.15, 0, -hh * 0.45);
      ctx.bezierCurveTo(hw * 0.75, -hh * 1.15, hw * 1.2, hh * 0.05, 0, hh);
      ctx.closePath(); break;
    case 'arrow':
      ctx.moveTo(-hw, -hh * 0.3); ctx.lineTo(hw * 0.2, -hh * 0.3); ctx.lineTo(hw * 0.2, -hh); ctx.lineTo(hw, 0);
      ctx.lineTo(hw * 0.2, hh); ctx.lineTo(hw * 0.2, hh * 0.3); ctx.lineTo(-hw, hh * 0.3); ctx.closePath(); break;
    case 'line': ctx.rect(-hw, -Math.max(1, hh * 0.08), w, Math.max(2, hh * 0.16)); break;
    default: {
      const rr = Math.max(0, Math.min(0.5, r)) * Math.min(w, h);
      if (rr > 0) ctx.roundRect(-hw, -hh, w, h, rr); else ctx.rect(-hw, -hh, w, h);
    }
  }
}

const hexRgb = (hex) => {
  const n = parseInt(String(hex || '#00ff00').slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

// ---------- helpers ----------
const clamp01 = (v) => Math.max(0, Math.min(1, v));
const easeOut = (p) => 1 - Math.pow(1 - p, 3);
const easeInOut = (p) => (p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2);
const easeOutBack = (p) => { const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(p - 1, 3) + c1 * Math.pow(p - 1, 2); };
const isActive = (c, t) => t >= c.start && t < c.start + c.dur;
const speedOf = (c) => c.speed || 1;
const srcAt = (c, t) => c.in + (t - c.start) * speedOf(c);
const srcEnd = (c) => c.in + c.dur * speedOf(c);

function fadeAt(c, t) {
  let f = 1;
  if (c.fadeIn > 0) f = Math.min(f, (t - c.start) / c.fadeIn);
  if (c.fadeOut > 0) f = Math.min(f, (c.start + c.dur - t) / c.fadeOut);
  return clamp01(f);
}

// Deterministic random numbers, so effects look the same in preview and export.
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const FX0 = () => ({ alpha: 1, dx: 0, dy: 0, scale: 1, rot: 0, blur: 0, wipe: null, reveal: 1 });
function mergeFx(a, b) {
  return {
    alpha: a.alpha * b.alpha, dx: a.dx + b.dx, dy: a.dy + b.dy, scale: a.scale * b.scale,
    rot: a.rot + b.rot, blur: a.blur + b.blur, wipe: b.wipe ?? a.wipe, reveal: Math.min(a.reveal, b.reveal),
  };
}

export const TRANSITIONS = {
  dissolve: 'Dissolve', black: 'Dip to black', white: 'Dip to white', slideLeft: 'Slide left',
  slideUp: 'Slide up', wipe: 'Wipe', zoom: 'Zoom', blur: 'Blur', spin: 'Spin',
};
export const EFFECTS = {
  none: 'None', shake: 'Shake', zoom: 'Slow zoom', pulse: 'Pulse', glitch: 'Glitch',
  vhs: 'VHS', vignette: 'Vignette', pixelate: 'Pixelate', flash: 'Flash',
};
export const ANIMS_IN = { none: 'None', fade: 'Fade', pop: 'Pop', slideUp: 'Slide up', slideLeft: 'Slide in', zoom: 'Zoom out', drop: 'Drop', typewriter: 'Typewriter' };
export const ANIMS_OUT = { none: 'None', fade: 'Fade', pop: 'Pop', slideDown: 'Slide down', slideRight: 'Slide out', zoom: 'Zoom in' };

export class Engine {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.project = null;
    this.time = 0;
    this.playing = false;
    this.scale = 1;               // export resolution multiplier
    this.els = new Map();         // clipId -> { el, gain, src, mediaId, target }
    this.images = new Map();      // mediaId -> HTMLImageElement
    this.blurCanvas = document.createElement('canvas');
    this.pixCanvas = document.createElement('canvas');
    this.bounds = new Map();      // clipId -> where it was last drawn (canvas px)
    this.onRender = () => {};
    this.onTime = () => {};
    this.onPlayState = () => {};
    this.onEnded = null;

    this.audioCtx = new AudioContext();
    this.master = this.audioCtx.createGain();
    this.master.connect(this.audioCtx.destination);

    const scan = document.createElement('canvas');
    scan.width = 1; scan.height = 4;
    const sctx = scan.getContext('2d');
    sctx.fillStyle = 'rgba(0,0,0,0.55)';
    sctx.fillRect(0, 2, 1, 2);
    this.scanPattern = this.ctx.createPattern(scan, 'repeat');

    this._loop = this._loop.bind(this);
    requestAnimationFrame(this._loop);
  }

  setProject(p) {
    this.pause();
    for (const id of [...this.els.keys()]) this._dropEl(id);
    this.images.clear();
    this.project = p;
    this.time = 0;
    if (p) this.resize();
  }

  resize() {
    const r = RATIOS[this.project.ratio] || RATIOS['16:9'];
    this.canvas.width = Math.round((r.w * this.scale) / 2) * 2;
    this.canvas.height = Math.round((r.h * this.scale) / 2) * 2;
    this.render();
  }

  setScale(s) { this.scale = s; this.resize(); }

  get duration() {
    if (!this.project) return 0;
    return this.project.clips.reduce((t, c) => Math.max(t, c.start + c.dur), 0);
  }

  media(id) { return this.project.media.find((m) => m.id === id); }
  trackState(id) { return this.project.trackState?.[id] || {}; }

  // ---------- transport ----------
  play() {
    if (!this.project || this.duration <= 0) return;
    if (this.audioCtx.state === 'suspended') this.audioCtx.resume();
    if (this.time >= this.duration - 0.02) this.time = 0;
    this.playing = true;
    this._t0 = this.time;
    this._now0 = performance.now();
    for (const e of this.els.values()) e.target = null;
    this.onPlayState(true);
  }

  pause() {
    if (!this.playing) return;
    this.playing = false;
    for (const e of this.els.values()) { e.el.pause(); e.target = null; }
    this.render();
    this.onPlayState(false);
  }

  toggle() { this.playing ? this.pause() : this.play(); }

  seek(t) {
    this.time = Math.max(0, Math.min(t, this.duration));
    if (this.playing) { this._t0 = this.time; this._now0 = performance.now(); }
    this.render();
    this.onTime(this.time);
  }

  _loop() {
    if (this.playing) {
      const t = this._t0 + (performance.now() - this._now0) / 1000;
      if (t >= this.duration && this.loop && !this.onEnded && this.duration > 0.1) {
        this.time = 0;
        this._t0 = 0;
        this._now0 = performance.now();
        for (const e of this.els.values()) e.target = null;
        this.render();
        this.onTime(0);
      } else if (t >= this.duration) {
        this.time = this.duration;
        this.pause();
        this.onTime(this.time);
        const cb = this.onEnded;
        this.onEnded = null;
        cb?.();
      } else {
        this.time = t;
        this.render();
        this.onTime(t);
      }
    }
    requestAnimationFrame(this._loop);
  }

  // ---------- media elements ----------
  _getEl(clip) {
    const m = this.media(clip.mediaId);
    if (!m || m.error) return null;
    let entry = this.els.get(clip.id);
    if (entry && entry.mediaId === m.id) return entry;
    if (entry) this._dropEl(clip.id);

    const el = document.createElement(m.kind === 'audio' ? 'audio' : 'video');
    el.preload = 'auto';
    el.playsInline = true;
    el.src = api.mediaUrl(m.path);
    const src = this.audioCtx.createMediaElementSource(el);
    const gain = this.audioCtx.createGain();
    gain.gain.value = 0;
    src.connect(gain);
    gain.connect(this.master);
    const redraw = () => { if (!this.playing) this.render(); };
    el.addEventListener('seeked', redraw);
    el.addEventListener('loadeddata', redraw);

    entry = { el, gain, src, mediaId: m.id, target: null };
    this.els.set(clip.id, entry);
    return entry;
  }

  _dropEl(id) {
    const e = this.els.get(id);
    if (!e) return;
    e.el.pause();
    e.src.disconnect();
    e.gain.disconnect();
    e.el.removeAttribute('src');
    e.el.load();
    this.els.delete(id);
  }

  _image(m) {
    let img = this.images.get(m.id);
    if (!img) {
      img = new Image();
      img.onload = () => { if (!this.playing) this.render(); };
      img.src = api.mediaUrl(m.path);
      this.images.set(m.id, img);
    }
    return img;
  }

  // Which main-track transition (if any) is playing at time t.
  _transitionAt(t) {
    for (const b of this.project.clips) {
      if (b.track !== 'v1' || !b.transition || !isActive(b, t)) continue;
      const a = prevMainClip(b);
      if (!a) continue;
      const d = Math.max(0.05, Math.min(b.transition.dur || 0.5, b.dur, a.dur));
      const p = (t - b.start) / d;
      if (p < 1) return { a, b, p: clamp01(p), type: b.transition.type };
    }
    return null;
  }

  // Keep each video/audio element in step with the timeline.
  _syncMedia(t, frozen) {
    const live = new Set();
    for (const c of this.project.clips) {
      if (c.type !== 'video' && c.type !== 'audio') continue;
      const active = isActive(c, t);
      const fz = frozen.get(c.id);
      const upcoming = !active && fz == null && c.start > t && c.start - t < 2; // preload just before it starts
      if (!active && fz == null && !upcoming) continue;
      const e = this._getEl(c);
      if (!e) continue;
      live.add(c.id);

      // The outgoing clip of a transition holds on its last frame.
      if (fz != null) {
        if (!e.el.paused) e.el.pause();
        if (e.target !== fz) { e.target = fz; e.el.currentTime = fz; }
        e.gain.gain.value = 0;
        continue;
      }

      const want = active ? srcAt(c, t) : c.in;
      const speed = speedOf(c);
      if (this.playing && active) {
        if (e.el.playbackRate !== speed) e.el.playbackRate = speed;
        if (e.el.paused) {
          if (Math.abs(e.el.currentTime - want) > 0.05) e.el.currentTime = want; // skip needless seeks
          e.el.play().catch(() => {});
        } else if (Math.abs(e.el.currentTime - want) > 0.3 * Math.max(1, speed)) {
          e.el.currentTime = want;
        }
      } else {
        if (!e.el.paused) e.el.pause();
        if (e.target !== want) { e.target = want; e.el.currentTime = want; }
      }
      const muted = this.trackState(c.track).muted;
      e.gain.gain.value = active && !muted && !this.muteAll ? (propAt(c, 'volume', t) ?? 1) * fadeAt(c, t) : 0;
    }
    // Pause anything no longer on screen; free elements whose clip was deleted.
    const ids = new Set(this.project.clips.map((c) => c.id));
    for (const [id, e] of this.els) {
      if (!ids.has(id)) { this._dropEl(id); continue; }
      if (!live.has(id)) { if (!e.el.paused) e.el.pause(); e.gain.gain.value = 0; }
    }
  }

  _waitingOnVideo(t, frozen) {
    for (const c of this.project.clips) {
      if (c.type !== 'video' || !(isActive(c, t) || frozen.has(c.id))) continue;
      const e = this.els.get(c.id);
      if (e && (e.el.readyState < 2 || e.el.seeking)) return true;
    }
    return false;
  }

  // ---------- drawing ----------
  render() {
    const p = this.project;
    if (!p) return;
    const { ctx, canvas } = this;
    const W = canvas.width, H = canvas.height;
    // At the very end, show the last frame instead of an empty screen.
    const dur = this.duration;
    const t = dur > 0 && this.time >= dur ? dur - 0.001 : this.time;

    const tr = this._transitionAt(t);
    const frozen = new Map();
    if (tr && tr.a.type === 'video') frozen.set(tr.a.id, Math.max(tr.a.in, srcEnd(tr.a) - 0.05));

    // Fast export hands decoded frames straight in (this.frames), so the <video> elements stay idle.
    if (!this.frames) this._syncMedia(t, frozen);

    // If a video is still loading/seeking, keep the previous frame on screen
    // rather than flashing black.
    // Same while scrubbing (the 'seeked' event redraws), but never for more
    // than a second, so a stuck file can't freeze the preview.
    if (!this.frames && this._waitingOnVideo(t, frozen)) {
      this._waitSince ||= performance.now();
      if (performance.now() - this._waitSince < 1000) { this.onRender(); return; }
    } else this._waitSince = 0;

    ctx.save();
    ctx.fillStyle = p.bg || '#000';
    ctx.fillRect(0, 0, W, H);
    ctx.restore();

    this.bounds.clear();
    for (const track of DRAW_ORDER) {
      if (this.trackState(track).hidden) continue;
      const clips = p.clips.filter((c) => c.track === track && isActive(c, t)).sort((a, b) => a.start - b.start);
      for (const c of clips) {
        if (tr && c === tr.b) this._drawTransition(tr, t, W, H);
        else this._drawClip(c, t, W, H);
      }
    }
    this.onRender();
  }

  _drawTransition({ a, b, p, type }, t, W, H) {
    const e = easeInOut(p);
    const tA = a.start + a.dur - 0.001;
    const fxA = FX0(), fxB = FX0();
    let overlay = null, overlayA = 0;
    switch (type) {
      case 'black': case 'white':
        overlay = type === 'black' ? '#000' : '#fff';
        if (p < 0.5) { overlayA = p * 2; this._drawClip(a, tA, W, H, fxA); }
        else { overlayA = (1 - p) * 2; this._drawClip(b, t, W, H, fxB); }
        break;
      case 'slideLeft':
        fxA.dx = -e * W; fxB.dx = (1 - e) * W;
        this._drawClip(a, tA, W, H, fxA); this._drawClip(b, t, W, H, fxB);
        break;
      case 'slideUp':
        fxA.dy = -e * H; fxB.dy = (1 - e) * H;
        this._drawClip(a, tA, W, H, fxA); this._drawClip(b, t, W, H, fxB);
        break;
      case 'wipe':
        fxB.wipe = e;
        this._drawClip(a, tA, W, H, fxA); this._drawClip(b, t, W, H, fxB);
        break;
      case 'zoom':
        fxA.scale = 1 + e * 0.6; fxA.alpha = 1 - e;
        fxB.scale = 0.7 + 0.3 * e; fxB.alpha = e;
        this._drawClip(a, tA, W, H, fxA); this._drawClip(b, t, W, H, fxB);
        break;
      case 'blur': {
        const u = Math.min(W, H) / 1080;
        if (p < 0.5) { fxA.blur = p * 2 * 40 * u; this._drawClip(a, tA, W, H, fxA); }
        else { fxB.blur = (1 - p) * 2 * 40 * u; this._drawClip(b, t, W, H, fxB); }
        break;
      }
      case 'spin':
        fxA.rot = e * 180; fxA.scale = 1 - e; fxB.rot = (e - 1) * 180; fxB.scale = e;
        if (p < 0.5) this._drawClip(a, tA, W, H, fxA); else this._drawClip(b, t, W, H, fxB);
        break;
      default: // dissolve
        fxB.alpha = e;
        this._drawClip(a, tA, W, H, fxA); this._drawClip(b, t, W, H, fxB);
    }
    if (overlay) {
      const ctx = this.ctx;
      ctx.save();
      ctx.globalAlpha = clamp01(overlayA);
      ctx.fillStyle = overlay;
      ctx.fillRect(0, 0, W, H);
      ctx.restore();
    }
  }

  // In/out animations + motion effects, as an offset to the clip's own transform.
  _motionFx(c, t, W, H) {
    const fx = FX0();
    const d = Math.max(0.05, Math.min(c.animDur || 0.5, c.dur / 2));
    const pi = (t - c.start) / d;
    if (c.animIn && c.animIn !== 'none' && pi < 1) {
      const e = easeOut(clamp01(pi));
      switch (c.animIn) {
        case 'fade': fx.alpha *= e; break;
        case 'pop': fx.scale *= 0.2 + 0.8 * easeOutBack(clamp01(pi)); fx.alpha *= clamp01(pi * 3); break;
        case 'slideUp': fx.dy += (1 - e) * H * 0.25; fx.alpha *= e; break;
        case 'slideLeft': fx.dx += (1 - e) * W * 0.35; fx.alpha *= e; break;
        case 'zoom': fx.scale *= 1.8 - 0.8 * e; fx.alpha *= e; break;
        case 'drop': fx.dy -= (1 - easeOutBack(clamp01(pi))) * H * 0.3; fx.alpha *= clamp01(pi * 2); break;
        case 'typewriter': fx.reveal = clamp01(pi); break;
      }
    }
    const po = (c.start + c.dur - t) / d;
    if (c.animOut && c.animOut !== 'none' && po < 1) {
      const e = easeOut(clamp01(po));
      switch (c.animOut) {
        case 'fade': fx.alpha *= e; break;
        case 'pop': fx.scale *= 0.2 + 0.8 * e; fx.alpha *= e; break;
        case 'slideDown': fx.dy += (1 - e) * H * 0.25; fx.alpha *= e; break;
        case 'slideRight': fx.dx += (1 - e) * W * 0.35; fx.alpha *= e; break;
        case 'zoom': fx.scale *= 1 + (1 - e) * 0.8; fx.alpha *= e; break;
      }
    }

    const amt = (c.effectAmt ?? 50) / 50; // 1 = default strength
    const local = t - c.start;
    switch (c.effect) {
      case 'shake': {
        const r = rng(Math.floor(t * 24));
        const k = Math.min(W, H) * 0.012 * amt;
        fx.dx += (r() - 0.5) * 2 * k; fx.dy += (r() - 0.5) * 2 * k;
        fx.scale *= 1 + 0.03 * amt; // hide the edges while shaking
        break;
      }
      case 'zoom': fx.scale *= 1 + 0.25 * amt * clamp01(local / Math.max(0.1, c.dur)); break;
      case 'pulse': fx.scale *= 1 + 0.06 * amt * Math.pow(Math.abs(Math.sin(local * Math.PI * 2)), 4); break;
    }
    return fx;
  }

  // Full-frame looks applied after a clip is drawn.
  _postEffect(c, t, W, H) {
    const ctx = this.ctx;
    const amt = (c.effectAmt ?? 50) / 50;
    switch (c.effect) {
      case 'vignette': {
        const g = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.3, W / 2, H / 2, Math.hypot(W, H) / 2);
        g.addColorStop(0, 'rgba(0,0,0,0)');
        g.addColorStop(1, `rgba(0,0,0,${Math.min(0.95, 0.6 * amt)})`);
        ctx.save(); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H); ctx.restore();
        break;
      }
      case 'vhs': {
        ctx.save();
        ctx.globalAlpha = Math.min(1, 0.35 * amt);
        ctx.globalCompositeOperation = 'screen';
        ctx.filter = 'hue-rotate(160deg) saturate(2)';
        ctx.drawImage(this.canvas, Math.max(2, W * 0.004 * amt), 0);
        ctx.restore();
        ctx.save();
        ctx.globalAlpha = Math.min(0.8, 0.3 * amt);
        ctx.fillStyle = this.scanPattern;
        ctx.setTransform(1, 0, 0, Math.max(1, H / 540), 0, 0);
        ctx.fillRect(0, 0, W, H);
        ctx.restore();
        break;
      }
      case 'glitch': {
        const r = rng(Math.floor(t * 10) + 7);
        if (r() > 0.25 + 0.25 * amt) break; // glitches come in bursts
        for (let i = 0; i < 5; i++) {
          const y = r() * H, h = r() * H * 0.07, off = (r() - 0.5) * W * 0.08 * amt;
          ctx.drawImage(this.canvas, 0, y, W, h, off, y, W, h);
        }
        ctx.save();
        ctx.globalAlpha = 0.45;
        ctx.globalCompositeOperation = 'screen';
        ctx.filter = 'hue-rotate(110deg)';
        ctx.drawImage(this.canvas, W * 0.01 * amt, 0);
        ctx.restore();
        break;
      }
      case 'pixelate': {
        const block = 4 + 16 * amt * (Math.min(W, H) / 1080);
        const pc = this.pixCanvas;
        pc.width = Math.max(4, Math.round(W / block));
        pc.height = Math.max(4, Math.round(H / block));
        const pctx = pc.getContext('2d');
        pctx.imageSmoothingEnabled = true;
        pctx.drawImage(this.canvas, 0, 0, pc.width, pc.height);
        ctx.save();
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(pc, 0, 0, W, H);
        ctx.restore();
        break;
      }
      case 'flash': {
        const phase = ((t - c.start) % 0.6) / 0.6;
        const a = Math.max(0, 1 - phase * 5) * Math.min(1, 0.7 * amt);
        if (a > 0) { ctx.save(); ctx.globalAlpha = a; ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H); ctx.restore(); }
        break;
      }
    }
  }

  _filter(c, unit, extraBlur = 0) {
    const f = [];
    if (c.brightness !== 100) f.push(`brightness(${c.brightness}%)`);
    if (c.contrast !== 100) f.push(`contrast(${c.contrast}%)`);
    if (c.saturation !== 100) f.push(`saturate(${c.saturation}%)`);
    if (c.warmth) f.push(`sepia(${c.warmth}%)`);
    if (c.hue) f.push(`hue-rotate(${c.hue}deg)`);
    const blur = (c.blur || 0) * unit + extraBlur;
    if (blur > 0) f.push(`blur(${blur}px)`);
    return f.length ? f.join(' ') : 'none';
  }

  // Applies a transition/animation offset around the frame center.
  _applyFx(fx, W, H) {
    const ctx = this.ctx;
    if (fx.wipe != null) { ctx.beginPath(); ctx.rect(0, 0, W * fx.wipe, H); ctx.clip(); }
    ctx.translate(W / 2 + fx.dx, H / 2 + fx.dy);
    if (fx.rot) ctx.rotate((fx.rot * Math.PI) / 180);
    ctx.scale(fx.scale, fx.scale);
    ctx.translate(-W / 2, -H / 2);
  }

  _recordBounds(c, cx, cy, w, h, fx, W, H) {
    this.bounds.set(c.id, {
      cx: W / 2 + fx.dx + (cx - W / 2) * fx.scale,
      cy: H / 2 + fx.dy + (cy - H / 2) * fx.scale,
      w: w * fx.scale, h: h * fx.scale,
    });
  }

  // Animated transform values at time t.
  _tf(c, t) {
    return {
      x: propAt(c, 'x', t) || 0, y: propAt(c, 'y', t) || 0, scale: propAt(c, 'scale', t) ?? 1,
      rotation: propAt(c, 'rotation', t) || 0, opacity: propAt(c, 'opacity', t) ?? 1,
    };
  }

  _drawClip(c, t, W, H, outerFx = null) {
    const fx = mergeFx(outerFx || FX0(), this._motionFx(c, t, W, H));
    const tf = this._tf(c, t);
    const alpha = tf.opacity * fadeAt(c, t) * fx.alpha;
    if (alpha <= 0.001) return;
    const unit = Math.min(W, H) / 1080;
    const blend = c.blend && c.blend !== 'normal' ? c.blend : null;

    if (c.type === 'text' || c.type === 'sticker' || c.type === 'shape') {
      if (c.type === 'shape') this._drawShape(c, tf, alpha, fx, W, H, unit, blend);
      else this._drawText(c, tf, alpha, fx, W, H, unit, blend);
      if (c.effect && c.effect !== 'none') this._postEffect(c, t, W, H);
      return;
    }

    if (c.type === 'color') {
      this._drawColor(c, tf, alpha, fx, W, H, unit, blend);
      if (c.effect && c.effect !== 'none') this._postEffect(c, t, W, H);
      return;
    }

    let src, sw, sh;
    if (c.type === 'image') {
      const m = this.media(c.mediaId);
      if (!m) return;
      src = this._image(m);
      if (!src.complete || !src.naturalWidth) return;
      sw = src.naturalWidth; sh = src.naturalHeight;
    } else if (this.frames) {
      const f = this.frames.get(c.id);
      if (!f) return;
      src = f.src; sw = f.w; sh = f.h;
    } else {
      const e = this.els.get(c.id);
      if (!e || e.el.readyState < 2 || !e.el.videoWidth) return;
      src = e.el; sw = e.el.videoWidth; sh = e.el.videoHeight;
    }

    // Crop (fractions of the source on each side).
    const cl = clamp01(c.cropL || 0), cr = clamp01(c.cropR || 0), ct = clamp01(c.cropT || 0), cb = clamp01(c.cropB || 0);
    const sx = cl * sw, sy = ct * sh;
    const cw = Math.max(1, sw * Math.max(0.05, 1 - cl - cr));
    const ch = Math.max(1, sh * Math.max(0.05, 1 - ct - cb));

    const ctx = this.ctx;
    ctx.save();
    this._applyFx(fx, W, H);

    // Blurred copy of the clip behind it, so "fit" never shows black bars.
    if (c.bgBlur && c.fit !== 'fill' && Math.abs(cw / ch - W / H) > 0.01) {
      const bc = this.blurCanvas;
      if (c.bgBlurAmt != null) {
        // Exact blur: a Gaussian of bgBlurAmt px (at 1080p) on a half-size copy, with the
        // edges extended so they don't fade to black, then darkened by bgDarken (0–1).
        const hs = 0.5, m = Math.ceil(c.bgBlurAmt * 3 * hs);
        bc.width = Math.round(W * hs) + 2 * m;
        bc.height = Math.round(H * hs) + 2 * m;
        const bctx = bc.getContext('2d');
        bctx.filter = 'none';
        const k = Math.max(bc.width / cw, bc.height / ch);
        bctx.drawImage(src, sx, sy, cw, ch, (bc.width - cw * k) / 2, (bc.height - ch * k) / 2, cw * k, ch * k);
        const tmp = this._blurTmp ||= document.createElement('canvas');
        tmp.width = bc.width; tmp.height = bc.height;
        const tctx = tmp.getContext('2d');
        tctx.filter = `blur(${c.bgBlurAmt * hs * (Math.min(W, H) / 1080)}px)`;
        tctx.drawImage(bc, 0, 0);
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(tmp, m, m, tmp.width - 2 * m, tmp.height - 2 * m, 0, 0, W, H);
        if (c.bgDarken) {
          // Subtract a flat amount (like a brightness slider), not a multiply.
          ctx.globalCompositeOperation = 'difference';
          ctx.fillStyle = '#fff';
          ctx.fillRect(0, 0, W, H);
          const v = Math.round(255 * c.bgDarken);
          ctx.globalCompositeOperation = 'lighter';
          ctx.fillStyle = `rgb(${v},${v},${v})`;
          ctx.fillRect(0, 0, W, H);
          ctx.globalCompositeOperation = 'difference';
          ctx.fillStyle = '#fff';
          ctx.fillRect(0, 0, W, H);
        }
        ctx.restore();
      } else {
      bc.width = Math.max(8, Math.round(W / 24));
      bc.height = Math.max(8, Math.round(H / 24));
      const bctx = bc.getContext('2d');
      const k = Math.max(bc.width / cw, bc.height / ch);
      bctx.drawImage(src, sx, sy, cw, ch, (bc.width - cw * k) / 2, (bc.height - ch * k) / 2, cw * k, ch * k);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.filter = 'brightness(70%)';
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(bc, -W * 0.05, -H * 0.05, W * 1.1, H * 1.1);
      ctx.restore();
      }
    }

    const fit = c.fit === 'fill' ? Math.max(W / cw, H / ch) : Math.min(W / cw, H / ch);
    const s = fit * tf.scale;
    const dw = cw * s, dh = ch * s;
    const cx = W / 2 + tf.x * W, cy = H / 2 + tf.y * H;
    this._recordBounds(c, cx, cy, dw, dh, fx, W, H);

    // Green screen: remove the key color first.
    let img = src, isx = sx, isy = sy, icw = cw, ich = ch;
    if (c.chroma) {
      const keyed = this._chromaKey(c, src, sx, sy, cw, ch, Math.max(W, H));
      if (keyed) { img = keyed; isx = 0; isy = 0; icw = keyed.width; ich = keyed.height; }
    }

    ctx.globalAlpha = alpha;
    if (blend) ctx.globalCompositeOperation = blend;
    ctx.filter = this._filter(c, unit, fx.blur);
    ctx.translate(cx, cy);
    if (tf.rotation) ctx.rotate((tf.rotation * Math.PI) / 180);
    if (c.flipH || c.flipV) ctx.scale(c.flipH ? -1 : 1, c.flipV ? -1 : 1);
    this._masked(c, dw, dh, unit, () => ctx.drawImage(img, isx, isy, icw, ich, -dw / 2, -dh / 2, dw, dh));
    ctx.restore();

    if (c.effect && c.effect !== 'none') this._postEffect(c, t, W, H);
  }

  // Draws inside the clip's mask (if any), then its border.
  _masked(c, w, h, unit, draw) {
    const ctx = this.ctx;
    const mask = c.mask && c.mask !== 'none' ? c.mask : null;
    const border = (c.borderW || 0) > 0;
    if (!mask && !border) { draw(); return; }
    const kind = mask === 'rounded' || !mask ? 'rect' : mask;
    const mw = kind === 'circle' || kind === 'heart' || kind === 'star' ? Math.min(w, h) : w;
    const mh = kind === 'circle' || kind === 'heart' || kind === 'star' ? Math.min(w, h) : h;
    const r = mask === 'rounded' ? c.maskR ?? 0.2 : 0;
    if (mask) {
      ctx.save();
      shapePath(ctx, kind, mw, mh, r);
      ctx.clip();
      draw();
      ctx.restore();
    } else draw();
    if (border) {
      ctx.save();
      ctx.filter = 'none';
      ctx.globalCompositeOperation = 'source-over';
      shapePath(ctx, kind, mw, mh, r);
      ctx.lineWidth = c.borderW * unit;
      ctx.strokeStyle = c.borderColor || '#fff';
      ctx.lineJoin = 'round';
      ctx.stroke();
      ctx.restore();
    }
  }

  // Makes pixels close to the key color transparent. Works on a downscaled copy.
  _chromaKey(c, src, sx, sy, cw, ch, maxDim) {
    const k = Math.min(1, Math.min(1280, maxDim) / Math.max(cw, ch));
    const w = Math.max(2, Math.round(cw * k)), h = Math.max(2, Math.round(ch * k));
    const kc = (this.keyCanvas ||= document.createElement('canvas'));
    if (kc.width !== w || kc.height !== h) { kc.width = w; kc.height = h; }
    const kx = (this.keyCtx ||= kc.getContext('2d', { willReadFrequently: true }));
    kx.clearRect(0, 0, w, h);
    try { kx.drawImage(src, sx, sy, cw, ch, 0, 0, w, h); } catch { return null; }
    let data;
    try { data = kx.getImageData(0, 0, w, h); } catch { return null; }
    const d = data.data;
    const [kr, kg, kb] = hexRgb(c.chromaColor);
    const kcb = -0.1687 * kr - 0.3313 * kg + 0.5 * kb, kcr = 0.5 * kr - 0.4187 * kg - 0.0813 * kb;
    const tol = (c.chromaTol ?? 35) * 1.6, soft = Math.max(1, (c.chromaSoft ?? 12) * 1.6);
    const greenish = kg >= kr && kg >= kb;
    for (let i = 0; i < d.length; i += 4) {
      const r = d[i], g = d[i + 1], b = d[i + 2];
      const cb = -0.1687 * r - 0.3313 * g + 0.5 * b, cr = 0.5 * r - 0.4187 * g - 0.0813 * b;
      const dist = Math.hypot(cb - kcb, cr - kcr);
      if (dist < tol) d[i + 3] = 0;
      else if (dist < tol + soft) {
        const a = (dist - tol) / soft;
        d[i + 3] = d[i + 3] * a;
        if (greenish) d[i + 1] = Math.min(g, (r + b) / 2 + (g - (r + b) / 2) * a); // remove green spill
      }
    }
    kx.putImageData(data, 0, 0);
    return kc;
  }

  _drawColor(c, tf, alpha, fx, W, H, unit, blend) {
    const ctx = this.ctx;
    const w = W * tf.scale, h = H * tf.scale;
    const cx = W / 2 + tf.x * W, cy = H / 2 + tf.y * H;
    ctx.save();
    this._applyFx(fx, W, H);
    this._recordBounds(c, cx, cy, w, h, fx, W, H);
    ctx.globalAlpha = alpha;
    if (blend) ctx.globalCompositeOperation = blend;
    ctx.translate(cx, cy);
    if (tf.rotation) ctx.rotate((tf.rotation * Math.PI) / 180);
    let fill = c.color || '#000';
    if (c.gradient) {
      const a = ((c.angle ?? 135) * Math.PI) / 180;
      const len = Math.abs(w * Math.cos(a)) / 2 + Math.abs(h * Math.sin(a)) / 2;
      const g = ctx.createLinearGradient(-Math.cos(a) * len, -Math.sin(a) * len, Math.cos(a) * len, Math.sin(a) * len);
      g.addColorStop(0, c.color || '#000');
      g.addColorStop(1, c.color2 || '#fff');
      fill = g;
    }
    this._masked(c, w, h, unit, () => { ctx.fillStyle = fill; ctx.fillRect(-w / 2, -h / 2, w, h); });
    ctx.restore();
  }

  _drawShape(c, tf, alpha, fx, W, H, unit, blend) {
    const ctx = this.ctx;
    const w = (c.w || 400) * unit * tf.scale, h = (c.h || 400) * unit * tf.scale;
    const cx = W / 2 + tf.x * W, cy = H / 2 + tf.y * H;
    ctx.save();
    this._applyFx(fx, W, H);
    this._recordBounds(c, cx, cy, w, h, fx, W, H);
    ctx.globalAlpha = alpha;
    if (blend) ctx.globalCompositeOperation = blend;
    if (fx.blur) ctx.filter = `blur(${fx.blur}px)`;
    ctx.translate(cx, cy);
    if (tf.rotation) ctx.rotate((tf.rotation * Math.PI) / 180);
    if (c.flipH || c.flipV) ctx.scale(c.flipH ? -1 : 1, c.flipV ? -1 : 1);
    if (c.shadow) { ctx.shadowColor = 'rgba(0,0,0,0.5)'; ctx.shadowBlur = 24 * unit; ctx.shadowOffsetY = 8 * unit; }
    shapePath(ctx, c.shape, w, h, c.radius);
    ctx.fillStyle = c.color || '#fff';
    ctx.fill();
    if (c.outline && c.strokeW > 0) {
      ctx.shadowColor = 'transparent';
      ctx.lineWidth = c.strokeW * unit * tf.scale;
      ctx.strokeStyle = c.outlineColor || '#fff';
      ctx.lineJoin = 'round';
      ctx.stroke();
    }
    ctx.restore();
  }

  _drawText(c, tf, alpha, fx, W, H, unit, blend) {
    const ctx = this.ctx;
    const size = (c.size || 90) * unit * tf.scale;
    const full = String(c.text || '');
    // Typewriter: reveal characters over time.
    const shown = fx.reveal < 1 ? full.slice(0, Math.round(full.length * fx.reveal)) : full;
    const allLines = full.split('\n');
    const lines = shown.split('\n');
    const lh = size * 1.2;
    const cx = W / 2 + tf.x * W, cy = H / 2 + tf.y * H;

    ctx.save();
    this._applyFx(fx, W, H);
    ctx.globalAlpha = alpha;
    if (blend) ctx.globalCompositeOperation = blend;
    if (fx.blur) ctx.filter = `blur(${fx.blur}px)`;
    ctx.translate(cx, cy);
    if (tf.rotation) ctx.rotate((tf.rotation * Math.PI) / 180);
    if (c.flipH || c.flipV) ctx.scale(c.flipH ? -1 : 1, c.flipV ? -1 : 1);
    // Any installed font works too: a name that isn't one of Lumen's presets is used as a font family.
    const family = c.type === 'sticker' ? FONTS.emoji
      : (FONTS[c.font] || (c.font ? `"${String(c.font).replace(/"/g, '')}", ${FONTS.sans}` : FONTS.sans));
    const fontAt = (px) => `${c.italic ? 'italic ' : ''}${c.bold ? 800 : 500} ${px}px ${family}`;
    ctx.font = fontAt(size);
    if ('letterSpacing' in ctx) ctx.letterSpacing = `${(c.letter || 0) * unit}px`;
    ctx.textBaseline = 'middle';

    // One highlighted word (word-by-word captions): its own color and size.
    const hi = Number.isInteger(c.hiWord) && c.hiWord >= 0 && c.type === 'text' ? c.hiWord : -1;
    const hiScale = c.hiScale || 1;
    const lineWords = allLines.map((l) => l.split(' '));
    const firstWord = []; // index of each line's first word across the whole text
    lineWords.reduce((n, ws, i) => { firstWord[i] = n; return n + ws.length; }, 0);
    const measureLine = (i) => {
      if (hi < 0) return ctx.measureText(allLines[i]).width;
      const space = ctx.measureText(' ').width;
      let total = 0;
      lineWords[i].forEach((wd, j) => {
        const big = firstWord[i] + j === hi;
        if (big) ctx.font = fontAt(size * hiScale);
        total += ctx.measureText(wd).width + (j ? space : 0);
        if (big) ctx.font = fontAt(size);
      });
      return total;
    };
    const widths = allLines.map((_, i) => measureLine(i));
    const w = Math.max(1, ...widths);
    // Box padding/corners in px at 1080p when set, else scaled to the text.
    const padX = c.boxPad != null ? c.boxPad * unit : size * 0.4;
    const padY = c.boxPad != null ? c.boxPad * unit : size * 0.25;
    const radius = c.boxRadius != null ? c.boxRadius * unit : size * 0.2;
    // With a fixed box padding the box hugs the capitals, not the full line height.
    const boxLine = c.boxPad != null ? size * 0.74 : lh;
    const top = -((allLines.length - 1) * lh) / 2;
    const boxH = (allLines.length - 1) * lh + boxLine + padY * 2;
    this._recordBounds(c, cx, cy, w + padX * 2, Math.max(boxH, allLines.length * lh), fx, W, H);

    const align = c.align || 'center';
    const lx = align === 'left' ? -w / 2 : align === 'right' ? w / 2 : 0;

    if (c.box) {
      ctx.fillStyle = c.boxColor || '#000';
      ctx.beginPath();
      ctx.roundRect(-w / 2 - padX, -boxH / 2, w + padX * 2, boxH, radius);
      ctx.fill();
    }
    const hardShadow = c.shadowX != null || c.shadowY != null;
    const strokeW = c.outlineW != null ? c.outlineW * 2 * unit : Math.max(2, size * 0.12);

    // Draws one line (word by word when a word is highlighted); dx/dy offset, color override for shadows.
    const drawLine = (i, line, y, dx, dy, solid) => {
      const paint = (txt, x, px, color, alignTo) => {
        ctx.font = fontAt(px);
        ctx.textAlign = alignTo;
        if (c.outline) {
          ctx.lineWidth = strokeW;
          ctx.lineJoin = 'round';
          ctx.strokeStyle = solid || c.outlineColor || '#000';
          ctx.strokeText(txt, x + dx, y + dy);
        }
        ctx.fillStyle = solid || color;
        ctx.fillText(txt, x + dx, y + dy);
      };
      if (hi < 0 || line !== allLines[i]) { paint(line, lx, size, c.color || '#fff', align); return; }
      const space = (ctx.font = fontAt(size), ctx.measureText(' ').width);
      let x = align === 'left' ? -w / 2 : align === 'right' ? w / 2 - widths[i] : -widths[i] / 2;
      ctx.textBaseline = 'alphabetic';
      const base = y + size * 0.36; // words share a baseline, like real captions
      lineWords[i].forEach((wd, j) => {
        const big = firstWord[i] + j === hi;
        const px = big ? size * hiScale : size;
        ctx.font = fontAt(px);
        const ww = ctx.measureText(wd).width;
        paint(wd, x, px, big ? (c.hiColor || '#FFE133') : (c.color || '#fff'), 'left');
        x += ww + space;
      });
      ctx.textBaseline = 'middle';
    };

    if (c.shadow && !hardShadow) {
      ctx.shadowColor = 'rgba(0,0,0,0.6)';
      ctx.shadowBlur = size * 0.15;
      ctx.shadowOffsetY = size * 0.05;
    }
    lines.forEach((line, i) => {
      const y = top + i * lh;
      if (hardShadow) drawLine(i, line, y, (c.shadowX || 0) * unit, (c.shadowY || 0) * unit, c.shadowColor || 'rgba(0,0,0,0.45)');
      drawLine(i, line, y, 0, 0, null);
      if (c.outline) ctx.shadowColor = 'transparent';
    });
    ctx.restore();
  }

  // Topmost clip drawn at a canvas point (rotation ignored), or null.
  hitTest(px, py) {
    const p = this.project;
    for (const track of [...DRAW_ORDER].reverse()) {
      if (this.trackState(track).locked || this.trackState(track).hidden) continue;
      const clips = p.clips.filter((c) => c.track === track && this.bounds.has(c.id)).sort((a, b) => b.start - a.start);
      for (const c of clips) {
        const b = this.bounds.get(c.id);
        if (Math.abs(px - b.cx) <= b.w / 2 && Math.abs(py - b.cy) <= b.h / 2) return c.id;
      }
    }
    return null;
  }

  // Small JPEG of the current frame, used for project cards on the home screen.
  thumbnail() {
    try {
      const w = 320, h = Math.round((w * this.canvas.height) / this.canvas.width);
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      c.getContext('2d').drawImage(this.canvas, 0, 0, w, h);
      return c.toDataURL('image/jpeg', 0.7);
    } catch {
      return '';
    }
  }

  frameDataUrl(type = 'image/jpeg', q = 0.92) {
    return this.canvas.toDataURL(type, q);
  }

  // ---------- export ----------
  startCapture(fps) {
    this._recDest = this.audioCtx.createMediaStreamDestination();
    this.master.disconnect();
    this.master.connect(this._recDest); // record the audio without playing it out loud
    const video = this.canvas.captureStream(fps).getVideoTracks();
    return new MediaStream([...video, ...this._recDest.stream.getAudioTracks()]);
  }

  endCapture() {
    this.master.disconnect();
    this.master.connect(this.audioCtx.destination);
    this._recDest = null;
  }

  // Wait until every clip at the current time has a frame ready.
  async waitReady(timeout = 4000) {
    const until = performance.now() + timeout;
    while (performance.now() < until) {
      const t = this.time;
      const pending = this.project.clips.some((c) => {
        if (!isActive(c, t)) return false;
        if (c.type === 'video' || c.type === 'audio') { const e = this.els.get(c.id); return e && (e.el.readyState < 2 || e.el.seeking); }
        if (c.type === 'image') { const m = this.media(c.mediaId); const img = m && this.images.get(m.id); return img && !img.complete; }
        return false;
      });
      if (!pending) return;
      await new Promise((r) => setTimeout(r, 50));
      this.render();
    }
  }
}
