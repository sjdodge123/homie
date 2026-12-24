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
| A Car Thing | The panel. The firmware opens it by itself. | `/panel.html` |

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

## A speaker another app is using

Somebody casts to a speaker from another app, or asks the speaker itself
for a song. Homie did not start that music and does not control it, but the
pages say so:

- In the list of speakers, that speaker's line names the app and, when the
  app gives one, the song. It can still be tuned in to. Tuning in changes
  nothing on the speaker.
- Once tuned in, a card takes the place of now playing. It says which app
  has the speaker and has one button, **Play from Homie instead**.
- Pressing play there, by the button, the knob on a panel or the space bar
  on a desktop, takes the speaker over. That stops the other app on that
  speaker, and Homie cannot hand it back. The card says so before you press.

The panel, the phone remote and the desktop page all do this. The board is
not changed, apart from Homie saying he is sitting this one out.

How far this has been taken: the hub's part is tested against stand-ins
shaped like what Music Assistant reports for a Chromecast speaker, and the
pages were checked against a pretend hub. It has not been recorded working
with a real cast from another app.

## The board on a TV

There are two ways.

**In the TV's own browser.** Open `http://192.168.1.10:8380/board.html`.
Which TV browsers cope with the page has not been tried.

**On a Chromecast screen, from a phone or a laptop.** A Chromecast, a TV
with Chromecast built in or a smart display will do.

1. Open the hub on a phone or a laptop and tune in to a speaker. The board
   follows the speaker that page is tuned in to.
2. Press **Screens**. It is at the top right of the desktop page and in the
   header of the phone remote. It only appears when the hub has found a
   screen.
3. Beside the screen you want, press **Show the board**. It takes several
   seconds, and the page counts down.
4. **Take it off** on the same line removes it.

Things to know:

- **The hub never takes a screen over.** One that is busy with another app
  is refused, and the page shows the hub's reason.
- **A Cast device runs one app at a time.** A screen that is itself playing
  the music is busy, and is refused like any other. The board belongs on a
  screen that is not one of the speakers the music is on.
- **A Chromecast does not use your home's own name server.** The hub hands
  it the server's numeric address. If the server has more than one, or the
  board never loads, set `HOMIE_CAST_URL` as described in
  [Start the hub](hub.md).
- **A screen closes an app that plays nothing after a while.** The hub puts
  the board back when that happens, and gives up on a screen that keeps
  dropping it.
- **A panel has no Screens button, on purpose.** Putting the board on a
  television is done once, by somebody who can see that television.
- `HOMIE_CAST=off` in `.env` stops the hub looking for screens at all.

How far this has been taken: the hub has shown the board on two real
screens, a Chromecast Ultra and a Nest Hub, and it took about seven seconds
to appear. Other screens are untried. The **Screens** buttons on the pages
were built against a pretend hub.

## Panels and their names

Every Car Thing runs the same panel software, so the hub tells them apart
and keeps a name for each. A panel sends the hub a short id worked out from
its own hardware, and the hub calls the first one it meets `Panel 1`, the
next `Panel 2`, and so on. The panel shows its name on its speakers screen.
The names are kept in the `homie-state` volume, so they outlast a restart of
the hub.

Two things are missing today:

- **No page lets you rename a panel.** The hub has the command, and no
  screen offers it yet. A panel keeps the name the hub made up.
- **The panel software that sends the id has never been built or run on a
  Car Thing.** It is in the repository. A panel on software from before it
  works as it always did, and the hub keeps no name for it.

## Add a Car Thing

The desktop page has an **Add a Car Thing** button. It walks through backing
up a Car Thing, installing Homie on it and pairing it, with the browser
talking to the Car Thing over USB.

It drives a real USB flasher now, and **nothing has been written to a real
Car Thing with it yet**. Read
[Add a Car Thing from the browser](add-a-car-thing.md) before you use it.
The route that has put Homie on a Car Thing is
[Prepare a Car Thing](prepare-a-car-thing.md).
