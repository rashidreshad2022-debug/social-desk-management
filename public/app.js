'use strict';
// Social Desk Dashboard — standalone web client. All records live on the server; nothing business-related
// is kept in browser storage. Routes: #/c/<companyId>/<module>[/<sub>[/<id>]]
(() => {
  const $app = document.getElementById('app');
  let me = null;
  let navOpen = false;

  // ---------- helpers ----------
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs ?? {})) {
      if (v == null || v === false) continue;
      if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'class') el.className = v;
      else if (k === 'value') el.value = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid instanceof Node ? kid : String(kid));
    return el;
  }
  const add = (el, ...kids) => el.append(...kids.flat().filter((k) => k != null && k !== false));
  const money = (c) => (c < 0 ? '-' : '') + '$' + (Math.abs(c) / 100).toLocaleString('en-CA', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const today = () => new Date().toLocaleDateString('en-CA');
  const plusDays = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return d.toLocaleDateString('en-CA'); };
  const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2));

  async function api(path, opts = {}) {
    const headers = { Accept: 'application/json', ...(opts.headers ?? {}) };
    if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
    if (opts.method && opts.method !== 'GET' && me?.csrf) headers['X-CSRF-Token'] = me.csrf;
    const res = await fetch(path, { method: opts.method ?? 'GET', headers, body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined, credentials: 'same-origin' });
    if (opts.raw && res.ok) return res;
    const data = res.headers.get('content-type')?.includes('json') ? await res.json() : null;
    if (!res.ok) throw Object.assign(new Error(data?.error ?? `Request failed (${res.status})`), { status: res.status });
    return data;
  }
  const notice = (kind, text) => h('div', { class: `notice ${kind}`, role: kind === 'error' ? 'alert' : 'status' }, text);
  function busy(btn, fn) {
    return async (ev) => {
      ev?.preventDefault?.();
      if (btn.disabled) return;
      btn.disabled = true;
      try { await fn(); } finally { btn.disabled = false; }
    };
  }
  async function openPdf(path, opts) {
    const win = window.open('', '_blank');
    try {
      const res = await api(path, { ...opts, raw: true });
      const url = URL.createObjectURL(await res.blob());
      if (win) win.location = url; else location.href = url;
    } catch (e) { win?.close(); alert(e.message); }
  }

  // ---------- routing ----------
  function route() {
    const parts = location.hash.replace(/^#\/?/, '').split('/');
    if (parts[0] === 'c' && parts[1]) return { company: parts[1], module: parts[2] || 'home', sub: parts[3] || '', id: parts[4] || '' };
    return { company: null, module: 'home', sub: '', id: '' };
  }
  const go = (cid, ...p) => { location.hash = `#/c/${cid}/${p.join('/')}`; };

  async function start() {
    const token = new URLSearchParams(location.search).get('token');
    if (location.pathname === '/activate' && token) return renderActivate(token);
    try { me = await api('/api/me'); } catch (e) { if (e.status === 401) return renderLogin(); throw e; }
    if (!me.companies.length) { $app.replaceChildren(h('main', {}, notice('warn', 'Your account is not a member of any company yet.'))); return; }
    window.addEventListener('hashchange', render);
    render();
  }

  // ---------- auth screens ----------
  function renderLogin(msg) {
    const email = h('input', { type: 'email', id: 'email', autocomplete: 'username', required: true });
    const pw = h('input', { type: 'password', id: 'pw', autocomplete: 'current-password', required: true });
    const out = h('div');
    const btn = h('button', { class: 'primary', type: 'submit' }, 'Sign in');
    const form = h('form', { class: 'card' }, h('h1', {}, 'Social Desk'), h('p', { class: 'sub-title' }, 'Sign in to your business workspace.'),
      msg ? notice('info', msg) : null,
      h('div', {}, h('label', { for: 'email' }, 'Email'), email), h('div', {}, h('label', { for: 'pw' }, 'Password'), pw), out, btn);
    form.addEventListener('submit', busy(btn, async () => {
      try { await api('/api/login', { method: 'POST', body: { email: email.value, password: pw.value } }); location.hash = ''; location.reload(); }
      catch (e) { out.replaceChildren(notice('error', e.message)); }
    }));
    $app.replaceChildren(h('div', { class: 'auth' }, form));
    email.focus();
  }

  async function renderActivate(token) {
    let inv;
    try { inv = await api(`/api/invitation?token=${encodeURIComponent(token)}`); }
    catch (e) { $app.replaceChildren(h('div', { class: 'auth' }, h('div', { class: 'card' }, h('h1', {}, 'Link not usable'), notice('error', e.message), h('a', { href: '/' }, 'Go to sign in')))); return; }
    const name = h('input', { id: 'nm', autocomplete: 'name' });
    const company = h('input', { id: 'co', autocomplete: 'organization' });
    const pw = h('input', { type: 'password', id: 'pw', autocomplete: inv.account_exists ? 'current-password' : 'new-password', minlength: '12' });
    const out = h('div');
    const btn = h('button', { class: 'primary', type: 'submit' }, inv.kind === 'activation' ? 'Create my workspace' : 'Join company');
    const form = h('form', { class: 'card' },
      h('h1', {}, inv.kind === 'activation' ? 'Activate Social Desk' : `Join ${inv.company}`),
      h('p', { class: 'sub-title' }, inv.kind === 'activation' ? `Activation for ${inv.email}. You will own this workspace and its data.` : `Invitation for ${inv.email} as ${inv.role}.`),
      inv.account_exists ? notice('info', 'You already have a Social Desk account. Enter its password to accept.') : h('div', {}, h('label', { for: 'nm' }, 'Your name'), name),
      inv.kind === 'activation' ? h('div', {}, h('label', { for: 'co' }, 'Company legal name'), company) : null,
      h('div', {}, h('label', { for: 'pw' }, inv.account_exists ? 'Password' : 'Choose a password (12+ characters)'), pw), out, btn);
    form.addEventListener('submit', busy(btn, async () => {
      try {
        await api('/api/activate', { method: 'POST', body: { token, name: name.value, company_name: company.value, password: pw.value } });
        location.replace('/');
      } catch (e) { out.replaceChildren(notice('error', e.message)); }
    }));
    $app.replaceChildren(h('div', { class: 'auth' }, form));
  }

  // ---------- shell ----------
  const NAV = [
    ['home', 'Home'],
    ['billing', 'Quotes & Invoices', [['chat', 'Chat'], ['', 'Dashboard']]],
    ['team', 'Team Work Center'], ['website', 'Website Content Management'], ['email', 'Email Desk'],
    ['posts', 'Posts & Scheduling'], ['marketplace', 'Marketplace'], ['video', 'Video Editing'],
    ['|', 'Workspace'], ['connections', 'Connections'], ['approvals', 'Approvals'], ['activity', 'Activity'], ['settings', 'Settings'],
  ];

  function render() {
    const r = route();
    const company = me.companies.find((c) => c.id === r.company);
    if (!company) return go(me.companies[0].id, 'home');
    const modState = Object.fromEntries(me.modules.map((m) => [m.key, m]));
    const links = [];
    for (const [key, label, subs] of NAV) {
      if (key === '|') { links.push(h('div', { class: 'group' }, label)); continue; }
      const planned = modState[key]?.state === 'planned';
      links.push(h('a', { href: `#/c/${company.id}/${key}`, 'aria-current': r.module === key && !subs ? 'page' : null, onclick: () => { navOpen = false; } },
        label, planned ? h('span', { class: 'tag' }, `Phase ${modState[key].phase}`) : null));
      for (const [s, sl] of subs ?? []) {
        links.push(h('a', { class: 'sub', href: `#/c/${company.id}/${key}${s ? '/' + s : ''}`, 'aria-current': r.module === key && (r.sub === s || (s === '' && r.sub === 'doc')) ? 'page' : null, onclick: () => { navOpen = false; } }, sl));
      }
    }
    const switcher = h('select', { 'aria-label': 'Active company', onchange: (e) => go(e.target.value, r.module) },
      me.companies.map((c) => h('option', { value: c.id, selected: c.id === company.id }, `${c.name} (${c.role})`)));
    const logout = h('button', {}, 'Sign out');
    logout.addEventListener('click', busy(logout, async () => { await api('/api/logout', { method: 'POST', body: {} }); location.hash = ''; location.reload(); }));
    const nav = h('nav', { class: `side${navOpen ? ' open' : ''}`, 'aria-label': 'Social Desk' }, h('div', { class: 'brand' }, 'Social Desk Dashboard'), switcher, ...links,
      h('div', { class: 'who' }, me.user.name, h('br'), h('span', { class: 'hint' }, me.user.email), logout));
    const main = h('main', { id: 'main' }, h('button', { class: 'menu-btn', 'aria-expanded': String(navOpen), onclick: () => { navOpen = !navOpen; render(); } }, '☰ Menu'));
    $app.replaceChildren(h('div', { class: 'shell' }, nav, main));
    const ctx = { company, r, main };
    if (!company.licence_active && r.module !== 'settings') { add(main, notice('warn', 'This workspace licence is not active. Your records are kept. The owner can export them from Settings.')); return; }
    const view = { home: viewHome, billing: viewBilling, activity: viewActivity, settings: viewSettings }[r.module] ?? viewPlanned;
    view(ctx).catch((e) => add(main, notice('error', e.message)));
  }

  // ---------- Home ----------
  async function viewHome({ company, main }) {
    const s = await api(`/api/companies/${company.id}/summary`);
    add(main, h('h1', {}, 'Home'), h('p', { class: 'sub-title' }, `${company.name} · signed in as ${company.role}`),
      h('div', { class: 'tiles' },
        tile(s.drafts, 'Quote/invoice drafts'), tile(s.open_quotes, 'Quotes awaiting answer'), tile(s.overdue, 'Overdue invoices'), tile(money(s.outstanding_cents), 'Outstanding balance')),
      h('h2', {}, 'Recent quotes & invoices'), docTable(company, s.recent),
      h('h2', {}, 'Modules'), h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Module'), h('th', {}, 'Status in this app'))),
        h('tbody', {}, me.modules.map((m) => h('tr', {}, h('td', {}, h('a', { href: `#/c/${company.id}/${m.key}` }, m.name)),
          h('td', {}, h('span', { class: `badge ${m.state}` }, m.state === 'live' ? 'Working' : `Planned · Phase ${m.phase}`)))))));
  }
  const tile = (n, l) => h('div', { class: 'tile' }, h('div', { class: 'n' }, n), h('div', { class: 'l' }, l));

  function statusBadges(d) {
    return [h('span', { class: `badge ${d.status}` }, d.status), d.overdue ? h('span', { class: 'badge overdue' }, ' overdue') : null];
  }
  function docTable(company, rows) {
    if (!rows.length) return h('div', { class: 'card empty' }, 'No quotes or invoices yet.');
    return h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Type'), h('th', {}, 'Number'), h('th', {}, 'Customer'), h('th', {}, 'Status'), h('th', { class: 'num' }, 'Total'), h('th', { class: 'num' }, 'Balance'), h('th', {}, 'Updated'))),
      h('tbody', {}, rows.map((d) => h('tr', { class: 'click', tabindex: '0', onclick: () => go(company.id, 'billing', 'doc', d.id), onkeydown: (e) => { if (e.key === 'Enter') go(company.id, 'billing', 'doc', d.id); } },
        h('td', {}, d.kind === 'quote' ? 'Quote' : 'Invoice'), h('td', {}, d.number ?? '—'), h('td', {}, d.client.name), h('td', {}, statusBadges(d)),
        h('td', { class: 'num' }, money(d.total_cents)), h('td', { class: 'num' }, d.kind === 'invoice' ? money(d.balance_cents) : '—'), h('td', {}, d.updated_at.slice(0, 10))))));
  }

  // ---------- Quotes & Invoices ----------
  async function viewBilling(ctx) {
    if (ctx.r.sub === 'chat') return billingChat(ctx);
    if (ctx.r.sub === 'doc' && ctx.r.id) return billingDoc(ctx);
    if (ctx.r.sub === 'new') return billingEditor(ctx, null, JSON.parse(sessionStorage.getItem('sd-prefill') ?? 'null'));
    return billingList(ctx);
  }

  async function billingList({ company, main }) {
    const q = h('input', { type: 'search', placeholder: 'Search by number or customer', 'aria-label': 'Search' });
    const kind = h('select', { 'aria-label': 'Type' }, h('option', { value: '' }, 'All types'), h('option', { value: 'quote' }, 'Quotes'), h('option', { value: 'invoice' }, 'Invoices'));
    const status = h('select', { 'aria-label': 'Status' }, ['', 'draft', 'issued', 'sent', 'accepted', 'paid', 'void'].map((s) => h('option', { value: s }, s || 'All statuses')));
    const list = h('div');
    const load = async () => list.replaceChildren(docTable(company, await api(`/api/companies/${company.id}/documents?q=${encodeURIComponent(q.value)}&kind=${kind.value}&status=${status.value}`)));
    q.addEventListener('input', load); kind.addEventListener('change', load); status.addEventListener('change', load);
    const canWrite = ['owner', 'admin', 'manager'].includes(company.role);
    add(main, h('div', { class: 'row' }, h('div', {}, h('h1', {}, 'Quotes & Invoices'), h('p', { class: 'sub-title' }, 'Dashboard · every record is saved on the server and opens on any device.')), h('div', { class: 'spacer' }),
      canWrite ? h('button', { onclick: () => go(company.id, 'billing', 'chat') }, 'Chat') : null,
      canWrite ? h('button', { class: 'primary', onclick: () => { sessionStorage.removeItem('sd-prefill'); go(company.id, 'billing', 'new'); } }, 'New quote or invoice') : null),
    h('div', { class: 'row card' }, h('div', { class: 'spacer' }, q), kind, status), list);
    await load();
  }

  async function billingChat({ company, main }) {
    const ta = h('textarea', { id: 'instr', placeholder: 'e.g. Create an invoice for Harbour Home for $520, due January 15, 2027\nیا: یک پیش‌فاکتور برای شرکت نمونه به مبلغ ۳۰۰ دالر' });
    const out = h('div');
    const btn = h('button', { class: 'primary' }, 'Prepare editable draft');
    btn.addEventListener('click', () => {
      const p = window.SocialDeskParser.parseInstruction(ta.value);
      if (!p.kind) { out.replaceChildren(notice('warn', 'Say whether this is a quote or an invoice.')); return; }
      sessionStorage.setItem('sd-prefill', JSON.stringify(p)); // only the unsaved instruction, cleared on save
      go(company.id, 'billing', 'new');
    });
    add(main, h('h1', {}, 'Quotes & Invoices · Chat'),
      h('p', { class: 'sub-title' }, 'Type or dictate (with your device keyboard) what you need. Social Desk fills the form; nothing is guessed, missing details are marked for you.'),
      h('div', { class: 'card' }, h('label', { for: 'instr' }, 'Your request (English or Dari)'), ta, h('div', { class: 'row' }, btn, h('span', { class: 'hint' }, 'Nothing is saved until you press Save draft.')), out));
    ta.focus();
  }

  function itemRow(it = {}) {
    const f = {
      description: h('input', { value: it.description ?? '', 'aria-label': 'Description' }),
      quantity: h('input', { value: it.quantity ?? '1', inputmode: 'decimal', 'aria-label': 'Quantity' }),
      unit_price: h('input', { value: it.unit_price ?? '', inputmode: 'decimal', 'aria-label': 'Unit price' }),
      discount: h('input', { value: it.discount && it.discount !== '0' ? it.discount : '', inputmode: 'decimal', 'aria-label': 'Discount', placeholder: '0.00' }),
      tax_status: h('select', { 'aria-label': 'Tax status' }, [['', 'Choose…'], ['taxable', 'Taxable'], ['exempt', 'Exempt'], ['zero_rated', 'Zero-rated'], ['not_collected', 'No tax collected']].map(([v, l]) => h('option', { value: v, selected: it.tax_status === v }, l))),
      tax: h('select', { 'aria-label': 'Tax type' }, ['', 'HST', 'GST', 'PST', 'QST', 'RST'].map((t) => h('option', { value: t, selected: Object.keys(it.taxes ?? {})[0] === t }, t || '—'))),
      rate: h('input', { value: Object.values(it.taxes ?? {})[0] ?? '', inputmode: 'decimal', 'aria-label': 'Tax rate %', placeholder: '%' }),
    };
    const tr = h('tr', {}, h('td', {}, f.description), h('td', {}, f.quantity), h('td', {}, f.unit_price), h('td', {}, f.discount), h('td', {}, f.tax_status), h('td', {}, f.tax), h('td', {}, f.rate),
      h('td', {}, h('button', { class: 'danger', 'aria-label': 'Remove line', onclick: () => { tr.remove(); tr.dispatchEvent(new Event('input', { bubbles: true })); } }, '×')));
    tr.read = () => ({ description: f.description.value, quantity: f.quantity.value.trim(), unit_price: f.unit_price.value.trim(), discount: f.discount.value.trim() || '0',
      tax_status: f.tax_status.value, taxes: f.tax_status.value === 'taxable' && f.tax.value ? { [f.tax.value]: f.rate.value.trim() } : {} });
    return tr;
  }

  async function billingEditor({ company, main }, doc, prefill) {
    const full = await api(`/api/companies/${company.id}`);
    const isNew = !doc;
    const kindSel = h('select', { id: 'kind', disabled: !isNew }, h('option', { value: 'quote' }, 'Quote'), h('option', { value: 'invoice' }, 'Invoice'));
    kindSel.value = doc?.kind ?? (prefill?.kind === 'Invoice' ? 'invoice' : 'quote');
    const field = (key, label, value, attrs = {}) => {
      const input = attrs.textarea ? h('textarea', { id: key, value: value ?? '' }) : h('input', { id: key, value: value ?? '', ...attrs });
      const wrap = h('div', { class: attrs.full ? 'full' : '' }, h('label', { for: key }, label), input);
      return { input, wrap };
    };
    const b = doc?.body ?? {};
    const fields = {
      client_name: field('client_name', 'Customer name *', doc?.client.name ?? prefill?.person),
      client_address: field('client_address', 'Customer address *', doc?.client.address),
      client_contact: field('client_contact', 'Customer contact (email/phone)', doc?.client.contact ?? prefill?.email?.replace(/,$/, '')),
      issued_on: field('issued_on', 'Issue date *', doc?.issued_on ?? prefill?.issued ?? today(), { type: 'date' }),
      until_on: field('until_on', 'Valid until / due date *', doc?.until_on ?? prefill?.due ?? plusDays(14), { type: 'date' }),
      manual_number: field('manual_number', 'Own reference (optional, else automatic)', b.manual_number ?? prefill?.title, { placeholder: 'Automatic: QT-YYYY-0001 / INV-YYYY-0001' }),
      place_of_supply: field('place_of_supply', 'Place of supply', b.place_of_supply || full.place_of_supply),
      delivery: field('delivery', 'Delivery or service period', b.delivery),
      terms: field('terms', 'Scope and payment terms *', b.terms || full.default_terms, { textarea: true, full: true }),
      payment_instructions: field('payment_instructions', 'Payment instructions (required on invoices)', b.payment_instructions || full.payment_instructions, { textarea: true, full: true }),
      notes: field('notes', 'Internal notes (not printed)', b.notes ?? prefill?.notes, { textarea: true, full: true }),
    };
    const taxOk = h('input', { type: 'checkbox', id: 'taxok', checked: b.tax_confirmed === true });
    const sigSup = h('input', { type: 'checkbox', id: 'sigsup', checked: b.signatures?.includes('supplier') });
    const sigCus = h('input', { type: 'checkbox', id: 'sigcus', checked: b.signatures?.includes('customer') });
    const tbody = h('tbody');
    const startItems = b.items?.length ? b.items : [{ description: '', quantity: '1', unit_price: prefill?.base ?? '' }];
    startItems.forEach((it) => tbody.append(itemRow(it)));
    const totalsBox = h('div', { class: 'totals' });
    const out = h('div');

    const read = () => ({
      kind: kindSel.value, version: doc?.version,
      client: { name: fields.client_name.input.value, address: fields.client_address.input.value, contact: fields.client_contact.input.value },
      issued_on: fields.issued_on.input.value, until_on: fields.until_on.input.value, manual_number: fields.manual_number.input.value,
      place_of_supply: fields.place_of_supply.input.value, delivery: fields.delivery.input.value, terms: fields.terms.input.value,
      payment_instructions: fields.payment_instructions.input.value, notes: fields.notes.input.value, tax_confirmed: taxOk.checked,
      signatures: [sigSup.checked && 'supplier', sigCus.checked && 'customer'].filter(Boolean),
      items: [...tbody.children].map((tr) => tr.read()),
    });
    const markMissing = () => {
      for (const k of ['client_name', 'client_address', 'issued_on', 'until_on']) fields[k].wrap.classList.toggle('missing', !fields[k].input.value.trim());
      fields.terms.wrap.classList.toggle('missing', !fields.terms.input.value.trim());
      fields.payment_instructions.wrap.classList.toggle('missing', kindSel.value === 'invoice' && !fields.payment_instructions.input.value.trim());
    };
    let timer;
    const refresh = () => {
      markMissing();
      clearTimeout(timer);
      timer = setTimeout(async () => {
        const t = await api('/api/preview-totals', { method: 'POST', body: { kind: kindSel.value, items: read().items } }).catch((e) => ({ error: e.message }));
        if (t.error) { totalsBox.replaceChildren(h('div', { class: 'hint' }, t.error)); return; }
        totalsBox.replaceChildren(h('div', {}, h('span', {}, 'Subtotal'), h('span', {}, money(t.subtotal_cents))),
          ...t.taxes.map((x) => h('div', {}, h('span', {}, x.mark), h('span', {}, money(x.amount_cents)))),
          h('div', { class: 'grand' }, h('span', {}, 'Total (CAD)'), h('span', {}, money(t.total_cents))));
      }, 250);
    };

    const save = h('button', { class: 'primary' }, isNew ? 'Save draft' : 'Save changes');
    const idem = uuid();
    save.addEventListener('click', busy(save, async () => {
      try {
        if (isNew) {
          const r = await api(`/api/companies/${company.id}/documents`, { method: 'POST', body: read(), headers: { 'Idempotency-Key': idem } });
          sessionStorage.removeItem('sd-prefill');
          go(company.id, 'billing', 'doc', r.id);
        } else {
          await api(`/api/companies/${company.id}/documents/${doc.id}`, { method: 'PUT', body: read() });
          render();
        }
      } catch (e) { out.replaceChildren(notice('error', e.message)); }
    }));

    const kindWrap = h('div', {}, h('label', { for: 'kind' }, 'Type'), kindSel);
    const regs = [full.gst_hst && `GST/HST ${full.gst_hst}`, full.pst && `PST ${full.pst}`, full.qst && `QST ${full.qst}`, full.rst && `RST ${full.rst}`].filter(Boolean);
    const container = h('div', { class: 'card' },
      h('div', { class: 'grid3' }, kindWrap, fields.issued_on.wrap, fields.until_on.wrap,
        fields.client_name.wrap, fields.client_address.wrap, fields.client_contact.wrap,
        fields.manual_number.wrap, fields.place_of_supply.wrap, fields.delivery.wrap),
      h('h2', {}, 'Line items'),
      h('table', { class: 'items' }, h('thead', {}, h('tr', {}, ['Description', 'Qty', 'Unit price', 'Discount', 'Tax status', 'Tax', 'Rate %', ''].map((x) => h('th', {}, x)))), tbody),
      h('div', { class: 'row' }, h('button', { onclick: () => { tbody.append(itemRow()); refresh(); } }, '+ Add line'), h('div', { class: 'spacer' }), totalsBox),
      h('p', { class: 'hint' }, regs.length ? `Registrations printed from Settings: ${regs.join(' · ')}` : 'No tax registration saved in Settings. Taxable lines need the matching registration before issuing.'),
      h('div', { class: 'grid2' }, fields.terms.wrap, fields.payment_instructions.wrap, fields.notes.wrap),
      h('div', { class: 'row' }, h('label', { for: 'taxok', class: 'row' }, taxOk, 'I confirmed the tax status, rates and place of supply for this transaction')),
      h('div', { class: 'row' }, h('span', { class: 'hint' }, 'Optional signature boxes:'), h('label', { class: 'row', for: 'sigsup' }, sigSup, 'Supplier'), h('label', { class: 'row', for: 'sigcus' }, sigCus, 'Customer')),
      out, h('div', { class: 'row' }, save, h('button', { onclick: () => (isNew ? go(company.id, 'billing') : render()) }, 'Cancel')));
    container.addEventListener('input', refresh);
    container.addEventListener('change', refresh);
    add(main, h('h1', {}, isNew ? 'New quote or invoice' : `Edit draft ${doc.kind}`),
      prefill ? notice('info', 'Filled from your Chat request. Check every field; highlighted ones still need an answer.') : null, container);
    refresh();
  }

  async function billingDoc(ctx) {
    const { company, main, r } = ctx;
    const d = await api(`/api/companies/${company.id}/documents/${r.id}`);
    const canWrite = ['owner', 'admin', 'manager'].includes(company.role);
    if (d.status === 'draft' && canWrite && r.sub === 'doc' && location.hash.endsWith('/edit')) return billingEditor(ctx, d);
    const base = `/api/companies/${company.id}/documents/${d.id}`;
    const out = h('div');
    const act = (label, fn, cls) => { const b = h('button', { class: cls ?? '' }, label); b.addEventListener('click', busy(b, async () => { try { await fn(); } catch (e) { out.replaceChildren(notice('error', e.message)); } })); return b; };
    const actions = [];
    if (d.status === 'draft' && canWrite) {
      actions.push(act('Edit', async () => { location.hash = `#/c/${company.id}/billing/doc/${d.id}/edit`; }));
      actions.push(act('Preview PDF', () => openPdf(`${base}/preview`, { method: 'POST', body: {} })));
      actions.push(act(`Issue ${d.kind}…`, async () => confirmIssue(company, d, out), 'primary'));
    } else if (d.has_pdf) {
      actions.push(h('a', { href: `${base}/pdf`, target: '_blank', rel: 'noopener', class: 'button-link' }, 'Open PDF'));
    }
    if (canWrite && ['issued'].includes(d.status)) actions.push(act('Mark as sent (manually)', async () => { await api(`${base}/status`, { method: 'POST', body: { status: 'sent' } }); render(); }));
    if (canWrite && d.kind === 'quote' && ['issued', 'sent'].includes(d.status)) actions.push(act('Mark accepted', async () => { await api(`${base}/status`, { method: 'POST', body: { status: 'accepted' } }); render(); }));
    if (canWrite && d.kind === 'quote' && ['issued', 'sent', 'accepted'].includes(d.status)) {
      const idem = uuid();
      actions.push(act('Create invoice from quote', async () => { const x = await api(`${base}/convert`, { method: 'POST', body: { until_on: plusDays(14) }, headers: { 'Idempotency-Key': idem } }); go(company.id, 'billing', 'doc', x.id); }));
    }
    if (canWrite && ['issued', 'sent', 'accepted'].includes(d.status)) actions.push(act('Void…', async () => {
      const reason = prompt(`Void ${d.number}? The PDF stays on file and is marked void. Reason:`);
      if (!reason) return;
      await api(`${base}/status`, { method: 'POST', body: { status: 'void', reason } }); render();
    }, 'danger'));

    const payForm = (() => {
      if (!(canWrite && d.kind === 'invoice' && ['issued', 'sent'].includes(d.status))) return null;
      const amt = h('input', { id: 'pamt', inputmode: 'decimal', value: (d.balance_cents / 100).toFixed(2) });
      const on = h('input', { id: 'pon', type: 'date', value: today() });
      const method = h('input', { id: 'pm', placeholder: 'e.g. e-Transfer, cheque' });
      return h('div', { class: 'card' }, h('h2', {}, 'Record a payment received'), h('p', { class: 'hint' }, 'This records money you already received. Social Desk does not collect payments.'),
        h('div', { class: 'grid3' }, h('div', {}, h('label', { for: 'pamt' }, 'Amount (CAD)'), amt), h('div', {}, h('label', { for: 'pon' }, 'Date received'), on), h('div', {}, h('label', { for: 'pm' }, 'Method'), method)),
        h('div', { class: 'row' }, act('Record payment', async () => { await api(`${base}/payments`, { method: 'POST', body: { amount: amt.value, received_on: on.value, method: method.value } }); render(); })));
    })();

    add(main, 
      h('div', { class: 'row' }, h('a', { href: `#/c/${company.id}/billing` }, '← All quotes & invoices')),
      h('h1', {}, `${d.kind === 'quote' ? 'Quote' : 'Invoice'} ${d.number ?? '(draft)'}`, ' ', ...statusBadges(d)),
      h('p', { class: 'sub-title' }, `${d.client.name} · issued ${d.issued_on} · ${d.kind === 'quote' ? 'valid until' : 'due'} ${d.until_on}${d.revision > 1 ? ` · revision ${d.revision}` : ''}`),
      d.status === 'void' ? notice('warn', `Voided: ${d.void_reason}. The issued PDF is kept for your records.`) : null,
      d.status === 'draft' ? notice('info', 'Draft — not issued. No number is used until you issue it.') : null,
      h('div', { class: 'card' },
        h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Description'), h('th', { class: 'num' }, 'Qty'), h('th', { class: 'num' }, 'Unit'), h('th', { class: 'num' }, 'Discount'), h('th', {}, 'Tax'))),
          h('tbody', {}, d.body.items.map((it) => h('tr', {}, h('td', {}, it.description), h('td', { class: 'num' }, it.quantity), h('td', { class: 'num' }, '$' + it.unit_price), h('td', { class: 'num' }, it.discount && it.discount !== '0' ? '$' + it.discount : '—'),
            h('td', {}, Object.entries(it.taxes).map(([k, v]) => `${k} ${v}%`).join(', ') || it.tax_status.replace('_', '-')))))),
        h('div', { class: 'totals' }, h('div', {}, h('span', {}, 'Subtotal'), h('span', {}, money(d.subtotal_cents))), h('div', {}, h('span', {}, 'Tax'), h('span', {}, money(d.tax_cents))),
          h('div', { class: 'grand' }, h('span', {}, 'Total (CAD)'), h('span', {}, money(d.total_cents))),
          d.kind === 'invoice' ? h('div', {}, h('span', {}, 'Paid'), h('span', {}, money(d.paid_cents))) : null,
          d.kind === 'invoice' ? h('div', { class: 'grand' }, h('span', {}, 'Balance'), h('span', {}, money(d.balance_cents))) : null)),
      out, h('div', { class: 'row' }, actions),
      payForm,
      d.payments.length ? h('div', { class: 'card' }, h('h2', {}, 'Payments recorded'), h('table', {}, h('tbody', {}, d.payments.map((p) => h('tr', {}, h('td', {}, p.received_on), h('td', {}, p.method || '—'), h('td', { class: 'num' }, money(p.amount_cents))))))) : null,
      d.body.notes ? h('div', { class: 'card' }, h('h2', {}, 'Internal notes'), d.body.notes) : null);
  }

  function confirmIssue(company, d, out) {
    const dlg = h('dialog', { 'aria-labelledby': 'dlgt' });
    const ok = h('button', { class: 'primary' }, `Issue ${d.kind}`);
    ok.addEventListener('click', busy(ok, async () => {
      try {
        const r = await api(`/api/companies/${company.id}/documents/${d.id}/issue`, { method: 'POST', body: { version: d.version } });
        dlg.close(); dlg.remove(); render();
        setTimeout(() => document.getElementById('main')?.prepend(notice('ok', `Issued as ${r.number}. The PDF is saved with this record.`)), 50);
      } catch (e) { dlg.close(); dlg.remove(); out.replaceChildren(notice('error', e.message)); }
    }));
    dlg.append(h('h2', { id: 'dlgt' }, `Issue this ${d.kind}?`),
      h('dl', { class: 'facts' }, h('dt', {}, 'Company'), h('dd', {}, company.name), h('dt', {}, 'Customer'), h('dd', {}, d.client.name),
        h('dt', {}, 'Total'), h('dd', {}, money(d.total_cents) + ' CAD'), h('dt', {}, 'Number'), h('dd', {}, d.body.manual_number || 'Next automatic number')),
      h('p', { class: 'hint' }, 'Issuing locks the content and saves the PDF. It is not sent to anyone. Later changes need a void and reissue.'),
      h('div', { class: 'row' }, ok, h('button', { onclick: () => { dlg.close(); dlg.remove(); } }, 'Cancel')));
    document.body.append(dlg);
    dlg.showModal();
  }

  // ---------- Activity ----------
  async function viewActivity({ company, main }) {
    add(main, h('h1', {}, 'Activity'), h('p', { class: 'sub-title' }, 'What was done in this company, by whom. Newest first.'));
    if (!['owner', 'admin', 'manager'].includes(company.role)) { add(main, notice('info', 'Your role cannot view activity.')); return; }
    const rows = await api(`/api/companies/${company.id}/activity`);
    add(main, rows.length ? h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'When'), h('th', {}, 'Who'), h('th', {}, 'Action'), h('th', {}, 'Outcome'))),
      h('tbody', {}, rows.map((a) => h('tr', {}, h('td', {}, new Date(a.created_at).toLocaleString('en-CA')), h('td', {}, a.user ?? 'system'), h('td', {}, a.action), h('td', {}, a.outcome)))))
      : h('div', { class: 'card empty' }, 'No activity yet.'));
  }

  // ---------- Settings ----------
  async function viewSettings({ company, main }) {
    add(main, h('h1', {}, 'Settings'), h('p', { class: 'sub-title' }, company.name));
    const isAdmin = ['owner', 'admin'].includes(company.role);
    if (company.role === 'owner') {
      add(main, h('div', { class: 'card' }, h('h2', {}, 'Your data'), h('p', { class: 'hint' }, 'Download every quote, invoice, customer and payment of this company as JSON.'),
        h('a', { href: `/api/companies/${company.id}/export`, download: 'social-desk-export.json' }, 'Export company data')));
    }
    if (!company.licence_active) return;
    const c = await api(`/api/companies/${company.id}`);
    const out = h('div');
    const fs = {};
    const f = (k, l, attrs = {}) => { fs[k] = attrs.textarea ? h('textarea', { id: k, value: c[k] ?? '', disabled: !isAdmin }) : h('input', { id: k, value: c[k] ?? '', disabled: !isAdmin }); return h('div', { class: attrs.full ? 'full' : '' }, h('label', { for: k }, l), fs[k]); };
    const pos = h('select', { id: 'logo_position', disabled: !isAdmin }, ['left', 'centre', 'right'].map((p) => h('option', { value: p, selected: c.logo_position === p }, p)));
    const save = h('button', { class: 'primary', disabled: !isAdmin }, 'Save company profile');
    save.addEventListener('click', busy(save, async () => {
      try {
        const body = Object.fromEntries(Object.entries(fs).map(([k, el]) => [k, el.value]));
        await api(`/api/companies/${company.id}`, { method: 'PUT', body: { ...body, logo_position: pos.value } });
        me = await api('/api/me');
        out.replaceChildren(notice('ok', 'Saved. New documents use these details; issued PDFs are unchanged.'));
      } catch (e) { out.replaceChildren(notice('error', e.message)); }
    }));
    add(main, h('div', { class: 'card' }, h('h2', {}, 'Company profile (printed on quotes and invoices)'),
      h('div', { class: 'grid2' }, f('legal_name', 'Legal name *'), f('trading_name', 'Trading name'), f('address', 'Address'), f('contact', 'Contact email / phone'),
        f('gst_hst', 'GST/HST registration (verified)'), f('pst', 'PST registration'), f('qst', 'QST registration'), f('rst', 'RST registration'),
        f('place_of_supply', 'Usual place of supply'), f('timezone', 'Time zone'), f('default_terms', 'Default terms', { textarea: true }), f('payment_instructions', 'Default payment instructions', { textarea: true }),
        h('div', {}, h('label', { for: 'logo_position' }, 'Logo position'), pos)), out, h('div', { class: 'row' }, save)));

    if (isAdmin) {
      const file = h('input', { type: 'file', accept: 'image/png,image/jpeg', id: 'logo', 'aria-label': 'Company logo' });
      const lo = h('div');
      const up = h('button', {}, 'Upload logo');
      up.addEventListener('click', busy(up, async () => {
        const fl = file.files[0];
        if (!fl) return;
        const b64 = await new Promise((res) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.readAsDataURL(fl); });
        try { await api(`/api/companies/${company.id}/logo`, { method: 'POST', body: { logo_b64: b64 } }); render(); } catch (e) { lo.replaceChildren(notice('error', e.message)); }
      }));
      add(main, h('div', { class: 'card' }, h('h2', {}, 'Company logo'), c.has_logo ? h('img', { src: `/api/companies/${company.id}/logo?${Date.now()}`, alt: 'Current logo', height: '60' }) : h('p', { class: 'hint' }, 'No logo yet.'),
        h('div', { class: 'row' }, file, up), lo, h('p', { class: 'hint' }, 'PNG or JPEG, up to 5 MB. Used on newly issued documents only.')));

      const year = h('input', { id: 'sy', value: String(new Date().getFullYear()), inputmode: 'numeric' });
      const kind = h('select', { id: 'sk' }, h('option', { value: 'invoice' }, 'Invoices (INV)'), h('option', { value: 'quote' }, 'Quotes (QT)'));
      const startN = h('input', { id: 'sn', placeholder: 'e.g. 42', inputmode: 'numeric' });
      const so = h('div');
      const setb = h('button', {}, 'Set next number');
      setb.addEventListener('click', busy(setb, async () => { try { await api(`/api/companies/${company.id}/sequences`, { method: 'PUT', body: { kind: kind.value, year: year.value, start: startN.value } }); so.replaceChildren(notice('ok', 'Saved. Numbers already used are skipped automatically.')); } catch (e) { so.replaceChildren(notice('error', e.message)); } }));
      add(main, h('div', { class: 'card' }, h('h2', {}, 'Continue your numbering'), h('p', { class: 'hint' }, 'Moving from another system? Set the next number so your sequence continues.'),
        h('div', { class: 'grid3' }, h('div', {}, h('label', { for: 'sk' }, 'Document type'), kind), h('div', {}, h('label', { for: 'sy' }, 'Year'), year), h('div', {}, h('label', { for: 'sn' }, 'Next number'), startN)), so, setb));

      const members = await api(`/api/companies/${company.id}/members`);
      const invs = await api(`/api/companies/${company.id}/invitations`);
      const email = h('input', { id: 'ie', type: 'email' });
      const role = h('select', { id: 'ir' }, ['manager', 'staff', 'viewer', ...(company.role === 'owner' ? ['admin'] : [])].map((x) => h('option', { value: x }, x)));
      const io = h('div');
      const inv = h('button', {}, 'Create invitation link');
      inv.addEventListener('click', busy(inv, async () => {
        try {
          const r = await api(`/api/companies/${company.id}/invitations`, { method: 'POST', body: { email: email.value, role: role.value } });
          io.replaceChildren(notice('ok', 'Share this one-time link with that person yourself (it is not sent by Social Desk). It expires ' + r.expires_at.slice(0, 10) + ':'), h('input', { value: r.link, readonly: true, 'aria-label': 'Invitation link', onfocus: (e) => e.target.select() }));
        } catch (e) { io.replaceChildren(notice('error', e.message)); }
      }));
      add(main, h('div', { class: 'card' }, h('h2', {}, 'People in this company'),
        h('table', {}, h('tbody', {}, members.map((m) => h('tr', {}, h('td', {}, m.name), h('td', {}, m.email), h('td', {}, m.role))))),
        h('h2', {}, 'Invite someone'), h('div', { class: 'grid2' }, h('div', {}, h('label', { for: 'ie' }, 'Their email'), email), h('div', {}, h('label', { for: 'ir' }, 'Role'), role)), io, h('div', { class: 'row' }, inv),
        invs.length ? h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Invited'), h('th', {}, 'Role'), h('th', {}, 'State'), h('th', {}))),
          h('tbody', {}, invs.map((x) => h('tr', {}, h('td', {}, x.email), h('td', {}, x.role),
            h('td', {}, x.used_at ? 'accepted' : x.revoked_at ? 'revoked' : Date.parse(x.expires_at) < Date.now() ? 'expired' : 'open'),
            h('td', {}, !x.used_at && !x.revoked_at ? h('button', { class: 'danger', onclick: async () => { await api(`/api/companies/${company.id}/invitations/${x.id}/revoke`, { method: 'POST', body: {} }); render(); } }, 'Revoke') : null))))) : null));
    }
    if (company.role === 'owner') {
      const nm = h('input', { id: 'nc' });
      const add = h('button', {}, 'Add company');
      const ao = h('div');
      add.addEventListener('click', busy(add, async () => { try { const r = await api('/api/companies', { method: 'POST', body: { legal_name: nm.value } }); me = await api('/api/me'); go(r.id, 'settings'); } catch (e) { ao.replaceChildren(notice('error', e.message)); } }));
      add(main, h('div', { class: 'card' }, h('h2', {}, 'Another business'), h('p', { class: 'hint' }, 'Each company keeps separate customers, numbering, documents and people.'),
        h('label', { for: 'nc' }, 'Legal name'), nm, ao, h('div', { class: 'row' }, add)));
    }
  }

  // ---------- Planned modules: honest placeholders, no mock features ----------
  const PLANNED = {
    team: ['Team Work Center', 'Quick Assign, employee sign-in and task tracking move here in Phase 2. Until then, use the owner edition\'s local Team Work Center.'],
    website: ['Website Content Management', 'Connect Website, New Article and Website Inbox move here in Phase 2 (WordPress first, drafts only until each site is verified).'],
    email: ['Email Desk', 'Customer-owned Gmail connection, search and approved sending arrive in Phase 3.'],
    posts: ['Posts & Scheduling', 'Campaign drafts and Buffer scheduling with per-channel status arrive in Phase 3.'],
    marketplace: ['Marketplace', 'Listing drafts and buyer reply templates arrive in Phase 3. No automatic posting.'],
    video: ['Video Editing', 'Upload, cut-list review and background rendering arrive in Phase 3.'],
    connections: ['Connections', 'Your own Gmail, Buffer and website accounts will be connected here. None are connected, and none ship with the product.'],
    approvals: ['Approvals', 'Sends, posts and publishing will wait here for your review. Nothing in Phase 1 sends or publishes anything.'],
  };
  async function viewPlanned({ r, main }) {
    const [title, text] = PLANNED[r.module] ?? ['Not found', 'This page does not exist.'];
    add(main, h('h1', {}, title, ' ', h('span', { class: 'badge planned' }, 'Not available yet')), h('div', { class: 'card' }, h('p', {}, text)));
  }

  start().catch((e) => $app.replaceChildren(h('main', {}, notice('error', e.message))));
})();
