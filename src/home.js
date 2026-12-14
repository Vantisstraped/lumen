// Home screen: projects, quick start, templates, tutorials.
import { api } from './api.js';
import { newProject, makeClip, RATIOS, uid } from './state.js';
import { openEditor } from './editor.js';
import { openRecorder } from './record.js';
import { $, $$, esc, fmtTime, timeAgo, toast, modal, promptDialog, confirmDialog, popupMenu } from './ui.js';
import { icon } from './icons.js';

let page = 'home';
let projects = [];
let query = '';

const TEMPLATES = [
  {
    name: 'Video Intro', icon: 'film', color: '#7A2230', ratio: '16:9', bg: '#14080B',
    desc: 'Channel name + subscribe line',
    clips: () => [
      makeClip('text', 't1', { text: 'YOUR CHANNEL', font: 'display', size: 160, start: 0, dur: 3.5, fadeIn: 0.5, fadeOut: 0.5 }),
      makeClip('text', 't1', { text: 'New videos every week', size: 56, bold: false, outline: false, y: 0.14, start: 3.5, dur: 2.5, fadeIn: 0.4, fadeOut: 0.4 }),
    ],
  },
  {
    name: 'Short-form Trend', icon: 'phone', color: '#1F4F5C', ratio: '9:16', bg: '#000000',
    desc: 'Vertical with a hook caption',
    clips: () => [
      makeClip('text', 't1', { text: 'Wait for it…', size: 90, y: -0.3, start: 0, dur: 3 }),
      makeClip('text', 't1', { text: 'Follow for more!', size: 70, y: 0.3, start: 3, dur: 3, box: true, outline: false, boxColor: '#FFB020', color: '#111111' }),
    ],
  },
  {
    name: 'Vlog', icon: 'mountain', color: '#3D4A33', ratio: '16:9', bg: '#000000',
    desc: 'Day title as a lower third',
    clips: () => [
      makeClip('text', 't1', { text: 'Day 1\nSomewhere new', size: 52, box: true, outline: false, x: -0.3, y: 0.33, start: 0.5, dur: 4, fadeIn: 0.4, fadeOut: 0.4 }),
    ],
  },
  {
    name: 'Slideshow', icon: 'images', color: '#4A3F33', ratio: '16:9', bg: '#0E0C0A',
    desc: 'Photos with a soft title',
    clips: () => [
      makeClip('text', 't1', { text: 'Memories', font: 'serif', size: 150, bold: false, outline: false, start: 0, dur: 3, fadeIn: 0.8, fadeOut: 0.8 }),
    ],
  },
  {
    name: 'Gaming Highlight', icon: 'gamepad', color: '#40307A', ratio: '16:9', bg: '#000000',
    desc: 'Big punchy callout text',
    clips: () => [
      makeClip('text', 't1', { text: 'EPIC WIN', font: 'display', size: 190, color: '#FFB020', start: 0, dur: 2, fadeOut: 0.3 }),
    ],
  },
];

export function initHome() {
  $$('#home-view .nav-item').forEach((n) => n.addEventListener('click', () => go(n.dataset.page)));
  $('#btn-help').addEventListener('click', () => go('tutorials'));
  $('#home-search').addEventListener('input', (e) => {
    query = e.target.value.trim().toLowerCase();
    if (page !== 'home' && page !== 'projects') page = 'projects';
    render();
  });
  $('#home-content').addEventListener('click', onClick);
  refreshHome();
}

export async function refreshHome() {
  try { projects = await api.listProjects(); } catch (err) { console.error(err); projects = []; }
  render();
}

function go(p) {
  page = p;
  $$('#home-view .nav-item').forEach((n) => n.classList.toggle('active', n.dataset.page === p));
  render();
}

// ---------- rendering ----------
function render() {
  $$('#home-view .nav-item').forEach((n) => n.classList.toggle('active', n.dataset.page === page));
  const el = $('#home-content');
  el.innerHTML = page === 'projects' ? projectsPage()
    : page === 'templates' ? templatesPage()
    : page === 'tutorials' ? tutorialsPage()
    : homePage();
  el.scrollTop = 0;
}

const filtered = () => projects.filter((p) => !query || (p.name || '').toLowerCase().includes(query));

