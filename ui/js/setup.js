/*
 * "Add a Car Thing": the guided flow that turns a stock Spotify Car Thing
 * into a Homie panel, from a desktop browser that is looking at the hub.
 *
 *   var setup = H.mountSetup(host, {
 *     flasher: H.flasher,                    // the USB engine (see flasher-mock.js for its shape)
 *     base: '/homie/firmware/installer/',    // where the hub hands out the installer
 *     onClose: function () {}
 *   });
 *   setup.open();   setup.close();   setup.isOpen();   setup.destroy();
 *
 * It covers its host while it is open. One thing to do on each screen:
 *
 *   need      what to have ready
 *   check     can this browser do it (a secure page, WebUSB, somewhere to
 *             save the backup, and an installer on the hub)
 *   usb       put the Car Thing in USB mode: hold buttons 1 and 4 while
 *             plugging it in. A picture shows which
 *   connect   pick it in the browser's own device chooser
 *   backup    copy the stock firmware to a folder on this computer
 *   flash     write Homie onto it
 *   boot      give it power and wait for its first start
 *   pair      pair it with the Bluetooth bridge
 *   done
 *
 * The rule the flow exists to keep: nothing is written to a Car Thing until
 * its own firmware has been copied off it, completely and checked. There is
 * no way to the install screen except through a backup that finished, and no
 * way to skip it. A backup that stops or fails its check stops the flow; the
 * way on is back through USB mode and another backup. (The real engine
 * keeps the same rule on its side: flash() refuses with 'no-backup'.)
 *
 * A backup belongs to the one Car Thing it was read from, and the flow never
 * decides for itself that a copy made earlier is of the device now
 * connected. The engine settles that at the install step, before it writes:
 *   - a copy made over the connection that is still open needs no more proof
 *   - for a device that was reconnected, the engine reads the part of the
 *     Car Thing that tells units apart and looks for it among the copies
 *     made on this page. The screen shows that check happening.
 *   - a different Car Thing, its own software intact ('no-backup' with
 *     otherUnit): nothing is written, and it is sent for its own copy
 *   - a Car Thing with nothing left to match ('no-backup' with unmatched),
 *     which is what an install leaves behind: "cannot tell" is "not the
 *     same", so nothing is written. Only if an install had begun on this
 *     page does the flow ask the person whether this is that Car Thing, and
 *     only on their yes does it install again (reflash). The engine refuses
 *     a re-flash of a Car Thing that still has its own software.
 *
 * A copy can take a long time on a Car Thing whose USB link will not stay
 * up, and the flow is built around what that cost on a real one:
 *   - The engine gets over most stalls by itself and then works more
 *     carefully. The screen says so calmly ('stalled', 'recovered',
 *     'chunked' from the engine's onStatus) and never as a failure.
 *   - When hands are needed ('lost'), the page takes over: its own look, a
 *     sound that repeats, the tab's title, a notification, the plug-in
 *     steps, and one button, "It's plugged back in", that finds the Car
 *     Thing again and carries the copy on with no further press.
 *   - The folder is remembered (in the browser's own storage), so it is
 *     never picked twice, and a copy can be carried on after the page was
 *     reloaded or closed: the first screen offers it.
 *   - 'changed' (a different Car Thing, or the same one after it has
 *     started up normally) has its own screen and no default to starting
 *     over: nothing is thrown away unasked.
 *   - The trouble is counted, and the install screen says what it means.
 * An install survives a stalled link the same way: the engine gets over
 * what it can, and when it cannot, the same loud card asks for the same Car
 * Thing to be plugged back in and the install carries on from where it
 * stopped (the engine first reads back what it wrote). A finished copy and
 * an install that was under way are remembered too, so a reload does not
 * strand a Car Thing that is part-written: the first screen offers to carry
 * on, the engine reads the copy's folder again (checkBackup), and then it
 * goes on. A re-flash is never a way past "this is a different Car Thing".
 *
 * Connecting usually takes two picks in the browser's chooser. A Car Thing
 * fresh into USB mode is restarted by the engine into the mode that can be
 * read and written; the browser forgets a device that restarts, and the
 * engine rejects with 'reconnect'. That is not an error and is never shown
 * as one: it is the middle of one step, under one button whose words change
 * ("Find my Car Thing", "It is restarting", "Pick it once more").
 *
 * This file knows nothing about USB. It only calls the engine and shows
 * what happened. Homie stands beside each screen with a line and an
 * animation for the step and for each way it can turn out (GUIDE below),
 * played by the ordinary sprite player. Animations from the library in
 * ui/anim are used when it is loaded, the basic set otherwise.
 *
 * While a copy or an install is running the whole page changes, so nobody
 * mistakes it for a screen that can be left: an amber band across the top
 * ("COPYING · DO NOT UNPLUG"), a warm dark background, the warning as the
 * largest words on the page, and a moving amber bar along the bottom. It is
 * the same look, in the same colours, as a panel's own screen while it
 * updates itself (firmware/panel/connect.html). The Car Thing's screen is
 * dark all through this, so the browser is the only place the warning can
 * be, and the screen says so. Leaving or reloading the page is asked about,
 * and the tab's title carries the warning too. The wait for the first start
 * afterwards has the same look, with a clock counting up.
 *
 * With the pretend engine the screens say so, and a strip of switches at
 * the bottom chooses what happens next (a dropped cable, a failed check).
 */
