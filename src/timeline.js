// Timeline: track headers, ruler, clips (filmstrips + waveforms), transitions,
// playhead, and all drag interactions.
import {
  S, TRACKS, clipById, mediaById, select, pushUndo, changed, compactMain, hasSource, trackState, prevMainClip, keyTimes, shiftKeys,
} from './state.js';
import { $, esc, fmtTime } from './ui.js';
import { icon } from './icons.js';

const SNAP_PX = 8;
const MIN_DUR = 0.1;
const LEFT_PAD = 16; // space before 0:00
export const PEAK_RATE = 40; // waveform samples per second of audio

let hooks = {};
let els = {};
const frameUrls = new Map(); // mediaId -> [blob URLs] for filmstrips

export function initTimeline(h) {
  hooks = h;
  els = {
    scroll: $('#tl-scroll'),
    content: $('#tl-content'),
    ruler: $('#tl-ruler'),
    lanes: $('#tl-lanes'),
    playhead: $('#tl-playhead'),
    heads: $('#tl-heads'),
    zoom: $('#tl-zoom'),
  };

  // Markers: right-click to remove.
  els.ruler.addEventListener('contextmenu', (e) => {
    const mk = e.target.closest('[data-marker]');
    if (!mk) return;
    e.preventDefault();
    pushUndo();
    S.project.markers = S.project.markers.filter((m) => m.id !== mk.dataset.marker);
    changed();
  });

  // Seek by clicking / dragging on the ruler (clicking a marker jumps to it).
  els.ruler.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    const mk = e.target.closest('[data-marker]');
    if (mk) { S.engine.seek(S.project.markers.find((m) => m.id === mk.dataset.marker)?.t ?? 0); return; }
    const seekTo = (ev) => S.engine.seek(timeAt(ev.clientX));
    seekTo(e);
    const move = (ev) => seekTo(ev);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', () => window.removeEventListener('pointermove', move), { once: true });
  });

  els.lanes.addEventListener('pointerdown', onLanePointerDown);
  els.lanes.addEventListener('contextmenu', (e) => {
    const clipEl = e.target.closest('.clip');
    if (!clipEl) return;
    e.preventDefault();
    select(clipEl.dataset.id);
    hooks.clipMenu(clipById(clipEl.dataset.id), e.clientX, e.clientY);
  });

  els.heads.addEventListener('click', (e) => {
    const b = e.target.closest('[data-toggle]');
    if (!b) return;
    pushUndo();
    const st = trackState(b.dataset.track);
    st[b.dataset.toggle] = !st[b.dataset.toggle];
    changed();
  });

  // Drop media from the library onto a track.
  els.lanes.addEventListener('dragover', (e) => {
    if (!e.dataTransfer.types.includes('application/x-lumen-media')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  });
  els.lanes.addEventListener('drop', (e) => {
    const id = e.dataTransfer.getData('application/x-lumen-media');
    if (!id) return;
    e.preventDefault();
    e.stopPropagation();
    const lane = e.target.closest('.lane');
    hooks.addMedia(mediaById(id), lane?.dataset.track, timeAt(e.clientX));
  });

  // Ctrl + mouse wheel zooms around the pointer.
  els.scroll.addEventListener('wheel', (e) => {
    if (!e.ctrlKey) return;
    e.preventDefault();
    const t = timeAt(e.clientX);
    const offset = e.clientX - els.scroll.getBoundingClientRect().left;
    setZoom(S.pps * (e.deltaY < 0 ? 1.15 : 1 / 1.15));
    els.scroll.scrollLeft = x(t) - offset;
  }, { passive: false });

  els.zoom.addEventListener('input', () => setZoom(+els.zoom.value));
  new ResizeObserver(() => renderTimeline()).observe(els.scroll);
}

export function setZoom(pps) {
  S.pps = Math.max(10, Math.min(400, pps));
  els.zoom.value = S.pps;
  renderTimeline();
}

export function zoomToFit() {
  const d = S.engine.duration;
  setZoom(d > 0 ? (els.scroll.clientWidth - 80) / d : 80);
  els.scroll.scrollLeft = 0;
}

// x position in the window -> timeline seconds
function timeAt(clientX) {
  const r = els.content.getBoundingClientRect();
  return Math.max(0, (clientX - r.left - LEFT_PAD) / S.pps);
}
const x = (t) => LEFT_PAD + t * S.pps;

