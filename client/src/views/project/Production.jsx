import React, { useEffect, useState } from 'react';
import { api, useData, fmtTime, fmtSec, fmtUsd, fmtDate, fmtClock, plural } from '../../api.js';
import { usePulse, useApp, href } from '../../App.jsx';
import { Status, Gel, Button, Thumb, Empty, Loading, ErrorBox, Section, Seg, CopyButton, useFeedback, useAction } from '../../ui.jsx';
import './production.css';

/* ---------------------------------------------------------------- words */
const tidy = (s) => String(s ?? '').replace(/\s+·\s+/g, ', ').trim();
const firstUp = (s) => { const x = tidy(s); return x ? x[0].toUpperCase() + x.slice(1) : ''; };
/** Prices per second need three decimals ($0.073), which fmtUsd rounds away. */
const rate = (x) => `$${(Number(x) || 0).toFixed(3)}`;
const iso = (t) => { const d = new Date(t); return Number.isNaN(d.getTime()) ? undefined : d.toISOString(); };
/** "7. Generate clips – wave 2: 4 clip(s) in parallel" becomes "Generate clips, wave 2: 4 clip(s) in parallel". */
const nowText = (s) => firstUp(String(s || '').replace(/^\d+\.\s*/, '').replace(/\s+[–—]\s+/, ', '));
const short = (s, n = 56) => { const x = tidy(s).replace(/\s*\(brand product sheet\)\s*$/i, ''); return x.length > n ? `${x.slice(0, n - 1).trim()}…` : x; };

const STAGE_HELP = {
  1: 'Reads the script word for word: every beat, line, character, place and picture.',
  2: 'Studies the look to match (light, colour, camera) and writes the style for every shot.',
  3: 'Splits the script into clips, plans the reference stills and prices it all with Revana.',
  4: 'Makes the reference stills (faces, rooms, looks, the product) and checks each one before any video.',
  5: 'Cuts a voice sample for each character from the first clips, so every voice stays the same.',
  6: 'Writes the HappyWan prompt for each clip from the script.',
  7: 'Generates the clips on Revana in parallel waves.',
  8: 'Checks each clip: what is said against the script, the picture and the sound.',
  9: 'Fixes problems in the edit (trims, mutes, replacement shots) instead of paying for remakes.',
  10: 'Joins the clips into the full ad and sets the loudness.',
  11: 'Places the story’s text cards. Captions are made later with OnCue.',
  12: 'Builds a full ad for each alternate hook.',
  13: 'Writes the report and hands the cuts over for review.',
};
/* Where each stage's work is shown (2026-12-15, the user: "make the stages of the production tab as a nav link so they
   take me there automatically rather than scrolling all the way down"). list = a list on this tab, files = the finished
   files at the top of this tab, tab = another tab of the ad (with a Storyboard section when there is one). */
const STAGE_GO = {
  1: { tab: 'script', title: 'Open the Script tab' },
  2: { tab: 'brief', title: 'Open the Brief tab, with the reference' },
  3: { tab: 'storyboard', anchor: 'clips', title: 'Open the clip plan on the Storyboard' },
  4: { list: 'stills', title: 'Show the reference stills' },
  5: { list: 'voices', title: 'Show the voice samples' },
  6: { tab: 'storyboard', anchor: 'clips', title: 'Open the Storyboard, where every clip shows its prompt' },
  7: { list: 'clips', title: 'Show the clips' },
  8: { list: 'clips', title: 'Show the clips and what the checks found' },
  9: { tab: 'review', title: 'Open the Review tab' },
  10: { files: true, title: 'Show the finished files' },
  11: { files: true, title: 'Show the finished files' },
  12: { files: true, title: 'Show the finished files' },
  13: { files: true, title: 'Show the finished files and the report' },
};
const KIND = { hook: 'Hook', drama: 'Drama', product: 'Product', montage: 'Montage', offer: 'Offer', mechanism_problem: 'Problem', mechanism_fix: 'Mechanism', other: 'Scene' };
const STILL_KIND = { face: 'Face close-up', cast: 'Character', wardrobe: 'Wardrobe', look: 'Body look', final_hero: 'Final hero shot', set: 'Set', special_format: 'Special shot', product_scene: 'Product scene', offer: 'Offer shot' };
const CLIP_STATE = {
  planned: ['planned', 'Not made yet'], generating: ['working', 'Generating'], checking: ['working', 'Checking'], remaking: ['working', 'Remaking'],
  held: ['waiting', 'On hold'], retry: ['waiting', 'Waiting to retry'], stalled: ['paused', 'Stalled'], failed: ['failed', 'Failed'], done: ['done', 'Made'],
};
const clipState = (s) => CLIP_STATE[s] || ['planned', firstUp(String(s || 'planned').replace(/_/g, ' '))];
const SEVERITY = { story: 'Breaks the story', local: 'Visible', audio: 'Sound', minor: 'Minor' };
const FIX = { remake: 'remake', cut: 'cut in the edit', freeze: 'hold a frame', blur: 'blur', mute: 'mute', replace: 'replacement shot', leave: 'leave it' };
const RES = ['480p', '720p', '1080p'];
const kindWord = (c) => (c.kind === 'hook' && c.hook ? `Hook ${String(c.hook).replace(/\D/g, '') || c.hook}` : KIND[c.kind] || firstUp(String(c.kind || 'Scene').replace(/_/g, ' ')));

/** Says which API key is missing for an action, with the way to Settings. Renders nothing while settings load. */
export function KeyNote({ keys, need = ['revana', 'claude'], doing, why }) {
  if (!keys) return null;
  const miss = need.filter(k => !keys[k]);
  if (!miss.length) return null;
  const which = miss.length > 1 ? 'the Revana and Claude API keys' : miss[0] === 'revana' ? 'the Revana API key' : 'the Claude API key';
  const reason = why || (miss.length > 1
    ? 'Revana makes the video and charges for it; Claude writes the prompts and checks every clip.'
    : miss[0] === 'revana' ? 'Revana makes the video and charges for it.' : 'Claude writes the prompts and checks every clip.');
  return <p className="callout pr-keynote">To {doing}, add {which} in <a href={href.settings()}>Settings</a>. {reason}</p>;
}

