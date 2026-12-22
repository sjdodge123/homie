/*
 * The one place the site learns where the repository lives.
 *
 * "repo" is the repository's address on GitHub. Links to GitHub on the site
 * are built from it. Set it to an address that still says OWNER/REPO and
 * every such link is hidden, so the site never shows one that goes nowhere.
 *
 * "branch" is used in links to files. HEAD means the repository's default
 * branch, whatever it is called, so it need not change when that does.
 *
 * "demo" says whether a copy of ui/ is published beside the site as demo/.
 * Leave it false here: the publishing workflow turns it on in the copy it
 * publishes (see docs/guide/publishing-the-site.md).
 */
window.HOMIE_SITE = {
  repo: 'https://github.com/sjdodge123/homie',
  branch: 'HEAD',
  demo: false
};
