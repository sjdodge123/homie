#!/usr/bin/env node
/*
 * A pretend Homie hub, for trying the real hub client (js/hub-client.js)
 * without a music system. It serves the pages in ui/, answers
 * /homie/health and speaks the WebSocket protocol in hub/PROTOCOL.md at
 * /homie/ws. Behind it is the same pretend house the pages' own mock uses
 * (js/mock-hub.js), so everything in it is invented.
 *
 *   node dev/fake-hub.js            then open http://127.0.0.1:8378/panel.html
 *   node dev/fake-hub.js --port=9000 --host=0.0.0.0 --skew=0
 *
 * It needs Node and nothing else. It is a development tool, not part of
 * what a panel loads, and it is not the real hub.
 *
 * On purpose it is awkward in the ways a real music system is:
 *   - its clock is wrong (--skew, milliseconds; about 400 days by default),
 *     so a screen that forgets to convert clocks shows it at once
 *   - titles and names are long, genres and tempo are mostly missing, one
 *     album is empty, one song is live radio with no length (search for
 *     "radio"), one picture is broken and one is slow
 *   - there are twenty speakers, most of them switched off (tuning in to
 *     one of those is refused, with a reason)
 *   - voice search follows PROTOCOL.md ("Voice search"): voiceStart lowers
 *     the music and says "listening", the screen posts its recording to
 *     /homie/voice/<screen id>, then come "thinking" and "results". There
 *     is no speech-to-text here, so what it "hears" is a canned phrase; the
 *     recording itself is only measured (see /fake/status) and kept in
 *     memory, never written to disk
 *
 * Switches, changed while it runs by opening an address:
 *   /fake/status                     what is set, and who is connected
 *   /fake/set?messy=0                tidy data, as the mock has it
 *   /fake/set?voice=stt              the real hub's voice steps (the default)
 *   /fake/set?voice=off              no speech-to-text: /homie/health says
 *                                    "voice": false and voiceStart goes
 *                                    straight to an error
 *   /fake/set?voice=on               the mock's scripted voice search
 *   /fake/set?voice=off&voiceOwner=1 the error names the screen that asked
 *   /fake/set?errorMs=300            how long that error lasts
 *   /fake/set?sttMs=2500             how long "thinking" takes
 *   /fake/set?hear=kettle%20on       what the next recording will "say"
 *                                    (hear=nothing for silence)
 *   /fake/voice/last                 the last recording, to listen to
 *   /fake/set?picks=0                nothing to pick from when idle
 *   /fake/set?queue=0   (or 1, all)  how much of the queue to send
 *   /fake/set?zones=0   (or 16)      how many extra speakers to list
 *   /fake/set?latency=150            delay every frame, each way
 *   /fake/set?volLag=300             change the volume this long after the
 *                                    command, as a slow music system does
 *   /fake/set?startMs=6000           how long a speaker takes to begin playing
 *                                    (3000 by default; 0 for at once). Until
 *                                    then state.starting is set, as in
 *                                    PROTOCOL.md, "Starting something"
 *   /fake/set?start=stall            the next starts never begin: 'stalled'
 *                                    after stallMs (25000 by default)
 *   /fake/set?start=refuse           the music system refuses them: an error
 *                                    reply a moment after the command
 *   /fake/set?start=ok               back to starting properly
 *   /fake/set?addMs=12000            how long the hub takes to answer an add
 *                                    to a playing speaker (2000 by default):
 *                                    it answers only once the music system
 *                                    has the song
 *   /fake/set?addedMs=3000           how long after that answer the row and
 *                                    its 'added' event turn up (1000)
 *   /fake/set?addQid=0               the 'added' event does not name the row
 *   /fake/set?add=refuse             the music system refuses adds: an error
 *                                    reply
 *   /fake/set?add=silent             adds are never answered and never arrive
 *   /fake/set?add=ok                 back to adding properly
 *   /fake/elsewhere?zone=kitchen     that speaker is busy with music Homie did
 *                                    not start (PROTOCOL.md, "Music that Homie
 *                                    did not start"). Optional: app=Spotify,
 *                                    title=, artist=, playback=paused,
 *                                    kind=input, via=downstairs (it only
 *                                    follows that group); title=none for an
 *                                    app that does not say what it plays
 *   /fake/elsewhere?zone=kitchen&playback=off
 *                                    and free again
 *   /fake/set?cast=off               this hub does not cast: state.displays is
 *                                    empty (PROTOCOL.md, "The board on a
 *                                    Chromecast screen")
 *   /fake/set?cast=fail              screens will not open the board
 *   /fake/set?cast=silent            showBoard and stopBoard are never answered
 *   /fake/set?cast=ok                back to showing it properly
 *   /fake/set?castMs=7000            how long a screen takes (7000 by default,
 *                                    as real ones did)
 *   /fake/display?id=tv&busy=a%20film
 *                                    that screen is busy with another app, so
 *                                    the hub refuses it (busy= to free it)
 *   /fake/display?id=tv&drop=1       the screen closes the board by itself
 *   /fake/display?id=tv&problem=1    the hub has given up on a screen that
 *                                    keeps closing the board (problem=0 clears)
 *   /fake/drop                       cut every connection (screens reconnect)
 *   /fake/down?ms=8000               cut them and refuse new ones for a while
 *   /fake/guest?do=add&name=Priya&zone=downstairs
 *                                    a guest does something: add, skip, back,
 *                                    boost, up, down, loud, tune, pause, play,
 *                                    stop (to get back to a quiet speaker)
 */
