// The editor screen: asset library, player, properties, timeline, export.
import { api, mediaKind } from './api.js';
import { Engine, TRANSITIONS, EFFECTS, ANIMS_IN, ANIMS_OUT, SHAPES, MASKS, BLENDS } from './engine.js';
import {
  S, RATIOS, TRACKS, on, emit, uid, mediaById, clipById, selectedClip, select, trackEnd, isVisual,
  makeClip, pushUndo, undo, redo, changed, scheduleSave, saveNow, prevMainClip,
  ANIM_PROPS, propAt, setAnimated, addKey, removeKey, keyAt, hasKeys, shiftKeys, isFrame, clipsOn,
} from './state.js';
import { initTimeline, renderTimeline, updatePlayhead, setZoom, zoomToFit, PEAK_RATE } from './timeline.js';
import { SFX, renderSfx, previewSfx } from './sfx.js';
import { $, $$, esc, fmtTime, toast, modal, popupMenu } from './ui.js';
import { icon } from './icons.js';
import { CAPTION_STYLES, importSubtitleFile, scriptToCaptions, restyleCaptions, captionStyleProps } from './captions.js';
import { openRecorder } from './record.js';
import { autoBleep, SWEAR_SETS } from './bleep.js';
import { fastExport, fastExportBlocker } from './fastExport.js';

let onClose = () => {};
let gesture = false;   // one undo step per slider drag / text edit
let libTab = 'media';
let inspTab = null;

const LIB_TABS = [
  ['media', 'film', 'Media'], ['audio', 'music', 'Audio'], ['text', 'text', 'Text'],
  ['captions', 'cc', 'Captions'], ['stickers', 'smile', 'Stickers'], ['elements', 'shapes', 'Elements'],
  ['effects', 'sparkles', 'Effects'], ['transitions', 'transition', 'Transitions'], ['filters', 'filter', 'Filters'],
];

const SOLIDS = ['#000000', '#ffffff', '#1a1a1d', '#FFB020', '#ff4d4d', '#ff7ab6', '#8b5cf6', '#3b82f6', '#06b6d4', '#22c55e', '#facc15', '#f97316'];
const GRADIENTS = [
  ['#FFB020', '#ff4d4d'], ['#8b5cf6', '#3b82f6'], ['#06b6d4', '#22c55e'], ['#ff7ab6', '#8b5cf6'],
  ['#111111', '#3a3a41'], ['#0f2027', '#2c5364'], ['#f97316', '#facc15'], ['#1e3a8a', '#9333ea'],
];

const TEXT_PRESETS = [
  { label: 'Title', sample: 'Title', props: { text: 'Big Title', size: 150, outline: false, shadow: true } },
  { label: 'Subtitle', sample: 'Subtitle', props: { text: 'Subtitle', size: 70, bold: false, outline: false, y: 0.12 } },
  { label: 'Caption', sample: 'Caption', props: { text: 'Caption text', size: 64, y: 0.32 } },
  { label: 'Lower third', sample: 'Name', props: { text: 'Your Name\nTitle', size: 52, outline: false, box: true, x: -0.22, y: 0.32, align: 'left' } },
  { label: 'Bold pop', sample: 'POP!', props: { text: 'POP!', size: 170, font: 'display', color: '#FFB020', animIn: 'pop' } },
  { label: 'Meme', sample: 'TOP TEXT', props: { text: 'TOP TEXT', size: 110, font: 'display', y: -0.38 } },
  { label: 'Typewriter', sample: 'Type…', props: { text: 'Once upon a time…', font: 'mono', size: 70, bold: false, outline: false, animIn: 'typewriter', animDur: 1.5 } },
  { label: 'Handwritten', sample: 'Hello', props: { text: 'Hello there', font: 'hand', size: 100, bold: false, outline: false, shadow: true, animIn: 'fade' } },
  { label: 'Highlight', sample: 'NEW', props: { text: 'NEW VIDEO', size: 90, color: '#111111', box: true, boxColor: '#FFB020', outline: false, animIn: 'slideLeft' } },
  { label: 'Cinematic', sample: 'C I N E M A', props: { text: 'THE BEGINNING', font: 'serif', size: 80, bold: false, outline: false, letter: 18, animIn: 'fade', animOut: 'fade', animDur: 1 } },
];

const STICKERS = {
  Smileys: '😀 😂 🤣 😍 🥰 😎 🤩 🥳 😭 😱 🤯 😡 🤔 🙄 😴 🤡 💀 👻 👽 🤖',
  Hands: '👍 👎 👏 🙌 🙏 👀 💪 ✌️ 🤞 👉 👆 👇 🤝 ✋ 🫶 👋',
  Symbols: '❤️ 🔥 ⭐ ✨ 💯 ✅ ❌ ⚠️ ❓ ❗ 💥 💫 💬 💭 🎉 🎊 🏆 🥇 💎 💰',
  Things: '🎮 🎬 🎵 🎧 📸 📱 💻 🚀 🚗 ⚽ 🏀 🍕 🍔 🍿 ☕ 🌈 ☀️ 🌙 ⚡ 🌊',
  Arrows: '⬆️ ⬇️ ⬅️ ➡️ ↗️ ↘️ 🔄 🔝 🆕 🆒 🆗 🔴 🟢 🟡 🔵 ⏺️',
};

const FILTER_PRESETS = {
  None: { brightness: 100, contrast: 100, saturation: 100, warmth: 0, hue: 0 },
  Vivid: { brightness: 102, contrast: 115, saturation: 145, warmth: 0, hue: 0 },
  Warm: { brightness: 103, contrast: 105, saturation: 110, warmth: 25, hue: 0 },
  Cool: { brightness: 100, contrast: 105, saturation: 90, warmth: 0, hue: -12 },
  'B&W': { brightness: 100, contrast: 120, saturation: 0, warmth: 0, hue: 0 },
  Noir: { brightness: 90, contrast: 160, saturation: 0, warmth: 0, hue: 0 },
  Vintage: { brightness: 105, contrast: 90, saturation: 80, warmth: 45, hue: 0 },
  Faded: { brightness: 110, contrast: 80, saturation: 75, warmth: 0, hue: 0 },
  Sunset: { brightness: 105, contrast: 110, saturation: 130, warmth: 30, hue: -8 },
  Teal: { brightness: 100, contrast: 115, saturation: 115, warmth: 0, hue: 170 },
  Dream: { brightness: 115, contrast: 85, saturation: 120, warmth: 10, hue: -20 },
  Moody: { brightness: 85, contrast: 125, saturation: 70, warmth: 10, hue: 0 },
};

const EFFECT_ICONS = { none: 'x', shake: 'vibrate', zoom: 'zoomIn', pulse: 'heart', glitch: 'zap', vhs: 'tv', vignette: 'aperture', pixelate: 'grid', flash: 'sun' };
const SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4];

const EXPORT_MIMES = [
  'video/mp4;codecs=avc1.640033,mp4a.40.2',
  'video/mp4;codecs=avc1.640028,mp4a.40.2',
  'video/mp4;codecs=avc1,mp4a.40.2',
  'video/mp4',
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp8,opus',
  'video/webm',
];

// =====================================================================
// Setup
// =====================================================================
export function initEditor({ onBack }) {
  onClose = onBack;
  const canvas = $('#preview');
  S.engine = new Engine(canvas);
  let inspQueued = false;
  S.engine.onTime = () => {
    updateTime(); updatePlayhead();
    // Keyframed values change with time: keep the inspector in step.
    const c = selectedClip();
    if (!S.engine.playing && c?.keys && Object.keys(c.keys).length && !inspQueued) {
      inspQueued = true;
      requestAnimationFrame(() => { inspQueued = false; if (!gesture) renderInspector(); });
    }
  };
  S.engine.onPlayState = (playing) => {
    $('#btn-play').innerHTML = icon(playing ? 'pause' : 'play');
    $('#btn-play').title = playing ? 'Pause (Space)' : 'Play (Space)';
  };
  S.engine.onRender = updateSelectionBox;

  initTimeline({ addMedia, clipMenu, openTransitions: () => setLibTab('transitions') });

  on('change', () => { renderTimeline(); updateTime(); });
  on('select', () => {
    $('#btn-extract').disabled = selectedClip()?.type !== 'video';
    inspTab = null;
    renderInspector();
    updateSelectionBox();
    if (['effects', 'transitions', 'filters'].includes(libTab)) renderLibrary();
  });
  on('history', () => {
    $('#btn-undo').disabled = !S.undoStack.length;
    $('#btn-redo').disabled = !S.redoStack.length;
  });
  on('saving', () => setSaveStatus('Saving…'));
  on('saved', () => setSaveStatus('All changes saved'));
  on('saveFailed', () => setSaveStatus('Couldn’t save', true));

  // Top bar
  $('#btn-back').addEventListener('click', closeEditor);
  $('#project-name').addEventListener('change', (e) => {
    S.project.name = e.target.value.trim() || 'Untitled project';
    e.target.value = S.project.name;
    scheduleSave();
  });
  $('#project-name').addEventListener('keydown', (e) => { if (e.key === 'Enter') e.target.blur(); });
  $('#btn-export').addEventListener('click', exportVideo);
  $('#btn-shortcuts').addEventListener('click', showShortcuts);

  // Library
  $('#lib-tabs').innerHTML = LIB_TABS.map(([id, ic, label]) =>
    `<button class="lib-tab ${id === libTab ? 'active' : ''}" data-lib="${id}">${icon(ic)}<span>${label}</span></button>`).join('');
  $('#lib-tabs').addEventListener('click', (e) => {
    const b = e.target.closest('[data-lib]');
    if (b) setLibTab(b.dataset.lib);
  });
  const lib = $('#lib-content');
  lib.addEventListener('click', onLibraryClick);
  lib.addEventListener('dblclick', (e) => {
    const item = e.target.closest('.media-item');
    if (item) addMedia(mediaById(item.dataset.id));
  });
  lib.addEventListener('dragstart', (e) => {
    const item = e.target.closest('.media-item');
    if (!item) return;
    e.dataTransfer.setData('application/x-lumen-media', item.dataset.id);
    e.dataTransfer.effectAllowed = 'copy';
  });

  // Player
  $('#btn-play').addEventListener('click', () => S.engine.toggle());
  $('#btn-start').addEventListener('click', () => S.engine.seek(0));
  $('#btn-end').addEventListener('click', () => S.engine.seek(S.engine.duration));
  $('#btn-prev-frame').addEventListener('click', () => S.engine.seek(S.engine.time - 1 / 30));
  $('#btn-next-frame').addEventListener('click', () => S.engine.seek(S.engine.time + 1 / 30));
  $('#ratio-select').innerHTML = Object.entries(RATIOS).map(([k, r]) => `<option value="${k}">${k} · ${r.label}</option>`).join('');
  $('#ratio-select').addEventListener('change', (e) => setRatio(e.target.value));
  $('#btn-snapshot').addEventListener('click', saveSnapshot);
  $('#btn-fullscreen').addEventListener('click', () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else $('#preview-stage').requestFullscreen().catch(() => {});
  });
  canvas.addEventListener('pointerdown', onPreviewPointerDown);
  canvas.addEventListener('dblclick', () => { if (!selectedClip()) S.engine.toggle(); });
  new ResizeObserver(() => S.project && updateSelectionBox()).observe($('#preview-stage'));

  // Timeline toolbar
  $('#btn-undo').addEventListener('click', undo);
  $('#btn-redo').addEventListener('click', redo);
  $('#btn-split').addEventListener('click', splitAtPlayhead);
  $('#btn-delete').addEventListener('click', deleteSelected);
  $('#btn-duplicate').addEventListener('click', duplicateSelected);
  $('#btn-freeze').addEventListener('click', freezeFrame);
  $('#btn-extract').addEventListener('click', () => extractAudio());
  $('#btn-voiceover').addEventListener('click', () => openRecorder('voice'));
  $('#btn-marker').addEventListener('click', addMarker);
  $('#btn-loop').addEventListener('click', () => {
    S.loop = !S.loop;
    S.engine.loop = S.loop;
    $('#btn-loop').classList.toggle('on', S.loop);
    toast(S.loop ? 'Loop playback on' : 'Loop playback off');
  });
  $('#btn-magnet').addEventListener('click', () => {
    S.magnetic = !S.magnetic;
    $('#btn-magnet').classList.toggle('on', S.magnetic);
    toast(S.magnetic ? 'Magnetic main track on: clips snap together' : 'Magnetic main track off: clips can have gaps');
    if (S.magnetic) { pushUndo(); changed(); }
  });
  $('#btn-snap').addEventListener('click', () => {
    S.snap = !S.snap;
    $('#btn-snap').classList.toggle('on', S.snap);
    toast(S.snap ? 'Snapping on' : 'Snapping off');
  });
  $('#btn-zoom-out').addEventListener('click', () => setZoom(S.pps / 1.3));
  $('#btn-zoom-in').addEventListener('click', () => setZoom(S.pps * 1.3));
  $('#btn-zoom-fit').addEventListener('click', zoomToFit);

  // Inspector
  const insp = $('#inspector');
  insp.addEventListener('input', onInspectorInput);
  insp.addEventListener('change', () => { gesture = false; });
  insp.addEventListener('click', onInspectorClick);

  // Drop files from the desktop anywhere in the editor.
  const view = $('#editor-view');
  view.addEventListener('dragover', (e) => {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    view.classList.add('drop-target');
  });
  view.addEventListener('dragleave', (e) => { if (!view.contains(e.relatedTarget)) view.classList.remove('drop-target'); });
  view.addEventListener('drop', (e) => {
    view.classList.remove('drop-target');
    if (!e.dataTransfer.files.length) return;
    e.preventDefault();
    importMedia(api.filesFromDrop(e.dataTransfer.files), true);
  });

  document.addEventListener('keydown', onKey);
}

