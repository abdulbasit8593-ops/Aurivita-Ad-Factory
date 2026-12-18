// Stage 3 (section 6): clip plan + still list + cost quote. This is the one stop: the user approves the quote.
import fs from 'fs';
import path from 'path';
import { fdir, claude, imageBlock, text, writeJSON, readJSON, log, words } from './util.js';
import { quote, models } from './provider.js';
import { scrubScript, scrubStyle } from './ost.js';
import { voiceMechanism } from './voiceover.js';
import { standardShots, catalogShots, otherProduct } from '../lib/product.js';
import { MODELS, PRODUCT_PICK, BRAND_RULES, PRODUCT_FACTS } from '../brand.js';
import { loadMemory } from '../lib/memory.js';

// The team's rules (data/memory.json, the Memory page) go to the planner too: the user's AV WK 49_50 lessons (wide
// first, establishing beats, script order, phone calls, no text, props only per script, no music) are planning rules.
const teamLessons = () => { try { return loadMemory().rules.filter(r => r.enabled !== false && ['all', 'planning', 'prompt'].includes(r.applyTo || 'all')).map(r => `- ${r.text}`); } catch { return []; } };

const str = { type: 'string' };
const strArr = { type: 'array', items: str };
const obj = (properties) => ({ type: 'object', additionalProperties: false, required: Object.keys(properties), properties });
const STILL_KINDS = ['cast', 'face', 'set', 'look', 'wardrobe', 'final_hero', 'offer', 'product_scene', 'mechanism_live', 'mechanism_xray', 'mechanism_keyframe', 'special_format'];
const CLIP_KINDS = ['hook', 'drama', 'mechanism_problem', 'mechanism_fix', 'offer', 'montage', 'other'];

const PLAN_SCHEMA = obj({
  clips: { type: 'array', items: obj({
    id: { ...str, description: 's01, s02... in story order (hook clips first)' },
    kind: { type: 'string', enum: CLIP_KINDS },
    hook_id: { ...str, description: 'H1/H2... for hook clips, "" for the body' },
    beats: strArr,
    line_ids: { ...strArr, description: 'every line id spoken in this clip, in order' },
    duration: { type: 'number', description: 'seconds, 4-45 (HappyWan makes up to 45 s: one continuous scene per clip, cut where the place or time changes)' },
    location: str,
    summary: str,
    images: { ...strArr, description: 'ordered reference images for this clip: still ids and/or product photo ids (product:1...). Max 16. For each person the cast still then the face close-up, then the location set, then body look / wardrobe locks, then product.' },
    voices: { ...strArr, description: 'cast ids of the speakers, most lines first (max 3 get audio samples)' },
    lead_look: str,
    product: { type: 'boolean' },
    voice_from: { type: 'array', items: obj({ speaker: str, clip: str }), description: 'for each speaker, the earlier clip whose generated voice is cut as the sample; empty for clips that create voices' },
  }) },
  stills: { type: 'array', items: obj({
    id: { ...str, description: 'e.g. cast_denise, set_kitchen, look_denise_2, wardrobe_denise_gala, offer, xray_belly' },
    kind: { type: 'string', enum: STILL_KINDS },
    cast_id: { ...str, description: 'cast id or ""' },
    label: { ...str, description: 'how the video prompt names this image, e.g. "Denise, 47, the lead" / "the break room" / "Denise\'s body at look 2"' },
    prompt: { ...str, description: 'the full image prompt, following the templates, ending with STYLE_STILL' },
    refs: { ...strArr, description: 'input images in order: earlier still ids, product photo ids (product:1), brief picture files (brief:<file>) or a reference video frame (ref_frame:<seconds>)' },
    check: { ...str, description: 'what the vision check must confirm for this still' },
  }) },
  voice_sources: { type: 'array', items: obj({ speaker: str, clip: str, reason: str }) },
  mechanism_style: { ...str, description: 'the shared 3D style block if the ad has a mechanism sequence, else ""' },
  notes: strArr,
});

