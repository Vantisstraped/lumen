// Captions: subtitle files (.srt / .vtt), script-to-captions, caption styles.
// Captions live on their own track (t2) so they can be restyled together.
import { api } from './api.js';
import { S, makeClip, pushUndo, changed, emit, clipById } from './state.js';
import { $, modal, toast } from './ui.js';

export const CAPTION_STYLES = {
  classic: { label: 'Classic', preview: { text: 'Hello there', font: 'Segoe UI' }, font: 'sans', size: 64, bold: true, color: '#ffffff', outline: true, outlineColor: '#000000', box: false, shadow: false },
  boxed: { label: 'Boxed', preview: { text: 'Hello there', font: 'Segoe UI' }, font: 'sans', size: 56, bold: false, color: '#ffffff', outline: false, box: true, boxColor: '#000000', shadow: false },
  bold: { label: 'Bold pop', preview: { text: 'HELLO', font: 'Impact' }, font: 'display', size: 84, bold: false, color: '#ffffff', outline: true, outlineColor: '#000000', box: false, shadow: true, animIn: 'pop', animDur: 0.2 },
  yellow: { label: 'Yellow', preview: { text: 'Hello there', font: 'Segoe UI' }, font: 'sans', size: 64, bold: true, color: '#FFD400', outline: true, outlineColor: '#000000', box: false, shadow: false },
  highlight: { label: 'Highlight', preview: { text: 'Hello', font: 'Segoe UI' }, font: 'sans', size: 60, bold: true, color: '#111111', outline: false, box: true, boxColor: '#FFB020', shadow: false },
  minimal: { label: 'Minimal', preview: { text: 'hello there', font: 'Georgia' }, font: 'serif', size: 56, bold: false, color: '#ffffff', outline: false, box: false, shadow: true },
};

const STYLE_KEYS = ['font', 'size', 'bold', 'color', 'outline', 'outlineColor', 'box', 'boxColor', 'shadow', 'animIn', 'animDur'];

// Props for a new caption in the project's current caption style.
export function captionStyleProps() {
  const s = CAPTION_STYLES[S.project?.captionStyle] || CAPTION_STYLES.classic;
  const tall = S.project && (S.project.ratio === '9:16' || S.project.ratio === '4:5');
  const props = { y: tall ? 0.22 : 0.36, animIn: 'none', animOut: 'none', italic: false, letter: 0, align: 'center' };
  for (const k of STYLE_KEYS) if (s[k] !== undefined) props[k] = s[k];
  return props;
}

// ---------- parsing ----------
function parseTime(s) {
  const m = /(?:(\d+):)?(\d{1,2}):(\d{1,2})(?:[.,](\d{1,3}))?/.exec(s.trim());
  if (!m) return null;
  return (+(m[1] || 0)) * 3600 + (+m[2]) * 60 + (+m[3]) + (m[4] ? +m[4].padEnd(3, '0') / 1000 : 0);
}

export function parseSubtitles(text) {
  const out = [];
  const blocks = text.replace(/\r/g, '').replace(/^﻿/, '').split(/\n\s*\n/);
  for (const block of blocks) {
    const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
    const i = lines.findIndex((l) => l.includes('-->'));
    if (i < 0) continue;
    const [a, b] = lines[i].split('-->');
    const start = parseTime(a), end = parseTime((b || '').split(/\s/).filter(Boolean)[0] || '');
    if (start == null || end == null || end <= start) continue;
    const words = lines.slice(i + 1).join('\n').replace(/<[^>]+>/g, '').replace(/\{[^}]+\}/g, '').trim();
    if (words) out.push({ start, end, text: words });
  }
  return out;
}

// Splits a script into caption-sized chunks.
export function chunkScript(script, maxWords = 6) {
  const sentences = script.replace(/\s+/g, ' ').trim().split(/(?<=[.!?…])\s+/).filter(Boolean);
  const chunks = [];
  for (const s of sentences) {
    const words = s.split(' ');
    const n = Math.ceil(words.length / maxWords);
    const per = Math.ceil(words.length / n);
    for (let i = 0; i < words.length; i += per) chunks.push(words.slice(i, i + per).join(' '));
  }
  return chunks;
}

