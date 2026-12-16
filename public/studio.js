'use strict';
// Social Desk Studio: designs a poster and a short vertical video (reel) for a social post, right in the
// browser. The design is a small JSON "spec" (headline, lines, colours, layout, scenes) that Claude or a
// template writes and the person edits; the same spec always draws the same poster, so only the spec is
// stored. Nothing is posted: the person downloads the poster or video and posts it with the caption.
// Shared, unchanged, by the web edition (public/studio.js) and the in-Claude edition (studio.js).
window.SocialDeskStudio = (() => {
  const THEMES = {
    indigo: { name: 'Indigo', bg: ['#312e81', '#6366f1'], accent: '#fbbf24', ink: '#ffffff', onAccent: '#1e1b4b' },
    sunset: { name: 'Sunset', bg: ['#9a3412', '#f97316'], accent: '#fef08a', ink: '#ffffff', onAccent: '#7c2d12' },
    forest: { name: 'Forest', bg: ['#064e3b', '#10b981'], accent: '#fde68a', ink: '#ffffff', onAccent: '#064e3b' },
    ocean: { name: 'Ocean', bg: ['#0c4a6e', '#0ea5e9'], accent: '#fef3c7', ink: '#ffffff', onAccent: '#0c4a6e' },
    berry: { name: 'Berry', bg: ['#831843', '#db2777'], accent: '#fde68a', ink: '#ffffff', onAccent: '#831843' },
    night: { name: 'Night', bg: ['#0f172a', '#334155'], accent: '#facc15', ink: '#ffffff', onAccent: '#0f172a' },
    cream: { name: 'Cream', bg: ['#fff7ed', '#fed7aa'], accent: '#c2410c', ink: '#1c1917', onAccent: '#ffffff' },
  };
  const LAYOUTS = { bold: 'Bold', card: 'Card', split: 'Split' };
  const FORMATS = {
    square: { w: 1080, h: 1080, label: 'Square 1:1 · Instagram, Facebook' },
    portrait: { w: 1080, h: 1350, label: 'Portrait 4:5 · Instagram feed' },
    story: { w: 1080, h: 1920, label: 'Story 9:16 · Stories, Reels, TikTok' },
    wide: { w: 1200, h: 628, label: 'Wide · LinkedIn, X, Facebook link' },
  };
  const FONT = '"Inter", system-ui, -apple-system, "Segoe UI", Tahoma, Arial, sans-serif';
  const POSTER_WORDS = /\b(images?|photos?|pictures?|posters?|flyers?|banners?|graphics?|visuals?)\b|عکس|تصویر|پوستر|بنر|اعلان|گرافیک|فوتو/i;
  const CARTOON_WORDS = /\b(cartoons?|cartoony|animated|animation|comic|illustrat\w*|drawing|drawn|anime|kawaii)\b|کارتون|کارتونی|کارتونیک|انیمیشن|نقاشی|کمیک/i;
  // "make it a cartoon" → cartoon picture; anything else → a real-looking photo.
  const NOT_CARTOON = /\b(?:not|no|non|without|never)[\s-]+(?:an?\s+|a\s+)?(?:cartoon\w*|animated|animation|comic\w*|drawing|drawn|illustrat\w*)|(?:نه|بدون|غیر)\s*(?:\S+\s+)?(?:کارتون\S*|انیمیشن\S*|نقاشی\S*|کمیک\S*)|(?:کارتون\S*|نقاشی\S*)\s+(?:نباشد|نباشه|نه|نکن\S*|نساز\S*)/gi;
  const pictureStyle = (text) => (CARTOON_WORDS.test(String(text ?? '').replace(NOT_CARTOON, ' ')) ? 'cartoon' : 'photo');
  const VIDEO_WORDS = /\b(videos?|reels?|clips?|shorts|tiktok|animation)\b|ویدیو|ویدئو|ریل|ریلز|کلیپ|فیلم/i;

  // What the request asks for: "post with a photo" → poster; "make a reel" → video.
  const wants = (text) => ({ poster: POSTER_WORDS.test(String(text ?? '')), video: VIDEO_WORDS.test(String(text ?? '')) });
  const clip = (s, n) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return [...t].length > n ? `${[...t].slice(0, n - 1).join('').replace(/\s+\S*$/, '')}…` : t; };
  const isRtl = (s) => /[֐-ࣿ]/.test(String(s ?? ''));
  const hashOf = (s) => [...String(s)].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);

  // A poster from the post text alone (no AI): first sentence as headline, the rest as the line under it.
  function fromPost({ text = '', hashtags = '' } = {}) {
    const clean = String(text).replace(/#[\p{L}\p{N}_]+/gu, '').replace(/^[\s:：\-–—]+/, '').replace(/https?:\/\/\S+/g, '').replace(/\s+/g, ' ').trim();
    const sentences = clean.split(/(?<=[.!?؟])\s+/).filter(Boolean);
    const first = sentences[0] ?? clean;
    const words = first.split(' ');
    // "Winter sale: 15% off …" → headline "Winter sale", the rest under it.
    const cut = first.match(/^(.{4,60}?)\s*[:：—–-]\s+(.+)$/u);
    const head = cut && cut[1].split(' ').length <= 8 ? cut[1] : words.length > 9 ? words.slice(0, 8).join(' ') : first.replace(/[.!]$/, '');
    const rest = cut && cut[1].split(' ').length <= 8 ? [cut[2], ...sentences.slice(1)].join(' ') : sentences.slice(1).join(' ') || (words.length > 9 ? words.slice(8).join(' ') : '');
    const headline = clip(head, 60);
    const sub = clip(rest, 110);
    const badge = (clean.match(/\b\d{1,3}\s?%(?:\s?off\b)?|[\d۰-۹]{1,3}\s?[%٪]|\$\s?\d[\d,.]*/i) ?? clean.match(/\b(?:free|new|sale)\b|رایگان|جدید|تخفیف/i))?.[0]?.toUpperCase() ?? '';
    const cta = clean.match(/\b(shop now|book now|order now|call us|visit us|learn more|sign up|join us|register|get yours)\b|همین حالا|تماس بگیرید|ثبت نام/i)?.[0] ?? '';
    const keys = Object.keys(THEMES);
    const scenes = sentences.slice(0, 4).map((s) => clip(s, 70));
    return normalize({ headline, sub, badge, cta, theme: keys[hashOf(clean + hashtags) % keys.length], layout: 'bold', scenes, art: pickArt(`${clean} ${hashtags}`), picture: clip(clean, 300), style: pictureStyle(text) });
  }
  // ---------- pictures: a built-in scene, a drawing by Claude (SVG), or the person's own photo ----------
  const SCN = () => window.SocialDeskScenes ?? null;
  const SVG_TAGS = new Set(['svg', 'g', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'defs', 'lineargradient', 'radialgradient', 'stop', 'title', 'desc']);
  // Only plain shapes are kept: no scripts, links, styles, text, images, entities or outside addresses.
  function safeSvg(x) {
    const t = String(x ?? '').trim();
    if (!/^<svg[\s>]/i.test(t) || !/<\/svg>$/i.test(t) || t.length > 60000) return '';
    if (/<!|<\?|&|javascript:|href|\bon[a-z]+\s*=|style|<script|<text|<image|<use|<foreign|data:|@import/i.test(t)) return '';
    if (/url\(\s*[^#\s]/i.test(t)) return '';
    for (const m of t.matchAll(/<\/?([a-zA-Z][\w:-]*)/g)) if (!SVG_TAGS.has(m[1].toLowerCase())) return '';
    return /xmlns=/.test(t.slice(0, 300)) ? t : t.replace(/^<svg/i, '<svg xmlns="http://www.w3.org/2000/svg"');
  }
  const safePhoto = (p) => (typeof p === 'string' && p.length <= 290000 && /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(p) ? p : '');
  const svgUrl = (svg) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  // Search words for a real photo, when Claude has not written them: from the subject of the post.
  const QUERY = { interview: 'job interview office', team: 'business team meeting', space: 'rocket launch space', airplane: 'airplane flight sky', sale: 'shopping bags store', food: 'cafe coffee food', home: 'modern house windows', education: 'students classroom', nature: 'green nature landscape', celebration: 'celebration party', delivery: 'delivery truck parcels', tech: 'smartphone laptop app', health: 'doctor clinic patient' };
  // No stand-in drawings: until a real photo (or a cartoon that was asked for) is there, the poster is a clean design.
  const pickArt = () => 'none';
  const subjectOf = (text) => SCN()?.pick(text) ?? null;

  // Keeps a spec (from Claude, a template or a stored record) within safe sizes and known choices.
  function normalize(d = {}) {
    const s = d && typeof d === 'object' ? d : {};
    const scenes = (Array.isArray(s.scenes) ? s.scenes : []).map((x) => clip(typeof x === 'string' ? x : x?.text ?? x?.title ?? '', 80)).filter(Boolean).slice(0, 5);
    const headline = clip(s.headline, 70) || 'Your headline';
    const sub = clip(s.sub, 140);
    const svg = safeSvg(s.svg);
    const photo = safePhoto(s.photo);
    let art = String(s.art ?? '');
    const keys = SCN()?.keys ?? [];
    if (!(art === 'none' || (art === 'ai' && svg) || (art === 'photo' && photo) || keys.includes(art))) art = pickArt(`${headline} ${sub} ${scenes.join(' ')}`);
    return {
      headline,
      sub,
      cta: clip(s.cta, 28),
      badge: clip(s.badge, 16),
      theme: THEMES[s.theme] ? s.theme : 'indigo',
      layout: LAYOUTS[s.layout] ? s.layout : 'bold',
      scenes,
      art,
      ...(svg ? { svg } : {}),
      ...(photo ? { photo } : {}),
      picture: clip(s.picture, 400),
      style: s.style === 'cartoon' ? 'cartoon' : 'photo',
      query: clip(s.query, 80) || QUERY[subjectOf(`${headline} ${sub} ${scenes.join(' ')}`)] || '',
      ...(photo && s.credit && /^https:\/\/(www\.)?pexels\.com\//.test(String(s.credit.url ?? '')) ? { credit: { name: clip(s.credit.name, 80), url: String(s.credit.url).slice(0, 300) } } : {}),
    };
  }
  // The picture of a spec as an image address, or null for "no picture".
  function artSrc(spec) {
    const s = normalize(spec);
    if (s.art === 'none') return null;
    if (s.art === 'photo') return s.photo;
    if (s.art === 'ai') return svgUrl(s.svg);
    const svg = SCN()?.svg(s.art);
    return svg ? svgUrl(svg) : null;
  }
  const artCache = new Map();
  function loadArt(spec) {
    const src = artSrc(spec);
    if (!src) return Promise.resolve(null);
    if (!artCache.has(src)) {
      if (artCache.size > 40) artCache.delete(artCache.keys().next().value);
      artCache.set(src, new Promise((res) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => res(null); i.src = src; }));
    }
    return artCache.get(src);
  }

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
  // Largest font size (between max and min) at which the text fits the box.
  function fit(ctx, text, maxW, maxH, max, min, weight = 800, lh = 1.12) {
    for (let size = max; size >= min; size -= 2) {
      ctx.font = `${weight} ${size}px ${FONT}`;
      const lines = wrap(ctx, text, maxW);
      if (lines.length * size * lh <= maxH && lines.every((l) => ctx.measureText(l).width <= maxW)) return { size, lines, lh, weight };
    }
    ctx.font = `${weight} ${min}px ${FONT}`;
    return { size: min, lines: wrap(ctx, text, maxW), lh, weight };
  }
  function drawLines(ctx, block, x, y, align, color) {
    ctx.font = `${block.weight} ${block.size}px ${FONT}`;
    ctx.fillStyle = color; ctx.textAlign = align; ctx.textBaseline = 'top';
    block.lines.forEach((l, i) => ctx.fillText(l, x, y + i * block.size * block.lh));
    return y + block.lines.length * block.size * block.lh;
  }
  function roundRect(ctx, x, y, w, h, r) { ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); }
  function background(ctx, W, H, th, t = 0) {
    const g = ctx.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, th.bg[0]); g.addColorStop(1, th.bg[1]);
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    const m = Math.min(W, H);
    ctx.globalAlpha = th.ink === '#ffffff' ? 0.12 : 0.18;
    ctx.fillStyle = th.ink === '#ffffff' ? '#ffffff' : th.accent;
    const circ = (cx, cy, r) => { ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill(); };
    circ(W * (0.92 + 0.03 * Math.sin(t * 0.9)), H * (0.08 + 0.02 * Math.cos(t * 0.7)), m * 0.32);
    circ(W * (0.05 + 0.03 * Math.cos(t * 0.6)), H * (0.95 - 0.02 * Math.sin(t * 0.8)), m * 0.4);
    ctx.globalAlpha = 1;
  }
  function badge(ctx, W, H, th, text, at) {
    if (!text) return;
    const m = Math.min(W, H);
    const r = m * 0.12;
    const cx = at?.x ?? W - r - m * 0.07;
    const cy = at?.y ?? r + m * 0.07;
    ctx.fillStyle = th.accent; ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
    const b = fit(ctx, text, r * 1.6, r * 1.3, Math.round(r * 0.55), 14, 900, 1.05);
    drawLines(ctx, b, cx, cy - (b.lines.length * b.size * b.lh) / 2, 'center', th.onAccent);
  }
  function pill(ctx, x, y, text, th, size, align = 'center') {
    if (!text) return y;
    ctx.font = `800 ${size}px ${FONT}`;
    const w = ctx.measureText(text).width + size * 1.6;
    const h = size * 2.1;
    const left = align === 'center' ? x - w / 2 : align === 'right' ? x - w : x;
    ctx.fillStyle = th.accent; roundRect(ctx, left, y, w, h, h / 2); ctx.fill();
    ctx.fillStyle = th.onAccent; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(text, left + w / 2, y + h / 2 + 1);
    return y + h;
  }
  function brandRow(ctx, W, H, color, brand, logo, cx = W / 2) {
    if (!brand && !logo) return;
    const m = Math.min(W, H);
    const size = Math.round(m * 0.034);
    const y = H - m * 0.075;
    ctx.font = `700 ${size}px ${FONT}`;
    const tw = brand ? ctx.measureText(brand).width : 0;
    const ls = logo ? size * 1.9 : 0;
    const total = tw + (logo ? ls + size * 0.5 : 0);
    let x = cx - total / 2;
    if (logo) { try { const r = Math.min(ls / logo.width, ls / logo.height); ctx.drawImage(logo, x, y - (logo.height * r) / 2, logo.width * r, logo.height * r); } catch { /* skip the logo */ } x += ls + size * 0.5; }
    if (brand) { ctx.fillStyle = color; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillText(brand, x, y); }
  }

  function cover(ctx, img, x, y, w, h, zoom = 1) {
    const r = Math.max(w / img.width, h / img.height) * zoom;
    const iw = img.width * r;
    const ih = img.height * r;
    ctx.save(); ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
    ctx.drawImage(img, x + (w - iw) / 2, y + (h - ih) / 2, iw, ih);
    ctx.restore();
  }
  // Headline, accent bar, line under it and button, fitted into a box.
  function textBlock(ctx, s, th, box, o) {
    const m = o.m;
    const ctaH = s.cta ? m * 0.036 * 2.1 + m * 0.03 : 0;
    const room = Math.max(m * 0.1, box.h - ctaH - m * 0.05);
    const hd = fit(ctx, s.headline, box.w, room * (s.sub ? 0.66 : 1), o.maxHead, 18);
    const used = hd.lines.length * hd.size * hd.lh;
    const sb = s.sub ? fit(ctx, s.sub, box.w, Math.max(m * 0.05, room - used), o.maxSub ?? Math.round(m * 0.04), 13, 500, 1.28) : null;
    const blockH = used + m * 0.035 + (sb ? sb.lines.length * sb.size * sb.lh + m * 0.015 : 0) + ctaH;
    const x = o.align === 'center' ? box.x + box.w / 2 : o.align === 'right' ? box.x + box.w : box.x;
    let y = o.anchor === 'bottom' ? box.y + box.h - blockH : box.y + Math.max(0, (box.h - blockH) / 2);
    y = drawLines(ctx, hd, x, y, o.align, o.ink);
    const bw = m * 0.1;
    ctx.fillStyle = th.accent; ctx.fillRect(o.align === 'center' ? x - bw / 2 : o.align === 'right' ? x - bw : x, y + m * 0.012, bw, m * 0.01);
    y += m * 0.035;
    if (sb) y = drawLines(ctx, sb, x, y + m * 0.015, o.align, o.subInk ?? o.ink);
    if (s.cta) pill(ctx, x, y + m * 0.03, s.cta, th, Math.round(m * 0.036), o.align);
  }
  // A poster with a picture: the scene or drawing above (or beside) the words, or a full photo under them.
  function drawWithArt(ctx, s, th, W, H, opts, rtl) {
    const m = Math.min(W, H);
    const pad = m * 0.08;
    const wide = W / H > 1.4;
    const side = rtl ? 'right' : 'left';
    if (s.art === 'photo') {
      if (s.layout === 'bold' || wide) {
        // Full photo, with the words in large white type on a deep band of the theme colour at the bottom.
        cover(ctx, opts.art, 0, 0, W, H);
        const dark = th.ink === '#ffffff' ? th.bg[0] : '#1c1917';
        const rgb = (a) => { const n = parseInt(dark.slice(1), 16); return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`; };
        const g = ctx.createLinearGradient(0, H * (wide ? 0.25 : 0.5), 0, H);
        g.addColorStop(0, rgb(0)); g.addColorStop(0.35, rgb(0.78)); g.addColorStop(0.6, rgb(0.96)); g.addColorStop(1, rgb(1));
        ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
        const top = H * (wide ? 0.4 : H / W > 1.6 ? 0.6 : 0.58);
        textBlock(ctx, s, th, { x: pad, y: top, w: W - pad * 2, h: H - top - m * 0.13 }, { m, align: wide ? side : 'center', anchor: 'bottom', ink: '#ffffff', subInk: 'rgba(255,255,255,.88)', maxHead: Math.round(m * (wide ? 0.1 : 0.115)), maxSub: Math.round(m * 0.045) });
        badge(ctx, W, H, th, s.badge);
        brandRow(ctx, W, H, 'rgba(255,255,255,.85)', opts.brand, opts.logo);
        return;
      }
      const ph = H * (H / W > 1.6 ? 0.58 : 0.6);
      if (s.layout === 'card') {
        // Photo in a framed window at the top, words on a white card below.
        const fr = m * 0.045;
        ctx.save(); roundRect(ctx, fr, fr, W - fr * 2, ph - fr, m * 0.035); ctx.clip(); cover(ctx, opts.art, fr, fr, W - fr * 2, ph - fr); ctx.restore();
        const cy = ph + m * 0.03;
        const ch = H - cy - m * 0.14;
        ctx.fillStyle = '#ffffff'; roundRect(ctx, fr, cy, W - fr * 2, ch, m * 0.035); ctx.fill();
        textBlock(ctx, s, th, { x: pad, y: cy + m * 0.03, w: W - pad * 2, h: ch - m * 0.06 }, { m, align: 'center', ink: '#111827', subInk: '#374151', maxHead: Math.round(m * 0.085) });
        badge(ctx, W, H, th, s.badge, { x: W - m * 0.16, y: m * 0.16 });
        brandRow(ctx, W, H, th.ink, opts.brand, opts.logo);
        return;
      }
      // Split: photo above a slanted band in the theme colour that carries the words.
      cover(ctx, opts.art, 0, 0, W, ph + m * 0.06);
      const gr = ctx.createLinearGradient(0, ph - m * 0.1, 0, H);
      gr.addColorStop(0, th.bg[0]); gr.addColorStop(1, th.bg[1]);
      ctx.fillStyle = gr;
      ctx.beginPath(); ctx.moveTo(0, ph + m * 0.06); ctx.lineTo(W, ph - m * 0.06); ctx.lineTo(W, H); ctx.lineTo(0, H); ctx.closePath(); ctx.fill();
      ctx.fillStyle = th.accent; ctx.beginPath(); ctx.moveTo(0, ph + m * 0.06); ctx.lineTo(W, ph - m * 0.06); ctx.lineTo(W, ph - m * 0.045); ctx.lineTo(0, ph + m * 0.075); ctx.closePath(); ctx.fill();
      textBlock(ctx, s, th, { x: pad, y: ph + m * 0.09, w: W - pad * 2, h: H - ph - m * 0.23 }, { m, align: side, ink: th.ink, maxHead: Math.round(m * 0.09) });
      badge(ctx, W, H, th, s.badge);
      brandRow(ctx, W, H, th.ink, opts.brand, opts.logo);
      return;
    }
    let art;
    let text;
    let card = false;
    if (wide) {
      const A = H * 0.94;
      art = { x: rtl ? m * 0.03 : W - A - m * 0.03, y: (H - A) / 2, s: A };
      text = { x: rtl ? A + m * 0.08 : pad, y: pad * 0.8, w: W - A - pad - m * 0.08, h: H - pad * 1.6 - m * 0.06 };
    } else if (s.layout === 'split') {
      const top = pad * 0.9;
      const tH = H * 0.33;
      text = { x: pad, y: top, w: W - pad * 2, h: tH };
      const A = Math.min(W * 0.9, H - top - tH - m * 0.11);
      art = { x: (W - A) / 2, y: top + tH, s: A };
    } else {
      const story = H / W > 1.6;
      const A = story ? W * 0.94 : Math.min(W * 0.86, H * 0.56);
      const ay = story ? H * 0.1 : m * 0.03;
      art = { x: (W - A) / 2, y: ay, s: A };
      card = s.layout === 'card';
      const ty = ay + A + (card ? 0 : m * 0.005);
      text = { x: pad, y: ty, w: W - pad * 2, h: H - ty - m * (card ? 0.17 : 0.13) };
    }
    ctx.drawImage(opts.art, art.x, art.y, art.s, art.s);
    let ink = th.ink;
    let subInk = th.ink;
    if (card) {
      ctx.fillStyle = '#ffffff'; ctx.shadowColor = 'rgba(0,0,0,.25)'; ctx.shadowBlur = m * 0.04;
      roundRect(ctx, text.x - m * 0.03, text.y - m * 0.035, text.w + m * 0.06, text.h + m * 0.06, m * 0.035); ctx.fill(); ctx.shadowBlur = 0;
      ink = '#111827'; subInk = '#374151';
    }
    const tall = H / W > 1.6;
    textBlock(ctx, s, th, text, { m, align: wide ? side : 'center', ink, subInk, maxHead: Math.round(m * (wide ? 0.1 : tall ? 0.12 : 0.088)), maxSub: Math.round(m * (tall ? 0.055 : 0.04)) });
    const bAt = wide ? { x: rtl ? W - m * 0.17 : art.x + m * 0.14, y: m * 0.17 } : s.layout === 'split' ? { x: art.x + art.s - m * 0.1, y: art.y + m * 0.12 } : undefined;
    badge(ctx, W, H, th, s.badge, bAt);
    brandRow(ctx, W, H, th.ink, opts.brand, opts.logo, wide ? text.x + text.w / 2 : W / 2);
  }

  // The poster itself. opts: { format, brand, logo (loaded image), art (loaded picture; see paint) }.
  function drawPoster(canvas, spec, opts = {}) {
    const s = normalize(spec);
    const th = THEMES[s.theme];
    const f = FORMATS[opts.format] ?? FORMATS.square;
    const W = (canvas.width = f.w);
    const H = (canvas.height = f.h);
    const ctx = canvas.getContext('2d');
    const rtl = isRtl(`${s.headline} ${s.sub}`);
    ctx.direction = rtl ? 'rtl' : 'ltr';
    const m = Math.min(W, H);
    const pad = m * 0.09;
    const wide = W / H > 1.4;
    background(ctx, W, H, th);
    if (opts.art && s.art !== 'none') { drawWithArt(ctx, s, th, W, H, opts, rtl); return canvas; }
    if (s.layout === 'card') {
      const cw = W - pad * 2;
      const ch = H * (wide ? 0.7 : 0.62);
      const cy = (H - ch) / 2 - m * 0.03;
      ctx.fillStyle = '#ffffff'; ctx.shadowColor = 'rgba(0,0,0,.25)'; ctx.shadowBlur = m * 0.04; roundRect(ctx, pad, cy, cw, ch, m * 0.04); ctx.fill(); ctx.shadowBlur = 0;
      const inner = cw - m * 0.12;
      const hd = fit(ctx, s.headline, inner, ch * 0.45, Math.round(m * 0.1), 24);
      let y = cy + m * 0.07;
      y = drawLines(ctx, hd, W / 2, y, 'center', '#111827');
      if (s.sub) { const sb = fit(ctx, s.sub, inner, ch * 0.28, Math.round(m * 0.042), 16, 500, 1.3); y = drawLines(ctx, sb, W / 2, y + m * 0.03, 'center', '#374151'); }
      pill(ctx, W / 2, Math.min(y + m * 0.04, cy + ch - m * 0.13), s.cta, th, Math.round(m * 0.036));
      badge(ctx, W, H, th, s.badge, { x: pad + cw - m * 0.06, y: cy + ch - m * 0.02 });
      brandRow(ctx, W, H, th.ink, opts.brand, opts.logo);
    } else if (s.layout === 'split') {
      const cut = H * 0.56;
      ctx.fillStyle = th.ink === '#ffffff' ? '#ffffff' : '#1c1917';
      ctx.beginPath(); ctx.moveTo(0, cut + m * 0.06); ctx.lineTo(W, cut - m * 0.06); ctx.lineTo(W, H); ctx.lineTo(0, H); ctx.closePath(); ctx.fill();
      const x = rtl ? W - pad : pad;
      const align = rtl ? 'right' : 'left';
      const hd = fit(ctx, s.headline, W - pad * 2 - (s.badge ? m * 0.2 : 0), cut - pad * 1.6, Math.round(m * 0.11), 24);
      drawLines(ctx, hd, x, Math.max(pad * 1.2, cut - m * 0.1 - hd.lines.length * hd.size * hd.lh), align, th.ink);
      const low = th.ink === '#ffffff' ? '#1f2937' : '#fafaf9';
      let y = cut + m * 0.1;
      if (s.sub) { const sb = fit(ctx, s.sub, W - pad * 2, H - y - m * 0.28, Math.round(m * 0.045), 16, 500, 1.3); y = drawLines(ctx, sb, x, y, align, low); }
      pill(ctx, x, y + m * 0.035, s.cta, th, Math.round(m * 0.036), align);
      badge(ctx, W, H, th, s.badge);
      brandRow(ctx, W, H, low, opts.brand, opts.logo);
    } else {
      const top = s.badge ? m * 0.33 : pad * 1.3;
      const hd = fit(ctx, s.headline, W - pad * 2, (H - top) * 0.48, Math.round(m * 0.13), 26);
      const sb = s.sub ? fit(ctx, s.sub, W - pad * 2.4, H * 0.2, Math.round(m * 0.048), 16, 500, 1.3) : null;
      const blockH = hd.lines.length * hd.size * hd.lh + (sb ? sb.lines.length * sb.size * sb.lh + m * 0.04 : 0) + (s.cta ? m * 0.12 : 0);
      let y = Math.max(top, (H - blockH) / 2 - m * 0.03);
      y = drawLines(ctx, hd, W / 2, y, 'center', th.ink);
      ctx.fillStyle = th.accent; ctx.fillRect(W / 2 - m * 0.06, y + m * 0.02, m * 0.12, m * 0.012);
      if (sb) y = drawLines(ctx, sb, W / 2, y + m * 0.05, 'center', th.ink);
      pill(ctx, W / 2, y + m * 0.045, s.cta, th, Math.round(m * 0.038));
      badge(ctx, W, H, th, s.badge);
      brandRow(ctx, W, H, th.ink, opts.brand, opts.logo);
    }
    return canvas;
  }
  // Loads the picture, then draws: use this when the picture matters (lists, downloads).
  const paint = (canvas, spec, opts = {}) => loadArt(spec).then((art) => drawPoster(canvas, spec, { ...opts, art }));
  const toPng = (canvas) => new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('The poster could not be made.'))), 'image/png'));

  // ---------- short video (reel) ----------
  const VIDEO_TYPES = [['video/mp4;codecs=avc1.42E01E', 'mp4'], ['video/mp4', 'mp4'], ['video/webm;codecs=vp9', 'webm'], ['video/webm', 'webm']];
  const videoType = () => (typeof MediaRecorder === 'undefined' ? null : VIDEO_TYPES.find(([t]) => MediaRecorder.isTypeSupported(t)) ?? null);
  const canRecord = () => !!videoType() && typeof HTMLCanvasElement !== 'undefined' && !!HTMLCanvasElement.prototype.captureStream;
  function reelPlan(spec) {
    const s = normalize(spec);
    const scenes = (s.scenes.length ? s.scenes : [s.sub].filter(Boolean)).slice(0, 4);
    const parts = [{ kind: 'title', text: s.headline, dur: 2.6 }, ...scenes.map((text) => ({ kind: 'line', text, dur: 2.6 })), { kind: 'end', dur: 3.2 }];
    let t = 0;
    for (const p of parts) { p.start = t; t += p.dur; }
    return { s, parts, total: t };
  }
  function drawReelFrame(canvas, plan, time, opts) {
    const { s, parts, total } = plan;
    const th = THEMES[s.theme];
    const W = canvas.width;
    const H = canvas.height;
    const ctx = canvas.getContext('2d');
    ctx.direction = isRtl(`${s.headline} ${s.sub} ${s.scenes.join(' ')}`) ? 'rtl' : 'ltr';
    const m = Math.min(W, H);
    background(ctx, W, H, th, time);
    const pic = opts.art && s.art !== 'none' ? opts.art : null;
    let ink = th.ink;
    // Where the words go: the whole screen, or under the picture.
    let zone = { y: 0, h: H };
    if (pic && s.art === 'photo') {
      cover(ctx, pic, 0, 0, W, H, 1.02 + 0.08 * (time / total));
      ctx.fillStyle = 'rgba(0,0,0,.45)'; ctx.fillRect(0, 0, W, H);
      ink = '#ffffff';
    } else if (pic) {
      const A = W * 0.86 * (1 + 0.03 * Math.sin(time * 0.8));
      const ay = H * 0.11 + Math.sin(time * 1.3) * m * 0.012;
      ctx.globalAlpha = Math.min(1, time / 0.5);
      ctx.drawImage(pic, (W - A) / 2, ay, A, A);
      ctx.globalAlpha = 1;
      const top = H * 0.11 + W * 0.86 + m * 0.03;
      zone = { y: top, h: H - top - m * 0.15 };
    }
    // Story-style progress bars at the top.
    const gap = 10;
    const bw = (W - m * 0.1 - gap * (parts.length - 1)) / parts.length;
    parts.forEach((p, i) => {
      const x = m * 0.05 + i * (bw + gap);
      const done = Math.max(0, Math.min(1, (time - p.start) / p.dur));
      ctx.fillStyle = 'rgba(255,255,255,.3)'; roundRect(ctx, x, m * 0.05, bw, 8, 4); ctx.fill();
      ctx.fillStyle = th.ink === '#ffffff' ? '#ffffff' : th.accent; roundRect(ctx, x, m * 0.05, Math.max(8, bw * done), 8, 4); ctx.fill();
    });
    const p = parts.find((x) => time >= x.start && time < x.start + x.dur) ?? parts[parts.length - 1];
    const local = time - p.start;
    const ease = (v) => 1 - (1 - Math.min(1, Math.max(0, v))) ** 3;
    const inA = ease(local / 0.6);
    const outA = p.kind === 'end' ? 1 : Math.min(1, Math.max(0, (p.dur - local) / 0.35));
    ctx.globalAlpha = Math.min(inA, outA);
    const lift = (1 - inA) * m * 0.08;
    const pad = m * 0.1;
    if (p.kind === 'end') {
      const hd = fit(ctx, s.headline, W - pad * 2, zone.h * (zone.y ? 0.45 : 0.3), Math.round(m * 0.12), 28);
      let y = (zone.y ? zone.y + zone.h * 0.04 : H * 0.36) + lift;
      y = drawLines(ctx, hd, W / 2, y, 'center', ink);
      if (s.badge) { ctx.globalAlpha = Math.min(1, ease((local - 0.3) / 0.5)); pill(ctx, W / 2, y + m * 0.05, s.badge, th, Math.round(m * 0.05)); y += m * 0.16; }
      if (s.cta) { ctx.globalAlpha = Math.min(1, ease((local - 0.6) / 0.5)); pill(ctx, W / 2, y + m * 0.06, s.cta, th, Math.round(m * 0.045)); }
      ctx.globalAlpha = 1;
      brandRow(ctx, W, H, ink, opts.brand, opts.logo);
    } else {
      const size = p.kind === 'title' ? Math.round(m * 0.12) : Math.round(m * 0.08);
      const b = fit(ctx, p.text, W - pad * 2, zone.h * (zone.y ? 0.85 : 0.5), size, 26, p.kind === 'title' ? 900 : 800, 1.15);
      const bh = b.lines.length * b.size * b.lh;
      drawLines(ctx, b, W / 2, zone.y + (zone.h - bh) / 2 + lift, 'center', ink);
      ctx.globalAlpha = 1;
      brandRow(ctx, W, H, ink, opts.brand, opts.logo);
    }
    ctx.globalAlpha = 1;
    return time < total;
  }
  // Records the reel in real time (about 10 to 16 seconds). Resolves { blob, ext, type, seconds }.
  function recordReel(spec, opts = {}) {
    const vt = videoType();
    if (!vt || !canRecord()) return Promise.reject(new Error('This browser cannot make videos. Try Chrome, Edge or Safari on a computer.'));
    const plan = reelPlan(spec);
    if (opts.art === undefined) return loadArt(spec).then((art) => recordReel(spec, { ...opts, art }));
    const canvas = document.createElement('canvas');
    canvas.width = 1080; canvas.height = 1920;
    drawReelFrame(canvas, plan, 0, opts);
    const stream = canvas.captureStream(30);
    const rec = new MediaRecorder(stream, { mimeType: vt[0], videoBitsPerSecond: 6_000_000 });
    const chunks = [];
    rec.ondataavailable = (e) => { if (e.data?.size) chunks.push(e.data); };
    return new Promise((resolve, reject) => {
      rec.onerror = (e) => reject(e.error ?? new Error('Recording failed.'));
      rec.onstop = () => resolve({ blob: new Blob(chunks, { type: vt[0].split(';')[0] }), ext: vt[1], type: vt[0].split(';')[0], seconds: plan.total });
      rec.start(250);
      const t0 = performance.now();
      const tick = () => {
        const t = (performance.now() - t0) / 1000;
        const more = drawReelFrame(canvas, plan, Math.min(t, plan.total), opts);
        opts.onProgress?.(Math.min(1, t / plan.total));
        if (more) setTimeout(tick, 1000 / 30); else setTimeout(() => rec.stop(), 200);
      };
      tick();
    });
  }

  // ---------- the panel shown in Posts ----------
  function el(tag, attrs, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs ?? {})) {
      if (v == null || v === false) continue;
      if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else if (k === 'class') e.className = v;
      else if (k === 'value') e.value = v;
      else if (k === 'checked') e.checked = !!v;
      else e.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat(3)) if (kid != null && kid !== false) e.append(kid instanceof Node ? kid : String(kid));
    return e;
  }
  const loadImage = (src) => new Promise((res) => { if (!src) { res(null); return; } const i = new Image(); i.onload = () => res(i); i.onerror = () => res(null); i.src = src; });
  const fileName = (s, ext) => `${(String(s).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 40) || 'social-desk')}.${ext}`;

  // A photo the person picks, made small enough to store with the post (JPEG, at most about 200 KB).
  function shrinkPhoto(file) {
    return new Promise((res, rej) => {
      if (!/^image\//.test(file?.type ?? '')) { rej(new Error('Choose a photo (JPG, PNG or WebP).')); return; }
      const r = new FileReader();
      r.onerror = () => rej(new Error('The photo could not be read.'));
      r.onload = () => shrinkSrc(r.result).then(res, rej);
      r.readAsDataURL(file);
    });
  }
  function shrinkSrc(src) {
    return new Promise((res, rej) => {
      {
        const i = new Image();
        i.onerror = () => rej(new Error('The photo could not be opened.'));
        i.onload = () => {
          for (const [side, q] of [[1080, 0.8], [1080, 0.65], [860, 0.6], [700, 0.55]]) {
            const k = Math.min(1, side / Math.max(i.width, i.height));
            const c = document.createElement('canvas');
            c.width = Math.round(i.width * k); c.height = Math.round(i.height * k);
            c.getContext('2d').drawImage(i, 0, 0, c.width, c.height);
            const url = c.toDataURL('image/jpeg', q);
            if (safePhoto(url)) { res(url); return; }
          }
          rej(new Error('The photo is too large.'));
        };
        i.src = src;
      }
    });
  }
  const NO_VIDEO = 'This app or browser cannot record video (the Claude phone app and some in-app browsers cannot). Open Social Desk in Chrome, Edge or Safari on a computer, or Chrome on Android, and press the video button again. The poster works everywhere.';

  // opts: { spec, media: {poster, video}, brand, logoSrc, editable, onChange(spec, media), save(filename, blob), caption(),
  //         format, makePicture(spec) → Promise<{kind:'image', data} | {kind:'svg', svg}, note?> (made automatically when the
  //         post has no picture yet), photoSearch (show the photo search words), autoVideo (make the reel at once) }
  function panel(opts) {
    let spec = normalize(opts.spec);
    const media = { poster: !!opts.media?.poster, video: !!opts.media?.video };
    let format = opts.format && FORMATS[opts.format] ? opts.format : 'square';
    let logo = null;
    let art = null;
    const changed = () => opts.onChange?.(spec, { ...media });
    const canvas = el('canvas', { class: 'st-canvas', role: 'img', 'aria-label': 'Poster preview' });
    // Ready-made designs (like templates): the same post in other layouts and colours, one click to use.
    const VARIANTS = [['bold', 'indigo'], ['card', 'sunset'], ['split', 'forest'], ['bold', 'night'], ['card', 'cream'], ['split', 'berry'], ['bold', 'ocean'], ['card', 'forest']];
    const designs = el('div', { class: 'st-designs', role: 'group', 'aria-label': 'Ready-made designs' });
    let designTimer = 0;
    const drawDesigns = () => {
      clearTimeout(designTimer);
      designTimer = setTimeout(() => {
        designs.replaceChildren(...VARIANTS.map(([lay, theme]) => {
          const c = el('canvas', { 'aria-hidden': 'true' });
          drawPoster(c, { ...spec, layout: lay, theme }, { format, brand: opts.brand, logo, art });
          const b = el('button', { type: 'button', class: 'st-design', 'aria-label': `Design: ${LAYOUTS[lay]}, ${THEMES[theme].name} colours`, 'aria-pressed': String(spec.layout === lay && spec.theme === theme),
            onclick: () => { spec = { ...spec, layout: lay, theme }; layout.value = lay; swatches.querySelectorAll('button').forEach((x, i) => x.setAttribute('aria-pressed', String(Object.keys(THEMES)[i] === theme))); designs.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b))); redraw(false); changed(); } }, c);
          return b;
        }));
      }, 250);
    };
    const redraw = (withDesigns = true) => { drawPoster(canvas, spec, { format, brand: opts.brand, logo, art }); if (withDesigns && opts.editable) drawDesigns(); canvas.setAttribute('aria-label', `Poster preview: ${spec.headline}${spec.sub ? `. ${spec.sub}` : ''}`); };
    const artReady = () => loadArt(spec).then((i) => { art = i; redraw(); });
    loadImage(opts.logoSrc).then((i) => { logo = i; redraw(); });
    const out = el('div', { class: 'st-out', role: 'status' });
    const videoBox = el('div', { class: 'st-video' });
    const fmt = el('select', { 'aria-label': 'Poster size', onchange: (e) => { format = e.target.value; redraw(); } }, Object.entries(FORMATS).map(([k, f]) => el('option', { value: k, selected: k === format }, f.label)));
    const swatches = el('div', { class: 'st-swatches', role: 'group', 'aria-label': 'Colours' }, Object.entries(THEMES).map(([k, t]) => {
      const b = el('button', { type: 'button', class: 'st-swatch', title: t.name, 'aria-label': `${t.name} colours`, 'aria-pressed': String(k === spec.theme), onclick: () => { spec = { ...spec, theme: k }; swatches.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b))); redraw(); changed(); } });
      b.style.background = `linear-gradient(135deg, ${t.bg[0]}, ${t.bg[1]})`;
      b.style.borderColor = t.accent;
      return b;
    }));
    const layout = el('select', { 'aria-label': 'Layout', onchange: (e) => { spec = { ...spec, layout: e.target.value }; redraw(); changed(); } }, Object.entries(LAYOUTS).map(([k, l]) => el('option', { value: k, selected: k === spec.layout }, `Layout: ${l}`)));
    const field = (key, label, max, area) => {
      const input = area ? el('textarea', { rows: 3, maxlength: String(max) }) : el('input', { maxlength: String(max) });
      input.value = key === 'scenes' ? spec.scenes.join('\n') : spec[key];
      const id = `st_${key}_${Math.random().toString(36).slice(2, 7)}`;
      input.id = id;
      input.addEventListener('input', () => { spec = normalize({ ...spec, [key]: key === 'scenes' ? input.value.split('\n') : input.value }); if (key !== 'scenes') redraw(); changed(); });
      return el('div', { class: key === 'scenes' || key === 'sub' ? 'st-full' : '' }, el('label', { for: id }, label), input);
    };
    const tick = (key, label) => el('label', { class: 'st-tick' }, el('input', { type: 'checkbox', checked: media[key], onchange: (e) => { media[key] = e.target.checked; changed(); } }), label);

    // The picture: made to match the post (a real-looking photo, or a cartoon when asked), the person's own photo, or none.
    const picIn = el('textarea', { rows: 2, maxlength: '400', 'aria-label': 'What the picture shows' });
    picIn.value = spec.picture;
    picIn.addEventListener('input', () => { spec = { ...spec, picture: picIn.value.slice(0, 400) }; changed(); });
    const styleSel = el('select', { 'aria-label': 'Picture style', onchange: (e) => { spec = { ...spec, style: e.target.value }; changed(); } },
      el('option', { value: 'photo', selected: spec.style === 'photo' }, 'Real-looking photo'), el('option', { value: 'cartoon', selected: spec.style === 'cartoon' }, 'Cartoon'));
    const qIn = el('input', { maxlength: '80', 'aria-label': 'Photo search words (English)', placeholder: 'e.g. job interview office' });
    qIn.value = spec.query;
    qIn.addEventListener('input', () => { spec = { ...spec, query: qIn.value.slice(0, 80) }; photoAt = 0; changed(); });
    const credit = el('p', { class: 'st-credit' });
    const showCredit = () => { credit.replaceChildren(...(spec.art === 'photo' && spec.credit ? ['Photo: ', el('a', { href: spec.credit.url, target: '_blank', rel: 'noopener noreferrer' }, spec.credit.name), ' on Pexels'] : [])); };
    let photoAt = -1;
    let making = null;
    const makePic = async () => {
      if (!opts.makePicture) return;
      if (making) return making;
      newBtn && (newBtn.disabled = true);
      out.textContent = spec.style === 'cartoon' ? 'Making a cartoon picture for this post…' : 'Making a picture for this post…';
      making = (async () => {
        try {
          photoAt += 1;
          const r = await opts.makePicture({ ...spec, picture: spec.picture || `${spec.headline}. ${spec.sub}`, format, index: photoAt });
          if (r?.kind === 'image' && r.data) { if (Number.isInteger(r.index)) photoAt = r.index; spec = normalize({ ...spec, photo: await shrinkSrc(r.data), art: 'photo', layout: 'bold', credit: r.credit ?? null }); layout.value = 'bold'; }
          else if (r?.svg && safeSvg(r.svg)) spec = normalize({ ...spec, svg: safeSvg(r.svg), art: 'ai' });
          else throw new Error('The picture could not be made. Press “New picture” to try again.');
          await artReady(); showCredit(); changed();
          out.textContent = r.note || (r.source === 'pexels' ? 'A real photo that matches the post is on the poster. Press “New picture” for the next one.' : 'The picture is ready. Press “New picture” for another one.');
        } catch (e) { out.textContent = e.message; } finally { making = null; if (newBtn) newBtn.disabled = false; }
      })();
      return making;
    };
    const newBtn = opts.makePicture ? el('button', { type: 'button', onclick: () => makePic() }, '🔄 New picture') : null;
    const fileIn = el('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp', class: 'st-file', 'aria-label': 'Choose your own photo' });
    fileIn.addEventListener('change', async () => {
      const f = fileIn.files?.[0];
      fileIn.value = '';
      if (!f) return;
      try { spec = normalize({ ...spec, photo: await shrinkPhoto(f), art: 'photo', credit: null }); artReady(); showCredit(); changed(); out.textContent = 'Your photo is on the poster. The words sit on a dark band so they stay readable.'; } catch (e) { out.textContent = e.message; }
    });
    const photoBtn = el('button', { type: 'button', onclick: () => fileIn.click() }, '📷 Use my own photo');
    const noneBtn = el('button', { type: 'button' }, spec.art === 'none' && (spec.photo || spec.svg) ? 'Show the picture' : 'No picture');
    noneBtn.addEventListener('click', () => {
      spec = normalize({ ...spec, art: spec.art === 'none' ? (spec.photo ? 'photo' : spec.svg ? 'ai' : 'none') : 'none' });
      noneBtn.textContent = spec.art === 'none' ? 'Show the picture' : 'No picture';
      artReady(); showCredit(); changed();
    });

    const pngBtn = el('button', { type: 'button', class: 'primary' }, 'Download poster (PNG)');
    pngBtn.addEventListener('click', async () => {
      pngBtn.disabled = true;
      try { await artReady(); await opts.save(fileName(spec.headline, 'png'), await toPng(canvas)); out.textContent = 'Poster saved. Post it together with the caption.'; } catch (e) { out.textContent = e.message; } finally { pngBtn.disabled = false; }
    });
    const vidBtn = el('button', { type: 'button', class: media.video ? 'primary' : '' }, '🎬 Make short video (reel)');
    const makeVideo = async () => {
      if (!canRecord()) { videoBox.replaceChildren(el('p', { class: 'st-warn' }, NO_VIDEO)); return; }
      vidBtn.disabled = true;
      videoBox.replaceChildren();
      try {
        await artReady();
        const r = await recordReel(spec, { brand: opts.brand, logo, art, onProgress: (p) => { vidBtn.textContent = `Making the video… ${Math.round(p * 100)}%`; } });
        const url = URL.createObjectURL(r.blob);
        const v = el('video', { class: 'st-player', src: url, controls: true, playsinline: true, muted: true, 'aria-label': 'Short video preview' });
        const dl = el('button', { type: 'button', class: 'primary' }, `Download video (${r.ext.toUpperCase()}, ${Math.round(r.seconds)} s)`);
        dl.addEventListener('click', async () => { try { await opts.save(fileName(spec.headline, r.ext), r.blob); out.textContent = 'Video saved. Post it as a Reel, Story or Short with the caption.'; } catch (e) { out.textContent = e.message; } });
        videoBox.replaceChildren(v, el('div', { class: 'st-row' }, dl), r.ext === 'webm' ? el('p', { class: 'hint' }, 'This browser makes WebM videos. Instagram and TikTok take them from a computer; on a phone, Chrome or Safari make MP4.') : null);
        out.textContent = '';
      } catch (e) { out.textContent = e.message; } finally { vidBtn.disabled = false; vidBtn.textContent = '🎬 Make short video (reel) again'; }
    };
    vidBtn.addEventListener('click', makeVideo);
    const copyBtn = opts.caption ? el('button', { type: 'button' }, 'Copy caption & hashtags') : null;
    copyBtn?.addEventListener('click', async () => { try { await navigator.clipboard.writeText(opts.caption()); copyBtn.textContent = 'Copied'; } catch { out.textContent = 'Copy was blocked. Select the post text and copy it.'; } });
    const wrapEl = el('section', { class: 'st-panel', 'aria-label': 'Poster and short video' },
      el('div', { class: 'st-head' }, el('h3', {}, '🎨 Poster & short video'), opts.editable ? el('div', { class: 'st-row' }, tick('poster', 'Poster'), tick('video', 'Short video (reel)')) : null),
      el('div', { class: 'st-grid' },
        el('div', { class: 'st-preview' }, canvas, credit, el('div', { class: 'st-row' }, fmt)),
        el('div', { class: 'st-side' },
          opts.editable ? [el('h4', { class: 'st-sub' }, 'Designs — pick one'), designs, el('h4', { class: 'st-sub' }, 'Picture'),
            el('div', { class: 'st-pic' }, el('label', {}, 'What the picture shows', picIn), styleSel), opts.photoSearch ? el('label', { class: 'st-q' }, 'Photo search words (English)', qIn) : null, el('div', { class: 'st-row' }, newBtn, photoBtn, fileIn, noneBtn),
            el('div', { class: 'st-fields' }, field('headline', 'Headline on the poster', 70), field('badge', 'Badge (e.g. 15% OFF)', 16), field('sub', 'Line under the headline', 140, true), field('cta', 'Button text (e.g. Shop now)', 28),
              field('scenes', 'Video: one line per scene (2–5 lines)', 400, true)), el('div', { class: 'st-row' }, swatches, layout)] : null,
          el('div', { class: 'st-row' }, pngBtn, vidBtn, copyBtn), out, videoBox)));
    redraw();
    showCredit();
    const auto = opts.editable && opts.makePicture && !spec.svg && !spec.photo && !spec.noPicture;
    const first = auto ? artReady().then(() => makePic()) : artReady();
    if (opts.autoVideo && media.video) first.then(() => makeVideo());
    return wrapEl;
  }

  return { THEMES, LAYOUTS, FORMATS, wants, pictureStyle, shrinkPhoto, fromPost, normalize, safeSvg, loadArt, drawPoster, paint, toPng, reelPlan, recordReel, canRecord, panel };
})();
