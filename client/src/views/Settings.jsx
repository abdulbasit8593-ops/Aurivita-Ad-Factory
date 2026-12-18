import React, { useState } from 'react';
import { api, useData } from '../api.js';
import { Button, ErrorBox, Loading, Section, Status, useAction, useFeedback } from '../ui.jsx';
import { useApp } from '../App.jsx';
import './pages.css';

// Settings: the Revana key, the Claude Code and FlowPilot connections, the fixed models and the resolution new ads are planned at.
// Keys: the server keeps a masked echo but an empty string WIPES a key (server/lib/store.js saveSettings),
// so a key field is only ever sent when someone typed a new key, or as '' after "Remove the key".

const usd = (n, digits = 2) => `$${Number(n).toFixed(digits)}`;
const perSecond = (n) => `${usd(n, 3)} per second`;

const RESOLUTIONS = [
  { id: '480p', note: 'Half the price of 720p, with a softer picture.' },
  { id: '720p', note: "The team's standard. Videos are always downloaded in 720p." },
  { id: '1080p', note: 'Twice the price of 720p.' },
];

/** Revana's live price per second at 720p, whatever shape it comes in. */
function livePrice(price) {
  if (typeof price === 'number') return price;
  if (price && typeof price === 'object' && price['720p'] != null) return Number(price['720p']);
  return null;
}

async function checkRevana() {
  try {
    const r = await api.revana();
    if (!r?.connected) return { ok: false, lines: ['No Revana key is saved yet, so there is nothing to check.'] };
    const lines = [];
    let ok = true;
    const balance = Number(r.balance?.available_usd);
    if (r.balance && Number.isFinite(balance)) lines.push(`Balance: ${usd(balance)} available.`);
    else { ok = false; lines.push('Revana did not return a balance, so the key may be wrong. Paste it again and save it, or check again later if Revana is down.'); }
    if (r.model?.missing) { ok = false; lines.push("HappyWan is missing from Revana's model list right now, so no clips can be made. Check again later."); }
    else { const p = livePrice(r.model?.price); if (p != null && Number.isFinite(p)) lines.push(`HappyWan: ${perSecond(p)} at 720p.`); }
    return { ok, lines };
  } catch (e) {
    return { ok: false, lines: [`Could not check Revana: ${e.message}`] };
  }
}

async function checkClaude() {
  try {
    const r = await api.pingClaude();
    return { ok: true, lines: [`The Claude key works: ${r?.model || 'Claude'} answered.`] };
  } catch (e) {
    return { ok: false, lines: [`Claude did not answer: ${e.message}`] };
  }
}

