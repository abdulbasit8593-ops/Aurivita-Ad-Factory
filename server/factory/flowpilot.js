// Stills on Google Flow through FlowPilot (the team's Flow driver in the user's own Chrome), with Nano Banana 3.
// FlowPilot is reached over its MCP endpoint (streamable HTTP, JSON-RPC): open a session, call one tool, close the
// session again (open sessions pile up and FlowPilot answers 503). FlowPilot is never started, stopped or restarted
// from here, and nothing is written into its folders: only its tools are called.
import fs from 'fs';
import path from 'path';
import os from 'os';

const DEFAULT_URL = 'http://127.0.0.1:8001/mcp/';
export const urlOf = (settings) => String(settings?.flowpilotUrl || process.env.FLOWPILOT_MCP || DEFAULT_URL);

export class FlowPilotError extends Error {
  constructor(message, { code = 'flowpilot', next = '', detail = null } = {}) { super(message); this.code = code; this.next = next; this.detail = detail; }
}

async function post(url, body, sid) {
  const headers = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' };
  if (sid) headers['Mcp-Session-Id'] = sid;
  let r;
  try { r = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(15 * 60 * 1000) }); }
  catch (e) { throw new FlowPilotError(`FlowPilot is not answering at ${url}. Start FlowPilot (and its Chrome window), then try again.`, { code: 'offline', next: 'start_flowpilot', detail: e.message }); }
  if (!r.ok && r.status !== 202) throw new FlowPilotError(`FlowPilot answered ${r.status} ${r.statusText}.`, { code: r.status === 503 ? 'busy' : 'http', next: 'retry_later' });
  const newSid = r.headers.get('mcp-session-id') || sid;
  const raw = await r.text();
  const msgs = [];
  for (const ln of raw.split(/\r?\n/)) if (ln.startsWith('data:')) { try { msgs.push(JSON.parse(ln.slice(5).trim())); } catch { /* keep-alive */ } }
  if (!msgs.length && raw.trim().startsWith('{')) { try { msgs.push(JSON.parse(raw)); } catch { /* not JSON */ } }
  return { sid: newSid, msgs };
}

/** Call one FlowPilot tool; returns its result (parsed JSON when the tool answers JSON text). */
export async function callTool(settings, name, args = {}) {
  const url = urlOf(settings);
  const { sid } = await post(url, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'aurivita-ad-factory', version: '1' } } });
  try {
    await post(url, { jsonrpc: '2.0', method: 'notifications/initialized' }, sid);
    const { msgs } = await post(url, { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name, arguments: args } }, sid);
    const m = msgs.find(x => x.id === 2);
    if (!m) throw new FlowPilotError(`FlowPilot gave no answer to ${name}.`, { code: 'no_answer', next: 'retry_later' });
    if (m.error) throw new FlowPilotError(`FlowPilot refused ${name}: ${m.error.message || JSON.stringify(m.error)}`, { code: 'tool_error', detail: m.error });
    const txt = (m.result?.content || []).filter(c => c.type === 'text').map(c => c.text).join('\n');
    let out = txt; try { out = JSON.parse(txt); } catch { /* plain text */ }
    if (m.result?.isError) throw new FlowPilotError(`FlowPilot: ${typeof out === 'string' ? out : out?.error?.meaning || out?.error || JSON.stringify(out).slice(0, 300)}`, { code: out?.error?.code || 'tool_error', next: out?.error?.next || '', detail: out });
    return out;
  } finally {
    // close the session (open ones pile up)
    fetch(url, { method: 'DELETE', headers: { 'Mcp-Session-Id': sid }, signal: AbortSignal.timeout(10000) }).catch(() => {});
  }
}

/** FlowPilot's account, credits and pauses, or { online: false, error } when it is not running. */
export async function flowStatus(settings) {
  try { const s = await callTool(settings, 'flow_status', { detail: 'brief' }); return { online: true, status: s }; }
  catch (e) { return { online: false, error: e.message, code: e.code }; }
}

/** The Flow project for this ad: the one saved on the ad, the one in Settings, or a new one named after the ad.
 *  One creation at a time per ad: stills are made six at once, and parallel creations made Flow's page navigate
 *  over itself (2026-12-10: "Page.goto: net::ERR_ABORTED"). */
