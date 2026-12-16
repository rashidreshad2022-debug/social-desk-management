'use strict';
// Social Desk scenes: a small library of flat illustrations (people, space, aeroplanes, shops…) for posters
// and short videos, chosen from the words of the post. Pure SVG strings built here; no images are loaded
// from anywhere. Shared, unchanged, by the web edition and the in-Claude edition.
window.SocialDeskScenes = (() => {
  const SKIN = ['#f2c7a5', '#c68642', '#8d5524', '#e0ac69', '#ffdbac'];
  const HAIR = ['#2b1a10', '#4a2c17', '#121212', '#8a4b22', '#d6a35c'];
  const g = (body, t = '') => `<g${t ? ` transform="${t}"` : ''}>${body}</g>`;
  const svg = (body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 1000" width="1000" height="1000">${body}</svg>`;

  // A person sitting on a chair, facing right (flip mirrors). (x, y) is the seat front; s is the scale.
  function sitter({ x, y, s = 1, flip = false, skin = SKIN[0], hair = HAIR[0], shirt = '#2563eb', pants = '#1f2937', hairStyle = 'short', jacket = null, paper = false }) {
    const chair = `<rect x="-70" y="0" width="110" height="18" rx="8" fill="#6b4f3a"/><rect x="-78" y="-150" width="22" height="168" rx="10" fill="#6b4f3a"/><rect x="-62" y="18" width="12" height="120" fill="#4b3727"/><rect x="20" y="18" width="12" height="120" fill="#4b3727"/>`;
    const legs = `<path d="M-40 -12 h110 a22 22 0 0 1 22 22 v118 h-36 v-96 h-96 z" fill="${pants}"/><rect x="60" y="122" width="52" height="20" rx="9" fill="#111827"/>`;
    const torso = `<path d="M-52 -150 q0 -38 42 -38 h22 q40 0 44 38 l10 140 h-122 z" fill="${shirt}"/>${jacket ? `<path d="M-52 -150 q0 -38 42 -38 h4 l-6 178 h-44 z" fill="${jacket}"/><path d="M26 -188 q40 0 44 38 l10 140 h-46 l-12 -178 z" fill="${jacket}"/>` : ''}`;
    const arm = paper
      ? `<path d="M10 -150 q40 30 70 70 l40 -6 l6 26 l-60 12 q-40 -30 -70 -70 z" fill="${jacket ?? shirt}"/><circle cx="128" cy="-74" r="15" fill="${skin}"/><rect x="118" y="-130" width="66" height="86" rx="6" fill="#ffffff" transform="rotate(12 150 -88)"/><path d="M130 -110 h40 M130 -96 h34 M130 -82 h38" stroke="#94a3b8" stroke-width="5" transform="rotate(12 150 -88)"/>`
      : `<path d="M10 -150 q46 36 80 92 l52 0 l0 26 l-66 0 q-50 -40 -84 -86 z" fill="${jacket ?? shirt}"/><circle cx="150" cy="-46" r="15" fill="${skin}"/>`;
    const neck = `<rect x="-8" y="-212" width="28" height="30" rx="10" fill="${skin}"/>`;
    const head = `<circle cx="6" cy="-250" r="48" fill="${skin}"/><circle cx="34" cy="-256" r="5" fill="#1f2937"/><path d="M28 -228 q10 8 20 0" stroke="#7c2d12" stroke-width="5" fill="none" stroke-linecap="round"/><circle cx="48" cy="-246" r="7" fill="${skin}"/>`;
    const hairD = hairStyle === 'long'
      ? `<path d="M-46 -250 q-6 -66 56 -64 q58 2 52 52 q-30 -26 -66 -22 q-2 30 -14 60 q-6 60 -40 60 q-10 -40 12 -86 z" fill="${hair}"/>`
      : hairStyle === 'bun'
        ? `<circle cx="-34" cy="-292" r="22" fill="${hair}"/><path d="M-44 -246 q-4 -60 52 -58 q52 2 50 46 q-34 -24 -70 -16 q-14 10 -32 28 z" fill="${hair}"/>`
        : `<path d="M-44 -248 q-6 -62 52 -60 q54 2 50 48 q-36 -26 -74 -18 q-12 12 -28 30 z" fill="${hair}"/>`;
    return g(chair + legs + torso + arm + neck + head + hairD, `translate(${x} ${y}) scale(${flip ? -s : s} ${s})`);
  }
  // A person standing, facing the viewer. (x, y) is the feet.
  function stander({ x, y, s = 1, skin = SKIN[1], hair = HAIR[1], shirt = '#16a34a', pants = '#1e3a8a', hairStyle = 'short', point = false }) {
    const legs = `<rect x="-40" y="-190" width="34" height="180" rx="14" fill="${pants}"/><rect x="6" y="-190" width="34" height="180" rx="14" fill="${pants}"/><rect x="-50" y="-20" width="46" height="20" rx="9" fill="#111827"/><rect x="6" y="-20" width="46" height="20" rx="9" fill="#111827"/>`;
    const torso = `<path d="M-56 -330 q0 -40 44 -40 h24 q44 0 44 40 v150 h-112 z" fill="${shirt}"/>`;
    const arms = point
      ? `<path d="M-56 -330 q-30 60 -30 140 h26 q4 -70 20 -110 z" fill="${shirt}"/><circle cx="-73" cy="-186" r="14" fill="${skin}"/><path d="M50 -350 q60 -20 110 -70 l18 18 q-50 60 -118 88 z" fill="${shirt}"/><circle cx="170" cy="-414" r="14" fill="${skin}"/>`
      : `<path d="M-56 -330 q-30 60 -30 140 h26 q4 -70 20 -110 z" fill="${shirt}"/><circle cx="-73" cy="-186" r="14" fill="${skin}"/><path d="M56 -330 q30 60 30 140 h-26 q-4 -70 -20 -110 z" fill="${shirt}"/><circle cx="73" cy="-186" r="14" fill="${skin}"/>`;
    const head = `<rect x="-14" y="-392" width="28" height="30" rx="10" fill="${skin}"/><circle cx="0" cy="-430" r="46" fill="${skin}"/><circle cx="-16" cy="-432" r="5" fill="#1f2937"/><circle cx="16" cy="-432" r="5" fill="#1f2937"/><path d="M-12 -410 q12 10 24 0" stroke="#7c2d12" stroke-width="5" fill="none" stroke-linecap="round"/>`;
    const hairD = hairStyle === 'long'
      ? `<path d="M-50 -430 q-2 -70 50 -70 q52 0 50 70 v70 h-20 v-70 q-30 -30 -60 -30 q-10 20 -10 30 v70 h-14 z" fill="${hair}"/>`
      : `<path d="M-48 -432 q-4 -66 48 -66 q52 0 48 66 q-30 -34 -96 0 z" fill="${hair}"/>`;
    return g(legs + torso + arms + head + hairD, `translate(${x} ${y}) scale(${s})`);
  }
  const plant = (x, y, s = 1) => g('<path d="M-40 0 h80 l-10 70 h-60 z" fill="#c2410c"/><path d="M0 0 q-70 -60 -40 -150 q30 50 40 150 q10 -110 60 -160 q20 90 -60 160 q-60 -40 -90 -40 q40 -10 90 40" fill="#16a34a"/>', `translate(${x} ${y}) scale(${s})`);
  const cloud = (x, y, s = 1, c = '#ffffff') => g(`<ellipse cx="0" cy="0" rx="80" ry="44" fill="${c}"/><ellipse cx="-70" cy="16" rx="60" ry="34" fill="${c}"/><ellipse cx="74" cy="14" rx="64" ry="36" fill="${c}"/><ellipse cx="10" cy="-30" rx="56" ry="40" fill="${c}"/>`, `translate(${x} ${y}) scale(${s})`);
  const stars = (n, seed = 3) => { let r = seed; const rnd = () => ((r = (r * 9301 + 49297) % 233280) / 233280); return Array.from({ length: n }, () => `<circle cx="${Math.round(rnd() * 1000)}" cy="${Math.round(rnd() * 1000)}" r="${(rnd() * 3 + 1).toFixed(1)}" fill="#ffffff" opacity="${(rnd() * 0.6 + 0.4).toFixed(2)}"/>`).join(''); };
  const backdrop = (c) => `<circle cx="500" cy="520" r="430" fill="${c}"/>`;

  const SCENES = {
    interview: () => svg(backdrop('#e0e7ff') +
      '<rect x="150" y="190" width="240" height="190" rx="10" fill="#bfdbfe"/><path d="M270 190 v190 M150 285 h240" stroke="#ffffff" stroke-width="10"/>' +
      '<rect x="640" y="200" width="200" height="140" rx="10" fill="#fde68a"/><path d="M670 300 l40 -50 l40 30 l50 -60" stroke="#b45309" stroke-width="10" fill="none" stroke-linecap="round"/>' +
      sitter({ x: 270, y: 640, s: 0.95, skin: SKIN[0], hair: HAIR[0], shirt: '#ffffff', jacket: '#1e3a8a', paper: true }) +
      sitter({ x: 730, y: 640, s: 0.95, flip: true, skin: SKIN[2], hair: HAIR[2], shirt: '#db2777', hairStyle: 'long' }) +
      '<rect x="360" y="560" width="280" height="26" rx="10" fill="#92400e"/><rect x="380" y="586" width="20" height="200" fill="#78350f"/><rect x="600" y="586" width="20" height="200" fill="#78350f"/>' +
      '<rect x="430" y="500" width="120" height="60" rx="6" fill="#334155"/><rect x="420" y="556" width="140" height="10" rx="4" fill="#475569"/><circle cx="490" cy="530" r="10" fill="#94a3b8"/>' +
      '<rect x="568" y="540" width="44" height="20" rx="4" fill="#ffffff"/><path d="M600 532 q14 -6 10 -22" stroke="#ffffff" stroke-width="5" fill="none"/>' +
      plant(860, 820, 0.9) + '<rect x="60" y="860" width="880" height="14" rx="7" fill="#c7d2fe"/>'),
    team: () => svg(backdrop('#dcfce7') +
      '<rect x="300" y="170" width="400" height="280" rx="16" fill="#ffffff" stroke="#334155" stroke-width="10"/><rect x="350" y="340" width="50" height="80" fill="#22c55e"/><rect x="430" y="290" width="50" height="130" fill="#3b82f6"/><rect x="510" y="250" width="50" height="170" fill="#f59e0b"/><rect x="590" y="210" width="50" height="210" fill="#ef4444"/><rect x="490" y="450" width="20" height="120" fill="#334155"/>' +
      stander({ x: 220, y: 900, s: 0.92, skin: SKIN[1], hair: HAIR[1], shirt: '#2563eb', point: true }) +
      stander({ x: 790, y: 900, s: 0.92, skin: SKIN[4], hair: HAIR[4], shirt: '#db2777', pants: '#334155', hairStyle: 'long' }) +
      stander({ x: 520, y: 930, s: 0.7, skin: SKIN[2], hair: HAIR[2], shirt: '#f59e0b', pants: '#1f2937' })),
    space: () => svg('<circle cx="500" cy="500" r="470" fill="#0b1026"/>' + stars(90) +
      '<circle cx="730" cy="300" r="120" fill="#f97316"/><circle cx="700" cy="270" r="26" fill="#fb923c"/><circle cx="770" cy="340" r="18" fill="#ea580c"/><ellipse cx="730" cy="300" rx="200" ry="46" fill="none" stroke="#fde68a" stroke-width="14" transform="rotate(-18 730 300)"/>' +
      '<circle cx="230" cy="760" r="80" fill="#a5b4fc"/><circle cx="210" cy="740" r="16" fill="#818cf8"/><circle cx="260" cy="790" r="12" fill="#818cf8"/>' +
      g('<path d="M0 -190 q70 80 70 230 h-140 q0 -150 70 -230 z" fill="#f8fafc"/><circle cx="0" cy="-40" r="34" fill="#38bdf8" stroke="#334155" stroke-width="10"/><path d="M-70 10 l-60 90 h60 z M70 10 l60 90 h-60 z" fill="#ef4444"/><rect x="-50" y="40" width="100" height="40" fill="#cbd5e1"/><path d="M-40 80 q40 170 80 0 z" fill="#f59e0b"/><path d="M-22 80 q22 110 44 0 z" fill="#fde047"/>', 'translate(440 560) rotate(35)')),
    airplane: () => svg(backdrop('#bae6fd') + '<circle cx="780" cy="230" r="80" fill="#fde047"/>' + cloud(250, 300, 1) + cloud(760, 700, 1.2) + cloud(330, 760, 0.8) +
      g('<path d="M-300 0 q0 -46 60 -46 h420 q90 0 130 46 q-40 46 -130 46 h-420 q-60 0 -60 -46 z" fill="#ffffff" stroke="#1e3a8a" stroke-width="8"/><path d="M-260 -40 l-60 -110 h70 l90 110 z" fill="#2563eb"/><path d="M-40 10 l-130 190 h90 l170 -190 z" fill="#1d4ed8"/><path d="M-20 -30 l-90 -120 h70 l120 120 z" fill="#3b82f6"/>' +
        Array.from({ length: 8 }, (_, i) => `<circle cx="${-150 + i * 42}" cy="-10" r="11" fill="#38bdf8"/>`).join('') + '<path d="M240 -30 q30 6 44 30 h-50 z" fill="#1e3a8a"/>', 'translate(500 520) rotate(-12)')),
    sale: () => svg(backdrop('#fee2e2') +
      g('<path d="M-110 -40 h220 l20 260 h-260 z" fill="#ef4444"/><path d="M-50 -40 q0 -80 50 -80 q50 0 50 80" stroke="#7f1d1d" stroke-width="14" fill="none"/>', 'translate(360 560)') +
      g('<path d="M-90 -30 h180 l16 220 h-212 z" fill="#f59e0b"/><path d="M-40 -30 q0 -64 40 -64 q40 0 40 64" stroke="#78350f" stroke-width="12" fill="none"/>', 'translate(620 610)') +
      g('<path d="M-70 -20 h140 l12 170 h-164 z" fill="#3b82f6"/><path d="M-30 -20 q0 -50 30 -50 q30 0 30 50" stroke="#1e3a8a" stroke-width="10" fill="none"/>', 'translate(500 700)') +
      g('<path d="M0 0 h170 l60 60 l-60 60 h-170 z" fill="#fde047" stroke="#a16207" stroke-width="8"/><circle cx="182" cy="60" r="12" fill="#a16207"/><text x="80" y="82" font-family="Arial, sans-serif" font-weight="900" font-size="64" text-anchor="middle" fill="#7c2d12">%</text>', 'translate(640 200) rotate(18)') +
      '<circle cx="200" cy="260" r="26" fill="#f59e0b"/><circle cx="250" cy="200" r="18" fill="#fbbf24"/><circle cx="160" cy="340" r="14" fill="#fbbf24"/>'),
    food: () => svg(backdrop('#ffedd5') + '<ellipse cx="500" cy="760" rx="330" ry="60" fill="#e5e7eb"/><ellipse cx="500" cy="748" rx="290" ry="44" fill="#ffffff"/>' +
      '<path d="M380 470 h240 l-24 270 q-4 30 -34 30 h-124 q-30 0 -34 -30 z" fill="#ffffff" stroke="#9a3412" stroke-width="10"/><path d="M620 520 q90 0 90 70 q0 70 -100 70" stroke="#9a3412" stroke-width="22" fill="none"/><ellipse cx="500" cy="474" rx="120" ry="20" fill="#78350f"/>' +
      '<path d="M450 420 q-30 -50 0 -100 q30 -50 0 -100" stroke="#cbd5e1" stroke-width="12" fill="none" stroke-linecap="round"/><path d="M540 420 q-30 -50 0 -100 q30 -50 0 -100" stroke="#cbd5e1" stroke-width="12" fill="none" stroke-linecap="round"/>' +
      '<path d="M720 730 q-10 -90 90 -110 q100 10 90 110 z" fill="#f59e0b"/><path d="M760 660 q30 30 30 70 M820 640 q20 40 10 90" stroke="#b45309" stroke-width="8" fill="none"/>' +
      '<circle cx="230" cy="700" r="56" fill="#ef4444"/><circle cx="216" cy="684" r="12" fill="#fecaca"/><path d="M230 644 q10 -30 34 -30" stroke="#15803d" stroke-width="8" fill="none"/>'),
    home: () => svg(backdrop('#dbeafe') + '<circle cx="800" cy="220" r="70" fill="#fde047"/>' + cloud(240, 230, 0.8) +
      '<rect x="120" y="840" width="760" height="24" rx="12" fill="#86efac"/><path d="M230 480 l270 -210 l270 210 z" fill="#b91c1c"/><rect x="270" y="470" width="460" height="380" fill="#fef3c7"/>' +
      '<rect x="320" y="530" width="140" height="130" rx="6" fill="#93c5fd" stroke="#78350f" stroke-width="10"/><rect x="320" y="530" width="140" height="70" fill="#f8fafc"/><path d="M320 550 h140 M320 570 h140 M320 590 h140" stroke="#cbd5e1" stroke-width="6"/>' +
      '<rect x="540" y="530" width="140" height="130" rx="6" fill="#93c5fd" stroke="#78350f" stroke-width="10"/><path d="M540 530 q40 70 0 130 z M680 530 q-40 70 0 130 z" fill="#f472b6"/>' +
      '<rect x="450" y="700" width="100" height="150" rx="8" fill="#92400e"/><circle cx="530" cy="780" r="8" fill="#fde047"/><rect x="620" y="320" width="50" height="110" fill="#7f1d1d"/>' +
      '<rect x="800" y="660" width="26" height="190" fill="#78350f"/><circle cx="813" cy="620" r="80" fill="#16a34a"/><circle cx="770" cy="660" r="50" fill="#22c55e"/>'),
    education: () => svg(backdrop('#ede9fe') +
      '<rect x="270" y="700" width="460" height="70" rx="10" fill="#2563eb"/><rect x="300" y="630" width="420" height="70" rx="10" fill="#f59e0b"/><rect x="250" y="560" width="480" height="70" rx="10" fill="#16a34a"/><path d="M270 718 h440 M300 648 h400 M250 578 h460" stroke="#ffffff" stroke-width="6" opacity=".6"/>' +
      '<path d="M500 250 l260 100 l-260 100 l-260 -100 z" fill="#1f2937"/><path d="M380 400 v80 q120 60 240 0 v-80 l-120 50 z" fill="#111827"/><path d="M740 360 v130" stroke="#f59e0b" stroke-width="10"/><circle cx="740" cy="500" r="18" fill="#f59e0b"/>' +
      g('<rect x="-16" y="-170" width="32" height="250" fill="#facc15"/><path d="M-16 80 l16 50 l16 -50 z" fill="#fcd34d"/><path d="M-6 112 l6 18 l6 -18 z" fill="#1f2937"/><rect x="-16" y="-200" width="32" height="30" fill="#f472b6"/>', 'translate(820 620) rotate(25)')),
    nature: () => svg('<circle cx="500" cy="500" r="470" fill="#bae6fd"/><circle cx="700" cy="300" r="80" fill="#fde047"/><path d="M60 720 l240 -300 l200 240 l140 -160 l310 320 z" fill="#64748b"/><path d="M300 420 l-60 76 h120 z M640 500 l-44 50 h88 z" fill="#f8fafc"/>' +
      '<path d="M40 760 q460 -100 920 0 v200 h-920 z" fill="#22c55e"/><path d="M200 900 q200 -120 420 -60 q120 40 340 0" stroke="#38bdf8" stroke-width="40" fill="none"/>' +
      '<rect x="190" y="640" width="20" height="120" fill="#78350f"/><path d="M200 520 l-70 140 h140 z" fill="#15803d"/><rect x="780" y="650" width="20" height="110" fill="#78350f"/><path d="M790 540 l-64 130 h128 z" fill="#166534"/>'),
    celebration: () => svg(backdrop('#fce7f3') +
      ['#ef4444', '#3b82f6', '#f59e0b', '#22c55e', '#a855f7'].map((c, i) => `<ellipse cx="${260 + i * 120}" cy="${300 + (i % 2) * 60}" rx="60" ry="74" fill="${c}"/><path d="M${260 + i * 120} ${374 + (i % 2) * 60} q20 80 -10 200" stroke="#64748b" stroke-width="4" fill="none"/>`).join('') +
      '<rect x="380" y="640" width="240" height="190" rx="10" fill="#ec4899"/><rect x="360" y="590" width="280" height="60" rx="10" fill="#f472b6"/><rect x="485" y="590" width="30" height="240" fill="#fde047"/><path d="M500 590 q-80 -80 -40 -90 q30 0 40 90 q10 -90 40 -90 q40 10 -40 90" fill="#fde047"/>' +
      Array.from({ length: 26 }, (_, i) => `<rect x="${(i * 137) % 900 + 50}" y="${(i * 71) % 300 + 560 + (i % 3) * 40}" width="14" height="26" rx="3" fill="${['#ef4444', '#3b82f6', '#f59e0b', '#22c55e', '#a855f7'][i % 5]}" transform="rotate(${(i * 37) % 180} ${(i * 137) % 900 + 57} ${(i * 71) % 300 + 573})"/>`).join('')),
    delivery: () => svg(backdrop('#fef9c3') + '<rect x="80" y="760" width="840" height="20" rx="10" fill="#64748b"/><path d="M140 770 h120 M340 770 h120 M540 770 h120" stroke="#f8fafc" stroke-width="8"/>' +
      '<rect x="180" y="460" width="420" height="270" rx="16" fill="#2563eb"/><path d="M600 540 h140 l90 100 v90 h-230 z" fill="#1d4ed8"/><path d="M640 560 h90 l60 70 h-150 z" fill="#bae6fd"/>' +
      '<circle cx="300" cy="740" r="56" fill="#1f2937"/><circle cx="300" cy="740" r="22" fill="#cbd5e1"/><circle cx="700" cy="740" r="56" fill="#1f2937"/><circle cx="700" cy="740" r="22" fill="#cbd5e1"/>' +
      '<rect x="260" y="380" width="120" height="100" fill="#d97706"/><rect x="390" y="400" width="100" height="80" fill="#f59e0b"/><path d="M320 380 v100 M440 400 v80" stroke="#92400e" stroke-width="8"/>' +
      '<path d="M60 520 h90 M30 590 h110 M70 660 h70" stroke="#94a3b8" stroke-width="12" stroke-linecap="round"/>'),
    tech: () => svg(backdrop('#e0f2fe') +
      '<rect x="190" y="420" width="420" height="270" rx="16" fill="#1f2937"/><rect x="210" y="440" width="380" height="230" rx="6" fill="#38bdf8"/><rect x="150" y="690" width="500" height="26" rx="13" fill="#475569"/>' +
      '<rect x="240" y="470" width="150" height="80" rx="8" fill="#ffffff"/><rect x="410" y="470" width="150" height="80" rx="8" fill="#ffffff"/><rect x="240" y="570" width="320" height="70" rx="8" fill="#e0f2fe"/>' +
      '<rect x="620" y="300" width="200" height="380" rx="30" fill="#111827"/><rect x="638" y="330" width="164" height="310" rx="14" fill="#a78bfa"/><circle cx="720" cy="660" r="10" fill="#475569"/>' +
      '<rect x="658" y="360" width="124" height="60" rx="10" fill="#ffffff"/><rect x="658" y="440" width="124" height="60" rx="10" fill="#ffffff"/><rect x="658" y="520" width="124" height="60" rx="10" fill="#fde047"/>' +
      '<path d="M720 220 q-70 -60 -140 0 M720 220 q-70 -60 -140 0" stroke="#2563eb" stroke-width="14" fill="none" stroke-linecap="round" transform="translate(70 0)"/><path d="M690 250 q-40 -30 -80 0" stroke="#2563eb" stroke-width="14" fill="none" stroke-linecap="round" transform="translate(70 0)"/><circle cx="720" cy="280" r="12" fill="#2563eb"/>'),
    health: () => svg(backdrop('#dcfce7') +
      '<path d="M500 800 q-300 -180 -300 -380 q0 -130 130 -130 q110 0 170 110 q60 -110 170 -110 q130 0 130 130 q0 200 -300 380 z" fill="#ef4444"/>' +
      '<path d="M200 520 h170 l40 -80 l60 170 l50 -120 l30 30 h250" stroke="#ffffff" stroke-width="22" fill="none" stroke-linejoin="round" stroke-linecap="round"/>' +
      '<rect x="740" y="200" width="160" height="160" rx="24" fill="#ffffff"/><path d="M820 230 v100 M770 280 h100" stroke="#16a34a" stroke-width="34" stroke-linecap="round"/>'),
  };
  // Words (English and Dari) that choose each scene; the first scene with most matches wins.
  const WORDS = {
    interview: /\b(interview|interviews|hiring|hire|job|jobs|recruit\w*|candidate|career|vacanc\w*|employer|applicant)\b|مصاحبه|استخدام|کارفرما|وظیفه|کاریابی|متقاضی/gi,
    team: /\b(team|office|meeting|business|work|staff|colleague\w*|company|partners?|conference|presentation|consult\w*)\b|تیم|دفتر|جلسه|همکار|شرکت|کنفرانس|کسب|تجارت/gi,
    space: /\b(space|rocket|planet\w*|astronaut|galaxy|stars?|moon|launch|universe|satellite|nasa)\b|فضا|راکت|موشک|سیاره|ستاره|کهکشان|مهتاب|ماه نورد/gi,
    airplane: /\b(plane|airplane|aeroplane|flight\w*|airline\w*|airport|fly|flying|travel\w*|trip|holiday|vacation|tour\w*|visa)\b|طیاره|هواپیما|پرواز|سفر|میدان هوایی|ویزه|سیاحت/gi,
    sale: /\b(sale|sales|discount\w*|offer\w*|deal\w*|shop\w*|store|price\w*|off|black friday|coupon\w*|buy)\b|تخفیف|فروش|خرید|حراج|قیمت|دوکان|فروشگاه/gi,
    food: /\b(food|restaurant|cafe|café|coffee|tea|pizza|burger|lunch|dinner|breakfast|menu|bakery|cake|kitchen|chef)\b|غذا|رستوران|قهوه|کافه|چای|نان|کیک|آشپز|منو/gi,
    home: /\b(home|house|window\w*|blinds?|curtains?|real estate|rent\w*|apartment|renovat\w*|interior|insulation|roof|door\w*)\b|خانه|منزل|پنجره|پرده|کرایه|آپارتمان|اپارتمان|ترمیم/gi,
    education: /\b(school|course\w*|class\w*|learn\w*|student\w*|teach\w*|universit\w*|graduat\w*|training|workshop|exam\w*|book\w*)\b|مکتب|درس|آموزش|دانشگاه|کورس|شاگرد|محصل|معلم|کتاب|ورکشاپ/gi,
    nature: /\b(nature|garden\w*|tree\w*|green|eco|environment\w*|park|mountain\w*|outdoor\w*|climate|spring|summer)\b|طبیعت|باغ|درخت|کوه|محیط زیست|بهار|تابستان|سبز/gi,
    celebration: /\b(celebrat\w*|party|anniversar\w*|birthday|new year|eid|christmas|nowruz|congrat\w*|festival|wedding|launch party|thank\w*)\b|جشن|عید|تبریک|تولد|نوروز|سالگره|عروسی|تشکر/gi,
    delivery: /\b(deliver\w*|truck|shipping|ship|courier|logistic\w*|car|cars|order\w*|transport\w*|moving)\b|ارسال|موتر|ماشین|تحویل|انتقال|سفارش|حمل/gi,
    tech: /\b(app|apps|phone\w*|software|digital|online|website|web|internet|computer|laptop|ai|tech\w*|data|cloud)\b|اپ|اپلیکیشن|موبایل|تلفن|وبسایت|آنلاین|انلاین|کمپیوتر|دیجیتال|تکنالوژی/gi,
    health: /\b(health\w*|doctor|clinic|hospital|fitness|gym|medical|dental|dentist|wellness|sport\w*|yoga|run\w*)\b|صحت|داکتر|کلینیک|شفاخانه|ورزش|سلامت|دندان/gi,
  };
  function pick(text) {
    const t = String(text ?? '');
    let best = null;
    let most = 0;
    for (const [k, re] of Object.entries(WORDS)) { const n = (t.match(re) ?? []).length; if (n > most) { most = n; best = k; } }
    return best;
  }
  const LABELS = { interview: 'Interview', team: 'Team & office', space: 'Space', airplane: 'Aeroplane & travel', sale: 'Sale & shopping', food: 'Food & café', home: 'Home & windows', education: 'Education', nature: 'Nature', celebration: 'Celebration', delivery: 'Delivery', tech: 'Tech & apps', health: 'Health' };
  return { keys: Object.keys(SCENES), labels: LABELS, pick, svg: (k) => (SCENES[k] ? SCENES[k]() : null) };
})();
