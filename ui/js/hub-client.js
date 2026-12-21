/*
 * The real hub client: the same object a mock connection hands a screen (see
 * the top of mock-hub.js), fed by the Homie hub over a WebSocket.
 *
 *   var hub = H.connectHub({ label: 'Hall panel', kind: 'panel', name: null, zone: null });
 *
 *   kind   'panel' | 'phone' | 'board'
 *   name   the person's name on a phone, null on a shared screen
 *   zone   a speaker to tune in to straight away, or null
 *   url    optional: the WebSocket address, when it is not this page's host
 *
 * hub/PROTOCOL.md is the contract, and everything that knows what goes over
 * the wire is in this file: the three "Wire" sections below build the frames
 * that go out, read the frames that come in, and turn the hub's state object
 * into the one state.js describes. Nothing else in the UI changes.
 *
 * What it adds to the mock's shape (all optional for a view to use):
 *   hub.onNotice(fn)   fn({ text }) when the hub refuses a command and says why
 *   hub.setName(name)  change this screen's guest name
 *   hub.status()       connection facts, for debugging
 *   hub.close()        stop for good
 *
 * Where it differs from the mock: the hub answers later, so enqueue() and
 * voicePick() cannot return the queued item. They return { qid: null } when
 * the request was sent and null when it could not be; the new row's qid
 * arrives with the 'added' event.
 */