const RULES = `PLANNING RULES (follow exactly)
Splitting:
- One clip covers 8-45 seconds (HappyWan makes up to 45 s): keep a continuous scene in one place in one clip, and cut where the place or the time changes. Inside a clip the actions happen one after another, each in its own timed shot. A phone call or a short sequence that cuts between two places may share one clip when the shots name each place.
- Speech rate: plan about 2.5 words per second of dialogue (fast arguments up to 3, never above 4). If the words don't fit, add seconds; never cram.
- Keep the talking going: drama ads lose viewers in dead air. A silent visual beat gets 1-2 seconds (a key story action such as a fall or a reveal up to 3), and a dialogue clip has at most about 3 seconds of silence in total besides its ~1 s end. Montage, mechanism and b-roll clips with no lines may stay visual. End every clip with about 1 s where nobody speaks, so no line is cut off.
- Hooks are two or three clips (about 35 s total), split where the story turns: setup, discovery, confrontation. Each hook opening (H1, H2...) gets its own clips; H1 is the main ad's opening.
- Mechanism (3D) sequences: two reveal clips of about 15 s each, plus one fix animation of about 20 s.
- The direct-to-camera offer is two or three clips of 18-24 s, each about 40-50 words.
- A weekly transformation montage is one clip per one or two weeks, about 15 s each.
- Every line id appears in exactly one clip.
Stills (the asset bible, nano-banana-pro, 9:16):
- cast: each character in main wardrobe, medium shot, fitting setting. Template: "<Name>, a <age>-year-old <ethnicity/nationality> <role>, <build in concrete terms>, <skin>, <hair>, <jewelry>, <expression>. She wears <wardrobe, no logos>. <Setting and light>. Medium shot from the <knees/waist> up. <STYLE_STILL>". Keep the lead's hands empty.
- face: for every character at every age, a tight close-up of the face from chin to forehead, front-lit, eyes open and sharp, real skin texture with pores, fine lines and natural colour, a calm neutral expression, refs [their cast still]. HappyWan copies faces from these: every clip that shows the character carries the cast still AND the face still.
- Real people: everyone in a reference video, a brief picture or another brand's ad is a real actor. Use them only for age, ethnicity, build, hair styling, wardrobe, setting and framing; every character gets an ORIGINAL face described in words. Never write "use the face of", "her exact bone structure", "same face as the woman in image N" or similar about a reference frame (ref_frame:) or brief picture (brief:), and never put those in a cast still's refs. Even when the brief says to use the same cast or characters as another ad, recreate them as new fictional people with the same look and role. The video model refuses every clip whose picture looks like a real person (2026-12-07: three Spanish ads lost every clip this way).
- set: each location EMPTY of people; name the light source and time of day; end with the blank-screens rule.
- look (transformation ads): the lead from the shins up, same plain setting, same fitted outfit ("a fitted opaque plain sleeveless tank top covering the belly to the waistband, grey shorts"), front view. CHAIN them: look 2 refs [cast still, look 1], look 3 refs [cast still, look 2]... Template: "Image 1 is <Name>; image 2 is her body last week. She is the exact same woman as image 1: same face, same skin, same hair, same jewelry. Only her body size changes. <outfit and framing>. In <light>. Look <n>: visibly smaller than image 2, about 15 pounds lighter: <specific changes>. <STYLE_STILL>". Look 1 refs [cast still]. A heavy body must read heavy, not pregnant: "Her weight is spread everywhere like a heavy middle-aged woman, not a pregnancy: a wide thick waist, love handles, a round hard belly with a roll over the waistband, heavy hips and thighs, thick upper arms, a puffy face and double chin."
- wardrobe: one still per important special outfit (event, final reveal), refs [cast still].
- final_hero: the lead at her final look in the payoff outfit, refs [cast still, last look].
- offer: the lead at her final look facing camera holding the product, refs [final look or hero, product photos].
- product_scene: the exact product shot to match (e.g. a hand holding the product toward camera), refs [product photos, and a brief reference_frame if the script points to one].
- mechanism_live: the lead in her scene, close medium shot, torso fills the frame. mechanism_xray: an image edit of mechanism_live: "Edit image 1. Keep everything in image 1 exactly the same: the same person, face, pose, clothes, setting, framing, camera angle and light. Add only an x-ray anatomy overlay: her shirt turns softly see-through and <the system> glows through it: <colors, shapes, where it sits>. No text." mechanism_keyframe: macro 3D keyframes in ONE shared 3D style (healthy flowing, blocked, body-region cutaway, one or two regions personal to the lead made with her cast still as a ref). Only the real ingredient ever appears; no plants or invented ingredients.
- special_format: security-camera feed, phone screen picture, steamy bathroom etc.; describe the format's texture (grain, night vision, compression, no interface).
- Every still prompt ends with "Every sign, label, logo, screen and paper in frame is blank." (only the real product label may show words).
- Use REAL product photos (product:N) as refs for any still that shows the product. The first ones come from the brand product sheet and show exactly how the pouch and the softgels must look and be held. Pick at most 2 per still or clip: the closest match to the shot (pouch front for label shots, pouch in hand for showing it, softgels in palm for taking them, softgels pinched for a softgel close-up, pouch on a table for still lifes and the end card). Stage product shots like the matching product-sheet shot.
- The product: ${PRODUCT_FACTS.pouch} Softgels: ${PRODUCT_FACTS.softgels}
- Age versions: a character shown at several ages (a boy at 10, 16 and 27; a father in his 40s and his 70s) gets one cast still per age with its own cast id, and every age keeps the same continuity marker (a mole, a scar, eye colour).
- Brand rules: ${BRAND_RULES.join(' ')}
Clip references:
- images: for everyone on screen their cast still and their face close-up, the set still, the body-look still for the lead's look in that clip, wardrobe locks, product photos when the product appears, mechanism keyframes for 3D clips. Max 16, cast first.
- voices: speakers in order of line count. A clip can carry at most 3 voice samples.
Voice bootstrapping:
- For every speaking character choose voice_sources: the first clip where they speak calmly (no screaming, crying, moaning, or speech over music), preferring clips where many characters speak calmly (usually the hook and first scenes).
- voice_from: for each speaker in a clip that is not that speaker's voice source, the clip their sample comes from. Clips with empty voice_from are wave 1.`;