(function (H) {
  'use strict';

  var TEAL = '#45e6c8', INK = '#f5f2ff', GOLD = '#ffd76a', DARK = '#10231f';

  var STEPS = [
    { id: 'need', name: 'What you need' },
    { id: 'check', name: 'Check this browser' },
    { id: 'usb', name: 'USB mode' },
    { id: 'connect', name: 'Connect' },
    { id: 'backup', name: 'Back up' },
    { id: 'flash', name: 'Install Homie' },
    { id: 'boot', name: 'First start' },
    { id: 'pair', name: 'Pair it' },
    { id: 'done', name: 'Done' }
  ];

  /*
   * What Homie says and does. One row per moment.
   *   line   what he says
   *   loop   the animation he keeps doing: a library id and the basic one to
   *          fall back on
   *   once   an animation played once first (the same pair)
   */
  var GUIDE = {
    need: { line: "Let's turn a Car Thing into a Homie panel. Here's what to have ready.", once: ['react/tuned-welcome-sign', 'greet'], loop: ['idle/stand', 'idle'] },
    checking: { line: 'Having a look at this browser\u2026', loop: ['idle/magnifier', 'think'] },
    checkOk: { line: 'This browser can do it.', once: ['react/added-thumbs-up', 'cheer'], loop: ['idle/stand', 'idle'] },
    checkBad: { line: "Not from here. It's a quick fix, though.", once: ['oops', 'oops'], loop: ['idle/ponder', 'idle'] },
    usb: { line: 'Hold 1 and 4, then plug it in. The screen stays dark.', loop: ['idle/torch', 'idle'] },
    usbAgain: { line: 'Same again: hold 1 and 4, then plug it in.', loop: ['idle/torch', 'idle'] },
    connect: { line: 'One button. The browser asks you to pick it twice.', loop: ['idle/binoculars', 'listen'] },
    choosing: { line: "Pick it in the browser's list\u2026", loop: ['idle/binoculars', 'listen'] },
    driver: { line: 'Windows needs a driver for it first. Once per computer, then never again.', loop: ['idle/loose-bolt', 'think'] },
    driverNeeded: { line: "Windows wouldn't let the browser open it. That is usually the driver.", once: ['oops', 'oops'], loop: ['idle/loose-bolt', 'think'] },
    restarting: { line: 'It is restarting. About ten seconds. Nothing to do.', loop: ['idle/check-watch', 'warm'] },
    again: { line: 'It has restarted, ready for us. Pick it once more.', loop: ['idle/binoculars', 'listen'] },
    found: { line: 'Found it. Hello, Car Thing.', once: ['react/tuned-handshake', 'greet'], loop: ['idle/stand', 'idle'] },
    notChosen: { line: 'Nothing was picked. No harm done.', loop: ['idle/ponder', 'idle'] },
    wrongMode: { line: "It's awake, not in USB mode. Unplug it and hold 1 and 4.", once: ['oops', 'oops'], loop: ['idle/ponder', 'idle'] },
    wrongThing: { line: "That's not a Car Thing in USB mode.", once: ['oops', 'oops'], loop: ['idle/ponder', 'idle'] },
    inUse: { line: 'Something else has hold of it.', once: ['oops', 'oops'], loop: ['idle/ponder', 'idle'] },
    dropped: { line: 'It dropped off the cable.', once: ['oops', 'oops'], loop: ['idle/ponder', 'idle'] },
    backup: { line: 'First a copy of what is on it now. It is the only way back.', loop: ['idle/notebook', 'idle'] },
    // Thinking, as he does on a panel that is updating itself.
    backingUp: { line: "Copying it over. Don't unplug it.", loop: ['think', 'think'] },
    backupSlow: { line: "Still copying. This is the slow part. Don't unplug it.", loop: ['think', 'think'] },
    // The engine is dealing with it: calm, and nothing to do.
    backupStall: { line: "A hiccup on the cable. I'm trying again. Nothing for you to do.", loop: ['idle/lost-signal', 'think'] },
    backupCareful: { line: "Going carefully now. Slower, but every piece is checked. Don't unplug it.", loop: ['think', 'think'] },
    // Hands are needed.
    replug: { line: 'I need a hand. Plug it back in, holding 1 and 4. What I copied is safe.', once: ['oops', 'oops'], loop: ['idle/wave-hello', 'greet'] },
    replugAgain: { line: 'Again. Try another cable or another socket this time. Nothing is lost.', once: ['oops', 'oops'], loop: ['idle/wave-hello', 'greet'] },
    pickUp: { line: 'We started a copy earlier. I kept what it had saved.', loop: ['idle/notebook', 'idle'] },
    swap: { line: 'Plug in the one I was copying, the same way as before.', loop: ['idle/torch', 'idle'] },
    changed: { line: "This isn't the one I was copying, or it has started up since. I touched nothing.", once: ['oops', 'oops'], loop: ['idle/ponder', 'idle'] },
    flashStall: { line: "A hiccup on the cable. I'm trying again. Don't unplug it.", loop: ['idle/lost-signal', 'think'] },
    flashReplug: { line: 'I need a hand. Plug the same one back in, holding 1 and 4. I carry on from where I stopped.', once: ['oops', 'oops'], loop: ['idle/wave-hello', 'greet'] },
    flashPickUp: { line: 'We were part-way through an install. Plug that Car Thing back in.', loop: ['idle/notebook', 'idle'] },
    copyReady: { line: 'There is a finished copy from earlier. Plug that Car Thing in and we carry on.', loop: ['idle/notebook', 'idle'] },
    noCopy: { line: "That folder isn't a whole copy any more, so I'm leaving the Car Thing alone.", once: ['oops', 'oops'], loop: ['idle/ponder', 'idle'] },
    checkingCopy: { line: 'Reading the copy we made, to be sure it is all there.', loop: ['idle/magnifier', 'think'] },
    flashShaky: { line: 'The cable dropped during the copy. I would sort that out before installing.', loop: ['idle/ponder', 'idle'] },
    backupDone: { line: 'Every part copied and checked. Keep that folder.', once: ['react/boost-trophy', 'cheer'], loop: ['idle/stand', 'idle'] },
    backupFailed: { line: "The copy didn't finish. Nothing on the Car Thing has changed.", once: ['oops', 'oops'], loop: ['idle/ponder', 'idle'] },
    backupStopped: { line: 'Stopped. Nothing on the Car Thing has changed.', loop: ['idle/ponder', 'idle'] },
    flash: { line: 'The copy is safe. Ready to install when you are.', loop: ['idle/stand', 'warm'] },
    flashCheck: { line: "First I'll check it is the one we copied. Then I install.", loop: ['idle/magnifier', 'think'] },
    askSame: { line: "I can't tell which Car Thing this is any more. Is it the one we were just installing on?", loop: ['idle/ponder', 'think'] },
    cannotTell: { line: "I can't match this one to a copy, so I'm leaving it alone.", once: ['oops', 'oops'], loop: ['idle/ponder', 'idle'] },
    otherOne: { line: "That's a different Car Thing. It gets its own copy first.", loop: ['idle/notebook', 'idle'] },
    carryOn: { line: "Same one, back again. I kept the parts I'd already checked.", once: ['react/tuned-handshake', 'greet'], loop: ['idle/stand', 'idle'] },
    flashing: { line: "Installing. Don't unplug it, and keep this page open.", loop: ['think', 'think'] },
    flashSlow: { line: "Still installing. The big part takes a while. Don't unplug it.", loop: ['think', 'think'] },
    flashFailed: { line: 'It stopped part-way. Your copy is safe, and we can go again.', once: ['oops', 'oops'], loop: ['idle/ponder', 'idle'] },
    gone: { line: "There's nothing on this one I can copy. If an install on it stopped, I can still finish it.", loop: ['idle/magnifier', 'think'] },
    stuck: { line: "I can't tell what is on this one, so I'm not writing to it.", once: ['oops', 'oops'], loop: ['idle/ponder', 'idle'] },
    flashUnsure: { line: 'It stopped before I saw anything being written. Your copy is safe.', once: ['oops', 'oops'], loop: ['idle/ponder', 'idle'] },
    flashHeld: { line: "It couldn't carry on this time. Your copy is safe, and what was written is still there.", once: ['oops', 'oops'], loop: ['idle/ponder', 'idle'] },
    flashNotStarted: { line: "It didn't start, so nothing was written. Your copy is safe.", once: ['oops', 'oops'], loop: ['idle/ponder', 'idle'] },
    installed: { line: "Homie is on it. It's safe to unplug from the computer now.", once: ['react/added-confetti', 'cheer'], loop: ['idle/stand', 'idle'] },
    boot: { line: "It's starting for the first time. Leave it plugged in. I'll wait with you.", loop: ['idle/check-watch', 'warm'] },
    bootHelp: { line: 'Give it a little longer. First starts are slow.', loop: ['idle/check-watch', 'warm'] },
    pair: { line: 'On its screen I am cupping an ear. Pair it from a phone.', loop: ['listen', 'listen'] },
    pairHelp: { line: 'Check tethering is on, then choose it again on the phone.', loop: ['listen', 'listen'] },
    done: { line: 'A new panel. Welcome to the house.', once: ['react/boost-trophy', 'cheer'], loop: ['dance', 'dance'] }
  };

  var GB = 1024 * 1024 * 1024, MB = 1024 * 1024;
  var SLOW_MS = 150000;   // a run this long gets Homie's second line

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function clear(node) { while (node.firstChild) node.removeChild(node.firstChild); }
  function setText(node, text) { if (node.textContent !== text) node.textContent = text; }

  /* "3.5 GB", "172 MB" */
  function size(bytes) {
    if (!(bytes > 0)) return '0 MB';
    if (bytes >= GB) return (Math.round(bytes / GB * 10) / 10) + ' GB';
    return Math.max(1, Math.round(bytes / MB)) + ' MB';
  }
  function timeLeft(seconds) {
    if (seconds == null || !isFinite(seconds)) return '';
    if (seconds < 45) return 'less than a minute left';
    if (seconds < 100) return 'about a minute left';
    return 'about ' + Math.round(seconds / 60) + ' minutes left';
  }
  /* Works out how long is left from how fast the bytes are arriving. */
  function createMeter() {
    var startedAt = 0, lastAt = 0, lastDone = 0, rate = 0;
    return {
      feed: function (done, total) {
        var now = Date.now();
        if (!startedAt || done < lastDone) { startedAt = lastAt = now; lastDone = done; rate = 0; }
        var dt = (now - lastAt) / 1000;
        if (dt >= 0.5) {
          var inst = (done - lastDone) / dt;
          rate = rate ? rate * 0.75 + inst * 0.25 : inst;
          lastAt = now;
          lastDone = done;
        }
        // No guess until there is a few seconds of speed to go on.
        var left = rate > 0 && now - startedAt > 3000 && total > done ? (total - done) / rate : null;
        return { fraction: total > 0 ? Math.max(0, Math.min(1, done / total)) : 0, left: left };
      }
    };
  }
  /* How far along, 0 to 1, with no guess at the time left. */
  function createMeterOnce(done, total) { return total > 0 ? Math.max(0, Math.min(1, (done || 0) / total)) : 0; }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  /* "once", "twice", "3 times" */
  function times(n) { return n === 1 ? 'once' : (n === 2 ? 'twice' : n + ' times'); }
  /* A fresh folder name for each backup: one folder per Car Thing. */
  function backupName() {
    var d = new Date();
    return 'car-thing-backup-' + d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) +
      '-' + pad(d.getHours()) + pad(d.getMinutes()) + pad(d.getSeconds());
  }

  /* Where the folder of a copy that has not finished is remembered, so it
     is never picked twice and a copy can be carried on after the page was
     reloaded. A real folder handle can be kept in IndexedDB and nowhere
     else; the pretend one is only a name. Every call resolves, whatever
     the browser allows: with nothing remembered, the flow works as before. */
  function createMemory(pretend) {
    var KEY = 'homie.setup.unfinished';
    if (pretend) {
      return {
        save: function (rec) {
          try {
            window.sessionStorage.setItem(KEY, JSON.stringify(Object.assign({}, rec, { handle: null, name: rec.handle.name })));
          } catch (e) { /* this page load only, then */ }
          return Promise.resolve();
        },
        load: function () {
          var r = null;
          try { r = JSON.parse(window.sessionStorage.getItem(KEY) || 'null'); } catch (e) { r = null; }
          return Promise.resolve(r && r.name ? Object.assign({}, r, { handle: { pretend: true, name: r.name } }) : null);
        },
        clear: function () { try { window.sessionStorage.removeItem(KEY); } catch (e) { /* nothing there */ } return Promise.resolve(); }
      };
    }
    function store(mode, work) {
      return new Promise(function (resolve) {
        try {
          var open = window.indexedDB.open('homie-setup', 1);
          open.onupgradeneeded = function () { open.result.createObjectStore('kept'); };
          open.onerror = function () { resolve(null); };
          open.onsuccess = function () {
            var db = open.result;
            try {
              var tx = db.transaction('kept', mode);
              var req = work(tx.objectStore('kept'));
              tx.oncomplete = function () { db.close(); resolve(req && req.result !== undefined ? req.result : null); };
              tx.onerror = tx.onabort = function () { db.close(); resolve(null); };
            } catch (e) { db.close(); resolve(null); }
          };
        } catch (e) { resolve(null); }
      });
    }
    return {
      save: function (rec) { return store('readwrite', function (os) { return os.put(rec, KEY); }); },
      load: function () { return store('readonly', function (os) { return os.get(KEY); }).then(function (r) { return r && r.handle ? r : null; }); },
      clear: function () { return store('readwrite', function (os) { return os.delete(KEY); }); }
    };
  }

  H.setupMemory = createMemory;   // for tests

  /* Is the installer where the hub should hand it out? done({ ok, name,
     version }). The engine fetches it again when it installs; this is so a
     missing installer is found before the backup, not after. */
  H.installerInfo = function (base, done) {
    var finished = false;
    function finish(info) { if (!finished) { finished = true; done(info); } }
    try {
      var xhr = new XMLHttpRequest();
      xhr.open('GET', base + 'meta.json', true);
      xhr.timeout = 8000;
      xhr.onload = function () {
        var meta = null;
        try { meta = JSON.parse(xhr.responseText); } catch (e) { /* not an installer */ }
        var good = xhr.status === 200 && !!meta && Array.isArray(meta.steps) && meta.steps.length > 0;
        finish({ ok: good, name: good && meta.name ? String(meta.name) : '', version: good && meta.version ? String(meta.version) : '' });
      };
      xhr.onerror = xhr.ontimeout = xhr.onabort = function () { finish({ ok: false, name: '', version: '' }); };
      xhr.send();
    } catch (e) { finish({ ok: false, name: '', version: '' }); }
  };

  H.mountSetup = function (host, opts) {
    opts = Object.assign({ base: '/homie/firmware/installer/' }, opts || {});
    var S = H.sprites;
    var flasher = opts.flasher || H.flasher;
    var pretend = !!(flasher && flasher.pretend);

    var st;               // where the flow is (see fresh())
    var isOpen = false;
    var players = [];     // extra sprite players made by a screen (the panel picture)
    var guideTimer = null, slowTimer = null;
    var wake = null;      // a screen wake lock while a long run is going
    var progress = null;  // the elements of the progress bar on screen: { fill, line, sub }
    var stopper = null;   // an AbortController for the backup that is running
    var statusLine = null;   // where the engine's connecting status is shown
    var ticker = null;    // counts the wait for the first start, once a second
    var titleTimer = null, titleWas = '';   // the tab's title while a copy or an install runs
    var primary = null;   // the screen's main button
    var memory = createMemory(pretend);   // the folder of a copy that has not finished
    var joinUi = null;    // the one connecting button on screen, and its rows: { button, rows, status, first }
    var copyUi = null;    // the line under the progress bar that says how the copy is going
    var installUi = null; // the same for an install
    var audio = null, chimeTimer = null, called = null;   // the sound, its repeat, and the notification that is up

    /* Windows will not let a browser open the Car Thing until the WinUSB
       driver is set for it; nothing else needs this. The rehearsal can be
       told which it is on (the pretend engine's os setting). */
    var WIN_KEY = 'homie.setup.winusb';
    function onWindows() {
      if (pretend && flasher.options) {
        var os = flasher.options().os;
        if (os === 'windows') return true;
        if (os === 'other') return false;
      }
      try {
        var data = navigator.userAgentData;
        if (data && data.platform) return /^win/i.test(data.platform);
        return /^win/i.test(navigator.platform || '');
      } catch (e) { return false; }
    }
    /* Done once per computer: remembered, so it is not asked for again. A
       rehearsal sets no driver, so what is said in one is kept for that
       page load only and never where the real flow looks. */
    var rehearsedDriver = false;
    function driverDone() {
      if (pretend) return rehearsedDriver;
      try { return window.localStorage.getItem(WIN_KEY) === 'done'; } catch (e) { return false; }
    }
    function markDriver() {
      if (pretend) { rehearsedDriver = true; return; }
      try { window.localStorage.setItem(WIN_KEY, 'done'); } catch (e) { /* asked again next time, then */ }
    }

    function fresh() {
      return {
        step: 'need',
        phase: '',        // where in the step: each screen has its own
        reason: '',       // why the last thing did not work: an error code, or a word of the flow's own
        detail: '',       // the engine's own words about it, when it had any
        device: null,     // the connected device, from the engine
        backup: null,     // the copy finished in this run: { parts, bytes, where, unit, resumed, tried }.
                          // tried: an install has begun writing since it was made
        session: false,   // that copy was made over the connection that is open now
        earlier: null,    // the engine said the Car Thing on the cable now is not the one this copy is of: { where }
        others: [],       // folders of copies made on this page that were set aside that way, to keep naming them
        resume: null,     // a copy the cable dropped out of: { handle, where }
        where: '',        // the folder the current backup is going to
        installer: null,  // { name, version } once the hub's installer has been seen
        busy: '',         // 'backup' | 'flash' while one is running
        stopping: false,  // the person pressed Stop during a backup
        wrote: false,     // an install that failed had begun writing: the engine said so, or this page saw it
        untouched: false, // it failed, and it is known that nothing was written
        join: '',         // connecting: '' | 'choosing' (the browser's list is open) | 'restarting' | 'again'
        picks: 0,         // how many times it has been picked in this go at connecting
        joinError: null,  // what went wrong finding it again on the plug-it-back-in card: { code, detail }
        plugs: 0,         // how many times this flow has had the Car Thing plugged in holding the buttons
        losts: 0,         // times this copy needed the Car Thing plugged in again
        recovered: 0,     // stalls the engine got over by itself during this copy
        kept: null,       // what the try that is running carried over: { files, bytes }
        saved: null,      // how far the copy has got: { files, parts, into, bytes }
        careful: false,   // the copy is in its slower, piece-by-piece way
        stalled: false,   // the link has stopped and the engine is trying to rouse it
        unfinished: null, // what was under way when this page was last loaded: { kind: 'copy' | 'ready' | 'install', handle, where, ... }
        restore: null,    // the same, once the person has said to carry on with a finished copy or an install
        flashLosts: 0,    // times this install needed the Car Thing plugged in again
        flashRecovered: 0,   // stalls the engine got over by itself during this install
        flashKept: null,  // what the try that is running found in place: { bytes } or { restart: true }
        flashChecking: false,   // it is reading back what an earlier try wrote
        retryReflash: false,    // the try that could not start was a re-flash: the next one is too
        flashSaved: null, // how far the install has got: { done, total }
        fromStart: false, // the next install writes everything again (after a finished one that would not start)
        quiet: false,     // the person silenced the sound
        status: '',       // what the engine says it is doing while connecting
        bootAt: 0,        // when the wait for the first start began
        added: 0          // how many have been finished since the flow opened
      };
    }
    st = fresh();

    /* ---------------------------------------------------------------- */
    /* Build                                                             */
    /* ---------------------------------------------------------------- */
    var root = el('div', 'hw');
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-label', 'Add a Car Thing');

    var top = el('header', 'hw-top');
    var topTitle = el('div', 'hw-brand');
    topTitle.appendChild(S.icon('plus', TEAL, 3));
    topTitle.appendChild(el('b', null, 'Add a Car Thing'));
    var badge = el('div', 'hw-badge', 'Rehearsal: no Car Thing is touched and nothing is saved');
    badge.hidden = !pretend;
    var closeBtn = el('button', 'hw-close');
    closeBtn.type = 'button';
    closeBtn.appendChild(document.createTextNode('Back to the music '));
    closeBtn.appendChild(el('kbd', 'hd-key', 'Esc'));
    // While something must not be interrupted, the top of the page is this.
    var band = el('div', 'hw-band');
    band.setAttribute('role', 'alert');
    top.appendChild(topTitle); top.appendChild(band); top.appendChild(badge); top.appendChild(closeBtn);
    var working = el('div', 'hw-working');
    working.appendChild(el('i'));

    var side = el('aside', 'hw-side');
    var list = el('ol', 'hw-steps');
    var items = STEPS.map(function (s, i) {
      var li = el('li');
      li.appendChild(el('i', null, String(i + 1)));
      li.appendChild(el('span', null, s.name));
      list.appendChild(li);
      return li;
    });
    var corner = el('div', 'hw-homie');
    var say = el('div', 'hw-say');
    var bubble = el('div', 'hw-bubble');
    bubble.setAttribute('aria-live', 'polite');
    say.appendChild(bubble);
    var canvas = el('canvas');
    corner.appendChild(say); corner.appendChild(canvas);
    side.appendChild(list); side.appendChild(corner);

    var main = el('main', 'hw-main');
    var card = el('div', 'hw-card');
    main.appendChild(card);

    // The pretend engine's switches: what happens next.
    var rehearse = el('footer', 'hw-rehearse');
    rehearse.hidden = !pretend;
    if (pretend && flasher.choices && flasher.options) {
      rehearse.appendChild(el('b', null, 'Rehearsal'));
      rehearse.appendChild(el('span', null, 'Choose what happens next:'));
      var NAMES = { support: 'Browser check', os: 'This computer is', connect: 'Plugged in next', backup: 'The copy', flash: 'The install', pace: 'Each takes' };
      Object.keys(NAMES).forEach(function (k) {
        if (!flasher.choices[k]) return;
        var label = el('label');
        label.appendChild(document.createTextNode(NAMES[k] + ' '));
        var pick = el('select');
        pick.setAttribute('data-option', k);
        flasher.choices[k].forEach(function (c) {
          var o = el('option', null, c[1]);
          o.value = c[0];
          pick.appendChild(o);
        });
        pick.addEventListener('change', function () {
          var patch = {};
          patch[k] = pick.value;
          flasher.options(patch);
          if (k === 'os' && isOpen && !st.busy) render();   // the Windows-only words come and go
        });
        label.appendChild(pick);
        rehearse.appendChild(label);
      });
    }
    /* A setting that went wrong once has been put back by the engine. */
    function syncRehearsal() {
      if (!pretend || !flasher.options) return;
      var now = flasher.options();
      var picks = rehearse.querySelectorAll('select');
      for (var i = 0; i < picks.length; i++) {
        var v = now[picks[i].getAttribute('data-option')];
        if (v != null && picks[i].value !== v) picks[i].value = v;
      }
    }

    [top, side, main, working, rehearse].forEach(function (n) { root.appendChild(n); });
    root.hidden = true;
    host.appendChild(root);

    /* ---- Homie ------------------------------------------------------------- */
    var player = null;
    try { player = S.create(canvas, { character: H.characters.defaultId, scale: 4 }); } catch (e) { /* the words are enough */ }
    function known(name) { return !!(name && S.ANIMS && S.ANIMS[name]); }
    function pick(pair) { return pair ? (known(pair[0]) ? pair[0] : pair[1]) : 'idle'; }
    var guideKey = '';
    function guide(key) {
      var g = GUIDE[key];
      if (!g) return;
      setText(bubble, g.line);
      if (guideKey === key || !player) { guideKey = key; return; }
      guideKey = key;
      clearTimeout(guideTimer);
      var loop = pick(g.loop);
      var first = g.once && !S.motion.reduced() ? pick(g.once) : '';
      try {
        if (first) {
          player.play(first, { once: true });
          guideTimer = setTimeout(function () { try { player.play(loop); } catch (e) { /* stays as he is */ } }, S.durationMs(first) || 1500);
        } else player.play(loop);
      } catch (e) {
        try { player.play('idle'); } catch (x) { /* a still Homie is still Homie */ }
      }
    }

    /* ---------------------------------------------------------------- */
    /* Small pieces the screens share                                    */
    /* ---------------------------------------------------------------- */
    function button(text, onPress, kind) {
      var b = el('button', 'hw-btn' + (kind ? ' is-' + kind : ''), text);
      b.type = 'button';
      b.addEventListener('click', onPress);
      return b;
    }
    function para(text, cls) {
      if (!Array.isArray(text)) return el('p', cls || null, text);
      var p = el('p', cls || null);
      text.forEach(function (part) { p.appendChild(typeof part === 'string' ? document.createTextNode(part) : part); });
      return p;
    }
    /* A copy made earlier in this run turned out to be of another Car Thing. */
    function keepEarlier() {
      var folders = st.others.slice();
      if (st.earlier && st.earlier.where && folders.indexOf(st.earlier.where) < 0) folders.push(st.earlier.where);
      return folders.map(function (where) { return notice('Keep this earlier folder too: ' + where + '. It is a copy of a Car Thing, made on this page.'); });
    }
    /* Said on both running screens: there is nothing on the Car Thing to look at. */
    function darkScreen() {
      return notice('The Car Thing\u2019s own screen stays dark while this happens. That is normal. This page is the only place that shows how it is going.');
    }
    /* What the engine says is on the Car Thing it has just refused:
         'stock'     its own software, as it left the factory. Said only when
                     the engine saw that
         'ours'      this installer's layout: an install was begun on it, or
                     finished
         'unplaced'  neither its own layout nor this installer's (no
                     table, a damaged one, other firmware, another build):
                     the browser has no way on for it. From backup() it can
                     also mean only that the hub could not be asked
         ''          it did not say
       The screens say what is on a Car Thing only from this. */
    function unitSays(err) {
      if (!err) return '';
      if (err.otherUnit === true) return 'stock';
      // unmatched: flash() found no Car Thing's own software where it is
      // kept. begun: backup() knows this browser began an install on it.
      if (err.unmatched === true || err.begun === true) return 'ours';
      if (err.unplaced === true) return 'unplaced';
      return '';
    }
    /* The way out for a Car Thing the browser will not write to. */
    function manualWay() {
      return para(['The manual installer can still do it. It is ', el('code', null, 'scripts/flash-panel.sh'), ' in Homie\u2019s repository, run from a terminal on a Mac with the Car Thing plugged in, and Homie\u2019s setup guide describes it under \u201cPrepare a Car Thing\u201d. It writes without looking at what is on the Car Thing first, so be sure it is the right one.']);
    }
    /* After an install that did not get going. "Nothing was written" is
       said only when that is known. */
    function unwritten() {
      return st.untouched ? 'Nothing was written to the Car Thing.'
        : 'Homie did not see anything being written to the Car Thing. If it does not start up as usual afterwards, install again: the copy of its own software is safe.';
    }
    /* For anyone plugging it in a second time. */
    function bandTip() {
      return notice('Tip: a rubber band or a clothes peg over buttons 1 and 4 holds them down for you. Then it cannot start up normally by mistake, and both hands are free for the cable.');
    }
    /* How to plug it in, in order. The same words wherever it is asked for. */
    function plugSteps(first) {
      return steps([
        first,
        ['Press and hold buttons ', strong('1'), ' and ', strong('4'), ': the two outer ones of the four long buttons on top. Hold them ', strong('before'), ' the cable goes in.'],
        'Still holding them, plug the cable into the back of the Car Thing, with the other end in this computer.',
        'Count to three, then let go.'
      ]);
    }
    function darkRule() {
      return notice('The screen must stay dark. That is how you know it worked. If the screen lights up, it has started up normally: unplug it and do it again.');
    }
    function steps(lines) {
      var ol = el('ol', 'hw-list');
      lines.forEach(function (line) {
        var li = el('li');
        (Array.isArray(line) ? line : [line]).forEach(function (part) {
          li.appendChild(typeof part === 'string' ? document.createTextNode(part) : part);
        });
        ol.appendChild(li);
      });
      return ol;
    }
    function strong(text) { return el('b', null, text); }
    function notice(text, kind) { return el('div', 'hw-note' + (kind ? ' is-' + kind : ''), text); }
    /* An address to copy by hand or with the button. */
    function address(text) {
      var box = el('div', 'hw-address');
      var code = el('code', null, text);
      box.appendChild(code);
      if (navigator.clipboard && navigator.clipboard.writeText) {
        var copy = button('Copy', function () {
          navigator.clipboard.writeText(text).then(function () {
            copy.textContent = 'Copied';
            setTimeout(function () { copy.textContent = 'Copy'; }, 1500);
          }, function () { /* they can still select it */ });
        }, 'small');
        box.appendChild(copy);
      }
      return box;
    }
    function progressBar() {
      var box = el('div', 'hw-progress');
      var bar = el('div', 'hw-bar'), fill = el('i');
      bar.appendChild(fill);
      var line = el('div', 'hw-progress-line');
      var sub = el('div', 'hw-progress-sub');
      box.appendChild(line); box.appendChild(bar); box.appendChild(sub);
      progress = { fill: fill, line: line, sub: sub };
      return box;
    }
    /* Under the bar: the two ways a copy goes (fast, then careful), and a
       line about how it is going. Painted by paintCopy(). */
    function copyStatus() {
      var box = el('div', 'hw-copy');
      var ways = el('div', 'hw-copy-ways');
      var fast = el('span', null, 'Fast'), careful = el('span', null, 'Careful');
      ways.appendChild(fast);
      ways.appendChild(el('i', null, '\u2192'));
      ways.appendChild(careful);
      var line = el('div', 'hw-copy-line');
      line.setAttribute('role', 'status');
      var notes = el('div', 'hw-copy-notes');
      box.appendChild(ways); box.appendChild(line); box.appendChild(notes);
      copyUi = { box: box, fast: fast, careful: careful, line: line, notes: notes };
      paintCopy();
      return box;
    }
    function showProgress(fraction, line, sub) {
      if (!progress) return;
      progress.fill.style.width = (Math.round(fraction * 1000) / 10) + '%';
      setText(progress.line, line);
      setText(progress.sub, sub);
    }

    /* The Car Thing from the front, with its buttons along the top. lit says
       which of the four to mark; screen is 'dark' or 'pair'. */
    function thing(lit, screen) {
      var box = el('div', 'hw-thing');
      var topRow = el('div', 'hw-thing-top');
      [1, 2, 3, 4].forEach(function (n) {
        var b = el('i', lit.indexOf(n) >= 0 ? 'is-held' : '', String(n));
        if (lit.indexOf(n) >= 0) b.appendChild(el('em', null, 'hold'));
        topRow.appendChild(b);
      });
      topRow.appendChild(el('i', 'is-small'));
      var body = el('div', 'hw-thing-body');
      var scr = el('div', 'hw-thing-screen is-' + screen);
      if (screen === 'pair') {
        var c = el('canvas');
        scr.appendChild(c);
        var words = el('div');
        words.appendChild(el('b', null, 'Pair this panel'));
        words.appendChild(el('span', null, 'Homie Panel'));
        scr.appendChild(words);
        try {
          var p = S.create(c, { character: H.characters.defaultId, scale: 2 });
          p.play('listen');
          players.push(p);
        } catch (e) { /* the words are enough */ }
      } else scr.appendChild(el('span', null, 'stays dark'));
      var knob = el('div', 'hw-thing-knob');
      body.appendChild(scr); body.appendChild(knob);
      box.appendChild(topRow); box.appendChild(body);
      if (screen === 'dark') {
        var cable = el('div', 'hw-thing-cable');
        cable.appendChild(el('span', null, 'USB-C cable, into the back'));
        box.appendChild(cable);
      }
      box.setAttribute('role', 'img');
      box.setAttribute('aria-label', screen === 'pair'
        ? 'The Car Thing showing Pair this panel, with Homie cupping an ear'
        : 'The Car Thing from the front. Four long buttons on top, numbered 1 to 4 from the left. The outer two, 1 and 4, are held down.');
      return box;
    }

    /* ---------------------------------------------------------------- */
    /* Moving about                                                      */
    /* ---------------------------------------------------------------- */
    function go(step, phase, reason, detail) {
      st.step = step;
      st.phase = phase || '';
      st.reason = reason || '';
      st.detail = detail || '';
      render();
    }
    function forgetDevice() {
      var d = st.device;
      st.device = null;
      st.session = false;
      if (d && flasher) { try { flasher.disconnect(d); } catch (e) { /* it has gone anyway */ } }
    }
    /* Back to USB mode because something stopped. The backup, if one was
       finished, still stands. */
    function backToUsb(reason, detail) {
      forgetDevice();
      go('usb', '', reason, detail);
    }
    function startOver() {
      forgetDevice();
      var added = st.added, installer = st.installer;
      st = fresh();
      st.added = added;
      st.installer = installer;
      go(added ? 'usb' : 'need');
    }
    function setBusy(what) {
      st.busy = what || '';
      closeBtn.disabled = !!st.busy;
      closeBtn.title = st.busy === 'flash' ? 'Not while Homie is being installed'
        : (st.busy === 'backup' ? 'Stop the copy first' : '');
      clearTimeout(slowTimer);
      // The tab says so too, for anyone who has gone to another tab.
      holdTitle(st.busy ? 'DO NOT UNPLUG \u00b7 ' + (st.busy === 'backup' ? 'copying' : 'installing') : '');
      if (st.busy) {
        // Keep the computer's screen on: a sleeping computer drops the cable.
        try {
          if (navigator.wakeLock && navigator.wakeLock.request) {
            navigator.wakeLock.request('screen').then(function (lock) {
              if (st.busy) wake = lock; else lock.release();
            }, function () { /* not allowed: the words on screen ask instead */ });
          }
        } catch (e) { /* no wake lock here */ }
        var slowKey = what === 'backup' ? 'backupSlow' : 'flashSlow';
        slowTimer = setTimeout(function () { if (st.busy === what) guide(slowKey); }, SLOW_MS);
      } else if (wake) {
        try { wake.release(); } catch (e) { /* already let go */ }
        wake = null;
      }
    }
    /* The tab's title while the page has something to say to somebody who
       is looking at another tab. The page's own title changes with the song,
       so it is put back each second. '' lets go. */
    var titleNow = '';
    function holdTitle(text) {
      clearInterval(titleTimer);
      if (text) {
        if (!titleWas) titleWas = document.title;
        var hold = function () {
          if (document.title === text) return;
          if (document.title !== titleNow) titleWas = document.title;
          document.title = text;
        };
        hold();
        titleNow = text;
        titleTimer = setInterval(hold, 1000);
      } else if (titleWas) {
        document.title = titleWas;
        titleWas = '';
        titleNow = '';
      }
    }
    /* A few notes, made here so there is no sound file to fetch. 'call' is
       for "come back, hands are needed"; 'done' is for "it has finished". */
    function chime(kind) {
      if (st.quiet) return;
      try {
        var Audio = window.AudioContext || window.webkitAudioContext;
        if (!Audio) return;
        audio = audio || new Audio();
        if (audio.state === 'suspended' && audio.resume) audio.resume();
        var t = audio.currentTime + 0.02;
        var notes = kind === 'done' ? [[523, 0], [659, 0.16], [784, 0.32]] : [[880, 0], [660, 0.24], [880, 0.48], [660, 0.72]];
        notes.forEach(function (n) {
          var osc = audio.createOscillator(), gain = audio.createGain();
          osc.type = 'square';
          osc.frequency.value = n[0];
          gain.gain.setValueAtTime(0.0001, t + n[1]);
          gain.gain.exponentialRampToValueAtTime(0.1, t + n[1] + 0.02);
          gain.gain.exponentialRampToValueAtTime(0.0001, t + n[1] + 0.2);
          osc.connect(gain);
          gain.connect(audio.destination);
          osc.start(t + n[1]);
          osc.stop(t + n[1] + 0.22);
        });
      } catch (e) { /* a silent page still says it in words */ }
    }
    /* Asked for when a copy starts, not at the moment something goes wrong. */
    function askToTell() {
      try {
        if (!('Notification' in window) || window.Notification.permission !== 'default') return;
        var asked = window.Notification.requestPermission();
        if (asked && asked.catch) asked.catch(function () { /* no is an answer */ });
      } catch (e) { /* no notifications here */ }
    }
    function tell(title, body, sticky) {
      try {
        if (!('Notification' in window) || window.Notification.permission !== 'granted') return;
        if (called) called.close();
        called = new window.Notification(title, { body: body, tag: 'homie-add-a-car-thing', requireInteraction: !!sticky });
        called.onclick = function () { try { window.focus(); } catch (e) { /* stays where it is */ } this.close(); };
      } catch (e) { /* the page itself still says it */ }
    }
    /* Hands are needed: the tab's title, a notification that stays up, and a
       sound now and every half minute for five minutes, until answered. */
    function callBack(title, body) {
      stopCall();
      holdTitle('COME BACK \u00b7 Homie needs you');
      tell(title, body, true);
      chime('call');
      var left = 10;
      chimeTimer = setInterval(function () {
        if (--left < 0 || st.quiet) { clearInterval(chimeTimer); chimeTimer = null; return; }
        chime('call');
      }, 30000);
    }
    function stopCall() {
      clearInterval(chimeTimer);
      chimeTimer = null;
      if (called) { try { called.close(); } catch (e) { /* gone */ } called = null; }
      if (!st.busy) holdTitle('');
    }
    /* Something long has finished, and the person may have walked away. */
    function finished(title, body) {
      chime('done');
      var away = false;
      try { away = document.hidden || !document.hasFocus(); } catch (e) { away = false; }
      if (away) tell(title, body, false);
    }

    /* Closing the tab in the middle of a copy or an install is asked about. */
    function onLeave(e) {
      if (!st.busy) return undefined;
      e.preventDefault();
      e.returnValue = '';
      return '';
    }
    window.addEventListener('beforeunload', onLeave);

    /* ---------------------------------------------------------------- */
    /* What each step does                                               */
    /* ---------------------------------------------------------------- */
    function check() {
      go('check', 'checking');
      var s = { ok: false, reason: 'no-webusb' };
      try { if (flasher) s = flasher.supported() || s; } catch (e) { /* treated as unable */ }
      // A moment on the screen, so "checking" is seen and not a flicker.
      setTimeout(function () {
        if (st.step !== 'check' || st.phase !== 'checking') return;
        if (!s.ok) { go('check', 'bad', s.reason || 'no-webusb'); return; }
        // The backup is saved through the browser's folder chooser.
        if (!pretend && typeof window.showDirectoryPicker !== 'function') { go('check', 'bad', 'no-files'); return; }
        if (pretend) { go('check', 'ok'); return; }
        H.installerInfo(opts.base, function (info) {
          if (st.step !== 'check' || st.phase !== 'checking') return;
          if (!info.ok) { go('check', 'bad', 'no-installer'); return; }
          st.installer = info;
          go('check', 'ok');
        });
      }, 700);
    }

    /* What the engine says it is doing between the chooser and "ready". */
    var STATUS = {
      opening: 'Opening it\u2026',
      starting: 'Waking up its USB mode\u2026',
      restarting: 'It is restarting. This takes a few seconds\u2026',
      ready: 'Ready.'
    };
    /* A new connection may be to another Car Thing. Nothing the engine said
       about the last one is carried over to it: not that a re-flash was
       agreed, not that it "still has its own software", and (from the
       connect screen, where any Car Thing may be next) not the stand-in for
       one being finished with no copy. */
    function leftovers(here) {
      st.retryReflash = false;
      if (st.earlier) {
        if (st.earlier.where && st.others.indexOf(st.earlier.where) < 0) st.others.push(st.earlier.where);
        st.earlier = null;
      }
      if (here === 'connect' && st.backup && st.backup.none) st.backup = null;
    }

    /* One button finds the Car Thing, on the connect screen and on the
       plug-it-back-in card. Its words follow st.join; nothing else on the
       screen moves while they change. */
    var joinTry = 0;   // goes up for each try, and whenever one is walked away from
    function leaveJoin() {
      joinTry++;
      st.join = '';
      st.picks = 0;
      st.status = '';
    }
    function paintJoin() {
      if (!joinUi) return;
      var j = st.join;
      var waiting = j === 'choosing' || j === 'restarting';
      // Nothing else on the screen leads away while the browser's list is
      // open or the Car Thing is restarting.
      (joinUi.others || []).forEach(function (b) { b.disabled = waiting; });
      setText(joinUi.button, j === 'choosing' ? 'Pick it in the list the browser has opened\u2026'
        : j === 'restarting' ? 'It is restarting. About ten seconds\u2026'
        : j === 'again' ? 'Pick it once more' : joinUi.first);
      joinUi.button.disabled = waiting;
      joinUi.button.classList.toggle('is-waiting', waiting);
      // Which of the three rows is happening: first pick, restart, second pick.
      var at = j === 'restarting' ? 1 : (j === 'again' || (j === 'choosing' && st.picks > 0) ? 2 : 0);
      joinUi.rows.forEach(function (li, i) { li.className = i < at ? 'is-done' : (i === at && j ? 'is-on' : ''); });
      setText(joinUi.status, st.status);
    }
    function joinCard(first, withRows) {
      var list = el('ol', 'hw-join');
      var rows = [
        ['Pick it in the browser\u2019s list.', 'In USB mode it is listed as GX-CHIP, not by its own name.'],
        ['It restarts.', 'About ten seconds. Nothing to do but wait.'],
        ['Pick it once more.', 'A browser forgets a device that restarts. The second time it has a different name, or none.']
      ].map(function (row, i) {
        var li = el('li');
        li.appendChild(el('i', null, String(i + 1)));
        var words = el('div');
        words.appendChild(el('b', null, row[0]));
        words.appendChild(el('span', null, ' ' + row[1]));
        li.appendChild(words);
        list.appendChild(li);
        return li;
      });
      var status = el('p', 'hw-quiet hw-join-status');
      joinUi = { button: button(first, connect, 'main'), rows: rows, status: status, first: first };
      paintJoin();
      return { list: withRows === false ? null : list, status: status, button: joinUi.button };
    }
    function connect() {
      if (st.join === 'choosing' || st.join === 'restarting') return;
      // From the connect screen, or from the plug-it-back-in card of a copy
      // or of an install.
      var here = st.phase === 'replug' && (st.step === 'backup' || st.step === 'flash') ? st.step : 'connect';
      var asked = st;
      var attempt = ++joinTry;
      // Still the try the screen is waiting on: not one that was left for
      // the driver steps, another screen or a later try.
      var mine = function () {
        return st === asked && joinTry === attempt && st.step === here && (here === 'connect' ? st.phase === 'ready' : st.phase === 'replug');
      };
      st.status = '';
      st.joinError = null;
      st.join = 'choosing';
      if (here === 'connect') go('connect', 'ready'); else render();
      var p;
      try {
        p = flasher.connect({
          base: opts.base,
          onStatus: function (status) {
            if (!mine() || (st.join !== 'choosing' && st.join !== 'restarting')) return;
            st.status = STATUS[status] || '';
            if ((status === 'starting' || status === 'restarting') && st.join !== 'restarting') {
              st.join = 'restarting';
              guide('restarting');
            }
            paintJoin();
          }
        });
      } catch (e) { p = Promise.reject(e); }
      Promise.resolve(p).then(function (device) {
        if (!mine()) { try { flasher.disconnect(device); } catch (e) { /* gone */ } return; }
        syncRehearsal();
        st.join = '';
        st.picks = 0;
        st.status = '';
        if (!device || device.mode !== 'burn') {
          var name = device && device.name ? String(device.name) : '';
          var mode = device && device.mode === 'normal' ? 'normal' : 'unknown';
          try { flasher.disconnect(device); } catch (e) { /* gone */ }
          if (here !== 'connect') { st.joinError = { code: mode, detail: name }; render(); return; }
          go('connect', 'wrong', mode, name);
          return;
        }
        st.device = device;
        leftovers(here);
        // Back on the cable in the middle of a copy: carry on with no
        // further press.
        if (here === 'backup') { backup(true); return; }
        // The same for an install: after a reload the copy's folder is read
        // again first; otherwise straight on. Not as a re-flash: the engine
        // looks at the Car Thing first, and only if it has nothing left to
        // match is the person asked whether it is the same one.
        if (here === 'flash') { if (st.restore) verifyStored(); else flash(); return; }
        if (st.resume) { go('backup', 'found'); return; }
        // A copy was finished earlier in this run. Whether it is of this
        // Car Thing is the engine's to settle, at the install step, before
        // it writes anything: the flow never decides that for itself.
        go(st.backup ? 'flash' : 'backup', 'found');
      }, function (err) {
        if (!mine()) return;
        syncRehearsal();
        st.join = '';
        st.status = '';
        // A Car Thing fresh into USB mode restarts into the mode that can be
        // read and written, and the browser then wants it picked again. Not
        // an error: the same button, with new words.
        if (err && err.code === 'reconnect') { st.join = 'again'; st.picks = 1; render(); return; }
        st.picks = 0;
        var code = (err && err.code) || 'failed', message = (err && err.message) || '';
        // 'busy' with a job named is the engine saying this Car Thing is in
        // the middle of a copy or an install on this page. Without one, the
        // device could not be opened, which is where the Windows driver
        // advice belongs.
        if (code === 'busy' && err && err.job) code = 'working';
        if (here !== 'connect') { st.joinError = { code: code, detail: message }; render(); return; }
        go('connect', 'error', code, message);
      });
    }

    /* The folder the backup goes in: a new one, inside the one the person
       picks, so two Car Things never share a folder. */
    function pickFolder() {
      var name = backupName();
      // The pretend engine saves nothing, but it does tell one folder from another.
      if (pretend) return Promise.resolve({ handle: { pretend: true, name: name }, where: 'a pretend folder called ' + name });
      return window.showDirectoryPicker({ id: 'homie-backup', mode: 'readwrite', startIn: 'documents' }).then(function (dir) {
        return dir.getDirectoryHandle(name, { create: true }).then(function (sub) {
          return { handle: sub, where: dir.name + ' / ' + name };
        });
      });
    }

    /* The engine's { files, of, bytes } in the shape the screens use. */
    function fromKept(kept, was) {
      return { files: kept.files || 0, parts: kept.of || (was ? was.parts : 0) || 0, into: kept.bytes || 0, bytes: was ? was.bytes : 0 };
    }
    /* "15 of 18 parts are safely copied, and 186 MB of the next one. " */
    function safeLine() {
      var v = st.saved;
      if (v && v.none) return 'Nothing in that folder can be carried on from, so the copy starts from the beginning there. ';
      if (!v || !v.parts) return 'What was copied so far is kept. ';
      return v.files + ' of ' + v.parts + ' parts are safely copied' + (v.into ? ', and ' + size(v.into) + ' of the next one' : '') + '. ';
    }
    /* What a later page load needs to carry this copy on. */
    function remember() {
      if (!st.resume) return;
      memory.save({ kind: 'copy', handle: st.resume.handle, where: st.resume.where, saved: st.saved, losts: st.losts, recovered: st.recovered, at: Date.now() });
    }
    /* A finished copy ('ready'), or an install that has begun ('install'):
       what a later page load needs to get back to it. */
    function rememberInstall(kind) {
      var b = st.backup;
      if (!b || !b.handle) return;
      memory.save({
        kind: kind, handle: b.handle, where: b.where, at: Date.now(),
        info: { parts: b.parts, bytes: b.bytes, unit: b.unit, losts: b.losts || 0, recovered: b.recovered || 0 },
        saved: st.flashSaved, losts: st.flashLosts
      });
    }
    function forgetCopy(keepMemory) {
      st.resume = null;
      st.saved = null;
      st.kept = null;
      st.losts = 0;
      st.recovered = 0;
      if (!keepMemory) memory.clear();
    }
    /* How the copy is going, under the bar: fast, careful, or a hiccup the
       engine is dealing with. None of these is a failure. */
    function paintCopy() {
      if (!copyUi) return;
      copyUi.fast.className = !st.careful ? 'is-on' : 'is-done';
      copyUi.careful.className = st.careful ? 'is-on' : '';
      copyUi.box.classList.toggle('is-stalled', st.stalled);
      setText(copyUi.line, st.stalled ? 'The connection hiccuped. Homie is trying again by itself. Nothing to do.'
        : st.careful ? 'Going more carefully now: small pieces, each checked as it is saved. This part is slower. It is not stuck.'
        : 'The fast part: whole sections at a time.');
      var notes = [];
      if (st.kept && (st.kept.files || st.kept.bytes)) {
        notes.push((st.kept.files ? st.kept.files + (st.saved && st.saved.parts ? ' of ' + st.saved.parts : '') + ' parts were already safe' : 'The first part was already under way') +
          (st.kept.bytes ? ', and ' + size(st.kept.bytes) + ' of the next one' : '') + '. Carrying on from there.');
      }
      if (st.recovered) notes.push('Hiccups got over so far: ' + st.recovered + '.');
      setText(copyUi.notes, notes.join(' '));
      if (st.busy === 'backup') guide(st.stalled ? 'backupStall' : (st.careful ? 'backupCareful' : 'backingUp'));
    }

    /* A new copy, into a folder the person picks; or, with carryOn, the copy
       that stopped, into the folder it was going to. again says to begin
       afresh in that folder with the Car Thing now plugged in. */
    function backup(carryOn, again) {
      if (st.busy || !st.device) return;
      var asked = st;
      var onward = carryOn === true && !!st.resume;
      if (!onward) askToTell();
      var chosen = onward ? Promise.resolve(st.resume) : pickFolder();
      chosen.then(function (folder) {
        if (st !== asked || st.step !== 'backup' || st.busy) return;
        st.where = folder.where;
        // Kept all the way through: any later try goes into the same folder.
        st.resume = { handle: folder.handle, where: folder.where };
        if (!onward || again === true) { st.saved = null; st.losts = 0; st.recovered = 0; }
        st.stopping = false;
        st.stalled = false;
        st.careful = false;
        st.kept = null;
        st.joinError = null;
        stopCall();
        remember();
        stopper = typeof AbortController === 'function' ? new AbortController() : null;
        setBusy('backup');
        go('backup', 'running');
        var meter = createMeter();
        var seenParts = 0, perPart = false, lastDone = 0, lastPart = 0;
        var p;
        try {
          p = flasher.backup(st.device, {
            folder: folder.handle,
            startOver: again === true ? true : undefined,
            signal: stopper ? stopper.signal : undefined,
            onStatus: function (status, more) {
              if (st !== asked || st.busy !== 'backup') return;
              more = more || {};
              if (status === 'kept') st.kept = { files: more.files || 0, bytes: more.bytes || 0 };
              else if (status === 'chunked') { st.careful = true; meter = createMeter(); }   // a new pace to measure
              else if (status === 'stalled') st.stalled = true;
              else if (status === 'recovered') { st.stalled = false; st.recovered++; remember(); }
              paintCopy();
            },
            onProgress: function (g) {
              if (st !== asked || st.busy !== 'backup' || !g) return;
              seenParts = g.parts || seenParts;
              // A try that carries on first compares the parts it already
              // has with the Car Thing: about a minute, reported with nothing
              // done. The bar stays where the copy had got to.
              if (g.phase === 'check' && !g.done && st.kept) {
                var had = st.saved && g.total ? Math.max(0, Math.min(1, (st.saved.bytes || 0) / g.total)) : 0;
                showProgress(had, 'Comparing what was copied before with the Car Thing: part ' + g.part + ' of ' + g.parts, 'About a minute. Then the copy carries on from where it stopped.');
                return;
              }
              // done and total are meant to cover the whole backup. An engine
              // that counts each part from nothing is followed all the same.
              if (g.part > lastPart && lastPart && g.done < lastDone) perPart = true;
              // What is safe so far: the parts before this one, and this one
              // up to its last save.
              st.saved = { files: Math.max(0, g.part - 1), parts: g.parts, into: Math.max(0, Math.floor(((g.partDone || 0) - 64 * MB) / MB) * MB), bytes: g.done };
              if (g.part !== lastPart) remember();
              lastPart = g.part; lastDone = g.done;
              var m = meter.feed(g.done, g.total);
              var fraction = perPart && g.parts ? ((g.part - 1) + m.fraction) / g.parts : m.fraction;
              // Each part is read, then checked against the Car Thing.
              var words = ['Part ' + g.part + ' of ' + g.parts + (g.phase === 'check' ? ', checking it' : '')];
              if (!perPart && g.total) words.push(size(g.done) + ' of ' + size(g.total));
              showProgress(fraction, words.join(' \u00b7 '), perPart ? '' : timeLeft(m.left));
            }
          });
        } catch (e) { p = Promise.reject(e); }
        Promise.resolve(p).then(function (r) {
          if (st !== asked) return;
          setBusy('');
          syncRehearsal();
          // Complete means complete: every part the engine said there was.
          var whole = !!r && r.parts > 0 && r.bytes > 0 && (!seenParts || r.parts === seenParts);
          if (!whole) { forgetCopy(); backupFailed('verify', ''); return; }
          st.backup = {
            parts: r.parts, bytes: r.bytes, where: st.where, unit: r.unit || '', resumed: r.resumed || 0, tried: false,
            // What the copy went through, for the install screen to be honest about.
            losts: st.losts, recovered: st.recovered,
            handle: folder.handle   // to point the engine at it again after a reload
          };
          st.session = true;   // made over this connection: the engine needs no more proof
          forgetCopy(true);
          rememberInstall('ready');
          finished('The copy of the Car Thing is complete', 'Every part is copied and checked. Come back to Homie to install.');
          go('backup', 'done');
        }, function (err) {
          if (st !== asked) return;
          setBusy('');
          syncRehearsal();
          st.stalled = false;
          var code = (err && err.code) || 'failed';
          var message = (err && err.message) || '';
          // The engine says when only replugging will do. A cable that
          // dropped always needs it; a folder that could not be written
          // does not, so the person can pick another without starting over.
          // 'busy' with folder: another backup is already going into the
          // folder that was picked. The Car Thing is fine; pick another.
          var folderBusy = code === 'busy' && !!(err && err.folder);
          var replug = !folderBusy && (!!(err && err.replug) || code === 'lost' || code === 'verify' || code === 'failed' || code === 'busy');
          // What is safe, as the engine's own note in the folder has it:
          // that is what will really be carried on.
          if (err && err.kept) st.saved = fromKept(err.kept, st.saved);
          if (st.stopping) { forgetCopy(); backupFailed('stopped', ''); }
          else if (code === 'changed') {
            // Not the Car Thing the unfinished copy was reading, or it has
            // started up since. Nothing was touched and nothing is thrown
            // away: the person says which way to go.
            chime('call');
            go('backup', 'changed', '', message);
          }
          else if (code === 'lost') {
            // The link stopped and the engine could not rouse it: hands are
            // needed. What was copied is kept, and the same folder carries on.
            st.losts++;
            remember();
            forgetDevice();
            st.join = '';
            st.picks = 0;
            callBack('Homie needs you: plug the Car Thing back in', 'The copy is safe so far. It carries on once the Car Thing is plugged back in.');
            go('backup', 'replug', 'lost', (err && err.detail) || '');
          }
          else if (unitSays(err) === 'unplaced') {
            // Not a Car Thing's own layout, and backup() could not say it
            // is this installer's (the hub may only have been out of
            // reach). Not the end: flash(), asked plainly, settles which.
            forgetCopy();
            if (!st.device) backToUsb(''); else go('backup', 'gone', 'unsure', message);
          }
          else if (unitSays(err) === 'ours') {
            // The engine will not take a copy of what is on it: it found an
            // installer's layout there (unmatched), or this browser began an
            // install on it (begun). Not a dead end: an install on it can be
            // finished, and the engine looks again before it writes.
            forgetCopy();
            if (!st.device) backToUsb('');
            else go('backup', 'gone', err && err.begun === true ? 'begun' : '', message);
          }
          else if (!replug && st.device) {
            // Whoever is using that folder still needs what is remembered about it.
            forgetCopy(folderBusy);
            st.backup = null;
            go('backup', 'ready', code === 'cancelled' ? 'no-folder' : (code === 'disk' || code === 'exists' || folderBusy ? 'folder' : 'refused'), message);
          }
          else {
            forgetCopy();
            chime('call');
            backupFailed(code, message);
          }
        });
      }, function (err) {
        if (st !== asked || st.step !== 'backup') return;
        // Closing the folder chooser is not a failure.
        var name = err && err.name;
        go('backup', 'ready', name === 'AbortError' ? 'no-folder' : 'folder', name === 'AbortError' ? '' : ((err && err.message) || ''));
      });
    }
    /* A copy from before this page was loaded: get back into its folder (the
       browser asks, and only on a press) and go to plugging the Car Thing in. */
    function resumeStored() {
      var rec = st.unfinished;
      if (!rec) return;
      var able = { ok: false };
      try { able = flasher.supported() || able; } catch (e) { /* treated as unable */ }
      if (!able.ok) { check(); return; }
      var ask = rec.handle && typeof rec.handle.requestPermission === 'function'
        ? rec.handle.requestPermission({ mode: 'readwrite' }) : Promise.resolve('granted');
      var asked = st;
      Promise.resolve(ask).then(function (answer) {
        if (st !== asked) return;
        if (answer !== 'granted') { go('need', '', 'no-permission'); return; }
        st.join = '';
        st.picks = 0;
        if (rec.kind === 'ready' || rec.kind === 'install') {
          // A finished copy, or an install that was under way.
          st.restore = rec;
          st.where = rec.where;
          st.flashLosts = rec.losts || 0;
          st.flashSaved = rec.saved || null;
          st.unfinished = null;
          go('flash', 'replug', rec.kind === 'install' ? 'reload' : 'reload-ready');
          return;
        }
        st.resume = { handle: rec.handle, where: rec.where };
        st.where = rec.where;
        st.saved = rec.saved || null;
        st.losts = rec.losts || 0;
        st.recovered = rec.recovered || 0;
        st.unfinished = null;
        go('backup', 'replug', 'reload');
        // What the folder itself says can be carried on, where the engine
        // can tell before anything is connected.
        if (typeof flasher.backupProgress === 'function') {
          Promise.resolve().then(function () { return flasher.backupProgress(rec.handle); }).then(function (kept) {
            if (st !== asked || st.step !== 'backup' || st.phase !== 'replug' || st.reason !== 'reload' || st.join) return;
            st.saved = kept ? fromKept(kept, st.saved) : { none: true };
            render();
          }, function () { /* the record's own figures stand */ });
        }
      }, function () { if (st === asked) go('need', '', 'no-permission'); });
    }
    /* A Car Thing an install was begun on, and no record of it on this page:
       the person points at the folder that holds the copy made of it before.
       The engine reads all of it, looks at the Car Thing, and only then,
       and only on the person's yes, carries on. */
    function pointAtCopy() {
      if (st.busy || !st.device) return;
      var asked = st;
      var chosen;
      if (pretend) {
        // The pretend engine's folders: the one that is of the Car Thing on
        // the cable if there is one, else something that will not check out.
        var have = flasher.folders ? flasher.folders() : [];
        var on = flasher.desk ? flasher.desk().onCable.unit : '';
        var mine = have.filter(function (f) { return f.unit === on; })[0] || have[have.length - 1];
        var name = mine ? mine.name : 'a-folder-with-no-copy-in-it';
        chosen = Promise.resolve({ handle: { pretend: true, name: name }, where: 'a pretend folder called ' + name });
      } else {
        chosen = window.showDirectoryPicker({ id: 'homie-backup', mode: 'read', startIn: 'documents' }).then(function (dir) {
          return { handle: dir, where: dir.name };
        });
      }
      chosen.then(function (folder) {
        if (st !== asked || !st.device) return;
        st.restore = { kind: 'install', handle: folder.handle, where: folder.where, info: {}, pointed: true };
        st.where = folder.where;
        verifyStored();
      }, function () { /* the chooser was closed: nothing happened */ });
    }
    /* Finishing an install on a Car Thing whose copy is not on this page.
       The engine allows it only for one it finds no Car Thing's own
       software on, so nothing of its own is lost by it. A copy of some other
       Car Thing made on this page is not passed off as this one's. */
    function finishWithoutCopy(answered) {
      if (!st.device) return;
      // A copy of some Car Thing made on this page stays named; it is not
      // this one's.
      if (st.backup && !st.backup.none && st.backup.where && st.others.indexOf(st.backup.where) < 0) st.others.push(st.backup.where);
      st.backup = { parts: 0, bytes: 0, where: '', unit: '', resumed: 0, tried: true, losts: 0, recovered: 0, none: true };
      st.session = false;
      // The question is asked only on flash()'s own answer about the Car
      // Thing that is on the cable now. From the screen that is showing
      // that answer, it is asked at once; from anywhere else the engine is
      // asked first, plainly, and nothing is written by that.
      if (answered === true) go('flash', 'ask'); else flash();
    }
    /* "The copy of its own software is safe in ..." where there is one. */
    function copyLine() {
      var b = st.backup;
      return b && !b.none && b.where ? 'The copy of its own software is safe in ' + b.where + '.' : 'There is no copy of its own software on this page.';
    }
    function dropStored() {
      st.unfinished = null;
      st.restore = null;
      memory.clear();
      go('need');
    }
    /* After a reload the engine has no copy to go on. Point it at the folder
       of the one made earlier: it reads all of it again before it counts. */
    function verifyStored() {
      var rec = st.restore;
      if (!rec || !st.device) return;
      if (typeof flasher.checkBackup !== 'function') { go('flash', 'nocopy', 'unsupported', ''); return; }
      var asked = st;
      go('flash', 'checking');
      var p;
      try {
        p = flasher.checkBackup(rec.handle, {
          onProgress: function (g) {
            if (st !== asked || st.phase !== 'checking' || !g) return;
            showProgress(createMeterOnce(g.done, g.total), 'Reading the copy' + (g.parts ? ': part ' + g.part + ' of ' + g.parts : ''), g.total ? size(g.done) + ' of ' + size(g.total) : '');
          }
        });
      } catch (e) { p = Promise.reject(e); }
      Promise.resolve(p).then(function (r) {
        if (st !== asked || st.phase !== 'checking') return;
        var info = rec.info || {};
        st.backup = {
          parts: (r && r.parts) || info.parts || 0, bytes: (r && r.bytes) || info.bytes || 0, where: rec.where, unit: (r && r.unit) || info.unit || '',
          resumed: 0, tried: rec.kind === 'install', losts: info.losts || 0, recovered: info.recovered || 0, handle: rec.handle,
          pointed: !!rec.pointed   // the person chose this folder as the copy of the Car Thing on the cable
        };
        st.session = false;
        st.restore = null;
        // An install that was under way goes straight on (the engine looks
        // at the Car Thing, and the person is asked before any re-flash); a
        // copy that was only finished waits for Install to be pressed.
        if (rec.kind === 'install') flash(); else go('flash', 'found');
      }, function (err) {
        if (st !== asked || st.phase !== 'checking') return;
        go('flash', 'nocopy', (err && err.code) || 'failed', (err && err.message) || '');
      });
    }
    function backupFailed(reason, detail) {
      st.backup = null;
      st.resume = null;
      forgetDevice();   // the way on is through USB mode again
      go('backup', 'failed', reason, detail);
    }
    function stopBackup() {
      if (st.busy !== 'backup' || st.stopping) return;
      st.stopping = true;
      render();
      // The engine stops at its signal; one without signals stops when the
      // device is let go.
      try {
        if (stopper) stopper.abort();
        else flasher.disconnect(st.device);
      } catch (e) { /* the copy's own failure ends it */ }
    }

    /* Under the install's bar: a hiccup the engine is dealing with, and what
       a try that carried on found in place. Nothing to show otherwise. */
    function paintInstall() {
      if (!installUi) return;
      var k = st.flashKept;
      var line = st.stalled ? 'The connection hiccuped. Homie is trying again by itself. Nothing to do.'
        : st.flashChecking ? 'Checking what was written before. What is still in place is not sent a second time. This can take a few minutes.'
        : (k && k.restart ? 'What was written before could not be relied on, so this install is starting again from the beginning.'
          : (k && k.bytes ? 'Carrying on from where it stopped: ' + size(k.bytes) + ' was already written and is still in place.' : ''));
      setText(installUi.line, line);
      setText(installUi.notes, st.flashRecovered ? 'Hiccups got over so far: ' + st.flashRecovered + '.' : '');
      installUi.box.hidden = !line && !st.flashRecovered;
      installUi.box.classList.toggle('is-stalled', st.stalled);
      if (st.busy === 'flash') guide(st.stalled ? 'flashStall' : 'flashing');
    }
    function installStatus() {
      var box = el('div', 'hw-copy');
      var line = el('div', 'hw-copy-line');
      line.setAttribute('role', 'status');
      var notes = el('div', 'hw-copy-notes');
      box.appendChild(line); box.appendChild(notes);
      installUi = { box: box, line: line, notes: notes };
      paintInstall();
      return box;
    }

    /* Install. Before it writes anything the engine settles that a copy of
       this very Car Thing is at hand: one made over this connection is
       enough; otherwise it reads the part of the Car Thing that tells units
       apart (about twenty seconds, reported as step 0) and looks for it
       among the copies made on this page. again is the person's answer to
       "is this the one whose install stopped?": a re-flash, which the engine
       allows only for a Car Thing that no longer holds its own software. */
    function flash(again) {
      // The rule: no backup, no install.
      if (st.busy || !st.device || !st.backup) return;
      var asked = st;
      var reflash = again === true;
      var sawStep = false, sawBytes = false, sawMatching = false;
      // An install had already begun on it: whatever happens now, it is part-written.
      var already = !!st.backup.tried;
      // Asked for after a finished install that would not start. It stands
      // until writing begins, so a refusal on the way (the engine wanting to
      // be told it is a re-flash) does not use it up.
      var fromStart = st.fromStart;
      st.stalled = false;
      st.flashChecking = false;
      st.flashKept = null;
      st.joinError = null;
      st.retryReflash = false;
      stopCall();
      setBusy('flash');
      go('flash', 'running');
      var meter = createMeter();
      var p;
      try {
        p = flasher.flash(st.device, {
          base: opts.base,
          reflash: reflash || undefined,
          resume: fromStart ? false : undefined,
          onStatus: function (status, more) {
            if (st !== asked || st.busy !== 'flash') return;
            more = more || {};
            if (status === 'stalled') st.stalled = true;
            else if (status === 'recovered') { st.stalled = false; st.flashRecovered++; }
            // On a try that carries on, the engine reads back what the
            // earlier one wrote. That can take minutes, with the bar moving.
            else if (status === 'checking') st.flashChecking = true;
            else if (status === 'kept') { st.flashChecking = false; st.flashKept = { bytes: more.bytes || 0 }; }
            else if (status === 'restarting') { st.flashChecking = false; st.flashKept = { restart: true }; }
            paintInstall();
          },
          onProgress: function (g) {
            if (st !== asked || st.busy !== 'flash' || !g) return;
            if (g.step === 0) {
              // Nothing is being written yet: the engine is working out
              // whether this is the Car Thing that was copied.
              sawMatching = true;
              setText(band, 'CHECKING \u00b7 DO NOT UNPLUG');
              // The bytes of that one reading: as stepDone and stepTotal, or
              // (the reading that recognises the Car Thing) as done and total.
              var mm = g.stepTotal ? createMeterOnce(g.stepDone, g.stepTotal) : createMeterOnce(g.done, g.total);
              showProgress(mm, g.label || 'Checking this is the Car Thing that was copied', 'Nothing is written until this is settled.');
              return;
            }
            // The first step is announced before anything is written: the
            // words change, and nothing is concluded from it.
            if (!sawStep) {
              sawStep = true;
              setText(band, 'INSTALLING \u00b7 DO NOT UNPLUG');
              meter = createMeter();
            }
            // Bytes have gone across. Only now is an install remembered, so
            // that a reload in the middle of one can find its way back.
            var before = st.flashSaved ? st.flashSaved.step : 0;
            if (g.done > 0) {
              if (!sawBytes) {
                sawBytes = true;
                if (st.backup) st.backup.tried = true;
                st.fromStart = false;   // it is being written in full now; a later try carries on
                rememberInstall('install');
              }
              st.flashSaved = { done: g.done || 0, total: g.total || 0, step: g.step };
              if (g.step !== before) rememberInstall('install');
            }
            var m = meter.feed(g.done || 0, g.total || 0);
            var line = 'Step ' + g.step + ' of ' + g.steps + (g.label ? ': ' + g.label : '');
            var sub = g.total ? size(g.done) + ' of ' + size(g.total) : '';
            var left = timeLeft(m.left);
            // The real engine counts bytes across the whole install (and says
            // so by also giving stepDone and stepTotal): one bar, one time
            // left. An engine that counts each step from nothing gets a bar
            // for the step that is running.
            var whole = g.stepTotal !== undefined;
            showProgress(g.total ? m.fraction : 1, line, [sub, left ? left + (whole ? '' : ' for this step') : ''].filter(Boolean).join(' \u00b7 '));
          }
        });
      } catch (e) { p = Promise.reject(e); }
      Promise.resolve(p).then(function () {
        if (st !== asked) return;
        setBusy('');
        syncRehearsal();
        if (st.backup) st.backup.tried = true;
        forgetDevice();
        st.added++;
        st.bootAt = 0;
        st.flashLosts = 0;
        st.flashSaved = null;
        memory.clear();
        finished('Homie is installed on the Car Thing', 'Come back to Homie for the next step.');
        go('boot');
      }, function (err) {
        if (st !== asked) return;
        setBusy('');
        syncRehearsal();
        var code = (err && err.code) || 'failed';
        var message = (err && err.message) || '';
        var mustReplug = !!(err && err.replug) || code === 'lost';

        // Neither a Car Thing's own layout nor this installer's.
        // Nothing was written, and the browser has no way on. The copy, if there is one, is kept: nothing is known
        // against it.
        if (unitSays(err) === 'unplaced') {
          st.wrote = false;
          if (mustReplug || !st.device) forgetDevice();
          go('flash', 'stuck', '', message);
          return;
        }
        // An install was begun on it and it still shows a Car Thing's own
        // layout: only its own earlier copy opens the way.
        if (code === 'no-backup' && err && err.begun === true) {
          st.wrote = err.wrote === true;
          if (st.backup && st.backup.none) st.backup = null;
          if (mustReplug || !st.device) backToUsb(''); else go('backup', 'gone', 'begun', message);
          return;
        }
        // The engine would not write: no copy of this Car Thing is at hand.
        // Nothing was written, whichever of these it is.
        if (code === 'no-backup') {
          st.wrote = !!err && err.wrote === true;
          if (err.otherUnit) {
            // A different Car Thing, with its own software still on it. The
            // copy made earlier belongs to the other one; this one gets its own.
            if (st.backup && !st.backup.none && st.backup.where) st.earlier = { where: st.backup.where };
            st.backup = null;
            if (mustReplug || !st.device) backToUsb('other-unit');
            else go('backup', 'ready', 'other-unit');
          } else if (err.unmatched) {
            // Nothing on it to match a copy against: what an install leaves
            // behind, part-finished or finished. The flow cannot tell whose
            // it is, and "cannot tell" is "not the same" unless the person,
            // having just had an install stop on this page, says it is that one.
            if (mustReplug || !st.device) backToUsb('');
            else {
              // A question for somebody who may have walked away.
              if (st.backup && st.backup.tried) chime('call');
              go('flash', st.backup && st.backup.tried ? 'ask' : 'unmatched', '', message);
            }
          } else {
            st.backup = null;
            if (mustReplug || !st.device) backToUsb('no-backup');
            else go('backup', 'ready', 'no-backup');
          }
          return;
        }

        // Part-written is said on evidence only: the engine saying so
        // (wrote: true), writing this page itself saw, or an earlier try
        // that had one of those. A failure with neither is not called
        // part-written, and is not called untouched either unless the
        // engine says that (wrote: false) or it had only got as far as
        // checking which Car Thing this is.
        var onlyMatching = sawMatching && !sawStep;
        // The engine says which, on every failure: wrote true if the Car
        // Thing was changed, false if it is as it was. That is all the page
        // goes by: not the step it had reached (the first step is announced
        // before anything is written), and not its memory of earlier tries.
        // Only an engine that does not say is followed on bytes this page
        // saw go across.
        var said = !!err && typeof err.wrote === 'boolean';
        st.wrote = said ? err.wrote === true : (already || sawBytes);
        st.untouched = !st.wrote && (said || onlyMatching);
        // A record of an install is kept only for one that was changed.
        if (!st.wrote && st.backup && st.backup.handle && !st.backup.tried) rememberInstall('ready');
        st.stalled = false;
        st.flashChecking = false;
        if (st.wrote && st.backup) st.backup.tried = true;
        // A try that wrote nothing itself (a file missing on the hub, say)
        // leaves things as they were: with the engine not asking for a
        // replug, the Car Thing is still there to try again on, even if an
        // earlier try left it part-written.
        var replug = (st.wrote && sawBytes) || mustReplug;
        if (!replug && st.device) {
          st.retryReflash = reflash;   // the same kind of try again
          go('flash', 'ready', code, message);
          return;
        }
        forgetDevice();
        // The link stopped and the engine could not rouse it. What was
        // written is in place, and the install carries on from there once
        // the same Car Thing is plugged back in.
        if (code === 'lost' && st.wrote) {
          st.flashLosts++;
          rememberInstall('install');
          st.join = '';
          st.picks = 0;
          callBack('Homie needs you: plug the Car Thing back in', 'The install carries on from where it stopped once the Car Thing is plugged back in.');
          go('flash', 'replug', 'lost', (err && err.detail) || '');
          return;
        }
        // Somebody who walked away needs to know it stopped.
        chime('call');
        tell('Homie needs you: the install stopped', 'Come back to Homie to see what to do next.', true);
        go('flash', 'failed', code, message);
      });
    }

    /* ---------------------------------------------------------------- */
    /* The screens                                                       */
    /* ---------------------------------------------------------------- */
    /* Each returns { title, body: [nodes], actions: [buttons], guide }. The
       first action is the main one. */
    var SCREENS = {
      need: function () {
        var items = el('ul', 'hw-need');
        [
          ['knob', 'A Spotify Car Thing.'],
          ['down', 'A USB-C to USB-C cable that carries data, plugged straight into this computer. Not a USB-A cable with an adapter, and not through a hub: those have dropped out half-way.'],
          ['list', 'About 4 GB of free space on this computer. Before anything is changed, a copy of the Car Thing\u2019s own software is saved here. That copy is the only way to put it back as it was.'],
          ['phone', 'A phone that can share its connection over Bluetooth (Bluetooth tethering), or the Bluetooth bridge your Homie already uses. The panel reaches Homie through it.']
        ].forEach(function (row) {
          var li = el('li');
          li.appendChild(S.icon(row[0], GOLD, 3));
          li.appendChild(el('span', null, row[1]));
          items.appendChild(li);
        });
        var body = [
          para('This turns a Spotify Car Thing into a Homie panel. It takes about half an hour, and most of that is waiting. Have these ready:'),
          items,
          notice('Nothing on the Car Thing is changed until the copy of its own software is complete and checked.')
        ];
        // A copy started before this page was loaded: its folder is remembered.
        if (st.unfinished) {
          var u = st.unfinished;
          var found;
          if (u.kind === 'install') {
            found = notice('An install on a Car Thing was under way and did not finish. That Car Thing is part-written and will not start up until an install has finished. The copy of its own software is in ' + u.where + '.', 'warn');
            found.appendChild(button('Carry on with the install', resumeStored, 'small'));
            found.appendChild(button('Leave it', dropStored, 'small'));
          } else if (u.kind === 'ready') {
            found = notice('A copy of a Car Thing was finished earlier, in ' + u.where + ', and Homie has not been installed on it yet.', 'warn');
            found.appendChild(button('Carry on to installing', resumeStored, 'small'));
            found.appendChild(button('Leave it and start a fresh one', dropStored, 'small'));
          } else {
            found = notice('A copy of a Car Thing was started earlier and did not finish. What it had saved is still good' +
              (u.saved && u.saved.parts ? ': ' + u.saved.files + ' of ' + u.saved.parts + ' parts' : '') + ', in ' + u.where + '.', 'warn');
            found.appendChild(button('Carry on with the backup you started', resumeStored, 'small'));
            found.appendChild(button('Leave it and start a fresh one', dropStored, 'small'));
          }
          body.unshift(found);
          if (st.reason === 'no-permission') {
            body.unshift(notice('The browser did not let Homie back into that folder. Press the button again and say yes when the browser asks, or start a fresh copy.', 'bad'));
          }
        }
        return {
          title: 'What you need',
          body: body,
          actions: [button('I have these', check, 'main')],
          guide: !st.unfinished ? 'need' : (st.unfinished.kind === 'install' ? 'flashPickUp' : (st.unfinished.kind === 'ready' ? 'copyReady' : 'pickUp'))
        };
      },

      check: function () {
        if (st.phase === 'checking') {
          var waitLine = el('p', 'hw-waiting', 'Checking this browser');
          waitLine.appendChild(H.dots());
          return { title: 'Checking this browser', body: [waitLine], actions: [], guide: 'checking' };
        }
        if (st.phase === 'ok') {
          var body = [para('It can reach USB devices and save the copy of the Car Thing onto this computer.')];
          if (st.installer && st.installer.version) {
            body.push(para('The hub has ' + (st.installer.name || 'Homie') + ' panel software ' + st.installer.version + ' ready to install.'));
          }
          return {
            title: 'This browser can do it', body: body,
            actions: [button('Next: USB mode', function () { go('usb'); }, 'main'), button('Back', function () { go('need'); })],
            guide: 'checkOk'
          };
        }
        var here = location.origin && location.origin !== 'null' ? location.origin : 'this address';
        var again = button('Check again', check, 'main');
        var back = button('Back', function () { go('need'); });
        if (st.reason === 'insecure') {
          var local = 'http://localhost' + (location.port ? ':' + location.port : '') + location.pathname + '?setup=1';
          return {
            title: 'Open Homie a different way first',
            body: [
              para('A browser only lets a page reach USB devices from a secure address, and ' + here + ' is not one. Nothing is wrong with Homie. Do one of these, then come back to Add a Car Thing:'),
              steps([
                ['If your Homie has an address that starts with ', strong('https://'), ', open that one instead, in Google Chrome or Microsoft Edge.'],
                ['Or go to the computer that runs Homie\u2019s hub, plug the Car Thing into that computer, and open this address there in Google Chrome or Microsoft Edge:', address(local)]
              ])
            ],
            actions: [again, back], guide: 'checkBad'
          };
        }
        if (st.reason === 'no-installer') {
          return {
            title: 'This Homie has nothing to install yet',
            body: [
              para('The hub hands out the panel software, and it is not there at the moment.'),
              para('Update Homie\u2019s hub to its newest version and start it again, then press Check again.'),
              address(opts.base + 'meta.json')
            ],
            actions: [again, back], guide: 'checkBad'
          };
        }
        var files = st.reason === 'no-files';
        return {
          title: files ? 'This browser cannot save the copy' : 'This browser cannot reach USB devices',
          body: [
            para(files
              ? 'The copy of the Car Thing is saved into a folder you choose, and this browser has no way to do that.'
              : 'Adding a Car Thing needs a browser that can talk to USB devices, and this one cannot.'),
            para('Open this address in an up-to-date Google Chrome or Microsoft Edge on a laptop or desktop computer. Phones, tablets, Safari and Firefox cannot do this.'),
            address(location.origin && location.origin !== 'null' ? location.origin + location.pathname + '?setup=1' : 'desktop.html?setup=1')
          ],
          actions: [again, back], guide: 'checkBad'
        };
      },

      usb: function () {
        var body = [];
        // Why we are here again, when something stopped.
        if (st.resume) {
          body.push(notice('Plug the same Car Thing back in. The copy carries on from where it stopped, in the same folder (' + st.resume.where + '), keeping the parts already checked.', 'warn'));
        } else if (st.backup && st.backup.none) {
          body.push(notice('Plug in the same Car Thing as before. Before anything is written Homie looks at it again.', 'warn'));
        } else if (st.backup) {
          var lead = st.reason === 'boot' ? 'To install again, put the Car Thing back in USB mode. ' : '';
          var same = notice(lead + 'Plug in the same Car Thing as before. Its copy is saved in ' + st.backup.where + ', and before anything is written Homie checks that the Car Thing plugged in is the one that copy came from. A different Car Thing is never written to on the strength of it: it gets its own copy first.', 'warn');
          same.appendChild(button('Start again with a different one', startOver, 'small'));
          body.push(same);
        }
        if (st.reason === 'no-backup') {
          body.push(notice('Homie has no complete copy of this Car Thing to go on, so it needs one before installing. Put it in USB mode again.', 'warn'));
        }
        if (st.reason === 'other-unit') {
          body.push(notice('That was a different Car Thing from the one copied before, so nothing was written. Put it in USB mode again and it gets its own copy first.', 'warn'));
        }
        if (st.reason === 'cable') {
          body.push(notice('Change the cable, or move it to another USB socket on this computer with no hub in between, and then plug the Car Thing in.', 'warn'));
        }
        body.push(thing([1, 4], 'dark'));
        body.push(plugSteps('Unplug the Car Thing if it is plugged in.'));
        body.push(darkRule());
        if (st.plugs > 0) body.push(bandTip());
        // On Windows, the first time on this computer, the driver comes first.
        var next = function () { st.plugs++; leaveJoin(); go('connect', onWindows() && !driverDone() ? 'driver' : 'ready'); };
        return {
          title: 'Put the Car Thing in USB mode',
          body: body,
          actions: st.added || st.backup
            ? [button('The screen is dark. Next', next, 'main')]
            : [button('The screen is dark. Next', next, 'main'), button('Back', function () { go('check', 'ok'); })],
          guide: st.backup || st.resume || st.reason ? 'usbAgain' : 'usb'
        };
      },

      connect: function () {
        var body = [], key = 'connect';
        var toUsb = button('Back to USB mode', function () { leaveJoin(); go('usb'); });
        var choose = button('Find my Car Thing', connect, 'main');
        var win = onWindows();
        // Leaving for the driver steps ends any try at connecting that is
        // under way: its answer, when it comes, is not acted on.
        var toDriver = function () { leaveJoin(); go('connect', 'driver'); };
        // Windows only: the WinUSB driver, set once with Zadig.
        if (st.phase === 'driver') {
          var onward = function () { markDriver(); st.plugs++; go('connect', 'ready'); };
          return {
            title: 'First time on this computer: give Windows a driver for it',
            body: [
              para('Windows does not let a browser open the Car Thing until a small driver called WinUSB is set for it. It is done once on each Windows computer, with a free tool called Zadig. Macs, Chromebooks and Linux computers do not need this.'),
              steps([
                'Leave the Car Thing plugged in as it is now: in USB mode, with its screen dark.',
                ['Get Zadig from its own site and run it. There is nothing to install. Windows asks whether to let it make changes: say yes.', address('https://zadig.akeo.ie')],
                ['In Zadig\u2019s list of devices, pick the Car Thing. It is usually called ', strong('GX-CHIP'), '. If the list is empty, open Zadig\u2019s Options menu and tick List All Devices. If you are not sure which one it is, it is the one whose USB ID reads ', strong('1B8E C003'), '.'],
                ['Check that the driver it is about to set is ', strong('WinUSB'), ', then press Install Driver (the button may say Replace Driver) and wait for it to finish. It can take a minute.'],
                'Unplug the Car Thing and plug it back in, holding buttons 1 and 4 before the cable goes in, as before. The screen stays dark.'
              ]),
              notice('In Zadig, change only the Car Thing. Setting this driver on anything else, such as a keyboard or a mouse, can stop that device working.', 'warn'),
              para('The one driver covers both of the ways the Car Thing shows up while Homie works on it, so this is never needed again on this computer.', 'hw-quiet')
            ],
            actions: [button('The driver is set and it is plugged back in. Next', onward, 'main'),
              button('This computer already has it', function () { markDriver(); go('connect', 'ready'); }),
              toUsb],
            guide: 'driver'
          };
        }
        if (st.phase === 'wrong' && st.reason === 'normal') {
          body.push(notice('That Car Thing is switched on normally, not in USB mode. Unplug it, hold buttons 1 and 4, and plug it in again.', 'bad'));
          return { title: 'Not in USB mode yet', body: body, actions: [button('Back to USB mode', function () { go('usb'); }, 'main')], guide: 'wrongMode' };
        }
        if (st.phase === 'wrong') {
          body.push(notice('That device did not answer the way a Car Thing in USB mode does' + (st.detail ? ' (it calls itself \u201c' + st.detail + '\u201d)' : '') + '. Nothing was done to it.', 'bad'));
          body.push(para('Unplug the Car Thing, put it in USB mode again, and choose it again. It is usually listed as GX-CHIP.'));
          return { title: 'That did not answer', body: body, actions: [button('Back to USB mode', function () { go('usb'); }, 'main'), choose], guide: 'wrongThing' };
        }
        if (st.phase === 'error') {
          if (st.reason === 'cancelled') {
            body.push(notice('Nothing was chosen, so nothing happened.'));
            key = 'notChosen';
          } else if (st.reason === 'busy' && win && !/in the middle of/i.test(st.detail)) {
            // "Busy" is also what a browser reports when it could not open
            // the device at all, and on Windows that is usually the driver.
            body.push(notice('The browser found the Car Thing and could not open it. On Windows the usual reason is that the WinUSB driver has not been set for it on this computer yet. Another tab or program that is using the Car Thing does the same.', 'bad'));
            return {
              title: 'Windows would not let the browser open it',
              body: body,
              actions: [button('Show me the driver steps', toDriver, 'main'), button('Back to USB mode', function () { go('usb'); })],
              guide: 'driverNeeded'
            };
          } else if (st.reason === 'busy') {
            body.push(notice('Something else is using the Car Thing. Close any other tab or program that talks to it, then unplug it and put it in USB mode again.', 'bad'));
            return { title: 'The Car Thing is busy', body: body, actions: [button('Back to USB mode', function () { go('usb'); }, 'main')], guide: 'inUse' };
          } else if (st.reason === 'lost') {
            body.push(notice('The Car Thing dropped off the cable. Put it in USB mode again. If it keeps happening, use another USB-C to USB-C cable, or another socket on the computer.', 'bad'));
            return { title: 'It dropped off the cable', body: body, actions: [button('Back to USB mode', function () { go('usb'); }, 'main')], guide: 'dropped' };
          } else if (st.reason === 'unsupported') {
            body.push(notice('This browser would not open the Car Thing.', 'bad'));
            return { title: 'This browser would not open it', body: body, actions: [button('Check this browser again', check, 'main'), toUsb], guide: 'checkBad' };
          } else {
            body.push(notice('That did not work' + (st.detail ? ': ' + st.detail : '.') + ' Nothing was changed on the Car Thing.', 'bad'));
            key = 'dropped';
          }
        }
        // One step under one button: first pick, restart, second pick.
        body.push(para('The browser asks you to pick the Car Thing twice. The first pick makes it restart into the mode Homie can copy from, and the second connects to it. One button does both:'));
        var join = joinCard('Find my Car Thing');
        body.push(join.list);
        body.push(join.status);
        body.push(para('If the browser\u2019s list is empty, the Car Thing is not in USB mode, or the cable cannot carry data. Go back a step and try again.', 'hw-quiet'));
        var acts = [join.button, toUsb];
        if (win) {
          body.push(para('On Windows: if the Car Thing is not in the list, or it is there and cannot be opened, the driver is the usual reason.', 'hw-quiet'));
          var driverBtn = button('Windows driver steps', toDriver);
          acts.push(driverBtn);
          joinUi.others = [driverBtn];
          paintJoin();
        }
        return {
          title: 'Find the Car Thing',
          body: body,
          actions: acts,
          guide: st.join === 'again' ? 'again' : (st.join === 'restarting' ? 'restarting' : (st.join ? 'choosing' : key))
        };
      },

      backup: function () {
        var name = st.device && st.device.name ? st.device.name : 'the Car Thing';
        if (st.phase === 'running') {
          var stop = button(st.stopping ? 'Stopping\u2026' : 'Stop the copy', stopBackup);
          stop.disabled = st.stopping;
          return {
            hot: 'COPYING \u00b7 DO NOT UNPLUG',
            title: 'Do not unplug the Car Thing',
            body: [
              para('or close this page. Homie is copying what is on it to this computer.', 'hw-hot-sub'),
              progressBar(),
              copyStatus(),
              darkScreen(),
              para('Saving to ' + st.where + '. Leave this tab open and in front until this page says the copy is complete. Behind another tab or window it can run much slower, and the computer may go to sleep.', 'hw-quiet')
            ],
            actions: [stop], guide: st.stalled ? 'backupStall' : (st.careful ? 'backupCareful' : 'backingUp')
          };
        }
        if (st.phase === 'done' && st.backup) {
          return {
            title: 'The copy is complete and checked',
            body: [
              para(st.backup.parts + ' parts, ' + size(st.backup.bytes) + ', saved in ' + st.backup.where + '.' +
                (st.backup.resumed ? ' ' + st.backup.resumed + ' of the parts were kept from before it stopped.' : '') +
                (st.backup.losts ? ' It needed plugging in again ' + times(st.backup.losts) + '.' : '') +
                (st.backup.recovered ? ' The connection hiccuped ' + times(st.backup.recovered) + ' and came back by itself.' : '')),
              notice('Keep that folder somewhere safe. It is the only way to put this Car Thing back as it was, and it belongs to this one Car Thing.')
            ].concat(keepEarlier()),
            actions: [button('Next: install Homie', function () { go('flash', ''); }, 'main')], guide: 'backupDone'
          };
        }
        // Hands are needed: the link stopped and would not come back (or the
        // page was reloaded, or the wrong Car Thing was plugged in). The
        // steps, what is safe, and one button that finds it and carries on.
        if (st.phase === 'replug') {
          var lost = st.reason === 'lost', reload = st.reason === 'reload', swap = st.reason === 'swap';
          var safe = safeLine();
          var card = [];
          var e = st.joinError;
          if (e && e.code === 'cancelled') card.push(notice('Nothing was picked, so nothing happened. Press the button to try again.'));
          else if (e && e.code === 'normal') {
            card.push(notice('Its screen lit up: it has started up normally and is not in USB mode. Unplug it and plug it in again, holding both buttons before the cable goes in. Starting up can change what is on it; Homie checks that before it carries on.', 'bad'));
          } else if (e && e.code === 'unknown') {
            // A Car Thing left plugged in after its connection stopped is
            // there, and not answering: only a fresh plug-in rouses it.
            card.push(notice('It is there, but it is not answering. Unplug the Car Thing and plug it back in, holding both buttons before the cable goes in.', 'bad'));
          } else if (e) {
            card.push(notice('That did not work' + (e.detail ? ': ' + e.detail : '.') + ' Unplug the Car Thing and plug it in again, holding both buttons.', 'bad'));
          }
          if (lost) {
            card.push(notice('The connection to the Car Thing stopped, and Homie could not get it back without you. Nothing is lost and nothing on the Car Thing has changed. ' +
              safe + 'The copy carries on from there, in the same folder (' + st.where + ').'));
            // A second time: say what else to try. The copy goes on either way.
            if (st.losts >= 2) {
              card.push(notice('That is ' + times(st.losts) + ' now. Before plugging it back in, change something: another USB-C to USB-C cable, another USB socket on this computer, and no hub in between (or a different hub). The copy carries on either way.', 'warn'));
            }
          } else if (reload) {
            card.push(notice(safe + (st.saved && st.saved.none ? 'It is the same folder as before (' + st.where + ').' : 'The copy carries on from there, in the same folder (' + st.where + ').')));
            card.push(para('If the Car Thing is still plugged in and its screen is dark, leave it as it is and press the button. Otherwise:'));
          } else if (swap) {
            card.push(notice('Unplug the Car Thing that is plugged in now, and plug in the one the copy was started from. ' + safe));
          }
          card.push(thing([1, 4], 'dark'));
          card.push(plugSteps(reload ? 'Unplug the Car Thing.' : (swap ? 'Take the right Car Thing.' : 'Unplug the Car Thing.')));
          card.push(darkRule());
          card.push(bandTip());
          var back = joinCard(reload ? 'Find my Car Thing' : 'It\u2019s plugged back in', false);
          card.push(para('Then press the button. The browser asks you to pick it, twice if it restarts, and the copy carries on by itself as soon as it is found.', 'hw-quiet'));
          card.push(back.status);
          var acts = [back.button];
          if (lost && chimeTimer && !st.quiet) {
            acts.push(button('Stop the sound', function () { st.quiet = true; clearInterval(chimeTimer); chimeTimer = null; render(); }));
          }
          acts.push(button('Start a new copy instead', function () { stopCall(); forgetCopy(); leaveJoin(); go('usb'); }));
          return {
            call: lost ? 'PLUG THE CAR THING BACK IN' : '',
            title: lost ? 'Plug the Car Thing back in' : (reload ? 'Carry on with the backup you started' : 'Plug in the Car Thing the copy was started from'),
            body: card,
            actions: acts,
            guide: st.join === 'again' ? 'again' : (st.join === 'restarting' ? 'restarting' : (st.join ? 'choosing'
              : (reload ? 'pickUp' : (swap ? 'swap' : (st.losts >= 2 ? 'replugAgain' : 'replug')))))
          };
        }
        // The Car Thing on the cable is not the one the unfinished copy was
        // reading, or it has started up since. The person decides; neither
        // way is taken for them.
        if (st.phase === 'changed') {
          var two = el('ul', 'hw-two');
          two.appendChild(el('li', null, 'A different Car Thing is plugged in.'));
          two.appendChild(el('li', null, 'Or it is the same Car Thing, and it has started up normally since the copy began: its screen lit up at some point. Starting up changes what is on it, so the part already copied no longer matches it.'));
          return {
            title: 'This is not the Car Thing the copy was reading',
            body: [
              notice('Nothing was touched and nothing has been thrown away. Homie stopped because the Car Thing plugged in does not match the unfinished copy in ' + st.where + '.', 'warn'),
              para('That happens in one of two ways:'),
              two,
              para('If the wrong one is plugged in, swap it and the copy carries on. If this is the right one and it started up, the copy has to begin again.'),
              notice('Starting again with this one cannot use ' + (st.saved && st.saved.bytes ? 'the ' + size(st.saved.bytes) + ' already copied' : 'what was already copied') + '. It begins from the first part, in the same folder.')
            ],
            actions: [button('Let me plug the right one in', function () { forgetDevice(); st.join = ''; st.picks = 0; st.joinError = null; go('backup', 'replug', 'swap'); }, 'main'),
              button('Start again with this one', function () { backup(true, true); })],
            guide: 'changed'
          };
        }
        // Its own software is gone, so there is nothing to copy. Not the end
        // of the road for one an install was started on.
        if (st.phase === 'gone') {
          return {
            title: 'There is nothing on this Car Thing that can be copied',
            body: [
              // What is known is what the engine said, and no more.
              notice(st.reason === 'begun'
                ? 'An install on this Car Thing was begun from this browser and did not finish, so what is on it now is no longer all its own software. Nothing has been changed now.'
                : st.reason === 'unsure'
                  ? 'Homie looked at this Car Thing and did not find a Car Thing\u2019s own layout on it. Nothing has been changed now.'
                  : 'Homie looked at this Car Thing and found the layout this Homie\u2019s installer writes, not a Car Thing\u2019s own: an install has been started on it, or finished. Nothing has been changed now.', 'warn'),
            ].concat(st.reason === 'begun' ? [
              // Begun on, and still showing a Car Thing's own layout: only
              // the copy made before that install opens the way.
              para('Homie can finish that install once it has been shown the copy that was made of this Car Thing before it. Homie reads the copy and checks it against the Car Thing.'),
              para('If you no longer have that copy, the browser cannot finish this one.', 'hw-quiet'),
              manualWay()
            ] : [
              para('If an install on it was started and did not finish, Homie can finish it: it looks at the Car Thing again first and asks before it writes.'),
              para('If you still have the copy that was made of it before that install, keep it. It is the only way to put this Car Thing back as it left the factory. You can show Homie where it is.'),
              para('If it already runs Homie, it needs nothing from here: a panel updates itself from the hub. Unplug it and give it power.', 'hw-quiet')
            ]),
            actions: st.reason === 'begun'
              ? [button('Show Homie the copy you made before', pointAtCopy, 'main'), button('Start again with a different one', startOver)]
              : [button('An install on it did not finish. Go on', function () { finishWithoutCopy(); }, 'main'),
                button('Show Homie its copy first', pointAtCopy),
                button('Start again with a different one', startOver)],
            guide: 'gone'
          };
        }
        if (st.phase === 'failed') {
          var why = st.reason === 'stopped' ? 'You stopped the copy.'
            : st.reason === 'lost' ? 'The Car Thing dropped off the cable part-way through.'
            : st.reason === 'verify' ? 'The copy was checked against the Car Thing and did not match.'
            : st.reason === 'busy' ? 'Something else was using the Car Thing.'
            : 'The copy stopped' + (st.detail ? ': ' + st.detail : '.');
          var body = [
            notice(why + ' Nothing has been changed on the Car Thing, and Homie will not install without a complete copy.', st.reason === 'stopped' ? '' : 'bad')
          ];
          if (st.resume) {
            // The cable dropped: the parts already checked are kept.
            body.push(para('The parts already copied and checked are kept. Unplug the Car Thing, put it in USB mode again, and the copy carries on from where it stopped, in the same folder (' + st.resume.where + ').'));
            body.push(para('If it drops again, use another USB-C to USB-C cable, or another socket on the computer, with no hub or adapter in between.', 'hw-quiet'));
            return {
              title: 'The cable dropped part-way',
              body: body,
              actions: [button('Plug it back in and carry on', function () { go('usb'); }, 'main'),
                button('Start a new copy instead', function () { st.resume = null; go('usb'); })],
              guide: 'backupFailed'
            };
          }
          body.push(para('A copy that stopped part-way is no use. The unfinished folder (' + st.where + ') can be deleted.'));
          if (st.reason !== 'stopped') {
            body.push(para('Unplug the Car Thing and put it in USB mode again. If this happens twice, use another USB-C to USB-C cable, or another socket on the computer, with no hub or adapter in between.'));
          }
          return {
            title: st.reason === 'stopped' ? 'The copy was stopped' : 'The copy did not finish',
            body: body,
            actions: [button('Back to USB mode', function () { go('usb'); }, 'main')],
            guide: st.reason === 'stopped' ? 'backupStopped' : 'backupFailed'
          };
        }
        // The cable dropped out of a copy, and the Car Thing is back.
        if (st.resume) {
          return {
            title: 'Carry on with the copy',
            body: [
              para('Connected to ' + name + '. The copy that stopped is in ' + st.resume.where + '. The parts already copied and checked are kept, and the rest are copied now.'),
              notice('If this is not the Car Thing that copy was started from, Homie notices and starts its copy from the beginning.')
            ],
            actions: [button('Carry on with the copy', function () { backup(true); }, 'main'),
              button('Start a new copy instead', function () { st.resume = null; go('backup', 'ready'); })],
            guide: 'carryOn'
          };
        }
        var first = [para('Connected to ' + name + '. Before anything is changed, Homie copies everything that is on it onto this computer: a few gigabytes.'),
          para('On most Car Things that takes 7 to 10 minutes. If the connection hiccups, Homie switches to a slower, careful way and carries on. A Car Thing whose connection will not stay up can take 40 minutes and may need plugging in again part-way. Homie keeps what it has already copied each time.'),
          para('You choose a folder once, such as Documents, and Homie makes a new folder inside it for this Car Thing.'),
          para('The browser may ask to show notifications. Say yes and Homie can call you back if the Car Thing needs you, and tell you when the copy is done.', 'hw-quiet'),
          // The engine knows an install was begun on it only from this
          // browser's own notes, or once an installer's layout is on it.
          para('If an install on this Car Thing was ever started from another computer or browser and stopped early, the copy made now is of it as it is today, not as it left the factory. Keep the copy made before that install as well.', 'hw-quiet')];
        // A browser on Windows cannot reset a USB device, which is the
        // engine's stronger way of rousing one that has stopped.
        if (onWindows()) first.splice(2, 0, para('On Windows a connection that stops usually cannot be got back without you, so expect to be asked to plug the Car Thing in again each time it happens.'));
        if (st.reason === 'no-backup') first.unshift(notice('Homie has no complete copy of this Car Thing to go on, so it needs one before installing.', 'warn'));
        else if (st.reason === 'no-folder') first.unshift(notice('No folder was chosen. Nothing has happened yet.'));
        else if (st.reason === 'refused') first.unshift(notice('The copy could not be made' + (st.detail ? ': ' + st.detail : '.') + ' Nothing has been changed on the Car Thing.', 'bad'));
        else if (st.reason === 'folder') first.unshift(notice('The copy could not be saved there' + (st.detail ? ': ' + st.detail : '.') + ' Nothing has been changed on the Car Thing. Choose another folder, such as Documents.', 'bad'));
        // The engine found this to be a different Car Thing from the one copied.
        if (st.earlier) {
          first.unshift(notice('This is a different Car Thing from the one copied before, and its own software is still on it, so nothing was written. It gets its own copy first.' +
            (st.earlier.where ? ' The earlier copy, in ' + st.earlier.where + ', belongs to the other one: keep it.' : ''), 'warn'));
        } else if (st.reason === 'other-unit') {
          first.unshift(notice('This Car Thing still has its own software on it, so nothing was written. It gets a copy first.', 'warn'));
        }
        first.push(notice('Keep the copy. It is the only way to put this Car Thing back as it was.'));
        return {
          title: 'Save a copy of the Car Thing first',
          body: first,
          actions: [button('Choose where to keep it', function () { backup(); }, 'main')],
          guide: st.earlier ? 'otherOne' : (st.phase === 'found' ? 'found' : 'backup')
        };
      },

      flash: function () {
        if (st.phase === 'running') {
          return {
            // Over a connection that was made again, the engine checks first.
            hot: st.session ? 'INSTALLING \u00b7 DO NOT UNPLUG' : 'CHECKING \u00b7 DO NOT UNPLUG',
            title: 'Do not unplug the Car Thing',
            body: [
              para('or close this page. Homie is being installed on it, which takes ten minutes or more.', 'hw-hot-sub'),
              progressBar(),
              installStatus(),
              darkScreen(),
              para('Leave this tab open and in front until this page says the install has finished. Behind another tab or window the computer may go to sleep.', 'hw-quiet')
            ],
            actions: [], guide: st.stalled ? 'flashStall' : 'flashing'
          };
        }
        // Hands are needed: the link stopped during an install and would
        // not come back, or the page was reloaded with a copy finished or an
        // install under way. Always the same Car Thing: a re-flash is no way
        // past "this is a different one", and the engine refuses it.
        if (st.phase === 'replug') {
          var dropped = st.reason === 'lost', midway = st.reason === 'reload';
          var folder = st.backup ? st.backup.where : st.where;
          var card = [];
          var e = st.joinError;
          if (e && e.code === 'cancelled') card.push(notice('Nothing was picked, so nothing happened. Press the button to try again.'));
          else if (e && e.code === 'normal') {
            card.push(notice('Its screen lit up, so it is not in USB mode. Unplug it and plug it in again, holding both buttons before the cable goes in.', 'bad'));
          } else if (e && e.code === 'unknown') {
            card.push(notice('It is there, but it is not answering. Unplug the Car Thing and plug it back in, holding both buttons before the cable goes in.', 'bad'));
          } else if (e) {
            card.push(notice('That did not work' + (e.detail ? ': ' + e.detail : '.') + ' Unplug the Car Thing and plug it in again, holding both buttons.', 'bad'));
          }
          var sofar = st.flashSaved && st.flashSaved.total ? ' About ' + size(st.flashSaved.done) + ' of ' + size(st.flashSaved.total) + ' had been written.' : '';
          if (dropped || midway) {
            card.push(notice((dropped
              ? 'The connection stopped while Homie was being installed, and Homie could not get it back without you. '
              : 'An install on a Car Thing was under way when this page was last open, and did not finish. ') +
              'The Car Thing is part-written, so it will not start up until the install has finished. ' + (st.backup && st.backup.none ? 'Nothing more is lost by that.' : 'Nothing is lost: the copy of its own software is safe in ' + folder + '.')));
            card.push(notice('Plug the same Car Thing back in and the install carries on from where it stopped.' + sofar + ' Homie looks at the Car Thing first, asks you to confirm it is the same one, and checks that what it wrote is still in place.'));
            if (st.flashLosts >= 2) {
              card.push(notice('That is ' + times(st.flashLosts) + ' now. Before plugging it back in, change something: another USB-C to USB-C cable, another USB socket on this computer, and no hub in between (or a different hub). A Car Thing whose connection keeps stopping may need this several more times. Each time, the install picks up where it left off.', 'warn'));
            } else {
              card.push(para('A Car Thing whose connection keeps stopping may need this more than once. Each time, the install picks up where it left off.', 'hw-quiet'));
            }
          } else {
            card.push(notice('A copy of a Car Thing was finished earlier, in ' + folder + ', and Homie has not been installed on it yet. Plug that same Car Thing in to carry on.'));
            card.push(para('Homie reads the copy again, and then checks that the Car Thing plugged in is the one it came from, before it writes anything.', 'hw-quiet'));
          }
          if (!dropped) card.push(para('If the Car Thing is still plugged in and its screen is dark, leave it as it is and press the button. Otherwise:'));
          card.push(thing([1, 4], 'dark'));
          card.push(plugSteps('Unplug the Car Thing.'));
          card.push(darkRule());
          card.push(bandTip());
          var back = joinCard(dropped ? 'It\u2019s plugged back in' : 'Find my Car Thing', false);
          card.push(para('Then press the button. The browser asks you to pick it, twice if it restarts, and ' + (st.reason === 'reload-ready' ? 'Homie goes on to check the copy.' : 'Homie goes on from there, with one question for you on the way.'), 'hw-quiet'));
          card.push(back.status);
          var acts = [back.button];
          if (dropped && chimeTimer && !st.quiet) {
            acts.push(button('Stop the sound', function () { st.quiet = true; clearInterval(chimeTimer); chimeTimer = null; render(); }));
          }
          if (!dropped) acts.push(button('Leave it', function () { dropStored(); startOver(); }));
          return {
            call: dropped ? 'PLUG THE CAR THING BACK IN' : '',
            title: dropped ? 'Plug the Car Thing back in' : (midway ? 'Carry on with the install' : 'Carry on to installing'),
            body: card,
            actions: acts,
            guide: st.join === 'again' ? 'again' : (st.join === 'restarting' ? 'restarting' : (st.join ? 'choosing'
              : (dropped ? (st.flashLosts >= 2 ? 'replugAgain' : 'flashReplug') : (midway ? 'flashPickUp' : 'copyReady'))))
          };
        }
        // After a reload: the engine is reading the copy made earlier.
        if (st.phase === 'checking') {
          return {
            title: 'Checking the copy made earlier',
            body: [
              para('Homie is reading the copy in ' + st.where + ' again, to be sure all of it is there, before anything is written. Nothing is being changed on the Car Thing.'),
              progressBar()
            ],
            actions: [], guide: 'checkingCopy'
          };
        }
        // The engine cannot place what is on this Car Thing.
        if (st.phase === 'stuck') {
          var stuck = [
            notice('Nothing was written. This Car Thing does not hold a Car Thing\u2019s own layout, and it does not hold the one this Homie\u2019s installer writes, so Homie cannot tell what it would be writing over, and will not.', 'bad'),
            para('That can be other software, a different build of Homie, or a layout that is damaged or missing. The browser cannot finish this one.'),
            manualWay()
          ];
          if (st.backup && st.backup.where) stuck.push(notice('The copy in ' + st.backup.where + ' is untouched. Keep it.'));
          return {
            title: 'The browser cannot finish this Car Thing',
            body: stuck,
            actions: [button('Start again with a different one', startOver, 'main')],
            guide: 'stuck'
          };
        }
        if (st.phase === 'nocopy') {
          var kind = st.restore ? st.restore.kind : '';
          var pointed = !!(st.restore && st.restore.pointed);
          var out = pointed ? [button('Choose another folder', pointAtCopy, 'main'), button('Check that folder again', verifyStored)]
            : [button('Check the folder again', verifyStored, 'main')];
          if (kind === 'ready') {
            out.push(button('Make a new copy of this Car Thing', function () { st.restore = null; memory.clear(); go('backup', 'ready'); }));
          }
          // A folder the person pointed at is nothing to do with what is remembered.
          out.push(pointed ? button('Start again with a different one', startOver) : button('Leave it', function () { dropStored(); startOver(); }));
          return {
            title: 'That folder does not hold a complete copy',
            body: [
              notice('The copy in ' + st.where + ' could not be used' + (st.detail ? ': ' + st.detail : '.') + ' Nothing was written to the Car Thing.', 'bad'),
              para('Homie does not write to a Car Thing without a complete copy of its own software to hand. If the folder was moved or changed, put it back as it was and check again.')
            ],
            actions: out, guide: 'noCopy'
          };
        }
        var where = st.backup ? st.backup.where : '';
        var again = 'It does not need another copy: the one already made is of this Car Thing as it was.';
        // The engine could not match this Car Thing to a copy, and an install
        // had begun on this page: is this that Car Thing?
        if (st.phase === 'ask') {
          var chose = !!(st.backup && st.backup.pointed);
          // No copy of it on this page: the engine's look at the Car Thing
          // is what stands behind this, and the person is told what it means.
          if (st.backup && st.backup.none) {
            return {
              title: 'Finish the install on this Car Thing?',
              body: [
                para('Homie looks at the Car Thing first, and writes only if it finds that a Car Thing\u2019s own software is no longer on it. If its own software is still there, nothing is written and it gets a copy first.'),
                // Reached only on flash()'s "unmatched" for this Car Thing:
                // it carries the installer's layout, so its own software is gone.
                notice('Homie found the installer\u2019s layout on this Car Thing, so what was on it before is already gone. There is no copy of its own software on this page. If you do not have one anywhere, it can never be put back to how it left the factory; finishing the install loses nothing more than that.', 'warn'),
                para('If you do have the copy that was made of it, show Homie where it is first, so it is named here and remembered.', 'hw-quiet')
              ].concat(keepEarlier()),
              actions: [button('Finish the install', function () { flash(true); }, 'main'),
                button('Show Homie its copy first', pointAtCopy),
                button('Start again with a different one', startOver)],
              guide: 'askSame'
            };
          }
          return {
            title: chose ? 'Is that the copy of this Car Thing?' : 'Is this the Car Thing you were just installing on?',
            body: [
              para('Before writing anything, Homie checks that the Car Thing plugged in is the one it copied. This one has nothing left to check against. That is what an install leaves behind, finished or not, so it is expected for ' + (chose ? 'a Car Thing an install was started on.' : 'the Car Thing you were just installing on.')),
              notice('Carry on only if this is that same Car Thing, the one copied to ' + where + '. Installing again is then safe: its own software is already saved in that folder.', 'warn'),
              para('If it is any other Car Thing, stop here. Homie cannot tell that a copy of it exists, so it will not write to it.')
            ],
            actions: [button(chose ? 'Yes, that is its copy. Finish the install'
                : (st.flashSaved && st.flashSaved.done ? 'It is the same one. Carry on with the install' : 'It is the same one. Install again'), function () { flash(true); }, 'main'),
              button(chose ? 'No, or I am not sure' : 'It is a different one', startOver)],
            guide: 'askSame'
          };
        }
        // The same, with no install begun on this page to explain it.
        if (st.phase === 'unmatched') {
          return {
            title: 'Homie cannot tell which Car Thing this is',
            body: [
              notice('Nothing was written. Before writing, Homie checks that the Car Thing plugged in is the one it copied, and this one has nothing left to check against.', 'bad'),
              para('That is what an install leaves behind, finished or not: it already runs Homie, or an install on it stopped part-way at some other time. Homie could not match it to the copy made on this page.'),
              para('If an install on it stopped part-way, Homie can finish it. If you still have the copy that was made of it before, show Homie where it is first.'),
              para('If it already runs Homie, it does not need this: a panel updates itself from the hub. Unplug it and give it power.', 'hw-quiet')
            ],
            // The engine's answer about this very Car Thing is what is on
            // screen, so the question can follow it directly.
            actions: [button('An install on it did not finish. Go on', function () { finishWithoutCopy(true); }, 'main'),
              button('Show Homie its copy first', pointAtCopy),
              button('Start again with a different one', startOver)],
            guide: 'cannotTell'
          };
        }
        if (st.phase === 'failed' && !st.wrote) {
          return {
            title: 'The install did not start',
            body: [
              notice((st.reason === 'lost' ? 'The Car Thing dropped off the cable before the install got going.' : 'The install could not start' + (st.detail ? ': ' + st.detail : '.')) +
                ' ' + unwritten(), 'bad'),
              para(copyLine()),
              para('Unplug the Car Thing, put it in USB mode again and install again. ' + again)
            ],
            actions: [button('Back to USB mode', function () { backToUsb(''); }, 'main')], guide: st.untouched ? 'flashNotStarted' : 'flashUnsure'
          };
        }
        if (st.phase === 'failed') {
          var why = st.reason === 'lost' ? 'The Car Thing dropped off the cable while Homie was being installed.'
            : st.reason === 'verify' ? 'What was written to the Car Thing did not match the installer.'
            : st.reason === 'busy' ? 'Something else was using the Car Thing.'
            : 'The install stopped' + (st.detail ? ': ' + st.detail : '.');
          return {
            title: 'The install stopped part-way',
            body: [
              notice(why + ' The Car Thing is only half-written, so it will not start properly yet.', 'bad'),
              para(copyLine()),
              para('Unplug the Car Thing, put it in USB mode again and install again. ' + again + ' If this happens twice, use another USB-C to USB-C cable, or another socket on the computer.')
            ],
            actions: [button('Back to USB mode', function () { backToUsb(''); }, 'main')], guide: 'flashFailed'
          };
        }
        var ready = [
          para(copyLine() + ' Installing replaces what is on the Car Thing with Homie. Each piece is read back after it is written, and the whole install takes a quarter of an hour or so.')
        ];
        // The Car Thing was unplugged since its copy was made: the engine
        // checks it is the same one before it writes.
        if (!st.session) {
          ready.push(notice('First Homie checks that this is the Car Thing that copy came from, which takes about twenty seconds. If it is a different one, nothing is written and it gets its own copy first.'));
        }
        // What the copy went through says something about the cable, and an
        // install has no way to carry on: it starts again from the first byte.
        var losts = st.backup ? st.backup.losts || 0 : 0, hiccups = st.backup ? st.backup.recovered || 0 : 0;
        var shaky = losts > 0;
        if (shaky) {
          ready.push(notice('During the copy this Car Thing\u2019s connection stopped ' + times(losts) + ' and it had to be plugged in again. Installing sends about 3 GB over the same cable. If the connection stops, Homie carries on from where it stopped once the Car Thing is plugged back in, but a connection like this one may mean plugging it in several times, and the Car Thing will not start up until an install has finished.', 'bad'));
          ready.push(notice('Before installing, change the cable or move it to another USB socket on this computer, with no hub in between. The copy is safe either way.', 'warn'));
        } else if (hiccups > 0) {
          ready.push(notice('During the copy the connection hiccuped ' + times(hiccups) + ' and came back by itself. If it stops during the install and stays stopped, the Car Thing has to be plugged in again and the install carries on from where it stopped. Use the most direct cable and socket you have.', 'warn'));
        }
        ready.push(notice('Once it starts: do not unplug the cable, do not close this tab, and do not let the computer go to sleep until it says it has finished.', 'warn'));
        // The last try did not start, and nothing was written.
        if (st.phase === 'ready' && st.reason) {
          ready.unshift(notice(st.wrote
            ? 'The install could not carry on' + (st.detail ? ': ' + st.detail : '.') + ' Nothing more was written. The Car Thing is still part-written from before, so it will not start up until an install has finished.'
            : 'The install could not start' + (st.detail ? ': ' + st.detail : '.') + ' ' + unwritten(), 'bad'));
        }
        var retry = st.phase === 'ready' && !!st.reason && st.retryReflash === true;
        return {
          title: 'Install Homie on this Car Thing',
          body: ready,
          // After a copy that needed replugging, sorting the cable out is the
          // thing to do first; installing anyway is still there.
          actions: shaky && !retry
            ? [button('Change the cable or socket first', function () { backToUsb('cable'); }, 'main'), button('Install with this cable anyway', function () { flash(); })]
            : [button(retry ? 'Carry on with the install' : 'Install Homie', function () { flash(retry); }, 'main')],
          guide: st.phase === 'ready' && st.reason ? (st.wrote ? 'flashHeld' : (st.untouched ? 'flashNotStarted' : 'flashUnsure')) : (shaky ? 'flashShaky' : (!st.session ? 'flashCheck' : (st.phase === 'found' ? 'found' : 'flash')))
        };
      },

      boot: function () {
        // First: off the computer and onto power. Then the wait.
        if (st.phase !== 'wait' && st.phase !== 'help') {
          return {
            title: 'Homie is installed. Now give it power',
            body: [
              notice('The install has finished, so it is safe to unplug the Car Thing now.'),
              steps([
                'Unplug the Car Thing from this computer.',
                'Plug it into power where it is going to live: a USB charger, or a USB socket that stays on.'
              ]),
              para('It starts by itself when it gets power. The first start is slow, and the next screen waits with you.', 'hw-quiet')
            ],
            actions: [button('It is plugged into power', function () { st.bootAt = Date.now(); go('boot', 'wait'); }, 'main')],
            guide: 'installed'
          };
        }
        if (!st.bootAt) st.bootAt = Date.now();
        var clock = el('p', 'hw-hot-sub');
        var tell = function () {
          var secs = Math.max(0, Math.floor((Date.now() - st.bootAt) / 1000));
          setText(clock, 'Waiting ' + Math.floor(secs / 60) + ':' + pad(secs % 60) + '. The first start takes several minutes.');
        };
        tell();
        ticker = setInterval(tell, 1000);
        var body = [
          clock,
          para('Its screen can stay dark, or show very little, for most of that time. That is normal. Do not unplug it.'),
          para(['When it says ', strong('Pair this panel'), ', with Homie cupping his ear, press the button below.'])
        ];
        if (st.phase === 'help') {
          body.push(notice('Still dark after ten minutes? Unplug it, count to ten, plug it in again and give it another ten minutes. If there is still nothing, install again: the copy of its own software is already saved.', 'warn'));
        }
        return {
          hot: 'FIRST START \u00b7 LEAVE IT PLUGGED IN',
          title: 'Leave it plugged in until Homie appears',
          body: body,
          actions: [button('It says Pair this panel', function () { go('pair'); }, 'main'),
            // A finished install that will not start is written again in full.
            st.phase === 'help' ? button('Install again', function () { st.fromStart = true; backToUsb('boot'); }) : button('It is still dark', function () { go('boot', 'help'); })],
          guide: st.phase === 'help' ? 'bootHelp' : 'boot'
        };
      },

      pair: function () {
        var body = [
          para('The panel reaches Homie over Bluetooth, through a phone or another Bluetooth bridge. Its own screen shows these same steps:'),
          thing([], 'pair'),
          steps([
            'On a phone, switch on Bluetooth tethering. It is with the phone\u2019s hotspot or connection sharing settings.',
            ['In the phone\u2019s Bluetooth settings, choose the name shown on the panel. It begins with ', strong('Homie Panel'), '.'],
            'Accept the pairing on the phone. There is nothing to press on the panel.',
            'Wait for the panel to show Homie\u2019s list of speakers.'
          ])
        ];
        if (st.phase === 'help') {
          body.push(notice('Still on Pair this panel? Check that Bluetooth tethering is switched on and the phone is close by, then choose the panel\u2019s name again in the phone\u2019s Bluetooth settings. The phone needs to be on the same network as Homie\u2019s hub.', 'warn'));
        }
        return {
          title: 'Pair it with a phone',
          body: body,
          actions: [button('It shows the speakers', function () { go('done'); }, 'main'),
            button('It still says Pair this panel', function () { go('pair', 'help'); })],
          guide: st.phase === 'help' ? 'pairHelp' : 'pair'
        };
      },

      done: function () {
        var body = [
          para('Pick a speaker on it and it is ready to use.'),
          para('From now on it updates itself from the hub. It never needs this cable again.')
        ];
        if (st.backup && !st.backup.none && st.backup.where) body.push(notice('Keep the folder with the copy of its own software (' + st.backup.where + ') in case you ever want it back as it was.'));
        keepEarlier().forEach(function (n) { body.push(n); });
        return {
          title: 'This Car Thing is a Homie panel',
          body: body,
          actions: [button('Back to the music', close, 'main'), button('Add another Car Thing', startOver)],
          guide: 'done'
        };
      }
    };

    /* ---------------------------------------------------------------- */
    /* Render                                                            */
    /* ---------------------------------------------------------------- */
    function render() {
      players.forEach(function (p) { try { p.destroy(); } catch (e) { /* gone */ } });
      players = [];
      progress = null;
      statusLine = null;
      joinUi = null;
      copyUi = null;
      installUi = null;
      clearInterval(ticker);
      ticker = null;
      var at = 0;
      STEPS.forEach(function (s, i) { if (s.id === st.step) at = i; });
      items.forEach(function (li, i) {
        li.className = i < at ? 'is-done' : (i === at ? 'is-on' : '');
        if (i === at) li.setAttribute('aria-current', 'step'); else li.removeAttribute('aria-current');
      });

      var screen = SCREENS[st.step]();
      // The do-not-interrupt look: a band across the top, a warm background,
      // a moving bar along the bottom, and a bigger Homie in place of the list.
      // "Homie needs you" borrows the frame and changes the colour and the
      // words: nothing is running, and the thing to do is the opposite.
      var call = screen.call || '';
      var hot = screen.hot || call;
      root.classList.toggle('is-hot', !!hot);
      root.classList.toggle('is-call', !!call);
      root.classList.toggle('is-locked', !!st.busy);
      setText(band, hot);
      if (player) player.setScale(hot ? 5 : 4);
      clear(card);
      card.appendChild(el('div', 'hw-count', 'Step ' + (at + 1) + ' of ' + STEPS.length + (pretend ? ' \u00b7 rehearsal' : '')));
      var h = el('h1', null, screen.title);
      h.tabIndex = -1;
      card.appendChild(h);
      screen.body.forEach(function (n) { card.appendChild(n); });
      var actions = el('div', 'hw-actions');
      screen.actions.forEach(function (b) { actions.appendChild(b); });
      card.appendChild(actions);
      primary = screen.actions[0] && screen.actions[0].classList.contains('is-main') ? screen.actions[0] : null;
      main.scrollTop = 0;
      guide(screen.guide);
      syncRehearsal();
      // The keyboard goes to the thing to do next; Enter then does it.
      if (isOpen) { try { (primary && !primary.disabled ? primary : h).focus({ preventScroll: true }); } catch (e) { /* no focus */ } }
    }

    /* ---------------------------------------------------------------- */
    /* Open and close                                                    */
    /* ---------------------------------------------------------------- */
    function onKey(e) {
      if (!isOpen || e.key !== 'Escape') return;
      e.preventDefault();
      if (!st.busy) close();
    }
    function open() {
      if (isOpen) return;
      isOpen = true;
      root.hidden = false;
      host.classList.add('is-setup');
      document.addEventListener('keydown', onKey);
      // A finished one, or a device that was let go at the last close.
      if (st.step === 'done') startOver();
      else if (!st.device && (st.step === 'backup' || st.step === 'flash') && st.phase === 'replug') { guideKey = ''; render(); }
      else if (!st.device && (st.step === 'connect' || st.step === 'backup' || st.step === 'flash')) go('usb');
      else { guideKey = ''; render(); }
      // A copy that was under way when this page was last loaded.
      var asked = st;
      if (flasher && !st.resume && !st.backup && !st.restore) {
        memory.load().then(function (rec) {
          if (!rec || st !== asked || st.resume || st.backup || st.restore || st.busy) return;
          // A finished copy can only be picked up by an engine that can read it again.
          if ((rec.kind === 'ready' || rec.kind === 'install') && (!flasher || typeof flasher.checkBackup !== 'function')) return;
          st.unfinished = rec;
          if (isOpen && st.step === 'need') render();
        });
      }
    }
    function close() {
      if (!isOpen || st.busy) return;
      isOpen = false;
      forgetDevice();
      stopCall();
      root.hidden = true;
      host.classList.remove('is-setup');
      document.removeEventListener('keydown', onKey);
      clearTimeout(guideTimer);
      clearInterval(ticker);
      ticker = null;
      if (opts.onClose) opts.onClose();
    }
    closeBtn.addEventListener('click', close);

    return {
      open: open,
      close: close,
      isOpen: function () { return isOpen; },
      /* For tests and the address bar: where the flow is. */
      state: function () { return { step: st.step, phase: st.phase, reason: st.reason, busy: st.busy, backup: !!st.backup, session: st.session, resume: !!st.resume, earlier: !!st.earlier, added: st.added,
          join: st.join, losts: st.losts, recovered: st.recovered, careful: st.careful, stalled: st.stalled, unfinished: !!st.unfinished,
          flashLosts: st.flashLosts, flashRecovered: st.flashRecovered, restore: st.restore ? st.restore.kind : '' }; },
      destroy: function () {
        if (st.busy) setBusy('');
        forgetDevice();
        st = fresh();   // a job that ends now has no screen to report to
        stopCall();
        holdTitle('');
        try { if (audio && audio.close) audio.close(); } catch (e) { /* already closed */ }
        window.removeEventListener('beforeunload', onLeave);
        document.removeEventListener('keydown', onKey);
        clearTimeout(guideTimer);
        clearTimeout(slowTimer);
        clearInterval(ticker);
        clearInterval(titleTimer);
        players.forEach(function (p) { try { p.destroy(); } catch (e) { /* gone */ } });
        if (player) player.destroy();
        host.classList.remove('is-setup');
        if (root.parentNode) root.parentNode.removeChild(root);
      }
    };
  };
})(window.Homie = window.Homie || {});
