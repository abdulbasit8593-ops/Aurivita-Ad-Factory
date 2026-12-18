import fs from 'fs';
import path from 'path';
import { DATA, getSettings } from './store.js';
import { askJSON } from './claude.js';
import { probe, extractFrames } from './ffmpeg.js';

/**
 * Style library: a swipe file of reference ads (any brand). Claude studies the craft of each one
 * (format, performance, dialogue delivery, casting, look, pacing, captions) and distils a house
 * style profile that every project inherits. Product, brand and claims of the swipe ads are
 * deliberately ignored; product memory stays with our own product.
 */
const FILE = path.join(DATA, 'library.json');
export const LIB_DIR = path.join(DATA, 'library');
fs.mkdirSync(LIB_DIR, { recursive: true });

/** Brand firewall: swipe ads belong to other brands. Product, brand and claim words never enter our memory. */
const BRAND_TERMS = /\b(lymph\w*|drainage|detox|toxins?|swelling|inflammation|bloat\w*|belly\s*pack|castor|supplement|serum|cream|gummies|pills?|capsules?|wrap|discount|coupon|%\s*off|free shipping|money[- ]back|guarantee)\b/gi;
export function scrubBrand(value) {
  if (typeof value === 'string') return value.replace(BRAND_TERMS, '[product]').replace(/(\[product\]\s*){2,}/g, '[product] ');
  if (Array.isArray(value)) return value.map(scrubBrand);
  if (value && typeof value === 'object') { const o = {}; for (const [k, v] of Object.entries(value)) o[k] = scrubBrand(v); return o; }
  return value;
}

export function loadLibrary() {
  try { return { items: [], profile: null, applyToAll: true, ...JSON.parse(fs.readFileSync(FILE, 'utf8')) }; }
  catch { return { items: [], profile: null, applyToAll: true, distilledAt: null }; }
}
function save(l) { fs.writeFileSync(FILE, JSON.stringify(l, null, 1)); return l; }
let listeners = [];
export const onLibraryChange = (fn) => listeners.push(fn);
const notify = (l) => listeners.forEach(fn => { try { fn(l); } catch { /* ignore */ } });

export function addItems(files, { brand = '', note = '' } = {}) {
  const l = loadLibrary();
  const added = files.map(f => ({ id: Math.random().toString(36).slice(2, 10), filename: f.originalname, path: f.path, brand, note, addedAt: Date.now(), status: 'queued', analysis: null }));
  l.items.push(...added);
  save(l); notify(l);
  return added;
}
export function removeItem(id) { const l = loadLibrary(); const it = l.items.find(i => i.id === id); if (it?.path) { try { fs.unlinkSync(it.path); } catch { /* ignore */ } } l.items = l.items.filter(i => i.id !== id); save(l); notify(l); return l; }
export function setApplyToAll(v) { const l = loadLibrary(); l.applyToAll = !!v; save(l); notify(l); return l; }
function patchItem(id, patch) { const l = loadLibrary(); const it = l.items.find(i => i.id === id); if (it) Object.assign(it, patch); save(l); notify(l); return it; }

const ITEM_SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['format', 'hook_pattern', 'structure', 'performance_style', 'dialogue_style', 'casting', 'look', 'camera', 'pacing', 'captions_and_sound', 'archetypes', 'techniques', 'quality_score'],
  properties: {
    format: { type: 'string', description: 'e.g. scripted micro-drama, confrontation → reveal → product; UGC confessional' },
    hook_pattern: { type: 'string', description: 'How the first 3-5 seconds grab attention: what is said, shown, and the emotional charge' },
    structure: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['beat', 'approx_seconds', 'purpose'], properties: { beat: { type: 'string' }, approx_seconds: { type: 'string' }, purpose: { type: 'string' } } } },
    performance_style: { type: 'string', description: 'How actors play it: realism level, intensity, reactions, tears, silences, blocking' },
    dialogue_style: { type: 'string', description: 'Line length, rhythm, vernacular, cruelty/warmth, who speaks to whom, on-camera vs voiceover' },
    casting: { type: 'string', description: 'Who is cast (age, body, ethnicity range, wardrobe) and the relationships shown' },
    look: { type: 'string', description: 'Grade, lighting, texture, locations, time of day' },
    camera: { type: 'string', description: 'Lenses, framing, movement, how close-ups are used' },
    pacing: { type: 'string', description: 'Average shot length, when it slows down, how cuts land on lines' },
    captions_and_sound: { type: 'string', description: 'Caption style/placement, music, ambience, silence' },
    archetypes: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['name', 'description'], properties: { name: { type: 'string' }, description: { type: 'string' } } }, description: 'Reusable scene types seen in this ad, e.g. "humiliation in front of friends", "mirror moment", "child witnesses"' },
    techniques: { type: 'array', items: { type: 'string' }, description: 'Concrete, reusable craft moves worth copying' },
    quality_score: { type: 'integer', description: '1-10 how strong this ad is as a craft reference' },
  },
};

