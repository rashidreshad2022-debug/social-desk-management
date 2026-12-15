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
    const txt = { accepted: 'Quote accepted', declined: 'Quote rejected', confirmed: 'Invoice confirmed', rejected: 'Invoice rejected' }[s.answer];
    const good = ['accepted', 'confirmed'].includes(s.answer);
    answerBox = `<div class="note ${good ? 'ok' : 'bad'}"><strong>${txt}</strong><div class="sig">${esc(s.answer_name)}</div><div class="muted">Signed ${esc(new Date(s.answered_at).toLocaleString('en-CA'))}${s.answer_note ? ` · “${esc(s.answer_note)}”` : ''}</div>${esc(c.legal_name)} has received your answer.</div>`;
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
  ${d.pdf ? `<p><a class="btn primary" href="/d/${esc(token)}/pdf">Open the PDF</a></p>` : ''}
  ${err}${answerBox}
</div>
<p class="foot">Sent with Social Desk. Only people with this link can see this page.</p>`);
}

function form(d, again) {
  const quote = d.kind === 'quote';
  return `<form method="post" class="answer"><h2>${again ? 'Changed your mind?' : quote ? 'Accept or reject this quote' : 'Confirm or reject this invoice'}</h2>
  <label for="name">Your full name — this is your signature</label><input id="name" name="name" required maxlength="120" autocomplete="name">
  <label for="note">Message or reason (optional)</label><textarea id="note" name="note" maxlength="500"></textarea>
  <p class="muted small">By typing your name and pressing a button you sign your answer. ${quote ? 'Accepting means you agree to this quote.' : 'Confirming means this invoice is correct.'}</p>
  <div class="row"><button name="answer" value="${quote ? 'accepted' : 'confirmed'}" class="primary">${quote ? 'Accept and sign' : 'Confirm and sign'}</button>${again ? '' : `<button name="answer" value="${quote ? 'declined' : 'rejected'}" class="reject">Reject</button>`}</div></form>`;
}

export async function readForm(req, limit = 10_000) {
  const chunks = [];
  let size = 0;
  for await (const c of req) { size += c.length; if (size > limit) throw Object.assign(new Error('Too long.'), { status: 413 }); chunks.push(c); }
  return Object.fromEntries(new URLSearchParams(Buffer.concat(chunks).toString('utf8')));
}

// ---- task link page ----
const KIND = { assigned: 'Assigned', submit: 'Done — sent for approval', partial: 'Partly done', failed: 'Could not do it', reply: 'Comment', voice: 'Voice message',
  approve: 'Approved', return: 'Returned with changes', start: 'Started', edited: 'Changed', file: 'File', link: 'Link', unfile: 'File removed', cancel: 'Cancelled', reopen: 'Reopened' };
const STATUS = { assigned: 'Assigned to you', in_progress: 'In progress', awaiting_approval: 'Waiting for approval', returned: 'Returned with changes', completed: 'Completed', cancelled: 'Cancelled' };

export function taskPage(found, problem = null, sent = false, removed = false) {
  if (!found) return shell('Link not available', '<div class="card"><h1>This link is not available</h1><p>It may have been replaced by a newer link. Please ask for a new one.</p></div>');
  const { task: t, company: c, history } = found;
  const due = t.due_on ? `${nice(t.due_on)}${t.due_time ? ` at ${esc(t.due_time)}` : ''}` : 'No deadline';
  const closed = ['completed', 'cancelled'].includes(t.status);
  const hist = history.filter((e) => e.kind !== 'edited').slice(-8).map((e) => `<li><strong>${esc(KIND[e.kind] ?? e.kind)}</strong> · ${esc(e.user ?? '')} · ${esc(new Date(e.created_at).toLocaleString('en-CA'))}${e.text ? `<br>${e.kind === 'link' && /^https:\/\//.test(e.text) ? `<a href="${esc(e.text)}" target="_blank" rel="noopener noreferrer">${esc(e.text)}</a>` : `<span class="pre">${esc(e.text)}</span>`}` : ''}</li>`).join('');
  const kb = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
  const fileList = (found.files ?? []).map((f) => `<li><a href="/t/${esc(found.token)}/files/${esc(f.id)}" target="_blank" rel="noopener">${esc(f.name)}</a> <span class="muted small">· ${kb(f.size)}</span>
    <form method="post" action="/t/${esc(found.token)}/files/${esc(f.id)}/hide" class="hide-file"><button type="submit" class="reject small-btn">Delete from my list</button></form></li>`).join('');
  const linkList = history.filter((e) => e.kind === 'link' && /^https:\/\//.test(e.text)).map((e) => `<li><a href="${esc(e.text)}" target="_blank" rel="noopener noreferrer">${esc(e.text)}</a> <span class="muted small">· ${esc(e.user ?? '')}</span></li>`).join('');
  const form = closed ? `<div class="note ${t.status === 'completed' ? 'ok' : 'bad'}">This task is ${esc(STATUS[t.status].toLowerCase())}.</div>` : `
