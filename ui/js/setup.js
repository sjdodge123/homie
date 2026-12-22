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
 * A backup belongs to the one Car Thing it was read from, and it only
 * counts for the device that is connected. Once that device has gone (an
 * install that stopped, the flow closed and reopened), whatever is connected
 * next is backed up again before anything is installed, unless the engine
 * positively says it is the same unit: the device carries an id, the backup
 * was made from a device with an id, and the two are equal. "Cannot tell"
 * is treated as "not the same". The earlier backup is not forgotten: the
 * screens say to keep it, and why (if it is the same Car Thing after an
 * install that stopped, the earlier one is the copy of it as it was).
 *
 * Connecting usually takes two picks in the browser's chooser. A Car Thing
 * fresh into USB mode is restarted by the engine into the mode that can be
 * read and written; the browser forgets a device that restarts, the engine
 * rejects with 'reconnect', and the flow asks for it to be picked once more.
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
    connect: { line: "Press the button, then pick it in the browser's list.", loop: ['idle/binoculars', 'listen'] },
    choosing: { line: 'Looking for it\u2026', loop: ['idle/binoculars', 'listen'] },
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
    backupDone: { line: 'Every part copied and checked. Keep that folder.', once: ['react/boost-trophy', 'cheer'], loop: ['idle/stand', 'idle'] },
    backupFailed: { line: "The copy didn't finish. Nothing on the Car Thing has changed.", once: ['oops', 'oops'], loop: ['idle/ponder', 'idle'] },
    backupStopped: { line: 'Stopped. Nothing on the Car Thing has changed.', loop: ['idle/ponder', 'idle'] },
    flash: { line: 'The copy is safe. Ready to install when you are.', loop: ['idle/stand', 'warm'] },
    flashing: { line: "Installing. Don't unplug it, and keep this page open.", loop: ['think', 'think'] },
    flashSlow: { line: "Still installing. The big part takes a while. Don't unplug it.", loop: ['think', 'think'] },
    flashFailed: { line: 'It stopped part-way. Your copy is safe, and we can go again.', once: ['oops', 'oops'], loop: ['idle/ponder', 'idle'] },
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
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  /* A fresh folder name for each backup: one folder per Car Thing. */
  function backupName() {
    var d = new Date();
    return 'car-thing-backup-' + d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) +
      '-' + pad(d.getHours()) + pad(d.getMinutes()) + pad(d.getSeconds());
  }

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

    function fresh() {
      return {
        step: 'need',
        phase: '',        // where in the step: each screen has its own
        reason: '',       // why the last thing did not work: an error code, or a word of the flow's own
        detail: '',       // the engine's own words about it, when it had any
        device: null,     // the connected device, from the engine
        backup: null,     // the finished backup of the connected device: { parts, bytes, where, id, tried }
        earlier: null,    // a backup from before that the install may not rely on: { where, tried, told }
        where: '',        // the folder the current backup is going to
        installer: null,  // { name, version } once the hub's installer has been seen
        busy: '',         // 'backup' | 'flash' while one is running
        stopping: false,  // the person pressed Stop during a backup
        wrote: false,     // an install that failed had begun writing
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
      var NAMES = { support: 'Browser check', connect: 'Choosing it', backup: 'The copy', flash: 'The install', ids: 'Tells one from another', pace: 'Each takes' };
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
    /* A second copy has been made because the flow could not tell whether
       this is the Car Thing it copied before, and an install had been tried
       on that one. If it is the same one, the first copy is the real one. */
    function keepEarlier() {
      if (!st.earlier || st.earlier.told || !st.earlier.tried) return [];
      return [notice('Keep the earlier folder too: ' + st.earlier.where + '. If this is the Car Thing whose install stopped, the earlier one is the copy of it as it was. The new one is of a half-installed Car Thing and is no use for going back.', 'warn')];
    }
    /* Said on both running screens: there is nothing on the Car Thing to look at. */
    function darkScreen() {
      return notice('The Car Thing\u2019s own screen stays dark while this happens. That is normal. This page is the only place that shows how it is going.');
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
      // The tab says so too, for anyone who has gone to another tab. The
      // page's own title changes with the song, so it is put back each second.
      clearInterval(titleTimer);
      if (st.busy) {
        if (!titleWas) titleWas = document.title;
        var warn = 'DO NOT UNPLUG \u00b7 ' + (st.busy === 'backup' ? 'copying' : 'installing');
        var hold = function () { if (document.title !== warn) { if (document.title.indexOf('DO NOT UNPLUG') !== 0) titleWas = document.title; document.title = warn; } };
        hold();
        titleTimer = setInterval(hold, 1000);
      } else if (titleWas) {
        document.title = titleWas;
        titleWas = '';
      }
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
    function connect() {
      if (st.phase === 'choosing') return;
      st.status = '';
      go('connect', 'choosing');
      var asked = st;
      var p;
      try {
        p = flasher.connect({
          base: opts.base,
          onStatus: function (status) {
            if (st !== asked || st.step !== 'connect' || st.phase !== 'choosing') return;
            st.status = STATUS[status] || '';
            if (statusLine) setText(statusLine, st.status);
          }
        });
      } catch (e) { p = Promise.reject(e); }
      Promise.resolve(p).then(function (device) {
        if (st !== asked || st.step !== 'connect') { try { flasher.disconnect(device); } catch (e) { /* gone */ } return; }
        syncRehearsal();
        if (!device || device.mode !== 'burn') {
          var name = device && device.name ? String(device.name) : '';
          try { flasher.disconnect(device); } catch (e) { /* gone */ }
          go('connect', 'wrong', device && device.mode === 'normal' ? 'normal' : 'unknown', name);
          return;
        }
        st.device = device;
        // A backup belongs to one Car Thing. An earlier one counts for this
        // device only if the engine positively says it is the same unit.
        // No id on either side is "cannot tell", and that is a no.
        if (st.backup) {
          var same = !!(st.backup.id && device.id && device.id === st.backup.id);
          if (!same) {
            st.earlier = { where: st.backup.where, tried: !!st.backup.tried, told: !!(st.backup.id && device.id) };
            st.backup = null;
            go('backup', 'found');
            return;
          }
        }
        go(st.backup ? 'flash' : 'backup', 'found');
      }, function (err) {
        if (st !== asked || st.step !== 'connect') return;
        syncRehearsal();
        // A Car Thing fresh into USB mode restarts into the mode that can be
        // read and written, and the browser then wants it picked again.
        if (err && err.code === 'reconnect') { go('connect', 'again'); return; }
        go('connect', 'error', (err && err.code) || 'failed', (err && err.message) || '');
      });
    }

    /* The folder the backup goes in: a new one, inside the one the person
       picks, so two Car Things never share a folder. */
    function pickFolder() {
      var name = backupName();
      if (pretend) return Promise.resolve({ handle: null, where: 'a pretend folder called ' + name });
      return window.showDirectoryPicker({ id: 'homie-backup', mode: 'readwrite', startIn: 'documents' }).then(function (dir) {
        return dir.getDirectoryHandle(name, { create: true }).then(function (sub) {
          return { handle: sub, where: dir.name + ' / ' + name };
        });
      });
    }

    function backup() {
      if (st.busy || !st.device) return;
      var asked = st;
      pickFolder().then(function (folder) {
        if (st !== asked || st.step !== 'backup' || st.busy) return;
        st.where = folder.where;
        st.stopping = false;
        stopper = typeof AbortController === 'function' ? new AbortController() : null;
        setBusy('backup');
        go('backup', 'running');
        var meter = createMeter();
        var seenParts = 0, perPart = false, lastDone = 0, lastPart = 0;
        var p;
        try {
          p = flasher.backup(st.device, {
            folder: folder.handle,
            signal: stopper ? stopper.signal : undefined,
            onProgress: function (g) {
              if (st !== asked || st.busy !== 'backup' || !g) return;
              seenParts = g.parts || seenParts;
              // done and total are meant to cover the whole backup. An engine
              // that counts each part from nothing is followed all the same.
              if (g.part > lastPart && lastPart && g.done < lastDone) perPart = true;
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
          if (!whole) { backupFailed('verify', ''); return; }
          st.backup = { parts: r.parts, bytes: r.bytes, where: st.where, id: (st.device && st.device.id) || null, tried: false };
          go('backup', 'done');
        }, function (err) {
          if (st !== asked) return;
          setBusy('');
          syncRehearsal();
          var code = (err && err.code) || 'failed';
          var message = (err && err.message) || '';
          // The engine says when only replugging will do. A cable that
          // dropped always needs it; a folder that could not be written
          // does not, so the person can pick another without starting over.
          var replug = !!(err && err.replug) || code === 'lost' || code === 'verify' || code === 'failed' || code === 'busy';
          if (st.stopping) backupFailed('stopped', '');
          else if (!replug && st.device) { st.backup = null; go('backup', 'ready', code === 'cancelled' ? 'no-folder' : 'folder', message); }
          else backupFailed(code, message);
        });
      }, function (err) {
        if (st !== asked || st.step !== 'backup') return;
        // Closing the folder chooser is not a failure.
        var name = err && err.name;
        go('backup', 'ready', name === 'AbortError' ? 'no-folder' : 'folder', name === 'AbortError' ? '' : ((err && err.message) || ''));
      });
    }
    function backupFailed(reason, detail) {
      st.backup = null;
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

    function flash() {
      // The rule: no backup, no install.
      if (st.busy || !st.device || !st.backup) return;
      var asked = st;
      st.backup.tried = true;   // from here on the Car Thing may no longer be as it was
      setBusy('flash');
      go('flash', 'running');
      var meter = createMeter();
      var p;
      try {
        p = flasher.flash(st.device, {
          base: opts.base,
          onProgress: function (g) {
            if (st !== asked || st.busy !== 'flash' || !g) return;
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
        forgetDevice();
        st.added++;
        st.bootAt = 0;
        go('boot');
      }, function (err) {
        if (st !== asked) return;
        setBusy('');
        syncRehearsal();
        var code = (err && err.code) || 'failed';
        var message = (err && err.message) || '';
        // Anything that goes wrong during the install is taken to have
        // happened after writing began, so the Car Thing is half-written,
        // unless the engine says in so many words that it had not (wrote:
        // false). Being wrong the other way would tell someone a half-written
        // Car Thing was untouched.
        st.wrote = !(err && err.wrote === false);
        var replug = st.wrote || !!(err && err.replug) || code === 'lost';
        // The engine keeps the rule too: it will not write without a backup
        // it has seen finish on this page.
        if (code === 'no-backup') {
          st.backup = null;
          if (replug || !st.device) backToUsb('no-backup');
          else go('backup', 'ready', 'no-backup');
          return;
        }
        // Nothing was written and the Car Thing is still there: try again from here.
        if (!replug && st.device) { go('flash', 'ready', code, message); return; }
        forgetDevice();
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
        return {
          title: 'What you need',
          body: [
            para('This turns a Spotify Car Thing into a Homie panel. It takes about half an hour, and most of that is waiting. Have these ready:'),
            items,
            notice('Nothing on the Car Thing is changed until the copy of its own software is complete and checked.')
          ],
          actions: [button('I have these', check, 'main')],
          guide: 'need'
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
        if (st.backup) {
          var lead = st.reason === 'boot' ? 'To install again, put the Car Thing back in USB mode. ' : '';
          // Only an engine that can tell one unit from another lets the copy
          // already made stand for the one plugged in next.
          var same = notice(st.backup.id
            ? lead + 'Plug in the same Car Thing as before: its copy is already saved in ' + st.backup.where + ', so this goes straight to installing. A different Car Thing gets its own copy first.'
            : lead + 'Homie cannot tell one Car Thing from another, so whichever one is plugged in next is copied again before anything is installed on it. Keep the copy already made, in ' + st.backup.where + '.' +
              (st.backup.tried ? ' If you plug the same one back in, that earlier copy is the one of it as it was.' : ''), 'warn');
          same.appendChild(button('Start again with a different one', startOver, 'small'));
          body.push(same);
        }
        if (st.reason === 'no-backup') {
          body.push(notice('Homie has no complete copy of this Car Thing to go on, so it needs one before installing. Put it in USB mode again.', 'warn'));
        }
        body.push(thing([1, 4], 'dark'));
        body.push(steps([
          'Unplug the Car Thing if it is plugged in.',
          ['Press and hold buttons ', strong('1'), ' and ', strong('4'), ': the two outer ones of the four long buttons on top.'],
          'Still holding them, plug the cable into the back of the Car Thing, with the other end in this computer.',
          'Count to three, then let go.'
        ]));
        body.push(notice('The screen stays dark. That is how you know it worked. If the screen lights up, unplug it and try again.'));
        return {
          title: 'Put the Car Thing in USB mode',
          body: body,
          actions: st.added || st.backup
            ? [button('The screen is dark. Next', function () { go('connect', 'ready'); }, 'main')]
            : [button('The screen is dark. Next', function () { go('connect', 'ready'); }, 'main'), button('Back', function () { go('check', 'ok'); })],
          guide: st.backup || st.reason ? 'usbAgain' : 'usb'
        };
      },

      connect: function () {
        var body = [], key = 'connect';
        var choose = button('Choose the Car Thing', connect, 'main');
        var toUsb = button('Back to USB mode', function () { go('usb'); });
        if (st.phase === 'choosing') {
          var waitLine = el('p', 'hw-waiting', 'Waiting for you to pick it in the browser\u2019s list');
          waitLine.appendChild(H.dots());
          statusLine = el('p', 'hw-quiet', st.status);
          return {
            title: 'Choose the Car Thing',
            body: [waitLine, para('A small list of USB devices has opened at the top of the browser. Pick the Car Thing and press Connect. In USB mode it is usually listed as GX-CHIP, not by its own name.'), statusLine],
            actions: [], guide: 'choosing'
          };
        }
        if (st.phase === 'again') {
          return {
            title: 'Pick it once more',
            body: [
              notice('That worked. The Car Thing has restarted into the mode Homie can copy from, and the browser asks again each time a device restarts.'),
              para('Press the button and pick it from the list again. It may have a different name this time, or none: it is the only one in the list.')
            ],
            actions: [button('Choose it again', connect, 'main'), toUsb], guide: 'again'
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
        body.push(para('Press the button below. The browser opens a small list of USB devices. Pick the Car Thing and press Connect. In USB mode it is usually listed as GX-CHIP, not by its own name.'));
        body.push(para('You will probably be asked to pick it twice: the first time makes the Car Thing restart into the mode Homie can copy from.'));
        body.push(para('If the list is empty, the Car Thing is not in USB mode, or the cable cannot carry data. Go back a step and try again.', 'hw-quiet'));
        return { title: 'Choose the Car Thing', body: body, actions: [choose, toUsb], guide: key };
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
              darkScreen(),
              para('Saving to ' + st.where + '. Keep the computer awake until this page says the copy is complete.', 'hw-quiet')
            ],
            actions: [stop], guide: 'backingUp'
          };
        }
        if (st.phase === 'done' && st.backup) {
          return {
            title: 'The copy is complete and checked',
            body: [
              para(st.backup.parts + ' parts, ' + size(st.backup.bytes) + ', saved in ' + st.backup.where + '.'),
              notice(keepEarlier().length
                ? 'Keep that folder, and read the next line about the earlier one.'
                : 'Keep that folder somewhere safe. It is the only way to put this Car Thing back as it was, and it belongs to this one Car Thing.')
            ].concat(keepEarlier()),
            actions: [button('Next: install Homie', function () { go('flash', ''); }, 'main')], guide: 'backupDone'
          };
        }
        if (st.phase === 'failed') {
          var why = st.reason === 'stopped' ? 'You stopped the copy.'
            : st.reason === 'lost' ? 'The Car Thing dropped off the cable part-way through.'
            : st.reason === 'verify' ? 'The copy was checked against the Car Thing and did not match.'
            : st.reason === 'busy' ? 'Something else was using the Car Thing.'
            : 'The copy stopped' + (st.detail ? ': ' + st.detail : '.');
          var body = [
            notice(why + ' Nothing has been changed on the Car Thing, and Homie will not install without a complete copy.', st.reason === 'stopped' ? '' : 'bad'),
            para('A copy that stopped part-way is no use. The unfinished folder (' + st.where + ') can be deleted.')
          ];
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
        var first = [para('Connected to ' + name + '. Before anything is changed, Homie copies everything that is on it onto this computer: a few gigabytes, which takes several minutes.'),
          para('You choose a folder, such as Documents, and Homie makes a new folder inside it for this Car Thing.')];
        if (st.reason === 'no-backup') first.unshift(notice('Homie has no complete copy of this Car Thing to go on, so it needs one before installing.', 'warn'));
        else if (st.reason === 'no-folder') first.unshift(notice('No folder was chosen. Nothing has happened yet.'));
        else if (st.reason === 'folder') first.unshift(notice('The copy could not be saved there' + (st.detail ? ': ' + st.detail : '.') + ' Nothing has been changed on the Car Thing. Choose another folder, such as Documents.', 'bad'));
        // A copy was made earlier on this page, and it does not count for this device.
        if (st.earlier) {
          first.unshift(notice(st.earlier.told
            ? 'This is a different Car Thing from the one copied before, so it gets its own copy first. The earlier copy, in ' + st.earlier.where + ', belongs to the other one: keep it.'
            : 'Homie cannot tell one Car Thing from another, so it will not install on the strength of the copy made earlier. This one is copied first. Keep the earlier copy, in ' + st.earlier.where + ', as well.' +
              (st.earlier.tried ? ' If this is the same Car Thing, the earlier copy is the one of it as it was, and the new one will be of a half-installed Car Thing.' : ''), 'warn'));
        }
        first.push(notice('Keep the copy. It is the only way to put this Car Thing back as it was.'));
        return {
          title: 'Save a copy of the Car Thing first',
          body: first,
          actions: [button('Choose where to keep it', backup, 'main')],
          guide: st.phase === 'found' ? 'found' : 'backup'
        };
      },

      flash: function () {
        if (st.phase === 'running') {
          return {
            hot: 'INSTALLING \u00b7 DO NOT UNPLUG',
            title: 'Do not unplug the Car Thing',
            body: [
              para('or close this page. Homie is being installed on it, which takes ten minutes or more.', 'hw-hot-sub'),
              progressBar(),
              darkScreen(),
              para('Keep the computer awake until this page says the install has finished.', 'hw-quiet')
            ],
            actions: [], guide: 'flashing'
          };
        }
        var where = st.backup ? st.backup.where : '';
        // Whether the copy already made will stand when it is plugged in again.
        var again = st.backup && st.backup.id
          ? 'It does not need another copy.'
          : 'Homie cannot tell one Car Thing from another, so it will be copied again first. Keep the copy already made: it is the one of this Car Thing as it was.';
        if (st.phase === 'failed' && !st.wrote) {
          return {
            title: 'The install did not start',
            body: [
              notice((st.reason === 'lost' ? 'The Car Thing dropped off the cable before anything was written.' : 'The install could not start' + (st.detail ? ': ' + st.detail : '.')) +
                ' Nothing was written to the Car Thing.', 'bad'),
              para('The copy of its own software is safe in ' + where + '.'),
              para('Unplug the Car Thing, put it in USB mode again and install again. ' + again)
            ],
            actions: [button('Back to USB mode', function () { backToUsb(''); }, 'main')], guide: 'flashNotStarted'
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
              para('The copy of its own software is safe in ' + where + '.'),
              para('Unplug the Car Thing, put it in USB mode again and install again. ' + again + ' If this happens twice, use another USB-C to USB-C cable, or another socket on the computer.')
            ],
            actions: [button('Back to USB mode', function () { backToUsb(''); }, 'main')], guide: 'flashFailed'
          };
        }
        var ready = [
          para('The copy of its own software is safe in ' + where + '. Installing replaces what is on the Car Thing with Homie. It takes ten minutes or more.'),
          notice('Once it starts: do not unplug the cable, do not close this tab, and do not let the computer go to sleep until it says it has finished.', 'warn')
        ];
        // The last try did not start, and nothing was written.
        if (st.phase === 'ready' && st.reason) {
          ready.unshift(notice('The install could not start' + (st.detail ? ': ' + st.detail : '.') + ' Nothing was written to the Car Thing.', 'bad'));
        }
        return {
          title: 'Install Homie on this Car Thing',
          body: ready,
          actions: [button('Install Homie', flash, 'main')],
          guide: st.phase === 'found' ? 'found' : (st.phase === 'ready' && st.reason ? 'flashNotStarted' : 'flash')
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
            st.phase === 'help' ? button('Install again', function () { backToUsb('boot'); }) : button('It is still dark', function () { go('boot', 'help'); })],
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
        if (st.backup && !keepEarlier().length) body.push(notice('Keep the folder with the copy of its own software (' + st.backup.where + ') in case you ever want it back as it was.'));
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
      var hot = screen.hot || '';
      root.classList.toggle('is-hot', !!hot);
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
      else if (!st.device && (st.step === 'connect' || st.step === 'backup' || st.step === 'flash')) go('usb');
      else { guideKey = ''; render(); }
    }
    function close() {
      if (!isOpen || st.busy) return;
      isOpen = false;
      forgetDevice();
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
      state: function () { return { step: st.step, phase: st.phase, reason: st.reason, busy: st.busy, backup: !!st.backup, earlier: !!st.earlier, added: st.added }; },
      destroy: function () {
        if (st.busy) setBusy('');
        forgetDevice();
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
