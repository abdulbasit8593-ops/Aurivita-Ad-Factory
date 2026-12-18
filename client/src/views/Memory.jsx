import React, { useEffect, useState } from 'react';
import { api, useData, fmtDate, plural } from '../api.js';
import { Button, Empty, ErrorBox, Field, Loading, Section, useAction, useFeedback } from '../ui.jsx';
import { useApp } from '../App.jsx';
import './pages.css';

// The learning memory (server/lib/memory.js): rules the planner always follows, the team's own and the ones
// Claude learned, plus the observations they are learned from. Every change answers with the whole memory.

const MAX = 400; // the server keeps the first 400 characters of a new rule
const APPLY = { all: 'Everywhere', planning: 'Scene planning', prompt: 'Video prompts', qa: 'Clip checks' };
const APPLY_OPTIONS = [
  ['all', 'Everywhere: planning, video prompts and clip checks'],
  ['planning', 'Scene planning only'],
  ['prompt', 'Video prompts only'],
  ['qa', 'Clip checks only'],
];
const SOURCES = { qa: 'Clip check', 'fix-worked': 'A fix that worked', 'user-edit': 'A prompt written by the team', 'draft-review': 'Draft review' };
const OUTCOMES = { fix: 'Needed a fix', pass: 'Passed' };

const cap = (s) => String(s || '').replace(/[_-]/g, ' ').replace(/^./, (c) => c.toUpperCase());
const short = (s, n = 140) => (String(s).length > n ? `${String(s).slice(0, n).trim()}...` : String(s));
const iso = (t) => { const d = new Date(t); return Number.isNaN(d.getTime()) ? undefined : d.toISOString(); };

function NeedsClaude({ settings }) {
  if (!settings || settings.hasClaudeKey) return null;
  return <span className="pg-needs">Needs the Claude key. <a href="#/settings">Add it in Settings</a>.</span>;
}

function RuleRow({ rule, disabled, onToggle, onSave, onDelete }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(rule.text);
  const on = rule.enabled !== false;
  const tid = `rule-${rule.id}`;
  const start = () => { setDraft(rule.text); setEditing(true); };
  const save = async () => {
    const t = draft.trim();
    if (!t) return;
    if (t === rule.text) { setEditing(false); return; }
    if (await onSave(rule, t)) setEditing(false);
  };
  return (
    <li className={`row pg-rule${on ? '' : ' is-off'}`}>
      <label className="switch pg-rule-switch">
        <input type="checkbox" checked={on} onChange={(e) => onToggle(rule, e.target.checked)} aria-describedby={`${tid}-text`} />
        <span className="sr-only">Use this rule</span>
      </label>
      <div className="stack" style={{ '--gap': '8px' }}>
        {editing ? (
          <div className="stack" style={{ '--gap': '8px' }}>
            <label className="sr-only" htmlFor={`${tid}-edit`}>Rule text</label>
            <textarea
              id={`${tid}-edit`}
              className="textarea"
              rows={3}
              maxLength={MAX}
              value={draft}
              autoFocus
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') setEditing(false);
                if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) save();
              }}
            />
            <div className="cluster">
              <Button size="sm" variant="primary" onClick={save} disabled={disabled || !draft.trim()}>Save the rule</Button>
              <Button size="sm" variant="quiet" onClick={() => setEditing(false)}>Cancel</Button>
              <span className="small faint num">{draft.length} of {MAX} characters</span>
            </div>
          </div>
        ) : (
          <p className="pg-rule-text" id={`${tid}-text`}>{rule.text}</p>
        )}
        <dl className="pg-meta">
          <div><dt>Applies to</dt><dd>{APPLY[rule.applyTo] || (rule.applyTo ? cap(rule.applyTo) : 'Not set')}</dd></div>
          {rule.scope && rule.scope !== 'all' ? <div><dt>Only for</dt><dd>{rule.scope}</dd></div> : null}
          <div><dt>Came from</dt><dd>{rule.origin || (rule.manual ? 'Written by the team' : 'Learned from checked clips')}</dd></div>
          {!rule.manual && rule.evidence ? <div><dt>Evidence</dt><dd className="num">{plural(rule.evidence, 'observation')}</dd></div> : null}
          {!rule.manual && rule.confidence ? <div><dt>Confidence</dt><dd>{cap(rule.confidence)}</dd></div> : null}
          {rule.hits ? <div><dt>Used</dt><dd className="num">{plural(rule.hits, 'time')}</dd></div> : null}
        </dl>
      </div>
      {editing ? <span /> : (
        <div className="pg-rule-actions">
          <Button size="sm" variant="quiet" onClick={start} disabled={disabled} aria-describedby={`${tid}-text`}>Edit</Button>
          <Button size="sm" variant="quiet-danger" onClick={() => onDelete(rule)} disabled={disabled} aria-describedby={`${tid}-text`}>Delete</Button>
        </div>
      )}
    </li>
  );
}

