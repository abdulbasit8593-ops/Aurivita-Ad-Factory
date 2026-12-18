// The one-take runner. prepare() = stages 1-3 and stops for the cost approval. approve() = stages 4-13
// without asking anything else; it stops early only if the balance can't cover the next wave or you pause.
import fs from 'fs';
import path from 'path';
import { fdir, writeJSON, readJSON, log, publish, pool, slug, spendLogOf, ffmpeg, frameAt, needDisk } from './util.js';
import { ingest } from './ingest.js';
import { analyzeReference } from './reference.js';
import { planClips, quotePlan, loadPlan, lineIndex, productPhotos, photoKey, refreshPlanProduct } from './planner.js';
import { makeStills, stillsManifest } from './stills.js';
import { harvestVoices, voicesManifest, locateLines } from './voices.js';
import { compileClip } from './compiler.js';
import { checkClip, fixesFrom, qcOf } from './qc.js';
import { normalizeClip, joinClips, finalChecks } from './edit.js';
import { captionVideo } from './captions.js';
import { scrubScript, scrubStyle, scrubText, onScreenText, placeCards } from './ost.js';
import { writeReport } from './report.js';
import { run, balance, readSpend, ProviderError } from './provider.js';
import { claude, text, words } from './util.js';
import { isPaused, setPaused, live } from '../lib/pipeline.js';
import { isBrandProduct } from '../lib/product.js';
import { fileUrl, getProject } from '../lib/store.js';
import { archiveOnFinish } from '../lib/driveArchive.js';
import { MODELS } from '../brand.js';

export const STAGES = ['Read the script', 'Study the reference', 'Plan clips & quote', 'Reference stills', 'Voice samples', 'Write prompts', 'Generate clips', 'Check clips', 'Fix in the edit', 'Assemble', 'Text cards', 'Hook variants', 'Deliver & report'];
const running = new Set();
/** The plan a full run is working from (in memory), so product-photo changes reach the clips and stills still to come. */
export const activePlans = new Map();

/** Apply a re-matched plan (fresh from disk) to a run in progress: new product photos and refs for everything
 *  not generated yet. Clips already sent to the provider are left alone; compiled-but-unsent clips are recompiled. */
export function applyProductUpdate(project, fresh) {
  const plan = activePlans.get(project.id); if (!plan || !fresh) return null;
  const f = project.factory || {}; const dir = fdir(project, 'clips');
  const clipById = Object.fromEntries(fresh.clips.map(c => [c.id, c])); const stillById = Object.fromEntries(fresh.stills.map(s => [s.id, s]));
  const sent = (id) => fs.existsSync(path.join(dir, `${id}.mp4`)) || fs.existsSync(path.join(dir, `${id}.mp4.id`));
  let clips = 0, stillsN = 0;
  plan.photos = fresh.photos;
  for (const c of plan.clips) {
    const nc = clipById[c.id]; if (!nc || JSON.stringify(nc.images) === JSON.stringify(c.images)) continue;
    c.images = nc.images;
    if (!sent(c.id)) { if (f.clips?.[c.id]) f.clips[c.id].compiled = false; clips++; }
  }
  const made = readJSON(path.join(fdir(project, 'stills'), 'stills.json'), {});
  for (const s of plan.stills) {
    const ns = stillById[s.id]; if (!ns || JSON.stringify(ns.refs) === JSON.stringify(s.refs)) continue;
    s.refs = ns.refs; if (!made[s.id]?.path) stillsN++;
  }
  log(project, `Product photos changed during the run: ${clips} clip(s) and ${stillsN} still(s) not made yet will use the new photos; anything already generated stays as it is.`);
  publish(project);
  return { clips, stills: stillsN };
}
export const factoryRunning = (id) => running.has(id);
export const claimRun = (id) => { if (running.has(id)) return false; running.add(id); return true; };
export const releaseRun = (id) => running.delete(id);

function st(project, n, status, note = '') {
  const f = project.factory;
  f.stages = f.stages || {};
  const prev = f.stages[n] || {};
  f.stages[n] = { ...prev, status, note: note || prev.note || '', ...(status === 'running' && !prev.startedAt ? { startedAt: Date.now() } : {}), ...(status === 'done' ? { doneAt: Date.now() } : {}) };
  f.current = status === 'running' ? `${n}. ${STAGES[n - 1]}${note ? ` – ${note}` : ''}` : f.current;
  project.activity = status === 'running' ? { phase: 'factory', detail: f.current, startedAt: Date.now() } : project.activity;
  publish(project);
}
export const loadAll = (project) => ({
  // on-screen-text directions (captions, week markers) are drawn by the edit, never by the video model
  script: scrubScript(readJSON(path.join(fdir(project, 'script'), 'script.json'))),
  style: scrubStyle(readJSON(path.join(fdir(project, 'reference'), 'style.json'))),
  plan: loadPlan(project),
});
const spendTotal = (project) => Math.round(readSpend(spendLogOf(project)).reduce((a, r) => a + (Number(r.cost_usd) || 0), 0) * 100) / 100;

/** Stage 3 only: plan and quote again from the script and look already on disk (the planning call timed out, or the
 *  look in reference/style.json was set by hand: stage 2 would write over it). Free: Claude Code only. */
export async function replan(project, settings) {
  if (running.has(project.id)) return;
  const script = readJSON(path.join(fdir(project, 'script'), 'script.json'));
  const style = readJSON(path.join(fdir(project, 'reference'), 'style.json'));
  if (!script || !style) throw new Error('This ad has not been read yet: use Plan first.');
  running.add(project.id); live.set(project.id, project);
  project.factory = { ...(project.factory || {}), status: 'planning', error: null, stages: { ...(project.factory?.stages || {}) } };
  project.status = 'parsing'; publish(project);
  try {
    st(project, 3, 'running'); const plan = await planClips(project, settings, script, style);
    project.factory.quote = await quotePlan(project, settings, plan, project.factory.resolution || settings.factoryResolution || '720p');
    st(project, 3, 'done', `${plan.clips.length} clips · $${project.factory.quote.total}`);
    project.factory.status = 'awaiting_approval'; project.status = 'ready';
    log(project, `Planned again from the script and look on disk: ${plan.clips.length} clips, ${project.factory.quote.seconds} s, $${project.factory.quote.total}.`);
  } catch (e) {
    project.factory.status = 'error'; project.factory.error = e.message; project.status = 'error';
    log(project, `Planning stopped: ${e.message}`, 'error');
  } finally { project.activity = null; running.delete(project.id); live.delete(project.id); publish(project); }
}

