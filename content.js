// Global state for controlling auto-scrolling
let isScrolling = false;
let scrollToken = 0;

// Timing for the auto-scroll loop.
// We poll for growth instead of sleeping a flat interval, so a page that only
// has a handful of videos finishes in well under a second per step.
const SCROLL_MAX_WAIT = 1500; // Max wait for new content after a scroll step
const SCROLL_POLL = 150;      // How often we re-check the page height
const MAX_NO_GROWTH = 2;      // Consecutive bottom hits with no growth => end of list
const MAX_STALL = 10;         // Safety net when we can never reach the bottom
const PAUSE_POLL = 1000;      // Re-check interval while the tab is hidden

// Listen for messages from the side panel
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === "getURLs") {
    sendResponse({ urls: extractVideoURLs() });
  } else if (request.action === "getThisVideo") {
    sendResponse({ video: extractCurrentVideo() });
  } else if (request.action === "startAutoScroll") {
    if (isScrolling) {
      sendResponse({ status: "busy" });
      return;
    }
    isScrolling = true;
    const token = ++scrollToken;
    // Acknowledge immediately and push the result later via "scrollComplete".
    // Holding the message port open for the whole scroll used to time out on
    // short pages, where detecting the end of the list takes longer than
    // collecting the videos themselves.
    sendResponse({ status: "started", token: token });
    autoScrollAndExtract(request.maxCount, token);
  } else if (request.action === "stopAutoScroll") {
    isScrolling = false;
    sendResponse({ status: "stopping" });
  }
});

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// Fire-and-forget push to the side panel. Swallows the "receiving end does not
// exist" error that happens whenever the panel is closed mid-scan.
function notify(message) {
  try {
    chrome.runtime.sendMessage(message, () => void chrome.runtime.lastError);
  } catch (e) {
    // Extension context invalidated (e.g. after an extension reload).
  }
}

// True once this run has been superseded or stopped by the user.
function isCancelled(token) {
  return !isScrolling || scrollToken !== token;
}

function isAtPageBottom() {
  return window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4;
}

// Resolves as soon as the page grows, or after SCROLL_MAX_WAIT at the latest.
async function waitForGrowth(previousHeight, token) {
  const deadline = Date.now() + SCROLL_MAX_WAIT;
  while (Date.now() < deadline) {
    await sleep(SCROLL_POLL);
    if (isCancelled(token)) return false;
    if (document.documentElement.scrollHeight > previousHeight) return true;
  }
  return false;
}

async function autoScrollAndExtract(maxCount, token) {
  const videoMap = new Map();
  let noGrowthCount = 0;
  let stallCount = 0;
  // Overwritten below unless the user stops the run or starts a new one.
  let reason = "stopped";

  const collect = () => {
    for (const video of extractVideoURLs()) {
      if (maxCount > 0 && videoMap.size >= maxCount) break;
      if (!videoMap.has(video.url)) videoMap.set(video.url, video);
    }
  };

  while (!isCancelled(token)) {
    // Pause (never abort) while the tab is hidden: YouTube stops loading new
    // items in background tabs, which would look like the end of the list.
    if (document.hidden) {
      notify({ action: "scrollPaused" });
      await sleep(PAUSE_POLL);
      continue;
    }

    collect();
    notify({ action: "scrollProgress", count: videoMap.size });

    if (maxCount > 0 && videoMap.size >= maxCount) {
      reason = "limit";
      break;
    }

    if (noGrowthCount >= MAX_NO_GROWTH) {
      reason = "end";
      break;
    }

    const previousHeight = document.documentElement.scrollHeight;
    window.scrollTo(0, previousHeight);

    if (await waitForGrowth(previousHeight, token)) {
      noGrowthCount = 0;
      stallCount = 0;
    } else if (isAtPageBottom()) {
      // Bottom reached and nothing more loaded - this looks like the end.
      noGrowthCount++;
    } else if (++stallCount >= MAX_STALL) {
      // We can neither grow nor reach the bottom; treat it as the end rather
      // than looping forever.
      reason = "end";
      break;
    } else {
      await sleep(SCROLL_POLL);
    }
  }

  collect();

  // Only tear down the shared flag if this run is still the current one.
  if (scrollToken === token) {
    isScrolling = false;
    notify({
      action: "scrollComplete",
      token: token,
      reason: reason,
      urls: Array.from(videoMap.values())
    });
  }
}

function extractCurrentVideo() {
  const urlObj = new URL(window.location.href);
  let videoId = null;

  // Check standard watch URL
  if (urlObj.searchParams.has('v')) {
    videoId = urlObj.searchParams.get('v');
  }
  // Check Shorts URL
  else if (urlObj.pathname.startsWith('/shorts/')) {
    videoId = urlObj.pathname.split('/')[2];
  }

  if (!videoId) return null;

  const cleanUrl = `https://www.youtube.com/watch?v=${videoId}`;
  const thumbnail = `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`;

  // Try meta tags first (most reliable on watch pages)
  let title = "";

  // Shorts player specific title
  const shortsTitle = document.querySelector('yt-shorts-video-title-view-model h2') ||
    document.querySelector('h2.style-scope.ytd-reel-player-header-renderer');

  if (shortsTitle) {
    title = shortsTitle.innerText.trim();
  } else {
    // Standard Watch Page fallback
    const titleMeta = document.querySelector('meta[name="title"]') || document.querySelector('meta[property="og:title"]');
    title = titleMeta ? titleMeta.content : document.title.replace(' - YouTube', '');
  }

  return {
    url: cleanUrl,
    title: title,
    thumbnail: thumbnail,
    date: ""
  };
}