function ObservationRow({ o, disabled, onDelete }) {
  const tid = `obs-${o.id}`;
  return (
    <li className="row pg-obs">
      <div className="stack" style={{ '--gap': '6px' }}>
        <p className="pg-rule-text" id={tid}>{o.text}</p>
        <dl className="pg-meta">
          {o.t ? <div><dt>When</dt><dd><time dateTime={iso(o.t)}>{fmtDate(o.t)}</time></dd></div> : null}
          <div><dt>From</dt><dd>{SOURCES[o.source] || cap(o.source || 'unknown')}</dd></div>
          {o.outcome ? <div><dt>Outcome</dt><dd>{OUTCOMES[o.outcome] || cap(o.outcome)}</dd></div> : null}
          {o.projectName ? <div><dt>Ad</dt><dd>{o.projectName}</dd></div> : null}
          {o.scene != null && o.scene !== '' ? <div><dt>Clip</dt><dd className="num">{o.scene}</dd></div> : null}
          {o.model && o.model !== 'unknown' ? <div><dt>Model</dt><dd>{o.model}</dd></div> : null}
          {!o.consolidated ? <div><dt>State</dt><dd>New since the last tidy</dd></div> : null}
        </dl>
      </div>
      <Button size="sm" variant="quiet-danger" onClick={onDelete} disabled={disabled} aria-describedby={tid}>Delete</Button>
    </li>
  );
}

