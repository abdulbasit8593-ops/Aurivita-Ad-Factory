// PAID. Make ONE scripted line as its own short clip, with that speaker's voice sample and nothing else to say, for
// laying its voice over the main clip (tools/lay-in-line.mjs). HappyWan drops or sobs crying/shouted lines inside a
// long clip; alone, with a plain delivery, it says every word ("My son! My son! Oh my God!" came out clear on the
// second try with "loud and clear, every word plainly spoken, no sobbing").
//   node tools/make-line-clip.mjs <project id> <clip id> <line id> "<what the shot shows>" [seconds=6] [--delivery "..."] --yes
import path from 'path';
import { load, imp } from './_app.mjs';
const a = process.argv.slice(2);
const opt = (k) => (a.includes(k) ? a[a.indexOf(k) + 1] : null);
const pos = a.filter((x, i) => !x.startsWith('--') && a[i - 1] !== '--delivery');
const [id, cid, lineId, action, secs] = pos;
if (!id || !cid || !lineId || !action) { console.log('usage: node tools/make-line-clip.mjs <project id> <clip id> <line id> "<shot>" [seconds] [--delivery "..."] --yes'); process.exit(1); }
if (!a.includes('--yes')) { console.log('This makes a paid clip (about $0.44 for 6 s at 720p). Add --yes once the user has approved it.'); process.exit(1); }
const { settings, dir, clipsDir, plan, ctx, project } = await load(id);
const { compileClip } = await imp('factory/compiler.js');
const { run } = await imp('factory/provider.js');
const { transcribe } = await imp('factory/util.js');
const { lineIndex } = await imp('factory/planner.js');
const lines = lineIndex(ctx.script); const L = lines[lineId]; if (!L) throw new Error(`No line ${lineId}`);
const main = plan.clips.find(c => c.id === cid);
const people = main.images.filter(im => /^(cast|face)_/.test(im));
const set = main.images.find(im => /^set_/.test(im));
const dur = Number(secs) || 6;
const clip = { id: `${cid}line`, kind: 'drama', hook_id: '', scene: `${main.scene} · ${lineId} on its own`, beats: main.beats, duration: dur, location: main.location, lead_look: main.lead_look || '', product: false,
  images: [...people, ...(set ? [set] : [])], line_ids: [lineId], voices: [L.speaker],
  guidelines: [`${L.speaker} is the only one who speaks; everyone else keeps their mouth closed.`, 'Every word is spoken clearly and loudly enough to understand, never sobbed, laughed or whispered.'],
  sound: 'The same place; only the voice, loud and close. No music.',
  shots: [{ start: 0, end: dur, action, line_id: lineId, delivery: opt('--delivery') || 'loud and clear, every word plainly spoken, no sobbing', exact: true }] };
// <clip>cry.mp4, <clip>cry2.mp4, ...: the Review tab and the Storyboard list them as "The line made on its own"
const fs = await import('fs');
const tries = fs.readdirSync(clipsDir).map(f => f.match(new RegExp(`^${cid}cry(\\d*)\\.mp4$`))).filter(Boolean).map(m => Number(m[1] || 1));
const k = tries.length ? Math.max(...tries) + 1 : 1; const n = k === 1 ? '' : String(k);
const req = await compileClip(project, settings, ctx, clip, { reqName: `${cid}cry${n}.json` });
const out = path.join(clipsDir, `${cid}cry${n}.mp4`);
const input = { prompt: req.prompt, duration: req.duration, resolution: settings.videoResolution || '720p', aspect_ratio: '9:16', audio: true, ...(req.image_urls.length ? { image_urls: req.image_urls } : {}), ...(req.audio_urls.length ? { audio_urls: req.audio_urls } : {}) };
const r = await run({ key: settings.videoApiKey, model: settings.videoModel || 'happywan', input, out, label: `line ${cid} ${lineId}`, spendLog: path.join(dir, 'spend.log'), onLog: (m) => console.log(m) });
const tr = await transcribe(out, { model: 'small.en' });
console.log(`made ${path.basename(out)} ($${r.costUsd}); heard: ${tr.words.map(w => `${w.word}@${w.start.toFixed(2)}`).join(' ') || '(nothing)'}`);
console.log(`next: node tools/lay-in-line.mjs ${id} ${cid} ${cid}.mp4 ${path.basename(out)} <seconds where the mouth opens>`);
