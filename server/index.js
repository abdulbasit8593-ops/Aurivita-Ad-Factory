// Aurivita Ad Factory: the API. The production pipeline (server/factory) is the Tavio Ad Factory's, adapted for
// Aurivita (brand facts in server/brand.js, HappyWan on Revana only). This file only wires the routes the new app uses.
import zlib from 'node:zlib';
import express from 'express';
import multer from 'multer';
import fs from 'fs';
import path from 'path';
import { nanoid } from 'nanoid';
import mammoth from 'mammoth';
import { DATA, DIRS, publicSettings, saveSettings, getSettings, listProjects, getProject, saveProject, deleteProject } from './lib/store.js';
import { listModels, ping, hasKey } from './lib/claude.js';
import { revanaModels, revanaBalance } from './lib/videoProvider.js';
import { loadMemory, consolidate, deleteRule, updateRule, addRule, deleteObservation, onMemoryChange } from './lib/memory.js';
import { loadLibrary, addItems, removeItem, setApplyToAll, analyzeQueued, analyzeItem, distill, onLibraryChange, LIB_DIR } from './lib/library.js';
import { events, view, log, publish, setPaused, live, liveProject } from './lib/pipeline.js';
import { record as recordActivity } from './lib/activity.js';
import { makeStillsRun } from './factory/run.js';
import { applyProductUpdate, scheduleRoughCut, testRun as factoryTest, prepare as factoryPrepare, replan as factoryReplan, approveAndRun as factoryRun, requote as factoryRequote, factoryRunning, STAGES as FACTORY_STAGES } from './factory/run.js';
import { factoryDetails } from './factory/details.js';
import { ensureTitles, reviews as factoryReviews, addNote, updateNote, deleteNote, approveVersion, approveAd, unapproveAd, planFix, runFix, startRemoveClips } from './factory/review.js';
import { sheetView, readSheet, addImages, addFromVideo, removeShot, updateShot, refreshAll, parseTimes } from './factory/productsheet.js';
import { refreshPlanProduct, loadPlan } from './factory/planner.js';
import { storyboard } from './factory/storyboard.js';
import { clipsView } from './factory/takes.js';
import { adSpend } from './factory/spendview.js';
import { spendData } from './lib/spend.js';
import { BRAND, MODELS, BRAND_RULES, PRODUCT_FACTS } from './brand.js';

const PORT = Number(process.env.API_PORT) || 3991;
const HOST = process.env.API_HOST || '127.0.0.1';
const app = express();
app.use(express.json({ limit: '10mb' }));

// media only: never settings.json (API keys), project JSON or memory
const MEDIA_DIRS = new Set(['renders', 'uploads', 'library', 'product']);
app.use('/files', (req, res, next) => {
  let segs = null; try { segs = decodeURIComponent(req.path).split(/[\\/]+/).filter(Boolean); } catch { /* bad encoding */ }
  if (!segs || segs.some(s => s === '..' || s === '.' || s.includes('\0')) || !MEDIA_DIRS.has(segs[0])) return res.status(404).end();
  if (segs.some(s => /^settings\.json$|\.id$|request\.json$/.test(s))) return res.status(404).end();
  next();
}, express.static(DATA, { fallthrough: false, dotfiles: 'deny', setHeaders: (res) => res.setHeader('Cache-Control', 'no-cache') }));

const upload = multer({
  storage: multer.diskStorage({ destination: DIRS.uploads, filename: (_req, file, cb) => cb(null, `${Date.now()}-${nanoid(6)}-${file.originalname.replace(/[^\w.\-]+/g, '_')}`) }),
  limits: { fileSize: 2 * 1024 * 1024 * 1024 },
});
const wrap = (fn) => (req, res) => fn(req, res).catch(e => { console.error(e); res.status(e.status || 500).json({ error: e.message || String(e) }); });
const bad = (m) => Object.assign(new Error(m), { status: 400 });

