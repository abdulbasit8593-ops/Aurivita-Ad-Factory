import { useEffect, useRef, useState, useCallback } from 'react';

async function req(url, opts = {}) {
  const { timeoutMs, ...o } = opts;
  const ctl = timeoutMs ? new AbortController() : null;
  const tm = ctl ? setTimeout(() => ctl.abort(), timeoutMs) : null;
  let r;
  try { r = await fetch(url, ctl ? { ...o, signal: ctl.signal } : o); }
  catch {
    if (ctl?.signal.aborted) throw new Error(`The app did not answer in ${Math.round(timeoutMs / 60000)} minutes, so nothing was sent. Reload the page and try again.`);
    throw new Error('Could not reach the Ad Factory server. Check that it is running (npm run dev), then reload.');
  } finally { if (tm) clearTimeout(tm); }
  const text = await r.text();
  let data; try { data = text ? JSON.parse(text) : null; } catch { data = { error: text }; }
  if (!r.ok) throw new Error(data?.error || `${r.status} ${r.statusText}`);
  return data;
}
const json = (method, body) => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}) });
const post = (url, body) => req(url, json('POST', body));
const form = (url, fd, timeoutMs = 180000) => req(url, { method: 'POST', body: fd, timeoutMs });

export const api = {
  info: () => req('/api/info'),
  settings: () => req('/api/settings'),
  saveSettings: (patch) => req('/api/settings', json('PUT', patch)),
  pingClaude: () => post('/api/claude/ping'),
  revana: () => req('/api/revana'),
  flowpilot: () => req('/api/flowpilot'),

  projects: () => req('/api/projects'),
  project: (id) => req(`/api/projects/${id}`),
  uploadScripts: (files, { autorun = false, name } = {}) => {
    const fd = new FormData(); for (const f of files) fd.append('briefs', f);
    fd.append('autorun', String(autorun)); if (name) fd.append('name', name);
    return form('/api/projects', fd);
  },
  pasteScript: (name, text, autorun = false) => req('/api/projects', { ...json('POST', { name, text, autorun }), timeoutMs: 120000 }),
  patchProject: (id, patch) => req(`/api/projects/${id}`, json('PATCH', patch)),
  deleteProject: (id) => req(`/api/projects/${id}`, { method: 'DELETE' }),
  replaceScript: (id, file) => { const fd = new FormData(); fd.append('brief', file); return form(`/api/projects/${id}/brief`, fd); },
  uploadReference: (id, file) => { const fd = new FormData(); fd.append('video', file); return form(`/api/projects/${id}/reference`, fd, 600000); },
  removeReference: (id) => req(`/api/projects/${id}/reference`, { method: 'DELETE' }),
  storyboard: (id) => req(`/api/projects/${id}/storyboard`),

  factory: (id) => req(`/api/projects/${id}/factory`),
  prepare: (id, resolution) => post(`/api/projects/${id}/factory/prepare`, { resolution }),
  requote: (id, resolution) => post(`/api/projects/${id}/factory/requote`, { resolution }),
  approve: (id) => post(`/api/projects/${id}/factory/approve`),
  makeStills: (id, body) => post(`/api/projects/${id}/factory/stills`, body),
  test: (id, seconds, resolution) => post(`/api/projects/${id}/factory/test`, { seconds, resolution }),
  pause: (id) => post(`/api/projects/${id}/pause`),
  resume: (id) => post(`/api/projects/${id}/resume`),

  reviews: (id) => req(`/api/projects/${id}/factory/reviews`),
  clips: (id) => req(`/api/projects/${id}/factory/clips`),
  adSpend: (id) => req(`/api/projects/${id}/spend`),
  addNote: (id, body) => post(`/api/projects/${id}/factory/notes`, body),
  updateNote: (id, nid, body) => req(`/api/projects/${id}/factory/notes/${nid}`, json('PATCH', body)),
  deleteNote: (id, nid, cut) => req(`/api/projects/${id}/factory/notes/${nid}?cut=${encodeURIComponent(cut)}`, { method: 'DELETE' }),
  planFix: (id, cut) => post(`/api/projects/${id}/factory/fix/plan`, { cut }),
  runFix: (id, cut) => post(`/api/projects/${id}/factory/fix/run`, { cut }),
  removeClips: (id, clips, restore = false) => post(`/api/projects/${id}/factory/clips/remove`, { clips, restore }),
  roughCut: (id) => post(`/api/projects/${id}/factory/rough-cut`),
  approveAd: (id) => post(`/api/projects/${id}/factory/approve-ad`),
  unapproveAd: (id) => post(`/api/projects/${id}/factory/unapprove-ad`),
  approveVersion: (id, cut, v) => post(`/api/projects/${id}/factory/versions/approve`, { cut, v }),

  productSheet: () => req('/api/product/sheet'),
  productAddPhotos: (files) => { const fd = new FormData(); for (const f of files) fd.append('photos', f); return form('/api/product/sheet/images', fd); },
  productFromVideo: (file, times) => { const fd = new FormData(); fd.append('video', file); fd.append('times', times); return form('/api/product/sheet/video', fd, 600000); },
  productRemoveShot: (file) => req(`/api/product/sheet/shot?file=${encodeURIComponent(file)}`, { method: 'DELETE' }),
  productUpdateShot: (patch) => req('/api/product/sheet/shot', json('PATCH', patch)),
  productRead: () => post('/api/product/sheet/read'),

  library: () => req('/api/library'),
  libraryUpload: (files, brand, note) => { const fd = new FormData(); for (const f of files) fd.append('videos', f); if (brand) fd.append('brand', brand); if (note) fd.append('note', note); return form('/api/library', fd, 600000); },
  libraryAnalyze: (id) => post(`/api/library/${id}/analyze`),
  libraryDistill: () => post('/api/library/distill'),
  libraryApplyToAll: (applyToAll) => req('/api/library', json('PATCH', { applyToAll })),
  libraryRemove: (id) => req(`/api/library/${id}`, { method: 'DELETE' }),

  memory: () => req('/api/memory'),
  memoryConsolidate: () => post('/api/memory/consolidate'),
  addRule: (text, scope = 'all') => post('/api/memory/rules', { text, scope }),
  updateRule: (id, patch) => req(`/api/memory/rules/${id}`, json('PATCH', patch)),
  deleteRule: (id) => req(`/api/memory/rules/${id}`, { method: 'DELETE' }),
  deleteObservation: (id) => req(`/api/memory/observations/${id}`, { method: 'DELETE' }),

  spend: () => req('/api/spend'),
};