<form method="post" class="answer" id="replyForm"><h2>Your answer</h2>
  <div class="choices">
    <label class="choice"><input type="radio" name="outcome" value="done" required> Done — solved</label>
    <label class="choice"><input type="radio" name="outcome" value="partial"> Partly done — some is left</label>
    <label class="choice"><input type="radio" name="outcome" value="failed"> Could not do it</label>
    <label class="choice"><input type="radio" name="outcome" value="comment"> Just a comment</label>
  </div>
  <label for="text">Message — what you did, what is left, or why (type, or use your keyboard's microphone)</label><textarea id="text" name="text" maxlength="2000"></textarea>
  <div id="voiceBox" class="voicebox" hidden><button type="button" id="rec">● Record a voice message</button><span id="recState" class="muted"></span></div>
  <input type="hidden" name="audio" id="audio"><input type="hidden" name="audio_mime" id="audioMime">
  <div id="attachMount"></div>
  <div class="linkbox"><label for="link">Or paste a link <span class="muted">(optional)</span> — for a long video or a big file: Google Drive, WhatsApp, Dropbox, YouTube…</label>
    <input type="url" id="link" name="link" inputmode="url" maxlength="500" placeholder="https://"></div>
  <input type="hidden" name="uploaded" id="uploaded">
  <input type="hidden" name="doc" id="doc"><input type="hidden" name="doc_mime" id="docMime"><input type="hidden" name="doc_name" id="docName">
  <div class="row"><button class="primary" type="submit">Send my answer</button></div></form>`;
  return shell(`${t.title} — task from ${c.legal_name}`, `
<div class="card">
  <p class="muted">Task from <strong>${esc(t.manager_name)}</strong> · ${esc(c.legal_name)}</p>
  <h1>${esc(t.title)}</h1>
  <div class="cols"><div><h2>From</h2><p>${esc(t.manager_name)}</p></div><div><h2>To</h2><p>${esc(t.assignee_name)}</p></div><div><h2>Deadline</h2><p>${due}</p></div></div><p><strong>Status:</strong> ${esc(STATUS[t.status] ?? t.status)}</p>
  ${t.project ? `<h2>Project</h2><p>${esc(t.project)}</p>` : ''}
  ${t.notes ? `<h2>Instructions</h2><p class="pre">${esc(t.notes)}</p>` : ''}
  ${sent ? '<div class="note ok">Thank you — your answer was sent.</div>' : ''}
  ${removed ? '<div class="note ok">The file was removed from your list. The manager still has it.</div>' : ''}
  ${problem ? `<div class="note bad" role="alert">${esc(problem)}</div>` : ''}
  ${form}
  ${fileList || linkList ? `<h2>Files and links</h2><ul class="files">${fileList}${linkList}</ul><p class="muted small">Delete removes a file from your list only; the manager keeps their copy.</p>` : ''}
  ${hist ? `<h2>History</h2><ul class="hist">${hist}</ul>` : ''}
</div>
<p class="foot">Sent with Social Desk. Only people with this link can see this page.</p>
<script src="/assign.js"></script><script src="/task-reply.js"></script>`);
}