'use strict';

var http = require('http');
var fs = require('fs');
var path = require('path');
var crypto = require('crypto');
var vm = require('vm');

var UI = path.resolve(__dirname, '..');

function arg(name, fallback) {
  var hit = process.argv.filter(function (a) { return a.indexOf('--' + name + '=') === 0; })[0];
  return hit ? hit.slice(name.length + 3) : fallback;
}
var PORT = Number(arg('port', 8378));
var HOST = arg('host', '127.0.0.1');
var SKEW = Number(arg('skew', 400 * 86400000 + 4321));

var opt = { messy: true, voice: 'stt', voiceOwner: false, errorMs: 500, picks: true, queue: 'all', zones: 16, latency: 0, volLag: 0, sttMs: 1500, hear: '', startMs: 3000, start: 'ok', stallMs: 25000, addMs: 2000, addedMs: 1000, add: 'ok', addQid: true, cast: 'ok', castMs: 7000 };
var HEARD = ['stairwell disco', 'the cushion kings', 'slow songs for sunday', 'xylophone zebra quartz'];
var heardAt = 0;
var lastVoice = null;   // { bytes, type, webm, from, data } of the last recording received
var stt = {};           // zone id -> { owner, by, phase, text, results, timer }
var downUntil = 0;

function now() { return Date.now() + SKEW; }

/* ---- The pretend house: the pages' own mock, run here ------------------- */
var box = { window: {}, setTimeout: setTimeout, clearTimeout: clearTimeout, setInterval: setInterval, clearInterval: clearInterval, console: console };
vm.createContext(box);
['js/state.js', 'js/mock-hub.js'].forEach(function (file) {
  vm.runInContext(fs.readFileSync(path.join(UI, file), 'utf8'), box, { filename: file });
});
var H = box.window.Homie;
var house = H.createMockHouse();
function applyStartup() {
  var outcome = opt.start === 'stall' || opt.start === 'refuse' ? opt.start : 'ok';
  house.startup({ ms: Number(opt.startMs) || 0, outcome: outcome, stallMs: Number(opt.stallMs) || 25000 });
}
function applyCasting() {
  house.casting({ on: opt.cast !== 'off', ms: Number(opt.castMs) || 0, outcome: opt.cast === 'fail' ? 'fail' : 'ok' });
}
applyStartup();
applyCasting();

/* ---- Making the data awkward --------------------------------------------- */
var LONG = {
  t01: { title: 'Porchlight Samba (Live at the Bottom of the Garden, Remastered Anniversary Edition) [feat. The Entire Neighbourhood Watch Committee and Friends]' },
  t03: { artist: 'Marlow Finch, The Skylight Rain Ensemble, Aunt Dot on Spoons and the Combined Choirs of Three Adjoining Villages' },
  t04: { album: '', noImage: true },
  t05: { image: '/fake/art/missing.png' },
  t06: { image: '/fake/art/t06.svg?slow=2500' },
  t07: { title: 'Cardiganweathercardiganweathercardiganweather_final_FINAL_v2' },
  t08: { album: '' },
  t10: { title: 'Sofa Fort Anthem', artist: '' },
  t15: { keepGenres: true }
};
var EXTRA_ZONES = [
  ['Garage', 'Switched off'], ['Loft', 'Switched off'], ['Back bedroom', 'Switched off'],
  ['Front bedroom', ''], ['Bathroom', 'Switched off'], ['Study', 'Switched off'],
  ['Conservatory and the far end of the garden by the compost heap', 'Speaker group'],
  ['Hallway', 'Switched off'], ['Porch', 'Switched off'], ['Shed', 'Bluetooth speaker'],
  ['Greenhouse', 'Switched off'], ['Utility room', 'Switched off'], ['Landing', 'Switched off'],
  ['Everywhere', 'Speaker group'], ['Television', 'Switched off'], ['Workshop', 'Switched off']
];

