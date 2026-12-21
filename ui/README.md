# Homie panel UI (prototype)

The screens Homie runs on: the 800 by 480 panel, a phone, and a board for
TVs. Each one tunes in to a speaker, shows what is playing and what is up
next, and shows Homie himself, a little pixel-art robot who reacts to what
the music and the guests are doing. Plain HTML, CSS and JavaScript. No build
step, no framework, no web fonts, no image files.

Nothing here talks to a real music system yet. A mock hub with invented songs
feeds the screens so the look and feel can be settled first.

## Open it

Open `index.html` in a browser. Or serve the folder and visit it:

```bash
python3 -m http.server 8377 --bind 127.0.0.1
```

| Page | What it is |
| --- | --- |
| `index.html` | The demo: the 800 by 480 panel in a frame, with a second screen beside it (a guest's phone, another panel, or the board at 1280 by 720 or 1024 by 600) and controls for every screen, mood and guest action. Both screens react together when they are tuned in to the same speaker. |
| `characters.html` | The character takes side by side, idle and dancing, with every mood. |
| `panel.html` | The bare panel and nothing else. This is the page a device would load. It starts on the tune-in screen and remembers the speaker. |
| `phone.html` | The bare phone layout, portrait. `?name=Sam` sets whose phone it is. |
| `board.html` | The bare big-screen board, filling the window. `?zone=kitchen` picks the speaker. |

The character in use is Dot. Add `?character=gable` (or `hut`, `aerial`,
`cottage`, `tin`) to any page to try another take. The default is one line
near the bottom of `js/characters.js`.

## Hardware controls

The codes below were measured on a Car Thing running the Homie test firmware
(Chromium 131 kiosk, 800 by 480, device pixel ratio 1). They all live in one
table, `HARDWARE_MAP` in `js/input.js`, next to the desktop stand-ins used
for development.

| Hardware | What the device sends | Desktop stand-in | What it does |
| --- | --- | --- | --- |
| Knob turn | `wheel`, `deltaX` +120 a click clockwise, -120 anticlockwise, `deltaY` 0 | Mouse wheel over the panel, or left and right arrows | Volume on now playing. Moves the highlight on lists. |
| Knob press | `Enter` | Enter | Play or pause on now playing. Chooses on lists. |
| Preset 1 to 4 | `keydown` and `keyup`, key `1` to `4` (code `Digit1` to `Digit4`) | `1` to `4` | Now playing, up next, skip, search. Hold 4 to talk and let go, or tap to start and tap to finish. |
| Back | `Escape` | Escape, Backspace | Leaves search or a list. From now playing, goes out to the list of speakers. |
| Fifth button | `M` | `M` | The list of speakers, and back out of it. |

Clockwise is `deltaX` +120 and anticlockwise is -120, confirmed on the
device, so turning the knob clockwise raises the volume.

One thing is not settled yet: back (`Escape`) and the fifth button (`M`) are
confirmed at the kernel but not yet confirmed to reach the page. Nothing
depends on either alone: every place back leads to can also be reached with a
preset button or by touch.

Touch arrives as ordinary touch and pointer events, and everything can be done
by touch.

## How it fits together

```
mock-hub.js ──▶ store (state.js) ──▶ homie.js ──▶ sprites.js + characters.js
  (or a real        one per screen     mood, dance style (dance-styles.js),
   hub, later)              │          reaction, line, name tag
                            ├──▶ panel.js   800 x 480, takes input (input.js)
                            ├──▶ phone.js   portrait, touch only
                            └──▶ board.js   TVs and smart displays, display only
```

Views never call the music system. Each screen holds one connection to the
hub, reads one state object from it and calls a handful of commands on it. To
connect a real hub, write an adapter that hands out connections of the same
shape as `createMockHouse().connect()` (the commands are listed at the top of
`js/mock-hub.js`) and change the one line in `panel.html`, `phone.html` and
`board.html` that creates it. The views do not change.

### Speakers and tuning in

Each speaker or speaker group has its own queue. A screen tunes in to one
(`hub.tuneIn(zoneId)`) and from then on its state describes that speaker. The
panel shows a tune-in screen until one is chosen, the phone a tune-in sheet,
and both show the speaker's name. A phone is also offered its own speaker.
The mock has four invented speakers: Downstairs, Kitchen, Playground and This
phone.

### The state object

Documented in full at the top of `js/state.js`. In short:

```js
{
  connected: true,
  me: { id, name, label },         // this screen; name is the person, on a phone
  zone: { id, name, kind },        // the speaker tuned in to, or null
  zones: [ { id, name, kind, playback, title, listeners } ],   // every speaker

  // everything below is about the tuned-in speaker
  playback: 'playing',             // 'playing' | 'paused' | 'stopped'
  track: { id, title, artist, album, source, duration, bpm, genres },   // null when stopped
        // genres: optional list of free-text strings, e.g. ['indie rock']; may be missing or empty
  position: 41, positionAt: 1766300000000,   // seconds, and when that was sampled
  bpm: 104,                        // tempo Homie dances to, or null
  volume: 45,                      // the level people set
  outputVolume: 45,                // what is coming out now; lower while ducked
  ducked: false,                   // true while lowered for voice search
  queue: [ { ...track, qid, addedBy, votes } ],
  picks: [ { id, title, note } ],  // things to start from when nothing is playing
  voice: { phase: 'off', text: '', results: [], owner, by },
        // phase: 'off' | 'listening' | 'thinking' | 'results' | 'error'
  event: { seq, type, at, data }   // the latest thing that happened; data.by is who
}
```

`event.seq` goes up by one each time, which is how Homie knows a reaction is
new. Panel A's live state is printed at the bottom of `index.html`.

Which screen a panel is on, its list highlight and whether it is auto-cycling
are deliberately not in this object. Several panels can share one speaker but
each has its own screen, so that lives in `panel.js`.

### Homie's moods

`homie.js` turns state into one looping mood:

| State | Mood |
| --- | --- |
| playing | `dance`, in time with `bpm`, in the style of the song's genre (below) |
| paused | `idle`, with blinks and glances |
| stopped | `sleep` |
| voice listening | `listen` |
| voice thinking | `think` |

### Dance styles by genre

While music plays, which dance Homie does depends on the genre of the song.
Each style is its own loop, not the same dance with tweaks:

| Style | What he does | Example genre text that lands on it |
| --- | --- | --- |
| Pop (the default) | an eight-step dance with his arms up | pop, latin, reggae, anything unrecognised, nothing at all |
| Rock and metal | headbangs with a fist up | indie rock, thrash metal, punk |
| Hip-hop and R&B | a low bounce, leaning side to side | Hip-Hop/Rap, trap, R&B/Soul |
| Electronic and dance | a fist pump, light strobing, rings pulsing out | deep house, techno, nu-disco |
| Jazz and blues | eyes shut, a slow sway, a finger snap | bebop, blues, funk, soul |
| Classical | conducts with a baton | baroque, symphony, soundtrack |
| Country and folk | a toe-tap and a nod, then a little hop | bluegrass, indie folk, acoustic |
| Chill and ambient | floats off the ground at half speed | lo-fi beats, ambient, lullaby |
| Kids | star jumps | children's music, nursery rhymes |
| Festive | rings a hand in the air while snow falls | Christmas, holiday |

The hub only passes on the genre text it has, in `track.genres`. It never
sends a style. The screens work the style out with one table, `DANCE_STYLES`
in `js/dance-styles.js`, so every screen on a speaker picks the same one and
they stay in step like any other animation.

Genre text from streaming services is uneven: often missing for the track,
sometimes only known for the artist, and free-form when present. So the table
matches whole words and phrases, maps many genre strings onto the few styles,
and falls back to pop when the list is missing, empty or unrecognised. There
is no error case and nothing is shown for an unknown genre. Genres are tried
in the order given (put the most specific first) and the styles from the top
of the table down, with the occasions (festive, kids) first.

The tempo still sets the speed of whichever style is showing, and a guest
reaction still interrupts it and then returns to it. To retune a genre, move
or add a word in the table. To add a style, add a row and an animation of the
same name in `js/sprites.js`.

In `index.html`, the Genre menu under Playback forces the genre text on panel
A's speaker, including "unknown" and an odd free-text value, and shows which
style it landed on. The mock songs carry a spread of genres, one empty list
and one song with no genres field at all.

### Guest reactions

Every kind of action has its own short animation, so a guest sees what they
did. When the event names a guest, a name tag shows with it ("Priya boosted a
song") and the speech bubble says it in full.

| Event | Animation | Name tag |
| --- | --- | --- |
| `tuned`, somebody tunes in | `greet`, a wave | tuned in |
| `added`, a song joins the queue | `cheer`, jumps for joy | added a song |
| `boost`, a queued song is voted up | `boost`, pumps both arms | boosted a song |
| `skip` | `skip`, a dash sideways (mirrored for back) | skipped, went back |
| `volume` | `volUp` or `volDown` | turned it up, turned it down |
| `loud`, turned up to 85 or more | `loud`, hands over ears | turned it right up |
| `voice`, voice search opens | `hark`, ears prick up, then he listens | is searching |
| `wake`, playing starts from stopped | `wake` | started the music |
| knob turned on a list (this panel only) | `knob` | none |

The whole list is one table, `REACTIONS` in `js/homie.js`. To add an event:
have the hub send it, add a row to that table saying which animation, what he
says and the words for the name tag, and add an animation to `ANIMS` in
`js/sprites.js` if none of the existing ones fits.

### Screens in step

Every screen tuned in to the same speaker shows the same frame at the same
moment, without the screens talking to each other:

- Looping moods are phased from the clock, and the dance from the moment the
  song started (`positionAt` and `position`).
- A reaction starts at its event's own time stamp (`event.at`), not at the
  moment a screen happened to hear about it.
- An event that is more than a second and a half old (a screen that joined
  late) is not replayed.

This relies on the screens' clocks agreeing to within a frame or so. In
`index.html`, pick a second screen and press any guest action to see two
Homies move together; tune the second screen to another speaker and it stops
reacting.

### The sprite format

Characters are data, not images, so they are original and need no licence.
Each is a rig drawn on a 40 by 40 grid, in `js/characters.js`:

```js
{
  id: 'gable', name: 'Gable',                     // Dot, the default, has the same shape
  palette: { k: '#6a5266', a: '#f4e8d0', ... },   // one character per colour
  parts: {
    legs:  { at: [15, 33], v: { stand: [...], stepL: [...], sit: [...] } },
    body:  { at: [14, 26], v: { base: [...] } },
    arm:   { at: [12, 27], v: { down: [...], out: {...}, up: {...}, ear: {...} } },
    head:  { at: [10, 8],  v: { base: [...] } },
    light: { at: [22, 4],  v: { off: [...], dim: [...], on: [...] } },
    eyes:  { at: [15, 18], v: { open, blink, happy, wide, squint, sleep } },
    mouth: { at: [18, 22], v: { smile, flat, open, big, wavy } }
  }
}
```

A variant is a list of strings, one per row, one character per pixel, `.` for
empty. `at` is where its top-left corner goes; a variant that needs its own
position is written `{ at: [x, y], px: [...] }`. Draw only the left arm and
the left eye: the right ones are mirrored about the centre line.

Animations are written once, in `js/sprites.js`, as lists of poses. A pose
names a variant for each part and a few pixel offsets:

```js
{ hx: -1, armL: 'up', armR: 'out', legs: 'stepL', light: 'on', fx: [['note', 2, 13]] }
```

Because animations only name parts, every character gets every mood. To add a
character, copy one in `characters.js`, redraw the grids and add it to the
list. To add a mood, add an entry to `ANIMS` in `sprites.js`.

## Kept cheap for a slow device

- Homie's canvas is 40 by 40 pixels, scaled up by CSS. It is redrawn only
  when the frame changes, 2 to 6 times a second, from timers, not on every
  display frame.
- Dancing is two frames a beat, and the rate halves for fast songs. Every
  dance style is 4 or 8 frames. Reactions are 5 to 12 frames and last one to
  two seconds.
- The DOM is built once and patched only where the state it shows changed.
- Flat fills and hard edges. No blur, no soft shadows, no animated gradients.
  Screens swap instantly; the only CSS animations are a caret and a stepped bar.
- With reduced motion on (system setting, or the tick box in the demo) each
  mood holds one still pose.

## Placeholders

The speakers, songs, artists, guests, cover art (generated in `js/art.js`) and
the voice recogniser (a script in `js/mock-hub.js`) are all invented. Nothing
is specific to any one home.
