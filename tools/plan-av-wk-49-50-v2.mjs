// AV WK 49_50 v2 "The Family Photo" (2026-12-11 redo after the user's review of v1; v1 stays as tools/plan-av-wk-49-50.mjs): the full plan, written the way the Tavio Ad Factory plans an ad (stages 1-3 and the
// stage-6 shot lists): the script read word for word, the look, every clip with its timed shots, the reference stills,
// the voice sources, the fixed positions per place, the editor's cards, the hooks as separate ads and the price.
// Writes the project into data/ so the app's Storyboard tab shows it. Re-run after editing: node tools/plan-av-wk-49-50.mjs
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import mammoth from 'mammoth';
import { fileURLToPath } from 'url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(ROOT);
const { DATA, DIRS, saveProject, getProject } = await import('../server/lib/store.js');
const { productPhotos, finalizePlan, lineIndex } = await import('../server/factory/planner.js');
const { words } = await import('../server/factory/util.js');
const { MODELS } = await import('../server/brand.js');

const ID = 'avwk4950v2';
const SRC = process.env.AURIVITA_SRC || path.join(ROOT, 'brand-assets');
const FD = path.join(DATA, 'renders', ID, 'factory');
const write = (rel, o) => { const f = path.join(FD, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(o, null, 1)); };

// ================================================================== STAGE 2: THE LOOK (from the 4 reference ads)
const style = {
  genre: 'grounded American family drama with a Nigerian homecoming',
  lighting: 'soft natural window light by day, warm tungsten practicals (pendant lamps, desk lamps, bedside lamps) at night, a single brass hurricane lantern in the cellar with deep warm falloff, bright warm late-morning sun in the Nigerian yard; every face front-lit',
  grade: 'warm natural grade: honey-amber highlights, soft teal-green shadows, creamy true skin tones, gentle contrast, light film grain',
  lens: '35-50mm full-frame look, shallow depth of field and creamy background blur; 85mm-feel close-ups on faces and hands',
  camera: 'steady handheld or locked off; over-the-shoulder dialogue coverage; slow push-ins on emotional lines; close inserts of hands (the camera, the letters, the jar, the softgels); no chaotic movement',
  skin: 'real unretouched skin with pores, flush and fine lines; tears that well; no beauty filter',
  pacing: 'talk-driven: a new shot every 2-4 s in dialogue, silent holds of 2-3 s only on the wound beats, the reunion and the product insert; chapter cards (DAY 14 / 30 / 60) about 2 s; product inserts about 1.5 s',
  hook_construction: 'Each hook opens mid-scene on the cruel line within the first second, the father\'s face first and the boy\'s silent reaction second; the cruelty lands in under 10 s; the hook ends on a silent wound beat (stepping out of the photo, the camera flash, standing alone at the wall of photos). Nothing sensitive is shown: the collapse is a slump out of a chair, the hospital is a calm room.',
  casting: 'ordinary, unglamorous people: an overweight white American father in his 40s and obese in his 70s, a petite kind mother, an adopted Black Nigerian-born boy shown at 10, 16 and 27 (a small mole under his left eye at every age), his Nigerian birth parents in their late 50s and 60, an East Asian doctor, a white nurse',
  style_still: 'Cinematic film still, full-frame cinema camera, 35-50mm lens, shallow depth of field, soft natural window light by day and warm tungsten practical light at night, faces front-lit, warm natural grade with honey-amber highlights, soft teal-green shadows and creamy skin tones, light film grain, natural realistic skin texture with pores, grounded family drama. Vertical 9:16. Every sign, label, logo, screen and paper in frame is blank.',
  style_video: 'Grounded cinematic American family drama, vertical 9:16, steady handheld camera, shallow depth of field, realistic skin with pores, warm natural grade with honey-amber highlights and soft teal-green shadows, faces front-lit by window light or warm practical lamps, light film grain.',
  references: ['Reference vidoes (3).mp4: the ad this script rewrites 1:1 (aged black garlic drama, 7:18)', 'Reference vidoes (1), (2), (4): the same competitor\'s other dramas, for the look, the cellar, the nurse beat and the offer'],
};
const STILL = style.style_still;