// ---------- rendering ----------
function renderHeads() {
  els.heads.innerHTML = `<div class="tl-head-spacer"></div>` + TRACKS.map((t) => {
    const st = trackState(t.id);
    const btn = (key, on, off, title) =>
      `<button class="th-btn ${st[key] ? 'active' : ''}" data-track="${t.id}" data-toggle="${key}" title="${title}">${icon(st[key] ? on : off)}</button>`;
    return `<div class="tl-head ${t.main ? 'main' : ''}" style="height:${t.h}px">
      <span class="th-name">${icon(t.icon)}<span>${t.label}</span></span>
      <span class="th-btns">
        ${btn('locked', 'lock', 'unlock', 'Lock track')}
        ${t.visual ? btn('hidden', 'eyeOff', 'eye', 'Hide track') : ''}
        ${t.audio ? btn('muted', 'volumeOff', 'volume', 'Mute track') : ''}
      </span>
    </div>`;
  }).join('');
}

export function renderTimeline() {
  if (!S.project) return;
  renderHeads();
  const dur = S.engine.duration;
  const width = Math.max(x(dur + 30), els.scroll.clientWidth);
  els.content.style.width = `${width}px`;

  // Ruler: pick a tick spacing that keeps labels readable.
  const steps = [1, 2, 5, 10, 15, 30, 60, 120, 300];
  const step = steps.find((s) => s * S.pps >= 80) || 600;
  const sub = step >= 5 ? 5 : step * 2;
  const total = (width - LEFT_PAD) / S.pps;
  let ruler = '';
  for (let t = 0; t <= total; t += step) {
    ruler += `<div class="tick" style="left:${x(t)}px"><span>${fmtTime(t)}</span></div>`;
    for (let k = 1; k < sub; k++) ruler += `<div class="tick minor" style="left:${x(t + (step * k) / sub)}px"></div>`;
  }
  for (const m of S.project.markers || []) {
    ruler += `<button class="marker" data-marker="${m.id}" style="left:${x(m.t)}px" title="Marker at ${fmtTime(m.t, true)} · right-click to remove"></button>`;
  }
  els.ruler.innerHTML = ruler;

  const hasClips = S.project.clips.length > 0;
  els.lanes.innerHTML = TRACKS.map((tr) => {
    const st = trackState(tr.id);
    const clips = S.project.clips.filter((c) => c.track === tr.id).map((c) => clipHtml(c, tr)).join('');
    const markers = tr.id === 'v1' ? transitionMarkers() : '';
    const hint = !hasClips && tr.id === 'v1'
      ? `<div class="lane-hint" style="left:${x(0)}px">${icon('upload')} Drag videos or photos here</div>` : '';
    return `<div class="lane lane-${tr.id} ${st.locked ? 'locked' : ''} ${st.hidden ? 'is-hidden' : ''}" data-track="${tr.id}" style="height:${tr.h}px">${hint}${clips}${markers}</div>`;
  }).join('');

  updatePlayhead();
}

function frames(m) {
  if (!m?.frames?.length) return null;
  let urls = frameUrls.get(m.id);
  if (!urls) {
    urls = m.frames.map((d) => {
      const [head, b64] = d.split(',');
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return URL.createObjectURL(new Blob([bytes], { type: head.slice(5).split(';')[0] }));
    });
    frameUrls.set(m.id, urls);
  }
  return urls;
}

function filmstrip(c, m, w, h) {
  const tileW = Math.max(24, Math.round(h * ((m?.width || 16) / (m?.height || 9))));
  const n = Math.min(120, Math.ceil(w / tileW));
  if (c.type === 'image') {
    return m?.thumb ? `<div class="strip" style="background-image:url('${m.thumb}');background-size:auto 100%"></div>` : '';
  }
  const urls = frames(m);
  if (!urls) return m?.thumb ? `<div class="strip" style="background-image:url('${m.thumb}');background-size:auto 100%"></div>` : '';
  let html = '<div class="strip">';
  for (let i = 0; i < n; i++) {
    const srcT = c.in + ((i * tileW) / S.pps) * (c.speed || 1);
    const idx = Math.max(0, Math.min(urls.length - 1, Math.round((srcT / Math.max(0.01, m.duration)) * (urls.length - 1))));
    html += `<img src="${urls[idx]}" style="width:${tileW}px" draggable="false">`;
  }
  return html + '</div>';
}

