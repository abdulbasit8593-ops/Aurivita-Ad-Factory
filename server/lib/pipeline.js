import fs from 'fs';
import { record as recordActivity, logCategory } from './activity.js';
import path from 'path';
import { EventEmitter } from 'events';
import { getSettings, getProject, saveProject, projectDir, fileUrl, DIRS, DATA, isDeleted } from './store.js';
import { askJSON } from './claude.js';
import { probe, extractFrames, extractAudio, dims, assemble } from './ffmpeg.js';
import { transcribe, synthesize } from './speech.js';
import { generateClip } from './videoProvider.js';
import { activeModel, estimateScene, revanaQuote } from './costs.js';
import { addObservation, memoryBlock, promptTail } from './memory.js';
import { productRefs, showsProduct, productRules } from './product.js';
import { styleBlock } from './library.js';

export const events = new EventEmitter();

/** Global settings with this project's model overrides applied (Claude model, video model, resolution). */
export function settingsFor(project) {
  const s = getSettings();
  const o = project?.overrides || {};
  for (const k of ['claudeModel', 'videoModel', 'videoResolution']) if (o[k]) s[k] = o[k];
  return s;
}
events.setMaxListeners(100);
const emit = (type, payload) => events.emit('event', { type, at: Date.now(), ...payload });

export function log(project, msg, level = 'info') {
  if (!isDeleted(project.id)) recordActivity({ kind: 'tool', level: level === 'error' ? 'error' : level === 'warn' ? 'warn' : 'info', category: logCategory(msg), who: 'system', projectId: project.id, projectName: project.customTitle || project.meta?.title || project.name, message: msg });
  project.log = project.log || [];
  project.log.push({ t: Date.now(), level, msg });
  if (project.log.length > 500) project.log.splice(0, project.log.length - 500);
  saveProject(project);
  emit('log', { projectId: project.id, msg, level });
}

// ---------- live activity (what the tool is doing right now, with a learned time estimate) ----------
const TIMINGS = path.join(DIRS.renders, '..', 'timings.json');
function loadTimings() { try { return JSON.parse(fs.readFileSync(TIMINGS, 'utf8')); } catch { return {}; } }
export function recordTiming(phase, sec) {
  if (!(sec > 0)) return;
  const t = loadTimings(); const e = t[phase] || { avg: sec, n: 0 };
  e.avg = Math.round((e.avg * e.n + sec) / (e.n + 1)); e.n = Math.min(e.n + 1, 20); t[phase] = e;
  fs.writeFileSync(TIMINGS, JSON.stringify(t, null, 1));
}
export function etaFor(phase, fallback) { const e = loadTimings()[phase]; return e ? e.avg : fallback; }
/** Set what the project is doing now; `etaSec` is the expected time for this step. */
export function setActivity(project, phase, detail, etaSec, extra = {}) {
  project.activity = phase ? { phase, detail, startedAt: Date.now(), etaSec: Math.round(etaSec || 0), ...extra } : null;
  publish(project);
}

// ---------- pause + live project objects ----------
/** Projects the user paused: running loops stop before starting the next clip (clips already generating finish). */
const pausedIds = new Set();
export const isPaused = (id) => pausedIds.has(id);
export function setPaused(id, on) { if (on) pausedIds.add(id); else pausedIds.delete(id); }
/** The in-memory object a running job is using, so pause/actions/recovery change the same object instead of a stale disk copy. */
export const live = new Map();
export const liveProject = (id) => live.get(id) || getProject(id);

export function publish(project) {
  saveProject(project);
  emit('project', { project: view(project) });
}

/** Project as the client sees it: file paths turned into URLs. */
/** A small picture that identifies the ad: the first frame of the full ad, else any cut, the progress preview,
 *  the first reference still, a picture from the script, or a legacy clip. */
function coverOf(p) {
  const f = p.factory;
  if (f) {
    const cuts = Object.values(f.reviews || {}).filter(r => r.versions?.length);
    const first = (rs) => { for (const r of rs) { const t = r.versions.at(-1).thumbs?.find(Boolean); if (t) return t; } return null; };
    const cur = first([...cuts.filter(r => r.kind === 'full' && !r.archived), ...cuts.filter(r => !r.archived)]); if (cur) return cur;
    if (f.roughCut?.thumbs?.find(Boolean)) return f.roughCut.thumbs.find(Boolean);
    const old = first(cuts); if (old) return old;
    try {
      const dir = path.join(DATA, 'renders', p.id, 'factory');
      const st = JSON.parse(fs.readFileSync(path.join(dir, 'stills', 'stills.json'), 'utf8'));
      const hit = Object.values(st).find(x => x?.path && fs.existsSync(x.path)); if (hit) return fileUrl(hit.path);
    } catch { /* no stills */ }
    try {
      const bm = path.join(DATA, 'renders', p.id, 'factory', 'brief-media');
      const img = fs.readdirSync(bm).filter(x => !x.startsWith('.') && /\.(jpe?g|png|webp)$/i.test(x)).sort()[0]; if (img) return fileUrl(path.join(bm, img));
    } catch { /* no pictures */ }
  }
  return null;
}

export function view(p) {
  if (!p) return p;
  const v = JSON.parse(JSON.stringify(p));
  if (v.brief?.path) v.brief.url = fileUrl(v.brief.path);
  if (v.reference) {
    v.reference.url = fileUrl(v.reference.path);
    v.reference.frames = (v.reference.frames || []).map(f => ({ ...f, url: fileUrl(f.path) }));
    v.reference.heroFrameUrl = fileUrl(v.reference.heroFramePath);
    v.reference.audioUrl = fileUrl(v.reference.audioPath);
  }
  for (const s of v.scenes || []) { s.clipUrl = fileUrl(s.clipPath); s.voUrl = fileUrl(s.voPath); s.takes = (s.takes || []).map(t => ({ ...t, url: fileUrl(t.path) })); }
  if (v.output?.path) v.output.url = fileUrl(v.output.path);
  if (v.preview?.path) v.preview.url = fileUrl(v.preview.path);
  if (v.bible) { const f = (x) => x && fileUrl(x); v.bible = { ...v.bible, characters: (v.bible.characters || []).map(c => ({ ...c, url: f(c.path) })), locations: (v.bible.locations || []).map(l => ({ ...l, url: f(l.path) })), voices: (v.bible.voices || []).map(x => ({ ...x, url: f(x.path) })) }; }
  v.sequences = (v.sequences || []).map(q => ({ ...q, url: fileUrl(q.outPath || q.clipPath), rawUrl: fileUrl(q.clipPath), takes: (q.takes || []).map(t => ({ ...t, url: fileUrl(t.outPath || t.path) })) }));
  v.characterSheets = (v.characterSheets || []).map(c => ({ ...c, url: fileUrl(c.path) }));
  v.cover = coverOf(p);
  return v;
}

// ---------- Claude schemas ----------
const SCENE_SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['n', 'section', 'shot_category', 'speech_type', 'speaker', 'characters', 'title', 'duration_sec', 'voiceover', 'visual_description', 'broll_prompt', 'shot_type', 'camera_motion', 'onscreen_text', 'mood'],
  properties: {
    n: { type: 'integer' },
    speech_type: { type: 'string', enum: ['dialogue', 'narration', 'none'], description: 'dialogue = a character on camera says the line; narration = an off-screen voice; none = no speech in this shot' },
    speaker: { type: 'string', description: 'Exact cast name of who speaks (must match a cast entry), or "Narrator", or empty' },
    characters: { type: 'array', items: { type: 'string' }, description: 'Cast names visible in this shot' },
    section: { type: 'string', description: "Which part of the ad this scene belongs to, using the script's own act/section names when it has them (e.g. 'Hook', 'Hook 2', 'Act I – The Confrontation', 'Problem', 'Discovery', 'Proof', 'Offer', 'CTA'). The opening hook must be labelled starting with 'Hook'." },
    shot_category: { type: 'string', enum: ['talent', 'product', 'lifestyle', 'hands_closeup', 'environment', 'text_graphic', 'other'], description: 'What kind of visual must be generated: talent = people on camera, product = product hero/macro, lifestyle = people living the result, hands_closeup = hands/detail inserts, environment = places/establishing, text_graphic = cards or UI' },
    title: { type: 'string', description: 'Short scene label, 2-5 words' },
    duration_sec: { type: 'number', description: 'Scene length in seconds, 2-10' },
    voiceover: { type: 'string', description: 'The exact words spoken in this shot (a character\'s line or narration) from the script. Empty string if nobody speaks.' },
    visual_description: { type: 'string', description: "The brief's visual direction for this scene, faithfully restated" },
    broll_prompt: { type: 'string', description: 'Production-ready text-to-video prompt: subject, action, setting, lighting, lens/camera, mood. 1-3 sentences. No on-screen text, no logos.' },
    shot_type: { type: 'string', description: 'e.g. close-up, medium, wide, POV, product macro' },
    camera_motion: { type: 'string', description: 'e.g. static, slow push-in, handheld, orbit' },
    onscreen_text: { type: 'string', description: 'Caption / text overlay called for by the brief, or empty string' },
    mood: { type: 'string' },
  },
};