// ================================================================== STAGE 1: THE SCRIPT, WORD FOR WORD
const L = (id, speaker, text, delivery = '', vo = false) => ({ id, speaker, text, delivery, voiceover: vo });
const cast = [
  { id: 'harold40', name: 'Harold', gender: 'male', age: 46, ethnicity: 'a white American man', role: 'The father in his 40s (the hooks and the bread). Cold to his adopted son.', look: 'White American man, 46, overweight with a big round belly, fair skin with ruddy cheeks, receding dark-blond hair combed back, clean-shaven, a stern square jaw, pale blue eyes, a thin pale scar through his left eyebrow, a slightly crooked nose, a plain gold wedding band', wardrobe: 'a navy sweater vest stretched tight over a white collared shirt, grey slacks', performance: 'Cold and clipped; never raises his voice; the cruelty is flat and offhand, his eyes on the family he loves, not on the boy.', voice: 'firm, cold, clipped baritone, Midwestern American', is_lead: false, looks: [], wardrobes: [] },
  { id: 'harold70', name: 'Harold', gender: 'male', age: 74, ethnicity: 'a white American man', role: 'The father in his 70s: heart trouble, years of blood-pressure pills; the man who changes.', look: 'White American man, 74, obese with a heavy gut and a double chin, stooped shoulders, fair skin with a flushed puffy face, bald on top with a short white fringe, white stubble, the same pale blue eyes, thin pale scar through his left eyebrow and slightly crooked nose, a plain gold wedding band, short of breath', wardrobe: 'a red-and-grey plaid flannel shirt under a brown knit cardigan', performance: 'Proud, tired, breathing hard; cries quietly when Marcus leaves; by Day 60 calmer, upright and lighter.', voice: 'older, gravelly, breathy Midwestern American baritone', is_lead: true,
    looks: [{ id: 'look1', description: 'Start (collapse to the gift): obese, heavy gut over the belt, double chin, flushed puffy face, stooped.' }, { id: 'look2', description: 'Day 14: the same size, but rested: clear eyes, less flushed.' }, { id: 'look3', description: 'Day 30: about 10 lb lighter, face less puffy, straighter.' }, { id: 'look4', description: 'Day 60 on: visibly lighter, belly down, face much less puffy, standing straight, healthy colour.' }],
    wardrobes: [{ id: 'harold_gown', description: 'a pale-blue hospital gown (Scene 5)' }, { id: 'harold_robe', description: 'a dark green terrycloth robe over a white T-shirt (Scenes 6 and 9)' }, { id: 'harold_party', description: 'a light-blue button-down shirt under a navy cardigan (Scene 11)' }] },
  { id: 'mother40', name: 'Mother', gender: 'female', age: 42, ethnicity: 'a white American woman', role: 'Harold\'s wife in her 40s; kind to Marcus.', look: 'White American woman, 42, petite, fair skin with light freckles across her nose, long brown hair in a low ponytail, kind hazel eyes, a thin silver chain necklace', wardrobe: 'a sage-green blouse', performance: 'Gentle and hurt for the boy; pleads softly; raises her voice only on "Harold!".', voice: 'warm, soft mid-range American woman', is_lead: false, looks: [], wardrobes: [] },
  { id: 'mother60', name: 'Mother', gender: 'female', age: 66, ethnicity: 'a white American woman', role: 'Harold\'s wife in her 60s; calls Marcus home and gives him the letters.', look: 'White American woman, 66, petite, fair skin with light freckles across her nose and fine lines around her eyes, a short grey pixie cut, tortoiseshell glasses, the same kind hazel eyes and thin silver chain necklace', wardrobe: 'a soft oatmeal knit cardigan over a cream top', performance: 'Tired, loving, steady; tears well but her voice stays low.', voice: 'warm, slightly worn older American woman', is_lead: false, looks: [], wardrobes: [{ id: 'mother_rain', description: 'a navy rain jacket over the cardigan (hospital waiting room)' }] },
  { id: 'marcus10', name: 'Marcus', gender: 'male', age: 10, ethnicity: 'a Black boy born in Nigeria', role: 'The adopted son at 10 (all three hooks).', look: 'Black boy, 10, born in Nigeria, slim, deep brown skin, a round face, short twists, big dark eyes, a small mole under his left eye', wardrobe: 'a yellow polo shirt and khaki shorts', performance: 'Quiet and hopeful, then holding back tears; never cries out loud.', voice: 'soft young boy, American', is_lead: false, looks: [], wardrobes: [] },
  { id: 'marcus16', name: 'Marcus', gender: 'male', age: 16, ethnicity: 'a Black teenager born in Nigeria', role: 'The adopted son at 16 (the bread).', look: 'Black teenage boy, 16, born in Nigeria, slim and taller, deep brown skin, a high-top fade, the same big dark eyes and small mole under his left eye', wardrobe: 'an oversized plain black T-shirt', performance: 'Withdrawn and polite, eyes down.', voice: 'quiet teenage boy, American', is_lead: false, looks: [], wardrobes: [] },
  { id: 'marcus27', name: 'Marcus', gender: 'male', age: 27, ethnicity: 'a Black man born in Nigeria', role: 'The adopted son at 27, an artist; the hero.', look: 'Black man, 27, born in Nigeria, tall and slim, deep brown skin, a low cut with waves, a short neat boxed beard, round thin wire glasses, the same small mole under his left eye', wardrobe: 'an olive overshirt over a plain white T-shirt', performance: 'Calm and guarded, few words; the hurt shows only in his jaw; warm with both mothers.', voice: 'calm, warm baritone, American', is_lead: false, looks: [], wardrobes: [{ id: 'marcus_linen', description: 'a white linen shirt, sleeves rolled, khaki trousers, a canvas messenger bag (Nigeria)' }] },
  { id: 'kids_child', name: 'Harold\'s children', gender: '', age: '12 and 8', ethnicity: 'white American children', role: 'Harold\'s biological son and daughter (silent)', look: 'a 12-year-old white American boy with red hair and freckles and an 8-year-old white American girl with straight platinum-blonde hair, both dressed a step nicer than Marcus', wardrobe: 'the boy in a light-blue button-down shirt, the girl in a pink party dress', performance: 'Smiling, close to their father.', voice: '', is_lead: false, looks: [], wardrobes: [] },
  { id: 'kids_teen', name: 'Harold\'s teenage children', gender: '', age: '18 and 14', ethnicity: 'white American teenagers', role: 'Harold\'s biological son and daughter as teenagers (silent)', look: 'an 18-year-old white American young man with the same red hair and freckles and a 14-year-old white American girl with the same straight platinum-blonde hair', wardrobe: 'the son in a navy polo shirt, the daughter in a lilac cardigan', performance: 'Laughing with their father.', voice: '', is_lead: false, looks: [], wardrobes: [] },
  { id: 'kids_adult', name: 'Harold\'s grown children', gender: '', age: '30 and 26', ethnicity: 'white American adults', role: 'Harold\'s biological son and daughter as adults (silent)', look: 'a white American man of about 30 with the same red hair and freckles and a short red beard, and a white American woman of about 26 with the same straight platinum-blonde hair', wardrobe: 'the son in a light-grey button-down shirt, the daughter in a soft blue blouse', performance: 'Warm, smiling.', voice: '', is_lead: false, looks: [], wardrobes: [] },
  { id: 'bio_mother', name: 'Nigerian Mother', gender: 'female', age: 58, ethnicity: 'a Black Nigerian woman', role: 'Marcus\'s birth mother in Nigeria.', look: 'Black Nigerian woman, 58, tall, deep brown skin, high cheekbones, a warm wide smile with a small gap between her front teeth, gold drop earrings', wardrobe: 'a purple-and-gold ankara wrap dress with a matching tall gele head-tie', performance: 'Warm and emotional; joy breaks into tears; gentle questions.', voice: 'warm, bright voice, English with a light Nigerian accent', is_lead: false, looks: [], wardrobes: [] },
  { id: 'bio_father', name: 'Nigerian Father', gender: 'male', age: 60, ethnicity: 'a Black Nigerian man', role: 'Marcus\'s birth father, 60, never had a heart problem; the one who knows.', look: 'Black Nigerian man, 60, lean and strong, deep brown skin, a full white beard, deep laugh lines, calm steady eyes', wardrobe: 'an embroidered cream kufi cap and a long earth-brown embroidered tunic over matching trousers', performance: 'Calm, slow and certain, like a teacher; never hurried.', voice: 'calm, deep voice, English with a light Nigerian accent', is_lead: false, looks: [], wardrobes: [] },
  { id: 'doctor', name: 'Doctor', gender: 'male', age: 45, ethnicity: 'an East Asian American man', role: 'The hospital doctor.', look: 'East Asian American man, 45, average build, a narrow face, neat side-parted black hair, a small scar on his chin', wardrobe: 'a white doctor\'s coat over a light-blue shirt and a dark tie, no name badge', performance: 'Flat, professional bedside manner.', voice: 'flat, measured, American', is_lead: false, looks: [], wardrobes: [] },
  { id: 'nurse', name: 'Nurse', gender: 'female', age: 45, ethnicity: 'a white American woman', role: 'The clinic nurse (Day 60).', look: 'White American woman, 45, curly red hair pinned up in a claw clip, freckles, green eyes', wardrobe: 'maroon scrubs, no badge', performance: 'Warm and impressed.', voice: 'warm, friendly American woman', is_lead: false, looks: [], wardrobes: [] },
];
// the prompt reads "Image 1 is Harold, 46, <role>: <look>", so the role is a short phrase; the longer note stays as "about"
const SHORT_ROLE = { harold40: 'the father', harold70: 'the father, years later', mother40: 'Harold\'s wife', mother60: 'Harold\'s wife, years later', marcus10: 'the adopted son', marcus16: 'the adopted son as a teenager', marcus27: 'the adopted son, grown up', kids_child: 'Harold\'s son and daughter', kids_teen: 'Harold\'s son and daughter as teenagers', kids_adult: 'Harold\'s son and daughter, grown up', bio_mother: 'Marcus\'s birth mother', bio_father: 'Marcus\'s birth father', doctor: 'the hospital doctor', nurse: 'the clinic nurse' };
for (const c of cast) { c.about = c.role; c.role = SHORT_ROLE[c.id] || c.role; }
// one place id per scene: the same room in two scenes gets two ids (one set still, two position blocks)
const locations = [
  { id: 'living_room', set: 'set_living_room', description: 'Hook 1: a bright suburban living room decorated for a child\'s birthday (balloons, a photographer\'s camera on a tripod); soft afternoon daylight.' },
  { id: 'living_room_cake', set: 'set_living_room', description: 'Hook 2: the same birthday living room, the family gathered behind the cake on the table.' },
  { id: 'hallway', set: 'set_hallway', description: 'Hook 3: an upstairs hallway lined with framed family photos; warm evening ceiling light, a glowing kitchen doorway at the far end.' },
  { id: 'dining_room', set: 'set_dining_room', description: 'Scene 2: a warm suburban dining room, a long wooden table under a pendant lamp; evening.' },
  { id: 'dining_room_late', set: 'set_dining_room', description: 'Scene 3: the same dining room years later, Harold and his wife alone at the table; night.' },
  { id: 'kitchen', set: 'set_kitchen', description: 'Scene 6: a warm suburban kitchen with a round table and a drawer unit; through a doorway, a recliner with pill bottles; late afternoon.' },
  { id: 'kitchen_gift', set: 'set_kitchen', description: 'Scene 9: the same kitchen, afternoon; Harold at the table in his robe among his pill bottles.' },
  { id: 'kitchen_morning', set: 'set_kitchen', description: 'The same kitchen in the morning: Harold\'s new habit, the pouch on the table (Scene 9 next morning and the Scene 12 voice-over).' },
  { id: 'waiting_room', description: 'A hospital waiting room at night: padded chairs, a rain-streaked window, warm overhead light.' },
  { id: 'apartment', description: 'Marcus\'s modest city apartment at night: a drafting table with sketches, a warm desk lamp.' },
  { id: 'hospital_room', description: 'A hospital room in daytime: a bed, a visitor chair, a monitor turned away, a door.' },
  { id: 'ng_yard', description: 'A rural Nigerian village home: a swept red-dirt yard, an ochre house, bougainvillea, a blue gate; warm late-morning sun.' },
  { id: 'ng_house', description: 'Inside the Nigerian home: a small sitting room with wooden chairs and tea; warm daylight.' },
  { id: 'cellar', description: 'A dark storage room lined with large clay pots; one brass hurricane lantern; night-dark.' },
  { id: 'bedroom', description: 'Harold and his wife\'s bedroom in early morning sun.' },
  { id: 'garden', description: 'The backyard garden at sunrise.' },
  { id: 'clinic', description: 'A small bright exam room with a blood-pressure monitor turned away from the camera.' },
  { id: 'living_room_later', set: 'set_living_room_later', description: 'Scene 11: the same living room years later, decorated for another family birthday; warm afternoon light.' },
  { id: 'dining_room_family', set: 'set_dining_room', description: 'Scene 11: the same dining-room table as the bread scene, now a warm family dinner.' },
  { id: 'portrait_wall', set: 'set_living_room_later', description: 'Scenes 11-12: the living-room wall where the new family portrait hangs.' },
  { id: 'porch', set: 'set_porch', description: 'The front porch of the house in morning sun.' },
  { id: 'end_card', set: 'product_endcard', description: 'The end card: the real pouch and softgels on a plain wooden surface, nothing else in frame.' },
];
for (const l of locations) { l.set = l.set || `set_${l.id}`; }
const setOf = Object.fromEntries(locations.map(l => [l.id, l.set]));
const B = (id, o) => ({ id, act: o.act ?? 1, time: '', kind: o.kind || 'drama', hook_id: o.hook || '', location: o.loc, visual: o.visual, audio_notes: o.audio || 'Dialogue and quiet natural room tone.', lead_look: o.look || '', wardrobe_note: o.wardrobe || '', lines: o.lines || [], guidelines: o.guide || [], product_on_screen: !!o.product });
const beats = [
  B('B01', { act: 0, kind: 'hook', hook: 'H1', loc: 'living_room', visual: 'HOOK 1. Bright living room, birthday party. The family lines up for a photo. Harold leans down to 10-year-old Marcus. Marcus quietly steps out of frame and leans against the wall. The camera flashes.', lines: [L('B01.1', 'harold40', 'Could you step out of the photo for a second? It\'s a family photo.', 'low, polite on the surface, cold underneath'), L('B01.2', 'mother40', 'Harold, he\'s family too.', 'quiet, hurt'), L('B01.3', 'harold40', 'I mean our real family. We only have him because you wanted him. He\'s not one of us.', 'flat and final, without looking at the boy')] }),
  B('B02', { act: 0, kind: 'hook', hook: 'H2', loc: 'living_room_cake', visual: 'HOOK 2. Birthday party. The family gathers around the cake for a photo. Harold holds up the camera, looks around for someone to take it, then pushes it into 10-year-old Marcus\'s hands.', lines: [L('B02.1', 'harold40', 'Here. You take it.', 'brisk'), L('B02.2', 'marcus10', 'But I want to be in it.', 'small, hopeful'), L('B02.3', 'mother40', 'Harold, he should be in the picture.', 'gentle, pleading'), L('B02.4', 'harold40', 'Somebody has to take it. This one\'s for the real family.', 'dismissive, already turning away')] }),
  B('B03', { act: 0, kind: 'hook', hook: 'H2', loc: 'living_room_cake', visual: 'Marcus slowly lifts the camera. Through the viewfinder: Harold with his arms around his biological kids, everyone smiling. Marcus\'s hands shake. FLASH.', audio: 'The camera click. No dialogue.' }),
  B('B04', { act: 0, kind: 'hook', hook: 'H3', loc: 'hallway', visual: 'HOOK 3. Evening. Hallway lined with framed family photos. 10-year-old Marcus stands staring at them, then turns to Harold as he walks past. Harold keeps walking. Marcus stays in the hallway, looking up at the wall of photos he\'s not in.', lines: [L('B04.1', 'marcus10', 'Dad… why am I not in any of the pictures?', 'quiet, confused'), L('B04.2', 'harold40', 'Because they\'re pictures of my family.', 'flat, does not stop walking'), L('B04.3', 'marcus10', 'I live here too.', 'small'), L('B04.4', 'harold40', 'You\'re a guest in this house. Don\'t forget it.', 'cold, over his shoulder'), L('B04.5', 'mother40', 'Harold!', 'from the kitchen doorway, shocked')] }),
  B('B05', { act: 1, loc: 'dining_room', visual: 'SCENE 2, THE BREAD. Years later. Dinner table. Harold laughs with his biological teen kids. Teenage Marcus sits silently. Harold glares, slides the bread basket across without a word, and goes back to laughing with his other kids.', lines: [L('B05.1', 'marcus16', 'Could you pass the bread, please?', 'quiet, polite')] }),
  B('B06', { act: 1, loc: 'dining_room_late', look: 'look1', visual: 'SCENE 3, THE COLLAPSE. Years later. Elderly Harold eats dinner alone with his wife. Drops his wine glass. Collapses to the floor clutching his chest.', audio: 'The glass knocking the table, a chair scraping. No dialogue.' }),
  B('B07', { act: 1, loc: 'dining_room_late', look: 'look1', visual: 'His wife kneels beside him on the floor and calls for an ambulance.', lines: [L('B07.1', 'mother60', 'Harold! Harold!', 'panicked'), L('B07.2', 'mother60', 'I need an ambulance, my husband, hurry!', 'on the phone, shaking')] }),
  B('B08', { act: 1, loc: 'apartment', visual: 'SCENE 4, THE CALL. Adult Marcus sketching in his apartment. Phone rings.', audio: 'The phone vibrating on the table. No dialogue.' }),
  B('B09', { act: 1, loc: 'waiting_room', wardrobe: 'Mother wears her navy rain jacket.', visual: 'Mother in the hospital waiting room, on the phone.', lines: [L('B09.1', 'mother60', 'Your father almost had a heart attack. They\'re putting him on more pills.', 'low, trembling')] }),
  B('B10', { act: 1, loc: 'apartment', visual: 'Marcus on the phone at his drafting table.', lines: [L('B10.1', 'marcus27', 'My father? He never treated me like a son.', 'quiet, bitter')] }),
  B('B11', { act: 1, loc: 'waiting_room', visual: 'Mother on the phone in the waiting room.', lines: [L('B11.1', 'mother60', 'Please, Marcus. Please, just come.', 'pleading, breaking')] }),
  B('B12', { act: 1, loc: 'apartment', visual: 'Marcus on the phone.', lines: [L('B12.1', 'marcus27', 'I\'m coming. For you.', 'quiet, firm')] }),
  B('B13', { act: 1, loc: 'hospital_room', look: 'look1', wardrobe: 'Harold in a hospital gown.', visual: 'SCENE 5, THE DOCTOR. Hospital room. Harold in bed, wife at his side, Marcus standing back by the door. Doctor with a chart. Marcus watches from the doorway. His jaw tightens.', lines: [L('B13.1', 'doctor', 'Harold, your arteries are narrowed, and your blood pressure is high. You\'re already taking blood pressure pills, right?', 'flat, matter-of-fact'), L('B13.2', 'harold70', 'Six years.', 'weary'), L('B13.3', 'doctor', 'Then I\'ll have to raise your dose.', 'flat'), L('B13.4', 'harold70', 'My brother took those same pills. Twelve years. Heart attack at sixty-four.', 'bitter, quiet'), L('B13.5', 'doctor', 'I\'m sorry. That\'s the treatment I can offer you.', 'flat, apologetic')] }),
  B('B14', { act: 2, loc: 'kitchen', look: 'look1', wardrobe: 'Harold in his green robe, asleep in the recliner.', visual: 'SCENE 6, THE LETTERS. Kitchen table. Marcus and his mother. Harold asleep in a recliner in the next room, surrounded by pill bottles.', lines: [L('B14.1', 'marcus27', 'How is he doing?', 'gentle, low'), L('B14.2', 'mother60', 'Better. He\'s home. But the pills, Marcus, they keep raising them. We tried everything—no salt, no butter, walks after dinner. His blood pressure still climbs. His brother did all of that too.', 'tired, steady'), L('B14.3', 'marcus27', 'Mom, did my family ever ask about me?', 'careful, quiet')] }),
  B('B15', { act: 2, loc: 'kitchen', visual: 'She pulls a thick, tied bundle of airmail letters from a kitchen drawer.', lines: [L('B15.1', 'mother60', 'Every year. There are so many letters. Your father never let you see them.', 'quiet, ashamed'), L('B15.2', 'marcus27', 'I\'m gonna visit them.', 'firm'), L('B15.3', 'mother60', 'Now?', 'surprised'), L('B15.4', 'marcus27', 'Yes. I feel like I should.', 'quiet certainty')] }),
  B('B16', { act: 2, loc: 'ng_yard', wardrobe: 'Marcus in his white linen shirt.', visual: 'SCENE 7, NIGERIA REUNION. Marcus arrives at a house in Nigeria holding the letters. An older man and woman pause sweeping the dirt yard.', lines: [L('B16.1', 'marcus27', 'Excuse me. Hello?', 'careful'), L('B16.2', 'bio_mother', 'Yes, can we help you?', 'polite, curious'), L('B16.3', 'marcus27', 'I think you\'ve been trying to send me these.', 'nervous, quiet'), L('B16.4', 'bio_mother', 'Marcus!', 'a gasp, tearful'), L('B16.5', 'bio_father', 'Marcus?', 'stunned, deep'), L('B16.6', 'marcus27', 'I only got them last week. All of them at once.', 'shaky')] }),
  B('B17', { act: 2, loc: 'ng_yard', visual: 'His parents rush to embrace him in tears.', lines: [L('B17.1', 'bio_mother', 'My son! My son! Oh my God!', 'crying with joy')] }),
  B('B18', { act: 2, loc: 'ng_house', visual: 'Inside, over tea.', lines: [L('B18.1', 'bio_father', 'Seventeen years we wrote. We never knew if one reached you.', 'calm, deep, moved'), L('B18.2', 'marcus27', 'They reached me. I\'m here.', 'warm'), L('B18.3', 'bio_mother', 'Have they been treating you well?', 'gentle, worried'), L('B18.4', 'marcus27', 'Kind of.', 'hesitant'), L('B18.5', 'bio_father', 'Is everything okay?', 'concerned')] }),
  B('B19', { act: 2, loc: 'ng_house', visual: 'Over tea, Marcus tells them about the man who raised him.', lines: [L('B19.1', 'marcus27', 'The man who raised me almost had a heart attack last week. He\'s taking blood pressure pills for years. They just gave him more. His brother took the same pills and died.', 'quiet, steady'), L('B19.2', 'bio_father', 'In America, they just treat the number.', 'calm certainty'), L('B19.3', 'marcus27', 'What do you mean?', 'puzzled'), L('B19.4', 'bio_father', 'Come, I will show you.', 'gentle')] }),
  B('B20', { act: 2, loc: 'cellar', visual: 'SCENE 8, THE CELLAR. The father leads him with a lantern into a dark room lined with large clay pots. He opens one: whole cayenne peppers resting in dark red-amber oil.', lines: [L('B20.1', 'marcus27', 'What is this?', 'curious'), L('B20.2', 'bio_father', 'This is pepper. Cayenne.', 'proud, calm'), L('B20.3', 'marcus27', 'Pepper? In oil?', 'surprised')] }),
  B('B21', { act: 2, loc: 'cellar', kind: 'mechanism_problem', visual: 'The father explains why the heart attack comes.', lines: [L('B21.1', 'bio_father', 'Eighteen months resting in oil. We never dry it. As a man gets older, the walls of his arteries stop making the signal that opens them, year after year. The pipes get stiff and narrow. The heart must push harder. That is how the heart attack comes.', 'slow and calm, like a teacher')] }),
  B('B22', { act: 2, loc: 'cellar', kind: 'mechanism_fix', visual: 'The father explains why the pills do not fix it, and why the pepper must rest in oil.', lines: [L('B22.1', 'marcus27', 'And his pills?', 'pressing'), L('B22.2', 'bio_father', 'They push the number down. They do not touch what is inside the walls. That is why the number keeps coming back. Raw pepper is harsh. It burns. Dried into powder, the fire dies. But when it rests eighteen months in oil, the oil keeps the air out, and the fire stays alive. Capsaicin. It goes into the blood. It wakes the walls. The pipes open. The blood moves again.', 'slow, certain, warmer on "the fire stays alive"')] }),
  B('B23', { act: 2, loc: 'cellar', visual: 'Marcus doubts the store pills; the father explains the dry powder.', lines: [L('B23.1', 'marcus27', 'He\'s heard of cayenne pills. He\'ll laugh at me.', 'doubtful'), L('B23.2', 'bio_father', 'The ones in the store are dry powder. They grind the pepper, put the dust in a capsule, and call it cayenne. The fire is dead before it reaches the blood. The real one takes eighteen months and costs money, so most brands skip it.', 'patient, a little scornful of the store pills')] }),
  B('B24', { act: 2, loc: 'cellar', visual: 'He ladles some red oil into a small glass jar, then writes "AURIVITA — Cayenne Pepper, 3 every morning" on a slip of paper and hands it to Marcus.', lines: [L('B24.1', 'marcus27', 'Can I take this to him?', 'hopeful'), L('B24.2', 'bio_father', 'Take a small jar so he can see it. But this one is not done yet.', 'warm, practical'), L('B24.3', 'marcus27', 'Aurivita?', 'puzzled, reading the slip')] }),
  B('B25', { act: 2, loc: 'cellar', visual: 'The father\'s last words in the cellar.', lines: [L('B25.1', 'bio_father', 'It is made the same way. In oil, never dried. Three every morning. And he keeps taking what his doctor gave him. He did not treat you as a son. That is his shame. What you do now is yours.', 'calm and firm, then gentle')] }),
  B('B26', { act: 3, loc: 'kitchen_gift', look: 'look1', wardrobe: 'Harold in his green robe.', visual: 'SCENE 9, THE GIFT. Back in America. Marcus sets the jar and the note in front of Harold at the kitchen table.', lines: [L('B26.1', 'harold70', 'What is this?', 'gruff'), L('B26.2', 'marcus27', 'Cayenne. Eighteen months in oil, never dried. It\'s what my family takes. My father is sixty and he\'s never had a heart problem.', 'calm, plain'), L('B26.3', 'harold70', 'Why would you bring me anything?', 'proud, defensive')] }),
  B('B27', { act: 3, loc: 'kitchen_gift', look: 'look1', visual: 'Marcus answers, then walks out. Harold begins to cry.', lines: [L('B27.1', 'marcus27', 'You don\'t deserve this. But I\'m giving it to you. Because I still saw you as my father, even when you didn\'t see me as your son. Three every morning. Keep taking your pills.', 'steady, quiet, controlled')] }),
  B('B28', { act: 3, kind: 'product', loc: 'kitchen_morning', look: 'look1', product: true, visual: 'Next morning: Harold takes three Aurivita softgels with water. Close-up on the softgel in his palm, matching the cellar oil.', audio: 'A glass set down on wood. No dialogue.' }),
  B('B29', { act: 3, kind: 'montage', loc: 'bedroom', look: 'look2', visual: 'SCENE 10, DAY 14. Harold wakes up refreshed in bed.', lines: [L('B29.1', 'mother60', 'You slept the whole night.', 'softly amazed'), L('B29.2', 'harold70', 'Yes.', 'content')] }),
  B('B30', { act: 3, kind: 'montage', loc: 'garden', look: 'look3', visual: 'DAY 30. Harold walks briskly through his garden at sunrise. He rubs his hands together. Warm.', audio: 'Birds at sunrise. No dialogue.' }),
  B('B31', { act: 3, kind: 'montage', loc: 'clinic', look: 'look4', visual: 'DAY 60. A nurse checks his blood pressure. The monitor reads 126/80.', lines: [L('B31.1', 'nurse', 'Whatever you\'ve been doing, keep doing it.', 'warm, impressed')] }),
  B('B32', { act: 3, loc: 'living_room_later', look: 'look4', wardrobe: 'Harold in his light-blue shirt and navy cardigan.', visual: 'SCENE 11, THE NEW PHOTO. Another family birthday party. Everyone lines up for a photo. Marcus stands off to the side. Harold walks over to him. He pulls Marcus into the center of the group. They take the photo.', lines: [L('B32.1', 'harold70', 'I\'m sorry I was so cruel to you for so long.', 'quiet, ashamed'), L('B32.2', 'marcus27', 'It\'s okay. I understand.', 'gentle'), L('B32.3', 'harold70', 'It\'s not okay. But thank you.', 'firm, grateful'), L('B32.4', 'harold70', 'This is our family.', 'proud, to the whole room, pulling Marcus into the center')] }),
  B('B33', { act: 3, loc: 'dining_room_family', look: 'look4', visual: 'They share a warm dinner.', audio: 'Warm table chatter and laughter. No dialogue.' }),
  B('B34', { act: 3, loc: 'portrait_wall', look: 'look4', visual: 'They hang the framed portrait on the wall.', audio: 'Room tone. No dialogue.' }),
  B('B35', { act: 3, loc: 'portrait_wall', look: 'look4', visual: 'SCENE 12, VO. Harold looks at the framed family portrait.', lines: [L('B35.1', 'harold70', 'I told a ten-year-old boy to step out of my family photo. Seventeen years later, he\'s the one who saved my heart. He treated me better than I ever treated him.', 'voice-over, low, reflective', true)] }),
  B('B36', { act: 3, kind: 'product', loc: 'kitchen_morning', look: 'look4', product: true, visual: 'VO continues over the Aurivita pouch on the kitchen counter.', lines: [L('B36.1', 'harold70', 'Cayenne pepper, slow-extracted and kept in oil, never dried—that\'s what keeps the capsaicin alive.', 'voice-over, plain', true)] }),
  B('B37', { act: 3, kind: 'product', loc: 'kitchen_morning', look: 'look4', product: true, visual: 'VO continues as Harold takes three softgels.', lines: [L('B37.1', 'harold70', 'Dark amber, no burn, third-party tested. Three softgels every morning, alongside my pills.', 'voice-over, plain', true)] }),
  B('B38', { act: 3, kind: 'offer', loc: 'porch', look: 'look4', product: true, visual: 'Marcus steps onto the porch holding an Aurivita Cayenne Pepper pouch. Harold joins him.', lines: [L('B38.1', 'marcus27', 'There\'s a limited sale running right now. Slow extraction can\'t be rushed. If the link still works, there\'s stock, and you get 120 days. If you don\'t feel the difference, send it back. Take care of your heart—not just for you, for the people who would miss you if you weren\'t there.', 'warm, direct, unhurried')] }),
  B('B39', { act: 3, kind: 'offer', loc: 'end_card', product: true, visual: 'END CARD: LIMITED SALE — 120-DAY MONEY-BACK GUARANTEE — ORDER NOW — LINK BELOW (a text card added by the editor over the pouch).', audio: 'Room tone only.' }),
];
const script = {
  title: 'The Family Photo',
  runtime_target_s: 450,
  dialect: 'plain American English for the American family, the doctor and the nurse, and English with a light Nigerian accent for Marcus\'s Nigerian birth parents',
  production_notes: [
    '1:1 rewrite of Reference 3 (the aged-black-garlic family drama): the same story, scenes and order. Only the product changes: the Aurivita Cayenne Pepper pouch and its ruby-red softgels; the cellar holds whole cayenne peppers resting in red oil.',
    'Realistic live-action film, vertical 9:16, warm natural light, every face front-lit.',
    'Cast: a white American family; Marcus is Black and born in Nigeria, with a small mole under his left eye at every age; his Nigerian birth parents; an East Asian doctor; a white nurse. Each character\'s ethnicity is stated in every prompt they appear in.',
    'Three hooks, one body: Ad A = Hook 1 + body, Ad B = Hook 2 + body, Ad C = Hook 3 + body. Never two hooks in one ad.',
    'No readable text in the picture: the letters, the doctor\'s chart, the folded note, phones and the blood-pressure monitor never show readable words or numbers. Text cards (DAY 14, DAY 30, DAY 60, the handwritten note line, the 126/80 reading and the end card) are added by the editor.',
    'The softgels are translucent ruby red (the real product), never dark amber or brown.',
    'Keep the talking going: lines follow each other; silent beats only for the wound moments, the hug and the product insert.',
  ],
  cast, locations, beats,
  hooks: [{ id: 'H1', beats: ['B01'] }, { id: 'H2', beats: ['B02', 'B03'] }, { id: 'H3', beats: ['B04'] }],
  product: { name: 'Aurivita Cayenne Pepper', physical: 'A small crimson-red stand-up zip pouch (about the size of a hand) with the white Aurivita wordmark and heart-leaf logo and big mustard-yellow "Cayenne Pepper" letters; small translucent ruby-red oval softgels.', usage: 'Three softgels every morning with water, alongside the pills the doctor gave.', price_line: 'There\'s a limited sale running right now ... you get 120 days. If you don\'t feel the difference, send it back.' },
  brief_images: [],
};

