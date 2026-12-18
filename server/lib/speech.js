import fs from 'fs';
import path from 'path';
import { execFile } from 'child_process';
import { toMp3 } from './ffmpeg.js';

const EL = 'https://api.elevenlabs.io/v1';

function elHeaders(settings, json = true) {
  const h = { 'xi-api-key': settings.elevenLabsKey };
  if (json) h['Content-Type'] = 'application/json';
  return h;
}

export function speechMode(settings) {
  return settings.speechProvider === 'elevenlabs' && settings.elevenLabsKey ? 'elevenlabs' : 'local';
}

/** Speech-to-text. Returns { text, words } or null when no STT provider is configured. */
export async function transcribe({ settings, audioPath }) {
  if (speechMode(settings) !== 'elevenlabs') return null;
  const form = new FormData();
  form.append('model_id', 'scribe_v1');
  form.append('file', new Blob([fs.readFileSync(audioPath)]), path.basename(audioPath));
  const r = await fetch(`${EL}/speech-to-text`, { method: 'POST', headers: elHeaders(settings, false), body: form });
  if (!r.ok) throw new Error(`ElevenLabs STT failed (${r.status}): ${(await r.text()).slice(0, 300)}`);
  const j = await r.json();
  return { text: j.text || '', words: j.words || [], language: j.language_code };
}

/** Text-to-speech to an mp3 file. */
export async function synthesize({ settings, text, out, voiceId }) {
  if (speechMode(settings) === 'elevenlabs') {
    const vid = voiceId || settings.elevenLabsVoiceId || '21m00Tcm4TlvDq8ikWAM';
    const r = await fetch(`${EL}/text-to-speech/${vid}?output_format=mp3_44100_128`, {
      method: 'POST', headers: elHeaders(settings),
      body: JSON.stringify({ text, model_id: 'eleven_multilingual_v2', voice_settings: { stability: 0.45, similarity_boost: 0.8, style: 0.3 } }),
    });
    if (!r.ok) throw new Error(`ElevenLabs TTS failed (${r.status}): ${(await r.text()).slice(0, 300)}`);
    fs.writeFileSync(out, Buffer.from(await r.arrayBuffer()));
    return out;
  }
  // Local fallback: macOS `say`
  const aiff = out.replace(/\.mp3$/, '.aiff');
  await new Promise((res, rej) => execFile('say', ['-v', settings.localVoice || 'Samantha', '-o', aiff, text], (e) => e ? rej(new Error('macOS say failed: ' + e.message)) : res()));
  await toMp3(aiff, out);
  fs.unlinkSync(aiff);
  return out;
}

export async function listVoices(settings) {
  if (speechMode(settings) !== 'elevenlabs') {
    return new Promise((res) => execFile('say', ['-v', '?'], (e, stdout) => {
      if (e) return res([]);
      res(stdout.split('\n').filter(Boolean).map(l => { const m = l.match(/^(\S.*?)\s{2,}(\S+)/); return m ? { id: m[1], name: `${m[1]} (${m[2]})`, local: true } : null; }).filter(Boolean));
    }));
  }
  const r = await fetch(`${EL}/voices`, { headers: elHeaders(settings, false) });
  if (!r.ok) throw new Error(`ElevenLabs voices failed (${r.status})`);
  const j = await r.json();
  return (j.voices || []).map(v => ({ id: v.voice_id, name: v.name, category: v.category }));
}

/** Instant voice clone from the reference video's audio track. */
export async function cloneVoice({ settings, name, audioPath }) {
  if (speechMode(settings) !== 'elevenlabs') throw new Error('Voice cloning needs an ElevenLabs API key (Settings → Speech).');
  const form = new FormData();
  form.append('name', name);
  form.append('files', new Blob([fs.readFileSync(audioPath)]), path.basename(audioPath));
  form.append('remove_background_noise', 'true');
  const r = await fetch(`${EL}/voices/add`, { method: 'POST', headers: elHeaders(settings, false), body: form });
  if (!r.ok) throw new Error(`ElevenLabs clone failed (${r.status}): ${(await r.text()).slice(0, 300)}`);
  const j = await r.json();
  return j.voice_id;
}