export default function Memory() {
  const { settings } = useApp();
  const hasClaude = !!settings?.hasClaudeKey;
  const { toast, confirm } = useFeedback();
  const [busy, run] = useAction();
  const { data, error, loading, reload } = useData(api.memory);
  const [mem, setMem] = useState(null);
  const [text, setText] = useState('');
  const [applyTo, setApplyTo] = useState('all');
  const [showAll, setShowAll] = useState(false);
  useEffect(() => { if (data) setMem(data); }, [data]);

  const m = mem || data;
  const rules = m?.rules || [];
  const team = rules.filter((r) => r.manual);
  const learned = rules.filter((r) => !r.manual);
  const on = rules.filter((r) => r.enabled !== false).length;
  const obs = [...(m?.observations || [])].reverse();
  const fresh = obs.filter((o) => !o.consolidated).length;
  const shown = showAll ? obs : obs.slice(0, 50);

  const toggle = async (rule, enabled) => {
    setMem((cur) => (cur ? { ...cur, rules: cur.rules.map((r) => (r.id === rule.id ? { ...r, enabled } : r)) } : cur));
    try { setMem(await api.updateRule(rule.id, { enabled })); }
    catch (e) { toast(e.message, 'error'); reload(true); }
  };

  const saveText = async (rule, t) => {
    const r = await run(`edit-${rule.id}`, () => api.updateRule(rule.id, { text: t }), 'Rule saved.');
    if (r) setMem(r);
    return !!r;
  };

  const removeRule = async (rule) => {
    const ok = await confirm({
      title: 'Delete this rule?',
      body: `"${short(rule.text)}" is deleted for good.${rule.manual ? '' : ' Tidying the memory may write a similar rule again if the evidence supports it.'} To stop using it for now, turn it off instead.`,
      confirm: 'Delete the rule',
      danger: true,
    });
    if (!ok) return;
    const r = await run(`delete-${rule.id}`, () => api.deleteRule(rule.id), 'Rule deleted.');
    if (r) setMem(r);
  };

  // POST /api/memory/rules files a new rule under "video prompts"; the PATCH moves it to where it was meant to apply
  const add = async (e) => {
    e.preventDefault();
    const t = text.trim().slice(0, MAX);
    if (!t || busy) return;
    const r = await run('add', async () => {
      const next = await api.addRule(t);
      if (applyTo === 'prompt') return next;
      const added = [...(next?.rules || [])].reverse().find((x) => x.manual && x.text === t);
      if (!added) return next;
      try { return await api.updateRule(added.id, { applyTo }); }
      catch { toast('The rule was added, but only for video prompts: setting where it applies failed.', 'error'); return next; }
    }, 'Rule added.');
    if (r) { setMem(r); setText(''); }
  };

  const removeObservation = async (o) => {
    const ok = await confirm({ title: 'Delete this observation?', body: 'Claude will not learn from it any more. This cannot be undone.', confirm: 'Delete the observation', danger: true });
    if (!ok) return;
    const r = await run(`obs-${o.id}`, () => api.deleteObservation(o.id), 'Observation deleted.');
    if (r) setMem(r);
  };

  const tidy = async () => {
    const ok = await confirm({
      title: 'Tidy the memory?',
      body: `Claude reads the ${plural(obs.length, 'observation')}${fresh ? ` (${fresh} new)` : ''} and the ${plural(learned.length, 'learned rule')}, merges duplicates, drops rules the evidence no longer supports and writes new ones. The ${plural(team.length, 'team rule')} stay as they are. This takes a minute or two.`,
      confirm: 'Tidy the memory',
    });
    if (!ok) return;
    const r = await run('tidy', () => api.memoryConsolidate(), (res) => `Memory tidied: ${plural((res?.rules || []).filter((x) => !x.manual).length, 'learned rule')} now.`);
    if (r) setMem(r);
  };

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="page-title">Memory</h1>
          <p className="page-sub">The rules the planner always follows: the team's own and the ones Claude learned from checked clips.</p>
          {m ? (
            <div className="page-facts">
              <span><b>{on}</b> of <b>{rules.length}</b> rules on</span>
              <span><b>{team.length}</b> from the team</span>
              <span><b>{learned.length}</b> learned</span>
              <span><b>{obs.length}</b> {obs.length === 1 ? 'observation' : 'observations'}</span>
              {m.consolidatedAt ? <span>Last tidied <b>{fmtDate(m.consolidatedAt)}</b></span> : null}
            </div>
          ) : null}
        </div>
        {m ? (
          <div className="page-actions">
            {!hasClaude ? <NeedsClaude settings={settings} />
              : !obs.length ? <span className="pg-needs">Nothing to tidy yet: observations come in as clips are checked.</span> : null}
            <Button onClick={tidy} busy={busy === 'tidy'} disabled={!hasClaude || !obs.length || !!busy}>Tidy the memory</Button>
          </div>
        ) : null}
      </div>

      {loading && !m ? <Loading label="Loading the memory" /> : null}
      {error ? <div className="pg-gap"><ErrorBox error={error} /></div> : null}

      {m ? (
        <>
          {m.lastError ? (
            <div className="pg-gap"><ErrorBox error={`The last tidy failed: ${m.lastError} Check the Claude key in Settings, then try again.`} /></div>
          ) : null}

          {m.summary ? (
            <Section title="Summary" note={m.consolidatedAt ? `Written when the memory was last tidied, ${fmtDate(m.consolidatedAt)}.` : null}>
              <p className="prose">{m.summary}</p>
            </Section>
          ) : null}

          <Section title="Add a rule" note="Something the team wants in every ad from now on.">
            <form className="stack pg-narrow" onSubmit={add}>
              <Field label="New rule" htmlFor="new-rule" help={`One clear instruction, up to ${MAX} characters.`}>
                <textarea
                  id="new-rule"
                  className="textarea"
                  rows={3}
                  maxLength={MAX}
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  placeholder="For example: In product moments the pouch is held with the label to camera."
                />
              </Field>
              <Field label="Where it applies" htmlFor="new-rule-where" help="Most rules belong everywhere.">
                <select id="new-rule-where" className="select" value={applyTo} onChange={(e) => setApplyTo(e.target.value)}>
                  {APPLY_OPTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
              </Field>
              <div className="cluster">
                <Button type="submit" variant="primary" busy={busy === 'add'} disabled={!!busy || !text.trim()}>Add the rule</Button>
              </div>
            </form>
          </Section>

          <Section title="Team rules" note="Written by the team. Tidying the memory never changes them.">
            {team.length ? (
              <ol className="rows pg-plain">
                {team.map((r) => <RuleRow key={r.id} rule={r} disabled={!!busy} onToggle={toggle} onSave={saveText} onDelete={removeRule} />)}
              </ol>
            ) : <Empty title="No team rules yet">Add one above.</Empty>}
          </Section>

          <Section title="Learned rules" note="Claude wrote these from checked clips, fixes that worked and reviews. Tidying the memory merges and rewrites them.">
            {learned.length ? (
              <ol className="rows pg-plain">
                {learned.map((r) => <RuleRow key={r.id} rule={r} disabled={!!busy} onToggle={toggle} onSave={saveText} onDelete={removeRule} />)}
              </ol>
            ) : <Empty title="No learned rules yet">They appear once clips have been checked and the memory is tidied.</Empty>}
          </Section>

          <Section
            title="Observations"
            note={`Notes from clip checks, fixes that worked and reviews. Claude turns them into learned rules when the memory is tidied, which also happens by itself after every 8 new ones.${fresh ? ` ${fresh} new since the last tidy.` : ''}`}
          >
            {obs.length ? (
              <>
                <ol className="rows pg-plain">
                  {shown.map((o) => <ObservationRow key={o.id} o={o} disabled={!!busy} onDelete={() => removeObservation(o)} />)}
                </ol>
                {shown.length < obs.length ? (
                  <div className="cluster pg-more"><Button variant="quiet" onClick={() => setShowAll(true)}>Show all {obs.length} observations</Button></div>
                ) : null}
              </>
            ) : <Empty title="No observations yet">Every clip check, fix that worked and review adds one here.</Empty>}
          </Section>
        </>
      ) : null}
    </div>
  );
}
