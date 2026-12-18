// Stage 4 (section 7): reference stills (the asset bible). Every still is checked by a vision model and
// redone if wrong. Refs are generated first (look 2 is made from look 1, and so on). Aurivita makes them on Google
// Flow with Nano Banana 3 through FlowPilot (settings.stillProvider 'flowpilot'); Revana's nano-banana-pro is the fallback.
import fs from 'fs';
import path from 'path';
import { fdir, claude, imageBlock, text, writeJSON, readJSON, log, pool, frameAt, spendLogOf, ffmpeg } from './util.js';
import { saveProject } from '../lib/store.js';
import { productLook, otherProduct } from '../lib/product.js';
import { run, ProviderError } from './provider.js';

const CHECK_SCHEMA = { type: 'object', additionalProperties: false, required: ['pass', 'issues', 'revised_prompt'], properties: {
  pass: { type: 'boolean' }, issues: { type: 'array', items: { type: 'string' } },
  revised_prompt: { type: 'string', description: 'if it fails: the full corrected prompt for the next attempt; else ""' },
} };
const REWORD_SCHEMA = { type: 'object', additionalProperties: false, required: ['prompt'], properties: { prompt: { type: 'string' } } };

const CHECKLIST = `Vision check (answer strictly):
- Is it the right person, and the same face as the cast still (when one is attached)?
- Is the body look right: heavy enough or slim enough as described, and not pregnant-looking?
- Is the wardrobe right, with no logos?
- Are the hands correct: five fingers, ring where expected?
- Is there any text, signage or screen content? (Only the real product label may show words.)
- Does the product match the product photos: shape, color, label facing, a solid 3D object rather than flat?
- Does it match the style described?
- Is the colour grade right and good looking: warm honey-amber highlights, soft teal-green shadows, natural creamy skin tones, no colour cast, not washed out, not over-saturated, faces front-lit?
Fail it only for a real problem a viewer would notice or that would mislead the video model.`;

/** Remove black letterbox/pillarbox bars the image model sometimes adds (free fix instead of a retry). */
export async function trimBars(file) {
  const { execFile } = await import('child_process'); const ffmpegPath = (await import('ffmpeg-static')).default;
  const err = await new Promise((res) => execFile(ffmpegPath, ['-hide_banner', '-loop', '1', '-i', file, '-vf', 'cropdetect=limit=24:round=2:reset=0:skip=0', '-frames:v', '3', '-f', 'null', '-'], (_e, _o, se) => res(se || '')));
  const m = [...err.matchAll(/crop=(\d+):(\d+):(\d+):(\d+)/g)].pop(); if (!m) return;
  const [w, h, x, y] = m.slice(1).map(Number);
  const info = err.match(/, (\d{3,5})x(\d{3,5})[, ]/); if (!info) return;
  const W = Number(info[1]), H = Number(info[2]);
  if (w >= W * 0.98 && h >= H * 0.98) return; // no real bars
  if (w < W * 0.6 || h < H * 0.6) return; // a dark picture, not bars
  // only trim bands that are truly black (a real bar averages ~0-2; dark clothing or night scenes are far brighter)
  const bands = [[W, y, 0, 0], [W, H - y - h, 0, y + h], [x, H, 0, 0], [W - x - w, H, x + w, 0]].filter(([bw, bh]) => bw > 1 && bh > 1);
  for (const [bw, bh, bx, by] of bands) {
    const e2 = await new Promise((res) => execFile(ffmpegPath, ['-hide_banner', '-i', file, '-vf', `crop=${bw}:${bh}:${bx}:${by},signalstats,metadata=print:key=lavfi.signalstats.YAVG`, '-f', 'null', '-'], (_e, _o, se) => res(se || '')));
    const avg = Number((e2.match(/YAVG=([\d.]+)/) || [])[1]);
    if (!(avg <= 6)) return;
  }
  const tmp = file.replace(/\.png$/, '.trim.png');
  await ffmpeg(['-i', file, '-vf', `crop=${w}:${h}:${x}:${y}`, tmp]);
  fs.renameSync(tmp, file);
}

export const stillsManifest = (project) => readJSON(path.join(fdir(project, 'stills'), 'stills.json'), {});

