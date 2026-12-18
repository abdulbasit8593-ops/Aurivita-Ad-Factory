import React, { useEffect, useMemo, useRef, useState } from 'react';
import { api, useData, fmtTime, fmtUsd, fmtDate, plural } from '../../api.js';
import { usePulse, useApp, href } from '../../App.jsx';
import { Status, Gel, Button, Empty, Loading, ErrorBox, Seg, useFeedback, useAction } from '../../ui.jsx';
import { KeyNote } from './Production.jsx';
import './production.css';

/* ---------------------------------------------------------------- words */
const tidy = (s) => String(s ?? '').replace(/\s+·\s+/g, ', ').trim();
const firstUp = (s) => { const x = tidy(s); return x ? x[0].toUpperCase() + x.slice(1) : ''; };
const rate = (x) => `$${(Number(x) || 0).toFixed(3)}`;
const clip80 = (s) => { const x = tidy(s); return x.length > 80 ? `${x.slice(0, 79).trim()}…` : x; };
const segIndex = (tl, t) => { const i = tl.findIndex(s => t >= s.start - 0.001 && t < s.start + s.duration); return i >= 0 ? i : (t <= 0 ? 0 : tl.length - 1); };
const cleanResolution = (s) => tidy(s).replace(/^(edit|regenerate|recast|remove_clip|speed|overlay|restore_take|cannot|none):\s*/, '');

/* colours of the timeline: the act each clip belongs to (tokens --act-0 to --act-3) */
const ACT = { hook: '0', drama: '1', other: '1', product: '2', offer: '2', mechanism_problem: '2', mechanism_fix: '2', montage: '3' };
const ACT_NAME = { 0: 'Hook', 1: 'Story', 2: 'Product and offer', 3: 'Results' };
const VERSION = { review: ['waiting', 'In review'], approved: ['done', 'Approved'], superseded: ['planned', 'Replaced'] };
const ACTION = {
  edit: 'Trim or mute in the edit', remove_clip: 'Remove the clip from the cut', speed: 'Change the speed', overlay: 'Text card',
  restore_take: 'Put back an earlier take', regenerate: 'Remake the clip', recast: 'New reference still, then remake', cannot: 'Cannot be done here',
};
const FREE = new Set(['edit', 'remove_clip', 'speed', 'overlay', 'restore_take']);

/** Cuts in a stable order: the full ad, hook variants, tests, then cuts kept from a previous plan. */
function orderCuts(rv) {
  if (!rv || typeof rv !== 'object') return [];
  const rank = (r) => (r.archived ? 10 : 0) + (r.kind === 'full' ? 0 : r.kind === 'hook' ? 1 : r.kind === 'test' ? 2 : 3);
  return Object.entries(rv)
    .filter(([, r]) => r && Array.isArray(r.versions) && r.versions.length)
    .map(([key, r]) => ({ key, r, label: tidy(r.label) || key }))
    .sort((a, b) => rank(a.r) - rank(b.r) || a.key.localeCompare(b.key, undefined, { numeric: true }));
}
const firstCut = (cuts) => (cuts.find(c => !c.r.archived && c.r.versions[c.r.versions.length - 1].status === 'review') || cuts.find(c => !c.r.archived) || cuts[0])?.key;

/* ---------------------------------------------------------------- the tab */
export default function Review({ id, project }) {
  const pulse = usePulse(id);
  const { data: rv, error, loading, reload } = useData(() => api.reviews(id), [id]);
  // clip kinds and product flags for the timeline colours (they only change with a new plan)
  const facts = useData(() => api.factory(id), [id]);
  useEffect(() => { if (pulse) reload(true); }, [pulse]); // eslint-disable-line react-hooks/exhaustive-deps
  const cuts = useMemo(() => orderCuts(rv), [rv]);

  if (!rv) {
    if (loading) return <Loading label="Loading the cuts" />;
    return (
      <div className="stack">
        <ErrorBox error={`Could not load the cuts: ${error || 'the server sent nothing back'}`} />
        <div><Button onClick={() => reload()}>Try again</Button></div>
      </div>
    );
  }
  return (
    <div className="stack" style={{ '--gap': '40px' }}>
      {cuts.length ? <Desk id={id} cuts={cuts} facts={facts.data} reload={reload} stale={error} /> : <NoCuts id={id} project={project} />}
      <ClipList id={id} pulse={pulse} />
    </div>
  );
}

