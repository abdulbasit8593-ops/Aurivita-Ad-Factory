// How spoken lines are written for the video model (added 2026-12-01 at the team's request).
// 1. Acronyms: Seedance guessed at them ("NAD+" came out "NDD", "EGF" came out "EFJ"). Known acronyms are
//    written letter by letter in the spoken line and spelled out once more in a pronunciation note.
//    Scripts and captions keep the normal spelling. Add more in data/pronunciations.json:
//    { "PDRN": "P-D-R-N", "GHK-Cu": "G-H-K copper" }
// 2. Accent: voices drifted into British accents. Every voice line now states the accent and that it never
//    changes, unless the script or the character is written with a non-American accent on purpose.
import fs from 'fs';
import path from 'path';
import { DATA } from '../lib/store.js';
import { BRAND } from '../brand.js';

const BUILT_IN = {
  'NAD+': 'N-A-D plus', NAD: 'N-A-D', NMN: 'N-M-N', EGF: 'E-G-F', 'GHK-Cu': 'G-H-K copper', PDRN: 'P-D-R-N',
  SPF: 'S-P-F', UV: 'U-V', DNA: 'D-N-A', CBD: 'C-B-D', FDA: 'F-D-A', BBL: 'B-B-L', IV: 'I-V',
  ER: 'E-R', PT: 'P-T', TV: 'T-V', ID: 'I-D', AC: 'A-C', VFW: 'V-F-W', RSVP: 'R-S-V-P', MD: 'M-D', 'OB-GYN': 'O-B-G-Y-N',
  CEO: 'C-E-O', DIY: 'D-I-Y', ATM: 'A-T-M', ICU: 'I-C-U', PTA: 'P-T-A', HOA: 'H-O-A', DMV: 'D-M-V', IRS: 'I-R-S',
};
// letter names, so the note can say "en, ay, dee"
const NAMES = { A: 'ay', B: 'bee', C: 'see', D: 'dee', E: 'ee', F: 'eff', G: 'jee', H: 'aitch', I: 'eye', J: 'jay', K: 'kay', L: 'el', M: 'em', N: 'en', O: 'oh', P: 'pee', Q: 'cue', R: 'ar', S: 'ess', T: 'tee', U: 'you', V: 'vee', W: 'double-you', X: 'ex', Y: 'why', Z: 'zee' };

function table() {
  let extra = {};
  try { extra = JSON.parse(fs.readFileSync(path.join(DATA, 'pronunciations.json'), 'utf8')); } catch { /* none yet */ }
  return { ...BUILT_IN, ...extra };
}
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The line as the voice should say it, plus the acronyms it contains and the brand words that need a note. */
export function spoken(text) {
  const t = table(); const used = [];
  let out = String(text || '');
  for (const k of Object.keys(t).sort((a, b) => b.length - a.length)) {
    const re = new RegExp(`(^|[^A-Za-z0-9])${esc(k)}(?![A-Za-z0-9+])`, 'g');
    if (re.test(out)) { out = out.replace(re, (m, pre) => `${pre}${t[k]}`); used.push(k); }
  }
  // brand and product words keep their spelling in the line; the note says how to pronounce them
  // (Tavio lesson: names and the brand were said wrong in almost every ad - "Tavi", "Marith", "belly tyo")
  const words = Object.keys(BRAND.pronounce || {}).filter(w => new RegExp(`(^|[^A-Za-z])${esc(w)}(?![A-Za-z])`).test(out));
  return { text: out, used, words };
}

/** One sentence telling the model how to say the acronyms and brand words used in this clip. */
export function pronunciationNote(keys, words = []) {
  const t = table();
  const parts = [...new Set(keys)].map(k => {
    const letters = t[k].replace(/ (plus|copper)$/, '').split('-').map(x => NAMES[x.toUpperCase()] || x).join(', ');
    const tail = (t[k].match(/ (plus|copper)$/) || [])[1];
    return `"${t[k]}" is said letter by letter: ${letters}${tail ? `, then "${tail}"` : ''}`;
  });
  const seen = new Set();
  for (const w of words) { const say = BRAND.pronounce[w]; if (!say || seen.has(say)) continue; seen.add(say); parts.push(`"${w}" is said ${say}, slowly and clearly every time`); }
  return parts.length ? `Pronunciation, exactly: ${parts.join('; ')}. Never blend letters, swap letters or change a name.` : '';
}

const NON_US = /\b(british|english accent|england|london|cockney|scottish|scotland|irish|ireland|welsh|australian|aussie|new zealand|kiwi|south african|jamaican|caribbean|nigerian|ghanaian|kenyan|indian accent|french|spanish|mexican|puerto rican|cuban|latin|russian|german|italian|filipino|korean|chinese|japanese|vietnamese)\b/i;

/** Accent rule for one character's voice. */
export function accentLine(name, cast = {}, dialect = '') {
  // only a voice written with a non-American accent on purpose is exempt (a character's heritage or look is not)
  const voice = cast.voice || '';
  const m = voice.match(NON_US);
  if (/accent|brogue|lilt|drawl(?! american)/i.test(voice) && m) return `${name} speaks English with the same light ${m[0]} accent in every line, never drifting to another accent.`;
  // a script written wholly in a non-American dialect (no American voices at all) keeps the dialect it describes
  if (NON_US.test(dialect) && !/american/i.test(dialect)) return `${name} keeps exactly the accent the script describes in every line, never drifting to another accent.`;
  return `${name} speaks with a natural American accent in every line, never a British or any other accent, the same voice and accent from start to finish.`;
}

/** Accent rule for the whole clip. */
export function accentCommon(dialect = '') {
  if (NON_US.test(dialect) && /american/i.test(dialect)) return 'Every voice keeps its own accent for the whole clip: American voices stay American, and only the characters written with another accent use it; nobody ever speaks with a British accent.';
  return NON_US.test(dialect) ? 'Every voice keeps one consistent accent for the whole clip.' : 'All voices, including any voice-over, have natural American accents throughout; nobody ever speaks with a British accent.';
}
