/*
 * A pretend USB engine, so the "Add a Car Thing" flow (setup.js) can be
 * walked through with no Car Thing, no cable and no WebUSB. It touches no
 * device and writes no file: it only waits, counts and reports.
 *
 * The real engine is js/flasher.js and this has the same shape. This file
 * installs itself as Homie.flasher only when the address asks for it
 * (?flasher=mock, or any settings: ?flasher=pace:quick). It never steps in
 * just because the real engine is missing: somebody adding a real Car Thing
 * must not be walked through a rehearsal by mistake.
 *
 * The shape both have (js/flasher.js has the full account, and more calls
 * than the flow uses):
 *
 *   Homie.flasher.supported()   { ok, reason }: reason is 'insecure' (the
 *                               page is not https or localhost),
 *                               'no-webusb', 'no-files' (nowhere to save a
 *                               backup) or null
 *   .connect({ base, onStatus })
 *                               opens the browser's device chooser; resolves
 *                               to a device { name, mode }, mode being
 *                               'burn' (ready), 'normal' (switched on
 *                               normally) or 'unknown'. A Car Thing fresh
 *                               into USB mode is restarted first, and the
 *                               call then rejects with 'reconnect': call it
 *                               again from another click. onStatus hears
 *                               'opening', 'starting', 'restarting', 'ready'
 *   .backup(device, { folder, onProgress, onStatus, startOver, signal })
 *                               copies the stock firmware into the folder,
 *                               checks it, and resolves to { parts, bytes,
 *                               unit, resumed, carried, chunked, recovered }.
 *                               onProgress gets { part, parts, done, total,
 *                               name, phase, partDone, partTotal }: done and
 *                               total are bytes of the whole backup, phase
 *                               is 'read' or 'check'. Aborting signal stops
 *                               it ('cancelled').
 *                               A link that stalls is first tried again by
 *                               the engine itself: onStatus hears 'stalled'
 *                               { what }, then 'recovered' { times, how }
 *                               and 'chunked' (from here on it works in
 *                               small pieces, slower). Only if the Car Thing
 *                               cannot be roused does it reject with 'lost'.
 *                               How far it got is noted with the folder, so
 *                               calling it again with the same folder
 *                               carries on, even after the page was
 *                               reloaded: onStatus hears 'kept' { files,
 *                               bytes }. If the Car Thing plugged in is not
 *                               the one that unfinished backup was reading,
 *                               or has started up normally since, it
 *                               rejects with 'changed' (startOver: true on
 *                               the error) and throws nothing away;
 *                               startOver: true begins afresh. 'lost' and
 *                               'changed' carry kept: { files, of, bytes,
 *                               file }: what a later try will carry on from
 *   .backupProgress(folder)     the same figures for a folder, before
 *                               anything is connected; null when there is
 *                               nothing in it to carry on from
 *   .checkBackup(folder, { onProgress })
 *                               how a page points at a backup made before it
 *                               was loaded: reads the folder and, if it is
 *                               whole, counts it as a backup on this page.
 *                               Resolves { parts, bytes, checksums, unit }
 *   .flash(device, { base, reflash, resume, onProgress, onStatus })
 *                               runs the installer's steps from base, once
 *                               it has settled that a backup of this very
 *                               Car Thing is at hand: one made over this
 *                               connection is enough ('session'); otherwise
 *                               it reads what tells units apart (reported as
 *                               step 0) and looks among the backups made on
 *                               this page ('backup'). No match rejects with
 *                               'no-backup' and otherUnit: true (a different
 *                               Car Thing, its own software intact) or
 *                               unmatched: true (nothing left to match, as
 *                               after an install). reflash: true gets past
 *                               unmatched only ('reflash'). onProgress gets
 *                               { step, steps, label, done, total, stepDone,
 *                               stepTotal }; resolves { steps, bytes,
 *                               matched, resumedFrom, recovered }.
 *                               A write that stalls is tried again by the
 *                               engine: onStatus hears 'stalled', then
 *                               'recovered'. If the Car Thing cannot be
 *                               roused it rejects with 'lost' and wrote:
 *                               true, and the next call (reflash: true, the
 *                               unit being part-written by then) carries on
 *                               from where it stopped, even after the page
 *                               was reloaded: onStatus hears 'checking' as it
 *                               starts reading back what was written (the
 *                               ordinary progress moves meanwhile), then
 *                               'kept' { bytes } or 'restarting'. resume:
 *                               false writes it all again
 *   .disconnect(device)         lets go of the device
 *
 * Failures reject with an Error whose code is 'cancelled', 'lost', 'busy',
 * 'unsupported', 'verify', 'reconnect', 'no-backup', 'changed' or 'installer'
 * (the real engine has a few more), with replug: true when only unplugging
 * and USB mode again will do, and wrote: true when an install had begun.
 *
 * Only this pretend one has:
 *
 *   .pretend                    true, so the flow can say it is a rehearsal
 *   .options(patch)             change what it acts out; returns the settings
 *   .choices                    the settings and the values each can take,
 *                               with a few words for each, for the flow's
 *                               rehearsal switches
 *
 * It keeps a pretend desk of Car Things. Each is 'stock' (its own software
 * on it), 'partial' (an install stopped part-way) or 'homie' (installed),
 * and the engine remembers which of them have been backed up on this page,
 * as the real one does.
 *
 * What it can act out (the settings):
 *
 *   support   'ok' | 'insecure' | 'no-webusb' | 'real' (really look at this
 *             browser, as the real engine would). Also 'no-files' and
 *             'no-installer': with a real engine the flow finds 'no-installer'
 *             out for itself, so here it only shows its screen
 *   connect   what is picked in the chooser next:
 *             'burn'    the same Car Thing as last time, in USB mode
 *             'other'   a different Car Thing, never backed up, in USB mode
 *             'homie'   a different Car Thing that already runs Homie
 *             'partial' another one, part-way through an install: it carries
 *                       the installer's layout
 *             'early'   one whose install, begun from this browser, stopped
 *                       before its layout changed
 *             'foreign' one whose layout is neither its own nor this
 *                       installer's (other firmware, another build, none)
 *             'woke'    the same Car Thing, but it has started up normally
 *                       since it was last here (its screen lit), which
 *                       changes what is on it
 *             'normal'  a Car Thing that is not in USB mode
 *             'unknown' a device that does not answer
 *             'cancelled' | 'busy' | 'lost'
 *   twice     true: as with a real Car Thing, the first pick after plugging
 *             in restarts it and rejects with 'reconnect', and the second
 *             pick connects. false: one pick is enough
 *   backup    'ok' | 'stall' (the link stops part-way, the engine rouses
 *             it and carries on more carefully) | 'lost' (the link stops and
 *             will not be roused: it has to be plugged in again, and the
 *             copy can then be carried on with) | 'verify' (it finishes and
 *             then fails its check) | 'busy' | 'folder' (another backup is
 *             already going into the folder picked: 'busy' with folder: true)
 *   flash     'ok' | 'hubfail' (the first step is announced and the hub then
 *             fails: nothing was written) | 'quiet' (the same, with the Car
 *             Thing going quiet: 'lost', nothing written) | 'stall' (the link stops, the engine rouses it and goes
 *             on) | 'lost' (the link stops and will not be roused: plug it
 *             in again, and the install carries on) | 'verify' | 'refused'
 *             (it will not start: wrote is false, or true when an earlier
 *             install had left this Car Thing part-written)
 *   os        'this' | 'windows' | 'other': which computer the flow should
 *             take this to be, for its Windows driver step
 *   pace      'quick' (a few seconds each) | 'demo' (under a minute each) |
 *             'real' (about eight minutes to back up, eleven to install)
 *   failAt    how far through a run that fails gets, 0 to 1
 *   sticky    false: something set to go wrong goes wrong once and is then
 *             put back to working, so the way back can be walked too.
 *             true: it keeps going wrong until it is changed
 *
 * From the address:  desktop.html?setup=1&flasher=pace:quick,backup:lost
 * From the console:  Homie.flasher.options({ flash: 'lost', sticky: true })
 */
