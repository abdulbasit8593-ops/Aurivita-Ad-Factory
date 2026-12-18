// Every take of every clip, for the Review tab's clip list and the Storyboard (2026-12-11, the user: "a list of each
// of the clip ... as they are getting done ... arranged according to the timeline ... add notes ... if there are
// multiple versions of the same clip then we can see them all").
// A take is any finished file of that clip: the one used in the cut (clips/<id>.mp4), earlier takes and remakes
// (<id>.take<N>.mp4), takes kept beside a fix (<id>.before-cry / <id>.nocry), a line made on its own
// (<id>cry<N>.mp4) and replacement shots spliced into it (qc/<id>-replace<N>.mp4).
import fs from 'fs';
import path from 'path';
import { fileUrl } from '../lib/store.js';
import { fdir, readJSON } from './util.js';

const url = (p) => (p && fs.existsSync(p) ? `${fileUrl(p)}?v=${Math.round(fs.statSync(p).mtimeMs)}` : null);
const LABELS = [
  [/^\.take(\d+)$/, (m) => `Take ${m[1]}`],
  [/^\.before-cry$/, () => 'Earlier take'],
  [/^\.nocry$/, () => 'As made, before the line was laid in'],
  [/^cry(\d*)$/, (m) => `The line made on its own${m[1] ? ` (try ${m[1]})` : ''}`],
  [/^\.r(\d+)$/, (m) => `Review fix, try ${m[1]}`],
];
const SKIP = /^\.(patched|preview|part)$/;

/** Why a take that is not in the cut was left out, when the ad's records say (2026-12-15, the user: the Storyboard shows
 *  "all the videos that got created even the one that was rejected or revised"). */
function whyNotUsed(fc, key) {
  const m = /^take(\d+)$/.exec(key || '');
  const note = String(fc.note || '').trim();
  if (/^remake:/i.test(note)) return `Remade: ${note.replace(/^remake:\s*/i, '')}`;
  if (m && fc.keptTake) return Number(m[1]) === Number(fc.keptTake) ? '' : `Not used: take ${fc.keptTake} is in the cut`;
  if (m && fc.remade) return 'Not used: the clip was made again';
  return '';
}

/** fixes.json of the ad: the replacement shots' times, for their labels. */
const fixesOf = (project) => readJSON(path.join(fdir(project), 'fixes.json'), {});
const t1 = (x) => (Math.round(Number(x) * 10) / 10).toString();

/** The ids of every clip that has a video file, the ones no longer in the plan included. */
export function clipFileIds(project) {
  let files = []; try { files = fs.readdirSync(fdir(project, 'clips')); } catch { /* none */ }
  return [...new Set(files.map(f => /^(.+?)(\.[^.]+|cry\d*)?\.mp4$/.exec(f)?.[1]).filter(Boolean))];
}

export function clipTakes(project, id) {
  const dir = fdir(project, 'clips'); const qdir = fdir(project, 'qc');
  const fc = project.factory?.clips?.[id] || {};
  const fixes = fixesOf(project)[id] || {};
  const used = path.join(dir, `${id}.mp4`);
  const out = [];
  const usedSize = fs.existsSync(used) ? fs.statSync(used).size : -1;
  if (fs.existsSync(used) && (fc.status === 'done' || !fc.status || fc.file)) {
    const st = fs.statSync(used);
    out.push({ key: 'used', label: `Used in the cut${fc.keptTake ? ` (take ${fc.keptTake})` : ''}`, url: url(used), used: true, madeAt: Math.round(st.mtimeMs) });
  }
  let files = []; try { files = fs.readdirSync(dir); } catch { /* none yet */ }
  const re = new RegExp(`^${id}(\\..+|cry\\d*)\\.mp4$`);
  const others = [];
  for (const f of files) {
    const m = f.match(re); if (!m) continue;
    const suffix = m[1];
    if (SKIP.test(suffix)) continue;
    const full = path.join(dir, f); const st = fs.statSync(full);
    if (st.size === usedSize) continue; // a copy of the used take
    const lab = LABELS.map(([r, fn]) => { const x = suffix.match(r); return x ? fn(x) : null; }).find(Boolean) || suffix.replace(/^\./, '');
    const key = suffix.replace(/^\./, '');
    others.push({ key, label: lab, note: whyNotUsed(fc, key), url: url(full), used: false, madeAt: Math.round(st.mtimeMs) });
  }
  let qfiles = []; try { qfiles = fs.readdirSync(qdir); } catch { /* none */ }
  for (const f of qfiles) {
    const m = f.match(new RegExp(`^${id}-replace(\\d+)\\.mp4$`)); if (!m) continue;
    const full = path.join(qdir, f);
    const r = (fixes.replace || [])[Number(m[1]) - 1];
    const over = r && r.t0 != null && r.t1 != null ? `, laid over ${t1(r.t0)}–${t1(r.t1)} s` : '';
    others.push({ key: `replace${m[1]}`, label: `Replacement shot ${m[1]}${over}`, note: r?.voiceover ? 'Silent picture under the voice, spliced into the cut' : 'Spliced into the cut', url: url(full), used: false, madeAt: Math.round(fs.statSync(full).mtimeMs) });
  }
  others.sort((a, b) => a.madeAt - b.madeAt);
  return [...out, ...others];
}

/** The clips of the ad in timeline order, each with its status, QC, takes, notes and place in the full cut. */
export function clipsView(project) {
  const f = project.factory || {};
  const plan = readJSON(path.join(fdir(project, 'plan'), 'clips.json'));
  if (!plan?.clips) return { clips: [] };
  const titles = readJSON(path.join(fdir(project, 'plan'), 'titles.json'), {});
  const rv = f.reviews || {};
  const fullKey = Object.keys(rv).find(k => rv[k]?.kind === 'full' && !rv[k].archived);
  const fullVer = fullKey ? rv[fullKey].versions?.at(-1) : null;
  const notes = [];
  for (const [cut, r] of Object.entries(rv)) for (const n of r.notes || []) if (n.clip) notes.push({ ...n, cut });
  for (const n of f.pendingClipNotes || []) notes.push({ ...n, cut: null, pending: true });
  const clips = plan.clips.map((c, i) => {
    const fc = f.clips?.[c.id] || {};
    const seg = fullVer?.timeline?.find(s => s.clip === c.id) || null;
    return {
      id: c.id, n: i + 1, title: titles[c.id] || c.scene, scene: c.scene, summary: c.summary, hook: c.hook_id || '', kind: c.kind, product: !!c.product, planned: c.duration,
      status: fc.status || (f.approved ? 'waiting' : 'planned'), error: fc.error || null, provider: fc.provider || null,
      qc: fc.qc ? { score: fc.qc.score, summary: fc.qc.summary } : null,
      takes: clipTakes(project, c.id),
      at: seg ? { cut: fullKey, v: fullVer.v, start: seg.start, duration: seg.duration } : null,
      notes: notes.filter(n => n.clip === c.id).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0)),
    };
  });
  return { clips, fullCut: fullKey || null };
}
