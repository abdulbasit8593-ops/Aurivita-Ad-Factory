// Stage 8 (section 12): check every clip - words (transcript vs script), duration, black frames, silence,
// shot cuts, and a vision check of a contact sheet - then decide: remake / patch in the edit / mute / leave.
import fs from 'fs';
import path from 'path';
import { fdir, claude, imageBlock, text, writeJSON, readJSON, transcribe, probe, blackFrames, silences, shotCuts, contactSheets, words, ocrFrames, subtitleSpans, frozenFrames, ffmpeg } from './util.js';
import { lineIndex } from './planner.js';
import { locateLines } from './voices.js';
import { productLook, otherProduct } from '../lib/product.js';
import { SHEET } from './productsheet.js';

const str = { type: 'string' };
const ISSUE = { type: 'object', additionalProperties: false, required: ['start', 'end', 'severity', 'category', 'description', 'fix', 'box', 'remake_note', 'replace_prompt'], properties: {
  start: { type: 'number' }, end: { type: 'number' },
  severity: { type: 'string', enum: ['story', 'local', 'audio', 'minor'], description: 'story = breaks the story (key line wrong/missing, payoff shows the wrong body, red liquid reads as blood, wrong wardrobe on the climax); local = visible but local; audio = audio only; minor = leave it' },
  category: str, description: str,
  fix: { type: 'string', enum: ['remake', 'cut', 'freeze', 'blur', 'mute', 'replace', 'leave'] },
  box: { type: 'object', additionalProperties: false, required: ['x', 'y', 'w', 'h'], properties: { x: { type: 'number' }, y: { type: 'number' }, w: { type: 'number' }, h: { type: 'number' } }, description: 'for blur: region as 0-1 fractions of the frame; else zeros' },
  remake_note: { ...str, description: 'for remake: the targeted prompt fix (section 9 techniques); else ""' },
  replace_prompt: { ...str, description: 'for replace: the still prompt for a 3-6 s replacement shot; else ""' },
} };
const QC_SCHEMA = { type: 'object', additionalProperties: false, required: ['score', 'summary', 'issues'], properties: { score: { type: 'number', description: '1-10' }, summary: str, issues: { type: 'array', items: ISSUE } } };

export const qcOf = (project, id) => readJSON(path.join(fdir(project, 'qc'), `${id}.json`));

