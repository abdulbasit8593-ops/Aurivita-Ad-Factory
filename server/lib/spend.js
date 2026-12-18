// Spend breakdown (added 2026-12-05): every paid generation of every ad, from each ad's factory/spend.log
// (one JSON line per job: t, label, model, cost_usd). Sent compact; the page groups it by day, week and month in
// the viewer's own time zone. Claude planning/checking calls are not in these logs, so they are not included.
import fs from 'fs';
import path from 'path';
import { DATA, listProjects } from './store.js';

const CATS = [
  ['Review fixes', (l, o) => /^review fix/.test(l)],
  ['Reference stills', (l) => /^(still |recast still|replace still)/.test(l)],
  ['Test clips', (l) => /^clip (test|norefs)/.test(l)],
  ['Replacement shots', (l) => /^replace shot/.test(l)],
  ['Remakes', (l, o) => /^clip /.test(l) && /take\d|\.r\d/.test(o)],
  ['Clips', (l) => /^clip /.test(l)],
];

export function spendData() {
  const names = {}; for (const p of listProjects()) names[p.id] = p.factory?.title || p.title || p.name || p.id;
  const dir = path.join(DATA, 'renders'); const projects = []; const rows = [];
  const cats = [...CATS.map(c => c[0]), 'Other']; const models = [];
  for (const id of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
    const f = path.join(dir, id, 'factory', 'spend.log'); if (!fs.existsSync(f)) continue;
    const pi = projects.push({ id, name: names[id] || id, deleted: !names[id] }) - 1;
    for (const line of fs.readFileSync(f, 'utf8').split('\n')) {
      if (!line.trim()) continue; let r; try { r = JSON.parse(line); } catch { continue; }
      const usd = Number(r.cost_usd) || 0; if (!usd || !r.t) continue;
      const l = String(r.label || ''), o = String(r.out || '');
      let ci = CATS.findIndex(([, fn]) => fn(l, o)); if (ci < 0) ci = cats.length - 1;
      let mi = models.indexOf(r.model || 'unknown'); if (mi < 0) mi = models.push(r.model || 'unknown') - 1;
      rows.push([r.t, Math.round(usd * 1000) / 1000, pi, ci, mi]);
    }
  }
  rows.sort((a, b) => a[0] - b[0]);
  return { projects, cats, models, rows, at: Date.now() };
}
