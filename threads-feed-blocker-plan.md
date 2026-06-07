# Implementation Plan — Threads Feed Blocker (Chrome Extension)

> Hand this file to Claude Code as the spec. Build the MVP first (no build step,
> plain JS), get it loading unpacked, confirm it works against the live DOM, then
> iterate on options and optionally migrate to TypeScript.

## 1. Goal

A Manifest V3 Chrome extension that **hides the Threads timeline/feed** while
keeping the **composer fully functional**, so the only thing you can do on
`threads.com` is post.

- Hide: the home feed (both "For You" and "Following"), infinite scroll content.
- Keep working: the compose button, the compose modal, posting, and the page
  chrome (nav rail) needed to reach the composer.
- Toggle on/off from the toolbar popup, persisted across sessions.

Non-goals for v1: blocking notifications/profiles/search (make these optional
toggles, default off), mobile app (extension is web-only), Firefox (can port
later via the same MV3 code).

## 2. Constraints & realities to design around

- **Domains:** Meta migrated the web app from `threads.net` to `threads.com`
  (threads.net now redirects). Cover **both** in `host_permissions` and
  `content_scripts.matches`.
- **SPA:** Threads is a React single-page app with client-side routing. A
  content script that runs once on load will NOT re-fire on in-app navigation.
  You must react to route changes (patch `history.pushState`/`replaceState`,
  listen for `popstate`) and to DOM mutations.
- **Obfuscated DOM:** class names are hashed and change frequently. **Do not
  hardcode class names.** Anchor on stable, semantic signals instead:
  - Post permalinks follow the pattern `a[href*="/post/"]` (e.g.
    `/@user/post/abc123`). This is the most stable way to locate feed items.
  - The composer opens as a `[role="dialog"]` overlay — never hide dialogs.
  - Route is derived from `location.pathname` (`/` = home feed).
- **Infinite scroll:** if you hide individual posts, the virtualized list keeps
  injecting new ones forever. Prefer hiding the **feed container** (the common
  ancestor of the post anchors), not each post.
- **A/B variants & dark mode:** Meta ships layout experiments. Keep selectors
  defensive and assume any single heuristic can fail; log clearly when the feed
  container can't be found so it's easy to debug.

## 3. Recommended approach

CSS-driven hiding, JS-driven targeting:

1. At `document_start`, inject a `<style>` that hides anything tagged with a
   marker attribute (`[data-tfb-hidden="true"]`). CSS applies instantly and
   avoids layout thrash / flicker.
2. A content script identifies the feed container on feed routes and sets the
   marker attribute on it. On non-feed routes it clears the marker.
3. Re-run the targeting logic on: initial load, route change, and a debounced
   `MutationObserver` (the feed mounts asynchronously after first paint).
4. Optionally replace the hidden feed area with a small "focus mode" placeholder
   so the page reads intentionally blank rather than broken.
5. Read enabled/options state from `chrome.storage.sync`; popup writes to it and
   messages active tabs to re-apply.

Why a marker attribute instead of `display:none` directly in JS: it keeps the
"what to hide" decision in JS (resilient, testable) and the "how to hide it" in
CSS (instant, override-resistant, easy to flip via a single `:root` class for
the global on/off toggle).

## 4. Project structure (MVP, no build step)

```
threads-feed-blocker/
  manifest.json
  src/
    content.js        # targeting + route/observer logic
    inject.css        # hiding rules keyed off marker attribute
    popup.html
    popup.js          # toggle + options UI, writes chrome.storage
  icons/
    16.png 48.png 128.png
  README.md
```

Load via `chrome://extensions` → Developer mode → Load unpacked.

## 5. manifest.json (starting point)

```json
{
  "manifest_version": 3,
  "name": "Threads Feed Blocker",
  "version": "0.1.0",
  "description": "Hide the Threads feed, keep only the composer. Post, don't scroll.",
  "permissions": ["storage"],
  "host_permissions": [
    "*://*.threads.com/*",
    "*://*.threads.net/*"
  ],
  "action": { "default_popup": "src/popup.html" },
  "content_scripts": [
    {
      "matches": ["*://*.threads.com/*", "*://*.threads.net/*"],
      "run_at": "document_start",
      "css": ["src/inject.css"],
      "js": ["src/content.js"]
    }
  ]
}
```

## 6. inject.css

```css
/* Global kill-switch: when the extension is OFF we add .tfb-off to <html>
   and these rules no-op. Default (no class) = ON. */
html:not(.tfb-off) [data-tfb-hidden="true"] {
  display: none !important;
}

/* Optional focus placeholder injected by content.js */
.tfb-placeholder {
  max-width: 540px;
  margin: 48px auto;
  padding: 24px;
  text-align: center;
  opacity: 0.6;
  font-size: 15px;
}
```

## 7. content.js — required behavior

Implement these pieces. Selector specifics MUST be verified against the live DOM
(see §9) — treat the snippets as the skeleton, not final.