function waveform(c, m, w, h) {
  const peaks = m?.peaks;
  if (!peaks?.length) return '<div class="wave"></div>';
  const step = 3;
  const mid = h / 2;
  let d = '';
  for (let px = 0; px < w; px += step) {
    const srcT = c.in + (px / S.pps) * (c.speed || 1);
    const v = peaks[Math.floor(srcT * PEAK_RATE)] || 0;
    const a = Math.max(0.5, v * mid * 0.9 * Math.min(2, c.volume ?? 1));
    d += `M${px + 1} ${(mid - a).toFixed(1)}V${(mid + a).toFixed(1)}`;
  }
  return `<svg class="wave-svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><path d="${d}"/></svg>`;
}

function clipHtml(c, tr) {
  const m = mediaById(c.mediaId);
  const sel = c.id === S.selectedId ? ' selected' : '';
  const w = Math.max(4, c.dur * S.pps);
  const h = tr.h - 4;
  const style = `left:${x(c.start)}px;width:${w}px`;
  let inner = '';
  if (c.type === 'text' || c.type === 'sticker') {
    const label = c.type === 'sticker' ? c.text : (String(c.text).split('\n')[0] || 'Text');
    inner = `${c.type === 'text' ? icon(c.track === 't2' ? 'cc' : 'text') : ''}<span class="clip-label">${esc(label)}</span>`;
  } else if (c.type === 'shape') {
    inner = `<span class="clip-swatch" style="background:${c.color}"></span><span class="clip-label">${esc(c.shape)}</span>`;
  } else if (c.type === 'color') {
    const bg = c.gradient ? `linear-gradient(90deg,${c.color},${c.color2})` : c.color;
    inner = `<div class="strip" style="background:${bg}"></div><span class="clip-label">${c.gradient ? 'Gradient' : 'Color'}</span>`;
  } else if (c.type === 'audio') {
    inner = `${waveform(c, m, w, h)}<span class="clip-label">${icon('music')}${esc(m?.name || 'Audio')}</span>`;
  } else {
    inner = `${filmstrip(c, m, w, h)}<span class="clip-label">${esc(m?.name || 'Media')}</span>`;
  }
  const badges = [
    c.speed && c.speed !== 1 ? `<span class="badge">${c.speed}×</span>` : '',
    c.effect && c.effect !== 'none' ? `<span class="badge">${icon('sparkles')}</span>` : '',
    (c.animIn && c.animIn !== 'none') || (c.animOut && c.animOut !== 'none') ? `<span class="badge">${icon('wand')}</span>` : '',
    c.volume === 0 && hasSource(c) ? `<span class="badge">${icon('volumeOff')}</span>` : '',
    c.mask && c.mask !== 'none' ? `<span class="badge">${icon('mask')}</span>` : '',
    c.chroma ? `<span class="badge">${icon('droplet')}</span>` : '',
  ].join('');
  const fades = `${c.fadeIn ? `<div class="fade in" style="width:${c.fadeIn * S.pps}px"></div>` : ''}${c.fadeOut ? `<div class="fade out" style="width:${c.fadeOut * S.pps}px"></div>` : ''}`;
  const kfs = keyTimes(c).filter((t) => t >= 0 && t <= c.dur)
    .map((t) => `<span class="kf-dot" style="left:${t * S.pps}px"></span>`).join('');
  return `<div class="clip clip-${c.type}${sel}${m?.error ? ' broken' : ''}" data-id="${c.id}" style="${style}">
    ${inner}<span class="badges">${badges}</span>${fades}${kfs}<div class="handle l"></div><div class="handle r"></div></div>`;
}

function transitionMarkers() {
  return S.project.clips.filter((c) => c.track === 'v1' && prevMainClip(c)).map((c) =>
    `<button class="tr-marker ${c.transition ? 'has' : ''}" data-tr="${c.id}" style="left:${x(c.start)}px"
      title="${c.transition ? 'Edit transition' : 'Add a transition'}">${icon(c.transition ? 'transition' : 'plus')}</button>`).join('');
}

export function updatePlayhead() {
  const px = x(S.engine.time);
  els.playhead.style.transform = `translateX(${px}px)`;
  // Follow the playhead while playing.
  if (S.engine.playing) {
    const view = els.scroll;
    if (px > view.scrollLeft + view.clientWidth - 60 || px < view.scrollLeft) view.scrollLeft = px - 40;
  }
}

