// Shared editor state, project model, undo/redo and autosave.
import { api } from './api.js';

export const RATIOS = {
  '16:9': { w: 1920, h: 1080, label: 'Landscape', hint: 'YouTube, TV' },
  '9:16': { w: 1080, h: 1920, label: 'Vertical', hint: 'Shorts, Reels, TikTok' },
  '1:1': { w: 1080, h: 1080, label: 'Square', hint: 'Feed posts' },
  '4:5': { w: 1080, h: 1350, label: 'Portrait', hint: 'Instagram feed' },
  '4:3': { w: 1440, h: 1080, label: 'Classic', hint: 'Old-school TV' },
  '21:9': { w: 2520, h: 1080, label: 'Cinema', hint: 'Widescreen film' },
};

// Timeline tracks, top to bottom as shown. Drawing order is bottom-up (DRAW_ORDER).
const VIS = ['video', 'image', 'color'];
export const TRACKS = [
  { id: 't2', label: 'Captions', icon: 'cc', accepts: ['text'], h: 30, visual: true },
  { id: 't1', label: 'Text', icon: 'text', accepts: ['text', 'sticker', 'shape'], h: 34, visual: true },
  { id: 'v3', label: 'Overlay 2', icon: 'layers', accepts: VIS, h: 42, visual: true, audio: true },
  { id: 'v2', label: 'Overlay', icon: 'images', accepts: VIS, h: 42, visual: true, audio: true },
  { id: 'v1', label: 'Main', icon: 'film', accepts: VIS, h: 62, visual: true, audio: true, main: true },
  { id: 'a1', label: 'Audio', icon: 'music', accepts: ['audio'], h: 36, audio: true },
  { id: 'a2', label: 'Music', icon: 'music', accepts: ['audio'], h: 36, audio: true },
  { id: 'a3', label: 'Voiceover', icon: 'mic', accepts: ['audio'], h: 36, audio: true },
];
export const DRAW_ORDER = ['v1', 'v2', 'v3', 't1', 't2'];

// ---------- keyframes ----------
// c.keys = { prop: [{ t, v }] }, t in seconds from the clip's start.
export const ANIM_PROPS = ['x', 'y', 'scale', 'rotation', 'opacity', 'volume'];
const ease = (p) => (p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2);

// Value of a property at timeline time t (keyframes win over the plain value).
export function propAt(c, prop, t) {
  const ks = c.keys?.[prop];
  if (!ks?.length) return c[prop];
  const lt = t - c.start;
  if (lt <= ks[0].t) return ks[0].v;
  const last = ks[ks.length - 1];
  if (lt >= last.t) return last.v;
  for (let i = 1; i < ks.length; i++) {
    if (lt <= ks[i].t) {
      const a = ks[i - 1], b = ks[i];
      return a.v + (b.v - a.v) * ease((lt - a.t) / Math.max(1e-6, b.t - a.t));
    }
  }
  return last.v;
}

export const KEY_EPS = 1 / 30;
export const keyAt = (c, prop, t) => c.keys?.[prop]?.find((k) => Math.abs(k.t - (t - c.start)) < KEY_EPS / 2 + 1e-4) || null;
export const hasKeys = (c, prop) => !!c.keys?.[prop]?.length;

// Set an animatable value: updates/adds a keyframe if the property is animated.
export function setAnimated(c, prop, v, t) {
  if (!hasKeys(c, prop)) { c[prop] = v; return; }
  const k = keyAt(c, prop, t);
  if (k) k.v = v;
  else addKey(c, prop, t, v);
}

export function addKey(c, prop, t, v = propAt(c, prop, t)) {
  c.keys ||= {};
  const list = (c.keys[prop] ||= []);
  const lt = Math.max(0, Math.min(c.dur, t - c.start));
  const k = list.find((x) => Math.abs(x.t - lt) < KEY_EPS / 2 + 1e-4);
  if (k) k.v = v; else list.push({ t: Math.round(lt * 1000) / 1000, v });
  list.sort((a, b) => a.t - b.t);
  if (list.length === 1) c[prop] = v;
}

