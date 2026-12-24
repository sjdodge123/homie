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
| `panel.html` | The bare panel and nothing else. This is the page a device would load. It starts on the tune-in screen and remembers the speaker. `?label=Hall%20panel` names the panel to the hub; a Car Thing adds `?panel=<id>`, which says which panel it is, and the hub then gives it a name of its own, shown on the speakers screen (see "Panels and their names" in `hub/PROTOCOL.md`). The mouse pointer is hidden; `?pointer=1` brings it back on a desktop. |
| `phone.html` | The bare phone layout, portrait. `?name=Sam` sets whose phone it is. |
| `board.html` | The bare big-screen board, filling the window. `?zone=kitchen` picks the speaker; without it the board shows a speaker that is playing. The mouse pointer is hidden here too (`?pointer=1`). |
| `desktop.html` | Homie in a laptop or desktop window, for a mouse and a keyboard: speakers, now playing, up next, typed and spoken search and Homie on one screen. Space plays and pauses, the arrow keys change the volume, `/` goes to search and Escape leaves it. It remembers the speaker. `?label=Study%20laptop` names it to the hub. **Add a Car Thing** at the top (or `?setup=1`) is the guided way to turn a stock Car Thing into a panel over USB. See "The desktop page" and "Add a Car Thing" below. |

`panel.html`, `phone.html` and `board.html` use the real hub when there is one
and the mock otherwise. `index.html` always uses the mock.
`desktop.html` chooses the same way.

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
                            ├──▶ desktop.js a laptop window, mouse and keyboard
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

### A press is answered at once

A panel is a slow computer on a slow link, and a speaker can take several
seconds to wake and begin a stream. Nothing on a screen waits for either
before it shows that a press was felt.

- **Pressed.** Every button lights the moment a finger lands, and stays lit
  long enough to be seen (`js/press.js`, class `is-pressed`). A hardware
  button lights its label on the screen. Pause and skip stay lit (`is-busy`)
  until the playback or the song changes.
- **Homie reacts.** For a skip he dashes at the press, not when the hub
  reports it (`homie.anticipate`), and the hub's report of the same thing is
  not played a second time.
- **Starting.** Anything that starts music sets `state.starting`
  (`{ title, by, at }`, see `hub/PROTOCOL.md`, "Starting something"): a pick,
  play, a song chosen from up next, and the first song added to a quiet
  speaker, by typing or by voice. The real hub client sets it on the press
  itself, before the hub has answered, and the hub's own value takes over
  when it arrives. While it is set:
  - the panel marks what was pressed ("Starting" on the pick, the queue row
    or the play button), says "Starting <title>" in the heading, and on now
    playing puts it where the progress bar is
  - the other picks and rows are softened, and a second press does not start
    something else: Homie says "Hang on. The speaker is waking up."
  - Homie taps his foot while his light comes on a step at a time (the
    `warm` mood) and says "Starting <title>…", or "<name> is starting
    <title>…" when somebody else pressed. After nine seconds he says "Still
    waking the speaker. Hang on…"
  - the phone shows it under the song and makes its play and Add buttons
    wait; the board shows it and wakes from its screensaver
