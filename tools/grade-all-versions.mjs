// Every take of AV WK 49_50 (v1 + v2: used clips, remakes, tests, replacement shots, the cry clips), WHOLE and uncut,
// colour-graded exactly as the app grades its cut (grade.js: each take measured, matched to its place's reference
// still, then the house grade), into one folder with names that sort in script order. Then a CapCut project lays
// them out scene by scene on one track (build_capcut_all_versions.mjs).
//   node tools/grade-all-versions.mjs [out folder]
import fs from 'fs';
import path from 'path';
import { execFile } from 'child_process';
import { fileURLToPath, pathToFileURL } from 'url';
import ffmpegPath from 'ffmpeg-static';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { measure, correction, gradeFilter } = await import(pathToFileURL(path.join(ROOT, 'server', 'factory', 'grade.js')).href);
const R = path.join(ROOT, 'data', 'renders');
const V1 = path.join(R, 'avwk4950', 'factory'), V2 = path.join(R, 'avwk4950v2', 'factory');
const OUT = process.argv[2] || path.join(ROOT, 'data', 'exports', 'AV WK 49_50 - all versions graded');
fs.mkdirSync(OUT, { recursive: true });
const g1 = JSON.parse(fs.readFileSync(path.join(V1, 'grade', 'grade.json'), 'utf8'));
const g2 = JSON.parse(fs.readFileSync(path.join(V2, 'grade', 'grade.json'), 'utf8'));
// scene groups in script order: [group label, [[file, version label, grade source, clip id for its place]]]
const c1 = (f) => path.join(V1, 'clips', f), c2 = (f) => path.join(V2, 'clips', f);
const GROUPS = [
  ['Hook 1', [[c2('s01.mp4'), 'v2 used', g2, 's01'], [c1('s01.mp4'), 'v1 used', g1, 's01'], [path.join(V1, 'ab', 's01.noref.mp4'), 'v1 test without reference', g1, 's01'], [path.join(V1, 'ab', 's01.ref.mp4'), 'v1 test with wiped reference', g1, 's01']]],
  ['Hook 2', [[c2('s02.mp4'), 'v2 used', g2, 's02'], [c1('s02.mp4'), 'v1 used', g1, 's02']]],
  ['Hook 3', [[c2('s03.mp4'), 'v2 used', g2, 's03'], [c1('s03.mp4'), 'v1 used', g1, 's03']]],
  ['The bread', [[c2('s04.mp4'), 'v2 used', g2, 's04'], [c1('s04.mp4'), 'v1 used', g1, 's04']]],
  ['The collapse', [[c2('s05.mp4'), 'v2 used (take 1)', g2, 's05'], [c2('s05.before-cry.mp4'), 'v2 take 2', g2, 's05'], [c2('s05.take3.mp4'), 'v2 take 3', g2, 's05'], [c2('s05cry.mp4'), 'v2 cry on its own', g2, 's05'], [c1('s05.mp4'), 'v1 used (take 2)', g1, 's05'], [c1('s05.take1.mp4'), 'v1 take 1', g1, 's05']]],
  ['The call', [[c2('s06.mp4'), 'v2 used', g2, 's06'], [c1('s06.mp4'), 'v1 used', g1, 's06']]],
  ['The doctor', [[c2('s07.mp4'), 'v2 used', g2, 's07'], [c1('s07.mp4'), 'v1 used', g1, 's07']]],
  ['The letters', [[c2('s08.mp4'), 'v2 used (kitchen talk)', g2, 's08'], [c2('s09.mp4'), 'v2 used (the letters)', g2, 's09'], [c1('s08.mp4'), 'v1 used (talk and letters)', g1, 's08']]],
  ['Nigeria reunion', [[c2('s10.mp4'), 'v2 used (line laid in)', g2, 's10'], [c2('s10.nocry.mp4'), 'v2 take as made', g2, 's10'], [c2('s10cry.mp4'), 'v2 line on its own (sobbed)', g2, 's10'], [c2('s10cry2.mp4'), 'v2 line on its own (clear)', g2, 's10'], [c1('s09.mp4'), 'v1 used', g1, 's09']]],
  ['Over tea', [[c2('s11.mp4'), 'v2 used', g2, 's11'], [c1('s10.mp4'), 'v1 used', g1, 's10']]],
  ['The cellar', [[c2('s12.mp4'), 'v2 used', g2, 's12'], [path.join(V2, 'qc', 's12-replace1.mp4'), 'v2 replacement shot', g2, 's12'], [c1('s11.mp4'), 'v1 used', g1, 's11']]],
  ['The fire stays alive', [[c2('s13.mp4'), 'v2 used', g2, 's13'], [c1('s12.mp4'), 'v1 used', g1, 's12']]],
  ['The fire is dead', [[c2('s14.mp4'), 'v2 used', g2, 's14'], [c1('s13.mp4'), 'v1 used', g1, 's13']]],
  ['The jar', [[c2('s15.mp4'), 'v2 used', g2, 's15'], [c1('s14.mp4'), 'v1 used', g1, 's14']]],
  ['The gift', [[c2('s16.mp4'), 'v2 used', g2, 's16'], [c1('s15.mp4'), 'v1 used', g1, 's15']]],
  ['Next morning', [[c2('s17.mp4'), 'v2 used', g2, 's17'], [c1('s16.mp4'), 'v1 used', g1, 's16']]],
  ['Day 14', [[c2('s18.mp4'), 'v2 used', g2, 's18'], [path.join(V2, 'qc', 's18-replace1.mp4'), 'v2 replacement shot', g2, 's18'], [c1('s17.mp4'), 'v1 used', g1, 's17']]],
  ['Day 30', [[c2('s19.mp4'), 'v2 used', g2, 's19'], [c1('s18.mp4'), 'v1 used', g1, 's18']]],
  ['Day 60', [[c2('s20.mp4'), 'v2 used', g2, 's20'], [c1('s19.mp4'), 'v1 used', g1, 's19']]],
  ['This is our family', [[c2('s21.mp4'), 'v2 used', g2, 's21'], [path.join(V2, 'qc', 's21-replace1.mp4'), 'v2 replacement shot', g2, 's21'], [c1('s20.mp4'), 'v1 used (take 2)', g1, 's20'], [c1('s20.take1.mp4'), 'v1 take 1', g1, 's20']]],
  ['The portrait', [[c2('s22.mp4'), 'v2 used', g2, 's22'], [c1('s21.mp4'), 'v1 used', g1, 's21']]],
  ['Morning softgels', [[c2('s23.mp4'), 'v2 used (take 2)', g2, 's23'], [c2('s23.take1.mp4'), 'v2 take 1', g2, 's23'], [c1('s22.mp4'), 'v1 used', g1, 's22']]],
  ['The offer', [[c2('s24.mp4'), 'v2 used', g2, 's24'], [c1('s23.mp4'), 'v1 used', g1, 's23']]],
  ['End card', [[c2('s25.mp4'), 'v2 used', g2, 's25'], [c1('s24.mp4'), 'v1 used', g1, 's24']]],
];
const run = (args) => new Promise((res, rej) => execFile(ffmpegPath, args, { maxBuffer: 64 * 1024 * 1024 }, (e, so, se) => (e ? rej(new Error(String(se).slice(-400))) : res())));
const jobs = [];
GROUPS.forEach(([label, takes], gi) => takes.forEach(([file, ver, g, id], ti) => {
  if (!fs.existsSync(file)) { console.log(`MISSING ${file}`); return; }
  const name = `${String(gi + 1).padStart(2, '0')}.${ti + 1} ${label} - ${ver}.mp4`;
  jobs.push({ gi, ti, label, ver, file, g, id, out: path.join(OUT, name) });
}));
const manifest = [];
let next = 0;
const worker = async () => {
  while (next < jobs.length) {
    const j = jobs[next++];
    const set = j.g.clips?.[j.id]?.set; const target = j.g.targets?.[set];
    let vf = '';
    if (!fs.existsSync(j.out)) {
      const stats = await measure(j.file);
      const cor = correction(stats, target);
      vf = gradeFilter(cor);
      await run(['-y', '-hide_banner', '-loglevel', 'error', '-i', j.file, ...(vf ? ['-vf', vf] : []), '-c:v', 'libx264', '-crf', '16', '-preset', 'medium', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', j.out]);
      console.log(`graded ${path.basename(j.out)}  [${vf || 'house grade only'}]`);
    }
    manifest.push({ group: j.gi + 1, label: j.label, take: j.ti + 1, version: j.ver, source: j.file, graded: j.out });
  }
};
await Promise.all([worker(), worker(), worker()]);
manifest.sort((a, b) => a.group - b.group || a.take - b.take);
fs.writeFileSync(path.join(OUT, 'versions.json'), JSON.stringify(manifest, null, 1));
console.log(`done: ${manifest.length} takes graded into ${OUT}`);
