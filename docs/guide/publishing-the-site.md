# Publishing this site

For whoever maintains the repository. Everyone else can skip this page.

The public site is the `docs/` folder. It is plain files: no build step, no
framework, nothing loaded from anywhere else, and every address in it is
relative, so it works at `https://sjdodge123.github.io/homie/` or at any
other path.

## What is in `docs/`

| Path | What it is |
|---|---|
| `index.html` | The front page. It sells the vision: see "Two pages, two jobs" below. |
| `guide/index.html` | Shows the guide's pages inside the site: `guide/?p=hub` shows `guide/hub.md`. |
| `guide/*.md` | The guide itself, as Markdown, so GitHub shows it too. `guide/README.md` is its contents page, and the list of pages in the viewer is read from the links in it. `guide/status.md` is the one list of what works today. |
| `assets/site.css`, `assets/site.js`, `assets/guide.js` | The look, Homie on the page, and the small Markdown reader. |
| `assets/site-config.js` | **The repository's address.** See below. |
| `assets/homie/` | Copies of `ui/js/sprites.js` and `ui/js/characters.js`, so the site draws Homie with the project's own code. |
| `assets/img/` | Screenshots. |
| `.nojekyll` | Tells GitHub Pages to serve the files as they are. Without it GitHub would turn the Markdown into pages of its own and the viewer would find nothing to read. |

## Two pages, two jobs

The front page and the guide are written to different rules, on purpose.

- **The front page sells the vision.** It says what living with Homie is
  like and where Homie is going, without a caveat on every line. One rule
  holds it back: it does not state as a present fact that a particular
  unfinished thing works today. Things that are not finished go under
  "Where Homie is going", in the future tense. The page carries one quiet
  link to the list below.
- **The guide is the ground truth.** It says only what is really published
  and tested, and says plainly what is unproven.
  [What works today](status.md) is the single list. The README and the other
  guide pages point at it and do not keep lists of their own.

When something is proven, change its line in `guide/status.md`. When it is
finished, it can move out of "Where Homie is going" on the front page.

## Where the repository's address is written

The repository is `https://github.com/sjdodge123/homie`. If it ever moves,
three places name it:

| File | What it holds |
|---|---|
| `docs/assets/site-config.js` | `https://github.com/sjdodge123/homie`, from which every link to GitHub on the site is built. `branch` is `HEAD`, which GitHub reads as the default branch, so links to files keep working when the default branch is renamed. |
| `README.md` | `https://sjdodge123.github.io/homie/`, the site's own address, near the top. |
| `docs/guide/hub.md` | `https://github.com/sjdodge123/homie.git`, in the clone command. |

## Before turning it on

Two things GitHub's documentation says, as read in December 2026:

- **On GitHub Free the repository has to be public.** "If the account that
  owns the repository uses GitHub Free or GitHub Free for organizations, the
  repository must be public." So while the repository is private on a free
  plan, Pages cannot be turned on for it.
- **The site is public whatever the repository is.** "GitHub Pages sites are
  publicly available on the internet, even if the repository for the site is
  private (if your plan or organization allows it)." Everything in `docs/`
  will be readable by anyone.