export async function openEditor(project, { importNow = false } = {}) {
  // Fill in any fields missing from older project files.
  project.media ||= [];
  project.clips ||= [];
  project.bg ||= '#000000';
  project.trackState ||= {};
  project.markers ||= [];
  project.clips = project.clips.map((c) => makeClip(c.type, c.track, c));

  S.project = project;
  S.selectedId = null;
  S.undoStack = [];
  S.redoStack = [];
  S.engine.setProject(project);

  $('#home-view').hidden = true;
  $('#editor-view').hidden = false;
  $('#project-name').value = project.name;
  $('#ratio-select').value = project.ratio;
  setSaveStatus('All changes saved');
  emit('history');
  libTab = 'media';
  setLibTab('media');
  renderInspector();
  renderTimeline();
  updateTime();
  requestAnimationFrame(() => (project.clips.length ? zoomToFit() : setZoom(80)));

  // Re-check media files: they may have been moved or deleted since last time.
  for (const m of project.media) {
    probe(m, !m.frames && m.kind === 'video').then(() => {
      if (S.project !== project) return;
      renderLibrary(); S.engine.render(); renderTimeline();
      if (m.kind === 'audio' && !m.peaks) computePeaks(m);
    });
  }

  if (importNow) importMedia(await api.pickMedia(), true);
}

async function closeEditor() {
  if (S.exporting || S.recording) return;
  if (document.fullscreenElement) document.exitFullscreen();
  S.engine.pause();
  await saveNow();
  S.engine.setProject(null);
  S.project = null;
  $('#editor-view').hidden = true;
  $('#home-view').hidden = false;
  onClose();
}

function setSaveStatus(text, error = false) {
  const el = $('#save-status');
  el.textContent = text;
  el.classList.toggle('error', error);
}

function updateTime() {
  if (!S.project) return;
  $('#time-now').textContent = fmtTime(S.engine.time, true);
  $('#time-total').textContent = fmtTime(S.engine.duration, true);
}

function setRatio(r) {
  if (!RATIOS[r] || S.project.ratio === r) return;
  pushUndo();
  S.project.ratio = r;
  S.engine.resize();
  $('#ratio-select').value = r;
  changed();
  renderInspector();
}

// =====================================================================
// Media import & analysis
// =====================================================================
async function importMedia(entries, addToTimeline = false) {
  if (!entries?.length) return [];
  const added = [];
  for (const entry of entries) {
    const kind = entry.kind || mediaKind(entry.name);
    if (!kind) { toast(`“${entry.name}” isn’t a video, audio or image file`); continue; }
    const m = { id: uid(), name: entry.name, path: entry.path, kind, duration: 5, width: 0, height: 0, thumb: '', loading: true };
    S.project.media.push(m);
    added.push(m);
  }
  if (!added.length) return [];
  setLibTab(added.every((m) => m.kind === 'audio') ? 'audio' : 'media');
  await Promise.all(added.map((m) => probe(m, true)));
  renderLibrary();
  scheduleSave();
  if (addToTimeline) for (const m of added) if (!m.error) addMedia(m);
  for (const m of added) if (m.kind === 'audio' && !m.error) computePeaks(m);
  const bad = added.filter((m) => m.error);
  if (bad.length) toast(`Couldn’t open ${bad.map((m) => m.name).join(', ')}. Try converting to MP4.`);
  return added;
}

// Recordings (WebM from MediaRecorder) report an unknown length until you
// seek to the end once.
function realDuration(el) {
  if (Number.isFinite(el.duration) && el.duration > 0) return Promise.resolve(el.duration);
  return new Promise((resolve) => {
    const done = () => {
      el.removeEventListener('durationchange', check);
      clearTimeout(timer);
      const d = el.duration;
      el.currentTime = 0;
      resolve(Number.isFinite(d) && d > 0 ? d : 5);
    };
    const check = () => { if (Number.isFinite(el.duration)) done(); };
    const timer = setTimeout(done, 5000);
    el.addEventListener('durationchange', check);
    el.currentTime = 1e9;
  });
}

// Reads duration/size, grabs a thumbnail and a filmstrip of frames.
function probe(m, full) {
  return new Promise((resolve) => {
    const url = api.mediaUrl(m.path);
    let done = false;
    const finish = (err) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      m.loading = false;
      m.error = !!err;
      resolve();
    };
    const timer = setTimeout(() => finish(true), 20000);

    if (m.kind === 'image') {
      const img = new Image();
      img.onload = () => {
        m.width = img.naturalWidth; m.height = img.naturalHeight;
        if (full || !m.thumb) m.thumb = makeThumb(img, m.width, m.height, 90);
        finish();
      };
      img.onerror = () => finish(true);
      img.src = url;
      return;
    }

    const el = document.createElement(m.kind === 'audio' ? 'audio' : 'video');
    el.preload = 'auto';
    el.muted = true;
    el.onerror = () => finish(true);
    el.onloadedmetadata = async () => {
      el.onloadedmetadata = null;
      m.duration = await realDuration(el);
      if (m.kind === 'audio' || !full) { el.removeAttribute('src'); el.load(); return finish(); }
      m.width = el.videoWidth; m.height = el.videoHeight;
      const seekTo = (t) => new Promise((r) => { el.onseeked = r; el.currentTime = t; });
      try {
        const n = Math.max(2, Math.min(16, Math.ceil(m.duration / 2)));
        const frames = [];
        for (let i = 0; i < n; i++) {
          await seekTo(((i + 0.5) / n) * m.duration);
          frames.push(makeThumb(el, el.videoWidth, el.videoHeight, 60, 0.6));
        }
        m.frames = frames;
        m.thumb = frames[Math.floor(n / 3)] || frames[0];
      } catch { /* thumbnails are optional */ }
      el.removeAttribute('src');
      el.load();
      finish();
    };
    el.src = url;
  });
}

function makeThumb(src, w, h, height, q = 0.7) {
  try {
    const c = document.createElement('canvas');
    c.height = height;
    c.width = Math.max(1, Math.round((height * w) / h)) || Math.round(height * 16 / 9);
    c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', q);
  } catch {
    return '';
  }
}

// Loudness over time, for waveforms on audio clips.
async function computePeaks(m) {
  if (m.peaks || m.peaksPending) return;
  m.peaksPending = true;
  try {
    const res = await fetch(api.mediaUrl(m.path));
    const buf = await res.arrayBuffer();
    if (buf.byteLength > 400e6) return;
    const audio = await S.engine.audioCtx.decodeAudioData(buf);
    const ch = audio.getChannelData(0);
    const per = Math.max(1, Math.floor(audio.sampleRate / PEAK_RATE));
    const peaks = [];
    let max = 0;
    for (let i = 0; i < ch.length; i += per) {
      let p = 0;
      for (let j = i; j < Math.min(i + per, ch.length); j += 4) p = Math.max(p, Math.abs(ch[j]));
      peaks.push(p);
      max = Math.max(max, p);
    }
    m.peaks = peaks.map((p) => Math.round((p / (max || 1)) * 100) / 100);
    if (S.project?.media.includes(m)) { renderTimeline(); scheduleSave(); }
  } catch (err) {
    console.warn('No waveform for', m.name, err);
  } finally {
    delete m.peaksPending;
  }
}

// =====================================================================
// Library (left panel)
// =====================================================================
function setLibTab(tab) {
  libTab = tab;
  $$('.lib-tab').forEach((b) => b.classList.toggle('active', b.dataset.lib === tab));
  renderLibrary();
}

function mediaItemHtml(m) {
  const used = S.project.clips.some((c) => c.mediaId === m.id);
  const thumb = m.thumb ? `style="background-image:url('${m.thumb}')"` : '';
  const glyph = m.loading ? '<span class="spinner"></span>'
    : m.error ? icon('alert')
    : !m.thumb ? icon(m.kind === 'audio' ? 'music' : m.kind === 'image' ? 'image' : 'film') : '';
  const dur = m.kind === 'image' ? 'Photo' : fmtTime(m.duration);
  return `
    <div class="media-item ${m.error ? 'broken' : ''}" draggable="${!m.error && !m.loading}" data-id="${m.id}" title="${esc(m.name)}">
      <div class="media-thumb kind-${m.kind}" ${thumb}>
        ${glyph}
        <span class="media-dur">${dur}</span>
        ${used ? `<span class="media-used" title="Used in timeline">${icon('check')}</span>` : ''}
        <button class="media-add" data-add title="Add to timeline">${icon('plus')}</button>
      </div>
      <div class="media-name"><span>${esc(m.name)}</span><button class="media-more" data-more title="More">${icon('more')}</button></div>
    </div>`;
}

function shapeSvg(k) {
  const p = {
    rect: '<rect x="-9" y="-7" width="18" height="14" rx="2"/>',
    circle: '<circle r="8"/>',
    triangle: '<path d="M0-8 9 7H-9z"/>',
    star: '<path d="M0-9 2.6-3.6 8.6-2.8 4.2 1.4 5.3 7.3 0 4.5-5.3 7.3-4.2 1.4-8.6-2.8-2.6-3.6z"/>',
    heart: '<path d="M0 8C-11 1-8-9 0-4 8-9 11 1 0 8z"/>',
    diamond: '<path d="M0-9 8 0 0 9-8 0z"/>',
    hexagon: '<path d="M9 0 4.5 7.8h-9L-9 0l4.5-7.8h9z"/>',
    arrow: '<path d="M-9-3h10v-5l8 8-8 8v-5H-9z"/>',
    line: '<rect x="-10" y="-1.2" width="20" height="2.4" rx="1"/>',
  };
  return p[k] || p.rect;
}

const libHead = (title, extra = '') => `<div class="lib-head"><h3>${title}</h3>${extra}</div>`;

