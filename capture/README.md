# capture

Turns a live audio source, such as the line output of a receiver, into a
stream on the home network that Music Assistant can play on any speaker or
group.

This is a proof of the software half only. It has been checked on one
computer with test signals. It has not yet been played through Music Assistant
or captured from a real audio input.

## What is here

`live_stream.py` runs ffmpeg to capture and encode the source once (MP3,
320 kbit/s, stereo), and serves the result over HTTP to any number of
listeners. Each listener joins at "now". It needs `python3` and `ffmpeg` and
nothing else.

## Run it

```sh
# A test tone, to check the chain before any hardware is involved
./live_stream.py

# A file, looped, as a stand-in for a record
./live_stream.py --input "-re -stream_loop -1 -i some-song.flac"

# Linux: a line-in or USB audio input (list them with `arecord -l`)
./live_stream.py --name "Record player" --input "-f alsa -ac 2 -ar 48000 -i hw:1,0"

# macOS: an audio input (list them with `ffmpeg -f avfoundation -list_devices true -i ""`)
./live_stream.py --input "-f avfoundation -i :0"
```

`--input` takes ffmpeg's own input arguments, so anything ffmpeg can read can
be a source. The stream is then at `http://<address of this machine>:8990/live.mp3`.
Change the port with `--port`.

Listen to it without Music Assistant:

```sh
ffplay -nodisp http://localhost:8990/live.mp3
```

The server has no sign-in and listens on every network interface, so run it
only on a home network you trust.

## Point Music Assistant at it

Start the stream first: Music Assistant inspects the address when you add it.

1. In Music Assistant open **Radio**.
2. Open the ⋮ menu in the top right and choose **Add item from URL**.
3. Enter `http://<address of the capture machine>:8990/live.mp3` and a name
   such as "Record player", then **Add**. Refresh the view if it does not show.
4. Play the new station on a speaker or group like any other station.

Homie's hub already offers Music Assistant's radio stations as picks, so the
new station appears on the panels without a change to the hub.

These steps are from Music Assistant's documentation for its
[Builtin provider](https://www.music-assistant.io/music-providers/builtin/).

## What was checked

- The server answers with `audio/mpeg`, and ffprobe reads the stream as MP3,
  48 kHz, stereo, 320 kbit/s, with no fixed length.
- Two listeners at once each received the same amount of audio.
- A 3-second file, looped, played for 8 seconds without a gap in the data, and
  the tone that came out was the tone that went in.
- A listener that stopped reading did not hold up another listener.
- Delay from audio entering ffmpeg to audio leaving a listener's decoder,
  measured with a timed tone: 0.12 to 0.19 seconds.

Not checked: capture from a real audio input, and the delay that Music
Assistant and the speakers add on top. Others report a few seconds for that
part, so expect the speakers to be audibly behind the source.

## The other way in

Music Assistant also has its own
[live sources](https://www.music-assistant.io/live-sources/). Its
[Local Audio app](https://www.music-assistant.io/player-support/local-audio/)
runs on a Linux machine with an audio input and makes that input appear in
Music Assistant directly, with no stream address to add. It is marked
experimental. It is likely to have a shorter delay than a radio stream, and it
is worth comparing with this script on the same machine.
