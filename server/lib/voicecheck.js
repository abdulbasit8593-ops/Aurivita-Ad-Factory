import fs from 'fs';
import path from 'path';

/**
 * Spoken-line handling for Seedance's built-in voices.
 *  - spokenForm(): the line as the voice should read it (numbers, money, times and hyphenated
 *    compounds written out), so the voice engine never has to guess.
 *  - checkWords(): strict word-by-word comparison of the script line with what Whisper heard,
 *    so a mangled word ("eight pile" for "eight-pack") is caught instead of passing a fuzzy match.
 *  - a pronunciation lexicon of words the voices got wrong before, fed back into planning.
 */

const ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];

export function numWords(n) {
  n = Math.floor(Number(n));
  if (!Number.isFinite(n)) return '';
  if (n < 20) return ONES[n];
  if (n < 100) return TENS[Math.floor(n / 10)] + (n % 10 ? ' ' + ONES[n % 10] : '');
  if (n < 1000) return ONES[Math.floor(n / 100)] + ' hundred' + (n % 100 ? ' ' + numWords(n % 100) : '');
  if (n < 10000 && n % 100 === 0 && n % 1000 !== 0) return numWords(n / 100) + ' hundred'; // 1200 → twelve hundred
  if (n < 1e6) return numWords(Math.floor(n / 1000)) + ' thousand' + (n % 1000 ? ' ' + numWords(n % 1000) : '');
  if (n < 1e9) return numWords(Math.floor(n / 1e6)) + ' million' + (n % 1e6 ? ' ' + numWords(n % 1e6) : '');
  return String(n);
}

/** The line written the way it should be heard. */
export function spokenForm(line) {
  let s = String(line || '');
  // Whisper splits numbers into tokens ("$1", ",200", "50", "%"): glue them back first
  s = s.replace(/\$\s+(?=\d)/g, '$').replace(/(\d)\s*([,.])\s*(\d{3})\b/g, '$1$2$3').replace(/(\d)\s+%/g, '$1%').replace(/(\d)\s+(st|nd|rd|th)\b/gi, '$1$2');
  s = s.replace(/\$(\d[\d,]*)(?:\.(\d+))?(?:\s*(million|billion|k)\b)?/gi, (_, a, dec, unit) => {
    const n = Number(a.replace(/,/g, ''));
    if (unit) return `${numWords(n)}${dec ? ' point ' + dec.split('').map(d => ONES[+d]).join(' ') : ''} ${/k/i.test(unit) ? 'thousand' : unit.toLowerCase()} dollars`;
    return `${numWords(n)} dollars${dec && +dec ? ' and ' + numWords(+dec) + ' cents' : ''}`;
  });
  s = s.replace(/\b(\d{1,2}):(\d{2})\s*(a\.?m\.?|p\.?m\.?)?/gi, (_, h, m, ap) => `${numWords(+h)}${+m ? ' ' + (+m < 10 ? 'oh ' + numWords(+m) : numWords(+m)) : ''}${ap ? ' ' + (/a/i.test(ap) ? 'A.M.' : 'P.M.') : ''}`);
  s = s.replace(/\b(\d+)\s*(a\.?m\.?|p\.?m\.?)(?=\W|$)/gi, (_, h, ap) => `${numWords(+h)} ${/a/i.test(ap) ? 'A.M.' : 'P.M.'}`);
  s = s.replace(/\b(\d+)%/g, (_, n) => `${numWords(+n)} percent`);
  s = s.replace(/\b(\d+)(st|nd|rd|th)\b/gi, (_, n) => ordinal(+n));
  s = s.replace(/\b\d[\d,]*\b/g, (n) => numWords(Number(n.replace(/,/g, ''))));
  s = s.replace(/(\w)-(?=\w)/g, '$1 '); // eight-pack → eight pack, 25-year-old → 25 year old
  return s.replace(/\s+/g, ' ').trim();
}

function ordinal(n) {
  const special = { one: 'first', two: 'second', three: 'third', five: 'fifth', eight: 'eighth', nine: 'ninth', twelve: 'twelfth' };
  const w = numWords(n).split(' ');
  const last = w.pop();
  return [...w, special[last] || (last.endsWith('y') ? last.slice(0, -1) + 'ieth' : last + 'th')].join(' ');
}