export function removeKey(c, prop, t) {
  const list = c.keys?.[prop];
  if (!list) return;
  const k = keyAt(c, prop, t);
  if (k) {
    if (list.length === 1) c[prop] = k.v;
    list.splice(list.indexOf(k), 1);
  }
  if (!list.length) delete c.keys[prop];
}

// All keyframe times of a clip (seconds from its start), for the timeline.
export function keyTimes(c) {
  const set = new Set();
  for (const list of Object.values(c.keys || {})) for (const k of list) set.add(k.t);
  return [...set].sort((a, b) => a - b);
}

// Shift keyframes after a split: `off` seconds are removed from the front.
export function shiftKeys(c, off) {
  if (!c.keys) return;
  for (const list of Object.values(c.keys)) for (const k of list) k.t = Math.round((k.t - off) * 1000) / 1000;
}

export const S = {
  project: null,
  engine: null,
  selectedId: null,
  pps: 80,          // timeline zoom: pixels per second
  magnetic: true,   // main track closes gaps automatically
  snap: true,       // snap to clip edges and the playhead
  loop: false,      // loop playback
  clipboard: null,  // copied clip (Ctrl+C)
  recording: false,
  undoStack: [],
  redoStack: [],
  exporting: false,
};

// ---------- tiny event bus ----------
const listeners = {};
export const on = (evt, fn) => (listeners[evt] ||= []).push(fn);
export const emit = (evt, ...args) => (listeners[evt] || []).forEach((fn) => fn(...args));

// ---------- ids & lookups ----------
export const uid = () => (Date.now().toString(36) + Math.random().toString(36).slice(2, 8)).slice(-14);
export const mediaById = (id) => S.project?.media.find((m) => m.id === id);
export const clipById = (id) => S.project?.clips.find((c) => c.id === id);
export const selectedClip = () => (S.selectedId ? clipById(S.selectedId) : null);
export const clipsOn = (track) => S.project.clips.filter((c) => c.track === track).sort((a, b) => a.start - b.start);
export const trackEnd = (track) => clipsOn(track).reduce((t, c) => Math.max(t, c.start + c.dur), 0);
export const hasSource = (c) => c.type === 'video' || c.type === 'audio';
export const isVisual = (c) => c.type !== 'audio';
export const isFrame = (c) => c.type === 'video' || c.type === 'image' || c.type === 'color';
export const trackState = (id) => (S.project.trackState ||= {})[id] ||= { hidden: false, muted: false, locked: false };

// The main-track clip that ends exactly where `c` starts (for transitions).
export function prevMainClip(c) {
  if (c.track !== 'v1') return null;
  return S.project.clips.find((k) => k.track === 'v1' && k.id !== c.id && Math.abs(k.start + k.dur - c.start) < 0.01) || null;
}

export function select(id) {
  if (S.selectedId === id) return;
  S.selectedId = id;
  emit('select');
  emit('change');
}

// ---------- model ----------
export function newProject(name, ratio = '16:9', clips = []) {
  const now = Date.now();
  return {
    id: uid(), version: 2, name, ratio, bg: '#000000',
    media: [], clips, markers: [], trackState: {}, createdAt: now, updatedAt: now, duration: 0, thumb: '',
  };
}

export const FONTS = {
  sans: '"Inter", "Segoe UI", system-ui, sans-serif',
  display: 'Impact, "Arial Black", sans-serif',
  serif: 'Georgia, "Times New Roman", serif',
  mono: '"Cascadia Code", Consolas, monospace',
  round: '"Segoe UI Rounded", "Arial Rounded MT Bold", "Segoe UI", sans-serif',
  hand: '"Segoe Print", "Comic Sans MS", cursive',
  emoji: '"Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", sans-serif',
};

