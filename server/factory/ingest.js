// Stage 1 (section 4): script document -> structured script.json. Also pulls every picture out of a .docx
// brief (with the text right before it) so product photos and framing references are not lost.
import fs from 'fs';
import path from 'path';
import AdmZip from 'adm-zip';
import { fdir, claude, imageBlock, text, writeJSON, log, pdfExtract, ffmpeg, probe } from './util.js';

const str = { type: 'string' };
const strArr = { type: 'array', items: str };
const obj = (properties) => ({ type: 'object', additionalProperties: false, required: Object.keys(properties), properties });

export const SCRIPT_SCHEMA = obj({
  title: str,
  runtime_target_s: { type: 'number' },
  dialect: { ...str, description: 'How everyone talks, e.g. "natural colloquial African American Vernacular English", "upper-class East Coast English"' },
  production_notes: strArr,
  cast: { type: 'array', items: obj({
    id: { ...str, description: 'short lowercase id, e.g. "denise"' }, name: str, age: { type: 'number' }, role: str,
    look: { ...str, description: 'concrete physical description: ethnicity, build in concrete terms, skin, hair, jewelry' },
    wardrobe: str, performance: str,
    voice: { ...str, description: 'voice in words, e.g. "low, raspy, warm, Southern"' },
    is_lead: { type: 'boolean' },
    looks: { type: 'array', description: 'Body stages for a transformation, in order (look1 = heaviest). Empty if the body never changes.', items: obj({ id: str, description: str }) },
    wardrobes: { type: 'array', description: 'Special outfits that must stay locked (event, reveal). Empty if none.', items: obj({ id: str, description: str }) },
  }) },
  locations: { type: 'array', items: obj({ id: str, description: { ...str, description: 'the place, its light source and time of day' } }) },
  beats: { type: 'array', items: obj({
    id: { ...str, description: 'B01, B02...' }, act: { type: 'number' }, time: { ...str, description: 'script timing, e.g. "1:50-2:05", or ""' },
    kind: { type: 'string', enum: ['drama', 'hook', 'mechanism_problem', 'mechanism_fix', 'offer', 'montage', 'product', 'other'] },
    hook_id: { ...str, description: 'H1, H2... when this beat belongs to a hook opening, else ""' },
    location: { ...str, description: 'location id' },
    visual: { ...str, description: 'the visual paragraph(s), complete, in order' },
    audio_notes: str,
    lead_look: { ...str, description: 'which body look the lead has here (look id) or ""' },
    wardrobe_note: str,
    lines: { type: 'array', items: obj({ speaker: { ...str, description: 'cast id' }, text: { ...str, description: 'the dialogue WORD FOR WORD, dialect spellings kept, parentheticals removed' }, delivery: { ...str, description: 'parenthetical / performance note, never spoken' }, voiceover: { type: 'boolean' } }) },
    guidelines: strArr,
    product_on_screen: { type: 'boolean' },
  }) },
  hooks: { type: 'array', items: obj({ id: str, beats: strArr }) },
  product: obj({ name: str, physical: str, usage: str, price_line: str }),
  brief_images: { type: 'array', description: 'One entry per picture found in the brief, in order', items: obj({
    file: str, kind: { type: 'string', enum: ['product_photo', 'reference_frame', 'avatar', 'style', 'other'] }, beat_ids: strArr, note: str,
  }) },
});

/** Extract images from a .docx with the text that precedes each one (pure JS: works on Windows too). */
export function docxImages(docxPath, outDir) {
  if (!docxPath || !/\.docx$/i.test(docxPath) || !fs.existsSync(docxPath)) return [];
  fs.mkdirSync(outDir, { recursive: true });
  let zip; try { zip = new AdmZip(docxPath); } catch { return []; }
  const read = (n) => { const e = zip.getEntry(n); return e ? zip.readAsText(e) : ''; };
  const xml = read('word/document.xml'); const rels = read('word/_rels/document.xml.rels');
  if (!xml) return [];
  const target = {}; for (const m of rels.matchAll(/Id="(rId\d+)"[^>]*?Target="(media\/[^"]+)"/g)) target[m[1]] = m[2];
  for (const m of rels.matchAll(/Target="(media\/[^"]+)"[^>]*?Id="(rId\d+)"/g)) target[m[2]] = m[1];
  const out = []; const seen = new Set();
  for (const m of xml.matchAll(/r:embed="(rId\d+)"/g)) {
    const media = target[m[1]]; if (!media || seen.has(media)) continue; seen.add(media);
    const before = xml.slice(Math.max(0, m.index - 6000), m.index).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(-400);
    const entry = zip.getEntry(`word/${media}`); if (!entry) continue;
    const dest = path.join(outDir, path.basename(media));
    try { fs.writeFileSync(dest, entry.getData()); } catch { continue; }
    out.push({ file: path.basename(media), path: dest, context: before });
  }
  return out;
}