function renderLibrary() {
  if (!S.project) return;
  const el = $('#lib-content');
  const sel = selectedClip();
  let html = '';

  if (libTab === 'media') {
    const media = S.project.media.filter((m) => m.kind !== 'audio');
    html = `
      <button class="import-btn" data-act="import">${icon('upload')}<span><b>Import</b><small>Videos and photos</small></span></button>
      <div class="rec-row">
        <button class="rec-btn" data-record="screen">${icon('monitor')}<span>Record screen</span></button>
        <button class="rec-btn" data-record="camera">${icon('webcam')}<span>Record camera</span></button>
        <button class="rec-btn" data-record="voice">${icon('mic')}<span>Voiceover</span></button>
      </div>
      ${media.length ? `<div class="media-grid">${media.map(mediaItemHtml).join('')}</div>`
        : `<div class="lib-empty">${icon('film')}<p>Drag files here or click Import.</p><p class="muted small">MP4, MOV, WebM, JPG, PNG, GIF…</p></div>`}`;
  } else if (libTab === 'audio') {
    const audio = S.project.media.filter((m) => m.kind === 'audio' && !m.sfx);
    html = `
      <button class="import-btn" data-act="import">${icon('upload')}<span><b>Import audio</b><small>MP3, WAV, M4A…</small></span></button>
      <button class="import-btn" data-record="voice">${icon('mic')}<span><b>Record voiceover</b><small>Talk over your video while it plays</small></span></button>
      ${audio.length ? `${libHead('Your audio')}<div class="audio-list">${audio.map((m) => `
        <div class="audio-row media-item" draggable="true" data-id="${m.id}">
          <span class="audio-ic">${icon('music')}</span>
          <span class="audio-name">${esc(m.name)}<small>${fmtTime(m.duration)}</small></span>
          <button class="icon-btn sm" data-add title="Add to timeline">${icon('plus')}</button>
        </div>`).join('')}</div>` : ''}
      ${libHead('Sound effects', '<span class="muted small">Free, built in</span>')}
      <div class="audio-list">${SFX.map((s) => `
        <div class="audio-row">
          <button class="audio-ic play" data-sfx-play="${s.id}" title="Preview">${icon('play')}</button>
          <span class="audio-name">${esc(s.name)}<small>${s.len.toFixed(1)}s</small></span>
          <button class="icon-btn sm" data-sfx-add="${s.id}" title="Add at playhead">${icon('plus')}</button>
        </div>`).join('')}</div>`;
  } else if (libTab === 'text') {
    html = `
      <button class="import-btn" data-text="default">${icon('plus')}<span><b>Add text</b><small>Plain text at the playhead</small></span></button>
      ${libHead('Styles')}
      <div class="tile-grid">${TEXT_PRESETS.map((p, i) => `
        <button class="tile text-tile" data-text="${i}" title="Add ${esc(p.label)}">
          <span class="tp-sample tp-${i}">${esc(p.sample)}</span><span class="tile-label">${esc(p.label)}</span>
        </button>`).join('')}</div>`;
  } else if (libTab === 'captions') {
    const caps = S.project.clips.filter((c) => c.track === 't2');
    html = `
      <button class="import-btn" data-cap="script">${icon('pencil')}<span><b>Captions from a script</b><small>Paste what’s said; Lumen times it for you</small></span></button>
      <button class="import-btn" data-cap="file">${icon('upload2')}<span><b>Import subtitle file</b><small>.srt or .vtt</small></span></button>
      <button class="import-btn" data-cap="one">${icon('plus')}<span><b>Add one caption</b><small>At the playhead</small></span></button>
      <button class="import-btn" data-cap="bleep">${icon('volumeOff')}<span><b>Auto bleep swears</b><small>Censors captions and bleeps the sound</small></span></button>
      ${libHead('Caption style', caps.length ? `<span class="muted small">${caps.length} caption${caps.length === 1 ? '' : 's'}</span>` : '')}
      <p class="lib-hint">${caps.length ? 'Click a style to restyle every caption.' : 'Pick a style, then add captions.'}</p>
      <div class="tile-grid">${Object.entries(CAPTION_STYLES).map(([k, s]) => `
        <button class="tile text-tile cap-tile" data-cap-style="${k}">
          <span class="cap-sample" style="font-family:${s.preview.font};color:${s.color};${s.box ? `background:${s.boxColor};padding:2px 8px;border-radius:4px;` : ''}${s.outline ? `-webkit-text-stroke:3px ${s.outlineColor};paint-order:stroke fill;` : ''}">${esc(s.preview.text)}</span>
          <span class="tile-label">${esc(s.label)}</span>
        </button>`).join('')}</div>
      ${caps.length ? `<button class="btn small ghost danger-text" data-cap="clear">${icon('trash')}Remove all captions</button>` : ''}`;
  } else if (libTab === 'elements') {
    html = `${libHead('Backgrounds')}
      <p class="lib-hint">A solid color or gradient clip. Great behind text or as an intro card.</p>
      <div class="swatch-grid">${SOLIDS.map((c) => `<button class="swatch" data-bg="${c}" style="background:${c}" title="Add ${c}"></button>`).join('')}
        ${GRADIENTS.map(([a, b]) => `<button class="swatch" data-bg="${a}" data-bg2="${b}" style="background:linear-gradient(135deg,${a},${b})" title="Add gradient"></button>`).join('')}</div>
      ${libHead('Shapes')}
      <div class="tile-grid three">${Object.entries(SHAPES).map(([k, label]) => `
        <button class="tile shape-tile" data-shape-add="${k}">
          <svg viewBox="-12 -12 24 24" class="shape-prev">${shapeSvg(k)}</svg><span class="tile-label">${label}</span>
        </button>`).join('')}</div>`;
  } else if (libTab === 'stickers') {
    html = Object.entries(STICKERS).map(([cat, list]) => `
      ${libHead(cat)}
      <div class="sticker-grid">${list.split(' ').map((s) => `<button class="sticker" data-sticker="${s}" title="Add sticker">${s}</button>`).join('')}</div>`).join('');
  } else if (libTab === 'effects') {
    const target = sel && isVisual(sel) ? sel : null;
    html = `${libHead('Video effects')}
      <p class="lib-hint">${target ? 'Click an effect to apply it to the selected clip.' : 'Select a clip in the timeline, then pick an effect.'}</p>
      <div class="tile-grid three">${Object.entries(EFFECTS).map(([k, label]) => `
        <button class="tile fx-tile ${target?.effect === k ? 'active' : ''}" data-effect="${k}">
          ${icon(EFFECT_ICONS[k] || 'sparkles')}<span class="tile-label">${label}</span>
        </button>`).join('')}</div>`;
  } else if (libTab === 'transitions') {
    const target = transitionTarget();
    html = `${libHead('Transitions')}
      <p class="lib-hint">${target ? `Applies between clip ${S.project.clips.filter((c) => c.track === 'v1' && c.start < target.start).length} and ${S.project.clips.filter((c) => c.track === 'v1' && c.start <= target.start).length} on the Main track.`
        : 'Put two clips next to each other on the Main track. Then select the second one, or click the + between them.'}</p>
      <div class="tile-grid three">${Object.entries({ none: 'None', ...TRANSITIONS }).map(([k, label]) => `
        <button class="tile tr-tile ${(target?.transition?.type || 'none') === k && target ? 'active' : ''}" data-transition="${k}">
          <span class="tr-demo tr-${k}"><i></i><b></b></span><span class="tile-label">${label}</span>
        </button>`).join('')}</div>`;
  } else if (libTab === 'filters') {
    const target = sel && (sel.type === 'video' || sel.type === 'image') ? sel : null;
    const thumb = (target && mediaById(target.mediaId)?.thumb) || S.project.media.find((m) => m.thumb)?.thumb || '';
    html = `${libHead('Filters')}
      <p class="lib-hint">${target ? 'Click a filter to apply it to the selected clip.' : 'Select a video or photo clip, then pick a filter.'}</p>
      <div class="tile-grid three">${Object.entries(FILTER_PRESETS).map(([k, f]) => `
        <button class="tile filter-tile" data-filter="${k}">
          <span class="filter-prev" style="${thumb ? `background-image:url('${thumb}');` : ''}filter:brightness(${f.brightness}%) contrast(${f.contrast}%) saturate(${f.saturation}%) sepia(${f.warmth}%) hue-rotate(${f.hue}deg)"></span>
          <span class="tile-label">${k}</span>
        </button>`).join('')}</div>`;
  }
  el.innerHTML = html;
}

async function onLibraryClick(e) {
  const t = e.target;
  if (t.closest('[data-act="import"]')) return importMedia(await api.pickMedia());
  const rec = t.closest('[data-record]');
  if (rec) return openRecorder(rec.dataset.record);

  const cap = t.closest('[data-cap]')?.dataset.cap;
  if (cap === 'script') return scriptToCaptions();
  if (cap === 'file') return importSubtitleFile();
  if (cap === 'bleep') return openAutoBleep();
  if (cap === 'one') {
    pushUndo();
    finishAdd(makeClip('text', 't2', { ...captionStyleProps(), text: 'Caption', start: S.engine.time, dur: 2, caption: true }));
    inspTab = 'Text'; renderInspector();
    setTimeout(() => $('#inspector textarea')?.select());
    return;
  }
  if (cap === 'clear') {
    pushUndo();
    S.project.clips = S.project.clips.filter((c) => c.track !== 't2');
    if (!clipById(S.selectedId)) S.selectedId = null;
    changed(); emit('select'); renderLibrary();
    return;
  }
  const capStyle = t.closest('[data-cap-style]');
  if (capStyle) {
    S.project.captionStyle = capStyle.dataset.capStyle;
    restyleCaptions(CAPTION_STYLES[capStyle.dataset.capStyle]);
    renderLibrary(); renderInspector();
    return;
  }

  const bg = t.closest('[data-bg]');
  if (bg) return addColor(bg.dataset.bg, bg.dataset.bg2);
  const shp = t.closest('[data-shape-add]');
  if (shp) return addShape(shp.dataset.shapeAdd);

  const item = t.closest('.media-item');
  if (item) {
    const m = mediaById(item.dataset.id);
    if (t.closest('[data-add]')) return addMedia(m);
    const more = t.closest('[data-more]');
    if (more) return mediaMenu(more, m);
    return;
  }

  const sfxPlay = t.closest('[data-sfx-play]');
  if (sfxPlay) return previewSfx(sfxPlay.dataset.sfxPlay);
  const sfxAdd = t.closest('[data-sfx-add]');
  if (sfxAdd) return addSfx(sfxAdd.dataset.sfxAdd);

  const text = t.closest('[data-text]');
  if (text) return addText(text.dataset.text === 'default' ? {} : TEXT_PRESETS[+text.dataset.text].props);

  const sticker = t.closest('[data-sticker]');
  if (sticker) return addSticker(sticker.dataset.sticker);

  const fx = t.closest('[data-effect]');
  if (fx) {
    const c = selectedClip();
    if (!c || !isVisual(c)) return toast('Select a clip in the timeline first');
    pushUndo();
    c.effect = fx.dataset.effect;
    changed(); renderLibrary(); renderInspector();
    return;
  }

  const tr = t.closest('[data-transition]');
  if (tr) return applyTransition(tr.dataset.transition);

  const filter = t.closest('[data-filter]');
  if (filter) {
    const c = selectedClip();
    if (!c || !(c.type === 'video' || c.type === 'image')) return toast('Select a video or photo clip first');
    pushUndo();
    Object.assign(c, FILTER_PRESETS[filter.dataset.filter]);
    changed(); renderInspector();
  }
}

