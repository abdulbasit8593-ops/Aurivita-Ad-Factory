// Stage 2 (section 5): study the reference video for style -> STYLE_STILL and STYLE_VIDEO blocks.
import fs from 'fs';
import path from 'path';
import { fdir, claude, imageBlock, text, transcribe, writeJSON, log, ffmpeg, probe } from './util.js';

const str = { type: 'string' };
const SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['genre', 'lighting', 'grade', 'lens', 'camera', 'skin', 'hook_construction', 'casting', 'style_still', 'style_video', 'pacing'],
  properties: {
    genre: str, lighting: str, grade: str, lens: str, camera: str, skin: str, pacing: str,
    hook_construction: { ...str, description: 'shot lengths, inserts, how anything sensitive is implied rather than shown' },
    casting: { ...str, description: 'ages and body types' },
    style_still: { ...str, description: 'STYLE_STILL block for image prompts, following the template exactly' },
    style_video: { ...str, description: 'STYLE_VIDEO block that starts the COMMON block of every video prompt' },
  },
};

export async function analyzeReference(project, settings, script) {
  const ref = project.reference?.path && fs.existsSync(project.reference.path) ? project.reference.path : null;
  const dir = fdir(project, 'reference');
  const content = [];
  if (ref) {
    const info = await probe(ref);
    const hook = path.join(dir, 'hook.png'); const whole = path.join(dir, 'whole.png');
    // section 5.1: first 40 s at 1.5 fps, whole video at 1 frame / 6 s
    await ffmpeg(['-t', '40', '-i', ref, '-vf', 'fps=1.5,scale=144:256:force_original_aspect_ratio=increase,crop=144:256,tile=10x6', '-frames:v', '1', hook]);
    const step = Math.max(6, info.duration / 60);
    await ffmpeg(['-i', ref, '-vf', `fps=1/${step.toFixed(2)},scale=144:256:force_original_aspect_ratio=increase,crop=144:256,tile=10x6`, '-frames:v', '1', whole]);
    let tr = null;
    try { const clip40 = path.join(dir, 'hook40.wav'); await ffmpeg(['-t', '40', '-i', ref, '-vn', '-ac', '1', '-ar', '16000', clip40]); tr = await transcribe(clip40, { model: settings.whisperModel || 'small.en' }); } catch { /* no audio */ }
    writeJSON(path.join(dir, 'hook-transcript.json'), tr);
    content.push(text(`Reference video (${Math.round(info.duration)} s). Contact sheet 1: the first 40 seconds at 1.5 frames per second, read left to right, top to bottom.`));
    content.push(await imageBlock(hook, 1440));
    content.push(text(`Contact sheet 2: the whole video, one frame every ${step.toFixed(1)} s.`));
    content.push(await imageBlock(whole, 1440));
    if (tr?.segments?.length) content.push(text(`Hook transcript with timestamps:\n${tr.segments.map(s => `${s.start}-${s.end}s: ${s.text}`).join('\n')}`));
  } else content.push(text('No reference video was supplied. Derive the style from the script alone.'));
  content.push(text(`The ad: "${script.title}". Genre and world from the script's production notes: ${script.production_notes.join(' | ').slice(0, 2000)}`));
  content.push(text(`Write the two reusable blocks.
STYLE_STILL template: "Cinematic film still, full-frame cinema camera, 35-50mm lens, shallow depth of field, <lighting>, <grade>, natural realistic skin texture with pores and sweat, grounded <genre> drama. Vertical 9:16. Every sign, label, logo, screen and paper in frame is blank."
STYLE_VIDEO template: "Grounded cinematic <genre> drama, vertical 9:16, handheld camera, shallow depth of field, realistic skin with sweat and pores, <grade>."
Fill the <> parts from the reference's look (lighting, palette and grade, lens feel, camera movement, skin texture). Describe only the look, never the reference's story, people or captions.`));
  const style = await claude(settings, { system: 'You are a cinematographer breaking down a reference ad so an AI video model can match its look.', content, schema: SCHEMA, maxTokens: 8000 });
  writeJSON(path.join(dir, 'style.json'), style);
  log(project, `Stage 2 done: ${ref ? 'reference video studied' : 'no reference video, style taken from the script'} – ${style.genre}; ${style.grade}.`);
  return style;
}
