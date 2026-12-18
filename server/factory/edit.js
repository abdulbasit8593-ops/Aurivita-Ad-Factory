// Stages 9-10 (sections 13-14): apply each clip's fixes (cut / freeze / blur / mute with background fill /
// replace a shot), normalize picture (720x1280, 24 fps) and loudness (-16 LUFS), cache, join, set -14 LUFS.
import fs from 'fs';
import path from 'path';
import { execFile } from 'child_process';
import ffmpegPath from 'ffmpeg-static';
import { fdir, ffmpeg, probe, sha1, readJSON, blackFrames, silences, writeJSON } from './util.js';

const N = 'scale=720:1280:force_original_aspect_ratio=increase,crop=720:1280,fps=24,format=yuv420p,setsar=1';
import { gradeOf, gradeFilter } from './grade.js';
const ACLIP = 'aresample=48000,loudnorm=I=-16:TP=-1.5:LRA=11,aresample=48000,aformat=channel_layouts=stereo';
const r2 = (x) => Math.round(x * 1000) / 1000;
const even = (x) => Math.max(2, Math.round(x / 2) * 2);

/** Longest stretch without speech, used to fill muted words with the clip's own background sound. */
function backgroundWindow(transcript, duration) {
  const ws = (transcript?.words || []).slice().sort((a, b) => a.start - b.start);
  let best = [0, 0]; let t = 0;
  for (const w of ws) { if (w.start - t > best[1] - best[0]) best = [t, w.start]; t = Math.max(t, w.end); }
  if (duration - t > best[1] - best[0]) best = [t, duration];
  return { start: best[0] + 0.05, len: Math.max(0, best[1] - best[0] - 0.1) };
}

const overlaps = (a, b, spans, pad = 0.05) => spans.some(([s, e]) => a < e + pad && b > s - pad);

/**
 * Edit fixes that can't glitch: a freeze over speech (the face stops while the voice runs on) or a silent
 * replacement shot over a line (lip sync lost) is dropped; a freeze over silence becomes a cut.
 */
export function safeFixes(fx = {}, speech = []) {
  const out = { ...fx, freeze: [], replace: [], notes: [...(fx.notes || [])] };
  const cuts = [];
  for (const f of fx.freeze || []) {
    if (overlaps(f.t0, f.t1, speech)) out.notes.push(`${r2(f.t0)}s freeze dropped (it ran over speech)`);
    else cuts.push([f.t0, f.t1]);
  }
  for (const r of fx.replace || []) {
    if (!r.voiceover && overlaps(r.t0, r.t1, speech)) out.notes.push(`${r2(r.t0)}s replacement shot dropped (it covered a spoken line)`);
    else out.replace.push(r);
  }
  if (cuts.length) out.cutRanges = [...(fx.cutRanges || []), ...cuts];
  return out;
}

/** Spoken word spans of a clip (muted words don't count: they are silence in the edit). */
export function speechSpans(transcript, mutes = []) {
  return (transcript?.words || []).filter(w => /[a-z0-9]/i.test(w.word || '') && !overlaps(w.start, w.end, mutes, 0)).map(w => [w.start, w.end]).sort((a, b) => a[0] - b[0]);
}

/**
 * Dead air out (section 14): cut the silence the video model added BEYOND the shot list. Planned silent
 * beats (an action before a line, a reaction after it) are story and keep their planned length plus a
 * little slack; extra lead-in is cut from the clip's start, extra tail from its end (both invisible), and
 * an over-long pause between lines is cut on a shot cut inside it when there is one. Without a shot list,
 * modest defaults apply. Clips with no speech are left alone.
 * planned: { lead, tail, gaps: [{ a, b, planned }] } in seconds (null = unknown).
 */
