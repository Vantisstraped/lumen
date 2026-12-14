// "Connect AI" panel: turns the built-in MCP server on/off and shows how to
// connect AI apps to it.
import { modal, esc, toast, $, $$ } from './ui.js';
import { icon } from './icons.js';
import { on } from './state.js';

const native = window.lumen;

export function initAiButtons() {
  $$('[data-ai-btn]').forEach((b) => b.addEventListener('click', showAiPanel));
  refreshAiButtons();
  // Flash the indicator when an AI makes a change.
  on('ai', () => {
    $$('[data-ai-btn]').forEach((b) => {
      b.classList.remove('pulse');
      void b.offsetWidth;
      b.classList.add('pulse');
    });
  });
}

async function refreshAiButtons() {
  const st = native?.aiStatus ? await native.aiStatus() : null;
  $$('[data-ai-btn]').forEach((b) => {
    b.classList.toggle('on', !!st?.running);
    b.title = st?.running ? 'AI control is on: AI apps can edit in Lumen' : 'AI control is off';
  });
}

function codeBlock(label, code) {
  return `<div class="ai-snippet">
    <div class="ai-snippet-head"><span>${label}</span><button class="link-btn sm" data-copy="${esc(code)}">${icon('copy')}Copy</button></div>
    <pre>${esc(code)}</pre>
  </div>`;
}

export async function showAiPanel() {
  if (!native?.aiStatus) {
    toast('AI control is available in the Lumen desktop app');
    return;
  }
  const st = await native.aiStatus();
  const bridge = st.bridge.replace(/\\/g, '\\\\');
  const desktopJson = `{
  "mcpServers": {
    "lumen": {
      "command": "node",
      "args": ["${bridge}"]
    }
  }
}`;
  const urlJson = `{
  "mcpServers": {
    "lumen": { "url": "${st.url}" }
  }
}`;

  const body = `
    <label class="ai-toggle">
      <span>
        <b>Let AI apps control Lumen</b>
        <small>Any AI app that supports MCP (Model Context Protocol) can then open projects, import files, edit the timeline, add text, effects and transitions, see the preview, and export. It only works on this computer and only while Lumen is open.</small>
      </span>
      <input type="checkbox" class="switch" id="ai-enabled" ${st.enabled ? 'checked' : ''}>
    </label>
    <p class="ai-status ${st.running ? 'ok' : ''}" id="ai-status">${st.running ? `● Running at ${esc(st.url)}` : st.enabled ? '● Could not start (is port 7457 in use?)' : '○ Off'}</p>

    <div class="ai-tabs">
      ${['Claude Code', 'Claude Desktop', 'Cursor / VS Code / Windsurf', 'Other apps'].map((t, i) => `<button class="insp-tab ${i === 0 ? 'active' : ''}" data-ai-tab="${i}">${t}</button>`).join('')}
    </div>
    <div class="ai-page" data-ai-page="0">
      <p class="muted small">Run this once in a terminal:</p>
      ${codeBlock('Terminal', `claude mcp add --transport http lumen ${st.url}`)}
    </div>
    <div class="ai-page" data-ai-page="1" hidden>
      <p class="muted small">In Claude Desktop open <b>Settings → Developer → Edit Config</b>, add this, then restart Claude. Needs Node.js installed.</p>
      ${codeBlock('claude_desktop_config.json', desktopJson)}
    </div>
    <div class="ai-page" data-ai-page="2" hidden>
      <p class="muted small">Add Lumen as an MCP server by URL (Cursor: <b>Settings → MCP</b>; VS Code: <b>mcp.json</b>; Windsurf: <b>mcp_config.json</b>):</p>
      ${codeBlock('MCP config', urlJson)}
    </div>
    <div class="ai-page" data-ai-page="3" hidden>
      <p class="muted small">Apps that connect by URL (Streamable HTTP transport):</p>
      ${codeBlock('Server URL', st.url)}
      <p class="muted small">Apps that launch a command (stdio transport):</p>
      ${codeBlock('Command', `node "${st.bridge}"`)}
    </div>
    <p class="muted small">Then ask your AI something like <i>“In Lumen, make a 15-second vertical video from the clips in my Downloads folder with captions and a whoosh between each clip.”</i></p>`;

  modal({
    title: 'Connect AI to Lumen',
    wide: true,
    body,
    buttons: [{ label: 'Done', primary: true, value: () => null }],
    onOpen: (w) => {
      $('#ai-enabled', w).addEventListener('change', async (e) => {
        const s = await native.aiSetEnabled(e.target.checked);
        const el = $('#ai-status', w);
        el.className = `ai-status ${s.running ? 'ok' : ''}`;
        el.textContent = s.running ? `● Running at ${s.url}` : s.enabled ? '● Could not start (is port 7457 in use?)' : '○ Off';
        refreshAiButtons();
      });
      w.addEventListener('click', (e) => {
        const tab = e.target.closest('[data-ai-tab]');
        if (tab) {
          $$('[data-ai-tab]', w).forEach((t) => t.classList.toggle('active', t === tab));
          $$('[data-ai-page]', w).forEach((p) => (p.hidden = p.dataset.aiPage !== tab.dataset.aiTab));
        }
        const copy = e.target.closest('[data-copy]');
        if (copy) navigator.clipboard.writeText(copy.dataset.copy).then(() => toast('Copied'));
      });
    },
  });
}