// ---- scripted words that were not said: LCS of script tokens vs heard tokens (hyphens split, digits and contractions
// spelled out the same way on both sides, so "sixty-four"/"64" and "How is"/"How's" match)
const ONES = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ');
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const n2w = (n) => n < 20 ? ONES[n] : n < 100 ? TENS[Math.floor(n / 10)] + (n % 10 ? ' ' + ONES[n % 10] : '') : n < 1000 ? ONES[Math.floor(n / 100)] + ' hundred' + (n % 100 ? ' ' + n2w(n % 100) : '') : String(n);
const CONTR = { "how's": 'how is', "it's": 'it is', "he's": 'he is', "she's": 'she is', "that's": 'that is', "what's": 'what is', "there's": 'there is', "here's": 'here is', "i'm": 'i am', "you're": 'you are', "we're": 'we are', "they're": 'they are', "i'll": 'i will', "you'll": 'you will', "he'll": 'he will', "we'll": 'we will', "i've": 'i have', "you've": 'you have', "we've": 'we have', "they've": 'they have', "i'd": 'i would', "don't": 'do not', "doesn't": 'does not', "didn't": 'did not', "can't": 'can not', cannot: 'can not', "won't": 'will not', "isn't": 'is not', "aren't": 'are not', "wasn't": 'was not', "let's": 'let us', gonna: 'going to', wanna: 'want to' };
const sayTokens = (s) => String(s).toLowerCase().replace(/[‘’]/g, "'").replace(/[a-z]+'[a-z]+|gonna|wanna|cannot/g, (m) => CONTR[m] || m)
  .replace(/(\d+)/g, (m) => ` ${n2w(Number(m))} `).replace(/[^a-z0-9' ]+/g, ' ').replace(/'/g, '').split(/\s+/).filter(Boolean);
export function unsaidRuns(scriptText, heardText) {
  const S = sayTokens(scriptText), H = sayTokens(heardText);
  const dp = Array.from({ length: S.length + 1 }, () => new Array(H.length + 1).fill(0));
  for (let i = S.length - 1; i >= 0; i--) for (let j = H.length - 1; j >= 0; j--) dp[i][j] = S[i] === H[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const runs = []; let i = 0, j = 0, last = -2;
  while (i < S.length) {
    if (j < H.length && S[i] === H[j]) { i++; j++; } else if (j < H.length && dp[i][j + 1] >= dp[i + 1][j]) j++;
    else { if (i === last + 1) runs.at(-1).push(S[i]); else runs.push([S[i]]); last = i; i++; }
  }
  return runs;
}

export async function checkClip(project, settings, { script, plan, stills }, clip, req, file) {
  const lines = lineIndex(script, clip);
  const dir = fdir(project, 'qc');
  const names = script.cast.map(c => c.name).join(', ');
  const tr = await transcribe(file, { model: settings.whisperModel || 'small.en', prompt: `${names}. ${script.product?.name || ''}.` });
  writeJSON(path.join(dir, `${clip.id}.transcript.json`), tr);
  // 1. transcript vs script
  const lineObjs = clip.line_ids.map(id => ({ id, speaker: lines[id].speaker, text: lines[id].text, delivery: lines[id].delivery }));
  const located = locateLines(lineObjs, tr);
  // Whisper's whole-clip pass drops short shouted lines: "Harold! Harold!" was in all three s05 takes (2026-12-11) and
  // was called missing three times, so two remakes were paid for nothing. A line not found is listened to again in
  // the window of its own planned shot before it counts as missing. NO prompt there: with the cast names as the prompt
  // Whisper heard the shouted "Harold!" as "Ah! Ah!", and a prompt holding the line's own words could make it "hear"
  // words that are not there; unprompted it heard take 1's "Harold!" twice (9.43 s, 12.61 s).
  const dur0 = (await probe(file)).duration;
  // every line that is not a near-perfect match gets this second listen (s05 take 1: "I need an" was "missing" in the
  // whole-clip pass and complete in its window)
  for (const l of located) {
    if (l.span && l.span.score >= 0.95) continue;
    const shot = (clip.shots || []).find(s => s.line_id === l.id); if (!shot) continue;
    const a = Math.max(0, shot.start - 0.6), b = Math.min(dur0, shot.end + 1.2); if (b - a < 0.8) continue;
    try {
      const wav = path.join(dir, `${clip.id}-${l.id}-window.wav`);
      await ffmpeg(['-ss', a.toFixed(2), '-to', b.toFixed(2), '-i', file, '-vn', '-ac', '1', '-ar', '16000', wav]);
      const tw = await transcribe(wav, { model: settings.whisperModel || 'small.en', prompt: '' });
      const winText = tw.words.map(w => w.word).join(' ');
      const [found] = locateLines([{ id: l.id, speaker: l.speaker, text: l.text, delivery: l.delivery }], tw);
      if (found?.span && found.span.score >= Math.max(0.6, l.span?.score || 0)) l.span = { ...found.span, start: found.span.start + a, end: found.span.end + a, i: undefined, j: undefined, window: true, windowHeard: winText };
      else if (l.span) l.span.windowHeard = winText;
    } catch { /* keep the whole-clip result */ }
  }
  // incomplete: part of the line was never said (2026-12-11, AV WK 49_50 v1 s14: "It is made the same way. In oil,
  // never dried." came out "It in oil never dried" and scored 0.93 = ok; the user heard it). Scripted words that are
  // not in what was heard, with the transcriber's split-off words 1.5 s either side counted in: a run of 3+ missing
  // words, or 2+ with a real word among them, means the line is incomplete. Tested on v1's 74 lines: only s14 B25.1.
  const lineReport = located.map(l => {
    const base = !l.span || l.span.score < 0.5 ? 'missing' : l.span.score < 0.85 ? 'changed' : 'ok';
    if (base === 'missing') return { ...l, unsaid: [], status: base };
    const before = tr.words.filter(w => w.end <= l.span.start + 0.01 && w.end >= l.span.start - 1.5).map(w => w.word).join(' ');
    const after = tr.words.filter(w => w.start >= l.span.end - 0.01 && w.start <= l.span.end + 1.5).map(w => w.word).join(' ');
    const bad = (rs) => rs.filter(r => r.length >= 3 || (r.length >= 2 && r.some(w => w.length >= 4)));
    let runs = bad(unsaidRuns(l.text, `${before} ${l.span.heard || ''} ${after}`));
    if (runs.length && l.span.windowHeard) { const w = bad(unsaidRuns(l.text, l.span.windowHeard)); if (w.flat().length < runs.flat().length) runs = w; } // the window heard more of it
    return { ...l, unsaid: runs.map(r => r.join(' ')), status: runs.length ? 'incomplete' : base };
  });
  const covered = new Set(); located.forEach(l => { if (l.span?.i != null) for (let k = l.span.i; k < l.span.j; k++) covered.add(k); });
  // a line found in its window covers the whole-clip words heard in the same stretch: they are the same utterance, not
  // "extra speech" (s05 take 1: the 911 line, found twice a second apart, was nearly muted as a duplicate)
  located.forEach(l => { if (l.span?.window) tr.words.forEach((w, k) => { if (w.start < l.span.end + 0.4 && w.end > l.span.start - 0.4) covered.add(k); }); });
  const extra = []; let run = null;
  tr.words.forEach((w, k) => { if (!covered.has(k) && words(w.word).length) { if (run && w.start - run.end < 0.6) { run.end = w.end; run.text += ' ' + w.word; run.n++; } else { if (run) extra.push(run); run = { start: w.start, end: w.end, text: w.word, n: 1 }; } } });
  if (run) extra.push(run);
  // 2-5. duration, black, silence, cuts
  const info = await probe(file);
  const black = await blackFrames(file); const silent = await silences(file, 1.2); const cuts = await shotCuts(file, 0.25);
  const auto = {
    duration: Math.round(info.duration * 100) / 100, durationOk: Math.abs(info.duration - clip.duration) <= 0.3 || info.duration >= clip.duration,
    black, silence: silent, cuts, extra: extra.filter(e => e.n >= 1),
    lines: lineReport.map(l => ({ id: l.id, speaker: l.speaker, text: l.text, status: l.status, score: l.span?.score ?? 0, start: l.span?.start ?? null, end: l.span?.end ?? null, heard: l.span?.heard || '', unsaid: l.unsaid || [] })),
  };
  // vision check on a contact sheet (1.5 fps)
  const sheets = await contactSheets(file, path.join(dir, `${clip.id}-sheet`), { fps: 1.5, cols: 8, rows: 6 });
  const content = [];
  sheets.forEach(s => { content.push(text(`Contact sheet: ${s.times.length} frames, left to right, top to bottom, at ${s.times[0]}s, ${s.times[1] ?? ''}s ... every ${(1 / 1.5).toFixed(2)} s.`)); });
  for (const s of sheets) content.push(await imageBlock(s.path, 1500));
  const refs = req.image_urls.slice(0, 10); // every person's cast still AND face close-up, so identity can be checked
  for (const [i, p] of refs.entries()) { content.push(text(`Reference image ${i + 1}:`)); content.push(await imageBlock(p, 400)); }
  if (clip.product && !otherProduct(project) && fs.existsSync(SHEET)) { content.push(text(`BRAND PRODUCT SHEET: the product must look exactly like this whenever it is on screen (a different pack, bottle, colour or label is a story-level issue). ${productLook()}`)); content.push(await imageBlock(SHEET, 1400)); }
  content.push(text(`Clip ${clip.id} (${clip.duration}s requested, ${auto.duration}s delivered). Prompt sent to the video model:\n${req.prompt}\n
Speech check (Whisper): ${auto.lines.map(l => `${l.id} ${l.status.toUpperCase()} (${l.score}) ${l.speaker}: "${l.text}" heard "${l.heard}" at ${l.start ?? '-'}s`).join('\n')}
Extra speech not in the script: ${auto.extra.map(e => `${e.start}-${e.end}s "${e.text}"`).join('; ') || 'none'}
Black frames: ${black.map(b => b.join('-')).join(', ') || 'none'}. Silences over 1.2 s: ${silent.map(s => s.join('-')).join(', ') || 'none'}. Shot cuts at: ${cuts.join(', ') || 'none'}.

Check: missing/extra/merged limbs, wrong number of fingers; wrong face, body look or wardrobe vs the reference images; the product looking flat, mis-shaped, mis-coloured, worn or used incorrectly; continuity breaks (outfit changes mid-scene, wrong liquid colour); a colour grade that does not match the reference stills or the house look (a colour cast, washed-out or over-saturated picture, faces in shadow, a jump in brightness between shots); sensitive content more explicit than the script allows; the key moment missing or unclear.
Decide each issue's fix with a default of going easy on remakes:
- story (breaks the story) -> remake with a targeted prompt fix (rare, ~10% of clips at most)
- local (visible but local) -> cut the shot or replace a 3-6 s shot with a new still, ONLY where nobody is speaking (a replacement shot is silent and would lose the lip sync). Never freeze: a frozen face while the voice runs on looks like a glitch. If the flaw sits on a spoken line, choose leave (minor) or remake (if it breaks the story). Never blur: a blurred patch looks worse than what it hides.
- audio (extra words, grunt, mumble) -> mute just those words (give start/end). The transcriber often mishears scripted lines (other languages, names, numbers, hyphenated words): words listed as "extra speech" that sit where a missing or changed scripted line belongs, or sound like it, ARE that line: leave them, never mute the script.
- burned-in captions or subtitles (the dialogue's words written over the picture by the video model) -> ALWAYS severity story, fix remake: the real captions are added afterwards, so two sets would show. Never leave them.
- ALWAYS severity story, fix remake (the user caught each of these in a finished ad, 2026-12-11): a person who is not the person of their reference images (compare every face in every shot, wides included: face shape, hair, beard, glasses, the mole, earrings; a different actor is a remake even when the clothes match); the same person twice in one shot (a second doctor); a hand or object floating with no arm, or three hands where two belong; a costume that changes inside the scene; the timed shots' actions happening in a different order than written; a prop in someone's hands that the prompt never names (a spoon, a bottle, a pot carried in); readable written words anywhere on screen except the product's own label${(clip.allowed_text || []).length ? ` and the words the user chose for this clip (${clip.allowed_text.join('; ')}): those are correct when spelled exactly so, and a remake when misspelled` : ''}; a line with words left out or mumbled (listed INCOMPLETE below).
- Planned silent shots (a wide shot that opens the scene, a reaction pause, a physical action) are part of the story: never cut them as dead air.
- minor (slight face drift, label partly misspelled, soft action, lettering or logo-like marks on props, packaging, signs, screens or papers) -> leave. Text on objects is NOT a problem to fix; only a real competing brand name or explicit content is, and that is a cut, replace or remake, never a blur.
Give exact times in seconds within the clip.`));
  const v = await claude(settings, { system: 'You are the QC lead for AI-generated drama ad clips. You judge picture, words and sound like a strict editor and choose the cheapest fix that keeps the story intact.', content, schema: QC_SCHEMA, maxTokens: 12000 }).catch(e => ({ score: null, summary: `vision check failed: ${e.message}`, issues: [] }));
  // automatic audio fixes: extra speech outside every scripted line gets muted word by word
  // (only when every scripted line was found; otherwise "extra" words may be a mis-heard line, so the vision/QC call decides)
  // extra speech is muted only when the review chose "mute" for it (Whisper often mishears a scripted word,
  // e.g. "Cal." heard as "Cow."); unjudged extras of 3+ words that overlap no scripted line are muted
  const judged = (e) => v.issues.some(i => Math.abs(i.start - e.start) < 0.4 || (i.start <= e.start && i.end >= e.end));
  const inLine = (e) => auto.lines.some(l => l.start != null && e.start < l.end + 0.3 && e.end > l.start - 0.3);
  // 2026-12-05: the 'only when every line was found' rule above was never enforced; misheard scripted lines (Spanish,
  // hyphenated words, numbers) were muted as extra speech, which silenced the script itself
  const allFound = !auto.lines.some(l => l.status === 'missing');
  if (allFound) for (const e of auto.extra.filter(e => !judged(e) && e.n >= 3 && !inLine(e))) v.issues.push({ start: e.start, end: e.end, severity: 'audio', category: 'extra speech', description: `Extra speech not in the script: "${e.text}"`, fix: 'mute', box: { x: 0, y: 0, w: 0, h: 0 }, remake_note: '', replace_prompt: '' });
  // burned-in subtitles drawn by the video model (the edit adds the real, synced captions): always a remake
  const frames = await ocrFrames(file, path.join(dir, `${clip.id}-ocr`)).catch(() => null);
  const brand = [/aurivita|cayenne/i, ...String(script.product?.name || '').split(/\s+/).filter(w => w.length >= 4).map(w => new RegExp(w.replace(/[^A-Za-z0-9]/g, ''), 'i'))];
  const subs = frames ? subtitleSpans(frames, lineObjs.map(l => l.text), { ignore: brand }) : [];
  auto.subtitles = subs;
  // (no automatic caption promotion here: on 2026-12-10 a regex on the word 'caption' turned "no lettering ... rather
  // than a sign or caption" into a paid remake; the review instruction above already makes drawn captions a remake)
  if (subs.length) {
    v.issues = v.issues.filter(i => !/subtitle|caption/i.test(`${i.category} ${i.description}`));
    v.issues.push({ start: subs[0].start, end: subs.at(-1).end, severity: 'story', category: 'burned-in subtitles', description: `The video model drew its own subtitles over the picture ("${subs[0].text.slice(0, 80)}"); with our captions the ad would show two sets, out of sync.`, fix: 'remake', box: { x: 0, y: 0, w: 0, h: 0 }, remake_note: 'The last take drew the dialogue as writing on screen. Clean picture only: no writing anywhere on screen at any moment; the lines are only heard.', replace_prompt: '' });
  }
  // stalled picture (the generation froze): over a spoken line it's a remake, in silence a cut
  const frozen = await frozenFrames(file).catch(() => []);
  auto.frozen = frozen;
  for (const [a, b] of frozen) {
    const talking = auto.lines.some(l => l.start != null && a < l.end - 0.1 && b > l.start + 0.1);
    if (!talking && b - a > auto.duration * 0.5) continue; // a mostly static clip: leave it to the vision check
    v.issues.push({ start: a, end: b, severity: talking ? 'story' : 'local', category: 'frozen picture', description: `The picture freezes for ${(b - a).toFixed(1)} s${talking ? ' while someone is speaking' : ''}.`, fix: talking ? 'remake' : 'cut', box: { x: 0, y: 0, w: 0, h: 0 }, remake_note: talking ? 'The last take froze mid-line. Keep continuous natural motion through every line.' : '', replace_prompt: '' });
  }
  for (const b of black) v.issues.push({ start: b[0], end: b[1], severity: 'local', category: 'black frames', description: 'Black flash', fix: 'cut', box: { x: 0, y: 0, w: 0, h: 0 }, remake_note: '', replace_prompt: '' });
  // a remake over a face, glasses or costume is confirmed on FULL-SIZE frames first (2026-12-11, v2 s24: the contact
  // sheet "saw" Marcus's thin wire glasses vanish for 8 s; every full frame showed them): a finding the big frames do
  // not confirm is left, so no money goes on a remake of a good clip
  // only VISUAL claims: a missing or garbled line is audio and can never be checked on pictures (2026-12-11: s10's
  // missing "My son!" line mentioned "her face" and was wrongly "refuted" on frames)
  const audioIssue = (i) => /line|audio|speech|voice|word|whisper|mute|silent|sound/i.test(`${i.category}`) || /whisper|missing from the audio|absent from the audio|not heard|inaudible/i.test(`${i.description}`);
  for (const i of v.issues.filter(i => i.fix === 'remake' && !audioIssue(i) && /glasses|face|identity|different (person|actor|man|woman)|costume|wardrobe|outfit|hair|beard|earring|mole/i.test(`${i.category} ${i.description}`))) {
    try {
      const a = Math.max(0, Number(i.start) || 0), b = Math.min(auto.duration - 0.05, Math.max(a + 0.5, Number(i.end) || a + 0.5));
      const ts = [0.15, 0.4, 0.65, 0.9].map(k => a + (b - a) * k);
      const frames = [];
      for (const [k, t] of ts.entries()) { const out = path.join(dir, `${clip.id}-verify-${k}.jpg`); await ffmpeg(['-y', '-ss', t.toFixed(2), '-i', file, '-frames:v', '1', '-q:v', '3', out]); frames.push({ t, out }); }
      const vc = [text(`A QC reviewer flagged this clip from small contact-sheet thumbnails and wants a paid remake. Check the claim on these FULL-SIZE frames from the flagged span and the reference pictures. Claim: ${i.description}`)];
      for (const f of frames) { vc.push(text(`Frame at ${f.t.toFixed(2)} s:`)); vc.push(await imageBlock(f.out, 1280)); }
      for (const [k, p] of req.image_urls.slice(0, 6).entries()) { vc.push(text(`Reference image ${k + 1}:`)); vc.push(await imageBlock(p, 700)); }
      const r = await claude(settings, { system: 'You verify one QC finding on full-size frames. Answer confirmed=true only if the problem is clearly visible in these frames; thumbnails often miss thin details like wire glasses.', content: vc, schema: { type: 'object', additionalProperties: false, required: ['confirmed', 'reason'], properties: { confirmed: { type: 'boolean' }, reason: { type: 'string' } } }, maxTokens: 2000 });
      if (r && r.confirmed === false) { i.fix = 'leave'; i.severity = 'minor'; i.description = `${i.description} [Not confirmed on full-size frames, left: ${r.reason}]`; v.verified = [...(v.verified || []), { start: a, end: b, reason: r.reason }]; }
    } catch (e) { /* the check failed: keep the reviewer's call */ }
  }
  // an incomplete line is a remake: part of the script was never said (cutting or muting cannot bring words back)
  for (const l of auto.lines.filter(l => l.status === 'incomplete')) {
    if (v.issues.some(i => i.fix === 'remake' && new RegExp(l.id.replace('.', '\\.')).test(`${i.description} ${i.remake_note}`))) continue;
    v.issues.push({ start: l.start ?? 0, end: l.end ?? auto.duration, severity: 'story', category: 'incomplete line', description: `${l.id} (${l.speaker}) leaves words out: "${l.unsaid.join('", "')}" were not said (heard: "${l.heard}").`, fix: 'remake', box: { x: 0, y: 0, w: 0, h: 0 }, remake_note: `The last take left words out of ${l.id}. Say every word of "${l.text}" clearly, fully and in order at a calm pace, especially "${l.unsaid.join('", "')}".`, replace_prompt: '' });
  }
  const result = { id: clip.id, checkedAt: Date.now(), auto, ...v };
  writeJSON(path.join(dir, `${clip.id}.json`), result);
  return { result, transcript: tr, located };
}

const clamp01 = (x) => Math.min(1, Math.max(0, Number(x) || 0));
/** Turn QC issues into the clip's entry in fixes.json (section 13). */
export function fixesFrom(qc, duration) {
  const f = { keep: null, mute: [], blur: [], freeze: [], replace: [], notes: [] };
  const cuts = [];
  // spoken lines: never cut, freeze or cover them (a cut drops words, a freeze or silent shot loses lip sync)
  const speech = (qc.auto?.lines || []).filter(l => l.start != null && l.end != null).map(l => [l.start, l.end]);
  const onSpeech = (a, b) => speech.some(([s, e]) => a < e - 0.05 && b > s + 0.05);
  for (const i0 of qc.issues) {
    const a = Math.min(duration, Math.max(0, Number(i0.start) || 0)), b = Math.min(duration, Math.max(Number(i0.end) || 0, a + 0.1));
    if (b - a <= 0.05) continue;
    let i = i0;
    if (i.fix === 'freeze') i = { ...i, fix: onSpeech(a, b) ? 'leave' : 'cut' };
    if ((i.fix === 'replace' || (i.fix === 'cut' && b - a > 0.4)) && onSpeech(a, b)) i = { ...i, fix: 'leave', description: `${i.description} (left: it sits on a spoken line)` };
    if (i.fix === 'cut') cuts.push([a, b]);
    else if (i.fix === 'mute') f.mute.push([a, b]);
    else if (i.fix === 'blur') f.notes.push(`${a.toFixed(1)}s left as is (no blurring): ${i.description}`); // blurring objects looked worse than the object
    else if (i.fix === 'freeze') f.freeze.push({ t0: a, t1: b, from: a > 0.2 ? a - 0.1 : Math.min(duration - 0.1, b + 0.1) });
    else if (i.fix === 'replace' && i.replace_prompt) f.replace.push({ t0: a, t1: b, prompt: i.replace_prompt, video: null });
    else if (i.fix === 'leave' || i.fix === 'remake') f.notes.push(`${a.toFixed(1)}s ${i.description}`);
  }
  if (cuts.length) {
    cuts.sort((x, y) => x[0] - y[0]);
    const keep = []; let t = 0;
    for (const [a, b] of cuts) { if (a - t > 0.05) keep.push([Math.round(t * 100) / 100, Math.round(a * 100) / 100]); t = Math.max(t, b); }
    if (duration - t > 0.05) keep.push([Math.round(t * 100) / 100, Math.round(duration * 100) / 100]);
    f.keep = keep;
  }
  return f;
}