// ================================================================== STAGE 3: POSITIONS PER PLACE
const staging = { locations: [
  { location: 'living_room', staging: 'The family lines up in front of the fireplace facing the camera on the tripod: Harold center-left with his red-haired son and blonde daughter in front of him, Mother center-right, Marcus at the far left edge of the line', moves: 'Marcus steps out of the line-up and leans on the wall frame-left' },
  { location: 'living_room_cake', staging: 'The family stands behind the birthday cake on the table: Harold center with his red-haired son and blonde daughter at his sides, Mother frame-right; Marcus in front of the table frame-left, facing them, his face turned toward the camera', moves: 'Harold pushes the camera into Marcus\'s hands and steps back behind the cake' },
  { location: 'hallway', staging: 'The wall of framed photos runs along frame-left; Marcus stands frame-right facing it; Harold walks from the background toward camera and passes behind Marcus; the kitchen doorway glows at the far end', moves: 'Harold walks past and out of frame-right; Mother appears in the far doorway' },
  { location: 'dining_room', staging: 'Harold at the head of the table frame-left, his teenage son and daughter along the near side, Marcus alone at the far end frame-right, the bread basket by Harold', moves: 'Harold slides the bread basket down the table to Marcus' },
  { location: 'dining_room_late', staging: 'Harold at the head of the table frame-left, his wife at his right hand frame-right, his wine glass by his right hand', moves: 'Harold slumps out of his chair onto the rug frame-left; his wife kneels beside him' },
  { location: 'kitchen', staging: 'Marcus frame-left and Mother frame-right across the round table, 3 feet apart; the drawer unit behind Mother; through the doorway behind her (frame-right background) Harold asleep in the recliner', moves: 'Mother takes the letters from the open drawer and sits again' },
  { location: 'kitchen_gift', staging: 'Harold seated at the round table frame-right in his green robe among his pill bottles; Marcus standing across the table frame-left', moves: 'Marcus sets the jar down; at the end he walks out frame-left' },
  { location: 'kitchen_morning', staging: 'Harold alone, seated at the round table by the sunny window frame-right; the pouch and a glass of water on the table in front of him', moves: '' },
  { location: 'waiting_room', staging: 'Mother sits alone in a chair by the rain-streaked window, frame-center, phone at her right ear', moves: '' },
  { location: 'apartment', staging: 'Marcus sits at the drafting table frame-left by the window, the desk lamp at his right, the phone on the table beside the sketch', moves: 'He picks up the phone' },
  { location: 'hospital_room', staging: 'Harold propped up in the bed center; Mother seated at his right (frame-right) holding his hand; the doctor standing at the foot of the bed frame-left with the closed chart; Marcus standing back by the door, background frame-left', moves: '' },
  { location: 'ng_yard', staging: 'The house at the back; the Nigerian Mother frame-right and the Nigerian Father center, both with long straw brooms; Marcus enters through the blue gate frame-left, 10 feet away', moves: 'Marcus walks to within 3 feet; then the parents hurry to him and embrace him' },
  { location: 'ng_house', staging: 'Three wooden chairs around the low tea table: the Father frame-left, the Mother frame-right, Marcus in the middle facing the camera', moves: 'At the end the Father stands and takes the lantern from its hook by the curtain doorway' },
  { location: 'cellar', staging: 'The Father stands beside the clay pot frame-left holding the brass lantern; Marcus frame-right, 3 feet away, facing him; pots along the back wall; once opened, the pot stays open', moves: 'The Father lifts the lid off the pot once, when they first arrive; at the end he hands Marcus the small jar and the folded slip' },
  { location: 'bedroom', staging: 'Harold in bed frame-left; Mother seated on the edge of her side frame-right with a mug', moves: '' },
  { location: 'garden', staging: 'Harold walks toward the camera along the stone path', moves: '' },
  { location: 'clinic', staging: 'Harold seated on the exam table frame-left with the cuff on his left arm; the nurse standing frame-right by the monitor, which faces away from the camera', moves: '' },
  { location: 'living_room_later', staging: 'The family lines up in front of the same fireplace: Mother and the grown children center; Marcus off to the side by the window frame-right; Harold starts in the group', moves: 'Harold walks to Marcus and brings him into the center' },
  { location: 'dining_room_family', staging: 'Everyone around the same long table: Harold at the head frame-left, Marcus now at his right hand, Mother and the grown children along the sides', moves: '' },
  { location: 'portrait_wall', staging: 'The framed family portrait hangs on the living-room wall; whoever is in the shot stands in front of it turned three-quarters so the face stays visible: Harold frame-left, Marcus frame-right when he is there', moves: 'In the hanging shot they hang the portrait together and step back' },
  { location: 'porch', staging: 'Marcus at the top of the porch steps facing the camera; the open front door behind him; Harold steps out behind him at his right', moves: 'Harold joins Marcus' },
] };

