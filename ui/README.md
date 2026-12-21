# Homie panel UI (prototype)

The screens Homie runs on: the 800 by 480 panel, a phone, and a board for
TVs. Each one tunes in to a speaker, shows what is playing and what is up
next, and shows Homie himself, a little pixel-art robot who reacts to what
the music and the guests are doing. Plain HTML, CSS and JavaScript. No build
step, no framework, no web fonts, no image files.

The same pages run two ways. Served by the Homie hub they talk to the real
music system through it. Opened from a file, or served by anything else, they
run a mock hub with invented songs, which is how the look and feel were
settled and how the demo still works. See "Real hub or mock" below.

## Open it

Open `index.html` in a browser. Or serve the folder and visit it:

```bash
python3 -m http.server 8377 --bind 127.0.0.1
```

| Page | What it is |
| --- | --- |
| `index.html` | The demo: the 800 by 480 panel in a frame, with a second screen beside it (a guest's phone, another panel, or the board at 1280 by 720 or 1024 by 600) and controls for every screen, mood and guest action. Both screens react together when they are tuned in to the same speaker. |
| `characters.html` | The character takes side by side, idle and dancing, with every mood. |
| `panel.html` | The bare panel and nothing else. This is the page a device would load. It starts on the tune-in screen and remembers the speaker. `?label=Hall%20panel` names the panel to the hub. The mouse pointer is hidden; `?pointer=1` brings it back on a desktop. |
| `phone.html` | The bare phone layout, portrait. `?name=Sam` sets whose phone it is. |
| `board.html` | The bare big-screen board, filling the window. `?zone=kitchen` picks the speaker; without it the board shows a speaker that is playing. The mouse pointer is hidden here too (`?pointer=1`). |

`panel.html`, `phone.html` and `board.html` use the real hub when there is one
and the mock otherwise. `index.html` always uses the mock.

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
| Knob turn | `wheel`, `deltaX` +120 a click clockwise, -120 anticlockwise, `deltaY` 0 | Mouse wheel over the panel, or left and right arrows | Volume, on every screen the panel reaches by itself. Moves the highlight only after somebody has gone into a list (see below). |
| Knob press | `Enter` | Enter | Play or pause. On the idle screen, starts choosing. Inside a list, chooses. |
| Preset 1 to 4 | `keydown` and `keyup`, key `1` to `4` (code `Digit1` to `Digit4`) | `1` to `4` | Now playing, up next (and into its list), skip, search. Search is hold-to-talk: hold 4 down, say it, let go. |
| Back | `Escape` | Escape, Backspace | Leaves search or a list, giving the knob back to the volume. From now playing, goes out to the list of speakers. |
| Fifth button | `M` | `M` | The list of speakers, and back out of it. |

Clockwise is `deltaX` +120 and anticlockwise is -120, confirmed on the
device, so turning the knob clockwise raises the volume.

### The knob is the volume unless you go into a list

The panel flips between now playing and up next by itself, so what the knob
does must not depend on which of them happens to be showing. The rule:

- **By default the knob is the volume** on now playing, on up next and on the
  idle screen, and pressing it plays or pauses. Up next shows no highlight
  while this is so.
- **It scrolls a list only after somebody goes into one on purpose:** preset 2
  for up next, tapping a row, pressing the knob on the idle screen, opening
  the speakers, or getting search results. The hint line at the bottom then
  turns into a lit strip ("Knob scrolls the list"), the list shows its
  highlight and the volume readout dims.
- **It goes back to the volume** on back, on choosing something, or after 10
  seconds with no input (`listMs` in `js/panel.js`). The speakers list and
  search results close after 20 seconds with no input.
- **The first click is always seen.** A turn in volume mode turns the whole
  bottom bar into a large volume readout for a second and a half, whatever
  screen is up.
- The tune-in screen of a panel with no speaker chosen yet is always a list,
  because there the knob has nothing else to do.

One thing is not settled yet: back (`Escape`) and the fifth button (`M`) are
confirmed at the kernel but not yet confirmed to reach the page. Nothing
depends on either alone: every place back leads to can also be reached with a
preset button or by touch.

Touch arrives as ordinary touch and pointer events, and everything can be done
by touch.

## How it fits together

```
hub-client.js ─┐  (the real hub, over a WebSocket)
               ├─▶ store (state.js) ──▶ homie.js ──▶ sprites.js + characters.js
mock-hub.js ───┘    one per screen      mood, dance style (dance-styles.js),
  (pretend)                 │           reaction, line, name tag
       ▲                    ├──▶ panel.js   800 x 480, takes input (input.js)
  open-hub.js picks         ├──▶ phone.js   portrait, touch only
                            └──▶ board.js   TVs and smart displays, display only
```

Views never call the music system. Each screen holds one connection to a
hub, reads one state object from it and calls a handful of commands on it
(listed at the top of `js/mock-hub.js`). The real client and the mock hand out
objects of the same shape, so the views cannot tell which one they have.

### Real hub or mock

`js/open-hub.js` is the one place a page decides:

- The **real hub** when the page came over http or https and
  `GET /homie/health` answers `{"ok": true}`. The hub serves these pages
  itself, so a page it served finds it on the same host.
- The **mock** when the page was opened from a file, when that check fails or
  takes more than a couple of seconds, or when the address has `?mock=1`.

While the check is running, and until the hub has sent its first state, the
page shows Homie waiting, so it is never blank and never flashes an empty
layout. `<html data-homie-hub="hub">` (or `"mock"`) says which one a page ended
up with. Served by a plain file server, the health check shows up as one 404
in the browser console; that is expected.

`js/hub-client.js` is the real client, `Homie.connectHub({ label, kind, name,
zone })`. The contract is `hub/PROTOCOL.md`, and everything that knows what
goes over the wire is in that one file:

- **Clocks.** A panel has no clock battery and can be years out. The client
  measures the difference between the hub's clock and its own with ping and
  pong, keeps the measurement with the shortest round trip, and converts
  `positionAt` and `event.at` before they reach the store, so everything else
  keeps using `Date.now()`. It measures again every 30 seconds, and at once if
  this screen's own clock is set while it is running.
- **Reconnecting.** If the connection drops it tries again after about 1, 2,
  4, 8 and then every 15 seconds, and straight away when the network comes
  back or the page is brought to the front. Meanwhile `connected` is false,
  the last state stays on screen and Homie says he cannot find the music.
  Commands sent while disconnected do nothing and never throw. After
  reconnecting it says hello again with the speaker the screen was tuned in
  to. A connection that goes quiet (no pong in 10 seconds) is treated as
  dropped.
- **Volume that follows the knob.** `setVolume` and `nudgeVolume` put the new
  level in the store at once and send it to the hub as an absolute number
  (`setVolume`), the first click immediately and then at most one command
  every 60 milliseconds carrying the latest level. While the knob is moving,
  states from the hub still carry older levels, so the screen's own level
  outranks the hub's until the hub has answered the last command and reports
  that level, or until the knob has been still for a second and a half. The
  readout never steps backwards during a spin.
- **Messy data.** Whatever the hub sends is tidied into the shape in
  `js/state.js`: missing artists, albums, genres and tempo become empty or
  null, a song with no length gets `duration: 0`, queue rows get distinct ids.
- **Refusals.** When the hub refuses a command and says why ("That speaker is
  not available."), `hub.onNotice` passes the reason on and Homie says it.
- **Answers that come later.** `enqueue` and `voicePick` cannot return the new
  queue row as the mock does. They return `{ qid: null }` and the views point
  the row out when its `added` event arrives.
- **Voice search with no speech-to-text behind it.** A hub that cannot listen
  answers `voiceStart` with `voice.phase` `error` straight away. An error that
  did not follow listening is marked `voice.reason = 'unavailable'`, pinned to
  the screen that asked and kept up for a few seconds, so the panel says
  "Voice search is not set up yet" instead of "nothing heard". If the hub
  sends `voice.reason` itself, that is used. Normally it does not come to
  this: `/homie/health` says `"voice": false` and the button is greyed.

### Voice search

Press-to-talk, following "Voice search" in `hub/PROTOCOL.md`. The views only
call `hub.voiceStart()`, `hub.voiceStop()`, `hub.voiceCancel()` and
`hub.voicePick(index)`, as they do with the mock; the recording is the hub
client's business.

1. **Button down.** `voiceStart` goes to the hub and, at the same moment, the
   microphone is asked for (`js/recorder.js`), so it is open by the time the
   hub has lowered the music.
2. **The state says `listening`.** Recording starts: Opus in WebM at about
   24 kbit/s, mono, with automatic gain, noise suppression and echo
   cancellation asked for, because a panel's microphones are quiet and its
   link can be Bluetooth. Fifteen seconds came to 45 KB in testing.
3. **Button up.** `voiceStop`, then the recording is posted to
   `/homie/voice/<screen id>` and the microphone is released. A recording
   stops by itself after 15 seconds.
4. **`thinking`, then `results`.** The panel shows "Homie heard" and the words,
   so a mishearing is obvious; the knob scrolls the results, pressing adds
   one, back cancels. With no match it says what it searched for and how to
   try again. In `error` it shows the hub's sentence.

A press shorter than 300 milliseconds is taken as a slip: it cancels and Homie
says to hold the button down. Letting go before the microphone or the hub was
ready also cancels, with "Homie wasn't ready to listen".

Voice is not offered when `/homie/health` says `"voice": false`, or when the
browser has no microphone to give (`navigator.mediaDevices` is missing on a
page it does not consider secure, such as a phone on plain http).
`hub.canVoice()` answers `{ ok: false, reason, short }`; the panel greys the
search tab and shows the short reason on it, and the phone hides its
microphone button and keeps typed search. The phone's microphone button,
beside the search box, works the same way as the panel's button.

### The screensaver

After a spell with no touch, knob or button, the panel and the board hand the
whole screen to Homie (`js/screensaver.js`): big, in the middle, dancing to
whatever is playing or pottering when it is quiet, with the song title small
underneath. He drifts a couple of pixels a second and turns round at the
edges, so nothing sits in one place for hours.

- **The setting** is `saverMs` on `mountPanel` and `mountBoard`, two minutes by
  default, 0 for never. On a page it is `?saver=300` (seconds).
- **Waking.** Any touch, knob turn or button wakes the normal screen at once,
  and that input does nothing else: the rest of the same spin of the knob,
  the release of the same button and the lift of the same finger are
  swallowed too.
- **The board** is not touched by anybody, so a new song or something a guest
  does wakes it; it goes back to Homie after the same spell.
- **Reactions** still play: when a guest adds a song the big Homie cheers and
  the line under him says who did what.
- **The firmware's hook:** `Homie.onScreensaver(function (active) { ... })` is
  called with `true` when a screen hands over to Homie and `false` when it
  wakes, to dim a backlight for example. `Homie.screensaverActive()` answers at
  any time, `<html>` carries `data-homie-saver="on"` while it is up, and a
  `homie:screensaver` event is dispatched on `window`.

The screensaver does not choose animations. Time is cut into turns (16 beats
while music plays, 12 seconds when it is quiet) and at each turn it asks an
**animation provider**:

```js
Homie.setAnimationProvider({
  next: function (request) {
    // request: { mood, tempo, genres, index, seed, previous, reduced }
    //   mood    'dance' | 'idle' | 'sleep' | 'listen' | 'think'
    //   tempo   beats a minute, or null
    //   index   which turn this is, counted from the start of the song
    //   seed    the same number on every screen playing this song
    return { anim: 'danceRock', flip: false };
  }
});
```

`anim` is the name of an animation `js/sprites.js` knows (add more with
`Homie.sprites.register(name, animation)`), or an animation object in the
sprite format below. A provider that answers from `index` and `seed` alone,
with no randomness, gives every screen on one speaker the same move at the
same moment. The default provider uses the dances already here: three turns
of the song's own style, then one borrowed from another. A larger library of
moves only has to supply that one function; nothing in the screensaver needs
to change. A provider that throws or names an unknown animation falls back to
the plain dance.

### Live radio

A track with `live: true` is a live stream such as a radio station. It has no
length (`duration` is 0), and `position` and `positionAt` count from when the
current song came on. For a live track every screen drops the progress bar and
the time remaining and shows a "Live" marker with how long the song has been
on; lists show "Live" where a length would go. `Homie.livePosition` does not
clamp a live track, so Homie's dance stays phased from the count-up. In the
mock, "Hum of the Fridge" is a live song (search for "radio").

The now-playing area is redrawn whenever the id, title, artist, album or
picture changes, so a station that keeps one id across songs still cannot
leave an old title on screen.

### Artwork

The hub may add `image` and `palette` to a track. `image` is the artwork's
address; from the real hub it is a path on the hub itself (`/homie/art/...`),
which resolves against whatever host served the page. `H.cover` in
`js/art.js` shows the generated pixel cover first and swaps in the picture
once it has loaded; a missing or broken picture leaves the generated one. The
panel shows one real picture at a time, the now-playing cover at 176 pixels,
and keeps generated covers in its lists; the phone and the board use pictures
in their lists too. No filters or shadows. When there is a palette, the
artwork's frame takes its main colour and nothing else changes.

### Trying the real client without a music system

`dev/fake-hub.js` is a pretend hub: it serves this folder, answers
`/homie/health` and speaks the protocol, with the mock's invented house behind
it. It needs Node and nothing else.

```bash
node dev/fake-hub.js
```

Then open `http://127.0.0.1:8378/panel.html` (or `phone.html?name=Sam`, or
`board.html`). It is awkward on purpose: its clock is about 400 days out,
titles are long, genres and tempo are mostly missing, one song is live radio
with no length, one picture is broken and one is slow, there are nineteen speakers on a panel
(twenty on a phone) and most refuse to be tuned in to. Voice search follows
the protocol's steps and takes the recording, but there is no speech-to-text
in it: what it "hears" is a canned phrase (`/fake/set?hear=kettle%20on` chooses
the next one, `hear=nothing` is silence). The recording is only measured, in
`/fake/status`, and kept in memory at `/fake/voice/last`; it is never written
to disk. The switches at the top of the file change all of this while it
runs, for example `/fake/drop` to cut every connection, `/fake/set?voice=off`,
`/fake/set?picks=0`, `/fake/set?queue=1` or `/fake/guest?do=add&name=Priya`.

The built-in browser of some tools blocks the microphone. To try recording
without one, start Chrome with a pretend microphone:

```bash
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --use-fake-device-for-media-stream --use-fake-ui-for-media-stream http://127.0.0.1:8378/panel.html
```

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
        // duration is 0 when there is no length; album and source may be ''
        // live: true for live radio (no length; position counts from when the song came on)
        // the real hub may add image (a path on the hub) and palette (colours from the artwork)
  position: 41, positionAt: 1766300000000,   // seconds, and when that was sampled
  bpm: 104,                        // tempo Homie dances to, or null
  volume: 45,                      // the level people set
  outputVolume: 45,                // what is coming out now; lower while ducked
  ducked: false,                   // true while lowered for voice search
  queue: [ { ...track, qid, addedBy, votes } ],
  picks: [ { id, title, note } ],  // things to start from when nothing is playing
  voice: { phase: 'off', text: '', results: [], owner, by },
        // phase: 'off' | 'listening' | 'thinking' | 'results' | 'error'
        // reason: 'unavailable' with phase 'error' when voice search is not set up at all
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
the voice recogniser (a script in `js/mock-hub.js`) are all invented, in the
mock and in the pretend hub alike. Nothing is specific to any one home: the
real client finds its hub on whatever host served the page.