/** A stable key for a product photo (used to hide one for a single ad). */
export const photoKey = (p) => `${p.source}:${path.basename(p.path)}`;

/** The product photos to use: the brand product sheet first (the standard every ad follows), then this
 *  project's own uploads, the catalog photos, and up to 2 product crops from the script's pictures. */
export function productPhotos(project, script) {
  const dir = fdir(project, 'product');
  const own = fs.readdirSync(dir).filter(f => /\.(png|jpe?g|webp)$/i.test(f) && !f.startsWith('.')).map(f => ({ path: path.join(dir, f), label: `product photo ${f}`, kind: 'other', source: 'uploaded' }));
  const fromBrief = (script?.brief_images || []).flatMap(b => [
    ...(b.kind === 'product_photo' && b.path ? [{ path: b.path, label: b.note || 'product photo from the script', kind: 'other', source: 'script' }] : []),
    ...(b.product_crops || []).filter(c => fs.existsSync(c.path)).map(c => ({ path: c.path, label: `${c.what} (from the script's pictures)`, kind: 'other', source: 'script' })),
  ]);
  // an ad for another product never gets the brand sheet or catalog photos
  const other = otherProduct(project);
  const standard = other ? [] : standardShots().map(r => ({ path: r.path, label: `${r.label} (brand product sheet)`, kind: r.kind || 'other', source: 'standard' }));
  const catalog = other ? [] : catalogShots().map(r => ({ path: r.path, label: r.label, kind: /bottle/i.test(r.file) ? 'bottle_catalog' : 'pack_catalog', source: 'brand' }));
  const hidden = new Set(project.factoryInputs?.hiddenPhotos || []);
  const keep = (x) => !hidden.has(photoKey(x));
  const list = [...standard.filter(keep), ...own, ...catalog.filter(keep), ...fromBrief.slice(0, 2).filter(keep)]; // a removed script photo is not replaced by the next crop
  return list.slice(0, 12).map((p, i) => ({ id: `product:${i + 1}`, ...p }));
}