// ================================================================== STAGE 3: THE REFERENCE STILLS (asset bible)
const S = (id, kind, cast_id, label, prompt, refs = [], check = '') => ({ id, kind, cast_id, label, prompt: /blank\.$/.test(prompt) ? prompt : `${prompt} ${STILL}`, refs, check });
const stills = [
  // ---- cast, one still per character per age (original faces, no reference people)
  S('cast_harold40', 'cast', 'harold40', 'Harold, 46, the father', 'Harold, a 46-year-old white American father, overweight with a big round belly straining his clothes, fair skin with ruddy cheeks, receding dark-blond hair combed back, clean-shaven with a stern square jaw, pale blue eyes, a thin pale scar through his left eyebrow and a slightly crooked nose, a plain gold wedding band, a cold, stern expression, eyes open. He wears a navy sweater vest stretched tight over a white collared shirt and grey slacks, no logos. He stands in a bright suburban living room decorated with birthday balloons, soft afternoon window light. Medium shot from the waist up, hands empty at his sides.', [], 'White man in his mid-40s, clearly overweight with a big belly; receding dark-blond hair; clean-shaven square jaw; scar through the left eyebrow; navy sweater vest over a white shirt; no text; an original face, not a famous actor.'),
  S('cast_mother40', 'cast', 'mother40', 'Mother, 42', 'Mother, a 42-year-old white American woman, petite, fair skin with light freckles across her nose, long brown hair in a low ponytail, kind hazel eyes, a thin silver chain necklace, a gentle, worried expression, eyes open. She wears a sage-green blouse, no logos. She stands in a bright suburban living room decorated with birthday balloons, soft afternoon window light. Medium shot from the waist up, hands empty.', [], 'Petite white woman in her early 40s, long brown low ponytail, freckles, silver chain, sage-green blouse; an original face.'),
  S('cast_marcus10', 'cast', 'marcus10', 'Marcus, 10', 'Marcus, a 10-year-old Black boy born in Nigeria, slim, deep brown skin, a round face, short twists, big dark eyes, a small mole under his left eye, a quiet, hopeful expression, eyes open. He wears a yellow polo shirt and khaki shorts, no logos. He stands in a bright suburban living room decorated with birthday balloons, soft afternoon window light. Medium shot from the waist up, hands empty.', [], 'Black boy about 10, round face, short twists, a mole under his LEFT eye, yellow polo; an original face.'),
  S('cast_kids_child', 'cast', 'kids_child', 'Harold\'s children, 12 and 8', 'Harold\'s two biological children, white American: a 12-year-old boy with red hair and freckles in a light-blue button-down shirt, and an 8-year-old girl with straight platinum-blonde hair in a pink party dress, both smiling, eyes open, standing side by side in a bright suburban living room decorated with birthday balloons, soft afternoon window light. Medium shot from the knees up, clearly two different children, no other people.', [], 'Two white children: a red-haired freckled boy about 12 and a platinum-blonde girl about 8, dressed for a party.'),
  S('cast_marcus16', 'cast', 'marcus16', 'Marcus, 16', 'Image 1 is Marcus at 10. This is the same boy at 16: the same face shape, big dark eyes and the small mole under his left eye; slim and taller, deep brown skin, a high-top fade; a withdrawn, polite expression, eyes open. He wears an oversized plain black T-shirt, no logos. He sits at a warm lamp-lit dinner table in the evening. Medium shot from the waist up.', ['cast_marcus10'], 'The same boy as image 1 at 16: mole under the left eye, high-top fade, black tee.'),
  S('cast_kids_teen', 'cast', 'kids_teen', 'Harold\'s teenage children, 18 and 14', 'Image 1 shows Harold\'s two children. These are the same two as teenagers: the son now 18 with the same red hair and freckles in a navy polo shirt, the daughter now 14 with the same straight platinum-blonde hair in a lilac cardigan, both laughing, eyes open, at a warm lamp-lit dinner table in the evening. Medium shot from the waist up, no other people.', ['cast_kids_child'], 'The same two children as teenagers: red hair and freckles, platinum-blonde hair.'),
  S('cast_harold70', 'cast', 'harold70', 'Harold, 74, the father years later', 'Image 1 is Harold at 46. This is the same man at 74: the same pale blue eyes, thin pale scar through his left eyebrow and slightly crooked nose; obese with a heavy gut and a double chin, stooped shoulders, fair skin with a flushed puffy face, bald on top with a short white fringe, white stubble, a plain gold wedding band; tired and a little short of breath, eyes open. He wears a red-and-grey plaid flannel shirt under a brown knit cardigan, no logos. He stands in a warm lamp-lit suburban dining room at dusk. Medium shot from the waist up, hands empty.', ['cast_harold40'], 'The same man as image 1 aged to his 70s: obese, double chin, bald with a white fringe, white stubble, the scar through the left eyebrow; plaid flannel and brown cardigan; heavy, not pregnant-looking.'),
  S('cast_mother60', 'cast', 'mother60', 'Mother, 66', 'Image 1 is Mother at 42. This is the same woman at 66: the same kind hazel eyes, light freckles across her nose and thin silver chain necklace; petite, a short grey pixie cut, tortoiseshell glasses, fine lines around her eyes; a tired, loving expression, eyes open. She wears a soft oatmeal knit cardigan over a cream top, no logos. She stands in a warm suburban kitchen with a window behind her, late-afternoon light. Medium shot from the waist up, hands empty.', ['cast_mother40'], 'The same woman as image 1 in her 60s: grey pixie cut, tortoiseshell glasses, oatmeal cardigan.'),
  S('cast_marcus27', 'cast', 'marcus27', 'Marcus, 27, the son', 'Image 1 is Marcus at 16. This is the same man at 27: the same eyes and the small mole under his left eye; tall and slim, deep brown skin, a low cut with waves, a short neat boxed beard, round thin wire glasses; a calm, guarded expression, eyes open. He wears an olive overshirt over a plain white T-shirt, no logos. He stands in a modest city apartment beside a drafting table with pencil sketches, warm desk-lamp light and a dusk window. Medium shot from the waist up, hands empty.', ['cast_marcus16'], 'The same person as image 1 at 27: mole under the left eye, waves, boxed beard, round wire glasses, olive overshirt; an original face, not a famous actor.'),
  S('cast_kids_adult', 'cast', 'kids_adult', 'Harold\'s grown children, 30 and 26', 'Image 1 shows Harold\'s two children. These are the same two as adults: a man of about 30 with the same red hair and freckles and a short red beard in a light-grey button-down shirt, and a woman of about 26 with the same straight platinum-blonde hair in a soft blue blouse, smiling, eyes open, standing side by side in a warm suburban living room decorated for a birthday. Medium shot from the waist up, no other people.', ['cast_kids_teen'], 'The same two as adults: red hair, freckles and a beard; platinum-blonde hair.'),
  S('cast_bio_mother', 'cast', 'bio_mother', 'Marcus\'s Nigerian mother, 58', 'Marcus\'s birth mother, a 58-year-old Black Nigerian woman, tall, deep brown skin, high cheekbones, a warm wide smile with a small gap between her front teeth, gold drop earrings, eyes open. She wears a purple-and-gold ankara wrap dress with a matching tall gele head-tie, no logos. She stands in a sunlit red-dirt yard in front of a simple ochre house with magenta bougainvillea, warm late-morning sun. Medium shot from the waist up, hands empty.', [], 'Tall Black Nigerian woman about 58, purple-and-gold ankara and matching gele, gap-tooth smile; an original face.'),
  S('cast_bio_father', 'cast', 'bio_father', 'Marcus\'s Nigerian father, 60', 'Marcus\'s birth father, a 60-year-old Black Nigerian man, lean and strong, deep brown skin, a full white beard, deep laugh lines, calm steady eyes, eyes open. He wears an embroidered cream kufi cap and a long earth-brown embroidered tunic over matching trousers, no logos. He stands in a sunlit red-dirt yard in front of a simple ochre house, warm late-morning sun. Medium shot from the waist up, hands empty.', [], 'Lean strong Black Nigerian man about 60, full white beard, cream kufi, brown embroidered tunic; an original face.'),
  S('cast_doctor', 'cast', 'doctor', 'the doctor', 'The doctor, a 45-year-old East Asian American man, average build, a narrow face, neat side-parted black hair, a small scar on his chin, a flat professional expression, eyes open. He wears a white doctor\'s coat over a light-blue shirt and a dark tie, no name badge and no text anywhere. He stands in a bright hospital room, soft window light. Medium shot from the waist up, holding a closed patient chart against his chest, its cover blank.', [], 'East Asian man about 45, side part, white coat, no badge, closed blank chart.'),
  S('cast_nurse', 'cast', 'nurse', 'the nurse', 'The nurse, a 45-year-old white American woman, curly red hair pinned up in a claw clip, freckles, green eyes, a warm smile, eyes open. She wears maroon scrubs, no badge and no text anywhere. She stands in a small bright clinic exam room, soft window light. Medium shot from the waist up, hands empty.', [], 'White woman about 45, curly red hair in a clip, maroon scrubs, no badge.'),
  // ---- wardrobe locks
  S('wardrobe_mother_rain', 'wardrobe', 'mother60', 'Mother\'s rain jacket at the hospital', 'Image 1 is Mother at 66. The same woman, the same face, glasses and hair. She wears a navy rain jacket over her oatmeal cardigan, a few raindrops on the shoulders, sitting in a hospital waiting-room chair by a rain-streaked window at night, warm overhead light. Chest-up, eyes open, worried.', ['cast_mother60'], 'Same woman, navy rain jacket, waiting room at night.'),
  S('wardrobe_marcus_linen', 'wardrobe', 'marcus27', 'Marcus in Nigeria: white linen shirt', 'Image 1 is Marcus at 27. The same man, the same face, beard, glasses and mole. He wears a white linen button-down shirt with the sleeves rolled to the elbow, light khaki trousers and a canvas messenger bag over one shoulder, standing in a sunlit Nigerian red-dirt yard with magenta bougainvillea. Chest-up, eyes open, nervous and hopeful.', ['cast_marcus27'], 'Same man as image 1 in a white linen shirt with a canvas bag.'),
  // ---- Harold's body over 60 days (chained: each look made from the one before)
  S('look_harold_1', 'look', 'harold70', 'Harold\'s body at the start (Look 1)', 'Image 1 is Harold. He is the exact same man as image 1: same face, white stubble, pale blue eyes and the scar through his left eyebrow. He stands straight in a front view from the hips up, arms relaxed at his sides, in the same red-and-grey plaid flannel shirt tucked into grey trousers with a brown belt, against a plain warm beige kitchen wall, soft late-afternoon light. Look 1: obese, a heavy round gut pushing over the belt, a double chin, a flushed puffy face, stooped shoulders, a little short of breath; his weight spread everywhere like a heavy older man, not a pregnancy: a wide thick waist, a heavy chest and thick arms. Eyes open, tired.', ['cast_harold70'], 'Same face as the cast still; clearly obese, heavy gut over the belt, not pregnant-looking; plaid flannel.'),
  S('look_harold_2', 'look', 'harold70', 'Harold at Day 14 (Look 2)', 'Image 1 is Harold; image 2 is his body two weeks ago. He is the exact same man as image 1: same face, stubble, eyes and scar. Only his colour and posture change. Front view from the hips up, the same plaid flannel shirt and brown belt, the same plain beige kitchen wall and light. Look 2 (Day 14): the same size as image 2 but rested: the face less flushed, the eyes clear and brighter, shoulders slightly straighter. Eyes open, a small calm expression.', ['cast_harold70', 'look_harold_1'], 'Same man and size as look 1, but rested and less flushed.'),
  S('look_harold_3', 'look', 'harold70', 'Harold at Day 30 (Look 3)', 'Image 1 is Harold, a white American man of 74: the exact same face, white stubble, pale blue eyes and the thin scar through his left eyebrow. Front view from the hips up, standing in front of a plain warm beige kitchen wall with cream cabinets, soft late-afternoon light. He wears a red-and-grey plaid flannel shirt tucked into grey trousers with a brown belt. Look 3 (Day 30): a heavy-set older man who has started to lose weight: a big belly that now sits level with the belt, the shirt a little loose at the sides, a full chin but a less puffy face, standing straighter, healthier colour in his cheeks. Eyes open, quietly pleased.', ['face_harold70'], 'Same face as image 1; plaid flannel shirt tucked into grey trousers, brown belt, beige kitchen wall. A heavy-set man whose belly sits level with the belt; straighter; healthier colour. Fail it if he looks obese with a gut hanging over the belt.'),
  S('look_harold_4', 'look', 'harold70', 'Harold at Day 60 (Look 4)', 'Image 1 is Harold, a white American man of 74: the exact same face, white stubble, pale blue eyes and the thin scar through his left eyebrow. A medium shot from mid-thigh up, front view, with clear space on both sides of him, in a small kitchen with plain warm beige walls, beige upper cabinets and a counter with canisters on the left, a wooden floor, soft late-afternoon light. He wears a red-and-grey plaid flannel shirt tucked into grey trousers with a brown belt. Look 4 (Day 60): a solid older man who is visibly lighter: a modest belly, a waist clearly narrower than his shoulders, the shirt falling straight from his chest to the belt and loose with soft folds at the waist, a slimmer face with a firm jaw under the stubble, standing tall with healthy colour. Eyes open, a warm, steady expression.', ['face_harold70'], 'Same face as image 1; plaid flannel shirt tucked into grey trousers, brown belt, beige kitchen. Medium shot with space on both sides. A solid older man with a modest belly and a waist narrower than his shoulders; the shirt falls straight to the belt; a firm jaw; upright; healthy colour. Fail it if his belly hangs over the belt or he fills the frame edge to edge.'),
  S('wardrobe_harold_gown', 'wardrobe', 'harold70', 'Harold in his hospital gown', 'Image 1 is Harold at 74; image 2 is his body. The same man, the same face, stubble and body. He lies propped up in a hospital bed in a pale-blue hospital gown with a small print, a thin white blanket over his legs, a small white bandage on the back of his left hand, tired, eyes open. Bright soft window light in a hospital room. Chest-up.', ['cast_harold70', 'look_harold_1'], 'Same man in a pale-blue hospital gown in bed; no text.'),
  S('wardrobe_harold_robe', 'wardrobe', 'harold70', 'Harold in his green robe', 'Image 1 is Harold at 74; image 2 is his body. The same man, the same face, stubble and body. He wears a dark green terrycloth bathrobe over a white T-shirt and grey pajama trousers, sitting at a round wooden kitchen table in warm morning light, eyes open, gruff. Chest-up.', ['cast_harold70', 'look_harold_1'], 'Same man in a dark green robe at the kitchen table.'),
  S('hero_harold_party', 'final_hero', 'harold70', 'Harold at Day 60 at the second birthday party', 'Image 1 is Harold; image 2 is his body now. The same man with exactly the body of image 2. He wears a light-blue button-down shirt under a navy cardigan, standing in a warm living room decorated for a family birthday, gentle smile, eyes wet and open. Medium shot from the waist up.', ['face_harold70', 'look_harold_4'], 'Same man at look 4 in a light-blue shirt and navy cardigan.'),
  // ---- sets, empty of people
  S('set_living_room', 'set', '', 'the birthday living room', 'A bright suburban American living room decorated for a child\'s 10th birthday party, empty of people: clusters of blue, yellow and white balloons, a cream sofa, a fireplace with a wooden mantel, framed family photos on the walls, a photographer\'s camera on a tripod near the window, a small table with wrapped presents. Light: soft afternoon daylight from tall windows. Empty of people. No banners or lettering anywhere.', [], 'Empty birthday living room, balloons, fireplace, tripod; no people, no lettering.'),
  S('set_hallway', 'set', '', 'the hallway of family photos', 'An upstairs suburban hallway in the evening, empty of people: cream walls lined with framed family photos of a white father, mother, red-haired son and blonde daughter at different ages, a wooden floor runner, a warm ceiling light, and a kitchen doorway glowing at the far end. Light: warm tungsten, evening. Empty of people.', [], 'Empty hallway lined with framed family photos; warm evening light.'),
  S('set_dining_room', 'set', '', 'the dining room', 'A warm suburban dining room in the evening, empty of people: a long wooden table set for dinner with white plates, a bread basket, glasses and a bottle of red wine with a blank label, a pendant lamp above the table, a china cabinet, a window with dusk outside. Light: warm pendant lamp, evening. Empty of people.', [], 'Empty dining room set for dinner; warm pendant light.'),
  S('set_kitchen', 'set', '', 'the kitchen (recliner visible through the doorway)', 'A warm suburban kitchen, empty of people: a round wooden kitchen table with two chairs, a drawer unit on the left, a window over the sink with late-afternoon light, and through an open doorway on the right a living room with a worn brown recliner and a small side table crowded with orange pill bottles whose labels face away. Light: warm late-afternoon window light. Empty of people.', [], 'Empty kitchen with a round table; recliner and pill bottles visible through the doorway.'),
  S('set_waiting_room', 'set', '', 'the hospital waiting room', 'A hospital waiting room at night, empty of people: rows of padded chairs, a rain-streaked window with blurred city lights, warm overhead lights, a small side table with a tissue box. Light: warm overhead light against the cool blue night outside. Empty of people. No signs or screens with words.', [], 'Empty waiting room at night, rain on the window; no signs.'),
  S('set_apartment', 'set', '', 'Marcus\'s apartment', 'A modest city apartment at night, empty of people: a wooden drafting table by a window with pencil sketches of faces and buildings pinned above it, an adjustable desk lamp glowing warm, a mug of pencils, a phone lying face down on the table, city lights outside. Light: warm desk lamp, night. Empty of people.', [], 'Empty apartment with a drafting table, sketches and a desk lamp; phone face down.'),
  S('set_hospital_room', 'set', '', 'the hospital room', 'A hospital room in daytime, empty of people: a hospital bed with white sheets in the center, a visitor chair on the right, a bedside monitor on a stand with its dark screen turned away from the camera, a window with soft daylight, a door on the left. Light: soft daylight. Empty of people.', [], 'Empty hospital room; monitor turned away.'),
  S('set_ng_yard', 'set', '', 'the Nigerian yard', 'A rural Nigerian village home in warm daylight, empty of people: a swept red-dirt yard, a simple single-storey house with ochre walls and a corrugated metal roof, magenta bougainvillea over a low wall, a blue metal gate, two long straw brooms leaning by the door, a plastic water jug. Light: warm bright late-morning sun. Empty of people.', [], 'Empty red-dirt yard, ochre house, bougainvillea, blue gate.'),
  S('set_ng_house', 'set', '', 'the sitting room in Nigeria', 'Inside a simple Nigerian village home, empty of people: a small sitting room with three wooden chairs around a low table set with a teapot and three small glass cups of tea on a patterned cloth, ochre walls, a window with daylight, a brass lantern hanging on a hook by a curtain doorway. Light: warm daylight through the window. Empty of people.', [], 'Empty sitting room with tea for three; lantern by the doorway.'),
  S('set_cellar', 'set', '', 'the clay-pot cellar', 'A dark storage room in a Nigerian village house, empty of people: rows of large earthen clay pots with clay lids along the walls and on wooden shelves, a packed earth floor, a single brass hurricane lantern hanging from a hook giving warm flickering light, deep shadows. Light: one warm lantern, otherwise dark. Empty of people.', [], 'Empty dark room of clay pots lit by one lantern.'),
  S('set_bedroom', 'set', '', 'the bedroom', 'A suburban bedroom in early morning, empty of people: a double bed with white sheets and a quilt, two bedside lamps, curtains open on soft morning sun, a mug on the bedside table. Light: soft warm morning sun. Empty of people.', [], 'Empty bedroom in morning sun.'),
  S('set_garden', 'set', '', 'the garden at sunrise', 'A suburban backyard garden at sunrise, empty of people: a stone path between vegetable beds and rose bushes, dew on the grass, a wooden fence, the sun just coming up behind the fence, clear air, natural colours. Light: early sunrise, soft and clear. Empty of people.', [], 'Empty garden path at sunrise.'),
  S('set_clinic', 'set', '', 'the clinic exam room', 'A small bright doctor\'s exam room, empty of people: an exam table with paper, a blood-pressure monitor on a wall arm with its screen turned away from the camera, a chair, a window with daylight, light-blue walls. Light: soft daylight. Empty of people. No posters or text.', [], 'Empty exam room; monitor turned away; no posters.'),
  S('set_living_room_later', 'set', '', 'the living room years later', 'Image 1 is the same living room many years earlier. The same room years later, empty of people: the same fireplace and windows, a newer sofa and decor, balloons for a family birthday, a long dinner table set in the next room, and on the main wall an empty space with a picture hook ready for a new framed portrait. Light: warm afternoon daylight. Empty of people. No banners or lettering.', ['set_living_room'], 'Same room as image 1 years later; empty wall space for the portrait.'),
  S('set_porch', 'set', '', 'the front porch', 'The front porch of a white suburban house in the morning, empty of people: wooden steps, white posts, a weathered wooden side table, potted plants, the front door open behind, a quiet tree-lined street. Light: soft morning sun from the side. Empty of people.', [], 'Empty front porch with a small wooden table; morning sun.'),
  // ---- props and special formats
  S('prop_pepper_pot', 'special_format', '', 'the open clay pot of cayenne in oil', 'Close-up of an open earthen clay pot in the dark cellar of image 1: whole long red cayenne peppers resting in deep red, glossy oil that catches the warm lantern light, the clay lid set aside, a wooden ladle resting on the rim, deep shadows around. Macro feel, shallow depth of field.', ['set_cellar'], 'Whole red peppers in deep red oil in a clay pot, lantern light; no text.'),
  S('prop_jar_note', 'special_format', '', 'the small jar of red oil and the folded note', 'Close-up on the kitchen table of image 1: a small clear glass jar with a metal lid filled with deep red cayenne oil, one whole red pepper visible inside, and beside it a folded slip of paper lying face down so no writing shows, warm afternoon window light. Shallow depth of field.', ['set_kitchen'], 'A small jar of red oil with a pepper inside; a folded slip face down; no writing visible.'),
  S('special_viewfinder', 'special_format', '', 'the family seen through the camera\'s viewfinder', 'A point-of-view shot through the eyepiece of an old camera: inside a plain dark rectangular viewfinder border with soft rounded corners and no numbers, letters or icons, the family of images 1-3 poses in the birthday living room of image 4: Harold with his arms around his red-haired son and blonde daughter, Mother beside them, everyone smiling at the lens; slightly vignetted edges.', ['cast_harold40', 'cast_mother40', 'cast_kids_child', 'set_living_room'], 'POV through a viewfinder with no numbers or icons; Harold hugging his two kids, Mother beside them.'),
  S('special_portrait', 'special_format', '', 'the new framed family portrait', 'A framed family portrait hanging straight on the living-room wall of image 5, a dark wooden frame: inside the photo, Harold (image 1) in the center with his arm around Marcus (image 3), Mother (image 2) beside them and the two grown children (image 4) around them, everyone smiling in warm light. Soft daylight in the room.', ['hero_harold_party', 'cast_mother60', 'cast_marcus27', 'cast_kids_adult', 'set_living_room_later'], 'A framed photo with Marcus in the center beside Harold; same faces as the cast stills.'),
  // ---- the product
  S('product_softgels_palm', 'product_scene', '', 'three softgels in Harold\'s palm', 'Image 1 and image 2 show the real Aurivita softgels. Close-up of an older white man\'s open palm (a plain gold wedding band on his ring finger, the cuff of a dark green robe at his wrist) holding exactly three small translucent ruby-red oval softgels, the light shining through them like red glass, over a warm wooden kitchen table with a glass of water soft behind. Morning window light. Shallow depth of field. The softgels are ruby red, never dark amber or brown.', ['product:5', 'product:6'], 'Exactly three translucent ruby-red softgels in an older man\'s palm; correct size (fingertip); not amber.'),
  S('product_pouch_kitchen', 'product_scene', '', 'the pouch on the kitchen table', 'Image 1 is the real Aurivita Cayenne Pepper pouch; image 2 shows the real softgels. On a warm wooden kitchen table in morning light, the crimson-red Aurivita pouch stands upright, front label facing the camera exactly as in image 1, a clear glass of water beside it and three ruby-red softgels on a small white saucer in front. Medium close shot at table height, the kitchen soft behind. The only readable text is the real pouch label copied from image 1.', ['product:1', 'product:5'], 'The real pouch, label exact and to camera; real size against the glass; ruby-red softgels.'),
  S('offer_marcus_porch', 'offer', 'marcus27', 'Marcus on the porch holding the pouch', 'Image 1 is Marcus; image 2 shows how the real pouch is held; image 3 is the real pouch front. Marcus stands on the front porch in morning sun holding the crimson-red Aurivita Cayenne Pepper pouch upright in his right hand at chest height, front label facing the camera exactly as in image 3, looking warmly into the lens. He wears his olive overshirt over a white T-shirt. Medium shot from the waist up. The only readable text is the real pouch label.', ['cast_marcus27', 'product:2', 'product:1'], 'Same face as Marcus; the real pouch held in his right hand, label exact and readable, real size.'),
  S('product_endcard', 'product_scene', '', 'the end card: the real pouch and softgels', 'Image 1 is the real Aurivita Cayenne Pepper pouch; image 2 shows the real softgels. The crimson-red pouch stands upright on a plain warm wooden tabletop, front label facing the camera exactly as in image 1, five ruby-red translucent softgels in front of it catching warm morning light, a soft out-of-focus warm background behind. The upper third of the frame is plain soft background. Nothing else is in frame. The only readable text is the real pouch label.', ['product:1', 'product:4'], 'Made only from the real product photos: the pouch label exact, five ruby-red softgels, nothing else in frame, upper third clear for the offer text.'),
];