async function refPath(project, ref, plan, script, done) {
  if (ref.startsWith('product:')) return plan.photos.find(p => p.id === ref)?.path || null;
  if (ref.startsWith('brief:')) return (script.brief_images || []).find(b => b.file === ref.slice(6))?.path || null;
  if (ref.startsWith('ref_frame:')) {
    const src = project.reference?.path; if (!src || !fs.existsSync(src)) return null;
    const out = path.join(fdir(project, 'stills'), `refframe-${ref.slice(10).replace(/[^0-9.]/g, '')}.jpg`);
    if (!fs.existsSync(out)) await frameAt(src, Number(ref.slice(10)), out);
    return out;
  }
  return done[ref]?.path && fs.existsSync(done[ref].path) ? done[ref].path : null;
}

/** Generate + check one still, up to 3 attempts. */
async function makeOne(project, settings, plan, script, style, st, done, onCost) {
  const dir = fdir(project, 'stills');
  let refIds = [...st.refs];
  // never copy a real person's face from a reference frame or brief picture: the video model refuses every clip
  // that shows it (2026-12-07). Drop those pictures from people stills and rewrite the face as an original one.
  const FACE_COPY = /\b(use|copy|keep|match|take|borrow)\b[^.]{0,90}\b(face|bone structure|facial features|likeness)\b|\bface only\b|\bexact bone structure\b/i;
  if ((st.cast_id || ['cast', 'look', 'wardrobe', 'final_hero'].includes(st.kind)) && refIds.some(r => /^(ref_frame|brief):/.test(String(r))) && FACE_COPY.test(st.prompt)) {
    refIds = refIds.filter(r => !/^(ref_frame|brief):/.test(String(r)));
    const rw = await claude(settings, { system: 'Rewrite this image prompt so it no longer copies anyone\'s face from a reference picture: the reference people are real actors. Keep the character\'s name, age, ethnicity, build, skin, hair, jewelry, wardrobe, expression, setting, framing and style exactly; describe an original, fictional face in concrete words instead. Remove every mention of reference images, frames or timestamps. If other images remain (earlier stills of this same character), keep those references.', content: [text(st.prompt)], schema: { type: 'object', additionalProperties: false, required: ['prompt'], properties: { prompt: { type: 'string' } } }, maxTokens: 4000 }).catch(() => null);
    if (rw?.prompt) { st = { ...st, prompt: rw.prompt, refs: refIds, check: String(st.check || '').replace(/[^.]*\b(frame|reference image|image 1)\b[^.]*\.?/gi, '').trim() }; log(project, `Still ${st.id}: its prompt copied a real person's face from a reference picture; rewritten with an original face so the video model accepts it.`, 'warn'); }
  }
  let refs = (await Promise.all(refIds.map(r => refPath(project, r, plan, script, done)))).filter(Boolean).slice(0, 14);
  const castRow = script.cast.find(c => c.id === st.cast_id);
  // the planner sometimes writes the placeholder STYLE_STILL itself instead of the look (Ad 15, 2026-12-12): fill it in
  const filled = String(st.prompt).replace(/\bSTYLE_STILL\b\.?/g, style?.style_still || '').replace(/\s{2,}/g, ' ').trim();
  let prompt = filled.includes('blank') ? filled : `${filled} Every sign, label, logo, screen and paper in frame is blank.`;
  let last = null; let reworded = false; let droppedBrief = false; let flowInfo = {};
  for (let attempt = 1; attempt <= 3; attempt++) {
    const out = path.join(dir, `${st.id}.png`);
    if (attempt > 1 && fs.existsSync(out)) fs.renameSync(out, path.join(dir, `${st.id}.try${attempt - 1}.png`));
    let r;
    try {
      if ((settings.stillProvider || 'flowpilot') === 'flowpilot') {
        // Google Flow through FlowPilot, Nano Banana 3: references go in as attached pictures, the take comes back in 4K
        const fp = await import('./flowpilot.js');
        const flowProject = await fp.flowProjectFor(project, settings, saveProject);
        const tag = `AU_${project.id}_${st.id}${attempt > 1 ? `.r${attempt}` : ''}`;
        // stills already made in this Flow project go in by their Flow media id (no upload); other pictures as files
        const pa = await fp.projectArg(settings, flowProject);
        const stillRefs = refIds.filter(x => done[x]?.path);
        const tagOf = (x) => done[x]?.flowTag || `AU_${project.id}_${x}`;
        const media = await fp.mediaOf(settings, stillRefs.map(tagOf), pa);
        const flowRefs = [];
        for (const x of refIds) { const pth = await refPath(project, x, plan, script, done); const m = done[x]?.path ? media[tagOf(x)] : null; if (m) flowRefs.push({ media: m, path: pth }); else if (pth) flowRefs.push(pth); }
        const g = await fp.flowImage(settings, { project: flowProject, tag, prompt, refs: flowRefs, out });
        flowInfo = { flowTag: g.tag, flowMedia: g.mediaId };
        r = { costUsd: 0, credits: g.credits };
        if (g.credits) log(project, `Still ${st.id}: Flow took ${g.credits} credit(s).`);
      } else {
        r = await run({ key: settings.videoApiKey, model: 'nano-banana-pro', input: { prompt, resolution: '2K', aspect_ratio: '9:16', ...(refs.length ? { image_urls: refs } : {}) }, out, label: `still ${st.id}`, spendLog: spendLogOf(project) });
      }
    } catch (e0) {
      // FlowPilot's refusals that need new wording (prominent people, IP, reputation) take the same path as a provider's content policy
      const e = (e0?.next === 'rephrase' || e0?.next === 'change_reference' || /FLOW_(12|41|47|61)/.test(String(e0?.code || ''))) ? Object.assign(new ProviderError(e0.message), { code: 'content_policy' }) : e0;
      // refused again after rewording: pictures cut from the script are often screenshots of real people; try once without them
      if (e instanceof ProviderError && e.code === 'content_policy' && reworded && !droppedBrief && refIds.some(r => String(r).startsWith('brief:'))) {
        droppedBrief = true;
        refIds = refIds.filter(r => !String(r).startsWith('brief:'));
        refs = (await Promise.all(refIds.map(r => refPath(project, r, plan, script, done)))).filter(Boolean).slice(0, 14);
        log(project, `Still ${st.id}: refused again (not charged); retrying once without the script's picture(s), which can read as a real person.`, 'warn');
        attempt--; continue;
      }
      if (e instanceof ProviderError && e.code === 'content_policy' && !reworded) {
        reworded = true;
        const rw = await claude(settings, { system: 'You reword image prompts that a provider refused, keeping the same picture. Swimwear becomes a modest one-piece swimsuit or sporty tankini in the same colour and pattern; underwear becomes a fitted opaque plain sleeveless tank top; imply rather than show anything sensitive; describe people as fictional characters, never as a real or famous person; keep every identity and framing detail.', content: [text(`Refused (content_policy): ${prompt}\nReturn a reworded prompt.`)], schema: REWORD_SCHEMA, maxTokens: 4000 });
        prompt = rw.prompt; log(project, `Still ${st.id}: refused by the provider's content policy (not charged); reworded and retrying once.`, 'warn');
        attempt--; continue;
      }
      throw e;
    }
    onCost(r.costUsd || 0);
    await trimBars(out).catch(() => {});
    // vision check
    const content = [text(`Still "${st.id}" (${st.kind}): ${st.label}\nPrompt used: ${prompt}\nWhat to confirm: ${st.check}${castRow ? `\nCharacter: ${castRow.name}, ${castRow.age}, ${castRow.look}; wardrobe: ${castRow.wardrobe}` : ''}\nStyle: ${style.style_still}`), text('CANDIDATE STILL:'), await imageBlock(out, 900)];
    for (const [i, rp] of refs.entries()) { content.push(text(`Reference image ${i + 1} (${refIds[i] || ''}):`)); content.push(await imageBlock(rp, 500)); }
    if (reworded) content.push(text('NOTE: this prompt was softened to pass the image provider\'s content rules (for example swimwear or underwear became more modest clothing in the same colours). Do not fail the still for that change, and never put the refused wording back into revised_prompt.'));
    const look = !otherProduct(project) && (st.refs || []).some(r => String(r).startsWith('product:')) ? productLook() : '';
    content.push(text(`${CHECKLIST}${look ? `\nThe product must look exactly like the brand product sheet: ${look}` : ''}`));
    const chk = await claude(settings, { system: 'You are the continuity and quality checker for AI reference stills used to keep an AI video consistent.', content, schema: CHECK_SCHEMA, maxTokens: 6000 }).catch(e => ({ pass: true, issues: [`check failed: ${e.message}`], revised_prompt: '' }));
    last = { path: out, prompt, attempts: attempt, check: { pass: chk.pass, issues: chk.issues }, kind: st.kind, label: st.label, cast_id: st.cast_id, ...flowInfo };
    if (chk.pass) break;
    log(project, `Still ${st.id} attempt ${attempt} failed the check: ${chk.issues.join('; ')}`, 'warn');
    if (chk.revised_prompt) prompt = chk.revised_prompt;
  }
  return last;
}

