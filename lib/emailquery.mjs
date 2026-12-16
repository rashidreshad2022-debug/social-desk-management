// Smart Finder: turns what a person types or says ("the invoice from Atlas Travel in March",
// "emails from Sara last week about the logo") into a Gmail search, plus readable "understood as" chips.
// Rule-based and local: nothing is sent anywhere to interpret the words.
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const MON = (w) => { const s = String(w ?? '').toLowerCase().replace(/[,.]$/, ''); return s.length >= 3 ? MONTHS.findIndex((m) => m.startsWith(s)) : -1; };
const STOP = new Set(['the', 'a', 'an', 'email', 'emails', 'mail', 'mails', 'message', 'messages', 'find', 'show', 'search', 'get', 'me', 'my', 'for', 'that', 'which', 'please', 'i', 'got', 'received', 'sent', 'was', 'were', 'is', 'of', 'all', 'any', 'and', 'with', 'on', 'in', 'at', 'it', 'one', 'some', 'there', 'can', 'you', 'look', 'up', 'open', 'anything', 'something', 'everything', 'stuff',
  'ایمیل', 'ایمیل‌های', 'ایمیلهای', 'ایمیل‌ها', 'ایمیلها', 'های', 'ها', 'همه', 'همه‌ی', 'تمام', 'تمامی', 'پیدا', 'کن', 'بکن', 'برای', 'من', 'را', 'رو', 'که', 'در', 'این', 'آن', 'یک', 'و', 'از', 'به', 'تا', 'بفرست', 'نشان', 'بده']);
const ENDERS = new Set(['about', 'regarding', 're', 'subject', 'in', 'on', 'between', 'since', 'before', 'after', 'last', 'this', 'past', 'today', 'yesterday', 'with', 'that', 'during', 'from', 'to', 'containing', 'mentioning', 'saying', 'which', 'who', 'and']);

