// Split a clip that the provider cannot deliver in one piece (Ad 15, 2026-12-12: 28-45 s clips with layouts timed out
// on Revana while shorter ones came back) into two clips at a shot boundary. Same shots, lines, images, voices and
// guidelines; each half gets the matching part of the layout video; the ads play the halves in place of the original.
// Keeps plan/clips.before-split.json the first time.   node tools/split-clip.mjs <project id> <clip id> <cut seconds>
import fs from 'fs';
import path from 'path';
import { load, imp } from './_app.mjs';
const [id, cid, cutS] = process.argv.slice(2);
const cut = Number(cutS);
const { project, plan } = await load(id);
const { fdir, writeJSON } = await imp('factory/util.js');
const planFile = path.join(fdir(project, 'plan'), 'clips.json');
const backup = path.join(fdir(project, 'plan'), 'clips.before-split.json');
if (!fs.existsSync(backup)) fs.copyFileSync(planFile, backup);
const i = plan.clips.findIndex((c) => c.id === cid);
if (i < 0) throw new Error(`no clip ${cid}`);
const c = plan.clips[i];
if (!c.shots.some((s) => Math.abs(s.start - cut) < 0.01)) throw new Error(`${cid}: no shot starts at ${cut} s (starts: ${c.shots.map((s) => s.start).join(', ')})`);
let parts = Array.isArray(c.layout) ? c.layout : null;
// a layout in one piece: cut it at the same second (from its PNG frames when they are there, so the cut is frame-exact)
if (!parts && c.layout) {
  const { spawnSync } = await import('child_process');
  const ldir = path.join(fdir(project, 'layout'));
  const frames = path.join(ldir, `${cid}_frames`);
  const mk = (n, a, b) => {
    const out = path.join(ldir, `${cid}_layout_${n}.mp4`);
    const args = fs.existsSync(path.join(frames, 'f_0000.png'))
      ? ['-v', 'error', '-y', '-framerate', '24', '-start_number', String(Math.round(a * 24)), '-i', path.join(frames, 'f_%04d.png'), '-frames:v', String(Math.round((b - a) * 24))]
      : ['-v', 'error', '-y', '-i', path.join(fdir(project), c.layout), '-ss', String(a), '-to', String(b)];
    const r = spawnSync('ffmpeg', [...args, '-c:v', 'libx264', '-preset', 'slow', '-crf', '16', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-an', out], { stdio: 'inherit' });
    if (r.status !== 0) throw new Error(`could not cut ${out}`);
    return { file: `layout/${cid}_layout_${n}.mp4`, start: a, end: b };
  };
  parts = [mk(1, 0, cut), mk(2, cut, c.duration)];
}
const r1 = (x) => Math.round(x * 100) / 100;
// a half keeps the product images only when its own shots show the product, and never the whole scene's action list
// (Ad 15 s27a, 2026-12-13: the first half kept s27's pouch and softgel images and the nine-step action list, so the pouch,
// the oil and the product line came into a half whose lines never mention them)
const productish = (t) => /pouch|softgel|aurivita|capsule|the product/i.test(t || '');
const productStills = new Set((plan.stills || []).filter((st) => /product/i.test(st.kind || '')).map((st) => st.id));
const actionList = /^(Actions in this exact order|Order of actions)/i;
const half = (suffix, a, b, n) => {
  const shots = c.shots.filter((s) => s.start >= a - 0.01 && s.end <= b + 0.01).map((s) => ({ ...s, start: r1(s.start - a), end: r1(s.end - a) }));
  const lines = c.line_ids.filter((lid) => shots.some((s) => s.line_id === lid));
  const lay = parts ? parts.find((p) => Math.abs(p.start - a) < 0.05 && Math.abs(p.end - b) < 0.05) : null;
  return {
    // Revana takes whole seconds only ("input.duration: expected int"): round up and hold the last shot a little longer
    ...c, id: `${cid}${suffix}`, duration: Math.ceil(r1(b - a) - 0.001), shots: shots.map((s, k) => (k === shots.length - 1 ? { ...s, end: Math.ceil(r1(b - a) - 0.001) } : s)), line_ids: lines,
    words: undefined, title: `${c.title || ''} (${n}/2)`.trim(),
    summary: `${c.summary || ''} Part ${n} of 2 (${a}-${b} s of the original ${cid}).`.trim(),
    plan_summary: c.plan_summary ? `${c.plan_summary} This is part ${n} of 2: ${a}-${b} s of the scene.` : undefined,
    layout: lay ? lay.file : undefined, split_from: cid,
    ...(shots.some((s) => productish(s.action)) ? {} : { images: (c.images || []).filter((im) => !String(im).startsWith('product:') && !productStills.has(im)), product: false }),
    // part 2 used to open by re-staging part 1's last beats with made-up lines (Ad 15 s27b, 2026-12-12): say where it starts
    guidelines: [`This clip is part ${n} of 2 of one continuous scene: it shows only the actions and lines in its own timed shots below; anything the guidelines list beyond them happens in the other part, not here.${n === 2 ? ' It opens directly on its own first shot, and the only words anyone says are its own lines below.' : ''}`, ...(c.guidelines || []).filter((g) => !actionList.test(g))],
  };
};
const A = half('a', 0, cut, 1); const B = half('b', cut, c.duration, 2);
if (parts && (!A.layout || !B.layout)) throw new Error(`${cid}: the layout parts (${parts.map((p) => `${p.start}-${p.end}`).join(', ')}) do not match a cut at ${cut} s; re-render the layout first`);
plan.clips.splice(i, 1, A, B);
for (const ad of plan.ads || []) ad.clips = ad.clips.flatMap((x) => (x === cid ? [A.id, B.id] : [x]));
writeJSON(planFile, plan);
console.log(`${cid} -> ${A.id} (${A.duration} s, ${A.shots.length} shots, lines ${A.line_ids.join(',') || 'none'}, layout ${A.layout}) + ${B.id} (${B.duration} s, ${B.shots.length} shots, lines ${B.line_ids.join(',') || 'none'}, layout ${B.layout})`);
