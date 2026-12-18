// The storyboard step: a timed shot list for every clip of a plan (the app's planner makes clips, not shots), written
// by Claude Code from the ORIGINAL script, the team's rules and the user's decisions. Free (Claude Code only).
// Writes into plan/clips.json: title, scene, beats (script beat ids), duration, shots, guidelines, sound, keep_beats;
// the planner's rough shot ideas are kept as shot_ideas. Then: node tools/plan-doc.mjs <id> for the user to read.
//   node tools/storyboard.mjs <project id> [clip ids ...] [--force]
import fs from 'fs';
import path from 'path';
import { load, imp, APP } from './_app.mjs';

const args = process.argv.slice(2);
const [id, ...only] = args.filter(a => !a.startsWith('--'));
if (!id) { console.log('usage: node tools/storyboard.mjs <project id> [clip ids ...] [--force]'); process.exit(1); }
const { settings, project, dir, plan, ctx } = await load(id);
const { claude, text, readJSON, writeJSON } = await imp('factory/util.js');
const { lineIndex } = await imp('factory/planner.js');
const script = ctx.script; const style = ctx.style; const lines = lineIndex(script);
const cast = Object.fromEntries(script.cast.map(c => [c.id, c]));
const nameOf = (c) => cast[c]?.name || c;
const original = project.brief?.text || '';
const decided = readJSON(path.join(dir, 'decisions-user.json'), null);
const memory = JSON.parse(fs.readFileSync(path.join(APP, 'data', 'memory.json'), 'utf8'));
const rules = memory.rules.filter(r => r.enabled !== false && ['all', 'planning', 'prompt'].includes(r.applyTo || 'all')).map(r => `- ${r.text}`).join('\n');
const stillLabel = Object.fromEntries((plan.stills || []).map(s => [s.id, `${s.label} (${s.kind})`]));
const beatById = Object.fromEntries(script.beats.map(b => [b.id, b]));
const stillById = Object.fromEntries((plan.stills || []).map(s => [s.id, s]));
// a still's description without the shared look and blank-sign sentences (they are in THE LOOK already)
const clean = (p) => String(p || '').replace(/\s*Cinematic film still[\s\S]*$/, '').replace(/\s*Every sign, label, logo, screen and paper in frame is blank\.?/g, '').replace(/\s*Restate:[^.]*\./g, '').trim().slice(0, 900);

const str = { type: 'string' };
const SCHEMA = { type: 'object', additionalProperties: false, required: ['title', 'scene', 'beat_ids', 'duration', 'shots', 'guidelines', 'sound', 'notes'], properties: {
  title: { ...str, description: '2-5 plain words naming the clip, e.g. "The envelope", "Fork hits the plate"' },
  scene: { ...str, description: 'the script section and place, e.g. "Hook 1 · The Dive" or "Scene 4 · Dinner"' },
  beat_ids: { type: 'array', items: str, description: 'the script beat ids this clip covers, in order (from the BEATS list)' },
  duration: { type: 'number', description: 'seconds, 4-45; keep the planned length unless the shots need more or less' },
  shots: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['start', 'end', 'action', 'line_id', 'delivery'], properties: {
    start: { type: 'number' }, end: { type: 'number' },
    action: { ...str, description: 'starts with the shot size ("Wide shot:", "Medium shot:", "Medium close-up:", "Close-up:", "Insert:"), then what we see: where everyone is, who speaks, what moves' },
    line_id: { ...str, description: 'the one line spoken in this shot (its id), or ""' },
    delivery: { ...str, description: 'how the line is said (short), or ""' },
  } } },
  guidelines: { type: 'array', items: str, description: 'rules for the whole clip: order of actions, who is in it (exact count), wardrobe per person, props allowed, mouths closed for non-speakers, eyelines' },
  sound: { ...str, description: 'natural sound of the place only, and "No music."' },
  notes: { ...str, description: 'anything a human must check or decide for this clip, or ""' },
} };

const system = `You are the director of an AI-generated vertical (9:16) cinematic drama ad. For ONE clip you write the timed shot list that the video model (HappyWan, one continuous generation with cuts inside it) will follow. The model only knows what you write. You follow the team's rules exactly: every one of them is a mistake the user already had to point out.`;

