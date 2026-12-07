# Transliterate (Input Tools style) — Firefox add-on

Type a word phonetically in Latin letters (e.g. `namaste`) and pick its native-script
form (नमस्ते) from a candidate list, the way the Google Input Tools Chrome extension works.
Suggestions come from the same Google endpoint that Input Tools, Gmail and Search use.

## Try it (temporary install)
1. Open `about:debugging#/runtime/this-firefox`
2. **Load Temporary Add-on…** → select `manifest.json` in this folder
3. Click the toolbar icon, choose a language, tick **Transliteration on**
   (or press **Alt+Shift+T**). The badge shows the active language code.

If no suggestions appear, open `about:addons` → this add-on → **Permissions** and make
sure access to `inputtools.google.com` and "all sites" is allowed (Firefox lets users
withhold MV3 host permissions).

Faster dev loop: `npx web-ext run` (auto-reloads on save).

## Keys
| Key | Action |
|---|---|
| Space / punctuation | commit highlighted candidate, then insert the char |
| Enter | commit only (press again to send/newline) |
| 1–9 | pick that candidate |
| ↑ / ↓ | move highlight |
| Esc | keep the Latin word |
| Click | pick candidate |

The Latin word is always the last candidate. Rebind the toggle shortcut in
`about:addons` → gear menu → **Manage Extension Shortcuts**.

## Permanent install
Release Firefox only installs signed add-ons. For personal use, sign it as
**unlisted** (no public listing, automatic signing):

```
npx web-ext sign --channel=unlisted --api-key=... --api-secret=...
```

(API keys from addons.mozilla.org → Developer Hub → Manage API Keys.) Install the
resulting `.xpi` by dragging it into Firefox. Developer Edition / Nightly can instead set
`xpinstall.signatures.required = false` in `about:config`.

## How it works
- `content.js` lets letters type natively, reads the Latin word before the caret on each
  `input` event, asks the background for candidates and shows them in a shadow-DOM popup.
  On commit it selects the word and replaces it with `document.execCommand('insertText')`,
  so undo and framework (React etc.) input handling keep working.
- `background.js` calls
  `https://inputtools.google.com/request?text=<word>&itc=<lang>-t-i0-und&num=5…`
  and returns `data[1][0][1]`.

## Limitations
- The endpoint is undocumented and unofficial; Google could change or block it.
- Each word you type while it's on is sent to Google (as with the Chrome extension).
- Canvas-based editors (Google Docs) don't use real text fields; this won't work there.
- Fields inside closed shadow roots and cross-origin iframes smaller than the popup may
  clip or miss the popup.
- Online only: no offline dictionary.
