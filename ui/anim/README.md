# Homie animation library

Five hundred things for Homie to do: 251 dances, 127 ways of idling, 38 ways
of sleeping and 84 reactions to what people do. Plain script files, one
global (`Homie.anim`), no build step, no images.

It is built on the Homie that is already there. An animation here is a short
recipe that is turned, the first time it is played, into an ordinary
`sprites.js` animation, and the existing player and `drawPose()` draw it. So
it is the same character, the same parts and the same clock-based timing that
keeps screens in step, and anything that can play `idle` can play
`dance/moonwalk`.

Nothing here has been run on a real Car Thing. The numbers below were measured
on a desktop.

## Open it

Open `index.html` (the gallery) from a file or from any static server. Every
animation plays in a grid; filter by kind, genre, event, energy or a word;
click one to see it in an 800 by 480 box at the size the screensaver draws
him. The Picker box steps through what a seed would give, and "An hour of
party" lists a whole evening.

| File | What it is |
| --- | --- |
| `engine.js` | Turns recipes into `sprites.js` animations; props, overlays, whole-body turns. |
| `art.js` | The extra art: more poses for Dot's parts, props, effects, face-screen pictures. |
| `moves.js` | Named moves (bounce, sway, pump, clap ...) that recipes share. |
| `lib-dance.js`, `lib-idle.js`, `lib-sleep.js`, `lib-react.js` | The animations. |
| `picker.js` | Chooses what he does next; the screensaver's provider. |
| `check.js` | The check: structure, distinctness, picker, size. `node ui/anim/check.js` |
| `index.html`, `gallery.js`, `report.js` | The gallery, and the check's last report for it to show. |
| `parts.html` | Every part pose, prop and effect, drawn. The vocabulary for writing a new one. |
| `panel-test.html` | The real panel with the library plugged in (screensaver after five seconds). |

A panel loads the first eight files (about 300 KB), after `js/sprites.js`,
`js/characters.js` and `js/dance-styles.js`:

```html
<script src="anim/engine.js"></script>
<script src="anim/art.js"></script>
<script src="anim/moves.js"></script>
<script src="anim/lib-dance.js"></script>
<script src="anim/lib-idle.js"></script>
<script src="anim/lib-sleep.js"></script>
<script src="anim/lib-react.js"></script>
<script src="anim/picker.js"></script>
```

## Plugging it in

**The screensaver.** `js/screensaver.js` asks an animation provider what to
show each turn. One line, after the scripts above, makes this library the
provider:

```js
Homie.anim.install();                     // the screensaver's moves
Homie.anim.install({ reactions: true });  // and Homie's reactions to events, on every screen
```

`install()` calls `Homie.setAnimationProvider(Homie.anim.provider)`. With
`reactions: true` it also changes which animation each row of `REACTIONS` in
`js/homie.js` plays (the words, name tags and timings in that table are left
alone). `Homie.anim.uninstall()` puts both back. Nothing happens until
`install()` is called, so loading the files changes nothing by itself.

**Anything else.** Every animation is registered with the sprite engine under
its id, so the existing player plays it by name:

```js
player.play('idle/read-book', { epoch: 0 });
player.play('dance/moonwalk', { bpm: 104, epoch: songStartedAt });
player.play('react/added-confetti', { once: true, startAt: event.at });
```

To be told which one to play:

```js
var p = Homie.anim.pick({
  kind: 'dance',              // 'dance' | 'idle' | 'sleep'
  genres: track.genres,       // free text, often empty; or one family name
  tempo: state.bpm,           // or null
  energy: null,               // 0 calm to 4 wild; null lets the music decide
  seed: track.id,             // the same on every screen
  index: turn                 // which turn this is (see below)
});
// p.id, p.name, p.anim (ready for player.play), p.flip,
// p.startIndex, p.turns, p.endIndex: it holds until turn p.endIndex
```

Or, without counting turns yourself:

```js
var stepper = Homie.anim.picker({ seed: 'kitchen' });
var p = stepper.next({ kind: 'idle' });   // the same again, plus p.durationMs
```

And for an event:

```js
var r = Homie.anim.reaction('added', { seed: event.at });   // r.id, r.anim, r.flip
```

## How the picker works

Time is cut into **turns**, the screensaver's turns: 16 beats while music
plays, 12 seconds when it is quiet. `Homie.anim.turnMs(kind, tempo)` gives the
length. Every dance loops in 1, 2, 4, 8 or 16 beats and every idle and sleep
loop divides 12 seconds, so an animation always starts at its beginning.

- **What suits the moment.** Each animation gets a weight from the genre
  family (worked out from the genre text by the table in
  `js/dance-styles.js`), the tempo range it suits and how close its energy is
  to what is wanted. A weight of nothing rules it out.
- **When nothing is known**, which is the usual case with streaming services:
  no genre means the dances tagged `pop` or `any`, with now and then one
  borrowed from another family and never a holiday, kids or classical one
  (about 140 dances can come up); no tempo means the engine's default of 110 and a middling
  energy.
