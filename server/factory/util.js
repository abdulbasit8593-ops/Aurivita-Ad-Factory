// Shared helpers for the factory pipeline: folders, Claude with images, Whisper, ffmpeg analysis, text matching.
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { execFile } from 'child_process';
import { fileURLToPath } from 'url';
import ffmpegPath from 'ffmpeg-static';
import { projectDir } from '../lib/store.js';
import { askJSON } from '../lib/claude.js';
import { ffmpeg, probe } from '../lib/ffmpeg.js';
import { log as plog, publish } from '../lib/pipeline.js';

/** Free space on the disk holding the renders, in GB (null if unknown). */
export function diskFreeGB(p = projectDir ? path.dirname(projectDir('x')) : '.') { try { const s = fs.statfsSync(p); return (Number(s.bavail) * Number(s.bsize)) / 1e9; } catch { return null; } }
/** Throws a clear error when the disk is nearly full (2026-12-07: renders and fixes died mid-write at 0 bytes free). */
export const MIN_FREE_GB = 4;
export function needDisk(what) { const g = diskFreeGB(); if (g != null && g < MIN_FREE_GB) throw Object.assign(new Error(`Not enough disk space to ${what}: ${g.toFixed(1)} GB free on the Ad Factory Mac (needs ${MIN_FREE_GB} GB). Ask an admin to free space, then try again.`), { status: 409, code: 'disk_full' }); }

const here = path.dirname(fileURLToPath(import.meta.url));
/** Python on this computer (Windows calls it python, macOS python3). */
export const PYTHON = process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
export { ffmpeg, probe, publish };

/** Section 20 layout, per project: data/renders/<id>/factory/... */
export function fdir(project, sub = '') {
  const d = path.join(projectDir(project.id), 'factory', sub);
  fs.mkdirSync(d, { recursive: true });
  return d;
}
export const spendLogOf = (project) => path.join(fdir(project), 'spend.log');
export const slug = (s) => String(s || 'Ad').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 60) || 'Ad';
export const sha1 = (s) => crypto.createHash('sha1').update(s).digest('hex').slice(0, 16);
export const sleep = (ms) => new Promise(r => setTimeout(r, ms));
export const writeJSON = (file, data) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(data, null, 1)); };
export const readJSON = (file, dflt = null) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return dflt; } };

export function log(project, msg, level = 'info') { plog(project, msg, level); }

/** Run items with a concurrency limit. */
export async function pool(items, limit, fn) {
  const q = items.map((x, i) => [x, i]); const out = new Array(items.length);
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => { while (q.length) { const [x, i] = q.shift(); out[i] = await fn(x, i); } }));
  return out;
}

// ---------------------------------------------------------------- Claude with images
/** A JPEG image block for Claude, downscaled so the request stays small. */
export async function imageBlock(file, maxSide = 900) {
  const tmp = path.join(path.dirname(file), `.claude-${path.basename(file).replace(/\.[^.]+$/, '')}-${maxSide}.jpg`);
  if (!fs.existsSync(tmp) || fs.statSync(tmp).size < 200 || fs.statSync(tmp).mtimeMs < fs.statSync(file).mtimeMs) { // < 200 bytes: cut short (disk full)
    await ffmpeg(['-i', file, '-vf', `scale='min(${maxSide},iw)':'min(${maxSide},ih)':force_original_aspect_ratio=decrease`, '-frames:v', '1', '-q:v', '4', tmp]);
  }
  return { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: fs.readFileSync(tmp).toString('base64') } };
}
export const text = (t) => ({ type: 'text', text: t });
export async function claude(settings, { system, content, schema, maxTokens = 32000, timeoutMin }) {
  const { data } = await askJSON({ settings, system, content, schema, maxTokens, ...(timeoutMin ? { timeoutMin } : {}) });
  return data;
}

