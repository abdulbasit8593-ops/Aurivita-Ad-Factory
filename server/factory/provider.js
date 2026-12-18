// Provider client (spec section 3): upload once (cached by file hash), quote, submit with the quote as
// the spending cap, save the job id next to the output right away, poll every 8 s (40 min max), download
// following the redirect WITHOUT the key, log every charge, and resume (never resubmit) after a restart.
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { DATA } from '../lib/store.js';
import { MODELS } from '../brand.js';

export const REVANA = 'https://api.revana.si/v1';
const UA = 'AurivitaAdFactory/1.0 (+local)';
const UPLOAD_CACHE = path.join(DATA, 'revana-uploads.json');
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const auth = (key, json = true) => ({ Authorization: `Bearer ${key}`, 'User-Agent': UA, ...(json ? { 'Content-Type': 'application/json' } : {}) });

const MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.mp4': 'video/mp4' };

function readCache() { try { return JSON.parse(fs.readFileSync(UPLOAD_CACHE, 'utf8')); } catch { return {}; } }

/** Reference pictures go up as a 2560 px high-quality JPEG: the 4K stills from Google Flow are 3060x5440 PNGs of
 *  25-33 MB and Revana takes at most 30 MB per image ("A image reference can be at most 30 MB", 2026-12-10), while a
 *  720p clip gains nothing from more than 2560 px. Made once next to the still (hidden name), remade if the still changes. */
const IMG_MAX_SIDE = 2560;
async function fitImage(file) {
  if (!/\.(png|jpe?g|webp)$/i.test(file)) return file;
  const out = path.join(path.dirname(file), `.up-${path.basename(file).replace(/\.[^.]+$/, '')}-${IMG_MAX_SIDE}.jpg`);
  // under 20 MB goes up as it is (product photos may be cut-out PNGs whose transparency a JPEG would turn black)
  if (fs.statSync(file).size <= 20 * 1024 * 1024) return file;
  if (fs.existsSync(out) && fs.statSync(out).size > 1000 && fs.statSync(out).mtimeMs >= fs.statSync(file).mtimeMs) return out;
  const { ffmpeg } = await import('../lib/ffmpeg.js');
  await ffmpeg(['-i', file, '-vf', `scale='if(gt(iw,ih),min(${IMG_MAX_SIDE},iw),-2)':'if(gt(iw,ih),-2,min(${IMG_MAX_SIDE},ih))':flags=lanczos`, '-frames:v', '1', '-q:v', '2', out]);
  return out;
}

/** Upload a local file once; returns the provider URL (cached by content hash). Pictures are fitted first. */
export async function upload(key, file0) {
  const file = await fitImage(file0);
  const bytes = fs.readFileSync(file);
  const hash = crypto.createHash('sha1').update(bytes).digest('hex');
  const cache = readCache();
  const hit = cache[`sha1:${hash}`];
  if (hit && Date.now() < hit.expires) return hit.url;
  const contentType = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
  let u; let lastErr;
  for (let i = 0; i < 5 && !u; i++) { // the upload service sometimes answers 502 or drops the connection; retry
    if (i) await sleep(5000 * i);
    try {
      const r = await fetch(`${REVANA}/uploads`, { method: 'POST', headers: auth(key), body: JSON.stringify({ content_type: contentType, bytes: bytes.length, filename: path.basename(file) }) });
      if (!r.ok) { const body = (await r.text()).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 160); lastErr = new Error(`Upload link failed (${r.status})${body ? `: ${body}` : ''}`); if (r.status >= 500 || r.status === 429) continue; throw lastErr; }
      const link = await r.json();
      const put = await fetch(link.upload_url, { method: link.upload_method || 'PUT', headers: link.upload_headers || {}, body: bytes });
      if (!put.ok) { lastErr = new Error(`Upload PUT failed (${put.status})`); continue; }
      u = link;
    } catch (e) { lastErr = e; if (/^Upload link failed \(4/.test(e.message) && !/\(429\)/.test(e.message)) throw e; }
  }
  if (!u) throw lastErr;
  const c2 = readCache();
  c2[`sha1:${hash}`] = { url: u.url, expires: Date.now() + 13 * 24 * 3600 * 1000, file: path.basename(file) };
  fs.writeFileSync(UPLOAD_CACHE, JSON.stringify(c2, null, 1));
  return u.url;
}

