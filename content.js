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
    'ytd-rich-item-renderer',      // Channel Videos (Grid view container)
    'ytd-rich-grid-media',         // Channel Videos (Actual item)
    'ytd-video-renderer',          // Search Results
    'ytd-grid-video-renderer',     // Old Grid layouts
    'ytd-playlist-video-renderer', // Playlist items (search or channel)
    'ytd-playlist-panel-video-renderer', // Watch page playlist panel items
    'ytd-rich-grid-slim-media',    // Shorts Grid Item
    'ytd-reel-item-renderer'       // Shorts Reel Item
  ];

  // Determine search scope to exclude sidebars/unrelated suggestions
  let searchRoots = [];

  if (window.location.pathname.startsWith('/watch')) {
    // On Watch page: Only look in Playlist panel (if exists)
    const playlist = document.querySelector('ytd-playlist-panel-renderer');
    if (playlist) searchRoots.push(playlist);
  } else if (window.location.pathname.startsWith('/shorts')) {
    // On Shorts Player page: No list scanning, single video only via button
    return [];
  } else {
    // Channel/Search/Home: Look in properties that usually hold the main content
    const primary = document.querySelector('#primary');
    if (primary) searchRoots.push(primary);
  }

  // Fallback: if no specific root found (unlikely), search document but warn? 
  // actually better to find nothing than garbage.
  if (searchRoots.length === 0) return [];

  const items = [];
  searchRoots.forEach(root => {
    items.push(...root.querySelectorAll(itemSelectors.join(',')));
  });

  items.forEach(item => {
    // Check if the item is actually visible to the user
    if (!(item.offsetWidth > 0 && item.offsetHeight > 0)) {
      return;
    }

    // Robust title and link detection
    // First try to find a dedicated title element
    const titleElem = item.querySelector('#video-title, #video-title-link');

    // Also skip items that definitely don't have a title (e.g. ad slots or empty grid spacers)
    if (!titleElem || !titleElem.innerText.trim()) {
      // Small exception: Shorts might have dedicated layout
      if (!item.querySelector('a.shortsLockupViewModelHostEndpoint')) {
        return;
      }
    }

    let link = null;

    // If the title element is itself an anchor (a tag), use it
    if (titleElem && titleElem.tagName === 'A') {
      link = titleElem;
    } else {
      // Otherwise look for the main link (often #video-title-link, #wc-endpoint for playlists, or fall back to #thumbnail)
      // Added a.shortsLockupViewModelHostEndpoint for Shorts
      link = item.querySelector('a#video-title-link, a#wc-endpoint, a#thumbnail, a.shortsLockupViewModelHostEndpoint');
    }

    if (link && link.href) {
      try {
        const urlObj = new URL(link.href);
        let videoId = null;

        if (urlObj.searchParams.has('v')) {
          videoId = urlObj.searchParams.get('v');
        } else if (urlObj.pathname.startsWith('/shorts/')) {
          videoId = urlObj.pathname.split('/')[2];
        }

        if (videoId) {
          const cleanUrl = `https://www.youtube.com/watch?v=${videoId}`;

          // Avoid duplicates
          if (!videoMap.has(cleanUrl)) {
            // Extract Title
            let titleText = "";

            // Shorts specific title extraction
            if (link.classList.contains('shortsLockupViewModelHostEndpoint')) {
              titleText = link.getAttribute('aria-label') || link.innerText;
              // Clean up " - Play Short" suffix found in aria-label sometimes
              titleText = titleText.replace(/ - \d+ seconds - Play Short| - Play Short/g, '');
            } else {
              if (titleElem) {
                titleText = titleElem.getAttribute('title') || titleElem.innerText;
              } else if (link) {
                titleText = link.getAttribute('title') || link.innerText;
              }
            }
            titleText = titleText.trim();

            const thumbnail = `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`;

            let dateText = "";
            const metadataLine = item.querySelector('#metadata-line, .ytd-video-meta-block');
            if (metadataLine) {
              const spans = metadataLine.querySelectorAll('span.ytd-video-meta-block');
              if (spans.length >= 2) {
                dateText = spans[1].innerText;
              } else if (spans.length === 1) {
                dateText = spans[0].innerText;
              }
            }

            videoMap.set(cleanUrl, {
              url: cleanUrl,
              title: titleText,
              thumbnail: thumbnail,
              date: dateText
            });
          }
        }
      } catch (e) {
        console.error("Invalid URL:", link.href);
      }
    }
  });

  return Array.from(videoMap.values());
}
