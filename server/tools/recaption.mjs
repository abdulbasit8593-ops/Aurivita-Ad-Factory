// Re-time the captions of the latest version of an ad's cuts from the audio already in the cut (free:
// no generation, only local Whisper + ffmpeg). Usage: node server/tools/recaption.mjs <projectId> [cut ...]
// Each cut's captioned file is rebuilt beside its raw file and swapped in place (files are served no-cache).
import fs from 'fs';
import path from 'path';
import { getSettings, getProject } from '../lib/store.js';
import { fdir, readJSON } from '../factory/util.js';
import { captionVideo } from '../factory/captions.js';
import { onScreenText, placeCards } from '../factory/ost.js';

const [id, ...want] = process.argv.slice(2);
const project = getProject(id); const settings = getSettings();
const f = project.factory;
const script = readJSON(path.join(fdir(project, 'script'), 'script.json'));
const plan = readJSON(path.join(fdir(project, 'plan'), 'clips.json'));
const byId = Object.fromEntries(plan.clips.map(c => [c.id, c]));
const cards = await onScreenText(project, settings, script);
const norm = fdir(project, 'norm');
for (const [cut, r] of Object.entries(f.reviews || {})) {
  if (want.length && !want.includes(cut)) continue;
  const v = (r.versions || []).at(-1); if (!v?.rawPath || !fs.existsSync(v.rawPath)) { console.log(cut, 'no raw file'); continue; }
  const segments = v.timeline.map(t => ({ id: t.clip, path: path.join(norm, `${t.clip}.mp4`), offset: t.start, duration: t.duration, lineIds: byId[t.clip]?.line_ids || [] }));
  const stale = segments.filter(s => { const d = Number(readJSON(`${s.path}.key`)?.d); return !fs.existsSync(s.path) || !(Math.abs(d - s.duration) < 0.06); });
  if (stale.length) { console.log(cut, `v${v.v} skipped: edit of ${stale.map(s => s.id).join(', ')} changed since this version`); continue; }
  const drop = []; let t = 0;
  for (const s of segments) {
    const fx = f.clips[s.id]?.fixes || {}; const keep = readJSON(`${s.path}.key`)?.keep ?? fx.keep;
    const map = (x) => { if (!keep) return x; let acc = 0; for (const [a, b] of keep) { if (x >= b) acc += b - a; else if (x > a) return acc + (x - a); else return acc; } return acc; };
    for (const [a, b] of fx.mute || []) drop.push([t + map(a), t + map(b)]);
    t += s.duration;
  }
  const stage = path.join(path.dirname(v.rawPath), '.recaption'); fs.mkdirSync(stage, { recursive: true });
  const tmp = path.join(stage, path.basename(v.rawPath)); fs.copyFileSync(v.rawPath, tmp);
  const cap = await captionVideo(project, settings, script, tmp, { drop, segments, overlays: placeCards(cards, segments, byId) });
  const base = v.rawPath.replace(/\.mp4$/, ''); const tbase = tmp.replace(/\.mp4$/, '');
  for (const ext of ['.ass', '.captions.json', '.transcript.json']) fs.renameSync(`${tbase}${ext}`, `${base}${ext}`);
  fs.renameSync(cap.captioned, v.path); fs.rmSync(tmp);
  console.log(cut, `v${v.v}`, `${cap.captions.length} captions, ${cap.verify.matchedScript}% script match, ${cap.verify.overlays} card(s) ->`, path.basename(v.path));
}
