// Global flag for controlling auto-scrolling
let isScrolling = false;

// Listen for messages from the popup
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === "getURLs") {
    const urls = extractVideoURLs();
    sendResponse({ urls: urls });
  } else if (request.action === "getThisVideo") {
    const video = extractCurrentVideo();
    sendResponse({ video: video });
  } else if (request.action === "startAutoScroll") {
    isScrolling = true;
    autoScrollAndExtract(request.maxCount, sendResponse);
    return true; // Keep message channel open for async response
  } else if (request.action === "stopAutoScroll") {
    isScrolling = false;
    sendResponse({ status: "stopping" });
  }
});

async function autoScrollAndExtract(maxCount, sendResponse) {
  let lastHeight = document.documentElement.scrollHeight;
  let noChangeCount = 0;
  const maxNoChange = 5; // Stop after 5 checks with no height change
  const scrollInterval = 1500; // 1.5 seconds wait for content loading

  const videoMap = new Map();

  while (noChangeCount < maxNoChange) {
    // Check for visibility - PAUSE if hidden
    if (document.hidden) {
      // Notify specifically about pause state
      chrome.runtime.sendMessage({ action: "scrollPaused" });

      // Check for stop condition even while paused
      if (!isScrolling) break;

      // Wait a bit to avoid busy loop, then continue
      await new Promise(resolve => setTimeout(resolve, 2000));
      continue;
    }

    // Current grab
    const currentVideos = extractVideoURLs();
    currentVideos.forEach(v => {
      if (!videoMap.has(v.url)) {
        if (maxCount > 0 && videoMap.size >= maxCount) return;
        videoMap.set(v.url, v);
      }
    });

    // Notify Progress (optional, but good for UI)
    chrome.runtime.sendMessage({
      action: "scrollProgress",
      count: videoMap.size
    });

    // Check if we reached the limit
    if (maxCount > 0 && videoMap.size >= maxCount) {
      break;
    }

    // Scroll down
    window.scrollTo(0, document.documentElement.scrollHeight);
    await new Promise(resolve => setTimeout(resolve, scrollInterval));

    // Check if we were told to stop manually
    if (!isScrolling) {
      break;
    }

    let newHeight = document.documentElement.scrollHeight;
    if (newHeight === lastHeight) {
      noChangeCount++;
    } else {
      noChangeCount = 0;
      lastHeight = newHeight;
    }
  }

  // Final grab after last scroll (respecting maxCount)
  const finalVideos = extractVideoURLs();
  finalVideos.forEach(v => {
    if (!videoMap.has(v.url)) {
      if (maxCount > 0 && videoMap.size >= maxCount) return;
      videoMap.set(v.url, v);
    }
  });

  isScrolling = false;
  sendResponse({ urls: Array.from(videoMap.values()) });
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
  const primaries = document.querySelectorAll('#primary');
  const contents = document.querySelectorAll('#contents');
  searchRoots.push(...Array.from(primaries));
  searchRoots.push(...Array.from(contents));

  if (searchRoots.length === 0) {
    // Fallback to body if main containers aren't found
    searchRoots.push(document.body);
  }

  const items = [];
  searchRoots.forEach(root => {
    // Query all potential items
    items.push(...root.querySelectorAll(itemSelectors.join(',')));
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
