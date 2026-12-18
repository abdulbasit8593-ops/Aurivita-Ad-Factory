import React, { useEffect, useMemo, useState } from 'react';
import { api, useData, fmtTime, fmtUsd, fmtDate, plural } from '../../api.js';
import { usePulse, href } from '../../App.jsx';
import { Thumb, Gel, Empty, Loading, ErrorBox, Section, CopyButton } from '../../ui.jsx';

/* How the whole script will be made: the ads to scale, the order of work, every person, place, still,
   voice and clip, and the exact prompt each clip sends to the video model. */

const KIND_GROUPS = [
  ['cast', 'People', 'One still per character per age. Older ages are made from the younger still so the face carries over.'],
  ['face', 'Face close-ups', "A tight, front-lit close-up of every face with real skin detail, made from the character's own still. HappyWan copies faces best from these, so every clip carries them."],
  ['wardrobe', 'Wardrobe changes', 'The same person in a second outfit, made from their cast still.'],
  ['look', 'Harold over 60 days', 'Chained: each body still is made from the one before, so the change is gradual and the face never drifts.'],
  ['final_hero', 'Final look', 'The changed man as the last scenes show him.'],
  ['set', 'Places', 'Empty rooms, so every shot at a place shares the same walls, furniture and light.'],
  ['special_format', 'Props and special shots', 'Objects and framings the video model would otherwise invent.'],
  ['product_scene', 'Product shots', 'Made from the real product photos: the label, size and softgel colour must match.'],
  ['offer', 'The offer', 'The person who delivers the offer, holding the real pouch.'],
];
const ACT_NAMES = ['Hooks', 'Act 1', 'Act 2', 'Act 3'];
const splitScene = (s) => { const [group, ...rest] = String(s || '').split(' · '); return { group, title: rest.join(' · ') }; };
const anchorHref = (id, a) => href.ad(id, `storyboard/${a}`);

