// Everything the Factory screen shows for one project.
import fs from 'fs';
import path from 'path';
import { fileUrl } from '../lib/store.js';
import { fdir, readJSON, spendLogOf } from './util.js';
import { readSpend } from './provider.js';
import { productPhotos, loadPlan, photoKey } from './planner.js';
import { STAGES } from './run.js';

const url = (p) => (p && fs.existsSync(p) ? `${fileUrl(p)}?v=${Math.round(fs.statSync(p).mtimeMs)}` : null);

export function removeProductPhoto(project, file) {
  const f = path.join(fdir(project, 'product'), path.basename(file));
  if (fs.existsSync(f)) fs.unlinkSync(f);
}

export function factoryDetails(project) {
  const f = project.factory || {};
  const script = readJSON(path.join(fdir(project, 'script'), 'script.json'));
  const style = readJSON(path.join(fdir(project, 'reference'), 'style.json'));
  const plan = loadPlan(project);
  const stills = readJSON(path.join(fdir(project, 'stills'), 'stills.json'), {});
  const voices = readJSON(path.join(fdir(project, 'voices'), 'voices.json'), {});
  const castName = (id) => script?.cast?.find(c => c.id === id)?.name || id;
  const ownDir = fdir(project, 'product');
  const own = fs.readdirSync(ownDir).filter(x => /\.(png|jpe?g|webp)$/i.test(x));
  const photos = productPhotos(project, script).map(p => ({ id: p.id, label: p.label, source: p.source, kind: p.kind, url: url(p.path), file: path.basename(p.path), key: photoKey(p), own: path.dirname(p.path) === ownDir }));
  const clips = (plan?.clips || []).map(c => {
    const fc = f.clips?.[c.id] || {};
    const qc = readJSON(path.join(fdir(project, 'qc'), `${c.id}.json`));
    const req = readJSON(path.join(fdir(project, 'clips'), `${c.id}.json`));
    return {
      id: c.id, kind: c.kind, hook: c.hook_id, scene: c.scene || '', duration: c.duration, words: c.words, summary: c.summary, beats: c.beats, voices: c.voices.map(castName), product: c.product,
      images: c.images.map(id => ({ id, label: plan.stills.find(s => s.id === id)?.label || photos.find(p => p.id === id)?.label || id, url: url(stills[id]?.path) || photos.find(p => p.id === id)?.url || null })),
      status: fc.status || (fc.file ? 'done' : 'planned'), error: fc.error || null, cost: fc.cost || 0, remade: !!fc.remade, provider: fc.provider || '',
      video: url(fc.file), prompt: req?.prompt || null, fixes: fc.fixes || null,
      qc: qc ? { score: qc.score, summary: qc.summary, issues: qc.issues, lines: qc.auto?.lines, extra: qc.auto?.extra, duration: qc.auto?.duration } : null,
    };
  });
  const spend = readSpend(spendLogOf(project));
  let report = null; const rp = f.outputs?.report?.path; if (rp && fs.existsSync(rp)) report = fs.readFileSync(rp, 'utf8');
  return {
    stages: STAGES.map((name, i) => ({ n: i + 1, name, ...(f.stages?.[i + 1] || { status: 'pending' }) })),
    status: f.status || 'new', error: f.error || null, current: f.current || '', resolution: f.resolution || '720p', quote: f.quote || null, approved: !!f.approved,
    script: script ? { title: script.title, beats: script.beats.length, lines: script.beats.reduce((a, b) => a + b.lines.length, 0), cast: script.cast.map(c => ({ id: c.id, name: c.name, age: c.age, role: c.role, looks: c.looks.length })), locations: script.locations.length, hooks: script.hooks.map(h => h.id), product: script.product, briefImages: (script.brief_images || []).map(b => ({ file: b.file, kind: b.kind, note: b.note, url: url(b.path) })) } : null,
    style, notes: plan?.notes || [],
    beats: script ? script.beats.map(b => ({ id: b.id, time: b.time, kind: b.kind, hook: b.hook_id, location: b.location, visual: b.visual, lines: b.lines.map(l => ({ speaker: castName(l.speaker), text: l.text, delivery: l.delivery, vo: l.voiceover })) })) : [],
    stills: (plan?.stills || []).map(s => ({ id: s.id, kind: s.kind, label: s.label, refs: s.refs, url: url(stills[s.id]?.path), check: stills[s.id]?.check || null, attempts: stills[s.id]?.attempts || 0, error: stills[s.id]?.error || null })),
    voices: Object.entries(voices).map(([id, v]) => ({ id, name: castName(id), url: url(v.path), fromClip: v.fromClip, seconds: v.seconds })),
    clips, photos, ownPhotos: own.length, hiddenPhotos: (project.factoryInputs?.hiddenPhotos || []).length, hiddenKeys: project.factoryInputs?.hiddenPhotos || [],
    otherProduct: project.factoryInputs?.otherProduct === true, productFacts: project.factoryInputs?.productFacts || '',
    outputs: f.outputs ? JSON.parse(JSON.stringify(f.outputs, (k, v) => (k === 'path' ? undefined : v))) : null,
    roughCut: f.roughCut || null, report, test: f.test || null, tests: Object.values({ ...(f.tests || {}), ...(f.test?.status === 'done' ? { [`${f.test.seconds}s_${f.test.resolution}`]: f.test } : {}) }),
    spend: { total: Math.round(spend.reduce((a, r) => a + (Number(r.cost_usd) || 0), 0) * 100) / 100, items: spend.slice(-200) },
  };
}
