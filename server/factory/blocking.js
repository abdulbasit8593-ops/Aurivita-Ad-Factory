// Staging that stays put (added 2026-12-01 at the team's request). Each clip's shot list used to be written
// on its own, so two people talking face to face in one clip could be ten feet apart, or swapped left/right,
// in the next clip at the same place. Now one staging plan is made per ad, per location, from the whole script:
// where each person is, how far apart, standing or sitting, who faces whom, and what they hold. Every clip at that
// location (and every remake) follows it; a person only moves where the script says so.
import path from 'path';
import { fdir, claude, text, readJSON, writeJSON } from './util.js';

const str = { type: 'string' };
const SCHEMA = { type: 'object', additionalProperties: false, required: ['locations'], properties: { locations: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['location', 'staging', 'moves'], properties: {
  location: { ...str, description: 'the location id exactly as given' },
  staging: { ...str, description: '<= 70 words. Fixed positions for everyone at this location: who is on frame-left / frame-right, how many feet apart, standing or sitting (on what), who faces whom, what each holds. Concrete and physical.' },
  moves: { ...str, description: 'only the moves the script itself asks for, with the beat id ("B07: Dale stands up from the couch and steps to the window"); "" if nobody moves' },
} } } } };

const inflight = new Map();

/** The staging plan for this ad (made once, then reused by every clip and remake). */
export function stagingPlan(project, settings, script) {
  const file = path.join(fdir(project, 'plan'), 'staging.json');
  const have = readJSON(file); if (have?.locations) return Promise.resolve(have);
  if (inflight.has(file)) return inflight.get(file); // clips compile four at a time: make it once
  const job = (async () => {
    const cast = Object.fromEntries((script.cast || []).map(c => [c.id, c.name]));
    const byLoc = {};
    for (const b of script.beats || []) (byLoc[b.location] = byLoc[b.location] || []).push(b);
    const content = [text(`Characters: ${(script.cast || []).map(c => `${c.name} (${c.role || ''})`).join(', ')}\n\n${Object.entries(byLoc).map(([loc, bs]) => `LOCATION ${loc}:\n${bs.map(b => `${b.id}: ${b.visual} | speakers: ${[...new Set((b.lines || []).map(l => cast[l.speaker] || l.speaker))].join(', ') || 'none'}`).join('\n')}`).join('\n\n')}`),
      text('For every location, fix one staging that all clips there will keep, so the people never jump around between clips: same sides of frame, same distance, same posture and facing, unless the script itself moves them (list those moves). People talking to each other face each other at conversation distance (2-4 feet) unless the script says otherwise. 3D / macro / product-only locations: "no people".')];
    const r = await claude(settings, { system: 'You are the continuity supervisor on a vertical drama ad. You fix the blocking so it is consistent from clip to clip.', content, schema: SCHEMA, maxTokens: 6000 });
    writeJSON(file, r); return r;
  })().finally(() => inflight.delete(file));
  inflight.set(file, job);
  return job;
}

/** Staging text for the locations of one clip ("" if none). */
export function stagingFor(plan, script, clip) {
  if (!plan?.locations) return '';
  const locs = [...new Set((script.beats || []).filter(b => (clip.beats || []).includes(b.id)).map(b => b.location))];
  return plan.locations.filter(l => locs.includes(l.location) && l.staging && !/^no people/i.test(l.staging))
    .map(l => `Positions (keep exactly, the same as every other shot at this place): ${l.staging.replace(/\.$/, '')}.${l.moves ? ` Only these moves happen, where the script says: ${l.moves.replace(/\.$/, '')}.` : ''}`).join(' ');
}
