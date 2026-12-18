// The plan as a document the user can read before anything is made: every ad's order, every clip with its timed shots
// (shot size, action, the exact line), the people, stills and voices it uses, the stills to make, the price, and the
// automatic checks (lines covered once and in order, every scene opening wide, words per second, text props, music).
// Free: reads the plan only.   node tools/plan-doc.mjs <project id>   -> data/renders/<id>/factory/plan/PLAN.md
import fs from 'fs';
import path from 'path';
import { load, imp } from './_app.mjs';

const [id] = process.argv.slice(2);
if (!id) { console.log('usage: node tools/plan-doc.mjs <project id>'); process.exit(1); }
const { project, dir, plan, ctx } = await load(id);
const { lineIndex } = await imp('factory/planner.js');
const { readJSON } = await imp('factory/util.js');
const script = ctx.script; const lines = lineIndex(script);
const cast = Object.fromEntries((script.cast || []).map(c => [c.id, c]));
const nameOf = (cid) => cast[cid]?.name || cid;
const stillById = Object.fromEntries((plan.stills || []).map(s => [s.id, s]));
const photoById = Object.fromEntries((plan.photos || []).map(p => [p.id, p]));
const titles = readJSON(path.join(dir, 'plan', 'titles.json'), {});
const decisions = readJSON(path.join(dir, 'decisions-user.json'), null);
const skipped = new Set(Object.keys(lines).filter(l => lines[l].skip)); // lines the user adds later (script.json skip)
const q = project.factory?.quote;

const words = (t) => String(t || '').split(/\s+/).filter(Boolean).length;
const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;
const size = (a) => /\b(wide|establishing|whole (room|place|gym|floor|lot|table))\b/i.test(a) ? 'WIDE'
  : /\b(extreme close|close-?up|close up|insert|macro|tight on|detail)\b/i.test(a) ? 'CLOSE'
  : /\b(medium|waist|chest|over-the-shoulder|OTS|two-shot|three-shot|knees)\b/i.test(a) ? 'MEDIUM' : '—';
const imgLabel = (i) => photoById[i] ? `product photo: ${photoById[i].label}` : stillById[i] ? stillById[i].label : i;

const hooks = plan.clips.filter(c => c.hook_id); const body = plan.clips.filter(c => !c.hook_id);
const dur = (cs) => cs.reduce((a, c) => a + (Number(c.duration) || 0), 0);
const hookIds = [...new Set(hooks.map(c => c.hook_id))];
const out = [];
out.push(`# ${project.meta?.title || project.customTitle || project.name || id}: the plan`, '');
out.push(`Read this before anything is made. Nothing has been generated: no stills, no clips. Planning is free.`, '');
if (plan.logline) out.push(`**Story:** ${plan.logline}`, '');
out.push(`| | |`, `|---|---|`);
out.push(`| Clips | ${plan.clips.length} (${hooks.length} hook clips + ${body.length} body clips), ${dur(plan.clips)} s generated in all |`);
for (const h of hookIds) out.push(`| Ad ${h.replace(/\D/g, '')} | Hook ${h.replace(/\D/g, '')} (${hooks.filter(c => c.hook_id === h).map(c => c.id).join(', ')}) + body = about ${fmt(dur(hooks.filter(c => c.hook_id === h)) + dur(body))} before trimming |`);
out.push(`| Stills to make | ${(plan.stills || []).length} on Google Flow (free) |`);
out.push(`| Speakers | ${[...new Set(plan.clips.flatMap(c => c.voices || []).map(nameOf))].join(', ')} |`);
if (q) out.push(`| Price (quote) | about **$${q.total}** at ${q.resolution || '720p'}: $${q.video} for ${q.seconds} s of video + $${q.buffer} remake buffer (10%); stills $${q.stills || 0} (made free on Google Flow) |`);
out.push('');
if (decisions) { out.push('## Your decisions (applied)', ''); for (const [k, v] of Object.entries(decisions)) if (k !== 'at') out.push(`- **${k.replace(/_/g, ' ')}:** ${v}`); out.push(''); }

