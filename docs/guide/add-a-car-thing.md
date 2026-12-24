# Add a Car Thing from the browser

The desktop page has an **Add a Car Thing** button. It walks through backing
up a Car Thing, installing Homie on it and pairing it, with the browser
talking to the Car Thing over USB. No flashing tools are installed on the
computer.

> **Read this before you press Install.**
>
> **Nothing has been written to a real Car Thing from a browser yet.** If you
> install this way, you are the first.
>
> What has been done: the flasher has been reviewed heavily and is tested
> against a pretend Car Thing. With it, one complete backup has been taken
> from one real Car Thing. That is all.
>
> The route that has put Homie on a Car Thing is the scripts in
> [Prepare a Car Thing](prepare-a-car-thing.md). The same warning applies to
> both: flashing can leave a Car Thing unusable, and a return to its stock
> software is not guaranteed. Only flash one you are willing to lose.

## Exactly where it stands

| What | Status |
|---|---|
| Review | The USB code (`ui/js/flasher.js`) has been through several independent reviews. What they found was fixed, apart from the gaps listed below. |
| Tests | 144 tests run it against a pretend Car Thing, a pretend folder and a pretend hub. Four of them compare it with a built installer and the flashing tools, and are skipped where those are not on disk. The tests show what the code does. They do not show that a real Car Thing behaves like the pretend one. |
| Backing up a real Car Thing | Done once, on one Car Thing, from the project's own test page (`ui/dev/flasher-bench.html`), not from the guided screens. That Car Thing's USB connection stalled every few minutes, and a replug brought it back each time. |
| Writing to a real Car Thing | **Never done.** |
| The guided screens with a real Car Thing | **Never done.** The screens have only been walked with a pretend flasher behind them. |
| Windows | **Nothing has been tried.** The driver step below is written from how Windows and the Zadig tool work, not from doing it. |
| Other computers | The one real backup was made on a Mac. No other kind of computer is on record as tried. |

## What you need

- **Chrome or Edge, on a laptop or desktop.** They are the browsers that can
  reach a USB device from a page. Safari, Firefox, phones and tablets cannot.
- **The desktop page on an https address,** or opened on the computer that
  runs the hub as `http://localhost:8380/desktop.html?setup=1`. A browser
  does not let a page on plain http reach USB. For https, see "A name and
  https at home" in the [README](../../README.md).
- **A USB-C to USB-C cable that carries data, plugged straight into the
  computer.** No USB-A adapter and no hub.
- **About 4 GB free** on the computer for the backup.
- **Panel software on your hub.** The hub's image does not contain any. It
  gets there when you build it and run `scripts/publish-firmware.sh`, as
  described in [Update a panel](updating.md). So this route does not spare
  you the build in [Prepare a Car Thing](prepare-a-car-thing.md) today: it
  replaces the flashing tools and the flashing script, not the build.
- **On Windows, a driver, once per computer.** See below.
- **A Bluetooth bridge** for the panel to use afterwards. See
  [Pair it to a bridge](pair-a-bridge.md).

If the hub holds no panel software, the second screen says "This Homie has
nothing to install yet" and tells you to update the hub. Updating the hub
does not put any there. Publishing a build does.

## What the screens do

There are nine, and each says what to do on the screen itself.

| Step | What happens |
|---|---|
| 1. What you need | The list above, in short. |
| 2. Check this browser | It checks that the page can reach USB, can save into a folder, and that the hub has panel software to install. |
| 3. USB mode | Unplug the Car Thing, hold preset buttons 1 and 4, plug it in while holding them, then let go. Its screen stays dark. |
| 4. Connect | You pick the Car Thing in the browser's own list of USB devices, where it is called GX-CHIP. The browser asks twice, because the Car Thing restarts in between and the browser forgets it. |
| 5. Back up | You choose a folder. The Car Thing's own software is copied into a new folder inside it and checked. |
| 6. Install Homie | Homie is written to the Car Thing. This is the step nobody has done on a real one. |
| 7. First start | You move the Car Thing to its power. The first start takes several minutes. |
| 8. Pair it | See [Pair it to a bridge](pair-a-bridge.md). |
| 9. Done | |

