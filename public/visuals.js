// Designed images for posts and articles: a cover with the key number, a bar chart, carousel slides, a quote
// card and a closing card. Claude writes what each image says (in the post's design.visuals); this file draws
// them on a canvas in the browser, in the company's colours, ready to download as PNG. No outside service.
// Shared by the web edition (public/) and the in-Claude edition.
window.SocialDeskVisuals = (() => {
  const KINDS = ['cover', 'chart', 'slide', 'quote', 'cta'];
  const KIND_LABEL = { cover: 'Cover', chart: 'Chart', slide: 'Slide', quote: 'Quote', cta: 'Closing' };
  const PALETTES = {
    navy: { name: 'Navy', bg: '#0b1f3a', bg2: '#163a6b', card: 'rgba(255,255,255,0.07)', ink: '#ffffff', soft: 'rgba(255,255,255,0.72)', accent: '#ffc53d', accent2: '#5eead4', onAccent: '#0b1f3a', grid: 'rgba(255,255,255,0.08)' },
    maple: { name: 'Maple', bg: '#ffffff', bg2: '#fdecec', card: '#f7f7f8', ink: '#16181d', soft: '#4b5563', accent: '#d52b1e', accent2: '#1f2937', onAccent: '#ffffff', grid: 'rgba(0,0,0,0.06)' },
    forest: { name: 'Forest', bg: '#0f2e24', bg2: '#185c45', card: 'rgba(255,255,255,0.07)', ink: '#ffffff', soft: 'rgba(255,255,255,0.74)', accent: '#b9f227', accent2: '#fde68a', onAccent: '#0f2e24', grid: 'rgba(255,255,255,0.08)' },
    sand: { name: 'Sand', bg: '#f6f1e9', bg2: '#ebe1d1', card: '#ffffff', ink: '#1f1a14', soft: '#5b5146', accent: '#c2410c', accent2: '#0f766e', onAccent: '#ffffff', grid: 'rgba(0,0,0,0.06)' },
    violet: { name: 'Violet', bg: '#1e1046', bg2: '#4c1d95', card: 'rgba(255,255,255,0.08)', ink: '#ffffff', soft: 'rgba(255,255,255,0.74)', accent: '#f472b6', accent2: '#a5b4fc', onAccent: '#1e1046', grid: 'rgba(255,255,255,0.08)' },
    mono: { name: 'Black & white', bg: '#111111', bg2: '#262626', card: 'rgba(255,255,255,0.07)', ink: '#ffffff', soft: 'rgba(255,255,255,0.7)', accent: '#ffffff', accent2: '#a3a3a3', onAccent: '#111111', grid: 'rgba(255,255,255,0.08)' },
  };
  const SIZES = {
    portrait: { w: 1080, h: 1350, label: 'Portrait 4:5 · Instagram, LinkedIn carousel' },
    square: { w: 1080, h: 1080, label: 'Square 1:1 · Instagram, Facebook' },
    wide: { w: 1200, h: 675, label: 'Wide 16:9 · LinkedIn, X, articles' },
    story: { w: 1080, h: 1920, label: 'Story 9:16 · Stories, TikTok' },
  };
  const FONT = '"Inter", system-ui, -apple-system, "Segoe UI", Tahoma, Arial, sans-serif';
  const clip = (s, n) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
  const RTL = /[\u0590-\u08ff]/;

  // What Claude (or a person) wrote, made safe and tidy: at most 6 images, short texts, up to 8 chart bars.
  function normalize(list) {
    return (Array.isArray(list) ? list : []).filter((v) => v && typeof v === 'object').slice(0, 20).map((v) => {
      const kind = KINDS.includes(v.kind) ? v.kind : 'slide';
      const items = (Array.isArray(v.items) ? v.items : []).slice(0, 8).map((it) => ({
        label: clip(typeof it === 'string' ? it : it?.label, 90),
        value: kind === 'chart' && Number.isFinite(Number(it?.value)) && it?.value !== '' && it?.value !== null ? Math.round(Number(it.value) * 100) / 100 : null,
      })).filter((it) => it.label);
      return {
        kind, kicker: clip(v.kicker, 40), title: clip(v.title, 110), body: clip(v.body, 260),
        stat: clip(v.stat, 14), stat_label: clip(v.stat_label, 80), items, unit: clip(v.unit, 12), source: clip(v.source, 120),
      };
    }).filter((v) => v.title || v.stat || v.items.length).slice(0, 6);
  }

  // ---------- drawing helpers ----------
  let U = 1080; // the shorter side of the image: text sizes follow it, so wide images stay readable
  function wrap(ctx, text, maxW) {
    const words = String(text).split(/\s+/).filter(Boolean);
    const lines = [];
    let line = '';
    for (const w of words) {
      const t = line ? `${line} ${w}` : w;
      if (ctx.measureText(t).width <= maxW || !line) line = t; else { lines.push(line); line = w; }
    }
    if (line) lines.push(line);
    return lines;
  }
  function fit(ctx, text, maxW, maxH, max, min, weight = 800, lh = 1.1) {
    for (let size = max; size >= min; size -= 2) {
      ctx.font = `${weight} ${size}px ${FONT}`;
      const lines = wrap(ctx, text, maxW);
      if (lines.length * size * lh <= maxH && lines.every((l) => ctx.measureText(l).width <= maxW)) return { size, lines, lh, weight };
    }
    ctx.font = `${weight} ${min}px ${FONT}`;
    const lines = wrap(ctx, text, maxW);
    const keep = Math.max(1, Math.floor(maxH / (min * lh)));
    if (lines.length > keep) { lines.length = keep; lines[keep - 1] = `${lines[keep - 1].replace(/\s*\S*$/, '')}…`; }
    return { size: min, lines, lh, weight };
  }
  function lines(ctx, b, x, y, color, rtl, w) {
    ctx.font = `${b.weight} ${b.size}px ${FONT}`;
    ctx.fillStyle = color; ctx.textBaseline = 'top';
    ctx.direction = rtl ? 'rtl' : 'ltr'; ctx.textAlign = rtl ? 'right' : 'left';
    b.lines.forEach((l, i) => ctx.fillText(l, rtl ? x + w : x, y + i * b.size * b.lh));
    return y + b.lines.length * b.size * b.lh;
  }
  function round(ctx, x, y, w, h, r) { ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); }
  const isDark = (p) => /^#0|^#1|^#2|^#3|^#4/.test(p.bg);

  function backdrop(ctx, p, W, H, kind, i) {
    ctx.fillStyle = p.bg; ctx.fillRect(0, 0, W, H);
    // soft light from one corner, different on each image of a set
    const cx = i % 2 ? W * 0.05 : W * 0.95; const cy = kind === 'cover' ? H * 0.05 : H * 0.95;
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, Math.max(W, H) * 0.85);
    g.addColorStop(0, p.bg2); g.addColorStop(1, p.bg);
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    // a quiet dot grid in the far corner
    ctx.fillStyle = p.grid;
    const step = Math.round(W * 0.028); const r = Math.max(2, W * 0.0028);
    const gx = i % 2 ? W * 0.7 : W * 0.06; const gy = kind === 'cover' ? H * 0.72 : H * 0.06;
    for (let a = 0; a < 7; a += 1) for (let b = 0; b < 7; b += 1) { ctx.beginPath(); ctx.arc(gx + a * step, gy + b * step, r, 0, Math.PI * 2); ctx.fill(); }
  }
  function header(ctx, p, W, m, o, rtl) {
    const y = m * 0.85; const s = Math.round(U * 0.024);
    ctx.textBaseline = 'middle';
    let x = m;
    if (o.logo && o.logo.width) {
      const lh = s * 1.9; const lw = Math.min(W * 0.22, o.logo.width * (lh / o.logo.height));
      ctx.drawImage(o.logo, m, y - lh / 2, lw, lh); x = m + lw + s * 0.7;
    } else {
      ctx.fillStyle = p.accent; round(ctx, m, y - s * 0.55, s * 1.1, s * 1.1, s * 0.3); ctx.fill(); x = m + s * 1.7;
    }
    ctx.direction = 'ltr'; ctx.textAlign = 'left'; ctx.fillStyle = p.ink; ctx.font = `700 ${s}px ${FONT}`;
    ctx.fillText(clip(o.brand, 40), x, y);
    if (o.total > 1) {
      ctx.textAlign = 'right'; ctx.fillStyle = p.soft; ctx.font = `600 ${s}px ${FONT}`;
      ctx.fillText(`${o.n} / ${o.total}`, W - m, y);
    }
    void rtl;
  }
  function footer(ctx, p, W, H, m, v, o) {
    const s = Math.round(U * 0.019);
    ctx.textBaseline = 'alphabetic'; ctx.direction = 'ltr';
    if (v.source) {
      ctx.textAlign = 'left'; ctx.fillStyle = p.soft; ctx.font = `500 ${s}px ${FONT}`;
      const t = wrap(ctx, `Source: ${v.source}`, W - m * 2 - U * 0.12)[0];
      ctx.fillText(t, m, H - m * 0.7);
    }
    if (o.n < o.total && o.total > 1) {
      // "swipe" arrow on carousel pages
      const r = U * 0.034; const x = W - m - r; const y = H - m * 0.7 - s * 0.35;
      ctx.fillStyle = p.accent; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = p.onAccent; ctx.lineWidth = r * 0.18; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.beginPath(); ctx.moveTo(x - r * 0.35, y); ctx.lineTo(x + r * 0.35, y); ctx.moveTo(x + r * 0.05, y - r * 0.3); ctx.lineTo(x + r * 0.35, y); ctx.lineTo(x + r * 0.05, y + r * 0.3); ctx.stroke();
    }
  }
  function kicker(ctx, p, text, x, y, W, rtl, w) {
    if (!text) return y;
    const s = Math.round(U * 0.026);
    ctx.font = `800 ${s}px ${FONT}`;
    const t = rtl ? text : text.toUpperCase();
    const tw = ctx.measureText(t).width + s * 1.4;
    const bx = rtl ? x + w - tw : x;
    ctx.fillStyle = p.accent; round(ctx, bx, y, tw, s * 1.9, s * 0.95); ctx.fill();
    ctx.fillStyle = p.onAccent; ctx.textBaseline = 'middle'; ctx.textAlign = 'center'; ctx.direction = rtl ? 'rtl' : 'ltr';
    ctx.fillText(t, bx + tw / 2, y + s * 0.98);
    return y + s * 1.9 + s * 1.2;
  }
  const fmt = (n) => (Math.abs(n) >= 1000 ? n.toLocaleString('en-CA') : String(n));

  // ---------- the five kinds ----------
  function drawOne(ctx, v, W, H, p, o) {
    U = Math.min(W, H);
    const m = Math.round(U * 0.075);
    const rtl = RTL.test(`${v.title} ${v.body}`);
    const w = W - m * 2;
    backdrop(ctx, p, W, H, v.kind, o.n);
    header(ctx, p, W, m, o, rtl);
    const top = m * 1.9; const bottom = H - m * 1.5;
    // Measure first on a scratch canvas, then draw with the content centred in the free height.
    if (!o.measured) {
      const scratch = document.createElement('canvas'); scratch.width = W; scratch.height = H;
      const end = content(scratch.getContext('2d'), v, W, H, p, o, m, rtl, w, top, bottom);
      const shift = Math.max(0, (bottom - end) * 0.5);
      ctx.save(); ctx.translate(0, shift);
      content(ctx, v, W, H, p, o, m, rtl, w, top, bottom);
      ctx.restore();
    }
    footer(ctx, p, W, H, m, v, o);
  }
  function content(ctx, v, W, H, p, o, m, rtl, w, top, bottom) {
    let y = top;
    const tall = H / W;

    if (v.kind === 'cover') {
      y += H * 0.03;
      y = kicker(ctx, p, v.kicker, m, y, W, rtl, w);
      if (v.stat) {
        const sb = fit(ctx, v.stat, w, H * 0.26, Math.round(W * (tall > 1.1 ? 0.27 : 0.2)), 60, 900, 1);
        y = lines(ctx, sb, m, y, p.accent, false, w) + U * 0.005;
        if (v.stat_label) { const lb = fit(ctx, v.stat_label, w, H * 0.09, Math.round(U * 0.036), 22, 600, 1.25); y = lines(ctx, lb, m, y, p.soft, rtl, w) + H * 0.035; }
        ctx.fillStyle = p.accent; ctx.fillRect(rtl ? m + w - U * 0.09 : m, y, U * 0.09, Math.max(5, U * 0.007)); y += H * 0.04;
      }
      const room = bottom - y - (v.body ? H * 0.13 : 0);
      const tb = fit(ctx, v.title, w, room, Math.round(W * (v.stat ? 0.075 : 0.1)), 30, 850, 1.08);
      y = lines(ctx, tb, m, y, p.ink, rtl, w) + H * 0.025;
      if (v.body) { const bb = fit(ctx, v.body, w * 0.92, bottom - y, Math.round(U * 0.036), 20, 500, 1.35); y = lines(ctx, bb, m, y, p.soft, rtl, w * 0.92); }
    } else if (v.kind === 'chart') {
      y = kicker(ctx, p, v.kicker, m, y + H * 0.01, W, rtl, w);
      const tb = fit(ctx, v.title, w, H * 0.16, Math.round(U * 0.056), 26, 850, 1.1);
      y = lines(ctx, tb, m, y, p.ink, rtl, w) + H * 0.035;
      const items = v.items.filter((it) => it.value !== null);
      const max = Math.max(...items.map((it) => Math.abs(it.value)), 1);
      const area = bottom - y - H * 0.02;
      const row = Math.min(area / Math.max(items.length, 1), H * 0.11);
      const ls = Math.round(Math.min(U * 0.03, row * 0.32));
      items.forEach((it, i) => {
        const ry = y + i * row;
        ctx.font = `600 ${ls}px ${FONT}`; ctx.fillStyle = p.ink; ctx.textBaseline = 'top';
        ctx.direction = rtl ? 'rtl' : 'ltr'; ctx.textAlign = rtl ? 'right' : 'left';
        ctx.fillText(wrap(ctx, it.label, w * 0.8)[0], rtl ? m + w : m, ry);
        const by = ry + ls * 1.45; const bh = Math.max(10, row * 0.36);
        const valTxt = `${fmt(it.value)}${v.unit}`;
        ctx.font = `800 ${Math.round(bh * 0.8)}px ${FONT}`;
        const vw = ctx.measureText(valTxt).width + U * 0.025;
        const full = w - vw;
        const bw = Math.max(bh, full * (Math.abs(it.value) / max));
        ctx.fillStyle = p.card; round(ctx, m, by, full, bh, bh / 2); ctx.fill();
        ctx.fillStyle = i === 0 ? p.accent : p.accent2; ctx.globalAlpha = i === 0 ? 1 : 0.85;
        round(ctx, rtl ? m + full - bw : m, by, bw, bh, bh / 2); ctx.fill(); ctx.globalAlpha = 1;
        ctx.fillStyle = p.ink; ctx.textBaseline = 'middle'; ctx.direction = 'ltr'; ctx.textAlign = 'left';
        ctx.fillText(valTxt, rtl ? m + full + U * 0.02 : m + bw + U * 0.02, by + bh / 2);
      });
      y += items.length * row;
    } else if (v.kind === 'slide') {
      const num = String(o.n).padStart(2, '0');
      ctx.font = `900 ${Math.round(U * 0.15)}px ${FONT}`; ctx.fillStyle = p.accent; ctx.textBaseline = 'top';
      ctx.direction = 'ltr'; ctx.textAlign = rtl ? 'right' : 'left';
      ctx.fillText(num, rtl ? m + w : m, y); y += U * 0.17;
      const tb = fit(ctx, v.title, w, H * 0.22, Math.round(U * 0.07), 28, 850, 1.1);
      y = lines(ctx, tb, m, y, p.ink, rtl, w) + H * 0.03;
      if (v.body) { const bb = fit(ctx, v.body, w, H * 0.14, Math.round(U * 0.034), 20, 500, 1.35); y = lines(ctx, bb, m, y, p.soft, rtl, w) + H * 0.03; }
      const pts = v.items.slice(0, 5);
      const left = bottom - y;
      pts.forEach((it, i) => {
        const r = U * 0.022;
        const pb = fit(ctx, it.label, w - r * 3.4, left / Math.max(pts.length, 1) - H * 0.015, Math.round(U * 0.037), 18, 600, 1.3);
        const cx = rtl ? m + w - r : m + r; const cy = y + pb.size * 0.62;
        ctx.fillStyle = p.accent; ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = p.onAccent; ctx.lineWidth = r * 0.28; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
        ctx.beginPath(); ctx.moveTo(cx - r * 0.45, cy); ctx.lineTo(cx - r * 0.1, cy + r * 0.35); ctx.lineTo(cx + r * 0.5, cy - r * 0.35); ctx.stroke();
        y = lines(ctx, pb, rtl ? m : m + r * 3.4, y, p.ink, rtl, w - r * 3.4) + H * 0.018;
        void i;
      });
    } else if (v.kind === 'quote') {
      ctx.font = `900 ${Math.round(U * 0.3)}px Georgia, serif`; ctx.fillStyle = p.accent; ctx.textBaseline = 'top';
      ctx.direction = 'ltr'; ctx.textAlign = rtl ? 'right' : 'left';
      ctx.fillText(rtl ? '”' : '“', rtl ? m + w : m - U * 0.01, y - U * 0.02); y += U * 0.19;
      const qb = fit(ctx, v.body || v.title, w, bottom - y - H * 0.12, Math.round(U * 0.07), 26, 750, 1.2);
      y = lines(ctx, qb, m, y, p.ink, rtl, w) + H * 0.04;
      if (v.body && v.title) {
        ctx.fillStyle = p.accent; ctx.fillRect(rtl ? m + w - U * 0.06 : m, y + U * 0.018, U * 0.06, Math.max(4, U * 0.005));
        const ab = fit(ctx, v.title, w - U * 0.09, H * 0.08, Math.round(U * 0.03), 18, 700, 1.25);
        y = lines(ctx, ab, rtl ? m : m + U * 0.09, y, p.soft, rtl, w - U * 0.09);
      }
    } else { // cta: the closing card
      y = kicker(ctx, p, v.kicker, m, y, W, rtl, w);
      const tb = fit(ctx, v.title, w, H * 0.3, Math.round(U * 0.082), 30, 900, 1.06);
      y = lines(ctx, tb, m, y, p.ink, rtl, w) + H * 0.03;
      if (v.body) { const bb = fit(ctx, v.body, w * 0.9, H * 0.16, Math.round(U * 0.036), 20, 500, 1.35); y = lines(ctx, bb, m, y, p.soft, rtl, w * 0.9) + H * 0.045; }
      const btn = v.items[0]?.label || v.stat_label;
      if (btn) {
        const s = Math.round(U * 0.036);
        ctx.font = `800 ${s}px ${FONT}`;
        const bw = Math.min(w, ctx.measureText(btn).width + s * 2.4); const bh = s * 2.5;
        const bx = rtl ? m + w - bw : m;
        ctx.fillStyle = p.accent; round(ctx, bx, y, bw, bh, bh / 2); ctx.fill();
        ctx.fillStyle = p.onAccent; ctx.textBaseline = 'middle'; ctx.textAlign = 'center'; ctx.direction = rtl ? 'rtl' : 'ltr';
        ctx.fillText(btn, bx + bw / 2, y + bh / 2);
        y += bh;
      }
    }
    return y;
  }

  const logoCache = new Map();
  function loadLogo(src) {
    if (!src) return Promise.resolve(null);
    if (!logoCache.has(src)) logoCache.set(src, new Promise((res) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => res(null); i.src = src; }));
    return logoCache.get(src);
  }
  async function draw(canvas, v, o = {}) {
    const size = SIZES[o.size] ?? SIZES.portrait;
    const p = PALETTES[o.palette] ?? PALETTES.navy;
    canvas.width = size.w; canvas.height = size.h;
    const ctx = canvas.getContext('2d');
    if (document.fonts?.ready) await document.fonts.ready;
    const logo = await loadLogo(o.logoSrc);
    drawOne(ctx, v, size.w, size.h, p, { brand: o.brand ?? '', logo, n: o.n ?? 1, total: o.total ?? 1 });
    return canvas;
  }
  const toPng = (canvas) => new Promise((res) => canvas.toBlob(res, 'image/png'));

  // ---------- the panel under the post: preview, edit, download ----------
  function el(tag, attrs = {}, ...kids) {
    const e = document.createElement(tag);
    for (const [k, val] of Object.entries(attrs)) {
      if (val === null || val === undefined || val === false) continue;
      if (k.startsWith('on')) e.addEventListener(k.slice(2), val); else if (k === 'value') e.value = val; else e.setAttribute(k, val === true ? '' : val);
    }
    for (const k of kids.flat()) if (k !== null && k !== undefined && k !== false) e.append(k instanceof Node ? k : String(k));
    return e;
  }
  const itemsText = (v) => v.items.map((it) => (it.value === null ? it.label : `${it.label}: ${it.value}`)).join('\n');
  const parseItems = (t) => String(t).split('\n').map((l) => l.trim()).filter(Boolean).map((l) => { const m = /^(.*?)[:：]\s*(-?[\d.,]+)\s*%?$/.exec(l); return m ? { label: m[1], value: Number(m[2].replace(/,/g, '')) } : { label: l, value: null }; });

  function panel({ visuals, look = {}, brand = '', logoSrc = null, editable = false, onChange = () => {}, save }) {
    let list = normalize(visuals);
    let lk = { palette: PALETTES[look.palette] ? look.palette : 'navy', size: SIZES[look.size] ? look.size : 'portrait' };
    const root = el('section', { class: 'vi-panel' });
    const changed = () => onChange(list, lk);
    const opts = (n) => ({ ...lk, brand, logoSrc, n, total: list.length });

    function render() {
      const grid = el('ul', { class: 'vi-grid' });
      list.forEach((v, i) => {
        const c = el('canvas', { class: 'vi-canvas', role: 'img', 'aria-label': `${KIND_LABEL[v.kind]}: ${v.title || v.stat}` });
        draw(c, v, opts(i + 1));
        const dl = el('button', { type: 'button', onclick: async () => { const b = await toPng(await draw(document.createElement('canvas'), v, opts(i + 1))); save(`image-${i + 1}-${v.kind}.png`, b); } }, 'Download');
        const ed = editable ? el('button', { type: 'button', onclick: () => editOne(i) }, 'Edit words') : null;
        const rm = editable ? el('button', { type: 'button', class: 'danger', onclick: () => { list.splice(i, 1); changed(); render(); } }, 'Remove') : null;
        grid.append(el('li', { class: 'vi-item' }, c, el('div', { class: 'vi-meta' }, el('strong', {}, `${i + 1}. ${KIND_LABEL[v.kind]}`), v.source ? el('span', { class: 'vi-src' }, `Numbers from: ${v.source}`) : null), el('div', { class: 'vi-actions' }, dl, ed, rm)));
      });
      const pal = el('select', { 'aria-label': 'Colours', onchange: (e) => { lk.palette = e.target.value; changed(); render(); } }, Object.entries(PALETTES).map(([k, x]) => el('option', { value: k, selected: k === lk.palette }, x.name)));
      const siz = el('select', { 'aria-label': 'Size', onchange: (e) => { lk.size = e.target.value; changed(); render(); } }, Object.entries(SIZES).map(([k, x]) => el('option', { value: k, selected: k === lk.size }, x.label)));
      const all = el('button', { type: 'button', class: 'primary', onclick: async () => { for (let i = 0; i < list.length; i += 1) { const b = await toPng(await draw(document.createElement('canvas'), list[i], opts(i + 1))); save(`image-${i + 1}-${list[i].kind}.png`, b); await new Promise((r) => setTimeout(r, 350)); } } }, `Download all ${list.length} (PNG)`);
      const hasNumbers = list.some((v) => v.stat || v.items.some((it) => it.value !== null));
      root.replaceChildren(
        el('div', { class: 'vi-head' }, el('h3', {}, '🖼 Images for this post'), el('span', { class: 'hint' }, 'Designed by Claude from the post: a cover, chart, slides and a closing card. Post them together as a carousel, or pick one.')),
        hasNumbers ? el('p', { class: 'vi-warn', role: 'note' }, '⚠ Check every number and its source before posting. Claude writes the numbers it knows, and they can be out of date.') : null,
        el('div', { class: 'vi-controls' }, el('label', {}, 'Colours ', pal), el('label', {}, 'Size ', siz), list.length ? all : null),
        list.length ? grid : el('p', { class: 'hint' }, 'No images yet.'),
      );
    }
    function editOne(i) {
      const v = list[i];
      const f = {
        kicker: el('input', { value: v.kicker, maxlength: 40 }), title: el('textarea', { rows: 2, value: v.title, maxlength: 110 }),
        body: el('textarea', { rows: 3, value: v.body, maxlength: 260 }), stat: el('input', { value: v.stat, maxlength: 14 }),
        stat_label: el('input', { value: v.stat_label, maxlength: 80 }), items: el('textarea', { rows: 5, value: itemsText(v) }),
        unit: el('input', { value: v.unit, maxlength: 12 }), source: el('input', { value: v.source, maxlength: 120 }),
      };
      const row = (label, x, hint) => el('label', { class: 'vi-field' }, el('span', {}, label), x, hint ? el('span', { class: 'hint' }, hint) : null);
      const dlg = el('dialog', { class: 'vi-dialog', 'aria-label': 'Edit the words on this image' });
      const close = () => { dlg.close(); dlg.remove(); };
      const ok = el('button', { type: 'button', class: 'primary', onclick: () => {
        list[i] = normalize([{ kind: v.kind, kicker: f.kicker.value, title: f.title.value, body: f.body.value, stat: f.stat.value, stat_label: f.stat_label.value, items: parseItems(f.items.value), unit: f.unit.value, source: f.source.value }])[0] ?? v;
        close(); changed(); render();
      } }, 'Save');
      dlg.append(el('h2', {}, `Edit image ${i + 1} (${KIND_LABEL[v.kind]})`),
        row('Small label on top', f.kicker), row('Title', f.title), row('Text', f.body),
        v.kind === 'cover' ? [row('Big number', f.stat, 'e.g. 6.8%'), row('Under the number', f.stat_label)] : null,
        v.kind === 'chart' ? [row('Bars (one per line, “Name: number”)', f.items), row('Unit after the numbers', f.unit, 'e.g. % or k')] : null,
        v.kind === 'slide' ? row('Points (one per line)', f.items) : null,
        v.kind === 'cta' ? row('Button text (first line)', f.items) : null,
        row('Source of the numbers', f.source, 'e.g. Statistics Canada, Labour Force Survey, November 2026'),
        el('div', { class: 'row' }, ok, el('button', { type: 'button', onclick: close }, 'Cancel')));
      document.body.append(dlg); dlg.showModal();
    }
    render();
    return root;
  }

  return { KINDS, PALETTES, SIZES, normalize, draw, toPng, panel };
})();