const BRIEF_SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['title', 'product', 'hook', 'target_audience', 'total_duration_sec', 'style_notes', 'cast', 'scenes'],
  properties: {
    title: { type: 'string' },
    cast: {
      type: 'array', description: 'Every speaking or recurring character, plus "Narrator" if the script has voiceover. Appearance and voice must be reused word-for-word in every scene so the model keeps them consistent.',
      items: { type: 'object', additionalProperties: false, required: ['name', 'appearance', 'voice'], properties: {
        name: { type: 'string' },
        appearance: { type: 'string', description: '40-70 words: age, ethnicity/skin tone, build, hair, face, wardrobe, accessories. Ordinary, non-famous features; never resemble a celebrity.' },
        voice: { type: 'string', description: '15-30 words: perceived age, pitch/timbre, accent, pace, energy, emotional default. e.g. "woman late 40s, warm low alto, slight Texas drawl, measured, wounded dignity"' },
      } },
    },
    product: { type: 'string' },
    hook: { type: 'string', description: 'The opening hook line' },
    target_audience: { type: 'string' },
    total_duration_sec: { type: 'number' },
    style_notes: { type: 'string', description: 'Overall visual style, grading, pacing to keep consistent across every B-roll prompt' },
    scenes: { type: 'array', items: SCENE_SCHEMA },
  },
};

const REFERENCE_SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['summary', 'ad_format', 'characters', 'visual_style', 'voiceover', 'structure', 'hero_frame', 'prompt_style_guide'],
  properties: {
    summary: { type: 'string' },
    ad_format: { type: 'string', description: 'e.g. UGC testimonial, founder story, problem/solution, listicle' },
    characters: {
      type: 'array', items: {
        type: 'object', additionalProperties: false,
        required: ['label', 'description', 'role', 'frames'],
        properties: {
          label: { type: 'string', description: 'e.g. "Woman, 60s, grey bob"' },
          description: { type: 'string', description: 'Detailed, reusable visual description: age, build, hair, skin, wardrobe, expression - enough to regenerate this person consistently' },
          role: { type: 'string', description: 'presenter / customer / hands-only / etc.' },
          frames: { type: 'array', items: { type: 'integer' }, description: '1-based frame numbers where this character appears' },
        },
      },
    },
    visual_style: {
      type: 'object', additionalProperties: false,
      required: ['color_grading', 'lighting', 'camera', 'setting', 'pacing', 'text_overlays'],
      properties: {
        color_grading: { type: 'string' }, lighting: { type: 'string' }, camera: { type: 'string' },
        setting: { type: 'string' }, pacing: { type: 'string' }, text_overlays: { type: 'string' },
      },
    },
    voiceover: {
      type: 'object', additionalProperties: false,
      required: ['present', 'tone', 'pace', 'voice_description', 'key_lines'],
      properties: {
        present: { type: 'boolean' }, tone: { type: 'string' }, pace: { type: 'string' },
        voice_description: { type: 'string', description: 'Perceived gender/age/accent/energy of the narrator' },
        key_lines: { type: 'array', items: { type: 'string' } },
      },
    },
    structure: {
      type: 'array', items: {
        type: 'object', additionalProperties: false, required: ['segment', 'frames', 'purpose'],
        properties: { segment: { type: 'string' }, frames: { type: 'string' }, purpose: { type: 'string' } },
      },
    },
    hero_frame: { type: 'integer', description: '1-based index of the frame that best shows the main character / look, to use as an image-to-video reference' },
    prompt_style_guide: { type: 'string', description: 'Max 60 words, appended to every B-roll prompt of a DIFFERENT ad. Only transferable look: color grade, lighting quality, lens/camera feel, image texture, casting style, energy. Never mention this ad\'s specific location, props, story, dialogue, captions or on-screen text.' },
  },
};

const QA_SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['verdict', 'score', 'summary', 'issues', 'revised_prompt'],
  properties: {
    verdict: { type: 'string', enum: ['pass', 'fix'], description: 'fix when the clip has a visible AI error or does not match the scene; pass when it is usable in a real ad' },
    score: { type: 'integer', description: '1-10 overall usability' },
    summary: { type: 'string', description: 'One sentence for the editor' },
    issues: {
      type: 'array', items: {
        type: 'object', additionalProperties: false, required: ['category', 'severity', 'description'],
        properties: {
          category: { type: 'string', enum: ['anatomy', 'text_artifacts', 'physics', 'continuity', 'prompt_mismatch', 'style_mismatch', 'speech', 'casting', 'quality', 'framing', 'other'], description: 'Visual execution problems only (speech = the speaking character is not visibly talking / mouth does not move / wrong person talks; casting = character does not match the cast bible or resembles a celebrity). Never policy, compliance, brand-safety or messaging concerns.' },
          severity: { type: 'string', enum: ['low', 'medium', 'high'] },
          description: { type: 'string' },
        },
      },
    },
    revised_prompt: { type: 'string', description: 'Rewritten B-roll prompt that would avoid the issues (same scene, same style). Empty string if the clip passes.' },
  },
};

