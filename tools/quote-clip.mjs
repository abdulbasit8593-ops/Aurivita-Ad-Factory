// FREE: the live Revana price of compiled clips (clips/<id>.json) exactly as they would be sent, reference videos
// (e.g. a Blender layout video) included. Uploads the local files first (free; cached 13 days), then quotes.
//   node tools/quote-clip.mjs <project id> <clip id> [<clip id> ...]
import path from 'path';
import { load, imp } from './_app.mjs';
const [id, ...ids] = process.argv.slice(2);
if (!id || !ids.length) { console.log('usage: node tools/quote-clip.mjs <project id> <clip id> [...]'); process.exit(1); }
const { settings, clipsDir } = await load(id);
const { quote, upload } = await imp('factory/provider.js');
const { readJSON } = await imp('factory/util.js');
const { MODELS } = await imp('brand.js');
const key = settings.videoApiKey;
const up = (v) => (typeof v === 'string' && path.isAbsolute(v) ? upload(key, v) : v);
let total = 0;
for (const cid of ids) {
  const req = readJSON(path.join(clipsDir, `${cid}.json`));
  if (!req) { console.log(`${cid}: not compiled`); continue; }
  const input = { prompt: req.prompt, duration: req.duration, resolution: settings.videoResolution || '720p', aspect_ratio: '9:16', audio: true,
    ...(req.image_urls.length ? { image_urls: await Promise.all(req.image_urls.map(up)) } : {}),
    ...(req.audio_urls.length ? { audio_urls: await Promise.all(req.audio_urls.map(up)) } : {}),
    ...(req.video_urls?.length ? { video_urls: await Promise.all(req.video_urls.map(up)) } : {}),
    ...(req.image_url ? { image_url: await up(req.image_url) } : {}) };
  const q = await quote(key, settings.videoModel || MODELS.video, input);
  total += q.usd;
  console.log(`${cid}: ${req.duration} s, ${req.image_urls.length} images, ${req.audio_urls.length} voices, ${req.video_urls?.length || 0} videos, prompt ${req.prompt.length} chars -> $${q.usd.toFixed(2)}`);
}
console.log(`total $${total.toFixed(2)}`);
