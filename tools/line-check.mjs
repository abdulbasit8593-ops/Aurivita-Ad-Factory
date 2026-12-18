// Transcribe ONLY a window of a video, with NO prompt. Whisper's whole-clip pass drops short shouted or crying lines
// ("Harold! Harold!" was called missing in three takes that all had it), and a prompt can make it hear words that are
// not there (with the cast names as prompt it heard "Ah! Ah!"). Use this before paying for any "missing line" remake.
//   node tools/line-check.mjs <video> <from s> <to s>
import { execFileSync } from 'child_process';
import os from 'os';
import path from 'path';
import ffmpegPath from 'ffmpeg-static';
import { imp } from './_app.mjs';
const [file, from, to] = process.argv.slice(2);
if (!file || from == null || to == null) { console.log('usage: node tools/line-check.mjs <video> <from s> <to s>'); process.exit(1); }
const { transcribe } = await imp('factory/util.js');
const wav = path.join(os.tmpdir(), `line-check-${Date.now()}.wav`);
execFileSync(ffmpegPath, ['-hide_banner', '-loglevel', 'error', '-y', '-ss', String(from), '-to', String(to), '-i', file, '-vn', '-ac', '1', '-ar', '16000', wav]);
const t = await transcribe(wav, { model: 'small.en', prompt: '' });
console.log(`${path.basename(file)} ${from}-${to}s: ${t.words.map(w => `${w.word}@${(Number(from) + w.start).toFixed(2)}`).join(' ') || '(nothing heard)'}`);
