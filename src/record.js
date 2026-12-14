// Recording: voiceover (mic, while the timeline plays), camera, and screen.
// Recordings stream to disk (Videos/Lumen Recordings) and land in the project.
import { api } from './api.js';
import { S } from './state.js';
import { actions } from './editor.js';
import { $, $$, esc, modal, toast, fmtTime } from './ui.js';
import { icon } from './icons.js';

const native = window.lumen;
const VIDEO_MIMES = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
const AUDIO_MIMES = ['audio/webm;codecs=opus', 'audio/webm'];

export async function openRecorder(kind) {
  if (S.recording || S.exporting || !S.project) return;
  if (!navigator.mediaDevices || !window.MediaRecorder) return toast('Recording isn’t available here');
  try {
    if (kind === 'voice') await recordVoice();
    else if (kind === 'camera') await recordCamera();
    else if (kind === 'screen') await recordScreen();
  } catch (err) {
    console.error(err);
    endRecordingUi();
    toast(`Recording stopped: ${err.message || err}`);
  }
}

// ---------- shared ----------
const stamp = () => {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}.${p(d.getMinutes())}.${p(d.getSeconds())}`;
};

// Starts a MediaRecorder writing to a file (desktop) or memory (browser).
async function startRecorder(stream, mimes, label) {
  const mime = mimes.find((m) => MediaRecorder.isTypeSupported(m));
  if (!mime) throw new Error('This recording format isn’t supported');
  const name = `${label} ${stamp()}.webm`;
  const path = await api.recordingPath(name);
  let handle = null;
  const chunks = [];
  if (path) handle = await api.exportBegin(path);

  const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 10_000_000, audioBitsPerSecond: 160_000 });
  let chain = Promise.resolve();
  rec.ondataavailable = (e) => {
    if (!e.data.size) return;
    const blob = e.data;
    if (handle == null) { chunks.push(blob); return; }
    chain = chain.then(async () => api.exportChunk(handle, new Uint8Array(await blob.arrayBuffer()))).catch((err) => console.error(err));
  };
  rec.start(1000);

  return {
    async finish(cancel = false) {
      const stopped = new Promise((r) => (rec.onstop = r));
      if (rec.state !== 'inactive') rec.stop();
      await stopped;
      await chain;
      stream.getTracks().forEach((t) => t.stop());
      if (handle != null) {
        await api.exportEnd(handle, cancel);
        return cancel ? null : { path, name };
      }
      return cancel ? null : { path: URL.createObjectURL(new Blob(chunks, { type: mime })), name };
    },
  };
}

function countdown(n = 3) {
  return new Promise((resolve) => {
    const el = document.createElement('div');
    el.className = 'countdown';
    document.body.append(el);
    let i = n;
    const tick = () => {
      if (i === 0) { el.remove(); resolve(); return; }
      el.textContent = i--;
      el.classList.remove('beat'); void el.offsetWidth; el.classList.add('beat');
      setTimeout(tick, 800);
    };
    tick();
  });
}

let barEl = null, barTimer = null;
function showRecBar(label, onStop, onCancel) {
  S.recording = true;
  barEl = document.createElement('div');
  barEl.className = 'rec-bar';
  barEl.innerHTML = `<span class="rec-dot"></span><b>${esc(label)}</b><span class="rec-time">00:00</span>
    <button class="btn small rec-stop">${icon('stop')}Stop</button>
    <button class="icon-btn sm rec-cancel" title="Discard">${icon('x')}</button>`;
  document.body.append(barEl);
  const t0 = performance.now();
  barTimer = setInterval(() => { $('.rec-time', barEl).textContent = fmtTime((performance.now() - t0) / 1000); }, 250);
  $('.rec-stop', barEl).onclick = onStop;
  $('.rec-cancel', barEl).onclick = onCancel;
}

function endRecordingUi() {
  clearInterval(barTimer);
  barEl?.remove();
  barEl = null;
  $$('.cam-float').forEach((e) => e.remove());
  S.recording = false;
  S.engine.muteAll = false;
  native?.recDisarm?.();
}

async function addRecording(file, kind, place) {
  if (!file) return;
  const [m] = await actions.importMedia([{ ...file, kind }], false);
  if (!m || m.error) return toast('The recording couldn’t be opened');
  place(m);
}

// ---------- voiceover ----------
async function recordVoice() {
  let mic;
  try {
    mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  } catch {
    return toast('Lumen couldn’t use your microphone. Check Windows Settings → Privacy → Microphone.');
  }
  const eng = S.engine;
  eng.pause();
  const start = eng.time;
  toast('Get ready… recording starts after the countdown');
  await countdown(3);
  const rec = await startRecorder(mic, AUDIO_MIMES, 'Voiceover');
  // Mute the project so speakers don't bleed into the mic.
  eng.muteAll = true;
  let done = false;
  const finish = async (cancel) => {
    if (done) return;
    done = true;
    eng.onEnded = null;
    eng.pause();
    endRecordingUi();
    const file = await rec.finish(cancel);
    if (cancel) return toast('Voiceover discarded');
    await addRecording(file, 'audio', (m) => {
      actions.addMedia(m, 'a3', start);
      toast('Voiceover added to the Voiceover track');
    });
  };
  showRecBar('Recording voiceover', () => finish(false), () => finish(true));
  if (eng.duration - start > 0.1) {
    eng.play();
    eng.onEnded = () => finish(false);
  }
}

// ---------- camera ----------
async function recordCamera() {
  let cam;
  try {
    cam = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 } },
      audio: { echoCancellation: true, noiseSuppression: true },
    });
  } catch {
    return toast('Lumen couldn’t use your camera. Check Windows Settings → Privacy → Camera.');
  }
  const go = await modal({
    title: 'Record camera',
    wide: true,
    body: `<video class="cam-preview" autoplay muted playsinline></video>
      <label class="ctl-row"><span>Add as a picture-in-picture bubble (Overlay track)</span><input type="checkbox" class="switch" id="cam-pip"></label>`,
    buttons: [{ label: 'Cancel', value: () => null }, { label: 'Start recording', primary: true, value: (w) => ({ pip: $('#cam-pip', w).checked }) }],
    onOpen: (w) => { $('.cam-preview', w).srcObject = cam; },
  });
  if (!go) { cam.getTracks().forEach((t) => t.stop()); return; }
  await countdown(3);
  const rec = await startRecorder(cam, VIDEO_MIMES, 'Camera');
  const float = document.createElement('video');
  Object.assign(float, { className: 'cam-float', autoplay: true, muted: true, playsInline: true, srcObject: cam });
  document.body.append(float);
  const at = S.engine.time;
  let done = false;
  const finish = async (cancel) => {
    if (done) return;
    done = true;
    endRecordingUi();
    const file = await rec.finish(cancel);
    if (cancel) return toast('Recording discarded');
    await addRecording(file, 'video', (m) => {
      if (go.pip) {
        actions.addMedia(m, 'v2', at);
        const c = S.project.clips.find((k) => k.id === S.selectedId);
        if (c) {
          Object.assign(c, { scale: 0.32, x: 0.33, y: 0.28, mask: 'circle', borderW: 6, borderColor: '#ffffff', fit: 'fill' });
          S.engine.render();
          actions.renderInspector();
        }
      } else actions.addMedia(m);
      toast('Camera recording added');
    });
  };
  showRecBar('Recording camera', () => finish(false), () => finish(true));
}

// ---------- screen ----------
async function pickSource() {
  const sources = await native.recSources();
  if (!sources.length) throw new Error('No screens found');
  let chosen = sources[0].id;
  return modal({
    title: 'Record screen',
    wide: true,
    body: `<p class="muted small">Choose what to record.</p>
      <div class="source-grid">${sources.map((s, i) => `
        <button class="source ${i === 0 ? 'active' : ''}" data-src="${esc(s.id)}">
          <img src="${s.thumb}" alt=""><span>${icon(s.screen ? 'monitor' : 'images')}${esc(s.name)}</span>
        </button>`).join('')}</div>
      <label class="ctl-row"><span>Record computer sound</span><input type="checkbox" class="switch" id="rs-sys" checked></label>
      <label class="ctl-row"><span>Record my microphone</span><input type="checkbox" class="switch" id="rs-mic"></label>
      <label class="ctl-row"><span>Hide Lumen while recording <span class="muted">(stop with Ctrl+Shift+R)</span></span><input type="checkbox" class="switch" id="rs-hide" checked></label>`,
    buttons: [
      { label: 'Cancel', value: () => null },
      { label: 'Start recording', primary: true, value: (w) => ({ id: chosen, sys: $('#rs-sys', w).checked, mic: $('#rs-mic', w).checked, hide: $('#rs-hide', w).checked }) },
    ],
    onOpen: (w) => w.addEventListener('click', (e) => {
      const b = e.target.closest('[data-src]');
      if (!b) return;
      chosen = b.dataset.src;
      $$('.source', w).forEach((x) => x.classList.toggle('active', x === b));
    }),
  });
}

async function recordScreen() {
  let opts = { sys: true, mic: false, hide: false };
  if (native?.recSources) {
    opts = await pickSource();
    if (!opts) return;
    await native.recSelect(opts.id, opts.sys);
  }
  let display;
  try {
    display = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 30 } }, audio: opts.sys });
  } catch {
    return toast('Screen recording was blocked or cancelled');
  }
  // Mix computer sound + mic into one track.
  let mic = null, mixCtx = null;
  const tracks = [...display.getVideoTracks()];
  if (opts.mic) {
    try { mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); } catch { toast('Microphone not available, recording without it'); }
  }
  const audioSrcs = [display.getAudioTracks().length ? display : null, mic].filter(Boolean);
  if (audioSrcs.length === 1) tracks.push(...audioSrcs[0].getAudioTracks());
  else if (audioSrcs.length > 1) {
    mixCtx = new AudioContext();
    const dest = mixCtx.createMediaStreamDestination();
    for (const s of audioSrcs) mixCtx.createMediaStreamSource(s).connect(dest);
    tracks.push(...dest.stream.getAudioTracks());
  }
  const stream = new MediaStream(tracks);

  await countdown(3);
  const rec = await startRecorder(stream, VIDEO_MIMES, 'Screen recording');
  let done = false;
  const finish = async (cancel) => {
    if (done) return;
    done = true;
    endRecordingUi();
    display.getTracks().forEach((t) => t.stop());
    mic?.getTracks().forEach((t) => t.stop());
    const file = await rec.finish(cancel);
    mixCtx?.close();
    if (cancel) return toast('Recording discarded');
    await addRecording(file, 'video', (m) => {
      actions.addMedia(m);
      toast('Screen recording added to the timeline');
    });
  };
  showRecBar('Recording screen', () => finish(false), () => finish(true));
  display.getVideoTracks()[0].addEventListener('ended', () => finish(false));
  native?.onRecStop?.(() => finish(false));
  await native?.recArm?.(opts.hide);
}