function mediaMenu(anchor, m) {
  popupMenu(anchor, [
    { label: 'Add to timeline', icon: 'plus', onClick: () => addMedia(m) },
    ...(m.kind === 'video' ? [{ label: 'Extract audio (sound only)', icon: 'music', onClick: () => addMediaAudioOnly(m) }] : []),
    {
      label: 'Remove from project', icon: 'trash', danger: true, onClick: () => {
        pushUndo();
        S.project.clips = S.project.clips.filter((c) => c.mediaId !== m.id);
        S.project.media = S.project.media.filter((x) => x.id !== m.id);
        if (!clipById(S.selectedId)) S.selectedId = null;
        renderLibrary(); changed(); emit('select');
      },
    },
  ]);
}

// =====================================================================
// Adding things to the timeline
// =====================================================================
function finishAdd(c) {
  S.project.clips.push(c);
  S.selectedId = c.id;
  changed();
  emit('select');
  renderLibrary();
}

function addMedia(m, track, time) {
  if (!m) return;
  if (m.loading) return toast('Still loading that file…');
  if (m.error) return toast(`Lumen can’t play “${m.name}”. Try converting it to MP4.`);
  const tr = TRACKS.find((t) => t.id === track);
  if (!tr || !tr.accepts.includes(m.kind)) track = m.kind === 'audio' ? (m.sfx ? 'a1' : 'a2') : 'v1';

  let start;
  if (time == null) {
    start = track === 'v1' ? trackEnd('v1') : S.engine.time;
  } else if (track === 'v1' && S.magnetic) {
    // Insert at the nearest clip boundary on the main track.
    const hit = S.project.clips.find((c) => c.track === 'v1' && time >= c.start && time < c.start + c.dur);
    start = hit ? (time > hit.start + hit.dur / 2 ? hit.start + hit.dur - 0.001 : hit.start - 0.001) : time;
  } else {
    start = time;
  }

  pushUndo();
  finishAdd(makeClip(m.kind, track, { mediaId: m.id, start, dur: m.kind === 'image' ? 5 : m.duration }));
}

async function openAutoBleep() {
  if (!S.project.clips.some((c) => c.type === 'text' && (c.track === 't2' || c.caption))) {
    toast('Add captions first: Auto bleep finds swears in your captions.');
    return;
  }
  const opts = await modal({
    title: 'Auto bleep swears',
    body: `<p class="muted small">Lumen finds swear words in your captions, censors them (F***IN') and bleeps the sound when they're said.</p>
      <div class="bleep-opts">
        ${Object.entries(SWEAR_SETS).map(([k, s]) => `<label class="check"><input type="checkbox" data-set="${k}" ${k === 'mild' ? '' : 'checked'}> ${esc(s.label)}</label>`).join('')}
      </div>
      <div class="seg bleep-mode">
        <label><input type="radio" name="bleep-mode" value="tone" checked> Bleep sound</label>
        <label><input type="radio" name="bleep-mode" value="mute"> Mute only</label>
      </div>`,
    buttons: [
      { label: 'Cancel', value: () => null },
      { label: 'Bleep them', primary: true, value: (w) => ({
        sets: [...w.querySelectorAll('[data-set]:checked')].map((x) => x.dataset.set),
        sound: w.querySelector('[name=bleep-mode]:checked').value === 'tone',
      }) },
    ],
  });
  if (!opts) return;
  if (!opts.sets.length) { toast('Pick at least one kind of word'); return; }
  const r = await autoBleep(opts);
  emit('select'); renderLibrary(); renderInspector();
  toast(r.words ? `Bleeped ${r.words} word${r.words === 1 ? '' : 's'}` : 'No swear words found in the captions');
}

async function addSfx(id) {
  const s = SFX.find((x) => x.id === id);
  let m = S.project.media.find((x) => x.sfx === id);
  if (!m) {
    m = { id: uid(), name: s.name, path: await renderSfx(id), kind: 'audio', duration: s.len, sfx: id };
    S.project.media.push(m);
    computePeaks(m);
  }
  pushUndo();
  finishAdd(makeClip('audio', 'a1', { mediaId: m.id, start: S.engine.time, dur: s.len }));
}

function addText(props) {
  pushUndo();
  finishAdd(makeClip('text', 't1', { start: S.engine.time, ...props }));
  inspTab = 'Text';
  renderInspector();
  setTimeout(() => $('#inspector textarea')?.select());
}

function addSticker(emoji) {
  pushUndo();
  finishAdd(makeClip('sticker', 't1', { start: S.engine.time, text: emoji, animIn: 'pop' }));
}

// Solid color / gradient clip, added to the end of the Main track (like a title card).
function addColor(color, color2) {
  pushUndo();
  finishAdd(makeClip('color', 'v1', { start: trackEnd('v1'), dur: 4, color, color2: color2 || '#ffffff', gradient: !!color2 }));
  S.engine.seek(selectedClip().start);
  toast('Background added at the end of the Main track. Drag it anywhere.');
}

function addShape(kind) {
  pushUndo();
  const props = { start: S.engine.time, shape: kind, animIn: 'pop' };
  if (kind === 'line') Object.assign(props, { w: 700, h: 60 });
  if (kind === 'arrow') Object.assign(props, { w: 500, h: 260 });
  if (kind === 'rect') Object.assign(props, { w: 600, h: 340 });
  finishAdd(makeClip('shape', 't1', props));
}

// ---------- clipboard ----------
function copySelected(cut = false) {
  const c = selectedClip();
  if (!c) return toast('Select a clip first');
  S.clipboard = structuredClone(c);
  if (cut) deleteSelected(); else toast('Copied');
}

function paste() {
  if (!S.clipboard) return toast('Nothing to paste. Copy a clip with Ctrl+C first');
  const src = S.clipboard;
  if (src.mediaId && !mediaById(src.mediaId)) return toast('That clip’s file was removed from the project');
  pushUndo();
  const c = { ...structuredClone(src), id: uid(), transition: null };
  const t = S.engine.time;
  if (c.track === 'v1' && S.magnetic) {
    const hit = S.project.clips.find((k) => k.track === 'v1' && t >= k.start && t < k.start + k.dur);
    c.start = hit ? hit.start + hit.dur - 0.001 : trackEnd('v1');
  } else c.start = t;
  finishAdd(c);
}

// Delete and pull everything after it on the same track to the left.
function rippleDelete() {
  const c = selectedClip();
  if (!c) return toast('Select a clip first');
  pushUndo();
  const end = c.start + c.dur;
  S.project.clips = S.project.clips.filter((k) => k.id !== c.id);
  for (const k of S.project.clips) if (k.track === c.track && k.start >= end - 0.001) k.start -= c.dur;
  S.selectedId = null;
  changed(); emit('select'); renderLibrary();
}

// Close every gap on the selected clip's track (or all non-main tracks).
function closeGaps() {
  const c = selectedClip();
  const tracks = c ? [c.track] : TRACKS.map((t) => t.id).filter((id) => id !== 'v1');
  pushUndo();
  for (const tr of tracks) {
    let t = 0;
    for (const k of clipsOn(tr)) { if (k.start > t) k.start = t; t = Math.max(t, k.start + k.dur); }
  }
  changed();
  toast(c ? 'Gaps closed on this track' : 'Gaps closed');
}

function addMarker() {
  if (!S.project) return;
  const t = Math.round(S.engine.time * 100) / 100;
  if (S.project.markers.some((m) => Math.abs(m.t - t) < 0.05)) return toast('There’s already a marker here');
  pushUndo();
  S.project.markers.push({ id: uid(), t });
  S.project.markers.sort((a, b) => a.t - b.t);
  changed();
  toast('Marker added (M)');
}

function jumpMarker(dir) {
  const t = S.engine.time;
  const pts = [...S.project.markers.map((m) => m.t), ...S.project.clips.flatMap((c) => [c.start, c.start + c.dur]), 0, S.engine.duration];
  const sorted = [...new Set(pts.map((p) => Math.round(p * 1000) / 1000))].sort((a, b) => a - b);
  const next = dir > 0 ? sorted.find((p) => p > t + 0.01) : [...sorted].reverse().find((p) => p < t - 0.01);
  if (next != null) S.engine.seek(next);
}

function transitionTarget() {
  const sel = selectedClip();
  if (sel && sel.track === 'v1' && prevMainClip(sel)) return sel;
  // Otherwise: the main-track cut closest to the playhead.
  let best = null, bestD = Infinity;
  for (const c of S.project.clips) {
    if (c.track !== 'v1' || !prevMainClip(c)) continue;
    const d = Math.abs(c.start - S.engine.time);
    if (d < bestD) { best = c; bestD = d; }
  }
  return best;
}

function applyTransition(type) {
  const c = transitionTarget();
  if (!c) return toast('You need two clips side by side on the Main track for a transition');
  pushUndo();
  c.transition = type === 'none' ? null : { type, dur: c.transition?.dur || 0.6 };
  S.selectedId = c.id;
  changed();
  emit('select');
  if (c.transition) S.engine.seek(Math.max(0, c.start - 0.3));
  toast(type === 'none' ? 'Transition removed' : `${TRANSITIONS[type]} added`);
}

// =====================================================================
// Editing commands
// =====================================================================
function splitAtPlayhead() {
  const t = S.engine.time;
  const inside = (c) => t > c.start + 0.05 && t < c.start + c.dur - 0.05;
  let c = selectedClip();
  if (!c || !inside(c)) c = S.project.clips.find((k) => k.track === 'v1' && inside(k));
  if (!c) { toast('Move the playhead over a clip to split it'); return null; }
  pushUndo();
  const off = t - c.start;
  const b = { ...structuredClone(c), id: uid(), start: t, dur: c.dur - off, fadeIn: 0, animIn: 'none', transition: null };
  if (c.type === 'video' || c.type === 'audio') b.in = c.in + off * (c.speed || 1);
  shiftKeys(b, off);
  c.dur = off;
  c.fadeOut = 0;
  c.animOut = 'none';
  S.project.clips.push(b);
  S.selectedId = b.id;
  changed();
  emit('select');
  return b;
}

function deleteSelected() {
  const c = selectedClip();
  if (!c) return toast('Select a clip first');
  pushUndo();
  S.project.clips = S.project.clips.filter((k) => k.id !== c.id);
  S.selectedId = null;
  changed();
  emit('select');
  renderLibrary();
}

function duplicateSelected() {
  const c = selectedClip();
  if (!c) return toast('Select a clip first');
  pushUndo();
  const copy = { ...structuredClone(c), id: uid(), transition: null, start: c.track === 'v1' && S.magnetic ? c.start + 0.001 : c.start + c.dur };
  S.project.clips.push(copy);
  S.selectedId = copy.id;
  changed();
  emit('select');
}

// Holds the current video frame for 2 seconds.
function freezeFrame() {
  const t = S.engine.time;
  let c = selectedClip();
  const activeVideo = (k) => k.type === 'video' && t >= k.start && t < k.start + k.dur;
  if (!c || !activeVideo(c)) c = S.project.clips.find((k) => k.track === 'v1' && activeVideo(k));
  if (!c) return toast('Move the playhead over a video clip to freeze a frame');
  const e = S.engine.els.get(c.id);
  if (!e || e.el.readyState < 2) return toast('The frame isn’t ready yet. Try again in a moment.');

  const v = e.el;
  const k = Math.min(1, 1920 / Math.max(v.videoWidth, v.videoHeight));
  const cv = document.createElement('canvas');
  cv.width = Math.round(v.videoWidth * k);
  cv.height = Math.round(v.videoHeight * k);
  cv.getContext('2d').drawImage(v, 0, 0, cv.width, cv.height);
  const m = {
    id: uid(), name: `Freeze ${fmtTime(t)}`, path: cv.toDataURL('image/jpeg', 0.9), kind: 'image',
    duration: 2, width: cv.width, height: cv.height, thumb: makeThumb(cv, cv.width, cv.height, 90),
  };

  pushUndo();
  S.project.media.push(m);
  const inside = t > c.start + 0.05 && t < c.start + c.dur - 0.05;
  const at = inside ? t : c.start + c.dur;
  if (inside) {
    const off = t - c.start;
    const b = { ...structuredClone(c), id: uid(), start: t, dur: c.dur - off, in: c.in + off * (c.speed || 1), fadeIn: 0, animIn: 'none', transition: null };
    shiftKeys(b, off);
    c.dur = off;
    c.fadeOut = 0;
    S.project.clips.push(b);
  }
  // Without the magnetic track, push later clips right to make room.
  if (!(S.magnetic && c.track === 'v1')) {
    for (const k2 of S.project.clips) if (k2.track === c.track && k2 !== c && k2.start >= at - 0.0001) k2.start += 2;
  }
  const still = makeClip('image', c.track, {
    mediaId: m.id, start: at, dur: 2,
    fit: c.fit, bgBlur: c.bgBlur, scale: c.scale, x: c.x, y: c.y, rotation: c.rotation, flipH: c.flipH, flipV: c.flipV,
    brightness: c.brightness, contrast: c.contrast, saturation: c.saturation, warmth: c.warmth, hue: c.hue,
  });
  if (S.magnetic && c.track === 'v1') still.start -= 0.0005; // sort before the second half
  S.project.clips.push(still);
  S.selectedId = still.id;
  changed();
  emit('select');
  renderLibrary();
  toast('Frame frozen for 2 seconds');
}

