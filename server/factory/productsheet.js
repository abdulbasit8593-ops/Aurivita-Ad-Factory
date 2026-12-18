// The brand product sheet: the standard product shots every ad must match (data/product/standard),
// the written look Claude reads from them, and one composite sheet image used by checks.
import fs from 'fs';
import path from 'path';
import { execFile } from 'child_process';
import { fileURLToPath } from 'url';
import { PRODUCT_DIR, productInfo, saveProductInfo, standardShots, catalogShots } from '../lib/product.js';
import { fileUrl, listProjects } from '../lib/store.js';
import { claude, imageBlock, text, ffmpeg, probe } from './util.js';

const STD = path.join(PRODUCT_DIR, 'standard');
export const SHEET = path.join(PRODUCT_DIR, 'product-sheet.jpg');
import { PRODUCT_KINDS } from '../brand.js';
export const KINDS = PRODUCT_KINDS;
const PY = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'py', 'sheet.py');
const url = (p) => (p && fs.existsSync(p) ? `${fileUrl(p)}?v=${Math.round(fs.statSync(p).mtimeMs)}` : null);
const str = { type: 'string' };

export function sheetView() {
  const info = productInfo() || {};
  return {
    name: info.name || 'Product',
    standard: standardShots().map(s => ({ file: s.file, kind: s.kind || 'other', label: s.label, source: s.source || '', url: url(s.path) })),
    catalog: catalogShots().map(s => ({ file: s.file, label: s.label, url: url(s.path) })),
    look: info.look || null, lookReadAt: info.lookReadAt || null,
    sheetUrl: url(SHEET), updatedAt: info.updatedAt || null, kinds: KINDS,
  };
}

export async function buildSheetImage() {
  const files = standardShots().map(s => s.path);
  if (!files.length) { if (fs.existsSync(SHEET)) fs.unlinkSync(SHEET); return null; }
  // Pillow builds the composite; without it the checks simply use the single shots (never a hard error)
  const py = process.platform === 'win32' ? 'python' : 'python3';
  const ok = await new Promise((res) => execFile(py, [PY, SHEET, ...files], (e) => res(!e)));
  return ok ? SHEET : null;
}

const LOOK = { type: 'object', additionalProperties: false, required: ['pouch', 'softgels', 'in_use', 'never'], properties: {
  pouch: { ...str, description: 'the pouch exactly as shown: size against a hand, foil colour and finish, background pattern, logo and wordmark, the big product name, banner, benefit lines, illustration, bottom info row, zip and tear notches, the back panel' },
  softgels: { ...str, description: 'the softgels exactly as shown: size against a fingertip, shape, colour, translucency, what is visible inside' },
  in_use: { ...str, description: 'how the pouch is held and how softgels are tipped into a palm or pinched in the shots' },
  never: { ...str, description: 'the mistakes an AI image or video model must avoid for this product, in one sentence' },
} };

/** Claude reads the standard shots and writes the exact product look used by every prompt and check. */
export async function readSheet(settings) {
  const shots = standardShots(); if (!shots.length) throw new Error('The product sheet has no shots yet.');
  const content = [text('These are the brand-standard product shots for Aurivita Cayenne Pepper (a red stand-up pouch of ruby-red softgels). Every AI-generated ad must show the product exactly like this. Describe precisely what you see, so an image/video model reproduces it and a checker can spot a wrong product. Concrete colours, proportions, positions and the exact words visible. Ignore the people and rooms.')];
  for (const s of shots) { content.push(text(`Shot "${s.label}":`)); content.push(await imageBlock(s.path, 900)); }
  const look = await claude(settings, { system: 'You describe consumer products with the precision of a props master.', content, schema: LOOK, maxTokens: 3000 });
  const info = productInfo() || {}; saveProductInfo({ ...info, look, lookReadAt: Date.now() });
  return look;
}

const BOX = { type: 'object', additionalProperties: false, required: ['x', 'y', 'w', 'h'], properties: { x: { type: 'number' }, y: { type: 'number' }, w: { type: 'number' }, h: { type: 'number' } } };
const SHOT = { type: 'object', additionalProperties: false, required: ['has_product', 'kind', 'label', 'product', 'captions'], properties: {
  has_product: { type: 'boolean' }, kind: { type: 'string', enum: KINDS },
  label: { ...str, description: 'what the shot shows, e.g. "a hand holding the Aurivita pouch toward the camera, label facing"' },
  product: { ...BOX, description: 'tight box around all visible product (bottle and/or pack), 0-1 fractions, x,y = top-left' },
  captions: { type: 'array', items: BOX, description: 'every burned-in caption, subtitle or text overlay added in editing (not the product label), tight boxes; empty if none' },
} };

/** Keep a vertical band free of captions; a caption over the product is cropped above/below it when most of
 *  the product is on one side, else blurred. Returns { top, bottom, blur: [boxes in band coordinates] }. */
export function captionPlan(product, captions) {
  let top = 0, bottom = 1; const blur = [];
  const py0 = product.y, py1 = product.y + product.h, ph = Math.max(0.01, product.h);
  for (const c of [...captions].sort((a, b) => a.y - b.y)) {
    const cy0 = c.y, cy1 = c.y + c.h;
    if (cy1 <= py0) top = Math.max(top, cy1 + 0.01);
    else if (cy0 >= py1) bottom = Math.min(bottom, cy0 - 0.01);
    else if ((cy0 - py0) / ph >= 0.55) bottom = Math.min(bottom, cy0 - 0.01);
    else if ((py1 - cy1) / ph >= 0.55) top = Math.max(top, cy1 + 0.01);
    else blur.push(c);
  }
  if (bottom - top < 0.3) return { top: 0, bottom: 1, blur: captions };
  return { top, bottom, blur: blur.filter(c => c.y + c.h > top && c.y < bottom) };
}

