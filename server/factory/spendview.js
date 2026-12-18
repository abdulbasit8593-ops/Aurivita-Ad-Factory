// The ad's Spend tab (2026-12-15, the user: "Add a total spend tab that takes care of all the spend that we have done
// from start to finish for a single video"). Every paid job in the ad's spend.log, oldest first, each with what it was
// for (the clip or still), its kind, its model, its length and its cost. The log is append-only and survives re-plans,
// so it is the whole history of the ad. The page groups it by kind, by day (in the viewer's time zone) and by clip.
// Google Flow stills (free) and Claude's planning and checking (billed by Anthropic) are not in the log.
import fs from 'fs';
import path from 'path';
import { fdir, readJSON, spendLogOf } from './util.js';
import { readSpend } from './provider.js';
import { MODELS } from '../brand.js';

// label -> kind; the order matters ("clip test s01" is a test, not a clip)
const KINDS = [
  [/^review fix\s+/i, 'fix'],
  [/^(recast still|still)\s+/i, 'still'],
  [/^replace still\s+/i, 'replaceStill'],
  [/^replace shot\s+/i, 'replaceShot'],
  [/^clip (test|norefs)\s+/i, 'test'],
  [/^clip\s+/i, 'clip'],
];
const subjectOf = (label) => String(label || '')
  .replace(/^(review fix|recast still|replace still|replace shot|clip test|clip norefs|clip|still)\s+/i, '')
  .replace(/#\d+$/, '').replace(/\s+r\d+$/i, '').trim();
const partOf = (label) => { const m = /#(\d+)$/.exec(String(label || '')) || /\sr(\d+)$/i.exec(String(label || '')); return m ? Number(m[1]) : null; };

function modelName(id) {
  if (!id) return '';
  if (id === MODELS.video || (MODELS.videoAliases || []).includes(id)) return MODELS.videoLabel || id;
  return { 'nano-banana-pro': 'Nano Banana Pro', 'nano-banana-2': 'Nano Banana 2' }[id] || id;
}

export function adSpend(project) {
  const log = readSpend(spendLogOf(project)).filter(r => r && r.t && Number(r.cost_usd) > 0).sort((a, b) => a.t - b.t);
  const plan = readJSON(path.join(fdir(project, 'plan'), 'clips.json'), {});
  const titles = readJSON(path.join(fdir(project, 'plan'), 'titles.json'), {});
  const planIds = (plan.clips || []).map(c => c.id);
  const stillIds = new Set((plan.stills || []).map(s => s.id));
  const seenClip = new Set();
  const rows = log.map((r) => {
    const label = String(r.label || '');
    const kind0 = (KINDS.find(([re]) => re.test(label)) || [null, 'other'])[1];
    const subject = subjectOf(label);
    let kind = kind0;
    // the first paid take of a clip is its first take; every later one is a remake or a retake
    if (kind0 === 'clip') { if (seenClip.has(subject)) kind = 'remake'; seenClip.add(subject); }
    const clip = ['clip', 'remake', 'test', 'fix', 'replaceStill', 'replaceShot'].includes(kind) ? subject : null;
    return {
      t: r.t, kind, clip, still: kind === 'still' ? subject : null, part: partOf(label), label,
      model: modelName(r.model), usd: Math.round(Number(r.cost_usd) * 1000) / 1000,
      seconds: Number(r.duration_s) > 0 ? Math.round(Number(r.duration_s) * 10) / 10 : null,
      waitSeconds: Number(r.seconds) > 0 ? Math.round(Number(r.seconds)) : null,
      quoted: Number(r.quoted_usd) > 0 ? Number(r.quoted_usd) : null,
    };
  });
  const f = project.factory || {};
  const quote = f.quote || readJSON(path.join(fdir(project, 'plan'), 'quote.json'));
  // clips with charges that are no longer in the plan (replaced in a revision, or split in two)
  const fc = f.clips || {};
  const clipIds = [...new Set(rows.map(r => r.clip).filter(Boolean))];
  const removed = clipIds.filter(id => !planIds.includes(id)).map(id => ({ id, note: String(fc[id]?.note || '').replace(/;\s*its files are kept\.?$/i, '') }));
  return {
    rows,
    total: Math.round(rows.reduce((a, r) => a + r.usd, 0) * 100) / 100,
    quote: quote ? { total: quote.total, video: quote.video, refVideo: quote.refVideo || 0, buffer: quote.buffer || 0, seconds: quote.seconds, refSeconds: quote.refSeconds || 0, pricePerSecond: quote.pricePerSecond, listPrice: !!quote.listPrice } : null,
    approvedAt: f.approvedAt || null,
    plan: planIds.map((id, i) => ({ id, n: i + 1, title: titles[id] || plan.clips[i]?.scene || '' })),
    removed,
    stills: [...stillIds].length,
    logFile: fs.existsSync(spendLogOf(project)) ? path.relative(fdir(project), spendLogOf(project)) : null,
  };
}
