/*
 * Homie animation library: the extra art.
 *
 * Three things are added to what characters.js and sprites.js already have,
 * all at load time and without touching those files:
 *
 *   1. More poses for Dot's own parts: arms (low, high, flex, hip, ...), legs
 *      (wide, knee up, kick, splits, ...), eyes and mouths. Same grid, same
 *      colours, so he is the same Homie.
 *   2. Props: things he holds, wears or stands behind. Each is a glyph in the
 *      shared effects table, with a grip point saying where his hand goes.
 *   3. Effects and face-screen pictures.
 *
 * A glyph is a list of strings, one per row, one character per pixel, '.'
 * for empty; the characters are palette keys. k is the character's own
 * outline colour, so props sit in his world; the digits and capitals below
 * are prop colours, added to every character's palette.
 */
(function (H) {
  'use strict';
  var A = H.anim;

  A.palette({
    '1': '#ee5a4f', '2': '#a8322e',   // red, dark red
    '3': '#5ccb6e', '4': '#2c8a4a',   // green, dark green
    '5': '#b0783f', '6': '#6e4726',   // brown, dark brown
    '7': '#cdd3dc', '8': '#7f8898',   // light grey, grey
    '9': '#a074ff', '0': '#535a7e',   // purple, charcoal (true black would vanish on the dark panel)
    B: '#4da3ff', N: '#2a4fa8',       // blue, navy
    T: '#f3e6c0', O: '#ff9d3c',       // paper, orange (the colour of Dot's hands)
    G: '#c79a2e', C: '#7fe3f2',       // dark gold, pale cyan
    s: 'rgba(0,0,0,0.38)'             // the ground shadow
  });

  /* ---- Little helpers for glyphs that are easier to say than to draw ---- */
  function rep(ch, n) { var s = ''; while (n-- > 0) s += ch; return s; }
  function recolor(px, map) {
    return px.map(function (row) {
      var out = '';
      for (var i = 0; i < row.length; i++) { var c = row.charAt(i); out += map[c] || c; }
      return out;
    });
  }
  /* A filled box with an outline. */
  function box(w, h, fill, edge) {
    var rows = [], e = edge || 'k';
    for (var r = 0; r < h; r++) rows.push(r === 0 || r === h - 1 ? rep(e, w) : e + rep(fill, w - 2) + e);
    return rows;
  }
  /* An ellipse outline, or its top or bottom half. */
  function ring(w, h, ch, half) {
    var rows = [], r, c;
    for (r = 0; r < h; r++) { rows.push([]); for (c = 0; c < w; c++) rows[r].push('.'); }
    var n = (w + h) * 4, a = (w - 1) / 2, b = (h - 1) / 2;
    for (var i = 0; i < n; i++) {
      var t = Math.PI * 2 * i / n;
      rows[Math.round(b + b * Math.sin(t))][Math.round(a + a * Math.cos(t))] = ch;
    }
    rows = rows.map(function (x) { return x.join(''); });
    if (half === 'top') rows = rows.slice(0, Math.ceil(h / 2));
    if (half === 'bottom') rows = rows.slice(Math.floor(h / 2));
    return rows;
  }
  /* Dots scattered over a box, the same every time (no Math.random). */
  function scatter(w, h, n, chars, seed) {
    var rows = [], r, c, s = seed;
    for (r = 0; r < h; r++) { rows.push([]); for (c = 0; c < w; c++) rows[r].push('.'); }
    for (var i = 0; i < n; i++) {
      s = (s * 1103515245 + 12345) & 0x7fffffff;
      var x = (s >> 8) % w;
      s = (s * 1103515245 + 12345) & 0x7fffffff;
      var y = (s >> 8) % h;
      rows[y][x] = chars.charAt(i % chars.length);
    }
    return rows.map(function (x) { return x.join(''); });
  }
  /* rows stacked on top of other rows */
  function stack() {
    var out = [];
    for (var i = 0; i < arguments.length; i++) out = out.concat(arguments[i]);
    return out;
  }
  function times(row, n) { var out = []; while (n-- > 0) out.push(row); return out; }

  /* ---- 1. More poses for Dot -------------------------------------------- */
  var ARM = {
    none: ['.'],
    low:    { at: [8, 27],  px: ['....kkk', '...kkak', '..kkakk', '.kkakk.', 'kkakk..', 'khkk...', 'kkk....'] },
    high:{at:[5,13],px:['kkk......','khk......','kak......','kakk.....','kkak.....','.kak.....','.kakk....','.kkak....','..kak....','..kakk...','..kkak...','...kakk..','...kkakk.','....kkakk','.....kkak','......kkk']},
    flex:   { at: [7, 21],  px: ['kkk.....', 'khk.....', 'kak.....', 'kak.....', 'kak.....', 'kak.....', 'kakkkkkk', 'kaaaaaak', 'kkkkkkkk'] },
    flexDn: { at: [7, 27],  px: ['kkkkkkkk', 'kaaaaaak', 'kakkkkkk', 'kak.....', 'kak.....', 'khk.....', 'kkk.....'] },
    fwd:    { at: [12, 27], px: ['kkk..', 'kakk.', 'kkakk', '.kkhk', '..kkk'] },
    mid:    { at: [12, 28], px: ['kkkkkkkk', 'kaaaaahk', 'kkkkkkkk'] },
    hip:    { at: [10, 27], px: ['..kkk', '.kkak', 'kkakk', 'kakk.', 'kkhkk', '.kkkk'] },
    // Drawn over his head: a hand to his mouth, and a hand over his eye.
    face:{at:[12,19],px:['......kkk','......khk','.....kkak','....kkakk','...kkakk.','..kkakk..','.kkakk...','kkakk....','kakk.....','kkk......']},
    eyes:{at:[9,15],px:['.....kkkkk','.....khhhk','.....khhhk','.....khhhk','.....khhhk','....kkakkk','...kkakk..','..kkakk...','.kkakk....','kkakk.....','kakk......','kkakk.....','.kkakk....','..kkk.....']}
  };
  var LEGS = {
    wide:   { at: [12, 33], px: ['....kk....kk....', '...kk......kk...', '.khhk......khhk.', 'khhhk......khhhk', 'kkkkk......kkkkk'] },
    kneeL:  ['.khhk...kk..', 'khhhk...kk..', 'kkkkk..khhk.', '.......khhhk', '.......kkkkk'],
    kickL:{at:[8,31],px:['kkkkk.............','khhhkkk...........','kkkkkkkkkk....kk..','..............kk..','..............khhk','.............khhhk','.............kkkkk']},
    outL:   { at: [10, 33], px: ['......kk....kk..', '....kkk.....kk..', '.khhkk......khhk', 'khhhk......khhhk', 'kkkkk......kkkkk'] },
    splay:  { at: [10, 34], px: ['kkkkk..........kkkkk', 'khhhk..........khhhk', 'khhhkk........kkhhhk', 'kkkkkk........kkkkkk'] },
    split:  { at: [6, 35],  px: ['kkkkk..................kkkkk', 'khhhkkkkkkkkkkkkkkkkkkkkhhhk', 'kkkkkkkkkkkkkkkkkkkkkkkkkkkk'] },
    dangle: ['..kk....kk..', '..kk....kk..', '.khhk..khhk.', '.khhk..khhk.', '..kk....kk..'],
    toes:   { at: [14, 32], px: ['..kk....kk..', '..kk....kk..', '..kk....kk..', '..kk....kk..', '.khhk..khhk.', '.kkkk..kkkk.'] },
    squat:  { at: [13, 35], px: ['.kkk......kkk.', 'khhhk....khhhk', 'kkkkk....kkkkk'] }
  };
  var EYES = {
    down:  { at: [15, 16], px: ['...', '.e.', 'eee', 'eee', '.e.'] },
    half:  ['...', '...', 'eee', 'eee', '.e.'],
    heart: ['...', 'x.x', 'xxx', 'xxx', '.x.'],
    star:  ['...', '.y.', 'yyy', '.y.', '...'],
    ko:    ['...', 'e.e', '.e.', 'e.e', '...'],
    dot:   ['...', '...', '.e.', '...', '...'],
    angry: ['...', 'e..', 'ee.', 'eee', '.e.'],
    sad:   ['...', '..e', '.ee', 'eee', '.e.']
  };
  var MOUTH = {
    yawn:   { at: [18, 18], px: ['.ee.', 'eeee', '.ee.'] },
    frown:  ['.ee.', 'e..e'],
    teeth:  ['eeee', 'eeee'],
    tongue: ['e..e', '.xx.'],
    smirk:  ['...e', '.ee.'],
    oo:     { at: [19, 19], px: ['ee', 'ee'] },
    tiny:   ['....', '.e..'],
    none:   ['....']
  };
  A.extend('dot', { arm: ARM, legs: LEGS, eyes: EYES, mouth: MOUTH }, ['face', 'eyes'], {
    // What the other characters do instead, until someone draws these for them.
    arm: { low: 'down', high: 'up', flex: 'up', flexDn: 'out', fwd: 'down', mid: 'out', hip: 'down', face: 'ear', eyes: 'ear', none: 'down' },
    legs:{wide:'stand',kneeL:'stepL',kneeR:'stepR',kickL:'stepL',kickR:'stepR',outL:'stepL',outR:'stepR',splay:'sit',split:'sit',dangle:'stand',toes:'stand',squat:'sit'},
    eyes: { down: 'open', half: 'blink', heart: 'happy', star: 'wide', ko: 'squint', dot: 'open', angry: 'squint', sad: 'open' },
    mouth: { yawn: 'open', frown: 'flat', teeth: 'big', tongue: 'big', smirk: 'smile', oo: 'open', tiny: 'flat', none: 'flat' }
  });

  // The two arms that go over his head are overlays, and a right eye of its
  // own (a wink) is a patch over the eye drawPose already drew.
  var over = { A_face: ARM.face.px, A_eyes: ARM.eyes.px };
  var dot = H.characters.byId.dot;
  if (dot) {
    Object.keys(dot.parts.eyes.v).forEach(function (n) {
      var v = dot.parts.eyes.v[n];
      if (Array.isArray(v)) over['E_' + n] = recolor(v, { '.': 'f' });
    });
  }
  A.glyphs(over);

  /* ---- 2. Face-screen pictures (12 by 6, on his screen) ------------------ */
  var F = {
    off:    times('ffffffffffff', 6),
    back:   ['caaaaaaaaaab', 'caaaaaaaaaab', 'caaaaaaaaaab', 'caaaaaaaaaab', 'caaaaaaaaaab', 'aaaaaaaaabbb'],
    eq1:    ['ffffffffffff', 'fffffffllfff', 'ffllfffllfff', 'ffllfllllfll', 'llllfllllfll', 'llllfllllfll'],
    eq2:    ['ffffllffffff', 'ffffllfffffl', 'ffffllfllffl', 'fllfllfllfll', 'fllfllfllfll', 'lllfllfllfll'],
    eq3:    ['ffffffffffff', 'lfffffffllff', 'lfllffffllff', 'lfllfllfllfl', 'lfllfllfllfl', 'lfllfllfllfl'],
    ffwd:   ['ffffffffffff', 'flffffflffff', 'fllfffllffff', 'flllfflllfff', 'fllfffllffff', 'flffffflffff'],
    heart:  ['ffxxffffxxff', 'fxxxxffxxxxf', 'fxxxxxxxxxxf', 'ffxxxxxxxxff', 'fffxxxxxxfff', 'fffffxxfffff'],
    load1:  ['ffffffffffff', 'ffffffffffff', 'ffeeffffffff', 'ffeeffffffff', 'ffffffffffff', 'ffffffffffff'],
    load2:  ['ffffffffffff', 'ffffffffffff', 'ffeeffeeffff', 'ffeeffeeffff', 'ffffffffffff', 'ffffffffffff'],
    load3:  ['ffffffffffff', 'ffffffffffff', 'ffeeffeeffee', 'ffeeffeeffee', 'ffffffffffff', 'ffffffffffff'],
    snow1:  ['efffeffeffef', 'ffeffeffefff', 'feffffeffffe', 'fffeffffeffe', 'effffefffeff', 'ffefefffefff'],
    snow2:  ['ffeffffefffe', 'efffeffffeff', 'fffefefffeff', 'fefffffefffe', 'fffeffefffef', 'effffeffefff'],
    q:      ['ffffflllffff', 'fffflffflfff', 'fffffffflfff', 'fffffflfffff', 'ffffffffffff', 'fffffflfffff'],
    bang:   ['fffffyyfffff', 'fffffyyfffff', 'fffffyyfffff', 'fffffyyfffff', 'ffffffffffff', 'fffffyyfffff'],
    zz:     ['fffffffeeeef', 'ffffffffffef', 'feeeffffeeff', 'fffeffffefff', 'ffefffffeeee', 'feeeffffffff'],
    lowbat: ['ffffffffffff', 'feeeeeeeeeff', 'fe1ffffffeef', 'fe1ffffffeef', 'feeeeeeeeeff', 'ffffffffffff'],
    fullbat:['ffffffffffff', 'feeeeeeeeeff', 'fe3333333eef', 'fe3333333eef', 'feeeeeeeeeff', 'ffffffffffff'],
    midbat: ['ffffffffffff', 'feeeeeeeeeff', 'fe3333fffeef', 'fe3333fffeef', 'feeeeeeeeeff', 'ffffffffffff'],
    up:     ['fffffyyfffff', 'ffffyyyyffff', 'fffyyyyyyfff', 'fffffyyfffff', 'fffffyyfffff', 'fffffyyfffff'],
    vol1:   ['ffffffffffff', 'ffffffffffff', 'ffffffffffff', 'ffffffffffff', 'llffffffffff', 'llffffffffff'],
    vol2:   ['ffffffffffff', 'ffffffffffff', 'ffffffffffff', 'ffffllffffff', 'llffllffffff', 'llffllffffff'],
    vol3:   ['ffffffffffff', 'ffffffffffff', 'ffffffffllff', 'ffffllffllff', 'llffllffllff', 'llffllffllff'],
    vol4:   ['ffffffffffyy', 'ffffffffffyy', 'ffffffffllyy', 'ffffllffllyy', 'llffllffllyy', 'llffllffllyy'],
    scan1:  ['flffffffffff', 'flffffffffff', 'flffffffffff', 'flffffffffff', 'flffffffffff', 'flffffffffff'],
    scan2:  ['fffflfffffff', 'fffflfffffff', 'fffflfffffff', 'fffflfffffff', 'fffflfffffff', 'fffflfffffff'],
    scan3:  ['ffffffflffff', 'ffffffflffff', 'ffffffflffff', 'ffffffflffff', 'ffffffflffff', 'ffffffflffff'],
    scan4:  ['fffffffffflf', 'fffffffffflf', 'fffffffffflf', 'fffffffffflf', 'fffffffffflf', 'fffffffffflf'],
    hi:     ['ffffffffffff', 'feffeffeeeff', 'feffefffefff', 'feeeefffefff', 'feffefffefff', 'feffeffeeeff'],
    ok:     ['ffffffffffff', 'fffffffff3ff', 'ffffffff3fff', 'ff3ffff3ffff', 'fff3ff3fffff', 'ffff33ffffff'],
    bars:   ['wwyyCC33xx11', 'wwyyCC33xx11', 'wwyyCC33xx11', 'wwyyCC33xx11', 'wwyyCC33xx11', '00ww00NN0000'],
    ball1:  ['ffffffffffff', 'ffeeffffffff', 'ffeeffffffff', 'ffffffffffff', 'ffffffffffff', 'ffffffffffff'],
    ball2:  ['ffffffffffff', 'ffffffffffff', 'ffffffffffff', 'ffffffeeffff', 'ffffffeeffff', 'ffffffffffff'],
    ball3:  ['ffffffffffff', 'ffffffffffff', 'fffffffffeef', 'fffffffffeef', 'ffffffffffff', 'ffffffffffff'],
    ball4:  ['ffffffeeffff', 'ffffffeeffff', 'ffffffffffff', 'ffffffffffff', 'ffffffffffff', 'ffffffffffff'],
    one:    ['ffffffeeffff', 'fffffeeeffff', 'ffffffeeffff', 'ffffffeeffff', 'ffffffeeffff', 'fffffeeeefff'],
    two:    ['fffffeeeffff', 'ffffefffefff', 'fffffffeffff', 'ffffffefffff', 'fffffeffffff', 'ffffeeeeefff'],
    three:  ['ffffeeeeffff', 'ffffffffefff', 'ffffffeeffff', 'ffffffffefff', 'ffffffffefff', 'ffffeeeeffff'],
    visor:  ['ffffffffffff', 'ffffffffffff', '111111111111', '1ww111111111', 'ffffffffffff', 'ffffffffffff'],
    visor2: ['ffffffffffff', 'ffffffffffff', '111111111111', '111111111ww1', 'ffffffffffff', 'ffffffffffff'],
    binoc:  ['kkkkkkkkkkkk', 'k0000kk0000k', 'k0Cw0kk0Cw0k', 'k0CC0kk0CC0k', 'k0000kk0000k', 'kkkkkkkkkkkk'],
    dizzy:  ['fefeffffefef', 'ffeffffffeff', 'fefeffffefef', 'ffffffffffff', 'ffffefefffff', 'fffefefeffff'],
    sun:    ['fyffyyyyffyf', 'fffyyyyyyfff', 'ffyyyyyyyyff', 'ffyyyyyyyyff', 'fffyyyyyyfff', 'fyffyyyyffyf'],
    moon:   ['ffffyyyfffff', 'fffyyfffffef', 'ffyyffffffff', 'ffyyffffefff', 'fffyyfffffff', 'ffffyyyfffff'],
    clock:  ['ffffeeeeffff', 'fffeflffefff', 'fffefllfefff', 'fffeffffefff', 'ffffeeeeffff', 'ffffffffffff'],
    wave1:  ['ffffffffffff', 'fflffffflfff', 'flflffflflff', 'lffflflffflf', 'ffffflfffffl', 'ffffffffffff'],
    wave2:  ['ffffffffffff', 'ffflffffflff', 'fflflffflflf', 'flffflflfffl', 'lffffflfffff', 'ffffffffffff'],
    wave0:  ['ffffffffffff', 'ffffffffffff', 'ffffffffffff', 'llllllllllll', 'ffffffffffff', 'ffffffffffff']
  };
  var faces = {};
  Object.keys(F).forEach(function (k) { faces['F_' + k] = F[k]; });
  A.glyphs(faces);

  /* ---- 3. Props ----------------------------------------------------------- */
  var balloon = ['.kkk.', 'k1w1k', 'k111k', 'k111k', '.k1k.', '..k..', '..w..', '..w..', '..w..', '..w..'];
  var santa = ['......ww.', '...111ww.', '..11111..', '.1111111.', '.1111111.', 'wwwwwwwww'];
  var wizard = ['....9....', '...99....', '...9y9...', '..99999..', '..9y999..', '.9999999.', '999999999'];
  var cowboy = ['...5555...', '..555555..', '..666666..', '5.555555.5', '.55555555.'];
  var guitar = ['kk..............','kTk.............','.kTk............','..kTk...........','...kTk...kkkk...','....kTkkk1111k..','.....kTk110011k.','......kk110011k.','........k1111k..','.........kkkk...'];
  var shades = ['000000000000', '.0000..0000.', '..00....00..'];
  var desk = stack(['kkkkkkkkkkkkkkkkkkkkkk'],times('k55555555555555555555k',4),['kkkkkkkkkkkkkkkkkkkkkk','.kk................kk.','.kk................kk.']);

  A.props({
    /* held in one hand: g is the pixel that sits on the hand */
    mug:      { g: [0, 4], px: ['kkkk..', 'kwwkk.', 'k11.k.', 'k11kk.', 'kkkk..'] },
    cup:      { g: [1, 3], px: ['kwwwk.', 'kwwwkk', '.kkk..', 'kkkkk.'] },
    glass:    { g: [2, 4], px: ['...1.', 'k..1k', 'kOO1k', 'kOOOk', '.kkk.'] },
    cookie:   { g: [2, 4], px: ['.kkk.', 'k565k', 'k555k', 'k655k', '.kkk.'] },
    icecream: { g: [2, 5], px: ['.kkk.', 'kxwxk', 'kxxxk', 'kkkkk', '.k5k.', '..k..'] },
    pizza:    { g: [2, 3], px: ['kkkkkk', 'kyy1yk', '.ky1k.', '..kk..'] },
    banana:   { g: [1, 4], px: ['...k', '..yk', '.yyk', 'yyk.', 'kk..'] },
    donut:    { g: [2, 4], px: ['.kkk.', 'kxxxk', 'kx.xk', 'kxxxk', '.kkk.'] },
    popcorn:  { g: [2, 4], px: ['w.w.w', 'kwwwk', 'k1w1k', 'k1w1k', 'kkkkk'] },
    oilcan:   { g: [1, 5], px: ['.....k', '....k.', '.kkkk.', 'k8888k', 'k8778k', 'kkkkkk'] },
    wrench:   { g: [1, 5], px: ['8.8', '888', '.8.', '.8.', '.8.', '.8.'] },
    hammer:   { g: [1, 5], px: ['8888', '8888', '.5..', '.5..', '.5..', '.5..'] },
    brush:    { g: [1, 5], px: ['.1.', '111', '.8.', '.5.', '.5.', '.5.'] },
    pencil:   { g: [1, 4], px: ['.0.', '.y.', '.y.', '.y.', '.x.'] },
    magnifier:{ g: [2, 6], px: ['.kkk.', 'kCCCk', 'kCwCk', 'kCCCk', '.kkk.', '..5..', '..5..'] },
    torch:    { g: [1, 4], px: ['kkkk', 'kyyk', '.88.', '.88.', '.88.'] },
    scope:    { g: [0, 2], px: ['.....kkk', 'kkkkkGwk', 'k5555GCk', 'kkkkkGwk', '.....kkk'] },
    phone:    { g: [1, 4], px: ['kkk', 'kCk', 'kCk', 'kCk', 'kkk'] },
    cloth:    { g: [1, 1], px: ['wwww', 'wCCw', 'wwww'] },
    spray:    { g: [1, 5], px: ['.kk.', 'kk1.', '.kk.', 'k99k', 'k99k', 'kkkk'] },
    can:      { g: [0, 2], px: ['.....k..', 'kkkk.kk.', 'k33kkk..', 'k33k....', 'kkkk....'] },
    maraca:   { g: [2, 6], px: ['.kkk.', 'k111k', 'k1y1k', 'k111k', '.kkk.', '..5..', '..5..'] },
    tamb:     { g: [2, 4], px: ['.kkkk.', 'kywwyk', 'kwwwwk', 'kywwyk', '.kkkk.'] },
    stick:    { g: [0, 3], px: ['...T', '..T.', '.T..', 'T...'] },
    stickD:   { g: [0, 0], px: ['T...', '.T..', '..T.', '...T'] },
    mic:      { g: [2, 4], px: ['.888.', '.878.', '.888.', '..k..', '..k..'] },
    trumpet:  { g: [0, 1], px: ['.......yy', 'yyyyyyyyy', '..GyGy.yy', '.......yy'] },
    sax:      { g: [1, 0], px: ['.k...', '.y...', '.yy..', '.Gy..', '.yy..', '.yy.y', '.yyyy', '..yy.'] },
    flute:    { g: [0, 0], px: ['87777778', '..0.0.0.'] },
    harmonica:{ g: [2, 0], px: ['88888', '70707'] },
    bow:      { g: [0, 0], px: ['T.....', '.T....', '..T...', '...T..', '....T.', '.....T'] },
    triangle: { g: [3, 0], px: ['...7...', '..7.7..', '.7...7.', '7.....7', '777.777'] },
    cymbal:   { g: [1, 2], px: ['.y.', 'yGy', 'yGy', 'yGy', '.y.'] },
    bell:     { g: [1, 0], px: ['.5.', '.5.', 'kyk', 'yyy', 'yyy', '.G.'] },
    glowC:    { g: [0, 4], px: ['CC', 'CC', 'CC', 'CC', 'CC'] },
    glowP:    { g: [0, 4], px: ['xx', 'xx', 'xx', 'xx', 'xx'] },
    flame:    { g: [1, 4], px: ['.y.', 'y1y', '.y.', '.8.', '.8.'] },
    candle:   { g: [1, 5], px: ['.y.', 'yOy', '.w.', '.w.', '.w.', '888'] },
    flag:     { g: [0, 5], px: ['511111', '511w11', '511111', '5.....', '5.....', '5.....'] },
    pom:      { g: [2, 2], px: ['.x.x.', 'xxyxx', '.xxx.', 'xyxxx', '.x.x.'] },
    ribbon:   { g: [0, 0], px: ['T...', '.x..', '..x.', '.x..', 'x...', '.x..', '..x.'] },
    fan:      { g: [2, 3], px: ['x.x.x', 'xxxxx', '.xxx.', '..5..'] },
    wand:     { g: [1, 5], px: ['.y.', 'yyy', '.y.', '.0.', '.0.', '.0.'] },
    cards:    { g: [1, 4], px: ['kkk.', 'kwkk', 'k1wk', 'kwwk', 'kkkk'] },
    lasso:    { g: [3, 4], px: ['.55555.', '5.....5', '.55555.', '...5...', '...5...'] },
    yo1:      { g: [1, 0], px: ['.w.', '.w.', '.1.', '1w1', '.1.'] },
    yo2:      { g: [1, 0], px: stack(times('.w.', 5), ['.1.', '1w1', '.1.']) },
    yo3:      { g: [1, 0], px: stack(times('.w.', 8), ['.1.', '1w1', '.1.']) },
    ball:     { g: [1, 3], px: ['.11.', '1w11', '1111', '.11.'] },
    footy:    { g: [1, 3], px: ['.ww.', 'w0ww', 'ww0w', '.ww.'] },
    bball:    { g: [1, 3], px: ['.OO.', 'O0OO', 'OO0O', '.OO.'] },
    balloon:  { g: [2, 9], px: balloon },
    balloonB: { g: [2, 9], px: recolor(balloon, { '1': 'B' }) },
    bwand:    { g: [1, 4], px: ['.C.', 'C.C', '.C.', '.8.', '.8.'] },
    dumbbell: { g: [2, 1], px: ['00.00', '00800', '00.00'] },
    thumb:    { g: [0, 4], px: ['..O.', '..O.', 'OOOO', 'OOOO', 'OOOO'] },
    horns:    { g: [1, 3], px: ['O..O', 'O..O', 'OOOO', '.OO.'] },
    foam:     { g: [2, 5], px: ['..1..', '..1..', '..1..', '.111.', '.111.', '.111.'] },
    trophy:   { g: [3, 5], px: ['y.yyy.y', 'yyyyyyy', '.yyyyy.', '..yyy..', '...y...', '..GGG..'] },
    rose:     { g: [1, 4], px: ['.1.', '111', '.3.', '.3.', '.3.'] },
    bouquet:  { g: [2, 4], px: ['x.y.x', '.3x3.', '..3..', '.TTT.', '.TTT.'] },
    cane:     { g: [3, 5], px: ['.11.', '1..w', '...1', '...w', '...1', '...w'] },
    lantern:  { g: [1, 0], px: ['.k.', '111', '1y1', '111', '.k.'] },
    magnet:   { g: [2, 4], px: ['77.77', '11.11', '11.11', '11111', '.111.'] },
    bulb:     { g: [2, 5], px: ['.yyy.', 'yywyy', 'yyyyy', '.yyy.', '.888.', '..8..'] },
    spoon:    { g: [1, 4], px: ['.7.', '777', '.7.', '.7.', '.7.'] },
    marsh:    { g: [0, 4], px: ['...ww', '...ww', '..5..', '.5...', '5....'] },
    ducky:    { g: [2, 4], px: ['.yy..', 'yy0O.', 'yyyy.', 'yyyyy', '.yyy.'] },
    sock:     { g: [2, 4], px: ['.333.', '3w0w3', '31113', '.333.', '.333.'] },
    egg:      { g: [1, 3], px: ['.x.', 'xBx', 'xyx', '.x.'] },
    top:      { g: [2, 4], px: ['..5..', '.BBB.', 'B1w1B', '.BBB.', '..B..'] },
    broom:    { g: [1, 5], px: ['.5.', '.5.', '.5.', '.5.', '.5.', '.5.', '.5.', '.5.', '.5.', 'kkk', 'yyy', 'yyy', 'y.y'] },
    mop:      { g: [1, 5], px: ['.7.', '.7.', '.7.', '.7.', '.7.', '.7.', '.7.', '.7.', '.7.', '.7.', 'www', 'www', 'w.w'] },
    duster:   { g: [2, 7], px: ['.x.x.', 'xxxxx', '.xxx.', 'xxxxx', '.x5x.', '..5..', '..5..', '..5..'] },
    net:      { g: [1, 9], px: ['.www.', 'w.w.w', 'ww.ww', 'w.w.w', '.www.', '..5..', '..5..', '..5..', '..5..', '..5..'] },
    rod:{g:[0,7],px:['.......5','......5w','.....5.w','....5..w','...5...w','..5....w','.5.....w','5......w','.......w','.......w','.......1']},
    sign:     { g: [3, 7], px: ['kkkkkkk', 'kwwwwwk', 'kwwwwwk', 'kwwwwwk', 'kkkkkkk', '...5...', '...5...', '...5...'] },

    /* held in both hands in front of him: b is where the glyph goes */
    book:     { b: [15, 26], px: ['.wwww.wwww.', 'k1111k1111k', 'k1111k1111k', 'k1y11k1111k', 'kkkkkkkkkkk'] },
    paper:{b:[13,19],px:['kkkkkkkkkkkkkk','kwwwwwwkwwwwwk','kw00ww7kw777wk','kwwwwwwkwwwwwk','kw777wwkw88wwk','kwwwwwwkw88wwk','kw777wwkwwwwwk','kwwwwwwkw777wk','kkkkkkkkkkkkkk']},
    camera:   { b: [16, 17], px: ['.kk.....', 'kkkkkkkk', 'k88k00k8', 'k88k0Ck8', 'kkkkkkkk'] },
    guitar:   { b: [9, 22], px: guitar },
    guitarA:  { b: [9, 22], px: recolor(guitar, { '1': '5', '0': '6' }) },
    banjo:    { b: [9, 22], px: recolor(guitar, { '1': 'w', '0': 'T' }) },
    violin:   { b: [3, 22], px: ['..kkkk.....', '.k5555kkkkk', 'k556655TTTT', '.k5555kkkkk', '..kkkk.....'] },
    keys:     { b: [13, 27], px: ['kkkkkkkkkkkkkk', 'kw0w0ww0w0w0wk', 'kwwwwwwwwwwwwk', 'kkkkkkkkkkkkkk'] },
    accA:     { b: [16, 26], px: ['kkk..kkk', 'k1kwwk1k', 'k1kwwk1k', 'k1kwwk1k', 'k1kwwk1k', 'kkk..kkk'] },
    accB:     { b: [13, 26], px: ['kkk........kkk', 'k1kwkwwkwwkk1k', 'k1kwkwwkwwkk1k', 'k1kwkwwkwwkk1k', 'k1kwkwwkwwkk1k', 'kkk........kkk'] },
    boombox:  { b: [14, 26], px: ['..kkkkkkkk..', '..k......k..', 'kkkkkkkkkkkk', 'k00k8ll8k00k', 'k00k8888k00k', 'kkkkkkkkkkkk'] },
    record:   { g: [3, 3], b: [17, 26], px: ['..000..', '.00000.', '0001000', '001w100', '0001000', '.00000.', '..000..'] },
    bowl:     { b: [16, 27], px: ['k......k', 'kwwwwwwk', 'k777777k', '.k7777k.', '..kkkk..'] },
    gift:     { g: [2, 5], b: [17, 26], px: ['.1..1.', '111111', 'kkkkkk', 'kB11Bk', 'kB11Bk', 'kkkkkk'] },
    cake:     { g: [3, 5], b: [16, 26], px: ['...y...', '...1...', '.wwwww.', 'wxwxwxw', '5555555', '5555555'] },
    pumpkin:  { g: [3, 5], b: [16, 26], px: ['...3...', '.OOOOO.', 'OO0O0OO', 'OOOOOOO', 'O0O0O0O', '.OOOOO.'] },
    teddy:    { g: [3, 7], b: [16, 26], px: ['55...55', '5555555', '.50505.', '.55T55.', '..555..', '.55555.', '5.555.5', '..5.5..'] },
    pogo:     { b: [17, 29], px: stack(['8888888'], times('...8...', 6), ['..888..', '...8...', '..888..']) },
    barbell:  { b: [3, 27], px: ['000' + rep('.', 28) + '000', '000' + rep('8', 28) + '000', '000' + rep('.', 28) + '000'] },
    basket:   { g: [3, 4], b: [17, 27], px: ['.5555.', '5....5', '555555', '565656', '.5555.'] },
    tray:     { b: [14, 27], px: ['.w...11...y.', '.w...11...y.', 'kkkkkkkkkkkk', '.8888888888.'] },

    /* worn on his head: g is the pixel that sits on the top of his head */
    party:    { g: [3, 6], px: ['...y...', '...1...', '..1B1..', '..B1B..', '.1B1B1.', '.B1B1B.', '1B1B1B1'] },
    santa:    { g: [4, 5], px: santa },
    nightcap: { g: [4, 5], px: recolor(santa, { '1': 'B' }) },
    elf:      { g: [4, 5], px: recolor(santa, { '1': '3', w: 'y' }) },
    cowboy:   { g: [5, 4], px: cowboy },
    fedora:   { g: [5, 4], px: recolor(cowboy, { '5': '8', '6': '0' }) },
    tophat:   { g: [4, 5], px: ['..00000..', '..00000..', '..00000..', '..11111..', '..00000..', '000000000'] },
    crown:    { g: [3, 3], px: ['y.y.y.y', 'yyyyyyy', 'y1yBy1y', 'yyyyyyy'] },
    beanie:   { g: [4, 4], px: ['...xx...', '..9999..', '.999999.', '99999999', '77777777'] },
    cap:      { g: [3, 3], px: ['..BBBB....', '.BBBBBB...', '.BBBBBBNNN', '.NNNNNN...'] },
    chef:     { g: [3, 5], px: ['.wwwww.', 'wwwwwww', 'wwwwwww', '.wwwww.', '.w7w7w.', '.wwwww.'] },
    wizard:   { g: [4, 6], px: wizard },
    witch:    { g: [4, 6], px: recolor(wizard, { '9': '0', y: '9' }) },
    bunny:    { g: [3, 5], px: ['.w...w.', 'wxw.wxw', 'wxw.wxw', 'wxw.wxw', 'wxw.wxw', '.w...w.'] },
    antlers:  { g: [4, 3], px: ['5.5...5.5', '.55...55.', '..5...5..', '..5...5..'] },
    halo:     { g: [3, 4], px: ['.yyyyy.', 'y.....y', '.yyyyy.', '.......', '.......'] },
    flower:   { g: [1, 3], px: ['.x.', 'xyx', '.x.', '.3.'] },
    hairbow:  { g: [2, 2], px: ['xx.xx', 'xx1xx', 'xx.xx'] },
    gradcap:  { g: [4, 3], px: ['....0....', '..00000..', '000000000', '..00000.y'] },
    propA:    { g: [3, 3], px: ['111.BBB', '...0...', '.1y3B1.', '1y3B1y3'] },
    propB:    { g: [3, 3], px: ['..1B...', '...0...', '.1y3B1.', '1y3B1y3'] },
    viking:   { g: [4, 3], px: ['w.......w', 'w.88888.w', '.8888888.', '.8y8y8y8.'] },
    beret:    { g: [4, 3], px: ['.....0...', '..00000..', '.0000000.', '..00000..'] },
    hardhat:  { g: [4, 3], px: ['...yyyy...', '..yyyyyy..', '..yyGyyy..', 'yyyyyyyyyy'] },
    mohawk:   { g: [1, 4], px: ['.1.', '111', '111', '111', '111'] },
    brolly:{g:[7,6],px:['.......k.......','....k11111k....','..k111111111k..','.k11111111111k.','k1k1k1k5k1k1k1k','.......5.......','.......5.......']},
    birdA:    { g: [2, 3], px: ['..BB.', 'BBB0y', '.BBB.', '..k..'] },
    birdB:    { g: [2, 3], px: ['B.BB.', '.BB0y', '.BBB.', '..k..'] },
    bookhat:  { g: [5, 2], px: ['....kk....', '..kk11kk..', 'kk111111kk'] },
    pillow:   { g: [4, 3], px: ['.wwwwww.', 'wwwwwwww', 'wwwwwwww', '.wwwwww.'] }
  });

  /* Costume: things he only wears. A dance in a hat is the same dance, so
     the distinctness check leaves these off before it compares. */
  A.wearables(['party', 'santa', 'nightcap', 'elf', 'cowboy', 'fedora', 'tophat', 'crown', 'beanie', 'cap', 'chef', 'wizard', 'witch',
    'bunny', 'antlers', 'halo', 'flower', 'hairbow', 'gradcap', 'propA', 'propB', 'viking', 'beret', 'hardhat', 'mohawk',
    'shades', 'mask', 'specs', 'monocle', 'tache', 'beard', 'nose', 'bowtie', 'scarf', 'medal', 'chain', 'apron', 'tutu',
    'skirt', 'lei', 'belt', 'band']);

  /* Atmosphere: notes, sparkles, Zs and the like that float about without
     being part of what he is doing. The check leaves these off too. */
  A.ambient(['note', 'note2', 'z', 'Z', 'spark', 'sparkS', 'heart', 'plus', 'wave1', 'wave2', 'wave3', 'dot1', 'dot', 'dot3',
    'bang', 'chev', 'up', 'bolt', 'star', 'snow', 'q', 'no', 'yes', 'tear', 'sweat', 'blush', 'puff1', 'puff2', 'bub1', 'bub2',
    'conf1', 'conf2', 'conf3', 'stars1', 'stars2', 'moon', 'fw1', 'fw2', 'fw3', 'rain', 'laserA', 'laserB', 'ray', 'knock',
    'spiral', 'crack', 'line', 'arrowR', 'talk', 'hi', 'digit1', 'digit2', 'digit3']);

  /* ---- 4. Everything else: placed with `at` or `fx` ------------------------ */
  A.glyphs({
    _shadowL: ['.ssssssssssssssss.', '...ssssssssssss...'],
    _shadowS: ['ssssssssss', '..ssssss..'],

    // on his face and body (anchor 'h' or 'b')
    shades:   shades,
    mask:     recolor(shades, { '0': '9' }),
    specs:    ['.777....777.', '7...7777...7', '7...7..7...7', '7...7..7...7', '.777....777.'],
    monocle:  ['.777.', '7...7', '7...7', '7...7', '.777.', '....7', '....7'],
    tache:    ['.00..00.', '00000000'],
    beard:    ['w..........w', 'ww........ww', 'wwwwwwwwwwww', '.wwwwwwwwww.', '..wwwwwwww..', '....wwww....'],
    nose:     ['11', '11'],
    bowtie:   ['1..1', '1111', '1..1'],
    scarf:    ['1w11w11w11w1', '.w1.........', '.1w.........', '.w1.........'],
    medal:    ['.BB.', '.BB.', '.yy.', 'yyyy', '.yy.'],
    chain:    ['y......y', '.y....y.', '..yyyy..', '...yy...'],
    apron:    ['..wwww..', '.wwwwww.', 'wwwwwwww', 'wwwxwwww', 'wwwwwwww', '.wwwwww.'],
    tutu:     ['..xxxxxxxxxxxx..', '.xwxxwxxwxxwxxw.', 'xxxxxxxxxxxxxxxx'],
    skirt:    ['33333333333333', '34343434343434', '3.3.3.3.3.3.3.', '4.3.4.3.4.3.4.'],
    lei:      ['xyxyxyxyxy'],
    belt:     ['6666yy6666'],
    band:     ['11111111111111'],
    tear:     ['C', 'C'],
    sweat:    ['.C.', 'CCC', 'CCC', '.C.'],
    blush:    ['xx'],
    ghost:    stack(['......wwwwwwwwww......', '....wwwwwwwwwwwwww....', '..wwwwwwwwwwwwwwwwww..', '.wwwwwwwwwwwwwwwwwwww.'],
                    times('wwwwwwwwwwwwwwwwwwwwww', 2),
                    times('wwwww000wwwwww000wwwww', 3),
                    times('wwwwwwwwwwwwwwwwwwwwww', 2),
                    ['wwwwwwwww0000wwwwwwwww'],
                    times('wwwwwwwwwwwwwwwwwwwwww', 12),
                    ['www.wwww.wwww.wwww.www', '.w...ww...ww...ww...w.']),

    // furniture he stands behind (drawn over his legs)
    decks:stack(['.000000........000000.'],['kkkkkkkkkkkkkkkkkkkkkk'],['k99999999999999999999k','k999l9l9l9999y9y9y999k','k99999999999999999999k','k99999999999999999999k','kkkkkkkkkkkkkkkkkkkkkk','.kk................kk.','.kk................kk.']),
    piano:stack(['kkkkkkkkkkkkkkkkkkkkkk','kw0w0ww0w0w0ww0w0ww0wk','kwwwwwwwwwwwwwwwwwwwwk','kkkkkkkkkkkkkkkkkkkkkk','k66666666666666666666k','k66666666666666666666k','kkkkkkkkkkkkkkkkkkkkkk','.kk................kk.','.kk................kk.']),
    synth:stack(['kkkkkkkkkkkkkkkkkkkkkk','k1l3lC1l3lC8888888888k','kw0w0ww0w0w0ww0w0ww0wk','kwwwwwwwwwwwwwwwwwwwwk','kkkkkkkkkkkkkkkkkkkkkk','..k................k..','.k..................k.','k....................k']),
    desk:     desk,
    laptop:   ['.kkkkkkkk.', '.kCCCCCCk.', '.kCwCCCCk.', '.kCCCCCCk.', 'kkkkkkkkkk'],
    drumkit:['yyyyy............yyyyy','..8.....kkkkkk.....8..','..8....kwwwwwwk....8..','..8...kww1111wwk...8..','..8...kww1111wwk...8..','..8....kwwwwwwk....8..','..8.....kkkkkk.....8..'],
    bongos:   ['kkkkk.kkkkk', 'kTTTk.kTTTk', 'k151k.k151k', 'k151k.k151k', '.kkk...kkk.'],
    drum:     ['kkkkkkkkkk', 'kwwwwwwwwk', 'k1y1y1y1yk', 'k1y1y1y1yk', 'kkkkkkkkkk'],
    xylo:     ['1.O.y.3.B.9', '1.O.y.3.B.9', '..O.y.3.B..', '....y.3....'],
    box:stack(['k55555555555555k'],['kkkkkkkkkkkkkkkk'],times('k55555555555555k',3),['k55555TTTT55555k'],times('k55555555555555k',3),['kkkkkkkkkkkkkkkk']),
    lid:      ['kkkkkkkkkkkkkkkk', 'k55555555555555k', 'kkkkkkkkkkkkkkkk'],
    pot:      ['k........k', 'kkkkkkkkkk', '.k888888k.', '.k888888k.', '..kkkkkk..'],
    easel:['kkkkkkkkk','kwwwwwwwk','kwwwwwwwk','kwwwwwwwk','kwwwwwwwk','kwwwwwwwk','kkkkkkkkk','.5..5..5.','.5..5..5.','5...5...5','5...5...5','5...5...5'],
    blanket:  stack(['kkkkkkkkkkkkkkkk'], times('kBBBNBBBNBBBNBBk', 10)),

    // things on the floor beside him
    speaker:  ['kkkkkk', 'k8008k', 'k8008k', 'k0000k', 'k0880k', 'k0880k', 'k0000k', 'kkkkkk'],
    stand:    ['kkkkkkk', 'kwwwwwk', 'kw0w0wk', 'kwwwwwk', 'kkkkkkk', '...k...', '...k...', '...k...', '...k...', '...k...', '...k...', '...k...', '..kkk..'],
    micstand: stack(['.888.', '.878.', '.888.'], times('..k..', 13), ['.kkk.']),
    plant:    ['.3.3.', '33333', '.333.', '.343.', '.111.', '.111.'],
    plant2:   ['..x..', '.xyx.', '..x..', '.3.3.', '33333', '.333.', '.343.', '.111.', '.111.'],
    sprout:   ['..3..', '.111.', '.111.'],
    tree:     ['...y...', '...3...', '..343..', '..333..', '.34313.', '.33333.', '3y33343', '3333333', '...5...', '...5...'],
    snowman:  ['..www..', '.w0w0w.', '..wOw..', '.wwwww.', 'www0www', 'www0www', '.wwwww.'],
    cactus:   ['..3..', '3.3..', '3.3.3', '333.3', '..333', '..3..', '..3..'],
    fireA:    ['..y..', '.y1y.', '.1y1.', 'y1y1y', '55555'],
    fireB:    ['.y...', '.1y..', 'y1y1.', '1y1yy', '55555'],
    clockA:   ['1.....1', '.kkkkk.', 'kwwkwwk', 'kwwkkwk', 'kwwwwwk', '.kkkkk.', '.k...k.'],
    castle:   ['..1..', '.T.T.', '.TTT.', 'TTTTT', 'TT0TT'],
    blockR:   ['1111', '1ww1', '1111'],
    blockB:   ['BBBB', 'BwwB', 'BBBB'],
    blockY:   ['yyyy', 'y00y', 'yyyy'],
    car:      ['.111..', '11C111', '111111', '.0..0.'],
    hay:      box(9, 5, 'y', 'G'),
    lava:     ['.88.', '.9x.', '.x9.', '.99.', '.9x.', '8888'],
    lava2:    ['.88.', '.x9.', '.99.', '.9x.', '.x9.', '8888'],
    board:    ['1111111111111111', '..00........00..'],
    tramp:    ['BBBBBBBBBBBBBBBBBB', '8................8', '8................8'],
    hop:      ['w.w.w.w.w.w'],
    cable:    ['0000000.....', '......0.....', '......000000'],
    puddle:   ['.CCCCCCCC.', 'CCCCCCCCCC'],
    metro:    ['..k..', '.kyk.', '.k5k.', 'k555k', 'k555k', 'kkkkk'],
    disco:    ['...8...', '...8...', '.77w77.', '7w7w7w7', '77w7w77', '7w7w7w7', '.77w77.'],
    cat:      ['0...0...', '00.00...', '0w0w0..0', '00000..0', '.000000.', '.000000.', '.0.0.0..'],
    catB:     ['0...0...', '00.00..0', '0w0w0..0', '00000.0.', '.000000.', '.000000.', '..0.0.0.'],

    // in the air around him
    q:        ['.ll.', 'l..l', '..l.', '.l..', '....', '.l..'],
    no:       ['1.1', '.1.', '1.1'],
    yes:      ['....3', '...3.', '3.3..', '.3...'],
    b1:       ['.1.', '111', '.1.'],
    b2:       ['.B.', 'BBB', '.B.'],
    b3:       ['.3.', '333', '.3.'],
    bub1:     ['C'],
    bub2:     ['.C.', 'C.C', '.C.'],
    bub3:     ['.CC.', 'C..C', 'C..C', '.CC.'],
    bub4:     ring(7, 7, 'C'),
    bfA:      ['x.x', 'xkx', 'x.x'],
    bfB:      ['.k.', 'xkx', '.k.'],
    fly:      ['w0'],
    batA:     ['0.....0', '00.0.00', '.00000.', '..0.0..'],
    batB:     ['..0.0..', '.00000.', '00.0.00', '0.....0'],
    leaf:     ['.3.', '343', '.3.'],
    plane:    ['.....w', '...www', '.wwww7', 'www77.', '..w...'],
    cloud:    ['..www....', '.wwwwww..', 'wwwwwwwww', '.wwwwwww.'],
    cloud2:   ['...wwww...www...', '.wwwwwwwwwwwww..', 'wwwwwwwwwwwwwwww', '.wwwwwwwwwwwwww.'],
    broomH:   ['yy................', 'yyykk5555555555555', 'yy................'],
    limbo:    ['5' + rep('y', 38) + '5'],
    rain:     ['C...C..', '..C...C', 'C...C..', '..C...C'],
    sun:      ['y.y.y', '.yyy.', 'yyyyy', '.yyy.', 'y.y.y'],
    moon:     ['.yy.', 'yy..', 'yy..', 'yy..', '.yy.'],
    sheep:    ['.www.k', 'wwwwkk', 'wwwww.', '.k.k..'],
    kite:     ['..1..', '.111.', '11y11', '.111.', '..1..', '..w..', '.w...', '..w..'],
    rocket:   ['..w..', '.w1w.', '.wBw.', '.www.', '1www1', '.y.y.'],
    gearA:    ['..8..', '.888.', '88.88', '.888.', '..8..'],
    gearB:    ['8...8', '.888.', '.8.8.', '.888.', '8...8'],
    nut:      ['.8.', '8.8', '.8.'],
    puff1:    ['.77.', '7777', '.77.'],
    puff2:    ['.77.7.', '777777', '.7777.', '..77..'],
    page:     ['www', 'w0w', 'www', 'w0w'],
    dream:['..wwwwwwwwww..','.wffffffffffw.','wffffffffffffw','wffffffffffffw','wffffffffffffw','wffffffffffffw','wffffffffffffw','.wffffffffffw.','..wwwwwwwwww..'],
    bat0:     ['kkkkkkkk.', 'k1.....kk', 'k1.....kk', 'kkkkkkkk.'],
    bat1:     ['kkkkkkkk.', 'k33....kk', 'k33....kk', 'kkkkkkkk.'],
    bat2:     ['kkkkkkkk.', 'k3333..kk', 'k3333..kk', 'kkkkkkkk.'],
    bat3:     ['kkkkkkkk.', 'k333333kk', 'k333333kk', 'kkkkkkkk.'],
    conf1:    scatter(36, 14, 16, '1ByxC3', 7),
    conf2:    scatter(36, 14, 16, 'By3x1C', 23),
    conf3:    scatter(36, 14, 16, 'x1CB3y', 41),
    stars1:   scatter(36, 12, 7, 'wyw', 5),
    stars2:   scatter(36, 12, 7, 'ywy', 19),
    fw1:      ['.y.', 'y.y', '.y.'],
    fw2:      ['..y.y..', '.1...1.', 'y.....y', '.1...1.', '..y.y..'],
    fw3:      ['...x.x...', '.x.....x.', '.........', 'x.......x', '.........', '.x.....x.', '...x.x...'],
    beam:     ['...yy...', '..yyyy..', '.yyyyyy.', 'yyyyyyyy'],
    laserA:   ['1.......', '.1......', '..1.....', '...1....', '....1...', '.....1..', '......1.', '.......1'],
    laserB:   ['3.......', '.3......', '..3.....', '...3....', '....3...', '.....3..', '......3.', '.......3'],
    ropeUp:   ring(24, 40, 'T', 'top'),
    ropeDn:   ring(24, 14, 'T', 'bottom'),
    hoop:     ring(22, 5, '1'),
    hoopB:    ring(22, 5, 'y'),
    web:      stack(times('.w.', 6), ['000', '0.0']),
    web2:     stack(times('.w.', 12), ['000', '0.0']),
    arrowR:   ['..l.', '...l', 'llll', '...l', '..l.'],
    knock:    ['.w.w.', 'w...w', '.....', 'w...w', '.w.w.'],
    smudge:   ['.77.', '7777', '7777', '.77.'],
    line:     ['wwww'],
    ray:      ['y', 'y', 'y'],
    crack:    ['..w.', '.w..', '..w.', '.w.w', 'w...'],
    spiral:   ['.ww.', 'w..w', 'w.ww', 'w...', '.www'],
    digit3:   ['yyy', '..y', '.yy', '..y', 'yyy'],
    digit2:   ['yyy', '..y', 'yyy', 'y..', 'yyy'],
    digit1:   ['.y.', 'yy.', '.y.', '.y.', 'yyy']
  });
})(window.Homie = window.Homie || {});