/** Study one swipe ad: craft only, never its product or claims. */
export async function analyzeItem(id, settings = getSettings()) {
  const it = patchItem(id, { status: 'analyzing', error: null });
  if (!it) throw new Error('Library item not found');
  try {
    const meta = await probe(it.path);
    const dir = path.join(LIB_DIR, 'frames', id); fs.mkdirSync(dir, { recursive: true });
    const n = Math.min(14, Math.max(8, Math.round(meta.duration / 12)));
    const frames = await extractFrames(it.path, dir, n);
    const content = [];
    frames.forEach((f, i) => { content.push({ type: 'text', text: `Frame ${i + 1} at ${f.time}s:` }); content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: fs.readFileSync(f.path).toString('base64') } }); });
    content.push({ type: 'text', text: `These ${frames.length} frames are evenly spaced through a ${Math.round(meta.duration)}s vertical ad from ANOTHER brand${it.brand ? ` (${it.brand})` : ''}. We study it only for craft. Ignore and do not record its product, brand name, claims, price or offer. Describe how the ad is made: format, hook, structure, performance, dialogue delivery, casting, look, camera, pacing, captions and sound, and the reusable scene archetypes and techniques.` });
    const system = 'You are a creative director building a swipe-file analysis for a direct-response video team. Be concrete and transferable; write so that a writer and a video-generation prompt author could reproduce the craft for a different product. Never mention the product, brand, claims or offer of the ad you are analyzing.';
    const { data, usage } = await askJSON({ settings, system, content, schema: ITEM_SCHEMA, maxTokens: 12000 });
    patchItem(id, { status: 'done', analysis: scrubBrand(data), duration: meta.duration, width: meta.width, height: meta.height, frames: frames.slice(0, 4).map(f => f.path), tokens: (usage.input_tokens || 0) + (usage.output_tokens || 0), analyzedAt: Date.now() });
    return data;
  } catch (e) {
    patchItem(id, { status: 'error', error: e.message });
    throw e;
  }
}

let running = false;
/** Analyze everything still queued, a few at a time. */
export async function analyzeQueued(settings = getSettings(), concurrency = 2) {
  if (running) return;
  running = true;
  try {
    const q = loadLibrary().items.filter(i => i.status === 'queued' || i.status === 'error').map(i => i.id);
    const workers = Array.from({ length: Math.max(1, concurrency) }, async () => { while (q.length) { const id = q.shift(); try { await analyzeItem(id, settings); } catch { /* recorded on the item */ } } });
    await Promise.all(workers);
  } finally { running = false; }
}