// ================================================================== STAGE 3 + 6: THE CLIPS AND THEIR TIMED SHOTS
const T = (start, end, action, line_id = '', delivery = '', exact = false) => ({ start, end, action, line_id, delivery, exact });
const C = (id, o) => ({ id, kind: o.kind || 'drama', hook_id: o.hook || '', scene: o.scene, beats: o.beats, duration: o.dur, location: o.loc, summary: o.summary, images: o.images, product: !!o.product, lead_look: o.look || '', guidelines: o.guide || [], sound: o.sound, shots: o.shots });
const FACE = 'Close-ups mean the face fills the frame from chin to forehead.';
// v2 (2026-12-11, the user's review of v1): every scene opens on a WIDE shot of the whole place and everyone in it,
// then MEDIUM shots, then CLOSE-UPS; establishing beats before the main action; key beats get their pauses; actions in
// the script's order; props only when the script brings them in; no text anywhere. No reference video is sent.
const SAME = 'Every person looks exactly like their reference images in every shot, wides included.';
const parts = [ // written shot by shot per beat; merged into HappyWan-length clips below
  C('s01', { kind: 'hook', hook: 'H1', scene: 'Hook 1 · Out of the photo', beats: ['B01'], dur: 21, loc: 'living_room', images: ['cast_harold40', 'cast_mother40', 'cast_marcus10', 'cast_kids_child', 'set_living_room'],
    summary: `Hook 1 (Ad A opens here). Birthday line-up for a photo; Harold tells 10-year-old Marcus to step out ("He's not one of us"); Marcus steps out and leans on the wall; the flash.`,
    guide: [`The opening wide shot is short and close enough to read every face; Harold's face is lit from the first second.`, `Marcus does not cry; Mother's smile drops but she does not cry.`, 'The balloons, walls and tripod carry no lettering.', SAME, FACE],
    sound: `Afternoon, a suburban living room during a child's birthday party. Quiet room tone with soft distant chatter. No music.`,
    shots: [T(0, 2.5, `Wide shot of the bright birthday living room of image 5, balloons by the fireplace: the family lines up for a photo in front of a camera on a tripod, Mother, the red-haired son and the blonde daughter in the middle, 10-year-old Marcus at the left end; Harold walks along the line and leans down to Marcus`),
      T(2.5, 8, `Medium two-shot: Harold leaning down to Marcus at the left end of the line-up, a polite smile that does not reach his eyes; Marcus looks up at him`, 'B01.1', 'low, polite on the surface, cold underneath'),
      T(8, 10, `Medium shot of Mother in the line-up, her smile dropping, eyes on Harold`, 'B01.2', 'quiet, hurt'),
      T(10, 17, `Close-up of Harold, eyes on his wife and not on the boy, one hand resting on his red-haired son's shoulder`, 'B01.3', 'flat and final, without looking at the boy', true),
      T(17, 19.5, `Medium wide shot: Marcus quietly steps out of the line-up and leans against the wall at the left, chin down; the family closes the gap without him`),
      T(19.5, 21, `Wide shot from behind the camera on the tripod: the family smiles without Marcus, who leans on the wall at the edge of frame; a bright camera flash fills the room for an instant`)] }),
  C('s02', { kind: 'hook', hook: 'H2', scene: 'Hook 2 · You take it', beats: ['B02'], dur: 17, loc: 'living_room_cake', images: ['cast_harold40', 'cast_marcus10', 'cast_mother40', 'cast_kids_child', 'set_living_room'],
    summary: `Hook 2 (Ad B opens here). Around the birthday cake, Harold pushes the camera into Marcus's hands: "This one's for the real family."`,
    guide: [`The opening wide shot is short and close enough to read every face.`, 'The compact camera has no readable marks.', 'Marcus does not cry.', SAME, FACE],
    sound: 'Afternoon, a suburban living room at a birthday party. Quiet room tone. No music.',
    shots: [T(0, 2.5, `Wide shot of the birthday living room of image 5: the family gathers around the table with a birthday cake and lit candles for a photo; Harold holds up a compact camera and looks around for someone to take it`),
      T(2.5, 4.5, `Medium shot behind the cake: Harold pushes the camera into Marcus's hands`, 'B02.1', 'brisk'),
      T(4.5, 7.5, `Close-up of Marcus holding the camera in both hands, looking up at Harold`, 'B02.2', 'small, hopeful'),
      T(7.5, 10.5, `Medium shot of Mother behind the cake, frame-right`, 'B02.3', 'gentle, pleading'),
      T(10.5, 15.5, `Medium shot of Harold already turning back to his red-haired son and blonde daughter and putting his arms around them`, 'B02.4', 'dismissive, already turning away', true),
      T(15.5, 17, `Medium shot: Marcus slowly lifts the camera to his eye`)] }),
  C('s03', { kind: 'hook', hook: 'H2', scene: 'Hook 2 · The flash', beats: ['B03'], dur: 5, loc: 'living_room_cake', images: ['special_viewfinder', 'cast_harold40', 'cast_kids_child', 'cast_mother40', 'cast_marcus10', 'set_living_room'],
    summary: `Hook 2 ending: through the viewfinder, Harold hugs his biological kids; Marcus's hands shake; FLASH.`,
    guide: ['The viewfinder border has no numbers, letters or icons.', 'Nobody speaks; everyone keeps their mouth closed.'],
    sound: 'The same room; the soft click of the camera. No music.',
    shots: [T(0, 2.5, `Point of view through the camera's viewfinder exactly as image 1: Harold with his arms around his red-haired son and blonde daughter, Mother beside them, everyone smiling at the lens; the frame trembles slightly`),
      T(2.5, 4, `Insert: Marcus's small hands holding the camera, shaking; his finger presses the button`),
      T(4, 5, `A bright white camera flash fills the frame, then Marcus's still face, eyes wet, the small mole under his left eye`)] }),
  C('s04', { kind: 'hook', hook: 'H3', scene: 'Hook 3 · A guest in this house', beats: ['B04'], dur: 20, loc: 'hallway', images: ['cast_marcus10', 'cast_harold40', 'cast_mother40', 'set_hallway'],
    summary: `Hook 3 (Ad C opens here). In the hallway of family photos, Marcus asks why he is not in any of them; Harold, walking past: "You're a guest in this house."`,
    guide: [`The opening wide shot is short and close enough to read Marcus's face.`, 'The photos on the wall show only the white family.', 'Harold never stops walking.', SAME, FACE],
    sound: 'Evening, a quiet upstairs hallway; footsteps on the wooden floor. No music.',
    shots: [T(0, 2.5, `Wide shot of the evening upstairs hallway of image 4, framed family photos along the left wall: 10-year-old Marcus stands alone staring up at them; Harold appears at the far end, walking toward him`),
      T(2.5, 6.5, `Medium shot of Marcus turning his face from the photos toward Harold as he approaches; his face front-lit by the warm ceiling light`, 'B04.1', 'quiet, confused'),
      T(6.5, 9, `Medium shot: Harold walks past behind Marcus without stopping, hands in his pockets, eyes ahead`, 'B04.2', 'flat, does not stop walking'),
      T(9, 11, `Close-up of Marcus`, 'B04.3', 'small'),
      T(11, 14.5, `Medium wide shot down the hallway: Harold, still walking toward the far end, says it over his shoulder`, 'B04.4', 'cold, over his shoulder', true),
      T(14.5, 16, `Wide shot: Mother appears in the glowing kitchen doorway at the far end of the hallway`, 'B04.5', 'shocked'),
      T(16, 20, `Wide shot: Harold walks out of frame; Marcus stays alone in the hallway looking up at the wall of photos he is not in; slow push-in to a medium shot of him`)] }),
  C('s05', { scene: 'Scene 2 · The bread', beats: ['B05'], dur: 13, loc: 'dining_room', images: ['cast_harold40', 'cast_marcus16', 'cast_kids_teen', 'set_dining_room'],
    summary: 'Years later at dinner: teenage Marcus asks for the bread; Harold glares and slides the basket across without a word; THEN Harold and his teenage kids laugh.',
    guide: ['The actions happen in this order and no other: Marcus asks for the bread, Harold glares and slides the basket across without a word, then Harold and his two teenagers laugh together.', 'Harold says nothing in this clip; his mouth stays closed until the laugh at the end.', 'The teenagers never speak; they laugh only at the end.', SAME],
    sound: 'Evening, a warm dining room; cutlery and quiet table talk, then laughter at the end. No music.',
    shots: [T(0, 3, `Wide shot of the warm evening dining room of image 4, years later, the whole table in view: Harold at the head eats and talks quietly with his teenage son and daughter beside him; teenage Marcus sits alone at the far end, silent; the bread basket sits next to Harold`),
      T(3, 5.5, `Medium shot of Marcus at the far end of the table, eyes down, polite`, 'B05.1', 'quiet, polite'),
      T(5.5, 7.5, `Close-up of Harold: he looks up at Marcus and glares, mouth closed, saying nothing`),
      T(7.5, 9.5, `Medium shot: without a word, Harold slides the bread basket down the table to Marcus`),
      T(9.5, 13, `Medium wide shot: Harold turns back to his teenage son and daughter and the three of them burst out laughing together; at the far end Marcus takes a piece of bread, alone`)] }),
  C('s06', { scene: 'Scene 3 · The collapse', beats: ['B06'], dur: 10.5, loc: 'dining_room_late', look: 'look1', images: ['cast_harold70', 'look_harold_1', 'cast_mother60', 'set_dining_room'],
    summary: 'Years later: elderly Harold eats dinner alone with his wife; his hand lets go of the wine glass; the stain on the cloth; he clutches his chest and slumps out of his chair.',
    guide: ['The glass never shatters: it leaves the frame, then we see the stain already spread and the glass on its side.', 'Nobody speaks; mouths closed.', 'Harold is heavy, not pregnant-looking.', SAME],
    sound: 'Night, a quiet dining room; a clock ticking, cutlery, then a glass knocking the table and a chair scraping. No music.',
    shots: [T(0, 3, `Wide shot of the same dining room at night, years later: elderly Harold and his wife eat dinner alone at the long table, the other chairs empty, one lamp glowing; quiet`),
      T(3, 5, `Medium shot of Harold, heavy and breathing hard, lifting his glass of red wine; he stops, his face tightening; his wife looks up at him`),
      T(5, 6.5, `Insert: Harold's hand opens around the stem of the wine glass; the glass leaves the frame downward`),
      T(6.5, 7.5, `Insert: a dark red wine stain already spread across the white tablecloth, the glass lying on its side, still`),
      T(7.5, 10.5, `Medium wide shot: Harold clutches his chest, eyes wide, and slumps sideways out of his chair onto the rug; his wife jumps up from her chair`)] }),
  C('s07', { scene: 'Scene 3 · The call for help', beats: ['B07'], dur: 7.5, loc: 'dining_room_late', look: 'look1', images: ['cast_mother60', 'cast_harold70', 'look_harold_1', 'set_dining_room'],
    summary: 'Mother kneels beside Harold on the rug and calls for an ambulance.',
    guide: ['The phone screen faces away from the camera.', 'Harold keeps his mouth closed, eyes squeezed shut.'],
    sound: `Night, the dining room; Mother's breathing. No music.`,
    shots: [T(0, 2.5, `Medium shot: Mother kneels on the rug beside Harold, who lies on his side clutching his chest; she grips his shoulder`, 'B07.1', 'panicked'),
      T(2.5, 6, `Close-up of Mother holding a phone to her ear with the screen facing away, her other hand on Harold's chest`, 'B07.2', 'on the phone, shaking'),
      T(6, 7.5, `Close-up of Harold's face on the rug, eyes squeezed shut, breathing hard`)] }),
  C('s08w', { scene: 'Scene 4 · She calls', beats: ['B08'], dur: 6.5, loc: 'waiting_room', images: ['cast_mother60', 'wardrobe_mother_rain', 'set_waiting_room'],
    summary: 'Mother alone in the night hospital waiting room calls Marcus.',
    guide: ['The phone screen faces away from the camera.', 'Mother keeps her mouth closed.'],
    sound: 'Night, a hospital waiting room; rain on the windows, a far-off hum. No music.',
    shots: [T(0, 3, `Wide shot from far across the night hospital waiting room of image 3: rows of empty chairs under the ceiling lights, rain on the dark windows; Mother sits alone in her navy rain jacket`),
      T(3, 5, `Medium shot: she takes a phone from her jacket pocket and taps a number, hands shaking, the screen facing away from the camera`),
      T(5, 6.5, `Close-up of Mother lifting the phone to her ear, waiting, eyes red`)] }),
  C('s08', { scene: 'Scene 4 · The phone rings', beats: ['B08'], dur: 4, loc: 'apartment', images: ['cast_marcus27', 'set_apartment'],
    summary: 'Adult Marcus sketching at night; the phone rings; he answers.',
    guide: ['The phone screen is never visible.', 'Marcus keeps his mouth closed.'],
    sound: 'Night, a quiet city apartment; the phone vibrating on wood; distant traffic. No music.',
    shots: [T(0, 2.5, `Wide shot of the apartment of image 2 at night: Marcus sits at his drafting table under the desk lamp, sketching a face in pencil; the phone lying face down beside him buzzes`),
      T(2.5, 4, `Medium shot: Marcus picks up the phone and puts it to his ear without looking at the screen`)] }),
  C('s09', { scene: 'Scene 4 · "He almost had a heart attack"', beats: ['B09'], dur: 6.5, loc: 'waiting_room', images: ['cast_mother60', 'wardrobe_mother_rain', 'set_waiting_room'],
    summary: 'Mother in the hospital waiting room tells Marcus his father almost had a heart attack.',
    guide: ['The phone screen faces away.', FACE],
    sound: 'Night, a hospital waiting room; rain on the window. No music.',
    shots: [T(0, 5.5, `Medium close-up of Mother in her navy rain jacket in the night waiting room of image 3, rows of chairs and rainy windows behind her, phone to her ear with the screen away, eyes red, keeping her voice low`, 'B09.1', 'low, trembling'),
      T(5.5, 6.5, `She presses her free hand to her mouth, listening`)] }),
  C('s10', { scene: 'Scene 4 · "He never treated me like a son"', beats: ['B10'], dur: 5, loc: 'apartment', images: ['cast_marcus27', 'set_apartment'],
    summary: 'Marcus answers bitterly.', guide: [FACE], sound: 'Night, the apartment; distant traffic. No music.',
    shots: [T(0, 4, `Close-up of Marcus at the drafting table, phone to his ear, jaw tight, eyes on his sketch`, 'B10.1', 'quiet, bitter'), T(4, 5, `He looks away to the dark window`)] }),
  C('s11', { scene: 'Scene 4 · "Please, just come"', beats: ['B11'], dur: 4, loc: 'waiting_room', images: ['cast_mother60', 'wardrobe_mother_rain', 'set_waiting_room'],
    summary: 'Mother pleads.', guide: [FACE, 'Her tears well but do not run down her cheeks.'], sound: 'Night, the waiting room; rain. No music.',
    shots: [T(0, 3, `Close-up of Mother in the waiting room, tears welling, phone to her ear`, 'B11.1', 'pleading, breaking'), T(3, 4, `She closes her eyes, waiting`)] }),
  C('s12', { scene: 'Scene 4 · "For you"', beats: ['B12'], dur: 5.5, loc: 'apartment', images: ['cast_marcus27', 'set_apartment'],
    summary: 'Marcus agrees to come, for her.', guide: [FACE], sound: 'Night, the apartment. No music.',
    shots: [T(0, 3, `Close-up of Marcus; he closes his eyes for a moment, then answers`, 'B12.1', 'quiet, firm'), T(3, 5.5, `Medium shot: he sets the pencil down on the sketch and sits back in the lamplight`)] }),
  C('s13', { scene: 'Scene 5 · The doctor', beats: ['B13'], dur: 29, loc: 'hospital_room', look: 'look1', images: ['cast_doctor', 'cast_harold70', 'wardrobe_harold_gown', 'look_harold_1', 'cast_mother60', 'cast_marcus27', 'set_hospital_room'],
    summary: `The doctor raises Harold's dose; Harold's brother took the same pills and had a heart attack at 64; Marcus watches from the doorway, jaw tight.`,
    guide: ['Exactly one doctor in the room, in every shot.', 'The chart stays closed with a blank cover; the monitor faces away.', 'Mother and Marcus never speak in this clip; their mouths stay closed.', `Mother sits at Harold's right holding his hand in every shot she is in.`, 'Eyes: the doctor looks at the chart and at Harold, never at the camera.', SAME, FACE],
    sound: 'Day, a hospital room; a quiet monitor beep far off, air conditioning hum. No music.',
    shots: [T(0, 3, `Wide shot of the hospital room of image 7 by day: Harold lies propped up in bed in his pale-blue gown; Mother sits in a chair at his right holding his hand; Marcus stands back by the door; the doctor walks in holding a closed chart and stops at the foot of the bed`),
      T(3, 10.5, `Medium shot of the doctor at the foot of the bed, speaking to Harold, the chart closed in his hands`, 'B13.1', 'flat, matter-of-fact'),
      T(10.5, 12, `Close-up of Harold, tired, looking up at the doctor`, 'B13.2', 'weary'),
      T(12, 15, `Medium shot over Harold's shoulder: the doctor glances at the closed chart`, 'B13.3', 'flat'),
      T(15, 20.5, `Close-up of Harold, jaw working, staring at the ceiling`, 'B13.4', 'bitter, quiet'),
      T(20.5, 24.5, `Medium shot of the doctor lowering the chart`, 'B13.5', 'flat, apologetic'),
      T(24.5, 27, `Medium wide shot from the bed toward the door: Marcus stands in the doorway watching, arms folded`),
      T(27, 29, `Close-up of Marcus in the doorway: his jaw tightens; he says nothing`)] }),
  C('s14', { scene: 'Scene 6 · "Did my family ever ask about me?"', beats: ['B14'], dur: 33, loc: 'kitchen', look: 'look1', images: ['cast_marcus27', 'cast_mother60', 'cast_harold70', 'wardrobe_harold_robe', 'look_harold_1', 'set_kitchen'],
    summary: 'At the kitchen table, Mother tells Marcus the pills keep going up; Harold sleeps in the recliner among pill bottles; Marcus asks if his family ever asked about him; she does not answer at once, then gets up.',
    guide: ['Harold sleeps in the background, mouth closed, never speaking.', 'Pill-bottle labels face away; nothing readable.', `After Marcus's question Mother does not answer: she goes quiet, looks toward Harold, then gets up and walks to the counter.`, SAME, FACE],
    sound: `Late afternoon, a quiet kitchen; a clock ticking, Harold's slow breathing far off. No music.`,
    shots: [T(0, 3, `Wide shot of the kitchen of image 6 in late afternoon light: Marcus and his mother sit across the round table with cups of tea, Marcus frame-left, Mother frame-right; through the doorway behind her, Harold sleeps in the recliner in his green robe among pill bottles`),
      T(3, 5, `Medium two-shot across the table: Marcus leans in`, 'B14.1', 'gentle, low'),
      T(5, 19, `Medium shot of Mother, tired, glancing toward the recliner and back at Marcus; the camera slowly moves in to a close-up`, 'B14.2', 'tired, steady'),
      T(19, 21, `Wide shot through the doorway: Harold asleep in the recliner among the pill bottles, breathing slowly`),
      T(21, 24.5, `Close-up of Marcus, carefully`, 'B14.3', 'careful, quiet'),
      T(24.5, 27, `Close-up of Mother: she goes still and looks at him without answering`),
      T(27, 29.5, `Medium shot: she glances toward the doorway where Harold sleeps, then down at her hands`),
      T(29.5, 33, `Medium wide shot: she pushes her chair back, stands and walks to the kitchen counter behind her; Marcus watches her go`)] }),
  C('s15', { scene: 'Scene 6 · The letters', beats: ['B15'], dur: 23, loc: 'kitchen', images: ['cast_mother60', 'cast_marcus27', 'set_kitchen'],
    summary: 'Mother takes a thick bundle of airmail letters from the drawer and brings it to the table: they wrote every year; his father never let him see them. Marcus will visit them.',
    guide: ['The envelopes have red-and-blue airmail edges and no writing visible.', 'The drawer is already open when she reaches into it.', SAME, FACE],
    sound: 'The quiet kitchen; a chair, footsteps. No music.',
    shots: [T(0, 3, `Medium shot from behind Mother at the kitchen counter: a kitchen drawer stands open; she looks down into it for a moment`),
      T(3, 5.5, `Close-up: her hands lift a thick bundle of airmail envelopes tied with string out of the drawer (red-and-blue edges, no writing visible)`),
      T(5.5, 8, `Medium wide shot: she walks back to the table holding the bundle against her chest and sets it down in front of Marcus`),
      T(8, 13.5, `Medium two-shot: she sits down, her hand resting on the bundle, looking at Marcus`, 'B15.1', 'quiet, ashamed'),
      T(13.5, 16, `Close-up of Marcus touching the bundle, then looking up at her`, 'B15.2', 'firm'),
      T(16, 17.5, `Close-up of Mother`, 'B15.3', 'surprised'),
      T(17.5, 21, `Close-up of Marcus, eyes on the letters, then up at her`, 'B15.4', 'quiet certainty'),
      T(21, 23, `Wide shot of the kitchen: the two of them at the table with the bundle between them; Harold asleep in the next room`)] }),
  C('s16', { scene: 'Scene 7 · Nigeria: "Marcus!"', beats: ['B16'], dur: 20, loc: 'ng_yard', images: ['cast_marcus27', 'wardrobe_marcus_linen', 'cast_bio_mother', 'cast_bio_father', 'set_ng_yard'],
    summary: 'Marcus arrives at a house in Nigeria holding the letters; the older man and woman stop sweeping; they recognise him.',
    guide: ['Whoever is not speaking keeps their mouth closed.', 'The letters show no writing.', 'The Nigerian Mother wears her purple-and-gold ankara wrap and matching tall gele in every shot; the Father wears his cream kufi and earth-brown tunic in every shot.', SAME, FACE],
    sound: 'Late morning, a Nigerian village yard; birds, a distant rooster, brooms on dirt. No music.',
    shots: [T(0, 3.5, `Wide shot of the red-dirt yard of image 5 in late-morning sun: a simple ochre house and a blue metal gate; the Nigerian Mother and Father sweep the yard with long straw brooms; Marcus walks in through the gate holding the tied bundle of letters`),
      T(3.5, 5.5, `Medium shot: Marcus stops a few steps inside the gate`, 'B16.1', 'careful'),
      T(5.5, 8, `Medium two-shot of the parents pausing with their brooms; the Mother answers`, 'B16.2', 'polite, curious'),
      T(8, 12, `Medium shot: Marcus holds up the bundle of letters`, 'B16.3', 'nervous, quiet'),
      T(12, 13.5, `Close-up of the Nigerian Mother: recognition hits her and her hand goes to her mouth`, 'B16.4', 'a gasp, tearful'),
      T(13.5, 15, `Close-up of the Nigerian Father, frozen, his broom lowering`, 'B16.5', 'stunned, deep'),
      T(15, 20, `Close-up of Marcus, eyes filling`, 'B16.6', 'shaky')] }),
  C('s17', { scene: 'Scene 7 · "My son!"', beats: ['B17'], dur: 10.5, loc: 'ng_yard', images: ['cast_bio_mother', 'cast_bio_father', 'cast_marcus27', 'wardrobe_marcus_linen', 'set_ng_yard'],
    summary: 'His parents rush to embrace him in tears.',
    guide: ['One simple embrace; arms and hands stay clear and natural.', 'Tears are allowed in this clip.', 'Only three people hold each other: Marcus, the Nigerian Mother in her purple-and-gold wrap and gele, and the Nigerian Father in his kufi.'],
    sound: 'The yard; birds; crying. No music.',
    shots: [T(0, 2.5, `Wide shot of the yard: the Nigerian Mother drops her broom and hurries across the red dirt to Marcus; the Father follows`),
      T(2.5, 6.5, `Medium shot: she holds Marcus's face in both hands, crying`, 'B17.1', 'crying with joy'),
      T(6.5, 10.5, `Medium wide shot: the three hold each other in one tight embrace in the sunlit yard, the Father's hand on Marcus's back; slow push-in`)] }),
  C('s18', { scene: 'Scene 7 · Over tea', beats: ['B18'], dur: 17, loc: 'ng_house', images: ['cast_bio_father', 'cast_bio_mother', 'cast_marcus27', 'wardrobe_marcus_linen', 'set_ng_house'],
    summary: 'Over tea: seventeen years of letters; "Have they been treating you well?" "Kind of."',
    guide: ['Whoever is not speaking keeps their mouth closed.', SAME, FACE],
    sound: 'Daytime, a quiet sitting room; a cup set on a saucer; birds outside. No music.',
    shots: [T(0, 3, `Wide shot of the sitting room of image 5: the Nigerian Father, the Nigerian Mother and Marcus sit around a low table with cups of tea, daylight through the curtained doorway`),
      T(3, 8, `Medium shot of the Father, calm`, 'B18.1', 'calm, deep, moved'),
      T(8, 10.5, `Close-up of Marcus, a small smile`, 'B18.2', 'warm'),
      T(10.5, 13, `Medium shot of the Nigerian Mother leaning in, gently`, 'B18.3', 'gentle, worried'),
      T(13, 15, `Close-up of Marcus, looking down at his tea`, 'B18.4', 'hesitant'),
      T(15, 17, `Close-up of the Father, noticing`, 'B18.5', 'concerned')] }),
  C('s19', { scene: 'Scene 7 · "They just treat the number"', beats: ['B19'], dur: 25, loc: 'ng_house', images: ['cast_marcus27', 'wardrobe_marcus_linen', 'cast_bio_father', 'cast_bio_mother', 'set_ng_house'],
    summary: 'Marcus tells them about the man who raised him; the Father: "In America, they just treat the number. Come, I will show you."',
    guide: ['The Nigerian Mother listens, mouth closed.', FACE],
    sound: 'The quiet sitting room. No music.',
    shots: [T(0, 14, `Medium shot of Marcus, quiet and steady, looking from his mother to his father; the camera slowly moves in to a close-up`, 'B19.1', 'quiet, steady'),
      T(14, 17, `Close-up of the Father, knowing`, 'B19.2', 'calm certainty'),
      T(17, 19, `Close-up of Marcus`, 'B19.3', 'puzzled'),
      T(19, 22, `Medium shot: the Father stands and sets his cup down`, 'B19.4', 'gentle'),
      T(22, 25, `Wide shot: the Father lifts the brass lantern from its hook by the curtained doorway; Marcus rises to follow him`)] }),
  C('s20', { scene: 'Scene 8 · The cellar: "This is pepper. Cayenne."', beats: ['B20'], dur: 12, loc: 'cellar', images: ['cast_bio_father', 'cast_marcus27', 'wardrobe_marcus_linen', 'set_cellar', 'prop_pepper_pot'],
    summary: 'The Father leads Marcus with a lantern into the cellar of large clay pots and opens one: whole cayenne peppers resting in dark red-amber oil.',
    guide: ['Faces lit by the lantern from the front; never a silhouette.', 'The oil is deep red-amber; the peppers are whole and red.', 'The Father carries only the lantern, then hangs it up: his hands hold nothing else.', SAME, FACE],
    sound: 'Night-dark cellar; the lantern hissing softly; the clay lid scraping. No music.',
    shots: [T(0, 3, `Wide shot of the dark cellar of image 4, large clay pots on the floor and on wooden shelves along the walls: the Father leads Marcus down into it holding the brass lantern; warm flickering light on both faces`),
      T(3, 5.5, `Medium shot: the Father hangs the lantern on a hook, kneels by one big clay pot on the floor and lifts its clay lid off; Marcus leans in beside him`),
      T(5.5, 7, `Close-up inside the pot, exactly as image 5: whole red cayenne peppers resting in deep red-amber oil`),
      T(7, 8.5, `Close-up of Marcus looking into the pot`, 'B20.1', 'curious'),
      T(8.5, 10.5, `Medium shot of the Father beside the open pot, lantern light on his face`, 'B20.2', 'proud, calm'),
      T(10.5, 12, `Close-up of Marcus`, 'B20.3', 'surprised')] }),
  C('s21', { scene: 'Scene 8 · "The pipes get stiff and narrow"', beats: ['B21'], dur: 23, loc: 'cellar', images: ['cast_bio_father', 'cast_marcus27', 'wardrobe_marcus_linen', 'set_cellar', 'prop_pepper_pot'],
    summary: 'The Father explains it in the cellar, on camera: eighteen months in oil; artery walls stop making the signal that opens them; the pipes get stiff and narrow.',
    guide: ['Marcus listens frame-right with his mouth closed.', `The Father's hands stay empty: no spoon, ladle, pepper, bottle or jar while he explains.`],
    sound: 'The cellar; the lantern; near silence. No music.',
    shots: [T(0, 21, `Medium two-shot of the Father and Marcus standing beside the open clay pot in the lantern light, the Father speaking slowly to Marcus, who listens frame-right; at "year after year" he touches the rim of the pot; the camera slowly moves in to a close-up of the Father`, 'B21.1', 'slow and calm, like a teacher', true),
      T(21, 23, `Close-up of Marcus in the lantern light, listening`)] }),
  C('s22', { scene: 'Scene 8 · "The fire stays alive"', beats: ['B22'], dur: 36, loc: 'cellar', images: ['cast_bio_father', 'cast_marcus27', 'wardrobe_marcus_linen', 'set_cellar', 'prop_pepper_pot'],
    summary: 'Pills push the number down but do not touch the walls; dried powder kills the fire; eighteen months in oil keeps the capsaicin alive; the pipes open.',
    guide: [`Marcus's mouth stays closed after his first line.`, `The Father's hands stay empty: no spoon, ladle, pepper, bottle or jar in this clip; the open pot stays on the floor beside them.`, SAME],
    sound: 'The cellar; the lantern. No music.',
    shots: [T(0, 2.5, `Wide shot of the cellar: the Father and Marcus stand beside the open clay pot among the rows of pots, the lantern on its hook`),
      T(2.5, 4.5, `Close-up of Marcus in the lantern light`, 'B22.1', 'pressing'),
      T(4.5, 34.5, `Medium shot of the Father beside the open pot, hands empty, explaining; the camera slowly moves in to a close-up; at "Capsaicin" he looks straight at Marcus`, 'B22.2', 'slow and certain, warmer on "the fire stays alive"', true),
      T(34.5, 36, `Medium two-shot of the two of them by the pot, silent`)] }),
  C('s23', { scene: 'Scene 8 · "The fire is dead"', beats: ['B23'], dur: 27, loc: 'cellar', images: ['cast_bio_father', 'cast_marcus27', 'wardrobe_marcus_linen', 'set_cellar', 'prop_pepper_pot'],
    summary: `Marcus: "He'll laugh at me." The Father: store cayenne is dry powder; the real one takes eighteen months.`,
    guide: ['Marcus listens with his mouth closed after his line.', `The Father's hands stay empty except for rubbing his fingertips together at "dry powder".`, SAME, FACE],
    sound: 'The cellar; the lantern. No music.',
    shots: [T(0, 2, `Medium wide two-shot of the Father and Marcus by the open clay pot in the lantern light`),
      T(2, 6, `Close-up of Marcus, half a smile, shaking his head`, 'B23.1', 'doubtful'),
      T(6, 25, `Medium shot of the Father, patient; he rubs his fingertips together as if crumbling dust at "dry powder"; the camera slowly moves in to a close-up`, 'B23.2', 'patient, a little scornful of the store pills', true),
      T(25, 27, `Close-up of the Father's face, silent`)] }),
  C('s24', { scene: 'Scene 8 · The jar and the note', beats: ['B24'], dur: 20, loc: 'cellar', images: ['cast_bio_father', 'cast_marcus27', 'wardrobe_marcus_linen', 'set_cellar', 'prop_pepper_pot', 'prop_jar_note'],
    summary: `The Father ladles red oil into a small glass jar, writes a note and hands both to Marcus; Marcus reads it: "Aurivita?" No writing is ever shown.`,
    guide: ['The small jar is plain clear glass with a metal lid and no label.', 'The slip of paper is always seen from the back; no writing ever shows.', SAME, FACE],
    sound: 'The cellar; the ladle against clay; a lid screwed shut; a pencil on paper. No music.',
    shots: [T(0, 2, `Medium wide two-shot of the Father and Marcus beside the open clay pot in the lantern light`),
      T(2, 5, `Close-up of Marcus, eyes on the pot`, 'B24.1', 'hopeful'),
      T(5, 11.5, `Medium shot of the Father`, 'B24.2', 'warm, practical'),
      T(11.5, 15, `Medium shot: the Father dips a small wooden ladle into the open pot and fills a small clear glass jar with the red oil and one whole pepper, then screws the metal lid on`),
      T(15, 18, `Medium shot: he writes on a small slip of paper against the shelf with a pencil, the paper turned away from the camera, folds it and hands the jar and the slip to Marcus`),
      T(18, 20, `Close-up of Marcus looking at the folded slip; we see only its back`, 'B24.3', 'puzzled, reading the slip')] }),
  C('s25', { scene: 'Scene 8 · "What you do now is yours"', beats: ['B25'], dur: 19, loc: 'cellar', images: ['cast_bio_father', 'cast_marcus27', 'wardrobe_marcus_linen', 'set_cellar', 'prop_jar_note'],
    summary: `The Father: made the same way, three every morning, keep the doctor's pills; "He did not treat you as a son. That is his shame. What you do now is yours."`,
    guide: ['Marcus keeps his mouth closed.', `The Father says his whole line once, in order, every word clear: "It is made the same way. In oil, never dried." comes first and "He did not treat you as a son" comes near the end.`, FACE],
    sound: 'The cellar; near silence. No music.',
    shots: [T(0, 17, `Medium shot of the Father in the lantern light, holding Marcus's eyes; the camera slowly moves in to a close-up; at "He did not treat you as a son" his voice drops and he rests a hand on Marcus's shoulder`, 'B25.1', 'calm and firm, then gentle; every word clear', true),
      T(17, 19, `Medium wide shot: Marcus nods slowly, holding the jar and the folded slip against his chest`)] }),
  C('s26', { scene: 'Scene 9 · The gift', beats: ['B26'], dur: 19.5, loc: 'kitchen_gift', look: 'look1', images: ['cast_harold70', 'wardrobe_harold_robe', 'look_harold_1', 'cast_marcus27', 'set_kitchen', 'prop_jar_note'],
    summary: 'Back in America, Marcus sets the jar and the note in front of Harold: cayenne, eighteen months in oil; "My father is sixty and he\'s never had a heart problem."',
    guide: ['Pill-bottle labels face away; the note stays folded face down.', 'Harold wears the same green robe in every shot.', SAME, FACE],
    sound: 'Afternoon, the quiet kitchen. No music.',
    shots: [T(0, 3, `Wide shot of the kitchen of image 5 back home in the afternoon: Harold sits alone at the round table in his green robe among his pill bottles; Marcus walks in`),
      T(3, 5.5, `Medium shot: Marcus sets the small jar of red oil and the folded slip on the table in front of Harold`),
      T(5.5, 7, `Close-up of Harold eyeing the jar`, 'B26.1', 'gruff'),
      T(7, 17, `Medium shot of Marcus standing by the table, calm`, 'B26.2', 'calm, plain'),
      T(17, 19.5, `Close-up of Harold, not meeting his eyes`, 'B26.3', 'proud, defensive')] }),
  C('s27', { scene: 'Scene 9 · "I still saw you as my father"', beats: ['B27'], dur: 20.5, loc: 'kitchen_gift', look: 'look1', images: ['cast_marcus27', 'cast_harold70', 'wardrobe_harold_robe', 'look_harold_1', 'set_kitchen', 'prop_jar_note'],
    summary: 'Marcus: "You don\'t deserve this. But I\'m giving it to you..." He walks out; Harold begins to cry.',
    guide: ['Harold keeps his mouth closed while Marcus speaks.', 'Tears are allowed at the end of this clip.', 'Harold wears the same green robe in every shot.', FACE],
    sound: 'The quiet kitchen; footsteps leaving. No music.',
    shots: [T(0, 14.5, `Medium shot of Marcus looking down at Harold, steady, the camera slowly moving in to a close-up; his voice catches on "my father"`, 'B27.1', 'steady, quiet, controlled'),
      T(14.5, 17, `Wide shot of the kitchen: Marcus turns and walks out; Harold watches him go`),
      T(17, 20.5, `Close-up of Harold alone at the table looking at the jar; his face crumples and he begins to cry quietly, a hand over his mouth`)] }),
  C('s28', { kind: 'product', scene: 'Scene 9 · Next morning: three softgels', beats: ['B28'], dur: 9, loc: 'kitchen_morning', look: 'look1', product: true, images: ['product_softgels_palm', 'product_pouch_kitchen', 'cast_harold70', 'wardrobe_harold_robe', 'look_harold_1', 'set_kitchen', 'product:1', 'product:5'],
    summary: `Next morning: the Aurivita pouch on the table; three ruby-red softgels in Harold's palm; he takes them with water. (The product's first appearance, about 60% into the ad.)`,
    guide: ['Exactly three softgels; ruby red and see-through, never amber or brown.', 'The pouch label faces the camera and matches the real pouch exactly.', 'Harold keeps his mouth closed until he takes the softgels.', 'Only Harold\'s own two hands are ever in frame.'],
    sound: 'Morning, a quiet kitchen; a glass set down on wood. No music.',
    shots: [T(0, 2.5, `Wide shot of the sunny kitchen of image 6 the next morning: Harold sits at the table in his robe, the red Aurivita pouch and a glass of water in front of him`),
      T(2.5, 4.5, `Medium shot of the red Aurivita pouch standing on the table in the morning light, front label to camera, a glass of water beside it, exactly as image 2`),
      T(4.5, 7, `Close-up: Harold's open palm holding three small translucent ruby-red softgels that catch the light, exactly as image 1`),
      T(7, 9, `Medium shot: Harold puts the softgels in his mouth and drinks from the glass of water, eyes closed`)] }),
  C('s29', { kind: 'montage', scene: 'Scene 10 · Day 14', beats: ['B29'], dur: 8, loc: 'bedroom', look: 'look2', images: ['cast_harold70', 'look_harold_2', 'cast_mother60', 'set_bedroom'],
    summary: 'DAY 14: Harold wakes rested; "You slept the whole night." "Yes."', guide: [SAME, FACE], sound: 'Early morning, a quiet bedroom; birds outside. No music.',
    shots: [T(0, 2.5, `Wide shot of the bedroom of image 4 in morning sun: Harold opens his eyes in bed, rested, and sits up; Mother sits on the edge of her side of the bed holding a mug`),
      T(2.5, 5, `Medium shot of Mother smiling at him`, 'B29.1', 'softly amazed'),
      T(5, 6.5, `Close-up of Harold, a small smile`, 'B29.2', 'content'),
      T(6.5, 8, `Medium wide shot of the two of them in the sun`)] }),
  C('s30', { kind: 'montage', scene: 'Scene 10 · Day 30', beats: ['B30'], dur: 7, loc: 'garden', look: 'look3', images: ['cast_harold70', 'look_harold_3', 'set_garden'],
    summary: 'DAY 30: Harold walks briskly through the garden at sunrise and rubs his warm hands.', guide: [`Nobody speaks; Harold's mouth stays closed.`, 'He wears a grey zip jacket over his plaid flannel.'], sound: 'Sunrise in a backyard garden; birdsong; footsteps on stone. No music.',
    shots: [T(0, 3, `Wide shot of the garden of image 3 at sunrise: Harold walks briskly along the stone path in a grey zip jacket, breathing easily`),
      T(3, 5, `Medium shot: he stops and rubs his hands together in the warm sun`),
      T(5, 7, `Close-up of Harold's face turned up to the light, calm`)] }),
  C('s31', { kind: 'montage', scene: 'Scene 10 · Day 60', beats: ['B31'], dur: 9, loc: 'clinic', look: 'look4', images: ['cast_nurse', 'cast_harold70', 'look_harold_4', 'set_clinic'],
    summary: 'DAY 60: the nurse checks his blood pressure: "Whatever you\'ve been doing, keep doing it." The monitor always faces away; no reading is shown.',
    guide: ['The monitor screen always faces away from the camera; no numbers in the picture.', 'Harold keeps his mouth closed.', SAME, FACE],
    sound: 'A quiet clinic room; the cuff hissing as it deflates. No music.',
    shots: [T(0, 2.5, `Wide shot of the clinic room of image 4: Harold, lighter and upright, sits on the exam table with a blood-pressure cuff on his arm; the nurse in maroon scrubs stands beside the monitor, its screen facing away from the camera`),
      T(2.5, 4, `Medium shot: the nurse reads the monitor, its screen facing away, then turns to Harold`),
      T(4, 7, `Close-up of the nurse with a warm smile`, 'B31.1', 'warm, impressed'),
      T(7, 9, `Close-up of Harold, eyes wet, nodding`)] }),
  C('s32', { scene: 'Scene 11 · "This is our family"', beats: ['B32'], dur: 18.5, loc: 'living_room_later', look: 'look4', images: ['hero_harold_party', 'cast_harold70', 'look_harold_4', 'cast_marcus27', 'cast_mother60', 'cast_kids_adult', 'set_living_room_later'],
    summary: 'Another birthday photo: Marcus stands off to the side; Harold apologises and pulls him into the center: "This is our family." The flash.',
    guide: ['Mother and the grown children smile but do not speak.', 'The room mirrors the first party: the same fireplace, warm light.', SAME, FACE],
    sound: 'Afternoon, a living room at a family birthday; soft chatter. No music.',
    shots: [T(0, 3, `Wide shot of another birthday party in the living room of image 7, years later: the family lines up in front of the fireplace for a photo, Mother and the two grown children in the center; Marcus stands off to the side by the window; Harold, lighter and upright in his light-blue shirt and navy cardigan, walks over to him`),
      T(3, 8, `Medium two-shot of Harold facing Marcus, eyes wet`, 'B32.1', 'quiet, ashamed'),
      T(8, 10, `Close-up of Marcus, gentle`, 'B32.2', 'gentle'),
      T(10, 12.5, `Close-up of Harold shaking his head`, 'B32.3', 'firm, grateful'),
      T(12.5, 16, `Medium wide shot: Harold puts his arm around Marcus and walks him into the center of the group`, 'B32.4', 'proud, to the whole room', true),
      T(16, 18.5, `Wide shot from the camera: the whole family smiles with Marcus in the center and Harold's arm around him; a bright camera flash`)] }),
  C('s33', { scene: 'Scene 11 · Dinner together', beats: ['B33'], dur: 5.5, loc: 'dining_room_family', look: 'look4', images: ['cast_harold70', 'look_harold_4', 'cast_marcus27', 'cast_mother60', 'cast_kids_adult', 'set_dining_room'],
    summary: `A warm family dinner at the same table as the bread scene: Marcus now sits at Harold's right hand, and Harold passes him the bread basket (a quiet echo of Scene 2).`, guide: ['Laughter, but no spoken lines; mouths closed except for smiling.'], sound: 'Warm dinner chatter and laughter, no words heard clearly. No music.',
    shots: [T(0, 2.5, `Wide shot of the warm family dinner at the long table of image 6 in the evening: everyone laughing, Marcus at Harold's right hand`),
      T(2.5, 5.5, `Medium shot: Harold passes the bread basket to Marcus, smiling`)] }),
  C('s34', { scene: 'Scene 11 · The portrait', beats: ['B34'], dur: 5, loc: 'portrait_wall', look: 'look4', images: ['special_portrait', 'cast_harold70', 'look_harold_4', 'cast_marcus27', 'set_living_room_later'],
    summary: 'Harold and Marcus hang the new framed family portrait on the wall.', guide: ['Nobody speaks.'], sound: 'Room tone. No music.',
    shots: [T(0, 3, `Wide shot of the living room: Harold and Marcus hang the framed family portrait of image 1 on the wall together`),
      T(3, 5, `Medium shot: they step back and look at it side by side, Harold's hand on Marcus's shoulder`)] }),
  C('s35', { scene: 'Scene 12 · VO: "He saved my heart"', beats: ['B35'], dur: 16, loc: 'portrait_wall', look: 'look4', images: ['special_portrait', 'cast_harold70', 'look_harold_4', 'set_living_room_later'],
    summary: 'Harold (V.O.) over Harold looking at the portrait: "I told a ten-year-old boy to step out of my family photo..."',
    guide: [`Harold is heard in voice-over only: his mouth stays closed on screen.`, 'Single continuous shot, slow push-in.'], sound: 'Morning, the quiet living room. No music.',
    shots: [T(0, 14, `Morning: Harold stands alone before the framed family portrait on the living-room wall, looking at Marcus in the photo, eyes wet; a medium shot that slowly moves in past his shoulder to the portrait`, 'B35.1', 'voice-over, low, reflective'),
      T(14, 16, `Hold on the portrait`)] }),
  C('s36', { kind: 'product', scene: 'Scene 12 · VO: his morning softgels', beats: ['B36', 'B37'], dur: 15.5, loc: 'kitchen_morning', look: 'look4', product: true, images: ['product_pouch_kitchen', 'product_softgels_palm', 'cast_harold70', 'look_harold_4', 'set_kitchen', 'product:1', 'product:5'],
    summary: 'Harold (V.O.) over his new morning routine, one continuous voice-over: the pouch turned to the camera ("Cayenne pepper, slow-extracted and kept in oil, never dried..."), then three softgels tipped into his palm and taken with water ("...Three softgels every morning, alongside my pills.").',
    guide: [`Voice-over only; Harold's lips do not move.`, 'The pouch label faces the camera and matches the real pouch exactly.', 'Exactly three ruby-red softgels; never amber.', `Only Harold's own two hands are ever in frame: his left hand holds the pouch, his right palm is open; never a third hand and never a pouch without a hand holding it.`],
    sound: 'Morning kitchen; quiet. No music.',
    shots: [T(0, 2.5, `Wide shot of the sunny kitchen in the morning: Harold, lighter and upright, sits at the table with the red Aurivita pouch, a glass of water and a plastic pill organiser`),
      T(2.5, 8, `Medium close shot: Harold's hand turns the red Aurivita pouch so the front label faces the camera, exactly as image 1; the camera holds on the pouch`, 'B36.1', 'voice-over, plain'),
      T(8, 13.5, `Close-up: Harold's left hand holds the open pouch and tips three translucent ruby-red softgels into his open right palm, exactly as image 2; only these two hands in frame`, 'B37.1', 'voice-over, plain'),
      T(13.5, 15.5, `Medium shot: Harold takes the softgels with a glass of water, calm`)] }),
  C('s37', { kind: 'offer', scene: 'Scene 12 · The offer on the porch', beats: ['B38'], dur: 26.5, loc: 'porch', look: 'look4', product: true, images: ['offer_marcus_porch', 'cast_marcus27', 'cast_harold70', 'look_harold_4', 'set_porch', 'product:2', 'product:1'],
    summary: 'Marcus steps onto the porch holding the pouch and gives the offer into the lens (limited sale, 120 days, send it back); Harold joins him.',
    guide: [`Marcus looks into the lens for this clip only (the deliberate late address).`, 'Harold keeps his mouth closed.', `The pouch is held in Marcus's right hand at chest height, label to camera, its real size.`, SAME],
    sound: 'Morning on a quiet suburban porch; birds. No music.',
    shots: [T(0, 2.5, `Wide shot of the front porch of image 5 in the morning: Marcus steps out of the front door holding the red Aurivita pouch in his right hand, exactly as image 1`),
      T(2.5, 24, `Medium shot of Marcus at the top of the steps, holding the pouch at chest height with the label to camera, speaking warmly into the lens; at "Take care of your heart" Harold steps out behind him and rests a hand on his shoulder, smiling`, 'B38.1', 'warm, direct, unhurried', true),
      T(24, 26.5, `Medium wide shot: Marcus and Harold stand together on the porch, the pouch label to camera; hold`)] }),
  C('s38', { kind: 'offer', scene: 'End card', beats: ['B39'], dur: 4, loc: 'end_card', product: true, images: ['product_endcard', 'product:1', 'product:4'],
    summary: 'END CARD, made only from the real product photos: the pouch and five softgels on a plain wooden surface. No text is added.',
    guide: ['Nobody in frame.', 'Only the real pouch and softgels are in frame.'], sound: 'Room tone only. No music.',
    shots: [T(0, 4, `The red Aurivita pouch stands on a plain warm wooden tabletop exactly as image 1, five ruby-red softgels in front catching the light; very slow push-in`)] }),
];