function homePage() {
  const recent = filtered().slice(0, 8);
  return `
    <section class="welcome">
      <div>
        <h1>Welcome to Lumen</h1>
        <p class="muted">What do you want to make today?</p>
      </div>
      <div class="quick-start">
        <button class="new-project" data-action="new">${icon('plus')}New Project</button>
        <button class="quick-btn" data-action="import">${icon('upload')}Import Video</button>
        <button class="quick-btn" data-action="short">${icon('phone')}Make a Short <span class="muted">9:16</span></button>
        <button class="quick-btn" data-action="record-screen">${icon('monitor')}Record Screen</button>
        <button class="quick-btn" data-action="record-camera">${icon('webcam')}Record Camera</button>
      </div>
    </section>

    <section class="section">
      <div class="section-header">
        <h2>${query ? 'Search results' : 'Recent Projects'}</h2>
        ${projects.length > 8 && !query ? `<button class="link-btn" data-go="projects">See all ${icon('arrowRight')}</button>` : ''}
      </div>
      ${projectGrid(recent)}
    </section>

    <section class="section">
      <div class="section-header">
        <h2>Start from a Template</h2>
        <button class="link-btn" data-go="templates">Browse all ${icon('arrowRight')}</button>
      </div>
      ${templateGrid()}
    </section>`;
}

function projectsPage() {
  return `
    <div class="page-head">
      <h1>Projects</h1>
      <button class="new-project" data-action="new">${icon('plus')}New Project</button>
    </div>
    ${projectGrid(filtered())}`;
}

function templatesPage() {
  return `
    <div class="page-head"><h1>Templates</h1></div>
    <p class="muted page-sub">Templates set up the shape and text for you. Then add your own clips. Every template is free.</p>
    ${templateGrid(true)}`;
}

function tutorialsPage() {
  const steps = [
    ['plus', 'Start a project', 'Click <b>New Project</b> and choose a shape: Landscape for YouTube, Vertical for Shorts/Reels/TikTok.'],
    ['upload', 'Bring in your media', 'Click <b>Import</b> or drag videos, photos and music straight into the editor.'],
    ['film', 'Build your story', 'Videos and photos land on the <b>Main</b> track back to back. Drag to reorder and pull the edges to trim.'],
    ['scissors', 'Cut it down', 'Move the playhead and press <b>S</b> to split. Select a piece you don’t want and press <b>Delete</b>.'],
    ['text', 'Add text & music', 'Use the <b>Text</b> tab for titles and captions. Audio files go on the Audio track.'],
    ['sparkles', 'Make it look good', 'Select a clip and use the right panel for filters, brightness, fades, size and volume.'],
    ['download', 'Export', 'Click <b>Export</b>, pick a quality, and Lumen saves an MP4 you can upload anywhere.'],
  ];
  const keys = [
    ['Space', 'Play / pause'], ['S', 'Split at playhead'], ['Delete', 'Delete selected clip'],
    ['Ctrl + Z', 'Undo'], ['Ctrl + Y', 'Redo'], ['Ctrl + D', 'Duplicate clip'],
    ['← / →', 'Move one frame'], ['Shift + ← / →', 'Move one second'], ['Ctrl + scroll', 'Zoom timeline'],
    ['Ctrl + E', 'Export'],
  ];
  return `
    <div class="page-head"><h1>Tutorials</h1></div>
    <p class="muted page-sub">Everything you need to make your first video in a few minutes.</p>
    <div class="steps">${steps.map(([ic, t, d], i) => `
      <div class="step"><div class="step-num">${i + 1}</div>${icon(ic)}<div><h3>${t}</h3><p class="muted">${d}</p></div></div>`).join('')}
    </div>
    <h2 class="sub-h">${icon('keyboard')} Keyboard shortcuts</h2>
    <div class="keys">${keys.map(([k, d]) => `<div class="key-row"><kbd>${k}</kbd><span>${d}</span></div>`).join('')}</div>`;
}

function projectGrid(list) {
  if (!list.length) {
    return `<div class="empty">
      ${icon('film')}
      <p>${query ? `No projects match “${esc(query)}”.` : 'No projects yet.'}</p>
      ${query ? '' : `<p class="muted small">Click <strong>New Project</strong> to start your first edit.</p>`}
    </div>`;
  }
  return `<div class="projects grid">${list.map((p) => `
    <div class="project-card" data-open="${esc(p.id)}" tabindex="0">
      <div class="thumb" ${p.thumb ? `style="background-image:url('${p.thumb}')"` : ''}>
        ${p.thumb ? '' : icon('film')}
        <span class="ratio">${esc(p.ratio || '16:9')}</span>
      </div>
      <div class="project-info">
        <div class="project-meta">
          <div class="project-name">${esc(p.name || 'Untitled project')}</div>
          <div class="project-sub">Edited ${timeAgo(p.updatedAt)}</div>
        </div>
        <span class="duration">${fmtTime(p.duration)}</span>
        <button class="more" data-menu="${esc(p.id)}" title="More options">${icon('more')}</button>
      </div>
    </div>`).join('')}</div>`;
}

