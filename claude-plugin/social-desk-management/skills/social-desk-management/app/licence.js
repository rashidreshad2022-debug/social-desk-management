'use strict';
// Activation check. An activation code is {email, customer, plan, expires} signed by the seller's
// private key (ECDSA P-256). Only the matching public key is here, so codes cannot be made from this file.
// The workspace owner must be signed in to Claude with the same email the code was issued for: a
// forwarded code fails for anyone else. Note: this stops sharing of codes; it cannot stop someone who
// rewrites this file — say so honestly when selling.
window.SocialDeskLicence = (() => {
  const PUBLIC_KEY = {"kty":"EC","crv":"P-256","x":"IIxf3ZATEQnlEhlP8AZ8FTRBdLDqX53GOQCSUPJcmVI","y":"t-zpBwGTkC13MqBx4aMsv_hTvkRjLUrL8-rCE9E0vNw"};
  const b64u = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
  async function verify(code, subtle = (globalThis.crypto || {}).subtle) {
    const parts = String(code || '').trim().replace(/\s+/g, '').split('.');
    if (parts.length !== 3 || parts[0] !== 'SDM1') return { ok: false, reason: 'This is not a Social Desk Management activation code.' };
    let payload;
    try { payload = JSON.parse(new TextDecoder().decode(b64u(parts[1]))); } catch { return { ok: false, reason: 'The code is damaged. Copy it again exactly.' }; }
    const key = await subtle.importKey('jwk', PUBLIC_KEY, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    const good = await subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, b64u(parts[2]), new TextEncoder().encode(`SDM1.${parts[1]}`));
    if (!good) return { ok: false, reason: 'The code is not valid.' };
    if (payload.expires && payload.expires < new Date().toISOString().slice(0, 10)) return { ok: false, reason: `This code expired on ${payload.expires}. Ask your seller to renew it.`, payload };
    return { ok: true, payload };
  }
  const sameEmail = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
  return { verify, sameEmail };
})();
