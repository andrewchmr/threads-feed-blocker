/* Threads Feed Blocker - content script.
 *
 * Runs at document_start on threads.com / threads.net. Decides WHAT to hide and
 * stamps [data-tfb-hidden="true"] on it; inject.css does the hiding. See plan
 * §3 and §7.
 *
 * Threads is an obfuscated React SPA, so we never hardcode class names. We anchor
 * on stable, semantic signals:
 *   - feed posts always carry a permalink:  a[href*="/post/"]
 *   - the composer mounts as:               [role="dialog"]
 *   - the current route is:                 location.pathname  ("/" = home feed)
 *
 * LIVE-DOM VERIFICATION (plan §9) - confirm these against the real site and
 * update the constants below if they drift:
 *   1. document.querySelectorAll('a[href*="/post/"]').length is large on the
 *      home feed, ~0 on composer/profile-only views.
 *   2. The common ancestor of those links is the scrolling feed list, and it does
 *      NOT contain the nav rail or the global compose button.
 *   3. The composer opens as [role="dialog"].
 *   4. Whether "Following" is the same "/" route (a tab) or a distinct pathname.
 */

const POST_LINK_SELECTOR = 'a[href*="/post/"]';
const HIDDEN_ATTR = "data-tfb-hidden";

// Routes whose main column is the feed we want to hide. Extend if "Following"
// turns out to be a distinct pathname (see verification step 4).
const FEED_ROUTES = new Set(["/"]);

// Minimum post links before we trust the page enough to act. Below this the feed
// probably hasn't mounted yet; the MutationObserver will call us again.
const MIN_POST_LINKS = 3;

// A container must hold at least this FRACTION of all post links to count as the
// feed (defends against an outlier post link in a sidebar/suggestion widget).
const CONTAINER_FRACTION = 0.6;

let settings = { enabled: true, hideSearch: false, hideActivity: false };

// Throttle the "feed container not found" log to once per route so genuine
// failures are visible but we don't spam the console on every mutation.
let lastNotFoundLoggedPath = null;

function isFeedRoute() {
  return FEED_ROUTES.has(location.pathname);
}

/* Find the feed container by walking up from a post permalink to the first
 * ancestor that holds most of the post links. Takes the precomputed post-link
 * list (apply() queries it once) and assumes it has at least MIN_POST_LINKS
 * entries. Returns null - and the caller logs - when there's no confident, safe
 * target. */
function findFeedContainer(postLinks) {
  const threshold = Math.max(
    MIN_POST_LINKS,
    Math.ceil(postLinks.length * CONTAINER_FRACTION)
  );

  // Walking up from a single post link, the count of post links an ancestor holds
  // is monotonically non-decreasing, so the FIRST ancestor to reach `threshold`
  // is the tightest container holding most of the feed - that's our hide target.
  // Counting membership with contains() avoids re-running the expensive
  // substring-matching post-link query over each ancestor's whole subtree.
  let el = postLinks[0].parentElement;
  while (el && el !== document.body && el !== document.documentElement) {
    let count = 0;
    for (const link of postLinks) {
      if (el.contains(link)) count++;
    }
    if (count >= threshold) {
      // Never hide the composer: if the modal mounted inside this subtree, bail
      // and let the next tick (after the dialog closes) try again.
      if (el.querySelector('[role="dialog"]')) return null;
      return el;
    }
    el = el.parentElement;
  }

  // Reached <body> without a tight container - refuse rather than nuke the page.
  return null;
}

/* Build the placeholder's feather icon with SVG DOM (no innerHTML). currentColor
 * + the glow in inject.css make it adapt to light/dark and "shine". */
const SVG_NS = "http://www.w3.org/2000/svg";
function buildIcon() {
  const svg = document.createElementNS(SVG_NS, "svg");
  for (const [k, v] of Object.entries({
    class: "tfb-icon",
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    "stroke-width": "1.6",
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
    "aria-hidden": "true",
  })) {
    svg.setAttribute(k, v);
  }
  const parts = [
    ["path", { d: "M20.24 12.24a6 6 0 0 0-8.49-8.49L5 10.5V19h8.5z" }],
    ["line", { x1: "16", y1: "8", x2: "2", y2: "22" }],
    ["line", { x1: "17.5", y1: "15", x2: "9", y2: "15" }],
  ];
  for (const [tag, attrs] of parts) {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    svg.appendChild(node);
  }
  return svg;
}