- **Dealing.** Turns are grouped into blocks (24 for dances, 20 otherwise).
  For each block the suitable animations are shuffled, better matches more
  likely to come early, and dealt out one after another. Nothing repeats
  inside a block, and the picks that end one block are kept out of the start
  of the next, so nothing repeats across the join either.
- **Deterministic.** There is no `Math.random`. The shuffle is worked out
  from `seed`, the block number and each animation's id, so the same numbers
  give the same answer on every screen, and a screen that joins in the middle
  lands on the same animation as the rest. For dances use the track id as the
  seed and count turns from the start of the song; the screensaver does this.
- **When to move on.** The answer holds until `endIndex`. Almost every
  animation holds for one turn; a recipe can ask for more with `turns`.
- **Mirroring.** `flip` is true about half the time, except for animations
  with writing or a direction in them. It is extra variety and is not counted
  as a different animation.
- **A new song.** A new seed starts a new deal, so a song could open with the
  move the last one ended on. The provider is told what is on screen
  (`previous`) and takes the next in the deal instead. A screen that tunes in
  during that one slot has not seen the earlier song and shows the original
  pick until the slot ends; that is the one case where screens can differ.
- **Reactions** are chosen from the event's own pool by a seed every screen
  shares, never the same twice running. `skip` reactions are drawn going
  forward and mirrored for back.
- **Reduced motion.** The provider answers with the one plain animation for
  the mood, so the still frame does not change every turn.

## The formats

### An animation

```js
D('moonwalk', 'glides backwards across the floor', 2, [90, 130], 'pop', { ...recipe });
```

| Field | Meaning |
| --- | --- |
| id | `dance/moonwalk`: the kind and a short name. Stable; this is what is stored and played. |
| name | Plain English, lower case. |
| kind | `dance`, `idle`, `sleep` or `reaction`. |
| energy | 0 calm, 1 gentle, 2 lively, 3 energetic, 4 wild. |
| tempo | `[low, high]` beats a minute it suits, or `null` for any. Dances only. |
| tags | Genre families (`pop rock hip-hop electronic jazz classical country chill kids holiday`, or `any`), moods (any other word), and for a reaction the event, set by `R('added', ...)`. |

Each entry in `Homie.anim.list` (and `Homie.anim.byId[id]`) carries these plus
`genres`, `moods`, `event`, `loop`, `beat`, `ticks`, `beats`, `passMs` (one
pass at 110 beats a minute, or use `Homie.anim.passMs(entry, bpm)`), `turns`
and `anim`, the `sprites.js` animation itself.

### A recipe

A recipe is laid over itself in tracks, each a list of poses that loops at
its own length:

```js
{
  beat: true,            // set for you by D(); idle and sleep use ms (375 unless given)
  base:  { aL: 'low', aR: 'low' },      // under every tick
  body:  'moonwalk',                    // a move from moves.js, or a list of poses
  arms:  'pump*2 clap*2',               // moves one after another, repeated
  face:  'cool',
  fx:    'notesR',
  more:  [ ... ],  frames: [ ... ],     // two more tracks, laid on last
  len: 16, turns: 2, noflip: true       // optional
}
```

A pose is a `sprites.js` pose (`legs`, `armL`, `armR`, `eyes`, `mouth`,
`light`, `y`, `hx`, `hy`, `x`, `jump`, `fx`, and `t` to hold it) with a few
additions. `aL`, `aR`, `e` and `m` are short for `armL`, `armR`, `eyes` and
`mouth`.

| Field | Meaning |
| --- | --- |
| `L`, `R` | Something in his left or right hand: `'maraca'` or `['maraca', dx, dy, flip]`. It follows the hand whatever the arm does. |
| `B` | Something held in both hands in front of him: `'book'`, `'guitar'`. |
| `hat` | Something on his head. `0` takes it off for a pose. |
| `face` | A picture on his face screen in place of eyes and mouth: `'eq1'`, `'heart'`, `'hi'`. |
| `eyeR` | A different right eye: `{ e: 'open', eyeR: 'blink' }` is a wink. |
| `at` | Glyphs that move with him: `[glyph, x, y, flip, anchor]`, anchor `'b'` body, `'h'` head, `'l'` legs (sideways and jumps), `'x'` sideways only. |
| `rot` | Quarter turns of the whole of him: 1 on his side, 2 upside down, 3 the other side. `rx`, `ry` nudge him; `rot: 4` with `ry` sinks him below the floor. |
| `hide` | He is not there (walked off, ducked into a box). |

`{ from: 'danceRock' }` in place of a recipe borrows an animation that is
already in `sprites.js`. Twenty-two of the ones that were there are in the
library this way (all but `listen` and `knob`).

### Parts and props (`art.js`, shown in `parts.html`)

- **Part poses** are grids in the `characters.js` format, added to Dot:
  arms `low high flex flexDn fwd mid hip face eyes none`, legs
  `wide kneeL kickL outL splay split dangle toes squat` (an `R` for each `L`),
  eyes `down half heart star ko dot angry sad`, mouths
  `yawn frown teeth tongue smirk oo tiny none`.
