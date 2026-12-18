// The activity log: every member action (who, from their Cloudflare login), everything the tool does, and every
// error, in one append-only log (data/activity/YYYY-MM-DD.jsonl, kept 120 days). Only the admin can read it.
import fs from 'fs';
import path from 'path';
import { EventEmitter } from 'events';
import { DATA } from './store.js';

const DIR = path.join(DATA, 'activity');
const ACKS = path.join(DIR, 'seen-errors.json');
const KEEP_DAYS = 120;
export const activityEvents = new EventEmitter();
let seq = 0; let lastPrune = 0;

const dayOf = (t) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const fileOf = (day) => path.join(DIR, `${day}.jsonl`);

/** Record one entry. kind: 'action' (a member did it) | 'tool' (the tool did it) | 'visit'. level: info | warn | error. */
export function record(e) {
  try {
    fs.mkdirSync(DIR, { recursive: true });
    const t = e.t || Date.now();
    const entry = { id: `${t.toString(36)}${(seq++ % 1296).toString(36).padStart(2, '0')}`, t, kind: 'tool', level: 'info', category: 'general', who: 'system', ...e };
    if (entry.message && entry.message.length > 2000) entry.message = `${entry.message.slice(0, 2000)}…`;
    if (entry.details && typeof entry.details === 'string' && entry.details.length > 8000) entry.details = `${entry.details.slice(0, 8000)}…`;
    fs.appendFileSync(fileOf(dayOf(t)), `${JSON.stringify(entry)}\n`);
    activityEvents.emit('entry', entry);
    if (Date.now() - lastPrune > 6 * 3600e3) prune();
    return entry;
  } catch { return null; } // logging must never break the tool
}

function prune() {
  lastPrune = Date.now();
  try {
    const cutoff = dayOf(Date.now() - KEEP_DAYS * 86400e3);
    for (const f of fs.readdirSync(DIR)) if (/^\d{4}-\d{2}-\d{2}\.jsonl$/.test(f) && f.slice(0, 10) < cutoff) fs.rmSync(path.join(DIR, f), { force: true });
  } catch { /* ignore */ }
}

const days = () => { try { return fs.readdirSync(DIR).filter(f => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(f)).map(f => f.slice(0, 10)).sort().reverse(); } catch { return []; } };
function readDay(day) {
  try { return fs.readFileSync(fileOf(day), 'utf8').split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean); } catch { return []; }
}
const seenSet = () => { try { return new Set(JSON.parse(fs.readFileSync(ACKS, 'utf8')).ids || []); } catch { return new Set(); } };
export function markSeen(ids) {
  const s = seenSet(); for (const id of ids) s.add(id);
  fs.mkdirSync(DIR, { recursive: true }); fs.writeFileSync(ACKS, JSON.stringify({ ids: [...s].slice(-20000) }));
}

/** Newest first, filtered. view: all | actions | tool | errors. */
export function query({ from = 0, to = Infinity, who = '', view = 'all', category = '', projectId = '', q = '', limit = 300, before = Infinity } = {}) {
  const seen = seenSet(); const out = []; const needle = String(q || '').toLowerCase();
  const fromDay = from ? dayOf(from) : '0000'; const toDay = to === Infinity ? '9999' : dayOf(to);
  for (const day of days()) {
    if (day > toDay) continue; if (day < fromDay) break;
    const rows = readDay(day);
    for (let i = rows.length - 1; i >= 0; i--) {
      const e = rows[i];
      if (e.t < from || e.t > to || e.t >= before) continue;
      if (view === 'errors' && e.level !== 'error') continue;
      if (view === 'actions' && e.kind !== 'action' && e.kind !== 'visit') continue;
      if (view === 'tool' && e.kind !== 'tool') continue;
      if (who && e.who !== who) continue;
      if (category && e.category !== category) continue;
      if (projectId && e.projectId !== projectId) continue;
      if (needle && !`${e.message} ${e.who} ${e.projectName || ''} ${e.path || ''} ${e.details || ''}`.toLowerCase().includes(needle)) continue;
      out.push(e.level === 'error' ? { ...e, seen: seen.has(e.id) } : e);
      if (out.length >= limit) return out;
    }
  }
  return out;
}

/** Counts for the header and the nav badge. */
export function summary() {
  const now = Date.now(); const seen = seenSet();
  const today = readDay(dayOf(now)); const week = [];
  for (const day of days().slice(0, 8)) for (const e of readDay(day)) if (e.t > now - 7 * 86400e3) week.push(e);
  const errs = week.filter(e => e.level === 'error');
  return {
    actionsToday: today.filter(e => e.kind === 'action').length,
    toolToday: today.filter(e => e.kind === 'tool').length,
    errors24h: errs.filter(e => e.t > now - 86400e3).length,
    unseenErrors: errs.filter(e => !seen.has(e.id)).length,
    unseenIds: errs.filter(e => !seen.has(e.id)).map(e => e.id),
    members: [...new Set(week.filter(e => e.kind !== 'tool').map(e => e.who))].filter(w => w && w !== 'system'),
    categories: [...new Set(week.map(e => e.category))].sort(),
    projects: Object.values(Object.fromEntries(week.filter(e => e.projectId).map(e => [e.projectId, { id: e.projectId, name: e.projectName || e.projectId }]))),
    lastError: errs[0] ? errs.sort((a, b) => b.t - a.t)[0] : null,
  };
}

export /** What kind of tool activity a project log line is (for the Log page filters). */
function logCategory(msg) {
  const m = String(msg);
  if (/fix changes|review fix|regenerated from review|recast/i.test(m)) return 'revisions';
  if (/^s\d+[a-z]? (ready|failed|stalled|remaking|needs a remake)|\bQC \d+\/10/i.test(m)) return 'generation';
  if (/approv|quote/i.test(m)) return 'approval';
  if (/paus|resum|stopped before|balance/i.test(m)) return 'run control';
  if (/product (sheet|photo)|product shot/i.test(m)) return 'product';
  if (/script|re-?plan|stage 1|stage 2|stage 3|planning|renamed/i.test(m)) return 'planning';
  if (/stage|wave|clip|still|voice|generat|qc|rough cut|remak|preview|s\d+ (ready|failed|stalled)/i.test(m)) return 'generation';
  return 'production';
}


/** First run: bring in the history the projects already logged, so the log isn't empty. */
export function backfill(projects) {
  if (days().length) return 0;
  const rows = [];
  for (const p of projects) for (const l of p.log || []) rows.push({ t: l.t, kind: 'tool', level: l.level === 'error' ? 'error' : l.level === 'warn' ? 'warn' : 'info', category: logCategory(l.msg), who: 'system', projectId: p.id, projectName: p.customTitle || p.meta?.title || p.name, message: l.msg, imported: true });
  rows.sort((a, b) => a.t - b.t);
  fs.mkdirSync(DIR, { recursive: true });
  const byDay = {};
  rows.forEach((r, i) => { r.id = `${r.t.toString(36)}b${i.toString(36)}`; (byDay[dayOf(r.t)] = byDay[dayOf(r.t)] || []).push(JSON.stringify(r)); });
  for (const [day, lines] of Object.entries(byDay)) fs.appendFileSync(fileOf(day), `${lines.join('\n')}\n`);
  // history errors count as already seen; only new ones raise the badge
  markSeen(rows.filter(r => r.level === 'error').map(r => r.id));
  return rows.length;
}
