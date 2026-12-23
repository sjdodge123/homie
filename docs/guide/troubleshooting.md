# When something goes wrong

The things that have bitten so far, and what the scripts and screens mean
when they complain. It is a short list because Homie has only been set up in
one home. Expect to find new ones.

## The hub

| What you see | What it means | What to do |
|---|---|---|
| Pulling `homie-hub` fails with `denied` or `not found` | The hub's image is not published, or is still private. | Build it yourself: see "Building it yourself" in [Start the hub](hub.md). |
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

## A panel

| What you see | What it means | What to do |
|---|---|---|
| A dark screen for minutes after flashing | The first start takes several minutes. | Leave it plugged in. |
| Pair this panel | It has no bridge. | [Pair it to a bridge](pair-a-bridge.md). |
| "Still looking. Is this panel's Bluetooth bridge switched on and nearby?" | The link is up but the hub has not answered, or the bridge is out of reach. | Move the panel nearer the bridge. Check the hub's address in `firmware/local.nix` is the one the hub is really on. |
| "…but it is not sharing its network" | A phone is paired and its Bluetooth tethering is off. | Switch tethering on. |
| The clock or the track bar is wildly wrong | A Car Thing has no clock battery. | Set `homie.timeUrls` in `firmware/local.nix`. The pages also correct for the hub's clock by themselves. |
| A change to a panel's own page seems to do nothing | The panel's browser keeps pages for a long time. Files in the firmware are all dated 1970. | Firmware since this was found gives each build its own browser cache. Check what the browser itself has, through its debugging port, not what the web server sends. |
| The panel still shows the old version after an update | The update was undone. | A panel that cannot bring its screen and its link back within three minutes returns to the version it had, and does not offer that build again. |

## Two buttons nobody has confirmed

The back button and the small fifth button are confirmed at the Car Thing's
kernel, which is what the hold-to-pair service reads. They are not yet
confirmed to reach the page. Nothing on the page depends on either alone:
everywhere back leads can also be reached with a preset button or by touch.
