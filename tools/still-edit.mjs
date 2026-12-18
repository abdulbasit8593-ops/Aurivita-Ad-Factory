// Edit a made still on Google Flow (Nano Banana 3, free) and keep the person exactly: "Edit image 1. Keep everything
// ... exactly the same. Change only this: <change>". For a background fix that a plain remake would ruin (a remake draws
// a NEW face, and every still made from it would stop matching: Ad 15, 2026-12-12, a wall mirror behind Malik).
// Never name in the change a thing that must not appear (say what IS there). The still before the edit is kept as
// <id>.before-edit.png; stills.json records the edit. The app must not be running a stills pass.
//   node tools/still-edit.mjs <project id> <still id> "<the one change>"
import fs from 'fs';
import path from 'path';
import { load, imp } from './_app.mjs';

const [id, sid, change] = process.argv.slice(2);
if (!id || !sid || !change) { console.log('usage: node tools/still-edit.mjs <project id> <still id> "<the one change>"'); process.exit(1); }
const { settings, project, dir } = await load(id);
const fp = await imp('factory/flowpilot.js');
const { readJSON, writeJSON } = await imp('factory/util.js');
const { saveProject } = await imp('lib/store.js');
const mfile = path.join(dir, 'stills', 'stills.json');
const manifest = readJSON(mfile, {});
const cur = manifest[sid];
if (!cur?.path || !fs.existsSync(cur.path)) { console.log(`${sid} has no picture to edit`); process.exit(1); }
const keep = cur.path.replace(/\.png$/i, '.before-edit.png');
if (!fs.existsSync(keep)) fs.copyFileSync(cur.path, keep);
const flowProject = await fp.flowProjectFor(project, settings, saveProject);
const n = (cur.edits || []).length + 1;
const tag = `AU_${project.id}_${sid}.edit${n}`;
const prompt = `Edit image 1. Keep everything in image 1 exactly the same: the same person, face, skin, hair, expression, clothes, hands, pose, framing, camera angle and light. Change only this: ${change}`;
const out = path.join(dir, 'stills', `${sid}.edit${n}.png`);
console.log(`editing ${sid} on Flow (${tag})...`);
// the still is already in this Flow project: refer to it by its Flow media (no 25 MB upload, which stalled on 2026-12-12)
const pa = await fp.projectArg(settings, flowProject);
const media = cur.flowTag ? await fp.mediaOf(settings, [cur.flowTag], pa).catch(() => ({})) : {};
const ref = media[cur.flowTag] ? { media: media[cur.flowTag], path: keep } : keep;
console.log(media[cur.flowTag] ? `using its Flow media ${cur.flowTag}` : 'uploading the picture (not found in the Flow project)');
const g = await fp.flowImage(settings, { project: flowProject, tag, prompt, refs: [ref], out });
fs.copyFileSync(g.path, cur.path);
manifest[sid] = { ...cur, flowTag: g.tag, flowMedia: g.mediaId, edits: [...(cur.edits || []), { at: Date.now(), change, from: path.basename(keep), file: path.basename(out) }] };
writeJSON(mfile, manifest);
console.log(`${sid} edited: ${cur.path} (before: ${path.basename(keep)})`);
