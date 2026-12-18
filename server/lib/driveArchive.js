// Google Drive archive, driven from inside Ad Factory.
//
// 1. Upload on finish: when an ad finishes (or a fix produces new versions), a copy of its
//    out/ folder is uploaded to Drive right away. Local files are KEPT, so the player and
//    fixes keep working.
// 2. Nightly cleanup (03:00): ads that are done, archived and untouched for 3+ days are
//    re-checked against Drive and their local MP4s deleted to free the Mac.
//
// Both run scripts/archive_to_drive.py (rclone, checksum-verified). Jobs run one at a time,
// and the script also takes a file lock, so a manual run never overlaps these.
// Turn it all off by creating data/drive-archive.off. Output: data/archive-auto.log.
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawn } from 'child_process';
import { ROOT, DATA } from './store.js';

const SCRIPT = path.join(ROOT, 'scripts', 'archive_to_drive.py');
const LOG = path.join(DATA, 'archive-auto.log');
const OFF = path.join(DATA, 'drive-archive.off');
const CLEANUP_HOUR = 3;
const UPLOAD_DELAY_MS = 15_000; // let the last writes and the project save settle

const queue = [];           // [{ key, args }]
let running = null;
let lastCleanupDay = null;

const enabled = () => !fs.existsSync(OFF) && fs.existsSync(SCRIPT);
const stamp = () => new Date().toISOString().replace('T', ' ').slice(0, 19);
const note = (msg) => { try { fs.appendFileSync(LOG, `[${stamp()}] ${msg}\n`); } catch { /* never break the app over a log line */ } };

function pump() {
  if (running || !queue.length) return;
  const job = queue.shift();
  running = job;
  note(`start: ${job.key}`);
  const out = fs.openSync(LOG, 'a');
  const env = { ...process.env, PATH: `${path.join(os.homedir(), '.local', 'bin')}:${process.env.PATH || ''}` };
  let child;
  try {
    child = spawn('python3', ['-u', job.script || SCRIPT, ...job.args], { cwd: ROOT, env, stdio: ['ignore', out, out] });
  } catch (e) {
    note(`could not start (${e.message})`); fs.closeSync(out); running = null; setImmediate(pump); return;
  }
  child.on('error', (e) => note(`error: ${e.message}`));
  child.on('close', (code) => {
    fs.closeSync(out);
    note(`end: ${job.key} (exit ${code})`);
    running = null;
    setImmediate(pump);
  });
}

function enqueue(key, args, script = SCRIPT) {
  if (!enabled()) return;
  if (queue.some(j => j.key === key)) return;
  queue.push({ key, args, script });
  pump();
}

/** Call when an ad finishes or a fix produces new versions. Uploads a copy; deletes nothing. */
export function archiveOnFinish(projectId) {
  if (!projectId || !enabled()) return;
  setTimeout(() => enqueue(`upload ${projectId}`, ['--apply', `--only=${projectId}`, '--min-age-days', '0'] /* = form: ids may start with '-' */), UPLOAD_DELAY_MS);
}

/** Call after an ad (or a cut) is approved or moved back to review: refreshes "Approved Ads" on Drive. */
const SYNC_SCRIPT = path.join(ROOT, 'scripts', 'sync_approved.py');
let approvedTimer = null;
export function syncApprovedSoon() {
  if (!enabled() || !fs.existsSync(SYNC_SCRIPT)) return;
  clearTimeout(approvedTimer); // several clicks in a row become one sync
  approvedTimer = setTimeout(() => enqueue('approved ads sync', ['--apply'], SYNC_SCRIPT), 20_000);
}

/** Starts the nightly cleanup timer (checks every 10 minutes, runs once a day at 03:xx). */
export function startNightlyCleanup() {
  const tick = () => {
    const now = new Date();
    const day = now.toDateString();
    if (now.getHours() === CLEANUP_HOUR && lastCleanupDay !== day && enabled()) {
      lastCleanupDay = day;
      enqueue('nightly cleanup', ['--apply', '--free-space', '--smallest-first']);
    }
  };
  setInterval(tick, 10 * 60 * 1000).unref();
  tick();
}
