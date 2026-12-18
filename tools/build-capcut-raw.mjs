// CapCut project with the RAW clips of an ad (the user, 2026-12-11: "just the raw clips without any editing ... arrange
// according to the script"): each clip used in the cut WHOLE (in point 0, full length to the 30 fps frame), 1.0x, its
// own sound, nothing cut or muted, on ONE track: Hook 1, 3.5 s gap, Hook 2, gap, Hook 3, gap, then the body back to
// back. Needs the ad-edit skill's capcut.py (CAPCUT_PY, else ~/.claude/skills/ad-edit/scripts/capcut.py).
//   node tools/build-capcut-raw.mjs <project id> "<CapCut project name>"
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import { load } from './_app.mjs';
const [id, name] = process.argv.slice(2);
if (!id || !name) { console.log('usage: node tools/build-capcut-raw.mjs <project id> "<CapCut project name>"'); process.exit(1); }
const { project, dir, plan } = await load(id);
const CAPCUT = process.env.CAPCUT_PY || path.join(os.homedir(), '.claude', 'skills', 'ad-edit', 'scripts', 'capcut.py');
const FPS = 30, GAP = 3.5;
const dur = (f) => parseFloat(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f]).toString());
const hooks = plan.clips.filter(c => c.hook_id).map(c => c.id); const body = plan.clips.filter(c => !c.hook_id).map(c => c.id);
const clips = []; const lines = []; let f = 0;
const fmt = (s) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;
const place = (cid, label) => {
  const file = (project.factory.clips?.[cid]?.file || path.join(dir, 'clips', `${cid}.mp4`)).replace(/\\/g, '/');
  if (!fs.existsSync(file)) { lines.push(`${cid} MISSING`); return; }
  const n = Math.floor(dur(file) * FPS + 1e-6);
  clips.push({ file, start: f / FPS, duration: n / FPS, in: 0, speed: 1.0 }); lines.push(`${cid} ${label.padEnd(6)} ${fmt(f / FPS)} - ${fmt((f + n) / FPS)}`); f += n;
};
hooks.forEach((h, i) => { place(h, `Hook ${i + 1}`); f += Math.round(GAP * FPS); });
body.forEach(cid => place(cid, 'Body'));
const work = path.join(dir, 'capcut-raw'); fs.mkdirSync(work, { recursive: true });
fs.writeFileSync(path.join(work, 'edit.json'), JSON.stringify({ mode: 'tracks', fps: FPS, tracks: [{ name: 'Raw clips - Hooks + Body', kind: 'video', volume: 1.0, clips }] }, null, 1));
fs.writeFileSync(path.join(work, 'edit_config.json'), JSON.stringify({ work_dir: '.', canvas: [1080, 1920], capcut_name: name }, null, 1));
fs.writeFileSync(path.join(work, 'layout.txt'), lines.join('\n') + `\n${clips.length} clips, ends ${fmt(f / FPS)}, whole, 1.0x\n`);
console.log(lines.join('\n'));
execFileSync('python', [CAPCUT, 'edit_config.json', name], { cwd: work, stdio: 'inherit' });
