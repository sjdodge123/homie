# Hub protocol

How a Homie screen (panel, phone or board) talks to the hub. The hub keeps
the state object described at the top of `ui/js/state.js` up to date for each
screen and accepts the commands listed at the top of `ui/js/mock-hub.js`.

## Finding the hub

The hub serves the pages in `ui/` itself, so a page served by the hub talks to
the same host. A page can tell it is being served by a hub by fetching
`/homie/health`, which returns `{"ok": true, "name": "homie-hub", ...}`.
Opened from a file, or with `?mock=1`, a page uses the mock hub instead.

## Connection

One WebSocket per screen at `/homie/ws` (same host and port as the page). All
frames are JSON text.

### Screen to hub

```json
{"t": "hello", "kind": "panel", "label": "Hall panel", "name": null, "zone": null}
```

Sent once, first. `kind` is `panel`, `phone` or `board`. `name` is the
person's name on a phone and `null` on a shared screen. `zone` is the speaker
to tune in to straight away, or `null`.

A Car Thing may add `"panel"`, the id that says which panel it is: see
"Panels and their names" below. It is optional, and a screen that leaves it
out is treated as screens always were.

```json
{"t": "cmd", "id": 7, "name": "setVolume", "args": {"volume": 55}}
```

`id` is optional. When present the hub answers with a `reply` carrying the
same id. Commands and their arguments:

| name | args | notes |
|---|---|---|
| `tuneIn` | `zone` | speaker id from `state.zones` |
| `tuneOut` | | |
| `play`, `pause`, `toggle`, `stop` | | |
| `next`, `previous` | | |
| `setVolume` | `volume` 0 to 100 | |
| `nudgeVolume` | `delta` | relative change |
| `playQueueItem` | `index` | index into `state.queue` |
| `boost` | `index` | move a queued song up one place |
| `enqueue` | `track` | a track object from a search; only `id` is used |
| `search` | `text` | reply `result` is a list of tracks |
| `playPick` | `id` | one of `state.picks` |
| `voiceStart`, `voiceStop`, `voiceCancel` | | |
| `voicePick` | `index` | index into `state.voice.results` |
| `setName` | `name` | change the guest name of this screen |
| `renamePanel` | `panel`, `name` | name a panel; see "Panels and their names" |
| `forgetPanel` | `panel` | drop a panel that has gone for good |

```json
{"t": "ping", "at": 1766350000000}
```

`at` is the screen's `Date.now()`. Used to measure the clock offset below.

### Hub to screen

```json
{"t": "welcome", "id": "c12", "serverTime": 1766350000123}
```

Sent in answer to `hello`. `id` is this screen's id and matches `state.me.id`.

```json
{"t": "state", "state": { }}
```

The whole state object for this screen, sent whenever anything in it changes.
It is small, and the hub only sends it when it differs from the last one sent.

```json
{"t": "reply", "id": 7, "ok": true, "result": null}
{"t": "reply", "id": 8, "ok": false, "error": "That speaker is not available."}
```

```json
{"t": "pong", "at": 1766350000000, "serverTime": 1766350000140}
```

## Clocks

`state.positionAt` and `state.event.at` are the hub's clock, in milliseconds.
Panels have no clock battery and can be seconds or years out, so a screen must
not compare them with its own `Date.now()` directly. Measure the offset from
`ping` and `pong`:

    offset = serverTime - (sentAt + receivedAt) / 2

and add `-offset` to `positionAt` and `event.at` before putting them in the
store, so the rest of the UI can keep using `Date.now()`. Measuring again every
minute or so keeps screens dancing in step.

## Additions to the track object

Tracks from the hub may carry three fields beyond those in `state.js`:

- `image`: the artwork's address, or absent. It is a path on the hub itself
  (`/homie/art/...`), because a panel on a Bluetooth bridge may reach the home
  network but not the internet. Pictures from Music Assistant are asked for at
  256 pixels.
