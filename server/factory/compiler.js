// Stage 6: compile one HappyWan request per clip, in the fixed order
// WHO'S WHO -> COMMON -> PRODUCT -> GUIDELINES -> POSITIONS -> REQUIRED CHANGE -> SOUND -> SHOT LIST -> PRONUNCIATION.
// The timed shot list comes from the storyboard when the plan already has one (clip.shots); otherwise Claude writes it
// from the script. Everything else is assembled here so the image/audio numbering always matches image_urls/audio_urls.
// Same order and wording as the Tavio Ad Factory, with two of its bugs fixed: a man's look line said "her face", and
// the on-screen-text filter could leave a broken half sentence ("logos, watermarks or any readable text ...").
import fs from 'fs';
import path from 'path';
import { fdir, claude, imageBlock, text, writeJSON, readJSON, log } from './util.js';
import { refVideoFiles, videoLines as refVideoLines } from './refvideo.js';
import { lineIndex } from './planner.js';
import { scrubScript, scrubStyle, scrubText, isTextDirection } from './ost.js';
import { productRules, otherProduct, OTHER_PRODUCT_RULES } from '../lib/product.js';
import { SOUND_LINE, SOUND_LINE_3D, SOUND_RULE, scrubSound, scrubAction, scrubAudioNotes, isAnimated } from './sound.js';
import { loadMemory } from '../lib/memory.js';
import { spoken, pronunciationNote, accentLine, accentCommon } from './pronounce.js';
import { stagingPlan, stagingFor } from './blocking.js';
import { MODELS, PRODUCT_FACTS } from '../brand.js';

/** Rules the team wrote on the Memory page: applied to every drama ad clip. */
const teamRules = () => { try { return loadMemory().rules.filter(r => r.manual && r.enabled !== false).map(r => r.text); } catch { return []; } };
const MUSIC_NOTE = /\b(music|score|soundtrack|sting|sound design|sfx|underscore)\b/i;
/** his / her / their, from the cast row (gender field, else a guess from the look text). */
export const possessive = (c) => { const g = String(c?.gender || '').toLowerCase(); if (/^(m|man|male|boy)/.test(g)) return 'his'; if (/^(f|woman|female|girl)/.test(g)) return 'her'; const l = String(c?.look || ''); if (/\b(man|boy|male|father|son|husband|beard)\b/i.test(l)) return 'his'; if (/\b(woman|girl|female|mother|daughter|wife)\b/i.test(l)) return 'her'; return 'their'; };

const str = { type: 'string' };
const SHOTS_SCHEMA = { type: 'object', additionalProperties: false, required: ['guidelines', 'sound', 'shots'], properties: {
  guidelines: { type: 'array', items: str, description: 'constraint sentences for this clip (framing, what stays covered, format texture, "including on phone screens" when phones/monitors appear)' },
  sound: { ...str, description: '"<time/place>. <quiet natural room tone>. No music." Never music, score, stings, chimes, drones, hums, whooshes or liquid / bubbling sounds.' },
  shots: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['start', 'end', 'action', 'line_id', 'delivery', 'exact'], properties: {
    start: { type: 'number' }, end: { type: 'number' },
    action: { ...str, description: 'what we see, concrete, naming every person on screen by name; "exactly as image N" for 3D shots; slow verbs for key moments; "Insert: ..." for inserts. Never put dialogue here.' },
    line_id: { ...str, description: 'the script line spoken in this shot, or ""' },
    delivery: { ...str, description: 'delivery note for the speaker (from the cast performance or the parenthetical), "" if no line' },
    exact: { type: 'boolean', description: 'true for key lines that must be word-perfect (payoff, product name, price)' },
  } } },
} };