/* ---------------------------------------------------------------- every clip, every take (2026-12-11) */
// The user: "a list of each of the clip ... as they are getting done at the moment they are being done arranged
// according to the timeline ... add notes ... if there are multiple versions of the same clip then we can see them".
const WAITING = { generating: 'Being made now', checking: 'Made, being checked', remaking: 'Being remade', failed: 'Not made: it is tried again on Resume', held: 'Held for a fix', retry: 'Waiting to be tried again', waiting: 'Not made yet', planned: 'Not made yet' };
function ClipList({ id, pulse }) {
  const { data, reload } = useData(() => api.clips(id), [id]);
  useEffect(() => { if (pulse) reload(true); }, [pulse]); // eslint-disable-line react-hooks/exhaustive-deps
  const clips = data?.clips || [];
  if (!clips.length) return null;
  const made = clips.filter(c => c.takes.some(t => t.used)).length;
  const extra = clips.reduce((a, c) => a + Math.max(0, c.takes.length - 1), 0);
  return (
    <section aria-labelledby="clip-list-title">
      <h2 className="section-title" id="clip-list-title">Every clip, in timeline order</h2>
      <p className="muted" style={{ maxWidth: 820 }}>
        {made} of {clips.length} clips made{extra ? `, plus ${plural(extra, 'other take')}` : ''}. Each clip shows up here the moment it is made. Earlier takes, remakes and replacement shots sit beside the take used in the cut. A note on a clip lands at that clip in the full ad, so the fix plan picks it up.
      </p>
      <div className="clip-list">{clips.map(c => <ClipItem key={c.id} c={c} id={id} reload={reload} />)}</div>
    </section>
  );
}

function ClipItem({ c, id, reload }) {
  const [busy, run] = useAction();
  const [sel, setSel] = useState(null);
  const [text, setText] = useState('');
  const take = c.takes.find(t => t.key === sel) || c.takes[0] || null;
  const hookName = c.hook ? `Hook ${String(c.hook).replace(/^H/, '')}` : null;
  const after = (x) => { reload(true); return x; };
  return (
    <article className={`clip-item${take ? '' : ' is-waiting'}`} id={`rv-${c.id}`}>
      <div className="clip-player">
        {take ? <video key={take.url} src={take.url} controls preload="metadata" playsInline /> : <span>{WAITING[c.status] || 'Not made yet'}</span>}
      </div>
      <div style={{ minWidth: 0 }}>
        <div className="clip-item-head">
          <span className="row-id num">{c.n}. {c.id}</span>
          <span className="clip-item-title">{c.title}</span>
          {hookName ? <span className="tag tag-hook">{hookName}</span> : null}
          {c.product ? <span className="tag"><Gel />Product</span> : null}
        </div>
        <div className="clip-item-meta num">
          <Status s={c.status} />
          {c.qc?.score != null ? <span>QC <b>{c.qc.score}/10</b></span> : null}
          {c.at ? <span>at <b>{fmtTime(c.at.start)}</b> in the full ad</span> : null}
          <span>{c.planned} s planned</span>
          {c.takes.length > 1 ? <span>{plural(c.takes.length, 'take')}</span> : null}
        </div>
        {c.summary ? <p className="muted prose" style={{ margin: '10px 0 0' }}>{c.summary}</p> : null}
        {c.takes.length > 1 ? (
          <div className="take-pills" role="group" aria-label={`Takes of ${c.id}`}>
            {c.takes.map(t => <button key={t.key} type="button" className="take-pill" aria-pressed={take?.key === t.key} onClick={() => setSel(t.key)}>{t.label}</button>)}
          </div>
        ) : null}
        {c.qc?.summary ? (
          <details style={{ marginTop: 10 }}>
            <summary className="small muted" style={{ cursor: 'pointer' }}>What the check said</summary>
            <p className="small muted prose" style={{ margin: '6px 0 0' }}>{c.qc.summary}</p>
          </details>
        ) : null}
        <div className="clip-notes">
          {c.notes.map(n => (
            <div key={n.id} className={`clip-note${n.status !== 'open' ? ' is-done' : ''}`}>
              {n.text}
              <div className="clip-note-meta">
                {n.take ? <span>On: {n.take}</span> : null}
                <span>{n.status === 'open' ? 'Open' : 'Done'}</span>
                {n.pending ? <span>Waits for the first full cut</span> : null}
                <button type="button" className="btn btn-sm" onClick={() => run(`del-${n.id}`, () => api.deleteNote(id, n.id, n.cut || ''), 'Note removed').then(after)}>Remove</button>
              </div>
            </div>
          ))}
          {take ? (
            <>
              <label className="sr-only" htmlFor={`note-${c.id}`}>A note on {c.id}</label>
              <textarea id={`note-${c.id}`} className="textarea" rows={2} placeholder="A note on this clip: what should change?" value={text} onChange={e => setText(e.target.value)} />
              <div>
                <Button busy={busy === 'add'} disabled={!text.trim()} onClick={() => run('add', () => api.addNote(id, { clip: c.id, take: c.takes.length > 1 ? take.label : null, text: text.trim() }), 'Note added').then(r => { if (r) setText(''); return after(r); })}>Add the note</Button>
              </div>
            </>
          ) : null}
        </div>
      </div>
    </article>
  );
}

function NoCuts({ id, project }) {
  const s = project?.factory?.status;
  const next = s === 'awaiting_approval'
    ? 'Approve the quote in the Production tab to start it, or make a 10 second test first; the test shows here too.'
    : ['running', 'resuming', 'paused', 'needs_balance', 'testing'].includes(s)
      ? 'The ad is being made now. Follow it in the Production tab.'
      : 'Plan the ad and approve its quote in the Production tab to start it.';
  return (
    <Empty title="Nothing to review yet" actions={<a className="btn" href={href.ad(id, 'production')}>Open the Production tab</a>}>
      The first full cut appears here after generation. {next}
    </Empty>
  );
}

