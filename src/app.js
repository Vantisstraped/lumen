// Lumen entry point.
import { hydrateIcons, LOGO } from './icons.js';
import { initHome, refreshHome } from './home.js';
import { initEditor } from './editor.js';
import { initAi } from './ai.js';
import { initAiButtons } from './aiPanel.js';
import { initUpdates } from './updates.js';
import { api } from './api.js';
import { $$ } from './ui.js';

$$('[data-logo]').forEach((el) => (el.outerHTML = LOGO));
hydrateIcons();
document.body.classList.toggle('native', api.isNative);

initEditor({ onBack: refreshHome });
initHome();
initAi();
initAiButtons();
initUpdates();

// Browser-preview only: expose state for debugging. Not present in the desktop app.
if (!api.isNative) import('./state.js').then((m) => { window.__lumen = m; });

// Stop the window from opening files dropped outside a drop zone.
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => e.preventDefault());
