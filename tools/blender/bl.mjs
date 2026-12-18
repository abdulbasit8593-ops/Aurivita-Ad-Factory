// Talk to Blender through the "MCP for Blender" add-on's socket (127.0.0.1:9876), the same bridge its MCP server uses.
// Blender must be open with the add-on enabled (it auto-starts its server): blender.exe --addons blender_mcp
//   node tools/blender/bl.mjs ping
//   node tools/blender/bl.mjs info                      scene summary
//   node tools/blender/bl.mjs code <file.py> [k=v ...]   run a Python file inside Blender (k=v become ARGS dict)
//   node tools/blender/bl.mjs expr "<python>"           run one line of Python
//   node tools/blender/bl.mjs shot <out.png> [max]      viewport screenshot
import net from 'net';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const HOST = process.env.BLENDER_HOST || '127.0.0.1';
const PORT = Number(process.env.BLENDER_PORT || 9876);

export function send(type, params = {}, timeoutMs = 20 * 60 * 1000) {
  return new Promise((resolve, reject) => {
    const s = net.createConnection({ host: HOST, port: PORT });
    let buf = Buffer.alloc(0);
    const t = setTimeout(() => { s.destroy(); reject(new Error(`Blender did not answer "${type}" within ${Math.round(timeoutMs / 1000)} s`)); }, timeoutMs);
    s.on('connect', () => s.write(JSON.stringify({ type, params })));
    s.on('data', (d) => {
      buf = Buffer.concat([buf, d]);
      try { const j = JSON.parse(buf.toString('utf8')); clearTimeout(t); s.end(); resolve(j); } catch { /* wait for the rest */ }
    });
    s.on('error', (e) => { clearTimeout(t); reject(e); });
  });
}

/** Run Python inside Blender; ARGS (a dict) is defined for the script. Returns captured stdout. */
export async function runPy(code, args = {}) {
  const head = `import json as _j\nARGS = _j.loads(${JSON.stringify(JSON.stringify(args))})\n`;
  const r = await send('execute_code', { code: head + code });
  if (r.status !== 'success') {
    let m = r.message || JSON.stringify(r);
    try { const e = JSON.parse(m); m = `${e.exception_type}: ${e.message}\n${e.traceback}`; } catch { /* plain text */ }
    throw new Error(m);
  }
  return r.result?.result ?? '';
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const [cmd, a1, ...rest] = process.argv.slice(2);
  try {
    if (cmd === 'ping') console.log(JSON.stringify(await send('ping')));
    else if (cmd === 'info') console.log(JSON.stringify((await send('get_scene_info')).result, null, 1));
    else if (cmd === 'code') {
      const args = Object.fromEntries(rest.map((kv) => { const i = kv.indexOf('='); return [kv.slice(0, i), kv.slice(i + 1)]; }));
      process.stdout.write(await runPy(fs.readFileSync(a1, 'utf8'), args));
    } else if (cmd === 'expr') process.stdout.write(await runPy(a1));
    else if (cmd === 'shot') {
      const out = path.resolve(a1);
      const r = await send('get_viewport_screenshot', { filepath: out, max_size: Number(rest[0] || 1000), format: 'png' });
      console.log(JSON.stringify(r).slice(0, 400));
    } else { console.error('usage: ping | info | code <file.py> [k=v] | expr "<py>" | shot <out.png>'); process.exit(2); }
  } catch (e) { console.error(String(e.message || e)); process.exit(1); }
}