/** Swap local file paths inside an input object for uploaded URLs. */
async function resolveInput(key, input) {
  const out = { ...input };
  const isLocal = (v) => typeof v === 'string' && path.isAbsolute(v) && fs.existsSync(v);
  for (const k of ['image_urls', 'audio_urls', 'video_urls']) if (Array.isArray(out[k])) out[k] = await Promise.all(out[k].map(v => isLocal(v) ? upload(key, v) : v));
  for (const k of ['image_url', 'end_image_url', 'video_url', 'audio_url']) if (isLocal(out[k])) out[k] = await upload(key, out[k]);
  return out;
}

export async function quote(key, model, input) {
  const r = await fetch(`${REVANA}/generations/quote`, { method: 'POST', headers: auth(key), body: JSON.stringify({ model, input }) });
  if (!r.ok) throw new Error(`Quote failed (${r.status}): ${(await r.text()).slice(0, 300)}`);
  const j = await r.json();
  return { usd: Number(j.quoted_usd), reserved: Number(j.reserved_usd || j.quoted_usd), balance: j.available_usd ?? null };
}

export async function balance(key) {
  const r = await fetch(`${REVANA}/balance`, { headers: auth(key, false) });
  if (!r.ok) throw new Error(`Balance failed (${r.status})`);
  const j = await r.json();
  return Number(j.available_usd);
}

export async function models(key) {
  const r = await fetch(`${REVANA}/models`, { headers: auth(key, false) });
  if (!r.ok) throw new Error(`Models failed (${r.status})`);
  const j = await r.json();
  return j.data || j;
}

/** Download following the redirect without sending the key to the storage host. The provider can report
 *  "succeeded" a moment before the file is in storage (404) and storage can blip (5xx, cut connections), so
 *  retry for about 3 minutes before giving up; the job id stays on disk, so a later run still collects it. */
async function download(key, url, out) {
  const ours = url.startsWith(REVANA); // never send the key to a storage host
  let lastErr;
  for (let i = 0; i < 9; i++) {
    if (i) await sleep(Math.min(40000, 4000 * 2 ** (i - 1)));
    try {
      let r = await fetch(url, { headers: ours ? auth(key, false) : { 'User-Agent': UA }, redirect: 'manual' });
      if (r.status >= 300 && r.status < 400) r = await fetch(r.headers.get('location'));
      if (!r.ok) { lastErr = new Error(`Download failed (${r.status})`); if (r.status === 404 || r.status === 408 || r.status === 425 || r.status === 429 || r.status >= 500) continue; throw lastErr; }
      const buf = Buffer.from(await r.arrayBuffer());
      if (!buf.length) { lastErr = new Error('Download failed (empty file)'); continue; }
      fs.mkdirSync(path.dirname(out), { recursive: true });
      const tmp = `${out}.part`;
      fs.writeFileSync(tmp, buf);
      fs.renameSync(tmp, out);
      return;
    } catch (e) { lastErr = e; if (/^Download failed \((4(0[0-35-7]|1\d))\)/.test(e.message)) throw e; }
  }
  throw new ProviderError(`${lastErr?.message || 'Download failed'} (the job is paid and saved; the next run collects it without paying again)`, 'download');
}

export class ProviderError extends Error { constructor(msg, code) { super(msg); this.code = code; } }