function templateGrid() {
  return `<div class="templates">${TEMPLATES.map((t, i) => `
    <button class="template-card" style="background:${t.color}" data-template="${i}">
      <span class="free-badge">Free</span>
      ${icon(t.icon, 't-icon')}
      <span>
        <span class="template-name">${esc(t.name)}</span>
        <span class="template-desc">${esc(t.ratio)} · ${esc(t.desc)}</span>
      </span>
    </button>`).join('')}</div>`;
}

// ---------- actions ----------
async function onClick(e) {
  const t = e.target;

  const menu = t.closest('[data-menu]');
  if (menu) { e.stopPropagation(); return projectMenu(menu, menu.dataset.menu); }

  const open = t.closest('[data-open]');
  if (open) return openProject(open.dataset.open);

  const goBtn = t.closest('[data-go]');
  if (goBtn) return go(goBtn.dataset.go);

  const tpl = t.closest('[data-template]');
  if (tpl) {
    const T = TEMPLATES[+tpl.dataset.template];
    const p = newProject(T.name, T.ratio, T.clips());
    p.bg = T.bg;
    await api.saveProject(p);
    await openEditor(p);
    toast('Template ready. Import your clips to make it yours.');
    return;
  }

  const action = t.closest('[data-action]')?.dataset.action;
  if (action === 'new') return newProjectDialog();
  if (action === 'import') return createAndOpen('My video', '16:9', { importNow: true });
  if (action === 'short') return createAndOpen('My short', '9:16');
  if (action === 'record-screen') { await createAndOpen('Screen recording', '16:9'); return openRecorder('screen'); }
  if (action === 'record-camera') { await createAndOpen('Camera video', '16:9'); return openRecorder('camera'); }
}

async function createAndOpen(name, ratio, opts) {
  const p = newProject(name, ratio);
  await api.saveProject(p);
  await openEditor(p, opts);
}

async function openProject(id) {
  try {
    await openEditor(await api.loadProject(id));
  } catch (err) {
    console.error(err);
    toast('That project couldn’t be opened');
  }
}

function newProjectDialog() {
  return modal({
    title: 'New project',
    wide: true,
    body: `
      <label class="field"><span>Name</span><input class="input" id="np-name" value="My video" maxlength="80"></label>
      <p class="field-label">Choose a shape</p>
      <div class="ratio-pick">${Object.entries(RATIOS).map(([k, r]) => `
        <button class="ratio-card" data-ratio="${k}">
          <span class="ratio-shape" style="aspect-ratio:${r.w}/${r.h}"></span>
          <b>${r.label}</b>
          <span class="muted small">${k} · ${r.hint}</span>
        </button>`).join('')}
      </div>`,
    onOpen: (w, close) => {
      const name = $('#np-name', w);
      name.focus();
      name.select();
      w.addEventListener('click', async (e) => {
        const b = e.target.closest('[data-ratio]');
        if (!b) return;
        close(null);
        await createAndOpen(name.value.trim() || 'My video', b.dataset.ratio);
      });
    },
  });
}

function projectMenu(anchor, id) {
  const p = projects.find((x) => x.id === id);
  if (!p) return;
  popupMenu(anchor, [
    { label: 'Open', icon: 'film', onClick: () => openProject(id) },
    {
      label: 'Rename', icon: 'pencil', onClick: async () => {
        const name = await promptDialog('Rename project', p.name);
        if (!name) return;
        const full = await api.loadProject(id);
        full.name = name;
        full.updatedAt = Date.now();
        await api.saveProject(full);
        refreshHome();
      },
    },
    {
      label: 'Duplicate', icon: 'copy', onClick: async () => {
        const full = await api.loadProject(id);
        full.id = uid();
        full.name = `${full.name} (copy)`;
        full.createdAt = full.updatedAt = Date.now();
        await api.saveProject(full);
        refreshHome();
      },
    },
    {
      label: 'Delete', icon: 'trash', danger: true, onClick: async () => {
        const ok = await confirmDialog('Delete project?', `“${p.name}” will be permanently deleted. Your original video files are not touched.`);
        if (!ok) return;
        await api.deleteProject(id);
        refreshHome();
        toast('Project deleted');
      },
    },
  ]);
}
