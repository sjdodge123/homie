/*
 * Small things every page of the site shares: Homie in the top bar, the tab
 * icon, and links to the repository (hidden until site-config.js names it).
 * The front page adds the stage where Homie shows his moods and the small
 * Homies beside its scenes, and looks for a copy of the demo published
 * beside the site.
 *
 * Homie is drawn by the project's own code: assets/homie/ holds copies of
 * ui/js/sprites.js and ui/js/characters.js.
 */
(function () {
  'use strict';
  var H = window.Homie;
  var site = window.HOMIE_SITE || {};
  var repo = String(site.repo || '').replace(/\/+$/, '');
  var repoKnown = /^https:\/\/[^/]+\/[^/]+\/[^/]+$/.test(repo) && repo.indexOf('OWNER/REPO') < 0;

  function all(sel) { return Array.prototype.slice.call(document.querySelectorAll(sel)); }

  // ---- Links to the repository -------------------------------------------
  // <a data-repo="/blob/{branch}/README.md" hidden> gets its address and is shown.
  // Anything else marked data-needs-repo is shown with it.
  window.HomieSite = {
    repo: repoKnown ? repo : '',
    branch: site.branch || 'main',
    fileUrl: function (path) {
      return repoKnown ? repo + '/blob/' + (site.branch || 'main') + '/' + String(path).replace(/^\/+/, '') : '';
    }
  };
  if (repoKnown) {
    all('a[data-repo]').forEach(function (a) {
      a.href = repo + a.getAttribute('data-repo').replace('{branch}', site.branch || 'main');
      a.hidden = false;
    });
    all('[data-needs-repo]').forEach(function (el) { el.hidden = false; });
    all('[data-without-repo]').forEach(function (el) { el.hidden = true; });
  }

  // ---- Is the demo published beside the site? ----------------------------
  // The workflow in the guide ("Publishing this site") copies ui/ in as demo/
  // and says so by adding "demo = true" to site-config.js. When Pages serves
  // the docs folder alone there is no demo, and the instructions stay.
  var live = document.getElementById('demo-live');
  if (live && site.demo === true) {
    live.hidden = false;
    all('[data-without-demo]').forEach(function (el) { el.hidden = true; });
  }

  if (!H || !H.sprites || !H.characters) return;

  // ---- Homie in the top bar, and as the tab's icon ------------------------
  var small = document.getElementById('brand-homie');
  if (small) {
    try {
      var brand = H.sprites.create(small, { character: H.characters.defaultId });
      brand.play('idle');
      var icon = document.querySelector('link[rel="icon"]');
      if (icon) icon.href = small.toDataURL('image/png');
    } catch (e) { /* a missing drawing is never worth a broken page */ }
  }

  // ---- Small Homies beside the scenes -------------------------------------
  // <canvas data-homie="danceKids" data-bpm="112"> loops that animation.
  // With data-once it is a reaction: played through, a pause, then again.
  // With reduced motion each one holds a single still pose and nothing repeats.
  var still = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  all('canvas[data-homie]').forEach(function (canvas) {
    var small;
    try { small = H.sprites.create(canvas, { character: H.characters.defaultId }); } catch (e) { return; }
    var anim = canvas.getAttribute('data-homie');
    var bpm = parseFloat(canvas.getAttribute('data-bpm')) || null;
    if (!canvas.hasAttribute('data-once') || still) {
      small.play(anim, { bpm: bpm, epoch: Date.now() });
      return;
    }
    (function replay() {
      small.play(anim, {
        once: true,
        onDone: function () {
          small.play('idle');
          setTimeout(replay, 2200);
        }
      });
    })();
  });

  // ---- The stage on the front page ---------------------------------------
  // What he does and when are from the tables in ui/README.md.
  var MOODS = {
    dance: { anim: 'dance', bpm: 104, says: 'Music is playing, so he dances in time with it. This is the pop dance, which is also what he does for anything he does not recognise.' },
    rock: { anim: 'danceRock', bpm: 126, says: 'Rock and metal: he headbangs with a fist up.' },
    jazz: { anim: 'danceJazz', bpm: 92, says: 'Jazz and blues: eyes shut, a slow sway, a finger snap.' },
    classical: { anim: 'danceClassical', bpm: 90, says: 'Classical: he conducts with a baton.' },
    cheer: { anim: 'cheer', once: true, says: 'A guest added a song, so he jumps for joy on every screen tuned in to that speaker.' },
    listen: { anim: 'listen', says: 'Somebody is holding the search button and talking. He listens, and the music is lowered.' },
    sleep: { anim: 'sleep', says: 'Nothing is playing, so he naps.' }
  };
  var stage = document.getElementById('stage-homie');
  var bubble = document.getElementById('stage-says');
  if (!stage || !bubble) return;
  var player;
  try { player = H.sprites.create(stage, { character: H.characters.defaultId }); } catch (e) { return; }
  var current = '';
  var again = null;

  function show(name) {
    var mood = MOODS[name];
    if (!mood) return;
    current = name;
    clearTimeout(again);
    bubble.textContent = mood.says;
    all('.moods button').forEach(function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-mood') === name)); });
    if (mood.once) {
      (function replay() {
        player.play(mood.anim, {
          once: true,
          onDone: function () {
            player.play('idle');
            again = setTimeout(function () { if (current === name) replay(); }, 1400);
          }
        });
      })();
    } else {
      player.play(mood.anim, { bpm: mood.bpm || null, epoch: Date.now() });
    }
  }
  all('.moods button').forEach(function (b) {
    b.addEventListener('click', function () { show(b.getAttribute('data-mood')); });
  });
  show('dance');
})();