const PICK = PRODUCT_PICK;
/** The product-sheet photos that best match a shot description (max 2). */
export function pickProduct(desc, photos) {
  const kinds = PICK.filter(([re]) => re.test(desc || '')).map(([, k]) => k);
  if (!kinds.length || /\b(hold|holds|holding|show|shows|showing|hands? (her|him|it)|pulls? out|takes? out)\b/i.test(desc || '')) kinds.push('pouch_in_hand');
  const ids = [];
  for (const k of kinds) { const p = photos.find(x => x.kind === k); if (p && !ids.includes(p.id)) ids.push(p.id); if (ids.length === 2) break; }
  if (!ids.length && photos[0]) ids.push(photos[0].id);
  return ids;
}

/** Point an existing plan at the current product sheet (Claude tokens only: no new plan, no generation).
 *  Claude re-picks the 1-2 best product-sheet shots for every clip and still that shows the product
 *  (keyword match as a fallback); the PRODUCT block is rewritten at the next compile. */
export async function refreshPlanProduct(project, settings, { reload = () => project, depth = 0 } = {}) {
  const file = path.join(fdir(project, 'plan'), 'clips.json');
  const plan = readJSON(file); if (!plan) return false;
  const script = readJSON(path.join(fdir(project, 'script'), 'script.json'));
  const photos = productPhotos(project, script);
  const isP = (id) => String(id).startsWith('product:');
  const items = [
    ...plan.clips.filter(c => c.images.some(isP) || c.product).map(c => ({ id: c.id, what: c.summary })),
    ...plan.stills.filter(s => (s.refs || []).some(isP)).map(s => ({ id: s.id, what: `${s.label}. ${String(s.prompt || '').slice(0, 400)}` })),
  ];
  if (!items.length) { plan.photos = photos; writeJSON(file, plan); fs.rmSync(path.join(fdir(project, 'plan'), 'product-block.json'), { force: true }); return true; }
  let picks = {};
  try {
    const r = await claude(settings, { system: 'You match shots to product reference photos.', maxTokens: 6000,
      schema: { type: 'object', additionalProperties: false, required: ['picks'], properties: { picks: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['id', 'product'], properties: { id: str, product: strArr } } } } },
      content: [text(`Product reference photos:\n${photos.map(p => `${p.id} [${p.kind}] ${p.label}`).join('\n')}\n\nShots that show the product:\n${items.map(x => `${x.id}: ${x.what}`).join('\n')}\n\nFor each shot pick 1 or 2 photo ids whose product view best matches what the shot shows (the pouch held to camera -> pouch in hand; the label close -> pouch front; softgels tipped into a hand -> softgels in palm; one softgel close-up -> softgels pinched; the pouch standing on a table -> pouch on table). Prefer the brand product sheet photos (the first ones).`)] });
    for (const x of r.picks) picks[x.id] = x.product.filter(id => photos.some(p => p.id === id)).slice(0, 2);
  } catch (e) { log(project, `Product sheet: couldn't match shots with the AI (${e.message}); matched by keywords instead.`, 'warn'); }
  const choose = (id, desc) => (picks[id]?.length ? picks[id] : pickProduct(desc, photos));
  for (const c of plan.clips) {
    if (!c.images.some(isP) && !c.product) continue;
    c.images = [...c.images.filter(id => !isP(id)), ...choose(c.id, c.summary)].slice(0, MODELS.maxImages);
  }
  for (const s of plan.stills) {
    if (!(s.refs || []).some(isP)) continue;
    s.refs = [...s.refs.filter(id => !isP(id)), ...choose(s.id, s.label)];
  }
  // the photos may have changed while Claude was matching: re-match against the latest set
  const cur = reload() || project;
  if (depth < 2 && productPhotos(cur, script).map(photoKey).join('|') !== photos.map(photoKey).join('|')) return refreshPlanProduct(cur, settings, { reload, depth: depth + 1 });
  plan.photos = photos; plan.productSheetAt = Date.now();
  writeJSON(file, plan);
  fs.rmSync(path.join(fdir(project, 'plan'), 'product-block.json'), { force: true });
  log(cur, `Product photos: ${items.length} product shot(s) re-matched to the current photos.`);
  return true;
}