const ALIAS = { mrs: 'missus', mr: 'mister', dr: 'doctor', ok: 'okay', ms: 'miz', vs: 'versus' };
/** Script or transcript text → comparable word list. */
export function canon(s) {
  return spokenForm(s).toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter(Boolean)
    .map(w => (/^\d+$/.test(w) ? numWords(+w) : ALIAS[w] || w)).join(' ').split(' ').filter(Boolean);
}

const STOP = new Set('a an the and or but of to in on at for with is was are be been it its im i you your he she his her we our they them me my mine yours that this so do does did not no just than then as by from up out if oh uh um well yeah'.split(' '));

function lev(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}
// long words may differ by one letter in Whisper's spelling ("visceral"/"visseral") without being misspoken
const same = (a, b) => a === b || (a.length >= 7 && b.length >= 7 && lev(a, b) <= 1) || a + 's' === b || b + 's' === a;

/**
 * Word-by-word check of one line. `heard` is the list of Whisper words around where the line was found.
 * Returns the content words that were not said as written: [{ expected, heard }].
 */
export function checkWords(line, heard) {
  let T = canon(line);
  let H = canon(heard.map(w => w.word).join(' '));
  // compounds written one way and heard the other ("over inflated"/"overinflated", "unpumped"/"un pumped")
  const merge = (A, B) => { const set = new Set(B); const out = []; for (let i = 0; i < A.length; i++) { if (i + 1 < A.length && set.has(A[i] + A[i + 1]) && !set.has(A[i])) { out.push(A[i] + A[i + 1]); i++; } else out.push(A[i]); } return out; };
  T = merge(T, H); H = merge(H, T);
  // LCS alignment
  const L = Array.from({ length: T.length + 1 }, () => Array(H.length + 1).fill(0));
  for (let i = T.length - 1; i >= 0; i--) for (let j = H.length - 1; j >= 0; j--) L[i][j] = same(T[i], H[j]) ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const pairs = []; let i = 0, j = 0;
  while (i < T.length && j < H.length) { if (same(T[i], H[j])) { pairs.push([i, j]); i++; j++; } else if (L[i + 1][j] >= L[i][j + 1]) i++; else j++; }
  const out = [];
  let pi = -1, pj = -1;
  const firstJ = pairs.length ? pairs[0][1] : H.length;
  for (const [ti, hj] of [...pairs, [T.length, H.length]]) {
    const gapT = T.slice(pi + 1, ti);
    let gapH = H.slice(pj + 1, hj);
    if (pi === -1) gapH = gapH.slice(Math.max(0, gapH.length - gapT.length - 1)); // leading gap: only the words right before
    if (ti === T.length) gapH = gapH.slice(0, gapT.length + 1); // trailing gap: only the words right after
    if (gapT.some(w => !STOP.has(w))) out.push({ expected: gapT.join(' '), heard: gapH.join(' ') || '(not said)' });
    pi = ti; pj = hj;
  }
  void firstJ;
  return out;
}

// ---------------------------------------------------------------- lexicon of words the voices got wrong
const LEX = path.join(process.cwd(), 'data', 'pronunciation.json');
export function loadLexicon() { try { return JSON.parse(fs.readFileSync(LEX, 'utf8')); } catch { return []; } }
export function noteMispronounced(items, where) {
  const lex = loadLexicon();
  for (const it of items) {
    if (it.heard === '(not said)' || /^(i|a|the|one|zero|and)$/.test(it.heard)) continue; // dropped words, not mispronunciations
    const row = lex.find(r => r.expected === it.expected);
    if (row) { row.count++; row.heard = it.heard; row.last = where; } else lex.push({ expected: it.expected, heard: it.heard, count: 1, last: where, t: Date.now() });
  }
  fs.writeFileSync(LEX, JSON.stringify(lex, null, 1));
}
export function lexiconBlock() {
  const lex = loadLexicon();
  if (!lex.length) return '';
  return `\nWords Seedance voices have mispronounced before; when one appears, write it in "spoken" as a lowercase hyphenated respelling with only the stressed syllable in capitals (cabana → kuh-BAH-nuh): ${lex.slice(-40).map(r => `"${r.expected}" (came out as "${r.heard}")`).join(', ')}.`;
}