export function speechKeep(speech, D, cuts = [], kind = 'drama', planned = {}) {
  if (!speech.length) return null;
  const visual = /montage|mechanism|product|offer/.test(kind || '');
  const num = (x) => (x == null || Number.isNaN(Number(x)) ? null : Number(x));
  const allowLead = num(planned.lead) != null ? num(planned.lead) + 0.7 : (visual ? 2.5 : 1.5);
  const allowTail = num(planned.tail) != null ? num(planned.tail) + 0.5 : (visual ? 1.5 : 1.0);
  const allowGap = (a, b) => { const g = (planned.gaps || []).find(x => Math.abs(x.a - a) < 0.7 && Math.abs(x.b - b) < 0.7 && x.planned != null); return g ? Math.max(1.0, g.planned + 0.6) : 1.2; };
  const first = speech[0][0], last = Math.max(...speech.map(s => s[1]));
  const snap = (x, lo, hi) => { const c = cuts.filter(v => v >= lo && v <= hi).sort((p, q) => Math.abs(p - x) - Math.abs(q - x))[0]; return c ?? x; };
  let start = first - allowLead; start = start < 0.4 ? 0 : snap(start, start - 0.6, Math.min(start + 0.6, first - 0.4));
  let end = last + allowTail; end = D - end < 0.4 ? D : snap(end, Math.max(last + 0.4, end - 0.6), end + 0.6);
  const keep = []; let t = start; let reach = speech[0][1];
  for (let i = 0; i < speech.length - 1; i++) {
    reach = Math.max(reach, speech[i][1]); const a = reach, b = speech[i + 1][0];
    const allow = allowGap(a, b);
    if (b - a <= allow + 0.3) continue;
    const r = (b - a) - allow;
    const c = cuts.filter(x => x > a + 0.15 && x < b - 0.15).sort((x, y) => Math.abs(x - (a + b) / 2) - Math.abs(y - (a + b) / 2))[0];
    let x0, x1; // remove [x0, x1]: on a shot cut when there is one, else from the middle of the pause
    if (c != null && c - r >= a + 0.2) { x0 = c - r; x1 = c; } else if (c != null && c + r <= b - 0.2) { x0 = c; x1 = c + r; }
    else { const k = (b - a - r) / 2; x0 = a + k; x1 = b - k; }
    keep.push([t, x0]); t = x1;
  }
  keep.push([t, end]);
  const k = keep.filter(([a, b]) => b - a > 0.05).map(([a, b]) => [r2(a), r2(b)]);
  const kept = k.reduce((s, [a, b]) => s + b - a, 0);
  return D - kept < 0.4 ? null : k; // nothing worth trimming
}

/** Intersection of two keep lists (null = keep everything). */
function intersect(a, b) {
  if (!a) return b; if (!b) return a;
  const out = [];
  for (const [s1, e1] of a) for (const [s2, e2] of b) { const s = Math.max(s1, s2), e = Math.min(e1, e2); if (e - s > 0.05) out.push([s, e]); }
  return out.sort((x, y) => x[0] - y[0]);
}
const complement = (cuts, D) => { const keep = []; let t = 0; for (const [a, b] of cuts.slice().sort((x, y) => x[0] - y[0])) { if (a - t > 0.05) keep.push([t, a]); t = Math.max(t, b); } if (D - t > 0.05) keep.push([t, D]); return keep; };

/** Decodes the whole file; false if ffmpeg reports damaged video (e.g. a file two jobs wrote at once). */
function decodesCleanly(file) {
  return new Promise((resolve) => execFile(ffmpegPath, ['-hide_banner', '-v', 'error', '-i', file, '-f', 'null', '-'],
    { maxBuffer: 16 * 1024 * 1024 }, (err, _o, stderr) => resolve(!err && !/Invalid NAL|missing picture|corrupt|error while decoding|Invalid data/i.test(stderr || ''))));
}

// One normalize at a time per clip file. The progress preview (rough cut) and the final assembly both
// normalize the same clips; run together they wrote norm/<id>.mp4 at the same moment and corrupted it,
// and the join then stopped at that clip (He Punched The Neighbor, 2026-11-30: 65 s of a 5 min ad).
const normalizing = new Map();
export function normalizeClip(project, id, ...rest) {
  const out = path.join(fdir(project, 'norm'), `${id}.mp4`);
  const job = (normalizing.get(out) || Promise.resolve()).catch(() => {}).then(() => normalizeClipNow(project, id, ...rest));
  normalizing.set(out, job);
  job.then(() => {}, () => {}).finally(() => { if (normalizing.get(out) === job) normalizing.delete(out); });
  return job;
}

