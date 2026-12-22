/*
 * Real hub or mock: the one place a page decides.
 *
 *   H.openHub({ label: 'Panel', kind: 'panel', name: null, zone: null, splash: element },
 *             function (hub, source) { H.mountPanel(element, hub); });
 *
 * A Car Thing also passes panel, the id that says which panel it is.
 *
 * The real hub (hub-client.js) is used when the page came over http or https
 * and GET /homie/health answers { "ok": true }: the hub serves these pages
 * itself, so a page it served finds it on the same host.
 * The mock (mock-hub.js) is used when the page was opened from a file, when
 * that check fails or takes too long, or when the address has ?mock=1.
 *
 * The check and the first state from the hub take a moment. Until then the
 * splash element shows Homie waiting, so the screen is never blank, and the
 * page mounts with real data instead of flashing an empty layout. source is
 * 'hub' or 'mock', also left on <html data-homie-hub="..."> for anyone
 * wondering which one a screen is showing.
 */
(function (H) {
  'use strict';

  var HEALTH_WAIT_MS = 2500;   // longer than this and the mock is used
  var STATE_WAIT_MS = 3000;    // mount anyway if the hub has not sent a state

  function wantsMock() {
    if (location.protocol !== 'http:' && location.protocol !== 'https:') return true;
    return /[?&]mock=1(&|$)/.test(location.search);
  }

  /* Calls back with true only for a hub that says it is one. */
  function checkHealth(done) {
    var finished = false;
    function finish(ok, body) { if (!finished) { finished = true; done(ok, body); } }
    try {
      var xhr = new XMLHttpRequest();
      xhr.open('GET', '/homie/health', true);
      xhr.timeout = HEALTH_WAIT_MS;
      xhr.onload = function () {
        var body = null;
        try { body = JSON.parse(xhr.responseText); } catch (e) { /* not a hub */ }
        finish(xhr.status === 200 && !!body && body.ok === true, body);
      };
      xhr.onerror = xhr.ontimeout = xhr.onabort = function () { finish(false, null); };
      xhr.send();
    } catch (e) { finish(false, null); }
  }

  /* Homie waiting, in place of the page that is about to mount. */
  function showSplash(root) {
    if (!root) return function () {};
    root.classList.add('homie-wait');
    var canvas = document.createElement('canvas');
    var line = document.createElement('div');
    line.textContent = "Homie's waking up\u2026";
    root.appendChild(canvas);
    root.appendChild(line);
    var player = null;
    try {
      player = H.sprites.create(canvas, { character: H.characters.defaultId, scale: 4 });
      player.play('idle');
    } catch (e) { /* the line of text is enough */ }
    return function () {
      if (player) player.destroy();
      root.classList.remove('homie-wait');
      while (root.firstChild) root.removeChild(root.firstChild);
    };
  }

  function mock(opts) {
    var house = H.createMockHouse();
    var zone = opts.zone || null;
    // A board has no way to choose, so the pretend house gives it a speaker.
    if (!zone && opts.kind === 'board') zone = house.zones[0].id;
    return house.connect({
      label: opts.label, guest: opts.name || null, phone: opts.kind === 'phone', zone: zone,
      panel: opts.kind === 'panel' ? opts.panel : null
    });
  }

  H.openHub = function (opts, ready) {
    opts = opts || {};
    var hide = showSplash(opts.splash);
    function go(hub, source) {
      hide();
      H.hubSource = source;
      document.documentElement.setAttribute('data-homie-hub', source);
      ready(hub, source);
    }

    if (wantsMock()) { go(mock(opts), 'mock'); return; }

    checkHealth(function (ok, health) {
      if (!ok) { go(mock(opts), 'mock'); return; }
      var hub = H.connectHub({
        label: opts.label, kind: opts.kind, name: opts.name || null, zone: opts.zone || null,
        panel: opts.panel || null,
        voice: health.voice === false ? false : undefined   // the hub has no speech-to-text to use
      });
      var waiting = true;
      var stop = hub.store.subscribe(function (s) { if (s.connected) start(); });
      var timer = setTimeout(start, STATE_WAIT_MS);
      function start() {
        if (!waiting) return;
        waiting = false;
        stop();
        clearTimeout(timer);
        go(hub, 'hub');
      }
    });
  };
})(window.Homie = window.Homie || {});