function hue(id) {
  var h = 0;
  String(id).split('').forEach(function (c) { h = (h * 31 + c.charCodeAt(0)) % 3600; });
  return (h * 67) % 360;
}
function hslToRgb(h, s, l) {
  s /= 100; l /= 100;
  var k = function (n) { return (n + h / 30) % 12; };
  var a = s * Math.min(l, 1 - l);
  var f = function (n) { return Math.round(255 * (l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1))))); };
  return [f(0), f(8), f(4)];
}
function dressTrack(t) {
  if (!t || !opt.messy) return t;
  var o = Object.assign({}, t);
  var x = LONG[t.id] || {};
  delete o.tags;
  if (!x.keepGenres) { delete o.genres; o.bpm = null; }
  ['title', 'artist', 'album', 'duration', 'source'].forEach(function (k) { if (x[k] !== undefined) o[k] = x[k]; });
  if (!x.noImage) {
    var h = hue(t.id);
    o.image = x.image || '/fake/art/' + t.id + '.svg';
    o.palette = {
      background_dark: hslToRgb(h, 45, 18), background_light: hslToRgb(h, 45, 85),
      primary: hslToRgb(h, 70, 60), accent: hslToRgb((h + 180) % 360, 75, 65),
      on_dark: [245, 242, 255], on_light: [27, 22, 48]
    };
  }
  return o;
}
function extraZones() {
  return EXTRA_ZONES.slice(0, Math.max(0, Number(opt.zones) || 0)).map(function (z, i) {
    var busy = z[0] === 'Shed';
    return {
      id: 'extra-' + (i + 1), name: z[0], kind: z[1],
      playback: busy ? 'playing' : 'stopped',
      title: busy ? 'Forty Minutes of Rain on a Corrugated Roof (Sleep Mix, Extended)' : '',
      listeners: 0
    };
  });
}
function dressState(s, conn) {
  var o = Object.assign({}, s);
  delete o.adding;   // the mock's own bookkeeping, not something a hub sends
  o.positionAt = s.positionAt + SKEW;
  if (s.event) o.event = Object.assign({}, s.event, { at: s.event.at + SKEW });
  if (!opt.addQid && o.event && o.event.type === 'added') o.event.data = Object.assign({}, o.event.data, { qid: null });
  if (s.starting) {
    // The hub's clock, and the title as this hub would show that song.
    var known = house.catalogue.filter(function (t) { return t.title === s.starting.title; })[0];
    o.starting = { title: known ? dressTrack(known).title : s.starting.title, by: s.starting.by, at: s.starting.at + SKEW };
  }
  // The hub's clock here too.
  if (s.elsewhere) o.elsewhere = Object.assign({}, s.elsewhere, { positionAt: s.elsewhere.positionAt + SKEW });
  o.track = dressTrack(s.track);
  if (opt.messy && o.track && !(LONG[s.track.id] || {}).keepGenres) o.bpm = null;
  var queue = s.queue;
  if (opt.queue !== 'all') queue = queue.slice(0, Math.max(0, Number(opt.queue) || 0));
  o.queue = queue.map(dressTrack);
  o.zones = s.zones.concat(extraZones());
  if (!opt.picks) o.picks = [];
  o.voice = Object.assign({}, s.voice, { results: s.voice.results.map(dressTrack) });
  var talk = s.zone && stt[s.zone.id];
  if (talk) {
    o.voice = { phase: talk.phase, text: talk.text, results: talk.results.map(dressTrack), owner: talk.owner, by: talk.by };
    if (talk.phase === 'listening') { o.ducked = true; o.outputVolume = Math.round(s.volume * 0.3); }
  }
  if (conn.voiceError) {
    o.voice = { phase: 'error', text: '', results: [], owner: opt.voiceOwner ? conn.hub.id : null, by: null };
  }
  return o;
}