// ---------- Step 1: parse the brief ----------
export async function parseBrief(project, settings = settingsFor(project)) {
  if (!project.brief) throw new Error('No brief uploaded for this project.');
  project.status = 'parsing';
  log(project, `Parsing brief with ${settings.claudeModel}…`);
  const parseStart = Date.now();
  setActivity(project, 'analyzing-script', 'Reading the script and planning scenes', etaFor('parse-part', 150));

  const ref = project.reference?.analysis;
  const system = `You are a senior creative director and video editor at a direct-response ad agency. You turn an ad script brief into a production-ready scene list for an AI video pipeline that will generate B-roll for every scene, record the voiceover, and cut the final ad.

Rules:
- Keep the brief's scene order. Use the brief's scene-by-scene visual explanations as the source of truth; do not invent scenes it does not imply. Split a scene only if it clearly needs two different shots.
- voiceover must be the exact words spoken in that shot from the script (fix only obvious typos). Keep all script words; nothing gets dropped.
- This is performed drama: when a character says a line, speech_type is "dialogue", speaker is that character, and the shot shows them speaking on camera. Use "narration" only where the script marks voiceover/VO. Silent inserts (hands, product, environment) are "none".
- Build the cast list first and reuse each character's appearance and voice text verbatim in every broll_prompt where they appear. Ordinary, non-famous faces.
- If the brief gives durations use them. Otherwise estimate from the voiceover at ~2.6 words per second (minimum 2s, maximum 10s). Scenes with no voiceover: 2-4s.
- broll_prompt is for a text-to-video model: concrete subject, action, setting, lighting, lens and camera move, mood. Photoreal unless the brief says otherwise. Never ask for on-screen text, captions, logos or brand names in the footage. Keep people consistent across scenes by repeating the same character description each time they appear.
- style_notes captures the one look that every scene shares.
- title is the ad concept name only: no format tags such as (UGC 9:16), aspect ratios, platform names or version numbers. Every ad is vertical 9:16.
- Long scripts (VSLs, multi-minute stories) still get one scene per shot change, but keep each field tight: broll_prompt 1-2 sentences, visual_description 1 sentence, no repetition of the style notes inside scenes.${ref ? `

A reference video was analyzed. Match it closely: reuse its characters (by description), color grading, lighting, camera language, setting and energy in every broll_prompt. Reference style guide:
${ref.prompt_style_guide}
Characters: ${ref.characters.map(c => `${c.label}: ${c.description}`).join(' | ')}` : ''}${castBlock(project)}${styleBlock('planning')}${memoryBlock(settings.videoModel, 'planning')}`;

  let data, usage;
  if (project.brief.kind === 'pdf') {
    const content = [
      { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: fs.readFileSync(project.brief.path).toString('base64') } },
      { type: 'text', text: 'Here is the ad script brief (PDF above). Produce the scene list.' },
    ];
    ({ data, usage } = await askJSON({ settings, system, content, schema: BRIEF_SCHEMA, maxTokens: 128000 }));
    project.usage = addUsage(project.usage, usage);
  } else {
    const parts = splitScript(project.brief.text, 18000);
    if (parts.length === 1) {
      ({ data, usage } = await askJSON({ settings, system, content: [{ type: 'text', text: `Ad script brief:\n\n${project.brief.text}\n\nProduce the scene list.` }], schema: BRIEF_SCHEMA, maxTokens: 128000 }));
      project.usage = addUsage(project.usage, usage);
    } else {
      // Long VSLs: plan part by part so the scene list never outgrows one response, then merge.
      log(project, `Long script (${Math.round(project.brief.text.length / 1000)}k characters): planning in ${parts.length} parts…`);
      const all = [];
      for (let i = 0; i < parts.length; i++) {
        const partStart = Date.now();
        setActivity(project, 'analyzing-script', `Planning scenes · part ${i + 1} of ${parts.length}`, etaFor('parse-part', 150) * (parts.length - i), { step: i + 1, steps: parts.length });
        const prior = all.length ? `Earlier parts already produced ${all.length} scenes (last section: "${all[all.length - 1].section}", last scene: "${all[all.length - 1].title}"). Continue from there: do not repeat earlier scenes, reuse the same section names where the script continues a section, and keep every character description identical to earlier parts.` : '';
        const content = [{ type: 'text', text: `This is part ${i + 1} of ${parts.length} of ONE ad script; the parts are consecutive. ${prior}\n\nScript part ${i + 1}:\n\n${parts[i]}\n\nProduce the scene list for this part only. Fill title/product/hook/target_audience/total_duration_sec/style_notes for the whole ad as best you can from what you have seen.` }];
        const r = await askJSON({ settings, system, content, schema: BRIEF_SCHEMA, maxTokens: 128000 });
        project.usage = addUsage(project.usage, r.usage);
        if (!data) data = r.data;
        all.push(...r.data.scenes);
        log(project, `Part ${i + 1}/${parts.length}: ${r.data.scenes.length} scenes (${all.length} so far).`);
        recordTiming('parse-part', (Date.now() - partStart) / 1000);
        publish(project);
      }
      data = { ...data, scenes: all };
      usage = { input_tokens: 0, output_tokens: 0 };
    }
  }
  data.title = String(data.title || '').replace(/\s*[\(\[–-]\s*(UGC|9:16|16:9|4:5|1:1|vertical|TikTok|Reels|Shorts)[^\)\]]*[\)\]]?\s*$/i, '').trim() || data.title;
  project.cast = (data.cast || []).map(c => ({ name: c.name, appearance: c.appearance, voice: c.voice }));
  project.meta = { title: data.title, product: data.product, hook: data.hook, audience: data.target_audience, totalDuration: data.total_duration_sec, styleNotes: data.style_notes };
  if (!project.name || project.name === project.brief.filename) project.name = data.title || project.name;
  const previous = project.scenes || [];
  project.scenes = data.scenes.map((s, i) => {
    const old = previous.find(o => o.n === i + 1);
    const keepClip = old?.clipPath && fs.existsSync(old.clipPath);
    return {
      n: i + 1, section: s.section || 'Scenes', category: s.shot_category || 'other', speechType: s.speech_type || (s.voiceover ? 'dialogue' : 'none'), speaker: s.speaker || '', characters: s.characters || [], title: s.title, duration: clamp(s.duration_sec, 1.5, 12), voiceover: s.voiceover, visual: s.visual_description,
      prompt: s.broll_prompt, shotType: s.shot_type, cameraMotion: s.camera_motion, onscreenText: s.onscreen_text, mood: s.mood,
      // keep already-paid clips (marked stale because the prompt changed); voiceover is re-synthesized if the line changed
      status: keepClip ? 'stale' : 'pending', clipPath: keepClip ? old.clipPath : null, costUsd: keepClip ? old.costUsd : null,
      generationId: keepClip ? old.generationId : null, videoModel: keepClip ? old.videoModel : null, generatedAt: keepClip ? old.generatedAt : null,
      qa: keepClip ? old.qa : null, generations: old?.generations || 0, voPath: old?.voPath || null, voText: old?.voText || null, error: null,
    };
  });
  if (previous.length && previous.length !== data.scenes.length) log(project, `Scene count changed ${previous.length} → ${data.scenes.length}; clips beyond the new count are no longer referenced.`, 'warn');
  project.status = 'ready';
  if (parts_single_timing(project)) recordTiming('parse-part', (Date.now() - parseStart) / 1000);
  project.activity = null;
  log(project, `Brief parsed: ${project.scenes.length} scenes, ~${Math.round(project.scenes.reduce((a, s) => a + s.duration, 0))}s. (AI so far: ${project.usage.input.toLocaleString()} in / ${project.usage.output.toLocaleString()} out tokens)`);
  publish(project);
  return project;
}

/** Text block describing uploaded character sheets, for Claude prompts. */
function castBlock(project) {
  const sheets = (project.characterSheets || []).filter(c => c.description);
  if (!sheets.length) return '';
  return `\n\nCharacter sheets were uploaded. These are the exact people to cast; describe them identically in every scene where they appear:\n${sheets.map(c => `- ${c.label}: ${c.description}`).join('\n')}`;
}

const SHEET_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['label', 'description', 'role_guess'],
  properties: {
    label: { type: 'string', description: 'Short handle, e.g. "Tasha – Black woman, 60s, silver bob"' },
    description: { type: 'string', description: 'Precise, reusable prompt text: age, ethnicity/skin tone, build, hair, face, wardrobe, accessories, expression and energy. 40-80 words.' },
    role_guess: { type: 'string', description: 'Likely role in the ad, e.g. presenter, customer, family member' },
  },
};

/** Claude turns a character sheet image into reusable casting text. */
export async function describeCharacterSheet(project, sheet, settings = settingsFor(project)) {
  setActivity(project, 'reading-sheet', `The AI is reading the character sheet "${sheet.filename}"`, etaFor('sheet', 25));
  const mime = /\.png$/i.test(sheet.path) ? 'image/png' : /\.webp$/i.test(sheet.path) ? 'image/webp' : 'image/jpeg';
  const content = [
    { type: 'image', source: { type: 'base64', media_type: mime, data: fs.readFileSync(sheet.path).toString('base64') } },
    { type: 'text', text: `This is a character sheet / reference image for a person who must appear consistently in an AI-generated ad${project.meta?.title ? ` ("${project.meta.title}")` : ''}. Describe the person so a text-to-video model can recreate them exactly.` },
  ];
  const { data, usage } = await askJSON({ settings, system: 'You write precise casting descriptions for video generation prompts. Be specific and visual; no commentary.', content, schema: SHEET_SCHEMA, maxTokens: 8000 });
  sheet.label = data.label; sheet.description = data.description; sheet.role = data.role_guess; sheet.status = 'done';
  project.usage = addUsage(project.usage, usage);
  log(project, `Character sheet "${sheet.filename}" read: ${data.label}.`);
  project.activity = null;
  publish(project);
  return sheet;
}

