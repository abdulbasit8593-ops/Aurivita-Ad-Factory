// Lay a line clip's voice over the main clip where the speaker's mouth opens: the line's words (found by Whisper)
// start at <at> seconds; the main clip's own sound is turned down (-9 dB) under it; the picture is copied untouched.
// The clip as made is kept beside it (<id>.nocry.mp4). Then the app's QC checks it and the project records it.
// FIRST check the line is really missing: node tools/line-check.mjs <clip> <from> <to> (no prompt). Laying a line over
// a take that already has it doubles the voice.
//   node tools/lay-in-line.mjs <project id> <clip id> <main file in clips/> <line clip in clips/> <at seconds>
import fs from 'fs';
import path from 'path';
import ffmpegPath from 'ffmpeg-static';
import { execFileSync } from 'child_process';
import { load, imp } from './_app.mjs';
const [id, cid, mainName, lineName, atStr] = process.argv.slice(2);
if (!id || !cid || !mainName || !lineName || atStr == null) { console.log('usage: node tools/lay-in-line.mjs <project id> <clip id> <main file> <line clip> <at seconds>'); process.exit(1); }
const { settings, clipsDir } = await load(id);
const { transcribe } = await imp('factory/util.js');
const main = path.join(clipsDir, mainName); const line = path.join(clipsDir, lineName);
const tr = await transcribe(line, { model: settings.whisperModel || 'small.en' });
if (!tr.words.length) { console.log('The line clip is silent too: nothing laid in.'); process.exit(1); }
const a = Math.max(0, tr.words[0].start - 0.12), b = tr.words.at(-1).end + 0.35, T = Number(atStr), T2 = T + (b - a), ms = Math.round(T * 1000);
console.log(`line heard "${tr.words.map(w => w.word).join(' ')}" ${a.toFixed(2)}-${b.toFixed(2)} s, laid at ${T} s`);
const patched = path.join(clipsDir, `${cid}.patched.mp4`);
execFileSync(ffmpegPath, ['-y', '-hide_banner', '-loglevel', 'error', '-i', main, '-i', line, '-filter_complex', `[0:a]volume=0.35:enable='between(t,${T.toFixed(3)},${T2.toFixed(3)})'[m];[1:a]atrim=start=${a.toFixed(3)}:end=${b.toFixed(3)},asetpts=PTS-STARTPTS,adelay=${ms}|${ms}[c];[m][c]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[a]`, '-map', '0:v', '-map', '[a]', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', patched]);
const appFile = path.join(clipsDir, `${cid}.mp4`);
const keep = path.join(clipsDir, `${cid}.nocry.mp4`); if (!fs.existsSync(keep)) fs.copyFileSync(main, keep);
fs.copyFileSync(patched, appFile);
console.log(`${cid}.mp4 now has the line; the clip as made is ${path.basename(keep)}. Next: node tools/qc-clip.mjs ${id} ${cid}`);
