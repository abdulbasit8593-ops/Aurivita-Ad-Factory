// Colour: every clip is measured, matched to the approved reference still of its place, then given the same light
// house grade, so takes made minutes apart do not jump in brightness, saturation or colour cast. Corrections are
// gentle and clamped: a night scene stays a night scene, only drift is pulled back. A clip that is still far from its
// place after the clamp is flagged for review instead of being forced.
import fs from 'fs';
import path from 'path';
import { execFile } from 'child_process';
import ffmpegPath from 'ffmpeg-static';
import { fdir, readJSON, writeJSON } from './util.js';

const run = (args) => new Promise((resolve) => execFile(ffmpegPath, args, { maxBuffer: 64 * 1024 * 1024 }, (_e, so, se) => resolve(`${so || ''}\n${se || ''}`)));
const avg = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const r3 = (x) => Math.round(x * 1000) / 1000;

/** Mean luma, chroma and saturation of a picture or a video (one frame a second, the middle 90% of a video). */
export async function measure(file) {
  const isVideo = /\.(mp4|mov|webm|mkv)$/i.test(file);
  const vf = `${isVideo ? 'fps=1,' : ''}scale=320:-2,signalstats,metadata=print:file=-`;
  const out = await run(['-hide_banner', '-v', 'error', ...(isVideo ? [] : ['-loop', '1', '-t', '1']), '-i', file, '-vf', vf, '-f', 'null', '-']);
  const grab = (k) => [...out.matchAll(new RegExp(`lavfi\\.signalstats\\.${k}=([\\d.]+)`, 'g'))].map(m => Number(m[1]));
  const Y = grab('YAVG'), U = grab('UAVG'), V = grab('VAVG'), S = grab('SATAVG');
  if (!Y.length) return null;
  const cut = (xs) => (isVideo && xs.length > 6 ? xs.slice(Math.floor(xs.length * 0.05), Math.ceil(xs.length * 0.95)) : xs);
  return { y: r3(avg(cut(Y))), u: r3(avg(cut(U))), v: r3(avg(cut(V))), sat: r3(avg(cut(S))), frames: Y.length };
}

/** The settings of one clip's correction toward a target look (both from measure()). */
export function correction(stats, target) {
  if (!stats || !target) return null;
  // brightness: eq works in -1..1 of full range; pull at most 0.06 (about 15 levels) toward the place
  const brightness = clamp((target.y - stats.y) / 255 * 0.8, -0.06, 0.06);
  // saturation: ratio toward the target, between 0.85 and 1.15
  const saturation = clamp(stats.sat > 1 ? (target.sat / stats.sat) : 1, 0.85, 1.15);
  // colour cast: U (blue-yellow) and V (red-green) offsets of the midtones, at most 0.08
  const bm = clamp((target.u - stats.u) / 128 * 0.9, -0.08, 0.08);
  const rm = clamp((target.v - stats.v) / 128 * 0.9, -0.08, 0.08);
  const far = Math.abs(target.y - stats.y) > 40 || Math.abs(target.u - stats.u) > 14 || Math.abs(target.v - stats.v) > 14;
  return { brightness: r3(brightness), saturation: r3(saturation), bm: r3(bm), rm: r3(rm), far };
}

/** The house grade from the ads' look: honey-amber highlights, soft teal-green shadows, natural skin. Light on purpose:
 *  the clips are already generated in this look; this only ties them together. */
export const HOUSE_GRADE = 'colorbalance=rs=-0.015:gs=0.005:bs=0.025:rh=0.025:gh=0.012:bh=-0.02';

/** The ffmpeg filter for one clip (empty string = leave the colour alone). */
export function gradeFilter(cor, { house = true } = {}) {
  const parts = [];
  if (cor && (Math.abs(cor.brightness) > 0.004 || Math.abs(cor.saturation - 1) > 0.01)) parts.push(`eq=brightness=${cor.brightness}:saturation=${cor.saturation}`);
  if (cor && (Math.abs(cor.bm) > 0.004 || Math.abs(cor.rm) > 0.004)) parts.push(`colorbalance=rm=${cor.rm}:bm=${cor.bm}`);
  if (house) parts.push(HOUSE_GRADE);
  return parts.join(',');
}

/**
 * Measure every finished clip and its place's reference still; save the corrections in grade.json and return them.
 * clips: plan clips; files: { clipId: file }; stills: the stills manifest; locations: script locations (id -> set still).
 */
export async function planGrades(project, { plan, script, files, stills }) {
  const file = path.join(fdir(project, 'grade'), 'grade.json');
  const old = readJSON(file, {});
  const setOf = Object.fromEntries((script.locations || []).map(l => [l.id, l.set || `set_${l.id}`]));
  const beatLoc = Object.fromEntries((script.beats || []).map(b => [b.id, b.location]));
  const out = { at: Date.now(), clips: {}, targets: {} };
  for (const c of plan.clips) {
    const f = files[c.id]; if (!f || !fs.existsSync(f)) continue;
    const loc = beatLoc[c.beats?.[0]] || c.location; const setId = setOf[loc];
    const still = stills?.[setId]?.path;
    const key = `${f}:${fs.statSync(f).mtimeMs}`;
    let target = out.targets[setId] || null;
    if (!target && still && fs.existsSync(still)) { target = old.targets?.[setId]?.key === `${still}:${fs.statSync(still).mtimeMs}` ? old.targets[setId] : { ...(await measure(still)), key: `${still}:${fs.statSync(still).mtimeMs}` }; out.targets[setId] = target; }
    const stats = old.clips?.[c.id]?.key === key ? old.clips[c.id].stats : await measure(f);
    const cor = correction(stats, target);
    out.clips[c.id] = { key, place: loc, set: setId, stats, target: target ? { y: target.y, u: target.u, v: target.v, sat: target.sat } : null, correction: cor };
  }
  writeJSON(file, out);
  return out;
}

export const gradeOf = (project, id) => readJSON(path.join(fdir(project, 'grade'), 'grade.json'), {})?.clips?.[id] || null;