/** The scenes that make up the opening hook (for a cheap preview run). */
export function hookScenes(project) {
  const scenes = project.scenes || [];
  const hook = scenes.filter(s => /^hook\b/i.test(s.section || '') || /^hook\b/i.test(s.title || ''));
  if (hook.length) {
    // only the first hook block (scripts can carry several alternate hooks)
    const first = hook[0].section;
    const block = hook.filter(s => s.section === first);
    return (block.length ? block : hook).slice(0, 12).map(s => s.n); // the whole first hook, not a fixed count
  }
  const out = []; let t = 0;
  for (const s of scenes) { out.push(s.n); t += Number(s.duration) || 0; if (t >= 8 && out.length >= 1) break; if (out.length >= 4) break; }
  return out;
}

function parts_single_timing(project) { return (project.brief?.text || '').length <= 18000 * 1.25; }

// ---------- Step 2: analyze a reference video ----------
export async function analyzeReference(project, settings = settingsFor(project)) {
  const ref = project.reference;
  if (!ref?.path) throw new Error('No reference video uploaded.');
  ref.status = 'analyzing'; ref.error = null;
  const refStart = Date.now();
  setActivity(project, 'analyzing-reference', 'Extracting frames and audio from the reference video', etaFor('reference', 90));
  log(project, 'Analyzing reference video: extracting frames and audio…');
  publish(project);
  const dir = projectDir(project.id, 'reference');
  const meta = await probe(ref.path);
  ref.duration = meta.duration; ref.width = meta.width; ref.height = meta.height;
  ref.frames = await extractFrames(ref.path, dir, 8);
  ref.audioPath = await extractAudio(ref.path, path.join(dir, 'reference-audio.mp3'));
  ref.transcript = null;
  if (ref.audioPath) {
    try {
      const t = await transcribe({ settings, audioPath: ref.audioPath });
      if (t) { ref.transcript = t.text; log(project, `Transcribed voiceover (${t.text.split(/\s+/).length} words).`); }
      else log(project, 'Audio extracted. Add an ElevenLabs key in Settings to transcribe the voiceover and clone the voice.', 'warn');
    } catch (e) { log(project, 'Transcription failed: ' + e.message, 'warn'); }
  }
  publish(project);

  log(project, `Asking ${settings.claudeModel} to pull characters, look and structure…`);
  setActivity(project, 'analyzing-reference', 'The AI is reading the frames for cast, look and structure', Math.max(30, etaFor('reference', 90) - (Date.now() - refStart) / 1000));
  const content = [];
  ref.frames.forEach((f, i) => {
    content.push({ type: 'text', text: `Frame ${i + 1} at ${f.time}s:` });
    content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: fs.readFileSync(f.path).toString('base64') } });
  });
  content.push({ type: 'text', text: `These ${ref.frames.length} frames are evenly spaced through a ${Math.round(meta.duration)}s ad (${meta.width}x${meta.height}).${ref.transcript ? `\n\nVoiceover transcript:\n${ref.transcript}` : '\n\nNo transcript is available; infer the voiceover style from what you can see.'}\n\nAnalyze this ad as a reference for generating a new ad in the same look.` });
  const system = 'You are a creative director reverse-engineering a reference video ad so a new ad can be generated in exactly the same style. Describe people precisely and reusably (age, build, hair, skin tone, wardrobe, expression). Be concrete about grading, lighting and camera. The prompt_style_guide is appended to prompts for NEW scenes in other settings, so keep it to the transferable look (grade, light, lens, texture, casting style, energy) in at most 60 words and never restate this ad\'s location, props, plot, captions or text overlays.';
  const { data, usage } = await askJSON({ settings, system, content, schema: REFERENCE_SCHEMA });
  ref.analysis = data;
  const hero = ref.frames[clamp((data.hero_frame || 1) - 1, 0, ref.frames.length - 1)];
  ref.heroFramePath = hero?.path || null;
  ref.status = 'done';
  project.usage = addUsage(project.usage, usage);
  recordTiming('reference', (Date.now() - refStart) / 1000);
  project.activity = null;
  log(project, `Reference analyzed: ${data.characters.length} character(s), format "${data.ad_format}".`);
  // Re-write existing prompts so they match the reference.
  if (project.scenes?.length) {
    log(project, 'Re-parsing brief so every B-roll prompt matches the reference…');
    publish(project);
    await parseBrief(project, settings);
  } else publish(project);
  return project;
}

// ---------- Step 3: voiceover per scene ----------
export async function generateVoiceovers(project, settings = settingsFor(project)) {
  if (settings.videoProvider !== 'mock') {
    // Real runs: dialogue and narration are performed inside the generated clip (native speech), no TTS track.
    for (const sc of project.scenes) sc.voPath = null;
    return;
  }
  const dir = projectDir(project.id, 'vo');
  const voiceId = project.voiceId || settings.elevenLabsVoiceId;
  for (const sc of project.scenes) {
    if (!sc.voiceover?.trim()) { sc.voPath = null; continue; }
    if (sc.voPath && fs.existsSync(sc.voPath) && sc.voText === sc.voiceover) continue;
    const out = path.join(dir, `scene-${String(sc.n).padStart(2, '0')}.mp3`);
    await synthesize({ settings, text: sc.voiceover, out, voiceId });
    sc.voPath = out; sc.voText = sc.voiceover;
    const d = (await probe(out)).duration;
    // Scene length follows the voiceover so picture and sound stay in sync.
    sc.duration = clamp(Math.max(sc.duration, d + 0.35), 1.5, 15);
    publish(project);
  }
  log(project, `Voiceover ready (${settings.speechProvider === 'elevenlabs' && settings.elevenLabsKey ? 'ElevenLabs' : 'local macOS voice'}).`);
  publish(project);
}

