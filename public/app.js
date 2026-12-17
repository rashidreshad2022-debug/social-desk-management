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
    const [path, qs = ''] = location.hash.replace(/^#\/?/, '').split('?');
    const parts = path.split('/');
    const query = new URLSearchParams(qs);
    if (parts[0] === 'c' && parts[1]) return { company: parts[1], module: parts[2] || 'home', sub: parts[3] || '', id: parts[4] || '', rest: parts.slice(3), query };
    return { company: null, module: 'home', sub: '', id: '', rest: [], query };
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
    ['posts', 'Posts & Scheduling', [['', 'Posts'], ['library', 'Photo library']]], ['marketplace', 'Marketplace'], ['video', 'Video Editing'],
    ['|', 'Workspace'], ['connections', 'Connections'], ['approvals', 'Approvals'], ['activity', 'Activity'], ['settings', 'Settings'],
  ];

  function render() {
    document.querySelectorAll('dialog').forEach((d) => d.remove()); // a page change closes any open window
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
    const view = { home: viewHome, billing: viewBilling, team: viewTeam, email: viewEmail, posts: viewPosts, marketplace: viewMarketplace, video: viewVideo, connections: viewConnections, approvals: viewApprovals, activity: viewActivity, settings: viewSettings }[r.module] ?? viewPlanned;
    view(ctx).catch((e) => add(main, notice('error', e.message)));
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

  // ---------- Home: company header, reports by week / month / year, the 7 features, settings & connections ----------
  const FEATURES = [
    ['billing', 'Quotes & Invoices', 'Draft, issue and track quotes and invoices.', 'QI'],
    ['team', 'Team Work Center', 'Assign work to your team and follow it.', 'TW'],
    ['website', 'Website Content', 'Articles and pages for your website.', 'WC'],
    ['email', 'Email Desk', 'Find email, sort the inbox, reply with drafts.', 'ED'],
    ['posts', 'Posts & Scheduling', 'Captions, hashtags, posters and short videos.', 'PS'],
    ['marketplace', 'Marketplace', 'Listings and buyer replies.', 'MP'],
    ['video', 'Video Editing', 'Upload, cut and render videos.', 'VE'],
  ];
  const homeState = { period: 'month', year: null };
  const initials = (n) => String(n).split(/\s+/).filter((w) => /^[\p{L}\p{N}]/u.test(w)).slice(0, 2).map((w) => w[0].toUpperCase()).join('') || 'SD';
  const when = (iso) => new Date(iso).toLocaleString('en-CA', { dateStyle: 'medium', timeStyle: 'short' });
  const canWriteRole = (c) => ['owner', 'admin', 'manager'].includes(c.role);
  const isAdminRole = (c) => ['owner', 'admin'].includes(c.role);

  async function viewHome(ctx) {
    const { company, main } = ctx;
    const [c, s, mail, o0] = await Promise.all([api(`/api/companies/${company.id}`), api(`/api/companies/${company.id}/summary`), api(`/api/companies/${company.id}/email`), api(`/api/companies/${company.id}/overview?period=month`)]);
    const modState = Object.fromEntries(me.modules.map((m) => [m.key, m]));
    const name = c.trading_name || c.legal_name;

    const logo = c.has_logo ? h('img', { class: 'co-logo', src: `/api/companies/${company.id}/logo?${Date.now()}`, alt: `${name} logo` }) : h('div', { class: 'co-logo initials', 'aria-hidden': 'true' }, initials(name));
    add(main, h('header', { class: 'home-head card' }, logo,
      h('div', { class: 'spacer' }, h('div', { class: 'hint' }, 'Welcome back, ' + me.user.name.split(' ')[0]), h('h1', {}, name),
        h('p', { class: 'sub-title' }, [c.trading_name && c.legal_name !== c.trading_name ? c.legal_name : null, `signed in as ${company.role}`].filter(Boolean).join(' · '))),
      isAdminRole(company) ? h('a', { class: 'button-link', href: `#/c/${company.id}/settings` }, 'Company settings') : null));
    if (ctx.r.query.get('notice')) add(main, notice('info', ctx.r.query.get('notice')));

    // Reports
    const report = h('section', { class: 'card', 'aria-labelledby': 'rep-h' });
    add(main, report);
    const drawReport = async () => {
      const y = homeState.year ?? '';
      const o = await api(`/api/companies/${company.id}/overview?period=${homeState.period}&year=${y}`);
      homeState.year = o.year;
      const seg = h('div', { class: 'seg', role: 'group', 'aria-label': 'Report period' },
        [['week', 'Weekly'], ['month', 'Monthly'], ['year', 'Yearly'], ['all', 'All years']].map(([k, l]) =>
          h('button', { 'aria-pressed': String(o.period === k), onclick: () => { homeState.period = k; drawReport(); } }, l)));
      // Every year from 2016 to this year; next year appears on its own when the calendar turns.
      const years = [];
      for (let yy = o.this_year; yy >= o.first_year; yy--) years.push(yy);
      const yearSel = h('select', { 'aria-label': 'Year', class: 'year-sel', onchange: (e) => { homeState.period = 'year'; homeState.year = Number(e.target.value); drawReport(); } },
        years.map((yy) => h('option', { value: yy, selected: yy === o.year }, yy)));
      const span = { week: 'This week', month: 'This month', year: `Year ${o.year}`, all: `${o.first_year} – ${o.this_year}` }[o.period];
      const t = o.totals;
      const max = Math.max(1, ...o.series.map((b) => b.billing + b.email + b.team));
      const bars = h('div', { class: 'bars', role: 'img', 'aria-label': `Work completed per ${o.period === 'week' ? 'week' : o.period === 'all' ? 'year' : 'month'}` },
        o.series.map((b) => {
          const col = h('div', { class: 'bar', title: `${b.label}: ${b.billing} quotes/invoices/payments, ${b.team} tasks done, ${b.email} emails sent` });
          const stack = h('div', { class: 'stack' });
          const seg1 = h('span', { class: 'b1' }); seg1.style.height = `${(b.billing / max) * 100}%`;
          const seg2 = h('span', { class: 'b2' }); seg2.style.height = `${(b.email / max) * 100}%`;
          const seg3 = h('span', { class: 'b3' }); seg3.style.height = `${(b.team / max) * 100}%`;
          stack.append(seg2, seg3, seg1);
          col.append(h('div', { class: 'v' }, b.billing + b.email + b.team || ''), stack, h('div', { class: 'x' }, b.label));
          return col;
        }));
      const total = o.series.reduce((a, b) => a + b.billing + b.email + b.team, 0);
      report.replaceChildren(
        h('div', { class: 'row' }, h('h2', { id: 'rep-h' }, 'Reports'), h('span', { class: 'hint' }, span), h('div', { class: 'spacer' }), seg, yearSel),
        h('div', { class: 'tiles' },
          tile(t.quotes_issued, 'Quotes issued'), tile(t.invoices_issued, 'Invoices issued'), tile(money(t.payments_cents), 'Payments recorded'),
          tile(t.tasks_done, 'Tasks done'), tile(t.emails_sorted, 'Emails sorted'), tile(t.emails_sent, 'Emails sent')),
        h('div', { class: 'chart-head row' }, h('strong', {}, 'Work completed'), h('span', { class: 'legend b1' }, 'Quotes, invoices & payments'), h('span', { class: 'legend b3' }, 'Tasks done'), h('span', { class: 'legend b2' }, 'Emails sent')),
        total ? bars : h('div', { class: 'empty' }, 'Nothing completed in this period yet.'),
        h('p', { class: 'hint' }, 'Counts come from your saved records only. Videos made, posts published and customer feedback will appear here when those features are built; nothing is estimated.'));
    };
    await drawReport();

    // The 7 features
    const featStat = {
      billing: `${s.drafts} drafts · ${s.overdue} overdue`,
      team: o0.tasks_open.open ? `${o0.tasks_open.open} open · ${o0.tasks_open.overdue} late` : 'No open tasks',
      email: mail.mailboxes.length ? `${mail.counts.urgent} very urgent · ${mail.counts.later} less urgent` : 'No mailbox connected yet',
    };
    add(main, h('h2', {}, 'Your tools'), h('div', { class: 'features' }, FEATURES.map(([key, title, text, ic]) => {
      const live = modState[key]?.state === 'live';
      return h('a', { class: `feature${live ? '' : ' later'}`, href: `#/c/${company.id}/${key}` },
        h('div', { class: `ic ic-${key}`, 'aria-hidden': 'true' }, ic),
        h('div', {}, h('strong', {}, title), h('div', { class: 'hint' }, text), featStat[key] ? h('div', { class: 'stat' }, featStat[key]) : null),
        h('span', { class: `badge ${live ? 'live' : 'planned'}` }, live ? 'Working' : `Planned · Phase ${modState[key]?.phase ?? ''}`));
    })));

    // Settings & connections
    const recent = o0.recent;
    const waitingDrafts = mail.counts.urgent + mail.counts.later;
    const logoBox = h('div');
    if (isAdminRole(company)) {
      const file = h('input', { type: 'file', accept: 'image/png,image/jpeg', 'aria-label': 'Upload company logo' });
      file.addEventListener('change', async () => {
        const fl = file.files[0];
        if (!fl) return;
        const b64 = await new Promise((res) => { const rd = new FileReader(); rd.onload = () => res(String(rd.result).split(',')[1]); rd.readAsDataURL(fl); });
        try { await api(`/api/companies/${company.id}/logo`, { method: 'POST', body: { logo_b64: b64 } }); render(); } catch (e) { logoBox.replaceChildren(notice('error', e.message)); }
      });
      logoBox.append(h('label', { class: 'upload' }, c.has_logo ? 'Change logo' : 'Upload logo', file));
    }
    add(main, h('div', { class: 'home-cols' },
      h('section', { class: 'card' }, h('h2', {}, 'Recent activity'),
        recent.length ? h('ul', { class: 'feed' }, recent.map((a) => h('li', {}, h('span', { class: `dot m-${a.module}` }), h('div', {}, h('strong', {}, a.label), h('div', { class: 'hint' }, `${a.user ?? 'Social Desk'} · ${when(a.at)}`)))))
          : h('p', { class: 'hint' }, 'Nothing has happened yet.'),
        canWriteRole(company) ? h('a', { href: `#/c/${company.id}/activity` }, 'All activity →') : null),
      h('section', { class: 'card' }, h('h2', {}, 'Settings & connections'),
        h('ul', { class: 'links' },
          h('li', {}, h('div', {}, h('strong', {}, 'Company name & details'), h('div', { class: 'hint' }, c.legal_name)), h('a', { href: `#/c/${company.id}/settings` }, 'Edit')),
          h('li', {}, h('div', {}, h('strong', {}, 'Company logo'), h('div', { class: 'hint' }, c.has_logo ? 'Shown on this page and on new documents' : 'No logo yet')), logoBox),
          h('li', {}, h('div', {}, h('strong', {}, 'Connections'), h('div', { class: 'hint' }, mail.mailboxes.length ? `${mail.mailboxes.length} mailbox${mail.mailboxes.length > 1 ? 'es' : ''} connected` : 'No accounts connected')), h('a', { href: `#/c/${company.id}/connections` }, 'Manage')),
          h('li', {}, h('div', {}, h('strong', {}, 'Approvals'), h('div', { class: 'hint' }, waitingDrafts ? `${waitingDrafts} reply draft${waitingDrafts > 1 ? 's' : ''} waiting for you` : 'Nothing waiting')), h('a', { href: `#/c/${company.id}/approvals` }, 'Review')),
          h('li', {}, h('div', {}, h('strong', {}, 'Team & roles'), h('div', { class: 'hint' }, 'Invite people and set what they can do')), h('a', { href: `#/c/${company.id}/settings` }, 'Open'))))));
  }

  // ---------- Voice input (browser speech recognition; hidden where the browser has none) ----------
  function micButton(target, onDone) {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) return null;
    const lang = h('select', { class: 'mic-lang', 'aria-label': 'Speech language' }, h('option', { value: 'en-CA' }, 'EN'), h('option', { value: 'fa-IR' }, 'دری'));
    const btn = h('button', { type: 'button', class: 'mic', 'aria-label': 'Speak instead of typing', title: 'Speak' }, '🎤');
    let rec = null;
    btn.addEventListener('click', () => {
      if (rec) { rec.stop(); return; }
      rec = new SR();
      rec.lang = lang.value;
      rec.interimResults = true;
      const before = target.value ? target.value + ' ' : '';
      rec.onresult = (e) => { target.value = before + [...e.results].map((x) => x[0].transcript).join(' '); };
      rec.onend = () => { rec = null; btn.classList.remove('on'); onDone?.(); };
      rec.onerror = () => { rec = null; btn.classList.remove('on'); };
      btn.classList.add('on');
      rec.start();
    });
    return h('span', { class: 'mic-wrap' }, btn, lang);
  }

  // ---------- Email Desk ----------
  const CATS = [['urgent', 'Very urgent'], ['later', 'Less urgent'], ['info', 'Info & marketing']];
  const SRC = { ai: 'AI draft', template: 'Template draft', edited: 'Edited by you' };

  async function viewEmail(ctx) {
    const { company, main, r } = ctx;
    const base = `/api/companies/${company.id}/email`;
    const st = await api(base);
    const mailbox = r.rest[0] || 'all';
    const cat = CATS.some(([k]) => k === r.rest[1]) ? r.rest[1] : 'urgent';
    const itemId = r.rest[2] || '';
    const link = (mb, c, it) => `#/c/${company.id}/email/${mb}/${c}${it ? '/' + it : ''}`;
    const mbObj = st.mailboxes.find((m) => m.id === mailbox);
    const counts = mbObj ? mbObj.counts : st.counts;
    const out = h('div');

    const jump = (id) => { const el = document.getElementById(id); el?.scrollIntoView({ behavior: 'smooth', block: 'start' }); el?.querySelector('input, textarea')?.focus({ preventScroll: true }); };
    add(main, h('div', { class: 'row page-head' }, h('div', { class: 'spacer' }, h('h1', {}, 'Email Desk'), h('p', { class: 'sub-title' }, 'Find any email, sort the inbox every day, and answer with drafts you approve. Nothing is sent until you press Send.')),
      h('button', { class: 'primary big', onclick: () => jump('ed-compose') }, '+ Write email')));
    if (r.query.get('notice')) add(main, notice('info', r.query.get('notice')));
    if (!st.gmail_ready) add(main, notice('warn', 'Gmail is not set up on this server yet. The server owner adds the Google sign-in keys and SD_SECRET_KEY (see README); then mailboxes can be connected.'));
    if (!st.ai_ready) add(main, h('p', { class: 'hint' }, 'Claude AI is not switched on for this server, so drafts use simple templates you edit. With an Anthropic API key, drafts are written by Claude.'));

    // Mailbox list
    const total = (c) => c.urgent + c.later + c.info;
    const mbLink = (id, label, sub, n, av, warn) => h('a', { href: link(id, cat), 'aria-current': mailbox === id ? 'page' : null },
      h('span', { class: 'mb-av', 'aria-hidden': 'true' }, av), h('span', { class: 'mb-t' }, h('strong', {}, label), h('span', { class: 'hint' }, sub), warn ? h('span', { class: 'badge overdue' }, 'Reconnect') : null),
      h('span', { class: 'count' }, n || ''));
    const side = h('aside', { class: 'ed-side' },
      h('nav', { class: 'mailboxes card', 'aria-label': 'Mailboxes' }, h('div', { class: 'hint up' }, 'Mailboxes'),
        mbLink('all', 'All mailboxes', `${st.mailboxes.length} connected`, total(st.counts), '∗'),
        st.mailboxes.map((m) => mbLink(m.id, m.label, m.address, total(m.counts), initials(m.label), m.status !== 'connected')),
        isAdminRole(company) ? h('a', { class: 'add', href: `#/c/${company.id}/connections` }, '+ Connect a mailbox') : null,
        h('p', { class: 'hint side-note' }, 'You choose which mailboxes Social Desk reads: 1, 2 or 10.')),
      h('nav', { class: 'card ed-menu', 'aria-label': 'Email Desk sections' },
        [['ed-finder', 'Smart Finder'], ['ed-inbox', 'Today’s inbox'], ['ed-compose', 'Write with AI']].map(([id, l]) => h('button', { onclick: () => jump(id) }, l))));

    // Smart Finder
    const q = h('input', { type: 'search', placeholder: 'e.g. invoice from Atlas Travel in March · delete newsletters from last month', 'aria-label': 'What are you looking for?' });
    const results = h('div');
    const find = h('button', { class: 'primary' }, 'Find');
    const doFind = busy(find, async () => {
      if (!q.value.trim()) return;
      results.replaceChildren(h('p', { class: 'hint' }, 'Searching…'));
      try {
        const x = await api(`${base}/find`, { method: 'POST', body: { text: q.value, mailbox_id: mailbox } });
        const del = x.intent === 'delete';
        // Tick boxes to choose emails to delete. For "delete …" requests every match starts ticked.
        const boxes = x.can_delete ? x.results.map((m) => { const cb = h('input', { type: 'checkbox', checked: del, 'aria-label': `Select ${m.subject || 'email'}` }); cb.msg = m; return cb; }) : [];
        const picked = () => boxes.filter((b) => b.checked).map((b) => b.msg);
        const delBtn = h('button', { class: 'danger' });
        const label = () => { const n = picked().length; delBtn.textContent = n ? `Delete ${n} email${n > 1 ? 's' : ''}…` : 'Tick emails to delete'; delBtn.disabled = !n; };
        boxes.forEach((b) => b.addEventListener('change', label));
        const all = h('input', { type: 'checkbox', checked: del, 'aria-label': 'Select all' });
        all.addEventListener('change', () => { boxes.forEach((b) => { b.checked = all.checked; }); label(); });
        delBtn.addEventListener('click', () => {
          const list = picked();
          const from = [...new Set(list.map((m) => m.from_name || m.from_addr))];
          sendDialog(`Delete ${list.length} email${list.length > 1 ? 's' : ''}?`,
            [['From', from.slice(0, 3).join(', ') + (from.length > 3 ? ` and ${from.length - 3} more` : '')], ['Mailbox', [...new Set(list.map((m) => m.mailbox))].join(', ')], ['Where they go', 'Gmail Trash. Gmail keeps them there for 30 days, so you can still restore them.']],
            'Delete', async () => {
              const r2 = await api(`${base}/trash`, { method: 'POST', body: { messages: list.map((m) => ({ id: m.id, mailbox_id: m.mailbox_id })) } });
              const msg = `Deleted ${r2.deleted} email${r2.deleted === 1 ? '' : 's'} (moved to Gmail Trash).${r2.problems.length ? ' ' + r2.problems.join(' · ') : ''}`;
              render(); // the sorted lists below change too
              setTimeout(() => document.getElementById('main')?.prepend(notice(r2.problems.length ? 'warn' : 'ok', msg)), 80);
            });
        });
        label();
        results.replaceChildren(
          h('div', { class: 'chips' }, h('span', { class: 'hint' }, del ? 'To delete:' : 'Understood as:'), x.understood.map((c) => h('span', { class: 'chip' }, c))),
          ...x.problems.map((p) => notice('warn', p)),
          del && x.results.length ? notice('warn', `Found ${x.results.length} email${x.results.length > 1 ? 's' : ''}. Check the list, untick any to keep, then press Delete. Nothing is deleted before you confirm.`) : null,
          del && !x.can_delete ? notice('info', 'Only an owner, admin or manager can delete emails.') : null,
          x.results.length && x.can_delete ? h('div', { class: 'row selbar' }, h('label', { class: 'row' }, all, 'All'), h('div', { class: 'spacer' }), delBtn) : null,
          x.results.length ? h('ul', { class: 'results' }, x.results.map((m, i) => h('li', {}, boxes[i] ?? null,
            h('div', { class: 'spacer' }, h('strong', {}, m.subject || '(no subject)'), h('div', { class: 'hint' }, `${m.from_name || m.from_addr} · ${when(m.received_at)} · ${m.mailbox}`), h('div', { class: 'snip' }, m.snippet)),
            h('a', { class: 'button-link', href: m.open_url, target: '_blank', rel: 'noopener' }, 'Open in Gmail ↗')))) : h('p', { class: 'hint' }, 'No email matched. Try fewer words or a wider date.'));
      } catch (e) { results.replaceChildren(notice('error', e.message)); }
    });
    find.addEventListener('click', doFind);
    q.addEventListener('keydown', (e) => { if (e.key === 'Enter') doFind(e); });
    const finder = h('section', { class: 'card', id: 'ed-finder' }, h('h2', { class: 'tight' }, 'Smart Finder'), h('p', { class: 'hint' }, 'Type or say what you remember: a name or email address, a date or period, a subject or words from the email. To clean up, start with “delete”, e.g. “delete all emails from Design Tool”.'),
      h('div', { class: 'finder' }, q, micButton(q, () => doFind()), find), results);

    // Write with AI
    const composeBox = h('div', { id: 'ed-compose' });
    const freshComposer = () => composeBox.replaceChildren(composer(company, st, mailbox, freshComposer));
    freshComposer();
    const syncBtn = h('button', { class: 'small' }, '↻ Sort inbox now');
    syncBtn.addEventListener('click', busy(syncBtn, async () => {
      try {
        const x = await api(`${base}/sync`, { method: 'POST', body: { mailbox_id: mailbox } });
        const errs = x.results.filter((z) => z.error);
        render();
        setTimeout(() => document.getElementById('main')?.prepend(errs.length ? notice('warn', errs.map((z) => `${z.mailbox}: ${z.error}`).join(' · ')) : notice('ok', `Sorted. ${x.results.reduce((a, z) => a + (z.added ?? 0), 0)} new emails.`)), 60);
      } catch (e) { out.replaceChildren(notice('error', e.message)); }
    }));

    // Categories, list and detail
    const CAT_HINT = { urgent: 'reply today', later: 'reply this week', info: 'just to know' };
    const tabs = h('div', { class: 'cats', role: 'tablist', 'aria-label': 'Email categories' }, CATS.map(([k, l]) => h('a', { role: 'tab', class: `cat c-${k}`, href: link(mailbox, k), 'aria-selected': String(k === cat) },
      h('span', { class: 'cat-l' }, h('i', { class: 'cdot', 'aria-hidden': 'true' }), l), h('small', {}, `${counts[k]} email${counts[k] === 1 ? '' : 's'} · ${CAT_HINT[k]}`))));
    const items = st.mailboxes.length ? await api(`${base}/items?mailbox=${mailbox}&category=${cat}`) : [];
    const AV = ['#0f766e', '#7c3aed', '#db2777', '#ea580c', '#2563eb', '#ca8a04'];
    const avatar = (name) => { const el = h('span', { class: 'av', 'aria-hidden': 'true' }, initials(name)); el.style.background = AV[[...name].reduce((a, ch) => a + ch.charCodeAt(0), 0) % AV.length]; return el; };
    const list = h('ul', { class: 'mail-list' }, items.map((it) => h('li', { 'aria-current': it.id === itemId ? 'true' : null },
      h('a', { href: link(mailbox, cat, it.id) }, avatar(it.from_name || it.from_addr),
        h('span', { class: 'ml' }, h('span', { class: 'row' }, h('strong', { class: 'spacer' }, it.from_name || it.from_addr), h('span', { class: 'hint' }, when(it.received_at))),
          h('span', { class: 'ms' }, it.subject || '(no subject)'), h('span', { class: 'hint ml-sum' }, it.summary),
          h('span', { class: 'row tm' }, mailbox === 'all' ? h('span', { class: 'chip' }, it.mailbox) : null,
            cat !== 'info' && it.draft_source ? h('span', { class: 'chip ok' }, 'Reply ready') : h('span', { class: 'chip' }, it.kind)))))));
    const detail = h('div', { class: 'detail' });
    const selected = items.find((it) => it.id === itemId);
    if (selected) detail.append(emailDetail(company, selected, () => { location.hash = link(mailbox, cat); }));
    else detail.append(h('div', { class: 'empty' }, items.length ? 'Choose an email to see it and its prepared reply.' : !st.mailboxes.length ? 'Connect a mailbox to start.' : 'Nothing here right now. Press “Sort inbox now” to check for new email.'));

    const boxName = mbObj ? mbObj.label : 'All mailboxes';
    add(main, h('div', { class: 'email-grid' }, side, h('div', { class: 'ed-main' }, out, finder,
      h('section', { class: 'card', id: 'ed-inbox' },
        h('div', { class: 'row inbox-head' }, h('h2', { class: 'tight spacer' }, `Today’s inbox · ${boxName}`), h('span', { class: 'hint' }, 'Sorted automatically every morning · replies drafted for you'), st.mailboxes.length ? syncBtn : null),
        tabs, h('div', { class: `split${selected ? ' has-detail' : ''}` }, items.length ? list : null, detail)),
      composeBox)));
  }

  function sendDialog(title, facts, okLabel, fn) {
    const dlg = h('dialog', { 'aria-labelledby': 'sdh' });
    const ok = h('button', { class: 'primary' }, okLabel);
    const o = h('div');
    const close = () => { dlg.close(); dlg.remove(); };
    ok.addEventListener('click', busy(ok, async () => { try { await fn(); close(); } catch (e) { o.replaceChildren(notice('error', e.message)); } }));
    dlg.append(h('h2', { id: 'sdh' }, title), h('dl', { class: 'facts' }, facts.flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v)])), o,
      h('div', { class: 'row' }, ok, h('button', { onclick: close }, 'Cancel')));
    document.body.append(dlg);
    dlg.showModal();
  }

  function emailDetail(company, it, back) {
    const base = `/api/companies/${company.id}/email`;
    const out = h('div');
    const canDraft = company.role !== 'viewer';
    const canSend = canWriteRole(company);
    const original = h('details', { class: 'orig', open: it.category === 'info' ? null : true }, h('summary', {}, 'Original message'), h('pre', {}, it.body || it.snippet));
    const headBox = h('div', {}, h('button', { class: 'back', onclick: back }, '← Back to list'),
      h('h2', {}, it.subject || '(no subject)'), h('div', { class: 'hint' }, `From ${it.from_name ? `${it.from_name} <${it.from_addr}>` : it.from_addr} · ${when(it.received_at)} · to ${it.mailbox_address}`),
      h('div', { class: 'row' }, h('span', { class: 'chip' }, it.kind), h('a', { href: it.open_url, target: '_blank', rel: 'noopener' }, 'Open in Gmail ↗')));
    const done = h('button', {}, it.category === 'info' ? 'Mark as read here' : 'Done, no reply needed');
    done.addEventListener('click', busy(done, async () => { await api(`${base}/items/${it.id}/done`, { method: 'POST', body: {} }); back(); }));
    if (it.category === 'info') return h('div', {}, headBox, h('div', { class: 'summary-box' }, h('strong', {}, 'Short summary'), h('p', {}, it.summary)), original, canDraft ? h('div', { class: 'row' }, done) : null);

    const to = h('input', { value: it.from_addr, 'aria-label': 'To' });
    const subj = h('input', { value: it.draft_subject ?? `Re: ${it.subject}`, 'aria-label': 'Subject' });
    const bodyEl = h('textarea', { class: 'draft', value: it.draft_body ?? '', 'aria-label': 'Reply' });
    const src = h('span', { class: `chip${it.draft_source === 'ai' ? ' ok' : ''}` }, SRC[it.draft_source] ?? 'Draft');
    const save = h('button', {}, 'Save edits');
    save.addEventListener('click', busy(save, async () => {
      try { await api(`${base}/items/${it.id}`, { method: 'PUT', body: { draft_subject: subj.value, draft_body: bodyEl.value } }); src.textContent = SRC.edited; out.replaceChildren(notice('ok', 'Saved.')); } catch (e) { out.replaceChildren(notice('error', e.message)); }
    }));
    const redo = h('button', {}, 'Rewrite');
    redo.addEventListener('click', busy(redo, async () => {
      try { const d = await api(`${base}/items/${it.id}/redraft`, { method: 'POST', body: {} }); subj.value = d.draft_subject; bodyEl.value = d.draft_body; src.textContent = SRC[d.draft_source]; } catch (e) { out.replaceChildren(notice('error', e.message)); }
    }));
    const payload = () => ({ mailbox_id: it.mailbox_id, item_id: it.id, to: to.value, subject: subj.value, body: bodyEl.value });
    const gdraft = h('button', {}, 'Save to Gmail drafts');
    gdraft.addEventListener('click', busy(gdraft, async () => { try { await api(`${base}/save-draft`, { method: 'POST', body: payload() }); out.replaceChildren(notice('ok', 'Saved in your Gmail drafts. Nothing was sent.')); } catch (e) { out.replaceChildren(notice('error', e.message)); } }));
    const send = h('button', { class: 'primary' }, 'Send');
    send.addEventListener('click', () => sendDialog('Send this reply?', [['From', it.mailbox_address], ['To', to.value], ['Subject', subj.value]], 'Send now', async () => {
      await api(`${base}/send`, { method: 'POST', body: payload() });
      back();
      setTimeout(() => document.getElementById('main')?.prepend(notice('ok', `Reply sent to ${to.value}.`)), 60);
    }));
    return h('div', {}, headBox, original,
      h('div', { class: 'reply' }, h('div', { class: 'row' }, h('strong', { class: 'spacer ok-t' }, 'Reply drafted for you'), src, h('span', { class: 'hint' }, 'Edit it right here')),
        h('label', {}, 'To'), to, h('label', {}, 'Subject'), subj, h('label', {}, 'Message (edit freely)'), bodyEl, out,
        canDraft ? h('div', { class: 'row' }, canSend ? send : null, redo, gdraft, save, h('div', { class: 'spacer' }), done) : h('p', { class: 'hint' }, 'Your role can read but not reply.'),
        canDraft && !canSend ? h('p', { class: 'hint' }, 'Your role can prepare replies; an owner, admin or manager sends them.') : null));
  }

  function composer(company, st, mailbox, close) {
    const base = `/api/companies/${company.id}/email`;
    const instr = h('textarea', { placeholder: 'e.g. Email sara at example dot com: thank her for the meeting and ask for the signed contract by Friday', 'aria-label': 'What should the email say?' });
    const fromHint = h('p', { class: 'hint' });
    const toPick = h('div', { class: 'row' });
    const from = h('select', { 'aria-label': 'Send from' }, st.mailboxes.filter((m) => m.status === 'connected').map((m) => h('option', { value: m.id, selected: m.id === mailbox }, `${m.label} · ${m.address}`)));
    const to = h('input', { 'aria-label': 'To', placeholder: 'name@example.com' });
    const toHint = h('div', { class: 'hint' });
    const subj = h('input', { 'aria-label': 'Subject' });
    const bodyEl = h('textarea', { class: 'draft', 'aria-label': 'Message' });
    const src = h('span', { class: 'chip' });
    const out = h('div');
    const editor = h('div', { class: 'reply', hidden: true }, h('div', { class: 'row' }, h('strong', { class: 'spacer' }, 'Draft'), src),
      h('label', {}, 'From'), from, fromHint, h('label', {}, 'To'), to, toPick, toHint, h('label', {}, 'Subject'), subj, h('label', {}, 'Message (edit freely)'), bodyEl);
    const draftBtn = h('button', { class: 'primary' }, 'Draft it');
    draftBtn.addEventListener('click', busy(draftBtn, async () => {
      try {
        const d = await api(`${base}/compose`, { method: 'POST', body: { instruction: instr.value } });
        if (d.to) to.value = d.to;
        if (d.from_mailbox_id && [...from.options].some((o) => o.value === d.from_mailbox_id)) from.value = d.from_mailbox_id;
        fromHint.textContent = d.from_mailbox_id ? 'Chosen from what you said.' : '';
        toPick.replaceChildren(...(!d.to && d.to_matches?.length ? d.to_matches.map((m) => h('button', { class: 'small', onclick: () => { to.value = m.address; toPick.replaceChildren(); toHint.textContent = 'Check it before sending.'; } }, `${m.name} <${m.address}>`)) : []));
        toHint.textContent = to.value ? (d.to_name ? `Found “${d.to_name}” in your past emails. Check it before sending.` : d.to ? 'Filled in from what you said or typed. Check it before sending.' : '')
          : d.to_matches?.length ? `Several addresses for “${d.to_name}”: choose one.` : d.to_name ? `No address found for “${d.to_name}”: type it, or say it like “sara at example dot com”.` : 'Add the address, or say it, e.g. “sara at example dot com”.';
        subj.value = d.subject; bodyEl.value = d.body; src.textContent = SRC[d.source];
        editor.hidden = false; actions.hidden = false;
      } catch (e) { out.replaceChildren(notice('error', e.message)); }
    }));
    const payload = () => ({ mailbox_id: from.value, to: to.value, subject: subj.value, body: bodyEl.value });
    const gdraft = h('button', {}, 'Save to Gmail drafts');
    gdraft.addEventListener('click', busy(gdraft, async () => { try { await api(`${base}/save-draft`, { method: 'POST', body: payload() }); out.replaceChildren(notice('ok', 'Saved in your Gmail drafts. Nothing was sent.')); } catch (e) { out.replaceChildren(notice('error', e.message)); } }));
    const send = h('button', { class: 'primary' }, 'Send');
    send.addEventListener('click', () => sendDialog('Send this email?', [['From', from.selectedOptions[0]?.textContent ?? ''], ['To', to.value], ['Subject', subj.value]], 'Send now', async () => {
      await api(`${base}/send`, { method: 'POST', body: payload() });
      close();
      document.getElementById('main')?.prepend(notice('ok', `Email sent to ${to.value}.`));
    }));
    const actions = h('div', { class: 'row', hidden: true }, canWriteRole(company) && from.options.length ? send : null, from.options.length ? gdraft : h('span', { class: 'hint' }, 'Connect a mailbox to send or save this.'));
    return h('section', { class: 'card compose' }, h('div', { class: 'row' }, h('h2', { class: 'spacer tight' }, 'Write with AI'), h('button', { class: 'small', onclick: close }, 'Clear')),
      h('p', { class: 'hint' }, 'Say or type who it is for, which of your mailboxes to send from, and what it is about, e.g. “Email Sara from my office email about Monday”. Social Desk fills in From, To, subject and message; you check, edit and press Send.'),
      h('div', { class: 'finder' }, instr, micButton(instr), draftBtn), editor, out, actions);
  }

  // ---------- Team Work Center ----------
  const TSTATUS = [['todo', 'To do'], ['doing', 'Doing'], ['blocked', 'Blocked'], ['done', 'Done']];
  const PRIO = { normal: 'Normal', high: 'High', urgent: 'Urgent' };
  const shortDay = (d) => new Date(`${d}T12:00:00`).toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric' });

  async function viewTeam(ctx) {
    const { company, main, r } = ctx;
    const base = `/api/companies/${company.id}/tasks`;
    const filter = r.rest[0] || 'all';
    const openId = r.rest[1] || '';
    const q = filter === 'mine' ? '?scope=mine' : filter === 'all' ? '' : `?assignee=${encodeURIComponent(filter)}`;
    const data = await api(base + q);
    const link = (f, t) => `#/c/${company.id}/team/${f}${t ? '/' + t : ''}`;
    const out = h('div');

    add(main, h('h1', {}, 'Team Work Center'), h('p', { class: 'sub-title' }, 'Give work to your team in one sentence and follow it until it is done.'));

    // Quick Assign: one sentence → an editable task form. Nothing is saved until "Assign task".
    if (data.can_work) {
      const qa = h('input', { type: 'text', placeholder: data.can_assign_others ? 'e.g. Sara: call Atlas Travel about the invoice by Friday, urgent' : 'e.g. Order fabric samples tomorrow', 'aria-label': 'Quick Assign' });
      const formBox = h('div');
      const prep = h('button', { class: 'primary' }, 'Prepare');
      const showForm = (p = {}) => formBox.replaceChildren(taskForm(company, data, p, async () => { formBox.replaceChildren(); qa.value = ''; render(); }));
      const doPrep = busy(prep, async () => {
        if (!qa.value.trim()) { showForm(); return; }
        try { showForm(await api(`${base}/parse`, { method: 'POST', body: { text: qa.value } })); } catch (e) { formBox.replaceChildren(notice('error', e.message)); }
      });
      prep.addEventListener('click', doPrep);
      qa.addEventListener('keydown', (e) => { if (e.key === 'Enter') doPrep(e); });
      add(main, h('section', { class: 'card' }, h('h2', { class: 'tight' }, 'Quick Assign'),
        h('p', { class: 'hint' }, 'Type or say who, what and when. You can check and change everything before it is saved.'),
        h('div', { class: 'finder' }, qa, micButton(qa, () => doPrep()), prep, h('button', { onclick: () => showForm() }, 'Blank task')), formBox));
    }

    // People filter
    const chip = (f, label, c) => h('a', { class: 'pchip', href: link(f), 'aria-current': filter === f ? 'page' : null }, label,
      c ? h('span', { class: `pc${c.overdue ? ' late' : ''}` }, c.overdue ? `${c.open} · ${c.overdue} late` : c.open || '') : null);
    const meM = data.members.find((m) => m.id === me.user.id);
    add(main, h('nav', { class: 'people', 'aria-label': 'Whose tasks' }, chip('all', 'Everyone'), chip('mine', 'My tasks', meM),
      data.members.filter((m) => m.id !== me.user.id).map((m) => chip(m.id, m.name, m)), data.unassigned.open ? chip('none', 'Not assigned', data.unassigned) : null), out);

    // Board
    const cols = TSTATUS.map(([k, l]) => {
      const list = data.tasks.filter((t) => t.status === k);
      return h('section', { class: `col col-${k}`, 'aria-label': l }, h('div', { class: 'col-h' }, h('strong', {}, l), h('span', { class: 'hint' }, list.length)),
        list.length ? list.map((t) => taskCard(company, data, t, link(filter, t.id))) : h('div', { class: 'col-empty hint' }, k === 'done' ? 'Finished tasks show here for 30 days.' : 'Nothing here.'));
    });
    add(main, data.tasks.length || filter !== 'all' ? h('div', { class: 'board' }, cols)
      : h('div', { class: 'card empty' }, data.can_work ? 'No tasks yet. Use Quick Assign above to give the first one.' : 'No tasks yet.'));
    if (openId) taskDialog(company, data, openId, () => { location.hash = link(filter); });
  }

  function canMove(data, t) { return data.can_assign_others || (data.can_work && (t.assignee_id === me.user.id || (!t.assignee_id && t.created_by === me.user.id))); }

  function taskCard(company, data, t, href) {
    const move = async (s) => { await api(`/api/companies/${company.id}/tasks/${t.id}/status`, { method: 'POST', body: { status: s } }); render(); };
    const next = { todo: ['doing', 'Start'], doing: ['done', 'Done ✓'], blocked: ['doing', 'Resume'] }[t.status];
    const btn = next && canMove(data, t) ? h('button', { class: 'mini', onclick: (e) => { e.preventDefault(); move(next[0]).catch((x) => alert(x.message)); } }, next[1]) : null;
    return h('a', { class: `task p-${t.priority}${t.overdue ? ' late' : ''}`, href },
      h('div', { class: 'tt' }, t.title),
      h('div', { class: 'row tm' }, t.priority !== 'normal' ? h('span', { class: `chip pr-${t.priority}` }, PRIO[t.priority]) : null,
        t.due_on ? h('span', { class: `chip${t.overdue ? ' c-urgent' : ''}` }, (t.overdue ? 'Late · ' : 'Due ') + shortDay(t.due_on)) : null,
        t.comments ? h('span', { class: 'chip' }, `💬 ${t.comments}`) : null),
      h('div', { class: 'row tm' }, h('span', { class: 'who-av', 'aria-hidden': 'true' }, t.assignee ? initials(t.assignee) : '?'), h('span', { class: 'hint spacer' }, t.assignee ?? 'Not assigned'), btn));
  }

  function taskForm(company, data, p, done, existing) {
    const title = h('input', { value: p.title ?? '', 'aria-label': 'Task' });
    const who = h('select', { 'aria-label': 'Person', disabled: !data.can_assign_others },
      h('option', { value: '' }, data.can_assign_others ? 'Not assigned yet' : 'Me'),
      data.members.map((m) => h('option', { value: m.id, selected: m.id === (p.assignee_id ?? (data.can_assign_others ? '' : me.user.id)) }, m.name)));
    const prio = h('select', { 'aria-label': 'Priority' }, Object.entries(PRIO).map(([k, l]) => h('option', { value: k, selected: k === (p.priority ?? 'normal') }, l)));
    const due = h('input', { type: 'date', value: p.due_on ?? '', 'aria-label': 'Due date' });
    const details = h('textarea', { value: p.details ?? '', placeholder: 'Details, address, phone number… (optional)', 'aria-label': 'Details' });
    const o = h('div');
    const save = h('button', { class: 'primary' }, existing ? 'Save changes' : 'Assign task');
    save.addEventListener('click', busy(save, async () => {
      const body = { title: title.value, assignee_id: who.value || null, priority: prio.value, due_on: due.value || null, details: details.value };
      try {
        if (existing) await api(`/api/companies/${company.id}/tasks/${existing.id}`, { method: 'PUT', body: { ...body, version: existing.version } });
        else await api(`/api/companies/${company.id}/tasks`, { method: 'POST', body });
        await done();
      } catch (e) { o.replaceChildren(notice('error', e.message)); }
    }));
    return h('div', { class: 'reply' },
      p.understood?.length ? h('div', { class: 'chips' }, h('span', { class: 'hint' }, 'Understood as:'), p.understood.map((c) => h('span', { class: 'chip' }, c))) : null,
      h('label', {}, 'What needs to be done'), title,
      h('div', { class: 'grid3' }, h('div', {}, h('label', {}, 'Person'), who), h('div', {}, h('label', {}, 'Priority'), prio), h('div', {}, h('label', {}, 'Due date'), due)),
      h('label', {}, 'Details'), details, o, h('div', { class: 'row' }, save, existing ? null : h('span', { class: 'hint' }, 'The person sees it under “My tasks” when they sign in.')));
  }

  async function taskDialog(company, data, taskId, close) {
    let t;
    try { t = await api(`/api/companies/${company.id}/tasks/${taskId}`); } catch (e) { document.getElementById('main')?.prepend(notice('error', e.message)); return; }
    const dlg = h('dialog', { class: 'task-dlg', 'aria-labelledby': 'tdh' });
    const shut = () => { dlg.close(); dlg.remove(); close(); };
    dlg.addEventListener('cancel', (e) => { e.preventDefault(); shut(); });
    const body = h('div');
    const canEdit = data.can_assign_others || (data.can_work && t.created_by === me.user.id);
    const statusRow = h('div', { class: 'seg', role: 'group', 'aria-label': 'Status' }, TSTATUS.map(([k, l]) => h('button', { 'aria-pressed': String(t.status === k), disabled: !canMove(data, t),
      onclick: async () => { try { await api(`/api/companies/${company.id}/tasks/${t.id}/status`, { method: 'POST', body: { status: k } }); dlg.close(); dlg.remove(); render(); } catch (e) { body.prepend(notice('error', e.message)); } } }, l)));
    const comment = h('textarea', { placeholder: 'Write an update or a question…', 'aria-label': 'Comment' });
    const send = h('button', {}, 'Add comment');
    send.addEventListener('click', busy(send, async () => {
      if (!comment.value.trim()) return;
      try { await api(`/api/companies/${company.id}/tasks/${t.id}/comments`, { method: 'POST', body: { body: comment.value } }); dlg.close(); dlg.remove(); taskDialog(company, data, taskId, close); } catch (e) { body.prepend(notice('error', e.message)); }
    }));
    const editBtn = canEdit ? h('button', { onclick: () => body.replaceChildren(taskForm(company, data, t, async () => { dlg.close(); dlg.remove(); render(); }, t)) }, 'Edit') : null;
    add(body,
      h('dl', { class: 'facts' }, h('dt', {}, 'Person'), h('dd', {}, t.assignee ?? 'Not assigned'), h('dt', {}, 'Due'), h('dd', { class: t.overdue ? 'late-t' : '' }, t.due_on ? shortDay(t.due_on) + (t.overdue ? ' (late)' : '') : '—'),
        h('dt', {}, 'Priority'), h('dd', {}, PRIO[t.priority]), h('dt', {}, 'Given by'), h('dd', {}, `${t.created_by_name ?? '—'} · ${when(t.created_at)}`)),
      t.details ? h('p', { class: 'pre' }, t.details) : null,
      h('h3', {}, 'Updates'), t.comments_list.length ? h('ul', { class: 'feed' }, t.comments_list.map((c) => h('li', {}, h('div', {}, h('strong', {}, c.user), h('span', { class: 'hint' }, ' · ' + when(c.created_at)), h('p', { class: 'pre' }, c.body))))) : h('p', { class: 'hint' }, 'No updates yet.'),
      data.can_work ? h('div', {}, comment, h('div', { class: 'row' }, send)) : null);
    dlg.append(h('div', { class: 'row' }, h('h2', { id: 'tdh', class: 'spacer tight' }, t.title), editBtn, h('button', { onclick: shut, 'aria-label': 'Close' }, '×')), statusRow, body);
    document.body.append(dlg);
    dlg.showModal();
  }

  // ---------- Connections ----------
  // What to connect for each feature, so a new owner knows exactly what to set up for 100% use.
  function setupChecklist(st, conn) {
    const yes = (ok) => h('span', { class: `badge ${ok ? 'live' : 'planned'}` }, ok ? '✓ Connected' : 'Not connected yet');
    const link = (url) => h('a', { href: url, target: '_blank', rel: 'noopener', class: 'button-link small' }, 'Open ↗');
    const rows = [
      ['Email Desk', 'Gmail', 'https://accounts.google.com/', 'Needed', st.gmail_ready && (st.mailboxes?.length > 0), 'Read the inbox, sort it, and reply with drafts you approve. Connect each mailbox below with the “Connect with Google” button. A free Google account is enough.'],
      ['AI drafting (all features)', 'Anthropic (Claude) API key', 'https://console.anthropic.com/settings/keys', 'Needed', st.ai_ready, 'Writes the replies, captions, articles and video plans. The server owner creates an API key here and adds it (see README). Without it, simple templates are used.'],
      ['Posts, Marketplace, Photo library (photos & short videos)', 'Canva', 'https://www.canva.com/signup', 'Recommended', conn.canva?.connected, 'Makes real-looking photos and 10-second videos in your own Canva account (free plan works).'],
      ['Photos (another way)', 'Cloudflare (FLUX picture model)', 'https://dash.cloudflare.com/sign-up', 'Optional', conn.picture?.ready, 'A free picture model on your own Cloudflare account. An alternative to Canva for photos.'],
      ['Video Editing — automatic, any language', 'Auphonic', 'https://auphonic.com/accounts/signup/', 'Optional', conn.video?.auphonic?.connected, 'Edits any language — Persian, Dari, Pashto too. Free for 2 hours of video a month. (CapCut and Premiere have no connector, so this does the automatic cutting and cleaning instead.)'],
      ['Video Editing — automatic, English', 'Descript', 'https://www.descript.com/', 'Optional', conn.video?.descript?.connected, 'Edits English and other Latin-alphabet videos. Without a video editor connected, the video is edited on this server.'],
      ['Posts & Scheduling (publishing)', 'Buffer', 'https://buffer.com/', 'Coming (Phase 3)', false, 'Will queue approved posts to Facebook, Instagram, LinkedIn. Not built yet.'],
      ['Website Content (publishing)', 'WordPress', 'https://wordpress.com/', 'Coming (Phase 2)', false, 'Will publish approved articles to your WordPress site. Not built yet.'],
    ];
    return h('section', { class: 'card' },
      h('h2', {}, 'What to connect'),
      h('p', { class: 'hint' }, 'The list a new owner follows to use every feature. Click “Open ↗” to go to each service and make your account, then connect it on this page below. Billing, Team Work Center, Marketplace listings (you post them on Facebook yourself), Approvals and Activity need no connector. The server owner sets SD_SECRET_KEY once (see README) so your keys can be stored safely.'),
      h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Feature'), h('th', {}, 'Connect'), h('th', {}, 'Link'), h('th', {}, 'Need'), h('th', {}, 'State'))),
        h('tbody', {}, rows.map(([feat, connName, url, need, ok, why]) => h('tr', {},
          h('td', {}, h('strong', {}, feat), h('div', { class: 'hint' }, why)),
          h('td', {}, connName), h('td', {}, link(url)), h('td', {}, need),
          h('td', {}, need.startsWith('Coming') ? h('span', { class: 'badge planned' }, 'Planned') : yes(ok)))))));
  }

  async function viewConnections({ company, main, r }) {
    const st = await api(`/api/companies/${company.id}/email`);
    const conn = await api(`/api/companies/${company.id}/connections`);
    const isAdmin = isAdminRole(company);
    add(main, h('h1', {}, 'Connections'), h('p', { class: 'sub-title' }, 'Your own accounts, connected by you. Choose how many mailboxes: one, two or ten. Each one is shown separately in Email Desk.'));
    if (r.query.get('notice')) add(main, notice('info', r.query.get('notice')));
    add(main, setupChecklist(st, conn));
    const rows = st.mailboxes.map((m) => {
      const lbl = h('input', { value: m.label, 'aria-label': `Name for ${m.address}`, disabled: !isAdmin });
      const o = h('div');
      const save = h('button', {}, 'Rename');
      save.addEventListener('click', busy(save, async () => { try { await api(`/api/companies/${company.id}/email/mailboxes/${m.id}`, { method: 'PUT', body: { label: lbl.value } }); render(); } catch (e) { o.replaceChildren(notice('error', e.message)); } }));
      const disc = h('button', { class: 'danger' }, 'Disconnect');
      disc.addEventListener('click', busy(disc, async () => {
        if (!confirm(`Disconnect ${m.address}? Social Desk stops reading it and forgets its sorted list. Your Gmail is not changed.`)) return;
        await api(`/api/companies/${company.id}/email/mailboxes/${m.id}`, { method: 'DELETE' }); render();
      }));
      return h('li', {}, h('div', { class: 'spacer' }, h('strong', {}, m.address), h('div', { class: 'hint' }, m.status === 'connected' ? `Connected · last sorted ${m.last_sync_at ? when(m.last_sync_at) : 'not yet'}` : 'Needs to be reconnected'), m.last_error ? h('div', { class: 'hint' }, m.last_error) : null),
        isAdmin ? h('div', { class: 'row' }, lbl, save, disc) : h('span', {}, m.label), o);
    });
    const label = h('input', { id: 'mbl', placeholder: 'e.g. Personal, Office 1, Office 2' });
    const hint = h('input', { id: 'mbh', type: 'email', placeholder: 'optional: the Gmail address' });
    const co = h('div');
    const connect = h('button', { class: 'primary', disabled: !st.gmail_ready }, 'Connect with Google');
    connect.addEventListener('click', busy(connect, async () => {
      try { const x = await api(`/api/companies/${company.id}/email/connect`, { method: 'POST', body: { label: label.value, login_hint: hint.value } }); location.href = x.url; } catch (e) { co.replaceChildren(notice('error', e.message)); }
    }));
    add(main, h('section', { class: 'card' }, h('h2', {}, 'Gmail mailboxes'),
      rows.length ? h('ul', { class: 'links' }, rows) : h('p', { class: 'hint' }, 'No mailbox connected yet.'),
      isAdmin ? h('div', {}, h('h2', {}, 'Connect another mailbox'),
        !st.gmail_ready ? notice('warn', 'Gmail is not set up on this server yet. The server owner adds the Google sign-in keys and SD_SECRET_KEY (see README).') : null,
        h('div', { class: 'grid2' }, h('div', {}, h('label', { for: 'mbl' }, 'Name it'), label), h('div', {}, h('label', { for: 'mbh' }, 'Gmail address'), hint)), co,
        h('div', { class: 'row' }, connect, h('span', { class: 'hint' }, 'Google asks you to allow access. Social Desk reads, drafts and sends only when you press Send. You can disconnect at any time.')))
        : h('p', { class: 'hint' }, 'Only an owner or admin connects mailboxes.')));
    add(main, await canvaCard(company, isAdmin));
    add(main, await videoEditorCard(company, isAdmin));
    add(main, await pictureCard(company, isAdmin));
    add(main, h('section', { class: 'card' }, h('h2', {}, 'Other connections'), h('ul', { class: 'links' },
      h('li', {}, h('div', { class: 'spacer' }, h('strong', {}, 'Claude AI (drafting)'), h('div', { class: 'hint' }, st.ai_ready ? 'On: reply drafts and Write with AI use Claude.' : 'Off: drafts use templates. The server owner adds an Anthropic API key to switch it on.')), h('span', { class: `badge ${st.ai_ready ? 'live' : 'planned'}` }, st.ai_ready ? 'On' : 'Off')),
      h('li', {}, h('div', { class: 'spacer' }, h('strong', {}, 'Buffer (social posts)'), h('div', { class: 'hint' }, 'Arrives with Posts & Scheduling.')), h('span', { class: 'badge planned' }, 'Planned · Phase 3')),
      h('li', {}, h('div', { class: 'spacer' }, h('strong', {}, 'WordPress website'), h('div', { class: 'hint' }, 'Arrives with Website Content.')), h('span', { class: 'badge planned' }, 'Planned · Phase 2')))));
  }

  // Canva: the company's own Canva account makes real-looking photos for posts (signed in through Canva).
  async function canvaCard(company, isAdmin) {
    const base = `/api/companies/${company.id}/connections`;
    const st = (await api(base)).canva;
    const out = h('div');
    const badge = h('span', { class: `badge ${st.connected ? 'live' : 'planned'}` }, st.connected ? 'On' : 'Off');
    const connect = h('button', { class: 'primary' }, st.connected ? 'Sign in to Canva again' : 'Connect Canva');
    connect.addEventListener('click', busy(connect, async () => {
      try { const x = await api(`${base}/canva/connect`, { method: 'POST', body: {} }); location.href = x.url; } catch (e) { out.replaceChildren(notice('error', e.message)); }
    }));
    const testBtn = h('button', {}, 'Make a test picture');
    testBtn.addEventListener('click', busy(testBtn, async () => {
      out.replaceChildren(notice('info', 'Canva is making a test picture… this can take up to a minute.'));
      try {
        const r = await api(`${base}/canva/test`, { method: 'POST', body: {} });
        out.replaceChildren(notice('ok', 'It works. Canva just made this picture (it is also saved in your Canva account):'), h('img', { src: r.data, alt: 'Test picture made by Canva', class: 'pic-test' }),
          r.link ? h('p', {}, h('a', { href: r.link, target: '_blank', rel: 'noopener' }, 'Open it in Canva')) : null);
      } catch (e) { out.replaceChildren(notice('error', e.message)); }
    }));
    const disc = h('button', { class: 'danger' }, 'Disconnect');
    disc.addEventListener('click', busy(disc, async () => { if (!confirm('Disconnect Canva? Social Desk forgets the Canva sign-in. Your Canva account and designs are not changed.')) return; await api(`${base}/canva`, { method: 'DELETE' }); render(); }));
    return h('section', { class: 'card', id: 'canva-service' },
      h('div', { class: 'row' }, h('h2', { class: 'spacer' }, 'Canva (real-looking photos)'), badge),
      h('p', { class: 'hint' }, 'Connect your own Canva account (free or paid). Claude writes what the picture should show and Canva makes a real-looking photo of it for your poster, reel or article; each picture is also saved in your Canva account. Only the picture description is sent to Canva, never your caption or customer data. Canva’s own limits for your plan apply.'),
      st.connected ? h('p', {}, `Connected since ${when(st.connected_at)}.`) : h('p', {}, 'Not connected yet.'),
      isAdmin ? h('div', {},
        !st.can_store ? notice('warn', 'This server cannot store keys yet: the server owner sets SD_SECRET_KEY (see README).') : null,
        h('div', { class: 'row' }, connect, st.connected ? testBtn : null, st.connected ? disc : null),
        st.connected ? null : h('p', { class: 'hint' }, 'Press Connect Canva, sign in to Canva and press Allow. You come back here when it is done.'),
        out)
        : h('p', { class: 'hint' }, 'Only an owner or admin connects Canva.'));
  }

  // Video editor: the company's own Auphonic (any language) and/or Descript (English and other Latin-alphabet
  // languages) account. With one connected, the automatic video edit is made there and comes back here.
  async function videoEditorCard(company, isAdmin) {
    const base = `/api/companies/${company.id}/connections`;
    const st = (await api(base)).video;
    const on = st.auphonic.connected || st.descript.connected;
    const one = (k, name, where, what) => {
      const s = st[k], out = h('div');
      const key = h('input', { type: 'password', id: `ve-key-${k}`, autocomplete: 'off', placeholder: `${name} API key` });
      const save = h('button', { class: 'primary' }, s.connected ? 'Change key' : `Connect ${name}`);
      save.addEventListener('click', busy(save, async () => {
        out.replaceChildren(notice('info', `Checking the key with ${name}…`));
        try { await api(`${base}/video/${k}`, { method: 'PUT', body: { key: key.value } }); render(); } catch (e) { out.replaceChildren(notice('error', e.message)); }
      }));
      const disc = h('button', { class: 'danger' }, 'Disconnect');
      disc.addEventListener('click', busy(disc, async () => { if (!confirm(`Disconnect ${name}? Social Desk forgets the key. Your ${name} account is not changed.`)) return; await api(`${base}/video/${k}`, { method: 'DELETE' }); render(); }));
      return h('div', { class: 've-editor' },
        h('div', { class: 'row' }, h('h3', { class: 'spacer' }, name), h('span', { class: `badge ${s.connected ? 'live' : 'planned'}` }, s.connected ? 'On' : 'Off')),
        h('p', { class: 'hint' }, what),
        s.connected ? h('p', {}, `Connected since ${when(s.connected_at)}${s.account && s.account !== 'connected' ? ` (${s.account})` : ''}${s.hours_left != null ? ` · ${s.hours_left} h left this month` : ''}.`) : null,
        isAdmin ? h('div', {},
          h('label', { for: `ve-key-${k}` }, `${name} API key`), key,
          h('p', { class: 'hint' }, where),
          h('div', { class: 'row' }, save, s.connected ? disc : null), out) : null);
    };
    return h('section', { class: 'card', id: 'video-editor-service' },
      h('div', { class: 'row' }, h('h2', { class: 'spacer' }, 'Video editor (automatic editing)'), h('span', { class: `badge ${on ? 'live' : 'planned'}` }, on ? 'On' : 'Off')),
      h('p', { class: 'hint' }, 'Connect an outside video editor with your own account. Claude listens to the video and decides what to remove (sentences said twice, false starts, long pauses between sentences); the editor cuts it, removes “um/uh” and coughs, cleans the background noise and evens out the voice. The finished video comes back to Video Editing, ready to watch and download. Nothing is posted anywhere. Without one, the video is edited on this server.'),
      !st.can_store && isAdmin ? notice('warn', 'This server cannot store keys yet: the server owner sets SD_SECRET_KEY (see README).') : null,
      one('auphonic', 'Auphonic', 'Free for 2 hours of video a month (free videos get a short Auphonic jingle). Sign up at auphonic.com, then Account settings → API keys → create a key, and paste it here.',
        'Works in every language, Persian, Dari and Pashto included: it listens to the sound itself. Used for every automatic edit when connected.'),
      one('descript', 'Descript', 'Descript has a free plan with a few media minutes; editing uses its AI credits. In Descript: Settings → API tokens → Create token, and paste it here.',
        'Its AI editor (Underlord) edits English and other Latin-alphabet languages only, so it is used just for those videos; Persian and Pashto videos go to Auphonic or are edited here.'),
      isAdmin ? null : h('p', { class: 'hint' }, 'Only an owner or admin connects a video editor.'));
  }

  // Picture service: real-looking photos for posts from FLUX on the company's own (free) Cloudflare account.
  async function pictureCard(company, isAdmin) {
    const base = `/api/companies/${company.id}/connections`;
    const st = (await api(base)).picture;
    const out = h('div');
    const box = h('section', { class: 'card', id: 'picture-service' });
    const badge = h('span', { class: `badge ${st.ready ? 'live' : 'planned'}` }, st.ready ? 'On' : 'Off');
    const head = h('div', { class: 'row' }, h('h2', { class: 'spacer' }, 'Picture service (real-looking photos)'), badge);
    const about = h('p', { class: 'hint' }, 'Claude writes what the picture should show; FLUX (a free, open picture model) makes a real-looking photo of it for your poster, reel or article. It runs on your own Cloudflare account, which has a free daily allowance. Only the picture description is sent, never your caption or customer data.');
    const state = st.connected ? h('p', {}, `Connected: Cloudflare account ${st.account_hint}, since ${when(st.connected_at)}.`) : st.from_server ? h('p', {}, 'On: the server owner has set up a picture service for everyone on this server.') : h('p', {}, 'Not connected yet.');
    const testBtn = h('button', {}, 'Make a test picture');
    testBtn.addEventListener('click', busy(testBtn, async () => {
      out.replaceChildren(notice('info', 'Making a test picture… this can take up to a minute.'));
      try { const r = await api(`${base}/picture/test`, { method: 'POST', body: {} }); out.replaceChildren(notice('ok', 'It works. This picture was just made by your picture service:'), h('img', { src: r.data, alt: 'Test picture made by the picture service', class: 'pic-test' })); } catch (e) { out.replaceChildren(notice('error', e.message)); }
    }));
    const disc = h('button', { class: 'danger' }, 'Disconnect');
    disc.addEventListener('click', busy(disc, async () => { if (!confirm('Disconnect the picture service? Social Desk forgets the Cloudflare key. Your Cloudflare account is not changed.')) return; await api(`${base}/picture`, { method: 'DELETE' }); render(); }));
    const acc = h('input', { id: 'cfacc', autocomplete: 'off', spellcheck: 'false', placeholder: '32 letters and numbers' });
    const tok = h('input', { id: 'cftok', type: 'password', autocomplete: 'off', spellcheck: 'false', placeholder: 'Paste the API token' });
    const saveBtn = h('button', { class: 'primary' }, st.connected ? 'Replace the key' : 'Connect');
    saveBtn.addEventListener('click', busy(saveBtn, async () => {
      try { await api(`${base}/picture`, { method: 'PUT', body: { account_id: acc.value, token: tok.value } }); tok.value = ''; render(); } catch (e) { out.replaceChildren(notice('error', e.message)); }
    }));
    const steps = h('ol', { class: 'steps' },
      h('li', {}, 'Make a free account at cloudflare.com (or sign in).'),
      h('li', {}, 'Copy your Account ID: on the Cloudflare dashboard, open “Workers AI” (or the account home); the Account ID is shown on the right.'),
      h('li', {}, 'Make an API token: My Profile → API Tokens → Create Token → use the “Workers AI” template → Create. Copy the token (Cloudflare shows it once).'),
      h('li', {}, 'Paste both here and press Connect, then “Make a test picture”.'));
    box.append(head, about, state,
      isAdmin ? h('div', {},
        !st.can_store ? notice('warn', 'This server cannot store keys yet: the server owner sets SD_SECRET_KEY (see README).') : null,
        st.ready ? h('div', { class: 'row' }, testBtn, st.connected ? disc : null) : null,
        h('details', { open: !st.ready }, h('summary', {}, st.connected ? 'Change the Cloudflare key' : 'Connect your Cloudflare account (about 5 minutes)'), steps,
          h('div', { class: 'grid2' }, h('div', {}, h('label', { for: 'cfacc' }, 'Account ID'), acc), h('div', {}, h('label', { for: 'cftok' }, 'API token'), tok)),
          h('div', { class: 'row' }, saveBtn, h('span', { class: 'hint' }, 'The token is stored encrypted and never shown again. Pictures are paid by your Cloudflare account after its free daily allowance.'))),
        out)
        : h('p', { class: 'hint' }, 'Only an owner or admin connects the picture service.'));
    return box;
  }

  // ---------- Marketplace: photos + price in, Claude writes the listing, approve, post on Facebook ----------
  const FB_CREATE = 'https://www.facebook.com/marketplace/create/item';
  const L_LABEL = { draft: 'Draft', approved: 'Approved — post it now', listed: 'On Marketplace', sold: 'Sold', cancelled: 'Cancelled' };
  const L_BADGE = { draft: 'draft', approved: 'issued', listed: 'live', sold: 'paid', cancelled: 'planned' };
  // A frame from a phone video, as a JPEG data URL, so Claude can see the item (null if the browser cannot play it).
  function videoFrame(file, at) {
    return new Promise((res) => {
      const url = URL.createObjectURL(file);
      const v = document.createElement('video');
      const done = (x) => { URL.revokeObjectURL(url); res(x); };
      v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = url;
      const t = setTimeout(() => done(null), 8000);
      v.onerror = () => { clearTimeout(t); done(null); };
      v.onloadedmetadata = () => { v.currentTime = Math.min(Math.max(0.5, (v.duration || 1) * at), Math.max(0, (v.duration || 1) - 0.1)); };
      v.onseeked = () => {
        clearTimeout(t);
        const k = Math.min(1, 1080 / Math.max(v.videoWidth || 1, v.videoHeight || 1));
        const c = document.createElement('canvas'); c.width = Math.round(v.videoWidth * k); c.height = Math.round(v.videoHeight * k);
        if (!c.width || !c.height) { done(null); return; }
        c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
        const d = c.toDataURL('image/jpeg', 0.7);
        done(d.length < 520_000 ? d : c.toDataURL('image/jpeg', 0.5));
      };
    });
  }
  async function copyOut(text, btn) {
    try { await navigator.clipboard.writeText(text); const t = btn.textContent; btn.textContent = '✓ Copied'; setTimeout(() => { btn.textContent = t; }, 1500); } catch { alert(text); }
  }

  async function viewMarketplace(ctx) {
    const { company, main, r } = ctx;
    const base = `/api/companies/${company.id}/marketplace`;
    const link = (...p) => `#/c/${company.id}/marketplace${p.length ? `/${p.join('/')}` : ''}`;
    const data = await api(base);
    if (r.rest[0] === 'messages') { await messagesPage(ctx, base, link); return; }
    if (r.rest[0]) { await listingPage(ctx, data, await api(`${base}/listings/${r.rest[0]}`), base, link); return; }
    add(main, h('div', { class: 'row page-head' }, h('div', { class: 'spacer' }, h('h1', {}, 'Marketplace'),
      h('p', { class: 'sub-title' }, 'Add photos or a video of the item and its price. Claude looks at the photos, reads the labels, judges the condition and writes the title, category and description. You check and approve it, then post it on Facebook Marketplace in about a minute.'))));
    // Pickup location: set once, used for every listing until someone changes it.
    const locBox = h('section', { class: 'card mk-loc' });
    const drawLoc = (editing) => {
      if (!data.location && !editing && data.can_write) { locBox.hidden = true; return; } // the new-listing form asks for it once
      locBox.hidden = false;
      if (data.location && !editing) {
        locBox.replaceChildren(h('div', { class: 'row' }, h('span', { class: 'spacer' }, '📍 Pickup location: ', h('strong', {}, data.location)),
          data.can_write ? h('button', { onclick: () => drawLoc(true) }, 'Change') : null));
        return;
      }
      const inp = h('input', { id: 'mkloc', value: data.location, placeholder: 'e.g. Scarborough, Toronto, ON', autocomplete: 'address-level2' });
      const save = h('button', { class: 'primary' }, 'Save location');
      const o = h('div');
      save.addEventListener('click', busy(save, async () => { try { data.location = (await api(`${base}/location`, { method: 'PUT', body: { location: inp.value } })).location; drawLoc(false); } catch (e) { o.replaceChildren(notice('error', e.message)); } }));
      locBox.replaceChildren(h('label', { for: 'mkloc' }, data.location ? 'New pickup location (used for the next listings)' : '📍 Where do buyers pick up? Set it once; it is used for every listing until you change it.'),
        h('div', { class: 'row' }, inp, data.can_write ? save : null, data.location ? h('button', { onclick: () => drawLoc(false) }, 'Keep it') : null), o);
    };
    drawLoc(false);
    add(main, data.waiting ? h('a', { class: 'notice warn mk-alert', href: link('messages') }, `🔔 ${data.waiting} buyer message${data.waiting === 1 ? ' needs' : 's need'} your answer (discount, pickup time, address or phone). Open →`) : null,
      h('div', { class: 'row' }, h('a', { class: 'button-link', href: link('messages') }, `💬 Buyer messages${data.waiting ? ` (${data.waiting})` : ''}`)), locBox);
    if (data.can_write) add(main, newListingCard(data, base, link));
    add(main, h('h2', {}, 'Your listings'));
    if (!data.listings.length) { add(main, h('div', { class: 'card empty' }, 'No listings yet.')); return; }
    add(main, h('ul', { class: 'mk-grid' }, data.listings.map((l) => {
      const pic = l.media.find((x) => x.kind === 'photo');
      return h('li', {}, h('a', { class: 'mk-card', href: link(l.id) },
        pic ? h('img', { src: pic.url, alt: l.title, loading: 'lazy' }) : h('div', { class: 'mk-nopic' }, l.media.length ? '🎬' : '📷'),
        h('strong', {}, l.title || 'Untitled item'), h('div', { class: 'row' }, h('span', { class: 'spacer' }, l.price ? `$${l.price}` : ''), h('span', { class: `badge ${L_BADGE[l.status]}` }, l.pending ? 'Pending' : L_LABEL[l.status]))));
    })));
  }

  // A photo from a phone or computer as a small JPEG data URL; tries the studio's way, then the browser's
  // own decoder. Throws with a plain reason (iPhone HEIC on a browser that cannot open it).
  async function photoData(file) {
    const ST = window.SocialDeskStudio;
    try { return await ST.shrinkPhoto(file.type ? file : new File([file], file.name, { type: 'image/jpeg' })); } catch { /* next way */ }
    try {
      const bm = await createImageBitmap(file, { imageOrientation: 'from-image' });
      for (const [side, q] of [[1080, 0.8], [860, 0.65], [700, 0.55]]) {
        const k = Math.min(1, side / Math.max(bm.width, bm.height));
        const c = document.createElement('canvas'); c.width = Math.round(bm.width * k); c.height = Math.round(bm.height * k);
        c.getContext('2d').drawImage(bm, 0, 0, c.width, c.height);
        const d = c.toDataURL('image/jpeg', q);
        if (d.length < 280_000) return d;
      }
    } catch { /* below */ }
    if (/\.hei[cf]$/i.test(file.name) || /hei[cf]/i.test(file.type)) throw new Error('iPhone HEIC photo that this browser cannot open. On the iPhone: Settings → Camera → Formats → Most Compatible, or share the photo as JPG.');
    throw new Error('this file could not be opened as a photo. Use JPG or PNG.');
  }

  // New listing: at the top only "Add photos or a video" and the price (and the pickup location the first
  // time). As soon as there is a photo and a price, Claude looks at the item and writes the listing.
  function newListingCard(data, base, link) {
    const picked = []; // { file, kind, url, data? (photo JPEG), frames? (video) }
    const files = h('input', { type: 'file', accept: 'image/*,video/*', multiple: true, class: 'mk-file', id: 'mkfiles' });
    const morePhoto = h('input', { type: 'file', accept: 'image/*', multiple: true, class: 'mk-file', id: 'mkfiles_p' });
    const moreVideo = h('input', { type: 'file', accept: 'video/*', class: 'mk-file', id: 'mkfiles_v' });
    const count = h('span', { class: 'hint' });
    const moreRow = h('div', { class: 'row mk-more', hidden: true },
      h('label', { for: 'mkfiles_p', class: 'button-link', role: 'button', tabindex: '0' }, '➕ Next photo'), morePhoto,
      h('label', { for: 'mkfiles_v', class: 'button-link', role: 'button', tabindex: '0' }, '🎬 Next video'), moreVideo, count);
    const thumbs = h('div', { class: 'mk-thumbs' });
    const out = h('div', { role: 'status' });
    const tip = h('div', { role: 'status' });
    const drawThumbs = () => { drawCount(); thumbs.replaceChildren(...picked.map((p, i) => h('div', { class: 'mk-thumb' },
      p.kind === 'photo' ? h('img', { src: p.url, alt: `Photo ${i + 1}` }) : h('video', { src: p.url, muted: true, playsinline: true }),
      h('button', { class: 'mk-x', 'aria-label': 'Remove', onclick: () => { URL.revokeObjectURL(p.url); picked.splice(i, 1); drawThumbs(); } }, '×')))); };
    function drawCount() {
      const ph = picked.filter((p) => p.kind === 'photo').length;
      const vi = picked.length - ph;
      moreRow.hidden = !picked.length;
      count.textContent = `${ph} of 10 photos · ${vi} of 2 videos`;
    }
    const addBtn = h('label', { for: 'mkfiles', class: 'mk-pick', role: 'button', tabindex: '0' }, '📷 Add photos or a video');
    addBtn.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); files.click(); } });
    const price = h('input', { id: 'mkprice', inputmode: 'decimal', placeholder: 'e.g. 120', autocomplete: 'off' });
    const loc = data.location ? null : h('input', { id: 'mknewloc', placeholder: 'e.g. Scarborough, Toronto, ON', autocomplete: 'off' });
    let working = false;
    let preparing = 0;
    const validPrice = () => /^\$?\d{1,7}(\.\d{1,2})?$/.test(price.value.trim());
    const onPick = async (input) => {
      const list = [...(input.files ?? [])];
      input.value = '';
      const bad = [];
      preparing += 1;
      out.replaceChildren(notice('info', 'Adding…'));
      for (const f of list) {
        const kind = /^video\//.test(f.type) || /\.(mov|mp4|m4v|webm|3gp)$/i.test(f.name) ? 'video' : 'photo';
        if (picked.filter((p) => p.kind === kind).length >= (kind === 'photo' ? 10 : 2)) { bad.push(`${f.name}: at most ${kind === 'photo' ? '10 photos' : '2 videos'}`); continue; }
        try {
          if (kind === 'photo') { const d = await photoData(f); picked.push({ file: f, kind, url: d, data: d }); }
          else {
            const frames = [];
            for (const at of [0.2, 0.6]) { const fr = await videoFrame(f, at); if (fr) frames.push(fr); }
            picked.push({ file: f, kind, url: URL.createObjectURL(f), frames });
          }
          drawThumbs();
        } catch (e) { bad.push(`${f.name}: ${e.message}`); }
      }
      preparing -= 1;
      out.replaceChildren(bad.length ? notice('error', h('div', {}, 'Not added:', h('ul', {}, bad.map((b) => h('li', {}, b))))) : '');
      maybe();
    };
    for (const input of [files, morePhoto, moreVideo]) input.addEventListener('change', () => onPick(input));
    async function make() {
      if (working) return;
      const photos = picked.filter((p) => p.kind === 'photo').map((p) => p.data);
      const frames = picked.flatMap((p) => p.frames ?? []);
      const videos = picked.filter((p) => p.kind === 'video');
      if (!photos.length && !frames.length) { out.replaceChildren(notice('error', 'This browser cannot open the video to look at it. Add one photo of the item too.')); return; }
      working = true; addBtn.classList.add('disabled'); price.disabled = true;
      out.replaceChildren(notice('info', data.ai_ready ? '✨ Claude is looking at the item and writing the listing…' : 'Saving…'));
      try {
        const l = await api(`${base}/listings`, { method: 'POST', body: { price: price.value.trim().replace(/^\$/, ''), note: '', photos, frames, video_coming: videos.length > 0, ...(loc ? { location: loc.value } : {}) } });
        for (const [i, v] of videos.entries()) {
          out.replaceChildren(notice('info', `Uploading video ${i + 1} of ${videos.length}…`));
          const res = await fetch(`${base}/listings/${l.id}/video`, { method: 'POST', headers: { 'Content-Type': v.file.type || 'video/quicktime', 'X-CSRF-Token': me.csrf, Accept: 'application/json' }, body: v.file, credentials: 'same-origin' });
          if (!res.ok) { const j = await res.json().catch(() => ({})); alert(`The video was not kept: ${j.error ?? res.status}. The listing is saved.`); }
        }
        location.hash = link(l.id);
      } catch (e) { out.replaceChildren(notice('error', e.message)); } finally { working = false; addBtn.classList.remove('disabled'); price.disabled = false; }
    }
    function maybe() {
      if (working || preparing || !picked.length) return;
      if (!validPrice()) { tip.replaceChildren(notice('info', price.value.trim() ? 'Price: digits only, e.g. 120 or 120.50.' : '💲 Now write the price. Claude starts as soon as it is there.')); return; }
      if (loc && !loc.value.trim()) { tip.replaceChildren(notice('info', '📍 Write your pickup location once (it is kept for the next listings).')); return; }
      tip.replaceChildren();
      clearTimeout(startTimer);
      tip.replaceChildren(notice('info', '✨ Claude starts in a few seconds. Add more photos now with “➕ Next photo” if you have them.'));
      startTimer = setTimeout(() => { tip.replaceChildren(); make(); }, 6000);
    }
    let startTimer = null;
    let timer = null;
    for (const el of [price, loc].filter(Boolean)) {
      el.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(maybe, 1000); });
      el.addEventListener('change', () => { clearTimeout(timer); maybe(); });
    }
    return h('section', { class: 'card compose' }, h('h2', {}, 'New listing: photos and price'),
      h('p', { class: 'hint' }, 'Add photos (any photo from your phone or computer) or a short video, and write the price. Claude then writes the title, category, condition and description by itself.'),
      h('div', { class: 'mk-top' }, h('div', {}, addBtn, files), h('div', { class: 'mk-price' }, h('label', { for: 'mkprice' }, '💲 Price (CAD)'), price),
        loc ? h('div', { class: 'mk-price' }, h('label', { for: 'mknewloc' }, '📍 Pickup location (asked once)'), loc) : null),
      thumbs, moreRow, out, tip);
  }

  // ---------- Marketplace: buyer messages, answered by Claude; the seller decides discounts, pickups, address, phone ----------
  const KIND_LABEL = { basic: 'Simple question', offer: 'Discount / offer', pickup: 'Pickup time', address: 'Exact address', phone: 'Phone number', other: 'Question' };
  async function messagesPage({ company, main }, base, link) {
    const d = await api(`${base}/messages`);
    const out = h('div');
    const act = (label, fn, cls = '') => { const b = h('button', { class: cls }, label); b.addEventListener('click', busy(b, async () => { try { await fn(); render(); } catch (e) { out.replaceChildren(notice('error', e.message)); } })); return b; };
    const copy = (label, text) => { const b = h('button', {}, label); b.addEventListener('click', () => copyOut(text, b)); return b; };
    const flat = d.threads.flatMap((t) => t.messages.map((m, i) => ({ t, m, asked: [...t.messages.slice(0, i)].reverse().find((x) => x.dir === 'in') })));
    const needs = flat.filter((x) => x.m.status === 'needs_seller');
    const ready = flat.filter((x) => x.m.status === 'ready');
    const when = (iso) => new Date(iso).toLocaleString('en-CA', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

    const auto = h('input', { type: 'checkbox', id: 'mkauto', checked: d.auto_basic, disabled: !d.can_write });
    auto.addEventListener('change', async () => { try { await api(`${base}/auto`, { method: 'PUT', body: { on: auto.checked } }); render(); } catch (e) { auto.checked = !auto.checked; out.replaceChildren(notice('error', e.message)); } });

    const needCard = (x) => {
      const ta = h('textarea', { rows: 3, value: x.m.text, 'aria-label': 'Reply' });
      const at = x.m.kind === 'pickup' ? h('input', { type: 'datetime-local', 'aria-label': 'Pickup date and time' }) : null;
      const extra = x.m.kind === 'offer' && x.m.offer ? `Buyer offers ${x.m.offer} (your price $${x.t.listing?.price ?? '?'}).` : x.m.kind === 'pickup' && x.m.pickup_hint ? `Buyer asks for: ${x.m.pickup_hint}.` : x.m.kind === 'address' ? 'Write the exact address in place of [EXACT ADDRESS] if you agree.' : x.m.kind === 'phone' ? 'Write your number in place of [PHONE] if you agree, or answer that you prefer Messenger.' : '';
      return h('li', { class: 'card mk-msg' },
        h('div', { class: 'row' }, h('strong', { class: 'spacer' }, `${x.t.buyer} · ${x.t.listing?.title ?? 'listing'}`), h('span', { class: `chip mk-k-${x.m.kind}` }, KIND_LABEL[x.m.kind] ?? 'Question')),
        x.asked ? h('blockquote', { class: 'mk-quote' }, x.asked.text) : null,
        h('p', {}, h('strong', {}, '🔔 '), x.m.summary || 'The buyer needs your answer.', extra ? ` ${extra}` : ''),
        h('label', {}, 'Reply (change it if you like):'), ta,
        at ? h('div', {}, h('label', {}, '📅 Pickup date and time (goes on your pickup schedule when you approve)'), at) : null,
        d.can_write ? h('div', { class: 'row' },
          act('✓ Approve reply', async () => { await api(`${base}/messages/${x.m.id}/approve`, { method: 'POST', body: { text: ta.value, ...(at?.value ? { pickup_at: new Date(at.value).toISOString() } : {}) } }); }, 'primary'),
          act('Do not answer', async () => { await api(`${base}/messages/${x.m.id}/decline`, { method: 'POST', body: {} }); })) : null);
    };
    const readyCard = (x) => h('li', { class: 'row tpl-row' }, h('span', { class: 'spacer' }, h('strong', {}, `To ${x.t.buyer}: `), x.m.text, h('span', { class: 'hint' }, ` · ${x.t.listing?.title ?? ''}`)),
      copy('Copy', x.m.text), d.can_write ? act('I sent it', async () => { await api(`${base}/messages/${x.m.id}/sent`, { method: 'POST', body: {} }); }) : null);

    // Add a buyer's message by hand (to test now, and until Facebook is connected).
    const lsel = h('select', { id: 'mkml' }, d.listings.map((l) => h('option', { value: l.id }, l.title || 'Untitled item')));
    const who = h('input', { id: 'mkmb', placeholder: 'Buyer name, e.g. Sam K.' });
    const txt = h('textarea', { id: 'mkmt', rows: 3, placeholder: 'Paste the buyer’s message, e.g. “Is this still available? Would you take $30?”' });
    const addOut = h('div');
    const addBtn = h('button', { class: 'primary' }, d.ai_ready ? '✨ Claude: read and answer' : 'Add the message');
    addBtn.addEventListener('click', busy(addBtn, async () => {
      try { await api(`${base}/messages`, { method: 'POST', body: { listing_id: lsel.value, buyer: who.value, text: txt.value } }); render(); } catch (e) { addOut.replaceChildren(notice('error', e.message)); }
    }));

    add(main, h('a', { href: link() }, '← Marketplace'), h('h1', {}, 'Buyer messages'),
      h('p', { class: 'sub-title' }, 'Claude reads each buyer’s message and answers from your listing. Simple questions can be answered by itself. A discount, a pickup time, your exact address or your phone number always waits for you.'),
      notice('warn', `⚠ ${d.facebook.note} Until then, paste a buyer’s message below: everything else works the same.`),
      out,
      h('section', { class: 'card' }, h('label', { class: 'row', for: 'mkauto' }, auto, h('span', {}, h('strong', {}, 'Answer simple questions by itself'), ' — “Is it available?”, the condition, what is included, the general area. Turning this on is your standing approval for those answers only.'))),
      h('h2', {}, `🔔 Needs your answer (${needs.length})`),
      needs.length ? h('ul', { class: 'plain' }, needs.map(needCard)) : h('div', { class: 'card empty' }, 'Nothing is waiting for you.'),
      h('h2', {}, `📅 Pickup schedule (${d.pickups.length})`),
      d.pickups.length ? h('ul', { class: 'card plain' }, d.pickups.map((p) => h('li', { class: 'row tpl-row' }, h('span', { class: 'spacer' }, h('strong', {}, when(p.at)), ` · ${p.buyer} · ${p.listing?.title ?? ''}`),
        d.can_write ? act('Picked up', async () => { await api(`${base}/pickups/${p.id}/done`, { method: 'POST', body: {} }); }) : null,
        d.can_write ? act('Cancel', async () => { await api(`${base}/pickups/${p.id}/cancel`, { method: 'POST', body: {} }); }, 'ghost') : null))) : h('div', { class: 'card empty' }, 'No pickups planned. When you approve a pickup reply with a date and time, it appears here.'),
      h('h2', {}, `📤 Ready to send (${ready.length})`),
      h('p', { class: 'hint' }, 'Facebook is not connected, so copy each reply into Messenger and press “I sent it”.'),
      ready.length ? h('ul', { class: 'card plain' }, ready.map(readyCard)) : h('div', { class: 'card empty' }, 'No replies waiting to be sent.'),
      d.can_write && d.listings.length ? h('section', { class: 'card' }, h('h2', {}, 'Add a buyer’s message'),
        h('div', { class: 'grid2' }, h('div', {}, h('label', { for: 'mkml' }, 'Item'), lsel), h('div', {}, h('label', { for: 'mkmb' }, 'Buyer'), who)),
        h('label', { for: 'mkmt' }, 'Message'), txt, h('div', { class: 'row' }, addBtn), addOut) : null,
      h('h2', {}, 'Conversations'),
      d.threads.length ? h('ul', { class: 'plain' }, d.threads.map((t) => h('li', { class: 'card' }, h('details', {}, h('summary', {}, `${t.buyer} · ${t.listing?.title ?? ''}${t.needs ? ` · 🔔 ${t.needs}` : ''}`),
        h('ul', { class: 'mk-chat' }, t.messages.filter((m) => m.status !== 'declined').map((m) => h('li', { class: m.dir === 'in' ? 'in' : 'out' }, m.text || '(no reply)',
          m.dir === 'out' ? h('span', { class: 'hint' }, ` · ${{ needs_seller: 'waiting for you', ready: 'ready to send', sent: 'sent' }[m.status] ?? m.status}`) : null))))))) : h('div', { class: 'card empty' }, 'No buyer messages yet.'));
  }

  async function listingPage({ company, main }, data, l, base, link) {
    const lb = `${base}/listings/${l.id}`;
    const out = h('div');
    const redraw = () => render();
    const act = (label, fn, cls = '') => { const b = h('button', { class: cls }, label); b.addEventListener('click', busy(b, async () => { try { await fn(); redraw(); } catch (e) { out.replaceChildren(notice('error', e.message)); } })); return b; };
    const editable = data.can_write && ['draft', 'approved', 'listed'].includes(l.status);
    const F = {
      title: h('input', { id: 'lt', value: l.title, maxlength: '100' }),
      price: h('input', { id: 'lp', value: l.price, inputmode: 'decimal' }),
      category: h('select', { id: 'lc' }, h('option', { value: '' }, 'Choose…'), data.categories.map((c) => h('option', { value: c, selected: l.category === c }, c))),
      condition: h('select', { id: 'lo' }, h('option', { value: '' }, 'Choose…'), data.conditions.map((c) => h('option', { value: c, selected: l.condition === c }, c))),
      brand: h('input', { id: 'lbr', value: l.brand }),
      description: h('textarea', { id: 'ld', rows: 8, value: l.description }),
      location: h('input', { id: 'll', value: l.location }),
      tags: h('input', { id: 'ltg', value: l.tags.join(', '), placeholder: 'drill, dewalt, cordless, 20v' }),
      availability: h('select', { id: 'lav' }, h('option', { value: 'single', selected: l.availability === 'single' }, 'List as single item'), h('option', { value: 'in_stock', selected: l.availability === 'in_stock' }, 'List as in stock')),
      quantity: h('input', { id: 'lq', value: l.quantity, inputmode: 'numeric' }),
      sku: h('input', { id: 'lsku', value: l.sku, placeholder: 'optional' }),
    };
    const MEET = { public: 'Public meetup', pickup: 'Door pickup', dropoff: 'Door drop-off' };
    const meet = Object.fromEntries(Object.keys(MEET).map((k) => [k, h('input', { type: 'checkbox', id: `lm_${k}`, checked: l.meetup.includes(k) })]));
    const hideFr = h('input', { type: 'checkbox', id: 'lhf', checked: l.hide_friends });
    if (!editable) [...Object.values(meet), hideFr].forEach((x) => { x.disabled = true; });
    if (!editable) Object.values(F).forEach((x) => { x.disabled = true; });
    const save = act('Save changes', async () => { await api(lb, { method: 'PUT', body: { ...Object.fromEntries(Object.entries(F).map(([k, x]) => [k, x.value])),
      meetup: Object.entries(meet).filter(([, c]) => c.checked).map(([k]) => k), hide_friends: hideFr.checked, version: l.version } }); }, 'primary');
    const photos = l.media.filter((m) => m.kind === 'photo');
    const dlAll = h('button', {}, `⬇ Download ${photos.length > 1 ? `all ${photos.length} photos` : 'the photo'}`);
    dlAll.addEventListener('click', busy(dlAll, async () => {
      for (const [i, p] of photos.entries()) { const b = await (await fetch(p.url, { credentials: 'same-origin' })).blob(); await saveFile(`${(l.title || 'item').replace(/[^\p{L}\p{N}]+/gu, '-').slice(0, 40)}-${i + 1}.jpg`, b); await new Promise((ok) => setTimeout(ok, 300)); }
    }));
    const gallery = h('div', { class: 'mk-gallery' }, l.media.map((m) => h('figure', {},
      m.kind === 'photo' ? h('img', { src: m.url, alt: l.title }) : h('video', { src: m.url, controls: true, playsinline: true }),
      h('figcaption', { class: 'row' }, h('a', { href: m.url, download: '' }, 'Download'),
        data.can_write && l.status === 'draft' ? act('Remove', async () => { await api(`${lb}/media/${m.id}`, { method: 'DELETE' }); }, 'ghost') : null))));
    const copy = (label, text) => { const b = h('button', {}, label); b.addEventListener('click', () => copyOut(text, b)); return b; };
    const fb = l.status === 'approved' && l.approved ? h('section', { class: 'card mk-fb' }, h('h2', {}, 'Post it on Facebook Marketplace'),
      h('p', { class: 'hint' }, 'Facebook does not let outside apps post an ordinary seller’s item, so the last step is yours. Everything is ready: it takes about a minute.'),
      h('ol', { class: 'steps' },
        h('li', {}, dlAll, ' — the photos go to your phone or computer.'),
        h('li', {}, h('a', { class: 'button-link primary', href: FB_CREATE, target: '_blank', rel: 'noopener' }, 'Open Facebook Marketplace → Create listing'), ' — add the photos there.'),
        h('li', {}, 'Copy each part into Facebook: ', h('span', { class: 'row mk-copy' }, copy('Title', l.title), copy('Price', l.price), copy('Category', l.category), copy('Condition', l.condition), copy('Description', `${l.description}${l.brand ? `\n\nBrand: ${l.brand}` : ''}`), l.tags.length ? copy('Product tags', l.tags.join(', ')) : null, l.sku ? copy('SKU', l.sku) : null, copy('Location', l.location))),
        h('li', {}, 'On Facebook also set: ', h('strong', {}, l.availability === 'in_stock' ? `List as in stock (quantity ${l.quantity})` : 'List as single item'),
          l.meetup.length ? ` · Meetup: ${l.meetup.map((k) => MEET[k]).join(', ')}` : '', l.hide_friends ? ' · Hide from friends: on' : ''),
        h('li', {}, 'Press Publish on Facebook, then come back and press “I listed it”.')),
      h('div', { class: 'row' }, copy('Copy everything at once', l.copy), data.can_write ? act('✓ I listed it', async () => {
        const url = prompt('Paste the link of your Facebook listing (optional):', '') ?? null;
        if (url === null) return;
        await api(`${lb}/listed`, { method: 'POST', body: { url: url.trim() } });
      }, 'primary') : null)) : null;
    // 1. Publish to Marketplace: the big button after the whole listing. Facebook is not connected yet, so the
    //    request is recorded, labelled honestly, and the one-minute shortcut below does the posting for now.
    const pub = l.publish;
    const publishCard = data.can_write && ['draft', 'approved'].includes(l.status) ? h('section', { class: 'card mk-publish' },
      h('h2', {}, '1. Publish to Marketplace'),
      l.status === 'draft' ? h('p', { class: 'hint' }, 'Approve the listing first (button below). Then “Publish to Marketplace” is ready.') : null,
      l.status === 'approved' && l.approved ? act('🚀 Publish to Marketplace', async () => { await api(`${lb}/publish`, { method: 'POST', body: {} }); }, 'primary big') : null,
      pub && l.status === 'approved' ? notice('warn', `Publish requested ${new Date(pub.requested_at).toLocaleString('en-CA')} · Status: waiting for the Facebook connection. ${data.facebook?.note ?? ''} Use the shortcut below to post it now.`)
        : l.status === 'approved' ? h('p', { class: 'hint' }, data.facebook?.marketplace ? 'Posts the approved listing on Facebook Marketplace.' : 'Facebook is not connected yet: pressing it records the request, and the shortcut below posts it in about a minute.') : null) : null;
    add(main, h('a', { href: link() }, '← Marketplace'), h('h1', {}, `${l.title || 'Untitled item'} `, h('span', { class: `badge ${L_BADGE[l.status]}` }, L_LABEL[l.status]), l.pending ? h('span', { class: 'badge overdue' }, ' Pending') : null),
      l.pending ? notice('info', 'Pending: a buyer agreed to buy it. On Facebook choose “Mark as pending” too; it stays listed until you mark it sold or available again.') : null,
      l.status === 'draft' ? notice('info', l.written_by === 'claude' ? 'Claude wrote this from the photos. Check it — especially brand, size and condition — then approve it.' : 'Write the title and description, then approve it.') : null,
      l.checks.length && l.status === 'draft' ? h('div', { class: 'notice warn', role: 'note' }, h('strong', {}, 'Please check: '), h('ul', {}, l.checks.map((c) => h('li', {}, c)))) : null,
      l.status === 'approved' && !l.approved ? notice('warn', 'This listing changed after it was approved. Approve it again.') : null,
      l.status === 'listed' ? notice('ok', `On Facebook Marketplace since ${new Date(l.listed_at).toLocaleString('en-CA')}.`) : null,
      l.listed_url ? h('p', {}, h('a', { href: l.listed_url, target: '_blank', rel: 'noopener' }, 'Open the listing on Facebook')) : null,
      out, gallery,
      h('section', { class: 'card' }, h('div', { class: 'grid2' },
        h('div', { class: 'full' }, h('label', { for: 'lt' }, 'Title'), F.title),
        h('div', {}, h('label', { for: 'lp' }, 'Price (CAD)'), F.price), h('div', {}, h('label', { for: 'lbr' }, 'Brand'), F.brand),
        h('div', {}, h('label', { for: 'lc' }, 'Category'), F.category), h('div', {}, h('label', { for: 'lo' }, 'Condition'), F.condition),
        h('div', { class: 'full' }, h('label', { for: 'ld' }, 'Description'), F.description),
        h('div', { class: 'full' }, h('label', { for: 'll' }, 'Pickup location'), F.location),
        h('div', { class: 'full' }, h('label', { for: 'ltg' }, 'Product tags (up to 20, comma between; Claude suggests them)'), F.tags),
        h('div', {}, h('label', { for: 'lav' }, 'Availability'), F.availability), h('div', {}, h('label', { for: 'lq' }, 'Quantity (for “in stock”)'), F.quantity),
        h('div', {}, h('span', { class: 'label' }, 'Meetup preferences'), h('div', { class: 'row' }, Object.entries(MEET).map(([k, t]) => h('label', { class: 'row', for: `lm_${k}` }, meet[k], t)))),
        h('div', {}, h('label', { for: 'lsku' }, 'SKU (optional)'), F.sku),
        h('div', { class: 'full' }, h('label', { class: 'row', for: 'lhf' }, hideFr, 'Hide from friends (your Facebook friends do not see this listing)'))),
      editable ? h('div', { class: 'row' }, save, l.status !== 'draft' ? h('span', { class: 'hint' }, l.status === 'approved' ? 'Saving a change cancels the approval.' : 'Change it on Facebook too.') : null) : null),
      publishCard, fb,
      data.can_write ? h('div', { class: 'row' },
        l.status === 'draft' ? act('✓ Approve this exact listing', async () => { if (!confirm('Approve this exact listing? Any later change cancels the approval.')) throw new Error('Not approved.'); await api(`${lb}/approve`, { method: 'POST', body: { version: l.version } }); }, 'primary') : null,
        l.status === 'draft' && data.ai_ready ? act('Ask Claude again', async () => { await api(`${lb}/again`, { method: 'POST', body: {} }); }) : null,
        ['approved', 'listed'].includes(l.status) ? act(l.pending ? 'Mark available again' : 'Mark pending', async () => { await api(`${lb}/pending`, { method: 'POST', body: { pending: !l.pending } }); }) : null,
        ['approved', 'listed'].includes(l.status) ? act('Mark sold', async () => { await api(`${lb}/sold`, { method: 'POST', body: {} }); }) : null,
        !['sold', 'cancelled'].includes(l.status) ? act('Cancel listing', async () => { if (!confirm('Cancel this listing?')) throw new Error('Kept.'); await api(`${lb}/cancel`, { method: 'POST', body: {} }); }, 'danger') : null) : null,
      ['approved', 'listed'].includes(l.status) ? h('section', { class: 'card' }, h('h2', {}, 'Answers for buyers'), [
        `Hi! Yes, it is still available. When would you like to pick it up?`,
        `Thanks for your offer. The price is $${l.price}. I can hold it for you until tomorrow.`,
        `Pickup is in ${l.location}. Which day and time suits you?`,
        'Sorry, it has been sold. Thank you for your interest!',
      ].map((t) => h('div', { class: 'row tpl-row' }, h('span', { class: 'spacer' }, t), copy('Copy', t)))) : null);
  }

  // ---------- Approvals: everything that waits for a person before it goes out ----------
  async function viewApprovals({ company, main }) {
    const base = `/api/companies/${company.id}/email`;
    const st = await api(base);
    const [u, l] = st.mailboxes.length ? await Promise.all([api(`${base}/items?category=urgent`), api(`${base}/items?category=later`)]) : [[], []];
    const rows = [...u, ...l].filter((it) => it.draft_body);
    add(main, h('h1', {}, 'Approvals'), h('p', { class: 'sub-title' }, 'Nothing leaves Social Desk without a person pressing Send. These reply drafts are ready for your review.'),
      rows.length ? h('ul', { class: 'mail-list card' }, rows.map((it) => h('li', {}, h('a', { href: `#/c/${company.id}/email/${it.mailbox_id}/${it.category}/${it.id}` },
        h('div', { class: 'row' }, h('strong', { class: 'spacer' }, it.subject || '(no subject)'), h('span', { class: `chip c-${it.category}` }, it.category === 'urgent' ? 'Very urgent' : 'Less urgent')),
        h('div', { class: 'hint' }, `Reply to ${it.from_name || it.from_addr} · ${it.mailbox} · ${SRC[it.draft_source] ?? 'Draft'}`)))))
        : h('div', { class: 'card empty' }, 'Nothing is waiting for approval.'));
  }

  // ---------- Video Editing: upload (up to 4 hours), say how to edit, watch, download, change again ----------
  const vfmt = (s) => { s = Math.max(0, Math.round(Number(s) || 0)); const hh = Math.floor(s / 3600), mm = Math.floor((s % 3600) / 60), ss = s % 60; return hh ? `${hh}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}` : `${mm}:${String(ss).padStart(2, '0')}`; };
  const vsize = (b) => (b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(b / 1e6))} MB`);
  const VSTAT = { uploading: ['Upload not finished', 'overdue'], analysing: ['Claude is listening', 'draft'], ready: ['Ready to edit', 'live'], failed: ['Problem', 'overdue'],
    queued: ['Waiting', 'draft'], rendering: ['Being made', 'draft'], done: ['Ready', 'live'] };
  const VLANGS = ['English', 'Persian (Farsi)', 'Dari', 'Pashto', 'Arabic', 'Urdu', 'French', 'Spanish', 'Turkish', 'German', 'Hindi', 'Chinese', 'Russian'];
  const VSHAPES = [['original', 'Same as recorded'], ['vertical', 'Vertical 9:16 (Reels, TikTok, Shorts)'], ['square', 'Square 1:1 (Instagram post)'], ['wide', 'Wide 16:9 (YouTube)']];
  const VCHIPS = [
    ['Edit it like a professional', 'Edit it like a professional video editor with 20 years of experience: remove the empty pauses, the ums and the words said twice, and clean the background noise. Keep it natural.'],
    ['Remove empty pauses', 'Remove the empty pauses and silences.'],
    ['Remove um / uh and repeats', 'Remove um, uh and words or sentences I said twice.'],
    ['Remove noise, horns, laughter', 'Remove the background noise, car horns, laughter and other disturbing sounds.'],
    ['Vertical for Reels / TikTok', 'Make it vertical 9:16 for Reels and TikTok.'],
  ];
  // The file goes up in 32 MB pieces, each tried three times, so a long video survives a weak connection.
  function sendPiece(url, blob, onProgress) {
    return new Promise((ok, bad) => {
      const x = new XMLHttpRequest();
      x.open('POST', url);
      x.setRequestHeader('X-CSRF-Token', me.csrf);
      x.setRequestHeader('Content-Type', 'application/octet-stream');
      x.setRequestHeader('Accept', 'application/json');
      x.upload.onprogress = (e) => onProgress(e.loaded);
      x.onload = () => { let j = {}; try { j = JSON.parse(x.responseText); } catch { /* empty */ } if (x.status === 200) ok(j); else bad(Object.assign(new Error(j.error ?? `Upload failed (${x.status})`), { status: x.status })); };
      x.onerror = () => bad(new Error('The connection dropped.'));
      x.send(blob);
    });
  }
  async function uploadVideo(base, file, chunk, show, opts = {}) {
    const ed = await api(`${base}/uploads`, { method: 'POST', body: { name: file.name, size: file.size, ...opts } });
    let at = 0;
    const started = Date.now();
    while (at < file.size) {
      const piece = file.slice(at, at + chunk);
      for (let t = 1; ; t++) {
        try {
          const r = await sendPiece(`${base}/${ed.id}/chunk?offset=${at}`, piece, (n) => {
            const done = at + n, sec = (Date.now() - started) / 1000, left = done > 0 ? (sec / done) * (file.size - done) : 0;
            show(done / file.size, `Uploading ${vsize(done)} of ${vsize(file.size)}${sec > 5 ? ` · about ${vfmt(left)} left` : ''}. Keep this page open.`);
          });
          at = r.received;
          break;
        } catch (e) {
          if (t >= 3 || (e.status && e.status < 500 && e.status !== 409)) throw e;
          show(at / file.size, `The connection dropped. Trying again (${t} of 3)…`);
          await new Promise((r) => setTimeout(r, 2000 * t));
          if (e.status === 409) { const cur = await api(`${base}/${ed.id}`); at = cur.received; }
        }
      }
    }
    return ed;
  }

  async function viewVideo(ctx) {
    const { company, main, r } = ctx;
    const base = `/api/companies/${company.id}/video`;
    const link = (...p) => `#/c/${company.id}/video${p.length ? `/${p.join('/')}` : ''}`;
    const data = await api(base);
    if (r.rest[0]) { await videoPage(ctx, data, base, link, r.rest[0]); return; }
    add(main, h('div', { class: 'row page-head' }, h('div', { class: 'spacer' }, h('h1', {}, 'Video Editing'),
      h('p', { class: 'sub-title' }, `Upload a video you recorded on your phone or camera — from 20 seconds up to ${data.max_hours} hours. Claude edits it by itself, with no work from you: it finds and removes long pauses between sentences, um and uh, words and sentences said twice, false starts and disturbing sounds. Then watch the finished video here and download it. Your original is always kept.`))));
    if (!data.ffmpeg) add(main, notice('warn', 'Video editing needs ffmpeg on the server. The server owner installs it once (see the README, “Video Editing”). Until then videos cannot be uploaded.'));
    else if (!data.stt) add(main, notice('warn', 'Speech-to-text is not set up on this server yet, so the automatic edit can only shorten pauses and clean the sound. To find ums, repeated words and sentences, the server owner runs “npm run speech:setup” once (see the README, “Video Editing”).'));
    if (data.can_write && data.ffmpeg) {
      const input = h('input', { type: 'file', accept: 'video/*,.mov,.mp4,.m4v,.mkv,.avi,.mts,.3gp,.webm', class: 'mk-file', id: 'vefile' });
      const pick = h('label', { for: 'vefile', class: 'mk-pick', role: 'button', tabindex: '0' }, '🎬 Upload a video');
      pick.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); } });
      const bar = h('progress', { max: '1', value: '0', class: 've-bar', hidden: true });
      const out = h('div', { 'aria-live': 'polite' });
      const instr = h('textarea', { id: 'veinstr0', rows: '2', placeholder: 'Nothing to write: Claude edits it by itself. Only if you want something extra, e.g. “also add English subtitles” or “make it vertical for TikTok”.' });
      const auto = h('input', { type: 'checkbox', id: 've-auto', checked: true });
      input.addEventListener('change', async () => {
        const f = input.files[0];
        if (!f) return;
        if (f.size > data.max_bytes) { out.replaceChildren(notice('error', `This video is ${vsize(f.size)}. The most this server takes is ${vsize(data.max_bytes)}.`)); return; }
        pick.classList.add('disabled'); bar.hidden = false;
        try {
          const extra = instr.value.trim();
          const ed = await uploadVideo(base, f, data.chunk, (p, msg) => { bar.value = p; out.replaceChildren(notice('info', msg)); },
            { auto: auto.checked, instruction: extra ? `${extra}\n\nAnd edit the whole video on your own as a professional editor: shorten long pauses between sentences, remove ums, repeated words and sentences, false starts and noises.` : '' });
          location.hash = link(ed.id);
        } catch (e) { out.replaceChildren(notice('error', `${e.message} Nothing was saved; choose the video again.`)); pick.classList.remove('disabled'); bar.hidden = true; }
        input.value = '';
      });
      add(main, h('section', { class: 'card ve-up' }, h('div', { class: 'row' }, pick, input, h('span', { class: 'hint spacer' }, `MP4, MOV and other video files, up to ${data.max_hours} hours and ${vsize(data.max_bytes)}.`)),
        h('label', { class: 'row ve-check', for: 've-auto' }, auto, h('span', {}, h('strong', {}, 'Edit it automatically'), ' — Claude watches and listens to the whole video and edits it by itself, like a professional editor: long pauses between sentences, um and uh, words and sentences said twice, false starts and noises are taken out. You get the finished video to watch and download.')),
        h('p', { class: 'hint' }, 'Want a professional outside editor to do the cutting? Connect Auphonic (any language, free 2 h a month) or Descript (English) under ', h('a', { href: `#/c/${company.id}/connections` }, 'Connections → Video editor'), '; the automatic edit then goes there and comes back here.'),
        h('details', {}, h('summary', {}, 'Something extra? (optional)'), h('div', { class: 'row' }, instr, micButton(instr))), bar, out));
    }
    add(main, h('h2', {}, 'Your videos'), data.edits.length ? h('ul', { class: 'card plain ve-list' }, data.edits.map((e) => h('li', {}, h('a', { href: link(e.id) },
      h('div', { class: 'row' }, h('strong', { class: 'spacer' }, e.title), h('span', { class: `badge ${VSTAT[e.status][1]}` }, VSTAT[e.status][0])),
      h('div', { class: 'hint' }, [e.duration ? `Original ${vfmt(e.duration)}` : '', e.latest?.status === 'done' ? `Version ${e.latest.n}: ${vfmt(e.latest.duration)}` : e.latest ? `Version ${e.latest.n}: ${VSTAT[e.latest.status][0].toLowerCase()}` : 'Not edited yet', vsize(e.size)].filter(Boolean).join(' · ')))))) : h('div', { class: 'card empty' }, 'No videos yet.'));
  }

  async function videoPage(ctx, data, base, link, eid) {
    const { main } = ctx;
    const eb = `${base}/${eid}`;
    let ed = await api(eb);
    const keepValues = () => Object.fromEntries([...main.querySelectorAll('textarea[id], input[id]:not([type=file]), select[id]')].map((x) => [x.id, x.type === 'checkbox' ? x.checked : x.value]));
    const putValues = (v) => { for (const [k, val] of Object.entries(v)) { const x = document.getElementById(k); if (x) { if (x.type === 'checkbox') x.checked = val; else x.value = val; } } };
    const sig = (e) => JSON.stringify([e.status, e.versions.map((v) => [v.id, v.status])]);
    let timer = null;
    const working = (e) => e.status === 'analysing' || e.versions.some((v) => ['queued', 'rendering'].includes(v.status));
    const poll = () => {
      clearTimeout(timer);
      if (!working(ed)) return;
      timer = setTimeout(async () => {
        if (!document.body.contains(main)) return;
        let n;
        try { n = await api(eb); } catch { poll(); return; }
        if (sig(n) !== sig(ed)) { ed = n; draw(); return; }
        ed = n;
        for (const x of [ed, ...ed.versions]) {
          const b = document.getElementById(`vp-${x.id}`), m = document.getElementById(`vm-${x.id}`);
          if (b) b.value = x.progress; if (m) m.textContent = x.message;
        }
        poll();
      }, 3000);
    };
    const doneVersions = () => ed.versions.filter((v) => v.status === 'done');
    const baseLen = (v) => (v.base_n ? ed.versions.find((x) => x.n === v.base_n)?.duration ?? ed.duration : ed.duration);

    async function submit(instruction, from, subs, out, extra = {}) {
      try {
        ed = await api(`${eb}/edit`, { method: 'POST', body: { instruction, from_version: from || undefined, ...(subs ? { subtitles: subs } : {}), ...extra } });
        for (const t of main.querySelectorAll('.ve-ask textarea, .ve-more textarea')) t.value = '';
        draw();
        window.scrollTo({ top: document.getElementById('ve-versions')?.offsetTop ?? 0, behavior: 'smooth' });
      } catch (e) { out.replaceChildren(notice('error', e.message)); }
    }

    function editBox() {
      const box = h('section', { class: 'card ve-ask' });
      const ta = h('textarea', { id: 've-instr', rows: '4', placeholder: 'e.g. Remove the empty pauses and the ums. At 12:30 to 12:45 cut the part about prices. There is a car horn at 30:10, remove it. Add English subtitles.' });
      const chips = h('div', { class: 'row wrap' }, VCHIPS.map(([l, t]) => h('button', { type: 'button', class: 'chip-btn', onclick: () => { ta.value = ta.value.trim() ? `${ta.value.trim()} ${t}` : t; ta.focus(); } }, `+ ${l}`)));
      const lang = h('select', { id: 've-subs' }, h('option', { value: '' }, 'No subtitles'), h('option', { value: 'same' }, 'Subtitles in the spoken language'), VLANGS.map((l) => h('option', { value: l }, `Subtitles translated to ${l}`)));
      const burn = h('input', { type: 'checkbox', id: 've-burn' });
      const from = h('select', { id: `ve-from-${doneVersions().length}` }, h('option', { value: '' }, `The original (${vfmt(ed.duration)})`), doneVersions().map((v) => h('option', { value: v.id, selected: v === doneVersions()[0] }, `Version ${v.n} (${vfmt(v.duration)})`)));
      const go = h('button', { class: 'primary big' }, '✂️ Start editing');
      const out = h('div', { 'aria-live': 'polite' });
      const subsOf = () => (lang.value ? { language: lang.value, burn: burn.checked } : null);
      go.addEventListener('click', busy(go, async () => {
        const t = ta.value.trim() || (lang.value ? 'Add subtitles.' : '');
        if (!t) { out.replaceChildren(notice('error', 'Write or say how to edit the video, or press one of the buttons above.')); return; }
        if (ed.status !== 'ready') { sessionStorage.setItem(`ve-wait-${ed.id}`, t); out.replaceChildren(notice('info', 'Claude is still listening to the video. Editing starts by itself as soon as it is done.')); return; }
        out.replaceChildren(notice('info', 'Claude is planning the edit…'));
        await submit(t, from.value, subsOf(), out);
      }));
      const noWords = ed.status === 'ready' && !ed.analysis.transcript;
      add(box, h('h2', {}, ed.versions.length ? 'Ask for another edit' : 'How should Claude edit it?'),
        h('div', { class: 'row' }, ta, micButton(ta)), chips,
        h('div', { class: 'grid2' }, h('div', {}, h('label', { for: 've-subs' }, 'Subtitles (the spoken words written under the video)'), lang,
          h('label', { class: 'row ve-check', for: 've-burn' }, burn, h('span', {}, 'Draw them into the picture (otherwise they can be switched on and off)'))),
        h('div', {}, h('label', { for: from.id }, 'Start from'), from, h('div', { class: 'hint' }, 'Times you write are times on this version.'))),
        noWords ? notice('warn', `Ums, repeated words and subtitles need the words of the video. ${ed.analysis.stt ? `Speech-to-text did not work for this video${ed.analysis.stt_error ? ` (${ed.analysis.stt_error})` : ''}.` : 'Speech-to-text is not switched on for this server.'} Pauses, noise clean-up and cuts by time still work.`) : null,
        h('div', { class: 'row' }, go), out);
      return box;
    }

    // The words from a subtitle file (when the server has no speech-to-text), and background music.
    function extrasBox() {
      const out = h('div', { 'aria-live': 'polite' });
      const wf = h('input', { type: 'file', accept: '.srt,.vtt,.json,.txt', class: 'mk-file', id: 've-words' });
      wf.addEventListener('change', async () => {
        const file = wf.files[0]; if (!file) return;
        try { ed = await api(`${eb}/transcript`, { method: 'POST', body: { name: file.name, text: await file.text() } }); draw(); }
        catch (e) { out.replaceChildren(notice('error', e.message)); }
      });
      const mf = h('input', { type: 'file', accept: 'audio/*,.mp3,.m4a,.wav,.aac,.ogg', class: 'mk-file', id: 've-musicfile' });
      mf.addEventListener('change', async () => {
        const file = mf.files[0]; if (!file) return;
        out.replaceChildren(notice('info', 'Uploading the music…'));
        try { await sendPiece(`${eb}/music`, file, () => {}); ed = await api(eb); draw(); }
        catch (e) { out.replaceChildren(notice('error', e.message)); }
      });
      const rmMusic = h('button', { class: 'ghost' }, 'Remove the music');
      rmMusic.addEventListener('click', busy(rmMusic, async () => { ed = await api(`${eb}/music`, { method: 'DELETE' }); draw(); }));
      return h('div', { class: 've-extras' },
        h('div', { class: 'row wrap' }, h('label', { for: 've-words', class: 'mk-pick small', role: 'button', tabindex: '0' }, '📄 Words of the video (.srt / .vtt)'), wf,
          h('span', { class: 'hint spacer' }, ed.analysis.transcript ? 'Already has words. A new file replaces them.' : 'Needed to remove repeated sentences and ums, and for subtitles, when the server has no speech-to-text. Make it free in CapCut, YouTube Studio or Premiere (Export captions as .srt).')),
        h('div', { class: 'row wrap' }, h('label', { for: 've-musicfile', class: 'mk-pick small', role: 'button', tabindex: '0' }, ed.has_music ? '🎵 Change the music' : '🎵 Add background music'), mf,
          ed.has_music ? rmMusic : h('span', { class: 'hint spacer' }, 'MP3, M4A or WAV. Use music you have the right to use. Switch it on under “Finish” on a version.')),
        out);
    }

    function finishChips(f) {
      if (!f) return null;
      const c = [f.shape !== 'original' ? VSHAPES.find((x) => x[0] === f.shape)?.[1] : '', f.speed !== 1 ? `Speed ×${f.speed}` : '', f.title ? `Title: “${f.title}”` : '', f.music ? '🎵 Background music' : '', f.fade ? 'Fade in and out' : '', f.loudness ? 'Even sound level' : ''].filter(Boolean);
      return c.length ? h('div', { class: 'row wrap' }, c.map((x) => h('span', { class: 'chip' }, x))) : null;
    }

    // The editor's tools on a finished version: a timeline (mark a part while watching), editing by the text, and finishing.
    function proTools(v, player) {
      const out = h('div', { 'aria-live': 'polite' });
      const send = (body, btn) => busy(btn, async () => { out.replaceChildren(notice('info', 'Making the new version…')); await submit('', v.id, null, out, body); });
      // Timeline
      let a = null, b = null;
      const where = h('strong', { class: 've-range' }, 'Nothing marked yet');
      const show = () => { where.textContent = a !== null && b !== null ? `${vfmt(a)} → ${vfmt(b)} (${vfmt(b - a)})` : a !== null ? `From ${vfmt(a)} … press “Set end”` : 'Nothing marked yet'; };
      const setA = h('button', { type: 'button' }, '⟦ Set start here'), setB = h('button', { type: 'button' }, 'Set end here ⟧');
      setA.addEventListener('click', () => { a = player.currentTime; if (b !== null && b <= a) b = null; show(); });
      setB.addEventListener('click', () => { b = player.currentTime; if (a === null || b <= a) a = Math.max(0, b - 5); show(); });
      const ok = () => { if (a === null || b === null || b - a < 0.1) { out.replaceChildren(notice('error', 'Play the video, press “Set start here” and “Set end here” to mark a part.')); return false; } return true; };
      const cut = h('button', { class: 'primary' }, '✂ Cut out this part'), mute = h('button', {}, '🔇 Make this part silent'), keep = h('button', {}, '▭ Keep only this part');
      const preview = h('button', { type: 'button' }, '▶ Play the marked part');
      preview.addEventListener('click', () => { if (a === null) return; player.currentTime = a; player.play(); const stop = () => { if (b !== null && player.currentTime >= b) { player.pause(); player.removeEventListener('timeupdate', stop); } }; player.addEventListener('timeupdate', stop); });
      cut.addEventListener('click', (e) => ok() && send({ hand: { cuts: [{ start: a, end: b }], summary: `Cut ${vfmt(a)} to ${vfmt(b)} by hand.` } }, cut)(e));
      mute.addEventListener('click', (e) => ok() && send({ hand: { mutes: [{ start: a, end: b }], summary: `Made ${vfmt(a)} to ${vfmt(b)} silent by hand.` } }, mute)(e));
      keep.addEventListener('click', (e) => ok() && send({ hand: { keep: [a, b], summary: `Kept only ${vfmt(a)} to ${vfmt(b)}.` } }, keep)(e));
      const timeline = h('details', { class: 've-tool' }, h('summary', {}, '✂ Timeline: mark a part while you watch'),
        h('p', { class: 'hint' }, 'Play or drag the video to the start of the part, press “Set start here”, then go to its end and press “Set end here”.'),
        h('div', { class: 'row wrap' }, setA, setB, where, preview), h('div', { class: 'row wrap' }, cut, mute, keep));
      // Editing by text
      const list = h('div', { class: 've-lines' }, h('p', { class: 'hint' }, 'Loading the words…'));
      const rm = h('button', { class: 'primary' }, '✂ Remove the ticked lines');
      const textTool = h('details', { class: 've-tool' }, h('summary', {}, '📝 Edit by the text: tick the sentences to remove'), list, h('div', { class: 'row' }, rm));
      let lines = [];
      textTool.addEventListener('toggle', async () => {
        if (!textTool.open || lines.length) return;
        try { lines = (await api(`${eb}/versions/${v.id}/lines`)).lines; } catch (e) { list.replaceChildren(notice('error', e.message)); return; }
        if (!lines.length) { list.replaceChildren(notice('warn', 'There are no words for this video yet. Add its subtitle file (.srt) above, at “Words of the video”, or switch on speech-to-text.')); return; }
        list.replaceChildren(...lines.map((l, i) => h('div', { class: 've-line' }, h('input', { type: 'checkbox', id: `vl-${v.id}-${i}`, 'aria-label': `Remove the line at ${vfmt(l.start)}` }),
          h('button', { type: 'button', class: 'linkish', title: 'Play from here', onclick: () => { player.currentTime = l.start; player.play(); } }, vfmt(l.start)), h('label', { for: `vl-${v.id}-${i}` }, l.text))));
      });
      rm.addEventListener('click', (e) => {
        const picked = lines.filter((_, i) => document.getElementById(`vl-${v.id}-${i}`)?.checked);
        if (!picked.length) { out.replaceChildren(notice('error', 'Tick the lines to remove first.')); return; }
        send({ hand: { cuts: picked.map((l) => ({ start: l.start, end: l.end })), summary: `Removed ${picked.length} line${picked.length > 1 ? 's' : ''} by the text.` } }, rm)(e);
      });
      // Finishing
      const f = v.finish ?? {};
      const shape = h('select', { id: `vf-shape-${v.id}` }, VSHAPES.map(([k, l]) => h('option', { value: k, selected: f.shape === k }, l)));
      const speed = h('select', { id: `vf-speed-${v.id}` }, [1, 1.1, 1.25, 1.5, 2].map((x) => h('option', { value: String(x), selected: Number(f.speed ?? 1) === x }, x === 1 ? 'Normal speed' : `×${x} faster`)));
      const title = h('input', { id: `vf-title-${v.id}`, maxlength: '80', value: f.title ?? '', placeholder: 'e.g. 5 tips for your first job in Canada' });
      const fade = h('input', { type: 'checkbox', id: `vf-fade-${v.id}`, checked: !!f.fade });
      const loud = h('input', { type: 'checkbox', id: `vf-loud-${v.id}`, checked: f.loudness !== false });
      const music = h('input', { type: 'checkbox', id: `vf-music-${v.id}`, checked: !!f.music, disabled: !ed.has_music });
      const vol = h('input', { type: 'range', id: `vf-vol-${v.id}`, min: '0.05', max: '0.6', step: '0.05', value: String(f.music_volume ?? 0.25), 'aria-label': 'Music volume' });
      const make = h('button', { class: 'primary' }, '🎨 Make a new version with these');
      make.addEventListener('click', send({ get finish() { return { shape: shape.value, speed: Number(speed.value), title: title.value, fade: fade.checked, loudness: loud.checked, music: music.checked, music_volume: Number(vol.value) }; } }, make));
      const finishTool = h('details', { class: 've-tool' }, h('summary', {}, '🎨 Finish: shape for Reels/TikTok, speed, title, music'),
        h('div', { class: 'grid2' }, h('div', {}, h('label', { for: shape.id }, 'Picture shape'), shape), h('div', {}, h('label', { for: speed.id }, 'Speed'), speed)),
        h('label', { for: title.id }, 'Title at the start (3 seconds)'), title,
        h('label', { class: 'row ve-check', for: fade.id }, fade, h('span', {}, 'Fade in at the start and out at the end')),
        h('label', { class: 'row ve-check', for: loud.id }, loud, h('span', {}, 'Even sound level (like YouTube and Instagram expect)')),
        h('label', { class: 'row ve-check', for: music.id }, music, h('span', {}, ed.has_music ? 'Background music, quieter when someone speaks' : 'Background music: add a music file above first')),
        ed.has_music ? h('div', { class: 'row' }, h('span', { class: 'hint' }, 'Music volume'), vol) : null,
        h('div', { class: 'row' }, make));
      return h('div', { class: 've-tools' }, timeline, textTool, finishTool, out);
    }

    function versionCard(v) {
      const card = h('section', { class: 'card ve-ver' });
      const head = h('div', { class: 'row' }, h('h3', { class: 'spacer' }, `Version ${v.n}`, h('span', { class: 'hint' }, v.base_n ? ` · changes to version ${v.base_n}` : ' · from the original')),
        h('span', { class: `badge ${VSTAT[v.status][1]}` }, VSTAT[v.status][0]));
      add(card, head, h('blockquote', { class: 'mk-quote' }, /^Edit this video completely on your own/.test(v.instruction) ? '🤖 Edited automatically by Claude, like a professional editor' : v.instruction), v.summary && v.source !== 'hand' ? h('p', {}, v.summary, v.source !== 'ai' ? h('span', { class: 'hint' }, ' (simple rules: Claude is not switched on)') : null) : null,
        v.editor ? h('p', { class: 've-by' }, `🎬 Cut and cleaned by ${v.editor.name} with your account`, v.editor.said ? h('span', { class: 'hint' }, ` — ${v.editor.said}`) : null) : null);
      if (v.notes) add(card, notice('warn', v.notes));
      if (['queued', 'rendering'].includes(v.status)) {
        add(card, h('progress', { id: `vp-${v.id}`, max: '1', value: String(v.progress), class: 've-bar' }), h('p', { id: `vm-${v.id}`, class: 'hint' }, v.message),
          h('p', { class: 'hint' }, 'You can close this page; the work goes on. A long video can take about as long as the video itself.'));
        return card;
      }
      if (v.status === 'failed') { add(card, notice('error', v.message)); }
      if (v.status !== 'done') return card;
      const before = baseLen(v);
      const R = v.removed ?? {};
      const removed = [['Pauses', R.pauses], ['Ums', R.fillers], ['Repeated words', R.repeats], ['Sounds', R.sounds], ['Parts you named', R.asked]].filter(([, s]) => s >= 0.5);
      if (v.message) add(card, notice('warn', v.message));
      const vurl = `${eb}/versions/${v.id}/video`;
      const player = h('video', { controls: true, preload: 'metadata', playsinline: true, src: vurl, class: 've-player', id: `vv-${v.id}` },
        v.subtitles.map((s, i) => h('track', { kind: 'subtitles', label: s.lang, srclang: s.lang === 'Spoken language' ? (ed.analysis.language || 'und') : 'und', src: `${eb}/versions/${v.id}/subtitles?lang=${encodeURIComponent(s.lang)}&format=vtt`, default: i === 0 })));
      add(card, h('div', { class: 've-len' }, h('div', {}, h('span', { class: 'hint' }, v.base_n ? `Version ${v.base_n}` : 'Original'), h('strong', {}, vfmt(before))), h('div', { class: 've-arrow' }, '→'),
        h('div', {}, h('span', { class: 'hint' }, `Version ${v.n}`), h('strong', {}, vfmt(v.duration))),
        h('div', { class: 've-saved' }, before - v.duration >= 1 ? `${vfmt(before - v.duration)} shorter` : 'Same length')),
      removed.length ? h('div', { class: 'row wrap' }, removed.map(([l, s]) => h('span', { class: 'chip' }, `${l}: ${vfmt(s)} removed`)), v.cleanup !== 'off' ? h('span', { class: 'chip' }, `Sound cleaned (${v.cleanup})`) : null, v.mutes ? h('span', { class: 'chip' }, `${v.mutes} part${v.mutes > 1 ? 's' : ''} made silent`) : null) : null,
      player,
      finishChips(v.finish),
      h('div', { class: 've-dl' }, h('a', { class: 'button-link primary big', href: `${vurl}?download=1`, download: '' }, `⬇ Download to your computer (MP4, ${vsize(v.size)})`),
        v.subtitles.map((s) => h('a', { class: 'button-link', href: `${eb}/versions/${v.id}/subtitles?lang=${encodeURIComponent(s.lang)}` }, `⬇ Subtitles: ${s.lang} (.srt)`))));
      if (data.can_write) add(card, h('details', { class: 've-optional' }, h('summary', {}, '🛠 Change it yourself (optional): timeline, text, shape, music'), proTools(v, player)));
      if (data.can_write) {
        const ta = h('textarea', { id: `ve-more-${v.id}`, rows: '2', placeholder: 'Not quite right? e.g. “At 12:30 to 12:45 cut this part.” “At 30:10 there is a horn, make it silent.” “Add Pashto subtitles.”' });
        const at = h('button', { type: 'button', title: 'Writes the time where the video is now' }, '⏱ Add the time of the video');
        at.addEventListener('click', () => { ta.value = `${ta.value.trim()} ${vfmt(player.currentTime)}`.trim(); ta.focus(); });
        const go = h('button', { class: 'primary' }, 'Make this change');
        const out = h('div');
        go.addEventListener('click', busy(go, async () => {
          if (!ta.value.trim()) { out.replaceChildren(notice('error', 'Say what to change.')); return; }
          out.replaceChildren(notice('info', 'Claude is planning the change…'));
          await submit(ta.value.trim(), v.id, null, out);
        }));
        const del = h('button', { class: 'ghost danger' }, 'Delete this version');
        del.addEventListener('click', busy(del, async () => { if (!confirm(`Delete version ${v.n}? The original stays.`)) return; await api(`${eb}/versions/${v.id}`, { method: 'DELETE' }); ed = await api(eb); draw(); }));
        add(card, h('div', { class: 've-more' }, h('label', { for: `ve-more-${v.id}` }, 'Change something in this version'), h('div', { class: 'row' }, ta, micButton(ta)), h('div', { class: 'row wrap' }, at, go, h('span', { class: 'spacer' }), del), out));
      }
      return card;
    }

    function draw() {
      const vals = keepValues();
      main.replaceChildren(main.firstChild);
      const a = ed.analysis ?? {};
      add(main, h('p', {}, h('a', { href: link() }, '← All videos')),
        h('div', { class: 'row page-head' }, h('h1', { class: 'spacer' }, ed.title), h('span', { class: `badge ${VSTAT[ed.status][1]}` }, VSTAT[ed.status][0])));
      if (ed.status === 'uploading') add(main, notice('warn', `The upload stopped at ${vsize(ed.received)} of ${vsize(ed.size)}. Delete this and upload the video again.`));
      if (ed.status === 'failed') {
        const again = h('button', { class: 'primary' }, 'Try again');
        again.addEventListener('click', busy(again, async () => { ed = await api(`${eb}/analyse`, { method: 'POST', body: {} }); draw(); }));
        add(main, notice('error', ed.message), data.can_write ? again : null);
      }
      if (ed.status !== 'uploading') {
        add(main, h('section', { class: 'card ve-orig' }, h('div', { class: 'row' }, h('strong', { class: 'spacer' }, `Original: ${vfmt(ed.duration)}`), h('span', { class: 'hint' }, [ed.width ? `${ed.width}×${ed.height}` : '', vsize(ed.size), ed.has_audio ? '' : 'no sound'].filter(Boolean).join(' · '))),
          h('details', {}, h('summary', {}, 'Watch the original'), h('video', { controls: true, preload: 'none', playsinline: true, src: `${eb}/original`, class: 've-player' })),
          ed.status === 'analysing' ? [h('progress', { id: `vp-${ed.id}`, max: '1', value: String(ed.progress), class: 've-bar' }), h('p', { id: `vm-${ed.id}`, class: 'hint' }, ed.message)] : null,
          ed.status === 'ready' ? h('ul', { class: 'plain ve-facts' },
            h('li', {}, `🔇 Pauses longer than 0.7 s: ${a.pauses ?? 0}${a.pause_seconds ? ` (together ${vfmt(a.pause_seconds)})` : ''}`),
            h('li', {}, a.transcript ? `🗣 Words found: ${a.words || a.segments}${a.language ? ` · language: ${a.language}` : ''}${a.transcript_file ? ` · from ${a.transcript_file}` : ''}` : '🗣 Words: not available (speech-to-text is not switched on, or nobody speaks)')) : null,
          ed.status === 'ready' && data.can_write ? extrasBox() : null));
        if (ed.auto_pending && ed.status === 'analysing') add(main, notice('info', '🤖 Automatic edit: Claude is listening to the whole video now. Then it edits it by itself — nothing to do. You can close this page and come back.'));
        if (data.can_write && ['ready', 'analysing'].includes(ed.status) && !ed.auto_pending) {
          const box = editBox();
          add(main, ed.versions.length ? h('details', { class: 'card ve-optional' }, h('summary', {}, '✏️ Want something different? Tell Claude (optional)'), box) : box);
        }
      }
      if (ed.versions.length) add(main, h('h2', { id: 've-versions' }, 'Edited versions'), ed.versions.map(versionCard));
      if (data.can_write) {
        const del = h('button', { class: 'ghost danger' }, 'Delete this video and all its versions');
        del.addEventListener('click', busy(del, async () => { if (!confirm('Delete this video, its original and every edited version from the server?')) return; await api(eb, { method: 'DELETE' }); location.hash = link(); }));
        add(main, h('p', { class: 've-del' }, del));
      }
      putValues(vals);
      // An instruction written before the upload finished starts by itself when the video is ready.
      const waiting = sessionStorage.getItem(`ve-wait-${ed.id}`);
      if (waiting && ed.status === 'ready' && !ed.versions.some((v) => ['queued', 'rendering'].includes(v.status))) {
        sessionStorage.removeItem(`ve-wait-${ed.id}`);
        const o = h('div');
        main.append(o);
        submit(waiting, '', null, o);
      } else if (waiting && ed.status === 'analysing') {
        const ta = document.getElementById('ve-instr');
        if (ta && !ta.value) ta.value = waiting;
      }
      poll();
    }
    draw();
  }

  // ---------- Planned modules: honest placeholders, no mock features ----------
  const PLANNED = {
    website: ['Website Content Management', 'Connect Website, New Article and Website Inbox move here in Phase 2 (WordPress first, drafts only until each site is verified).'],
    posts: ['Posts & Scheduling', 'Campaign drafts and Buffer scheduling with per-channel status arrive in Phase 3.'],
  };
  // ---------- Posts & Scheduling: caption, hashtags, poster and short video, plan, review, approve ----------
  const PSTAT = { draft: ['Draft', 'draft'], ready_for_review: ['Ready for review', 'overdue'], approved: ['Approved · post it now', 'issued'], done: ['Posted', 'paid'], cancelled: ['Cancelled', 'planned'] };
  const saveFile = async (name, blob) => { const u = URL.createObjectURL(blob); const a = h('a', { href: u, download: name }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 30000); };
  const caption = (p) => `${p.text}${p.hashtags ? `\n\n${p.hashtags}` : ''}`;
  const plannedText = (p) => (p.planned_at ? `${new Date(`${p.planned_at}:00`).toLocaleString('en-CA', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} · ${p.tz}` : 'Not scheduled');
  const studioFormat = (p) => ((p.channels ?? []).some((c) => /TikTok|YouTube Shorts/.test(c)) && !(p.channels ?? []).some((c) => /Instagram|Facebook/.test(c)) ? 'story' : 'square');

  async function viewPosts(ctx) {
    const { company, main, r } = ctx;
    const base = `/api/companies/${company.id}/posts`;
    const link = (...p) => `#/c/${company.id}/posts${p.length ? `/${p.join('/')}` : ''}`;
    const [a, b] = r.rest;
    if (a === 'library') { await photoLibrary(ctx, link); return; }
    const data = await api(base);
    if (a === 'new') { postEditor(ctx, data, null, link); return; }
    if (a) { const p = await api(`${base}/${a}`); if (b === 'edit') postEditor(ctx, data, p, link); else postItem(ctx, data, p, link); return; }
    add(main, h('div', { class: 'row page-head' }, h('div', { class: 'spacer' }, h('h1', {}, 'Posts & Scheduling'),
      h('p', { class: 'sub-title' }, 'Say what the post is about — add “with a poster” or “with a reel” — and Social Desk writes the caption and hashtags and designs the poster and short video. You approve, then post it yourself.')),
    h('div', { class: 'row' }, h('a', { class: 'button-link', href: link('library') }, '🖼 Photo library'), data.can_write ? h('a', { class: 'button-link primary big', href: link('new') }, '+ New post') : null)));
    if (!data.posts.length) { add(main, h('div', { class: 'card empty' }, data.can_write ? 'No posts yet. Press “+ New post”.' : 'No posts yet.')); return; }
    const days = {};
    for (const p of data.posts) (days[p.planned_at ? p.planned_at.slice(0, 10) : 'none'] ||= []).push(p);
    for (const [day, list] of Object.entries(days)) {
      add(main, h('h2', {}, day === 'none' ? 'Not scheduled' : new Date(`${day}T12:00:00`).toLocaleDateString('en-CA', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })),
        h('ul', { class: 'post-list' }, list.map((p) => {
          const thumb = h('canvas', { class: 'post-thumb', 'aria-hidden': 'true' });
          if (window.SocialDeskStudio) window.SocialDeskStudio.paint(thumb, p.design?.headline ? p.design : window.SocialDeskStudio.fromPost(p), { format: 'square', brand: '' });
          return h('li', {}, h('a', { href: link(p.id) }, thumb, h('span', { class: 'post-main' }, h('strong', {}, p.text.slice(0, 120)), h('span', { class: 'hint' }, `${plannedText(p)} · ${p.channels.join(', ')}`),
            h('span', { class: 'row' }, h('span', { class: `badge ${PSTAT[p.status][1]}` }, PSTAT[p.status][0]), p.media.poster ? h('span', { class: 'chip' }, '🖼 Poster') : null, p.media.video ? h('span', { class: 'chip' }, '🎬 Reel') : null))));
        })));
    }
  }

  // Photo library: the company's own real photos. Claude looks at each one and writes what it shows, and for every
  // post picks the one that fits best for the poster and the short video.
  async function photoLibrary({ company, main }, link) {
    const base = `/api/companies/${company.id}/posts/photos`;
    const ST = window.SocialDeskStudio;
    const data = await api(base);
    const out = h('div');
    const files = h('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp', multiple: true, id: 'lib_files', class: 'st-file', 'aria-label': 'Choose photos' });
    const addBtn = h('button', { class: 'primary big', onclick: () => files.click() }, '📷 Add photos');
    files.addEventListener('change', async () => {
      const list = [...files.files].slice(0, 30);
      files.value = '';
      if (!list.length || !ST) return;
      addBtn.disabled = true;
      let done = 0; const bad = [];
      for (const f of list) {
        out.replaceChildren(notice('info', `Adding photo ${done + 1} of ${list.length}${data.ai_ready ? ' — Claude is looking at it…' : '…'}`));
        try { await api(base, { method: 'POST', body: { data: await ST.shrinkPhoto(f), name: f.name } }); done += 1; } catch (e) { bad.push(`${f.name}: ${e.message}`); }
      }
      addBtn.disabled = false;
      render();
      if (bad.length) setTimeout(() => alert(`Some photos were not added:\n${bad.join('\n')}`), 50);
    });
    add(main, h('a', { href: link() }, '← Posts & Scheduling'),
      h('div', { class: 'row page-head' }, h('div', { class: 'spacer' }, h('h1', {}, 'Photo library'),
        h('p', { class: 'sub-title' }, `Add real photos of your business: your office, team, shop, products, work you did, or free photos you downloaded (for example from pexels.com). ${data.ai_ready ? 'Claude looks at each photo and writes what it shows; for every post it picks the one that fits best and puts it on the poster and the short video.' : 'Write what each photo shows; for every post Social Desk picks the one whose words fit best and puts it on the poster and the short video.'}`)),
      data.can_write ? h('div', {}, addBtn, files) : null),
      out,
      !data.can_write ? notice('info', 'Only owners, admins and managers add photos here.') : null,
      !data.photos.length ? h('div', { class: 'card empty' }, 'No photos yet. Add 10 to 50 photos: the more you add, the better each post’s photo fits.') : null,
      h('ul', { class: 'lib-grid' }, data.photos.map((p) => {
        const ta = h('textarea', { rows: 3, 'aria-label': 'What this photo shows', value: p.description, readonly: !data.can_write, placeholder: 'What this photo shows, e.g. our manager talks with a job candidate in the office' });
        ta.addEventListener('change', async () => { try { await api(`${base}/${p.id}`, { method: 'PUT', body: { description: ta.value, tags: p.tags } }); out.replaceChildren(notice('ok', 'Saved.')); } catch (e) { out.replaceChildren(notice('error', e.message)); } });
        const rm = h('button', { class: 'danger' }, 'Remove');
        rm.addEventListener('click', busy(rm, async () => { if (!confirm('Remove this photo from the library?')) return; await api(`${base}/${p.id}`, { method: 'DELETE' }); render(); }));
        return h('li', { class: 'lib-item card' }, h('img', { src: `${base}/${p.id}/image`, alt: p.description || 'Photo', loading: 'lazy' }),
          h('label', { class: 'hint' }, 'What it shows'), ta, p.tags ? h('div', { class: 'hint' }, p.tags) : null, data.can_write ? rm : null);
      })));
  }

  // A real-looking video (people moving, music, no words) from the company's own Canva account. Canva takes a
  // few minutes: the page asks how it is going as often as Canva says, and stops after 20 minutes.
  function canvaVideoBox({ company, base, ready, post }) {
    const box = h('section', { class: 'cv-video' });
    const head = h('div', { class: 'row' }, h('h3', { class: 'spacer' }, '🎬 Real-looking video with Canva'));
    if (!ready) {
      box.append(head, h('p', { class: 'hint' }, 'Connect your own Canva account to make a short real-looking video for this post (people moving, music, no words in the picture). ', h('a', { href: `#/c/${company.id}/connections` }, 'Connect Canva')));
      return box;
    }
    const out = h('div');
    const fmt = h('select', { 'aria-label': 'Video shape' }, h('option', { value: 'story' }, 'Vertical 9:16 (Reels, Stories, TikTok)'), h('option', { value: 'wide' }, 'Wide 16:9 (Facebook, LinkedIn, YouTube)'));
    const btn = h('button', { class: 'primary' }, 'Make the video');
    const result = (r) => h('div', { class: 'row' },
      r.view_url ? h('a', { class: 'button-link primary', href: r.view_url, target: '_blank', rel: 'noopener' }, 'Open the video in Canva') : null,
      r.download_url ? h('a', { class: 'button-link', href: r.download_url, target: '_blank', rel: 'noopener' }, 'Download the video') : null,
      r.preview_url && !r.download_url ? h('a', { class: 'button-link', href: r.preview_url, target: '_blank', rel: 'noopener' }, 'Watch a preview') : null,
      !r.view_url && r.projects_url ? h('a', { class: 'button-link', href: r.projects_url, target: '_blank', rel: 'noopener' }, 'Open your Canva projects') : null);
    btn.addEventListener('click', busy(btn, async () => {
      const words = post().trim();
      if (!words) { out.replaceChildren(notice('info', 'Write the post first.')); return; }
      out.replaceChildren(notice('info', 'Claude is planning the video and Canva is starting it…'));
      let job;
      try { job = await api(`${base}/video`, { method: 'POST', body: { post: words.slice(0, 1500), format: fmt.value } }); } catch (e) { out.replaceChildren(notice('error', e.message)); return; }
      const started = Date.now();
      let r = job;
      while (r.state === 'working' && Date.now() - started < 20 * 60_000 && box.isConnected) {
        out.replaceChildren(notice('info', `Canva is making “${job.title}”. This usually takes a few minutes; you can keep working on the post. ${r.message || ''}`.trim()));
        await new Promise((ok) => setTimeout(ok, (r.wait_seconds || 15) * 1000));
        try { r = { ...r, ...(await api(`${base}/video/status`, { method: 'POST', body: { job_id: job.job_id, continuation_token: r.continuation_token || job.continuation_token } })) }; } catch (e) { out.replaceChildren(notice('error', e.message)); return; }
      }
      if (r.state === 'done') out.replaceChildren(notice('ok', 'The video is ready and saved in your Canva account. Watch it before posting: it is made by AI. Add your caption when you post it.'), result(r));
      else if (r.state === 'failed') out.replaceChildren(notice('error', `Canva could not make the video. ${r.message || 'Press “Make the video” to try again.'}`));
      else out.replaceChildren(notice('warn', `Canva is still working. The video will appear in your Canva account when it is ready. ${r.message || ''}`.trim()), result(r));
    }));
    box.append(head, h('p', { class: 'hint' }, 'Claude plans a 15-second clip from this post (a real-looking place, a fictional person, four shots and original music, no speech and no words in the picture) and your Canva account makes it. It uses your Canva AI allowance and is saved in your Canva account. Nothing is posted.'),
      h('div', { class: 'row' }, fmt, btn), out);
    return box;
  }

  function postEditor({ company, main }, data, p, link) {
    const base = `/api/companies/${company.id}/posts`;
    if (!data.can_write) { add(main, notice('info', 'Only owners, admins and managers write posts.')); return; }
    const ST = window.SocialDeskStudio;
    const st = { spec: p?.design?.headline ? p.design : null, media: { ...(p?.media ?? { poster: false, video: false }) } };
    const brief = h('textarea', { id: 'pb', rows: 3, placeholder: 'e.g. Write an article about the job market in Canada with 3 images — or: post about our winter sale, 15% off until Jan 10, with a poster and a short reel' });
    const bout = h('div');
    const chans = Object.fromEntries(data.channels.map((c) => [c, h('input', { type: 'checkbox', id: `ch_${c.replace(/\W/g, '')}`, checked: (p?.channels ?? []).includes(c) })]));
    const text = h('textarea', { id: 'pt', rows: 5, value: p?.text ?? '' });
    const tags = h('input', { id: 'ph', value: p?.hashtags ?? '', placeholder: '#WinterSale #Toronto' });
    const when = h('input', { id: 'pw', type: 'datetime-local', value: p?.planned_at ?? '' });
    const tz = h('input', { id: 'pz', value: p?.tz ?? data.tz });
    const camp = h('input', { id: 'pc', value: p?.campaign ?? '' });
    const count = h('span', { class: 'hint' });
    const recount = () => { const n = [...`${text.value}${tags.value ? ` ${tags.value}` : ''}`].length; count.textContent = `${n} characters${chans.X?.checked ? ' · X allows 280' : ''}`; count.classList.toggle('late', !!chans.X?.checked && n > 280); };
    [text, tags].forEach((x) => x.addEventListener('input', recount)); Object.values(chans).forEach((c) => c.addEventListener('change', recount)); recount();
    const VI = window.SocialDeskVisuals;
    st.vis = p?.design?.visuals ?? [];
    st.look = { palette: p?.design?.palette, size: p?.design?.vsize };
    const visBox = h('div');
    const drawVisuals = () => {
      visBox.replaceChildren(VI && st.vis.length ? VI.panel({ visuals: st.vis, look: st.look, editable: true, brand: company.trading_name || company.legal_name || company.name || '', logoSrc: company.has_logo ? `/api/companies/${company.id}/logo` : null,
        save: saveFile, onChange: (list, look) => { st.vis = list; st.look = look; } }) : '');
    };
    const studioBox = h('div');
    const drawStudio = (autoVideo = false) => {
      if (!ST) { studioBox.replaceChildren(notice('warn', 'The poster studio could not load. Reload the page.')); return; }
      if (!st.spec) st.spec = ST.fromPost({ text: text.value, hashtags: tags.value });
      studioBox.replaceChildren(ST.panel({ spec: st.spec, media: st.media, editable: true, brand: company.trading_name || company.legal_name || company.name || '', logoSrc: company.has_logo ? `/api/companies/${company.id}/logo` : null,
        onChange: (sp, md) => { st.spec = sp; st.media = md; st.touched = true; }, save: saveFile, caption: () => caption({ text: text.value, hashtags: tags.value }), autoVideo,
        photoSearch: !!data.photos_ready, makePicture: (sp) => api(`${base}/picture`, { method: 'POST', body: { picture: sp.picture, query: sp.query, style: sp.style, format: sp.format, index: sp.index, post: `${sp.headline ?? ''}\n${text.value}`.slice(0, 1000) } }) }));
    };
    text.addEventListener('change', () => { if (!st.touched && !p?.design?.headline) { st.spec = null; drawStudio(); } });
    const draftBtn = h('button', { class: 'primary' }, 'Draft it');
    draftBtn.addEventListener('click', busy(draftBtn, async () => {
      if (!brief.value.trim()) { brief.focus(); return; }
      bout.replaceChildren(notice('info', data.ai_ready ? 'Claude is writing the post and designing the poster…' : 'Filling in what you said…'));
      try {
        const d = await api(`${base}/draft`, { method: 'POST', body: { brief: brief.value, channels: Object.entries(chans).filter(([, c]) => c.checked).map(([n]) => n) } });
        text.value = d.text; tags.value = d.hashtags; recount();
        st.media = { poster: d.media.poster || st.media.poster, video: d.media.video || st.media.video };
        st.spec = d.design?.headline ? d.design : ST ? { ...ST.fromPost({ text: d.text, hashtags: d.hashtags }), style: d.style ?? 'photo' } : null; st.touched = false;
        st.vis = d.design?.visuals ?? []; st.look = { palette: d.design?.palette, size: st.look.size };
        drawVisuals();
        drawStudio(st.media.video);
        const what = [st.media.poster ? 'a poster' : '', st.media.video ? 'a short video' : ''].filter(Boolean).join(' and ');
        bout.replaceChildren(notice('ok', `Caption and hashtags are ready${st.vis.length ? `, with ${st.vis.length} designed image${st.vis.length > 1 ? 's' : ''}` : ''}${what ? `, with ${what} below${st.media.video ? ' (the video is being made now)' : ''}` : ''}. A picture that matches the post is being chosen below (from your Photo library first); pick a design, or use your own photo. ${d.source === 'ai' ? 'Check everything, especially [brackets].' : 'Claude AI is not switched on here, so the text is what you said; edit it freely.'}`));
      } catch (e) { bout.replaceChildren(notice('error', e.message)); }
    }));
    const out = h('div');
    const saveBtn = h('button', { class: 'primary' }, p ? 'Save changes' : 'Save draft');
    saveBtn.addEventListener('click', busy(saveBtn, async () => {
      const body = { text: text.value, hashtags: tags.value, channels: Object.entries(chans).filter(([, c]) => c.checked).map(([n]) => n), planned_at: when.value || null, tz: tz.value.trim(), campaign: camp.value,
        media: st.media, design: { ...(ST ? ST.normalize(st.spec ?? ST.fromPost({ text: text.value, hashtags: tags.value })) : {}), visuals: st.vis, palette: st.look.palette, vsize: st.look.size }, ...(p ? { version: p.version } : {}) };
      try {
        const saved = await api(p ? `${base}/${p.id}` : base, { method: p ? 'PUT' : 'POST', body });
        location.hash = link(saved.id);
      } catch (e) { out.replaceChildren(notice('error', e.message)); }
    }));
    add(main, h('a', { href: link() }, '← Posts & Scheduling'), h('h1', {}, p ? 'Edit post' : 'New post'),
      p?.status === 'approved' ? notice('warn', 'Saving changes cancels the approval; the post goes back to draft.') : null,
      h('section', { class: 'card compose' }, h('label', { for: 'pb' }, 'What is the post about? Type or speak — say “with a poster” or “with a reel” to get them designed.'),
        h('div', { class: 'finder' }, brief, micButton(brief), draftBtn), bout),
      h('section', { class: 'card' },
        h('fieldset', { class: 'chans' }, h('legend', {}, 'Channels *'), data.channels.map((c) => h('label', { class: 'row', for: chans[c].id }, chans[c], c))),
        h('label', { for: 'pt' }, 'Post text (caption) *'), text, micButton(text), count,
        h('div', { class: 'grid2' }, h('div', {}, h('label', { for: 'ph' }, 'Hashtags'), tags), h('div', {}, h('label', { for: 'pc' }, 'Campaign'), camp),
          h('div', {}, h('label', { for: 'pw' }, 'Planned date and time'), when), h('div', {}, h('label', { for: 'pz' }, 'Time zone'), tz)),
        visBox, studioBox, canvaVideoBox({ company, base, ready: !!data.canva_ready, post: () => [st.spec?.headline, text.value].filter(Boolean).join('\n') }), out, h('div', { class: 'row' }, saveBtn, h('a', { class: 'button-link', href: p ? link(p.id) : link() }, 'Cancel'))));
    drawVisuals();
    drawStudio();
  }

  function postItem({ company, main }, data, p, link) {
    const base = `/api/companies/${company.id}/posts/${p.id}`;
    const ST = window.SocialDeskStudio;
    const out = h('div');
    const act = (label, action, cls, confirmText) => {
      const b = h('button', { class: cls ?? '' }, label);
      const run = async (extra = {}) => { await api(`${base}/status`, { method: 'POST', body: { action, ...extra } }); render(); };
      b.addEventListener('click', () => {
        if (action === 'done') {
          const url = h('input', { type: 'url', placeholder: 'https://… (optional)', 'aria-label': 'Link to the published post' });
          const dlg = h('dialog', { 'aria-labelledby': 'pdh' });
          const o = h('div');
          const ok = h('button', { class: 'primary' }, 'Record as posted');
          const close = () => { dlg.close(); dlg.remove(); };
          ok.addEventListener('click', busy(ok, async () => { try { await run({ url: url.value.trim() }); close(); } catch (e) { o.replaceChildren(notice('error', e.message)); } }));
          dlg.append(h('h2', { id: 'pdh' }, 'Did you post it?'), h('p', {}, 'Paste the link of the published post if you have it. Social Desk did not post it itself.'), url, o, h('div', { class: 'row' }, ok, h('button', { onclick: close }, 'Cancel')));
          document.body.append(dlg); dlg.showModal(); return;
        }
        if (confirmText) { sendDialog(confirmText, [['Channels', p.channels.join(', ')], ['When', plannedText(p)], ['Poster / video', [p.media.poster ? 'Poster' : '', p.media.video ? 'Short video' : ''].filter(Boolean).join(' + ') || 'Text only']], label, () => run()); return; }
        run().catch((e) => out.replaceChildren(notice('error', e.message)));
      });
      return b;
    };
    const w = data.can_write;
    add(main, h('a', { href: link() }, '← Posts & Scheduling'),
      h('h1', {}, p.text.slice(0, 80), ' ', h('span', { class: `badge ${PSTAT[p.status][1]}` }, PSTAT[p.status][0])),
      h('p', { class: 'hint' }, `${plannedText(p)} · ${p.channels.join(', ')}${p.campaign ? ` · ${p.campaign}` : ''}`),
      p.approved_at ? h('p', { class: 'hint' }, `Approved on ${when(p.approved_at)}${p.approved_current ? '' : ' (changed since: approve again)'}`) : null,
      p.status === 'done' ? notice('ok', `Recorded as posted on ${when(p.done_at)}${p.done_url ? ` · ${p.done_url}` : ''}. Social Desk did not post it itself.`) : null,
      p.status === 'approved' ? notice('info', `To post: ${[p.media.poster ? 'download the poster' : '', p.media.video ? 'make and download the short video' : ''].filter(Boolean).join(', ') || 'copy the caption'}${p.media.poster || p.media.video ? ', copy the caption with hashtags' : ''}, and post them together on ${p.channels.join(', ')}. Then press “I posted it”.`) : null,
      out,
      window.SocialDeskVisuals && p.design?.visuals?.length ? window.SocialDeskVisuals.panel({ visuals: p.design.visuals, look: { palette: p.design.palette, size: p.design.vsize }, brand: company.trading_name || company.legal_name || company.name || '', logoSrc: company.has_logo ? `/api/companies/${company.id}/logo` : null, save: saveFile }) : null,
      ST ? ST.panel({ spec: p.design?.headline ? p.design : ST.fromPost(p), media: p.media, editable: false, format: studioFormat(p), brand: company.trading_name || company.legal_name || company.name || '', logoSrc: company.has_logo ? `/api/companies/${company.id}/logo` : null, save: saveFile, caption: () => caption(p) }) : null,
      h('section', { class: 'card' }, h('h2', { class: 'tight' }, 'Caption'), h('pre', { class: 'caption' }, caption(p))),
      w ? h('div', { class: 'row' },
        ['draft', 'ready_for_review', 'approved'].includes(p.status) ? h('a', { class: 'button-link', href: link(p.id, 'edit') }, 'Edit') : null,
        p.status === 'draft' ? act('Send for review', 'review', 'primary') : null,
        p.status === 'ready_for_review' ? act('Approve this exact version', 'approve', 'primary', 'Approve this post?') : null,
        p.approved_current ? act('I posted it', 'done', 'primary') : null,
        ['draft', 'ready_for_review', 'approved'].includes(p.status) ? act('Cancel post', 'cancel', 'danger') : null) : null);
  }

  async function viewPlanned({ r, main }) {
    const [title, text] = PLANNED[r.module] ?? ['Not found', 'This page does not exist.'];
    add(main, h('h1', {}, title, ' ', h('span', { class: 'badge planned' }, 'Not available yet')), h('div', { class: 'card' }, h('p', {}, text)));
  }

  start().catch((e) => $app.replaceChildren(h('main', {}, notice('error', e.message))));
})();
