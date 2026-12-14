// AI control: carries out tool calls from Lumen's built-in MCP server.
// Each tool here matches one in mcp.js (main process).
import { api } from './api.js';
import { openEditor, actions, runExport, mimeExt } from './editor.js';
import {
  S, TRACKS, RATIOS, newProject, clipById, mediaById, select, pushUndo, undo, redo, changed, emit, saveNow, prevMainClip,
  makeClip, uid, trackEnd, ANIM_PROPS, setAnimated, addKey, propAt,
} from './state.js';
import { CAPTION_STYLES, addCaptions, chunkScript, timeChunks } from './captions.js';
import { toast } from './ui.js';
import { autoBleep } from './bleep.js';

const EDITABLE = new Set([
  'start', 'dur', 'in', 'track', 'opacity', 'scale', 'x', 'y', 'rotation', 'flipH', 'flipV',
  'cropL', 'cropR', 'cropT', 'cropB', 'fit', 'bgBlur', 'fadeIn', 'fadeOut', 'volume',
  'brightness', 'contrast', 'saturation', 'warmth', 'hue', 'blur', 'effect', 'effectAmt',
  'animIn', 'animOut', 'animDur', 'text', 'font', 'size', 'color', 'bold', 'italic', 'outline', 'outlineColor',
  'box', 'boxColor', 'shadow', 'align', 'letter',
  'blend', 'mask', 'maskR', 'borderW', 'borderColor', 'chroma', 'chromaColor', 'chromaTol', 'chromaSoft',
  'shape', 'w', 'h', 'radius', 'strokeW', 'gradient', 'color2', 'angle',
  'hiWord', 'hiColor', 'hiScale', 'outlineW', 'shadowX', 'shadowY', 'shadowColor', 'boxPad', 'boxRadius',
  'bgBlurAmt', 'bgDarken',
]);

const r2 = (n) => Math.round(n * 100) / 100;

function needProject() {
  if (!S.project) throw new Error('No project is open. Use list_projects + open_project, or create_project.');
  if (S.exporting) throw new Error('Lumen is exporting right now. Try again when it finishes.');
}

function needClip(id) {
  const c = clipById(id);
  if (!c) throw new Error(`No clip with id "${id}". Call get_state for current clip ids.`);
  return c;
}

function clipSummary(c) {
  const m = mediaById(c.mediaId);
  const out = {
    id: c.id, type: c.type, track: c.track, start: r2(c.start), dur: r2(c.dur), end: r2(c.start + c.dur),
  };
  if (m) out.media = { id: m.id, name: m.name };
  if (c.type === 'video' || c.type === 'audio') { out.in = r2(c.in); out.speed = c.speed; out.volume = c.volume; }
  if (c.type === 'text' || c.type === 'sticker') { out.text = c.text; out.size = c.size; out.color = c.color; out.font = c.font; }
  if (c.type === 'shape') Object.assign(out, { shape: c.shape, w: c.w, h: c.h, color: c.color });
  if (c.type === 'color') Object.assign(out, { color: c.color, ...(c.gradient ? { color2: c.color2, gradient: true } : {}) });
  if (c.type !== 'audio') { out.x = r2(c.x); out.y = r2(c.y); out.scale = r2(c.scale); }
  if (c.mask && c.mask !== 'none') out.mask = c.mask;
  if (c.blend && c.blend !== 'normal') out.blend = c.blend;
  if (c.chroma) out.chroma = c.chromaColor;
  if (c.keys && Object.keys(c.keys).length) out.keyframes = c.keys;
  if (c.effect && c.effect !== 'none') out.effect = c.effect;
  if (c.animIn && c.animIn !== 'none') out.animIn = c.animIn;
  if (c.animOut && c.animOut !== 'none') out.animOut = c.animOut;
  if (c.transition) out.transition = c.transition;
  if (c.fadeIn) out.fadeIn = c.fadeIn;
  if (c.fadeOut) out.fadeOut = c.fadeOut;
  return out;
}

function applyProps(c, props) {
  for (const [k, v] of Object.entries(props || {})) {
    if (k === 'speed') { actions.setSpeed(c, +v); continue; }
    if (!EDITABLE.has(k)) throw new Error(`Unknown property "${k}"`);
    if (k === 'track') {
      const tr = TRACKS.find((t) => t.id === v);
      if (!tr || !tr.accepts.includes(c.type)) throw new Error(`A ${c.type} clip can't go on track ${v}`);
    }
    if (ANIM_PROPS.includes(k)) setAnimated(c, k, v, S.engine.time);
    else c[k] = v;
  }
  if (c.dur < 0.05) c.dur = 0.05;
  if (c.start < 0) c.start = 0;
}

