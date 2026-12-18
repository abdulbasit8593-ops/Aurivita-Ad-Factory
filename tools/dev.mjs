// Starts the API server (port 3991) and the Vite client (port 5191) together from any folder.
// Same as `npm run dev`, for launchers that cannot set a working directory.
import { spawn } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(root);
const kids = [
  spawn(process.execPath, ['server/index.js'], { stdio: 'inherit', cwd: root }),
  spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--config', 'client/vite.config.js'], { stdio: 'inherit', cwd: root }),
];
let stopping = false;
const stop = () => { if (stopping) return; stopping = true; for (const k of kids) { try { k.kill(); } catch { /* gone */ } } setTimeout(() => process.exit(0), 300); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
kids.forEach(k => k.on('exit', (code) => { if (!stopping) console.log(`a dev process exited (code ${code}); stopping the other`); stop(); }));
