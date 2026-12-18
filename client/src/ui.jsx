import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';

/* ---------------------------------------------------------------- status words */
const WORKING = /^(running|generating|working|preparing|planning|queued|uploading|rendering|fixing|analyzing|reading|started|in_progress)$/;
const DONE = /^(done|ready|approved|finished|complete|completed|passed|ok)$/;
const FAILED = /^(failed|error|cancelled|canceled)$/;
const WAITING = /^(awaiting_approval|review|waiting|needs_review|open)$/;
export function statusOf(raw) {
  const s = String(raw || '').toLowerCase();
  if (s === 'paused') return 'paused';
  if (WORKING.test(s)) return 'working';
  if (DONE.test(s)) return 'done';
  if (FAILED.test(s)) return 'failed';
  if (WAITING.test(s)) return 'waiting';
  return 'planned';
}
const WORDS = { awaiting_approval: 'Waiting for approval', planned: 'Planned', pending: 'Not started', new: 'New', running: 'Generating', generating: 'Generating', done: 'Done', failed: 'Failed', paused: 'Paused', review: 'Ready for review', approved: 'Approved', preparing: 'Planning', planning: 'Planning', ready: 'Ready', superseded: 'Replaced' };
export const statusWord = (raw) => WORDS[String(raw || '').toLowerCase()] || String(raw || 'Planned').replace(/_/g, ' ').replace(/^./, c => c.toUpperCase());

export function Status({ s, children }) {
  return <span className="status" data-s={statusOf(s)}>{children ?? statusWord(s)}</span>;
}

/* ---------------------------------------------------------------- small pieces */
export function Gel({ lg, title = 'The product is on screen' }) {
  return <i className={`gel${lg ? ' gel-lg' : ''}`} role="img" aria-label={title} title={title} />;
}

export function Button({ variant, size, busy, price, children, className = '', ...rest }) {
  const cls = ['btn', variant && `btn-${variant}`, size && `btn-${size}`, className].filter(Boolean).join(' ');
  return (
    <button type="button" className={cls} disabled={busy || rest.disabled} {...rest}>
      {busy ? <span className="spinner" aria-hidden="true" /> : null}
      {children}
      {price != null ? <span className="price">{price}</span> : null}
    </button>
  );
}

export function Thumb({ url, label, n, size, video, alt, onClick }) {
  const cls = `well thumb${size ? ` thumb-${size}` : ''}`;
  const inner = url
    ? (video ? <video src={url} muted playsInline preload="metadata" /> : <img src={url} alt={alt || label || ''} loading="lazy" />)
    : <div className="thumb-empty" style={{ position: 'absolute', inset: 0 }}><span>{label ?? 'Not made yet'}</span></div>;
  const body = <>{inner}{n != null ? <span className="thumb-n">{n}</span> : null}</>;
  return onClick
    ? <button type="button" className={cls} onClick={onClick} style={{ border: 0, padding: 0, cursor: 'zoom-in' }} aria-label={label}>{body}</button>
    : <div className={cls}>{body}</div>;
}

export function Empty({ title, children, actions }) {
  return (
    <div className="empty">
      <div className="empty-title">{title}</div>
      {children ? <p>{children}</p> : null}
      {actions ? <div className="cluster">{actions}</div> : null}
    </div>
  );
}

export const Loading = ({ label = 'Loading' }) => <div className="loading"><span className="spinner" aria-hidden="true" />{label}</div>;
export const ErrorBox = ({ error }) => (error ? <div className="error-box" role="alert">{String(error)}</div> : null);

export function Section({ id, title, note, actions, children }) {
  return (
    <section className="section" id={id}>
      {(title || actions) && (
        <div className="section-head">
          {title ? <h2 className="section-title">{title}</h2> : null}
          {note ? <p className="section-note">{note}</p> : null}
          {actions ? <div className="page-actions">{actions}</div> : null}
        </div>
      )}
      {children}
    </section>
  );
}

