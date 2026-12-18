// Reference video for every clip (2026-12-10, the user: "give the reference video as much as possible, it can help us
// a lot later down the road ... everything looks cinematic like in the reference videos").
// HappyWan takes up to 10 reference clips per generation (2-45 s each, 45 s in total), described by Revana as
// "reference clips to follow (look, motion, camera); not edited". Each of our clips gets the matching scene of the ad
// this script rewrites 1:1 (AV WK 49_50 = Reference 3), mapped by hand in reference/clip-refs.json.
// Every piece is cut once and sent:
//   - silent: the reference's voices and its soft score must never leak into our sound (house rule: no music);
//   - with its burned-in captions and text cards wiped (a model that sees captions draws captions);
//   - without any shot that shows the competitor's product, its brand name or readable numbers (those shots are
//     simply left out of the map, so nothing of them can be copied).
import fs from 'fs';
import path from 'path';
import { fdir, readJSON, writeJSON, ffmpeg, probe } from './util.js';
import { MODELS } from '../brand.js';
// 2026-12-11 (user review of AV WK 49_50 v1): OFF for every ad (MODELS.useRefVideo = false). With the reference scene
// HappyWan gave back the reference's own actors and copied its close-up shot list; clips without it kept our people.

export const REF_MAX_TOTAL = 45; // HappyWan: 45 s of reference video in total per generation
export const REF_MAX_FILES = 10;
export const REF_MIN = 2; // each reference clip at least 2 s
// Revana refuses a single reference clip with more than 30 s of picture, whatever the catalog says (2026-12-10, s08:
// "its picture must last 2-30 seconds (it has 30.6 s of video)"), so longer pieces go up as two or more parts
export const REF_MAX_FILE = 29.5;

export const clipRefsFile = (project) => path.join(fdir(project, 'reference'), 'clip-refs.json');
export const clipRefs = (project) => (MODELS.useRefVideo ? readJSON(clipRefsFile(project)) : null); // off: no quote, no storyboard block, nothing sent

/** The planned pieces of one clip, capped to HappyWan's limits ([] when the clip has none). */
export function refPieces(map, clipId) {
  const out = []; let total = 0;
  for (const p of map?.clips?.[clipId]?.pieces || []) {
    if (out.length >= REF_MAX_FILES) break;
    if (map.crop?.[p.src || map.default] && p.wipe?.length) continue; // crop mode: no wipe marks at all, so skip that shot
    const len = Math.min(Number(p.end) - Number(p.start), REF_MAX_TOTAL - total);
    if (!(len >= REF_MIN)) continue;
    const parts = Math.ceil(len / REF_MAX_FILE); const step = len / parts; const r2 = (x) => Math.round(x * 100) / 100;
    for (let i = 0; i < parts && out.length < REF_MAX_FILES; i++) out.push({ ...p, start: r2(Number(p.start) + i * step), end: r2(Number(p.start) + (i + 1) * step) });
    total += len;
  }
  return out;
}

/** Why a clip has no reference video (product shots), or '' when it has one. */
export const refSkipReason = (map, clipId) => (refPieces(map, clipId).length ? '' : (map?.clips?.[clipId]?.skip || ''));

// crop: a 9:16 window above the source's burned-in captions, scaled back to 720x1280. Preferred over wiping: HappyWan
// copies whatever it sees, and on 2026-12-10 it copied the smeared band of a delogo caption wipe into s01.
const filters = (wipes, crop) => [
  ...(crop ? [`crop=${Math.round(crop.w)}:${Math.round(crop.h)}:${Math.round(crop.x)}:${Math.round(crop.y)}`] : wipes.map(w => `delogo=x=${Math.round(w.x)}:y=${Math.round(w.y)}:w=${Math.round(w.w)}:h=${Math.round(w.h)}`)),
  'scale=720:1280:force_original_aspect_ratio=increase:flags=lanczos', 'crop=720:1280', 'fps=24', 'format=yuv420p',
].join(',');

/** Cut (once) the silent, text-free reference pieces of a clip; returns their local paths in order. */
export async function refVideoFiles(project, clipId) {
  if (!MODELS.useRefVideo) return []; // off for every ad: the model copies the reference's actors (2026-12-11)
  const map = clipRefs(project); if (!map) return [];
  const pieces = refPieces(map, clipId); if (!pieces.length) return [];
  const dir = fdir(project, path.join('reference', 'clips'));
  const files = [];
  for (const [k, p] of pieces.entries()) {
    const src = map.sources?.[p.src || map.default] || map.sources?.[map.default];
    if (!src || !fs.existsSync(src)) throw new Error(`${clipId}: reference video ${p.src || map.default} not found`);
    // caption wipes are per source video (each ad burns its captions at its own height), plus the piece's own
    const base = Array.isArray(map.wipe) ? map.wipe : (map.wipe?.[p.src || map.default] || []);
    const wipes = [...base, ...(p.wipe || [])];
    const crop = map.crop?.[p.src || map.default] || null; // when set, the crop replaces every wipe (no marks to copy)
    const out = path.join(dir, `${clipId}-${k + 1}.mp4`);
    const sig = JSON.stringify({ src, start: p.start, end: p.end, wipes: crop ? [] : wipes, crop });
    if (!fs.existsSync(out) || readJSON(`${out}.json`)?.sig !== sig) {
      // -ss/-to before -i: input times, frame-exact enough for whole shots
      await ffmpeg(['-ss', String(p.start), '-to', String(p.end), '-i', src, '-an', '-vf', filters(wipes, crop), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-movflags', '+faststart', out]);
      const d = (await probe(out).catch(() => ({ duration: 0 }))).duration || 0;
      if (d < REF_MIN - 0.1) { fs.rmSync(out, { force: true }); throw new Error(`${clipId}: reference piece ${k + 1} came out ${d.toFixed(1)} s (needs ${REF_MIN} s)`); }
      writeJSON(`${out}.json`, { sig, duration: d, cutAt: Date.now() });
    }
    files.push(out);
  }
  return files;
}

/** The who's-who line that tells HappyWan what the reference videos are for. */
export function videoLines(n) {
  if (!n) return [];
  const what = n === 1 ? 'Video 1 is' : `Videos 1 to ${n} are`;
  const it = n === 1 ? 'it' : 'them';
  return [`${what} the matching scene of the original film, the guide for how this clip is shot: copy ${n === 1 ? 'its' : 'their'} cinematic look, lighting, colour grade, lens and depth of field, shot sizes, framing, camera moves and cutting rhythm. Take no person, face, hair, clothing, object, text or sound from ${it}: every person is exactly the person of their image above, the room is the room of its image, and the action and the words are exactly the timed shots below.`];
}