// ---------- interactions ----------
function snapTargets(excludeId) {
  const pts = [0, S.engine.time, ...(S.project.markers || []).map((m) => m.t)];
  for (const c of S.project.clips) {
    if (c.id === excludeId) continue;
    pts.push(c.start, c.start + c.dur);
  }
  return pts;
}

function snapTo(value, targets) {
  if (!S.snap) return null;
  const tol = SNAP_PX / S.pps;
  let best = null, bestD = tol;
  for (const p of targets) {
    const d = Math.abs(p - value);
    if (d < bestD) { best = p; bestD = d; }
  }
  return best;
}

function laneAt(clientY) {
  for (const lane of els.lanes.querySelectorAll('.lane')) {
    const r = lane.getBoundingClientRect();
    if (clientY >= r.top && clientY < r.bottom) return lane.dataset.track;
  }
  return null;
}

function onLanePointerDown(e) {
  if (e.button !== 0) return;

  const marker = e.target.closest('.tr-marker');
  if (marker) {
    select(marker.dataset.tr);
    hooks.openTransitions();
    return;
  }

  const clipEl = e.target.closest('.clip');

  // Empty space: deselect and scrub.
  if (!clipEl) {
    select(null);
    S.engine.seek(timeAt(e.clientX));
    const move = (ev) => S.engine.seek(timeAt(ev.clientX));
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', () => window.removeEventListener('pointermove', move), { once: true });
    return;
  }

  const c = clipById(clipEl.dataset.id);
  if (!c) return;
  select(c.id);
  if (trackState(c.track).locked) return;

  const mode = e.target.classList.contains('handle')
    ? (e.target.classList.contains('l') ? 'trimL' : 'trimR')
    : 'move';
  const startX = e.clientX, startY = e.clientY;
  const orig = { start: c.start, dur: c.dur, in: c.in, track: c.track, keys: c.keys ? structuredClone(c.keys) : null };
  const m = mediaById(c.mediaId);
  const speed = c.speed || 1;
  const srcLen = hasSource(c) && m ? m.duration : Infinity;
  const targets = snapTargets(c.id);
  let moved = false;

  const onMove = (ev) => {
    if (!moved && Math.abs(ev.clientX - startX) < 3 && Math.abs(ev.clientY - startY) < 3) return;
    if (!moved) { pushUndo(); moved = true; document.body.classList.add('dragging'); }
    const d = (ev.clientX - startX) / S.pps;

    if (mode === 'move') {
      let ns = Math.max(0, orig.start + d);
      const sStart = snapTo(ns, targets);
      const sEnd = snapTo(ns + c.dur, targets);
      if (sStart !== null) ns = sStart;
      else if (sEnd !== null) ns = sEnd - c.dur;
      c.start = Math.max(0, ns);
      const lane = laneAt(ev.clientY);
      const tr = TRACKS.find((t) => t.id === lane);
      if (tr && tr.accepts.includes(c.type) && !trackState(lane).locked) {
        if (c.track !== lane) c.bgBlur = lane === 'v1';
        c.track = lane;
      }
    } else if (mode === 'trimL') {
      let ns = orig.start + d;
      const s = snapTo(ns, targets);
      if (s !== null) ns = s;
      let delta = ns - orig.start;
      delta = Math.max(delta, -orig.start);
      if (hasSource(c)) delta = Math.max(delta, -orig.in / speed);
      delta = Math.min(delta, orig.dur - MIN_DUR);
      c.start = orig.start + delta;
      c.dur = orig.dur - delta;
      if (hasSource(c)) c.in = orig.in + delta * speed;
      if (orig.keys) { c.keys = structuredClone(orig.keys); shiftKeys(c, delta); }
      compactMain();
    } else {
      let ne = orig.start + orig.dur + d;
      const s = snapTo(ne, targets);
      if (s !== null) ne = s;
      c.dur = Math.max(MIN_DUR, Math.min(ne - orig.start, (srcLen - c.in) / speed));
      compactMain();
    }
    renderTimeline();
    S.engine.render();
  };

  const onUp = () => {
    window.removeEventListener('pointermove', onMove);
    document.body.classList.remove('dragging');
    if (moved) changed();
  };
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp, { once: true });
}