export function Tabs({ tabs, value, onChange, hrefFor, label = 'Sections' }) {
  return (
    <div className="tabs" role="tablist" aria-label={label}>
      {tabs.map(t => {
        const props = { role: 'tab', 'aria-selected': value === t.id, className: 'tab' };
        const body = <>{t.label}{t.count != null ? <span className="count">{t.count}</span> : null}</>;
        return hrefFor ? <a key={t.id} {...props} href={hrefFor(t.id)}>{body}</a> : <button key={t.id} type="button" {...props} onClick={() => onChange(t.id)}>{body}</button>;
      })}
    </div>
  );
}

export function Seg({ options, value, onChange, label }) {
  return (
    <div className="seg" role="group" aria-label={label}>
      {options.map(o => {
        const v = typeof o === 'string' ? o : o.value; const l = typeof o === 'string' ? o : o.label;
        return <button type="button" key={v} aria-pressed={value === v} onClick={() => onChange(v)}>{l}</button>;
      })}
    </div>
  );
}

export function Switch({ checked, onChange, children, disabled }) {
  return (
    <label className="switch">
      <input type="checkbox" checked={!!checked} disabled={disabled} onChange={e => onChange(e.target.checked)} />
      {children}
    </label>
  );
}

export function Field({ label, help, children, htmlFor }) {
  return (
    <div className="field">
      {label ? <label className="field-label" htmlFor={htmlFor}>{label}</label> : null}
      {children}
      {help ? <div className="field-help">{help}</div> : null}
    </div>
  );
}

export function CopyButton({ text, label = 'Copy', size = 'sm' }) {
  const [done, setDone] = useState(false);
  return (
    <Button size={size} variant="quiet" onClick={async () => { try { await navigator.clipboard.writeText(text); setDone(true); setTimeout(() => setDone(false), 1400); } catch { /* clipboard blocked */ } }}>
      {done ? 'Copied' : label}
    </Button>
  );
}

/** A file picker that also takes drops. */
export function Drop({ accept, multiple, onFiles, children, disabled }) {
  const [over, setOver] = useState(false);
  const input = useRef(null);
  return (
    <div
      className={`drop${over ? ' is-over' : ''}`}
      onDragOver={e => { e.preventDefault(); if (!disabled) setOver(true); }}
      onDragLeave={() => setOver(false)}
      onDrop={e => { e.preventDefault(); setOver(false); if (!disabled && e.dataTransfer.files?.length) onFiles([...e.dataTransfer.files]); }}
    >
      {children}
      <div className="cluster" style={{ justifyContent: 'center', marginTop: 12 }}>
        <Button disabled={disabled} onClick={() => input.current?.click()}>Choose {multiple ? 'files' : 'a file'}</Button>
      </div>
      <input ref={input} type="file" hidden accept={accept} multiple={multiple} onChange={e => { if (e.target.files?.length) onFiles([...e.target.files]); e.target.value = ''; }} />
    </div>
  );
}

/* ---------------------------------------------------------------- toasts and confirm */
const Ctx = createContext(null);