// ---- Revana's MCP server (the user's choice, 2026-12-11: "use the MCP of revana"). The same Revana service and key
// as the REST API (a REST job shows up there with the same id), reached over MCP's JSON-RPC: generate_video,
// get_video (waits up to 40 s on Revana's side), get_video_link. Uploads stay on REST: the same Revana storage.
export const MCP = 'https://revana.si/api/mcp';
let mcpSeq = 0;
async function mcpCall(key, name, args) {
  const r = await fetch(MCP, { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'User-Agent': UA },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++mcpSeq, method: 'tools/call', params: { name, arguments: args } }) });
  const t = await r.text();
  if (!r.ok) throw new ProviderError(`MCP ${name} failed (${r.status}): ${t.slice(0, 300)}`, r.status === 429 || r.status >= 500 ? 'busy' : `http_${r.status}`);
  const msg = JSON.parse(t.includes('data:') ? t.split('\n').filter(l => l.startsWith('data:')).map(l => l.slice(5)).pop() : t);
  if (msg.error) throw new ProviderError(`MCP ${name}: ${msg.error.message || JSON.stringify(msg.error)}`.slice(0, 400), 'mcp_error');
  const text = msg.result?.content?.find(c => c.type === 'text')?.text || '{}';
  let data; try { data = JSON.parse(text); } catch { data = { message: text }; }
  if (msg.result?.isError) {
    const m = `MCP ${name}: ${typeof data.error === 'string' ? data.error : data.error?.message || data.message || text}`.slice(0, 400);
    // 2026-12-11: under a burst of 25 calls the MCP answered "Revana could not be reached; try again in a minute" for 3
    // quotes (nothing charged): retry that like a busy provider instead of failing the clip
    const transient = /could not be reached|try again|temporar|timed? ?out|unavailable|busy|rate limit|overloaded/i.test(m);
    throw new ProviderError(m, transient ? 'busy' : (data.error?.code || data.code || 'mcp_error'));
  }
  return data;
}
const usdOf = (s) => Number(String(s ?? '').replace(/[^0-9.]/g, '')) || 0;
/** The REST input names, renamed for the MCP's generate_video / get_quote. */
function mcpArgs(model, input) {
  const a = { model, prompt: input.prompt, resolution: input.resolution, duration: input.duration ? Math.max(1, Math.round(input.duration)) : undefined, aspect_ratio: input.aspect_ratio, audio: input.audio,
    reference_images: input.image_urls?.length ? input.image_urls : undefined, reference_audio: input.audio_urls?.length ? input.audio_urls : undefined,
    reference_videos: input.video_urls?.length ? input.video_urls : undefined, first_frame: input.image_url, end_frame: input.end_image_url };
  return Object.fromEntries(Object.entries(a).filter(([, v]) => v !== undefined && v !== null));
}
export async function mcpQuote(key, model, input) {
  const q = await mcpCall(key, 'get_quote', mcpArgs(model, input));
  if (q.available === false) throw new ProviderError(`Quote refused: ${q.reason || q.message || q.next || 'not available'}`, 'unavailable');
  return { usd: usdOf(q.quoted_usd), reserved: usdOf(q.up_to_usd || q.quoted_usd), balance: null, seconds: q.estimated_seconds ?? null };
}
// The MCP takes ONE reference audio for HappyWan ("happywan takes one reference audio", 2026-12-11) while the REST API
// takes up to 10, so a clip with two or three speakers' voice samples goes through the REST API (same service, same
// price, same queue); everything else goes through the MCP when the route is 'mcp'.
export const mcpCanCarry = (input) => (input?.audio_urls?.length || 0) <= 1;
const viaMcp = (input) => MODELS.videoRoute === 'mcp' && mcpCanCarry(input);

/**
 * Generate one output file. Idempotent: an existing output returns at once; an existing `<out>.id`
 * resumes polling that job instead of paying again.
 * spendLog: path of the JSON-lines spend log.  Returns { out, costUsd, id, quotedUsd, seconds, resumed }.
 */
const TRANSIENT = /terminated|fetch failed|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|socket hang up|other side closed|network|Upload link failed \((5\d\d|429)\)|Upload PUT failed|Download failed|Quote failed \((5\d\d|429)\)/i;
/** Network blips and "every route busy" (not charged) are retried here, up to 3 more times. Safe because a
 *  paid job's id is on disk before anything else happens: a retry resumes it, never pays twice. */