// ================================================================== FACE CLOSE-UPS (HappyWan copies faces best from these)
// One tight, front-lit face still per character per age, made from that age's cast still, with real skin detail.
// Every clip that shows the character carries it right after the cast still.
const castById = Object.fromEntries(cast.map(c => [c.id, c]));
const FACE_OF = {};
const facePrompt = (who, about) => `Image 1 is ${who}. A close-up portrait of the same person as image 1: ${about}. The exact same face, eyes, hair and skin tone as image 1. The face fills the frame from chin to forehead, front-lit by soft window light, eyes open and sharp, looking straight into the lens, a calm neutral expression, natural bare skin with visible pores, fine lines and natural colour variation. A plain, softly blurred warm background.`;
const FACE_CHECK = 'The same face as image 1 at the same age; a tight close-up from chin to forehead; sharp open eyes looking into the lens; real skin texture with pores; front-lit; nobody else in frame.';
const PAIRS = {
  kids_child: [['son', 'Harold\'s son at 12', 'the 12-year-old white American boy from image 1 with red hair and freckles, alone'], ['daughter', 'Harold\'s daughter at 8', 'the 8-year-old white American girl from image 1 with straight platinum-blonde hair, alone']],
  kids_teen: [['son', 'Harold\'s son at 18', 'the 18-year-old white American young man from image 1 with red hair and freckles, alone'], ['daughter', 'Harold\'s daughter at 14', 'the 14-year-old white American girl from image 1 with straight platinum-blonde hair, alone']],
  kids_adult: [['son', 'Harold\'s son at 30', 'the white American man of about 30 from image 1 with red hair, freckles and a short red beard, alone'], ['daughter', 'Harold\'s daughter at 26', 'the white American woman of about 26 from image 1 with straight platinum-blonde hair, alone']],
};
for (const c of cast) {
  if (PAIRS[c.id]) {
    FACE_OF[c.id] = PAIRS[c.id].map(([k, label, about]) => {
      const id = `face_${c.id}_${k}`;
      stills.push(S(id, 'face', c.id, `a close-up of ${label}'s face`, facePrompt('one of Harold\'s children', about), [`cast_${c.id}`], FACE_CHECK));
      return id;
    });
  } else {
    const id = `face_${c.id}`;
    stills.push(S(id, 'face', c.id, `a close-up of ${c.name}'s face at ${c.age}`, facePrompt(c.name, c.look), [`cast_${c.id}`], FACE_CHECK));
    FACE_OF[c.id] = [id];
  }
}
const stillById = Object.fromEntries(stills.map(s => [s.id, s]));

