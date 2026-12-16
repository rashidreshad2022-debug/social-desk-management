import { spokenEmails } from './emailquery.mjs';
// Daily sorting of incoming email into three groups, plus a short summary and a starter reply.
// Rules are local and explainable; AI drafting (lib/ai.mjs) is optional and only improves the text.
const URGENT = /\b(urgent|asap|as soon as possible|immediately|today|tonight|deadline|due (today|tomorrow)|overdue|final notice|past due|action required|time.sensitive|by (monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow|end of day|eod)|sign(ature)?|contract|approved?|complaint|refund|cancel|not working|broken|problem|issue|error|failed|payment (failed|declined)|invoice|quote|order|booking|meeting)\b|فوری|ضروری|امروز|قرارداد|شکایت|پرداخت/i;
const LATER_HINT = /\b(no rush|whenever|fyi|for your information|when you have time|next week|ideas?|thoughts)\b/i;
const NOREPLY = /^(no-?reply|do-?not-?reply|notifications?|news(letter)?|updates?|marketing|info|hello|support|team|mailer-daemon)@/i;

export function classify({ fromAddr = '', subject = '', text = '', labels = [], listUnsubscribe = '', precedence = '' }) {
  const hay = `${subject}\n${text.slice(0, 1500)}`;
  const kind =
    labels.includes('CATEGORY_PROMOTIONS') || /\b(sale|% off|discount|offer|deal|webinar|new (templates|features)|introducing)\b/i.test(subject) ? 'Marketing'
      : /\b(newsletter|digest|weekly|issue #?\d+)\b/i.test(subject) ? 'Newsletter'
        : /\b(subscription|renewal|receipt|your (plan|account|storage|bill)|billing statement|trial)\b/i.test(subject) ? 'Subscription'
          : labels.includes('CATEGORY_SOCIAL') || labels.includes('CATEGORY_UPDATES') || labels.includes('CATEGORY_FORUMS') || NOREPLY.test(fromAddr) ? 'Notification'
            : 'Personal';
  const bulk = !!listUnsubscribe || /bulk|list/i.test(precedence) || NOREPLY.test(fromAddr) || kind !== 'Personal';
  if (bulk) return { category: 'info', kind };
  if (labels.includes('IMPORTANT') && URGENT.test(hay) && !LATER_HINT.test(hay)) return { category: 'urgent', kind: 'Needs reply' };
  if (URGENT.test(subject) && !LATER_HINT.test(hay)) return { category: 'urgent', kind: 'Needs reply' };
  return { category: 'later', kind: 'Can wait' };
}

// One or two sentences for the Info & marketing list: what it is and what it says.
export function summarize({ fromName, subject, text, kind }) {
  const first = String(text || '').replace(/\s+/g, ' ').split(/(?<=[.!?])\s/).find((s) => s.length > 25) ?? String(text || '').slice(0, 160);
  const s = first.length > 170 ? `${first.slice(0, 167).trim()}…` : first;
  return `${kind} from ${fromName}: ${subject || '(no subject)'}${s && !subject.includes(s) ? ` — ${s}` : ''}`;
}

const firstName = (n) => { const w = String(n || '').trim().split(/\s+/)[0] ?? ''; return /@|^(the|team|info|support)$/i.test(w) || !w ? '' : w; };
const reSubject = (s) => (/^re:/i.test(s || '') ? s : `Re: ${s || ''}`.trim());

// Plain starter reply used when AI drafting is not set up. It never promises anything specific.
export function templateReply({ fromName, subject, companyName }) {
  const hi = firstName(fromName) ? `Hi ${firstName(fromName)},` : 'Hello,';
  return {
    subject: reSubject(subject),
    body: `${hi}\n\nThank you for your email about "${subject || 'your message'}". We have received it and will get back to you shortly with a full answer.\n\nBest regards,\n${companyName}`,
    source: 'template',
  };
}

export function templateCompose({ instruction, companyName }) {
  const clean = spokenEmails(instruction || '').replace(/\s+/g, ' ').trim();
  const to = clean.match(/[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[a-z]{2,}/i)?.[0] ?? '';
  const about = clean.replace(to, '').replace(/^(please\s+)?(write|draft|send|compose)?\s*(an?\s+)?(email|message)?\s*(to\s+\S+)?\s*(about|saying|that)?\s*/i, '').trim() || clean;
  const words = about.split(' ').slice(0, 8).join(' ');
  return {
    to,
    subject: words ? words.charAt(0).toUpperCase() + words.slice(1) : 'Hello',
    body: `Hello,\n\n${about.charAt(0).toUpperCase() + about.slice(1)}${/[.!?]$/.test(about) ? '' : '.'}\n\nBest regards,\n${companyName}`,
    source: 'template',
  };
}
