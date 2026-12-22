/*
 * Demo harness for index.html: buttons around the screens that trigger every
 * screen, mood and reaction. None of this ships to a device.
 *
 * Panel A is always shown. Beside it goes a second screen (a guest's phone,
 * another panel or a board). Each screen has its own hub connection and its
 * own Homie; they stay in step only because they are tuned in to the same
 * speaker and so receive the same events.
 */
(function () {
  'use strict';
  var H = window.Homie, S = H.sprites;
  var $ = function (id) { return document.getElementById(id); };

  var house = H.createMockHouse();
  var FIRST = house.zones[0].id;
  var nextVoice; // options for panel A's next voiceStart, set by the harness buttons

  /* ---- Panel A --------------------------------------------------------- */
  var hub = house.connect({ label: 'Panel A', zone: FIRST });
  var homie = H.createCompanion(hub);
  var panel = H.mountPanel($('panel'), hub, {
    companion: homie,
    saverMs: 0,   // in the demo the screensaver only starts from its button
    voiceOptions: function () { return nextVoice; }
  });
  var companions = [homie];

  S.motion.apply();

  /* ---- The second screen ----------------------------------------------- */
  var SIDES = {
    phone: { frame: 'side-phone', name: "Sam's phone, 390 wide" },
    panel: { frame: 'side-panel', name: 'Panel B, 800 by 480' },
    tv: { frame: 'side-tv', name: 'Board on a TV, 1280 by 720', scaled: true },
    hub: { frame: 'side-hub', name: 'Board on a smart display, 1024 by 600', scaled: true }
  };
  var side = {};      // name -> { hub, view }
  var current = 'phone';
  var sideZone = $('side-zone');

  function makeSide(name) {
    var c, h, view;
    if (name === 'phone') {
      c = house.connect({ label: "Sam's phone", guest: 'Sam', phone: true, zone: FIRST });
      h = H.createCompanion(c, { character: homie.character(), kind: 'phone' });
      view = H.mountPhone($('phone'), c, { companion: h });
    } else if (name === 'panel') {
      c = house.connect({ label: 'Panel B', zone: FIRST });
      h = H.createCompanion(c, { character: homie.character() });
      view = H.mountPanel($('panel-b'), c, { companion: h, input: false, saverMs: 0 });
    } else {
      c = house.connect({ label: name === 'tv' ? 'TV' : 'Smart display', zone: FIRST });
      h = H.createCompanion(c, { character: homie.character(), kind: 'board' });
      view = H.mountBoard($(name === 'tv' ? 'board-tv' : 'board-hub'), c, { companion: h, saverMs: 0 });
    }
    h.pin(homie.pinned());
    companions.push(h);
    c.store.subscribe(function () { if (current === name) syncSideZone(); });
    return { hub: c, view: view };
  }

  function fitScaled(frame) {
    var scaler = frame.querySelector('.hx-scaler');
    var inner = scaler.firstElementChild;
    var w = inner.offsetWidth, h = inner.offsetHeight;
    var room = document.querySelector('.hx-stage').clientWidth - 48 - 30;
    var k = Math.min(1, room / w);
    scaler.style.width = Math.round(w * k) + 'px';
    scaler.style.height = Math.round(h * k) + 'px';
    inner.style.transformOrigin = '0 0';
    inner.style.transform = k < 1 ? 'scale(' + k + ')' : 'none';
  }

  function syncSideZone() {
    var s = side[current] && side[current].hub.store.get();
    if (!s) return;
    var want = s.zones.map(function (z) { return z.id + z.name; }).join('|');
    if (sideZone.getAttribute('data-key') !== want) {
      sideZone.setAttribute('data-key', want);
      sideZone.textContent = '';
      var none = document.createElement('option');
      none.value = '';
      none.textContent = 'nothing yet';
      sideZone.appendChild(none);
      s.zones.forEach(function (z) {
        var o = document.createElement('option');
        o.value = z.id;
        o.textContent = z.name;
        sideZone.appendChild(o);
      });
    }
    sideZone.value = s.zone ? s.zone.id : '';
  }

  function showSide(name) {
    current = name;
    document.querySelectorAll('.hx-views button').forEach(function (b) {
      b.classList.toggle('is-on', b.getAttribute('data-side') === name);
    });
    $('dev-side').hidden = name === 'none';
    Object.keys(SIDES).forEach(function (k) { $(SIDES[k].frame).hidden = k !== name; });
    if (name === 'none') return;
    $('side-name').textContent = SIDES[name].name;
    if (!side[name]) side[name] = makeSide(name);
    if (SIDES[name].scaled) {
      fitScaled($(SIDES[name].frame));
      side[name].view.fit();
    }
    syncSideZone();
  }
  document.querySelectorAll('.hx-views button').forEach(function (b) {
    b.addEventListener('click', function () { showSide(b.getAttribute('data-side')); b.blur(); });
  });
  sideZone.addEventListener('change', function () {
    var c = side[current] && side[current].hub;
    if (!c) return;
    if (sideZone.value) c.tuneIn(sideZone.value); else c.tuneOut();
    sideZone.blur();
  });
  window.addEventListener('resize', function () {
    if (SIDES[current] && SIDES[current].scaled) fitScaled($(SIDES[current].frame));
  });

  /* ---- A guest, acting on whatever speaker panel A is tuned in to ------ */
  var guestSelect = $('guest');
  house.guests.forEach(function (g) {
    var o = document.createElement('option');
    o.value = o.textContent = g;
    guestSelect.appendChild(o);
  });
  guestSelect.value = 'Priya';
  var guest = house.connect({ label: 'A guest', guest: guestSelect.value, phone: true });
  guestSelect.addEventListener('change', function () { guest.setGuest(guestSelect.value); guestSelect.blur(); });

  function asGuest(fn) {
    var zone = hub.store.get().zone;
    if (!zone) return;
    var mine = guest.store.get().zone;
    if (!mine || mine.id !== zone.id) guest.tuneIn(zone.id, { quiet: true });
    fn(guest, guest.store.get());
  }
  // A guest's voice search runs itself: when it finds something, they add the first result.
  guest.store.subscribe(function (s, prev) {
    if (s.voice.owner !== guest.id || s.voice.phase === prev.voice.phase) return;
    if (s.voice.phase === 'results') {
      setTimeout(function () {
        if (guest.store.get().voice.phase !== 'results') return;
        if (s.voice.results.length) guest.voicePick(0); else guest.voiceCancel();
      }, 1200);
    }
  });

  /* ---- Actions --------------------------------------------------------- */
  function tapPreset(n) {
    panel.input({ type: 'preset', n: n, phase: 'down' });
    panel.input({ type: 'preset', n: n, phase: 'up' });
  }
  /* Search is hold-to-talk: press, keep it down while the pretend voice
     speaks, then let go. */
  var holdTimer = null;
  function holdPreset4(ms) {
    clearTimeout(holdTimer);
    panel.input({ type: 'preset', n: 4, phase: 'down' });
    holdTimer = setTimeout(function () { panel.input({ type: 'preset', n: 4, phase: 'up' }); }, ms);
  }
  function ensurePlaying() { if (hub.store.get().playback === 'stopped') hub.play(); }
  var ACTIONS = {
    'screen-zones': function () { hub.voiceCancel(); panel.show('zones'); },
    'screen-now': function () { hub.voiceCancel(); ensurePlaying(); panel.show('now'); },
    'screen-queue': function () { hub.voiceCancel(); ensurePlaying(); panel.show('queue'); },
    'cycle-on': function () { panel.setCycling(true); },
    'cycle-off': function () { panel.setCycling(false); },

    play: function () { hub.play(); },
    pause: function () { hub.pause(); },
    stop: function () { hub.stop(); },
    next: function () { if (hub.store.get().playback === 'stopped') hub.play(); else hub.next(); },
    prev: function () { hub.previous(); },
    'tempo-song': function () { hub.setTempo(null); },

    'g-tune': function () { var z = hub.store.get().zone; if (z) guest.tuneIn(z.id); },
    'g-add': function () { asGuest(function (g) { g.guestAdd(guestSelect.value); }); },
    'g-boost': function () {
      asGuest(function (g, s) {
        if (s.queue.length) g.boost(s.queue.length > 1 ? 1 + Math.floor(Math.random() * (s.queue.length - 1)) : 0);
      });
    },
    'g-skip': function () { asGuest(function (g, s) { if (s.playback === 'stopped') g.play(); else g.next(); }); },
    'g-back': function () { asGuest(function (g) { g.previous(); }); },
    'g-up': function () { asGuest(function (g) { g.nudgeVolume(6); }); },
    'g-down': function () { asGuest(function (g) { g.nudgeVolume(-6); }); },
    'g-loud': function () {
      asGuest(function (g, s) {
        if (s.volume >= 92) g.setVolume(84);
        g.setVolume(Math.max(92, g.store.get().volume + 4));
      });
    },
    'g-voice': function () { ensurePlaying(); asGuest(function (g) { g.voiceStart(); }); },

    'knob-left': function () { homie.react('knob', { dir: -1 }); },
    'knob-right': function () { homie.react('knob', { dir: 1 }); },
    wake: function () { hub.stop(); setTimeout(function () { hub.play(); }, 1400); },

    'voice-run': function () {
      ensurePlaying();
      hub.voiceCancel();
      nextVoice = undefined;
      holdPreset4(5000);
    },
    'voice-nothing': function () {
      hub.voiceCancel();
      nextVoice = { hearNothing: true };
      holdPreset4(1500);
      nextVoice = undefined;
    },
    saver: function () {
      var views = [panel];
      if (side[current] && side[current].view && side[current].view.saver) views.push(side[current].view);
      views.forEach(function (v) { if (v.saver) v.saver.show(); });
    },
    'voice-pick': function () { panel.input({ type: 'press' }); },
    'voice-cancel': function () { hub.voiceCancel(); },

    'hw-left': function () { panel.input({ type: 'turn', dir: -1 }); },
    'hw-right': function () { panel.input({ type: 'turn', dir: 1 }); },
    'hw-press': function () { panel.input({ type: 'press' }); },
    'hw-back': function () { panel.input({ type: 'back' }); },
    'hw-1': function () { tapPreset(1); },
    'hw-2': function () { tapPreset(2); },
    'hw-3': function () { tapPreset(3); }
  };
  document.querySelectorAll('[data-act]').forEach(function (b) {
    b.addEventListener('click', function () {
      var fn = ACTIONS[b.getAttribute('data-act')];
      if (fn) fn();
      b.blur(); // so Enter goes back to being the knob
    });
  });

  // The firmware's hook: show that it fires.
  /* How long the pretend speakers take to begin playing. */
  $('startup').addEventListener('change', function () {
    var v = this.value;
    house.startup(v === 'stall' ? { ms: 0, outcome: 'stall', stallMs: 8000 } : { ms: Number(v), outcome: 'ok' });
  });

  /* How the pretend hub answers when a song is added to a playing speaker. */
  $('adding').addEventListener('change', function () {
    var v = this.value;
    house.adding(v === 'refuse' ? { ms: 1500, outcome: 'refuse' }
      : v === 'silent' ? { ms: 0, outcome: 'silent', waitMs: 8000 }
      : { ms: Number(v), outcome: 'ok' });
  });

  H.onScreensaver(function (on) { $('saver-out').textContent = 'Homie.onScreensaver(' + on + ')'; });

  // Preset 4 on the harness is a real hold: down starts listening, up ends it.
  var hw4 = $('hw-4');
  hw4.addEventListener('pointerdown', function () { nextVoice = undefined; panel.input({ type: 'preset', n: 4, phase: 'down' }); });
  ['pointerup', 'pointerleave', 'pointercancel'].forEach(function (ev) {
    hw4.addEventListener(ev, function () { panel.input({ type: 'preset', n: 4, phase: 'up' }); hw4.blur(); });
  });

  /* ---- Mood pins ------------------------------------------------------- */
  var moodButtons = document.querySelectorAll('[data-mood]');
  moodButtons.forEach(function (b) {
    b.addEventListener('click', function () {
      var mood = b.getAttribute('data-mood') || null;
      companions.forEach(function (c) { c.pin(mood); });
      moodButtons.forEach(function (o) { o.classList.toggle('is-on', o === b); });
      b.blur();
    });
  });

  /* ---- Sliders and options --------------------------------------------- */
  var tempo = $('tempo'), tempoOut = $('tempo-out'), volume = $('volume'), volumeOut = $('volume-out');
  tempo.addEventListener('input', function () { hub.setTempo(+tempo.value); });
  volume.addEventListener('input', function () { hub.setVolume(+volume.value); });
  $('cycle-ms').addEventListener('change', function () { panel.setCycleMs(+this.value); this.blur(); });

  // Genre: force the genre text on panel A's speaker, to see each dance.
  var genre = $('genre');
  genre.addEventListener('change', function () {
    var v = genre.value;
    hub.setGenres(v === '' ? undefined : (v === '[]' ? [] : [v]));
    if (hub.store.get().playback !== 'playing') hub.play();
    genre.blur();
  });

  var character = $('character');
  H.characters.list.forEach(function (c) {
    var o = document.createElement('option');
    o.value = c.id;
    o.textContent = c.name;
    character.appendChild(o);
  });
  character.value = homie.character();
  character.addEventListener('change', function () {
    companions.forEach(function (c) { c.setCharacter(character.value); });
    character.blur();
  });

  var reduced = $('reduced');
  reduced.checked = S.motion.reduced();
  reduced.addEventListener('change', function () { S.motion.set(reduced.checked ? true : null); reduced.blur(); });

  /* ---- Status line and live state -------------------------------------- */
  var ui = { screen: 'now', cycling: true };
  var NAMES = { now: 'now playing', queue: 'up next', voice: 'voice search', idle: 'idle', zones: 'tune in' };
  function status() {
    var z = hub.store.get().zone;
    $('cap-a').textContent = '\u00b7 tuned in to ' + (z ? z.name : 'nothing yet');
    $('status').textContent = 'panel A | screen: ' + NAMES[ui.screen] +
      ' | auto-cycle: ' + (ui.cycling ? 'running' : 'stopped by input, restarts after 30 s of quiet');
  }
  panel.onUi(function (u) { ui = u; status(); });

  var pre = $('state'), pending = false;
  function show() {
    pending = false;
    var s = hub.store.get();
    pre.textContent = JSON.stringify(s, function (k, v) { return k === 'tags' ? undefined : v; }, 1);
    if (document.activeElement !== tempo) tempo.value = s.bpm || 110;
    tempoOut.textContent = (s.bpm || 110) + ' bpm';
    if (document.activeElement !== volume) volume.value = s.volume;
    volumeOut.textContent = s.ducked ? s.volume + ' (playing at ' + s.outputVolume + ')' : String(s.volume);
    var g = s.track ? s.track.genres : null;
    var style = H.danceStyleFor(g);
    $('genre-out').textContent = !s.track ? '' :
      (g && g.length ? JSON.stringify(g) : (g ? '[]' : 'no genres field')) + ' \u2192 ' + style.label +
      (style.matched ? '' : ' (fallback)');
    status();
  }
  hub.store.subscribe(function () {
    if (pending) return;
    pending = true;
    setTimeout(show, 150);
  });
  show();
  showSide('phone');

  // Handy in the console.
  window.demo = { house: house, hub: hub, panel: panel, homie: homie, guest: guest, side: side };
})();
