// Aurivita: everything that is specific to this brand lives here, so the pipeline (copied from the Tavio Ad Factory)
// stays the same and only reads its brand facts from one place.

export const BRAND = {
  name: 'Aurivita',
  app: 'Aurivita Ad Factory',
  product: 'Aurivita Cayenne Pepper',
  // how the brand name is said (spelled out in a pronunciation note whenever it is spoken; confirm with the brand)
  pronounce: { Aurivita: 'aw-ree-VEE-tah', cayenne: 'KY-en', Cayenne: 'KY-en', capsaicin: 'kap-SAY-sin', Capsaicin: 'kap-SAY-sin' },
};

// The only video model: HappyWan on Revana (Revana's catalog id is "happywan"; older jobs used the alias "wan-4-preview").
export const MODELS = {
  video: 'happywan',
  videoLabel: 'HappyWan (Wan 4)',
  videoAliases: ['happywan', 'wan-4-preview'],
  still: 'nano-banana-pro', stillLabel: 'Nano Banana 3 on Google Flow (FlowPilot)',
  replace: 'happywan', // replacement shots: a new still animated by the same model (image_to_video)
  pricePerSecond: { '480p': 0.037, '720p': 0.073, '1080p': 0.146 }, // Revana list price, 2026-12-10 (the live quote wins)
  stillUsd: 0.04,
  minClip: 4,
  maxClip: 45, // HappyWan accepts 4-45 s
  planMaxClip: 45, // we plan at most 40 s per clip (a single long line may need it); 8-30 s is the normal range
  // Revana refuses a HappyWan prompt over 20,000 characters (2026-12-12: "No route for wan-4-preview can take this input
  // (prompt longer than 20000 characters)"); keep a margin for the voice-sample lines added at generation
  maxPrompt: 20000,
  maxImages: 16, // HappyWan takes up to 50; 16 covers a cast still and a face close-up for every person in a scene
  maxVoices: 3,
  // Reference VIDEOS are off for every ad (user, 2026-12-11): HappyWan given the reference scene gave back the
  // reference's own actors (Marcus = the reference actor in 4 clips, the mother = the reference actress) and copied
  // its close-up shot list. The reference ad is used only as written shot ideas, never sent as a file.
  useRefVideo: false,
  // Text cards drawn by the edit (DAY 14, the note, 126/80, the offer line): OFF for every ad (user, 2026-12-11:
  // "Remove all the text and captions donot add any text or captions"). Captions come later from OnCue.
  textCards: false,
  // Default route for clips: 'rest' (api.revana.si/v1) or 'mcp' (Revana's MCP server, https://revana.si/api/mcp, same
  // key, same service and price; it takes only ONE voice sample per HappyWan clip, so multi-voice clips stay on REST).
  // 2026-12-11 speed test (user): the clips listed in project.factory.mcpClips go through the MCP, the rest through REST.
  videoRoute: 'rest',
};

/** The product, as every prompt and check must describe it (from the product photo and the 4 product videos). */
export const PRODUCT_FACTS = {
  name: 'Aurivita Cayenne Pepper',
  pouch: 'A small stand-up zip pouch about the size of a hand (about 15 cm wide and 21 cm tall) in deep crimson-red foil with a soft sheen and a faint lighter-red line drawing of chili peppers all over. Top left: a small white heart-and-leaf logo and the white wordmark "Aurivita". Across the middle: "Cayenne Pepper" in large bold condensed mustard-yellow letters on two lines. Below it a thin darker-red banner with one line of small white text, three short white benefit lines with small icons, a painted cluster of red chili peppers, cinnamon and ginger at the lower right, and a bottom row of four small white info blocks. A press-seal zip and two small tear notches at the top. The back is red with a white supplement-facts panel and a barcode.',
  softgels: 'Small glossy oval softgels, about the size of a fingertip (about 1.5 cm long), clear jewel-like ruby red, translucent, the red oil visible inside; they catch the light like red glass. Never dark amber, never brown, never opaque, never tablets or capsules with powder.',
  usage: 'Three softgels every morning with water, alongside the pills the doctor gave. The pouch is held upright in one hand with the front facing the camera; softgels are tipped into the open palm, three at a time.',
  never: 'Never a bottle or a jar of pills, never a different colour pouch, never a clear or white pouch, never dark amber or brown softgels, never invented text: the only words are the real pouch label ("Aurivita", "Cayenne Pepper") exactly as in the photos.',
};

export const PRODUCT_BLOCK = `PRODUCT: whenever the pouch or the softgels are on screen they are exactly the ${PRODUCT_FACTS.name} product in the reference images. The pouch: ${PRODUCT_FACTS.pouch} The softgels: ${PRODUCT_FACTS.softgels} ${PRODUCT_FACTS.never}`;

/** Kinds of product-sheet photo (which shot to attach for which kind of product moment). */
export const PRODUCT_KINDS = ['pouch_front', 'pouch_in_hand', 'pouch_on_table', 'pouch_back', 'softgels_in_palm', 'softgels_pinched', 'other'];

/** Words that put the product on screen in a shot description. */
export const PRODUCT_WORDS = /\b(aurivita|cayenne pepper pouch|the pouch|a pouch|his pouch|her pouch|softgels?|soft gels?)\b/i;

/** Which product-sheet shots best match a shot description (max 2). */
export const PRODUCT_PICK = [
  [/\b(palm|pour(s|ed|ing)? .*softgel|tips? .*softgel|three softgels|softgels? in (his|her) hand)\b/i, 'softgels_in_palm'],
  [/\b(pinch|between (his|her) fingers|holds? (one|a) softgel|close.?up on the softgel)\b/i, 'softgels_pinched'],
  [/\b(holds?|holding|shows?|showing|lifts?|hands? (him|her) the pouch|carries)\b.*\bpouch\b|\bpouch\b.*\b(in (his|her) hand|held)\b/i, 'pouch_in_hand'],
  [/\b(on the (table|counter|shelf|rail|porch)|still life|end card|stands? on)\b/i, 'pouch_on_table'],
  [/\b(label|front|logo)\b/i, 'pouch_front'],
];

/** Brand rules added to the Tavio lessons for every Aurivita ad. */
export const BRAND_RULES = [
  'The product is the red Aurivita Cayenne Pepper pouch and its translucent ruby-red softgels. Show the pouch label to camera only in product moments; in drama scenes it is a prop in the story world.',
  'Softgels are always ruby red and see-through, never dark amber or brown, whatever a script says.',
  'Every age of a character is its own cast still (for example Marcus at 10, 16 and 27); each age keeps the same continuity marker (Marcus: a small mole under his left eye).',
  'State every character\'s ethnicity in every prompt they appear in (the cast mixes white Americans, Nigerian-born and Nigerian characters, an East Asian doctor).',
  'The Nigerian parents speak English with a natural, light Nigerian accent; every other voice is American.',
  'No readable paper, screens or monitors: letters, the doctor\'s chart, the handwritten note and the blood-pressure monitor never show readable words or numbers. Nothing written is added in the edit either: no text cards and no words over the picture (the user, 2026-12-11); the spoken words are put on screen later with OnCue.',
  'No background music in any clip: the first and the last sentence of every video prompt say so (the user, 2026-12-11).',
];
