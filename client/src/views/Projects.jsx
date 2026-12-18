import React, { useEffect, useState } from 'react';
import { api, useData, fmtTime, fmtUsd, fmtDate, plural } from '../api.js';
import { usePulse, useApp, href } from '../App.jsx';
import { Status, Thumb, Empty, Loading, ErrorBox, Button, Seg, Drop, Field, Switch, useAction } from '../ui.jsx';

/* Every ad for the brand, one per row, newest first. */
export default function Projects() {
  const pulse = usePulse();
  const { settings } = useApp();
  const { data, error, loading, reload } = useData(() => api.projects(), []);
  const [show, setShow] = useState('active');
  const [adding, setAdding] = useState(false);
  useEffect(() => { if (pulse) reload(true); }, [pulse]); // eslint-disable-line react-hooks/exhaustive-deps

  const all = (data || []).slice().sort((a, b) => (b.factory?.startedAt || b.createdAt || 0) - (a.factory?.startedAt || a.createdAt || 0));
  const archived = all.filter(p => p.archived);
  const list = show === 'archived' ? archived : all.filter(p => !p.archived);

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="page-title">Ads</h1>
          <p className="page-sub">Aurivita drama ads, from script to finished cut.</p>
        </div>
        <div className="page-actions">
          {archived.length ? <Seg label="Which ads" value={show} onChange={setShow} options={[{ value: 'active', label: 'In production' }, { value: 'archived', label: `Archived (${archived.length})` }]} /> : null}
          <Button variant={adding ? undefined : 'primary'} onClick={() => setAdding(a => !a)} aria-expanded={adding}>{adding ? 'Close' : 'New ad'}</Button>
        </div>
      </div>

      {adding ? <NewAd canPlan={!!settings?.hasClaudeKey} onDone={(created) => { setAdding(false); reload(true); if (created?.[0]) window.location.hash = href.ad(created[0].id, created[0].factory ? 'storyboard' : 'brief'); }} /> : null}

      {loading && !data ? <Loading label="Loading ads" /> : null}
      <ErrorBox error={error} />
      {data && !list.length ? (
        show === 'archived'
          ? <Empty title="Nothing archived" />
          : <Empty title="No ads yet" actions={<Button variant="primary" onClick={() => setAdding(true)}>Add a script</Button>}>Add the script of a drama ad as a Word, PDF or text file. It is read, planned clip by clip and priced before anything is generated.</Empty>
      ) : null}

      {list.length ? (
        <div className="ad-cards">
          {list.map(p => <ProjectRow key={p.id} p={p} />)}
        </div>
      ) : null}
    </div>
  );
}

function ProjectRow({ p }) {
  const f = p.factory || {}; const q = f.quote;
  const title = p.customTitle || p.meta?.title || p.name;
  const status = f.status || (p.brief ? 'new' : 'empty');
  // one big card per ad (2026-12-11: the 64 px column held a 96 px thumbnail, so it ran over the title)
  return (
    <a className="ad-card" href={href.ad(p.id)}>
      <div className="ad-card-thumb">{p.cover ? <img src={p.cover} alt="" loading="lazy" /> : <span>No picture yet</span>}</div>
      <div className="ad-card-body">
        <div className="ad-card-title">{title}</div>
        {p.meta?.story ? <div className="ad-card-story">{p.meta.story}</div> : null}
        <div className="ad-card-facts">
          <Status s={status} />
          {q ? <span className="num"><b>{q.clips}</b> clips</span> : null}
          {q ? <span className="num"><b>{fmtTime(q.mainSeconds)}</b> per ad</span> : null}
          {q?.hooks?.length ? <span className="num"><b>{q.hooks.length}</b> hooks</span> : null}
        </div>
      </div>
      <div className="ad-card-side">
        {q ? <span className="ad-card-money num">{fmtUsd(f.spent ?? q.total)}</span> : null}
        {q ? <span className="faint">{f.spent != null ? 'spent' : 'quoted'}</span> : null}
        <span className="faint">{fmtDate(f.startedAt || p.createdAt)}</span>
      </div>
    </a>
  );
}

function NewAd({ canPlan, onDone }) {
  const [busy, run] = useAction();
  const [mode, setMode] = useState('file');
  const [name, setName] = useState('');
  const [text, setText] = useState('');
  const [autorun, setAutorun] = useState(canPlan);
  return (
    <div className="panel stack" style={{ '--gap': '16px', marginBottom: 30, maxWidth: 760 }}>
      <div className="cluster" style={{ justifyContent: 'space-between' }}>
        <h2 className="section-title">Add a script</h2>
        <Seg label="How to add it" value={mode} onChange={setMode} options={[{ value: 'file', label: 'Upload a file' }, { value: 'paste', label: 'Paste the text' }]} />
      </div>
      <Field label="Name" help="Optional. The file name is used when this is empty." htmlFor="new-name">
        <input id="new-name" className="input" value={name} onChange={e => setName(e.target.value)} placeholder="AV WK 51_52" />
      </Field>
      {mode === 'file' ? (
        <Drop accept=".docx,.pdf,.txt,.md" multiple disabled={!!busy} onFiles={(files) => run('up', () => api.uploadScripts(files, { autorun, name: name.trim() || undefined }), (r) => `${plural(r.length, 'ad')} added`).then(r => r && onDone(r))}>
          <p>Drop the script here: Word (.docx), PDF or text.</p>
          <p className="faint small">Several files make several ads.</p>
        </Drop>
      ) : (
        <>
          <Field label="Script" htmlFor="new-text"><textarea id="new-text" className="textarea" style={{ minHeight: 220 }} value={text} onChange={e => setText(e.target.value)} placeholder="Paste the hooks and the body, with the scene directions." /></Field>
          <div><Button variant="primary" busy={busy === 'paste'} disabled={!text.trim()} onClick={() => run('paste', () => api.pasteScript(name.trim() || 'Pasted script', text, autorun), 'Ad added').then(r => r && onDone(r))}>Add the script</Button></div>
        </>
      )}
      <Switch checked={autorun && canPlan} disabled={!canPlan} onChange={setAutorun}>
        {canPlan ? 'Read and plan it straight away (Claude reads the script; nothing is generated or paid for)' : 'Planning needs the Claude key in Settings; the script is saved for now'}
      </Switch>
    </div>
  );
}