// ---------- Step 4: B-roll per scene ----------
export async function generateScene(project, sc, settings = settingsFor(project), { kind = 'generate' } = {}) {
  const { width, height } = dims(settings.aspectRatio);
  const dir = projectDir(project.id, 'clips');
  sc.status = 'generating'; sc.error = null; sc.startedAt = Date.now(); project.reviewDismissed = false;
  const out = path.join(dir, `scene-${String(sc.n).padStart(2, '0')}.mp4`);
  archiveTake(project, sc);
  setActivity(project, 'generating', `Generating scene ${sc.n} · ${sc.title}`, etaFor('clip', 220), { scene: sc.n });
  const look = (project.reference?.analysis?.prompt_style_guide || project.meta?.styleNotes || '').replace(/\s+/g, ' ').trim().slice(0, 420);
  const sheets = (project.characterSheets || []).filter(c => c.description && fs.existsSync(c.path));
  const sheetCast = sheets.length && project.useCharacterSheets !== false ? ` Cast reference: ${sheets.map(c => c.description).join(' / ').slice(0, 500)}.` : '';
  const learned = promptTail(settings.videoModel);
  const { speechLine, wantAudio, castLine } = speechFor(project, sc);
  const houseLook = styleBlock('prompt');
  const lookLine = look || houseLook;
  // the real product photos ride along whenever the shot shows the pack or bottle
  const useSheets = sheets.length && project.useCharacterSheets !== false;
  const prods = !useSheets && showsProduct(`${sc.prompt} ${sc.visual || ''}`) ? productRefs().slice(0, 2) : [];
  const prodLead = prods.length ? `${prods.map((r, i) => `@Image${i + 1} is ${r.label}.`).join(' ')} ${productRules()}\n` : '';
  const prompt = `${prodLead}${sc.prompt.trim()}${castLine}${sheetCast}${speechLine} One single continuous shot with no cuts or scene changes. No on-screen text, captions, subtitles, logos or signage.${learned ? ` ${learned}` : ''}${lookLine ? ` Look and grade: ${lookLine}` : ''}`;
  // Expected cost, logged before anything is spent
  let est = null;
  try {
    const model = await activeModel(settings);
    est = estimateScene(model, sc);
    if (model) {
      const q = await revanaQuote(settings, { duration: est.duration, resolution: est.resolution }).catch(() => null);
      if (q?.quoted_usd != null) est.quotedUsd = q.quoted_usd;
      log(project, `Scene ${sc.n}: expected cost $${(est.quotedUsd ?? est.usd).toFixed(2)} (${model.id}, ${est.duration}s @ ${est.resolution || 'default'}, $${model.pps}/s).`);
    }
  } catch { /* estimate is best-effort */ }
  const startedAt = Date.now();
  try {
    const result = await generateClip({
      settings, prompt, duration: Math.ceil(speechDuration(sc)), aspect: settings.aspectRatio, width, height,
      referenceImagePath: project.reference?.heroFramePath || null,
      referenceImagePaths: referenceFrames(project),
      characterSheetPaths: project.useCharacterSheets !== false ? sheets.map(c => c.path) : [],
      referenceMedia: prods.length ? { images: prods.map(r => r.path), audios: [] } : null,
      wantAudio,
      out, label: `SCENE ${sc.n} · ${sc.title}`,
      onLog: (m) => log(project, `Scene ${sc.n}: ${m}`),
      onSubmit: (id) => { sc.pendingGen = { id, out, duration: Math.ceil(speechDuration(sc)), at: Date.now() }; publish(project); },
    });
    sc.pendingGen = null;
    if (prods.length) log(project, `Scene ${sc.n}: Tavio product photos attached (${prods.map(r => r.file).join(', ')}).`);
    sc.clipPath = out; sc.status = 'done'; sc.generatedAt = Date.now(); if (sc.qa?.status === 'done') sc.lastQa = sc.qa; sc.qa = null;
    try {
      const info = await probe(out);
      sc.clipHasAudio = !!info.hasAudio && wantAudio;
      if (sc.clipHasAudio && info.duration > 0) sc.duration = Math.round(info.duration * 100) / 100; // performed line sets the shot length
    } catch { sc.clipHasAudio = false; }
    sc.costUsd = result?.costUsd ?? null; sc.generationId = result?.generationId || null; sc.videoModel = result?.model || settings.videoProvider;
    sc.generations = (sc.generations || 0) + 1;
    project.ledger = project.ledger || [];
    project.ledger.push({
      t: Date.now(), n: sc.n, title: sc.title, kind, provider: settings.videoProvider, model: sc.videoModel,
      resolution: est?.resolution || settings.videoResolution, duration: est?.duration || Math.ceil(sc.duration),
      expectedUsd: est ? (est.quotedUsd ?? est.usd) : null, costUsd: Number(sc.costUsd) || 0, generationId: sc.generationId,
      seconds: Math.round((Date.now() - startedAt) / 1000),
    });
    project.videoCostUsd = Math.round(project.ledger.reduce((a, l) => a + (Number(l.costUsd) || 0), 0) * 100) / 100;
    project.clipsGenerated = project.ledger.length;
    recordTiming('clip', (Date.now() - startedAt) / 1000);
    log(project, `Scene ${sc.n} clip ready${sc.costUsd > 0 ? ` – charged $${Number(sc.costUsd).toFixed(2)}` : ''}. Project spend so far: $${project.videoCostUsd.toFixed(2)}.`);
    publish(project);
    if (settings.autoReview !== false && settings.videoProvider !== 'mock') await reviewScene(project, sc, settings);
  } catch (e) {
    sc.status = 'error'; sc.error = e.message; sc.pendingGen = null;
    log(project, `Scene ${sc.n} failed: ${e.message}`, 'error');
  }
  publish(project);
}

// ---------- Step 4b: Claude QA on a generated clip ----------
export async function reviewScene(project, sc, settings = getSettings()) {
  if (!sc.clipPath || !fs.existsSync(sc.clipPath)) throw new Error('No clip to review.');
  sc.qa = { status: 'reviewing' };
  const qaStart = Date.now();
  setActivity(project, 'checking', `The AI is checking scene ${sc.n} for AI errors`, etaFor('qa', 50), { scene: sc.n });
  try {
    const dir = projectDir(project.id, `qa/scene-${String(sc.n).padStart(2, '0')}`);
    const frames = await extractFrames(sc.clipPath, dir, 4);
    const content = [];
    frames.forEach((f, i) => {
      content.push({ type: 'text', text: `Clip frame ${i + 1} (${f.time}s):` });
      content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: fs.readFileSync(f.path).toString('base64') } });
    });
    content.push({ type: 'text', text: `These frames are evenly spaced through an AI-generated clip for scene ${sc.n} "${sc.title}" of a direct-response ad.\n\nScene brief: ${sc.visual}\nPrompt used: ${sc.prompt}\nSpeech in this shot: ${sc.speechType === 'dialogue' ? `${sc.speaker || 'a character'} speaks on camera: "${sc.voiceover}"` : sc.speechType === 'narration' ? `narration: "${sc.voiceover}"` : 'none'}${(project.cast || []).length ? `\nCast bible: ${(project.cast || []).filter(c => (sc.characters || []).includes(c.name)).map(c => `${c.name}: ${c.appearance}`).join(' | ')}` : ''}${project.reference?.analysis?.prompt_style_guide ? `\nReference style guide: ${project.reference.analysis.prompt_style_guide}` : ''}\n\nInspect the clip for AI generation errors and decide whether it is usable.` });
    const system = 'You are a meticulous post-production QA lead reviewing AI-generated footage for paid social ads. Look for: extra or malformed fingers/limbs, warped faces, melting or morphing objects, garbled text or fake captions/logos baked into the image, impossible physics, wrong product, inconsistent characters between frames, wrong framing for a vertical ad, blur/low quality, and mismatch with the scene brief or reference style. Be strict but practical: minor softness is fine; anything a viewer would notice is a fix. When verdict is fix, write a revised prompt that keeps the same scene and style but steers the model away from the problems (e.g. simpler hand actions, fewer people, no signage). For dialogue scenes the named character must be visibly speaking (mouth movement across frames) and match the cast bible; flag silent mouths, the wrong speaker, or any celebrity likeness.' + styleBlock('qa') + " Judge ONLY the visual execution of the footage. Never comment on advertising policy, platform compliance (Meta, TikTok, Google), brand safety, health claims, body-image or messaging ethics, or the ad's concept, script or voiceover content; those are out of scope and must never appear in the summary, the issues or the revised prompt. The revised prompt must keep the exact same scene content, people, action and message and change only how it is shot or described to the model." + memoryBlock(settings.videoModel, 'qa');
    const { data, usage } = await askJSON({ settings, system, content, schema: QA_SCHEMA, maxTokens: 16000 });
    const previous = sc.qa?.status === 'done' ? sc.qa : (sc.lastQa || null);
    data.issues = (data.issues || []).filter(i => !isPolicyTalk(i.description));
    if (data.verdict === 'fix' && !data.issues.some(i => i.severity !== 'low')) { data.verdict = 'pass'; data.score = Math.max(data.score, 7); data.summary = data.summary && !isPolicyTalk(data.summary) ? data.summary : 'Visually usable.'; data.revised_prompt = ''; }
    if (isPolicyTalk(data.summary)) data.summary = data.issues[0]?.description || 'Visually usable.';
    sc.qa = { status: 'done', verdict: data.verdict, score: data.score, summary: data.summary, issues: data.issues, revisedPrompt: data.revised_prompt, reviewedAt: Date.now(), frames: frames.map(f => f.path) };
    project.usage = addUsage(project.usage, usage);
    log(project, `Scene ${sc.n} QA: ${data.verdict.toUpperCase()} (${data.score}/10) – ${data.summary}`, data.verdict === 'fix' ? 'warn' : 'info');
    // ---- learn from it
    const model = sc.videoModel || settings.videoModel;
    const issues = (data.issues || []).filter(i => i.severity !== 'low').map(i => `${i.category}: ${i.description}`).join('; ');
    if (data.verdict === 'fix') {
      addObservation({ source: 'qa', model, projectId: project.id, projectName: project.name, scene: sc.n, outcome: 'fix', text: `Prompt: "${sc.prompt.slice(0, 220)}" → problems: ${issues || data.summary}` });
    } else if (sc.fixAttempt) {
      addObservation({ source: 'fix-worked', model, projectId: project.id, projectName: project.name, scene: sc.n, outcome: 'pass', text: `Earlier problems: ${sc.fixAttempt.problems}. Fixed by prompt: "${sc.prompt.slice(0, 260)}" (${sc.fixAttempt.by}).` });
    } else if (sc.userEdited) {
      addObservation({ source: 'user-edit', model, projectId: project.id, projectName: project.name, scene: sc.n, outcome: 'pass', text: `User-written prompt passed QA ${data.score}/10: "${sc.prompt.slice(0, 260)}"` });
    }
    if (data.verdict === 'pass') { sc.fixAttempt = null; sc.userEdited = false; }
    recordTiming('qa', (Date.now() - qaStart) / 1000);
  } catch (e) {
    sc.qa = { status: 'error', error: e.message };
    log(project, `Scene ${sc.n} QA failed: ${e.message}`, 'warn');
  }
  publish(project);
}

