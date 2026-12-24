/*
 * The hub client's line checks, against a pretend WebSocket.
 *
 *   node --test ui/dev/hub-client.test.js
 *
 * What is tested is what a person at a panel would notice: a line that has
 * died quietly is found within seconds of somebody using it, a new one is
 * opened at once, and the volume they turned to is the volume they get.
 * Time is pretend too, so nothing here waits.
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const JS = path.join(__dirname, '..', 'js');

/* One page: its own window, its own sockets, its own clock. */
function page(t) {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1700000000000 });
  const sockets = [];
  class FakeSocket {
    constructor(url) { this.url = url; this.sent = []; this.closed = false; sockets.push(this); }
    send(data) { if (this.closed) throw new Error('closed'); this.sent.push(JSON.parse(data)); }
    close() { if (this.closed) return; this.closed = true; if (this.onclose) this.onclose(); }
    // What the test does to it
    accept() { this.onopen(); }
    say(msg) { this.onmessage({ data: JSON.stringify(msg) }); }
    names() { return this.sent.map((m) => (m.t === 'cmd' ? m.name : m.t)); }
  }
  const listeners = {};
  const window = {
    addEventListener(name, fn) { (listeners[name] = listeners[name] || []).push(fn); },
    removeEventListener() {},
    fire(name) { (listeners[name] || []).forEach((fn) => fn()); }
  };
  const context = vm.createContext({
    window, document: { hidden: false, addEventListener() {}, removeEventListener() {} },
    navigator: {}, location: { protocol: 'http:', host: 'hub.test' },
    WebSocket: FakeSocket, setTimeout, clearTimeout, setInterval, clearInterval, Date, Math, JSON, Object, Array, String, Number, isFinite
  });
  for (const file of ['state.js', 'hub-client.js']) {
    vm.runInContext(fs.readFileSync(path.join(JS, file), 'utf8'), context, { filename: file });
  }
  const hub = window.Homie.connectHub({ label: 'Test panel', kind: 'panel', zone: 'z1' });
  const tick = (ms) => t.mock.timers.tick(ms);
  /* The hub's side of joining: welcome, then a state tuned in to a speaker. */
  function join(sock, volume) {
    sock.accept();
    sock.say({ t: 'welcome', id: 'c1', serverTime: Date.now() });
    sock.say({ t: 'state', state: state(volume) });
  }
  function state(volume) {
    return { zone: { id: 'z1', name: 'Kitchen' }, zones: [], playback: 'playing', volume: volume, queue: [], picks: [] };
  }
  /* Answer the three quick pings a new connection sends, so none is left waiting. */
  function settle(sock) {
    tick(3000);
    sock.sent.filter((m) => m.t === 'ping').forEach((m) => sock.say({ t: 'pong', at: m.at, serverTime: Date.now() }));
  }
  return { hub, sockets, tick, join, state, settle, window };
}

test('a knob turned on a line that has died opens a new line within seconds, and the level arrives', (t) => {
  const p = page(t);
  const first = p.sockets[0];
  p.join(first, 30);
  p.settle(first);
  assert.strictEqual(p.hub.store.get().volume, 30);

  // The line dies without a word. A while later somebody turns the knob.
  p.tick(20000);
  first.sent.length = 0;
  p.hub.nudgeVolume(6);
  assert.strictEqual(p.hub.store.get().volume, 36, 'the screen follows the knob at once');
  assert.deepStrictEqual(first.names(), ['ping', 'setVolume'], 'the check goes out ahead of the command');

  // Nothing comes back.
  p.tick(2400);
  assert.strictEqual(first.closed, false, 'not given up on before the wait is over');
  p.tick(200);
  assert.strictEqual(first.closed, true, 'silence closes the line');
  p.tick(400);
  assert.strictEqual(p.sockets.length, 2, 'and another is opened at once');

  // The new line joins, and the hub still has the old level.
  const second = p.sockets[1];
  p.join(second, 30);
  const sets = second.sent.filter((m) => m.t === 'cmd' && m.name === 'setVolume');
  assert.strictEqual(sets.length, 1, 'the level that was lost is sent again');
  assert.strictEqual(sets[0].args.volume, 36);
  assert.strictEqual(p.hub.store.get().volume, 36, 'and the screen shows it');
});

test('any word from the hub in time keeps the line', (t) => {
  const p = page(t);
  const first = p.sockets[0];
  p.join(first, 30);
  p.settle(first);
  p.tick(20000);
  first.sent.length = 0;
  p.hub.nudgeVolume(2);
  const set = first.sent.find((m) => m.t === 'cmd');
  p.tick(800);
  first.say({ t: 'reply', id: set.id, ok: true });
  p.tick(5000);
  assert.strictEqual(first.closed, false);
  assert.strictEqual(p.sockets.length, 1);
});

test('a line heard from a moment ago is not checked again for every click', (t) => {
  const p = page(t);
  const first = p.sockets[0];
  p.join(first, 30);
  p.settle(first);
  first.sent.length = 0;
  p.hub.nudgeVolume(2);
  assert.deepStrictEqual(first.names(), ['setVolume']);
});

test('a volume the hub never answers is treated as a line worth checking', (t) => {
  const p = page(t);
  const first = p.sockets[0];
  p.join(first, 30);
  p.settle(first);
  first.sent.length = 0;
  // Heard from just now, so no check goes out with the command...
  p.hub.nudgeVolume(2);
  assert.deepStrictEqual(first.names(), ['setVolume']);
  // ...but the answer never comes, so one follows,
  p.tick(2600);
  assert.deepStrictEqual(first.names(), ['setVolume', 'ping']);
  assert.strictEqual(first.closed, false);
  // and when that is not answered either, the line is replaced.
  p.tick(2600);
  assert.strictEqual(first.closed, true);
  p.tick(400);
  assert.strictEqual(p.sockets.length, 2);
});

test('a level lost long ago is not sprung on the room when the line comes back', (t) => {
  const p = page(t);
  const first = p.sockets[0];
  p.join(first, 30);
  p.settle(first);
  p.tick(20000);
  p.hub.nudgeVolume(10);
  p.tick(2600);
  assert.strictEqual(first.closed, true);
  p.tick(400);
  const second = p.sockets[1];
  // The hub is not there for a while: the new line only joins much later.
  p.tick(20000);
  const last = p.sockets[p.sockets.length - 1];
  p.join(last, 30);
  assert.strictEqual(last.sent.filter((m) => m.t === 'cmd' && m.name === 'setVolume').length, 0);
  assert.strictEqual(p.hub.store.get().volume, 30);
  assert.ok(second);
});

test('the network changing under the page has the line checked without anybody touching it', (t) => {
  const p = page(t);
  const first = p.sockets[0];
  p.join(first, 30);
  p.settle(first);
  first.sent.length = 0;
  p.window.fire('online');
  assert.deepStrictEqual(first.names(), ['ping']);
  p.tick(2600);
  assert.strictEqual(first.closed, true);
  p.tick(400);
  assert.strictEqual(p.sockets.length, 2);
});
