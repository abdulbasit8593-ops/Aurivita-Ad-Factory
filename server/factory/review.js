// Review: every finished cut is a numbered version; timestamped notes sit on a version; "Fix changes"
// triages the open notes (free edit / regenerate a clip / new character still), shows the cost, then
// makes only those changes and re-assembles a new version.
import fs from 'fs';
import path from 'path';
import { nanoid } from 'nanoid';
import { DATA, fileUrl } from '../lib/store.js';
import { fdir, claude, imageBlock, text, readJSON, writeJSON, log, publish, frameAt, spendLogOf, pool, transcribe, probe, needDisk } from './util.js';
import { run, models, readSpend } from './provider.js';
import { compileClip } from './compiler.js';
import { checkClip, fixesFrom } from './qc.js';
import { stillsManifest, trimBars } from './stills.js';
import { voicesManifest, locateLines } from './voices.js';
import { voiceMechanism } from './voiceover.js';
import { loadAll, assembleFull, assembleTest, buildTestClip, claimRun, releaseRun, makeReplacements } from './run.js';
import { lineIndex } from './planner.js';
import { live } from '../lib/pipeline.js';
import { archiveOnFinish } from '../lib/driveArchive.js';
import { MODELS } from '../brand.js';

const url = (p) => (p && fs.existsSync(p) ? `${fileUrl(p)}?v=${Math.round(fs.statSync(p).mtimeMs)}` : null);
const fromUrl = (u) => (u ? path.join(DATA, decodeURIComponent(u.replace(/^\/files\//, '').split('?')[0])) : null);

export function reviews(project) {
  const f = project.factory || (project.factory = {});
  f.reviews = f.reviews || {};
  // older test runs (before versions existed) become version 1 of their own cut
  for (const t of Object.values(f.tests || {})) {
    if (!t?.clip || !t.captioned?.url || f.reviews[t.clip]) continue;
    const p = fromUrl(t.captioned.url); if (!p || !fs.existsSync(p)) continue;
    f.reviews[t.clip] = { label: `Test · first ${t.seconds}s · ${t.resolution}`, kind: 'test', clipIds: [t.clip], resolution: t.resolution, notes: [], titles: {},
      versions: [{ v: 1, path: p, url: url(p), rawPath: fromUrl(t.full?.url), duration: t.full?.duration || 10, timeline: [{ clip: t.clip, start: 0, duration: t.full?.duration || 10 }], resolution: t.resolution, createdAt: t.finishedAt || Date.now(), status: 'review' }] };
  }
  return f.reviews;
}

export const nextVersion = (project, cut) => (reviews(project)[cut]?.versions?.length || 0) + 1;

/** Short story titles for the timeline segments ("Seg 3 · The fence"), written once per plan. */
async function titlesFor(project, settings) {
  const file = path.join(fdir(project, 'plan'), 'titles.json');
  const have = readJSON(file); if (have) return have;
  const { plan } = loadAll(project);
  try {
    const r = await claude(settings, { system: 'You name scenes of a drama ad for an editor\'s timeline.', content: [text(`Give each clip a 2-4 word title (story moment, e.g. "The fence", "Doctor's verdict"). Clips:\n${plan.clips.map(c => `${c.id}: ${c.summary}`).join('\n')}`)], schema: { type: 'object', additionalProperties: false, required: ['titles'], properties: { titles: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['id', 'title'], properties: { id: { type: 'string' }, title: { type: 'string' } } } } } }, maxTokens: 4000 });
    const map = Object.fromEntries(r.titles.map(t => [t.id, t.title])); writeJSON(file, map); return map;
  } catch { return {}; }
}

export async function registerVersion(project, settings, cut, { label, kind, clipIds, path: p, rawPath, duration, timeline, resolution }) {
  const rv = reviews(project);
  const r = rv[cut] = rv[cut] || { label, kind, notes: [], versions: [], titles: {} };
  Object.assign(r, { label, kind, clipIds, resolution });
  r.versions.forEach(v => { if (v.status === 'review') v.status = 'superseded'; });
  const v = r.versions.length + 1;
  const files = Object.fromEntries((clipIds || []).map(id => [id, project.factory.clips?.[id]?.file]).filter(([, x]) => x));
  r.versions.push({ v, path: p, url: url(p), rawPath, rawUrl: url(rawPath), duration, timeline, resolution, files, createdAt: Date.now(), status: 'review' });
  const t = await titlesFor(project, settings);
  const tc = project.factory.testClips || {};
  for (const id of clipIds) r.titles[id] = t[id] || t[tc[id]?.clip?.source] || r.titles[id] || id;
  r.pricePerSecond = await pricePerSecond(settings, resolution || '720p');
  // notes written on clips before the first full cut existed now sit where their clip is in it
  const held = project.factory.pendingClipNotes || [];
  if (kind === 'full' && held.length) {
    const ver = r.versions.at(-1); const keep = [];
    for (const n of held) {
      const seg = ver.timeline?.find(s => s.clip === n.clip);
      if (!seg) { keep.push(n); continue; }
      r.notes.push({ id: n.id, v: ver.v, t: Math.round((seg.start + Math.min(0.5, seg.duration / 2)) * 100) / 100, whole: false, clip: n.clip, ...(n.take ? { take: n.take } : {}), text: n.text, status: n.status || 'open', createdAt: n.createdAt });
    }
    project.factory.pendingClipNotes = keep;
  }
  await versionThumbs(project, cut, r.versions.at(-1)).catch(() => {});
  log(project, `${label} v${v} is ready for review.`);
  publish(project);
  return v;
}

// ---------------------------------------------------------------- notes
const segAt = (version, t) => version.timeline.find(s => t >= s.start - 0.001 && t < s.start + s.duration) || version.timeline[version.timeline.length - 1];
export function addNote(project, { cut, v, t = 0, whole = false, text: body, clip = null, take = null }) {
  // a note on one clip from the Review tab's clip list: pinned where that clip sits in the full cut (so the fix plan
  // treats it like any note there), or held until the first full cut exists
  if (clip && !cut) {
    const rv0 = reviews(project);
    const fullKey = Object.keys(rv0).find(k => rv0[k]?.kind === 'full' && !rv0[k].archived);
    const ver0 = fullKey ? rv0[fullKey].versions.at(-1) : null;
    const seg0 = ver0?.timeline?.find(s => s.clip === clip);
    const txt = String(body || '').trim().slice(0, 2000); if (!txt) throw new Error('Write what should change.');
    if (!seg0) {
      const f = project.factory; f.pendingClipNotes = f.pendingClipNotes || [];
      const note = { id: nanoid(8), clip, take: take || null, text: txt, status: 'open', createdAt: Date.now() };
      f.pendingClipNotes.push(note); publish(project); return note;
    }
    cut = fullKey; v = ver0.v; t = seg0.start + Math.min(0.5, seg0.duration / 2);
  }
  const r = reviews(project)[cut]; if (!r) throw new Error('No such cut');
  const ver = r.versions.find(x => x.v === Number(v)) || r.versions.at(-1);
  const seg = whole ? null : segAt(ver, Number(t) || 0);
  const note = { id: nanoid(8), v: ver.v, t: whole ? null : Math.round((Number(t) || 0) * 100) / 100, whole: !!whole, clip: seg?.clip || null, ...(take ? { take: String(take).slice(0, 80) } : {}), text: String(body || '').trim().slice(0, 2000), status: 'open', createdAt: Date.now() };
  if (!note.text) throw new Error('Write what should change.');
  r.notes.push(note); r.fixPlan = null; publish(project); return note;
}
export function updateNote(project, cut, id, patch) {
  const pending = !cut ? (project.factory?.pendingClipNotes || []).find(x => x.id === id) : null;
  if (pending) { if (typeof patch.text === 'string') pending.text = patch.text.slice(0, 2000); if (['open', 'resolved'].includes(patch.status)) pending.status = patch.status; publish(project); return pending; }
  const r = reviews(project)[cut]; const n = r?.notes.find(x => x.id === id); if (!n) throw new Error('Note not found');
  if (typeof patch.text === 'string') n.text = patch.text.slice(0, 2000);
  if (['open', 'resolved'].includes(patch.status)) n.status = patch.status;
  r.fixPlan = null; publish(project); return n;
}
export function deleteNote(project, cut, id) {
  if (!cut && project.factory?.pendingClipNotes?.some(x => x.id === id)) { project.factory.pendingClipNotes = project.factory.pendingClipNotes.filter(x => x.id !== id); publish(project); return; }
  const r = reviews(project)[cut]; if (!r) return; r.notes = r.notes.filter(x => x.id !== id); r.fixPlan = null; publish(project);
}
export function approveVersion(project, cut, v) {
  const r = reviews(project)[cut]; const ver = r?.versions.find(x => x.v === Number(v)); if (!ver) throw new Error('Version not found');
  ver.status = 'approved'; ver.approvedAt = Date.now();
  if (r.kind === 'full') { project.launchReady = true; }
  log(project, `${r.label} v${ver.v} approved.`); publish(project);
}

/** Approve the whole ad: the latest version of the full cut and every hook variant from the current plan. */
export function approveAd(project) {
  const rs = Object.values(reviews(project)).filter(r => !r.archived && r.kind !== 'test' && r.versions?.length);
  if (!rs.some(r => r.kind === 'full')) throw new Error('There is no full ad to approve yet. Approve the quote and let it finish first.');
  if (rs.some(r => r.fix?.status === 'running')) throw new Error('Changes are still being made. Approve when the new version is ready.');
  for (const r of rs) { const ver = r.versions.at(-1); if (ver.status !== 'approved') { ver.status = 'approved'; ver.approvedAt = Date.now(); } }
  project.launchReady = true; project.approvedAt = Date.now();
  log(project, `Ad approved (${rs.map(r => `${r.label} v${r.versions.at(-1).v}`).join(', ')}).`); publish(project);
  return { ok: true };
}
/** Move an approved ad back to review. */
export function unapproveAd(project) {
  for (const r of Object.values(reviews(project))) { const ver = r.versions?.at(-1); if (ver?.status === 'approved') { ver.status = 'review'; delete ver.approvedAt; } }
  project.launchReady = false; delete project.approvedAt;
  log(project, 'Moved back to review.'); publish(project);
  return { ok: true };
}

// ---------------------------------------------------------------- Fix changes: triage + cost
const str = { type: 'string' };
const RANGE = { type: 'object', additionalProperties: false, required: ['start', 'end'], properties: { start: { type: 'number' }, end: { type: 'number' } } };
const OVERLAY = { type: 'object', additionalProperties: false, required: ['text', 'start', 'end', 'replace'], properties: {
  text: { ...str, description: 'overlay: the text card to show ("" to only remove one)' },
  start: { type: 'number', description: 'overlay: start, seconds in CLIP time' }, end: { type: 'number', description: 'overlay: end, seconds in CLIP time' },
  replace: { ...str, description: 'overlay: text of an existing editor text card in this clip to remove or replace ("" if none)' } } };
const TRIAGE = { type: 'object', additionalProperties: false, required: ['items'], properties: { items: { type: 'array', items: { type: 'object', additionalProperties: false,
  required: ['note_ids', 'action', 'clip_ids', 'instruction', 'cut', 'mute', 'speed', 'overlay', 'restore_version', 'recast_still_id', 'recast_prompt', 'summary'], properties: {
    note_ids: { type: 'array', items: str },
    action: { type: 'string', enum: ['edit', 'remove_clip', 'speed', 'overlay', 'restore_take', 'regenerate', 'recast', 'cannot'], description: 'edit = free trim/mute inside a clip; remove_clip = drop the listed clips from the cut entirely (free); speed = play faster/slower (free; clip_ids [] = the whole ad); overlay = an on-screen text card drawn by the editor: add, change or remove one (free); restore_take = put back the take a clip had in an earlier version (free); regenerate = remake the clip(s) with a prompt fix; recast = new reference still for a character, then remake the clips that show them; cannot = truly impossible in this tool (say why in summary; the note stays open for a person)' },
    clip_ids: { type: 'array', items: str, description: 'clips to change' },
    instruction: { ...str, description: 'for regenerate/recast: the precise change for the video prompt, in the style of a director\'s note ("Kendra never smiles: tight-lipped, anxious, glancing at the house"). It overrides the script wherever they disagree.' },
    cut: { type: 'array', items: RANGE, description: 'edit: seconds to remove, in CLIP time' },
    mute: { type: 'array', items: RANGE, description: 'edit: seconds to mute, in CLIP time' },
    speed: { type: 'number', description: 'speed: playback rate, e.g. 1.15 = 15% faster (0 if not a speed change)' },
    overlay: OVERLAY,
    restore_version: { type: 'number', description: 'restore_take: the cut version whose take of the clip to put back (0 if not used)' },
    recast_still_id: { ...str, description: 'recast: the still id to replace (e.g. cast_calvin)' },
    recast_prompt: { ...str, description: 'recast: the full prompt for the new still (same template: name, age, role, concrete look, wardrobe, setting, framing, STYLE_STILL)' },
    summary: { ...str, description: 'one short line for the editor: what will change' },
  } } } } };

/** Map a time in the normalized (cut) clip back to the raw clip, undoing keep ranges. */
function rawTime(fixes, t) {
  const keep = fixes?.keep; if (!keep) return t;
  let acc = 0; for (const [a, b] of keep) { if (t <= acc + (b - a)) return a + (t - acc); acc += b - a; }
  return keep.at(-1)?.[1] ?? t;
}

function cutContext(project, cut) {
  const f = project.factory; const all = loadAll(project);
  const r = reviews(project)[cut];
  if (r.kind === 'test') {
    const tc = f.testClips?.[cut];
    const res = tc?.resolution || r.resolution; const sec = tc?.seconds || 10;
    const clip = tc?.clip || buildTestClip(all.plan, all.script, sec, res);
    return { ...all, clips: [clip], plan: { ...all.plan, clips: [clip] }, resolution: res, test: { seconds: sec, resolution: res, clip } };
  }
  return { ...all, clips: all.plan.clips.filter(c => r.clipIds.includes(c.id)), resolution: f.resolution || '720p' };
}

async function pricePerSecond(settings, res) {
  const ms = await models(settings.videoApiKey).catch(() => []);
  return ms.find(m => MODELS.videoAliases.includes(m.id))?.price?.usd?.[res] ?? MODELS.pricePerSecond[res] ?? MODELS.pricePerSecond['720p'];
}

/**
 * The cuts one fix covers. A test cut is fixed on its own; otherwise one fix takes the open notes on the
 * full ad AND every hook variant together (one plan, one set of remakes, one re-assembly), so reviewers
 * can comment on all hooks at once instead of waiting for each cut's fix to finish.
 */
export function fixGroup(project, cut) {
  const rv = reviews(project); const r = rv[cut]; if (!r) throw new Error('No such cut');
  if (r.kind === 'test') return [cut];
  const open = Object.entries(rv).filter(([, x]) => !x.archived && x.kind !== 'test' && x.versions?.length && x.notes?.some(n => n.status === 'open')).map(([k]) => k);
  return open.includes(cut) ? [cut, ...open.filter(k => k !== cut)] : [cut, ...open];
}

/** Script, plan and the clips of every cut in the group. */
function groupContext(project, cuts) {
  if (cuts.length === 1) return cutContext(project, cuts[0]);
  const rv = reviews(project); const all = loadAll(project);
  const ids = new Set(cuts.flatMap(k => rv[k]?.clipIds || []));
  return { ...all, clips: all.plan.clips.filter(c => ids.has(c.id)), resolution: project.factory.resolution || '720p' };
}

export async function planFix(project, settings, cut) {
  const rv = reviews(project); const r = rv[cut]; if (!r) throw new Error('No such cut');
  const cuts = fixGroup(project, cut);
  const open = cuts.flatMap(k => rv[k].notes.filter(n => n.status === 'open').map(n => ({ ...n, cut: k })));
  if (!open.length) throw new Error('No open notes to fix.');
  // notes asking for the script's voice-over on silent 3D clips: give those clips their part of the explanation first
  const voNotes = open.filter(n => /voice[- ]?over|\bvo\b|script|narrat|no (words|voice|audio)|nobody (speaks|talks)|what is this clip/i.test(n.text));
  if (voNotes.length) {
    const scriptFile = path.join(fdir(project, 'script'), 'script.json'); const planFile = path.join(fdir(project, 'plan'), 'clips.json');
    const raw = readJSON(scriptFile); const plan0 = readJSON(planFile);
    const near = new Set(voNotes.flatMap(n => { const x = rv[n.cut]; const ver = x.versions.find(v => v.v === n.v) || x.versions.at(-1); const seg = n.whole ? null : segAt(ver, n.t); return seg ? [seg.clip] : ver.timeline.map(s => s.clip); }));
    const splits = raw && plan0 ? voiceMechanism(raw, plan0, { only: [...near] }) : [];
    if (splits.length) {
      writeJSON(scriptFile, raw); writeJSON(planFile, plan0);
      for (const sp of splits) {
        // the on-camera clip keeps only its opening: trim its current take after those words (free)
        const tr = readJSON(path.join(fdir(project, 'qc'), `${sp.host}.transcript.json`));
        const at = tr ? locateLines([{ id: 'host', text: sp.hostText }], tr)[0]?.span : null;
        const fc = project.factory.clips?.[sp.host];
        if (fc && at?.end) { const end = Math.round((at.end + 0.5) * 100) / 100; fc.fixes = { ...(fc.fixes || {}), keep: [[0, end]], notes: [...(fc.fixes?.notes || []), `review: keeps only "${sp.hostText.slice(0, 40)}..." on camera; the rest is voice-over over ${sp.parts.map(p => p.clip).join(', ')}`] }; }
        log(project, `${sp.line} split for the voice-over: ${sp.host} keeps the opening on camera, ${sp.parts.map(p => `${p.clip} speaks ${p.id}`).join(', ')}.`);
      }
      for (const n of voNotes) n.voiceParts = splits.flatMap(sp => sp.parts);
    }
  }
  const ctx = groupContext(project, cuts);
  const f = project.factory; const lines = lineIndex(ctx.script);
  const stills = stillsManifest(project);
  const qdir = fdir(project, 'qc');
  const content = [];
  for (const k of cuts) {
    const x = rv[k]; const ver = x.versions.at(-1);
    content.push(text(`Cut "${x.label}" v${ver.v}, ${Math.round(ver.duration)} s. Segments (clip id, start-end in this cut):\n${ver.timeline.map((sg, i) => `Seg ${i + 1} ${sg.clip} "${x.titles?.[sg.clip] || ''}": ${sg.start.toFixed(1)}-${(sg.start + sg.duration).toFixed(1)}s`).join('\n')}`));
  }
  if (cuts.length > 1) content.push(text('The hook variants share the body clips with the full ad: one remake of a shared clip fixes every cut that uses it.'));
  content.push(text(`Cast and their reference stills: ${ctx.script.cast.map(c => `${c.name} (${c.id}) – still ids: ${ctx.plan.stills.filter(st => st.cast_id === c.id).map(st => st.id).join(', ') || 'none'}`).join(' | ')}`));
  for (const n of open) {
    const x = rv[n.cut]; const ver = x.versions.find(v => v.v === n.v) || x.versions.at(-1);
    const seg = n.whole ? null : segAt(ver, n.t);
    const clip = seg ? ctx.clips.find(c => c.id === seg.clip) : null;
    const rawT = seg ? rawTime(f.clips?.[seg.clip]?.fixes, n.t - seg.start) : null;
    const req = clip ? readJSON(path.join(fdir(project, 'clips'), `${clip.id}.json`)) : null;
    if (n.voiceParts?.length) content.push(text(`For note ${n.id}: these 3D clips now have the script's voice-over to speak and must be regenerated with it: ${n.voiceParts.map(p => `${p.clip} speaks ${p.id} "${lines[p.id]?.text || ''}"`).join('; ')}.`));
    content.push(text(`NOTE ${n.id} on "${x.label}"${n.whole ? ' (whole video)' : ` at ${n.t.toFixed(2)}s in that cut = ${clip?.id} at ${rawT?.toFixed(2)}s in the clip`}: "${n.text}"${(n.attempts || []).length ? `\nALREADY TRIED ${n.attempts.length}x AND NOT FIXED: ${n.attempts.map(a => `v${a.v} (${a.action}): ${a.reason}`).join(' | ')}. Do something stronger or different this time.` : ''}${clip ? `\nThat clip's shot list:\n${(req?.shots || []).map(sh => `${sh.start}-${sh.end}s ${sh.action}${sh.line_id ? ` [${lines[sh.line_id]?.speaker}: "${lines[sh.line_id]?.text}"]` : ''}`).join('\n')}` : ''}`));
    const src = ver.rawPath && fs.existsSync(ver.rawPath) ? ver.rawPath : ver.path;
    if (!n.whole && src) { const fr = path.join(qdir, `note-${n.id}.jpg`); try { await frameAt(src, n.t, fr); content.push(text(`Frame at ${n.t.toFixed(2)}s:`)); content.push(await imageBlock(fr, 600)); } catch { /* no frame */ } }
  }
  const noted = [...new Set(open.flatMap(n => { const x = rv[n.cut]; const ver = x.versions.find(v => v.v === n.v) || x.versions.at(-1); const seg = n.whole ? null : segAt(ver, n.t); return seg ? [seg.clip] : []; }))];
  const refKinds = /mechanism|set|product_scene|special_format|look/;
  for (const cid of noted) {
    const c = ctx.clips.find(x => x.id === cid); if (!c) continue;
    const refs = ctx.plan.stills.filter(st => c.images.includes(st.id) && refKinds.test(st.kind || '') && stills[st.id]?.path && fs.existsSync(stills[st.id].path)).slice(0, 4);
    if (!refs.length) continue;
    content.push(text(`Reference stills that ${cid} is generated from (the video copies them closely):`));
    for (const st of refs) { content.push(text(`${st.id} (${st.kind}): ${String(st.prompt || '').slice(0, 220)}`)); content.push(await imageBlock(stills[st.id].path, 320)); }
  }
  if (open.some(n => /avatar|face|actor|recast|different (man|woman|person)|looks? (like|different)/i.test(n.text))) {
    for (const st of ctx.plan.stills.filter(st => st.kind === 'cast' && stills[st.id]?.path).slice(0, 8)) { content.push(text(`Current still ${st.id}:`)); content.push(await imageBlock(stills[st.id].path, 300)); }
  }
  content.push(text(`Every note must be covered by exactly one item: never skip a note, never answer "no change needed" for something the reviewer asked for. Free actions this tool CAN do: "edit" (trim or mute inside a clip), "remove_clip" (drop whole clips from the cut), "speed" (e.g. 1.15x for the whole ad with clip_ids [], or for some clips), "overlay" (add, change or remove an on-screen text card that the editor draws, e.g. "2 WEEKS LATER", "WEEK 8"; times in CLIP time), "restore_take" (put back the take a clip had in an earlier version). Text burned into the picture by the video model (subtitles, stray words, signs) is removed with "regenerate"; text the editor draws is changed with "overlay", never with "regenerate". Captions are re-timed from the speech on every new version. If a note asks for something a clip's reference stills contradict (a 3D look or background, the set, the layout, where the product sits), add a "recast" item for EACH of those still ids too (recast works for any still: recast_still_id + a complete new prompt that keeps what should stay and applies the note), with that clip in clip_ids; otherwise the remake copies the old picture again. Use "cannot" only for what none of these can do, and say why. Decide the cheapest change that does what each note asks. A note about a timing slip, an extra word or a moment to remove is an "edit" (free). A note about performance, action, framing, wardrobe, expression or dialogue delivery is "regenerate" for that clip with a precise instruction. A note asking for a different person/face/avatar for a character is "recast" (new still from a new prompt), and list every clip where that character is on screen in clip_ids. Group notes that change the same clip into one item. Only use clip ids from the segments above.`));
  const tri = await claude(settings, { system: 'You are the editor on an AI-generated drama ad, turning review notes into the smallest set of changes. Remakes cost money; edits are free.', content, schema: TRIAGE, maxTokens: 8000 });
  const valid = new Set(ctx.clips.map(c => c.id));
  const pps = await pricePerSecond(settings, ctx.resolution);
  const regen = new Set();
  let items = tri.items.map(it => ({ ...it, clip_ids: it.clip_ids.filter(id => valid.has(id)) }));
  // a regenerate / edit / overlay with no valid clip would change nothing: give the planner one more go, then leave it open
  const needsClip = (it) => ['edit', 'remove_clip', 'overlay', 'restore_take', 'regenerate'].includes(it.action) && !it.clip_ids.length;
  const covered = () => new Set(items.filter(it => !needsClip(it)).flatMap(it => it.note_ids));
  const missing = open.filter(n => !covered().has(n.id));
  if (missing.length) {
    content.push(text(`These notes got no usable change yet (missing, or no valid clip id): ${missing.map(n => n.id).join(', ')}. Return items for exactly these notes, using only clip ids from the segments above.`));
    const again = await claude(settings, { system: 'You are the editor on an AI-generated drama ad, turning review notes into the smallest set of changes. Remakes cost money; edits are free.', content, schema: TRIAGE, maxTokens: 6000 }).catch(() => ({ items: [] }));
    items = [...items.filter(it => !needsClip(it)), ...again.items.map(it => ({ ...it, clip_ids: it.clip_ids.filter(id => valid.has(id)) })).filter(it => !needsClip(it))];
  }
  for (const n of open.filter(n => !covered().has(n.id))) items.push({ note_ids: [n.id], action: 'cannot', clip_ids: [], instruction: '', cut: [], mute: [], speed: 0, overlay: { text: '', start: 0, end: 0, replace: '' }, restore_version: 0, recast_still_id: '', recast_prompt: '', summary: 'The planner could not turn this note into a change; it stays open for a person.' });
  items.forEach(it => { if (it.action === 'regenerate' || it.action === 'recast') it.clip_ids.forEach(id => regen.add(id)); });
  const cost = [...regen].reduce((a, id) => a + pps * (ctx.clips.find(c => c.id === id)?.duration || 0), 0) + items.filter(i => i.action === 'recast').length * 0.04;
  const fixPlan = { items, regenerate: [...regen], cost: Math.round(cost * 100) / 100, pps, resolution: ctx.resolution, notes: open.map(n => n.id), cuts, plannedAt: Date.now(), version: r.versions.at(-1).v };
  for (const k of cuts) { rv[k].fixPlan = k === cut ? fixPlan : { ...fixPlan, via: cut }; delete rv[k].fixQueued; }
  publish(project);
  return fixPlan;
}

/** Make the planned changes, then re-assemble a new version. */
const AUDIO_CUT = /\b(mute[ds]?|muted|silent|silence|cuts? out|cut off|no (sound|voice|audio)|can'?t hear|not (saying|talking|speaking)|stops? (talking|speaking)|goes quiet|audio|volume)\b/i;

export async function runFix(project, settings, cut0) {
  const rv = reviews(project);
  const cut = rv[cut0]?.fixPlan?.via && rv[rv[cut0].fixPlan.via]?.fixPlan ? rv[cut0].fixPlan.via : cut0;
  const r = rv[cut]; const plan = r?.fixPlan;
  if (!plan) throw new Error('Plan the fix first.');
  needDisk('make these changes');
  if (!claimRun(project.id)) throw new Error('This project is busy.');
  live.set(project.id, project);
  const f = project.factory; f.clips = f.clips || {};
  const cuts = (plan.cuts || [cut]).filter(k => rv[k]);
  // every cut in the group shows the same live progress
  const progress = { status: 'running', current: 'starting', startedAt: Date.now(), cuts, noteIds: plan.notes || [] };
  const setFix = () => { for (const k of cuts) rv[k].fix = k === cut ? progress : { ...progress, via: cut }; };
  const step = (current) => { progress.current = current; setFix(); publish(project); };
  setFix(); publish(project);
  const t0 = Date.now();
  try {
    const ctx = groupContext(project, cuts);
    const stills = stillsManifest(project);
    // 1. new character stills
    for (const it of plan.items.filter(i => i.action === 'recast' && i.recast_still_id)) {
      step(`new still for ${it.recast_still_id}`);
      const k = (stills[it.recast_still_id]?.recasts || 0) + 1;
      const out = path.join(fdir(project, 'stills'), `${it.recast_still_id}.r${k}.png`);
      const st0 = ctx.plan.stills.find(x => x.id === it.recast_still_id);
      const refImgs = (st0?.refs || []).map(id => stills[id]?.path || ctx.plan.photos?.find(p => p.id === id)?.path).filter(p => p && fs.existsSync(p)).slice(0, 6);
      await run({ key: settings.videoApiKey, model: MODELS.still, input: { prompt: it.recast_prompt, resolution: '2K', aspect_ratio: '9:16', ...(refImgs.length ? { image_urls: refImgs } : {}) }, out, label: `recast still ${it.recast_still_id}`, spendLog: spendLogOf(project) });
      await trimBars(out).catch(() => {});
      stills[it.recast_still_id] = { ...(stills[it.recast_still_id] || {}), path: out, recasts: k, check: { pass: true, issues: [`recast from review note: ${it.summary}`] } };
      writeJSON(path.join(fdir(project, 'stills'), 'stills.json'), stills);
    }
    // 1b. notes saying the sound cuts out: the usual cause is an automatic "extra speech" mute that hit a misheard
    // scripted line (2026-12-05, Con Botox s04). Drop the automatic mutes on those clips; the fix re-adds any the
    // plan asks for. Done again after remakes, because a new take's check can add the same wrong mute.
    const planNotes = cuts.flatMap(k => rv[k].notes.filter(n => (plan.notes || []).includes(n.id)));
    const audioNotes = planNotes.filter(n => AUDIO_CUT.test(n.text));
    const audioClips = new Set([...audioNotes.map(n => n.clip).filter(Boolean), ...plan.items.filter(i => i.note_ids.some(nid => audioNotes.some(n => n.id === nid))).flatMap(i => i.clip_ids)]);
    const unmute = () => { for (const id of audioClips) { const fx = f.clips[id]?.fixes; if (fx?.mute?.length) { log(project, `${id}: removed ${fx.mute.length} automatic mute${fx.mute.length === 1 ? '' : 's'} (${fx.mute.map(([a, b]) => `${a}-${b}s`).join(', ')}); the note says the sound cuts out there.`); fx.mute = []; } } };
    unmute();
    // 2. free edits
    for (const it of plan.items.filter(i => i.action === 'edit')) for (const id of it.clip_ids) {
      const fc = f.clips[id]; if (!fc) continue; const fx = fc.fixes = { keep: null, mute: [], blur: [], freeze: [], replace: [], notes: [], ...(fc.fixes || {}) };
      const dur = readJSON(path.join(fdir(project, 'qc'), `${id}.json`))?.auto?.duration || ctx.clips.find(c => c.id === id)?.duration || 30;
      fx.mute = [...fx.mute, ...it.mute.map(m => [Math.max(0, m.start), Math.min(dur, m.end)]).filter(([a, b]) => b - a > 0.05)];
      if (it.cut.length) {
        const cuts = it.cut.map(c => [Math.max(0, c.start), Math.min(dur, c.end)]).filter(([a, b]) => b - a > 0.05).sort((a, b) => a[0] - b[0]);
        let keep = fx.keep || [[0, dur]];
        for (const [a, b] of cuts) keep = keep.flatMap(([s, e]) => (b <= s || a >= e) ? [[s, e]] : [[s, Math.max(s, a)], [Math.min(e, b), e]].filter(([x, y]) => y - x > 0.05));
        fx.keep = keep.map(([a, b]) => [Math.round(a * 100) / 100, Math.round(b * 100) / 100]);
        // cutting the whole clip used to leave an empty keep list, which the edit read as "keep everything"
        if (fx.keep.reduce((t, [a, b]) => t + b - a, 0) < 0.3) { fx.drop = true; fx.keep = null; }
      }
      fx.notes = [...fx.notes, `review: ${it.summary}`];
    }
    // 2b. the other free changes: drop clips, speed, editor text cards, earlier takes
    const fxOf = (id) => (f.clips[id].fixes = { keep: null, mute: [], blur: [], freeze: [], replace: [], notes: [], ...(f.clips[id].fixes || {}) });
    for (const it of plan.items) {
      if (it.action === 'remove_clip') for (const id of it.clip_ids) if (f.clips[id]) { const fx = fxOf(id); fx.drop = true; fx.notes = [...fx.notes, `review: dropped from the cut (${it.summary})`]; }
      if (it.action === 'speed' && it.speed > 0) {
        const sp = Math.min(2, Math.max(0.5, Number(it.speed)));
        if (!it.clip_ids.length) f.speed = sp; else for (const id of it.clip_ids) if (f.clips[id]) fxOf(id).speed = sp;
      }
      if (it.action === 'overlay' && it.clip_ids[0] && f.clips[it.clip_ids[0]]) {
        const o = it.overlay || {}; const fx = fxOf(it.clip_ids[0]);
        fx.overlays = [...(fx.overlays || []), { text: String(o.text || '').trim(), start: Number(o.start) || 0, end: Number(o.end) || (Number(o.start) || 0) + 2.5, replace: String(o.replace || '').trim() }];
      }
      if (it.action === 'restore_take') for (const id of it.clip_ids) {
        const file = takeFile(project, cuts, id, it.restore_version);
        if (!file) { it.failed = `no earlier take of ${id} from v${it.restore_version} was found on this Mac`; continue; }
        step(`putting back the v${it.restore_version} take of ${id}`);
        const tr = await transcribe(file, { model: settings.whisperModel || 'small.en' }).catch(() => null);
        if (tr) writeJSON(path.join(fdir(project, 'qc'), `${id}.transcript.json`), tr);
        Object.assign(f.clips[id], { file, fixes: { keep: null, mute: [], blur: [], freeze: [], replace: [], notes: [`review: v${it.restore_version} take restored`] } });
      }
    }
    // 3. regenerate clips with the review instructions, all at once (each clip is independent)
    const voices = voicesManifest(project);
    const todo = plan.regenerate.filter(id => ctx.clips.some(c => c.id === id)); const doing = new Set(); const failed = new Set(); let finished = 0;
    const show = () => step(`regenerating ${todo.length} clip(s): ${finished} done${doing.size ? `, working on ${[...doing].join(', ')}` : ''}`);
    // out of credit: the first refusal stops the rest from being sent (one message, not one error per clip)
    let noCredit = null;
    const remake = async (id, missed = '') => {
      if (noCredit) { failed.add(id); finished++; show(); return; }
      const clip = ctx.clips.find(c => c.id === id);
      const note = plan.items.filter(i => (i.action === 'regenerate' || i.action === 'recast') && i.clip_ids.includes(id)).map(i => i.instruction).filter(Boolean).join(' | ');
      doing.add(id); show();
      try {
      const fc = f.clips[id] = f.clips[id] || {};
      const k = (fc.reviewTakes || 0) + 1;
      const tries = [...plan.items.filter(i => i.clip_ids.includes(id)).flatMap(i => i.note_ids).flatMap(nid => cuts.flatMap(k2 => rv[k2].notes.filter(x => x.id === nid))).flatMap(x => (x.attempts || []).map(a => a.reason)), ...(missed ? [missed] : [])];
      const req = await compileClip(project, settings, { ...ctx, stills, voices }, clip, { note: `REVIEW NOTES FROM THE EDITOR (apply exactly, keep everything else as before): ${note}${tries.length ? ` | EARLIER REMAKES STILL GOT THIS WRONG, fix exactly this: ${tries.join(' | ')}` : ''}`, must: `${note}${missed ? ` (last take failed: ${missed})` : ''}`, reqName: `${id}.r${k}.json` });
      const out = path.join(fdir(project, 'clips'), `${id}.r${k}.mp4`);
      const input = { prompt: req.prompt, duration: req.duration, resolution: ctx.resolution, aspect_ratio: '9:16', audio: true, ...(req.image_urls.length ? { image_urls: req.image_urls } : {}), ...(req.audio_urls.length ? { audio_urls: req.audio_urls } : {}), ...(req.video_urls?.length ? { video_urls: req.video_urls } : {}) };
      const g = await run({ key: settings.videoApiKey, model: settings.videoModel || MODELS.video, input, out, label: `review fix ${id} r${k}`, spendLog: spendLogOf(project) });
      const qdir = fdir(project, 'qc');
      for (const ext of ['json', 'transcript.json']) { const a = path.join(qdir, `${id}.${ext}`); if (fs.existsSync(a)) fs.copyFileSync(a, path.join(qdir, `${id}.before-r${k}.${ext}`)); }
      const { result: qc } = await checkClip(project, settings, { script: ctx.script, plan: ctx.plan, stills }, clip, req, out);
      Object.assign(fc, { file: out, status: 'done', reviewTakes: k, cost: (fc.cost || 0) + (g.costUsd || 0), qc: { score: qc.score, summary: qc.summary, issues: qc.issues.length, lines: qc.auto.lines.map(l => l.status) }, fixes: fixesFrom(qc, qc.auto.duration) });
      log(project, `${id} regenerated from review notes: QC ${qc.score}/10 – ${qc.summary}`);
      } catch (e) {
        failed.add(id);
        if (/credit|insufficient|balance/i.test(e.message)) { if (!noCredit) { noCredit = e.message; log(project, `Out of video credit: ${id} and the remakes after it were not sent (${e.message.slice(0, 120)}). Their notes stay open; top up, then press Fix changes again.`, 'error'); } }
        else log(project, `${id}: the remake failed (${e.message.slice(0, 160)}); it keeps its current take and its note stays open.`, 'error');
      }
      doing.delete(id); finished++; show();
    };
    await pool(todo, 8, (id) => remake(id));
    // 3b. check each remake against its note; a miss gets ONE more remake told exactly what was wrong, then a final check
    const remakeItems = plan.items.filter(i => i.action === 'regenerate' || i.action === 'recast');
    const checkItem = async (it) => {
      const ns = it.note_ids.map(nid => cuts.map(k2 => rv[k2].notes.find(x => x.id === nid)).find(Boolean)).filter(Boolean);
      it.check = await verifyRemake(project, settings, it, ns).catch(e => ({ verdict: 'cannot_tell', reason: `check failed: ${e.message.slice(0, 80)}` }));
      log(project, `Remake check (${it.clip_ids.join(', ')}): ${it.check.verdict.replace('_', ' ')} – ${it.check.reason}`, it.check.verdict === 'not_fixed' ? 'warn' : 'info');
    };
    step('checking each remake against its note');
    // one check per set of clips (four recast stills for one clip are one remake, so one check)
    const checkAll = async (items) => { const byClips = new Map(); for (const it of items) { const k = [...it.clip_ids].sort().join(','); byClips.set(k, [...(byClips.get(k) || []), it]); }
      for (const group of byClips.values()) { const lead = { ...group[0], note_ids: [...new Set(group.flatMap(i => i.note_ids))], instruction: group.map(i => i.instruction || i.summary).join(' | ') }; await checkItem(lead); for (const it of group) it.check = lead.check; } };
    await checkAll(remakeItems.filter(i => !i.clip_ids.some(id => failed.has(id))));
    const missed = remakeItems.filter(i => i.check?.verdict === 'not_fixed' && !i.clip_ids.some(id => failed.has(id)));
    if (missed.length) {
      const again = [...new Set(missed.flatMap(i => i.clip_ids))]; finished = 0;
      log(project, `Retrying ${again.join(', ')} once: the first remake did not do what the note asked.`, 'warn');
      await pool(again, 8, (id) => remake(id, missed.filter(i => i.clip_ids.includes(id)).map(i => i.check.reason).join(' | ')));
      await checkAll(missed.filter(i => !i.clip_ids.some(id => failed.has(id))));
    }
    // 3b2. QC can plan replacement shots for a remade clip (e.g. the 'skin firms' ending); make them, as a full run does
    for (const id of [...new Set(todo)].filter(id => !failed.has(id))) {
      const clip = ctx.clips.find(c => c.id === id);
      if (f.clips[id]?.fixes?.replace?.some(r => !r.video)) { step(`making the replacement shot for ${id}`); await makeReplacements(project, settings, { script: ctx.script, plan: ctx.plan, stills }, clip, ctx.resolution).catch(e => log(project, `${id}: replacement shot failed (${e.message.slice(0, 120)})`, 'warn')); }
    }
    // 3c. notes about blank space / silence: trim this clip tightly in the edit (a remake alone never guarantees it)
    for (const it of plan.items) {
      const ns = it.note_ids.map(nid => cuts.map(k2 => rv[k2].notes.find(x => x.id === nid)).find(Boolean)).filter(Boolean);
      if (ns.some(n => /\b(blank|dead air|silen\w*|no (audio|sound|voice)|pause|gap|empty space|nothing (is )?said)\b/i.test(n.text))) for (const id of it.clip_ids) if (f.clips[id]) f.clips[id].fixes = { ...(f.clips[id].fixes || {}), tight: true };
    }
    unmute();
    // 4. re-assemble a new version (every cut is rebuilt from the same clips)
    step(cuts.length > 1 ? 'assembling the new versions' : 'assembling the new version');
    if (ctx.test) await assembleTest(project, settings, ctx.script, ctx.test.clip, { seconds: ctx.test.seconds, resolution: ctx.test.resolution });
    else await assembleFull(project, settings, { script: ctx.script, plan: ctx.plan });
    const deadAir = ctx.test ? [] : (f.outputs?.captioned?.verify?.deadAir || []);
    // 5. only what is really fixed is ticked off
    for (const it of plan.items) for (const nid of it.note_ids) for (const k of cuts) {
      const n = rv[k].notes.find(x => x.id === nid); if (!n || n.status !== 'open') continue;
      const v = rv[k].versions.at(-1).v;
      // what the viewer hears is checked too, not only the raw take: a sound-cut-out note with silence still left in
      // its clip in the new version stays open
      const silent = AUDIO_CUT.test(n.text) ? deadAir.find(([, , id]) => id === n.clip || it.clip_ids.includes(id)) : null;
      const why = it.clip_ids.some(id => failed.has(id)) ? 'the remake failed to generate' : it.failed ? it.failed : it.action === 'cannot' ? it.summary : it.check?.verdict === 'not_fixed' ? `checked after the remake: ${it.check.reason}` : silent ? `the new version is still silent in ${silent[2]} at ${silent[0]}-${silent[1]}s` : null;
      if (why) { n.attempts = [...(n.attempts || []), { v, action: it.action, reason: why, at: Date.now() }]; n.lastAttempt = n.attempts.at(-1); continue; }
      Object.assign(n, { status: 'resolved', resolvedIn: v, resolution: `${it.action}: ${it.summary}${it.check?.verdict === 'cannot_tell' ? ' (please check: could not be confirmed from the frames)' : ''}`, lastAttempt: null });
    }
    const spent = Math.round(readSpend(spendLogOf(project)).filter(x => x.t >= t0).reduce((a, x) => a + (Number(x.cost_usd) || 0), 0) * 100) / 100;
    for (const k of cuts) { rv[k].fix = { status: 'done', finishedAt: Date.now(), spent: k === cut ? spent : 0, version: rv[k].versions.at(-1).v, ...(k === cut ? {} : { via: cut }) }; rv[k].fixPlan = null; }
    const left = cuts.flatMap(k => rv[k].notes.filter(n => (plan.notes || []).includes(n.id) && n.status === 'open'));
    log(project, `Fix changes done: ${cuts.map(k => `${rv[k].label} v${rv[k].versions.at(-1).v}`).join(', ')} (${plan.items.length} change(s), $${spent}).${left.length ? ` ${left.length} note(s) still open: ${left.map(n => `"${n.text.slice(0, 50)}" (${n.lastAttempt?.reason?.slice(0, 90)})`).join('; ')}` : ' Every note is fixed.'}`, left.length ? 'warn' : 'info');
  } catch (e) {
    for (const k of cuts) rv[k].fix = { status: 'error', error: e.message, ...(k === cut ? {} : { via: cut }) };
    log(project, `Fix changes stopped: ${e.message}`, 'error');
  } finally {
    f.spent = Math.round(readSpend(spendLogOf(project)).reduce((a, x) => a + (Number(x.cost_usd) || 0), 0) * 100) / 100; releaseRun(project.id); live.delete(project.id); publish(project);
    if (rv[cut]?.fix?.status === 'done' && project.status === 'done') archiveOnFinish(project.id); // new versions to Google Drive
    // notes that were sent to fix while this one ran: start them now, as one fix over every cut
    const q = f.fixQueued; f.fixQueued = null;
    if (q && Object.values(rv).some(x => !x.archived && x.notes?.some(n => n.status === 'open'))) {
      const next = rv[q.cut] ? q.cut : cut;
      setTimeout(() => {
        log(project, 'Starting the queued fix (notes added while the last fix ran).');
        planFix(project, settings, next).then(() => runFix(project, settings, next)).catch(e => log(project, `Queued fix could not start: ${e.message}`, 'error'));
      }, 1000);
    }
  }
}

/** Fill segment titles for cuts that don't have them yet (older versions). */
/** One small frame per segment of a version, for the clip strip under the timeline. */
async function versionThumbs(project, cut, ver) {
  if (ver.thumbs?.length === ver.timeline?.length && ver.thumbs.every(Boolean)) return false;
  const src = ver.rawPath && fs.existsSync(ver.rawPath) ? ver.rawPath : ver.path;
  if (!src || !fs.existsSync(src)) return false;
  const dir = fdir(project, 'out/thumbs');
  const { ffmpeg } = await import('./util.js');
  ver.thumbs = [];
  for (const [i, s] of ver.timeline.entries()) {
    const out = path.join(dir, `${cut}-v${ver.v}-${i + 1}.jpg`);
    try { if (!fs.existsSync(out)) await ffmpeg(['-ss', (s.start + Math.min(0.8, s.duration / 2)).toFixed(2), '-i', src, '-frames:v', '1', '-vf', 'scale=180:-2', '-q:v', '4', out]); ver.thumbs.push(url(out)); }
    catch { ver.thumbs.push(null); }
  }
  return true;
}

/** Titles, thumbnails and the price per second for every cut (filled in once, then cached on the project). */
/** The file a clip used in an earlier version of one of these cuts (versions record their takes from 2026-12-01). */
function takeFile(project, cuts, id, v) {
  const rv = reviews(project);
  for (const k of cuts) { const f = rv[k]?.versions?.find(x => x.v === Number(v))?.files?.[id]; if (f && fs.existsSync(f)) return f; }
  const dir = fdir(project, 'clips');
  if (Number(v) === 1) for (const n of [`${id}.take1.mp4`, `${id}.mp4`]) { const f = path.join(dir, n); if (fs.existsSync(f)) return f; }
  const r = path.join(dir, `${id}.r${Number(v) - 1}.mp4`); return fs.existsSync(r) ? r : null; // review remake k usually became version k+1
}

const CHECK = { type: 'object', additionalProperties: false, required: ['verdict', 'reason'], properties: {
  verdict: { type: 'string', enum: ['fixed', 'not_fixed', 'cannot_tell'] }, reason: { type: 'string', description: 'one short sentence: what the new take shows for this note' } } };
/** Looks at the new take (frames + what is said) and decides whether it does what the reviewer asked. */
export async function verifyRemake(project, settings, it, notes) {
  const f = project.factory; const qdir = fdir(project, 'qc');
  const content = [text(`Reviewer notes: ${notes.map(n => `"${n.text}"`).join(' | ')}\nThe change that was ordered: ${it.instruction || it.summary}`)];
  for (const id of it.clip_ids) {
    const file = f.clips[id]?.file; if (!file || !fs.existsSync(file)) continue;
    const tr = readJSON(path.join(qdir, `${id}.transcript.json`));
    const d = (await probe(file).catch(() => null))?.duration || tr?.duration || (tr?.words || []).at(-1)?.end || 8; // the real length: payoffs often come after the last word
    content.push(text(`New take of ${id}. Heard: "${(tr?.text || (tr?.words || []).map(w => w.word).join(' ')).slice(0, 900)}"`));
    for (const t of [0.08, 0.25, 0.42, 0.6, 0.78, 0.96].map(x => x * d)) {
      const fr = path.join(qdir, `check-${id}-${Math.round(t * 10)}.jpg`);
      try { await frameAt(file, t, fr); content.push(text(`${id} at ${t.toFixed(1)}s:`)); content.push(await imageBlock(fr, 520)); } catch { /* skip frame */ }
    }
  }
  content.push(text('Does the new take do what the reviewer asked? "fixed" only if it clearly does. "not_fixed" if the problem is still there or the change is missing. "cannot_tell" if frames and words cannot show it (e.g. a sound effect or a subtle motion).'));
  return claude(settings, { system: 'You are a strict video reviewer checking whether a remake did what the reviewer asked. Judge only the asked change.', content, schema: CHECK, maxTokens: 1500 });
}

export async function ensureTitles(project, settings) {
  const rv = reviews(project);
  let changed = false;
  for (const [cut, r] of Object.entries(rv)) {
    if (r.pricePerSecond == null) { r.pricePerSecond = await pricePerSecond(settings, r.resolution || r.versions.at(-1)?.resolution || '720p'); changed = true; }
    for (const ver of r.versions) if (await versionThumbs(project, cut, ver)) changed = true;
  }
  const need = Object.values(rv).some(r => (r.clipIds || []).some(id => !r.titles?.[id] || r.titles[id] === id));
  if (!need) { if (changed) publish(project); return; }
  const t = await titlesFor(project, settings);
  const { plan } = loadAll(project);
  const firstMain = plan?.clips.find(c => !c.hook_id || c.hook_id === 'H1')?.id;
  const tc = project.factory.testClips || {};
  for (const r of Object.values(rv)) { r.titles = r.titles || {}; for (const id of r.clipIds || []) r.titles[id] = t[id] || t[tc[id]?.clip?.source] || (r.kind === 'test' ? t[firstMain] : null) || id; }
  publish(project);
}

/**
 * The Remove clip button (added 2026-12-05): cut whole clips out of the full ad and every hook at once, or put them
 * back. Free and instant (no AI planning, nothing generated): the clip is marked dropped and every cut is re-assembled
 * from the clips already made. Open notes on a removed clip are closed, since the clip is gone.
 */
export function startRemoveClips(project, settings, ids, { restore = false, by = null, rebuild = null } = {}) {
  const rv = reviews(project); const f = project.factory; f.clips = f.clips || {};
  ids = [...new Set(ids || [])].filter(id => f.clips[id]);
  const bad = (m) => Object.assign(new Error(m), { status: 400 });
  if (!ids.length && !rebuild) throw bad('That clip was not found in this ad.');
  if (Object.values(rv).some(x => x.fix?.status === 'running')) throw bad('A fix is running on this ad. Remove the clip when it finishes, or leave a note on it.');
  if (!claimRun(project.id)) throw bad('This ad is still generating. Remove the clip when it finishes.');
  live.set(project.id, project);
  const cuts = Object.keys(rv).filter(k => !rv[k].archived && rv[k].kind !== 'test');
  const names = ids.map(id => { const k = cuts.find(c => rv[c].titles?.[id]); return k ? `${id} "${rv[k].titles[id]}"` : id; }).join(', ');
  const progress = { status: 'running', current: rebuild ? `re-assembling (${rebuild})` : restore ? `putting back ${names}` : `removing ${names}`, startedAt: Date.now(), cuts, noteIds: [] };
  for (const k of cuts) rv[k].fix = progress;
  publish(project);
  (async () => {
    try {
      for (const id of rebuild ? [] : ids) {
        const fx = f.clips[id].fixes = { ...(f.clips[id].fixes || {}) };
        if (restore) delete fx.drop; else fx.drop = true;
        fx.notes = [...(fx.notes || []), `${restore ? 'put back' : 'removed'} with the Remove clip button${by ? ` by ${by}` : ''}`];
      }
      const ctx = groupContext(project, cuts);
      await assembleFull(project, settings, { script: ctx.script, plan: ctx.plan });
      if (!restore && !rebuild) for (const k of cuts) for (const n of rv[k].notes || []) if (n.status === 'open' && ids.includes(n.clip)) Object.assign(n, { status: 'resolved', resolvedIn: rv[k].versions.at(-1).v, resolution: 'remove_clip: clip removed from the video (Remove clip button)', lastAttempt: null });
      for (const k of cuts) rv[k].fix = { status: 'done', finishedAt: Date.now(), spent: 0, version: rv[k].versions.at(-1).v, removed: !restore };
      if (rebuild) log(project, `Re-assembled ${cuts.map(k => `${rv[k].label} v${rv[k].versions.at(-1).v}`).join(', ')} from the existing clips ($0): ${rebuild}.`);
      else log(project, `${restore ? 'Put back' : 'Removed'} ${names} ${restore ? 'in' : 'from'} ${cuts.map(k => `${rv[k].label} v${rv[k].versions.at(-1).v}`).join(', ')} ($0, Remove clip button${by ? `, ${by}` : ''}).`);
    } catch (e) {
      for (const id of rebuild ? [] : ids) { const fx = f.clips[id].fixes || {}; if (restore) fx.drop = true; else delete fx.drop; }
      for (const k of cuts) rv[k].fix = { status: 'error', error: `${restore ? 'Putting the clip back' : 'Removing the clip'} failed: ${e.message}` };
      log(project, `${restore ? 'Put back' : 'Remove'} ${names} failed: ${e.message}`, 'error');
    } finally {
      releaseRun(project.id); live.delete(project.id); publish(project);
      if (rv[cuts[0]]?.fix?.status === 'done' && project.status === 'done') archiveOnFinish(project.id);
    }
  })();
  return { started: true, clips: ids };
}