/* ---- Connections ---------------------------------------------------------- */
var conns = [];

function frame(opcode, payload) {
  var len = payload.length, head;
  if (len < 126) head = Buffer.from([0x80 | opcode, len]);
  else if (len < 65536) { head = Buffer.alloc(4); head[0] = 0x80 | opcode; head[1] = 126; head.writeUInt16BE(len, 2); }
  else { head = Buffer.alloc(10); head[0] = 0x80 | opcode; head[1] = 127; head.writeUInt32BE(0, 2); head.writeUInt32BE(len, 6); }
  return Buffer.concat([head, payload]);
}
function sendJson(conn, msg) {
  var go = function () {
    if (conn.gone) return;
    try { conn.sock.write(frame(1, Buffer.from(JSON.stringify(msg), 'utf8'))); } catch (e) { /* closing */ }
  };
  if (opt.latency > 0) setTimeout(go, Number(opt.latency)); else go();
}
function push(conn) {
  if (!conn.hub) return;
  var state = dressState(conn.hub.store.get(), conn);
  var text = JSON.stringify(state);
  if (text === conn.lastSent) return;
  conn.lastSent = text;
  sendJson(conn, { t: 'state', state: state });
}
function pushAll() { conns.forEach(push); }

function onHello(conn, msg) {
  if (conn.hub) return;
  conn.kind = msg.kind || 'panel';
  conn.label = msg.label || 'Screen';
  conn.hub = house.connect({ label: conn.label, guest: msg.name || null, phone: conn.kind === 'phone', zone: msg.zone || null });
  sendJson(conn, { t: 'welcome', id: conn.hub.id, serverTime: now() });
  conn.unsub = conn.hub.store.subscribe(function () { push(conn); });
  push(conn);
}

function later(fn) { if (opt.volLag > 0) setTimeout(fn, Number(opt.volLag)); else fn(); }

/* ---- Voice search, the real hub's way --------------------------------------- */
function zoneOf(conn) { var z = conn.hub && conn.hub.store.get().zone; return z ? z.id : null; }
function sttSet(zone, patch, ms, then) {
  var t = stt[zone];
  if (!t) return;
  clearTimeout(t.timer);
  Object.assign(t, patch);
  if (ms) t.timer = setTimeout(then, ms);
  pushAll();
}
function sttClose(zone) {
  var t = stt[zone];
  if (!t) return;
  clearTimeout(t.timer);
  delete stt[zone];
  pushAll();
}
function sttError(zone, sentence) {
  sttSet(zone, { phase: 'error', text: sentence, results: [] }, 4000, function () { sttClose(zone); });
}
function sttStart(conn) {
  var zone = zoneOf(conn);
  if (!zone) return;
  if (stt[zone]) clearTimeout(stt[zone].timer);
  stt[zone] = { owner: conn.hub.id, by: conn.hub.store.get().me.name, phase: 'listening', text: '', results: [], timer: null };
  // Nobody holds a button for this long: close it if no recording comes.
  stt[zone].timer = setTimeout(function () { sttError(zone, 'I did not hear anything.'); }, 20000);
  pushAll();
}
function sttMine(conn) { var z = zoneOf(conn); return z && stt[z] && stt[z].owner === conn.hub.id ? z : null; }
function sttStop(conn) {
  var zone = sttMine(conn);
  if (!zone || stt[zone].phase !== 'listening') return;
  // The recording should follow. If it does not, nothing was heard.
  sttSet(zone, { phase: 'thinking' }, 5000, function () { sttError(zone, 'I did not hear anything.'); });
}
function sttHeard(conn, info) {
  var zone = sttMine(conn);
  if (!zone) return false;
  sttSet(zone, { phase: 'thinking' }, Number(opt.sttMs) || 1, function () {
    var phrase = opt.hear || HEARD[heardAt++ % HEARD.length];
    opt.hear = '';
    if (phrase === 'nothing' || info.bytes < 500) { sttError(zone, 'I did not hear anything.'); return; }
    conn.hub.search(phrase, function (found) {
      // Results close by themselves after a minute.
      sttSet(zone, { phase: 'results', text: phrase, results: found }, 60000, function () { sttClose(zone); });
    });
  });
  return true;
}
function sttResult(conn, index) {
  var zone = sttMine(conn);
  if (!zone || stt[zone].phase !== 'results') return null;
  return stt[zone].results[index] || null;
}