// ---- app info, settings ----
app.get('/api/info', (_req, res) => res.json({ brand: BRAND, models: MODELS, rules: BRAND_RULES, product: PRODUCT_FACTS, stages: FACTORY_STAGES }));
app.get('/api/settings', (_req, res) => { const s = getSettings(); res.json({ ...publicSettings(), hasClaudeKey: hasKey(s), hasRevanaKey: !!s.videoApiKey }); });
app.put('/api/settings', (req, res) => { const body = { ...(req.body || {}) }; delete body.videoModel; delete body.videoProvider; const s = saveSettings(body); const g = getSettings(); res.json({ ...s, hasClaudeKey: hasKey(g), hasRevanaKey: !!g.videoApiKey }); });
app.get('/api/models', wrap(async (_req, res) => res.json(await listModels(getSettings()))));
app.get('/api/flowpilot', wrap(async (_req, res) => { const { flowStatus, urlOf } = await import('./factory/flowpilot.js'); const st = getSettings(); res.json({ url: urlOf(st), model: st.stillModel || 'Nano Banana 3', provider: st.stillProvider || 'flowpilot', ...(await flowStatus(st)) }); }));
app.post('/api/claude/ping', wrap(async (_req, res) => res.json(await ping(getSettings()))));
let lastBalance = null;
app.get('/api/revana', wrap(async (_req, res) => {
  const s = getSettings();
  if (!s.videoApiKey) return res.json({ connected: false, model: { id: MODELS.video, label: MODELS.videoLabel, price: MODELS.pricePerSecond, durations: { min: MODELS.minClip, max: MODELS.maxClip } } });
  const [ms, bal] = await Promise.all([revanaModels(s.videoApiKey).catch(() => []), revanaBalance(s.videoApiKey).catch(() => lastBalance)]);
  if (bal) lastBalance = bal;
  const wan = ms.find(m => MODELS.videoAliases.includes(m.id));
  res.json({ connected: true, balance: bal, model: wan ? { id: wan.id, label: wan.label, price: wan.price?.usd || MODELS.pricePerSecond, durations: wan.durations, options: wan.options } : { id: MODELS.video, label: MODELS.videoLabel, price: MODELS.pricePerSecond, missing: true } });
}));