/** Stages 1-3, then stop for the cost approval. */
export async function prepare(project, settings, { resolution } = {}) {
  if (running.has(project.id)) return;
  running.add(project.id); live.set(project.id, project);
  const old = project.factory || {};
  if (old.clips || old.quote) { // a re-plan: keep the old work but out of the way, so nothing from the old plan is reused by mistake
    const arch = path.join(fdir(project), `archive-${Date.now()}`); fs.mkdirSync(arch, { recursive: true });
    for (const sub of ['script', 'reference', 'plan', 'stills', 'voices', 'clips', 'qc', 'norm']) { const d = path.join(fdir(project), sub); if (fs.existsSync(d)) fs.renameSync(d, path.join(arch, sub)); }
    for (const fl of ['fixes.json']) { const x = path.join(fdir(project), fl); if (fs.existsSync(x)) fs.renameSync(x, path.join(arch, fl)); }
    log(project, `Re-planning: the previous plan, stills and clips were moved to ${path.basename(arch)}.`);
  }
  const keptReviews = Object.fromEntries(Object.entries(old.reviews || {}).map(([k, r]) => [`prev-${k}`.replace(/^prev-prev-/, 'prev-'), { ...r, archived: true, label: r.archived ? r.label : `${r.label} (previous plan)`, fixPlan: null, fix: null }]));
  project.factory = { status: 'planning', stages: {}, startedAt: Date.now(), approved: false, resolution: resolution || old.resolution || settings.factoryResolution || '720p', reviews: (old.clips || old.quote) ? keptReviews : (old.reviews || {}), spentBefore: Math.round(((old.spentBefore || 0) + (old.spent || 0)) * 100) / 100 };
  project.status = 'parsing'; publish(project);
  try {
    st(project, 1, 'running'); const script = await ingest(project, settings); st(project, 1, 'done', `${script.beats.length} beats`);
    // a script for another product: keep the Aurivita product sheet out of this ad (unless someone chose otherwise)
    if (project.factoryInputs?.otherProduct === undefined && script.product && !isBrandProduct(script.product)) {
      project.factoryInputs = { ...(project.factoryInputs || {}), otherProduct: true };
      log(project, `This script is for ${script.product.name ? `"${script.product.name}"` : 'another product'}, not Aurivita: the Aurivita product sheet is left out of this ad. Add photos of the product in Production > Product.`);
    }
    const refKey = () => project.reference?.path || null;
    let usedRef = refKey();
    st(project, 2, 'running'); let style = await analyzeReference(project, settings, script); st(project, 2, 'done', style.genre);
    st(project, 3, 'running'); let plan = await planClips(project, settings, script, style);
    // the reference video was added, swapped or removed while planning: restyle and re-plan from it before quoting
    for (let i = 0; i < 2 && refKey() !== usedRef; i++) {
      usedRef = refKey();
      log(project, usedRef ? `The reference video changed while planning: restyling from "${project.reference.filename}" and re-planning (no video credits).` : 'The reference video was removed while planning: restyling from the script and re-planning (no video credits).');
      st(project, 2, 'running'); style = await analyzeReference(project, settings, script); st(project, 2, 'done', style.genre);
      st(project, 3, 'running'); plan = await planClips(project, settings, script, style);
    }
    // product photos changed while planning (removed/added for this ad): match the plan to the current set
    if (productPhotos(project, script).map(photoKey).join('|') !== plan.photos.map(photoKey).join('|')) await refreshPlanProduct(project, settings).catch(() => {});
    project.factory.quote = await quotePlan(project, settings, plan, project.factory.resolution);
    st(project, 3, 'done', `${plan.clips.length} clips · $${project.factory.quote.total}`);
    project.factory.status = 'awaiting_approval'; project.status = 'ready';
    log(project, `Quote: ${plan.clips.length} clips, ${project.factory.quote.seconds} s of video at ${project.factory.resolution}: video $${project.factory.quote.video} + ${plan.stills.length} stills $${project.factory.quote.stills} + 10% remake buffer $${project.factory.quote.buffer} = $${project.factory.quote.total}. Approve to run the rest in one take.`);
  } catch (e) {
    project.factory.status = 'error'; project.factory.error = e.message; project.status = 'error';
    log(project, `Factory stopped: ${e.message}`, 'error');
  } finally { project.activity = null; running.delete(project.id); live.delete(project.id); publish(project); }
}

export async function requote(project, settings, resolution) {
  const { plan } = loadAll(project);
  project.factory.resolution = resolution;
  project.factory.quote = await quotePlan(project, settings, plan, resolution);
  publish(project);
}

/**
 * Stage 4 on its own: make reference stills on Google Flow (free) without approving the video quote.
 * scope 'base' = the stills made from no other still (every face everything else is built from, the empty sets,
 * the product shots); 'all' = every still not made yet, in dependency order; ids = these stills again (a redo,
 * the old picture is kept beside it), with an optional note added to the prompt.
 */
export async function makeStillsRun(project, settings, { scope = 'base', ids = [], note = '', notes = {} } = {}) {
  if (running.has(project.id)) throw Object.assign(new Error('This ad is busy right now.'), { status: 409 });
  running.add(project.id); live.set(project.id, project);
  const f = project.factory || (project.factory = {});
  try {
    const { script, style, plan } = loadAll(project);
    if (!script || !plan) throw new Error('This ad has no plan yet.');
    const stillIds = new Set(plan.stills.map(s => s.id));
    const madeFrom = (s) => (s.refs || []).filter(r => stillIds.has(r));
    const manifest = stillsManifest(project);
    if (ids.length) {
      const unknown = ids.filter(id => !stillIds.has(id));
      if (unknown.length) log(project, `Stills: ${unknown.join(', ')} ${unknown.length === 1 ? 'is' : 'are'} not in the plan, so ${unknown.length === 1 ? 'it was' : 'they were'} left as ${unknown.length === 1 ? 'it is' : 'they are'}.`, 'warn');
      ids = ids.filter(id => stillIds.has(id)); // never set aside the picture of a still this run will not make again
      if (!ids.length) { log(project, 'Stills: nothing to redo.', 'warn'); return; }
      for (const id of ids) {
        const m = manifest[id];
        if (m?.path && fs.existsSync(m.path)) fs.renameSync(m.path, m.path.replace(/\.png$/i, `.old-${Date.now()}.png`));
        delete manifest[id];
      }
      writeJSON(path.join(fdir(project, 'stills'), 'stills.json'), manifest);
    }
    let stills = ids.length ? plan.stills.filter(s => ids.includes(s.id)) : scope === 'base' ? plan.stills.filter(s => !madeFrom(s).length) : plan.stills;
    // a redo note: one per still (notes[id]) or one for the whole batch (note)
    if (ids.length) stills = stills.map(s => { const n = String(notes[s.id] || note || '').trim(); return n ? { ...s, prompt: `${s.prompt} Change from the last version: ${n.replace(/\.?$/, '.')}` } : s; });
    const want = stills.filter(s => !(manifest[s.id]?.path && fs.existsSync(manifest[s.id].path)));
    // the ad's Flow project first, once, before six stills go out at the same time
    if ((settings.stillProvider || 'flowpilot') === 'flowpilot' && want.length) {
      const { flowProjectFor } = await import('./flowpilot.js');
      const { saveProject } = await import('../lib/store.js');
      const fpid = await flowProjectFor(project, settings, saveProject);
      log(project, `Stills: Flow project ${fpid}.`);
    }
    st(project, 4, 'running', `${want.length} still(s) on Google Flow`);
    log(project, `Stills: making ${want.length} on Google Flow with ${settings.stillModel || 'Nano Banana 3'} (${ids.length ? `redo of ${ids.join(', ')}` : scope === 'base' ? 'the base layer' : 'everything not made yet'}).`);
    publish(project);
    const r = await makeStills(project, settings, { ...plan, stills }, script, style, { isPaused: () => isPaused(project.id) });
    const all = stillsManifest(project);
    const made = plan.stills.filter(s => all[s.id]?.path && fs.existsSync(all[s.id].path)).length;
    const failed = stills.filter(s => all[s.id]?.error).map(s => s.id);
    st(project, 4, made === plan.stills.length ? 'done' : 'waiting', `${made} of ${plan.stills.length} stills made${failed.length ? `; failed: ${failed.join(', ')}` : ''}`);
    log(project, `Stills: ${made} of ${plan.stills.length} made${r.paused ? ' (paused)' : ''}${failed.length ? `; ${failed.length} failed: ${failed.join(', ')}` : ''}.`, failed.length ? 'warn' : 'info');
  } catch (e) {
    st(project, 4, 'failed', e.message.slice(0, 160));
    log(project, `Stills stopped: ${e.message}`, 'error');
  } finally { running.delete(project.id); live.delete(project.id); publish(project); }
}