async function normalizeClipNow(project, id, src, fx0 = {}, transcript = null, { cuts = [], kind = 'drama', planned = {}, wordless = false } = {}) {
  if (fx0?.drop) return null; // removed from the cut in review
  const speed = Math.min(2, Math.max(0.5, (Number(fx0?.speed) || 1) * (Number(project.factory?.speed) || 1)));
  const dir = fdir(project, 'norm');
  const out = path.join(dir, `${id}.mp4`);
  const st = fs.statSync(src);
  // colour: matched to the reference still of its place (grade.json), then the light house grade
  const gf = gradeFilter(gradeOf(project, id)?.correction, { house: project.factory?.houseGrade !== false });
  const key = sha1(JSON.stringify({ gf, src, m: st.mtimeMs, s: st.size, fx: fx0, w: (transcript?.words || []).map(w => [w.start, w.end]), cuts, kind, planned, v: 4, ...(wordless ? { wordless } : {}), ...(speed !== 1 ? { speed } : {}) }));
  const cached = fs.existsSync(out) ? readJSON(`${out}.key`) : null;
  if (cached?.key === key) {
    if (cached.ok) return out;
    if (await decodesCleanly(out)) { writeJSON(`${out}.key`, { ...cached, ok: true }); return out; }
    // damaged cached copy (written before this check existed): rebuild it from the original clip
  }
  fs.rmSync(`${out}.key`, { force: true });
  const info = await probe(src);
  const W = info.width, H = info.height, D = info.duration;
  const speech = speechSpans(transcript, fx0.mute || []);
  const fx = safeFixes(fx0, speechSpans(transcript));
  // final keep ranges: QC cuts, freezes turned into cuts, and dead air trimmed by word times
  let keepAll = fx.keep || null;
  if (fx.cutRanges?.length) keepAll = intersect(keepAll, complement(fx.cutRanges, D));
  // a clip with no scripted lines is pure picture: never trim it for "dead air" (whisper can mishear a word or two
  // in music or room tone, and the trim then cut a 14 s montage down to 2 s)
  // a reviewer asked to cut blank space here: start 0.3 s before the first word (the visual tail is kept)
  if (!wordless) keepAll = intersect(keepAll, fx0?.tight ? speechKeep(speech, D, cuts, kind, { ...planned, lead: -0.4 }) : speechKeep(speech, D, cuts, kind, planned));
  const replaces = (fx.replace || []).filter(r => r.video && fs.existsSync(r.video));
  // a replacement shot is planned picture: never trim it away as dead air
  if (keepAll && replaces.length) { keepAll = [...keepAll, ...replaces.map(r => [Math.max(0, r.t0), Math.min(D, r.t1)])].sort((x, y) => x[0] - y[0]).reduce((acc, [a, b]) => { const l = acc.at(-1); if (l && a <= l[1] + 0.05) l[1] = Math.max(l[1], b); else acc.push([a, b]); return acc; }, []); }
  fx.keep = keepAll;
  const freezes = fx.freeze || []; const blurs = fx.blur || []; const mutes = fx.mute || [];
  const inputs = ['-i', src]; replaces.forEach(r => inputs.push('-i', r.video));
  const g = [];
  // video
  g.push(`[0:v]split=${1 + freezes.length}[v0]${freezes.map((_, k) => `[fsrc${k}]`).join('')}`);
  let v = '[v0]';
  replaces.forEach((r, k) => {
    g.push(`[${k + 1}:v]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},setpts=PTS-STARTPTS+${r2(r.t0)}/TB[rp${k}]`);
    g.push(`${v}[rp${k}]overlay=enable='between(t,${r2(r.t0)},${r2(r.t1)})':eof_action=pass[vr${k}]`); v = `[vr${k}]`;
  });
  freezes.forEach((f, k) => {
    g.push(`[fsrc${k}]trim=start=${r2(f.from)}:duration=0.05,setpts=PTS-STARTPTS,tpad=stop_mode=clone:stop_duration=${r2(f.t1 - f.t0 + 0.2)},setpts=PTS+${r2(f.t0)}/TB[fz${k}]`);
    g.push(`${v}[fz${k}]overlay=enable='between(t,${r2(f.t0)},${r2(f.t1)})':eof_action=pass[vf${k}]`); v = `[vf${k}]`;
  });
  blurs.filter(b => b.w * W >= 16 && b.h * H >= 16).forEach((b, k) => {
    const x = Math.min(even(b.x * W), W - 16), y = Math.min(even(b.y * H), H - 16), w = Math.max(16, Math.min(even(b.w * W), W - x)), h = Math.max(16, Math.min(even(b.h * H), H - y));
    g.push(`${v}split[bm${k}][bc${k}]`, `[bc${k}]crop=${w}:${h}:${x}:${y},boxblur=18:3[bb${k}]`, `[bm${k}][bb${k}]overlay=${x}:${y}:enable='between(t,${r2(b.t0)},${r2(b.t1)})'[vb${k}]`); v = `[vb${k}]`;
  });
  // audio: mute only the word spans, fill each with the clip's own background sound (0.1 s fades)
  let a;
  if (!info.hasAudio) { g.push(`anullsrc=r=48000:cl=stereo,atrim=0:${r2(D)}[a0]`); a = '[a0]'; }
  else if (!mutes.length) a = '[0:a]';
  else {
    const bg = backgroundWindow(transcript, D);
    const fills = bg.len > 0.2 ? mutes : [];
    g.push(`[0:a]asplit=${1 + fills.length}[am0]${fills.map((_, k) => `[afs${k}]`).join('')}`);
    g.push(`[am0]volume=enable='${mutes.map(([s, e]) => `between(t,${r2(s)},${r2(e)})`).join('+')}':volume=0[amu]`);
    fills.forEach(([s, e], k) => {
      const L = Math.min(e - s, bg.len); const ms = Math.round(s * 1000);
      g.push(`[afs${k}]atrim=${r2(bg.start)}:${r2(bg.start + L)},asetpts=PTS-STARTPTS,afade=t=in:d=0.1,afade=t=out:st=${r2(Math.max(0, L - 0.1))}:d=0.1,adelay=${ms}|${ms}[afl${k}]`);
    });
    if (fills.length) { g.push(`[amu]${fills.map((_, k) => `[afl${k}]`).join('')}amix=inputs=${1 + fills.length}:normalize=0:duration=first[amx]`); a = '[amx]'; } else a = '[amu]';
  }
  // keep ranges (cut bad shots), then normalize
  const keep = (fx.keep || []).filter(([s, e]) => e - s > 0.05);
  if (keep.length) {
    g.push(`${v}split=${keep.length}${keep.map((_, k) => `[kv${k}]`).join('')}`, `${a}asplit=${keep.length}${keep.map((_, k) => `[ka${k}]`).join('')}`);
    keep.forEach(([s, e], k) => g.push(`[kv${k}]trim=${r2(s)}:${r2(e)},setpts=PTS-STARTPTS[kvt${k}]`, `[ka${k}]atrim=${r2(s)}:${r2(e)},asetpts=PTS-STARTPTS[kat${k}]`));
    g.push(`${keep.map((_, k) => `[kvt${k}][kat${k}]`).join('')}concat=n=${keep.length}:v=1:a=1[vk][ak]`); v = '[vk]'; a = '[ak]';
  }
  if (speed !== 1) { g.push(`${v}setpts=PTS/${speed}[vsp]`, `${a}atempo=${speed}[asp]`); v = '[vsp]'; a = '[asp]'; }
  g.push(`${v}${gf ? `${gf},` : ''}${N}[vout]`, `${a}${ACLIP}[aout]`);
  const tmp = path.join(dir, `${id}.tmp.mp4`); // write aside, check, then swap in: a half-written file is never used
  await ffmpeg([...inputs, '-filter_complex', g.join(';'), '-map', '[vout]', '-map', '[aout]', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-r', '24', '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2', '-movflags', '+faststart', tmp]);
  if (!(await decodesCleanly(tmp))) { fs.rmSync(tmp, { force: true }); throw new Error(`${id}: the edited clip came out damaged`); }
  fs.renameSync(tmp, out);
  writeJSON(`${out}.key`, { key, d: (await probe(out)).duration, keep: keepAll || null, speed, notes: fx.notes.slice(-6), ok: true });
  return out;
}

/** Join normalized clips (concat demuxer, stream copy), then set the final loudness to -14 LUFS. */
export async function joinClips(project, files, outFile) {
  const dir = fdir(project, 'out');
  const list = path.join(dir, `${path.basename(outFile, '.mp4')}.txt`);
  fs.writeFileSync(list, files.map(f => `file '${f.replace(/'/g, "'\\''")}'`).join('\n'));
  const raw = outFile.replace(/\.mp4$/, '.raw.mp4');
  await ffmpeg(['-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', raw]);
  // Single-pass loudnorm lands about 1 LU under its target, and the AAC encode then pushes sharp sounds (crowd roars, impacts)
  // about 2 dB over the limit (Ad 15: +1.0 dBTP). So: +1 dB, then an oversampled limiter at -2.5 dBFS. Ad 15 measured
  // -14.5 LUFS and -1.7 dBTP after the encode with this chain. latency=1 keeps the audio in sync with the picture.
  const FINAL_AF = 'loudnorm=I=-14:TP=-1.5:LRA=11,volume=1dB,aresample=192000,alimiter=limit=0.75:attack=3:release=60:level=false:asc=1:latency=1,aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo';
  await ffmpeg(['-i', raw, '-c:v', 'copy', '-af', FINAL_AF, '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2', '-movflags', '+faststart', outFile]);
  fs.rmSync(raw, { force: true });
  const info = await probe(outFile);
  // a damaged clip makes the join stop early without an error: compare with what the clips add up to
  let expected = 0; for (const f of files) expected += readJSON(`${f}.key`)?.d || (await probe(f)).duration;
  if (info.duration < expected - 1.5) throw new Error(`the joined video is ${Math.round(info.duration)} s but its clips add up to ${Math.round(expected)} s (a clip file is damaged); nothing was delivered`);
  return { path: outFile, duration: Math.round(info.duration * 100) / 100 };
}

/** Final checks on a joined file: black frames and long silences. */
export async function finalChecks(file) {
  return { black: await blackFrames(file), silences: (await silences(file, 1.2)) };
}