function extractVideoURLs() {
  const videoMap = new Map();

  // Specific selectors for Video Item Components
  const itemSelectors = [
    'ytd-rich-item-renderer',      // Channel/Home Videos
    'ytd-rich-grid-media',         // Channel Videos (Inner)
    'ytd-video-renderer',          // Search Results
    'ytd-grid-video-renderer',     // Old Grid layouts
    'ytd-playlist-video-renderer', // Playlist items
    'ytd-playlist-panel-video-renderer', // Watch page playlist
    'ytd-rich-grid-slim-media',    // Shorts Grid
    'ytd-reel-item-renderer',      // Shorts Reel
    'yt-lockup-view-model'         // NEW: Generic container often used in recent updates
  ];

  // Determine search scope
  let searchRoots = [];
  if (window.location.pathname.startsWith('/watch')) {
    const playlist = document.querySelector('ytd-playlist-panel-renderer');
    if (playlist) searchRoots.push(playlist);
  } else if (window.location.pathname.startsWith('/shorts')) {
    return [];
  }

  // ALWAYS add generic containers because sometimes specific ones (like playlist panel)
  // might not cover everything, or we are in a mixed state.
  // CRITICAL FIX: Use querySelectorAll because SPA navigation leaves old hidden #primary elements.
  searchRoots.push(...document.querySelectorAll('#primary, #contents'));

  if (searchRoots.length === 0) {
    // Fallback to body if main containers aren't found
    searchRoots.push(document.body);
  }

  // #contents lives inside #primary, so the roots overlap and the same item can
  // be matched several times. Collect into a Set to walk each item only once.
  const selector = itemSelectors.join(',');
  const items = new Set();
  searchRoots.forEach(root => {
    root.querySelectorAll(selector).forEach(item => items.add(item));
  });

  items.forEach(item => {
    // Visibility check
    if (!(item.offsetWidth > 0 && item.offsetHeight > 0)) return;

    // === ROBUST EXTRACTION STRATEGY ===

    // 1. Try to find the Main Link (Video URL)
    // Priorities: #video-title-link -> #video-title -> a.ytd-thumbnail -> any link with /watch?v=
    let link = item.querySelector('a#video-title-link, a#video-title, a.shortsLockupViewModelHostEndpoint, a#thumbnail');

    // Fallback: search ALL generic links if specific IDs failed
    if (!link) {
      const allLinks = item.querySelectorAll('a[href]');
      for (const a of allLinks) {
        if (a.href.includes('/watch?v=') || a.href.includes('/shorts/')) {
          link = a;
          break;
        }
      }
    }

    if (!link || !link.href) return;

    try {
      const urlObj = new URL(link.href);
      let videoId = null;

      if (urlObj.searchParams.has('v')) {
        videoId = urlObj.searchParams.get('v');
      } else if (urlObj.pathname.startsWith('/shorts/')) {
        videoId = urlObj.pathname.split('/')[2];
      }

      if (!videoId) return;

      const cleanUrl = `https://www.youtube.com/watch?v=${videoId}`;

      // Deduplicate
      if (videoMap.has(cleanUrl)) return;

      // 2. Extract Title
      let titleText = "";

      // Strategy A: Dedicated title element
      const titleElem = item.querySelector('#video-title, #video-title-link, h3, h4');
      if (titleElem && titleElem.innerText.trim()) {
        titleText = titleElem.innerText;
      }

      // Strategy B: Title attribute on link
      if (!titleText && link.title) {
        titleText = link.title;
      }

      // Strategy C: Aria-label
      if (!titleText && link.getAttribute('aria-label')) {
        titleText = link.getAttribute('aria-label')
          .replace(/ - \d+ (seconds|minutes|hours) - Play Short| - Play Short/g, '');
      }

      // Strategy D: Image alt text (last resort)
      if (!titleText) {
        const img = item.querySelector('img');
        if (img && img.alt) titleText = img.alt;
      }

      // Cleanup
      titleText = (titleText || "Unknown Video").trim();

      // 3. Extract Meta (Date/Views)
      let dateText = "";
      const metadataLine = item.querySelector('#metadata-line, .ytd-video-meta-block');
      if (metadataLine) {
        // Usually the second span is the date (Views | Date)
        const spans = metadataLine.querySelectorAll('span');
        if (spans.length >= 2) dateText = spans[1].innerText;
        else if (spans.length === 1) dateText = spans[0].innerText;
      }

      const thumbnail = `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`;

      videoMap.set(cleanUrl, {
        url: cleanUrl,
        title: titleText,
        thumbnail: thumbnail,
        date: dateText
      });

    } catch (e) {
      // Ignore invalid URLs
    }
  });

  return Array.from(videoMap.values());
}
