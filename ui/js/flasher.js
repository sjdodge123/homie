/*
 * The real flasher: backs up and flashes a Car Thing from a web page, over
 * WebUSB. It is the engine behind the guided setup screens; it draws nothing.
 *
 *   H.flasher.supported()                       -> { ok, reason }
 *   H.flasher.connect({ base, onStatus })       -> Promise of { name, mode }
 *   H.flasher.backup(device, { folder, onProgress, signal })
 *                                               -> Promise of { parts, bytes }
 *   H.flasher.checkBackup(folder, { sums, onProgress, signal })
 *                                               -> Promise of { parts, bytes, checksums }
 *   H.flasher.flash(device, { base, onProgress, signal })
 *                                               -> Promise of { steps, bytes }
 *   H.flasher.disconnect(device)                -> Promise
 *   H.flasher.backupStatus()                    -> { parts, bytes, checksums, at } or null
 *
 * supported(): reason is 'insecure' (the page is not https or localhost),
 * 'no-webusb' (not Chrome or Edge), 'no-files' (the browser cannot write
 * into a folder the person picks, so there is nowhere to keep a backup), or
 * null when ok.
 *
 * connect() opens the browser's device chooser, so it has to be called from
 * a click. mode is 'burn' (ready for backup and flash), 'normal' (the Car
 * Thing started up normally: unplug it and plug it back in holding preset
 * buttons 1 and 4) or 'unknown' (it has the right USB name but does not
 * answer). A Car Thing plugged in with 1 and 4 held is in its ROM's USB
 * mode, which cannot read or write storage. connect() sends it the vendor's
 * own bootloader (two files under base + 'boot/') and it comes back in burn
 * mode as a new USB device. The browser forgets its permission when that
 * happens, so the usual outcome is a rejection with code 'reconnect': call
 * connect() again from a second click and the person picks it once more.
 * onStatus, if given, hears 'opening', 'starting', 'restarting', 'ready'.
 *
 * backup() reads the same sixteen partitions scripts/flash-panel.sh dumps,
 * into seventeen files in the folder (a FileSystemDirectoryHandle with write
 * access), without holding more than a few megabytes in memory. The USB
 * protocol carries no checksum, so every partition is read from the device
 * twice and the two readings must match; the file is then read back from
 * disk and must match too. sha256sums.txt and homie-backup.json are written
 * last: a folder without them is not a backup.
 *   onProgress({ part, parts, done, total, name, phase, partDone, partTotal })
 * part counts from 1; done and total are bytes of the whole backup, and
 * done only reaches a part's size once that part is verified. phase is
 * 'read' or 'check'.
 *
 * flash() fetches base + 'meta.json' and runs its steps in order. It
 * refuses, with code 'no-backup', unless backup() finished on this page or
 * checkBackup() accepted a folder the person pointed at. Every file is
 * looked up before anything is written.
 *   onProgress({ step, steps, label, done, total, stepDone, stepTotal })
 * step counts from 1; done and total are bytes of the whole job.
 *
 * Failures reject with an Error that has a code and a message in plain
 * words:
 *   'cancelled'   the person closed the chooser, or signal was aborted
 *   'lost'        the Car Thing stopped answering or was unplugged
 *   'busy'        something else has the Car Thing, or it is mid-job
 *   'unsupported' this browser, this device mode or this installer
 *   'verify'      what was read or written did not check out
 *   'reconnect'   it restarted into burn mode: call connect() again
 *   'no-backup'   flash() refused: there is no complete backup yet
 *   'exists'      backup() refused: the folder already holds a backup
 *   'disk'        the folder could not be written or read
 *   'installer'   a file the hub should serve is missing or changed
 * and, where they apply, replug: true (unplug it and put it back in
 * flashing mode before trying again) and wrote: true (flashing had begun,
 * so the Car Thing may not start until it is flashed again).
 *
 * What goes over the wire, and why, is in the comments beside each routine.
 * In short, the ROM takes a bootloader into memory; the bootloader's burn
 * mode takes U-Boot commands as text ("bulkcmd") and answers each with one
 * line. Reading a partition is the command "upload store", after which the
 * device hands the data out in announced pieces. Writing is done by placing
 * a chunk in the device's memory and telling it to copy that to storage.
 *
 * This file uses async functions. Every browser that has WebUSB has them;
 * a browser too old to parse this file leaves H.flasher undefined, which
 * a page should treat like supported() saying no.
 *
 * Where this came from. The ROM hand-over, the large memory write and
 * bulkcmd follow pyamlboot (Copyright 2018 BayLibre SAS, Neil Armstrong;
 * Apache-2.0 OR MIT, used here under MIT). Reading a partition with
 * "upload store" follows car-thing-bootloader-tool (Copyright 2025 Dustin
 * Lieu; MIT). The partition names and sizes, the file names of a backup and
 * the order of commands are those of superbird-tool and of the manual
 * installer in nixos-superbird (Copyright 2024 Joey Eamigh; MIT). For the
 * MIT-licensed parts:
 *
 *   Permission is hereby granted, free of charge, to any person obtaining a
 *   copy of this software and associated documentation files (the
 *   "Software"), to deal in the Software without restriction, including
 *   without limitation the rights to use, copy, modify, merge, publish,
 *   distribute, sublicense, and/or sell copies of the Software, and to
 *   permit persons to whom the Software is furnished to do so, subject to
 *   the following conditions:
 *
 *   The above copyright notice and this permission notice shall be included
 *   in all copies or substantial portions of the Software.
 *
 *   THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS
 *   OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
 *   MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT.
 *   IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY
 *   CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT,
 *   TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE
 *   SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
 */