/** The PRODUCT block, written once per project from the product facts (falls back to the brand block, no AI call). */
export async function productBlock(project, settings, script, plan, { offline = false } = {}) {
  const file = path.join(fdir(project, 'plan'), 'product-block.json');
  const have = readJSON(file); if (have?.text) return have.text;
  const fallback = `The ${PRODUCT_FACTS.name} pouch: ${PRODUCT_FACTS.pouch} The softgels: ${PRODUCT_FACTS.softgels} In use: ${PRODUCT_FACTS.usage}`;
  if (offline || !settings?.anthropicApiKey) return fallback;
  const content = [text(`Product facts: ${JSON.stringify(script.product)}${project.factoryInputs?.productFacts ? `\nUser facts: ${project.factoryInputs.productFacts}` : ''}\n${otherProduct(project) ? `Product rules (the reference photos are authoritative): ${OTHER_PRODUCT_RULES}` : `Brand rules (the product sheet look is authoritative): ${productRules()}`}`)];
  for (const p of plan.photos) content.push(await imageBlock(p.path, 500));
  content.push(text('Write the PRODUCT block for the video prompt, one concrete physical sentence per part, following: "The <product>: <shape and size relative to the hand>, <outer material and color>, <printed front: logo, wordmark, key graphics>, <closure>. The softgels: <size, shape, colour, translucency>." Then add how it is held and taken correctly (one or two sentences). Describe exactly what the photos show.'));
  const r = await claude(settings, { system: 'You write precise product descriptions for an AI video model.', content, schema: { type: 'object', additionalProperties: false, required: ['text'], properties: { text: str } }, maxTokens: 3000 });
  writeJSON(file, r); return r.text;
}

/**
 * Who's-who lines and the ordered list of reference files for a clip. `available(id)` says whether a still or photo
 * file exists; the storyboard calls this with planned (not yet made) stills too, so it can show the final wording.
 */
export function whoIsWho({ script, plan, stills }, clip, { allowMissing = false } = {}) {
  const cast = Object.fromEntries(script.cast.map(c => [c.id, c]));
  const nameOf = (id) => cast[id]?.name || id;
  const stillById = Object.fromEntries(plan.stills.map(s => [s.id, s]));
  const images = []; const refs = []; const who = [];
  const lookImg = {}; const wardrobeImg = {};
  // A person with an outfit still in this clip is shown by that still (made from their cast still: same face and body),
  // never also by the cast still, whose clothes win otherwise (Ad 15 s03/s05, 2026-12-12: Denise came out in the vest
  // of her cast still although her church-coat still and the words asked for the coat; s34: Ray's two jackets blended).
  // A clip whose outfit changes inside it keeps both (clip.keep_cast_stills).
  const keepCast = clip.keep_cast_stills === true ? null : new Set(Array.isArray(clip.keep_cast_stills) ? clip.keep_cast_stills : []); // true = keep all; [ids] = keep those
  const outfitOf = new Set(keepCast === null ? [] : clip.images.map(id => stillById[id]).filter(s => s?.kind === 'wardrobe' && !keepCast.has(s.cast_id)).map(s => s.cast_id));
  for (const id of clip.images) {
    const ph = (plan.photos || []).find(p => p.id === id);
    const st = stillById[id]; const made = stills?.[id];
    const file = ph ? ph.path : made?.path;
    const exists = !!(file && fs.existsSync(file));
    if (!exists && !allowMissing) continue;
    if (!ph && !st) continue;
    if (st && st.kind === 'cast' && outfitOf.has(st.cast_id)) continue;
    images.push(file || null); refs.push(id); const n = images.length;
    if (ph) who.push(`Image ${n} is the real ${script.product.name || 'product'}, exactly as it must look: ${String(ph.label).replace(/ \(brand product sheet\)$/, '')}.`);
    else if (st.kind === 'look') { lookImg[st.cast_id] = n; }
    else if (st.kind === 'wardrobe') { wardrobeImg[st.cast_id] = n; who.push(outfitOf.has(st.cast_id) ? `Image ${n} is ${nameOf(st.cast_id)} as they look in this clip: exactly this person, this body and these clothes in every shot.` : `Image ${n} is ${nameOf(st.cast_id)}'s outfit here; keep this wardrobe in every shot.`); }
    else if (st.kind === 'cast') who.push(`__CAST__${st.cast_id}__${n}`);
    else if (st.kind === 'face') who.push(`Image ${n} is ${String(st.label).replace(/\.$/, '')}: keep exactly this face, skin texture, eyes and hair in every shot this person is in.`);
    else who.push(`Image ${n} is ${String(st.label).replace(/\.$/, '')}.`);
  }
  const lost = clip.images.filter(id => { const ph = (plan.photos || []).find(p => p.id === id); const fl = ph ? ph.path : stills?.[id]?.path; return !fl || !fs.existsSync(fl); });
  const whoLines = who.map(w => {
    const m = w.match(/^__CAST__(.+)__(\d+)$/); if (!m) return w;
    const c = cast[m[1]]; const n = m[2];
    const body = lookImg[m[1]] ? `: ${possessive(c)} face; ${possessive(c)} body is exactly the body of image ${lookImg[m[1]]}` : `, ${c?.age}, ${c?.role}: ${c?.look}`;
    return `Image ${n} is ${c?.name || m[1]}${body}${wardrobeImg[m[1]] ? '' : `, wearing ${c?.wardrobe}`}.`;
  });
  for (const [cid, n] of Object.entries(lookImg)) if (!clip.images.some(id => stillById[id]?.kind === 'cast' && stillById[id].cast_id === cid)) whoLines.push(`Image ${n} is ${nameOf(cid)}: exactly this face and this body.`);
  return { images, refs, whoLines, lost };
}

