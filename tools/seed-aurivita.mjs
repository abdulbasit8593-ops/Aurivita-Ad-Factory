// Seeds an empty Aurivita Ad Factory with everything the Tavio Ad Factory already learned:
//  - the product sheet (the product photo + frames from the brand's product videos, and the written look)
//  - the memory (Tavio's 20 learned rules + the team rule, the Night Wing run-2 lessons, the review lessons, brand rules)
//  - the style library (Tavio's distilled house style + the 4 Aurivita reference ads)
// Run once:  node tools/seed-aurivita.mjs   (safe to re-run: it rewrites these files, never touches projects)
import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import ffmpegPath from 'ffmpeg-static';
import { fileURLToPath } from 'url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = path.join(ROOT, 'data');
const SRC = process.env.AURIVITA_SRC || path.join(ROOT, 'brand-assets');
// a packed copy of the app is already seeded; without the source folder a seed would empty the product sheet
if (!fs.existsSync(SRC)) { console.log(`Source folder not found (${SRC}): nothing seeded. The packed data/ is already seeded; set AURIVITA_SRC to the brand's folder to seed again.`); process.exit(1); }
const mk =(d) => fs.mkdirSync(d, { recursive: true });
const id8 = () => Math.random().toString(36).slice(2, 10);
const write = (f, o) => { mk(path.dirname(f)); fs.writeFileSync(f, JSON.stringify(o, null, 1)); };
const frame = (video, t, out) => execFileSync(ffmpegPath, ['-y', '-hide_banner', '-loglevel', 'error', '-ss', String(t), '-i', video, '-frames:v', '1', '-q:v', '2', out]);

// ------------------------------------------------------------------ settings (no keys: added in the app)
const sf = path.join(DATA, 'settings.json');
if (!fs.existsSync(sf)) write(sf, { videoProvider: 'revana', videoModel: 'happywan', videoResolution: '720p', factoryResolution: '720p', workflow: 'factory', claudeModel: 'claude-opus-5-5', effort: 'medium', burnCaptions: true, autoReview: true });

// ------------------------------------------------------------------ product sheet
const PD = path.join(DATA, 'product'); const STD = path.join(PD, 'standard'); mk(STD);
const shots = [];
const add = (file, kind, label, source) => shots.push({ file: `standard/${file}`, kind, label, source });
if (fs.existsSync(path.join(SRC, 'Product image.png'))) { fs.copyFileSync(path.join(SRC, 'Product image.png'), path.join(STD, '01-pouch-front.png')); add('01-pouch-front.png', 'pouch_front', 'the Aurivita Cayenne Pepper pouch, front, label sharp: white Aurivita wordmark and heart-leaf logo, big mustard-yellow "Cayenne Pepper", crimson foil with a chili line pattern', 'Product image.png'); }
const vids = [
  ['Product (1).mp4', 8.0, '02-pouch-in-hand.jpg', 'pouch_in_hand', 'a hand holding the Aurivita pouch upright toward the camera, front label facing'],
  ['Product (2).mp4', 1.5, '03-pouch-on-table.jpg', 'pouch_on_table', 'the Aurivita pouch lying on a dark stone counter, front label up'],
  ['Product (3).mp4', 6.5, '04-softgels-pinched.jpg', 'softgels_pinched', 'two ruby-red translucent softgels pinched between finger and thumb, sunlit'],
  ['Product (4).mp4', 1.0, '05-softgels-in-palm.jpg', 'softgels_in_palm', 'two ruby-red translucent softgels resting in an open palm'],
  ['Product (3).mp4', 11.0, '06-softgels-in-palm-2.jpg', 'softgels_in_palm', 'ruby-red softgels in an open palm over grass, daylight'],
  ['Product (1).mp4', 10.6, '07-pouch-back.jpg', 'pouch_back', 'the back of the Aurivita pouch: red foil, white supplement-facts panel, barcode'],
];
for (const [v, t, out, kind, label] of vids) {
  const src = path.join(SRC, v); if (!fs.existsSync(src)) continue;
  try { frame(src, t, path.join(STD, out)); add(out, kind, label, `${v} at 0:${String(Math.floor(t)).padStart(2, '0')}`); } catch (e) { console.warn('frame failed', v, e.message); }
}
write(path.join(PD, 'product.json'), {
  name: 'Aurivita Cayenne Pepper', standard: shots, images: [],
  look: {
    pouch: 'A small stand-up zip pouch, about the width of a hand and a little taller (about 15 x 21 cm), deep crimson-red foil with a soft satin sheen and a faint lighter-red line drawing of chili peppers all over. Top left: a small white heart-and-leaf logo with the white wordmark "Aurivita". Across the middle: "Cayenne Pepper" in large, bold, condensed mustard-yellow letters on two lines. Below it a thin darker-red banner with one line of small white text, three short white benefit lines with small round icons, and at the lower right a painted cluster of red chili peppers with cinnamon sticks and ginger. A bottom row of four small white info blocks. Press-seal zip and two small tear notches across the top. The back is red with a white supplement-facts panel and a barcode.',
    softgels: 'Small glossy oval softgels, about the size of a fingertip (about 1.5 cm long), clear jewel-like ruby red and translucent, the red oil visible inside; they catch the light like red glass.',
    in_use: 'The pouch is held upright in one hand, front label facing the camera, fingers at its side; it also stands or lies on a table with the label up. Softgels are tipped from the pouch into an open palm, two or three at a time, or pinched between finger and thumb for a close-up.',
    never: 'Never a bottle or jar, never another colour of pouch, never dark amber, brown or opaque softgels, never tablets, never garbled or invented label text.',
  },
  lookReadAt: Date.now(),
});
try { execFileSync(process.platform === 'win32' ? 'python' : 'python3', [path.join(ROOT, 'server', 'py', 'sheet.py'), path.join(PD, 'product-sheet.jpg'), ...shots.map(s => path.join(PD, s.file))], { stdio: 'ignore' }); } catch { console.warn('product-sheet.jpg not built (Pillow missing): checks use the single shots'); }

