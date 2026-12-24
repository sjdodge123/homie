# capture

Turns a live audio source, such as the line output of a receiver, into a
stream on the home network that Music Assistant can play on any speaker or
group.

This is an experiment, and a proof of the software half only. It has been
checked on one computer with test signals, and its test tone has been played
through Music Assistant on one real speaker, about five seconds behind the
source. Nothing has been captured from a real audio input yet, and no way of
getting a receiver's audio to other speakers has been chosen.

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
- The test tone played through Music Assistant 2.11.1 on one Google Cast
  speaker, twice, and was heard in the room on the second run. The stream
  address was given straight to the speaker's queue, so no station was added.
  Music Assistant read the stream as a radio station under the name the
  server sends.
- The speaker was about 5.5 seconds behind the source on the first run and
  about 4.7 on the second. This is worked out from the moment Music Assistant
  connected and the position the speaker reported, not from a microphone, and
  it is two runs on one speaker.
- The first run used ffmpeg's plain sine tone and was too quiet to notice at
  the speaker's normal volume. The second was five times louder; the built-in
  tone is now three times louder than plain, which keeps its beeps from
  clipping. That last setting was checked for level only, not on a speaker.

So expect the speakers to be several seconds behind the source: fine in
another room, an echo within earshot of it.

Not checked: capture from a real audio input, a speaker group, and the delay
as heard by a microphone.

## The other way in

Music Assistant also has its own
[live sources](https://www.music-assistant.io/live-sources/). Its
[Local Audio app](https://www.music-assistant.io/player-support/local-audio/)
runs on a Linux machine with an audio input and makes that input appear in
Music Assistant directly, with no stream address to add. It is marked
experimental. It is likely to have a shorter delay than a radio stream, and it
is worth comparing with this script on the same machine.