- `live`: `true` for a live stream such as a radio station. `duration` is then
  0 and there is no position to show: `position` and `positionAt` count from
  when the current song came on, so a screen can show how long it has been
  playing but not how long is left. Each song on a station has its own `id`.
- `palette`: colours taken from the artwork, when the music system offers
  them: `{background_dark, background_light, primary, accent, on_dark,
  on_light}`, each `[r, g, b]`.

For tracks from a search, `id` is the music system's address for the item. For
the playing track and queued tracks it is the queue item id.

## Starting something

A speaker can take several seconds to wake and begin a stream. So a press is
never met with silence, `state.starting` is set the moment the hub asks the
music system to play something that is not playing yet:

    "starting": {"title": "Party Starter", "by": null, "at": 1766350000000}

It is `null` otherwise, and goes back to `null` when the music begins. `at` is
the hub's clock, like `positionAt`. If nothing has begun after 25 seconds the
hub clears it and emits a `stalled` event with the same `title`. A screen
should also react to its own press at once, without waiting for the state.

## A song that would not play

The music system passes over a song it cannot play (the service refused it, a
sign-in ran out) and tells nobody. On a screen that looks like a song appearing
and then vanishing. The hub works out when it has happened and emits an
`unplayable` event with the song's `title`. It says so when:

- a song that a screen asked for by name was not the one that came on;
- a song came up and the queue moved to the next one within 30 seconds, with
  none of it heard, and no screen had skipped it;
- the music system marks a queued song as unavailable. Such a song is also
  left out of `queue`.

The second of these is a judgement: somebody skipping from another app before
a song has begun looks the same.

## Adding a song

`enqueue` and `voicePick` are answered when Music Assistant has taken the
song, which can be many seconds for a streaming song. The hub answers them
in the background, so the screen's pings are still answered meanwhile. A
screen should show that the add is on its way until the reply arrives, and
give it longer than other commands.

- **It worked.** The reply is `ok`. An `added` event follows once the song
  has a row in the queue, with `title`, `by` (the guest's name, or null from
  a panel) and `qid`, the new row's id, so a screen can point it out. If the
  hub cannot find the row within about four seconds it sends `added` with a
  null `qid`. On a speaker that was stopped the song is played, not queued:
  `added` is sent at once with a null `qid`, and `starting` is set.
- **It was refused.** The reply has `ok` false and an `error` to show. No
  `added` event follows and nothing was added.
- **It was asked for twice.** The same song from the same screen while the
  first add is still unanswered is refused with "That one is already on its
  way.", so a second press cannot add it twice.

## Music that Homie did not start

Somebody casts from another app to a speaker, or asks the speaker itself for
a song. The speaker is busy, and Homie's queue for it knows nothing of it.
The hub reads this from what Music Assistant reports about each player, and
says so in the state:

- Each entry in `zones` for such a speaker carries `elsewhere`: `app` (a
  name to show, such as "Spotify"), `playback` and `title` (empty when the
  app does not say).
- For the speaker a screen is tuned in to, `state.elsewhere` is the whole
  picture, or null: `app`, `appId`, `kind` (`app`, `input` or `source`),
  `playback`, `track` (shaped like any other track, or null), `position`
  and `positionAt`, `can` (`pause` and `skip`), and `via` (a group's id when
  the speaker is only following that group).

Nothing is controlled through this: it is what is there, not a way to change
it. Starting something from Homie on that speaker takes it over, and the
other app's session cannot be handed back afterwards.

## The board on a Chromecast screen

`state.displays` lists the screens the board can be shown on: `id`, `name`,
`model`, `kind`, `showing` (`zone` and `url`, or null) and, when a screen
keeps closing the board, `problem`. It is empty on a hub that does not cast.

| Command | Arguments | |
|---|---|---|
| `showBoard` | `display`, `zone` (optional) | puts the board on that screen, following `zone` or the asker's own speaker |
| `stopBoard` | `display` | takes the board off; `stopped` is false if it was not there |