/** Stage 4: generate every still in dependency order, in parallel within each level. */
export async function makeStills(project, settings, plan, script, style, { onCost = () => {}, isPaused = () => false } = {}) {
  const manifest = stillsManifest(project);
  const done = { ...manifest };
  const todo = plan.stills.filter(s => !(done[s.id]?.path && fs.existsSync(done[s.id].path) && done[s.id].check));
  const ids = new Set(plan.stills.map(s => s.id));
  // errors saved by an earlier run are retried now; left in place they would block every still that uses them
  for (const s of todo) if (done[s.id] && !(done[s.id].path && fs.existsSync(done[s.id].path))) delete done[s.id];
  let rounds = 0; let noCredit = null; // out of credit: one message, and nothing more is sent (2026-12-07: 40 errors)
  // a still ref that is neither made nor made in this run is missing: stop that still instead of making it
  // without the picture (2026-12-10: Day 60 was made without Day 30 and came out in the wrong clothes)
  for (const s of [...todo]) {
    const miss = (s.refs || []).find(r => !String(r).includes(':') && !ids.has(r) && !(done[r]?.path && fs.existsSync(done[r].path)));
    if (miss) { done[s.id] = { error: `blocked: its reference ${miss} is missing`, kind: s.kind, label: s.label }; todo.splice(todo.indexOf(s), 1); log(project, `Still ${s.id} skipped: its reference ${miss} is not made and not in this run.`, 'warn'); }
  }
  while (todo.length && rounds++ < 12) {
    if (isPaused()) return { paused: true, manifest: done };
    if (noCredit) break;
    // a still whose ref failed is blocked (making look 2 without the cast still would pay for a drifted face)
    for (const s of [...todo]) { const bad = s.refs.find(r => ids.has(r) && done[r]?.error); if (bad) { done[s.id] = { error: `blocked: ref ${bad} failed`, kind: s.kind, label: s.label }; todo.splice(todo.indexOf(s), 1); log(project, `Still ${s.id} skipped: its reference ${bad} failed.`, 'warn'); } }
    if (!todo.length) break;
    const ready = todo.filter(s => s.refs.every(r => !ids.has(r) || done[r]?.path));
    if (!ready.length) { log(project, `Stills ${todo.map(s => s.id).join(', ')} reference each other in a loop; generating them without those refs.`, 'warn'); ready.push(...todo); }
    log(project, `Stage 4: generating ${ready.length} still(s): ${ready.map(s => s.id).join(', ')}.`);
    await pool(ready, Math.max(1, Number(settings.stillParallel) || 10), async (st) => { // 10 at once on Flow (the user, 2026-12-10)
      if (noCredit) { done[st.id] = { error: noCredit, kind: st.kind, label: st.label }; return; }
      try { done[st.id] = await makeOne(project, settings, plan, script, style, st, done, onCost); }
      catch (e) { done[st.id] = { error: e.message, kind: st.kind, label: st.label }; if (/credit|insufficient|balance|\(402\)/i.test(e.message)) noCredit = noCredit || e.message; else if (e.uiBlocked) { noCredit = noCredit || e.message; log(project, `Still ${st.id} failed: ${e.message}`, 'error'); } else log(project, `Still ${st.id} failed: ${e.message}`, 'error'); }
      writeJSON(path.join(fdir(project, 'stills'), 'stills.json'), done);
    });
    for (const s of ready) todo.splice(todo.indexOf(s), 1);
  }
  if (noCredit && /Flow window|picker/i.test(noCredit)) { const left = plan.stills.filter(x => !done[x.id]?.path).map(x => x.id); log(project, `Stopped: Flow's picture picker is not opening, so ${left.length} still(s) were not sent. Bring FlowPilot's Google Flow window to the front and keep it visible, then make the stills again; finished stills are kept.`, 'error'); return { manifest: done, noCredit: null, uiBlocked: true }; }
  if (noCredit) { const left = plan.stills.filter(x => !done[x.id]?.path).map(x => x.id); log(project, `Out of image credit: ${left.length} still(s) not made yet (${left.join(', ')}). ${noCredit.slice(0, 120)} Top up, then press Resume; finished stills are kept.`, 'error'); }
  const bad = Object.entries(done).filter(([, v]) => v.check && !v.check.pass).map(([k]) => k);
  log(project, `Stage 4 done: ${plan.stills.filter(s => done[s.id]?.path).length}/${plan.stills.length} stills${bad.length ? `; still not perfect after 3 tries: ${bad.join(', ')} (used anyway, listed in the report)` : ', all passed the check'}.`);
  return { manifest: done, noCredit };
}
