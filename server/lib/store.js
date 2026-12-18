import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(here, '..', '..');
export const DATA = path.join(ROOT, 'data');
export const DIRS = {
  uploads: path.join(DATA, 'uploads'),
  projects: path.join(DATA, 'projects'),
  renders: path.join(DATA, 'renders'),
};
for (const d of Object.values(DIRS)) fs.mkdirSync(d, { recursive: true });

const SETTINGS_FILE = path.join(DATA, 'settings.json');

export const DEFAULT_SETTINGS = {
  // team (kept for compatibility; Aurivita runs locally, so the local user is the owner)
  adminEmails: [], memberNames: {}, cloudflareApiToken: '', cloudflareAccountId: '', accessPolicyName: 'Aurivita Ad Factory team',
  // Claude (plans, writes prompts, checks clips)
  anthropicApiKey: '',
  claudeModel: 'claude-opus-5-5',
  effort: 'medium',
  // Video generation: Revana only, HappyWan only (see server/brand.js)
  videoProvider: 'revana',
  videoApiKey: '',
  videoBaseUrl: '',
  videoModel: 'happywan',
  videoResolution: '720p',
  maxClipCostUsd: 3,
  referenceMode: 'none', // none (style guide in prompt) | reference_images (same people) | first_frame
  autoReview: true, // Claude checks every generated clip for AI errors
  // Speech
  speechProvider: 'local', // local | elevenlabs
  elevenLabsKey: '',
  elevenLabsVoiceId: '',
  localVoice: 'Samantha',
  // Output
  aspectRatio: '9:16', // fixed: every ad is vertical
  burnCaptions: false, // captions are made with OnCue, outside this app
  stillProvider: 'flowpilot', // reference stills on Google Flow through FlowPilot ('revana' = nano-banana-pro fallback)
  stillModel: 'Nano Banana 3',
  stillParallel: 10, // stills sent to Flow at once
  flowpilotUrl: 'http://127.0.0.1:8001/mcp/',
  flowProject: '', // a Flow project id to use for every ad's stills; empty = one new project per ad
  claudeRunner: 'claude-code', // Claude runs through the local Claude Code CLI (no API key)
  claudeCodeModel: '', // empty = Claude Code's own default model
  // AI Drama VSL workflow (factory): the default for new projects
  workflow: 'factory', // factory | legacy
  factoryResolution: '720p',
  whisperModel: 'small.en',
  projectConcurrency: 2,
  sceneConcurrency: 3,
};

const SECRET_KEYS = ['anthropicApiKey', 'videoApiKey', 'elevenLabsKey', 'cloudflareApiToken'];

export function getSettings() {
  let s = {};
  try { s = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8')); } catch { /* fresh */ }
  // Aurivita: Revana + HappyWan are fixed; 720p is the house resolution (videos 720p only)
  const merged = { ...DEFAULT_SETTINGS, ...s, aspectRatio: '9:16', videoProvider: 'revana', videoModel: 'happywan', workflow: 'factory', burnCaptions: false };
  if (!merged.anthropicApiKey && process.env.ANTHROPIC_API_KEY) merged.anthropicApiKey = process.env.ANTHROPIC_API_KEY;
  return merged;
}

export function publicSettings() {
  const s = getSettings();
  const out = { ...s };
  for (const k of SECRET_KEYS) out[k] = s[k] ? mask(s[k]) : '';
  return out;
}

function mask(v) {
  if (v.length <= 8) return '••••';
  return v.slice(0, 7) + '…' + v.slice(-4);
}

export function saveSettings(patch) {
  const current = getSettings();
  const next = { ...current };
  for (const [k, v] of Object.entries(patch || {})) {
    if (!(k in DEFAULT_SETTINGS)) continue;
    if (SECRET_KEYS.includes(k)) {
      if (typeof v !== 'string') continue;
      if (v.includes('…') || v === '••••') continue; // masked value echoed back - keep existing
      next[k] = v.trim();
    } else {
      next[k] = v;
    }
  }
  next.aspectRatio = '9:16'; next.videoProvider = 'revana'; next.videoModel = 'happywan';
  fs.writeFileSync(SETTINGS_FILE, JSON.stringify(next, null, 2));
  return publicSettings();
}

// ---- projects ----
function pfile(id) { return path.join(DIRS.projects, id + '.json'); }

export function listProjects() {
  return fs.readdirSync(DIRS.projects)
    .filter(f => f.endsWith('.json'))
    .map(f => { try { return JSON.parse(fs.readFileSync(path.join(DIRS.projects, f), 'utf8')); } catch { return null; } })
    .filter(Boolean)
    .sort((a, b) => b.createdAt - a.createdAt);
}

export function getProject(id) {
  try { return JSON.parse(fs.readFileSync(pfile(id), 'utf8')); } catch { return null; }
}

const deletedIds = new Set(); // a run still finishing after its project was deleted must not bring it back
export const isDeleted = (id) => deletedIds.has(id);
export function saveProject(p) {
  if (deletedIds.has(p.id)) return p;
  p.updatedAt = Date.now();
  fs.writeFileSync(pfile(p.id), JSON.stringify(p, null, 2));
  return p;
}

export function deleteProject(id) {
  deletedIds.add(id);
  try { fs.unlinkSync(pfile(id)); } catch { /* ignore */ }
  fs.rmSync(path.join(DIRS.renders, id), { recursive: true, force: true });
}

export function projectDir(id, sub = '') {
  const d = path.join(DIRS.renders, id, sub);
  fs.mkdirSync(d, { recursive: true });
  return d;
}

/** Convert an absolute path under data/ into a URL the client can load. */
export function fileUrl(abs) {
  if (!abs) return null;
  const rel = path.relative(DATA, abs);
  if (rel.startsWith('..')) return null;
  return '/files/' + rel.split(path.sep).map(encodeURIComponent).join('/');
}
