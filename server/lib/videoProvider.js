import fs from 'fs';
import path from 'path';
import { nanoid } from 'nanoid';
import { placeholderClip } from './ffmpeg.js';
import { DATA } from './store.js';

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const REVANA = 'https://api.revana.si/v1';

// ---------------------------------------------------------------- catalog
let catalogCache = { at: 0, models: [] };

/** Video models available on Revana right now (cached 10 min). */
export async function revanaModels(apiKey) {
  if (Date.now() - catalogCache.at < 10 * 60 * 1000 && catalogCache.models.length) return catalogCache.models;
  const r = await fetch(`${REVANA}/models`, { headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : {} });
  if (!r.ok) throw new Error(`Revana models ${r.status}`);
  const j = await r.json();
  const list = (j.data || j.models || j).filter(m => m.kind === 'video' && (m.tasks || []).includes('text_to_video'));
  catalogCache = {
    at: Date.now(),
    models: list.map(m => ({
      id: m.id, label: `${m.name} (${m.maker})`, maker: m.maker, tasks: m.tasks || [], options: m.options || {}, price: m.price || null,
      durations: normalizeDurations(m.options?.durations),
    })),
  };
  return catalogCache.models;
}

function normalizeDurations(d) {
  if (Array.isArray(d)) return d;
  if (d && typeof d === 'object') return { min: d.min, max: d.max };
  return [5, 10];
}

export function pickDuration(durations, wanted) {
  const w = Math.max(1, Math.ceil(wanted));
  if (Array.isArray(durations)) return durations.find(x => x >= w) ?? durations[durations.length - 1];
  return Math.min(durations.max ?? 15, Math.max(durations.min ?? 2, w));
}

function pickAspect(allowed, wanted) {
  if (!allowed?.length) return undefined;
  if (allowed.includes(wanted)) return wanted;
  const alias = { '4:5': ['3:4', '9:16', '1:1'], '9:16': ['3:4', 'adaptive'], '16:9': ['4:3', '21:9', 'adaptive'], '1:1': ['4:3', '3:4'] }[wanted] || [];
  for (const a of alias) if (allowed.includes(a)) return a;
  return allowed[0];
}

function pickResolution(allowed, wanted) {
  if (!allowed?.length) return undefined;
  if (allowed.includes(wanted)) return wanted;
  const order = ['360p', '480p', '512p', '540p', 'draft', '720p', '768p', 'hd', '1080p', 'fhd', '2K', '4K'];
  const wi = order.indexOf(wanted);
  const sorted = [...allowed].sort((a, b) => order.indexOf(a) - order.indexOf(b));
  return sorted.find(r => order.indexOf(r) >= wi) || sorted[sorted.length - 1];
}

/** Price per second for a model at a resolution, if listed. */
export function pricePerSecond(model, resolution, audio = false) {
  const p = model?.price?.usd;
  if (p == null) return null;
  if (typeof p === 'number') return p;
  if (audio && p[`${resolution}+audio`] != null) return p[`${resolution}+audio`];
  return p[resolution] ?? p.standard ?? Object.values(p)[0] ?? null;
}

// ---------------------------------------------------------------- uploads (reference frames)
const UPLOAD_CACHE = path.join(DATA, 'revana-uploads.json');
function readUploadCache() { try { return JSON.parse(fs.readFileSync(UPLOAD_CACHE, 'utf8')); } catch { return {}; } }

/** Upload a local file to Revana and return a public URL usable as a generation reference (cached ~13 days). */
export async function revanaUpload(apiKey, filePath, contentType = 'image/jpeg') {
  const cache = readUploadCache();
  const stat = fs.statSync(filePath);
  const key = `${filePath}:${stat.mtimeMs}`;
  const hit = cache[key];
  if (hit && Date.now() < hit.expires) return hit.url;
  const bytes = fs.readFileSync(filePath);
  const r = await fetch(`${REVANA}/uploads`, {
    method: 'POST', headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ content_type: contentType, bytes: bytes.length, filename: path.basename(filePath) }),
  });
  if (!r.ok) throw new Error(`Revana upload link failed (${r.status}): ${(await r.text()).slice(0, 300)}`);
  const u = await r.json();
  const put = await fetch(u.upload_url, { method: u.upload_method || 'PUT', headers: u.upload_headers || {}, body: bytes });
  if (!put.ok) throw new Error(`Revana upload PUT failed (${put.status})`);
  cache[key] = { url: u.url, expires: Date.now() + 13 * 24 * 3600 * 1000 };
  fs.writeFileSync(UPLOAD_CACHE, JSON.stringify(cache, null, 1));
  return u.url;
}