/* Insert a small "focus mode" placeholder where the feed used to be, once. */
function insertPlaceholder(feed) {
  if (document.querySelector(".tfb-placeholder")) return;
  const note = document.createElement("div");
  note.className = "tfb-placeholder";

  const iconWrap = document.createElement("span");
  iconWrap.className = "tfb-iconwrap";
  iconWrap.appendChild(buildIcon());
  note.appendChild(iconWrap);

  const title = document.createElement("strong");
  title.textContent = "Feed hidden";
  note.appendChild(title);

  const sub = document.createElement("span");
  sub.className = "tfb-sub";
  sub.textContent = "No feed to scroll. Post what's on your mind.";
  note.appendChild(sub);

  feed.parentElement?.insertBefore(note, feed);
}

function removePlaceholder() {
  document.querySelector(".tfb-placeholder")?.remove();
}

/* The single source of truth for current page state. Idempotent: in the steady
 * state it makes no DOM mutations, so it won't feed the MutationObserver a loop.
 * (Clearing/setting the marker attribute is not a childList mutation; placeholder
 * insertion is guarded to happen at most once.) */
function apply() {
  const onFeed = isFeedRoute() && settings.enabled;

  // Clear previous marks first - the route may have changed since last run.
  document
    .querySelectorAll(`[${HIDDEN_ATTR}="true"]`)
    .forEach((el) => el.removeAttribute(HIDDEN_ATTR));

  if (!onFeed) {
    removePlaceholder();
    return;
  }

  // Query post links once per call; reuse for both the search and the log guard.
  const postLinks = document.querySelectorAll(POST_LINK_SELECTOR);
  const feed =
    postLinks.length >= MIN_POST_LINKS ? findFeedContainer(postLinks) : null;
  if (!feed) {
    // Only log a real miss: on a feed route, with enough post links present.
    if (
      postLinks.length >= MIN_POST_LINKS &&
      lastNotFoundLoggedPath !== location.pathname
    ) {
      lastNotFoundLoggedPath = location.pathname;
      console.warn(
        "[Threads Feed Blocker] feed container not found on",
        location.pathname,
        "(selectors may have drifted, see plan §9)."
      );
    }
    return;
  }

  lastNotFoundLoggedPath = null; // recovered
  feed.setAttribute(HIDDEN_ATTR, "true");
  insertPlaceholder(feed);

  // Optional extra targets (default off). These hide nav destinations by route,
  // not by feed presence, so they're best-effort and tolerant of drift.
  // TODO(verify): confirm the real Search / Activity anchors before relying on
  // these; left minimal for the MVP.
}

/* --- Route awareness for the SPA --------------------------------------------
 * A content script runs once; it won't re-fire on client-side navigation. Patch
 * history.pushState/replaceState and listen for popstate so we re-evaluate on
 * every in-app route change. */
function hookHistory() {
  // Synchronous, so the spinner stays suppressed across in-app navigation back to
  // the feed too.
  const onRouteChange = () => {
    syncDocState();
    apply();
  };
  for (const method of ["pushState", "replaceState"]) {
    const original = history[method];
    history[method] = function (...args) {
      const result = original.apply(this, args);
      onRouteChange();
      return result;
    };
  }
  window.addEventListener("popstate", onRouteChange);
}

/* --- React to the async feed mount ------------------------------------------
 * The feed mounts after first paint and re-renders constantly (virtualized
 * list). Debounce to one apply() per animation frame. */
function observe() {
  let queued = false;
  const obs = new MutationObserver(() => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      apply();
    });
  });
  obs.observe(document.documentElement, { childList: true, subtree: true });
}

/* Reconcile every <html>-level flag CSS keys off, derived from settings +
 * location, in one place so no caller has to hand-pick a subset:
 *   .tfb-off        - global kill switch (every rule no-ops when present)
 *   .tfb-feed-route - on a feed route; lets inject.css suppress the loading
 *                     spinner before first paint
 * Called synchronously at document_start (before the async storage read) and on
 * every route/settings change - that's what makes the hide feel instant. */
function syncDocState() {
  const root = document.documentElement;
  root.classList.toggle("tfb-off", !settings.enabled);
  root.classList.toggle("tfb-feed-route", isFeedRoute());
}

/* --- Boot ------------------------------------------------------------------- */

// Synchronously, at document_start: reconcile <html> state so inject.css can
// suppress the loading spinner before first paint. Done before the async storage
// read because that callback lands too late to beat the spinner. Default is
// enabled (no .tfb-off yet); if storage later says disabled, the spinner is gone.
syncDocState();

chrome.storage.sync.get(settings, (saved) => {
  settings = { ...settings, ...saved };
  syncDocState();
  hookHistory();
  observe();
  apply();
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "sync") return;
  for (const key in changes) settings[key] = changes[key].newValue;
  syncDocState();
  apply();
});
