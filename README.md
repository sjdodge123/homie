# Homie

Homie turns discontinued Spotify Car Things into shared music control panels
for your home. Put a few around the house and every one of them, plus your
phone, shows and controls the same live queue on your speakers.

Homie is also the little pixel-art robot who lives on the screen. He dances
when music plays, naps when it stops, and listens when you ask him to find a
song.

> **Status: early proof of concept.** Nothing here is ready to install yet.
> The pieces below are being proven one at a time.

## The idea

Walk into a room, tune in to the speaker that's playing there from whatever
screen is nearby, and join in. A Car Thing on the shelf, the TV, or the phone
in your pocket all show the same Homie and the same queue. When a guest adds
a song, skips, or turns it up, Homie reacts on every screen tuned in, so
people see that what they did landed.

That holds for a holiday party in the living room, a game night in the
basement, a Bluetooth speaker by the playground, or a phone playing by the
campfire.

## What it is meant to do

- **Tune in from anything.** Each speaker or speaker group has its own queue.
  Any screen can tune in to one and control it.
- **Many screens, one queue.** A self-hosted hub owns each queue, so every
  panel and phone tuned in stays in sync without talking to each other.
- **Guests are part of the show.** Every guest action plays its own Homie
  animation on the screens tuned in.
- **He dances to the genre.** Homie moves differently for rock, jazz, hip-hop
  and so on. Streaming services report genre unevenly, so genres are grouped
  into a handful of dance styles with a default for anything unknown.
- **Goes where the music goes.** A phone can be the screen, the speaker, or
  the link to a Bluetooth speaker when there is no panel around.
- **Use what you already stream.** The hub is designed around
  [Music Assistant](https://www.music-assistant.io/), which brings services
  such as Spotify, Pandora and YouTube Music to Chromecast speaker groups.
- **Guest-proof.** A screen someone can walk up to at a party and use with no
  instructions: what's playing, what's next, volume on the knob, skip, search.
- **Voice search.** Press to talk, and Homie turns what you say into a
  search. The music lowers while he listens.
- **Cable-free panels.** The Car Thing has no Wi-Fi, so each panel reaches the
  hub over Bluetooth through a nearby bridge, such as a Raspberry Pi, a Linux
  box, or an Android phone. Only a power cable is needed.
- **Big screens too.** The same now-playing and up-next view can be shown on
  Chromecast-enabled displays.
- **Line-in sources.** Audio from a receiver, such as a record player, can be
  captured and sent to other speaker groups.

## How the pieces fit

| Piece | Role |
|---|---|
| Hub | Always-on server. Runs Music Assistant and serves the panel page. |
| Panel | A Car Thing running Linux with a fullscreen browser pointed at the hub. |
| Bridge | Any always-on device with Bluetooth that passes traffic between panels and the hub. |
| Speakers | Chromecast speakers and groups, controlled through the hub. |

Nothing about any particular home is built in. Addresses, device names and
accounts live in local config files that are ignored by git.

## Proofs of concept

- [x] Back up a stock Car Thing
- [x] Flash Linux and show a web page over USB
- [x] Read the knob, buttons and touch from the page
- [x] Record from the built-in microphones (four channels; a spoken test
      registered clearly above the room's quiet level)
- [x] Network over Bluetooth to a bridge (tethered to an Android phone by
      hand; reached devices on the home network through it)
- [x] Make the Bluetooth link start by itself and survive a restart (back
      on the network about 30 seconds after a restart)
- [x] Let the panel's browser hear the real microphones
- [x] Show the Homie panel prototype on a Car Thing
- [x] Run a panel from a wall charger with no computer attached
- [x] Hub service reading real speakers, queues and search from Music
      Assistant (tested read-only against a live system)
- [x] Screens controlling real music through the hub (volume, live radio
      and a normal song's track bar confirmed on a Car Thing)
- [x] Panel finds the hub by itself after a restart
- [x] Voice search from the panel: hold a button, say a song, pick a result
      (local speech-to-text, music lowered while listening)
- [ ] Capture receiver audio and play it on other groups

### What the panel looks like to a web page

Measured on a Car Thing running the test firmware in `firmware/`:

| Thing | What the page sees |
|---|---|
| Screen | 800 x 480 viewport, pixel ratio 1 |
| Browser | Chromium 131 |
| Preset buttons | `keydown` and `keyup` with keys `1` to `4` |
| Knob turn | `wheel` events with `deltaY` 0 and `deltaX` of +120 per click clockwise, -120 anticlockwise |
| Knob press | `Enter` |
| Back button | `Escape` at the kernel level; not yet confirmed in the page |
| Small fifth button | `M` at the kernel level; not yet confirmed in the page |
| Touch | Normal touch events, coordinates match the screen |
| Microphones | ALSA capture device `hw:0,0`, four channels, quiet without gain |

### Things that bite

- **Use a direct USB-C to USB-C data cable.** With a USB-A cable and adapter
  the Car Thing was detected but dropped off USB when entering burn mode.
- **The first boot after flashing takes several minutes.**
- **Stock nixos-superbird breaks the host's internet on macOS** while the
  panel is plugged in. `firmware/flake.nix` turns off the DHCP options that
  cause it.

## Getting the flashing tools

```bash
./scripts/setup-flash-tools.sh
```

This installs libusb, a Python environment, and
[superbird-tool](https://github.com/ThingLabsOSS/superbird-tool) into
`tools/`. Back up your device before flashing anything: the backup is the only
way to return to stock, and it must never be committed or shared.

## Risks

Flashing custom firmware can leave a device unusable. Take a full backup
first, and only flash a device you are willing to lose.

## Credits and license

Homie builds on years of community work on the Car Thing. See
[CREDITS.md](CREDITS.md).

Licensed under the [Apache License 2.0](LICENSE). Homie is not affiliated
with Spotify.