export default function Storyboard({ id, anchor }) {
  const pulse = usePulse(id);
  const { data: sb, error, loading, reload } = useData(() => api.storyboard(id), [id]);
  useEffect(() => { if (pulse) reload(true); }, [pulse]); // eslint-disable-line react-hooks/exhaustive-deps

  // jump to a section or clip named in the address (#/ad/<id>/storyboard/<anchor>)
  useEffect(() => {
    if (!sb || !anchor) return;
    const el = document.getElementById(`sb-${anchor}`);
    if (el) requestAnimationFrame(() => el.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  }, [sb, anchor]);

  const model = useMemo(() => (sb ? build(sb) : null), [sb]);
  const spied = useSpy(model ? model.spyIds : []);
  const active = model?.sceneOf[spied] || spied;

  if (loading && !sb) return <Loading label="Reading the plan" />;
  if (error && !sb && !/no plan/i.test(error)) return <ErrorBox error={error} />;
  if (!sb) return <Empty title="No plan yet" actions={<a className="btn" href={href.ad(id, 'production')}>Open Production</a>}>The storyboard appears once the script has been read and planned. Planning needs the Claude key in Settings.</Empty>;

  const { byId, castById, scenes, acts, stillById } = model;
  const pps = sb.quote?.pricePerSecond || 0;
  // a link to the place already in the address does not change it: scroll there directly
  const onJump = (e) => {
    const a = e.target.closest?.('a[href*="/storyboard/"]'); if (!a) return;
    const name = a.getAttribute('href').split('/storyboard/')[1];
    const el = name && document.getElementById(`sb-${name}`);
    if (el && window.location.hash === a.getAttribute('href')) { e.preventDefault(); el.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
  };
  return (
    <div className="sb" onClick={onJump}>
      <Outline id={id} model={model} active={active} sb={sb} />
      <div>
        {sb.logline ? <p className="prose" style={{ fontSize: 18, lineHeight: 1.55 }}>{sb.logline}</p> : null}

        <Section id="sb-ads" title="The ads, to scale" note={`${plural(sb.ads.length, 'ad')} share one body; only the opening hook changes. Click a clip to jump to it.`}>
          <AdStrip sb={sb} byId={byId} acts={acts} id={id} />
        </Section>

        <Section id="sb-steps" title="How it gets made" note="In this order. Nothing is generated until you approve the price on the Production tab.">
          <Steps sb={sb} model={model} />
        </Section>

        {sb.decisions?.length ? (
          <Section id="sb-decisions" title="Decisions" note={sb.decisions.some(d => d.status === 'open') ? `${sb.decisions.filter(d => d.status === 'open').length} need your answer.` : "Your answers and the planner's choices, kept with the plan."}>
            <div className="rows">
              {[...sb.decisions].sort((a, b) => rank(a.status) - rank(b.status)).map(d => (
                <div className="row" key={d.id} style={{ gridTemplateColumns: '120px minmax(0,1fr)' }}>
                  <div><span className={`tag ${d.status === 'open' ? 'tag-open' : d.status === 'answered' ? 'tag-done' : ''}`}>{{ open: 'Needs you', answered: 'Answered', planned: 'Planned' }[d.status] || 'Optional'}</span></div>
                  <div className="stack" style={{ '--gap': '4px' }}>
                    <div className="row-title" style={{ fontSize: 16 }}>{d.title}</div>
                    <p className="muted small prose">{d.detail}</p>
                  </div>
                </div>
              ))}
            </div>
          </Section>
        ) : null}

        <Section id="sb-cast" title="Cast" note="Every character at every age. The ethnicity is written into every prompt the character appears in.">
          <div className="rows">
            {sb.cast.map(c => <CastRow key={c.id} c={c} sb={sb} model={model} id={id} />)}
          </div>
        </Section>

        <Section id="sb-places" title="Places and positions" note="Each scene keeps one set of positions, so people stay where they were from shot to shot.">
          <div className="rows">
            {sb.locations.map(l => {
              const set = stillById[l.set];
              const clips = sb.clips.filter(c => c.location === l.id);
              return (
                <div className="row" key={l.id} style={{ gridTemplateColumns: '160px minmax(0,1fr)' }}>
                  <Thumb url={set?.url} label={set?.label || 'Set'} size="md" />
                  <div className="stack" style={{ '--gap': '8px' }}>
                    <p>{l.description}</p>
                    {l.staging?.staging ? <p className="small"><span className="faint">Positions </span>{l.staging.staging}.</p> : null}
                    {l.staging?.moves ? <p className="small"><span className="faint">Moves </span>{l.staging.moves}.</p> : null}
                    <ClipLinks ids={clips.map(c => c.id)} id={id} />
                  </div>
                </div>
              );
            })}
          </div>
        </Section>

        <Section id="sb-stills" title="Reference stills" note={`${sb.stills.length} pictures made before any video, each checked by a vision model and redone if wrong. Every clip is built from these.`}>
          {KIND_GROUPS.map(([kind, title, note]) => {
            const list = sb.stills.filter(s => s.kind === kind);
            if (!list.length) return null;
            return (
              <div key={kind} style={{ marginTop: 26 }}>
                <h3 style={{ fontSize: 18, fontWeight: 650 }}>{title} <span className="faint num" style={{ fontWeight: 400, fontSize: 14 }}>{list.length}</span></h3>
                <p className="muted small prose" style={{ margin: '4px 0 10px' }}>{note}</p>
                <div className="rows">{list.map(s => <StillRow key={s.id} s={s} stillById={stillById} sb={sb} id={id} />)}</div>
              </div>
            );
          })}
        </Section>

        <Section id="sb-voices" title="Voices" note="Each voice is created once, in a calm line, then 2 to 5 seconds of it is attached to every later clip so nobody changes voice.">
          <div className="rows">
            {sb.voiceSources.map(v => {
              const c = castById[v.speaker];
              const later = sb.clips.filter(x => x.voices?.some(y => y.id === v.speaker && y.from === v.clip)).map(x => x.id);
              return (
                <div className="row" key={v.speaker} style={{ gridTemplateColumns: '200px minmax(0,1fr)' }}>
                  <div><div className="row-title" style={{ fontSize: 16 }}>{c?.name}{c?.age ? `, ${c.age}` : ''}</div><div className="faint small">{c?.voice}</div></div>
                  <div className="stack" style={{ '--gap': '6px' }}>
                    <p className="small">Made in <a href={anchorHref(id, v.clip)} className="num">{v.clip}</a>. {v.reason}</p>
                    {later.length ? <div className="cluster small"><span className="faint">Then reused in</span><ClipLinks ids={later} id={id} bare /></div> : <p className="faint small">Only speaks in that clip.</p>}
                  </div>
                </div>
              );
            })}
          </div>
        </Section>

        <Section id="sb-product" title="The product" note="Clips that show the product carry the real product photos and this description, word for word.">
          <div className="rows">
            {sb.photos.map(p => (
              <div className="row" key={p.id} style={{ gridTemplateColumns: '160px minmax(0,1fr)' }}>
                <Thumb url={p.url} label={p.label} size="md" />
                <div className="stack" style={{ '--gap': '6px' }}>
                  <div className="row-head"><Gel /><span className="row-title" style={{ fontSize: 16 }}>{p.label}</span><span className="row-id">{p.id}</span></div>
                  {p.usedBy?.length ? <div className="cluster small"><span className="faint">Used by</span><ClipLinks ids={p.usedBy} id={id} bare stillById={stillById} /></div> : <p className="faint small">Not used by this ad.</p>}
                </div>
              </div>
            ))}
          </div>
          {sb.productBlock ? (
            <details className="more" style={{ marginTop: 16 }}>
              <summary>The product description every product clip sends</summary>
              <p className="prompt-text prose">{sb.productBlock}</p>
            </details>
          ) : null}
        </Section>

        <Section id="sb-clips" title="Clips" note={`${plural(sb.clips.length, 'clip')}, ${fmtTime(sb.totals?.seconds)} of video in all. Each clip lists its timed shots, the lines spoken, the pictures it is built from and the prompt sent to ${sb.model?.label || 'the video model'}.`}>
          {scenes.map(sc => (
            <div key={sc.group}>
              {sc.clips.map((c, i) => <ClipRow key={c.id} c={c} first={i === 0} sc={sc} id={id} sb={sb} pps={pps} castById={castById} placeName={model.placeName} />)}
            </div>
          ))}
        </Section>

        <RemovedVideos items={sb.removedVideos} />

        {sb.cards?.length ? (
          <Section id="sb-cards" title="Text added in the edit" note="The video model never draws readable text; these cards are laid over the picture by the editor.">
            <div className="rows">
              {sb.cards.map((k, i) => (
                <div className="row" key={i} style={{ gridTemplateColumns: '90px minmax(0,1fr)' }}>
                  <a href={anchorHref(id, k.clip)} className="num">{k.clip}</a>
                  <div className="stack" style={{ '--gap': '4px' }}>
                    <div style={{ fontWeight: 650, fontStretch: k.style === 'handwritten' ? '100%' : '75%', fontStyle: k.style === 'handwritten' ? 'italic' : 'normal', fontSize: 18 }}>{k.text}</div>
                    <p className="muted small">At {k.at}. {k.note}</p>
                  </div>
                </div>
              ))}
            </div>
          </Section>
        ) : null}

        <Section id="sb-price" title="Price" note={sb.quote?.listPrice ? 'Revana list price. The live quote replaces it once the Revana key is saved in Settings.' : 'Live quote from Revana.'}>
          {sb.quote ? (
            <dl className="kv num" style={{ fontSize: 15, maxWidth: 520 }}>
              <dt>Video</dt><dd>{fmtUsd(sb.quote.video - (sb.quote.refVideo || 0))} for {fmtTime(sb.quote.seconds)} at {sb.quote.resolution}, {fmtUsd(sb.quote.pricePerSecond)} a second</dd>
              {sb.quote.refSeconds > 0 ? <><dt>{sb.quote.layoutClips ? 'Blender layouts' : 'Reference videos'}</dt><dd>{fmtUsd(sb.quote.refVideo)} for {fmtTime(sb.quote.refSeconds)} of {sb.quote.layoutClips ? `layout video in ${sb.quote.layoutClips} clips` : `matching reference scenes in ${sb.quote.refClips} clips`} (billed like video)</dd></> : null}
              <dt>Stills</dt><dd>{fmtUsd(sb.quote.stills)} for {sb.quote.stillCount} stills</dd>
              <dt>Safety buffer</dt><dd>{fmtUsd(sb.quote.buffer)} for remakes</dd>
              <dt>Total</dt><dd style={{ fontWeight: 700 }}>{fmtUsd(sb.quote.total)}</dd>
            </dl>
          ) : <p className="muted">Not priced yet.</p>}
          <p className="faint small prose" style={{ marginTop: 10 }}>{sb.quote?.note}</p>
        </Section>

        {sb.notes?.length ? (
          <Section id="sb-notes" title="Planner notes">
            <ul className="prose small muted" style={{ paddingLeft: 18, margin: 0, display: 'grid', gap: 8 }}>
              {sb.notes.map((n, i) => <li key={i}>{n}</li>)}
            </ul>
          </Section>
        ) : null}
      </div>
    </div>
  );
}

const rank = (s) => ({ open: 0, answered: 1, planned: 2, optional: 3 }[s] ?? 4);

/* ---------------------------------------------------------------- derived data */
function build(sb) {
  const byId = Object.fromEntries(sb.clips.map(c => [c.id, c]));
  const castById = Object.fromEntries(sb.cast.map(c => [c.id, c]));
  const stillById = Object.fromEntries(sb.stills.map(s => [s.id, s]));
  const beatAct = Object.fromEntries((sb.beats || []).map(b => [b.id, b.act ?? 1]));
  const actOf = (c) => (c.hook ? 0 : beatAct[c.beats?.[0]] ?? 1);
  const scenes = [];
  for (const c of sb.clips) {
    const { group, title } = splitScene(c.scene);
    c._title = title || c.summary; c._group = group; c._act = actOf(c);
    let sc = scenes.find(s => s.group === group);
    if (!sc) { sc = { group, clips: [], seconds: 0, act: c._act }; scenes.push(sc); }
    sc.clips.push(c); sc.seconds += c.duration;
  }
  const acts = [0, 1, 2, 3].map(a => {
    const sc = scenes.filter(s => s.act === a);
    return { a, name: ACT_NAMES[a], from: sc[0]?.group, to: sc[sc.length - 1]?.group, seconds: sc.reduce((x, s) => x + s.seconds, 0) };
  }).filter(x => x.from);
  const spyIds = ['ads', 'steps', 'decisions', 'cast', 'places', 'stills', 'voices', 'product', ...sb.clips.map(c => c.id), 'cards', 'price', 'notes'];
  const sceneOf = Object.fromEntries(scenes.flatMap(sc => sc.clips.map(c => [c.id, sc.clips[0].id])));
  const placeName = Object.fromEntries(sb.locations.map(l => [l.id, stillById[l.set]?.label || l.id.replace(/_/g, ' ')]));
  return { byId, castById, stillById, scenes, acts, spyIds, sceneOf, placeName };
}

/** Which section is on screen (for the outline). */
function useSpy(ids) {
  const [active, setActive] = useState('');
  const key = ids.join(',');
  useEffect(() => {
    if (!ids.length) return undefined;
    const els = ids.map(i => document.getElementById(`sb-${i}`)).filter(Boolean);
    const seen = new Map();
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) seen.set(e.target.id, e.isIntersecting ? e.boundingClientRect.top : null);
      const on = [...seen.entries()].filter(([, t]) => t != null).sort((a, b) => a[1] - b[1])[0];
      if (on) setActive(on[0].replace(/^sb-/, ''));
    }, { rootMargin: '-10% 0px -70% 0px' });
    els.forEach(el => io.observe(el));
    return () => io.disconnect();
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return active;
}

/* ---------------------------------------------------------------- outline */
function Outline({ id, model, active, sb }) {
  const link = (a, label, extra) => (
    <a key={a} href={anchorHref(id, a)} className={active === a ? 'is-on' : ''}>{label}{extra != null ? <span className="num">{extra}</span> : null}</a>
  );
  return (
    <nav className="outline" aria-label="Storyboard outline">
      <div className="outline-group">
        <div className="outline-title">Plan</div>
        {link('ads', 'The ads, to scale')}
        {link('steps', 'How it gets made')}
        {sb.decisions?.length ? link('decisions', 'Decisions', sb.decisions.filter(d => d.status === 'open').length || null) : null}
      </div>
      <div className="outline-group">
        <div className="outline-title">Built from</div>
        {link('cast', 'Cast', sb.cast.length)}
        {link('places', 'Places', sb.locations.length)}
        {link('stills', 'Reference stills', sb.stills.length)}
        {link('voices', 'Voices', sb.voiceSources.length)}
        {link('product', 'Product', sb.photos.length)}
      </div>
      <div className="outline-group">
        <div className="outline-title">Clips by scene</div>
        {model.scenes.map(sc => link(sc.clips[0].id, sc.group, fmtTime(sc.seconds)))}
      </div>
      <div className="outline-group">
        <div className="outline-title">Edit</div>
        {sb.cards?.length ? link('cards', 'Text cards', sb.cards.length) : null}
        {link('price', 'Price')}
        {sb.notes?.length ? link('notes', 'Planner notes') : null}
      </div>
    </nav>
  );
}

/* ---------------------------------------------------------------- the ads drawn to scale */
function AdStrip({ sb, byId, acts, id }) {
  const max = Math.max(...sb.ads.map(a => a.seconds));
  const ticks = []; for (let t = 0; t <= max; t += 60) ticks.push(t);
  return (
    <div className="stack" style={{ '--gap': '14px' }}>
      <div className="strip">
        {sb.ads.map(ad => (
          <div className="strip-lane" key={ad.id}>
            <div className="strip-label"><div style={{ color: 'var(--text)', fontWeight: 650 }}>Ad {ad.id}</div><div className="num tiny">{fmtTime(ad.seconds)}</div></div>
            <div className="strip-track" style={{ width: `${(ad.seconds / max) * 100}%` }} title={ad.label}>
              {ad.clips.map(cid => {
                const c = byId[cid]; if (!c) return null;
                return (
                  <a key={cid} className={`strip-seg${c.product ? ' has-product' : ''}`} data-act={c._act} href={anchorHref(id, cid)} style={{ flex: `${c.duration} 0 0` }}
                    aria-label={`${cid}, ${c._group}${c._title ? `: ${c._title}` : ''}, ${c.duration} seconds`} title={`${cid}  ${c._group}: ${c._title}  (${c.duration} s)`}>
                  </a>
                );
              })}
            </div>
          </div>
        ))}
        <div className="strip-scale">
          <span />
          <div className="strip-ticks">{ticks.map(t => <span key={t} style={{ left: `${(t / max) * 100}%` }}>{fmtTime(t)}</span>)}</div>
        </div>
      </div>
      <div className="legend">
        {acts.map(a => <span key={a.a}><i style={{ background: `var(--act-${a.a})` }} />{a.name}{a.a ? `: ${a.from} to ${a.to}` : ''}</span>)}
        <span><i className="bar" aria-hidden="true" />Red underline: the product is on screen</span>
      </div>
      <div className="rows">
        {sb.ads.map(ad => (
          <div className="row" key={ad.id} style={{ gridTemplateColumns: '90px minmax(0,1fr) auto', padding: '12px 0' }}>
            <span style={{ fontWeight: 650 }}>Ad {ad.id}</span>
            <span className="muted">{ad.label}, then the shared body ({plural(ad.clips.length, 'clip')})</span>
            <span className="num">{fmtTime(ad.seconds)}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- the order of work */
function Steps({ sb, model }) {
  const waves = {}; for (const c of sb.clips) (waves[c.wave || 1] = waves[c.wave || 1] || []).push(c);
  const w1 = waves[1] || [];
  const later = Object.entries(waves).filter(([w]) => Number(w) > 1);
  const chains = sb.stills.filter(s => s.refs?.some(r => model.stillById[r])).length;
  const pps = sb.quote?.pricePerSecond || 0;
  const cost = (list) => fmtUsd(list.reduce((a, c) => a + c.duration * pps, 0));
  const who = (sid) => { const c = model.castById[sid]; return c ? `${c.name}${/\d/.test(String(c.age)) ? ` (${c.age})` : ''}` : sid; };
  const sourcesIn = (list) => { const ids = new Set(list.map(c => c.id)); return sb.voiceSources.filter(v => ids.has(v.clip)); };
  const voiceText = (vs) => vs.map(v => `${who(v.speaker)} in ${v.clip}`).join(', ');
  const silent = w1.filter(c => !c.words);
  const stillsMade = sb.stills.length > 0 && sb.stills.every(s => s.url);
  const voicesMade = sb.voiceSources.length > 0 && sb.voiceSources.every(v => v.made);
  return (
    <ol className="steps">
      <li className="step"><div>
        <div className="step-title">{stillsMade ? `The ${sb.stills.length} reference stills are already made` : `Make the ${sb.stills.length} reference stills`}</div>
        <p className="step-body">{stillsMade ? 'Kept from the first version of this ad, so nothing is made again and the faces stay the same.' : `On Google Flow with Nano Banana 3 through FlowPilot, downloaded in 4K, each checked by Claude against its description and its colour, and redone up to three times. ${chains} of them are made from another still: older ages from younger ones, Harold's body one step at a time, and a face close-up with real skin detail for every character. Flow's image models cost no Revana dollars.`}</p>
      </div></li>
      <li className="step"><div>
        <div className="step-title">{voicesMade && !later.length ? `All ${plural(w1.length, 'clip')} at once` : `Wave 1: ${plural(w1.length, 'clip')} that need no voice sample`}</div>
        <p className="step-body">{voicesMade && !later.length
          ? `Every character's voice sample is kept from the first version, so no clip waits for another: all of them are sent together and the batch takes about as long as its slowest clip. About ${cost(w1)}.`
          : <>They create the voices of {voiceText(sourcesIn(w1))}. After they are made, 2 to 5 seconds of each calm line is cut out as that character's voice sample.{silent.length ? ` The other ${silent.length} (${silent.map(c => c.id).join(', ')}) have no lines.` : ''} About {cost(w1)}.</>}</p>
      </div></li>
      {later.map(([w, list]) => {
        const vs = sourcesIn(list);
        return (
          <li className="step" key={w}><div>
            <div className="step-title">Wave {w}: {plural(list.length, 'clip')} with voice samples attached</div>
            <p className="step-body">{list.map(c => c.id).join(', ')}. Each gets the reference stills it names and the samples of everyone who speaks in it, so faces, rooms and voices match.{vs.length ? ` This wave also creates the voices of ${voiceText(vs)} for the next one.` : ''} Clips in a wave are made in parallel. About {cost(list)}.</p>
          </div></li>
        );
      })}
      <li className="step"><div>
        <div className="step-title">Check every clip</div>
        <p className="step-body">The speech is transcribed and compared with the script word for word; on-screen text, frozen or black frames, missing lines and colour that does not match the reference stills are caught. Problems are fixed in the edit first (trim, mute, cut); a clip is remade only when the edit cannot save it.</p>
      </div></li>
      <li className="step"><div>
        <div className="step-title">Match the colour</div>
        <p className="step-body">Every clip is measured and gently matched to the reference still of its place (brightness, saturation and colour cast, clamped so a night scene stays a night scene), then gets the same light house grade: honey-amber highlights, soft teal-green shadows. A clip still far from its place is flagged for review.</p>
      </div></li>
      <li className="step"><div>
        <div className="step-title">Cut the three ads</div>
        <p className="step-body">720 by 1280 at 24 frames a second, dead air trimmed (the planned silent shots stay whole), loudness levelled{sb.cards?.length ? " and the story's text cards placed" : ', with no text added anywhere'}. No captions: the finished ads are exported clean as AV WK 49_50.1, .2 and .3 for OnCue. Ads A, B and C share every body clip.</p>
      </div></li>
      <li className="step"><div>
        <div className="step-title">Review and fix</div>
        <p className="step-body">The cut lands on the Review tab. Leave notes at the moment they apply; the fix is planned and priced before anything is remade.</p>
      </div></li>
    </ol>
  );
}

/* ---------------------------------------------------------------- rows */
function ClipLinks({ ids, id, bare, stillById }) {
  if (!ids?.length) return null;
  const items = ids.map(x => <a key={x} href={stillById?.[x] ? anchorHref(id, 'stills') : anchorHref(id, x)} className="num small">{x}</a>);
  return bare ? <>{items}</> : <div className="cluster small"><span className="faint">Clips</span>{items}</div>;
}

function CastRow({ c, sb, model, id }) {
  const main = model.stillById[c.stills?.[0]];
  const extra = (c.stills || []).slice(1).map(s => model.stillById[s]).filter(Boolean);
  const inClips = sb.clips.filter(x => x.images.some(i => c.stills?.includes(i.id)) || x.lines?.some(l => l.speakerId === c.id)).map(x => x.id);
  return (
    <div className="row" style={{ gridTemplateColumns: '160px minmax(0,1fr)' }}>
      <Thumb url={main?.url} label={main?.label || c.name} size="md" />
      <div className="stack" style={{ '--gap': '8px' }}>
        <div className="row-head">
          <span className="row-title">{c.name}{c.age ? `, ${c.age}` : ''}</span>
          <span className="muted small">{c.role}</span>
          {c.is_lead ? <span className="tag tag-hook">Lead</span> : null}
        </div>
        <p className="small prose">{c.look}</p>
        <dl className="kv">
          <dt>Wears</dt><dd>{c.wardrobe}{c.wardrobes?.length ? `; also ${c.wardrobes.map(w => w.description).join('; ')}` : ''}</dd>
          {c.performance ? <><dt>Plays it</dt><dd>{c.performance}</dd></> : null}
          {c.voice ? <><dt>Voice</dt><dd>{c.voice}{c.voiceSource ? <>, made in <a href={anchorHref(id, c.voiceSource.clip)} className="num">{c.voiceSource.clip}</a></> : ''}</dd></> : null}
          {c.looks?.length ? <><dt>Body</dt><dd>{c.looks.map(l => l.description).join(' ')}</dd></> : null}
          {extra.length ? <><dt>Also</dt><dd>{extra.map(s => s.label).join('; ')}</dd></> : null}
        </dl>
        <ClipLinks ids={inClips} id={id} />
      </div>
    </div>
  );
}

function StillRow({ s, stillById, id }) {
  const refs = (s.refs || []).map(r => stillById[r]?.label || (String(r).startsWith('product:') ? `real product photo ${r.slice(8)}` : r));
  return (
    <div className="row" id={`still-${s.id}`} style={{ gridTemplateColumns: '160px minmax(0,1fr)' }}>
      <Thumb url={s.url} label={s.label} size="md" />
      <div className="stack" style={{ '--gap': '8px' }}>
        <div className="row-head"><span className="row-title" style={{ fontSize: 16 }}>{s.label}</span><span className="row-id">{s.id}</span></div>
        {refs.length ? <p className="small"><span className="faint">Made from </span>{refs.join(', ')}</p> : null}
        {s.check ? <p className="small"><span className="faint">The check confirms </span>{s.check}</p> : null}
        {s.usedBy?.length ? <ClipLinks ids={s.usedBy} id={id} /> : <p className="faint small">Used only to make other stills.</p>}
        <details className="more">
          <summary>Prompt</summary>
          <div className="cluster" style={{ alignItems: 'flex-start' }}>
            <p className="prompt-text prose small grow">{s.prompt}</p>
            <CopyButton text={s.prompt} />
          </div>
        </details>
      </div>
    </div>
  );
}

/* The clip made from this board, beside it for comparison (2026-12-11, the user): the take used in the cut first, then
   every other video made for it, each with what it was and why it was not used (2026-12-15, the user: "show all the
   vidoes that got created even the one that was rejected or revised or whatever for a particular scene ... so we can
   view it as well"). Videos of a clip that this one replaced (a revision, a split) are listed here too. */
function MadeClip({ c }) {
  const own = c.made?.takes || [];
  const earlier = (c.made?.earlier || []).flatMap(e => e.takes.map(t => ({ ...t, key: `${e.id}:${t.key}`, label: `${e.id}, ${t.label.charAt(0).toLowerCase()}${t.label.slice(1)}`, note: [t.note, e.note].filter(Boolean).join('. ') || `Made as ${e.id}, which this clip replaced` })));
  const all = [...own, ...earlier];
  const [sel, setSel] = React.useState(null);
  const take = all.find(t => t.key === sel) || all[0] || null;
  if (!take) return c.made?.status && c.made.status !== 'planned' ? <div className="faint small">Made clip: {c.made.status === 'generating' ? 'being made now' : c.made.status}</div> : null;
  return (
    <div className="made-clip">
      <div className="faint small" style={{ marginBottom: 6 }}>What was made{c.made.qc?.score != null ? ` (QC ${c.made.qc.score}/10)` : ''}</div>
      <video key={take.url} src={take.url} controls preload="metadata" playsInline />
      <p className="take-now small">{take.label}{take.note ? <span className="faint">. {take.note}</span> : null}</p>
      {all.length > 1 ? (
        <div className="take-list">
          <div className="faint small">Every video made for this clip ({all.length}). Pick one to play it above.</div>
          <ul className="take-rows" aria-label={`Every video made for ${c.id}`}>
            {all.map(t => (
              <li key={t.key}>
                <button type="button" className="take-row" aria-pressed={take.key === t.key} onClick={() => setSel(t.key)}>
                  <video className="take-thumb" src={`${t.url}#t=0.6`} muted preload="metadata" playsInline tabIndex={-1} aria-hidden="true" />
                  <span className="take-text">
                    <span className="take-label">{t.label}</span>
                    {t.note ? <span className="take-note">{t.note}</span> : null}
                    {t.madeAt ? <span className="take-when">Made {fmtDate(t.madeAt)}</span> : null}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

/* Made clips that are no longer in the plan and could not be matched to the clip that replaced them. */
function RemovedVideos({ items }) {
  if (!items?.length) return null;
  return (
    <Section id="sb-removed" title="Clips made and later taken out of the plan" note="Kept so every video made for this ad can still be watched.">
      <ul className="take-rows" style={{ maxWidth: 760 }}>
        {items.flatMap(e => e.takes.map(t => (
          <li key={`${e.id}:${t.key}`} className="removed-row">
            <video src={t.url} controls preload="metadata" playsInline />
            <div className="take-text">
              <span className="take-label">{e.id}, {t.label.charAt(0).toLowerCase()}{t.label.slice(1)}</span>
              {e.note || t.note ? <span className="take-note">{[e.note, t.note].filter(Boolean).join('. ')}</span> : null}
              {t.madeAt ? <span className="take-when">Made {fmtDate(t.madeAt)}</span> : null}
            </div>
          </li>
        )))}
      </ul>
    </Section>
  );
}

function ClipRow({ c, first, sc, id, sb, pps, castById, placeName }) {
  const lineOf = (s) => s.line || null;
  return (
    <article className="clip" id={`sb-${c.id}`}>
      {first ? <div className="faint small" style={{ marginBottom: -6 }}>{sc.group}, {plural(sc.clips.length, 'clip')}, {fmtTime(sc.seconds)}</div> : null}
      <div className="clip-head">
        <h3 className="clip-scene">{c._title || c._group}</h3>
        <span className="row-id">{c.id}</span>
        {c.hook ? <span className="tag tag-hook">{c._group}</span> : null}
        {c.product ? <span className="tag"><Gel />Product</span> : null}
        {/offer/.test(c.kind) ? <span className="tag">Offer</span> : null}
        {/montage/.test(c.kind) ? <span className="tag">Montage</span> : null}
      </div>
      <div className="clip-meta num">
        <span><b>{c.duration} s</b></span>
        <span>{c.words ? `${c.words} words` : 'No lines'}</span>
        <span>Wave {c.wave || 1}</span>
        <span>{placeName[c.location] || c.location}</span>
        <span>About {fmtUsd((c.billedSeconds || c.duration) * pps)}{c.layout ? ' with its layout' : ''}</span>
      </div>
      {c.planSummary ? (
        <div className="plan-summary">
          <div className="plan-summary-label">What we want to happen</div>
          <p className="prose">{c.planSummary}</p>
        </div>
      ) : <p className="muted prose">{c.summary}</p>}
      <div className="clip-body">
        <div>
          <div className="timebar" aria-hidden="true">
            {c.shots.map((s, i) => <span key={i} className={s.exact ? 'is-exact' : lineOf(s) ? 'is-line' : ''} style={{ flex: `${Math.max(0.3, s.end - s.start)} 0 0` }} />)}
          </div>
          <div className="shots">
            {c.shots.map((s, i) => {
              const l = lineOf(s);
              return (
                <div key={i} className={`shot${l ? ' has-line' : ''}`}>
                  <time className="shot-time">{fmtShot(s.start)}–{fmtShot(s.end)}</time>
                  <div>
                    <div className="shot-action">{s.action}</div>
                    {l ? (
                      <div className={`line${l.vo ? ' is-vo' : ''}`}>
                        <span className="line-who">{l.speaker || castById[l.speakerId]?.name}{s.exact ? <span className="line-exact">key line, said exactly</span> : null}</span>
                        {s.delivery || l.delivery ? <span className="line-how">({s.delivery || l.delivery})</span> : null}
                        <span className="line-text">{l.text}</span>
                      </div>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
        <aside className="stack" style={{ '--gap': '14px' }}>
          {c.layout ? (
            <div className="layout-clip">
              <div className="faint small" style={{ marginBottom: 6 }}>Blender layout: camera, cuts, timing and who stands where</div>
              {c.layout.url ? <video key={c.layout.url} src={c.layout.url} controls muted preload="metadata" playsInline /> : null}
              <p className="faint small" style={{ margin: '6px 0 0' }}>
                Sent to HappyWan without the labels{c.layout.parts.length > 1 ? ` in ${c.layout.parts.length} parts` : ''}; its {c.layout.seconds} s are billed like video.
              </p>
            </div>
          ) : null}
          <MadeClip c={c} />
          <div>
            <div className="faint small" style={{ marginBottom: 6 }}>Built from</div>
            <div className="clip-refs">
              {c.images.map(im => (
                <div className="ref" key={im.id} title={im.label}>
                  <Thumb url={im.url} n={im.n} label="" alt={im.label} size="sm" />
                  <span>{im.label}</span>
                </div>
              ))}
            </div>
          </div>
          {c.refVideo?.pieces?.length || c.refVideo?.skip ? <div>
            <div className="faint small" style={{ marginBottom: 6 }}>Reference scene sent with it</div>
            {c.refVideo?.pieces?.length ? (
              <div className="stack" style={{ '--gap': '8px' }}>
                {c.refVideo.pieces.map(p => (
                  <figure key={p.n} style={{ margin: 0 }}>
                    {p.url ? <video src={p.url} controls muted preload="metadata" style={{ width: '100%', maxWidth: 240, borderRadius: 4, background: '#000' }} /> : null}
                    <figcaption className="faint small num">Video {p.n}: Reference {String(p.src || '').replace(/^r/, '')}, {p.start.toFixed(1)}-{p.end.toFixed(1)} s ({p.seconds} s, silent, captions wiped)</figcaption>
                  </figure>
                ))}
                {c.refVideo.why ? <p className="small muted" style={{ margin: 0 }}>{c.refVideo.why}</p> : null}
              </div>
            ) : <p className="small muted" style={{ margin: 0 }}>None{c.refVideo?.skip ? `: ${c.refVideo.skip}` : ''}.</p>}
          </div> : null}
          {c.voices?.length ? (
            <div>
              <div className="faint small" style={{ marginBottom: 4 }}>Voices</div>
              <ul className="small" style={{ margin: 0, paddingLeft: 16 }}>
                {c.voices.map(v => <li key={v.id}>{v.name}: {v.from === 'made here' ? 'created in this clip' : <>sample from <a href={anchorHref(id, v.from)} className="num">{v.from}</a>{v.audio ? `, sent as audio ${v.audio}` : ''}</>}</li>)}
              </ul>
            </div>
          ) : null}
          {c.cards?.length ? (
            <div>
              <div className="faint small" style={{ marginBottom: 4 }}>Text added in the edit</div>
              {c.cards.map((k, i) => <p className="small" key={i}>{k.text} <span className="faint">at {k.at}</span></p>)}
            </div>
          ) : null}
        </aside>
      </div>
      {c.prompt ? (
        <details className="more">
          <summary>Prompt sent to {sb.model?.label || 'the video model'} <span className="faint num">{c.promptChars.toLocaleString()} characters{c.promptChars > 20000 ? ' (over the 20,000 HappyWan takes)' : ''}</span></summary>
          <div className="prompt">
            {c.promptParts.filter(p => p.text).map(p => (
              <div className="prompt-part" key={p.key}>
                <div className="prompt-key">{p.label}</div>
                <div className="prompt-text">{p.text}</div>
              </div>
            ))}
            <div><CopyButton text={c.prompt} label="Copy the whole prompt" /></div>
          </div>
        </details>
      ) : null}
    </article>
  );
}
const fmtShot = (t) => { const n = Math.round(t * 10) / 10; return Number.isInteger(n) ? `${n}` : n.toFixed(1); };
