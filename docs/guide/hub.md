# Start the hub

The hub is a small server that sits in front of Music Assistant. It serves
every screen's page and keeps each speaker's queue. Both run from one file,
`compose.yaml`, with Docker Compose, on the Linux server or NAS from
[What you need](what-you-need.md).

You do not need a copy of the repository, and nothing is built on your
server. The hub comes as a published image, `ghcr.io/sjdodge123/homie-hub`,
for the two kinds of processor home servers have (amd64 and arm64), with its
pages inside.

> **How far this has been taken.** Version 0.1.0 is published for both
> kinds of processor and can be pulled without signing in to anything. It
> runs in the home Homie was written in, on a NAS. The compose file as
> downloaded has been started on a developer's machine, where the hub
> answered its health check, served the pages and reached a stand-in for
> Music Assistant. Nobody outside that home has reported installing from it.
> The arm64 build is made by emulation and has not been checked the way the
> amd64 one is before each release.

Everything on this page is typed on that server.

## 1. Get the compose file

Make a folder for Homie and download two files into it: the compose file,
and a list of its settings to fill in.

```bash
mkdir homie && cd homie
curl -fsSLO https://raw.githubusercontent.com/sjdodge123/homie/main/hub/compose.yaml
curl -fsSL -o .env https://raw.githubusercontent.com/sjdodge123/homie/main/hub/.env.example
```

The compose file needs no editing. Every setting is a line in `.env`.

## 2. Make the data folders

```bash
mkdir -p data/music-assistant data/firmware
```

Do this before the first start. Some NAS systems refuse to create a missing
folder, and the container then never appears.

To keep the data somewhere else, make the two folders there and put the path
in `.env`:

```bash
HOMIE_DATA_DIR=/path/to/homie-data
```

## 3. Start Music Assistant by itself

The hub needs an access token from Music Assistant, and Music Assistant has
to be running before it can give you one.

```bash
docker compose up -d music-assistant
```

## 4. Set up Music Assistant

Open `http://192.168.1.10:8095` in a browser, with your server's address in
place of the example.

1. Create the account it asks for.
2. Sign in to your streaming services.
3. Check that your speakers and speaker groups are listed, and play something
   on one. If music does not play from Music Assistant, it will not play from
   Homie.
4. Create a long-lived access token and copy it. This guide could not check
   which menu holds it in the version you will get, so look for "access
   token" in Music Assistant's settings or its documentation.

If Music Assistant stops at start-up with "address already in use", port 8095
is taken on your server. The fix is written at the bottom of `compose.yaml`.

## 5. Give the hub the token

Put the token on the `MA_TOKEN` line of `.env`:

```bash
MA_TOKEN=paste-the-token-here
```

That file now holds your home's own token. Keep it out of anything you
share.

## 6. Start everything

```bash
docker compose up -d
```

This downloads the hub's image and starts two containers:

| Container | What it is |
|---|---|
| `music-assistant` | The music engine, on port 8095. |
| `homie-hub` | The hub, on port 8380. |

If you ran this before step 5, no harm is done. The hub stops with
"MA_TOKEN is not set" and Docker keeps starting it again until the token is
there; run the command once more after adding it.

## 7. Check it

```bash
curl http://localhost:8380/homie/health
```

A working hub answers with `"ok": true` and `"musicAssistant": true`. If
`musicAssistant` is `false`, the token is wrong or Music Assistant is not
running. The hub's own account of it is in its log:

```bash
docker compose logs -f homie-hub
```

`docker compose ps` also shows the hub as `healthy` once it answers, half a
minute or so after it starts. Healthy means the hub itself is up; whether it
has reached Music Assistant is the `musicAssistant` line above.

Then go on to [Open the hub](open-the-hub.md).

## The settings

All of them are lines in `.env`. Only `MA_TOKEN` is required. After changing
one, run `docker compose up -d` again so the hub reads it.

| Setting | What it does |
|---|---|
| `MA_TOKEN` | The access token from Music Assistant. |
| `HOMIE_HIDE` | Speakers not to offer, by name, separated by commas. For example `HOMIE_HIDE=Garage,Office TV`. |
| `HOMIE_DATA_DIR` | Where the data folders are. Default `./data`. |
| `HOMIE_VERSION` | Which release of the hub to run, such as `0.1.0`. Default: the newest. |
| `COMPOSE_PROFILES` | The optional parts to start with the rest: `voice`, `youtube`, `https`, separated by commas. |
| `MA_URL` | Where Music Assistant is. Default `http://127.0.0.1:8095`, the same server. |
| `HOMIE_PORT` | The port the hub listens on. Default `8380`. |
| `HOMIE_CAST` | `off` stops the hub looking for Chromecast screens to show the board on. |
| `HOMIE_CAST_URL` | The hub's address as a Chromecast can open it, such as `http://192.168.1.10:8380`. The default is the server's own address and port. |
| `STT_URL`, `STT_MODEL`, `STT_LANGUAGE`, `STT_API_KEY` | Voice search. See below. |
| `HOMIE_FIRMWARE_TOKEN` | The upload token for panel firmware, in place of the `upload-token` file. See [Update a panel](updating.md). |
| `HOMIE_CERT_DIR` | For the optional https front: the folder that holds the certificate and its key. Default `./certs`. |
| `LOG_LEVEL` | How much the hub writes to its log. Default `info`. |

