/*
 * Homie character sheets.
 *
 * Original takes on Homie the little robot, drawn as data so there are no
 * image files to license: Gable, three iterations on Gable, and two other
 * directions (Tin and Dot). All are drawn on the 40x40 grid in
 * sprites.js, mirror-symmetric about the centre line, feet ending on row 37.
 *
 * Each grid row is a string; each character is a palette key; '.' is empty.
 * To add or change a character, edit the grids here: the animations in
 * sprites.js only ever name parts and variants, never pixels.
 *
 * Required parts and variants:
 *   legs   stand, stepL, sit            (stepR is mirrored from stepL)
 *   body   base
 *   arm    down, out, up, ear           (the left arm; the right is mirrored)
 *   head   base
 *   light  off, dim, on
 *   eyes   open, blink, happy, wide, squint, sleep
 *                                       (the left eye; the right is mirrored;
 *                                       looking left, right or up is the open
 *                                       eye moved one pixel, so leave room)
 *   mouth  smile, flat, open, big, wavy
 *
 * Required palette keys: l (light), y, x, w (used by the shared effects).
 */
(function (H) {
  'use strict';

  /* ------------------------------------------------------------------ */
  /* Take A: Gable. A house for a head: pitched roof, chimney aerial,    */
  /* lit windows for eyes.                                               */
  /* ------------------------------------------------------------------ */
  var gable = {
    id: 'gable',
    name: 'Gable',
    blurb: 'A house for a head. Pitched roof, a chimney aerial with a signal light, and lit windows for eyes. The only one whose outline says "home" before you read a word.',
    shadow: 12,
    palette: {
      k: '#6a5266', a: '#f4e8d0', b: '#cdb793', c: '#fffaf0',
      r: '#f0705c', R: '#b84a44', q: '#ff9a82', d: '#9a8ea8', f: '#231b36',
      e: '#ffd76a', l: '#45e6c8', g: '#1f9a8c', m: '#4a5a6a',
      w: '#ffffff', x: '#ff7fa3', y: '#ffd76a'
    },
    parts: {
      legs: {
        at: [15, 33],
        v: {
          stand: ['.kak..kak.', '.kak..kak.', '.kak..kak.', 'krrk..krrk', 'kkkk..kkkk'],
          stepL: ['.kak..kak.', 'krrk..kak.', 'kkkk..kak.', '......krrk', '......kkkk'],
          sit:   ['..........', '..........', '.kak..kak.', 'krrk..krrk', 'kkkk..kkkk']
        }
      },
      body: {
        at: [14, 26],
        v: {
          base: [
            '.kkkkkkkkkk.',
            'kcaaaaaaaabk',
            'kcaakkkkaabk',
            'kcakglglkabk',
            'kcaklglgkabk',
            'kaaakkkkabbk',
            '.kkkkkkkkkk.'
          ]
        }
      },
      arm: {
        at: [12, 27],
        v: {
          down: ['kkk', 'kak', 'kak', 'kak', 'krk', 'kkk'],
          out: { at: [8, 27], px: ['kkkkkkk', 'kraaaak', 'kkkkkkk'] },
          up: {
            at: [6, 19],
            px: [
              'kkk......', 'krk......', 'kakk.....', 'kkakk....', '.kkakk...',
              '..kkakk..', '...kkakk.', '....kkakk', '.....kkak', '......kkk'
            ]
          },
          ear: { at: [9, 23], px: ['kkk...', 'krkk..', 'kkakk.', '.kkakk', '..kkak', '...kkk'] }
        }
      },
      head: {
        at: [10, 8],
        v: {
          base: [
            '.........kk.........',
            '........kqrk.kkk....',
            '.......kqrrrkkdk....',
            '......kqrrrrrkdk....',
            '.....kqrrrrrrrkk....',
            '....kqrrrrrrrrrk....',
            '...kqrrrrrrrrrrrk...',
            '..kqrrrrrrrrrrrrrk..',
            '.kRRRRRRRRRRRRRRRRk.',
            'kkkkkkkkkkkkkkkkkkkk',
            '..kcffffffffffffbk..',
            '..kcffffffffffffbk..',
            '..kcffffffffffffbk..',
            '..kcffffffffffffbk..',
            '..kcffffffffffffbk..',
            '..kcffffffffffffbk..',
            '..kabbbbbbbbbbbbbk..',
            '..kkkkkkkkkkkkkkkk..'
          ]
        }
      },
      light: {
        at: [22, 4],
        v: {
          off: ['.....', '..m..', '.mmm.', '..m..', '..d..'],
          dim: ['.....', '..l..', '.lwl.', '..l..', '..d..'],
          on:  ['.ggg.', 'gglgg', 'glwlg', 'gglgg', '.gdg.']
        }
      },
      eyes: {
        at: [15, 18],
        v: {
          open:   ['...', '.e.', 'eee', 'eee', '...'],
          blink:  ['...', '...', '...', 'eee', '...'],
          happy:  ['...', '.e.', 'e.e', '...', '...'],
          wide:   ['.e.', 'eee', 'eee', 'eee', '...'],
          squint: ['...', 'e..', '.e.', 'e..', '...'],
          sleep:  ['...', '...', 'e.e', '.e.', '...']
        }
      },
      mouth: {
        at: [18, 22],
        v: {
          smile: ['e..e', '.ee.'],
          flat:  ['....', '.ee.'],
          open:  ['.ee.', '.ee.'],
          big:   ['eeee', '.xx.'],
          wavy:  ['e.e.', '.e.e']
        }
      }
    }
  };

  /* ------------------------------------------------------------------ */
  /* Take B: Tin. The classic toy robot: square head, ball aerial, a     */
  /* dial on his chest. Closest to the first rough sketch.               */
  /* ------------------------------------------------------------------ */
  var tin = {
    id: 'tin',
    name: 'Tin',
    blurb: 'The classic toy robot. Square head, ball aerial, bolt ears and a volume dial on his chest. Closest to the first rough sketch: purple body, teal light, white eyes.',
    shadow: 14,
    palette: {
      k: '#44378a', a: '#8b6cff', b: '#5b41cf', c: '#baa8ff',
      d: '#cfc8e6', f: '#1a1430', e: '#ffffff',
      l: '#45e6c8', g: '#1f9a8c', m: '#4a5a6a',
      w: '#ffffff', x: '#ff7fa3', y: '#ffd76a'
    },
    parts: {
      legs: {
        at: [14, 33],
        v: {
          stand: ['.kabk..kabk.', '.kabk..kabk.', '.kabk..kabk.', 'kddbk..kddbk', 'kkkkk..kkkkk'],
          stepL: ['.kabk..kabk.', 'kddbk..kabk.', 'kkkkk..kabk.', '.......kddbk', '.......kkkkk'],
          sit:   ['............', '............', '.kabk..kabk.', 'kddbk..kddbk', 'kkkkk..kkkkk']
        }
      },
      body: {
        at: [13, 25],
        v: {
          base: [
            '.kkkkkkkkkkkk.',
            'kcaaaaaaaaaabk',
            'kcaakkaaaaaabk',
            'kcakddkalayabk',
            'kcakdkkaaaaabk',
            'kcaakkaaaaaabk',
            'kaabbbbbbbbbbk',
            '.kkkkkkkkkkkk.'
          ]
        }
      },
      arm: {
        at: [11, 26],
        v: {
          down: ['kkk', 'kak', 'kak', 'kak', 'kak', 'kdk', 'kkk'],
          out: { at: [7, 26], px: ['kkkkkkk', 'kdaaaak', 'kkkkkkk'] },
          up: {
            at: [8, 18],
            px: ['kkk...', 'kdk...', 'kak...', 'kak...', 'kak...', 'kak...', 'kak...', 'kak...', 'kakkkk', 'kaaaak', 'kkkkkk']
          },
          ear: {
            at: [8, 22],
            px: ['kkk...', 'kdk...', 'kak...', 'kak...', 'kakkkk', 'kaaaak', 'kkkkkk']
          }
        }
      },
      head: {
        at: [11, 10],
        v: {
          base: [
            '........kk........',
            '........kk........',
            '........kk........',
            '..kkkkkkkkkkkkkk..',
            '.kccccccccccccaak.',
            '.kcaaaaaaaaaaaabk.',
            '.kcaffffffffffabk.',
            'kkcaffffffffffabkk',
            'kdcaffffffffffabdk',
            'kdcaffffffffffabdk',
            'kkcaffffffffffabkk',
            '.kcaffffffffffabk.',
            '.kaaaaaaaaaaaaabk.',
            '.kabbbbbbbbbbbbbk.',
            '..kkkkkkkkkkkkkk..'
          ]
        }
      },
      light: {
        at: [17, 5],
        v: {
          off: ['......', '..mm..', '.mmmm.', '.mmmm.', '..mm..'],
          dim: ['......', '..ll..', '.lwll.', '.llll.', '..ll..'],
          on:  ['..gg..', '.gllg.', 'glwllg', 'gllllg', '.gllg.', '..gg..']
        }
      },
      eyes: {
        at: [15, 16],
        v: {
          open:   ['...', '.ee', '.ee', '.ee', '...'],
          blink:  ['...', '...', '.ee', '...', '...'],
          happy:  ['...', '.e.', 'e.e', '...', '...'],
          wide:   ['.ee', '.ee', '.ee', '.ee', '...'],
          squint: ['...', 'e..', '.e.', 'e..', '...'],
          sleep:  ['...', '...', 'e.e', '.e.', '...']
        }
      },
      mouth: {
        at: [18, 20],
        v: {
          smile: ['e..e', '.ee.'],
          flat:  ['....', 'eeee'],
          open:  ['.ee.', '.ee.'],
          big:   ['eeee', '.xx.'],
          wavy:  ['e.e.', '.e.e']
        }
      }
    }
  };

  /* ------------------------------------------------------------------ */
  /* Take C: Dot. Round, soft, permanently wearing headphones whose ear  */
  /* cups light up. A play button on his chest.                          */
  /* ------------------------------------------------------------------ */
  var dot = {
    id: 'dot',
    name: 'Dot',
    blurb: 'Round and soft, never without his headphones. The ear cups glow with the music, and there is a play button on his chest. The friendliest of the three, the least robot-like.',
    shadow: 14,
    palette: {
      k: '#2b5078', a: '#5ec8f2', b: '#3a8fc8', c: '#c4f0ff',
      h: '#ff9d3c', H: '#c9661d', f: '#14203a', e: '#ffffff',
      l: '#ffe066', g: '#c79a2e', m: '#8a5a22',
      w: '#ffffff', x: '#ff7fa3', y: '#ffe066'
    },
    parts: {
      legs: {
        at: [14, 33],
        v: {
          stand: ['..kk....kk..', '..kk....kk..', '.khhk..khhk.', 'khhhk..khhhk', 'kkkkk..kkkkk'],
          stepL: ['..kk....kk..', '.khhk...kk..', 'khhhk..khhk.', 'kkkkk..khhhk', '.......kkkkk'],
          sit:   ['............', '............', '.khhk..khhk.', 'khhhk..khhhk', 'kkkkk..kkkkk']
        }
      },
      body: {
        at: [14, 25],
        v: {
          base: [
            '..kkkkkkkk..',
            '.kcaaaaaabk.',
            'kcaawaaaaabk',
            'kcaawwaaaabk',
            'kcaawaaaaabk',
            'kaaaaaaaabbk',
            '.kabbbbbbbk.',
            '..kkkkkkkk..'
          ]
        }
      },
      arm: {
        at: [12, 27],
        v: {
          down: ['kkk', 'kak', 'kak', 'khk', 'kkk'],
          out: { at: [8, 27], px: ['kkkkkkk', 'khaaaak', 'kkkkkkk'] },
          up: {
            at: [6, 19],
            px: [
              'kkk......', 'khk......', 'kakk.....', 'kkakk....', '.kkakk...',
              '..kkakk..', '...kkakk.', '....kkakk', '.....kkak', '......kkk'
            ]
          },
          ear: { at: [9, 22], px: ['kkk...', 'khkk..', 'kkakk.', '.kkakk', '..kkak', '...kkk'] }
        }
      },
      head: {
        at: [9, 10],
        v: {
          base: [
            '........hhhhhh........',
            '......hhHHHHHHhh......',
            '.....kkccccccaakk.....',
            '....kccaaaaaaaaabk....',
            '...kcaaaaaaaaaaaabk...',
            '.hhkaffffffffffffakhh.',
            'hHhkaffffffffffffakhHh',
            'hHhkaffffffffffffakhHh',
            'hHhkaffffffffffffakhHh',
            'hHhkaffffffffffffakhHh',
            '.hhkaffffffffffffakhh.',
            '...kaaaaaaaaaaaaabk...',
            '....kaaaaaaaaaabbk....',
            '.....kkbbbbbbbbkk.....',
            '.......kkkkkkkk.......'
          ]
        }
      },
      light: {
        at: [8, 15],
        v: {
          off: [
            '........................',
            '........................',
            '..m..................m..',
            '..m..................m..'
          ],
          dim: [
            '........................',
            '........................',
            '..l..................l..',
            '..l..................l..'
          ],
          on: [
            '........................',
            '..l..................l..',
            'g.l..................l.g',
            'g.l..................l.g',
            '..l..................l..'
          ]
        }
      },
      eyes: {
        at: [15, 15],
        v: {
          open:   ['...', '.e.', 'eee', 'eee', '.e.'],
          blink:  ['...', '...', '...', 'eee', '...'],
          happy:  ['...', '...', '.e.', 'e.e', '...'],
          wide:   ['.e.', 'eee', 'eee', 'eee', '.e.'],
          squint: ['...', 'e..', '.e.', 'e..', '...'],
          sleep:  ['...', '...', '...', 'e.e', '.e.']
        }
      },
      mouth: {
        at: [18, 19],
        v: {
          smile: ['e..e', '.ee.'],
          flat:  ['....', '.ee.'],
          open:  ['.ee.', '.ee.'],
          big:   ['eeee', '.xx.'],
          wavy:  ['e.e.', '.e.e']
        }
      }
    }
  };

  /* ------------------------------------------------------------------ */
  /* Iterations on Gable. Each keeps the house-for-a-head idea and        */
  /* changes one big thing: proportions, robot-ness, or softness.         */
  /* They reuse Gable's limbs where the shape is the same.                */
  /* ------------------------------------------------------------------ */

  var WALLS = '..kcffffffffffffbk..';

  /* Gable 2: Hut. No torso at all: the house is the body, walking about
     on two legs, with a much bigger face. */
  var hut = {
    id: 'hut',
    name: 'Hut',
    family: 'gable',
    blurb: 'Gable with no torso: the whole house walks about on two legs. Bigger roof, bigger face, the simplest outline of the lot, so it holds up best when small.',
    shadow: 14,
    palette: {
      k: '#5f5a78', a: '#f4e8d0', b: '#cdb793', c: '#fffaf0',
      r: '#5aa9ff', R: '#3a73c4', q: '#b0d6ff', d: '#9a8ea8', f: '#231b36',
      e: '#ffd76a', l: '#45e6c8', g: '#1f9a8c', m: '#4a5a6a',
      w: '#ffffff', x: '#ff7fa3', y: '#ffd76a'
    },
    parts: {
      legs: gable.parts.legs,
      body: { at: [20, 32], v: { base: ['.'] } },
      arm: {
        at: [9, 25],
        v: {
          down: ['kkk', 'kak', 'kak', 'kak', 'krk', 'kkk'],
          out: { at: [5, 25], px: ['kkkkkkk', 'kraaaak', 'kkkkkkk'] },
          up: {
            at: [3, 18],
            px: [
              'kkk......', 'krk......', 'kakk.....', 'kkakk....', '.kkakk...',
              '..kkakk..', '...kkakk.', '....kkakk', '.....kkak', '......kkk'
            ]
          },
          ear: { at: [6, 22], px: ['kkk...', 'krkk..', 'kkakk.', '.kkakk', '..kkak', '...kkk'] }
        }
      },
      head: {
        at: [9, 11],
        v: {
          base: [
            '..........kk..........',
            '.........kqrk.........',
            '........kqrrrk.kkk....',
            '.......kqrrrrrkkdk....',
            '......kqrrrrrrrkdk....',
            '.....kqrrrrrrrrrkk....',
            '....kqrrrrrrrrrrrk....',
            '...kqrrrrrrrrrrrrrk...',
            '..kqrrrrrrrrrrrrrrrk..',
            '.kRRRRRRRRRRRRRRRRRRk.',
            'kkkkkkkkkkkkkkkkkkkkkk',
            '..kcaaaaaaaaaaaaaabk..',
            '..kcffffffffffffffbk..',
            '..kcffffffffffffffbk..',
            '..kcffffffffffffffbk..',
            '..kcffffffffffffffbk..',
            '..kcffffffffffffffbk..',
            '..kcffffffffffffffbk..',
            '..kcaaaaalglgaaaaabk..',
            '..kcaaaaaglglaaaaabk..',
            '..kabbbbbbbbbbbbbbbk..',
            '..kkkkkkkkkkkkkkkkkk..'
          ]
        }
      },
      light: {
        at: [23, 8],
        v: {
          off: ['.....', '..m..', '.mmm.', '..m..', '..d..'],
          dim: ['.....', '..l..', '.lwl.', '..l..', '..d..'],
          on:  ['.ggg.', 'gglgg', 'glwlg', 'gglgg', '.gdg.']
        }
      },
      eyes: {
        at: [15, 23],
        v: {
          open:   ['...', '.e.', 'eee', 'eee', '...'],
          blink:  ['...', '...', '...', 'eee', '...'],
          happy:  ['...', '.e.', 'e.e', '...', '...'],
          wide:   ['.e.', 'eee', 'eee', 'eee', '...'],
          squint: ['...', 'e..', '.e.', 'e..', '...'],
          sleep:  ['...', '...', 'e.e', '.e.', '...']
        }
      },
      mouth: {
        at: [18, 27],
        v: {
          smile: ['e..e', '.ee.'],
          flat:  ['....', '.ee.'],
          open:  ['.ee.', '.ee.'],
          big:   ['eeee', '.xx.'],
          wavy:  ['e.e.', '.e.e']
        }
      }
    }
  };

  /* Gable 3: Aerial. The same house, pushed towards robot: the colours of
     the first sketch, a TV aerial instead of a chimney, square screen eyes
     and a dial on his chest. */
  var aerial = {
    id: 'aerial',
    name: 'Aerial',
    family: 'gable',
    blurb: 'Gable pushed towards robot. The purple, teal and white of the first sketch, a TV aerial with a bulb where the chimney was, square screen eyes and a volume dial on his chest.',
    shadow: 12,
    palette: {
      k: '#44378a', a: '#8b6cff', b: '#5b41cf', c: '#baa8ff',
      r: '#45e6c8', R: '#1f9a8c', q: '#b4fff2', d: '#cfc8e6', f: '#1a1430',
      e: '#ffffff', l: '#ffd76a', g: '#b8902c', m: '#6a5a3a',
      w: '#ffffff', x: '#ff7fa3', y: '#ffd76a'
    },
    parts: {
      legs: gable.parts.legs,
      body: {
        at: [14, 26],
        v: {
          base: [
            '.kkkkkkkkkk.',
            'kcaaaaaaaabk',
            'kcakkaaaaabk',
            'kckddkalaybk',
            'kcakkaaaaabk',
            'kaaabbbbbbbk',
            '.kkkkkkkkkk.'
          ]
        }
      },
      arm: gable.parts.arm,
      head: {
        at: [10, 5],
        v: {
          base: [
            '......d......d......',
            '.......d....d.......',
            '........d..d........',
            '.........kk.........',
            '........kqrk........',
            '.......kqrrrk.......',
            '......kqrrrrrk......',
            '.....kqrrrrrrrk.....',
            '....kqrrrrrrrrrk....',
            '...kqrrrrrrrrrrrk...',
            '..kqrrrrrrrrrrrrrk..',
            '.kRRRRRRRRRRRRRRRRk.',
            'kkkkkkkkkkkkkkkkkkkk',
            WALLS, WALLS, WALLS, WALLS, WALLS, WALLS,
            '..kabbbbbbbbbbbbbk..',
            '..kkkkkkkkkkkkkkkk..'
          ]
        }
      },
      light: {
        at: [18, 5],
        v: {
          off: ['....', '.mm.', '.mm.'],
          dim: ['....', '.wl.', '.ll.'],
          on:  ['.gg.', 'gwlg', 'gllg']
        }
      },
      eyes: {
        at: [15, 18],
        v: {
          open:   ['...', 'eee', 'eee', 'eee', '...'],
          blink:  ['...', '...', 'eee', '...', '...'],
          happy:  ['...', '.e.', 'e.e', '...', '...'],
          wide:   ['eee', 'eee', 'eee', 'eee', '...'],
          squint: ['...', 'e..', '.e.', 'e..', '...'],
          sleep:  ['...', '...', 'e.e', '.e.', '...']
        }
      },
      mouth: {
        at: [18, 22],
        v: {
          smile: ['e..e', '.ee.'],
          flat:  ['....', 'eeee'],
          open:  ['.ee.', '.ee.'],
          big:   ['eeee', '.xx.'],
          wavy:  ['e.e.', '.e.e']
        }
      }
    }
  };

  /* Gable 4: Cottage. The soft one: a rounded, mossy roof, droopy round
     eyes and pink cheeks. */
  var cottage = {
    id: 'cottage',
    name: 'Cottage',
    family: 'gable',
    blurb: 'Gable gone soft. A rounded, mossy roof instead of a sharp gable, round eyes and pink cheeks. The cuddliest version, and the furthest from a machine.',
    shadow: 12,
    palette: {
      k: '#75604f', a: '#fff1dc', b: '#dcc3a0', c: '#ffffff',
      r: '#8fd16a', R: '#5c9a45', q: '#c8f0a4', d: '#a89a8a', f: '#2a1f33',
      e: '#ffffff', l: '#ffd76a', g: '#b8902c', m: '#6a5a3a',
      w: '#ffffff', x: '#ff8fae', y: '#ffd76a'
    },
    parts: {
      legs: gable.parts.legs,
      body: {
        at: [14, 26],
        v: {
          base: [
            '..kkkkkkkk..',
            '.kcaaaaaabk.',
            'kcaakkkkaabk',
            'kcakglglkabk',
            'kcaklglgkabk',
            '.kaakkkkabk.',
            '..kkkkkkkk..'
          ]
        }
      },
      arm: gable.parts.arm,
      head: {
        at: [10, 8],
        v: {
          base: [
            '.............kkk....',
            '.............kdk....',
            '.......kkkkkkkdk....',
            '.....kkqqrrrrkkk....',
            '...kkqqrrrRrrrrkk...',
            '..kqqrrRrrrrrRrrrk..',
            '.kqrrrrrrrrRrrrrrrk.',
            'kqrrRrrrrrrrrrRrrrrk',
            'kRRRRRRRRRRRRRRRRRRk',
            'kkkkkkkkkkkkkkkkkkkk',
            WALLS, WALLS, WALLS, WALLS,
            '..kcfxffffffffxfbk..',
            WALLS,
            '..kabbbbbbbbbbbbbk..',
            '..kkkkkkkkkkkkkkkk..'
          ]
        }
      },
      light: {
        at: [22, 3],
        v: {
          off: ['.....', '..m..', '.mmm.', '..m..', '..d..'],
          dim: ['.....', '..l..', '.lwl.', '..l..', '..d..'],
          on:  ['.ggg.', 'gglgg', 'glwlg', 'gglgg', '.gdg.']
        }
      },
      eyes: {
        at: [15, 18],
        v: {
          open:   ['...', 'eee', 'eee', '.e.', '...'],
          blink:  ['...', '...', 'eee', '...', '...'],
          happy:  ['...', '.e.', 'e.e', '...', '...'],
          wide:   ['.e.', 'eee', 'eee', '.e.', '...'],
          squint: ['...', 'e..', '.e.', 'e..', '...'],
          sleep:  ['...', '...', 'e.e', '.e.', '...']
        }
      },
      mouth: {
        at: [18, 22],
        v: {
          smile: ['....', '.ee.'],
          flat:  ['....', '.ee.'],
          open:  ['.ee.', '.ee.'],
          big:   ['e..e', '.xx.'],
          wavy:  ['e.e.', '.e.e']
        }
      }
    }
  };

  gable.family = 'gable';
  var list = [gable, hut, aerial, cottage, tin, dot];
  var byId = {};
  list.forEach(function (c) { byId[c.id] = c; });

  /* The one line to change to swap which take the panel and board use.
     ?character=hut (or any other id) in the URL overrides it for a session. */
  var defaultId = 'dot';
  try {
    var q = /[?&]character=([a-z]+)/.exec(window.location.search);
    if (q && byId[q[1]]) defaultId = q[1];
  } catch (e) { /* no location: keep the default */ }

  H.characters = { list: list, byId: byId, defaultId: defaultId };
})(window.Homie = window.Homie || {});
