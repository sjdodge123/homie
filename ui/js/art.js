/*
 * Placeholder cover art, generated from a seed (the track id), so the
 * prototype ships no real album covers. Each cover is a 16x16 canvas that
 * CSS scales up with hard pixels. A real hub would supply image URLs
 * instead; views only call H.art(seed).
 */
(function (H) {
  'use strict';

  function hash(str) {
    var h = 2166136261;
    for (var i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }
  function rng(seed) {
    var a = seed;
    return function () {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      var t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }
  function hsl(h, s, l) { return 'hsl(' + (Math.round(h) % 360) + ',' + s + '%,' + l + '%)'; }

  H.art = function (seed) {
    var c = document.createElement('canvas');
    c.width = 16;
    c.height = 16;
    c.className = 'homie-art';
    c.setAttribute('aria-hidden', 'true');
    var ctx = c.getContext('2d');
    var r = rng(hash(String(seed || 'homie')));
    var hue = r() * 360;
    var bg = hsl(hue, 45, 24), fg = hsl(hue + 35, 70, 60), ac = hsl(hue + 180, 75, 70), mid = hsl(hue + 10, 50, 40);
    var style = Math.floor(r() * 4);
    var x, y, i;

    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, 16, 16);

    if (style === 0) {
      // Mirrored blocks.
      for (y = 0; y < 8; y++) {
        for (x = 0; x < 4; x++) {
          var v = r();
          if (v < 0.5) continue;
          ctx.fillStyle = v > 0.88 ? ac : (v > 0.7 ? fg : mid);
          ctx.fillRect(x * 2, y * 2, 2, 2);
          ctx.fillRect(14 - x * 2, y * 2, 2, 2);
        }
      }
    } else if (style === 1) {
      // Nested squares.
      var cols = [mid, fg, bg, ac];
      for (i = 0; i < 4; i++) {
        ctx.fillStyle = cols[(i + Math.floor(hue)) % 4];
        ctx.fillRect(2 + i * 2, 2 + i * 2, 12 - i * 4, 12 - i * 4);
      }
    } else if (style === 2) {
      // A sun over hills.
      var sx = 3 + Math.floor(r() * 8), sy = 2 + Math.floor(r() * 4);
      ctx.fillStyle = ac;
      ctx.fillRect(sx, sy, 4, 4);
      ctx.fillRect(sx + 1, sy - 1, 2, 6);
      ctx.fillRect(sx - 1, sy + 1, 6, 2);
      var hgt = 10;
      for (x = 0; x < 16; x++) {
        if (r() < 0.5) hgt += r() < 0.5 ? -1 : 1;
        hgt = Math.max(8, Math.min(13, hgt));
        ctx.fillStyle = mid;
        ctx.fillRect(x, hgt, 1, 16 - hgt);
        ctx.fillStyle = fg;
        ctx.fillRect(x, hgt, 1, 1);
      }
    } else {
      // Diagonal bands.
      var w = 2 + Math.floor(r() * 3);
      for (y = 0; y < 16; y++) {
        for (x = 0; x < 16; x++) {
          var b = Math.floor((x + y) / w) % 3;
          if (b === 0) continue;
          ctx.fillStyle = b === 1 ? fg : mid;
          ctx.fillRect(x, y, 1, 1);
        }
      }
      ctx.fillStyle = ac;
      ctx.fillRect(10, 2, 4, 4);
    }
    return c;
  };
})(window.Homie = window.Homie || {});
