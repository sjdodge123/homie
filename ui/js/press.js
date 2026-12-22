/*
 * Pressed states that do not wait for anything.
 *
 * A panel is a slow computer on a slow link. A touch has to be seen the
 * moment the finger lands, long before the hub has answered, or the screen
 * feels dead. Three small helpers:
 *
 *   H.pressFeedback(root)   every <button> inside root gets the class
 *                           is-pressed from the moment it is touched until a
 *                           little after the finger lifts (a quick tap is
 *                           over before the screen has drawn :active once)
 *   H.flash(node)           the same look for a moment, for a control that
 *                           was worked from a hardware button or the knob
 *   H.createHolds(store)    holds.hold(node, ms) keeps a control lit
 *                           (is-busy) until the hub has answered, which is
 *                           taken to be when the playback or the song
 *                           changes, or until ms has passed
 *   H.dots()                three small squares that step, for "working on it"
 *
 * The looks are in homie.css (.is-pressed, .is-busy, .homie-dots).
 */
(function (H) {
  'use strict';

  var MIN_MS = 220;   // a press shows for at least this long

  function buttonAt(node, root) {
    while (node && node !== root) {
      if (node.tagName === 'BUTTON') return node;
      node = node.parentNode;
    }
    return null;
  }

  H.flash = function (node, ms) {
    if (!node) return;
    node.classList.add('is-pressed');
    clearTimeout(node._flash);
    node._flash = setTimeout(function () { node.classList.remove('is-pressed'); }, ms || MIN_MS);
  };

  H.pressFeedback = function (root) {
    var down = null, downAt = 0;
    function lift() {
      var node = down;
      if (!node) return;
      down = null;
      // Keep it lit for the rest of the minimum, then let go.
      clearTimeout(node._flash);
      node._flash = setTimeout(function () { node.classList.remove('is-pressed'); }, Math.max(60, MIN_MS - (Date.now() - downAt)));
    }
    function press(e) {
      var node = buttonAt(e.target, root);
      if (!node) return;
      if (down && down !== node) lift();
      down = node;
      downAt = Date.now();
      clearTimeout(node._flash);
      node.classList.add('is-pressed');
    }
    root.addEventListener('pointerdown', press, true);
    root.addEventListener('pointerup', lift, true);
    root.addEventListener('pointercancel', lift, true);
    return function () {
      root.removeEventListener('pointerdown', press, true);
      root.removeEventListener('pointerup', lift, true);
      root.removeEventListener('pointercancel', lift, true);
    };
  };

  function playKey(s) { return s.playback + '|' + (s.track ? s.track.id : '') + '|' + (s.starting ? 1 : 0); }

  H.createHolds = function (store) {
    var held = [];   // { node, key, timer }
    function release(h) {
      var i = held.indexOf(h);
      if (i < 0) return;
      held.splice(i, 1);
      clearTimeout(h.timer);
      h.node.classList.remove('is-busy');
    }
    var unsubscribe = store.subscribe(function (s) {
      var key = playKey(s);
      held.slice().forEach(function (h) { if (h.key !== key) release(h); });
    });
    return {
      /* Call it before sending the command: a hub that answers at once (the
         mock) then lets go again straight away. */
      hold: function (node, ms) {
        if (!node) return;
        held.slice().forEach(function (h) { if (h.node === node) release(h); });
        var h = { node: node, key: playKey(store.get()), timer: null };
        h.timer = setTimeout(function () { release(h); }, ms || 1800);
        held.push(h);
        node.classList.add('is-busy');
      },
      destroy: function () {
        unsubscribe();
        held.slice().forEach(release);
      }
    };
  };

  H.dots = function () {
    var box = document.createElement('i');
    box.className = 'homie-dots';
    box.setAttribute('aria-hidden', 'true');
    for (var i = 0; i < 3; i++) box.appendChild(document.createElement('i'));
    return box;
  };
})(window.Homie = window.Homie || {});
