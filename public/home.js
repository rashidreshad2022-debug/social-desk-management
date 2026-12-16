'use strict';
// Social Desk Management — Home page and app header, shared by both editions.
// The same file ships in the web edition (public/home.js) and the Claude edition (app/home.js);
// `npm run build` copies it from shared/. Each edition hands over its own live records in one
// common shape (see README "Home page data"), so the overview, the seven tool cards and the
// reports always count the same records the sections themselves show. Nothing here sends,
// posts or approves anything: every button opens the section where a person decides.
(() => {
  const MODULES = [
    { key: 'billing', name: 'Quotes & Invoices', desc: 'Create quotes, issue invoices and record payments.', tint: '#F4EEFF', ink: '#7C3AED', icon: 'M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6' },
    { key: 'team', name: 'Team Work Center', desc: 'Assign tasks, set deadlines and follow your team.', tint: '#FDECF3', ink: '#BE185D', icon: 'M17 20v-1a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v1M10 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM21 20v-1a4 4 0 0 0-3-3.9M16 5.1a3 3 0 0 1 0 5.8' },
    { key: 'website', name: 'Website Content', desc: 'Write, approve and publish website articles.', tint: '#E6F4FA', ink: '#0369A1', icon: 'M3 5h18v14H3zM3 9h18M7 7h.01M10 7h.01' },
    { key: 'email', name: 'Email Desk', desc: 'Draft client emails and send them after approval.', tint: '#EEF0FF', ink: '#4F46E5', icon: 'M3 5h18v14H3zM3 6l9 7 9-7' },
    { key: 'posts', name: 'Posts & Scheduling', desc: 'Plan, approve and schedule social posts.', tint: '#E8F7EE', ink: '#15803D', icon: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7v5l3 2' },
    { key: 'marketplace', name: 'Marketplace', desc: 'Prepare listings and keep track of what sold.', tint: '#FEF6DC', ink: '#A16207', icon: 'M4 9l2-5h12l2 5M4 9v11h16V9M4 9h16M9 20v-6h6v6' },
    { key: 'video', name: 'Video Editing', desc: 'Track every video from raw footage to final cut.', tint: '#FFF1E6', ink: '#C2410C', icon: 'M3 6h12v12H3zM15 10l6-3v10l-6-3' },
  ];
  const BY_KEY = Object.fromEntries(MODULES.map((m) => [m.key, m]));
  const OPEN = ['draft', 'open', 'review', 'approved'];
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const ICON = {
    search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4',
    bell: 'M6 8a6 6 0 0 1 12 0c0 7 3 8 3 8H3s3-1 3-8M10 20a2 2 0 0 0 4 0',
    gear: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1',
    home: 'M3 11l9-7 9 7v9h-6v-6H9v6H3z',
    tools: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
    check: 'M9 11l3 3 8-8M20 12v7H4V5h11',
    chart: 'M4 20V10M10 20V4M16 20v-7M22 20H2',
  };
  // Remembered for this page view only: which period the person is looking at.
  const view = { period: 'month', year: new Date().getFullYear(), chart: 'all', scrollTo: null };

  // ---------- helpers ----------
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'class') el.className = v;
      else if (k === 'value') el.value = v;
      else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat(3)) if (kid != null && kid !== false) el.append(kid instanceof Node ? kid : String(kid));
    return el;
  }
  const SVGNS = 'http://www.w3.org/2000/svg';
  function icon(d, size = 18) {
    const s = document.createElementNS(SVGNS, 'svg');
    for (const [k, v] of Object.entries({ width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' })) s.setAttribute(k, v);
    const p = document.createElementNS(SVGNS, 'path'); p.setAttribute('d', d); s.append(p);
    return s;
  }
  const fmt = (n) => Number(n).toLocaleString('en-CA');
  const money = (c) => (c < 0 ? '-' : '') + '$' + (Math.abs(c) / 100).toLocaleString('en-CA', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  // Dates arrive as full ISO times or as plain YYYY-MM-DD (read as local noon, so the day never shifts).
  const when = (s) => { if (!s) return null; const t = /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(`${s}T12:00`) : new Date(s); return Number.isNaN(+t) ? null : t; };
  const ymd = (d) => d.toLocaleDateString('en-CA');
  const initial = (s) => (String(s || '?').trim()[0] || '?').toUpperCase();
  const isOverdue = (it, now = new Date()) => !!it.due && OPEN.includes(it.state) && (it.module === 'team' || (it.module === 'billing' && it.kind === 'invoice')) && it.due < ymd(now);

  // ---------- periods and reports (pure: also used by the tests) ----------
  function startOfWeek(d) { const x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; }
  function addDays(d, n) { const x = new Date(d); x.setDate(x.getDate() + n); return x; }
  function range(period, year, now = new Date()) {
    if (period === 'week') { const s = startOfWeek(now); return { from: s, to: addDays(s, 7), prevFrom: addDays(s, -7), label: 'This week', vs: 'last week' }; }
    if (period === 'month') { const s = new Date(now.getFullYear(), now.getMonth(), 1); return { from: s, to: new Date(now.getFullYear(), now.getMonth() + 1, 1), prevFrom: new Date(now.getFullYear(), now.getMonth() - 1, 1), label: 'This month', vs: 'last month' }; }
    if (period === 'year') { const s = new Date(year, 0, 1); return { from: s, to: new Date(year + 1, 0, 1), prevFrom: new Date(year - 1, 0, 1), label: String(year), vs: String(year - 1) }; }
    return { from: null, to: null, prevFrom: null, label: 'All years', vs: null };
  }
  const inRange = (d, from, to) => !!d && (!from || d >= from) && (!to || d < to);
  function firstYear(items, now = new Date()) {
    let y = now.getFullYear();
    for (const it of items) { const d = when(it.created); if (d && d.getFullYear() < y) y = d.getFullYear(); }
    return y;
  }
  function count(items, module, test) { return items.filter((it) => (!module || it.module === module) && test(it)).length; }

  function report(model, period, year, now = new Date()) {
    const items = model.items || [];
    const r = range(period, year, now);
    const done = (it, from, to) => it.state === 'done' && inRange(when(it.done), from, to);
    const kpi = (module, label) => {
      const cur = count(items, module, (it) => done(it, r.from, r.to));
      let trend = `Since ${firstYear(items, now)}`;
      let tone = 'flat';
      if (r.prevFrom) {
        const prev = count(items, module, (it) => done(it, r.prevFrom, r.from));
        const diff = cur - prev;
        trend = diff === 0 ? `Same as ${r.vs}` : `${diff > 0 ? '▲' : '▼'} ${Math.abs(diff)} ${diff > 0 ? 'more' : 'fewer'} than ${r.vs}`;
        tone = diff > 0 ? 'up' : diff < 0 ? 'down' : 'flat';
      }
      return { label, value: fmt(cur), trend, tone };
    };
    const overdueNow = count(items, 'team', (it) => isOverdue(it, now));
    const kpis = [kpi('team', 'Tasks completed'), kpi('video', 'Videos produced'), kpi('posts', 'Posts published'),
      { label: 'Overdue tasks', value: fmt(overdueNow), trend: overdueNow ? '▼ needs attention' : 'Nothing overdue', tone: overdueNow ? 'down' : 'up' }];

    // Per-module report for the chosen period, for all seven sections.
    const live = !r.to || (now >= r.from && now < r.to);
    const rows = MODULES.map((m) => {
      const mine = items.filter((it) => it.module === m.key);
      const row = {
        key: m.key, name: m.name,
        created: mine.filter((it) => inRange(when(it.created), r.from, r.to)).length,
        completed: mine.filter((it) => done(it, r.from, r.to)).length,
        review: mine.filter((it) => it.state === 'review').length,
        open: mine.filter((it) => OPEN.includes(it.state)).length,
        overdue: mine.filter((it) => isOverdue(it, now)).length,
      };
      if (m.key === 'billing') {
        row.paid_cents = mine.filter((it) => it.kind === 'invoice').reduce((a, it) => a + (it.payments || []).filter((p) => inRange(when(p.on), r.from, r.to)).reduce((x, p) => x + p.cents, 0), 0);
        row.outstanding_cents = mine.filter((it) => it.kind === 'invoice' && it.state === 'open').reduce((a, it) => a + (it.balance ?? 0), 0);
      }
      return row;
    });

    // Task status: finished in the period; open and overdue are "now", so only for a period that includes today.
    const status = {
      completed: count(items, 'team', (it) => done(it, r.from, r.to)),
      progress: live ? count(items, 'team', (it) => OPEN.includes(it.state) && !isOverdue(it, now)) : 0,
      overdue: live ? overdueNow : 0,
    };
    return { range: r, kpis, rows, status, chart: chartSeries(items, period, year, view.chart, now) };
  }

  // Bars of completed work: 8 weeks, 12 months, the months of one year, or one bar per year.
  function chartSeries(items, period, year, module, now = new Date()) {
    const pick = (it) => it.state === 'done' && (module === 'all' || it.module === module);
    const doneDates = items.filter(pick).map((it) => when(it.done)).filter(Boolean);
    const bucket = (from, to) => doneDates.filter((d) => d >= from && d < to).length;
    let bars = [];
    let sub = '';
    if (period === 'week') {
      const s = startOfWeek(now);
      for (let i = 7; i >= 0; i--) { const f = addDays(s, -7 * i); bars.push({ v: bucket(f, addDays(f, 7)), w: `${MON[f.getMonth()]} ${f.getDate()}` }); }
      sub = 'Per week, last 8 weeks';
    } else if (period === 'month') {
      for (let i = 11; i >= 0; i--) { const f = new Date(now.getFullYear(), now.getMonth() - i, 1); bars.push({ v: bucket(f, new Date(f.getFullYear(), f.getMonth() + 1, 1)), w: MON[f.getMonth()] }); }
      sub = 'Per month, last 12 months';
    } else if (period === 'year') {
      for (let m = 0; m < 12; m++) bars.push({ v: bucket(new Date(year, m, 1), new Date(year, m + 1, 1)), w: MON[m] });
      sub = `Per month, ${year}`;
    } else {
      const y0 = firstYear(items, now);
      for (let y = y0; y <= now.getFullYear(); y++) bars.push({ v: bucket(new Date(y, 0, 1), new Date(y + 1, 0, 1)), w: `'${String(y).slice(2)}` });
      sub = `Per year, ${y0}–${now.getFullYear()}`;
    }
    return { bars, sub };
  }

  // ---------- activity wording (both editions log "thing.verb") ----------
  const NOUN = { task: ['Task', 'team'], quote: ['Quote', 'billing'], invoice: ['Invoice', 'billing'], document: ['Document', 'billing'], article: ['Website article', 'website'],
    website: ['Website', 'website'], email: ['Email', 'email'], gmail: ['Gmail', 'email'], post: ['Post', 'posts'], listing: ['Listing', 'marketplace'], video: ['Video', 'video'],
    settings: ['Company details', null], company: ['Company', null], member: ['Team member', null], invitation: ['Invitation', null], licence: ['Licence', null],
    data: ['Company data', null], sequence: ['Numbering', 'billing'], ai: ['AI draft', null], login: ['Sign-in', null], workspace: ['Workspace', null], feedback: ['Client feedback', null] };
  const VERB = { create: 'created', update: 'updated', edit: 'edited', review: 'sent for review', ready_for_review: 'sent for review', submit: 'sent for approval',
    approve: 'approved', done: 'recorded as done by hand', done_by_hand: 'recorded as published by hand', cancel: 'cancelled', issue: 'issued', sent: 'marked as sent',
    accepted: 'marked accepted', paid: 'marked paid', void: 'voided', payment: 'payment recorded', payment_recorded: 'payment recorded', from_quote: 'created from a quote',
    start: 'started', return: 'returned with changes', file: 'file attached', unfile: 'file removed from one list', link: 'link added', gmail_draft: 'draft created in Gmail', plan: '7-day plan saved', sold: 'marked sold',
    upload: 'uploaded', cuts: 'cut list saved', approve_cuts: 'cut list approved', render: 'render started', delete: 'deleted', connect: 'connected',
    disconnect: 'disconnected', export: 'exported', logo: 'logo updated', activate: 'activated', add: 'added', role: 'role changed', set: 'updated',
    draft: 'drafted', accept: 'accepted', revoke: 'revoked', download: 'downloaded', assigned: 'assigned',
    customer_accepted: 'accepted by the customer', customer_declined: 'declined by the customer', customer_confirmed: 'confirmed by the customer', customer_rejected: 'rejected by the customer', partial: 'reported partly done', failed: 'reported as could not be done', viewed: 'opened by the person', message: 'comment added', customer_viewed: 'opened by the customer', link: 'customer link created' };
  function describe(action, title) {
    const [noun, ...rest] = String(action || '').split('.');
    const verb = rest.join('_');
    const n = NOUN[noun]?.[0] ?? (noun ? noun[0].toUpperCase() + noun.slice(1) : 'Change');
    const v = VERB[verb] ?? (verb ? verb.replace(/_/g, ' ') : 'recorded');
    return { text: `${n} ${v}${title ? ` — ${title}` : ''}`, module: NOUN[noun]?.[1] ?? null };
  }
  const DOT = { billing: '#7C3AED', team: '#4F46E5', website: '#0369A1', email: '#6366F1', posts: '#16A34A', marketplace: '#CA8A04', video: '#F97316' };
  function ago(d, now = new Date()) {
    if (!d) return '';
    const t = d.toLocaleTimeString('en-CA', { hour: '2-digit', minute: '2-digit' });
    if (ymd(d) === ymd(now)) return `Today, ${t}`;
    if (ymd(d) === ymd(addDays(now, -1))) return `Yesterday, ${t}`;
    return `${d.getDate()} ${MON[d.getMonth()]}${d.getFullYear() !== now.getFullYear() ? ` ${d.getFullYear()}` : ''}, ${t}`;
  }

  // ---------- header and mobile tab bar (every page) ----------
  function goHomeAt(ctx, section) {
    if (ctx.current === 'home') { document.getElementById(`sd-${section}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); return; }
    view.scrollTo = section;
    ctx.go(ctx.routes.home);
  }
  function searchBox(ctx, compact) {
    const results = h('div', { class: 'sd-results', role: 'listbox', hidden: true });
    const input = h('input', { type: 'search', placeholder: 'Search tasks, clients, videos…', 'aria-label': 'Search all sections', autocomplete: 'off' });
    let hits = [];
    const close = () => { results.hidden = true; };
    const draw = async () => {
      const q = input.value.trim().toLowerCase();
      if (q.length < 2) { close(); return; }
      const items = (await ctx.searchItems?.().catch(() => [])) ?? [];
      hits = items.filter((it) => `${it.title} ${it.detail ?? ''}`.toLowerCase().includes(q)).slice(0, 8);
      results.replaceChildren(...(hits.length ? hits.map((it) => h('a', { href: it.link, role: 'option', onclick: close },
        h('span', { class: 'sd-dot', style: { background: DOT[it.module] } }), h('span', { class: 'sd-grow' }, it.title), h('span', { class: 'sd-muted' }, BY_KEY[it.module]?.name ?? ''))) : [h('div', { class: 'sd-muted sd-pad' }, 'Nothing found.')]));
      results.hidden = false;
    };
    input.addEventListener('input', draw);
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && hits[0]) { close(); ctx.go(hits[0].link.replace(/^#/, '')); } if (e.key === 'Escape') close(); });
    input.addEventListener('blur', () => setTimeout(close, 200));
    return h('div', { class: `sd-search${compact ? ' compact' : ''}` }, h('label', {}, icon(ICON.search, 16), input), results);
  }
  function header(ctx) {
    const m = ctx.model || {};
    const co = m.company || {};
    const logo = co.logo ? h('img', { src: co.logo, alt: '' }) : initial(co.name);
    const nav = [['home', 'Home'], ['tools', 'Workspace'], ['reports', 'Reports'], ['feedback', 'Feedback'], ['settings', 'Settings']];
    const bellN = ctx.bellCount ?? null;
    const mobileSearch = searchBox(ctx, true);
    mobileSearch.classList.add('sd-only-mobile');
    mobileSearch.hidden = true;
    return h('header', { class: 'sd-header' },
      h('div', { class: 'sd-header-row' },
        h('a', { class: 'sd-brand', href: `#${ctx.routes.home}` }, h('span', { class: 'sd-logo' }, logo), h('span', { class: 'sd-brand-text' }, h('strong', {}, co.name || 'Your company'), h('span', {}, 'Social Desk'))),
        h('nav', { class: 'sd-topnav', 'aria-label': 'Home sections' }, nav.map(([k, l]) => h('button', { type: 'button', 'aria-current': ctx.current === 'home' && k === 'home' ? 'page' : null, onclick: () => (k === 'home' ? (ctx.current === 'home' ? window.scrollTo({ top: 0, behavior: 'smooth' }) : ctx.go(ctx.routes.home)) : goHomeAt(ctx, k)) }, l))),
        h('div', { class: 'sd-tools' },
          searchBox(ctx, false),
          h('button', { type: 'button', class: 'sd-icon-btn sd-only-mobile', 'aria-label': 'Search', onclick: () => { mobileSearch.hidden = !mobileSearch.hidden; mobileSearch.querySelector('input')?.focus(); } }, icon(ICON.search)),
          h('button', { type: 'button', class: 'sd-icon-btn', 'aria-label': bellN ? `${bellN} waiting for you` : 'Nothing waiting', title: bellN ? `${bellN} waiting for approval` : 'Nothing waiting', onclick: () => ctx.go(ctx.routes.approvals) },
            icon(ICON.bell), bellN ? h('span', { class: 'sd-bell-n' }, bellN > 99 ? '99+' : String(bellN)) : null),
          h('a', { class: 'sd-icon-btn sd-hide-mobile', href: `#${ctx.routes.settings}`, 'aria-label': 'Settings' }, icon(ICON.gear)),
          h('span', { class: 'sd-avatar sd-hide-mobile', title: `${m.user?.name ?? ''} · ${m.user?.role ?? ''}` }, initial(m.user?.name)))),
      mobileSearch);
  }
  function tabbar(ctx) {
    const tabs = [['home', 'Home', ICON.home, () => ctx.go(ctx.routes.home)], ['tools', 'Tools', ICON.tools, () => ctx.openMenu()],
      ['approvals', ctx.staff ? 'Tasks' : 'Approvals', ICON.check, () => ctx.go(ctx.staff ? ctx.routes.module('team') : ctx.routes.approvals)],
      ['reports', 'Reports', ICON.chart, () => goHomeAt(ctx, 'reports')], ['settings', 'Settings', ICON.gear, () => ctx.go(ctx.routes.settings)]];
    return h('nav', { class: 'sd-tabbar', 'aria-label': 'Main' }, tabs.map(([k, l, ic, fn]) => h('button', { type: 'button', 'aria-current': ctx.current === k ? 'page' : null, onclick: fn }, icon(ic, 22), l)));
  }

  // ---------- Home ----------
  function seg(list, value, onPick) {
    return h('div', { class: 'sd-seg', role: 'group', 'aria-label': 'Report period' }, list.map(([id, label]) => h('button', { type: 'button', 'aria-pressed': String(id === value), onclick: () => onPick(id) }, label)));
  }
  function card(title, right, ...kids) { return h('div', { class: 'sd-card' }, h('div', { class: 'sd-card-head' }, h('h2', {}, title), right), ...kids); }

  function render(main, ctx) {
    const m = ctx.model;
    const now = new Date();
    const items = m.items || [];
    const visible = MODULES.filter((x) => !ctx.modules || ctx.modules.includes(x.key));
    const rerender = () => { const y = window.scrollY; main.replaceChildren(); render(main, ctx); window.scrollTo(0, y); };
    const setPeriod = (p) => { view.period = p; rerender(); };
    const R = report(m, view.period, view.year, now);
    const co = m.company || {};
    const root = h('div', { class: 'sd-home' });

    // Welcome
    root.append(h('section', { class: 'sd-hero' },
      h('div', { class: 'sd-hero-left' }, h('span', { class: 'sd-logo-lg' }, co.logo ? h('img', { src: co.logo, alt: `${co.name ?? ''} logo` }) : initial(co.name)),
        h('div', {}, h('p', { class: 'sd-date' }, now.toLocaleDateString('en-CA', { weekday: 'long', day: 'numeric', month: 'long' })),
          h('h1', {}, `Welcome back, ${co.name || m.user?.name || 'there'}`),
          h('p', { class: 'sd-lead' }, ctx.loading ? 'Loading your records…' : 'Here is everything happening on your social desk today.'))),
      h('div', { class: 'sd-hero-actions' },
        ctx.canManage ? h('button', { type: 'button', class: 'sd-btn', onclick: () => ctx.go(ctx.routes.newVideo) }, '+ New video') : null,
        ctx.canManage ? h('button', { type: 'button', class: 'sd-btn primary', onclick: () => ctx.go(ctx.routes.newTask) }, '+ New task') : null)));
    // On phones the header menu is replaced by the bottom tabs; these keep every header section one tap away.
    root.append(h('nav', { class: 'sd-jump', 'aria-label': 'Home sections' }, [['tools', 'Workspace'], ['reports', 'Reports'], ['feedback', 'Feedback']].map(([k, l]) =>
      h('button', { type: 'button', onclick: () => goHomeAt(ctx, k) }, l))));
    if (ctx.commandBox) root.append(h('section', { class: 'sd-card sd-command' }, ctx.commandBox));

    // Overview
    const years = []; for (let y = now.getFullYear(); y >= firstYear(items, now); y--) years.push(y);
    const yearSel = h('select', { 'aria-label': 'Choose year', onchange: (e) => { view.year = Number(e.target.value); view.period = 'year'; rerender(); } }, years.map((y) => h('option', { value: String(y), selected: view.period === 'year' && y === view.year }, String(y))));
    if (view.period !== 'year') yearSel.value = '';
    const dl = h('button', { type: 'button', class: 'sd-btn' }, 'Download report');
    dl.addEventListener('click', async () => { dl.disabled = true; try { await ctx.download(`social-desk-report-${R.range.label.toLowerCase().replace(/\s+/g, '-')}.csv`, new Blob([csv(m, R)], { type: 'text/csv' })); } finally { dl.disabled = false; } });
    root.append(h('div', { class: 'sd-section-head' }, h('h2', {}, `Overview · ${R.range.label}`),
      h('div', { class: 'sd-row' }, h('div', { class: 'sd-seg', role: 'group', 'aria-label': 'Report period' },
        [['week', 'This week'], ['month', 'This month']].map(([id, l]) => h('button', { type: 'button', 'aria-pressed': String(view.period === id), onclick: () => setPeriod(id) }, l)),
        h('label', { class: 'sd-year', 'aria-pressed': String(view.period === 'year') }, 'Year', yearSel),
        h('button', { type: 'button', 'aria-pressed': String(view.period === 'all'), onclick: () => setPeriod('all') }, 'All')), dl)),
    h('section', { class: 'sd-kpis', 'aria-label': 'Overview' }, R.kpis.map((k) => h('div', { class: 'sd-kpi' }, h('span', { class: 'sd-kpi-l' }, k.label), h('span', { class: 'sd-kpi-v' }, k.value), h('span', { class: `sd-kpi-t ${k.tone}` }, k.trend)))));

    // The seven tools
    const badge = (key) => {
      const mine = items.filter((it) => it.module === key);
      const open = mine.filter((it) => OPEN.includes(it.state)).length;
      if (key === 'billing') { const unpaid = mine.filter((it) => it.kind === 'invoice' && it.state === 'open').length; return unpaid ? `${unpaid} unpaid` : `${open} open`; }
      if (key === 'team') return `${open} open`;
      if (key === 'email') return `${open} in progress`;
      if (key === 'posts') { const q = mine.filter((it) => it.state === 'approved').length; return q ? `${q} ready to post` : `${open} in progress`; }
      if (key === 'marketplace') { const listed = mine.filter((it) => it.state === 'done' && !it.sold).length; return listed ? `${listed} listed` : `${open} in progress`; }
      return `${open} in progress`;
    };
    root.append(h('section', { id: 'sd-tools', class: 'sd-block' },
      h('div', { class: 'sd-section-head' }, h('h2', {}, 'Your workspace'), h('span', { class: 'sd-muted' }, `${visible.length} ${visible.length === 1 ? 'tool' : 'tools'} · click a card to open it`)),
      h('div', { class: 'sd-tools-grid' }, visible.map((x) => h('a', { class: 'sd-tool', href: `#${ctx.routes.module(x.key)}` },
        h('div', { class: 'sd-tool-top' }, h('span', { class: 'sd-tool-icon', style: { background: x.tint, color: x.ink } }, icon(x.icon, 22)), h('span', { class: 'sd-pill' }, badge(x.key))),
        h('div', {}, h('div', { class: 'sd-tool-name' }, x.name), h('div', { class: 'sd-tool-desc' }, x.desc)),
        h('span', { class: 'sd-open' }, 'Open →'))))));
    if (ctx.extra) root.append(ctx.extra);

    // Settings & connections
    const approvals = m.approvals || [];
    const profile = h('div', { class: 'sd-card' }, h('h3', {}, 'Company profile'),
      h('div', { class: 'sd-row' }, h('span', { class: 'sd-logo-md' }, co.logo ? h('img', { src: co.logo, alt: 'Company logo' }) : 'Logo'),
        h('div', { class: 'sd-col' }, ctx.uploadLogo ? logoPicker(ctx) : null, h('span', { class: 'sd-muted sd-small' }, ctx.logoHint ?? ''))),
      h('dl', { class: 'sd-facts' }, [['Company name', co.name], ['Owner', co.owner], ['Phone', co.phone], ['Email', co.email], ['Address', co.address]].map(([l, v]) => [h('dt', {}, l), h('dd', {}, v || '—')])),
      h('a', { class: 'sd-btn primary sd-block-btn', href: `#${ctx.routes.settings}` }, 'Edit company profile'));
    const conns = h('div', { class: 'sd-card' }, h('div', { class: 'sd-card-head' }, h('h3', {}, 'Connections'), h('a', { href: `#${ctx.routes.connections}`, class: 'sd-link' }, 'All connections')),
      (m.connectors || []).map((c) => h('div', { class: 'sd-conn' }, h('span', { class: `sd-conn-i ${c.tone}` }, c.i),
        h('div', { class: 'sd-grow' }, h('div', { class: 'sd-strong' }, c.name), h('div', { class: `sd-small sd-tone-${c.tone}` }, c.status)),
        c.link ? h('a', { class: `sd-btn sm${c.tone === 'off' ? ' outline' : ''}`, href: c.link }, c.action || 'Manage') : null)));
    const waiting = ctx.staff ? null : h('div', { class: 'sd-card' }, h('div', { class: 'sd-card-head' }, h('h3', {}, 'Waiting for approval'), h('span', { class: 'sd-pill warn' }, `${approvals.length} pending`)),
      approvals.length ? approvals.slice(0, 3).map((a) => h('div', { class: 'sd-approval' }, h('div', {}, h('div', { class: 'sd-strong' }, a.title), h('div', { class: 'sd-muted sd-small' }, a.meta)),
        h('a', { class: 'sd-btn sm green', href: a.link }, 'Review & decide'))) : h('p', { class: 'sd-muted sd-small' }, 'Nothing is waiting. New drafts, tasks and cut lists appear here when they need a decision.'),
      approvals.length > 3 ? h('a', { class: 'sd-link', href: `#${ctx.routes.approvals}` }, `View all ${approvals.length}`) : null);
    const quick = h('div', { class: 'sd-card sd-quick' }, (ctx.quick || []).map(([l, href]) => h('a', { href: `#${href}` }, l, h('span', { class: 'sd-muted' }, '›'))));
    root.append(h('section', { id: 'sd-settings', class: 'sd-block' },
      h('div', { class: 'sd-section-head' }, h('h2', {}, 'Settings & connections'), h('span', { class: 'sd-muted' }, 'Your company, accounts and approvals')),
      h('div', { class: 'sd-flex' }, h('div', { class: 'sd-f1' }, profile), h('div', { class: 'sd-f13' }, conns), h('div', { class: 'sd-f13 sd-stack' }, waiting, quick))));

    // Reports: chart + recent activity
    const chartSel = h('select', { 'aria-label': 'Which work to chart', onchange: (e) => { view.chart = e.target.value; rerender(); } },
      h('option', { value: 'all' }, 'All completed work'), visible.map((x) => h('option', { value: x.key, selected: view.chart === x.key }, x.name)));
    const mx = Math.max(1, ...R.chart.bars.map((b) => b.v));
    const chartTitle = view.chart === 'all' ? 'Completed work' : `${BY_KEY[view.chart]?.name ?? ''} — completed`;
    const chartPeriod = view.period === 'year' ? 'year' : view.period;
    const chart = h('div', { class: 'sd-card sd-f3' },
      h('div', { class: 'sd-card-head wrap' }, h('div', {}, h('h2', {}, chartTitle), h('p', { class: 'sd-muted sd-small' }, R.chart.sub)),
        h('div', { class: 'sd-row' }, chartSel, seg([['week', 'Weekly'], ['month', 'Monthly'], ['all', 'Yearly']], chartPeriod === 'year' ? null : chartPeriod, setPeriod))),
      h('div', { class: 'sd-bars', role: 'img', 'aria-label': `${chartTitle}: ${R.chart.bars.map((b) => `${b.w} ${b.v}`).join(', ')}` },
        R.chart.bars.map((b, i) => h('div', { class: 'sd-bar' }, h('span', { class: 'sd-bar-v' }, String(b.v)), h('div', { class: `sd-bar-fill${i === R.chart.bars.length - 1 ? ' last' : ''}`, style: { height: `${Math.round(b.v / mx * 140)}px` } })))),
      h('div', { class: 'sd-bar-labels' }, R.chart.bars.map((b) => h('span', {}, b.w))));
    const byId = Object.fromEntries(items.map((it) => [it.id, it]));
    const acts = (m.activity || []).slice(0, 6).map((a) => {
      const d = describe(a.action, byId[a.target]?.title);
      return h('div', { class: 'sd-act' }, h('span', { class: 'sd-dot', style: { background: DOT[d.module ?? byId[a.target]?.module] ?? '#9CA3AF' } }),
        h('div', { class: 'sd-grow' }, h('div', { class: 'sd-act-t' }, byId[a.target] ? h('a', { href: byId[a.target].link }, d.text) : d.text), h('div', { class: 'sd-muted sd-small' }, `${ago(when(a.at), now)} · ${a.who || 'Someone'}`)));
    });
    const activity = h('div', { class: 'sd-card sd-f2' }, h('div', { class: 'sd-card-head' }, h('h2', {}, 'Recent activity'), ctx.routes.activity ? h('a', { class: 'sd-link', href: `#${ctx.routes.activity}` }, 'View all') : null),
      acts.length ? acts : h('p', { class: 'sd-muted sd-small' }, 'No activity yet.'));
    root.append(h('section', { id: 'sd-reports', class: 'sd-flex sd-block' }, chart, activity));

    // Report by section (all seven)
    const tbl = h('table', { class: 'sd-table' }, h('thead', {}, h('tr', {}, ['Section', 'New', 'Completed', 'Waiting for approval', 'Open now', 'Overdue'].map((x, i) => h('th', { class: i ? 'num' : null }, x)))),
      h('tbody', {}, R.rows.filter((r) => visible.some((x) => x.key === r.key)).map((r) => h('tr', {},
        h('td', {}, h('a', { href: `#${ctx.routes.module(r.key)}` }, r.name)), h('td', { class: 'num' }, fmt(r.created)), h('td', { class: 'num' }, fmt(r.completed)),
        h('td', { class: 'num' }, fmt(r.review)), h('td', { class: 'num' }, fmt(r.open)), h('td', { class: `num${r.overdue ? ' sd-bad' : ''}` }, fmt(r.overdue))))));
    const bill = R.rows.find((r) => r.key === 'billing');
    root.append(card(`Report by section · ${R.range.label}`, h('span', { class: 'sd-muted sd-small' }, 'New and Completed are for the period; the rest is now'),
      h('div', { class: 'sd-scroll' }, tbl),
      visible.some((x) => x.key === 'billing') ? h('p', { class: 'sd-muted sd-small' }, `Payments recorded in this period: ${money(bill.paid_cents)} · Outstanding on issued invoices now: ${money(bill.outstanding_cents)}`) : null));

    // Task status + client feedback
    const st = R.status;
    const tot = st.completed + st.progress + st.overdue;
    const pct = (n) => (tot ? `${(n / tot * 100).toFixed(1)}%` : '0%');
    const status = h('div', { class: 'sd-card sd-f2' }, h('h2', {}, `Task status · ${R.range.label}`),
      h('div', { class: 'sd-stackbar' }, tot ? [h('div', { style: { width: pct(st.completed), background: '#4F46E5' } }), h('div', { style: { width: pct(st.progress), background: '#F59E0B' } }), h('div', { style: { width: pct(st.overdue), background: '#E5484D' } })] : h('div', { style: { width: '100%', background: '#E9EAF2' } })),
      [['Completed', st.completed, '#4F46E5'], ['In progress', st.progress, '#F59E0B'], ['Overdue', st.overdue, '#E5484D']].map(([l, n, c]) => h('div', { class: 'sd-status-row' }, h('span', { class: 'sd-row' }, h('span', { class: 'sd-sq', style: { background: c } }), l), h('strong', {}, fmt(n)))));
    root.append(h('section', { class: 'sd-flex sd-block' }, status, feedbackCard(ctx)));
    root.append(h('p', { class: 'sd-foot' }, 'Every number on this page is counted from the records in your workspace and updates as you work.'));

    main.append(root);
    if (view.scrollTo) { const s = view.scrollTo; view.scrollTo = null; setTimeout(() => document.getElementById(`sd-${s}`)?.scrollIntoView({ block: 'start' }), 30); }
  }

  function logoPicker(ctx) {
    const file = h('input', { type: 'file', accept: 'image/png', class: 'sd-file', id: 'sd-logo-file' });
    const btn = h('label', { class: 'sd-btn', for: 'sd-logo-file' }, 'Upload logo');
    const msg = h('span', { class: 'sd-small', role: 'status' });
    file.addEventListener('change', async () => {
      const f = file.files[0]; if (!f) return;
      msg.textContent = 'Saving…';
      try { await ctx.uploadLogo(f); msg.textContent = 'Logo saved.'; } catch (e) { msg.textContent = e.message || 'The logo could not be saved.'; }
    });
    return h('div', { class: 'sd-col' }, file, btn, msg);
  }

  function feedbackCard(ctx) {
    const list = ctx.model.feedback || [];
    const avg = list.length ? (list.reduce((a, f) => a + f.stars, 0) / list.length).toFixed(1) : null;
    const stars = (n) => '★★★★★'.slice(0, n) + '☆☆☆☆☆'.slice(0, 5 - n);
    const body = h('div', { class: 'sd-col' });
    const draw = () => body.replaceChildren(...(list.length ? list.slice(0, 4).map((f) => h('div', { class: 'sd-fb' }, h('span', { class: 'sd-fb-i' }, initial(f.client)),
      h('div', { class: 'sd-grow' }, h('div', { class: 'sd-row sd-between' }, h('span', { class: 'sd-strong' }, f.client), h('span', { class: 'sd-stars', 'aria-label': `${f.stars} out of 5` }, stars(f.stars))),
        f.text ? h('p', { class: 'sd-small' }, f.text) : null, h('div', { class: 'sd-muted sd-small' }, ago(when(f.at)))))) : [h('p', { class: 'sd-muted sd-small' }, 'No client feedback recorded yet. When a client tells you what they think, record it here.')]));
    draw();
    let form = null;
    if (ctx.canManage && ctx.saveFeedback) {
      const client = h('input', { id: 'sd-fb-client', placeholder: 'Client name' });
      const rating = h('select', { id: 'sd-fb-stars', 'aria-label': 'Rating' }, [5, 4, 3, 2, 1].map((n) => h('option', { value: String(n) }, `${n} ★`)));
      const text = h('textarea', { id: 'sd-fb-text', placeholder: 'What did they say? Type or speak' });
      const msg = h('div', { class: 'sd-small', role: 'status' });
      const save = h('button', { type: 'button', class: 'sd-btn primary' }, 'Save feedback');
      save.addEventListener('click', async () => {
        if (!client.value.trim()) { msg.textContent = 'Enter the client name.'; client.focus(); return; }
        save.disabled = true;
        try { await ctx.saveFeedback({ client: client.value.trim(), stars: Number(rating.value), text: text.value.trim() }); client.value = ''; text.value = ''; msg.textContent = 'Saved.'; }
        catch (e) { msg.textContent = e.message || 'Not saved.'; } finally { save.disabled = false; }
      });
      form = h('details', { class: 'sd-fb-form' }, h('summary', {}, '+ Record client feedback'),
        h('div', { class: 'sd-row' }, h('div', { class: 'sd-grow' }, h('label', { for: 'sd-fb-client' }, 'Client'), client), h('div', {}, h('label', { for: 'sd-fb-stars' }, 'Rating'), rating)),
        h('label', { for: 'sd-fb-text' }, 'Their words'), text, ctx.voice ? ctx.voice(text) : null, msg, save);
    }
    return h('div', { id: 'sd-feedback', class: 'sd-card sd-f3' }, h('div', { class: 'sd-card-head' }, h('h2', {}, 'Client feedback'), avg ? h('span', { class: 'sd-muted sd-small' }, 'Average ', h('b', {}, `${avg} / 5`), ` · ${list.length}`) : null), body, form);
  }

  function csv(model, R) {
    const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = [[`Social Desk report`, model.company?.name ?? '', R.range.label, `made ${new Date().toLocaleString('en-CA')}`].map(q).join(','), '',
      ['Measure', 'Value', 'Trend'].map(q).join(','), ...R.kpis.map((k) => [k.label, k.value, k.trend].map(q).join(',')), '',
      ['Section', 'New', 'Completed', 'Waiting for approval', 'Open now', 'Overdue'].map(q).join(','), ...R.rows.map((r) => [q(r.name), r.created, r.completed, r.review, r.open, r.overdue].join(',')), '',
      ['Payments recorded (CAD)', money(R.rows[0].paid_cents)].map(q).join(','), ['Outstanding on issued invoices (CAD)', money(R.rows[0].outstanding_cents)].map(q).join(','), '',
      [`Completed work — ${R.chart.sub}`].map(q).join(','), ...R.chart.bars.map((b) => [b.w, b.v].map(q).join(','))];
    return lines.join('\r\n') + '\r\n';
  }

  // Gives every table cell its column name, so phones can show each row as a card (see home.css).
  function labelTables(root = document) {
    for (const t of root.querySelectorAll('main table:not(.items):not(.sd-table)')) {
      const heads = [...(t.tHead?.rows[0]?.cells ?? [])].map((c) => c.textContent.trim());
      if (!heads.length) continue;
      for (const row of t.tBodies[0]?.rows ?? []) [...row.cells].forEach((c, i) => { if (i > 0 && heads[i] && c.dataset.label !== heads[i]) c.dataset.label = heads[i]; });
    }
  }
  if (typeof MutationObserver === 'function') {
    let queued = false;
    new MutationObserver(() => { if (queued) return; queued = true; requestAnimationFrame(() => { queued = false; labelTables(); }); }).observe(document.documentElement, { childList: true, subtree: true });
  }

  window.SocialDeskHome = { MODULES, header, tabbar, render, report, chartSeries, describe, csv, range, view };
})();