/** Server-sent events: calls onEvent for every message; reconnects with back-off. */
export function useLive(onEvent) {
  const cb = useRef(onEvent); cb.current = onEvent;
  useEffect(() => {
    let es, closed = false, retry = 1000, dropped = false;
    const open = () => {
      es = new EventSource('/api/events');
      es.onmessage = (m) => { try { cb.current(JSON.parse(m.data)); } catch { /* not JSON */ } };
      es.onopen = () => { if (dropped) cb.current({ type: 'reconnected' }); dropped = false; retry = 1000; };
      es.onerror = () => { dropped = true; es.close(); if (!closed) setTimeout(open, retry = Math.min(retry * 2, 10000)); };
    };
    open();
    return () => { closed = true; es?.close(); };
  }, []);
}

/** Load data from the API; reload when `deps` change or reload() is called. */
export function useData(fn, deps = []) {
  const [state, set] = useState({ data: null, error: null, loading: true });
  const seq = useRef(0);
  const load = useCallback(async (quiet = false) => {
    const n = ++seq.current;
    if (!quiet) set(s => ({ ...s, loading: true }));
    try { const data = await fn(); if (n === seq.current) set({ data, error: null, loading: false }); }
    catch (e) { if (n === seq.current) set(s => ({ data: s.data, error: e.message, loading: false })); }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => { load(); }, [load]);
  return { ...state, reload: load };
}

export const fmtTime = (s) => { s = Math.round(Number(s) || 0); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
export const fmtSec = (s) => { const n = Math.round((Number(s) || 0) * 10) / 10; return `${n} s`; };
export const fmtUsd = (x) => (x == null ? '' : `$${(Math.round(Number(x) * 100) / 100).toFixed(2)}`);
export const fmtDate = (t) => (t ? new Date(t).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');
export const fmtClock = (t) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
