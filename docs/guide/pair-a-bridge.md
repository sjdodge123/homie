# Pair it to a bridge

A Car Thing has no Wi-Fi. A panel reaches the hub over Bluetooth, through a
**bridge**: a device that shares its own network connection over Bluetooth.
Once a panel has a bridge it needs nothing but power.

A bridge can be:

- an **Android phone** with Bluetooth tethering switched on, or
- an **always-on Linux box** with a Bluetooth adapter, set up as below.

## What has been proven

Be clear about this before you start.

| | Status |
|---|---|
| A panel on the home network through an Android phone | Proven. The phone was paired by hand. |
| A panel on the home network through an always-on Linux box | Proven at close range: the panel got its address from the home router and reached the hub, at about 170 KB a second with no lost pings. The panel was paired from its own side, over USB. |
| The link starting by itself and surviving a restart | Proven. A panel was back on the network about 30 seconds after a restart. |
| The **Pair this panel** screen, the hold-to-pair button, and pairing closing by itself | Proven on a Car Thing. |
| A device actually pairing through that screen | Seen once: a Linux bridge paired with a panel while its pairing window was open, and the panel was on the network through it a second later. Not seen with a phone, or on a panel straight after its first install. |
| How far a panel can be from its bridge | **Not measured** from the places panels are meant to live. |

So the screen route below is how pairing is meant to work and what the
firmware does, but the only pairings on record were made by hand. If the screen route does not work for you, use "By hand, over
the cable" at the end.

## How a panel behaves

This is what the panel's link service does (`firmware/panel/bt-link.sh`):

- **Nothing paired yet.** The panel can be found under a name beginning
  **Homie Panel**, accepts the first device that pairs with it, and shows
  **Pair this panel** on its screen.
- **A bridge is paired.** The panel hides itself and connects to its bridge
  whenever the link is down. Out of range just means it keeps trying.
- **Several are paired.** It tries fixed bridges before phones. While it is
  on a phone it looks for a fixed bridge again every few minutes and moves
  back when one answers.
- **Pairing again.** Hold the small fifth button, beside the four long ones,
  for five seconds. Pairing opens for three minutes and the bridges the panel
  already has are kept. Hold it again to close pairing early.

On the screen Homie cups an ear while pairing is open, thinks while a device
is part-way through, and cheers when one has paired.

![The panel's pairing screen: Pair this panel, three numbered steps, and Homie cupping an ear.](../assets/img/panel-pairing.png)

That picture is the panel's own page shown in a desktop browser with a
made-up Bluetooth address. It is not a photograph of a Car Thing.

## With an Android phone

1. Put the phone on the home Wi-Fi. The panel reaches the hub through the
   phone's connection, so the phone has to be on the hub's network.
2. On the phone, switch on **Bluetooth tethering**. It is in the phone's
   hotspot and tethering settings.
3. In the phone's Bluetooth settings, choose the name shown on the panel. It
   begins with **Homie Panel**.
4. Accept the pairing on the phone. There is nothing to press on the panel.

The panel then connects, gets an address, and looks for the hub. When it
finds it, the pairing screen gives way to the panel's own page.

If the panel says it is paired with the phone "but it is not sharing its
network", Bluetooth tethering is off.

## With an always-on Linux box

### Set the box up, once

The box needs a Bluetooth adapter, the `bluez` and `bluez-tools` packages,
and a network bridge interface that is on the home network. The interface is
often called `br0`, or `vmbr0` on Proxmox. Making that interface is your
system's own business and is not covered here.

1. Copy the service from the repository to the box:

   ```bash
   sudo cp bridge/homie-bt-nap.service /etc/systemd/system/
   ```

2. Open `/etc/systemd/system/homie-bt-nap.service` and change `BRIDGE=br0`
   to the name of your bridge interface.

3. Start it, now and at every boot:

   ```bash
   sudo systemctl enable --now homie-bt-nap
   ```

The box now offers network access over Bluetooth to devices that are paired
with it. A panel that connects gets its address from the home router, like
any other device.

### Pair a panel with it

With the panel showing **Pair this panel** (or with pairing opened by holding
the fifth button), pair from the box. The panel's screen shows its Bluetooth
address in small type under the steps.

```bash
bluetoothctl
```

Then, inside `bluetoothctl`, with the panel's address in place of the example:

```
scan on
pair AA:BB:CC:00:11:22
trust AA:BB:CC:00:11:22
scan off
quit
```

The panel answers the pairing by itself. If `bluetoothctl` asks you to
confirm a passkey, answer yes. The panel should then connect to the box by
itself and go looking for the hub.

These commands follow from what the panel's firmware does and from how
`bluetoothctl` works. They have not been run as written here, and no
pairing made through the screen is on record yet. If it does
not work, use the next section.

## By hand, over the cable

This is how the pairings on record were made. The repository does not
record the exact commands, so what follows is the general shape, put together
from how the scripts reach a panel.

1. Run `./scripts/build-firmware.sh` at least once on the Mac, so that
   `firmware/out/ssh/` holds the key for the panel's USB link.
2. Plug the panel into the Mac with no buttons held, and wait for it to
   start. It is then at `172.16.42.2`.
3. Open a shell on the panel:

   ```bash
   ssh -i firmware/out/ssh/ssh_ed25519_key root@172.16.42.2
   ```

4. On the bridge, allow pairing for a moment. On a Linux box that is
   `bluetoothctl discoverable on` and `bluetoothctl pairable on`. On a phone
   it is having its Bluetooth settings open.
5. On the panel, run `bluetoothctl`, then `scan on`, then `pair` and `trust`
   with the bridge's Bluetooth address.
6. On a Linux box, switch `discoverable` and `pairable` off again.

The panel's link service notices the new pairing and connects by itself.

## Where to put a panel

Nobody knows yet how far a panel can be from its bridge. Start with the
panel in the same room as the bridge, and move it out from there. If a panel
keeps saying "Still looking. Is this panel's Bluetooth bridge switched on and
nearby?", it is too far, or the bridge is off.

The link is slow next to Wi-Fi: about 170 KB a second at close range. The
panel's page has run over it, and a fifteen-second voice recording is only
about 45 KB. It is also why a large firmware update takes a long time. See [Update a panel](updating.md).

## What the panel says

| On the screen | What it means |
|---|---|
| Pair this panel | No bridge is paired, or pairing was opened with the button. |
| Pairing… | A device is part-way through pairing. Accept it on that device if it asks. |
| Paired! | A new bridge has just paired. |
| Connecting to (a name)… | A bridge is paired and the link is down. The panel keeps trying. |
| Paired with (a name), but it is not sharing its network | On a phone, switch on Bluetooth tethering. |
| Looking for the hub… | The link is up and the hub has not answered yet. |
| Still looking. Is this panel's Bluetooth bridge switched on and nearby? | Twenty seconds have passed without an answer from the hub. |
| Press the knob to try Homie without a hub. | Forty-five seconds have passed. The knob starts the pages built into the panel, on pretend music. |
