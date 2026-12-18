// Stage 5 (section 8): cut a 2-5 s sample of each character's generated voice from calm lines.
import fs from 'fs';
import path from 'path';
import { fdir, ffmpeg, probe, readJSON, writeJSON, log, words, bestSpan } from './util.js';

export const voicesManifest = (project) => readJSON(path.join(fdir(project, 'voices'), 'voices.json'), {});
const LOUD = /scream|shout|yell|cry|crying|sob|wail|moan|whimper|screech|over music|singing|laugh/i;

/**
 * Cut samples for every speaker whose voice source (or, failing that, any finished clip) now exists.
 * clipResults: { [clipId]: { path, transcript, lines:[{id, speaker, text, delivery, span:{start,end,score}}] } }
 */
export async function harvestVoices(project, plan, script, clipResults) {
  const man = voicesManifest(project);
  const dir = fdir(project, 'voices');
  const speakers = [...new Set(plan.clips.flatMap(c => c.voices))];
  for (const sp of speakers) {
    if (man[sp]?.path && fs.existsSync(man[sp].path)) continue;
    const src = plan.voice_sources.find(v => v.speaker === sp)?.clip;
    const order = [src, ...plan.clips.map(c => c.id)].filter((x, i, a) => x && a.indexOf(x) === i);
    // strict first (calm, clearly matched); if no finished clip has such a line, take the best line there is
    // (2026-12-05: a strict-only search left 22% of speaking parts with no voice reference, so voices drifted)
    const passes = [{ score: 0.85, calm: true, min: 0.6 }, { score: 0.6, calm: true, min: 0.5 }, { score: 0.5, calm: false, min: 0.5 }];
    for (const ps of passes) {
    if (man[sp]?.path && fs.existsSync(man[sp].path)) break;
    for (const cid of order) {
      const r = clipResults[cid]; if (!r?.path || !r.lines) continue;
      // calm, clearly-found lines by this speaker, longest first
      const cands = r.lines.filter(l => l.speaker === sp && !l.voiceover_mixed && l.span && l.span.score >= ps.score && (!ps.calm || !LOUD.test(l.delivery || '')) && l.span.end - l.span.start >= ps.min)
        .sort((a, b) => (b.span.end - b.span.start) - (a.span.end - a.span.start));
      if (!cands.length) continue;
      const pick = []; let total = 0;
      for (const c of cands) { if (total >= 2.5) break; const len = Math.min(5 - total, c.span.end - c.span.start); if (len < 0.6) continue; pick.push({ a: c.span.start, b: c.span.start + len }); total += len; }
      if (total < 1) continue;
      const out = path.join(dir, `${sp}.wav`);
      const sel = pick.map(p => `between(t,${p.a.toFixed(2)},${p.b.toFixed(2)})`).join('+');
      await ffmpeg(['-i', r.path, '-vn', '-af', `aselect='${sel}',asetpts=N/SR/TB`, '-ac', '1', '-ar', '44100', out]);
      let len = (await probe(out)).duration;
      if (len < 2.2) { // under ~2 s is rejected: loop it with a 0.3 s pause
        const tmp = path.join(dir, `${sp}.short.wav`); fs.renameSync(out, tmp);
        await ffmpeg(['-i', tmp, '-filter_complex', 'apad=pad_dur=0.3,asplit[x][y];[x][y]concat=n=2:v=0:a=1', '-ac', '1', '-ar', '44100', out]);
        fs.rmSync(tmp, { force: true }); len = (await probe(out)).duration;
      }
      man[sp] = { path: out, fromClip: cid, seconds: Math.round(len * 10) / 10, lines: pick.length };
      log(project, `Stage 5: voice sample for ${script.cast.find(c => c.id === sp)?.name || sp} cut from ${cid} (${man[sp].seconds}s${ps.score < 0.85 ? ', best line available' : ''}).`);
      break;
    }
    }
  }
  writeJSON(path.join(dir, 'voices.json'), man);
  return man;
}

/** Locate each scripted line in a clip transcript (difflib-style ratio). */
export function locateLines(lineObjs, transcript) {
  const tw = (transcript?.words || []).map(w => words(w.word)[0] || '');
  const used = new Set();
  return lineObjs.map(l => {
    const lw = words(l.text);
    const m = bestSpan(lw, tw, used);
    if (!m || m.score < 0.5) return { ...l, span: m ? { score: m.score } : null };
    for (let k = m.i; k < m.j; k++) used.add(k);
    const ws = transcript.words;
    return { ...l, span: { i: m.i, j: m.j, start: ws[m.i].start, end: ws[m.j - 1].end, score: Math.round(m.score * 100) / 100, heard: ws.slice(m.i, m.j).map(w => w.word).join(' ') } };
  });
}