const pad = (n) => String(n).padStart(2, '0');
const ymd = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;
const daysIn = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
function addDays(s, n) { const d = new Date(`${s}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }

export function todayIn(tz, now = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}
// Epoch seconds of local midnight of `day` in `tz` (Gmail reads after:/before: numbers as exact instants).
export function midnight(day, tz) {
  const guess = Date.parse(`${day}T00:00:00Z`);
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date(guess)).map((x) => [x.type, x.value]));
  const asLocal = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute);
  return Math.round((guess - (asLocal - guess)) / 1000);
}

// A single date expression at tokens[i..]: returns { from, to, used } or null.
function dateAt(tokens, i, today) {
  const [ty, tm] = today.split('-').map(Number);
  const t = (k) => String(tokens[i + k] ?? '').toLowerCase().replace(/[,.]$/, '');
  const iso = t(0).match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (iso) { const s = ymd(+iso[1], +iso[2], +iso[3]); return { from: s, to: s, used: 1 }; }
  const dmy = t(0).match(/^(\d{1,2})[/.](\d{1,2})[/.](\d{4})$/);
  if (dmy) { const s = ymd(+dmy[3], +dmy[2], +dmy[1]); return { from: s, to: s, used: 1 }; }
  const year = (w) => (/^(19|20)\d{2}$/.test(w) ? +w : null);
  // "March 3[, 2026]" / "March [2026]"
  let m = MON(t(0));
  if (m >= 0) {
    const day = /^\d{1,2}(st|nd|rd|th)?$/.test(t(1)) ? parseInt(t(1), 10) : null;
    const y = year(day ? t(2) : t(1));
    const yy = y ?? (m + 1 > tm ? ty - 1 : ty);
    const used = 1 + (day ? 1 : 0) + (y ? 1 : 0);
    if (day) return { from: ymd(yy, m + 1, day), to: ymd(yy, m + 1, day), used };
    return { from: ymd(yy, m + 1, 1), to: ymd(yy, m + 1, daysIn(yy, m + 1)), used };
  }
  // "3 March [2026]"
  if (/^\d{1,2}(st|nd|rd|th)?$/.test(t(0)) && MON(t(1)) >= 0) {
    m = MON(t(1));
    const y = year(t(2));
    const yy = y ?? (m + 1 > tm ? ty - 1 : ty);
    const s = ymd(yy, m + 1, parseInt(t(0), 10));
    return { from: s, to: s, used: y ? 3 : 2 };
  }
  const y = year(t(0));
  if (y) return { from: ymd(y, 1, 1), to: ymd(y, 12, 31), used: 1 };
  return null;
}

function relative(text, today) {
  const [ty, tm] = today.split('-').map(Number);
  const dow = (new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7; // Monday = 0
  const weekStart = addDays(today, -dow);
  const lastMonth = tm === 1 ? [ty - 1, 12] : [ty, tm - 1];
  const rules = [
    [/\b(today)\b|امروز/, () => [today, today, 'Today']],
    [/\b(yesterday)\b|دیروز/, () => [addDays(today, -1), addDays(today, -1), 'Yesterday']],
    [/\bthis week\b|این هفته/, () => [weekStart, today, 'This week']],
    [/\blast week\b|هفته (گذشته|قبل|پیش)/, () => [addDays(weekStart, -7), addDays(weekStart, -1), 'Last week']],
    [/\bthis month\b|این ماه/, () => [ymd(ty, tm, 1), today, 'This month']],
    [/\blast month\b|ماه (گذشته|قبل|پیش)/, () => [ymd(lastMonth[0], lastMonth[1], 1), ymd(lastMonth[0], lastMonth[1], daysIn(lastMonth[0], lastMonth[1])), 'Last month']],
    [/\bthis year\b|امسال/, () => [ymd(ty, 1, 1), today, 'This year']],
    [/\blast year\b|سال (گذشته|قبل|پیش)|پارسال/, () => [ymd(ty - 1, 1, 1), ymd(ty - 1, 12, 31), 'Last year']],
  ];
  const n = text.match(/\b(?:last|past) (\d{1,3}) (day|week|month|year)s?\b/);
  if (n) {
    const k = { day: 1, week: 7, month: 30, year: 365 }[n[2]] * Number(n[1]);
    return { from: addDays(today, -k), to: today, label: `Last ${n[1]} ${n[2]}${n[1] === '1' ? '' : 's'}`, match: n[0] };
  }
  for (const [re, f] of rules) {
    const mm = text.match(re);
    if (mm) { const [from, to, label] = f(); return { from, to, label, match: mm[0] }; }
  }
  return null;
}

const fmt = (s) => new Date(`${s}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const quote = (s) => (/\s/.test(s) ? `"${s.replace(/"/g, '')}"` : s.replace(/"/g, ''));

// Spoken addresses: "sara at client dot com" / "sara ات client دات com" → sara@client.com.
export function spokenEmails(input) {
  return String(input ?? '').replace(
    /([a-z0-9][a-z0-9._+-]*)\s+(?:at|@|ات|اَت)\s+([a-z0-9-]+(?:\s*(?:dot|\.|دات|نقطه)\s*[a-z0-9-]+)+)/gi,
    (_, user, dom) => `${user}@${dom.replace(/\s*(?:dot|\.|دات|نقطه)\s*/gi, '.')}`.toLowerCase());
}

// "delete all emails from Atlas Travel" → { intent: 'delete', text: 'emails from Atlas Travel' }.
const DELETE = /\b(?:please\s+)?(?:delete|remove|trash|erase|clear out|get rid of)\b(?:\s+all(?:\s+(?:the|of the))?)?|(?:همه\s*(?:ی|‌ی)?\s*)?(?:ایمیل(?:‌|\s)?(?:های|ها)?\s*)?(?:را\s+|رو\s+)?(?:حذف|پاک|دلیت)\s*(?:کن|بکن|شود|شوند|کنید)?/i;
export function finderIntent(input) {
  const text = spokenEmails(input);
  if (!DELETE.test(text)) return { intent: 'find', text };
  return { intent: 'delete', text: text.replace(DELETE, ' ').replace(/\s+/g, ' ').trim() };
}

export function parseFinder(input, { tz = 'America/Toronto', now = new Date() } = {}) {
  const text = spokenEmails(input).replace(/[“”«»]/g, '"').trim().slice(0, 300);
  const today = todayIn(tz, now);
  let lower = text.toLowerCase();
  const out = { from: null, to: null, subject: null, after: null, before: null, words: [], attachment: false, dateLabel: null };

  const rel = relative(lower, today);
  if (rel) { out.after = rel.from; out.before = rel.to; out.dateLabel = rel.label; lower = lower.replace(rel.match, ' '); }
  if (/\b(with |has |have )?(an )?attachments?\b|پیوست/.test(lower)) { out.attachment = true; lower = lower.replace(/\b(with |has |have )?(an )?attachments?\b|پیوست/g, ' '); }

  // Quoted phrase = exact words in subject or body.
  const quoted = [...lower.matchAll(/"([^"]{2,80})"/g)].map((m) => m[1]);
  lower = lower.replace(/"[^"]*"/g, ' ');
  const tokens = lower.split(/\s+/).filter(Boolean);
  const rest = [];
  for (let i = 0; i < tokens.length; i++) {
    const w = tokens[i].replace(/[,?!;:]+$/, '').replace(/\.$/, '');
    if ((w === 'between' || w === 'from') && !out.after) {
      const a = dateAt(tokens, i + 1, today);
      const j = a ? i + 1 + a.used : -1;
      if (a && ['and', 'to', 'until', '-', 'till'].includes(tokens[j])) {
        const b = dateAt(tokens, j + 1, today);
        if (b) { out.after = a.from; out.before = b.to; i = j + b.used; continue; }
      }
      if (a && w === 'from') { out.after = a.from; out.before = a.to; i += a.used; continue; }
    }
    if (['since', 'after'].includes(w)) { const a = dateAt(tokens, i + 1, today); if (a) { out.after = w === 'after' ? addDays(a.to, 1) : a.from; out.before = out.before ?? today; i += a.used; continue; } }
    if (w === 'before') { const a = dateAt(tokens, i + 1, today); if (a) { out.before = addDays(a.from, -1); i += a.used; continue; } }
    if (['in', 'on', 'during', 'of'].includes(w) && !out.after) { const a = dateAt(tokens, i + 1, today); if (a) { out.after = a.from; out.before = a.to; i += a.used; continue; } }
    if (!out.after) { const a = dateAt(tokens, i, today); if (a && (a.used > 1 || /^(\d{4}[-/]|\d{1,2}[/.]|(19|20)\d{2}$)/.test(w) || MON(w) >= 0)) { out.after = a.from; out.before = a.to; i += a.used - 1; continue; } }
    if (['from', 'by', 'sender'].includes(w) && tokens[i + 1] && !ENDERS.has(tokens[i + 1])) {
      const name = [];
      let j = i + 1;
      while (j < tokens.length && !ENDERS.has(tokens[j]) && !dateAt(tokens, j, today) && name.length < 5) name.push(tokens[j++].replace(/[,.?!;:]+$/, ''));
      out.from = name.join(' '); i = j - 1; continue;
    }
    if (w === 'to' && tokens[i + 1] && !ENDERS.has(tokens[i + 1])) {
      const name = [];
      let j = i + 1;
      while (j < tokens.length && !ENDERS.has(tokens[j]) && name.length < 5) name.push(tokens[j++].replace(/[,.?!;:]+$/, ''));
      out.to = name.join(' '); i = j - 1; continue;
    }
    if (['subject', 'titled', 'title', 'عنوان'].includes(w)) {
      const words = [];
      let j = i + 1;
      while (j < tokens.length && !ENDERS.has(tokens[j]) && words.length < 8) words.push(tokens[j++].replace(/[,.?!;:]+$/, ''));
      if (words.length) { out.subject = words.join(' '); i = j - 1; continue; }
    }
    if (['about', 'regarding', 're', 'containing', 'mentioning', 'saying', 'درباره', 'دربارهٔ', 'مورد'].includes(w)) continue;
    if (!out.from && /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(w)) { out.from = w; continue; } // a bare address means the sender
    if (ENDERS.has(w) && i === tokens.length - 1) continue; // a dangling "from" / "to"
    if (w && !STOP.has(w)) rest.push(w);
  }
  out.words = [...quoted.map((q) => `"${q}"`), ...rest].slice(0, 8);

  const q = [];
  if (out.from) q.push(`from:(${out.from})`);
  if (out.to) q.push(`to:(${out.to})`);
  if (out.subject) q.push(`subject:(${out.subject})`);
  if (out.after) q.push(`after:${midnight(out.after, tz)}`);
  if (out.before) q.push(`before:${midnight(addDays(out.before, 1), tz)}`);
  if (out.attachment) q.push('has:attachment');
  q.push(...out.words.map((w) => (w.startsWith('"') ? w : quote(w))));

  const chips = [];
  if (out.from) chips.push(`From: ${out.from}`);
  if (out.to) chips.push(`To: ${out.to}`);
  if (out.after || out.before) chips.push(out.dateLabel ?? (out.after === out.before ? fmt(out.after) : `${out.after ? fmt(out.after) : '…'} – ${out.before ? fmt(out.before) : 'now'}`));
  if (out.subject) chips.push(`Subject: ${out.subject}`);
  if (out.words.length) chips.push(`About: ${out.words.join(' ')}`);
  if (out.attachment) chips.push('Has attachment');
  return { query: q.join(' '), chips, parsed: out };
}

// Which of the company's own mailboxes the person asked to send from ("from my office email",
// "از ایمیل شخصی من"). Words near "from / از" count first; the recipient's address never does.
const SENDER_SYN = {
  personal: ['personal', 'private', 'my own', 'home', 'شخصی', 'خصوصی', 'خودم'],
  office: ['office', 'work', 'business', 'company', 'دفتر', 'دفتری', 'کاری', 'آفیس', 'اداره', 'شرکت'],
  gmail: ['gmail', 'جیمیل', 'جی میل'],
};
export function pickSender(text, mailboxes) {
  const list = (mailboxes ?? []).map((m) => ({ ...m, address: String(m.address).toLowerCase(), label: String(m.label ?? '') }));
  const words = (m) => {
    const l = m.label.toLowerCase();
    const extra = Object.entries(SENDER_SYN).filter(([k, w]) => l.includes(k) || w.some((x) => l.includes(x))).flatMap(([, w]) => w);
    if (m.address.endsWith('@gmail.com')) extra.push(...SENDER_SYN.gmail);
    return [l, m.address, ...extra].filter(Boolean);
  };
  const t = spokenEmails(String(text ?? '')).toLowerCase()
    .replace(/[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[a-z]{2,}/gi, (e) => (list.some((m) => m.address === e) ? e : ' '));
  const near = (t.match(/(?:\bfrom\b|\bvia\b|\busing\b|\bwith\b|از|با)[^.,:;!?،]{0,40}/g) ?? []).join(' ');
  for (const zone of [near, t]) {
    const hit = list.find((m) => words(m).some((w) => zone.includes(w)));
    if (hit) return hit.id;
  }
  return null;
}

// "Email Sara about …" / "به علی بنویس": the person named when no address was said.
export function recipientName(text) {
  const s = spokenEmails(String(text ?? ''));
  return s.match(/(?:^|\b)(?:[Ee]-?mail|[Ww]rite to|[Ss]end to|[Mm]ail|[Rr]eply to|to)\s+([\p{Lu}][\p{L}'-]+(?:\s+[\p{Lu}][\p{L}'-]+)?)/u)?.[1]
    ?? s.match(/(?:به|برای)\s+([\p{L}]{2,})/u)?.[1] ?? '';
}