export async function revanaBalance(apiKey) {
  const r = await fetch(`${REVANA}/balance`, { headers: { Authorization: `Bearer ${apiKey}` } });
  if (!r.ok) throw new Error(`Revana balance ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return r.json();
}

// ---------------------------------------------------------------- Revana generation
async function revanaGenerate({ settings, prompt, duration, aspect, referenceImagePath, referenceImagePaths = [], characterSheetPaths = [], referenceMedia = null, wantAudio = false, out, onLog, onSubmit }) {
  const key = settings.videoApiKey;
  const models = await revanaModels(key);
  const model = models.find(m => m.id === settings.videoModel) || { id: settings.videoModel, tasks: ['text_to_video', 'image_to_video'], options: {}, durations: [5, 10] };
  const opt = model.options || {};
  const input = { prompt };
  input.duration = pickDuration(model.durations, duration);
  const ar = pickAspect(opt.aspect_ratios, aspect); if (ar) input.aspect_ratio = ar;
  const res = pickResolution(opt.resolutions, settings.videoResolution || '720p'); if (res) input.resolution = res;
  if (opt.audio === true) input.audio = !!wantAudio; // dialogue and narration are performed by the model; silent B-roll stays silent

  // Reference handling. Character sheets are always visual references when the model can take them.
  const mode = settings.referenceMode || 'reference_images';
  let refNote = 'text-to-video';
  const sheets = referenceMedia ? [] : characterSheetPaths.filter(p => p && fs.existsSync(p));
  if (referenceMedia) {
    // Recipe mode: the prompt already names @Image1… and @Audio1… in this exact order.
    const imgs = (referenceMedia.images || []).filter(p => p && fs.existsSync(p));
    const auds = (referenceMedia.audios || []).filter(p => p && fs.existsSync(p));
    if (imgs.length) { input.image_urls = []; for (const p of imgs) input.image_urls.push(await revanaUpload(key, p, /\.png$/i.test(p) ? 'image/png' : 'image/jpeg')); }
    if (auds.length) { input.audio_urls = []; for (const p of auds) input.audio_urls.push(await revanaUpload(key, p, /\.wav$/i.test(p) ? 'audio/wav' : 'audio/mpeg')); }
    refNote = `reference-to-video with ${imgs.length} image(s) and ${auds.length} voice(s)`;
  } else if (sheets.length && model.tasks.includes('reference_to_video')) {
    const max = Math.min(opt.max_input_images || 6, 6, sheets.length);
    input.image_urls = [];
    for (const p of sheets.slice(0, max)) input.image_urls.push(await revanaUpload(key, p, /\.png$/i.test(p) ? 'image/png' : 'image/jpeg'));
    input.prompt = `${prompt}\n\nThe reference images are character sheets (close-up and full body on a grey backdrop). Match each person's face, body, hair and wardrobe exactly in every shot. Use them for identity only: never show the grey backdrop, the two-panel layout or their poses; follow the SHOTS for action, setting, framing and camera.`;
    refNote = `reference-to-video with ${input.image_urls.length} character sheet(s)`;
  } else if (sheets.length && model.tasks.includes('image_to_video') && mode !== 'none') {
    input.image_url = await revanaUpload(key, sheets[0], /\.png$/i.test(sheets[0]) ? 'image/png' : 'image/jpeg');
    refNote = 'image-to-video from character sheet';
  } else if (mode !== 'none') {
    const refs = (referenceImagePaths.length ? referenceImagePaths : (referenceImagePath ? [referenceImagePath] : [])).filter(p => p && fs.existsSync(p));
    if (refs.length) {
      if (mode === 'reference_images' && model.tasks.includes('reference_to_video')) {
        const max = Math.min(opt.max_input_images || 4, 4, refs.length);
        input.image_urls = [];
        for (const p of refs.slice(0, max)) input.image_urls.push(await revanaUpload(key, p));
        input.prompt = `${prompt}\n\nThe attached reference images show the people and the color grade to match. Keep their faces, bodies and wardrobe consistent, but follow THIS scene description for the action, setting, framing and camera. Do not copy the composition of the references and do not reproduce any text, captions or logos visible in them.`;
        refNote = `reference-to-video with ${input.image_urls.length} reference frame(s)`;
      } else if (model.tasks.includes('image_to_video')) {
        input.image_url = await revanaUpload(key, refs[0]);
        refNote = 'image-to-video from hero frame';
      }
    }
  }

  const body = { model: model.id, input, max_cost_usd: Number(settings.maxClipCostUsd) || 3 };
  const headers = { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' };
  // Ask Revana for the exact price of this exact request and make it the spending limit.
  try {
    const qr = await fetch(`${REVANA}/generations/quote`, { method: 'POST', headers, body: JSON.stringify({ model: model.id, input }) });
    if (qr.ok) { const qj = await qr.json(); if (qj.quoted_usd != null) { body.max_cost_usd = Math.max(qj.reserved_usd || 0, qj.quoted_usd) + 0.01; onLog?.(`Revana quote $${qj.quoted_usd.toFixed(2)}; spending limit set to $${body.max_cost_usd.toFixed(2)}.`); } }
  } catch { /* keep default cap */ }
  const pps = pricePerSecond(model, input.resolution, !!input.audio);
  onLog?.(`Submitting to Revana ${model.id} · ${input.duration}s ${input.resolution || ''} ${input.aspect_ratio || ''} · ${refNote}${input.audio ? ' · native speech' : ''}${pps != null ? ` · ~$${(pps * input.duration).toFixed(2)}` : ''}`);

  let gen;
  for (let attempt = 0; attempt < 6; attempt++) {
    const r = await fetch(`${REVANA}/generations`, { method: 'POST', headers: { ...headers, 'Idempotency-Key': `avs-${nanoid(12)}` }, body: JSON.stringify(body) });
    if (r.status === 429 || r.status === 503) {
      const wait = Math.min(60, Number(r.headers.get('retry-after')) || 10);
      onLog?.(`Revana busy (${r.status}); retrying in ${wait}s…`);
      await sleep(wait * 1000); continue;
    }
    if (!r.ok) {
      let msg = await r.text(); try { msg = JSON.parse(msg).error?.message || msg; } catch { /* keep */ }
      throw new Error(`Revana ${r.status}: ${msg.slice(0, 400)}`);
    }
    gen = await r.json(); break;
  }
  if (!gen) throw new Error('Revana kept returning busy; try again later.');
  try { onSubmit?.(gen.id); } catch { /* bookkeeping only */ }
  return revanaPoll(key, gen.id, out, onLog, model.id);
}

/** Wait for a Revana generation and download it. Also used after a server restart to collect jobs that kept running. */
export async function revanaPoll(key, genId, out, onLog, modelId = null) {
  const headers = { Authorization: `Bearer ${key}` };
  const gen = { id: genId };
  const model = { id: modelId };
  const started = Date.now();
  let lastLog = 0;
  while (Date.now() - started < 25 * 60 * 1000) {
    await sleep(4000);
    const s = await fetch(`${REVANA}/generations/${gen.id}`, { headers });
    if (!s.ok) throw new Error(`Revana status ${s.status}`);
    const st = await s.json();
    if (st.status === 'succeeded') {
      const c = await fetch(`${REVANA}/generations/${gen.id}/content`, { headers });
      if (!c.ok) throw new Error(`Revana download ${c.status}`);
      fs.writeFileSync(out, Buffer.from(await c.arrayBuffer()));
      return { out, costUsd: st.cost_usd, generationId: gen.id, model: model.id || st.model };
    }
    if (st.status === 'failed') throw new Error(`Revana generation failed: ${st.error?.code || ''} ${st.error?.message || ''}${st.error?.reason ? ` (${st.error.reason})` : ''}`.trim());
    if (Date.now() - lastLog > 20000) { lastLog = Date.now(); onLog?.(`…${st.status}${st.message ? ` – ${st.message}` : ''}`); }
  }
  throw new Error('Timed out waiting for Revana.');
}

// ---------------------------------------------------------------- custom endpoint
async function download(url, out) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`Download failed (${r.status})`);
  fs.writeFileSync(out, Buffer.from(await r.arrayBuffer()));
  return out;
}
const findVideoUrl = (j) => j?.video?.url || j?.videos?.[0]?.url || j?.output?.url || j?.video_url || j?.url || null;

