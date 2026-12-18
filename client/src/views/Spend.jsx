import React, { useEffect, useMemo, useState } from 'react';
import { api, useData, fmtDate, fmtSec } from '../api.js';
import { Empty, ErrorBox, Loading, Section } from '../ui.jsx';
import { href } from '../App.jsx';
import './pages.css';

// Spend: what Revana charged, from GET /api/spend (server/lib/spend.js). Its rows are compact:
// [time, usd, ad index, kind index, model index]. They carry no job name or video length, so for the recent
// list those two come from each ad's own spend log in GET /api/projects/:id/factory (read only, nothing paid).

const RECENT = 50;
const ONE = {
  'Review fixes': 'Review fix',
  'Reference stills': 'Reference still',
  'Test clips': 'Test clip',
  'Replacement shots': 'Replacement shot',
  Remakes: 'Remake',
  Clips: 'Clip',
  Other: 'Other',
};
const STILL_NAMES = { 'nano-banana-pro': 'Nano Banana Pro' };

const usd = (x) => `$${(Math.round((Number(x) || 0) * 100) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const dayStart = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
const monthStart = (t) => { const d = new Date(dayStart(t)); d.setDate(1); return d.getTime(); };
const iso = (t) => { const d = new Date(t); return Number.isNaN(d.getTime()) ? undefined : d.toISOString(); };

/** "Clip H1-02", "Reference still S03", "Review fix C05": the kind, plus the clip or still it was for when known. */
function whatOf(cat, label) {
  const kind = ONE[cat] || cat || 'Other';
  const id = String(label || '')
    .replace(/^(review fix|recast still|replace still|replace shot|clip test|clip norefs|clip|still)\s+/i, '')
    .replace(/\s+r\d+$/i, '')
    .trim();
  return label && id ? `${kind} ${id}` : kind;
}

export default function Spend() {
  const { data, error, loading } = useData(api.spend);
  const { data: info } = useData(api.info);
  const [jobs, setJobs] = useState({});

  const view = useMemo(() => {
    if (!data?.rows?.length) return null;
    const now = Date.now(); const today = dayStart(now); const month = monthStart(now);
    let total = 0; let thisMonth = 0; let todaySum = 0;
    const ads = new Map();
    for (const [t, cost, pi] of data.rows) {
      total += cost;
      if (t >= month) thisMonth += cost;
      if (t >= today) todaySum += cost;
      const a = ads.get(pi) || { pi, usd: 0, jobs: 0, last: 0 };
      a.usd += cost; a.jobs += 1; a.last = Math.max(a.last, t);
      ads.set(pi, a);
    }
    return {
      total, thisMonth, today: todaySum, jobs: data.rows.length,
      ads: [...ads.values()].sort((x, y) => y.usd - x.usd),
      recent: data.rows.slice(-RECENT).reverse(),
    };
  }, [data]);

  // job names and video lengths for the recent list, from the ads that are still here
  useEffect(() => {
    if (!view) return undefined;
    const ids = [...new Set(view.recent.map((r) => data.projects[r[2]]).filter((p) => p && !p.deleted).map((p) => p.id))];
    let alive = true;
    Promise.allSettled(ids.map((id) => api.factory(id).then((d) => [id, d?.spend?.items || []]))).then((results) => {
      if (!alive) return;
      const map = {};
      for (const r of results) {
        if (r.status !== 'fulfilled') continue;
        const [id, items] = r.value;
        for (const it of items) map[`${id}|${it.t}`] = it;
      }
      setJobs(map);
    });
    return () => { alive = false; };
  }, [view, data]);

  const modelName = (id) => {
    const m = info?.models;
    if (m && (id === m.video || (m.videoAliases || []).includes(id))) return m.videoLabel || id;
    return STILL_NAMES[id] || id;
  };

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="page-title">Spend</h1>
          <p className="page-sub">What Revana charged for every ad's stills and videos. Claude's planning and checking calls are billed by Anthropic and are not counted here.</p>
          {view ? (
            <div className="page-facts">
              <span>Spent in total <b>{usd(view.total)}</b></span>
              <span>This month <b>{usd(view.thisMonth)}</b></span>
              <span>Today <b>{usd(view.today)}</b></span>
              <span><b>{view.jobs}</b> paid {view.jobs === 1 ? 'job' : 'jobs'}</span>
            </div>
          ) : null}
        </div>
      </div>

      {loading && !data ? <Loading label="Loading the spending" /> : null}
      {error ? <div className="pg-gap"><ErrorBox error={error} /></div> : null}

      {data && !view ? (
        <Empty title="Nothing spent yet">
          Spending starts when an ad is approved on its Production tab. From then on every still and clip Revana makes is listed here with its cost.
        </Empty>
      ) : null}

      {view ? (
        <>
          <Section title="Each ad" note="Everything Revana has charged for each ad, the most expensive first.">
            <div className="pg-table-wrap">
              <table className="pg-table">
                <thead>
                  <tr>
                    <th scope="col">Ad</th>
                    <th scope="col" className="num">Paid jobs</th>
                    <th scope="col">Last paid</th>
                    <th scope="col" className="num">Spent</th>
                  </tr>
                </thead>
                <tbody>
                  {view.ads.map((a) => {
                    const p = data.projects[a.pi] || {};
                    return (
                      <tr key={a.pi}>
                        <td>{p.deleted || !p.id ? <>{p.name || 'Unknown ad'} <span className="faint">(deleted)</span></> : <a href={href.ad(p.id)}>{p.name}</a>}</td>
                        <td className="num">{a.jobs}</td>
                        <td className="nowrap"><time dateTime={iso(a.last)}>{fmtDate(a.last)}</time></td>
                        <td className="num">{usd(a.usd)}</td>
                      </tr>
                    );
                  })}
                </tbody>
                {view.ads.length > 1 ? (
                  <tfoot>
                    <tr>
                      <td>All ads</td>
                      <td className="num">{view.jobs}</td>
                      <td />
                      <td className="num">{usd(view.total)}</td>
                    </tr>
                  </tfoot>
                ) : null}
              </table>
            </div>
          </Section>

          <Section title="Recent spending" note={view.jobs > RECENT ? `The last ${RECENT} paid jobs, newest first.` : 'Every paid job, newest first.'}>
            <div className="pg-table-wrap">
              <table className="pg-table">
                <thead>
                  <tr>
                    <th scope="col">When</th>
                    <th scope="col">Ad</th>
                    <th scope="col">What</th>
                    <th scope="col">Model</th>
                    <th scope="col" className="num">Length</th>
                    <th scope="col" className="num">Cost</th>
                  </tr>
                </thead>
                <tbody>
                  {view.recent.map(([t, cost, pi, ci, mi], i) => {
                    const p = data.projects[pi] || {};
                    const job = jobs[`${p.id}|${t}`];
                    const seconds = Number(job?.duration_s);
                    return (
                      <tr key={`${t}-${i}`}>
                        <td className="nowrap"><time dateTime={iso(t)}>{fmtDate(t)}</time></td>
                        <td>{p.name || 'Unknown ad'}</td>
                        <td>{whatOf(data.cats[ci], job?.label)}</td>
                        <td>{modelName(data.models[mi])}</td>
                        <td className="num">{seconds > 0 ? fmtSec(seconds) : ''}</td>
                        <td className="num">{usd(cost)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Section>
        </>
      ) : null}
    </div>
  );
}
