/*
 * The real flasher: backs up and flashes a Car Thing from a web page, over
 * WebUSB. It is the engine behind the guided setup screens; it draws nothing.
 *
 *   H.flasher.supported()                       -> { ok, reason }
 *   H.flasher.connect({ base, onStatus })       -> Promise of { name, mode }
 *   H.flasher.backup(device, { folder, chunked, startOver, onProgress, onStatus, signal })
 *                                               -> Promise of { parts, bytes, unit, resumed, carried, chunked, recovered }
 *   H.flasher.checkBackup(folder, { sums, onProgress, signal })
 *                                               -> Promise of { parts, bytes, checksums, unit }
 *   H.flasher.flash(device, { base, reflash, resume, onProgress, onStatus, signal })
 *                                               -> Promise of { steps, bytes, matched, resumedFrom, readBack, recovered }
 *   H.flasher.disconnect(device)                -> Promise
 *   H.flasher.backupStatus(device)              -> { parts, bytes, unit, at, thisDevice } or null
 *   H.flasher.backupProgress(folder)            -> Promise of { files, of, bytes, file } or null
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
 * own bootloader (two files under base + 'boot/', sent only if they are
 * byte for byte the known ones) and it comes back in burn mode as a new USB
 * device. The browser forgets its permission when that happens, so the
 * usual outcome is a rejection with code 'reconnect': call connect() again
 * from a second click and the person picks it once more. onStatus, if
 * given, hears 'opening', 'starting', 'restarting', and 'ready' once it is.
 *
 * backup() writes eighteen files into the folder (a
 * FileSystemDirectoryHandle with write access) without holding more than a
 * few megabytes in memory: the first 172 MiB of storage as one file, which
 * the installer overwrites and which holds the unit's keys and partition
 * table, and the sixteen partitions scripts/flash-panel.sh dumps (seventeen
 * files). The USB protocol carries no checksum, so everything is read from
 * the device twice and the two readings must match; each file is then read
 * back from disk and must match too; and what was read has to look like
 * what it claims to be, the start of storage included: it must hold a
 * partition table and agree with the partitions that lie inside it. sha256sums.txt and homie-backup.json are written
 * last: a folder without them is not a backup. unit is a short fingerprint
 * of the Car Thing the backup came from.
 *   onProgress({ part, parts, done, total, name, phase, partDone, partTotal })
 * part counts from 1; done and total are bytes of the whole backup, and
 * done only reaches a part's size once that part is verified. phase is
 * 'read' or 'check'.
 * If the link drops, calling backup() again on this page with the same
 * folder carries on: files already verified are kept (resumed says how
 * many), provided the Car Thing plugged in proves to be the same one.
 * That second try, and any try given chunked: true, works chunk by chunk:
 * two megabytes at a time, each read twice and written as soon as it has
 * passed, so a link that drops costs one chunk. A stall is first tried
 * again on the same connection (recovered counts those); if the device
 * does not come back, the try after the replug starts at the chunk after
 * the last one written (carried is how many bytes of the file in flight
 * that saved). It is several times slower than reading whole partitions,
 * and it is the way to back up a unit whose link will not stay up.
 * A whole-partition read that stalls is treated the same way: if the
 * device can be roused, that file and the rest go on in chunks, in the
 * same call. How far a backup has got is noted in its folder, so a later
 * try carries on even after the page was reloaded or the browser closed;
 * at most the last stretch of the file in flight is read again (64 MiB,
 * or an eighth of a large file).
 * What an earlier try left is not taken on its word. The Car Thing is
 * asked again first: every kept file up to 256 MiB (the start of storage,
 * the partition that tells units apart and all the small ones) is compared
 * with the device from end to end, and the three largest at their ends
 * and at places picked at random, which is a sample (reading them whole
 * again on every try would take longer than a poor link stays up). That
 * costs about a minute per try. If the Car Thing is not the one the
 * unfinished backup was reading, or has started up normally since (which
 * changes what is on it), backup() rejects with 'changed' and throws
 * nothing away. Call it again with startOver: true to begin afresh: that
 * uses nothing of the earlier try, whichever unit is plugged in.
 * onStatus, if given, hears what a page may want to show: 'kept' (with
 * files and bytes carried over), 'chunked', 'stalled', 'recovered'.
 * A backup that stops says what is safely in the folder: its error has
 * kept: { files, of, bytes, file } (files finished out of how many, and
 * the bytes saved of the one in flight). backupProgress(folder) gives the
 * same for a folder picked later, or null if nothing can be carried on.
 *
 * flash() first settles which Car Thing this is, then fetches base +
 * 'meta.json' and runs its steps in order. Nothing is written unless a
 * complete backup of this very Car Thing is at hand:
 *   - one made by backup() over the same connection needs nothing more;
 *   - otherwise flash() reads the unit's partition table, and if that is
 *     the original one, its key area and the partition that tells units
 *     apart; a backup made or accepted on this page must have both (a
 *     page need not say which).
 * There is one exception, and only one. A Car Thing that holds, byte for
 * byte, the partition table this hub's installer writes has been reached
 * by that installer before: there is no original software left on it to
 * lose. Such a unit is written to with no backup on the page, when asked
 * with reflash: true, after that table has been read twice more with the
 * device's staging memory overwritten before each reading. Nothing less
 * opens that way: not another firmware's table or another build's, and
 * never a note this browser keeps.
 * A unit that is not written to is refused with 'no-backup' and exactly
 * one of four flags, having only been read (one command, "amlmmc key",
 * lifts the guard on its key area, which is a flag in its memory; the
 * rest are reads; nothing is sent to its memory or storage):
 *   otherUnit: true   its table is the original one, whole, and no backup
 *                     on this page is of it: it needs its own backup.
 *   begun: true       the same, and this browser's note says a flash of it
 *                     was begun: it needs the backup made before that. If
 *                     that is gone the browser cannot finish it, and the
 *                     message names the installer script.
 *   unmatched: true   it holds this hub's installer's table, and reflash
 *                     was not asked for.
 *   unplaced: true    its table is neither of those, or it has none. The
 *                     browser will not write to it; the message names the
 *                     installer script.
 * matched says how a unit that is written to was settled: 'session',
 * 'backup' or 'reflash'.
 * Every file is looked up, and summed if the hub publishes sums, before
 * anything is written. Every chunk written is then read back from storage
 * and compared before the next is sent: the device's "success" is not
 * taken as proof. A chunk that reads back wrong is written again; one
 * that never reads back right rejects 'verify'. The startup settings are
 * read back the same way after they are saved. readBack in the result is
 * what was counted: { bytes, of, environment }, the image bytes read back
 * and found right out of how many there are, and whether the saved
 * settings were read back (null if the installer saves none). What any
 * other command of the installer changes is not read back.
 *   onProgress({ step, steps, label, done, total, stepDone, stepTotal })
 * step counts from 1; done and total are bytes of the whole job. While
 * the Car Thing is being matched to its backup, before the hub has been
 * asked anything, step and steps are 0 and done and total count the
 * bytes of that one reading.
 * A flash survives a stalled link. A write that stalls is tried again on
 * the same connection once the device has been roused, and then read back
 * from storage before it is believed. If the device cannot be roused the
 * flash rejects with 'lost' and wrote: true. Calling flash() again (with
 * reflash: true if the installer's table has gone across by then; with
 * its own backup on the page if it has not) does not send
 * again what is already in place: it runs from the start, every command
 * in its turn, and each chunk the earlier flash acknowledged is read back
 * from the Car Thing and compared with the installer first. Every one of
 * them, not a sample; a chunk is left out only when it has been seen to
 * be there, and from the first that is not, everything is written. So a
 * note of progress that is stale, or from another unit, costs time and
 * nothing else. resumedFrom says how many bytes were found in place. Pass
 * resume: false to write everything again without looking.
 * onStatus hears 'checking' when it starts looking, then 'kept' (with the
 * bytes found in place) or 'restarting' (none were); and 'stalled',
 * 'recovered'.
 *
 * disconnect() ends a job that is still running: it stops at its next USB
 * call and nothing brings it back. Choosing in connect() a Car Thing that
 * is in the middle of a job rejects with 'busy' and leaves the job alone;
 * choosing one that is idle makes the earlier handle to it unusable.
 *
 * checkBackup() is how a person points at a backup made earlier. The
 * folder must be whole, start of storage included, and every file must
 * match a checksum (from the folder, or from options.sums). A folder
 * without checksums is refused with needsSums: true.
 *
 * Failures reject with an Error that has a code and a message in plain
 * words:
 *   'cancelled'   the person closed the chooser, or signal was aborted
 *   'lost'        the Car Thing stopped answering or was unplugged
 *   'busy'        something else has the Car Thing, or it is spoken for on
 *                 this page (then job says by what: 'backup', 'flash',
 *                 'connection' or 'disconnection'); or, with folder: true,
 *                 another backup is being made into the same folder
 *   'unsupported' this browser, this device mode or this installer
 *   'verify'      what was read or written did not check out
 *   'reconnect'   it restarted into burn mode: call connect() again
 *   'no-backup'   flash() refused: no complete backup of this Car Thing
 *   'exists'      backup() refused: the folder already holds a backup
 *   'changed'     backup() refused: another unit, or this one has started up
 *                 since the unfinished backup in that folder (see startOver)
 *   'disk'        the folder could not be written or read
 *   'installer'   a file the hub should serve is missing or changed
 * and, where it applies, replug: true (unplug it and put it back in
 * flashing mode before trying again). Every failure of flash() also has
 * wrote: true (flashing had begun, in this call or an earlier one from
 * this browser, so the Car Thing may not start until it is flashed again)
 * or false (it is as it was before flash() was first called on it). The
 * one case that is a maybe is said as true: a flash() that fails before
 * it could tell which unit this is, when this browser has left a flash
 * part-way on some Car Thing. backup() rejects 'unsupported' with begun:
 * true for a unit this browser began to flash: what is on it is no longer
 * all its original software. It rejects 'unsupported' with unmatched: true
 * for a unit that holds this hub's installer's table, and with unplaced:
 * true for one whose table is neither that nor the original, whole (or
 * when the hub cannot be asked which): the flags flash() uses.
 *
 * What goes over the wire, and why, is in the comments beside each routine.
 * In short, the ROM takes a bootloader into memory; the bootloader's burn
 * mode takes U-Boot commands as text ("bulkcmd") and answers each with one
 * word. Reading a partition is the command "upload store", after which the
 * device hands the data out in announced pieces. Writing is done by placing
 * a chunk in the device's memory and telling it to copy that to storage.
 * Since every answer is the same one word, the flasher keeps proving that
 * the answer it reads belongs to the command it sent.
 *
 * While a backup or a flash runs, the browser is made to ask before the
 * page is closed or reloaded, and pauses are timed where a hidden tab
 * cannot slow them. The screen is kept awake only while the tab is the one
 * in front (a browser gives that up for a hidden tab), so a page should
 * ask for the tab to be left showing.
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
 * installer in nixos-superbird (Copyright 2024 Joey Eamigh; MIT), whose
 * dumper script also shows the way to read storage by sector. For the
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

  /* The storage layout of a stock Car Thing, offsets and sizes in 512-byte
   * sectors, in the order the existing tools read it. "data" comes in two
   * sizes, which are two sizes of storage; the larger is tried first.
   *
   * Everything before dtbo_a (the first 172 MiB) is also kept whole, as one
   * file: the installer writes over all of it, and it holds things no
   * partition dump does. The gaps are one; the other is the "reserved"
   * area, which the bootloader will not read by name. That area holds the
   * partition table, the unit's own keys, the device tree the bootloader
   * starts with and the memory-training parameters.
   *
   * magic names what the first bytes of a healthy partition look like, and
   * group ties the two copies of a thing together: at least one of a group
   * must look right, or the backup is refused. identity marks the
   * partition that tells one Car Thing from another: between stock units
   * only "settings" and "data" differ, and "settings" is the smaller. Two
   * units that were never started might share even that, so a unit is
   * known by "settings" and its key area together.
   *
   * The start-of-storage file is read a way no other tool of ours has
   * used, so it is not taken on trust: it must hold a partition table
   * where one belongs, and the stretches of it that are also partitions
   * (bootloader, env, fip_a, fip_b, logo) must equal those partitions as
   * read the long-proven way. */
  var STOCK = {
    rawFile: 'storage-start.bin',
    rawSectors: 352256,
    tableAt: 36 * 1024 * 1024,     // the partition table, at the start of "reserved"
    keysAt: 36 * 1024 * 1024 + 0x4000,   // the unit's own keys, inside "reserved"
    keysBytes: 256 * 1024,
    envBytes: 65536,               // what the saved environment's checksum covers
    storageSectors: 3256496 + 4378448,   // nothing may be written past the smaller "data"
    parts: [
      // Read by name, the bootloader comes without the sector in front of it.
      { part: 'bootloader', file: 'bootloader.dump', offset: 0, sectors: 4096, rawSkew: 1 },
      { part: 'env', file: 'env.dump', offset: 237568, sectors: 16384, text: 'env.txt' },
      { part: 'fip_a', file: 'fip_a.dump', offset: 270336, sectors: 8192 },
      { part: 'fip_b', file: 'fip_b.dump', offset: 294912, sectors: 8192 },
      { part: 'logo', file: 'logo.dump', offset: 319488, sectors: 16384 },
      { part: 'dtbo_a', file: 'dtbo_a.dump', offset: 352256, sectors: 8192 },
      { part: 'dtbo_b', file: 'dtbo_b.dump', offset: 376832, sectors: 8192 },
      { part: 'vbmeta_a', file: 'vbmeta_a.dump', offset: 401408, sectors: 2048, magic: 'avb', group: 'vbmeta' },
      { part: 'vbmeta_b', file: 'vbmeta_b.dump', offset: 419840, sectors: 2048, magic: 'avb', group: 'vbmeta' },
      { part: 'boot_a', file: 'boot_a.dump', offset: 438272, sectors: 32768, magic: 'android', group: 'boot' },
      { part: 'boot_b', file: 'boot_b.dump', offset: 487424, sectors: 32768, magic: 'android', group: 'boot' },
      { part: 'misc', file: 'misc.dump', offset: 2683056, sectors: 16384 },
      { part: 'system_a', file: 'system_a.ext2', offset: 536576, sectors: 1056856, magic: 'ext', group: 'system' },
      { part: 'system_b', file: 'system_b.ext2', offset: 1609816, sectors: 1056856, magic: 'ext', group: 'system' },
      { part: 'data', file: 'data.ext4', offset: 3256496, sectors: 4476752, altSectors: 4378448, anchor: true },
      { part: 'settings', file: 'settings.ext4', offset: 2715824, sectors: 524288, magic: 'ext', group: 'settings', identity: true }
    ]
  };

  var MAGICS = {
    ext: { at: 0x438, bytes: [0x53, 0xef] },                                     // an ext2/3/4 superblock
    android: { at: 0, bytes: [0x41, 0x4e, 0x44, 0x52, 0x4f, 0x49, 0x44, 0x21] }, // "ANDROID!", a boot image
    avb: { at: 0, bytes: [0x41, 0x56, 0x42, 0x30] }                              // "AVB0", verified-boot data
  };
  var GROUP_WORDS = {
    system: 'Neither copy of the system partition holds a filesystem',
    boot: 'Neither copy of the boot partition holds a boot image',
    vbmeta: 'Neither copy of the verified-boot data is there',
    settings: 'The settings partition does not hold a filesystem'
  };

  /* The vendor's two bootloader files, by SHA-256. They are run on the Car
   * Thing, so a file that is not exactly one of these is not sent. */
  var BOOT_SUMS = {
    bl2: 'd6aad144ea090e425a986dbd174a605d80d5768410ba4039e3d160497ca93049',
    bootloader: '2635177c767228f3cf13ca0e286015b9eaf90c3263219cea4c155cd59cd8b75a'
  };

  var TABLE_BYTES = 24 + 32 * 40;   // a partition table at its fullest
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
    drainMs: 400,           // how long to listen for an answer nobody collected
    drainTries: 12,         // enough for a whole announced piece that was never collected
    fetchMs: 60000,         // one request to the hub
    rawChunkBytes: 2 * 1024 * 1024,   // of the start of storage, through memory, at a time:
                                      // no more than the installer has ever placed there
    chunkPauseMs: 0,        // the breath between commands inside a chunk: none. A whole
                            // backup was read this way from a real unit (some 1,800
                            // chunks, each twice) at nearly three times the pace of
                            // 200 ms, and stalled no more often.
    resetMs: 4000,          // how long a USB reset may take
    chunkRetries: 2,        // a chunk whose two readings differ is read again
    chunkRecoveries: 2,     // a chunk that stalled is tried again on the same connection
    checkpointBytes: 64 * 1024 * 1024,   // how much of a file built from chunks may be lost if
                                         // the page itself is closed: it is saved this often
    rawReadMs: 15000,       // how long the device may take to fetch one chunk from its
                            // storage into memory: a fraction of a second when well
    checkpoints: 8,         // a large file is closed and reopened about this many times
                            // while it is built (see backupOneChunked)
    recheckWholeBytes: 256 * 1024 * 1024,   // a file kept from an earlier try is compared with the
                            // device from end to end up to this size; a larger one
                            // at its ends and at places picked at random
    recheckSamples: 12,     // how many such places
    crossCheckBytes: 16 * 1024 * 1024,   // in a chunked backup, partitions up to this size
                                         // are also read whole the other way and compared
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

  var layout = STOCK;
  var bootSums = BOOT_SUMS;
  var sessions = typeof WeakMap === 'function' ? new WeakMap() : null;
  var inUse = typeof WeakMap === 'function' ? new WeakMap() : null;   // the session each USB device is in
  var accepted = [];       // backups made or checked on this page, each with the unit's fingerprint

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

  /* Pauses are timed in a worker where the browser has one. A page that is
   * hidden or covered has its own timers slowed to one a second, sometimes
   * one a minute, which turned a forty-minute job into hours; a worker's are
   * left alone. The page's own timer still runs behind it, in case the
   * worker ever fails to answer. */
  var ticker = null;
  var sleepers = {};
  var sleeperId = 0;

  function startTicker() {
    try {
      if (!root.Worker || !root.Blob || !root.URL || !root.URL.createObjectURL) return false;
      var source = 'onmessage=function(e){setTimeout(function(){postMessage(e.data.id)},e.data.ms)}';
      var worker = new root.Worker(root.URL.createObjectURL(new root.Blob([source], { type: 'text/javascript' })));
      worker.onmessage = function (event) {
        var wake = sleepers[event.data];
        delete sleepers[event.data];
        if (wake) wake();
      };
      worker.onerror = function () { ticker = false; };
      return worker;
    } catch (e) {
      return false;
    }
  }

  function sleep(ms) {
    return new Promise(function (resolve) {
      if (ticker === null) ticker = startTicker();
      if (!ticker) {
        root.setTimeout(resolve, ms);
        return;
      }
      var id = ++sleeperId;
      var woken = false;
      var wake = function () {
        if (woken) return;
        woken = true;
        delete sleepers[id];
        resolve();
      };
      sleepers[id] = wake;
      try {
        ticker.postMessage({ id: id, ms: ms });
      } catch (e) {
        ticker = false;
        root.setTimeout(wake, ms);
        return;
      }
      // The page's own timer, well behind: if it is the one that wakes
      // this, the worker has stopped answering and is not asked again.
      root.setTimeout(function () {
        if (!woken) ticker = false;
        wake();
      }, ms + 2000);
    });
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

  /* Keeps the computer awake where the browser allows it. The browser takes
   * the lock away whenever the tab is hidden, so it is asked for again each
   * time the tab comes back. Returns what to call when the job is over. */
  function keepAwake() {
    var lock = null;
    var over = false;
    var doc = root.document;
    var take = function () {
      try {
        var nav = root.navigator;
        if (over || !nav || !nav.wakeLock || !nav.wakeLock.request) return;
        if (doc && doc.visibilityState && doc.visibilityState !== 'visible') return;
        nav.wakeLock.request('screen').then(function (got) {
          if (over) { try { got.release().catch(noop); } catch (e) { /* gone already */ } } else lock = got;
        }, noop);
      } catch (e) { /* not allowed just now: carry on */ }
    };
    if (doc && doc.addEventListener) doc.addEventListener('visibilitychange', take);
    take();
    return function () {
      over = true;
      if (doc && doc.removeEventListener) doc.removeEventListener('visibilitychange', take);
      try { if (lock && lock.release) lock.release().catch(noop); } catch (e) { /* nothing to release */ }
    };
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

  /* The sum of what has been fed in so far, leaving the sum able to go on. */
  Sha256.prototype.soFar = function () {
    var copy = new Sha256();
    copy.state.set(this.state);
    copy.held.set(this.held);
    copy.fill = this.fill;
    copy.bytes = this.bytes;
    return copy.hex();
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
      backup: null,    // the backup made from this very connection, if any
      left: false,     // closed by the page (disconnect): nothing reopens it
      keysOpen: false, // whether "amlmmc key" has been sent on it
      mode: 'unknown',
      endpointIn: 0,
      endpointOut: 0,
      unwatch: noop
    };
  }

  function lost(session, what, cause) {
    var message = session.left ? 'The connection to the Car Thing was closed.'
      : session.gone ? 'The Car Thing was unplugged.'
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
    // Should the device have forgotten that the guard on its key area was
    // lifted, the next reading by sector lifts it again.
    session.keysOpen = false;
  }

  /* Runs one WebUSB call with a time limit. Any failure here means the two
   * ends no longer agree on where they are, so the session is closed. */
  async function usbCall(session, what, ms, start, kind) {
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
      error.stalledOn = kind || 'transfer';   // which kind of transfer went unanswered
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
    }, 'control out');
  }

  async function controlIn(session, request, value, index, length, what, ms) {
    var result = await usbCall(session, what, ms || T.controlMs, function () {
      return session.usb.controlTransferIn(setup(request, value, index), length);
    }, 'control in');
    return viewBytes(result.data);
  }

  async function bulkOut(session, data, what) {
    var result = await usbCall(session, what, T.sendMs, function () {
      return session.usb.transferOut(session.endpointOut, data);
    }, 'bulk out');
    if (result.bytesWritten !== data.length) {
      session.broken = true;
      await shut(session);
      throw lost(session, what + ': only part was sent');
    }
  }

  async function bulkIn(session, length, what, ms) {
    var result = await usbCall(session, what, ms, function () {
      return session.usb.transferIn(session.endpointIn, length);
    }, 'bulk in');
    return viewBytes(result.data);
  }

  function viewBytes(view) {
    if (!view) return new Uint8Array(0);
    return new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
  }

  /* ---- the Amlogic protocol -------------------------------------------- */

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
  async function bulkcmd(session, command, ms, pause) {
    if (command.length > COMMAND_MAX) throw fail('unsupported', 'A command for the Car Thing is too long.');
    await controlOut(session, REQ_BULKCMD, 0, 2, ascii(command + '\0'), '"' + command + '"');
    var reply = await bulkIn(session, 512, 'the answer to "' + command + '"', ms || T.commandMs);
    var end = 0;
    while (end < reply.length && reply[end] !== 0) end++;
    // No pause means no timer at all: a hidden tab's timers are slowed to
    // one a second, which would turn "no pause" into a long one.
    var wait = pause === undefined ? T.afterCommandMs : pause;
    if (wait > 0) await sleep(wait);
    return text(reply, 0, end).trim();
  }

  /* The same, and anything but "success" is a failure. The two ends are
   * still in step after a refusal, so the session stays usable. */
  async function command(session, line, ms, pause) {
    var reply = await bulkcmd(session, line, ms, pause);
    if (reply.toLowerCase().indexOf('success') < 0) {
      throw fail('lost', 'The Car Thing refused a command ("' + line + '"). Unplug it, plug it back in ' +
        'holding buttons 1 and 4, and try again.', { replug: true, refused: true, detail: reply });
    }
    return reply;
  }

  /* Listens for anything the device still has queued: an answer to a
   * command whose asker gave up, from this page or from another program.
   * Whatever arrives is thrown away. When nothing arrives the read itself
   * is left hanging, and closing is the only way to drop it, so the device
   * is closed and opened again. */
  async function drain(session) {
    for (var n = 0; n < T.drainTries; n++) {
      if (session.gone || !session.open) throw lost(session, 'emptying its queue');
      var pending, result;
      try {
        pending = session.usb.transferIn(session.endpointIn, UPLOAD_READ);
        result = await within(pending, T.drainMs);
      } catch (e) {
        session.broken = true;
        await shut(session);
        throw lost(session, 'emptying its queue', e);
      }
      if (result === TIMED_OUT) {
        pending.catch(noop);
        await reopen(session);
        return;
      }
      if (!result || result.status !== 'ok') break;
    }
    session.broken = true;
    await shut(session);
    throw lost(session, 'it keeps sending data nobody asked for');
  }

  /* Proves that the answers being read belong to the questions being
   * asked. Every answer is the one word "success" or "failed", so an
   * answer left over from earlier would be taken for the next command's
   * and everything after it would be read one late. Three commands whose
   * answers are known ("false" fails, "true" succeeds) cannot come back in
   * this order if the answers are one or two behind. */
  var STEP_PROOF = [['false', 'failed'], ['true', 'success'], ['true', 'success']];
  async function inStep(session, ms) {
    for (var i = 0; i < STEP_PROOF.length; i++) {
      var reply = await bulkcmd(session, STEP_PROOF[i][0], ms);
      if (reply.toLowerCase().indexOf(STEP_PROOF[i][1]) !== 0) {
        session.broken = true;
        await shut(session);
        var error = lost(session, 'its answers no longer line up with what it was asked');
        error.outOfStep = true;
        throw error;
      }
    }
  }

  /* Collects what an "upload" command hands out, giving each run of bytes
   * to sink in order. After the command, the device is asked again and
   * again what comes next; it answers with a marker and a length, then
   * sends that many bytes. Nothing in the exchange checks the bytes
   * themselves. Once the command is accepted the device will not listen to
   * anything else until all of it has been collected, so stopping early,
   * for any reason, ends the session. */
  async function readUpload(session, start, size, sink, signal, what, pause) {
    await command(session, start, undefined, pause);
    var got = 0;
    try {
      while (got < size) {
        checkAbort(signal);
        var head = await controlIn(session, REQ_UPLOAD, 0x1000, 16, 16, what, T.uploadMs);
        var piece = 0;
        if (head.length >= 8) {
          var view = new DataView(head.buffer, head.byteOffset, head.byteLength);
          if (view.getUint32(0, true) === UPLOAD_MAGIC) piece = view.getUint32(4, true);
        }
        if (piece < 1 || piece > UPLOAD_PIECE_MAX) throw lost(session, what + ': it lost its place');
        if (got + piece > size) piece = size - got;
        var have = 0;
        while (have < piece) {
          var want = Math.min(UPLOAD_READ, piece - have);
          // Whole packets only: asking for less than the device sends is an error.
          var chunk = await bulkIn(session, Math.ceil(want / SECTOR) * SECTOR, what, T.uploadMs);
          if (chunk.length === 0 || chunk.length > piece - have) throw lost(session, what + ': it sent the wrong amount');
          await sink(chunk);
          have += chunk.length;
        }
        got += piece;
      }
    } catch (e) {
      if (!session.broken) {
        session.broken = true;
        await shut(session);
      }
      if (isOurs(e)) e.replug = true;
      throw e;
    }
  }

  /* A whole partition, by name. */
  async function readPartition(session, part, size, sink, signal) {
    await command(session, 'amlmmc part 1');
    await readUpload(session, 'upload store ' + part + ' normal ' + hex(size), size, sink, signal, 'reading ' + part);
  }

  /* Reading by sector is refused over the key area until "amlmmc key" has
   * been sent, which sets a flag in the bootloader's memory and changes
   * nothing stored. Once a connection is enough. */
  async function openKeys(session) {
    if (session.keysOpen) return;
    await command(session, 'amlmmc key');
    session.keysOpen = true;
  }

  /* Sectors of storage regardless of partitions: the device copies a
   * stretch into its memory, then hands that memory out. */
  async function readRaw(session, firstSector, sectors, sink, signal) {
    var per = T.rawChunkBytes / SECTOR;
    await openKeys(session);
    for (var at = 0; at < sectors; at += per) {
      checkAbort(signal);
      var count = Math.min(per, sectors - at);
      await command(session, 'amlmmc read 1 ' + hex(ADDR_STAGE) + ' ' + hex(firstSector + at) + ' ' + hex(count), T.rawReadMs);
      await readUpload(session, 'upload mem ' + hex(ADDR_STAGE) + ' normal ' + hex(count * SECTOR), count * SECTOR,
        sink, signal, 'reading the start of storage');
    }
  }

  /* One chunk of storage, whole, in memory. */
  async function rawChunk(session, firstSector, count) {
    var held = new Uint8Array(count * SECTOR);
    var filled = 0;
    await openKeys(session);
    await command(session, 'amlmmc read 1 ' + hex(ADDR_STAGE) + ' ' + hex(firstSector) + ' ' + hex(count), T.rawReadMs, T.chunkPauseMs);
    await readUpload(session, 'upload mem ' + hex(ADDR_STAGE) + ' normal ' + hex(count * SECTOR), count * SECTOR,
      async function (piece) {
        held.set(piece, filled);
        filled += piece.length;
      }, null, 'reading sector ' + firstSector, T.chunkPauseMs);
    return held;
  }

  function sameBytes(a, b) {
    if (a.length !== b.length) return false;
    for (var i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
  }

  /* Tries to get a stalled device talking again on the same connection:
   * close, open, optionally reset its USB port first, then the usual
   * emptying of the queue and proof that answers line up. Notes what it
   * tried, so a failure can say. */
  async function comesBack(session, withReset, tried) {
    try {
      if (withReset) {
        if (typeof session.usb.reset !== 'function') {
          tried.push('no reset to try');
          return false;
        }
        await shut(session);
        await session.usb.open();
        var done = await within(Promise.resolve(session.usb.reset()), T.resetMs);
        if (done === TIMED_OUT) {
          tried.push('reset did not finish');
          return false;
        }
        tried.push('reset');
      }
      await reopen(session);
      tried.push('reopened');
      var ready = await waitUntilReady(session, 2);
      tried.push(ready ? 'answering again' : 'still silent');
      return ready;
    } catch (error) {
      tried.push((withReset ? 'reset' : 'reopen') + ' failed: ' + String((error && error.message) || error));
      return false;
    }
  }

  /* After a stall: gets the device talking again on the same connection,
   * or throws the stall it was given, with what was tried written on it.
   * Gentle first; then a reset of its USB port, the last thing short of
   * pulling the cable. Not much should be expected of the reset: Chrome
   * cannot do one on Windows at all (it fails at once), and on a Mac the
   * system call behind it may do nothing. On a real unit neither has yet
   * been seen to bring a stalled link back; a replug has, every time. */
  async function rouse(session, stall) {
    var tried = [];
    tellPage(session, 'stalled', { what: stall.stalledOn || 'transfer' });
    var back = await comesBack(session, false, tried);
    if (!back && !session.gone) back = await comesBack(session, true, tried);
    if (!back) {
      session.broken = true;
      await shut(session);
      stall.tried = tried.join('; ');
      stall.detail = (stall.detail ? stall.detail + '; ' : '') + 'stalled on a ' + (stall.stalledOn || 'transfer') + '; ' + stall.tried;
      throw stall;
    }
    session.recovered = (session.recovered || 0) + 1;
    tellPage(session, 'recovered', { times: session.recovered, how: tried.join('; ') });
  }

  /* One chunk that can be believed: asked of storage twice, the two
   * answers the same. (Both pass through the same stretch of the device's
   * memory. A device that said "success" to both fetches and had done
   * neither would hand back the chunk before this one twice; nothing a
   * bootloader is known to do, and nothing here could tell. A backup only
   * reads, so that memory is not written to from here to rule it out; a
   * flash, which writes anyway, does: see inPlace.) A chunk is small enough that when the link stalls in the
   * middle of one there is little to lose and a way back: close, open,
   * throw away whatever the device still had queued, prove its answers
   * line up again, and ask for the chunk afresh; and if that does not
   * rouse it, the same after a reset of its USB port. Only if the device
   * does not come back from either is the connection given up. */
  async function steadyChunk(session, firstSector, count) {
    var stalls = 0, differed = 0;
    for (;;) {
      try {
        var one = await rawChunk(session, firstSector, count);
        var two = await rawChunk(session, firstSector, count);
        if (sameBytes(one, two)) return one;
        differed += 1;
        if (differed > T.chunkRetries) {
          throw fail('verify', 'Two readings of the same stretch of storage (sector ' + firstSector + ') keep coming ' +
            'out different, so nothing read over this connection can be trusted. This is usually the cable or the socket.');
        }
      } catch (e) {
        if (!isOurs(e) || e.code !== 'lost' || e.refused || session.gone || stalls >= T.chunkRecoveries) throw e;
        stalls += 1;
        await rouse(session, e);
      }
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

  /* The bootloader shows up on USB a few seconds before it takes commands,
   * and one this page did not just start may have an answer queued that
   * nobody collected. Each try empties the queue, proves the answers line
   * up, and loads the partition table. */
  async function waitUntilReady(session, tries) {
    for (var attempt = 0; attempt < tries; attempt++) {
      try {
        await drain(session);
        await inStep(session, T.readyMs);
        var reply = await bulkcmd(session, 'amlmmc part 1', T.readyMs);
        if (reply.toLowerCase().indexOf('success') === 0) return true;
      } catch (e) {
        if (session.gone) throw e;
        try { await reopen(session); } catch (again) { return false; }
      }
      if (attempt + 1 < tries) await sleep(T.readyPauseMs);
    }
    return false;
  }

  /* The device that appears after the restart. One that was already there
   * before (a second Car Thing, say) is not it. */
  async function findRestarted(old, before) {
    var bus = usbBus();
    var deadline = Date.now() + T.reappearMs;
    for (;;) {
      var known = [];
      try { known = await bus.getDevices(); } catch (e) { /* ask again */ }
      for (var i = 0; i < known.length; i++) {
        var one = known[i];
        if (one !== old && before.indexOf(one) < 0 && isAmlogic(one) && one.productName !== ROM_PRODUCT) return one;
      }
      if (Date.now() >= deadline) return null;
      await sleep(T.reappearPollMs);
    }
  }

  /* One request to the hub, given up on if it takes too long. */
  async function hubFetch(url, options) {
    var controller = typeof AbortController === 'function' ? new AbortController() : null;
    var request = { cache: 'no-store' };
    if (options && options.headers) request.headers = options.headers;
    if (controller) request.signal = controller.signal;
    var pending = root.fetch(url, request);
    var response = await within(pending, T.fetchMs);
    if (response === TIMED_OUT) {
      pending.catch(noop);
      try { if (controller) controller.abort(); } catch (e) { /* already over */ }
      throw new Error('the hub took too long');
    }
    return response;
  }

  /* The rest of an answer from the hub, with the same patience. */
  async function hubBody(promise) {
    var body = await within(promise, T.fetchMs);
    if (body === TIMED_OUT) {
      promise.catch(noop);
      throw new Error('the hub took too long');
    }
    return body;
  }

  async function fetchWhole(url, least) {
    var response, bytes;
    try {
      response = await hubFetch(url);
    } catch (e) {
      throw fail('installer', 'The hub could not be reached for ' + url + '.');
    }
    if (!response.ok) throw fail('installer', 'The hub does not have ' + url + ' (it answered ' + response.status + ').');
    try {
      bytes = new Uint8Array(await hubBody(response.arrayBuffer()));
    } catch (e) {
      throw fail('installer', 'The hub stopped part-way through sending ' + url + '.');
    }
    if (bytes.length < (least || 1)) throw fail('installer', 'The hub sent something too small for ' + url + '.');
    return bytes;
  }

  /* A bootloader file, which must be exactly the one this page knows. */
  async function fetchBootFile(base, which) {
    var bytes = await fetchWhole(base + BOOT_FILES[which], 16384);
    if (new Sha256().update(bytes).hex() !== bootSums[which]) {
      throw fail('installer', 'The hub\'s copy of ' + BOOT_FILES[which] + ' is not the bootloader file this page expects, so it was not sent.');
    }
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

  /* While a connection is being made the device is spoken for, like one in
   * the middle of a job: a second connect() to it is refused, not let in
   * beside the first. */
  async function connect(options) {
    var made = [];
    try {
      return await connectWith(options, made);
    } finally {
      made.forEach(function (session) { if (session.busy === CONNECTING) session.busy = null; });
    }
  }

  var CONNECTING = 'connection';

  async function connectWith(options, made) {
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

    var session = take(usb, made);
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
      files = await Promise.all([fetchBootFile(base, 'bl2'), fetchBootFile(base, 'bootloader')]);
    }
    await openUsb(session);
    watch(session);

    if (rom) {
      var before = [];
      try { before = await bus.getDevices(); } catch (e) { /* none known */ }
      say('starting');
      try {
        await startBootloader(session, files[0], files[1]);
      } finally {
        session.unwatch();
        await shut(session);
      }
      say('restarting');
      var restarted = await findRestarted(usb, before);
      if (!restarted) {
        throw fail('reconnect', 'The Car Thing has restarted into flashing mode. Choose it once more to carry on.');
      }
      await sleep(T.burnSettleMs);
      // Someone may have chosen the restarted device meanwhile.
      session = take(restarted, made);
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
    if (ready) {
      say('ready');
    } else {
      session.unwatch();
      await shut(session);
    }
    return handleFor(session);
  }

  /* A session for a USB device, the only one in use for it. The browser
   * hands back the same device each time it is chosen, or found again
   * after a restart. One that is in the middle of a job is left to it; one
   * that is idle is taken over, and its old handle is dead from here on. */
  function take(usb, made) {
    var earlier = inUse && inUse.get(usb);
    if (earlier && (earlier.busy || earlier.closing)) {
      var what = earlier.busy || 'disconnection';
      throw fail('busy', 'The Car Thing is in the middle of a ' + what + '.', { job: what });
    }
    if (earlier) leave(earlier);
    var session = newSession(usb);
    session.busy = CONNECTING;
    made.push(session);
    if (inUse) inUse.set(usb, session);
    return session;
  }

  /* Marks a session as given up by the page. A job still running on it
   * stops at its next USB call, and nothing that follows a stall (reopening,
   * rousing) brings it back: to all of that it is as good as unplugged. */
  function leave(session) {
    session.unwatch();
    session.left = true;
    session.gone = true;
    session.broken = true;
  }

  async function disconnect(device) {
    var session = device && (sessions ? sessions.get(device) : device._session);
    if (!session) return;
    // A handle that a later connect() took the device from has nothing
    // left to close: the device is the later one's now.
    var owner = !inUse || inUse.get(session.usb) === session || !inUse.get(session.usb);
    leave(session);
    if (owner) {
      // Until it is closed nobody else may open it: a close that lands
      // after someone's open would shut their connection.
      session.closing = true;
      try {
        await shut(session);
      } finally {
        session.closing = false;
        if (inUse && inUse.get(session.usb) === session) inUse.delete(session.usb);
      }
    }
    if (sessions) sessions.delete(device);
    device.mode = 'unknown';
  }

  /* One job at a time on a Car Thing. */
  async function exclusively(session, name, job) {
    if (session.busy) throw fail('busy', 'The Car Thing is in the middle of a ' + session.busy + '.', { job: session.busy });
    session.busy = name;
    session.recovered = 0;
    var sleepAgain = keepAwake();
    // Closing or reloading the page in the middle of this is the same as
    // pulling the cable, so the browser is made to ask first.
    var stay = function (event) {
      event.preventDefault();
      event.returnValue = '';
      return '';
    };
    if (typeof root.addEventListener === 'function') root.addEventListener('beforeunload', stay);
    try {
      return await job();
    } catch (e) {
      // Whatever went wrong, the caller gets one kind of error to deal with.
      if (isOurs(e)) throw e;
      session.broken = true;
      await shut(session);
      throw fail('lost', 'Something unexpected went wrong. Unplug the Car Thing, plug it back in holding ' +
        'buttons 1 and 4, and try again.', { replug: true, unexpected: true, detail: String((e && e.message) || e) });
    } finally {
      session.busy = null;
      session.say = null;
      sleepAgain();
      if (typeof root.removeEventListener === 'function') root.removeEventListener('beforeunload', stay);
    }
  }

  /* Tells the page something it may want to show: 'stalled', 'recovered',
   * 'chunked', 'kept'. A page that does not ask hears nothing. */
  function tellPage(session, status, more) {
    try { if (session.say) session.say(status, more || {}); } catch (e) { /* the page's own mistake */ }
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

  async function readSlice(file, from, to) {
    try {
      return new Uint8Array(await file.slice(from, to).arrayBuffer());
    } catch (e) {
      throw disk('reading ' + file.name + ' back', e);
    }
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
      sum.update(await readSlice(file, at, Math.min(at + T.hashBytes, file.size)));
      if (onBytes) onBytes(Math.min(at + T.hashBytes, file.size));
    }
    return sum.hex();
  }

  /* "name=value" lines from a dump of the env partition. The saved
   * environment is 64 KiB at the start of a much larger partition: four
   * bytes of CRC-32 over the rest of those 64 KiB, then name=value entries
   * each ended by a zero byte, the list ended by one more. */
  function readEnv(bytes) {
    var body = bytes.subarray(4, layout.envBytes);
    var stored = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0, true);
    var lines = [];
    var start = 0;
    var length = 0;
    for (var i = 0; i < body.length; i++) {
      if (body[i] !== 0) continue;
      if (i === start) break;
      var eq = -1;
      for (var k = start; k < i && eq < 0; k++) if (body[k] === 0x3d) eq = k;
      if (eq <= start) break;
      lines.push(body.subarray(start, i));
      length += i - start + 1;
      start = i + 1;
    }
    // The lines exactly as stored, a newline after each. Kept as bytes: a
    // value is not promised to be plain ASCII.
    var out = new Uint8Array(length);
    var at = 0;
    lines.forEach(function (line) {
      out.set(line, at);
      at += line.length;
      out[at++] = 0x0a;
    });
    return {
      bytes: out,
      text: text(out),
      count: lines.length,
      crcOk: bytes.length >= layout.envBytes && crc32(body) === stored
    };
  }

  /* The bootloader's partition table, as it sits at the start of the
   * reserved area: "MPT", a version, a count and a sum, then entries of a
   * 16-byte name and a size and an offset in bytes. Old tables carry a sum
   * of the first entry counted once per entry; newer ones a sum of them
   * all. That older sum says nothing about any entry but the first, so
   * every entry must also be well formed: a name of letters, digits and
   * underscores, used once. Gives null for anything else. */
  function readTable(bytes) {
    if (bytes.length < 24 || text(bytes, 0, 3) !== 'MPT') return null;
    var view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    var count = view.getUint32(16, true);
    if (count < 1 || count > 32 || bytes.length < 24 + count * 40) return null;
    var first = 0, all = 0;
    for (var w = 0; w < count * 10; w++) {
      var word = view.getUint32(24 + w * 4, true);
      all = (all + word) >>> 0;
      if (w < 10) first = (first + word) >>> 0;
    }
    var stored = view.getUint32(20, true);
    if (stored !== (Math.imul(first, count) >>> 0) && stored !== all) return null;
    var entries = [];
    var names = {};
    for (var i = 0; i < count; i++) {
      var at = 24 + i * 40;
      var end = at;
      while (end < at + 16 && bytes[end] !== 0) end++;
      var name = text(bytes, at, end);
      for (var pad = end; pad < at + 16; pad++) if (bytes[pad] !== 0) return null;
      if (!/^[A-Za-z0-9_]+$/.test(name) || names[name]) return null;
      names[name] = true;
      entries.push({
        name: name,
        bytes: view.getUint32(at + 16, true) + view.getUint32(at + 20, true) * 4294967296,
        offset: view.getUint32(at + 24, true) + view.getUint32(at + 28, true) * 4294967296
      });
    }
    return entries;
  }

  /* Where the device's own table disagrees with the layout this page
   * reads by. The bootloader partition is left out: the tools read two of
   * its four megabytes, and the start-of-storage file holds all of it. */
  function tableConflicts(entries, sizes) {
    var found = {};
    entries.forEach(function (entry) { found[entry.name] = entry; });
    var wrong = [];
    layout.parts.forEach(function (part) {
      var entry = found[part.part];
      if (!entry) wrong.push(part.part + ' is missing');
      else if (entry.offset !== part.offset * SECTOR) wrong.push(part.part + ' starts at ' + entry.offset);
      else if (part.part !== 'bootloader' && entry.bytes !== sizes[part.file]) wrong.push(part.part + ' is ' + entry.bytes + ' bytes');
    });
    return wrong;
  }

  async function looksLike(file, magic) {
    var want = MAGICS[magic];
    var head = await readSlice(file, want.at, want.at + want.bytes.length);
    if (head.length !== want.bytes.length) return false;
    for (var i = 0; i < head.length; i++) if (head[i] !== want.bytes[i]) return false;
    return true;
  }

  /* The sum of a stretch of a file on disk. */
  async function sliceSum(file, from, length, signal) {
    var sum = new Sha256();
    for (var at = from; at < from + length; at += T.hashBytes) {
      checkAbort(signal);
      sum.update(await readSlice(file, at, Math.min(at + T.hashBytes, from + length)));
    }
    return sum.hex();
  }

  /* The partitions that lie wholly inside the start of storage, and where. */
  function insideRaw(part) {
    var first = part.offset + (part.rawSkew || 0);
    return first + part.sectors <= layout.rawSectors ? first * SECTOR : -1;
  }

  /* The start-of-storage file has to earn belief. It must have a partition
   * table where every Car Thing has one; a file of zeros, or of whatever
   * was last in the device's memory, has none. */
  async function tableIn(raw) {
    var entries = readTable(await readSlice(raw, layout.tableAt, layout.tableAt + TABLE_BYTES));
    if (!entries) {
      throw fail('verify', raw.name + ' does not hold a partition table where every Car Thing has one, so it is ' +
        'not what the start of storage holds and cannot be trusted.');
    }
    return entries;
  }

  /* And where it overlaps a partition, it must say what that partition's
   * own dump says: the same bytes, fetched two different ways. */
  async function agreesWithRaw(raw, part, sum, signal) {
    var at = insideRaw(part);
    if (at < 0) return;
    if ((await sliceSum(raw, at, part.sectors * SECTOR, signal)) !== sum) {
      throw fail('verify', raw.name + ' and ' + part.file + ' hold the same stretch of storage and do not agree, ' +
        'so one of them was read wrongly and the backup cannot be trusted.');
    }
  }

  /* Two readings that agree prove the cable, not the content: the same
   * wrong bytes twice would pass. So each kind of partition is also asked
   * whether it starts the way its kind does. Of two copies, one may be
   * blank; both being wrong means the reading is. */
  function groupsWrong(seen) {
    var groups = {};
    layout.parts.forEach(function (part) {
      if (!part.group) return;
      groups[part.group] = groups[part.group] || seen[part.file] === true;
    });
    return Object.keys(groups).filter(function (group) { return !groups[group]; });
  }

  function partFiles() {
    var names = [];
    layout.parts.forEach(function (p) {
      names.push(p.file);
      if (p.text) names.push(p.text);
    });
    return names;
  }

  /* Every file of a complete backup: the start of storage, then the parts. */
  function allFiles() { return [layout.rawFile].concat(partFiles()); }

  function identityPart() {
    for (var i = 0; i < layout.parts.length; i++) if (layout.parts[i].identity) return layout.parts[i];
    return null;
  }

  /* The size of a partition. Only "data" has two candidates, and they are
   * two sizes of storage: reading the last sector at the larger size fails
   * on a unit with the smaller storage. (For every other partition the
   * read succeeds whatever the size; those are checked against the
   * device's own table once the start of storage has been read.) */
  async function sizeOf(session, entry) {
    var sizes = [entry.sectors].concat(entry.altSectors ? [entry.altSectors] : []);
    for (var i = 0; i < sizes.length; i++) {
      var size = sizes[i] * SECTOR;
      var probe = 'amlmmc read ' + entry.part + ' ' + hex(ADDR_STAGE) + ' ' + hex(size - SECTOR) + ' ' + hex(SECTOR);
      for (var quiet = 0; ; quiet++) {
        try {
          await command(session, probe);
          return size;
        } catch (e) {
          if (e.refused) break;
          // Going quiet is not an answer. The link may simply have stalled,
          // so the same size is asked once more; only a device that goes
          // quiet on it twice is taken to mean no, and the next size tried.
          // Whatever is settled here is held against the device's own
          // partition table before any of it is relied on.
          if (!e.timedOut || session.gone || (quiet && i + 1 >= sizes.length)) throw e;
          await reopen(session);
          if (!(await waitUntilReady(session, 2))) throw e;
          if (quiet) break;
        }
      }
    }
    throw fail('unsupported', 'This Car Thing\'s storage is not laid out like a stock one ("' + entry.part +
      '" is not the expected size), so it cannot be backed up from here.');
  }

  /* Remembers a backup that passed, with the fingerprint of its unit: the
   * sums of its identity partition and of its key area. */
  function accept(folder, records, keys, session) {
    var sums = {};
    var bytes = 0;
    records.forEach(function (r) { sums[r.file] = r.sha256; bytes += r.bytes; });
    var identity = identityPart();
    var record = {
      folder: folder,
      sums: sums,
      identity: { part: identity ? sums[identity.file] : null, keys: keys },
      parts: records.length,
      bytes: bytes,
      at: Date.now()
    };
    accepted.push(record);
    if (session) session.backup = record;
    return record;
  }

  function unitFrom(partSum, keysSum) {
    return partSum && keysSum ? partSum.slice(0, 8) + keysSum.slice(0, 8) : null;
  }

  function unitOf(record) { return unitFrom(record.identity.part, record.identity.keys); }

  /* The sum of the key area as it is on the device now. */
  async function deviceKeys(session, signal) {
    var sum = new Sha256();
    await readRaw(session, layout.keysAt / SECTOR, layout.keysBytes / SECTOR, async function (chunk) { sum.update(chunk); }, signal);
    return sum.hex();
  }

  async function backup(device, options) {
    options = options || {};
    requireSupport();
    var session = sessionOf(device);
    var folder = options.folder;
    if (!folder || typeof folder.getFileHandle !== 'function') {
      throw fail('unsupported', 'backup() needs the folder the person picked.');
    }
    return exclusively(session, 'backup', async function () {
      var release = await holdFolder(folder);
      try {
        return await backupInto(session, folder, options);
      } catch (e) {
        // Whatever stopped it, say what is safely in the folder.
        if (isOurs(e)) {
          try {
            var got = await backupProgress(folder);
            if (got) e.kept = got;
          } catch (ignored) { /* the folder itself may be the trouble */ }
        }
        throw e;
      } finally {
        release();
      }
    });
  }

  /* One backup at a time into a folder, whichever Car Thing it is of: a
   * second one would write over the first one's files, and the first
   * would finish none the wiser. Two handles can stand for one folder, so
   * the browser is asked whether they do. */
  var foldersInUse = [];

  async function holdFolder(folder) {
    var others = foldersInUse.slice();
    var mine = { folder: folder };
    foldersInUse.push(mine);
    var release = function () {
      var at = foldersInUse.indexOf(mine);
      if (at >= 0) foldersInUse.splice(at, 1);
    };
    try {
      for (var i = 0; i < others.length; i++) {
        var same = others[i].folder === folder;
        if (!same && typeof folder.isSameEntry === 'function') same = await folder.isSameEntry(others[i].folder);
        if (same && foldersInUse.indexOf(others[i]) >= 0) {
          throw fail('busy', 'Another backup is being made into that folder. Wait for it, or pick another folder.',
            { job: 'backup', folder: true });
        }
      }
    } catch (e) {
      release();
      throw isOurs(e) ? e : disk('looking at the folder', e);
    }
    return release;
  }

  /* What an unfinished backup in a folder has safely got, by its own note:
   * how many of its files are finished, and how many bytes of the one in
   * flight are saved. For a page to show; the files themselves are checked
   * when the backup is carried on. Null when the folder holds no
   * unfinished backup this engine can carry on. */
  async function backupProgress(folder) {
    var note = await loadProgress(folder);
    if (!note) return null;
    var files = note.records[layout.rawFile] ? 1 : 0;
    layout.parts.forEach(function (part) {
      if (!note.records[part.file]) return;
      files += part.text ? 2 : 1;
    });
    return { files: files, of: allFiles().length, bytes: note.flight ? note.flight.written : 0,
      file: note.flight ? note.flight.file : null };
  }

  async function backupInto(session, folder, options) {
    requireBurn(session);
    var signal = options.signal;
    var report = reporter(options.onProgress);
    var names = allFiles();

    // An earlier try into this folder that stopped part-way, on this page
    // or before it was reloaded: what it had verified is noted in the folder.
    var earlier = await loadProgress(folder);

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
    if (!earlier) await saveProgress(folder, { records: {}, anchor: null, flight: null });

    await inStep(session);
    await command(session, 'amlmmc part 1');

    // Is there anything of the original left to back up? Said at once,
    // and in the same terms flash() uses, before a long read.
    var held = await deviceTable(session, signal);
    var kind = tableKind(held.entries);
    if (kind === 'other') {
      // An installer's table, if it is the one this hub's installer writes.
      var theirs = null;
      try { theirs = await installerTable(baseOf(options)); } catch (e) { /* the hub cannot say */ }
      if (installerLike(theirs) && sameBytes(held.bytes, theirs)) {
        throw fail('unsupported', 'This Car Thing has been flashed before, or part-way: its partition table is the ' +
          'installer\'s, not its own, so there is nothing of its original software left on it to back up.',
          { unmatched: true });
      }
    }
    if (kind !== 'stock') {
      throw fail('unsupported', 'This Car Thing does not hold a partition table that says what it is: neither its ' +
        'original one, whole, nor the one this hub\'s installer writes. It cannot be backed up from here.',
        { unplaced: true });
    }

    // Sizes first, so the total is known before the long part starts.
    var sizes = {};
    var rawSize = layout.rawSectors * SECTOR;
    var total = rawSize;
    for (var s = 0; s < layout.parts.length; s++) {
      checkAbort(signal);
      sizes[layout.parts[s].file] = await sizeOf(session, layout.parts[s]);
      total += sizes[layout.parts[s].file];
    }

    // The order of work: the start of storage (it holds the device's own
    // partition table, which the sizes are checked against), then the
    // partition that tells this unit from any other, then the rest.
    var work = [{ file: layout.rawFile, size: rawSize, raw: true }];
    layout.parts.filter(function (p) { return p.identity; }).concat(layout.parts.filter(function (p) { return !p.identity; }))
      .forEach(function (p) { work.push({ file: p.file, size: sizes[p.file], entry: p }); });

    // A try that follows a dropped link goes chunk by chunk unless told
    // otherwise: whatever dropped it once is likely to again.
    var chunked = options.chunked === undefined ? !!earlier : !!options.chunked;

    // Is this the Car Thing the earlier try was reading, as it was then?
    // If not, nothing of that try applies, and it is not thrown away
    // without being asked: the wrong unit may simply have been plugged in.
    session.say = typeof options.onStatus === 'function' ? options.onStatus : null;
    var anchor = await anchorOf(session, sizes);
    var began = !!earlier && !!earlier.anchor;
    // Asked to begin afresh, nothing of the earlier try is used at all.
    var same = began && earlier.anchor === anchor && !options.startOver;
    var kept = same ? await keptOnDisk(folder, earlier, work, signal) : {};
    // The anchor is a quick look. Before a file from the earlier try is
    // counted as read, the Car Thing itself is asked again: see stillHeld.
    if (same) {
      var keptBytes = 0, looked = 0;
      work.forEach(function (item) { if (kept[item.file]) keptBytes += item.size; });
      for (var k = 0; same && k < work.length; k++) {
        if (!kept[work[k].file]) continue;
        same = await stillHeld(session, folder, work[k], work[k].size, signal, (function (item, before, index) {
          return function (bytes) {
            report({ part: index, parts: names.length, done: 0, total: total, name: item.file,
              phase: 'check', partDone: bytes, partTotal: item.size });
          };
        })(work[k], looked, k + 1));
        looked += work[k].size;
      }
    }
    if (began && !same && !options.startOver) throw changed();
    if (!same) kept = {};
    var state = { records: kept, anchor: anchor, flight: same && chunked ? (earlier.flight || null) : null };
    await saveProgress(folder, state);
    var resumed = Object.keys(kept).length;
    var carried = state.flight ? state.flight.written : 0;
    if (resumed || carried) tellPage(session, 'kept', { files: resumed, bytes: carried });
    if (chunked) tellPage(session, 'chunked', {});

    var records = [];
    var seen = {};
    var table = null;
    var keys = null;
    var doneBefore = 0;
    var index = 0;
    for (var w = 0; w < work.length; w++) {
      var item = work[w];
      index += 1;
      var tell = makeTell(report, index, names.length, item.file, doneBefore, total, item.size);
      var record = state.records[item.file];
      if (!record) {
        var sum = null;
        if (!chunked) {
          try {
            sum = await backupOne(folder, item, readerFor(session, item, signal), tell, signal);
          } catch (e) {
            // A whole partition that stalls part-way cannot be picked up
            // where it stopped. But if the device can be roused, this file
            // and the rest can go chunk by chunk without anyone touching it.
            if (!isOurs(e) || e.code !== 'lost' || e.refused || session.gone) throw e;
            await rouse(session, e);
            chunked = true;
            tellPage(session, 'chunked', {});
          }
        }
        if (sum === null) sum = await backupOneChunked(session, folder, item, state, tell, signal);
        record = recordFor(item, sum);
      }
      // Kept from an earlier try or new, what is derived from a file is
      // worked out from the file, and every check on it is made.
      var onDisk = await fileOf(folder, item.file);
      if (item.raw) {
        record.table = await tableIn(onDisk);
        // The sizes asked of the device just now, against its own table.
        var wrong = tableConflicts(record.table, sizes);
        if (wrong.length) {
          throw fail('unsupported', 'This Car Thing\'s storage is not laid out like a stock one, so it cannot be ' +
            'backed up from here. It may already have been flashed.', { detail: wrong.join('; ') });
        }
        record.keys = await sliceSum(onDisk, layout.keysAt, layout.keysBytes, signal);
      } else if (item.entry.magic) {
        record.looksRight = await looksLike(onDisk, item.entry.magic);
      }
      // A partition inside the start of storage must agree with it.
      if (item.entry) await agreesWithRaw(await fileOf(folder, layout.rawFile), item.entry, record.sha256, signal);
      if (item.raw) { table = record.table; keys = record.keys; }
      if (item.entry && item.entry.magic) seen[item.file] = record.looksRight;
      // The partition a unit is known by is checked at once: everything
      // after it leans on it.
      if (item.entry && item.entry.identity && record.looksRight !== true) {
        throw fail('verify', GROUP_WORDS[item.entry.group] + ', so what was read from the Car Thing cannot be trusted.');
      }
      // A unit this browser began to flash no longer holds all of its
      // original software, though its table may still be the original:
      // what is read from it now is not a backup of it.
      if (item.entry && item.entry.identity) {
        var fingerprint = unitFrom(record.sha256, keys);
        if (recallNotes().some(function (note) { return note.unit === fingerprint && changedBy(note); })) {
          throw fail('unsupported', 'A flash of this Car Thing was begun from this browser and not finished, so what ' +
            'is on it now is no longer all its original software and is not kept as a backup of it. Its backup is ' +
            'the one made before that flash: point at that folder, or carry on with the install.', { begun: true });
        }
      }
      // Only a file that has passed all of that is noted as done.
      if (!state.records[item.file]) {
        state.records[item.file] = record;
        if (state.flight && state.flight.file === item.file) state.flight = null;
        await saveProgress(folder, state);
      }
      records.push(record);
      doneBefore += item.size;
      tell('check', 1, true);

      if (item.entry && item.entry.text) {
        index += 1;
        var dump = await fileOf(folder, item.file);
        var env = readEnv(await readSlice(dump, 0, Math.min(dump.size, layout.envBytes)));
        if (!env.count || !env.crcOk) {
          throw fail('verify', 'The Car Thing\'s startup settings did not arrive intact (their own checksum does not ' +
            'match), so what was read cannot be trusted.');
        }
        await writeSmall(folder, item.entry.text, env.bytes);
        var written = await openFile(folder, item.entry.text);
        if (!written || written.size !== env.bytes.length) {
          throw fail('verify', item.entry.text + ' did not reach the disk whole.');
        }
        records.push({ file: item.entry.text, from: item.file, bytes: env.bytes.length,
          sha256: new Sha256().update(env.bytes).hex() });
        report({ part: index, parts: names.length, done: doneBefore, total: total, name: item.entry.text,
          phase: 'check', partDone: env.bytes.length, partTotal: env.bytes.length }, true);
      }
    }

    var missing = groupsWrong(seen);
    if (missing.length) {
      throw fail('verify', GROUP_WORDS[missing[0]] + ', so what was read from the Car Thing cannot be trusted.');
    }
    // The last thing asked of it: that every answer so far was its own.
    await inStep(session);

    var identity = identityPart();
    var unit = null;
    var bytes = 0;
    records.forEach(function (r) {
      bytes += r.bytes;
      if (identity && r.file === identity.file) unit = unitFrom(r.sha256, keys);
    });
    await writeSmall(folder, SUMS, records.map(function (r) { return r.sha256 + '  ' + r.file + '\n'; }).join(''));
    await writeSmall(folder, MANIFEST, JSON.stringify({
      kind: 'homie-carthing-backup',
      format: 2,
      complete: true,
      made: new Date().toISOString(),
      unit: unit,
      bytes: bytes,
      table: table,
      parts: records.map(function (r) {
        var out = {};
        Object.keys(r).forEach(function (key) { if (key !== 'table' && key !== 'keys') out[key] = r[key]; });
        return out;
      })
    }, null, 2) + '\n');
    await removeFile(folder, MARKER);
    // Only now is it a backup, and it is this connection's.
    accept(folder, records, keys, session);
    return { parts: records.length, bytes: bytes, unit: unit, resumed: resumed, carried: carried, chunked: chunked,
      recovered: session.recovered || 0 };
  }

  function changed() {
    return fail('changed', 'This is not the Car Thing the unfinished backup in that folder was reading, or it has ' +
      'started up normally since, which changes what is on it. To carry on, plug in the same Car Thing as it was. ' +
      'To back this one up from the beginning, say so.', { startOver: true });
  }

  /* Whether the Car Thing still holds what a file kept from an earlier try
   * says it held, up to a given length of it. The file's own bytes are
   * held against the device's, not anything a note says about them.
   *
   * A file up to T.recheckWholeBytes is compared from end to end: that is
   * every small partition, the start of storage (partition table and key
   * area included) and the partition a unit is known by. The larger ones
   * (the two copies of the system, which a stock unit never writes to, and
   * the data partition) are compared at their first chunk, their last
   * few, and at places picked at random. That much is a sample and is
   * meant to be: reading them whole again on every try would take longer
   * than the link has been seen to stay up, and no backup would ever
   * finish. What it rests on is that a Car Thing only changes by starting
   * up, which rewrites the first chunk of both partitions it writes to. */
  async function stillHeld(session, folder, item, upTo, signal, tell) {
    var file = await openFile(folder, item.file);
    if (!file || file.size < upTo) return false;
    var first = item.raw ? 0 : item.entry.offset + (item.entry.rawSkew || 0);
    var size = T.rawChunkBytes;
    var chunks = Math.ceil(upTo / size);
    var picked = {};
    if (upTo <= T.recheckWholeBytes) {
      for (var all = 0; all < chunks; all++) picked[all] = true;
    } else {
      picked[0] = true;
      for (var last = 1; last <= 4; last++) picked[Math.max(0, chunks - last)] = true;
      for (var r = 0; r < T.recheckSamples; r++) picked[Math.floor(Math.random() * chunks)] = true;
    }
    var spots = Object.keys(picked).map(Number).sort(function (a, b) { return a - b; });
    for (var i = 0; i < spots.length; i++) {
      checkAbort(signal);
      var at = spots[i] * size;
      var expected = await readSlice(file, at, Math.min(at + size, upTo));
      if (!(await holds(session, first + at / SECTOR, expected))) return false;
      if (tell) tell(Math.floor(upTo * (i + 1) / spots.length));
    }
    return true;
  }

  function readerFor(session, item, signal) {
    return function (sink) {
      return item.raw
        ? readRaw(session, 0, layout.rawSectors, sink, signal)
        : readPartition(session, item.entry.part, item.size, sink, signal);
    };
  }

  /* What a Car Thing is recognised by when a backup is picked up again:
   * its key area and the first chunk of each partition that differs from
   * unit to unit (their filesystems carry an identifier made on the unit).
   * A few megabytes, read as verified chunks, so it can be asked at the
   * start of every try without a long read that the link may not survive.
   * It decides only whether to look further: each file kept from the
   * earlier try is then held against the device itself (stillHeld). */
  async function anchorOf(session, sizes) {
    var per = T.rawChunkBytes / SECTOR;
    var sum = new Sha256();
    var spots = [{ first: layout.keysAt / SECTOR, count: Math.min(per, layout.keysBytes / SECTOR) }];
    layout.parts.forEach(function (part) {
      if (part.identity || part.anchor) spots.push({ first: part.offset, count: Math.min(per, sizes[part.file] / SECTOR) });
    });
    for (var i = 0; i < spots.length; i++) sum.update(await steadyChunk(session, spots[i].first, spots[i].count));
    return sum.hex();
  }

  function recordFor(item, sum) {
    return item.raw
      ? { file: item.file, covers: 'sectors 0 to ' + (layout.rawSectors - 1), bytes: item.size, sha256: sum }
      : { file: item.file, partition: item.entry.part, bytes: item.size, sha256: sum };
  }

  async function fileOf(folder, name) {
    var file = await openFile(folder, name);
    if (!file) throw disk('reading ' + name + ' back', { name: 'NotFoundError' });
    return file;
  }

  /* Of the files an earlier try had verified, those still on disk exactly
   * as they were. */
  async function keptOnDisk(folder, earlier, work, signal) {
    var kept = {};
    for (var i = 0; i < work.length; i++) {
      var record = earlier.records[work[i].file];
      if (!record || record.bytes !== work[i].size) continue;
      var file = await openFile(folder, work[i].file);
      if (!file || file.size !== record.bytes) continue;
      if ((await sumOnDisk(file, null, signal)) !== record.sha256) continue;
      // Of the note's record only the sum is used, and that has just been
      // checked; the rest is written afresh from what this file is.
      kept[work[i].file] = recordFor(work[i], record.sha256);
    }
    return kept;
  }

  /* How far an unfinished backup has got is written into its folder, in the
   * file that also marks it as unfinished: which files have been verified,
   * with their sums; how much of the file in flight is safely on disk; and
   * what the Car Thing was recognised by. A later try reads it, whether on
   * the same page or after the page was reloaded or the browser restarted.
   * Nothing in it is believed without being checked: files against their
   * sums, the device against the anchor. */
  async function saveProgress(folder, state) {
    await writeSmall(folder, MARKER, JSON.stringify({
      kind: 'homie-carthing-backup-progress',
      format: 1,
      note: 'A backup into this folder was started and has not finished.',
      anchor: state.anchor,
      records: state.records,
      flight: state.flight
    }) + '\n');
  }

  async function loadProgress(folder) {
    var written = await readText(folder, MARKER);
    if (!written) return null;
    try {
      var found = JSON.parse(written);
      if (!found || found.kind !== 'homie-carthing-backup-progress' || found.format !== 1) return null;
      if (!found.records || typeof found.records !== 'object') return null;
      var flight = found.flight;
      if (flight && !(typeof flight.file === 'string' && flight.written > 0 && /^[0-9a-f]{64}$/.test(String(flight.sha256)))) flight = null;
      return { records: found.records, anchor: typeof found.anchor === 'string' ? found.anchor : null, flight: flight };
    } catch (e) {
      return null;   // a marker from before progress was kept, or not ours
    }
  }

  /* A whole partition read the long way round, summed and not kept: the
   * second opinion on a file that was put together from chunks. */
  async function sumByName(session, part, size, signal) {
    checkAbort(signal);
    var sum = new Sha256();
    await readPartition(session, part, size, async function (chunk) { sum.update(chunk); }, signal);
    return sum.hex();
  }

  /* One file of a chunked backup.
   *
   * The file is built from verified chunks, each written as soon as it has
   * passed, and the file is closed every so often so that what has passed
   * is truly on disk: the next try carries on from there.
   *
   * Reading by sector and reading a partition by name are two routes to
   * the same bytes. Chunks only use the first, so wherever the second is
   * affordable it is used as a check: partitions inside the start of
   * storage are not read again at all but cut from that file, after one
   * reading by name has agreed with it; other small partitions are built
   * from chunks and then read once by name and compared. The four large
   * partitions rest on chunks alone; three of them must also start the way
   * their kind of filesystem does, and the fourth ("data") has no such
   * mark to look for. */
  async function backupOneChunked(session, folder, item, state, tell, signal) {
    var size = item.size;
    var inside = item.entry ? insideRaw(item.entry) : -1;
    var sum, out;

    if (inside >= 0) {
      var raw = await fileOf(folder, layout.rawFile);
      tell('check', 0, true);
      var byName = await sumByName(session, item.entry.part, size, signal);
      if (byName !== (await sliceSum(raw, inside, size, signal))) {
        throw fail('verify', layout.rawFile + ' and a reading of "' + item.entry.part + '" by name do not agree, so one ' +
          'of the two ways of reading this Car Thing is wrong and the backup cannot be trusted.');
      }
      try {
        out = await (await folder.getFileHandle(item.file, { create: true })).createWritable();
        for (var at = 0; at < size; at += T.hashBytes) {
          await out.write(await readSlice(raw, inside + at, inside + Math.min(at + T.hashBytes, size)));
        }
        await out.close();
      } catch (e) {
        throw disk('writing ' + item.file, e);
      }
      sum = byName;
    } else {
      var first = item.raw ? 0 : item.entry.offset + (item.entry.rawSkew || 0);
      var per = T.rawChunkBytes / SECTOR;
      var running = new Sha256();
      var handle;
      try {
        handle = await folder.getFileHandle(item.file, { create: true });
      } catch (e) {
        throw disk('creating ' + item.file, e);
      }

      // What an earlier try left of this file is used only if the disk
      // still holds exactly those bytes.
      var flight = state.flight && state.flight.file === item.file && state.flight.size === size ? state.flight : null;
      if (flight) {
        var part = await openFile(folder, item.file);
        if (part && part.size >= flight.written && flight.written <= size && flight.written % SECTOR === 0) {
          for (var seen = 0; seen < flight.written; seen += T.hashBytes) {
            running.update(await readSlice(part, seen, Math.min(seen + T.hashBytes, flight.written)));
          }
        }
        if (running.bytes !== flight.written || running.soFar() !== flight.sha256) {
          flight = null;
          running = new Sha256();
        } else if (!(await stillHeld(session, folder, item, flight.written, signal))) {
          // The disk has what the earlier try wrote; the Car Thing no longer does.
          throw changed();
        }
      }
      if (!flight) flight = { file: item.file, size: size, written: 0, sha256: null };
      state.flight = flight;

      // Chunks are written as they pass. Every so often, and whenever
      // anything stops the work, the file is closed so that what has passed
      // is truly on disk, and the note in the folder says how far it got.
      // Each reopening makes the browser carry the whole file so far into
      // a working copy (a real copy on Windows and on some disks), so a
      // large file is closed only about T.checkpoints times, not every
      // T.checkpointBytes: what a stall can cost stays a small share of it.
      var every = Math.max(T.checkpointBytes, Math.ceil(size / T.checkpoints / T.rawChunkBytes) * T.rawChunkBytes);
      var open = null;
      var since = 0;
      var commit = async function () {
        if (!open) return;
        var closing = open;
        open = null;
        await closing.close();
        flight.sha256 = running.soFar();
        await saveProgress(folder, state);
      };
      tell('read', 0.9 * flight.written / size, true);
      try {
        while (flight.written < size) {
          // Between chunks the device is waiting for nothing: stopping here costs nothing.
          checkAbort(signal);
          var chunk = await steadyChunk(session, first + flight.written / SECTOR, Math.min(per, (size - flight.written) / SECTOR));
          if (!open) open = await handle.createWritable({ keepExistingData: flight.written > 0 });
          await open.write({ type: 'write', position: flight.written, data: chunk });
          running.update(chunk);
          flight.written += chunk.length;
          since += chunk.length;
          tell('read', 0.9 * flight.written / size);
          if (since >= every && flight.written < size) {
            await commit();
            since = 0;
          }
        }
        await commit();
      } catch (e) {
        try { await commit(); } catch (ignored) { /* the disk itself is the trouble */ }
        throw isOurs(e) ? e : disk('writing ' + item.file, e);
      }
      sum = running.hex();
      if (item.entry && size <= T.crossCheckBytes) {
        if ((await sumByName(session, item.entry.part, size, signal)) !== sum) {
          throw fail('verify', item.file + ', built from chunks, and a reading of "' + item.entry.part + '" by name do ' +
            'not agree, so one of the two ways of reading this Car Thing is wrong and the backup cannot be trusted.');
        }
      }
    }

    var file = await fileOf(folder, item.file);
    if (file.size !== size) {
      throw fail('verify', item.file + ' did not reach the disk whole (' + (file ? file.size : 0) + ' of ' + size + ' bytes).');
    }
    var onDisk = await sumOnDisk(file, function (bytes) { tell('check', 0.9 + 0.1 * bytes / size); }, signal);
    if (onDisk !== sum) throw fail('verify', item.file + ' on disk does not match what was read from the Car Thing.');
    return sum;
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

  async function backupOne(folder, item, read, tell, signal) {
    var size = item.size;
    // First reading: to disk, summed on the way.
    var first = new Sha256();
    var out;
    try {
      out = await (await folder.getFileHandle(item.file, { create: true })).createWritable();
    } catch (e) {
      throw disk('creating ' + item.file, e);
    }
    var buffer = new Uint8Array(Math.min(T.diskBytes, size));
    var filled = 0, got = 0;
    var flush = async function () {
      if (!filled) return;
      try { await out.write(buffer.subarray(0, filled)); } catch (e) { throw disk('writing ' + item.file, e); }
      // A fresh buffer each time: the browser may still be reading the last one.
      buffer = new Uint8Array(buffer.length);
      filled = 0;
    };
    try {
      tell('read', 0, true);
      await read(async function (chunk) {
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
      });
      await flush();
    } catch (e) {
      try { await out.abort(); } catch (ignored) { /* nothing was kept */ }
      throw e;
    }
    try { await out.close(); } catch (e) { throw disk('saving ' + item.file, e); }
    var firstSum = first.hex();

    // Second reading: summed only. Two readings that agree are the only
    // evidence there is that the first one arrived intact.
    var second = new Sha256();
    var again = 0;
    await read(async function (chunk) {
      second.update(chunk);
      again += chunk.length;
      tell('check', 0.5 + 0.4 * again / size);
    });
    if (second.hex() !== firstSum) {
      throw fail('verify', 'Two readings of ' + item.file + ' from the Car Thing did not match, so the backup ' +
        'cannot be trusted. This is usually the cable: use a direct USB-C data cable and try again.');
    }

    // And what the disk now holds.
    var file = await fileOf(folder, item.file);
    if (file.size !== size) {
      throw fail('verify', item.file + ' did not reach the disk whole (' + (file ? file.size : 0) + ' of ' + size + ' bytes).');
    }
    var onDisk = await sumOnDisk(file, function (bytes) { tell('check', 0.9 + 0.1 * bytes / size); }, signal);
    if (onDisk !== firstSum) throw fail('verify', item.file + ' on disk does not match what was read from the Car Thing.');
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

  /* Looks over a folder the person says holds a backup, and only if it is
   * whole and every file matches its checksum, remembers it as one that
   * flash() may rely on. The checksums come from homie-backup.json or
   * sha256sums.txt in the folder, or from options.sums (the text of a
   * checksum file kept beside it). A folder with no checksums is refused,
   * and so is one without the start of storage, which the installer
   * overwrites: a backup made by the older command-line script has
   * neither inside it.
   *
   * Accepting a folder says nothing about whose Car Thing it came from.
   * flash() settles that itself, against the device. */
  async function checkBackup(folder, options) {
    options = options || {};
    var signal = options.signal;
    if (!folder || typeof folder.getFileHandle !== 'function') {
      throw fail('unsupported', 'checkBackup() needs the folder the person picked.');
    }
    var report = reporter(options.onProgress);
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
    var seen = {};
    var total = 0;
    var raw = await openFile(folder, layout.rawFile);
    if (!raw) {
      throw fail('verify', 'That folder does not hold the start of the Car Thing\'s storage (' + layout.rawFile +
        '), which the installer overwrites and no other file covers. It cannot stand in for a complete backup.',
        { incomplete: true });
    }
    if (raw.size !== layout.rawSectors * SECTOR) throw fail('verify', 'That folder is not a complete backup: ' + layout.rawFile + ' is the wrong size.');
    files.push({ name: layout.rawFile, file: raw });
    total += raw.size;

    var sizes = {};
    for (var i = 0; i < layout.parts.length; i++) {
      var entry = layout.parts[i];
      var file = await openFile(folder, entry.file);
      if (!file) throw fail('verify', 'That folder is not a complete backup: ' + entry.file + ' is missing.');
      var fits = file.size === entry.sectors * SECTOR || (entry.altSectors && file.size === entry.altSectors * SECTOR);
      if (!fits) throw fail('verify', 'That folder is not a complete backup: ' + entry.file + ' is the wrong size.');
      sizes[entry.file] = file.size;
      files.push({ name: entry.file, file: file });
      total += file.size;
      if (entry.magic) seen[entry.file] = await looksLike(file, entry.magic);
      if (entry.text) {
        var words = await openFile(folder, entry.text);
        if (!words || !words.size) throw fail('verify', 'That folder is not a complete backup: ' + entry.text + ' is missing.');
        var env = readEnv(await readSlice(file, 0, Math.min(file.size, layout.envBytes)));
        if (!env.count || !env.crcOk) throw fail('verify', 'That folder is not a complete backup: ' + entry.file + ' is damaged.');
        files.push({ name: entry.text, file: words });
        total += words.size;
      }
    }
    var missing = groupsWrong(seen);
    if (missing.length) throw fail('verify', 'That folder is not a usable backup: ' + GROUP_WORDS[missing[0]].toLowerCase() + '.');
    var entries = await tableIn(raw);
    if (tableConflicts(entries, sizes).length) {
      throw fail('verify', 'That folder is not a usable backup: its partition table does not describe the files beside it.');
    }

    if (!sums) {
      throw fail('verify', 'That folder has no checksums, so there is no telling whether its files are intact. ' +
        'If a checksum file was kept beside it, pick that too.', { needsSums: true });
    }
    var records = [];
    var done = 0;
    for (var f = 0; f < files.length; f++) {
      var item = files[f];
      if (!sums[item.name]) throw fail('verify', 'The checksums for that backup do not cover ' + item.name + '.', { needsSums: true });
      var before = done;
      var sum = await sumOnDisk(item.file, function (bytes) {
        report({ part: f + 1, parts: files.length, done: before + bytes, total: total, name: item.name,
          phase: 'check', partDone: bytes, partTotal: item.file.size });
      }, signal);
      if (sum !== sums[item.name]) throw fail('verify', item.name + ' in that folder does not match its checksum.');
      records.push({ file: item.name, bytes: item.file.size, sha256: sum });
      done += item.file.size;
      report({ part: f + 1, parts: files.length, done: done, total: total, name: item.name,
        phase: 'check', partDone: item.file.size, partTotal: item.file.size }, true);
    }
    // Each file is now known to be what its checksum says, so the stretches
    // the start of storage shares with the partitions can be held against them.
    for (var p = 0; p < layout.parts.length; p++) {
      await agreesWithRaw(raw, layout.parts[p], sums[layout.parts[p].file], signal);
    }
    var record = accept(folder, records, await sliceSum(raw, layout.keysAt, layout.keysBytes, signal), null);
    return { parts: files.length, bytes: total, checksums: true, unit: unitOf(record) };
  }

  /* What this page has to go on. With a device: whether the backup was
   * made from that very connection (thisDevice), in which case flash()
   * needs nothing more. Otherwise the newest backup made or accepted. */
  function backupStatus(device) {
    var session = device && (sessions ? sessions.get(device) : device._session);
    var record = (session && session.backup) || accepted[accepted.length - 1];
    if (!record) return null;
    return { parts: record.parts, bytes: record.bytes, checksums: true, at: record.at, unit: unitOf(record),
      thisDevice: !!(session && session.backup) };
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
    try {
      return await hubFetch(url, first === undefined ? null : { headers: { Range: 'bytes=' + first + '-' + last } });
    } catch (e) {
      throw installerGone(url, 'could not be fetched');
    }
  }

  /* How big a file is, and whether the hub will hand it out in pieces. */
  async function probe(url) {
    var response = await ask(url, 0, 0);
    if (response.status === 206) {
      var size = totalFrom(response);
      try { await hubBody(response.arrayBuffer()); } catch (e) { /* one byte, not needed */ }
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
  function openSource(info, from) {
    var at = from || 0;        // where in the file the next byte handed out comes from
    var fetched = from || 0;   // where the next stretch asked of the hub starts
    var skip = from || 0;      // what a one-long-download hub must be read past first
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
          var bytes = new Uint8Array(await hubBody(response.arrayBuffer()));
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
      for (;;) {
        var next;
        try { next = await hubBody(reader.read()); } catch (e) { throw installerGone(info.url, 'broke off part-way'); }
        if (next.done) throw installerGone(info.url, 'ended early');
        held = next.value;
        heldAt = 0;
        if (skip >= held.length) { skip -= held.length; continue; }
        heldAt = skip;
        skip = 0;
        return;
      }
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

  /* Commands that only set things up in the bootloader's memory, and so
   * may be sent again without thought: after a stall, or when a flash is
   * carried on after a replug. Anything else in an installer's steps rules
   * out carrying on, since repeating it might undo what was written. */
  var SAFE_AGAIN = /^(amlmmc key|amlmmc part 1|amlmmc env)$/;
  var SAFE_REDO = /^(amlmmc key|amlmmc part 1|amlmmc env|saveenv|env save)$/;
  var FLASH_MEMO = 'homie.flasher.flash';
  var flashNotes;            // undefined until looked for
  var memoUnsaved = false;   // the browser's storage refused the last write

  /* What flashes from this browser have left unfinished: one note for each
   * Car Thing begun on and not finished. A note says which installer,
   * which step, how many bytes of it were proven in place, that the unit
   * was begun on at all, and the unit's fingerprint for as long as the
   * unit can still give one (once the installer's partition table has
   * gone across it cannot, and its note is then for "a unit that could
   * not be told apart"). Kept by the page, and in the browser's storage
   * so a reload does not lose them.
   *
   * A note never authorises a write. It makes errors say "part-written",
   * makes backup() refuse a unit as no longer original, and names chunks
   * to be read back before they are left out. Nothing else. */
  function validNote(note) {
    return !!note && typeof note.key === 'string' && Number.isInteger(note.step) && note.step >= 0 &&
      Number.isInteger(note.offset) && note.offset >= 0 &&
      (note.unit === null || note.unit === undefined || typeof note.unit === 'string');
  }

  function recallNotes() {
    // The browser's storage is asked every time: another tab may have
    // finished a flash, or begun one, since this page last looked.
    // Unless the storage refused the last write: then it holds something
    // older, and what this page remembers is the truth.
    if (!memoUnsaved) {
      try {
        if (root.localStorage) {
          var kept = root.localStorage.getItem(FLASH_MEMO);
          var found = kept ? JSON.parse(kept) : [];
          if (!Array.isArray(found)) found = [found];   // as it was kept when there was one note for all
          flashNotes = found.filter(validNote);
          flashNotes.forEach(function (note, index) { if (typeof note.id !== 'string') note.id = 'old-' + index; });
        }
      } catch (e) { /* storage forbidden or unreadable: what this page remembers will do */ }
    }
    return (flashNotes || []).slice();
  }

  /* Changes one note and no other. The list is read afresh first, so a
   * note another tab has written, or removed, since this flash began is
   * neither lost nor brought back. Nothing is ever dropped to make room:
   * a note that goes missing is a part-written unit taken for a whole one. */
  function changeNote(id, note) {
    var notes = recallNotes().filter(function (other) { return other.id !== id; });
    if (note) notes.push(note);
    flashNotes = notes;
    try {
      if (!root.localStorage) return;
      if (notes.length) root.localStorage.setItem(FLASH_MEMO, JSON.stringify(notes));
      else root.localStorage.removeItem(FLASH_MEMO);
      memoUnsaved = false;
    } catch (e) {
      memoUnsaved = true;   // storage full or forbidden: the page still remembers
    }
  }

  function newNoteId() {
    return Date.now().toString(36) + '-' + Math.floor(Math.random() * 1e9).toString(36);
  }

  /* Whether, by its note, a unit's storage was changed. */
  function changedBy(note) {
    return !!note && (note.began === true || note.offset > 0);
  }

  /* Names one exact installer: its steps, and each image's size and version. */
  function installerKey(metaText, plan, sums) {
    var parts = [metaText];
    plan.forEach(function (step) {
      parts.push([step.kind, step.command || '', step.file || '', step.address || 0, step.bytes,
        step.info ? step.info.version : '', step.file && sums[step.file] ? sums[step.file] : '', step.text || ''].join('|'));
    });
    return new Sha256().update(new TextEncoder().encode(parts.join('\n'))).hex();
  }

  /* Reads a stretch of storage back and holds it against what was meant to
   * be there. One reading that matches is proof enough: a faulty reading
   * does not come out as exactly the bytes expected. One that does not
   * match is not believed either way until the stretch has been read
   * twice more, the two the same. */
  async function holds(session, sector, expected) {
    var count = Math.ceil(expected.length / SECTOR);
    try {
      if (startsWith(await rawChunk(session, sector, count), expected)) return true;
    } catch (e) {
      if (!isOurs(e) || e.code !== 'lost' || e.refused || session.gone) throw e;
      await rouse(session, e);
    }
    return startsWith(await steadyChunk(session, sector, count), expected);
  }

  /* The same, for a flash. The device fetches a stretch of storage into
   * the very memory a chunk is staged in before it is written, so that
   * memory may already hold exactly the bytes being looked for. Its start
   * is overwritten with something else first: if the fetch then did
   * nothing, whatever it says, the comparison fails. */
  async function inPlace(session, sector, expected, blockLength) {
    var other = new Uint8Array(Math.min(expected.length, blockLength || 4096));
    for (var i = 0; i < other.length; i++) other[i] = expected[i] ^ 0xff;
    await writeLargeMemory(session, ADDR_STAGE, other, blockLength || 4096, 'clearing the staging memory');
    return holds(session, sector, expected);
  }

  function startsWith(actual, expected) {
    if (actual.length < expected.length) return false;
    for (var i = 0; i < expected.length; i++) if (actual[i] !== expected[i]) return false;
    return true;
  }

  /* One chunk written for certain. "success" is the device's word that it
   * copied the chunk to storage; it is not taken as proof that storage
   * holds it. Every chunk is read back and compared before the next is
   * sent, so a flash that finishes has seen every byte it wrote in place.
   * A chunk that reads back wrong is written again, a few times; one that
   * never reads back right stops the flash.
   *
   * If the link stalls while a chunk is being sent, copied or read back,
   * there is no telling how far that got. So the device is roused,
   * whatever set-up it may have lost is sent again, and the same bytes are
   * written to the same place once more (which does no harm) and read
   * back like any other. */
  async function sureChunk(session, chunk, blockLength, lba, setUp) {
    var expected = padded(chunk, SECTOR);
    for (var stalls = 0, wrong = 0; ;) {
      try {
        await writeChunk(session, chunk, blockLength, lba);
        if (await inPlace(session, lba, expected, blockLength)) return;
      } catch (e) {
        if (!isOurs(e) || e.code !== 'lost' || e.refused || session.gone || stalls >= T.chunkRecoveries) throw e;
        stalls += 1;
        await rouse(session, e);
        await setUp();
        continue;
      }
      wrong += 1;
      if (wrong > T.chunkRetries) {
        throw fail('verify', 'A chunk was written ' + wrong + ' times and does not read back as written (sector ' +
          lba + '), so this Car Thing\'s storage, or the link to it, cannot be trusted with the rest.');
      }
    }
  }

  /* A step that may be done twice without harm, done again if the link
   * stalls in the middle of it. */
  async function sureStep(session, redoable, setUp, step) {
    for (var stalls = 0; ; stalls++) {
      try {
        return await step();
      } catch (e) {
        if (!redoable || !isOurs(e) || e.code !== 'lost' || e.refused || session.gone || stalls >= T.chunkRecoveries) throw e;
        await rouse(session, e);
        await setUp();
      }
    }
  }

  var MANUAL = ' It can still be recovered from a computer with the installer script (scripts/flash-panel.sh; see ' +
    '"Prepare a Car Thing" in the guide).';
  var NOT_THIS_ONE = 'No backup on this page is of the Car Thing that is plugged in. Back this one up first.';
  var FLASHED_BEFORE = 'This Car Thing has been flashed before, or part-way: it holds the installer\'s partition ' +
    'table, so there is nothing left on it to match against a backup. It can be flashed again as a re-flash.';
  var BEGUN_HERE = 'A flash of this Car Thing was begun from this browser and not finished, and no backup on this page ' +
    'is of it. Point at the folder that holds the backup made before that flash. If that backup is gone, the ' +
    'browser cannot finish this one.' + MANUAL;
  var NO_TABLE = 'This Car Thing cannot be placed: it matches no backup on this page, and it does not hold a ' +
    'partition table that says what it is. That is how a unit looks when a flash was cut off at the wrong moment.' +
    MANUAL;
  var OTHER_TABLE = 'This Car Thing cannot be placed: its partition table is neither its original one, whole, nor ' +
    'the one this hub\'s installer writes. It may run other software, or another build of this one, or its table ' +
    'may be damaged. The browser will not write to it.' + MANUAL;

  /* Which Car Thing this is, before anything else is asked of the hub or
   * of it. A backup made over this very connection needs no more proof.
   * For any other, its partition table is looked at first. If that is a
   * stock one, whole, the key area and the partition that tells units
   * apart are read: together they are the unit's fingerprint, and a
   * backup made or accepted on this page that has both is its backup. A
   * unit whose table is anything else has no fingerprint: whatever sits
   * where that partition was is not what told it apart.
   *
   * Nothing here changes the device: one command lifts the guard on its
   * key area ("amlmmc key", a flag in its memory, needed before any
   * reading by sector), and the rest only read. */
  async function recognise(session, options, tell) {
    session.unit = null;
    if (session.backup) {
      session.unit = unitOf(session.backup);
      return { how: 'session', unit: session.unit, kind: 'stock', table: null };
    }
    var table = await deviceTable(session, options.signal);
    var kind = tableKind(table.entries);
    if (kind !== 'stock') return { how: null, unit: null, kind: kind, table: table };
    var identity = identityPart();
    var keys = await deviceKeys(session, options.signal);
    var size = identity.sectors * SECTOR;
    var sum = new Sha256();
    var got = 0;
    var found = null;
    try {
      await readPartition(session, identity.part, size, async function (chunk) {
        sum.update(chunk);
        got += chunk.length;
        tell(got, size);
      }, options.signal);
      found = sum.hex();
    } catch (e) {
      if (!e.refused) throw e;   // a refusal leaves the two ends in step; anything else does not
    }
    if (!found) return { how: null, unit: null, kind: kind, table: table };
    session.unit = unitFrom(found, keys);
    var its = accepted.filter(function (record) { return record.identity.keys === keys && record.identity.part === found; });
    return { how: its.length ? 'backup' : null, unit: session.unit, kind: kind, table: table };
  }

  /* What sits where the device keeps its partition table: the bytes, and
   * the table if they are one. One reading, for telling what kind of unit
   * this is; before a table is allowed to authorise a write it is read
   * again the careful way (provenTable). */
  async function deviceTable(session, signal) {
    var sectors = Math.ceil(TABLE_BYTES / SECTOR);
    var held = new Uint8Array(sectors * SECTOR);
    var got = 0;
    await readRaw(session, layout.tableAt / SECTOR, sectors, async function (chunk) {
      held.set(chunk, got);
      got += chunk.length;
    }, signal);
    return { bytes: held.subarray(0, TABLE_BYTES), entries: readTable(held) };
  }

  /* The same bytes, read twice, with the device's staging memory filled
   * with something else before each reading: a fetch that did nothing,
   * whatever it answered, then hands back the filling and not a table. */
  async function provenTable(session) {
    var sectors = Math.ceil(TABLE_BYTES / SECTOR);
    var readings = [];
    for (var go = 0; go < 2; go++) {
      var filling = new Uint8Array(sectors * SECTOR);
      for (var i = 0; i < filling.length; i++) filling[i] = go ? 0x5a : 0xa5;
      await writeLargeMemory(session, ADDR_STAGE, filling, 4096, 'clearing the staging memory');
      readings.push(await rawChunk(session, layout.tableAt / SECTOR, sectors));
    }
    if (!sameBytes(readings[0], readings[1])) {
      throw fail('verify', 'Two readings of this Car Thing\'s partition table differ, so nothing is written to it.');
    }
    return readings[0].subarray(0, TABLE_BYTES);
  }

  /* What kind of table this is.
   *   'stock': every partition of the original layout is named in it, each
   *            where the original has it. Such a unit holds, or held, its
   *            own software, and is only written to with its own backup.
   *   'other': a well-formed table that is not that.
   *   'none':  no table. */
  function tableKind(entries) {
    if (!entries) return 'none';
    var found = {};
    entries.forEach(function (entry) { found[entry.name] = entry; });
    var whole = layout.parts.every(function (part) {
      return found[part.part] && found[part.part].offset === part.offset * SECTOR;
    });
    return whole ? 'stock' : 'other';
  }

  /* The partition table the hub's installer writes: the bytes of it, cut
   * from the image that covers that place, or null if no image does. */
  async function tableOf(plan) {
    var step = null;
    plan.forEach(function (candidate) {
      if (candidate.kind === 'image' && candidate.address <= layout.tableAt &&
          candidate.address + candidate.bytes >= layout.tableAt + TABLE_BYTES) step = candidate;
    });
    if (!step) return null;
    var source = openSource(step.info, layout.tableAt - step.address);
    try {
      return await source.read(TABLE_BYTES);
    } finally {
      source.close();
    }
  }

  /* The same, for a caller that has not yet read the installer's steps. */
  async function installerTable(base) {
    var plan = planFrom(JSON.parse(utf8(await fetchWhole(base + 'meta.json'))), base);
    for (var i = 0; i < plan.length; i++) {
      if (plan[i].kind !== 'image') continue;
      plan[i].info = await probe(plan[i].url);
      plan[i].bytes = plan[i].info.size;
    }
    return tableOf(plan);
  }

  /* Whether the bytes are a table an installer could have written: well
   * formed, and not a stock one. An installer that carried a stock table
   * would make every untouched unit look flashed. */
  function installerLike(bytes) {
    if (!bytes) return false;
    var padded = new Uint8Array(Math.ceil(TABLE_BYTES / SECTOR) * SECTOR);
    padded.set(bytes);
    return tableKind(readTable(padded)) === 'other';
  }

  /* When the hub publishes sums for its images, each image is fetched and
   * summed once before anything is written. The sum is of a whole file
   * that does not fit in memory, so this costs a second download of it;
   * that is the price of finding a bad image before it is on the device
   * instead of after. */
  async function checkImages(plan, sums, total, report, signal) {
    var done = 0;
    for (var i = 0; i < plan.length; i++) {
      var step = plan[i];
      if (step.kind !== 'image' || !sums[step.file]) continue;
      var source = openSource(step.info);
      var sum = new Sha256();
      try {
        for (var at = 0; at < step.bytes;) {
          checkAbort(signal);
          var chunk = await source.read(Math.min(T.fetchBytes, step.bytes - at));
          sum.update(chunk);
          at += chunk.length;
          report({ step: 0, steps: plan.length, label: 'Checking the installer', done: 0, total: total,
            stepDone: done + at, stepTotal: total });
        }
      } finally {
        source.close();
      }
      if (sum.hex() !== sums[step.file]) {
        throw fail('installer', step.file + ' on the hub does not match its checksum. Nothing was written.');
      }
      done += step.bytes;
    }
  }

  async function flash(device, options) {
    options = options || {};
    try {
      requireSupport();
      var session = sessionOf(device);
      // With no backup on the page nothing will match, and the refusal
      // then says what kind of unit this is: one still holding its own
      // software (otherUnit), one an installer has reached (unmatched),
      // or one that cannot be placed (unplaced).
      return await exclusively(session, 'flash', function () {
        return flashFrom(session, options);
      });
    } catch (e) {
      // Every failure says whether the Car Thing may have been changed.
      if (isOurs(e) && e.wrote === undefined) e.wrote = false;
      throw e;
    }
  }

  /* Until the Car Thing has been recognised, all that is known is whether
   * a flash from this browser was left part-way on some unit. If one was,
   * a failure that early says so (wrote: true): it may be this one. Once
   * the unit is known, the answer is exact. */
  async function flashFrom(session, options) {
    session.known = null;   // whether this unit was changed before this call; null until it is recognised
    try {
      return await flashOn(session, options);
    } catch (e) {
      if (isOurs(e) && e.wrote === undefined) {
        var may = session.known === null ? recallNotes().some(changedBy) : session.known;
        if (may && e.code === 'lost') partWritten(e);
        else e.wrote = may;
      }
      throw e;
    }
  }

  async function flashOn(session, options) {
    requireBurn(session);
    var signal = options.signal;
    var base = baseOf(options);
    var report = reporter(options.onProgress);
    session.say = typeof options.onStatus === 'function' ? options.onStatus : null;

    // First, which Car Thing this is. Its answers must line up, and then
    // it is matched to a backup if one on this page is its own.
    await inStep(session);
    var who = await recognise(session, options, function (got, size) {
      report({ step: 0, steps: 0, label: 'Checking this is the Car Thing that was backed up',
        done: got, total: size, stepDone: got, stepTotal: size });
    });
    // What this browser has on record about it. A unit with a fingerprint
    // has its own note or none. One without is beyond telling apart: a
    // note that names no unit may be about it; a note that names one is
    // about a unit that could still be told apart, so not this one.
    var notes = recallNotes();
    var own = who.unit ? notes.filter(function (note) { return note.unit === who.unit; })[0] || null : null;
    var loose = notes.filter(function (note) { return !note.unit; });
    session.known = who.unit ? changedBy(own) : (who.kind === 'stock' ? false : loose.some(changedBy));

    // A unit that matched no backup, where nothing from the hub can change
    // the answer. One with a stock table needs its own backup, shown and
    // matched in the ordinary way, begun on or not: a note of this
    // browser's makes the refusal say so, and opens nothing. One with no
    // table at all cannot be placed.
    if (!who.how && who.kind === 'stock') {
      if (changedBy(own)) throw fail('no-backup', BEGUN_HERE, { begun: true });
      throw fail('no-backup', NOT_THIS_ONE, { otherUnit: true });
    }
    if (!who.how && who.kind === 'none') throw fail('no-backup', NO_TABLE, { unplaced: true });

    // Everything the hub must supply is looked up before the first write.
    var meta, metaText;
    try {
      metaText = utf8(await fetchWhole(base + 'meta.json'));
      meta = JSON.parse(metaText);
    } catch (e) {
      if (isOurs(e)) throw e;
      throw fail('installer', 'The installer on the hub has a meta.json that cannot be read.');
    }
    var plan = planFrom(meta, base);
    var sums = {};
    try {
      var listed = await hubFetch(base + SUMS);
      if (listed.ok) sums = parseSums(await hubBody(listed.text()));
    } catch (e) { /* the hub offers none */ }

    for (var i = 0; i < plan.length; i++) {
      var step = plan[i];
      if (step.kind === 'image') {
        step.info = await probe(step.url);
        step.bytes = step.info.size;
        if (step.address + step.bytes > layout.storageSectors * SECTOR) {
          throw fail('unsupported', 'The installer on the hub is too big for a Car Thing (' + step.file + ').');
        }
      } else if (step.kind === 'env') {
        if (step.url) step.text = utf8(await fetchWhole(step.url));
        step.data = ascii(step.text);
        if (!step.data.length) throw fail('installer', 'The installer on the hub has empty startup settings.');
      }
    }
    var total = plan.reduce(function (a, s) { return a + s.bytes; }, 0);

    // The one case in which a Car Thing is written to with no backup of it
    // on the page: it holds, byte for byte, the partition table this hub's
    // installer writes. Then an installer has been here before, and there
    // is no original software left to lose. Nothing less will do: not
    // another firmware's table, not another build's, not a note. And it is
    // done only when asked for (options.reflash), on a second, careful
    // reading of that table.
    var theirs = await tableOf(plan);
    var matched = who.how;
    if (!matched) {
      if (!installerLike(theirs) || !sameBytes(who.table.bytes, theirs)) {
        throw fail('no-backup', OTHER_TABLE, { unplaced: true });
      }
      if (!options.reflash) throw fail('no-backup', FLASHED_BEFORE, { unmatched: true });
      if (!sameBytes(await provenTable(session), theirs)) {
        throw fail('no-backup', OTHER_TABLE, { unplaced: true });
      }
      matched = 'reflash';
    }

    checkAbort(signal);
    await checkImages(plan, sums, total, report, signal);
    // The hub may have taken minutes over that: the device is asked once
    // more whether its answers still line up.
    await inStep(session);

    // The note this flash goes by, and keeps. For a unit with a
    // fingerprint, its own. For one without, the note of this installer
    // that names no unit and claims the most: what it claims is looked at
    // on the device, chunk by chunk, before any of it counts, so the
    // wrong note costs time and nothing else. A note that names a unit is
    // never taken over by another.
    var key = installerKey(metaText, plan, sums);
    var coveredBy = function (note) {
      var bytes = 0;
      if (!note || note.key !== key || note.step > plan.length) return 0;
      plan.forEach(function (step, index) {
        if (step.kind !== 'image') return;
        if (index < note.step) bytes += step.bytes;
        else if (index === note.step) bytes += Math.min(note.offset, step.bytes);
      });
      return bytes;
    };
    var prior = own;
    if (!who.unit) {
      loose.forEach(function (note) {
        if (note.key === key && (!prior || coveredBy(note) > coveredBy(prior))) prior = note;
      });
    }
    var noteId = prior ? prior.id : newNoteId();
    // Once the installer's table has gone across, the unit cannot give its
    // fingerprint again, and its note stops naming it.
    var tableStep = -1;
    plan.forEach(function (step, index) {
      if (step.kind === 'image' && step.address <= layout.tableAt && step.address + step.bytes > layout.tableAt) tableStep = index;
    });
    var pastTable = function (step, offset) {
      if (tableStep < 0) return false;
      return step > tableStep || (step === tableStep && offset > layout.tableAt - plan[tableStep].address);
    };
    // Two things are read from a note, and they are kept apart. Whether
    // the unit was changed: that holds whatever installer it was. And how
    // far this installer got, for carrying on: that needs the same one.
    var memo = prior && prior.key === key && prior.step <= plan.length ? prior : null;
    var covered = coveredBy(memo);
    var altered = session.known === true;
    if (memo) {
      plan.forEach(function (step, index) {
        if (step.kind === 'command' && index <= memo.step && !SAFE_AGAIN.test(step.command)) altered = true;
      });
    }

    // The note is only a claim. This flash runs from the start like any
    // other, every command in its turn; what the claim changes is that
    // each chunk it covers is first read back from the Car Thing and
    // compared with the installer, and only a chunk that is seen to be in
    // place already is not sent again. Nothing is skipped on the note's
    // word, on a sample, or before the commands ahead of it have run. The
    // first chunk that is not in place ends the claim: from there on
    // everything is written.
    var claim = options.resume !== false && memo && covered > 0 ? { step: memo.step, offset: memo.offset } : null;
    var skipped = 0;
    var settle = function () {
      if (!claim) return;
      claim = null;
      tellPage(session, skipped ? 'kept' : 'restarting', skipped ? { bytes: skipped } : {});
    };
    if (claim) tellPage(session, 'checking', {});

    // The set-up commands that came before the step in hand, for sending
    // again to a device that was roused or has been restarted.
    var position = 0;
    var setUp = async function () {
      for (var i = 0; i < position; i++) {
        if (plan[i].kind === 'command' && SAFE_AGAIN.test(plan[i].command)) await command(session, plan[i].command);
      }
    };

    // Where the startup settings are kept: by the installer's own table
    // if it has one, else where the original layout keeps them.
    var envAt = null;
    if (installerLike(theirs)) {
      var sized = new Uint8Array(Math.ceil(TABLE_BYTES / SECTOR) * SECTOR);
      sized.set(theirs);
      readTable(sized).forEach(function (entry) { if (entry.name === 'env') envAt = entry.offset; });
    }
    if (envAt === null) {
      layout.parts.forEach(function (part) { if (part.text) envAt = part.offset * SECTOR; });
    }
    var given = null;          // the startup settings last handed over
    var environment = null;    // whether settings were saved and read back; null if the installer saves none
    var proven = 0;            // image bytes read back from storage and found as the installer has them

    var done = 0;
    // A Car Thing a flash from this browser left part-way may already be
    // unable to start, whether or not this flash goes by the note of it.
    // (A panel that is whole and is only being flashed again is not such
    // a one: until its first chunk is sent it can still be left as it is.)
    var wrote = altered;
    session.known = wrote;
    // Progress is noted only once something has been changed: a flash
    // stopped before that leaves nothing behind to be mistaken for one.
    var note = function (step, offset) {
      if (claim || !wrote) return;
      changeNote(noteId, { id: noteId, key: key, step: step, offset: offset,
        unit: who.unit && !pastTable(step, offset) ? who.unit : null, began: true, at: Date.now() });
    };
    // The moment before the first change: stopping is honoured one last
    // time, and then it is on record that this unit was begun on, whether
    // or not the change is ever acknowledged.
    var begin = function (step, offset) {
      if (wrote) return;
      checkAbort(signal);
      wrote = true;
      note(step, offset);
    };
    try {
      for (var n = 0; n < plan.length; n++) {
        var current = plan[n];
        position = n;
        var tell = makeStepTell(report, n + 1, plan.length, current, total);
        // Stopping is only offered before the first write: after that, the
        // quickest way to a Car Thing that starts is to finish.
        if (!wrote) checkAbort(signal);
        if (claim && (n > claim.step || (n === claim.step && current.kind !== 'image'))) settle();
        tell(done, 0, true);

        if (current.kind === 'command') {
          // Anything but the few commands known to change nothing lasting
          // counts as writing, from before it is sent.
          if (!SAFE_AGAIN.test(current.command)) begin(n, 0);
          await sureStep(session, SAFE_REDO.test(current.command), setUp, makeCommandStep(session, current.command));
          // "success" to saving the settings is the device's word, like a
          // write's. What it saved is read back and compared; saved wrong,
          // it is given them and told to save again, a few times.
          if (SAVES.test(current.command) && given && envAt !== null) {
            for (var again = 0; ; again++) {
              var amiss = await envInPlace(session, envAt, given.text);
              if (!amiss) break;
              if (again >= T.chunkRetries) {
                throw fail('verify', 'The startup settings were saved ' + (again + 1) + ' times and do not read back ' +
                  'as given (' + amiss + ').');
              }
              await sureStep(session, true, setUp, makeEnvStep(session, given.data));
              await sureStep(session, true, setUp, makeCommandStep(session, current.command));
            }
            environment = true;
          }
        } else if (current.kind === 'wait') {
          await sleep(current.ms);
        } else if (current.kind === 'env') {
          // Only memory changes here; a later "saveenv" step makes it last.
          await sureStep(session, true, setUp, makeEnvStep(session, current.data));
          given = current;
        } else if (current.kind === 'image') {
          await sureStep(session, true, setUp, makeCommandStep(session, 'amlmmc part 1'));
          var source = openSource(current.info);
          // The whole file passes through here, sent or only compared, so
          // its sum can always be taken.
          var sum = sums[current.file] ? new Sha256() : null;
          try {
            for (var at = 0; at < current.bytes;) {
              var chunk = await source.read(Math.min(T.stageBytes, current.bytes - at));
              if (sum) sum.update(chunk);
              var lba = (current.address + at) / SECTOR;
              var there = false;
              if (claim && (n < claim.step || at + chunk.length <= claim.offset)) {
                there = await inPlace(session, lba, padded(chunk, SECTOR), current.blockLength);
                if (!there) settle();
              } else {
                settle();
              }
              if (there) {
                skipped += chunk.length;
              } else {
                begin(n, at);
                wrote = true;
                await sureChunk(session, chunk, current.blockLength, lba, setUp);
              }
              at += chunk.length;
              proven += chunk.length;   // read back either way: before it was left out, or after it was written
              // While the claim stands the note already says more than this.
              note(n, at);
              tell(done + at, at);
            }
          } finally {
            source.close();
          }
          // It matched when it was checked beforehand; this is what was actually sent.
          if (sum && sum.hex() !== sums[current.file]) {
            throw fail('verify', current.file + ' from the hub did not match its checksum as it was written, though ' +
              'it had a moment before. Flash again once the hub is steady.');
          }
          done += current.bytes;
        }
        note(n + 1, 0);
        tell(done, current.bytes, true);
      }
      settle();
      // Every write was answered "success". This shows each of those
      // answers was to the write it was taken for, the last command's too.
      await inStep(session);
      changeNote(noteId, null);
    } catch (e) {
      // Whatever it was, say truthfully whether writing had begun.
      var error = isOurs(e) ? e : fail('lost', 'Something unexpected went wrong while flashing.',
        { unexpected: true, detail: String((e && e.message) || e) });
      if (wrote) partWritten(error);
      else error.wrote = false;
      throw error;
    }
    // readBack is what was counted, not a promise: the image bytes that
    // were fetched back from storage and found as the installer has them
    // (those left out included: they were read before they were left
    // out), out of how many there are; and whether the startup settings
    // were read back after being saved (null if the installer saves
    // none). What any other command of the installer changed is not read.
    return { steps: plan.length, bytes: total, matched: matched, resumedFrom: skipped,
      readBack: { bytes: proven, of: total, environment: environment }, recovered: session.recovered || 0 };
  }

  function partWritten(error) {
    error.wrote = true;
    error.replug = true;
    error.message += ' The Car Thing is part-written and may not start: put it back in flashing mode and flash it ' +
      'again. What is already in place is checked and not sent a second time.';
    return error;
  }

  var SAVES = /^(saveenv|env save)$/;

  /* The startup settings as text, the way the bootloader takes them in:
   * one "name=value" to a line, a backslash before the line end carrying
   * the value on, lines that start with "#" and blank ones passed over. */
  function envEntries(text) {
    var entries = {};
    var lines = [];
    var line = '';
    for (var i = 0; i < text.length; i++) {
      if (text[i] === '\\' && text[i + 1] === '\n') { line += '\n'; i += 1; }
      else if (text[i] === '\n') { lines.push(line); line = ''; }
      else line += text[i];
    }
    lines.push(line);
    lines.forEach(function (entry) {
      entry = entry.replace(/^[ \t]+/, '');
      var eq = entry.indexOf('=');
      if (!entry || entry[0] === '#' || eq <= 0) return;
      entries[entry.slice(0, eq)] = entry.slice(eq + 1);
    });
    return entries;
  }

  /* The startup settings as the device saved them, read back from storage
   * and held against what it was given: their own checksum must be right,
   * and every setting given must be there with the value given (one given
   * as empty may be there empty or not at all). Says what is wrong, or
   * null. The device keeps other settings of its own beside these. */
  async function envInPlace(session, at, given) {
    var saved = readEnv(await steadyChunk(session, at / SECTOR, Math.ceil(layout.envBytes / SECTOR)));
    if (!saved.crcOk) return 'their own checksum does not match';
    var have = {};
    saved.text.split('\n').forEach(function (entry) {
      var eq = entry.indexOf('=');
      if (eq > 0) have[entry.slice(0, eq)] = entry.slice(eq + 1);
    });
    var want = envEntries(given);
    var names = Object.keys(want);
    for (var i = 0; i < names.length; i++) {
      var value = want[names[i]];
      if (value === '' ? (have[names[i]] !== undefined && have[names[i]] !== '') : have[names[i]] !== value) {
        return '"' + names[i] + '" is not as it was given';
      }
    }
    return null;
  }

  function makeCommandStep(session, line) {
    return function () { return command(session, line); };
  }

  function makeEnvStep(session, data) {
    return async function () {
      await command(session, 'amlmmc env');
      await writeLargeMemory(session, ADDR_STAGE, data, 4096, 'sending the startup settings');
      await command(session, 'env import -t ' + hex(ADDR_STAGE) + ' ' + hex(data.length));
    };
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
    backupProgress: backupProgress,
    flash: flash,
    disconnect: disconnect,
    /* The files a complete backup holds, and where a ROM-mode Car Thing's
     * bootloader is fetched from, for pages that want to say so. */
    backupFiles: function () { return allFiles().concat([SUMS, MANIFEST]); },
    bootFiles: [BOOT_FILES.bl2, BOOT_FILES.bootloader],
    /* For the tests in ui/dev only: a smaller pretend layout, shorter
     * waits, other bootloader files. Nothing a page should call. */
    _forTests: {
      times: T,
      Sha256: Sha256,
      crc32: crc32,
      readEnv: readEnv,
      readTable: readTable,
      stock: STOCK,
      layout: function (other) { layout = other || STOCK; },
      bootSums: function (other) { bootSums = other || BOOT_SUMS; },
      forgetBackups: function () { accepted = []; },
      forgetFlash: function () { flashNotes = undefined; memoUnsaved = false; },
      sleep: sleep,
      timedByWorker: function () { return !!ticker; }
    }
  };
})(window.Homie = window.Homie || {}, window);
