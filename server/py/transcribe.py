"""Transcribe a clip with word timestamps (local faster-whisper). Prints JSON to stdout.

usage: python3 transcribe.py <media file> [model] [--prompt "names and terms"] [--no-condition]
"""
import json
import os
import shutil
import subprocess
import sys

import numpy as np
from faster_whisper import WhisperModel


def load_audio(path):
    """16 kHz mono float32 samples decoded by ffmpeg. faster-whisper's own decoder (PyAV) breaks when the installed
    PyAV is newer than it expects (2026-12-10 on this laptop: "open() got an unexpected keyword argument
    'metadata_errors'"), and then every clip check failed; ffmpeg is always installed for the edit anyway."""
    ff = os.environ.get('FFMPEG') or shutil.which('ffmpeg') or 'ffmpeg'
    p = subprocess.run([ff, '-v', 'error', '-nostdin', '-i', path, '-vn', '-ac', '1', '-ar', '16000', '-f', 's16le', '-'],
                       stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    if p.returncode != 0 and not p.stdout:
        err = p.stderr.decode('utf8', 'replace')
        # a clip with no sound track: report no speech (the check then lists every line as missing) instead of crashing
        if 'does not contain any stream' in err or 'matches no streams' in err:
            return np.zeros(16000, dtype=np.float32)
        raise RuntimeError('ffmpeg could not read the audio: ' + err.strip()[-300:])
    return np.frombuffer(p.stdout, np.int16).astype(np.float32) / 32768.0


def main():
    args = sys.argv[1:]
    prompt = None
    condition = True
    if '--prompt' in args:
        i = args.index('--prompt')
        prompt = args[i + 1]
        del args[i:i + 2]
    if '--no-condition' in args:
        args.remove('--no-condition')
        condition = False
    path = args[0]
    name = args[1] if len(args) > 1 else os.environ.get('WHISPER_MODEL', 'small.en')
    model = WhisperModel(name, device='cpu', compute_type='int8')
    segments, info = model.transcribe(load_audio(path), word_timestamps=True, vad_filter=True, beam_size=5,
                                      initial_prompt=prompt, condition_on_previous_text=condition)
    words, segs = [], []
    for s in segments:
        segs.append({'start': round(s.start, 2), 'end': round(s.end, 2), 'text': s.text.strip()})
        for w in (s.words or []):
            words.append({'start': round(w.start, 2), 'end': round(w.end, 2), 'word': w.word.strip(), 'p': round(w.probability, 2)})
    print(json.dumps({'language': info.language, 'language_probability': round(info.language_probability, 2), 'segments': segs, 'words': words}))


if __name__ == '__main__':
    main()
