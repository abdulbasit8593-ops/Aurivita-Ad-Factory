// A short plain-English line for every shot of a plan (what we see, at most ~18 words), so the user can read the
// storyboard: the full shot text is written for the video model (identity, light and no-text sentences restated in
// every shot) and is far too long to read. Free (Claude Code only). Writes shots[].summary into plan/clips.json.
//   node tools/plan-summaries.mjs <project id> [--force]
import path from 'path';
import { load, imp } from './_app.mjs';

const args = process.argv.slice(2);
const [id] = args.filter(a => !a.startsWith('--'));
if (!id) { console.log('usage: node tools/plan-summaries.mjs <project id> [--force]'); process.exit(1); }
const { settings, dir, plan, ctx } = await load(id);
const { claude, text, readJSON, writeJSON } = await imp('factory/util.js');
const { lineIndex } = await imp('factory/planner.js');
const lines = lineIndex(ctx.script);
const cast = Object.fromEntries(ctx.script.cast.map(c => [c.id, c.name]));
const SCHEMA = { type: 'object', additionalProperties: false, required: ['shots'], properties: { shots: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['n', 'summary'], properties: { n: { type: 'number' }, summary: { type: 'string', description: 'what we see, plain words, at most 18 words, starting with the shot size (Wide / Medium / Close-up / Insert)' } } } } } };
const todo = plan.clips.filter(c => c.shots?.length && (args.includes('--force') || c.shots.some(s => !s.summary)));
const out = {};
let i = 0;
await Promise.all(Array.from({ length: 4 }, async () => { while (i < todo.length) { const c = todo[i++];
  const list = c.shots.map((s, k) => `${k + 1}. [${s.start}-${s.end}s]${s.line_id ? ` (${cast[lines[s.line_id]?.speaker] || ''} says: "${lines[s.line_id]?.text}")` : ''} ${s.action}`).join('\n');
  try {
    const r = await claude(settings, { system: 'You turn a film shot list written for a video model into a storyboard a person reads quickly. For each shot write one plain line of what we see: the shot size, who is in frame and the one thing that happens. Leave out the restated looks, lighting, wardrobe and the "no text / mouth closed / never looking at camera" rules. Never invent anything.', content: [text(`Clip ${c.id}: ${c.summary}\n${list}`)], schema: SCHEMA, maxTokens: 4000, timeoutMin: 10 });
    out[c.id] = r.shots; console.log(`${c.id}: ${r.shots.length} lines`);
  } catch (e) { console.log(`${c.id} FAILED: ${e.message.slice(0, 160)}`); }
} }));
const file = path.join(dir, 'plan', 'clips.json');
const fresh = readJSON(file);
for (const c of fresh.clips) { const r = out[c.id]; if (!r) continue; r.forEach(x => { const s = c.shots[x.n - 1]; if (s) s.summary = x.summary.trim(); }); }
writeJSON(file, fresh);
console.log(`summaries written for ${Object.keys(out).length} clip(s)`);