Both are from GitHub's
[Creating a GitHub Pages site](https://docs.github.com/en/pages/getting-started-with-github-pages/creating-a-github-pages-site).

## Turning it on

Two ways. The first is the simplest. The second also puts the demo on the
site.

### The simple way: serve `docs/` from a branch

The `docs/` folder has to be on a branch on GitHub first. Pages can publish
from any branch, not only the default one: "The source branch can be any
branch in your repository." The folder can only be the root or `/docs`.

1. Commit `docs/` and `README.md` and push the branch that holds them.
   `main` is the natural one.
2. If the account is on GitHub Free, make the repository public, in the
   repository's **Settings**.
3. On GitHub, open the repository's **Settings**. In the "Code, planning,
   and automation" part of the sidebar, click **Pages**.
4. Under **Build and deployment**, under **Source**, select **Deploy from a
   branch**.
5. In the branch menu choose the branch from step 1. In the folder menu
   choose **/docs**. Click **Save**.
6. Wait a minute or two, then open `https://sjdodge123.github.io/homie/`.

Steps 3 to 5 are GitHub's own, from
[Configuring a publishing source](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site).

`docs/.nojekyll` is already where GitHub wants it: "in the root of your
publishing source", which is the `docs/` folder here.

The front page then tells people how to open the demo on their own machine,
because `ui/` is outside `docs/` and is not published.

### With the demo: build the site with a workflow

The demo is `ui/index.html`, which needs no hub. To offer it from the same
site without keeping a second copy of `ui/` in the repository, let a GitHub
Actions workflow put the two folders together at publishing time: `docs/`
becomes the site and `ui/` becomes its `demo/` folder. The workflow also
adds one line to the published copy of `assets/site-config.js`, saying the
demo is there, and the front page then shows an **Open the demo** button in
place of the instructions.

1. Create `.github/workflows/pages.yml` with this in it:

   ```yaml
   name: Publish the site
   on:
     push:
       branches: [main]   # the branch the site is published from
       paths: ["docs/**", "ui/**", ".github/workflows/pages.yml"]
     workflow_dispatch:
   permissions:
     contents: read
     pages: write
     id-token: write
   concurrency:
     group: pages
     cancel-in-progress: true
   jobs:
     publish:
       runs-on: ubuntu-latest
       environment:
         name: github-pages
         url: ${{ steps.deploy.outputs.page_url }}
       steps:
         - uses: actions/checkout@v4
         - name: Put the site and the demo together
           run: |
             mkdir _site
             cp -R docs/. _site/
             cp -R ui _site/demo
             # Development tools, the USB bench page among them, stay out.
             rm -rf _site/demo/dev
             # Tell the front page the demo is there.
             echo 'window.HOMIE_SITE.demo = true;' >> _site/assets/site-config.js
         - uses: actions/configure-pages@v5
         - uses: actions/upload-pages-artifact@v3
           with:
             path: _site
         - id: deploy
           uses: actions/deploy-pages@v4
   ```

2. On GitHub, open **Settings**, then **Pages**, and under **Build and
   deployment**, **Source**, select **GitHub Actions**. The same rule about
   public repositories on GitHub Free applies.
3. Push. The workflow runs on every change to `docs/` or `ui/` on the branch
   it names, and can be started by hand from the **Actions** tab once the
   workflow file is on the default branch.

The workflow deploys to an environment called `github-pages`, which GitHub
creates by itself. GitHub recommends a protection rule on it "so that only
the default branch can deploy to this environment". If a deployment from
another branch is refused, look at that environment's rules under
**Settings**, **Environments**.

The action versions above were current when this was written. Check for
newer ones.

Two things to keep in mind with this way:

- **The demo's desktop page now carries the real flasher.**
  `ui/desktop.html` loads `js/flasher.js`, so a copy of `ui/` published
  this way includes a page that can reach a Car Thing over USB, on a public
  https address. As the code reads, "Add a Car Thing" there stops at its
  second screen, because a published site has no panel software at the
  address a hub would serve it from, and nothing is installed without it.
  That has not been tried on a published copy. Decide before turning this
  workflow on whether the demo should include that page at all. Leaving
  `desktop.html` out of the copy is the simple way to be sure.
- The demo's pages ask for `/homie/health` to see whether a hub is serving
  them. On GitHub Pages that is one failed request in the browser's console,
  and the pages fall back to pretend music. That is expected.

This workflow has been checked by putting the two folders together by hand
and serving the result from a sub-path. It has not been run on GitHub.

## Keeping it true

- **Homie's drawing code.** After a change to `ui/js/sprites.js` or
  `ui/js/characters.js`, copy them again:

  ```bash
  cp ui/js/sprites.js ui/js/characters.js docs/assets/homie/
  ```

- **Screenshots.** They were taken from the pages running on pretend music
  (`?mock=1`), served from `ui/` by a plain file server, in a headless
  Chrome at each device's own size: 800 by 480 for the panel, 390 by 760 for
  the phone, 1280 by 720 for the board, 1280 by 760 for the desktop page.
  The pairing and update screens are `firmware/panel/connect.html` with
  made-up `bt.json` and `update.json` beside it. The Add a Car Thing picture
  is the first screen of the desktop page's flow, `desktop.html?mock=1&setup=1`,
  with no Car Thing plugged in. Retake them when a page changes its
  look. The front page uses the panel, phone, board, desktop, setup and
  update-ready pictures; the guide uses the pairing and the two update ones.
- **What works today.** `guide/status.md` is the only list. The README
  carries a few lines that sum it up, under "Where it stands": keep those in
  step. The front page does not repeat it.

## Copying the guide to a GitHub wiki

The pages in `docs/guide/` are written to be copied as they are.

1. Copy the `.md` files into the wiki's repository.
2. Rename `README.md` to `Home.md`.
3. In links between pages, drop the `.md`: `(hub.md)` becomes `(hub)`.
4. Links that begin `../../` point at files in the main repository. Change
   them to full addresses.
