// Update banner: shows while a new version downloads, then offers a restart.
import { esc } from './ui.js';
import { icon } from './icons.js';

export function initUpdates() {
  const native = window.lumen;
  if (!native?.onUpdate) return;
  let dismissed = null;
  const el = document.createElement('div');
  el.className = 'update-banner';
  el.hidden = true;
  document.body.append(el);

  const show = (s) => {
    if (s.status === 'downloading') {
      el.hidden = false;
      el.innerHTML = `${icon('download')}<span>Downloading Lumen ${esc(s.version || '')}… ${s.percent || 0}%</span>`;
    } else if (s.status === 'ready' && dismissed !== s.version) {
      el.hidden = false;
      el.innerHTML = `${icon('sparkles')}<span><b>Lumen ${esc(s.version)} is ready.</b> Restart to update. Your projects are saved.</span>
        <button class="btn small primary" data-up="install">Restart now</button>
        <button class="btn small ghost" data-up="later">Later</button>`;
    } else {
      el.hidden = true;
    }
  };
  el.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-up]');
    if (!b) return;
    if (b.dataset.up === 'later') {
      const s = await native.updateGet();
      dismissed = s.version;
      el.hidden = true;
    } else {
      b.disabled = true;
      b.textContent = 'Restarting…';
      native.updateInstall();
    }
  });
  native.onUpdate(show);
  native.updateGet().then(show).catch(() => {});
}