Both take seconds and are answered in the background. A screen that is busy
with another app is refused with a sentence to show; the hub never takes a
screen over. The board is opened at the hub's own address (`HOMIE_CAST_URL`),
because a Chromecast does not use the home's name server. A Cast device runs
one app at a time, so the board belongs on a screen that is not one of the
speakers the music is on.

## Panels and their names

Every Car Thing runs the same firmware, so nothing built into a panel says
which one it is. The hub tells them apart and keeps a name for each, which
the panel shows on its own screen.

### Which panel is which

A panel works out an id from its own hardware when it starts
(`firmware/panel/identity.sh`): 16 characters, a one-way digest of the serial
number set at the factory. It is the same after a restart, a firmware update
and a fresh flash, and differs from panel to panel. The serial itself never
leaves the panel. (A panel whose hardware gives no serial uses its factory
Bluetooth address the same way, and failing that a random id it keeps, which
a fresh flash replaces.) The panel's waiting page puts the id in the address
of the page it opens, `panel.html?panel=<id>`, and that page sends it in
`hello`:

```json
{"t": "hello", "kind": "panel", "label": "Panel", "name": null, "zone": null, "panel": "0a1b2c3d4e5f6071"}
```

The hub takes any id of 8 to 64 characters from `A-Z a-z 0-9 _ -`, and only
from a screen whose `kind` is `panel`. Anything else is ignored and the screen
is treated as one that gave none. The id is not a secret and proves nothing:
it only chooses which name the hub uses.

The first time the hub meets an id it makes up a name, "Panel" and the lowest
number not in use: `Panel 1`, `Panel 2`. From then on:

- `state.me.label` for that panel is the name the hub keeps, whatever `label`
  the panel sent. It changes as soon as the panel is renamed.
- `state.me.panel` is the id, and `null` for every other screen.

A screen that sends no id (a panel on older firmware, or `panel.html` opened
in a browser) connects and works as before: `state.me.label` is the `label`
it sent, `state.me.panel` is `null`, and it is not in the list below.

### The list

`state.panels` lists every panel the hub has met, connected now or not, in
order of name. Every screen gets it.

```json
"panels": [
  {"id": "8192a3b4c5d6e7f8", "name": "Bar", "named": true, "connected": true,
   "zone": "kitchen", "firstSeen": 1766350000000, "lastSeen": 1766390000000},
  {"id": "0a1b2c3d4e5f6071", "name": "Panel 1", "named": false, "connected": false,
   "zone": null, "firstSeen": 1766340000000, "lastSeen": 1766380000000}
]
```

- `id`: what to pass to the commands below.
- `name`: what the panel goes by, 1 to 30 characters.
- `named`: `false` while it still has a name the hub made up. A page can use
  it to ask for a proper one.
- `connected`: the panel is talking to the hub now.
- `zone`: the id of the speaker it is tuned in to, as in `state.zones`, or
  `null` when it is on none or not connected.
- `firstSeen`, `lastSeen`: the hub's clock, in milliseconds (see "Clocks").
  `lastSeen` is when the panel last connected or went away, so for one that
  is not connected it says how long it has been gone.

To find a screen's own row, look for `state.me.panel` among the ids.

In the pages, `js/hub-client.js` turns `firstSeen` and `lastSeen` into the
screen's own clock, as it does `positionAt`, and offers the two commands
below as `hub.renamePanel(id, name, done)` and `hub.forgetPanel(id, done)`.
The pretend hub in `js/mock-hub.js` has the same list, starting with three
made-up panels, and the same two commands with the same answers.

### Renaming and forgetting

| Command | Arguments | |
|---|---|---|
| `renamePanel` | `panel`, `name` | gives the panel that name; `result` is `{"id", "name", "named"}` as they now are |
| `forgetPanel` | `panel` | drops the panel and its name; `result` is `{"forgotten": true}` |

