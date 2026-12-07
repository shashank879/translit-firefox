// content.js — Google Input Tools–style transliteration in text fields.
//
// Behaviour (mirrors the Chrome extension):
//   * type a word in Latin letters → a candidate list appears under it
//   * Space / Enter / punctuation → commit the highlighted candidate
//   * 1–9 → pick that candidate; ↑/↓ → move highlight; Esc → keep the Latin word
//   * click a candidate → commit it
// Letters are typed into the field natively; we only replace the current word
// on commit, so page frameworks (React, etc.) see ordinary input events.

(() => {
  'use strict';
  if (window.__translitLoaded) return;
  window.__translitLoaded = true;

  const NUM_CANDIDATES = 5;
  const WORD_RE = /[A-Za-z]+$/;
  const LATIN_RE = /^[A-Za-z]+$/;
  // Commit keys → the character left after the converted word ('' = commit only).
  const COMMIT_KEYS = {
    ' ': ' ', Enter: '', '.': '.', ',': ',', '?': '?', '!': '!',
    ';': ';', ':': ':', ')': ')', ']': ']', '"': '"', "'": "'",
  };
  const CARET_MOVE_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown', 'Tab']);
  const TEXT_INPUT_TYPES = new Set(['text', 'search', 'url', 'tel']);

  let enabled = false;
  let lang = 'hi';

  let target = null;     // element the popup belongs to
  let word = '';         // Latin word the current candidates are for
  let cands = [];        // candidates (Latin original appended last)
  let sel = 0;           // highlighted index
  let visible = false;
  let dismissed = null;  // word the user chose to keep in Latin
  let committing = false;
  let reqId = 0;
  const memo = new Map(); // `${lang}|${word}` → Promise<string[]>

  browser.storage.local.get({ enabled: false, lang: 'hi' }).then((s) => {
    enabled = s.enabled;
    lang = s.lang;
  });
  browser.storage.onChanged.addListener((ch, area) => {
    if (area !== 'local') return;
    if (ch.enabled) enabled = ch.enabled.newValue;
    if (ch.lang) lang = ch.lang.newValue;
    hide();
  });

  // ---------------------------------------------------------------- suggestions
  function fetchCands(w) {
    const key = `${lang}|${w}`;
    let p = memo.get(key);
    if (!p) {
      if (memo.size > 500) memo.clear();
      p = browser.runtime
        .sendMessage({ type: 'suggest', word: w, lang, num: NUM_CANDIDATES })
        .then((res) => (res && res.cands) || [])
        .catch(() => [])
        .then((list) => {
          if (!list.length) memo.delete(key); // don't cache failures
          return list;
        });
      memo.set(key, p);
    }
    return p;
  }

  // ------------------------------------------------------------- field helpers
  function deepTarget(e) {
    const t = e.composedPath ? e.composedPath()[0] : e.target;
    return t && t.nodeType === 1 ? t : null;
  }
  function isField(el) {
    return el.tagName === 'INPUT' || el.tagName === 'TEXTAREA';
  }
  function isEditable(el) {
    if (!el) return false;
    if (el.tagName === 'TEXTAREA') return !el.readOnly && !el.disabled;
    if (el.tagName === 'INPUT') return TEXT_INPUT_TYPES.has(el.type) && !el.readOnly && !el.disabled;
    return el.isContentEditable;
  }

  // The Latin word immediately before a collapsed caret, or null.
  function getContext(el) {
    if (isField(el)) {
      const end = el.selectionStart;
      if (end == null || end !== el.selectionEnd) return null;
      const m = el.value.slice(0, end).match(WORD_RE);
      return m ? { word: m[0], start: end - m[0].length, end } : null;
    }
    const s = window.getSelection();
    if (!s || !s.rangeCount || !s.isCollapsed) return null;
    const node = s.anchorNode;
    const off = s.anchorOffset;
    if (!node || node.nodeType !== Node.TEXT_NODE) return null;
    const m = node.data.slice(0, off).match(WORD_RE);
    return m ? { word: m[0], node, start: off - m[0].length, end: off } : null;
  }

  // Replace ctx's word with `text`. execCommand keeps the undo stack and fires
  // real input events; fall back to direct edits where it isn't supported.
  function replaceWord(el, ctx, text) {
    committing = true;
    try {
      let ok = false;
      if (isField(el)) {
        el.setSelectionRange(ctx.start, ctx.end);
        ok = document.execCommand('insertText', false, text);
        if (!ok) el.setRangeText(text, ctx.start, ctx.end, 'end');
      } else {
        const r = document.createRange();
        r.setStart(ctx.node, ctx.start);
        r.setEnd(ctx.node, ctx.end);
        const s = window.getSelection();
        s.removeAllRanges();
        s.addRange(r);
        ok = document.execCommand('insertText', false, text);
        if (!ok) {
          r.deleteContents();
          const t = document.createTextNode(text);
          r.insertNode(t);
          r.setStartAfter(t);
          r.collapse(true);
          s.removeAllRanges();
          s.addRange(r);
        }
      }
      if (!ok) el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
    } finally {
      committing = false;
    }
  }

  function insertAtCaret(text) {
    committing = true;
    try { document.execCommand('insertText', false, text); } finally { committing = false; }
  }

  function commit(el, ctx, cand, trailing) {
    replaceWord(el, ctx, cand + trailing);
    // If the user kept the Latin word with no trailing char, don't re-offer it.
    dismissed = !trailing && LATIN_RE.test(cand) ? cand : null;
    hide();
  }

  function stop(e) {
    e.preventDefault();
    e.stopImmediatePropagation();
  }

  // ------------------------------------------------------------------ events
  window.addEventListener('input', (e) => {
    if (!enabled || committing || e.isComposing) return;
    const el = deepTarget(e);
    if (!isEditable(el)) return;
    const ctx = getContext(el);
    if (!ctx) { dismissed = null; hide(); return; }
    if (ctx.word === dismissed) { hide(); return; }
    dismissed = null;
    const id = ++reqId;
    fetchCands(ctx.word).then((list) => {
      if (id !== reqId || !enabled) return;
      if (!list.length) { hide(); return; }
      target = el;
      word = ctx.word;
      cands = list.includes(word) ? list.slice() : [...list, word];
      sel = 0;
      show(el, ctx);
    });
  }, true);

  window.addEventListener('keydown', (e) => {
    if (!enabled || e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
    const el = deepTarget(e);
    if (!isEditable(el)) return;
    const open = visible && el === target;

    if (open) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        sel = (sel + (e.key === 'ArrowDown' ? 1 : -1) + cands.length) % cands.length;
        render();
        return stop(e);
      }
      if (e.key === 'Escape') { dismissed = word; hide(); return stop(e); }
      if (/^[1-9]$/.test(e.key) && Number(e.key) <= cands.length) {
        const ctx = getContext(el);
        if (ctx && ctx.word === word) {
          commit(el, ctx, cands[Number(e.key) - 1], '');
          return stop(e);
        }
      }
      if (CARET_MOVE_KEYS.has(e.key)) { hide(); return; }
    }

    if (!Object.prototype.hasOwnProperty.call(COMMIT_KEYS, e.key)) return;
    const trailing = COMMIT_KEYS[e.key];
    const ctx = getContext(el);
    if (!ctx || ctx.word === dismissed) return;
    stop(e);

    if (open && ctx.word === word) {
      commit(el, ctx, cands[sel], trailing);
      return;
    }
    // Typed faster than suggestions arrived: wait, then commit the top one.
    reqId++; // cancel any pending popup update
    fetchCands(ctx.word).then((list) => {
      const now = getContext(el);
      if (now && now.word === ctx.word) commit(el, now, list[0] || now.word, trailing);
      else { hide(); if (trailing) insertAtCaret(trailing); }
    });
  }, true);

  window.addEventListener('mousedown', (e) => {
    if (visible && !e.composedPath().includes(host)) hide();
  }, true);
  window.addEventListener('focusout', () => hide(), true);
  window.addEventListener('scroll', () => hide()); // page scroll only (element scroll doesn't bubble)
  window.addEventListener('blur', () => hide());

  // ---------------------------------------------------------------------- UI
  const host = document.createElement('div');
  const shadow = host.attachShadow({ mode: 'closed' });
  const style = document.createElement('style');
  style.textContent = `
    :host { all: initial; }
    .box { position: fixed; z-index: 2147483647; min-width: 140px; max-width: 360px;
      font: 16px/1.45 system-ui, "Noto Sans", sans-serif; color: #202124; background: #fff;
      border: 1px solid #dadce0; border-radius: 6px; box-shadow: 0 2px 10px rgba(0,0,0,.18);
      overflow: hidden; user-select: none; }
    .box[hidden] { display: none; }
    .head { padding: 3px 10px; font-size: 12px; color: #5f6368; border-bottom: 1px solid #eceff1; }
    ol { list-style: none; margin: 0; padding: 2px 0; }
    li { display: flex; align-items: baseline; gap: 8px; padding: 3px 10px; cursor: pointer; white-space: nowrap; }
    li .n { color: #80868b; font-size: 12px; min-width: 1ch; }
    li:hover { background: #f1f3f4; }
    li.on { background: #e8f0fe; }
    @media (prefers-color-scheme: dark) {
      .box { color: #e8eaed; background: #292a2d; border-color: #5f6368; }
      .head { color: #9aa0a6; border-color: #3c4043; }
      li:hover { background: #35363a; }
      li.on { background: #394457; }
    }`;
  const box = document.createElement('div');
  box.className = 'box';
  box.hidden = true;
  const head = document.createElement('div');
  head.className = 'head';
  const list = document.createElement('ol');
  box.append(head, list);
  shadow.append(style, box);

  function render() {
    head.textContent = word;
    list.replaceChildren(...cands.map((c, i) => {
      const li = document.createElement('li');
      if (i === sel) li.className = 'on';
      const n = document.createElement('span');
      n.className = 'n';
      n.textContent = String(i + 1);
      const t = document.createElement('span');
      t.dir = 'auto';
      t.textContent = c;
      li.append(n, t);
      li.addEventListener('mousedown', (ev) => { ev.preventDefault(); pick(i); });
      return li;
    }));
  }

  function pick(i) {
    const el = target;
    const ctx = el && getContext(el);
    if (ctx && ctx.word === word) commit(el, ctx, cands[i], '');
    else hide();
  }

  function show(el, ctx) {
    if (!host.isConnected) document.documentElement.appendChild(host);
    render();
    box.hidden = false;
    visible = true;
    const c = isField(el) ? fieldCaretRect(el, ctx.start) : rangeRect(el, ctx);
    const bh = box.offsetHeight;
    const bw = box.offsetWidth;
    let top = c.bottom + 4;
    if (top + bh > window.innerHeight && c.top - bh - 4 > 0) top = c.top - bh - 4;
    const left = Math.max(4, Math.min(c.left, window.innerWidth - bw - 4));
    box.style.top = `${top}px`;
    box.style.left = `${left}px`;
  }

  function hide() {
    if (!visible) return;
    visible = false;
    box.hidden = true;
    target = null;
  }

  // ------------------------------------------------------- caret positioning
  function rangeRect(el, ctx) {
    try {
      const r = document.createRange();
      r.setStart(ctx.node, ctx.start);
      r.setEnd(ctx.node, ctx.end);
      const rect = r.getClientRects()[0];
      if (rect) return rect;
    } catch (_) { /* node changed under us */ }
    return el.getBoundingClientRect();
  }

  // Classic "mirror div" trick: lay the text out in an invisible clone of the
  // field and measure where the caret position lands.
  const MIRROR_PROPS = [
    'boxSizing', 'width', 'height', 'overflowX', 'overflowY',
    'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth', 'borderStyle',
    'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft',
    'fontStyle', 'fontVariant', 'fontWeight', 'fontStretch', 'fontSize', 'lineHeight', 'fontFamily',
    'textAlign', 'textTransform', 'textIndent', 'letterSpacing', 'wordSpacing', 'tabSize', 'direction',
  ];
  function fieldCaretRect(el, pos) {
    const cs = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    const lh = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.25;
    const m = document.createElement('div');
    for (const p of MIRROR_PROPS) m.style[p] = cs[p];
    Object.assign(m.style, {
      position: 'absolute', visibility: 'hidden', top: '0', left: '-9999px',
      whiteSpace: el.tagName === 'INPUT' ? 'pre' : 'pre-wrap', overflowWrap: 'break-word',
    });
    m.textContent = el.value.slice(0, pos);
    const mark = document.createElement('span');
    mark.textContent = el.value.slice(pos) || '.';
    m.appendChild(mark);
    document.documentElement.appendChild(m);
    const x = mark.offsetLeft + parseFloat(cs.borderLeftWidth) - el.scrollLeft;
    const y = mark.offsetTop + parseFloat(cs.borderTopWidth) - el.scrollTop;
    m.remove();
    const left = Math.min(Math.max(r.left + x, r.left), r.right);
    if (el.tagName === 'INPUT') return { left, top: r.top, bottom: r.bottom };
    const top = Math.min(Math.max(r.top + y, r.top), r.bottom - lh);
    return { left, top, bottom: top + lh };
  }
})();