/* ---- Adding a song, the real hub's way -------------------------------------- */
/* The hub answers an add only once the music system has taken the song
   (addMs). On a playing speaker the row, and the 'added' event that names
   it, follow a little later (addedMs). A quiet speaker plays the song
   instead: "starting" is set at once and the start switches decide the
   rest. taken, when given, runs at the moment the song is accepted (a voice
   search closes then, not before). A second add from the same screen while
   one is in flight is refused. */
function addSong(conn, reply, track, taken) {
  var hub = conn.hub;
  if (conn.addBusy) { reply(false, 'Homie is already adding a song from this screen.'); return; }
  var mode = opt.add === 'refuse' || opt.add === 'silent' ? opt.add : 'ok';
  var ms = Number(opt.addMs) || 0;
  var free = function (after, fn) {
    conn.addBusy = true;
    setTimeout(function () { conn.addBusy = false; if (fn && !conn.gone) fn(); }, after);
  };
  if (mode === 'silent') { free(30000); return; }
  if (mode === 'refuse') { free(Math.max(300, ms), function () { reply(false, 'The music system did not accept that.'); }); return; }
  if (hub.store.get().playback === 'stopped') {
    var started = hub.enqueue(track);
    free(started === false ? 300 : ms, function () {
      if (started === false) { reply(false, 'The music system did not accept that.'); return; }
      if (taken) taken();
      reply(true);
    });
    return;
  }
  free(ms, function () {
    if (taken) taken();
    reply(true);
    setTimeout(function () { hub.enqueue(track); }, Number(opt.addedMs) || 0);
  });
}
function receiveVoice(req, res, id) {
  var conn = conns.filter(function (c) { return c.hub && c.hub.id === id; })[0];
  if (!conn || !sttMine(conn)) { json(res, 403, { ok: false, error: 'Only the screen that started a voice search may upload to it.' }); return; }
  var parts = [], size = 0, tooBig = false;
  req.on('data', function (d) { size += d.length; if (size > 3 * 1024 * 1024) tooBig = true; else parts.push(d); });
  req.on('end', function () {
    if (tooBig) { json(res, 413, { ok: false, error: 'That recording is too long.' }); return; }
    var data = Buffer.concat(parts);
    lastVoice = {
      bytes: data.length, type: req.headers['content-type'] || '', from: id,
      webm: data.length > 4 && data.readUInt32BE(0) === 0x1A45DFA3,   // the EBML header WebM starts with
      data: data
    };
    json(res, sttHeard(conn, lastVoice) ? 200 : 409, { ok: true });
  });
}

