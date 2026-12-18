// Layout video for one clip: build it in the open Blender (MCP add-on socket), save the .blend, render it in a
// background Blender, and encode two videos next to the spec:
//   <clip>_layout.mp4            clean (what HappyWan gets: no text, no marks)
//   <clip>_layout_labeled.mp4    with shot number, size and line burned in (for people only, never sent)
// usage: node tools/blender/make-layout.mjs <spec.json> [--bg] [--no-build] [--labels]
//   --bg  build in a background Blender instead of the open one (use it when several layouts are made at once)
import fs from 'fs';
import path from 'path';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';
import { runPy } from './bl.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BLENDER = process.env.BLENDER_EXE || 'C:/Program Files/Blender Foundation/Blender 5.1/blender.exe';

function run(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], ...opts });
    let out = '', err = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { err += d; });
    p.on('close', (code) => (code === 0 ? resolve(out) : reject(new Error(`${path.basename(cmd)} exited ${code}: ${(err || out).slice(-1500)}`))));
  });
}

const specPath = path.resolve(process.argv[2]);
const flags = new Set(process.argv.slice(3));
const spec = JSON.parse(fs.readFileSync(specPath, 'utf8'));
const dir = path.dirname(specPath);
const blend = path.join(dir, `${spec.clip}.blend`);
const frames = path.join(dir, `${spec.clip}_frames`);
const fps = spec.fps || 24;

if (flags.has('--bg')) {
  // build in a background Blender (no window, no socket): safe to run several at once
  const out = await run(BLENDER, ['-b', '--factory-startup', '--python', path.join(HERE, 'build_layout.py'), '--', `spec=${specPath}`, 'save=1']);
  console.log((out.match(/\{"built".*\}/) || [''])[0]);
} else if (!flags.has('--no-build')) {
  const code = fs.readFileSync(path.join(HERE, 'build_layout.py'), 'utf8');
  const out = await runPy(`__file__ = ${JSON.stringify(path.join(HERE, 'build_layout.py'))}\n` + code, { spec: specPath, save: '1' });
  console.log(out.trim());
}
fs.rmSync(frames, { recursive: true, force: true });
fs.mkdirSync(frames, { recursive: true });
const t0 = Date.now();
await run(BLENDER, ['-b', blend, '-o', path.join(frames, 'f_####'), '-F', 'PNG', '-a']);
const n = fs.readdirSync(frames).filter((f) => f.endsWith('.png')).length;
console.log(`rendered ${n} frames in ${Math.round((Date.now() - t0) / 1000)} s`);

const clean = path.join(dir, `${spec.clip}_layout.mp4`);
await run('ffmpeg', ['-v', 'error', '-y', '-framerate', String(fps), '-start_number', '0', '-i', path.join(frames, 'f_%04d.png'),
  '-c:v', 'libx264', '-preset', 'slow', '-crf', '16', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', clean]);
console.log(`clean: ${clean}`);

// Revana refuses one reference video over 30 s (HappyWan: 2-45 s each, 45 s in all): a longer clip's layout goes in
// parts cut at shot boundaries, each part 2-29.5 s. layout/<clip>_layout.json lists what to send.
const MAXP = 29.5;
const rel = (f) => path.relative(path.dirname(dir), f).split(path.sep).join('/');
let parts = [{ file: rel(clean), start: 0, end: spec.duration }];
if (spec.duration > MAXP) {
  const cuts = spec.shots.map((s) => s.start).filter((t) => t >= spec.duration - MAXP && t <= MAXP && t >= 2 && spec.duration - t >= 2);
  if (!cuts.length) throw new Error(`${spec.clip}: no shot boundary splits ${spec.duration} s into parts of at most ${MAXP} s`);
  const cut = cuts.reduce((a, t) => (Math.abs(t - spec.duration / 2) < Math.abs(a - spec.duration / 2) ? t : a));
  parts = [];
  for (const [i, [a, b]] of [[0, cut], [cut, spec.duration]].entries()) {
    const f = path.join(dir, `${spec.clip}_layout_${i + 1}.mp4`);
    await run('ffmpeg', ['-v', 'error', '-y', '-framerate', String(fps), '-start_number', String(Math.round(a * fps)), '-i', path.join(frames, 'f_%04d.png'),
      '-frames:v', String(Math.round((b - a) * fps)), '-c:v', 'libx264', '-preset', 'slow', '-crf', '16', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', f]);
    parts.push({ file: rel(f), start: a, end: b });
  }
  console.log(`parts: ${parts.map((p) => `${p.file} ${p.start}-${p.end} s`).join(', ')}`);
}
fs.writeFileSync(path.join(dir, `${spec.clip}_layout.json`), JSON.stringify({ clip: spec.clip, duration: spec.duration, parts, labeled: rel(path.join(dir, `${spec.clip}_layout_labeled.mp4`)) }, null, 1));

if (flags.has('--labels')) {
  // shot labels for people: "S3 · 4.0-9.2 s · over Malik's shoulder onto Vince ..." at the top
  const esc = (s) => s.replace(/\\/g, '\\\\').replace(/:/g, '\\:').replace(/'/g, '\u2019').replace(/%/g, '\\%');
  const font = 'C\\:/Windows/Fonts/arialbd.ttf';
  const draws = spec.shots.map((s) => {
    const txt = esc(`S${s.n}  ${s.start.toFixed(1)}-${s.end.toFixed(1)} s  (${(s.end - s.start).toFixed(1)} s)`);
    const lab = esc((s.label || '').slice(0, 60));
    const en = `enable='between(t,${s.start},${s.end - 0.001})'`;
    return `drawtext=fontfile='${font}':text='${txt}':x=20:y=24:fontsize=30:fontcolor=white:box=1:boxcolor=black@0.55:boxborderw=8:${en},` +
      `drawtext=fontfile='${font}':text='${lab}':x=20:y=72:fontsize=22:fontcolor=white:box=1:boxcolor=black@0.55:boxborderw=6:${en}`;
  }).join(',');
  const labeled = path.join(dir, `${spec.clip}_layout_labeled.mp4`);
  await run('ffmpeg', ['-v', 'error', '-y', '-i', clean, '-vf', draws, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', labeled]);
  console.log(`labeled: ${labeled}`);
}
