import fs from 'fs';
import path from 'path';
import { execFile } from 'child_process';
import ffmpegPath from 'ffmpeg-static';

const FONT = fs.existsSync('/System/Library/Fonts/Helvetica.ttc')
  ? '/System/Library/Fonts/Helvetica.ttc'
  : '/System/Library/Fonts/Supplemental/Arial.ttf';

function run(bin, args) {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { maxBuffer: 64 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        const tail = (stderr || err.message || '').trim().split('\n').slice(-8).join('\n');
        reject(new Error('ffmpeg failed: ' + tail));
      } else resolve({ stdout, stderr });
    });
  });
}

export const ffmpeg = (args) => run(ffmpegPath, ['-y', '-hide_banner', '-loglevel', 'error', ...args]);

/** Media info via ffmpeg's own stream dump (ffprobe-static ships an x86 binary that fails on Apple Silicon). */
export async function probe(file) {
  const stderr = await new Promise((resolve) => {
    execFile(ffmpegPath, ['-hide_banner', '-i', file, '-f', 'null', '-'], { maxBuffer: 16 * 1024 * 1024 }, (_err, _out, err) => resolve(err || ''));
  });
  const d = stderr.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
  const duration = d ? (+d[1]) * 3600 + (+d[2]) * 60 + (+d[3]) : 0;
  const v = stderr.match(/Stream #\d+:\d+.*Video:.*?(\d{2,5})x(\d{2,5})/);
  const hasAudio = /Stream #\d+:\d+.*Audio:/.test(stderr);
  return { duration, width: v ? +v[1] : 0, height: v ? +v[2] : 0, hasAudio };
}

export function dims(aspect) {
  switch (aspect) {
    case '16:9': return { width: 1920, height: 1080 };
    case '1:1': return { width: 1080, height: 1080 };
    case '4:5': return { width: 1080, height: 1350 };
    default: return { width: 1080, height: 1920 };
  }
}

/** Grab n evenly spaced frames as JPEGs. Returns [{time, path}]. */
export async function extractFrames(video, outDir, n = 8) {
  fs.mkdirSync(outDir, { recursive: true });
  const { duration } = await probe(video);
  const frames = [];
  for (let i = 0; i < n; i++) {
    const t = duration > 0 ? (duration * (i + 0.5)) / n : i;
    const out = path.join(outDir, `frame-${String(i + 1).padStart(2, '0')}.jpg`);
    await ffmpeg(['-ss', t.toFixed(2), '-i', video, '-frames:v', '1', '-vf', 'scale=768:-2', '-q:v', '3', out]);
    frames.push({ time: Math.round(t * 10) / 10, path: out });
  }
  return frames;
}

export async function extractAudio(video, out) {
  const { hasAudio } = await probe(video);
  if (!hasAudio) return null;
  await ffmpeg(['-i', video, '-vn', '-ac', '1', '-ar', '44100', '-b:a', '128k', out]);
  return out;
}

/** Convert any audio (aiff from `say`, wav, etc.) to mp3. */
export async function toMp3(input, out) {
  await ffmpeg(['-i', input, '-vn', '-ac', '1', '-ar', '44100', '-b:a', '160k', out]);
  return out;
}

function escapeDrawtext(s) {
  return s.replace(/\\/g, '\\\\').replace(/'/g, '\u2019').replace(/:/g, '\\:').replace(/%/g, '\\%').replace(/,/g, '\\,');
}

function wrap(text, width = 26) {
  const words = text.split(/\s+/);
  const lines = [];
  let line = '';
  for (const w of words) {
    if ((line + ' ' + w).trim().length > width) { lines.push(line.trim()); line = w; }
    else line += ' ' + w;
  }
  if (line.trim()) lines.push(line.trim());
  return lines.slice(0, 8).join('\n');
}

/** Solid-color placeholder clip with the prompt drawn on it (mock provider). */
export async function placeholderClip({ text, duration, out, width, height, color = '#1a1a1a', label = '' }) {
  const body = escapeDrawtext(wrap(text || '', Math.round(width / 42)));
  const head = escapeDrawtext(label);
  const vf = [
    `drawtext=fontfile=${FONT}:text='${head}':fontcolor=#ff6a00:fontsize=${Math.round(width / 18)}:x=(w-text_w)/2:y=h*0.3`,
    `drawtext=fontfile=${FONT}:text='${body}':fontcolor=white:fontsize=${Math.round(width / 30)}:x=(w-text_w)/2:y=h*0.42:line_spacing=12`,
  ].join(',');
  await ffmpeg([
    '-f', 'lavfi', '-i', `color=c=${color}:s=${width}x${height}:d=${duration}:r=30`,
    '-vf', vf, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-t', String(duration), out,
  ]);
  return out;
}

function assTime(sec) {
  const cs = Math.round(sec * 100);
  const h = Math.floor(cs / 360000), m = Math.floor((cs % 360000) / 6000), s = Math.floor((cs % 6000) / 100), c = cs % 100;
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(c).padStart(2, '0')}`;
}

/** Split a caption into short ad-style chunks and time them proportionally across the scene. */
function chunks(text, maxWords = 5) {
  const words = text.replace(/\s+/g, ' ').trim().split(' ');
  const out = [];
  for (let i = 0; i < words.length; i += maxWords) out.push(words.slice(i, i + maxWords).join(' '));
  return out;
}

/** Write an ASS subtitle file with an explicit PlayRes so font sizes are predictable at any output size. */
export function writeAss(scenes, out, width, height) {
  const fontSize = Math.round(height * 0.03);
  const marginV = Math.round(height * 0.14);
  let body = '';
  let t = 0;
  for (const sc of scenes) {
    const d = Math.max(0.5, Number(sc.duration) || 3);
    if (sc.caption) {
      const parts = chunks(sc.caption);
      const total = parts.reduce((a, p) => a + p.length, 0) || 1;
      let cur = t;
      for (const part of parts) {
        const len = (d - 0.1) * (part.length / total);
        body += `Dialogue: 0,${assTime(cur)},${assTime(cur + len)},Default,,0,0,0,,${part.replace(/\n/g, '\\N')}\n`;
        cur += len;
      }
    }
    t += d;
  }
  const header = `[Script Info]
ScriptType: v4.00+
PlayResX: ${width}
PlayResY: ${height}
WrapStyle: 0
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,Helvetica,${fontSize},&H00FFFFFF,&H000000FF,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,${Math.max(2, Math.round(fontSize / 14))},0,2,${Math.round(width * 0.08)},${Math.round(width * 0.08)},${marginV},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;
  fs.writeFileSync(out, header + body);
  return out;
}

/**
 * Assemble the final ad.
 * scenes: [{ clip, duration, audio?, useClipAudio?, caption? }]
 */
export async function assemble({ scenes, width, height, out, captions = true }) {
  const args = [];
  const filters = [];
  let inputIdx = 0;
  const vLabels = [], aLabels = [];
  for (let i = 0; i < scenes.length; i++) {
    const sc = scenes[i];
    const d = Math.max(0.5, Number(sc.duration) || 3);
    args.push('-i', sc.clip);
    const vi = inputIdx++;
    filters.push(`[${vi}:v]fps=30,scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},setsar=1,tpad=stop_mode=clone:stop_duration=${d},trim=0:${d},setpts=PTS-STARTPTS,format=yuv420p[v${i}]`);
    vLabels.push(`[v${i}]`);
    let ai;
    if (sc.useClipAudio) {
      ai = vi; // the generated clip carries the performed dialogue
    } else if (sc.audio && fs.existsSync(sc.audio)) {
      args.push('-i', sc.audio); ai = inputIdx++;
    } else {
      args.push('-f', 'lavfi', '-t', String(d), '-i', 'anullsrc=r=44100:cl=stereo'); ai = inputIdx++;
    }
    filters.push(`[${ai}:a]aresample=44100,aformat=channel_layouts=stereo,apad=whole_dur=${d},atrim=0:${d},asetpts=PTS-STARTPTS[a${i}]`);
    aLabels.push(`[a${i}]`);
  }
  const n = scenes.length;
  filters.push(`${vLabels.join('')}concat=n=${n}:v=1:a=0[vcat]`);
  filters.push(`${aLabels.join('')}concat=n=${n}:v=0:a=1[aout]`);
  let vFinal = '[vcat]';
  if (captions && scenes.some(s => s.caption)) {
    const ass = writeAss(scenes, out.replace(/\.mp4$/, '.ass'), width, height);
    filters.push(`[vcat]ass='${ass.replace(/'/g, "\\'").replace(/:/g, '\\:')}'[vsub]`);
    vFinal = '[vsub]';
  }
  await ffmpeg([
    ...args,
    '-filter_complex', filters.join(';'),
    '-map', vFinal, '-map', '[aout]',
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', out,
  ]);
  return out;
}