export function lineIndex(script, clip = null) {
  const idx = {};
  for (const b of script.beats) b.lines.forEach((l, i) => { l.id = l.id || `${b.id}.${i + 1}`; idx[l.id] = { ...l, beat: b.id }; });
  // A clip may say only PART of a line (Ad 15 s27a2, 2026-12-13: the end of B30.3, after the edit cut the line between
  // two takes). The part must be the script's own words, word for word, so the script itself never changes.
  const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  for (const [id, part] of Object.entries(clip?.line_text || {})) {
    if (!idx[id]) throw new Error(`${clip.id}: line_text names ${id}, which is not in the script`);
    if (!norm(idx[id].text).includes(norm(part))) throw new Error(`${clip.id}: line_text for ${id} must be the script's own words: "${part}" is not part of "${idx[id].text}"`);
    idx[id] = { ...idx[id], text: norm(part), part: true };
  }
  return idx;
}

export async function planClips(project, settings, script0, style0) {
  const script = scrubScript(script0); const style = scrubStyle(style0); // the edit draws all on-screen text
  const lines = lineIndex(script);
  const photos = productPhotos(project, script);
  const content = [text(`SCRIPT (structured):\n${JSON.stringify(script, (k, v) => (k === 'path' ? undefined : v))}`)];
  content.push(text(`STYLE_STILL: ${style.style_still}\nSTYLE_VIDEO: ${style.style_video}\nProduct facts: ${JSON.stringify(script.product)}${project.factoryInputs?.productFacts ? `\nExtra product facts from the user: ${project.factoryInputs.productFacts}` : ''}`));
  if (photos.length) { content.push(text(`Real product photos available as refs: ${photos.map(p => `${p.id} (${p.label})`).join('; ')}`)); for (const p of photos) content.push(await imageBlock(p.path, 500)); }
  const frames = (script.brief_images || []).filter(b => b.kind === 'reference_frame').slice(0, 8);
  if (frames.length) { content.push(text('Framing references from the brief (use them to plan shots; refer to one as brief:<file> in a still\'s refs only when a still must copy that framing):')); for (const f of frames) { content.push(text(`brief:${f.file} – beats ${f.beat_ids.join(', ')}: ${f.note}`)); content.push(await imageBlock(f.path, 700)); } }
  const lessons = teamLessons();
  if (lessons.length) content.push(text(`THE TEAM'S RULES (each one is a mistake the user already had to point out; where they differ from the planning rules below, these win):\n${lessons.join('\n')}`));
  // the user's own decisions for this ad (factory/decisions-user.json) and the lines they will add themselves
  const decided = readJSON(path.join(fdir(project), 'decisions-user.json'));
  if (decided) content.push(text(`THE USER'S DECISIONS FOR THIS AD (follow them exactly):\n${Object.entries(decided).filter(([k]) => k !== 'at').map(([k, v]) => `- ${k.replace(/_/g, ' ')}: ${v}`).join('\n')}`));
  const skipped = Object.entries(lines).filter(([, l]) => l.skip).map(([id, l]) => `${id} "${l.text}"`);
  if (skipped.length) content.push(text(`LINES NOT MADE (the user adds them after the video is complete): ${skipped.join('; ')}. Plan no clip, shot or still for them; the ad ends before them.`));
  content.push(text(`${RULES}\n\nPlan every clip of the ad (all hooks and the whole body) and every still they need.`));
  const plan = await claude(settings, { system: `You are the producer of an AI-generated vertical drama ad (${MODELS.videoLabel} video on Revana, nano-banana-pro stills). You plan clips and the reference stills so faces, bodies, rooms, wardrobe, voices and the product stay consistent. You follow the planning rules exactly.`, content, schema: PLAN_SCHEMA, maxTokens: 128000, timeoutMin: 60 });

  finalizePlan(plan, lines, photos);
  // 3D explanation clips get the explanation as voice-over instead of playing silent after it (see voiceover.js)
  const rawFile = path.join(fdir(project, 'script'), 'script.json'); const raw = readJSON(rawFile);
  if (raw && voiceMechanism(raw, plan).length) { writeJSON(rawFile, raw); finalizePlan(plan, lineIndex(scrubScript(raw)), photos); }
  writeJSON(path.join(fdir(project, 'plan'), 'clips.json'), plan);
  log(project, `Stage 3: ${plan.clips.length} clips (${plan.clips.reduce((a, c) => a + c.duration, 0)} s), ${plan.stills.length} stills planned.`);
  return plan;
}

