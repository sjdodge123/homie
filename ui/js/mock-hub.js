/*
 * Mock hub: a pretend music system so the UI can be built before the real
 * one exists. Everything here is invented: the speakers, the songs, the
 * artists, the guests and the voice recogniser.
 *
 * The house has several speakers (or speaker groups), each with its own
 * queue. A screen connects, tunes in to one speaker, and from then on sees
 * and controls that speaker's queue. Everything tuned in to the same speaker
 * gets the same state and the same events at the same moment.
 *
 *   var house = H.createMockHouse();
 *   var hub = house.connect({ label: 'Hall panel', guest: null, zone: 'downstairs' });
 *
 * The real hub client (hub-client.js) hands each screen an object of the
 * same shape, so the views cannot tell which one they have:
 *
 *   hub.id                         this connection's id (matches state.me.id)
 *   hub.store                      a store from state.js, kept up to date
 *   hub.tuneIn(zoneId)             choose the speaker to see and control
 *   hub.tuneOut()
 *   hub.play() pause() toggle() stop()
 *   hub.next() previous()
 *   hub.setVolume(0..100)  hub.nudgeVolume(delta)
 *   hub.playQueueItem(index)       jump to a song in the queue
 *   hub.boost(index)               vote a queued song up one place
 *   hub.enqueue(track)             add to the end of the queue
 *   hub.search(text, callback)     typed search; callback gets a list of tracks
 *   hub.playPick(id)               start one of state.picks
 *   hub.voiceStart()               begin listening (lowers the music)
 *   hub.voiceStop()                stop listening and search for what was heard
 *   hub.voiceCancel()              leave voice search
 *   hub.voicePick(index)           queue one of the voice results
 *
 * enqueue and voicePick return the new queue row here. The real hub answers
 * later, so there they return { qid: null } and the row arrives with its
 * 'added' event; they return null when nothing could be added.
 *
 * Anything a named guest does is stamped with their name in the event, so
 * Homie can say who did it. Extras that only the demo uses are marked
 * "demo only".
 */