export function FeedbackProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const [dialog, setDialog] = useState(null);
  const toast = useCallback((text, kind = 'info') => {
    const id = Math.random().toString(36).slice(2);
    setToasts(t => [...t, { id, text, kind }]);
    setTimeout(() => setToasts(t => t.filter(x => x.id !== id)), kind === 'error' ? 7000 : 3500);
  }, []);
  const confirm = useCallback((opts) => new Promise(resolve => setDialog({ ...opts, resolve })), []);
  const close = (v) => { dialog?.resolve(v); setDialog(null); };
  useEffect(() => {
    if (!dialog) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') close(false); };
    window.addEventListener('keydown', onKey); return () => window.removeEventListener('keydown', onKey);
  });
  return (
    <Ctx.Provider value={{ toast, confirm }}>
      {children}
      <div className="toasts" aria-live="polite">
        {toasts.map(t => <div key={t.id} className={`toast${t.kind === 'error' ? ' is-error' : ''}`}>{t.text}</div>)}
      </div>
      {dialog && (
        <div className="modal-back" onMouseDown={e => { if (e.target === e.currentTarget) close(false); }}>
          <div className="modal" role="dialog" aria-modal="true" aria-labelledby="dlg-title">
            <h2 className="modal-title" id="dlg-title">{dialog.title}</h2>
            {typeof dialog.body === 'string' ? <p className="muted">{dialog.body}</p> : dialog.body}
            <div className="modal-actions">
              <Button variant="quiet" onClick={() => close(false)}>{dialog.cancel || 'Cancel'}</Button>
              <Button variant={dialog.danger ? 'danger' : 'primary'} onClick={() => close(true)} autoFocus>{dialog.confirm || 'OK'}</Button>
            </div>
          </div>
        </div>
      )}
    </Ctx.Provider>
  );
}
export const useFeedback = () => useContext(Ctx);

/** Run an action with a busy flag and an error toast. */
export function useAction() {
  const { toast } = useFeedback();
  const [busy, setBusy] = useState('');
  const run = useCallback(async (key, fn, done) => {
    setBusy(key);
    try { const r = await fn(); if (done) toast(typeof done === 'function' ? done(r) : done); return r; }
    catch (e) { toast(e.message, 'error'); return undefined; }
    finally { setBusy(''); }
  }, [toast]);
  return [busy, run];
}

/* ---------------------------------------------------------------- picture preview
   Any picture shown in a .well (stills, references, product shots) gets a bigger copy on hover and a full view on
   click, with the arrow keys stepping through every picture on the page. One listener for the whole app. */
