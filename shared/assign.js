'use strict';
// Social Desk Management — Quick Assign, shared by both editions (copied into public/ and the Claude app
// by build.mjs). The manager types or speaks one sentence, in English or Dari/Persian; the form fills itself
// as they talk: person, task, project, deadline day and time. Anything it cannot tell stays red to fill in.
(() => {
  // ---------- understanding the sentence ----------
  const FA_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
  const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';
  const norm = (s) => String(s ?? '').replace(/[۰-۹]/g, (d) => FA_DIGITS.indexOf(d)).replace(/[٠-٩]/g, (d) => AR_DIGITS.indexOf(d))
    .replace(/ي/g, 'ی').replace(/ك/g, 'ک').replace(/‌/g, ' ');
  const MONTHS = [
    ['january', 'jan', 'جنوری', 'ژانویه', 'جنوری'], ['february', 'feb', 'فبروری', 'فوریه'], ['march', 'mar', 'مارچ', 'مارس'], ['april', 'apr', 'اپریل', 'آوریل', 'اپریل'],
    ['may', 'می', 'مه'], ['june', 'jun', 'جون', 'ژوئن'], ['july', 'jul', 'جولای', 'ژوئیه'], ['august', 'aug', 'اگست', 'آگوست', 'اوت'],
    ['september', 'sep', 'sept', 'سپتمبر', 'سپتامبر'], ['october', 'oct', 'اکتوبر', 'اکتبر'], ['november', 'nov', 'نومبر', 'نوامبر'], ['december', 'dec', 'دسامبر', 'دسمبر'],
  ];
  const MONTH_RE = MONTHS.flat().sort((a, b) => b.length - a.length).join('|');
  const monthIndex = (w) => MONTHS.findIndex((m) => m.includes(w.toLowerCase()));
  const DAYS = [['sunday', 'یکشنبه', 'یک شنبه'], ['monday', 'دوشنبه', 'دو شنبه'], ['tuesday', 'سه شنبه', 'سهشنبه'], ['wednesday', 'چهارشنبه', 'چهار شنبه'],
    ['thursday', 'پنجشنبه', 'پنج شنبه'], ['friday', 'جمعه'], ['saturday', 'شنبه']];
  const DAY_RE = DAYS.flat().sort((a, b) => b.length - a.length).join('|');
  const LEAD = '(?:by|before|until|till|due|on|deadline|by the|تا|تا روز|تا تاریخ|دیدلاین|ددلاین|مهلت|موعد|روز)';
  const iso = (d) => d.toLocaleDateString('en-CA');
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  // A rough sound-shape of a name, so "فرشید" finds Farshid and "سارا" finds Sara.
  const FA_SOUND = { ب: 'b', پ: 'p', ت: 't', ط: 't', ث: 's', س: 's', ص: 's', ج: 'j', چ: 'C', خ: 'X', د: 'd', ذ: 'z', ز: 'z', ض: 'z', ظ: 'z', ر: 'r', ژ: 'J', ش: 'S',
    غ: 'G', ق: 'G', ف: 'f', ک: 'k', گ: 'g', ل: 'l', م: 'm', ن: 'n' };
  function sound(word) {
    const w = norm(word).toLowerCase();
    if (/[؀-ۿ]/.test(w)) return [...w].map((c) => FA_SOUND[c] ?? '').join('');
    return w.replace(/sh/g, 'S').replace(/kh/g, 'X').replace(/ch/g, 'C').replace(/gh|q/g, 'G').replace(/zh/g, 'J').replace(/ph/g, 'f').replace(/w/g, 'v').replace(/c/g, 'k')
      .replace(/[aeiouyh'’\-\s]/g, '').replace(/(.)\1+/g, '$1');
  }
  const sameName = (a, b) => { if (a.toLowerCase() === b.toLowerCase()) return true; const x = sound(a), y = sound(b); return x.length >= 2 && x === y; };

  // people: [{ id, name }]. Returns { assignee, title, project, due (YYYY-MM-DD), time (HH:MM) }.
  function parse(text, people = [], now = new Date()) {
    let rest = ` ${norm(text).replace(/\s+/g, ' ')} `;
    const out = {};
    const cut = (re, fn) => { const m = rest.match(re); if (!m) return false; const v = fn(m); if (v === false || v == null) return false; rest = rest.replace(m[0], ' '); return v; };

    // Person: a full name, or a first name, written in either script.
    const words = rest.trim().split(/[\s,:;،.!?]+/).filter(Boolean);
    let best = null;
    for (const p of people) {
      const parts = String(p.name ?? '').trim().split(/\s+/).filter(Boolean);
      if (!parts.length) continue;
      for (let i = 0; i < words.length; i++) {
        if (!sameName(words[i], parts[0])) continue;
        const both = parts[1] && words[i + 1] && sameName(words[i + 1], parts[1]);
        const len = both ? 2 : 1;
        if (!best || len > best.len) best = { p, i, len };
      }
    }
    if (best) {
      out.assignee = best.p.id;
      const used = words.slice(best.i, best.i + best.len).map(esc).join('[\\s,:;،]+');
      rest = rest.replace(new RegExp(`(?:\\b(?:to|for|ask|tell)\\s+|(?:به|برای|از)\\s+)?${used}(?:\\s*(?::|،|,|بگو|بگوید|بگویید))?`, 'i'), ' ');
    }

    // Project.
    cut(new RegExp(`(?:\\bproject|پروژه|پراجکت|پروجکت)\\s*:?\\s*([^,;.،\\n]+?)(?=\\s*(?:$|[,;.،\\n]|\\s${LEAD}\\s|\\s(?:at|ساعت)\\s))`, 'i'), (m) => { out.project = m[1].trim(); return true; });

    // Time: "4 pm", "16:30", "ساعت 4 بعد از ظهر", "at 9 in the morning".
    const AM = '(?:am|a\\.m\\.|in the morning|صبح|قبل از ظهر|قبل ازظهر)';
    const PM = '(?:pm|p\\.m\\.|in the afternoon|in the evening|بعد از ظهر|بعدازظهر|بعد ازظهر|عصر|شب|غروب)';
    cut(new RegExp(`(?:\\b(?:at|by)\\s+|ساعت\\s*|(?:تا\\s+)?ساعت\\s*)?(\\d{1,2})(?:[:.](\\d{2}))?\\s*(${AM}|${PM})`, 'i'), (m) => setTime(m[1], m[2], m[3]))
      || cut(/(?:\bat\s+|ساعت\s*)(\d{1,2})(?:[:.](\d{2}))?\b/i, (m) => setTime(m[1], m[2], ''))
      || cut(/\b(\d{1,2}):(\d{2})\b/, (m) => setTime(m[1], m[2], ''))
      || cut(/\b(noon|midday)\b|(?:ساعت\s*)?(?<![\w])ظهر(?!\S)/i, () => { out.time = '12:00'; return true; });
    function setTime(hh, mm, mark) {
      let h = Number(hh); const min = Number(mm ?? 0);
      if (h > 23 || min > 59) return false;
      const pm = mark && new RegExp(PM, 'i').test(mark);
      const am = mark && new RegExp(AM, 'i').test(mark);
      if (pm && h < 12) h += 12;
      if (am && h === 12) h = 0;
      if (!mark && h >= 1 && h <= 7) h += 12; // "at 4" during a working day means 4 pm
      out.time = `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
      return true;
    }

    // Day.
    const at = (y, mIdx, d) => { const x = new Date(y, mIdx, d, 12); return x.getMonth() === mIdx ? x : null; };
    const future = (mIdx, d, y) => { if (y) return at(y, mIdx, d); let x = at(now.getFullYear(), mIdx, d); if (x && iso(x) < iso(now)) x = at(now.getFullYear() + 1, mIdx, d); return x; };
    const setDay = (x) => { if (!x) return false; out.due = iso(x); return true; };
    cut(new RegExp(`(?:\\s${LEAD})*\\s*(\\d{4})-(\\d{2})-(\\d{2})`, 'i'), (m) => setDay(at(+m[1], +m[2] - 1, +m[3])))
      || cut(new RegExp(`(?:\\s${LEAD})*\\s*(\\d{1,2})(?:st|nd|rd|th)?\\s*(?:of\\s+)?(${MONTH_RE})(?:\\s*,?\\s*(\\d{4}))?`, 'i'), (m) => setDay(future(monthIndex(m[2]), +m[1], m[3] && +m[3])))
      || cut(new RegExp(`(?:\\s${LEAD})*\\s*(${MONTH_RE})\\.?\\s*(\\d{1,2})(?:st|nd|rd|th)?(?:\\s*,?\\s*(\\d{4}))?`, 'i'), (m) => setDay(future(monthIndex(m[1]), +m[2], m[3] && +m[3])))
      || cut(new RegExp(`(?:\\s${LEAD})*\\s*(day after tomorrow|پس ?فردا|tomorrow|فردا|today|tonight|امروز|امشب)`, 'i'), (m) => {
        const x = new Date(now); const w = m[1].toLowerCase();
        if (/day after|پس/.test(w)) x.setDate(x.getDate() + 2); else if (/tomorrow|فردا/.test(w)) x.setDate(x.getDate() + 1);
        if (/tonight|امشب/.test(w) && !out.time) out.time = '20:00';
        return setDay(x);
      })
      || cut(new RegExp(`(?:\\s${LEAD})*\\s*(?:in\\s+)?(\\d{1,2})\\s*(?:days?|روز)(?:\\s*(?:later|from now|بعد|دیگر|دیگه))?`, 'i'), (m) => { const x = new Date(now); x.setDate(x.getDate() + +m[1]); return setDay(x); })
      || cut(new RegExp(`(?:\\s${LEAD})*\\s*(?:next\\s+|this\\s+)?(${DAY_RE})(?:\\s*(?:آینده|بعد))?`, 'i'), (m) => {
        const want = DAYS.findIndex((d) => d.includes(m[1].toLowerCase()));
        const x = new Date(now); do x.setDate(x.getDate() + 1); while (x.getDay() !== want);
        return setDay(x);
      });
    if (out.time && !out.due) out.due = iso(now);

    // What is left is the task, without the small words around it.
    let title = rest.replace(new RegExp(`\\s${LEAD}\\s*$`, 'i'), ' ').replace(/\s(?:at|ساعت)\s*$/i, ' ');
    for (let i = 0; i < 4; i++) title = title.replace(/^[\s,:;،.!-]*(?:please|kindly|ask|tell|assign(?:\s+to)?|to|لطفاً|لطفا|اینه|این|اینو|یه|یک|بگو|بگو که|که)(?=\s)/i, ' ');
    title = title.replace(/[\s,:;،.-]+$/g, '').replace(/^[\s,:;،.-]+/g, '').replace(/\s{2,}/g, ' ').trim();
    if (title) out.title = /^[a-z]/.test(title) ? title[0].toUpperCase() + title.slice(1) : title;
    return out;
  }

  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'class') el.className = v;
      else if (k === 'value') el.value = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat(3)) if (kid != null && kid !== false) el.append(kid instanceof Node ? kid : String(kid));
    return el;
  }

  // ---------- an optional file, placed under a message and before the send button ----------
  const EXT = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', heic: 'image/heic', txt: 'text/plain',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', webm: 'audio/webm', ogg: 'audio/ogg', mp4: 'video/mp4', mov: 'video/quicktime', '3gp': 'video/3gpp' };
  const ACCEPT = '.pdf,.png,.jpg,.jpeg,.webp,.heic,.txt,.docx,.xlsx,.mp4,.mov,image/*,audio/*,video/*';
  const VIDEO_OK = /^video\/(mp4|quicktime|webm|3gpp)$/;
  // attachBox({ id, label, hint, max, shrinkOver, onChange }) → element with three buttons: Choose file, Review, Delete.
  // element.read() → null or { name, mime, b64, size }; element.clear(). Never required.
  // Photos larger than shrinkOver (bytes) are made smaller (longest side 2560 px, JPEG) so they upload fast; if the browser
  // cannot open the photo (e.g. HEIC outside Safari) the original is kept.
  const sizeText = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
  async function shrinkPhoto(f, mime) {
    if (!/^image\/(jpeg|png|webp|heic)$/.test(mime) || typeof createImageBitmap !== 'function') return null;
    try {
      const bmp = await createImageBitmap(f);
      const k = Math.min(1, 2560 / Math.max(bmp.width, bmp.height));
      const c = document.createElement('canvas');
      c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
      const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(bmp, 0, 0, c.width, c.height);
      const blob = await new Promise((res) => c.toBlob(res, 'image/jpeg', 0.85));
      if (!blob || blob.size >= f.size) return null;
      return new File([blob], f.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' });
    } catch { return null; }
  }
  // maxVideo: limit for short videos. link: true adds "Or paste a link" for long videos (Google Drive, WhatsApp…); element.link() → '' or the https link.
  function attachBox({ id = 'att', label = 'Attach a file', hint = 'a document, photo, short video or proof of the work', max = 10 * 1024 * 1024, maxVideo = max, shrinkOver = 2 * 1024 * 1024, onChange, link = false } = {}) {
    const input = h('input', { type: 'file', id, accept: ACCEPT, class: 'qa-file-input', tabindex: '-1', 'aria-hidden': 'true' });
    const choose = h('button', { type: 'button', class: 'qa-choose' }, 'Choose file');
    const review = h('button', { type: 'button', class: 'qa-review', hidden: true, 'aria-expanded': 'false' }, 'Review');
    const del = h('button', { type: 'button', class: 'qa-delete', hidden: true }, 'Delete');
    const name = h('span', { class: 'qa-file-name' });
    const state = h('span', { class: 'inv-hint', role: 'status' });
    const view = h('div', { class: 'qa-preview', hidden: true });
    const linkIn = link ? h('input', { type: 'url', id: `${id}_link`, inputmode: 'url', maxlength: '500', placeholder: 'https://' }) : null;
    const box = h('div', { class: 'qa-attach' }, h('label', { for: id }, label, ' ', h('span', { class: 'inv-opt' }, '(optional)'), hint ? ` — ${hint}` : ''),
      input, h('div', { class: 'qa-file-row' }, choose, review, del, name), state, view,
      linkIn ? h('label', { for: linkIn.id, class: 'qa-link-label' }, 'Or paste a link ', h('span', { class: 'inv-opt' }, `(optional) — for a long video or a big file: Google Drive, WhatsApp, Dropbox, YouTube…`)) : null, linkIn);
    const mimeOf = (f) => f.type || EXT[(f.name.split('.').pop() || '').toLowerCase()] || '';
    let picked = null; let url = null; let busy = null;
    const show = () => {
      choose.textContent = picked ? 'Choose another' : 'Choose file';
      review.hidden = del.hidden = !picked;
      name.textContent = picked ? `${picked.name} · ${sizeText(picked.size)}` : '';
      if (!picked) { view.hidden = true; view.replaceChildren(); review.setAttribute('aria-expanded', 'false'); review.textContent = 'Review'; }
    };
    const clear = (msg = '') => {
      picked = null; input.value = ''; if (url) URL.revokeObjectURL(url); url = null;
      state.textContent = msg; show(); onChange?.(null);
    };
    choose.addEventListener('click', () => input.click());
    del.addEventListener('click', () => clear('File removed. Nothing will be attached.'));
    review.addEventListener('click', () => {
      if (!picked) return;
      if (!view.hidden) { view.hidden = true; review.textContent = 'Review'; review.setAttribute('aria-expanded', 'false'); return; }
      url ||= URL.createObjectURL(picked.file);
      const m = picked.mime;
      view.replaceChildren(
        m.startsWith('image/') ? h('img', { src: url, alt: picked.name }) :
        m.startsWith('audio/') ? h('audio', { controls: true, src: url }) :
        m.startsWith('video/') ? h('video', { controls: true, src: url, playsinline: true, preload: 'metadata' }) :
        m === 'application/pdf' ? h('iframe', { src: url, title: picked.name }) :
        m === 'text/plain' ? h('pre', {}, 'Loading…') :
        h('p', { class: 'inv-hint' }, `${picked.name} (${sizeText(picked.size)}) — this kind of file cannot be shown here; it will be sent as it is.`),
        h('p', { class: 'inv-hint' }, 'If this is the wrong file, press Delete or Choose another.'));
      if (m === 'text/plain') picked.file.text().then((t) => { view.querySelector('pre').textContent = t.slice(0, 5000); });
      view.hidden = false; review.textContent = 'Close review'; review.setAttribute('aria-expanded', 'true');
    });
    input.addEventListener('change', () => {
      const f = input.files[0];
      if (!f) return;
      busy = (async () => {
        const mime = mimeOf(f);
        if (!mime) { clear('Use a PDF, photo, Word or Excel file, text or a recording.'); return; }
        if (url) URL.revokeObjectURL(url); url = null;
        let file = f; let m = mime;
        if (f.size > shrinkOver) { state.textContent = 'Preparing the photo…'; const small = await shrinkPhoto(f, mime); if (small) { file = small; m = 'image/jpeg'; } }
        const lim = m.startsWith('video/') ? maxVideo : max;
        if (m.startsWith('video/') && !VIDEO_OK.test(m)) { clear('Use an MP4 or MOV video, or paste a link to it.'); return; }
        if (file.size > lim) { clear(`Too big (${sizeText(file.size)}): ${m.startsWith('video/') ? 'videos' : 'files'} can be up to ${sizeText(lim)} here.${linkIn ? ' Put it in Google Drive or WhatsApp and paste the link below.' : ' Share a link to it in the message instead.'}`); return; }
        picked = { file, name: file.name, mime: m, size: file.size };
        state.textContent = file !== f ? `Photo made smaller for sending (${sizeText(f.size)} → ${sizeText(file.size)}). Ready to send.` : 'Ready to send. Press Review to check it.';
        show(); view.hidden = true; review.textContent = 'Review';
        onChange?.(await readPicked());
      })();
    });
    const readPicked = async () => {
      if (!picked) return null;
      const b64 = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.onerror = () => rej(new Error('The file could not be read.')); r.readAsDataURL(picked.file); });
      return { name: picked.name, mime: picked.mime, b64, size: picked.size };
    };
    box.read = async () => { if (busy) await busy; return readPicked(); };
    // The chosen file itself (no copy in memory): { file, name, mime, size } or null.
    box.pick = async () => { if (busy) await busy; return picked ? { ...picked } : null; };
    box.link = () => {
      const v = linkIn?.value.trim() ?? '';
      if (!v) return '';
      let u; try { u = new URL(v); } catch { u = null; }
      if (!u || u.protocol !== 'https:' || v.length > 500) { linkIn.focus(); throw new Error('Paste a full link that starts with https://'); }
      return u.href;
    };
    box.clear = () => { clear(); if (linkIn) linkIn.value = ''; };
    show();
    return box;
  }

  // ---------- report period: Today, This week, This month, This year, or own dates ----------
  // periodBar({ id, start = 'week', onChange({ from, to, label }) }) → element; element.range() → { from, to, label }
  const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const niceDay = (s) => new Date(`${s}T12:00:00`).toLocaleDateString('en-CA', { month: 'short', day: 'numeric', year: 'numeric' });
  function periodOf(kind, now = new Date()) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const to = ymd(d);
    if (kind === 'day') return { from: to, to };
    if (kind === 'week') { const m = new Date(d); m.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return { from: ymd(m), to }; } // weeks start on Monday
    if (kind === 'month') return { from: ymd(new Date(d.getFullYear(), d.getMonth(), 1)), to };
    if (kind === 'year') return { from: ymd(new Date(d.getFullYear(), 0, 1)), to };
    return null;
  }
  const PERIODS = [['day', 'Today'], ['week', 'This week'], ['month', 'This month'], ['year', 'This year'], ['custom', 'Choose dates']];
  function periodBar({ id = 'rp', start = 'week', dates: initial = null, onChange } = {}) {
    let kind = start;
    const from = h('input', { type: 'date', id: `${id}_from`, value: initial?.from ?? '' });
    const to = h('input', { type: 'date', id: `${id}_to`, value: initial?.to ?? '' });
    const label = h('p', { class: 'rp-label', role: 'status' });
    const btns = PERIODS.map(([k, l]) => h('button', { type: 'button', class: 'rp-btn', 'data-k': k, 'aria-pressed': 'false' }, l));
    const dates = h('div', { class: 'rp-dates', hidden: true }, h('div', {}, h('label', { for: from.id }, 'From'), from), h('div', {}, h('label', { for: to.id }, 'To'), to));
    const box = h('div', { class: 'card rp' }, h('div', { class: 'rp-seg', role: 'group', 'aria-label': 'Report period' }, btns), dates, label);
    const range = () => {
      const r = kind === 'custom' ? { from: from.value, to: to.value } : periodOf(kind);
      const name = PERIODS.find(([k]) => k === kind)[1];
      return { ...r, kind, label: r.from && r.to ? `${kind === 'custom' ? 'Chosen dates' : name}: ${r.from === r.to ? niceDay(r.from) : `${niceDay(r.from)} – ${niceDay(r.to)}`}` : 'Choose both dates' };
    };
    const set = (k) => {
      if (k === 'custom' && kind !== 'custom') { const r = periodOf(kind); from.value = r.from; to.value = r.to; }
      kind = k;
      btns.forEach((b) => { const on = b.dataset.k === k; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); });
      dates.hidden = k !== 'custom';
      const r = range();
      if (k === 'custom' && r.from && r.to && r.to < r.from) { label.textContent = '"To" must be on or after "From".'; return; }
      label.textContent = r.label;
      if (r.from && r.to) onChange?.(r);
    };
    btns.forEach((b) => b.addEventListener('click', () => set(b.dataset.k)));
    from.addEventListener('change', () => set('custom')); to.addEventListener('change', () => set('custom'));
    box.range = range;
    box.start = () => set(kind);
    return box;
  }

  // ---------- the Quick Assign form ----------
  // opts: { people:[{id,name,role}], brief, voice(field), onSave({assignee, title, project, due, time, notes}) -> Promise }
  function form(opts) {
    const people = opts.people ?? [];
    if (opts.me && !people.some((p) => p.id === opts.me.id)) people.unshift(opts.me);
    const ta = h('textarea', { id: 'qa', value: opts.brief ?? '', placeholder: 'e.g. Sara: translate the computer manual, project Atlas, by December 18 at 4 pm\nیا: فرشید، ترجمهٔ راهنمای کامپیوتر، پروژه اطلس، تا ۱۸ دسامبر ساعت ۴ بعد از ظهر' });
    const F = {
      // From (sender): you by default; type or pick another team member if you assign on their behalf.
      sender: h('input', { id: 'qs', list: 'qp_list', autocomplete: 'off', value: opts.me?.name ?? '' }),
      // To (receiver): type a name or pick one from the list (both work); it must be someone in your team.
      person: h('input', { id: 'qp', list: 'qp_list', autocomplete: 'off', placeholder: 'Type a name or choose' }),
      title: h('input', { id: 'qt' }),
      due: h('input', { id: 'qd', type: 'date' }),
      time: h('input', { id: 'qh', type: 'time' }),
      project: h('input', { id: 'qj', placeholder: 'optional' }),
      notes: h('textarea', { id: 'qn', placeholder: 'Your full instruction is kept here for the person' }),
    };
    const list = h('datalist', { id: 'qp_list' }, people.map((p) => h('option', { value: p.name }, p.role ?? '')));
    // The typed or picked name → the team member it means (same name, or the same name in the other script).
    const whoIs = (txt) => {
      const t = String(txt ?? '').trim();
      if (!t) return null;
      return people.find((p) => p.name.toLowerCase() === t.toLowerCase())
        ?? people.find((p) => { const a = t.split(/\s+/); const b = p.name.split(/\s+/); return a.length <= b.length && a.every((w, i) => sound(w) && sound(w) === sound(b[i])); })
        ?? null;
    };
    const addBtn = h('button', { type: 'button', class: 'qa-add' }, 'Add to team');
    addBtn.addEventListener('click', async () => {
      addBtn.disabled = true;
      try {
        const p = await opts.onAddPerson(F.person.value.trim());
        people.push(p); list.append(h('option', { value: p.name }, p.role ?? ''));
        F.person.value = p.name; touched.add('person'); if (ta.value.trim()) fill(); else check();
      } catch (e) { out.replaceChildren(h('div', { class: 'notice error', role: 'alert' }, e.message)); }
      finally { addBtn.disabled = false; }
    });
    const touched = new Set();
    Object.entries(F).forEach(([k, el]) => el.addEventListener('input', () => touched.add(k)));
    F.person.addEventListener('change', () => touched.add('person'));
    const box = (k, label, req, full) => h('div', { class: `inv-field${full ? ' full' : ''}` }, h('label', { for: F[k].id }, label + (req ? ' *' : '')), F[k], req ? h('span', { class: 'inv-req' }, 'Required') : null);
    const banner = h('div', { class: 'inv-banner', role: 'alert', hidden: true });
    const heard = h('p', { class: 'inv-hint', role: 'status' });
    const out = h('div');
    function check() {
      const miss = [];
      const flag = (k, bad, what) => { F[k].closest('.inv-field').classList.toggle('missing', bad); if (bad) miss.push(what); };
      const from = whoIs(F.sender.value);
      flag('sender', !from, F.sender.value.trim() ? 'from (not in your team)' : 'from');
      const who = whoIs(F.person.value);
      flag('person', !who, F.person.value.trim() ? 'receiver (not in your team)' : 'receiver');
      const req = F.person.closest('.inv-field').querySelector('.inv-req');
      const typed = F.person.value.trim();
      const state = typed && !who ? `new:${typed}` : 'req';
      if (req.dataset.state !== state) { // redraw only on change, so a click on "Add to team" is not lost
        req.dataset.state = state;
        req.replaceChildren(...(typed && !who ? (opts.onAddPerson ? [`${typed} is not in your team yet. `, addBtn] : ['Not in your team — choose from the list, or invite them in Settings → People']) : ['Required']));
      }
      flag('title', !F.title.value.trim(), 'task');
      flag('due', !F.due.value, 'deadline day');
      banner.hidden = !miss.length;
      banner.textContent = miss.length ? `Not ready yet — fill the red fields: ${miss.join(', ')}.` : '';
      return miss;
    }
    // Fill the form from the sentence, live, without overwriting anything the manager changed by hand.
    function fill() {
      const p = parse(ta.value, people);
      const set = (k, v) => { if (v != null && !touched.has(k)) F[k].value = v; };
      set('person', people.find((x) => x.id === p.assignee)?.name ?? '');
      set('title', p.title ?? '');
      set('due', p.due ?? '');
      set('time', p.time ?? '');
      set('project', p.project ?? '');
      set('notes', ta.value.trim());
      const who = people.find((x) => x.id === p.assignee)?.name;
      heard.textContent = ta.value.trim() ? `Understood: ${[who && `to ${who}`, p.title && `task "${p.title}"`, p.project && `project ${p.project}`, p.due && `deadline ${p.due}${p.time ? ` ${p.time}` : ''}`].filter(Boolean).join(' · ') || 'nothing yet — keep going or fill the form'}` : '';
      check();
    }
    let timer;
    ta.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(fill, 150); });
    const att = attachBox({ id: 'qf', hint: 'instructions, a document, photo or short video for the person', max: opts.maxFile, maxVideo: opts.maxVideo ?? opts.maxFile, link: true });
    const save = h('button', { type: 'button', class: 'primary' }, 'Assign task');
    save.addEventListener('click', async () => {
      if (check().length) { banner.scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
      save.disabled = true;
      try { await opts.onSave({ sender: whoIs(F.sender.value).id, assignee: whoIs(F.person.value).id, title: F.title.value.trim(), project: F.project.value.trim(), due: F.due.value, time: F.time.value, notes: F.notes.value.trim(), file: await att.pick(), link: att.link() }); }
      catch (e) { out.replaceChildren(h('div', { class: 'notice error', role: 'alert' }, `Not assigned yet: ${e.message}`)); }
      finally { save.disabled = false; }
    });
    const root = h('div', {},
      h('div', { class: 'card command' }, h('label', { for: 'qa' }, 'Say or type who should do what, and by when — the form fills itself'), ta, opts.voice ? opts.voice(ta) : null, heard),
      h('div', { class: 'card sd-inv' }, h('div', { class: 'inv-grid qa-grid' }, box('sender', 'From (sender)', true), box('person', 'To (receiver)', true), list, h('div', {}), box('due', 'Deadline day', true), box('time', 'Time'), h('div', {}), box('title', 'Task', true, true), box('project', 'Project'), box('notes', 'Notes for the person', false, true)),
        att, banner, out, h('div', { class: 'row' }, save)));
    root.addEventListener('change', check);
    root.addEventListener('input', check);
    if (ta.value) fill(); else check();
    return root;
  }

  // ---------- one link, one Copy button ----------
  function linkCard({ title = 'Send to the person', link, hint, noLink, onCopied }) {
    const note = h('span', { class: 'inv-hint', role: 'status' });
    if (!link) return h('div', { class: 'card inv-send' }, h('h2', {}, title), noLink ?? null);
    const btn = h('button', { type: 'button', class: 'primary' }, 'Copy task link');
    btn.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(link); note.textContent = 'Copied. Paste it in WhatsApp, Messenger, email or any app.'; onCopied?.(); }
      catch { note.textContent = 'Copy was blocked: select the link and copy it.'; }
    });
    return h('div', { class: 'card inv-send' }, h('h2', {}, title), h('input', { id: 'task_link', value: link, readonly: true, 'aria-label': 'Task link', onfocus: (e) => e.target.select() }),
      h('div', { class: 'row' }, btn, note), hint ? h('p', { class: 'inv-hint' }, hint) : null);
  }

  const OUTCOME = { assigned: 'Assigned', start: 'Started', submit: 'Done — sent for approval', partial: 'Partly done', failed: 'Could not do it', reply: 'Comment', message: 'Comment',
    file: 'File', link: 'Link', unfile: 'File removed', voice: 'Voice message', approve: 'Approved', return: 'Returned with changes', cancel: 'Cancelled', reopen: 'Reopened', edited: 'Changed' };
  // What the receiver can answer.
  const ANSWERS = [['done', 'Done — solved'], ['partial', 'Partly done — some is left'], ['failed', 'Could not do it'], ['comment', 'Just a comment']];
  // A chosen file as base64 (for editions that keep files in their database).
  const toB64 = (f) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.onerror = () => rej(new Error('The file could not be read.')); r.readAsDataURL(f); });
  window.SocialDeskAssign = { parse, sound, form, linkCard, attachBox, toB64, periodBar, periodOf, OUTCOME, ANSWERS };
})();