The hub's own description of each is at the top of
`hub/homie_hub/__main__.py`.

## What to keep

The containers hold nothing. Everything worth keeping is in the two data
folders and one volume Docker makes for the hub:

| Folder | What it holds | If it is lost |
|---|---|---|
| `data/music-assistant` | Everything Music Assistant knows: its account, the sign-ins to your streaming services, speaker settings, and the access token the hub uses. | Music Assistant is set up again from nothing, and the hub needs a new token. |
| `data/firmware` | Panel firmware published to this hub, and the `upload-token` file if you use one. Empty until somebody publishes a build. | Panels are offered no updates until a build is published again. |
| the `homie-state` volume | The names you have given your panels. Docker makes it by itself; `docker compose down -v` deletes it. | Every panel goes back to "Panel 1", "Panel 2", and so on. |

Keep `.env` too.

The hub does not run as root inside its container. It runs as whoever owns
the firmware folder, so it can always save there and so can you. If Docker
had to make the folder itself, the hub takes it over as user 1000.

## Staying up to date

A new version of the hub is published each time the repository gets a
version tag. It goes out under two names: its own number, such as `0.1.0`,
and `latest`, which always points at the newest release. (A pre-release,
such as `0.2.0-rc1`, gets its own number only.) The compose file asks for
`latest` unless you say otherwise.

To upgrade by hand, in the folder that holds `compose.yaml`:

```bash
docker compose pull
docker compose up -d
```

To have it happen by itself, run a tool that watches for new images and
restarts the container when one appears. Watchtower is one such tool.
Because the hub follows `latest`, a new release is all it needs to see. Two
things to know before you do:

- A tool like that updates every container it is pointed at. Music
  Assistant's image in the compose file is also `latest`. Point the tool at
  `homie-hub` alone if you want Music Assistant to wait for you.
- The pages every screen shows are part of the hub's image. An update
  changes what every panel, phone and TV shows, with nobody having pressed
  anything.

To stay on one version until you choose to move, name it in `.env`. An
updater then has nothing to follow:

```bash
HOMIE_VERSION=0.1.0
```

Only one version has been published so far. So nobody has yet seen an
update arrive, by hand or through an updater.

Upgrading the hub does not change the software on a Car Thing itself. For
that see [Update a panel](updating.md).

## The network

The compose file gives Music Assistant and the hub the server's own network
(`network_mode: host`) in place of a private Docker one. Both find things by
listening for announcements on the home network: Music Assistant finds
speakers that way, and the hub finds Chromecast screens to show the board
on. Those announcements do not reach a private Docker network. The hub also
reaches Music Assistant at `127.0.0.1`, and has to be reachable by panels,
phones and Chromecasts at the server's address on port 8380.

| Where | What differs |
|---|---|
| An ordinary Linux server | Nothing. If the server runs a firewall, let the home network reach ports 8095 and 8380: with the server's own network, Docker does not open them for you. |
| A Synology | Its Docker has the same network setting, so the file is used as written. Make the data folders before the first start. The NAS's own pages hold ports 80 and 443, which only matters for the optional https front. The published image has run on one. |
| Docker Desktop on a Mac or Windows | Not the place for a real install. Its containers run inside a virtual machine that the home network's announcements do not reach, so Music Assistant finds no speakers and the hub finds no screens. Only its pages can be looked at there, and [the demo](demo.md) does that with less work. |

If the server has more than one address on the home network, the hub may
pick the wrong one to hand to a Chromecast. Set `HOMIE_CAST_URL`.

## Optional: voice search

Voice search turns what somebody says into a search. The hub does not listen
by itself: it passes the recording to a speech-to-text server. The compose
file includes one that runs on your own machine, switched off until you ask
for it.

1. Start it:

   ```bash
   docker compose --profile voice up -d speech
   ```

2. Fetch a model, once:

   ```bash
   curl -X POST http://localhost:8000/v1/models/Systran/faster-whisper-small
   ```

