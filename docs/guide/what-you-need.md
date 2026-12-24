# What you need

Homie has only been set up in one home, so this list is what that home used
and what the scripts ask for. Where something else ought to work but has not
been tried, it says so.

## For the hub

| You need | Why |
|---|---|
| A computer that is always on, running Linux, with Docker and Docker Compose. A NAS that runs Docker counts. Its processor can be either common kind, amd64 or arm64. | The hub and Music Assistant run as containers. `hub/compose.yaml` gives both the host's own network, which they need to find speakers and screens, and that is a Linux feature. Docker Desktop on a Mac or Windows will not do: see "The network" in [Start the hub](hub.md). |
| Speakers that [Music Assistant](https://www.music-assistant.io/) can play to, on the same network as that computer. | Homie controls music through Music Assistant. It has been used with Chromecast speakers and speaker groups. |
| An account with a streaming service that Music Assistant supports. | Something to play. You sign in inside Music Assistant, not in Homie. |

That is enough for [the hub](hub.md) and for phones, laptops and TVs.

## For each Car Thing

| You need | Why |
|---|---|
| A Spotify Car Thing you are willing to lose. | Flashing custom firmware can leave it unusable. See the warning in [Prepare a Car Thing](prepare-a-car-thing.md). |
| A USB-C to USB-C cable that carries data, plugged straight into the computer. | With a USB-A cable and an adapter the Car Thing was detected, then dropped off USB part-way. No hub either. |
| A Mac with [Homebrew](https://brew.sh), Python 3, `git` and Docker Desktop. | The flashing tools are installed with Homebrew, and `scripts/flash-panel.sh` uses two commands that only macOS has. The firmware is built inside a Docker container that needs to run privileged. |
| Several gigabytes of free disk on that Mac. | The build downloads a lot the first time, the finished installer is about 3 GB, and each Car Thing's backup is a few gigabytes more. |
| A USB power supply where the panel will live. | A panel has run from a wall charger with no computer attached. |

Flashing from Linux or Windows is not covered: `scripts/flash-panel.sh` would
need changing first. `scripts/setup-flash-tools.sh` does have a Linux branch
for installing the tools themselves.

The desktop page's **Add a Car Thing** button is a second way to do the
backing up and flashing, from Chrome or Edge on a laptop or desktop, with no
flashing tools installed. It still needs the firmware built as above, and
nothing has been written to a real Car Thing with it yet. What it needs and
how far it has been taken are in
[Add a Car Thing from the browser](add-a-car-thing.md).

## For the Bluetooth bridge

A Car Thing has no Wi-Fi. It reaches the hub over Bluetooth, through a device
that shares its network connection. You need one of these within Bluetooth
reach of each panel:

- **An Android phone with Bluetooth tethering**, on the home Wi-Fi. Good for
  trying it. A phone leaves the house, so it is not a permanent answer.
- **An always-on Linux box with a Bluetooth adapter**, `bluez` and
  `bluez-tools`, and a network bridge interface (such as `br0`) on the home
  network. This is the permanent answer. A Raspberry Pi is the usual
  example of such a box; the one that has been tried is another always-on
  Linux box.

How far a panel can be from its bridge has not been measured. See
[Pair it to a bridge](pair-a-bridge.md).

## Optional: voice search

| You need | Why |
|---|---|
| A computer with a processor that has AVX, to run the speech-to-text container. | Many small NAS boxes lack AVX. The container can run on another machine and the hub be pointed at it. |
| For voice search on a phone or laptop: an https address for the hub. | Browsers only give a page the microphone on https or on `localhost`. A panel does not need this. The README's "A name and https at home" shows one way. |

## What you do not need

- A Spotify account. Homie is not affiliated with Spotify and uses none of
  its software on the Car Thing.
- Anything in the cloud. Nothing in Homie is reachable from outside the
  house, and the hub has no sign-in, so keep it that way.