/* ---------------------------------------------------------------- one cut: player, timeline, notes, fix */
function Desk({ id, cuts, facts, reload, stale }) {
  const { settings } = useApp();
  const { confirm } = useFeedback();
  const [busy, run] = useAction();
  const vref = useRef(null);
  const [cutKey, setCutKey] = useState(() => firstCut(cuts));
  const [vsel, setVsel] = useState(null); // null = always the latest version
  const [t, setT] = useState(0);
  const [draft, setDraft] = useState(null); // { v, t, whole, text }
  const [editing, setEditing] = useState(null); // { id, text }

  const cut = cuts.find(c => c.key === cutKey) || cuts.find(c => c.key === firstCut(cuts)) || cuts[0];
  const r = cut.r;
  const versions = r.versions;
  const latest = versions[versions.length - 1];
  const version = versions.find(v => v.v === vsel) || latest;
  const isLatest = version.v === latest.v;
  useEffect(() => { setT(0); }, [version.url]);

  const clipFacts = useMemo(() => Object.fromEntries((facts?.clips || []).map(c => [c.id, c])), [facts]);
  const firstMain = useMemo(() => (facts?.clips || []).find(c => !c.hook || c.hook === 'H1') || null, [facts]);
  const noteIndex = useMemo(() => { const m = {}; for (const c of cuts) for (const n of c.r.notes || []) m[n.id] = { n, c }; return m; }, [cuts]);
  const stillNames = useMemo(() => Object.fromEntries((facts?.stills || []).map(s => [s.id, s.label])), [facts]);

  const tl = version.timeline?.length ? version.timeline : [{ clip: (r.clipIds || [])[0] || cut.key, start: 0, duration: Number(version.duration) || 1 }];
  const total = Math.max(Number(version.duration) || 0, ...tl.map(s => s.start + s.duration), 1);
  const si = segIndex(tl, t);
  const titleOf = (cid) => tidy(r.titles?.[cid]) || tidy(cuts.map(c => c.r.titles?.[cid]).find(Boolean)) || cid;
  const factOf = (cid) => clipFacts[cid] || (/^test/.test(cid) ? firstMain : null);
  const actOf = (cid) => ACT[factOf(cid)?.kind] ?? '1';
  const productOf = (cid) => !!factOf(cid)?.product;
  const segName = (cid, ver = version) => { const i = (ver.timeline || []).findIndex(s => s.clip === cid); return i >= 0 ? `Seg ${i + 1}: ${titleOf(cid)}` : titleOf(cid); };
  const noteWhere = (n) => (n.whole ? 'The whole ad' : n.clip ? segName(n.clip, versions.find(v => v.v === n.v) || version) : '');
  const noteName = (n) => (n.whole ? 'the note on the whole ad' : `the note at ${fmtTime(n.t)}`);

  const notes = r.notes || [];
  const fix = r.fix || null;
  const plan = r.fixPlan || null;
  const fixing = fix?.status === 'running';
  const fixingIds = new Set(fixing ? (fix.noteIds || plan?.notes || []) : []);
  const order = (a, b) => (a.whole ? -1 : (a.t ?? -1)) - (b.whole ? -1 : (b.t ?? -1));
  const open = notes.filter(n => n.status === 'open').sort(order);
  const closed = notes.filter(n => n.status !== 'open').sort((a, b) => (b.resolvedIn || 0) - (a.resolvedIn || 0) || order(a, b));
  const pins = notes.filter(n => !n.whole && n.t != null && (n.v === version.v || n.status === 'open'));

  // one fix covers the full ad and every hook variant together; a test cut is fixed on its own
  const adCuts = cuts.filter(c => !c.r.archived && c.r.kind !== 'test');
  const group = r.archived || r.kind === 'test' ? [cut] : adCuts;
  const elsewhere = group.filter(c => c.key !== cut.key).map(c => ({ c, n: (c.r.notes || []).filter(n => n.status === 'open').length })).filter(x => x.n);
  const openTotal = open.length + elsewhere.reduce((a, x) => a + x.n, 0);
  const anyFixing = cuts.some(c => c.r.fix?.status === 'running');
  const fullCut = adCuts.find(c => c.r.kind === 'full');
  const adApproved = !!fullCut && adCuts.every(c => c.r.versions[c.r.versions.length - 1].status === 'approved');
  const openInAd = adCuts.reduce((a, c) => a + (c.r.notes || []).filter(n => n.status === 'open').length, 0);
  const keys = settings ? { revana: !!settings.hasRevanaKey, claude: !!settings.hasClaudeKey } : null;
  const keysOk = !keys || (keys.revana && keys.claude);
  const canNote = !r.archived && isLatest && version.status !== 'approved';
  const vs = version.status === 'superseded' ? ['planned', `Replaced by version ${latest.v}`] : VERSION[version.status] || ['waiting', 'In review'];

  /* ---- actions */
  const after = (x) => { reload(true); return x; };
  const seek = (x) => {
    const to = Math.max(0, Math.min(total - 0.05, Number(x) || 0));
    if (vref.current) vref.current.currentTime = to;
    setT(to);
  };
  const pick = (k) => { setCutKey(k); setVsel(null); setDraft(null); setEditing(null); };
  const pickVersion = (v) => { setVsel(v === latest.v ? null : v); setDraft(null); setEditing(null); };
  const startNote = () => {
    const el = vref.current; if (el && !el.paused) el.pause();
    setDraft({ v: version.v, t: el ? el.currentTime : t, whole: false, text: '' }); setEditing(null);
  };
  const startWhole = () => { setDraft({ v: version.v, t: null, whole: true, text: '' }); setEditing(null); };
  const saveNote = async () => {
    if (!draft?.text.trim()) return;
    const ok = await run('note', () => api.addNote(id, { cut: cut.key, v: draft.v, t: draft.whole ? null : draft.t, whole: draft.whole, text: draft.text.trim() }), 'Note saved.');
    if (ok) { setDraft(null); reload(true); }
  };
  const saveEdit = async () => {
    if (!editing?.text.trim()) return;
    const ok = await run(`edit-${editing.id}`, () => api.updateNote(id, editing.id, { cut: cut.key, text: editing.text.trim() }), 'Note saved.');
    if (ok) { setEditing(null); reload(true); }
  };
  const setStatus = (n, status) => run(`st-${n.id}`, () => api.updateNote(id, n.id, { cut: cut.key, status }), status === 'resolved' ? 'Marked done.' : 'Note reopened.').then(after);
  const remove = async (n) => {
    const ok = await confirm({ title: 'Delete this note?', body: `"${clip80(n.text)}" is removed for good.`, confirm: 'Delete the note', danger: true });
    if (ok) run(`del-${n.id}`, () => api.deleteNote(id, n.id, cut.key), 'Note deleted.').then(after);
  };
  const planFix = () => run('plan', () => api.planFix(id, cut.key), (res) => res?.waiting || `Planned ${plural(res?.items?.length || 0, 'change')}. Check them, then make the changes.`).then(after);
  const remakes = plan?.regenerate?.length || 0;
  const recasts = plan ? plan.items.filter(i => i.action === 'recast').length : 0;
  const freeN = plan ? plan.items.filter(i => FREE.has(i.action)).length : 0;
  const runFix = async () => {
    const paid = [remakes ? `remakes ${plural(remakes, 'clip')} at ${plan.resolution}` : null, recasts ? `makes ${plural(recasts, 'new reference still')}` : null].filter(Boolean).join(' and ');
    const free = !freeN ? '' : freeN === 1 ? ' The free change costs nothing.' : ` The ${freeN} free changes cost nothing.`;
    const many = (plan.cuts || []).length > 1;
    const ok = await confirm({
      title: 'Make these changes?',
      body: paid
        ? `This ${paid} on Revana, about ${fmtUsd(plan.cost)}.${free} The new version${many ? 's appear' : ' appears'} here when ready; you can leave this page.`
        : `These are free edits: nothing is generated or charged. The new version${many ? 's appear' : ' appears'} here in a few minutes.`,
      confirm: 'Make these changes',
    });
    if (!ok) return;
    await run('fix', () => api.runFix(id, cut.key), 'Making the changes. The new version appears here when it is ready.');
    reload(true);
  };
  const approveVersion = async () => {
    const ok = await confirm({
      title: `Approve version ${version.v} of ${cut.label}?`,
      body: open.length ? `${plural(open.length, 'note')} on this cut ${open.length === 1 ? 'is' : 'are'} still open.` : `Version ${version.v} is marked approved. Move it back to review if something still has to change.`,
      confirm: `Approve version ${version.v}`,
    });
    if (ok) run('version', () => api.approveVersion(id, cut.key, version.v), `Version ${version.v} approved.`).then(after);
  };
  const approveAd = async () => {
    const ok = await confirm({
      title: 'Approve the whole ad?',
      body: `This approves the latest version of ${adCuts.map(c => c.label).join(', ')} and marks the ad ready to launch.${openInAd ? ` ${plural(openInAd, 'note')} ${openInAd === 1 ? 'is' : 'are'} still open.` : ''}`,
      confirm: 'Approve the ad',
    });
    if (ok) run('ad', () => api.approveAd(id), 'The ad is approved and ready to launch.').then(after);
  };
  const unapprove = () => run('unapprove', () => api.unapproveAd(id), 'Moved back to review.').then(after);

  /* ---- pieces */
  const approveButtons = adApproved ? (
    <>
      <Status s="done">The ad is approved</Status>
      <Button variant="quiet" onClick={unapprove} busy={busy === 'unapprove'} disabled={!!busy}>Move back to review</Button>
    </>
  ) : (
    <>
      {isLatest && !r.archived && version.status === 'approved'
        ? <Button variant="quiet" onClick={unapprove} busy={busy === 'unapprove'} disabled={!!busy}>Move back to review</Button> : null}
      {isLatest && !r.archived && version.status !== 'approved'
        ? <Button onClick={approveVersion} busy={busy === 'version'} disabled={!!busy || fixing}>Approve version {version.v}</Button> : null}
      {fullCut
        ? <Button variant={openInAd || anyFixing ? undefined : 'primary'} onClick={approveAd} busy={busy === 'ad'} disabled={!!busy || anyFixing}>Approve the whole ad</Button> : null}
    </>
  );

  let why = null;
  if (r.archived) why = <p>This cut is from the previous plan. It stays here to compare; notes and fixes go on the cuts of the current plan.</p>;
  else if (!isLatest) why = <><p>You are watching version {version.v}. Notes and fixes go on version {latest.v}, the latest.</p><Button size="sm" onClick={() => pickVersion(latest.v)}>Watch version {latest.v}</Button></>;
  else if (version.status === 'approved') why = <p>Version {version.v} is approved. To change something, move it back to review first.</p>;

  const renderNote = (n) => {
    const beingFixed = fixingIds.has(n.id);
    const [s, word] = beingFixed ? ['working', 'Being fixed'] : n.status === 'open' ? ['waiting', 'Open'] : ['done', 'Done'];
    const isEditing = editing?.id === n.id;
    const lock = beingFixed || !!busy;
    const name = noteName(n);
    return (
      <li key={n.id} className={`row rv-note${n.status === 'open' ? '' : ' is-done'}`}>
        <div>
          {n.whole
            ? <span className="rv-whole">Whole ad</span>
            : <button type="button" className="rv-time num" onClick={() => seek(n.t)} aria-label={`Play from ${fmtTime(n.t)}`}>{fmtTime(n.t)}</button>}
        </div>
        <div className="rv-note-main">
          <div className="rv-note-head">{n.whole ? null : <span>{noteWhere(n)}</span>}<Status s={s}>{word}</Status></div>
          {isEditing ? (
            <form className="stack rv-note-edit" onSubmit={(e) => { e.preventDefault(); saveEdit(); }}>
              <label className="sr-only" htmlFor={`rv-edit-${n.id}`}>Change {name}</label>
              <textarea
                id={`rv-edit-${n.id}`} className="textarea" rows={3} value={editing.text} autoFocus
                onChange={(e) => setEditing({ id: n.id, text: e.target.value })}
                onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); saveEdit(); } else if (e.key === 'Escape') { e.preventDefault(); setEditing(null); } }}
              />
              <div className="cluster">
                <Button type="submit" size="sm" variant="primary" busy={busy === `edit-${n.id}`} disabled={!editing.text.trim() || (!!busy && busy !== `edit-${n.id}`)}>Save</Button>
                <Button size="sm" variant="quiet" onClick={() => setEditing(null)}>Cancel</Button>
              </div>
            </form>
          ) : <p className="rv-note-text">{n.text}</p>}
          {n.v !== version.v ? <p className="rv-note-sub">Left on version {n.v}</p> : null}
          {n.status !== 'open'
            ? <p className="rv-note-sub">{n.resolution ? `Done in version ${n.resolvedIn}: ${cleanResolution(n.resolution)}` : 'Marked done.'}</p> : null}
          {n.status === 'open' && n.lastAttempt && !beingFixed
            ? <p className="rv-note-sub is-retry">Tried in version {n.lastAttempt.v} and not fixed yet: {n.lastAttempt.reason}. Plan the fix again to retry.</p> : null}
          {!isEditing && !r.archived ? (
            <div className="rv-note-actions">
              <Button size="sm" variant="quiet" onClick={() => setEditing({ id: n.id, text: n.text })} disabled={lock} aria-label={`Edit ${name}`}>Edit</Button>
              {n.status === 'open'
                ? <Button size="sm" variant="quiet" onClick={() => setStatus(n, 'resolved')} busy={busy === `st-${n.id}`} disabled={lock} aria-label={`Mark ${name} done`}>Mark done</Button>
                : <Button size="sm" variant="quiet" onClick={() => setStatus(n, 'open')} busy={busy === `st-${n.id}`} disabled={lock} aria-label={`Reopen ${name}`}>Reopen</Button>}
              <Button size="sm" variant="quiet-danger" onClick={() => remove(n)} busy={busy === `del-${n.id}`} disabled={lock} aria-label={`Delete ${name}`}>Delete</Button>
            </div>
          ) : null}
        </div>
      </li>
    );
  };

  return (
    <div className="rv">
      {stale ? <p className="pr-stale" role="status">Could not refresh: {stale}</p> : null}

      <div className="rv-bar">
        <div className="rv-pick">
          <h2 className={cuts.length > 1 ? 'sr-only' : 'rv-cut'}>{cut.label}</h2>
          {cuts.length > 1 ? <Seg label="Cut" options={cuts.map(c => ({ value: c.key, label: c.label }))} value={cut.key} onChange={pick} /> : null}
          {versions.length > 1 ? (
            <label className="rv-version">
              <span className="sr-only">Version</span>
              <select className="select" value={version.v} onChange={(e) => pickVersion(Number(e.target.value))}>
                {[...versions].reverse().map(v => <option key={v.v} value={v.v}>Version {v.v}{VERSION[v.status] ? `, ${VERSION[v.status][1].toLowerCase()}` : ''}</option>)}
              </select>
            </label>
          ) : <span className="muted small">Version {version.v}</span>}
          <Status s={vs[0]}>{vs[1]}</Status>
          {version.createdAt ? <span className="faint small">Made {fmtDate(version.createdAt)}</span> : null}
        </div>
        <div className="page-actions">{approveButtons}</div>
      </div>

      <div className="rv-stage">
        <div className="player rv-player">
          {version.url ? (
            <video
              ref={vref} key={version.url} src={version.url} controls playsInline preload="metadata"
              aria-label={`${cut.label}, version ${version.v}`}
              onTimeUpdate={(e) => setT(e.currentTarget.currentTime)}
              onSeeked={(e) => setT(e.currentTarget.currentTime)}
            />
          ) : <div className="rv-player-missing">The video file of version {version.v} is missing on this computer.</div>}
        </div>

        <div className="rv-timeline">
          <Timeline tl={tl} total={total} t={t} si={si} titleOf={titleOf} actOf={actOf} productOf={productOf} pins={pins} onSeek={seek} />
        </div>

        <aside className="rv-side" aria-labelledby="rv-notes-title">
          <div>
            <p className="rv-pos"><span className="rv-pos-t">{fmtTime(t)}</span><span className="muted">of <span className="num">{fmtTime(total)}</span></span></p>
            <p className="rv-pos-seg">
              <span>Seg {si + 1} of {tl.length}: {titleOf(tl[si].clip)}</span>
              {productOf(tl[si].clip) ? <Gel title="This clip shows the product" /> : null}
            </p>
          </div>

          {canNote ? (draft ? (
            <NoteForm
              where={draft.whole ? 'Note for the whole ad' : `Note at ${fmtTime(draft.t)}, in ${segName(tl[segIndex(tl, draft.t)].clip)}`}
              text={draft.text}
              onChange={(text) => setDraft({ ...draft, text })}
              onSave={saveNote}
              onCancel={() => setDraft(null)}
              saving={busy === 'note'}
              blocked={!!busy && busy !== 'note'}
            />
          ) : (
            <div className="cluster">
              <Button onClick={startNote}>Add a note at <span className="num">{fmtTime(t)}</span></Button>
              <Button variant="quiet" onClick={startWhole}>Note for the whole ad</Button>
            </div>
          )) : <div className="rv-why">{why}</div>}

          <div className="rv-notes-head">
            <h2 className="section-title" id="rv-notes-title">Notes</h2>
            <span className="muted small">{open.length} open, {closed.length} done</span>
          </div>
          {notes.length
            ? <ol className="rows pr-list rv-notes">{[...open, ...closed].map(renderNote)}</ol>
            : <p className="rv-why">{canNote ? 'No notes yet. Pause where something should change and add a note.' : 'No notes on this cut.'}</p>}
        </aside>
      </div>

      <section className="section" aria-labelledby="rv-fix-title">
        <div className="section-head">
          <h2 className="section-title" id="rv-fix-title">Changes from the notes</h2>
        </div>
        <FixArea
          {...{ r, cut, cuts, plan, fix, fixing, anyFixing, latest, open, elsewhere, openTotal, keys, keysOk, busy, planFix, runFix, remakes, recasts, noteIndex, noteName, segName, stillNames }}
        />
      </section>
    </div>
  );
}