// ---- projects ----
app.get('/api/projects', (req, res, next) => {
  const body = JSON.stringify(listProjects().map(view));
  if (!/\bgzip\b/.test(req.headers['accept-encoding'] || '') || body.length < 50000) return res.type('json').send(body);
  zlib.gzip(body, { level: 6 }, (err, gz) => { if (err) return next(err); res.set({ 'Content-Type': 'application/json; charset=utf-8', 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding' }).send(gz); });
});
app.get('/api/projects/:id', (req, res) => { const p = liveProject(req.params.id); p ? res.json(view(p)) : res.status(404).json({ error: 'Not found' }); });

async function briefFromFile(file) {
  const ext = path.extname(file.originalname).toLowerCase();
  const base = { filename: file.originalname, path: file.path, uploadedAt: Date.now() };
  if (ext === '.pdf') { try { const { pdfExtract } = await import('./factory/util.js'); const r = await pdfExtract(file.path); return { ...base, kind: 'pdf', text: r.text, pages: r.pages }; } catch (e) { return { ...base, kind: 'pdf', text: '', error: e.message }; } }
  if (ext === '.docx') { const r = await mammoth.extractRawText({ path: file.path }); return { ...base, kind: 'text', text: r.value }; }
  if (/^\.(mp4|mov|m4v|webm|avi|mkv|mp3|wav|m4a|aac|png|jpe?g|gif|webp|heic|zip)$/.test(ext)) throw bad(`"${file.originalname}" is not a script. Upload the script as a PDF, Word (.docx) or text file; add a reference video with the Reference button instead.`);
  const buf = fs.readFileSync(file.path);
  if (buf.subarray(0, 8000).includes(0)) throw bad(`"${file.originalname}" is not a text file.`);
  const text = buf.toString('utf8');
  if (text.length > 400000) throw bad(`"${file.originalname}" is far longer than a script. Check it is the right file.`);
  return { ...base, kind: 'text', text };
}
function newProject(name, brief) {
  const p = { id: nanoid(10), name, createdAt: Date.now(), status: brief ? 'uploaded' : 'empty', brief, reference: null, scenes: [], output: null, log: [], usage: { input: 0, output: 0, calls: 0 } };
  saveProject(p); log(p, brief ? `Script "${brief.filename}" added.` : 'Project created.');
  return p;
}
const canPlan = () => hasKey(getSettings());
app.post('/api/projects', upload.array('briefs', 50), wrap(async (req, res) => {
  const created = [];
  if (req.files?.length) for (const f of req.files) created.push(newProject(req.body.name || f.originalname.replace(/\.[^.]+$/, ''), await briefFromFile(f)));
  else if (req.body?.text) {
    const file = path.join(DIRS.uploads, `${Date.now()}-pasted-brief.txt`); fs.writeFileSync(file, req.body.text);
    created.push(newProject(req.body.name || 'Pasted script', { filename: 'pasted-script.txt', path: file, kind: 'text', text: req.body.text, uploadedAt: Date.now() }));
  } else throw bad('Upload script files or paste the text.');
  if ((req.body.autorun === 'true' || req.body.autorun === true) && canPlan()) created.forEach(p => factoryPrepare(p, getSettings()).catch(e => console.error(e)));
  res.json(created.map(view));
}));
app.patch('/api/projects/:id', (req, res) => {
  const p = liveProject(req.params.id); if (!p) return res.status(404).json({ error: 'Not found' });
  const { title, archived, launchReady } = req.body || {};
  if (typeof archived === 'boolean') { if (archived && factoryRunning(p.id)) return res.status(409).json({ error: 'This ad is still generating.' }); p.archived = archived ? { at: Date.now() } : null; log(p, archived ? 'Archived.' : 'Taken out of the archive.'); }
  if (typeof launchReady === 'boolean') { p.launchReady = launchReady; log(p, launchReady ? 'Marked ready to launch.' : 'Moved back to production.'); }
  if (typeof title === 'string' && title.trim()) { p.meta = p.meta || {}; p.meta.title = title.trim(); p.customTitle = title.trim(); log(p, `Renamed to "${title.trim()}".`); }
  publish(p); res.json(view(p));
});
app.delete('/api/projects/:id', (req, res) => { if (factoryRunning(req.params.id)) return res.status(409).json({ error: 'This ad is still generating.' }); deleteProject(req.params.id); events.emit('event', { type: 'deleted', projectId: req.params.id }); res.json({ ok: true }); });
app.post('/api/projects/:id/brief', upload.single('brief'), wrap(async (req, res) => {
  const p = liveProject(req.params.id); if (!p) return res.status(404).json({ error: 'Not found' });
  if (factoryRunning(p.id)) throw Object.assign(new Error('This project is busy.'), { status: 409 });
  const old = p.brief; if (old) p.briefHistory = [...(p.briefHistory || []), { ...old, replacedAt: Date.now() }].slice(-10);
  p.brief = await briefFromFile(req.file); p.factory = p.factory || {};
  log(p, `Script swapped for "${req.file.originalname}".${canPlan() ? ' Re-reading and re-planning it (no video credits).' : ' Add the Claude key in Settings to re-plan it.'}`);
  publish(p); res.json(view(p));
  if (canPlan()) factoryPrepare(p, getSettings()).catch(e => console.error(e));
}));
app.post('/api/projects/:id/reference', upload.single('video'), wrap(async (req, res) => {
  const p = liveProject(req.params.id); if (!p) return res.status(404).json({ error: 'Not found' });
  if (!req.file) throw bad('Choose a video file.');
  p.reference = { filename: req.file.originalname, path: req.file.path, uploadedAt: Date.now(), status: 'selected', frames: [], analysis: null };
  log(p, `Reference video "${req.file.originalname}" added.${p.factory && !p.factory.approved && canPlan() ? ' Restyling and re-planning (no video credits).' : ''}`);
  publish(p); res.json(view(p));
  if (p.factory && !p.factory.approved && !factoryRunning(p.id) && canPlan()) factoryPrepare(p, getSettings()).catch(e => console.error(e));
}));
app.delete('/api/projects/:id/reference', (req, res) => { const p = liveProject(req.params.id); if (!p) return res.status(404).json({ error: 'Not found' }); p.reference = null; log(p, 'Reference video removed.'); publish(p); res.json(view(p)); });

// ---- the storyboard (the whole plan, read-only) ----
app.get('/api/projects/:id/storyboard', wrap(async (req, res) => {
  const p = liveProject(req.params.id); if (!p) return res.status(404).json({ error: 'Not found' });
  const sb = await storyboard(p, getSettings());
  if (!sb) return res.status(404).json({ error: 'This ad has no plan yet. Plan it from the Production tab.' });
  res.json(sb);
}));

// ---- factory: plan & quote, approve, test, run control ----
const withP = (fn) => wrap(async (req, res) => { const p = liveProject(req.params.id); if (!p) return res.status(404).json({ error: 'Not found' }); res.json(await fn(p, req)); });
app.get('/api/factory/stages', (_req, res) => res.json(FACTORY_STAGES));
app.get('/api/projects/:id/factory', withP(async (p) => factoryDetails(p)));
app.post('/api/projects/:id/factory/prepare', withP(async (p, req) => {
  if (!canPlan()) throw bad('Add the Claude API key in Settings first: Claude reads the script and plans the clips.');
  if (factoryRunning(p.id)) return { running: true };
  if (p.factory?.approved && !['done', 'error'].includes(p.factory.status)) throw Object.assign(new Error('This ad is already approved and generating. Pause it first.'), { status: 409 });
  factoryPrepare(p, getSettings(), { resolution: req.body?.resolution }).catch(e => console.error(e)); return { started: true };
}));
// plan again from the script and look on disk (stage 3 only; free): after a planning call timed out, or a look set by hand
app.post('/api/projects/:id/factory/replan', withP(async (p) => {
  if (!canPlan()) throw bad('Claude Code must answer first (Settings).');
  if (factoryRunning(p.id)) return { running: true };
  if (p.factory?.approved && !['done', 'error'].includes(p.factory.status)) throw Object.assign(new Error('This ad is already approved and generating. Pause it first.'), { status: 409 });
  factoryReplan(p, getSettings()).catch(e => console.error(e)); return { started: true };
}));
app.post('/api/projects/:id/factory/requote', withP(async (p, req) => { if (!p.factory?.quote) throw bad('Plan the ad first.'); await factoryRequote(p, getSettings(), ['480p', '720p', '1080p'].includes(req.body?.resolution) ? req.body.resolution : '720p'); return view(p); }));
const needKeys = () => { const s = getSettings(); if (!s.videoApiKey) throw bad('Add the Revana API key in Settings first.'); if (!hasKey(s)) throw bad('Add the Claude API key in Settings first: Claude writes the prompts and checks every clip.'); };
app.post('/api/projects/:id/factory/approve', withP(async (p) => {
  if (!p.factory?.quote) throw bad('Plan the ad first.'); needKeys();
  if (factoryRunning(p.id)) return { running: true };
  log(p, `Approved: $${p.factory.quote.total} at ${p.factory.resolution}. Running stages 4-13 in one take.`);
  factoryRun(p, getSettings()).catch(e => console.error(e)); return { started: true };
}));
app.post('/api/projects/:id/factory/test', withP(async (p, req) => {
  if (!p.factory?.quote) throw bad('Plan the ad first.'); needKeys();
  if (factoryRunning(p.id)) return { running: true };
  const seconds = Math.max(6, Math.min(30, Number(req.body?.seconds) || 10));
  const resolution = ['480p', '720p', '1080p'].includes(req.body?.resolution) ? req.body.resolution : (p.factory.resolution || '720p');
  factoryTest(p, getSettings(), { seconds, resolution }).catch(e => console.error(e)); return { started: true };
}));
// stills only (Google Flow through FlowPilot, free): the base layer, everything left, or a redo with a note
app.post('/api/projects/:id/factory/stills', withP(async (p, req) => {
  const { scope = 'base', ids = [], note = '', notes = {} } = req.body || {};
  const perStill = Object.fromEntries(Object.entries(notes && typeof notes === 'object' ? notes : {}).map(([k, v]) => [String(k), String(v || '').slice(0, 600)]));
  if (factoryRunning(p.id)) throw Object.assign(new Error('This ad is busy right now.'), { status: 409 });
  const st = getSettings();
  if ((st.stillProvider || 'flowpilot') === 'flowpilot') { const { flowStatus } = await import('./factory/flowpilot.js'); const fp = await flowStatus(st); if (!fp.online) throw bad(fp.error); }
  makeStillsRun(p, st, { scope, ids: Array.isArray(ids) ? ids.map(String) : [], note: String(note || '').slice(0, 600), notes: perStill }).catch(e => console.error(e));
  return { started: true };
}));
app.post('/api/projects/:id/pause', withP(async (p) => { setPaused(p.id, true); p.paused = true; log(p, 'Pause requested: nothing new starts; clips already generating finish first.'); publish(p); return { paused: true }; }));
app.post('/api/projects/:id/resume', withP(async (p) => {
  const s = getSettings();
  if (p.factory?.status === 'needs_balance' && p.factory.needs?.usd && s.videoApiKey) {
    const bal = await revanaBalance(s.videoApiKey).then(b => Number(b?.available_usd)).catch(() => null);
    if (bal != null && Number.isFinite(bal) && bal < p.factory.needs.usd) throw Object.assign(new Error(`Not resumed: the Revana balance is $${bal.toFixed(2)} and this ad needs about $${p.factory.needs.usd.toFixed(2)} for its next clips.`), { status: 409 });
  }
  setPaused(p.id, false); p.paused = false; publish(p);
  if (p.factory?.approved && !factoryRunning(p.id)) factoryRun(p, s).catch(e => console.error(e));
  return { resumed: true };
}));

// ---- review: versions, notes, fixes ----
app.get('/api/projects/:id/factory/reviews', withP(async (p) => { if (hasKey(getSettings())) await ensureTitles(p, getSettings()).catch(() => {}); return factoryReviews(p); }));
app.post('/api/projects/:id/factory/notes', withP(async (p, req) => addNote(p, req.body || {})));
// every clip in timeline order with its status, QC, every take and its notes (the Review tab's clip list)
app.get('/api/projects/:id/factory/clips', withP(async (p) => clipsView(p)));
// the ad's Spend tab: every paid job of this ad from start to finish (2026-12-15)
app.get('/api/projects/:id/spend', withP(async (p) => adSpend(p)));
app.patch('/api/projects/:id/factory/notes/:nid', withP(async (p, req) => updateNote(p, req.body?.cut, req.params.nid, req.body || {})));
app.delete('/api/projects/:id/factory/notes/:nid', withP(async (p, req) => { deleteNote(p, req.query.cut, req.params.nid); return { ok: true }; }));
const fixRunning = (p) => Object.values(p.factory?.reviews || {}).some(r => r.fix?.status === 'running');
app.post('/api/projects/:id/factory/fix/plan', withP(async (p, req) => {
  needKeys(); if (fixRunning(p)) return { started: false, waiting: 'A fix is already running on this ad.' };
  return planFix(p, getSettings(), req.body?.cut);
}));
app.post('/api/projects/:id/factory/fix/run', withP(async (p, req) => { needKeys(); if (fixRunning(p)) throw Object.assign(new Error('A fix is already running on this ad.'), { status: 409 }); if (factoryRunning(p.id)) throw Object.assign(new Error('This ad is still generating.'), { status: 409 }); runFix(p, getSettings(), req.body?.cut).catch(e => console.error(e)); return { started: true }; }));
app.post('/api/projects/:id/factory/clips/remove', withP(async (p, req) => { if (factoryRunning(p.id)) throw Object.assign(new Error('This ad is still generating.'), { status: 409 }); return startRemoveClips(p, getSettings(), [].concat(req.body?.clips || []), { restore: !!req.body?.restore }); }));
app.post('/api/projects/:id/factory/rough-cut', withP(async (p) => { scheduleRoughCut(p, null, 0); return { started: true }; }));
app.post('/api/projects/:id/factory/approve-ad', withP(async (p) => approveAd(p)));
app.post('/api/projects/:id/factory/unapprove-ad', withP(async (p) => unapproveAd(p)));
app.post('/api/projects/:id/factory/versions/approve', withP(async (p, req) => { approveVersion(p, req.body?.cut, req.body?.v); return { ok: true }; }));

// ---- product sheet ----
const sheetUpload = multer({ dest: path.join(DATA, 'product', 'incoming'), limits: { fileSize: 4 * 1024 * 1024 * 1024 } });
let sheetBusy = '';
async function rematchAll() { for (const p of listProjects()) if (p.factory && !p.factoryInputs?.otherProduct && p.factory.status !== 'planning' && hasKey(getSettings())) { const fresh = () => liveProject(p.id) || getProject(p.id); if (await refreshPlanProduct(fresh(), getSettings(), { reload: fresh }).catch(() => false)) { applyProductUpdate(fresh(), loadPlan(fresh())); publish(fresh()); } } }
const sheetJob = (label, fn) => wrap(async (req, res) => {
  if (sheetBusy) return res.status(409).json({ error: `The product sheet is busy (${sheetBusy}).` });
  sheetBusy = label;
  try { const r = await fn(req); res.json({ ...sheetView(), ...r }); } finally { sheetBusy = ''; for (const f of [...(req.files || []), ...(req.file ? [req.file] : [])]) fs.rmSync(f.path, { force: true }); }
});
const needClaude = () => { if (!hasKey(getSettings())) throw bad('Add the Claude API key in Settings first: Claude names each product shot and finds the product in it.'); };
app.get('/api/product/sheet', (_req, res) => res.json({ ...sheetView(), busy: sheetBusy, facts: PRODUCT_FACTS }));
app.post('/api/product/sheet/images', sheetUpload.array('photos', 12), sheetJob('adding photos', async (req) => { needClaude(); const added = await addImages(getSettings(), req.files || []); await refreshAll(getSettings(), { read: true, refreshPlan: async () => false }); rematchAll().catch(() => {}); return { added }; }));
app.post('/api/product/sheet/video', sheetUpload.single('video'), sheetJob('pulling frames', async (req) => { needClaude(); const times = parseTimes(req.body?.times); if (!req.file) throw bad('Choose a video.'); if (!times.length) throw bad('Add at least one time, e.g. 0:04.'); const added = await addFromVideo(getSettings(), req.file.path, times.slice(0, 12), req.file.originalname); await refreshAll(getSettings(), { read: true, refreshPlan: async () => false }); return { added }; }));
app.delete('/api/product/sheet/shot', sheetJob('removing a shot', async (req) => { if (!removeShot(String(req.query.file || ''))) throw bad('That shot is not on the sheet.'); await refreshAll(getSettings(), { read: hasKey(getSettings()), refreshPlan: async () => false }); return {}; }));
app.patch('/api/product/sheet/shot', sheetJob('saving', async (req) => { updateShot(String(req.body?.file || ''), req.body || {}); return {}; }));
app.post('/api/product/sheet/read', sheetJob('reading the sheet', async () => { needClaude(); await readSheet(getSettings()); return {}; }));

// ---- style library ----
const libUpload = multer({ storage: multer.diskStorage({ destination: LIB_DIR, filename: (_req, file, cb) => cb(null, `${Date.now()}-${nanoid(6)}-${file.originalname.replace(/[^\w.\-]+/g, '_')}`) }), limits: { fileSize: 2 * 1024 * 1024 * 1024 } });
app.get('/api/library', (_req, res) => { const l = loadLibrary(); res.json({ ...l, items: l.items.map(i => ({ ...i, url: i.path && fs.existsSync(i.path) && i.path.startsWith(DATA) ? `/files/${path.relative(DATA, i.path).split(path.sep).map(encodeURIComponent).join('/')}` : null })) }); });
app.post('/api/library', libUpload.array('videos', 60), (req, res) => { const added = addItems(req.files || [], { brand: req.body?.brand || '', note: req.body?.note || '' }); res.json({ added: added.length }); if (hasKey(getSettings())) analyzeQueued(getSettings()).catch(() => {}); });
app.post('/api/library/:id/analyze', wrap(async (req, res) => { needClaude(); res.json({ started: true }); analyzeItem(req.params.id, getSettings()).catch(() => {}); }));
app.post('/api/library/distill', wrap(async (_req, res) => { needClaude(); res.json(await distill(getSettings())); }));
app.patch('/api/library', (req, res) => res.json(setApplyToAll(req.body?.applyToAll)));
app.delete('/api/library/:id', (req, res) => res.json(removeItem(req.params.id)));
onLibraryChange((l) => events.emit('event', { type: 'library', at: Date.now(), items: l.items.length }));

// ---- learning memory ----
app.get('/api/memory', (_req, res) => res.json(loadMemory()));
app.post('/api/memory/consolidate', wrap(async (_req, res) => { needClaude(); res.json(await consolidate(getSettings())); }));
app.post('/api/memory/rules', (req, res) => res.json(addRule({ text: String(req.body?.text || '').slice(0, 400), scope: req.body?.scope || 'all', applyTo: req.body?.applyTo || 'prompt' })));
app.patch('/api/memory/rules/:id', (req, res) => res.json(updateRule(req.params.id, Object.fromEntries(Object.entries({ enabled: req.body?.enabled, text: req.body?.text, applyTo: req.body?.applyTo, scope: req.body?.scope }).filter(([, v]) => v !== undefined)))));
app.delete('/api/memory/rules/:id', (req, res) => res.json(deleteRule(req.params.id)));
app.delete('/api/memory/observations/:id', (req, res) => res.json(deleteObservation(req.params.id)));
onMemoryChange((m) => events.emit('event', { type: 'memory', at: Date.now(), rules: m.rules.length }));

// ---- spend ----
app.get('/api/spend', wrap(async (_req, res) => res.json(spendData())));

// ---- live events ----
app.get('/api/events', (req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.write(`data: ${JSON.stringify({ type: 'hello' })}\n\n`);
  const h = (ev) => res.write(`data: ${JSON.stringify(ev)}\n\n`);
  events.on('event', h);
  const ka = setInterval(() => res.write(': ping\n\n'), 20000);
  req.on('close', () => { events.off('event', h); clearInterval(ka); });
});

app.use((err, _req, res, _next) => res.status(500).json({ error: err.message }));
const DIST = path.join(path.dirname(DATA), 'dist');
if (fs.existsSync(path.join(DIST, 'index.html'))) {
  app.use(express.static(DIST, { index: 'index.html' }));
  app.get(/^\/(?!api\/|files\/).*/, (_req, res) => res.sendFile(path.join(DIST, 'index.html')));
}
process.on('unhandledRejection', (r) => recordActivity({ kind: 'tool', level: 'error', category: 'server', who: 'system', message: `Unhandled error: ${r?.message || r}`, details: r?.stack }));
app.listen(PORT, HOST, () => { console.log(`${BRAND.app} API on http://${HOST}:${PORT}`); recoverAfterRestart(); });

/** After a restart: restore pause flags and resume factory runs (jobs still running on Revana are collected, never paid twice). */
function recoverAfterRestart() {
  for (const p of listProjects()) {
    if (p.paused) setPaused(p.id, true);
    if (!p.factory) continue;
    let touched = false;
    for (const r of Object.values(p.factory.reviews || {})) if (r.fix?.status === 'running') { r.fix = { status: 'error', error: 'Interrupted by a restart. Press Fix changes again: jobs already sent are collected, not paid twice.' }; touched = true; }
    if (p.factory.status === 'testing') { p.factory.status = 'awaiting_approval'; p.factory.test = { ...(p.factory.test || {}), status: 'error', error: 'Interrupted by a restart.' }; p.status = 'ready'; touched = true; }
    else if (['running', 'planning', 'resuming'].includes(p.factory.status)) {
      const wasRunning = p.factory.status !== 'planning';
      p.factory.status = wasRunning ? (p.paused ? 'paused' : 'resuming') : 'error';
      if (!wasRunning) p.factory.error = 'Planning was interrupted by a restart. Press Plan again.';
      p.activity = null; p.status = wasRunning ? (p.paused ? 'paused' : 'generating') : 'error'; touched = true;
      if (wasRunning && !p.paused) setTimeout(() => { const lp = liveProject(p.id); log(lp, 'Server restarted: resuming the run.'); factoryRun(lp, getSettings()).catch(e => console.error(e)); }, 3000);
    }
    if (touched) saveProject(p);
  }
}
