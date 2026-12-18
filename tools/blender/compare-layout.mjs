// Layout vs result, for checking how closely HappyWan followed a Blender layout:
//   <clip>_vs_layout.mp4   side by side (layout | result) with the result's sound, for people
//   <clip>_overlay.mp4     the layout laid over the result at 50%, to see framing and positions line up
// usage: node tools/blender/compare-layout.mjs <ad id> <clip id> [result.mp4]
import fs from 'fs';
import path from 'path';
import { spawn } from 'child_process';
import { load, imp } from '../_app.mjs';

const [id, cid, given] = process.argv.slice(2);
const { project, dir, clipsDir, plan } = await load(id);
const clip = plan.clips.find((c) => c.id === cid);
// a layout sent in parts still has the whole clean video beside them
const layout = Array.isArray(clip.layout) ? path.join(dir, 'layout', `${cid}_layout.mp4`) : (path.isAbsolute(clip.layout) ? clip.layout : path.join(dir, clip.layout));
const result = given ? path.resolve(given) : path.join(clipsDir, `${cid}.mp4`);
for (const f of [layout, result]) if (!fs.existsSync(f)) { console.log(`missing ${f}`); process.exit(1); }
const out = path.join(dir, 'layout');
const run = (args) => new Promise((res, rej) => { const p = spawn('ffmpeg', args, { stdio: ['ignore', 'ignore', 'pipe'] }); let e = ''; p.stderr.on('data', (d) => { e += d; }); p.on('close', (c) => (c === 0 ? res() : rej(new Error(e.slice(-800))))); });
const font = 'C\\:/Windows/Fonts/arialbd.ttf';
const tag = (t) => `drawtext=fontfile='${font}':text='${t}':x=12:y=12:fontsize=24:fontcolor=white:box=1:boxcolor=black@0.55:boxborderw=6`;
const base = path.basename(result, '.mp4');
const sbs = path.join(out, `${base}_vs_layout.mp4`);
await run(['-v', 'error', '-y', '-i', layout, '-i', result, '-filter_complex',
  `[0:v]fps=24,scale=360:640,setsar=1,${tag('LAYOUT')}[a];[1:v]fps=24,scale=360:640,setsar=1,${tag('HAPPYWAN')}[b];[a][b]hstack=inputs=2[v]`,
  '-map', '[v]', '-map', '1:a?', '-c:v', 'libx264', '-crf', '20', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '128k', sbs]);
const ov = path.join(out, `${base}_overlay.mp4`);
await run(['-v', 'error', '-y', '-i', result, '-i', layout, '-filter_complex',
  `[0:v]fps=24,scale=360:640,setsar=1[r];[1:v]fps=24,scale=360:640,setsar=1,format=rgba,colorchannelmixer=aa=0.5[l];[r][l]overlay=0:0:shortest=1[v]`,
  '-map', '[v]', '-c:v', 'libx264', '-crf', '22', '-pix_fmt', 'yuv420p', ov]);
console.log(`side by side: ${sbs}\noverlay: ${ov}`);