const newestClip = (before) => S.project.clips.find((c) => !before.has(c.id));

const TOOLS = {
  async get_state() {
    if (!S.project) {
      return { screen: 'home', projects: (await api.listProjects()).slice(0, 20).map((p) => ({ id: p.id, name: p.name, ratio: p.ratio })) };
    }
    const p = S.project;
    return {
      screen: 'editor',
      project: { id: p.id, name: p.name, ratio: p.ratio, size: RATIOS[p.ratio], background: p.bg, duration: r2(S.engine.duration) },
      playhead: r2(S.engine.time),
      markers: (p.markers || []).map((m) => r2(m.t)),
      playing: S.engine.playing,
      selected: S.selectedId,
      tracks: TRACKS.map((t) => ({ id: t.id, label: t.label, accepts: t.accepts, ...(p.trackState?.[t.id] || {}) })),
      media: p.media.map((m) => ({ id: m.id, name: m.name, kind: m.kind, duration: r2(m.duration), width: m.width, height: m.height, error: m.error || undefined })),
      clips: [...p.clips].sort((a, b) => a.track.localeCompare(b.track) || a.start - b.start).map(clipSummary),
    };
  },

  async list_projects() {
    return (await api.listProjects()).map((p) => ({ id: p.id, name: p.name, ratio: p.ratio, duration: r2(p.duration || 0), updated: new Date(p.updatedAt || 0).toISOString() }));
  },

  async create_project({ name, ratio = '16:9' }) {
    if (S.exporting) throw new Error('Lumen is exporting right now.');
    if (!RATIOS[ratio]) throw new Error(`ratio must be one of ${Object.keys(RATIOS).join(', ')}`);
    if (S.project) await saveNow();
    const p = newProject(name || 'AI project', ratio);
    await api.saveProject(p);
    await openEditor(p);
    return { project_id: p.id, name: p.name, ratio };
  },

  async open_project({ project_id }) {
    if (S.exporting) throw new Error('Lumen is exporting right now.');
    if (S.project) await saveNow();
    const p = await api.loadProject(project_id).catch(() => null);
    if (!p) throw new Error(`No project with id "${project_id}"`);
    await openEditor(p);
    return { opened: p.id, name: p.name };
  },

  async set_project({ name, ratio, background }) {
    needProject();
    if (ratio) {
      if (!RATIOS[ratio]) throw new Error('Unknown ratio');
      actions.setRatio(ratio);
    }
    if (name || background) {
      pushUndo();
      if (name) { S.project.name = name; document.querySelector('#project-name').value = name; }
      if (background) S.project.bg = background;
      changed();
    }
    actions.renderInspector();
    return { name: S.project.name, ratio: S.project.ratio, background: S.project.bg };
  },

  async import_media({ paths, add_to_timeline = false }) {
    needProject();
    if (!api.isNative) throw new Error('Importing by path only works in the desktop app');
    const before = new Set(S.project.media.map((m) => m.id));
    const entries = paths.map((p) => ({ path: p, name: p.split(/[\\/]/).pop() }));
    await actions.importMedia(entries, add_to_timeline);
    const added = S.project.media.filter((m) => !before.has(m.id));
    return {
      imported: added.map((m) => ({ id: m.id, name: m.name, kind: m.kind, duration: r2(m.duration), error: m.error ? 'Could not be opened (unsupported format?)' : undefined })),
    };
  },

  async add_clip({ media_id, track, start, duration, in: inPoint }) {
    needProject();
    const m = mediaById(media_id);
    if (!m) throw new Error(`No media with id "${media_id}"`);
    if (m.error) throw new Error(`"${m.name}" could not be opened`);
    if (track === undefined && m.kind === 'audio') track = 'a2';
    const before = new Set(S.project.clips.map((c) => c.id));
    actions.addMedia(m, track, start);
    const c = newestClip(before);
    if (!c) throw new Error('Clip was not added');
    if (inPoint != null || duration != null) {
      if (inPoint != null && (c.type === 'video' || c.type === 'audio')) {
        c.in = Math.max(0, Math.min(inPoint, m.duration - 0.1));
        c.dur = Math.min(c.dur, (m.duration - c.in) / (c.speed || 1));
      }
      if (duration != null) c.dur = Math.max(0.1, c.type === 'image' ? duration : Math.min(duration, (m.duration - c.in) / (c.speed || 1)));
      changed();
    }
    return clipSummary(c);
  },

  async add_text({ text, start, duration, style }) {
    needProject();
    if (start != null) S.engine.seek(start);
    const before = new Set(S.project.clips.map((c) => c.id));
    actions.addText({ text, ...(duration ? { dur: duration } : {}) });
    const c = newestClip(before);
    if (style) { applyProps(c, style); changed(); }
    if (start != null) { c.start = start; changed(); }
    actions.renderInspector();
    return clipSummary(c);
  },

  async add_sticker({ emoji, start, duration, style }) {
    needProject();
    if (start != null) S.engine.seek(start);
    const before = new Set(S.project.clips.map((c) => c.id));
    actions.addSticker(emoji);
    const c = newestClip(before);
    if (start != null) c.start = start;
    if (duration) c.dur = duration;
    if (style) applyProps(c, style);
    changed();
    return clipSummary(c);
  },

  async add_sound_effect({ effect, start, volume }) {
    needProject();
    if (start != null) S.engine.seek(start);
    const before = new Set(S.project.clips.map((c) => c.id));
    await actions.addSfx(effect);
    const c = newestClip(before);
    if (!c) throw new Error(`Unknown sound effect "${effect}"`);
    if (start != null) c.start = start;
    if (volume != null) c.volume = volume;
    changed();
    return clipSummary(c);
  },

  async add_background({ color, color2, track = 'v1', start, duration = 5, style }) {
    needProject();
    if (!['v1', 'v2', 'v3'].includes(track)) throw new Error('track must be v1, v2 or v3');
    pushUndo();
    const c = makeClip('color', track, {
      color, color2: color2 || '#ffffff', gradient: !!color2, dur: duration,
      start: start ?? (track === 'v1' ? trackEnd('v1') : S.engine.time),
    });
    if (track === 'v1' && start != null) c.start = start - 0.001; // insert before the clip at that time
    if (style) applyProps(c, style);
    actions.finishAdd(c);
    return clipSummary(c);
  },

  async add_shape({ shape, start, duration = 3, style }) {
    needProject();
    pushUndo();
    const c = makeClip('shape', 't1', { shape, start: start ?? S.engine.time, dur: duration, animIn: 'pop' });
    if (style) applyProps(c, style);
    actions.finishAdd(c);
    return clipSummary(c);
  },

  async add_captions({ captions, script, start = 0, end, words_per_caption = 6, style, replace = true }) {
    needProject();
    if (style) {
      if (!CAPTION_STYLES[style]) throw new Error('Unknown caption style');
      S.project.captionStyle = style;
    }
    let list = captions;
    if (!list?.length) {
      if (!script?.trim()) throw new Error('Give either captions or script');
      const stop = end ?? (S.engine.duration > start ? S.engine.duration : start + script.split(/\s+/).length / 2.5);
      list = timeChunks(chunkScript(script, words_per_caption), start, Math.max(0.5, stop - start));
    }
    const made = addCaptions(list.map((x) => ({ text: String(x.text), start: +x.start, end: +x.end })), { replace });
    return { added: made.length, captions: made.map((c) => ({ id: c.id, text: c.text, start: r2(c.start), end: r2(c.start + c.dur) })) };
  },

  async set_keyframe({ clip_id, prop, time, value }) {
    needProject();
    const c = needClip(clip_id);
    if (!ANIM_PROPS.includes(prop)) throw new Error(`Can only animate ${ANIM_PROPS.join(', ')}`);
    if (time < c.start - 0.001 || time > c.start + c.dur + 0.001) throw new Error(`time must be between ${r2(c.start)} and ${r2(c.start + c.dur)} (inside the clip)`);
    pushUndo();
    addKey(c, prop, time, value);
    changed();
    actions.renderInspector();
    return { clip_id, prop, keyframes: c.keys[prop] };
  },

  async clear_keyframes({ clip_id, prop }) {
    needProject();
    const c = needClip(clip_id);
    pushUndo();
    for (const p of prop ? [prop] : Object.keys(c.keys || {})) {
      if (!c.keys?.[p]) continue;
      c[p] = propAt(c, p, S.engine.time);
      delete c.keys[p];
    }
    changed();
    actions.renderInspector();
    return clipSummary(c);
  },

  async auto_bleep({ sets, sound = true }) {
    needProject();
    const r = await autoBleep({ sets: sets?.length ? sets : undefined, sound });
    emit('select');
    return { censored_words: r.words, bleeps: r.bleeps, note: r.words ? undefined : 'No swear words found in the captions' };
  },
  async add_marker({ time }) {
    needProject();
    pushUndo();
    S.project.markers.push({ id: uid(), t: Math.max(0, +time) });
    S.project.markers.sort((a, b) => a.t - b.t);
    changed();
    return { markers: S.project.markers.map((m) => r2(m.t)) };
  },

  async update_clip({ clip_id, props }) {
    needProject();
    const c = needClip(clip_id);
    pushUndo();
    applyProps(c, props);
    if (c.transition && !prevMainClip(c)) c.transition = null;
    changed();
    select(c.id);
    actions.renderInspector();
    return clipSummary(c);
  },

  async split_clip({ clip_id, time }) {
    needProject();
    if (clip_id) needClip(clip_id);
    select(clip_id || null);
    S.engine.seek(time);
    const b = actions.splitAtPlayhead();
    if (!b) throw new Error('Nothing to split at that time (the time must be inside the clip)');
    return { first: clipSummary(clipById(clip_id) || S.project.clips.find((c) => c.track === b.track && Math.abs(c.start + c.dur - b.start) < 0.01) || b), second: clipSummary(b) };
  },

  async delete_clip({ clip_id }) {
    needProject();
    needClip(clip_id);
    select(clip_id);
    actions.deleteSelected();
    return { deleted: clip_id };
  },

  async duplicate_clip({ clip_id }) {
    needProject();
    needClip(clip_id);
    select(clip_id);
    const before = new Set(S.project.clips.map((c) => c.id));
    actions.duplicateSelected();
    return clipSummary(newestClip(before));
  },

  async set_transition({ clip_id, type, duration }) {
    needProject();
    const c = needClip(clip_id);
    if (c.track !== 'v1' || !prevMainClip(c)) throw new Error('Transitions go on a Main-track (v1) clip that has another clip right before it');
    select(c.id);
    actions.applyTransition(type);
    if (c.transition && duration) { c.transition.dur = duration; changed(); }
    actions.renderInspector();
    return clipSummary(c);
  },

  async extract_audio({ clip_id }) {
    needProject();
    const c = needClip(clip_id);
    if (c.type !== 'video') throw new Error('Only video clips have audio to extract');
    const before = new Set(S.project.clips.map((k) => k.id));
    actions.extractAudio(c);
    return clipSummary(newestClip(before));
  },

  async playback({ action, time }) {
    needProject();
    if (action === 'play') S.engine.play();
    else if (action === 'pause') S.engine.pause();
    else if (action === 'seek') S.engine.seek(+time || 0);
    return { playhead: r2(S.engine.time), playing: S.engine.playing };
  },

  async get_frame({ time }) {
    needProject();
    if (!S.project.clips.length) throw new Error('The timeline is empty');
    S.engine.pause();
    if (time != null) S.engine.seek(time);
    await S.engine.waitReady();
    S.engine.render();
    const src = S.engine.canvas;
    const k = Math.min(1, 960 / Math.max(src.width, src.height));
    const c = document.createElement('canvas');
    c.width = Math.round(src.width * k);
    c.height = Math.round(src.height * k);
    c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
    return { __image: c.toDataURL('image/jpeg', 0.85).split(',')[1], mimeType: 'image/jpeg', note: `Frame at ${r2(S.engine.time)}s of ${r2(S.engine.duration)}s (${S.project.ratio})` };
  },

  async undo() { needProject(); undo(); return { ok: true, can_undo: S.undoStack.length > 0 }; },
  async redo() { needProject(); redo(); return { ok: true, can_redo: S.redoStack.length > 0 }; },

  async export_video({ path, resolution = 1080, fps = 30, format = 'mp4', quality = 'high', defaultDir }) {
    needProject();
    if (S.engine.duration <= 0) throw new Error('The timeline is empty');
    const name = (S.project.name || 'Lumen export').replace(/[\\/:*?"<>|]+/g, '').trim() || 'Lumen export';
    const out = path || `${defaultDir}\\${name}.${format === 'audio' ? 'm4a' : format}`;
    const q = { good: 0.6, high: 1, best: 1.6 }[quality] || 1;
    toast('An AI assistant started an export');
    const { failed, cancelled, mime } = await runExport({ res: resolution, fps, fmt: format, q }, out);
    if (failed) throw failed;
    if (cancelled) throw new Error('Export was cancelled');
    const actual = mimeExt(mime);
    const note = out.toLowerCase().endsWith(`.${actual}`) ? undefined : `Encoded as ${mime.split(';')[0]}; you may want to rename the file to .${actual}`;
    return { saved: out, format: mime.split(';')[0], note, duration: r2(S.engine.duration), resolution, fps };
  },
};

export function initAi() {
  const native = window.lumen;
  if (!native?.onAiCommand) return;
  // One command at a time, so edits never interleave.
  let queue = Promise.resolve();
  native.onAiCommand((id, name, args) => {
    queue = queue.then(async () => {
      try {
        const fn = TOOLS[name];
        if (!fn) throw new Error(`Unknown tool ${name}`);
        const result = await fn(args || {});
        native.aiReply(id, true, result);
        emit('ai');
      } catch (err) {
        native.aiReply(id, false, err?.message || String(err));
      }
    });
  });
}