(function (H) {
  'use strict';

  /* genres is the free text a streaming service might give: uneven on
     purpose. Some songs have several, one has an empty list, one has none. */
  var CATALOGUE = [
    { id: 't01', title: 'Porchlight Samba', artist: 'Odette and the Gutter Stars', album: 'Household Hits, vol. 2', source: 'Library', duration: 214, bpm: 104, tags: 'dance party upbeat', genres: ['latin pop', 'samba'] },
    { id: 't02', title: 'Left Sock Boogie', artist: 'The Laundry Day Parade', album: 'Spin Cycle', source: 'Streaming', duration: 187, bpm: 126, tags: 'dance party upbeat boogie', genres: ['funk', 'boogie'] },
    { id: 't03', title: 'Tin Roof Lullaby', artist: 'Marlow Finch', album: 'Rain on the Skylight', source: 'Library', duration: 251, bpm: 72, tags: 'slow calm sleepy sunday', genres: ['acoustic lullaby', 'folk'] },
    { id: 't04', title: 'Kettle On', artist: 'Biscuit Orchestra', album: 'Elevenses', source: 'Radio', duration: 163, bpm: 96, tags: 'morning cosy', genres: [] },
    { id: 't05', title: 'Stairwell Disco', artist: 'Velvet Hallway', album: 'Mind the Step', source: 'Streaming', duration: 228, bpm: 120, tags: 'dance party disco upbeat', genres: ['nu-disco', 'dance'] },
    { id: 't06', title: 'Slow Toaster', artist: 'Crumb and Butter', album: 'Setting Four', source: 'Streaming', duration: 242, bpm: 68, tags: 'slow morning calm sunday', genres: ['lo-fi beats', 'chillhop'] },
    { id: 't07', title: 'Cardigan Weather', artist: 'June Pemberly', album: 'Draught Excluder', source: 'Library', duration: 199, bpm: 88, tags: 'cosy calm autumn', genres: ['Indie Folk', 'Singer-Songwriter'] },
    // A song heard on a radio station: live, so it has no length.
    { id: 't08', title: 'Hum of the Fridge', artist: 'Appliance Choir', album: 'Standby', source: 'Radio', duration: 0, live: true, bpm: 80, tags: 'ambient calm slow night radio live', genres: ['ambient', 'drone'] },
    { id: 't09', title: 'Moth at the Window', artist: 'Lamplight Union', album: 'Leave the Hall Light On', source: 'Library', duration: 233, bpm: 92, tags: 'night calm', genres: ['smooth jazz'] },
    { id: 't10', title: 'Sofa Fort Anthem', artist: 'The Cushion Kings', album: 'No Grown-ups', source: 'Streaming', duration: 176, bpm: 138, tags: 'kids party upbeat', genres: ["children's music", 'kids'] },
    { id: 't11', title: 'Doormat Waltz', artist: 'Welcome Home Trio', album: 'Wipe Your Feet', source: 'Line in', duration: 208, bpm: 90, tags: 'waltz cosy', genres: ['classical', 'waltz'] },
    { id: 't12', title: 'Sunday Radiator', artist: 'Warm Pipes', album: 'Bleed Valve', source: 'Streaming', duration: 267, bpm: 76, tags: 'slow sunday calm', genres: ['blues'] },
    { id: 't13', title: 'Pillow Fight Polka', artist: 'The Cushion Kings', album: 'No Grown-ups', source: 'Streaming', duration: 154, bpm: 144, tags: 'kids party upbeat' },
    { id: 't14', title: 'Last Light in the Hall', artist: 'Lamplight Union', album: 'Leave the Hall Light On', source: 'Library', duration: 282, bpm: 70, tags: 'night slow calm', genres: ['Hip-Hop/Rap', 'trap'] },
    { id: 't15', title: 'Loft Ladder Riot', artist: 'Fuse Box', album: 'Trip Switch', source: 'Streaming', duration: 196, bpm: 152, tags: 'loud party rock upbeat', genres: ['garage rock', 'punk'] },
    { id: 't16', title: 'Tinsel in the Hoover', artist: 'The Spare Bulbs', album: 'Box in the Attic', source: 'Library', duration: 171, bpm: 112, tags: 'holiday party cosy', genres: ['Christmas', 'holiday pop'] },
    { id: 't17', title: 'Boiler Room Pulse', artist: 'Thermostat', album: 'Twenty One Degrees', source: 'Streaming', duration: 301, bpm: 128, tags: 'dance party night upbeat', genres: ['deep house', 'electronic'] }
  ];

  /* Invented speakers. phoneOnly ones are only offered to a phone. */
  var ZONES = [
    { id: 'downstairs', name: 'Downstairs', kind: 'Speaker group' },
    { id: 'kitchen', name: 'Kitchen', kind: 'Speaker' },
    { id: 'playground', name: 'Playground', kind: 'Bluetooth speaker' },
    { id: 'phone', name: 'This phone', kind: 'Phone speaker', phoneOnly: true }
  ];

  var PICKS = [
    { id: 'p1', title: 'Party starter', note: 'Upbeat, for a full room', tag: 'party' },
    { id: 'p2', title: 'Slow morning', note: 'Quiet songs and coffee', tag: 'slow' },
    { id: 'p3', title: 'Cosy evening', note: 'Lamps on, feet up', tag: 'cosy' },
    { id: 'p4', title: 'Everything', note: 'The whole library, shuffled', tag: '' }
  ];

  var LIVE_SONG_SECONDS = 150; // how long a live song stays on in the mock
  var GUESTS = ['Sam', 'Priya', 'Jo', 'Alex', 'Mina', 'Theo'];
  var PHRASES = ['stairwell disco', 'something by the cushion kings', 'slow songs for sunday', 'kettle on'];
  var STOP_WORDS = { something: 1, by: 1, the: 1, songs: 1, song: 1, 'for': 1, play: 1, some: 1, a: 1, and: 1, of: 1, on: 1, at: 1 };

  function searchCatalogue(text) {
    var words = String(text || '').toLowerCase().split(/\s+/).filter(function (w) { return w && !STOP_WORDS[w]; });
    if (!words.length) return [];
    var scored = CATALOGUE.map(function (t) {
      var hay = (t.title + ' ' + t.artist + ' ' + t.album + ' ' + t.tags).toLowerCase();
      var title = t.title.toLowerCase();
      var score = 0;
      words.forEach(function (w) {
        if (title.indexOf(w) >= 0) score += 3;
        else if (hay.indexOf(w) >= 0) score += 1;
      });
      return { t: t, score: score };
    }).filter(function (x) { return x.score > 0; });
    scored.sort(function (a, b) { return b.score - a.score; });
    return scored.slice(0, 6).map(function (x) { return x.t; });
  }

  H.createMockHouse = function () {
    var seq = 0, qseq = 0, cseq = 0, phraseAt = 0;
    var conns = [];

    function q(track, by) {
      return Object.assign({}, track, { qid: 'q' + (++qseq), addedBy: by || null, votes: 0 });
    }
    function blankZoneState() {
      return {
        playback: 'stopped', track: null, position: 0, positionAt: Date.now(), bpm: null,
        volume: 40, outputVolume: 40, ducked: false, queue: [],
        voice: { phase: 'off', text: '', results: [], owner: null, by: null },
        event: null
      };
    }

    var zones = ZONES.map(function (def) {
      return { def: def, s: blankZoneState(), history: [], timers: [], tempo: null, genres: undefined };
    });
    function zoneById(id) { return zones.filter(function (z) { return z.def.id === id; })[0] || null; }

    // Give the speakers different things to be doing.
    (function () {
      var a = zoneById('downstairs').s;
      a.playback = 'playing'; a.track = CATALOGUE[0]; a.position = 41; a.bpm = CATALOGUE[0].bpm;
      a.volume = a.outputVolume = 45;
      a.queue = [q(CATALOGUE[4]), q(CATALOGUE[6], 'Priya'), q(CATALOGUE[1]), q(CATALOGUE[2]), q(CATALOGUE[9], 'Sam')];
      var b = zoneById('kitchen').s;
      b.playback = 'paused'; b.track = CATALOGUE[3]; b.position = 63; b.bpm = CATALOGUE[3].bpm;
      b.volume = b.outputVolume = 30;
      b.queue = [q(CATALOGUE[5]), q(CATALOGUE[11])];
    })();

    /* ---- What each connection sees ------------------------------------ */
    function summaries(conn) {
      return zones.filter(function (z) { return !z.def.phoneOnly || conn.phone; }).map(function (z) {
        return {
          id: z.def.id, name: z.def.name, kind: z.def.kind,
          playback: z.s.playback,
          title: z.s.track ? z.s.track.title : '',
          listeners: conns.filter(function (c) { return c.zoneId === z.def.id; }).length
        };
      });
    }
    function stateFor(conn) {
      var z = zoneById(conn.zoneId);
      var base = z ? z.s : blankZoneState();
      return Object.assign({}, base, {
        connected: true,
        me: { id: conn.id, name: conn.guest, label: conn.label },
        zone: z ? { id: z.def.id, name: z.def.name, kind: z.def.kind } : null,
        zones: summaries(conn),
        picks: PICKS.map(function (p) { return { id: p.id, title: p.title, note: p.note }; })
      });
    }
    function broadcast() {
      conns.slice().forEach(function (c) { c.store.set(stateFor(c)); });
    }
    function update(z, patch) {
      z.s = Object.assign({}, z.s, patch);
      broadcast();
    }

    function emit(type, data) {
      return { seq: ++seq, type: type, at: Date.now(), data: data || {} };
    }
    function clamp(v) { return Math.max(0, Math.min(100, Math.round(v))); }
    function duck(v) { return Math.round(v * 0.3); }
    function randomTrack(avoid) {
      var pool = CATALOGUE.filter(function (t) { return !avoid[t.id]; });
      if (!pool.length) pool = CATALOGUE;
      return pool[Math.floor(Math.random() * pool.length)];
    }
    function topUp(queue, current) {
      // Keeps the demo going: behave like a radio once the queue runs low.
      var avoid = {};
      if (current) avoid[current.id] = 1;
      queue.forEach(function (t) { avoid[t.id] = 1; });
      while (queue.length < 4) {
        var t = randomTrack(avoid);
        avoid[t.id] = 1;
        queue.push(q(t));
      }
      return queue;
    }
    /* Demo only: a genre forced from the harness replaces the song's own. */
    function dressed(z, track) {
      return z.genres === undefined ? track : Object.assign({}, track, { genres: z.genres });
    }
    function load(z, track, extra) {
      track = dressed(z, track);
      update(z, Object.assign({
        track: track, position: 0, positionAt: Date.now(),
        bpm: z.tempo || track.bpm || null, playback: 'playing'
      }, extra || {}));
    }
    function later(z, fn, ms) { z.timers.push(setTimeout(fn, ms)); }
    function clearVoice(z) { z.timers.forEach(clearTimeout); z.timers = []; }
    var VOICE_OFF = { phase: 'off', text: '', results: [], owner: null, by: null };

    /* ---- One connection ------------------------------------------------ */
    function connect(opts) {
      opts = opts || {};
      var conn = {
        id: 'c' + (++cseq),
        label: opts.label || 'Screen',
        guest: opts.guest || null,   // a person's name, for phones
        phone: !!opts.phone,
        zoneId: null,
        store: null
      };
      if (opts.zone && zoneById(opts.zone)) conn.zoneId = opts.zone;
      conns.push(conn);
      conn.store = H.createStore(stateFor(conn));
      var get = conn.store.get;
      var who = function () { return { by: conn.guest }; };
      var Z = function () { return zoneById(conn.zoneId); };

      var hub = {
        id: conn.id,
        store: conn.store,

        tuneIn: function (zoneId, o) {
          var z = zoneById(zoneId);
          if (!z) return;
          conn.zoneId = zoneId;
          if (o && o.quiet) broadcast();
          else update(z, { event: emit('tuned', { by: conn.guest, zone: z.def.name }) });
        },
        tuneOut: function () { conn.zoneId = null; broadcast(); },

        play: function () {
          var z = Z(); if (!z) return;
          var s = z.s;
          if (s.playback === 'playing') return;
          if (s.playback === 'stopped' || !s.track) {
            var queue = topUp(s.queue.slice(), null);
            var first = queue.shift();
            load(z, first, { queue: topUp(queue, first), event: emit('wake', who()) });
            return;
          }
          update(z, { playback: 'playing', positionAt: Date.now(), event: emit('play', who()) });
        },
        pause: function () {
          var z = Z(); if (!z || z.s.playback !== 'playing') return;
          update(z, { playback: 'paused', position: H.livePosition(z.s), positionAt: Date.now(), event: emit('pause', who()) });
        },
        toggle: function () { if (get().playback === 'playing') hub.pause(); else hub.play(); },
        stop: function () {
          var z = Z(); if (!z) return;
          clearVoice(z);
          update(z, { playback: 'stopped', track: null, position: 0, positionAt: Date.now(), ducked: false, outputVolume: z.s.volume, voice: VOICE_OFF });
        },

        next: function (quiet) {
          var z = Z(); if (!z || z.s.playback === 'stopped') return;
          var s = z.s;
          var queue = topUp(s.queue.slice(), s.track);
          var first = queue.shift();
          if (s.track) z.history.push(s.track);
          var extra = { queue: topUp(queue, first) };
          if (!quiet) extra.event = emit('skip', { dir: 1, by: conn.guest });
          load(z, first, extra);
        },
        previous: function () {
          var z = Z(); if (!z || z.s.playback === 'stopped') return;
          var s = z.s;
          if (H.livePosition(s) > 4 || !z.history.length) {
            update(z, { position: 0, positionAt: Date.now(), event: emit('skip', { dir: -1, by: conn.guest }) });
            return;
          }
          var prev = z.history.pop();
          var queue = s.queue.slice();
          if (s.track) queue.unshift(q(s.track));
          load(z, prev, { queue: queue, event: emit('skip', { dir: -1, by: conn.guest }) });
        },

        setVolume: function (v) {
          var z = Z(); if (!z) return;
          var s = z.s;
          v = clamp(v);
          if (v === s.volume) return;
          var dir = v > s.volume ? 1 : -1;
          var loud = dir > 0 && v >= H.LOUD_AT;
          update(z, {
            volume: v,
            outputVolume: s.ducked ? duck(v) : v,
            event: loud ? emit('loud', { volume: v, by: conn.guest }) : emit('volume', { dir: dir, volume: v, by: conn.guest })
          });
        },
        nudgeVolume: function (delta) { hub.setVolume(get().volume + delta); },

        playQueueItem: function (index) {
          var z = Z(); if (!z) return;
          var s = z.s;
          var queue = s.queue.slice();
          if (index < 0 || index >= queue.length) return;
          var chosen = queue.splice(index, 1)[0];
          if (s.track) z.history.push(s.track);
          load(z, chosen, { queue: topUp(queue, chosen), event: emit('skip', { dir: 1, by: conn.guest }) });
        },
        boost: function (index) {
          var z = Z(); if (!z) return;
          var queue = z.s.queue.slice();
          var item = queue[index];
          if (!item) return;
          item = Object.assign({}, item, { votes: (item.votes || 0) + 1 });
          queue.splice(index, 1);
          queue.splice(Math.max(0, index - 1), 0, item);
          update(z, { queue: queue, event: emit('boost', { title: item.title, by: conn.guest, qid: item.qid }) });
        },
        enqueue: function (track, by) {
          var z = Z(); if (!z) return null;
          var name = by === undefined ? conn.guest : by;
          var item = q(track, name);
          update(z, { queue: z.s.queue.concat([item]), event: emit('added', { title: track.title, by: name || null, qid: item.qid }) });
          return item;
        },
        search: function (text, cb) {
          // A real hub would answer later; keep the same shape here.
          setTimeout(function () { cb(searchCatalogue(text)); }, 120);
        },
        playPick: function (id) {
          var z = Z(); if (!z) return;
          var pick = PICKS.filter(function (p) { return p.id === id; })[0];
          if (!pick) return;
          var pool = CATALOGUE.filter(function (t) { return !pick.tag || t.tags.indexOf(pick.tag) >= 0; });
          pool = pool.slice().sort(function () { return Math.random() - 0.5; });
          var first = pool.shift();
          var was = z.s.playback;
          load(z, first, {
            queue: topUp(pool.slice(0, 5).map(function (t) { return q(t); }), first),
            event: emit(was === 'stopped' ? 'wake' : 'skip', { dir: 1, by: conn.guest })
          });
        },

        /* ---- Voice search: a scripted stand-in for speech recognition ---- */
        voiceStart: function (o) {
          o = o || {};
          var z = Z(); if (!z) return;
          clearVoice(z);
          var mine = { owner: conn.id, by: conn.guest };
          update(z, {
            ducked: true,
            outputVolume: duck(z.s.volume),
            voice: Object.assign({ phase: 'listening', text: '', results: [] }, mine),
            event: emit('voice', who())
          });
          if (o.hearNothing) { later(z, hub.voiceStop, 2600); return; }
          var words = (o.phrase || PHRASES[phraseAt++ % PHRASES.length]).split(' ');
          words.forEach(function (w, i) {
            later(z, function () {
              var v = z.s.voice;
              update(z, { voice: Object.assign({}, v, { text: (v.text ? v.text + ' ' : '') + w }) });
            }, 700 + i * 420);
          });
          later(z, hub.voiceStop, 700 + words.length * 420 + 900);
        },
        voiceStop: function () {
          var z = Z(); if (!z || z.s.voice.phase !== 'listening') return;
          clearVoice(z);
          var v = z.s.voice;
          var restored = { ducked: false, outputVolume: z.s.volume };
          if (!v.text) {
            update(z, Object.assign(restored, { voice: Object.assign({}, v, { phase: 'error' }) }));
            later(z, function () { if (z.s.voice.phase === 'error') update(z, { voice: VOICE_OFF }); }, 4500);
            return;
          }
          update(z, Object.assign(restored, { voice: Object.assign({}, v, { phase: 'thinking' }) }));
          later(z, function () {
            update(z, { voice: Object.assign({}, z.s.voice, { phase: 'results', results: searchCatalogue(v.text) }) });
          }, 1600);
        },
        voiceCancel: function () {
          var z = Z(); if (!z) return;
          clearVoice(z);
          if (z.s.voice.phase === 'off' && !z.s.ducked) return;
          update(z, { ducked: false, outputVolume: z.s.volume, voice: VOICE_OFF });
        },
        voicePick: function (index) {
          var z = Z(); if (!z) return null;
          var t = z.s.voice.results[index];
          if (!t) return null;
          clearVoice(z);
          z.s = Object.assign({}, z.s, { ducked: false, outputVolume: z.s.volume, voice: VOICE_OFF });
          return hub.enqueue(t);
        },

        /* ---- Demo only ---------------------------------------------------- */
        guestAdd: function (name) {
          var z = Z(); if (!z) return null;
          var avoid = {};
          if (z.s.track) avoid[z.s.track.id] = 1;
          z.s.queue.forEach(function (t) { avoid[t.id] = 1; });
          return hub.enqueue(randomTrack(avoid), name || GUESTS[Math.floor(Math.random() * GUESTS.length)]);
        },
        setGuest: function (name) { conn.guest = name || null; broadcast(); },
        /* list of strings, [] or null for "unknown"; undefined to go back
           to each song's own genres. */
        setGenres: function (list) {
          var z = Z(); if (!z) return;
          z.genres = list === undefined ? undefined : (list || []);
          var t = z.s.track;
          if (!t) { broadcast(); return; }
          var own = CATALOGUE.filter(function (c) { return c.id === t.id; })[0] || t;
          update(z, { track: dressed(z, own) });
        },
        setTempo: function (bpm) {
          var z = Z(); if (!z) return;
          z.tempo = bpm || null;
          update(z, { bpm: z.tempo || (z.s.track && z.s.track.bpm) || null });
        },
        disconnect: function () {
          var i = conns.indexOf(conn);
          if (i >= 0) conns.splice(i, 1);
          broadcast();
        }
      };
      return hub;
    }

    // Move each speaker on when its song ends.
    setInterval(function () {
      zones.forEach(function (z) {
        var s = z.s;
        // A live song has no length; the pretend station moves on after a while.
        var length = H.hasLength(s.track) ? s.track.duration : LIVE_SONG_SECONDS;
        if (s.playback !== 'playing' || !s.track || H.livePosition(s) < length) return;
        var queue = topUp(s.queue.slice(), s.track);
        var first = queue.shift();
        z.history.push(s.track);
        load(z, first, { queue: topUp(queue, first) });
      });
    }, 1000);

    return {
      connect: connect,
      zones: ZONES,
      guests: GUESTS,
      catalogue: CATALOGUE
    };
  };

  /* One screen, already tuned in to the first speaker. Handy for tests. */
  H.createMockHub = function (opts) {
    return H.createMockHouse().connect(Object.assign({ zone: ZONES[0].id }, opts || {}));
  };
})(window.Homie = window.Homie || {});
