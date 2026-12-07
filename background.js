// background.js — talks to Google's Input Tools endpoint (the same one the
// Chrome extension and Gmail/Search use) and manages the on/off state.

const ENDPOINT = 'https://inputtools.google.com/request';

async function suggest(word, lang, num) {
  const params = new URLSearchParams({
    text: word,
    itc: `${lang}-t-i0-und`, // e.g. hi-t-i0-und = Hindi transliteration
    num: String(num || 5),
    cp: '0',
    cs: '1',
    ie: 'utf-8',
    oe: 'utf-8',
    app: 'demopage',
  });
  const res = await fetch(`${ENDPOINT}?${params}`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  // Shape: ["SUCCESS", [[ "namaste", ["नमस्ते", "नमस्ते", ...], [], {...} ]]]
  if (data[0] !== 'SUCCESS') throw new Error(String(data[0]));
  return (data[1] && data[1][0] && data[1][0][1]) || [];
}

browser.runtime.onMessage.addListener((msg) => {
  if (msg && msg.type === 'suggest') {
    return suggest(msg.word, msg.lang, msg.num)
      .then((cands) => ({ cands }))
      .catch((err) => ({ cands: [], error: String(err) }));
  }
  return undefined;
});

// Keyboard shortcut (Alt+Shift+T by default; rebind in about:addons →
// gear menu → Manage Extension Shortcuts).
browser.commands.onCommand.addListener(async (cmd) => {
  if (cmd !== 'toggle-transliteration') return;
  const { enabled = false } = await browser.storage.local.get('enabled');
  await browser.storage.local.set({ enabled: !enabled });
});

// Toolbar badge shows the active language code while transliteration is on.
async function updateBadge() {
  const { enabled = false, lang = 'hi' } = await browser.storage.local.get(['enabled', 'lang']);
  await browser.action.setBadgeBackgroundColor({ color: '#1a73e8' });
  await browser.action.setBadgeText({ text: enabled ? lang.toUpperCase() : '' });
}
browser.storage.onChanged.addListener(updateBadge);
browser.runtime.onStartup.addListener(updateBadge);
browser.runtime.onInstalled.addListener(updateBadge);
updateBadge();