/* ---------------------------------------------------------------- the tab */
export default function Production({ id, project }) {
  const pulse = usePulse(id);
  const { settings } = useApp();
  const [show, setShow] = useState('stills');
  // the project itself (log, pause flag) comes from the page, which reloads it on the same pulse
  const { data: d, error, loading, reload } = useData(() => api.factory(id), [id]);
  useEffect(() => { if (pulse) reload(true); }, [pulse]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!d) {
    if (loading) return <Loading label="Loading production" />;
    return (
      <div className="stack">
        <ErrorBox error={`Could not load production: ${error || 'the server sent nothing back'}`} />
        <div><Button onClick={() => reload()}>Try again</Button></div>
      </div>
    );
  }
  const p = project || {};
  const keys = settings ? { revana: !!settings.hasRevanaKey, claude: !!settings.hasClaudeKey } : null;
  const clips = d.clips || []; const stills = d.stills || []; const voices = d.voices || [];
  const q = d.quote;
  const pps = q?.seconds ? q.video / q.seconds : (q?.pricePerSecond || 0);
  const count = (label, n) => <>{label} <span className="faint num">{n}</span></>;
  // a stage's list or files, brought into view (the lists share one switch, so it flips to the right one first)
  const goStage = (n) => {
    const g = STAGE_GO[n]; if (!g) return;
    const smooth = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
    const reveal = () => {
      const el = g.list ? document.getElementById('pr-lists') : (document.getElementById('pr-files') || document.querySelector('.pr-state'));
      el?.scrollIntoView({ behavior: smooth, block: 'start' });
    };
    if (g.list) { setShow(g.list); requestAnimationFrame(() => requestAnimationFrame(reveal)); } else reveal();
  };

  return (
    <div className="pr">
      <div className="pr-state">
        {error ? <p className="pr-stale" role="status">Could not refresh: {error}</p> : null}
        <NextStep id={id} d={d} p={p} keys={keys} reload={reload} />
      </div>
      <aside className="pr-stages" aria-labelledby="pr-stages-title"><Stages d={d} id={id} onGo={goStage} /></aside>
      <div className="pr-details">
        <Section
          id="pr-lists"
          title="Clips, stills and voices"
          actions={<Seg label="List to show" value={show} onChange={setShow} options={[{ value: 'clips', label: count('Clips', clips.length) }, { value: 'stills', label: count('Stills', stills.length) }, { value: 'voices', label: count('Voices', voices.length) }]} />}
        >
          {show === 'clips' && <ClipList clips={clips} pps={pps} />}
          {show === 'stills' && <StillList id={id} stills={stills} photos={d.photos || []} busy={(d.stages || []).some(x => x.n === 4 && x.status === 'running')} />}
          {show === 'voices' && <VoiceList voices={voices} clips={clips} />}
        </Section>
        <Section id="pr-spend" title="Spend so far" note={!d.spend?.items?.length ? null : d.spend.items.length >= 200 ? 'The last 200 charges, newest first.' : 'Newest first.'} actions={d.spend?.items?.length ? <a className="btn" href={href.ad(id, 'spend')}>Open the Spend tab</a> : null}>
          <Spend spend={d.spend} q={q} approved={d.approved} />
        </Section>
        <Section id="pr-activity" title="Activity" note={p.log?.length ? 'Newest first.' : null}>
          <Activity log={p.log} />
        </Section>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- what happens next */
function tally(d) {
  const clips = d.clips || []; const stills = d.stills || [];
  return {
    clips: clips.length,
    clipsMade: clips.filter(x => x.status === 'done' && x.video).length,
    clipsBusy: clips.filter(x => ['generating', 'checking', 'remaking'].includes(x.status)).length,
    failed: clips.filter(x => ['failed', 'stalled'].includes(x.status)),
    held: clips.filter(x => x.status === 'held'),
    stills: stills.length,
    stillsMade: stills.filter(x => x.url).length,
    stillsFailed: stills.filter(x => !x.url && x.error),
    spent: d.spend?.total || 0,
  };
}

function Head({ title, s, word }) {
  return (
    <div className="pr-next-head">
      <h2 className="pr-next-title" id="pr-next-title">{title}</h2>
      <Status s={s}>{word}</Status>
    </div>
  );
}

function NextStep({ id, d, p, keys, reload }) {
  const { confirm } = useFeedback();
  const [busy, run] = useAction();
  const s = d.status || 'new';
  const q = d.quote;
  const c = tally(d);
  const both = !keys || (keys.revana && keys.claude);
  const claude = !keys || keys.claude;
  const go = async (key, fn, done) => { const r = await run(key, fn, done); reload(true); return r; };

  const pause = () => go('pause', () => api.pause(id), 'Pausing. Nothing new is sent; clips already generating finish first.');
  const resume = () => go('resume', () => api.resume(id), 'Resumed.');
  const plan = () => go('plan', () => api.prepare(id, d.resolution || '720p'), 'Reading the script and planning. No video credits are used.');
  const replan = async () => {
    const lost = d.approved && c.clipsMade ? ` The ${plural(c.clipsMade, 'clip')} already made ${c.clipsMade === 1 ? 'is' : 'are'} archived with it and not reused.` : '';
    const ok = await confirm({
      title: 'Re-plan this ad?',
      body: `Claude reads the script again, plans the clips and prices them. The current plan and its stills are moved to an archive folder and not reused.${lost} No video credits are used; you approve the new quote before anything is generated.`,
      confirm: 'Re-plan',
      danger: !!lost,
    });
    if (ok) plan();
  };

  if (s === 'awaiting_approval' && q) {
    return (
      <div className="pr-next">
        <Approval id={id} d={d} keys={keys} reload={reload} />
        <TestResult id={id} t={d.test} />
      </div>
    );
  }

  if (s === 'planning') {
    return (
      <section className="pr-next" aria-labelledby="pr-next-title">
        <Head title="Planning the ad" s="working" word="Running" />
        <p className="pr-lead">{nowText(d.current) || 'Reading the script.'}</p>
        <p className="pr-help">No video credits are used. Nothing is generated until you approve the quote.</p>
      </section>
    );
  }

  if (s === 'testing') {
    const t = d.test || {};
    return (
      <section className="pr-next" aria-labelledby="pr-next-title">
        <Head title={`Making the ${t.seconds || 10} second test`} s="working" word="Running" />
        <p className="pr-lead">{firstUp(t.current) || 'Making the reference stills it needs.'}</p>
        <p className="pr-help">The test runs the whole pipeline on the opening of the ad{t.resolution ? ` at ${t.resolution}` : ''}. The full ad still waits for your approval.</p>
      </section>
    );
  }

  if (s === 'running' || s === 'resuming') {
    const pausing = !!p.paused;
    return (
      <section className="pr-next" aria-labelledby="pr-next-title">
        <Head title={pausing ? 'Pausing the run' : 'Generating the ad'} s="working" word={pausing ? 'Finishing current clips' : 'Running'} />
        <p className="pr-lead">{nowText(d.current) || 'Working.'}</p>
        <Counts c={c} q={q} />
        <Problems c={c} />
        <div className="cluster">
          {pausing
            ? <Button onClick={resume} busy={busy === 'resume'} disabled={!!busy}>Keep generating</Button>
            : <Button onClick={pause} busy={busy === 'pause'} disabled={!!busy}>Pause</Button>}
        </div>
        <p className="pr-help">{pausing
          ? 'Clips already generating finish first, then the run stops. Nothing new is sent.'
          : 'You can close this page. Pause stops new clips from being sent; clips already generating finish and are kept, never paid for twice.'}</p>
        <Preview rc={d.roughCut} />
      </section>
    );
  }

  if (s === 'paused' || s === 'needs_balance') {
    const topUp = s === 'needs_balance';
    const needs = p.factory?.needs?.usd;
    return (
      <section className="pr-next" aria-labelledby="pr-next-title">
        <Head title={topUp ? 'Needs a Revana top-up' : 'Generation is paused'} s={topUp ? 'waiting' : 'paused'} word={topUp ? 'Waiting for a top-up' : 'Paused'} />
        <p className="pr-lead">{topUp
          ? `${needs ? `The next clips need about ${fmtUsd(needs)} and the Revana balance is lower.` : 'The Revana balance is too low for the next clips.'} Top up on Revana, then press Resume. Finished clips are kept.`
          : 'Nothing new is being sent. Resume picks up where it stopped; finished clips and clips already sent to Revana are kept.'}</p>
        {d.error ? <ErrorBox error={d.error} /> : null}
        <Counts c={c} q={q} />
        <Problems c={c} />
        <div className="cluster">
          <Button variant="primary" onClick={resume} busy={busy === 'resume'} disabled={!both || !!busy}>Resume</Button>
        </div>
        <KeyNote keys={keys} doing="resume" />
        <Preview rc={d.roughCut} />
      </section>
    );
  }

  if (s === 'error') {
    return (
      <section className="pr-next" aria-labelledby="pr-next-title">
        <Head title="The run stopped" s="failed" word="Stopped" />
        <ErrorBox error={d.error || 'The run stopped without a message. The activity log below shows its last steps.'} />
        <p className="pr-lead">{d.approved
          ? 'Press Resume to retry what is missing; finished clips are kept and nothing already made is paid for again. Re-plan only when the message asks for it.'
          : 'Fix what the message points at, then press Re-plan. Planning uses no video credits.'}</p>
        {d.approved ? <Counts c={c} q={q} /> : null}
        {d.approved ? <Problems c={c} /> : null}
        <div className="cluster">
          {d.approved ? <Button variant="primary" onClick={resume} busy={busy === 'resume'} disabled={!both || !!busy}>Resume</Button> : null}
          <Button variant={d.approved ? 'quiet' : 'primary'} onClick={replan} busy={busy === 'plan'} disabled={!claude || !!busy}>Re-plan</Button>
        </div>
        {d.approved ? <KeyNote keys={keys} doing="resume" /> : <KeyNote keys={keys} need={['claude']} doing="re-plan" why="Claude reads the script and plans the clips." />}
      </section>
    );
  }

  if (s === 'done') {
    const hooks = (d.outputs?.hooks || []).length;
    return (
      <section className="pr-next" aria-labelledby="pr-next-title">
        <Head title="The ad is finished" s="done" word="Ready for review" />
        <p className="pr-lead">The full ad{hooks ? ` and ${plural(hooks, 'hook variant')}` : ''} are made, without captions, ready for OnCue. Watch them and leave notes in the Review tab.</p>
        <p className="page-facts">
          <span><b>{fmtUsd(c.spent)}</b> spent{q ? <> of the {fmtUsd(q.total)} quote</> : null}</span>
          <span><b>{c.clipsMade}</b> of {c.clips} clips made</span>
        </p>
        <div className="cluster"><a className="btn btn-primary" href={href.ad(id, 'review')}>Open the Review tab</a></div>
        <Downloads o={d.outputs} />
      </section>
    );
  }

  if (s === 'awaiting_approval') {
    // waiting for approval but the quote is gone: only a new plan can price it again
    return (
      <section className="pr-next" aria-labelledby="pr-next-title">
        <Head title="The quote is missing" s="failed" word="Needs a new plan" />
        <p className="pr-lead">This ad is waiting for approval, but its quote could not be read. Re-plan to price it again; planning uses no video credits.</p>
        <div className="cluster"><Button variant="primary" onClick={replan} busy={busy === 'plan'} disabled={!claude || !!busy}>Re-plan</Button></div>
        <KeyNote keys={keys} need={['claude']} doing="re-plan" why="Claude reads the script and plans the clips." />
      </section>
    );
  }

  return (
    <section className="pr-next" aria-labelledby="pr-next-title">
      <Head title="Not planned yet" s="planned" word="Not started" />
      <p className="pr-lead">Plan and quote reads the script, splits it into clips, plans the reference stills and prices everything with Revana. It uses no video credits, and nothing is generated until you approve the quote.</p>
      <div className="cluster"><Button variant="primary" onClick={plan} busy={busy === 'plan'} disabled={!claude || !!busy}>Plan and quote</Button></div>
      <KeyNote keys={keys} need={['claude']} doing="plan the ad" why="Claude reads the script and plans the clips." />
    </section>
  );
}

function Counts({ c, q }) {
  return (
    <p className="page-facts">
      <span><b>{c.stillsMade}</b> of {c.stills} stills made</span>
      <span><b>{c.clipsMade}</b> of {c.clips} clips made{c.clipsBusy ? <>, <b>{c.clipsBusy}</b> in progress</> : null}</span>
      <span><b>{fmtUsd(c.spent)}</b> spent{q ? <> of the {fmtUsd(q.total)} quote</> : null}</span>
    </p>
  );
}

function Problems({ c }) {
  if (!c.failed.length && !c.stillsFailed.length && !c.held.length) return null;
  const n = c.failed.length; const m = c.stillsFailed.length;
  return (
    <div className="stack pr-problems">
      {m ? (
        <div className="error-box">
          {m === 1 ? 'One reference still' : `${m} reference stills`} could not be made: {c.stillsFailed.map(x => x.label || x.id).join('; ')}.
          {' '}The clips that use {m === 1 ? 'it wait until it exists' : 'them wait until they exist'}, and Resume tries again. The reason is in the Stills list.
        </div>
      ) : null}
      {n ? (
        <div className="error-box">
          {n === 1 ? 'One clip' : `${n} clips`} did not come out: {c.failed.map(x => x.id).join(', ')}.
          {' '}Resume retries {n === 1 ? 'it' : 'them'}; a clip already sent to Revana is collected, never paid for twice. The reason is on each clip below.
        </div>
      ) : null}
      {c.held.length ? (
        <p className="callout">{c.held.map(x => x.id).join(', ')} {c.held.length === 1 ? 'needs' : 'need'} a remake. Nothing was sent while paused; Resume decides again.</p>
      ) : null}
    </div>
  );
}

function testEstimate(d, q, pps) {
  const stills = d.stills || [];
  const byId = Object.fromEntries(stills.map(s => [s.id, s]));
  const first = (d.clips || []).find(c => !c.hook || c.hook === 'H1');
  const need = new Set();
  const add = (sid) => { const s = byId[sid]; if (!s || need.has(sid)) return; need.add(sid); (s.refs || []).forEach(add); };
  (first?.images || []).forEach(im => add(im.id));
  const toMake = [...need].filter(sid => !byId[sid].url).length;
  return { stills: toMake, usd: (pps || 0) * 10 + toMake * (Number(q.stillUsd) || 0.04) };
}

function Approval({ id, d, keys, reload }) {
  const { confirm } = useFeedback();
  const [busy, run] = useAction();
  const q = d.quote;
  const res = d.resolution || q.resolution || '720p';
  const both = !keys || (keys.revana && keys.claude);
  const pps = q.seconds ? q.video / q.seconds : q.pricePerSecond;
  const alt = Math.max(0, (q.hooks?.length || 1) - 1);
  const altSec = Math.max(0, Math.round((q.seconds || 0) - (q.mainSeconds ?? q.seconds ?? 0)));
  // the server's note repeats the list-price sentence; that one is said below in our words
  const extra = String(q.note || '').split(/(?<=\.)\s+/).filter(x => x && !/list price/i.test(x)).join(' ');
  const low = q.balance != null && Number(q.balance) < Number(q.total);
  const test = testEstimate(d, q, pps);
  const after = () => reload(true);

  const reprice = (r) => { if (r === res || busy) return; run('res', () => api.requote(id, r), `Re-priced at ${r}.`).then(after); };
  const livePrice = () => run('res', () => api.requote(id, res), 'Re-priced with the live quote from Revana.').then(after);
  const approve = async () => {
    const ok = await confirm({
      title: `Approve ${fmtUsd(q.total)} and generate the ad?`,
      body: (
        <div className="stack pr-confirm">
          <p className="muted">This makes {plural(q.stillCount, 'reference still')} and {plural(q.clips, 'clip')} ({q.seconds} s of video at {res}) with {q.modelLabel || 'HappyWan'} on Revana, then matches the colour and edits the full ad and its hook variants. Captions are made afterwards with OnCue.</p>
          <p className="muted">The total includes a {fmtUsd(q.buffer)} safety buffer for remaking clips that break the story. You can pause at any time; clips already sent finish and are paid for.</p>
        </div>
      ),
      confirm: 'Approve and generate',
    });
    if (!ok) return;
    await run('approve', () => api.approve(id), 'Approved. The reference stills come first, then the clips in waves.');
    after();
  };
  const makeTest = async () => {
    const ok = await confirm({
      title: 'Make a 10 second test first?',
      body: `This makes the first 10 seconds of the ad at ${res}: ${test.stills ? `${plural(test.stills, 'reference still')} and ` : ''}one 10 second clip, about ${fmtUsd(test.usd)}. It runs the whole pipeline (stills, prompt, generation, checks, colour, edit). The full ad still waits for your approval, and the stills made for the test are reused by it.`,
      confirm: 'Make the test',
    });
    if (!ok) return;
    await run('test', () => api.test(id, 10, res), 'Making the 10 second test. It shows in the Review tab when it is ready.');
    after();
  };

  return (
    <section className="panel pr-approve" aria-labelledby="pr-next-title">
      <div className="pr-next-head">
        <h2 className="pr-next-title" id="pr-next-title">Approve the quote</h2>
        <Status s="awaiting_approval" />
      </div>
      <p className="pr-lead">Nothing has been made yet. Approving makes every reference still not made yet and every clip, then matches the colour and edits the full ad and its hook variants, in one run. Captions are made afterwards with OnCue.</p>

      <dl className="pr-sheet">
        <div className="pr-sheet-row">
          <dt>Video</dt>
          <dd className="pr-sheet-how"><span className="num">{q.seconds}</span> s in {plural(q.clips, 'clip')} at <span className="num">{rate(pps)}</span> per second</dd>
          <dd className="pr-sheet-usd">{fmtUsd(q.video - (q.refVideo || 0))}</dd>
        </div>
        {q.refSeconds > 0 ? (
          <div className="pr-sheet-row">
            <dt>Reference videos</dt>
            <dd className="pr-sheet-how"><span className="num">{Math.round(q.refSeconds)}</span> s of the reference ad's matching scenes sent with {plural(q.refClips, 'clip')}; Revana bills them at <span className="num">{rate(pps)}</span> per second too</dd>
            <dd className="pr-sheet-usd">{fmtUsd(q.refVideo)}</dd>
          </div>
        ) : null}
        <div className="pr-sheet-row">
          <dt>Reference stills</dt>
          <dd className="pr-sheet-how">{plural(q.stillCount, 'still')} at <span className="num">{fmtUsd(q.stillUsd)}</span> each</dd>
          <dd className="pr-sheet-usd">{fmtUsd(q.stills)}</dd>
        </div>
        <div className="pr-sheet-row">
          <dt>Safety buffer</dt>
          <dd className="pr-sheet-how">10% of the video, for remaking clips that break the story</dd>
          <dd className="pr-sheet-usd">{fmtUsd(q.buffer)}</dd>
        </div>
        <div className="pr-sheet-row is-total">
          <dt>Total</dt>
          <dd className="pr-sheet-how">{res}, {q.modelLabel || 'HappyWan'} on Revana</dd>
          <dd className="pr-sheet-usd">{fmtUsd(q.total)}</dd>
        </div>
      </dl>

      <div className="pr-sheet-notes pr-help">
        <p>
          {q.mainSeconds != null ? <>Of the <span className="num">{fmtTime(q.seconds)}</span> of video, <span className="num">{fmtTime(q.mainSeconds)}</span> is the main ad{alt && altSec ? <> and <span className="num">{altSec}</span> s {alt === 1 ? 'is' : 'are'} {plural(alt, 'alternate hook')}</> : null}. </> : null}
          {extra}
        </p>
        {q.listPrice ? (
          <p>
            These are Revana&rsquo;s list prices.{' '}
            {keys?.revana
              ? <>The Revana key is saved, so the live quote can replace them. <Button size="sm" variant="quiet" onClick={livePrice} busy={busy === 'res'} disabled={!!busy}>Get the live price</Button></>
              : <>The live quote replaces them once the Revana key is saved in <a href={href.settings()}>Settings</a>.</>}
          </p>
        ) : null}
        {q.balance != null ? <p>Revana balance when this was priced: <span className="num">{fmtUsd(q.balance)}</span>.</p> : null}
      </div>
      {low ? <p className="callout">The Revana balance is lower than this quote. The run stops before any wave it cannot pay for, so top up on Revana first.</p> : null}

      <div className="pr-controls">
        <div className="field">
          <span className="field-label">Resolution</span>
          <Seg label="Resolution" options={RES} value={res} onChange={reprice} />
          <span className="field-help" aria-live="polite">{busy === 'res'
            ? <span className="status" data-s="working">Re-pricing</span>
            : '720p is recommended: the team downloads videos in 720p only. Changing it re-prices the quote.'}</span>
        </div>
        <div className="cluster">
          <Button onClick={makeTest} busy={busy === 'test'} disabled={!both || !!busy}>Make a 10 s test first</Button>
          <Button variant="primary" size="lg" price={fmtUsd(q.total)} onClick={approve} busy={busy === 'approve'} disabled={!both || !!busy}>Approve and generate</Button>
        </div>
      </div>
      <KeyNote keys={keys} doing="approve the quote or make a test" />
    </section>
  );
}

function TestResult({ id, t }) {
  if (!t || t.status === 'running') return null;
  if (t.status === 'error') {
    return <div className="error-box">The {t.seconds || 10} second test stopped: {t.error || 'no reason was given'}. Make the test again, or approve the full ad.</div>;
  }
  if (t.status !== 'done') return null;
  return (
    <p className="callout is-done">
      The {t.seconds} second test at {t.resolution} is ready{t.qc?.score != null ? <>; the clip check gave it <span className="num">{t.qc.score}</span> of 10</> : null}.
      {t.spent != null ? <> It cost <span className="num">{fmtUsd(t.spent)}</span>.</> : null}
      {' '}<a href={href.ad(id, 'review')}>Watch it in the Review tab</a>.
    </p>
  );
}

function Preview({ rc }) {
  if (!rc?.url) return null;
  return (
    <details className="more">
      <summary>Watch the preview so far: {rc.clips} of {rc.total} clips, <span className="num">{fmtTime(rc.duration)}</span></summary>
      <div className="player pr-preview-player"><video src={rc.url} controls playsInline preload="metadata" aria-label="Preview of the clips made so far" /></div>
      <p className="pr-help">The finished clips stitched in script order. A rough edit: the colour match and the final checks come at the end.</p>
    </details>
  );
}

function Downloads({ o }) {
  if (!o) return null;
  const hookName = (h) => `Hook ${String(h.id).replace(/\D/g, '') || h.id} variant`;
  const files = [
    ...(o.oncue?.files || []).map(x => [`Download ${x.name} for OnCue`, x.url]),
    !o.oncue?.files?.length && o.captioned?.url && ['Download the full ad (text cards, no captions)', o.captioned.url],
    o.full?.url && ['Download the full ad without text cards', o.full.url],
    ...(o.hooks || []).flatMap(h => [
      !o.oncue?.files?.length && h.captioned?.url && [`Download the ${hookName(h)} (text cards, no captions)`, h.captioned.url],
      h.full?.url && [`Download the ${hookName(h)} without text cards`, h.full.url],
    ]),
    o.report?.url && ['Download the production report', o.report.url],
  ].filter(Boolean);
  if (!files.length) return null;
  return (
    <div className="pr-files" id="pr-files">
      <h3 className="pr-sub">Files</h3>
      <ul className="pr-list">{files.map(([label, url]) => <li key={url}><a href={url} download>{label}</a></li>)}</ul>
    </div>
  );
}

/* ---------------------------------------------------------------- the 13 stages */
function currentStage(d) {
  const stages = d.stages || [];
  const running = stages.filter(s => s.status === 'running').map(s => s.n);
  if (running.length) {
    const m = /^(\d+)\./.exec(d.current || '');
    const n = m ? Number(m[1]) : NaN;
    return running.includes(n) ? n : running[running.length - 1];
  }
  if (d.status === 'awaiting_approval') return stages.find(s => s.status !== 'done')?.n ?? null;
  return null;
}

function stageState(st, status, isCur) {
  if (st.status === 'done') return ['done', 'Done'];
  if (st.status === 'running') {
    if (status === 'paused') return ['paused', 'Paused'];
    if (status === 'needs_balance') return ['waiting', 'Waiting for a top-up'];
    if (status === 'error') return ['failed', 'Stopped'];
    if (status === 'testing') return ['working', 'Testing'];
    return ['working', 'Running'];
  }
  if (isCur && status === 'awaiting_approval') return ['waiting', 'Waits for your approval'];
  return ['planned', 'Not started'];
}

function Stages({ d, id, onGo }) {
  const stages = d.stages || [];
  const cur = currentStage(d);
  return (
    <>
      <h2 className="section-title" id="pr-stages-title">Stages</h2>
      <p className="pr-help pr-stages-note">Stages 1 to 3 are free. Stages 4 to 13 run in one take after you approve the quote. Click a stage to see its work.</p>
      <ol className="steps pr-steps">
        {stages.map(st => {
          const isCur = st.n === cur;
          const [s, word] = stageState(st, d.status, isCur);
          const g = STAGE_GO[st.n];
          const text = (
            <span className="pr-step-text">
              <span className="pr-step-head"><span className="step-title">{st.name}</span><Status s={s}>{word}</Status></span>
              {st.note ? <span className="step-body">{firstUp(st.note)}</span> : null}
              {isCur && STAGE_HELP[st.n] ? <span className="step-body">{STAGE_HELP[st.n]}</span> : null}
            </span>
          );
          return (
            <li key={st.n} className={`step is-${s}${isCur ? ' is-current' : ''}${g ? ' is-link' : ''}`} aria-current={isCur ? 'step' : undefined}
              onClick={g ? (e) => { if (e.target.closest('.pr-stage-go')) return; e.currentTarget.querySelector('.pr-stage-go')?.click(); } : undefined}>
              {g?.tab ? <a className="pr-stage-go" href={href.ad(id, g.anchor ? `${g.tab}/${g.anchor}` : g.tab)} title={g.title}>{text}</a>
                : g ? <button type="button" className="pr-stage-go" onClick={() => onGo(st.n)} title={g.title}>{text}</button>
                  : text}
            </li>
          );
        })}
      </ol>
    </>
  );
}

/* ---------------------------------------------------------------- clips */
function ClipList({ clips, pps }) {
  if (!clips.length) return <Empty title="No clips planned yet">The clip plan appears here after Plan and quote.</Empty>;
  return <ol className="rows pr-list" aria-label="Clips">{clips.map(c => <ClipRow key={c.id} c={c} pps={pps} />)}</ol>;
}

function ClipRow({ c, pps }) {
  const [s, word] = clipState(c.status);
  const working = s === 'working';
  const sent = !!c.video || working || c.status === 'done';
  return (
    <li className={`row pr-clip${c.video ? ' has-video' : ''}`} id={`clip-${c.id}`}>
      {c.video ? (
        <div className="player pr-clip-player">
          <video src={c.video} controls playsInline preload="metadata" aria-label={`Clip ${c.id}, ${kindWord(c)}`} />
        </div>
      ) : null}
      <div className="stack pr-row-body">
        <div className="row-head">
          <span className="row-id">{c.id}</span>
          <h3 className="row-title">{c.scene ? c.scene.split(' · ').join(': ') : kindWord(c)}</h3>
          {c.product ? <Gel title="This clip shows the product" /> : null}
          <Status s={s}>{word}</Status>
          {c.remade ? <span className="tag">Remade once</span> : null}
        </div>
        {c.summary ? <p className="pr-summary">{c.summary}</p> : null}
        <p className="clip-meta">
          <span><b className="num">{fmtSec(c.duration)}</b> long</span>
          {c.words ? <span><b className="num">{c.words}</b> words</span> : null}
          <span>{c.voices?.length ? <>Voices: <b>{c.voices.join(', ')}</b></> : 'No one speaks'}</span>
          <span>{c.cost > 0
            ? <>Cost <b className="num">{fmtUsd(c.cost)}</b></>
            : pps ? <>About <b className="num">{fmtUsd(pps * (c.duration || 0))}</b> to make</> : 'Not charged yet'}</span>
        </p>
        {working && c.provider ? <p className="pr-help">Revana: {c.provider}</p> : null}
        {c.error ? (
          <div className="error-box">
            {c.error}
            {['failed', 'stalled'].includes(c.status) ? ' Resume retries it; a clip already sent to Revana is collected, never paid for twice.' : ''}
          </div>
        ) : null}
        {c.images?.length ? <Refs images={c.images} /> : null}
        {c.qc ? <Qc qc={c.qc} /> : null}
        {c.prompt ? (
          <details className="more">
            <summary>{sent ? 'The prompt that was sent' : 'The prompt, written and not sent yet'}</summary>
            <div className="pr-prompt"><p className="prompt-text">{c.prompt}</p></div>
            <CopyButton text={c.prompt} label="Copy the prompt" />
          </details>
        ) : null}
      </div>
    </li>
  );
}

function Refs({ images }) {
  return (
    <ul className="pr-list pr-refs" aria-label="Reference images, numbered as in the prompt">
      {images.map((im, i) => (
        <li className="ref" key={`${im.id}-${i}`} title={tidy(im.label)}>
          <Thumb url={im.url} n={i + 1} size="sm" alt={tidy(im.label)} label={im.url ? tidy(im.label) : 'Not made yet'} />
          <span>{short(im.label, 90)}</span>
        </li>
      ))}
    </ul>
  );
}

function Qc({ qc }) {
  const issues = Array.isArray(qc.issues) ? qc.issues.filter(Boolean) : [];
  const lines = Array.isArray(qc.lines) ? qc.lines.filter(l => l && typeof l === 'object' && l.status && l.status !== 'ok') : [];
  const range = (i) => (Number.isFinite(i.start) && Number.isFinite(i.end) ? `${i.start.toFixed(1)} to ${i.end.toFixed(1)} s` : '');
  return (
    <div className="pr-qc">
      <p>
        {qc.score != null ? <>The clip check gave it <b className="num">{qc.score}</b> of 10</> : 'The clip check gave no score'}
        {qc.summary ? `: ${qc.summary}` : '.'}
      </p>
      {issues.length ? (
        <ul className="pr-list pr-issues" aria-label="What the check found">
          {issues.map((i, k) => (
            <li key={k}>
              <span className={`tag${i.severity === 'story' ? ' tag-fail' : ''}`}>{SEVERITY[i.severity] || firstUp(i.severity || 'Note')}</span>
              {range(i) ? <span className="num faint">{range(i)}</span> : null}
              <span>{i.description}{i.fix && FIX[i.fix] ? `. Fix: ${FIX[i.fix]}.` : ''}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {lines.length ? (
        <ul className="pr-list pr-issues" aria-label="Lines not heard as written">
          {lines.map((l, k) => (
            <li key={l.id || k}>
              <span className={`tag${l.status === 'missing' ? ' tag-fail' : ''}`}>{l.status === 'missing' ? 'Line missing' : 'Line changed'}</span>
              <span>{l.speaker ? `${l.speaker}: ` : ''}<span className="pr-spoken">{l.text}</span>{l.heard ? <> (heard <span className="pr-spoken">{l.heard}</span>)</> : null}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/* ---------------------------------------------------------------- stills */
function StillList({ id, stills, photos, busy: stageBusy }) {
  const [busy, run] = useAction();
  if (!stills.length) return <Empty title="No reference stills planned yet">The stills are planned with the clips in Plan and quote.</Empty>;
  const names = Object.fromEntries([...photos.map(ph => [ph.id, ph.label]), ...stills.map(s => [s.id, s.label])]);
  const ids = new Set(stills.map(s => s.id));
  const base = stills.filter(s => !(s.refs || []).some(r => ids.has(r)));
  const baseLeft = base.filter(s => !s.url).length;
  const left = stills.filter(s => !s.url).length;
  const working = stageBusy || !!busy;
  const start = (key, body, msg) => run(key, () => api.makeStills(id, body), msg);
  return (
    <div className="stack" style={{ '--gap': '14px' }}>
      <div className="cluster" style={{ justifyContent: 'space-between' }}>
        <p className="muted small prose">Made on Google Flow with Nano Banana 3 through FlowPilot (free), each checked by Claude and redone up to three times. Make the base layer first: every other still is made from it.</p>
        <div className="cluster">
          <Button variant={baseLeft ? 'primary' : undefined} busy={busy === 'base'} disabled={working || !baseLeft} onClick={() => start('base', { scope: 'base' }, 'Making the base stills on Flow')}>
            {baseLeft ? `Make the base stills (${baseLeft})` : 'Base stills made'}
          </Button>
          <Button variant={!baseLeft && left ? 'primary' : undefined} busy={busy === 'all'} disabled={working || !left || !!baseLeft} title={baseLeft ? 'Make and check the base stills first' : ''} onClick={() => start('all', { scope: 'all' }, 'Making the remaining stills on Flow')}>
            {left ? `Make every still left (${left})` : 'Every still made'}
          </Button>
        </div>
      </div>
      {stageBusy ? <p className="callout small" role="status">Stills are being made on Google Flow. They appear here as each one passes its check.</p> : null}
      <ol className="rows pr-list" aria-label="Reference stills">{stills.map(s => <StillRow key={s.id} s={s} names={names} canRedo={!working} onRedo={(note) => start(`redo-${s.id}`, { ids: [s.id], note }, `Redoing ${s.id} on Flow`)} />)}</ol>
    </div>
  );
}

function RedoForm({ onRedo, disabled }) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  if (!open) return <div><Button size="sm" variant="quiet" disabled={disabled} onClick={() => setOpen(true)}>Redo</Button></div>;
  return (
    <form className="stack" style={{ '--gap': '8px', maxWidth: 640 }} onSubmit={e => { e.preventDefault(); onRedo(note); setOpen(false); setNote(''); }}>
      <p className="field-label">What should change? (optional)</p>
      <textarea className="textarea" aria-label="What should change in this still" style={{ minHeight: 70 }} value={note} onChange={e => setNote(e.target.value)} placeholder="For example: his hair shorter, the eyes darker brown." />
      <div className="cluster">
        <Button size="sm" variant="primary" type="submit" disabled={disabled}>Redo this still</Button>
        <Button size="sm" variant="quiet" onClick={() => { setOpen(false); setNote(''); }}>Cancel</Button>
      </div>
    </form>
  );
}

function StillRow({ s, names, canRedo, onRedo }) {
  const [st, word] = s.url ? ['done', 'Made'] : s.error ? ['failed', 'Failed'] : ['planned', 'Not made yet'];
  const issues = Array.isArray(s.check?.issues) ? s.check.issues.filter(Boolean) : [];
  const thumb = <Thumb url={s.url} alt={s.label} label={s.error ? 'Failed' : 'Not made yet'} />;
  return (
    <li className="row pr-still" id={`still-${s.id}`}>
      {s.url ? <a href={s.url} target="_blank" rel="noreferrer" aria-label={`Open ${s.label} at full size`}>{thumb}</a> : thumb}
      <div className="stack pr-row-body">
        <div className="row-head">
          <h3 className="row-title">{s.label || s.id}</h3>
          <span className="row-id">{s.id}</span>
        </div>
        <p className="clip-meta">
          <span>{STILL_KIND[s.kind] || firstUp(String(s.kind || 'Still').replace(/_/g, ' '))}</span>
          <Status s={st}>{word}</Status>
          {s.attempts ? <span>{plural(s.attempts, 'attempt')}</span> : null}
        </p>
        {s.error ? <div className="error-box">{s.error}</div> : null}
        {s.check ? (
          <div className="pr-qc">
            <p>{s.check.pass ? 'Passed the vision check.' : s.url ? 'Flagged by the vision check, and used anyway after the last attempt.' : 'Flagged by the vision check.'}</p>
            {issues.length ? <ul className="pr-list pr-issues">{issues.map((x, i) => <li key={i}>{x}</li>)}</ul> : null}
          </div>
        ) : null}
        {s.refs?.length ? <p className="pr-help">Made from: {s.refs.map(r => short(names[r] || r)).join('; ')}</p> : null}
        {s.url || s.error ? <RedoForm onRedo={onRedo} disabled={!canRedo} /> : null}
      </div>
    </li>
  );
}

/* ---------------------------------------------------------------- voices */
function VoiceList({ voices, clips }) {
  if (!voices.length) return <Empty title="No voice samples yet">A sample of each character&rsquo;s voice is cut from the first clip they speak in, so every voice stays the same across the ad.</Empty>;
  const byId = Object.fromEntries(clips.map(c => [c.id, c]));
  return (
    <ol className="rows pr-list" aria-label="Voice samples">
      {voices.map(v => {
        const from = byId[v.fromClip];
        return (
          <li className="row pr-voice" key={v.id}>
            <div>
              <h3 className="row-title">{v.name}</h3>
              <p className="pr-help">
                {v.seconds ? <><span className="num">{fmtSec(v.seconds)}</span>{v.fromClip ? ', ' : ''}</> : null}
                {v.fromClip ? `cut from clip ${v.fromClip}` : null}
              </p>
            </div>
            <div className="stack pr-row-body">
              {v.url ? <audio controls preload="none" src={v.url} aria-label={`${v.name}, voice sample`} /> : <p className="muted">The sample file is missing on this computer.</p>}
              {from?.summary ? <p className="pr-help">{short(from.summary, 160)}</p> : null}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

/* ---------------------------------------------------------------- spend and activity */
function Spend({ spend, q, approved }) {
  const items = spend?.items || [];
  if (!items.length) {
    return <Empty title="Nothing charged yet">Revana charges show here as the stills and clips are made{q ? `. The quote is ${fmtUsd(q.total)}${approved ? '' : ' and is not approved yet'}` : ''}.</Empty>;
  }
  return (
    <div className="stack">
      <p className="page-facts">
        <span><b>{fmtUsd(spend.total)}</b> spent on this ad</span>
        {q ? <span>Quote <b>{fmtUsd(q.total)}</b>{approved ? '' : ', not approved yet'}</span> : null}
      </p>
      <ol className="pr-list pr-ledger" aria-label="Charges">
        {items.slice().reverse().map((r, i) => (
          <li key={`${r.t}-${i}`}>
            <time dateTime={iso(r.t)}>{fmtDate(r.t)}</time>
            <span>{r.label || r.out || 'Charge'}</span>
            <span className="faint">{r.model || ''}</span>
            <span className="num">{fmtUsd(r.cost_usd || 0)}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

function Activity({ log }) {
  const rows = (log || []).slice().reverse();
  if (!rows.length) return <Empty title="Nothing has happened yet">Every step of planning and generation is written here as it happens.</Empty>;
  return (
    <div className="log pr-log">
      {rows.map((l, i) => {
        const level = l.level === 'error' ? 'error' : l.level === 'warn' ? 'warn' : '';
        return (
          <div key={`${l.t}-${i}`} className={`log-row${level ? ` is-${level}` : ''}`}>
            <time dateTime={iso(l.t)} title={fmtDate(l.t)}>{fmtClock(l.t)}</time>
            <span>{level ? <span className="sr-only">{level === 'error' ? 'Error: ' : 'Warning: '}</span> : null}{l.msg}</span>
          </div>
        );
      })}
    </div>
  );
}
