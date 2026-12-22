/*
 * A pretend USB engine, so the "Add a Car Thing" flow (setup.js) can be
 * walked through with no Car Thing, no cable and no WebUSB. It touches no
 * device and writes no file: it only waits, counts and reports.
 *
 * The real engine is to live in js/flasher.js and has the same shape. This
 * file installs itself as Homie.flasher only when there is no real engine
 * loaded before it, or when the address asks for it (?flasher=mock).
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
 *   .backup(device, { folder, onProgress, signal })
 *                               copies the stock firmware into the folder,
 *                               checks it, and resolves to { parts, bytes }.
 *                               onProgress gets { part, parts, done, total,
 *                               name, phase }: done and total are bytes of
 *                               the whole backup, phase is 'read' or 'check'.
 *                               Aborting signal stops it ('cancelled')
 *   .flash(device, { base, onProgress })
 *                               runs the installer's steps from base.
 *                               onProgress gets { step, steps, label, done,
 *                               total, stepDone, stepTotal }: done and total
 *                               are bytes of the whole install
 *   .disconnect(device)         lets go of the device
 *
 * Failures reject with an Error whose code is 'cancelled', 'lost', 'busy',
 * 'unsupported', 'verify' or 'reconnect' (the real engine has a few more),
 * with replug: true when only unplugging and USB mode again will do, and
 * wrote: true when an install had begun.
 *
 * Only this pretend one has:
 *
 *   .pretend                    true, so the flow can say it is a rehearsal
 *   .options(patch)             change what it acts out; returns the settings
 *   .choices                    the settings and the values each can take,
 *                               with a few words for each, for the flow's
 *                               rehearsal switches
 *
 * What it can act out (the settings):
 *
 *   support   'ok' | 'insecure' | 'no-webusb' | 'real' (really look at this
 *             browser, as the real engine would). Also 'no-files' and
 *             'no-installer': with a real engine the flow finds those two
 *             out for itself, so here they only show their screens
 *   connect   'burn' | 'normal' | 'unknown' | 'cancelled' | 'busy' | 'lost' |
 *             'other' (a different Car Thing from last time, in USB mode)
 *   ids       'no': a device carries no id, so nothing can tell one Car
 *             Thing from another (as the real engine is today). 'yes': each
 *             pretend Car Thing has its own id
 *   twice     true: as with a real Car Thing, the first pick after plugging
 *             in restarts it and rejects with 'reconnect', and the second
 *             pick connects. false: one pick is enough
 *   backup    'ok' | 'lost' (the cable drops part-way) | 'verify' (it
 *             finishes and then fails its check) | 'busy'
 *   flash     'ok' | 'lost' | 'verify' | 'refused' (it will not start, and
 *             says that nothing was written: wrote is false)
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

  /* The parts of a pretend backup, a few gigabytes in all. The number of
     parts and their sizes are invented: nothing should count on them. */
  var PART_MB = [4, 64, 8, 4, 4, 8, 16, 16, 32, 32, 1, 1, 516, 516, 256, 128, 1980];

  /* The installer's steps, in the order its meta.json lists them. */
  var STEPS = [
    { label: 'Getting the Car Thing ready', mb: 0 },
    { label: 'Boot image', mb: 172 },
    { label: 'System image', mb: 2960 },
    { label: 'Settings', mb: 0 },
    { label: 'Saving the settings', mb: 0 }
  ];

  var PACE = {
    quick: { chooser: 300, backup: 4000, flash: 6000 },
    demo: { chooser: 1200, backup: 25000, flash: 40000 },
    real: { chooser: 2500, backup: 480000, flash: 660000 }
  };

  var CHOICES = {
    support: [['ok', 'ready'], ['insecure', 'not a secure address'], ['no-webusb', 'no USB in this browser'],
      ['no-files', 'nowhere to save the copy'], ['no-installer', 'no installer on the hub'], ['real', 'really check this browser']],
    connect: [['burn', 'a Car Thing in USB mode'], ['other', 'a different Car Thing, in USB mode'], ['normal', 'a Car Thing not in USB mode'], ['unknown', 'a device that does not answer'],
      ['cancelled', 'the chooser is closed'], ['busy', 'something else is using it'], ['lost', 'it drops off the cable']],
    backup: [['ok', 'works'], ['lost', 'the cable drops part-way'], ['verify', 'fails its check'], ['busy', 'something else is using it']],
    flash: [['ok', 'works'], ['lost', 'the cable drops part-way'], ['verify', 'fails its check'], ['refused', 'will not start']],
    ids: [['no', 'no, as the real engine today'], ['yes', 'yes']],
    pace: [['quick', 'a few seconds'], ['demo', 'under a minute'], ['real', 'as slow as the real thing']]
  };
  var WORKING = { connect: 'burn', backup: 'ok', flash: 'ok' };

  function fail(code, message, flags) {
    var e = new Error(message);
    e.code = code;
    if (flags) Object.assign(e, flags);
    return e;
  }

  H.createMockFlasher = function (initial) {
    var set = Object.assign({
      support: 'ok', connect: 'burn', backup: 'ok', flash: 'ok',
      pace: 'demo', failAt: 0.45, sticky: false, twice: true, ids: 'no', name: 'GX-CHIP'
    }, initial || {});
    var unit = 1;         // which pretend Car Thing is on the cable
    var current = null;   // the device that is connected
    var restarted = false;   // the pretend Car Thing has been restarted into burn mode
    var running = null;   // { timer, reject } for a backup or an install in progress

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

    /* Counts from 0 to total bytes over ms, calling each(done) as it goes.
       Rejects part-way when the run is set to drop. */
    function run(total, ms, outcome, each, signal, writes) {
      return new Promise(function (resolve, reject) {
        if (signal && signal.aborted) { reject(fail('cancelled', 'Stopped.')); return; }
        var started = Date.now();
        var dropAt = outcome === 'lost' ? Math.max(0.02, Math.min(0.98, Number(set.failAt) || 0.45)) : 2;
        var timer = setInterval(function () {
          var f = Math.min(1, (Date.now() - started) / Math.max(1, ms));
          if (signal && signal.aborted) {
            stop();
            reject(fail('cancelled', 'Stopped.', { replug: true }));
            return;
          }
          if (f >= dropAt) {
            stop();
            current = null;      // it has gone from the cable
            restarted = false;
            reject(fail('lost', 'The Car Thing stopped answering.', writes ? { replug: true, wrote: true } : { replug: true }));
            return;
          }
          each(Math.round(total * f));
          if (f >= 1) { stop(); resolve(); }
        }, TICK_MS);
        running = { timer: timer, reject: reject };
      });
    }
    function mine(device) {
      if (running) return fail('busy', 'The device is already in use.');
      if (!device || device !== current) return fail('lost', 'The device is not connected.');
      return null;
    }

    return {
      pretend: true,
      choices: CHOICES,
      options: function (patch) { return Object.assign(set, patch || {}); },

      supported: function () {
        if (set.support === 'insecure') return { ok: false, reason: 'insecure' };
        if (set.support === 'no-webusb') return { ok: false, reason: 'no-webusb' };
        // Not the engine's to find: the flow checks these two itself, with a
        // real engine. Acted out here so their screens can be seen.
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
            if (outcome === 'other') { unit++; restarted = false; outcome = 'burn'; }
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
            status('ready');
            current = {
              name: outcome === 'unknown' ? 'USB Keyboard' : (outcome === 'normal' ? 'Car Thing' : set.name),
              mode: outcome === 'burn' || outcome === 'normal' ? outcome : 'unknown',
              pretend: true
            };
            if (set.ids === 'yes' && current.mode === 'burn') current.id = 'pretend-car-thing-' + unit;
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
        var sizes = PART_MB.map(function (mb) { return mb * MB; });
        var total = sizes.reduce(function (a, b) { return a + b; }, 0);
        return run(total, pace().backup, outcome, function (done) {
          var part = 0, upTo = 0;
          while (part < sizes.length - 1 && upTo + sizes[part] <= done) { upTo += sizes[part]; part++; }
          if (o.onProgress) {
            o.onProgress({
              part: part + 1, parts: sizes.length, done: done, total: total, name: 'part-' + (part + 1),
              // Each part is read, then checked: the last fifth of it here.
              phase: (done - upTo) / sizes[part] > 0.8 ? 'check' : 'read'
            });
          }
        }, o.signal).then(function () {
          if (outcome === 'verify') throw fail('verify', 'Two readings of the Car Thing did not match, so the copy cannot be trusted.', { replug: true });
          return { parts: sizes.length, bytes: total };
        });
      },

      flash: function (device, o) {
        o = o || {};
        var wrong = mine(device);
        if (wrong) return Promise.reject(wrong);
        var outcome = take('flash');
        if (outcome === 'refused') {
          return Promise.reject(fail('installer', 'A file the hub should hand out is missing.', { wrote: false }));
        }
        // A step with nothing to send still takes a moment.
        var sizes = STEPS.map(function (s) { return Math.max(4, s.mb) * MB; });
        var total = sizes.reduce(function (a, b) { return a + b; }, 0);
        return run(total, pace().flash, outcome, function (done) {
          var step = 0, upTo = 0;
          while (step < sizes.length - 1 && upTo + sizes[step] <= done) { upTo += sizes[step]; step++; }
          if (o.onProgress) {
            o.onProgress({
              step: step + 1, steps: STEPS.length, label: STEPS[step].label,
              done: done, total: total, stepDone: done - upTo, stepTotal: sizes[step]
            });
          }
        }, null, true).then(function () {
          if (outcome === 'verify') throw fail('verify', 'What was written did not match the installer.', { replug: true, wrote: true });
          return { steps: STEPS.length, bytes: total };
        });
      },

      disconnect: function (device) {
        var was = stop();
        if (was) was.reject(fail('cancelled', 'Stopped.', { replug: true }));
        if (!device || device === current) { current = null; restarted = false; }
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

  if (!H.flasher || /[?&]flasher=/.test(location.search)) H.flasher = H.createMockFlasher(fromAddress());
})(window.Homie = window.Homie || {});