function NoteForm({ where, text, onChange, onSave, onCancel, saving, blocked }) {
  const ref = useRef(null);
  useEffect(() => { ref.current?.focus(); }, []);
  return (
    <form className="stack rv-form" onSubmit={(e) => { e.preventDefault(); onSave(); }}>
      <label className="field-label" htmlFor="rv-note-text">{where}</label>
      <textarea
        id="rv-note-text" ref={ref} className="textarea" rows={3} value={text} placeholder="What should change here?"
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); onSave(); } else if (e.key === 'Escape') { e.preventDefault(); onCancel(); } }}
      />
      <div className="cluster">
        <Button type="submit" variant="primary" busy={saving} disabled={!text.trim() || blocked}>Save the note</Button>
        <Button variant="quiet" onClick={onCancel}>Cancel</Button>
        <span className="pr-help">Ctrl+Enter saves, Esc cancels</span>
      </div>
    </form>
  );
}

/* ---------------------------------------------------------------- the cut drawn to scale */
function ticksFor(total) {
  const step = total <= 30 ? 5 : total <= 75 ? 10 : total <= 200 ? 30 : total <= 600 ? 60 : 120;
  const out = [];
  for (let x = 0; x < total - step * 0.35; x += step) out.push(x);
  return out;
}

function Timeline({ tl, total, t, si, titleOf, actOf, productOf, pins, onSeek }) {
  const track = useRef(null);
  const btns = useRef([]);
  const [width, setWidth] = useState(0);
  const [rover, setRover] = useState(null); // the segment that holds the one tab stop while focus is inside
  useEffect(() => {
    const el = track.current; if (!el) return undefined;
    setWidth(el.getBoundingClientRect().width);
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(([e]) => setWidth(e.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const pct = (x) => `${(Math.max(0, Math.min(total, x)) / total) * 100}%`;
  const stop = Math.min(rover ?? si, tl.length - 1);
  const move = (i) => { const k = Math.max(0, Math.min(tl.length - 1, i)); setRover(k); btns.current[k]?.focus(); };
  const onKey = (e) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') { e.preventDefault(); move(stop + 1); }
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') { e.preventDefault(); move(stop - 1); }
    else if (e.key === 'Home') { e.preventDefault(); move(0); }
    else if (e.key === 'End') { e.preventDefault(); move(tl.length - 1); }
  };
  const acts = [...new Set(tl.map(s => actOf(s.clip)))].sort();
  const anyProduct = tl.some(s => productOf(s.clip));

  return (
    <div className="strip rv-strip">
      <div className="strip-lane">
        <span className="strip-label" id="rv-lane-clips">Clips</span>
        <div
          className="rv-track" ref={track} role="group" aria-labelledby="rv-lane-clips" aria-describedby="rv-track-help" onKeyDown={onKey}
          onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setRover(null); }}
        >
          {tl.map((s, i) => {
            const title = titleOf(s.clip);
            const prod = productOf(s.clip);
            const wide = (s.duration / total) * width >= 64;
            return (
              <button
                key={`${s.clip}-${i}`} type="button" ref={(el) => { btns.current[i] = el; }}
                className={`strip-seg${i === si ? ' is-now' : ''}`} data-act={actOf(s.clip)}
                style={{ left: pct(s.start), width: `calc(${pct(s.duration)} - 2px)` }}
                tabIndex={i === stop ? 0 : -1}
                aria-current={i === si ? 'true' : undefined}
                aria-label={`Seg ${i + 1}: ${title}, ${fmtTime(s.start)} to ${fmtTime(s.start + s.duration)}${prod ? ', shows the product' : ''}`}
                title={`Seg ${i + 1}: ${title}`}
                onFocus={() => setRover(i)}
                onClick={(e) => {
                  if (e.detail === 0) { onSeek(s.start + 0.01); return; } // keyboard: from the start of the clip
                  const b = e.currentTarget.getBoundingClientRect();
                  onSeek(s.start + Math.max(0, Math.min(1, (e.clientX - b.left) / (b.width || 1))) * s.duration);
                }}
              >
                {wide ? <span className="rv-seg-title" aria-hidden="true">{title}</span> : null}
                {prod ? <i className="gel" aria-hidden="true" /> : null}
              </button>
            );
          })}
          <span className="rv-playhead" style={{ left: pct(t) }} aria-hidden="true" />
        </div>
      </div>
      {pins.length ? (
        <div className="strip-lane">
          <span className="strip-label" id="rv-lane-notes">Notes</span>
          <div className="rv-pins" role="group" aria-labelledby="rv-lane-notes">
            {pins.map(n => (
              <button
                key={n.id} type="button" className={`rv-pin${n.status === 'open' ? '' : ' is-done'}`} style={{ left: pct(n.t) }}
                aria-label={`Note at ${fmtTime(n.t)}${n.status === 'open' ? '' : ', done'}: ${clip80(n.text)}`} title={`${fmtTime(n.t)}: ${clip80(n.text)}`}
                onClick={() => onSeek(n.t)}
              />
            ))}
          </div>
        </div>
      ) : null}
      <div className="strip-scale" aria-hidden="true">
        <span />
        <div className="strip-ticks">{ticksFor(total).map(x => <span key={x} style={{ left: pct(x) }}>{fmtTime(x)}</span>)}</div>
      </div>
      <div className="legend rv-legend">
        {acts.map(a => <span key={a}><i style={{ background: `var(--act-${a})` }} aria-hidden="true" />{ACT_NAME[a]}</span>)}
        {anyProduct ? <span><span className="gel" aria-hidden="true" />The product is on screen</span> : null}
      </div>
      <p className="sr-only" id="rv-track-help">Arrow keys move between clips; Enter plays from the start of one.</p>
    </div>
  );
}

/* ---------------------------------------------------------------- changes from the notes */
function FixArea({ r, cut, cuts, plan, fix, fixing, anyFixing, latest, open, elsewhere, openTotal, keys, keysOk, busy, planFix, runFix, remakes, recasts, noteIndex, noteName, segName, stillNames }) {
  const labelOf = (k) => cuts.find(c => c.key === k)?.label || k;

  if (r.archived) return <p className="rv-why">Fixes go on the cuts of the current plan.</p>;

  if (fixing) {
    const many = (fix.cuts || []).length > 1;
    return (
      <div className="callout rv-fixing" role="status">
        <p><Status s="working">Making the changes</Status></p>
        <p>{firstUp(fix.current) || 'Starting'}.</p>
        <p className="small muted">
          {fix.via ? `This fix started from ${labelOf(fix.via)}. ` : many ? `It covers ${(fix.cuts || []).map(labelOf).join(', ')}. ` : ''}
          The new version{many ? 's appear' : ' appears'} here when ready, and you can leave this page. Notes you add now wait for the next fix.
        </p>
      </div>
    );
  }

  const blocks = [];
  if (fix?.status === 'error') {
    blocks.push(<ErrorBox key="err" error={`The last fix stopped: ${fix.error || 'no reason was given'}. Plan the fix again to retry; the notes it did not fix stay open.`} />);
  } else if (fix?.status === 'done' && fix.version === latest.v && !plan) {
    const left = open.filter(n => n.lastAttempt?.v === latest.v).length;
    blocks.push(
      <p key="done" className="callout is-done">
        Version {latest.v} has the changes from the last fix{fix.spent > 0 ? <>, made for <span className="num">{fmtUsd(fix.spent)}</span></> : ''}.
        {left ? ` ${plural(left, 'note')} could not be fixed and ${left === 1 ? 'is' : 'are'} still open; each says why.` : ''} Watch it, then approve it or add new notes.
      </p>,
    );
  }

  if (plan) {
    const paid = [remakes ? `${plural(remakes, 'clip')} remade at ${plan.resolution} (${rate(plan.pps)} per second of video)` : null, recasts ? plural(recasts, 'new reference still') : null].filter(Boolean).join(' and ');
    const anyFree = plan.items.some(i => FREE.has(i.action));
    const cost = paid
      ? `${firstUp(paid)}: about ${fmtUsd(plan.cost)}.${anyFree ? ' The free changes cost nothing.' : ''}`
      : 'Every change is free: nothing is generated or charged.';
    const covers = (plan.cuts || []).length > 1 ? `, across ${(plan.cuts || []).map(labelOf).join(', ')}` : '';
    blocks.push(
      <div key="plan" className="stack rv-plan">
        <p className="section-note">
          {plural(plan.items.length, 'change')} for {plural((plan.notes || []).length, 'open note')}{covers}{plan.plannedAt ? `, planned ${fmtDate(plan.plannedAt)}` : ''}.
          {' '}Changing a note drops this plan, so plan the fix again after.
          {plan.version && plan.version !== latest.v ? ` It was planned on version ${plan.version}; plan again for version ${latest.v}.` : ''}
        </p>
        <ol className="rows pr-list" aria-label="Planned changes">
          {plan.items.map((it, i) => {
            const clips = (it.clip_ids || []).map(cid => segName(cid)).join('; ');
            const forNotes = (it.note_ids || []).map(nid => noteIndex[nid]).filter(Boolean)
              .map(({ n, c }) => `${noteName(n)}${c.key !== cut.key ? ` on ${c.label}` : ''}`);
            return (
              <li key={i} className="row rv-plan-item">
                <div className="row-head">
                  <h3 className="row-title">{ACTION[it.action] || firstUp(String(it.action || 'Change').replace(/_/g, ' '))}</h3>
                  {it.action === 'cannot' ? <span className="tag tag-fail">Stays open</span> : <span className="tag">{FREE.has(it.action) ? 'Free' : 'Paid'}</span>}
                </div>
                {it.summary ? <p>{it.summary}</p> : null}
                {clips ? <p className="small muted">Clips: {clips}</p> : it.action === 'speed' ? <p className="small muted">The whole ad</p> : null}
                {it.instruction && (it.action === 'regenerate' || it.action === 'recast') ? <p className="rv-direction">{it.instruction}</p> : null}
                {it.action === 'recast' && it.recast_prompt ? (
                  <details className="more">
                    <summary>The prompt for the new still{it.recast_still_id ? `: ${tidy(stillNames[it.recast_still_id]) || it.recast_still_id}` : ''}</summary>
                    <div className="pr-prompt"><p className="prompt-text">{it.recast_prompt}</p></div>
                  </details>
                ) : null}
                {forNotes.length ? <p className="small faint">For {forNotes.join(', ')}</p> : null}
              </li>
            );
          })}
        </ol>
        <div className="rv-plan-foot">
          <p className="rv-plan-cost">{cost}</p>
          <div className="cluster">
            <Button variant="quiet" onClick={planFix} busy={busy === 'plan'} disabled={!keysOk || anyFixing || !!busy}>Plan again</Button>
            <Button variant="primary" price={fmtUsd(plan.cost)} onClick={runFix} busy={busy === 'fix'} disabled={!keysOk || anyFixing || !!busy}>Make these changes</Button>
          </div>
        </div>
        {anyFixing ? <p className="rv-why">Another fix is running on this ad. These changes can start when it is done.</p> : null}
        <KeyNote keys={keys} doing="make the changes" />
      </div>,
    );
  } else if (openTotal) {
    const parts = [open.length ? `${plural(open.length, 'open note')} on this cut` : null, ...elsewhere.map(x => `${plural(x.n, 'open note')} on ${x.c.label}`)].filter(Boolean);
    blocks.push(
      <div key="ask" className="stack">
        <p className="section-note">
          The planner reads the {parts.join(' and ')}{parts.length > 1 ? ' together' : ''} and picks the cheapest change for each: trims, mutes, speed changes and text cards are free, and a clip is remade only when a note needs it. Nothing is charged until you press Make these changes.
        </p>
        <div className="cluster">
          <Button variant="primary" onClick={planFix} busy={busy === 'plan'} disabled={!keysOk || anyFixing || !!busy}>{busy === 'plan' ? 'Planning the fix' : 'Plan the fix'}</Button>
          {busy === 'plan' ? <span className="pr-help">This takes a minute or two: Claude looks at the frame under each note.</span> : null}
        </div>
        {anyFixing ? <p className="rv-why">Another fix is running on this ad. Plan this one when it is done.</p> : null}
        <KeyNote keys={keys} doing="plan the fix" why="Claude plans the changes and Revana makes any remakes." />
      </div>,
    );
  } else if (!blocks.length) {
    blocks.push(<p key="none" className="rv-why">No open notes. Add a note where something should change, then plan the fix here.</p>);
  }
  return <div className="stack">{blocks}</div>;
}