While a backup or an install runs, the page turns amber and says **DO NOT
UNPLUG**. The Car Thing's own screen is dark the whole time, so the page is
the only place that shows how it is going.

## What it is built to do

These are what the code does and what its tests check. None of the ones
about writing has been seen on a real Car Thing.

- **It backs up before it writes.** There is no way to the install screen
  except through a backup that finished and passed its checks.
- **The backup includes the start of the Car Thing's storage.** The first
  172 MiB is saved as one file, beside the sixteen partitions. An install
  overwrites that stretch, and it holds things no partition copy has: the
  partition table and the unit's own keys among them. The backup made by
  `scripts/flash-panel.sh` does not include it.
- **It reads everything twice.** USB carries no checksum here, so each piece
  is read from the Car Thing twice and the two readings must match. Each
  file is then read back from disk.
- **It refuses to write to a Car Thing without that Car Thing's own complete
  backup.** A backup made for one unit does not unlock another. If it cannot
  tell which unit is plugged in, it treats it as a different one and writes
  nothing. There is one exception: a Car Thing that already holds, byte for
  byte, the layout this hub's installer writes has none of its own software
  left to lose, and can be installed on again when you say so.
- **It reads back what it writes.** Every piece of the system that is
  written is read back from the Car Thing and compared before the next is
  sent, and so are the saved start-up settings. What the installer's other
  commands change is not read back.
- **It can carry on.** After a stalled connection, a replug, a reloaded page
  or a closed browser, a backup or an install picks up where it stopped.
  Nothing an earlier try left behind is taken on trust: it is compared with
  the Car Thing first.

## Known gaps

- **Two Car Things that have never been started may not be told apart.** A
  unit is recognised by its settings partition and its key area together.
  On two units fresh from the box those might be the same, and a backup of
  one could then be taken for a backup of the other.
- **Some part-written Car Things cannot be finished in the browser.** If an
  install stops part-way and the backup made before it is gone, or the Car
  Thing ends up holding neither its own layout nor the one Homie's installer
  writes, the browser writes nothing more and names the manual installer,
  `scripts/flash-panel.sh`, as the way out. This guide has no record of that
  script being used on a part-written Car Thing.
- **A Car Thing whose install stops does not start** until an install has
  finished.
- **When a backup carries on after a stall, its three largest files are
  checked in samples,** at their ends and at places picked at random, not
  read again whole.
- **A backup folder is not looked at again once it has been accepted.**
  Leave the folder alone while the screens are open.
- **There is no way back to stock here.** The backup is what a return would
  start from, and nothing in Homie restores one. Restoring a Car Thing has
  not been proven by any route.

## Windows

Windows does not let a browser open the Car Thing until a driver called
WinUSB is set for it. The screens show the steps the first time, using a
free tool called Zadig: run it, pick the Car Thing in its list (usually
GX-CHIP, USB ID `1B8E C003`), check that the driver it is about to set is
WinUSB, install it, then unplug the Car Thing and put it back in USB mode.

Change only the Car Thing in Zadig. Setting this driver on anything else,
such as a keyboard or a mouse, can stop that device working.

None of this has been tried. A browser on Windows also cannot reset a USB
device, so expect to be asked to plug the Car Thing in again each time the
connection stops.

## Keep the backup

The folder the backup went into is the only copy of that Car Thing's own
software. It is tied to the device and holds the original vendor software.
Keep it, keep it private, and never share or commit it.

## Try the screens without a Car Thing

`desktop.html?setup=1&flasher=mock` walks the same screens with a pretend
flasher that touches no device and saves no file. See
[Try it with no hardware](demo.md).
