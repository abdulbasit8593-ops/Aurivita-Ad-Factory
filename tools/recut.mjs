// Re-assemble an ad's cuts after hand-set edit fixes: a new version of every cut on the Review tab (Hook 1, the hook
// variants, the hook-only files, the OnCue folder), the same way a review fix run does. Nothing is generated, so it is
// free. Only the clips whose fixes changed are re-rendered; every other piece comes from the cache.
//
//   node tools/recut.mjs <ad> [--cut <clip> <a>-<b>]... [--drop-replace <clip> <t0>]... [--note "<why>"] [--dry]
//
//   --cut           take the stretch a-b seconds out of the clip (a silent stretch: a cut through speech loses words)
//   --drop-replace  forget the replacement shot that starts at t0 (one that failed, or one you no longer want)
//   --note          written into each changed clip's fix notes and the app's log
//   --dry           show the fixes that would be written and stop
//
// Run it only while the ad is idle (no generation or fix running). Example (Ad 15, s24a's gym-wall reverse):
//   node tools/recut.mjs GndOIYeDHq --drop-replace s24a 19.22 --cut s24a 19.22-20.13 --note "kitchen scene showed a gym wall"
import path from 'path';
import { load, imp } from './_app.mjs';

const args = process.argv.slice(2);
const id = args.shift();
if (!id) { console.error('usage: node tools/recut.mjs <ad> [--cut <clip> <a>-<b>]... [--drop-replace <clip> <t0>]... [--note "<why>"] [--dry]'); process.exit(1); }
const cuts = [], drops = []; let note = '', dry = false;
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--cut') { const clip = args[++i]; const m = String(args[++i] || '').match(/^([\d.]+)-([\d.]+)$/); if (!clip || !m) throw new Error('--cut needs <clip> <a>-<b>'); cuts.push({ clip, a: +m[1], b: +m[2] }); }
  else if (a === '--drop-replace') { const clip = args[++i]; const t0 = Number(args[++i]); if (!clip || !Number.isFinite(t0)) throw new Error('--drop-replace needs <clip> <t0>'); drops.push({ clip, t0 }); }
  else if (a === '--note') note = String(args[++i] || '');
  else if (a === '--dry') dry = true;
  else throw new Error(`unknown argument ${a}`);
}

const { settings, project, plan, ctx, qcDir } = await load(id);
const { readJSON } = await imp('factory/util.js');
const { factoryRunning } = await imp('factory/run.js').catch(() => ({}));
if (typeof factoryRunning === 'function' && factoryRunning(id)) throw new Error('This ad is generating; wait for it to finish.');
const f = project.factory; f.clips = f.clips || {};
const fxOf = (cid) => {
  if (!f.clips[cid]) throw new Error(`no clip ${cid} in this ad`);
  return (f.clips[cid].fixes = { keep: null, mute: [], blur: [], freeze: [], replace: [], notes: [], ...(f.clips[cid].fixes || {}) });
};
const changed = new Set();
for (const { clip, t0 } of drops) {
  const fx = fxOf(clip); const before = fx.replace.length;
  fx.replace = fx.replace.filter(r => Math.abs(Number(r.t0) - t0) > 0.01);
  if (fx.replace.length === before) throw new Error(`${clip} has no replacement shot starting at ${t0}s`);
  fx.notes = [...fx.notes, `recut: replacement at ${t0}s dropped${note ? ` (${note})` : ''}`]; changed.add(clip);
}
for (const { clip, a, b } of cuts) {
  const fx = fxOf(clip);
  const dur = readJSON(path.join(qcDir, `${clip}.json`))?.auto?.duration || plan.clips.find(c => c.id === clip)?.duration || 30;
  let keep = fx.keep || [[0, dur]];
  keep = keep.flatMap(([s, e]) => (b <= s || a >= e) ? [[s, e]] : [[s, Math.max(s, a)], [Math.min(e, b), e]].filter(([x, y]) => y - x > 0.05));
  fx.keep = keep.map(([x, y]) => [Math.round(x * 100) / 100, Math.round(y * 100) / 100]);
  if (fx.keep.reduce((t, [x, y]) => t + y - x, 0) < 0.3) throw new Error(`that would cut all of ${clip}; drop the clip in the app instead`);
  fx.notes = [...fx.notes, `recut: cut ${a}-${b}s${note ? ` (${note})` : ''}`]; changed.add(clip);
}
for (const cid of changed) console.log(`${cid}: keep ${JSON.stringify(f.clips[cid].fixes.keep)} | replacements ${f.clips[cid].fixes.replace.map(r => `${r.t0}-${r.t1}${r.video ? '' : ' (no video)'}`).join(', ') || 'none'}`);
if (dry) { console.log('dry run: nothing written'); process.exit(0); }

const { publish } = await imp('lib/pipeline.js');
const { assembleFull, claimRun, releaseRun } = await imp('factory/run.js');
const { log } = await imp('factory/util.js').catch(() => ({}));
if (typeof claimRun === 'function' && !claimRun(project.id)) throw new Error('This project is busy.');
publish(project);
if (typeof log === 'function' && changed.size) log(project, `Recut by hand: ${[...changed].join(', ')}${note ? ` (${note})` : ''}. Nothing generated.`);
const t0 = Date.now();
try {
  await assembleFull(project, settings, { script: ctx.script, plan }, { onStage: (n, status, nt) => console.log(`stage ${n}: ${status}${nt ? ` ${nt}` : ''} (${Math.round((Date.now() - t0) / 1000)} s)`) });
} finally {
  if (typeof releaseRun === 'function') releaseRun(project.id);
  publish(project);
}
const o = project.factory.outputs || {};
console.log('full:', o.full?.path, o.full?.duration);
for (const h of o.hooks || []) console.log(`${h.id}:`, h.full?.path, h.full?.duration);
if (o.oncue) console.log('oncue:', o.oncue.dir, o.oncue.files.map(x => x.name).join(', '));
console.log(`done in ${Math.round((Date.now() - t0) / 1000)} s`);