// ------------------------------------------------------------------ memory
const now = Date.now();
const L = (text, applyTo, evidence, extra = {}) => ({ id: id8(), text, scope: 'all', applyTo, confidence: 'high', evidence, hits: 0, createdAt: now, enabled: true, origin: 'Tavio Ad Factory, learned on Seedance 2.5 (applies to HappyWan until Aurivita runs show otherwise)', ...extra });
const M = (text, applyTo = 'all', origin = 'Tavio team rule') => ({ id: id8(), text, scope: 'all', applyTo, confidence: 'user', hits: 0, createdAt: now, enabled: true, manual: true, origin });
const learned = [
  L('One main action per clip. Contact beats, strolls, walk-offs, look-backs, shrugs, zips, tosses, knocks, door openings and rack focuses get dropped.', 'planning', 18),
  L('The opening hook gets dropped. Give it its own face-led shot; no silhouettes, profiles, low angles, wides or small distant figures in the first 3s.', 'planning', 9),
  L('Avoid shatters, spills, tilts, drops, pours, rising water, mirror reflections and littered wides. Imply them with cuts or sound.', 'planning', 10),
  L("Lip sync fails with late openings, broken bursts and wrong speakers. Prefer voiceover and write 'mouth closed' for every non-speaker.", 'planning', 17),
  L("Speaking mouths mug (gapes, snarls, puckers, toothy grins, bulging eyes). Write 'lips part slightly, restrained delivery, no wide-open mouth, no bared teeth'.", 'prompt', 12),
  L("Close-ups render as medium or full-body shots. Write 'face fills the frame from chin to forehead' and repeat the shot size at the end.", 'prompt', 12),
  L("Unrequested cuts, runaway push-ins and sliding foreground fences or pillars appear. Write 'single continuous locked-off shot, no cuts, no push-in, foreground fence stays'.", 'prompt', 11),
  L('Hand actions get lost, cropped or turned into orphan fingers. Center the hands large in frame and describe one exaggerated visible motion.', 'prompt', 10),
  L('Extras freeze, clone or get miscast; OTS foreground shoulders reappear as clones. Give each extra a distinct look, a non-skin-toned outfit and one motion; list everyone allowed in the background.', 'prompt', 8),
  L("Characters stare into the lens. Write 'eyes fixed screen-left on X, never looking at camera' for every eyeline or eyes-down shot.", 'prompt', 8),
  L("Stubble, hair color and style drift (a low bun becomes loose, half-up, topknot or locs; gray spreads). Restate 'clean-shaven' and the exact hair at the end.", 'prompt', 16),
  L('Characters age up, heavyset builds slim, swollen hands look normal and bellies read pregnant. Restate age and build at the end; never hinge beats on body swelling.', 'prompt', 10),
  L('Lead faces often resemble famous actors. Give each character two or three distinctive, non-glamorous facial specifics, e.g. a crooked nose, a gap tooth or a scar.', 'prompt', 20),
  L('Wardrobe drifts or bleeds onto neighbors (sundress becomes mini, shirts untuck, apron floral spreads, bucket hat becomes visor). Restate colors, cut, hemline, tuck, footwear and headwear at the end.', 'prompt', 16),
  L("Props and food morph, float, multiply or empty (tongs, plates, cobbler, tubs). Specify count, fill, color, size, holding hand and concrete food texture, e.g. 'golden lattice crust'.", 'prompt', 13),
  L("Expressions drift toward smiles and tears spill over. Restate the target expression plus 'no smiling' or 'no tears on cheeks' at the end.", 'prompt', 7),
  L("Name patches, badges, truck sides, car emblems and bottle labels render as garbled text. Write 'plain unlettered fabric and surfaces, no text, no logos'.", 'prompt', 7),
  L("Copy identical location, lighting, color grade, backdrop and key-prop sentences into every shot, wides included. For low points write 'cool blue shade, no warm amber light'.", 'prompt', 11),
  L('Speech truncates final words and garbles numbers, brand names and technical terms. Use plain words, start lines at least 1s apart, and leave about 2s of silence at the end.', 'planning', 20),
  L('QA for orphan hands or legs, extra arms, limbs through fences, stacked awnings, walking on water, swelling bodies, staging jumps, blank white eyes, hair clumps and garbled labels.', 'qa', 18),
];
const manual = [
  M('No background music in any ad: no score, soundtrack, stings, chimes or swells, even when the script asks for it. No added sound effects either: no bubbling, gurgling, fizzing or liquid sounds, no whooshes, hums or drones. Only the spoken lines and quiet natural room tone.', 'all', 'Tavio team rule (written on the Memory page)'),
  M('Framing: chest-up for every talking shot and every wardrobe or look still. No wide seated shots under a line; state what is worn from neck to waist.', 'all', 'Tavio, Night Wing run-2 lesson (2026-12-01)'),
  M('No paper in frame unless the story needs it, and then it never shows readable words: files, letters, notes, charts, cards and labels turn into garbled text. Phones, screens and monitors are never readable.', 'all', 'Tavio, Night Wing run-2 lesson'),
  M('No mirror shots or reflections: film the person facing the camera instead.', 'all', 'Tavio, Night Wing run-2 lesson'),
  M('One warm look across the ad: warm amber light with soft teal shadows; never a cool grey or fluorescent blue grade (except one deliberately cool low point).', 'prompt', 'Tavio, Night Wing run-2 lesson'),
  M('Product in hand: name which hand holds the pouch, and describe the pouch at its real size (about the size of a hand).', 'prompt', 'Tavio, Night Wing run-2 lesson'),
  M('End card only from the real product photo: the real pouch and softgels, no seal, badge, invented text or extra plants; the only text is the offer line, added in the edit.', 'all', 'Tavio, Night Wing run-2 lesson'),
  M('Every look still states the face: eyes open, one specific expression, real skin texture. Jewellery is large enough to read or left off.', 'prompt', 'Tavio, Night Wing run-2 lesson'),
  M('Names and the brand are said slowly and clearly, the same way every time (Tavio reviewers flagged "Tavi", "Marith", "Vita", "Egypt wedge"). Check every name in the transcript after each clip.', 'qa', 'Tavio review notes'),
  M('Dead air: no gap between lines over 0.5 s in the edit and no silent shot over 2 s, except a planned wound beat.', 'qa', 'Tavio review notes'),
  M('The offer line and the guarantee must stay in every ad: check the last clip says them in full.', 'qa', 'Tavio review notes (Night Wing run 2 lost the offer)'),
  M('Every face is an original fictional person: never copy a face from a reference video or brief picture (the video model refuses clips that look like a real person).', 'all', 'Tavio planning rule (2026-12-07: three ads lost every clip)'),
  M('The Aurivita softgels are translucent ruby red, never dark amber or brown, whatever the script says.', 'all', 'Aurivita brand rule'),
  M("Each age of a character is its own reference still and keeps the same continuity marker (Marcus: a small mole under his left eye; Harold: a thin scar through his left eyebrow).", 'planning', 'Aurivita brand rule'),
];
// The rules grow after the seed (lessons the user gave, 2026-12-11: rules 35-43). Never overwrite them: when a
// memory.json exists, keep every rule in it and only add the seed's rules it does not have yet.
const memFile = path.join(DATA, 'memory.json');
const oldMem = fs.existsSync(memFile) ? JSON.parse(fs.readFileSync(memFile, 'utf8')) : null;
if (oldMem?.rules?.length) {
  const have = new Set(oldMem.rules.map(r => r.text));
  const add = [...manual, ...learned].filter(r => !have.has(r.text));
  write(memFile, { ...oldMem, rules: [...oldMem.rules, ...add] });
  console.log(`memory.json kept (${oldMem.rules.length} rules), ${add.length} seed rule(s) added`);
} else write(memFile, {
  rules: [...manual, ...learned], observations: [], consolidatedAt: now, lastError: null,
  summary: 'Started from the Tavio Ad Factory (2026-12-10): Seedance 2.5 dropped secondary actions, opening hooks and physical payoffs, rendered close-ups as wides, mugged or mistimed lip sync, drifted hair, build, wardrobe, props and grade, made celebrity-like faces, garbled text and orphan limbs, and cut off final words. These rules stay on for HappyWan until Aurivita runs show otherwise; new observations from Aurivita clips are added below.',
});

