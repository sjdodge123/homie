# Prepare a Car Thing

This page turns a stock Spotify Car Thing into a Homie panel. It is the route
that works today: three scripts, run in a terminal on a Mac. Every Car Thing
that runs Homie was set up this way.

The **Add a Car Thing** button on the desktop page is meant to replace the
flashing tools and the flashing script, steps 1 and 5, with screens in a
browser. It drives a real USB flasher now, but nothing has been written to a
real Car Thing with it yet. See
[Add a Car Thing from the browser](add-a-car-thing.md). Steps 2 and 3 below,
the build, are needed either way.

> **Read before you flash anything.**
>
> Installing custom firmware can leave a Car Thing unusable. Only flash one
> you are willing to lose.
>
> The script copies the Car Thing's own software to your Mac before it writes
> anything. **That copy is not a complete way back.** It does not include an
> area of the Car Thing's storage called "reserved", which the tools cannot
> read and which installing Homie overwrites. What that area holds on a given
> unit is not known, and putting a Car Thing back to stock has not been
> proven. Treat the change as one-way.
>
> The only thing in Homie that copies that area is the backup step of
> [Add a Car Thing from the browser](add-a-car-thing.md), which saves the
> first 172 MiB of storage whole. It has been done once on a real Car Thing.
> Restoring from it has not been tried either.
>
> The copy holds the original vendor software and is tied to your device. Keep
> it, keep it private, and never commit or share it. Git ignores the
> `backups/` folder for that reason.

## Why you build your own

A panel has to know where your hub is, and today that address is built into
the firmware. So there is no firmware to download: each home builds its own,
with its hub's address in it.

Everything on this page is typed on the Mac, in the repository's folder.

## 1. Install the flashing tools

```bash
./scripts/setup-flash-tools.sh
```

This installs libusb with Homebrew, makes a Python environment, and fetches
[superbird-tool](https://github.com/ThingLabsOSS/superbird-tool) at a pinned
version. Everything lands in `tools/`, which git ignores. It is safe to run
again.

## 2. Say where your hub is

```bash
cp firmware/local.example.nix firmware/local.nix
```

Open `firmware/local.nix` and set three things:

| Setting | What to put |
|---|---|
| `homie.hubUrl` | Your hub's address as a panel will reach it, with no slash at the end: `"http://192.168.1.10:8380"`. Plain http and the server's address are what panels have been run with. |
| `homie.panelLabel` | What a panel calls itself to a hub that keeps no name for it: `"Kitchen panel"`. See "Another Car Thing" below. |
| `homie.timeUrls` | One or more plain-http addresses on your network to read the time from. A Car Thing has no clock battery and wakes up in the past. The hub's own health address works: `"http://192.168.1.10:8380/homie/health"`. |

Git ignores `local.nix`, so your addresses stay out of the repository.

Leave `homie.hubUrl` out and the panel runs from the pages built into it,
with pretend music. That is a way to try a panel before there is a hub.

## 3. Build the firmware

Start Docker Desktop, then:

```bash
./scripts/build-firmware.sh
```

This copies the pages in `ui/` into the firmware, builds the system inside
the nixos-superbird builder container, and leaves the installer in
`firmware/out/`. The first build downloads a lot. The container runs
privileged, which the build needs.

## 4. Put the Car Thing in USB mode

1. Unplug the Car Thing.
2. Hold preset buttons 1 and 4, the outer two of the four long buttons on
   top.
3. Still holding them, plug it into the Mac with a USB-C to USB-C data cable,
   straight into the computer.
4. Let go. Its screen stays dark.

To check that the Mac sees it:

```bash
cd tools/superbird-tool
../.venv/bin/python superbird_tool.py --find_device
cd ../..
```

You do not have to do this before the next step. The script waits for the
Car Thing to appear, for up to twenty minutes.

## 5. Back up and flash

Pick a short name for this Car Thing. It is only used to name its backup, so
use a new one for every Car Thing: the backup must match the device.

```bash
./scripts/flash-panel.sh kitchen
```

What the script does, in order:

1. **Waits** for a Car Thing in USB mode.
2. **Copies** its stock software into `backups/kitchen-stock`, which takes a
   few minutes and about 3.5 GB, and writes checksums beside it in
   `backups/kitchen-stock.sha256`.
3. **Stops** unless every file the copy should contain is there. Nothing is
   written to the Car Thing before this point. A copy that failed is moved to
   `backups/kitchen-stock.incomplete`.
4. **Checks** that the installer in `firmware/out/` is the version named in
   `firmware/panel.nix`.
5. **Flashes.** About ten minutes. Keep it plugged in and the Mac awake.

To make the copy and stop there:

```bash
./scripts/flash-panel.sh kitchen --backup-only
```

If the copy fails part-way, it is usually the cable or the port. Unplug, go
back to step 4, and run the script again.

## 6. First start

When the script says the Car Thing is flashed:

1. Unplug it from the Mac.
2. Plug it into USB power where it will live, with no buttons held.
3. Wait. **The first start takes several minutes.**

A panel that has no Bluetooth bridge yet shows **Pair this panel**. That is
the next page: [Pair it to a bridge](pair-a-bridge.md).

## Another Car Thing

Repeat steps 4 to 6 with a new name for the backup. One build serves every
Car Thing in the house.

Telling the panels apart is the hub's job. The panel software works out a
short id from the Car Thing's own hardware and sends it to the hub, and the
hub keeps a name for each id: `Panel 1`, `Panel 2`, and so on. See "Panels
and their names" in [Open the hub](open-the-hub.md). Two things about that
are not finished:

- The part of the panel software that sends the id is in the repository but
  has never been built or run on a Car Thing.
- No page lets you change a panel's name yet.

`homie.panelLabel` is what a panel calls itself to a hub that keeps no name
for it. It is built in, so two panels from one build share it.

## What has and has not been proven here

- Backing up a stock Car Thing and flashing it this way has been done, on a
  Mac, in one home.
- The copy leaves out the "reserved" area, as the warning above says.
- Going back to the stock software has not been proven.
- Doing any of this from Linux or Windows has not been tried.
  `scripts/flash-panel.sh` uses `caffeinate` and `shasum`, which macOS has.
- From the browser, one complete backup has been taken from a real Car
  Thing. Nothing has been written to one that way. See
  [Add a Car Thing from the browser](add-a-car-thing.md).
