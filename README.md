# TrickleType

A free Chrome extension that types a draft you already have into a Google Doc
at a natural, human pace — instead of dropping the whole wall of text in at
once.

Paste your draft into the side panel, pick how long the typing should take
(1 minute to 4 hours, or a custom number of minutes), and press Start. The
text arrives at a pace you can actually read, so you can review and edit as it
lands.

- Free. No account, no licence key, no paid tier.
- Nothing you type leaves your browser. There is no server, and the extension
  makes no network requests with your text.
- Works only in Google Docs you already have edit access to.

---

## Install (from a release)

The Chrome Web Store copy is currently stuck on an older build (1.0.0). **If
text is not appearing in your document — only blank lines — install from here
instead.** That bug is fixed in 1.1.2.

1. Download **`trickletype.zip`** from the
   [latest release](https://github.com/heyitsR1/TrickleType/releases/latest).
2. Unzip it. You should end up with a folder called `trickletype` containing
   `manifest.json` — not a folder containing another zip.
3. Open Chrome and go to `chrome://extensions` (type it into the address bar).
4. Turn on **Developer mode** — the toggle in the top-right corner.
5. Click **Load unpacked** (top-left) and select the folder you unzipped.
6. TrickleType appears in your extensions list. Click the puzzle-piece icon in
   the Chrome toolbar and pin it so it's one click away.

If you already have the Web Store version installed, remove it first so the
two don't both open a side panel.

### Using it

1. Open a Google Doc you can edit and click into the page, so the cursor is
   blinking where you want the text to go.
2. Click the TrickleType icon to open the side panel.
3. Paste your draft into the box.
4. Choose a duration.
5. Click **Start Writing**. The first character appears straight away.

A note on pacing: the text is spread evenly across the whole duration you pick.
20 characters over 1 hour is roughly one character every three minutes — that
is intended, and the panel shows the exact pace before you start. To watch it
type quickly, paste a paragraph and choose 1 minute.

Leave the Google Docs tab open while it runs. You can switch to other tabs and
other windows, but closing the tab stops the session.

### Two things Chrome will do

- After you unzip and load it, Chrome shows a **"Disable developer mode
  extensions"** warning on some restarts. Click the **X** to dismiss it —
  it is Chrome's standard notice for any extension not installed from the
  store, not a problem with this one.
- Updates are not automatic for an unpacked install. To update, download the
  new release, unzip over the same folder, and hit the refresh arrow on the
  TrickleType card in `chrome://extensions`.

---

## Install (from source)

Same as above, but clone instead of downloading a zip:

```bash
git clone https://github.com/heyitsR1/TrickleType.git
```

Then **Load unpacked** and pick the cloned folder. `build.sh` produces the
same zip that ships in the releases.

---

## What it actually does

Google Docs does not use a normal editable page — it keeps a hidden input
frame and re-renders the document itself. TrickleType writes into that frame
one character at a time on a pre-computed schedule, so the document receives
the text the same way it would from a keyboard.

- `content.js` — runs inside the Google Docs tab; the typing and the pacing
  scheduler.
- `sidepanel.*` — the panel UI: text box, duration picker, progress.
- `background.js` — holds session state so pausing and resuming survives the
  side panel being closed.
- `onboarding.*` — the page shown once on first install.

The extension asks for access to `docs.google.com` only.

---

## Support

Something broken, or a doc it won't type into?
[support@tailsgate.com](mailto:support@tailsgate.com)

## Licence

Source-available, not open source — see [LICENSE](LICENSE). The code is public
so you can read exactly what you are installing before you install it.
