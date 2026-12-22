/*
 * Shows the guide's Markdown pages inside the site.
 *
 * The pages in docs/guide/ are plain Markdown so that GitHub shows them as
 * they are and they can be copied to a wiki. This file turns one into HTML in
 * the browser: guide/index.html?p=hub shows guide/hub.md. It understands the
 * Markdown those pages use and no more: headings, paragraphs, lists with
 * blocks inside them, fenced code, quotes, tables, rules, links, pictures,
 * bold, italics and code. Nothing is loaded from anywhere else.
 *
 * The list of pages on the left is read from README.md, the guide's own
 * contents page, so a new page only has to be added there.
 */
(function () {
  'use strict';
  var out = document.getElementById('doc');
  var nav = document.getElementById('guide-pages');
  if (!out) return;
  var siteInfo = window.HomieSite || { repo: '', fileUrl: function () { return ''; } };

  var asked = /[?&]p=([A-Za-z0-9-]+)/.exec(location.search);
  var page = asked ? asked[1] : 'README';

  function esc(s) { return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }

  function slug(text) {
    return text.toLowerCase().replace(/<[^>]+>/g, '').replace(/&[a-z]+;/g, '').replace(/[^a-z0-9 _-]/g, '').trim().replace(/ /g, '-');
  }

  // ---- Where a link in a page should go on the site -----------------------
  // Another guide page: the viewer's own address. A file elsewhere in the
  // repository (../../hub/compose.yaml): the repository on GitHub when the
  // site knows where that is, otherwise no link at all.
  function href(url) {
    if (/^(https?:|mailto:|#)/.test(url)) return { href: url, external: /^https?:/.test(url) };
    var m = /^(?:\.\/)?([A-Za-z0-9-]+)\.md(#.*)?$/.exec(url);
    if (m) return { href: '?p=' + m[1] + (m[2] || '') };
    if (/^\.\.\/\.\.\//.test(url)) {
      var path = url.replace(/^\.\.\/\.\.\//, '');
      var at = siteInfo.fileUrl(path.replace(/#.*$/, ''));
      return at ? { href: at + (/#/.test(path) ? path.replace(/^[^#]*/, '') : ''), external: true } : { outside: path };
    }
    return { href: url };
  }

  // ---- Inline ---------------------------------------------------------------
  function inline(text) {
    var codes = [];
    text = text.replace(/`([^`]+)`/g, function (_, c) { codes.push('<code>' + esc(c) + '</code>'); return '\u0000' + (codes.length - 1) + '\u0000'; });
    text = esc(text);
    text = text.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, function (_, alt, src) { return '<img src="' + src + '" alt="' + alt + '" loading="lazy">'; });
    text = text.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, function (_, label, url) {
      var to = href(url.replace(/&amp;/g, '&'));
      if (to.outside) return '<span class="outside" title="In the repository: ' + esc(to.outside) + '">' + label + '</span>';
      return '<a href="' + esc(to.href) + '"' + (to.external ? ' rel="noopener"' : '') + '>' + label + '</a>';
    });
    text = text.replace(/&lt;(https?:\/\/[^\s&]+)&gt;/g, '<a href="$1" rel="noopener">$1</a>');
    text = text.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    text = text.replace(/(^|[\s(])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>');
    return text.replace(/\u0000(\d+)\u0000/g, function (_, i) { return codes[+i]; });
  }

  // ---- Blocks ---------------------------------------------------------------
  var LIST = /^(\s*)([-*]|\d+\.)\s+(.*)$/;

  function blocks(lines) {
    var html = '', i = 0, m;
    function cells(row) { return row.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(function (c) { return c.trim(); }); }

    while (i < lines.length) {
      var line = lines[i];
      if (!line.trim()) { i++; continue; }

      // Fenced code.
      if ((m = /^```\s*(\S*)\s*$/.exec(line))) {
        var code = [];
        i++;
        while (i < lines.length && !/^```\s*$/.test(lines[i])) code.push(lines[i++]);
        i++;
        html += '<pre><code>' + esc(code.join('\n')) + '</code></pre>';
        continue;
      }
      // Heading.
      if ((m = /^(#{1,4})\s+(.*?)\s*#*$/.exec(line))) {
        var inner = inline(m[2]);
        html += '<h' + m[1].length + ' id="' + slug(inner) + '">' + inner + '</h' + m[1].length + '>';
        i++;
        continue;
      }
      // Rule.
      if (/^(-{3,}|\*{3,})\s*$/.test(line)) { html += '<hr>'; i++; continue; }
      // Quote.
      if (/^>/.test(line)) {
        var quoted = [];
        while (i < lines.length && /^>/.test(lines[i])) quoted.push(lines[i++].replace(/^>\s?/, ''));
        html += '<blockquote>' + blocks(quoted) + '</blockquote>';
        continue;
      }
      // Table: a row, then a row of dashes.
      if (/^\s*\|/.test(line) && i + 1 < lines.length && /^\s*\|?[\s:|-]+\|[\s:|-]*$/.test(lines[i + 1])) {
        var head = cells(line);
        i += 2;
        html += '<div class="table"><table><thead><tr>' + head.map(function (c) { return '<th>' + inline(c) + '</th>'; }).join('') + '</tr></thead><tbody>';
        while (i < lines.length && /^\s*\|/.test(lines[i])) {
          html += '<tr>' + cells(lines[i++]).map(function (c) { return '<td>' + inline(c) + '</td>'; }).join('') + '</tr>';
        }
        html += '</tbody></table></div>';
        continue;
      }
      // List. An item owns the lines indented under it, blank lines included.
      if ((m = LIST.exec(line)) && !m[1]) {
        var ordered = /\d/.test(m[2]);
        html += ordered ? '<ol>' : '<ul>';
        while (i < lines.length && (m = LIST.exec(lines[i])) && !m[1] && /\d/.test(m[2]) === ordered) {
          var indent = m[2].length + 1;
          var item = [m[3]];
          i++;
          while (i < lines.length) {
            if (!lines[i].trim()) {
              // A blank line stays in the item only if what follows is indented.
              var next = i + 1;
              while (next < lines.length && !lines[next].trim()) next++;
              if (next < lines.length && /^\s{2,}\S/.test(lines[next])) { item.push(''); i++; continue; }
              break;
            }
            if (/^\s{2,}\S/.test(lines[i])) { item.push(lines[i].slice(Math.min(indent, lines[i].search(/\S/)))); i++; continue; }
            if (LIST.test(lines[i]) || /^(#|```|>|\s*\|)/.test(lines[i])) break;
            item.push(lines[i]);   // a paragraph carried on without indenting
            i++;
          }
          var body = blocks(item);
          // One plain paragraph reads better without its own <p>.
          if (/^<p>[\s\S]*<\/p>$/.test(body) && body.indexOf('<p>', 3) < 0) body = body.slice(3, -4);
          html += '<li>' + body + '</li>';
          while (i < lines.length && !lines[i].trim()) i++;
        }
        html += ordered ? '</ol>' : '</ul>';
        continue;
      }
      // Paragraph.
      var para = [];
      while (i < lines.length && lines[i].trim() && !/^(#{1,4}\s|```|>|\s*\||(-{3,}|\*{3,})\s*$)/.test(lines[i]) && !(LIST.test(lines[i]) && para.length && !/^\s/.test(lines[i]))) {
        para.push(lines[i].trim());
        i++;
      }
      if (!para.length) { para.push(lines[i].trim()); i++; }
      html += '<p>' + inline(para.join(' ')) + '</p>';
    }
    return html;
  }

  function render(markdown) { return blocks(markdown.replace(/\r\n?/g, '\n').split('\n')); }

  // ---- Fetching and showing ------------------------------------------------
  function get(name) {
    return fetch(name + '.md', { cache: 'no-cache' }).then(function (res) {
      if (!res.ok) throw new Error(String(res.status));
      return res.text();
    });
  }

  function pagesFrom(contents) {
    var found = [{ id: 'README', title: 'Start here' }], seen = { README: true }, m;
    var re = /\[([^\]]+)\]\((?:\.\/)?([A-Za-z0-9-]+)\.md\)/g;
    while ((m = re.exec(contents))) {
      if (!seen[m[2]]) { seen[m[2]] = true; found.push({ id: m[2], title: m[1] }); }
    }
    return found;
  }

  function showNav(pages) {
    if (!nav) return;
    nav.innerHTML = pages.map(function (p) {
      return '<li><a href="?p=' + p.id + '"' + (p.id === page ? ' aria-current="page"' : '') + '>' + esc(p.title) + '</a></li>';
    }).join('');
  }

  function showFoot(pages) {
    var at = -1;
    pages.forEach(function (p, i) { if (p.id === page) at = i; });
    if (at < 0) return '';
    var prev = pages[at - 1], next = pages[at + 1];
    return '<div class="doc-foot"><span>' + (prev ? '&larr; <a href="?p=' + prev.id + '">' + esc(prev.title) + '</a>' : '') + '</span><span>' +
      (next ? '<a href="?p=' + next.id + '">' + esc(next.title) + '</a> &rarr;' : '') + '</span></div>';
  }

  function failed() {
    out.innerHTML = '<h1>That page could not be opened</h1><p>The guide is a set of Markdown files beside this page. ' +
      'They can only be fetched when the site is served over http or https, not opened from a file. ' +
      '<a href="?p=README">Back to the start of the guide</a>, or open <a href="' + esc(page) + '.md">' + esc(page) + '.md</a> as it is.</p>';
  }

  var contents = get('README');
  var wanted = page === 'README' ? contents : get(page);
  Promise.all([contents.catch(function () { return ''; }), wanted]).then(function (got) {
    var pages = pagesFrom(got[0]);
    showNav(pages);
    out.innerHTML = render(got[1]) + showFoot(pages);
    var title = out.querySelector('h1');
    if (title) document.title = title.textContent + ' · Homie guide';
    if (location.hash.length > 1) {
      var to = document.getElementById(decodeURIComponent(location.hash.slice(1)));
      if (to) to.scrollIntoView();
    }
  }).catch(failed);
})();
