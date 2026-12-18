// Cut voice samples now from the clips already made and checked (exactly as a run does between waves), so clips that
// need those voices can be compiled and sent before the full run. Free.
//   node tools/harvest-voices.mjs <project id>
import fs from 'fs';
import path from 'path';
import { load, imp } from './_app.mjs';
const [id] = process.argv.slice(2);
const { project, plan, ctx } = await load(id);
const { harvestVoices, locateLines } = await imp('factory/voices.js');
const { readJSON, fdir } = await imp('factory/util.js');
const { lineIndex } = await imp('factory/planner.js');
const lines = lineIndex(ctx.script);
const f = project.factory || {}; const results = {};
for (const c of plan.clips) {
  const fc = f.clips?.[c.id];
  if (!(fc?.status === 'done' && fc.file && fs.existsSync(fc.file))) continue;
  const tr = readJSON(path.join(fdir(project, 'qc'), `${c.id}.transcript.json`));
  results[c.id] = { path: fc.file, lines: tr ? locateLines(c.line_ids.map((lid) => ({ id: lid, speaker: lines[lid].speaker, text: lines[lid].text, delivery: lines[lid].delivery })), tr) : null };
}
const man = await harvestVoices(project, plan, ctx.script, results);
for (const [sp, v] of Object.entries(man)) console.log(`${sp}: ${v.seconds} s from ${v.fromClip} (${v.path})`);
