# What works today

This is the one honest list. Everything Homie is meant to do is here, with
what has been seen working, what is published but not proven, and what is
not there yet. The front page of the site describes where Homie is going.
This page says where it is.

Homie has been built one proof at a time, in one home, by the person who
wrote it. Nobody outside that home has reported setting it up.

## How to read it

| Word | What it means |
|---|---|
| **Works** | Seen working on real hardware with real music, in that one home. |
| **Partly** | Published, and proven only as far as the line says. Read the line. |
| **Not yet** | Do not expect it to work. |

## What is published

| Thing | Where it is |
|---|---|
| The hub, version 0.1.1 | The container image `ghcr.io/sjdodge123/homie-hub`, for amd64 and arm64, with every page inside it. `hub/compose.yaml` runs it beside Music Assistant. See [Start the hub](hub.md). |
| Panel software for a Car Thing | Source only, in `firmware/`. There is no ready-made build to download: each home builds its own, because the hub's address is built in. |
| The Bluetooth bridge for a Linux box | One service file, `bridge/homie-bt-nap.service`. |
| The receiver audio experiment | One script, `capture/live_stream.py`. |

## The hub and the pages

| What | Status | What has been seen |
|---|---|---|
| The hub from the published image | **Works** | Version 0.1.1 runs in the home Homie was written in, on a NAS. `hub/compose.yaml` as downloaded has been started on a developer's machine. The publishing workflow starts the amd64 build and checks it before anything is pushed; the arm64 build is made by emulation and is not started by that check. |
| The hub reading speakers, queues and search from Music Assistant | **Works** | Against a live system with Chromecast speakers and speaker groups. Other kinds of speaker that Music Assistant supports have not been tried with Homie. |
| Screens controlling real music through the hub | **Works** | Volume, live radio and an ordinary song's track bar were confirmed on a Car Thing. |
| Each device getting its own page from the hub's address | **Works** | A phone gets the remote, anything bigger gets the desktop page. A TV has to be given the board's address by hand. |
| Two panels on one hub | **Works** | |
| Voice search from a panel | **Works** | Hold a button, say a song, pick a result. Speech is turned into text by a server in the house, and the music is lowered while Homie listens. |
| Voice search from a phone or a laptop | **Partly** | The pages have it. A browser only allows the microphone on an https address, so it needs an https front such as the one in [Start the hub](hub.md). The pages load through a front of that kind in the home Homie was written in; voice from a phone has not been tried there, and the compose file's own front has only been started on a developer's machine. |
| Updating the hub | **Partly** | `docker compose pull` and `docker compose up -d` fetch the newest release. Seen once, by hand: one home's hub went from 0.1.0 to 0.1.1 by pulling the newer image, and its two panels had rejoined within ten seconds of it starting. Nobody has yet seen an update arrive through an automatic updater. |
| A sign-in | **Not yet** | The hub has none. Anyone who can reach its address can control the music. Keep it on the home network. |

## A Car Thing as a panel

| What | Status | What has been seen |
|---|---|---|
| Linux on a Car Thing, showing Homie's panel | **Works** | Running from a wall charger with no computer attached. |
| The knob, the four preset buttons and touch reaching the page | **Works** | The back button and the small fifth button are confirmed at the Car Thing's kernel and not yet confirmed to reach the page. Nothing on the page depends on either alone. |
| The built-in microphones | **Works** | Four channels, heard by the panel's browser. A spoken test registered clearly above the room's quiet level. |
| A panel finding the hub by itself after a restart | **Works** | |
| A quiet panel handing its screen to Homie, and waking on a touch, a turn or a button | **Partly** | The screensaver works. Under it, panel software up to v0.0.11 lets the Car Thing's screen manager switch the display off after five minutes, and the first 1.7 seconds of knob clicks are then lost while it wakes (measured on one panel). v0.0.12 switches that timer off and has not been run on a Car Thing yet. |
| A name for each panel, kept by the hub | **Partly** | The hub side is in version 0.1.0 and passes its tests: a panel that sends an id is called `Panel 1`, `Panel 2` and so on, and the name outlasts a restart. The firmware that makes a Car Thing send its id is merged but has never been built or run on a Car Thing. No page lets a person rename a panel yet: the hub has the command and no screen offers it. |
| Going back to the stock software | **Not yet** | Never proven, and Homie has no step that does it. See [Prepare a Car Thing](prepare-a-car-thing.md). |

## Setting up a Car Thing