// First audio track with room for [start, start + dur].
function freeAudioTrack(start, dur) {
  const free = (t) => !S.project.clips.some((x) => x.track === t && x.start < start + dur - 1e-3 && x.start + x.dur > start + 1e-3);
  return ['a1', 'a2', 'a3'].find(free) || 'a1';
}

const TRACK_NAMES = { a1: 'Audio', a2: 'Music', a3: 'Voiceover' };

// Like CapCut's "Extract audio": the sound becomes its own clip under the video, and the video goes silent.
// Volume changes (keyframes, bleeps, fades) move to the new audio clip.
function extractAudio(c) {
  c ||= selectedClip();
  if (c?.type !== 'video') { toast('Select a video clip to extract its audio'); return; }
  const m = mediaById(c.mediaId);
  if (m && m.hasAudio === false) { toast('This clip has no sound'); return; }
  const already = S.project.clips.some((x) => x.type === 'audio' && x.mediaId === c.mediaId &&
    Math.abs(x.start - c.start) < 1e-3 && Math.abs(x.in - c.in) < 1e-3);
  if (already && c.volume === 0 && !c.keys?.volume) { toast('Audio already extracted from this clip'); return; }
  pushUndo();
  const track = freeAudioTrack(c.start, c.dur);
  const a = makeClip('audio', track, {
    mediaId: c.mediaId, start: c.start, dur: c.dur, in: c.in, speed: c.speed, volume: c.volume ?? 1,
    fadeIn: c.fadeIn, fadeOut: c.fadeOut, name: m?.name,
  });
  if (c.keys?.volume) {
    a.keys = { volume: c.keys.volume.map((k) => ({ ...k })) };
    delete c.keys.volume;
    if (!Object.keys(c.keys).length) c.keys = null;
  }
  c.volume = 0;
  S.project.clips.push(a);
  S.selectedId = a.id;
  changed();
  emit('select');
  computePeaks(m);
  toast(`Audio extracted to the ${TRACK_NAMES[track]} track. The video is now silent.`);
}

// Extract audio straight from a file in the media panel: just its sound, at the playhead.
function addMediaAudioOnly(m) {
  if (m?.kind !== 'video') return;
  pushUndo();
  const start = S.engine.time, dur = m.duration || 5;
  const a = makeClip('audio', freeAudioTrack(start, dur), { mediaId: m.id, start, dur, in: 0, name: m.name });
  computePeaks(m);
  finishAdd(a);
  toast('Added the sound from this video, without the picture');
}

function setSpeed(c, s) {
  s = Math.max(0.1, Math.min(8, s));
  const m = mediaById(c.mediaId);
  const src = c.dur * (c.speed || 1);
  c.speed = Math.round(s * 100) / 100;
  c.dur = src / c.speed;
  if (m && c.in + c.dur * c.speed > m.duration) c.dur = (m.duration - c.in) / c.speed;
}

function clipMenu(c, cx, cy) {
  const anchor = { x: cx, y: cy };
  const items = [
    { label: 'Split at playhead', icon: 'scissors', onClick: splitAtPlayhead },
    { label: 'Duplicate', icon: 'copy', onClick: duplicateSelected },
    { label: 'Copy', icon: 'clipboard', onClick: () => copySelected() },
    ...(S.clipboard ? [{ label: 'Paste at playhead', icon: 'clipboard', onClick: paste }] : []),
    { label: 'Close gaps on this track', icon: 'gap', onClick: closeGaps },
  ];
  if (c.type === 'video') {
    items.push({ label: 'Freeze frame', icon: 'snowflake', onClick: freezeFrame });
    items.push({ label: 'Extract audio', icon: 'music', onClick: () => extractAudio(c) });
  }
  if (c.type === 'video' || c.type === 'audio') {
    items.push({ label: c.volume === 0 ? 'Unmute' : 'Mute', icon: c.volume === 0 ? 'volume' : 'volumeOff', onClick: () => { pushUndo(); c.volume = c.volume === 0 ? 1 : 0; changed(); renderInspector(); } });
  }
  items.push({ label: 'Ripple delete (Shift+Del)', icon: 'trash', danger: true, onClick: rippleDelete });
  items.push({ label: 'Delete', icon: 'trash', danger: true, onClick: deleteSelected });
  popupMenu(anchor, items);
}

function onKey(e) {
  if (!S.project || $('#editor-view').hidden || S.exporting || S.recording) return;
  if ($('.modal-backdrop:not([hidden])')) return;
  const tag = e.target.tagName;
  if (tag === 'TEXTAREA' || tag === 'SELECT' || (tag === 'INPUT' && e.target.type !== 'range' && e.target.type !== 'checkbox')) return;

  const ctrl = e.ctrlKey || e.metaKey;
  const k = e.key.toLowerCase();
  let handled = true;

  if (k === ' ') S.engine.toggle();
  else if (ctrl && k === 'z' && !e.shiftKey) undo();
  else if (ctrl && (k === 'y' || (k === 'z' && e.shiftKey))) redo();
  else if (ctrl && k === 'd') duplicateSelected();
  else if (ctrl && k === 'c') copySelected();
  else if (ctrl && k === 'x') copySelected(true);
  else if (ctrl && k === 'v') paste();
  else if (!ctrl && k === 'm') addMarker();
  else if (!ctrl && k === 'l') $('#btn-loop').click();
  else if (!ctrl && k === 'r') openRecorder('voice');
  else if ((k === 'delete' || k === 'backspace') && e.shiftKey) rippleDelete();
  else if (k === 'arrowup') jumpMarker(-1);
  else if (k === 'arrowdown') jumpMarker(1);
  else if (ctrl && k === 'b') splitAtPlayhead();
  else if (ctrl && k === 's') saveNow();
  else if (ctrl && k === 'e') exportVideo();
  else if (!ctrl && k === 's') splitAtPlayhead();
  else if (!ctrl && k === 'f') freezeFrame();
  else if (!ctrl && k === 'e') extractAudio();
  else if (!ctrl && k === 't') addText({});
  else if (!ctrl && k === 'n') { S.snap = !S.snap; $('#btn-snap').classList.toggle('on', S.snap); toast(S.snap ? 'Snapping on' : 'Snapping off'); }
  else if (k === 'delete' || k === 'backspace') deleteSelected();
  else if (k === 'arrowleft' && tag !== 'INPUT') S.engine.seek(S.engine.time - (e.shiftKey ? 1 : 1 / 30));
  else if (k === 'arrowright' && tag !== 'INPUT') S.engine.seek(S.engine.time + (e.shiftKey ? 1 : 1 / 30));
  else if (k === 'home') S.engine.seek(0);
  else if (k === 'end') S.engine.seek(S.engine.duration);
  else if (k === '=' || k === '+') setZoom(S.pps * 1.3);
  else if (k === '-') setZoom(S.pps / 1.3);
  else if (k === 'escape') select(null);
  else if (k === '?') showShortcuts();
  else handled = false;

  if (handled) e.preventDefault();
}

function showShortcuts() {
  const keys = [
    ['Space', 'Play / pause'], ['S', 'Split at playhead'], ['Delete', 'Delete clip'], ['Ctrl+D', 'Duplicate'],
    ['Shift+Delete', 'Ripple delete (close the gap)'], ['Ctrl+C / X / V', 'Copy / cut / paste clip'],
    ['F', 'Freeze frame'], ['E', 'Extract audio from a video clip'], ['T', 'Add text'], ['M', 'Add marker'], ['R', 'Record voiceover'], ['L', 'Loop playback'],
    ['N', 'Snapping on/off'], ['Ctrl+Z / Ctrl+Y', 'Undo / redo'],
    ['← →', 'Previous / next frame'], ['Shift + ← →', 'Back / forward 1 second'], ['↑ ↓', 'Previous / next cut or marker'],
    ['Home / End', 'Start / end'], ['+ / −', 'Zoom timeline'], ['Ctrl+scroll', 'Zoom timeline'], ['Ctrl+E', 'Export'], ['Esc', 'Deselect'],
  ];
  modal({
    title: 'Keyboard shortcuts', wide: true,
    body: `<div class="keys">${keys.map(([k, d]) => `<div class="key-row"><kbd>${k}</kbd><span>${d}</span></div>`).join('')}</div>`,
    buttons: [{ label: 'Got it', primary: true, value: () => null }],
  });
}

// =====================================================================
// Preview: click to select, drag to move
// =====================================================================
function onPreviewPointerDown(e) {
  const canvas = $('#preview');
  const r = canvas.getBoundingClientRect();
  const k = canvas.width / r.width;
  const hit = S.engine.hitTest((e.clientX - r.left) * k, (e.clientY - r.top) * k);
  if (!hit) { select(null); return; }
  select(hit);

  const c = clipById(hit);
  const now = S.engine.time;
  const sx = e.clientX, sy = e.clientY, ox = propAt(c, 'x', now) || 0, oy = propAt(c, 'y', now) || 0;
  let moved = false;
  const move = (ev) => {
    if (!moved) {
      if (Math.abs(ev.clientX - sx) < 2 && Math.abs(ev.clientY - sy) < 2) return;
      pushUndo(); moved = true;
    }
    let nx = ox + (ev.clientX - sx) / r.width;
    let ny = oy + (ev.clientY - sy) / r.height;
    if (Math.abs(nx) < 0.015) nx = 0; // snap to center
    if (Math.abs(ny) < 0.015) ny = 0;
    setAnimated(c, 'x', nx, now);
    setAnimated(c, 'y', ny, now);
    S.engine.render();
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', () => {
    window.removeEventListener('pointermove', move);
    if (moved) { changed(); renderInspector(); }
  }, { once: true });
}

// Scale the canvas to fit the preview area, keeping its shape.
let lastFit = '';
function fitPreview() {
  const stage = $('#preview-stage');
  const canvas = $('#preview');
  const pad = document.fullscreenElement ? 0 : 20;
  const sw = stage.clientWidth - pad * 2, sh = stage.clientHeight - pad * 2;
  if (sw <= 0 || sh <= 0) return;
  const k = Math.min(sw / canvas.width, sh / canvas.height);
  const w = Math.floor(canvas.width * k), h = Math.floor(canvas.height * k);
  const key = `${w}x${h}x${stage.clientWidth}x${stage.clientHeight}`;
  if (key === lastFit) return;
  lastFit = key;
  Object.assign(canvas.style, {
    width: `${w}px`, height: `${h}px`,
    left: `${Math.round((stage.clientWidth - w) / 2)}px`,
    top: `${Math.round((stage.clientHeight - h) / 2)}px`,
  });
}