const FINAL_SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['verdict', 'score', 'summary', 'scene_notes', 'recommended_regenerate'],
  properties: {
    verdict: { type: 'string', enum: ['approve', 'revise'] },
    score: { type: 'integer', description: '1-10 readiness of the whole draft' },
    summary: { type: 'string', description: '2-3 sentences for the editor: what works, what breaks' },
    scene_notes: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['n', 'severity', 'note'], properties: { n: { type: 'integer' }, severity: { type: 'string', enum: ['low', 'medium', 'high'] }, note: { type: 'string' } } } },
    recommended_regenerate: { type: 'array', items: { type: 'integer' }, description: 'Scene numbers that should be regenerated before this ad can run. Only clearly broken ones.' },
  },
};

/** Claude watches the assembled draft and decides whether it is ready to submit. Never regenerates by itself. */
export async function reviewFinalCut(project, settings = settingsFor(project)) {
  if (!project.output?.path || !fs.existsSync(project.output.path)) throw new Error('No draft to review yet.');
  project.finalReview = { status: 'reviewing' };
  const frStart = Date.now();
  setActivity(project, 'reviewing-draft', 'The AI is watching the whole draft before it is submitted', etaFor('final-review', 75));
  try {
    const dir = projectDir(project.id, 'qa/final');
    const frames = await extractFrames(project.output.path, dir, Math.min(12, Math.max(6, (project.output.timeline || []).length + 2)));
    const timeline = (project.output.timeline || []).map(t => `scene ${t.n} ${t.start.toFixed(1)}–${(t.start + t.duration).toFixed(1)}s`).join(', ');
    const sceneQa = project.scenes.filter(s => s.qa?.status === 'done').map(s => `#${s.n} ${s.title}: ${s.qa.verdict} ${s.qa.score}/10 – ${s.qa.summary}`).join('\n');
    const content = [];
    frames.forEach((f, i) => { content.push({ type: 'text', text: `Draft frame ${i + 1} at ${f.time}s:` }); content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: fs.readFileSync(f.path).toString('base64') } }); });
    content.push({ type: 'text', text: `This is the assembled draft of the ad "${project.meta?.title || project.name}" (${Math.round(project.output.duration)}s). Timeline: ${timeline}.\nHook: ${project.meta?.hook || ''}\nProduct: ${project.meta?.product || ''}\n\nPer-clip QA already done:\n${sceneQa || '(none)'}\n\nJudge the whole video as it would be submitted: continuity between scenes, visible AI errors, baked-in text, caption readability, whether each shot supports its voiceover, and overall ad quality. List scene-specific problems and recommend which scenes must be regenerated. Do not recommend regenerating scenes that are merely imperfect.` });
    const system = 'You are the final reviewer before a direct-response video ad is submitted to the client. Be concrete, reference scene numbers, and separate must-fix from nice-to-have. The team pays per regenerated clip, so only recommend regenerating what is clearly broken.' + " Judge ONLY the visual execution of the footage. Never comment on advertising policy, platform compliance (Meta, TikTok, Google), brand safety, health claims, body-image or messaging ethics, or the ad's concept, script or voiceover content; those are out of scope and must never appear in the summary, the issues or the revised prompt. The revised prompt must keep the exact same scene content, people, action and message and change only how it is shot or described to the model.";
    const { data, usage } = await askJSON({ settings, system, content, schema: FINAL_SCHEMA, maxTokens: 16000 });
    project.usage = addUsage(project.usage, usage);
    const valid = new Set(project.scenes.map(s => s.n));
    data.scene_notes = (data.scene_notes || []).filter(n => !isPolicyTalk(n.note));
    if (isPolicyTalk(data.summary)) data.summary = 'Reviewed for visual execution only.';
    const recommended = [...new Set(data.recommended_regenerate.filter(n => valid.has(n) && data.scene_notes.some(x => x.n === n && x.severity === 'high')))];
    project.finalReview = { status: 'done', verdict: data.verdict, score: data.score, summary: data.summary, sceneNotes: data.scene_notes, recommended, reviewedAt: Date.now() };
    const fromQa = flaggedScenes(project).map(s => s.n);
    const all = [...new Set([...fromQa, ...recommended])].sort((a, b) => a - b);
    project.reviewPending = all.length ? { scenes: all, at: Date.now(), source: 'final' } : null;
    addObservation({ source: 'draft-review', model: settings.videoModel, projectId: project.id, projectName: project.name, outcome: data.verdict, text: `${data.score}/10 – ${data.summary} ${(data.scene_notes || []).filter(n => n.severity === 'high').map(n => `#${n.n}: ${n.note}`).join(' | ')}`.slice(0, 900) });
    recordTiming('final-review', (Date.now() - frStart) / 1000);
    log(project, `Draft review: ${data.verdict.toUpperCase()} (${data.score}/10). ${data.summary}${all.length ? ` Suggested regenerations: ${all.map(n => '#' + n).join(', ')} – waiting for your confirmation.` : ''}`, data.verdict === 'revise' ? 'warn' : 'info');
  } catch (e) {
    project.finalReview = { status: 'error', error: e.message };
    log(project, 'Draft review failed: ' + e.message, 'warn');
  }
  project.activity = null;
  publish(project);
}

const ADAPT_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['broll_prompt', 'voiceover', 'changes'],
  properties: {
    broll_prompt: { type: 'string', description: 'The full rewritten B-roll prompt for this scene' },
    voiceover: { type: 'string', description: 'The voiceover line. Identical to the current one unless the user asked to change it.' },
    changes: { type: 'string', description: 'One sentence telling the editor what you changed and why' },
  },
};

