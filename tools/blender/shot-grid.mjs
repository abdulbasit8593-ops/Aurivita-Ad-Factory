// One picture per shot, layout above and result below (the middle frame of each shot, and the first and last frame
// of shots with a move), to check shot by shot how closely HappyWan followed the layout.
// usage: node tools/blender/shot-grid.mjs <ad id> <clip id> [result.mp4]   ->  layout/<clip>_grid.jpg
import fs from 'fs';
import path from 'path';
import { spawn } from 'child_process';
import { load } from '../_app.mjs';

const [id, cid, given] = process.argv.slice(2);
const { dir, clipsDir, plan } = await load(id);
const clip = plan.clips.find((c) => c.id === cid);
// a layout sent in parts still has the whole clean video beside them
const layout = Array.isArray(clip.layout) ? path.join(dir, 'layout', `${cid}_layout.mp4`) : (path.isAbsolute(clip.layout) ? clip.layout : path.join(dir, clip.layout));
const result = given ? path.resolve(given) : path.join(clipsDir, `${cid}.mp4`);
const spec = JSON.parse(fs.readFileSync(path.join(dir, 'layout', `${cid}.json`), 'utf8'));
const times = [];
for (const s of spec.shots) {
  const moves = s.cam_to || Object.values(s.people || {}).some((p) => p.to);
  if (moves) times.push(s.start + 0.15, s.end - 0.15); else times.push((s.start + s.end) / 2);
}
const run = (args) => new Promise((res, rej) => { const p = spawn('ffmpeg', args, { stdio: ['ignore', 'ignore', 'pipe'] }); let e = ''; p.stderr.on('data', (d) => { e += d; }); p.on('close', (c) => (c === 0 ? res() : rej(new Error(e.slice(-600))))); });
const tmp = path.join(dir, 'layout', `_grid_${cid}`);
fs.mkdirSync(tmp, { recursive: true });
const grab = async (src, t, f) => run(['-v', 'error', '-y', '-ss', t.toFixed(2), '-i', src, '-frames:v', '1', '-vf', 'scale=240:426:force_original_aspect_ratio=decrease,pad=240:426:(ow-iw)/2:(oh-ih)/2', f]);
const top = [], bot = [];
for (const [i, t] of times.entries()) {
  const a = path.join(tmp, `l${i}.png`), b = path.join(tmp, `r${i}.png`);
  await grab(layout, t, a); await grab(result, t, b);
  top.push(a); bot.push(b);
}
const out = path.join(dir, 'layout', `${path.basename(result, '.mp4')}_grid.jpg`);
const inputs = [...top, ...bot].flatMap((f) => ['-i', f]);
const n = times.length;
const lay = [...Array(2 * n).keys()].map((k) => `${(k % n) * 240}_${Math.floor(k / n) * 426}`).join('|');
await run(['-v', 'error', '-y', ...inputs, '-filter_complex', `xstack=inputs=${2 * n}:layout=${lay}`, '-q:v', '3', out]);
fs.rmSync(tmp, { recursive: true, force: true });
console.log(`${out}  (top: layout, bottom: result; times ${times.map((t) => t.toFixed(1)).join(', ')} s)`);
