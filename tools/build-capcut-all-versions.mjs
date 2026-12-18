// CapCut project with EVERY version of AV WK 49_50 (v1 + v2: used clips, remakes, tests, replacement shots, the lines
// made on their own), colour-graded (tools/grade-all-versions.mjs), WHOLE and at 1.0x, scene by scene in script order
// on ONE visible track: each scene's versions back to back (v2 used first), the hooks 3.5 s apart like the user's hook
// layout, a 2 s gap between body scenes. The file name of each piece says what it is ("05.2 The collapse - v2 take 2").
//   node tools/build-capcut-all-versions.mjs ["<graded folder>"] ["<CapCut project name>"]
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
const DIR = process.argv[2] || path.resolve('data', 'exports', 'AV WK 49_50 - all versions graded');
const NAME = process.argv[3] || 'AV WK 49_50 - All Versions (graded)';
const CAPCUT = process.env.CAPCUT_PY || path.join(os.homedir(), '.claude', 'skills', 'ad-edit', 'scripts', 'capcut.py');
const FPS = 30;
const list = JSON.parse(fs.readFileSync(path.join(DIR, 'versions.json'), 'utf8')).sort((a, b) => a.group - b.group || a.take - b.take);
const dur = (f) => parseFloat(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f]).toString());
const work = path.join(DIR, 'capcut'); fs.mkdirSync(work, { recursive: true });
const clips = []; const lines = []; let f = 0; let lastGroup = null;
const fmt = (s) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;
for (const v of list) {
  if (lastGroup !== null && v.group !== lastGroup) f += Math.round((lastGroup <= 3 ? 3.5 : 2) * FPS); // hooks 3.5 s apart, scenes 2 s
  lastGroup = v.group;
  const file = v.graded.replace(/\\/g, '/'); const n = Math.floor(dur(file) * FPS + 1e-6);
  clips.push({ file, start: f / FPS, duration: n / FPS, in: 0, speed: 1.0 });
  lines.push(`${fmt(f / FPS)}  ${path.basename(file, '.mp4')}  (${(n / FPS).toFixed(1)} s)`);
  f += n;
}
fs.writeFileSync(path.join(work, 'edit.json'), JSON.stringify({ mode: 'tracks', fps: FPS, tracks: [{ name: 'All versions, graded, scene by scene', kind: 'video', volume: 1.0, clips }] }, null, 1));
fs.writeFileSync(path.join(work, 'edit_config.json'), JSON.stringify({ work_dir: '.', canvas: [1080, 1920], capcut_name: NAME }, null, 1));
fs.writeFileSync(path.join(work, 'layout.txt'), lines.join('\n') + `\n${clips.length} pieces, ends ${fmt(f / FPS)}\n`);
console.log(`${clips.length} pieces, timeline ends ${fmt(f / FPS)}`);
execFileSync('python', [CAPCUT, 'edit_config.json', NAME], { cwd: work, stdio: 'inherit' });