// ================================================================== HAPPYWAN-LENGTH CLIPS
// HappyWan makes clips up to 45 s, so a continuous scene in one place becomes one clip. The shots keep their timing
// (offset into the merged clip); "image N" in a shot is renumbered to the merged clip's own picture list.
const renumber = (text, from, to) => String(text).replace(/\bimage (\d+)\b/g, (m, n) => { const id = from[Number(n) - 1]; const k = to.indexOf(id); return k < 0 ? m : `image ${k + 1}`; });
const PART = Object.fromEntries(parts.map(c => [c.id, c]));
const M = (id, ids, o = {}) => {
  const ps = ids.map(x => PART[x]);
  let images = [...new Set(ps.flatMap(p => p.images))];
  // every person's face close-up rides right after their cast still
  const withFaces = []; for (const im of images) { withFaces.push(im); const st = stillById[im]; if (st?.kind === 'cast') withFaces.push(...(FACE_OF[st.cast_id] || [])); }
  images = [...new Set(withFaces)];
  let t = 0; const shots = [];
  for (const p of ps) { for (const s of p.shots) shots.push({ ...s, start: s.start + t, end: s.end + t, action: renumber(s.action, p.images, images) }); t += p.duration; }
  let guidelines = o.guide || [...new Set(ps.flatMap(p => p.guidelines))];
  if (o.drop) guidelines = guidelines.filter(g => !o.drop.some(re => re.test(g)));
  return { ...ps[0], id, scene: o.scene || ps[0].scene, beats: ps.flatMap(p => p.beats), duration: t, images, shots, guidelines: [...guidelines],
    summary: o.summary || ps.map(p => p.summary).join(' '), sound: o.sound || ps[0].sound, product: ps.some(p => p.product), lead_look: ps.map(p => p.lead_look).find(Boolean) || '', merged: ids.length > 1 ? ids : undefined };
};
const clips = [
  M('s01', ['s01']),
  M('s02', ['s02', 's03'], { scene: 'Hook 2 · You take it', guide: ['The opening wide shot is short and close enough to read every face.', 'The compact camera and the viewfinder show no numbers, letters or icons.', 'Marcus does not cry.', 'Nobody speaks during the viewfinder shot and the flash.', SAME, FACE] }),
  M('s03', ['s04']),
  M('s04', ['s05']),
  M('s05', ['s06', 's07'], { scene: 'Scene 3 · The collapse and the call', guide: ['The scene opens on the couple eating dinner alone before anything happens.', 'The glass never shatters: it leaves the frame, then we see the stain already spread and the glass on its side.', 'Harold never speaks in this clip; on the rug his eyes are squeezed shut.', 'The phone screen faces away from the camera.', 'Harold is heavy, not pregnant-looking.', SAME] }),
  M('s06', ['s08w', 's08', 's09', 's10', 's11', 's12'], { scene: 'Scene 4 · The call',
    summary: 'The phone call: Mother alone in the night hospital waiting room calls; Marcus\'s phone rings at his drafting table and he picks up; his father almost had a heart attack; "He never treated me like a son"; "Please, Marcus. Please, just come."; "I\'m coming. For you."',
    sound: 'Night. Mother\'s shots: a hospital waiting room with rain on the windows. Marcus\'s shots: a quiet city apartment with distant traffic. His phone buzzes once. No music.',
    guide: ['Each shot shows one place only: Mother is always alone in the hospital waiting room (rows of chairs, ceiling lights, rain on the windows), Marcus always alone at his drafting table in his apartment; they are never in the same shot.', 'Every phone screen faces away from the camera.', 'Her tears well but do not run down her cheeks.', SAME, FACE] }),
  M('s07', ['s13']),
  M('s08', ['s14']),
  M('s09', ['s15']),
  M('s10', ['s16', 's17'], { scene: 'Scene 7 · Nigeria: "My son!"' }),
  M('s11', ['s18', 's19'], { scene: 'Scene 7 · Over tea', drop: [/The Nigerian Mother listens/] }),
  M('s12', ['s20', 's21'], { scene: 'Scene 8 · The cellar: "The pipes get stiff"', guide: ['Faces lit by the lantern from the front; never a silhouette.', 'The oil is deep red-amber; the peppers are whole and red.', 'The Father carries only the lantern, then hangs it on a hook; his hands hold nothing else in this clip: no spoon, ladle, pepper, bottle or jar.', 'During the Father\'s long explanation Marcus listens with his mouth closed.', SAME, FACE] }),
  M('s13', ['s22']),
  M('s14', ['s23']),
  M('s15', ['s24', 's25'], { scene: 'Scene 8 · The jar and "What you do now is yours"', guide: ['The small jar is plain clear glass with a metal lid and no label.', 'The slip of paper is always seen from the back; no writing ever shows.', 'The Father says his last line once, in order, every word clear: "It is made the same way. In oil, never dried." comes first.', 'During the Father\'s last words Marcus keeps his mouth closed.', SAME, FACE] }),
  M('s16', ['s26', 's27'], { scene: 'Scene 9 · The gift' }),
  M('s17', ['s28']),
  M('s18', ['s29']),
  M('s19', ['s30']),
  M('s20', ['s31']),
  M('s21', ['s32', 's33'], { scene: 'Scene 11 · "This is our family"', sound: 'Afternoon, a family birthday at home: soft chatter, then warm dinner laughter. No music.', guide: ['Mother and the grown children smile but do not speak; at dinner nobody speaks a line, only laughter.', 'The room mirrors the first party: the same fireplace, warm light.', SAME, FACE] }),
  M('s22', ['s34', 's35'], { scene: 'Scene 11 · The portrait', guide: ['Nobody speaks on screen; Harold is heard in voice-over only and his mouth stays closed.', 'The voice-over shot is one continuous slow push-in.'] }),
  M('s23', ['s36']),
  M('s24', ['s37']),
  M('s25', ['s38']),
];
for (const c of clips) c.keep_beats = true; // hand-planned silent shots (wides, pauses, actions) are kept by the timing check

// the people in each clip, so every prompt states who is who by ethnicity and keeps non-speakers' mouths closed
const lines = lineIndex(script);
for (const c of clips) {
  c.line_ids = beats.filter(b => c.beats.includes(b.id)).flatMap(b => b.lines.map(l => l.id));
  const people = [...new Set(c.images.map(id => stillById[id]?.cast_id).filter(Boolean))];
  const eth = people.map(id => `${castById[id].name}${/\d/.test(String(castById[id].age)) ? ` (${castById[id].age})` : ''} is ${castById[id].ethnicity}`);
  if (eth.length) c.guidelines.unshift(`Cast: ${eth.join('; ')}.`);
  const speakers = new Set(c.line_ids.filter(id => !lines[id].voiceover).map(id => lines[id].speaker));
  const silent = people.filter(id => !speakers.has(id) && !/^kids/.test(id)).map(id => castById[id].name);
  if (silent.length && !c.guidelines.some(g => /mouth/.test(g))) c.guidelines.push(`${[...new Set(silent)].join(' and ')} ${silent.length > 1 ? 'keep their mouths' : 'keeps his or her mouth'} closed.`);
  c.guidelines.push('Faces sit in the upper half of the vertical frame.');
}

// ================================================================== VOICE SOURCES (calm first lines, sampled after wave 1)
const voice_sources = [
  { speaker: 'harold40', clip: 's01', reason: 'His first lines: low, cold and calm in the main Hook 1 opening.' },
  { speaker: 'mother40', clip: 's01', reason: 'Her first line, quiet and hurt, in the same opening.' },
  { speaker: 'marcus10', clip: 's02', reason: 'His first line, small and calm ("But I want to be in it.").' },
  { speaker: 'marcus16', clip: 's04', reason: 'His only line, quiet and polite.' },
  { speaker: 'doctor', clip: 's07', reason: 'His only scene, flat and even.' },
  { speaker: 'harold70', clip: 's07', reason: 'His first lines as an old man, weary but calm ("Six years." / "My brother took those same pills.").' },
  { speaker: 'mother60', clip: 's08', reason: 'Her longest calm line; her earlier lines (the collapse, the phone call) are panicked or tearful.' },
  { speaker: 'marcus27', clip: 's08', reason: 'Plain, calm questions at the kitchen table; generated before the phone call so every clip shares his voice.' },
  { speaker: 'bio_father', clip: 's11', reason: 'His first calm lines over tea ("Seventeen years we wrote.").' },
  { speaker: 'bio_mother', clip: 's11', reason: 'Her calm question over tea; her yard lines are crying, so the yard clip waits for this sample.' },
  { speaker: 'nurse', clip: 's20', reason: 'Her only line.' },
];