// Times chunks across `span` seconds, longer chunks staying longer.
export function timeChunks(chunks, start, span) {
  const weight = chunks.map((c) => Math.max(2, c.split(' ').length) + 0.4);
  const total = weight.reduce((a, b) => a + b, 0);
  let t = start;
  return chunks.map((text, i) => {
    const dur = (span * weight[i]) / total;
    const item = { start: t, end: t + dur, text };
    t += dur;
    return item;
  });
}

// ---------- creating ----------
export function addCaptions(list, { replace = false } = {}) {
  if (!S.project || !list.length) return [];
  pushUndo();
  if (replace) S.project.clips = S.project.clips.filter((c) => c.track !== 't2');
  const style = captionStyleProps();
  const made = list.map((it) => makeClip('text', 't2', {
    ...style, text: it.text, start: Math.max(0, it.start), dur: Math.max(0.2, it.end - it.start), caption: true,
  }));
  S.project.clips.push(...made);
  if (!clipById(S.selectedId)) S.selectedId = null;
  changed();
  emit('select');
  return made;
}

export function restyleCaptions(style) {
  const caps = S.project.clips.filter((c) => c.track === 't2');
  if (!caps.length) return;
  pushUndo();
  for (const c of caps) for (const [k, v] of Object.entries(style)) if (k !== 'label' && k !== 'preview') c[k] = v;
  changed();
}

export async function importSubtitleFile() {
  const f = await api.pickText();
  if (!f) return;
  const list = parseSubtitles(f.text);
  if (!list.length) return toast(`No captions found in “${f.name}”. Lumen reads .srt and .vtt files.`);
  const hasOld = S.project.clips.some((c) => c.track === 't2');
  addCaptions(list, { replace: hasOld });
  toast(`${list.length} captions added from ${f.name}`);
}

export async function scriptToCaptions() {
  const dur = S.engine.duration;
  const from = dur > 0 && S.engine.time < dur - 0.5 ? S.engine.time : 0;
  const res = await modal({
    title: 'Captions from a script',
    wide: true,
    body: `
      <p class="muted small">Paste or type what’s said in the video. Lumen splits it into short captions and spaces them out. You can fine-tune any caption on the timeline afterwards.</p>
      <textarea class="input" id="cap-script" rows="8" placeholder="Hey everyone, welcome back to the channel! Today I’m going to show you…"></textarea>
      <div class="field-pair">
        <label class="field"><span>Words per caption</span>
          <select class="input" id="cap-words">
            <option value="3">1–3 (punchy, Shorts style)</option>
            <option value="6" selected>4–6 (balanced)</option>
            <option value="10">7–10 (subtitles)</option>
          </select></label>
        <label class="field"><span>Timing</span>
          <select class="input" id="cap-timing">
            ${dur > 0 ? `<option value="fit" selected>Spread from ${from > 0 ? 'the playhead' : 'the start'} to the end (${Math.round(dur - from)}s)</option>` : ''}
            <option value="pace" ${dur > 0 ? '' : 'selected'}>Normal speaking pace (≈ 2.5 words/sec)</option>
          </select></label>
      </div>
      ${S.project.clips.some((c) => c.track === 't2') ? '<label class="ctl-row"><span>Replace the captions already there</span><input type="checkbox" class="switch" id="cap-replace" checked></label>' : ''}`,
    buttons: [
      { label: 'Cancel', value: () => null },
      {
        label: 'Add captions', primary: true, value: (w) => ({
          script: $('#cap-script', w).value, words: +$('#cap-words', w).value,
          timing: $('#cap-timing', w).value, replace: $('#cap-replace', w)?.checked || false,
        }),
      },
    ],
    onOpen: (w) => setTimeout(() => $('#cap-script', w).focus(), 50),
  });
  if (!res || !res.script.trim()) return;
  const chunks = chunkScript(res.script, res.words);
  const words = res.script.trim().split(/\s+/).length;
  const span = res.timing === 'fit' ? Math.max(1, dur - from) : Math.max(1, words / 2.5);
  const start = res.timing === 'fit' ? from : S.engine.time;
  addCaptions(timeChunks(chunks, start, span), { replace: res.replace });
  toast(`${chunks.length} captions added`);
}