| What | Status | What has been seen |
|---|---|---|
| With the scripts, on a Mac | **Works** | Back up, then flash. This is the only route that has ever put Homie on a Car Thing. Its backup leaves out one area of storage that the install overwrites. See [Prepare a Car Thing](prepare-a-car-thing.md). |
| From the browser, with **Add a Car Thing** on the desktop page | **Partly** | The desktop page drives a real USB flasher. It has been reviewed heavily, and its 144 tests run against a pretend Car Thing. With it, one complete backup has been taken from one real Car Thing. **Nothing has been written to a real Car Thing from a browser yet**, and nothing has been tried on Windows. See [Add a Car Thing from the browser](add-a-car-thing.md). |
| Without building the panel software yourself | **Not yet** | Both routes need a build made with `scripts/build-firmware.sh`, with your hub's address in it. |
| With the scripts, on Linux or Windows | **Not yet** | `scripts/flash-panel.sh` uses two commands that only macOS has. |

## The Bluetooth link

| What | Status | What has been seen |
|---|---|---|
| A panel on the home network through an Android phone | **Works** | Bluetooth tethering, paired by hand. The panel reached devices on the home network through it. |
| A panel on the home network through an always-on Linux box | **Works** | At close range: the panel got its address from the home router and reached the hub, at about 170 KB a second with no lost pings. The panel was paired from its own side, over USB. |
| The link starting by itself and surviving a restart | **Works** | Back on the network about 30 seconds after a restart. |
| The **Pair this panel** screen, the hold-to-pair button and pairing closing by itself | **Works** | On a Car Thing. |
| A device actually pairing through that screen | **Partly** | Seen once: a Linux bridge paired with a panel while its pairing window was open, and the panel was on the network through it a second later. Not seen with a phone, or on a panel straight after its first install. |
| How far a panel can be from its bridge | **Not yet** | Not measured from the places panels are meant to live. |

## Updating a panel

| What | Status | What has been seen |
|---|---|---|
| A change to a page reaching every panel | **Works** | The pages are part of the hub, so upgrading the hub is enough. |
| New panel software by cable | **Works** | `scripts/push-firmware.sh`. This is how panels have been changed so far. |
| A panel updating itself from the hub | **Partly** | The hub holds signed builds, and a panel plugged into any computer offers the newest on its own screen. Seen once, on one panel: it offered the update, the knob accepted it, it was on the new version about twenty seconds later and still on it after a restart. Putting the old software back after an update that fails has only been run against stand-in tools. See [Update a panel](updating.md). |

## Speakers and screens

| What | Status | What has been seen |
|---|---|---|
| Showing a speaker that another app is using | **Partly** | The panel, the phone and the desktop page say which app has a speaker, and pressing play there takes the speaker over. The hub's part is proven against stand-ins shaped like what Music Assistant reports. The pages were checked against a pretend hub. It has not been recorded working with a real cast from another app. |
| The board in a TV's own browser | **Partly** | The board is an ordinary page: open its address by hand. Which TV browsers cope with it has not been tried. |
| The board on a Chromecast screen | **Partly** | The desktop and phone pages can put the board on a screen and take it off. The hub has shown the board on two real screens, a Chromecast Ultra and a Nest Hub; it took about seven seconds to appear. Other screens are untried, and the buttons on the pages were built against a pretend hub. See [Open the hub](open-the-hub.md). |
| Whatever a receiver is playing, on other speakers | **Not yet** | An experiment only. A test tone from `capture/live_stream.py` reached one real speaker through Music Assistant, about five seconds behind its source. Nothing has been captured from a real audio input, and no way of doing this has been chosen. |
| A phone as the speaker, or as the link to a Bluetooth speaker away from the hub | **Not yet** | Only the demo's pretend house offers it. The real hub offers the speakers Music Assistant reports. |

## What the pictures and the demo are

The demo and the screenshots on the site run on pretend music. They show the
real pages, and every song, speaker and guest in them is invented. They are
not evidence that anything on this page works. See
[Try it with no hardware](demo.md).

## Risks, in one place

- **Flashing can leave a Car Thing unusable.** Only flash one you are
  willing to lose.
- **A return to stock is not guaranteed.** See the warning at the top of
  [Prepare a Car Thing](prepare-a-car-thing.md).
- **The hub has no sign-in.** Do not forward a port to it or publish it
  through a tunnel.
- **Expect steps that have only been done once.** Each page of this guide
  says which.
