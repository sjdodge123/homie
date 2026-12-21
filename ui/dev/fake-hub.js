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
 *   - voice search is not there: voiceStart shows phase 'error' for a
 *     moment, as PROTOCOL.md says the real hub does for now
 *
 * Switches, changed while it runs by opening an address:
 *   /fake/status                     what is set, and who is connected
 *   /fake/set?messy=0                tidy data, as the mock has it
 *   /fake/set?voice=on               the mock's scripted voice search
 *   /fake/set?voice=off&voiceOwner=1 the error names the screen that asked
 *   /fake/set?errorMs=300            how long that error lasts
 *   /fake/set?picks=0                nothing to pick from when idle
 *   /fake/set?queue=0   (or 1, all)  how much of the queue to send
 *   /fake/set?zones=0   (or 16)      how many extra speakers to list
 *   /fake/set?latency=150            delay every frame, each way
 *   /fake/drop                       cut every connection (screens reconnect)
 *   /fake/down?ms=8000               cut them and refuse new ones for a while
 *   /fake/guest?do=add&name=Priya&zone=downstairs
 *                                    a guest does something: add, skip, back,
 *                                    boost, up, down, loud, tune, pause, play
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

var opt = { messy: true, voice: 'off', voiceOwner: false, errorMs: 500, picks: true, queue: 'all', zones: 16, latency: 0 };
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
  o.positionAt = s.positionAt + SKEW;
  if (s.event) o.event = Object.assign({}, s.event, { at: s.event.at + SKEW });
  o.track = dressTrack(s.track);
  if (opt.messy && o.track && !(LONG[s.track.id] || {}).keepGenres) o.bpm = null;
  var queue = s.queue;
  if (opt.queue !== 'all') queue = queue.slice(0, Math.max(0, Number(opt.queue) || 0));
  o.queue = queue.map(dressTrack);
  o.zones = s.zones.concat(extraZones());
  if (!opt.picks) o.picks = [];
  o.voice = Object.assign({}, s.voice, { results: s.voice.results.map(dressTrack) });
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

function onCmd(conn, msg) {
  var hub = conn.hub, a = msg.args || {};
  var reply = function (ok, value) {
    if (msg.id == null) return;
    sendJson(conn, ok ? { t: 'reply', id: msg.id, ok: true, result: value === undefined ? null : value }
      : { t: 'reply', id: msg.id, ok: false, error: value });
  };
  if (!hub) { reply(false, 'Say hello first.'); return; }
  var simple = { tuneOut: 1, play: 1, pause: 1, toggle: 1, stop: 1, next: 1, previous: 1, voiceStop: 1, voiceCancel: 1 };
  if (simple[msg.name]) { hub[msg.name](); reply(true); return; }
  switch (msg.name) {
    case 'tuneIn':
      if (String(a.zone).indexOf('extra-') === 0) { reply(false, 'That speaker is not available.'); return; }
      if (!hub.store.get().zones.some(function (z) { return z.id === a.zone; })) { reply(false, 'Homie does not know that speaker.'); return; }
      hub.tuneIn(a.zone);
      break;
    case 'setVolume': hub.setVolume(Number(a.volume)); break;
    case 'nudgeVolume': hub.nudgeVolume(Number(a.delta) || 0); break;
    case 'playQueueItem': hub.playQueueItem(Number(a.index)); break;
    case 'boost': hub.boost(Number(a.index)); break;
    case 'enqueue':
      var wanted = a.track && house.catalogue.filter(function (t) { return t.id === a.track.id; })[0];
      if (!wanted) { reply(false, 'Homie could not find that song.'); return; }
      if (!hub.enqueue(wanted)) { reply(false, 'Tune in to a speaker first.'); return; }
      break;
    case 'search':
      hub.search(String(a.text || ''), function (found) { reply(true, found.map(dressTrack)); });
      return;
    case 'playPick': hub.playPick(a.id); break;
    case 'voiceStart':
      if (opt.voice === 'on') { hub.voiceStart(); break; }
      // Not there yet: an error for a moment, then off again.
      conn.voiceError = true;
      push(conn);
      clearTimeout(conn.voiceTimer);
      conn.voiceTimer = setTimeout(function () { conn.voiceError = false; push(conn); }, Number(opt.errorMs));
      break;
    case 'voicePick': hub.voicePick(Number(a.index)); break;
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
    pause: function () { g.pause(); }, play: function () { g.play(); }, tune: function () {}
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
    json(res, 200, { ok: true, name: 'homie-hub', fake: true });
    return;
  }
  if (p === '/fake/status') {
    json(res, 200, { options: opt, skew: SKEW, down: Date.now() < downUntil, screens: conns.map(function (c) {
      var s = c.hub ? c.hub.store.get() : null;
      return { id: c.hub ? c.hub.id : null, kind: c.kind, label: c.label, name: s ? s.me.name : null, zone: s && s.zone ? s.zone.id : null };
    }) });
    return;
  }
  if (p === '/fake/set') {
    Object.keys(q).forEach(function (k) {
      if (!(k in opt)) return;
      if (typeof opt[k] === 'boolean') opt[k] = !(q[k] === '0' || q[k] === 'false' || q[k] === 'off');
      else if (k === 'voice' || (k === 'queue' && q[k] === 'all')) opt[k] = q[k];
      else opt[k] = Number(q[k]) || 0;
    });
    pushAll();
    json(res, 200, opt);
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