function KeyForm({ id, name, field, saved, purpose, placeholder, removeNote, checkLabel, onCheck, onChanged }) {
  const { confirm, toast } = useFeedback();
  const [busy, run] = useAction();
  const [value, setValue] = useState('');
  const [result, setResult] = useState(null);

  const save = async (e) => {
    e.preventDefault();
    const key = value.trim();
    if (!key || busy) return;
    const r = await run('save', () => api.saveSettings({ [field]: key }), `${name} key saved.`);
    if (r) { setValue(''); setResult(null); await onChanged(); }
  };

  const remove = async () => {
    const ok = await confirm({ title: `Remove the ${name} key?`, body: removeNote, confirm: 'Remove the key', danger: true });
    if (!ok) return;
    const r = await run('remove', () => api.saveSettings({ [field]: '' }));
    if (!r) return;
    setResult(null);
    await onChanged();
    const stillSet = field === 'anthropicApiKey' ? r.hasClaudeKey : r.hasRevanaKey;
    toast(stillSet
      ? `The saved ${name} key was removed, but this computer also sets one in its environment (ANTHROPIC_API_KEY), so a key is still in use. Remove it there to stop it.`
      : `${name} key removed.`);
  };

  const check = async () => {
    setResult(null);
    const r = await run('check', onCheck);
    if (r) setResult(r);
  };

  return (
    <form className="row pg-key" onSubmit={save} aria-labelledby={`${id}-title`}>
      <div className="pg-key-head">
        <h3 className="pg-key-title" id={`${id}-title`}>{name}</h3>
        <Status s={saved ? 'done' : 'planned'}>{saved ? 'Key saved' : 'No key yet'}</Status>
      </div>
      <p className="muted">{purpose}</p>
      <div className="field">
        <label className="field-label" htmlFor={id}>{saved ? `Replace the ${name} key` : `${name} API key`}</label>
        <div className="pg-key-entry">
          <input
            id={id}
            name={id}
            className="input"
            type="password"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder={placeholder}
            autoComplete="new-password"
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
          />
          <Button type="submit" variant="primary" busy={busy === 'save'} disabled={!!busy || !value.trim()}>
            {saved ? 'Save the new key' : 'Save the key'}
          </Button>
        </div>
        <div className="field-help">
          {saved ? 'The saved key is never shown. Leaving this field empty keeps it.' : 'Paste the key, then save it.'}
        </div>
      </div>
      <div className="cluster">
        <Button onClick={check} busy={busy === 'check'} disabled={!!busy || !saved}>{checkLabel}</Button>
        {saved
          ? <Button variant="danger" onClick={remove} busy={busy === 'remove'} disabled={!!busy}>Remove the key</Button>
          : <span className="pg-needs">Save a key first, then check it.</span>}
      </div>
      {result ? (
        <div className={`callout pg-result${result.ok ? ' is-done' : ' is-fail'}`} role="status">
          {result.lines.map((line, i) => <p key={i}>{line}</p>)}
        </div>
      ) : null}
    </form>
  );
}

async function checkClaudeCode() {
  try {
    const r = await api.pingClaude();
    if (r?.ok === false) return { ok: false, lines: [r.error || 'Claude Code did not answer.'] };
    return { ok: true, lines: [`${r?.version || 'Claude Code'} answered with ${r?.model || 'its default model'}.`] };
  } catch (e) {
    return { ok: false, lines: [`Claude Code did not answer: ${e.message}`, 'Open a terminal, run "claude" once and sign in, then check again.'] };
  }
}

async function checkFlowPilot() {
  try {
    const r = await api.flowpilot();
    if (!r?.online) return { ok: false, lines: [r?.error || 'FlowPilot is not running.', `Looked for it at ${r?.url || 'http://127.0.0.1:8001/mcp/'}.`] };
    const s = r.status || {};
    const acct = s.account?.email || s.email || (typeof s.account === 'string' ? s.account : '');
    const credits = s.account?.credits ?? s.credits ?? s.credit_balance ?? s.balance;
    return { ok: true, lines: [`FlowPilot is running${acct ? ` on ${acct}` : ''}.`, credits != null ? `Flow credits: ${credits}.` : 'Connected.', `Stills will use ${r.model}.`] };
  } catch (e) {
    return { ok: false, lines: [`FlowPilot did not answer: ${e.message}`] };
  }
}

/** A connection without a key: what it does, and a check button with its result. */
function ConnectionRow({ name, purpose, checkLabel, onCheck }) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  return (
    <div className="row" style={{ gridTemplateColumns: 'minmax(0,1fr)' }}>
      <div className="stack" style={{ '--gap': '8px' }}>
        <div className="row-head"><h3 className="row-title">{name}</h3>{result ? <span className="status" data-s={result.ok ? 'done' : 'failed'}>{result.ok ? 'Connected' : 'Not connected'}</span> : null}</div>
        <p className="muted prose">{purpose}</p>
        <div className="cluster">
          <button type="button" className="btn btn-sm" disabled={busy} onClick={async () => { setBusy(true); setResult(await onCheck()); setBusy(false); }}>
            {busy ? <span className="spinner" aria-hidden="true" /> : null}{checkLabel}
          </button>
        </div>
        {result ? <div className={result.ok ? 'callout is-done' : 'callout is-fail'} role="status">{result.lines.map((l, i) => <p key={i} className="small">{l}</p>)}</div> : null}
      </div>
    </div>
  );
}