/** Stages 4-13 in one take. Safe to call again: finished work is reused and running jobs are resumed. */
export async function approveAndRun(project, settings) {
  if (running.has(project.id)) return;
  running.add(project.id); live.set(project.id, project);
  const f = project.factory; f.approved = true; f.approvedAt = f.approvedAt || Date.now(); f.status = 'running'; f.error = null;
  project.status = 'generating'; project.paused = false; publish(project);
  const res = f.resolution || '720p';
  const key = settings.videoApiKey;
  const paused = () => isPaused(project.id);
  try {
    const { script, style, plan } = loadAll(project);
    if (!script || !plan) { f.approved = false; throw new Error('This ad\'s plan files are incomplete (the script read is missing), so nothing was generated. Press Re-plan in the Production tab to rebuild it (no video credits), then approve the new quote.'); }
    activePlans.set(project.id, plan);
    const lines = lineIndex(script);
    f.clips = f.clips || {};
    // failures and stalls only count for this run: Resume retries them (a submitted job resumes from its .id, never resubmits)
    for (const fc of Object.values(f.clips)) if (['failed', 'stalled', 'generating', 'checking', 'remaking', 'held'].includes(fc.status)) fc.status = 'retry';
    const settledThisRun = new Set();
    const isDone = (cid) => f.clips[cid]?.status === 'done' && f.clips[cid]?.file && fs.existsSync(f.clips[cid].file) && !f.clips[cid]?.fixes?.drop;
    // ---- 4. stills
    st(project, 4, 'running');
    let { manifest: stills, paused: p4, noCredit: nc4 } = await makeStills(project, settings, plan, script, style, { isPaused: paused });
    if (p4) return stop(project, 'paused');
    // a still that failed (not for credit) gets one more try before any clip is sent: clips that need it would be
    // skipped and the ad would come out short (2026-12-07: Sister-in-Law, 10 of 28 clips missing)
    const missingStills = () => plan.stills.filter(s => !stills[s.id]?.path).map(s => s.id);
    if (!nc4 && missingStills().length) { log(project, `Retrying ${missingStills().length} still(s) that did not come out: ${missingStills().join(', ')}.`, 'warn'); ({ manifest: stills, paused: p4, noCredit: nc4 } = await makeStills(project, settings, plan, script, style, { isPaused: paused })); if (p4) return stop(project, 'paused'); }
    // out of credit while making stills: stop here, so Resume makes them before any clip (not skip the clips that need them)
    if (nc4) { f.needs = { usd: 1, wave: 0, at: Date.now() }; log(project, `Stopped before the clips: ${missingStills().length} reference still(s) could not be made for lack of credit. Top up, then press Resume.`, 'error'); return stop(project, 'needs_balance'); }
    st(project, 4, 'done', `${Object.values(stills).filter(s => s.path).length} stills`);

    // ---- 5-8. waves: compile, generate in parallel, check; cut voices after each wave
    const results = {}; // clipId -> {path, lines}
    for (const c of plan.clips) { const fc = f.clips[c.id]; if (isDone(c.id)) { const tr = readJSON(path.join(fdir(project, 'qc'), `${c.id}.transcript.json`)); results[c.id] = { path: fc.file, lines: tr ? locateLines(c.line_ids.map(id => ({ id, speaker: lines[id].speaker, text: lines[id].text, delivery: lines[id].delivery })), tr) : null }; } }
    let voices = await harvestVoices(project, plan, script, results);
    const remakeBudget = (f.quote?.video || 0) * 0.10;
    let wave = 0;
    const pilotTried = new Map(); // speaker -> the one extra clip tried as their voice source
    while (true) {
      const remaining = plan.clips.filter(c => !isDone(c.id) && !settledThisRun.has(c.id));
      if (!remaining.length) break;
      if (paused()) return stop(project, 'paused');
      const settled = (cid) => !!results[cid] || settledThisRun.has(cid);
      let ready = remaining.filter(c => (c.voice_from || []).every(v => voices[v.speaker] || settled(v.clip) || !plan.clips.some(x => x.id === v.clip)));
      // a speaker whose source clip finished without giving a usable sample: make ONE of their clips next (a new
      // source) and hold their other clips until a sample exists, so no character's voice is invented per clip
      const pilots = new Map();
      for (const sp of [...new Set(remaining.flatMap(c => c.voices || []))]) {
        if (voices[sp]) continue;
        const srcClip = plan.voice_sources?.find(v => v.speaker === sp)?.clip;
        if (srcClip && !settled(srcClip) && plan.clips.some(x => x.id === srcClip)) continue; // still waiting on its source
        if (pilotTried.has(sp) && settled(pilotTried.get(sp))) continue; // one extra try only, then the rest go ahead
        const pilot = remaining.find(c => c.id === pilotTried.get(sp)) || remaining.find(c => c.voices?.includes(sp));
        if (pilot) { pilots.set(sp, pilot.id); pilotTried.set(sp, pilot.id); }
      }
      if (pilots.size) {
        const held = ready.filter(c => (c.voices || []).some(sp => pilots.has(sp) && pilots.get(sp) !== c.id));
        if (held.length) { ready = ready.filter(c => !held.includes(c)); log(project, `Voice first: ${[...pilots].map(([sp, id]) => `${script.cast.find(x => x.id === sp)?.name || sp} from ${id}`).join(', ')}; ${held.map(c => c.id).join(', ')} wait for those voice samples.`); }
        if (!ready.length) ready = remaining.filter(c => [...pilots.values()].includes(c.id)).slice(0, 4);
      }
      if (!ready.length) ready = remaining;
      wave++;
      // disk check before the wave: stop cleanly instead of dying mid-write
      try { needDisk('generate more clips'); } catch (e) { f.error = e.message; log(project, `Stopped: ${e.message} Then press Resume.`, 'error'); return stop(project, 'paused'); }
      // balance check before the wave
      const pps = f.quote?.seconds ? f.quote.video / f.quote.seconds : (f.quote?.pricePerSecond || MODELS.pricePerSecond[res] || MODELS.pricePerSecond['720p']);
      const need = ready.filter(c => !fs.existsSync(path.join(fdir(project, 'clips'), `${c.id}.mp4.id`))).reduce((a, c) => a + pps * c.duration, 0);
      const bal = await balance(key).catch(() => null);
      if (bal != null && bal < need) { f.needs = { usd: Math.round(need * 100) / 100, wave, at: Date.now() }; log(project, `Stopped before wave ${wave}: it needs about $${need.toFixed(2)} and the balance is $${bal.toFixed(2)}. Top up, then press Resume.`, 'error'); return stop(project, 'needs_balance'); }
      st(project, 6, 'running', `wave ${wave}: ${ready.length} prompt(s)`);
      const ctx = { script, style, plan, stills, voices };
      // a clip whose reference still could not be made is skipped (never sent without its references); the rest of the ad goes on
      const blocked = new Set();
      await pool(ready, 4, async (c) => {
        try { if (!f.clips[c.id]?.compiled || f.clips[c.id]?.voicesAtCompile !== Object.keys(voices).sort().join(',')) { const req = await compileClip(project, settings, ctx, c); f.clips[c.id] = { ...(f.clips[c.id] || {}), compiled: true, voicesAtCompile: Object.keys(voices).sort().join(','), images: req.image_urls.length, audios: req.audio_urls.length }; publish(project); } }
        catch (e) {
          if (!/reference images missing/.test(e.message)) throw e;
          const what = e.message.replace(/^[^:]+: /, '').replace(/; not sending.*$/, '');
          blocked.add(c.id); settledThisRun.add(c.id);
          f.clips[c.id] = { ...(f.clips[c.id] || {}), status: 'failed', error: `${what}: skipped so the rest of the ad keeps going. Fix or remake that still, then Resume.` };
          log(project, `${c.id} skipped: ${what}. The rest of the ad keeps going; Resume makes it once the still exists.`, 'warn'); publish(project);
        }
      });
      ready = ready.filter(c => !blocked.has(c.id));
      if (!ready.length) continue;
      if (paused()) return stop(project, 'paused'); // paused while prompts were written: send nothing
      st(project, 7, 'running', `wave ${wave}: ${ready.length} clip(s) in parallel`);
      log(project, `Wave ${wave}: generating ${ready.map(c => c.id).join(', ')} in parallel.`);
      // 32 at once: with every voice sample kept, a whole ad (25 clips) goes out in one go
      await pool(ready, 32, async (c) => { await generateAndCheck(project, settings, ctx, c, { res, remakeBudget, results, pps }); if (f.clips[c.id]?.status !== 'done') settledThisRun.add(c.id); });
      // refused as a real person / someone else's material in two or more clips: the cause is a shared picture, so the
      // rest would be refused too (2026-12-07: 26 of 27 clips, one error each). Stop with one message naming it.
      const refused = ready.filter(c => /content_policy/.test(f.clips[c.id]?.error || '') && /copyright|likeness|third-party/i.test(f.clips[c.id]?.error || ''));
      if (refused.length >= 2) {
        const okIds = new Set(plan.clips.filter(c => isDone(c.id)).flatMap(c => c.images || []));
        const shared = refused.map(c => new Set(c.images || [])).reduce((a, s) => new Set([...a].filter(x => s.has(x))));
        const suspects = [...shared].filter(id => !okIds.has(id) && stills[id]);
        const named = suspects.map(id => `${id}${plan.stills?.find(s => s.id === id)?.label ? ` (${plan.stills.find(s => s.id === id).label})` : ''}`).join(', ');
        f.error = `The video model refused ${refused.length} clips (${refused.map(c => c.id).join(', ')}) as looking like a real person or another brand's material. Not charged.${named ? ` They all use ${named}; that picture most likely copies a real actor's face.` : ''} Press Re-plan: new plans give every character an original face.`;
        log(project, `Stopped: ${f.error}`, 'error');
        return stop(project, 'error');
      }
      voices = await harvestVoices(project, plan, script, results);
      scheduleRoughCut(project, plan, 0); // the preview also catches up at the end of each wave
    }
    // most of the ad failed: don't assemble a few clips into a "finished" ad (2026-12-07: "done" with 1 of 27 clips)
    const made = plan.clips.filter(c => isDone(c.id)).length;
    // any planned clip missing: the ad would not follow the script, so it is not "done" (2026-12-07: Where Have You Been
    // came out 39 s of 354 s, Sister-in-Law 206 s of 386 s, both marked done)
    if (made < plan.clips.length) { const miss = plan.clips.filter(c => !isDone(c.id)).map(c => c.id); f.error = `${miss.length} of ${plan.clips.length} clips are missing (${miss.join(', ')}), so the ad would skip part of the script. See the log for why; fix that, then press Resume to make them.`; log(project, `Stopped: ${f.error}`, 'error'); return stop(project, 'error'); }
    st(project, 5, 'done', `${Object.keys(voices).length} voices`); st(project, 6, 'done'); st(project, 7, 'done', `${plan.clips.filter(c => isDone(c.id)).length}/${plan.clips.length} clips`); st(project, 8, 'done');

    // ---- 9. fixes (replacement shots) + 10. assembly
    st(project, 9, 'running');
    for (const c of plan.clips) await makeReplacements(project, settings, { script, plan, stills }, c, res).catch(e => log(project, `${c.id}: replacement shot failed (${e.message}); kept the original shot.`, 'warn'));
    st(project, 9, 'done');
    st(project, 10, 'running');
    const asm = await assembleFull(project, settings, { script, plan }, { onStage: (n, status, note) => st(project, n, status, note) });
    const full = asm.full;
    // ---- 13. report
    st(project, 13, 'running');
    const rep = await writeReport(project, { script, plan, stills: stillsManifest(project), voices: voicesManifest(project), ad: slug(script.title || project.name) });
    f.outputs.report = { path: rep, url: fileUrl(rep) };
    st(project, 13, 'done');
    f.status = 'done'; f.finishedAt = Date.now(); project.status = 'done';
    project.output = { path: full.path, duration: full.duration, width: 720, height: 1280, renderedAt: Date.now(), timeline: project.preview.timeline, scenes: [], fromFactory: true };
    log(project, `Done: ${path.basename(full.path)} (${Math.round(full.duration)} s), captioned copy${f.outputs.hooks.length ? `, ${f.outputs.hooks.length} hook variant(s)` : ''}, report. Spent $${spendTotal(project)} (quoted $${f.quote?.total}).`);
  } catch (e) {
    f.status = 'error'; f.error = e.message; project.status = 'error';
    log(project, `Factory stopped: ${e.message}`, 'error');
  } finally {
    f.spent = spendTotal(project);
    // stopped before the end (paused, balance, error): make sure the preview includes every finished clip
    const doneN = Object.entries(f.clips || {}).filter(([id, c]) => c.status === 'done' && c.file && !/^test/.test(id)).length;
    if (f.status !== 'done' && doneN > (f.roughCut?.clips || 0)) scheduleRoughCut(project, null, 500);
    activePlans.delete(project.id); project.activity = null; running.delete(project.id); live.delete(project.id); publish(project);
    if (f.status === 'done') archiveOnFinish(project.id); // copy the finished ad to Google Drive
  }
}