function updateSelectionBox() {
  fitPreview();
  const box = $('#sel-box');
  const c = selectedClip();
  const b = c && S.engine.bounds.get(c.id);
  if (!b || document.fullscreenElement) { box.hidden = true; return; }
  const canvas = $('#preview');
  const k = canvas.clientWidth / canvas.width;
  box.hidden = false;
  box.style.left = `${canvas.offsetLeft + (b.cx - b.w / 2) * k}px`;
  box.style.top = `${canvas.offsetTop + (b.cy - b.h / 2) * k}px`;
  box.style.width = `${b.w * k}px`;
  box.style.height = `${b.h * k}px`;
}

// =====================================================================
// Inspector (right panel)
// =====================================================================
const section = (title, body, extra = '') => `<section class="insp-section"><div class="insp-sec-head"><h4>${title}</h4>${extra}</div>${body}</section>`;

function range(c, label, prop, min, max, step, mul = 1, unit = '') {
  const animatable = ANIM_PROPS.includes(prop) && c.id;
  const raw = animatable ? propAt(c, prop, S.engine.time) : c[prop];
  const v = Math.round((raw ?? 0) * mul * 100) / 100;
  const kf = animatable
    ? `<button class="kf-btn ${keyAt(c, prop, S.engine.time) ? 'on' : ''} ${hasKeys(c, prop) ? 'has' : ''}" data-kf="${prop}"
        title="${keyAt(c, prop, S.engine.time) ? 'Remove keyframe here' : 'Add keyframe here (animate this)'}">${icon('diamond')}</button>` : '';
  return `<div class="ctl">
    <span class="ctl-top"><span>${label}</span><span class="ctl-right"><span class="val">${v}${unit}</span>${kf}</span></span>
    <input type="range" data-prop="${prop}" data-mul="${mul}" data-unit="${unit}" min="${min}" max="${max}" step="${step}" value="${v}">
  </div>`;
}
const anyKeys = (c) => c.keys && Object.keys(c.keys).length > 0;
const kfHint = (c) => anyKeys(c)
  ? `<p class="kf-hint">${icon('diamond')} Animated: changes add keyframes at the playhead. <button class="link-btn sm" data-cmd="clear-keys">Clear all</button></p>`
  : `<p class="kf-hint muted">Tip: click ${icon('diamond')} to animate a value. Move the playhead and change it again.</p>`;
const toggleCtl = (c, label, prop) => `<label class="ctl-row"><span>${label}</span><input type="checkbox" class="switch" data-prop="${prop}" ${c[prop] ? 'checked' : ''}></label>`;
const colorCtl = (c, label, prop, scope = '') => `<label class="ctl-row"><span>${label}</span><input type="color" data-prop="${prop}" ${scope ? `data-scope="${scope}"` : ''} value="${c[prop]}"></label>`;
const chips = (map, current, attr) => `<div class="chips">${Object.entries(map).map(([k, l]) =>
  `<button class="chip ${current === k ? 'active' : ''}" data-${attr}="${k}">${l}</button>`).join('')}</div>`;

function tabsFor(c) {
  switch (c.type) {
    case 'video': return ['Basic', 'Mask', 'Adjust', 'Motion', 'Speed', 'Audio'];
    case 'image': return ['Basic', 'Mask', 'Adjust', 'Motion'];
    case 'color': return ['Color', 'Basic', 'Mask', 'Motion'];
    case 'shape': return ['Shape', 'Basic', 'Motion'];
    case 'audio': return ['Basic', 'Speed'];
    case 'text': return ['Text', 'Basic', 'Motion'];
    case 'sticker': return ['Basic', 'Motion'];
  }
  return ['Basic'];
}

function renderInspector() {
  const el = $('#inspector');
  if (!S.project) return;
  const c = selectedClip();

  if (!c) {
    const p = S.project;
    el.innerHTML = `
      <div class="insp-head"><div class="insp-title">${icon('settings')}<span>Project settings</span></div></div>
      ${section('Canvas size', `<div class="ratio-grid">${Object.entries(RATIOS).map(([k, r]) => `
        <button class="ratio-btn ${p.ratio === k ? 'active' : ''}" data-ratio="${k}">
          <span class="ratio-shape" style="aspect-ratio:${r.w}/${r.h}"></span><b>${k}</b><span>${r.label}</span>
        </button>`).join('')}</div>`)}
      ${section('Background', colorCtl(p, 'Color', 'bg', 'project'))}
      ${section('Overview', `<div class="stats">
        <div><b>${fmtTime(S.engine.duration)}</b><span>Length</span></div>
        <div><b>${p.clips.length}</b><span>Clips</span></div>
        <div><b>${p.media.length}</b><span>Files</span></div>
      </div>`)}
      ${section('Tips', `<ul class="tips">
        <li>Click a clip in the timeline or the player to edit it</li>
        <li>Right-click a clip for more options</li>
        <li>Click the <b>+</b> between two clips to add a transition</li>
        <li>Press <kbd>?</kbd> to see all shortcuts</li>
      </ul>`)}`;
    return;
  }

  const tabs = tabsFor(c);
  if (!tabs.includes(inspTab)) inspTab = tabs[0];
  const m = mediaById(c.mediaId);
  const name = c.type === 'text' ? (c.track === 't2' ? 'Caption' : 'Text') : c.type === 'sticker' ? `Sticker ${c.text}`
    : c.type === 'shape' ? (SHAPES[c.shape] || 'Shape') : c.type === 'color' ? (c.gradient ? 'Gradient' : 'Color') : (m?.name || 'Clip');
  let html = `
    <div class="insp-head">
      <div class="insp-title">${icon({ video: 'film', image: 'image', audio: 'music', text: c.track === 't2' ? 'cc' : 'text', sticker: 'smile', shape: 'shapes', color: 'palette' }[c.type])}<span>${esc(name)}</span></div>
      <div class="insp-actions">
        <button class="icon-btn sm" data-cmd="split" title="Split (S)">${icon('scissors')}</button>
        <button class="icon-btn sm" data-cmd="duplicate" title="Duplicate (Ctrl+D)">${icon('copy')}</button>
        <button class="icon-btn sm danger" data-cmd="delete" title="Delete (Del)">${icon('trash')}</button>
      </div>
    </div>
    <div class="insp-meta">${fmtTime(c.dur, true)} long · starts at ${fmtTime(c.start, true)}</div>
    <div class="insp-tabs">${tabs.map((t) => `<button class="insp-tab ${t === inspTab ? 'active' : ''}" data-insp-tab="${t}">${t}</button>`).join('')}</div>`;

  html += inspectorPage(c, inspTab);
  el.innerHTML = html;
}

