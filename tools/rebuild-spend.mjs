// Every Revana job of a project since a date, matched to its clip by the exact prompt (the REST API does not return the
// prompt; the MCP's get_video does, as "request"), with Revana's own render time (created -> completed). --write
// rebuilds the project's spend.log from it (after a shutdown left it as zero bytes, 2026-12-11), keeping every valid
// line the app wrote and dropping duplicate entries of the same job. Free: only reads.
//   node tools/rebuild-spend.mjs <project id> <since ISO time, e.g. 2026-12-11T13:50:00Z> [--write]
import fs from 'fs';
import path from 'path';
import { load } from './_app.mjs';
const [id, since] = process.argv.slice(2);
if (!id || !since) { console.log('usage: node tools/rebuild-spend.mjs <project id> <since ISO time> [--write]'); process.exit(1); }
const { settings, dir, clipsDir } = await load(id);
const key = settings.videoApiKey; const H = { Authorization: `Bearer ${key}` };
const list = (await (await fetch('https://api.revana.si/v1/generations?limit=100', { headers: H })).json()).data || [];
const jobs = list.filter(j => Date.parse(j.created_at) >= Date.parse(since));
const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, 4000);
const prompts = {};
for (const f of fs.readdirSync(clipsDir).filter(f => /\.json$/.test(f) && !/request|preview|\.id$/.test(f))) { try { const r = JSON.parse(fs.readFileSync(path.join(clipsDir, f), 'utf8')); if (r.prompt) prompts[f.replace(/\.json$/, '')] = norm(r.prompt); } catch { /* skip */ } }
const rows = [];
for (const j of jobs) {
  const r = await fetch('https://revana.si/api/mcp', { method: 'POST', headers: { ...H, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_video', arguments: { id: j.id, wait_seconds: 0 } } }) });
  const t = await r.text(); const msg = JSON.parse(t.includes('data:') ? t.split('\n').filter(l => l.startsWith('data:')).map(l => l.slice(5)).pop() : t);
  let full = {}; try { full = JSON.parse(msg.result?.content?.[0]?.text || '{}'); } catch { /* none */ }
  const p = norm(full.request?.prompt);
  const name = Object.keys(prompts).find(k => prompts[k] === p) || Object.keys(prompts).find(k => p && prompts[k].slice(0, 1500) === p.slice(0, 1500)) || '?';
  const mins = j.completed_at ? (Date.parse(j.completed_at) - Date.parse(j.created_at)) / 60000 : null;
  rows.push({ name, id: j.id, status: j.status, d: Math.round(j.output?.duration_s || 0), mins, cost: Number(j.cost_usd) || 0, quoted: Number(j.quoted_usd) || null, created: j.created_at, completed: j.completed_at, model: full.request?.model || j.model });
}
rows.sort((a, b) => a.name.localeCompare(b.name) || a.created.localeCompare(b.created));
for (const r of rows) console.log(`${r.name.padEnd(12)} ${r.status.padEnd(10)} ${String(r.d).padStart(2)} s ${r.mins != null ? r.mins.toFixed(1).padStart(5) + ' min' : '  running'}  $${r.cost.toFixed(2)}  sent ${r.created.slice(11, 19)}`);
const ok = rows.filter(r => r.status === 'succeeded');
console.log(`${ok.length} finished jobs, $${ok.reduce((a, r) => a + r.cost, 0).toFixed(2)}; unmatched ${rows.filter(r => r.name === '?').length}`);
if (process.argv.includes('--write')) {
  const sp = path.join(dir, 'spend.log');
  const old = fs.existsSync(sp) ? fs.readFileSync(sp, 'utf8').split('\n').map(l => l.replace(/\0/g, '').trim()).filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean) : [];
  const byId = new Map(); for (const r of old) if (!byId.has(r.id)) byId.set(r.id, r);
  for (const r of ok) if (!byId.has(r.id)) byId.set(r.id, { t: Date.parse(r.completed), label: /^s\d+$/.test(r.name) ? `clip ${r.name}` : r.name, out: `${r.name}.mp4`, id: r.id, model: r.model, cost_usd: r.cost, quoted_usd: r.quoted, seconds: Math.round(r.mins * 60), duration_s: r.d, rebuilt: 'from Revana' });
  const all = [...byId.values()].sort((a, b) => a.t - b.t);
  fs.writeFileSync(sp, all.map(r => JSON.stringify(r)).join('\n') + '\n');
  console.log(`spend.log written: ${all.length} jobs, $${all.reduce((a, r) => a + (r.cost_usd || 0), 0).toFixed(2)}`);
}