(function (H, root) {
  'use strict';

  /* ---- what a Car Thing looks like on USB ------------------------------ */

  var USB_AMLOGIC = { vendorId: 0x1b8e, productId: 0xc003 };  // ROM and burn mode
  var USB_BOOTED = { vendorId: 0x18d1, productId: 0x4e40 };   // started up normally
  var ROM_PRODUCT = 'GX-CHIP';   // the ROM's product name; burn mode has another, or none

  var REQ_RUN = 0x05;
  var REQ_WRITE_LARGE = 0x11;
  var REQ_IDENTIFY = 0x20;
  var REQ_UPLOAD = 0x33;
  var REQ_BULKCMD = 0x34;
  var REQ_GET_AMLC = 0x50;
  var REQ_WRITE_AMLC = 0x60;

  var ADDR_BL2 = 0xfffa0000;     // where the ROM wants the first-stage loader
  var ADDR_STAGE = 0x13000000;   // spare memory the bootloader lets us fill
  var RUN_KEEP_POWER = 0x10;

  var SECTOR = 512;
  var UPLOAD_MAGIC = 0xefe8;
  var UPLOAD_PIECE_MAX = 65536;  // the most one announced piece holds
  var UPLOAD_READ = 16384;       // asked for at a time within a piece
  var AMLC_BLOCK = 512;
  var AMLC_SEND = 0x4000;
  var AMLC_TRANSFER_MAX = 65536;
  var LARGE_BLOCKS_MAX = 65535;
  var COMMAND_MAX = 126;         // longer and the bootloader misreads it

  /* The storage layout of a stock Car Thing, in 512-byte sectors, in the
   * order a backup reads it. "data" comes in two sizes; the larger is tried
   * first. The reserved partition cannot be read in burn mode and is not
   * part of any backup the existing tools make either. */
  var STOCK_PARTS = [
    { part: 'bootloader', file: 'bootloader.dump', sectors: 4096 },
    { part: 'env', file: 'env.dump', sectors: 16384, text: 'env.txt' },
    { part: 'fip_a', file: 'fip_a.dump', sectors: 8192 },
    { part: 'fip_b', file: 'fip_b.dump', sectors: 8192 },
    { part: 'logo', file: 'logo.dump', sectors: 16384 },
    { part: 'dtbo_a', file: 'dtbo_a.dump', sectors: 8192 },
    { part: 'dtbo_b', file: 'dtbo_b.dump', sectors: 8192 },
    { part: 'vbmeta_a', file: 'vbmeta_a.dump', sectors: 2048 },
    { part: 'vbmeta_b', file: 'vbmeta_b.dump', sectors: 2048 },
    { part: 'boot_a', file: 'boot_a.dump', sectors: 32768 },
    { part: 'boot_b', file: 'boot_b.dump', sectors: 32768 },
    { part: 'misc', file: 'misc.dump', sectors: 16384 },
    { part: 'system_a', file: 'system_a.ext2', sectors: 1056856 },
    { part: 'system_b', file: 'system_b.ext2', sectors: 1056856 },
    { part: 'data', file: 'data.ext4', sectors: 4476752, altSectors: 4378448 },
    { part: 'settings', file: 'settings.ext4', sectors: 524288 }
  ];
  /* Nothing may be written past here: the end of the smaller "data". */
  var STOCK_STORAGE_SECTORS = 3256496 + 4378448;

  var MANIFEST = 'homie-backup.json';
  var SUMS = 'sha256sums.txt';
  var MARKER = 'homie-backup.incomplete';
  var BOOT_FILES = { bl2: 'boot/superbird.bl2.encrypted.bin', bootloader: 'boot/superbird.bootloader.img' };

  /* Times in milliseconds, and sizes. Tests shrink these. */
  var T = {
    controlMs: 10000,       // a control transfer
    commandMs: 15000,       // the answer to a command
    writeMs: 60000,         // the answer to "copy this chunk to storage"
    uploadMs: 10000,        // one piece of a partition
    sendMs: 5000,           // one block sent to the device
    closeMs: 2000,
    afterCommandMs: 200,    // the bootloader needs a breath between commands
    bl2SettleMs: 2000,      // memory set-up after the first-stage loader starts
    amlcMs: 5000,
    reappearMs: 6000,       // how long to look for it after it restarts; the
                            // browser has usually forgotten it, and only a click can ask again
    reappearPollMs: 500,
    burnSettleMs: 2000,     // it shows up on USB before it listens
    readyTries: 8,
    readyPauseMs: 1000,
    readyMs: 3000,
    writeRetries: 2,        // a chunk the device refused is sent again
    retryPauseMs: 1000,
    stageBytes: 2 * 1024 * 1024,   // copied to storage per command
    diskBytes: 4 * 1024 * 1024,    // written to the backup file at a time
    hashBytes: 8 * 1024 * 1024,    // read back from disk at a time
    fetchBytes: 8 * 1024 * 1024,   // asked of the hub at a time
    fetchRetries: 3,
    fetchPauseMs: 1000,
    progressMs: 100
  };

  var parts = STOCK_PARTS;
  var storageSectors = STOCK_STORAGE_SECTORS;
  var sessions = typeof WeakMap === 'function' ? new WeakMap() : null;
  var lastBackup = null;

  /* ---- small things ---------------------------------------------------- */

  function noop() {}

  function fail(code, message, extra) {
    var error = new Error(message);
    error.name = 'FlasherError';
    error.code = code;
    if (extra) Object.keys(extra).forEach(function (key) { error[key] = extra[key]; });
    return error;
  }

  function isOurs(error) { return !!error && error.name === 'FlasherError'; }

  function sleep(ms) {
    return new Promise(function (resolve) { root.setTimeout(resolve, ms); });
  }

  var TIMED_OUT = {};
  /* Resolves to TIMED_OUT if the promise has not settled in time. WebUSB
   * has no timeouts of its own: a transfer the device never answers stays
   * pending until the device is closed. */
  function within(promise, ms) {
    var timer;
    var clock = new Promise(function (resolve) {
      timer = root.setTimeout(function () { resolve(TIMED_OUT); }, ms);
    });
    return Promise.race([promise, clock]).then(
      function (value) { root.clearTimeout(timer); return value; },
      function (error) { root.clearTimeout(timer); throw error; });
  }

  function hex(n) { return '0x' + n.toString(16); }

  function ascii(text) {
    var out = new Uint8Array(text.length);
    for (var i = 0; i < text.length; i++) {
      var c = text.charCodeAt(i);
      if (c > 0x7f) throw fail('unsupported', 'Only plain ASCII text can be sent to the Car Thing.');
      out[i] = c;
    }
    return out;
  }

  function text(bytes, from, to) {
    var s = '';
    for (var i = from || 0; i < (to === undefined ? bytes.length : to); i++) s += String.fromCharCode(bytes[i]);
    return s;
  }

  function utf8(bytes) { return new TextDecoder().decode(bytes); }

  function padded(bytes, multiple) {
    var rest = bytes.length % multiple;
    if (!rest) return bytes;
    var out = new Uint8Array(bytes.length + multiple - rest);
    out.set(bytes);
    return out;
  }

  function megabytes(n) { return Math.round(n / 1048576) + ' MB'; }

  function checkAbort(signal) {
    if (signal && signal.aborted) throw fail('cancelled', 'Stopped before it finished.');
  }

  /* Calls back no more often than every T.progressMs, and always at the end. */
  function reporter(onProgress) {
    var last = 0;
    return function (info, force) {
      if (typeof onProgress !== 'function') return;
      var now = Date.now();
      if (!force && now - last < T.progressMs) return;
      last = now;
      try { onProgress(info); } catch (e) { /* a page's own mistake must not stop a flash */ }
    };
  }

  /* Keeps the computer awake where the browser allows it. */
  async function stayAwake() {
    try {
      var nav = root.navigator;
      if (nav && nav.wakeLock && nav.wakeLock.request) return await nav.wakeLock.request('screen');
    } catch (e) { /* not allowed just now: carry on */ }
    return null;
  }

  function letSleep(lock) {
    try { if (lock && lock.release) lock.release().catch(noop); } catch (e) { /* nothing to release */ }
  }

  /* ---- SHA-256 and CRC-32, fed a piece at a time ----------------------- */

  /* The browser's own digest wants the whole input in memory at once, and
   * the largest partition is over two gigabytes. */
  var SHA_K = new Int32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2]);

  function Sha256() {
    this.state = new Int32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
      0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
    this.words = new Int32Array(64);
    this.held = new Uint8Array(64);
    this.fill = 0;
    this.bytes = 0;
  }

  Sha256.prototype.block = function (data, at) {
    var w = this.words, s = this.state, i;
    for (i = 0; i < 16; i++, at += 4) {
      w[i] = (data[at] << 24) | (data[at + 1] << 16) | (data[at + 2] << 8) | data[at + 3];
    }
    for (i = 16; i < 64; i++) {
      var x = w[i - 15], y = w[i - 2];
      w[i] = (w[i - 16] + w[i - 7] +
        (((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3)) +
        (((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10))) | 0;
    }
    var a = s[0], b = s[1], c = s[2], d = s[3], e = s[4], f = s[5], g = s[6], h = s[7];
    for (i = 0; i < 64; i++) {
      var t1 = (h + (((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7))) +
        ((e & f) ^ (~e & g)) + SHA_K[i] + w[i]) | 0;
      var t2 = ((((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10))) +
        ((a & b) ^ (a & c) ^ (b & c))) | 0;
      h = g; g = f; f = e; e = (d + t1) | 0;
      d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    s[0] = (s[0] + a) | 0; s[1] = (s[1] + b) | 0; s[2] = (s[2] + c) | 0; s[3] = (s[3] + d) | 0;
    s[4] = (s[4] + e) | 0; s[5] = (s[5] + f) | 0; s[6] = (s[6] + g) | 0; s[7] = (s[7] + h) | 0;
  };

  Sha256.prototype.update = function (data) {
    var at = 0, length = data.length;
    this.bytes += length;
    if (this.fill) {
      var take = Math.min(64 - this.fill, length);
      this.held.set(data.subarray(0, take), this.fill);
      this.fill += take;
      at = take;
      if (this.fill < 64) return this;
      this.block(this.held, 0);
      this.fill = 0;
    }
    for (; at + 64 <= length; at += 64) this.block(data, at);
    if (at < length) {
      this.held.set(data.subarray(at), 0);
      this.fill = length - at;
    }
    return this;
  };

  /* Finishes the sum. Call once. */
  Sha256.prototype.hex = function () {
    var bytes = this.bytes;
    var tail = new Uint8Array((this.fill < 56 ? 64 : 128) - this.fill);
    tail[0] = 0x80;
    var view = new DataView(tail.buffer);
    view.setUint32(tail.length - 8, Math.floor(bytes / 0x20000000));
    view.setUint32(tail.length - 4, (bytes % 0x20000000) * 8);
    this.update(tail);
    var out = '';
    for (var i = 0; i < 8; i++) out += ('0000000' + (this.state[i] >>> 0).toString(16)).slice(-8);
    return out;
  };

  var crcTable = null;
  function crc32(bytes) {
    if (!crcTable) {
      crcTable = new Uint32Array(256);
      for (var n = 0; n < 256; n++) {
        var c = n;
        for (var k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        crcTable[n] = c >>> 0;
      }
    }
    var crc = 0xffffffff;
    for (var i = 0; i < bytes.length; i++) crc = crcTable[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
    return (crc ^ 0xffffffff) >>> 0;
  }

  /* ---- one open Car Thing ---------------------------------------------- */

  function usbBus() {
    var nav = root.navigator;
    return nav && nav.usb ? nav.usb : null;
  }

  function isAmlogic(usb) {
    return usb.vendorId === USB_AMLOGIC.vendorId && usb.productId === USB_AMLOGIC.productId;
  }

  function isBooted(usb) {
    return usb.vendorId === USB_BOOTED.vendorId && usb.productId === USB_BOOTED.productId;
  }

  function newSession(usb) {
    return {
      usb: usb,
      open: false,
      gone: false,     // unplugged
      broken: false,   // the conversation is out of step: only replugging fixes it
      busy: null,      // the job in flight
      mode: 'unknown',
      endpointIn: 0,
      endpointOut: 0,
      unwatch: noop
    };
  }

  function lost(session, what, cause) {
    var message = session.gone
      ? 'The Car Thing was unplugged.'
      : 'The Car Thing stopped answering (' + what + ').';
    return fail('lost', message + ' Unplug it, plug it back in holding buttons 1 and 4, and try again.',
      { replug: true, detail: cause && cause.message ? String(cause.message) : undefined });
  }

  /* Closing is the only way to abandon a transfer the device never answers. */
  async function shut(session) {
    session.open = false;
    try { await within(Promise.resolve(session.usb.close()), T.closeMs); } catch (e) { /* already gone */ }
  }

  async function openUsb(session) {
    var usb = session.usb;
    try {
      await usb.open();
      if (!usb.configuration) await usb.selectConfiguration(1);
      await usb.claimInterface(0);
    } catch (e) {
      try { await usb.close(); } catch (ignored) { /* never opened */ }
      throw fail('busy', 'The Car Thing could not be opened. Another program or browser tab may be ' +
        'using it; on Windows it may be missing its USB driver.',
        { detail: e && e.message ? String(e.message) : undefined });
    }
    var endpointIn = 0, endpointOut = 0;
    var interfaces = (usb.configuration && usb.configuration.interfaces) || [];
    interfaces.forEach(function (face) {
      if (face.interfaceNumber !== 0) return;
      var alternate = face.alternate || (face.alternates && face.alternates[0]);
      ((alternate && alternate.endpoints) || []).forEach(function (endpoint) {
        if (endpoint.type !== 'bulk') return;
        if (endpoint.direction === 'in' && !endpointIn) endpointIn = endpoint.endpointNumber;
        if (endpoint.direction === 'out' && !endpointOut) endpointOut = endpoint.endpointNumber;
      });
    });
    if (!endpointIn || !endpointOut) {
      try { await usb.close(); } catch (ignored) { /* nothing more to do */ }
      throw fail('unsupported', 'That USB device does not look like a Car Thing.');
    }
    session.endpointIn = endpointIn;
    session.endpointOut = endpointOut;
    session.open = true;
    session.broken = false;
  }

  /* Closes and opens again, which drops whatever was left pending. */
  async function reopen(session) {
    await shut(session);
    if (session.gone) throw lost(session, 'reopening');
    await openUsb(session);
  }

  /* Runs one WebUSB call with a time limit. Any failure here means the two
   * ends no longer agree on where they are, so the session is closed. */
  async function usbCall(session, what, ms, start) {
    if (session.gone || session.broken || !session.open) throw lost(session, what);
    var pending, result;
    try {
      pending = start();
      result = await within(pending, ms);
    } catch (e) {
      session.broken = true;
      await shut(session);
      throw lost(session, what, e);
    }
    if (result === TIMED_OUT) {
      pending.catch(noop);
      session.broken = true;
      await shut(session);
      var error = lost(session, what + ' took too long');
      error.timedOut = true;
      throw error;
    }
    if (result && result.status && result.status !== 'ok') {
      // 'stall': the device refused; 'babble': it sent more than was asked for.
      session.broken = true;
      await shut(session);
      throw lost(session, what + ': ' + result.status);
    }
    return result;
  }

  function setup(request, value, index) {
    return { requestType: 'vendor', recipient: 'device', request: request, value: value & 0xffff, index: index & 0xffff };
  }

  function controlOut(session, request, value, index, data, what) {
    return usbCall(session, what, T.controlMs, function () {
      return data ? session.usb.controlTransferOut(setup(request, value, index), data)
        : session.usb.controlTransferOut(setup(request, value, index));
    });
  }

  async function controlIn(session, request, value, index, length, what, ms) {
    var result = await usbCall(session, what, ms || T.controlMs, function () {
      return session.usb.controlTransferIn(setup(request, value, index), length);
    });
    return viewBytes(result.data);
  }

  async function bulkOut(session, data, what) {
    var result = await usbCall(session, what, T.sendMs, function () {
      return session.usb.transferOut(session.endpointOut, data);
    });
    if (result.bytesWritten !== data.length) {
      session.broken = true;
      await shut(session);
      throw lost(session, what + ': only part was sent');
    }
  }

  async function bulkIn(session, length, what, ms) {
    var result = await usbCall(session, what, ms, function () {
      return session.usb.transferIn(session.endpointIn, length);
    });
    return viewBytes(result.data);
  }

  function viewBytes(view) {
    if (!view) return new Uint8Array(0);
    return new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
  }

  /* ---- the Amlogic protocol -------------------------------------------- */

  /* Eight bytes; the fourth is the stage answering: 0 for the ROM, 8 for
   * the first-stage loader, 16 for the bootloader. */
  function identify(session) {
    return controlIn(session, REQ_IDENTIFY, 0, 0, 8, 'identifying it');
  }

  /* Fills the device's memory from address on. The request names a block
   * length and count; the blocks then go out one transfer each. */
  async function writeLargeMemory(session, address, data, blockLength, what) {
    var body = padded(data, blockLength);
    var most = LARGE_BLOCKS_MAX * blockLength;
    for (var start = 0; start < body.length; start += most) {
      var length = Math.min(most, body.length - start);
      var header = new Uint8Array(16);
      var view = new DataView(header.buffer);
      view.setUint32(0, (address + start) >>> 0, true);
      view.setUint32(4, length, true);
      await controlOut(session, REQ_WRITE_LARGE, blockLength, length / blockLength, header, what);
      for (var at = start; at < start + length; at += blockLength) {
        await bulkOut(session, body.subarray(at, at + blockLength), what);
      }
    }
  }

  function run(session, address) {
    var where = new Uint8Array(4);
    new DataView(where.buffer).setUint32(0, (address | RUN_KEEP_POWER) >>> 0, true);
    return controlOut(session, REQ_RUN, address >>> 16, address & 0xffff, where, 'starting the loader');
  }

  /* The sum the first-stage loader checks: little-endian words, added up. */
  function wordSum(data) {
    var sum = 0;
    for (var at = 0; at < data.length; at += 4) {
      var left = data.length - at;
      var word = data[at];
      if (left >= 2) word |= data[at + 1] << 8;
      if (left >= 3) word |= data[at + 2] << 16;
      if (left >= 4) word |= data[at + 3] << 24;
      sum = (sum + (word >>> 0)) >>> 0;
    }
    return sum;
  }

  /* The first-stage loader asks for a stretch of the bootloader image. */
  async function nextRequest(session) {
    await controlOut(session, REQ_GET_AMLC, AMLC_BLOCK, 0, null, 'asking what it needs');
    var ask = await bulkIn(session, AMLC_BLOCK, 'hearing what it needs', T.amlcMs);
    if (ask.length < 16 || text(ask, 0, 4) !== 'AMLC') {
      session.broken = true;
      await shut(session);
      throw lost(session, 'it asked for something unexpected');
    }
    var view = new DataView(ask.buffer, ask.byteOffset, ask.byteLength);
    var okay = new Uint8Array(16);
    okay.set(ascii('OKAY'));
    await bulkOut(session, okay, 'acknowledging');
    return { length: view.getUint32(8, true), offset: view.getUint32(12, true) };
  }

  async function sendStretch(session, offset, data) {
    await controlOut(session, REQ_WRITE_AMLC, Math.floor(offset / AMLC_BLOCK), data.length - 1, null, 'sending the bootloader');
    for (var at = 0; at < data.length; at += AMLC_SEND) {
      await bulkOut(session, data.subarray(at, Math.min(at + AMLC_SEND, data.length)), 'sending the bootloader');
    }
    var ack = await bulkIn(session, 16, 'waiting for it to accept the bootloader', T.amlcMs);
    if (ack.length < 4 || text(ack, 0, 4) !== 'OKAY') {
      session.broken = true;
      await shut(session);
      throw lost(session, 'it did not accept the bootloader');
    }
  }

  async function answerRequest(session, seq, offset, data) {
    for (var at = 0; at < data.length; at += AMLC_TRANSFER_MAX) {
      await sendStretch(session, at, data.subarray(at, Math.min(at + AMLC_TRANSFER_MAX, data.length)));
    }
    // A closing block: the sum of the whole stretch, and its first block again.
    var closing = new Uint8Array(AMLC_BLOCK);
    closing.set(ascii('AMLS'));
    closing[4] = seq & 0xff;
    new DataView(closing.buffer).setUint32(8, wordSum(data), true);
    closing.set(data.subarray(16, AMLC_BLOCK), 16);
    await sendStretch(session, offset, closing);
  }

  /* From the ROM's USB mode to burn mode: the first-stage loader goes into
   * memory and is started, then asks for the bootloader a stretch at a
   * time. It is finished when it asks for the same stretch twice. Both
   * files are the vendor's own, signed, and only ever sit in memory. */
  async function startBootloader(session, bl2, bootloader) {
    await writeLargeMemory(session, ADDR_BL2, bl2, 4096, 'sending the loader');
    await run(session, ADDR_BL2);
    await sleep(T.bl2SettleMs);
    var before = null;
    for (var seq = 0; seq < 64; seq++) {
      var ask = await nextRequest(session);
      if (before && ask.length === before.length && ask.offset === before.offset) return;
      before = ask;
      if (ask.offset + ask.length > bootloader.length) {
        session.broken = true;
        await shut(session);
        throw fail('installer', 'The bootloader file on the hub is not the one this Car Thing asks for.', { replug: true });
      }
      await answerRequest(session, seq, ask.offset, bootloader.subarray(ask.offset, ask.offset + ask.length));
    }
    session.broken = true;
    await shut(session);
    throw lost(session, 'it never finished loading the bootloader');
  }

  /* Sends one U-Boot command and returns its one-line answer. */
  async function bulkcmd(session, command, ms) {
    if (command.length > COMMAND_MAX) throw fail('unsupported', 'A command for the Car Thing is too long.');
    await controlOut(session, REQ_BULKCMD, 0, 2, ascii(command + '\0'), '"' + command + '"');
    var reply = await bulkIn(session, 512, 'the answer to "' + command + '"', ms || T.commandMs);
    var end = 0;
    while (end < reply.length && reply[end] !== 0) end++;
    await sleep(T.afterCommandMs);
    return text(reply, 0, end).trim();
  }

  /* The same, and anything but "success" is a failure. The two ends are
   * still in step after a refusal, so the session stays usable. */
  async function command(session, line, ms) {
    var reply = await bulkcmd(session, line, ms);
    if (reply.toLowerCase().indexOf('success') < 0) {
      throw fail('lost', 'The Car Thing refused a command ("' + line + '"). Unplug it, plug it back in ' +
        'holding buttons 1 and 4, and try again.', { replug: true, refused: true, detail: reply });
    }
    return reply;
  }

  /* Reads a whole partition, handing each run of bytes to sink in order.
   * After the command, the device is asked again and again what comes
   * next; it answers with a marker and a length, then sends that many
   * bytes. Nothing in the exchange checks the bytes themselves. */
  async function readPartition(session, part, size, sink, signal) {
    await command(session, 'amlmmc part 1');
    await command(session, 'upload store ' + part + ' normal ' + hex(size));
    var got = 0;
    while (got < size) {
      checkAbort(signal);
      var head = await controlIn(session, REQ_UPLOAD, 0x1000, 16, 16, 'reading ' + part, T.uploadMs);
      var piece = 0;
      if (head.length >= 8) {
        var view = new DataView(head.buffer, head.byteOffset, head.byteLength);
        if (view.getUint32(0, true) === UPLOAD_MAGIC) piece = view.getUint32(4, true);
      }
      if (piece < 1 || piece > UPLOAD_PIECE_MAX) {
        session.broken = true;
        await shut(session);
        throw lost(session, 'reading ' + part + ': it lost its place');
      }
      if (got + piece > size) piece = size - got;
      var have = 0;
      while (have < piece) {
        var want = Math.min(UPLOAD_READ, piece - have);
        // Whole packets only: asking for less than the device sends is an error.
        var chunk = await bulkIn(session, Math.ceil(want / SECTOR) * SECTOR, 'reading ' + part, T.uploadMs);
        if (chunk.length === 0 || chunk.length > piece - have) {
          session.broken = true;
          await shut(session);
          throw lost(session, 'reading ' + part + ': it sent the wrong amount');
        }
        await sink(chunk);
        have += chunk.length;
      }
      got += piece;
    }
  }

  /* ---- finding and opening one ----------------------------------------- */

  function supported() {
    if (root.isSecureContext === false) return { ok: false, reason: 'insecure' };
    if (!usbBus()) return { ok: false, reason: 'no-webusb' };
    if (typeof root.showDirectoryPicker !== 'function') return { ok: false, reason: 'no-files' };
    return { ok: true, reason: null };
  }

  function requireSupport() {
    var state = supported();
    if (state.ok) return;
    var why = {
      'insecure': 'This page has to be opened over https, or on the computer the hub runs on, to reach USB.',
      'no-webusb': 'This browser cannot reach USB devices. Use Chrome or Edge on a computer.',
      'no-files': 'This browser cannot save a backup into a folder. Use Chrome or Edge on a computer.'
    };
    throw fail('unsupported', why[state.reason], { reason: state.reason });
  }

  function baseOf(options) {
    var base = (options && options.base) || H.flasher.base;
    return base.charAt(base.length - 1) === '/' ? base : base + '/';
  }

  /* Hears of the device being unplugged, so a job waiting on the hub or the
   * disk stops at its next step instead of at a time limit. */
  function watch(session) {
    var bus = usbBus();
    if (!bus || !bus.addEventListener) return;
    var gone = function (event) {
      if (event && event.device === session.usb) {
        session.gone = true;
        session.open = false;
      }
    };
    bus.addEventListener('disconnect', gone);
    session.unwatch = function () {
      try { bus.removeEventListener('disconnect', gone); } catch (e) { /* bus went away */ }
    };
  }

  /* The bootloader shows up on USB a few seconds before it takes commands. */
  async function waitUntilReady(session, tries) {
    for (var attempt = 0; attempt < tries; attempt++) {
      try {
        var reply = await bulkcmd(session, 'amlmmc part 1', T.readyMs);
        if (reply.toLowerCase().indexOf('success') >= 0) return true;
      } catch (e) {
        if (session.gone) throw e;
        try { await reopen(session); } catch (again) { return false; }
      }
      if (attempt + 1 < tries) await sleep(T.readyPauseMs);
    }
    return false;
  }

  async function findRestarted(old) {
    var bus = usbBus();
    var deadline = Date.now() + T.reappearMs;
    for (;;) {
      var known = [];
      try { known = await bus.getDevices(); } catch (e) { /* ask again */ }
      for (var i = 0; i < known.length; i++) {
        if (known[i] !== old && isAmlogic(known[i]) && known[i].productName !== ROM_PRODUCT) return known[i];
      }
      if (Date.now() >= deadline) return null;
      await sleep(T.reappearPollMs);
    }
  }

  async function fetchWhole(url, least) {
    var response;
    try {
      response = await root.fetch(url, { cache: 'no-store' });
    } catch (e) {
      throw fail('installer', 'The hub could not be reached for ' + url + '.');
    }
    if (!response.ok) throw fail('installer', 'The hub does not have ' + url + ' (it answered ' + response.status + ').');
    var bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.length < (least || 1)) throw fail('installer', 'The hub sent something too small for ' + url + '.');
    return bytes;
  }

  function handleFor(session) {
    var device = { name: 'Car Thing', mode: session.mode, product: session.usb.productName || null };
    if (sessions) sessions.set(device, session);
    else Object.defineProperty(device, '_session', { value: session });
    return device;
  }

  function sessionOf(device) {
    var session = device && (sessions ? sessions.get(device) : device._session);
    if (!session) throw fail('unsupported', 'That is not a Car Thing this page connected to.');
    return session;
  }

  async function connect(options) {
    options = options || {};
    requireSupport();
    var say = function (status) {
      try { if (typeof options.onStatus === 'function') options.onStatus(status); } catch (e) { /* the page's own mistake */ }
    };
    var bus = usbBus();
    var usb;
    try {
      usb = await bus.requestDevice({ filters: [USB_AMLOGIC, USB_BOOTED] });
    } catch (e) {
      if (e && e.name === 'NotFoundError') throw fail('cancelled', 'No Car Thing was chosen.');
      throw fail('unsupported', 'The browser would not show its list of USB devices.',
        { detail: e && e.message ? String(e.message) : undefined });
    }

    var session = newSession(usb);
    if (isBooted(usb)) {
      session.mode = 'normal';
      return handleFor(session);
    }
    if (!isAmlogic(usb)) throw fail('unsupported', 'That USB device is not a Car Thing.');

    say('opening');
    var rom = usb.productName === ROM_PRODUCT;
    var files = null;
    if (rom) {
      // Fetched before the device is touched: a hub without them changes nothing.
      var base = baseOf(options);
      files = await Promise.all([fetchWhole(base + BOOT_FILES.bl2, 16384), fetchWhole(base + BOOT_FILES.bootloader, 16384)]);
    }
    await openUsb(session);
    watch(session);

    if (rom) {
      say('starting');
      try {
        await startBootloader(session, files[0], files[1]);
      } finally {
        session.unwatch();
        await shut(session);
      }
      say('restarting');
      var restarted = await findRestarted(usb);
      if (!restarted) {
        throw fail('reconnect', 'The Car Thing has restarted into flashing mode. Choose it once more to carry on.');
      }
      await sleep(T.burnSettleMs);
      session = newSession(restarted);
      await openUsb(session);
      watch(session);
    }

    var ready = false;
    try {
      // One picked straight after a restart may still be a few seconds from listening.
      ready = await waitUntilReady(session, T.readyTries);
    } catch (e) {
      session.unwatch();
      await shut(session);
      throw e;
    }
    session.mode = ready ? 'burn' : 'unknown';
    if (!ready) {
      session.unwatch();
      await shut(session);
    }
    say('ready');
    return handleFor(session);
  }

  async function disconnect(device) {
    var session = device && (sessions ? sessions.get(device) : device._session);
    if (!session) return;
    session.unwatch();
    session.broken = true;   // a job still running stops at its next USB call
    await shut(session);
    if (sessions) sessions.delete(device);
    device.mode = 'unknown';
  }

  /* One job at a time on a Car Thing. */
  async function exclusively(session, name, job) {
    if (session.busy) throw fail('busy', 'The Car Thing is in the middle of a ' + session.busy + '.');
    session.busy = name;
    var lock = await stayAwake();
    try {
      return await job();
    } finally {
      session.busy = null;
      letSleep(lock);
    }
  }

  function requireBurn(session) {
    if (session.mode === 'normal') {
      throw fail('unsupported', 'The Car Thing started up normally. Unplug it, then plug it back in holding buttons 1 and 4.');
    }
    if (session.mode !== 'burn') throw fail('unsupported', 'The Car Thing is not in flashing mode.');
    if (session.gone || session.broken || !session.open) throw lost(session, 'it is no longer connected');
  }

  /* ---- the backup folder ----------------------------------------------- */

  function disk(what, error) {
    if (isOurs(error)) return error;
    var name = error && error.name;
    var message = name === 'QuotaExceededError' ? 'The disk is full.'
      : name === 'NotAllowedError' || name === 'SecurityError' ? 'The browser was not allowed to use that folder.'
      : name === 'NotFoundError' ? 'The folder, or a file in it, has gone.'
      : name === 'AbortError' ? 'The browser refused to keep the file.'
      : 'The folder could not be used.';
    return fail('disk', message + ' (' + what + ')', { detail: error && error.message ? String(error.message) : undefined });
  }

  async function hasFile(folder, name) {
    try {
      await folder.getFileHandle(name);
      return true;
    } catch (e) {
      if (e && e.name === 'NotFoundError') return false;
      if (e && e.name === 'TypeMismatchError') return true;
      throw disk('looking for ' + name, e);
    }
  }

  async function openFile(folder, name) {
    try {
      return await (await folder.getFileHandle(name)).getFile();
    } catch (e) {
      if (e && e.name === 'NotFoundError') return null;
      throw disk('opening ' + name, e);
    }
  }

  async function readText(folder, name) {
    var file = await openFile(folder, name);
    if (!file) return null;
    try { return await file.text(); } catch (e) { throw disk('reading ' + name, e); }
  }

  async function writeSmall(folder, name, content) {
    try {
      var handle = await folder.getFileHandle(name, { create: true });
      var out = await handle.createWritable();
      await out.write(content);
      await out.close();
    } catch (e) {
      throw disk('writing ' + name, e);
    }
  }

  async function removeFile(folder, name) {
    try { await folder.removeEntry(name); } catch (e) { /* not there */ }
  }

  /* The sum of a file as it now sits on disk. */
  async function sumOnDisk(file, onBytes, signal) {
    var sum = new Sha256();
    for (var at = 0; at < file.size; at += T.hashBytes) {
      checkAbort(signal);
      var piece;
      try {
        piece = new Uint8Array(await file.slice(at, Math.min(at + T.hashBytes, file.size)).arrayBuffer());
      } catch (e) {
        throw disk('reading ' + file.name + ' back', e);
      }
      sum.update(piece);
      if (onBytes) onBytes(Math.min(at + T.hashBytes, file.size));
    }
    return sum.hex();
  }

  /* "name=value" lines from a dump of the env partition: four bytes of
   * CRC-32, then name=value entries each ended by a zero byte, the list
   * ended by one more. */
  function readEnv(bytes) {
    var body = bytes.subarray(4);
    var stored = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0, true);
    var lines = [];
    var start = 0;
    for (var i = 0; i < body.length; i++) {
      if (body[i] !== 0) continue;
      if (i === start) break;
      var entry = text(body, start, i);
      if (entry.indexOf('=') < 1) break;
      lines.push(entry);
      start = i + 1;
    }
    return { text: lines.map(function (line) { return line + '\n'; }).join(''), count: lines.length, crcOk: crc32(body) === stored };
  }

  function partFiles() {
    var names = [];
    parts.forEach(function (p) {
      names.push(p.file);
      if (p.text) names.push(p.text);
    });
    return names;
  }

  /* Tries a size by asking the device to read the last sector at that size. */
  async function sizeOf(session, entry) {
    var sizes = [entry.sectors].concat(entry.altSectors ? [entry.altSectors] : []);
    for (var i = 0; i < sizes.length; i++) {
      var size = sizes[i] * SECTOR;
      var probe = 'amlmmc read ' + entry.part + ' ' + hex(ADDR_STAGE) + ' ' + hex(size - SECTOR) + ' ' + hex(SECTOR);
      try {
        await command(session, probe);
        return size;
      } catch (e) {
        if (e.refused) continue;
        // Some bootloaders go quiet instead of saying no. Start over and try the next size.
        if (!e.timedOut || session.gone || i + 1 >= sizes.length) throw e;
        await reopen(session);
        if (!(await waitUntilReady(session, 2))) throw e;
      }
    }
    throw fail('unsupported', 'This Car Thing\'s storage is not laid out like a stock one ("' + entry.part +
      '" is not the expected size), so it cannot be backed up from here.');
  }

  async function backup(device, options) {
    options = options || {};
    requireSupport();
    var session = sessionOf(device);
    var folder = options.folder;
    if (!folder || typeof folder.getFileHandle !== 'function') {
      throw fail('unsupported', 'backup() needs the folder the person picked.');
    }
    return exclusively(session, 'backup', function () {
      return backupInto(session, folder, options);
    });
  }

  async function backupInto(session, folder, options) {
    requireBurn(session);
    var signal = options.signal;
    var report = reporter(options.onProgress);
    var names = partFiles();

    // A finished backup is the only way back to the original software, and
    // it belongs to one Car Thing. It is never written over.
    if (await hasFile(folder, MANIFEST)) {
      throw fail('exists', 'That folder already holds a complete backup. Pick an empty folder for this Car Thing.');
    }
    if (!(await hasFile(folder, MARKER))) {
      for (var n = 0; n < names.length; n++) {
        if (await hasFile(folder, names[n])) {
          throw fail('exists', 'That folder already holds backup files. Pick an empty folder for this Car Thing.');
        }
      }
    }
    await writeSmall(folder, MARKER, 'A backup into this folder was started and has not finished.\n');

    await command(session, 'amlmmc part 1');

    // Sizes first, so the total is known before the long part starts.
    var sizes = [];
    for (var s = 0; s < parts.length; s++) {
      checkAbort(signal);
      sizes.push(await sizeOf(session, parts[s]));
    }
    var total = sizes.reduce(function (a, b) { return a + b; }, 0);

    var records = [];
    var doneBefore = 0;
    var index = 0;
    for (var p = 0; p < parts.length; p++) {
      var entry = parts[p];
      var size = sizes[p];
      index += 1;
      var tell = makeTell(report, index, names.length, entry.file, doneBefore, total, size);
      var sum = await backupOne(session, folder, entry, size, tell, signal);
      records.push({ file: entry.file, partition: entry.part, bytes: size, sha256: sum });
      doneBefore += size;
      tell('check', 1, true);

      if (entry.text) {
        index += 1;
        var dump = await openFile(folder, entry.file);
        var env = readEnv(new Uint8Array(await dump.arrayBuffer()));
        if (!env.count) throw fail('verify', 'The Car Thing\'s startup settings could not be read from its backup.');
        await writeSmall(folder, entry.text, env.text);
        var written = await openFile(folder, entry.text);
        if (!written || written.size !== env.text.length) {
          throw fail('verify', entry.text + ' did not reach the disk whole.');
        }
        records.push({ file: entry.text, from: entry.file, bytes: env.text.length,
          sha256: new Sha256().update(ascii(env.text)).hex(), crcOk: env.crcOk });
        report({ part: index, parts: names.length, done: doneBefore, total: total, name: entry.text,
          phase: 'check', partDone: env.text.length, partTotal: env.text.length }, true);
      }
    }

    var bytes = records.reduce(function (a, r) { return a + r.bytes; }, 0);
    await writeSmall(folder, SUMS, records.map(function (r) { return r.sha256 + '  ' + r.file + '\n'; }).join(''));
    await writeSmall(folder, MANIFEST, JSON.stringify({
      kind: 'homie-carthing-backup',
      format: 1,
      complete: true,
      made: new Date().toISOString(),
      bytes: bytes,
      parts: records
    }, null, 2) + '\n');
    await removeFile(folder, MARKER);

    lastBackup = { folder: folder, parts: records.length, bytes: bytes, checksums: true, at: Date.now() };
    return { parts: records.length, bytes: bytes };
  }

  /* Progress for one part: half for the first reading, the rest for the
   * second reading and the look at the disk. */
  function makeTell(report, index, count, name, doneBefore, total, size) {
    return function (phase, fraction, force) {
      var partDone = Math.floor(size * fraction);
      report({ part: index, parts: count, done: doneBefore + partDone, total: total, name: name,
        phase: phase, partDone: partDone, partTotal: size }, force);
    };
  }

  async function backupOne(session, folder, entry, size, tell, signal) {
    // First reading: to disk, summed on the way.
    var first = new Sha256();
    var out;
    try {
      out = await (await folder.getFileHandle(entry.file, { create: true })).createWritable();
    } catch (e) {
      throw disk('creating ' + entry.file, e);
    }
    var buffer = new Uint8Array(Math.min(T.diskBytes, size));
    var filled = 0, got = 0;
    var flush = async function () {
      if (!filled) return;
      try { await out.write(buffer.subarray(0, filled)); } catch (e) { throw disk('writing ' + entry.file, e); }
      // A fresh buffer each time: the browser may still be reading the last one.
      buffer = new Uint8Array(buffer.length);
      filled = 0;
    };
    try {
      tell('read', 0, true);
      await readPartition(session, entry.part, size, async function (chunk) {
        first.update(chunk);
        for (var at = 0; at < chunk.length;) {
          var take = Math.min(buffer.length - filled, chunk.length - at);
          buffer.set(chunk.subarray(at, at + take), filled);
          filled += take;
          at += take;
          if (filled === buffer.length) await flush();
        }
        got += chunk.length;
        tell('read', 0.5 * got / size);
      }, signal);
      await flush();
    } catch (e) {
      try { await out.abort(); } catch (ignored) { /* nothing was kept */ }
      throw e;
    }
    try { await out.close(); } catch (e) { throw disk('saving ' + entry.file, e); }
    var firstSum = first.hex();

    // Second reading: summed only. Two readings that agree are the only
    // evidence there is that the first one arrived intact.
    var second = new Sha256();
    var again = 0;
    await readPartition(session, entry.part, size, async function (chunk) {
      second.update(chunk);
      again += chunk.length;
      tell('check', 0.5 + 0.4 * again / size);
    }, signal);
    if (second.hex() !== firstSum) {
      throw fail('verify', 'Two readings of "' + entry.part + '" from the Car Thing did not match, so the backup ' +
        'cannot be trusted. This is usually the cable: use a direct USB-C data cable and try again.', { replug: true });
    }

    // And what the disk now holds.
    var file = await openFile(folder, entry.file);
    if (!file || file.size !== size) {
      throw fail('verify', entry.file + ' did not reach the disk whole (' + (file ? file.size : 0) + ' of ' + size + ' bytes).');
    }
    var onDisk = await sumOnDisk(file, function (bytes) { tell('check', 0.9 + 0.1 * bytes / size); }, signal);
    if (onDisk !== firstSum) throw fail('verify', entry.file + ' on disk does not match what was read from the Car Thing.');
    return firstSum;
  }

  function parseSums(content) {
    var sums = {};
    String(content || '').split(/\r?\n/).forEach(function (line) {
      var found = /^([0-9a-fA-F]{64})[ \t]+\*?(.+)$/.exec(line.trim());
      if (found) sums[found[2].replace(/^.*[\\/]/, '')] = found[1].toLowerCase();
    });
    return sums;
  }

  /* Looks over a folder the person says holds a backup, and if it is whole,
   * lets flash() go ahead. With sums (from homie-backup.json or
   * sha256sums.txt in the folder, or options.sums holding the text of a
   * checksum file kept beside it) every file is summed again. Without, all
   * that can be checked is that each file is there at exactly the size of
   * its partition and that the startup settings are intact. Nothing here
   * can tell whose Car Thing a backup came from. */
  async function checkBackup(folder, options) {
    options = options || {};
    var signal = options.signal;
    if (!folder || typeof folder.getFileHandle !== 'function') {
      throw fail('unsupported', 'checkBackup() needs the folder the person picked.');
    }
    var report = reporter(options.onProgress);
    var names = partFiles();
    var sums = null;
    if (options.sums) sums = parseSums(options.sums);
    if (!sums) {
      var manifest = await readText(folder, MANIFEST);
      if (manifest) {
        try {
          var parsed = JSON.parse(manifest);
          if (parsed && parsed.complete === true && Array.isArray(parsed.parts)) {
            sums = {};
            parsed.parts.forEach(function (r) { if (r && r.file && r.sha256) sums[r.file] = String(r.sha256).toLowerCase(); });
          }
        } catch (e) { /* not ours: fall through */ }
      }
    }
    if (!sums) {
      var listed = await readText(folder, SUMS);
      if (listed) sums = parseSums(listed);
    }
    if (await hasFile(folder, MARKER)) {
      throw fail('verify', 'A backup into that folder was started and never finished.');
    }

    var files = [];
    var total = 0;
    for (var i = 0; i < parts.length; i++) {
      var entry = parts[i];
      var file = await openFile(folder, entry.file);
      if (!file) throw fail('verify', 'That folder is not a complete backup: ' + entry.file + ' is missing.');
      var fits = file.size === entry.sectors * SECTOR || (entry.altSectors && file.size === entry.altSectors * SECTOR);
      if (!fits) throw fail('verify', 'That folder is not a complete backup: ' + entry.file + ' is the wrong size.');
      files.push({ name: entry.file, file: file });
      total += file.size;
      if (entry.text) {
        var words = await openFile(folder, entry.text);
        if (!words || !words.size) throw fail('verify', 'That folder is not a complete backup: ' + entry.text + ' is missing.');
        var env = readEnv(new Uint8Array(await file.arrayBuffer()));
        if (!env.count || !env.crcOk) throw fail('verify', 'That folder is not a complete backup: ' + entry.file + ' is damaged.');
        files.push({ name: entry.text, file: words });
        total += words.size;
      }
    }

    var checksums = false;
    if (sums) {
      var done = 0;
      for (var f = 0; f < files.length; f++) {
        var item = files[f];
        if (!sums[item.name]) throw fail('verify', 'The checksums for that backup do not cover ' + item.name + '.');
        var before = done;
        var sum = await sumOnDisk(item.file, function (bytes) {
          report({ part: f + 1, parts: files.length, done: before + bytes, total: total, name: item.name,
            phase: 'check', partDone: bytes, partTotal: item.file.size });
        }, signal);
        if (sum !== sums[item.name]) throw fail('verify', item.name + ' in that folder does not match its checksum.');
        done += item.file.size;
        report({ part: f + 1, parts: files.length, done: done, total: total, name: item.name,
          phase: 'check', partDone: item.file.size, partTotal: item.file.size }, true);
      }
      checksums = true;
    }
    lastBackup = { folder: folder, parts: files.length, bytes: total, checksums: checksums, at: Date.now() };
    return { parts: files.length, bytes: total, checksums: checksums };
  }

  function backupStatus() {
    if (!lastBackup) return null;
    return { parts: lastBackup.parts, bytes: lastBackup.bytes, checksums: lastBackup.checksums, at: lastBackup.at };
  }

  /* ---- the installer, fetched from the hub ----------------------------- */

  function installerGone(url, why) {
    return fail('installer', 'The installer on the hub could not be used: ' + url + ' ' + why + '.');
  }

  function totalFrom(response) {
    var range = response.headers.get('Content-Range');
    var found = range && /\/(\d+)\s*$/.exec(range);
    return found ? Number(found[1]) : null;
  }

  function versionOf(response) {
    return response.headers.get('ETag') || response.headers.get('Last-Modified') || '';
  }

  async function ask(url, first, last) {
    var options = { cache: 'no-store' };
    if (first !== undefined) options.headers = { Range: 'bytes=' + first + '-' + last };
    try {
      return await root.fetch(url, options);
    } catch (e) {
      throw installerGone(url, 'could not be fetched');
    }
  }

  /* How big a file is, and whether the hub will hand it out in pieces. */
  async function probe(url) {
    var response = await ask(url, 0, 0);
    if (response.status === 206) {
      var size = totalFrom(response);
      try { await response.arrayBuffer(); } catch (e) { /* one byte, not needed */ }
      if (size === null) throw installerGone(url, 'came without its size');
      return { url: url, size: size, ranged: true, version: versionOf(response) };
    }
    if (response.status === 200) {
      var length = Number(response.headers.get('Content-Length'));
      try { if (response.body && response.body.cancel) await response.body.cancel(); } catch (e) { /* not needed */ }
      if (!(length > 0)) throw installerGone(url, 'came without its size');
      return { url: url, size: length, ranged: false, version: versionOf(response) };
    }
    throw installerGone(url, 'is missing (the hub answered ' + response.status + ')');
  }

  /* Hands a file out in order, a requested number of bytes at a time,
   * without ever holding more than one stretch of it. */
  function openSource(info) {
    var at = 0;            // bytes handed out so far
    var fetched = 0;       // bytes asked of the hub so far
    var held = null;       // the stretch in hand
    var heldAt = 0;
    var reader = null;     // when the hub will not serve pieces: one long download

    async function fetchStretch(first) {
      var last = Math.min(first + T.fetchBytes, info.size) - 1;
      for (var attempt = 0; ; attempt++) {
        try {
          var response = await ask(info.url, first, last);
          if (response.status !== 206) throw installerGone(info.url, 'stopped being served in pieces');
          if (totalFrom(response) !== info.size || versionOf(response) !== info.version) {
            var changed = installerGone(info.url, 'changed while it was being used');
            changed.final = true;
            throw changed;
          }
          var bytes = new Uint8Array(await response.arrayBuffer());
          if (bytes.length !== last - first + 1) throw installerGone(info.url, 'arrived short');
          return bytes;
        } catch (e) {
          if ((isOurs(e) && e.final) || attempt + 1 >= T.fetchRetries) throw isOurs(e) ? e : installerGone(info.url, 'could not be fetched');
          await sleep(T.fetchPauseMs);
        }
      }
    }

    async function more() {
      if (info.ranged) {
        held = await fetchStretch(fetched);
        fetched += held.length;
        heldAt = 0;
        return;
      }
      if (!reader) {
        var response = await ask(info.url);
        if (response.status !== 200 || !response.body) throw installerGone(info.url, 'could not be fetched');
        reader = response.body.getReader();
      }
      var next;
      try { next = await reader.read(); } catch (e) { throw installerGone(info.url, 'broke off part-way'); }
      if (next.done) throw installerGone(info.url, 'ended early');
      held = next.value;
      heldAt = 0;
    }

    return {
      size: info.size,
      /* Exactly length bytes, or what is left of the file. */
      read: async function (length) {
        length = Math.min(length, info.size - at);
        var out = new Uint8Array(length);
        var filled = 0;
        while (filled < length) {
          if (!held || heldAt >= held.length) await more();
          var take = Math.min(length - filled, held.length - heldAt);
          out.set(held.subarray(heldAt, heldAt + take), filled);
          heldAt += take;
          filled += take;
        }
        at += length;
        return out;
      },
      close: function () {
        held = null;
        try { if (reader) reader.cancel().catch(noop); } catch (e) { /* already closed */ }
      }
    };
  }

  /* ---- flashing -------------------------------------------------------- */

  /* Reads meta.json into a plan, refusing anything it does not know how to
   * do before the Car Thing is touched.
   *
   * "writeLargeMemory" here means what the installer's own manual script
   * does with it: write this file to storage starting at this byte. That is
   * not what the step's name says, and a flasher that takes the name at its
   * word would write to memory instead. "writeUserArea" (a start sector and
   * a file) is the same thing said plainly, and is taken too. */
  function planFrom(meta, base) {
    if (!meta || !Array.isArray(meta.steps) || !meta.steps.length) {
      throw fail('unsupported', 'The installer on the hub has no steps.');
    }
    var cannot = function (why) { return fail('unsupported', 'The installer on the hub cannot be used from here: ' + why + '.'); };
    var fileOf = function (data, what) {
      var path = data && typeof data === 'object' && !Array.isArray(data) ? data.filePath : null;
      if (typeof path !== 'string' || !path || /^[a-z]+:|^\/|\.\.|\\/i.test(path)) throw cannot(what + ' does not name a file beside meta.json');
      return path;
    };
    return meta.steps.map(function (step) {
      var value = step && step.value;
      switch (step && step.type) {
        case 'bulkcmd':
          if (typeof value !== 'string' || !value || value.length > COMMAND_MAX) throw cannot('a command is missing or too long');
          return { kind: 'command', command: value, bytes: 0,
            label: /^(saveenv|env save)\b/.test(value) ? 'Saving the startup settings' : 'Getting the Car Thing ready' };
        case 'writeLargeMemory':
        case 'writeUserArea': {
          var address = step.type === 'writeUserArea' ? (value && value.lba) * SECTOR : value && value.address;
          var block = step.type === 'writeUserArea' ? 4096 : value && value.blockLength;
          if (block === undefined) block = 4096;
          if (!(address >= 0) || address % SECTOR !== 0 || Math.floor(address) !== address) throw cannot('a write does not start on a sector');
          if ([512, 1024, 2048, 4096].indexOf(block) < 0) throw cannot('a write uses an unusual block length');
          var path = fileOf(value && value.data, 'a write');
          return { kind: 'image', address: address, blockLength: block, file: path, url: base + path, bytes: 0, label: 'Writing ' + path };
        }
        case 'writeEnv': {
          if (typeof value === 'string') return { kind: 'env', text: value, bytes: 0, label: 'Writing the startup settings' };
          var settings = fileOf(value, 'the startup settings');
          return { kind: 'env', file: settings, url: base + settings, bytes: 0, label: 'Writing the startup settings' };
        }
        case 'log':
          return { kind: 'note', bytes: 0, label: String(value) };
        case 'wait':
          if (!value || value.type !== 'time' || !(value.time >= 0) || value.time > 60000) throw cannot('it waits for something this page cannot give');
          return { kind: 'wait', ms: value.time, bytes: 0, label: 'Waiting a moment' };
        default:
          throw cannot('it has a step this page does not know ("' + (step && step.type) + '")');
      }
    });
  }

  /* Puts a chunk in the device's memory, then has the device copy it to
   * storage. A refusal is tried again from the top: writing the same bytes
   * to the same place twice does no harm. */
  async function writeChunk(session, chunk, blockLength, lba) {
    var sectors = Math.ceil(chunk.length / SECTOR);
    var line = 'amlmmc write 1 ' + hex(ADDR_STAGE) + ' ' + hex(lba) + ' ' + hex(sectors);
    for (var attempt = 0; ; attempt++) {
      await writeLargeMemory(session, ADDR_STAGE, chunk, blockLength, 'sending part of the software');
      try {
        await command(session, line, T.writeMs);
        return;
      } catch (e) {
        if (!e.refused || attempt >= T.writeRetries) throw e;
        await sleep(T.retryPauseMs);
      }
    }
  }

  async function flash(device, options) {
    options = options || {};
    requireSupport();
    var session = sessionOf(device);
    if (!lastBackup) {
      throw fail('no-backup', 'Nothing is written to a Car Thing until its original software is backed up. ' +
        'Make a backup first, or point at the folder that holds one.');
    }
    return exclusively(session, 'flash', function () {
      return flashFrom(session, options);
    });
  }

  async function flashFrom(session, options) {
    requireBurn(session);
    var signal = options.signal;
    var base = baseOf(options);
    var report = reporter(options.onProgress);

    // Everything the hub must supply is looked up before the first write.
    var meta;
    try {
      meta = JSON.parse(utf8(await fetchWhole(base + 'meta.json')));
    } catch (e) {
      if (isOurs(e)) throw e;
      throw fail('installer', 'The installer on the hub has a meta.json that cannot be read.');
    }
    var plan = planFrom(meta, base);
    var sums = {};
    try {
      var listed = await root.fetch(base + SUMS, { cache: 'no-store' });
      if (listed.ok) sums = parseSums(await listed.text());
    } catch (e) { /* the hub offers none */ }

    for (var i = 0; i < plan.length; i++) {
      var step = plan[i];
      if (step.kind === 'image') {
        step.info = await probe(step.url);
        step.bytes = step.info.size;
        if (step.address + step.bytes > storageSectors * SECTOR) {
          throw fail('unsupported', 'The installer on the hub is too big for a Car Thing (' + step.file + ').');
        }
      } else if (step.kind === 'env') {
        if (step.url) step.text = utf8(await fetchWhole(step.url));
        step.data = ascii(step.text);
        if (!step.data.length) throw fail('installer', 'The installer on the hub has empty startup settings.');
      }
    }
    var total = plan.reduce(function (a, s) { return a + s.bytes; }, 0);
    checkAbort(signal);

    var done = 0;
    var wrote = false;
    try {
      for (var n = 0; n < plan.length; n++) {
        var current = plan[n];
        var tell = makeStepTell(report, n + 1, plan.length, current, total);
        // Stopping is only offered before the first write: after that, the
        // quickest way to a Car Thing that starts is to finish.
        if (!wrote) checkAbort(signal);
        tell(done, 0, true);

        if (current.kind === 'command') {
          await command(session, current.command);
        } else if (current.kind === 'wait') {
          await sleep(current.ms);
        } else if (current.kind === 'env') {
          // Only memory changes here; a later "saveenv" step makes it last.
          await command(session, 'amlmmc env');
          await writeLargeMemory(session, ADDR_STAGE, current.data, 4096, 'sending the startup settings');
          await command(session, 'env import -t ' + hex(ADDR_STAGE) + ' ' + hex(current.data.length));
        } else if (current.kind === 'image') {
          await command(session, 'amlmmc part 1');
          var source = openSource(current.info);
          var sum = sums[current.file] ? new Sha256() : null;
          try {
            for (var at = 0; at < current.bytes;) {
              var chunk = await source.read(Math.min(T.stageBytes, current.bytes - at));
              if (sum) sum.update(chunk);
              wrote = true;
              await writeChunk(session, chunk, current.blockLength, (current.address + at) / SECTOR);
              at += chunk.length;
              tell(done + at, at);
            }
          } finally {
            source.close();
          }
          if (sum && sum.hex() !== sums[current.file]) {
            throw fail('verify', current.file + ' from the hub does not match its checksum, and it has been written. ' +
              'Flash again once the hub has a good copy.');
          }
          done += current.bytes;
        }
        tell(done, current.bytes, true);
      }
    } catch (e) {
      if (wrote && isOurs(e)) {
        e.wrote = true;
        e.replug = true;
        e.message += ' The Car Thing is part-written and may not start: put it back in flashing mode and flash it again.';
      }
      throw e;
    }
    return { steps: plan.length, bytes: total };
  }

  function makeStepTell(report, index, count, step, total) {
    return function (done, stepDone, force) {
      report({ step: index, steps: count, label: step.label, done: done, total: total,
        stepDone: stepDone, stepTotal: step.bytes }, force);
    };
  }

  /* ---- what a page sees ------------------------------------------------ */

  H.flasher = {
    /* Where the hub serves the installer. A page may set this once. */
    base: '/homie/firmware/installer/',
    supported: supported,
    connect: connect,
    backup: backup,
    checkBackup: checkBackup,
    backupStatus: backupStatus,
    flash: flash,
    disconnect: disconnect,
    /* The files a complete backup holds, and where a ROM-mode Car Thing's
     * bootloader is fetched from, for pages that want to say so. */
    backupFiles: function () { return partFiles().concat([SUMS, MANIFEST]); },
    bootFiles: [BOOT_FILES.bl2, BOOT_FILES.bootloader],
    /* For the tests in ui/dev only: a smaller pretend layout and shorter
     * waits. Nothing a page should call. */
    _forTests: {
      times: T,
      Sha256: Sha256,
      crc32: crc32,
      readEnv: readEnv,
      stockParts: STOCK_PARTS,
      layout: function (list, sectors) {
        parts = list || STOCK_PARTS;
        storageSectors = sectors || STOCK_STORAGE_SECTORS;
      },
      forgetBackup: function () { lastBackup = null; }
    }
  };
})(window.Homie = window.Homie || {}, window);
