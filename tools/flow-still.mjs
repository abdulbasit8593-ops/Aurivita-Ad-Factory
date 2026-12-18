// Make a NEW picture for an ad on Google Flow (Nano Banana 3 through FlowPilot, free), from reference pictures: a start
// frame for an image-to-video shot (a replacement shot made beforehand: fixes.replace[].still), or any one-off still.
// The ad's STYLE_STILL block goes first, as in the app's own stills. References are still ids (their Flow media is reused
// when the Flow project still has it) or picture files (uploaded). Never overwrites: an existing file is kept.
//   node tools/flow-still.mjs <project id> <out file> "<what and where>" [still id | picture file ...]
import fs from 'fs';
import path from 'path';
import { load, imp } from './_app.mjs';

const [id, outArg, what, ...refArgs] = process.argv.slice(2);
if (!id || !outArg || !what) { console.log('usage: node tools/flow-still.mjs <project id> <out file> "<what and where>" [still id | picture file ...]'); process.exit(1); }
const { settings, project, dir } = await load(id);
const fp = await imp('factory/flowpilot.js');
const { readJSON } = await imp('factory/util.js');
const { saveProject } = await imp('lib/store.js');
const out = path.isAbsolute(outArg) ? outArg : path.join(dir, outArg);
if (fs.existsSync(out)) { console.log(`kept (already there): ${out}`); process.exit(0); }
fs.mkdirSync(path.dirname(out), { recursive: true });
const style = readJSON(path.join(dir, 'reference', 'style.json'), {});
const stills = readJSON(path.join(dir, 'stills', 'stills.json'), {});
const flowProject = await fp.flowProjectFor(project, settings, saveProject);
const pa = await fp.projectArg(settings, flowProject);
const refs = [];
for (const r of refArgs) {
  const st = stills[r];
  if (st?.path && fs.existsSync(st.path)) {
    const media = st.flowTag ? await fp.mediaOf(settings, [st.flowTag], pa).catch(() => ({})) : {};
    refs.push(media[st.flowTag] ? { media: media[st.flowTag], path: st.path } : st.path);
    console.log(`ref ${refs.length}: still ${r}${media[st.flowTag] ? ` (Flow media ${st.flowTag})` : ' (uploaded)'}`);
  } else if (fs.existsSync(r)) { refs.push(path.resolve(r)); console.log(`ref ${refs.length}: file ${path.basename(r)}`); }
  else throw new Error(`no still or file "${r}"`);
}
const prompt = `${style.style_still || ''} ${what}`.trim();
const tag = `AU_${project.id}_${path.basename(out, path.extname(out))}`.replace(/[^A-Za-z0-9_.-]/g, '_');
console.log(`making ${path.basename(out)} on Flow (${tag}), ${refs.length} reference(s)...`);
const g = await fp.flowImage(settings, { project: flowProject, tag, prompt, refs, out });
if (g.path !== out) fs.copyFileSync(g.path, out);
fs.writeFileSync(`${out}.json`, JSON.stringify({ prompt, refs: refArgs, tag: g.tag, media: g.mediaId, at: Date.now() }, null, 1));
console.log(`done: ${out}`);
