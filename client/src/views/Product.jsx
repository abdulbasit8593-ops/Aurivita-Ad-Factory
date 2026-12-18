import React, { useEffect, useState } from 'react';
import { api, useData, fmtDate, plural } from '../api.js';
import { Button, Drop, Empty, ErrorBox, Field, Loading, Section, Status, useFeedback } from '../ui.jsx';
import { useApp } from '../App.jsx';
import './pages.css';

// The product sheet: the brand-standard shots every ad must match, the look Claude wrote from them,
// the fixed product facts and the composite sheet image the clip checks use.

const KIND_NAMES = {
  pouch_front: 'Pouch, front',
  pouch_in_hand: 'Pouch held in a hand',
  pouch_on_table: 'Pouch on a table',
  pouch_back: 'Pouch, back',
  softgels_in_palm: 'Softgels in a palm',
  softgels_pinched: 'Softgels between finger and thumb',
  other: 'Other',
};
const kindName = (k) => KIND_NAMES[k] || String(k || 'other').replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());

const BUSY_NAMES = {
  'adding photos': 'Adding the photos',
  'pulling frames': 'Pulling frames from the video',
  'removing a shot': 'Removing the shot',
  'reading the sheet': 'Reading the sheet',
  saving: 'Saving',
};
const busyName = (b) => BUSY_NAMES[b] || String(b).replace(/^./, (c) => c.toUpperCase());

const LOOK = [['pouch', 'Pouch'], ['softgels', 'Softgels'], ['in_use', 'In use'], ['never', 'Never']];
const FACTS = [['name', 'Name'], ['pouch', 'Pouch'], ['softgels', 'Softgels'], ['usage', 'How it is taken'], ['never', 'Never']];

/** Reads "1.5, 8, 0:11" the same way the server does. */
const parseTimes = (s) => String(s || '').split(/[,\s]+/).filter(Boolean)
  .map((x) => (x.includes(':') ? x.split(':').reduce((a, v) => a * 60 + Number(v), 0) : Number(x)))
  .filter((t) => Number.isFinite(t) && t >= 0);

const sourceText = (s) => (!s ? '' : /^uploaded /.test(s) ? `Uploaded as ${s.slice(9)}` : `From ${s}`);
const isVideo = (f) => f.type.startsWith('video/') || /\.(mp4|mov|m4v|webm|mkv|avi)$/i.test(f.name);

function NeedsClaude({ settings }) {
  if (!settings || settings.hasClaudeKey) return null;
  return <p className="pg-needs">Needs the Claude key. <a href="#/settings">Add it in Settings</a>.</p>;
}

/** What an upload or a frame pull did, as one toast. */
function addedMessage(r) {
  const list = r?.added || [];
  const added = list.filter((a) => !a.skipped);
  const skipped = list.filter((a) => a.skipped);
  const parts = [];
  if (added.length) parts.push(`${plural(added.length, 'shot')} added to the sheet.`);
  if (skipped.length) parts.push(`${plural(skipped.length, 'picture')} skipped: ${[...new Set(skipped.map((s) => s.reason))].join('; ')}.`);
  return { text: parts.join(' ') || 'Nothing was added.', kind: added.length ? 'info' : 'error' };
}

function ShotRow({ shot, n, kinds, disabled, onSave, onRemove }) {
  const [label, setLabel] = useState(shot.label || '');
  useEffect(() => { setLabel(shot.label || ''); }, [shot.label]);
  const dirty = label.trim() !== (shot.label || '').trim();
  const save = () => { if (dirty && label.trim()) onSave({ label: label.trim() }); };
  const base = `shot-${n}`;
  const options = kinds.includes(shot.kind) ? kinds : [...kinds, shot.kind];
  return (
    <li className="row pg-shot">
      <a className="well pg-shot-img" href={shot.url || undefined} target="_blank" rel="noreferrer">
        {shot.url ? <img src={shot.url} alt={`Shot ${n}: ${shot.label}`} loading="lazy" /> : <span className="sr-only">Shot {n}: the picture is missing</span>}
        <span className="thumb-n" aria-hidden="true">{n}</span>
      </a>
      <div className="stack">
        <div className="pg-shot-fields">
          <Field label="Kind" htmlFor={`${base}-kind`}>
            <select id={`${base}-kind`} className="select" value={shot.kind} disabled={disabled} onChange={(e) => onSave({ kind: e.target.value })}>
              {options.map((k) => <option key={k} value={k}>{kindName(k)}</option>)}
            </select>
          </Field>
          <Field label="What it shows" htmlFor={`${base}-label`} help={sourceText(shot.source)}>
            <textarea
              id={`${base}-label`}
              className="textarea"
              rows={2}
              value={label}
              disabled={disabled}
              onChange={(e) => setLabel(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); save(); }
                if (e.key === 'Escape') setLabel(shot.label || '');
              }}
            />
          </Field>
        </div>
        <div className="cluster">
          {dirty ? <Button size="sm" variant="primary" disabled={disabled || !label.trim()} onClick={save}>Save the description</Button> : null}
          {dirty ? <Button size="sm" variant="quiet" onClick={() => setLabel(shot.label || '')}>Undo the change</Button> : null}
          <Button size="sm" variant="quiet-danger" disabled={disabled} onClick={onRemove} aria-label={`Remove shot ${n}`}>Remove this shot</Button>
        </div>
      </div>
    </li>
  );
}