// ---------------------------------------------------------------- Whisper (faster-whisper, word timestamps)
export function transcribe(file, { model = 'small.en', prompt = null, condition = true } = {}) {
  const args = [path.join(here, '..', 'py', 'transcribe.py'), file, model];
  if (prompt) args.push('--prompt', prompt.slice(0, 800));
  if (!condition) args.push('--no-condition');
  return new Promise((resolve, reject) => {
    // FFMPEG: transcribe.py decodes the audio with ffmpeg (faster-whisper's own decoder breaks on newer PyAV)
    execFile(PYTHON, args, { maxBuffer: 64 * 1024 * 1024, timeout: 30 * 60 * 1000, env: { ...process.env, FFMPEG: ffmpegPath } }, (err, stdout, stderr) => {
      if (err) return reject(new Error(/No module named .faster_whisper/.test(String(stderr)) ? 'Whisper is not installed on this computer. Run: pip install faster-whisper' : 'Whisper failed: ' + (stderr || err.message).split('\n').slice(-3).join(' ')));
      try { resolve(JSON.parse(stdout)); } catch { reject(new Error('Whisper returned no JSON')); }
    });
  });
}

/** Text and pictures of a PDF brief (pypdf). */
export function pdfExtract(file, outDir = null) {
  const args = [path.join(here, '..', 'py', 'pdfextract.py'), file]; if (outDir) args.push(outDir);
  return new Promise((resolve, reject) => execFile(PYTHON, args, { maxBuffer: 64 * 1024 * 1024, timeout: 5 * 60 * 1000 }, (err, stdout, stderr) => {
    if (err) return reject(new Error('Could not read the PDF: ' + (stderr || err.message).split('\n').slice(-2).join(' ')));
    try { resolve(JSON.parse(stdout)); } catch { reject(new Error('Could not read the PDF')); }
  }));
}

// ---------------------------------------------------------------- ffmpeg analysis (section 12)
function stderrOf(args) {
  return new Promise((resolve) => execFile(ffmpegPath, ['-hide_banner', ...args], { maxBuffer: 64 * 1024 * 1024 }, (_e, _o, err) => resolve(err || '')));
}
export async function blackFrames(file) {
  const s = await stderrOf(['-i', file, '-vf', 'blackdetect=d=0.05:pix_th=0.1', '-an', '-f', 'null', '-']);
  return [...s.matchAll(/black_start:([\d.]+)\s+black_end:([\d.]+)/g)].map(m => [Number(m[1]), Number(m[2])]);
}
export async function silences(file, minDur = 1.2) {
  const s = await stderrOf(['-i', file, '-af', `silencedetect=n=-50dB:d=${minDur}`, '-vn', '-f', 'null', '-']);
  const starts = [...s.matchAll(/silence_start:\s*([\d.]+)/g)].map(m => Number(m[1]));
  const ends = [...s.matchAll(/silence_end:\s*([\d.]+)/g)].map(m => Number(m[1]));
  return starts.map((st, i) => [st, ends[i] ?? null]);
}
export async function shotCuts(file, th = 0.25) {
  const s = await stderrOf(['-i', file, '-vf', `select='gt(scene,${th})',showinfo`, '-an', '-f', 'null', '-']);
  return [...s.matchAll(/pts_time:([\d.]+)/g)].map(m => Number(m[1]));
}
/** Contact sheet: frames at `fps`, tiled cols x rows. Returns [{path, times[]}] (several sheets for long clips). */
export async function contactSheets(file, outBase, { fps = 1.5, w = 180, h = 320, cols = 8, rows = 4, start = 0, duration = null } = {}) {
  const info = await probe(file);
  const len = duration ?? Math.max(0, info.duration - start);
  const per = cols * rows; const n = Math.max(1, Math.floor(len * fps));
  const sheets = [];
  for (let k = 0; k * per < n; k++) {
    const ss = start + (k * per) / fps; const dur = Math.min(per / fps, start + len - ss);
    const out = `${outBase}-${k + 1}.jpg`;
    await ffmpeg(['-ss', ss.toFixed(2), '-t', dur.toFixed(2), '-i', file, '-vf', `fps=${fps},scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h},tile=${cols}x${rows}`, '-frames:v', '1', '-q:v', '4', out]);
    const count = Math.min(per, Math.max(1, Math.floor(dur * fps)));
    sheets.push({ path: out, times: Array.from({ length: count }, (_, i) => Math.round((ss + i / fps) * 100) / 100) });
  }
  return sheets;
}
export async function frameAt(file, t, out) { await ffmpeg(['-ss', Math.max(0, t).toFixed(2), '-i', file, '-frames:v', '1', '-q:v', '2', out]); return out; }