const creating = new Map();
export function flowProjectFor(project, settings, saveProject) {
  const key = project.id;
  if (project.factory?.flowProject) return Promise.resolve(project.factory.flowProject);
  if (!creating.has(key)) creating.set(key, flowProjectNow(project, settings, saveProject).finally(() => creating.delete(key)));
  return creating.get(key);
}
async function flowProjectNow(project, settings, saveProject) {
  const f = project.factory || (project.factory = {});
  if (f.flowProject) return f.flowProject;
  if (settings.flowProject) { f.flowProject = settings.flowProject; saveProject?.(project); return f.flowProject; }
  const name = `Aurivita ${project.customTitle || project.meta?.title || project.name} stills`.slice(0, 80);
  const r = await callTool(settings, 'flow_project', { action: 'create', name });
  const id = r?.project?.id8 || r?.project?.id || (typeof r?.project === 'string' ? r.project : null) || r?.id || r?.project_id || (typeof r === 'string' ? (r.match(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}|[0-9a-f]{8}/i) || [])[0] : null);
  if (!id) throw new FlowPilotError('FlowPilot made no Flow project for the stills.', { code: 'no_project', detail: r });
  f.flowProject = id; saveProject?.(project);
  return id;
}

/** What to pass as `project` to FlowPilot's tools. A project FlowPilot has just created is open in its tab but not
 *  yet in its registry, so its id is refused (PROJECT_NOT_FOUND); FlowPilot then works on the open project when no id
 *  is given. Read-only checks (flow_recall, flow_status), never flow_project 'use': switching pages while takes are
 *  generating breaks them. Checked once per project and remembered for ten minutes. */
const argCache = new Map();
export async function projectArg(settings, id) {
  const hit = argCache.get(id); if (hit && Date.now() - hit.at < 10 * 60 * 1000) return hit.arg;
  const short = String(id).slice(0, 8).toLowerCase();
  const known = await callTool(settings, 'flow_recall', { what: 'projects' }).catch(() => null);
  const rows = known?.projects || [];
  let arg;
  if (rows.some(r => String(r.id8 || r.id || r.projectId || '').toLowerCase().startsWith(short))) arg = id;
  else {
    const st = await callTool(settings, 'flow_status', { detail: 'brief' });
    if (String(st?.project?.id8 || '').toLowerCase() === short) arg = undefined; // the open project: FlowPilot uses it
    else throw new FlowPilotError(`FlowPilot does not know the Flow project ${short} yet, and another project (${st?.project?.id8 || 'none'}) is open. Open ${short} in FlowPilot's Chrome window, then try again.`, { code: 'PROJECT_NOT_FOUND', next: 'open_project' });
  }
  argCache.set(id, { arg, at: Date.now() });
  return arg;
}

/** "Image 1 is ..." prompts (the Ad Factory's convention) read as attached reference pictures on Flow. */
const ORD = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth', 'eleventh', 'twelfth', 'thirteenth', 'fourteenth'];
export function flowPrompt(prompt) {
  return String(prompt)
    .replace(/\b([Ii])mages (\d+)-(\d+)\b/g, (m, i, a, b) => `${i === 'I' ? 'R' : 'r'}eference pictures ${a} to ${b}`)
    .replace(/\b([Ii])mage (\d+)\b/g, (m, i, n) => `${i === 'I' ? 'The' : 'the'} ${ORD[Number(n) - 1] || `number ${n}`} reference picture`)
    .replace(/\bThe the\b/g, 'The').replace(/\bthe The\b/g, 'the');
}

/** Reference pictures go into the Flow project once (FlowPilot de-duplicates by content) and are attached by media
 *  id: attaching a file path at generate time made Flow's picture picker flake when many stills ran at once. */