// ------------------------------------------------------------------ style library
const LIB = path.join(DATA, 'library'); mk(LIB);
const refMeta = [
  { n: 1, dur: 600, q: 8, format: 'Long-form (~10 min) cinematic family drama in vertical 9:16: a police-officer father, a cruel stepmother who lets his little daughter eat from the trash, a confrontation at dinner, the father\'s collapse and a doctor\'s bad news, a box of cards from the girl\'s grandmother, a flight to Nigeria, a clay-pot cellar where the grandmother shows aged garlic in oil, back home, softgels in a palm, a nurse taking his blood pressure, the family at dinner, the pouch on the table.', hook: 'Opens mid-scene in a warm kitchen: a small girl at the trash can eating scraps while her father stands over her in uniform; the shock of a hungry child lands before any line.', struct: [['Cold open: the child at the trash', '0:00-0:20', 'Wound'], ['Dinner confrontation', '0:20-1:10', 'Conflict'], ['Collapse + doctor', '1:40-2:30', 'Stakes'], ['Letters / cards', '2:30-3:10', 'Turn'], ['Nigeria + cellar', '3:10-6:30', 'Mechanism through an elder'], ['Back home: softgels, nurse', '6:30-8:30', 'Proof'], ['Pouch on the table + offer', '8:30-10:00', 'CTA']] },
  { n: 2, dur: 766, q: 8, format: 'Long-form (~12.8 min) drama: a Nigerian-born adopted son left out of the family trip, a lonely adoptive mother, a doctor visit, a photo album and letters, the son\'s trip to his Nigerian birth mother, a lantern-lit cellar with clay pots of aged garlic, a 3D tunnel of a red artery, the mother at home taking softgels, a walk outdoors, the families together, the pouch hero shot.', hook: 'Opens on the family packed for a trip while the dark-skinned son stands apart with a suitcase: "This trip is for my children" - exclusion in one line.', struct: [['Excluded from the trip', '0:00-0:40', 'Wound'], ['Years later: phone calls, the mother alone', '0:40-3:00', 'Low point'], ['Doctor + letters', '3:00-4:30', 'Stakes + turn'], ['Nigeria reunion + cellar', '4:30-9:00', 'Mechanism'], ['Home: two every morning, the walk', '9:00-11:30', 'Proof'], ['Families together + pouch', '11:30-12:46', 'CTA']] },
  { n: 3, dur: 438, q: 9, format: 'Long-form (~7.3 min) drama, the template of AV WK 49_50: a white father tells his adopted Black son to step out of the birthday photo, years later collapses at dinner, the son (an artist) gets the call, the mother shows him the letters, he visits his Nigerian parents, the father shows him aged black garlic in clay pots and writes the brand on a slip of paper, the gift at the kitchen table, day 14 / 30 / 60, the apology at the next birthday, the framed portrait, the son holding the pouch for the offer.', hook: 'Opens on the father at the birthday party saying the boy is not "real family"; the boy\'s face takes it in silence.', struct: [['Hook: out of the photo', '0:00-0:20', 'Wound'], ['Bread at dinner (years later)', '0:20-0:40', 'Exclusion'], ['Collapse', '0:40-1:00', 'Stakes'], ['The call, the doctor, the letters', '1:00-2:30', 'Turn'], ['Nigeria + cellar', '2:30-4:40', 'Mechanism'], ['The gift, day 14/30/60', '4:40-6:00', 'Proof'], ['Apology, portrait, offer', '6:00-7:18', 'Payoff + CTA']] },
  { n: 4, dur: 346, q: 8, format: 'Long-form (~5.8 min) drama: a heavy father cooking for his son while the boy\'s mother wastes the child support, a lawyer in a skyline office who explains stiff arteries and aged garlic, the box arriving, DAY 14, a walk in the park, a doctor\'s visit, a courtroom where the support is ended, father and son walking to school, the father in his car holding the pouch for the offer.', hook: 'Opens in a kitchen: the father at the stove and a line about the son\'s car breaking down; the money conflict is clear in seconds.', struct: [['The father and the son\'s mother', '0:00-1:00', 'Wound'], ['Lawyer explains arteries', '1:00-2:30', 'Mechanism through an authority'], ['Box, DAY 14, park, doctor', '2:30-4:00', 'Proof'], ['Court + school walk', '4:00-5:00', 'Payoff'], ['Car offer', '5:00-5:46', 'CTA']] },
];
const items = [];
for (const r of refMeta) {
  const src = path.join(SRC, `Reference vidoes (${r.n}).mp4`); const dest = path.join(LIB, `aurivita-reference-${r.n}.mp4`);
  if (fs.existsSync(src) && !fs.existsSync(dest)) fs.copyFileSync(src, dest);
  items.push({ id: `ref${r.n}aurivita`, filename: `Reference vidoes (${r.n}).mp4`, path: dest, brand: 'Aurivita reference (aged-garlic competitor)', note: r.n === 3 ? 'The ad AV WK 49_50 is rewritten from.' : '', addedAt: now, status: 'done', duration: r.dur,
    analysis: {
      format: r.format, hook_pattern: r.hook,
      structure: r.struct.map(([beat, approx_seconds, purpose]) => ({ beat, approx_seconds, purpose })),
      performance_style: 'Grounded TV-drama naturalism: restrained faces, welling eyes, quiet cruelty from the father, tearful but contained reunions; elders calm and certain.',
      dialogue_style: 'Short, plain lines spoken on camera; the mechanism comes from a trusted elder (father, grandmother, lawyer) in simple images (pipes, walls, the number), never from a narrator; a first-person voice-over only in the closing proof and offer.',
      casting: 'Ordinary, unglamorous adults and children: an American family (often a heavy, older father), a Nigerian-born child shown at several ages, Nigerian elders in ankara and kufi, a doctor, a nurse.',
      look: 'Warm natural grade: soft window light by day, tungsten practicals at night, a lantern-lit cellar with clay pots, bright Nigerian daylight with bougainvillea; shallow depth of field, creamy skin tones, light grain.',
      camera: 'Steady handheld and locked-off coverage, over-the-shoulder dialogue, slow push-ins on emotional lines, close inserts of hands (softgels in a palm, the letters, the note), wide establishing shots for new places.',
      pacing: 'New shot every 2-4 s in dialogue; silent holds of 2-3 s on wounds and reunions; chapter cards ("BACK HOME", "DAY 14") of about 2 s; product inserts about 1.5 s.',
      captions_and_sound: r.n === 4 ? 'Small lowercase white captions low in frame; dialogue over room tone, a soft score.' : r.n === 2 ? 'White sentence-case captions in the lower middle; dialogue over room tone, a soft score.' : 'Bold white uppercase captions, 2-3 words, one keyword in yellow, lower middle; dialogue over room tone, a soft score.',
      archetypes: [{ name: 'Left out of the family photo', description: 'A parent excludes the adopted child from a family moment in front of everyone.' }, { name: 'Clay-pot cellar', description: 'An elder opens a pot of the slow-made ingredient by lantern light and explains why the store version fails.' }, { name: 'Nurse reading', description: 'A nurse checks blood pressure and says "Whatever you\'ve been doing, keep doing it."' }],
      techniques: ['Open on the cruelty, the victim\'s silent face second.', 'Make the mechanism an elder\'s folk explanation in a cellar of clay pots.', 'A handwritten slip with the brand name passes from the elder to the hero.', 'Chapter cards (BACK HOME, DAY 14 / 30 / 60) compress the proof.', 'Close the loop at the same family ritual (the photo) with the apology.', 'End on the hero holding the pouch to camera with the offer.'],
      quality_score: r.q,
    } });
}
write(path.join(DATA, 'library.json'), {
  applyToAll: true, distilledAt: now, items,
  profile: {
    name: 'Prestige Americana Micro-Drama', from: 15, distilledAt: now, origin: 'Distilled in the Tavio Ad Factory from 15 swipe ads (other brands). The 4 Aurivita reference ads are in this library; press Distil to fold them in once the Claude key is set.',
    summary: 'Long-form vertical 9:16 scripted micro-dramas shot like a prestige cable episode, set inside a hyper-specific working-class or regional subculture. Arc: public humiliation or juicy gossip hook → private low point → trusted mentor or loved one reframes the problem → ritual adoption → time-stamped transformation → public payoff in front of the same people who doubted → quiet object coda. The product lives inside the story as a prop, a habit or a handoff. It is never pitched in-scene. Entertainment first, ad second.',
    look: 'Filmic, shallow-focus cinema look with lifted blacks and soft halation. Day and dawn scenes are warm golden-hour backlit with haze, dust or grill smoke. Night interiors are low-key amber tungsten from motivated practicals: lamps, pendants, string lights, under-cabinet light. Night exteriors are cool teal or sodium against warm interiors. Grade carries emotion: murky desaturated or harsh fluorescent for shame, golden warmth for hope, one near-monochrome shot for the before-state. Skin shows sweat, flush, pores and sunburn. Locations are lived-in and specific, with dressed props that tell the story without words: worn recliner, pickups, barns, diners, garages, motels, cookouts.',
    performance_and_dialogue: 'Grounded prestige-TV naturalism. Comedy beats may be heightened, but there is never mugging. Shame plays through stillness: slumped posture, averted eyes, clenched jaw, welling eyes that rarely spill. Hold silent reactions after cutting lines. Mockers are smirking and offhand, cruel-casual, never villain monologues. Mentors are calm, dry, low-voiced and still. Payoff reactions are open-mouthed gasps, double-takes and easy laughter. Blocking is close and tactile: hand on chest, foreheads together, knee-to-knee. Dialogue is on-camera sync between characters in short punchy lines of 2-8 words. Use regional or subculture vernacular, nicknames and repeated first names. Mild profanity is allowed for authenticity. Explanations come as folk metaphors from the trade or culture (engine, drain, fluid), never as narrator claims. Voiceover is reserved for montage bridges and reflective closes. Direct-to-lens address only as a deliberate late beat.',
    casting: 'Real, unglamorous adult bodies aged 35-70, matched to one coherent regional subculture: ranch, oilfield, biker, lowrider, Southern family, small-town Texas. The hero\'s flaw is visible in the body: heavyset, flushed, sweaty. The mentor is older yet visibly fitter, serving as living proof. Add a chorus of peers or relatives, a spouse or partner, and an optional charming rival. Wardrobe is hyper-specific and consistent per character, using signature items (vest, hat, pearl-snap, scrubs, uniform) for continuity. Color-code the arc: drab tones at the low point, saturated red or jewel tones at the payoff. A shared uniform makes change legible.',
    structure_and_pacing: 'Escalate stakes or change location every 30-45s. Shots run 2-4s in dialogue as shot/reverse-shot, cutting on line ends and punchline words. Hold 5-10s on shame, confession and mentor close-ups. Montages speed up with WEEK or weekday chapter cards. The payoff stretches on lingering reaction shots. Introduce the product as a handoff or ritual around the 40-60% mark. Bookend the ending at the opening location and crowd. Let one silent wide low point reset attention mid-film.',
    hooks: 'Open mid-scene with no setup on a charged human moment, not a problem statement. Strong options: a peer crowd mocking or daring someone, a cruel verdict about an unseen hero, a scandalized reaction face mid-gossip, a blurted expletive in a tight unflattering close-up, a walk into judgment from behind, or an authority brushing the hero off. Show the judges\' faces first and the victim second. Plant a nickname or name in the first line. The hook must read with the sound off within 3 seconds.',
    captions_and_sound: 'Burned-in word-by-word karaoke captions: bold white all-caps sans with black outline or shadow, 2-4 words per chunk, center to lower-middle and clear of faces. One stressed keyword per chunk is highlighted in yellow: a name, number, emotional noun or swear word. Captions drop out during silent beats. Chapter supers (\'WEEK 3\', \'TUESDAY\') are plain and clean. Sync dialogue dominates over natural ambience. Use a sparse genre-native score that goes silent under shame and swells at the reveal. (In this factory the clips are generated with NO music by team rule; music, if any, is added in the edit.)',
    archetypes: [
      { name: 'Crew roast / public dare', when_to_use: 'Cold open to establish tribe, status and the hero\'s wound.', prompt_recipe: 'Medium-wide of weathered [subculture] peers leaning on a [truck/bar/tent], smirking and ribbing an off-frame heavyset man, with his blurred shoulder in the foreground. Golden backlight, long lens, natural sync banter.' },
      { name: 'Gossip table tell-all', when_to_use: 'Comedic or romantic stories where peers deliver social proof.', prompt_recipe: 'Tight close-up of a glamorous [age] woman leaning across a [checkered/brunch] table mid-story, drink blurred in the foreground, friends gasping behind her. Bright daylight, shallow focus, conspiratorial delivery.' },
      { name: 'Private low point', when_to_use: 'After humiliation, to let shame land silently.', prompt_recipe: 'Static wide of the hero alone [slumped in truck / on motel bed / at bathroom sink] under [dim tungsten / cool blue / harsh fluorescent] light. Sweat sheen, head bowed, no dialogue, long hold.' },
      { name: 'Mentor reframe', when_to_use: 'Turning point where a trusted elder or loved one explains the hidden cause and hands over the solution.', prompt_recipe: 'Over-the-shoulder two-shot of a lean, weathered older [mentor] calmly explaining in a [trade] metaphor to a sweaty, skeptical hero in a [garage/barn/parking lot] at [dawn/night]. Long lens, slow push-in, dry deadpan delivery.' },
      { name: 'Ritual insert', when_to_use: 'Show adoption of the habit, ideally twice: mentor\'s demo, then hero alone.', prompt_recipe: 'Macro of a weathered, ring-wearing hand performing the routine with the product in warm window or lamp backlight, the face soft behind it. Rack focus from hands to eyes.' },
      { name: 'Spouse kitchen standoff', when_to_use: 'Dramatize objections and intimacy between partners.', prompt_recipe: 'Lamp-lit night kitchen. Close two-shot of a long-married couple, her hand on his chest, him jaw-set then cracking a reluctant half-smile. Foreground hair blur, quiet room tone.' },
      { name: 'Time-stamped progress', when_to_use: 'Compress transformation without before/after body shots.', prompt_recipe: 'Quick vignettes under a \'WEEK N\' super: belt notch tightening, vest fitting differently, hero working his trade with more ease. Golden morning light, motion-blur transitions.' },
      { name: 'Public redemption', when_to_use: 'Payoff at the mirrored opening location in front of the original doubters.', prompt_recipe: 'Slow tracking shot of the transformed hero entering [cookout/bar/dance] as heads turn, cut to low-angle reaction shots of stunned former mockers and the partner beaming in red. Warm string-light bokeh.' },
      { name: 'Quiet object coda', when_to_use: 'Final shot before the CTA.', prompt_recipe: 'Still life of the product resting in the character\'s world [dashboard/nightstand/workbench] at golden hour or lamplight, a hand entering frame. Long shadow, shallow focus.' },
    ],
    planning_rules: ['Set the whole story inside one specific subculture with its own vernacular, wardrobe and locations.', 'Open mid-scene on peer judgment or a gossip reaction. Never open on the product or a problem statement.', 'Wound the hero publicly first, then show the private low point in silence.', 'Deliver the mechanism through a credible in-world character using a culturally native metaphor.', 'Have the hero voice the \'nothing ever worked\' objection on camera so it can be answered.', 'Introduce the product at 40-60% as a handoff, habit or passive prop. Never pitch it to camera mid-story.', 'Raise stakes beyond appearance: marriage, job, status, family.', 'Use one concrete before/after yardstick, such as a physical test, uniform, belt or vest.', 'Set a ticking clock with a named event and a chapter-carded countdown.', 'Pay off in the same location and in front of the same crowd as the opening, using reaction shots.', 'Change scene or escalate stakes every 30-45s, and include one silent wide reset beat.', 'Keep each character\'s wardrobe and props identical across scenes for continuity.'],
    prompt_rules: ['Specify the lens and framing every time: long lens, shallow depth of field, OTS with a soft foreground shoulder, hair or glass.', 'Name motivated light sources (lamp, pendant, sodium streetlight, low sun backlight) and the emotional grade for that beat.', 'Describe the performance as physical behavior (eyes drop, jaw sets, half-smile), never as abstract emotion words.', 'Write dialogue as short vernacular lines with the speaker, addressee and delivery (dry, whispered, offhand).', 'Keep camera motion restrained: locked off, slow push-in or gentle handheld drift. No chaotic handheld.', 'Request visible sweat, skin flush, pores and real body shapes. Forbid plastic or beauty-filter skin.', 'Frame faces in the center-to-upper third so mid-lower captions stay clear.', 'For reactions, specify the reactors in the foreground or background and their exact response (gasp, side-eye, double-take).', 'For product inserts, put the product sharp in the foreground with a soft face behind, in story-world lighting.', 'Repeat the character\'s age, build, hair and signature wardrobe verbatim in every prompt.'],
    qa_rules: ['Pass only if the clip reads as a cinematic TV-drama frame with shallow focus, motivated light and a filmic grade, not UGC or a stock look.', 'Pass only if faces show realistic skin texture and sweat, with no waxy, morphing or uncanny features.', 'Pass only if lip sync matches the dialogue and the delivery is restrained and naturalistic, with no mugging or exaggerated mouth shapes.', 'Pass only if the character\'s face, build and wardrobe match prior scenes exactly.', 'Pass only if the first 3 seconds show a charged human moment that reads with the sound off.', 'Pass only if the product appears as an in-world prop or ritual, with no in-scene hard sell or direct-to-camera pitch before the close.', 'Pass only if the grade matches the beat\'s emotional register (cool or murky for the low point, golden for hope and payoff) and hands, props and text have no artifacts.'],
    prompt_look_line: 'Prestige cable-drama look, 9:16, long lens, shallow depth of field, soft foreground blur. Motivated warm tungsten or golden-hour backlight with gentle haze, filmic grain and halation, lifted blacks. Real skin texture with sweat sheen. Restrained naturalistic performance, subtle micro-expressions, accurate lip sync.',
  },
});
console.log(`seeded: ${shots.length} product shots, ${manual.length + learned.length} memory rules, ${items.length} library items`);
