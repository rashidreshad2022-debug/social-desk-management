// The page a customer sees when they open a quote or invoice link. Plain HTML and one style sheet,
// no scripts (the server's content policy allows none inline), readable on a phone.
import { computeTotals } from './money.mjs';

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const money = (c) => (c < 0 ? '-' : '') + '$' + (Math.abs(c) / 100).toLocaleString('en-CA', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const nice = (d) => (d ? new Date(`${d}T12:00`).toLocaleDateString('en-CA', { year: 'numeric', month: 'long', day: 'numeric' }) : '');

function shell(title, body) {
  return `<!doctype html><html lang="en-CA"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>${esc(title)}</title><link rel="stylesheet" href="/share.css"></head><body><main>${body}</main></body></html>`;
}

export function publicPage(found, problem = null, token = '') {
  if (!found) return shell('Link not available', '<div class="card"><h1>This link is not available</h1><p>It may have been replaced by a newer link or cancelled. Please ask the sender for a new one.</p></div>');
  const { doc: d, company: c, share: s } = found;
  const body = JSON.parse(d.body_json);
  const client = JSON.parse(d.client_json);
  const what = d.kind === 'quote' ? 'Quote' : 'Invoice';
  let t = null;
  try { t = computeTotals(body.items, { kind: d.kind }); } catch { /* totals below fall back to the stored ones */ }
  const rows = body.items.map((it) => `<tr><td>${esc(it.description)}</td><td class="n">${esc(it.quantity)}</td><td class="n">$${esc(it.unit_price)}</td></tr>`).join('');
  const taxes = (t?.taxes ?? []).map((x) => `<div><span>${esc(x.mark)}</span><span>${money(x.amount_cents)}</span></div>`).join('');
  const voided = d.status === 'void';
  let answerBox = '';
  if (voided) answerBox = '<div class="note bad">This document was cancelled by the sender.</div>';
  else if (s.answer) {
    const txt = { accepted: 'You accepted this quote', declined: 'You declined this quote', confirmed: 'You confirmed this invoice' }[s.answer];
    answerBox = `<div class="note ok"><strong>${txt}</strong> — ${esc(s.answer_name)}, ${esc(new Date(s.answered_at).toLocaleString('en-CA'))}. ${esc(c.legal_name)} can see your answer.</div>`;
    if (d.kind === 'quote' && s.answer === 'declined') answerBox += form(d, true);
  } else answerBox = form(d, false);
  const err = problem ? `<div class="note bad" role="alert">${esc(problem)}</div>` : '';
  return shell(`${what} ${d.number} from ${c.legal_name}`, `
<div class="card">
  <header>${c.logo_png ? `<img class="logo" src="/d/${esc(token)}/logo" alt="${esc(c.legal_name)} logo">` : ''}
    <div><h1>${what} ${esc(d.number)}</h1><p class="muted">from <strong>${esc(c.legal_name)}</strong></p></div></header>
  <div class="cols">
    <div><h2>From</h2><p>${esc(c.legal_name)}<br>${esc(c.address)}${c.contact ? `<br>${esc(c.contact)}` : ''}${c.gst_hst ? `<br>GST/HST: ${esc(c.gst_hst)}` : ''}</p></div>
    <div><h2>${d.kind === 'quote' ? 'Prepared for' : 'Bill to'}</h2><p>${esc(client.name)}${client.address ? `<br>${esc(client.address)}` : ''}${client.contact ? `<br>${esc(client.contact)}` : ''}</p></div>
    <div><h2>Dates</h2><p>Issued ${esc(nice(d.issued_on))}<br>${d.kind === 'quote' ? 'Valid until' : 'Payment due'} ${esc(nice(d.until_on))}</p></div>
  </div>
  <table><thead><tr><th>Description</th><th class="n">Qty</th><th class="n">Price</th></tr></thead><tbody>${rows}</tbody></table>
  <div class="totals"><div><span>Subtotal</span><span>${money(t?.subtotal_cents ?? d.subtotal_cents)}</span></div>${taxes}
    <div class="grand"><span>Total (CAD)</span><span>${money(t?.total_cents ?? d.total_cents)}</span></div></div>
  ${body.terms ? `<h2>Notes and terms</h2><p class="pre">${esc(body.terms)}</p>` : ''}
  ${body.payment_instructions ? `<h2>How to pay</h2><p class="pre">${esc(body.payment_instructions)}</p>` : ''}
  ${d.pdf ? `<p><a class="btn" href="/d/${esc(token)}/pdf">Download PDF</a></p>` : ''}
  ${err}${answerBox}
</div>
<p class="foot">Sent with Social Desk. Only people with this link can see this page.</p>`);
}

function form(d, again) {
  if (d.kind === 'quote') {
    return `<form method="post" class="answer"><h2>${again ? 'Changed your mind?' : 'Your answer'}</h2>
  <label for="name">Your name</label><input id="name" name="name" required maxlength="120" autocomplete="name">
  <label for="note">Message (optional)</label><textarea id="note" name="note" maxlength="500"></textarea>
  <div class="row"><button name="answer" value="accepted" class="primary">Accept quote</button>${again ? '' : '<button name="answer" value="declined">Decline</button>'}</div></form>`;
  }
  return `<form method="post" class="answer"><h2>Confirm you received it</h2>
  <label for="name">Your name</label><input id="name" name="name" required maxlength="120" autocomplete="name">
  <label for="note">Message (optional)</label><textarea id="note" name="note" maxlength="500"></textarea>
  <div class="row"><button name="answer" value="confirmed" class="primary">I received this invoice</button></div></form>`;
}

export async function readForm(req) {
  const chunks = [];
  let size = 0;
  for await (const c of req) { size += c.length; if (size > 10_000) throw Object.assign(new Error('Too long.'), { status: 413 }); chunks.push(c); }
  return Object.fromEntries(new URLSearchParams(Buffer.concat(chunks).toString('utf8')));
}