const uploads = new Map(); // `${project}|${file}|${mtime}` -> Promise<media8 | null>
async function refIds(settings, refs0, P) {
  const known = refs0.map(r => (r && typeof r === 'object' && r.media ? r.media : null));
  const refs = refs0.map((r, i) => (known[i] ? null : (typeof r === 'object' ? r.path : r))).filter(Boolean);
  const key = (f) => `${P.project || 'open'}|${f}|${fs.existsSync(f) ? fs.statSync(f).mtimeMs : 0}`;
  const todo = refs.filter(f => !uploads.has(key(f)));
  if (todo.length) {
    const job = callTool(settings, 'flow_upload', { files: todo.map(f => path.resolve(f)).slice(0, 10), ...P })
      .then(r => Object.fromEntries((r?.uploaded || []).map(u => [path.resolve(u.path), u.media8 || String(u.media || '').slice(0, 8)])))
      .catch(() => ({}));
    for (const f of todo) uploads.set(key(f), job.then(m => m[path.resolve(f)] || null));
  }
  const ids = await Promise.all(refs.map(f => uploads.get(key(f))));
  for (const [i, f] of refs.entries()) if (!ids[i]) uploads.delete(key(f)); // not uploaded: try again next time
  const byFile = Object.fromEntries(refs.map((f, i) => [f, ids[i] || path.resolve(f)]));
  return refs0.map((r, i) => known[i] || byFile[typeof r === 'object' ? r.path : r]).filter(Boolean);
}

/** Flow media ids of finished takes, by tag (a snapshot, no waiting). A still made in this project is attached by
 *  its media id: no upload (re-uploading a Flow picture never appeared in the project, 2026-12-10). */
export async function mediaOf(settings, tags, project) {
  if (!tags.length) return {};
  const w = await callTool(settings, 'flow_wait', { tags, ...(project ? { project } : {}), timeout_seconds: 0, changes_only: false }).catch(() => null);
  const out = {};
  for (const v of (w?.items || [])) if (/^(done|complete|completed|finished|success)$/i.test(v.status || '') && v.outputs?.length) out[v.tag || v.ref] = v.outputs[0].id8;
  return out;
}

// a failure worth one more try: Flow's screen flaked (picker, stale page, lost click)
const FLAKE = /picker|flake|stale|did not open|not list|lost click|timed? ?out|navigation|context was destroyed|try again/i;
const DONE = /^(done|complete|completed|finished|success)$/i;
const FAILED = /^(failed|error|refused|blocked|cancel(l)?ed|rejected|give_up)$/i;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

/**
 * Make one picture on Flow: send the prompt with its reference pictures (absolute paths), wait for the take,
 * download it (4K by default) and save it as `out`. Returns { path, mediaId, credits, model }.
 */
export async function flowImage(settings, { project: flowProject, tag, prompt, refs = [], out, ratio = '9:16', quantity = 'x1', quality = '4k', isPaused = () => false, onProgress = () => {} }) {
  const model = settings.stillModel || 'Nano Banana 3';
  const pa = flowProject ? await projectArg(settings, flowProject) : undefined;
  const P = pa ? { project: pa } : {};
  const ingredients = refs.length ? await refIds(settings, refs, P) : [];
  // Flow's screen can flake while many stills run at once: the same still is sent again (new tag) up to two more times
  let lastErr = null;
  for (let n = 1; n <= 3; n++) {
    const t = n === 1 ? tag : `${tag}.f${n}`;
    try { return await flowOnce(settings, { tag: t, prompt, ingredients, model, ratio, quantity, quality, out, P, isPaused, onProgress }); }
    catch (e) {
      lastErr = e;
      const flake = FLAKE.test(e.message) || ['retry_once', 'wait_retry', 'recover_browser'].includes(e.next);
      // Flow's picture picker not opening is almost always the Flow window being hidden or minimized: one more try, then stop
      if (e.code === 'PICKER_FAILED' && n >= 2) throw Object.assign(e, { message: `${e.message} Bring FlowPilot's Google Flow window to the front and keep it visible (Chrome stops opening Flow's menus in a hidden window), then make the stills again.`, uiBlocked: true });
      if (!flake || e.code === 'paused' || n === 3) throw e;
      onProgress({ retry: n, reason: e.message.slice(0, 160) });
      await sleep(4000);
    }
  }
  throw lastErr;
}

