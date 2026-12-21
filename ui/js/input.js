/*
 * Hardware input, in one place.
 *
 * The Car Thing has a knob that turns and presses, a back button, four
 * preset buttons along the top and a small fifth button beside them. This
 * file turns whatever the kiosk browser delivers for those into the actions
 * below. Views only ever see the actions, so if a code turns out different,
 * HARDWARE_MAP is the only thing to change.
 *
 * Measured on a Car Thing running the Homie test firmware (Chromium 131
 * kiosk, 800 x 480, device pixel ratio 1):
 *   preset buttons   keydown and keyup, key "1" to "4" (code Digit1 to Digit4)
 *   knob turn        wheel events, deltaX +120 a click clockwise and -120
 *                    anticlockwise, deltaY 0
 *   knob press       key "Enter"
 *   back button      Escape at the kernel; not yet confirmed to reach the page
 *   fifth button     M at the kernel; not yet confirmed to reach the page
 *   touch            ordinary touch (and pointer) events
 *
 * Because back and the fifth button may not arrive, nothing in the panel
 * depends on them alone: every place back leads to can also be reached with
 * a preset button or by touch.
 *
 * Actions passed to the handler:
 *   { type: 'turn', dir: 1 | -1 }            knob, clockwise is 1
 *   { type: 'press' }                        knob pressed
 *   { type: 'back' }
 *   { type: 'menu' }                         the fifth button
 *   { type: 'preset', n: 1..4, phase: 'down' | 'up' }
 */
(function (H) {
  'use strict';

  H.HARDWARE_MAP = {
    /* KeyboardEvent.key -> action. Several keys may share an action. */
    keys: {
      // The device
      '1': { type: 'preset', n: 1 },
      '2': { type: 'preset', n: 2 },
      '3': { type: 'preset', n: 3 },
      '4': { type: 'preset', n: 4 },
      Enter: { type: 'press' },
      Escape: { type: 'back' },
      m: { type: 'menu' },
      M: { type: 'menu' },
      // Other names a back button can arrive under
      BrowserBack: { type: 'back' },
      GoBack: { type: 'back' },
      Backspace: { type: 'back' },
      // Development: arrow keys stand in for the knob
      ArrowRight: { type: 'turn', dir: 1 },
      ArrowLeft: { type: 'turn', dir: -1 }
    },
    /* KeyboardEvent.code -> action, tried when the key is not listed above
       (a layout or a held modifier can change key but not code). */
    codes: {
      Digit1: { type: 'preset', n: 1 },
      Digit2: { type: 'preset', n: 2 },
      Digit3: { type: 'preset', n: 3 },
      Digit4: { type: 'preset', n: 4 },
      NumpadEnter: { type: 'press' },
      KeyM: { type: 'menu' }
    },
    /*
     * Wheel events. The device's knob is the horizontal axis. A desktop
     * mouse wheel is the vertical axis and is kept for development. Each
     * axis has its own size of click and its own direction.
     */
    wheel: {
      enabled: true,
      // The knob. Clockwise is +120, confirmed on the device.
      x: { perClick: 120, positiveIsClockwise: true },
      // A mouse wheel: rolling it away from you (negative deltaY) is clockwise.
      y: { perClick: 40, positiveIsClockwise: false }
    }
  };

  /* For a device whose knob counts the other way, the direction can be
     flipped from the address without editing anything: panel.html?knob=reverse */
  try {
    if (/[?&]knob=reverse\b/.test(window.location.search)) {
      H.HARDWARE_MAP.wheel.x.positiveIsClockwise = !H.HARDWARE_MAP.wheel.x.positiveIsClockwise;
    }
  } catch (e) { /* no location: keep the default */ }

  /*
   * createInput(handler, { wheelTarget }) starts listening and returns a
   * function that stops. Keys are read from the whole window; the wheel only
   * from wheelTarget, so a page around the panel can still scroll. On the
   * device the panel fills the screen, so that is every wheel event.
   */
  H.createInput = function (handler, opts) {
    opts = opts || {};
    var map = H.HARDWARE_MAP;
    var held = {};
    var sum = { x: 0, y: 0 };

    function lookup(e) {
      return map.keys[e.key] || (map.codes && map.codes[e.code]) || null;
    }
    function typing(e) {
      var t = e.target, tag = t && t.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return true;
      // Let Enter activate a focused button or link outside the panel.
      return e.key === 'Enter' && (tag === 'BUTTON' || tag === 'A') && !(t.closest && t.closest('.hp'));
    }

    function onKeyDown(e) {
      var a = lookup(e);
      if (!a || e.metaKey || e.ctrlKey || e.altKey || typing(e)) return;
      e.preventDefault();
      if (a.type === 'turn') { handler({ type: 'turn', dir: a.dir }); return; }
      var id = e.code || e.key;
      if (e.repeat || held[id]) return;
      held[id] = true;
      if (a.type === 'preset') handler({ type: 'preset', n: a.n, phase: 'down' });
      else handler({ type: a.type });
    }
    function onKeyUp(e) {
      var id = e.code || e.key;
      if (!held[id]) return;
      held[id] = false;
      var a = lookup(e);
      if (a && a.type === 'preset') handler({ type: 'preset', n: a.n, phase: 'up' });
    }

    function feed(axis, delta) {
      var cfg = map.wheel[axis];
      if (!cfg || !delta) return;
      sum[axis] += delta;
      while (Math.abs(sum[axis]) >= cfg.perClick) {
        var positive = sum[axis] > 0;
        sum[axis] += positive ? -cfg.perClick : cfg.perClick;
        handler({ type: 'turn', dir: (positive === cfg.positiveIsClockwise) ? 1 : -1 });
      }
    }
    function onWheel(e) {
      if (!map.wheel.enabled || e.ctrlKey) return; // ctrl + wheel is a pinch zoom
      e.preventDefault();
      var k = e.deltaMode === 1 ? 20 : 1; // lines to pixels
      // Take the axis that moved most, so a trackpad's stray sideways drift
      // while scrolling does not turn the knob twice.
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) feed('x', e.deltaX * k);
      else feed('y', e.deltaY * k);
    }

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    var wt = opts.wheelTarget;
    if (wt) wt.addEventListener('wheel', onWheel, { passive: false });

    return function stop() {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      if (wt) wt.removeEventListener('wheel', onWheel);
    };
  };
})(window.Homie = window.Homie || {});