async function board(c) {
  const ls = c.line_ids.map(l => `${l} ${nameOf(lines[l].speaker)}${lines[l].voiceover ? ' (VO, nobody\'s lips move)' : ''}${lines[l].delivery ? ` [${lines[l].delivery}]` : ''}: "${lines[l].text}"`).join('\n') || '(no lines: a silent clip)';
  const beatsNear = script.beats.filter(b => c.line_ids.some(l => lines[l].beat === b.id) || (c.hook_id && b.hook_id === c.hook_id)).map(b => b.id);
  const content = [text(`THE ORIGINAL SCRIPT (word for word; it wins over everything else):\n${original}`),
    text(`THE TEAM'S RULES:\n${rules}`),
    text(`THE USER'S DECISIONS FOR THIS AD:\n${decided ? Object.entries(decided).filter(([k]) => k !== 'at').map(([k, v]) => `- ${k}: ${v}`).join('\n') : 'none'}\nAlso: no mirror shots or reflections; no wet ground or puddles; the beating is never gory (kicks read through motion, the cut and the sound; no blood beyond a split lip and a swelling eye); fights are filmed simply and readably from inside the circle of men.`),
    text(`THE LOOK: ${style.style_video} Lighting: ${style.lighting}`),
    text(`CAST: ${script.cast.map(x => `${x.name} (${x.id}): ${x.look || ''} Wardrobe: ${x.wardrobe || ''}`).join(' | ')}`),
    text(`BEATS (the app's reading of the script, with its own additions; where it adds things the ORIGINAL script does not say, follow the original and the rules):\n${script.beats.map(b => `${b.id}${b.hook_id ? ` (${b.hook_id})` : ''} @${b.location}: ${b.visual}`).join('\n')}`),
    text(`THE CLIP TO BOARD: ${c.id} (${c.hook_id ? `hook ${c.hook_id}: this hook's own clips come first in its ad, then the body` : 'body'}), kind ${c.kind}, planned ${c.duration} s, place ${c.location}.
What it covers: ${c.summary}
The planner's rough shot ideas: ${(c.shot_ideas || c.beats || []).join(' / ')}
Its beats are probably among: ${beatsNear.join(', ') || 'see the summary'}.
Reference stills it carries (the people and place look exactly like these): ${c.images.map(i => stillLabel[i] || i).join('; ')}
WHAT THOSE STILLS SHOW (when you restate a face, body, outfit or place, use ONLY these features; never invent a mole, scar, mark, jewellery or garment they do not have):
${c.images.map(i => stillById[i] ? `- ${stillById[i].label}: ${clean(stillById[i].prompt)}` : '').filter(Boolean).join('\n') || '- (none)'}
${c.start_frame ? `THIS CLIP STARTS EXACTLY ON A STILL (image to video): ${stillById[c.start_frame]?.label}: ${clean(stillById[c.start_frame]?.prompt || '')}
It is silent (no lines), ${c.duration} s long, one simple continuous shot (no cuts) that starts as that picture and continues with one small, natural action. Any lettering in it (${(c.allowed_text || []).join('; ')}) stays exactly as in the picture, letter for letter.` : ''}${!c.start_frame && (c.allowed_text || []).length ? `Lettering allowed if it shows: ${c.allowed_text.join('; ')}; keep it away from camera where you can.` : ''}
Lines, in order (use these ids; never change a word):
${ls}
The clips just before and after: ${[plan.clips[plan.clips.indexOf(c) - 1], plan.clips[plan.clips.indexOf(c) + 1]].filter(Boolean).map(x => `${x.id}: ${x.summary}`).join(' | ')}`),
    text(`Write the shot list:
- Shots are back to back and cover 0 to the clip's duration exactly. Each action starts with its shot size.
- A clip that opens a scene (a new place or a new time) opens on a WIDE shot of the whole place with everyone in it, silent, 2-3 s; then MEDIUM shots; then CLOSE-UPS for the key lines and reactions. A hook opens strong within the first second; its wide is under 2.5 s and close enough to read the faces.
- Every line above is spoken exactly once, in order, each in its own shot, at about 2.5 words a second (never over 3), with a beat of air between lines. Leave about 1 s with no speech at the end.
- Key beats get their pause and their physical steps. Actions happen in the original script's order, one main action per shot.
- Name who speaks in each talking shot, and keep every non-speaker's mouth closed. Say where each person is and where they look.
- Only props the original script puts in this scene. Nothing readable anywhere, except a FOR SALE sign or COACH lettering if the shot shows them (those come from lettered start frames; keep their shots short).
- Natural sound of the place only; no music.`)];
  const r = await claude(settings, { system, content, schema: SCHEMA, maxTokens: 16000, timeoutMin: 20 });
  return r;
}

const todo = plan.clips.filter(c => (!only.length || only.includes(c.id)) && (args.includes('--force') || !c.shots?.length));
for (const c of todo) if (!c.shot_ideas && Array.isArray(c.beats) && c.beats.some(b => !beatById[b])) c.shot_ideas = c.beats; // the planner put shot ideas where beat ids belong
console.log(`${todo.length} clip(s) to board`);
let i = 0; const results = {};
await Promise.all(Array.from({ length: 4 }, async () => { while (i < todo.length) { const c = todo[i++]; const t0 = Date.now(); try { results[c.id] = await board(c); console.log(`${c.id} boarded (${((Date.now() - t0) / 1000).toFixed(0)} s, ${results[c.id].shots.length} shots, ${results[c.id].duration} s)`); } catch (e) { console.log(`${c.id} FAILED: ${e.message.slice(0, 200)}`); } } }));

// write back (re-read the plan first: nothing else may have changed it meanwhile)
const file = path.join(dir, 'plan', 'clips.json');
const fresh = readJSON(file); const titles = readJSON(path.join(dir, 'plan', 'titles.json'), {});
for (const c of fresh.clips) {
  const r = results[c.id]; if (!r) continue;
  if (!c.shot_ideas && Array.isArray(c.beats) && c.beats.some(b => !beatById[b])) c.shot_ideas = c.beats;
  c.title = r.title; c.scene = r.scene; c.beats = r.beat_ids.filter(b => beatById[b]);
  c.duration = Math.max(4, Math.min(45, Math.round(r.duration)));
  c.shots = r.shots.map(s => ({ start: s.start, end: s.end, action: s.action, line_id: c.line_ids.includes(s.line_id) ? s.line_id : '', delivery: s.delivery || '' }));
  c.guidelines = r.guidelines; c.sound = r.sound; c.keep_beats = true; c.board_notes = r.notes;
  titles[c.id] = r.title;
}
writeJSON(file, fresh); writeJSON(path.join(dir, 'plan', 'titles.json'), titles);
console.log(`plan updated: ${Object.keys(results).length} clip(s) boarded`);