3. Tell the hub where it is, in `.env`, and add `voice` to the parts that
   start with the rest:

   ```bash
   STT_URL=http://127.0.0.1:8000
   COMPOSE_PROFILES=voice
   ```

   `STT_LANGUAGE=en` fixes the language people will speak. Left out, it is
   detected. `STT_MODEL` picks another model.

4. Start the hub again so it reads the setting:

   ```bash
   docker compose up -d
   ```

The health check then says `"voice": true`. Without `STT_URL` the hub says
`"voice": false` and the screens grey the search-by-voice button.

The speech container needs a processor with AVX. Many small NAS boxes lack
it. In that case run that one service on another machine and point `STT_URL`
at it. Any server with the common `/v1/audio/transcriptions` interface will
do.

A panel can use voice search as soon as the hub can. A phone or a laptop
also needs the hub on an https address, because browsers only allow the
microphone there. See the https front below.

## Optional: YouTube Music

Music Assistant's YouTube Music source needs a small helper beside it. It is
in the compose file, switched off until you ask for it:

```bash
docker compose --profile youtube up -d yt-po-token
```

Add `youtube` to `COMPOSE_PROFILES` in `.env` so it starts with the rest
from then on. Nothing else needs it.

## Optional: an https front

For a name such as `https://homie.example.com` inside the house, and for the
microphone in desktop and phone browsers. Panels do not need it. The compose
file can run a stock nginx in front of the hub, switched off until you ask
for it. It needs two things from you, beside `compose.yaml`:

```bash
mkdir -p web certs
curl -fsSL -o web/nginx.conf https://raw.githubusercontent.com/sjdodge123/homie/main/hub/web/nginx.conf
```

and, in `certs`, a certificate for the name as `fullchain.pem` with its key
as `privkey.pem`. Then:

```bash
docker compose --profile https up -d homie-web
```

It takes ports 80 and 443 on the server. Where those are taken, what the
name has to point at, and why none of this should be reachable from outside
the house are under "A name and https at home" in the
[README](../../README.md). Run this way, the front has passed pages, the
health check and a screen's live connection through to the hub on a
developer's machine, with a throwaway certificate. It has not been started
from this compose file in a home.

## Building it yourself

For working on the hub, or for running a change that has not been released
yet. This needs the repository:

```bash
git clone https://github.com/sjdodge123/homie.git homie
cd homie/hub
mkdir -p data/music-assistant data/firmware
docker compose -f compose.yaml -f compose.dev.yaml up -d --build
```

`compose.dev.yaml` only swaps the published image for one built from the
folder you are in. Settings, folders and the optional parts are the same, and
`.env` goes in `hub/`, where git ignores it. To check an image you built the
way the publishing workflow does:

```bash
../scripts/check-hub-image.sh homie-hub:dev
```

## Publishing the image

For whoever looks after the repository. `.github/workflows/publish-hub.yml`
builds the image for amd64 and arm64 and pushes it to the GitHub container
registry. It never runs for a pull request.

- **To release:** raise `__version__` in `hub/homie_hub/__init__.py`, merge
  that, and push a tag for the merged commit named `v` and that version:

  ```bash
  git tag v0.1.0 && git push origin v0.1.0
  ```

  The image is published as `:0.1.0` and `:latest`. A tag that does not match
  the version in the code is refused, so the version in an image's name and
  the one its health check reports are always the same. A pre-release such
  as `v0.2.0-rc1` is published under its own tag and does not move `latest`.
- **By hand:** Actions, "Publish the hub image", "Run workflow", from `main`
  or from a version tag. It publishes the version the code at that point
  says, which is for putting a version out again. Other branches are
  refused.
- **Before publishing** the workflow builds the image, starts it and runs
  `scripts/check-hub-image.sh` against it. If that fails, nothing is pushed.

For this repository the package is already public, which is why the image
pulls without a sign-in. The rest of this paragraph is for a copy of the
repository under another owner. GitHub creates a new package private, and a
private image can only be pulled by somebody signed in with access to it.
So one setting has to be changed by hand, once, after the first run. On
GitHub: your profile, "Packages", `homie-hub`, "Package settings", and under
"Danger Zone" change the visibility to public. While there, check under
"Manage Actions access" that the repository is listed with the "Write"
role; GitHub adds it when a workflow creates the package. Nothing in the
repository's own settings needs to change: the workflow asks for the one
permission it needs. The menu names are written from how GitHub's packages
have worked and may have moved.

## Keep it at home

The hub has no sign-in. Anyone who can reach its address can control the
music. Do not forward a port to it or publish it through a tunnel.