/** The user tells Claude, in plain words, what to change about one scene; Claude rewrites the prompt with full context. */
export async function adaptScene(project, sc, instruction, settings = settingsFor(project)) {
  if (!instruction?.trim()) throw new Error('Tell the AI what to change first.');
  const ref = project.reference?.analysis;
  const sheets = (project.characterSheets || []).filter(c => c.description);
  const qa = sc.qa?.status === 'done' ? sc.qa : null;
  const context = [
    `Scene ${sc.n} of "${project.meta?.title || project.name}" (${sc.section || 'no section'}, ${Number(sc.duration).toFixed(1)}s, ${sc.category || 'shot'}).`,
    `Script direction: ${sc.visual}`,
    `Current voiceover: "${sc.voiceover || ''}"`,
    `Current B-roll prompt: ${sc.prompt}`,
    qa ? `Latest QA (${qa.verdict}, ${qa.score}/10): ${qa.summary}${qa.issues?.length ? '\nIssues: ' + qa.issues.map(i => `${i.category} (${i.severity}): ${i.description}`).join('; ') : ''}${qa.revisedPrompt ? '\nClaude\'s earlier suggested rewrite: ' + qa.revisedPrompt : ''}` : 'No QA yet.',
    sc.previousPrompt && sc.previousPrompt !== sc.prompt ? `Previous prompt (before the last change): ${sc.previousPrompt}` : '',
    ref ? `Reference style guide: ${ref.prompt_style_guide}` : '',
    sheets.length ? `Cast (character sheets): ${sheets.map(c => `${c.label}: ${c.description}`).join(' | ')}` : '',
    project.meta?.styleNotes ? `Ad style notes: ${project.meta.styleNotes}` : '',
    `\nUser's instruction: ${instruction.trim()}`,
  ].filter(Boolean).join('\n');
  const system = `You revise one scene of an AI-generated video ad exactly as the user asks. Rewrite the B-roll prompt for a text-to-video model: concrete subject, action, setting, lighting, lens/camera, mood; one continuous shot; no on-screen text, captions or logos. Keep everything the user did not ask to change (characters, setting, message, duration). Change the voiceover only if the user asks. Visual execution only; no policy or compliance commentary.${styleBlock('adapt')}${memoryBlock(settings.videoModel, 'prompt')}`;
  setActivity(project, 'rewriting', `The AI is rewriting the prompt for scene ${sc.n}`, etaFor('adapt', 30), { scene: sc.n });
  let data, usage;
  try { ({ data, usage } = await askJSON({ settings, system, content: [{ type: 'text', text: context }], schema: ADAPT_SCHEMA, maxTokens: 8000 })); }
  finally { project.activity = null; }
  project.usage = addUsage(project.usage, usage);
  sc.previousPrompt = sc.prompt;
  sc.prompt = data.broll_prompt;
  if (data.voiceover && data.voiceover.trim() !== (sc.voiceover || '').trim()) sc.voiceover = data.voiceover;
  sc.userEdited = true;
  sc.adaptNote = { instruction: instruction.trim(), changes: data.changes, at: Date.now() };
  if (sc.status === 'done') sc.status = 'stale';
  log(project, `Scene ${sc.n} adapted per your note ("${instruction.trim().slice(0, 80)}"): ${data.changes}`);
  publish(project);
  return sc;
}

export const flaggedScenes = (project) => (project.scenes || []).filter(s => s.qa?.verdict === 'fix' && s.status === 'done');

/** Regenerate a set of scenes (optionally with Claude's revised prompts), re-review, re-assemble. */
export async function regenerateScenes(project, numbers, { useRevisedPrompt = true } = {}, settings = settingsFor(project)) {
  const targets = project.scenes.filter(s => numbers.includes(s.n));
  if (!targets.length) throw new Error('No scenes selected.');
  project.status = 'generating'; project.reviewPending = null;
  { const history = (project.ledger || []).map(l => l.seconds).filter(Boolean).slice(-10); project.activeRun = { kind: 'regenerate', scenes: targets.map(s => s.n), total: targets.length, startedAt: Date.now(), perClipSec: history.length ? Math.round(history.reduce((a, b) => a + b, 0) / history.length) : 200, concurrency: settings.sceneConcurrency || 1 }; }
  publish(project);
  for (const sc of targets) {
    const problems = (sc.qa?.issues || []).filter(i => i.severity !== 'low').map(i => i.category).join(', ') || sc.qa?.summary || 'QA flagged';
    if (useRevisedPrompt && sc.qa?.revisedPrompt) { sc.previousPrompt = sc.prompt; sc.prompt = sc.qa.revisedPrompt; sc.fixAttempt = { problems, by: "the AI's revised prompt" }; }
    else if (sc.qa?.verdict === 'fix') sc.fixAttempt = { problems, by: 'regeneration with the same prompt' };
    sc.lastQa = sc.qa;
  }
  log(project, `Regenerating ${targets.length} clip(s)${useRevisedPrompt ? ' with the AI\'s corrected prompts' : ''}…`);
  try {
    await pool(targets, settings.sceneConcurrency, (sc) => generateScene(project, sc, settings, { kind: 'regenerate' }));
  } finally { project.activeRun = null; publish(project); }
  finishReview(project);
  if (project.scenes.some(s => s.status === 'done')) {
    await assembleProject(project, settings);
    if (settings.autoReview !== false && settings.videoProvider !== 'mock') await reviewFinalCut(project, settings);
  }
}

