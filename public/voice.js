'use strict';
// Voice input for every Social Desk command box. Speech is turned into text inside the box; the
// person always reads and edits the transcript before anything is saved, sent or published.
// Uses the browser's own speech recognition (Chrome, Edge, Safari on Mac/iPhone). Nothing is
// recorded or stored by Social Desk. Where the browser has none, the keyboard's own microphone works.
(() => {
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  const LANGS = [['en-CA', 'English'], ['fa-IR', 'دری / فارسی']];
  const pref = () => { try { return localStorage.getItem('sd-voice-lang') || 'en-CA'; } catch { return 'en-CA'; } };
  const save = (v) => { try { localStorage.setItem('sd-voice-lang', v); } catch { /* private mode */ } };
  let active = null;

  function el(tag, attrs, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (k === 'class') e.className = v; else e.setAttribute(k, v);
    }
    e.append(...kids);
    return e;
  }

  // Returns a small control (mic button + language) to place beside a textarea or input.
  function attach(field, { label = 'Speak' } = {}) {
    const status = el('span', { class: 'voice-status', role: 'status', 'aria-live': 'polite' });
    if (!Recognition) {
      // No speech recognition in this browser: the button opens the keyboard, whose own 🎤 key types what you say.
      const kb = el('button', { type: 'button', class: 'voice-btn', title: 'Speak instead of typing' }, `🎤 ${label}`);
      kb.addEventListener('click', () => { field.focus(); status.textContent = 'Tap the 🎤 key on your keyboard and speak (for Dari, switch the keyboard to Persian first). Your words appear here to check.'; });
      return el('div', { class: 'voice' }, kb, status);
    }
    const lang = el('select', { 'aria-label': 'Voice language', class: 'voice-lang' }, ...LANGS.map(([v, l]) => { const o = el('option', { value: v }, l); if (v === pref()) o.selected = true; return o; }));
    lang.addEventListener('change', () => save(lang.value));
    const btn = el('button', { type: 'button', class: 'voice-btn', 'aria-pressed': 'false', title: 'Speak instead of typing' }, `🎤 ${label}`);
    let rec = null;
    let baseText = '';
    const stop = () => { if (rec) rec.stop(); };
    btn.addEventListener('click', () => {
      if (rec) return stop();
      if (active && active !== stop) active();
      rec = new Recognition();
      rec.lang = lang.value;
      rec.interimResults = true;
      rec.continuous = true;
      baseText = field.value ? field.value.replace(/\s*$/, ' ') : '';
      rec.onresult = (ev) => {
        let finalText = '';
        let interim = '';
        for (let i = 0; i < ev.results.length; i++) {
          if (ev.results[i].isFinal) finalText += ev.results[i][0].transcript; else interim += ev.results[i][0].transcript;
        }
        field.value = (baseText + finalText + interim).trimStart();
        field.dispatchEvent(new Event('input', { bubbles: true }));
      };
      rec.onerror = (ev) => {
        status.textContent = ev.error === 'not-allowed' || ev.error === 'service-not-allowed'
          ? 'Microphone permission was not given. You can allow it in the browser settings, or type instead.'
          : ev.error === 'no-speech' ? 'No speech heard. Try again.' : `Voice stopped (${ev.error}). You can type instead.`;
      };
      rec.onend = () => {
        rec = null; active = null;
        btn.setAttribute('aria-pressed', 'false'); btn.classList.remove('on'); btn.textContent = `🎤 ${label}`;
        if (!status.textContent.startsWith('Microphone') && !status.textContent.startsWith('Voice stopped') && !status.textContent.startsWith('No speech')) {
          status.textContent = field.value ? 'Check the text, correct anything misheard, then continue.' : '';
        }
        field.focus();
      };
      status.textContent = 'Listening… press again to stop.';
      btn.setAttribute('aria-pressed', 'true'); btn.classList.add('on'); btn.textContent = '■ Stop';
      active = stop;
      try { rec.start(); } catch { status.textContent = 'Voice could not start. You can type instead.'; rec = null; }
    });
    return el('div', { class: 'voice' }, btn, lang, status);
  }

  window.SocialDeskVoice = { attach, supported: !!Recognition };
})();