/** Add one picture to the standard: Claude names it, finds the product and any burned-in captions; the
 *  captions are cropped away (or blurred when they sit in the middle of the product). */
async function addShot(settings, src, source) {
  fs.mkdirSync(STD, { recursive: true });
  const r = await claude(settings, { system: 'You prepare product reference photos.', schema: SHOT, maxTokens: 1200, content: [
    await imageBlock(src, 1000),
    text('Is the Aurivita product (the red Cayenne Pepper pouch and/or its ruby-red softgels) clearly visible? Classify the shot, name it, box the product, and box every burned-in caption/subtitle/text overlay (white or boxed words added in editing). The words printed on the product label are NOT captions.'),
  ] });
  if (!r.has_product) return { skipped: true, reason: 'no product in this picture' };
  const info = await probe(src); const W = info.width, H = info.height;
  const plan = captionPlan(r.product, r.captions || []);
  const y0 = Math.round(plan.top * H / 2) * 2, bh = Math.round((plan.bottom - plan.top) * H / 2) * 2;
  const blurs = plan.blur.map(c => { const x = Math.max(0, Math.round((c.x - 0.01) * W)), y = Math.max(0, Math.round((c.y - 0.01) * H)); return { x, y, w: Math.min(W - x, Math.round((c.w + 0.02) * W)), h: Math.min(H - y, Math.round((c.h + 0.02) * H)) }; }).filter(b => b.w > 4 && b.h > 4);
  let graph = '[0:v]null[v0]';
  blurs.forEach((b, i) => { graph += `;[v${i}]split[m${i}][s${i}];[s${i}]crop=${b.w}:${b.h}:${b.x}:${b.y},boxblur=24:3[b${i}];[m${i}][b${i}]overlay=${b.x}:${b.y}[v${i + 1}]`; });
  graph += `;[v${blurs.length}]crop=${W}:${bh}:0:${y0}[out]`;
  const n = String((productInfo()?.standard || []).length + 1).padStart(2, '0');
  const name = `${n}-${r.kind.replace(/_/g, '-')}-${Date.now().toString(36)}.jpg`;
  const out = path.join(STD, name);
  await ffmpeg(['-i', src, '-filter_complex', graph, '-map', '[out]', '-frames:v', '1', '-q:v', '2', out]);
  const info2 = productInfo() || {};
  saveProductInfo({ ...info2, standard: [...(info2.standard || []), { file: `standard/${name}`, kind: r.kind, label: r.label, source }] });
  return { file: `standard/${name}`, kind: r.kind, label: r.label, captions: (r.captions || []).length, cropped: plan.top > 0 || plan.bottom < 1, blurred: blurs.length };
}

export async function addImages(settings, files) {
  const out = [];
  for (const f of files) { out.push(await addShot(settings, f.path, `uploaded ${f.originalname}`).catch(e => ({ skipped: true, reason: e.message }))); fs.rmSync(f.path, { force: true }); }
  return out;
}

const hms = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
export const parseTimes = (s) => String(s || '').split(/[,\s]+/).filter(Boolean).map(x => (x.includes(':') ? x.split(':').reduce((a, v) => a * 60 + Number(v), 0) : Number(x))).filter(t => Number.isFinite(t) && t >= 0);

/** Pull frames from a B-roll video at the given times and add each to the standard. */
export async function addFromVideo(settings, video, times, name) {
  const out = []; const tmp = path.join(STD, '.tmp'); fs.mkdirSync(tmp, { recursive: true });
  for (const t of times) {
    const f = path.join(tmp, `f-${t}.jpg`);
    try { await ffmpeg(['-ss', String(t), '-i', video, '-frames:v', '1', '-q:v', '2', f]); out.push(await addShot(settings, f, `${name} at ${hms(t)}`)); }
    catch (e) { out.push({ skipped: true, reason: `${hms(t)}: ${e.message}` }); }
    fs.rmSync(f, { force: true });
  }
  return out;
}

export function removeShot(file) {
  const info = productInfo() || {};
  const keep = (info.standard || []).filter(s => s.file !== file);
  if (keep.length === (info.standard || []).length) return false;
  const p = path.join(PRODUCT_DIR, file); if (p.startsWith(STD) && fs.existsSync(p)) fs.rmSync(p);
  saveProductInfo({ ...info, standard: keep });
  return true;
}

export function updateShot(file, patch) {
  const info = productInfo() || {};
  const list = (info.standard || []).map(s => (s.file === file ? { ...s, ...(patch.label ? { label: String(patch.label) } : {}), ...(KINDS.includes(patch.kind) ? { kind: patch.kind } : {}) } : s));
  if (patch.first) { const i = list.findIndex(s => s.file === file); if (i > 0) list.unshift(...list.splice(i, 1)); }
  saveProductInfo({ ...info, standard: list });
}

/** After the sheet changes: rebuild the sheet image, re-read the look, and point every plan at the new shots. */
export async function refreshAll(settings, { read = true, isRunning = () => false, refreshPlan } = {}) {
  await buildSheetImage();
  if (read) await readSheet(settings);
  const done = [];
  for (const p of listProjects()) { if (!p.factory || isRunning(p.id)) continue; if (await refreshPlan(p, settings).catch(() => false)) done.push(p.name); }
  return done;
}