/** Voice lines (max 3 samples), others described in words, plus the accent line for every speaker. */
export function voiceLinesFor({ script, voices }, clip, { planned = false } = {}) {
  const lines = lineIndex(script, clip);
  const cast = Object.fromEntries(script.cast.map(c => [c.id, c]));
  const nameOf = (id) => cast[id]?.name || id;
  const audios = []; const voiceLines = []; const audioIds = [];
  const vo = new Set(clip.line_ids.filter(id => lines[id]?.voiceover).map(id => lines[id].speaker));
  for (const sp of clip.voices || []) {
    const v = voices?.[sp];
    const has = v?.path && fs.existsSync(v.path);
    // a planned voice (its source clip comes first) is shown as "Audio N" in the storyboard preview
    const sourced = planned && (clip.voice_from || []).some(x => x.speaker === sp);
    if ((has || sourced) && audios.length < MODELS.maxVoices) {
      audios.push(has ? v.path : null); audioIds.push(sp);
      const onlyVo = vo.has(sp) && !clip.line_ids.some(id => lines[id]?.speaker === sp && !lines[id].voiceover);
      voiceLines.push(onlyVo ? `Audio ${audios.length} is ${nameOf(sp)}'s voice: ${nameOf(sp)} narrates in voice-over, unseen, low and plain.` : `Audio ${audios.length} is ${nameOf(sp)}'s voice.`);
    } else voiceLines.push(`${nameOf(sp)} has a ${cast[sp]?.voice || 'natural'} voice.`);
    voiceLines.push(accentLine(nameOf(sp), cast[sp], script.dialect || ''));
  }
  return { audios, audioIds, voiceLines };
}

