// Bridge to the desktop app. When the UI runs in a plain browser (for quick
// previews during development) it falls back to localStorage and downloads.
const native = window.lumen;
const LS_KEY = 'lumen.projects.v1';

const readLS = () => { try { return JSON.parse(localStorage.getItem(LS_KEY)) || {}; } catch { return {}; } };
const writeLS = (all) => localStorage.setItem(LS_KEY, JSON.stringify(all));
const summary = (p) => ({ id: p.id, name: p.name, ratio: p.ratio, updatedAt: p.updatedAt, duration: p.duration, thumb: p.thumb });
const browserFile = (f) => ({ path: URL.createObjectURL(f), name: f.name });

const browserExports = new Map();
let nextBrowserExport = 1;

export const api = {
  isNative: !!native,

  mediaUrl(p) {
    // Generated media (sound effects, freeze frames) is stored inline as data URLs.
    if (p.startsWith('data:') || p.startsWith('blob:')) return p;
    return native ? `lumen://app/media/${encodeURIComponent(p)}` : p;
  },

  async pickMedia() {
    if (native) return native.pickMedia();
    return new Promise((resolve) => {
      const input = Object.assign(document.createElement('input'), { type: 'file', multiple: true, accept: 'video/*,audio/*,image/*' });
      input.onchange = () => resolve([...input.files].map(browserFile));
      input.click();
    });
  },

  filesFromDrop(files) {
    return [...files].map((f) => (native ? { path: native.pathForFile(f), name: f.name } : browserFile(f)));
  },

  async listProjects() {
    if (native) return native.listProjects();
    return Object.values(readLS()).map(summary).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  },

  async loadProject(id) {
    if (native) return native.loadProject(id);
    return structuredClone(readLS()[id]);
  },

  async saveProject(p) {
    if (native) return native.saveProject(p);
    const all = readLS();
    all[p.id] = p;
    writeLS(all);
    return true;
  },

  async deleteProject(id) {
    if (native) return native.deleteProject(id);
    const all = readLS();
    delete all[id];
    writeLS(all);
    return true;
  },

  async chooseExportPath(name, ext) {
    return native ? native.chooseExportPath(name, ext) : name;
  },

  async exportBegin(filePath) {
    if (native) return native.exportBegin(filePath);
    const id = nextBrowserExport++;
    browserExports.set(id, { name: filePath, chunks: [] });
    return id;
  },

  // position: byte offset to write at (fast MP4 export patches earlier bytes); omitted = append.
  async exportChunk(id, data, position) {
    if (native) return native.exportChunk(id, data, position);
    const ex = browserExports.get(id);
    if (Number.isInteger(position)) (ex.placed ||= []).push({ data: data.slice(), position });
    else ex.chunks.push(data);
    return true;
  },

  async exportEnd(id, cancelled, mime) {
    if (native) return native.exportEnd(id, cancelled);
    const ex = browserExports.get(id);
    browserExports.delete(id);
    if (!cancelled && ex) {
      const a = document.createElement('a');
      let parts = ex.chunks;
      if (ex.placed) {
        const size = Math.max(...ex.placed.map((c) => c.position + c.data.byteLength));
        const out = new Uint8Array(size);
        for (const c of ex.placed) out.set(c.data, c.position);
        parts = [out];
      }
      a.href = URL.createObjectURL(new Blob(parts, { type: mime }));
      this.lastExportUrl = a.href; // for checking exports in the browser preview
      a.download = ex.name;
      a.click();
    }
    return true;
  },

  showInFolder(p) {
    if (native) native.showInFolder(p);
  },

  // A subtitle/text file: { name, text } or null.
  async pickText() {
    if (native) return native.pickText();
    return new Promise((resolve) => {
      const input = Object.assign(document.createElement('input'), { type: 'file', accept: '.srt,.vtt,.txt' });
      input.onchange = async () => {
        const f = input.files[0];
        resolve(f ? { name: f.name, text: await f.text() } : null);
      };
      input.click();
    });
  },

  // Where a new recording is saved (desktop app), or null in the browser.
  async recordingPath(ext) {
    return native ? native.recordingPath(ext) : null;
  },
};

export function mediaKind(name) {
  const ext = name.split('.').pop().toLowerCase();
  if (['mp4', 'm4v', 'mov', 'webm', 'mkv'].includes(ext)) return 'video';
  if (['mp3', 'wav', 'm4a', 'aac', 'ogg', 'flac'].includes(ext)) return 'audio';
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp'].includes(ext)) return 'image';
  return null;
}
