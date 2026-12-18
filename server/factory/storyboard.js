// The Storyboard: the whole plan of an ad in one view, the way the Tavio Ad Factory plans it (stages 1-3 + 6):
// the script read, the look, every clip with its timed shots, the reference stills each clip uses, the voices and where
// each one is first made, the fixed positions per place, the product block, the cards the editor adds, how the hooks
// make separate ads, the price, and the exact prompt every clip will send to HappyWan.
import fs from 'fs';
import path from 'path';
import { fdir, readJSON } from './util.js';
import { lineIndex } from './planner.js';
import { scrubScript, scrubStyle } from './ost.js';
import { whoIsWho, voiceLinesFor, assemblePrompt, storyboardShots, cleanShots, productBlock, layoutParts, layoutLines } from './compiler.js';
import { stagingFor } from './blocking.js';
import { isAnimated } from './sound.js';
import { fileUrl } from '../lib/store.js';
import { MODELS } from '../brand.js';
import { clipRefs, refPieces, refSkipReason, videoLines as refVideoLines } from './refvideo.js';
import { clipTakes, clipFileIds } from './takes.js';

const url = (p) => (p && fs.existsSync(p) ? `${fileUrl(p)}?v=${Math.round(fs.statSync(p).mtimeMs)}` : null);
const words = (s) => String(s || '').split(/\s+/).filter(Boolean).length;

/** Wave of every clip: clips that make voices go first; a clip waits for the clips its voice samples come from. */
export function waves(plan, made = {}) {
  const byId = Object.fromEntries(plan.clips.map(c => [c.id, c]));
  const memo = {};
  const wave = (id, seen = new Set()) => {
    if (memo[id]) return memo[id]; if (seen.has(id)) return 1; seen.add(id);
    // a voice sample that already exists (e.g. kept from the ad's first version) makes no clip wait for it
    const deps = (byId[id]?.voice_from || []).filter(v => !made[v.speaker]?.path).map(v => v.clip).filter(x => byId[x] && x !== id);
    return (memo[id] = deps.length ? 1 + Math.max(...deps.map(d => wave(d, seen))) : 1);
  };
  return Object.fromEntries(plan.clips.map(c => [c.id, wave(c.id)]));
}