/** Put the timed shots, the fixed blocks and the notes together in the house order. */
export function assemblePrompt({ script, style, plan, clip, whoLines, voiceLines, videoLines = [], product, staging, must, r }) {
  const lines = lineIndex(script, clip);
  const cast = Object.fromEntries(script.cast.map(c => [c.id, c]));
  const nameOf = (id) => cast[id]?.name || id;
  const common = `${style.style_video} Every line is spoken naturally in ${script.dialect || 'natural conversational English'}, low and real. Each character keeps the voice from their audio reference when one is given. ${accentCommon(script.dialect || '')} ${(clip.allowed_text || []).length ? `Clean picture: no writing anywhere on screen except ${clip.allowed_text.join(' and ')}, spelled exactly so; every screen and paper blank; the product label may show its own words.` : 'Clean picture: no writing anywhere on screen; every screen, sign and paper blank; only the product label may show words.'}${SOUND_LINE} People and objects move naturally and solidly; hands have five fingers.${/mechanism/.test(clip.kind) && plan.mechanism_style ? ` ${plan.mechanism_style}` : ''}`;
  const acronyms = []; const words = [];
  const say = (t) => { const x = spoken(t); acronyms.push(...x.used); words.push(...x.words); return x.text; };
  const shotLines = r.shots.map(s => {
    const l = lines[s.line_id];
    const t = `${fmt(s.start)}-${fmt(s.end)}s: ${String(s.action).replace(/\.$/, '')}.`;
    const more = (s.extra || []).map(id => ` ${nameOf(lines[id].speaker)}${lines[id].voiceover ? ' (voice-over, unseen)' : ''}: "${say(lines[id].text)}"`).join('');
    if (!l) return t + more;
    const who2 = `${nameOf(l.speaker)}${l.voiceover ? ' (voice-over, unseen)' : ''}`;
    const del = s.delivery ? `, ${s.delivery}` : '';
    return (s.exact ? `${t} ${who2}${del}, says exactly these words, clearly: "${say(l.text)}" ${nameOf(l.speaker)} says nothing else.` : `${t} ${who2}${del}: "${say(l.text)}"`) + more;
  });
  // 2026-12-11 (the user, after v2 came back with background music): the no-music rule is the FIRST and the LAST
  // sentence of every video prompt, not only a line in the middle of the look block
  const NO_MUSIC_FIRST = 'NO BACKGROUND MUSIC: this clip has no music of any kind, only the spoken lines and the quiet natural sound of the place.';
  const NO_MUSIC_LAST = 'Remember: no background music, no score and no musical sound at all, from the first frame to the last.';
  const parts = [
    { key: 'nomusic', label: 'No music', text: NO_MUSIC_FIRST },
    { key: 'who', label: "Who's who", text: [...whoLines, ...voiceLines, ...videoLines].join(' ') },
    { key: 'common', label: 'Look and standing rules', text: common },
    { key: 'product', label: 'Product', text: product || '' },
    { key: 'guidelines', label: 'This clip', text: (r.guidelines || []).join(' ') },
    { key: 'positions', label: 'Positions', text: staging || '' },
    { key: 'must', label: 'Required change', text: must ? `Required change from the last take, which must be clearly visible: ${scrubText(must) || must}` : '' },
    { key: 'sound', label: 'Sound', text: isAnimated(clip) ? `${r.sound} ${SOUND_LINE_3D}` : r.sound },
    { key: 'shots', label: 'Timed shots', text: shotLines.join('\n') },
    { key: 'pronounce', label: 'Pronunciation', text: pronunciationNote(acronyms, words) },
    { key: 'nomusic-end', label: 'No music', text: NO_MUSIC_LAST },
  ].filter(p => p.text);
  return { prompt: parts.map(p => p.text).join('\n'), parts };
}

/** Shot list from the storyboard (clip.shots), cleaned the same way Claude's would be; null when the plan has none. */
export function storyboardShots(clip) {
  if (!Array.isArray(clip.shots) || !clip.shots.length) return null;
  return { guidelines: clip.guidelines || [], sound: clip.sound || 'Quiet natural room tone. No music.', shots: clip.shots.map(s => ({ start: s.start, end: s.end, action: s.action, line_id: s.line_id || '', delivery: s.delivery || '', exact: !!s.exact })) };
}

/** Clean a shot list: no on-screen text requests, no music, every line of the clip exactly once and in order. */
export function cleanShots(r00, clip) {
  const r0 = { ...r00, guidelines: (r00.guidelines || []).map(scrubText).filter(Boolean), sound: scrubSound(scrubText(r00.sound || '')), shots: r00.shots.map(s => ({ ...s, action: scrubAction(isTextDirection(s.action) ? (scrubText(s.action) || 'Hold on the scene') : s.action) })) };
  const r = { ...r0, shots: r0.shots.map(s => ({ ...s, line_id: clip.line_ids.includes(s.line_id) ? s.line_id : '', extra: [] })) };
  const used = new Set(); r.shots.forEach(s => { if (used.has(s.line_id)) s.line_id = ''; else if (s.line_id) used.add(s.line_id); });
  let lastShot = 0;
  for (const id of clip.line_ids) {
    const at = r.shots.findIndex(s => s.line_id === id);
    if (at >= 0) { lastShot = at; continue; }
    const free = r.shots.findIndex((s, k) => k >= lastShot && !s.line_id && k < r.shots.length - 1);
    if (free >= 0) { r.shots[free].line_id = id; lastShot = free; } else { (r.shots[Math.min(lastShot, r.shots.length - 1)].extra).push(id); }
  }
  return r;
}

