# WW crop tracker

Tracks the crop of a Travian: Legends **Wonder of the World** village from pasted marketplace
pages. One static web page: no server, no login, free to host on GitHub Pages.

- **Granary over time:** a graph from the paste onwards: the upkeep burns crop, every delivery
  on its way (each run of 2× / 3× merchants too) lifts it, capped at the granary. When it runs
  empty (troops starve) and when it's full (and how much won't fit).
- **Crop per hour:** from the crop tooltip on the paste, or typed in by hand (e.g. `-108378`).
- **Who's sending:** per player, the crop still on its way, deliveries, villages, next arrival.
- **Sent so far:** every saved paste records its deliveries (each once, however many pastes
  show it); per player the crop that landed in the last 24 h, 7 days and in all. Kept until
  you press **Clear history**.
- **Several WWs:** each paste goes to the WW at its coordinates.
- **Sharing:** **Copy share link** puts the data in the link itself (after `#`, never sent to a
  server); post it in Discord and leaders see the same graph. Too long for a Discord message
  (many WWs)? **Download share file** and post the file instead.

## Using it

1. In Travian, open the WW village's **Marketplace → Send resources**.
2. Hold the mouse on the **crop** in the top bar, so its tooltip ("Empty in …") is copied too.
3. Press **Ctrl+A**, **Ctrl+C**, paste into the page and press **Save**.

Paste again every few hours: deliveries sent after a paste aren't known until the next one,
and landed deliveries drop off the game's list, so the history only has what a paste saw.

Everything is stored in your browser (localStorage). Clearing the browser's site data, or
another browser / device, starts empty.

## Hosting on GitHub Pages (free)

1. Publish this folder as a GitHub repository. GitHub Desktop: **File → Add local repository**
   → pick this folder → **Publish repository** (untick "Keep this code private": free Pages
   needs a public repository).
2. On github.com: the repository → **Settings → Pages** → **Source: Deploy from a branch**,
   branch **main**, folder **/ (root)** → **Save**.
3. After a minute the page is at `https://<your-github-name>.github.io/ww-crop-tracker/`.

Updates: commit and push; Pages republishes by itself.

The code is public, but your data isn't: it stays in each browser, and share links only travel
where you post them.

## Development

No build step and no dependencies: `index.html` loads `src/app.js` as an ES module.

- Tests (Node 20+): `npm test`, or `node --test "test/*.test.js"`.
- Try it locally: `python -m http.server` in this folder, then open http://localhost:8000
  (ES modules don't load from `file://`).

`src/parse.js` reads the marketplace page (ported from the Travian Settling Manager's
`market.rs`); `src/model.js` has the calculations; `src/app.js` the page.