function inspectorPage(c, tab) {
  const media = c.type === 'video' || c.type === 'image';
  const words = c.type === 'text' || c.type === 'sticker';

  if (tab === 'Text') {
    return section('Content', `<textarea class="input" data-prop="text" rows="3">${esc(c.text)}</textarea>`) +
      section('Font', `
        <label class="ctl-row"><span>Font</span>
          <select class="input small" data-prop="font">
            ${[['sans', 'Clean'], ['display', 'Bold display'], ['serif', 'Classic serif'], ['round', 'Rounded'], ['hand', 'Handwritten'], ['mono', 'Typewriter']].map(([v, l]) =>
              `<option value="${v}" ${c.font === v ? 'selected' : ''}>${l}</option>`).join('')}
          </select></label>
        ${range(c, 'Size', 'size', 20, 300, 1)}
        ${colorCtl(c, 'Color', 'color')}
        <div class="btn-row">
          <button class="fmt-btn ${c.bold ? 'active' : ''}" data-flag="bold" title="Bold"><b>B</b></button>
          <button class="fmt-btn ${c.italic ? 'active' : ''}" data-flag="italic" title="Italic"><i>I</i></button>
          <span class="tool-sep"></span>
          ${['left', 'center', 'right'].map((a) => `<button class="fmt-btn ${c.align === a ? 'active' : ''}" data-align="${a}" title="Align ${a}">${icon(`align${a[0].toUpperCase()}${a.slice(1)}`)}</button>`).join('')}
        </div>
        ${range(c, 'Letter spacing', 'letter', -10, 60, 1, 1, 'px')}`) +
      section('Style', `
        ${toggleCtl(c, 'Outline', 'outline')}
        ${c.outline ? colorCtl(c, 'Outline color', 'outlineColor') : ''}
        ${toggleCtl(c, 'Background box', 'box')}
        ${c.box ? colorCtl(c, 'Box color', 'boxColor') : ''}
        ${toggleCtl(c, 'Shadow', 'shadow')}`) +
      (c.track === 't2' ? section('Captions', `<button class="btn small" data-cmd="caption-all">${icon('cc')}Use this style for all captions</button>
        <p class="muted small">Copies font, size, colors, position and animation to every caption.</p>`) : '');
  }

  if (tab === 'Color') {
    return section('Fill', `
      ${colorCtl(c, c.gradient ? 'Color 1' : 'Color', 'color')}
      ${toggleCtl(c, 'Gradient', 'gradient')}
      ${c.gradient ? colorCtl(c, 'Color 2', 'color2') + range(c, 'Angle', 'angle', 0, 360, 1, 1, '°') : ''}
      <div class="swatch-grid sm">${SOLIDS.map((s) => `<button class="swatch" data-set-color="${s}" style="background:${s}"></button>`).join('')}</div>`);
  }

  if (tab === 'Shape') {
    return section('Shape', `<div class="chips">${Object.entries(SHAPES).map(([k, l]) =>
      `<button class="chip ${c.shape === k ? 'active' : ''}" data-shape="${k}">${l}</button>`).join('')}</div>`) +
      section('Fill', `${colorCtl(c, 'Color', 'color')}
        <div class="swatch-grid sm">${SOLIDS.map((s) => `<button class="swatch" data-set-color="${s}" style="background:${s}"></button>`).join('')}</div>`) +
      section('Size', `${range(c, 'Width', 'w', 10, 1920, 1)}${range(c, 'Height', 'h', 10, 1920, 1)}
        ${c.shape === 'rect' ? range(c, 'Corner roundness', 'radius', 0, 50, 1, 100, '%') : ''}`) +
      section('Style', `${toggleCtl(c, 'Outline', 'outline')}
        ${c.outline ? colorCtl(c, 'Outline color', 'outlineColor') + range(c, 'Outline width', 'strokeW', 1, 60, 1, 1, 'px') : ''}
        ${toggleCtl(c, 'Shadow', 'shadow')}`);
  }

  if (tab === 'Mask') {
    let html = section('Mask shape', `<div class="chips">${Object.entries(MASKS).map(([k, l]) =>
      `<button class="chip ${(c.mask || 'none') === k ? 'active' : ''}" data-mask="${k}">${l}</button>`).join('')}</div>
      ${c.mask === 'rounded' ? range(c, 'Roundness', 'maskR', 0, 50, 1, 100, '%') : ''}
      <p class="muted small">Tip: mask a clip on the Overlay track for a picture-in-picture bubble.</p>`) +
      section('Border', `${range(c, 'Width', 'borderW', 0, 60, 1, 1, 'px')}
        ${(c.borderW || 0) > 0 ? colorCtl(c, 'Color', 'borderColor') : ''}`);
    if (c.type === 'video' || c.type === 'image') {
      html += section('Remove background color', `
        ${toggleCtl(c, 'Chroma key (green screen)', 'chroma')}
        ${c.chroma ? `
          <div class="btn-row">
            <button class="chip ${c.chromaColor === '#00ff00' ? 'active' : ''}" data-chroma="#00ff00">Green</button>
            <button class="chip ${c.chromaColor === '#0047ff' ? 'active' : ''}" data-chroma="#0047ff">Blue</button>
            <span class="ctl-row inline">${colorCtl(c, 'Custom', 'chromaColor')}</span>
          </div>
          ${range(c, 'Strength', 'chromaTol', 0, 100, 1)}
          ${range(c, 'Edge softness', 'chromaSoft', 0, 60, 1)}` : '<p class="muted small">Removes a solid green or blue background so what’s behind shows through. Put the clip on an Overlay track.</p>'}`);
    }
    return html;
  }

  if (tab === 'Basic' && c.type === 'audio') {
    return section('Volume', range(c, 'Volume', 'volume', 0, 200, 1, 100, '%') + kfHint(c)) +
      section('Fade', `${range(c, 'Fade in', 'fadeIn', 0, Math.min(5, c.dur / 2).toFixed(1), 0.1, 1, 's')}
        ${range(c, 'Fade out', 'fadeOut', 0, Math.min(5, c.dur / 2).toFixed(1), 0.1, 1, 's')}`);
  }

  if (tab === 'Basic') {
    let html = '';
    if (media) {
      html += section('Fit', `
        <div class="seg" data-set="fit">
          <button data-value="fit" class="${c.fit !== 'fill' ? 'active' : ''}">Fit</button>
          <button data-value="fill" class="${c.fit === 'fill' ? 'active' : ''}">Fill</button>
        </div>
        ${c.fit !== 'fill' ? toggleCtl(c, 'Blurred background', 'bgBlur') : ''}`);
    }
    html += section('Transform', `
      ${range(c, 'Scale', 'scale', 10, 400, 1, 100, '%')}
      ${range(c, 'Position X', 'x', -100, 100, 1, 100, '%')}
      ${range(c, 'Position Y', 'y', -100, 100, 1, 100, '%')}
      ${range(c, 'Rotation', 'rotation', -180, 180, 1, 1, '°')}
      <div class="btn-row">
        <button class="btn small" data-flip="flipH">${icon('flipH')}Flip</button>
        <button class="btn small" data-flip="flipV">${icon('flipV')}Flip vertical</button>
        <button class="btn small ghost" data-cmd="reset-transform">Reset</button>
      </div>
      ${kfHint(c)}`);
    html += section('Opacity & blend', `${range(c, 'Opacity', 'opacity', 0, 100, 1, 100, '%')}
      <label class="ctl-row"><span>Blend mode</span>
        <select class="input small" data-prop="blend">${Object.entries(BLENDS).map(([k, l]) =>
          `<option value="${k}" ${(c.blend || 'normal') === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>`);
    if (media) {
      html += section('Crop', `
        ${range(c, 'Left', 'cropL', 0, 45, 1, 100, '%')}
        ${range(c, 'Right', 'cropR', 0, 45, 1, 100, '%')}
        ${range(c, 'Top', 'cropT', 0, 45, 1, 100, '%')}
        ${range(c, 'Bottom', 'cropB', 0, 45, 1, 100, '%')}`,
      `<button class="link-btn sm" data-cmd="reset-crop">Reset</button>`);
    }
    return html;
  }

  if (tab === 'Adjust') {
    return section('Filter', `<div class="chips">${Object.keys(FILTER_PRESETS).map((k) => `<button class="chip" data-preset="${k}">${k}</button>`).join('')}</div>`) +
      section('Adjust', `
        ${range(c, 'Brightness', 'brightness', 0, 200, 1, 1, '%')}
        ${range(c, 'Contrast', 'contrast', 0, 200, 1, 1, '%')}
        ${range(c, 'Saturation', 'saturation', 0, 200, 1, 1, '%')}
        ${range(c, 'Warmth', 'warmth', 0, 100, 1, 1, '%')}
        ${range(c, 'Tint', 'hue', -180, 180, 1, 1, '°')}
        ${range(c, 'Blur', 'blur', 0, 30, 0.5, 1, 'px')}`,
      `<button class="link-btn sm" data-preset="None">Reset</button>`);
  }

  if (tab === 'Motion') {
    let html = section('Animation in', chips(ANIMS_IN, c.animIn || 'none', 'anim-in')) +
      section('Animation out', chips(ANIMS_OUT, c.animOut || 'none', 'anim-out') +
        range(c, 'Animation length', 'animDur', 0.1, Math.max(0.2, Math.min(3, c.dur / 2)).toFixed(1), 0.1, 1, 's')) +
      section('Effect', chips(EFFECTS, c.effect || 'none', 'effect') +
        (c.effect && c.effect !== 'none' ? range(c, 'Strength', 'effectAmt', 0, 100, 1) : ''));
    if (!words) {
      html += section('Fade', `${range(c, 'Fade in', 'fadeIn', 0, Math.min(5, c.dur / 2).toFixed(1), 0.1, 1, 's')}
        ${range(c, 'Fade out', 'fadeOut', 0, Math.min(5, c.dur / 2).toFixed(1), 0.1, 1, 's')}`);
    }
    if (c.track === 'v1' && prevMainClip(c)) {
      const d = c.transition?.dur ?? 0.6;
      html += section('Transition in', chips({ none: 'None', ...TRANSITIONS }, c.transition?.type || 'none', 'transition') +
        (c.transition ? `<label class="ctl"><span class="ctl-top"><span>Duration</span><span class="val">${d}s</span></span>
          <input type="range" data-trdur min="0.1" max="${Math.max(0.2, Math.min(3, c.dur)).toFixed(1)}" step="0.1" value="${d}"></label>` : ''));
    }
    return html;
  }

  if (tab === 'Speed') {
    return section('Speed', `
      <div class="chips">${SPEEDS.map((s) => `<button class="chip ${Math.abs((c.speed || 1) - s) < 0.001 ? 'active' : ''}" data-speed="${s}">${s}×</button>`).join('')}</div>
      <label class="ctl"><span class="ctl-top"><span>Custom</span><span class="val">${c.speed || 1}×</span></span>
        <input type="range" data-speedslider min="0.1" max="4" step="0.05" value="${c.speed || 1}"></label>
      <p class="muted small">Changing speed also changes how long the clip is. ${c.type === 'video' ? 'Sound speeds up too.' : ''}</p>`);
  }

  if (tab === 'Audio') {
    return section('Volume', `${range(c, 'Volume', 'volume', 0, 200, 1, 100, '%')}
      <div class="btn-row">
        <button class="btn small" data-cmd="mute">${icon(c.volume === 0 ? 'volume' : 'volumeOff')}${c.volume === 0 ? 'Unmute' : 'Mute'}</button>
        <button class="btn small" data-cmd="extract-audio">${icon('music')}Extract audio</button>
      </div>`) +
      section('Fade', `${range(c, 'Fade in', 'fadeIn', 0, Math.min(5, c.dur / 2).toFixed(1), 0.1, 1, 's')}
        ${range(c, 'Fade out', 'fadeOut', 0, Math.min(5, c.dur / 2).toFixed(1), 0.1, 1, 's')}`);
  }
  return '';
}

function onInspectorInput(e) {
  const t = e.target;
  const c = selectedClip();

  if (t.hasAttribute('data-speedslider') && c) {
    if (!gesture) { pushUndo(); gesture = true; }
    setSpeed(c, +t.value);
    t.closest('.ctl').querySelector('.val').textContent = `${c.speed}×`;
    changed();
    return;
  }
  if (t.hasAttribute('data-trdur') && c?.transition) {
    if (!gesture) { pushUndo(); gesture = true; }
    c.transition.dur = +t.value;
    t.closest('.ctl').querySelector('.val').textContent = `${t.value}s`;
    changed();
    return;
  }

  const prop = t.dataset.prop;
  if (!prop) return;
  const target = t.dataset.scope === 'project' ? S.project : c;
  if (!target) return;
  if (!gesture) { pushUndo(); gesture = true; }

  let v;
  if (t.type === 'checkbox') v = t.checked;
  else if (t.type === 'range') {
    v = +t.value / +(t.dataset.mul || 1);
    const val = t.closest('.ctl')?.querySelector('.val');
    if (val) val.textContent = `${+t.value}${t.dataset.unit || ''}`;
  } else v = t.value;

  const before = target[prop];
  if (target === c && ANIM_PROPS.includes(prop)) {
    setAnimated(c, prop, v, S.engine.time);
    const kfb = t.closest('.ctl')?.querySelector('.kf-btn');
    if (kfb && hasKeys(c, prop)) kfb.classList.add('on', 'has');
  } else target[prop] = v;
  changed();
  // Some toggles show or hide other controls.
  if (['outline', 'box', 'bgBlur', 'gradient', 'chroma'].includes(prop)) renderInspector();
  if (prop === 'borderW' && (!before) !== (!v)) renderInspector();
}

function onInspectorClick(e) {
  const t = e.target;
  const c = selectedClip();

  const tabBtn = t.closest('[data-insp-tab]');
  if (tabBtn) { inspTab = tabBtn.dataset.inspTab; renderInspector(); return; }

  const ratio = t.closest('[data-ratio]');
  if (ratio) return setRatio(ratio.dataset.ratio);

  const cmd = t.closest('[data-cmd]')?.dataset.cmd;
  if (cmd === 'split') return splitAtPlayhead();
  if (cmd === 'duplicate') return duplicateSelected();
  if (cmd === 'delete') return deleteSelected();
  if (!c) return;

  const edit = (fn) => { pushUndo(); fn(); changed(); renderInspector(); };

  if (cmd === 'reset-transform') return edit(() => {
    Object.assign(c, { scale: 1, x: 0, y: 0, rotation: 0, flipH: false, flipV: false });
    if (c.keys) for (const p of ['x', 'y', 'scale', 'rotation']) delete c.keys[p];
  });
  if (cmd === 'reset-crop') return edit(() => Object.assign(c, { cropL: 0, cropR: 0, cropT: 0, cropB: 0 }));
  if (cmd === 'mute') return edit(() => { c.volume = c.volume === 0 ? 1 : 0; if (c.keys) delete c.keys.volume; });
  if (cmd === 'extract-audio') return extractAudio(c);
  if (cmd === 'clear-keys') return edit(() => {
    for (const p of Object.keys(c.keys || {})) c[p] = propAt(c, p, S.engine.time);
    c.keys = null;
  });
  if (cmd === 'caption-all') {
    const style = {};
    for (const k of ['font', 'size', 'color', 'bold', 'italic', 'outline', 'outlineColor', 'box', 'boxColor', 'shadow', 'align', 'letter', 'x', 'y', 'animIn', 'animOut', 'animDur']) style[k] = c[k];
    restyleCaptions(style);
    toast('Style applied to all captions');
    return;
  }

  const kf = t.closest('[data-kf]');
  if (kf) {
    const prop = kf.dataset.kf;
    const now = S.engine.time;
    if (now < c.start - 0.001 || now > c.start + c.dur + 0.001) return toast('Move the playhead over this clip to add a keyframe');
    return edit(() => (keyAt(c, prop, now) ? removeKey(c, prop, now) : addKey(c, prop, now)));
  }
  const setColor = t.closest('[data-set-color]');
  if (setColor) return edit(() => { c.color = setColor.dataset.setColor; });
  const shape = t.closest('[data-shape]');
  if (shape) return edit(() => { c.shape = shape.dataset.shape; });
  const mask = t.closest('[data-mask]');
  if (mask) return edit(() => { c.mask = mask.dataset.mask; });
  const chroma = t.closest('[data-chroma]');
  if (chroma) return edit(() => { c.chromaColor = chroma.dataset.chroma; });

  const flip = t.closest('[data-flip]');
  if (flip) return edit(() => { c[flip.dataset.flip] = !c[flip.dataset.flip]; });

  const flag = t.closest('[data-flag]');
  if (flag) return edit(() => { c[flag.dataset.flag] = !c[flag.dataset.flag]; });

  const align = t.closest('[data-align]');
  if (align) return edit(() => { c.align = align.dataset.align; });

  const preset = t.closest('[data-preset]');
  if (preset) return edit(() => Object.assign(c, FILTER_PRESETS[preset.dataset.preset]));

  const animIn = t.closest('[data-anim-in]');
  if (animIn) {
    edit(() => { c.animIn = animIn.dataset.animIn; });
    if (c.animIn !== 'none') S.engine.seek(c.start);
    return;
  }
  const animOut = t.closest('[data-anim-out]');
  if (animOut) {
    edit(() => { c.animOut = animOut.dataset.animOut; });
    if (c.animOut !== 'none') S.engine.seek(Math.max(c.start, c.start + c.dur - (c.animDur || 0.5) - 0.1));
    return;
  }
  const effect = t.closest('[data-effect]');
  if (effect) { edit(() => { c.effect = effect.dataset.effect; }); renderLibrary(); return; }

  const tr = t.closest('[data-transition]');
  if (tr) { applyTransition(tr.dataset.transition); return; }

  const speed = t.closest('[data-speed]');
  if (speed) return edit(() => setSpeed(c, +speed.dataset.speed));

  const segBtn = t.closest('.seg button');
  if (segBtn) return edit(() => { c[segBtn.parentElement.dataset.set] = segBtn.dataset.value; });
}

// =====================================================================
// Snapshot & export
// =====================================================================
const safeName = () => (S.project.name || 'video').replace(/[\\/:*?"<>|]+/g, '').trim() || 'video';

async function saveSnapshot() {
  if (!S.project.clips.length) return toast('Nothing to capture yet');
  S.engine.pause();
  const dataUrl = S.engine.frameDataUrl('image/png');
  const outPath = await api.chooseExportPath(`${safeName()} ${fmtTime(S.engine.time).replace(':', '-')}.png`, 'png');
  if (!outPath) return;
  const bin = atob(dataUrl.split(',')[1]);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const h = await api.exportBegin(outPath);
  await api.exportChunk(h, bytes);
  await api.exportEnd(h, false, 'image/png');
  toast('Frame saved as PNG');
}

async function exportVideo() {
  if (S.exporting) return;
  if (S.engine.duration <= 0) return toast('Add something to the timeline first');
  const supported = EXPORT_MIMES.filter((m) => window.MediaRecorder && MediaRecorder.isTypeSupported(m));
  if (!supported.length) return toast('Video export isn’t supported here');
  const dur = S.engine.duration;
  const hasMp4 = supported.some((m) => m.startsWith('video/mp4'));

  const opts = await modal({
    title: 'Export',
    wide: true,
    body: `
      <div class="export-grid">
        <div class="export-preview"><img src="${S.engine.thumbnail()}" alt=""><span>${fmtTime(dur)}</span></div>
        <div class="export-fields">
          <label class="field"><span>Name</span><input class="input" id="ex-name" value="${esc(safeName())}" maxlength="80"></label>
          <label class="field"><span>Resolution</span>
            <select class="input" id="ex-res">
              <option value="720">720p · smaller file</option>
              <option value="1080" selected>1080p · Full HD (recommended)</option>
              <option value="1440">2K · sharpest (needs a fast PC)</option>
            </select></label>
          <div class="field-pair">
            <label class="field"><span>Frame rate</span>
              <select class="input" id="ex-fps">
                <option value="24">24 fps</option><option value="25">25 fps</option>
                <option value="30" selected>30 fps</option><option value="60">60 fps</option>
              </select></label>
            <label class="field"><span>Format</span>
              <select class="input" id="ex-fmt">
                ${hasMp4 ? '<option value="mp4" selected>MP4 (works everywhere)</option>' : ''}
                <option value="webm" ${hasMp4 ? '' : 'selected'}>WebM</option>
                ${pickMime('audio') ? '<option value="audio">Audio only</option>' : ''}
              </select></label>
          </div>
          <label class="field"><span>Quality</span>
            <select class="input" id="ex-q">
              <option value="0.6">Good · smaller file</option>
              <option value="1" selected>High (recommended)</option>
              <option value="1.6">Best · bigger file</option>
            </select></label>
        </div>
      </div>
      <p class="muted small">Export plays your video once in real time, so it takes about ${Math.max(1, Math.ceil(dur / 60))} minute${dur > 60 ? 's' : ''}. Keep Lumen open.</p>`,
    buttons: [
      { label: 'Cancel', value: () => null },
      {
        label: 'Export', primary: true, value: (w) => ({
          name: $('#ex-name', w).value.trim() || safeName(),
          res: +$('#ex-res', w).value, fps: +$('#ex-fps', w).value, fmt: $('#ex-fmt', w).value, q: +$('#ex-q', w).value,
        }),
      },
    ],
  });
  if (!opts) return;

  const mime = pickMime(opts.fmt);
  const ext = mimeExt(mime);
  const outPath = await api.chooseExportPath(`${opts.name.replace(/[\\/:*?"<>|]+/g, '')}.${ext}`, ext);
  if (!outPath) return;
  const { failed, cancelled } = await runExport({ ...opts, mime }, outPath);
  showExportResult(failed, cancelled, outPath);
}

// Editor operations, for the AI control module (ai.js).
export const actions = {
  importMedia, addMedia, addText, addSticker, addSfx, applyTransition, splitAtPlayhead,
  deleteSelected, duplicateSelected, extractAudio, setSpeed, setRatio, renderInspector, renderLibrary,
  addColor, addShape, addMarker, rippleDelete, finishAdd, setLibTab,
};

const AUDIO_MIMES = ['audio/mp4;codecs=mp4a.40.2', 'audio/mp4', 'audio/webm;codecs=opus', 'audio/webm'];

function pickMime(fmt) {
  const ok = (m) => window.MediaRecorder && MediaRecorder.isTypeSupported(m);
  if (fmt === 'audio') return AUDIO_MIMES.find(ok) || null;
  const supported = EXPORT_MIMES.filter(ok);
  return supported.find((m) => m.startsWith(`video/${fmt}`)) || supported[0];
}

export const mimeExt = (mime) => (mime.startsWith('audio/mp4') ? 'm4a' : mime.startsWith('audio/') ? 'webm' : mime.startsWith('video/mp4') ? 'mp4' : 'webm');

// Renders the project to a file. opts: { res, fps, fmt, q, mime? }
export async function runExport(opts, outPath) {
  if (S.exporting) throw new Error('An export is already running');
  const mime = opts.mime || pickMime(opts.fmt);
  if (!mime) throw new Error('Video export isn’t supported here');
  const dur = S.engine.duration;
  const eng = S.engine;
  eng.pause();
  select(null);
  S.exporting = true;
  const overlay = $('#export-overlay');
  const bar = $('#export-bar');
  const pct = $('#export-pct');
  overlay.hidden = false;
  bar.style.width = '0%';
  pct.textContent = '0%';

  let handle = null, capturing = false, cancelled = false, failed = null, tick;
  const cancelBtn = $('#export-cancel');
  const mode = $('#export-mode');

  // Fast way first: graphics-card decode + encode, not tied to real time.
  const fastFmt = { 'video/mp4': 'mp4', 'video/webm': 'webm', 'audio/mp4': 'audio' }[mime.split(';')[0]];
  const blocker = opts.realtime ? 'off' : fastFmt ? await fastExportBlocker(S.project, fastFmt, opts.res, opts.fps).catch((e) => String(e)) : 'format';
  if (!blocker) {
    let fastCancelled = false;
    mode.textContent = 'Fast export (graphics card)';
    cancelBtn.onclick = () => { fastCancelled = true; };
    const started = performance.now();
    try {
      handle = await api.exportBegin(outPath);
      eng.setScale(opts.res / 1080);
      const r = await fastExport({
        eng, handle, opts: { ...opts, fmt: fastFmt },
        isCancelled: () => fastCancelled,
        onProgress: (f) => {
          const p = Math.min(100, Math.round(f * 100));
          bar.style.width = `${p}%`;
          pct.textContent = `${p}%`;
        },
      });
      cancelled = r.cancelled;
      console.info(`Fast export: ${dur.toFixed(1)}s of video in ${((performance.now() - started) / 1000).toFixed(1)}s`);
      await api.exportEnd(handle, cancelled, mime);
      handle = null;
      overlay.hidden = true;
      S.exporting = false;
      return { failed: null, cancelled, mime, fast: true };
    } catch (err) {
      // Something the fast path couldn't handle: start over with the real-time export.
      console.warn('Fast export failed, using real-time export:', err);
      if (handle != null) await api.exportEnd(handle, true, mime).catch(() => {});
      handle = null;
      if (fastCancelled) { overlay.hidden = true; S.exporting = false; eng.setScale(1); eng.seek(0); return { failed: null, cancelled: true, mime }; }
      toast('Fast export didn’t work for this project, so Lumen is exporting in real time instead.');
    } finally {
      cancelBtn.onclick = null;
      eng.setScale(1);
      eng.seek(0);
    }
  }
  mode.textContent = 'Keep Lumen open until it finishes.';
  bar.style.width = '0%';
  pct.textContent = '0%';

  try {
    handle = await api.exportBegin(outPath);
    eng.setScale(opts.res / 1080);
    eng.seek(0);
    await eng.waitReady();

    const full = eng.startCapture(opts.fps);
    capturing = true;
    const audioOnly = mime.startsWith('audio/');
    const stream = audioOnly ? new MediaStream(full.getAudioTracks()) : full;
    const pixels = eng.canvas.width * eng.canvas.height;
    const rec = new MediaRecorder(stream, {
      mimeType: mime,
      ...(audioOnly ? {} : { videoBitsPerSecond: Math.round(pixels * opts.fps * 0.25 * opts.q) }),
      audioBitsPerSecond: 192_000,
    });
    let chain = Promise.resolve();
    let writeErr = null;
    rec.ondataavailable = (e) => {
      if (!e.data.size) return;
      const blob = e.data;
      chain = chain
        .then(async () => api.exportChunk(handle, new Uint8Array(await blob.arrayBuffer())))
        .catch((err) => { writeErr = err; });
    };
    const stopped = new Promise((r) => (rec.onstop = r));
    const finished = new Promise((r) => {
      eng.onEnded = r;
      cancelBtn.onclick = () => { cancelled = true; eng.onEnded = null; eng.pause(); r(); };
    });

    rec.start(1000);
    eng.play();
    tick = setInterval(() => {
      const p = Math.min(100, Math.round((eng.time / dur) * 100));
      bar.style.width = `${p}%`;
      pct.textContent = `${p}%`;
    }, 200);

    await finished;
    clearInterval(tick);
    await new Promise((r) => setTimeout(r, 250)); // let the last frame land
    rec.stop();
    await stopped;
    await chain;
    full.getTracks().forEach((t) => t.stop());
    if (writeErr) throw writeErr;
  } catch (err) {
    console.error(err);
    failed = err;
    cancelled = true;
  } finally {
    clearInterval(tick);
    cancelBtn.onclick = null;
    if (capturing) eng.endCapture();
    eng.setScale(1);
    eng.seek(0);
    if (handle != null) await api.exportEnd(handle, cancelled, mime).catch(() => {});
    overlay.hidden = true;
    S.exporting = false;
  }

  return { failed, cancelled, mime };
}

async function showExportResult(failed, cancelled, outPath) {
  if (failed) {
    modal({ title: 'Export failed', body: `<p class="muted">${esc(failed.message || String(failed))}</p>`, buttons: [{ label: 'OK', primary: true, value: () => null }] });
  } else if (cancelled) {
    toast('Export cancelled');
  } else {
    const show = await modal({
      title: 'Your video is ready',
      body: `<p class="muted">Saved to<br><span class="path">${esc(outPath)}</span></p>`,
      buttons: api.isNative
        ? [{ label: 'Done', value: () => false }, { label: 'Show in folder', primary: true, value: () => true }]
        : [{ label: 'Done', primary: true, value: () => false }],
    });
    if (show) api.showInFolder(outPath);
  }
}
