# Update a panel

Most changes never need a firmware update. A panel shows the pages the hub
serves, and the pages are part of the hub's image, so a change to a page
reaches every panel when the hub is upgraded. In the folder that holds
`compose.yaml`:

```bash
docker compose pull
docker compose up -d
```

A hub can also be left to pick up new releases by itself. See "Staying up to
date" in [Start the hub](hub.md).

The firmware itself only needs to change for things that live on the panel:
the Bluetooth link, the pairing and update screens, the browser, the hub's
address or the panel's label.

There are three ways to change it.

| Way | When | Status |
|---|---|---|
| [By cable](#by-cable) | The panel is plugged into the Mac that builds the firmware. | Works. This is how panels have been changed so far. |
| [From the hub](#from-the-hub) | The panel is anywhere in reach of its bridge. | Seen once, on one panel: offered on its screen, accepted with the knob, on the new version about twenty seconds later and still on it after a restart. Putting the old software back after an update that fails has only been run against stand-in tools. |
| [Flash it again](prepare-a-car-thing.md) | A change to the kernel, or a panel a push cannot recover. | Works. |

## By cable

1. Plug the panel into the Mac with no buttons held and let it start. The Mac
   reaches it at `172.16.42.2`.
2. Run:

   ```bash
   ./scripts/push-firmware.sh
   ```

The script builds the system, copies only what changed to the panel, and
switches to it. It is much quicker than flashing, and it keeps the panel's
Bluetooth pairing and settings. It needs `./scripts/build-firmware.sh` to
have been run once before, because it uses the panel key that build leaves
in `firmware/out/ssh/`.

If the panel already runs what was built, it says so and does nothing. If
the switch does not take, the panel still runs its previous system.

## From the hub

The idea: you publish a build to the hub once, and each panel offers it on
its own screen the next time it is plugged into any computer's USB port.

### The first time

1. Make sure the hub has a firmware folder. `hub/compose.yaml` already gives
   it one (`data/firmware`, made in [Start the hub](hub.md)).

2. On the Mac, publish:

   ```bash
   ./scripts/publish-firmware.sh
   ```

   It finds the hub from `homie.hubUrl` in `firmware/local.nix`, or from
   `HOMIE_HUB_URL` if you set it. The first run makes two things in
   `firmware/keys/`, which git ignores:

   - a **signing key**. Keep `update-key.secret`, back it up, and keep it
     private. Panels only accept builds signed with it. Lose it and every
     panel needs a new key put on it by cable.
   - an **upload token**, in `upload-token`.

   The first upload fails until the hub has the token, which is the next
   step. The first run also sends the whole system, about a gigabyte.

3. Copy `firmware/keys/upload-token` into the hub's firmware folder, keeping
   the name `upload-token`. With the default compose file that is
   `data/firmware/upload-token` beside `compose.yaml` on the server. The
   other way is to put what the file holds in the hub's `.env` as
   `HOMIE_FIRMWARE_TOKEN` and run `docker compose up -d`. Then run the
   publish script again.

4. Put that build on each panel once, by cable, with
   `./scripts/push-firmware.sh`. A panel only trusts a key that is built
   into its own firmware, and this is how it gets yours.

### Every time after

1. Raise `superbird.version` in `firmware/panel.nix`. A panel is only
   offered a version later than the one it runs.
2. Run `./scripts/publish-firmware.sh`.
3. Plug a panel into any computer's USB port. If the hub holds a later
   version, the panel says **Update ready**. Press the knob to install it.
   Back leaves it for later.

![A panel saying Update ready: press the knob to update, back leaves it for later.](../assets/img/panel-update-ready.png)

While it installs, the whole screen changes so that nobody pulls the cable:

![A panel updating, with an amber band across the top reading Updating, do not unplug.](../assets/img/panel-updating.png)

Those pictures are the panel's own page shown in a desktop browser with
made-up version numbers. They are not photographs of a Car Thing.

The cable is the cue and the power, not the route. The build comes from the
hub over the panel's Bluetooth link, because a computer does not pass a
panel's traffic on unless it has been set up to. So the panel has to be in
reach of its bridge. A small change takes seconds. A change to something
large, such as the browser, is hundreds of megabytes and takes the best part
of an hour.

### What keeps it safe

- A panel only accepts builds signed with the key in its own firmware. The
  hub stores builds, and cannot give a panel anything else.
- A download that stops changes nothing.
- While it fetches and switches, the whole screen turns amber and says
  **UPDATING · DO NOT UNPLUG**.
- If the new version's screen or Bluetooth link does not come back within
  three minutes, the panel returns to the version it had, and does not offer
  that build again.
- Uploading needs the token. Publishing goes straight to the hub on plain
  http. The https front in `hub/web/nginx.conf` refuses uploads.

A change to the kernel still needs a reflash.

## New panels from the hub's pages

`scripts/publish-firmware.sh` also uploads the installer, about 3 GB the
first time. It is sent only when `firmware/out/` holds an installer of the
version being published, so run `./scripts/build-firmware.sh` for that
version first; the script says so when it skips it.

The installer is what the **Add a Car Thing** button on the desktop page
writes onto a new Car Thing, and that button has nothing to install until
one is published. Nothing has been written to a real Car Thing that way yet.
See [Add a Car Thing from the browser](add-a-car-thing.md).
