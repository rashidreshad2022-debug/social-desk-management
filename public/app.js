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
  const voice = (field, label) => (window.SocialDeskVoice ? window.SocialDeskVoice.attach(field, { label }) : null);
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
  // A request typed or spoken on Home is handed to the section that should prepare it (this tab only).
  const takeBrief = () => { const b = sessionStorage.getItem('sd-brief'); sessionStorage.removeItem('sd-brief'); return b; };
  let installPrompt = null;
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installPrompt = e; });
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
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
    ['billing', 'Quotes & Invoices', [['chat', 'Chat'], ['', 'Dashboard'], ['settings', 'Invoice settings']]],
    ['team', 'Team Work Center', [['assign', 'Quick Assign'], ['', 'Dashboard'], ['report', 'Weekly report']]], ['website', 'Website Content Management', [['new', 'New Article'], ['', 'Website Inbox'], ['connect', 'Connect Website']]], ['email', 'Email Desk', [['new', 'New email'], ['', 'Drafts']]],
    ['posts', 'Posts & Scheduling', [['new', 'New post'], ['plan', '7-day plan'], ['', 'Calendar']]], ['marketplace', 'Marketplace', [['new', 'New listing'], ['', 'Listings']]], ['video', 'Video Editing'],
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
      if (['billing', 'website', 'approvals', 'email', 'posts', 'marketplace', 'video'].includes(key) && company.role === 'staff') continue;
      const planned = modState[key]?.state === 'planned';
      links.push(h('a', { href: `#/c/${company.id}/${key}`, 'aria-current': r.module === key && !subs ? 'page' : null, onclick: () => { navOpen = false; } },
        label, planned ? h('span', { class: 'tag' }, `Phase ${modState[key].phase}`) : null));
      for (const [s, sl] of subs ?? []) {
        if (company.role === 'staff' && key === 'team' && ['assign', 'report'].includes(s)) continue;
        links.push(h('a', { class: 'sub', href: `#/c/${company.id}/${key}${s ? '/' + s : ''}`, 'aria-current': r.module === key && (r.sub === s || (s === '' && ['doc', 'task', 'article', 'item'].includes(r.sub))) ? 'page' : null, onclick: () => { navOpen = false; } }, sl));
      }
    }
    const switcher = h('select', { 'aria-label': 'Active company', onchange: (e) => go(e.target.value, r.module) },
      me.companies.map((c) => h('option', { value: c.id, selected: c.id === company.id }, `${c.name} (${c.role})`)));
    const logout = h('button', {}, 'Sign out');
    logout.addEventListener('click', busy(logout, async () => { await api('/api/logout', { method: 'POST', body: {} }); location.hash = ''; location.reload(); }));
    const nav = h('nav', { class: `side${navOpen ? ' open' : ''}`, 'aria-label': 'Social Desk' }, h('div', { class: 'brand' }, 'Social Desk Management'), switcher, ...links,
      h('div', { class: 'who' }, me.user.name, h('br'), h('span', { class: 'hint' }, me.user.email), logout));
    const main = h('main', { id: 'main' });
    const cached = homeCache?.cid === company.id ? homeCache.data : null;
    let head = Home.header(homeCtx(company, r, cached));
    $app.replaceChildren(h('div', { class: 'shell' }, nav, h('div', { class: 'sd-scrim', onclick: () => { navOpen = false; render(); } }),
      h('div', { class: 'sd-col-main' }, head, main), Home.tabbar(homeCtx(company, r, cached))));
    // Other pages keep the header's search and approvals count fresh without waiting for Home.
    if (r.module !== 'home' && company.licence_active && (!cached || Date.now() - homeCache.at > 30_000)) {
      loadHome(company).then((data) => { if (route().company === company.id && head.isConnected) { const n = Home.header(homeCtx(company, route(), data)); head.replaceWith(n); head = n; } }).catch(() => {});
    }
    const ctx = { company, r, main };
    if (!company.licence_active && r.module !== 'settings') { add(main, notice('warn', 'This workspace licence is not active. Your records are kept. The owner can export them from Settings.')); return; }
    const view = { home: viewHome, billing: viewBilling, team: viewTeam, website: viewWebsite, email: (c) => viewDrafts(c, 'email'), posts: (c) => viewDrafts(c, 'post'), marketplace: (c) => viewDrafts(c, 'listing'), video: viewVideo, approvals: viewApprovals, connections: viewConnections, activity: viewActivity, settings: viewSettings }[r.module] ?? viewPlanned;
    view(ctx).catch((e) => add(main, notice('error', e.message)));
  }

  // ---------- Home: the shared Home design (home.js), fed from /home with every section's records ----------
  const Home = window.SocialDeskHome;
  let homeCache = null;
  async function loadHome(company) {
    const data = await api(`/api/companies/${company.id}/home`);
    homeCache = { cid: company.id, data, at: Date.now() };
    return data;
  }
  const MANAGE = ['owner', 'admin', 'manager'];
  function homeCtx(company, r, data) {
    const P = (...p) => `/c/${company.id}/${p.join('/')}`;
    const staff = company.role === 'staff';
    const d = data ?? { company: { name: company.name }, items: [], approvals: [], activity: [], feedback: [], connections: { gmail: { connected: false }, sites: [] } };
    const gm = d.connections.gmail;
    const sites = d.connections.sites;
    const model = {
      company: { name: d.company.name || company.name, owner: d.company.owner, phone: d.company.phone, email: d.company.email, contact: d.company.contact, address: d.company.address, logo: d.company.has_logo ? `/api/companies/${company.id}/logo?v=${homeCache?.at ?? 0}` : null },
      user: { name: me.user.name, role: company.role }, items: d.items, approvals: d.approvals, activity: d.activity, feedback: d.feedback,
      connectors: [
        { name: 'Gmail (Email Desk)', i: '@', tone: gm.connected ? 'ok' : 'off', status: gm.connected ? `Connected · ${gm.account}` : 'Not connected', action: gm.connected ? 'Manage' : 'Connect', link: `#${P('connections')}` },
        { name: 'WordPress (Website)', i: 'W', tone: sites.length ? 'ok' : 'off', status: sites.length ? `${sites.length} connected · ${sites.join(', ')}` : 'Not connected', action: sites.length ? 'Manage' : 'Connect', link: `#${P('website', 'connect')}` },
        { name: 'Social accounts (Posts)', i: 'S', tone: 'hand', status: 'You post by hand until Buffer is connected', action: 'How', link: `#${P('connections')}` },
        { name: 'Video rendering', i: '▶', tone: 'ok', status: 'Built in: renders on your server', action: 'Open', link: `#${P('video')}` },
      ],
    };
    const current = r.module === 'home' ? 'home' : r.module === 'approvals' ? 'approvals' : r.module === 'settings' ? 'settings' : r.module;
    return {
      model, current, staff, canManage: MANAGE.includes(company.role),
      modules: staff ? ['team'] : ['billing', 'team', 'website', 'email', 'posts', 'marketplace', 'video'],
      bellCount: MANAGE.includes(company.role) && data ? d.approvals.length : null,
      routes: { home: P('home'), module: (k) => P(k), newTask: P('team', 'assign'), newVideo: P('video'), approvals: P('approvals'), settings: P('settings'),
        activity: MANAGE.includes(company.role) ? P('activity') : null, connections: P('connections') },
      go: (hash) => { location.hash = hash; }, openMenu: () => { navOpen = true; render(); },
      searchItems: async () => (homeCache?.cid === company.id ? homeCache.data.items : (await loadHome(company)).items),
      quick: staff ? [['Settings', P('settings')]] : [['People & invitations', P('settings')], ['Approvals', P('approvals')], ['Activity log', P('activity')], ['Export your data', P('settings')]],
    };
  }
  async function viewHome({ company, r, main }) {
    const data = await loadHome(company);
    document.querySelector('.sd-header')?.replaceWith(Home.header(homeCtx(company, r, data)));
    const ctx = homeCtx(company, r, data);
    if (ctx.canManage) {
      const box = h('textarea', { id: 'cmd', placeholder: 'e.g. "Invoice Harbour Home $520 due Dec 30", "Sara: call the supplier by Friday", "Email Pat that measuring is Tuesday 10am", "Post about our winter sale"' });
      const out = h('div');
      const prep = h('button', { class: 'primary' }, 'Prepare it');
      prep.addEventListener('click', busy(prep, () => routeCommand(company, box.value, out)));
      ctx.commandBox = h('div', {}, h('label', { for: 'cmd' }, 'What do you need? Type or speak — nothing is sent without your approval'), box, voice(box, 'Speak'), h('div', { class: 'row' }, prep), out);
    }
    const week = plusDays(7);
    const s = await api(`/api/companies/${company.id}/summary`);
    ctx.extra = h('section', { class: 'sd-card' }, h('div', { class: 'sd-card-head' }, h('h2', {}, ctx.staff ? 'My tasks due in the next 7 days' : 'Tasks due in the next 7 days'), h('a', { class: 'sd-link', href: `#/c/${company.id}/team` }, 'All tasks')),
      taskTable(company, s.tasks_due.filter((t) => !t.due_on || t.due_on <= week)), installBox());
    ctx.voice = (field) => voice(field, 'Speak');
    ctx.download = async (filename, blob) => { const url = URL.createObjectURL(blob); const a = h('a', { href: url, download: filename }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 5000); };
    ctx.saveFeedback = async (f) => { await api(`/api/companies/${company.id}/feedback`, { method: 'POST', body: f }); render(); };
    if (['owner', 'admin'].includes(company.role)) {
      ctx.logoHint = 'PNG or JPEG, up to 5 MB';
      ctx.uploadLogo = async (fl) => {
        if (!['image/png', 'image/jpeg'].includes(fl.type) || fl.size > 5_000_000) throw new Error('Use a PNG or JPEG of 5 MB or less.');
        const b64 = await new Promise((res) => { const rd = new FileReader(); rd.onload = () => res(String(rd.result).split(',')[1]); rd.readAsDataURL(fl); });
        await api(`/api/companies/${company.id}/logo`, { method: 'POST', body: { logo_b64: b64 } });
        render();
      };
    }
    Home.render(main, ctx);
  }

  // Home command routing: the same rules as the Claude edition. Local rules first (no AI needed);
  // the AI only when they cannot tell and AI drafting is switched on.
  async function routeCommand(company, text, out) {
    const t = String(text ?? '').trim();
    if (!t) { out.replaceChildren(notice('warn', 'Type or speak a request first.')); return; }
    const low = t.toLowerCase();
    const pick = (re) => re.test(low);
    let target = null;
    if (pick(/\b(invoice|quote|quotation|estimate)\b|فاکتور|انوایس|کوتیشن|پیش.?فاکتور/)) target = 'billing';
    else if (pick(/\b(e-?mail|reply to|write to)\b|ایمیل/)) target = 'email';
    else if (pick(/\b(post|instagram|facebook|linkedin|tiktok|campaign|hashtag)\b|پست/)) target = 'post';
    else if (pick(/\b(marketplace|listing|sell|for sale)\b|آگهی|فروش/)) target = 'listing';
    else if (pick(/\b(article|blog|website)\b|مقاله|وبسایت|وب.?سایت/)) target = 'article';
    else if (pick(/\b(video|cut|trim|clip)\b|ویدیو|ویدئو/)) target = 'video';
    else if (/^[^:]{1,40}:/.test(t) || pick(/\b(task|assign|ask \w+ to|by (monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow))\b|کار|وظیفه/)) target = 'task';
    if (!target) {
      const cfg = await api('/api/ai').catch(() => ({ configured: false }));
      if (cfg.configured) { try { target = (await api(`/api/companies/${company.id}/ai/classify`, { method: 'POST', body: { text: t } })).module; } catch { /* fall through */ } }
    }
    if (!target) { out.replaceChildren(notice('info', 'Which section is this for? Open it from the menu and paste the text there.')); return; }
    sessionStorage.setItem('sd-brief', t);
    const [mod, sub] = { billing: ['billing', 'chat'], task: ['team', 'assign'], email: ['email', 'new'], post: ['posts', 'new'], listing: ['marketplace', 'new'], article: ['website', 'new'], video: ['video', ''] }[target];
    go(company.id, mod, ...(sub ? [sub] : []));
  }

  function installBox() {
    if (window.matchMedia?.('(display-mode: standalone)').matches) return null;
    const box = h('div', { class: 'card' }, h('h2', {}, 'Use it like an app'));
    if (installPrompt) {
      const b = h('button', {}, 'Install as app');
      b.addEventListener('click', async () => { const p = installPrompt; installPrompt = null; await p.prompt().catch(() => {}); box.remove(); });
      add(box, h('p', { class: 'hint' }, 'Install Social Desk Management as its own app with an icon on this computer or phone.'), b);
    } else {
      add(box, h('p', { class: 'hint' }, 'To get an app icon: on iPhone/iPad open this page in Safari, tap Share, then "Add to Home Screen". In Chrome or Edge use the install icon in the address bar.'));
    }
    return box;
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
    if (ctx.r.sub === 'settings') return billingSettings(ctx);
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
    const ta = h('textarea', { id: 'instr', value: takeBrief() ?? '', placeholder: 'e.g. Create an invoice for Harbour Home for $520, due January 15, 2027\nیا: یک پیش‌فاکتور برای شرکت نمونه به مبلغ ۳۰۰ دالر' });
    const out = h('div');
    const btn = h('button', { class: 'primary' }, 'Prepare editable draft');
    btn.addEventListener('click', () => {
      const p = window.SocialDeskParser.parseInstruction(ta.value);
      if (!p.kind) { out.replaceChildren(notice('warn', 'Say whether this is a quote or an invoice.')); return; }
      sessionStorage.setItem('sd-prefill', JSON.stringify(p)); // only the unsaved instruction, cleared on save
      go(company.id, 'billing', 'new');
    });
    add(main, h('h1', {}, 'Quotes & Invoices · Chat'),
      h('p', { class: 'sub-title' }, 'Type or speak what you need. Social Desk fills the form; nothing is guessed, missing details are marked for you.'),
      h('div', { class: 'card' }, h('label', { for: 'instr' }, 'Your request (English or Dari) — type or speak'), ta, voice(ta, 'Speak'), h('div', { class: 'row' }, btn, h('span', { class: 'hint' }, 'Nothing is saved until you press Save draft.')), out));
    ta.focus();
  }

  function itemRow(it = {}) {
    const f = {
      description: h('input', { value: it.description ?? '', 'aria-label': 'Description' }),
      quantity: h('input', { value: it.quantity ?? '1', inputmode: 'decimal', 'aria-label': 'Quantity' }),
      unit_price: h('input', { value: it.unit_price ?? '', inputmode: 'decimal', 'aria-label': 'Unit price' }),
      discount: h('input', { value: it.discount && it.discount !== '0' ? it.discount : '', inputmode: 'decimal', 'aria-label': 'Discount', placeholder: '0.00' }),
      tax_status: h('select', { 'aria-label': 'Tax status' }, [['', 'Choose…'], ['taxable', 'Taxable'], ['exempt', 'Exempt'], ['zero_rated', 'Zero-rated'], ['not_collected', 'No tax collected (not registered)']].map(([v, l]) => h('option', { value: v, selected: (it.tax_status ?? '') === v }, l))),
      tax: h('select', { 'aria-label': 'Tax type' }, ['', 'HST', 'GST', 'PST', 'QST', 'RST'].map((t) => h('option', { value: t, selected: Object.keys(it.taxes ?? {})[0] === t }, t || '—'))),
      rate: h('input', { value: Object.values(it.taxes ?? {})[0] ?? '', inputmode: 'decimal', 'aria-label': 'Tax rate %', placeholder: '%' }),
    };
    const tr = h('tr', {}, h('td', {}, f.description), h('td', {}, f.quantity), h('td', {}, f.unit_price), h('td', {}, f.discount), h('td', {}, f.tax_status), h('td', {}, f.tax), h('td', {}, f.rate),
      h('td', {}, h('button', { class: 'danger', 'aria-label': 'Remove line', onclick: () => { tr.remove(); tr.dispatchEvent(new Event('input', { bubbles: true })); } }, '×')));
    // People type prices as "$400", "1,200" or "13%": keep only the number.
    const n = (el) => el.value.replace(/[$\s,%]/g, '');
    tr.read = () => ({ description: f.description.value, quantity: n(f.quantity), unit_price: n(f.unit_price), discount: n(f.discount) || '0',
      tax_status: f.tax_status.value, taxes: f.tax_status.value === 'taxable' && f.tax.value ? { [f.tax.value]: n(f.rate) } : {} });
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
      h('p', { class: 'hint' }, regs.length ? `Registrations printed from Invoice settings: ${regs.join(' · ')}` : 'No tax registration saved in Quotes & Invoices → Invoice settings. Taxable lines need the matching registration before issuing.'),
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

  // ---------- Team Work Center ----------
  const TASK_LABEL = { assigned: 'Assigned', in_progress: 'In progress', awaiting_approval: 'Awaiting approval', returned: 'Returned', completed: 'Completed', cancelled: 'Cancelled' };
  const TASK_BADGE = { assigned: 'draft', in_progress: 'issued', awaiting_approval: 'overdue', returned: 'void', completed: 'paid', cancelled: 'planned' };
  const taskBadges = (t) => [h('span', { class: `badge ${TASK_BADGE[t.status]}` }, TASK_LABEL[t.status]), t.overdue ? h('span', { class: 'badge overdue' }, ' overdue') : null];
  function taskTable(company, rows) {
    if (!rows?.length) return h('div', { class: 'card empty' }, 'No tasks here.');
    return h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Task'), h('th', {}, 'Person'), h('th', {}, 'Project'), h('th', {}, 'Deadline'), h('th', {}, 'Status'))),
      h('tbody', {}, rows.map((t) => h('tr', { class: 'click', tabindex: '0', onclick: () => go(company.id, 'team', 'task', t.id), onkeydown: (e) => { if (e.key === 'Enter') go(company.id, 'team', 'task', t.id); } },
        h('td', {}, t.title), h('td', {}, t.assignee.name), h('td', {}, t.project ?? '—'), h('td', {}, t.due_on ?? '—'), h('td', {}, taskBadges(t))))));
  }

  async function viewTeam(ctx) {
    if (ctx.r.sub === 'assign') return teamAssign(ctx);
    if (ctx.r.sub === 'task' && ctx.r.id) return teamTask(ctx);
    if (ctx.r.sub === 'report') return teamReport(ctx);
    return teamList(ctx);
  }

  async function teamList({ company, main }) {
    const manage = ['owner', 'admin', 'manager'].includes(company.role);
    const members = manage || company.role === 'viewer' ? await api(`/api/companies/${company.id}/members`) : [];
    const q = h('input', { type: 'search', placeholder: 'Search tasks', 'aria-label': 'Search tasks' });
    const status = h('select', { 'aria-label': 'Status' }, [['open', 'Open tasks'], ['', 'All'], ...Object.entries(TASK_LABEL)].map(([v, l]) => h('option', { value: v }, l)));
    const who = members.length ? h('select', { 'aria-label': 'Person' }, h('option', { value: '' }, 'Everyone'), members.filter((m) => m.role !== 'viewer').map((m) => h('option', { value: m.id }, m.name))) : null;
    const list = h('div');
    const load = async () => list.replaceChildren(taskTable(company, await api(`/api/companies/${company.id}/tasks?status=${status.value}&assignee=${who?.value ?? ''}&q=${encodeURIComponent(q.value)}`)));
    [q, status, who].filter(Boolean).forEach((el) => el.addEventListener(el === q ? 'input' : 'change', load));
    add(main, h('div', { class: 'row' }, h('div', {}, h('h1', {}, 'Team Work Center'), h('p', { class: 'sub-title' }, manage ? 'Every task in this company. Staff only see their own.' : 'Tasks assigned to you.')), h('div', { class: 'spacer' }),
      manage ? h('button', { class: 'primary', onclick: () => go(company.id, 'team', 'assign') }, 'Quick Assign') : null),
    h('div', { class: 'row card' }, h('div', { class: 'spacer' }, q), status, who), list);
    await load();
  }

  // Reads "Ali: prepare the Harbour proposal by Friday, project Spring sale" into fields. Nothing is guessed:
  // a person is only filled if their name is in the text, a deadline only if a date is.
  function parseAssign(text, members) {
    let rest = ` ${text.replace(/[۰-۹]/g, (m) => '۰۱۲۳۴۵۶۷۸۹'.indexOf(m))} `;
    const out = {};
    const people = members.filter((m) => m.role !== 'viewer').flatMap((m) => [[m.name, m], [m.name.split(' ')[0], m]]).sort((a, b) => b[0].length - a[0].length);
    for (const [n, m] of people) {
      const re = new RegExp(`(^|[\\s,:;،])${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=$|[\\s,:;،])`, 'i');
      if (re.test(rest)) { out.assignee_id = m.id; rest = rest.replace(re, '$1'); break; }
    }
    const d = new Date();
    const iso = (x) => x.toLocaleDateString('en-CA');
    const days = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
    const take = (re, fn) => { const m = rest.match(re); if (m && !out.due_on) { const v = fn(m); if (v) { out.due_on = v; rest = rest.replace(m[0], ' '); } } };
    take(/\b(?:by|before|due|until)?\s*(\d{4}-\d{2}-\d{2})\b/i, (m) => m[1]);
    take(/\b(?:by|before|due|until|on)?\s*((?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{1,2}(?:st|nd|rd|th)?(?:,?\s+\d{4})?)\b/i, (m) => {
      const s2 = m[1].replace(/(\d)(st|nd|rd|th)/i, '$1');
      const withYear = /\d{4}/.test(s2) ? s2 : `${s2} ${d.getFullYear()}`;
      const t = new Date(`${withYear} 12:00`);
      if (Number.isNaN(+t)) return null;
      if (!/\d{4}/.test(s2) && iso(t) < iso(d)) t.setFullYear(t.getFullYear() + 1);
      return iso(t);
    });
    take(/\b(?:by|before|due|until)?\s*(today|tomorrow)\b|(امروز|فردا)/i, (m) => { const x = new Date(d); if (/tomorrow|فردا/i.test(m[0])) x.setDate(x.getDate() + 1); return iso(x); });
    take(new RegExp(`\\b(?:by|before|due|until|on|next)?\\s*(${days.join('|')})\\b`, 'i'), (m) => { const x = new Date(d); const want = days.indexOf(m[1].toLowerCase()); do x.setDate(x.getDate() + 1); while (x.getDay() !== want); return iso(x); });
    const proj = rest.match(/(?:\bproject|پروژه)\s*:?\s*([^,;.،\n]+)/i);
    if (proj) { out.project = proj[1].trim(); rest = rest.replace(proj[0], ' '); }
    out.title = rest.replace(/^[\s,:;،-]*(?:please\s+)?(?:ask|tell|assign(?:\s+to)?|لطفاً|لطفا)?[\s,:;،-]*/i, '').replace(/\s+(?:to|by|for)\s*$/i, '').replace(/[\s,;،]+$/, '').replace(/\s{2,}/g, ' ').trim();
    if (out.title) out.title = out.title[0].toUpperCase() + out.title.slice(1);
    return out;
  }

  async function teamAssign({ company, main }) {
    if (!['owner', 'admin', 'manager'].includes(company.role)) { add(main, notice('info', 'Only managers can assign tasks.')); return; }
    const members = (await api(`/api/companies/${company.id}/members`)).filter((m) => m.role !== 'viewer');
    const brief = takeBrief();
    const ta = h('textarea', { id: 'qa', value: brief ?? '', placeholder: 'e.g. Sara: call Harbour Home about the window measurements by Friday, project Spring install' });
    const person = h('select', { id: 'qp' }, h('option', { value: '' }, 'Choose…'), members.map((m) => h('option', { value: m.id }, `${m.name} (${m.role})`)));
    const title = h('input', { id: 'qt' });
    const due = h('input', { id: 'qd', type: 'date' });
    const project = h('input', { id: 'qj', placeholder: 'optional' });
    const notes = h('textarea', { id: 'qn' });
    const wrap = (el, l, req) => h('div', { class: 'fieldwrap' }, h('label', { for: el.id }, l + (req ? ' *' : '')), el);
    const wPerson = wrap(person, 'Person', true), wTitle = wrap(title, 'Task', true), wDue = wrap(due, 'Deadline', true);
    const mark = () => { wPerson.classList.toggle('missing', !person.value); wTitle.classList.toggle('missing', !title.value.trim()); wDue.classList.toggle('missing', !due.value); };
    const fill = h('button', {}, 'Fill the form from my text');
    fill.addEventListener('click', () => {
      const p = parseAssign(ta.value, members);
      if (p.assignee_id) person.value = p.assignee_id;
      if (p.title) title.value = p.title;
      if (p.due_on) due.value = p.due_on;
      if (p.project) project.value = p.project;
      mark();
    });
    const out = h('div');
    const save = h('button', { class: 'primary' }, 'Assign task');
    save.addEventListener('click', busy(save, async () => {
      mark();
      if (!due.value && !confirm('No deadline set. Assign without a deadline?')) return;
      try {
        const r = await api(`/api/companies/${company.id}/tasks`, { method: 'POST', body: { assignee_id: person.value, title: title.value, due_on: due.value, project: project.value, notes: notes.value } });
        go(company.id, 'team', 'task', r.id);
      } catch (e) { out.replaceChildren(notice('error', e.message)); }
    }));
    [person, title, due].forEach((el) => el.addEventListener('input', mark));
    add(main, h('h1', {}, 'Quick Assign'),
      h('p', { class: 'sub-title' }, 'Type or dictate who should do what, and by when. Check the form, then assign. Nothing is sent to anyone: the person sees it when they sign in.'),
      members.length < 2 ? notice('info', 'Invite your team first in Settings → People, so you can assign tasks to them.') : null,
      h('div', { class: 'card' }, h('label', { for: 'qa' }, 'Your instruction — type or speak'), ta, voice(ta, 'Speak'), h('div', { class: 'row' }, fill)),
      h('div', { class: 'card' }, h('div', { class: 'grid2' }, wPerson, wDue, h('div', { class: 'full' }, wTitle), wrap(project, 'Project'), h('div', {}),
        h('div', { class: 'full' }, wrap(notes, 'Notes for the person'))), out, h('div', { class: 'row' }, save)));
    if (brief) fill.click();
    ta.focus();
  }

  async function teamTask({ company, main, r }) {
    const t = await api(`/api/companies/${company.id}/tasks/${r.id}`);
    const base = `/api/companies/${company.id}/tasks/${t.id}`;
    const manage = ['owner', 'admin', 'manager'].includes(company.role);
    const mine = t.assignee.id === me.user.id;
    const out = h('div');
    const act = (label, action, opts = {}) => {
      const b = h('button', { class: opts.cls ?? '' }, label);
      b.addEventListener('click', busy(b, async () => {
        let text = '';
        if (opts.ask) { text = prompt(opts.ask); if (text === null) return; if (opts.required && !text.trim()) return; }
        try { await api(`${base}/action`, { method: 'POST', body: { action, text, version: t.version } }); render(); } catch (e) { out.replaceChildren(notice('error', e.message)); }
      }));
      return b;
    };
    const can = (a) => ({ start: mine && ['assigned', 'returned'].includes(t.status), submit: mine && ['assigned', 'in_progress', 'returned'].includes(t.status),
      approve: manage && t.status === 'awaiting_approval', return: manage && ['awaiting_approval', 'completed'].includes(t.status),
      cancel: manage && ['assigned', 'in_progress', 'awaiting_approval', 'returned'].includes(t.status), reopen: manage && t.status === 'cancelled' })[a];
    const actions = [
      can('start') && act('Start', 'start'),
      can('submit') && act('Send for approval', 'submit', { ask: 'What did you do? (optional)', cls: 'primary' }),
      can('approve') && act('Approve', 'approve', { cls: 'primary' }),
      can('return') && act('Return with changes…', 'return', { ask: 'What needs to change?', required: true }),
      can('cancel') && act('Cancel task', 'cancel', { ask: 'Reason (optional)', cls: 'danger' }),
      can('reopen') && act('Reopen', 'reopen'),
    ];
    const msg = h('textarea', { id: 'rm', placeholder: 'Write an update or a question' });
    const send = h('button', {}, 'Add message');
    send.addEventListener('click', busy(send, async () => { try { await api(`${base}/replies`, { method: 'POST', body: { text: msg.value } }); render(); } catch (e) { out.replaceChildren(notice('error', e.message)); } }));
    const file = h('input', { type: 'file', id: 'tf', accept: '.pdf,.png,.jpg,.jpeg,.txt,.mp3,.m4a,.webm,.wav,audio/*' });
    const up = h('button', {}, 'Attach');
    up.addEventListener('click', busy(up, async () => {
      const fl = file.files[0]; if (!fl) return;
      const b64 = await new Promise((res) => { const rd = new FileReader(); rd.onload = () => res(String(rd.result).split(',')[1]); rd.readAsDataURL(fl); });
      try { await api(`${base}/files`, { method: 'POST', body: { name: fl.name, mime: fl.type, b64 } }); render(); } catch (e) { out.replaceChildren(notice('error', e.message)); }
    }));
    add(main, h('div', { class: 'row' }, h('a', { href: `#/c/${company.id}/team` }, '← All tasks')),
      h('h1', {}, t.title, ' ', ...taskBadges(t)),
      h('p', { class: 'sub-title' }, `For ${t.assignee.name} · from ${t.created_by}${t.due_on ? ` · deadline ${t.due_on}` : ' · no deadline'}${t.project ? ` · ${t.project}` : ''}`),
      t.notes ? h('div', { class: 'card' }, t.notes) : null,
      out, h('div', { class: 'row' }, actions),
      company.role !== 'viewer' ? h('div', { class: 'card' }, h('h2', {}, 'Messages and files'), h('label', { for: 'rm' }, 'Message — type or speak'), msg, voice(msg, 'Speak'), h('div', { class: 'row' }, send, h('span', { class: 'spacer' }), file, up),
        h('p', { class: 'hint' }, 'Files: PDF, image, text or a voice recording you made (up to 10 MB). Recording inside the app is not offered yet; use your phone\'s recorder and attach the file.')) : null,
      t.files.length ? h('div', { class: 'card' }, h('h2', {}, 'Attached'), h('ul', {}, t.files.map((f) => h('li', {}, h('a', { href: `${base}/files/${f.id}` }, f.name), ` · ${Math.ceil(f.size / 1024)} KB`)))) : null,
      h('div', { class: 'card' }, h('h2', {}, 'History'), h('table', {}, h('tbody', {}, t.history.map((e) => h('tr', {}, h('td', {}, new Date(e.created_at).toLocaleString('en-CA')), h('td', {}, e.user ?? '—'), h('td', {}, e.kind), h('td', {}, e.text)))))));
  }

  async function teamReport({ company, main }) {
    if (!['owner', 'admin', 'manager'].includes(company.role)) { add(main, notice('info', 'Only managers can see the weekly report.')); return; }
    const from = h('input', { type: 'date', id: 'rf', value: (() => { const d = new Date(); d.setDate(d.getDate() - 6); return d.toLocaleDateString('en-CA'); })() });
    const to = h('input', { type: 'date', id: 'rt', value: today() });
    const box = h('div');
    const load = async () => {
      try {
        const r = await api(`/api/companies/${company.id}/team/report?from=${from.value}&to=${to.value}`);
        box.replaceChildren(
          h('div', { class: 'tiles' }, tile(r.tasks.assigned, 'Tasks assigned'), tile(r.tasks.completed, 'Tasks completed'), tile(r.tasks.returned, 'Returned for changes'), tile(r.tasks.overdue_now, 'Overdue now')),
          h('h2', {}, 'By person'), h('table', {}, h('thead', {}, h('tr', {}, ['Person', 'Assigned', 'Completed', 'Open now', 'Overdue now'].map((x) => h('th', {}, x)))),
            h('tbody', {}, r.tasks.by_person.map((p) => h('tr', {}, h('td', {}, p.name), h('td', { class: 'num' }, p.assigned), h('td', { class: 'num' }, p.completed), h('td', { class: 'num' }, p.open), h('td', { class: 'num' }, p.overdue))))),
          h('h2', {}, 'Sales follow-up'), h('div', { class: 'tiles' }, tile(r.sales.quotes_issued, 'Quotes issued'), tile(r.sales.invoices_issued, 'Invoices issued'), tile(money(r.sales.invoiced_cents), 'Invoiced (not void)'), tile(money(r.sales.payments_recorded_cents), `Payments recorded (${r.sales.payments_recorded})`)),
          h('ul', { class: 'hint' }, r.notes.map((n) => h('li', {}, n))));
      } catch (e) { box.replaceChildren(notice('error', e.message)); }
    };
    from.addEventListener('change', load); to.addEventListener('change', load);
    add(main, h('h1', {}, 'Weekly report'), h('p', { class: 'sub-title' }, 'Built only from what is recorded in Social Desk for this company.'),
      h('div', { class: 'row card' }, h('div', {}, h('label', { for: 'rf' }, 'From'), from), h('div', {}, h('label', { for: 'rt' }, 'To'), to)), box);
    await load();
  }

  // ---------- Website Content Management ----------
  const ART_LABEL = { draft: 'Draft', ready_for_review: 'Ready for review', approved: 'Approved, not sent', queued: 'Sending…', completed: 'Sent', failed: 'Failed', uncertain: 'Unconfirmed', cancelled: 'Cancelled' };
  const ART_BADGE = { draft: 'draft', ready_for_review: 'overdue', approved: 'issued', queued: 'issued', completed: 'paid', failed: 'void', uncertain: 'void', cancelled: 'planned' };
  function articleTable(company, rows) {
    if (!rows?.length) return h('div', { class: 'card empty' }, 'No articles here.');
    return h('table', {}, h('thead', {}, h('tr', {}, ['Title', 'Site', 'Section', 'Status', 'Result', 'Updated'].map((x) => h('th', {}, x)))),
      h('tbody', {}, rows.map((a) => h('tr', { class: 'click', tabindex: '0', onclick: () => go(company.id, 'website', 'article', a.id), onkeydown: (e) => { if (e.key === 'Enter') go(company.id, 'website', 'article', a.id); } },
        h('td', {}, a.title), h('td', {}, a.site?.name ?? 'Not connected'), h('td', {}, a.site ? a.section_label : '—'), h('td', {}, h('span', { class: `badge ${ART_BADGE[a.status]}` }, ART_LABEL[a.status])),
        h('td', {}, a.status === 'completed' ? (a.provider.status === 'published_by_hand' ? 'Published by hand' : a.provider.status === 'publish' ? 'Published' : 'WordPress draft') : '—'), h('td', {}, a.updated_at.slice(0, 10))))));
  }

  async function viewWebsite(ctx) {
    const { company, main, r } = ctx;
    if (company.role === 'staff') { add(main, notice('info', 'Your role does not include Website Content Management.')); return; }
    if (r.sub === 'connect') return websiteConnect(ctx);
    if (r.sub === 'new') return websiteEditor(ctx, null);
    if (r.sub === 'article' && r.id) return websiteArticle(ctx);
    const status = h('select', { 'aria-label': 'Status' }, h('option', { value: '' }, 'All'), Object.entries(ART_LABEL).map(([v, l]) => h('option', { value: v }, l)));
    const list = h('div');
    const load = async () => list.replaceChildren(articleTable(company, await api(`/api/companies/${company.id}/articles?status=${status.value}`)));
    status.addEventListener('change', load);
    const sites = await api(`/api/companies/${company.id}/sites`);
    add(main, h('div', { class: 'row' }, h('div', {}, h('h1', {}, 'Website Inbox'), h('p', { class: 'sub-title' }, 'Articles for your connected websites. Nothing reaches a site before an approval.')), h('div', { class: 'spacer' }),
      company.role !== 'viewer' ? h('button', { class: 'primary', onclick: () => go(company.id, 'website', 'new') }, 'New Article') : null),
    !sites.length ? notice('info', 'No website connected yet. You can still write and approve articles and publish them yourself, or use Connect Website for WordPress.') : null,
    h('div', { class: 'row card' }, h('span', { class: 'hint' }, 'Show:'), status), list);
    await load();
  }

  async function websiteConnect({ company, main }) {
    const sites = await api(`/api/companies/${company.id}/sites`);
    const admin = ['owner', 'admin'].includes(company.role);
    add(main, h('h1', {}, 'Connect Website'), h('p', { class: 'sub-title' }, 'Connect your own WordPress site. Social Desk can only write to the sections you list here, and never changes themes, pages or settings.'));
    if (sites.length) add(main, h('div', { class: 'card' }, h('h2', {}, 'Connected'), h('table', {}, h('tbody', {}, sites.map((x) => h('tr', {},
      h('td', {}, h('strong', {}, x.name), h('br'), h('span', { class: 'hint' }, x.url)), h('td', {}, x.sections.map((c) => `${c.label}${c.direct_publish ? ' (may publish)' : ''}`).join(', ')),
      h('td', {}, admin ? h('button', { class: 'danger', onclick: async () => { if (confirm(`Disconnect ${x.name}? Its saved password is erased.`)) { await api(`/api/companies/${company.id}/sites/${x.id}/disconnect`, { method: 'POST', body: {} }); render(); } } }, 'Disconnect') : null)))))));
    if (!admin) return;
    const f = { name: h('input', { id: 'wn' }), url: h('input', { id: 'wu', placeholder: 'https://www.example.com' }), username: h('input', { id: 'wus', autocomplete: 'off' }), app_password: h('input', { id: 'wp', type: 'password', autocomplete: 'new-password' }) };
    const rows = h('tbody');
    const secRow = () => {
      const tr = h('tr', {}, h('td', {}, h('input', { 'aria-label': 'Label', placeholder: 'News' })), h('td', {}, h('input', { 'aria-label': 'Key', placeholder: 'news' })), h('td', {}, h('input', { 'aria-label': 'WordPress category ID', inputmode: 'numeric', placeholder: '7' })),
        h('td', {}, h('input', { 'aria-label': 'Other names', placeholder: 'اخبار, updates' })), h('td', {}, h('input', { type: 'checkbox', 'aria-label': 'May publish directly' })), h('td', {}, h('button', { class: 'danger', onclick: () => tr.remove() }, '×')));
      return tr;
    };
    ['Education', 'News', 'Food', 'Information', 'Entertainment'].forEach((l) => { const tr = secRow(); const i = tr.querySelectorAll('input'); i[0].value = l; i[1].value = l.toLowerCase(); rows.append(tr); });
    const out = h('div');
    const save = h('button', { class: 'primary' }, 'Connect site');
    save.addEventListener('click', busy(save, async () => {
      const sections = [...rows.children].map((tr) => { const i = tr.querySelectorAll('input'); return { label: i[0].value, key: i[1].value, category_id: i[2].value, aliases: i[3].value, direct_publish: i[4].checked }; }).filter((x) => x.category_id);
      try { await api(`/api/companies/${company.id}/sites`, { method: 'POST', body: { provider: 'wordpress', name: f.name.value, url: f.url.value, username: f.username.value, app_password: f.app_password.value, sections } }); render(); }
      catch (e) { out.replaceChildren(notice('error', e.message)); }
    }));
    add(main, h('div', { class: 'card' }, h('h2', {}, 'Add a WordPress site'),
      h('ol', { class: 'hint' }, h('li', {}, 'Install the Social Desk bridge plugin on the site (file social-desk-website-bridge.php, from your administrator).'),
        h('li', {}, 'In WordPress, create a user with the Author role just for Social Desk, then Users → Profile → Application Passwords → Add.'),
        h('li', {}, 'Copy each category ID you allow (Posts → Categories, hover the name). Sections without an ID are not saved.')),
      h('div', { class: 'grid2' }, h('div', {}, h('label', { for: 'wn' }, 'Site name'), f.name), h('div', {}, h('label', { for: 'wu' }, 'Site address *'), f.url),
        h('div', {}, h('label', { for: 'wus' }, 'WordPress user name *'), f.username), h('div', {}, h('label', { for: 'wp' }, 'Application password *'), f.app_password)),
      h('h2', {}, 'Allowed sections'), h('table', { class: 'items' }, h('thead', {}, h('tr', {}, ['Label', 'Key', 'Category ID', 'Other names (comma)', 'May publish directly', ''].map((x) => h('th', {}, x)))), rows),
      h('div', { class: 'row' }, h('button', { onclick: () => rows.append(secRow()) }, '+ Add section')),
      h('p', { class: 'hint' }, 'The password is stored encrypted on the server and is never shown again. Unticked sections can only receive WordPress drafts that you publish yourself in WordPress.'),
      out, h('div', { class: 'row' }, save)));
  }

  async function websiteEditor({ company, main }, a) {
    const sites = await api(`/api/companies/${company.id}/sites`);
    // No website connected is fine: the article is written, approved, and you publish it yourself.
    const siteSel = h('select', { id: 'as' }, sites.map((x) => h('option', { value: x.id, selected: a?.site?.id === x.id }, `${x.name} — ${x.url}`)),
      h('option', { value: '', selected: !!a && !a.site }, 'No connected website — I publish it myself'));
    if (!sites.length) siteSel.value = '';
    const secSel = h('select', { id: 'ac' });
    const mode = h('select', { id: 'am' }, h('option', { value: 'draft' }, 'Create a WordPress draft (I publish it myself)'), h('option', { value: 'publish' }, 'Publish directly (allowed sections only)'));
    const siteParts = [];
    const fillSections = () => {
      const st = sites.find((x) => x.id === siteSel.value);
      siteParts.forEach((el) => { el.hidden = !st; });
      secSel.replaceChildren(...(st?.sections ?? []).map((c) => h('option', { value: c.key, selected: a?.section === c.key }, c.label + (c.direct_publish ? '' : ' (drafts only)'))));
    };
    siteSel.addEventListener('change', fillSections);
    if (a) mode.value = a.mode;
    const title = h('input', { id: 'at', value: a?.title ?? '' });
    const body = h('textarea', { id: 'ab', value: a?.body ?? '' });
    body.style.minHeight = '260px';
    const excerpt = h('input', { id: 'ae', value: a?.excerpt ?? '' });
    const tags = h('input', { id: 'ag', value: a?.tags ?? '' });
    const img = h('input', { type: 'file', id: 'ai', accept: 'image/png,image/jpeg' });
    const alt = h('input', { id: 'aa', value: a?.image_alt ?? '' });
    const rights = h('input', { type: 'checkbox', id: 'ar' });
    const out = h('div');
    const save = h('button', { class: 'primary' }, a ? 'Save changes' : 'Save draft');
    save.addEventListener('click', busy(save, async () => {
      let image_b64;
      if (img.files[0]) image_b64 = await new Promise((res) => { const rd = new FileReader(); rd.onload = () => res(String(rd.result).split(',')[1]); rd.readAsDataURL(img.files[0]); });
      const bodyData = { site_id: siteSel.value || null, section: secSel.value, mode: mode.value, title: title.value, body: body.value, excerpt: excerpt.value, tags: tags.value, image_b64, image_alt: alt.value, image_rights: rights.checked, version: a?.version };
      try {
        if (a) { await api(`/api/companies/${company.id}/articles/${a.id}`, { method: 'PUT', body: bodyData }); go(company.id, 'website', 'article', a.id); render(); }
        else { const r = await api(`/api/companies/${company.id}/articles`, { method: 'POST', body: bodyData }); go(company.id, 'website', 'article', r.id); }
      } catch (e) { out.replaceChildren(notice('error', e.message)); }
    }));
    const comp = await composer('article', 'e.g. An Education article: how to measure a window, 3 short tips', (res, text0) => {
      if (!res) { body.value = (body.value ? body.value + '\n' : '') + text0; return; }
      if (typeof res.title === 'string') title.value = res.title;
      if (typeof res.body === 'string') body.value = res.body;
      if (typeof res.excerpt === 'string') excerpt.value = res.excerpt;
      if (typeof res.tags === 'string') tags.value = res.tags;
    });
    const secWrap = h('div', {}, h('label', { for: 'ac' }, 'Section'), secSel);
    const modeWrap = h('div', { class: 'full' }, h('label', { for: 'am' }, 'What should happen after approval'), mode);
    siteParts.push(secWrap, modeWrap); fillSections();
    add(main, h('h1', {}, a ? 'Edit article' : 'New Article'),
      a?.approval ? notice('warn', 'Saving changes cancels the current approval. It must be approved again.') : null,
      !sites.length ? notice('info', 'No website is connected. You can still write and approve articles here and publish them yourself; connect WordPress later under Connect Website.') : null,
      a ? null : comp,
      h('div', { class: 'card' }, h('div', { class: 'grid2' }, h('div', {}, h('label', { for: 'as' }, 'Website'), siteSel), secWrap, modeWrap),
        h('label', { for: 'at' }, 'Title *'), title, voice(title, 'Speak title'), h('label', { for: 'ab' }, 'Article text * — type or speak'), body, voice(body, 'Speak'),
        h('div', { class: 'grid2' }, h('div', {}, h('label', { for: 'ae' }, 'Excerpt (kept here; not sent yet)'), excerpt), h('div', {}, h('label', { for: 'ag' }, 'Tags (kept here; not sent yet)'), tags),
          h('div', {}, h('label', { for: 'ai' }, a?.has_image ? 'Replace image (optional)' : 'Image (optional, PNG/JPEG up to 4 MB)'), img), h('div', {}, h('label', { for: 'aa' }, 'Image alt text'), alt)),
        h('label', { class: 'row', for: 'ar' }, rights, 'I own this image or have the right to use it on this site'),
        out, h('div', { class: 'row' }, save, h('button', { onclick: () => (a ? go(company.id, 'website', 'article', a.id) : go(company.id, 'website')) }, 'Cancel'))));
  }

  async function websiteArticle(ctx) {
    const { company, main, r } = ctx;
    const a = await api(`/api/companies/${company.id}/articles/${r.id}`);
    if (location.hash.endsWith('/edit')) return websiteEditor(ctx, a);
    const base = `/api/companies/${company.id}/articles/${a.id}`;
    const can = ['owner', 'admin', 'manager'].includes(company.role);
    const out = h('div');
    const step = (label, path, cls, confirmText) => {
      const b = h('button', { class: cls ?? '' }, label);
      b.addEventListener('click', busy(b, async () => {
        if (confirmText && !confirm(confirmText)) return;
        try { await api(`${base}/${path}`, { method: 'POST', body: { version: a.version } }); render(); } catch (e) { out.replaceChildren(notice('error', e.message)); render(); setTimeout(() => document.getElementById('main')?.prepend(notice('error', e.message)), 60); }
      }));
      return b;
    };
    const doneByHand = () => {
      const b = h('button', { class: 'primary' }, 'I published it');
      b.addEventListener('click', busy(b, async () => {
        const url = prompt('Paste the link of the live article (optional):', '');
        if (url === null) return;
        try { await api(`${base}/done`, { method: 'POST', body: { version: a.version, url } }); render(); } catch (e) { out.replaceChildren(notice('error', e.message)); }
      }));
      return b;
    };
    const copyArt = h('button', {}, 'Copy text');
    copyArt.addEventListener('click', async () => { try { await navigator.clipboard.writeText(`${a.title}\n\n${a.body}`); copyArt.textContent = 'Copied'; } catch { out.replaceChildren(notice('warn', 'Copy was blocked by the browser. Select the text below and copy it.')); } });
    const where = a.site ? `${a.site.name} (${a.site.url}) → ${a.section_label}` : 'No connected website — you publish it yourself';
    const act = a.mode === 'publish' ? 'publish it live on' : 'create a private WordPress draft on';
    add(main, h('div', { class: 'row' }, h('a', { href: `#/c/${company.id}/website` }, '← Website Inbox')),
      h('h1', {}, a.title, ' ', h('span', { class: `badge ${ART_BADGE[a.status]}` }, ART_LABEL[a.status])),
      h('dl', { class: 'facts' }, h('dt', {}, 'Goes to'), h('dd', {}, where), h('dt', {}, 'After approval'), h('dd', {}, !a.site ? 'You publish it yourself, then record it here' : a.mode === 'publish' ? 'Publish directly' : 'WordPress draft only'),
        h('dt', {}, 'Written by'), h('dd', {}, a.author ?? '—'), a.approval ? h('dt', {}, 'Approved') : null, a.approval ? h('dd', {}, `${a.approval.by}, ${new Date(a.approval.at).toLocaleString('en-CA')} (valid until ${new Date(a.approval.expires_at).toLocaleString('en-CA')})`) : null),
      a.status === 'completed' && a.provider.status === 'published_by_hand' ? notice('ok', `Recorded as published by hand${a.provider.url ? `: ${a.provider.url}` : ''}. Social Desk did not publish this itself.`) : null,
      a.status === 'completed' && a.provider.status !== 'published_by_hand' ? notice('ok', a.provider.url ? `Published: ${a.provider.url}` : `WordPress draft #${a.provider.id} created. Open WordPress to review and publish it.`) : null,
      a.status === 'approved' && !a.site ? notice('info', 'Approved. Copy the text, publish it on your website yourself, then press "I published it".') : null,
      a.status === 'uncertain' ? notice('warn', `No clear answer from the website (${a.error}). Check WordPress first. Retrying reuses the same operation, so it cannot create a duplicate.`) : null,
      a.status === 'failed' ? notice('error', `Refused by the website: ${a.error}`) : null,
      out,
      can ? h('div', { class: 'row' }, copyArt,
        ['draft', 'ready_for_review', 'approved', 'failed'].includes(a.status) ? h('button', { onclick: () => { location.hash = `#/c/${company.id}/website/article/${a.id}/edit`; } }, 'Edit') : null,
        ['draft', 'failed'].includes(a.status) ? step('Send for review', 'review', 'primary') : null,
        a.status === 'ready_for_review' ? step('Approve this exact version', 'approve', 'primary', `Approve sending "${a.title}" to ${where}? Any later edit cancels this approval.`) : null,
        a.status === 'approved' && !a.site ? doneByHand() : null,
        a.site && ['approved', 'uncertain'].includes(a.status) ? step(a.status === 'uncertain' ? 'Retry (same operation)' : 'Send to website now', 'submit', 'primary', `This will ${act} ${where}. Continue?`) : null,
        ['draft', 'ready_for_review', 'approved', 'failed'].includes(a.status) ? step('Cancel', 'cancel', 'danger', 'Cancel this article? It stays in the list as cancelled.') : null) : null,
      h('div', { class: 'card' }, h('div', { class: 'article-body' }, a.body)));
  }

  // ---------- Email Desk, Posts & Scheduling, Marketplace ----------
  const MOD = {
    email: { route: 'email', name: 'Email Desk', one: 'email', aiKind: 'email', briefHint: 'e.g. Reply to Harbour Home: measurements are booked for Tuesday 10am, ask them to clear the windowsills',
      doneLabel: 'I sent it', doneHelp: 'Social Desk never sends. After approval, create the draft in your own Gmail with one click (or open it in your mail app), check it there, send it yourself, then record it here.' },
    post: { route: 'posts', name: 'Posts & Scheduling', one: 'post', aiKind: 'post', briefHint: 'e.g. Winter sale: 15% off window insulation kits until Jan 10, Toronto store only',
      doneLabel: 'I posted it', doneHelp: 'Buffer is not connected yet, so Social Desk does not post. Copy the text, post it in the platform at the planned time, then record the link here.' },
    listing: { route: 'marketplace', name: 'Marketplace', one: 'listing', aiKind: 'listing', briefHint: 'e.g. Used oak window frame 90x120 cm, small scratch on left side, $120, pickup in Scarborough',
      doneLabel: 'I listed it', doneHelp: 'Social Desk never posts on Marketplace. Copy the listing, post it yourself with your real photos, then paste the link here.' },
  };
  const D_LABEL = { draft: 'Draft', ready_for_review: 'Ready for review', approved: 'Approved — do it now', done: 'Done', cancelled: 'Cancelled' };
  const D_BADGE = { draft: 'draft', ready_for_review: 'overdue', approved: 'issued', done: 'paid', cancelled: 'planned' };
  const whenText = (d) => (d.data.scheduled_local ? `${d.data.scheduled_local.replace('T', ' ')} ${d.data.timezone}${d.data.ambiguous_time ? ' (first of two — clocks change)' : ''}` : '—');
  function draftTable(company, rows, showModule) {
    if (!rows?.length) return h('div', { class: 'card empty' }, 'Nothing here.');
    return h('table', {}, h('thead', {}, h('tr', {}, [showModule ? 'Module' : null, 'Title', 'Detail', 'Status', 'Updated'].filter(Boolean).map((x) => h('th', {}, x)))),
      h('tbody', {}, rows.map((d) => h('tr', { class: 'click', tabindex: '0', onclick: () => go(company.id, MOD[d.module].route, 'item', d.id), onkeydown: (e) => { if (e.key === 'Enter') go(company.id, MOD[d.module].route, 'item', d.id); } },
        showModule ? h('td', {}, MOD[d.module].name) : null, h('td', {}, d.title),
        h('td', {}, d.module === 'email' ? `To ${d.data.to.join(', ')}` : d.module === 'post' ? `${d.data.channels.join(', ')} · ${whenText(d)}` : [d.data.price ? `$${d.data.price}` : 'no price', d.data.condition].filter(Boolean).join(' · ')),
        h('td', {}, h('span', { class: `badge ${D_BADGE[d.status]}` }, D_LABEL[d.status]), d.done?.sold_at ? h('span', { class: 'badge paid' }, ' sold') : null), h('td', {}, d.updated_at.slice(0, 10))))));
  }

  async function viewDrafts(ctx, module) {
    const { company, main, r } = ctx;
    if (company.role === 'staff') { add(main, notice('info', `Your role does not include ${MOD[module].name}.`)); return; }
    if (r.sub === 'new') return draftEditor(ctx, module, null);
    if (r.sub === 'plan' && module === 'post') return postPlan(ctx);
    if (r.sub === 'item' && r.id) return draftItem(ctx, module);
    const m = MOD[module];
    const status = h('select', { 'aria-label': 'Status' }, h('option', { value: '' }, 'All'), Object.entries(D_LABEL).map(([v, l]) => h('option', { value: v }, l)));
    const q = h('input', { type: 'search', placeholder: 'Search', 'aria-label': 'Search' });
    const list = h('div');
    const load = async () => {
      const rows = await api(`/api/companies/${company.id}/drafts/${module}?status=${status.value}&q=${encodeURIComponent(q.value)}`);
      if (module !== 'post') return list.replaceChildren(draftTable(company, rows));
      // Calendar: scheduled posts grouped by day (in each post's own time zone), then unscheduled.
      const byDay = new Map();
      for (const d of rows) { const k = d.data.scheduled_local ? d.data.scheduled_local.slice(0, 10) : 'Not scheduled'; byDay.set(k, [...(byDay.get(k) ?? []), d]); }
      list.replaceChildren(...[...byDay].map(([day, items]) => h('div', {}, h('h2', {}, day === 'Not scheduled' ? day : new Date(`${day}T12:00`).toLocaleDateString('en-CA', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })), draftTable(company, items))));
      if (!rows.length) list.replaceChildren(draftTable(company, []));
    };
    status.addEventListener('change', load); q.addEventListener('input', load);
    add(main, h('div', { class: 'row' }, h('div', {}, h('h1', {}, m.name), h('p', { class: 'sub-title' }, m.doneHelp)), h('div', { class: 'spacer' }),
      company.role !== 'viewer' ? h('button', { class: 'primary', onclick: () => go(company.id, m.route, 'new') }, `New ${m.one}`) : null),
    h('div', { class: 'row card' }, h('div', { class: 'spacer' }, q), status), list);
    await load();
  }

  // The composer at the top of every editor: type or speak a brief; AI drafts it if switched on.
  async function composer(kind, hint, onDraft) {
    const cfg = await api('/api/ai').catch(() => ({ configured: false }));
    const handed = takeBrief();
    const brief = h('textarea', { id: 'brief', value: handed ?? '', placeholder: hint });
    const out = h('div');
    const btn = h('button', { class: 'primary' }, cfg.configured ? 'Draft it for me' : 'Use as starting text');
    if (handed) setTimeout(() => btn.click(), 0); // a request from Home is drafted straight away; still only a draft
    btn.addEventListener('click', busy(btn, async () => {
      if (!brief.value.trim()) { out.replaceChildren(notice('warn', 'Type or speak what you need first.')); return; }
      if (!cfg.configured) { onDraft(null, brief.value); out.replaceChildren(notice('info', 'Placed in the form. AI drafting is not switched on for this workspace, so finish the text yourself.')); return; }
      out.replaceChildren(notice('info', 'Drafting…'));
      try { onDraft(await api(`/api/companies/${route().company}/ai/draft`, { method: 'POST', body: { kind, brief: brief.value } }), brief.value); out.replaceChildren(notice('ok', 'Draft placed in the form. Check every detail, especially anything marked [CHECK].')); }
      catch (e) { out.replaceChildren(notice('error', e.message)); }
    }));
    return h('div', { class: 'card' }, h('label', { for: 'brief' }, 'Tell Social Desk what you need — type or speak'), brief, voice(brief, 'Speak'), h('div', { class: 'row' }, btn), out);
  }

  async function draftEditor({ company, main }, module, d) {
    const m = MOD[module];
    const meta = await api(`/api/companies/${company.id}/channels`);
    const v = d?.data ?? {};
    const F = {};
    const field = (k, label, opts = {}) => {
      F[k] = opts.textarea ? h('textarea', { id: `f_${k}`, value: opts.value ?? v[k] ?? '' }) : opts.select ? h('select', { id: `f_${k}` }, h('option', { value: '' }, 'Choose…'), opts.select.map((o) => h('option', { value: o, selected: (v[k] ?? opts.value) === o }, o))) : h('input', { id: `f_${k}`, value: opts.value ?? v[k] ?? '', type: opts.type ?? 'text', placeholder: opts.placeholder ?? '' });
      return h('div', { class: opts.full ? 'full' : '' }, h('label', { for: `f_${k}` }, label), F[k], opts.voice ? voice(F[k], 'Speak') : null);
    };
    let fields;
    const chans = {};
    if (module === 'email') {
      fields = [field('to', 'To * (comma between addresses)', { value: (v.to ?? []).join(', ') }), field('cc', 'Cc', { value: (v.cc ?? []).join(', ') }), field('bcc', 'Bcc', { value: (v.bcc ?? []).join(', ') }),
        field('from_note', 'Send from (your address)', { placeholder: 'e.g. office@yourcompany.ca' }), field('subject', 'Subject *', { full: true, voice: true }), field('body', 'Message *', { textarea: true, full: true, voice: true })];
    } else if (module === 'post') {
      const box = h('div', { class: 'row full' }, meta.channels.map((c) => { chans[c] = h('input', { type: 'checkbox', id: `ch_${c}`, checked: (v.channels ?? []).includes(c) }); return h('label', { class: 'row', for: `ch_${c}` }, chans[c], c); }));
      fields = [h('div', { class: 'full' }, h('label', {}, 'Channels *'), box), field('text', 'Post text *', { textarea: true, full: true, voice: true }), field('hashtags', 'Hashtags'), field('campaign', 'Campaign'),
        field('scheduled_local', 'Planned date and time', { type: 'datetime-local' }), field('timezone', 'Time zone', { value: v.timezone ?? 'America/Toronto' }), field('image_brief', 'Image idea (for you or a designer)', { textarea: true, full: true, voice: true })];
    } else {
      fields = [field('title', 'Title *', { full: true, voice: true }), field('price', 'Price (CAD)', { placeholder: '120.00' }), field('condition', 'Condition', { select: meta.conditions }), field('category', 'Category'), field('quantity', 'Quantity'),
        field('description', 'Description * (only true facts)', { textarea: true, full: true, voice: true }), field('defects', 'Known defects (shown to buyers)', { textarea: true, full: true, voice: true }), field('pickup', 'Pickup'), field('delivery', 'Delivery')];
    }
    const read = () => {
      const o = Object.fromEntries(Object.entries(F).map(([k, el]) => [k, el.value]));
      if (module === 'post') o.channels = Object.entries(chans).filter(([, c]) => c.checked).map(([n]) => n);
      return { ...o, version: d?.version };
    };
    const comp = await composer(m.aiKind, m.briefHint, (res, brief) => {
      if (!res) { const tgt = { email: 'body', post: 'text', listing: 'description' }[module]; F[tgt].value = (F[tgt].value ? F[tgt].value + '\n' : '') + brief; return; }
      for (const [k, val] of Object.entries(res)) if (F[k] && typeof val === 'string') F[k].value = val;
    });
    const out = h('div');
    const save = h('button', { class: 'primary' }, d ? 'Save changes' : 'Save draft');
    save.addEventListener('click', busy(save, async () => {
      try {
        if (d) { await api(`/api/companies/${company.id}/drafts/${module}/${d.id}`, { method: 'PUT', body: read() }); go(company.id, m.route, 'item', d.id); render(); }
        else { const r2 = await api(`/api/companies/${company.id}/drafts/${module}`, { method: 'POST', body: read() }); go(company.id, m.route, 'item', r2.id); }
      } catch (e) { out.replaceChildren(notice('error', e.message)); }
    }));
    add(main, h('h1', {}, d ? `Edit ${m.one}` : `New ${m.one}`), d?.approval ? notice('warn', 'Saving changes cancels the approval.') : null, comp,
      h('div', { class: 'card' }, h('div', { class: 'grid2' }, fields), out, h('div', { class: 'row' }, save, h('button', { onclick: () => (d ? go(company.id, m.route, 'item', d.id) : go(company.id, m.route)) }, 'Cancel'))));
  }

  async function draftItem(ctx, module) {
    const { company, main, r } = ctx;
    const m = MOD[module];
    const d = await api(`/api/companies/${company.id}/drafts/${module}/${r.id}`);
    if (location.hash.endsWith('/edit')) return draftEditor(ctx, module, d);
    const base = `/api/companies/${company.id}/drafts/${module}/${d.id}`;
    const can = ['owner', 'admin', 'manager'].includes(company.role);
    const out = h('div');
    const step = (label, action, cls, extra) => {
      const b = h('button', { class: cls ?? '' }, label);
      b.addEventListener('click', busy(b, async () => {
        const more = extra ? extra() : {};
        if (more === null) return;
        try { await api(`${base}/${action}`, { method: 'POST', body: { version: d.version, ...more } }); render(); } catch (e) { out.replaceChildren(notice('error', e.message)); }
      }));
      return b;
    };
    const plain = module === 'email' ? `${d.data.subject}\n\n${d.data.body}` : module === 'post' ? `${d.data.text}${d.data.hashtags ? `\n\n${d.data.hashtags}` : ''}`
      : `${d.data.title}\n${d.data.price ? `$${d.data.price} CAD\n` : ''}${d.data.condition ? `Condition: ${d.data.condition}\n` : ''}\n${d.data.description}${d.data.defects ? `\n\nKnown defects: ${d.data.defects}` : ''}${d.data.pickup ? `\nPickup: ${d.data.pickup}` : ''}${d.data.delivery ? `\nDelivery: ${d.data.delivery}` : ''}`;
    const copy = h('button', {}, 'Copy text');
    copy.addEventListener('click', async () => { try { await navigator.clipboard.writeText(plain); copy.textContent = 'Copied'; } catch { out.replaceChildren(notice('warn', 'Copy was blocked by the browser. Select the text below and copy it.')); } });
    const mailto = module === 'email' && d.status === 'approved' ? h('a', { class: 'button-link', href: `mailto:${encodeURIComponent(d.data.to.join(','))}?${new URLSearchParams({ ...(d.data.cc.length ? { cc: d.data.cc.join(',') } : {}), ...(d.data.bcc.length ? { bcc: d.data.bcc.join(',') } : {}), subject: d.data.subject, body: d.data.body }).toString().replace(/\+/g, '%20')}` }, 'Open in my mail app') : null;
    let gmailBtn = null;
    if (module === 'email' && d.status === 'approved' && can) {
      if (d.gmail_connected || d.gmail_draft) {
        gmailBtn = h('button', { class: d.gmail_draft ? '' : 'primary' }, d.gmail_draft ? 'Draft is in Gmail' : 'Create draft in my Gmail');
        gmailBtn.addEventListener('click', busy(gmailBtn, async () => {
          try { await api(`${base}/gmail-draft`, { method: 'POST', body: {} }); render(); } catch (e) { out.replaceChildren(notice('error', e.message)); }
        }));
      }
    }
    const facts = module === 'email' ? [['To', d.data.to.join(', ')], ['Cc', d.data.cc.join(', ') || '—'], ['Bcc', d.data.bcc.join(', ') || '—'], ['From', d.data.from_note || 'your own mail app account']]
      : module === 'post' ? [['Channels', d.data.channels.join(', ')], ['Planned', whenText(d)], ['Campaign', d.data.campaign || '—'], ['Image idea', d.data.image_brief || '—']]
        : [['Price', d.data.price ? `$${d.data.price} CAD` : '—'], ['Condition', d.data.condition || '—'], ['Category', d.data.category || '—'], ['Defects', d.data.defects || 'none stated']];
    const replies = module === 'listing' ? [
      ['Still available?', `Hi! Yes, "${d.data.title}" is still available.${d.data.pickup ? ` Pickup: ${d.data.pickup}.` : ''} When would suit you?`],
      ['Price offer', `Thanks for your offer. The price is ${d.data.price ? `$${d.data.price}` : 'as listed'}. Let me check and get back to you.`],
      ['Pickup time', `Great, which day and time works for you to pick it up?${d.data.pickup ? ` It is at: ${d.data.pickup}.` : ''}`],
      ['Delivery', d.data.delivery ? `Delivery: ${d.data.delivery}. Would you like that?` : 'Sorry, this item is pickup only.'],
    ] : [];
    add(main, h('div', { class: 'row' }, h('a', { href: `#/c/${company.id}/${m.route}` }, `← ${m.name}`)),
      h('h1', {}, d.title, ' ', h('span', { class: `badge ${D_BADGE[d.status]}` }, D_LABEL[d.status])),
      h('dl', { class: 'facts' }, facts.flatMap(([k, val]) => [h('dt', {}, k), h('dd', {}, val)]), h('dt', {}, 'Written by'), h('dd', {}, d.author ?? '—'),
        d.approval ? h('dt', {}, 'Approved') : null, d.approval ? h('dd', {}, `${d.approval.by}, ${new Date(d.approval.at).toLocaleString('en-CA')}`) : null),
      d.status === 'approved' ? notice('info', m.doneHelp) : null,
      d.gmail_draft ? notice('ok', `A Gmail draft was created from this approved version by ${d.gmail_draft.by ?? '—'} on ${new Date(d.gmail_draft.at).toLocaleString('en-CA')}. Open Gmail, check it and press Send there.`) : null,
      d.gmail_draft ? h('a', { href: d.gmail_draft.url, target: '_blank', rel: 'noopener' }, 'Open the draft in Gmail') : null,
      module === 'email' && d.status === 'approved' && !d.gmail_connected && !d.gmail_draft ? h('p', { class: 'hint' }, 'Connect your own Gmail under Connections to create the draft there with one click.') : null,
      d.status === 'done' ? notice('ok', `Recorded by ${d.done.by} on ${new Date(d.done.at).toLocaleString('en-CA')}${d.done.url ? ` · ${d.done.url}` : ''}. Social Desk did not send or post this itself.${d.done.sold_at ? ` Sold (recorded by ${d.done.sold_by}).` : ''}`) : null,
      out,
      h('div', { class: 'row' }, copy, gmailBtn, mailto,
        can && ['draft', 'ready_for_review', 'approved'].includes(d.status) ? h('button', { onclick: () => { location.hash = `#/c/${company.id}/${m.route}/item/${d.id}/edit`; } }, 'Edit') : null,
        can && d.status === 'draft' ? step('Send for review', 'review', 'primary') : null,
        can && d.status === 'ready_for_review' ? step('Approve this exact version', 'approve', 'primary', () => (confirm('Approve this exact content? Any later edit cancels the approval.') ? {} : null)) : null,
        can && d.status === 'approved' ? step(m.doneLabel, 'done', 'primary', () => { const url = module === 'email' ? '' : prompt('Paste the link of the live post or listing (optional):', ''); return url === null ? null : { done: { url } }; }) : null,
        can && module === 'listing' && d.status === 'done' && !d.done?.sold_at ? step('Mark sold', 'sold') : null,
        can && !['done', 'cancelled'].includes(d.status) ? step('Cancel', 'cancel', 'danger', () => (confirm('Cancel this item?') ? {} : null)) : null),
      h('div', { class: 'card' }, h('div', { class: 'article-body' }, plain)),
      replies.length ? h('div', { class: 'card' }, h('h2', {}, 'Buyer reply templates'), h('p', { class: 'hint' }, 'Copy one into Marketplace. Social Desk does not read or answer your messages.'),
        h('table', {}, h('tbody', {}, replies.map(([k, t2]) => h('tr', {}, h('td', {}, h('strong', {}, k)), h('td', {}, t2), h('td', {}, h('button', { onclick: () => navigator.clipboard?.writeText(t2) }, 'Copy'))))))) : null);
  }

  async function postPlan({ company, main }) {
    const start = h('input', { type: 'date', id: 'ps', value: plusDays(1) });
    const time = h('input', { type: 'time', id: 'pt', value: '10:00' });
    const tz = h('input', { id: 'pz', value: 'America/Toronto' });
    const chans = {};
    const meta = await api(`/api/companies/${company.id}/channels`);
    const box = h('div', { class: 'row' }, meta.channels.map((c) => { chans[c] = h('input', { type: 'checkbox', id: `pc_${c}`, checked: ['Facebook Page', 'Instagram'].includes(c) }); return h('label', { class: 'row', for: `pc_${c}` }, chans[c], c); }));
    const days = h('div');
    const out = h('div');
    const rows = [];
    const fillDays = (items) => {
      rows.length = 0;
      days.replaceChildren(...items.map((it, i) => {
        const ta = h('textarea', { 'aria-label': `Day ${i + 1} text`, value: it.text ?? '' });
        const tags = h('input', { 'aria-label': `Day ${i + 1} hashtags`, value: it.hashtags ?? '' });
        rows.push({ ta, tags, image: it.image_brief ?? '' });
        return h('div', { class: 'card' }, h('strong', {}, `Day ${i + 1}`), ta, voice(ta, 'Speak'), tags);
      }));
    };
    fillDays(Array.from({ length: 7 }, () => ({})));
    const comp = await composer('plan', 'e.g. A week of posts for our winter insulation sale, friendly tone, mention free measuring', (res, brief) => {
      if (!res) { rows[0].ta.value = brief; return; }
      fillDays((res.days ?? []).slice(0, 7).concat(Array.from({ length: 7 }, () => ({}))).slice(0, 7));
    });
    const save = h('button', { class: 'primary' }, 'Save the filled days as drafts');
    save.addEventListener('click', busy(save, async () => {
      const channels = Object.entries(chans).filter(([, c]) => c.checked).map(([n]) => n);
      let made = 0;
      try {
        for (const [i, row] of rows.entries()) {
          if (!row.ta.value.trim()) continue;
          const d = new Date(`${start.value}T12:00`); d.setDate(d.getDate() + i);
          await api(`/api/companies/${company.id}/drafts/post`, { method: 'POST', body: { channels, text: row.ta.value, hashtags: row.tags.value, image_brief: row.image, campaign: '7-day plan', timezone: tz.value, scheduled_local: `${d.toLocaleDateString('en-CA')}T${time.value}` } });
          made++;
        }
        go(company.id, 'posts');
      } catch (e) { out.replaceChildren(notice('error', `${made} saved, then: ${e.message}`)); }
    }));
    add(main, h('h1', {}, '7-day plan'), h('p', { class: 'sub-title' }, 'Each filled day becomes a draft post that you review and approve one by one.'), comp,
      h('div', { class: 'card' }, h('div', { class: 'grid3' }, h('div', {}, h('label', { for: 'ps' }, 'First day'), start), h('div', {}, h('label', { for: 'pt' }, 'Time each day'), time), h('div', {}, h('label', { for: 'pz' }, 'Time zone'), tz)), h('label', {}, 'Channels'), box),
      days, out, h('div', { class: 'row' }, save));
  }

  // ---------- Video Editing ----------
  const V_LABEL = { uploaded: 'Uploaded', analysing: 'Analysing…', ready: 'Ready to edit', cuts_approved: 'Cuts approved', queued: 'Queued', rendering: 'Rendering', rendered: 'Export ready', failed: 'Failed', cancelled: 'Cancelled', interrupted: 'Interrupted' };
  const fmtT = (s) => { const m2 = Math.floor(s / 60); const sec = (s % 60).toFixed(1).padStart(4, '0'); return m2 >= 60 ? `${Math.floor(m2 / 60)}:${String(m2 % 60).padStart(2, '0')}:${sec}` : `${m2}:${sec}`; };
  const parseT = (x) => { const p2 = String(x).trim().replace(/s$/i, '').split(':').map(Number); if (p2.some((n) => Number.isNaN(n))) return NaN; return p2.reduce((a, n) => a * 60 + n, 0); };
  // "cut 1:20 to 1:35, remove 2:05-2:10" (typed or spoken) → cut list rows.
  function parseCutCommands(text) {
    const t = String(text).replace(/[۰-۹]/g, (c) => '۰۱۲۳۴۵۶۷۸۹'.indexOf(c)).replace(/\s+(?:to|until|till|through|تا)\s+/gi, '-').replace(/\s*[–—]\s*/g, '-');
    const out2 = [];
    for (const m2 of t.matchAll(/(\d+(?::\d{1,2}){0,2}(?:\.\d+)?)s?\s*-\s*(\d+(?::\d{1,2}){0,2}(?:\.\d+)?)s?/g)) {
      const a = parseT(m2[1]); const b = parseT(m2[2]);
      if (b > a) out2.push({ start: a, end: b });
    }
    return out2;
  }

  async function viewVideo(ctx) {
    const { company, main, r } = ctx;
    if (company.role === 'staff') { add(main, notice('info', 'Your role does not include Video Editing.')); return; }
    if (r.sub === 'item' && r.id) return videoItem(ctx);
    const { limits, videos } = await api(`/api/companies/${company.id}/videos`);
    const handed = takeBrief();
    if (handed) add(main, notice('info', `Your request: "${handed}". Upload the video below, then mark these cuts on it.`));
    const file = h('input', { type: 'file', id: 'vf', accept: 'video/mp4,video/quicktime,video/webm,video/x-matroska' });
    const out = h('div');
    const bar = h('progress', { max: '100', value: '0', class: 'hidden-progress' });
    const up = h('button', { class: 'primary' }, 'Upload');
    up.addEventListener('click', busy(up, async () => {
      const fl = file.files[0]; if (!fl) return;
      if (fl.size > limits.max_bytes) { out.replaceChildren(notice('error', `This file is ${(fl.size / 1e9).toFixed(2)} GB; the limit is ${limits.max_bytes / 1024 ** 3} GB.`)); return; }
      bar.classList.remove('hidden-progress');
      await new Promise((resolve) => {
        const x = new XMLHttpRequest();
        x.open('POST', `/api/companies/${company.id}/videos/upload?name=${encodeURIComponent(fl.name)}`);
        x.setRequestHeader('Content-Type', fl.type || 'video/mp4'); x.setRequestHeader('X-CSRF-Token', me.csrf);
        x.upload.onprogress = (e) => { if (e.lengthComputable) bar.value = Math.round((e.loaded / e.total) * 100); };
        x.onload = () => { if (x.status === 201) go(company.id, 'video', 'item', JSON.parse(x.responseText).id); else out.replaceChildren(notice('error', JSON.parse(x.responseText || '{}').error ?? 'Upload failed.')); resolve(); };
        x.onerror = () => { out.replaceChildren(notice('error', 'Upload interrupted. Nothing was kept.')); resolve(); };
        x.send(fl);
      });
    }));
    add(main, h('h1', {}, 'Video Editing'), h('p', { class: 'sub-title' }, 'Upload, remove pauses and mistakes, approve the cut list, then export an MP4. Your original is always kept.'),
      company.role !== 'viewer' ? h('div', { class: 'card' }, h('label', { for: 'vf' }, 'Video file'), h('div', { class: 'row' }, file, up), bar, out,
        h('p', { class: 'hint' }, `MP4, MOV, WebM or MKV · up to ${limits.max_bytes / 1024 ** 3} GB and ${limits.max_seconds / 3600} hours in this pilot · long videos take a long time to render on the server.`)) : null,
      videos.length ? h('table', {}, h('thead', {}, h('tr', {}, ['Video', 'Length', 'Status', 'Uploaded'].map((x) => h('th', {}, x)))), h('tbody', {}, videos.map((v) => h('tr', { class: 'click', tabindex: '0', onclick: () => go(company.id, 'video', 'item', v.id) },
        h('td', {}, v.name), h('td', {}, v.probe ? fmtT(v.probe.duration) : '—'), h('td', {}, V_LABEL[v.status], v.status === 'rendering' ? ` ${Math.round(v.progress * 100)}%` : ''), h('td', {}, v.created_at.slice(0, 10))))))
        : h('div', { class: 'card empty' }, 'No videos yet.'));
  }

  async function videoItem({ company, main, r }) {
    const v = await api(`/api/companies/${company.id}/videos/${r.id}`);
    const base = `/api/companies/${company.id}/videos/${v.id}`;
    const can = ['owner', 'admin', 'manager'].includes(company.role);
    const out = h('div');
    if (['analysing', 'rendering', 'queued'].includes(v.status)) setTimeout(() => { if (location.hash.includes(v.id)) render(); }, 2500);
    const player = h('video', { controls: true, preload: 'metadata', src: `${base}/original`, class: 'player' });
    const tbody = h('tbody');
    const row = (c) => {
      const a = h('input', { value: fmtT(c.start), 'aria-label': 'Cut from', class: 'tc' });
      const b = h('input', { value: fmtT(c.end), 'aria-label': 'Cut to', class: 'tc' });
      const tr = h('tr', {}, h('td', {}, a), h('td', {}, b), h('td', { class: 'hint' }, c.reason === 'pause' ? 'suggested: pause' : ''),
        h('td', {}, h('button', { onclick: () => { player.currentTime = Math.max(0, parseT(a.value) - 1.5); player.play(); } }, '▶ Check')), h('td', {}, h('button', { class: 'danger', onclick: () => tr.remove(), 'aria-label': 'Remove cut' }, '×')));
      tr.read = () => ({ start: parseT(a.value), end: parseT(b.value) });
      return tr;
    };
    (v.cuts.length ? v.cuts : []).forEach((c) => tbody.append(row(c)));
    const cmd = h('textarea', { id: 'vc', placeholder: 'e.g. cut 0:12 to 0:15, and 1:40 to 1:52 — or say it' });
    const addCmd = h('button', {}, 'Add these cuts');
    addCmd.addEventListener('click', () => { const cs = parseCutCommands(cmd.value); if (!cs.length) { out.replaceChildren(notice('warn', 'No "from – to" times found. Example: cut 1:20 to 1:35.')); return; } cs.forEach((c) => tbody.append(row(c))); cmd.value = ''; out.replaceChildren(notice('info', `${cs.length} cut(s) added. Save to keep them.`)); });
    const useSug = h('button', {}, `Add ${v.suggestions.length} suggested pause cuts`);
    useSug.addEventListener('click', () => { v.suggestions.forEach((c) => tbody.append(row(c))); useSug.disabled = true; });
    const act = (label, path, method, body, cls, confirmText) => {
      const b = h('button', { class: cls ?? '' }, label);
      b.addEventListener('click', busy(b, async () => { if (confirmText && !confirm(confirmText)) return; try { await api(`${base}${path}`, { method, body: body ? body() : {} }); render(); } catch (e) { out.replaceChildren(notice('error', e.message)); } }));
      return b;
    };
    const editable = can && v.probe && ['ready', 'cuts_approved', 'rendered', 'failed', 'cancelled', 'interrupted'].includes(v.status);
    const removed = v.cuts.reduce((a, c) => a + (c.end - c.start), 0);
    add(main, h('div', { class: 'row' }, h('a', { href: `#/c/${company.id}/video` }, '← Videos')),
      h('h1', {}, v.name, ' ', h('span', { class: 'badge issued' }, V_LABEL[v.status])),
      v.probe ? h('p', { class: 'sub-title' }, `${fmtT(v.probe.duration)} · ${v.probe.width}×${v.probe.height} · ${v.probe.video_codec}${v.probe.has_audio ? ` + ${v.probe.audio_codec}` : ' · no sound'} · ${(v.bytes / 1e6).toFixed(1)} MB`) : null,
      v.error ? notice('error', v.error) : null,
      v.status === 'analysing' ? notice('info', 'Measuring the video and finding pauses…') : null,
      v.status === 'rendering' ? h('div', { class: 'card' }, h('progress', { max: '100', value: String(Math.round(v.progress * 100)) }), ` ${Math.round(v.progress * 100)}%`, ' ', act('Cancel render', '/cancel', 'POST', null, 'danger')) : null,
      v.status === 'rendered' ? notice('ok', `Export ready (${(v.output_bytes / 1e6).toFixed(1)} MB, ${fmtT(v.probe.duration - removed)}).`) : null,
      v.status === 'rendered' ? h('div', { class: 'row' }, h('a', { class: 'button-link', href: `${base}/download` }, 'Download MP4')) : null,
      v.probe ? player : null,
      editable ? h('div', { class: 'card' }, h('h2', {}, 'What to cut'),
        h('p', { class: 'hint' }, 'Suggested cuts come from real silence measurement, keeping 0.3 s around speech. Filler words ("um", false starts) are not detected yet — add those yourself by typing or speaking times. Nothing is removed until you approve and render.'),
        h('label', { for: 'vc' }, 'Cut by command — type or speak'), cmd, voice(cmd, 'Speak'), h('div', { class: 'row' }, addCmd, v.suggestions.length ? useSug : null),
        h('table', { class: 'items' }, h('thead', {}, h('tr', {}, ['From', 'To', '', '', ''].map((x) => h('th', {}, x)))), tbody),
        h('div', { class: 'row' }, h('button', { onclick: () => tbody.append(row({ start: player.currentTime || 0, end: (player.currentTime || 0) + 1 })) }, '+ Cut at current position')),
        out,
        h('div', { class: 'row' }, act('Save cut list', '/cuts', 'PUT', () => ({ cuts: [...tbody.children].map((tr) => tr.read()), version: v.version }), 'primary'),
          ['ready', 'interrupted', 'cancelled'].includes(v.status) && v.cuts.length ? act(`Approve ${v.cuts.length} cuts (removes ${fmtT(removed)})`, '/approve', 'POST', () => ({ version: v.version }), 'primary') : null,
          v.status === 'cuts_approved' ? act('Render MP4', '/render', 'POST', null, 'primary', 'Start rendering? This can take a long time for long videos.') : null)) : null,
      ['owner', 'admin'].includes(company.role) && v.status !== 'rendering' ? h('div', { class: 'row' }, act('Delete video and export', '', 'DELETE', null, 'danger', 'Delete this video, its export and the original copy stored in Social Desk? This cannot be undone.')) : null);
  }

  // ---------- Approvals ----------
  async function viewApprovals({ company, main }) {
    add(main, h('h1', {}, 'Approvals'), h('p', { class: 'sub-title' }, 'Everything waiting for a decision. Nothing is sent, posted or published without one.'));
    if (!['owner', 'admin', 'manager'].includes(company.role)) { add(main, notice('info', 'Only managers approve.')); return; }
    const ap = await api(`/api/companies/${company.id}/approvals`);
    add(main, h('h2', {}, 'Website articles to review'), articleTable(company, ap.articles_to_review),
      h('h2', {}, 'Approved but not sent yet'), articleTable(company, ap.articles_approved_not_sent),
      ap.articles_uncertain.length ? [h('h2', {}, 'Unconfirmed — check before retrying'), articleTable(company, ap.articles_uncertain)] : null,
      h('h2', {}, 'Tasks waiting for your approval'), taskTable(company, ap.tasks_awaiting_approval),
      h('h2', {}, 'Emails, posts and listings to review'), draftTable(company, ap.drafts_to_review, true),
      h('h2', {}, 'Approved — waiting for you to send, post or list'), draftTable(company, ap.drafts_approved, true),
      h('h2', {}, 'Video cut lists waiting for approval'), ap.videos_to_approve.length ? h('ul', {}, ap.videos_to_approve.map((v) => h('li', {}, h('a', { href: `#/c/${company.id}/video/item/${v.id}` }, v.name)))) : h('div', { class: 'card empty' }, 'None.'));
  }

  // ---------- Connections ----------
  async function viewConnections({ company, main }) {
    const sites = company.role === 'staff' ? [] : await api(`/api/companies/${company.id}/sites`);
    const gm = ['owner', 'admin', 'manager'].includes(company.role) ? await api(`/api/companies/${company.id}/gmail`).catch(() => ({ connected: false })) : { connected: false };
    add(main, h('h1', {}, 'Connections'), h('p', { class: 'sub-title' }, 'Only your own accounts. Nothing from the seller is connected or shipped.'),
      h('table', {}, h('thead', {}, h('tr', {}, ['Service', 'State', ''].map((x) => h('th', {}, x)))), h('tbody', {},
        h('tr', {}, h('td', {}, 'WordPress websites'), h('td', {}, sites.length ? h('span', { class: 'badge live' }, `${sites.length} connected`) : h('span', { class: 'badge planned' }, 'Not connected')), h('td', {}, h('a', { href: `#/c/${company.id}/website/connect` }, 'Manage'))),
        h('tr', {}, h('td', {}, 'Gmail (Email Desk)'), h('td', {}, gm.connected ? h('span', { class: 'badge live' }, `Connected · ${gm.account}`) : h('span', { class: 'badge planned' }, 'Not connected')), h('td', { class: 'hint' }, 'Approved emails become drafts in your Gmail. Never sent by Social Desk.')),
        ...[['Buffer (Posts & Scheduling)', 'Needs your Buffer access; meanwhile you post by hand'], ['Wix Blog', 'After testing on a real Wix site'], ['Custom CMS bridge', 'After testing on your CMS']].map(([n, when]) =>
          h('tr', {}, h('td', {}, n), h('td', {}, h('span', { class: 'badge planned' }, 'Not available yet')), h('td', { class: 'hint' }, when))))));
    if (['owner', 'admin'].includes(company.role)) add(main, gmailCard(company, gm));
  }

  function gmailCard(company, gm) {
    const out = h('div');
    if (gm.connected) {
      const off = h('button', { class: 'danger' }, 'Disconnect Gmail');
      off.addEventListener('click', busy(off, async () => {
        if (!confirm('Disconnect Gmail? Drafts already in Gmail stay there.')) return;
        try { await api(`/api/companies/${company.id}/gmail`, { method: 'DELETE' }); render(); } catch (e) { out.replaceChildren(notice('error', e.message)); }
      }));
      return h('div', { class: 'card' }, h('h2', {}, 'Gmail'), h('p', {}, `Drafts go to ${gm.account}. Social Desk only creates drafts; you send from Gmail.`), out, h('div', { class: 'row' }, off));
    }
    const f = { account: h('input', { id: 'gm_a', type: 'email', placeholder: 'office@yourcompany.ca' }), client_id: h('input', { id: 'gm_c', placeholder: '….apps.googleusercontent.com' }),
      client_secret: h('input', { id: 'gm_s', type: 'password', autocomplete: 'off' }), refresh_token: h('input', { id: 'gm_r', type: 'password', autocomplete: 'off' }) };
    const save = h('button', { class: 'primary' }, 'Connect Gmail');
    save.addEventListener('click', busy(save, async () => {
      try { await api(`/api/companies/${company.id}/gmail`, { method: 'PUT', body: Object.fromEntries(Object.entries(f).map(([k, el]) => [k, el.value])) }); render(); }
      catch (e) { out.replaceChildren(notice('error', e.message)); }
    }));
    const row = (k, l) => h('div', {}, h('label', { for: f[k].id }, l), f[k]);
    return h('div', { class: 'card' }, h('h2', {}, 'Connect your own Gmail'),
      h('p', { class: 'hint' }, 'Use your own Google Cloud project: an OAuth client and a refresh token with the gmail.compose scope (the README explains the steps). The secret and token are stored encrypted and never shown again. With this, Social Desk can only create drafts; it cannot read or send your mail.'),
      h('div', { class: 'grid2' }, row('account', 'Gmail address'), row('client_id', 'OAuth client ID'), row('client_secret', 'OAuth client secret'), row('refresh_token', 'Refresh token')), out, h('div', { class: 'row' }, save));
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
  // Company profile: only the company name is required. Phone and email are also printed on quotes and invoices.
  function profileCard(company, c, isAdmin) {
    const split = !c.phone && !c.email && c.contact ? { email: c.contact.match(/[^\s@·,;]+@[^\s@·,;]+\.[^\s@·,;]+/)?.[0] ?? '', phone: c.contact.replace(/[^\s@·,;]+@[^\s@·,;]+\.[^\s@·,;]+/, '').replace(/^[\s·,;]+|[\s·,;]+$/g, '') } : {};
    const fs = {};
    const f = (k, l, attrs = {}) => { fs[k] = h('input', { id: `p_${k}`, value: c[k] || split[k] || '', disabled: !isAdmin, type: attrs.type ?? 'text', autocomplete: attrs.ac ?? 'off' }); return h('div', { class: attrs.full ? 'full' : '' }, h('label', { for: `p_${k}` }, l), fs[k]); };
    const out = h('div');
    const save = h('button', { class: 'primary', disabled: !isAdmin }, 'Save company profile');
    save.addEventListener('click', busy(save, async () => {
      try {
        await api(`/api/companies/${company.id}`, { method: 'PUT', body: Object.fromEntries(Object.entries(fs).map(([k, el]) => [k, el.value])) });
        me = await api('/api/me');
        out.replaceChildren(notice('ok', 'Saved.'));
      } catch (e) { out.replaceChildren(notice('error', e.message)); }
    }));
    const logo = h('div', { class: 'profile-logo' }, c.has_logo ? h('img', { src: `/api/companies/${company.id}/logo?${Date.now()}`, alt: 'Company logo' }) : h('span', { class: 'hint' }, 'No logo'));
    let upload = null;
    if (isAdmin) {
      const file = h('input', { type: 'file', accept: 'image/png,image/jpeg', id: 'p_logo' });
      const lo = h('div');
      file.addEventListener('change', async () => {
        const fl = file.files[0]; if (!fl) return;
        if (fl.size > 5_000_000) { lo.replaceChildren(notice('error', 'Use a PNG or JPEG of 5 MB or less.')); return; }
        const b64 = await new Promise((res) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.readAsDataURL(fl); });
        try { await api(`/api/companies/${company.id}/logo`, { method: 'POST', body: { logo_b64: b64 } }); render(); } catch (e) { lo.replaceChildren(notice('error', e.message)); }
      });
      upload = h('div', {}, h('label', { for: 'p_logo' }, 'Logo (PNG or JPEG, up to 5 MB)'), file, lo);
    }
    return h('div', { class: 'card' }, h('h2', {}, 'Company profile'), h('p', { class: 'hint' }, 'Only the company name is required.'),
      h('div', { class: 'row profile-logo-row' }, logo, upload),
      h('div', { class: 'grid2' }, f('legal_name', 'Company name *', { full: true, ac: 'organization' }), f('owner_name', 'Owner', { ac: 'name' }), f('phone', 'Phone', { type: 'tel', ac: 'tel' }),
        f('email', 'Email', { type: 'email', ac: 'email' }), f('address', 'Address', { ac: 'street-address' })),
      out, h('div', { class: 'row' }, save));
  }

  // Quotes & Invoices → Invoice settings: what only quotes and invoices need (tax numbers, terms, numbering).
  async function billingSettings({ company, main }) {
    const isAdmin = ['owner', 'admin'].includes(company.role);
    const c = await api(`/api/companies/${company.id}`);
    const fs = {};
    const f = (k, l, attrs = {}) => { fs[k] = attrs.textarea ? h('textarea', { id: k, value: c[k] ?? '', disabled: !isAdmin }) : h('input', { id: k, value: c[k] ?? '', disabled: !isAdmin }); return h('div', { class: attrs.full ? 'full' : '' }, h('label', { for: k }, l), fs[k]); };
    const pos = h('select', { id: 'logo_position', disabled: !isAdmin }, ['left', 'centre', 'right'].map((p) => h('option', { value: p, selected: c.logo_position === p }, p)));
    const out = h('div');
    const save = h('button', { class: 'primary', disabled: !isAdmin }, 'Save invoice settings');
    save.addEventListener('click', busy(save, async () => {
      try {
        await api(`/api/companies/${company.id}`, { method: 'PUT', body: { ...Object.fromEntries(Object.entries(fs).map(([k, el]) => [k, el.value])), logo_position: pos.value } });
        out.replaceChildren(notice('ok', 'Saved. New documents use these details; issued PDFs are unchanged.'));
      } catch (e) { out.replaceChildren(notice('error', e.message)); }
    }));
    add(main, h('a', { href: `#/c/${company.id}/billing` }, '← Quotes & Invoices'), h('h1', {}, 'Invoice settings'),
      h('p', { class: 'sub-title' }, 'Used only on quotes and invoices. Your company name, address, phone, email and logo come from Settings → Company profile.'),
      h('div', { class: 'card' }, h('div', { class: 'grid2' }, f('gst_hst', 'GST/HST registration (verified) — needed to charge tax'), f('trading_name', 'Trading name (if different)'), f('pst', 'PST registration'), f('qst', 'QST registration'), f('rst', 'RST registration'),
        f('place_of_supply', 'Usual place of supply'), f('default_terms', 'Default terms', { textarea: true }), f('payment_instructions', 'Default payment instructions', { textarea: true }),
        h('div', {}, h('label', { for: 'logo_position' }, 'Logo position on documents'), pos)), out, h('div', { class: 'row' }, save)));
    if (!isAdmin) return;
    const year = h('input', { id: 'sy', value: String(new Date().getFullYear()), inputmode: 'numeric' });
    const kind = h('select', { id: 'sk' }, h('option', { value: 'invoice' }, 'Invoices (INV)'), h('option', { value: 'quote' }, 'Quotes (QT)'));
    const startN = h('input', { id: 'sn', placeholder: 'e.g. 42', inputmode: 'numeric' });
    const so = h('div');
    const setb = h('button', {}, 'Set next number');
    setb.addEventListener('click', busy(setb, async () => { try { await api(`/api/companies/${company.id}/sequences`, { method: 'PUT', body: { kind: kind.value, year: year.value, start: startN.value } }); so.replaceChildren(notice('ok', 'Saved. Numbers already used are skipped automatically.')); } catch (e) { so.replaceChildren(notice('error', e.message)); } }));
    add(main, h('div', { class: 'card' }, h('h2', {}, 'Continue your numbering'), h('p', { class: 'hint' }, 'Moving from another system? Set the next number so your sequence continues.'),
      h('div', { class: 'grid3' }, h('div', {}, h('label', { for: 'sk' }, 'Document type'), kind), h('div', {}, h('label', { for: 'sy' }, 'Year'), year), h('div', {}, h('label', { for: 'sn' }, 'Next number'), startN)), so, setb));
  }

  async function viewSettings({ company, main }) {
    add(main, h('h1', {}, 'Settings'), h('p', { class: 'sub-title' }, company.name));
    const isAdmin = ['owner', 'admin'].includes(company.role);
    const exportCard = company.role === 'owner' ? h('div', { class: 'card' }, h('h2', {}, 'Your data'), h('p', { class: 'hint' }, 'Download every quote, invoice, customer and payment of this company as JSON.'),
      h('a', { href: `/api/companies/${company.id}/export`, download: 'social-desk-export.json' }, 'Export company data')) : null;
    if (!company.licence_active) { add(main, exportCard); return; }
    const c = await api(`/api/companies/${company.id}`);
    add(main, profileCard(company, c, isAdmin));
    if (isAdmin) {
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
    add(main, exportCard);
    if (company.role === 'owner') {
      const nm = h('input', { id: 'nc' });
      const addCo = h('button', {}, 'Add company');
      const ao = h('div');
      addCo.addEventListener('click', busy(addCo, async () => { try { const r = await api('/api/companies', { method: 'POST', body: { legal_name: nm.value } }); me = await api('/api/me'); go(r.id, 'settings'); } catch (e) { ao.replaceChildren(notice('error', e.message)); } }));
      add(main, h('div', { class: 'card' }, h('h2', {}, 'Another business'), h('p', { class: 'hint' }, 'Each company keeps separate customers, numbering, documents and people.'),
        h('label', { for: 'nc' }, 'Company name'), nm, ao, h('div', { class: 'row' }, addCo)));
    }
  }

  // ---------- Planned modules: honest placeholders, no mock features ----------
  const PLANNED = {
    email: ['Email Desk', 'Customer-owned Gmail connection, search and approved sending arrive in Phase 3.'],
    posts: ['Posts & Scheduling', 'Campaign drafts and Buffer scheduling with per-channel status arrive in Phase 3.'],
    marketplace: ['Marketplace', 'Listing drafts and buyer reply templates arrive in Phase 3. No automatic posting.'],
    video: ['Video Editing', 'Upload, cut-list review and background rendering arrive in Phase 3.'],
  };
  async function viewPlanned({ r, main }) {
    const [title, text] = PLANNED[r.module] ?? ['Not found', 'This page does not exist.'];
    add(main, h('h1', {}, title, ' ', h('span', { class: 'badge planned' }, 'Not available yet')), h('div', { class: 'card' }, h('p', {}, text)));
  }

  start().catch((e) => $app.replaceChildren(h('main', {}, notice('error', e.message))));
})();
