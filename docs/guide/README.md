# Setting up Homie

This guide takes you from nothing to a Car Thing on the shelf showing what is
playing. It is written against the scripts and files in the repository, and
every page says which steps have been proven and which have not.

> **Read this first.** Homie is a proof of concept that works in one home.
> The hub and the pages can be started by anyone with Docker. Turning a Car
> Thing into a panel takes a Mac, a terminal and a build of your own, and it
> can leave a Car Thing unusable. The guided "Add a Car Thing" flow on the
> desktop page is a rehearsal: it does not set up a real Car Thing yet.

## The path

You can stop after step 3 and have a shared queue on phones and laptops, with
no Car Thing involved.

1. [What you need](what-you-need.md): the hardware, the accounts and the
   tools, and which of them are optional.
2. [Start the hub](hub.md): Music Assistant and the Homie hub with Docker
   Compose, and voice search if you want it.
3. [Open the hub](open-the-hub.md): the pages the hub serves, and which
   device gets which.
4. [Prepare a Car Thing](prepare-a-car-thing.md): build the panel firmware
   with your hub's address in it, back up the Car Thing, and flash it.
5. [Pair it to a bridge](pair-a-bridge.md): give the panel its Bluetooth
   link to the home network.
6. [Update a panel](updating.md): by cable, or from the hub.

## Beside the path

- [Try it with no hardware](demo.md): the demo on pretend music, the pretend
  hub, and the setup rehearsal.
- [When something goes wrong](troubleshooting.md): the things that have
  bitten so far, and what each message means.
- [Publishing this site](publishing-the-site.md): for whoever maintains the
  repository: how the public site is laid out and turned on.

## Example values

The pages use the same made-up values throughout. Put your own in their place.

| Value | Stands for |
|---|---|
| `192.168.1.10` | the address of the server that runs the hub |
| `8380` | the hub's port |
| `8095` | Music Assistant's port |
| `Kitchen panel` | what one panel calls itself |
| `kitchen` | the name you give a Car Thing's backup |
| `AA:BB:CC:00:11:22` | a Bluetooth address |

## Where the rest is written down

- The project's [README](../../README.md) has the idea, the full checklist of
  what has been proven, and how to give the hub a name and https at home.
- [ui/README.md](../../ui/README.md) describes every page in detail.
- [hub/PROTOCOL.md](../../hub/PROTOCOL.md) is how a screen talks to the hub.
