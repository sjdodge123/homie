# Start the hub

The hub is a small server that sits in front of Music Assistant. It serves
every screen's page and keeps each speaker's queue. Both run from one file,
`hub/compose.yaml`, with Docker Compose, on the Linux server or NAS from
[What you need](what-you-need.md).

Everything on this page is typed on that server.

## 1. Get the code

```bash
git clone https://github.com/sjdodge123/homie.git homie
cd homie/hub
```

If you already have the folder, `cd` into its `hub` folder.

## 2. Make the data folders

```bash
mkdir -p data/music-assistant data/firmware
```

Do this before the first start. Some NAS systems refuse to create a missing
folder, and the container then never appears.

To keep the data somewhere else, make the two folders there and put the path
in a file named `.env` beside `compose.yaml`:

```bash
HOMIE_DATA_DIR=/path/to/homie-data
```

## 3. Start Music Assistant by itself

The hub needs an access token from Music Assistant, and Music Assistant has
to be running before it can give you one. The compose file refuses every
command until a token is set, so give it a stand-in for this one command:

```bash
MA_TOKEN=not-yet docker compose up -d music-assistant
```

Without the stand-in, Compose stops with "required variable MA_TOKEN is
missing a value".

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
is taken on your server. The fix is written at the bottom of
`hub/compose.yaml`.

## 5. Give the hub the token

Put the token in the `.env` file beside `compose.yaml`. Git ignores that
file, so the token is never committed.

```bash
MA_TOKEN=paste-the-token-here
```

Two more settings can go in the same file:

| Setting | What it does |
|---|---|
| `HOMIE_HIDE` | Speakers not to offer, by name, separated by commas. For example `HOMIE_HIDE=Garage,Office TV`. |
| `HOMIE_DATA_DIR` | Where the data folders are. Default `./data`. |

## 6. Start everything

```bash
docker compose up -d
```

The first time, this builds the hub's image from the repository. It starts
three containers:

| Container | What it is |
|---|---|
| `music-assistant` | The music engine, on port 8095. |
| `homie-hub` | The hub, on port 8380. |
| `yt-po-token` | Only needed if you use YouTube Music in Music Assistant. To leave it out, start the other two by name: `docker compose up -d music-assistant homie-hub`. |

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

Then go on to [Open the hub](open-the-hub.md).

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

3. Tell the hub where it is, in `.env`:

   ```bash
   STT_URL=http://127.0.0.1:8000
   ```

   `STT_LANGUAGE=en` fixes the language people will speak. Left out, it is
   detected. `STT_MODEL` picks another model.

4. Start the hub again so it reads the setting:

   ```bash
   docker compose up -d homie-hub
   ```

The health check then says `"voice": true`. Without `STT_URL` the hub says
`"voice": false` and the screens grey the search-by-voice button.

The speech container needs a processor with AVX. Many small NAS boxes lack
it. In that case run that one service on another machine and point `STT_URL`
at it. Any server with the common `/v1/audio/transcriptions` interface will
do.

A panel can use voice search as soon as the hub can. A phone or a laptop
also needs the hub on an https address, because browsers only allow the
microphone there. See "A name and https at home" in the
[README](../../README.md).

## Settings the compose file does not pass on

The hub reads a few more settings from its environment. `hub/compose.yaml`
does not hand them over, so to use one you add a line for it under
`homie-hub`, `environment` in that file.

| Setting | What it does |
|---|---|
| `HOMIE_CAST` | `off` stops the hub looking for Chromecast screens to show the board on. |
| `HOMIE_CAST_URL` | The hub's address as a Chromecast can open it, such as `http://192.168.1.10:8380`. The default is the server's own address and port. |
| `STT_API_KEY` | A key for the speech-to-text server, if it wants one. |
| `HOMIE_FIRMWARE_TOKEN` | The upload token for panel firmware, in place of the `upload-token` file. See [Update a panel](updating.md). |
| `LOG_LEVEL` | Set for Music Assistant in the compose file, but not for the hub. The hub's default is `info`. |

The full list is at the top of `hub/homie_hub/__main__.py`.

## Updating the hub later

```bash
git pull
docker compose up -d --build homie-hub
```

The pages every screen shows are part of the hub's image, so this is also
how a change to a page reaches every panel, phone and TV.

## Keep it at home

The hub has no sign-in. Anyone who can reach its address can control the
music. Do not forward a port to it or publish it through a tunnel.
