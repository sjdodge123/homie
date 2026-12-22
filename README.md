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
- [x] Two panels on one hub
- [x] An always-on Linux box as the Bluetooth bridge, in place of a phone
      (a panel got its address from the home router through it and reached
      the hub; about 170 KB a second, no lost pings at close range). The
      service is in `bridge/`. A panel is paired from its own side over USB.
- [ ] Find how far a panel can be from the bridge
- [ ] A panel with no bridge paired shows how to pair it, and holding the
      small fifth button for five seconds opens pairing again on a panel
      that has one. The bridges it already has are kept; pairing closes by
      itself after three minutes, or on a second hold. Homie cups an ear
      while pairing is open, thinks while a device is part-way through, and
      cheers when it has paired. (On a Car Thing: the hold, the screen and
      pairing closing by itself all work. Not yet seen there: a device
      actually pairing through the screen, on a new panel or after a hold.)
- [ ] Update a panel without the build machine: the hub holds signed
      builds, and a panel plugged into any computer offers the newest on
      its own screen (written; the hub side runs live, the panel side has
      only run against stand-in tools)
- [ ] Show the now-playing board on a Chromecast screen (the hub lists the
      screens and has commands to show and stop the board; proven with
      stand-ins and by listing real screens, never yet shown on one)
- [ ] Notice music a speaker is playing that Homie did not start, such as a
      cast from another app (in the hub's state; proven with stand-ins, not
      yet seen with a real cast, and no screen shows it yet)
- [ ] Capture receiver audio and play it on other groups (`capture/` holds
      a small stream server proven with test signals only)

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
- **The panel's browser keeps its own pages for years.** Files in the Nix
  store are all dated 1970, and a browser treats a page that old as never
  changing. A panel went on showing the waiting page it was first flashed
  with through three firmware updates, while `curl` on the panel showed the
  new one. The kiosk now gives each build its own browser cache. When a
  change to a panel page seems to do nothing, check what the browser itself
  has, through its debugging port, not what the web server sends.
- **Stock nixos-superbird breaks the host's internet on macOS** while the
  panel is plugged in. `firmware/flake.nix` turns off the DHCP options that
  cause it.

## Updating panels

A panel is first flashed, and can always be changed, over its cable from the
machine that builds the firmware (`scripts/push-firmware.sh`). After that it
can also update itself from the hub:

1. `scripts/publish-firmware.sh` builds the firmware, signs it and uploads
   it to the hub. The first run makes a signing key and an upload token in
   `firmware/keys/` (ignored by git; keep the key, and keep it private).
   Copy the upload token into the hub's firmware folder as `upload-token`,
   and install that first build on each panel by cable so it has the
   matching public key.
2. Plug a panel into any computer's USB port. If the hub holds a later
   version than the panel runs (`superbird.version` in
   `firmware/panel.nix`, so raise it before publishing), the panel says
   "Update ready". The knob installs it; back leaves it for later.

The cable is the cue and the power. The build itself comes from the hub
over the panel's Bluetooth link, because a computer does not pass a
panel's traffic on unless it has been set up to. A small change takes
seconds; a change to something large, such as the browser, is hundreds of
megabytes and takes the best part of an hour. The panel has to be in reach
of its bridge.

A panel only accepts builds signed with the key in its own firmware, so the
hub cannot give it anything else. A download that stops changes nothing. If
the new version's screen or Bluetooth link does not come back within three
minutes, the panel returns to the version it had and does not offer that
build again. A change to the kernel still needs a reflash.

## A name and https at home

Panels reach the hub by its address and plain http, and need nothing more.
People are better served by a name, and a desktop or phone browser only
allows the microphone on an https page, so voice search there needs one.

The hub's plain address already gives each device its page: a phone gets
the remote, anything bigger gets the panel filling the window. To put that
behind `https://homie.example.com` for the house only:

1. Run a stock nginx with `hub/web/nginx.conf` and a certificate for the
   name. A certificate for a name that only resolves at home has to come
   from a DNS challenge; one you already renew for the domain will do.
2. Give that container ports 80 and 443 on an address inside the house that
   the router forwards nothing to. If the server's own web ports are taken
   (a NAS's own pages usually hold them), give the container an address of
   its own with a macvlan network, plus an ordinary bridge network to reach
   the hub by, since a macvlan container cannot talk to its own host.
3. Point the name at that address in the home's own DNS only.

Nothing here is reachable from outside, so the hub still has no sign-in.
Do not publish the name through a tunnel or a forwarded port without
putting one in front of it.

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