(function (H) {
  'use strict';

  var PING_MS = 30000;            // measure the clock offset this often
  var FIRST_PINGS_MS = [0, 700, 2500]; // and a few quick ones after connecting
  var PONG_WAIT_MS = 10000;       // no pong in this long: the line is dead
  var OPEN_WAIT_MS = 8000;        // no welcome in this long: try again
  var REPLY_WAIT_MS = 8000;       // give up on a command's reply
  var BACKOFF_MS = [1000, 2000, 4000, 8000, 15000];
  var NUDGE_MS = 60;              // a spinning knob sends at most one nudge per this
  var VOICE_NOTICE_MS = 4500;     // how long "voice is not set up" stays up
  var VOICE_ASKED_MS = 6000;      // an error this soon after asking is ours
  var OFFSET_SLACK_MS = 20;       // ignore offset changes smaller than this

  var PLAYBACK = { playing: 1, paused: 1, stopped: 1 };
  var VOICE_PHASE = { off: 1, listening: 1, thinking: 1, results: 1, error: 1 };
  var VOICE_OFF = { phase: 'off', text: '', results: [], owner: null, by: null };

  function text(v) { return v == null ? '' : String(v); }
  function num(v, fallback) { v = Number(v); return isFinite(v) ? v : fallback; }
  function level(v, fallback) { return Math.max(0, Math.min(100, Math.round(num(v, fallback)))); }

  function defaultUrl() {
    var secure = location.protocol === 'https:';
    return (secure ? 'wss://' : 'ws://') + location.host + '/homie/ws';
  }

  H.connectHub = function (opts) {
    opts = opts || {};
    var kind = opts.kind || 'panel';
    var label = opts.label || 'Screen';
    var name = opts.name || null;
    var wantZone = opts.zone || null;   // sent in every hello
    var url = opts.url || defaultUrl();

    var store = H.createStore(Object.assign(H.emptyState(), {
      connected: false,
      me: { id: '', name: name, label: label }
    }));

    var ws = null, open = false, closed = false, greeted = false;
    var attempt = 0, retryTimer = null, openTimer = null;
    var pingTimer = null, pongTimer = null, pingSentAt = 0, firstPings = [];
    var offset = 0, samples = [], lastRtt = null;
    var lastRaw = null;               // the hub's latest state, untouched
    var cmdSeq = 0, pending = {};     // id -> { done, timer }
    var nudge = 0, nudgeTimer = null;
    var notices = [];
    var askedVoiceAt = 0, prevPhase = 'off', episode = null, hold = null, holdTimer = null;
    var wallAt = Date.now(), tickAt = mono(), jumpTimer = null;

    function mono() { return window.performance && performance.now ? performance.now() : Date.now(); }

    /* ================================================================ */
    /* Wire: what goes out                                               */
    /* ================================================================ */
    function send(msg) {
      if (!open) return false;
      try { ws.send(JSON.stringify(msg)); return true; } catch (e) { return false; }
    }
    function hello() {
      return { t: 'hello', kind: kind, label: label, name: name, zone: wantZone };
    }
    /* done, when given, is always called later, with the hub's reply or with
       { ok: false } when there was none. Never throws. */
    function cmd(cmdName, args, done) {
      var msg = { t: 'cmd', name: cmdName };
      if (args) msg.args = args;
      var id = 0;
      if (done) {
        id = ++cmdSeq;
        msg.id = id;
        pending[id] = { done: done, timer: setTimeout(function () { settle(id, { ok: false }); }, REPLY_WAIT_MS) };
      }
      var sent = send(msg);
      if (!sent && id) setTimeout(function () { settle(id, { ok: false }); }, 0);
      return sent;
    }
    /* A command whose refusal is worth telling the person about. */
    function ask(cmdName, args, failed) {
      return cmd(cmdName, args, function (reply) {
        if (reply.ok) return;
        if (failed) failed();
        if (reply.error) notify(text(reply.error));
      });
    }
    function settle(id, reply) {
      var p = pending[id];
      if (!p) return;
      delete pending[id];
      clearTimeout(p.timer);
      try { p.done(reply); } catch (e) { /* a view's mistake must not stop the client */ }
    }
    function ping() {
      pingSentAt = Date.now();
      if (!send({ t: 'ping', at: pingSentAt })) return;
      clearTimeout(pongTimer);
      pongTimer = setTimeout(function () { drop(); }, PONG_WAIT_MS);
    }

    /* ================================================================ */
    /* Wire: what comes in                                               */
    /* ================================================================ */
    function onMessage(data) {
      var msg;
      try { msg = JSON.parse(data); } catch (e) { return; }
      if (!msg || typeof msg !== 'object') return;
      if (msg.t === 'welcome') {
        hub.id = text(msg.id);
        // A first guess, good to within the network delay, so the first
        // state is not read against a clock that may be years out.
        if (!samples.length && isFinite(msg.serverTime)) offset = msg.serverTime - Date.now();
        greet();
      } else if (msg.t === 'state') {
        if (!msg.state || typeof msg.state !== 'object') return;
        greet();
        lastRaw = msg.state;
        apply();
      } else if (msg.t === 'reply') {
        settle(msg.id, { ok: msg.ok === true, result: msg.result, error: msg.error });
      } else if (msg.t === 'pong') {
        onPong(msg);
      }
    }

    /* The hub is talking to us: the connection counts as made. */
    function greet() {
      if (greeted) return;
      greeted = true;
      clearTimeout(openTimer);
      attempt = 0;
      startPings();
    }

    /* ---- Clocks ------------------------------------------------------- */
    /* offset = hub clock minus this screen's clock. The sample with the
       shortest round trip among the last few is the one to trust. */
    function onPong(msg) {
      if (msg.at !== pingSentAt) return;
      clearTimeout(pongTimer);
      var now = Date.now();
      var rtt = now - msg.at;
      if (!isFinite(msg.serverTime) || rtt < 0 || rtt > PONG_WAIT_MS) { resync(); return; }
      lastRtt = rtt;
      samples.push({ rtt: rtt, offset: msg.serverTime - (msg.at + now) / 2 });
      if (samples.length > 5) samples.shift();
      var best = samples[0];
      samples.forEach(function (s) { if (s.rtt < best.rtt) best = s; });
      if (Math.abs(best.offset - offset) > OFFSET_SLACK_MS) {
        offset = best.offset;
        apply();
      }
    }
    function toLocal(hubTime) { return Math.round(hubTime - offset); }
    function startPings() {
      stopPings();
      firstPings = FIRST_PINGS_MS.map(function (ms) { return setTimeout(ping, ms); });
      pingTimer = setInterval(ping, PING_MS);
    }
    function stopPings() {
      firstPings.forEach(clearTimeout);
      firstPings = [];
      clearInterval(pingTimer);
      clearTimeout(pongTimer);
    }
    /* This screen's clock was set while we were running (a panel with no
       clock battery getting the time from the network): measure afresh. */
    function resync() {
      samples = [];
      if (open) ping();
    }
    function watchClock() {
      var wall = Date.now(), tick = mono();
      var jumped = Math.abs((wall - wallAt) - (tick - tickAt)) > 1000;
      wallAt = wall; tickAt = tick;
      if (jumped) resync();
    }

    /* ================================================================ */
    /* Wire: the hub's state object, made into the one in state.js       */
    /* ================================================================ */
    function tidyTrack(t) {
      if (!t || typeof t !== 'object') return null;
      var o = Object.assign({}, t);
      o.title = text(t.title) || 'Untitled';
      o.id = t.id != null ? String(t.id) : o.title;
      o.artist = text(t.artist);
      o.album = text(t.album);
      o.source = text(t.source);
      o.live = t.live === true;
      o.duration = o.live ? 0 : Math.max(0, num(t.duration, 0));
      o.bpm = num(t.bpm, 0) > 0 ? Number(t.bpm) : null;
      if (Array.isArray(t.genres)) o.genres = t.genres.filter(function (g) { return typeof g === 'string'; });
      else delete o.genres;
      if (typeof t.image !== 'string' || !t.image) delete o.image;
      if (!t.palette || typeof t.palette !== 'object') delete o.palette;
      return o;
    }
    function tidyQueue(list) {
      if (!Array.isArray(list)) return [];
      var seen = {};
      return list.map(function (t) {
        var o = tidyTrack(t);
        if (!o) return null;
        var qid = t.qid != null ? String(t.qid) : o.id;
        while (seen[qid]) qid += "'";       // rows need distinct ids
        seen[qid] = 1;
        o.qid = qid;
        o.addedBy = t.addedBy ? text(t.addedBy) : null;
        o.votes = Math.max(0, Math.round(num(t.votes, 0)));
        return o;
      }).filter(Boolean);
    }
    function tidyZones(list) {
      if (!Array.isArray(list)) return [];
      return list.map(function (z) {
        if (!z || z.id == null) return null;
        return Object.assign({}, z, {
          id: String(z.id),
          name: text(z.name) || String(z.id),
          kind: text(z.kind),
          playback: PLAYBACK[z.playback] ? z.playback : 'stopped',
          title: text(z.title),
          listeners: Math.max(0, Math.round(num(z.listeners, 0)))
        });
      }).filter(Boolean);
    }
    function tidyPicks(list) {
      if (!Array.isArray(list)) return [];
      return list.map(function (p) {
        if (!p || p.id == null) return null;
        return Object.assign({}, p, { id: String(p.id), title: text(p.title) || 'Untitled', note: text(p.note) });
      }).filter(Boolean);
    }
    function tidyVoice(v) {
      if (!v || typeof v !== 'object') return VOICE_OFF;
      return Object.assign({}, v, {
        phase: VOICE_PHASE[v.phase] ? v.phase : 'off',
        text: text(v.text),
        results: Array.isArray(v.results) ? v.results.map(tidyTrack).filter(Boolean) : [],
        owner: v.owner != null ? String(v.owner) : null,
        by: v.by ? text(v.by) : null
      });
    }
    function tidyEvent(e) {
      if (!e || typeof e !== 'object' || e.seq == null || !e.type) return null;
      return {
        seq: e.seq,
        type: String(e.type),
        at: isFinite(e.at) ? toLocal(e.at) : Date.now(),
        data: e.data && typeof e.data === 'object' ? e.data : {}
      };
    }
    function tidy(raw) {
      var track = tidyTrack(raw.track);
      var playback = PLAYBACK[raw.playback] ? raw.playback : 'stopped';
      if (!track && playback !== 'stopped') playback = 'stopped';
      var volume = level(raw.volume, 40);
      var me = raw.me && typeof raw.me === 'object' ? raw.me : {};
      var zone = raw.zone && raw.zone.id != null
        ? { id: String(raw.zone.id), name: text(raw.zone.name) || String(raw.zone.id), kind: text(raw.zone.kind) }
        : null;
      return Object.assign(H.emptyState(), raw, {
        connected: raw.connected !== false,
        me: { id: me.id != null ? String(me.id) : hub.id, name: me.name ? text(me.name) : null, label: text(me.label) || label },
        zone: zone,
        zones: tidyZones(raw.zones),
        playback: playback,
        track: track,
        position: Math.max(0, num(raw.position, 0)),
        positionAt: isFinite(raw.positionAt) ? toLocal(raw.positionAt) : Date.now(),
        bpm: num(raw.bpm, 0) > 0 ? Number(raw.bpm) : (track ? track.bpm : null),
        volume: volume,
        outputVolume: level(raw.outputVolume, volume),
        ducked: raw.ducked === true,
        queue: tidyQueue(raw.queue),
        picks: tidyPicks(raw.picks),
        voice: tidyVoice(raw.voice),
        event: tidyEvent(raw.event)
      });
    }

    /* ---- Voice search that is not there yet --------------------------- */
    /* Until the hub can listen, voiceStart makes it show phase 'error' for
       a moment and go back to 'off'. That is not the same as "nothing
       heard", so an error that did not follow listening is marked
       voice.reason = 'unavailable' (the hub may also say so itself). It is
       pinned to the screen that asked and kept up long enough to read,
       however short the hub's moment is. */
    function voiceRules(v) {
      var phase = v.phase;
      if (phase !== 'error') episode = null;
      else if (!episode) {
        var cold = prevPhase !== 'listening' && prevPhase !== 'thinking';
        var unavailable = v.reason ? v.reason === 'unavailable' : cold;
        var mine = v.owner ? v.owner === hub.id : (Date.now() - askedVoiceAt < VOICE_ASKED_MS);
        episode = { unavailable: unavailable, mine: mine };
        if (unavailable && mine) {
          hold = {
            until: Date.now() + VOICE_NOTICE_MS,
            voice: Object.assign({}, v, { owner: hub.id, reason: 'unavailable', results: [] })
          };
        }
      }
      prevPhase = phase;

      if (phase === 'error' && episode.unavailable) {
        if (episode.mine) return hold ? hold.voice : Object.assign({}, v, { owner: hub.id, reason: 'unavailable' });
        // Somebody else's attempt, or nobody's: not this screen's news.
        return v.owner ? Object.assign({}, v, { reason: 'unavailable' }) : VOICE_OFF;
      }
      if (hold) {
        if (phase === 'off' && Date.now() < hold.until) {
          clearTimeout(holdTimer);
          holdTimer = setTimeout(function () { hold = null; apply(); }, hold.until - Date.now() + 10);
          return hold.voice;
        }
        dropHold();
      }
      return v;
    }
    function dropHold() { hold = null; clearTimeout(holdTimer); }

    function apply() {
      if (!lastRaw) return;
      var s = tidy(lastRaw);
      if (s.me.id) hub.id = s.me.id;
      s.voice = voiceRules(s.voice);
      if (s.zone) wantZone = s.zone.id;
      store.set(s);
    }

    /* ================================================================ */
    /* Connecting, and connecting again                                  */
    /* ================================================================ */
    function connect() {
      clearTimeout(retryTimer);
      retryTimer = null;
      if (closed || ws) return;
      var sock;
      try { sock = new WebSocket(url); } catch (e) { retry(); return; }
      ws = sock;
      clearTimeout(openTimer);
      openTimer = setTimeout(function () { if (ws === sock) drop(); }, OPEN_WAIT_MS);
      sock.onopen = function () {
        if (ws !== sock) return;
        open = true;
        send(hello());
      };
      sock.onmessage = function (e) { if (ws === sock) onMessage(e.data); };
      sock.onclose = function () { if (ws === sock) lost(); };
      sock.onerror = function () { /* onclose follows */ };
    }
    /* Close a line that has gone quiet and carry on as if it had dropped. */
    function drop() {
      var sock = ws;
      if (!sock) { retry(); return; }
      lost();
      try { sock.close(); } catch (e) { /* already gone */ }
    }
    function lost() {
      ws = null;
      open = false;
      greeted = false;
      clearTimeout(openTimer);
      stopPings();
      samples = [];
      Object.keys(pending).forEach(function (id) { settle(id, { ok: false }); });
      dropHold();
      prevPhase = 'off';
      episode = null;
      // Keep what was on screen, but nobody is listening any more.
      var s = store.get();
      if (s.connected || s.voice.phase !== 'off' || s.ducked) {
        store.set({ connected: false, voice: VOICE_OFF, ducked: false, outputVolume: s.volume });
      }
      retry();
    }
    function retry() {
      if (closed || retryTimer) return;
      var base = BACKOFF_MS[Math.min(attempt, BACKOFF_MS.length - 1)];
      attempt++;
      retryTimer = setTimeout(connect, Math.round(base * (0.75 + Math.random() * 0.5)));
    }
    /* The network came back, or the page was brought to the front: do not
       sit out the rest of a long wait. */
    function nudgeRetry() {
      if (closed || ws || !retryTimer) return;
      clearTimeout(retryTimer);
      retryTimer = setTimeout(connect, 300);
    }
    function onVisible() { if (!document.hidden) nudgeRetry(); }

    function notify(message) {
      notices.slice().forEach(function (fn) {
        try { fn({ text: message }); } catch (e) { /* keep going */ }
      });
    }

    /* ================================================================ */
    /* The hub object: the same commands as the mock                     */
    /* ================================================================ */
    function tuned() { return !!store.get().zone; }

    var hub = {
      id: '',          // set by the hub's welcome; matches state.me.id
      store: store,

      tuneIn: function (zoneId) {
        if (zoneId == null) return;
        var was = wantZone;
        wantZone = String(zoneId);
        ask('tuneIn', { zone: wantZone }, function () {
          var z = store.get().zone;
          wantZone = z ? z.id : was;
        });
      },
      tuneOut: function () { wantZone = null; cmd('tuneOut'); },

      play: function () { ask('play'); },
      pause: function () { ask('pause'); },
      toggle: function () { ask('toggle'); },
      stop: function () { ask('stop'); },
      next: function () { ask('next'); },
      previous: function () { ask('previous'); },

      setVolume: function (v) { cmd('setVolume', { volume: level(v, store.get().volume) }); },
      /* The first click goes at once; clicks that follow within a few
         milliseconds are added up and sent as one. */
      nudgeVolume: function (delta) {
        delta = num(delta, 0);
        if (!delta) return;
        if (nudgeTimer) { nudge += delta; return; }
        cmd('nudgeVolume', { delta: delta });
        nudgeTimer = setTimeout(function () {
          nudgeTimer = null;
          var d = nudge;
          nudge = 0;
          if (d) hub.nudgeVolume(d);
        }, NUDGE_MS);
      },

      playQueueItem: function (index) { ask('playQueueItem', { index: index }); },
      boost: function (index) { ask('boost', { index: index }); },
      enqueue: function (track) {
        if (!track || track.id == null || !tuned()) return null;
        return ask('enqueue', { track: track }) ? { qid: null } : null;
      },
      search: function (query, cb) {
        cmd('search', { text: text(query) }, function (reply) {
          var found = reply.ok && Array.isArray(reply.result) ? reply.result.map(tidyTrack).filter(Boolean) : [];
          if (cb) cb(found);
        });
      },
      playPick: function (id) { ask('playPick', { id: id }); },

      voiceStart: function () {
        if (!tuned()) return;
        askedVoiceAt = Date.now();
        ask('voiceStart');
      },
      voiceStop: function () { cmd('voiceStop'); },
      voiceCancel: function () {
        if (hold) { dropHold(); apply(); }
        cmd('voiceCancel');
      },
      voicePick: function (index) {
        if (!store.get().voice.results[index]) return null;
        return ask('voicePick', { index: index }) ? { qid: null } : null;
      },

      /* ---- Beyond the mock's shape ------------------------------------ */
      onNotice: function (fn) {
        notices.push(fn);
        return function () {
          var i = notices.indexOf(fn);
          if (i >= 0) notices.splice(i, 1);
        };
      },
      setName: function (newName) {
        name = newName ? text(newName) : null;
        cmd('setName', { name: name });
      },
      status: function () {
        return { url: url, open: open, attempt: attempt, offset: Math.round(offset), rtt: lastRtt, zone: wantZone };
      },
      close: function () {
        closed = true;
        clearTimeout(retryTimer);
        clearInterval(jumpTimer);
        clearTimeout(nudgeTimer);
        window.removeEventListener('online', nudgeRetry);
        document.removeEventListener('visibilitychange', onVisible);
        if (ws) drop();
      }
    };

    window.addEventListener('online', nudgeRetry);
    document.addEventListener('visibilitychange', onVisible);
    jumpTimer = setInterval(watchClock, 2000);
    connect();
    return hub;
  };
})(window.Homie = window.Homie || {});
