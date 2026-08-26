// ─── TrickleType Content Script ──────────────────────────────────────────────
// Runs in the context of docs.google.com
// Responsible for actually "typing" text into the Google Doc.

(() => {
    'use strict';

    // The side panel injects this script on demand into Doc tabs that predate
    // the install. Bail out if the declared content script already ran, so we
    // never register the message listener twice.
    if (window.__trickleTypeLoaded) return;
    window.__trickleTypeLoaded = true;

    let scheduler = null; // reference to the running scheduler instance

    // ─── Message Listener ──────────────────────────────────────────────────────
    chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
        switch (msg.type) {
            case 'BEGIN_DRIP':
                startDripping(msg.text, msg.durationMs);
                sendResponse({ ok: true });
                break;
            case 'PAUSE':
                if (scheduler) scheduler.pause();
                sendResponse({ ok: true });
                break;
            case 'RESUME':
                if (scheduler) scheduler.resume();
                sendResponse({ ok: true });
                break;
            case 'STOP':
                if (scheduler) scheduler.stop();
                scheduler = null;
                sendResponse({ ok: true });
                break;
            case 'PING':
                sendResponse({ ok: true, ready: true });
                break;
        }
        return true;
    });

    // ─── Focus the Google Docs Editor ──────────────────────────────────────────
    function focusEditor() {
        const iframe = document.querySelector('.docs-texteventtarget-iframe');
        if (iframe && iframe.contentDocument) {
            const editableEl = iframe.contentDocument.querySelector('[contenteditable="true"]');
            if (editableEl) {
                editableEl.focus();
                return editableEl;
            }
        }
        const outer = document.querySelector('.kix-appview-editor');
        if (outer) outer.click();
        return null;
    }

    // ─── Type a Single Character ───────────────────────────────────────────────
    function typeChar(char) {
        const iframe = document.querySelector('.docs-texteventtarget-iframe');
        if (!iframe || !iframe.contentDocument) return;
        const target = iframe.contentDocument.querySelector('[contenteditable="true"]');
        if (!target) return;

        // Ensure the editor has focus
        target.focus();

        if (char === '\n') {
            const keydownEvt = new KeyboardEvent('keydown', {
                key: 'Enter', code: 'Enter', keyCode: 13, which: 13,
                bubbles: true, cancelable: true,
            });
            const keypressEvt = new KeyboardEvent('keypress', {
                key: 'Enter', code: 'Enter', keyCode: 13, which: 13,
                bubbles: true, cancelable: true,
            });
            const keyupEvt = new KeyboardEvent('keyup', {
                key: 'Enter', code: 'Enter', keyCode: 13, which: 13,
                bubbles: true, cancelable: true,
            });
            target.dispatchEvent(keydownEvt);
            target.dispatchEvent(keypressEvt);
            target.dispatchEvent(keyupEvt);

            // Try execCommand for newline; falls back to insertLineBreak
            const nlInserted = iframe.contentDocument.execCommand('insertText', false, '\n');
            if (!nlInserted) {
                iframe.contentDocument.execCommand('insertLineBreak');
            }
            return;
        }

        const keyCode = char.charCodeAt(0);

        // Dispatch keydown
        target.dispatchEvent(new KeyboardEvent('keydown', {
            key: char, code: `Key${char.toUpperCase()}`, keyCode, which: keyCode,
            bubbles: true, cancelable: true,
        }));

        // Try execCommand first; it returns false (not throws) when unsupported
        const inserted = iframe.contentDocument.execCommand('insertText', false, char);
        if (!inserted) {
            // Fallback: dispatch synthetic input events (works in Google Docs)
            target.dispatchEvent(new InputEvent('beforeinput', {
                data: char, inputType: 'insertText',
                bubbles: true, cancelable: true, composed: true,
            }));
            target.dispatchEvent(new InputEvent('input', {
                data: char, inputType: 'insertText',
                bubbles: true, cancelable: false, composed: true,
            }));
        }

        // Dispatch keyup
        target.dispatchEvent(new KeyboardEvent('keyup', {
            key: char, code: `Key${char.toUpperCase()}`, keyCode, which: keyCode,
            bubbles: true, cancelable: true,
        }));
    }

    // ─── Time-Budget Drip Scheduler ────────────────────────────────────────────
    // KEY FIX: This scheduler uses a **time-budget** approach.
    // It tracks real elapsed time and dynamically adjusts per-character delay
    // so the entire text finishes within the target duration (±2%).
    //
    // Algorithm:
    //   1. Pre-compute a schedule of N delays that sum to exactly durationMs.
    //   2. The delays are sampled from a Gaussian with variance, then *scaled*
    //      so their total equals the target duration.
    //   3. Macro pauses are injected at paragraph boundaries.
    //   4. At runtime, we also apply a small adaptive correction:
    //      if we're running ahead/behind, nudge the next delay slightly.

    // Delay before the very first character, so Start produces visible output at once.
    const FIRST_CHAR_DELAY_MS = 50;

    // Google Docs splits a paragraph asynchronously. Characters dispatched before
    // the split settles can land in the *previous* paragraph, scrambling the
    // document. Measured: 60ms after a newline reorders text; 300ms is clean.
    const NEWLINE_SETTLE_MS = 300;

    class DripScheduler {
        constructor(text, durationMs) {
            this.text = text;
            this.totalChars = text.length;
            this.durationMs = durationMs;
            this.currentIndex = 0;
            this.isPaused = false;
            this.isStopped = false;
            this.timeoutId = null;
            this.startTime = null;
            this.pauseAccumulator = 0; // total ms spent paused
            this.lastNewlineAt = null; // wall-clock time the last '\n' was sent

            // Pre-compute the full schedule
            this.schedule = this._buildSchedule();

            // cumulative[i] is the elapsed time at which character i is due.
            // Driving off absolute due-times (instead of nudging a running
            // delay) keeps the finish time exact even when the tab is throttled.
            this.cumulative = new Float64Array(this.totalChars);
            let acc = 0;
            for (let i = 0; i < this.totalChars; i++) {
                acc += this.schedule[i];
                this.cumulative[i] = acc;
            }
        }

        // ── Build a pre-computed schedule that sums to exactly durationMs ──
        _buildSchedule() {
            const N = this.totalChars;
            const D = this.durationMs;

            // 1. Find paragraph break indices for macro pauses
            const paraBreaks = new Set();
            for (let i = 0; i < N; i++) {
                if (this.text[i] === '\n') paraBreaks.add(i);
            }

            // 2. Decide which breaks get macro pauses
            const breakList = [...paraBreaks];
            const numMacros = Math.max(1, Math.min(breakList.length, Math.floor(N / 200)));
            const step = Math.max(1, Math.floor(breakList.length / numMacros));
            const macroIndices = new Set();
            for (let i = step - 1; i < breakList.length; i += step) {
                macroIndices.add(breakList[i]);
                if (macroIndices.size >= numMacros) break;
            }

            // 3. Allocate 12% of total time to macro pauses
            const pauseFrac = macroIndices.size > 0 ? 0.12 : 0;
            const totalPauseTime = D * pauseFrac;
            const typingTime = D - totalPauseTime;
            const macroPausePer = macroIndices.size > 0 ? totalPauseTime / macroIndices.size : 0;

            // 4. Generate raw Gaussian delays for typing portion
            const rawDelays = new Float64Array(N);
            const avgDelay = typingTime / N;
            for (let i = 0; i < N; i++) {
                // Box-Muller for Gaussian
                const u1 = Math.random() || 0.0001;
                const u2 = Math.random();
                const z = Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(2.0 * Math.PI * u2);
                const stddev = avgDelay * 0.35;
                let delay = avgDelay + z * stddev;
                delay = Math.max(8, delay); // floor at 8ms

                // 5% micro-hesitation
                if (Math.random() < 0.05) {
                    delay += 120 + Math.random() * 500;
                }

                rawDelays[i] = delay;
            }

            // 5. Scale raw delays so they sum to *exactly* typingTime
            let rawSum = 0;
            for (let i = 0; i < N; i++) rawSum += rawDelays[i];
            const scale = typingTime / rawSum;

            const schedule = new Float64Array(N);
            for (let i = 0; i < N; i++) {
                schedule[i] = rawDelays[i] * scale;
            }

            // 6. Add macro pause time at the selected paragraph breaks
            for (const idx of macroIndices) {
                // Jitter ±25%
                const jitter = 1 + (Math.random() - 0.5) * 0.5;
                schedule[idx] += macroPausePer * jitter;
            }

            // 7. Final normalization pass: scale entire schedule to sum to D
            let totalSum = 0;
            for (let i = 0; i < N; i++) totalSum += schedule[i];
            const finalScale = D / totalSum;
            const FLOOR = 8;
            for (let i = 0; i < N; i++) {
                schedule[i] = Math.max(FLOOR, schedule[i] * finalScale);
            }

            // 7b. Raising short delays to the floor pushes the total past D — on
            //     dense text (thousands of characters in a few minutes) that ran
            //     ~10% long. Absorb the difference in the delays that still have
            //     room above the floor. If every delay is already at the floor
            //     the text simply cannot be typed that fast, and we let it run on.
            for (let pass = 0; pass < 12; pass++) {
                let total = 0;
                for (let i = 0; i < N; i++) total += schedule[i];

                const excess = total - D;
                if (Math.abs(excess) <= Math.max(1, D * 0.0005)) break;

                let slack = 0;
                for (let i = 0; i < N; i++) {
                    if (schedule[i] > FLOOR) slack += schedule[i] - FLOOR;
                }
                if (slack <= 0) break;

                const k = Math.max(0, 1 - excess / slack);
                for (let i = 0; i < N; i++) {
                    if (schedule[i] > FLOOR) schedule[i] = FLOOR + (schedule[i] - FLOOR) * k;
                }
            }

            // 8. The first character must land immediately.
            //    schedule[i] is the wait *before* character i, so schedule[0] is
            //    dead time at the very start. A short text over a long duration
            //    makes that wait enormous (10 chars over 1h = 6 minutes before
            //    anything appears), which is indistinguishable from the extension
            //    doing nothing at all. Type character 0 right away and spread the
            //    time it gave up across the rest, so the run still ends at D.
            if (N === 1) {
                schedule[0] = FIRST_CHAR_DELAY_MS;
            } else {
                const freed = schedule[0] - FIRST_CHAR_DELAY_MS;
                if (freed > 0) {
                    schedule[0] = FIRST_CHAR_DELAY_MS;
                    const share = freed / (N - 1);
                    for (let i = 1; i < N; i++) schedule[i] += share;
                }
            }

            return schedule;
        }

        start() {
            this.startTime = Date.now();
            focusEditor();
            this._scheduleNext();
        }

        _scheduleNext() {
            if (this.isStopped || this.currentIndex >= this.totalChars) {
                if (!this.isStopped) {
                    this._reportProgress();
                    chrome.runtime.sendMessage({
                        type: 'CHUNK_DONE',
                        insertedChars: this.totalChars,
                    });
                }
                return;
            }

            if (this.isPaused) return;

            const now = Date.now();
            const elapsedActive = (now - this.startTime) - this.pauseAccumulator;

            // How long until the next character is due? Each character has an
            // absolute due-time, so a slow tick or a throttled tab corrects
            // itself on the next pass without ever changing the finish time.
            let wait = this.cumulative[this.currentIndex] - elapsedActive;

            // Never send a character until Docs has finished splitting the
            // paragraph, or it lands in the previous one and scrambles the text.
            if (this.lastNewlineAt !== null) {
                wait = Math.max(wait, NEWLINE_SETTLE_MS - (now - this.lastNewlineAt));
            }

            if (wait > 0) {
                this.timeoutId = setTimeout(() => this._scheduleNext(), wait);
                return;
            }

            // Due now. Type it, plus any others already overdue — a backgrounded
            // tab can leave us far behind. Capped so a long stall can't lock up
            // the page, and stopped at any paragraph break so the settle applies.
            const BATCH_LIMIT = 50;
            let typedCount = 0;

            while (this.currentIndex < this.totalChars && typedCount < BATCH_LIMIT) {
                const ch = this.text[this.currentIndex];
                typeChar(ch);
                this.currentIndex++;
                typedCount++;

                if (ch === '\n') {
                    this.lastNewlineAt = Date.now();
                    break;
                }
                if (this.cumulative[this.currentIndex] > elapsedActive) break; // caught up
            }

            if (this.currentIndex % 15 === 0 || this.currentIndex >= this.totalChars) {
                this._reportProgress();
            }

            this.timeoutId = setTimeout(() => this._scheduleNext(), 0);
        }

        _reportProgress() {
            chrome.runtime.sendMessage({
                type: 'CHUNK_DONE',
                insertedChars: this.currentIndex,
            });
        }

        pause() {
            this.isPaused = true;
            this._pauseStart = Date.now();
            if (this.timeoutId) {
                clearTimeout(this.timeoutId);
                this.timeoutId = null;
            }
        }

        resume() {
            if (this._pauseStart) {
                this.pauseAccumulator += Date.now() - this._pauseStart;
                this._pauseStart = null;
            }
            this.isPaused = false;
            focusEditor();
            this._scheduleNext();
        }

        stop() {
            this.isStopped = true;
            if (this.timeoutId) {
                clearTimeout(this.timeoutId);
                this.timeoutId = null;
            }
        }
    }

    // ─── Entry Point ───────────────────────────────────────────────────────────

    function startDripping(text, durationMs) {
        if (scheduler) scheduler.stop();
        scheduler = new DripScheduler(text, durationMs);
        scheduler.start();
    }


})();