/** At most 2 product photos per clip or still: the planner's first picks. */
const capProduct = (ids) => { let n = 0; return ids.filter(id => !String(id).startsWith('product:') || ++n <= 2); };

/** Deterministic checks on Claude's plan: line coverage and order, words, durations, voices, limits. */
export function finalizePlan(plan, lines, photos) {
  const stillIds = new Set(plan.stills.map(s => s.id));
  const photoIds = new Set(photos.map(p => p.id));
  const order = Object.keys(lines); const pos = Object.fromEntries(order.map((id, i) => [id, i]));
  const group = (c) => (c.hook_id && c.hook_id !== 'H1' ? c.hook_id : 'main'); // alternate hooks may reuse lines
  const seenBy = {}; const seen = new Set();
  for (const c of plan.clips) {
    const s = seenBy[group(c)] = seenBy[group(c)] || new Set();
    // a line marked skip in script.json (the user adds it later, e.g. Ad 15's last three VO lines) is never generated
    c.line_ids = c.line_ids.filter(id => lines[id] && !lines[id].skip && !s.has(id)); c.line_ids.forEach(id => { s.add(id); seen.add(id); });
    c.images = capProduct([...new Set(c.images.filter(id => stillIds.has(id) || photoIds.has(id)))]).slice(0, MODELS.maxImages);
  }
  for (const id of Object.keys(lines)) if (!seen.has(id) && !lines[id].skip) { // a line no clip took: give it to the clip holding its beat
    const host = plan.clips.find(c => c.beats.includes(lines[id].beat)) || plan.clips[plan.clips.length - 1];
    host.line_ids.push(id); seen.add(id); plan.notes.push(`Line ${id} was not assigned; added to ${host.id}.`);
  }
  for (const c of plan.clips) c.line_ids.sort((a, b) => pos[a] - pos[b]);
  // voice dependencies come from the voice sources (a speaker's sample is cut from their source clip)
  const src = Object.fromEntries((plan.voice_sources || []).map(v => [v.speaker, v.clip]));
  for (const c of plan.clips) {
    c.words = c.line_ids.reduce((a, id) => a + words(lines[id].text).length, 0);
    const need = Math.ceil(c.words / 2.5 + 0.4 * c.line_ids.length + 1.0);
    if (need > c.duration) c.duration = need;
    // no paid dead air: a clip with lines gets only a few seconds of silent visuals on top of its speech. 2026-12-11
    // (user review of AV WK 49_50 v1): every scene now opens on a silent wide shot and key beats get their pauses, so
    // drama clips get 7 s of room, and a storyboard planned by hand (keep_beats) keeps every silent shot it planned.
    const room = /montage|mechanism|product|offer/.test(c.kind || '') ? 6 : 7;
    if (c.words && !c.keep_beats && c.duration > need + room) { plan.notes.push(`${c.id}: ${c.duration}s planned for ${c.words} words; shortened to ${need + room}s so it doesn't fill with pauses.`); c.duration = need + room; }
    if (c.duration > MODELS.planMaxClip) plan.notes.push(`${c.id} needs ${c.duration}s for ${c.words} words; capped at ${MODELS.planMaxClip} s (split it if lines rush).`);
    c.duration = Math.max(MODELS.minClip, Math.min(MODELS.planMaxClip, Math.round(c.duration)));
    const counts = {}; c.line_ids.forEach(id => { counts[lines[id].speaker] = (counts[lines[id].speaker] || 0) + 1; });
    c.voices = [...new Set([...c.voices, ...Object.keys(counts)])].filter(v => counts[v]).sort((a, b) => counts[b] - counts[a]);
    const deps = new Map((c.voice_from || []).filter(v => v.clip !== c.id).map(v => [v.speaker, v.clip]));
    for (const sp of c.voices) { const s = src[sp] || plan.clips.find(x => x.voices?.includes(sp))?.id; if (s && s !== c.id && !deps.has(sp)) deps.set(sp, s); }
    c.voice_from = [...deps].map(([speaker, clip]) => ({ speaker, clip }));
  }
  for (const s of plan.stills) s.refs = capProduct(s.refs || []);
  plan.photos = photos;
  return plan;
}

