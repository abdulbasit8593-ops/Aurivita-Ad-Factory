import fs from 'fs';
import path from 'path';
import { DATA, getSettings } from './store.js';
import { askJSON } from './claude.js';

/**
 * Learning memory. Every QA verdict, every fix that worked, every draft review becomes an
 * observation. Claude periodically distils observations into a short rule set that is injected
 * into scene planning, B-roll prompts and QA. Everything lives in data/memory.json and is
 * editable from the Memory page.
 */
const FILE = path.join(DATA, 'memory.json');
const MAX_OBS = 600;
const CONSOLIDATE_EVERY = 8;

export function loadMemory() {
  try { return { rules: [], observations: [], ...JSON.parse(fs.readFileSync(FILE, 'utf8')) }; }
  catch { return { rules: [], observations: [], consolidatedAt: null }; }
}
function save(m) { fs.writeFileSync(FILE, JSON.stringify(m, null, 1)); return m; }

let listeners = [];
export const onMemoryChange = (fn) => { listeners.push(fn); };
const notify = (m) => listeners.forEach(fn => { try { fn(m); } catch { /* ignore */ } });

/** Record something worth learning from. Triggers a consolidation when enough new material piled up. */
export function addObservation({ source, model, projectId, projectName, scene, text, outcome }) {
  if (/\b(meta|tiktok|facebook|instagram|platform|polic(y|ies)|complian|brand[- ]safety|shaming|self-perception|body[- ]image|claims?)\b/i.test(String(text))) text = String(text).replace(/[^.;]*\b(meta|tiktok|facebook|instagram|platform|polic(y|ies)|complian|brand[- ]safety|shaming|self-perception|body[- ]image|claims?)\b[^.;]*[.;]?/gi, '').trim();
  if (!text) return loadMemory();
  const m = loadMemory();
  m.observations.push({ id: Math.random().toString(36).slice(2, 10), t: Date.now(), source, model: model || 'unknown', projectId, projectName, scene, outcome, text: String(text).slice(0, 900), consolidated: false });
  if (m.observations.length > MAX_OBS) m.observations.splice(0, m.observations.length - MAX_OBS);
  save(m); notify(m);
  const fresh = m.observations.filter(o => !o.consolidated).length;
  if (fresh >= CONSOLIDATE_EVERY && !consolidating) consolidate().catch(() => {});
  return m;
}

export function deleteRule(id) { const m = loadMemory(); m.rules = m.rules.filter(r => r.id !== id); save(m); notify(m); return m; }
export function updateRule(id, patch) { const m = loadMemory(); const r = m.rules.find(x => x.id === id); if (r) Object.assign(r, patch); save(m); notify(m); return m; }
export function addRule({ text, scope = 'all', applyTo = 'prompt' }) { const m = loadMemory(); m.rules.push({ id: Math.random().toString(36).slice(2, 10), text, scope, applyTo, confidence: 'user', hits: 0, createdAt: Date.now(), enabled: true, manual: true }); save(m); notify(m); return m; }
export function deleteObservation(id) { const m = loadMemory(); m.observations = m.observations.filter(o => o.id !== id); save(m); notify(m); return m; }
export function clearMemory({ rules = true, observations = true } = {}) { const m = loadMemory(); if (rules) m.rules = m.rules.filter(r => r.manual); if (observations) m.observations = []; save(m); notify(m); return m; }

/** Rules that apply to a model, for a given use. */
export function rulesFor(model, applyTo) {
  const m = loadMemory();
  return m.rules.filter(r => r.enabled !== false && (r.scope === 'all' || r.scope === model) && (!applyTo || r.applyTo === applyTo || r.applyTo === 'all'));
}

/** Prompt block for planning / QA system prompts. */
export function memoryBlock(model, applyTo, max = 12) {
  const rules = rulesFor(model, applyTo).slice(0, max);
  if (!rules.length) return '';
  return `\n\nLessons learned from previous generations in this workspace (apply them):\n${rules.map(r => `- ${r.text}`).join('\n')}`;
}