export async function run(opts) {
  for (let i = 0; ; i++) {
    try { return await runOnce(opts); }
    catch (e) {
      const transient = (e instanceof ProviderError) ? ['all_routes_failed', 'busy', 'download'].includes(e.code) : TRANSIENT.test(String(e?.message || e));
      if (!transient || i >= 3) throw e;
      const wait = [20, 60, 120][i];
      opts.onLog?.(`temporary problem (${String(e.message).slice(0, 120)}); trying again in ${wait}s`);
      await sleep(wait * 1000);
    }
  }
}

async function runOnce({ key, model, input, out, label, spendLog, onLog = () => {}, onSubmit, route }) {
  if (fs.existsSync(out)) return { out, costUsd: 0, cached: true };
  const idFile = `${out}.id`;
  let job = null;
  try { job = JSON.parse(fs.readFileSync(idFile, 'utf8')); } catch { /* new job */ }
  const t0 = Date.now();
  if (!job || !job.id) {
    // one idempotency key per output, written to disk BEFORE the POST: a retry or a restart resends the
    // same key, so the provider returns the job it already created instead of starting (and charging) a second one
    const pendingKey = job?.pendingKey || `af-${crypto.randomUUID()}`;
    const resolved = job?.resolved || await resolveInput(key, input);
    // route: 'mcp' or 'rest' for this one job (the per-clip speed test of 2026-12-11), else the brand default
    const mcp = job?.via ? job.via === 'mcp' : route ? route === 'mcp' && mcpCanCarry(resolved) : viaMcp(resolved);
    const q = job?.quote || (mcp ? await mcpQuote(key, model, resolved) : await quote(key, model, resolved));
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(idFile, JSON.stringify({ pendingKey, resolved, quote: q, model, label, at: Date.now(), via: mcp ? 'mcp' : 'rest' }));
    let gen;
    // through Revana's MCP server: the same idempotency key on every retry, so a retry never makes a second video
    if (mcp) for (let attempt = 0; attempt < 8 && !gen; attempt++) {
      try { gen = await mcpCall(key, 'generate_video', { ...mcpArgs(model, resolved), max_cost_usd: Math.round((Math.max(q.usd, q.reserved) + 0.01) * 100) / 100, idempotency_key: pendingKey }); }
      catch (e) {
        if (e instanceof ProviderError && !['busy', 'mcp_error'].includes(e.code) && !/rate|busy|try again|temporar/i.test(e.message)) { fs.rmSync(idFile, { force: true }); throw new ProviderError(`Submit failed: ${e.message}`, e.code); }
        onLog(`MCP submit problem (${String(e.message).slice(0, 120)}), retrying with the same key`); await sleep(15000);
      }
      if (gen && !gen.id) { const m = gen.message || gen.next || JSON.stringify(gen).slice(0, 200); fs.rmSync(idFile, { force: true }); throw new ProviderError(`Submit failed: ${m}`, 'mcp_error'); }
    }
    if (!mcp) for (let attempt = 0; attempt < 8 && !gen; attempt++) {
      let r;
      try { r = await fetch(`${REVANA}/generations`, { method: 'POST', headers: { ...auth(key), 'Idempotency-Key': pendingKey }, body: JSON.stringify({ model, input: resolved, max_cost_usd: Math.round((Math.max(q.usd, q.reserved) + 0.01) * 100) / 100 }) }); }
      catch (e) { onLog(`submit network error (${e.message}), retrying with the same key`); await sleep(10000); continue; }
      if (r.status === 429 || r.status >= 500) { const w = Math.min(60, Number(r.headers.get('retry-after')) || 10); onLog(`provider busy (${r.status}), retrying in ${w}s with the same key`); await sleep(w * 1000); continue; }
      if (r.status === 429 || r.status === 503) { const w = Math.min(60, Number(r.headers.get('retry-after')) || 10); onLog(`provider busy, retrying in ${w}s`); await sleep(w * 1000); continue; }
      if (!r.ok) { let m = await r.text(); try { m = JSON.parse(m).error?.message || m; } catch { /* keep */ } fs.rmSync(idFile, { force: true }); throw new ProviderError(`Submit failed (${r.status}): ${String(m).slice(0, 300)}`, `http_${r.status}`); }
      gen = await r.json();
    }
    if (!gen) throw new ProviderError('Provider kept returning busy; the same request key is kept, so the next run resends it safely', 'busy');
    job = { id: gen.id, model, quotedUsd: q.usd, label, submittedAt: Date.now(), via: mcp ? 'mcp' : 'rest' };
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(idFile, JSON.stringify(job));
    fs.writeFileSync(`${out}.request.json`, JSON.stringify({ model, input, via: job.via }, null, 1));
    onSubmit?.(job);
    onLog(`submitted ${model} job ${gen.id}${mcp ? ' through the MCP' : ''} (quote $${q.usd.toFixed(2)})`);
  } else onLog(`resuming job ${job.id}`);

  const start = Date.now(); let last = '';
  const mcpJob = job.via === 'mcp';
  // 90 min: on a busy day HappyWan runs 2-6x its typical time (2026-12-10: a 6-min job, with a reference video, ran 35+ min)
  while (Date.now() - start < 90 * 60 * 1000) {
    let st;
    if (mcpJob) { // get_video waits up to 40 s on Revana's side, so no sleep of our own unless it answers at once
      const t1 = Date.now();
      try { const v = await mcpCall(key, 'get_video', { id: job.id, wait_seconds: 40 }); st = { status: v.status, cost_usd: usdOf(v.cost_usd), output: { duration_s: v.result?.duration_s ?? null }, error: v.error ? (typeof v.error === 'string' ? { message: v.error } : v.error) : (['failed', 'canceled', 'cancelled', 'expired', 'rejected'].includes(v.status) ? { message: v.reason || v.message || v.next } : null) }; }
      catch (e) { onLog(`poll error (${e.message}), retrying`); await sleep(8000); continue; }
      if (Date.now() - t1 < 5000 && st.status !== 'succeeded') await sleep(8000);
    } else {
      await sleep(8000);
      try { const r = await fetch(`${REVANA}/generations/${job.id}`, { headers: auth(key, false) }); if (!r.ok) throw new Error(`status ${r.status}`); st = await r.json(); }
      catch (e) { onLog(`poll error (${e.message}), retrying`); continue; }
    }
    if (st.status !== last) { last = st.status; onLog(st.status); }
    if (st.status === 'succeeded') {
      let url = st.output?.urls?.[0] || `${REVANA}/generations/${job.id}/content`;
      if (mcpJob) { const l = await mcpCall(key, 'get_video_link', { id: job.id }); url = l.download_url || l.url || url; }
      await download(key, url, out);
      const rec = { t: Date.now(), label, out: path.basename(out), id: job.id, model, via: job.via || 'rest', cost_usd: Number(st.cost_usd) || 0, quoted_usd: job.quotedUsd ?? null, seconds: Math.round((Date.now() - (job.submittedAt || t0)) / 1000), duration_s: st.output?.duration_s ?? null };
      // flushed to disk at once: a laptop that loses power mid-run left the whole log as zero bytes (2026-12-11)
      if (spendLog) { const fd = fs.openSync(spendLog, 'a'); try { fs.writeSync(fd, JSON.stringify(rec) + '\n'); fs.fsyncSync(fd); } finally { fs.closeSync(fd); } }
      fs.rmSync(idFile, { force: true });
      return { out, costUsd: rec.cost_usd, id: job.id, quotedUsd: job.quotedUsd, seconds: rec.seconds, resumed: !!last };
    }
    if (['failed', 'canceled', 'cancelled', 'expired', 'rejected'].includes(st.status)) {
      fs.rmSync(idFile, { force: true }); // failed jobs are not charged; a retry submits fresh
      const code = st.error?.code || 'failed';
      throw new ProviderError(`${code}: ${st.error?.message || 'generation failed'}${st.error?.reason ? ` (${st.error.reason})` : ''}`, code);
    }
  }
  throw new ProviderError(`Job ${job.id} stalled (no result after 90 min); it will resume on the next run`, 'stalled');
}

/** Sum of the spend log. */
export function readSpend(spendLog) {
  try { return fs.readFileSync(spendLog, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)); } catch { return []; }
}
