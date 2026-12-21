/*
 * Homie the companion: turns state into a mood, a short reaction, a line of
 * speech and, when a guest did something, a name tag. Views attach one or
 * more sprite canvases and listen; they never pick animations themselves.
 *
 *   var homie = H.createCompanion(hub, { kind: 'panel' });   // or 'phone', 'board'
 *   homie.attach(canvas, { scale: 5 });
 *   homie.onChange(function (now) { now.mood, now.line, now.who, now.style, now.reaction });
 *   homie.react('knob', { dir: 1 });   // things only this screen knows about
 *   homie.say('Hold search while you talk.');   // a line from this screen
 *
 * now.reaction is null, or { anim, flip, at } while a reaction is playing:
 * enough for another canvas (the screensaver's big Homie) to play the same
 * thing from the same moment.
 *
 * Moods loop for as long as the state stays the same. While music plays the
 * mood is 'dance', and which dance it is comes from the song's genre.
 * Reactions play once
 * when an event arrives, then he goes back to the mood.
 *
 * Staying in step: moods are phased from the clock (and the dance from the
 * moment the song started), and reactions start at the event's own time
 * stamp. Every screen tuned in to the same speaker gets the same events, so
 * they all show the same frame at the same moment without talking to each
 * other.
 */
(function (H) {
  'use strict';

  /* Which looping mood goes with which state. First match wins. While the
     mood is 'dance', the animation is the dance style for the song's genre
     (dance-styles.js); every other mood has one animation of the same name. */
  function moodFor(s) {
    if (s.voice.phase === 'listening') return 'listen';
    if (s.voice.phase === 'thinking') return 'think';
    if (s.playback === 'playing') return 'dance';
    if (s.playback === 'paused') return 'idle';
    return 'sleep';
  }

  /* What he says in each mood. A phone has no knob and a board has no
     controls at all, so the lines that mention them differ by kind of screen. */
  function moodLines(kind) {
    return {
      dance: "Homie's dancing.",
      idle: kind === 'phone' ? 'Paused. Tap play to carry on.'
        : kind === 'board' ? "Paused. Homie's waiting."
        : 'Paused. Press the knob to carry on.',
      sleep: kind === 'board' ? "Homie's napping. Start something on a panel or a phone."
        : "Homie's napping. Pick something to wake him up.",
      listen: 'Homie is listening\u2026',
      think: 'Homie is looking\u2026'
    };
  }

  /*
   * What Homie does when something happens. One row per event type; to
   * teach him a new one, add a row here (and an animation in sprites.js if
   * none of the existing ones fits).
   *
   *   anim   animation name, or function (data) returning one
   *   flip   function (data) returning true to mirror it
   *   line   function (data) returning what he says; data.by is a name or null
   *   did    words for the name tag, shown as "<name> <did>" when data.by is set
   *   hold   how long the line and tag stay up, in milliseconds
   *   rapid  true for things that fire many times a second (a spinning knob):
   *          a repeat while the same animation is playing does not restart it
   */
  var REACTIONS = {
    tuned: {
      anim: 'greet', did: 'tuned in', hold: 3200,
      line: function (d) { return d.by ? d.by + ' tuned in. Hello.' : 'Tuned in' + (d.zone ? ' to ' + short(d.zone, 30) : '') + '. Hello.'; }
    },
    added: {
      anim: 'cheer', did: 'added a song', hold: 5000,
      line: function (d) { return (d.by ? d.by + ' added ' : 'Added ') + (d.title ? short(d.title, TITLE_MAX) : 'a song') + '. Nice pick.'; }
    },
    boost: {
      anim: 'boost', did: 'boosted a song', hold: 3800,
      line: function (d) { return (d.by ? d.by + ' boosted ' : 'Boosted ') + (d.title ? short(d.title, TITLE_MAX) : 'a song') + '. Up it goes.'; }
    },
    skip: {
      anim: 'skip', hold: 2400,
      flip: function (d) { return d.dir < 0; },
      did: function (d) { return d.dir < 0 ? 'went back' : 'skipped'; },
      line: function (d) {
        if (d.dir < 0) return d.by ? d.by + ' went back one.' : 'Back we go.';
        return d.by ? d.by + ' skipped ahead.' : 'Skipping ahead.';
      }
    },
    volume: {
      anim: function (d) { return d.dir > 0 ? 'volUp' : 'volDown'; },
      did: function (d) { return d.dir > 0 ? 'turned it up' : 'turned it down'; },
      hold: 1800, rapid: true,
      line: function (d) {
        var v = 'Volume ' + d.volume + '.';
        if (d.by) return d.by + (d.dir > 0 ? ' turned it up. ' : ' turned it down. ') + v;
        return (d.dir > 0 ? 'Louder. ' : 'Softer. ') + v;
      }
    },
    loud: {
      anim: 'loud', did: 'turned it right up', hold: 3500,
      line: function () { return "That's loud enough for Homie."; }
    },
    voice: {
      anim: 'hark', did: 'is searching', hold: 3000
      // no line: the listening mood's own line takes over
    },
    wake: {
      anim: 'wake', did: 'started the music', hold: 2400,
      line: function () { return "Homie's up."; }
    },
    knob: {
      anim: 'knob', rapid: true,
      flip: function (d) { return d.dir < 0; }
    }
    // 'play' and 'pause' have no reaction: the mood change says it.
  };

  var STALE_MS = 1500; // an event older than this (joined late) is not replayed

  /* Real titles and names can be very long; his speech bubble is not. */
  function short(text, max) {
    text = String(text == null ? '' : text).replace(/\s+/g, ' ').trim();
    if (text.length <= max) return text;
    var cut = text.slice(0, max - 1);
    var space = cut.lastIndexOf(' ');
    if (space > max * 0.6) cut = cut.slice(0, space);
    return cut.replace(/[\s,.;:\u2013\u2014(\[-]+$/, '') + '\u2026';
  }
  var TITLE_MAX = 38, NAME_MAX = 16;

  H.REACTIONS = REACTIONS;

  H.createCompanion = function (hub, opts) {
    opts = opts || {};
    var S = H.sprites;
    var store = hub.store;
    var players = [];
    var listeners = [];
    var characterId = opts.character || H.characters.defaultId;
    var MOOD_LINES = moodLines(opts.kind || 'panel'); // 'panel' | 'phone' | 'board'
    var pinned = null;          // a mood forced by the demo harness
    var reaction = null;        // { anim, flip, at }
    var reactionTimer = null;
    var said = null;            // { text, until } a line that outlives its reaction
    var who = null;             // { name, did, until } the name tag
    var playing = '';           // what the sprites are doing now
    var lastSeq = (store.get().event || {}).seq || 0;
    var lastOut = { mood: '', line: '', who: '' };

    function baseLine(s) {
      if (pinned) return MOOD_LINES[pinned];
      if (!s.connected) return "Homie can't find the music. He'll keep trying.";
      if (!s.zone) return 'Which speaker shall Homie look after?';
      var v = s.voice;
      var mine = !v.owner || v.owner === hub.id;
      if (v.phase === 'listening') return 'Homie is listening\u2026';
      if (v.phase === 'thinking') {
        // The real hub has only a recording at this point, not words yet.
        return v.text ? 'Homie is looking for \u201c' + short(v.text, TITLE_MAX) + '\u201d\u2026' : 'Homie is working out what he heard\u2026';
      }
      if (v.phase === 'results' && mine) {
        return v.results.length
          ? 'Homie found ' + v.results.length + '. Pick one to add it.'
          : "Homie couldn't find that. Try saying it another way.";
      }
      if (v.phase === 'error' && mine) {
        if (v.reason === 'unavailable') return "Homie can't hear yet. Add songs from a phone for now.";
        // The real hub says what went wrong in voice.text; the mock leaves it empty.
        return v.text ? short(v.text, 90) : "Homie didn't catch that. Hold search and try again.";
      }
      if (s.playback === 'playing' && s.track) return "Homie's dancing to " + short(s.track.title, TITLE_MAX) + '.';
      if (s.playback === 'paused') return MOOD_LINES.idle;
      return MOOD_LINES.sleep;
    }

    /* The animation for a mood: the genre's dance while dancing. */
    function styleOf(s) { return H.danceStyleFor(s.track ? s.track.genres : null); }
    function animFor(mood, s) { return mood === 'dance' ? styleOf(s).anim : mood; }

    function currentLine(s) {
      var line = said && Date.now() < said.until ? said.text : baseLine(s);
      // A shortened title already ends in an ellipsis: no full stop after it.
      return line.replace(/\u2026\./g, '\u2026');
    }
    function currentWho() {
      return who && Date.now() < who.until ? { name: who.name, did: who.did } : null;
    }

    function publish() {
      var s = store.get();
      var w = currentWho();
      var mood = pinned || moodFor(s);
      var style = mood === 'dance' ? styleOf(s) : null;
      var out = {
        mood: reaction ? reaction.anim : mood, line: currentLine(s), who: w, style: style,
        reaction: reaction ? { anim: reaction.anim, flip: reaction.flip, at: reaction.at } : null
      };
      var wKey = (w ? w.name + '|' + w.did : '') + '|' + (style ? style.id : '') + '|' + (reaction ? reaction.at + (reaction.flip ? 'f' : '') : '');
      if (out.mood === lastOut.mood && out.line === lastOut.line && wKey === lastOut.who) return;
      lastOut = { mood: out.mood, line: out.line, who: wKey };
      listeners.forEach(function (fn) { fn(out); });
    }

    /* The moment the current song started, so every screen dances in phase. */
    function epochFor(mood, s) {
      if (mood !== 'dance' || !s.track) return 0;
      return Math.round(s.positionAt - s.position * 1000);
    }

    function applyMood() {
      if (reaction) return;
      var s = store.get();
      var mood = pinned || moodFor(s);
      var anim = animFor(mood, s);
      var epoch = epochFor(mood, s);
      if (playing === anim) {
        players.forEach(function (p) { p.setTempo(s.bpm, epoch); });
        return;
      }
      playing = anim;
      players.forEach(function (p) { p.play(anim, { bpm: s.bpm, epoch: epoch }); });
    }

    function pick(value, data) { return typeof value === 'function' ? value(data) : value; }

    function react(type, data, at) {
      data = data || {};
      if (data.by) data = Object.assign({}, data, { by: short(data.by, NAME_MAX) });
      at = at || Date.now();
      var r = REACTIONS[type];
      if (!r) { publish(); return; }
      var anim = pick(r.anim, data);
      var flip = !!pick(r.flip, data);
      var hold = r.hold || 0;
      var until = at + hold;

      if (r.line && hold) said = { text: r.line(data), until: until };
      if (data.by && r.did && hold) who = { name: data.by, did: pick(r.did, data), until: until };
      // Tidy up when this line or tag runs out (earlier ones keep their own timers).
      if (hold) setTimeout(publish, Math.max(0, until - Date.now()) + 30);

      var same = reaction && reaction.anim === anim && reaction.flip === flip;
      if (same && r.rapid) { publish(); return; }

      reaction = { anim: anim, flip: flip, at: at };
      playing = '';
      players.forEach(function (p) { p.play(anim, { once: true, flip: flip, startAt: at }); });
      clearTimeout(reactionTimer);
      var ms = S.durationMs(anim);
      if (S.motion.reduced()) ms = Math.max(900, ms);
      reactionTimer = setTimeout(function () {
        reaction = null;
        applyMood();
        publish();
      }, Math.max(0, at + ms - Date.now()));
      publish();
    }

    store.subscribe(function (s, prev) {
      // A change of scene (search opening, music stopping, another speaker)
      // outranks whatever Homie was still saying about the last event.
      var zoneNow = s.zone ? s.zone.id : '', zoneWas = prev.zone ? prev.zone.id : '';
      if (s.voice.phase !== prev.voice.phase || s.playback !== prev.playback || zoneNow !== zoneWas) {
        if (!said || !said.keep) said = null;
        if (zoneNow !== zoneWas) who = null;
      }
      var e = s.event;
      if (e && e.seq !== lastSeq) {
        lastSeq = e.seq;
        if (Date.now() - e.at <= STALE_MS) react(e.type, e.data, e.at);
      }
      applyMood();
      publish();
    });

    /* The real hub can refuse a command and say why ("That speaker is not
       available."). Homie passes it on. The mock never does. */
    if (hub.onNotice) {
      hub.onNotice(function (notice) {
        if (!notice || !notice.text) return;
        said = { text: short(notice.text, 90), until: Date.now() + 4500 };
        setTimeout(publish, 4530);
        publish();
      });
    }

    return {
      /* Put Homie on a canvas. Returns the sprite player. */
      attach: function (canvas, o) {
        o = o || {};
        var p = S.create(canvas, { character: characterId, scale: o.scale });
        players.push(p);
        var s = store.get();
        if (reaction) p.play(reaction.anim, { once: true, flip: reaction.flip, startAt: reaction.at });
        else {
          var mood = pinned || moodFor(s);
          playing = animFor(mood, s);
          p.play(playing, { bpm: s.bpm, epoch: epochFor(mood, s) });
        }
        return p;
      },
      onChange: function (fn) {
        listeners.push(fn);
        var s = store.get();
        var mood = pinned || moodFor(s);
        fn({
          mood: reaction ? reaction.anim : mood, line: currentLine(s), who: currentWho(), style: mood === 'dance' ? styleOf(s) : null,
          reaction: reaction ? { anim: reaction.anim, flip: reaction.flip, at: reaction.at } : null
        });
      },
      react: react,
      /* A line from the screen itself ("Hold search while you talk."). It
         stays up for ms even if the scene changes underneath it. */
      say: function (text, ms) {
        if (!text) return;
        ms = ms || 4000;
        said = { text: short(text, 90), until: Date.now() + ms, keep: true };
        setTimeout(publish, ms + 30);
        publish();
      },
      /* Demo harness: hold a mood whatever the state says. null lets go. */
      pin: function (mood) {
        pinned = mood || null;
        said = null;
        applyMood();
        publish();
      },
      pinned: function () { return pinned; },
      setCharacter: function (id) {
        characterId = id;
        players.forEach(function (p) { p.setCharacter(id); });
      },
      character: function () { return characterId; }
    };
  };
})(window.Homie = window.Homie || {});