/** Very short tail for the video prompt itself (keeps the prompt lean). */
export function promptTail(model, max = 3, maxChars = 260) {
  const rules = rulesFor(model, 'prompt').sort((a, b) => (b.hits || 0) - (a.hits || 0)).slice(0, max);
  let out = '';
  for (const r of rules) { if ((out + ' ' + r.text).length > maxChars) break; out += (out ? ' ' : '') + r.text.replace(/\.?$/, '.'); r.hits = (r.hits || 0) + 1; }
  if (out) { const m = loadMemory(); for (const r of rules) { const x = m.rules.find(y => y.id === r.id); if (x) x.hits = r.hits; } save(m); }
  return out;
}

const RULES_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['rules', 'summary'],
  properties: {
    summary: { type: 'string', description: 'One or two sentences on what the workspace has learned so far' },
    rules: {
      type: 'array', items: {
        type: 'object', additionalProperties: false, required: ['text', 'scope', 'apply_to', 'confidence', 'evidence_count'],
        properties: {
          text: { type: 'string', description: 'One concrete, actionable rule in <= 25 words, e.g. "Seedance 2.5: never ask for readable signage; it renders garbled text."' },
          scope: { type: 'string', description: "'all' or an exact video model id the rule is specific to" },
          apply_to: { type: 'string', enum: ['planning', 'prompt', 'qa', 'all'], description: 'planning = when writing scene plans; prompt = appended to video prompts; qa = known failure modes to check for' },
          confidence: { type: 'string', enum: ['low', 'medium', 'high'] },
          evidence_count: { type: 'integer', description: 'How many observations support it' },
        },
      },
    },
  },
};

let consolidating = false;
/** Ask Claude to distil observations (plus existing rules) into at most ~20 rules. */
export async function consolidate(settings = getSettings()) {
  if (consolidating) return loadMemory();
  consolidating = true;
  try {
    const m = loadMemory();
    const obs = m.observations.slice(-120);
    if (!obs.length && !m.rules.length) return m;
    const content = [{ type: 'text', text: `Existing rules:\n${m.rules.filter(r => !r.manual).map(r => `- [${r.scope} · ${r.applyTo} · ${r.confidence}] ${r.text}`).join('\n') || '(none)'}\n\nUser-written rules (keep them out of your list; they are added separately):\n${m.rules.filter(r => r.manual).map(r => `- ${r.text}`).join('\n') || '(none)'}\n\nObservations, newest last (source · model · outcome):\n${obs.map(o => `- ${new Date(o.t).toISOString().slice(0, 10)} · ${o.source} · ${o.model} · ${o.outcome || ''} · ${o.text}`).join('\n')}\n\nRewrite the rule set: merge duplicates, drop rules the evidence no longer supports, keep model-specific rules scoped to that model id, and prefer rules that change what we write in prompts or scene plans. Maximum 20 rules.` }];
    const system = 'You maintain the institutional memory of an AI video-ad production tool. From QA findings, successful fixes and draft reviews you write short, concrete rules that make the next generation better. No generic advice; every rule must be traceable to the observations. Rules are about visual execution and prompt writing only: never about advertising policy, platform compliance, brand safety, claims or messaging.';
    const { data } = await askJSON({ settings, system, content, schema: RULES_SCHEMA, maxTokens: 16000 });
    const manual = m.rules.filter(r => r.manual);
    const prev = Object.fromEntries(m.rules.map(r => [r.text, r]));
    m.rules = [
      ...manual,
      ...data.rules.slice(0, 20).map(r => ({ id: prev[r.text]?.id || Math.random().toString(36).slice(2, 10), text: r.text, scope: r.scope || 'all', applyTo: r.apply_to || 'all', confidence: r.confidence, evidence: r.evidence_count, hits: prev[r.text]?.hits || 0, createdAt: prev[r.text]?.createdAt || Date.now(), enabled: prev[r.text]?.enabled ?? true })),
    ];
    for (const o of m.observations) o.consolidated = true;
    m.summary = data.summary; m.consolidatedAt = Date.now(); m.lastError = null;
    save(m); notify(m);
    return m;
  } catch (e) {
    const m = loadMemory(); m.lastError = e.message; save(m); notify(m);
    throw e;
  } finally { consolidating = false; }
}
