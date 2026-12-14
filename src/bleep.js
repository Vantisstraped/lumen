// Auto bleep: finds swear words in the captions, censors them (F***IN') and
// bleeps the sound at the moment each one is said.
import { S, uid, makeClip, propAt, addKey, KEY_EPS, pushUndo, changed } from './state.js';
import { SFX, renderSfx } from './sfx.js';

export const SWEAR_SETS = {
  strong: { label: 'F-word', words: ['(mother)?f+u+c+k\\w*', 'f+u+k+\\w*', 'fuckin\\w*'] },
  slurs: { label: 'Slurs', words: ['retard\\w*', 'fag\\w*', 'nigg\\w*', 'mongoloid\\w*'] },
  mild: { label: 'Mild swears (shit, bitch, ass, damn)', words: ['shit\\w*', 'bitch\\w*', 'ass', 'asshole\\w*', 'damn\\w*', 'bastard\\w*', 'dick\\w*'] },
};

function swearRegex(sets) {
  const words = sets.flatMap((k) => SWEAR_SETS[k].words);
  return new RegExp(`^(${words.join('|')})$`, 'i');
}

// "fucking?" -> "F***IN'?" style: first letter, up to 3 stars, IN' for -ing words. Keeps punctuation and case.
export function censorWord(word) {
  const m = /^([^A-Za-z]*)([A-Za-z']+)(.*)$/.exec(word);
  if (!m) return word;
  const [, pre, core, post] = m;
  const letters = core.replace(/'/g, '');
  const upper = core === core.toUpperCase();
  const ing = /(ing|in)$/i.test(letters) && letters.length > 4;
  const stars = '*'.repeat(Math.min(3, letters.length - 1));
  return pre + core[0] + stars + (ing ? (upper ? "IN'" : "in'") : '') + post;
}

const bare = (w) => w.replace(/[^A-Za-z]/g, '');
const isCaption = (c) => c.type === 'text' && (c.track === 't2' || c.caption);

// When each word of a caption is said. Word-by-word captions (one highlighted word)
// cover exactly that word; otherwise time is shared out by word length.
function wordSpans(c) {
  const words = String(c.text || '').split(/\s+/).filter(Boolean);
  if (Number.isInteger(c.hiWord) && c.hiWord >= 0) {
    return words.map((w, i) => (i === c.hiWord ? [c.start, c.start + c.dur] : null));
  }
  const weights = words.map((w) => Math.max(1, bare(w).length) + 1);
  const total = weights.reduce((a, b) => a + b, 0);
  let t = c.start;
  return weights.map((wt) => { const s = t; t += (c.dur * wt) / total; return [s, t]; });
}

// Silence a clip's sound between a and b (timeline seconds) using volume keyframes.
function muteRange(c, a, b) {
  const ramp = KEY_EPS + 0.002;
  const lo = Math.max(c.start, a - ramp), hi = Math.min(c.start + c.dur, b + ramp);
  const before = propAt(c, 'volume', lo) ?? 1, after = propAt(c, 'volume', hi) ?? 1;
  if (c.keys?.volume) c.keys.volume = c.keys.volume.filter((k) => k.t + c.start < lo - 1e-3 || k.t + c.start > hi + 1e-3);
  if (lo > c.start + 1e-3) addKey(c, 'volume', lo, before);
  addKey(c, 'volume', Math.max(c.start, a), 0);
  addKey(c, 'volume', Math.min(c.start + c.dur, b), 0);
  if (hi < c.start + c.dur - 1e-3) addKey(c, 'volume', hi, after);
}

async function bleepMedia() {
  let m = S.project.media.find((x) => x.sfx === 'bleep');
  if (!m) {
    const s = SFX.find((x) => x.id === 'bleep');
    m = { id: uid(), name: s.name, path: await renderSfx('bleep'), kind: 'audio', duration: s.len, sfx: 'bleep' };
    S.project.media.push(m);
  }
  return m;
}

// Returns { words, bleeps } counts. sets: which SWEAR_SETS; sound: add the tone (else just mute).
export async function autoBleep({ sets = ['strong', 'slurs'], sound = true, padIn = 0.08, padOut = 0.1 } = {}) {
  const re = swearRegex(sets);
  const caps = S.project.clips.filter(isCaption);
  const found = [];
  for (const c of caps) {
    const words = String(c.text || '').split(/\s+/).filter(Boolean);
    if (!words.some((w) => re.test(bare(w)))) continue;
    found.push({ c, words, spans: wordSpans(c) });
  }
  if (!found.length) return { words: 0, bleeps: 0 };

  pushUndo();
  // Times to bleep, then censor the text.
  let ranges = [];
  let count = 0;
  for (const { c, words, spans } of found) {
    words.forEach((w, i) => {
      if (!re.test(bare(w))) return;
      count++;
      if (spans[i]) ranges.push([Math.max(0, spans[i][0] - padIn), spans[i][1] + padOut]);
    });
    // Rebuild the text, keeping line breaks.
    let n = 0;
    c.text = String(c.text).split('\n').map((line) => line.split(' ').map((w) => {
      if (!w) return w;
      const out = re.test(bare(w)) ? censorWord(w) : w;
      n++;
      return out;
    }).join(' ')).join('\n');
  }
  ranges.sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const r of ranges) {
    const last = merged[merged.length - 1];
    if (last && r[0] <= last[1] + 0.05) last[1] = Math.max(last[1], r[1]);
    else merged.push([...r]);
  }

  const bleepId = sound ? (await bleepMedia()).id : null;
  const sounding = S.project.clips.filter((c) => (c.type === 'video' || c.type === 'audio') && c.mediaId !== bleepId);
  for (const [a, b] of merged) {
    for (const c of sounding) {
      if (c.start < b && c.start + c.dur > a) muteRange(c, a, b);
    }
    if (sound) {
      const track = ['a1', 'a2', 'a3'].find((t) => !S.project.clips.some((x) => x.track === t && x.start < b && x.start + x.dur > a)) || 'a1';
      S.project.clips.push(makeClip('audio', track, { mediaId: bleepId, start: a, dur: Math.min(3, b - a), name: 'Bleep' }));
    }
  }
  changed();
  return { words: count, bleeps: merged.length };
}
