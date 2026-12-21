/*
 * Which dance goes with which music.
 *
 * The hub passes on whatever genre text it has for the song (state.track
 * .genres: a list of free-text strings, often empty). This file turns that
 * into one of a few dance styles. The hub never sends a style; the screens
 * work it out, and because they all see the same genres they all pick the
 * same one.
 *
 * Genre text from streaming services is uneven: often missing for the track,
 * sometimes only known for the artist, and free-form when it is there
 * ("indie rock", "trap", "deep house"). So this matches on keywords, maps
 * many genre strings onto few styles, and falls back to the default when
 * nothing is known or nothing matches. There is no error case.
 *
 * To change what a genre dances like, edit DANCE_STYLES: move a word, add a
 * word, or add a row (with an animation of the same name in sprites.js).
 *
 * How matching works:
 *   - genres are tried in the order given, so put the most specific first
 *   - for each one, the styles are tried from the top of the table down
 *   - a word matches only as a whole word or phrase: "house" matches
 *     "deep house" but not "household"; "hip hop", "hip-hop" and "hiphop"
 *     are all written out because they are different words
 *   - the first hit wins; no hit at all gives the default style
 */
(function (H) {
  'use strict';

  var DANCE_STYLES = [
    // Occasions first: "christmas jazz" should be festive, "kids pop" kids.
    { id: 'festive', label: 'Festive', anim: 'danceFestive',
      words: ['christmas', 'xmas', 'holiday', 'holidays', 'carol', 'carols', 'festive', 'yule', 'hanukkah', 'winter songs'] },
    { id: 'kids', label: 'Kids', anim: 'danceKids',
      words: ['kids', 'kid', 'children', 'childrens', 'child', 'nursery', 'nursery rhymes', 'toddler', 'preschool', 'sing along', 'singalong', 'family', 'cartoon'] },

    { id: 'rock', label: 'Rock and metal', anim: 'danceRock',
      words: ['rock', 'metal', 'punk', 'grunge', 'hardcore', 'emo', 'thrash', 'metalcore', 'hard rock', 'alt rock', 'garage rock', 'shoegaze'] },
    { id: 'hiphop', label: 'Hip-hop and R&B', anim: 'danceHipHop',
      words: ['hip hop', 'hiphop', 'rap', 'trap', 'drill', 'grime', 'r&b', 'rnb', 'r and b', 'boom bap', 'crunk'] },
    { id: 'electronic', label: 'Electronic and dance', anim: 'danceElectro',
      words: ['electronic', 'electronica', 'electro', 'edm', 'house', 'techno', 'trance', 'dubstep', 'drum and bass', 'dnb', 'd&b', 'jungle', 'garage', 'rave', 'club', 'dance', 'disco', 'synth', 'synthwave', 'synthpop', 'electropop', 'hyperpop', 'breakbeat', 'big beat'] },
    { id: 'jazz', label: 'Jazz and blues', anim: 'danceJazz',
      words: ['jazz', 'blues', 'swing', 'bebop', 'bossa', 'bossa nova', 'soul', 'funk', 'motown', 'lounge', 'big band', 'ragtime', 'gospel'] },
    { id: 'chill', label: 'Chill and ambient', anim: 'danceChill',
      words: ['chill', 'chillout', 'chillhop', 'ambient', 'lo fi', 'lofi', 'downtempo', 'new age', 'meditation', 'sleep', 'relax', 'relaxing', 'study', 'lullaby', 'lullabies', 'drone', 'spa'] },
    { id: 'classical', label: 'Classical', anim: 'danceClassical',
      words: ['classical', 'orchestra', 'orchestral', 'symphony', 'symphonic', 'opera', 'baroque', 'chamber', 'choral', 'concerto', 'sonata', 'piano', 'strings', 'soundtrack', 'score', 'romantic era'] },
    { id: 'country', label: 'Country and folk', anim: 'danceCountry',
      words: ['country', 'folk', 'bluegrass', 'americana', 'acoustic', 'singer songwriter', 'celtic', 'western', 'honky tonk', 'roots', 'sea shanty', 'shanty'] },

    // The default. Its words are only here to document what lands on it;
    // anything unmatched lands on it too.
    { id: 'pop', label: 'Pop', anim: 'dance',
      words: ['pop', 'indie', 'latin', 'reggae', 'reggaeton', 'afrobeats', 'k pop', 'j pop', 'world', 'top 40', 'charts'] }
  ];
  var DEFAULT_STYLE = DANCE_STYLES[DANCE_STYLES.length - 1];

  /* Lower case, punctuation to spaces ("Hip-Hop/Rap" -> " hip hop rap "),
     keeping & so "r&b" survives. Padded so whole words can be found. */
  function tidy(text) {
    return ' ' + String(text == null ? '' : text).toLowerCase().replace(/[^a-z0-9&]+/g, ' ').trim() + ' ';
  }
  var prepared = DANCE_STYLES.map(function (style) {
    return style.words.map(tidy);
  });

  /*
   * danceStyleFor(genres) -> { id, label, anim, matched }
   * genres may be a list of strings, one string, null or missing.
   * matched is the genre text that decided it, or null for the fallback.
   */
  H.danceStyleFor = function (genres) {
    var list = Array.isArray(genres) ? genres : (genres ? [genres] : []);
    for (var g = 0; g < list.length; g++) {
      var text = tidy(list[g]);
      if (text.length < 3) continue;
      for (var s = 0; s < DANCE_STYLES.length; s++) {
        for (var w = 0; w < prepared[s].length; w++) {
          if (text.indexOf(prepared[s][w]) >= 0) {
            var hit = DANCE_STYLES[s];
            return { id: hit.id, label: hit.label, anim: hit.anim, matched: String(list[g]) };
          }
        }
      }
    }
    return { id: DEFAULT_STYLE.id, label: DEFAULT_STYLE.label, anim: DEFAULT_STYLE.anim, matched: null };
  };

  H.DANCE_STYLES = DANCE_STYLES;
})(window.Homie = window.Homie || {});