export async function compileClip(project, settings, { script: script0, style: style0, plan, stills, voices }, clip, { note = '', must = '', reqName = null } = {}) {
  const script = scrubScript(script0); const style = scrubStyle(style0); // on-screen text is drawn by the edit, never by the video model
  const lines = lineIndex(script, clip);
  const cast = Object.fromEntries(script.cast.map(c => [c.id, c]));
  const nameOf = (id) => cast[id]?.name || id;
  const { images, whoLines, lost } = whoIsWho({ script, plan, stills }, clip);
  if (lost.length) throw new Error(`${clip.id}: reference images missing (${lost.join(', ')}); not sending a clip without its references`);
  const { audios, voiceLines } = voiceLinesFor({ script, voices }, clip);
  // Scripted lettering the user wants readable (Ad 15, 2026-12-12: the FOR SALE sign, COACH on Ray's jacket): the
  // clip starts on a still that already has the exact words (image to video), so the letters come out right.
  // Revana takes no voice sample together with a first frame, so a start-frame clip is silent (no lines).
  let startFrame = null;
  if (clip.start_frame) {
    startFrame = stills?.[clip.start_frame]?.path || (plan.photos || []).find(p => p.id === clip.start_frame)?.path || null;
    if (!startFrame || !fs.existsSync(startFrame)) throw new Error(`${clip.id}: its start frame ${clip.start_frame} is not made yet`);
    if (clip.line_ids?.length) throw new Error(`${clip.id}: a start-frame clip cannot carry a voice sample, so it must have no lines (move ${clip.line_ids.join(', ')} to another clip)`);
    whoLines.unshift('The video begins exactly on the given first frame: keep its framing, its people, its light and any lettering in it exactly as they are, letter for letter.');
  }
  // Blender layout video (2026-12-12, the user: "simple reference videos in blender ... correct camera angles ...
  // positioning of the people ... the correct amount of time for a particular scene"): a grey-box animatic of THIS clip
  // made by tools/blender/make-layout.mjs. It is the clip's only reference video and gives HappyWan the camera, the
  // cuts, every shot's length and where everyone is; its stand-in figures and box set must give nothing to the look.
  const parts = layoutParts(project, clip);
  for (const pt of parts) if (!fs.existsSync(pt.file)) throw new Error(`${clip.id}: its layout video ${path.basename(pt.file)} is not rendered yet (tools/blender/make-layout.mjs)`);
  const layoutVid = parts.length ? parts[0].file : null;
  // otherwise the matching scene of the reference ad (silent, text wiped; off for every ad since 2026-12-11)
  const videos = parts.length ? parts.map(pt => pt.file) : await refVideoFiles(project, clip.id).catch(e => { log(project, `${clip.id}: reference video not attached (${e.message})`, 'warn'); return []; });
  const videoLines = parts.length ? layoutLines(clip, nameOf, parts) : refVideoLines(videos.length);
  // a layout video IS the staging: the app's written positions (made before the layout) would contradict it
  const staging = (isAnimated(clip) || layoutVid) ? '' : stagingFor(await stagingPlan(project, settings, script).catch(() => null), script, clip); // 3D shots have no people to place
  // ---- shot list: the storyboard's own (no remake note), else Claude writes it from the script
  let r00 = !note ? storyboardShots(clip) : null;
  if (!r00) {
    const beats = script.beats.filter(b => clip.beats.includes(b.id));
    const numbered = [...whoLines, ...voiceLines, ...videoLines].join(' ');
    const content = [text(`Clip ${clip.id} (${clip.kind}${clip.hook_id ? `, hook ${clip.hook_id}` : ''}), exactly ${clip.duration} s. ${clip.summary}
Reference images and voices as numbered in the prompt: ${numbered}
Script beats for this clip (times in the script are absolute; re-base the shot list to start at 0s):
${beats.map(b => `${b.id} [${b.time}] at ${b.location}: VISUAL: ${b.visual}\nAUDIO: ${scrubAudioNotes(b.audio_notes) || 'dialogue and quiet natural room tone only'}\nGUIDELINES: ${b.guidelines.join(' | ')}${b.lead_look ? `\nLead look: ${b.lead_look}` : ''}${b.wardrobe_note ? `\nWardrobe: ${b.wardrobe_note}` : ''}`).join('\n\n')}
Lines in this clip, in order (use their ids; never rewrite them):
${clip.line_ids.map(id => `${id} ${nameOf(lines[id].speaker)}${lines[id].voiceover ? ' (V.O.)' : ''}${lines[id].delivery ? ` (${lines[id].delivery})` : ''}: "${lines[id].text}"`).join('\n')}
${staging ? `CONTINUITY (every shot must keep it; describe each person's position in the shot actions to match): ${staging}\n` : ''}Cast performance notes: ${clip.voices.map(v => `${nameOf(v)}: ${cast[v]?.performance}`).join(' | ')}
Production notes for every clip: ${script.production_notes.filter(n => !MUSIC_NOTE.test(n)).join(' | ')}${clip.shots?.length ? `\nThe storyboard's shot list for this clip (keep its framing and order unless the fix below changes it):\n${clip.shots.map(s => `${s.start}-${s.end}s ${s.action}${s.line_id ? ` [${s.line_id}]` : ''}`).join('\n')}` : ''}${note ? `\n\nREVIEWER'S FIX FOR THIS REMAKE (the previous take was rejected). It OVERRIDES the script beats, the production notes and the earlier take wherever they disagree, and every affected shot must visibly show it: ${note}` : ''}`)];
    content.push(text(`Write the timed shot list covering 0-${clip.duration}s exactly, in the script's order. Each line of dialogue sits in its own shot line with enough time (about 2.5 words per second, never more than 4). Keep the talking going: a silent visual beat gets 1-2 s (a key story action up to 3 s), lines follow each other with short natural pauses, and no stretch without speech runs longer than about 3 s unless this clip has no lines at all. Give key moments slow verbs ("slowly", "holds") inside that time. The last ~1 s has no dialogue. Keep everything except dialogue out of quotes; never put directions inside the line. Liquids get a named colour (never red unless the script says blood or the liquid is the red cayenne oil). Mark exact=true for lines that must be word-perfect.`));
    r00 = await claude(settings, { system: `You are a director writing the timed shot list for one ${MODELS.videoLabel} clip of a vertical drama ad. The model knows only what you write; it cannot read the script. NEVER ask for captions, subtitles, on-screen text, title cards, week markers or any text over the picture: the editor adds all text afterwards, and a video model that draws text ruins the clip. Spoken lines are heard, never written on screen.` + SOUND_RULE + (teamRules().length ? ` TEAM RULES (always apply): ${teamRules().join(' | ')}` : ''), content, schema: SHOTS_SCHEMA, maxTokens: 12000 });
  }
  const r = cleanShots(r00, clip);
  // ---- assemble in the fixed order
  const productBase = clip.product ? await productBlock(project, settings, script, plan) : '';
  // a reviewer who wants the product less prominent must win over the standard 'label to camera' product block
  const product = productBase && /half[- ]hidden|hidden|behind|in the background|not (be )?(the )?(main )?focus|subtle|less prominent|tucked|out of focus|barely/i.test(must)
    ? `${productBase} IN THIS CLIP THE PRODUCT IS NOT THE FOCUS: keep it small, partly hidden and away from the centre of frame exactly as the required change says; do not face the label to camera, do not give it a close-up.` : productBase;
  const { prompt } = assemblePrompt({ script, style, plan, clip, whoLines, voiceLines, videoLines, product, staging, must, r });
  if (prompt.length > MODELS.maxPrompt) throw new Error(`${clip.id}: its prompt is ${prompt.length.toLocaleString()} characters and HappyWan takes at most ${MODELS.maxPrompt.toLocaleString()}; shorten its shot texts or guidelines`);
  const req = { id: clip.id, duration: clip.duration, prompt, image_urls: images, audio_urls: startFrame ? [] : audios, video_urls: videos, ...(startFrame ? { image_url: startFrame } : {}), shots: r.shots, note, compiledAt: Date.now() };
  writeJSON(path.join(fdir(project, 'clips'), reqName || `${clip.id}${note ? '.take2' : ''}.json`), req);
  return req;
}
const fmt = (x) => (Math.round(x * 10) / 10).toString();

/** What the Blender layout video is for, and which stand-in is who. Wording after HappyWan's prompt guide ("Clay render
 *  and structure reference": match the camera movement, cuts and spatial layout of @Video1; map each coloured figure to a
 *  character; take nothing else) and the 2026-12-12 layout research (name what to ignore; the video wins over the text
 *  on position and camera; no "replace"/"change" verbs, which can turn a reference into an edit).
 *  clip.layout_people: ['the dark-brown figure ... corresponds to Malik', ...] or { castId: 'the dark-brown figure ...' }. */
/** The clip's layout video(s): clip.layout is a file, or [{file, start, end}] when the clip is longer than one
 *  reference may be (Revana: 30 s a file, 45 s in all). Paths are relative to the ad's factory folder. */
export function layoutParts(project, clip) {
  if (!clip?.layout) return [];
  const abs = (f) => (path.isAbsolute(f) ? f : path.join(fdir(project), f));
  if (Array.isArray(clip.layout)) return clip.layout.map(p => ({ file: abs(p.file), start: Number(p.start), end: Number(p.end) }));
  return [{ file: abs(clip.layout), start: 0, end: Number(clip.duration) }];
}

export function layoutLines(clip, nameOf, parts = [{ start: 0, end: clip.duration }]) {
  const lp = clip.layout_people || {};
  const map = (Array.isArray(lp) ? lp : Object.entries(lp).map(([id, d]) => `${d} corresponds to ${nameOf(id)}`)).join('; ');
  const fm = (x) => (Math.round(x * 10) / 10).toString();
  const what = parts.length > 1
    ? `${parts.map((pt, i) => `@Video${i + 1}`).join(' and ')} (videos 1 to ${parts.length}) are, one after the other, a clay-render layout of this exact clip: ${parts.map((pt, i) => `@Video${i + 1} is ${fm(pt.start)}-${fm(pt.end)}s of the clip (its own 0s is the clip's ${fm(pt.start)}s)`).join(', ')}. They show`
    : '@Video1 (video 1) is a clay-render layout of this exact clip:';
  const vid = parts.length > 1 ? 'the layout videos' : '@Video1';
  return [`${what} plain grey boxes for the place and simple coloured stand-in figures for the people, each posed where the person is and showing where their hands rest. Match ${parts.length > 1 ? 'their' : 'its'} camera movement, cuts and spatial layout: each shot's camera position, height, angle and framing, every camera move, every cut at the same second, how long each shot lasts, and the character blocking, where each person stands, sits or crouches and which way they face.${map ? ` In ${vid}, ${map}.` : ''} Each grey box becomes the real object its size and place suggest, exactly as in the place's image. Take nothing else from ${vid}: not its shapes, colours, materials or flat grey light, no stand-in figures and no sound. The stand-ins only mark where each person's arms and hands rest; real people keep their arms and hands where the words say, in front of them and in view, and move them naturally. If the words below and ${vid} disagree on where someone is or on the camera, follow ${vid}. The result is photoreal live action: every person looks exactly like their image above (face, skin, hair, build, clothes) and moves, breathes and acts naturally, in the place's own light; no capsules, no mannequins, no grey or untextured surfaces, no CGI look.`];
}