export function makeClip(type, track, props = {}) {
  const base = {
    id: uid(), type, track, start: 0, dur: 5, in: 0, speed: 1,
    opacity: 1, scale: 1, x: 0, y: 0, rotation: 0, flipH: false, flipV: false,
    cropL: 0, cropR: 0, cropT: 0, cropB: 0,
    fadeIn: 0, fadeOut: 0,
    brightness: 100, contrast: 100, saturation: 100, warmth: 0, hue: 0, blur: 0, sharpen: 0,
    volume: 1, fit: 'fit', bgBlur: track === 'v1',
    effect: 'none', effectAmt: 50,
    animIn: 'none', animOut: 'none', animDur: 0.5,
    transition: null, // { type, dur } — plays from the previous main-track clip into this one
    blend: 'normal',
    mask: 'none', maskR: 0.2, borderW: 0, borderColor: '#ffffff',
    chroma: false, chromaColor: '#00ff00', chromaTol: 35, chromaSoft: 12,
    keys: null,
  };
  if (type === 'shape') {
    Object.assign(base, {
      dur: 3, shape: 'rect', w: 400, h: 400, color: '#FFB020', radius: 0.15,
      outline: false, outlineColor: '#ffffff', strokeW: 8,
    });
  }
  if (type === 'color') {
    Object.assign(base, { dur: 5, color: '#1a1a1d', color2: '#FFB020', gradient: false, angle: 135, bgBlur: false });
  }
  if (type === 'text') {
    Object.assign(base, {
      dur: 3, text: 'Your text', font: 'sans', size: 90, color: '#ffffff', bold: true, italic: false,
      outline: true, outlineColor: '#000000', box: false, boxColor: '#000000', shadow: false, align: 'center',
      letter: 0,
    });
  }
  if (type === 'sticker') {
    Object.assign(base, { dur: 3, text: '😀', font: 'emoji', size: 220, color: '#ffffff', bold: false, outline: false, box: false, shadow: true, align: 'center', letter: 0 });
  }
  return Object.assign(base, props);
}

// Main track is "magnetic": clips sit back-to-back with no gaps.
export function compactMain() {
  if (!S.magnetic) return;
  let t = 0;
  for (const c of clipsOn('v1')) { c.start = t; t += c.dur; }
}

// ---------- undo / redo ----------
const snapshot = () => JSON.stringify({
  clips: S.project.clips, bg: S.project.bg, ratio: S.project.ratio, trackState: S.project.trackState || {},
  markers: S.project.markers || [],
});

export function pushUndo() {
  S.undoStack.push(snapshot());
  if (S.undoStack.length > 150) S.undoStack.shift();
  S.redoStack.length = 0;
  emit('history');
}

function restore(json) {
  const d = JSON.parse(json);
  const ratioChanged = d.ratio !== S.project.ratio;
  Object.assign(S.project, d);
  if (!clipById(S.selectedId)) S.selectedId = null;
  if (ratioChanged) S.engine.resize();
  changed();
  emit('select');
  emit('history');
}

export function undo() {
  if (!S.undoStack.length) return;
  S.redoStack.push(snapshot());
  restore(S.undoStack.pop());
}

export function redo() {
  if (!S.redoStack.length) return;
  S.undoStack.push(snapshot());
  restore(S.redoStack.pop());
}

// Call after any edit: tidies the main track, redraws, and autosaves.
export function changed() {
  compactMain();
  // A transition needs a clip right before it on the main track.
  for (const c of S.project.clips) {
    if (c.transition && !prevMainClip(c)) c.transition = null;
  }
  S.engine.render();
  emit('change');
  scheduleSave();
}

// ---------- autosave ----------
let saveTimer;
export function scheduleSave() {
  emit('saving');
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 800);
}

export async function saveNow() {
  clearTimeout(saveTimer);
  const p = S.project;
  if (!p) return;
  p.updatedAt = Date.now();
  p.duration = S.engine.duration;
  p.thumb = S.engine.thumbnail() || p.thumb;
  try {
    await api.saveProject(p);
    emit('saved');
  } catch (err) {
    console.error(err);
    emit('saveFailed');
  }
}