function finishReview(project) {
  const flagged = flaggedScenes(project);
  if (flagged.length) {
    project.reviewPending = { scenes: flagged.map(s => s.n), at: Date.now() };
    log(project, `The AI flagged ${flagged.length} clip(s) for AI errors: ${flagged.map(s => `#${s.n}`).join(', ')}. Review them and regenerate for an extra cost if you want.`, 'warn');
  } else project.reviewPending = null;
}

/** Every regenerated clip keeps its previous take on disk, with its prompt, cost and QA, so nothing paid for is lost. */
function archiveTake(project, sc) {
  if (!sc.clipPath || !fs.existsSync(sc.clipPath)) return;
  const dir = projectDir(project.id, 'archive');
  const take = (sc.takes?.length || 0) + 1;
  const dest = path.join(dir, `scene-${String(sc.n).padStart(2, '0')}-take${take}.mp4`);
  try { fs.renameSync(sc.clipPath, dest); } catch { try { fs.copyFileSync(sc.clipPath, dest); } catch { return; } }
  sc.takes = sc.takes || [];
  sc.takes.push({ take, path: dest, generatedAt: sc.generatedAt || Date.now(), costUsd: sc.costUsd || 0, model: sc.videoModel || null, prompt: sc.prompt, duration: sc.duration, hasAudio: !!sc.clipHasAudio, qa: sc.qa?.status === 'done' ? { verdict: sc.qa.verdict, score: sc.qa.score, summary: sc.qa.summary } : null });
  log(project, `Scene ${sc.n}: previous take archived as take ${take}.`);
}

/** Bring an archived take back as the current clip (the current clip is archived in its place). */
export function restoreTake(project, sc, takeNo) {
  const t = (sc.takes || []).find(x => x.take === Number(takeNo));
  if (!t || !fs.existsSync(t.path)) throw new Error('That take is no longer on disk.');
  archiveTake(project, sc);
  const dir = projectDir(project.id, 'clips');
  const dest = path.join(dir, `scene-${String(sc.n).padStart(2, '0')}.mp4`);
  fs.copyFileSync(t.path, dest);
  sc.clipPath = dest; sc.status = 'done'; sc.generatedAt = Date.now(); sc.costUsd = t.costUsd; sc.videoModel = t.model; sc.clipHasAudio = t.hasAudio; sc.duration = t.duration || sc.duration;
  sc.qa = t.qa ? { status: 'done', ...t.qa, issues: [], revisedPrompt: '' } : null;
  sc.takes = sc.takes.filter(x => x.take !== t.take);
  log(project, `Scene ${sc.n}: restored take ${t.take} as the current clip.`);
  publish(project);
}

/** Speech handling for one scene: who talks, what they say, which voice, and whether the model must render audio. */
function speechFor(project, sc) {
  const cast = project.cast || [];
  const byName = (n) => cast.find(c => c.name && n && c.name.toLowerCase() === String(n).toLowerCase());
  const present = (sc.characters || []).map(byName).filter(Boolean);
  const castLine = present.length ? ` Characters: ${present.map(c => `${c.name} – ${c.appearance}`).join('; ')}.` : '';
  const line = (sc.voiceover || '').trim();
  const type = sc.speechType || (line ? 'dialogue' : 'none');
  if (!line || type === 'none') return { speechLine: ' No dialogue; natural ambient sound only.', wantAudio: false, castLine };
  if (type === 'narration') {
    const nar = byName('Narrator') || byName(sc.speaker);
    return { speechLine: ` An off-screen narrator (voice: ${nar?.voice || 'calm, warm, mid-40s, measured'}) says exactly: "${line}". Nobody on camera mouths these words.`, wantAudio: true, castLine };
  }
  const sp = byName(sc.speaker) || present[0];
  const who = sp ? sp.name : (sc.speaker || 'the character');
  const voice = sp?.voice ? ` Voice: ${sp.voice}.` : '';
  return { speechLine: ` ${who} speaks on camera with accurate lip sync, saying exactly: "${line}" – delivered ${sc.mood || 'naturally'}, in sync with the action.${voice} Every other character stays silent.`, wantAudio: true, castLine };
}

/** Shot length must fit the spoken line. */
function speechDuration(sc) {
  const line = (sc.voiceover || '').trim();
  if (!line || sc.speechType === 'none') return sc.duration;
  const words = line.split(/\s+/).length;
  return Math.max(Number(sc.duration) || 0, Math.min(15, words / 2.3 + 1.2));
}

/** Hero frame first, then the frames where the analyzed characters appear (deduped, max 4). */
function referenceFrames(project) {
  const ref = project.reference;
  if (!ref?.frames?.length || ref.status !== 'done') return [];
  const out = [];
  const push = (p) => { if (p && !out.includes(p) && fs.existsSync(p)) out.push(p); };
  push(ref.heroFramePath);
  for (const c of ref.analysis?.characters || []) for (const n of c.frames || []) push(ref.frames[n - 1]?.path);
  return out.slice(0, 4);
}

async function pool(items, limit, fn, stop = () => false) {
  const q = [...items];
  const workers = Array.from({ length: Math.max(1, limit) }, async () => { while (q.length && !stop()) await fn(q.shift()); });
  await Promise.all(workers);
}

// ---------- Step 5: cut it ----------
export async function assembleProject(project, settings = settingsFor(project), { only = null, preview = false } = {}) {
  const ready = project.scenes.filter(s => s.clipPath && fs.existsSync(s.clipPath) && (!only || only.includes(s.n)));
  if (!ready.length) throw new Error('No generated clips to assemble yet.');
  project.status = 'assembling';
  const pvName = only ? 'hook preview' : 'preview so far';
  log(project, `Assembling ${ready.length} scenes into the ${preview ? pvName : 'final cut'}…`);
  const asmStart = Date.now();
  setActivity(project, 'editing', `Cutting ${ready.length} clips into the ${preview ? pvName : 'draft'}`, Math.max(20, ready.length * etaFor('assemble-per-clip', 4)));
  const { width, height } = dims(settings.aspectRatio);
  const out = path.join(projectDir(project.id), `${slug(project.name)}-${preview ? 'hook-preview' : 'final'}.mp4`);
  await assemble({
    scenes: ready.map(s => ({ clip: s.clipPath, duration: s.duration, audio: s.clipHasAudio ? null : s.voPath, useClipAudio: !!s.clipHasAudio, caption: s.onscreenText || s.voiceover })),
    width, height, out, captions: settings.burnCaptions,
  });
  const meta = await probe(out);
  let t = 0;
  const timeline = ready.map(s => { const e = { n: s.n, start: Math.round(t * 100) / 100, duration: s.duration }; t += s.duration; return e; });
  const result = { path: out, duration: meta.duration, width, height, renderedAt: Date.now(), timeline, scenes: ready.map(s => s.n) };
  recordTiming('assemble-per-clip', (Date.now() - asmStart) / 1000 / Math.max(1, ready.length));
  project.activity = null;
  if (preview) {
    project.preview = result;
    project.status = project.output ? 'done' : 'ready';
    log(project, only ? `Hook preview rendered: ${Math.round(meta.duration)}s ${width}x${height}. Check it, then generate the full video when happy.` : `Preview so far rendered: ${ready.length} scenes, ${Math.round(meta.duration)}s.`);
  } else {
    project.output = result;
    project.finalReview = null;
    project.status = 'done';
    log(project, `Final cut rendered: ${Math.round(meta.duration)}s ${width}x${height}.`);
  }
  publish(project);
}

// ---------- Full run ----------
export async function runProject(id, opts = {}) {
  let project = getProject(id);
  if (!project) throw new Error('Project not found');
  const settings = settingsFor(project);
  try {
    if (project.reference?.path && project.reference.status !== 'done' && project.reference.status !== 'analyzing') await analyzeReference(project, settings);
    if (!project.scenes?.length) await parseBrief(project, settings);
    project.status = 'generating'; publish(project);
    await generateVoiceovers(project, settings);
    const only = Array.isArray(opts.only) && opts.only.length ? opts.only : null;
    live.set(project.id, project);
    project.paused = false; setPaused(project.id, false);
    const todo = project.scenes.filter(s => !s.pendingGen && (!only || only.includes(s.n)) && (opts.onlyMissing ? !(s.clipPath && s.status === 'done') : true));
    const history = (project.ledger || []).map(l => l.seconds).filter(Boolean).slice(-10);
    const perClipSec = history.length ? Math.round(history.reduce((a, b) => a + b, 0) / history.length) : 200;
    project.activeRun = { kind: opts.preview ? 'preview' : only ? 'partial' : 'full', scenes: todo.map(s => s.n), total: todo.length, startedAt: Date.now(), perClipSec, concurrency: settings.sceneConcurrency || 1 };
    publish(project);
    if (only) log(project, `${opts.preview ? 'Hook preview' : 'Partial run'}: generating ${todo.length} of ${only.length} selected scene(s).`);
    await pool(todo, settings.sceneConcurrency, (sc) => generateScene(project, sc, settings), () => isPaused(project.id));
    finishReview(project);
    const anyDone = project.scenes.some(s => s.status === 'done' && (!only || only.includes(s.n)));
    if (isPaused(project.id)) {
      project.paused = true;
      const left = project.scenes.filter(s => !(s.clipPath && s.status === 'done')).length;
      log(project, `Paused. ${left} scene(s) still to generate; clips that were already generating finished first. Press Resume to continue.`);
      if (anyDone) await assembleProject(project, settings, { preview: true });
      project.status = 'paused'; publish(project);
    } else if (opts.preview) {
      if (anyDone) await assembleProject(project, settings, { only, preview: true });
      else { project.status = 'error'; log(project, 'No hook scene finished; nothing to preview.', 'error'); publish(project); }
    } else if (anyDone) {
      await assembleProject(project, settings);
      if (settings.autoReview !== false && settings.videoProvider !== 'mock') await reviewFinalCut(project, settings);
    } else { project.status = 'error'; log(project, 'No scene finished; nothing to assemble.', 'error'); publish(project); }
  } catch (e) {
    project.status = 'error';
    log(project, e.message, 'error');
    publish(project);
  } finally {
    project.activeRun = null; project.activity = null; live.delete(project.id); publish(project);
  }
  return project;
}

// ---------- Queue ----------
const queue = [];
let running = 0;
export function enqueue(id, opts) {
  if (!queue.find(q => q.id === id)) {
    queue.push({ id, opts });
    const p = getProject(id);
    if (p) { p.status = 'queued'; publish(p); }
  }
  pump();
}
export const queueState = () => ({ queued: queue.map(q => q.id), running });
const active = new Set();
function pump() {
  const s = getSettings();
  while (running < (s.projectConcurrency || 1) && queue.length) {
    const { id, opts } = queue.shift();
    if (active.has(id)) continue;
    running++; active.add(id);
    runProject(id, opts).catch(() => {}).finally(() => { running--; active.delete(id); pump(); });
  }
}

// ---------- utils ----------
/** Policy / platform / messaging commentary is out of scope for QA; it gets dropped wherever it appears. */
export function isPolicyTalk(text = '') {
  return /\b(meta|tiktok|facebook|instagram|youtube|google ads|platform|polic(y|ies)|complian|brand[- ]safety|guidelines?|flag(ged)? (by|the ad)|shaming|self-perception|body[- ]image|sensitive|claims?|disclaimer|ethic|offensive|inappropriate)\b/i.test(String(text));
}
/** Split a long script at paragraph boundaries into parts of roughly `limit` characters. */
function splitScript(text, limit) {
  if (text.length <= limit * 1.25) return [text];
  const paras = text.split(/\n\s*\n/);
  const parts = []; let cur = '';
  for (const para of paras) {
    if (cur && (cur.length + para.length) > limit) { parts.push(cur); cur = ''; }
    cur += (cur ? '\n\n' : '') + para;
  }
  if (cur.trim()) parts.push(cur);
  return parts;
}
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, Number(v) || lo));
const slug = (s) => (s || 'ad').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'ad';
function addUsage(u = { input: 0, output: 0, calls: 0 }, usage) {
  return { input: u.input + (usage?.input_tokens || 0), output: u.output + (usage?.output_tokens || 0), calls: u.calls + 1 };
}
