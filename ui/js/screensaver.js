/*
 * The screensaver: after a spell with no input, the whole screen goes to
 * Homie. Big, dancing to whatever is playing or pottering when it is quiet,
 * with the song title small underneath. Used by the panel and the board.
 *
 *   var saver = H.mountScreensaver(root, hub, { companion: homie, idleMs: 120000 });
 *
 *   idleMs        how long without input before it starts. 0 means never.
 *   companion     the screen's companion, so the big Homie has the same mood
 *                 and plays the same reactions as the small one
 *   provider      where the moves come from (below). Default: H.animationProvider()
 *   busy          function returning true while it must not start (a search
 *                 in progress)
 *   wakeOnEvents  true on a screen nobody touches (the board): a new song or
 *                 something a guest does brings the normal screen back for a
 *                 while
 *
 *   saver.active()        is it showing
 *   saver.wake()          hide it; returns true if it was showing, so the
 *                         caller can swallow the input that woke it
 *   saver.poke()          there was input: start the wait again
 *   saver.show()          show it now
 *   saver.setIdleMs(ms)
 *
 * The firmware's hook
 * -------------------
 *   Homie.onScreensaver(function (active) { ... })
 * is called with true when any screen on the page hands over to Homie and
 * with false when it wakes (to dim and restore a backlight, say).
 * Homie.screensaverActive() answers at any time, <html> carries
 * data-homie-saver="on" while it is up, and a "homie:screensaver" event with
 * detail.active is dispatched on window.
 *
 * Where the moves come from: an animation provider
 * ------------------------------------------------
 * The screensaver never chooses an animation itself. Time is cut into turns
 * (16 beats while music plays, 12 seconds when it is quiet) and at the start
 * of each turn it asks a provider:
 *
 *   provider.next({
 *     mood,       'dance' | 'idle' | 'sleep' | 'listen' | 'think'
 *     tempo,      beats a minute, or null when there is no music or no tempo
 *     genres,     the song's genre strings, or []
 *     index,      which turn this is, counted from the start of the song
 *                 (or from the clock when it is quiet)
 *     seed,       a number that is the same for every screen on this song
 *     previous,   the name of the animation playing now, or ''
 *     reduced     true when reduced motion is on
 *   })
 *   returns { anim, flip }
 *     anim   the name of an animation known to sprites.js (register more with
 *            Homie.sprites.register(name, animation)), or an animation
 *            object in the same format
 *     flip   optional, true to mirror it
 *
 * index and seed are what keep screens in step: every screen on one speaker
 * asks with the same numbers at the same moment, so a provider that answers
 * from them alone (no Math.random) gives every screen the same move.
 *
 * Homie.setAnimationProvider(provider) swaps the provider for every
 * screensaver on the page, now and later; passing nothing goes back to the
 * default, which uses the dances in sprites.js. A larger library of moves
 * only has to supply that one function.
 */
