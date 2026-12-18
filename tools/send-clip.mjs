// Send one or more clips NOW (PAID) from their compiled requests (clips/<id>.json, written by the app), into the app's
// clips folder, on the route you choose. The app's Resume then finds each file (or resumes its job from <id>.mp4.id) and
// checks it; a job is never paid twice. Use it to resend a clip the provider timed out, without waiting for the run.
//   node tools/send-clip.mjs <project id> <clip id> [<clip id> ...] [--route rest|mcp]
import path from 'path';
import { load, imp } from './_app.mjs';
const args = process.argv.slice(2);
const route = args.includes('--route') ? args[args.indexOf('--route') + 1] : undefined;
const [id, ...ids] = args.filter((a, i) => !a.startsWith('--') && args[i - 1] !== '--route');
if (!id || !ids.length) { console.log('usage: node tools/send-clip.mjs <project id> <clip id> [...] [--route rest|mcp]'); process.exit(1); }
const { settings, dir, clipsDir } = await load(id);
const { run } = await imp('factory/provider.js');
const { readJSON } = await imp('factory/util.js');
const { MODELS } = await imp('brand.js');
await Promise.all(ids.map(async (cid) => {
  const req = readJSON(path.join(clipsDir, `${cid}.json`));
  if (!req) { console.log(`${cid}: no compiled request (clips/${cid}.json); let the app compile it first`); return; }
  const input = { prompt: req.prompt, duration: req.duration, resolution: settings.videoResolution || '720p', aspect_ratio: '9:16', audio: true, ...(req.image_urls.length ? { image_urls: req.image_urls } : {}), ...(req.audio_urls.length ? { audio_urls: req.audio_urls } : {}), ...(req.video_urls?.length ? { video_urls: req.video_urls } : {}), ...(req.image_url ? { image_url: req.image_url } : {}) };
  const t0 = Date.now();
  try {
    const r = await run({ key: settings.videoApiKey, model: settings.videoModel || MODELS.video, input, out: path.join(clipsDir, `${cid}.mp4`), label: `clip ${cid}`, spendLog: path.join(dir, 'spend.log'), route, onLog: (m) => console.log(`${cid}: ${m}`) });
    console.log(`${cid}: DONE in ${((Date.now() - t0) / 60000).toFixed(1)} min, $${r.costUsd}`);
  } catch (e) { console.log(`${cid}: FAILED ${e.message}`); }
}));
