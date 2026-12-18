import { revanaModels, pickDuration, pricePerSecond, revanaBalance } from './videoProvider.js';

const REVANA = 'https://api.revana.si/v1';
export const CREDITS_PER_USD = 100; // Revana: 100 credits = $1

/** Resolve the model entry + resolution the next generation would use. */
export async function activeModel(settings) {
  if (settings.videoProvider !== 'revana') return null;
  const models = await revanaModels(settings.videoApiKey).catch(() => []);
  const m = models.find(x => x.id === settings.videoModel) || null;
  if (!m) return null;
  const resolutions = m.options?.resolutions || [];
  const resolution = resolutions.includes(settings.videoResolution) ? settings.videoResolution : (resolutions[0] || null);
  return { ...m, resolution, pps: pricePerSecond(m, resolution) };
}

function billedDuration(model, sceneDuration) {
  return pickDuration(model?.durations || [5, 10], Math.ceil(sceneDuration));
}

/** Local (instant) estimate for one scene. */
export function estimateScene(model, sc) {
  if (!model) return { duration: Math.ceil(sc.duration), usd: 0, pps: 0 };
  const audio = !!(sc.voiceover || '').trim() && sc.speechType !== 'none';
  // Spoken lines set the shot length (same rule as generation), so the quote matches what is billed.
  const words = audio ? String(sc.voiceover).trim().split(/\s+/).length : 0;
  const wanted = audio ? Math.max(Number(sc.duration) || 0, Math.min(15, words / 2.3 + 1.2)) : sc.duration;
  const duration = billedDuration(model, wanted);
  const pps = (audio ? pricePerSecond(model, model.resolution, true) : model.pps) || model.pps || 0;
  return { duration, pps, usd: Math.round(duration * pps * 100) / 100, resolution: model.resolution, model: model.id };
}

const quoteCache = new Map();
/** Exact price from Revana's free quote endpoint, cached per (model,res,duration,ref). */
export async function revanaQuote(settings, { duration, resolution }) {
  const key = `${settings.videoModel}|${resolution}|${duration}`;
  const hit = quoteCache.get(key);
  if (hit && Date.now() - hit.at < 30 * 60 * 1000) return hit.q;
  const input = { prompt: 'quote', duration };
  if (resolution) input.resolution = resolution;
  const r = await fetch(`${REVANA}/generations/quote`, {
    method: 'POST', headers: { Authorization: `Bearer ${settings.videoApiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: settings.videoModel, input }),
  });
  if (!r.ok) return null;
  const q = await r.json();
  quoteCache.set(key, { at: Date.now(), q });
  return q;
}

/**
 * Full cost picture for a project under the current settings.
 * scope: 'pending' (clips still needed) | 'all' (regenerate everything) | array of scene numbers
 */
export async function estimateProject(project, settings, scope = 'pending') {
  const model = await activeModel(settings);
  const scenes = project.scenes || [];
  const target = scenes.filter(s => {
    if (Array.isArray(scope)) return scope.includes(s.n);
    if (scope === 'all') return true;
    return !(s.status === 'done' && s.clipPath);
  });
  const perScene = [];
  let total = 0, quotedTotal = 0, quotedOk = true;
  const withReference = settings.referenceMode !== 'none' && project.reference?.status === 'done';
  for (const sc of target) {
    const est = estimateScene(model, sc);
    let quoted = null;
    if (model && settings.videoApiKey) {
      const q = await revanaQuote(settings, { duration: est.duration, resolution: est.resolution }).catch(() => null);
      if (q?.quoted_usd != null) quoted = q.quoted_usd; else quotedOk = false;
    } else quotedOk = false;
    perScene.push({ n: sc.n, title: sc.title, ...est, quotedUsd: quoted });
    total += est.usd; quotedTotal += quoted ?? est.usd;
  }
  const spent = scenes.reduce((a, s) => a + (Number(s.costUsd) || 0), 0) + (project.ledger || []).filter(l => l.superseded).reduce((a, l) => a + (Number(l.costUsd) || 0), 0);
  let balance = null;
  if (settings.videoProvider === 'revana' && settings.videoApiKey) balance = await revanaBalance(settings.videoApiKey).catch(() => null);
  const expected = Math.round((quotedOk ? quotedTotal : total) * 100) / 100;
  return {
    provider: settings.videoProvider,
    model: model ? { id: model.id, label: model.label, resolution: model.resolution, pps: model.pps } : { id: settings.videoModel, label: settings.videoModel, resolution: settings.videoResolution, pps: null },
    mock: settings.videoProvider === 'mock',
    clipsNeeded: scenes.length,
    clipsDone: scenes.filter(s => s.status === 'done' && s.clipPath).length,
    clipsToGenerate: target.length,
    perScene,
    estimatedUsd: Math.round(total * 100) / 100,
    expectedUsd: expected,
    exactQuote: quotedOk && target.length > 0,
    referenceSurcharge: withReference, // some models bill extra for reference images; the quote above is for text-to-video
    expectedCredits: Math.round(expected * CREDITS_PER_USD),
    spentUsd: Math.round((project.videoCostUsd ?? spent) * 100) / 100,
    balanceUsd: balance?.available_usd ?? null,
    balanceAfterUsd: balance ? Math.round((balance.available_usd - expected) * 100) / 100 : null,
    enoughCredit: balance ? balance.available_usd >= expected : null,
  };
}
