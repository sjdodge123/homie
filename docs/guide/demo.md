# Try it with no hardware

Everything a screen shows can be tried with no hub, no speakers and no Car
Thing. The pages come with a pretend music system: invented songs, invented
speakers, invented guests.

## The demo

Get the code, then either open `ui/index.html` in a browser, or serve the
folder and visit it:

```bash
cd ui
python3 -m http.server 8377 --bind 127.0.0.1
```

Then open `http://127.0.0.1:8377/`.

The demo shows the 800 by 480 panel in a frame, with a second screen beside
it: a guest's phone, another panel, or the board for a TV. Underneath are
buttons for every screen, mood and guest action. Tune both screens in to the
same speaker and press a guest action: both Homies react at the same moment.

Stand-ins for a Car Thing's controls:

| Car Thing | On a desktop |
|---|---|
| Turn the knob | Mouse wheel over the panel, or the left and right arrow keys |
| Press the knob | Enter |
| Preset buttons 1 to 4 | The `1` to `4` keys. Hold `4` to talk. |
| Back | Escape |

When the public site is published together with the demo, the same page is
on the site at `demo/`. See [Publishing this site](publishing-the-site.md).

## Each page by itself

Served the same way, every page runs on the pretend music system when there
is no hub behind it. Add `?mock=1` to be sure of it.

| Page | What it is |
|---|---|
| `panel.html` | The bare panel, as a Car Thing loads it. Add `?pointer=1` to get the mouse pointer back. |
| `phone.html?name=Sam` | The phone remote. |
| `board.html` | The board for a TV. |
| `desktop.html` | The desktop page. |
| `characters.html` | Other takes on the character, side by side. |

## The pretend hub

The demo's pretend music lives inside the page. To try the code that talks
to a real hub, without a music system, there is a pretend hub. It needs Node
and nothing else:

```bash
node ui/dev/fake-hub.js
```

Then open `http://127.0.0.1:8378/panel.html`, `phone.html?name=Sam`,
`board.html` or `desktop.html`.

It is awkward on purpose, in the ways a real music system is: its clock is
wrong, titles are long, one picture is broken, most of its twenty speakers
refuse to be tuned in to, and speakers take three seconds to start. Its
switches are described in `ui/README.md`.

## Rehearse "Add a Car Thing"

Open `desktop.html?setup=1&flasher=mock`, from either of the servers above.

This walks through the nine screens of the guided setup with a pretend USB
flasher. It touches no device and saves no file, and every screen says
"Rehearsal". A strip of switches along the bottom chooses what goes wrong
next, so every way back can be walked.

**Keep `flasher=mock` in the address.** Without it the same page loads the
real flasher, which can reach a Car Thing plugged into the computer. That is
the real thing, described in
[Add a Car Thing from the browser](add-a-car-thing.md).

## A panel with no hub

Firmware built with no `homie.hubUrl` in `firmware/local.nix` runs from the
pages built into it, on the same pretend music. A panel that has a hub
address but cannot find the hub offers the same thing after 45 seconds:
"Press the knob to try Homie without a hub."