- **Begun.** When the music begins the screens go to now playing as before.
- **Never began.** On a `stalled` event (the hub gives up after 25 seconds),
  or when the hub answers the command with an error, Homie shakes his head
  and says "That one wouldn't start. Try again or pick another." and the
  choices come back. An error with its own sentence ("Nothing to play yet.
  Pick something first.") is said as the hub wrote it. If the connection
  drops meanwhile, the start ends quietly and Homie says he cannot find the
  music.

In the demo, "A speaker starting" under Options makes the pretend speakers
slow or makes them never begin. The pretend hub is slow by default (below).

### Adding a song says what happened

The hub replies to `enqueue` and `voicePick` only once the music system has
taken the song, which for a streaming song can be ten seconds or more. So an
add is the one command given a long wait (25 seconds, `ADD_WAIT_MS` in
`js/hub-client.js`), and from the press until the answer `state.adding`
(`{ title, at }`, this screen's own) says what is on its way. Both commands
take a callback that hears how it went.

- **One press.** On the panel, one tap anywhere on a search result adds it;
  so does the knob on the highlighted one. On the phone it is the row's Add
  button.
- **Adding.** The row (or button) says "Adding" with moving dots until the
  hub answers. The others are softened, and another press adds nothing:
  Homie says "Hang on. That one is being added." He says "Adding <title>…",
  and after eight seconds "Still adding <title>. Hang on…". The panel's
  results do not close by themselves meanwhile.
- **Worked.** The screen goes to up next, which says "Adding <title>" (the
  heading on the panel, a dashed line at the end of the list on the phone)
  until the hub's `added` event arrives. The new row is then marked and
  scrolled into view, and Homie says "Added <title>. Nice pick." The event
  names the row with `qid`; when it is null the row is looked for by title,
  and if it is not found the screen simply stops saying "Adding".
  On a quiet speaker the song is played instead of queued, so the screen
  follows "Starting" above to now playing.
- **Refused.** The results stay up, the row goes back to "Add to queue", and
  a line above the results says "Not added." followed by the hub's own
  sentence. Homie shakes his head and says the same.
- **No answer in time.** The same, with "No answer yet. It may still be
  added, so check up next before trying again." If the song does turn up
  within a minute, its row is still marked and the line is taken down.

In the demo, "Adding a song" under Options makes the pretend hub slow, makes
it refuse, or makes it never answer. The pretend hub's switches are below.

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
- **Waking.** Any touch, knob turn or button wakes the normal screen at once.
  A touch or a button does nothing else: the release of the same button and
  the lift of the same finger are swallowed too, so nobody skips a song by
  reaching for a sleeping panel. A turn of the knob is the exception: when
  the knob is the volume it changes the volume from its first click, as it
  would on a waking panel.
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
`board.html`). `desktop.html` works there too. It is awkward on purpose: its clock is about 400 days out,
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

Its speakers take three seconds to begin playing, so the "starting" state is
always seen. `/fake/set?startMs=8000` makes that longer and `startMs=0` makes
it immediate. `/fake/set?start=stall&stallMs=5000` makes the next starts never
begin and give up after five seconds with a `stalled` event;
`/fake/set?start=refuse` makes the music system refuse them with an error
reply; `/fake/set?start=ok` puts it back. `/fake/guest?do=stop&zone=downstairs`
quietens a speaker so there is something to start.

It answers an add to a playing speaker after two seconds, and the row with
its `added` event follows a second later, as the real hub's do.
`/fake/set?addMs=12000` and `addedMs=3000` change those; `addQid=0` makes the
event not name the row; `/fake/set?add=refuse` makes the music system refuse
adds with an error reply, `add=silent` never answers them (the screen gives up
after 25 seconds), and `add=ok` puts it back. A second add from a screen that
already has one in flight is refused.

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

### A speaker another app is using

Somebody casts to a speaker from another app, or asks the speaker itself for
a song. The hub says so (`state.elsewhere` for the speaker a screen is tuned
in to, and `elsewhere` on each entry in `state.zones`) and controls nothing
through it. What the hub does do decides what the pages say:

- **Tuning in changes nothing on the speaker.** So a busy speaker is still
  offered. Its row says what has it, in gold, where the others say "Playing
  ..." or "Quiet": "Spotify is playing here: the song". The panel's button
  for that row says "Look" in place of "Tune in", and the phone and the
  desktop add a line saying a busy speaker keeps playing when you tune in.
- **Starting anything from Homie takes the speaker over**, and the other app
  cannot be handed it back. The pages say so and then do what they are
  asked: nobody is asked twice. Once tuned in, a card takes the place of now
  playing: what is playing ("Spotify is playing on Kitchen", the song if the
  app names it), "Homie did not start it. Press play and Homie takes over",
  and one gold button, "Play from Homie instead", with what that costs
  written under it ("That stops Spotify on this speaker, and Homie cannot
  hand it back").
- **Play takes over, by any route:** the gold button, space on the desktop,
  the knob on the panel. The button reads "Starting..." until Homie's music
  begins, and then the card is gone. A pick or a song from up next does the
  same.
- **Adding a song works as it always does**, which is the hub's rule and not
  a page's: on a speaker whose Homie queue is empty the song is played at
  once, which takes over; on one whose Homie queue is only paused it joins
  that queue and waits for play.
- **With nothing of Homie's to carry on with** (no paused song and nothing
  queued), play on the desktop or the panel puts the card aside and shows
  the picks under a gold strip, "Spotify is still on Kitchen. Pressing play,
  or starting anything else here, stops it", with a way back to the card.
  Left alone for a minute and a half, the card comes back by itself.

On the panel the hint under the card reads "Turn for volume, press to play
from Homie", and "Other speakers" is a touch button beside the gold one.

Homie sits it out until then: he swings his feet while the other music plays
and twiddles his thumbs while it is paused (`idle/swing-feet` and
`idle/twiddle-thumbs` from the animation library, plain `idle` on a page that
has not loaded it), and says "Spotify has this speaker. Press play and Homie
takes over." (On the board, which has nothing to press: "Homie is sitting
this one out.") If another app takes the speaker while a screen is already
tuned in, he looks puzzled and says so; when it lets go, he says the speaker
is free. Up next is still shown, marked as Homie's own list and not what is
playing.

The shared words are in `js/elsewhere.js`
(`H.elsewhere`, `H.createTakeover`); each page draws its own card. The board
is not changed: it still shows Homie's own paused song for such a speaker,
with Homie's line beside it.

### The board on a screen

`state.displays` lists the televisions and smart displays the hub can put the
board (`board.html`) on; it is empty on a hub that does not cast, and then
nothing below is shown. `hub.showBoard(displayId, zoneId, done)` and
`hub.stopBoard(displayId, done)` put it up and take it down. Both are slow
(a real screen took about seven seconds), and the hub never takes a screen
over: one that is busy with another app is refused with a sentence to show.

- **Desktop:** "Screens" at the top right, with a count when the board is up
  somewhere. It opens a list that closes with Esc.
- **Phone:** "Screens" in the header opens a sheet under Homie.

Each screen has one line and one button. Free: its model, "Show the board".
Asked for: "Putting the board up. About 6 seconds to go...", counting down,
then "Still waiting for the screen. It is taking longer than usual..." after
fourteen seconds; the button reads "Putting it up" and a second press only
makes Homie say to hang on. Up: "Showing the board for Downstairs" and "Take
it off", plus "Follow Kitchen" when it is showing another speaker than the
one this page is tuned in to. Refused or failed: the hub's own sentence in
red under that screen's name for thirty seconds ("Kitchen display is busy
with a film app."), and from Homie. A hub that never answers gives up after
45 seconds with "No answer from the hub. Look at the screen before trying
again." A screen the hub has given up on shows the hub's reason ("This
screen keeps closing the board."). The board follows the speaker the page is
tuned in to, so an untuned page is told to tune in first.

Homie hangs a picture while the board goes up and carries a box off while it
comes down (`idle/hang-picture`, `idle/carry-box`; `think` without the
library), gives a thumbs up when it is up, waves it goodbye when it is off,
and shrugs with the hub's sentence when it did not work. That is
`homie.work()` and the `boardUp`, `boardDown` and `boardNo` rows of
`REACTIONS`; the request itself is followed in `js/screens.js`.

**Not on the Car Thing panel, on purpose.** Putting the board on a television
is something the person setting up the room does once, standing where they
can see that television, and they have a phone in their pocket. The panel is
the shared control that anybody walks up to: its four buttons and the knob
are all spoken for, a list of televisions would be a third list for the knob
to scroll, and a slip there would light a screen in another room with no way
to see that it had. So the panel shows busy speakers and leaves screens to
the phone and the desktop.

To try both without a house: `/fake/elsewhere?zone=kitchen` makes that
speaker busy (`app=`, `title=`, `title=none`, `playback=paused`,
`via=downstairs`; `playback=off` frees it). `/fake/display?id=tv&busy=a%20film`
makes a screen busy, `drop=1` has it close the board by itself, `problem=1`
is the hub giving up on it; `/fake/set?cast=fail`, `cast=silent`, `cast=off`
(a hub that does not cast) and `castMs=7000` set how showing goes. The same
is in the pages' own mock as `house.elsewhere()`, `house.display()` and
`house.casting()` (`js/mock-hub.js`), where three invented screens are on
offer.

### The desktop page

`desktop.html` (`js/desktop.js`, styles under "Desktop" in `css/homie.css`,
classes `hd-*`) is for a window about 1024 to 1920 wide. It does what the
panel does, but a desktop has the room to show it all at once, so nothing
takes turns on the screen and nothing needs a knob:

| Where | What |
| --- | --- |
| Top | The search box, the microphone button and the name of the speaker tuned in to. |
| Left | Every speaker. One click tunes in; the one this screen is on is marked "Tuned in". Homie stands underneath, with his speech bubble and the name tag. |
| Middle | Now playing with its artwork. When nothing is playing, the suggested picks. While somebody is searching, the results. Before a speaker is chosen, a line saying to choose one. |
| Right | Up next. "Play now" shows on a row under the pointer (or when the Tab key reaches it). A row that was just added is outlined and scrolled into view. |
| Bottom | Previous, play or pause, skip, the track bar and the volume slider. Always there, whatever the middle is showing. |

Keyboard:

| Key | What it does |
| --- | --- |
| Space | Play or pause. |
| Arrow keys | Volume: up and right louder, down and left softer, two at a time like a click of the panel's knob. The mouse wheel over the volume does the same. |
| `/` | Into the search box. |
| Escape | Out of search (and out of a voice search), back to what is playing. |

Space and the arrows are left alone while somebody is typing in the search
box. A button clicked with the mouse gives the keyboard back, so space after
clicking skip still pauses; a button reached with the Tab key keeps its own
space bar, and shows a gold outline.

How it differs from the other screens, on purpose:

- **To the hub it is a panel.** It says hello with `kind: 'panel'` (the
  protocol has no other kind for a shared screen with controls) and the label
  `Desktop`. It keeps its speaker under the same `homie.zone` key a panel
  uses. Homie's own lines use `kind: 'desktop'` in `js/homie.js`, which only
  changes the ones that mention a knob or a search button ("Paused. Press
  space to carry on.").
- **Search is typed, as on the phone:** `hub.search` for the results and
  `hub.enqueue` to add one, with the behaviour in "Adding a song says what
  happened" above. Up next is on the same screen, so a song that was taken
  leaves the results where they are, ready for the next one; the line "Adding
  <title>" sits at the end of up next from the press until the row arrives.
  "Not added." and "No answer yet." go above the results.
- **Voice is the same hold-to-talk,** on the microphone button. Where
  `hub.canVoice()` says no, the button is greyed with the short reason on it,
  and pressing it makes Homie say the reason. A desktop browser only gives a
  page the microphone on https or on localhost, so on a plain http address the
  button says "needs an https address". If the browser refuses the microphone
  when asked, Homie says so and keeps saying it for a few seconds.
- **The track bar only shows where the song is.** There is no seek command in
  the protocol, so it cannot be dragged.
- **No screensaver.** A window on a desk is not a screen on a wall.
- **The tab's title** is the song that is playing.

The add flow is in `js/adding.js` (`H.createAddFlow`), written so that a
screen does not need its own copy: it follows one add from the press, through
the hub's answer, to the `added` event that names the row. The panel and the
phone still carry their own earlier copies of the same steps.

### Add a Car Thing

A stock Spotify Car Thing becomes a Homie panel from the desktop page. The
order for a new owner is: start Homie's hub (its container), open the hub in
a browser, then press **Add a Car Thing** at the top of the page and follow
the screens, once for each Car Thing. `desktop.html?setup=1` opens the flow
straight away.

The flow is `js/setup.js` (`H.mountSetup`, classes `hw-*`). It covers the
desktop page while it is open and has the keyboard to itself: Enter presses
the screen's main button, Escape leaves unless a copy or an install is
running. It talks to the Car Thing through a USB engine, `Homie.flasher`
(below), and knows nothing about USB itself.

**One rule runs through it:** nothing is written to a Car Thing until its own
software has been copied off it, completely and checked. The only way to the
install screen is through a copy that finished. There is no skip. A copy that
stops or fails its check stops the flow, and the way on is back through USB
mode and a new copy. Each copy goes in a new folder, `car-thing-backup-<date
and time>`, inside the folder the person picks, so two Car Things never share
one.

**A copy counts only for the Car Thing it was read from,** and the flow never
decides for itself that a copy made earlier is of the device now connected.
The engine settles that at the install step, before it writes anything:

- A copy made over the connection that is still open needs no more proof.
- A device that was unplugged and reconnected goes to the install step, and
  when Install is pressed the engine first reads the part of the Car Thing
  that tells units apart (about twenty seconds) and looks for it among the
  copies made on this page. The screen shows this as **CHECKING · DO NOT
  UNPLUG**, "Checking this is the Car Thing that was backed up", "Nothing is
  written until this is settled."
- A different Car Thing, its own software still on it: nothing is written,
  and it is sent to step 5 for its own copy.
- A Car Thing with nothing left to match, which is what an install leaves
  behind: "cannot tell" is "not the same", and nothing is written. Only if an
  install had begun in this run does the flow ask the person whether this is
  that Car Thing, and only on their yes does it install again (a re-flash).
  The engine refuses a re-flash of a Car Thing that still has its own
  software, whatever the person says.

#### What the owner does, screen by screen

Written on the screens themselves, so nobody needs this file to follow them.

| Step | What the screen asks for | What it shows |
| --- | --- | --- |
| 1. What you need | To have four things ready: the Car Thing; a USB-C to USB-C data cable plugged straight into the computer (no USB-A adapter, no hub); about 4 GB free for the copy; a phone with Bluetooth tethering, or whatever Bluetooth bridge the house uses. | The list, and the promise that nothing changes until the copy is complete and checked. |
| 2. Check this browser | Nothing: it checks by itself. | "This browser can do it", or exactly what to do instead (below). |
| 3. USB mode | Unplug; hold buttons 1 and 4, the outer two of the four long ones on top, **before** the cable goes in; plug in while holding; count to three and let go. | A drawing of the Car Thing with 1 and 4 marked "hold". The screen must stay dark; if it lights up it has started up normally, and the answer is to unplug and do it again. From the second time on, a tip: a rubber band or a clothes peg over the two buttons. |
| 4. Connect | Press one button, **Find my Car Thing**, and pick the Car Thing in the browser's own list of USB devices (listed as GX-CHIP). The browser asks twice, and the screen says so beforehand: the first pick makes the Car Thing restart into the mode that can be copied from, and a browser forgets a device that restarts. | Three rows (first pick, it restarts, second pick) that tick off, and the same button changing its words: "Pick it in the list the browser has opened…", "It is restarting. About ten seconds…", "Pick it once more". The restart is never shown as an error. |
| 4, on Windows, the first time on that computer | Set the WinUSB driver for the Car Thing with the free Zadig tool: run it, pick the Car Thing (usually GX-CHIP; USB ID 1B8E C003), check the driver is WinUSB, press Install Driver, then unplug and plug back in holding the buttons. | The five steps, Zadig's address to copy, and a warning to change only the Car Thing in Zadig. Remembered once done; "Windows driver steps" on the connect screen brings it back. Other computers never see it. |
| 5. Back up | Choose a folder, once, such as Documents. | How long to expect (7 to 10 minutes on most; up to 40 and perhaps a replug on one whose connection will not stay up). Then the do-not-unplug screen (below) with which part it is on, how much has been copied, time left, and a line saying how it is going. Then "complete and checked", with the folder to keep. |
| 6. Install Homie | Press Install Homie. | The do-not-unplug screen with step n of m and the engine's name for it, one bar for the whole install, and time left. Ten minutes or more. |
| 7. First start | First: unplug it from the computer (safe now) and give it power where it will live. Then: wait. | "Homie is installed. Now give it power", then the waiting screen: "Leave it plugged in until Homie appears", with a clock counting up and what to expect (a dark screen for a while, then "Pair this panel"). |
| 8. Pair it | On a phone: switch on Bluetooth tethering, choose the name on the panel (it begins with Homie Panel), accept. | A drawing of the panel's own pairing screen, with Homie cupping an ear. |
| 9. Done | Nothing. | That it updates itself from the hub from now on, the folder to keep, and "Add another Car Thing". |

#### While it must not be unplugged

During a copy or an install the Car Thing is in USB mode and its own screen
is dark, so the browser is the only place a warning can be. While either is
running, the page stops looking like the other steps:

- an amber band across the top: **COPYING · DO NOT UNPLUG** or
  **INSTALLING · DO NOT UNPLUG**
- a warm dark background in place of the usual one, and the list of steps
  gone, with a bigger Homie, thinking, in its place
- the largest words on the page, in amber: **Do not unplug the Car Thing**,
  and under them "or close this page", with what is happening
- the progress, then: "The Car Thing's own screen stays dark while this
  happens. That is normal. This page is the only place that shows how it is
  going."
- a moving amber bar along the bottom

It is the look, the words and the colours (amber `#f0b860` on `#1c1608`) of a
panel's own screen while it updates itself (`firmware/panel/connect.html`:
"UPDATING · DO NOT UNPLUG"), so the browser and the panel say the same thing
the same way. With reduced motion the bar along the bottom is there but
still.

The page guards itself as well. While a copy or an install runs there is no
way out of the flow (no close button, Escape does nothing; a copy has "Stop
the copy", an install has nothing), leaving or reloading the page is asked
about by the browser, the tab's title reads "DO NOT UNPLUG · copying" (or
"installing") for anyone who has gone to another tab, and the page asks the
browser to keep the screen awake where it can.

The flow does not end at "installed". The first start takes several minutes
with little or nothing on the Car Thing's screen, so after the Car Thing has
been moved to its power the same amber look comes back with **FIRST START ·
LEAVE IT PLUGGED IN** and "Leave it plugged in until Homie appears", a clock
counting how long it has been, and "Its screen can stay dark, or show very
little, for most of that time. That is normal." Nothing is being written by
then, so this screen can be left: it has the close button, and "It is still
dark" for when the wait has gone on too long.

#### When the connection will not stay up

Built from five copies of one real Car Thing whose USB link stalled every few
minutes. Each stall cost a fiddly replug, one replug let it start up
normally, the page was reloaded by accident twice, and one stall sat
unnoticed overnight. What the flow does about each:

- **A stall the engine gets over is not a failure.** Under the bar are two
  words, **Fast** and **Careful**, and a line. "The fast part: whole sections
  at a time." On a stall: "The connection hiccuped. Homie is trying again by
  itself. Nothing to do." When it is back: **Careful** lights and the line
  reads "Going more carefully now: small pieces, each checked as it is saved.
  This part is slower. It is not stuck." The time left is worked out afresh
  for the new pace. Homie thumps his picture back, then thinks.
- **When hands are needed, the page says so loudly.** The engine rejects with
  `'lost'` only when it could not rouse the Car Thing. The page then changes
  colour (a red band, **PLUG THE CAR THING BACK IN**), plays a few notes at
  once and every half minute for five minutes ("Stop the sound" is there),
  changes the tab's title to "COME BACK · Homie needs you", and raises a
  notification that stays up. Notifications are asked for when the copy
  starts, not at the moment something goes wrong.
- **One card, one button.** The card says what is safe ("15 of 18 parts are
  safely copied, and 186 MB of the next one"), shows the drawing and the
  plug-in steps again with the rubber band tip, and has one button, **It's
  plugged back in**. That button finds the Car Thing (the same two picks,
  "Pick it once more" on the same button) and then carries the copy on with
  no further press, into the same folder. A wrong plug-in is answered on the
  card: nothing picked, or "Its screen lit up: it has started up normally".
- **The second time, say what else to try:** another USB-C to USB-C cable,
  another socket on the computer, no hub or a different hub. The copy carries
  on either way.
- **The folder is remembered.** Its handle is kept in the browser's own
  storage (IndexedDB) from the moment a copy starts until it finishes, with
  how far it had got. It is never picked twice. After a reload, or after the
  browser was closed, the first screen says "A copy of a Car Thing was started
  earlier and did not finish" and offers **Carry on with the backup you
  started**: the browser asks for the folder again on that press, and the
  same card and button take it from there. "Leave it and start a fresh one"
  forgets it; no file is deleted.
- **A changed Car Thing is never settled for the person.** The engine rejects
  with `'changed'` when the Car Thing plugged in is not the one the unfinished
  copy was reading, or is the same one after it has started up normally.
  Nothing was touched. The screen gives both causes in plain words and two
  choices: **Let me plug the right one in** (the main button) and "Start
  again with this one", with what that gives up ("cannot use the 1.6 GB
  already copied").
- **The trouble is counted and used.** The finished screen says "It needed
  plugging in again twice" or "The connection hiccuped once and came back by
  itself". The install screen then says what that means for the 3 GB about to
  go over the same cable: Homie carries on from where it stopped, but a
  connection like that may mean plugging it in several times, and the Car
  Thing will not start up until an install has finished. After a copy that
  needed a replug, the main button is **Change the cable or socket first**
  and "Install with this cable anyway" is the other one.
- **An install survives a stall the same way.** A hiccup the engine gets
  over is one calm line under the bar. When it cannot, the same loud card
  comes up, saying the Car Thing is part-written and will not start yet, that
  nothing is lost, how much had been written, and that the install carries on
  from where it stopped. Its one button is **The same one is plugged back
  in**. That finds the Car Thing and goes straight on: the engine checks
  which Car Thing it is, reads back what it wrote ("Checking what was written
  before"), and the line under the bar then reads "Carrying on from where it
  stopped: 1.4 GB was already written and is still in place" (or says
  honestly that it is starting from the beginning). A second time, the card
  says to change the cable or socket, and that it may take several more.
- **A different Car Thing is never installed on that way.** If the one
  plugged back in is another Car Thing with its own software on it, the
  engine refuses, nothing is written, and it is sent for its own copy.
- **A reload does not strand a part-written Car Thing.** A finished copy and
  an install under way are remembered like an unfinished copy is. The first
  screen then offers **Carry on with the install** (or "Carry on to
  installing" when nothing had been written yet). After the Car Thing is
  found, the engine reads the copy's folder again (`checkBackup`, shown as
  "Checking the copy made earlier") and only then goes on. A folder that is
  no longer whole stops there: "That folder does not hold a complete copy".
- **Finishing is an event too.** A copy that completes, and an install that
  completes or stops, play a few notes, and raise a notification if the
  window is not in front.

What the screens do not say: that no replug will be needed, that other tabs
can be used meanwhile (the running screens ask for the window to stay open
and on screen), or how many replugs an install will take on a Car Thing
whose connection stalls.

The two clicks cannot be removed. A browser forgets a USB device with no
serial number each time it comes back, and its list of devices opens only
from a click.

#### When something does not work

Every one of these has its own screen, says that nothing was changed when
that is so, and has one button for the way back.

| What happened | What the flow says and does |
| --- | --- |
| The page is not on a secure address (plain http to another machine) | WebUSB does not exist there. Open the hub by its https address, or on the computer that runs the hub at `http://localhost:<port>/desktop.html?setup=1` (shown, with a Copy button), in Chrome or Edge. |
| The browser has no WebUSB, or cannot save to a folder | Use an up-to-date Chrome or Edge on a laptop or desktop. The address is shown to copy. |
| The hub has no installer at the installer address | "This Homie has nothing to install yet": update the hub. Found before the copy, not after it. |
| The chooser was closed | "Nothing was chosen, so nothing happened." Choose again. |
| The device is a Car Thing that is switched on normally | Not in USB mode: back to step 3. |
| The device does not answer as a Car Thing in USB mode should | Says what it calls itself; back to step 3, or choose again. |
| Something else has the device open | Close the other tab or program, replug in USB mode. |
| On Windows, the browser could not open the Car Thing (the engine reports this as `'busy'` too) | "Windows would not let the browser open it": the usual reason is the missing driver, and **Show me the driver steps** goes to them. The connect screen also says, on Windows, that a Car Thing that is not in the list or cannot be opened usually means the driver. |
| The cable dropped while connecting | Back to step 3; if it happens twice, another USB-C to USB-C cable or another socket. |
| The connection stopped while copying and would not come back | The plug-it-back-in card (above): what is safe, the steps, and **It's plugged back in**, which finds the Car Thing and carries on. "Start a new copy instead" is there too. |
| The Car Thing plugged back in is another one, or has started up normally since | "This is not the Car Thing the copy was reading" (above). Nothing was touched; the person chooses. |
| The page was reloaded, or the browser closed, during a copy | The first screen offers **Carry on with the backup you started** (above). |
| The copy failed its check | The same: no install without a complete copy. |
| The copy was stopped by hand | "Stop the copy" is there while it runs. Nothing was changed. Back to step 3. |
| No folder was chosen, or the copy could not be saved there (a full disk, a folder that already holds a backup) | Stays on step 5 with the engine's own sentence, still connected, to pick another folder. |
| The install could not start | The engine says on every failure whether the Car Thing was changed (`wrote: true` or `wrote: false`), and the screens go by that alone: not by the step that had been reached (the first step is announced before anything is written) and not by the page's memory of earlier tries. A hub that fails on the first piece, or a Car Thing that goes quiet before anything is written, is "could not start" and "Nothing was written", with no install remembered for it. (An engine that does not say is followed on bytes the page saw go across, and the screen then says only that Homie did not see anything being written.) Stays on step 6 to try again, or goes back to step 3 when the engine says the Car Thing must be replugged. |
| The copy could not be saved because another copy is already going into that folder (`'busy'` with `folder: true`) | A folder problem, not a Car Thing one: it stays connected, and another folder can be picked. |
| The engine will not take a copy of what is on the Car Thing because it found the installer's layout on it (`'unsupported'` with `unmatched: true`) | "There is nothing on this Car Thing that can be copied". **An install on it did not finish. Go on** asks the engine about the Car Thing on the cable (a plain `flash()`, which writes nothing); only on its `unmatched` answer comes "Finish the install on this Car Thing?", which says there is no copy of it on this page and what that means; only the yes sends a re-flash. **Show Homie its copy first** has the engine read that folder. One that already runs Homie is told it needs nothing. This is the one place an install goes ahead with no copy on the page. |
| The engine will not take a copy and cannot say the layout is this installer's (`'unsupported'` with `unplaced: true`, which can also mean only that the hub could not be asked) | The same screen, saying only that Homie did not find a Car Thing's own layout. "Go on" asks `flash()` plainly, which settles it: the question, or the cannot-finish screen. |
| The engine will not take a copy because this browser began an install on it and it still shows a Car Thing's own layout (`begun: true`, from the copy or from the install) | The same screen, with no way on but **Show Homie the copy you made before**: the engine reads that folder and checks it against the Car Thing. Without that copy the browser cannot finish it, and the manual installer is named. |
| The Car Thing holds neither its own layout nor the one this Homie's installer writes (`unplaced` from `flash()`: no table, a damaged one, other firmware, another build) | "The browser cannot finish this Car Thing": nothing was written, a copy made on this page is kept, and the manual installer (`scripts/flash-panel.sh`) is named as the way out. The screens never say a Car Thing still has its own software unless the engine said so (`otherUnit`). |
| The engine says it has no copy at all on this page (`no-backup` with neither flag) | Back to step 5 for one. The engine keeps the rule on its side as well. |
| The connection stopped during the install and would not come back (`'lost'` with writing begun) | The plug-it-back-in card for an install (above): **The same one is plugged back in** finds it and the install carries on from where it stopped. |
| The page was reloaded, or the browser closed, with a copy finished or an install under way | The first screen offers to carry on (above); the copy's folder is read again first. |
| The install stopped part-way for any other reason (a failed check, something else using it), unless the engine marks it `wrote: false` | The Car Thing is half-written; the copy made earlier is safe and its folder is named. Back to step 3, then step 4, then step 6, where the engine's check decides (next rows). |
| The same Car Thing is back and the engine matches it to its copy | The check passes and the install goes ahead. No second copy. |
| The engine cannot match it, and an install had begun in this run | "Is this the Car Thing you were just installing on?" It explains that an install, finished or not, removes what a copy is matched against, so this is expected for the Car Thing just being installed on. "It is the same one. Install again" re-flashes; "It is a different one" starts over. |
| The engine cannot match it, and no install had begun in this run | "Homie cannot tell which Car Thing this is": nothing was written, its own software is already gone (it runs Homie already, or an install stopped at some other time), and Homie will not write to a Car Thing it cannot match to a copy. No re-flash is offered. |
| The engine finds it is a different Car Thing with its own software on it | Nothing was written. Step 5 for this one, with the earlier folder named as the other Car Thing's and "keep it". This is the answer whether or not an install had stopped before. |
| The screen is still dark long after the first start | "It is still dark": replug and wait, then "Install again", which goes the same way as a stopped install. |
| It still says Pair this panel | "It still says Pair this panel": tethering on, phone close by, choose the name again. |

#### Homie in the flow

He stands under the list of steps with a line and an animation for every
step and every outcome: one table, `GUIDE` in `js/setup.js`. Each row names an
animation from the library in `ui/anim` and a basic one from `js/sprites.js`
to fall back on, so the flow works with or without the library. A few of
them:

| Moment | He says | He does |
| --- | --- | --- |
| Opening | "Let's turn a Car Thing into a Homie panel. Here's what to have ready." | holds up a welcome sign |
| USB mode | "Hold 1 and 4, then plug it in. The screen stays dark." | explores in the dark with a torch |
| Choosing the device | "Looking for it…" | scans the horizon through binoculars |
| Found | "Found it. Hello, Car Thing." | a handshake |
| Copying | "Copying it over. Don't unplug it." | thinks, as he does on a panel that is updating |
| Copy complete | "Every part copied and checked. Keep that folder." | lifts a trophy |
| Installing | "Installing. Don't unplug it, and keep this page open." | thinks |
| Anything that failed | what happened, and that the copy is safe | shakes his head and shrugs |
| Installed | "Homie is on it. It's safe to unplug from the computer now." | confetti |
| First start | "It's starting for the first time. Leave it plugged in. I'll wait with you." | checks the time and taps his foot |
| Pairing | "On its screen I am cupping an ear. Pair it from a phone." | cups an ear, as he does on the panel |
| Done | "A new panel. Welcome to the house." | trophy, then dances |

#### The USB engine

The flow is written against one object, `Homie.flasher`. The real one is
`js/flasher.js`, which has the full account of itself at the top (and more
calls than the flow uses, such as `checkBackup`). What the flow calls:

| Call | What it does |
| --- | --- |
| `supported()` | `{ ok, reason }`. `reason` is `'insecure'`, `'no-webusb'`, `'no-files'` or `null`. |
| `connect({ base, onStatus })` | Opens the browser's device chooser, so it is always called from a click. Resolves to a device `{ name, mode }`, `mode` being `'burn'` (ready), `'normal'` or `'unknown'`. A Car Thing fresh into USB mode is restarted first and the call rejects with `'reconnect'`: the flow shows "Pick it once more" and calls it again from that button. `onStatus` hears `'opening'`, `'starting'`, `'restarting'`, `'ready'`. The device carries nothing that tells one Car Thing from another: the flow never compares devices. |
| `backup(device, { folder, onProgress, onStatus, startOver, signal })` | Copies the stock firmware into `folder` and checks it. Resolves to `{ parts, bytes, unit, resumed, carried, chunked, recovered }`. Progress is `{ part, parts, done, total, phase, partDone, partTotal }`, with `done` and `total` in bytes of the whole backup and `phase` `'read'` or `'check'`. `onStatus(status, more)` hears `'kept'` `{ files, bytes }`, `'chunked'`, `'stalled'` and `'recovered'`, which the flow shows as the line under the bar. "Stop the copy" aborts `signal` (and the Car Thing must then be replugged). After a `'lost'`, or a reload, the flow calls it again with the folder it remembered. `'changed'` gets its own screen; `startOver: true` is sent only on the person's say-so. `'lost'` and `'changed'` carry `kept: { files, of, bytes, file }`, the engine's own note of what a later try will carry on from, and the cards show those figures. |
| `backupProgress(folder)` | The same figures for a remembered folder before anything is connected, or `null` when nothing in it can be carried on. Called after a reload, so the card can say what is safe, or that the copy will start from the beginning. |
| `checkBackup(folder, { onProgress })` | Reads a folder that should hold a finished backup, so the engine counts it on this page. Called only after a reload, for the folder the flow remembered. |
| `flash(device, { base, reflash, resume, onProgress, onStatus })` | Settles which Car Thing this is (above), then runs the installer's steps from `base`. Progress is `{ step, steps, label, done, total, stepDone, stepTotal }`, with `step` 0 while it is checking (the first reading, which recognises the Car Thing, counts its own bytes in `done` and `total`), `done` and `total` otherwise in bytes of the whole install, and `label` a few plain words, shown as they are. `onStatus` hears `'stalled'`, `'recovered'`, `'checking'`, `'kept'` `{ step, bytes }` and `'restarting'`. Rejects with `'no-backup'` and `otherUnit: true` or `unmatched: true` when it will not write. `reflash: true` is sent only on the person's yes to a question, and the question is asked only on `flash()`'s own `unmatched` answer about the Car Thing that is on the cable at that moment. Nothing agreed for one connection is carried to the next. The plug-it-back-in card of an install, and an install picked up after a reload, call `flash()` plainly first and get that question like any other. A try that could not start is tried again the same way while the Car Thing is still connected. `resume: false` is sent only by "Install again" after a finished install that would not start. |
| `disconnect(device)` | Lets go of the device: after an install, after a failure, and when the flow is closed. |

Failures reject with an `Error` whose `code` is `'cancelled'`, `'lost'`,
`'busy'`, `'unsupported'`, `'verify'`, `'reconnect'`, `'no-backup'`,
`'exists'`, `'changed'`, `'disk'` or `'installer'`, and whose `message` is a sentence the
flow shows when it has no words of its own for the code. Two flags decide
where the flow goes next: `replug: true` (only unplugging and USB mode again
will do: back to step 3) and `wrote` (an install had begun: the Car Thing is
half-written). A failure during the install counts as half-written unless the
engine says `wrote: false`, or had only reported its matching step.

What the flow does around those calls: `folder` is a
`FileSystemDirectoryHandle` for a new, empty folder it made inside the one the
person picked with `showDirectoryPicker`. It treats a backup as complete only
if the promise resolved with `parts` and `bytes` above zero and `parts` equal
to the number the progress reports gave. Before the backup it fetches
`meta.json` from `base` itself, so a hub with no installer is found early.
`base` is `/homie/firmware/installer/`, one line in `desktop.html`
(`installerBase`); it is never read from the address, because what is written
to a Car Thing must not be something a link can choose.

`desktop.html` loads `js/flasher.js`, so Add a Car Thing is the real thing
there: it reaches a real Car Thing over USB, copies it and writes to it. The
pretend engine after it stands aside unless the address asks for it
(`?flasher=mock`, or any `?flasher=` settings). A browser too old to read
`js/flasher.js` is left with no engine at all, and the flow then says the
same as for a browser with no WebUSB: use an up-to-date Chrome or Edge. The
screens themselves have only ever been walked with the pretend engine.

#### Rehearsing it with no hardware

`js/flasher-mock.js` is a pretend engine: it touches no device and saves no
file, it only waits and counts. It takes the real engine's place only when
the address asks, `desktop.html?setup=1&flasher=mock`, and never because the
real one is missing: nobody adding a real Car Thing should be walked through
a rehearsal by mistake. With it the flow says "Rehearsal" on every screen, skips the
folder chooser and the installer check, and shows a strip of switches along
the bottom that choose what happens next:

| Switch | Values |
| --- | --- |
| Browser check (`support`) | `ok`, `insecure`, `no-webusb`, `no-files`, `no-installer`, or `real` to look at this browser as a real engine would |
| This computer is (`os`) | `this` (whatever it really is), `windows`, `other`: whether the flow shows its Windows driver step |
| Plugged in next (`connect`) | `burn` (the same Car Thing as last time, in USB mode), `other` (a different Car Thing, never copied), `homie` (a different one that already runs Homie), `partial` (another one, part-way through an install begun some other time, with its copy in a folder this page has never seen), `early` (one whose install, begun from this browser, stopped before its layout changed), `foreign` (one with no readable layout on it), `woke` (the same one, after it has started up normally), `normal`, `unknown`, `cancelled`, `busy`, `lost`. As with a real one, a Car Thing takes two picks (`twice: false` makes it one). |
| The copy (`backup`) | `ok`, `folder` (another copy is already going into the folder picked), `stall` (the link stops, the engine rouses it and carries on carefully), `lost` (the link stops and has to be plugged in again; the copy carries on afterwards), `verify` (fails its check), `busy` |
| The install (`flash`) | `ok`, `hubfail` (the first step is announced and the hub then fails; nothing written), `quiet` (the same, with the Car Thing going quiet), `stall` (the link stops, the engine rouses it and goes on), `lost` (the link stops and has to be plugged in again; the install carries on afterwards), `verify`, `refused` (will not start, and says nothing was written) |
| Each takes (`pace`) | `quick` (a few seconds), `demo` (under a minute), `real` (about eight minutes to copy and eleven to install) |

The pretend engine keeps a pretend desk of Car Things, each with its own
software on it, half-installed, or running Homie, and remembers which it has
copied on this page, so the engine's check comes out as the real one's would:
the same one matches, a different one is refused, one an install has touched
cannot be matched. `Homie.flasher.desk()` shows the desk. The desk, how far
an unfinished pretend copy or install got, and the flow's memory of the
pretend folder are all kept for the tab, so reloading the page part-way
through a copy or an install can be rehearsed too.

Something set to go wrong goes wrong once and is then put back to working, so
the way back can be walked as well (`sticky: true` keeps it failing).
`failAt` (0 to 1) is how far a dropped run gets. The same settings work from
the address, `desktop.html?setup=1&flasher=pace:quick,backup:lost`, and from
the console, `Homie.flasher.options({ flash: 'lost', sticky: true })`.

### The state object

Documented in full at the top of `js/state.js`. In short:

```js
{
  connected: true,
  me: { id, name, label, panel },  // this screen; name is the person, on a phone; panel is a Car Thing's id
  panels: [ { id, name, named, connected, zone, firstSeen, lastSeen } ],   // every Car Thing the hub has met
  zone: { id, name, kind },        // the speaker tuned in to, or null
  zones: [ { id, name, kind, playback, title, listeners, elsewhere } ],   // every speaker
        // elsewhere: null, or { app, playback, title } while another app has that speaker
  displays: [ { id, name, model, kind, showing, problem } ],   // screens the board can go on; [] if the hub does not cast
        // showing: { zone, url } while the board is up there, else null

  // everything below is about the tuned-in speaker
  elsewhere: null,                 // or { app, appId, kind, playback, track, position, positionAt, can, via }:
                                   // music on this speaker that Homie did not start
  playback: 'playing',             // 'playing' | 'paused' | 'stopped'
  track: { id, title, artist, album, source, duration, bpm, genres },   // null when stopped
        // genres: optional list of free-text strings, e.g. ['indie rock']; may be missing or empty
        // duration is 0 when there is no length; album and source may be ''
        // live: true for live radio (no length; position counts from when the song came on)
        // the real hub may add image (a path on the hub) and palette (colours from the artwork)
  position: 41, positionAt: 1766300000000,   // seconds, and when that was sampled
  starting: null,                  // or { title, by, at }: asked for, and the speaker is still waking
  adding: null,                    // or { title, at }: this screen asked for a song and has no answer yet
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
| `starting` set (asked for, speaker still waking) | `warm`, taps his foot while his light comes on |
| `elsewhere` set (another app has the speaker) | `idle`, sitting it out: swings his feet, or twiddles his thumbs while it is paused |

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
| `stalled`, what was starting never began | `oops`, a shake of the head and a shrug | none |
| a song this screen asked for was not added (a notice, not an event) | `oops` | none |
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
  Screens swap instantly; the only CSS animations are a caret, a stepped bar
  and three stepping dots while something is starting. Pressed states have no
  transition: they are drawn in the next frame.
- With reduced motion on (system setting, or the tick box in the demo) each
  mood holds one still pose.

## Placeholders

The speakers, songs, artists, guests, cover art (generated in `js/art.js`) and
the voice recogniser (a script in `js/mock-hub.js`) are all invented, in the
mock and in the pretend hub alike. Nothing is specific to any one home: the
real client finds its hub on whatever host served the page.