(function (H) {
  'use strict';

  var QUIET_TURN_MS = 12000;  // one turn when no beat is driving him
  var BEATS_A_TURN = 16;
  var DRIFT_MS = 1000;        // he moves a little this often
  var STILL_DRIFT_MS = 30000; // and this often, in one jump, under reduced motion
  var BUSY_RETRY_MS = 10000;

  /* ---- The hook ---------------------------------------------------------- */
  var hooks = [];
  var showing = 0;   // how many screensavers on this page are up

  function announce(delta) {
    var was = showing > 0;
    showing = Math.max(0, showing + delta);
    var now = showing > 0;
    if (was === now) return;
    if (now) document.documentElement.setAttribute('data-homie-saver', 'on');
    else document.documentElement.removeAttribute('data-homie-saver');
    hooks.slice().forEach(function (fn) { try { fn(now); } catch (e) { /* the hook's own problem */ } });
    try { window.dispatchEvent(new CustomEvent('homie:screensaver', { detail: { active: now } })); } catch (e) { /* old browser */ }
  }
  H.onScreensaver = function (fn) {
    hooks.push(fn);
    return function () {
      var i = hooks.indexOf(fn);
      if (i >= 0) hooks.splice(i, 1);
    };
  };
  H.screensaverActive = function () { return showing > 0; };

  /* ---- The default provider: the dances already in sprites.js ------------ */
  function defaultProvider() {
    var borrowed = null;
    function dances() {
      if (borrowed) return borrowed;
      // Every style's dance except the two that only suit their own songs.
      borrowed = (H.DANCE_STYLES || []).filter(function (d) { return d.id !== 'festive' && d.id !== 'kids'; })
        .map(function (d) { return d.anim; });
      return borrowed;
    }
    return {
      next: function (r) {
        if (r.mood === 'dance') {
          var main = H.danceStyleFor(r.genres).anim;
          // Three turns of the song's own dance, then one borrowed from
          // another style, so it is not one loop for hours.
          if (r.index % 4 !== 3) return { anim: main };
          var others = dances().filter(function (a) { return a !== main; });
          if (!others.length) return { anim: main };
          return { anim: others[(Math.floor(r.index / 4) * 7 + r.seed) % others.length], flip: Math.floor(r.index / 4) % 2 === 1 };
        }
        if (r.mood === 'idle') return { anim: r.index % 5 === 4 ? 'think' : 'idle' };   // now and then he ponders
        if (r.mood === 'sleep' || r.mood === 'listen' || r.mood === 'think') return { anim: r.mood };
        return { anim: 'idle' };
      }
    };
  }
  var fallback = null, chosen = null, savers = [];
  H.animationProvider = function () {
    if (chosen) return chosen;
    if (!fallback) fallback = defaultProvider();
    return fallback;
  };
  H.setAnimationProvider = function (provider) {
    chosen = provider && typeof provider.next === 'function' ? provider : null;
    savers.forEach(function (s) { s.refresh(); });
  };

  function hash(text) {
    var h = 0;
    text = String(text);
    for (var i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) % 100003;
    return h;
  }
  var MOODS = { dance: 1, idle: 1, sleep: 1, listen: 1, think: 1 };

  /* ---- One screensaver ---------------------------------------------------- */
  H.mountScreensaver = function (root, hub, opts) {
    opts = Object.assign({ idleMs: 120000 }, opts || {});
    var S = H.sprites;
    var store = hub.store;
    var homie = opts.companion || H.createCompanion(hub);
    var idleMs = opts.idleMs;
    var active = false, catching = false;
    var idleTimer = null, turnTimer = null, driftTimer = null, catchTimer = null;
    var player = null, playing = '', now = { mood: 'idle', reaction: null, who: null };
    var box = { x: 0, y: 0, vx: 1, vy: 1, w: 0, h: 0, px: 0 };

    var layer = document.createElement('div');
    layer.className = 'hs';
    layer.setAttribute('aria-hidden', 'true');
    var holder = document.createElement('div');
    holder.className = 'hs-box';
    var canvas = document.createElement('canvas');
    var title = document.createElement('div');
    title.className = 'hs-title';
    var sub = document.createElement('div');
    sub.className = 'hs-sub';
    holder.appendChild(canvas); holder.appendChild(title); holder.appendChild(sub);
    layer.appendChild(holder);
    root.appendChild(layer);

    function setText(node, text) { if (node.textContent !== text) node.textContent = text; }

    /* ---- Size and place --------------------------------------------------- */
    function fit() {
      var w = root.clientWidth, h = root.clientHeight;
      if (!w || !h) return;
      var scale = Math.max(2, Math.floor(Math.min(w * 0.5, h * 0.7) / S.W));
      box.px = S.W * scale;
      if (player) player.setScale(scale);
      holder.style.width = box.px + 'px';
      holder.style.fontSize = Math.max(12, Math.round(box.px / 16)) + 'px';
      box.w = w;
      box.h = h;
    }
    function place() {
      var maxX = Math.max(0, box.w - box.px), maxY = Math.max(0, box.h - holder.offsetHeight);
      box.x = Math.max(0, Math.min(maxX, box.x));
      box.y = Math.max(0, Math.min(maxY, box.y));
      holder.style.transform = 'translate(' + Math.round(box.x) + 'px,' + Math.round(box.y) + 'px)';
      return { maxX: maxX, maxY: maxY };
    }
    /* Slowly, so nothing sits in one place for hours: a few pixels a second,
       turning round at the edges. */
    function drift() {
      var still = S.motion.reduced();
      var step = Math.max(1, Math.round(box.px / 160)) * (still ? STILL_DRIFT_MS / DRIFT_MS : 1);
      var edge = place();
      box.x += box.vx * step;
      box.y += box.vy * step * 0.5;
      if (box.x <= 0 || box.x >= edge.maxX) box.vx = box.x <= 0 ? 1 : -1;
      if (box.y <= 0 || box.y >= edge.maxY) box.vy = box.y <= 0 ? 1 : -1;
      place();
      clearTimeout(driftTimer);
      driftTimer = setTimeout(drift, still ? STILL_DRIFT_MS : DRIFT_MS);
    }

    /* ---- What he is doing -------------------------------------------------- */
    function turn() {
      clearTimeout(turnTimer);
      if (!active || !player) return;
      var s = store.get();

      // Something just happened: play the companion's reaction, from the
      // same moment, and come back here when the companion says it is over.
      if (now.reaction) {
        var key = 'react:' + now.reaction.anim + now.reaction.at;
        if (playing !== key) {
          playing = key;
          player.play(now.reaction.anim, { once: true, flip: now.reaction.flip, startAt: now.reaction.at });
        }
        return;
      }

      var mood = MOODS[now.mood] ? now.mood : 'idle';
      var dancing = mood === 'dance' && !!s.track;
      var tempo = dancing ? s.bpm : null;
      var epoch = dancing ? Math.round(s.positionAt - s.position * 1000) : 0;
      var turnMs = dancing ? S.tickMs({ beat: true }, tempo) * 2 * BEATS_A_TURN : QUIET_TURN_MS;
      var elapsed = Math.max(0, Date.now() - epoch);
      var index = Math.floor(elapsed / turnMs);

      var pick = null;
      try {
        pick = H.animationProvider().next({
          mood: mood, tempo: tempo, genres: dancing && s.track.genres ? s.track.genres : [],
          index: index, seed: dancing ? hash(s.track.id) : 0,
          previous: playing.indexOf('react:') === 0 ? '' : playing.split('|')[0],
          reduced: S.motion.reduced()
        });
      } catch (e) { /* a provider's mistake must not blank the screen */ }
      if (!pick || !pick.anim) pick = { anim: mood === 'dance' ? 'dance' : mood };

      var name = typeof pick.anim === 'object' ? (pick.anim.name || 'custom') : pick.anim;
      var playKey = name + '|' + (pick.flip ? 'f' : '') + '|' + epoch;
      if (playing !== playKey) {
        playing = playKey;
        player.play(pick.anim, { bpm: tempo, epoch: epoch, flip: !!pick.flip });
        if (player.current() !== name && typeof pick.anim !== 'object') player.play(mood === 'dance' ? 'dance' : 'idle', { bpm: tempo, epoch: epoch });
      } else {
        player.setTempo(tempo, epoch);
      }
      turnTimer = setTimeout(turn, Math.max(250, (index + 1) * turnMs - elapsed + 20));
    }

    function words() {
      var s = store.get();
      if (now.who) { setText(title, now.who.name + ' ' + now.who.did); setText(sub, s.track ? s.track.title : ''); return; }
      if (s.track && s.playback !== 'stopped') {
        setText(title, s.track.title || '');
        setText(sub, [s.track.artist, s.playback === 'paused' ? 'Paused' : ''].filter(Boolean).join(' \u00b7 '));
      } else {
        setText(title, s.zone ? 'Quiet in ' + s.zone.name : 'Quiet for now');
        setText(sub, '');
      }
    }

    /* ---- On and off ---------------------------------------------------------- */
    function show() {
      clearTimeout(idleTimer);
      if (active) return;
      active = true;
      player = S.create(canvas, { character: homie.character() });
      playing = '';
      fit();
      layer.classList.add('is-on');
      root.classList.add('is-saving');
      // Start in the middle, then wander.
      box.x = (box.w - box.px) / 2;
      box.y = Math.max(0, (box.h - holder.offsetHeight) / 2);
      words();
      box.y = Math.max(0, (box.h - holder.offsetHeight) / 2);
      place();
      driftTimer = setTimeout(drift, DRIFT_MS);
      turn();
      announce(1);
    }
    function wake() {
      if (!active) return false;
      active = false;
      clearTimeout(turnTimer);
      clearTimeout(driftTimer);
      if (player) { player.destroy(); player = null; }
      layer.classList.remove('is-on');
      root.classList.remove('is-saving');
      announce(-1);
      poke();
      return true;
    }
    function poke() {
      clearTimeout(idleTimer);
      if (active || !(idleMs > 0)) return;
      idleTimer = setTimeout(function tryShow() {
        if (opts.busy && opts.busy()) { idleTimer = setTimeout(tryShow, BUSY_RETRY_MS); return; }
        show();
      }, idleMs);
    }

    /* A touch wakes it at once, and must not also press whatever is
       underneath: the layer keeps catching the pointer until it is lifted. */
    layer.addEventListener('pointerdown', function (e) {
      e.preventDefault();
      e.stopPropagation();
      catching = true;
      layer.classList.add('is-catching');
      clearTimeout(catchTimer);
      catchTimer = setTimeout(release, 1500);
      wake();
    });
    function release() {
      if (!catching) return;
      catching = false;
      clearTimeout(catchTimer);
      // After the click that follows the lift has gone by.
      setTimeout(function () { if (!catching) layer.classList.remove('is-catching'); }, 80);
    }
    ['pointerup', 'pointercancel'].forEach(function (ev) {
      layer.addEventListener(ev, function (e) { e.preventDefault(); e.stopPropagation(); release(); });
    });
    layer.addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); });

    homie.onChange(function (h) {
      now = { mood: h.reaction ? now.mood : h.mood, reaction: h.reaction || null, who: h.who || null };
      if (!active) return;
      words();
      turn();
    });
    var unsubscribe = store.subscribe(function (s, prev) {
      if (opts.wakeOnEvents && active) {
        var e = s.event, was = prev.event;
        var happened = e && (!was || was.seq !== e.seq) && e.type !== 'volume' && e.type !== 'voice';
        var changedSong = (s.track ? s.track.id : '') !== (prev.track ? prev.track.id : '');
        var starting = !!s.starting && !prev.starting;   // somebody has just asked for music
        if (happened || changedSong || starting) { wake(); return; }
      }
      if (!active) return;
      words();
      turn();
    });
    function onResize() { if (active) { fit(); place(); } }
    window.addEventListener('resize', onResize);

    var api = {
      element: layer,
      active: function () { return active; },
      show: show,
      wake: wake,
      poke: poke,
      setIdleMs: function (ms) { idleMs = ms; if (!active) poke(); },
      refresh: function () { if (active) { playing = ''; turn(); } },
      destroy: function () {
        wake();
        clearTimeout(idleTimer);
        unsubscribe();
        window.removeEventListener('resize', onResize);
        var i = savers.indexOf(api);
        if (i >= 0) savers.splice(i, 1);
        if (layer.parentNode) layer.parentNode.removeChild(layer);
      }
    };
    savers.push(api);
    poke();
    return api;
  };
})(window.Homie = window.Homie || {});
