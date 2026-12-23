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
 * connect() also takes panel, the id a Car Thing gives to say which panel it
 * is. The house then keeps a name for it as the real hub does (see "Panels
 * and their names" in hub/PROTOCOL.md): state.me.label is that name and
 * state.panels lists it. The house starts out knowing three pretend panels,
 * so a page that lists them has something to show.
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
 *   hub.enqueue(track, done)       add to the end of the queue
 *   hub.search(text, callback)     typed search; callback gets a list of tracks
 *   hub.playPick(id)               start one of state.picks
 *   hub.voiceStart()               begin listening (lowers the music)
 *   hub.voiceStop()                stop listening and search for what was heard
 *   hub.voiceCancel()              leave voice search
 *   hub.voicePick(index, done)     queue one of the voice results
 *   hub.renamePanel(id, name, done)   name one of state.panels; done hears
 *                                  { ok: true, name, named } or { ok: false, text }
 *   hub.forgetPanel(id, done)      drop one that is not connected; done hears
 *                                  { ok: true } or { ok: false, text }
 *   hub.onNotice(fn)               fn({ text, kind }) when a song this screen
 *                                  asked for was not added ('notAdded'), or
 *                                  would not start on a quiet speaker ('stalled')
 *   hub.showBoard(displayId, zoneId, done)
 *                                  put the board on one of state.displays,
 *                                  following zoneId (or this screen's speaker)
 *   hub.stopBoard(displayId, done) take it off again
 *
 * showBoard and stopBoard are slow (a real screen takes about seven seconds)
 * and never return anything useful: done(result) is called once, later, with
 *   { ok: true, name, zone }          the board is up (showBoard)
 *   { ok: true, stopped }             it is off; stopped is false when it was
 *                                     not there to begin with (stopBoard)
 *   { ok: false, text, unanswered }   it did not happen; text says why, in a
 *                                     sentence to show
 * The hub never takes a screen over: one that is busy with another app is
 * refused. house.casting and house.display below set that up.
 *
 * A speaker can be busy with music Homie did not start (state.elsewhere, and
 * elsewhere on its entry in state.zones). house.elsewhere below sets that
 * up. Starting anything from Homie on such a speaker takes it over, as it
 * does on the real one.
 *
 * A start can be made slow, to look like a speaker waking up (see
 * house.startup below): state.starting is then set from the press until the
 * music begins, or until it gives up with a 'stalled' event. The commands
 * that start music return false when the start was refused.
 *
 * enqueue and voicePick return the new queue row here when the add is
 * instant. The real hub answers later, so there they return { qid: null } and
 * the row arrives with its 'added' event; they return null when nothing could
 * be sent, or when this screen already has an add in flight. Either way
 * done(result), when given, is called once, later, with how it went:
 *   { ok: true, started }             taken. started: the speaker was quiet,
 *                                     so the song is being played, not queued
 *   { ok: false, text, unanswered }   not added; text says so and why.
 *                                     unanswered: nobody said no, the answer
 *                                     never came, so it may still turn up
 * An add can be made slow, refused or left unanswered (house.adding below),
 * as the real hub's can be: state.adding is then set from the press until
 * the answer.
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

  /* Invented screens the board can be shown on. */
  var DISPLAYS = [
    { id: 'tv', name: 'Front room TV', model: 'Chromecast Ultra', kind: 'screen' },
    { id: 'kitchen-display', name: 'Kitchen display', model: 'Nest Hub', kind: 'screen' },
    { id: 'den-tv', name: 'Den TV', model: 'Television', kind: 'unknown' }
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
        starting: null,
        elsewhere: null,   // music on this speaker that Homie did not start
        volume: 40, outputVolume: 40, ducked: false, queue: [],
        voice: { phase: 'off', text: '', results: [], owner: null, by: null },
        event: null
      };
    }

    /* ---- Panels and their names ---------------------------------------- */
    /* The same rules as the real hub (hub/homie_hub/panels.py), so a page
       built against this behaves the same against that. Three pretend
       panels are known from the start: one here now, two that are not. */
    var NAME_MAX = 30, MINUTE = 60000, DAY = 24 * 60 * MINUTE;
    var panels = {
      'pretend-panel-kitchen': { name: 'Kitchen wall', named: true, firstSeen: Date.now() - 40 * DAY, lastSeen: Date.now() - 3 * 60 * MINUTE, here: 'kitchen' },
      'pretend-panel-new': { name: 'Panel 2', named: false, firstSeen: Date.now() - 2 * DAY, lastSeen: Date.now() - 20 * MINUTE, here: null },
      'pretend-panel-shed': { name: 'Shed', named: true, firstSeen: Date.now() - 30 * DAY, lastSeen: Date.now() - 9 * DAY, here: null }
    };
    function tidyName(v) {
      return String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, NAME_MAX).trim();
    }
    function defaultName(butNot) {
      var used = {};
      Object.keys(panels).forEach(function (id) { if (id !== butNot) used[panels[id].name.toLowerCase()] = 1; });
      var n = 1;
      while (used['panel ' + n]) n++;
      return 'Panel ' + n;
    }
    /* The speaker a panel is on when it is connected, else undefined. A
       pretend panel is "connected" while its here is set. */
    function panelZone(id) {
      var mine = conns.filter(function (c) { return c.panel === id; })[0];
      if (mine) return mine.zoneId || null;
      return panels[id] && panels[id].here ? panels[id].here : undefined;
    }
    function meetPanel(id) {
      if (!/^[A-Za-z0-9_-]{8,64}$/.test(String(id || ''))) return null;
      if (panels[id]) panels[id].lastSeen = Date.now();
      else panels[id] = { name: defaultName(), named: false, firstSeen: Date.now(), lastSeen: Date.now(), here: null };
      return id;
    }
    function panelList() {
      return Object.keys(panels).map(function (id) {
        var p = panels[id], zone = panelZone(id);
        return {
          id: id, name: p.name, named: p.named, connected: zone !== undefined, zone: zone || null,
          firstSeen: p.firstSeen, lastSeen: p.lastSeen
        };
      }).sort(function (a, b) {
        var x = a.name.toLowerCase(), y = b.name.toLowerCase();
        return x < y ? -1 : x > y ? 1 : (a.id < b.id ? -1 : 1);
      });
    }
    var UNKNOWN_PANEL = 'That panel is not one this hub knows.';
    function renamePanel(id, name) {
      var p = panels[id];
      if (!p) return { ok: false, text: UNKNOWN_PANEL };
      name = tidyName(name);
      if (!name) {
        if (p.named) { p.named = false; p.name = defaultName(id); }
      } else {
        var taken = Object.keys(panels).some(function (other) {
          return other !== id && panels[other].name.toLowerCase() === name.toLowerCase();
        });
        if (taken) return { ok: false, text: 'Another panel is already called ' + name + '.' };
        p.name = name; p.named = true;
      }
      return { ok: true, name: p.name, named: p.named };
    }
    function forgetPanel(id) {
      if (!panels[id]) return { ok: false, text: UNKNOWN_PANEL };
      if (panelZone(id) !== undefined) {
        return { ok: false, text: 'That panel is connected now. It can be forgotten once it is unplugged.' };
      }
      delete panels[id];
      return { ok: true };
    }

    var zones = ZONES.map(function (def) {
      return { def: def, s: blankZoneState(), history: [], timers: [], startTimer: null, tempo: null, genres: undefined };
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
          listeners: conns.filter(function (c) { return c.zoneId === z.def.id; }).length,
          elsewhere: z.s.elsewhere ? {
            app: z.s.elsewhere.app, playback: z.s.elsewhere.playback,
            title: z.s.elsewhere.track ? z.s.elsewhere.track.title : ''
          } : null
        };
      });
    }
    function stateFor(conn) {
      var z = zoneById(conn.zoneId);
      var base = z ? z.s : blankZoneState();
      return Object.assign({}, base, {
        connected: true,
        me: {
          id: conn.id, name: conn.guest,
          label: conn.panel && panels[conn.panel] ? panels[conn.panel].name : conn.label,
          panel: conn.panel && panels[conn.panel] ? conn.panel : null
        },
        panels: panelList(),
        zone: z ? { id: z.def.id, name: z.def.name, kind: z.def.kind } : null,
        zones: summaries(conn),
        displays: casting.on ? displays.map(function (d) {
          var o = { id: d.id, name: d.name, model: d.model, kind: d.kind, showing: d.showing ? { zone: d.showing.zone, url: d.showing.url } : null };
          if (d.problem) o.problem = d.problem;
          return o;
        }) : [],
        adding: conn.adding,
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
      // Homie starting music takes the speaker over from whatever had it.
      update(z, Object.assign({
        track: track, position: 0, positionAt: Date.now(),
        bpm: z.tempo || track.bpm || null, playback: 'playing', elsewhere: null
      }, extra || {}));
    }

    /* ---- Music that Homie did not start --------------------------------- */
    /* house.elsewhere('kitchen', { app: 'Spotify', title: 'A song', artist:
       'Somebody' }) makes that speaker busy with another app, as when a
       guest casts to it from their phone. Fields, all optional: app, appId,
       kind ('app' | 'input' | 'source'), playback ('playing' | 'paused'),
       title ('' for an app that does not say), artist, album, duration,
       position, via (a group's id, when the speaker only follows the group),
       pause and skip (what the app would take). null, or playback 'off',
       frees the speaker again. Homie's own music there stops being heard,
       so a playing queue is shown as paused. */
    function setElsewhere(zoneId, what) {
      var z = zoneById(zoneId);
      if (!z) return false;
      if (!what || what.playback === 'off') { update(z, { elsewhere: null }); return true; }
      var app = what.app || 'Another app';
      var patch = {
        elsewhere: {
          app: app,
          appId: what.appId || app.toLowerCase().replace(/\s+/g, '_'),
          kind: what.kind === 'input' || what.kind === 'source' ? what.kind : 'app',
          playback: what.playback === 'paused' ? 'paused' : 'playing',
          track: what.title ? {
            id: 'elsewhere:' + zoneId + ':' + what.title, title: what.title, artist: what.artist || '',
            album: what.album || '', source: app, duration: Number(what.duration) || 0
          } : null,
          position: Number(what.position) || 0,
          positionAt: Date.now(),
          can: { pause: what.pause !== false, skip: what.skip !== false },
          via: what.via || null
        }
      };
      if (z.s.playback === 'playing') {
        patch.playback = 'paused';
        patch.position = H.livePosition(z.s);
        patch.positionAt = Date.now();
      }
      clearTimeout(z.startTimer);
      patch.starting = null;
      update(z, patch);
      return true;
    }

    /* ---- The board on a screen ------------------------------------------- */
    /* How showing the board behaves.
         on       false: this hub does not cast, and state.displays is empty
         ms       how long a screen takes (a real one took about seven seconds)
         outcome  'ok' | 'fail' (the screen would not open it) | 'silent'
                  (never answered: the screen that asked gives up after waitMs)
       A screen that is busy with another app is always refused; see
       house.display. */
    var casting = { on: true, ms: 2500, outcome: 'ok', waitMs: 45000 };
    var displays = DISPLAYS.map(function (d) { return Object.assign({ showing: null, busyWith: '', problem: '' }, d); });
    function displayById(id) { return displays.filter(function (d) { return d.id === id; })[0] || null; }
    /* house.display('tv', { busyWith: 'a film app' }) makes that screen busy
       with something else ('' frees it); { problem: 'This screen keeps
       closing the board.' } is what the hub says after giving up on one;
       { showing: null } is the screen dropping the board by itself. */
    function setDisplay(id, patch) {
      var d = displayById(id);
      if (!d) return null;
      Object.assign(d, patch || {});
      if (d.busyWith) d.showing = null;   // whatever is on it now, it is not the board
      broadcast();
      return d;
    }
    function boardAnswer(done, ms, result) {
      setTimeout(function () { broadcast(); if (done) done(result()); }, Math.max(0, ms));
    }
    function showBoard(conn, displayId, zoneId, done) {
      var follow = zoneId || conn.zoneId || null;
      if (casting.outcome === 'silent') {
        boardAnswer(done, casting.waitMs, function () { return { ok: false, unanswered: true, text: H.BOARD_LINES.unanswered }; });
        return;
      }
      var d = displayById(displayId);
      var quick = Math.min(600, casting.ms);
      if (!casting.on) { boardAnswer(done, quick, function () { return { ok: false, text: 'Casting is not set up on this hub.' }; }); return; }
      if (follow && !zoneById(follow)) { boardAnswer(done, quick, function () { return { ok: false, text: 'That speaker is not available.' }; }); return; }
      if (!d) { boardAnswer(done, quick, function () { return { ok: false, text: 'That screen is not on the network just now.' }; }); return; }
      // Never taken over: the hub looks first and refuses a busy screen.
      if (d.busyWith) { boardAnswer(done, quick, function () { return { ok: false, text: d.name + ' is busy with ' + d.busyWith + '.' }; }); return; }
      boardAnswer(done, casting.ms, function () {
        if (casting.outcome === 'fail') return { ok: false, text: d.name + ' would not open the board.' };
        if (d.busyWith) return { ok: false, text: d.name + ' is busy with ' + d.busyWith + '.' };
        d.showing = { zone: follow, url: 'board.html' + (follow ? '?zone=' + encodeURIComponent(follow) : '') };
        d.problem = '';
        broadcast();
        return { ok: true, name: d.name, zone: follow };
      });
    }
    function stopBoard(displayId, done) {
      var d = displayById(displayId);
      if (casting.outcome === 'silent') {
        boardAnswer(done, casting.waitMs, function () { return { ok: false, unanswered: true, text: H.BOARD_LINES.unanswered }; });
        return;
      }
      if (!casting.on) { boardAnswer(done, 300, function () { return { ok: false, text: 'Casting is not set up on this hub.' }; }); return; }
      if (!d) { boardAnswer(done, 300, function () { return { ok: false, text: 'That screen is not on the network just now.' }; }); return; }
      boardAnswer(done, Math.min(casting.ms, 4000) / 2, function () {
        if (casting.outcome === 'fail') return { ok: false, text: d.name + ' did not close the board.' };
        var was = !!d.showing;
        d.showing = null;
        broadcast();
        return { ok: true, stopped: was };
      });
    }
    /* How a start behaves: at once by default. The demo and the pretend hub
       slow it down to look like a speaker waking up.
         ms       how long the music takes to begin
         outcome  'ok' | 'stall' (never begins: 'stalled' after stallMs)
                  | 'refuse' (the music system says no straight away) */
    var startup = { ms: 0, outcome: 'ok', stallMs: 25000 };
    function begin(z, title, by, go, awake) {
      clearTimeout(z.startTimer);
      if (startup.outcome === 'ok' && !(startup.ms > 0)) {
        if (z.s.starting) z.s = Object.assign({}, z.s, { starting: null });
        go();
        return true;
      }
      var mark = { title: title || '', by: by || null, at: Date.now() };
      update(z, { starting: mark });
      var mine = function () { return z.s.starting === mark; };
      if (startup.outcome === 'stall') {
        z.startTimer = setTimeout(function () {
          if (mine()) update(z, { starting: null, event: emit('stalled', { title: mark.title, by: mark.by }) });
        }, startup.stallMs);
        return true;
      }
      if (startup.outcome === 'refuse') {
        z.startTimer = setTimeout(function () { if (mine()) update(z, { starting: null }); }, 300);
        return false;
      }
      z.startTimer = setTimeout(function () {
        if (!mine()) return;
        z.s = Object.assign({}, z.s, { starting: null });
        go();
        broadcast();
      }, awake ? startup.ms / 4 : startup.ms);   // a paused speaker is quicker than a sleeping one
      return true;
    }
    /* How an add to a playing speaker behaves: at once by default.
         ms       how long the hub takes to answer
         outcome  'ok' | 'refuse' (it says no) | 'silent' (it never answers:
                  the screen gives up after waitMs)
       Adding to a quiet speaker starts it, so the start settings decide. */
    var adding = { ms: 0, outcome: 'ok', waitMs: 25000 };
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
        panel: opts.phone ? null : meetPanel(opts.panel),   // which Car Thing this is, if it says
        zoneId: null,
        adding: null,                // { title, at } while this screen's own add is unanswered
        notices: [],
        store: null
      };
      if (opts.zone && zoneById(opts.zone)) conn.zoneId = opts.zone;
      conns.push(conn);
      conn.store = H.createStore(stateFor(conn));
      var get = conn.store.get;
      var who = function () { return { by: conn.guest }; };
      var Z = function () { return zoneById(conn.zoneId); };

      /* Put a song on a speaker: at the end of its queue, or, if it is
         quiet, played straight away as the real hub does. Returns the queue
         row, or false when the start was refused. */
      function put(z, track, name) {
        var item = q(track, name);
        var append = function () {
          update(z, { queue: z.s.queue.concat([item]), event: emit('added', { title: track.title, by: name || null, qid: item.qid }) });
        };
        if (z.s.playback !== 'stopped') { append(); return item; }
        var ok = begin(z, track.title, name, function () {
          if (z.s.playback !== 'stopped') { append(); return; }
          load(z, track, { queue: topUp(z.s.queue.slice(), track), event: emit('added', { title: track.title, by: name || null, qid: null }) });
        });
        return ok ? item : false;
      }
      function notify(message, kind) {
        conn.notices.slice().forEach(function (fn) { fn({ text: message, kind: kind }); });
      }
      /* This screen's own add, with the wait and the answer a real hub
         gives (see house.adding). taken, when given, runs at the moment the
         song is accepted. */
      function addSong(track, name, done, taken) {
        var z = Z(); if (!z || !track || conn.adding) return null;
        var tell = function (result) { if (done) setTimeout(function () { done(result); }, 0); };
        var quiet = z.s.playback === 'stopped';
        if (quiet || (adding.outcome === 'ok' && !(adding.ms > 0))) {
          if (!quiet && taken) taken();   // nothing can refuse it: one update carries both
          var item = put(z, track, name);
          if (item === false) {
            notify("That one wouldn't start. Try again or pick another.", 'stalled');
            tell({ ok: false, text: "That one wouldn't start. Try again or pick another.", unanswered: false });
            return false;
          }
          if (quiet && taken) { taken(); broadcast(); }
          tell({ ok: true, started: quiet });
          return item;
        }
        var mark = conn.adding = { title: track.title, at: Date.now() };
        broadcast();
        var answer = function (ms, fn) {
          setTimeout(function () {
            if (conn.adding !== mark) return;
            conn.adding = null;
            fn();
          }, ms);
        };
        var refuse = function (sentence, unanswered) {
          broadcast();
          notify(sentence, 'notAdded');
          tell({ ok: false, text: sentence, unanswered: unanswered });
        };
        if (adding.outcome === 'refuse') {
          answer(Math.max(300, adding.ms), function () { refuse(H.ADD_LINES.refused + 'The music system did not accept that.', false); });
        } else if (adding.outcome === 'silent') {
          answer(adding.waitMs, function () { refuse(H.ADD_LINES.unanswered, true); });
        } else {
          answer(adding.ms, function () {
            var went = z.s.playback === 'stopped';   // the music was stopped while we waited
            if (!went && taken) taken();
            if (put(z, track, name) === false) { refuse("That one wouldn't start. Try again or pick another.", false); return; }
            if (went && taken) { taken(); broadcast(); }
            tell({ ok: true, started: went });
          });
        }
        return { qid: null };
      }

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
          var was = z.s;
          if (was.playback === 'playing') return;
          var cold = was.playback === 'stopped' || !was.track;
          var title = cold ? (was.queue[0] ? was.queue[0].title : '') : was.track.title;
          return begin(z, title, conn.guest, function () {
            var s = z.s;
            if (s.playback === 'playing') return;
            if (s.playback === 'stopped' || !s.track) {
              var queue = topUp(s.queue.slice(), null);
              var first = queue.shift();
              load(z, first, { queue: topUp(queue, first), event: emit('wake', who()) });
              return;
            }
            // Carrying on with Homie's own song takes the speaker back too.
            update(z, { playback: 'playing', positionAt: Date.now(), elsewhere: null, event: emit('play', who()) });
          }, !cold);
        },
        pause: function () {
          var z = Z(); if (!z || z.s.playback !== 'playing') return;
          update(z, { playback: 'paused', position: H.livePosition(z.s), positionAt: Date.now(), event: emit('pause', who()) });
        },
        toggle: function () { if (get().playback === 'playing') hub.pause(); else return hub.play(); },
        stop: function () {
          var z = Z(); if (!z) return;
          clearVoice(z);
          clearTimeout(z.startTimer);
          update(z, { playback: 'stopped', track: null, position: 0, positionAt: Date.now(), starting: null, ducked: false, outputVolume: z.s.volume, voice: VOICE_OFF });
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
          var chosen = z.s.queue[index];
          if (!chosen) return;
          return begin(z, chosen.title, conn.guest, function () {
            var s = z.s;
            var queue = s.queue.filter(function (t) { return t.qid !== chosen.qid; });
            if (queue.length === s.queue.length) return;   // it left the queue while the speaker woke
            if (s.track) z.history.push(s.track);
            load(z, chosen, { queue: topUp(queue, chosen), event: emit('skip', { dir: 1, by: conn.guest }) });
          });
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
        enqueue: function (track, done) { return addSong(track, conn.guest, done); },
        search: function (text, cb) {
          // A real hub would answer later; keep the same shape here.
          setTimeout(function () { cb(searchCatalogue(text)); }, 120);
        },
        playPick: function (id) {
          var z = Z(); if (!z) return;
          var pick = PICKS.filter(function (p) { return p.id === id; })[0];
          if (!pick) return;
          return begin(z, pick.title, conn.guest, function () {
            var pool = CATALOGUE.filter(function (t) { return !pick.tag || t.tags.indexOf(pick.tag) >= 0; });
            pool = pool.slice().sort(function () { return Math.random() - 0.5; });
            var first = pool.shift();
            var was = z.s.playback;
            load(z, first, {
              queue: topUp(pool.slice(0, 5).map(function (t) { return q(t); }), first),
              event: emit(was === 'stopped' ? 'wake' : 'skip', { dir: 1, by: conn.guest })
            });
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
        voicePick: function (index, done) {
          var z = Z(); if (!z) return null;
          var t = z.s.voice.results[index];
          if (!t) return null;
          // The search closes when the song has been taken, not before: if
          // it is refused, the results are still there to choose from.
          return addSong(t, conn.guest, done, function () {
            clearVoice(z);
            z.s = Object.assign({}, z.s, { ducked: false, outputVolume: z.s.volume, voice: VOICE_OFF });
          });
        },
        showBoard: function (displayId, zoneId, done) { showBoard(conn, displayId, zoneId, done); return true; },
        stopBoard: function (displayId, done) { stopBoard(displayId, done); return true; },
        /* Answered a moment later, as the real hub's are. */
        renamePanel: function (id, name, done) {
          var result = renamePanel(String(id), name);
          if (result.ok) broadcast();
          if (done) setTimeout(function () { done(result); }, 0);
          return true;
        },
        forgetPanel: function (id, done) {
          var result = forgetPanel(String(id));
          if (result.ok) broadcast();
          if (done) setTimeout(function () { done(result); }, 0);
          return true;
        },
        onNotice: function (fn) {
          conn.notices.push(fn);
          return function () {
            var i = conn.notices.indexOf(fn);
            if (i >= 0) conn.notices.splice(i, 1);
          };
        },

        /* ---- Demo only ---------------------------------------------------- */
        guestAdd: function (name) {
          var z = Z(); if (!z) return null;
          var avoid = {};
          if (z.s.track) avoid[z.s.track.id] = 1;
          z.s.queue.forEach(function (t) { avoid[t.id] = 1; });
          // A guest's song just arrives: the wait is theirs to sit through, not this screen's.
          return put(z, randomTrack(avoid), name || GUESTS[Math.floor(Math.random() * GUESTS.length)]);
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
          if (conn.panel && panels[conn.panel]) panels[conn.panel].lastSeen = Date.now();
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
      /* Demo and pretend hub only: house.startup({ ms: 4000 }) makes every
         start take four seconds; { outcome: 'stall' } makes it never begin.
         Returns the settings. */
      startup: function (patch) { return Object.assign(startup, patch || {}); },
      /* The same for adding a song to a playing speaker:
         house.adding({ ms: 5000 }) makes the answer take five seconds,
         { outcome: 'refuse' } makes it a no, { outcome: 'silent', waitMs:
         8000 } never answers and gives up after eight. */
      adding: function (patch) { return Object.assign(adding, patch || {}); },
      /* Music Homie did not start, and the board on a screen: see
         setElsewhere, casting and setDisplay above. */
      elsewhere: setElsewhere,
      casting: function (patch) { Object.assign(casting, patch || {}); broadcast(); return casting; },
      display: setDisplay,
      displays: function () { return displays.map(function (d) { return Object.assign({}, d); }); },
      /* Demo and pretend hub only: make one of the pretend panels come or
         go. house.panelHere('pretend-panel-shed', 'kitchen') connects it,
         tuned in to that speaker; house.panelHere(id, null) unplugs it. */
      panelHere: function (id, zoneId) {
        var p = panels[id];
        if (!p) return false;
        p.here = zoneId && zoneById(zoneId) ? zoneId : null;
        p.lastSeen = Date.now();
        broadcast();
        return true;
      },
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