export default function Settings() {
  const { settings, refreshSettings } = useApp();
  const { data: info, error: infoError } = useData(api.info);
  const [busy, run] = useAction();
  const [picked, setPicked] = useState(null);

  const models = info?.models || {};
  const prices = models.pricePerSecond || {};
  const current = picked || settings?.factoryResolution || '720p';

  // new ad plans read factoryResolution; videoResolution is kept the same so every path agrees
  const pick = async (res) => {
    if (res === current || busy) return;
    setPicked(res);
    const r = await run('res', () => api.saveSettings({ factoryResolution: res, videoResolution: res }), `New ads will be planned at ${res}.`);
    if (r) await refreshSettings();
    setPicked(null);
  };

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="page-title">Settings</h1>
          <p className="page-sub">What the factory runs on: Revana for videos, Claude Code for planning and checks, FlowPilot for stills.</p>
        </div>
      </div>

      {!settings ? (infoError ? <ErrorBox error={infoError} /> : <Loading label="Loading the settings" />) : (
        <>
          <Section title="Connections" note="What the factory runs on. Everything stays on this laptop; only Revana needs a key.">
            <div className="rows">
              <KeyForm
                id="revana-key"
                name="Revana"
                field="videoApiKey"
                saved={!!settings.hasRevanaKey}
                purpose="Revana makes the videos with HappyWan and quotes what each one costs."
                placeholder={settings.hasRevanaKey ? 'Paste a new key to replace the saved one' : 'Paste the Revana API key'}
                removeNote="No video can be generated or priced until a Revana key is saved again."
                checkLabel="Check Revana balance"
                onCheck={checkRevana}
                onChanged={refreshSettings}
              />
              <ConnectionRow
                name="Claude Code"
                purpose="Claude reads the scripts, plans the clips, writes the prompts and checks every still and clip. It runs through Claude Code on this laptop with your own sign-in, so no API key is needed."
                checkLabel="Check Claude Code"
                onCheck={checkClaudeCode}
              />
              <ConnectionRow
                name="FlowPilot"
                purpose="Every reference still is made on Google Flow with Nano Banana 3 through FlowPilot, in your own Chrome. FlowPilot must be running when stills are made."
                checkLabel="Check FlowPilot"
                onCheck={checkFlowPilot}
              />
            </div>
          </Section>

          <Section title="Models" note="Fixed for every ad.">
            <div className="stack" style={{ '--gap': '24px' }}>
              <ErrorBox error={infoError} />
              <dl className="kv">
                <dt>Clips</dt>
                <dd>{models.videoLabel || 'HappyWan (Wan 4)'} on Revana, up to {models.maxClip || 45} s a clip</dd>
                <dt>Stills</dt>
                <dd>{settings.stillModel || 'Nano Banana 3'} on Google Flow through FlowPilot, in 4K</dd>
                <dt>Thinking and checks</dt>
                <dd>Claude Code on this laptop</dd>
                <dt>Captions</dt>
                <dd>Not made here: finished ads are exported clean for OnCue</dd>
              </dl>
              <fieldset className="pg-res">
                <legend className="field-label">Resolution new ads are planned at</legend>
                {RESOLUTIONS.map((r) => (
                  <label key={r.id} className={`pg-res-opt${current === r.id ? ' is-on' : ''}`}>
                    <input type="radio" name="resolution" value={r.id} checked={current === r.id} disabled={busy === 'res'} onChange={() => pick(r.id)} />
                    <span className="pg-res-name">{r.id}</span>
                    <span className="num">{prices[r.id] != null ? perSecond(prices[r.id]) : ''}</span>
                    <span className="pg-res-desc">{r.note}</span>
                  </label>
                ))}
                <p className="field-help pg-res-help">List prices. Each ad is quoted at Revana's live price when it is planned.</p>
              </fieldset>
            </div>
          </Section>
        </>
      )}
    </div>
  );
}