Any screen may send either, for any panel in the list: the hub has no idea
who is asking. Both are answered at once, and the new list follows in the
next `state`.

`renamePanel` tidies the name before keeping it: spaces at the ends go, runs
of spaces become one, characters that cannot be shown become spaces, and it
is cut to 30 characters. Show `result.name`, not what was typed. An empty
name is not an error: it puts back a name of the hub's own making and sets
`named` to `false`. It is refused, with a sentence to show, when:

- another panel already has that name, whatever the capitals: "Another panel
  is already called Bar."
- the id is not in the list: "That panel is not one this hub knows."

`forgetPanel` is for a panel that has gone for good. It is refused when:

- the panel is connected: "That panel is connected now. It can be forgotten
  once it is unplugged." Forgetting it would do nothing a person could see,
  because the hub would meet it again at once under a made-up name.
- the id is not in the list: "That panel is not one this hub knows."

A forgotten panel that turns up later is met as a new one and gets a new
made-up name.

### Where the names are kept

In `panels.json` in the folder named by `HOMIE_STATE_DIR`, so they are still
there after the hub restarts. With that unset the hub says so in its log at
start-up and keeps names only until it stops; panels then get made-up names
in whatever order they come back. The hub remembers at most 100 panels. A
new one beyond that is treated as a screen that gave no id.

## Panel firmware

When the hub is given a folder to keep builds in, it is a shelf for panel
firmware. `GET /homie/firmware/latest.json` names the newest build:
`version`, `system` (its store path) and `published`; 404 when there is
none. `/homie/health` carries the same version as `firmware`. The build
itself is an ordinary Nix binary cache under `/homie/firmware/cache/`.

Publishing is a `PUT` to the same addresses with `Authorization: Bearer`
and the hub's upload token. Only the file names a binary cache uses are
taken, and `latest.json` last, once the build it names has arrived. The hub
does not check signatures: panels do, against a key in their own firmware.

## Voice search

Press-to-talk, used only to fill in a search. `/homie/health` reports
`"voice": true` when the hub has a speech-to-text server to use.

1. The button goes down: the screen sends `voiceStart`. The hub lowers the
   speaker (`state.ducked` is true, `state.outputVolume` drops, `state.volume`
   keeps the level people set), sets `state.voice.phase` to `listening` with
   this screen as `owner`, and emits a `voice` event. Start recording when the
   state says `listening`, so the music is already down.
2. The button comes up: the screen sends `voiceStop`, then uploads what it
   recorded:

       POST /homie/voice/<screen id>
       Content-Type: audio/webm        (whatever the recorder produced)
       <the recording as the body>

   Compressed audio is best on a Bluetooth link: `MediaRecorder` with
   `audio/webm;codecs=opus` gives a few kilobytes per second. WAV, Ogg, MP4
   and MP3 are also accepted. The limit is about 3 MB.
3. The hub raises the music again, sets `phase` to `thinking`, turns the
   recording into text and searches for it.
4. `phase` becomes `results`, with `text` (what will be searched for, lead-in
   words such as "play" removed) and `results` (tracks). `voicePick` with an
   `index` adds one to the queue and closes the search. `voiceCancel` closes
   it. Results close by themselves after a minute.

If nothing was heard, or the speech server fails, `phase` is `error` for a few
seconds with a sentence in `text` to show, then `off`. With no speech server
set up, `voiceStart` goes straight to that `error`.

Only the screen that started a voice search may upload to it. Other screens on
the same speaker see Homie listen and the volume lowered. If that screen goes
away mid-search the hub closes the search and restores the volume. A volume
change made while the music is lowered is remembered and applied afterwards.

The microphone is only available to a page the browser considers secure. A hub
on a home network is plain http, so a kiosk must be started with the hub's
address marked as trusted (the panel firmware does this). On a phone, voice
search needs the hub to be served over https; until then, hide the button
there when `navigator.mediaDevices` is missing.
