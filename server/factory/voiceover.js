// Voice-over for 3D explanation clips (added 2026-12-01). Scripts often write the whole explanation as ONE long
// line ("It's Korean. Every cell in your face runs on a battery, NAD+ ..."). A line is never split across clips,
// so the planner gave all of it to the on-camera clip and the 3D clips after it played as silent animation;
// review notes asking for "the voiceover from the script" there could not be fixed, because those clips had no
// script lines to speak (Steamed Windows, seg 13-15). This splits such a line at sentence breaks: the on-camera
// clip keeps the opening, the rest becomes the same speaker's voice-over over the 3D clips.
import { lineIndex } from './planner.js';

const isMech = (c) => /^mechanism/.test(c.kind || '');
const countWords = (s) => String(s || '').split(/\s+/).filter(Boolean).length;
const sentencesOf = (s) => String(s || '').match(/[^.!?]+[.!?]+["”’)]*|[^.!?]+$/g)?.map(x => x.trim()).filter(Boolean) || [];

/**
 * Splits explanation lines over wordless 3D clips. Mutates script (raw, as saved) and plan.
 * Returns [{ host, line, hostText, parts: [{clip, id}] }] for every split made.
 */
export function voiceMechanism(script, plan, { only = null } = {}) {
  const lines = lineIndex(script);
  const main = plan.clips.filter(c => !c.hook_id || c.hook_id === 'H1');
  const done = [];
  for (let i = 0; i < main.length; i++) {
    if (!isMech(main[i]) || main[i].line_ids.length) continue;
    let j = i; while (j < main.length && isMech(main[j]) && !main[j].line_ids.length) j++;
    const run = main.slice(i, j); i = j - 1;
    if (only && !run.some(c => only.includes(c.id))) continue;
    // the explanation line: the longest multi-sentence line in the clip just before (else just after) the run
    for (const host of [main[i - run.length], main[j]].filter(Boolean)) {
      const lid = [...host.line_ids].sort((a, b) => countWords(lines[b]?.text) - countWords(lines[a]?.text))[0];
      const L = lines[lid]; if (!L) continue;
      const sents = sentencesOf(L.text);
      if (countWords(L.text) < 18 || sents.length < run.length + 1) continue;
      // the on-camera clip keeps the opening (about a quarter, at least one sentence); the 3D clips share the rest by length
      const total = countWords(L.text); let k = 0, acc = 0;
      do { acc += countWords(sents[k]); k++; } while (k < sents.length - run.length && acc < total * 0.25);
      const hostText = sents.slice(0, k).join(' '); const rest = sents.slice(k);
      const durs = run.map(c => c.duration || 10); const sum = durs.reduce((a, b) => a + b, 0);
      const groups = run.map(() => []); let w = 0; const restWords = rest.reduce((a, s) => a + countWords(s), 0);
      rest.forEach((s) => { let g = 0, edge = 0; const mid = w + countWords(s) / 2; while (g < run.length - 1 && mid > (edge += restWords * durs[g] / sum)) g++; groups[g].push(s); w += countWords(s); });
      for (let g = 0; g < groups.length; g++) if (!groups[g].length) { const donor = groups.findIndex(x => x.length > 1); if (donor >= 0) groups[g].push(groups[donor].pop()); }
      // write it into the script: explicit ids for the whole beat first, so the other lines keep their ids
      const beat = script.beats.find(b => b.id === L.beat); if (!beat) continue;
      beat.lines.forEach((l, n) => { l.id = l.id || `${beat.id}.${n + 1}`; });
      const at = beat.lines.findIndex(l => l.id === lid); const orig = beat.lines[at];
      const parts = groups.map((g, n) => ({ ...orig, id: `${lid}${String.fromCharCode(98 + n)}`, text: g.join(' '), voiceover: true, delivery: `${orig.delivery ? `${orig.delivery}; ` : ''}voice-over heard over the 3D animation, unseen` }));
      beat.lines.splice(at, 1, { ...orig, id: `${lid}a`, text: hostText }, ...parts);
      host.line_ids = host.line_ids.map(x => (x === lid ? `${lid}a` : x));
      run.forEach((c, n) => { c.line_ids = [parts[n].id]; c.voices = [...new Set([orig.speaker, ...(c.voices || [])])]; });
      for (const c of plan.clips.filter(c => c.hook_id && c.hook_id !== 'H1' && c.line_ids.includes(lid))) c.line_ids = c.line_ids.map(x => (x === lid ? `${lid}a` : x));
      plan.notes = [...(plan.notes || []), `${lid} split: ${host.id} keeps "${hostText.slice(0, 40)}...", voice-over continues over ${run.map(c => c.id).join(', ')}.`];
      done.push({ host: host.id, line: lid, hostText, parts: run.map((c, n) => ({ clip: c.id, id: parts[n].id })) });
      break;
    }
  }
  return done;
}