/**
 * Test run: the first N seconds of the main ad through the whole pipeline (stills it needs, prompt,
 * generation, QC, edit fixes, loudness, captions) without approving the full quote. No remakes.
 * Stills made here are reused by the full run.
 */
export async function testRun(project, settings, { seconds = 10, resolution = '720p' } = {}) {
  if (running.has(project.id)) return;
  running.add(project.id); live.set(project.id, project);
  const f = project.factory; const prevStatus = f.status;
  setPaused(project.id, false); project.paused = false; // you started this run, so an old pause no longer applies
  f.test = { status: 'running', seconds, resolution, startedAt: Date.now() }; f.status = 'testing'; project.status = 'generating'; publish(project);
  try {
    const { script, style, plan } = loadAll(project);
    if (!script || !plan) throw new Error('This ad\'s plan files are incomplete (the script read is missing). Press Re-plan in the Production tab to rebuild it (no video credits), then try again.');
    const lines = lineIndex(script);
    const clip = buildTestClip(plan, script, seconds, resolution); const ids = clip.line_ids;
    const testPlan = { ...plan, clips: [clip] };
    f.testClips = { ...(f.testClips || {}), [clip.id]: { clip, seconds, resolution } };
    const need = new Set(); const addStill = (id) => { const s = plan.stills.find(x => x.id === id); if (!s || need.has(id)) return; need.add(id); s.refs.forEach(addStill); };
    clip.images.forEach(addStill);
    testPlan.stills = plan.stills.filter(s => need.has(s.id));
    log(project, `Test run: first ${seconds} s at ${resolution} – ${ids.length} line(s), ${testPlan.stills.length} still(s): ${testPlan.stills.map(s => s.id).join(', ')}.`);
    st(project, 4, 'running', `test: ${testPlan.stills.length} stills`);
    const { manifest: stills, paused: sp } = await makeStills(project, settings, testPlan, script, style, { isPaused: () => isPaused(project.id) });
    if (sp) throw new Error('paused before the stills were made');
    const missing = testPlan.stills.filter(s => !stills[s.id]?.path).map(s => s.id);
    if (missing.length) throw new Error(`reference stills missing: ${missing.join(', ')}`);
    st(project, 4, 'pending', `${testPlan.stills.length} stills made in the test run`);
    const voices = voicesManifest(project);
    const ctx = { script, style, plan: testPlan, stills, voices, test: true };
    f.test.current = 'writing the prompt'; publish(project);
    await compileClip(project, settings, ctx, clip);
    f.clips = f.clips || {};
    const pps = f.quote?.seconds ? f.quote.video / f.quote.seconds : (MODELS.pricePerSecond[resolution] || MODELS.pricePerSecond['720p']);
    f.test.current = 'generating the clip'; publish(project);
    const results = {};
    await generateAndCheck(project, settings, ctx, clip, { res: resolution, remakeBudget: 0, results, pps });
    const fc = f.clips[clip.id];
    if (fc?.status !== 'done') throw new Error(fc?.error || 'the test clip did not finish');
    f.test.current = 'editing and captioning'; publish(project);
    await makeReplacements(project, settings, { script, plan: testPlan, stills }, clip, resolution).catch(e => log(project, `Test: replacement shot failed (${e.message}).`, 'warn'));
    const { out, cap } = await assembleTest(project, settings, script, clip, { seconds, resolution });
    const spent = readSpend(spendLogOf(project)).filter(r => r.t >= f.test.startedAt).reduce((a, r) => a + (Number(r.cost_usd) || 0), 0);
    f.test = { ...f.test, status: 'done', current: '', finishedAt: Date.now(), clip: clip.id, spent: Math.round(spent * 100) / 100,
      full: { url: fileUrl(out.path), duration: out.duration }, captioned: { url: fileUrl(cap.captioned), verify: cap.verify }, qc: fc.qc };
    f.tests = { ...(f.tests || {}), [`${seconds}s_${resolution}`]: f.test };
    log(project, `Test run done: ${Math.round(out.duration)} s clip, QC ${fc.qc?.score}/10, spent $${f.test.spent}. The full run is still waiting for your approval.`);
  } catch (e) {
    f.test = { ...(f.test || {}), status: 'error', error: e.message, current: '' };
    log(project, `Test run stopped: ${e.message}`, 'error');
  } finally {
    f.status = prevStatus === 'testing' ? 'awaiting_approval' : prevStatus; project.status = 'ready'; f.spent = spendTotal(project);
    project.activity = null; running.delete(project.id); live.delete(project.id); publish(project);
  }
}