export async function storyboard(project, settings) {
  const raw = readJSON(path.join(fdir(project, 'script'), 'script.json'));
  const style0 = readJSON(path.join(fdir(project, 'reference'), 'style.json'));
  const plan = readJSON(path.join(fdir(project, 'plan'), 'clips.json'));
  if (!raw || !plan) return null;
  const staging = readJSON(path.join(fdir(project, 'plan'), 'staging.json'));
  const stills = readJSON(path.join(fdir(project, 'stills'), 'stills.json'), {});
  const voicesMade = readJSON(path.join(fdir(project, 'voices'), 'voices.json'), {});
  const quote = readJSON(path.join(fdir(project, 'plan'), 'quote.json'));
  const script = scrubScript(raw); const style = scrubStyle(style0 || {});
  const linesAll = lineIndex(script);
  const cast = Object.fromEntries(script.cast.map(c => [c.id, c]));
  const nameOf = (id) => cast[id]?.name || id;
  const stillById = Object.fromEntries(plan.stills.map(s => [s.id, s]));
  const photoById = Object.fromEntries((plan.photos || []).map(p => [p.id, p]));
  const product = await productBlock(project, settings, script, plan, { offline: true });
  const wv = waves(plan, voicesMade);
  const sources = Object.fromEntries((plan.voice_sources || []).map(v => [v.speaker, v]));
  const refMap = clipRefs(project);

  // videos of clips that are no longer in the plan (replaced in a revision, split in two) go with the clip that took
  // their place, so nothing that was made disappears from the board (2026-12-15, the user: "show all the videos that
  // got created even the one that was rejected or revised ... for a particular scene")
  const planIds = plan.clips.map(c => c.id);
  const fcs = project.factory?.clips || {};
  const earlierBy = {}; const unplaced = [];
  for (const oid of new Set([...Object.keys(fcs), ...clipFileIds(project)])) {
    if (planIds.includes(oid)) continue;
    const takes = clipTakes(project, oid).map(t => (t.used ? { ...t, used: false, label: 'As it was made' } : t));
    if (!takes.length) continue;
    const note = String(fcs[oid]?.note || '');
    const named = (note.match(/\b[a-z]?\d+[a-z0-9]*\b/gi) || []).filter(x => planIds.includes(x));
    const base = oid.replace(/[a-z]+\d*$/i, '');
    const target = named[0] || planIds.find(x => x.startsWith(oid)) || planIds.find(x => base && x !== oid && x.startsWith(base) && /^[a-z]/i.test(x.slice(base.length)));
    const item = { id: oid, note: note.replace(/^rev(\d+):\s*/i, 'Revision $1: ').replace(/;\s*its files are kept\.?$/i, ''), takes };
    if (target) (earlierBy[target] = earlierBy[target] || []).push(item); else unplaced.push(item);
  }

  const clips = plan.clips.map(c => {
    const lines = c.line_text ? lineIndex(script, c) : linesAll; // a clip that says only part of a line shows that part
    const { refs, whoLines } = whoIsWho({ script, plan, stills }, c, { allowMissing: true });
    const { voiceLines, audioIds } = voiceLinesFor({ script, voices: voicesMade }, c, { planned: true });
    const parts = layoutParts(project, c);
    // a Blender layout is the clip's staging: the written positions are left out, exactly as compileClip does
    const st = (isAnimated(c) || parts.length) ? '' : stagingFor(staging, script, c);
    const r0 = storyboardShots(c);
    const r = r0 ? cleanShots(r0, c) : null;
    const pieces = refPieces(refMap, c.id);
    const assembled = r ? assemblePrompt({ script, style, plan, clip: c, whoLines, voiceLines, videoLines: parts.length ? layoutLines(c, nameOf, parts) : refVideoLines(pieces.length), product: c.product ? product : '', staging: st, must: '', r }) : null;
    const layoutSec = parts.reduce((a, pt) => a + (pt.end - pt.start), 0);
    const labeled = path.join(fdir(project, 'layout'), `${c.id}_layout_labeled.mp4`);
    return {
      id: c.id, kind: c.kind, hook: c.hook_id || '', beats: c.beats, location: c.location, duration: c.duration, words: c.words ?? c.line_ids.reduce((a, id) => a + words(lines[id]?.text), 0),
      summary: c.summary, planSummary: c.plan_summary || '', product: !!c.product, wave: wv[c.id], scene: c.scene || '',
      // the Blender layout sent with this clip (2026-12-12, the user: "add these reference clips right there on the
      // storyboard"): the labeled copy to watch, the clean part(s) HappyWan gets; its seconds are billed too
      layout: parts.length ? { url: url(labeled) || url(parts[0].file), seconds: Math.round(layoutSec * 10) / 10, parts: parts.map((pt, i) => ({ n: i + 1, url: url(pt.file), start: pt.start, end: pt.end })), people: Array.isArray(c.layout_people) ? c.layout_people : [] } : null,
      billedSeconds: c.duration + (parts.length ? layoutSec : 0),
      lines: c.line_ids.map(id => ({ id, speaker: nameOf(lines[id]?.speaker), speakerId: lines[id]?.speaker, text: lines[id]?.text, delivery: lines[id]?.delivery || '', vo: !!lines[id]?.voiceover })),
      shots: (r?.shots || []).map(s => ({ start: s.start, end: s.end, action: s.action, line: s.line_id ? { id: s.line_id, speaker: nameOf(lines[s.line_id]?.speaker), text: lines[s.line_id]?.text } : null, delivery: s.delivery, exact: s.exact })),
      images: refs.map((id, i) => ({ n: i + 1, id, kind: stillById[id]?.kind || photoById[id]?.kind || 'photo', label: stillById[id]?.label || photoById[id]?.label || id, url: url(stills[id]?.path) || url(photoById[id]?.path), planned: !stills[id]?.path && !photoById[id] })),
      voices: (c.voices || []).map(sp => ({ id: sp, name: nameOf(sp), audio: audioIds.includes(sp) ? audioIds.indexOf(sp) + 1 : null, from: (c.voice_from || []).find(v => v.speaker === sp)?.clip || (sources[sp]?.clip === c.id ? 'made here' : '') })),
      cards: (plan.cards || []).filter(k => k.clip === c.id),
      // the matching scene(s) of the reference ad sent with this clip (silent, text wiped), or why there is none
      refVideo: { pieces: pieces.map((p, i) => ({ n: i + 1, src: p.src || refMap?.default, start: p.start, end: p.end, seconds: Math.round((p.end - p.start) * 10) / 10, note: p.note || '', url: url(path.join(fdir(project, 'reference'), 'clips', `${c.id}-${i + 1}.mp4`)) })), skip: refSkipReason(refMap, c.id), why: refMap?.clips?.[c.id]?.why || '' },
      // what was made from this board, next to it for comparison (2026-12-11, the user)
      made: { status: project.factory?.clips?.[c.id]?.status || null, qc: project.factory?.clips?.[c.id]?.qc ? { score: project.factory.clips[c.id].qc.score, summary: project.factory.clips[c.id].qc.summary } : null, takes: clipTakes(project, c.id), earlier: earlierBy[c.id] || [] },
      prompt: assembled?.prompt || null, promptParts: assembled?.parts || [], promptChars: assembled?.prompt?.length || 0,
    };
  });

  const ads = (plan.ads || []).map(a => {
    const ids = a.clips; const secs = ids.reduce((s, id) => s + (plan.clips.find(c => c.id === id)?.duration || 0), 0);
    return { ...a, seconds: secs };
  });
  const groups = ['cast', 'wardrobe', 'look', 'final_hero', 'set', 'product_scene', 'offer', 'special_format', 'mechanism_live', 'mechanism_xray', 'mechanism_keyframe'];
  const usedBy = {}; for (const c of plan.clips) for (const id of c.images) (usedBy[id] = usedBy[id] || []).push(c.id);
  return {
    title: script.title, dialect: script.dialect, runtime: script.runtime_target_s,
    productionNotes: script.production_notes, logline: plan.logline || '', slots: plan.slots || null,
    cast: script.cast.map(c => ({ ...c, stills: plan.stills.filter(s => s.cast_id === c.id).map(s => s.id), voiceSource: sources[c.id] || null })),
    locations: script.locations.map(l => ({ ...l, staging: staging?.locations?.find(x => x.location === l.id) || null })),
    beats: script.beats.map(b => ({ id: b.id, kind: b.kind, act: b.act, hook: b.hook_id || '', hook_id: b.hook_id || '', location: b.location, visual: b.visual, audio_notes: b.audio_notes || '', product_on_screen: !!b.product_on_screen, lead_look: b.lead_look || '', lines: b.lines.map((l, i) => ({ id: l.id || `${b.id}.${i + 1}`, speakerId: l.speaker, speakerName: nameOf(l.speaker), speaker: l.speaker, text: l.text, delivery: l.delivery, vo: !!l.voiceover, voiceover: !!l.voiceover })) })),
    hooks: script.hooks, product: script.product, productBlock: product,
    style: style0, clips, ads, removedVideos: unplaced,
    stills: plan.stills.map(s => ({ id: s.id, kind: s.kind, cast: s.cast_id, label: s.label, prompt: s.prompt, refs: s.refs, check: s.check, url: url(stills[s.id]?.path), usedBy: usedBy[s.id] || [] })).sort((a, b) => groups.indexOf(a.kind) - groups.indexOf(b.kind)),
    photos: (plan.photos || []).map(p => ({ id: p.id, kind: p.kind, label: p.label, url: url(p.path), usedBy: usedBy[p.id] || [] })),
    voiceSources: (plan.voice_sources || []).map(v => ({ ...v, made: !!(voicesMade[v.speaker]?.path && fs.existsSync(voicesMade[v.speaker].path)) })),
    cards: plan.cards || [], notes: plan.notes || [], decisions: plan.decisions || [], scenes: plan.scenes || [],
    quote, model: { id: MODELS.video, label: MODELS.videoLabel, maxClip: MODELS.maxClip },
    totals: { clips: plan.clips.length, stills: plan.stills.length, seconds: plan.clips.reduce((a, c) => a + c.duration, 0), voices: (plan.voice_sources || []).length, waves: Math.max(1, ...Object.values(wv)) },
  };
}
