#!/usr/bin/env node
// stdio bridge for Lumen's MCP server, for AI apps that only launch
// command-line MCP servers. It relays each JSON-RPC line to the running
// Lumen app at http://127.0.0.1:7457/mcp and prints the reply.
//   Usage:  node mcp-stdio.js        (Lumen must be open, with AI control on)
const http = require('http');
const readline = require('readline');

const PORT = Number(process.env.LUMEN_MCP_PORT) || 7457;

function post(body) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1', port: PORT, path: '/mcp', method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'Content-Length': Buffer.byteLength(body) },
    }, (res) => {
      let data = '';
      res.setEncoding('utf8');
      res.on('data', (c) => (data += c));
      res.on('end', () => resolve({ status: res.statusCode, data }));
    });
    req.on('error', reject);
    req.setTimeout(15 * 60 * 1000, () => req.destroy(new Error('timeout')));
    req.end(body);
  });
}

const write = (obj) => process.stdout.write(`${JSON.stringify(obj)}\n`);

const rl = readline.createInterface({ input: process.stdin });
let inFlight = 0;
let closed = false;
const maybeExit = () => { if (closed && inFlight === 0) process.exit(0); };
rl.on('line', (line) => {
  inFlight++;
  relay(line).finally(() => { inFlight--; maybeExit(); });
});
rl.on('close', () => { closed = true; maybeExit(); });

async function relay(line) {
  line = line.replace(/^﻿/, '').trim();
  if (!line) return;
  let msg;
  try { msg = JSON.parse(line); } catch { return write({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); }
  try {
    const { status, data } = await post(line);
    if (status === 202 || !data) return;
    process.stdout.write(`${data.trim()}\n`);
  } catch {
    const ids = (Array.isArray(msg) ? msg : [msg]).filter((m) => m && m.id !== undefined);
    for (const m of ids) {
      write({ jsonrpc: '2.0', id: m.id, error: { code: -32000, message: 'Lumen is not running, or AI control is off. Open Lumen and turn on AI control, then try again.' } });
    }
  }
}
