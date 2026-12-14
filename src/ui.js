// Small shared UI pieces: toast, dialogs, popup menus.
// (Electron does not support window.prompt, so dialogs are built here.)
import { icon } from './icons.js';

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function fmtTime(sec, frames = false) {
  sec = Math.max(0, sec || 0);
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  const base = `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  if (!frames) return base;
  return `${base}.${String(Math.floor((sec % 1) * 100)).padStart(2, '0')}`;
}

export function timeAgo(ts) {
  if (!ts) return 'never';
  const s = (Date.now() - ts) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} hours ago`;
  if (s < 172800) return 'yesterday';
  return `${Math.floor(s / 86400)} days ago`;
}

let toastTimer;
export function toast(msg) {
  let el = $('#toast');
  if (!el) {
    el = Object.assign(document.createElement('div'), { id: 'toast', className: 'toast' });
    el.setAttribute('role', 'status');
    document.body.append(el);
  }
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2200);
}

// Generic modal. `body` is HTML; resolves with the clicked button's value (or null).
export function modal({ title, body = '', buttons = [], onOpen, wide = false }) {
  return new Promise((resolve) => {
    const wrap = document.createElement('div');
    wrap.className = 'modal-backdrop';
    wrap.innerHTML = `
      <div class="modal ${wide ? 'wide' : ''}" role="dialog" aria-modal="true">
        <div class="modal-head">
          <h3>${esc(title)}</h3>
          <button class="icon-btn" data-close title="Close">${icon('x')}</button>
        </div>
        <div class="modal-body">${body}</div>
        ${buttons.length ? `<div class="modal-actions">${buttons.map((b, i) =>
          `<button class="btn ${b.primary ? 'primary' : ''} ${b.danger ? 'danger' : ''}" data-i="${i}">${esc(b.label)}</button>`).join('')}</div>` : ''}
      </div>`;
    document.body.append(wrap);

    const close = (val) => {
      document.removeEventListener('keydown', onKey, true);
      wrap.remove();
      resolve(val);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') { e.stopPropagation(); close(null); }
      if (e.key === 'Enter' && e.target.tagName !== 'TEXTAREA') {
        const primary = buttons.findIndex((b) => b.primary);
        if (primary >= 0) { e.preventDefault(); e.stopPropagation(); close(buttons[primary].value(wrap)); }
      }
    };
    document.addEventListener('keydown', onKey, true);
    wrap.addEventListener('click', (e) => {
      if (e.target === wrap || e.target.closest('[data-close]')) return close(null);
      const b = e.target.closest('[data-i]');
      if (b) close(buttons[+b.dataset.i].value(wrap));
    });
    onOpen?.(wrap, close);
  });
}

export function promptDialog(title, value = '', label = 'Name') {
  return modal({
    title,
    body: `<label class="field"><span>${esc(label)}</span><input class="input" id="dlg-input" value="${esc(value)}" maxlength="80"></label>`,
    buttons: [
      { label: 'Cancel', value: () => null },
      { label: 'Save', primary: true, value: (w) => $('#dlg-input', w).value.trim() || null },
    ],
    onOpen: (w) => { const i = $('#dlg-input', w); i.focus(); i.select(); },
  });
}

export function confirmDialog(title, message, okLabel = 'Delete') {
  return modal({
    title,
    body: `<p class="muted">${esc(message)}</p>`,
    buttons: [
      { label: 'Cancel', value: () => false },
      { label: okLabel, primary: true, danger: true, value: () => true },
    ],
  });
}

// Popup menu next to an element. items: [{label, icon, danger, onClick}]
export function popupMenu(anchor, items) {
  document.querySelector('.popup-menu')?.remove();
  const menu = document.createElement('div');
  menu.className = 'popup-menu';
  menu.innerHTML = items.map((it, i) =>
    `<button data-i="${i}" class="${it.danger ? 'danger' : ''}">${it.icon ? icon(it.icon) : ''}<span>${esc(it.label)}</span></button>`).join('');
  document.body.append(menu);
  const mw = menu.offsetWidth, mh = menu.offsetHeight;
  if (anchor.x != null) {
    // Opened at a point (right-click).
    menu.style.left = `${Math.min(anchor.x, window.innerWidth - mw - 8)}px`;
    menu.style.top = `${Math.min(anchor.y, window.innerHeight - mh - 8)}px`;
  } else {
    const r = anchor.getBoundingClientRect();
    menu.style.left = `${Math.max(8, Math.min(r.right - mw, window.innerWidth - mw - 8))}px`;
    menu.style.top = `${r.bottom + mh + 8 > window.innerHeight ? r.top - mh - 4 : r.bottom + 4}px`;
  }

  const dismiss = (e) => {
    if (e && menu.contains(e.target)) return;
    menu.remove();
    document.removeEventListener('pointerdown', dismiss, true);
  };
  setTimeout(() => document.addEventListener('pointerdown', dismiss, true));
  menu.addEventListener('click', (e) => {
    const b = e.target.closest('[data-i]');
    if (!b) return;
    dismiss();
    items[+b.dataset.i].onClick();
  });
}
