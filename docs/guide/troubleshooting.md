# When something goes wrong

The things that have bitten so far, and what the scripts and screens mean
when they complain. It is a short list because Homie has only been set up in
one home. Expect to find new ones.

## The hub

| What you see | What it means | What to do |
|---|---|---|
| Pulling `homie-hub` fails with `denied` or `not found` | The image is public and needs no sign-in, so the name or the version asked for is wrong, or the registry cannot be reached. | Check `HOMIE_VERSION` in `.env`: `0.1.0` is the only version so far, and leaving the line out gets the newest. To run without the registry, see "Building it yourself" in [Start the hub](hub.md). |
| `homie-hub` keeps restarting, and its log says "MA_TOKEN is not set" | The hub has no access token for Music Assistant yet. | Put the token in `.env` beside `compose.yaml`, then `docker compose up -d`. See step 5 of [Start the hub](hub.md). |
| The `music-assistant` container never appears | On some NAS systems Docker will not create a missing data folder. | Make `data/music-assistant` and `data/firmware` first. |
| Music Assistant stops with "address already in use" | Port 8095 is taken on the server. | The fix is written at the bottom of `compose.yaml`. |
| The health check says `"musicAssistant": false` | The hub cannot sign in to Music Assistant. | Check the token in `.env` and that Music Assistant is running, then `docker compose up -d homie-hub`. |
| Other devices cannot open the hub, but `curl` on the server can | A firewall on the server. With the server's own network, Docker opens no ports for you. | Let the home network reach ports 8380 and 8095. |
| No speakers in Music Assistant, on a Mac or Windows | Docker Desktop keeps containers where the home network's announcements do not reach. | Use a Linux server or a NAS. See "The network" in [Start the hub](hub.md). |
| A speaker is missing from the list | Homie offers the speakers Music Assistant reports. | Check it in Music Assistant first. Check it is not named in `HOMIE_HIDE`. |
| "That one wouldn't start. Try again or pick another." | The speaker did not begin playing within 25 seconds. | Try the same thing in Music Assistant itself. |
| The voice button is greyed with "needs an https address" | Browsers only allow the microphone on https or `localhost`. | See [Open the hub](open-the-hub.md). |
| "Voice search is not set up yet" | The hub has no speech-to-text server. | See "Optional: voice search" in [Start the hub](hub.md). |
| The speech container will not start | Its processor may lack AVX. | Run that one service on another machine and point `STT_URL` at it. |
| A speaker's line names another app, and now playing is a card with **Play from Homie instead** | Something other than Homie is playing on that speaker. | Nothing is wrong. Pressing play takes the speaker over and stops the other app there. See [Open the hub](open-the-hub.md). |
| There is no **Screens** button | The hub has found no Chromecast screen, or `HOMIE_CAST=off` is set. | Screens are found by listening on the home network, which is why the hub uses the server's own network. See "The network" in [Start the hub](hub.md). |
| A screen is refused as busy | Another app has it. The hub never takes a screen over. | Stop the other app on that screen and try again. |
| The board is asked for and never appears on a Chromecast | The hub handed the Chromecast an address it cannot open: a name only your home's name server knows, or the wrong one of the server's addresses. | Set `HOMIE_CAST_URL` to the hub's numeric address, such as `http://192.168.1.10:8380`. |
| "This screen keeps closing the board." | The screen dropped the board several times and the hub gave up on it. | Only a Chromecast Ultra and a Nest Hub have been tried. Other screens may not keep the board up. |

## Flashing

| What you see | What it means | What to do |
|---|---|---|
| The Car Thing is detected, then drops off USB | A USB-A cable with an adapter did this. | Use a direct USB-C to USB-C data cable, with no hub. |
| "No Car Thing appeared" | It is not in USB mode. | Unplug it, hold buttons 1 and 4, and plug it in while holding them. |
| "Backup failed. Nothing was flashed." | The copy stopped part-way. It is usually the cable or the port. | Unplug, put it back in USB mode, run the script again. The failed copy is kept beside the backups as `.incomplete`. |
| "exists but is not a complete backup" | A folder of that name is in the way. | Move it away, or pick another name. |
| "need installer … waiting for scripts/build-firmware.sh" | The installer in `firmware/out/` is not the version in `firmware/panel.nix`. | Run `./scripts/build-firmware.sh`. The backup is kept. |
| "Flashing did not finish cleanly." | The install stopped. | Put it back in USB mode and run the script again. The backup made earlier is the one of the Car Thing as it was. |
| The Mac loses its internet while a panel is plugged in | Stock nixos-superbird does this on macOS: it tells the computer to send all its traffic to the panel. | `firmware/panel.nix` turns off the two DHCP options that cause it, so a panel on Homie's firmware should not do this. |