/**
 * Stages 10-12: normalize every finished clip (with its fixes), join the main cut, caption it, build the hook
 * variants, and register each cut as a new review version. Used by the full run and by "Fix changes".
 */
export async function assembleFull(project, settings, { script, plan }, { onStage = () => {} } = {}) {
  const f = project.factory;
  const isDone = (cid) => f.clips[cid]?.status === 'done' && f.clips[cid]?.file && fs.existsSync(f.clips[cid].file);
  // colour: measure every finished clip against the reference still of its place before the edit
  try {
    const { planGrades } = await import('./grade.js');
    const files = Object.fromEntries(plan.clips.filter(c => isDone(c.id)).map(c => [c.id, f.clips[c.id].file]));
    const gr = await planGrades(project, { plan, script, files, stills: readJSON(path.join(fdir(project, 'stills'), 'stills.json'), {}) });
    const far = Object.entries(gr.clips).filter(([, x]) => x.correction?.far).map(([k]) => k);
    log(project, `Colour: ${Object.keys(gr.clips).length} clip(s) matched to the reference stills of their places${far.length ? `; ${far.join(', ')} still look far from their place after the gentle match, check them in review` : ''}.`, far.length ? 'warn' : 'info');
  } catch (e) { log(project, `Colour matching skipped: ${e.message}`, 'warn'); }
  const normed = {};
  for (const c of plan.clips) {
    if (!isDone(c.id)) continue; const fc = f.clips[c.id];
    const tr = readJSON(path.join(fdir(project, 'qc'), `${c.id}.transcript.json`));
    try { normed[c.id] = await normalizeClip(project, c.id, fc.file, fc.fixes || {}, tr, editOpts(project, c)); }
    catch (e) {
      log(project, `${c.id}: edit fixes could not be applied (${e.message.slice(0, 160)}); using the clip without them.`, 'warn');
      fc.fixes = { ...(fc.fixes || {}), failed: true, notes: [...(fc.fixes?.notes || []), `edit fixes failed: ${e.message.slice(0, 120)}`] };
      normed[c.id] = await normalizeClip(project, c.id, fc.file, {}, tr, editOpts(project, c));
    }
  }
  const missing = plan.clips.filter(c => (!c.hook_id || c.hook_id === 'H1') && !normed[c.id] && !f.clips[c.id]?.fixes?.drop).map(c => c.id);
  if (missing.length) log(project, `Assembling without ${missing.join(', ')} (not generated); see the report.`, 'warn');
  const ad = slug(script.title || project.name);
  const outDir = fdir(project, 'out');
  const { nextVersion, registerVersion } = await import('./review.js');
  const mainClips = plan.clips.filter(c => (!c.hook_id || c.hook_id === 'H1') && normed[c.id]);
  const body = plan.clips.filter(c => !c.hook_id && normed[c.id]);
  const v = nextVersion(project, 'full'); const sfx = v > 1 ? `_v${v}` : '';
  const full = await joinClips(project, mainClips.map(c => normed[c.id]), path.join(outDir, `${ad}${sfx}_FULL.mp4`));
  full.checks = await finalChecks(full.path);
  f.outputs = { ...(f.outputs || {}), full: { ...full, url: fileUrl(full.path) } };
  const tl = timeline(mainClips, normed);
  project.preview = { path: full.path, duration: full.duration, width: 720, height: 1280, renderedAt: Date.now(), timeline: tl, scenes: [], fromFactory: true };
  onStage(10, 'done', `${Math.round(full.duration)} s`);
  onStage(11, 'running');
  const capOpts = await captionPlan(project, settings, plan, normed);
  const cap = await captionVideo(project, settings, script, full.path, { drop: dropRanges(project, mainClips, normed), ...capOpts(mainClips) });
  f.outputs.captioned = { path: cap.captioned, url: fileUrl(cap.captioned), verify: cap.verify };
  await registerVersion(project, settings, 'full', { label: 'Full ad', kind: 'full', clipIds: mainClips.map(c => c.id), path: cap.captioned, rawPath: full.path, duration: full.duration, timeline: tl, resolution: f.resolution });
  if (cap.verify.deadAir?.length) log(project, `Dead air left in the cut (no speech over 2.5 s inside dialogue clips): ${cap.verify.deadAir.map(([a, b, id]) => `${id} ${a}-${b}s`).join(', ')}. Planned silent beats are kept; check these in review.`, 'warn');
  onStage(11, 'done', `${cap.verify.overlays ? `${cap.verify.overlays} text card(s) placed` : 'no text cards'}; captions are left for OnCue`);
  onStage(12, 'running');
  const hooks = [...new Set(plan.clips.map(c => c.hook_id).filter(h => h && h !== 'H1'))];
  f.outputs.hooks = [];
  for (const h of hooks) {
    const hc = plan.clips.filter(c => c.hook_id === h && normed[c.id]); if (!hc.length) continue;
    const n = h.replace(/\D/g, '') || h;
    const hv = nextVersion(project, h); const hs = hv > 1 ? `_v${hv}` : '';
    const vid = await joinClips(project, [...hc, ...body].map(c => normed[c.id]), path.join(outDir, `${ad}_Hook${n}${hs}_FULL.mp4`));
    const vc = await captionVideo(project, settings, script, vid.path, { drop: dropRanges(project, [...hc, ...body], normed), ...capOpts([...hc, ...body]) });
    const only = await joinClips(project, hc.map(c => normed[c.id]), path.join(outDir, `${ad}_Hook${n}${hs}_only.mp4`));
    f.outputs.hooks.push({ id: h, full: { ...vid, url: fileUrl(vid.path) }, captioned: { path: vc.captioned, url: fileUrl(vc.captioned) }, only: { ...only, url: fileUrl(only.path) } });
    await registerVersion(project, settings, h, { label: `Hook ${n} variant`, kind: 'hook', clipIds: [...hc, ...body].map(c => c.id), path: vc.captioned, rawPath: vid.path, duration: vid.duration, timeline: timeline([...hc, ...body], normed), resolution: f.resolution });
  }
  onStage(12, 'done', hooks.length ? `${hooks.length} variant(s)` : 'no alternate hooks');
  f.outputs.oncue = exportForOnCue(project, f.outputs);
  if (f.outputs.oncue) log(project, `Ready for OnCue: ${f.outputs.oncue.files.map(x => x.name).join(', ')} in ${f.outputs.oncue.dir}`);
  publish(project);
  return { full, normed, mainClips };
}