function onCmd(conn, msg) {
  var hub = conn.hub, a = msg.args || {};
  var reply = function (ok, value) {
    if (msg.id == null) return;
    sendJson(conn, ok ? { t: 'reply', id: msg.id, ok: true, result: value === undefined ? null : value }
      : { t: 'reply', id: msg.id, ok: false, error: value });
  };
  if (!hub) { reply(false, 'Say hello first.'); return; }
  if (opt.voice === 'stt') {
    if (msg.name === 'voiceStart') { sttStart(conn); reply(true); return; }
    if (msg.name === 'voiceStop') { sttStop(conn); reply(true); return; }
    if (msg.name === 'voiceCancel') { var mineZone = sttMine(conn); if (mineZone) sttClose(mineZone); reply(true); return; }
    if (msg.name === 'voicePick') {
      var found = sttResult(conn, Number(a.index));
      var searchZone = sttMine(conn);
      if (!found) { reply(false, 'That result is no longer on offer.'); return; }
      addSong(conn, reply, found, function () { sttClose(searchZone); });
      return;
    }
  }
  // A start the music system refuses: "starting" shows for a moment, then
  // the command is answered with an error.
  var refused = function () { setTimeout(function () { reply(false, 'The music system did not accept that.'); }, 300); };
  var simple = { tuneOut: 1, play: 1, pause: 1, toggle: 1, stop: 1, next: 1, previous: 1, voiceStop: 1, voiceCancel: 1 };
  if (simple[msg.name]) {
    if (msg.name === 'play' && hub.store.get().playback === 'stopped' && !hub.store.get().queue.length && !opt.picks) {
      reply(false, 'Nothing to play yet. Pick something first.');
      return;
    }
    if (hub[msg.name]() === false) refused(); else reply(true);
    return;
  }
  switch (msg.name) {
    case 'tuneIn':
      if (String(a.zone).indexOf('extra-') === 0) { reply(false, 'That speaker is not available.'); return; }
      if (!hub.store.get().zones.some(function (z) { return z.id === a.zone; })) { reply(false, 'Homie does not know that speaker.'); return; }
      hub.tuneIn(a.zone);
      break;
    // A real music system answers at once and changes the level a little
    // later: volLag is that delay, so states carrying older levels arrive
    // while a knob is still turning.
    case 'setVolume': later(function () { hub.setVolume(Number(a.volume)); }); break;
    case 'nudgeVolume': later(function () { hub.nudgeVolume(Number(a.delta) || 0); }); break;
    case 'playQueueItem':
      if (!hub.store.get().queue[Number(a.index)]) { reply(false, 'That song is no longer in the queue.'); return; }
      if (hub.playQueueItem(Number(a.index)) === false) { refused(); return; }
      break;
    case 'boost': hub.boost(Number(a.index)); break;
    case 'enqueue':
      var wanted = a.track && house.catalogue.filter(function (t) { return t.id === a.track.id; })[0];
      if (!wanted) { reply(false, 'Homie could not find that song.'); return; }
      if (!hub.store.get().zone) { reply(false, 'Tune in to a speaker first.'); return; }
      addSong(conn, reply, wanted);
      return;
    case 'search':
      hub.search(String(a.text || ''), function (found) { reply(true, found.map(dressTrack)); });
      return;
    case 'playPick':
      if (!hub.store.get().picks.some(function (p) { return p.id === a.id; })) { reply(false, 'That pick is no longer on offer.'); return; }
      if (hub.playPick(a.id) === false) { refused(); return; }
      break;
    case 'voiceStart':
      if (opt.voice === 'on') { hub.voiceStart(); break; }
      // Not there yet: an error for a moment, then off again.
      conn.voiceError = true;
      push(conn);
      clearTimeout(conn.voiceTimer);
      conn.voiceTimer = setTimeout(function () { conn.voiceError = false; push(conn); }, Number(opt.errorMs));
      break;
    case 'voicePick': hub.voicePick(Number(a.index)); break;
    // Slow, and answered when the screen has: see PROTOCOL.md.
    case 'showBoard':
      if (opt.cast === 'silent') return;
      hub.showBoard(String(a.display || ''), a.zone ? String(a.zone) : '', function (r) {
        if (r.ok) reply(true, { name: r.name, zone: r.zone }); else reply(false, r.text);
      });
      return;
    case 'stopBoard':
      if (opt.cast === 'silent') return;
      hub.stopBoard(String(a.display || ''), function (r) {
        if (r.ok) reply(true, { stopped: r.stopped }); else reply(false, r.text);
      });
      return;
    case 'setName': hub.setGuest(a.name || null); break;
    default: reply(false, 'Homie does not know how to ' + msg.name + '.'); return;
  }
  reply(true);
}

function onText(conn, text) {
  var msg;
  try { msg = JSON.parse(text); } catch (e) { return; }
  var handle = function () {
    if (conn.gone) return;
    if (msg.t === 'hello') onHello(conn, msg);
    else if (msg.t === 'cmd') onCmd(conn, msg);
    else if (msg.t === 'ping') sendJson(conn, { t: 'pong', at: msg.at, serverTime: now() });
  };
  if (opt.latency > 0) setTimeout(handle, Number(opt.latency)); else handle();
}