// ---------- checks
const issues = [];
const order = Object.keys(lines);
const covered = plan.clips.flatMap(c => c.line_ids || []);
for (const l of order) if (!covered.includes(l) && !skipped.has(l)) issues.push(`Line ${l} (${nameOf(lines[l].speaker)}: "${lines[l].text}") is in no clip.`);
const dupes = covered.filter((l, i) => covered.indexOf(l) !== i); if (dupes.length) issues.push(`Lines in two clips: ${[...new Set(dupes)].join(', ')}.`);
const bodyOrder = body.flatMap(c => c.line_ids || []); for (let i = 1; i < bodyOrder.length; i++) if (order.indexOf(bodyOrder[i]) < order.indexOf(bodyOrder[i - 1])) issues.push(`Body lines out of script order: ${bodyOrder[i - 1]} then ${bodyOrder[i]}.`);
let lastScene = null;
for (const c of plan.clips) {
  const first = c.shots?.[0];
  const newScene = c.hook_id || c.scene !== lastScene; lastScene = c.scene;
  if (newScene && first && size(first.action) !== 'WIDE' && !/black|dark frame|phone video|montage/i.test(first.action) && !/offer|end card|product|montage/i.test(`${c.kind} ${c.scene}`)) issues.push(`${c.id} opens a scene without a wide shot ("${String(first.action).slice(0, 80)}...").`);
  for (const s of c.shots || []) {
    const l = lines[s.line_id]; if (!l) continue;
    const wps = words(l.text) / Math.max(0.5, (s.end - s.start)); if (wps > 3.05) issues.push(`${c.id} ${s.start}-${s.end}s: ${words(l.text)} words in ${s.end - s.start} s (${wps.toFixed(1)}/s; keep under 3).`);
  }
  if (/\bmusic|score|song\b/i.test(c.sound || '') && !/\bno music|without music|no score/i.test(c.sound || '')) issues.push(`${c.id} sound mentions music: "${c.sound}".`);
  if (c.duration > 45 || c.duration < 4) issues.push(`${c.id} is ${c.duration} s (HappyWan takes 4-45 s).`);
}
const textProps = plan.clips.filter(c => c.start_frame || (c.allowed_text || []).length);
out.push('## Automatic checks', '');
if (issues.length) issues.forEach(i => out.push(`- ⚠ ${i}`)); else out.push('- All lines are in exactly one clip, in script order; every scene opens wide; no line is faster than 3 words a second; no music.');
if (skipped.size) out.push(`- Left out on your request: ${[...skipped].map(l => `${l} ("${lines[l]?.text}")`).join('; ')}.`);
if (textProps.length) out.push(`- Readable words (your FOR SALE / COACH choice): made from lettered start frames in ${textProps.filter(c => c.start_frame).map(c => c.id).join(', ')}${textProps.some(c => !c.start_frame) ? `; allowed if they show in ${textProps.filter(c => !c.start_frame).map(c => c.id).join(', ')}` : ''}. Nowhere else.`);
out.push('');

// ---------- clips: PLAN.md is the short storyboard to read; PLAN-full.md has every word the video model gets
const head = out.slice();
const write = (full) => {
  const doc = head.slice();
  const clipBlock = (c) => {
    const t = titles[c.id] || c.title || '';
    doc.push(`### ${c.id}${t ? ` · ${t}` : ''} · ${c.hook_id ? `Hook ${c.hook_id.replace(/\D/g, '')}` : 'Body'} · ${c.duration} s`, '');
    if (c.scene) doc.push(`*${c.scene}*`, '');
    if (c.summary) doc.push(c.summary, '');
    if (c.start_frame) doc.push(`**Starts on a lettered still** (${imgLabel(c.start_frame)}): silent, because a start frame cannot carry a voice sample.`, '');
    const facts = [`**Speaking:** ${(c.voices || []).length ? c.voices.map(nameOf).join(', ') : 'nobody'}`];
    if (c.product) facts.push('**Product on screen**');
    if (full) { doc.push(`- ${facts.join(' · ')}`, `- **Stills it carries:** ${(c.images || []).map(imgLabel).join('; ') || '—'}`); if ((c.guidelines || []).length) doc.push(`- **Rules for this clip:** ${c.guidelines.join(' ')}`); if (c.sound) doc.push(`- **Sound:** ${c.sound}`); }
    else doc.push(facts.join(' · '));
    doc.push('', '| Time | What we see | Line |', '|---|---|---|');
    for (const sh of c.shots || []) {
      const l = lines[sh.line_id];
      const said = l ? `**${nameOf(l.speaker)}${l.voiceover ? ' (VO)' : ''}:** "${l.text}"` : '';
      const what = full ? String(sh.action) : (sh.summary || String(sh.action).split(/(?<=\.)\s/)[0].slice(0, 200));
      doc.push(`| ${sh.start}-${sh.end} s | ${what.replace(/\|/g, '/').replace(/\n/g, ' ')} | ${said.replace(/\|/g, '/')} |`);
    }
    doc.push('');
  };
  for (const h of hookIds) { doc.push(`## Hook ${h.replace(/\D/g, '')}`, ''); hooks.filter(c => c.hook_id === h).forEach(clipBlock); }
  doc.push('## The body (shared by all three ads)', '');
  body.forEach(clipBlock);
  doc.push('## Stills to make (Google Flow, free; not started)', '');
  if (full) { for (const k of [...new Set((plan.stills || []).map(x => x.kind))]) { doc.push(`### ${k}`, ''); for (const st of plan.stills.filter(x => x.kind === k)) doc.push(`- **${st.label}** \`${st.id}\`${(st.refs || []).length ? ` — made from: ${st.refs.map(imgLabel).join(', ')}` : ''}\n  > ${String(st.prompt).replace(/\n/g, ' ')}`); doc.push(''); } }
  else { doc.push('| Still | Kind | Made from |', '|---|---|---|'); for (const st of plan.stills || []) doc.push(`| ${st.label} | ${st.kind} | ${(st.refs || []).map(imgLabel).join(', ') || '—'} |`); doc.push('', 'The full still prompts and every word each clip sends to the video model are in PLAN-full.md.'); }
  const file = path.join(dir, 'plan', full ? 'PLAN-full.md' : 'PLAN.md');
  fs.writeFileSync(file, doc.join('\n')); return file;
};
const short = write(false); write(true);
console.log(`${short}\n${plan.clips.length} clips, ${(plan.stills || []).length} stills, ${issues.length} check warning(s)`);
issues.slice(0, 40).forEach(i => console.log(' - ' + i));
