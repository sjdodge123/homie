/*
 * The real hub client: the same object a mock connection hands a screen (see
 * the top of mock-hub.js), fed by the Homie hub over a WebSocket.
 *
 *   var hub = H.connectHub({ label: 'Hall panel', kind: 'panel', name: null, zone: null });
 *
 *   kind   'panel' | 'phone' | 'board'
 *   name   the person's name on a phone, null on a shared screen
 *   zone   a speaker to tune in to straight away, or null
 *   panel  optional: on a Car Thing, the id that says which panel this is.
 *          The hub then keeps a name for it, which arrives as state.me.label
 *          (see "Panels and their names" in hub/PROTOCOL.md)
 *   url    optional: the WebSocket address, when it is not this page's host
 *   voice  optional: false when /homie/health said the hub cannot do voice
 *
 * hub/PROTOCOL.md is the contract, and everything that knows what goes over
 * the wire is in this file: the three "Wire" sections below build the frames
 * that go out, read the frames that come in, and turn the hub's state object
 * into the one state.js describes. Nothing else in the UI changes.
 *
 * What it adds to the mock's shape (all optional for a view to use):
 *   hub.onNotice(fn)   fn({ text, kind }) when the hub refuses a command and
 *                      says why. kind is 'refused', or 'stalled' for something
 *                      that should have started music, or 'notAdded' when a
 *                      song this screen asked for was not added. (The mock
 *                      has onNotice too, for 'notAdded' only.)
 *   hub.canVoice()     { ok: true }, or { ok: false, reason, short } when voice
 *                      search cannot be offered on this screen
 *   hub.setName(name)  change this screen's guest name
 *   hub.showBoard(display, zone, done), hub.stopBoard(display, done)
 *                      the board on a Chromecast screen (PROTOCOL.md): slow,
 *                      answered through done as the mock's are
 *   hub.renamePanel(id, name, done)   name one of state.panels. done hears
 *                      { ok: true, name, named } with the name as the hub
 *                      kept it, or { ok: false, text } with why not. An
 *                      empty name puts the hub's own made-up name back.
 *   hub.forgetPanel(id, done)         drop one of state.panels that has gone
 *                      for good: { ok: true } or { ok: false, text }. The hub
 *                      refuses while the panel is connected. (The mock has
 *                      both, with the same answers.)
 *   hub.status()       connection facts, for debugging
 *   hub.close()        stop for good
 *
 * Where it differs from the mock: the hub answers later, so enqueue() and
 * voicePick() cannot return the queued item. They return { qid: null } when
 * the request was sent and null when it could not be (or when this screen
 * already has an add in flight); the new row's qid arrives with the 'added'
 * event. Both take a second argument, done(result), called once when the
 * hub has answered or has not answered in time: see "Adding a song" below.
 */