const PROFILE_SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['name', 'summary', 'look', 'performance_and_dialogue', 'casting', 'structure_and_pacing', 'hooks', 'captions_and_sound', 'archetypes', 'planning_rules', 'prompt_rules', 'qa_rules', 'prompt_look_line'],
  properties: {
    name: { type: 'string', description: 'A short name for this house style, e.g. "Blue-hour family drama"' },
    summary: { type: 'string' },
    look: { type: 'string' }, performance_and_dialogue: { type: 'string' }, casting: { type: 'string' }, structure_and_pacing: { type: 'string' }, hooks: { type: 'string' }, captions_and_sound: { type: 'string' },
    archetypes: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['name', 'when_to_use', 'prompt_recipe'], properties: { name: { type: 'string' }, when_to_use: { type: 'string' }, prompt_recipe: { type: 'string', description: 'A 1-2 sentence text-to-video prompt skeleton for this scene type' } } } },
    planning_rules: { type: 'array', items: { type: 'string' }, description: '<= 12 rules for turning a script into scenes in this style' },
    prompt_rules: { type: 'array', items: { type: 'string' }, description: '<= 10 rules for writing the video prompts (camera, light, performance, dialogue delivery)' },
    qa_rules: { type: 'array', items: { type: 'string' }, description: '<= 8 things QA must check so clips match this style' },
    prompt_look_line: { type: 'string', description: '<= 45 words appended to every video prompt: grade, light, lens, texture, performance realism' },
  },
};

/** Distil every analyzed swipe ad into one house style profile. */
export async function distill(settings = getSettings()) {
  const l = loadLibrary();
  const done = l.items.filter(i => i.status === 'done' && i.analysis);
  if (!done.length) throw new Error('Analyze at least one ad first.');
  const content = [{ type: 'text', text: `Analyses of ${done.length} swipe-file ads from another brand (craft only; any product references were already masked as [product] and must stay out):\n\n${done.map((i, k) => `### Ad ${k + 1} (${Math.round(i.duration || 0)}s, quality ${i.analysis.quality_score}/10)\n${JSON.stringify(scrubBrand(i.analysis))}`).join('\n\n')}\n\nThese ads define THE STANDARD. Distil ONE house style that our own ads must meet or exceed: the exact level of visual quality, performance realism, dialogue delivery, casting, blocking, grade, pacing and hook construction seen here. Weight stronger ads more. Write every rule so a scene planner, a video-prompt author and a QA reviewer can hold a clip to this bar (QA rules should read as pass/fail checks). The style transfers; the other brand's product, claims and offer do not: never name or describe what they sell. Our own product is described separately in each script.` }];
  const system = 'You are the creative director writing the house style bible for an AI video-ad factory. This bible is the quality standard every clip is judged against. Transferable craft only. Short, specific, actionable sentences. Never mention the product, brand, claims or offer of the reference ads.';
  const { data, usage } = await askJSON({ settings, system, content, schema: PROFILE_SCHEMA, maxTokens: 20000 });
  const fresh = loadLibrary();
  fresh.profile = { ...scrubBrand(data), from: done.length, distilledAt: Date.now(), tokens: (usage.input_tokens || 0) + (usage.output_tokens || 0) };
  fresh.distilledAt = Date.now();
  save(fresh); notify(fresh);
  return fresh;
}

/** Text blocks for injection. Empty when no profile or apply-to-all is off. */
export function styleBlock(kind) {
  const l = loadLibrary();
  const p = l.profile;
  if (!p || !l.applyToAll) return '';
  if (kind === 'planning') {
    return `\n\nHOUSE STYLE – THE QUALITY STANDARD ("${p.name}"). Every scene plan and prompt must reach this bar: ${p.summary}\nPerformance & dialogue: ${p.performance_and_dialogue}\nCasting: ${p.casting}\nStructure & pacing: ${p.structure_and_pacing}\nHooks: ${p.hooks}\nScene archetypes you can use: ${p.archetypes.map(a => `${a.name} (${a.when_to_use})`).join('; ')}\nRules:\n${p.planning_rules.map(r => `- ${r}`).join('\n')}\nPrompt rules:\n${p.prompt_rules.map(r => `- ${r}`).join('\n')}`;
  }
  if (kind === 'qa') return `\n\nHouse style is the quality standard; a clip that falls short of these checks is a fix:\n${p.qa_rules.map(r => `- ${r}`).join('\n')}`;
  if (kind === 'prompt') return p.prompt_look_line || '';
  if (kind === 'adapt') return `\n\nHouse style prompt rules:\n${p.prompt_rules.map(r => `- ${r}`).join('\n')}\nLook line: ${p.prompt_look_line}`;
  return '';
}
