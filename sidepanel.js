// ─── TrickleType Side Panel Controller ────────────────────────────────────────

(() => {
    'use strict';

    // ─── DOM References ────────────────────────────────────────────────────────
    const $ = (sel) => document.querySelector(sel);
    const $$ = (sel) => document.querySelectorAll(sel);

    const inputView = $('#inputView');
    const progressView = $('#progressView');
    const completedView = $('#completedView');

    const draftInput = $('#draftInput');
    const charCount = $('#charCount');
    const customMinutes = $('#customMinutes');
    const paceHint = $('#paceHint');
    const startBtn = $('#startBtn');
    const pauseBtn = $('#pauseBtn');
    const stopBtn = $('#stopBtn');
    const newSessionBtn = $('#newSessionBtn');
    const errorToast = $('#errorToast');

    const helpBtn = $('#helpBtn');
    const helpModal = $('#helpModal');
    const closeHelpBtn = $('#closeHelpBtn');

    const supportModal = $('#supportModal');
    const closeSupportBtn = $('#closeSupportBtn');
    const dismissSupportBtn = $('#dismissSupportBtn');
    const supportModalBtn = $('#supportModalBtn');

    const fileUpload = $('#fileUpload');
    const uploadBtn = $('#uploadBtn');

    const statusBadge = $('#statusBadge');
    const progressRingFill = $('#progressRingFill');
    const progressPercent = $('#progressPercent');
    const progressSubtitle = $('#progressSubtitle');
    const statChars = $('#statChars');
    const statTimeLeft = $('#statTimeLeft');
    const statSpeed = $('#statSpeed');
    const finalChars = $('#finalChars');
    const finalTime = $('#finalTime');

    // ─── State ─────────────────────────────────────────────────────────────────
    let selectedMinutes = 60;
    let pollInterval = null;

    // ─── Initialization ────────────────────────────────────────────────────────
    init();

    async function init() {
        setupEventListeners();
        updatePaceHint();
        const state = await sendMessage({ type: 'GET_STATE' });
        if (state && state.status !== 'idle') {
            restoreView(state);
        }
    }

    // ─── Event Listeners ──────────────────────────────────────────────────────

    function setupEventListeners() {
        draftInput.addEventListener('input', updateCharCount);

        helpBtn.addEventListener('click', () => {
            helpModal.classList.remove('hidden');
        });

        closeHelpBtn.addEventListener('click', () => {
            helpModal.classList.add('hidden');
        });

        helpModal.addEventListener('click', (e) => {
            if (e.target === helpModal) {
                helpModal.classList.add('hidden');
            }
        });

        uploadBtn.addEventListener('click', () => {
            fileUpload.click();
        });

        fileUpload.addEventListener('change', (e) => {
            const file = e.target.files[0];
            if (!file) return;

            const reader = new FileReader();
            reader.onload = (evt) => {
                draftInput.value = evt.target.result;
                updateCharCount();
                fileUpload.value = ''; // Reset input to allow uploading same file again
            };
            reader.onerror = () => {
                showError('Failed to read file.');
                fileUpload.value = '';
            };
            reader.readAsText(file);
        });

        $$('.preset-btn').forEach((btn) => {
            btn.addEventListener('click', () => {
                $$('.preset-btn').forEach((b) => b.classList.remove('active'));
                btn.classList.add('active');
                selectedMinutes = parseInt(btn.dataset.minutes, 10);
                customMinutes.value = '';
                updatePaceHint();
            });
        });

        customMinutes.addEventListener('input', () => {
            if (customMinutes.value) {
                $$('.preset-btn').forEach((b) => b.classList.remove('active'));
                selectedMinutes = parseInt(customMinutes.value, 10) || 60;
            }
            updatePaceHint();
        });

        startBtn.addEventListener('click', handleStart);
        pauseBtn.addEventListener('click', handlePauseResume);
        stopBtn.addEventListener('click', handleStop);
        newSessionBtn.addEventListener('click', handleNewSession);

        closeSupportBtn.addEventListener('click', hideSupportModal);
        dismissSupportBtn.addEventListener('click', hideSupportModal);
        supportModalBtn.addEventListener('click', hideSupportModal);
        supportModal.addEventListener('click', (e) => {
            if (e.target === supportModal) hideSupportModal();
        });
    }

    // ─── Support Prompt ────────────────────────────────────────────────────────
    // Shown when a draft finishes. Once per completed draft, never on launch,
    // and never blocking anything the user is trying to do.
    //
    // Keyed on the run's start time and persisted, because a long drip usually
    // finishes with the panel closed — the prompt has to survive until the user
    // opens it again, but must not reappear every time after that.

    async function showSupportModal(state) {
        try {
            const runId = state && state.startedAt;
            if (runId) {
                const { supportShownFor } = await chrome.storage.local.get('supportShownFor');
                if (supportShownFor === runId) return;
                await chrome.storage.local.set({ supportShownFor: runId });
            }
        } catch {
            // Storage is not essential here — show the prompt regardless.
        }
        supportModal.classList.remove('hidden');
    }

    function hideSupportModal() {
        supportModal.classList.add('hidden');
    }

    // ─── Actions ───────────────────────────────────────────────────────────────

    async function handleStart() {
        const text = draftInput.value.trim();
        if (!text) { showError('Please paste your draft text first.'); return; }
        if (selectedMinutes < 1) { showError('Duration must be at least 1 minute.'); return; }
        if (text.length < 10) { showError('Text is too short. Please provide at least 10 characters.'); return; }

        hideError();
        startBtn.disabled = true;

        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (!tab || !tab.url || !tab.url.startsWith('https://docs.google.com/')) {
            showError('Please open a Google Doc first, then try again.');
            startBtn.disabled = false;
            return;
        }

        // A Doc tab that was already open when the extension was installed or
        // updated has no content script in it yet. Inject it rather than making
        // the user work out that a refresh is needed.
        try {
            await chrome.tabs.sendMessage(tab.id, { type: 'PING' });
        } catch {
            try {
                await chrome.scripting.executeScript({
                    target: { tabId: tab.id },
                    files: ['content.js'],
                });
                await chrome.tabs.sendMessage(tab.id, { type: 'PING' });
            } catch {
                showError('Cannot connect to Google Docs. Please refresh the Doc tab and try again.');
                startBtn.disabled = false;
                return;
            }
        }

        const durationMs = selectedMinutes * 60 * 1000;
        const state = await sendMessage({ type: 'START_DRIP', text, durationMs, tabId: tab.id });

        if (state && state.error) {
            showError('Could not start. Please try again.');
            startBtn.disabled = false;
            return;
        }

        switchView('progress');
        updateStatus('running');
        startPolling(state);
        startBtn.disabled = false;
    }

    async function handlePauseResume() {
        const state = await sendMessage({ type: 'GET_STATE' });
        if (state.status === 'running') {
            await sendMessage({ type: 'PAUSE_DRIP' });
            pauseBtn.textContent = 'Resume';
            updateStatus('paused');
            progressSubtitle.textContent = 'Paused';
        } else if (state.status === 'paused') {
            await sendMessage({ type: 'RESUME_DRIP' });
            pauseBtn.textContent = 'Pause';
            updateStatus('running');
            progressSubtitle.textContent = 'Trickling text into your doc';
        }
    }

    async function handleStop() {
        if (!confirm('Are you sure you want to stop? Progress will be lost.')) return;
        await sendMessage({ type: 'STOP_DRIP' });
        stopPolling();
        switchView('input');
        updateStatus('idle');
    }

    function handleNewSession() {
        switchView('input');
        updateStatus('idle');
        draftInput.value = '';
        updateCharCount();
    }

    // ─── View Management ──────────────────────────────────────────────────────

    function switchView(name) {
        inputView.classList.toggle('hidden', name !== 'input');
        progressView.classList.toggle('hidden', name !== 'progress');
        completedView.classList.toggle('hidden', name !== 'completed');
    }

    function restoreView(state) {
        if (state.status === 'running' || state.status === 'paused') {
            switchView('progress');
            updateStatus(state.status);
            if (state.status === 'paused') {
                pauseBtn.textContent = 'Resume';
                progressSubtitle.textContent = 'Paused';
            }
            startPolling(state);
        } else if (state.status === 'completed') {
            switchView('completed');
            updateStatus('completed');
            finalChars.textContent = state.totalChars.toLocaleString();
            const elapsed = state.elapsedBeforePause || (Date.now() - state.startedAt);
            finalTime.textContent = formatDuration(elapsed);
            // Finished while the panel was closed — make the ask now instead.
            showSupportModal(state);
        }
    }

    // ─── Polling (Progress Updates) ────────────────────────────────────────────

    function startPolling(initialState) {
        updateProgress(initialState);
        pollInterval = setInterval(async () => {
            const state = await sendMessage({ type: 'GET_STATE' });
            if (!state) return;

            updateProgress(state);

            if (state.status === 'completed') {
                stopPolling();
                switchView('completed');
                updateStatus('completed');
                finalChars.textContent = state.totalChars.toLocaleString();
                const elapsed = state.elapsedBeforePause + (state.startedAt ? (Date.now() - state.startedAt) : 0);
                finalTime.textContent = formatDuration(state.durationMs);
                // The draft just landed — this is the moment the extension has
                // earned something, so this is where the ask goes.
                showSupportModal(state);
            }
        }, 500);
    }

    function stopPolling() {
        if (pollInterval) {
            clearInterval(pollInterval);
            pollInterval = null;
        }
    }

    function updateProgress(state) {
        const pct = state.totalChars > 0
            ? Math.min(100, Math.round((state.insertedChars / state.totalChars) * 100))
            : 0;

        const circumference = 2 * Math.PI * 52;
        const offset = circumference - (pct / 100) * circumference;
        progressRingFill.style.strokeDashoffset = offset;

        progressPercent.textContent = `${pct}%`;

        statChars.textContent = `${state.insertedChars.toLocaleString()} / ${state.totalChars.toLocaleString()}`;

        const elapsed = state.elapsedBeforePause + (state.startedAt ? (Date.now() - state.startedAt) : 0);
        const remaining = Math.max(0, state.durationMs - elapsed);
        statTimeLeft.textContent = formatDuration(remaining);

        if (elapsed > 0 && state.insertedChars > 0) {
            const words = state.insertedChars / 5;
            const minutes = elapsed / 60000;
            const wpm = Math.round(words / minutes);
            statSpeed.textContent = `${wpm}`;
        }
    }

    // ─── Status Badge ──────────────────────────────────────────────────────────

    function updateStatus(status) {
        statusBadge.setAttribute('data-status', status);
        const label = statusBadge.querySelector('.status-label');
        const labels = {
            idle: 'Idle',
            running: 'Writing',
            paused: 'Paused',
            completed: 'Done',
        };
        label.textContent = labels[status] || 'Idle';
    }

    // ─── Helpers ───────────────────────────────────────────────────────────────

    function updateCharCount() {
        const text = draftInput.value;
        const chars = text.length;
        const words = text.trim() ? text.trim().split(/\s+/).length : 0;
        charCount.classList.remove('warn', 'over');
        charCount.textContent = `${chars.toLocaleString()} characters · ${words.toLocaleString()} words`;
        updatePaceHint();
    }

    // Spreading a short text over a long duration means minutes of silence
    // between keystrokes. That is the intended behaviour, but with no readout it
    // is indistinguishable from the extension being broken — so state the pace
    // up front and flag it when the gap gets long.
    function updatePaceHint() {
        if (!paceHint) return;

        const chars = draftInput.value.trim().length;
        if (!chars || !selectedMinutes) {
            paceHint.textContent = '';
            paceHint.classList.remove('slow');
            return;
        }

        const gapMs = (selectedMinutes * 60 * 1000) / chars;
        paceHint.textContent = `Pace: about 1 character every ${formatGap(gapMs)} · finishes in ${formatDuration(selectedMinutes * 60 * 1000)}.`;

        const slow = gapMs > 10000;
        paceHint.classList.toggle('slow', slow);
        if (slow) {
            paceHint.textContent += ' Long gaps between keystrokes are normal — pick a shorter duration or paste more text to type faster.';
        }
    }

    function formatGap(ms) {
        if (ms < 1000) return `${Math.round(ms)}ms`;
        if (ms < 60000) return `${(ms / 1000).toFixed(1)}s`;
        const mins = ms / 60000;
        return mins < 10 ? `${mins.toFixed(1)} min` : `${Math.round(mins)} min`;
    }

    function formatDuration(ms) {
        const totalSec = Math.floor(ms / 1000);
        const h = Math.floor(totalSec / 3600);
        const m = Math.floor((totalSec % 3600) / 60);
        const s = totalSec % 60;
        if (h > 0) return `${h}h ${m}m`;
        if (m > 0) return `${m}m ${s}s`;
        return `${s}s`;
    }

    function showError(msg) {
        errorToast.textContent = msg;
        errorToast.classList.add('visible');
        setTimeout(hideError, 5000);
    }

    function hideError() {
        errorToast.classList.remove('visible');
    }

    function sendMessage(msg) {
        return new Promise((resolve) => {
            chrome.runtime.sendMessage(msg, (response) => {
                if (chrome.runtime.lastError) {
                    console.warn('[TrickleType] sendMessage error:', chrome.runtime.lastError.message);
                    resolve(null);
                    return;
                }
                resolve(response);
            });
        });
    }
})();