async function flowOnce(settings, { tag, prompt, ingredients, model, ratio, quantity, quality, out, P, isPaused, onProgress }) {
  const item = { tag, prompt: flowPrompt(prompt), ...(ingredients.length ? { ingredients } : {}) };
  const sent = await callTool(settings, 'flow_generate', { items: [item], defaults: { mode: 'image', model, aspect_ratio: ratio, quantity }, ...P, priority: 'high' });
  const rejected = sent?.rejected?.find?.(x => x.tag === tag) || (Array.isArray(sent?.errors) ? sent.errors[0] : null);
  if (rejected) throw new FlowPilotError(`Flow did not take still ${tag}: ${rejected.meaning || rejected.message || JSON.stringify(rejected).slice(0, 200)}`, { code: rejected.code || 'rejected', next: rejected.next || '', detail: rejected });
  const batch = sent?.batch || sent?.ref || null;
  const started = Date.now();
  let view = null;
  while (Date.now() - started < 30 * 60 * 1000) {
    if (isPaused()) throw new FlowPilotError('Paused before the still was finished.', { code: 'paused' });
    const w = await callTool(settings, 'flow_wait', { ...(batch ? { batch } : { tags: [tag] }), ...P, timeout_seconds: 90, return_when: 'all', changes_only: false });
    const items = w?.items || [];
    view = items.find(x => (x.tag || x.ref) === tag) || items[0] || view;
    const human = (w?.notices || []).find(n => /needs_human|unusual activity|sign in|traffic/i.test(JSON.stringify(n)));
    if (human) onProgress({ waitingForHuman: true, notice: human });
    if (view && DONE.test(view.status || '') && view.outputs?.length) break;
    if (view && FAILED.test(view.status || '')) {
      const err = view.error || {};
      throw new FlowPilotError(`Flow could not make still ${tag}: ${err.meaning || err.message || view.status}`, { code: err.code || 'failed', next: err.next || '', detail: view });
    }
    onProgress({ status: view?.status, progress: view?.progress });
    await sleep(2000);
  }
  if (!view?.outputs?.length) throw new FlowPilotError(`Still ${tag} did not finish on Flow within 30 minutes.`, { code: 'timeout', next: 'retry_later' });
  const dest = path.join(path.dirname(out), '.flow-download', tag.replace(/[^\w.-]+/g, '_'));
  fs.mkdirSync(dest, { recursive: true });
  const pick = () => fs.readdirSync(dest).filter(x => /\.(png|jpe?g|webp)$/i.test(x)).map(x => path.join(dest, x)).sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
  const dl = await callTool(settings, 'flow_download', { targets: [tag], quality, dest, ...P, wait_seconds: 180 }).catch(e => ({ error: e.message }));
  let files = pick();
  // a slow 4K upscale comes back as a download batch: wait for it (up to 12 more minutes)
  for (let k = 0; !files.length && dl?.download && k < 8; k++) {
    await callTool(settings, 'flow_wait', { download: dl.download, timeout_seconds: 90 }).catch(() => null);
    files = pick();
  }
  // still nothing: the original picture, then FlowPilot's own archive copy (read only)
  if (!files.length) { await callTool(settings, 'flow_download', { targets: [tag], quality: 'original', dest, ...P, wait_seconds: 120 }).catch(() => null); files = pick(); }
  const archiveDir = settings.flowpilotDataDir || process.env.FLOWPILOT_DATA_DIR;
  if (!files.length && view.outputs[0]?.id8 && archiveDir) {
    try {
      const root = path.join(archiveDir, 'projects');
      for (const pd of fs.readdirSync(root)) {
        const md = path.join(root, pd, 'media'); if (!fs.existsSync(md)) continue;
        const hit = fs.readdirSync(md).find(x => x.startsWith(view.outputs[0].id8) && /\.(png|jpe?g|webp)$/i.test(x));
        if (hit) { fs.copyFileSync(path.join(md, hit), path.join(dest, hit)); files = pick(); break; }
      }
    } catch { /* no archive */ }
  }
  if (!files.length) throw new FlowPilotError(`FlowPilot reported the still ${tag} done but no picture arrived in ${dest}.`, { code: 'no_file', detail: dl });
  const { ffmpeg } = await import('./util.js');
  if (/\.png$/i.test(files[0])) fs.copyFileSync(files[0], out); else await ffmpeg(['-y', '-i', files[0], out]);
  return { path: out, tag, mediaId: view.outputs[0].id8 || null, credits: Number(view.cost_credits) || 0, model: view.model || model, download: dl };
}