// ---------------------------------------------------------------- text matching (difflib-style)
// accents are folded, not deleted (2026-12-05: 'dimé' became 'dim' and 'después' 'despus', so Spanish lines never
// matched, were reported missing, and the heard words were muted as 'extra speech')
export const normWord = (w) => String(w || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[’']/g, "'").replace(/[^a-z0-9']+/g, '');
// "NAD+" and a heard "N-A-D plus" / "N A D plus" compare as the same words ("nad plus")
export const words = (s) => {
  const raw = String(s || '').replace(/([A-Za-z0-9])\+/g, '$1 plus').replace(/[-\u2010-\u2014]+/g, ' ').split(/\s+/).map(normWord).filter(Boolean);
  const out = [];
  for (let i = 0; i < raw.length; i++) {
    let j = i; while (j < raw.length && /^[a-z]$/.test(raw[j])) j++;
    if (j - i >= 2 && raw.slice(i, j).some(w => w !== 'a' && w !== 'i')) { out.push(raw.slice(i, j).join('')); i = j - 1; } else out.push(raw[i]);
  }
  return out;
};

/** Matching blocks between two token arrays (LCS), like difflib.SequenceMatcher.get_opcodes(). */
export function opcodes(a, b) {
  const n = a.length, m = b.length;
  const dp = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const ops = []; let i = 0, j = 0; let ci = 0, cj = 0;
  const push = (tag, i1, i2, j1, j2) => { if (i1 === i2 && j1 === j2) return; const last = ops[ops.length - 1]; if (last && last[0] === tag && last[2] === i1 && last[4] === j1) { last[2] = i2; last[4] = j2; } else ops.push([tag, i1, i2, j1, j2]); };
  while (i < n && j < m) {
    if (a[i] === b[j]) { if (ci < i || cj < j) push('replace', ci, i, cj, j); push('equal', i, i + 1, j, j + 1); i++; j++; ci = i; cj = j; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) i++; else j++;
  }
  if (ci < n || cj < m) push('replace', ci, n, cj, m);
  return ops.map(([tag, i1, i2, j1, j2]) => [tag === 'replace' && i1 === i2 ? 'insert' : tag === 'replace' && j1 === j2 ? 'delete' : tag, i1, i2, j1, j2]);
}
export function ratio(a, b) {
  if (!a.length && !b.length) return 1;
  const m = opcodes(a, b).filter(o => o[0] === 'equal').reduce((s, o) => s + (o[2] - o[1]), 0);
  return (2 * m) / (a.length + b.length);
}
/** Best-matching transcript span for a scripted line. Returns {i, j, score} over transcript word indices [i, j). */
export function bestSpan(lineWords, trWords, used = new Set()) {
  const L = lineWords.length; if (!L || !trWords.length) return null;
  let best = null;
  for (let len = Math.max(1, Math.floor(L * 0.6)); len <= Math.ceil(L * 1.4) + 1; len++) {
    for (let i = 0; i + len <= trWords.length; i++) {
      let clash = false; for (let k = i; k < i + len; k++) if (used.has(k)) { clash = true; break; }
      if (clash) continue;
      const s = ratio(lineWords, trWords.slice(i, i + len));
      if (!best || s > best.score) best = { i, j: i + len, score: s };
    }
  }
  return best;
}

// ---------------------------------------------------------------- on-screen text detection (macOS Vision, local, free)
const OCR_SRC = path.join(here, '..', 'swift', 'ocr.swift');
const OCR_BIN = path.join(here, '..', 'swift', 'ocr');
let ocrReady = null;
function ocrBinary() {
  if (!ocrReady) ocrReady = new Promise((resolve) => {
    if (fs.existsSync(OCR_BIN) && fs.statSync(OCR_BIN).mtimeMs >= fs.statSync(OCR_SRC).mtimeMs) return resolve(OCR_BIN);
    execFile('swiftc', ['-O', OCR_SRC, '-o', OCR_BIN], { timeout: 5 * 60 * 1000 }, (err) => resolve(err ? null : OCR_BIN));
  });
  return ocrReady;
}

/** Text the picture shows, sampled at `fps`: [{ t, lines: [{ text, conf, x, y, w, h }] }] (boxes 0-1, top-left origin). */
export async function ocrFrames(file, outDir, { fps = 2 } = {}) {
  const bin = await ocrBinary(); if (!bin) return null;
  fs.rmSync(outDir, { recursive: true, force: true }); fs.mkdirSync(outDir, { recursive: true });
  await ffmpeg(['-i', file, '-vf', `fps=${fps},scale=540:-2`, '-q:v', '3', path.join(outDir, 'f%04d.jpg')]);
  const frames = fs.readdirSync(outDir).filter(f => f.endsWith('.jpg')).sort();
  if (!frames.length) return [];
  const out = await new Promise((resolve) => execFile(bin, frames.map(f => path.join(outDir, f)), { maxBuffer: 32 * 1024 * 1024, timeout: 5 * 60 * 1000 }, (err, stdout) => resolve(err ? '' : stdout)));
  const res = out.split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean)
    .map(r => ({ t: Math.round(((parseInt(path.basename(r.file).slice(1), 10) - 1) / fps + 0.5 / fps) * 100) / 100, lines: r.lines || [] }));
  fs.rmSync(outDir, { recursive: true, force: true });
  return res;
}

/**
 * Burned-in subtitles: text over the picture that repeats the clip's own dialogue, seen on 2+ sampled frames.
 * (Labels, signs and screens don't echo the spoken lines, so they are not counted.)
 * Returns [{ start, end, text }].
 */
export function subtitleSpans(frames, dialogue, { ignore = [] } = {}) {
  const said = new Set(words(dialogue.join(' ')).filter(w => w.length >= 2));
  const skip = (t) => ignore.some(re => re.test(t));
  const hits = [];
  for (const f of frames || []) {
    const sub = f.lines.filter(l => {
      if (l.conf < 0.4 || skip(l.text)) return false;
      const ws = words(l.text).filter(w => w.length >= 2); if (!ws.length) return false;
      const echo = ws.filter(w => said.has(w)).length / ws.length >= 0.6;
      if (ws.length >= 2) return echo;
      // a single spoken word, centred in the lower two thirds like a subtitle ("Travis", "babe.")
      const cx = l.x + l.w / 2;
      return echo && ws[0].length >= 3 && Math.abs(cx - 0.5) < 0.15 && l.y > 0.3 && l.y < 0.9;
    });
    if (sub.length) hits.push({ t: f.t, text: sub.map(l => l.text).join(' / ') });
  }
  const spans = []; const step = frames?.length > 1 ? frames[1].t - frames[0].t : 0.5;
  for (const h of hits) { const last = spans[spans.length - 1]; if (last && h.t - last.end <= step * 2.1) { last.end = h.t; last.n++; } else spans.push({ start: h.t, end: h.t, text: h.text, n: 1 }); }
  return spans.filter(s => s.n >= 2).map(s => ({ start: Math.max(0, s.start - step / 2), end: s.end + step / 2, text: s.text }));
}

/** Spans where the picture stops moving (a stalled generation): [[start, end]]. */
export async function frozenFrames(file, minDur = 0.7) {
  const s = await stderrOf(['-i', file, '-vf', `freezedetect=n=0.002:d=${minDur}`, '-an', '-f', 'null', '-']);
  const st = [...s.matchAll(/freeze_start:\s*([\d.]+)/g)].map(m => Number(m[1]));
  const en = [...s.matchAll(/freeze_end:\s*([\d.]+)/g)].map(m => Number(m[1]));
  const D = st.length > en.length ? (await probe(file)).duration : null;
  return st.map((a, i) => [Math.round(a * 100) / 100, Math.round((en[i] ?? D) * 100) / 100]);
}
