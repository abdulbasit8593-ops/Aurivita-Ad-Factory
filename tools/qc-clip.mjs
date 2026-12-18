// Run the app's QC on a clip's file (clips/<id>.mp4, or a take given with --file) and record the result in the project
// exactly as the run does, so Resume goes straight to the fixes and the cut. The app must not be running a pass.
//   node tools/qc-clip.mjs <project id> <clip id> [--file <take file in clips/>] [--request <json in clips/>] [--take N] [--force]
// --force records the clip as done even when the QC asks for a remake (after you have checked the claim yourself).
import fs from 'fs';
import path from 'path';
import { load, imp } from './_app.mjs';
const a = process.argv.slice(2);
const opt = (k) => (a.includes(k) ? a[a.indexOf(k) + 1] : null);
const [id, cid] = a.filter((x, i) => !x.startsWith('--') && !['--file', '--request', '--take'].includes(a[i - 1]));
if (!id || !cid) { console.log('usage: node tools/qc-clip.mjs <project id> <clip id> [--file f] [--request r] [--take N] [--force]'); process.exit(1); }
const { settings, project, clipsDir, plan, ctx } = await load(id);
const { checkClip, fixesFrom } = await imp('factory/qc.js');
const { readJSON, writeJSON, fdir } = await imp('factory/util.js');
const { getProject, saveProject } = await imp('lib/store.js');
const appFile = path.join(clipsDir, `${cid}.mp4`);
if (opt('--file')) fs.copyFileSync(path.join(clipsDir, opt('--file')), appFile);
const req = readJSON(path.join(clipsDir, opt('--request') || `${cid}.json`));
const clip0 = plan.clips.find(c => c.id === cid);
const clip = { ...clip0, shots: req?.shots?.length ? req.shots : clip0.shots };
const { result: qc } = await checkClip(project, settings, ctx, clip, req, appFile);
console.log(`${cid} QC ${qc.score}/10 | ${qc.auto.lines.map(l => `${l.id} ${l.status} "${l.heard}"`).join(' ; ')}`);
for (const i of qc.issues) console.log(`  ${i.severity}/${i.fix}: ${i.start}-${i.end}s ${String(i.description).slice(0, 220)}`);
const remake = qc.issues.some(i => i.fix === 'remake');
if (remake && !a.includes('--force')) { console.log('The QC asks for a remake: NOT recorded. Check the claim (tools/line-check.mjs for lines, full-size frames for faces), then use --force or remake.'); process.exit(0); }
if (remake) qc.issues.forEach(i => { if (i.fix === 'remake') i.fix = 'leave'; });
const p = getProject(id); const f = p.factory; f.clips = f.clips || {}; // an ad whose run has not started yet (clips sent with send-clip)
f.clips[cid] = { ...(f.clips[cid] || {}), status: 'done', error: null, file: appFile, ...(opt('--take') ? { keptTake: Number(opt('--take')) } : {}), qc: { score: qc.score, summary: qc.summary, issues: qc.issues.length, lines: qc.auto.lines.map(l => l.status) }, fixes: fixesFrom(qc, qc.auto.duration) };
writeJSON(path.join(fdir(p), 'fixes.json'), Object.fromEntries(Object.entries(f.clips).map(([k, v]) => [k, v.fixes || null])));
saveProject(p); console.log(`${cid} recorded as done`);
