# Threads Feed Blocker

A Manifest V3 Chrome extension that **hides the Threads timeline/feed** while
keeping the **composer fully functional** - so the only thing you can do on
`threads.com` is post. Post, don't scroll.

- **Hides:** the home feed (For You / Following), infinite scroll content.
- **Keeps working:** the compose button, the compose modal, posting, and the nav
  rail needed to reach the composer.
- **Toggle** on/off from the toolbar popup; state persists via `chrome.storage.sync`.

Works on both `threads.com` and `threads.net` (Meta migrated the web app to
`threads.com`; `threads.net` now redirects).

## Install (unpacked)

1. Open `chrome://extensions`.
2. Enable **Developer mode** (top-right).
3. Click **Load unpacked** and select this folder
   (`threads-feed-blocker/`, the one containing `manifest.json`).
4. Pin the extension and open `https://www.threads.com` to verify.

## How it works

CSS-driven hiding, JS-driven targeting (no build step, plain JS):

- `src/inject.css` hides anything tagged `[data-tfb-hidden="true"]`, injected at
  `document_start` so there's no flash of feed content. A global `.tfb-off` class
  on `<html>` flips the whole thing off instantly.
- `src/content.js` finds the feed container on feed routes by walking up from
  post permalinks (`a[href*="/post/"]`) to their common ancestor, then stamps the
  marker attribute on it. It re-runs on initial load, SPA route changes (it
  patches `history.pushState`/`replaceState` + listens for `popstate`), and a
  debounced `MutationObserver` (the feed mounts asynchronously). The composer
  (`[role="dialog"]`) is never hidden.
- `src/popup.js` just reads/writes `chrome.storage.sync`; the content script
  reacts via `chrome.storage.onChanged`.

## Options (popup)

- **Enabled** - master on/off.
- **Also hide Search** / **Also hide Activity** - default off (placeholders for
  now; see "Known limitations").

## Selectors / live-DOM verification

Threads ships an obfuscated, frequently-changing React DOM, so **no class names
are hardcoded**. If the feed stops hiding, the anchors in `src/content.js`
(documented at the top of the file, plan §9) probably drifted. To diagnose, on
the home feed open DevTools and check:

```js
document.querySelectorAll('a[href*="/post/"]').length   // large on feed, ~0 elsewhere
```

The console logs `feed container not found` (once per route) when it genuinely
can't locate the feed.

## Known limitations

- "Also hide Search/Activity" are stubs - the toggles persist but the content
  script doesn't act on them yet (the real nav anchors need live-DOM
  verification first).
- If Threads ships a layout experiment that restructures the feed, the
  ancestor-search heuristic may need tuning (`CONTAINER_FRACTION`, `FEED_ROUTES`).

## Privacy

Collects and transmits **nothing**. All state lives on-device in
`chrome.storage.sync`. The only permissions are `storage` and host access to
`threads.com` / `threads.net` (required to run the content script there).

## Project layout

```
threads-feed-blocker/
  manifest.json
  src/
    content.js     # targeting + route/observer logic
    inject.css     # hiding rules keyed off the marker attribute
    popup.html
    popup.js       # toggle UI, reads/writes chrome.storage
  icons/
    16.png 48.png 128.png
```
