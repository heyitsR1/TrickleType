// ─── Onboarding page ─────────────────────────────────────────────────────────

// The side panel has to be opened inside the click's user gesture, and awaiting
// anything first spends it — so the window id is resolved up front.
let currentWindowId = null;
try {
  chrome.windows.getCurrent()
    .then((w) => { currentWindowId = w.id; })
    .catch(() => { /* fall back to just opening the doc */ });
} catch {
  // Extension APIs unavailable — the rest of the page must still work.
}

// CTA: open a blank Google Doc with the TrickleType panel already showing.
document.querySelectorAll('[data-action="start"]').forEach((btn) => {
  btn.addEventListener('click', () => {
    // Synchronous, before any await — this is the gesture the API requires.
    if (currentWindowId !== null) {
      try {
        chrome.sidePanel.open({ windowId: currentWindowId });
      } catch {
        // Panel can still be opened from the toolbar icon.
      }
    }

    try {
      chrome.tabs
        .create({ url: 'https://docs.google.com/document/create' })
        .then(() => window.close())
        .catch(() => window.close());
    } catch {
      window.open('https://docs.google.com/document/create', '_blank', 'noopener');
    }
  });
});

// Click-to-play. The page makes no request to YouTube until the user asks for
// the video, so opening onboarding contacts nothing.
const facade = document.getElementById('videoFacade');
facade.addEventListener('click', () => {
  const frame = document.createElement('iframe');
  frame.className = 'video-frame';
  // Not a youtube.com URL directly: the player rejects a chrome-extension://
  // referrer and fails with "Error 153 / video player configuration error".
  // This wrapper is hosted on tailsgate.com, so YouTube sees an origin it
  // accepts. Same fix as the Whop Downloader welcome page.
  frame.src = 'https://tailsgate.com/trickletype/embed?v=7YmfQ66gam8&autoplay=1';
  frame.title = 'TrickleType tutorial';
  frame.allow = 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share';
  frame.referrerPolicy = 'strict-origin-when-cross-origin';
  frame.allowFullscreen = true;
  facade.replaceWith(frame);
});