- **Props** are glyphs with a grip: `mug: { g: [0, 4], px: [...] }`. `g` is
  the pixel that sits on his hand (or on top of his head for a hat); `b` is
  where a two-handed one goes. The hand is found from the arm's own art.
- **Other glyphs** (furniture, things on the floor, effects) are placed by
  coordinates on the 40 by 40 grid with `fx` or `at`.
- Colours are palette keys. `k` is the character's own outline, so props sit
  in his world; the digits and capitals at the top of `art.js` are prop
  colours, added to every character's palette.
- `A.wearables([...])` names what is only costume and `A.ambient([...])` what
  is only atmosphere; the check leaves both out when it compares.

The extra part poses are drawn for Dot only. On another character each falls
back to the nearest pose it has (the table is in `art.js`), so everything
still plays but reads less well. `Homie.anim.setLook({ character, wear })`
says which character to build for and can put a hat on everything.

## Adding an animation

1. Look in `parts.html` for the poses and props you need; draw a new glyph in
   `art.js` if nothing fits.
2. Add a line to the right `lib-*.js`, using moves from `moves.js` where they
   fit and writing poses where they do not:

   ```js
   I('feed-ducks', 'feeds the ducks', 0, 'calm', { frames: scene(32, [
     { aR: 'out', R: 'cookie', e: 'right', fx: [['ducky', 32, 33]], t: 6 },
     { aR: 'flexDn', e: 'right', fx: [['ducky', 31, 33], ['dot1', 30, 30]], t: 4 },
     { aR: 'out', e: 'happy', fx: [['ducky', 32, 32], ['heart', 31, 22]] }
   ]) });
   ```

   `scene(32, [...])` holds the last pose for whatever is left of 32 ticks.
3. Run `node ui/anim/check.js --report` and open the gallery. The check says
   if it does not fit the timing, uses something that does not exist, or is
   too like one that is already there.

## The check, and the honest count

```bash
node ui/anim/check.js            # everything, printed
node ui/anim/check.js --report   # also writes report.js for the gallery
node ui/anim/check.js --list     # also lists the pairs nearest the line
```

**426 of the 500 are distinct** by the rule below (221 dances, 110 idle, 31
sleep, 64 reactions). That is short of five hundred, and the other 74 are
still in the library and still play: most are dances that differ in footwork
and rhythm (the running man against a two-step, a cha-cha against toe taps),
which is a real difference to watch but too small for this rule to count.

Every animation is drawn frame by frame by the real `drawPose()` and compared
with every other. Two count as the same unless one spends at least a fifth of
its time in frames the other never shows. A frame is new if at least 14 of its
pixels have nothing of the same sort within two pixels in any frame of the
other. Before comparing:

- colours are reduced to four sorts (outline, body, orange trim, everything
  else), so a recolour is not a difference;
- hats and everything else he only wears are left off, so a costume is not;
- notes, sparkles, Zs and other atmosphere are left off, so hearts instead of
  notes is not;
- frames are compared as sets weighted by time, so order, speed and where the
  loop starts are not;
- the comparison is repeated with one side mirrored, so a mirror image is not;
- a bounce or a sway of a pixel or two is not.

The check tests itself: mirrored, slowed and re-dressed copies of a sample
must come out the same as the originals, and they do. It also prints the
count under looser and stricter settings, because the number depends on where
the line is drawn: from 461 if a frame is new at 8 pixels to 366 at 22. The
gallery shows each animation's closest neighbour and can play the two side by
side; the ones the check calls duplicates are dimmed.

## Cost

| | |
| --- | --- |
| Served size | 306,769 bytes for the eight files a panel loads (74,820 gzipped; the hub does not compress today). |
| Drawing a frame | 0.04 ms on average on a desktop (0.08 ms for the slowest animation), measured with the Cost button in the gallery. It is the same `drawPose()` the panel uses today. |
| Frame rate | 2 to 6 frames a second, from timers, as before. Fast scenes use 187.5 ms ticks. |
| Building | A recipe is turned into frames once, when first played: 0.04 ms. The fourteen most recent are kept; the rest are rebuilt if they come round again. |
| Per frame | Nothing is allocated beyond what `sprites.js` already does. |

## Known limits

- Not tested on a Car Thing. Drawing cost there is unmeasured; it should
  scale with the existing dances, which draw the same way.
- Everything drawn over him is in front of him. Nothing can go behind, so
  there are no chairs or capes, and furniture is something he stands behind.
- The canvas is 40 by 40, so props are small and he cannot be far from the
  middle without leaving the screen (which some animations use on purpose).
- Whole-body turns are drawn once into a glyph for the character in use;
  switching character on a page that is already running needs
  `Homie.anim.setLook({ character })`.
- The animations borrowed from `sprites.js` keep their own lengths, so the
  original `idle` does not divide a twelve-second turn exactly.
