#!/usr/bin/env python3
"""Serve one live audio source to any number of listeners over HTTP.

ffmpeg captures the source and encodes it once; this script hands the same
bytes to every listener that connects, like a very small Icecast. A listener
always joins at "now", so nothing is buffered here beyond one encoder frame.

Needs python3 and ffmpeg, nothing else. See README.md for examples.
"""
import argparse
import os
import queue
import shlex
import subprocess
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

# MP3 can be joined mid-stream: every frame carries its own header.
ENCODE = ["-c:a", "libmp3lame", "-b:a", "320k", "-write_xing", "0", "-f", "mp3"]
# ffmpeg's sine is quiet on its own; three times louder is easy to hear on a speaker.
TONE = "-re -f lavfi -i sine=frequency=440:beep_factor=2:sample_rate=48000,volume=3"

listeners = set()
lock = threading.Lock()


def pump(args):
    """Run ffmpeg forever and copy what it encodes to every listener."""
    command = ["ffmpeg", "-hide_banner", "-loglevel", "warning", "-nostdin"]
    command += shlex.split(args.input or TONE)
    command += ["-vn", "-ac", "2", "-ar", str(args.rate)] + ENCODE
    command += ["-flush_packets", "1", "pipe:1"]
    while True:
        with subprocess.Popen(command, stdout=subprocess.PIPE, bufsize=0) as ffmpeg:
            while chunk := os.read(ffmpeg.stdout.fileno(), 4096):
                with lock:
                    for q in list(listeners):
                        try:
                            q.put_nowait(chunk)
                        except queue.Full:  # too slow to keep up: drop it
                            listeners.discard(q)
                            q.dropped = True
        print("ffmpeg stopped; trying again in 2 seconds", flush=True)
        time.sleep(2)


def handler_for(args):
    class Stream(BaseHTTPRequestHandler):
        def do_HEAD(self):
            self.send_response(200)
            self.send_header("Content-Type", "audio/mpeg")
            self.send_header("Cache-Control", "no-cache, no-store")
            self.send_header("icy-name", args.name)
            self.end_headers()

        def do_GET(self):
            self.do_HEAD()
            q = queue.Queue(maxsize=256)  # about 25 seconds at 320 kbit/s
            q.dropped = False
            with lock:
                listeners.add(q)
            try:
                while not q.dropped:
                    self.wfile.write(q.get())
            except OSError:
                pass  # the listener went away
            finally:
                with lock:
                    listeners.discard(q)

        def log_message(self, fmt, *values):
            print(f"{self.client_address[0]} {fmt % values}", flush=True)

    return Stream


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--input", help="ffmpeg input arguments, quoted as one string; default is a test tone")
    parser.add_argument("--rate", type=int, default=48000, help="output sample rate")
    parser.add_argument("--port", type=int, default=8990)
    parser.add_argument("--name", default="Receiver", help="station name sent to listeners")
    args = parser.parse_args()

    threading.Thread(target=pump, args=(args,), daemon=True).start()
    print(f"Live at http://<this machine's address>:{args.port}/live.mp3", flush=True)
    ThreadingHTTPServer(("", args.port), handler_for(args)).serve_forever()


if __name__ == "__main__":
    main()