function accept(req, sock) {
  var key = req.headers['sec-websocket-key'];
  if (!key || Date.now() < downUntil) { sock.destroy(); return; }
  var answer = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  sock.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + answer + '\r\n\r\n');
  var conn = { sock: sock, hub: null, gone: false, lastSent: '', voiceError: false };
  conns.push(conn);
  var buf = Buffer.alloc(0), parts = [];
  sock.on('data', function (chunk) {
    buf = Buffer.concat([buf, chunk]);
    for (;;) {
      if (buf.length < 2) return;
      var fin = !!(buf[0] & 0x80), opcode = buf[0] & 0x0f, masked = !!(buf[1] & 0x80), len = buf[1] & 0x7f, at = 2;
      if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); at = 4; }
      else if (len === 127) { if (buf.length < 10) return; len = buf.readUInt32BE(6); at = 10; }
      var need = at + (masked ? 4 : 0) + len;
      if (buf.length < need) return;
      var payload = Buffer.from(buf.slice(at + (masked ? 4 : 0), need));
      if (masked) for (var i = 0; i < len; i++) payload[i] ^= buf[at + (i % 4)];
      buf = buf.slice(need);
      if (opcode === 8) { try { sock.write(frame(8, Buffer.alloc(0))); } catch (e) { /* gone */ } sock.end(); return; }
      if (opcode === 9) { sock.write(frame(10, payload)); continue; }
      if (opcode === 1 || opcode === 0) {
        parts.push(payload);
        if (fin) { var whole = Buffer.concat(parts).toString('utf8'); parts = []; onText(conn, whole); }
      }
    }
  });
  var bye = function () {
    if (conn.gone) return;
    conn.gone = true;
    clearTimeout(conn.voiceTimer);
    // A screen that goes away mid-search takes its search with it.
    if (conn.hub) { var zoneGone = sttMine(conn); if (zoneGone) sttClose(zoneGone); }
    if (conn.unsub) conn.unsub();
    if (conn.hub) conn.hub.disconnect();
    conns.splice(conns.indexOf(conn), 1);
  };
  sock.on('close', bye);
  sock.on('error', bye);
}
function dropAll() { conns.slice().forEach(function (c) { c.sock.destroy(); }); }

/* ---- Guests, for seeing Homie react --------------------------------------- */
var guests = {};
function guestDo(q) {
  var name = q.name || 'Priya', zone = q.zone || 'downstairs';
  var g = guests[name] || (guests[name] = house.connect({ label: name + "'s phone", guest: name, phone: true }));
  var tunedTo = g.store.get().zone;
  if (q.do === 'tune' || !tunedTo || tunedTo.id !== zone) g.tuneIn(zone, { quiet: q.do !== 'tune' });
  var acts = {
    add: function () { g.guestAdd(name); }, skip: function () { g.next(); }, back: function () { g.previous(); },
    boost: function () { g.boost(Math.max(1, g.store.get().queue.length - 1)); },
    up: function () { g.nudgeVolume(6); }, down: function () { g.nudgeVolume(-6); }, loud: function () { g.setVolume(92); },
    pause: function () { g.pause(); }, play: function () { g.play(); }, stop: function () { g.stop(); }, tune: function () {}
  };
  if (!acts[q.do]) return false;
  acts[q.do]();
  return true;
}

/* ---- Pictures: invented covers, drawn as SVG ------------------------------- */
function cover(id) {
  var h = hue(id);
  return '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="600" viewBox="0 0 600 600">' +
    '<rect width="600" height="600" fill="hsl(' + h + ',45%,22%)"/>' +
    '<circle cx="420" cy="190" r="150" fill="hsl(' + ((h + 180) % 360) + ',75%,65%)"/>' +
    '<path d="M0 600 L0 380 Q150 250 300 400 T600 330 L600 600 Z" fill="hsl(' + h + ',70%,55%)"/>' +
    '<path d="M0 600 L0 480 Q200 380 360 500 T600 450 L600 600 Z" fill="hsl(' + ((h + 30) % 360) + ',55%,38%)"/>' +
    '</svg>';
}

/* ---- HTTP ------------------------------------------------------------------- */
var TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.md': 'text/plain; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json' };

function json(res, code, value) {
  res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(value));
}

