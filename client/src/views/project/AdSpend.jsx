import React, { useEffect, useMemo } from 'react';
import { api, useData, fmtDate, fmtSec, plural } from '../../api.js';
import { usePulse, href } from '../../App.jsx';
import { Empty, ErrorBox, Loading, Section } from '../../ui.jsx';
import '../pages.css';

/* The ad's Spend tab (2026-12-15, the user: "a total spend tab that takes care of all the spend that we have done from
   start to finish for a single video"). Everything Revana charged for this ad, from GET /api/projects/:id/spend
   (server/factory/spendview.js): the total against the quote, where the money went, each day, each clip, and every
   charge in order with a running total. */

const KIND = {
  clip: ['Clips, first takes', 'first take'],
  remake: ['Remakes and retakes', 'remake'],
  replaceShot: ['Replacement shots', 'replacement shot'],
  replaceStill: ['Start pictures for replacement shots', 'start picture'],
  fix: ['Review fixes', 'review fix'],
  still: ['Reference stills', 'reference still'],
  test: ['Test clips', 'test clip'],
  other: ['Other', 'other'],
};
const ORDER = ['clip', 'remake', 'replaceShot', 'replaceStill', 'fix', 'still', 'test', 'other'];
const usd = (x) => `$${(Math.round((Number(x) || 0) * 100) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const iso = (t) => { const d = new Date(t); return Number.isNaN(d.getTime()) ? undefined : d.toISOString(); };
const dayKey = (t) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const dayName = (t) => new Date(t).toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' });
const pct = (a, b) => { if (!(b > 0)) return ''; const x = (a / b) * 100; return x > 0 && x < 1 ? 'under 1%' : `${Math.round(x)}%`; };

function what(r) {
  const n = r.part ? ` ${r.part}` : '';
  switch (r.kind) {
    case 'clip': return `Clip ${r.clip}, first take`;
    case 'remake': return `Clip ${r.clip}, remake`;
    case 'replaceShot': return `Replacement shot${n} for ${r.clip}`;
    case 'replaceStill': return `Start picture for replacement shot${n} of ${r.clip}`;
    case 'fix': return `Review fix for ${r.clip}${r.part ? `, try ${r.part}` : ''}`;
    case 'still': return `Reference still ${r.still}`;
    case 'test': return `Test clip ${r.clip}`;
    default: return r.label || 'Charge';
  }
}

export default function AdSpend({ id }) {
  const pulse = usePulse(id);
  const { data, error, loading, reload } = useData(() => api.adSpend(id), [id]);
  useEffect(() => { if (pulse) reload(true); }, [pulse]); // eslint-disable-line react-hooks/exhaustive-deps

  const view = useMemo(() => {
    if (!data?.rows?.length) return null;
    const rows = data.rows;
    const total = rows.reduce((a, r) => a + r.usd, 0);
    const kinds = new Map(); const days = new Map(); const clips = new Map();
    for (const r of rows) {
      const k = kinds.get(r.kind) || { kind: r.kind, usd: 0, jobs: 0 }; k.usd += r.usd; k.jobs += 1; kinds.set(r.kind, k);
      const dk = dayKey(r.t); const d = days.get(dk) || { key: dk, t: r.t, usd: 0, jobs: 0 }; d.usd += r.usd; d.jobs += 1; days.set(dk, d);
      if (r.clip) {
        const c = clips.get(r.clip) || { id: r.clip, usd: 0, jobs: 0, by: {} };
        c.usd += r.usd; c.jobs += 1; c.by[r.kind] = (c.by[r.kind] || 0) + r.usd; clips.set(r.clip, c);
      }
    }
    let run = 0;
    const ledger = rows.map(r => { run += r.usd; return { ...r, running: run }; });
    const order = Object.fromEntries((data.plan || []).map(p => [p.id, p.n]));
    const clipList = [...clips.values()].sort((a, b) => (order[a.id] ?? 1e9) - (order[b.id] ?? 1e9) || a.id.localeCompare(b.id));
    return {
      total, jobs: rows.length, first: rows[0].t, last: rows[rows.length - 1].t,
      kinds: ORDER.map(k => kinds.get(k)).filter(Boolean),
      days: [...days.values()].sort((a, b) => a.t - b.t),
      clips: clipList, ledger,
    };
  }, [data]);

  if (loading && !data) return <Loading label="Loading the spending" />;
  if (error && !data) return <ErrorBox error={error} />;
  if (!view) {
    return (
      <Empty title="Nothing spent on this ad yet">
        Revana charges start when the quote is approved on the Production tab. Every clip, remake, replacement shot and fix is listed here with its cost.
      </Empty>
    );
  }

  const q = data.quote;
  const titles = Object.fromEntries((data.plan || []).map(p => [p.id, p.title]));
  const removed = Object.fromEntries((data.removed || []).map(r => [r.id, r.note]));
  const over = q?.total ? view.total - q.total : null;

  return (
    <div className="stack" style={{ '--gap': '8px' }}>
      <div className="page-facts" style={{ marginTop: 0 }}>
        <span>Spent in total <b>{usd(view.total)}</b></span>
        {q?.total ? <span>Quote <b>{usd(q.total)}</b>{data.approvedAt ? `, approved ${fmtDate(data.approvedAt)}` : ''}</span> : null}
        {over != null ? <span><b>{usd(Math.abs(over))}</b> {over >= 0 ? 'more than the quote' : 'under the quote'}</span> : null}
        <span><b>{view.jobs}</b> paid {view.jobs === 1 ? 'job' : 'jobs'}</span>
        <span>From <b><time dateTime={iso(view.first)}>{fmtDate(view.first)}</time></b> to <b><time dateTime={iso(view.last)}>{fmtDate(view.last)}</time></b></span>
      </div>
      <p className="small muted prose">Everything Revana charged for this ad, from the first test clip to the last fix. Stills made on Google Flow are free, and Claude&rsquo;s planning and checking are billed by Anthropic, so neither is counted here.</p>

      <Section id="spend-kinds" title="Where the money went">
        <div className="pg-table-wrap">
          <table className="pg-table">
            <thead><tr><th scope="col">What</th><th scope="col" className="num">Paid jobs</th><th scope="col" className="num">Share</th><th scope="col" className="num">Spent</th></tr></thead>
            <tbody>
              {view.kinds.map(k => (
                <tr key={k.kind}>
                  <td>{KIND[k.kind]?.[0] || k.kind}</td>
                  <td className="num">{k.jobs}</td>
                  <td className="num">{pct(k.usd, view.total)}</td>
                  <td className="num">{usd(k.usd)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot><tr><td>All of it</td><td className="num">{view.jobs}</td><td className="num">100%</td><td className="num">{usd(view.total)}</td></tr></tfoot>
          </table>
        </div>
        {q?.refVideo ? <p className="small faint prose" style={{ marginTop: 10 }}>In the approved quote, {usd(q.refVideo)} of the {usd(q.video)} for video was the Blender layout and reference seconds, which Revana bills like the clips themselves.</p> : null}
      </Section>

      <Section id="spend-days" title="Each day">
        <div className="pg-table-wrap">
          <table className="pg-table">
            <thead><tr><th scope="col">Day</th><th scope="col" className="num">Paid jobs</th><th scope="col" className="num">Spent</th></tr></thead>
            <tbody>
              {view.days.map(d => (
                <tr key={d.key}><td><time dateTime={d.key}>{dayName(d.t)}</time></td><td className="num">{d.jobs}</td><td className="num">{usd(d.usd)}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <Section id="spend-clips" title="Each clip" note="In the order of the ad. A clip that was later replaced or split is listed with what happened to it.">
        <div className="pg-table-wrap">
          <table className="pg-table">
            <thead><tr><th scope="col">Clip</th><th scope="col">Made of</th><th scope="col" className="num">Paid jobs</th><th scope="col" className="num">Spent</th></tr></thead>
            <tbody>
              {view.clips.map(c => (
                <tr key={c.id}>
                  <td>
                    {titles[c.id] !== undefined ? <a href={href.ad(id, `storyboard/${c.id}`)} className="num">{c.id}</a> : <span className="num">{c.id}</span>}
                    {titles[c.id] ? <span className="faint"> {titles[c.id]}</span> : null}
                    {removed[c.id] !== undefined ? <div className="small faint">No longer in the plan{removed[c.id] ? `: ${removed[c.id].replace(/^rev1:\s*/i, 'revision 1, ')}` : ''}</div> : null}
                  </td>
                  <td className="small">{ORDER.filter(k => c.by[k]).map(k => `${KIND[k][1]} ${usd(c.by[k])}`).join(', ')}</td>
                  <td className="num">{c.jobs}</td>
                  <td className="num">{usd(c.usd)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <Section id="spend-all" title="Every charge, start to finish" note={`${plural(view.jobs, 'charge')}, oldest first, with the running total.`}>
        <div className="pg-table-wrap">
          <table className="pg-table">
            <thead><tr><th scope="col">When</th><th scope="col">What</th><th scope="col">Model</th><th scope="col" className="num">Length</th><th scope="col" className="num">Cost</th><th scope="col" className="num">Running total</th></tr></thead>
            <tbody>
              {view.ledger.map((r, i) => (
                <tr key={`${r.t}-${i}`}>
                  <td className="nowrap"><time dateTime={iso(r.t)}>{fmtDate(r.t)}</time></td>
                  <td>{what(r)}</td>
                  <td>{r.model}</td>
                  <td className="num">{r.seconds ? fmtSec(r.seconds) : ''}</td>
                  <td className="num">{usd(r.usd)}</td>
                  <td className="num faint">{usd(r.running)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>
    </div>
  );
}
