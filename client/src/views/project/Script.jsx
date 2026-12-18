import React, { useEffect, useMemo } from 'react';
import { api, useData, plural } from '../../api.js';
import { usePulse, href } from '../../App.jsx';
import { Gel, Empty, Loading, ErrorBox, Section } from '../../ui.jsx';

/* The script exactly as it will be spoken, set like a screenplay, with the scene directions it came with. */
const ACTS = { 0: 'Hooks', 1: 'Act 1', 2: 'Act 2', 3: 'Act 3' };

export default function Script({ id }) {
  const pulse = usePulse(id);
  const { data: sb, error, loading, reload } = useData(() => api.storyboard(id), [id]);
  useEffect(() => { if (pulse) reload(true); }, [pulse]); // eslint-disable-line react-hooks/exhaustive-deps

  const acts = useMemo(() => {
    if (!sb?.beats) return [];
    const out = [];
    for (const b of sb.beats) {
      const a = b.hook_id ? 0 : (b.act ?? 1);
      let g = out.find(x => x.a === a); if (!g) { g = { a, beats: [] }; out.push(g); }
      g.beats.push(b);
    }
    return out;
  }, [sb]);

  if (loading && !sb) return <Loading label="Reading the script" />;
  if (error && !sb && !/no plan/i.test(error)) return <ErrorBox error={error} />;
  if (!sb?.beats?.length) return <Empty title="The script has not been read yet" actions={<a className="btn" href={href.ad(id, 'brief')}>Open the brief</a>}>Reading the script needs the Claude key. The original document is on the Brief tab.</Empty>;

  const name = (sid) => sb.cast.find(c => c.id === sid)?.name || sid;
  const age = (sid) => sb.cast.find(c => c.id === sid)?.age;
  const lines = sb.beats.reduce((a, b) => a + b.lines.length, 0);
  return (
    <div>
      <Section title="As written" note={`${plural(sb.beats.length, 'beat')}, ${plural(lines, 'line')}. Every word below is spoken exactly as written; checks compare each clip with these lines.`}>
        <dl className="kv prose">
          <dt>Speech</dt><dd>{sb.dialect}</dd>
        </dl>
        {sb.productionNotes?.length ? (
          <ul className="prose small muted" style={{ paddingLeft: 18, margin: '14px 0 0', display: 'grid', gap: 6 }}>
            {sb.productionNotes.map((n, i) => <li key={i}>{n}</li>)}
          </ul>
        ) : null}
      </Section>

      {acts.map(g => (
        <Section key={g.a} title={ACTS[g.a] || `Act ${g.a}`} note={g.a === 0 ? 'Three alternative openings. Each ad uses one hook, then the same body.' : null}>
          <div className="rows">
            {g.beats.map(b => (
              <div className="script-beat" key={b.id} id={`beat-${b.id}`}>
                <div className="stack" style={{ '--gap': '6px' }}>
                  <span className="row-id">{b.id}</span>
                  {b.hook_id ? <span className="tag tag-hook">{b.hook_id.replace('H', 'Hook ')}</span> : null}
                  {b.product_on_screen ? <span title="The product is on screen"><Gel /></span> : null}
                </div>
                <div>
                  <p className="script-visual">{b.visual}</p>
                  {b.lines.map(l => (
                    <div key={l.id} className={`line${l.voiceover ? ' is-vo' : ''}`}>
                      <span className="line-who">{name(l.speaker)}{age(l.speaker) && /\d/.test(String(age(l.speaker))) ? ` (${age(l.speaker)})` : ''}</span>
                      {l.delivery ? <span className="line-how">({l.delivery})</span> : null}
                      <span className="line-text">{l.text}</span>
                    </div>
                  ))}
                  {!b.lines.length && b.audio_notes ? <p className="faint small" style={{ marginTop: 6 }}>{b.audio_notes}</p> : null}
                </div>
              </div>
            ))}
          </div>
        </Section>
      ))}
    </div>
  );
}