var server = http.createServer(function (req, res) {
  var u = new URL(req.url, 'http://x');
  var q = {};
  u.searchParams.forEach(function (v, k) { q[k] = v; });
  var p = u.pathname;

  if (p === '/homie/health') {
    if (Date.now() < downUntil) { json(res, 503, { ok: false }); return; }
    json(res, 200, { ok: true, name: 'homie-hub', fake: true, voice: opt.voice !== 'off' });
    return;
  }
  if (p.indexOf('/homie/voice/') === 0 && req.method === 'POST') {
    receiveVoice(req, res, decodeURIComponent(p.slice(13)));
    return;
  }
  if (p === '/fake/voice/last') {
    if (!lastVoice) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'Content-Type': lastVoice.type || 'audio/webm', 'Cache-Control': 'no-store' });
    res.end(lastVoice.data);
    return;
  }
  if (p === '/fake/status') {
    json(res, 200, { options: opt, skew: SKEW, down: Date.now() < downUntil, displays: house.displays(),
      lastVoice: lastVoice ? { bytes: lastVoice.bytes, type: lastVoice.type, webm: lastVoice.webm, from: lastVoice.from } : null,
      screens: conns.map(function (c) {
      var s = c.hub ? c.hub.store.get() : null;
      return { id: c.hub ? c.hub.id : null, kind: c.kind, label: c.label, name: s ? s.me.name : null, zone: s && s.zone ? s.zone.id : null };
    }) });
    return;
  }
  if (p === '/fake/set') {
    Object.keys(q).forEach(function (k) {
      if (!(k in opt)) return;
      if (typeof opt[k] === 'boolean') opt[k] = !(q[k] === '0' || q[k] === 'false' || q[k] === 'off');
      else if (k === 'voice' || k === 'hear' || k === 'start' || k === 'add' || k === 'cast' || (k === 'queue' && q[k] === 'all')) opt[k] = q[k];
      else opt[k] = Number(q[k]) || 0;
    });
    applyStartup();
    applyCasting();
    pushAll();
    json(res, 200, opt);
    return;
  }
  if (p === '/fake/elsewhere') {
    var busyZone = q.zone || 'kitchen';
    var made = house.elsewhere(busyZone, q.playback === 'off' ? null : {
      app: q.app || 'Spotify', kind: q.kind, playback: q.playback, via: q.via,
      title: q.title === 'none' ? '' : (q.title || 'Somebody Else\u2019s Favourite Song (Radio Edit)'),
      artist: q.title === 'none' ? '' : (q.artist || 'The Uninvited'), duration: 222, position: 37
    });
    json(res, made ? 200 : 404, made ? { zone: busyZone, busy: q.playback !== 'off' } : { error: 'No such speaker.' });
    return;
  }
  if (p === '/fake/display') {
    var patch = {};
    if ('busy' in q) patch.busyWith = q.busy;
    if ('problem' in q) patch.problem = q.problem === '0' || !q.problem ? '' : (q.problem === '1' ? 'This screen keeps closing the board.' : q.problem);
    if (q.drop) patch.showing = null;
    var shown = house.display(q.id || 'tv', patch);
    json(res, shown ? 200 : 404, shown || { error: 'No such screen.' });
    return;
  }
  if (p === '/fake/drop') { var n = conns.length; dropAll(); json(res, 200, { dropped: n }); return; }
  if (p === '/fake/down') { downUntil = Date.now() + (Number(q.ms) || 8000); dropAll(); json(res, 200, { downForMs: downUntil - Date.now() }); return; }
  if (p === '/fake/guest') { json(res, 200, { done: guestDo(q) }); return; }
  if (p.indexOf('/fake/art/') === 0) {
    var name = p.slice(10);
    if (!/\.svg$/.test(name)) { res.writeHead(404); res.end(); return; }
    var sendArt = function () {
      res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'max-age=3600' });
      res.end(cover(name.replace(/\.svg$/, '')));
    };
    if (q.slow) setTimeout(sendArt, Number(q.slow) || 0); else sendArt();
    return;
  }

  // Everything else: the files in ui/.
  var file = path.normalize(path.join(UI, decodeURIComponent(p === '/' ? '/index.html' : p)));
  if (file.indexOf(UI + path.sep) !== 0) { res.writeHead(403); res.end(); return; }
  fs.readFile(file, function (err, data) {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('Not found'); return; }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(data);
  });
});
server.on('upgrade', function (req, sock) {
  if (new URL(req.url, 'http://x').pathname !== '/homie/ws') { sock.destroy(); return; }
  accept(req, sock);
});
server.listen(PORT, HOST, function () {
  console.log('Pretend Homie hub on http://' + HOST + ':' + PORT + '/  (clock ' + Math.round(SKEW / 86400000) + ' days out)');
  console.log('  panel   http://' + HOST + ':' + PORT + '/panel.html');
  console.log('  phone   http://' + HOST + ':' + PORT + '/phone.html?name=Sam');
  console.log('  board   http://' + HOST + ':' + PORT + '/board.html');
  console.log('  switches: /fake/status');
});