async function customGenerate({ settings, prompt, duration, aspect, referenceImagePath, out }) {
  const body = { prompt, duration, aspect_ratio: aspect, model: settings.videoModel };
  if (referenceImagePath && settings.referenceMode !== 'none') body.image_url = `data:image/jpeg;base64,${fs.readFileSync(referenceImagePath).toString('base64')}`;
  const r = await fetch(settings.videoBaseUrl, { method: 'POST', headers: { Authorization: `Bearer ${settings.videoApiKey}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error(`Custom video API ${r.status}: ${(await r.text()).slice(0, 400)}`);
  const j = await r.json(); const url = findVideoUrl(j);
  if (!url) throw new Error('Custom API response had no video url');
  return { out: await download(url, out) };
}

// ---------------------------------------------------------------- entry
/** Returns { out, costUsd?, generationId?, model? } */
export async function generateClip(opts) {
  const { settings, prompt, duration, out, width, height, label } = opts;
  switch (settings.videoProvider) {
    case 'revana':
      if (!settings.videoApiKey) throw new Error('No Revana API key set (Settings → Video generation).');
      return revanaGenerate(opts);
    case 'custom':
      return customGenerate(opts);
    default:
      await placeholderClip({ text: prompt, duration: Math.max(2, duration), out, width, height, color: '#141414', label: label || 'B-ROLL PLACEHOLDER' });
      return { out, costUsd: 0 };
  }
}