export async function ingest(project, settings) {
  const brief = project.brief;
  let imgs = docxImages(brief?.path, fdir(project, 'brief-media'));
  if (brief?.path && /\.pdf$/i.test(brief.path)) {
    const r = await pdfExtract(brief.path, fdir(project, 'brief-media'));
    if (!brief.text && r.text) brief.text = r.text;
    imgs = r.images;
  }
  if (!brief?.text?.trim()) throw new Error(brief?.path ? `Couldn't find any text in "${brief.filename}". If it's a scanned PDF, export it as .docx or paste the script.` : 'This project has no script yet. Add one with "Replace script".');
  log(project, `Stage 1: reading the script (${brief.text.length.toLocaleString()} characters${imgs.length ? `, ${imgs.length} picture(s) in the brief` : ''}).`);
  const content = [text(`SCRIPT DOCUMENT "${brief.filename || project.name}":\n\n${brief.text}`)];
  for (const im of imgs.slice(0, 16)) { content.push(text(`Picture in the brief: file "${im.file}". Text just before it: "${im.context}"`)); content.push(await imageBlock(im.path, 800)); }
  content.push(text('Extract the script into the JSON structure. Rules: dialogue is copied word for word with dialect spellings ("gon\'", "ain\'t"); parentheticals become delivery notes and are never part of the text; visual guidelines and production notes apply to every clip unless the script limits them; record every point where the lead\'s body look or wardrobe changes (lead_look on each beat). Keep every beat and every line; do not summarize or merge lines. If the script has several hook openings, list them in hooks (H1 is the main one) and tag their beats with hook_id. Classify each brief picture: a real photo of the product = product_photo; a still from a reference video showing framing to match = reference_frame; a picture of a character/actor = avatar.'));
  const system = 'You are a script supervisor preparing an AI-produced drama video ad. You turn the script into exact structured data. You never invent dialogue, never paraphrase, never drop lines, and never add story that is not in the script. Product facts come only from the script/product brief.';
  const script = await claude(settings, { system, content, schema: SCRIPT_SCHEMA, maxTokens: 64000 });
  // keep a path for each brief picture
  script.brief_images = (script.brief_images || []).map(b => ({ ...b, path: imgs.find(i => i.file === b.file)?.path || null })).filter(b => b.path);
  for (const im of imgs) if (!script.brief_images.some(b => b.file === im.file)) script.brief_images.push({ file: im.file, kind: 'other', beat_ids: [], note: im.context.slice(-120), path: im.path });
  // the real product as it appears in the script's own pictures: find it (one small vision call), crop each box
  const BOX = { type: 'object', additionalProperties: false, required: ['found'], properties: { found: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['file', 'what', 'x', 'y', 'w', 'h'], properties: { file: str, what: str, x: { type: 'number' }, y: { type: 'number' }, w: { type: 'number' }, h: { type: 'number' } } } } } };
  if (script.brief_images.length) {
    try {
      const bc = [text(`Product: ${script.product?.name || ''} – ${script.product?.physical || ''}. For each picture below, give a tight box around every place the real product (bottle, pack/wrap, box) is clearly visible and large enough to use as a reference photo. Coordinates are 0-1 fractions of that picture (x,y = top-left corner). Skip it when it is tiny, blurred, cut off or covered by caption text. Return nothing for pictures without the product.`)];
      for (const b of script.brief_images.slice(0, 16)) { bc.push(text(`Picture "${b.file}":`)); bc.push(await imageBlock(b.path, 900)); }
      const r = await claude(settings, { system: 'You locate products in pictures precisely.', content: bc, schema: BOX, maxTokens: 4000 });
      for (const f of r.found) { const b = script.brief_images.find(x => x.file === f.file); if (b) (b.product_boxes = b.product_boxes || []).push(f); }
    } catch (e) { log(project, `Stage 1: couldn't look for the product in the script's pictures (${e.message}).`, 'warn'); }
  }
  const pdir = fdir(project, 'product-from-script');
  for (const f of fs.readdirSync(pdir)) fs.unlinkSync(path.join(pdir, f));
  let crops = 0;
  for (const b of script.brief_images) for (const [k, bx] of (b.product_boxes || []).entries()) {
    try {
      const info = await probe(b.path); const W = info.width, H = info.height; if (!W || !H) continue;
      const pad = 0.06; const x = Math.max(0, bx.x - pad), y = Math.max(0, bx.y - pad), w = Math.min(1 - x, bx.w + 2 * pad), h = Math.min(1 - y, bx.h + 2 * pad);
      const cw = Math.round(w * W), ch = Math.round(h * H); if (cw < 120 || ch < 120) continue;
      const out = path.join(pdir, `${b.file.replace(/\.[^.]+$/, '')}-${k + 1}.jpg`);
      await ffmpeg(['-i', b.path, '-vf', `crop=${cw}:${ch}:${Math.round(x * W)}:${Math.round(y * H)}`, '-q:v', '2', out]);
      b.product_crops = [...(b.product_crops || []), { path: out, what: bx.what }]; crops++;
    } catch { /* skip a bad box */ }
  }
  if (crops) log(project, `Stage 1: cut ${crops} product photo(s) out of the script's own pictures.`);
  writeJSON(path.join(fdir(project, 'script'), 'script.json'), script);
  const lines = script.beats.reduce((a, b) => a + b.lines.length, 0);
  log(project, `Stage 1 done: ${script.beats.length} beats, ${lines} lines, ${script.cast.length} characters, ${script.locations.length} locations, ${script.hooks.length} hook(s).`);
  return script;
}
