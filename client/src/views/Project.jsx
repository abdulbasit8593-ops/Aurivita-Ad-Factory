import React, { useEffect, useRef, useState } from 'react';
import { api, useData, fmtTime, fmtUsd } from '../api.js';
import { usePulse, useApp, href } from '../App.jsx';
import { Status, Tabs, Loading, ErrorBox, Empty, Button, useAction } from '../ui.jsx';
import Storyboard from './project/Storyboard.jsx';
import Production from './project/Production.jsx';
import Review from './project/Review.jsx';
import Script from './project/Script.jsx';
import Brief from './project/Brief.jsx';
import AdSpend from './project/AdSpend.jsx';

const TABS = [
  { id: 'storyboard', label: 'Storyboard' },
  { id: 'production', label: 'Production' },
  { id: 'review', label: 'Review' },
  { id: 'spend', label: 'Spend' },
  { id: 'script', label: 'Script' },
  { id: 'brief', label: 'Brief' },
];

export default function Project({ id, tab, anchor }) {
  const pulse = usePulse(id);
  const { settings } = useApp();
  const { data: p, error, loading, reload } = useData(() => api.project(id), [id]);
  const [busy, run] = useAction();
  useEffect(() => { if (pulse) reload(true); }, [pulse]); // eslint-disable-line react-hooks/exhaustive-deps
  // the tab bar sticks to the top while scrolling (2026-12-11); once stuck it also shows the ad's name
  const sentinel = useRef(null);
  const [stuck, setStuck] = useState(false);
  useEffect(() => {
    const el = sentinel.current; if (!el || typeof IntersectionObserver === 'undefined') return undefined;
    const io = new IntersectionObserver(([e]) => setStuck(!e.isIntersecting && e.boundingClientRect.top < 0), { threshold: 0 });
    io.observe(el); return () => io.disconnect();
  }, [p?.id]);

  if (loading && !p) return <div className="page"><Loading label="Opening the ad" /></div>;
  if (error && !p) return <div className="page"><ErrorBox error={error} /><p style={{ marginTop: 16 }}><a href={href.ads()}>Back to all ads</a></p></div>;
  if (!p) return <div className="page"><Empty title="This ad does not exist" actions={<a className="btn" href={href.ads()}>All ads</a>} /></div>;

  const f = p.factory || {};
  const q = f.quote;
  const title = p.customTitle || p.meta?.title || p.name;
  const story = p.meta?.story || '';
  const status = f.status || (p.brief ? 'new' : 'empty');
  const planned = !!q;
  const canPlan = settings?.hasClaudeKey;
  const current = TABS.some(t => t.id === tab) ? tab : 'storyboard';

  let action = null;
  if (status === 'awaiting_approval' && current !== 'production') action = <a className="btn btn-primary" href={href.ad(id, 'production')}>Go to approval</a>;
  else if (!planned && !/running|preparing|planning/.test(status)) action = <Button variant="primary" busy={busy === 'plan'} disabled={!canPlan} title={canPlan ? '' : 'Needs the Claude key in Settings'} onClick={() => run('plan', () => api.prepare(id, settings?.videoResolution || '720p'), 'Planning started')}>Plan this ad</Button>;

  return (
    <div className="page ad-page">
      <div className="page-head">
        <div>
          <div className="faint small" style={{ marginBottom: 6 }}><a href={href.ads()} style={{ color: 'inherit' }}>All ads</a></div>
          <h1 className="page-title">{title}</h1>
          {story ? <p className="page-sub">{story}</p> : null}
          <div className="page-facts">
            <Status s={status} />
            {q ? <span><b>{q.clips}</b> clips</span> : null}
            {q ? <span><b>{fmtTime(q.mainSeconds)}</b> per ad</span> : null}
            {q?.hooks?.length ? <span><b>{q.hooks.length}</b> hooks</span> : null}
            {q ? <span><b>{q.stillCount}</b> stills</span> : null}
            {q ? <span><b>{fmtUsd(q.total)}</b>{q.listPrice ? ' at list price' : ''}</span> : null}
          </div>
        </div>
        <div className="page-actions">
          {action}
          {!planned && !canPlan ? <span className="small muted">Planning needs the <a href={href.settings()}>Claude key</a>.</span> : null}
        </div>
      </div>
      <div ref={sentinel} aria-hidden="true" style={{ height: 1 }} />
      <div className={`ad-tabbar${stuck ? ' is-stuck' : ''}`}>
        <span className="ad-tabbar-title">{title}</span>
        <Tabs tabs={TABS} value={current} hrefFor={(t) => href.ad(id, t)} label="Ad sections" />
      </div>
      {current === 'storyboard' && <Storyboard id={id} project={p} anchor={anchor} />}
      {current === 'production' && <Production id={id} project={p} />}
      {current === 'review' && <Review id={id} project={p} />}
      {current === 'spend' && <AdSpend id={id} />}
      {current === 'script' && <Script id={id} project={p} />}
      {current === 'brief' && <Brief id={id} project={p} onChanged={() => reload(true)} />}
    </div>
  );
}