```js
const FEED_ROUTES = new Set(["/"]); // extend if "following" is a distinct path
let settings = { enabled: true, hideSearch: false, hideActivity: false };

function isFeedRoute() {
  return FEED_ROUTES.has(location.pathname);
}

// Find the feed container by walking up from post permalinks to their common
// scrolling ancestor. Returns null if not found (log it).
function findFeedContainer() {
  const postLinks = document.querySelectorAll('a[href*="/post/"]');
  if (postLinks.length < 3) return null; // not enough signal yet
  // Heuristic: nearest ancestor that contains many of these links.
  // Walk up from the first link until the ancestor holds >= N post links,
  // then hide that ancestor. Verify against live DOM and tune N.
  // TODO: implement ancestor-search; guard against grabbing the whole <body>.
  return null;
}

function apply() {
  // Never touch the composer dialog.
  const onFeed = isFeedRoute() && settings.enabled;

  // Clear previous marks first (route may have changed).
  document.querySelectorAll('[data-tfb-hidden="true"]').forEach((el) => {
    el.removeAttribute("data-tfb-hidden");
  });

  if (!onFeed) return;

  const feed = findFeedContainer();
  if (feed && !feed.querySelector('[role="dialog"]')) {
    feed.setAttribute("data-tfb-hidden", "true");
    // optional: insert .tfb-placeholder sibling once.
  }
  // Optional: hide search/activity nav targets per settings.
}

// --- Route awareness for the SPA ---
function hookHistory() {
  const fire = () => window.dispatchEvent(new Event("tfb:locationchange"));
  for (const m of ["pushState", "replaceState"]) {
    const orig = history[m];
    history[m] = function (...args) {
      const r = orig.apply(this, args);
      fire();
      return r;
    };
  }
  window.addEventListener("popstate", fire);
  window.addEventListener("tfb:locationchange", apply);
}

// --- React to async feed mount ---
function observe() {
  let queued = false;
  const obs = new MutationObserver(() => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; apply(); });
  });
  obs.observe(document.documentElement, { childList: true, subtree: true });
}

// --- Global on/off via <html> class so CSS flips instantly ---
function syncEnabledClass() {
  document.documentElement.classList.toggle("tfb-off", !settings.enabled);
}

chrome.storage.sync.get(settings, (saved) => {
  settings = { ...settings, ...saved };
  syncEnabledClass();
  hookHistory();
  observe();
  apply();
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "sync") return;
  for (const k in changes) settings[k] = changes[k].newValue;
  syncEnabledClass();
  apply();
});
```

## 8. popup.html / popup.js

Minimal UI:
- Master toggle: **Enabled** (writes `enabled` to `chrome.storage.sync`).
- Optional checkboxes (default off): **Also hide Search**, **Also hide Activity**.
- A one-line status ("Feed hidden — composer still works").

`popup.js` just reads/writes `chrome.storage.sync`; the content script reacts via
`chrome.storage.onChanged`, so the popup needs no direct messaging. Keep it tiny.

## 9. DOM verification step (do this FIRST, before trusting §7)

Before writing `findFeedContainer`, open `threads.com`, log in, and in DevTools:

1. Confirm `document.querySelectorAll('a[href*="/post/"]').length` is large on
   the home feed and ~0 on the composer/profile-only views.
2. From one post link, walk `el.closest`/`parentElement` upward and find the
   first ancestor that contains most post links but NOT the nav rail or the
   compose trigger. That ancestor is the hide target. Note any stable attribute
   on it (e.g. `role`, `data-*`) — prefer attribute-based selection if one exists.
3. Open the composer; confirm it mounts as `[role="dialog"]` (or note the real
   wrapper) so the hide logic can explicitly exclude it.
4. Verify the inline "What's new?" composer trigger at the top of the feed is
   OUTSIDE the chosen hide container (so it survives). If it's inside, either
   raise the hide target to a child element, or whitelist that subtree.
5. Repeat on the "Following" view — confirm whether it's the same `/` route with
   a toggled tab or a distinct pathname; extend `FEED_ROUTES` accordingly.

Encode whatever you confirm as comments in `content.js` so future selector drift
is easy to re-diagnose.

## 10. Testing checklist

- [ ] Home feed hidden on load (no flash of posts — `document_start` + CSS).
- [ ] Compose button opens modal; typing + posting works end to end.
- [ ] Inline "What's new?" trigger still present and functional.
- [ ] Navigate away (profile/search) and back to home — feed re-hides correctly.
- [ ] Scrolling does not resurrect the feed (container-level hide, not per-post).
- [ ] Toggle OFF in popup → feed reappears instantly without reload.
- [ ] Toggle ON → feed hides again.
- [ ] Works in dark and light mode.
- [ ] No console errors; "feed container not found" logs only when genuinely absent.
- [ ] Survives a hard refresh and a fresh login.

## 11. Stretch / nice-to-haves (after MVP)

- Daily post counter in the placeholder ("3 posts today, 0 minutes scrolled").
- Keyboard shortcut to temporarily reveal the feed (commands API).
- Replace feed with a rotating writing prompt to nudge posting.
- "Following only" mode instead of full hide, for a softer version.
- Per-route config UI.

## 12. Packaging & publishing

- Add 16/48/128 icons and a short README/GIF.
- For the Web Store: justify `storage` + host permissions in the listing
  (privacy: the extension reads/writes nothing off-device; state lives in
  `chrome.storage.sync`). State plainly that it collects no data.
- Consider shipping it open-source first (matches your other releases); the
  whole thing is a few hundred lines.

## 13. Optional TypeScript migration (post-MVP)

Once the JS MVP works, migrate with Vite + `@crxjs/vite-plugin` (or esbuild):
move `content.js`/`popup.js` to `.ts`, add a `tsconfig`, type the settings
object and `chrome` APIs via `@types/chrome`. No behavior change — just types and
a build step. Skip this until the selector logic is proven against the live DOM,
since the hard part is the DOM, not the tooling.
