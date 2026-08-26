// ─── TrickleType Background Service Worker ──────────────────────────────────

// Open the Side Panel when the extension icon is clicked
chrome.action.onClicked.addListener((tab) => {
  chrome.sidePanel.open({ tabId: tab.id });
});

chrome.runtime.onInstalled.addListener(async (details) => {
  if (details.reason === 'install') {
    chrome.tabs.create({ url: chrome.runtime.getURL('onboarding.html') });
  }
  await setUninstallSurvey();
});

chrome.runtime.onStartup.addListener(() => { setUninstallSurvey(); });

// ─── Uninstall Survey ────────────────────────────────────────────────────────
// TrickleType is free with no paid tier, so this is the only signal on why
// people leave. The version and a random local id go along so answers can be
// tied to a build without identifying anyone.
async function setUninstallSurvey() {
  try {
    const { installId } = await chrome.storage.local.get('installId');
    let id = installId;
    if (!id) {
      id = crypto.randomUUID();
      await chrome.storage.local.set({ installId: id });
    }
    const version = chrome.runtime.getManifest().version;
    chrome.runtime.setUninstallURL(
      `https://tailsgate.com/trickletype/uninstall?v=${encodeURIComponent(version)}&id=${encodeURIComponent(id)}`
    );
  } catch {
    // Never let this break startup.
  }
}

// ─── State Management ────────────────────────────────────────────────────────
const DEFAULT_STATE = {
  status: 'idle', // idle | running | paused | completed
  text: '',
  totalChars: 0,
  insertedChars: 0,
  durationMs: 0,
  startedAt: null,
  pausedAt: null,
  elapsedBeforePause: 0,
  tabId: null,
};

async function getState() {
  const result = await chrome.storage.local.get('trickleState');
  return result.trickleState || { ...DEFAULT_STATE };
}

async function setState(patch) {
  const current = await getState();
  const next = { ...current, ...patch };
  await chrome.storage.local.set({ trickleState: next });
  return next;
}

// ─── Message Router ──────────────────────────────────────────────────────────
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === 'GET_STATE') {
    getState().then(sendResponse);
    return true;
  }
  if (msg.type === 'START_DRIP') {
    handleStart(msg).then(sendResponse);
    return true;
  }
  if (msg.type === 'PAUSE_DRIP') {
    handlePause().then(sendResponse);
    return true;
  }
  if (msg.type === 'RESUME_DRIP') {
    handleResume().then(sendResponse);
    return true;
  }
  if (msg.type === 'STOP_DRIP') {
    handleStop().then(sendResponse);
    return true;
  }
  if (msg.type === 'CHUNK_DONE') {
    handleChunkDone(msg).then(sendResponse);
    return true;
  }
});

// ─── Handlers ────────────────────────────────────────────────────────────────

async function handleStart({ text, durationMs, tabId }) {
  const state = await setState({
    status: 'running',
    text,
    totalChars: text.length,
    insertedChars: 0,
    durationMs,
    startedAt: Date.now(),
    pausedAt: null,
    elapsedBeforePause: 0,
    tabId,
  });

  sendToContent(tabId, { type: 'BEGIN_DRIP', text, durationMs });
  return state;
}

async function handlePause() {
  const state = await getState();
  if (state.status !== 'running') return state;

  const elapsed = Date.now() - state.startedAt + state.elapsedBeforePause;
  const updated = await setState({
    status: 'paused',
    pausedAt: Date.now(),
    elapsedBeforePause: elapsed,
  });

  sendToContent(state.tabId, { type: 'PAUSE' });
  return updated;
}

async function handleResume() {
  const state = await getState();
  if (state.status !== 'paused') return state;

  const updated = await setState({
    status: 'running',
    startedAt: Date.now(),
    pausedAt: null,
  });

  sendToContent(state.tabId, { type: 'RESUME' });
  return updated;
}

async function handleStop() {
  const state = await getState();
  sendToContent(state.tabId, { type: 'STOP' });
  return await setState({ ...DEFAULT_STATE });
}

async function handleChunkDone({ insertedChars }) {
  const state = await getState();
  const updated = await setState({ insertedChars });

  if (insertedChars >= state.totalChars) {
    await setState({ status: 'completed' });
  }

  return updated;
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function sendToContent(tabId, message) {
  if (!tabId) return;
  chrome.tabs.sendMessage(tabId, message).catch((err) => {
    console.warn('[TrickleType BG] Failed to send to content script:', err.message);
  });
}
