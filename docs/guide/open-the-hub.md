# Open the hub

With [the hub running](hub.md), every screen in the house is a browser
pointed at one address:

```
http://192.168.1.10:8380
```

Use your server's address in place of the example. There is no app to
install and nobody signs in.

## Which device gets which page

The plain address sends each kind of device to the page made for it.

| You open it on | You get | Its own address |
|---|---|---|
| A phone | The remote: tune in to a speaker, see the queue, add a song, vote one up. | `/phone.html` |
| Anything bigger | The desktop page: speakers, now playing, up next and search on one screen. | `/desktop.html` |
| A TV or a smart display | Nothing by itself: open the board's address by hand. Now playing and up next, to be read from across the room. | `/board.html` |
| A Car Thing | The panel. The firmware opens it by name. | `/panel.html` |

A few things can be added to those addresses:

| Address | What it does |
|---|---|
| `/phone.html?name=Sam` | Sets whose phone it is, so Homie can say who added a song. |
| `/board.html?zone=kitchen` | Picks the speaker the board follows. Without it, the board shows a speaker that is playing. |
| `/desktop.html?label=Study%20laptop` | Names this screen to the hub. |
| `/panel.html?pointer=1&fit=1` | The panel as a Car Thing shows it, in a desktop window with the mouse pointer back. Handy for seeing what a panel will look like before you have one. |

## Tune in

Each speaker or speaker group has its own queue. A screen picks one, and from
then on shows and controls that speaker. Tune a phone and a laptop in to the
same speaker and add a song from one: it appears on the other, and Homie
cheers on both.

The names are the ones Music Assistant gives your speakers. To keep some out
of the list, set `HOMIE_HIDE` as described in [Start the hub](hub.md).

## Voice search on a phone or a laptop

Browsers only give a page the microphone on https or on `localhost`. So
when the page was opened on plain http from another machine, the desktop
page greys its search-by-voice button with "needs an https address", and the
phone page hides its microphone button and keeps typed search. Two ways
round it:

- On the server itself, `http://localhost:8380` counts as secure.
- Put the hub behind a name and a certificate. See "A name and https at
  home" in the [README](../../README.md).

A Car Thing does not need this. Its firmware names the hub as trusted.

## The board on a TV

Open `http://192.168.1.10:8380/board.html` in the TV's own browser.

The hub can also list Chromecast screens and has commands to put the board on
one. That is written and has been tried with stand-ins, but the board has
never yet been shown on a real Chromecast screen, and no page has a button
for it.

## "Add a Car Thing" is a rehearsal

The desktop page has an **Add a Car Thing** button. It walks through backing
up a Car Thing, installing Homie on it and pairing it, all from the browser.

**It does not work on a real Car Thing yet.** Every screen of it says
"Rehearsal": no Car Thing is touched and nothing is saved. The USB code that
will sit behind it has only ever been run against a pretend device.

To set up a real Car Thing today, follow
[Prepare a Car Thing](prepare-a-car-thing.md).
