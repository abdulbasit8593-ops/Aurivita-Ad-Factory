// On-screen text (OST): scripts and reference videos often ask for burned-in captions, week markers or
// title cards. The video model must never draw them (it draws its own mistimed, misspelled subtitles), so
// those directions are stripped from everything the planner, the prompt writer and the stills see, and the
// edit draws them instead: dialogue captions come from the captions stage, and any other on-screen text the
// script asks for (e.g. "WEEK 6") becomes a text card at the top of the frame.
import crypto from 'crypto';
import path from 'path';
import { fdir, claude, text, readJSON, writeJSON } from './util.js';

// directions about text drawn over the picture (case-insensitive)
const TEXT_RE = /\b(captions?|captioned|captioning|subtitles?|subtitled|on[- ]?screen[- ]text|text[- ]on[- ]screen|title[- ]cards?|text[- ]cards?|text[- ]overlays?|overlaid text|lower[- ]thirds?|chyrons?|typewriter|kinetic (?:type|text|typography)|burn(?:ed|t)[- ]in|week[- ]markers?|countdown markers?|date stamps?|time stamps?|text (?:appears|reads|slams|pops|fades|types)|words? (?:appear|pop|slam)s? on screen)\b/i;
// script shorthand (case-sensitive so "most"/"super close-up" are not hit)
const TAG_RE = /\b(OST|SUPER|SUPERS|CHYRON|TEXT|CARD)\s*:/;
export const isTextDirection = (s) => TEXT_RE.test(String(s || '')) || TAG_RE.test(String(s || '')) || /\bOST\b/.test(String(s || ''));

/** Drop every sentence (or clause list item) that asks for text on screen. */
export function scrubText(s) {
  if (typeof s !== 'string' || !s) return s;
  if (!isTextDirection(s)) return s;
  const parts = s.split(/(?<=[.!?;])\s+|\n+/);
  const wc = (x) => x.split(/\s+/).filter(Boolean).length;
  return parts.map(p => {
    if (!isTextDirection(p)) return p;
    // a sentence that FORBIDS text ("No captions, logos or readable text anywhere") stays whole: cutting its first
    // clause left "logos, watermarks or any readable text anywhere ..." in Tavio prompts, which asks for the opposite
    if (/^\s*(no|never|without|nothing|zero)\b/i.test(p) || /\b(no|never|without)\s+(on[- ]?screen[- ]text|captions?|subtitles?|text|title cards?|overlays?)\b/i.test(p)) return p;
    // a long sentence that only mentions text in one clause (camera, pacing): keep the other clauses
    const clauses = p.split(/,\s+|:\s+/); const kept = clauses.filter(c => !isTextDirection(c));
    const keptText = kept.join(', ');
    if (wc(p) >= 15 && wc(keptText) >= wc(p) * 0.5 && !/["“”']\s*[A-Z0-9]{2,}/.test(keptText)) return keptText.replace(/[,;:]?\s*$/, '') + '.';
    return '';
  }).filter(Boolean).join(' ').replace(/\s{2,}/g, ' ').trim();
}
const scrubArr = (a) => (Array.isArray(a) ? a.map(scrubText).filter(x => x && String(x).trim()) : a);

/** A copy of the script with on-screen-text directions removed (dialogue is never touched). */
export function scrubScript(script) {
  if (!script) return script;
  return {
    ...script,
    production_notes: scrubArr(script.production_notes || []),
    beats: (script.beats || []).map(b => ({ ...b, visual: scrubText(b.visual), audio_notes: scrubText(b.audio_notes), guidelines: scrubArr(b.guidelines || []), wardrobe_note: scrubText(b.wardrobe_note) })),
  };
}

/** A copy of the reference style with caption/text descriptions removed. */
export function scrubStyle(style) {
  if (!style) return style;
  const out = {};
  for (const [k, v] of Object.entries(style)) out[k] = typeof v === 'string' ? scrubText(v) : v;
  return out;
}

const ITEM = { type: 'object', additionalProperties: false, required: ['beat_id', 'text', 'style', 'seconds'], properties: {
  beat_id: { type: 'string', description: 'the beat whose start the text appears at' },
  text: { type: 'string', description: 'the exact words to show, as the script writes them' },
  style: { type: 'string', enum: ['typewriter', 'plain'] },
  seconds: { type: 'number', description: 'how long it stays up; 2.5 unless the script says' },
} };
const OST_SCHEMA = { type: 'object', additionalProperties: false, required: ['items'], properties: { items: { type: 'array', items: ITEM } } };

/** The script's own on-screen text cards (not dialogue captions), extracted once and cached. */
export async function onScreenText(project, settings, script) {
  if (!script) return [];
  const raw = { notes: script.production_notes || [], beats: (script.beats || []).map(b => ({ id: b.id, visual: b.visual, audio: b.audio_notes, guidelines: b.guidelines })) };
  const blob = JSON.stringify(raw);
  if (!isTextDirection(blob)) return [];
  const sig = crypto.createHash('sha1').update(blob).digest('hex').slice(0, 16);
  const file = path.join(fdir(project, 'script'), 'ost.json');
  const cached = readJSON(file);
  if (cached?.sig === sig) return cached.items;
  const r = await claude(settings, {
    system: 'You read a drama ad script and list the on-screen text cards it asks the editor to show (for example week markers, dates, place names, "ONE YEAR AGO"). Dialogue captions/subtitles are NOT cards: the edit captions every spoken line on its own, so never list them. Product label text, prices, signs or screens inside the scene are not cards either. Only list text the script explicitly asks to show, with its exact words. Return an empty list if there is none.',
    content: [text(`SCRIPT NOTES AND BEATS:\n${blob.slice(0, 80000)}`)], schema: OST_SCHEMA, maxTokens: 4000,
  }).catch(() => ({ items: [] }));
  const ids = new Set((script.beats || []).map(b => b.id));
  const items = (r.items || []).filter(i => ids.has(i.beat_id) && String(i.text || '').trim()).map(i => ({ ...i, text: String(i.text).trim(), seconds: Math.min(6, Math.max(1, Number(i.seconds) || 2.5)) }));
  writeJSON(file, { sig, items });
  return items;
}

/**
 * Place the cards in a cut: each at the start of its beat inside the first clip that carries it.
 * segments: [{ id, offset, duration }], clipsById: plan clips (with .beats in order).
 */
export function placeCards(items, segments, clipsById) {
  const out = [];
  for (const it of items) {
    const seg = segments.find(s => (clipsById[s.id]?.beats || []).includes(it.beat_id)); if (!seg) continue;
    const beats = clipsById[seg.id].beats; const i = beats.indexOf(it.beat_id);
    const start = seg.offset + seg.duration * (i / beats.length) + 0.2;
    const end = Math.min(start + it.seconds, seg.offset + seg.duration - 0.1);
    if (end - start >= 0.6) out.push({ text: it.text, style: it.style, start: Math.round(start * 100) / 100, end: Math.round(end * 100) / 100 });
  }
  return out;
}