/** Price the plan from the provider's own quote endpoint (never a remembered rate). */
export async function quotePlan(project, settings, plan, resolution) {
  const key = settings.videoApiKey;
  const ms = key ? await models(key).catch(() => []) : [];
  const sd = ms.find(m => MODELS.videoAliases.includes(m.id)); const nb = ms.find(m => m.id === MODELS.still);
  const durs = [...new Set(plan.clips.map(c => c.duration))];
  const listPps = sd?.price?.usd?.[resolution] ?? MODELS.pricePerSecond[resolution] ?? MODELS.pricePerSecond['720p'];
  const per = {};
  // no Revana key yet: price from the list price (the real quote replaces it once the key is in Settings)
  for (const d of durs) per[d] = key ? (await quote(key, MODELS.video, { prompt: 'quote', duration: d, resolution, aspect_ratio: '9:16', audio: true }).catch(() => ({ usd: listPps * d }))).usd : listPps * d;
  // stills are made on Google Flow (FlowPilot, Nano Banana 3): no Revana dollars; the Revana price only for the fallback
  const stillUsd = (settings.stillProvider || 'flowpilot') !== 'revana' ? 0 : key ? (await quote(key, MODELS.still, { prompt: 'quote', resolution: '2K', aspect_ratio: '9:16' }).catch(() => ({ usd: nb?.price?.usd?.['2K'] ?? MODELS.stillUsd }))).usd : MODELS.stillUsd;
  const seconds = plan.clips.reduce((a, c) => a + c.duration, 0);
  // reference videos are billed too: Revana charges their seconds at the clip's per-second rate (2026-12-10: s01 18 s
  // was $1.32 alone and $2.85 with its 20.5 s reference scene)
  const { clipRefs, refPieces } = await import('./refvideo.js');
  const refMap = clipRefs(project);
  // Blender layout videos (2026-12-12) are reference videos too: their seconds are billed at the same rate
  const layoutSec = (c) => (Array.isArray(c.layout) ? c.layout.reduce((b, p) => b + (Number(p.end) - Number(p.start)), 0) : c.layout ? c.duration : 0);
  const refSeconds = plan.clips.reduce((a, c) => a + (c.layout ? layoutSec(c) : refPieces(refMap, c.id).reduce((b, p) => b + (p.end - p.start), 0)), 0);
  const refVideo = refSeconds * listPps;
  const video = plan.clips.reduce((a, c) => a + per[c.duration], 0) + refVideo;
  const stills = plan.stills.length * stillUsd;
  const buffer = video * 0.10;
  const bal = key ? await (await import('./provider.js')).balance(key).catch(() => null) : null;
  const hooks = [...new Set(plan.clips.map(c => c.hook_id).filter(Boolean))];
  const mainSec = plan.clips.filter(c => !c.hook_id || c.hook_id === 'H1').reduce((a, c) => a + c.duration, 0);
  const q = {
    resolution, clips: plan.clips.length, seconds, mainSeconds: mainSec, hooks, refSeconds: round(refSeconds), refVideo: round(refVideo), refClips: plan.clips.filter(c => c.layout || refPieces(refMap, c.id).length).length, layoutClips: plan.clips.filter(c => c.layout).length,
    video: round(video), stills: round(stills), stillCount: plan.stills.length, stillUsd, buffer: round(buffer), total: round(video + stills + buffer),
    pricePerSecond: listPps, model: MODELS.video, modelLabel: MODELS.videoLabel, listPrice: !key, balance: bal, quotedAt: Date.now(),
    note: 'The finished ad runs 10-25% longer than the script timing, because the model needs pauses around lines.',
  };
  writeJSON(path.join(fdir(project, 'plan'), 'quote.json'), q);
  return q;
}
const round = (x) => Math.round(x * 100) / 100;
export const loadPlan = (project) => readJSON(path.join(fdir(project, 'plan'), 'clips.json'));
