/*
 * A speaker that is busy with music Homie did not start.
 *
 * Somebody casts to a speaker from another app, or asks the speaker itself
 * for a song. The hub says so (state.elsewhere for the speaker a screen is
 * tuned in to, and elsewhere on each entry in state.zones; see state.js) and
 * controls nothing through it. What the hub does do: tuning in changes
 * nothing on the speaker, and starting anything from Homie there takes the
 * speaker over, after which the other app cannot be handed it back.
 *
 * The rule the pages follow: say plainly what has the speaker and what
 * pressing play will do, and then do what the person asks. Nobody is asked
 * twice. Play, a pick, a song from up next or a song added to an empty
 * queue takes the speaker over there and then. This file holds the words the
 * pages share; each page draws its own card.
 *
 *   H.elsewhere.zoneLine(zone)   for a row in a list of speakers: '' or
 *                                'Spotify is playing here: Song title'
 *   H.elsewhere.headline(state)  'Spotify is playing on Kitchen'
 *   H.elsewhere.why(state)       why Homie is not showing or changing it
 *   H.elsewhere.cost(state)      what taking over would do
 *   H.elsewhere.LIST_NOTE        a line for the top of a list of speakers
 *
 *   var take = H.createTakeover(hub, { onChange: render });
 *   take.busy()       state.elsewhere while this screen's speaker is busy, else null
 *   take.blocked()    busy, and the card about it is showing in place of
 *                     Homie's own now playing or picks
 *   take.armed()      busy, and the card has been put aside to get at Homie's
 *                     own picks and queue (there was nothing of Homie's to
 *                     carry on with, so something has to be chosen)
 *   take.arm()        put the card aside. Nothing is sent to the hub.
 *   take.disarm()     bring it back
 *
 * The card comes back by itself after a minute and a half with nothing
 * started, so a screen left like that still says what is really playing.
 */
(function (H) {
  'use strict';

  var ARM_MS = 90000;

  function zoneName(s, id) {
    var found = (s.zones || []).filter(function (z) { return z.id === id; })[0];
    return found ? found.name : '';
  }

  H.elsewhere = {
    LIST_NOTE: 'A speaker another app is using keeps playing when you tune in. Homie takes it over when you press play there.',

    zoneLine: function (z) {
      var e = z && z.elsewhere;
      if (!e) return '';
      var what = e.app + (e.playback === 'paused' ? ' is paused here' : ' is playing here');
      return e.title ? what + ': ' + e.title : what;
    },
    headline: function (s) {
      var e = s.elsewhere;
      if (!e) return '';
      return e.app + (e.playback === 'paused' ? ' is paused on ' : ' is playing on ') + (s.zone ? s.zone.name : 'this speaker');
    },
    why: function (s) {
      var e = s.elsewhere;
      if (!e) return '';
      var group = e.via ? zoneName(s, e.via) : '';
      var where = e.via ? 'It is on ' + (group || 'a group of speakers') + ', which this speaker is part of. ' : '';
      return where + 'Homie did not start it. Press play and Homie takes over.';
    },
    cost: function (s) {
      var e = s.elsewhere;
      if (!e) return '';
      return 'That stops ' + e.app + ' on this speaker, and Homie cannot hand it back.';
    }
  };

  H.createTakeover = function (hub, opts) {
    opts = opts || {};
    var store = hub.store;
    var armedFor = null, timer = null;

    function busy() {
      var s = store.get();
      return s.zone && s.elsewhere ? s.elsewhere : null;
    }
    function armed() {
      var s = store.get();
      return !!busy() && armedFor === s.zone.id;
    }
    function changed() { if (opts.onChange) opts.onChange(); }
    function disarm() {
      clearTimeout(timer);
      if (armedFor === null) return;
      armedFor = null;
      changed();
    }
    function arm() {
      var s = store.get();
      if (!busy()) return;
      armedFor = s.zone.id;
      clearTimeout(timer);
      // Left alone, the yes runs out, unless something is on its way by then.
      timer = setTimeout(function tick() {
        if (store.get().starting || store.get().adding) { timer = setTimeout(tick, 5000); return; }
        disarm();
      }, ARM_MS);
      changed();
    }
    var unsubscribe = store.subscribe(function (s) {
      // The other app let go, or this screen moved to another speaker.
      if (armedFor !== null && (!s.zone || s.zone.id !== armedFor || !s.elsewhere)) {
        clearTimeout(timer);
        armedFor = null;
      }
    });

    return {
      busy: busy,
      armed: armed,
      blocked: function () { return !!busy() && !armed(); },
      arm: arm,
      disarm: disarm,
      destroy: function () { clearTimeout(timer); unsubscribe(); }
    };
  };
})(window.Homie = window.Homie || {});
