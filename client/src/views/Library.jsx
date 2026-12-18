import React, { useEffect, useState } from 'react';
import { api, useData, fmtDate, fmtTime, plural } from '../api.js';
import { Button, Drop, Empty, ErrorBox, Field, Loading, Section, Status, Switch, useAction, useFeedback } from '../ui.jsx';
import { useApp } from '../App.jsx';
import './pages.css';

// The style library: reference ads, Claude's analysis of each, and the house style distilled from them
// that the planner follows in every ad (server/lib/library.js).

const STYLE_TEXT = [
  ['look', 'Look'],
  ['performance_and_dialogue', 'Performance and dialogue'],
  ['casting', 'Casting'],
  ['structure_and_pacing', 'Structure and pacing'],
  ['hooks', 'Hooks'],
  ['captions_and_sound', 'Captions and sound'],
  ['prompt_look_line', 'Added to every video prompt'],
];
const STYLE_LISTS = [
  ['planning_rules', 'Planning rules', 'How a script is turned into scenes.'],
  ['prompt_rules', 'Prompt rules', 'How each video prompt is written.'],
  ['qa_rules', 'Clip checks', 'What every clip must pass.'],
];
const STYLE_META = ['name', 'summary', 'origin', 'from', 'distilledAt', 'tokens', 'archetypes'];

const ANALYSIS_TEXT = [
  ['format', 'Format'],
  ['hook_pattern', 'Hook'],
];
const ANALYSIS_MORE = [
  ['performance_style', 'Performance'],
  ['dialogue_style', 'Dialogue'],
  ['casting', 'Casting'],
  ['look', 'Look'],
  ['camera', 'Camera'],
  ['pacing', 'Pacing'],
  ['captions_and_sound', 'Captions and sound'],
];

const nice = (k) => String(k).replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
const hasText = (v) => typeof v === 'string' && v.trim() !== '';
const isVideo = (f) => f.type.startsWith('video/') || /\.(mp4|mov|m4v|webm|mkv|avi)$/i.test(f.name);

function NeedsClaude({ settings, children }) {
  if (!settings || settings.hasClaudeKey) return null;
  return <p className="pg-needs">{children || 'Needs the Claude key.'} <a href="#/settings">Add it in Settings</a>.</p>;
}

function TextList({ obj, fields }) {
  const rows = fields.filter(([k]) => hasText(obj[k]));
  if (!rows.length) return null;
  return (
    <dl className="kv pg-kv-prose">
      {rows.map(([k, label]) => <React.Fragment key={k}><dt>{label}</dt><dd>{obj[k]}</dd></React.Fragment>)}
    </dl>
  );
}

/** The distilled house style, field by field; fields the server adds later still show up. */
function HouseStyle({ p }) {
  const known = new Set([...STYLE_META, ...STYLE_TEXT.map(([k]) => k), ...STYLE_LISTS.map(([k]) => k)]);
  const extraText = Object.keys(p).filter((k) => !known.has(k) && hasText(p[k])).map((k) => [k, nice(k)]);
  const extraLists = Object.keys(p).filter((k) => !known.has(k) && Array.isArray(p[k]) && p[k].length && p[k].every((x) => typeof x === 'string')).map((k) => [k, nice(k), '']);
  const lists = [...STYLE_LISTS, ...extraLists].filter(([k]) => Array.isArray(p[k]) && p[k].length);
  const types = Array.isArray(p.archetypes) ? p.archetypes.filter(Boolean) : [];
  const made = [p.from ? `Distilled from ${plural(p.from, 'ad')}` : 'Distilled', p.distilledAt ? `on ${fmtDate(p.distilledAt)}` : ''].filter(Boolean).join(' ');
  return (
    <div className="stack pg-style">
      <div>
        <h3 className="pg-style-name">{p.name || 'House style'}</h3>
        <p className="small muted">{made}.</p>
      </div>
      {hasText(p.summary) ? <p className="prose">{p.summary}</p> : null}
      {hasText(p.origin) ? <p className="prose small muted">{p.origin}</p> : null}
      <TextList obj={p} fields={[...STYLE_TEXT, ...extraText]} />
      {types.length ? (
        <details className="more">
          <summary>Scene types ({types.length})</summary>
          <ol className="rows pg-plain">
            {types.map((a, i) => (
              <li key={i} className="row pg-type">
                <div className="row-title">{a.name || `Scene type ${i + 1}`}</div>
                {hasText(a.when_to_use) ? <p className="muted">{a.when_to_use}</p> : null}
                {hasText(a.prompt_recipe) ? <p className="small faint prose">{a.prompt_recipe}</p> : null}
              </li>
            ))}
          </ol>
        </details>
      ) : null}
      {lists.map(([k, label, note]) => (
        <details className="more" key={k}>
          <summary>{label} ({p[k].length})</summary>
          {note ? <p className="small muted pg-list-note">{note}</p> : null}
          <ol className="pg-list">{p[k].map((rule, i) => <li key={i}>{rule}</li>)}</ol>
        </details>
      ))}
    </div>
  );
}