export default function Product() {
  const { settings } = useApp();
  const hasClaude = !!settings?.hasClaudeKey;
  const { toast, confirm } = useFeedback();
  const { data: sheet, error, loading, reload } = useData(api.productSheet);
  const [mine, setMine] = useState('');
  const [video, setVideo] = useState(null);
  const [times, setTimes] = useState('');

  // another tab (or a job started before a reload) is working on the sheet: follow it until it is done
  useEffect(() => {
    if (!sheet?.busy) return undefined;
    const t = setInterval(() => reload(true), 2500);
    return () => clearInterval(t);
  }, [sheet?.busy, reload]);

  const busy = mine || sheet?.busy || '';
  const shots = sheet?.standard || [];
  const kinds = sheet?.kinds?.length ? sheet.kinds : Object.keys(KIND_NAMES);
  const look = sheet?.look;
  const facts = sheet?.facts;
  const valid = parseTimes(times);

  async function job(label, fn, message) {
    setMine(label);
    try {
      const r = await fn();
      const m = message?.(r);
      if (m) toast(m.text, m.kind);
      return r;
    } catch (e) {
      toast(e.message, 'error');
      return undefined;
    } finally {
      setMine('');
      reload(true);
    }
  }

  const addPhotos = (files) => {
    const pics = files.filter((f) => f.type.startsWith('image/'));
    if (!pics.length) { toast('Only pictures can be added here, for example JPG or PNG files.', 'error'); return; }
    if (pics.length > 12) { toast(`That is ${pics.length} pictures. Add at most 12 at a time.`, 'error'); return; }
    job('adding photos', () => api.productAddPhotos(pics), addedMessage);
  };

  const chooseVideo = (files) => {
    const v = files.find(isVideo);
    if (!v) { toast('Choose a video file, for example an MP4 or MOV.', 'error'); return; }
    setVideo(v);
  };

  const pull = async () => {
    const r = await job('pulling frames', () => api.productFromVideo(video, times), addedMessage);
    if (r) { setVideo(null); setTimes(''); }
  };

  const readAgain = () => job('reading the sheet', () => api.productRead(), () => ({ text: 'Claude read the sheet again. The written look is up to date.' }));

  const saveShot = (shot, patch) => job('saving', () => api.productUpdateShot({ file: shot.file, ...patch }),
    () => ({ text: patch.kind ? `Kind changed to ${kindName(patch.kind).toLowerCase()}.` : 'Description saved.' }));

  const removeShot = async (shot, n) => {
    const ok = await confirm({
      title: `Remove shot ${n}?`,
      body: `It comes off the product sheet, so no ad uses it any more, and the picture is deleted.${hasClaude ? ' Claude then reads the sheet again.' : ''}`,
      confirm: 'Remove the shot',
      danger: true,
    });
    if (ok) job('removing a shot', () => api.productRemoveShot(shot.file), () => ({ text: `Shot ${n} removed from the product sheet.` }));
  };

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="page-title">Product</h1>
          <p className="page-sub">How {sheet?.name || 'the product'} must look in every ad: each still, video prompt and clip check follows this sheet.</p>
          {sheet ? (
            <div className="page-facts">
              <span><b>{shots.length}</b> {shots.length === 1 ? 'shot' : 'shots'}</span>
              {sheet.lookReadAt ? <span>Look read <b>{fmtDate(sheet.lookReadAt)}</b></span> : <span>Look not read yet</span>}
            </div>
          ) : null}
        </div>
      </div>

      {loading && !sheet ? <Loading label="Loading the product sheet" /> : null}
      {error ? <div className="pg-gap"><ErrorBox error={error} /></div> : null}

      {sheet ? (
        <>
          {busy && busy !== 'saving' ? (
            <div className="callout stack pg-gap" style={{ '--gap': '4px' }} role="status">
              <Status s="working">{busyName(busy)}</Status>
              <p className="small muted">Claude is looking at the shots. The other buttons wait until this is done, and the page updates by itself.</p>
            </div>
          ) : null}

          <Section title="Product shots" note="In order of priority: for each kind of product moment, the first matching shot is used first.">
            {shots.length ? (
              <ol className="rows pg-plain">
                {shots.map((s, i) => (
                  <ShotRow key={s.file} shot={s} n={i + 1} kinds={kinds} disabled={!!busy} onSave={(patch) => saveShot(s, patch)} onRemove={() => removeShot(s, i + 1)} />
                ))}
              </ol>
            ) : (
              <Empty title="No product shots yet">Add photos of the pouch and the softgels below, or pull frames from a product video.</Empty>
            )}
          </Section>

          <Section title="Add product photos" note="Photos of the pouch or the softgels, up to 12 at a time. Claude names each shot, finds the product and crops away burned-in captions. Pictures without the product are skipped.">
            <div className="stack pg-narrow">
              <Drop accept="image/*" multiple onFiles={addPhotos} disabled={!hasClaude || !!busy}>
                <p>{mine === 'adding photos' ? 'Adding the photos.' : 'Drop photos here.'}</p>
              </Drop>
              <NeedsClaude settings={settings} />
            </div>
          </Section>

          <Section title="Pull frames from a product video" note="For moments in a product video where the pouch or the softgels are clearest. Claude checks each frame for the product, names it and crops away captions.">
            <div className="stack pg-narrow">
              <Drop accept="video/*" onFiles={chooseVideo} disabled={!hasClaude || !!busy}>
                <p>{video ? <>Chosen: <b>{video.name}</b></> : 'Drop a product video here.'}</p>
              </Drop>
              <Field label="Times in the video" htmlFor="frame-times" help="Seconds or minutes:seconds, separated by commas. Up to 12 frames.">
                <input
                  id="frame-times"
                  className="input"
                  value={times}
                  onChange={(e) => setTimes(e.target.value)}
                  placeholder="1.5, 8, 11"
                  autoComplete="off"
                  disabled={!hasClaude || !!busy}
                />
              </Field>
              {times.trim() && !valid.length ? <p className="pg-error" role="alert">These times could not be read. Write them like 1.5, 8, 0:11.</p> : null}
              {valid.length > 12 ? <p className="pg-needs">Only the first 12 times are used.</p> : null}
              <div className="cluster">
                <Button variant="primary" onClick={pull} busy={mine === 'pulling frames'} disabled={!hasClaude || !!busy || !video || !valid.length}>
                  {valid.length ? `Pull ${plural(Math.min(valid.length, 12), 'frame')}` : 'Pull the frames'}
                </Button>
                {video ? <Button variant="quiet" onClick={() => setVideo(null)} disabled={!!busy}>Clear the video</Button> : null}
              </div>
              <NeedsClaude settings={settings} />
            </div>
          </Section>

          <Section
            title="How the product looks"
            note={sheet.lookReadAt
              ? `Extracted from the product shots on ${fmtDate(sheet.lookReadAt)} using Claude. Every prompt and clip check uses it.`
              : 'Claude writes this from the shots. Every prompt and clip check uses it.'}
            actions={(
              <>
                <Button onClick={readAgain} busy={mine === 'reading the sheet'} disabled={!hasClaude || !!busy || !shots.length}>{look ? 'Read the sheet again' : 'Read the sheet'}</Button>
                <NeedsClaude settings={settings} />
              </>
            )}
          >
            {look && typeof look === 'object' ? (
              <dl className="kv pg-kv-prose">
                {LOOK.filter(([k]) => look[k]).map(([k, l]) => <React.Fragment key={k}><dt>{l}</dt><dd>{look[k]}</dd></React.Fragment>)}
              </dl>
            ) : look ? <p className="prose">{String(look)}</p> : (
              <Empty title="Not read yet">Read the sheet and Claude describes the pouch and the softgels from the shots above.</Empty>
            )}
          </Section>

          {facts ? (
            <Section title="Product facts" note="Fixed brand facts. Every prompt carries them next to the written look.">
              <dl className="kv pg-kv-prose">
                {FACTS.filter(([k]) => facts[k]).map(([k, l]) => <React.Fragment key={k}><dt>{l}</dt><dd>{facts[k]}</dd></React.Fragment>)}
              </dl>
            </Section>
          ) : null}

          {sheet.sheetUrl ? (
            <Section title="The sheet as one picture" note="All the shots side by side. The clip checks compare product moments against it.">
              <a className="well pg-sheet" href={sheet.sheetUrl} target="_blank" rel="noreferrer">
                <img src={sheet.sheetUrl} alt="All the product shots on one sheet" loading="lazy" />
              </a>
            </Section>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