(function (H) {
  'use strict';

  var MB = 1024 * 1024;
  var TICK_MS = 250;

  /* The parts of a pretend backup, a few gigabytes in all: the start of
     storage, then the partitions. The number of parts and their sizes are
     invented: nothing should count on them. */
  var PART_MB = [172, 4, 64, 8, 4, 4, 8, 16, 16, 32, 32, 1, 1, 516, 516, 256, 128, 1980];

  /* The installer's steps, in the order its meta.json lists them. */
  var STEPS = [
    { label: 'Getting the Car Thing ready', mb: 0 },
    { label: 'Boot image', mb: 172 },
    { label: 'System image', mb: 2960 },
    { label: 'Settings', mb: 0 },
    { label: 'Saving the settings', mb: 0 }
  ];

  var PACE = {
    quick: { chooser: 300, backup: 4000, flash: 6000, match: 1500, stall: 1500 },
    demo: { chooser: 1200, backup: 25000, flash: 40000, match: 5000, stall: 4000 },
    real: { chooser: 2500, backup: 480000, flash: 660000, match: 20000, stall: 15000 }
  };

  var CHOICES = {
    support: [['ok', 'ready'], ['insecure', 'not a secure address'], ['no-webusb', 'no USB in this browser'],
      ['no-files', 'nowhere to save the copy'], ['no-installer', 'no installer on the hub'], ['real', 'really check this browser']],
    connect: [['burn', 'the same Car Thing, in USB mode'], ['other', 'a different Car Thing, in USB mode'], ['homie', 'one that already runs Homie'],
      ['partial', 'another one, part-way through an install'], ['early', 'one whose install stopped before its layout changed'],
      ['foreign', 'one with some other layout, or none'],
      ['woke', 'the same one, but it has started up since'], ['normal', 'a Car Thing not in USB mode'], ['unknown', 'a device that does not answer'],
      ['cancelled', 'the chooser is closed'], ['busy', 'something else is using it'], ['lost', 'it drops off the cable']],
    backup: [['ok', 'works'], ['stall', 'the link hiccups and recovers'], ['lost', 'the link stops: plug it in again'],
      ['verify', 'fails its check'], ['busy', 'something else is using it'], ['folder', 'another copy is using that folder']],
    flash: [['ok', 'works'], ['hubfail', 'the hub fails on the first piece'], ['quiet', 'it goes quiet before anything is written'],
      ['stall', 'the link hiccups and recovers'], ['lost', 'the link stops: plug it in again'],
      ['verify', 'fails its check'], ['refused', 'will not start']],
    pace: [['quick', 'a few seconds'], ['demo', 'under a minute'], ['real', 'as slow as the real thing']],
    // Not the engine's business: the flow asks, to show or leave out the Windows driver step.
    os: [['this', 'whatever this is'], ['windows', 'Windows'], ['other', 'not Windows']]
  };
  var WORKING = { connect: 'burn', backup: 'ok', flash: 'ok' };

  /* How far an unfinished pretend backup got, kept where a reload of the
     page does not lose it, as the real engine keeps a note in the folder. */
  var NOTE = 'homie.flasher-mock.unfinished';
  var CARRY = 64 * MB;   // a later try reads at most this much again
  function readNote() {
    try { return JSON.parse(window.sessionStorage.getItem(NOTE) || 'null'); } catch (e) { return null; }
  }
  function writeNote(value) {
    try {
      if (value) window.sessionStorage.setItem(NOTE, JSON.stringify(value));
      else window.sessionStorage.removeItem(NOTE);
    } catch (e) { /* this page load only, then */ }
  }
  /* The pretend desk, kept the same way: which Car Things there are and
     what state each is in, the folders that hold a finished backup, and how
     far an install that stopped had got. */
  var DESK = 'homie.flasher-mock.desk';
  function readDesk() {
    try { return JSON.parse(window.sessionStorage.getItem(DESK) || 'null'); } catch (e) { return null; }
  }
  function writeDesk(value) {
    try { window.sessionStorage.setItem(DESK, JSON.stringify(value)); } catch (e) { /* this page load only, then */ }
  }
  function folderKey(folder) { return folder && folder.name ? String(folder.name) : ''; }

  function fail(code, message, flags) {
    var e = new Error(message);
    e.code = code;
    if (flags) Object.assign(e, flags);
    return e;
  }

  H.createMockFlasher = function (initial) {
    var set = Object.assign({
      support: 'ok', connect: 'burn', backup: 'ok', flash: 'ok',
      pace: 'demo', failAt: 0.45, sticky: false, twice: true, name: 'GX-CHIP', os: 'this'
    }, initial || {});
    var desk = readDesk();
    var units = desk && desk.units && desk.units.length ? desk.units : [{ unit: 'pretend-unit-0001', state: 'stock', boots: 0 }];   // the pretend desk
    var onCable = units[desk && units[desk.on] ? desk.on : 0];  // the Car Thing that is plugged in
    var finished = desk && desk.finished ? desk.finished : {};   // folder name -> the unit a finished backup in it is of
    var memo = desk && desk.memo ? desk.memo : null;             // an install that stopped: { unit, done }
    function keep() { writeDesk({ units: units, on: units.indexOf(onCable), finished: finished, memo: memo }); }
    var accepted = [];       // fingerprints of the Car Things backed up on this page
    var current = null;      // the device that is connected
    var sessionBackup = false;   // a backup was made over the connection that is open
    var restarted = false;   // the pretend Car Thing has been restarted into burn mode
    var partial = readNote();   // an unfinished backup: { folder, unit, boots, kept, carried }
    var running = null;      // { timer, reject } for a backup or an install in progress

    function pace() { return PACE[set.pace] || PACE.demo; }
    /* What a run is set to do, taken once: unless sticky, a failure is used up. */
    function take(key) {
      var outcome = set[key];
      if (!set.sticky && outcome !== WORKING[key]) set[key] = WORKING[key];
      return outcome;
    }
    function stop() {
      if (!running) return null;
      var was = running;
      running = null;
      clearInterval(was.timer);
      return was;
    }
    function gone() { current = null; sessionBackup = false; restarted = false; }
    function plugIn(state) {
      onCable = { unit: 'pretend-unit-' + ('000' + (units.length + 1)).slice(-4), state: state, boots: 0 };
      units.push(onCable);
      restarted = false;
      keep();
    }

    /* Counts from `from` to total bytes over ms, calling each(done) as it
       goes. Rejects part-way when the run is set to drop: dropped(done) says
       with what. */
    function run(from, total, ms, drops, each, signal, dropped) {
      return new Promise(function (resolve, reject) {
        if (signal && signal.aborted) { reject(fail('cancelled', 'Stopped.')); return; }
        var started = Date.now();
        var dropAt = drops ? Math.max(0.02, Math.min(0.98, Number(set.failAt) || 0.45)) : 2;
        var timer = setInterval(function () {
          var f = Math.min(1, (Date.now() - started) / Math.max(1, ms));
          var done = Math.round(from + (total - from) * f);
          if (signal && signal.aborted) {
            stop();
            gone();   // the device keeps sending: only replugging clears it
            reject(fail('cancelled', 'Stopped.', { replug: true }));
            return;
          }
          if (f >= dropAt) {
            stop();
            gone();   // it has left the cable
            reject(dropped ? dropped(done) : fail('lost', 'The Car Thing stopped answering.', { replug: true }));
            return;
          }
          each(done);
          if (f >= 1) { stop(); resolve(); }
        }, TICK_MS);
        running = { timer: timer, reject: reject };
      });
    }
    function mine(device) {
      if (running) return fail('busy', 'The device is already in use.');
      if (!device || device !== current) return fail('lost', 'The device is not connected.', { replug: true });
      return null;
    }

    return {
      pretend: true,
      choices: CHOICES,
      options: function (patch) { return Object.assign(set, patch || {}); },
      /* For tests: what is on the pretend desk. */
      desk: function () { return { onCable: Object.assign({}, onCable), units: units.length, accepted: accepted.slice(), session: sessionBackup, unfinished: partial ? Object.assign({}, partial) : null }; },

      supported: function () {
        if (set.support === 'insecure') return { ok: false, reason: 'insecure' };
        if (set.support === 'no-webusb') return { ok: false, reason: 'no-webusb' };
        // 'no-installer' is not the engine's to find: the flow checks for
        // the installer itself. Acted out here so its screen can be seen.
        if (set.support === 'no-files' || set.support === 'no-installer') return { ok: false, reason: set.support };
        if (set.support === 'real') {
          if (window.isSecureContext === false) return { ok: false, reason: 'insecure' };
          if (!navigator.usb) return { ok: false, reason: 'no-webusb' };
        }
        return { ok: true, reason: null };
      },

      connect: function (o) {
        o = o || {};
        var outcome = take('connect');
        function status(word) { try { if (o.onStatus) o.onStatus(word); } catch (e) { /* the page's own mistake */ } }
        return new Promise(function (resolve, reject) {
          setTimeout(function () {
            if (outcome === 'cancelled') { reject(fail('cancelled', 'No device was chosen.')); return; }
            status('opening');
            if (outcome === 'busy') { reject(fail('busy', 'The device is in use by something else.', { replug: true })); return; }
            if (outcome === 'lost') { restarted = false; reject(fail('lost', 'The device went away while it was being opened.', { replug: true })); return; }
            // Somebody has plugged in another one.
            if (outcome === 'other') { plugIn('stock'); outcome = 'burn'; }
            if (outcome === 'homie') { plugIn('homie'); outcome = 'burn'; }
            // One an install was started on some other time: its copy from
            // then is in a folder this page has never seen.
            if (outcome === 'partial') { plugIn('partial'); finished['car-thing-backup-from-before-' + onCable.unit] = onCable.unit; keep(); outcome = 'burn'; }
            // One an install was begun on from this browser and stopped so
            // early that it still shows a Car Thing's own layout. Only this
            // browser's note knows; its copy from before is in a folder
            // this page has never seen.
            if (outcome === 'early') {
              plugIn('begun');
              memo = { unit: onCable.unit, done: 8 * MB };
              finished['car-thing-backup-from-before-' + onCable.unit] = onCable.unit;
              keep();
              outcome = 'burn';
            }
            // One with no layout on it that can be read.
            if (outcome === 'foreign') { plugIn('foreign'); outcome = 'burn'; }
            // The same one, after a plug-in that let it start up normally.
            if (outcome === 'woke') { onCable.boots++; restarted = false; outcome = 'burn'; keep(); }
            // Fresh into USB mode: it is restarted into burn mode, and the
            // browser wants it picked again.
            if (outcome === 'burn' && set.twice && !restarted) {
              restarted = true;
              status('starting');
              setTimeout(function () {
                status('restarting');
                reject(fail('reconnect', 'The Car Thing has restarted into flashing mode. Choose it once more to carry on.'));
              }, Math.min(1500, pace().chooser));
              return;
            }
            if (outcome === 'burn') status('ready');
            sessionBackup = false;
            current = {
              name: outcome === 'unknown' ? 'USB Keyboard' : (outcome === 'normal' ? 'Car Thing' : set.name),
              mode: outcome === 'burn' || outcome === 'normal' ? outcome : 'unknown',
              pretend: true
            };
            resolve(current);
          }, pace().chooser);
        });
      },

      backup: function (device, o) {
        o = o || {};
        var wrong = mine(device);
        if (wrong) return Promise.reject(wrong);
        var outcome = take('backup');
        if (outcome === 'busy') return Promise.reject(fail('busy', 'The device is in use by something else.', { replug: true }));
        // Another backup, in another tab say, is already going into the folder picked.
        if (outcome === 'folder') return Promise.reject(fail('busy', 'Another backup is already being made into that folder.', { job: 'backup', folder: true }));
        // What is on it has to look like a Car Thing's own software.
        // The engine's own note says an install on this very one was begun
        // from this browser.
        if (onCable.state === 'begun') {
          return Promise.reject(fail('unsupported', 'A flash of this Car Thing was begun from this browser and not finished, so what is on it now is no longer all its original software and is not kept as a backup of it.', { begun: true }));
        }
        // No readable layout on it at all; or an installer's, not its own.
        // Said at once, before any long read.
        if (onCable.state === 'foreign') {
          return Promise.reject(fail('unsupported', 'This Car Thing does not hold a stock partition table, or the one this hub\u2019s installer writes, so it cannot be backed up from here.', { unplaced: true }));
        }
        if (onCable.state !== 'stock') {
          return Promise.reject(fail('unsupported', 'This Car Thing\u2019s storage is laid out as an installer leaves it, not like a stock one, so there is nothing of its own to back up.', { unmatched: true }));
        }
        var unit = onCable;
        var sizes = PART_MB.map(function (mb) { return mb * MB; });
        var total = sizes.reduce(function (a, b) { return a + b; }, 0);
        var key = folderKey(o.folder);
        function say(status, more) { try { if (o.onStatus) o.onStatus(status, more || {}); } catch (e) { /* the page's own mistake */ } }
        function at(done) {
          var part = 0, upTo = 0;
          while (part < sizes.length - 1 && upTo + sizes[part] <= done) { upTo += sizes[part]; part++; }
          return { part: part, upTo: upTo };
        }
        // An unfinished backup in this folder: carry on, if this is still
        // the Car Thing it was reading and it has not started up since.
        var had = partial && partial.folder === key ? partial : null;
        // What a later try would carry on from, as the note has it.
        function keptNow() {
          return partial && partial.folder === key
            ? { files: partial.kept, of: sizes.length, bytes: partial.carried, file: 'part-' + (partial.kept + 1) }
            : { files: 0, of: sizes.length, bytes: 0, file: 'part-1' };
        }
        if (had && !o.startOver && (had.unit !== unit.unit || had.boots !== unit.boots)) {
          return Promise.reject(fail('changed', 'This is not the Car Thing the unfinished backup in that folder was reading, or it has ' +
            'started up normally since. To back this one up from the beginning, say so.', { startOver: true, kept: keptNow() }));
        }
        if (o.startOver) had = null;
        var kept = had ? had.kept : 0, carried = had ? had.carried : 0;
        var from = sizes.slice(0, kept).reduce(function (a, b) { return a + b; }, 0) + carried;
        var careful = !!had || o.chunked === true;   // a second try goes piece by piece
        var recovered = 0;
        function note(done) {
          var w = at(done);
          partial = { folder: key, unit: unit.unit, boots: unit.boots, kept: w.part, carried: Math.floor((done - w.upTo) / CARRY) * CARRY };
          writeNote(partial);
        }
        function forget() { partial = null; writeNote(null); }
        if (kept || carried) say('kept', { files: kept, bytes: carried });
        if (careful) say('chunked', {});
        return new Promise(function (resolve, reject) {
          if (o.signal && o.signal.aborted) { reject(fail('cancelled', 'Stopped.')); return; }
          var perTick = total / Math.max(1, pace().backup) * TICK_MS;
          var done = from;
          var stops = outcome === 'stall' || outcome === 'lost';
          var stallAt = stops ? from + (total - from) * Math.max(0.02, Math.min(0.98, Number(set.failAt) || 0.45)) : Infinity;
          var stalledUntil = 0;
          // The parts kept from an earlier try are compared with the Car
          // Thing first, reported as phase 'check' with nothing done.
          var compareMs = kept ? pace().stall : 0, began = Date.now();
          var timer = setInterval(function () {
            if (o.signal && o.signal.aborted) {
              stop();
              gone();   // the device keeps sending: only replugging clears it
              reject(fail('cancelled', 'Stopped.', { replug: true }));
              return;
            }
            if (compareMs && Date.now() - began < compareMs) {
              var c = Math.min(kept - 1, Math.floor((Date.now() - began) / compareMs * kept));
              if (o.onProgress) o.onProgress({ part: c + 1, parts: sizes.length, done: 0, total: total, name: 'part-' + (c + 1), partDone: 0, partTotal: sizes[c], phase: 'check' });
              return;
            }
            if (stalledUntil) {
              if (Date.now() < stalledUntil) return;   // the engine is trying to rouse it
              stalledUntil = 0;
              if (outcome === 'lost') {
                stop();
                gone();   // it would not be roused: hands are needed
                reject(fail('lost', 'The Car Thing stopped answering.', { replug: true, kept: keptNow(), detail: 'A bulk read stalled. Tried: re-synchronise; USB reset.' }));
                return;
              }
              recovered++;
              say('recovered', { times: recovered, how: 're-synchronise; USB reset' });
              if (!careful) { careful = true; say('chunked', {}); }
            }
            // The careful way is slower.
            done = Math.min(total, done + perTick * (careful ? 0.5 : 1));
            if (done >= stallAt) {
              stallAt = Infinity;
              note(done);
              say('stalled', { what: 'bulk read' });
              stalledUntil = Date.now() + pace().stall;
              return;
            }
            note(done);
            var w = at(done);
            if (o.onProgress) {
              o.onProgress({
                part: w.part + 1, parts: sizes.length, done: done, total: total, name: 'part-' + (w.part + 1),
                partDone: done - w.upTo, partTotal: sizes[w.part],
                // Each part is read, then checked: the last fifth of it here.
                phase: (done - w.upTo) / sizes[w.part] > 0.8 ? 'check' : 'read'
              });
            }
            if (done >= total) { stop(); resolve(); }
          }, TICK_MS);
          running = { timer: timer, reject: reject };
        }).then(function () {
          forget();
          if (outcome === 'verify') throw fail('verify', 'Two readings of the Car Thing did not match, so the copy cannot be trusted.', { replug: true });
          if (accepted.indexOf(unit.unit) < 0) accepted.push(unit.unit);
          sessionBackup = true;
          finished[key] = unit.unit;
          keep();
          return { parts: sizes.length, bytes: total, unit: unit.unit, resumed: kept, carried: carried, chunked: careful, recovered: recovered };
        });
      },

      /* For the rehearsal's "choose the folder with its copy": the pretend
         folders that hold a finished backup, and whose each is. */
      folders: function () { return Object.keys(finished).map(function (name) { return { name: name, unit: finished[name] }; }); },

      /* What an unfinished backup in this folder could be carried on from:
         { files, of, bytes, file }, or null when there is nothing. */
      backupProgress: function (folder) {
        var key = folderKey(folder);
        return Promise.resolve(partial && partial.folder === key
          ? { files: partial.kept, of: PART_MB.length, bytes: partial.carried, file: 'part-' + (partial.kept + 1) } : null);
      },

      /* Reads a folder that should hold a finished backup. Whole: it counts
         as a backup on this page from here on. */
      checkBackup: function (folder, o) {
        o = o || {};
        if (running) return Promise.reject(fail('busy', 'The device is already in use.'));
        var key = folderKey(folder);
        var total = PART_MB.reduce(function (a, b) { return a + b; }, 0) * MB;
        return new Promise(function (resolve, reject) {
          var started = Date.now(), ms = Math.max(1, pace().match);
          var timer = setInterval(function () {
            var f = Math.min(1, (Date.now() - started) / ms);
            if (o.onProgress) o.onProgress({ part: Math.max(1, Math.ceil(f * PART_MB.length)), parts: PART_MB.length, done: Math.round(total * f), total: total, phase: 'check' });
            if (f < 1) return;
            stop();
            var unit = finished[key];
            if (!unit) { reject(fail('verify', 'That folder does not hold a complete backup.', { incomplete: true })); return; }
            if (accepted.indexOf(unit) < 0) accepted.push(unit);
            resolve({ parts: PART_MB.length, bytes: total, checksums: 'folder', unit: unit });
          }, TICK_MS);
          running = { timer: timer, reject: reject };
        });
      },

      flash: function (device, o) {
        o = o || {};
        var wrong = mine(device);
        if (wrong) return Promise.reject(wrong);
        // Called plainly with no backup on the page, it still reads the Car
        // Thing and says which kind it is; nothing is written.
        var unit = onCable;
        var outcome = take('flash');
        // Every failure says whether the Car Thing may have been changed:
        // true only if this try wrote, or the note says this one was begun on.
        var begunHere = function () { return unit.state === 'partial' && !!memo && memo.unit === unit.unit; };
        if (outcome === 'refused') {
          return Promise.reject(fail('installer', 'A file the hub should hand out is missing.', { wrote: begunHere() }));
        }
        // A step with nothing to send still takes a moment.
        var sizes = STEPS.map(function (s) { return Math.max(4, s.mb) * MB; });
        var total = sizes.reduce(function (a, b) { return a + b; }, 0);
        function tell(info) { if (o.onProgress) o.onProgress(info); }
        function say(status, more) { try { if (o.onStatus) o.onStatus(status, more || {}); } catch (e) { /* the page's own mistake */ } }
        function at(done) {
          var step = 0, upTo = 0;
          while (step < sizes.length - 1 && upTo + sizes[step] <= done) { upTo += sizes[step]; step++; }
          return { step: step, upTo: upTo };
        }

        // First: is a backup of this very Car Thing at hand?
        var settle;
        if (sessionBackup) settle = Promise.resolve('session');
        else {
          var identity = 256 * MB;
          // The reading that recognises the Car Thing, before the hub is
          // asked anything: step 0 of none, counted in its own bytes.
          settle = run(0, identity, pace().match, false, function (done) {
            tell({ step: 0, steps: 0, label: 'Checking this is the Car Thing that was backed up', done: done, total: identity });
          }).then(function () {
            if (unit.state === 'stock') {
              if (accepted.indexOf(unit.unit) >= 0) return 'backup';
              throw fail('no-backup', 'No backup on this page is of the Car Thing that is plugged in. Back this one up first.', { otherUnit: true, wrote: false });
            }
            // Begun on, and still showing its own layout: it matches its own
            // earlier backup if that has been shown to this page, and
            // nothing else opens the way. A note never authorises a write.
            if (unit.state === 'begun') {
              if (accepted.indexOf(unit.unit) >= 0) return 'backup';
              throw fail('no-backup', 'A flash of this Car Thing was begun from this browser and not finished. Show the backup that was made of it before that flash.', { begun: true, wrote: true });
            }
            // No readable layout on it at all: refused whatever is asked.
            if (unit.state === 'foreign') {
              throw fail('no-backup', 'This Car Thing cannot be placed: its partition table is neither the original one nor the one this hub\u2019s installer writes. scripts/flash-panel.sh can still write it.', { unplaced: true, wrote: false });
            }
            if (o.reflash) return 'reflash';
            throw fail('no-backup', 'This Car Thing no longer holds what a backup could be matched against, which is what a ' +
              'part-finished or earlier flash leaves behind. If its backup is the one this page has, flash it again as a re-flash.', { unmatched: true, wrote: begunHere() });
          });
        }
        return settle.then(function (matched) {
          // An install that stopped on this Car Thing: read back a sample of
          // what was written, and carry on from there if it is in place.
          var from = Promise.resolve(0);
          if (o.resume !== false && memo && unit.state === 'partial') {
            var had = memo.unit === unit.unit && memo.done > 0 ? memo.done : 0;
            say('checking', {});
            // It reads back what it wrote, chunk by chunk, with the ordinary
            // progress moving, and then says what it found in place.
            from = run(0, had || 16 * MB, pace().match / 2, false, function (done) {
              if (!had) return;
              var w = at(done);
              tell({ step: w.step + 1, steps: STEPS.length, label: STEPS[w.step].label,
                done: done, total: total, stepDone: done - w.upTo, stepTotal: sizes[w.step] });
            }).then(function () {
              if (had) say('kept', { bytes: had }); else say('restarting', {});
              return had;
            });
          }
          return from.then(function (start) {
            var changed = unit.state !== 'stock';   // an earlier try had already written to it
            // The first step is announced, and then it fails before a byte
            // has gone across: the hub, or the Car Thing going quiet.
            if (outcome === 'hubfail' || outcome === 'quiet') {
              tell({ step: 1, steps: STEPS.length, label: STEPS[0].label, done: start, total: total, stepDone: 0, stepTotal: sizes[0] });
              if (outcome === 'quiet') gone();
              throw outcome === 'hubfail'
                ? fail('installer', 'A file the hub should hand out could not be fetched.', { wrote: changed })
                : fail('lost', 'The Car Thing stopped answering.', { replug: true, wrote: changed });
            }
            unit.state = 'partial';   // from the first write it is no longer as it was
            memo = { unit: unit.unit, done: start };
            keep();
            var recovered = 0;
            return new Promise(function (resolve, reject) {
              var perTick = total / Math.max(1, pace().flash) * TICK_MS;
              var done = start;
              var stops = outcome === 'stall' || outcome === 'lost';
              var stallAt = stops ? start + (total - start) * Math.max(0.02, Math.min(0.98, Number(set.failAt) || 0.45)) : Infinity;
              var stalledUntil = 0;
              var timer = setInterval(function () {
                if (stalledUntil) {
                  if (Date.now() < stalledUntil) return;   // the engine is trying to rouse it
                  stalledUntil = 0;
                  if (outcome === 'lost') {
                    stop();
                    gone();   // it would not be roused: hands are needed
                    reject(fail('lost', 'The Car Thing stopped answering.', { replug: true, wrote: true, detail: 'A bulk write stalled. Tried: re-synchronise; USB reset.' }));
                    return;
                  }
                  recovered++;
                  say('recovered', { times: recovered, how: 're-synchronise; USB reset' });
                }
                done = Math.min(total, done + perTick);
                memo.done = Math.floor(done / (16 * MB)) * 16 * MB;   // the last chunk it acknowledged
                keep();
                if (done >= stallAt) {
                  stallAt = Infinity;
                  say('stalled', { what: 'bulk write' });
                  stalledUntil = Date.now() + pace().stall;
                  return;
                }
                var w = at(done);
                tell({ step: w.step + 1, steps: STEPS.length, label: STEPS[w.step].label,
                  done: done, total: total, stepDone: done - w.upTo, stepTotal: sizes[w.step] });
                if (done >= total) { stop(); resolve(); }
              }, TICK_MS);
              running = { timer: timer, reject: reject };
            }).then(function () {
              if (outcome === 'verify') throw fail('verify', 'What was written did not match the installer.', { replug: true, wrote: true });
              unit.state = 'homie';
              memo = null;
              keep();
              return { steps: STEPS.length, bytes: total, matched: matched, resumedFrom: start, recovered: recovered,
                readBack: { bytes: total, of: total, environment: true } };
            });
          });
        });
      },

      disconnect: function (device) {
        var was = stop();
        if (was) was.reject(fail('cancelled', 'Stopped.', { replug: true }));
        if (!device || device === current) gone();
        return Promise.resolve();
      }
    };
  };

  /* desktop.html?flasher=pace:quick,backup:lost  ->  { pace: 'quick', backup: 'lost' } */
  function fromAddress() {
    var found = /[?&]flasher=([^&]*)/.exec(location.search);
    var out = {};
    if (!found) return out;
    var text = '';
    try { text = decodeURIComponent(found[1]); } catch (e) { return out; }
    text.split(',').forEach(function (pair) {
      var at = pair.indexOf(':');
      if (at < 1) return;
      var k = pair.slice(0, at), v = pair.slice(at + 1);
      if (k === 'failAt') out[k] = Number(v);
      else if (k === 'sticky' || k === 'twice') out[k] = v === '1' || v === 'true';
      else if (CHOICES[k] && CHOICES[k].some(function (c) { return c[0] === v; })) out[k] = v;
    });
    return out;
  }

  if (/[?&]flasher=/.test(location.search)) H.flasher = H.createMockFlasher(fromAddress());
})(window.Homie = window.Homie || {});
