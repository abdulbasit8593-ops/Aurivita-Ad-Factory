// Stage 13 (section 17): report.md - what was made, how the script was followed, fixes, flaws, cost, time.
import fs from 'fs';
import path from 'path';
import { fdir, readJSON, spendLogOf } from './util.js';
import { readSpend } from './provider.js';
import { qcOf } from './qc.js';

const fmtT = (s) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;
const usd = (x) => `$${(Number(x) || 0).toFixed(2)}`;

export async function writeReport(project, { script, plan, stills, voices, ad }) {
  const f = project.factory; const o = f.outputs || {};
  const spend = readSpend(spendLogOf(project));
  const sum = (pred) => spend.filter(pred).reduce((a, r) => a + (Number(r.cost_usd) || 0), 0);
  const stillsUsd = sum(r => /^still |^replace still/.test(r.label || ''));
  const remakeUsd = sum(r => /take2/.test(r.out || ''));
  const replaceUsd = sum(r => /^replace shot/.test(r.label || ''));
  const videoUsd = sum(r => /^clip /.test(r.label || '')) - remakeUsd;
  const total = sum(() => true);
  const L = [];
  L.push(`# ${script.title} – production report`, '');
  L.push('## What was made', '');
  if (o.full) L.push(`- \`${path.basename(o.full.path)}\` – ${fmtT(o.full.duration)}, no captions`);
  if (o.captioned) L.push(`- \`${path.basename(o.captioned.path)}\` – the cut with the text cards and no captions (captions are made with OnCue)`);
  if (o.oncue) L.push(`- Ready for OnCue in \`${o.oncue.dir}\`: ${o.oncue.files.map(f => `\`${f.name}\``).join(', ')}`);
  for (const h of o.hooks || []) L.push(`- \`${path.basename(h.full.path)}\` (${fmtT(h.full.duration)}), \`${path.basename(h.captioned.path)}\`, and the hook alone \`${path.basename(h.only.path)}\` (${fmtT(h.only.duration)})`);
  L.push('', '## How the script was followed', '');
  for (const c of plan.clips) {
    const q = qcOf(project, c.id); const fc = f.clips?.[c.id] || {};
    const ln = q?.auto?.lines || [];
    L.push(`- **${c.id}**${c.hook_id ? ` (${c.hook_id})` : ''} ${c.summary} – ${fc.file ? `${ln.filter(l => l.status === 'ok').length}/${ln.length} lines exact${ln.some(l => l.status === 'changed') ? `, ${ln.filter(l => l.status === 'changed').length} changed` : ''}${ln.some(l => l.status === 'missing') ? `, **${ln.filter(l => l.status === 'missing').length} missing**` : ''}, QC ${q?.score ?? '–'}/10` : `**not generated** (${fc.error || fc.status})`}`);
  }
  L.push('', '## What was fixed and how', '');
  for (const c of plan.clips) {
    const fc = f.clips?.[c.id]; if (!fc) continue; const fx = fc.fixes || {};
    if (fc.remade) L.push(`- ${c.id}: remade once (broke the story).`);
    if (fx.keep) L.push(`- ${c.id}: cut to ${fx.keep.map(([a, b]) => `${a}-${b}s`).join(', ')}.`);
    for (const [a, b] of fx.mute || []) L.push(`- ${c.id}: muted ${a.toFixed(1)}-${b.toFixed(1)}s, filled with the clip's own background sound.`);
    for (const b of fx.blur || []) L.push(`- ${c.id}: blurred text/screen ${b.t0.toFixed(1)}-${b.t1.toFixed(1)}s.`);
    for (const z of fx.freeze || []) L.push(`- ${c.id}: held a neighbouring frame over ${z.t0.toFixed(1)}-${z.t1.toFixed(1)}s.`);
    for (const r of fx.replace || []) L.push(`- ${c.id}: replaced ${r.t0.toFixed(1)}-${r.t1.toFixed(1)}s with a new still animated by HappyWan${r.video ? '' : ' (failed; original kept)'}.`);
  }
  L.push('', '## Flaws left in', '');
  for (const c of plan.clips) { const q = qcOf(project, c.id); for (const i of (q?.issues || []).filter(i => i.fix === 'leave' || (i.severity === 'story' && !f.clips?.[c.id]?.remade))) L.push(`- ${c.id} @ ${i.start.toFixed(1)}s: ${i.description}`); }
  const badStills = Object.entries(stills).filter(([, v]) => v.check && !v.check.pass);
  for (const [id, v] of badStills) L.push(`- still ${id}: ${v.check.issues.join('; ')}`);
  for (const k of ['black', 'silences']) if (o.full?.checks?.[k]?.length) L.push(`- final cut ${k}: ${o.full.checks[k].map(x => x.map(y => y?.toFixed?.(1)).join('-')).join(', ')}`);
  L.push('', '## Cost', '');
  L.push(`| | Quoted | Actual |`, `|---|---|---|`);
  L.push(`| First-pass video | ${usd(f.quote?.video)} | ${usd(videoUsd)} |`);
  L.push(`| Remakes + replacement shots | ${usd(f.quote?.buffer)} (buffer) | ${usd(remakeUsd + replaceUsd)} |`);
  L.push(`| Stills | ${usd(f.quote?.stills)} | ${usd(stillsUsd)} |`);
  L.push(`| **Total** | **${usd(f.quote?.total)}** | **${usd(total)}** |`);
  if (f.quote?.balance != null) L.push('', `Balance before the run: ${usd(f.quote.balance)}.`);
  L.push('', '## Time', '');
  const t0 = f.startedAt, ta = f.approvedAt, t1 = Date.now();
  L.push(`- Script to quote: ${Math.round(((f.stages?.[3]?.doneAt || ta) - t0) / 60000)} min`, `- Approval to finished files: ${ta ? Math.round((t1 - ta) / 60000) : '–'} min`);
  L.push(`- Voices sampled: ${Object.entries(voices).map(([k, v]) => `${script.cast.find(c => c.id === k)?.name || k} (from ${v.fromClip})`).join(', ') || 'none'}`);
  const file = path.join(fdir(project, 'out'), 'report.md');
  fs.writeFileSync(file, L.join('\n') + '\n');
  return file;
}
