// House sound rule for every drama ad (added 2026-12-01 at the team's request):
// no background music or score of any kind, and no invented sound effects. Seedance otherwise
// adds a score (scripts ask for one in most beats: "music", "score", "end sting") and a bubbling /
// gurgling liquid sound whenever fluid is on screen (3D mechanism shots with drops and glowing fluid).
// Briefs keep their music notes; they are filtered out here, when each clip's prompt is built.

const MUSIC = /\b(music\w*|musical|score|scored|soundtrack|underscore|sting|stings|swell\w*|riser|crescendo|piano|strings|violin\w*|cello|guitar|synth\w*|melod\w*|chord\w*|beat drop|bass drop|drum\w*|percussi\w*|jingle|hymn|choir|orchestra\w*|lullaby|tune|song|singing|hum(?:s|ming)? (?:a|the) tune|bgm|lo-?fi)\b/i;
const FX = /\b(bubbl\w*|gurgl\w*|fizz\w*|sizzl\w*|squelch\w*|gloop\w*|slosh\w*|burbl\w*|plink\w*|drip\w*|trickl\w*|liquid (?:sound|swirl|whoosh)|whoosh\w*|swoosh\w*|woosh\w*|shimmer(?:ing)? (?:sound|tone)|chime\w*|glassy|twinkl\w*|sparkle sound|magical? sound|sub-?bass|drone(?!\s*(?:shot|view|footage|camera|angle))|thrum\w*|heartbeat|pulse sound|sound design|sfx|riser|impact hit|boom)\b/i;

/** The sentence every clip prompt carries. */
export const SOUND_LINE = 'No music of any kind: no background music, score, soundtrack, musical sting, chimes or swells. No added sound effects: no bubbling, gurgling, fizzing, dripping or liquid sounds, no whooshes, hums or drones. The only sounds are the spoken lines and the quiet natural sound of the real place.';
/** For 3D / macro / mechanism shots: nothing real makes a sound there. */
export const SOUND_LINE_3D = 'Sound: only the spoken voice-over over near silence; the animation itself makes no sound at all (no bubbling, fluid, glow, pulse or whoosh sounds).';
/** For Claude when it writes the shot list. */
export const SOUND_RULE = ' SOUND RULE (always, whatever the script says): never ask for music, a score, stings, swells, chimes, drones, hums, whooshes or any liquid / bubbling / gurgling / dripping sound, and never mention them in shot actions. The sound line names only the time, the place and its quiet natural room tone, then "No music."';

// shot actions are visual: only clearly-audio words count there ("apron strings", "drone shot" stay)
const ACTION_SOUND = /\b(music\w*|musical|score swells?|soundtrack|underscore|sting|stings|swell(?:s|ing)? (?:of|up|in)|riser|crescendo|chime\w*|whoosh\w*|swoosh\w*|(?:bubbling|gurgling|fizzing|dripping|liquid|fluid) (?:sound|noise)s?|gurgl\w*|squelch\w*|sound effects?|sfx)\b/i;

const sentences = (s) => String(s || '').split(/(?<=[.;!?])\s+|\s*\|\s*/).map(x => x.trim()).filter(Boolean);
const bad = (x) => MUSIC.test(x) || FX.test(x);

/** Script beat audio notes with the music / effect cues taken out (kept: dialogue and place notes). */
export function scrubAudioNotes(s) {
  return sentences(s).filter(x => !bad(x) || /\bno music\b/i.test(x) && !FX.test(x)).join(' ');
}

/** The clip's sound line: only time, place and quiet room tone, always ending in the no-music rule. */
export function scrubSound(s) {
  const keep = sentences(s).filter(x => !bad(x) && !/^no (background )?music\.?$/i.test(x));
  return [...keep, 'No music.'].join(' ');
}

/** A shot action with clauses about music / effects removed ("...as the end sting rings out"). */
export function scrubAction(s) {
  const t = String(s || '');
  if (!ACTION_SOUND.test(t)) return t;
  const parts = t.split(/(?<=[.;])\s+|[,;]\s+(?=(?:as|while|with|and|under|over|the)\b)|\s+(?=(?:as|while|under|over) (?:the|a|an|soft|gentle|warm)\b)/i);
  const out = parts.filter(p => !ACTION_SOUND.test(p)).join(', ').replace(/([;,])\s*,/g, '$1').replace(/[,;]\s*$/, '').trim();
  return out || t.replace(new RegExp(ACTION_SOUND.source, 'gi'), '').replace(/\s+/g, ' ').trim();
}

export const isAnimated = (clip) => /mechanism/i.test(clip.kind || '') || /\b(3D|macro|render)\b/i.test(clip.summary || '');
