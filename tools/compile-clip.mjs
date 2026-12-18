// FREE: compile clips exactly as the app would send them (writes clips/<id>.json) and show what goes out.
//   node tools/compile-clip.mjs <project id> <clip id> [...] [--print]
import path from 'path';
import { load, imp } from './_app.mjs';
const args = process.argv.slice(2);
const [id, ...ids] = args.filter((a) => !a.startsWith('--'));
const { settings, project, ctx } = await load(id);
const { compileClip } = await imp('factory/compiler.js');
for (const cid of ids) {
  const clip = ctx.plan.clips.find((c) => c.id === cid);
  const req = await compileClip(project, settings, ctx, clip);
  console.log(`${cid}: ${req.duration} s, prompt ${req.prompt.length} chars, ${req.image_urls.length} images, ${req.audio_urls.length} voices, videos: ${(req.video_urls || []).map((v) => path.basename(v)).join(', ') || 'none'}`);
  if (args.includes('--print')) console.log(req.prompt);
}