## Add a Car Thing, in the browser

Nothing has been written to a real Car Thing this way yet, so this list is
what the screens are built to say, not what has been met. See
[Add a Car Thing from the browser](add-a-car-thing.md).

| What you see | What it means | What to do |
|---|---|---|
| "Open Homie a different way first" | The page is on plain http from another machine, where a browser will not let it reach USB. | Open the hub by an https address, or on the computer that runs the hub at `http://localhost:8380/desktop.html?setup=1`. |
| "This browser cannot reach USB devices" or "cannot save the copy" | It is not Chrome or Edge on a laptop or desktop. | Use one of those. |
| "This Homie has nothing to install yet" | The hub holds no panel software. | The screen says to update the hub, which does not help. Build the firmware and run `scripts/publish-firmware.sh`. See [Update a panel](updating.md). |
| The Car Thing is not in the browser's list | It is not in USB mode, or on Windows the driver is not set. | Unplug it, hold buttons 1 and 4, plug it in while holding them. On Windows, follow the driver steps on the screen. |
| "Windows would not let the browser open it" | Usually the WinUSB driver has not been set for the Car Thing on that computer. Another tab or program using the Car Thing does the same. | **Show me the driver steps**. Untried: see the Windows part of the page above. |
| The browser asks you to pick the Car Thing twice | It restarts between the two picks and the browser forgets it. | Pick it again. This is expected. |
| A red band, **PLUG THE CAR THING BACK IN** | The USB connection stopped and would not come back. | Put it back in USB mode and press **It's plugged back in**. The backup or the install carries on. If it keeps happening, try another USB-C to USB-C cable or another socket. |
| "This is not the Car Thing the copy was reading" | A different Car Thing was plugged in, or the same one has started up normally since. | Nothing was touched. Plug the right one in, or start again with this one. |
| "Homie cannot tell which Car Thing this is" | It has nothing left to match against a backup. | Nothing was written. The browser will not write to a Car Thing it cannot match. |
| "The browser cannot finish this Car Thing" | It holds neither its own layout nor the one Homie's installer writes. | Nothing was written. The screen names `scripts/flash-panel.sh`. See [Prepare a Car Thing](prepare-a-car-thing.md). |

## A panel

| What you see | What it means | What to do |
|---|---|---|
| Its speakers screen says "This is Panel 1" | The hub made that name up, and no page can change it yet. | Nothing to do. See "Panels and their names" in [Open the hub](open-the-hub.md). |
| A dark screen for minutes after flashing | The first start takes several minutes. | Leave it plugged in. |
| Pair this panel | It has no bridge. | [Pair it to a bridge](pair-a-bridge.md). |
| "Still looking. Is this panel's Bluetooth bridge switched on and nearby?" | The link is up but the hub has not answered, or the bridge is out of reach. | Move the panel nearer the bridge. Check the hub's address in `firmware/local.nix` is the one the hub is really on. |
| "…but it is not sharing its network" | A phone is paired and its Bluetooth tethering is off. | Switch tethering on. |
| The clock or the track bar is wildly wrong | A Car Thing has no clock battery. | Set `homie.timeUrls` in `firmware/local.nix`. The pages also correct for the hub's clock by themselves. |
| A change to a panel's own page seems to do nothing | The panel's browser keeps pages for a long time. Files in the firmware are all dated 1970. | Firmware since this was found gives each build its own browser cache. Check what the browser itself has, through its debugging port, not what the web server sends. |
| The panel still shows the old version after an update | The update was undone. | A panel that cannot bring its screen and its link back within three minutes returns to the version it had, and does not offer that build again. |
| A quiet panel's screen goes dark after five minutes, and the first turns of the knob do nothing | Panel software up to v0.0.11 leaves the Car Thing's screen manager on its own idle timer. It switches the display off underneath Homie and throws away input while it wakes: measured on one panel, the first 1.7 seconds of knob clicks. | Panel software from v0.0.12 switches that timer off. That build has not been run on a Car Thing yet. Until a panel has it, keep turning: the knob works once the screen is back. |
| The knob moves the number on the panel and the speaker does not change | The page had lost the hub without noticing. A panel that moves from one Bluetooth bridge to another keeps a dead connection, and pages in hub version 0.1.0 only check every half minute. | Wait half a minute, or press play. Pages in hub versions after 0.1.0 check the connection whenever somebody uses it after a quiet spell, open a new one within a few seconds, and then set the volume the knob was turned to. |

## Two buttons nobody has confirmed

The back button and the small fifth button are confirmed at the Car Thing's
kernel, which is what the hold-to-pair service reads. They are not yet
confirmed to reach the page. Nothing on the page depends on either alone:
everywhere back leads can also be reached with a preset button or by touch.