export function ImagePeek() {
  const [peek, setPeek] = useState(null);   // { src, x, y, w, h }
  const [box, setBox] = useState(null);     // { list: [{src, alt}], i }
  const timer = useRef(null);
  const boxRef = useRef(null); boxRef.current = box;

  useEffect(() => {
    const pictureOf = (t) => (t && t.closest ? t.closest('.well img') : null);
    const place = (img) => {
      const r = img.getBoundingClientRect();
      const vw = window.innerWidth, vh = window.innerHeight;
      const ratio = (img.naturalWidth || 9) / (img.naturalHeight || 16);
      let h = Math.min(vh * 0.78, 640); let w = h * ratio;
      if (w > Math.min(vw * 0.42, 560)) { w = Math.min(vw * 0.42, 560); h = w / ratio; }
      let x = r.right + 18; if (x + w > vw - 12) x = r.left - 18 - w;
      if (x < 12) x = Math.max(12, Math.min(vw - w - 12, r.left));
      const y = Math.max(12, Math.min(vh - h - 12, r.top + r.height / 2 - h / 2));
      return { src: img.currentSrc || img.src, x, y, w, h };
    };
    const over = (e) => {
      const img = pictureOf(e.target); if (!img || boxRef.current) return;
      clearTimeout(timer.current);
      timer.current = setTimeout(() => { if (img.isConnected && img.complete && img.naturalWidth) setPeek(place(img)); }, 180);
    };
    const out = (e) => { if (pictureOf(e.target)) { clearTimeout(timer.current); setPeek(null); } };
    const click = (e) => {
      const img = pictureOf(e.target); if (!img) return;
      e.preventDefault(); e.stopPropagation();
      clearTimeout(timer.current); setPeek(null);
      const all = [...document.querySelectorAll('.well img')].filter(x => x.naturalWidth || x.getAttribute('src'));
      const list = all.map(x => ({ src: x.currentSrc || x.src, alt: x.getAttribute('alt') || '' }));
      setBox({ list, i: Math.max(0, all.indexOf(img)) });
    };
    const hide = () => { clearTimeout(timer.current); setPeek(null); };
    document.addEventListener('mouseover', over);
    document.addEventListener('mouseout', out);
    document.addEventListener('click', click, true);
    window.addEventListener('scroll', hide, true);
    return () => {
      document.removeEventListener('mouseover', over);
      document.removeEventListener('mouseout', out);
      document.removeEventListener('click', click, true);
      window.removeEventListener('scroll', hide, true);
    };
  }, []);

  useEffect(() => {
    if (!box) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') setBox(null);
      else if (e.key === 'ArrowRight') setBox(b => ({ ...b, i: (b.i + 1) % b.list.length }));
      else if (e.key === 'ArrowLeft') setBox(b => ({ ...b, i: (b.i - 1 + b.list.length) % b.list.length }));
    };
    window.addEventListener('keydown', onKey); return () => window.removeEventListener('keydown', onKey);
  }, [box]);

  const cur = box?.list[box.i];
  return (
    <>
      {peek && !box ? <div className="peek" style={{ left: peek.x, top: peek.y, width: peek.w, height: peek.h }} aria-hidden="true"><img src={peek.src} alt="" /></div> : null}
      {cur ? (
        <div className="lightbox" role="dialog" aria-modal="true" aria-label="Picture preview" onMouseDown={e => { if (e.target === e.currentTarget || e.target.classList.contains('lightbox-stage')) setBox(null); }}>
          <div className="lightbox-stage"><img src={cur.src} alt={cur.alt} /></div>
          {box.list.length > 1 ? (
            <>
              <button type="button" className="lightbox-nav is-prev" aria-label="Previous picture" onClick={() => setBox(b => ({ ...b, i: (b.i - 1 + b.list.length) % b.list.length }))}>‹</button>
              <button type="button" className="lightbox-nav is-next" aria-label="Next picture" onClick={() => setBox(b => ({ ...b, i: (b.i + 1) % b.list.length }))}>›</button>
            </>
          ) : null}
          <div className="lightbox-bar">
            <span className="grow">{cur.alt}</span>
            <span className="num faint">{box.i + 1} of {box.list.length}</span>
            <a className="btn btn-quiet" href={cur.src.split('?')[0]} target="_blank" rel="noreferrer">Open the file</a>
            <Button onClick={() => setBox(null)} autoFocus>Close</Button>
          </div>
        </div>
      ) : null}
    </>
  );
}

/* ---------------------------------------------------------------- icons for the rail */
const P = (d) => <path d={d} />;
export const Icons = {
  ads: <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2" />{P('M7 4v16M17 4v16M3 9h4M3 15h4M17 9h4M17 15h4')}</svg>,
  product: <svg viewBox="0 0 24 24" aria-hidden="true">{P('M6 6.5 7.5 4h9L18 6.5V20a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1z')}{P('M6 8h12')}<ellipse cx="12" cy="14.5" rx="3.2" ry="1.9" transform="rotate(-25 12 14.5)" /></svg>,
  library: <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="7" width="14" height="13" rx="1.5" />{P('M7 4h12.5a1.5 1.5 0 0 1 1.5 1.5V17')}{P('m9 11 4 2.5L9 16z')}</svg>,
  memory: <svg viewBox="0 0 24 24" aria-hidden="true">{P('M6 3h12v18l-6-4-6 4z')}{P('M9.5 8h5M9.5 11.5h5')}</svg>,
  spend: <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5" />{P('M14.8 9.2c-.5-.9-1.6-1.4-2.8-1.4-1.6 0-2.8.8-2.8 2 0 2.8 5.8 1.5 5.8 4.4 0 1.2-1.3 2-2.9 2-1.3 0-2.5-.6-3-1.6M12 6.2v1.6M12 16.2v1.6')}</svg>,
  settings: <svg viewBox="0 0 24 24" aria-hidden="true">{P('M4 7h9M17 7h3M4 17h3M11 17h9')}<circle cx="15" cy="7" r="2" /><circle cx="9" cy="17" r="2" /></svg>,
};
