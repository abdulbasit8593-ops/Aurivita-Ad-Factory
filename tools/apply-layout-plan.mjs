// Put a clip's layout plan (layout/<clip>.plan.json: layout video, who-is-who of the stand-ins, shot texts matched to
// the layout, guideline changes) into plan/clips.json. Keeps plan/clips.before-layout.json the first time.
//   node tools/apply-layout-plan.mjs <project id> <clip id> [<clip id> ...]
import fs from 'fs';
import path from 'path';
import { load, imp } from './_app.mjs';
const [id, ...ids] = process.argv.slice(2);
const { project, plan } = await load(id);
const { fdir, writeJSON, readJSON } = await imp('factory/util.js');
const planFile = path.join(fdir(project, 'plan'), 'clips.json');
const backup = path.join(fdir(project, 'plan'), 'clips.before-layout.json');
if (!fs.existsSync(backup)) fs.copyFileSync(planFile, backup);
for (const cid of ids) {
  const lp = readJSON(path.join(fdir(project, 'layout'), `${cid}.plan.json`));
  const clip = plan.clips.find((c) => c.id === cid);
  if (!lp || !clip) { console.log(`${cid}: no layout plan or no such clip`); continue; }
  const made = readJSON(path.join(fdir(project, 'layout'), `${cid}_layout.json`));
  clip.layout = made?.parts?.length > 1 ? made.parts : (made?.parts?.[0]?.file || lp.layout);
  if (lp.summary) clip.plan_summary = lp.summary;
  for (const im of lp.images_add || []) if (!clip.images.includes(im)) clip.images.push(im); // someone the layout shows needs their still
  clip.layout_people = lp.layout_people;
  if (lp.shots) clip.shots = lp.shots;
  let g = [...(clip.guidelines || [])];
  for (const [prefix, text] of Object.entries(lp.guidelines_replace || {})) {
    const i = g.findIndex((x) => x.startsWith(prefix));
    if (i < 0) { console.log(`${cid}: no guideline starts with "${prefix}"`); continue; }
    g[i] = text;
  }
  for (const [i, text] of Object.entries(lp.guidelines_set || {})) g[Number(i)] = text;
  clip.guidelines = g.filter(Boolean);
  const total = clip.shots.reduce((a, s) => Math.max(a, s.end), 0);
  console.log(`${cid}: layout ${clip.layout}, ${clip.shots.length} shots to ${total} s (clip ${clip.duration} s), ${clip.guidelines.length} guidelines`);
}
writeJSON(planFile, plan);