/** Claude's analysis of one reference ad: the format and hook up front, the rest folded away. */
function Analysis({ a }) {
  const beats = Array.isArray(a.structure) ? a.structure.filter(Boolean) : [];
  const types = Array.isArray(a.archetypes) ? a.archetypes.filter(Boolean) : [];
  const moves = Array.isArray(a.techniques) ? a.techniques.filter(hasText) : [];
  const more = ANALYSIS_MORE.some(([k]) => hasText(a[k])) || beats.length || types.length || moves.length;
  return (
    <>
      <TextList obj={a} fields={ANALYSIS_TEXT} />
      {more ? (
        <details className="more">
          <summary>The full analysis</summary>
          <div className="stack" style={{ '--gap': '22px' }}>
            <TextList obj={a} fields={ANALYSIS_MORE} />
            {beats.length ? (
              <div>
                <h4 className="pg-sub">Structure</h4>
                <div className="pg-table-wrap">
                  <table className="pg-table">
                    <thead><tr><th scope="col">Time</th><th scope="col">Beat</th><th scope="col">What it does</th></tr></thead>
                    <tbody>
                      {beats.map((b, i) => (
                        <tr key={i}><td className="nowrap num">{b.approx_seconds}</td><td>{b.beat}</td><td className="muted">{b.purpose}</td></tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : null}
            {types.length ? (
              <div>
                <h4 className="pg-sub">Scene types</h4>
                <ul className="pg-list">{types.map((t, i) => <li key={i}><b>{t.name}</b>{hasText(t.description) ? `: ${t.description}` : ''}</li>)}</ul>
              </div>
            ) : null}
            {moves.length ? (
              <div>
                <h4 className="pg-sub">Techniques worth copying</h4>
                <ul className="pg-list">{moves.map((m, i) => <li key={i}>{m}</li>)}</ul>
              </div>
            ) : null}
          </div>
        </details>
      ) : null}
    </>
  );
}

function ItemStatus({ it, hasClaude }) {
  if (it.status === 'analyzing') return <Status s="working">Analysing</Status>;
  if (it.status === 'done') return <Status s="done">Analysed</Status>;
  if (it.status === 'error') return <Status s="failed">The analysis failed</Status>;
  return <Status s="planned">{hasClaude ? 'Waiting to be analysed' : 'Not analysed yet'}</Status>;
}

function RefRow({ it, hasClaude, busy, onAnalyse, onRemove }) {
  const a = it.analysis && typeof it.analysis === 'object' ? it.analysis : null;
  const titleId = `ref-${it.id}`;
  const working = it.status === 'analyzing';
  return (
    <li className="row pg-ref">
      <div className="player">
        {it.url
          ? <video src={it.url} controls preload="metadata" playsInline aria-label={`Play ${it.filename}`} />
          : <div className="pg-fill pg-missing">The video file is missing from this computer.</div>}
      </div>
      <div className="stack">
        <div className="row-head">
          <h3 className="row-title" id={titleId}>{it.filename}</h3>
          <ItemStatus it={it} hasClaude={hasClaude} />
        </div>
        <dl className="kv">
          {hasText(it.brand) ? <><dt>Brand</dt><dd>{it.brand}</dd></> : null}
          {hasText(it.note) ? <><dt>Note</dt><dd>{it.note}</dd></> : null}
          {it.duration ? <><dt>Length</dt><dd className="num">{fmtTime(it.duration)}</dd></> : null}
          {a?.quality_score != null ? <><dt>Craft score</dt><dd className="num">{a.quality_score} out of 10</dd></> : null}
        </dl>
        {it.status === 'error' && it.error ? <ErrorBox error={`The analysis failed: ${it.error} Press Analyse to try again.`} /> : null}
        {a ? <Analysis a={a} /> : hasText(it.analysis) ? <p className="prose">{it.analysis}</p> : null}
        <div className="cluster">
          {!working ? (
            <Button size="sm" onClick={onAnalyse} busy={busy === `analyse-${it.id}`} disabled={!hasClaude || !!busy} aria-describedby={titleId}>
              {it.analysis ? 'Analyse again' : 'Analyse'}
            </Button>
          ) : null}
          <Button size="sm" variant="quiet-danger" onClick={onRemove} disabled={!!busy || working} aria-describedby={titleId}>Remove from the library</Button>
        </div>
      </div>
    </li>
  );
}

export default function Library() {
  const { settings } = useApp();
  const hasClaude = !!settings?.hasClaudeKey;
  const { toast, confirm } = useFeedback();
  const [busy, run] = useAction();
  const { data: lib, error, loading, reload } = useData(api.library);
  const [brand, setBrand] = useState('');
  const [note, setNote] = useState('');

  const items = lib?.items || [];
  const working = items.some((i) => i.status === 'analyzing');
  // follow analyses until they finish
  useEffect(() => {
    if (!working) return undefined;
    const t = setInterval(() => reload(true), 4000);
    return () => clearInterval(t);
  }, [working, reload]);

  const done = items.filter((i) => i.status === 'done' && i.analysis).length;
  const p = lib?.profile || null;
  const applyOn = lib?.applyToAll !== false;
  const newestFirst = items.map((it, i) => [it, i]).sort((x, y) => (y[0].addedAt || 0) - (x[0].addedAt || 0) || x[1] - y[1]).map(([it]) => it);

  const toggle = async (on) => {
    const r = await run('apply', () => api.libraryApplyToAll(on), on ? 'The house style now applies to every ad.' : 'The house style is off: new plans ignore it.');
    if (r) reload(true);
  };

  const distil = async () => {
    const ok = await confirm({
      title: 'Distil the house style again?',
      body: `Claude reads the analyses of the ${plural(done, 'analysed ad')} in this library and writes a new house style.${p ? ` It replaces "${p.name}"${p.from ? `, which was distilled from ${plural(p.from, 'ad')}` : ''}.` : ''} This takes a minute or two.`,
      confirm: 'Distil the house style',
    });
    if (!ok) return;
    const r = await run('distil', () => api.libraryDistill(), (res) => `New house style: ${res?.profile?.name || 'ready'}.`);
    if (r) reload(true);
  };

  const upload = async (files) => {
    const videos = files.filter(isVideo);
    if (!videos.length) { toast('Only videos can be added to the library, for example MP4 or MOV files.', 'error'); return; }
    if (videos.length > 60) { toast(`That is ${videos.length} videos. Add at most 60 at a time.`, 'error'); return; }
    const r = await run('upload', () => api.libraryUpload(videos, brand.trim(), note.trim()), (res) => {
      const n = res?.added || 0;
      return hasClaude
        ? `${plural(n, 'ad')} added. Claude is studying ${n === 1 ? 'it' : 'them'} now.`
        : `${plural(n, 'ad')} added. Save the Claude key in Settings, then press Analyse on each.`;
    });
    if (r) { setNote(''); reload(true); }
  };

  const analyse = async (it) => {
    const r = await run(`analyse-${it.id}`, () => api.libraryAnalyze(it.id), `Claude is analysing ${it.filename}.`);
    if (r) reload(true);
  };

  const remove = async (it) => {
    const ok = await confirm({
      title: 'Remove this reference ad?',
      body: `"${it.filename}" leaves the library and its video file is deleted from this computer. The house style keeps what it learned from it until it is distilled again.`,
      confirm: 'Remove the ad',
      danger: true,
    });
    if (!ok) return;
    const r = await run(`remove-${it.id}`, () => api.libraryRemove(it.id), 'Reference ad removed.');
    if (r) reload(true);
  };

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="page-title">Library</h1>
          <p className="page-sub">Reference ads and the house style Claude learned from them, which the planner follows in every ad.</p>
          {lib ? (
            <div className="page-facts">
              <span><b>{items.length}</b> reference {items.length === 1 ? 'ad' : 'ads'}</span>
              <span><b>{done}</b> analysed</span>
              <span>House style <b>{p ? (applyOn ? 'on' : 'off') : 'not made yet'}</b></span>
            </div>
          ) : null}
        </div>
      </div>

      {loading && !lib ? <Loading label="Loading the library" /> : null}
      {error ? <div className="pg-gap"><ErrorBox error={error} /></div> : null}

      {lib ? (
        <>
          <Section
            title="House style"
            note="How scenes are planned, how prompts are written and what every clip must pass."
            actions={(
              <>
                <Switch checked={applyOn} onChange={toggle} disabled={!p || busy === 'apply'}>Apply to every ad</Switch>
                <Button onClick={distil} busy={busy === 'distil'} disabled={!hasClaude || !done || working || !!busy}>{p ? 'Distil the house style again' : 'Distil the house style'}</Button>
              </>
            )}
          >
            <div className="stack" style={{ '--gap': '18px' }}>
              <NeedsClaude settings={settings}>Distilling needs the Claude key.</NeedsClaude>
              {hasClaude && !done ? <p className="pg-needs">Analyse at least one reference ad before distilling.</p> : null}
              {p && !applyOn ? <p className="callout">The house style is off: new plans, prompts and clip checks ignore it.</p> : null}
              {p ? <HouseStyle p={p} /> : <Empty title="No house style yet">Analyse at least one reference ad, then distil the house style from it.</Empty>}
            </div>
          </Section>

          <Section title="Add reference ads" note="Ads whose craft the factory should match, from any brand. Claude studies how each one is made, never its product or claims.">
            <div className="stack pg-narrow">
              <div className="pg-two">
                <Field label="Brand or source" htmlFor="lib-brand" help="Saved with every video in this upload.">
                  <input id="lib-brand" className="input" value={brand} onChange={(e) => setBrand(e.target.value)} placeholder="For example: Aurivita reference" autoComplete="off" />
                </Field>
                <Field label="Note" htmlFor="lib-note" help="Optional, for example which ad is rewritten from it.">
                  <input id="lib-note" className="input" value={note} onChange={(e) => setNote(e.target.value)} autoComplete="off" />
                </Field>
              </div>
              <Drop accept="video/*" multiple onFiles={upload} disabled={!!busy}>
                <p>{busy === 'upload' ? 'Uploading the videos. Large files take a few minutes.' : 'Drop reference videos here, up to 60 at a time.'}</p>
              </Drop>
              <NeedsClaude settings={settings}>Videos can be added now; analysing them needs the Claude key.</NeedsClaude>
            </div>
          </Section>

          <Section title="Reference ads" note={items.length ? 'Newest first. Removing an ad deletes its video file.' : null}>
            <div className="stack" style={{ '--gap': '14px' }}>
              <NeedsClaude settings={settings}>Analysing needs the Claude key.</NeedsClaude>
              {items.length ? (
                <ol className="rows pg-plain">
                  {newestFirst.map((it) => (
                    <RefRow key={it.id} it={it} hasClaude={hasClaude} busy={busy} onAnalyse={() => analyse(it)} onRemove={() => remove(it)} />
                  ))}
                </ol>
              ) : (
                <Empty title="No reference ads yet">Add videos above and Claude analyses each one.</Empty>
              )}
            </div>
          </Section>
        </>
      ) : null}
    </div>
  );
}
