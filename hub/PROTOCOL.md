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

## Not there yet

Voice search needs a speech-to-text step. Until it exists, `voiceStart` sets
`state.voice.phase` to `error` for a moment and then back to `off`.