(function (H) {
  'use strict';

  var PING_MS = 30000;            // measure the clock offset this often
  var FIRST_PINGS_MS = [0, 700, 2500]; // and a few quick ones after connecting
  var PONG_WAIT_MS = 10000;       // no pong in this long: the line is dead
  var PROBE_QUIET_MS = 4000;      // nothing heard for this long: check the line before trusting it with a command
  var PROBE_WAIT_MS = 2500;       // and a check gets this long to be answered
  var OPEN_WAIT_MS = 8000;        // no welcome in this long: try again
  var REPLY_WAIT_MS = 8000;       // give up on a command's reply
  var ADD_WAIT_MS = 25000;        // except an add: the hub answers only once the music system has taken the song
  var BOARD_WAIT_MS = 45000;      // and the board on a screen: the hub waits for the screen itself
  var BACKOFF_MS = [1000, 2000, 4000, 8000, 15000];
  var VOL_SEND_MS = 60;           // a spinning knob sends at most one volume per this
  var VOL_HOLD_MS = 1500;         // our own volume outranks the hub's for this long
  var VOL_REPLY_MS = 2500;        // the hub answers a volume at once; slower than this, check the line
  var VOL_KEEP_MS = 15000;        // a level the line lost is sent again if the line is back this soon
  var VOICE_NOTICE_MS = 4500;     // how long "voice is not set up" stays up
  var MIN_TALK_MS = 300;          // a recording shorter than this is a slip, not a search
  var TALK_WAIT_MS = 5000;        // give up if the hub never says "listening"
  var UPLOAD_WAIT_MS = 20000;     // give up on sending a recording
  var VOICE_ASKED_MS = 6000;      // an error this soon after asking is ours
  var OFFSET_SLACK_MS = 20;       // ignore offset changes smaller than this
  var START_GRACE_MS = 700;       // our own "starting" outlives an ok reply by this, for the hub's to arrive
  var START_FAILED = "That one wouldn't start. Try again or pick another.";
  var NO_ANSWER = 'No answer from the hub. Try again in a moment.';
  var PANEL_ID = /^[A-Za-z0-9_-]{8,64}$/;   // what the hub will take as a panel's id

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
    // Which panel this is. Only a Car Thing knows; other screens send none.
    var panelId = kind === 'panel' && PANEL_ID.test(text(opts.panel)) ? text(opts.panel) : null;
    var url = opts.url || defaultUrl();

    var store = H.createStore(Object.assign(H.emptyState(), {
      connected: false,
      me: { id: '', name: name, label: label, panel: panelId }
    }));

    var ws = null, open = false, closed = false, greeted = false;
    var attempt = 0, retryTimer = null, openTimer = null;
    var pingTimer = null, pongTimer = null, pingSentAt = 0, firstPings = [];
    var lastHeard = 0, heard = 0;     // when the hub last said anything (mono), and how many times it has
    var probeTimer = null;            // a check of the line in flight
    var offset = 0, samples = [], lastRtt = null;
    var lastRaw = null;               // the hub's latest state, untouched
    var cmdSeq = 0, pending = {};     // id -> { done, timer }
    var vol = null;                   // { value, until, acked } while our own volume is showing
    var volSendTimer = null, volDirty = false, volHoldTimer = null;
    var askedVol = null;              // { value, at }: the last level sent that the hub has not answered
    var lostVol = null;               // { value, at }: a level turned to that a failing line never delivered
    var notices = [];
    var askedVoiceAt = 0, prevPhase = 'off', episode = null, hold = null, holdTimer = null;
    var wallAt = Date.now(), tickAt = mono(), jumpTimer = null;
    var recorder = H.createRecorder ? H.createRecorder() : null;
    var talk = null;                  // { saw, recording, timer } from button down to hand-over
    var upload = null;                // the recording on its way to the hub
    var start = null;                 // { title, by, at, seen, was } our own press on something that starts music
    var add = null;                   // { title, at } our own add, until the hub has answered it
    // Where the hub's http side is: the WebSocket address without its path.
    var httpBase = url.replace(/^ws/, 'http').replace(/\/homie\/ws.*$/, '');

    function mono() { return window.performance && performance.now ? performance.now() : Date.now(); }

    /* ================================================================ */
    /* Wire: what goes out                                               */
    /* ================================================================ */
    function send(msg) {
      if (!open) return false;
      try { ws.send(JSON.stringify(msg)); return true; } catch (e) { return false; }
    }
    function hello() {
      var msg = { t: 'hello', kind: kind, label: label, name: name, zone: wantZone };
      if (panelId) msg.panel = panelId;
      return msg;
    }
    /* done, when given, is always called later, with the hub's reply or,
       when there was none, with { ok: false, why }: 'timeout' (no answer in
       waitMs, REPLY_WAIT_MS unless given), 'lost' (the connection went) or
       'unsent'. Never throws. */
    function cmd(cmdName, args, done, waitMs) {
      var msg = { t: 'cmd', name: cmdName };
      if (args) msg.args = args;
      // Somebody is acting on a line that has said nothing for a while. It
      // may have died quietly, so ask first: the check goes out ahead of the
      // command and the hub answers it first. Not while an earlier command
      // is still being answered, which is what the hub would be busy with.
      if (open && mono() - lastHeard > PROBE_QUIET_MS && !Object.keys(pending).length) probe();
      var id = 0;
      if (done) {
        id = ++cmdSeq;
        msg.id = id;
        pending[id] = { done: done, timer: setTimeout(function () {
          settle(id, { ok: false, why: 'timeout' });
          probe();   // no answer at all: find out whether the line is still there
        }, waitMs || REPLY_WAIT_MS) };
      }
      var sent = send(msg);
      if (!sent && id) setTimeout(function () { settle(id, { ok: false, why: 'unsent' }); }, 0);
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
    /* A quick check of the line, for when somebody is waiting on it.

       A panel's link can die without the browser hearing of it: the panel
       moves from one Bluetooth bridge to another, or the link drops and
       comes back with the old connection stuck behind it. The page then
       believes it is connected, the knob moves the number on the screen,
       and nothing reaches the hub until the half-minute ping notices. So
       when it matters, ask now and give the answer a couple of seconds.
       Anything at all from the hub in that time is an answer. Silence
       closes the line and opens another at once, which does not wait
       behind whatever the old one was stuck on. */
    function probe() {
      if (!open || probeTimer) return;
      var sock = ws, before = heard;
      ping();
      probeTimer = setTimeout(function () {
        probeTimer = null;
        if (ws !== sock || heard !== before) return;
        drop();
        nudgeRetry();
      }, PROBE_WAIT_MS);
    }

    /* ================================================================ */
    /* Wire: what comes in                                               */
    /* ================================================================ */
    function onMessage(data) {
      var msg;
      try { msg = JSON.parse(data); } catch (e) { return; }
      if (!msg || typeof msg !== 'object') return;
      lastHeard = mono();
      heard++;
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
        resendVolume();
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
          listeners: Math.max(0, Math.round(num(z.listeners, 0))),
          // Busy with music Homie did not start.
          elsewhere: z.elsewhere && typeof z.elsewhere === 'object' ? {
            app: text(z.elsewhere.app) || 'Another app',
            playback: z.elsewhere.playback === 'paused' ? 'paused' : 'playing',
            title: text(z.elsewhere.title)
          } : null
        });
      }).filter(Boolean);
    }
    /* What the tuned speaker is playing that Homie did not start. */
    function tidyElsewhere(e) {
      if (!e || typeof e !== 'object') return null;
      var can = e.can && typeof e.can === 'object' ? e.can : {};
      return {
        app: text(e.app) || 'Another app',
        appId: text(e.appId),
        kind: e.kind === 'input' || e.kind === 'source' ? e.kind : 'app',
        playback: e.playback === 'paused' ? 'paused' : 'playing',
        track: tidyTrack(e.track),
        position: Math.max(0, num(e.position, 0)),
        positionAt: isFinite(e.positionAt) && e.positionAt ? toLocal(e.positionAt) : Date.now(),
        can: { pause: can.pause === true, skip: can.skip === true },
        via: e.via != null && e.via !== '' ? String(e.via) : null
      };
    }
    /* Screens the board can be shown on. */
    function tidyDisplays(list) {
      if (!Array.isArray(list)) return [];
      return list.map(function (d) {
        if (!d || d.id == null) return null;
        var on = d.showing && typeof d.showing === 'object' ? d.showing : null;
        return {
          id: String(d.id),
          name: text(d.name) || 'A screen',
          model: text(d.model),
          kind: text(d.kind),
          showing: on ? { zone: on.zone != null && on.zone !== '' ? String(on.zone) : null, url: text(on.url) } : null,
          problem: text(d.problem)
        };
      }).filter(Boolean);
    }
    /* Every panel the hub has met. firstSeen and lastSeen are the hub's
       clock on the wire and this screen's clock in the store. */
    function tidyPanels(list) {
      if (!Array.isArray(list)) return [];
      return list.map(function (p) {
        if (!p || p.id == null) return null;
        return Object.assign({}, p, {
          id: String(p.id),
          name: text(p.name) || 'Panel',
          named: p.named === true,
          connected: p.connected === true,
          zone: p.zone != null ? String(p.zone) : null,
          firstSeen: isFinite(p.firstSeen) && p.firstSeen > 0 ? toLocal(p.firstSeen) : 0,
          lastSeen: isFinite(p.lastSeen) && p.lastSeen > 0 ? toLocal(p.lastSeen) : 0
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
    function tidyStarting(v) {
      if (!v || typeof v !== 'object') return null;
      return { title: text(v.title), by: v.by ? text(v.by) : null, at: isFinite(v.at) ? toLocal(v.at) : Date.now() };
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
        me: {
          id: me.id != null ? String(me.id) : hub.id, name: me.name ? text(me.name) : null, label: text(me.label) || label,
          panel: me.panel != null ? String(me.panel) : null
        },
        panels: tidyPanels(raw.panels),
        zone: zone,
        zones: tidyZones(raw.zones),
        displays: tidyDisplays(raw.displays),
        elsewhere: zone ? tidyElsewhere(raw.elsewhere) : null,
        playback: playback,
        track: track,
        position: Math.max(0, num(raw.position, 0)),
        positionAt: isFinite(raw.positionAt) ? toLocal(raw.positionAt) : Date.now(),
        starting: tidyStarting(raw.starting),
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

    /* ---- Volume that follows the knob --------------------------------- */
    /* A turn of the knob shows at once: the store gets the new level
       before the hub has heard of it, and the level is sent as an absolute
       number, so what the hub ends up with is what the screen showed. While
       the knob is moving, states from the hub still carry older levels
       (each click is answered a little later); showing those would make
       the readout jump backwards. So our own level outranks the hub's
       until the hub has answered the last command and reports that level,
       or until the knob has been still for a moment. */
    function showVolume(v) {
      var s = store.get();
      if (!open || !s.zone) return;      // nothing to control: fail quietly
      v = level(v, s.volume);
      if (!vol && v === s.volume) return;
      vol = { value: v, until: Date.now() + VOL_HOLD_MS, acked: false };
      clearTimeout(volHoldTimer);
      volHoldTimer = setTimeout(releaseVolume, VOL_HOLD_MS + 20);
      if (v !== s.volume) store.set({ volume: v, outputVolume: s.ducked ? s.outputVolume : v });
      if (volSendTimer) { volDirty = true; return; }
      sendVolume();
    }
    function sendVolume() {
      var mine = vol;
      volDirty = false;
      if (!mine) return;
      clearTimeout(volSendTimer);
      volSendTimer = setTimeout(function () {
        volSendTimer = null;
        if (volDirty) sendVolume();
      }, VOL_SEND_MS);
      var asked = askedVol = { value: mine.value, at: mono() };
      var sent = cmd('setVolume', { volume: mine.value }, function (reply) {
        // Taken or refused, the hub has heard it. Silence leaves it owed.
        if ((reply.ok || reply.error) && askedVol === asked) askedVol = null;
        if (vol !== mine) return;         // the knob has moved on since
        if (reply.ok) { mine.acked = true; return; }
        releaseVolume();                  // refused: show what is really set
        if (reply.error) notify(text(reply.error));
      }, VOL_REPLY_MS);
      if (!sent) releaseVolume();
    }
    /* The line went while a level was on its way: what the screen showed
       was never set. If the line is back soon, set it, so the turn the
       person made is the turn they get. Later than that they have moved on,
       and a level arriving from nowhere would only startle. */
    function resendVolume() {
      var w = lostVol;
      if (!w) return;
      if (mono() - w.at > VOL_KEEP_MS) { lostVol = null; return; }
      if (!open || !store.get().zone) return;   // not tuned in again yet: the next state may be
      lostVol = null;
      showVolume(w.value);
    }
    function dropVolume() { vol = null; clearTimeout(volHoldTimer); }
    function releaseVolume() { dropVolume(); apply(); }
    function volumeRules(s) {
      if (!vol) return;
      if ((vol.acked && s.volume === vol.value) || Date.now() >= vol.until) { dropVolume(); return; }
      s.volume = vol.value;
      if (!s.ducked) s.outputVolume = vol.value;
      // Homie reads the level out from the event: keep him on the same number.
      var e = s.event;
      if (e && (e.type === 'volume' || e.type === 'loud') && e.data.volume !== vol.value) {
        s.event = Object.assign({}, e, { data: Object.assign({}, e.data, { volume: vol.value }) });
      }
    }

    /* ---- A press that starts music is answered at once ----------------- */
    /* PROTOCOL.md, "Starting something". A speaker can take seconds to
       wake, and the link to the hub is slow as well, so the screen must not
       wait for either: state.starting is set here, on the press itself, and
       the hub's own "starting" takes over when it arrives. Ours ends when
       the hub's has come and gone (the music began, or it stalled), when
       the music is seen to begin without it, when the hub says no, or when
       the hub never answers at all. */
    function playKey(s) { return s.playback + '|' + (s.track ? s.track.id : ''); }
    function dropStart() {
      if (start) clearTimeout(start.timer);
      start = null;
    }
    function endStart() {
      dropStart();
      if (open && lastRaw) apply();
      else if (store.get().starting) store.set({ starting: null });
    }
    function beginStart(title) {
      var s = store.get();
      if (!open || !s.zone) return null;
      dropStart();
      var mine = start = { title: text(title), by: name, at: Date.now(), seen: false, was: playKey(s), timer: null };
      if (!s.starting) store.set({ starting: { title: mine.title, by: mine.by, at: mine.at } });
      return mine;
    }
    function startRules(s) {
      if (!start) return;
      if (s.starting) { start.seen = true; return; }          // the hub's word from here on
      if (start.seen) { dropStart(); return; }                // it has come and gone
      if (s.playback === 'playing' && playKey(s) !== start.was) { dropStart(); return; }   // began before the hub could say so
      s.starting = { title: start.title, by: start.by, at: start.at };
    }
    /* Send a command that should start music. True when it was sent.
       then, when given, is called after the reply has been dealt with, with
       the reply and the sentence the person was told (null if none). */
    function askStart(title, cmdName, args, waitMs, then) {
      var mine = beginStart(title);
      return cmd(cmdName, args, function (reply) {
        var ours = !!mine && start === mine;
        var told = null;
        if (reply.ok) {
          // The hub's "starting" normally arrives before its reply. If it
          // has not, give it a moment, then stop showing ours.
          if (ours && !mine.seen) mine.timer = setTimeout(function () { if (start === mine && !mine.seen) endStart(); }, START_GRACE_MS);
        } else {
          var unanswered = ours && !mine.seen;
          if (ours) endStart();
          // The hub's own sentences say what to do ("Nothing to play yet.
          // Pick something first."). A bare refusal from the music system,
          // or no answer at all, gets Homie's.
          if (reply.error) told = /music system/i.test(reply.error) ? START_FAILED : text(reply.error);
          else if (unanswered) told = START_FAILED;
          if (told) notify(told, 'stalled');
        }
        if (then) then(reply, told);
      }, waitMs);
    }
    function upNext(s) {
      if (s.track && s.playback !== 'stopped') return s.track.title;
      return s.queue[0] ? s.queue[0].title : '';
    }

    /* ---- Adding a song --------------------------------------------------- */
    /* The hub replies to enqueue and voicePick only once the music system
       has taken the song, which for a streaming song can be ten seconds or
       more. So an add gets a longer wait than other commands, and from the
       press until the answer state.adding says what is on its way, so the
       screen can show it. One add at a time per screen: a second is not
       sent. done(result), when given, is called once:
         { ok: true, started }              taken. started: the speaker was
                                            quiet, so it is being played, not
                                            queued (state.starting has it)
         { ok: false, text, unanswered }    not added. text is what the
                                            person has been told (Homie says
                                            it too). unanswered: the hub did
                                            not say no, it did not answer, so
                                            the song may still turn up
       On a playing speaker the row itself arrives a little after the reply,
       with an 'added' event that carries its qid. */
    function askAdd(title, cmdName, args, done) {
      var s = store.get();
      if (add || !open || !s.zone) return null;
      var mine = add = { title: text(title), at: Date.now() };
      store.set({ adding: { title: mine.title, at: mine.at } });
      var finish = function (result) {
        if (mine.over) return;
        mine.over = true;
        if (add === mine) {
          add = null;
          if (open && lastRaw) apply(); else store.set({ adding: null });
        }
        if (done) { try { done(result); } catch (e) { /* a view's mistake must not stop the client */ } }
      };
      var failed = function (sentence, unanswered) {
        return { ok: false, text: sentence, unanswered: !!unanswered };
      };
      var sent;
      if (s.playback === 'stopped') {
        // The first song on a quiet speaker is played, not queued.
        sent = askStart(title, cmdName, args, ADD_WAIT_MS, function (reply, told) {
          // No reply, but the hub's own "starting" was seen: it has it in hand.
          if (reply.ok || (reply.why === 'timeout' && !told)) finish({ ok: true, started: true });
          else if (told) finish(failed(told, !reply.error));
          else { notify(H.ADD_LINES.unanswered, 'notAdded'); finish(failed(H.ADD_LINES.unanswered, true)); }
        });
      } else {
        sent = cmd(cmdName, args, function (reply) {
          if (reply.ok) { finish({ ok: true, started: false }); return; }
          var sentence = reply.error ? H.ADD_LINES.refused + text(reply.error) : H.ADD_LINES.unanswered;
          notify(sentence, 'notAdded');
          finish(failed(sentence, !reply.error));
        }, ADD_WAIT_MS);
      }
      if (!sent) {
        // It never left: nothing to wait for, and nothing for done to hear.
        done = null;
        mine.over = true;
        if (add === mine) { add = null; store.set({ adding: null }); }
        return null;
      }
      return { qid: null };
    }
    function addRules(s) { s.adding = add ? { title: add.title, at: add.at } : null; }

    /* ---- Press to talk: recording and sending -------------------------- */
    /* PROTOCOL.md, "Voice search". Button down: voiceStart goes to the hub
       and, at the same moment, the microphone is asked for, so it is open
       by the time the hub has lowered the music and says "listening". That
       is when recording starts. Button up: voiceStop, then the recording is
       posted to /homie/voice/<this screen's id>. */
    function canVoice() {
      if (opts.voice === false) return { ok: false, reason: "Voice search isn't set up yet.", short: 'not set up yet' };
      if (!recorder || !recorder.available()) return { ok: false, reason: "Homie can't hear on this screen.", short: 'no microphone here' };
      return { ok: true };
    }
    function endTalk() {
      if (!talk) return;
      clearTimeout(talk.timer);
      talk = null;
      recorder.cancel();
    }
    function record() {
      if (!talk || talk.recording || !talk.saw || !recorder.ready()) return;
      talk.recording = recorder.start(function () { hub.voiceStop(); });   // the 15 second cap
    }
    function followTalk(s) {
      if (!talk) return;
      var v = s.voice;
      if (v.phase === 'listening' && v.owner === hub.id) { talk.saw = true; record(); }
      else if (talk.saw || v.phase === 'error') endTalk();   // the hub closed it under us
    }
    function sendRecording(blob) {
      var xhr = new XMLHttpRequest();
      var failed = function () {
        if (upload !== xhr) return;
        upload = null;
        cmd('voiceCancel');
        notify("Homie couldn't send that. Try again.");
      };
      upload = xhr;
      try {
        xhr.open('POST', httpBase + '/homie/voice/' + encodeURIComponent(hub.id), true);
        xhr.timeout = UPLOAD_WAIT_MS;
        xhr.setRequestHeader('Content-Type', blob.type || 'audio/webm');
        xhr.onload = function () {
          if (xhr.status >= 200 && xhr.status < 300) { if (upload === xhr) upload = null; }
          else failed();
        };
        xhr.onerror = xhr.ontimeout = failed;
        xhr.send(blob);
      } catch (e) { failed(); }
    }
    function dropUpload() {
      var xhr = upload;
      upload = null;
      if (xhr) { try { xhr.abort(); } catch (e) { /* already finished */ } }
    }

    function apply() {
      if (!lastRaw) return;
      var s = tidy(lastRaw);
      if (s.me.id) hub.id = s.me.id;
      s.voice = voiceRules(s.voice);
      volumeRules(s);
      startRules(s);
      addRules(s);
      if (s.zone) wantZone = s.zone.id;
      store.set(s);
      followTalk(s);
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
      clearTimeout(probeTimer);
      probeTimer = null;
      samples = [];
      // What the screen showed and the hub never took: the level still on
      // show, or the last one sent that went unanswered.
      if (vol && !vol.acked) lostVol = { value: vol.value, at: mono() };
      else if (askedVol) lostVol = askedVol;
      askedVol = null;
      dropStart();   // before the replies are given up on, so it ends quietly
      Object.keys(pending).forEach(function (id) { settle(id, { ok: false, why: 'lost' }); });
      add = null;
      dropHold();
      endTalk();
      dropUpload();
      dropVolume();
      clearTimeout(volSendTimer);
      volSendTimer = null;
      volDirty = false;
      prevPhase = 'off';
      episode = null;
      // Keep what was on screen, but nobody is listening any more.
      var s = store.get();
      if (s.connected || s.voice.phase !== 'off' || s.ducked || s.starting || s.adding) {
        store.set({ connected: false, voice: VOICE_OFF, ducked: false, outputVolume: s.volume, starting: null, adding: null });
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
    /* The device says its network has changed (a panel moving to another
       bridge shows up as this): the line we hold may belong to the old one. */
    function onNetwork() { nudgeRetry(); probe(); }

    /* showBoard and stopBoard: the hub answers when the screen has. */
    function askBoard(cmdName, args, done) {
      return cmd(cmdName, args, function (reply) {
        if (!done) return;
        if (reply.ok) {
          done(Object.assign({}, reply.result && typeof reply.result === 'object' ? reply.result : {}, { ok: true }));
          return;
        }
        var unanswered = reply.why === 'timeout';
        done({
          ok: false, unanswered: unanswered,
          text: reply.error ? text(reply.error) : (unanswered ? H.BOARD_LINES.unanswered : H.BOARD_LINES.lost)
        });
      }, BOARD_WAIT_MS);
    }

    function notify(message, noticeKind) {
      notices.slice().forEach(function (fn) {
        try { fn({ text: message, kind: noticeKind || 'refused' }); } catch (e) { /* keep going */ }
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

      /* play, toggle, playQueueItem, playPick, and enqueue or voicePick on
         a quiet speaker start music: state.starting is set at once (see
         "A press that starts music is answered at once"). */
      play: function () {
        var s = store.get();
        if (s.playback === 'playing') ask('play'); else askStart(upNext(s), 'play');
      },
      pause: function () { ask('pause'); },
      toggle: function () {
        var s = store.get();
        if (s.playback === 'playing') ask('toggle'); else askStart(upNext(s), 'toggle');
      },
      stop: function () { ask('stop'); },
      next: function () { ask('next'); },
      previous: function () { ask('previous'); },

      /* Both show the new level at once and send it as an absolute number
         (see "Volume that follows the knob"). The first click goes to the
         hub immediately; while the knob keeps turning, at most one command
         goes every few milliseconds, carrying the latest level. */
      setVolume: function (v) { showVolume(v); },
      nudgeVolume: function (delta) {
        delta = num(delta, 0);
        if (!delta) return;
        showVolume((vol ? vol.value : store.get().volume) + delta);
      },

      playQueueItem: function (index) {
        var t = store.get().queue[index];
        if (t) askStart(t.title, 'playQueueItem', { index: index });
      },
      boost: function (index) { ask('boost', { index: index }); },
      /* See "Adding a song": done(result) hears how it went. */
      enqueue: function (track, done) {
        if (!track || track.id == null) return null;
        return askAdd(track.title, 'enqueue', { track: track }, done);
      },
      search: function (query, cb) {
        cmd('search', { text: text(query) }, function (reply) {
          var found = reply.ok && Array.isArray(reply.result) ? reply.result.map(tidyTrack).filter(Boolean) : [];
          if (cb) cb(found);
        });
      },
      playPick: function (id) {
        var pick = store.get().picks.filter(function (p) { return p.id === id; })[0];
        askStart(pick ? pick.title : '', 'playPick', { id: id });
      },

      canVoice: canVoice,
      voiceStart: function () {
        if (!tuned() || !open) return;
        var can = canVoice();
        if (!can.ok) { notify(can.reason); return; }
        endTalk();
        dropUpload();
        askedVoiceAt = Date.now();
        var mine = talk = { saw: false, recording: false, timer: null };
        mine.timer = setTimeout(function () { if (talk === mine && !mine.saw) endTalk(); }, TALK_WAIT_MS);
        recorder.prepare(function () {
          if (talk === mine) record();
        }, function () {
          if (talk !== mine) return;
          endTalk();
          cmd('voiceCancel');
          notify("Homie can't use the microphone here.");
        });
        ask('voiceStart');
      },
      voiceStop: function () {
        var mine = talk;
        talk = null;
        if (!mine) {
          // Nothing of ours was being recorded, so there is nothing to wait for.
          var v = store.get().voice;
          if (v.phase === 'listening' && v.owner === hub.id) cmd('voiceCancel');
          return;
        }
        clearTimeout(mine.timer);
        if (!mine.recording) {
          // Let go before the microphone or the hub was ready. (A plain slip
          // of the finger is caught by the screen, which cancels instead.)
          recorder.cancel();
          cmd('voiceCancel');
          notify("Homie wasn't ready to listen. Hold search and try again.");
          return;
        }
        cmd('voiceStop');
        recorder.stop(function (blob, ms) {
          if (!blob || ms < MIN_TALK_MS || blob.size < 200) { cmd('voiceCancel'); return; }
          sendRecording(blob);
        });
      },
      voiceCancel: function () {
        endTalk();
        dropUpload();
        if (hold) { dropHold(); apply(); }
        cmd('voiceCancel');
      },
      voicePick: function (index, done) {
        var found = store.get().voice.results[index];
        if (!found) return null;
        return askAdd(found.title, 'voicePick', { index: index }, done);
      },

      /* The board on a Chromecast screen. Both are slow; done(result) hears
         how it went, in the shape the mock uses (see the top of mock-hub.js). */
      showBoard: function (display, zoneId, done) {
        var args = { display: String(display) };
        if (zoneId) args.zone = String(zoneId);
        return askBoard('showBoard', args, done);
      },
      stopBoard: function (display, done) { return askBoard('stopBoard', { display: String(display) }, done); },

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
      renamePanel: function (id, newName, done) {
        return cmd('renamePanel', { panel: text(id), name: text(newName) }, function (reply) {
          var kept = reply.ok && reply.result && typeof reply.result === 'object' ? reply.result : {};
          if (!done) return;
          done(reply.ok ? { ok: true, name: text(kept.name), named: kept.named === true }
            : { ok: false, text: text(reply.error) || NO_ANSWER });
        });
      },
      forgetPanel: function (id, done) {
        return cmd('forgetPanel', { panel: text(id) }, function (reply) {
          if (done) done(reply.ok ? { ok: true } : { ok: false, text: text(reply.error) || NO_ANSWER });
        });
      },
      status: function () {
        return {
          url: url, open: open, attempt: attempt, offset: Math.round(offset), rtt: lastRtt, zone: wantZone,
          talking: !!talk, recording: !!(talk && talk.recording), uploading: !!upload, starting: !!start, adding: !!add
        };
      },
      close: function () {
        closed = true;
        clearTimeout(retryTimer);
        clearInterval(jumpTimer);
        clearTimeout(volSendTimer);
        clearTimeout(volHoldTimer);
        dropStart();
        add = null;
        endTalk();
        dropUpload();
        window.removeEventListener('online', onNetwork);
        if (netInfo) netInfo.removeEventListener('change', onNetwork);
        document.removeEventListener('visibilitychange', onVisible);
        clearTimeout(probeTimer);
        lostVol = null;
        if (ws) drop();
      }
    };

    window.addEventListener('online', onNetwork);
    var netInfo = navigator.connection && navigator.connection.addEventListener ? navigator.connection : null;
    if (netInfo) netInfo.addEventListener('change', onNetwork);
    document.addEventListener('visibilitychange', onVisible);
    jumpTimer = setInterval(watchClock, 2000);
    connect();
    return hub;
  };
})(window.Homie = window.Homie || {});
