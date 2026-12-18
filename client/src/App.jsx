import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { api, useLive } from './api.js';
import { FeedbackProvider, Icons, ImagePeek } from './ui.jsx';
import Projects from './views/Projects.jsx';
import Project from './views/Project.jsx';
import Product from './views/Product.jsx';
import Library from './views/Library.jsx';
import Memory from './views/Memory.jsx';
import Spend from './views/Spend.jsx';
import Settings from './views/Settings.jsx';

/* ---------------------------------------------------------------- routing (hash) */
export const href = {
  ads: () => '#/',
  ad: (id, tab = 'storyboard') => `#/ad/${id}/${tab}`,
  product: () => '#/product',
  library: () => '#/library',
  memory: () => '#/memory',
  spend: () => '#/spend',
  settings: () => '#/settings',
};
function parse(hash) {
  const parts = String(hash || '').replace(/^#\/?/, '').split('/').filter(Boolean).map(decodeURIComponent);
  if (parts[0] === 'ad' && parts[1]) return { page: 'ad', id: parts[1], tab: parts[2] || 'storyboard', anchor: parts[3] || '' };
  if (['product', 'library', 'memory', 'spend', 'settings'].includes(parts[0])) return { page: parts[0] };
  return { page: 'ads' };
}
function useRoute() {
  const [hash, setHash] = useState(window.location.hash);
  useEffect(() => { const on = () => setHash(window.location.hash); window.addEventListener('hashchange', on); return () => window.removeEventListener('hashchange', on); }, []);
  return parse(hash);
}

/* ---------------------------------------------------------------- app-wide state */
const AppCtx = createContext(null);
export const useApp = () => useContext(AppCtx);

/** A number that goes up whenever the server reports a change to this project (or to anything, with no id). */
export function usePulse(id) {
  const { pulses } = useApp();
  return id ? (pulses[id] || 0) : pulses.__all || 0;
}

const NAV = [
  { page: 'ads', label: 'Ads', icon: Icons.ads, to: href.ads() },
  { page: 'product', label: 'Product', icon: Icons.product, to: href.product() },
  { page: 'library', label: 'Library', icon: Icons.library, to: href.library() },
  { page: 'memory', label: 'Memory', icon: Icons.memory, to: href.memory() },
  { page: 'spend', label: 'Spend', icon: Icons.spend, to: href.spend() },
  { page: 'settings', label: 'Settings', icon: Icons.settings, to: href.settings() },
];

export default function App() {
  const route = useRoute();
  const [settings, setSettings] = useState(null);
  const [pulses, setPulses] = useState({});
  const [railOpen, setRailOpen] = useState(false); // collapsed unless asked for
  const pending = useRef({}); const timer = useRef(null);

  const refreshSettings = useCallback(() => api.settings().then(setSettings).catch(() => {}), []);
  useEffect(() => { refreshSettings(); }, [refreshSettings]);

  // batch bursts of events (generation sends many) into one update every 600 ms
  useLive((ev) => {
    const id = ev?.project?.id || ev?.id || ev?.projectId;
    if (id) pending.current[id] = true;
    pending.current.__all = true;
    if (timer.current) return;
    timer.current = setTimeout(() => {
      const ids = Object.keys(pending.current); pending.current = {}; timer.current = null;
      setPulses(p => { const n = { ...p }; for (const k of ids) n[k] = (n[k] || 0) + 1; return n; });
    }, 600);
  });

  useEffect(() => { window.scrollTo(0, 0); setRailOpen(false); }, [route.page, route.id, route.tab]);
  useEffect(() => {
    if (!railOpen) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') setRailOpen(false); };
    window.addEventListener('keydown', onKey); return () => window.removeEventListener('keydown', onKey);
  }, [railOpen]);

  const active = route.page === 'ad' ? 'ads' : route.page;
  return (
    <AppCtx.Provider value={{ settings, refreshSettings, pulses, route }}>
      <FeedbackProvider>
        <div className={`app${railOpen ? ' rail-open' : ''}`}>
          {railOpen ? <div className="rail-scrim" onClick={() => setRailOpen(false)} aria-hidden="true" /> : null}
          <nav className="rail" aria-label="Main">
            <div className="rail-top">
              <button type="button" className="rail-toggle" onClick={() => setRailOpen(o => !o)} aria-expanded={railOpen} aria-label={railOpen ? 'Close the menu' : 'Open the menu'} title={railOpen ? 'Close the menu' : 'Open the menu'}>
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16" /></svg>
              </button>
              <a className="brand" href={href.ads()} tabIndex={railOpen ? 0 : -1}>
                <div className="brand-name">Aurivita</div>
                <div className="brand-sub">Ad Factory</div>
              </a>
            </div>
            <div className="rail-nav">
              {NAV.map(n => (
                <a key={n.page} className="rail-link" href={n.to} aria-current={active === n.page ? 'page' : undefined} title={railOpen ? undefined : n.label} aria-label={n.label}>
                  {n.icon}<span>{n.label}</span>
                </a>
              ))}
            </div>
            <div className="rail-foot" aria-hidden={!railOpen}>
              <span>Videos: HappyWan on Revana</span>
              <span>Stills: Nano Banana 3 on Flow</span>
              {settings ? (
                <span className="status" data-s={settings.hasRevanaKey ? 'done' : 'planned'}>{settings.hasRevanaKey ? 'Revana key saved' : 'No Revana key yet'}</span>
              ) : null}
            </div>
          </nav>
          <main className="main" id="main">
            {route.page === 'ads' && <Projects />}
            {route.page === 'ad' && <Project id={route.id} tab={route.tab} anchor={route.anchor} />}
            {route.page === 'product' && <Product />}
            {route.page === 'library' && <Library />}
            {route.page === 'memory' && <Memory />}
            {route.page === 'spend' && <Spend />}
            {route.page === 'settings' && <Settings />}
          </main>
          <ImagePeek />
        </div>
      </FeedbackProvider>
    </AppCtx.Provider>
  );
}