/** The finished cuts copied into one folder per ad and named the way OnCue expects (<ad>.<hook>.mp4: 1 = Hook 1,
 *  the main ad; 2 and 3 = the hook variants). They carry the text cards but no captions. */
function exportForOnCue(project, outputs) {
  try {
    const name = String(project.customTitle || project.meta?.title || project.name || 'Ad').replace(/[\\/:*?"<>|]+/g, ' ').trim();
    const dir = path.join(fdir(project, 'oncue'), name);
    fs.mkdirSync(dir, { recursive: true });
    const files = [];
    const put = (src, n) => { if (!src || !fs.existsSync(src)) return; const dst = path.join(dir, `${name}.${n}.mp4`); fs.copyFileSync(src, dst); files.push({ name: path.basename(dst), path: dst, url: fileUrl(dst) }); };
    put(outputs.captioned?.path, 1);
    for (const h of outputs.hooks || []) put(h.captioned?.path, String(h.id).replace(/\D/g, '') || h.id);
    return files.length ? { dir, files } : null;
  } catch (e) { log(project, `Could not copy the cuts for OnCue: ${e.message}`, 'warn'); return null; }
}

/** The test clip: the opening lines of the main ad that fit in N seconds (~2.5 words/s, ~1.5 s silent end). */
export function buildTestClip(plan, script, seconds, resolution) {
  const lines = lineIndex(script);
  const first = plan.clips.find(c => !c.hook_id || c.hook_id === 'H1');
  const ids = []; let w = 0;
  for (const id of first.line_ids) { const n = words(lines[id].text).length; if (ids.length && (w + n) / 2.5 > seconds - 1.5) break; ids.push(id); w += n; }
  return { ...first, id: resolution === '720p' ? `test${seconds}s` : `test${seconds}s_${resolution}`, duration: Math.max(4, Math.min(30, seconds)), line_ids: ids, words: w, voice_from: [], source: first.id,
    summary: `The first ${seconds} seconds of ${first.id}: ${first.summary} THIS TEST CLIP STOPS after the line "${lines[ids[ids.length - 1]].text}" – end on a held beat after it.` };
}

/** Normalize, join and caption a single test clip; register it as a review version of its own cut. */
export async function assembleTest(project, settings, script, clip, { seconds, resolution }) {
  const f = project.factory; const fc = f.clips[clip.id];
  const tr = readJSON(path.join(fdir(project, 'qc'), `${clip.id}.transcript.json`));
  let normed;
  try { normed = await normalizeClip(project, clip.id, fc.file, fc.fixes || {}, tr, editOpts(project, clip)); } catch (e) { log(project, `Test: edit fixes failed (${e.message.slice(0, 120)}); using the clip without them.`, 'warn'); normed = await normalizeClip(project, clip.id, fc.file, {}, tr, editOpts(project, clip)); }
  const ad = slug(script.title || project.name);
  const { nextVersion, registerVersion } = await import('./review.js');
  const v = nextVersion(project, clip.id); const sfx = v > 1 ? `_v${v}` : '';
  const out = await joinClips(project, [normed], path.join(fdir(project, 'out'), `${ad}_TEST_${seconds}s${resolution === '720p' ? '' : `_${resolution}`}${sfx}_FULL.mp4`));
  const capOpts = await captionPlan(project, settings, { clips: [clip] }, { [clip.id]: normed });
  const cap = await captionVideo(project, settings, script, out.path, { drop: dropRanges(project, [clip], { [clip.id]: normed }), ...capOpts([clip]) });
  await registerVersion(project, settings, clip.id, { label: `Test · first ${seconds}s · ${resolution}`, kind: 'test', clipIds: [clip.id], path: cap.captioned, rawPath: out.path, duration: out.duration, timeline: timeline([clip], { [clip.id]: normed }), resolution });
  return { out, cap };
}

function stop(project, status) {
  project.factory.status = status; project.status = status === 'paused' ? 'paused' : 'error'; project.paused = status === 'paused';
  if (status === 'paused') log(project, 'Paused. Clips already generating finish on the provider and are collected when you resume.');
  return null;
}

/** Generate one clip, check it, remake once if it breaks the story (within the 10% budget), set its fixes.
 *  Safe to re-enter after a restart: take 1 and take 2 resume from their .id files; the clip only counts as
 *  done once QC and fixes are saved. */
async function generateAndCheck(project, settings, ctx, clip, { res, remakeBudget, results, pps }) {
  const f = project.factory; const fc = f.clips[clip.id] = { ...(f.clips[clip.id] || {}), status: 'generating', error: null };
  publish(project);
  const dir = fdir(project, 'clips'); const qdir = fdir(project, 'qc');
  const attempt = async (req, out) => {
    const input = { prompt: req.prompt, duration: req.duration, resolution: res, aspect_ratio: '9:16', audio: true, ...(req.image_urls.length ? { image_urls: req.image_urls } : {}), ...(req.audio_urls.length ? { audio_urls: req.audio_urls } : {}), ...(req.video_urls?.length ? { video_urls: req.video_urls } : {}), ...(req.image_url ? { image_url: req.image_url } : {}) };
    try { return await run({ key: settings.videoApiKey, model: settings.videoModel || MODELS.video, input, out, label: `clip ${clip.id}`, spendLog: spendLogOf(project), onLog: (m) => { fc.provider = m; }, route: (f.mcpClips || []).includes(clip.id) ? 'mcp' : undefined }); }
    catch (e) {
      if (e instanceof ProviderError && e.code === 'content_policy' && !req.reworded) { // final for that wording: reword once (not charged)
        const rw = await claude(settings, { system: 'Reword a refused video prompt so it passes the content policy while telling the same story: imply rather than show (sound, objects, tight framing, everyone covered), keep every line of dialogue exactly.', content: [text(req.prompt)], schema: { type: 'object', additionalProperties: false, required: ['prompt'], properties: { prompt: { type: 'string' } } }, maxTokens: 8000 });
        log(project, `${clip.id}: refused by the content policy (not charged); reworded and retrying once.`, 'warn');
        return attempt({ ...req, prompt: rw.prompt, reworded: true }, out);
      }
      throw e;
    }
  };
  const out = path.join(dir, `${clip.id}.mp4`); const out2 = path.join(dir, `${clip.id}.take2.mp4`);
  try {
    if (isPaused(project.id) && !fs.existsSync(out) && !fs.existsSync(`${out}.id`)) { fc.status = 'retry'; publish(project); return; } // paused: not sent
    const req = readJSON(path.join(dir, `${clip.id}.json`));
    const r = await attempt(req, out);
    if (!fc.costCounted) { fc.cost = (fc.cost || 0) + (r.costUsd || 0); fc.costCounted = true; }
    fc.file = out; fc.status = 'checking'; publish(project);
    let { result: qc, located } = await checkClip(project, settings, ctx, clip, req, out);
    const story = qc.issues.filter(i => i.severity === 'story' || i.fix === 'remake');
    const take2Sent = fs.existsSync(out2) || fs.existsSync(`${out2}.id`);
    if (isPaused(project.id) && !take2Sent && story.length && !fc.remade) {
      fc.status = 'held'; fc.remakeReserved = 0; publish(project);
      log(project, `${clip.id}: needs a remake, but the project is paused, so nothing was sent. It is decided again when you press Resume.`, 'warn');
      return;
    }
    const take2Started = take2Sent || fc.remakeReserved;
    const reserved = Object.values(f.clips).reduce((a, c) => a + (c.remakeReserved || 0), 0);
    if (take2Started || (story.length && !fc.remade && reserved + pps * clip.duration <= remakeBudget)) {
      fc.remakeReserved = fc.remakeReserved || pps * clip.duration; // reserved before any await, so parallel clips can't overspend the budget
      fc.remade = true; fc.status = 'remaking'; publish(project);
      try {
        for (const ext of ['json', 'transcript.json']) fs.copyFileSync(path.join(qdir, `${clip.id}.${ext}`), path.join(qdir, `${clip.id}.take1.${ext}`));
        let req2 = readJSON(path.join(dir, `${clip.id}.take2.json`));
        if (!req2) {
          const note = story.map(i => `${i.start}-${i.end}s ${i.description}${i.remake_note ? ` -> ${i.remake_note}` : ''}`).join(' | ');
          log(project, `${clip.id}: remaking (breaks the story): ${note}`, 'warn');
          req2 = await compileClip(project, settings, ctx, clip, { note });
        }
        const r2 = await attempt(req2, out2);
        if (!fc.remakeCounted) { fc.remakeCost = r2.costUsd || 0; fc.cost = (fc.cost || 0) + fc.remakeCost; fc.remakeCounted = true; }
        const c2 = await checkClip(project, settings, ctx, clip, req2, out2);
        if ((c2.result.score ?? 0) >= (qc.score ?? 0)) { fs.renameSync(out, path.join(dir, `${clip.id}.take1.mp4`)); fs.renameSync(out2, out); qc = c2.result; located = c2.located; fc.keptTake = 2; }
        else { for (const ext of ['json', 'transcript.json']) fs.copyFileSync(path.join(qdir, `${clip.id}.take1.${ext}`), path.join(qdir, `${clip.id}.${ext}`)); fc.keptTake = 1; log(project, `${clip.id}: the remake scored lower; kept the first take.`, 'warn'); }
      } catch (e) {
        if (e instanceof ProviderError && e.code === 'stalled') throw e; // resumes on the next run
        log(project, `${clip.id}: remake failed (${e.message}); keeping the first take.`, 'warn');
        if (fs.existsSync(path.join(qdir, `${clip.id}.take1.json`))) for (const ext of ['json', 'transcript.json']) fs.copyFileSync(path.join(qdir, `${clip.id}.take1.${ext}`), path.join(qdir, `${clip.id}.${ext}`));
        qc = readJSON(path.join(qdir, `${clip.id}.json`)) || qc; fc.keptTake = 1;
      }
    }
    if (story.length && !fc.remade) qc.issues.forEach(i => { if (i.fix === 'remake') i.fix = 'leave'; });
    fc.qc = { score: qc.score, summary: qc.summary, issues: qc.issues.length, lines: qc.auto.lines.map(l => l.status) };
    fc.fixes = fixesFrom(qc, qc.auto.duration);
    writeJSON(path.join(fdir(project), 'fixes.json'), Object.fromEntries(Object.entries(f.clips).map(([k, v]) => [k, v.fixes || null])));
    results[clip.id] = { path: out, lines: located };
    fc.status = 'done';
    log(project, `${clip.id} ready: QC ${qc.score}/10 – ${qc.summary}`);
    if (!ctx.test) scheduleRoughCut(project, ctx.plan); // add it to the progress preview
  } catch (e) {
    fc.status = e instanceof ProviderError && e.code === 'stalled' ? 'stalled' : 'failed'; fc.error = e.message;
    log(project, `${clip.id} ${fc.status}: ${e.message}. Resume retries it (a submitted job is collected, never paid twice).`, 'error');
  }
  publish(project);
}

/** Replace a bad 3-6 s shot: a new still ($0.04) animated with HappyWan (image to video), spliced over the bad seconds. */
export async function makeReplacements(project, settings, { script, plan, stills }, clip, res) {
  const fc = project.factory.clips[clip.id]; if (!fc?.fixes?.replace?.length) return;
  const dir = fdir(project, 'qc');
  const refs = clip.images.map(id => stills[id]?.path || plan.photos.find(p => p.id === id)?.path).filter(p => p && fs.existsSync(p)).slice(0, 6);
  const tr = readJSON(path.join(dir, `${clip.id}.transcript.json`)); const words = (tr?.words || []).filter(w => /[a-z0-9]/i.test(w.word || ''));
  for (const [k, r] of fc.fixes.replace.entries()) {
    if (r.video && fs.existsSync(r.video)) continue;
    // a shot over speech is allowed only when the speaker is off camera or in voice-over (r.voiceover: Ad 15 s27a/s06, 2026-12-13)
    if (!r.voiceover && words.some(w => r.t0 < w.end && r.t1 > w.start)) { r.skipped = 'covers a spoken line'; continue; } // the edit would drop it anyway: don't pay for it
    // product shots keep their own take: a new still from the Revana image model can change the pouch or the softgels,
    // which is worse than the small flaw it replaces (2026-12-10, s16: four softgels instead of three for 1.4 s)
    if (clip.product && !r.still) { r.skipped = 'product shot: a new still could change the product'; continue; }
    r.prompt = scrubText(r.prompt) || r.prompt; // replacement shots never get text cards either
    // r.still: a start frame made beforehand (on Flow, with the exact references); otherwise one is made here
    const still = r.still && fs.existsSync(r.still) ? r.still : path.join(dir, `${clip.id}-replace${k + 1}.png`);
    if (still !== r.still) await run({ key: settings.videoApiKey, model: MODELS.still, input: { prompt: r.prompt, resolution: '2K', aspect_ratio: '9:16', ...(refs.length ? { image_urls: refs } : {}) }, out: still, label: `replace still ${clip.id}#${k + 1}`, spendLog: spendLogOf(project) });
    const vid = path.join(dir, `${clip.id}-replace${k + 1}.mp4`);
    const dur = Math.max(MODELS.minClip, Math.min(15, Math.ceil(r.t1 - r.t0)));
    await run({ key: settings.videoApiKey, model: MODELS.replace, input: { prompt: `${r.prompt} Slow, subtle natural movement; the camera holds or pushes in slowly.`, image_url: still, duration: dur, resolution: res === '480p' ? '480p' : '720p', aspect_ratio: '9:16', audio: false }, out: vid, label: `replace shot ${clip.id}#${k + 1}`, spendLog: spendLogOf(project) });
    r.video = vid;
  }
  publish(project);
}

/** Rebuild the progress preview a few seconds after a clip finishes: one build at a time per project; a clip that
 *  finishes during a build triggers one more build right after. Normalized clips are cached, so it is quick. */
const rcState = new Map();
export function scheduleRoughCut(project, plan, delay = 6000) {
  const s = rcState.get(project.id) || {}; rcState.set(project.id, s);
  if (s.running) { s.dirty = true; return; }
  clearTimeout(s.timer);
  s.timer = setTimeout(async () => {
    s.running = true; s.dirty = false;
    try { await roughCut(project, plan || loadPlan(project)); } catch (e) { log(project, `Preview update failed: ${e.message}`, 'warn'); }
    finally { s.running = false; if (s.dirty) scheduleRoughCut(project, plan, 1500); }
  }, delay);
}

export async function roughCut(project, plan) {
  const f = project.factory;
  const order = plan.clips.filter(c => (!c.hook_id || c.hook_id === 'H1') && f.clips[c.id]?.status === 'done' && f.clips[c.id]?.file && fs.existsSync(f.clips[c.id].file) && !f.clips[c.id]?.fixes?.drop);
  if (!order.length) return;
  const normed = {};
  for (const c of order) { const tr = readJSON(path.join(fdir(project, 'qc'), `${c.id}.transcript.json`)); normed[c.id] = await normalizeClip(project, c.id, f.clips[c.id].file, f.clips[c.id].fixes || {}, tr, editOpts(project, c)).catch(() => normalizeClip(project, c.id, f.clips[c.id].file, {}, tr, editOpts(project, c))); }
  const r = await joinClips(project, order.map(c => normed[c.id]), path.join(fdir(project, 'out'), 'rough-cut.mp4'));
  // save onto the latest copy of the project (a note or status may have changed while this was building)
  const tgt = live.get(project.id) || getProject(project.id) || project;
  tgt.preview = { path: r.path, duration: r.duration, width: 720, height: 1280, renderedAt: Date.now(), timeline: timeline(order, normed), scenes: [], fromFactory: true };
  const total = plan.clips.filter(c => !c.hook_id || c.hook_id === 'H1').length;
  // one small frame per clip for the clip strip (made once per normalized clip)
  const thumbs = [];
  for (const c of order) {
    const src = normed[c.id]; const th = path.join(fdir(project, 'out/thumbs'), `rough-${c.id}.jpg`);
    try { if (!fs.existsSync(th) || fs.statSync(th).mtimeMs < fs.statSync(src).mtimeMs) await ffmpeg(['-ss', '0.6', '-i', src, '-frames:v', '1', '-vf', 'scale=180:-2', '-q:v', '4', th]); thumbs.push(`${fileUrl(th)}?v=${Math.round(fs.statSync(th).mtimeMs)}`); } catch { thumbs.push(null); }
  }
  const rc = { thumbs, url: `${fileUrl(r.path)}?v=${Date.now()}`, duration: r.duration, clips: order.length, total, timeline: timeline(order, normed), titles: Object.fromEntries(order.map(c => [c.id, String(c.summary || '').split(/[.:;!?]/)[0].slice(0, 40)])), updatedAt: Date.now() };
  tgt.factory.roughCut = rc; if (tgt !== project && project.factory) project.factory.roughCut = rc;
  publish(tgt);
}

/**
 * Caption inputs for a cut: each normalized clip with its offset (transcribed on its own, so word times stay
 * tight) and the script's on-screen text cards placed at their beats. Returns (clips) => { segments, overlays }.
 */
async function captionPlan(project, settings, plan, normed) {
  const raw = readJSON(path.join(fdir(project, 'script'), 'script.json'));
  // no text cards at all unless brand.js switches them on (the user's rule, 2026-12-11)
  const cards = MODELS.textCards === false ? [] : await onScreenText(project, settings, raw).catch((e) => { log(project, `On-screen text cards skipped: ${e.message.slice(0, 120)}`, 'warn'); return []; });
  const byId = Object.fromEntries(plan.clips.map(c => [c.id, c]));
  return (clips) => {
    let t = 0;
    const segments = clips.filter(c => normed[c.id]).map(c => { const d = Number(readJSON(`${normed[c.id]}.key`)?.d) || 0; const s = { id: c.id, path: normed[c.id], offset: t, duration: d, lineIds: c.line_ids || [] }; t += d; return s; });
    const overlays = reviewCards(project, placeCards(cards, segments, byId), segments, normed);
    if (segments.some(s => !s.duration || !fs.existsSync(s.path))) return { overlays }; // fall back to one pass over the whole file
    return { segments, overlays };
  };
}

/** What the edit needs to trim dead air cleanly: the clip's shot cuts (from QC) and its kind. */
function editOpts(project, c) {
  const q = qcOf(project, c.id); const fc = project.factory?.clips?.[c.id] || {}; const dir = fdir(project, 'clips');
  // the shot list of the take that is actually in the cut (a review remake has its own: <id>.rN.json)
  const rk = String(fc.file || '').match(/\.r(\d+)\.mp4$/);
  const req = (rk && readJSON(path.join(dir, `${c.id}.r${rk[1]}.json`))) || (fc.remade && fc.keptTake !== 1 && readJSON(path.join(dir, `${c.id}.take2.json`))) || readJSON(path.join(dir, `${c.id}.json`));
  const shots = req?.shots || [];
  const shotOf = (id) => shots.find(s => s.line_id === id || (s.extra || []).includes(id));
  const lines = (q?.auto?.lines || []).filter(l => l.start != null && l.end != null).sort((x, y) => x.start - y.start);
  const gaps = lines.slice(0, -1).map((l, i) => { const n = lines[i + 1]; const sa = shotOf(l.id), sb = shotOf(n.id); return { a: l.end, b: n.start, planned: sa && sb && sb !== sa ? Math.max(0, sb.start - sa.end) : null }; });
  const firstShot = shots.find(s => s.line_id);
  const lastLine = [...shots].reverse().find(s => s.line_id || (s.extra || []).length);
  const tail = lastLine && shots.length ? Math.max(0, Math.max(...shots.map(s => s.end)) - lastLine.end) : null;
  return { cuts: q?.auto?.cuts || [], kind: c.kind || 'drama', wordless: !(c.line_ids || []).length, planned: { lead: firstShot ? firstShot.start : null, tail, gaps } };
}

/** Text-card changes from review notes (fixes.overlays, in raw clip time): remove / replace / add editor cards. */
function reviewCards(project, cards, segments, normed) {
  let out = cards.slice();
  for (const sg of segments) {
    const adds = project.factory.clips?.[sg.id]?.fixes?.overlays || []; if (!adds.length) continue;
    const k = readJSON(`${normed[sg.id]}.key`) || {}; const keep = k.keep; const sp = Number(k.speed) || 1;
    const map = (x) => { if (!keep) return x / sp; let acc = 0; for (const [a, b] of keep) { if (x >= b) acc += b - a; else if (x > a) return (acc + (x - a)) / sp; else return acc / sp; } return acc / sp; };
    for (const o of adds) {
      const lo = sg.offset, hi = sg.offset + sg.duration;
      if (o.replace) out = out.filter(c => !(c.end > lo && c.start < hi && c.text.toLowerCase().includes(o.replace.toLowerCase())));
      if (o.text) { const start = Math.min(hi - 0.7, lo + map(o.start)); out.push({ text: o.text, style: 'card', start: Math.round(start * 100) / 100, end: Math.round(Math.min(hi - 0.1, Math.max(start + 0.8, lo + map(o.end))) * 100) / 100 }); }
    }
  }
  return out.sort((a, b) => a.start - b.start);
}
function timeline(clips, normed) {
  // per-clip offsets in the joined file, for the player's clip strip
  const out = []; let t = 0;
  for (const c of clips) { const d = Number(readJSON(`${normed[c.id]}.key`)?.d) || 0; out.push({ clip: c.id, start: Math.round(t * 100) / 100, duration: d }); t += d; }
  return out;
}

/** Muted word spans mapped into the joined file's timeline (they get no captions). */
function dropRanges(project, clips, normed) {
  const f = project.factory; const out = []; let t = 0;
  for (const c of clips) {
    const fx = f.clips[c.id]?.fixes || {}; const keep = readJSON(`${normed[c.id]}.key`)?.keep ?? fx.keep; // the edit's final keep ranges (QC cuts + dead-air trims)
    const sp = Number(readJSON(`${normed[c.id]}.key`)?.speed) || 1;
    const map = (x) => { if (!keep) return x / sp; let acc = 0; for (const [a, b] of keep) { if (x >= b) acc += b - a; else if (x > a) return (acc + (x - a)) / sp; else return acc / sp; } return acc / sp; };
    for (const [a, b] of fx.mute || []) out.push([t + map(a), t + map(b)]);
    t += Number(readJSON(`${normed[c.id]}.key`)?.d) || 0;
  }
  return out;
}
