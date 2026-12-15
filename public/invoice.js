'use strict';
// Social Desk Management — the simple quote/invoice form and the "Send to customer" panel, shared by
// both editions (copied into public/ and the Claude app by build.mjs). One tax choice per document,
// from the company's province; only what a Canadian small business needs on the page.
(() => {
  // GST/HST by province or territory (CRA rates; Nova Scotia 14% from April 1, 2025).
  // PST, RST and QST are separate provincial taxes and are not added by this simple form.
  const PROVINCES = {
    AB: ['Alberta', 'GST', '5'], BC: ['British Columbia', 'GST', '5'], MB: ['Manitoba', 'GST', '5'], NB: ['New Brunswick', 'HST', '15'],
    NL: ['Newfoundland and Labrador', 'HST', '15'], NS: ['Nova Scotia', 'HST', '14'], NT: ['Northwest Territories', 'GST', '5'], NU: ['Nunavut', 'GST', '5'],
    ON: ['Ontario', 'HST', '13'], PE: ['Prince Edward Island', 'HST', '15'], QC: ['Quebec', 'GST', '5'], SK: ['Saskatchewan', 'GST', '5'], YT: ['Yukon', 'GST', '5'],
  };
  const taxFor = (province) => { const p = PROVINCES[province] ?? PROVINCES.ON; return { label: p[1], rate: p[2], province: p[0] }; };

  // ---------- money, in whole cents (same rounding as the totals on issued documents) ----------
  const clean = (v) => String(v ?? '').replace(/[$\s,%]/g, '');
  const scaled = (v, places) => { const s = clean(v); if (!new RegExp(`^\\d{1,10}(\\.\\d{1,${places}})?$`).test(s)) return null; const [i, f = ''] = s.split('.'); return Number(i + f.padEnd(places, '0')); };
  const half = (n, d) => Math.floor((n * 2 + d) / (2 * d));
  function lineCents(l) { const q = scaled(l.quantity, 3); const p = scaled(l.unit_price, 2); return q == null || p == null ? null : half(q * p, 1000); }
  function totals(lines, taxMode, province) {
    const t = taxFor(province);
    const r = scaled(t.rate, 4);
    let sub = 0; let tax = 0;
    for (const l of lines) { const n = lineCents(l); if (n == null) continue; sub += n; if (taxMode === 'gst_hst') tax += half(n * r, 1000000); }
    return { subtotal: sub, tax, total: sub + tax, label: `${t.label} ${t.rate}%` };
  }
  const money = (c) => '$' + (c / 100).toLocaleString('en-CA', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  // What must be true before a document is issued (Canadian GST/HST invoice rules, simplified).
  function issueProblems({ taxMode, totalCents, client, company }) {
    const out = [];
    if (!company?.legal_name) out.push('Add your company name in Settings → Company profile.');
    if (!company?.address) out.push('Add your company address in Settings → Company profile.');
    if (taxMode === 'gst_hst' && !company?.gst_hst) out.push('To charge GST/HST, add your GST/HST number in Quotes & Invoices → Invoice settings, or choose "No tax".');
    if (totalCents >= 50000 && !client?.name) out.push('From $500, the customer name must be on the document.');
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

  // ---------- the form ----------
  // opts: { doc: { kind, client:{name,contact,address}, issued, until, lines:[{description,quantity,unit_price}], tax_mode, notes },
  //         company: { gst_hst, province, legal_name }, kindLocked, voice(field), onSave(values) -> Promise, onCancel(), prefilled }
  function form(opts) {
    const d = opts.doc ?? {};
    const co = opts.company ?? {};
    const tx = taxFor(co.province);
    let kind = d.kind ?? 'invoice';
    const kindBtns = ['quote', 'invoice'].map((k) => h('button', { type: 'button', 'aria-pressed': String(k === kind), disabled: opts.kindLocked && k !== kind, onclick: () => { kind = k; kindBtns.forEach((b, i) => b.setAttribute('aria-pressed', String(['quote', 'invoice'][i] === kind))); untilLabel.textContent = kind === 'quote' ? 'Valid until *' : 'Payment due *'; check(); } }, k === 'quote' ? 'Quote' : 'Invoice'));
    const inp = (id, value, attrs = {}) => h('input', { id, value: value ?? '', autocomplete: 'off', ...attrs });
    const F = {
      name: inp('inv_name', d.client?.name, { autocomplete: 'name' }),
      contact: inp('inv_contact', d.client?.contact, { placeholder: 'email or phone' }),
      address: inp('inv_address', d.client?.address),
      issued: inp('inv_issued', d.issued, { type: 'date' }),
      until: inp('inv_until', d.until, { type: 'date' }),
      notes: h('textarea', { id: 'inv_notes', value: d.notes ?? '', placeholder: 'e.g. 50% deposit to start. Pay by e-Transfer to billing@yourcompany.ca' }),
    };
    const untilLabel = h('label', { for: 'inv_until' }, kind === 'quote' ? 'Valid until *' : 'Payment due *');
    const fieldBox = (label, el, req) => h('div', { class: 'inv-field', 'data-req': req ? '1' : null }, typeof label === 'string' ? h('label', { for: el.id }, label) : label, el, req ? h('span', { class: 'inv-req' }, 'Required') : null);
    const rows = h('div', { class: 'inv-lines' });
    const addLine = (l = {}) => {
      const desc = h('input', { value: l.description ?? '', 'aria-label': 'Description', placeholder: 'What you provide' });
      const qty = h('input', { value: l.quantity ?? '1', inputmode: 'decimal', 'aria-label': 'Quantity' });
      const price = h('input', { value: l.unit_price ?? '', inputmode: 'decimal', 'aria-label': 'Price', placeholder: '0.00' });
      const amt = h('span', { class: 'inv-amt' });
      const row = h('div', { class: 'inv-line' },
        h('div', { class: 'inv-field inv-desc', 'data-req': '1' }, desc, h('span', { class: 'inv-req' }, 'Required')),
        h('div', { class: 'inv-field inv-qty', 'data-req': '1' }, qty, h('span', { class: 'inv-req' }, 'Required')),
        h('div', { class: 'inv-field inv-price', 'data-req': '1' }, price, h('span', { class: 'inv-req' }, 'Required')),
        amt, h('button', { type: 'button', class: 'inv-del', 'aria-label': 'Remove item', onclick: () => { if (rows.children.length > 1) { row.remove(); check(); } } }, '×'));
      row.read = () => ({ description: desc.value.trim(), quantity: clean(qty.value), unit_price: clean(price.value) });
      row.parts = { desc, qty, price, amt };
      rows.append(row);
      return row;
    };
    (d.lines?.length ? d.lines : [{}]).forEach(addLine);
    const registered = !!co.gst_hst;
    const tax = h('select', { id: 'inv_tax' },
      h('option', { value: 'none' }, 'No tax (not registered for GST/HST)'),
      h('option', { value: 'gst_hst' }, `${tx.label} ${tx.rate}% (${tx.province})`));
    tax.value = d.tax_mode ?? (registered ? 'gst_hst' : 'none');
    const taxHint = h('p', { class: 'inv-hint' });
    const totalsBox = h('div', { class: 'inv-totals' });
    const banner = h('div', { class: 'inv-banner', role: 'alert', hidden: true });
    const out = h('div');
    const read = () => ({ kind, client: { name: F.name.value.trim(), contact: F.contact.value.trim(), address: F.address.value.trim() }, issued: F.issued.value, until: F.until.value,
      lines: [...rows.children].map((r) => r.read()), tax_mode: tax.value, notes: F.notes.value.trim() });
    function check() {
      const v = read();
      const missing = [];
      const flag = (el, bad, what) => { el.closest('.inv-field')?.classList.toggle('missing', bad); if (bad) missing.push(what); };
      flag(F.name, !v.client.name, 'customer name');
      flag(F.issued, !v.issued, 'date');
      flag(F.until, !v.until || (v.issued && v.until < v.issued), v.until ? 'due date (not before the date)' : 'due date');
      [...rows.children].forEach((r, i) => {
        const l = r.read();
        flag(r.parts.desc, !l.description, `item ${i + 1} description`);
        flag(r.parts.qty, scaled(l.quantity, 3) == null || scaled(l.quantity, 3) === 0, `item ${i + 1} quantity`);
        flag(r.parts.price, scaled(l.unit_price, 2) == null, `item ${i + 1} price`);
        const c = lineCents(l); r.parts.amt.textContent = c == null ? '' : money(c);
      });
      const t = totals(v.lines, v.tax_mode, co.province);
      totalsBox.replaceChildren(...[h('div', {}, h('span', {}, 'Subtotal'), h('span', {}, money(t.subtotal))),
        v.tax_mode === 'gst_hst' ? h('div', {}, h('span', {}, t.label), h('span', {}, money(t.tax))) : null,
        h('div', { class: 'grand' }, h('span', {}, 'Total (CAD)'), h('span', {}, money(t.total)))].filter(Boolean));
      taxHint.textContent = v.tax_mode === 'gst_hst'
        ? (registered ? `Your GST/HST number ${co.gst_hst} is printed on the ${kind}.` : 'You have no GST/HST number in Invoice settings yet: you can save, but add it before issuing.')
        : 'Small businesses with under $30,000 of taxable sales in four quarters usually are not registered and charge no GST/HST.';
      banner.hidden = !missing.length;
      banner.textContent = missing.length ? `Not saved yet — fill the red fields: ${missing.join(', ')}.` : '';
      return missing;
    }
    const save = h('button', { type: 'button', class: 'primary' }, opts.saveLabel ?? 'Save draft');
    save.addEventListener('click', async () => {
      if (check().length) { banner.scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
      save.disabled = true;
      try { await opts.onSave(read()); out.replaceChildren(); } catch (e) { out.replaceChildren(h('div', { class: 'notice error', role: 'alert' }, `Not saved yet: ${e.message}`)); } finally { save.disabled = false; }
    });
    const root = h('div', { class: 'card sd-inv' },
      opts.prefilled ? h('div', { class: 'notice info' }, 'Filled from your request. Check it, then save.') : null,
      h('div', { class: 'sd-seg inv-kind', role: 'group', 'aria-label': 'Document type' }, kindBtns),
      h('h3', {}, 'Customer'),
      h('div', { class: 'inv-grid' }, fieldBox('Name *', F.name, true), fieldBox('Email or phone', F.contact), fieldBox('Address (optional)', F.address)),
      h('div', { class: 'inv-grid' }, fieldBox('Date *', F.issued, true), fieldBox(untilLabel, F.until, true)),
      h('h3', {}, 'Items'),
      h('div', { class: 'inv-line inv-head', 'aria-hidden': 'true' }, h('span', {}, 'Description *'), h('span', {}, 'Qty *'), h('span', {}, 'Price *'), h('span', {}, 'Amount'), h('span', {})),
      rows, h('button', { type: 'button', class: 'inv-add', onclick: () => { addLine().parts.desc.focus(); check(); } }, '+ Add item'),
      h('div', { class: 'inv-bottom' },
        h('div', { class: 'inv-left' }, h('label', { for: 'inv_tax' }, 'Tax'), tax, taxHint, h('label', { for: 'inv_notes' }, 'Notes and payment terms (printed)'), F.notes, opts.voice ? opts.voice(F.notes) : null),
        totalsBox),
      banner, out, h('div', { class: 'row' }, save, opts.onCancel ? h('button', { type: 'button', onclick: opts.onCancel }, 'Cancel') : null));
    root.addEventListener('input', () => check());
    root.addEventListener('change', () => check());
    check(); // what is still missing shows from the start
    return root;
  }

  // ---------- send to customer: two buttons, Copy and Share ----------
  // opts: { kind, number, client:{name,contact}, totalCents, until, company, link, linkNote, pdfFile: async () => File|null, onSent(), answers }
  // Share opens the device's own share sheet (WhatsApp, Messenger, email, any app). Where a browser has none,
  // a short list of apps opens instead. The person presses send in that app; Social Desk never sends by itself.
  function sendPanel(opts) {
    const what = opts.kind === 'quote' ? 'quote' : 'invoice';
    const email = (opts.client?.contact ?? '').match(/[^\s@,;·]+@[^\s@,;·]+\.[^\s@,;·]+/)?.[0] ?? '';
    const phone = (opts.client?.contact ?? '').replace(email, '').replace(/[^\d+]/g, '');
    const title = `${what[0].toUpperCase() + what.slice(1)} ${opts.number} from ${opts.company}`;
    const ask = opts.kind === 'quote' ? (opts.link ? 'You can view and accept it here:' : 'Please reply "I accept" to approve it.') : (opts.link ? 'You can view it here:' : '');
    const text = [`Hello ${opts.client?.name ?? ''},`, '', `Here is ${what} ${opts.number} from ${opts.company}: ${money(opts.totalCents)} CAD, ${opts.kind === 'quote' ? 'valid until' : 'due'} ${opts.until}.`, ask, opts.link ?? '', '', 'Thank you!']
      .filter((l, i, a) => l !== '' || a[i - 1] !== '').join('\n');
    const note = h('span', { class: 'inv-hint', role: 'status' });
    const sent = () => { try { opts.onSent?.(); } catch { /* recording is best effort */ } };
    const enc = encodeURIComponent;
    const apps = h('div', { class: 'inv-apps', hidden: true },
      [['WhatsApp', `https://wa.me/${phone.replace(/^\+/, '')}?text=${enc(text)}`], ['Messenger', `fb-messenger://share/?link=${enc(opts.link ?? '')}`, !opts.link],
        ['Telegram', `https://t.me/share/url?url=${enc(opts.link ?? '')}&text=${enc(text)}`], ['Email', `mailto:${enc(email)}?subject=${enc(title)}&body=${enc(text)}`],
        ['Text message', `sms:${phone}?&body=${enc(text)}`]]
        .filter(([, , hide]) => !hide).map(([label, href]) => h('a', { class: 'button-link', href, target: '_blank', rel: 'noopener', onclick: sent }, label)));
    const copyBtn = h('button', { type: 'button', class: 'primary' }, opts.link ? 'Copy link' : 'Copy message');
    copyBtn.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(opts.link ?? text); note.textContent = opts.link ? 'Link copied — paste it in any chat or email.' : 'Message copied.'; sent(); }
      catch { note.textContent = 'Copy was blocked here: use Share instead.'; }
    });
    const shareBtn = h('button', { type: 'button', class: 'inv-share' }, 'Share…');
    shareBtn.addEventListener('click', async () => {
      const data = { title, text: opts.link ? text.replace(opts.link, '').trim() : text, ...(opts.link ? { url: opts.link } : {}) };
      try {
        const file = opts.pdfFile ? await opts.pdfFile().catch(() => null) : null;
        if (file && navigator.canShare?.({ files: [file] })) data.files = [file];
        if (navigator.share && (!navigator.canShare || navigator.canShare(data))) { await navigator.share(data); sent(); return; }
      } catch (e) { if (e?.name === 'AbortError') return; }
      apps.hidden = !apps.hidden; // no share sheet here: pick the app
    });
    return h('div', { class: 'card inv-send' }, h('h2', {}, 'Send to customer'),
      opts.link ? h('input', { id: 'send_link', value: opts.link, readonly: true, 'aria-label': 'Customer link', onfocus: (e) => e.target.select() }) : opts.linkNote ?? null,
      h('div', { class: 'row' }, copyBtn, shareBtn, note), apps,
      h('p', { class: 'inv-hint' }, `Share opens WhatsApp, Messenger, email or any app on your device with the ${what} ready; you press send there.`),
      opts.answers ?? null);
  }

  window.SocialDeskInvoice = { PROVINCES, taxFor, totals, lineCents, money, clean, issueProblems, form, sendPanel };
})();
