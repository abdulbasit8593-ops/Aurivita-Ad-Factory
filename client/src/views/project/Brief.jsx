import React, { useRef } from 'react';
import { api, fmtDate } from '../../api.js';
import { href } from '../../App.jsx';
import { Button, Section, useAction, useFeedback } from '../../ui.jsx';

/* What the ad was made from: the script document and the reference video. */
export default function Brief({ id, project, onChanged }) {
  const [busy, run] = useAction();
  const { confirm } = useFeedback();
  const scriptInput = useRef(null); const refInput = useRef(null);
  const b = project.brief; const r = project.reference;
  const running = /running|generating/.test(project.factory?.status || '');

  const replaceScript = async (file) => {
    const ok = await confirm({ title: 'Replace the script?', body: 'The new document replaces this one. The plan is made again from it, which needs the Claude key.', confirm: 'Replace the script' });
    if (ok) await run('script', () => api.replaceScript(id, file), 'Script replaced');
    onChanged?.();
  };
  const remove = async () => {
    const ok = await confirm({ title: 'Delete this ad?', body: 'The plan, stills, clips and cuts of this ad are deleted from this computer. This cannot be undone.', confirm: 'Delete the ad', danger: true });
    if (ok && await run('delete', () => api.deleteProject(id), 'Ad deleted') !== undefined) window.location.hash = href.ads();
  };

  return (
    <div>
      <Section title="Script" note={b ? `${b.filename}, added ${fmtDate(b.uploadedAt)}` : 'No script yet.'}
        actions={<>
          {b?.url ? <a className="btn btn-quiet" href={b.url} download>Download</a> : null}
          <Button busy={busy === 'script'} disabled={running} onClick={() => scriptInput.current?.click()}>Replace the script</Button>
          <input ref={scriptInput} type="file" hidden accept=".docx,.pdf,.txt,.md" onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) replaceScript(f); }} />
        </>}>
        {b?.text ? <div className="panel prose" style={{ whiteSpace: 'pre-wrap', maxWidth: '76ch', fontSize: 15, lineHeight: 1.6 }}>{b.text}</div> : <p className="muted">The script text could not be read from this file.</p>}
      </Section>

      <Section title="Reference video" note={r ? `${r.filename}. The planner studies its look, pacing and casting; its people and words are never copied.` : 'Optional. A finished ad whose look and pacing this one should follow.'}
        actions={<>
          {r ? <Button variant="quiet" busy={busy === 'unref'} disabled={running} onClick={() => run('unref', () => api.removeReference(id), 'Reference removed').then(onChanged)}>Remove</Button> : null}
          <Button busy={busy === 'ref'} disabled={running} onClick={() => refInput.current?.click()}>{r ? 'Replace the video' : 'Add a reference video'}</Button>
          <input ref={refInput} type="file" hidden accept="video/*" onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) run('ref', () => api.uploadReference(id, f), 'Reference added').then(onChanged); }} />
        </>}>
        {r?.url ? <div className="player"><video src={r.url} controls preload="metadata" /></div> : null}
      </Section>

      <Section title="This ad" note="Archived ads leave the main list; nothing is deleted.">
        <div className="cluster">
          <Button busy={busy === 'archive'} disabled={running} onClick={() => run('archive', () => api.patchProject(id, { archived: !project.archived }), project.archived ? 'Back in the list' : 'Archived').then(onChanged)}>{project.archived ? 'Take out of the archive' : 'Archive this ad'}</Button>
          <Button variant="danger" busy={busy === 'delete'} disabled={running} onClick={remove}>Delete this ad</Button>
        </div>
      </Section>
    </div>
  );
}
