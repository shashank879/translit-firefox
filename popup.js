// Transliteration languages offered by Google Input Tools (code → name).
const LANGS = [
  ['am', 'Amharic'], ['ar', 'Arabic'], ['bn', 'Bengali'], ['el', 'Greek'],
  ['gu', 'Gujarati'], ['hi', 'Hindi'], ['kn', 'Kannada'], ['ml', 'Malayalam'],
  ['mr', 'Marathi'], ['ne', 'Nepali'], ['or', 'Odia'], ['fa', 'Persian'],
  ['pa', 'Punjabi'], ['ru', 'Russian'], ['sa', 'Sanskrit'], ['sr', 'Serbian'],
  ['si', 'Sinhala'], ['ta', 'Tamil'], ['te', 'Telugu'], ['ti', 'Tigrinya'],
  ['ur', 'Urdu'],
];

const enabledEl = document.getElementById('enabled');
const langEl = document.getElementById('lang');

for (const [code, name] of LANGS) langEl.add(new Option(name, code));

browser.storage.local.get({ enabled: false, lang: 'hi' }).then(({ enabled, lang }) => {
  enabledEl.checked = enabled;
  langEl.value = lang;
});

enabledEl.addEventListener('change', () => browser.storage.local.set({ enabled: enabledEl.checked }));
langEl.addEventListener('change', () => browser.storage.local.set({ lang: langEl.value, enabled: true }));

browser.commands.getAll().then((cmds) => {
  const c = cmds.find((x) => x.name === 'toggle-transliteration');
  if (c && c.shortcut) document.getElementById('shortcut').textContent = c.shortcut;
});
