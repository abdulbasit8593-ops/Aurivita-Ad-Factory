// Stage 11 (section 15): captions timed from the FINISHED ad's own audio, burned in with ASS.
import fs from 'fs';
import path from 'path';
import { transcribe, writeJSON, ffmpeg, opcodes } from './util.js';
import { lineIndex } from './planner.js';

const WIN = process.platform === 'win32';
const FONT_DIR = WIN ? 'C:/Windows/Fonts' : '/System/Library/Fonts/Supplemental';
const FONT = WIN || fs.existsSync(path.join(FONT_DIR, 'Arial Bold.ttf')) ? 'Arial' : 'Helvetica';
const MONO = WIN || fs.existsSync(path.join(FONT_DIR, 'Courier New Bold.ttf')) ? 'Courier New' : 'Courier';
/** A path inside an ffmpeg filter: forward slashes, colons escaped (Windows drive letters). */
// quoted AND colon-escaped: ffmpeg reads a filter in two passes, and on Windows the drive colon (D:) split the path
// into options when it was only escaped (e.g. 'Unable to parse option value "/workspace/...ass" as image size')
const filterPath = (p) => String(p).split('\\').join('/').replace(/:/g, '\\:');

const key = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '');

/** Steps 2-3: rejoin split tokens and fix late word starts. */
function cleanTokens(ws) {
  const out = [];
  for (const w of ws) {
    const t = w.word.trim(); if (!t) continue;
    const prev = out[out.length - 1];
    if (prev && /^['.,%\-]/.test(t) && w.start - prev.end <= 0.3) { prev.word += t; prev.end = w.end; continue; }
    out.push({ word: t, start: w.start, end: w.end });
  }
  for (const w of out) {
    const letters = w.word.replace(/[^\p{L}\p{N}]/gu, '').length;
    const expected = 0.07 * letters + 0.12;
    if (w.end - w.start > expected + 0.35) w.start = Math.round((w.end - expected) * 100) / 100;
  }
  return out;
}

/** Script words of the given lines (or the whole script), in order: display text + match key. */
function scriptWords(script, lineIds = null) {
  const idx = lineIndex(script);
  const ids = lineIds?.length ? lineIds : Object.keys(idx);
  return ids.flatMap(id => String(idx[id]?.text || '').split(/\s+/).filter(Boolean).map(w => ({ w, k: key(w) })).filter(x => x.k));
}

/**
 * Steps 5-6: captions show the SCRIPT, word for word, in the script's language; the heard words only give
 * the timing (2026-12-07: Spanish ads were captioned in English because the English speech model writes
 * Spanish audio as English-sounding words, and unmatched heard words used to be shown as heard).
 * - A script word the speaker said (same word heard) keeps that word's own spoken time.
 * - Script words between two such anchors are spread over the speech heard between them, by length,
 *   skipping pauses, so they follow the mouth even when the model misheard every word.
 * - With no speech heard between anchors, they share the gap (each at most 0.6 s), next to the speech.
 * - Heard words that are not in the script get no caption. A clip with no speech gets no captions.
 * Returns the caption words; .matched = how many heard words matched the script exactly.
 */
function alignToScript(toks0, sw, dur = null) {
  if (!sw.length) { const r = toks0.slice(); r.matched = 0; return r; }
  const toks = dropLoops(toks0);
  if (!toks.length) { const r = []; r.matched = 0; return r; }
  // anchors: same word heard and scripted; a short word (de, la, el) only counts inside a run of matches,
  // so a misheard or looping transcript can't pin the script to the wrong moment
  const eq = [];
  for (const [tag, i1, i2, j1] of opcodes(toks.map(t => key(t.word)), sw.map(w => w.k))) if (tag === 'equal') eq.push([i1, i2, j1]);
  const anchors = [];
  for (const [i1, i2, j1] of eq) for (let k = 0; k < i2 - i1; k++) if (i2 - i1 >= 2 || sw[j1 + k].k.length >= 4) anchors.push([i1 + k, j1 + k]);
  const out = [];
  const even = (words, from, to) => { const n = words.length; const d = Math.max(0.12, (to - from) / n); words.forEach((w, k) => out.push({ word: w.w, start: from + d * k, end: from + d * (k + 1), sc: true })); };
  const place = (words, heard, from, to) => {
    if (!words.length) return;
    const W = words.reduce((a, w) => a + Math.max(2, w.w.length), 0);
    const segs = heard.map(h => [h.start, Math.max(h.end, h.start + 0.08)]);
    const talk = segs.reduce((a, [x, y]) => a + (y - x), 0);
    if (segs.length && talk >= W * 0.03) { // enough speech heard: follow it, by word length, skipping pauses
      const at = (f) => { let left = f * talk; for (const [x, y] of segs) { if (left <= y - x + 1e-9) return x + left; left -= y - x; } return segs.at(-1)[1]; };
      let c = 0; for (const w of words) { const a0 = at(c / W); c += Math.max(2, w.w.length); out.push({ word: w.w, start: a0, end: Math.max(at(c / W), a0 + 0.05), sc: true }); }
      return;
    }
    // too little speech heard for these words (misheard or lost by the speech model): use the whole stretch
    const lo = from ?? (segs.length ? segs[0][0] : null), hi = to ?? (segs.length ? Math.max(segs.at(-1)[1], dur ?? 0) : dur);
    if (lo != null && hi != null && hi - lo >= words.length * 0.12) return even(words, lo, hi);
    if (lo == null && hi == null) return;
    const d = 0.4, n = words.length;
    even(words, lo != null ? lo : Math.max(0, hi - d * n), lo != null ? lo + d * n : hi);
  };
  let pi = -1, pj = -1;
  for (const [i, j] of [...anchors, [toks.length, sw.length]]) {
    const words = sw.slice(pj + 1, j); const heard = toks.slice(pi + 1, i);
    const from = pi >= 0 ? toks[pi].end : null; const to = i < toks.length ? toks[i].start : null;
    place(words, heard, from, to);
    if (i < toks.length) out.push({ ...toks[i], word: sw[j].w, sc: true });
    pi = i; pj = j;
  }
  for (let k = 1; k < out.length; k++) if (out[k].start < out[k - 1].start) out[k] = { ...out[k], start: out[k - 1].start, end: Math.max(out[k].end, out[k - 1].start + 0.05) };
  const r = snapStrays(out); r.matched = anchors.length; return r;
}

/** Speech models sometimes loop ("la reo de la reo de la reo ..."): keep the first pass of a repeated phrase. */
function dropLoops(toks) {
  const k = toks.map(t => key(t.word)); const drop = new Set();
  for (let n = 1; n <= 4; n++) for (let i = 0; i + 2 * n <= k.length; i++) {
    let reps = 1; while (i + (reps + 1) * n <= k.length && k.slice(i + reps * n, i + (reps + 1) * n).join(' ') === k.slice(i, i + n).join(' ')) reps++;
    if (reps >= 3) { for (let x = i + n; x < i + reps * n; x++) drop.add(x); i += reps * n - 1; }
  }
  return toks.filter((_, i) => !drop.has(i));
}

/**
 * Whisper often pins a word that sits before a pause onto the end of the previous word ("...seconds. get"
 * then 4 s of silence, then "your own"), so its caption flashes up seconds early. A script word with no
 * punctuation after it runs straight into the next word, so when it sits over 1.5 s before that word it is
 * moved up against it.
 */
function snapStrays(toks) {
  for (let i = toks.length - 2; i >= 0; i--) {
    const t = toks[i], n = toks[i + 1];
    if (!t.sc || /[.,!?;:…\-—–"”)]$/.test(t.word)) continue;
    if (n.start - t.end <= 1.5) continue;
    const d = Math.min(0.45, Math.max(0.15, t.end - t.start));
    toks[i] = { ...t, start: Math.max(t.end, n.start - 0.03 - d), end: n.start - 0.03 };
  }
  return toks.map(({ sc, ...t }) => t);
}

/** Word timings of one clip as it sits in the cut (cached next to the normalized clip). */
async function clipWords(settings, seg, prompt) {
  const st = fs.statSync(seg.path); const model = settings.whisperModel || 'small.en';
  const sig = `${st.size}:${Math.round(st.mtimeMs)}:${model}`;
  const cache = `${seg.path}.words.json`;
  try { const c = JSON.parse(fs.readFileSync(cache, 'utf8')); if (c.sig === sig) return c.tr; } catch {}
  const tr = await transcribe(seg.path, { model, prompt, condition: false });
  writeJSON(cache, { sig, tr });
  return tr;
}

/** Steps 7-9: sentences, caption chunks, display times. */
function buildCaptions(tokens, drop = []) {
  const toks = tokens.filter(t => !drop.some(([a, b]) => t.start >= a - 0.05 && t.end <= b + 0.05));
  const sentences = []; let cur = [];
  toks.forEach((t, i) => {
    cur.push(t);
    const nxt = toks[i + 1];
    const gap = nxt ? nxt.start - t.end : 9;
    const end = /[.?!]["”]?$/.test(t.word) && !(/\.\.\.$/.test(t.word) && gap < 0.3);
    if (end || gap > 0.6) { sentences.push(cur); cur = []; }
  });
  if (cur.length) sentences.push(cur);
  const caps = [];
  sentences.forEach((s, si) => {
    // capitalize the first word only after a sentence end
    const prevEnd = si === 0 || /[.?!]["”]?$/.test(sentences[si - 1].at(-1).word);
    if (prevEnd && s[0]) s[0] = { ...s[0], word: s[0].word.charAt(0).toUpperCase() + s[0].word.slice(1) };
    if (s.length <= 7) { caps.push(s); return; }
    const parts = Math.ceil(s.length / 6); let i = 0;
    for (let p = 0; p < parts; p++) {
      const remain = s.length - i; const target = Math.round(remain / (parts - p));
      let cut = i + target;
      for (let d = -2; d <= 2; d++) { const k = i + target + d; if (k > i && k < s.length && /,$/.test(s[k - 1].word)) { cut = k; break; } }
      if (p === parts - 1) cut = s.length;
      caps.push(s.slice(i, cut)); i = cut;
    }
  });
  const out = caps.filter(c => c.length).map(c => ({ start: c[0].start, end: c.at(-1).end + 0.35, text: c.map(t => t.word).join(' ') }));
  out.forEach((c, i) => {
    const nxt = out[i + 1];
    if (nxt && c.end > nxt.start - 0.02) c.end = nxt.start - 0.02;
    if (c.end - c.start < 0.6) c.end = Math.min(nxt ? nxt.start - 0.02 : c.start + 0.6, c.start + 0.6);
  });
  return out.filter(c => c.end - c.start >= 0.25);
}

const assTime = (s) => { const cs = Math.max(0, Math.round(s * 100)); const h = Math.floor(cs / 360000), m = Math.floor((cs % 360000) / 6000), x = Math.floor((cs % 6000) / 100), c = cs % 100; return `${h}:${String(m).padStart(2, '0')}:${String(x).padStart(2, '0')}.${String(c).padStart(2, '0')}`; };
function writeAss(caps, file, overlays = [], W = 720, H = 1280) {
  const size = Math.round(H * 0.042); const card = Math.round(H * 0.05);
  const clean = (t) => String(t).replace(/[{}]/g, '').replace(/\n/g, '\\N');
  const head = `[Script Info]\nScriptType: v4.00+\nPlayResX: ${W}\nPlayResY: ${H}\nWrapStyle: 0\nScaledBorderAndShadow: yes\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\n`
    + `Style: Default,${FONT},${size},&H00FFFFFF,&H00FFFFFF,&H00000000,&H64000000,-1,0,0,0,100,100,0,0,1,${Math.round(size * 0.12)},0,2,${Math.round(W * 0.08)},${Math.round(W * 0.08)},${Math.round(H * 0.24)},1\n`
    + `Style: Card,${FONT},${card},&H00FFFFFF,&H00FFFFFF,&H00000000,&H64000000,-1,0,0,0,100,100,2,0,1,${Math.round(card * 0.1)},0,8,${Math.round(W * 0.08)},${Math.round(W * 0.08)},${Math.round(H * 0.13)},1\n`
    + `Style: Typewriter,${MONO},${card},&H00FFFFFF,&H00FFFFFF,&H00000000,&H64000000,-1,0,0,0,100,100,1,0,1,${Math.round(card * 0.1)},0,8,${Math.round(W * 0.08)},${Math.round(W * 0.08)},${Math.round(H * 0.13)},1\n`
    + `\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n`;
  const typed = (t, dur) => { // letters appear one by one over the first ~40% of the card
    const chars = [...t]; const step = Math.max(2, Math.min(8, Math.round((dur * 40) / Math.max(1, chars.length))));
    return chars.map((ch, i) => i ? `{\\alpha&HFF&\\t(${i * step * 10},${i * step * 10 + 1},\\alpha&H00&)}${ch}` : ch).join('');
  };
  const cardLines = overlays.map(o => { const tw = o.style === 'typewriter'; const t = clean(o.text); return `Dialogue: 1,${assTime(o.start)},${assTime(o.end)},${tw ? 'Typewriter' : 'Card'},,0,0,0,,{\\fad(120,200)}${tw ? typed(t, o.end - o.start) : t}`; });
  fs.writeFileSync(file, head + [...caps.map(c => `Dialogue: 0,${assTime(c.start)},${assTime(c.end)},Default,,0,0,0,,${clean(c.text)}`), ...cardLines].join('\n') + '\n');
}

/**
 * Caption a finished ad. drop: [[a,b]] ranges to leave uncaptioned (muted words, crowd noise, music).
 * segments: [{ id, path, offset, duration, lineIds }] = the normalized clips in the cut, in order. Each clip
 * is transcribed on its own (short audio keeps Whisper's word times tight; one long pass drifted by seconds)
 * and matched to its own script lines. overlays: [{ text, start, end, style }] on-screen text cards from the
 * script (week markers etc.), drawn by us at the top of the frame instead of by the video model.
 * Returns { captioned, ass, captions, verify }.
 */
export async function captionVideo(project, settings, script, file, { drop = [], segments = null, overlays = [] } = {}) {
  const base = file.replace(/\.mp4$/, '');
  const names = `${script.cast.map(c => c.name).join(', ')}. ${script.product?.name || ''}.`;
  let toks = []; let heard = 0; let matched = 0;
  const count = (raw, aligned) => { heard += raw.length; matched += aligned.matched || 0; };
  const spoken = []; // what was actually heard (for dead air), apart from the script-timed captions
  if (segments?.length) {
    for (const seg of segments) {
      const tr = await clipWords(settings, seg, names);
      const raw = cleanTokens(tr.words); const sw = scriptWords(script, seg.lineIds);
      const al = alignToScript(raw, sw, seg.duration); count(raw, al);
      for (const t of raw) if (t.start < seg.duration - 0.05) spoken.push({ start: t.start + seg.offset, end: Math.min(t.end, seg.duration) + seg.offset });
      for (const t of al) if (t.start < seg.duration - 0.05) toks.push({ ...t, start: t.start + seg.offset, end: Math.min(t.end, seg.duration) + seg.offset });
    }
    writeJSON(`${base}.transcript.json`, { segments: segments.map(s => ({ id: s.id, offset: s.offset, duration: s.duration })), words: toks });
  } else {
    const tr = await transcribe(file, { model: settings.whisperModel || 'small.en', prompt: names, condition: false });
    writeJSON(`${base}.transcript.json`, tr);
    const raw = cleanTokens(tr.words); const sw = scriptWords(script);
    toks = alignToScript(raw, sw); count(raw, toks);
  }
  const caps = buildCaptions(toks, drop);
  // dead air left in the cut: no speech for over 2.5 s inside clips that have lines
  const deadAir = [];
  if (segments?.length) for (const seg of segments.filter(x => x.lineIds?.length)) {
    const ws = spoken.filter(t => t.start >= seg.offset - 0.01 && t.start < seg.offset + seg.duration);
    let t = seg.offset; for (const w of ws) { if (w.start - t > 2.5) deadAir.push([Math.round(t * 10) / 10, Math.round(w.start * 10) / 10, seg.id]); t = Math.max(t, w.end); }
  }
  // Aurivita: spoken captions are made later with OnCue, never burned here (settings.burnCaptions stays false).
  // The words are still transcribed and matched above, for the dead-air and script checks; only the story's text
  // cards (DAY 14, the note, the reading, the offer line) are drawn into the picture.
  const burn = settings?.burnCaptions === true;
  const ass = `${base}.ass`;
  writeAss(burn ? caps : [], ass, overlays);
  const captioned = `${base.replace(/_FULL$/, '')}${burn ? '_CAPTIONED' : '_CLEAN'}.mp4`.replace(/\.mp4\.mp4$/, '.mp4');
  if (!burn && !overlays.length) fs.copyFileSync(file, captioned);
  else await ffmpeg(['-i', file, '-vf', `ass='${filterPath(ass)}':fontsdir='${filterPath(FONT_DIR)}'`, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-c:a', 'copy', '-movflags', '+faststart', captioned]);
  const verify = { captions: burn ? caps.length : 0, timedWords: caps.length, burned: burn, words: heard, matchedScript: heard ? Math.round((matched / heard) * 1000) / 10 : 0, perClip: !!segments?.length, overlays: overlays.length, deadAir };
  writeJSON(`${base}.captions.json`, { captions: caps, overlays, verify });
  return { captioned, ass, captions: caps, verify };
}

/** test hook: align one clip's raw Whisper words to its script lines */
export const alignClipWords = (words, script, lineIds) => alignToScript(cleanTokens(words), scriptWords(script, lineIds));
