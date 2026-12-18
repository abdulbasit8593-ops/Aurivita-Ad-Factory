// Quick look at a layout before rendering it: builds the spec in a background Blender, renders the first frame of
// every shot (and the last frame of shots that move) and puts them side by side in layout/<clip>_sheet.jpg.
//   node tools/blender/layout-stills.mjs <spec.json>
import fs from 'fs';
import path from 'path';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const BLENDER = process.env.BLENDER_EXE || 'C:/Program Files/Blender Foundation/Blender 5.1/blender.exe';
const run = (cmd, args) => new Promise((res, rej) => { const p = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] }); let o = '', e = ''; p.stdout.on('data', (d) => { o += d; }); p.stderr.on('data', (d) => { e += d; }); p.on('close', (c) => (c === 0 ? res(o) : rej(new Error((e || o).slice(-1500))))); });
const specPath = path.resolve(process.argv[2]);
const spec = JSON.parse(fs.readFileSync(specPath, 'utf8'));
const dir = path.dirname(specPath);
const sd = path.join(dir, `${spec.clip}_stills`);
fs.rmSync(sd, { recursive: true, force: true });
const out = await run(BLENDER, ['-b', '--factory-startup', '--python', path.join(HERE, 'build_layout.py'), '--', `spec=${specPath}`, 'stills=1']);
const err = out.match(/Error[^\n]*|Traceback[\s\S]{0,800}/);
const files = fs.existsSync(sd) ? fs.readdirSync(sd).filter((f) => f.endsWith('.png')).sort() : [];
if (!files.length) { console.log(out.slice(-2000)); process.exit(1); }
const sheet = path.join(dir, `${spec.clip}_sheet.jpg`);
const fc = files.length > 1 ? `${files.map((_, i) => `[${i}]scale=300:-2[v${i}]`).join(';')};${files.map((_, i) => `[v${i}]`).join('')}hstack=inputs=${files.length}` : '[0]scale=300:-2';
await run('ffmpeg', ['-v', 'error', '-y', ...files.flatMap((f) => ['-i', path.join(sd, f)]), '-filter_complex', fc, '-q:v', '3', sheet]);
console.log(`${sheet}\nframes: ${files.join(', ')}${err ? `\nwarning: ${err[0].slice(0, 300)}` : ''}`);