// ================================================================== CARDS THE EDITOR ADDS, ADS, DECISIONS, NOTES
const cards = []; // v2: NO text at all (user, 2026-12-11): no note line, no DAY cards, no 126/80, no end-card offer
const body = clips.filter(c => !c.hook_id).map(c => c.id);
const ads = [
  { id: 'A', label: 'Hook 1, "Out of the photo"', hook: 'H1', clips: ['s01', ...body] },
  { id: 'B', label: 'Hook 2, "You take it"', hook: 'H2', clips: ['s02', ...body] },
  { id: 'C', label: 'Hook 3, "A guest in this house"', hook: 'H3', clips: ['s03', ...body] },
];
const decisions = [
  { id: 'script-verbatim', title: 'The script is made exactly as written', detail: 'Answered: the original script is never changed. Every line, name and product word is spoken word for word, including "Dark amber, no burn"; the pictures still show the real softgels from the product photos.', status: 'answered' },
  { id: 'pronounce', title: '"Aurivita" is said aw-ree-VEE-tah', detail: 'Answered: confirmed. A pronunciation note rides on every clip that says it.', status: 'answered' },
  { id: 'captions', title: 'No text and no captions anywhere', detail: 'Answered (user, 2026-12-11): no captions from the video model or this app, no text cards, no written words in any shot; the note stays folded, the monitor faces away, the letters show no writing. Only the pouch label shows words. Captions are made later with OnCue.', status: 'answered' },
  { id: 'no-ref-video', title: 'No reference video is sent', detail: 'Answered (user, 2026-12-11): in v1 HappyWan copied the reference ad\'s actors (Marcus and the mother became the reference actors) and its close-up shot list. v2 sends only our stills and voices.', status: 'answered' },
  { id: 'coverage', title: 'Every scene opens wide, then medium, then close', detail: 'Answered (user, 2026-12-11): each scene opens on a silent wide shot of the whole place and everyone in it, then medium shots, then close-ups; the collapse, the phone call and the letters get establishing beats and pauses before the main action.', status: 'answered' },
  { id: 'long-clips', title: 'One clip per continuous scene, up to 45 s', detail: 'HappyWan makes clips up to 45 s, so each continuous scene in one place is one clip: 25 clips instead of 38, with fewer cuts between takes and voices kept steady inside a scene. The phone call is one clip that cuts between the two places.', status: 'planned' },
  { id: 'face-stills', title: 'A face close-up for every character', detail: 'Besides the medium shot, every character at every age has a tight, front-lit face close-up with real skin detail (17 stills), and every clip that shows them carries both, because HappyWan copies faces best from close references.', status: 'planned' },
  { id: 'back-home', title: 'Optional "BACK HOME" card', detail: 'The reference ads put a "BACK HOME" card before the return; the script only says "Back in America", so no card is planned. Say if you want one at the start of s16.', status: 'optional' },
  { id: 'vo-split', title: 'Harold\'s voice-over runs over two clips', detail: 'The voice-over is split once, where the picture moves from the portrait (s22) to the kitchen (s23, the pouch and the softgels in one continuous shot list); no word changes.', status: 'planned' },
  { id: 'end-card', title: 'The end card is made only from the real product photos', detail: 'Night Wing lesson: the end card shows the real pouch and softgels and nothing else; no text is added (v2). It is not set on the porch, so no extra props or plants can appear.', status: 'planned' },
  { id: 'bread-echo', title: 'The last dinner echoes the bread scene', detail: 'In "share a warm dinner" Harold passes Marcus the bread basket, a quiet callback to Scene 2. A planner choice; easy to drop.', status: 'optional' },
  { id: 'music', title: 'No music in the clips', detail: 'House rule from Tavio: clips are generated with no score or effects; the reference ads use a soft score, so add one in the edit if wanted.', status: 'planned' },
  { id: 'claims', title: 'Health claims stay as written', detail: 'Answered: the client\'s team owns the claims and sends revisions if anything must change.', status: 'answered' },
  { id: 'children', title: 'Children on screen', detail: 'Marcus at 10 and Harold\'s two children appear in the hooks, as the script needs; their scenes stay emotional but gentle.', status: 'planned' },
  { id: 'still-prompts', title: 'Still prompts use the Ad Factory full style block', detail: 'Answered: every reference still ends with the house STYLE_STILL block (lens, light, grade, skin), as the Tavio Ad Factory writes them.', status: 'answered' },
  { id: 'son-name', title: 'The son is Marcus, as the script names him', detail: 'Answered: Marcus everywhere, as in the cast list and every line.', status: 'answered' },
];
const notes = [
  'v2 (2026-12-11, the user\'s review of v1): no reference video, every scene opens wide then medium then close, establishing beats before the main action (the collapse, the phone call), a pause and the walk to the drawer before the letters, the bread scene in the script\'s order (ask, basket, then laughter), no props the script does not name, no text anywhere.',
  'Assembly: Ad A = s01 + s04-s24; Ad B = s02 + s04-s24; Ad C = s03 + s04-s24. Never two hooks in one ad.',
  'HappyWan makes clips up to 45 s, so every continuous scene in one place is one clip (the longest: the tea at Marcus\'s birth parents\' house, 42 s); the kitchen talk and the letters are two clips because together they run past 45 s. Clips are cut only where the place or the time changes.',
  'Each hook is one clip (21, 22 and 20 s), each opening on a short wide shot close enough to read the faces.',
  'The DAY 14 / 30 / 60 montage stays short (5 to 7 s a day, as in Reference 3) instead of the 15 s weekly clips of transformation ads, because the script gives each day only one or two lines. Each day is its own clip because each is a different place and a different body look.',
  'Clips under 10 s: the next-morning softgels (s17), the three montage days (s18-s20) and the end card (s25), each its own place or time.',
  '1:1 rewrite of Reference 3 (the aged-black-garlic drama): the same story beats, places and order. Reference 3\'s people, product and words are never copied; every face is an original fictional person described in words.',
  'Every age is its own reference still: Harold at 46 and 74, Mother at 42 and 66, Marcus at 10, 16 and 27, Harold\'s children at three ages. Continuity markers carry across ages: Marcus\'s mole under his left eye; Harold\'s scar through his left eyebrow and pale blue eyes; Mother\'s freckles and silver chain. Each older still is made from the younger one.',
  'Harold\'s 60 days are four chained body stills (look 1 -> 4), each made from the one before; he stays a heavy older man, never slim, never pregnant-looking.',
  'Physical moments: the wine glass never shatters (his hand opens, then the stain is already on the cloth), the drawer is already open, the hug is one simple embrace, the Father ladles the oil into the jar only when the script says so, and inside each clip the actions happen one after another, each in its own timed shot.',
  'Every character has two references in every clip they appear in: the medium-shot cast still and a face close-up with real skin detail (17 face stills), so HappyWan keeps faces exact.',
  'The mechanism is told on camera by the Nigerian Father in the cellar, beside the opened pot, hands empty (no spoon, pepper or bottle); each long explanation is one shot that moves slowly from a medium shot in to a close-up (s12, s13, s14, s15).',
  'The phone call is one 32 s clip (s06): first a wide shot of Mother alone in the hospital waiting room and her calling, then Marcus\'s phone ringing in his apartment and him picking up, then the talk; each shot names its place and the two are never in the same shot.',
  'The product first appears at s17 as Harold\'s new morning habit; it is only shown to camera in the voice-over clip (s23) and the porch offer (s24).',
  'Voices: the 11 voice samples are kept from v1 (cut from its calm lines), so every clip gets its speakers\' samples from the start and all 25 clips are sent together.',
  'Stills: the 63 reference stills are kept from v1 (the same files), so faces, rooms and the product do not change.',
  'Estimated length: about 9:40 of generated clips per ad (Hook 1 + body), about 8:30-9:00 after the edit trims the gaps between lines; the planned silent shots stay whole.',
];
const slots = { world: 'A white American suburban family home (two birthday parties, a dining room, a kitchen) and a rural Nigerian village home with a lantern-lit cellar of clay pots.', wound: 'Harold tells his 10-year-old adopted son to step out of the family photo / take the photo / that he is a guest in the house.', mocker: 'Harold himself, the father.', transformed_peer: 'Marcus\'s Nigerian birth father, 60, who has never had a heart problem.', analogy: 'The pipes get stiff and narrow; in America they just treat the number.', renamed_problem: 'The walls stop making the signal that opens them; the number keeps coming back.', proof_object: 'The blood-pressure reading (126/80) and the family photo.', climax: '"This is our family." Harold pulls Marcus into the center of the next family photo.' };
const logline = 'A father who told his adopted Nigerian-born son to step out of the family photo lands in hospital years later with blood pressure the pills cannot hold; the son finds the letters his birth parents sent for seventeen years, flies to Nigeria, and comes back with cayenne kept in oil, and a place in the next family photo.';

// ================================================================== BUILD + CHECK (Ad Factory's own deterministic checks)
const project0 = getProject(ID);
const project = project0 || { id: ID, createdAt: Date.now(), log: [], usage: { input: 0, output: 0, calls: 0 }, scenes: [], output: null };
const photos = productPhotos(project, script);
const plan = { clips: JSON.parse(JSON.stringify(clips)), stills, voice_sources, mechanism_style: '', notes: [...notes], decisions, cards, ads, logline, slots,
  scenes: [...new Set(clips.map(c => c.scene.split(' · ')[0]))] };
for (const c of plan.clips) c.voices = [...new Set(c.line_ids.map(id => lines[id].speaker))];
const before = Object.fromEntries(plan.clips.map(c => [c.id, c.duration]));
finalizePlan(plan, lines, photos);
// When the Ad Factory's checks change a clip's length (no paid dead air / enough time for the words), the time comes
// out of the silent shots first (each keeps at least 1 s) and the spoken shots keep theirs; extra time goes to the
// spoken shots.
const fitShots = (c, from) => {
  const d = c.shots.map(s => s.end - s.start);
  let diff = c.duration - from;
  const silent = d.map((_, i) => i).filter(i => !c.shots[i].line_id);
  const spoken = d.map((_, i) => i).filter(i => c.shots[i].line_id);
  if (diff < 0) {
    const spare = silent.reduce((a, i) => a + Math.max(0, d[i] - 1), 0);
    const take = Math.min(spare, -diff);
    if (spare > 0) for (const i of silent) d[i] -= Math.max(0, d[i] - 1) * (take / spare);
    diff += take;
  }
  if (Math.abs(diff) > 0.01) {
    const use = spoken.length ? spoken : d.map((_, i) => i);
    const tot = use.reduce((a, i) => a + d[i], 0);
    for (const i of use) d[i] += diff * (d[i] / tot);
  }
  let t = 0;
  c.shots = c.shots.map((s, i) => { const a = Math.round(t * 10) / 10; t += d[i]; return { ...s, start: a, end: Math.round(t * 10) / 10 }; });
};
for (const c of plan.clips) { // keep the storyboard's timings when a check moved a clip's length
  if (before[c.id] !== c.duration) { console.warn(`check: ${c.id} from ${before[c.id]} s to ${c.duration} s by the Ad Factory's timing checks (silent shots shortened first)`); fitShots(c, before[c.id]); }
  c.shots[c.shots.length - 1].end = c.duration;
}
// speaking speed after any re-timing: never above 3 words a second
for (const c of plan.clips) for (const s of c.shots) if (s.line_id) { const w = words(lines[s.line_id].text).length; const r = w / (s.end - s.start); if (r > 3.05) console.warn(`check: ${c.id} ${s.line_id} runs ${r.toFixed(2)} words a second (${w} words in ${(s.end - s.start).toFixed(1)} s)`); }
for (const c of plan.clips) if (c.images.length > MODELS.maxImages) console.warn(`check: ${c.id} has ${c.images.length} pictures (HappyWan plan limit ${MODELS.maxImages})`);
// every clip carries the set still of its place, and every image it names exists
for (const c of plan.clips) {
  const s = setOf[c.location]; if (s && stillById[s] && !c.images.includes(s)) console.warn(`check: ${c.id} (${c.location}) is missing its set still ${s}`);
  const lost = clips.find(x => x.id === c.id).images.filter(id => !c.images.includes(id)); if (lost.length) console.warn(`check: ${c.id} dropped images ${lost.join(', ')}`);
}
for (const s of stills) for (const r of s.refs) if (!String(r).startsWith('product:') && !stillById[r]) console.warn(`check: still ${s.id} refers to a missing still ${r}`);
const extra = plan.notes.filter(n => !notes.includes(n));
plan.notes = notes.concat(extra);

// price: Revana list price for HappyWan until the key is in Settings (the app re-quotes live on Approve)
const pps = MODELS.pricePerSecond['720p'];
const seconds = plan.clips.reduce((a, c) => a + c.duration, 0);
const video = Math.round(plan.clips.reduce((a, c) => a + pps * c.duration, 0) * 100) / 100;
const stillsUsd = 0; // the stills are made on Google Flow with Nano Banana 3 through FlowPilot: no Revana dollars
const buffer = Math.round(video * 0.10 * 100) / 100;
const mainSeconds = plan.clips.filter(c => !c.hook_id || c.hook_id === 'H1').reduce((a, c) => a + c.duration, 0);
const quote = { resolution: '720p', clips: plan.clips.length, seconds, mainSeconds, hooks: ['H1', 'H2', 'H3'], video, stills: stillsUsd, stillCount: stills.length, stillUsd: 0, stillProvider: MODELS.stillLabel, buffer, total: Math.round((video + stillsUsd + buffer) * 100) / 100, pricePerSecond: pps, model: MODELS.video, modelLabel: MODELS.videoLabel, listPrice: true, balance: null, quotedAt: Date.now(), note: 'Revana list price for HappyWan at 720p; the live quote replaces it once the Revana key is in Settings. The stills are made on Google Flow with Nano Banana 3 through FlowPilot, so they cost no Revana dollars. The finished ad runs 10-25% longer than the script timing, because the model needs pauses around lines.' };

// ost.json in the Ad Factory's own cache format, so the edit places the cards without an AI call
const raw = { notes: script.production_notes, beats: beats.map(b => ({ id: b.id, visual: b.visual, audio: b.audio_notes, guidelines: b.guidelines })) };
const sig = crypto.createHash('sha1').update(JSON.stringify(raw)).digest('hex').slice(0, 16);
const ost = { sig, items: cards.map(k => ({ beat_id: k.beat, text: k.text, style: k.style === 'handwritten' ? 'plain' : k.style, seconds: Math.max(1, Math.min(6, (() => { const [a, b] = k.at.replace(/\s*s$/, '').split('-').map(Number); return b - a; })())) })) };

write('script/script.json', script);
write('script/ost.json', ost);
write('reference/style.json', style);
write('plan/clips.json', plan);
write('plan/staging.json', staging);
write('plan/quote.json', quote);
fs.rmSync(path.join(FD, 'plan', 'product-block.json'), { force: true });

// the brief and the reference video
const upl = DIRS.uploads; const briefDest = path.join(upl, 'avwk4950-AV WK 49_50.docx');
let briefText = project.brief?.text || '';
if (fs.existsSync(path.join(SRC, 'AV WK 49_50.docx'))) { fs.copyFileSync(path.join(SRC, 'AV WK 49_50.docx'), briefDest); briefText = (await mammoth.extractRawText({ path: briefDest })).value; }
const refPath = path.join(DATA, 'library', 'aurivita-reference-3.mp4');
const now = Date.now();
Object.assign(project, {
  name: 'AV WK 49_50 v2', customTitle: 'AV WK 49_50 v2', status: 'ready',
  meta: { title: 'AV WK 49_50 v2', story: 'The Family Photo', product: 'Aurivita Cayenne Pepper', hook: script.beats[0].lines[0].text },
  brief: { filename: 'AV WK 49_50.docx', path: briefDest, kind: 'text', text: briefText, uploadedAt: project.brief?.uploadedAt || now },
  reference: fs.existsSync(refPath) ? { filename: 'Reference vidoes (3).mp4', path: refPath, uploadedAt: now, status: 'selected', frames: [], analysis: null } : project.reference,
  factory: { ...(project.factory || {}), status: 'awaiting_approval', approved: false, resolution: '720p', startedAt: project.factory?.startedAt || now, quote,
    stages: { 1: { status: 'done', note: `${beats.length} beats`, doneAt: now }, 2: { status: 'done', note: style.genre, doneAt: now }, 3: { status: 'done', note: `${plan.clips.length} clips · $${quote.total}`, doneAt: now } },
    reviews: project.factory?.reviews || {}, current: '' },
});
project.log = [...(project.log || []), { t: now, level: 'info', msg: `Planned by hand from the Tavio Ad Factory rules: ${beats.length} beats, ${script.beats.reduce((a, b) => a + b.lines.length, 0)} lines, ${plan.clips.length} clips (${seconds} s), ${stills.length} stills, ${voice_sources.length} voices. Quote $${quote.total} at 720p (list price). Waiting for the Revana and Claude keys, then Approve.` }].slice(-200);
saveProject(project);

const nWords = Object.values(lines).reduce((a, l) => a + words(l.text).length, 0);
console.log(`${project.name}: ${beats.length} beats, ${Object.keys(lines).length} lines (${nWords} words), ${plan.clips.length} clips, ${seconds} s (${Math.round(mainSeconds / 6) / 10} min main ad), ${stills.length} stills, ${voice_sources.length} voices`);
console.log(`quote: video $${video} + stills $${stillsUsd} + buffer $${buffer} = $${quote.total}`);
if (extra.length) console.log('checks:', extra.join('\n  '));
